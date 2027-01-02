import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, useLocation } from 'react-router';
import { useTableFilters } from '$lib/admin/table-filters';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { type FilterDef, isFiltered } from '$lib/table-filters';
import type { MatchStatus } from '$lib/matching/status';
import { type GiftRow, GiftsTable, type GiftsTableProps } from './gifts-table';

// the gifts list drawn: its columns, where a gift came from, what it came to, each match status
// and employer, the dash where there is nothing to say, the funnels that read and
// set the filters on the address, and Load more, which asks under them.
//
// not the browser spec AGENTS.md bans over a dashboard screen: nothing here reads a computed style.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

function gift(over: Partial<GiftRow> = {}): GiftRow {
	return {
		id: '019fb300-0000-7000-8000-000000000001',
		donorName: 'Maya Reyes',
		donorEmail: null,
		amount: { currency: 'USD', figure: '150.00', quoted: null, frequency: 'One-time' },
		receivedAt: '2026-11-12T16:12:00.000Z',
		origin: null,
		note: null,
		noteStanding: 'private',
		status: 'completed',
		method: 'Card',
		tribute: null,
		program: null,
		trackingId: null,
		match: { status: 'pack_sent', employer: 'Northwind Logistics' },
		...over
	} as GiftRow;
}

/** where the router stands, written into the page so a case can read the filter's navigation. */
function Address() {
	const { search } = useLocation();
	return createElement('output', { 'data-address': '' }, search);
}

/** the list's filters as its loader hands them over, cut to a few values each. */
const FILTERS: FilterDef[] = [
	{
		param: 'match',
		column: 'match',
		label: 'Match',
		allLabel: 'All match statuses',
		options: [
			{ value: 'filed', label: 'Filed' },
			{ value: 'matched', label: 'Matched' },
			{ value: 'voided', label: 'Voided' }
		],
		defaultSel: []
	},
	{
		param: 'status',
		column: 'status',
		label: 'Status',
		allLabel: 'All statuses',
		options: [
			{ value: 'completed', label: 'Completed' },
			{ value: 'failed', label: 'Failed' }
		],
		defaultSel: []
	},
	{
		param: 'method',
		column: 'method',
		label: 'Method',
		allLabel: 'All payment methods',
		options: [
			{ value: 'card', label: 'Card' },
			{ value: 'paypal', label: 'PayPal' }
		],
		defaultSel: []
	}
];

/** the table at `at`, filtered as the loader would say for that address. */
function screen(props: Partial<GiftsTableProps> = {}, at = '/admin/donations'): HTMLElement {
	const filtered = isFiltered(new URL(at, 'http://admin.test').searchParams, FILTERS);
	const Stub = createRoutesStub([
		{
			path: '/admin/donations',
			Component: () =>
				createElement(
					'div',
					null,
					createElement(GiftsTable, {
						donations: [gift()],
						next: null,
						filters: FILTERS,
						filtering: useTableFilters(FILTERS),
						filtered,
						waiting: false,
						received: '',
						...props
					}),
					createElement(Address)
				)
		}
	]);
	return mount(createElement(Stub, { initialEntries: [at] }));
}

const heads = (root: HTMLElement) =>
	[...root.querySelectorAll('thead th')].map((th) => th.textContent);

function cell(root: HTMLElement, column: string, row = 0): HTMLElement {
	const at = heads(root).indexOf(column);
	const tr = root.querySelectorAll('tbody tr')[row];
	const found = tr?.children[at];
	if (!(found instanceof HTMLElement)) throw new Error(`no ${column} cell in row ${row}`);
	return found;
}

