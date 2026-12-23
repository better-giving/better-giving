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
import { describe, expect, it, onTestFinished } from 'vitest';
import { toasts, withToasts } from '$lib/admin/toasts.testing';
import { WHICH_FORM } from '$lib/forms/definition';
import DonationForms from './_app.admin.forms._index';

// what a form's card offers and what it does not hold, and what the two dialogs send.
//
// mounted rather than rendered to a string, and that is why this file is in the dom pool: every
// press on the card is a `Link`, and a link only resolves to an address inside a router.
//
// it is not a browser spec over a dashboard screen, which AGENTS.md rules out: nothing here reads a computed
// style. the classes named below are read as structure and never as appearance — which card leads
// the list, and which line is what a form has raised.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * mounts `tree` into a document that lives as long as the case, and hands back its root element.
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

/** a form as the loader projects it: the whole of what this screen is given about one. */
type Projected = {
	id: string;
	name: string;
	status: 'live' | 'draft';
	raisedMinor: number;
	gifts: number;
};

/**
 * the two forms every case below is drawn over: one active that has raised something, one
 * inactive that has not. neither shares a word with the sample inside the create card, so no assertion
 * below can be satisfied by that sample standing in for a record.
 */
const GENERAL: Projected = {
	id: 'frm_general',
	name: 'General Fund',
	status: 'live',
	raisedMinor: 1_284_050,
	gifts: 1_204
};

const APPEAL: Projected = {
	id: 'frm_appeal',
	name: 'Winter Appeal',
	status: 'draft',
	raisedMinor: 0,
	gifts: 0
};

/** the embed card as the loader hands it over, or `null` while the address asks about nothing. */
type Asked = {
	id: string;
	name: string;
	runtime: string;
	element: string;
};

type Loaded = Parameters<typeof DonationForms>[0]['loaderData'];

const NOTHING_ASKED = {
	creating: null,
	disabling: null,
	undisabled: null,
	landed: null,
	embedding: null,
	forms: [GENERAL, APPEAL],
	giftsBlocked: false
} satisfies Loaded;

/** the screen as it stands over whatever forms the deployment has, and whatever the address asks. */
function screen(
	embedding: Asked | null = null,
	forms: Projected[] = [GENERAL, APPEAL],
	giftsBlocked = false
): HTMLElement {
	return asked('', { embedding, forms, giftsBlocked }).root;
}

/** the list every case below reads, and it is always drawn. */
function list(root: HTMLElement): HTMLElement {
	const drawn = root.querySelector<HTMLElement>('.adm-list');
	if (drawn === null) throw new Error('the screen drew no list');
	return drawn;
}

/**
 * the cards a reader can reach, which is every record on the list and not the sample inside the
 * create card: that one wears a record's classes on purpose, and is hidden.
 */
function records(root: HTMLElement): HTMLElement[] {
	return [...list(root).querySelectorAll<HTMLElement>('.adm-record')].filter(
		(card) => card.closest('[aria-hidden="true"]') === null
	);
}

/** what one record says its form has raised, part by part as the card draws them. */
function raised(card: HTMLElement | undefined): (string | null)[] {
	const line = card?.querySelector('.adm-record__raised');
	if (!line) throw new Error('the record drew no line for what it raised');
	return [...line.childNodes].map((part) => part.textContent);
}

it('leads the list with the way to add to it, on an empty list and a populated one alike', () => {
	// the create card is the list's first card in both readings, which is what makes the empty list
	// the same screen as the full one rather than a sentence standing in for it.
	for (const forms of [[], [GENERAL, APPEAL]]) {
		// the card's press is the registry's `ds-card-create`, inside the holder that stands it at a
		// record's height.
		const lead = list(screen(null, forms)).firstElementChild?.querySelector('.ds-card-create');

		expect(lead?.getAttribute('href')).toBe('/admin/forms?new');
		expect(lead?.textContent).toContain('Create donation form');
	}
});

