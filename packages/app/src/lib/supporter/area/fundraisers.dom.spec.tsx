import { describe, expect, it } from 'vitest';
import { ACCOUNT, mountScreen, ORG, one } from './area.testing';
import { type FundraiserSummary, YourFundraisers, type YourFundraisersProps } from './fundraisers';

// /fundraise/pages: a live, a hidden and an ended page, and none at all.

const page = (overrides: Partial<FundraiserSummary>): FundraiserSummary => ({
	id: 'p1',
	title: 'Keep the pantry trucks running this winter',
	status: 'live',
	hidden: false,
	address: '/f/keep-the-pantry-trucks-7k2p',
	opens: true,
	endedAt: null,
	editHref: '/fundraise/pages/p1',
	raisedMinor: 324_000,
	goalMinor: 500_000,
	gifts: 41,
	currency: 'USD',
	...overrides
});

const LIVE = page({});
const HIDDEN = page({
	id: 'p2',
	title: 'Birthday pantry drive',
	hidden: true,
	opens: false,
	address: '/f/birthday-pantry-drive-3m9c',
	editHref: '/fundraise/pages/p2',
	raisedMinor: 31_000,
	goalMinor: 100_000,
	gifts: 9
});
const ENDED = page({
	id: 'p3',
	title: 'Holiday meals for 40 families',
	status: 'ended',
	endedAt: '2026-01-06T15:00:00.000Z',
	address: '/f/holiday-meals-for-40-families-q8d1',
	editHref: null,
	raisedMinor: 115_000,
	goalMinor: 100_000,
	gifts: 23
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

const cards = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('.sa-cards > li')];

/** the facts under a card's bar, each in its own place. */
const meta = (card: HTMLElement) =>
	[...card.querySelectorAll('.sa-card-meta > p')].map((p) => p.textContent);

/** what a card offers under its facts, in order. */
const presses = (card: HTMLElement) =>
	[...card.querySelectorAll('a.ds-btn')].map((a) => a.textContent);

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

	it('draws one plane per page, in the order given, the title opening its edit screen', () => {
		const { root } = list();
		const drawn = cards(root);
		expect(drawn.map((card) => one(card, 'h2').textContent)).toEqual([
			'Keep the pantry trucks running this winter',
			'Birthday pantry drive',
			'Holiday meals for 40 families'
		]);
		expect(one(drawn[0] as HTMLElement, 'h2 a').getAttribute('href')).toBe('/fundraise/pages/p1');
		expect(one(drawn[0] as HTMLElement, '.sa-address').textContent).toBe(
			'/f/keep-the-pantry-trucks-7k2p'
		);
	});

	it('marks a live page live, with its total and View page', () => {
		const card = cards(list().root)[0] as HTMLElement;
		expect(one(card, '.ds-badge').textContent).toBe('Live');
		expect(one(card, '.sa-stat').textContent).toBe('$3,240 raised of $5,000 goal');
		expect(meta(card)).toEqual(['41 gifts']);
		const bar = one(card, '[role="progressbar"]');
		expect(bar.getAttribute('aria-valuenow')).toBe('64');
		expect(bar.getAttribute('aria-valuetext')).toBe('64% of goal');
		expect(presses(card)).toEqual(['Edit page', 'View page']);
		expect(one(card, 'a[aria-label^="View page"]').getAttribute('href')).toBe(
			'/f/keep-the-pantry-trucks-7k2p'
		);
	});

	it('says who hid a page and that it takes no gifts, and offers no View page', () => {
		const card = cards(list().root)[1] as HTMLElement;
		expect(one(card, '.ds-badge').textContent).toBe('Hidden');
		expect(card.textContent).toContain(
			'Harbor Light has hidden this page. Visitors can’t see it or give.'
		);
		expect(presses(card)).toEqual(['Edit page']);
	});

	it('says visitors can’t see an ended page that doesn’t open, and offers nothing to press', () => {
		const card = cards(list({ pages: [{ ...ENDED, opens: false }] }).root)[0] as HTMLElement;
		expect(card.textContent).toContain('Visitors can’t see this page.');
		expect(presses(card)).toEqual([]);
	});

	it('says a live page visitors can’t open is one, and offers no View page', () => {
		const card = cards(list({ pages: [page({ opens: false })] }).root)[0] as HTMLElement;
		expect(one(card, '.ds-badge').textContent).toBe('Live');
		expect(card.textContent).toContain('Visitors can’t open this page right now.');
		expect(presses(card)).toEqual(['Edit page']);
	});

	it('leaves an ended page only View page, says when it ended, and lets the bar pass the goal', () => {
		const card = cards(list().root)[2] as HTMLElement;
		expect(one(card, '.ds-badge').textContent).toBe('Ended');
		expect(one(card, '.sa-stat').textContent).toBe('$1,150 raised of $1,000 goal');
		expect(meta(card)).toEqual(['23 gifts', 'Ended Jan 6, 2026']);
		expect(presses(card)).toEqual(['View page']);
		expect(card.querySelector('h2 a')).toBeNull();
		const track = one(card, '.ds-progress-track');
		expect(track.dataset.state).toBe('met');
		expect(track.getAttribute('aria-valuenow')).toBe('100');
		expect(one(card, '.ds-progress-label').textContent).toBe('115%');
	});

	it.each([
		[0, 'No gifts yet'],
		[1, '1 gift']
	])('counts %i on a live page as "%s"', (gifts, said) => {
		const { root } = list({ pages: [page({ gifts })] });
		expect(meta(cards(root)[0] as HTMLElement)).toEqual([said]);
	});

	it('says "No gifts", without "yet", on an ended page that had none', () => {
		const { root } = list({ pages: [{ ...ENDED, raisedMinor: 0, gifts: 0 }] });
		expect(meta(cards(root)[0] as HTMLElement)).toEqual(['No gifts', 'Ended Jan 6, 2026']);
	});

	it('offers Start another while the organisation takes new pages', () => {
		expect(one(list().root, '.sa-head a').textContent).toBe('Start another');
		expect(list({ startHref: null }).root.querySelector('.sa-head a')).toBeNull();
	});
});

describe('no fundraisers yet', () => {
	it('says so, with the way to start one', () => {
		const { root } = list({ pages: [] });
		expect(root.querySelector('.sa-cards')).toBeNull();
		expect(one(root, '.ds-state-card-title').textContent).toBe('You haven’t started a campaign');
		expect(one(root, '.ds-state-card a').getAttribute('href')).toBe('/fundraise');
		expect(root.querySelector('.sa-head a')).toBeNull();
	});

	it('invites no one to start while the organisation takes no new pages', () => {
		const { root } = list({ pages: [], startHref: null });
		expect(one(root, '.ds-state-card').textContent).toBe('You haven’t started a campaign');
	});
});