describe('the columns', () => {
	it('stand in the order the list is read', () => {
		expect(heads(screen())).toEqual([
			'Date',
			'Program',
			'Origin',
			'Method',
			'Amount',
			'Donor',
			'Match',
			'Status',
			'Dedication',
			'Message',
			'Actions'
		]);
	});

	it('opens the gift from the actions column and identifies the donor', () => {
		const root = screen();
		const dateCell = cell(root, 'Date');
		const link = cell(root, 'Actions').querySelector('a');
		const shownDate = dateCell.querySelector('time')?.textContent ?? '';

		expect(link?.textContent).toBe('View');
		expect(link?.getAttribute('aria-label')).toContain('Maya Reyes');
		expect(shownDate).toMatch(/^Nov 1[23], 2026/);
		expect(link?.getAttribute('aria-label')).toContain(`on ${shownDate}`);
		expect(link?.getAttribute('href')).toBe(
			'/admin/donations/019fb300-0000-7000-8000-000000000001'
		);

		const offline = cell(
			screen({ donations: [gift({ receivedOn: '2026-11-18' } as Partial<GiftRow>)] }),
			'Actions'
		).querySelector('a');
		expect(offline?.getAttribute('aria-label')).toContain('on Nov 18, 2026');
		expect(offline?.getAttribute('aria-label')).not.toContain('UTC');
	});

	it('writes the donor’s email under the name, and nothing where there is none', () => {
		const known = screen({ donations: [gift({ donorEmail: 'maya@example.org' })] });

		expect(cell(known, 'Donor').querySelector('.adm-cell__under')?.textContent).toBe(
			'maya@example.org'
		);
		expect(cell(screen(), 'Donor').textContent).toBe('Maya Reyes');
	});
});

describe('the Origin cell', () => {
	const origin = (over: GiftRow['origin']) =>
		cell(screen({ donations: [gift({ origin: over })] }), 'Origin');

	it('says what the gift was made on, over that form’s own name', () => {
		const made = origin({ label: 'Donation form', name: 'Year-end appeal' });

		expect(made.firstChild?.textContent).toBe('Donation form');
		expect(made.querySelector('.adm-cell__under')?.textContent).toBe('Year-end appeal');
	});

	it('says what staff typed alone, and dashes a gift nobody said it of', () => {
		expect(origin({ label: 'Gala table', name: null }).textContent).toBe('Gala table');
		expect(origin(null).textContent).toBe('—');
	});
});

describe('what a gift came to', () => {
	/** what a cell says, a space between each piece it draws. */
	const said = (held: HTMLElement) => {
		const words: string[] = [];
		const walk = document.createTreeWalker(held, NodeFilter.SHOW_TEXT);
		while (walk.nextNode()) words.push(walk.currentNode.textContent ?? '');
		return words;
	};
	const row = (over: Partial<GiftRow>) => screen({ donations: [gift(over)] });

	it('states the currency and the figure, over how often it is given', () => {
		const amount = { currency: 'USD', figure: '50.00', quoted: null, frequency: 'Monthly' };

		expect(said(cell(row({ amount }), 'Amount'))).toEqual(['USD', '50.00', 'Monthly']);
	});

	it('states a crypto gift in its coin, with its dollar value beside it', () => {
		const amount = {
			currency: 'XRP',
			figure: '19.36121163',
			quoted: '$50.00',
			frequency: 'One-time'
		};

		expect(said(cell(row({ amount }), 'Amount'))).toEqual([
			'XRP',
			'19.36121163',
			'$50.00',
			'One-time'
		]);
	});
});

describe('the Match cell', () => {
	it.each([
		['pack_sent', 'Details emailed'],
		['reminded', 'Reminded'],
		['filed', 'Filed'],
		['matched', 'Matched'],
		['voided', 'Voided'],
		['send_failed', 'Details email failed']
	] as const satisfies readonly (readonly [MatchStatus, string])[])(
		'shows the status and employer for a %s match',
		(status, word) => {
			const root = screen({
				donations: [gift({ match: { status, employer: 'Northwind Logistics' } })]
			});
			const match = cell(root, 'Match');

			expect(match.textContent).toBe(`${word}Northwind Logistics`);
		}
	);

	it('draws a word with nobody named as the word alone', () => {
		const match = cell(
			screen({ donations: [gift({ match: { status: 'filed', employer: null } })] }),
			'Match'
		);

		expect(match.textContent).toBe('Filed');
	});

	it.each([
		['nothing has happened and nobody is named', { status: null, employer: null }],
		['the gift predates matching', null]
	] as const)('dashes the cell where %s', (_, match) => {
		const cellOf = cell(screen({ donations: [gift({ match })] }), 'Match');

		expect(cellOf.textContent).toBe('—');
	});
});