it('draws the create card and nothing else while the deployment has no forms', () => {
	const root = screen(null, []);

	// no sentence stands in for the empty list, so there is one card on the screen and it is the way
	// to end the emptiness.
	expect(records(root)).toHaveLength(0);
	expect(list(root).childElementCount).toBe(1);
	expect(root.querySelector('.adm-empty')).toBe(null);
});

it('holds a placeholder rather than a plausible form in the empty list’s hidden sample', () => {
	const empty = list(screen(null, []));
	const sample = empty.querySelector<HTMLElement>('[aria-hidden="true"]');
	if (sample === null) throw new Error('the create card drew no hidden sample');

	// a record's shape, so the create card stands as tall as one, and nothing a reader can reach.
	expect(sample.querySelector('.ds-badge')).not.toBe(null);
	expect(sample.querySelector('.adm-record__raised')).not.toBe(null);
	expect(sample.querySelector('a, button, [tabindex], h1, h2, h3, h4, h5, h6')).toBe(null);
	// its name speaks of a form in general.
	expect(sample.querySelector('.adm-record__title')?.textContent).toMatch(/\bform\b/i);
});

it('says an active form is not taking gifts while a blocker stands, and the sample stays Active', () => {
	const root = screen(null, [GENERAL, APPEAL], true);
	const live = records(root)[0]?.querySelector('.ds-badge');
	const inactive = records(root)[1]?.querySelector('.ds-badge');

	expect(live?.textContent).toBe('Not taking gifts');
	expect(live?.classList.contains('ds-badge-warning')).toBe(true);
	expect(live?.classList.contains('ds-badge-primary')).toBe(false);
	expect(inactive?.textContent).toBe('Inactive');
	// the sample inside the create card is not a stored form.
	expect(list(root).querySelector('[aria-hidden="true"] .ds-badge')?.textContent).toBe('Active');
});

it('says Active on an active form while nothing blocks', () => {
	const word = records(screen())[0]?.querySelector('.ds-badge');

	expect(word?.textContent).toBe('Active');
	expect(word?.classList.contains('ds-badge-primary')).toBe(true);
});

it('opens a form’s own page from its name', () => {
	const names = records(screen()).map((card) => card.querySelector('h2 a'));

	expect(names.map((name) => [name?.textContent, name?.getAttribute('href')])).toEqual([
		['General Fund', '/admin/forms/frm_general'],
		['Winter Appeal', '/admin/forms/frm_appeal']
	]);
});

it('says what a form has raised and from how many gifts', () => {
	expect(raised(records(screen())[0])).toEqual(['$12,840.50', '1,204 gifts']);
	expect(raised(records(screen(null, [{ ...GENERAL, raisedMinor: 2_500, gifts: 1 }]))[0])).toEqual([
		'$25.00',
		'1 gift'
	]);
});

it('says a form has no gifts yet rather than a figure of nothing', () => {
	expect(raised(records(screen())[1])).toEqual(['No gifts yet']);
});

it('opens a form’s embed card from the press beside its status, on an inactive form as on an active one', () => {
	const presses = records(screen()).map((card) => card.querySelector('.ds-badge + a'));

	expect(presses.map((press) => press?.getAttribute('href'))).toEqual([
		'/admin/forms?embed=frm_general',
		'/admin/forms?embed=frm_appeal'
	]);
	// the press holds a glyph and no words, so its name is the attribute's alone, and it carries the
	// record: a reader meeting the press out of its card is told which form's snippet it hands over.
	expect(presses.map((press) => press?.getAttribute('aria-label'))).toEqual([
		'Get the snippet for General Fund',
		'Get the snippet for Winter Appeal'
	]);
});

it('gives every snippet press the one tip, hidden from a reader the name already told', () => {
	const root = screen();
	const tip = root.querySelector('[role="tooltip"]');

	expect(tip?.textContent).toBe('Get the snippet');
	expect(tip?.getAttribute('aria-hidden')).toBe('true');
	for (const card of records(root)) {
		expect(card.querySelector('.ds-badge + a')?.getAttribute('data-ds-tip')).toBe(tip?.id);
	}
});

