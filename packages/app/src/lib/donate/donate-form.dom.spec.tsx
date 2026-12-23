import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { GiftFormReserve } from '../server/pages/reserve';
import * as copy from './copy';
import {
	DonateForm,
	type DonateFormProps,
	GIFT_FORM_COLUMN,
	GIFT_FORM_CONTAINER,
	RESERVE_PANEL_PROPERTY
} from './donate-form';
import {
	elementAttributes,
	hydrateUpgraded,
	RESERVE,
	RESERVE_HEIGHTS,
	servedConfig
} from './hydrate-form.testing';
import { blocks, declared } from './page-colour.testing';

// the one place a donor page mounts the gift form (./donate-form.tsx): the reserved box the server
// writes in the element's place, at the steps the loader hands it, the element and its attributes
// as react mounts and keeps them once hydrated, the loader script, the program the element reports,
// and the preview's own definition of the element over the draft's config. what those steps are is
// the loader's, held by $lib/server/pages/reserve.spec.ts.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const element = vi.hoisted(() => ({
	createFormRuntime: vi.fn(
		(_origin: string, _doc: Document, loadConfig: () => Promise<unknown>) => ({ loadConfig })
	),
	defineDonateForm: vi.fn()
}));
vi.mock('@better-giving/form/element', () => element);
// `restoreMocks` in vitest.config.ts restores spies and leaves these `vi.fn` counts standing
beforeEach(() => vi.clearAllMocks());

const CONFIG = servedConfig('ff000000-0000-4000-8000-000000000001');
const BOX = { config: CONFIG, reserve: RESERVE_HEIGHTS } as const;

const BOXES = ':is([data-gift-form-reserve], bg-donate-form)';

/**
 * what the column's sheet hands its box: the panel's height on the column, and `--donate-reserve`
 * at each card width the sheet names, the first under no condition.
 */
function heldBy(holder: ParentNode): {
	panel: string | undefined;
	steps: [string, string | undefined][];
} {
	const column = holder.querySelector(GIFT_FORM_COLUMN);
	const sheet = column?.querySelector(':scope > style');
	if (!column || !sheet) throw new Error('no column holding a sheet');
	const at = `[data-gift-form="${column.getAttribute('data-gift-form')}"]`;
	const box = `${at} > ${BOXES}`;
	const read = blocks(sheet.textContent ?? '');
	return {
		panel: declared(read, at)[RESERVE_PANEL_PROPERTY],
		steps: read.flatMap(({ at: [outer, inner], decls }) => {
			if (outer === box && inner === undefined) return [['', decls['--donate-reserve']]];
			const from = new RegExp(`^@container ${GIFT_FORM_CONTAINER} \\(min-width: (.+)\\)$`).exec(
				outer ?? ''
			)?.[1];
			return from !== undefined && inner === box ? [[from, decls['--donate-reserve']]] : [];
		})
	};
}

/** what `heldBy` reads where the column holds `reserve`. */
function holding(reserve: GiftFormReserve): ReturnType<typeof heldBy> {
	return {
		panel: `${reserve.panel}px`,
		steps: reserve.steps.map((step, at) => [at === 0 ? '' : `${step.from}px`, `${step.height}px`])
	};
}

function served(props: DonateFormProps): HTMLElement {
	const holder = document.createElement('div');
	holder.innerHTML = renderToString(<DonateForm {...props} />);
	return holder;
}

function mount(props: DonateFormProps) {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	act(() => {
		root.render(<DonateForm {...props} />);
	});
	onTestFinished(() => {
		act(() => {
			root.unmount();
		});
		host.remove();
	});
	const node = host.querySelector('bg-donate-form');
	if (node === null) throw new Error('no bg-donate-form');
	return {
		host,
		node,
		rerender: (next: DonateFormProps) => act(() => root.render(<DonateForm {...next} />))
	};
}