describe('the column filters', () => {
	const funnel = (root: HTMLElement, param: string) =>
		root.querySelector<HTMLButtonElement>(`thead button[data-filter-trigger="${param}"]`);
	const address = (root: HTMLElement) => root.querySelector('[data-address]')?.textContent;
	const chips = (root: HTMLElement) =>
		[...root.querySelectorAll('.ds-filter-chip')].map((chip) => chip.textContent);

	/** the list a trigger opens, opened from the keyboard as a reader would. */
	async function opened(trigger: HTMLButtonElement | null): Promise<HTMLElement> {
		act(() => trigger?.focus());
		await act(async () => {
			trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
		});
		const list = document.getElementById(trigger?.getAttribute('aria-controls') ?? '');
		if (list === null) throw new Error('the trigger opened no list');
		return list;
	}

	it('puts a funnel in the Method, Match and Status heads', () => {
		const root = screen();
		const heads = [...root.querySelectorAll('thead button[data-filter-trigger]')].map(
			(button) => button.closest('th')?.textContent
		);

		expect(heads).toEqual(['Method', 'Match', 'Status']);
	});

	it('reads the filter the list was read under off the address', () => {
		const root = screen({}, '/admin/donations?match=filed');

		expect(chips(root)).toEqual(['Match: Filed']);
		expect(funnel(root, 'match')?.getAttribute('aria-label')).toBe('Match filter: Filed');
	});

	it('puts a tick on the address', async () => {
		const root = screen({}, '/admin/donations?match=filed');
		const list = await opened(funnel(root, 'match'));
		const voided = [...list.querySelectorAll('.ds-menu-scroller > *')].find(
			(row) => row.textContent === 'Voided'
		);

		await act(async () => (voided as HTMLElement).click());

		expect(address(root)).toBe(`?${new URLSearchParams({ match: 'filed,voided' })}`);
	});

	it('clears every filter from the address with Clear filters', async () => {
		const root = screen({}, '/admin/donations?match=filed&status=failed');

		await act(async () => root.querySelector<HTMLButtonElement>('[data-clear]')?.click());

		expect(address(root)).toBe('');
	});

	it('keeps the head and the chips over a filter that matched nothing, and says so', () => {
		const none = screen({ donations: [] }, '/admin/donations?match=voided');

		expect(none.querySelectorAll('thead th')).toHaveLength(11);
		expect(chips(none)).toEqual(['Match: Voided']);
		expect(none.querySelector('.adm-table__note')?.textContent).toBe(
			'No gifts match these filters.'
		);
	});

	it('counts what a filter matched', () => {
		const two = screen(
			{ donations: [gift(), gift({ id: '019fb300-0000-7000-8000-000000000002' })] },
			'/admin/donations?match=filed'
		);

		const label = two.querySelector('table')?.getAttribute('aria-labelledby');
		expect(document.getElementById(label ?? '')?.textContent).toBe(
			'2 gifts match these filters, newest first.'
		);
	});
});

describe('Load more', () => {
	const caption = (root: HTMLElement) => root.querySelector('#gifts-caption')?.textContent;
	const OLDER = gift({
		id: '019fb300-0000-7000-8000-000000000003',
		donorName: 'Dev Patel',
		receivedAt: '2026-10-01T16:12:00.000Z'
	});
	const two = [gift(), gift({ id: '019fb300-0000-7000-8000-000000000002' })];

	it('brings the older gifts under the filters on the address, and counts the ones drawn', async () => {
		const fetch = vi.fn(async () => Response.json({ kind: 'rows', rows: [OLDER], next: null }));
		vi.stubGlobal('fetch', fetch);
		const root = screen(
			{ donations: two, next: 'past-these' },
			'/admin/donations?match=FILED,bogus&tab=x'
		);
		expect(caption(root)).toBe('Showing 2 gifts that match these filters, newest first.');

		await act(async () => root.querySelector<HTMLButtonElement>('tfoot button')?.click());

		expect(fetch).toHaveBeenCalledExactlyOnceWith(
			`/admin/donations/more?${new URLSearchParams({ match: 'filed', after: 'past-these' })}`,
			{ headers: { accept: 'application/json' } }
		);
		expect(cell(root, 'Donor', 2).textContent).toBe('Dev Patel');
		expect(root.querySelector('tfoot')).toBeNull();
		expect(caption(root)).toBe('3 gifts match these filters, newest first.');
	});

	it('counts the gifts drawn with no filter on', () => {
		expect(caption(screen({ donations: two, next: 'past-these' }))).toBe(
			'Showing 2 gifts, newest first.'
		);
	});
});
