import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, data } from 'react-router';
import { renderToString } from 'react-dom/server';
import { expect, it, onTestFinished } from 'vitest';
import { dismissToasts, toasts, withToasts } from '$lib/admin/toasts.testing';
import { browserIn } from '$lib/admin/viewer-time.testing';
import Integrations, { shouldRevalidate } from './_app.admin.integrations._index';

// what the Integrations page draws from its reading and does with the answers its presses get: the
// key shown once in the card, a refusal said under the key, the question a replace asks, the strip
// over a feed that stopped, and the live connections with the press that ends each. the server half
// is ./_app.admin.integrations._index.db.spec.ts; what is asserted here is words, focus and which
// element is on the page, never a class or a computed style.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** `appendChild` for the reason ./_app.admin.members.dom.spec.tsx gives. */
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

const SCREEN = '/admin/integrations';
const KEY = 'bgz_7Qm2Xc9Lr4Tz8Vh1Nw6Pd3Ks5Yb0EjRaQm2Xc9LpEjRa';
const ADDRESS = 'https://give.riverbanktrust.org';

type Reading = {
	address: string;
	report: {
		key: { id: string; prefix: string; lastFour: string; madeAt: string } | null;
		listening: { newGift: number; newDonor: number; giftRefunded: number };
		deliveries: { waiting: number; failed: number; oldestWaitingAt: string | null };
	};
	late: boolean;
	replacing: boolean;
	connections: Connection[];
};

type Connection = {
	id: string;
	key: string;
	allowedBy: string;
	createdAt: string;
	lastUsedAt: string | null;
};

const NOBODY = { newGift: 0, newDonor: 0, giftRefunded: 0 };
const QUIET = { waiting: 0, failed: 0, oldestWaitingAt: null };
const HELD = {
	id: 'key-1',
	prefix: 'bgz_7Qm2',
	lastFour: 'EjRa',
	madeAt: '2026-09-28T12:00:00.000Z'
};

function reading(over: Partial<Reading> = {}, report: Partial<Reading['report']> = {}): Reading {
	return {
		address: ADDRESS,
		late: false,
		replacing: false,
		connections: [],
		...over,
		report: { key: null, listening: NOBODY, deliveries: QUIET, ...report }
	};
}

/** the page as the server drew it, with no router round behind it. */
function screen(loaderData: Reading, actionData?: object): HTMLElement {
	return mount(page(loaderData, actionData));
}

function page(loaderData: Reading, actionData?: object): ReactNode {
	const Stub = createRoutesStub([
		{
			path: SCREEN,
			Component: () =>
				createElement(Integrations as never, { loaderData, actionData, params: {}, matches: [] })
		}
	]);
	return createElement(Stub, { initialEntries: [SCREEN] });
}

/** the one dialog on the page, wherever the top layer put it. */
const card = () => document.querySelector('dialog');

function named(root: Element | null | undefined, name: string): HTMLElement {
	const found = [...(root?.querySelectorAll<HTMLElement>('button, a') ?? [])].find(
		(control) => control.getAttribute('aria-label') === name || control.textContent?.trim() === name
	);
	if (!found) throw new Error(`nothing named ${name} to press`);
	return found;
}

const keyBox = (root: HTMLElement) => root.querySelector<HTMLInputElement>('input#zapier-key');

it('offers Generate alone before a key, with no key box and no address', () => {
	const root = screen(reading());

	expect(root.textContent).toContain('API key to use with Better Giving Zapier Integration');
	expect(named(root, 'Generate').tagName).toBe('BUTTON');
	expect(keyBox(root)).toBeNull();
	expect(root.textContent).not.toContain(ADDRESS);
});

it('shows only the key’s head and tail, with Replace key beside it and the address to paste with it', () => {
	const root = screen(reading({}, { key: HELD }));

	expect(keyBox(root)?.value).toBe('bgz_7Qm2••••••••••••EjRa');
	expect(named(root, 'Replace key').getAttribute('href')).toBe(`${SCREEN}?confirm=replace`);
	expect(root.textContent).toContain(ADDRESS);
});

