import { act, createElement, type ReactNode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { createRoutesStub } from 'react-router';
import { describe, expect, it, onTestFinished } from 'vitest';
import { ViewerZoneProvider } from '$lib/admin/viewer-time.react';
import { browserIn } from '$lib/admin/viewer-time.testing';
import { isFiltered } from '$lib/table-filters';
import { GIFT_FILTERS } from '$lib/server/donations/list-filters';
import Donations from './_app.admin.donations._index';

// the dedication cell, drawn.
//
// what it covers: the one sentence this screen composes rather than looks up. every other cell is a
// value the loader already turned into a string, and ./_app.admin.donations._index.db.spec.ts is
// where those are asserted — but `In memory of Margaret Chen` is the phrase and the honoree joined
// here, in the page, and a join that lost the space or put the name first would ship with every
// workers case green.
//
// and the day a gift was received: an instant written in the viewer's zone the layout read, which
// is the page's doing ($lib/admin/viewer-time.react.tsx), beside the day the loader crossed for a
// gift in hand.
//
// it also holds the column apart from the message beside it. a dedication is a structured fact the
// organisation reports on and a message is free text a donor wrote, and the whole argument for a
// seventh column is that folding one into the other re-fuses them.
//
// it is not the browser spec CLAUDE.md bans over a dashboard screen: nothing here reads a computed
// style. what a case names a class for is where a thing is drawn — which line the press stands on —
// or which tone rung a `StatusWord` stands on, off its badge variant class; never what either
// looks like there.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * mounts `tree` into a document that lives as long as the case, and hands back its root element.
 *
 * `appendChild` rather than `append`: worker-configuration.d.ts declares HTMLRewriter's `Element`,
 * which merges into the DOM's and brings an `append(content, options)` that wins here.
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

type Gift = Parameters<typeof Donations>[0]['loaderData']['donations'][number];

/** one gift as the loader hands it over, dedicated to nobody unless a case says otherwise. */
function gift(over: Partial<Gift> = {}): Gift {
	return {
		id: '019fb300-0000-7000-8000-000000000001',
		donorName: 'Ada Okafor',
		donorEmail: null,
		amount: { currency: 'USD', figure: '123.45', quoted: null, frequency: 'One-time' },
		receivedAt: '2026-07-04T14:00:00.000Z',
		origin: { label: 'Annual appeal', name: null },
		note: null,
		noteStanding: 'private',
		status: 'completed',
		method: 'Card',
		tribute: null,
		program: null,
		trackingId: null,
		match: null,
		...over
	};
}

/**
 * the screen, drawn over the gifts given.
 *
 * inside a `createRoutesStub`, because the Add donation link is a router `Link` and has nothing to
 * resolve against without one. `params` and `matches` are what the generated props type still asks
 * for, and they are cast — the props under test are `loaderData` alone.
 */
function screen(donations: Gift[], at = SCREEN, waiting: Waiting = NOTHING_WAITING): HTMLElement {
	return mount(stubbed(donations, at, waiting));
}

const SCREEN = '/admin/donations';

type Waiting = Parameters<typeof Donations>[0]['loaderData']['waiting'];

const NOTHING_WAITING: Waiting = { total: 0, receipts: true, pledges: [] };

/** the screen at `at`, filtered as the loader would say for that address. */
function stubbed(donations: Gift[], at = SCREEN, waiting: Waiting = NOTHING_WAITING): ReactNode {
	const filtered = isFiltered(new URL(at, 'http://admin.test').searchParams, GIFT_FILTERS);
	const Stub = createRoutesStub([
		{
			path: SCREEN,
			Component: () =>
				createElement(Donations as never, {
					loaderData: {
						donations,
						next: null,
						filters: GIFT_FILTERS,
						filtered,
						waiting
					},
					params: {},
					matches: []
				})
		},
		{ path: '/admin/donations/export', Component: () => <p>Accounting export</p> },
		{ path: '/admin/donations/messages', Component: () => <p>Public messages</p> }
	]);
	return createElement(Stub, { initialEntries: [at] });
}

/**
 * the screen as the server sends it, under the zone the layout read off the `admin_zone` cookie
 * (./_app.tsx). the server's text is what a viewer first reads, and the browser hydrates that same
 * text ($lib/admin/viewer-time.dom.spec.tsx).
 */
function served(donations: Gift[], serverZone: string | null): HTMLElement {
	const root = document.createElement('div');
	root.innerHTML = renderToString(
		<ViewerZoneProvider serverZone={serverZone}>{stubbed(donations)}</ViewerZoneProvider>
	);
	return root;
}

/**
 * what the one row holds under the column headed `label`.
 *
 * read by the header's position rather than by a class or a key, because that is what a reader
 * does: the first cell of a row is its `th` and the rest are `td`s, so the column's index is one
 * ahead of the cell's in the body.
 */
function cell(root: HTMLElement, label: string): string {
	const headers = [...root.querySelectorAll('thead th')].map((th) => th.textContent);
	const at = headers.indexOf(label);
	expect(at, `no column headed ${label}`).toBeGreaterThanOrEqual(0);
	const row = root.querySelector('tbody tr');
	const held = at === 0 ? row?.querySelector('th') : row?.querySelectorAll('td')[at - 1];
	return held?.textContent ?? '';
}

it('draws the match’s word with the employer the donor named under it', () => {
	const root = screen([gift({ match: { status: 'reminded', employer: 'Northwind' } })]);
	expect(cell(root, 'Match')).toBe('RemindedNorthwind');
});

it('keeps the table, its funnels and its chips where a filter matched nothing', () => {
	const root = screen([], `${SCREEN}?match=filed`);

	expect(root.querySelector('.ds-page-state')).toBe(null);
	expect(
		[...root.querySelectorAll('thead [data-filter-trigger]')].map((f) =>
			f.getAttribute('data-filter-trigger')
		)
	).toEqual(['method', 'match', 'status']);
	expect([...root.querySelectorAll('.ds-filter-chip')].map((c) => c.textContent)).toEqual([
		'Match: Filed'
	]);
	expect(root.querySelector('.adm-table__note')?.textContent).toBe('No gifts match these filters.');
});

it('names the page Donations in its heading', () => {
	expect(screen([gift({})]).querySelector('.ds-page-header h1')?.textContent).toBe('Donations');
});

it('keeps Add donation as the only heading link outside More', () => {
	const root = screen([gift()]);
	const links = [...root.querySelectorAll('header a:not([role="menuitem"])')];
	expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
		['Add donation', '/admin/donations/new']
	]);
});

