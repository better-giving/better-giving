import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const EDITOR_SCRIPT_PATH = resolve(import.meta.dirname, '../plugin/blocks/donation-form/editor.js');
const EDITOR_SOURCE = readFileSync(EDITOR_SCRIPT_PATH, 'utf8');

type VNode = {
	type: unknown;
	props: Record<string, unknown>;
	children: unknown[];
};

interface HarnessResult {
	getTree: () => VNode;
	getAttributes: () => { formId: string; formName: string };
	canvasDoc: Document;
	unmount: () => void;
}

/**
 * minimal synchronous hook runner for exercising the zero-build WordPress editor script directly
 * in happy-dom without pulling WordPress's React 18 bundle into the workspace.
 * mounts the block preview inside a separate canvas document to mirror Gutenberg's editor iframe.
 */
function mountEditor(options: {
	initialAttributes?: { formId?: string; formName?: string };
	config?: {
		siteUrl?: string;
		settingsUrl?: string;
		restPath?: string;
		canManageSettings?: boolean;
	};
	apiFetch?: ((req: { path: string }) => Promise<unknown>) | null;
}): HarnessResult {
	let registeredEdit: ((props: Record<string, unknown>) => VNode) | null = null;
	let attributes = {
		formId: options.initialAttributes?.formId ?? '',
		formName: options.initialAttributes?.formName ?? ''
	};

	const stateSlots: unknown[] = [];
	const refSlots: Array<{ current: unknown }> = [];
	const effectSlots: Array<{
		deps: unknown[] | undefined;
		cleanup: (() => void) | undefined;
	}> = [];
	let stateCursor = 0;
	let refCursor = 0;
	let effectCursor = 0;
	let pendingEffects: Array<{
		index: number;
		fn: () => undefined | (() => void);
		deps: unknown[] | undefined;
	}> = [];

	const canvasDoc = document.implementation.createHTMLDocument('editor-canvas');
	const canvasBlock = canvasDoc.createElement('div');
	canvasBlock.tabIndex = -1;
	canvasDoc.body.appendChild(canvasBlock);

	function mountCanvas(node: VNode, parent: HTMLElement) {
		if (node.type === 'InspectorControls') return;
		const tag =
			node.type === 'SelectControl' ? 'select' : node.type === 'Button' ? 'button' : node.type;
		const element = node.props.isBlock
			? canvasBlock
			: canvasDoc.createElement(typeof tag === 'string' ? tag : 'div');
		if (element !== canvasBlock) parent.appendChild(element);
		const ref = node.props.ref;
		if (typeof ref === 'function') ref(element);
		else if (ref && typeof ref === 'object' && 'current' in ref) ref.current = element;
		if (typeof node.props.onClick === 'function')
			element.onclick = node.props.onClick as () => void;
		if (typeof node.props.onChange === 'function') {
			const change = node.props.onChange as (value: string) => void;
			element.onchange = () => change((element as HTMLSelectElement).value);
			for (const option of node.props.options as Array<{ value: string; label: string }>) {
				const item = canvasDoc.createElement('option');
				item.value = option.value;
				item.textContent = option.label;
				element.appendChild(item);
			}
		}
		for (const child of node.children) {
			if (child && typeof child === 'object') mountCanvas(child as VNode, element);
			else if (typeof child === 'string') element.append(child);
		}
	}

	const wpMock = {
		blocks: {
			registerBlockType: (
				_name: string,
				def: { edit: (props: Record<string, unknown>) => VNode }
			) => {
				registeredEdit = def.edit;
			}
		},
		element: {
			Fragment: 'Fragment',
			createElement: (
				type: unknown,
				props: Record<string, unknown> | null,
				...children: unknown[]
			): VNode => {
				return {
					type,
					props: props ?? {},
					children: children.flat()
				};
			},
			useState: <T>(initial: T): [T, (next: T | ((prev: T) => T)) => void] => {
				const idx = stateCursor++;
				if (!(idx in stateSlots)) {
					stateSlots[idx] = initial;
				}
				const setState = (next: T | ((prev: T) => T)) => {
					stateSlots[idx] =
						typeof next === 'function' ? (next as (prev: T) => T)(stateSlots[idx] as T) : next;
					render();
				};
				return [stateSlots[idx] as T, setState];
			},
			useRef: <T>(initial: T): { current: T } => {
				const idx = refCursor++;
				if (!(idx in refSlots)) {
					refSlots[idx] = { current: initial };
				}
				return refSlots[idx] as { current: T };
			},
			useEffect: (fn: () => undefined | (() => void), deps?: unknown[]) => {
				const idx = effectCursor++;
				pendingEffects.push({ index: idx, fn, deps });
			}
		},
		blockEditor: {
			InspectorControls: 'InspectorControls',
			useBlockProps: (props = {}) => ({ isBlock: true, ...props })
		},
		components: {
			Button: 'Button',
			Notice: 'Notice',
			PanelBody: 'PanelBody',
			Placeholder: 'Placeholder',
			SelectControl: 'SelectControl',
			Spinner: 'Spinner'
		},
		htmlEntities: {
			decodeEntities: (text: string) => {
				const field = canvasDoc.createElement('textarea');
				field.innerHTML = text;
				return field.textContent;
			}
		},
		i18n: {
			__: (text: string) => text,
			sprintf: (format: string, ...args: unknown[]) => {
				let positional = 0;
				return format.replace(/%(?:(\d+)\$)?[sd]/g, (_match, indexStr) => {
					const idx = indexStr ? Number(indexStr) - 1 : positional++;
					return String(args[idx] ?? '');
				});
			}
		},
		apiFetch: options.apiFetch
	};

	const setAttributes = (patch: Partial<{ formId: string; formName: string }>) => {
		attributes = { ...attributes, ...patch };
		render();
	};

	let lastTree: VNode = { type: 'empty', props: {}, children: [] };

	function render() {
		if (!registeredEdit) {
			throw new Error('Block edit component was not registered');
		}
		stateCursor = 0;
		refCursor = 0;
		effectCursor = 0;
		pendingEffects = [];

		lastTree = registeredEdit({ attributes, setAttributes });
		canvasBlock.replaceChildren();
		mountCanvas(lastTree, canvasBlock);

		const toRun = pendingEffects;
		pendingEffects = [];
		for (const item of toRun) {
			const prev = effectSlots[item.index];
			const changed =
				!prev ||
				!item.deps ||
				!prev.deps ||
				item.deps.length !== prev.deps.length ||
				item.deps.some((val, i) => !Object.is(val, prev.deps?.[i]));
			if (changed) {
				prev?.cleanup?.();
				effectSlots[item.index] = { deps: item.deps, cleanup: undefined };
				const cleanup = item.fn();
				effectSlots[item.index] = {
					deps: item.deps,
					cleanup: typeof cleanup === 'function' ? cleanup : undefined
				};
			}
		}
	}

	const win = window as unknown as Record<string, unknown>;
	win.wp = wpMock;
	win.betterGivingDonationForm = options.config ?? {
		siteUrl: '',
		settingsUrl: '/wp-admin/options-general.php?page=better-giving-donation-form',
		restPath: '/better-giving/v1/forms'
	};

	new Function(EDITOR_SOURCE)();
	render();

	return {
		getTree: () => lastTree,
		getAttributes: () => attributes,
		canvasDoc,
		unmount: () => {
			for (const slot of effectSlots) {
				slot?.cleanup?.();
			}
		}
	};
}

