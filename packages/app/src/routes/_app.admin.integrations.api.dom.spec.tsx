import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { createRoutesStub, redirect } from 'react-router';
import { expect, it, onTestFinished } from 'vitest';
import { browserIn } from '$lib/admin/viewer-time.testing';
import Api from './_app.admin.integrations.api';

// what the API page does with the answers its action gives: the key shown once in the card, and a
// refused name reported at the box with the caret put there. the server half is
// ./_app.admin.integrations.api.db.spec.ts; what is asserted here is words, focus and which
// element is on the page, never a class or a computed style.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** `appendChild` for the reason ./_app.admin.members.dom.spec.tsx gives. */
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

const KEY = 'bgk_7Qm2Xc9Lr4Tz8Vh1Nw6Pd3Ks5Yb0EjRaQm2Xc9L';

const API_REFERENCE = 'https://give.example/integrations/openapi.json';
const AGENT_PROMPT = '# Connect a system to the donation deployment at https://give.example';
const AGENT_PROMPT_HREF = 'https://give.example/integrations/agent-prompt.md';

const LISTED = {
	id: 'key-1',
	name: 'Reporting sheet',
	madeAt: '2026-09-28T12:00:00.000Z',
	lastUsedOn: 'Never'
};

/** a key something presented late on 27 Sep UTC, which is already 28 Sep in Manila. */
const USED = {
	id: 'key-2',
	name: 'Donor wall',
	madeAt: '2026-09-02T23:30:00.000Z',
	lastUsedAt: '2026-09-27T16:23:00.000Z'
};

function screen(over: { keys?: readonly object[]; actionData?: object } = {}): HTMLElement {
	const Stub = createRoutesStub([
		{
			path: '/admin/integrations/api',
			Component: () =>
				createElement(Api as never, {
					loaderData: {
						keys: over.keys ?? [LISTED],
						revoking: null,
						revoked: null,
						apiReference: API_REFERENCE,
						agentPrompt: AGENT_PROMPT,
						agentPromptHref: AGENT_PROMPT_HREF
					},
					actionData: over.actionData,
					params: {},
					matches: []
				})
		}
	]);
	return mount(createElement(Stub, { initialEntries: ['/admin/integrations/api'] }));
}

/** the one dialog on the page, wherever the top layer put it. */
const card = () => document.querySelector('dialog');

it('shows the key it made once, titled for the key’s name', () => {
	screen({ actionData: { made: { name: 'Reporting sheet', key: KEY } } });

	expect(card()?.querySelector('h2')?.textContent).toBe('Copy the key for Reporting sheet');
	expect(card()?.textContent).toContain(KEY);
	expect(card()?.textContent).toContain('It won’t be shown again.');
});

it('keeps the card down once Done is pressed, though the page still holds the answer', () => {
	screen({ actionData: { made: { name: 'Reporting sheet', key: KEY } } });
	const doneButton = [...(card()?.querySelectorAll('button') ?? [])].find(
		(button) => button.textContent === 'Done'
	);
	if (!doneButton) throw new Error('the card drew no Done');

	act(() => doneButton.click());

	expect(card()).toBeNull();
	expect(document.body.textContent).not.toContain(KEY);
});

it('links the API reference in a new tab, and copies the agent prompt', async () => {
	const writes: string[] = [];
	Object.defineProperty(navigator, 'clipboard', {
		configurable: true,
		value: { writeText: async (text: string) => void writes.push(text) }
	});
	onTestFinished(() => {
		Reflect.deleteProperty(navigator, 'clipboard');
	});
	const root = screen();

	const reference = [...root.querySelectorAll('a')].find((a) => a.textContent === 'API reference');
	expect(reference?.getAttribute('href')).toBe(API_REFERENCE);
	expect(reference?.getAttribute('target')).toBe('_blank');

	const copy = root.querySelector<HTMLButtonElement>('button[aria-label="Copy agent prompt"]');
	expect(copy?.textContent).toBe('Copy agent prompt');
	await act(async () => copy?.click());
	expect(writes).toEqual([AGENT_PROMPT]);
});

it('links the served agent prompt once the clipboard refuses it, and not before', async () => {
	Object.defineProperty(navigator, 'clipboard', {
		configurable: true,
		value: { writeText: async () => Promise.reject(new Error('permission refused')) }
	});
	onTestFinished(() => {
		Reflect.deleteProperty(navigator, 'clipboard');
	});
	const root = screen();
	const prompt = () =>
		[...root.querySelectorAll('a')].find((a) => a.textContent === 'Open agent prompt');
	expect(prompt()).toBeUndefined();

	const copy = root.querySelector<HTMLButtonElement>('button[aria-label="Copy agent prompt"]');
	await act(async () => copy?.click());

	expect(copy?.getAttribute('aria-label')).toBe('Copy blocked');
	expect(prompt()?.getAttribute('href')).toBe(AGENT_PROMPT_HREF);
	expect(prompt()?.getAttribute('target')).toBe('_blank');
});

