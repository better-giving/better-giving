import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, useActionData, useLocation } from 'react-router';
import { describe, expect, it, onTestFinished } from 'vitest';
import { toasts, withToasts } from '$lib/admin/toasts.testing';
import { UNREACHED } from '$lib/admin/unreached';
import { WHICH_FORM } from '$lib/forms/definition';
import Programs, { clientAction } from './_app.admin.programs._index';

// what the programs list offers, and that a press on it is sent once.
//
// mounted rather than rendered to a string, because every way on from here is a `Link` or a form the
// router carries. it is not the browser spec AGENTS.md bans over a dashboard screen: nothing here
// reads a computed style.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * mounts `tree` into a document that lives as long as the case, and hands back its root element.
 *
 * `appendChild` rather than `append`: worker-configuration.d.ts declares HTMLRewriter's `Element`,
 * which merges into the DOM's and brings an `append(content, options)` that wins here.
 */
function mount(tree: ReactNode): HTMLElement {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(withToasts(tree)));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

type Loaded = Parameters<typeof Programs>[0]['loaderData'];
type Row = Loaded['programs'][number];

const NEW_ID = '019fb700-0000-7000-8000-000000000401';
const PHOTO = '0192a4c1-0000-7000-8000-000000000001';

const WELLS: Row = {
	id: 'prg_wells',
	name: 'Riverbank wells',
	imageId: PHOTO,
	status: 'active',
	kept: false
};
const LEGACY: Row = {
	id: 'prg_legacy',
	name: 'Legacy appeal',
	imageId: null,
	status: 'archived',
	kept: false
};

/**
 * the screen over whatever the loader hands it, and the body of each press it sends. a press is never
 * answered, so it stays in flight, unless `refused` is what the action says to it or `offline` keeps
 * it from the server. `address` is where the reader stands, which starts on the question when there
 * is one.
 */
function screen(over: Partial<Loaded> = {}, refused?: string, { offline = false } = {}) {
	const posted: Record<string, string>[] = [];
	let address = '';
	const Stub = createRoutesStub([
		{
			path: '/admin/programs',
			Component: () => {
				const { pathname, search } = useLocation();
				address = pathname + search;
				return createElement(Programs as never, {
					loaderData: {
						programs: [WELLS, LEGACY],
						newId: NEW_ID,
						deleting: null,
						landed: null,
						...over
					} satisfies Loaded,
					actionData: useActionData(),
					params: {},
					matches: []
				});
			},
			action: (args) =>
				clientAction({
					...args,
					serverAction: async () => {
						if (offline) throw new TypeError('Failed to fetch');
						const body = await args.request.formData();
						posted.push(
							Object.fromEntries([...body].map(([name, value]) => [name, String(value)]))
						);
						if (refused === undefined) return new Promise<never>(() => {});
						return {
							form: {
								id: body.get(WHICH_FORM),
								result: { status: 'error', error: { '': [refused] } }
							}
						};
					}
				} as never)
		},
		{ path: '/admin/programs/:id', Component: () => null }
	]);
	const query = over.deleting ? `?delete=${over.deleting.id}` : '';
	const root = mount(createElement(Stub, { initialEntries: [`/admin/programs${query}`] }));
	return { root, posted, address: () => address };
}

/** a control anywhere in the document, since the dialog may stand outside the screen's root. */
function named(label: string): HTMLElement {
	const found = [...document.querySelectorAll<HTMLElement>('button, a')].find(
		(one) => (one.getAttribute('aria-label') ?? one.textContent) === label
	);
	if (found === undefined) throw new Error(`the screen drew no control named "${label}"`);
	return found;
}

async function press(control: HTMLElement): Promise<void> {
	await act(async () => control.click());
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
}

const dialog = () => document.querySelector('dialog');

describe('Create program', () => {
	it('stands in the page heading, on an empty list and a populated one alike', () => {
		for (const programs of [[], [WELLS, LEGACY]]) {
			const { root } = screen({ programs });
			const actions = root.querySelector('.ds-page-header .ds-page-actions');
			expect(actions?.textContent).toBe('Create program');
		}
	});

	it('sends the page’s own id once, however often it is pressed', async () => {
		const { posted } = screen();
		const button = named('Create program');
		await press(button);
		await press(button);
		expect(posted).toEqual([{ [WHICH_FORM]: 'program-create', new_id: NEW_ID }]);
		expect(button.getAttribute('aria-disabled')).toBe('true');
	});

	it('says why nothing was created', async () => {
		const { root } = screen({}, 'Creating a program failed.');
		await press(named('Create program'));
		expect(root.textContent).toContain('Not created');
		expect(root.textContent).toContain('Creating a program failed.');
	});

	it('says so when the press never reached the server', async () => {
		const { root } = screen({}, undefined, { offline: true });
		await press(named('Create program'));
		expect(root.textContent).toContain(UNREACHED);
	});
});

