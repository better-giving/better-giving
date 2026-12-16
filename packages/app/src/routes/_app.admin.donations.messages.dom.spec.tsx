import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, useLoaderData } from 'react-router';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { isFiltered } from '$lib/table-filters';
import { WHICH_FORM } from '$lib/forms/definition';
import { invalid } from '$lib/server/conform';
import { MESSAGE_FILTERS } from '$lib/server/pages/message-filters';
import PublicMessagesScreen from './_app.admin.donations.messages';

// Public messages as the route mounts it: what Hide and Show again post through each row's own
// fetcher, the press held while it is out, a landed press drawn over the re-read rows, a refusal
// carried back to the row it names, and Load more asking for the batch past the rows it has. the
// loader, the action and the older read are stand-ins, the loader drawing the rows below, the action
// recording each body and answering what the case scripts; what the real ones do is
// ./_app.admin.donations.messages.db.spec.ts's and ./_app.admin.donations.messages.older.db.spec.ts's.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SCREEN = '/admin/donations/messages';

type Loaded = Parameters<typeof PublicMessagesScreen>[0]['loaderData'];
type Row = Loaded['messages'][number];

const MAYA: Row = {
	id: 'gift-maya',
	name: 'Maya R.',
	note: 'Paying it forward.',
	receivedAt: '2026-11-08T15:00:00.000Z',
	hidden: false
};
const DEV: Row = {
	id: 'gift-dev',
	name: 'Dev P.',
	note: 'Great work! Visit cheap-watches.example for deals.',
	receivedAt: '2026-10-29T15:00:00.000Z',
	hidden: true
};

/** what the action does with the next post: land it, leaving these rows, refuse it, or never settle. */
type Settled =
	| { readonly landed: 'hidden' | 'shown'; readonly rows: Row[] }
	| { readonly refuse: string; readonly form: string; readonly status: 404 | 500 }
	| 'hang';
/** a settled answer, or one held until `once` resolves. */
type Answer = Settled | { readonly once: Promise<void>; readonly answer: Settled };

const ANA: Row = {
	id: 'gift-ana',
	name: 'Ana L.',
	note: 'For the river cleanup.',
	receivedAt: '2026-09-02T15:00:00.000Z',
	hidden: false
};
const BEN: Row = {
	id: 'gift-ben',
	name: 'Ben C.',
	note: 'Keep going.',
	receivedAt: '2026-08-20T15:00:00.000Z',
	hidden: false
};

let rows: Row[];
/** the cursor the first batch ends on, and the rows the older read answers past it. */
let next: string | null;
let olderRows: Row[];
let posted: Record<string, string>[];
let answers: Answer[];
let olderAsked: string[];
let olderNext: string | null;
let olderRefused: boolean;

beforeEach(() => {
	rows = [MAYA, DEV];
	next = null;
	olderRows = [];
	posted = [];
	answers = [];
	olderAsked = [];
	olderNext = null;
	olderRefused = false;
	vi.stubGlobal('fetch', olderRead);
});

/** the older read's stand-in: `olderRows` whatever cursor is asked past, or a refusal. */
async function olderRead(address: string): Promise<Response> {
	olderAsked.push(address);
	if (olderRefused) return Response.json({ kind: 'refused' }, { status: 500 });
	return Response.json({ kind: 'rows', rows: olderRows, next: olderNext });
}

/** the address the older read is asked at for `keys`. */
const olderAt = (keys: Record<string, string>) => `${SCREEN}/older?${new URLSearchParams(keys)}`;

const never = () => new Promise<never>(() => {});

async function answer({ request }: { request: Request }) {
	const body = await request.formData();
	posted.push(Object.fromEntries([...body].map(([k, v]) => [k, String(v)])));
	const due = answers.shift();
	if (due === undefined) throw new Error('the action was posted to with no answer ready');
	let settled: Settled;
	if (typeof due === 'object' && 'once' in due) {
		await due.once;
		settled = due.answer;
	} else {
		settled = due;
	}
	if (settled === 'hang') return never();
	const donationId = String(body.get('donation_id'));
	if ('landed' in settled) {
		rows = settled.rows;
		return { landed: settled.landed, donationId };
	}
	// the real refusal's own shape, built by the helper the action answers with.
	return invalid(
		settled.status,
		{ id: settled.form, result: { status: 'error', error: { '': [settled.refuse] } } },
		{ donationId }
	);
}

function Screen() {
	return createElement(PublicMessagesScreen as never, {
		loaderData: useLoaderData<Loaded>(),
		params: {},
		matches: []
	});
}

function mount(tree: ReactNode) {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	act(() => root.render(tree));
	onTestFinished(() => {
		act(() => root.unmount());
		host.remove();
	});
	return host;
}

/** the screen's one filter, the definition its loader hands over. */
const [STANDING] = MESSAGE_FILTERS;