it.each([
	['Export CSV', 0, null],
	['Export for QuickBooks Online or Xero', 1, 'Accounting export'],
	['Public messages', 2, 'Public messages']
] as const)('opens %s from More', async (label, index, destination) => {
	const root = screen([gift()], `${SCREEN}?status=completed`);
	const more = root.querySelector<HTMLButtonElement>('button[aria-label="More actions"]');
	await act(async () => more?.click());
	expect(more?.getAttribute('aria-expanded')).toBe('true');
	const row = root.querySelectorAll('header [role="menuitem"]')[index];
	if (!row) throw new Error(`missing ${label}`);
	expect(row.textContent).toBe(label);

	// let the router handle the click before stopping a real download in the test window.
	let routed = false;
	const observe = (event: MouseEvent) => {
		routed = event.defaultPrevented;
		event.preventDefault();
	};
	window.addEventListener('click', observe, { once: true });
	onTestFinished(() => window.removeEventListener('click', observe));
	await act(async () => {
		row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
	});
	expect(routed).toBe(destination !== null);
	if (destination !== null) expect(root.textContent).toBe(destination);
	else expect(row.getAttribute('href')).toBe('/admin/donations/export/gifts?status=completed');
});

it('offers Method, Match and Status once each in their column headers', () => {
	const root = screen([gift()]);
	const filters = [...root.querySelectorAll('button[data-filter-trigger]')];

	expect(filters.map((button) => button.closest('th')?.textContent)).toEqual([
		'Method',
		'Match',
		'Status'
	]);
});

it('says in the table that there are no gifts yet, with no second Add donation', () => {
	const root = screen([]);

	expect(root.querySelector('.adm-table__note')?.textContent).toBe('No gifts yet');
	expect(
		[...root.querySelectorAll('a')].filter((a) => a.textContent === 'Add donation')
	).toHaveLength(1);
});

it('exports the gifts under the filters the table stands on, and where there is no gift yet', () => {
	const exported = (root: HTMLElement) =>
		[...root.querySelectorAll('a')]
			.filter((link) => link.textContent === 'Export CSV')
			.map((link) => link.getAttribute('href'));
	const file = '/admin/donations/export/gifts';

	expect(exported(screen([gift()]))).toEqual([file]);
	expect(exported(screen([gift()], `${SCREEN}?status=completed&match=bogus`))).toEqual([
		`${file}?status=completed`
	]);
	expect(exported(screen([]))).toEqual([file]);
});

