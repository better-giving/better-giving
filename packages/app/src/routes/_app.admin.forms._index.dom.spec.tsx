import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { expect, it, onTestFinished } from 'vitest';
import DonationForms from './_app.admin.forms._index';

// what a form's card offers and what it does not hold.
//
// mounted rather than rendered to a string, and that is why this file is in the dom pool: every
// press on the card is a `Link`, and a link only resolves to an address inside a router.
//
// it is not the browser spec CLAUDE.md bans over a dashboard screen: nothing here reads a computed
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
	act(() => mounted.render(tree));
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
 * the two forms every case below is drawn over: one live that has raised something, one draft
 * that has not. neither shares a word with the sample inside the create card, so no assertion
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

/** the screen as it stands over whatever forms the deployment has, and whatever the address asks. */
function screen(
	embedding: Asked | null = null,
	forms: Projected[] = [GENERAL, APPEAL],
	giftsBlocked = false
): HTMLElement {
	const Stub = createRoutesStub([
		{
			path: '/admin/forms',
			Component: () =>
				createElement(DonationForms as never, {
					loaderData: { created: null, embedding, forms, giftsBlocked },
					params: {},
					matches: []
				})
		}
	]);
	return mount(createElement(Stub, { initialEntries: ['/admin/forms'] }));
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

/**
 * every hostname-shaped word under `root`, read element by element: `textContent` over the whole
 * subtree runs neighbouring elements' words together into one token.
 */
function hostnamesIn(root: HTMLElement): string[] {
	return [...root.querySelectorAll('*')]
		.filter((element) => element.childElementCount === 0)
		.flatMap((leaf) => leaf.textContent?.match(/([a-z0-9-]+\.)+[a-z]{2,}/gi) ?? []);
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

		expect(lead?.getAttribute('href')).toBe('/admin/forms/new');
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
	// its name speaks of a form in general, and any address in the list is one RFC 2606 reserves,
	// which no organisation can hold.
	expect(sample.querySelector('.adm-record__title')?.textContent).toMatch(/\bform\b/i);
	const reserved = /(^|\.)(example\.(com|net|org)|[a-z0-9-]+\.(example|test|invalid))$/i;
	expect(hostnamesIn(empty).filter((hostname) => !reserved.test(hostname))).toEqual([]);
});

it('says a live form is not taking gifts while a blocker stands, and the sample stays Live', () => {
	const root = screen(null, [GENERAL, APPEAL], true);
	const live = records(root)[0]?.querySelector('.ds-badge');
	const draft = records(root)[1]?.querySelector('.ds-badge');

	expect(live?.textContent).toBe('Not taking gifts');
	expect(live?.classList.contains('ds-badge-warning')).toBe(true);
	expect(live?.classList.contains('ds-badge-primary')).toBe(false);
	expect(draft?.textContent).toBe('Draft');
	// the sample inside the create card is not a stored form.
	expect(list(root).querySelector('[aria-hidden="true"] .ds-badge')?.textContent).toBe('Live');
});

it('keeps Live on a live form while nothing blocks', () => {
	const word = records(screen())[0]?.querySelector('.ds-badge');

	expect(word?.textContent).toBe('Live');
	expect(word?.classList.contains('ds-badge-primary')).toBe(true);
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

it('opens a form’s embed card from the press beside its status, on a draft as on a live form', () => {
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
		// either: a draft's own pill says the state, and the screen that publishes says the rest.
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