describe('the rows', () => {
	it('draws each program’s photo, or an image mark for one without', () => {
		const { root } = screen();
		const [wells, legacy] = root.querySelectorAll('.adm-record');
		expect(wells?.querySelector('img')?.getAttribute('src')).toBe(`/image/${PHOTO}`);
		expect(legacy?.querySelector('img')).toBeNull();
		expect(legacy?.querySelector('.ds-avatar svg')).not.toBeNull();
	});

	it('offers Delete, which asks first, and Edit, the one way into the editor', () => {
		const { root } = screen({ programs: [WELLS] });
		expect(root.querySelector('.adm-record h2')?.textContent).toBe('Riverbank wells');
		expect(named('Delete Riverbank wells').getAttribute('href')).toBe(
			'/admin/programs?delete=prg_wells'
		);
		expect(named('Edit Riverbank wells').getAttribute('href')).toBe('/admin/programs/prg_wells');
		expect(root.querySelectorAll('a[href="/admin/programs/prg_wells"]')).toHaveLength(1);
	});

	it('holds Delete on an archived one still in use, and says why', async () => {
		const { address } = screen({ programs: [WELLS, { ...LEGACY, kept: true }] });
		const held = named('Delete Legacy appeal');

		held.focus();
		await press(held);

		expect(address()).toBe('/admin/programs');
		expect(document.activeElement).toBe(held);
		expect(document.getElementById(held.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
			'A gift, form or campaign uses this program.'
		);
	});

	it('marks the archived ones alone', () => {
		const { root } = screen();
		const [wells, legacy] = root.querySelectorAll('.adm-record');
		expect(wells?.textContent).not.toContain('Active');
		expect(legacy?.textContent).toContain('Archived');
	});

	it('says there are none yet on an empty list', () => {
		const { root } = screen({ programs: [] });
		expect(root.querySelector('h2')?.textContent).toBe('No programs yet');
		expect(root.textContent).toContain('Programs you add will show up here.');
		expect(root.querySelector('.adm-record')).toBeNull();
	});
});

describe('the delete’s question', () => {
	it('names the program and says one in use is archived instead', () => {
		screen({ deleting: WELLS });
		expect(dialog()?.textContent).toContain('Delete Riverbank wells?');
		expect(dialog()?.textContent).toContain(
			'If a gift, form or campaign uses it, it’s archived instead.'
		);
	});

	it('says nothing of one in use for an archived one, whose Delete is offered only while unused', () => {
		screen({ deleting: LEGACY });
		expect(dialog()?.textContent).toContain('This can’t be undone.');
		expect(dialog()?.textContent).not.toContain('uses it');
	});

	it('sends the delete once, however often it is pressed', async () => {
		const { posted } = screen({ deleting: WELLS });
		const button = named('Delete program');
		await press(button);
		await press(button);
		expect(posted).toEqual([{ [WHICH_FORM]: 'program-delete', program_id: 'prg_wells' }]);
	});

	it('takes the question off the address on Cancel and on Escape', async () => {
		const { address } = screen({ deleting: WELLS });
		expect(address()).toBe('/admin/programs?delete=prg_wells');
		expect(named('Cancel').getAttribute('href')).toBe('/admin/programs');
		await act(async () => {
			dialog()?.dispatchEvent(new Event('cancel', { cancelable: true }));
		});
		expect(address()).toBe('/admin/programs');
	});

	it('keeps the question up with the reason when nothing was deleted', async () => {
		screen({ deleting: LEGACY }, 'It stays archived.');
		await press(named('Delete program'));
		expect(dialog()?.textContent).toContain('Not deleted');
		expect(dialog()?.textContent).toContain('It stays archived.');
	});

	it('keeps the question up when the press never reached the server', async () => {
		screen({ deleting: WELLS }, undefined, { offline: true });
		await press(named('Delete program'));
		expect(dialog()?.textContent).toContain(UNREACHED);
	});
});

it.each([
	['deleted', { programs: [WELLS], landed: { outcome: 'deleted', id: null } }, 'Programs'],
	['archived', { landed: { outcome: 'archived', id: 'prg_legacy' } }, 'Legacy appeal']
] as const)(
	'says a program was %s and puts focus on the row it left, or the heading',
	async (outcome, over, focused) => {
		screen(over as Partial<Loaded>);
		expect(document.activeElement?.textContent).toBe(focused);
		expect(await toasts()).toEqual([`Program ${outcome}`]);
	}
);
