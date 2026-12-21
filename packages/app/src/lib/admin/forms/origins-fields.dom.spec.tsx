import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished } from 'vitest';
import { FormOriginsFields } from './origins-fields';

// where a form loads, as the group states it: the donation page first, ticked and locked, then one
// box per site any form is on, and a box that adds a site to this form.
//
// what it covers is which boxes exist and which are ticked, what Add or Enter does with a new site,
// a site already a row and a site it refuses, and that a member's view keeps the boxes, draws no
// add box and, with no site to tick, no hint asking for one.
//
// in the dom pool because what is asserted is which boxes exist and what a press does to them.
// nothing here asks how any of it looks, which is what keeps it clear of AGENTS.md's ban on a
// browser spec over a dashboard screen. two classes are read, neither for how it looks: the locked
// marker, as the pin that the donation page row is handed to CheckboxGroup as locked, and the
// field's error class, to find a refusal.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWN = 'https://give.example.org';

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

/** the group as a form screen mounts it, with nothing refused. */
function group(options: { sites: string[]; ticked?: string[]; member?: boolean }): HTMLElement {
	return mount(
		createElement(FormOriginsFields, {
			box: { id: 'origins', name: 'allowed_origins', ticked: options.ticked ?? [] },
			newSite: options.member ? null : { id: 'new-site', name: 'new_site' },
			sites: options.sites,
			ownSite: OWN
		})
	);
}

/** every tick box, in the order drawn. */
function boxes(root: HTMLElement): HTMLInputElement[] {
	return [...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
}

/** what each submitting box would send, and whether it is ticked. */
function rows(root: HTMLElement): [string, boolean][] {
	return boxes(root)
		.filter((box) => box.name === 'allowed_origins')
		.map((box) => [box.value, box.checked]);
}

/** types a site into the add box and presses Add. */
function addSite(root: HTMLElement, typed: string) {
	const input = root.querySelector<HTMLInputElement>('#new-site');
	const press = [...root.querySelectorAll('button')].find((each) => each.textContent === 'Add');
	if (!input || !press) throw new Error('the add box or its button is missing');
	input.value = typed;
	act(() => press.click());
}

it('leads with the donation page, ticked, locked and submitting nothing', () => {
	const root = group({ sites: ['https://example.org'] });
	const [own] = boxes(root);
	expect(own?.checked).toBe(true);
	expect(own?.disabled).toBe(true);
	expect(own?.name).toBe('');
	expect(own?.closest('label')?.textContent).toContain('give.example.org');
	expect(own?.closest('label')?.textContent).toContain('Your donation page, always included.');
	// pins that this group passes `locked: true` for the row: the class is CheckboxGroup's marker for
	// it, read at the rows' own ink rather than quieted, and its own spec owns how it is drawn.
	expect(own?.closest('label')?.classList.contains('adm-check--locked')).toBe(true);
});

it('offers every site any form is on, sorted, with this form’s own ticked', () => {
	const root = group({
		sites: ['https://zeta.example.org', 'https://alpha.example.org'],
		ticked: ['https://zeta.example.org']
	});
	expect(rows(root)).toEqual([
		['https://alpha.example.org', false],
		['https://zeta.example.org', true]
	]);
	expect(root.querySelector('#origins-hint')?.textContent).toBe(
		'Tick each site you’ll paste this form on. Unticking one changes only this form.'
	);
});

it('draws a site this form holds as its own, ticked, where another form holds it on another port', () => {
	// every form's sites, as the loader reads them, hold this form's own address and another form's
	// address on the same host. the row is the one this form saves, so a save keeps it.
	const root = group({
		sites: ['http://localhost:3000', 'http://localhost:5173'],
		ticked: ['http://localhost:5173']
	});
	expect(rows(root)).toEqual([['http://localhost:5173', true]]);
});

it('asks for a site to be added where no form is on one yet', () => {
	const root = group({ sites: [] });
	expect(rows(root)).toEqual([]);
	expect(root.querySelector('#origins-hint')?.textContent).toBe(
		'Add each site you’ll paste this form on.'
	);
});

it('adds a typed site as a ticked row and empties the box', () => {
	const root = group({ sites: ['https://example.org'] });
	addSite(root, 'www.charity.org/donate');
	expect(rows(root)).toEqual([
		['https://example.org', false],
		['https://www.charity.org', true]
	]);
	expect(root.querySelector<HTMLInputElement>('#new-site')?.value).toBe('');
});

it('adds a typed site on Enter and keeps the Enter from submitting the form', () => {
	const root = group({ sites: ['https://example.org'] });
	const input = root.querySelector<HTMLInputElement>('#new-site');
	if (!input) throw new Error('the add box is missing');
	input.value = 'www.charity.org';
	// a browser submits a text box's form on Enter unless the keydown is cancelled. happy-dom does
	// no implicit submission, so the cancelled default is the submit that did not happen.
	const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
	act(() => input.dispatchEvent(enter));
	expect(enter.defaultPrevented).toBe(true);
	expect(rows(root)).toEqual([
		['https://example.org', false],
		['https://www.charity.org', true]
	]);
});

it('ticks and focuses a typed site that is already a row rather than adding it twice', () => {
	const root = group({ sites: ['https://example.org'] });
	addSite(root, 'EXAMPLE.org');
	expect(rows(root)).toEqual([['https://example.org', true]]);
	expect(document.activeElement).toBe(boxes(root)[1]);
	// a repeat is answered by the row it meant and never by a refusal.
	expect(root.querySelector('[role="alert"], .adm-field__error')).toBeNull();
});

it('refuses an address it cannot read, under the box, and adds nothing', () => {
	const root = group({ sites: [] });
	addSite(root, 'not a site');
	expect(rows(root)).toEqual([]);
	expect(root.textContent).toContain(
		'Type the site’s address as it shows in your browser, like www.example.org.'
	);
});

it('says Apple Pay and Google Pay never show on a test address', () => {
	const root = group({ sites: ['http://localhost:5173'] });
	expect(boxes(root)[1]?.closest('label')?.textContent).toContain(
		'A test address on this computer. Apple Pay and Google Pay never show here.'
	);
});

it('refuses an address that does not start with https://', () => {
	const root = group({ sites: [] });
	addSite(root, 'http://www.charity.org');
	expect(rows(root)).toEqual([]);
	expect(root.textContent).toContain('Use the address that starts with https://');
});

it('keeps the boxes for a member and says who adds a new site in place of the add box', () => {
	const root = group({
		sites: ['https://alpha.example.org', 'https://zeta.example.org'],
		ticked: ['https://zeta.example.org'],
		member: true
	});
	expect(rows(root)).toEqual([
		['https://alpha.example.org', false],
		['https://zeta.example.org', true]
	]);
	expect(root.querySelector('#new-site')).toBeNull();
	expect([...root.querySelectorAll('button')].map((each) => each.textContent)).not.toContain('Add');
	expect(root.textContent).toContain('Only an admin can add a new site.');
});

it('tells a member with no site to tick only that an admin adds one', () => {
	const root = group({ sites: [], member: true });
	expect(rows(root)).toEqual([]);
	expect(root.textContent).toContain('Only an admin can add a new site.');
	expect(root.querySelector('#origins-hint')).toBeNull();
});
