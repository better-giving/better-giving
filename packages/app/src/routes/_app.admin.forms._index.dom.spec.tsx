import { act, createElement, type ReactNode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, data, redirect, useActionData, useLocation } from 'react-router';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { withToasts } from '$lib/admin/toasts.testing';
import { browserIn } from '$lib/admin/viewer-time.testing';
import { WHICH_FORM } from '$lib/forms/definition';
import { FORM_FILTERS } from '$lib/server/forms/list-filters';
import DonationForms from './_app.admin.forms._index';

// the forms list as a member reads it, and what its dialogs hold and send. mounted because every way on
// from here is a `Link` or a form the router carries.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** mounts `tree` into a document that lives as long as the case, and hands back its root element. */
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

type Loaded = Parameters<typeof DonationForms>[0]['loaderData'];
type Row = Loaded['rows'][number];

const NEW_ID = 'frm_0123456789abcdef';

const GENERAL: Row = {
	id: 'frm_general',
	name: 'General Fund',
	status: 'live',
	program: 'Riverbank wells',
	raised: '$1,250.00',
	goal: '$5,000.00',
	donations: 12,
	createdAt: '2026-12-24T03:00:00.000Z'
};
const APPEAL: Row = {
	id: 'frm_appeal',
	name: 'Winter Appeal',
	status: 'draft',
	program: null,
	raised: '$0.00',
	goal: null,
	donations: 0,
	createdAt: '2026-12-01T15:00:00.000Z'
};

const CREATING = {
	newId: NEW_ID,
	programs: [{ value: 'prg_wells', label: 'Riverbank wells' }]
};

type Refusal = { form: string; error: Record<string, string[]> };

/**
 * the screen at `search` over whatever the loader hands it, and the body of each press it sends. a
 * press stays in flight unless `answer` is what the action says to it: a refusal, or a redirect to a
 * list that never finishes loading. `reload` hands the screen what a
 * later load read.
 */
function screen(search = '', over: Partial<Loaded> = {}, answer?: Refusal | 'redirect') {
	const posted: { to: string; body: Record<string, string> }[] = [];
	let address = '';

	let reload: (next: Partial<Loaded>) => void = () => {};
	const Stub = createRoutesStub([
		{
			id: 'list',
			path: '/admin/forms',
			...(answer === 'redirect' ? { loader: () => new Promise<never>(() => {}) } : {}),
			Component: () => {
				const [read, setRead] = useState(over);
				reload = (next) => act(() => setRead({ ...read, ...next }));
				const { pathname, search: at } = useLocation();
				address = pathname + at;
				return createElement(DonationForms as never, {
					loaderData: {
						rows: [GENERAL, APPEAL],
						next: null,
						filters: [...FORM_FILTERS],
						only: null,
						giftsBlocked: false,
						creating: null,
						...read
					} satisfies Loaded,
					actionData: useActionData(),
					params: {},
					matches: []
				});
			},
			action: async ({ request }) => {
				const { pathname, search: to } = new URL(request.url);
				const body = Object.fromEntries(
					[...(await request.formData())].map(([name, value]) => [name, String(value)])
				);
				posted.push({ to: pathname + to, body });
				if (answer === undefined) return new Promise<never>(() => {});
				if (answer === 'redirect') return redirect('/admin/forms');
				return data(
					{
						form: {
							id: answer.form,
							result: { status: 'error', error: answer.error, initialValue: body }
						}
					},
					{ status: 400 }
				);
			}
		}
	]);
	const root = mount(
		createElement(Stub, {
			initialEntries: [`/admin/forms${search}`],
			hydrationData: { loaderData: { list: null } }
		})
	);
	return {
		root,
		posted,
		address: () => address,

		reload: (next: Partial<Loaded>) => reload(next)
	};
}

const cells = (row: Element | null | undefined) =>
	[...(row?.children ?? [])].map((cell) => cell.textContent?.replace(/View$/, '').trim());

/** a control anywhere in the document, by the name it is read by. */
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

