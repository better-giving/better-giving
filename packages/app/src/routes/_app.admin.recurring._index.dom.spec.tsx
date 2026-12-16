import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, useLocation } from 'react-router';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { type FilterDef, isFiltered } from '$lib/table-filters';
import { browserIn } from '$lib/admin/viewer-time.testing';
import RecurringGifts from './_app.admin.recurring._index';

// the status word on each row of the recurring gifts list, drawn.
//
// what it covers: which tone rung a row's `StatusWord` stands on, off its badge variant
// class. ./_app.admin.recurring._index.db.spec.ts reads the json a loader publishes, and the tone is
// chosen here in the page, from `RECURRING_STATUS_TONES` in $lib/admin/status-tones.ts. a list of
// money is mostly rows at rest, and a tone on an active one would put the accent on every row an
// operator is not looking for.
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

type Plan = Parameters<typeof RecurringGifts>[0]['loaderData']['plans'][number];

/** one commitment as the loader hands it over, collecting unless a case says otherwise. */
function plan(over: Partial<Plan> = {}): Plan {
	return {
		id: '019fb700-0000-7000-8000-000000000002',
		donorName: 'Ada Okafor',
		donorEmail: 'ada@example.org',
		amount: '$123.45',
		interval: 'monthly',
		status: 'active',
		nextChargeAt: '2026-09-04T14:00:00.000Z',
		...over
	};
}

/** the screen's filters, as its loader hands them over. */
const FILTERS: FilterDef[] = [
	{
		param: 'frequency',
		column: 'often',
		label: 'How often',
		allLabel: 'All frequencies',
		options: [
			{ value: 'monthly', label: 'Monthly' },
			{ value: 'yearly', label: 'Yearly' }
		],
		defaultSel: []
	},
	{
		param: 'status',
		column: 'status',
		label: 'Status',
		allLabel: 'All statuses',
		options: [
			{ value: 'active', label: 'Active' },
			{ value: 'cancelled', label: 'Cancelled' }
		],
		defaultSel: []
	}
];

/** the address's search, drawn beside the screen so a case can read where a press sent it. */
function Address() {
	return <output data-address>{useLocation().search}</output>;
}

/**
 * the screen at `at`, drawn over the commitments given, inside a router for the row links. it is
 * filtered as the loader would say for that address.
 */
function screen(plans: Plan[], at = '/admin/recurring', next: string | null = null): HTMLElement {
	const filtered = isFiltered(new URL(at, 'http://admin.test').searchParams, FILTERS);
	const Stub = createRoutesStub([
		{
			path: '/admin/recurring',
			Component: () => (
				<>
					{createElement(RecurringGifts as never, {
						loaderData: { plans, next, filters: FILTERS, filtered },
						params: {},
						matches: []
					})}
					<Address />
				</>
			)
		}
	]);
	return mount(createElement(Stub, { initialEntries: [at] }));
}

/** the status word in the one row's Status cell. */
function statusWord(root: HTMLElement): Element | null {
	return root.querySelector('tbody .ds-badge');
}

it.each([
	['active', 'Active', 'ds-badge ds-badge-neutral'],
	['cancelled', 'Stopped', 'ds-badge ds-badge-outline'],
	['lapsed', 'Payment failed', 'ds-badge ds-badge-destructive']
] as const)('draws a %s commitment’s status word on its own rung', (status, label, drawn) => {
	const word = statusWord(screen([plan({ status, nextChargeAt: null })]));
	expect(word?.textContent).toBe(label);
	expect(word?.className).toBe(drawn);
});

it.each([
	['Asia/Manila', '2026-10-22'],
	['America/New_York', '2026-10-21']
])('draws the next charge as the day in a browser in %s', (zone, day) => {
	browserIn(zone);
	const row = screen([plan({ nextChargeAt: '2026-10-21T16:23:00.000Z' })]).querySelector(
		'tbody tr'
	);

	expect(row?.textContent).toContain(day);
});

