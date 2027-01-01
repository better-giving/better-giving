import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { FilterDef } from '$lib/table-filters';
import { one } from '../area/area.testing';
import { type ListedOwnGift, MyGifts, type MyGiftsProps } from './gifts';

const STATUS_FILTER: FilterDef = {
	param: 'status',
	column: 'status',
	label: 'Status',
	allLabel: 'All statuses',
	options: [
		{ value: 'pending', label: 'Pending' },
		{ value: 'completed', label: 'Completed' },
		{ value: 'failed', label: 'Failed' },
		{ value: 'partially_refunded', label: 'Partly refunded' },
		{ value: 'refunded', label: 'Refunded' }
	],
	defaultSel: []
};

const GIFTS: readonly ListedOwnGift[] = [
	{
		id: 'g-1',
		receivedAt: '2026-12-15T12:00:00.000Z',
		receivedOn: '2026-12-15',
		status: 'completed',
		supports: { name: 'Backpack meals', href: '/programs/p1' },
		frequency: 'Monthly',
		method: 'Card',
		coin: null,
		amount: '$25.00',
		refunded: null,
		canEmailReceipt: true
	},
	{
		id: 'g-2',
		receivedAt: '2026-11-26T12:00:00.000Z',
		receivedOn: '2026-11-26',
		status: 'completed',
		supports: { name: 'Riverside Food Pantry', href: '/' },
		frequency: 'One-time',
		method: 'Crypto',
		coin: '0.05 ETH',
		amount: '$182.40',
		refunded: null,
		canEmailReceipt: true
	},
	{
		id: 'g-3',
		receivedAt: '2026-11-02T12:00:00.000Z',
		receivedOn: '2026-11-02',
		status: 'partially_refunded',
		supports: { name: 'Closed drive', href: null },
		frequency: 'One-time',
		method: 'PayPal',
		coin: null,
		amount: '$120.00',
		refunded: '$20.00',
		canEmailReceipt: true
	},
	{
		id: 'g-4',
		receivedAt: '2026-12-28T12:00:00.000Z',
		receivedOn: '2026-12-28',
		status: 'pending',
		supports: { name: 'Saturday market', href: '/saturday' },
		frequency: 'Monthly',
		method: 'Bank transfer',
		coin: null,
		amount: '$10.00',
		refunded: null,
		canEmailReceipt: false
	}
];

