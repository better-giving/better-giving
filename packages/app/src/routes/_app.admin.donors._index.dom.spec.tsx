import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, useLocation } from 'react-router';
import { expect, it, onTestFinished, vi } from 'vitest';
import Donors from './_app.admin.donors._index';

// the donor list drawn from what its loader hands over: the tabs, the two cards and the rows.
// ./_app.admin.donors._index.db.spec.ts reads the json itself.
//
// it is not the browser spec AGENTS.md bans over a dashboard screen: nothing here reads a computed
// style.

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

type Loaded = Parameters<typeof Donors>[0]['loaderData'];
type Donor = Loaded['contacts'][number];

/** one donor as the loader hands it over. */
function donor(over: Partial<Donor> = {}): Donor {
	return {
		id: '019fb300-0000-7000-8000-000000000001',
		displayName: 'Ada Okafor',
		email: 'ada@example.org',
		gifts: 2,
		given: '$50',
		...over
	};
}

/** the screen over the donors given, inside a router for the links and sort presses. */
function screen(contacts: Donor[], over: Partial<Loaded> = {}): HTMLElement {
	const loaded = {
		contacts,
		summary: { total: 1240, thisMonth: 0, lastMonth: 0, running: Array(12).fill(1240) },
		sort: 'name',
		dir: 'asc',
		view: 'all',
		views: { all: 1240, recurring: 38 },
		viewLinks: { all: '/admin/donors', recurring: '/admin/donors?view=recurring' },
		sorts: {
			name: '/admin/donors?sort=name&dir=desc',
			gifts: '/admin/donors?sort=gifts&dir=desc',
			given: '/admin/donors?sort=given&dir=desc'
		},
		next: null,
		under: 'sort=name&dir=asc&view=all',
		...over
	} as unknown as Loaded;
	const Stub = createRoutesStub([
		{
			path: '/admin/donors',
			Component: () => (
				<>
					{createElement(Donors as never, { loaderData: loaded, params: {}, matches: [] })}
					<output>{useLocation().search}</output>
				</>
			)
		}
	]);
	return mount(createElement(Stub, { initialEntries: ['/admin/donors'] }));
}

/** the card headed `label`, as its lines of text. */
function card(root: HTMLElement, label: string): (string | null)[] {
	const lines = [...root.querySelectorAll('.ds-card [role="group"]')].map((group) =>
		[...group.children].map((line) => line.textContent)
	);
	return lines.find(([head]) => head === label) ?? [];
}

const summary = (over: Partial<Loaded['summary']>): Partial<Loaded> => ({
	summary: { total: 1240, thisMonth: 0, lastMonth: 0, running: Array(12).fill(1240), ...over }
});

it('counts both views in their tabs, and opens the other at its own address', async () => {
	const root = screen([donor()]);
	const tabs = [...root.querySelectorAll<HTMLElement>('[role="tab"]')];
	expect(tabs.map((tab) => tab.textContent)).toEqual(['All donors 1,240', 'Subscribers 38']);

	await act(async () => tabs[1]?.click());
	expect(root.querySelector('output')?.textContent).toBe('?view=recurring');
});

it('draws the cards over all donors and not over subscribers', () => {
	expect(screen([donor()]).querySelectorAll('.ds-card')).toHaveLength(2);
	const subscribers = screen([donor()], { view: 'recurring' });
	expect(subscribers.querySelectorAll('.ds-card')).toHaveLength(0);
	expect(subscribers.querySelectorAll('tbody tr')).toHaveLength(1);
});

it('says how many donors were added this month, and nothing in a month that added none', () => {
	expect(card(screen([], summary({ thisMonth: 12 })), 'Total donors')).toEqual([
		'Total donors',
		'1,240',
		'12 added this month'
	]);
	expect(card(screen([]), 'Total donors')).toEqual(['Total donors', '1,240']);
});