describe('the server’s first html', () => {
	it('writes the reserved box and no element in the form’s column, with the loader', () => {
		const html = renderToString(
			<DonateForm {...BOX} program="" programId="prog-food" openMonthly openTribute />
		);
		expect(html).not.toContain('<bg-donate-form');
		expect(html).toContain('<script src="/embed.js" async="">');
		const holder = document.createElement('div');
		holder.innerHTML = html;
		expect(holder.querySelectorAll(RESERVE)).toHaveLength(1);
		expect(holder.querySelectorAll(`${GIFT_FORM_COLUMN} > ${RESERVE}`)).toHaveLength(1);
		// the snippet's own rule (`PRE_UPGRADE_RESERVATION_CSS`) is the pasted page's, not this one's
		expect(html).not.toContain(':not(:defined)');
	});

	it.each<GiftFormReserve>([
		RESERVE_HEIGHTS,
		{
			steps: [
				{ from: 240, height: 557.84375 },
				{ from: 258.984375, height: 535.34375 },
				{ from: 416, height: 551.34375 }
			],
			panel: 551.34375
		},
		{ steps: [{ from: 240, height: 499.5 }], panel: 441.5 }
	])('draws the box at the loader’s steps, by the card’s width', (reserve) => {
		expect(heldBy(served({ config: CONFIG, reserve }))).toEqual(holding(reserve));
	});

	it('names its own column in its sheet, so two forms on a page hold two reserves', () => {
		const holder = document.createElement('div');
		holder.innerHTML = renderToString(
			<>
				<DonateForm {...BOX} />
				<DonateForm config={CONFIG} reserve={{ ...RESERVE_HEIGHTS, panel: 1 }} />
			</>
		);
		const columns = [...holder.querySelectorAll(GIFT_FORM_COLUMN)];
		expect(new Set(columns.map((column) => column.getAttribute('data-gift-form'))).size).toBe(2);
		for (const column of columns)
			expect(column.querySelector('style')?.textContent).toContain(
				`[data-gift-form="${column.getAttribute('data-gift-form')}"]`
			);
	});

	it('holds words a screen reader reads at the box, that the gift form is loading, hidden from sight', () => {
		const reserved = served(BOX).querySelector(RESERVE);
		expect(reserved?.getAttribute('role')).toBe('status');
		expect(reserved?.hasAttribute('aria-busy')).toBe(false);
		expect(
			[...(reserved?.children ?? [])].map((child) => [child.className, child.textContent])
		).toEqual([['vh', copy.GIFT_FORM_LOADING]]);
	});

	it('states the donor’s agreement to a sponsor’s terms under the form, outside it', () => {
		const config = {
			...CONFIG,
			sponsor: {
				legalName: 'Better Giving, Inc.',
				ein: CONFIG.ein,
				termsUrl: 'https://sponsor.example/terms-of-use/',
				privacyUrl: 'https://sponsor.example/privacy-policy/'
			}
		};
		const { node } = mount({ ...BOX, config });
		expect(node.localName).toBe('bg-donate-form');
		const line = node.nextElementSibling;
		expect(line?.textContent).toBe(
			`${config.deductibilityStatement} Your donation is made to Better Giving, a tax-exempt US 501(c)(3) charity that grants unrestricted funds to ${config.orgLegalName} on your behalf. As a legal matter, Better Giving must provide any donations to ${config.orgLegalName} on an unrestricted basis, regardless of any designations or restrictions made by you. By making a donation to Better Giving, you agree to our Terms of Service, Privacy Policy.`
		);
		expect(
			[...(line?.querySelectorAll('a') ?? [])].map((link) => [
				link.getAttribute('href'),
				link.getAttribute('target'),
				link.getAttribute('rel'),
				link.getAttribute('aria-label')
			])
		).toEqual([
			[
				config.sponsor.termsUrl,
				'_blank',
				'noopener noreferrer',
				'Terms of Service, opens in a new tab'
			],
			[
				config.sponsor.privacyUrl,
				'_blank',
				'noopener noreferrer',
				'Privacy Policy, opens in a new tab'
			]
		]);
		// the server draws it too, so it stands before the form's script runs.
		expect(served({ ...BOX, config }).textContent).toContain(
			'Your donation is made to Better Giving'
		);
	});

	it('states nothing under a form with no sponsor', () => {
		const { node } = mount(BOX);
		expect(node.nextElementSibling).toBeNull();
	});

	it('writes no amount of its own', () => {
		expect(renderToString(<DonateForm {...BOX} />)).not.toMatch(/\$\d/);
	});
});