async function screen(at = SCREEN): Promise<HTMLElement> {
	const Stub = createRoutesStub([
		{
			path: SCREEN,
			loader: ({ request }: { request: Request }) => ({
				messages: rows,
				total: rows.length + olderRows.length,
				next,
				filters: [STANDING],
				filtered: isFiltered(new URL(request.url).searchParams, [STANDING])
			}),
			action: answer,
			HydrateFallback: () => null,
			Component: Screen
		}
	]);
	const host = mount(createElement(Stub, { initialEntries: [at] }));
	await settle();
	return host;
}

/** a few rounds of the event loop, so the router's promises and the re-read settle. */
const settle = async () => {
	for (let round = 0; round < 3; round++) {
		await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
	}
};

const row = (host: HTMLElement, name: string) =>
	[...host.querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes(name)) ?? null;
/** the donors listed, in the order drawn. */
const names = (host: HTMLElement) =>
	[...host.querySelectorAll('tbody tr')].map(
		(tr) => [MAYA, DEV, ANA, BEN].find((one) => tr.textContent?.includes(one.name))?.name
	);
const press = (host: HTMLElement, name: string) => {
	const found = row(host, name)?.querySelector<HTMLButtonElement>('button');
	if (found == null) throw new Error(`no press on the row of ${name}`);
	return found;
};
const loadMore = (host: HTMLElement) => {
	const found = host.querySelector<HTMLButtonElement>('tfoot button');
	if (found === null) throw new Error('no Load more on the screen');
	return found;
};
const dialog = () => document.querySelector('dialog');
const dialogButton = (label: string) => {
	const found = [...(dialog()?.querySelectorAll('button') ?? [])].find(
		(b) => b.textContent === label
	);
	if (found === undefined) throw new Error(`no ${label} in the confirm`);
	return found;
};
const click = (target: HTMLElement) => act(() => target.click());

