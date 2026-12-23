import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ScreenHeading } from '$lib/admin/crumbs';
import { handle as donorHandle } from './_app.admin.donors.$id';
import Subscribers from './_app.admin.donors.subscribers._index';

// the subscribers screen drawn from what its loader hands over.
// ./_app.admin.donors.subscribers._index.db.spec.ts reads the json itself. it is not the browser spec
// AGENTS.md bans over a dashboard screen: nothing here reads a computed style.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** `appendChild`, not `append`: see ./_app.admin.donors._index.dom.spec.tsx. */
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

type Loaded = Parameters<typeof Subscribers>[0]['loaderData'];
type Row = Loaded['subscribers'][number];

function subscriber(over: Partial<Row> = {}): Row {
	return {
		id: '019fb300-0000-7000-8000-000000000001',
		displayName: 'Ada Okafor',
		email: 'ada@example.org',
		active: true,
		failed: false,
		billedMonth: '$50',
		pendingMonth: '$25',
		pendingYear: '$75',
		...over
	};
}

function screen(subscribers: Row[], over: Partial<Loaded> = {}): HTMLElement {
	const loaded = {
		counts: { all: 1240, subscribers: 38 },
		mrr: { now: '$900', points: Array(12).fill(90_000), net: '$0', fresh: null, cancelled: null },
		subscribers,
		totals: { billedMonth: '$500', pendingMonth: '$400', pendingYear: '$2,100' },
		next: null,
		under: 'sort=billedMonth&dir=desc',
		sort: 'billedMonth',
		dir: 'desc',
		sorts: { name: '?a', billedMonth: '?b', pendingMonth: '?c', pendingYear: '?d' },
		...over
	} as unknown as Loaded;
	const Stub = createRoutesStub([
		{
			path: '/admin/donors/subscribers',
			Component: () =>
				createElement(Subscribers as never, { loaderData: loaded, params: {}, matches: [] })
		},
		{
			path: '/admin/donors/:id',
			handle: donorHandle,
			Component: () => createElement(ScreenHeading, { title: 'Ada Okafor' })
		}
	]);
	return mount(createElement(Stub, { initialEntries: ['/admin/donors/subscribers'] }));
}

/** the cards, each as its lines of text. */
const cards = (root: HTMLElement) =>
	[...root.querySelectorAll('.ds-card [role="group"]')].map((group) =>
		[...group.children].map((line) => line.textContent)
	);

const cellsOf = (row: Element | null | undefined) =>
	[...(row?.children ?? [])].map((cell) => cell.textContent);

it('says what the month’s new and cancelled plans came to, in the ink of a rise and a fall', () => {
	const moved = {
		now: '$900',
		points: Array(12).fill(90_000),
		net: '−$20',
		fresh: { count: 3, amount: '$75' },
		cancelled: { count: 1, amount: '$95' }
	};
	const root = screen([], { mrr: moved });
	expect(cards(root)).toEqual([
		['MRR', '$900', '3 new, 1 cancelled this month'],
		['Net new MRR', '−$20', '$75 new, $95 cancelled']
	]);
	expect(
		[...root.querySelectorAll('.ds-card [role="img"]')].map((chart) =>
			chart.getAttribute('aria-label')
		)
	).toEqual(['MRR over the last 12 months']);
	expect(
		[...root.querySelectorAll<HTMLElement>('.ds-card [data-tone]')].map((part) => [
			part.dataset.tone,
			part.textContent
		])
	).toEqual([
		['up', '$75 new'],
		['down', '$95 cancelled']
	]);
});

it('names only the side that moved, and neither in a month where nothing did', () => {
	const mrr = { now: '$900', points: Array(12).fill(1), net: '−$95', fresh: null };
	expect(cards(screen([], { mrr: { ...mrr, cancelled: { count: 1, amount: '$95' } } }))).toEqual([
		['MRR', '$900', '1 cancelled this month'],
		['Net new MRR', '−$95', '$95 cancelled']
	]);
	expect(cards(screen([]))).toEqual([
		['MRR', '$900'],
		['Net new MRR', '$0']
	]);
});

it('says which donors have a payment that failed', () => {
	const names = [
		...screen([
			subscriber({ failed: true }),
			subscriber({ id: '019fb300-0000-7000-8000-000000000002' })
		]).querySelectorAll('tbody tr')
	].map((row) => cellsOf(row)[0]);
	expect(names).toEqual(['Ada Okaforada@example.orgPayment failed', 'Ada Okaforada@example.org']);
});

