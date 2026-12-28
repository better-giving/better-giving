import { describe, expect, it } from 'vitest';
import { ACCOUNT, mountScreen, ORG, one } from './area.testing';
import { type FundraiserSummary, YourFundraisers, type YourFundraisersProps } from './fundraisers';

// /fundraise/pages: a draft, a live, a hidden and an ended page, and none at all.

const page = (overrides: Partial<FundraiserSummary>): FundraiserSummary => ({
	id: 'p1',
	title: 'Keep the pantry trucks running this winter',
	photoId: null,
	status: 'live',
	hidden: false,
	address: '/f/keep-the-pantry-trucks-7k2p',
	opens: true,
	endedAt: null,
	editHref: '/fundraise/pages/p1',
	raisedMinor: 324_000,
	goalMinor: 500_000,
	currency: 'USD',
	...overrides
});

const LIVE = page({});
const DRAFT = page({
	id: 'p4',
	title: 'Read-a-thon for second graders',
	status: 'pending',
	opens: false,
	address: '/f/read-a-thon-1k9d',
	editHref: '/fundraise/pages/p4',
	raisedMinor: 0
});
const HIDDEN = page({
	id: 'p2',
	title: 'Birthday pantry drive',
	hidden: true,
	opens: false,
	address: '/f/birthday-pantry-drive-3m9c',
	editHref: '/fundraise/pages/p2',
	raisedMinor: 31_000,
	goalMinor: 100_000
});
const ENDED = page({
	id: 'p3',
	title: 'Holiday meals for 40 families',
	status: 'ended',
	endedAt: '2026-01-06T15:00:00.000Z',
	address: '/f/holiday-meals-for-40-families-q8d1',
	editHref: null,
	raisedMinor: 115_000,
	goalMinor: 100_000
});

const list = (props: Partial<YourFundraisersProps> = {}) =>
	mountScreen(() => (
		<YourFundraisers
			org={ORG}
			account={ACCOUNT}
			pages={[LIVE, HIDDEN, ENDED]}
			startHref="/fundraise"
			{...props}
		/>
	));

const rows = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('tbody > tr')];

/** the one row of a list of `page` alone. */
const rowOf = (page: FundraiserSummary) => rows(list({ pages: [page] }).root)[0] as HTMLElement;

/** the row's cell under a column's header. */
function cell(row: HTMLElement, column: string): HTMLElement {
	const headers = [...one(row.closest('table') as HTMLElement, 'thead tr').children];
	const at = headers.findIndex((header) => header.textContent === column);
	if (at === -1) throw new Error(`no column reads ${column}`);
	return row.children[at] as HTMLElement;
}

/** what a row offers, in order, each with where it goes. */
const offers = (row: HTMLElement) =>
	[...cell(row, 'Actions').querySelectorAll('a')].map((a) => [
		a.textContent,
		a.getAttribute('href')
	]);