/** Escape, as a browser says it to a shown dialog. */
const pressEscape = () =>
	act(async () => {
		dialog()?.dispatchEvent(new Event('cancel', { cancelable: true }));
	});

const box = (name: string) =>
	document.querySelector<HTMLInputElement | HTMLSelectElement>(`dialog [name="${name}"]`);

const GALA: Row = { ...GENERAL, id: 'frm_gala', name: 'Spring Gala' };

const names = (root: Element) => [...root.querySelectorAll('tbody tr')].map((row) => cells(row)[0]);

/** the list at `search` with `GENERAL` in its first batch and `GALA` in the one Load more read. */
async function loadedMore(search = '', only: Loaded['only'] = null) {
	const fetch = vi.fn(async () => Response.json({ kind: 'rows', rows: [GALA], next: null }));
	vi.stubGlobal('fetch', fetch);
	onTestFinished(() => {
		vi.unstubAllGlobals();
	});
	const drawn = screen(search, { rows: [GENERAL], next: 'after-general', only });
	await press(named('Load more'));
	return { ...drawn, fetch };
}

describe('the table', () => {
	it('says each form’s status, program, figures and day under its own head', () => {
		browserIn('America/New_York');
		const { root } = screen();
		const heads = [...root.querySelectorAll('thead th')].map((head) => {
			const label = head.getAttribute('aria-labelledby');
			return (label === null ? head : document.getElementById(label))?.textContent;
		});
		expect(heads).toEqual(['Form', 'Status', 'Program', 'Raised', 'Goal', 'Donations', 'Created']);
		const [general, appeal] = root.querySelectorAll('tbody tr');
		expect(cells(general)).toEqual([
			'General Fund',
			'Active',
			'Riverbank wells',
			'$1,250.00',
			'$5,000.00',
			'12',
			'Dec 23, 2026'
		]);
		expect(cells(appeal)).toEqual([
			'Winter Appeal',
			'Inactive',
			'—',
			'$0.00',
			'—',
			'0',
			'Dec 1, 2026'
		]);
		expect(general?.querySelector('th a')?.getAttribute('href')).toBe('/admin/forms/frm_general');
	});

	it('distinguishes two View links when the tags match', () => {
		const { root } = screen('', { rows: [GENERAL, { ...APPEAL, name: GENERAL.name }] });
		const labels = [...root.querySelectorAll('tbody a')].map((link) =>
			link.getAttribute('aria-label')
		);
		expect(labels).toHaveLength(2);
		expect(labels[0]).not.toBe(labels[1]);
	});

	it.each([
		[null, 'No forms yet', null],
		['live', 'No active forms found', 'Try another status.'],
		['draft', 'No inactive forms found', 'Try another status.']
	] as const)('keeps its heads and filter over an empty list (%s)', (only, title, line) => {
		const { root } = screen('', { rows: [], only });
		const note = root.querySelector('tbody td');
		expect(note?.textContent).toContain(title);
		if (line === null) expect(named('Create form').getAttribute('href')).toBe('/admin/forms?new');
		else expect(note?.textContent).toContain(line);
		expect(root.querySelectorAll('thead th')).toHaveLength(7);
		expect(root.querySelector('thead th button')).not.toBeNull();
	});

	it('asks Load more under its filter, and opens a form past the first batch', async () => {
		const { root, fetch } = await loadedMore('?status=active&after=old&confirm=disable', 'live');
		expect(fetch).toHaveBeenCalledExactlyOnceWith(
			`/admin/forms/more?${new URLSearchParams({ status: 'active', after: 'after-general' })}`,
			{ headers: { accept: 'application/json' } }
		);
		expect(names(root)).toEqual(['General Fund', 'Spring Gala']);

		expect(named('View Spring Gala').getAttribute('href')).toBe(
			'/admin/forms/frm_gala?status=active'
		);
		expect(named('Create form').getAttribute('href')).toBe('/admin/forms?status=active&new');
	});

	it('says an active form is not taking gifts while a blocker stands', () => {
		const { root } = screen('', { giftsBlocked: true });
		const [general, appeal] = root.querySelectorAll('tbody tr');
		expect(cells(general)[1]).toBe('Not taking gifts');
		expect(cells(appeal)[1]).toBe('Inactive');
		expect(named('View General Fund').getAttribute('href')).toBe('/admin/forms/frm_general');
		expect(named('View Winter Appeal').getAttribute('href')).toBe('/admin/forms/frm_appeal');
	});
});