it('puts nothing over the list and no labelled value inside a card, on either reading', () => {
	for (const forms of [[], [GENERAL, APPEAL]]) {
		const root = screen(null, forms);

		// the page's one press is the card that leads the list, so a header holding a second copy of
		// it would be two ways to the same screen a card apart. nothing stands over the records
		// either: an inactive form's own pill says the state.
		expect(root.querySelector('.ds-page-header .ds-page-actions')).toBe(null);
		expect(list(root).querySelector('.adm-hint')).toBe(null);
		expect(list(root).querySelector('dt')).toBe(null);
	}
});

it('keeps the snippet off the list until it is asked for', () => {
	const root = screen();

	expect(root.querySelector('pre')).toBe(null);
	expect(root.textContent).not.toContain('bg-donate-form');
});

/**
 * the form the address is asking about, as the loader hands the card over: the two placements, not
 * the joined block.
 *
 * the strings are this file's own and are not the real snippet — what the card owes is one slab per
 * half, in order, and packages/form/src/embed/snippet.spec.ts is where the halves themselves are
 * held.
 */
const ASKED: Asked = {
	id: GENERAL.id,
	name: GENERAL.name,
	runtime: '<script src="https://example.org/embed.js" async></script>\n<style>…</style>',
	element: '<bg-donate-form form="frm_general"></bg-donate-form>'
};

it('puts no card on the screen while the address asks about nothing', () => {
	expect(screen().querySelector('dialog')).toBe(null);
});

/** the card the address asked for, which every case below is about. */
function cardOn(root: HTMLElement): HTMLElement {
	const card = root.querySelector('dialog');
	if (card === null) throw new Error('the screen drew no embed card');
	return card;
}

it('holds a slab per placement, the runtime first and the element second', () => {
	const card = cardOn(screen(ASKED));

	// two blocks and their order is the instruction: the runtime goes once per page, the element
	// goes wherever the form appears, and an integrator following the card top to bottom pastes them
	// in that order.
	const slabs = [...card.querySelectorAll('pre')];
	expect(slabs).toHaveLength(2);
	expect(slabs[0]?.textContent).toContain('<script src=');
	expect(slabs[1]?.textContent).toBe(ASKED.element);
});

it('names each copy control for the placement it takes, not just for the record', () => {
	const card = cardOn(screen(ASKED));

	// two controls in one card, so the record alone does not tell them apart: what a reader meeting
	// either of them has to know is which of the two halves it puts on the clipboard.
	const copies = [...card.querySelectorAll('button')]
		.map((button) => button.getAttribute('aria-label') ?? '')
		.filter((name) => name.startsWith('Copy'));

	expect(copies).toEqual(['Copy the script for General Fund', 'Copy the element for General Fund']);
});

it('titles the card with the form’s name alone', () => {
	// the form is the card's subject, so its name is the whole title.
	expect(cardOn(screen(ASKED)).querySelector('h2')?.textContent).toBe('General Fund');
});