function findAll(node: unknown, predicate: (v: VNode) => boolean): VNode[] {
	if (!node || typeof node !== 'object') return [];
	if (Array.isArray(node)) return node.flatMap((child) => findAll(child, predicate));
	const vnode = node as VNode;
	const found: VNode[] = predicate(vnode) ? [vnode] : [];
	if (Array.isArray(vnode.children)) {
		for (const child of vnode.children) {
			found.push(...findAll(child, predicate));
		}
	}
	return found;
}

function textContent(node: unknown): string {
	if (typeof node === 'string' || typeof node === 'number') return String(node);
	if (!node || typeof node !== 'object') return '';
	if (Array.isArray(node)) return node.map(textContent).join(' ');
	const vnode = node as VNode;
	return (vnode.children ?? []).map(textContent).join(' ');
}

function findFormSelect(tree: VNode): VNode {
	const inspector = findAll(tree, (n) => n.type === 'InspectorControls')[0];
	const select = findAll(
		inspector,
		(n) => n.type === 'SelectControl' && n.props.label === 'Form'
	)[0];
	if (!select) throw new Error('Form SelectControl not found in InspectorControls');
	return select;
}

function findButton(tree: VNode, label: string): VNode {
	const button = findAll(tree, (n) => n.type === 'Button' && textContent(n).trim() === label)[0];
	if (!button) throw new Error(`Button "${label}" not found`);
	return button;
}

