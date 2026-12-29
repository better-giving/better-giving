import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { expect, it, onTestFinished } from 'vitest';
import { browserIn } from '$lib/admin/viewer-time.testing';
import Donor, { handle } from './_app.admin.donors.$id';

// what a donor's page draws from its loader's data: which plans stand on it and which wait behind a
// press, which facts it leaves out, how a month of its chart splits, and how a refunded gift reads.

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

type Loaded = Parameters<typeof Donor>[0]['loaderData'];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function plan(id: string, over: Partial<Loaded['plans'][number]> = {}): Loaded['plans'][number] {
	return { id, amount: '$25', interval: 'monthly', active: true, failed: false, ...over };
}

function gift(over: Partial<Loaded['gifts'][number]> = {}): Loaded['gifts'][number] {
	return {
		id: 'gift-1',
		receivedAt: '2026-10-21T16:23:00.000Z',
		amount: '$100.00',
		fees: '$3.20',
		net: '$96.80',
		refunded: false,
		paymentNumber: null,
		...over
	} as Loaded['gifts'][number];
}

function screen(over: Partial<Loaded> = {}): HTMLElement {
	const loaded: Loaded = {
		donorName: 'Ada Okafor',
		email: 'ada@example.org',
		facts: {
			kind: 'Person',
			phone: null,
			address: null,
			mayContact: null
		},
		lifetime: { gifts: 0, total: '$0', since: null },
		plans: [],
		months: MONTHS.map((month) => ({
			month,
			amount: 0,
			figures: { rows: [{ label: month, figure: '—' }] },
			unfinished: false
		})),
		pending: null,
		gifts: [],
		...over
	};
	const Stub = createRoutesStub([
		{
			path: '/admin/donors/:id',
			handle,
			loader: () => loaded,
			Component: () =>
				createElement(Donor as never, { loaderData: loaded, params: {}, matches: [] })
		}
	]);
	return mount(
		createElement(Stub, {
			initialEntries: ['/admin/donors/1'],
			hydrationData: { loaderData: { '0': loaded } }
		})
	);
}

const chips = (root: HTMLElement) =>
	[...root.querySelectorAll('.adm-donor__plans > li')].map((li) => li.textContent?.trim());

const press = (root: HTMLElement, words: string) => {
	const button = [...root.querySelectorAll('button')].find((each) => each.textContent === words);
	if (button === undefined) throw new Error(`no button reads ${words}`);
	act(() => button.click());
};

const headings = (root: HTMLElement) =>
	[...root.querySelectorAll('h2')].map((each) => each.textContent);

it('draws only the facts the contact has, under the donations table', () => {
	const terms = (root: HTMLElement) =>
		[...root.querySelectorAll('table ~ dl dt, :has(> table) ~ dl dt')].map(
			(each) => each.textContent
		);

	expect(terms(screen())).toEqual(['Kind']);
	expect(
		terms(
			screen({
				facts: {
					kind: 'Person',
					phone: '+1 555 0100',
					address: '123 Oak St, Austin, TX 78701, United States',
					mayContact: 'No'
				}
			})
		)
	).toEqual(['Kind', 'Phone', 'Address', 'May contact']);
});

it('says since when a donor has given, and nothing for one who never gave or signed up', () => {
	const words = (root: HTMLElement) =>
		root.querySelector('[aria-labelledby="donor-lifetime"]')?.textContent;

	expect(words(screen({ lifetime: { gifts: 1, total: '$25', since: 'Oct' } }))).toBe(
		'Lifetime1 donation$25 totalsince Oct'
	);
	expect(words(screen())).toBe('Lifetime0 donations$0 total');
});

it('says nothing of subscriptions for a donor who never had one, and says the table is empty', () => {
	const root = screen();
	expect(headings(root)).toEqual(['Lifetime', 'Donations']);
	expect(root.querySelector('tbody')?.textContent).toBe('No donations yet');
});

it('keeps stopped plans behind a press while another is active', () => {
	const root = screen({
		plans: [
			plan('old', { active: false, amount: '$10' }),
			plan('now', { amount: '$120', interval: 'yearly' })
		]
	});
	expect(headings(root)).toContain('Subscriptions');
	expect(chips(root)).toEqual(['$120 per year', '+ 1 inactive']);
	expect(root.querySelector('.adm-donor__interval')?.textContent).toBe('per year');
	expect(root.querySelector('.adm-donor__plans a')?.getAttribute('href')).toBe(
		'/admin/recurring/now'
	);

	press(root, '+ 1 inactive');
	expect(chips(root)).toEqual(['$120 per year', '$10 per month inactive', 'hide 1 inactive']);

	press(root, 'hide 1 inactive');
	expect(chips(root)).toEqual(['$120 per year', '+ 1 inactive']);
});