it('exports the new selection while the matching rows are still loading', async () => {
	const { promise, resolve } = Promise.withResolvers<null>();
	const Stub = createRoutesStub([
		{
			id: 'donations',
			path: SCREEN,
			loader: () => promise,
			Component: () =>
				createElement(Donations as never, {
					loaderData: {
						donations: [gift()],
						next: null,
						filters: GIFT_FILTERS,
						filtered: true,
						waiting: NOTHING_WAITING
					}
				})
		}
	]);
	const root = mount(
		<Stub
			initialEntries={[`${SCREEN}?method=paypal&status=completed`]}
			hydrationData={{ loaderData: { donations: null } }}
		/>
	);
	const remove = root.querySelector<HTMLButtonElement>(
		'button[data-chip-remove][aria-label*="PayPal"]'
	);
	if (!remove) throw new Error('Missing PayPal filter');
	await act(async () => remove.click());
	expect(root.querySelector('button[data-chip-remove]')?.getAttribute('aria-label')).toContain(
		'Completed'
	);
	expect(root.querySelector('a[href*="/export/gifts"]')?.getAttribute('href')).toBe(
		'/admin/donations/export/gifts?status=completed'
	);
	await act(async () => resolve(null));
});

it('says no gifts are received yet while a pledge waits to arrive above it', () => {
	const root = screen([], SCREEN, {
		total: 1,
		receipts: true,
		pledges: [
			{
				id: '019fb300-0000-7000-8000-0000000000a1',
				method: 'stock',
				donorName: 'Ada Okafor',
				donorEmail: null,
				pledged: '50 shares of AAPL',
				reference: 'BG-7Q4K',
				told: false
			}
		]
	});

	expect(root.querySelector('.adm-table__note')?.textContent).toBe('No gifts received yet');
});

it('says under a note where it stands on the donate page, and nothing under a private one', () => {
	const note = 'Thank you for everything you do.';
	expect(cell(screen([gift({ note, noteStanding: 'shown' })]), 'Message')).toBe(
		`${note}On the page`
	);
	expect(cell(screen([gift({ note, noteStanding: 'hidden' })]), 'Message')).toBe(`${note}Hidden`);
	expect(cell(screen([gift({ note, noteStanding: 'private' })]), 'Message')).toBe(note);
});

it('keeps the press on a deployment that has taken no gifts', () => {
	// the screen an operator is most likely to be pressing it on.
	const link = [...screen([]).querySelectorAll('a')].find((a) => a.textContent === 'Add donation');
	expect(link?.getAttribute('href')).toBe('/admin/donations/new');
});

it('states the dedication as the sentence a fundraiser says', () => {
	const root = screen([gift({ tribute: { kind: 'memory', honoree: 'Margaret Chen' } })]);
	expect(cell(root, 'Dedication')).toBe('In memory of Margaret Chen');
});

it('says in honor of a gift given for somebody living', () => {
	// the two kinds are one word apart and both slot into "in ___ of", so a lookup keyed wrong
	// reads as a working screen on half the rows.
	const root = screen([gift({ tribute: { kind: 'honor', honoree: 'Margaret Chen' } })]);
	expect(cell(root, 'Dedication')).toBe('In honor of Margaret Chen');
});

it('keeps the dedication out of the message the donor wrote', () => {
	// the whole argument for a column of its own: a message is free text and never parsed, a
	// dedication is a fact the organisation reports on, and one cell holding both is the two
	// re-fused.
	const root = screen([
		gift({
			note: 'Thank you for everything you do.',
			tribute: { kind: 'memory', honoree: 'Margaret Chen' }
		})
	]);
	expect(cell(root, 'Message')).toBe('Thank you for everything you do.');
	expect(cell(root, 'Dedication')).toBe('In memory of Margaret Chen');
});

it('names the cause the gift was credited to, linked to its screen', () => {
	// the name as it is stored, and no word around it: the column's header is what says what it is.
	const root = screen([gift({ program: { id: 'p1', name: 'Clean water' } })]);
	expect(cell(root, 'Program')).toBe('Clean water');
	expect(root.querySelector('a[href="/admin/programs/p1"]')?.textContent).toBe('Clean water');
});

it('leaves the cause empty on a gift credited to none', () => {
	const root = screen([gift()]);
	expect(cell(root, 'Program')).toBe('—');
});