describe('Create form', () => {
	/** the dialog answered: the one program there is, and a tag. */
	async function fillIn(): Promise<void> {
		await press(
			dialog()?.querySelector<HTMLElement>('[role="combobox"]') ?? named('Select program')
		);
		await press(
			document.querySelector<HTMLElement>('[data-part="item"][data-value="prg_wells"]') ??
				named('Riverbank wells')
		);
		(box('name') as HTMLInputElement).value = 'in example.org';
	}

	it('asks for a program and a tag, and sends them once with the page’s own id', async () => {
		const { posted } = screen('?status=active&new', { creating: CREATING }, 'redirect');
		expect(dialog()?.textContent).toContain('Create donation form');
		await fillIn();

		await press(named('Create donation form'));
		await press(named('Create donation form'));

		expect(posted).toEqual([
			{
				to: '/admin/forms?status=active&new&index',
				body: {
					[WHICH_FORM]: 'form-create',
					new_id: NEW_ID,
					program_id: 'prg_wells',
					name: 'in example.org'
				}
			}
		]);
		expect(named('Create donation form').getAttribute('aria-disabled')).toBe('true');
	});

	it('asks no program where none is active, and still states the box', () => {
		screen('?new', { creating: { ...CREATING, programs: [] } });
		expect(dialog()?.textContent).not.toContain('Select program');
		expect(box('program_id')?.value).toBe('');
	});

	it('keeps a program refusal visible even when no active programs remain', async () => {
		screen(
			'?new',
			{ creating: { ...CREATING, programs: [] } },
			{ form: 'form-create', error: { program_id: ['Choose an active program.'] } }
		);
		(box('name') as HTMLInputElement).value = 'in example.org';

		await press(named('Create donation form'));

		const describedBy = (
			dialog()?.querySelector('[role="combobox"]')?.getAttribute('aria-describedby') ?? ''
		)
			.split(' ')
			.map((id) => document.getElementById(id)?.textContent)
			.join();
		expect(describedBy).toContain('Choose an active program.');
	});

	it('keeps what was typed when the server refuses, and says why', async () => {
		screen(
			'?new',
			{ creating: CREATING },
			{
				form: 'form-create',
				error: { '': ['Creating this form failed and nothing was saved. Try again.'] }
			}
		);
		await fillIn();

		await press(named('Create donation form'));

		expect(dialog()?.textContent).toContain('Creating this form failed');
		expect(box('program_id')?.value).toBe('prg_wells');
		expect(box('name')?.value).toBe('in example.org');
	});

	it('says each refused answer at its own control', async () => {
		const error = { program_id: ['Choose an active program.'], name: ['Name this form.'] };
		screen('?new', { creating: CREATING }, { form: 'form-create', error });
		await fillIn();

		await press(named('Create donation form'));

		const describedBy = (control: Element | null | undefined) =>
			(control?.getAttribute('aria-describedby') ?? '')
				.split(' ')
				.map((id) => document.getElementById(id)?.textContent)
				.join();
		const program = describedBy(dialog()?.querySelector('[role="combobox"]'));
		expect(program).toContain('Choose an active program.');
		expect(program).not.toContain('Name this form.');
		expect(describedBy(box('name'))).toContain('Name this form.');
		expect(describedBy(box('name'))).not.toContain('Choose an active program.');
	});
});

it('Create form closes back to its filter by Cancel and by Escape', async () => {
	for (const close of [() => press(named('Cancel')), pressEscape]) {
		const { address, reload } = screen('?status=active&new', { creating: CREATING });
		await close();
		expect(address()).toBe('/admin/forms?status=active');
		reload({ creating: null });
	}
});