it('names a failed payment outright beside an active plan', () => {
	const root = screen({
		plans: [
			plan('old', { active: false }),
			plan('failed', { active: false, failed: true, amount: '$10' }),
			plan('now', { amount: '$120', interval: 'yearly' })
		]
	});
	expect(chips(root)).toEqual(['$120 per year', '$10 per month Payment failed', '+ 1 inactive']);
});

it('counts only the stopped plans as inactive where none is active', () => {
	const failed = plan('failed', { active: false, failed: true });
	const root = screen({ plans: [plan('old', { active: false }), failed] });
	expect(headings(root)).toContain('Subscriptions (1 inactive)');
	expect(chips(root)).toEqual(['$25 per month Payment failed', '$25 per month inactive']);

	expect(headings(screen({ plans: [failed] }))).toContain('Subscriptions');
});

it('shows stopped plans outright, and no chart, when none is active', () => {
	const root = screen({ plans: [plan('a', { active: false }), plan('b', { active: false })] });
	expect(headings(root)).toContain('Subscriptions (2 inactive)');
	expect(chips(root)).toEqual(['$25 per month inactive', '$25 per month inactive']);
	expect(root.querySelector('.ds-month-bars')).toBeNull();
});

it('splits a month of the chart by what became of it, a row each in its tip', () => {
	const figures = {
		period: 'Oct',
		rows: [
			{ label: 'billed', figure: '$25.00' },
			{ label: 'pending', figure: '$1,150.00' }
		]
	};
	const root = screen({
		plans: [plan('a')],
		months: [{ month: 'Oct', amount: 117_500, figures, unfinished: true }]
	});

	const bar = root.querySelector('.ds-month-bars-hit');
	expect(bar?.getAttribute('aria-label')).toBe('Oct. billed: $25.00. pending: $1,150.00');
	const cells = [...root.querySelectorAll('.ds-month-bars .adm-tipfigures > *')];
	expect(cells.map((cell) => cell.firstChild?.textContent)).toEqual([
		'Oct',
		'billed',
		'$25.00',
		'pending',
		'$1,150.00'
	]);
});

it('states what is pending under the chart, and leaves it out when nothing is', () => {
	const words = (root: HTMLElement) =>
		root.querySelector('.adm-donor__stats--end')?.textContent ?? null;

	expect(words(screen({ plans: [plan('a')], pending: { month: '$0', year: '$50' } }))).toBe(
		'$0 pending this month$50 pending this year'
	);
	expect(words(screen({ plans: [plan('a')] }))).toBeNull();
});

it('strikes a refunded gift through and says so to a reader', () => {
	const root = screen({ gifts: [gift({ refunded: true, fees: null, net: null })] });
	const [amount, fees, net] = root.querySelectorAll('tbody td');
	expect(amount?.textContent).toBe('Refunded $100.00');
	expect(amount?.querySelector('s')?.textContent).toBe('$100.00');
	expect([fees?.textContent, net?.textContent]).toEqual(['—', '—']);

	const standing = screen({ gifts: [gift()] });
	expect(standing.querySelector('tbody s')).toBeNull();
	expect([...standing.querySelectorAll('tbody td')].map((cell) => cell.textContent)).toEqual([
		'$100.00',
		'$3.20',
		'$96.80'
	]);
});

it('opens a gift from its date, in the viewer’s zone, and numbers a plan’s payment', () => {
	browserIn('Asia/Manila');
	const root = screen({
		gifts: [
			gift({ paymentNumber: 3 }),
			gift({ id: 'gift-2', receivedAt: undefined, receivedOn: 'Oct 2, 2026' } as never)
		]
	});
	const [first, second] = root.querySelectorAll('tbody th');
	expect(first?.querySelector('a')?.textContent).toBe('Oct 22, 2026');
	expect(first?.querySelector('a')?.getAttribute('href')).toBe('/admin/donations/gift-1');
	expect(first?.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(
		'Recurring payment'
	);
	expect(first?.querySelector('.adm-donor__repeat')?.textContent?.trim()).toBe('3');
	expect(second?.textContent).toBe('Oct 2, 2026');
});
