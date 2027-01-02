import { describe, expect, it } from 'vitest';
import { mountScreen, one } from '../area/area.testing';
import { type CampaignSummary, MyCampaigns, type MyCampaignsProps } from './campaigns';

// /fundraise/pages: a draft, a live, a hidden and an ended page, and none at all.

const page = (overrides: Partial<CampaignSummary>): CampaignSummary => ({
	id: 'p1',
	title: 'Keep the pantry trucks running this winter',
	reviewStatus: null,
	status: 'live',
	hidden: false,
	address: '/f/keep-the-pantry-trucks-7k2p',
	opens: true,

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

	address: '/f/holiday-meals-for-40-families-q8d1',
	editHref: null,
	raisedMinor: 115_000,
	goalMinor: 100_000
});

const list = (props: Partial<MyCampaignsProps> = {}) =>
	mountScreen(() => (
		<MyCampaigns
			held={null}
			pages={[LIVE, HIDDEN, ENDED]}
			startHref="/fundraise/pages/new"
			{...props}
		/>
	));

const rows = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('tbody > tr')];

/** the one row of a list of `page` alone. */
const rowOf = (page: CampaignSummary) => rows(list({ pages: [page] }).root)[0] as HTMLElement;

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

describe('My campaigns', () => {
	it('puts what waits on the supporter first, then what is live, then what ended', () => {
		const { root } = list({ pages: [ENDED, LIVE, HIDDEN, DRAFT] });
		expect(rows(root).map((row) => cell(row, 'Status').textContent)).toEqual([
			'Hidden',
			'Draft',
			'Live',
			'Ended'
		]);
	});

	it('keeps a submitted page private and a declined campaign editable', () => {
		const waiting = rowOf({ ...DRAFT, reviewStatus: 'waiting' });
		expect(cell(waiting, 'Status').textContent).toBe('Waiting');
		expect(offers(waiting)).toEqual([['View', DRAFT.editHref]]);
		const declined = rowOf({ ...DRAFT, reviewStatus: 'declined' });
		expect(cell(declined, 'Status').textContent).toBe('Declined');
		expect(offers(declined)).toEqual([['Edit', DRAFT.editHref]]);
	});
	it('shows the live campaign with its raised amount and Edit action', () => {
		const live = rowOf(LIVE);
		expect(cell(live, 'Raised').textContent).toContain('$3,240 of $5,000');
		expect(cell(live, 'Status').textContent).toBe('Live');
		expect(offers(live)).toEqual([['Edit', LIVE.editHref]]);
	});
	it('offers only Edit on a draft and on a hidden page, and no total on a draft', () => {
		expect(offers(rowOf(DRAFT))).toEqual([['Edit', '/fundraise/pages/p4']]);
		expect(cell(rowOf(DRAFT), 'Raised').textContent).toBe('');
		expect(offers(rowOf(HIDDEN))).toEqual([['Edit', '/fundraise/pages/p2']]);
		const hiddenWaiting = rowOf({ ...DRAFT, hidden: true, reviewStatus: 'waiting' });
		expect(cell(hiddenWaiting, 'Status').textContent).toBe('Hidden');
		expect(cell(hiddenWaiting, 'Raised').textContent).toBe('');
		expect(offers(hiddenWaiting)).toEqual([['View', '/fundraise/pages/p4']]);
	});

	it('opens the public address for ended campaigns', () => {
		expect(offers(rowOf(ENDED))).toEqual([['View', ENDED.address]]);
	});
	it('shows only the raised amount for a live page with no goal', () => {
		const row = rowOf(page({ id: 'p6', goalMinor: null }));
		expect(cell(row, 'Raised').textContent).toBe('$3,240');
	});

	it.each([
		['live', LIVE, 'Visitors can’t open it right now', [['Edit', '/fundraise/pages/p1']]],
		['ended', ENDED, 'Visitors can’t open it right now', []]
	])(
		'says visitors can’t open a page that is %s, and offers no View',
		(_state, shown, said, left) => {
			const row = rowOf({ ...shown, opens: false });
			expect(cell(row, 'Status').textContent).toContain(said);
			expect(cell(row, 'Status').textContent).not.toContain('Live');
			expect(offers(row)).toEqual(left);
		}
	);

	it('names each row’s presses by its campaign', () => {
		const row = rowOf(LIVE);
		const named = [...cell(row, 'Actions').querySelectorAll('a')];
		expect(named.map((press) => press.getAttribute('aria-label'))).toEqual([`Edit ${LIVE.title}`]);
	});

	it('offers Create campaign while the organisation takes new pages', () => {
		const create = one(list().root, '.ds-page-actions a');
		expect(create.textContent).toBe('Create campaign');
		expect(create.getAttribute('href')).toBe('/fundraise/pages/new');
	});
});

describe('no campaigns yet', () => {
	it('says so, with the one way to start one', () => {
		const { root } = list({ pages: [] });
		expect(root.querySelector('table')).toBeNull();
		expect(one(root, 'h2').textContent).toBe('No campaigns yet');
		const ways = [...root.querySelectorAll('a')];
		expect(ways.map((way) => way.getAttribute('href'))).toEqual(['/fundraise/pages/new']);
	});

	it('invites no one to start while the organisation takes no new pages', () => {
		const { root } = list({ pages: [], startHref: null, held: 'One request at a time.' });
		const create = one(root, 'button[aria-disabled="true"]');
		expect(create.textContent).toBe('Create campaign');
		expect(
			document.getElementById(create.getAttribute('aria-describedby') ?? '')?.textContent
		).toBe('One request at a time.');
	});
});