describe('your fundraisers', () => {
	it('carries the signed-in address and Sign out in the site nav, at the bar’s end and in its menu', () => {
		const { root } = list();
		const nav = one(root, '.ds-site-nav');
		expect(one(nav, '.ds-site-nav-brand').textContent).toContain('Harbor Light');
		expect(nav.querySelectorAll('.ds-site-nav-actions > form')).toHaveLength(1);
		expect(nav.querySelectorAll('.ds-site-nav-menu-actions > form')).toHaveLength(1);
		const out = one<HTMLFormElement>(nav, '.ds-site-nav-actions > form');
		expect(one(out, '.sa-account-email').textContent).toBe('maya@example.org');
		expect(out.getAttribute('action')).toBe('/fundraise/sign-out');
		expect(one(out, 'input[name="intent"]').getAttribute('value')).toBe('sign-out');
		expect(one(out, 'button').textContent).toBe('Sign out');
	});

	it('puts what waits on the supporter first, then what is live, then what ended', () => {
		const { root } = list({ pages: [ENDED, LIVE, HIDDEN, DRAFT] });
		expect(rows(root).map((row) => cell(row, 'Status').textContent)).toEqual([
			'Hidden',
			'Draft',
			'Live',
			'Ended'
		]);
	});

	it('offers View and Edit on a live page, its name opening the edit screen', () => {
		const row = rowOf(LIVE);
		expect(cell(row, 'Raised').textContent).toContain('$3,240 of $5,000');
		expect(offers(row)).toEqual([
			['View', '/f/keep-the-pantry-trucks-7k2p'],
			['Edit', '/fundraise/pages/p1']
		]);
		expect(one(row, 'th a').getAttribute('href')).toBe('/fundraise/pages/p1');
	});

	it('offers only Edit on a draft and on a hidden page, and no total on a draft', () => {
		expect(offers(rowOf(DRAFT))).toEqual([['Edit', '/fundraise/pages/p4']]);
		expect(cell(rowOf(DRAFT), 'Raised').textContent).toBe('');
		expect(offers(rowOf(HIDDEN))).toEqual([['Edit', '/fundraise/pages/p2']]);
	});

	it('leaves an ended page only View, its name opening the page, and says when it ended', () => {
		const row = rowOf(ENDED);
		expect(cell(row, 'End date').textContent).toContain('Jan 6, 2026');
		expect(offers(row)).toEqual([['View', ENDED.address]]);
		expect(one(row, 'th a').getAttribute('href')).toBe(ENDED.address);
	});

	it('keeps every fact under its own column beside a page that has ended', () => {
		const [live] = rows(list({ pages: [LIVE, ENDED] }).root) as [HTMLElement];
		expect(cell(live, 'End date').textContent).toBe('');
		expect(cell(live, 'Raised').textContent).toContain('$3,240 of $5,000');
	});

	it('draws the page’s photo beside its name', () => {
		const row = rowOf(page({ photoId: 'img-1' }));
		expect(one(row, 'th img').getAttribute('src')).toBe('/image/img-1');
	});

	it.each([
		['live', LIVE, 'Visitors can’t open it right now', [['Edit', '/fundraise/pages/p1']]],
		['ended', ENDED, 'Visitors can’t see it', []]
	])(
		'says visitors can’t open a page that is %s, and offers no View',
		(_state, shown, said, left) => {
			const row = rowOf({ ...shown, opens: false });
			expect(cell(row, 'Status').textContent).toContain(said);
			expect(offers(row)).toEqual(left);
			expect(row.querySelector('th a')?.getAttribute('href')).toBe(left[0]?.[1]);
		}
	);

	it('draws no End date column while no page has one', () => {
		expect(one(list({ pages: [LIVE, DRAFT] }).root, 'thead').textContent).not.toContain('End date');
	});

	it('names each row’s presses by its campaign', () => {
		const row = rowOf(LIVE);
		const named = [...cell(row, 'Actions').querySelectorAll('a')];
		expect(named.map((press) => press.getAttribute('aria-label'))).toEqual([
			`View ${LIVE.title}`,
			`Edit ${LIVE.title}`
		]);
	});

	it('offers Start a campaign while the organisation takes new pages', () => {
		expect(one(list().root, '.sa-head a').textContent).toBe('Start a campaign');
		expect(list({ startHref: null }).root.querySelector('.sa-head a')).toBeNull();
	});
});

describe('no fundraisers yet', () => {
	it('says so, with the way to start one', () => {
		const { root } = list({ pages: [] });
		expect(root.querySelector('table')).toBeNull();
		expect(one(root, '.ds-state-card-title').textContent).toBe('No campaigns yet');
		expect(one(root, '.ds-state-card a').getAttribute('href')).toBe('/fundraise');
		expect(root.querySelector('.sa-head a')).toBeNull();
	});

	it('invites no one to start while the organisation takes no new pages', () => {
		const { root } = list({ pages: [], startHref: null });
		expect(one(root, '.ds-state-card').textContent).toBe('No campaigns yet');
	});
});