/** lets the stub's loader and action run and the router commit what they answered. */
async function settle(): Promise<void> {
	for (let i = 0; i < 5; i++) {
		await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
	}
}

type Answer = 'made' | 'replaced' | 'key_exists' | 'conflict';

/** what the stand-in action was posted and what it answers a replace with. */
type Round = {
	readonly listening?: Reading['report']['listening'];
	readonly pause?: { readonly paused: number; readonly notPaused: number };
	/** what the read after a press waits on, so an answer can land before the page is read again. */
	readonly reload?: Promise<void>;
};

/** every body the stand-in action was posted, in order. */
let posted: FormData[] = [];

/**
 * the page over a loader and an action standing in for the route's own, so a press runs the whole
 * round — which is what the route's server half does (the db spec beside this one). the stub
 * takes the route's own `shouldRevalidate`, which is what decides whether a refusal re-reads.
 */
async function flow(
	at: string,
	start: Reading['report']['key'],
	answer: Answer,
	round: Round = {}
) {
	let key = start;
	posted = [];
	const listening = round.listening ?? { newGift: 2, newDonor: 1, giftRefunded: 0 };
	const pause = round.pause ?? { paused: 2, notPaused: 1 };
	const Stub = createRoutesStub([
		{
			path: SCREEN,
			Component: Integrations as never,
			shouldRevalidate,
			loader: async ({ request }) => {
				if (posted.length > 0) await round.reload;
				return reading(
					{ replacing: key !== null && new URL(request.url).searchParams.has('confirm') },
					{ key, listening }
				);
			},
			action: async ({ request }) => {
				const body = await request.formData();
				posted.push(body);
				const form = String(body.get('__form_id__'));
				const refuse = (sentence: string) =>
					data(
						{
							form: {
								id: form,
								result: { initialValue: {}, error: { '': [sentence] }, status: 'error' }
							}
						},
						{ status: 409 }
					);
				if (answer === 'key_exists') {
					key = HELD;
					return refuse('A key was already made.');
				}
				if (answer === 'conflict') {
					key = { ...HELD, id: 'key-2', lastFour: 'Qq7t' };
					return refuse('The key this page showed was already replaced.');
				}
				key = { ...HELD, id: 'key-2', lastFour: 'Wx9z' };
				const disconnected =
					answer === 'made' ? 0 : listening.newGift + listening.newDonor + listening.giftRefunded;
				return {
					made: {
						press: answer === 'made' ? 'make' : 'replace',
						key: KEY,
						madeAt: HELD.madeAt,
						disconnected,
						...(answer === 'made' ? { paused: 0, notPaused: 0 } : pause)
					}
				};
			}
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [at] }));
	await settle();
	return root;
}

it('shows the key it made once, then puts focus on Replace key, which stands where Generate was', async () => {
	const root = await flow(SCREEN, null, 'made');

	await act(async () => named(root, 'Generate').click());
	await settle();

	expect(card()?.querySelector('h2')?.textContent).toBe('Copy the key for Zapier');
	expect(card()?.textContent).toContain(KEY);
	act(() => named(card(), 'Done').click());

	expect(card()).toBeNull();
	expect(document.body.textContent).not.toContain(KEY);
	expect(document.activeElement).toBe(named(root, 'Replace key'));
});

it('asks before a replace, itemising the Zaps it disconnects', async () => {
	await flow(`${SCREEN}?confirm=replace`, HELD, 'replaced');

	expect(card()?.querySelector('h2')?.textContent).toBe('Replace the Zapier key?');
	expect(card()?.textContent).toContain('The key ending EjRa stops working.');
	expect(card()?.textContent).toContain('3 Zaps disconnect: 2 on settled gifts, 1 on new donors.');
	expect(named(card(), 'Yes, replace').tagName).toBe('BUTTON');
});

