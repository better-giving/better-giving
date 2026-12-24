import { act, createElement, type ReactNode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
	createRoutesStub,
	data,
	redirect,
	useActionData,
	useLocation,
	useNavigate
} from 'react-router';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { toasts, withToasts } from '$lib/admin/toasts.testing';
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
	donations: 12,
	createdAt: '2026-12-24T03:00:00.000Z'
};
const APPEAL: Row = {
	id: 'frm_appeal',
	name: 'Winter Appeal',
	status: 'draft',
	program: null,
	raised: '$0.00',
	donations: 0,
	createdAt: '2026-12-01T15:00:00.000Z'
};

const CREATING = {
	newId: NEW_ID,
	programs: [{ value: 'prg_wells', label: 'Riverbank wells' }]
};

/** the snippet as the loader hands it over. the strings stand in for the real ones. */
const EMBEDDING = {
	id: GENERAL.id,
	name: GENERAL.name,
	runtime: '<script src="https://example.org/embed.js" async></script>',
	element: '<bg-donate-form form="frm_general"></bg-donate-form>'
};

type Refusal = { form: string; error: Record<string, string[]> };

/**
 * the screen at `search` over whatever the loader hands it, and the body of each press it sends. a
 * press stays in flight unless `answer` is what the action says to it: a refusal, or a redirect to a
 * list that never finishes loading, or one that does (`disabled`). `reload` hands the screen what a
 * later load read.
 */
