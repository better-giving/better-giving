import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_ALLOWED_ORIGINS } from '@better-giving/operator/origins';
import { getFormProps } from '@conform-to/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished } from 'vitest';
import { defineForm } from '$lib/forms/definition';
import { FORM_ORIGINS_INPUT } from '$lib/forms/input-schema';
import { originsChanged } from '../page-edit/changed';
import { useAdminForm } from '../use-admin-form';
import { FormOriginsFields } from './origins-fields';

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWN = 'https://give.example.org';
const BLOG = 'https://blog.example.org';
const SHOP = 'https://shop.example.org';
const sites = [
	{ site: BLOG, forms: ['Summer gala'] },
	{ site: SHOP, forms: ['Summer gala', 'Year-end', 'Books', 'Spring'] }
];

function group(options: {
	sites?: typeof sites;
	selected?: string[];
	member?: boolean;
	refused?: string;
}) {
	const form = document.createElement('form');
	document.body.appendChild(form);
	const mounted = createRoot(form);
	act(() =>
		mounted.render(
			<FormOriginsFields
				box={{ id: 'origins', name: 'allowed_origins', selected: options.selected ?? [] }}
				newSite={
					options.member
						? null
						: {
								id: 'new-site',
								name: 'new_site',
								initialValue: options.refused,
								errors: options.refused ? ['Correct this address.'] : undefined
							}
				}
				sites={options.sites ?? []}
				ownSite={OWN}
				footer={null}
			/>
		)
	);
	onTestFinished(() => {
		act(() => mounted.unmount());
		form.remove();
	});
	return form;
}

function selected(form: HTMLFormElement) {
	return new FormData(form).getAll('allowed_origins');
}

function field(form: HTMLFormElement) {
	const input = form.querySelector<HTMLInputElement>('input:not([hidden])');
	if (!input) throw new Error('no site field');
	act(() => input.focus());
	return input;
}