it('says where the snippet loads before the first block to copy', () => {
	const card = cardOn(screen(ASKED));
	const where = [...card.querySelectorAll('p')].find((line) =>
		line.textContent?.startsWith('This form loads only on the sites it lists.')
	);
	const slab = card.querySelector('pre');
	if (where === undefined || slab === null) throw new Error('the card drew no sentence or no slab');

	expect(where.compareDocumentPosition(slab) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('offers the way out and the page where sites are selected', () => {
	// one leaves the question behind, and the other is where the requirement the card states is
	// acted on.
	const out = [...cardOn(screen(ASKED)).querySelectorAll('a')].map((link) =>
		link.getAttribute('href')
	);

	expect(out).toContain('/admin/forms');
	expect(out).toContain('/admin/forms/frm_general#form-edit-origins');
});

const NEW_ID = 'frm_0123456789abcdef';
const CREATING = {
	newId: NEW_ID,
	programs: [{ value: 'prg_wells', label: 'Riverbank wells' }]
};

type Refusal = { form: string; error: Record<string, string[]> };

/**
 * the screen at `search` over whatever the loader hands it, and the body of each press it sends. a
 * press stays in flight unless `answer` is what the action says to it: a refusal, or a redirect to a
 * list that never finishes loading, or one that does (`disabled`). `reload` hands the screen what a
 * later load read.
 */
function asked(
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
					loaderData: { ...NOTHING_ASKED, ...read } satisfies Loaded,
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

describe('Create donation form', () => {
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
		const { posted } = asked('?new', { creating: CREATING });
		expect(dialog()?.textContent).toContain('Create donation form');
		await fillIn();

		await press(named('Submit'));
		await press(named('Submit'));

		expect(posted).toEqual([
			{
				to: '/admin/forms?new&index',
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
		asked('?new', { creating: { ...CREATING, programs: [] } });
		expect(dialog()?.textContent).not.toContain('Select program');
		expect(box('program_id')?.value).toBe('');
	});

	it('keeps what was typed when the server refuses, and says why', async () => {
		asked(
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
		asked('?new', { creating: CREATING }, { form: 'form-create', error });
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
	['Create donation form', 'new', { creating: CREATING }],
	['Disable', 'disable=frm_general', { disabling: { id: GENERAL.id, name: GENERAL.name } }]
])('%s closes back to the list, by Cancel and by Escape', async (_, asks, over) => {
	for (const close of [() => press(named('Cancel')), pressEscape]) {
		const { address, reload } = asked(`?${asks}`, over);
		await close();
		expect(address()).toBe('/admin/forms');
		reload({ creating: null, disabling: null });
	}
});

describe('Disable', () => {
	const DISABLING = { disabling: { id: GENERAL.id, name: GENERAL.name } };

	it('asks first, and sends the form once, through the redirect’s load as well', async () => {
		const { posted } = asked('?disable=frm_general', DISABLING, 'redirect');
		expect(dialog()?.textContent).toContain('Disable form');
		expect(dialog()?.textContent).toContain(
			'Are you sure you want to disable this form? It will no longer accept donations.'
		);

		await press(named('Proceed'));
		await press(named('Proceed'));

		expect(posted).toEqual([
			{
				to: '/admin/forms?disable=frm_general&index',
				body: { [WHICH_FORM]: 'form-disable', form_id: 'frm_general' }
			}
		]);
		expect(named('Proceed').getAttribute('aria-disabled')).toBe('true');
	});

	it('leaves no way Back to the question once the form is disabled', async () => {
		const { address, back } = asked('?disable=frm_general', DISABLING, 'disabled');
		await press(named('Proceed'));
		expect(address()).toBe('/admin/forms');

		await back();

		expect(address()).toBe('/admin/forms');
	});

	it('says a refusal in the question, and on the page once there is no question', async () => {
		const refused = { form: 'form-disable', error: { '': ['Nothing was disabled: gone.'] } };
		const { root, reload } = asked('?disable=frm_general', DISABLING, refused);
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
		const { root } = asked('', { landed: { id: APPEAL.id } });
		expect(document.activeElement).toBe(root.querySelector('#form-name-frm_appeal'));
		expect(await toasts()).toEqual(['Form deactivated']);
	});

	it('is offered on an active form alone, as a link to its question', () => {
		const offers = records(screen()).map((card) =>
			[...card.querySelectorAll('a, button')]
				.filter((one) => one.textContent === 'Disable')
				.map((one) => [one.getAttribute('aria-label'), one.getAttribute('href')])
		);
		expect(offers).toEqual([[['Disable General Fund', '/admin/forms?disable=frm_general']], []]);
	});

	it('is still offered on an active form that takes no gifts yet', () => {
		screen(null, [GENERAL], true);
		expect(named('Disable General Fund').getAttribute('href')).toBe(
			'/admin/forms?disable=frm_general'
		);
	});

	it('says why a form it was asked about is not offered it, and lands on the heading', () => {
		const { root } = asked('?disable=frm_appeal', {
			undisabled: { id: APPEAL.id, refusal: 'Nothing was disabled: this form is already inactive.' }
		});
		expect(dialog()).toBeNull();
		expect(root.querySelector('[role="alert"]')?.textContent).toContain('already inactive');
		expect(document.activeElement).toBe(root.querySelector('h1'));
	});
});