function screen(
	search = '',
	over: Partial<Loaded> = {},
	answer?: Refusal | 'redirect' | 'disabled'
) {
	const posted: { to: string; body: Record<string, string> }[] = [];
	let address = '';
	let back: () => void = () => {};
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
				const navigate = useNavigate();
				back = () => navigate(-1);
				return createElement(DonationForms as never, {
					loaderData: {
						rows: [GENERAL, APPEAL],
						next: null,
						filters: [...FORM_FILTERS],
						only: null,
						giftsBlocked: false,
						embedding: null,
						creating: null,
						disabling: null,
						undisabled: null,
						landed: null,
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
				if (answer === 'redirect' || answer === 'disabled') return redirect('/admin/forms');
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
		back: () => act(async () => back()),
		reload: (next: Partial<Loaded>) => reload(next)
	};
}

const cells = (row: Element | null | undefined) =>
	[...(row?.children ?? [])].map((cell) => cell.textContent?.trim());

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

const names = (root: Element) =>
	[...root.querySelectorAll('tbody th')].map((name) => name.textContent?.trim());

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
		expect(heads).toEqual([
			'Form',
			'Status',
			'Program',
			'Raised',
			'Donations',
			'Created',
			'Actions'
		]);
		const [general, appeal] = root.querySelectorAll('tbody tr');
		expect(cells(general)).toEqual([
			'General Fund',
			'Active',
			'Riverbank wells',
			'$1,250.00',
			'12',
			'Dec 23, 2026',
			'Disable'
		]);
		expect(cells(appeal)).toEqual([
			'Winter Appeal',
			'Inactive',
			'—',
			'$0.00',
			'0',
			'Dec 1, 2026',
			''
		]);
		expect(general?.querySelector('th a')?.getAttribute('href')).toBe('/admin/forms/frm_general');
		// both figures line up on their digits, under heads that do the same.
		for (const row of root.querySelectorAll('tr')) {
			expect([...row.children].map((cell) => cell.classList.contains('ds-num'))).toEqual([
				false,
				false,
				false,
				true,
				true,
				false,
				false
			]);
		}
	});

	it.each([
		[null, 'No forms found', 'Forms you create will show up here.'],
		['live', 'No active forms found', 'Try another status.'],
		['draft', 'No inactive forms found', 'Try another status.']
	] as const)('keeps its heads and filter over an empty list (%s)', (only, title, line) => {
		const { root } = screen('', { rows: [], only });
		const note = root.querySelector('tbody td');
		expect(note?.textContent).toContain(title);
		expect(note?.textContent).toContain(line);
		expect(root.querySelectorAll('thead th')).toHaveLength(7);
		expect(root.querySelector('thead th button')).not.toBeNull();
	});

	it('asks Load more under its filter, and lets a disabled row past the first batch go', async () => {
		const { root, fetch, reload } = await loadedMore('?status=active', 'live');
		expect(fetch).toHaveBeenCalledExactlyOnceWith(
			`/admin/forms/more?${new URLSearchParams({ status: 'active', after: 'after-general' })}`,
			{ headers: { accept: 'application/json' } }
		);
		expect(names(root)).toEqual(['General Fund', 'Spring Gala']);

		reload({ landed: { id: GALA.id } });

		expect(names(root)).toEqual(['General Fund']);
		expect(document.activeElement).toBe(root.querySelector('h1'));
	});

	it('keeps the rows Load more read behind a dialog', async () => {
		const { root, address } = await loadedMore('?status=active', 'live');

		await press(named('Disable Spring Gala'));

		expect(address()).toBe(`/admin/forms?status=active&disable=${GALA.id}`);
		expect(names(root)).toEqual(['General Fund', 'Spring Gala']);
	});

	it('draws a disabled row past the first batch as Inactive, and lands on its name', async () => {
		const { root, reload } = await loadedMore();

		reload({ landed: { id: GALA.id } });

		const row = root.querySelectorAll('tbody tr')[1];
		expect(cells(row)).toMatchObject({ 0: 'Spring Gala', 1: 'Inactive', 6: '' });
		expect(document.activeElement).toBe(root.querySelector('#form-name-frm_gala'));
	});

	it('says why a row past the first batch was not disabled, and stops offering it', async () => {
		const { root, reload } = await loadedMore();

		reload({ undisabled: { id: GALA.id, inactive: true, refusal: 'It is inactive.' } });

		const said = root.querySelector('[role="alert"]')?.textContent;
		expect(said).toContain('Not disabled');
		expect(said).toContain('It is inactive.');
		expect(document.activeElement).toBe(root.querySelector('h1'));
		const row = root.querySelectorAll('tbody tr')[1];
		expect(cells(row)).toMatchObject({ 0: 'Spring Gala', 1: 'Inactive', 6: '' });

		reload({ undisabled: { id: GALA.id, inactive: false, refusal: 'It is gone.' } });
		expect(names(root)).toEqual(['General Fund']);
	});

	it('lets an inactive row past the first batch go where only active ones are listed', async () => {
		const { root, reload } = await loadedMore('?status=active', 'live');

		reload({ undisabled: { id: GALA.id, inactive: true, refusal: 'It is inactive.' } });

		expect(names(root)).toEqual(['General Fund']);
	});

	it('moves the focus once for each form it could not disable', async () => {
		const { root, reload } = await loadedMore();
		const undisabled = { id: GALA.id, inactive: true, refusal: 'It is inactive.' };
		reload({ undisabled });
		named('Create form').focus();

		reload({ undisabled: { ...undisabled } });

		expect(document.activeElement).toBe(named('Create form'));
		expect(root.querySelector('[role="alert"]')).not.toBeNull();

		reload({ undisabled: { ...undisabled, id: APPEAL.id } });

		expect(document.activeElement).toBe(root.querySelector('h1'));
	});

	it('keeps its filter in the way to each dialog', () => {
		screen('?status=active', { rows: [GENERAL], only: 'live' });
		expect(named('Create form').getAttribute('href')).toBe('/admin/forms?status=active&new');
		expect(named('Disable General Fund').getAttribute('href')).toBe(
			'/admin/forms?status=active&disable=frm_general'
		);
		expect(named('Get the snippet for General Fund').getAttribute('href')).toBe(
			'/admin/forms?status=active&embed=frm_general'
		);
	});

	it('says an active form is not taking gifts while a blocker stands, and still offers Disable', () => {
		const { root } = screen('', { giftsBlocked: true });
		const [general, appeal] = root.querySelectorAll('tbody tr');
		expect(cells(general)).toMatchObject({
			1: 'Not taking gifts',
			6: 'Disable'
		});
		expect(general?.querySelector('.ds-badge')?.classList.contains('ds-badge-warning')).toBe(true);
		expect(cells(appeal)[1]).toBe('Inactive');
	});

	it('offers every form’s snippet, under one tip that repeats the name the press already says', () => {
		const { root } = screen();
		const presses = ['General Fund', 'Winter Appeal'].map((name) =>
			named(`Get the snippet for ${name}`)
		);
		expect(presses.map((one) => one.getAttribute('href'))).toEqual([
			'/admin/forms?embed=frm_general',
			'/admin/forms?embed=frm_appeal'
		]);
		const tip = root.querySelector('[role="tooltip"]');
		expect(tip?.textContent).toBe('Get the snippet');
		expect(tip?.getAttribute('aria-hidden')).toBe('true');
		expect(presses.map((one) => one.getAttribute('data-ds-tip'))).toEqual([tip?.id, tip?.id]);
		expect(document.querySelector('pre')).toBeNull();
	});
});