describe('Public messages, as the route wires it', () => {
	it('posts Hide as message-hide naming the gift, held busy until it lands', async () => {
		const host = await screen();
		answers.push('hang');

		await click(press(host, 'Maya R.'));
		await click(dialogButton('Hide message'));
		await settle();

		expect(posted).toEqual([{ [WHICH_FORM]: 'message-hide', donation_id: 'gift-maya' }]);
		expect(dialogButton('Hide message').getAttribute('aria-busy')).toBe('true');
	});

	it('closes the confirm on landing and says so at the press, over the re-read row', async () => {
		const host = await screen();
		answers.push({ landed: 'hidden', rows: [{ ...MAYA, hidden: true }, DEV] });

		await click(press(host, 'Maya R.'));
		await click(dialogButton('Hide message'));
		await settle();

		expect(dialog()).toBeNull();
		expect(press(host, 'Maya R.').textContent).toBe('Hidden from your page');
		expect(row(host, 'Maya R.')?.textContent).toContain('Hidden');
	});

	it('says a refused Hide inside the confirm, which stays open', async () => {
		const host = await screen();
		const sentence = 'That message is no longer on this list.';
		answers.push({ refuse: sentence, form: 'message-hide', status: 404 });

		await click(press(host, 'Maya R.'));
		await click(dialogButton('Hide message'));
		await settle();

		expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe(sentence);
		expect(dialogButton('Hide message').getAttribute('aria-busy')).toBeNull();
	});

	it('posts Show again as message-show, and says a refusal under that row’s press', async () => {
		const host = await screen();
		const sentence = 'Couldn’t show this message again. Try again.';
		answers.push({ refuse: sentence, form: 'message-show', status: 500 });

		await click(press(host, 'Dev P.'));
		await settle();

		expect(posted).toEqual([{ [WHICH_FORM]: 'message-show', donation_id: 'gift-dev' }]);
		expect(dialog()).toBeNull();
		expect(row(host, 'Dev P.')?.querySelector('[role="alert"]')?.textContent).toBe(sentence);
		// the live region is in the row before anything is said, so it announces when it is filled.
		expect(row(host, 'Maya R.')?.querySelector('[role="alert"]')?.textContent ?? '').toBe('');
	});

	it('draws both answers when a second row is pressed while the first is out', async () => {
		const host = await screen();
		let release = () => {};
		const devAnswered = new Promise<void>((resolve) => {
			release = resolve;
		});
		const sentence = 'Couldn’t show this message again. Try again.';
		answers.push(
			{ once: devAnswered, answer: { refuse: sentence, form: 'message-show', status: 500 } },
			{ landed: 'hidden', rows: [{ ...MAYA, hidden: true }, DEV] }
		);

		await click(press(host, 'Dev P.'));
		await click(press(host, 'Maya R.'));
		await click(dialogButton('Hide message'));
		await settle();
		release();
		await settle();

		expect(press(host, 'Maya R.').textContent).toBe('Hidden from your page');
		expect(row(host, 'Dev P.')?.querySelector('[role="alert"]')?.textContent).toBe(sentence);
	});

	it('asks for the batch past the first one’s cursor and lists it under the rows it has', async () => {
		next = 'cursor/after+50';
		olderRows = [ANA];
		const host = await screen();

		await click(loadMore(host));
		await settle();

		expect(olderAsked).toEqual([olderAt({ after: 'cursor/after+50' })]);
		expect(names(host)).toEqual(['Maya R.', 'Dev P.', 'Ana L.']);
	});

	it('asks for older messages under the filter the first batch was read under', async () => {
		next = 'cursor/after+50';
		olderRows = [ANA];
		const host = await screen(`${SCREEN}?standing=HIDDEN,bogus&tab=x`);

		await click(loadMore(host));
		await settle();

		expect(olderAsked).toEqual([olderAt({ standing: 'hidden', after: 'cursor/after+50' })]);
	});

	it('draws the address’s filter as a chip, and drops it from the address with Clear filters', async () => {
		const host = await screen(`${SCREEN}?standing=hidden`);
		const chips = () =>
			[...host.querySelectorAll('.ds-filter-chip')].map((chip) => chip.textContent);
		expect(chips()).toEqual(['On the page: Hidden']);

		await click(host.querySelector<HTMLButtonElement>('[data-clear]') as HTMLButtonElement);
		await settle();

		expect(chips()).toEqual([]);
		expect(host.querySelector('thead [data-filter-trigger="standing"]')).not.toBeNull();
	});

	it('names a shown-only chip in the loader’s words, not the column’s name twice', async () => {
		const host = await screen(`${SCREEN}?standing=shown`);

		expect([...host.querySelectorAll('.ds-filter-chip')].map((chip) => chip.textContent)).toEqual([
			'On the page: Shown'
		]);
	});

	it('says a Hide whose re-read leaves the row out under a shown-only filter, and closes the confirm', async () => {
		const host = await screen(`${SCREEN}?standing=shown`);
		answers.push({ landed: 'hidden', rows: [DEV] });

		await click(press(host, 'Maya R.'));
		await click(dialogButton('Hide message'));
		await settle();

		expect(dialog()).toBeNull();
		expect(row(host, 'Maya R.')).toBeNull();
		expect(host.querySelector('p[role="status"]')?.textContent).toBe('Hidden from your page');
	});

	it('draws a row past the first batch as a landed press left it, without reading it again', async () => {
		next = 'cursor/after+50';
		olderRows = [ANA];
		const host = await screen();
		await click(loadMore(host));
		await settle();
		answers.push({ landed: 'hidden', rows });

		await click(press(host, 'Ana L.'));
		await click(dialogButton('Hide message'));
		await settle();

		expect(olderAsked).toHaveLength(1);
		expect(press(host, 'Ana L.').textContent).toBe('Hidden from your page');
		expect(row(host, 'Ana L.')?.textContent).toContain('Hidden');
		expect(host.querySelectorAll('tbody tr')).toHaveLength(3);
	});

	it('drops a row past the first batch once a press takes it out of the filter', async () => {
		rows = [MAYA];
		next = 'cursor/after+50';
		olderRows = [ANA];
		const host = await screen(`${SCREEN}?standing=shown`);
		await click(loadMore(host));
		await settle();
		answers.push({ landed: 'hidden', rows });

		await click(press(host, 'Ana L.'));
		await click(dialogButton('Hide message'));
		await settle();

		expect(dialog()).toBeNull();
		expect(names(host)).toEqual(['Maya R.']);
		expect(host.querySelector('p[role="status"]')?.textContent).toBe('Hidden from your page');
	});

	it('lists only the new first batch once the filter changes', async () => {
		next = 'cursor/after+50';
		olderRows = [ANA];
		const host = await screen(`${SCREEN}?standing=shown`);
		await click(loadMore(host));
		await settle();
		expect(names(host)).toEqual(['Maya R.', 'Dev P.', 'Ana L.']);

		await click(host.querySelector<HTMLButtonElement>('[data-clear]') as HTMLButtonElement);
		await settle();
		expect(names(host)).toEqual(['Maya R.', 'Dev P.']);

		await click(loadMore(host));
		await settle();
		expect(olderAsked.at(-1)).toBe(olderAt({ after: 'cursor/after+50' }));
	});

	it('asks past the last batch on the next press, and keeps the rows a failed read finds', async () => {
		next = 'cursor/after+50';
		olderRows = [ANA];
		olderNext = 'cursor/after+100';
		const host = await screen();
		await click(loadMore(host));
		await settle();
		olderRefused = true;

		await click(loadMore(host));
		await settle();

		expect(olderAsked.at(-1)).toBe(olderAt({ after: 'cursor/after+100' }));
		expect(names(host)).toEqual(['Maya R.', 'Dev P.', 'Ana L.']);
		expect(host.textContent).toContain('Couldn’t load more. Try again.');

		olderRefused = false;
		olderRows = [BEN];
		olderNext = null;
		await click(loadMore(host));
		await settle();

		expect(olderAsked.at(-1)).toBe(olderAt({ after: 'cursor/after+100' }));
		expect(names(host)).toEqual(['Maya R.', 'Dev P.', 'Ana L.', 'Ben C.']);
		expect(host.querySelector('tfoot button')).toBeNull();
	});
});