it('leaves the cell empty on a gift given for nobody', () => {
	// the table dashes and mutes an empty cell itself, which is why the page reaches for no
	// fallback of its own — `—` here is `DataTable`'s and not this screen's.
	const root = screen([gift()]);
	expect(cell(root, 'Dedication')).toBe('—');
});

it('prints the rail under the column headed for it', () => {
	// the loader resolves the word, so what this reads is that the column and the cell agree on
	// their key: a typo in either leaves a dashed column standing beside a green db spec.
	const root = screen([gift({ method: 'Venmo' })]);
	expect(cell(root, 'Method')).toBe('Venmo');
});

it('leaves the rail empty on a gift nothing has been attempted on', () => {
	// `DataTable` dashes and mutes an empty cell itself, which is why the page reaches for no
	// fallback — a rail invented for a gift that has none is a claim about money that never moved.
	const root = screen([gift({ method: null })]);
	expect(cell(root, 'Method')).toBe('—');
});

it('draws a pending grant’s tracking id beside its state, as a literal to type', () => {
	// the organisation marks the grant received in Chariot's dashboard by this id, so it is drawn as
	// code: something an operator retypes.
	const root = screen([
		gift({ status: 'pending', method: 'Donor-advised fund', trackingId: 'L9E182VBGP' })
	]);
	expect(cell(root, 'Status')).toBe('Pending Tracking ID L9E182VBGP');
	expect(root.querySelector('tbody code')?.textContent).toBe('L9E182VBGP');
	// the status column is narrow at a phone's width; the label wraps above the id, the id never splits.
	expect(root.querySelector('tbody code')?.classList.contains('adm-code--unbroken')).toBe(true);
});

it('draws no tracking id on a gift that has none', () => {
	const root = screen([gift({ status: 'pending' })]);
	expect(cell(root, 'Status')).toBe('Pending');
	expect(root.querySelector('tbody code')).toBe(null);
});

it('draws a disputed gift’s word in the tone of a gift waiting on somebody', () => {
	const root = screen([gift({ status: 'disputed' })]);
	expect(cell(root, 'Status')).toBe('Disputed');
	const word = root.querySelector('tbody .ds-badge');
	expect(word?.textContent).toBe('Disputed');
	expect(word?.classList.contains('ds-badge-warning')).toBe(true);
	expect(word?.classList.contains('ds-badge-primary')).toBe(false);
});

it('draws a settled gift’s word as the neutral pill, in no tone', () => {
	const root = screen([gift({ status: 'completed' })]);
	const word = root.querySelector('tbody .ds-badge');
	expect(word?.textContent).toBe('Completed');
	expect(word?.className).toBe('ds-badge ds-badge-neutral');
});

it.each([
	['completed', 'ds-badge ds-badge-neutral'],
	['refunded', 'ds-badge ds-badge-outline'],
	['partially_refunded', 'ds-badge ds-badge-outline'],
	['cancelled', 'ds-badge ds-badge-outline']
] as const)(
	'draws %s beside a grant’s tracking id in the same tone as without one',
	(status, drawn) => {
		const word = screen([
			gift({ status, method: 'Donor-advised fund', trackingId: 'L9E182VBGP' })
		]).querySelector('tbody .ds-badge');
		expect(word?.className).toBe(drawn);
	}
);

it.each([
	['refunded', 'ds-badge ds-badge-outline'],
	['partially_refunded', 'ds-badge ds-badge-outline'],
	['cancelled', 'ds-badge ds-badge-outline']
] as const)('draws an ended gift’s word as the note, for %s', (status, drawn) => {
	const word = screen([gift({ status })]).querySelector('tbody .ds-badge');
	expect(word?.className).toBe(drawn);
});