describe('hydrating the server’s html', () => {
	it('meets no mismatch where the element upgraded first, and mounts the element after', async () => {
		const { host, recovered, complained } = await hydrateUpgraded(
			<DonateForm {...BOX} program="" programId="prog-food" openMonthly openTribute />
		);
		expect(recovered).toEqual([]);
		expect(complained).not.toHaveBeenCalled();
		const forms = host.querySelectorAll('bg-donate-form');
		expect(forms).toHaveLength(1);
		expect(elementAttributes(forms[0])).toEqual([
			['form', CONFIG.formId],
			['program', ''],
			['program-id', 'prog-food'],
			['open-monthly', ''],
			['open-tribute', '']
		]);
		expect(host.querySelector(RESERVE)).toBeNull();
		expect(host.querySelector('[role="status"]')).toBeNull();
		expect(host.textContent).not.toContain(copy.GIFT_FORM_LOADING);
	});

	it('swaps the element into the box’s column, under the same steps', async () => {
		const { host, served: html } = await hydrateUpgraded(<DonateForm {...BOX} />);
		expect(host.querySelectorAll(`${GIFT_FORM_COLUMN} > bg-donate-form`)).toHaveLength(1);
		expect(heldBy(host)).toEqual(heldBy(html));
		expect(heldBy(host)).toEqual(holding(RESERVE_HEIGHTS));
	});

	it('hands on the program the element reports once it mounts', async () => {
		const onProgram = vi.fn();
		const { host } = await hydrateUpgraded(<DonateForm {...BOX} onProgram={onProgram} />);
		act(() => {
			host
				.querySelector('bg-donate-form')
				?.dispatchEvent(
					new CustomEvent('bg-donate:program', { detail: { programId: null, locked: false } })
				);
		});
		expect(onProgram).toHaveBeenCalledExactlyOnceWith({ programId: null, locked: false });
	});
});

describe('the mounted element', () => {
	it('carries the attributes it is handed and drops the ones taken away', () => {
		const { node, rerender } = mount({ ...BOX, program: '', openMonthly: true });
		expect(node.getAttribute('form')).toBe(CONFIG.formId);
		expect(node.getAttribute('program')).toBe('');
		expect(node.getAttribute('open-monthly')).toBe('');
		expect(node.hasAttribute('open-tribute')).toBe(false);
		expect(node.hasAttribute('program-id')).toBe(false);
		rerender({ ...BOX, program: 'prog-coats', openTribute: true });
		expect(node.getAttribute('program')).toBe('prog-coats');
		expect(node.hasAttribute('open-monthly')).toBe(false);
		expect(node.getAttribute('open-tribute')).toBe('');
	});

	it('hands on the program the element reports', () => {
		const onProgram = vi.fn();
		const { node } = mount({ ...BOX, onProgram });
		act(() => {
			node.dispatchEvent(
				new CustomEvent('bg-donate:program', { detail: { programId: 'prog-food', locked: true } })
			);
		});
		expect(onProgram).toHaveBeenCalledExactlyOnceWith({ programId: 'prog-food', locked: true });
	});

	it('loads the element through the same-origin loader and defines nothing itself', () => {
		// a document of its own: react keeps one hoisted script per document for the run, so the
		// shared head answers for whichever test mounted first.
		const own = document.implementation.createHTMLDocument();
		const host = own.createElement('div');
		own.body.appendChild(host);
		const root = createRoot(host);
		onTestFinished(() => act(() => root.unmount()));
		expect(own.head.querySelector('script')).toBeNull();
		act(() => root.render(<DonateForm {...BOX} />));
		expect(own.head.querySelector('script[src="/embed.js"]')).not.toBeNull();
		expect(element.defineDonateForm).not.toHaveBeenCalled();
	});
});

describe('the preview of a draft', () => {
	it('defines the element over the draft’s config on this origin, and loads no loader', async () => {
		expect(renderToString(<DonateForm {...BOX} preview />)).not.toContain('<script');
		mount({ ...BOX, preview: true });
		await act(async () => {
			await vi.waitFor(() => expect(element.defineDonateForm).toHaveBeenCalledOnce());
		});
		const [origin, doc, loadConfig] = element.createFormRuntime.mock.calls[0] ?? [];
		expect(origin).toBe(window.location.origin);
		expect(doc).toBe(document);
		await expect(loadConfig?.()).resolves.toBe(CONFIG);
		expect(element.defineDonateForm).toHaveBeenCalledWith(
			element.createFormRuntime.mock.results[0]?.value
		);
	});
});