// a gift still collecting with no date set is worth noticing and takes a word; one that has
// stopped or failed has no date to give and draws the dash a cell with nothing in it draws.
it.each([
	['active', 'Not scheduled yet'],
	['cancelled', '—'],
	['lapsed', '—']
] as const)('draws a %s commitment with no next charge as %s', (status, drawn) => {
	const root = screen([plan({ status, nextChargeAt: null })]);
	const next = root.querySelector('tbody tr td:last-child');

	expect(next?.textContent).toBe(drawn);
	expect(next?.getAttribute('class')).toBe(drawn === '—' ? 'adm-cell--empty' : null);
});

describe('the column filters', () => {
	/** the head each funnel stands in, by the head's own words. */
	const funnelled = (root: HTMLElement) =>
		[...root.querySelectorAll('thead button[data-filter-trigger]')].map(
			(funnel) => funnel.closest('th')?.querySelector('.ds-col-filter-head > span')?.textContent
		);
	const chips = (root: HTMLElement) =>
		[...root.querySelectorAll('.ds-filter-chip')].map((chip) => chip.textContent);

	it('puts a funnel in the How often and Status heads, and nowhere else', () => {
		expect(funnelled(screen([plan()]))).toEqual(['How often', 'Status']);
	});

	it('draws a chip for each value the address names, and none where it names none', () => {
		expect(chips(screen([plan()]))).toEqual([]);
		expect(chips(screen([plan()], '/admin/recurring?status=active&frequency=yearly'))).toEqual([
			'How often: Yearly',
			'Status: Active'
		]);
	});

	it('clears every filter from the address with Clear filters', async () => {
		const root = screen([plan()], '/admin/recurring?status=active&frequency=yearly');
		const clear = root.querySelector<HTMLButtonElement>('[data-clear]');

		await act(async () => clear?.click());

		expect(root.querySelector('[data-address]')?.textContent).toBe('');
	});

	it('says the count under a filter is of the gifts that match it', () => {
		expect(
			screen([plan()], '/admin/recurring?status=active').querySelector('.adm-tablecaption')
				?.textContent
		).toBe('1 recurring gift matches these filters, still collecting first.');
		expect(screen([plan()]).querySelector('.adm-tablecaption')?.textContent).toBe(
			'1 recurring gift, still collecting first.'
		);
	});

	it('says the count is of the gifts drawn while more are still to load', () => {
		const two = [plan(), plan({ id: '019fb300-0000-7000-8000-0000000000ff' })];
		const said = (at: string) =>
			screen(two, at, 'past-these').querySelector('.adm-tablecaption')?.textContent;

		expect(said('/admin/recurring')).toBe('Showing 2 recurring gifts, still collecting first.');
		expect(said('/admin/recurring?status=active')).toBe(
			'Showing 2 recurring gifts that match these filters, still collecting first.'
		);
	});

	it('brings the next gifts under the filters the list stands in', async () => {
		const fetch = vi.fn(async () =>
			Response.json({
				kind: 'rows',
				rows: [plan({ id: '019fb700-0000-7000-8000-000000000003', donorName: 'Ben Cruz' })],
				next: null
			})
		);
		vi.stubGlobal('fetch', fetch);
		const root = screen([plan()], '/admin/recurring?status=active', 'past-these');

		await act(async () => root.querySelector<HTMLButtonElement>('tfoot button')?.click());

		expect(fetch).toHaveBeenCalledExactlyOnceWith(
			'/admin/recurring/more?status=active&after=past-these',
			{ headers: { accept: 'application/json' } }
		);
		expect([...root.querySelectorAll('tbody th')].map((th) => th.textContent)).toEqual([
			'Ada Okafor',
			'Ben Cruz'
		]);
		expect(root.querySelector('.adm-tablecaption')?.textContent).toBe(
			'2 recurring gifts match these filters, still collecting first.'
		);
	});

	it('keeps the head and the chips over a filter that matched nothing, and says so', () => {
		const root = screen([], '/admin/recurring?status=cancelled');

		expect(root.querySelectorAll('thead th')).toHaveLength(6);
		expect(chips(root)).toEqual(['Status: Cancelled']);
		expect(root.querySelector('tbody')?.textContent).toBe(
			'No recurring gifts match these filters.'
		);
	});

	it('says there are none yet where no filter is on', () => {
		expect(screen([]).querySelector('tbody')?.textContent).toBe('No recurring gifts yet.');
	});
});