it('says where the refused prompt can be taken instead, since focus stays on the copy press', async () => {
	Object.defineProperty(navigator, 'clipboard', {
		configurable: true,
		value: { writeText: async () => Promise.reject(new Error('permission refused')) }
	});
	onTestFinished(() => {
		Reflect.deleteProperty(navigator, 'clipboard');
	});
	const root = screen();
	const copy = root.querySelector<HTMLButtonElement>('button[aria-label="Copy agent prompt"]');
	await act(async () => copy?.click());
	// the control writes its region a task after the press.
	await act(() => new Promise((settled) => setTimeout(settled, 0)));

	const said = [...root.querySelectorAll('[aria-live]')].map((region) => region.textContent);
	expect(said).toContain(
		'Copy blocked. Open agent prompt, after this button, opens it to copy by hand.'
	);
	const link = [...root.querySelectorAll('a')].find((a) => a.textContent === 'Open agent prompt');
	// "after this button" is the order a reader tabs through.
	expect(
		copy && link ? copy.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING : 0
	).not.toBe(0);
});

it('draws no card and no key where no key was made', () => {
	const root = screen();

	expect(card()).toBeNull();
	expect(root.textContent).toContain('Reporting sheet');
});

it('pins the Revoke column at the frame’s end', () => {
	const frame = screen().querySelector('.ds-table-scroll');

	expect(frame?.classList.contains('ds-table-scroll-pin-end')).toBe(true);
	expect(frame?.querySelector('thead th:last-child')?.textContent).toBe('Revoke');
});

it('says there are no keys yet on an empty list', () => {
	expect(screen({ keys: [] }).textContent).toContain('No keys yet');
});

/** the keys table's accessible name, read the way a browser resolves it: by reference, then by label. */
function tableName(root: HTMLElement): string | null {
	const table = root.querySelector('table');
	const by = table?.getAttribute('aria-labelledby');
	if (by) return document.getElementById(by)?.textContent ?? null;
	return table?.getAttribute('aria-label') ?? null;
}

const SECOND = { ...LISTED, id: 'key-2', name: 'Board report' };

it.each([
	['one key', [LISTED]],
	['two keys', [LISTED, SECOND]]
])('counts no keys over a list of %s, and names the table API keys', (_, keys) => {
	const root = screen({ keys });

	expect(root.textContent).not.toMatch(/\d+ keys?\./);
	expect(tableName(root)).toBe('API keys');
});

it('names the empty table API keys', () => {
	expect(tableName(screen({ keys: [] }))).toBe('API keys');
});

/**
 * the page over a loader and an action standing in for the route's own, so a press runs the whole
 * round: the make answers its key, and the revoke takes the row away and redirects to a load that
 * names it — which is what the route's server half does (the db spec beside this one).
 */
async function flow(
	at: string,
	listed: readonly { id: string; name: string }[] = [LISTED]
): Promise<HTMLElement> {
	let keys = [...listed];
	let revoked: string | null = null;
	const Stub = createRoutesStub([
		{
			path: SCREEN,
			Component: Api as never,
			loader: ({ request }) => {
				const asked = new URL(request.url).searchParams.get('confirm');
				const landed = revoked;
				revoked = null;
				return { keys, revoking: keys.find((key) => key.id === asked) ?? null, revoked: landed };
			},
			action: async ({ request }) => {
				const body = await request.formData();
				if (body.get('__form_id__') === 'api-key-revoke') {
					revoked = keys.find((key) => key.id === body.get('key_id'))?.name ?? null;
					keys = keys.filter((key) => key.id !== body.get('key_id'));
					return redirect(SCREEN);
				}
				return { made: { name: String(body.get('name')), key: KEY } };
			}
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [at] }));
	await settle();
	return root;
}

const SCREEN = '/admin/integrations/api';

/** lets the stub's loader and action run and the router commit what they answered. */
async function settle(): Promise<void> {
	for (let i = 0; i < 5; i++) {
		await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
	}
}

function nameBox(root: HTMLElement): HTMLInputElement {
	const box = root.querySelector<HTMLInputElement>('input[name="name"]');
	if (!box) throw new Error('the page drew no name box');
	return box;
}