it('posts the id of the key the question named', async () => {
	await flow(`${SCREEN}?confirm=replace`, HELD, 'replaced');

	await act(async () => named(card(), 'Yes, replace').click());
	await settle();

	expect(posted.map((body) => [body.get('__form_id__'), body.get('key_id')])).toEqual([
		['zapier-key-replace', 'key-1']
	]);
});

it('shows the new key once after a replace, saying in the card which Zaps still read as on', async () => {
	const root = await flow(`${SCREEN}?confirm=replace`, HELD, 'replaced');

	await act(async () => named(card(), 'Yes, replace').click());
	await settle();

	const shown = card();
	expect(shown?.querySelector('h2')?.textContent).toBe('Copy the key for Zapier');
	expect(shown?.textContent).toContain(KEY);
	// in the card's body, which is what the card is described by when it opens.
	const body = document.getElementById(shown?.getAttribute('aria-describedby') ?? '');
	expect(body?.textContent).toContain('3 Zaps disconnected.');
	expect(body?.textContent).toContain('1 of them still reads as on in Zapier');
	act(() => named(card(), 'Done').click());
	expect(keyBox(root)?.value).toBe('bgz_7Qm2••••••••••••Wx9z');
});

it('says one disconnected Zap in the singular, in the question and in the answer', async () => {
	const one = { newGift: 0, newDonor: 1, giftRefunded: 0 };
	await flow(`${SCREEN}?confirm=replace`, HELD, 'replaced', {
		listening: one,
		pause: { paused: 1, notPaused: 0 }
	});

	expect(card()?.textContent).toContain('1 Zap disconnects: 1 on new donors.');
	expect(card()?.textContent).toContain('Reconnect it in Zapier with the new key');
	await act(async () => named(card(), 'Yes, replace').click());
	await settle();

	expect(card()?.textContent).toContain('1 Zap disconnected.');
	expect(card()?.textContent).toContain('Reconnect it in Zapier with the new key');
	expect(card()?.textContent).not.toContain('each');
});

it('says a refused make under the key, points the press at it and puts focus there', async () => {
	const root = await flow(SCREEN, null, 'key_exists');

	await act(async () => named(root, 'Generate').click());
	await settle();

	const press = named(root, 'Replace key');
	const said = document.getElementById(press.getAttribute('aria-describedby') ?? '');
	expect(said?.textContent).toContain('A key was already made.');
	expect(document.activeElement).toBe(press);
});

it('puts focus on Replace key once the page is read again, when the refusal lands first', async () => {
	let reloaded = () => {};
	const reload = new Promise<void>((resolve) => {
		reloaded = resolve;
	});
	const root = await flow(SCREEN, null, 'key_exists', { reload });

	await act(async () => named(root, 'Generate').click());
	await settle();
	// the refusal is drawn while the page still shows no key: the press that asked for one stands.
	expect(root.textContent).toContain('A key was already made.');
	expect(named(root, 'Generating...')).toBeTruthy();

	await act(async () => reloaded());
	await settle();

	expect(document.activeElement).toBe(named(root, 'Replace key'));
});

it('keeps the refusal the same element when the read after it swaps Generate for Replace key', async () => {
	// a refusal torn down and drawn again is two insertions into the page, and a screen reader says
	// each of them.
	let reloaded = () => {};
	const reload = new Promise<void>((resolve) => {
		reloaded = resolve;
	});
	const root = await flow(SCREEN, null, 'key_exists', { reload });

	await act(async () => named(root, 'Generate').click());
	await settle();
	const said = root.querySelector('#zapier-key-err');
	expect(said?.textContent).toContain('A key was already made.');

	await act(async () => reloaded());
	await settle();

	expect(named(root, 'Replace key')).toBeTruthy();
	expect(root.querySelector('#zapier-key-err')).toBe(said);
});