afterEach(() => {
	document.head.innerHTML = '';
	document.body.innerHTML = '';
	const win = window as unknown as Record<string, unknown>;
	delete win.wp;
	delete win.betterGivingDonationForm;
});

describe('Gutenberg block editor script', () => {
	it('prompts staff to configure site address when unconfigured and injects no embed script', async () => {
		const apiFetch = vi.fn().mockResolvedValue({
			configured: false,
			siteUrl: '',
			forms: [],
			error: null
		});

		const harness = mountEditor({ apiFetch });
		await vi.waitFor(() => {
			const placeholders = findAll(harness.getTree(), (n) => n.type === 'Placeholder');
			expect(String(placeholders[0]?.props.instructions ?? '')).toContain('site address');
		});

		expect(document.head.querySelectorAll('script')).toHaveLength(0);
		expect(harness.canvasDoc.head.querySelectorAll('script')).toHaveLength(0);
		const canvas = findAll(harness.getTree(), (n) => n.type === 'Placeholder')[0];
		const settingsLinks = findAll(
			canvas,
			(n) => n.type === 'Button' && typeof n.props.href === 'string'
		);
		expect(settingsLinks[0]?.props).toMatchObject({
			href: '/wp-admin/options-general.php?page=better-giving-donation-form',
			target: '_blank'
		});
		harness.unmount();

		const nonAdmin = mountEditor({
			config: { siteUrl: '', canManageSettings: false },
			apiFetch
		});
		await vi.waitFor(() => {
			const placeholders = findAll(nonAdmin.getTree(), (n) => n.type === 'Placeholder');
			expect(String(placeholders[0]?.props.instructions ?? '')).toContain('site administrator');
		});
		expect(
			findAll(nonAdmin.getTree(), (n) => n.type === 'Button' && typeof n.props.href === 'string')
		).toHaveLength(0);
		nonAdmin.unmount();
	});

	it.each([true, false])(
		'refreshes the canvas after setup without reloading (admin %s)',
		async (canManageSettings) => {
			const apiFetch = vi
				.fn()
				.mockResolvedValueOnce({ configured: false, forms: [] })
				.mockResolvedValueOnce({
					configured: true,
					siteUrl: 'https://give.example.org',
					forms: [{ id: 'frm_new', name: 'Spring Drive' }]
				});
			const harness = mountEditor({ config: { canManageSettings }, apiFetch });
			const doc = harness.canvasDoc;
			await vi.waitFor(() =>
				expect(findAll(harness.getTree(), (n) => n.type === 'Spinner')).toHaveLength(0)
			);
			const refresh = Array.from(doc.querySelectorAll('button')).find(
				(button) => button.textContent === 'Refresh forms'
			);
			if (!refresh) throw new Error('Missing Refresh forms button');
			refresh.focus();
			refresh.click();
			await vi.waitFor(() => expect(doc.querySelector('select')).not.toBeNull());
			expect(apiFetch).toHaveBeenLastCalledWith({ path: '/better-giving/v1/forms?refresh=1' });
			const selector = doc.querySelector('select');
			expect(doc.activeElement).toBe(selector);
			if (!selector) throw new Error('Missing form picker');
			selector.value = 'frm_new';
			selector.dispatchEvent(new Event('change'));
			expect(doc.activeElement?.contains(doc.querySelector('bg-donate-form'))).toBe(true);
			expect(doc.activeElement).not.toBe(doc.body);
			harness.unmount();
		}
	);

	it('reports an error when wp.apiFetch is unavailable', () => {
		const harness = mountEditor({
			config: { siteUrl: 'https://give.example.org' },
			apiFetch: null
		});
		const notices = findAll(harness.getTree(), (n) => n.type === 'Notice');
		expect(notices).toHaveLength(1);
		expect(textContent(notices[0])).toContain('Could not load forms in the editor.');
		harness.unmount();
	});

	it('shows an error notice and Try again button when the site is unreachable, and surfaces WP REST errors', async () => {
		const apiFetch = vi
			.fn()
			.mockResolvedValueOnce({
				configured: true,
				siteUrl: 'https://give.example.org',
				forms: [],
				error: 'Could not reach https://give.example.org.',
				action: 'Check the address in Better Giving under Settings.'
			})
			.mockRejectedValueOnce({ message: 'Sorry, you are not allowed to do that.' });

		const harness = mountEditor({
			config: { siteUrl: 'https://give.example.org' },
			apiFetch
		});

		await vi.waitFor(() => {
			const notices = findAll(harness.getTree(), (n) => n.type === 'Notice');
			expect(notices).toHaveLength(1);
			expect(notices[0]?.props.status).toBe('error');
			const visible = textContent(notices[0]).trim();
			expect(visible).toContain('https://give.example.org');
			expect(visible).toContain('Check the address in Better Giving under Settings.');
			expect(notices[0]?.props.spokenMessage).toBe(visible);
		});
		expect(document.head.querySelectorAll('script')).toHaveLength(0);

		const tryAgain = findButton(harness.getTree(), 'Try again');
		(tryAgain.props.onClick as () => void)();

		await vi.waitFor(() => {
			const notices = findAll(harness.getTree(), (n) => n.type === 'Notice');
			expect(textContent(notices[0]).trim()).toBe('Sorry, you are not allowed to do that.');
			expect(notices[0]?.props.spokenMessage).toBe('Sorry, you are not allowed to do that.');
		});
		expect(apiFetch).toHaveBeenLastCalledWith({ path: '/better-giving/v1/forms?refresh=1' });
		harness.unmount();
	});

	it('shows a warning when no active forms exist and refreshes on click', async () => {
		const apiFetch = vi
			.fn()
			.mockResolvedValueOnce({
				configured: true,
				siteUrl: 'https://give.example.org',
				forms: [],
				error: null
			})
			.mockResolvedValueOnce({
				configured: true,
				siteUrl: 'https://give.example.org',
				forms: [{ id: 'frm_new', name: 'Spring Drive' }],
				error: null
			});

		const harness = mountEditor({
			config: { siteUrl: 'https://give.example.org' },
			apiFetch
		});

		await vi.waitFor(() => {
			const notices = findAll(harness.getTree(), (n) => n.type === 'Notice');
			expect(notices[0]?.props.status).toBe('warning');
			expect(textContent(notices[0])).toContain('No active donation forms');
		});

		const refreshBtn = findButton(harness.getTree(), 'Refresh forms');
		(refreshBtn.props.onClick as () => void)();

		await vi.waitFor(() => {
			const select = findFormSelect(harness.getTree());
			expect(select.props.options).toEqual([
				{ label: 'Select a donation form', value: '' },
				{ label: 'Spring Drive', value: 'frm_new' }
			]);
		});
	});

	it('lists active forms by name, saves formId and formName, mounts embed once, and supports clearing selection', async () => {
		const apiFetch = vi.fn().mockResolvedValue({
			configured: true,
			siteUrl: 'https://give.example.org',
			forms: [
				{ id: 'frm_annual', name: 'Annual Fund' },
				{ id: 'frm_general', name: 'General Fund' }
			],
			error: null
		});

		const harness = mountEditor({
			config: { siteUrl: 'https://give.example.org' },
			apiFetch
		});

		await vi.waitFor(() => {
			expect(findFormSelect(harness.getTree())).toBeDefined();
		});

		(findFormSelect(harness.getTree()).props.onChange as (value: string) => void)('frm_general');

		expect(harness.getAttributes()).toEqual({
			formId: 'frm_general',
			formName: 'General Fund'
		});

		const formElements = findAll(harness.getTree(), (n) => n.type === 'bg-donate-form');
		expect(formElements).toHaveLength(1);
		expect(formElements[0]?.props.form).toBe('frm_general');
		expect(harness.canvasDoc.body.querySelector('[inert] bg-donate-form')).not.toBeNull();

		// the preview iframe has its own custom element registry.
		expect(document.head.querySelectorAll('script')).toHaveLength(0);
		const scripts = Array.from(harness.canvasDoc.head.querySelectorAll('script'));
		expect(scripts).toHaveLength(1);
		expect(scripts[0]?.getAttribute('src')).toBe('https://give.example.org/embed.js');
		expect(scripts[0]?.async).toBe(true);
		(findFormSelect(harness.getTree()).props.onChange as (value: string) => void)('frm_annual');
		expect(harness.canvasDoc.head.querySelectorAll('script')).toHaveLength(1);
		expect(findAll(harness.getTree(), (n) => n.type === 'bg-donate-form')[0]?.props.form).toBe(
			'frm_annual'
		);

		(findFormSelect(harness.getTree()).props.onChange as (value: string) => void)('');
		expect(harness.getAttributes()).toEqual({ formId: '', formName: '' });
		expect(findAll(harness.getTree(), (n) => n.type === 'bg-donate-form')).toHaveLength(0);
		harness.unmount();
	});

	it('syncs a renamed form by ID', async () => {
		const renamed = mountEditor({
			initialAttributes: { formId: 'frm_general', formName: 'Old General Name' },
			config: { siteUrl: 'https://give.example.org' },
			apiFetch: vi.fn().mockResolvedValue({
				configured: true,
				siteUrl: 'https://give.example.org',
				forms: [{ id: 'frm_general', name: 'General Fund' }],
				error: null
			})
		});
		await vi.waitFor(() => {
			expect(renamed.getAttributes()).toEqual({
				formId: 'frm_general',
				formName: 'General Fund'
			});
		});
		renamed.unmount();
	});

	it.each([
		['frm_retired', 'Old Campaign', 'Old Campaign', 'frm_retired'],
		['', 'Old Campaign', 'General Fund', 'Old Campaign'],
		['', 'Food &amp;amp; Water', 'Food & Water', 'Food &amp;amp; Water']
	])(
		'leaves the missing selection unchanged for ID "%s" and name "%s"',
		async (formId, formName, activeName, expected) => {
			const missing = mountEditor({
				initialAttributes: { formId, formName },
				config: { siteUrl: 'https://give.example.org' },
				apiFetch: vi.fn().mockResolvedValue({
					configured: true,
					siteUrl: 'https://give.example.org',
					forms: [{ id: 'frm_replacement', name: activeName }],
					error: null
				})
			});
			await vi.waitFor(() => {
				const notices = findAll(missing.getTree(), (n) => n.type === 'Notice');
				expect(notices).toHaveLength(1);
				expect(notices[0]?.props.status).toBe('error');
				expect(textContent(notices[0])).toContain(
					`No active form matches "${expected}" on https://give.example.org.`
				);
			});
			expect(missing.getAttributes()).toEqual({ formId, formName });
			expect(findAll(missing.getTree(), (n) => n.type === 'bg-donate-form')).toHaveLength(0);
			missing.unmount();
		}
	);

	it('leaves focus where the editor moved it during a canvas refresh', async () => {
		let finishRefresh!: (value: unknown) => void;
		const pending = new Promise((resolve) => {
			finishRefresh = resolve;
		});
		const apiFetch = vi
			.fn()
			.mockResolvedValueOnce({ configured: false, forms: [] })
			.mockReturnValueOnce(pending);
		const harness = mountEditor({ config: { canManageSettings: false }, apiFetch });
		const doc = harness.canvasDoc;
		const refresh = await vi.waitFor(() => {
			const button = doc.querySelector('button');
			if (!button) throw new Error('Missing canvas refresh button');
			return button;
		});
		refresh.focus();
		refresh.click();
		const nextBlock = doc.createElement('input');
		doc.body.appendChild(nextBlock);
		nextBlock.focus();
		finishRefresh({
			configured: true,
			siteUrl: 'https://give.example.org',
			forms: [{ id: 'frm_fresh', name: 'Fresh Form' }]
		});
		await vi.waitFor(() => expect(doc.querySelector('select')).not.toBeNull());
		expect(doc.activeElement).toBe(nextBlock);
		harness.unmount();
	});

	it.each([
		['General Fund', 'General Fund', 'General Fund'],
		['GENERAL FUND', 'General Fund', 'general fund'],
		['ΚΌΣΜΟΣ', 'Κόσμος', 'Κόσμοσ']
	])(
		'asks the editor to choose between ambiguous matches for "%s"',
		async (formName, firstName, secondName) => {
			const siteUrl = 'https://give.example.org';
			const first = { id: 'frm_a', name: firstName };
			const harness = mountEditor({
				initialAttributes: { formName },
				apiFetch: vi
					.fn()
					.mockResolvedValueOnce({
						configured: true,
						siteUrl,
						forms: [first, { id: 'frm_b', name: secondName }]
					})
					.mockResolvedValueOnce({
						configured: true,
						siteUrl,
						forms: [{ id: 'frm_b', name: 'Annual Fund' }, first]
					})
			});
			await vi.waitFor(() => expect(findFormSelect(harness.getTree())).toBeDefined());
			expect(harness.getAttributes()).toEqual({ formId: '', formName });
			expect(findAll(harness.getTree(), (n) => n.type === 'bg-donate-form')).toHaveLength(0);
			const notice = findAll(harness.getTree(), (n) => n.type === 'Notice')[0];
			expect(textContent(notice)).toContain(`More than one active form matches "${formName}"`);
			const picker = harness.canvasDoc.querySelector('select');
			if (!picker) throw new Error('Missing canvas picker');
			const secondLabel = `${secondName} (ID frm_b)`;
			expect(
				Array.from(picker.options, (option) => ({ label: option.textContent, value: option.value }))
			).toEqual([
				{ label: 'Select a donation form', value: '' },
				{ label: `${firstName} (ID frm_a)`, value: 'frm_a' },
				{ label: secondLabel, value: 'frm_b' }
			]);
			picker.value = 'frm_b';
			picker.dispatchEvent(new Event('change'));
			expect(harness.getAttributes()).toEqual({ formId: 'frm_b', formName: secondName });
			expect(findFormSelect(harness.getTree()).props.value).toBe('frm_b');
			expect(harness.canvasDoc.body.textContent).toContain(secondName);
			expect(harness.canvasDoc.body.textContent).toContain('frm_b');
			expect(findAll(harness.getTree(), (n) => n.type === 'bg-donate-form')[0]?.props.form).toBe(
				'frm_b'
			);

			const refresh = findButton(harness.getTree(), 'Refresh forms');
			expect(refresh.props.disabled).toBeFalsy();
			(refresh.props.onClick as () => void)();
			await vi.waitFor(() => {
				expect(harness.getAttributes()).toEqual({ formId: 'frm_b', formName: 'Annual Fund' });
			});
			expect(findFormSelect(harness.getTree()).props.value).toBe('frm_b');
			expect(harness.canvasDoc.body.textContent).toContain('Annual Fund');
			expect(findAll(harness.getTree(), (n) => n.type === 'bg-donate-form')[0]?.props.form).toBe(
				'frm_b'
			);
			harness.unmount();
		}
	);

	it.each([
		['Κόσμοσ', 'Κόσμος', 'Κόσμοσ'],
		['GENERAL  FUND', 'General Fund', 'General  Fund']
	])(
		'resolves "%s" and shows IDs for both similar labels',
		async (formName, firstName, secondName) => {
			const harness = mountEditor({
				initialAttributes: { formName },
				apiFetch: vi.fn().mockResolvedValue({
					configured: true,
					siteUrl: 'https://give.example.org',
					forms: [
						{ id: 'frm_a', name: firstName },
						{ id: 'frm_b', name: secondName }
					]
				})
			});
			const picker = await vi.waitFor(() => findFormSelect(harness.getTree()));
			expect(harness.getAttributes()).toEqual({ formId: 'frm_b', formName: secondName });
			expect(picker.props.options).toEqual([
				{ label: 'Select a donation form', value: '' },
				{ label: `${firstName} (ID frm_a)`, value: 'frm_a' },
				{ label: `${secondName} (ID frm_b)`, value: 'frm_b' }
			]);
			expect(harness.canvasDoc.body.textContent).toContain('ID frm_b');
			harness.unmount();
		}
	);

	it.each(['Food &amp; Water', 'Food &#038; Water'])(
		'resolves the saved name "%s" after WordPress escapes it',
		async (formName) => {
			const harness = mountEditor({
				initialAttributes: { formName },
				apiFetch: vi.fn().mockResolvedValue({
					configured: true,
					siteUrl: 'https://give.example.org',
					forms: [{ id: 'frm_food', name: 'Food & Water' }]
				})
			});
			await vi.waitFor(() => expect(findFormSelect(harness.getTree())).toBeDefined());
			expect(harness.getAttributes()).toEqual({ formId: 'frm_food', formName: 'Food & Water' });
			harness.unmount();
		}
	);

	it('requires an explicit choice if the literal and decoded names refer to different forms', async () => {
		const harness = mountEditor({
			initialAttributes: { formName: 'Food &amp; Water' },
			apiFetch: vi.fn().mockResolvedValue({
				configured: true,
				siteUrl: 'https://give.example.org',
				forms: [
					{ id: 'frm_literal', name: 'Food &amp; Water' },
					{ id: 'frm_decoded', name: 'Food & Water' }
				]
			})
		});
		await vi.waitFor(() => expect(findFormSelect(harness.getTree())).toBeDefined());
		expect(harness.getAttributes().formId).toBe('');
		expect(harness.canvasDoc.querySelector('bg-donate-form')).toBeNull();
		expect(textContent(harness.getTree())).toContain('More than one active form matches');
		harness.unmount();
	});

	it('matches saved formName with exact-case priority, case-insensitive fallback, and syncs formId', async () => {
		const exactCase = mountEditor({
			initialAttributes: { formName: 'Annual Appeal' },
			config: { siteUrl: 'https://give.example.org' },
			apiFetch: vi.fn().mockResolvedValue({
				configured: true,
				siteUrl: 'https://give.example.org',
				forms: [
					{ id: 'frm_lower', name: 'annual appeal' },
					{ id: 'frm_exact', name: 'Annual Appeal' }
				],
				error: null
			})
		});
		await vi.waitFor(() => {
			expect(exactCase.getAttributes()).toEqual({
				formId: 'frm_exact',
				formName: 'Annual Appeal'
			});
		});
		exactCase.unmount();

		const caseInsensitive = mountEditor({
			initialAttributes: { formId: '', formName: '  éCOLE (a+b) / #1  ' },
			config: { siteUrl: 'https://give.example.org' },
			apiFetch: vi.fn().mockResolvedValue({
				configured: true,
				siteUrl: 'https://give.example.org',
				forms: [
					{ id: 'frm_ten', name: 'École (A+B) / #10' },
					{ id: 'frm_one', name: 'École (A+B) / #1' }
				],
				error: null
			})
		});
		await vi.waitFor(() => {
			expect(caseInsensitive.getAttributes()).toEqual({
				formId: 'frm_one',
				formName: 'École (A+B) / #1'
			});
		});
		caseInsensitive.unmount();
	});

	it.each([true, false])(
		'guides staff when WordPress supplies no error message (admin %s)',
		async (canManageSettings) => {
			for (const siteUrl of ['https://give.example.org', '']) {
				const harness = mountEditor({
					config: { siteUrl, canManageSettings },
					apiFetch: vi.fn().mockRejectedValue(siteUrl ? {} : { message: '   ' })
				});
				await vi.waitFor(() => {
					const notice = findAll(harness.getTree(), (n) => n.type === 'Notice')[0];
					const text = textContent(notice);
					expect(text).toContain(siteUrl || 'Could not load donation forms');
					expect(text).toMatch(
						canManageSettings ? /check.*address.*Settings/i : /administrator.*check.*address/i
					);
					if (!canManageSettings) expect(text).not.toContain('under Settings');
				});
				harness.unmount();
			}
		}
	);

	it('ignores an in-flight response after unmount', async () => {
		let resolvePending!: (value: unknown) => void;
		const pending = new Promise((resolve) => {
			resolvePending = resolve;
		});
		const harness = mountEditor({
			initialAttributes: { formId: 'frm_general', formName: 'General Fund' },
			config: { siteUrl: 'https://give.example.org' },
			apiFetch: vi.fn().mockReturnValue(pending)
		});

		harness.unmount();
		resolvePending({
			configured: true,
			siteUrl: 'https://give.example.org',
			forms: [{ id: 'frm_general', name: 'Renamed Fund' }],
			error: null
		});
		await pending;

		expect(harness.getAttributes()).toEqual({ formId: 'frm_general', formName: 'General Fund' });
		expect(harness.canvasDoc.head.querySelectorAll('script')).toHaveLength(0);
	});

	it('never injects a script for a non-http siteUrl even when a form matches', async () => {
		const apiFetch = vi.fn().mockResolvedValue({
			configured: true,
			siteUrl: 'javascript:alert(1)',
			forms: [{ id: 'frm_general', name: 'General Fund' }],
			error: null
		});

		const harness = mountEditor({
			initialAttributes: { formId: 'frm_general', formName: 'General Fund' },
			config: { siteUrl: 'javascript:alert(1)' },
			apiFetch
		});

		await vi.waitFor(() => {
			expect(findAll(harness.getTree(), (n) => n.type === 'bg-donate-form')).toHaveLength(1);
		});
		expect(harness.canvasDoc.head.querySelectorAll('script')).toHaveLength(0);
	});
});