function button(within: Element | null | undefined, words: string): HTMLButtonElement {
	const found = [...(within?.querySelectorAll('button') ?? [])].find(
		(b) => b.textContent === words
	);
	if (!found) throw new Error(`nothing reading ${words} to press`);
	return found;
}

function type(box: HTMLInputElement, value: string): void {
	act(() => {
		box.focus();
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(box, value);
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

it('puts the caret back in the Name box once the key it made is taken down', async () => {
	const root = await flow(SCREEN);
	type(nameBox(root), 'Reporting sheet');

	await act(async () => button(root, 'Make key').click());
	await settle();
	expect(card()?.textContent).toContain(KEY);

	act(() => button(card(), 'Done').click());

	expect(card()).toBeNull();
	expect(document.activeElement).toBe(nameBox(root));
});

it('asks to revoke the key by name in the title, and the press reads Yes, revoke', async () => {
	await flow(`${SCREEN}?confirm=key-1`);

	expect(card()?.querySelector('h2')?.textContent).toBe('Revoke Reporting sheet?');
	expect(button(card(), 'Yes, revoke').textContent).toBe('Yes, revoke');
});

it('says which key a confirmed revoke took, and puts the caret in the Name box', async () => {
	const root = await flow(`${SCREEN}?confirm=key-1`);
	const said = root.querySelector('[role="status"]');
	expect(said?.textContent).toBe('');

	await act(async () => button(card(), 'Yes, revoke').click());
	await settle();

	expect(card()).toBeNull();
	expect(root.querySelector('[role="status"]')).toBe(said);
	expect(said?.textContent).toBe('Revoked Reporting sheet.');
	expect(document.activeElement).toBe(nameBox(root));
});

it('reports an empty name at the box and puts the caret there, rather than doing nothing', async () => {
	const root = await flow(SCREEN);

	act(() => button(root, 'Make key').focus());
	act(() => button(root, 'Make key').click());

	expect(document.activeElement).toBe(nameBox(root));
	expect(nameBox(root).getAttribute('aria-invalid')).toBe('true');
	expect(root.textContent).toContain('required');
});

it('reports a blank name at the box and puts the caret there', () => {
	const root = screen();
	const box = root.querySelector<HTMLInputElement>('input[name="name"]');
	if (!box) throw new Error('the page drew no name box');
	const press = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Make key');
	if (!press) throw new Error('the page drew no Make key');

	// spaces arm the press — the box is no longer empty — and are still no name.
	act(() => {
		box.focus();
		const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
		setValue?.call(box, '   ');
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});
	act(() => press.focus());
	act(() => press.click());

	expect(document.activeElement).toBe(box);
	expect(box.getAttribute('aria-invalid')).toBe('true');
	expect(root.textContent).toContain('required');
});

it('says when each key was made and last used in the viewer’s day, and Never for one unused', () => {
	browserIn('Asia/Manila');
	const root = screen({ keys: [USED, LISTED] });
	const rows = [...root.querySelectorAll('tbody tr')].map((tr) =>
		[...tr.children].slice(0, 3).map((cell) => cell.textContent)
	);

	expect(rows).toEqual([
		['Donor wall', '3 Sep 2026', '28 Sep 2026'],
		['Reporting sheet', '28 Sep 2026', 'Never']
	]);
});

it('says in the revoke question the day the key was last used, in the viewer’s zone', async () => {
	browserIn('Asia/Manila');
	await flow(`${SCREEN}?confirm=key-2`, [USED]);

	expect(card()?.textContent).toContain('It was last used on 28 Sep 2026.');
});

it('leaves the day out of the server’s revoke question until the viewer’s zone is known', () => {
	// a shared ?confirm= link opened with no `admin_zone` cookie: no ViewerZoneProvider names a zone.
	const Stub = createRoutesStub([
		{
			path: SCREEN,
			Component: () =>
				createElement(Api as never, {
					loaderData: {
						keys: [USED],
						revoking: USED,
						revoked: null,
						apiReference: API_REFERENCE,
						agentPrompt: AGENT_PROMPT,
						agentPromptHref: AGENT_PROMPT_HREF
					},
					actionData: undefined,
					params: {},
					matches: []
				})
		}
	]);
	const held = document.createElement('div');
	held.innerHTML = renderToString(
		createElement(Stub, { initialEntries: [`${SCREEN}?confirm=${USED.id}`] })
	);

	expect(held.querySelector('dialog')?.textContent).toContain('It was last used on .');
});

it('says in the revoke question that a key nothing presented was never used', async () => {
	await flow(`${SCREEN}?confirm=key-1`);

	expect(card()?.textContent).toContain('It has never been used.');
});