describe('the day a gift was received', () => {
	it('is the viewer’s day for a gift given late at night in Manila', () => {
		const late = [gift({ receivedAt: '2026-10-21T16:23:00.000Z' })];

		expect(cell(served(late, 'Asia/Manila'), 'Date')).toBe('Oct 22, 2026');
		expect(cell(served(late, 'America/New_York'), 'Date')).toBe('Oct 21, 2026');
	});

	it('turns at the viewer’s midnight, not at UTC’s', () => {
		const midnight = [gift({ receivedAt: '2026-10-21T00:00:00.000Z' })];

		expect(cell(served(midnight, 'Asia/Manila'), 'Date')).toBe('Oct 21, 2026');
		expect(cell(served(midnight, 'America/New_York'), 'Date')).toBe('Oct 20, 2026');
	});

	it.each([
		['Asia/Manila', 'Oct 22, 2026'],
		['America/New_York', 'Oct 21, 2026']
	])('moves to the day of a browser in %s once mounted there', (zone, day) => {
		browserIn(zone);
		const late = [gift({ receivedAt: '2026-10-21T16:23:00.000Z' })];

		expect(cell(screen(late), 'Date')).toBe(day);
	});

	it('keeps the day typed for money that arrived in hand, in the browser’s zone too', () => {
		const inHand = [gift({ receivedAt: undefined, receivedOn: '2026-10-21', method: 'Cash' })];

		browserIn('Asia/Manila');
		expect(cell(screen(inHand), 'Date')).toBe('Oct 21, 2026');
	});

	// a case names a gift by its donor, the one cell that says which gift a row holds.
	const newestFirst = [
		gift({
			id: '019fb300-0000-7000-8000-000000000003',
			donorName: 'Online',
			receivedAt: '2026-10-22T02:00:00.000Z'
		}),
		gift({
			id: '019fb300-0000-7000-8000-000000000002',
			donorName: 'In hand',
			receivedAt: undefined,
			receivedOn: '2026-10-22',
			method: 'Cash'
		}),
		gift({
			id: '019fb300-0000-7000-8000-000000000001',
			donorName: 'Earlier',
			receivedAt: '2026-10-21T13:00:00.000Z'
		})
	];
	/** each row's day, which is the row's `th`, and its donor. */
	const rowsOf = (root: HTMLElement) => {
		const headers = [...root.querySelectorAll('thead th')].map((th) => th.textContent);
		const donor = headers.indexOf('Donor') - 1;
		return [...root.querySelectorAll('tbody tr')].map((tr) => [
			tr.querySelector('th')?.textContent,
			tr.querySelectorAll('td')[donor]?.textContent
		]);
	};

	it('never lists a later day below an earlier one, west of UTC', () => {
		// newest first by the stored instant, as `listDonations` orders them: the in-hand gift is
		// stored at its day's UTC midnight, so the online one at 02:00Z sorts above it yet shows the
		// 21st in New York.
		expect(rowsOf(served(newestFirst, 'America/New_York'))).toEqual([
			['Oct 22, 2026', 'In hand'],
			['Oct 21, 2026', 'Online'],
			['Oct 21, 2026', 'Earlier']
		]);
		browserIn('America/New_York');
		expect(rowsOf(screen(newestFirst))).toEqual([
			['Oct 22, 2026', 'In hand'],
			['Oct 21, 2026', 'Online'],
			['Oct 21, 2026', 'Earlier']
		]);
	});

	it('keeps the stored order, and draws no instant, for a viewer with no zone yet', () => {
		expect(rowsOf(served(newestFirst, null))).toEqual([
			['', 'Online'],
			['Oct 22, 2026', 'In hand'],
			['', 'Earlier']
		]);
	});

	it('recovers to the browser’s order when it hydrates a server order it reorders', async () => {
		// served in Manila, where both top gifts show the 22nd and the stored order stands; the
		// browser is in New York, where the online gift moves below the in-hand one.
		const host = served(newestFirst, 'Asia/Manila');
		document.body.appendChild(host);
		expect(rowsOf(host).map(([, donor]) => donor)).toEqual(['Online', 'In hand', 'Earlier']);
		browserIn('America/New_York');

		const recovered: unknown[] = [];
		const mounted = await act(async () =>
			hydrateRoot(
				host,
				<ViewerZoneProvider serverZone="Asia/Manila">{stubbed(newestFirst)}</ViewerZoneProvider>,
				{ onRecoverableError: (e) => recovered.push(e) }
			)
		);
		onTestFinished(() => {
			act(() => mounted.unmount());
			host.remove();
		});

		expect(rowsOf(host)).toEqual([
			['Oct 22, 2026', 'In hand'],
			['Oct 21, 2026', 'Online'],
			['Oct 21, 2026', 'Earlier']
		]);
	});

	it('keeps the day typed for money that arrived in hand, in every zone', () => {
		const inHand = [gift({ receivedAt: undefined, receivedOn: '2026-10-21', method: 'Cash' })];

		expect(cell(served(inHand, 'Asia/Manila'), 'Date')).toBe('Oct 21, 2026');
		expect(cell(served(inHand, 'America/New_York'), 'Date')).toBe('Oct 21, 2026');
	});
});
