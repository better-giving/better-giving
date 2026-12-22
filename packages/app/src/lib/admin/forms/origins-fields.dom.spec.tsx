import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_ALLOWED_ORIGINS } from '@better-giving/operator/origins';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished } from 'vitest';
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
	const input = form.querySelector<HTMLInputElement>('input:not([type="hidden"])');
	if (!input) throw new Error('no site field');
	act(() => input.focus());
	return input;
}

async function type(input: HTMLInputElement, text: string) {
	const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
	await act(async () => {
		setter?.call(input, text);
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

it('keeps the donation page fixed and out of the submission', async () => {
	const form = group({});
	const input = field(form);
	const tags = form.querySelector('[role=list]');
	expect(tags && input.compareDocumentPosition(tags)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
	expect(form.querySelector('li')?.textContent).toBe('give.example.org');
	expect(form.querySelector('li button')).toBeNull();
	expect(input.getAttribute('role')).toBeNull();
	await type(input, 'GIVE.example.org');
	expect(await key(input, 'Enter')).toBe(true);
	expect(selected(form)).toEqual([]);
	expect(input.value).toBe('');
	expect(form.querySelector('[role=status]')?.textContent).toBe(
		'give.example.org is already added'
	);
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
	expect(matches[0]?.textContent).toContain('Summer gala');
	expect(await key(input, 'Enter')).toBe(true);
	expect(selected(form)).toEqual([BLOG]);
	expect(input.value).toBe('');
	await key(input, 'ArrowDown');
	const option = form.querySelector<HTMLElement>('[role=option]');
	expect(option?.textContent).toContain('Summer gala, Year-end and 2 more');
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
		...css.matchAll(/^\s*(\.adm-fieldset > h2 \+ \.adm-hint[^{,]*?)\s*\{/gm)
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
	await key(input, 'Backspace');
	const remove = form.querySelector('li button');
	expect(document.activeElement).toBe(remove);
	if (!remove) throw new Error('missing remove button');
	await key(remove, 'Delete');
	expect(selected(form)).toEqual([]);
	expect(document.activeElement).toBe(input);
	await type(input, 'new.org');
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
	await key(field(form), 'ArrowDown');
	expect(form.textContent).toContain('All sites are selected.');
	expect(form.querySelector('[role=option]')).toBeNull();
});

it('shows only the fixed site when a member has nothing to pick', () => {
	const form = group({ member: true });
	expect(form.querySelector('li')?.textContent).toBe('give.example.org');
	expect(form.querySelector('input:not([type=hidden])')).toBeNull();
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