async function type(input: HTMLInputElement, text: string, caret = text.length) {
	const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
	await act(async () => {
		setter?.call(input, text);
		input.setSelectionRange(caret, caret);
		input.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

async function key(element: Element, key: string) {
	const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
	await act(async () => {
		element.dispatchEvent(event);
	});
	return event.defaultPrevented;
}

async function press(form: HTMLFormElement, name: string) {
	const button = form.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
	if (!button) throw new Error(`no button named ${name}`);
	button.focus();
	await act(async () => button.click());
}

it('calls the default site Home page and keeps it fixed and out of the submission', async () => {
	const form = group({});
	const input = field(form);
	const chips = form.querySelector('[role=list]');
	expect(chips && input.compareDocumentPosition(chips)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
	const own = form.querySelector('li');
	expect(own?.querySelector('.ds-chip-label')?.textContent).toBe('Home page');
	// the address is on the chip for whoever asks: a pointer's title, and the rest of what is read out.
	expect(own?.getAttribute('title')).toBe(OWN);
	expect(own?.textContent).toBe('Home page, default, https://give.example.org');
	expect(own?.querySelector('button')).toBeNull();
	expect(input.getAttribute('role')).toBeNull();
	await type(input, 'GIVE.example.org');
	expect(await key(input, 'Enter')).toBe(true);
	expect(selected(form)).toEqual([]);
	expect(input.value).toBe('');
	expect(form.querySelector('[role=status]')?.textContent).toBe('Home page is already added');
});

it('normalises typed addresses on Enter and comma and sends a pending address on save', async () => {
	const form = group({ sites });
	const input = field(form);
	await type(input, 'blog');
	await type(input, 'www.charity.org/donate');
	expect(await key(input, 'Enter')).toBe(true);
	expect(input.value).toBe('');
	await type(input, 'www.charity.org:8443');
	await key(input, ',');
	expect(form.querySelector('[role=status]')?.textContent).toBe('www.charity.org is already added');
	await type(input, 'mail.charity.org');
	expect(await key(input, ',')).toBe(true);
	expect(selected(form)).toEqual(['https://www.charity.org', 'https://mail.charity.org']);
	await type(input, 'example.org');
	expect(new FormData(form).get('new_site')).toBe('example.org');
});

it('filters the other forms’ sites, names their forms and picks a highlighted result', async () => {
	const form = group({ sites });
	const input = field(form);
	await type(input, 'bl');
	const matches = form.querySelectorAll('[role=option]');
	expect(matches).toHaveLength(1);
	expect(matches[0]?.textContent).toContain('On your Summer gala form');
	expect(await key(input, 'Enter')).toBe(true);
	expect(selected(form)).toEqual([BLOG]);
	expect(input.value).toBe('');
	await key(input, 'ArrowDown');
	const option = form.querySelector<HTMLElement>('[role=option]');
	expect(option?.textContent).toContain('On your Summer gala, Year-end and 2 more forms');
	await act(async () => option?.click());
	expect(selected(form)).toEqual([BLOG, SHOP]);
});

it('displays a refused submission with the address intact', () => {
	const form = group({ sites, refused: 'Main website' });
	const input = field(form);
	expect(input.value).toBe('Main website');
	expect(form.textContent).toContain('Correct this address.');
});

it('links an invalid entry to its error and clears it on the next edit', async () => {
	const form = group({ sites });
	const input = field(form);
	await type(input, 'http://charity.org');
	await key(input, 'Enter');
	expect(input.getAttribute('aria-invalid')).toBe('true');
	const error = form.querySelector('[role=alert]');
	expect(input.getAttribute('aria-describedby')).toBe(`origins-hint ${error?.id}`);
	expect(error?.textContent).toBe('Use the address that starts with https://');
	expect(input.value).toBe('http://charity.org');
	await type(input, 'Main website');
	expect(input.hasAttribute('aria-invalid')).toBe(false);
	expect(input.getAttribute('aria-describedby')).toBe('origins-hint');
	expect(form.querySelector('#origins-hint')?.textContent).toBe(
		'The form will only load on sites listed here.'
	);
	await key(input, 'Enter');
	expect(form.textContent).toContain(
		'Type the site’s address as it shows in your browser, like www.example.org.'
	);
	expect(selected(form)).toEqual([]);
});

// packages/operator/src/styles/adm.css spaces this sentence by its place after the heading, so
// markup that moved would lose the rule without an error.
it('draws the sentence and the box where the sheet spaces them under the heading', () => {
	const here = dirname(fileURLToPath(import.meta.url));
	const css = readFileSync(join(here, '../../../../../operator/src/styles/adm.css'), 'utf8');
	const [sentence, box, ...others] = [
		...css.matchAll(/^\s*(\.adm-fieldset > h3 \+ \.adm-hint[^{,]*?)\s*\{/gm)
	].map(([, selector = '']) => selector);
	if (!sentence || !box) throw new Error('adm.css spaces no sentence under a heading');
	expect(others).toEqual([]);
	const hint = group({ sites }).querySelector('#origins-hint');
	expect(hint?.matches(sentence)).toBe(true);
	expect(hint?.nextElementSibling?.matches(box)).toBe(true);
	expect(hint?.nextElementSibling?.querySelector('input')).not.toBeNull();
});

it('refuses a site beyond the limit without clearing the text', async () => {
	const saved = Array.from(
		{ length: MAX_ALLOWED_ORIGINS },
		(_, index) => `https://site${index}.org`
	);
	const form = group({ selected: saved });
	const input = field(form);
	await type(input, 'more.org');
	await key(input, 'Enter');
	expect(selected(form)).toEqual(saved);
	expect(input.value).toBe('more.org');
	expect(input.getAttribute('aria-invalid')).toBe('true');
});

it('lets a member undo a removal before saving but never submits their search', async () => {
	const form = group({ member: true, selected: [SHOP] });
	const input = field(form);
	expect(form.querySelector('#origins-hint')?.textContent).toBe(
		'The form will only load on sites listed here. Only an admin can add a new site.'
	);
	await press(form, 'Remove shop.example.org');
	expect(selected(form)).toEqual([]);
	await type(input, 'new.org');
	expect(form.querySelector('[role=option][aria-disabled=true]')?.textContent).toBe(
		'No site matches new.org'
	);
	expect(form.querySelector('[role=status]')?.textContent).toBe('No site matches new.org');
	expect(await key(input, 'Enter')).toBe(true);
	expect(new FormData(form).has('new_site')).toBe(false);
	expect(selected(form)).toEqual([]);
	await type(input, 'shop');
	await key(input, 'Enter');
	expect(selected(form)).toEqual([SHOP]);
});

it('keeps a different port on the donation host available for embedding', async () => {
	const address = `${OWN}:8443`;
	const form = group({ selected: [address] });
	expect(selected(form)).toEqual([address]);
	const fresh = group({});
	const input = field(fresh);
	await type(input, 'give.example.org:8443');
	await key(input, 'Enter');
	expect(selected(fresh)).toEqual([address]);
});

it('keeps the saved port when another form uses the same host', async () => {
	const form = group({
		sites: [{ site: 'http://localhost:3000', forms: ['Summer gala'] }],
		selected: ['http://localhost:5173']
	});
	expect(selected(form)).toEqual(['http://localhost:5173']);
	const input = field(form);
	await key(input, 'ArrowDown');
	expect(input.getAttribute('aria-expanded')).toBe('false');
	expect(form.querySelector('[role=option]')).toBeNull();
});

it('moves focus along the chips as they are removed, then to the field', async () => {
	const NEWS = 'https://news.example.org';
	const form = group({ sites, selected: [BLOG, SHOP, NEWS] });
	const input = field(form);
	await key(input, 'Backspace');
	expect(selected(form)).toEqual([BLOG, SHOP, NEWS]);
	expect(document.activeElement).toBe(input);
	await press(form, 'Remove shop.example.org');
	expect(selected(form)).toEqual([BLOG, NEWS]);
	expect(document.activeElement?.getAttribute('aria-label')).toBe('Remove news.example.org');
	await press(form, 'Remove news.example.org');
	expect(document.activeElement?.getAttribute('aria-label')).toBe('Remove blog.example.org');
	await press(form, 'Remove blog.example.org');
	expect(selected(form)).toEqual([]);
	expect(document.activeElement).toBe(input);
	expect(form.querySelector('[role=status]')?.textContent).toBe('Removed blog.example.org');
});

it('tells a member when no site is left to pick', async () => {
	const form = group({ sites, member: true, selected: [BLOG, SHOP] });
	await key(field(form), 'ArrowDown');
	expect(form.querySelector('[role=option]')?.textContent).toBe('No sites available');
	expect(form.querySelector('[role=status]')?.textContent).toBe('No sites available');
});

it('shows only the fixed site when a member has nothing to pick', () => {
	const form = group({ member: true });
	expect([...form.querySelectorAll('.ds-chip-label')].map((label) => label.textContent)).toEqual([
		'Home page'
	]);
	expect(form.querySelector('input:not([hidden])')).toBeNull();
});

it('lets a member move between suggestions, dismiss and pick without leaving the input', async () => {
	const form = group({ sites, member: true });
	const input = field(form);
	await key(input, 'ArrowDown');
	expect(input.getAttribute('aria-expanded')).toBe('true');
	await key(input, 'End');
	expect(form.querySelector('[data-highlighted]')?.textContent).toContain('shop.example.org');
	await key(input, 'Home');
	expect(form.querySelector('[data-highlighted]')?.textContent).toContain('blog.example.org');
	await key(input, 'Escape');
	expect(input.getAttribute('aria-expanded')).toBe('false');
	expect(selected(form)).toEqual([]);
	await key(input, 'ArrowDown');
	await key(input, 'ArrowDown');
	expect(await key(input, 'Enter')).toBe(true);
	expect(selected(form)).toEqual([SHOP]);
	expect(document.activeElement).toBe(input);
	expect(form.querySelector('[role=status]')?.textContent).toBe('Added shop.example.org');
});

it('keeps a complete typed site distinct from matching subdomains and skips a repeat', async () => {
	const form = group({ sites });
	const input = field(form);
	await type(input, 'ex');
	await type(input, 'example.org');
	expect(await key(input, 'Enter')).toBe(true);
	expect(selected(form)).toEqual(['https://example.org']);
	await type(input, 'example.org');
	await key(input, 'Enter');
	expect(selected(form)).toEqual(['https://example.org']);
	expect(form.querySelector('[role=status]')?.textContent).toBe('example.org is already added');
});

it('lets an admin explicitly choose a matching subdomain with the keyboard or pointer', async () => {
	const form = group({ sites });
	const input = field(form);
	await type(input, 'example.org');
	await key(input, 'ArrowDown');
	await key(input, 'Enter');
	expect(selected(form)).toEqual([BLOG]);
	await type(input, 'example.org');
	await act(async () => form.querySelector<HTMLElement>('[role=option]')?.click());
	expect(selected(form)).toEqual([BLOG, SHOP]);
});

it('keeps the caret where an admin is typing when the last suggestion drops out', async () => {
	const form = group({ sites });
	const input = field(form);
	await type(input, 'shop.example.org');
	expect(input.getAttribute('aria-expanded')).toBe('true');
	await type(input, 'wshop.example.org', 1);
	expect(input.getAttribute('aria-expanded')).toBe('false');
	expect(form.querySelector<HTMLElement>('.ds-listbox')?.hidden).toBe(true);
	await act(async () => {
		await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
	});
	expect(input.selectionStart).toBe(1);
});

it('keeps the caret where an admin corrects a refused address', async () => {
	const form = group({ sites, refused: 'http://charity.org' });
	const input = field(form);
	await type(input, 'https://charity.org', 5);
	await act(async () => {
		await new Promise((done) => setTimeout(done, 50));
	});
	expect(input.selectionStart).toBe(5);
});

it('moves to either end of the typed address, not of the list', async () => {
	const form = group({ sites });
	const input = field(form);
	await type(input, 'example.org');
	expect(input.getAttribute('aria-expanded')).toBe('true');
	await key(input, 'Home');
	expect(input.selectionStart).toBe(0);
	expect(input.hasAttribute('aria-activedescendant')).toBe(false);
	await key(input, 'End');
	expect(input.selectionStart).toBe('example.org'.length);
});

it('leaves the list shut when a removed site becomes a suggestion again', async () => {
	const form = group({ sites, selected: [BLOG, SHOP] });
	const input = field(form);
	await act(async () => input.click());
	await press(form, 'Remove blog.example.org');
	await act(async () => {
		await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
	});
	expect(input.getAttribute('aria-expanded')).toBe('false');
	expect(document.activeElement?.getAttribute('aria-label')).toBe('Remove shop.example.org');
});

const SITES_FORM = defineForm({ id: 'sites', schema: FORM_ORIGINS_INPUT });

function SitesForm({ stored }: { stored: string[] }) {
	const seed = { allowed_origins: stored, new_site: '' };
	const [form, boxes] = useAdminForm(SITES_FORM, undefined, { defaultValue: seed });
	return (
		<form {...getFormProps(form)}>
			<FormOriginsFields
				box={{ id: 'origins', name: boxes.allowed_origins.name, selected: stored }}
				newSite={{ id: 'new-site', name: boxes.new_site.name, initialValue: '' }}
				sites={sites}
				ownSite={OWN}
				footer={originsChanged(seed, form.value) ? 'unsaved' : 'nothing to save'}
			/>
		</form>
	);
}

// a landed save hands the form the list it stored, and the form is reset onto it.
it.each([
	{ holds: 'the first site', before: [], after: [BLOG] },
	{ holds: 'one site fewer', before: [BLOG, SHOP], after: [SHOP] }
])('holds nothing unsaved once $holds is saved', async ({ before, after }) => {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	await act(async () => mounted.render(<SitesForm stored={before} />));
	const form = root.querySelector('form');
	if (!form) throw new Error('no form');
	expect(form.textContent).toContain('nothing to save');
	await type(field(form), 'news.example.org');
	expect(form.textContent).toContain('unsaved');

	await act(async () => mounted.render(<SitesForm stored={after} />));

	expect(selected(form)).toEqual(after);
	expect(form.textContent).toContain('nothing to save');
});