it('takes the question down on a refused replace and says why at the key row', async () => {
	const root = await flow(`${SCREEN}?confirm=replace`, HELD, 'conflict');

	await act(async () => named(card(), 'Yes, replace').click());
	await settle();

	expect(card()).toBeNull();
	const press = named(root, 'Replace key');
	const said = document.getElementById(press.getAttribute('aria-describedby') ?? '');
	expect(said?.textContent).toContain('The key this page showed was already replaced.');
	expect(keyBox(root)?.value).toBe('bgz_7Qm2••••••••••••Qq7t');
	expect(document.activeElement).toBe(press);
});

it('draws a red strip over deliveries given up, linking to the operator’s Zaps', () => {
	const root = screen(reading({}, { key: HELD, deliveries: { ...QUIET, failed: 3 } }));

	const strip = root.querySelector('[role="alert"]');
	expect(strip?.textContent).toContain('3 deliveries to your Zaps were given up in the past week');
	expect(named(strip, 'Open your Zaps').getAttribute('href')).toBe('https://zapier.com/app/zaps');
});

it('draws an amber strip when the Zaps are more than an hour behind, and no strip otherwise', () => {
	const behind = screen(
		reading(
			{ late: true },
			{ key: HELD, deliveries: { ...QUIET, waiting: 4, oldestWaitingAt: HELD.madeAt } }
		)
	);
	expect(behind.querySelector('[role="status"]')?.textContent).toContain(
		'4 deliveries are waiting, the oldest for over an hour.'
	);

	const quiet = screen(reading({}, { key: HELD }));
	expect(quiet.textContent).not.toContain('Open your Zaps');
});

it('says every disconnected Zap still reads as on where Zapier paused none of them', () => {
	screen(reading({}, { key: HELD }), {
		made: {
			press: 'replace',
			key: KEY,
			madeAt: HELD.madeAt,
			disconnected: 3,
			paused: 0,
			notPaused: 3
		}
	});

	expect(card()?.textContent).toContain('3 Zaps disconnected.');
	expect(card()?.textContent).toContain('They still read as on in Zapier.');
	expect(card()?.textContent).not.toContain('of them');
});

it('labels the key box where it can be seen, as the address row is', () => {
	const root = screen(reading({}, { key: HELD }));

	expect(root.querySelector('label[for="zapier-key"]')?.textContent).toBe(
		'API key to use with Better Giving Zapier Integration'
	);
	expect(keyBox(root)?.hasAttribute('aria-label')).toBe(false);
});

it('re-reads the page after its own refused press, and otherwise takes the default', () => {
	const args = (form: string, actionStatus: number) => {
		const formData = new FormData();
		formData.set('__form_id__', form);
		return { formData, actionStatus, defaultShouldRevalidate: false } as never;
	};

	expect(shouldRevalidate(args('zapier-key-make', 409))).toBe(true);
	expect(shouldRevalidate(args('zapier-key-replace', 409))).toBe(true);
	expect(shouldRevalidate(args('zapier-key-replace', 400))).toBe(false);
	expect(shouldRevalidate(args('sign-out', 409))).toBe(false);
});

const CONNECTED: Connection = {
	id: 'c1',
	key: 'bgc_7Qm2…a1b2',
	allowedBy: 'Ada Okafor',
	// late on 21 Oct UTC, which is already 22 Oct in Manila.
	createdAt: '2026-10-21T16:23:00.000Z',
	lastUsedAt: '2026-10-25T16:00:00.000Z'
};

/** each fact of the first connection on the page, by its name. */
const facts = (root: Element) =>
	Object.fromEntries(
		[...root.querySelectorAll('dl dt')].map((dt) => [
			dt.textContent,
			dt.nextElementSibling?.textContent
		])
	);