function mountGifts(
	over: Partial<MyGiftsProps> = {},
	options: {
		readonly entry?: string;
		readonly receiptAnswer?: (id: string) => { readonly status: 'sent' | 'too_many' | 'failed' };
	} = {}
) {
	const receiptPosts: string[] = [];
	const props: MyGiftsProps = {
		email: 'jordan@example.org',
		gifts: GIFTS,
		next: null,
		hasAnyGifts: true,
		filters: [STATUS_FILTER],
		filtered: false,
		moreHref: '/fundraise/gifts/more',
		exportBaseHref: '/fundraise/gifts/export',
		...over
	};
	const Stub = createRoutesStub([
		{
			path: '/fundraise/gifts',
			Component: () => <MyGifts {...props} />
		},
		{
			path: '/fundraise/gifts/:id/receipt',
			action: ({ params }) => {
				const id = params.id ?? '';
				receiptPosts.push(id);
				return options.receiptAnswer?.(id) ?? { status: 'sent' as const };
			}
		}
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(<Stub initialEntries={[options.entry ?? '/fundraise/gifts']} />));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return { root, receiptPosts };
}

describe('My gifts', () => {
	it('shows the centred empty state with the signed-in email and Donate link when there are no gifts', () => {
		const { root } = mountGifts({ gifts: [], hasAnyGifts: false, filters: [] });
		expect(root.textContent).toContain('No gifts yet');
		expect(root.textContent).toContain('Signed in as jordan@example.org.');
		const donate = one<HTMLAnchorElement>(root, '.ds-page-state a');
		expect(donate.textContent).toBe('Donate');
		expect(donate.getAttribute('href')).toBe('/');
		expect(root.querySelector('table')).toBeNull();
		expect(root.querySelector('a[href^="/fundraise/gifts/export"]')).toBeNull();
	});

	it('exports all gifts when no filters are selected', () => {
		const { root } = mountGifts({}, { entry: '/fundraise/gifts' });
		const link = one<HTMLAnchorElement>(root, 'a[href="/fundraise/gifts/export"]');
		expect(link.textContent).toBe('Export all gifts as CSV');
	});

	it('renders rows with status badges, coins under Method, partial refund under Amount, and Export CSV', () => {
		const { root } = mountGifts({}, { entry: '/fundraise/gifts?status=completed' });
		const exportLink = one<HTMLAnchorElement>(root, 'a[href^="/fundraise/gifts/export"]');
		expect(exportLink.getAttribute('href')).toBe('/fundraise/gifts/export?status=completed');
		expect(exportLink.textContent).toContain('Export all matching gifts as CSV');

		const rows = [...root.querySelectorAll<HTMLTableRowElement>('tbody tr')];
		expect(rows).toHaveLength(4);
		expect(rows[0]?.querySelector('th a')?.getAttribute('href')).toBe('/programs/p1');
		expect(rows[0]?.cells[1]?.textContent).toBe('Completed');
		expect(rows[1]?.textContent).toContain('0.05 ETH');
		expect(rows[2]?.querySelector('th a')).toBeNull();
		expect(rows[2]?.textContent).toContain('$20.00 refunded');
		expect(rows[2]?.cells[1]?.textContent).toBe('Partly refunded');
		expect(rows[3]?.cells[1]?.textContent).toBe('Pending');
		expect(rows[3]?.querySelector('button')).toBeNull();
	});

	it('hides Export CSV and keeps the table header when a filter matches nothing', () => {
		const { root } = mountGifts({ gifts: [], hasAnyGifts: true, filtered: true });
		expect(root.querySelector('a[href^="/fundraise/gifts/export"]')).toBeNull();
		expect(root.textContent).toContain('No gifts match this filter');
		expect(root.querySelector('thead')).not.toBeNull();
	});

	it('emails a receipt on press with a descriptive aria-label and announces the sent line', async () => {
		const { root, receiptPosts } = mountGifts();
		const button = one<HTMLButtonElement>(
			root,
			'button[aria-label="Email receipt, Backpack meals, December 15, 2026"]'
		);
		await act(async () => button.click());
		expect(receiptPosts).toEqual(['g-1']);
		expect(root.textContent).toContain('Sent to jordan@example.org');
		expect(document.activeElement?.textContent).toBe('Sent to jordan@example.org');
	});

	it('shows a two-part alert over Email receipt when sending fails or hits the rate limit', async () => {
		const failed = mountGifts({}, { receiptAnswer: () => ({ status: 'failed' }) });
		await act(async () =>
			one<HTMLButtonElement>(
				failed.root,
				'button[aria-label="Email receipt, Backpack meals, December 15, 2026"]'
			).click()
		);
		expect(failed.root.querySelector('[role="alert"]')?.textContent).toContain('Couldn’t send it.');
		expect(failed.root.querySelector('[role="alert"]')?.textContent).toContain('Try again.');

		const limited = mountGifts({}, { receiptAnswer: () => ({ status: 'too_many' }) });
		await act(async () =>
			one<HTMLButtonElement>(
				limited.root,
				'button[aria-label="Email receipt, Backpack meals, December 15, 2026"]'
			).click()
		);
		expect(limited.root.querySelector('[role="alert"]')?.textContent).toContain('Too many tries.');
		expect(limited.root.querySelector('[role="alert"]')?.textContent).toContain(
			'Wait a few minutes, then try again.'
		);
	});

	it('appends another batch on Load more and surfaces a retryable alert when loading fails', async () => {
		const extraGift: ListedOwnGift = {
			id: 'g-5',
			receivedAt: '2026-10-01T12:00:00.000Z',
			receivedOn: '2026-10-01',
			status: 'completed',
			supports: { name: 'Autumn coat drive', href: '/autumn' },
			frequency: 'One-time',
			method: 'Card',
			coin: null,
			amount: '$50.00',
			refunded: null,
			canEmailReceipt: true
		};
		const fetchSpy = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(new Response(JSON.stringify({ kind: 'refused' }), { status: 500 }))
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ kind: 'rows', rows: [extraGift], next: null }), {
					status: 200,
					headers: { 'content-type': 'application/json' }
				})
			);
		onTestFinished(() => fetchSpy.mockRestore());

		const { root } = mountGifts({ next: 'cursor-1' });
		const loadMore = [...root.querySelectorAll<HTMLButtonElement>('tfoot button')].find(
			(b) => b.textContent === 'Load more'
		);
		expect(loadMore).toBeDefined();

		await act(async () => loadMore?.click());
		const alert = root.querySelector('tfoot [role="alert"]');
		expect(alert?.textContent).toContain('Couldn’t load more gifts.');
		expect(loadMore?.getAttribute('aria-describedby')).toBe(alert?.id);

		await act(async () => loadMore?.click());
		expect(root.querySelectorAll('tbody tr')).toHaveLength(5);
		expect(root.textContent).toContain('Autumn coat drive');
		expect(root.querySelector('tfoot button')).toBeNull();
	});
});