it.each([
	[12, 8, '+50% vs last month', 'up'],
	[6, 8, '-25% vs last month', 'down'],
	[8, 8, '+0% vs last month', null]
])('sets %i new donors against %i last month', (thisMonth, lastMonth, words, tone) => {
	const root = screen([], summary({ thisMonth, lastMonth }));
	expect(card(root, 'New donors this month')).toEqual([
		'New donors this month',
		String(thisMonth),
		words
	]);
	const line = [...root.querySelectorAll('.ds-card p')].find((p) => p.textContent === words);
	expect(line?.getAttribute('data-tone')).toBe(tone);
});

it.each([
	[0, 8],
	[8, 0]
])('compares nothing where %i new donors follow %i', (thisMonth, lastMonth) => {
	const root = screen([], summary({ thisMonth, lastMonth }));
	expect(card(root, 'New donors this month')).toEqual(['New donors this month', String(thisMonth)]);
});

it('draws the running total from nought to its highest, this month as the recent step', () => {
	const running = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 10];
	const lines = screen([], summary({ running })).querySelectorAll('svg[role="img"] polyline');
	const points = [...lines].map((line) => line.getAttribute('points')?.split(' '));
	expect(points[0]).toHaveLength(11);
	expect(points[0]?.[0]).toBe('0,30');
	expect(points[1]).toEqual(['127.3,16', '140,2']);
});

it('writes the email under the name, and once where there is no name', () => {
	const root = screen([
		donor(),
		donor({
			id: '019fb300-0000-7000-8000-000000000003',
			displayName: 'ben@example.org',
			email: null
		})
	]);
	expect(
		[...root.querySelectorAll('tbody th')].map((th) =>
			[...th.querySelectorAll('a, span')].map((part) => part.textContent)
		)
	).toEqual([['Ada Okafor', 'ada@example.org'], ['ben@example.org']]);
});

it('says there are no donors in one row', () => {
	const rows = screen([]).querySelectorAll('tbody tr');
	expect([...rows].map((row) => row.textContent)).toEqual(['No donors yet']);
});

// the donor list sorts from its heads and filters from none: its two views are the
// two addresses `viewLinks` names, so no column filter, toolbar trigger or chip row is drawn
// (packages/operator/src/registry/styles/table-css.usage.md → "The standard data table" rule 1).
it('sorts from three registry sort heads and draws no column filter or chip', () => {
	const root = screen([donor()]);
	expect(root.querySelectorAll('thead a.ds-sort')).toHaveLength(3);
	expect(root.querySelector('.ds-col-filter')).toBeNull();
	expect(root.querySelector('.ds-filter-chips')).toBeNull();
});

it('opens a donor from their name', () => {
	const link = screen([donor()]).querySelector('tbody th a');
	expect(link?.textContent).toBe('Ada Okafor');
	expect(link?.getAttribute('href')).toBe('/admin/donors/019fb300-0000-7000-8000-000000000001');
});

it('sets a donor’s lifetime total apart from their count', () => {
	const cells = screen([donor()]).querySelectorAll('tbody td');
	expect([...cells].map((cell) => cell.querySelector('.adm-donors__total')?.textContent)).toEqual([
		undefined,
		'$50'
	]);
});

it('brings the next donors in the order and view the list stands in', async () => {
	const fetch = vi.fn(async () =>
		Response.json({
			kind: 'rows',
			rows: [donor({ id: '019fb300-0000-7000-8000-000000000002', displayName: 'Ben Cruz' })],
			next: null
		})
	);
	vi.stubGlobal('fetch', fetch);
	const root = screen([donor()], { next: 'past-ada' });

	await act(async () => root.querySelector<HTMLButtonElement>('tfoot button')?.click());

	expect(fetch).toHaveBeenCalledExactlyOnceWith(
		'/admin/donors/more?sort=name&dir=asc&view=all&after=past-ada',
		{ headers: { accept: 'application/json' } }
	);
	expect([...root.querySelectorAll('tbody th a')].map((link) => link.textContent)).toEqual([
		'Ada Okafor',
		'Ben Cruz'
	]);
});