it('opens the donor from every cell, with one stop for the keyboard', () => {
	const links = [...screen([subscriber()]).querySelectorAll<HTMLElement>('tbody a')];
	expect(links.map((link) => link.getAttribute('href'))).toEqual(
		Array(4).fill('/admin/donors/019fb300-0000-7000-8000-000000000001')
	);
	expect(links.filter((link) => link.tabIndex === 0)).toEqual([links[0]]);
});

it('names Subscribers in the trail of a donor opened from here', async () => {
	const root = screen([subscriber()]);
	await act(async () => root.querySelector<HTMLElement>('tbody a')?.click());

	const trail = root.querySelector('nav[aria-label="Breadcrumb"]');
	expect(
		[...(trail?.querySelectorAll('a') ?? [])].map((crumb) => [
			crumb.textContent,
			crumb.getAttribute('href')
		])
	).toEqual([
		['Donors', '/admin/donors'],
		['Subscribers', '/admin/donors/subscribers']
	]);
});

it('breaks a long email after its @ and its dots, never inside a word', () => {
	const root = screen([subscriber({ email: 'ada.okafor@riverside.example.org' })]);
	const note = root.querySelector('tbody .adm-donor__note');

	expect(note?.innerHTML).toBe('ada.<wbr>okafor@<wbr>riverside.<wbr>example.<wbr>org');
});

it('draws a dash for nothing, and sets a donor back whose plans have all stopped', () => {
	const root = screen([
		subscriber({ pendingMonth: null }),
		subscriber({
			id: '019fb300-0000-7000-8000-000000000002',
			active: false,
			pendingMonth: null,
			pendingYear: null
		})
	]);
	const [standing, stopped] = root.querySelectorAll('tbody tr');
	expect(cellsOf(standing).slice(1)).toEqual(['$50', '—', '$75']);
	const muted = (row: Element | undefined) =>
		[...(row?.querySelectorAll('a') ?? [])].map((link) => link.dataset.muted === 'true');
	expect(muted(standing)).toEqual([false, false, true, false]);
	expect(muted(stopped)).toEqual([true, true, true, true]);
});

it('foots the columns with a total over every subscriber', () => {
	expect(cellsOf(screen([subscriber()]).querySelector('tfoot tr'))).toEqual([
		'Total',
		'$500',
		'$400',
		'$2,100'
	]);
});

it('says there are no subscribers in one row, with no total under it', () => {
	const root = screen([]);
	expect([...root.querySelectorAll('tbody tr')].map((row) => row.textContent)).toEqual([
		'No subscribers yet'
	]);
	expect(root.querySelector('tfoot')).toBeNull();
});

it('sorts from all four heads and explains the two pending ones', () => {
	const root = screen([subscriber()]);
	expect(
		[...root.querySelectorAll('thead a.ds-sort')].map((link) => [
			link.textContent,
			link.getAttribute('href'),
			link.closest('th')?.getAttribute('aria-sort')
		])
	).toEqual([
		['Name', '?a', null],
		['Billed this month', '?b', 'descending'],
		['Pending this month', '?c', null],
		['Pending this year', '?d', null]
	]);
	expect(
		[...root.querySelectorAll('thead button')].map((button) => button.getAttribute('aria-label'))
	).toEqual([
		'Scheduled charges this month from active subscriptions, not yet collected.',
		'Scheduled charges through year-end from active subscriptions, not yet collected.'
	]);
});

it('brings the next subscribers in the order the list stands in, over the same total', async () => {
	const fetch = vi.fn(async () =>
		Response.json({
			kind: 'rows',
			rows: [subscriber({ id: '019fb300-0000-7000-8000-000000000002', displayName: 'Ben Cruz' })],
			next: null
		})
	);
	vi.stubGlobal('fetch', fetch);
	const root = screen([subscriber()], { next: 'past-ada' });

	const press = root.querySelector<HTMLButtonElement>('tfoot button');
	expect(press?.textContent).toBe('View More');
	await act(async () => press?.click());

	expect(fetch).toHaveBeenCalledExactlyOnceWith(
		'/admin/donors/subscribers/more?sort=billedMonth&dir=desc&after=past-ada',
		{ headers: { accept: 'application/json' } }
	);
	expect(root.querySelectorAll('tbody tr')).toHaveLength(2);
	expect([...root.querySelectorAll('tfoot tr')].map(cellsOf)).toEqual([
		['Total', '$500', '$400', '$2,100']
	]);
});