it('states who allowed a connection, and when it was made and last used in the viewer’s zone', () => {
	browserIn('Asia/Manila');

	const root = screen(reading({ connections: [CONNECTED] }));

	expect(root.textContent).toContain('bgc_7Qm2…a1b2');
	expect(facts(root)).toEqual({
		'Allowed by': 'Ada Okafor',
		Created: '22 Oct 2026, 00:23',
		'Last used': '26 Oct 2026, 00:00'
	});
	expect(root.textContent).not.toContain('No connections yet.');
});

it('says Never for a connection nothing has used, and says so where there is no connection', () => {
	expect(
		facts(screen(reading({ connections: [{ ...CONNECTED, lastUsedAt: null }] })))['Last used']
	).toBe('Never');
	expect(screen(reading()).textContent).toContain('No connections yet.');
});

it('leaves a connection’s times out of the server’s markup until the viewer’s zone is known', () => {
	// no `admin_zone` cookie, so no ViewerZoneProvider names a zone above the screen.
	const held = document.createElement('div');
	held.innerHTML = renderToString(withToasts(page(reading({ connections: [CONNECTED] }))));

	expect(facts(held)).toEqual({ 'Allowed by': 'Ada Okafor', Created: '', 'Last used': '' });
});

it('revokes the connection pressed, says so and leaves the focus on the list’s heading', async () => {
	let connections = [CONNECTED, { ...CONNECTED, id: 'c2', key: 'bgc_9Lr4…c3d4' }];
	const Stub = createRoutesStub([
		{
			path: SCREEN,
			Component: Integrations as never,
			shouldRevalidate,
			loader: () => reading({ connections }),
			action: async ({ request }) => {
				const body = await request.formData();
				expect(body.get('__form_id__')).toBe('connection-revoke');
				connections = connections.filter(({ id }) => id !== body.get('connection_id'));
				return { revoked: true };
			}
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [SCREEN] }));
	await settle();

	const press = named(root, 'Revoke bgc_9Lr4…c3d4');
	press.focus();
	await act(async () => press.click());
	await settle();

	expect(root.textContent).not.toContain('bgc_9Lr4…c3d4');
	expect(root.textContent).toContain('bgc_7Qm2…a1b2');
	expect(await toasts()).toEqual(['Connection revoked']);
	expect(document.activeElement?.textContent).toBe('Claude & ChatGPT connections');
});

it('says each revoke once it has landed, and not while it is under way', async () => {
	let connections = [CONNECTED, { ...CONNECTED, id: 'c2', key: 'bgc_9Lr4…c3d4' }];
	let answer = () => {};
	const Stub = createRoutesStub([
		{
			path: SCREEN,
			Component: Integrations as never,
			shouldRevalidate,
			loader: () => reading({ connections }),
			action: async ({ request }) => {
				const body = await request.formData();
				await new Promise<void>((resolve) => {
					answer = resolve;
				});
				connections = connections.filter(({ id }) => id !== body.get('connection_id'));
				return { revoked: true };
			}
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [SCREEN] }));
	await settle();

	const revoke = async (key: string) => {
		const press = named(root, `Revoke ${key}`);
		press.focus();
		await act(async () => press.click());
		await settle();
		expect(await toasts()).toEqual([]);
		answer();
		await settle();
		expect(await toasts()).toEqual(['Connection revoked']);
		expect(document.activeElement?.textContent).toBe('Claude & ChatGPT connections');
		await dismissToasts();
	};
	await revoke('bgc_9Lr4…c3d4');
	await revoke('bgc_7Qm2…a1b2');
});

it('opens QuickBooks, API keys and webhooks on pages of their own', () => {
	const root = screen(reading());

	expect(named(root, 'QuickBooks').getAttribute('href')).toBe('/admin/integrations/quickbooks');
	expect(named(root, 'API keys').getAttribute('href')).toBe('/admin/integrations/api');
	expect(named(root, 'Webhooks').getAttribute('href')).toBe('/admin/integrations/webhooks');
});