describe('the snippet', () => {
	it('is two blocks under the form’s name, in the order they are pasted', () => {
		screen('?embed=frm_general', { embedding: EMBEDDING });
		expect(dialog()?.querySelector('h2')?.textContent).toBe('General Fund');
		expect([...document.querySelectorAll('dialog pre')].map((slab) => slab.textContent)).toEqual([
			EMBEDDING.runtime,
			EMBEDDING.element
		]);
		const copies = [...document.querySelectorAll('dialog button')]
			.map((button) => button.getAttribute('aria-label') ?? '')
			.filter((name) => name.startsWith('Copy'));
		expect(copies).toEqual([
			'Copy the script for General Fund',
			'Copy the element for General Fund'
		]);
	});

	it('says where the form loads before the first block, with the way to change that', () => {
		screen('?embed=frm_general', { embedding: EMBEDDING });
		const where = named('the form’s own page');
		expect(where.getAttribute('href')).toBe('/admin/forms/frm_general#form-edit-origins');
		const slab = document.querySelector('dialog pre') as Element;
		expect(where.compareDocumentPosition(slab) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it('closes back to its filter, by its own way out and by Escape', async () => {
		for (const close of [() => press(named('Done')), pressEscape]) {
			const { address, reload } = screen('?status=active&embed=frm_general', {
				embedding: EMBEDDING
			});
			await close();
			expect(address()).toBe('/admin/forms?status=active');
			reload({ embedding: null });
		}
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
		const { posted } = screen('?status=active&new', { creating: CREATING });
		expect(dialog()?.textContent).toContain('Create donation form');
		await fillIn();

		await press(named('Submit'));
		await press(named('Submit'));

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
		expect(named('Submit').getAttribute('aria-disabled')).toBe('true');
	});

	it('asks no program where none is active, and still states the box', () => {
		screen('?new', { creating: { ...CREATING, programs: [] } });
		expect(dialog()?.textContent).not.toContain('Select program');
		expect(box('program_id')?.value).toBe('');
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

		await press(named('Submit'));

		expect(dialog()?.textContent).toContain('Creating this form failed');
		expect(box('program_id')?.value).toBe('prg_wells');
		expect(box('name')?.value).toBe('in example.org');
	});

	it('says each refused answer at its own control', async () => {
		const error = { program_id: ['Choose an active program.'], name: ['Name this form.'] };
		screen('?new', { creating: CREATING }, { form: 'form-create', error });
		await fillIn();

		await press(named('Submit'));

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

it.each([
	['Create form', 'new', { creating: CREATING }],
	['Disable', 'disable=frm_general', { disabling: { id: GENERAL.id, name: GENERAL.name } }]
])('%s closes back to its filter, by Cancel and by Escape', async (_, asks, over) => {
	for (const close of [() => press(named('Cancel')), pressEscape]) {
		const { address, reload } = screen(`?status=active&${asks}`, over);
		await close();
		expect(address()).toBe('/admin/forms?status=active');
		reload({ creating: null, disabling: null });
	}
});

describe('Disable', () => {
	const DISABLING = { disabling: { id: GENERAL.id, name: GENERAL.name } };

	it('asks first, and sends the form once, through the redirect’s load as well', async () => {
		const { posted } = screen('?status=active&disable=frm_general', DISABLING, 'redirect');
		expect(dialog()?.textContent).toContain('Disable form');
		expect(dialog()?.textContent).toContain(
			'Are you sure you want to disable this form? It will no longer accept donations.'
		);

		await press(named('Proceed'));
		await press(named('Proceed'));

		expect(posted).toEqual([
			{
				to: '/admin/forms?status=active&disable=frm_general&index',
				body: { [WHICH_FORM]: 'form-disable', form_id: 'frm_general' }
			}
		]);
		expect(named('Proceed').getAttribute('aria-disabled')).toBe('true');
	});

	it('leaves no way Back to the question once the form is disabled', async () => {
		const { address, back } = screen('?disable=frm_general', DISABLING, 'disabled');
		await press(named('Proceed'));
		expect(address()).toBe('/admin/forms');

		await back();

		expect(address()).toBe('/admin/forms');
	});

	it('says a refusal in the question, and on the page once there is no question', async () => {
		const refused = { form: 'form-disable', error: { '': ['Nothing was disabled: gone.'] } };
		const { root, reload } = screen('?disable=frm_general', DISABLING, refused);
		await press(named('Proceed'));
		expect(dialog()?.textContent).toContain('Nothing was disabled: gone.');
		expect(document.body.textContent?.split('Not disabled')).toHaveLength(2);

		reload({ disabling: null });

		expect(dialog()).toBeNull();
		expect(root.querySelector('[role="alert"]')?.textContent).toContain(
			'Nothing was disabled: gone.'
		);
	});

	it('lands on the form’s name with a toast', async () => {
		const { root } = screen('', { landed: { id: APPEAL.id } });
		expect(document.activeElement).toBe(root.querySelector('#form-name-frm_appeal'));
		expect(await toasts()).toEqual(['Form deactivated']);
	});

	it('lands on the heading where the filter let the row go', async () => {
		const { root } = screen('?status=active', {
			rows: [GENERAL],
			only: 'live',
			landed: { id: APPEAL.id }
		});
		expect(document.activeElement).toBe(root.querySelector('h1'));
		expect(await toasts()).toEqual(['Form deactivated']);
	});
});
