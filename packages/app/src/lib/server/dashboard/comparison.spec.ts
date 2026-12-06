import { describe, expect, it } from 'vitest';
import type { SponsorBalance } from '../payments/sponsor';
import { judgeBalance, judgeMonthToDate, noGiftInSevenDays, sameDaysWindows } from './comparison';

const DAY = 86_400_000;

describe('sameDaysWindows', () => {
	it('compares Dec 1-5 against Nov 1-5, each through the end of its fifth day', () => {
		const { current, previous } = sameDaysWindows(new Date('2026-12-05T10:00:00Z'));
		expect(current.from?.toISOString()).toBe('2026-12-01T00:00:00.000Z');
		expect(current.before?.toISOString()).toBe('2026-12-06T00:00:00.000Z');
		expect(previous.from?.toISOString()).toBe('2026-11-01T00:00:00.000Z');
		expect(previous.before?.toISOString()).toBe('2026-11-06T00:00:00.000Z');
	});

	it('reads one day of each on the first day of a month', () => {
		const { current, previous } = sameDaysWindows(new Date('2026-12-01T00:00:00Z'));
		expect(current.before?.toISOString()).toBe('2026-12-02T00:00:00.000Z');
		expect(previous.before?.toISOString()).toBe('2026-11-02T00:00:00.000Z');
	});

	it('clamps to the last day of a shorter previous month', () => {
		const { current, previous } = sameDaysWindows(new Date('2026-12-31T23:59:59Z'));
		expect(current.before?.toISOString()).toBe('2027-01-01T00:00:00.000Z');
		expect(previous.from?.toISOString()).toBe('2026-11-01T00:00:00.000Z');
		expect(previous.before?.toISOString()).toBe('2026-12-01T00:00:00.000Z');
	});

	it('clamps March 30 against a 28-day February and crosses a year', () => {
		const march = sameDaysWindows(new Date('2026-03-30T00:00:00Z'));
		expect(march.previous.before?.toISOString()).toBe('2026-03-01T00:00:00.000Z');
		const january = sameDaysWindows(new Date('2027-01-03T00:00:00Z'));
		expect(january.previous.from?.toISOString()).toBe('2026-12-01T00:00:00.000Z');
		expect(january.previous.before?.toISOString()).toBe('2026-12-04T00:00:00.000Z');
	});
});

describe('judgeMonthToDate', () => {
	const of = (raisedMinor: number, gifts: number) => ({ raisedMinor, gifts });

	it('calls a base under $100 or under 5 gifts tiny, and $100 with 5 gifts not', () => {
		expect(judgeMonthToDate(of(0, 0), of(9_999, 9)).tinyBase).toBe(true);
		expect(judgeMonthToDate(of(0, 0), of(50_000, 4)).tinyBase).toBe(true);
		expect(judgeMonthToDate(of(0, 0), of(10_000, 5)).tinyBase).toBe(false);
	});

	it('flags raised under 60% of a base of at least $200', () => {
		expect(judgeMonthToDate(of(11_999, 3), of(20_000, 9)).problem).toBe(true);
		expect(judgeMonthToDate(of(12_000, 3), of(20_000, 9)).problem).toBe(false);
	});

	it('flags nothing against a base under $200', () => {
		expect(judgeMonthToDate(of(0, 0), of(19_999, 9)).problem).toBe(false);
	});

	it('flags a base of exactly $200 with nothing raised', () => {
		expect(judgeMonthToDate(of(0, 0), of(20_000, 9)).problem).toBe(true);
	});
});

describe('judgeBalance', () => {
	const NOW = new Date('2026-12-06T16:00:00Z');
	const balance = (over: Partial<SponsorBalance>): SponsorBalance => ({
		currency: 'USD',
		asOf: new Date('2026-12-06T15:00:00Z'),
		availableMinor: 1_000,
		pendingMinor: 0,
		savingsMinor: 0,
		investmentsMinor: 0,
		nextPayout: { date: '2026-12-09', amountMinor: 1_000 },
		payoutMinimumMinor: 5_000,
		manageUrl: 'https://better.giving/payouts',
		...over
	});

	it('is stale only past 24 hours', () => {
		expect(judgeBalance(balance({ asOf: new Date(NOW.getTime() - DAY) }), NOW).stale).toBe(false);
		expect(judgeBalance(balance({ asOf: new Date(NOW.getTime() - DAY - 1) }), NOW).stale).toBe(
			true
		);
	});

	it('has no next payout only at or above the minimum with none scheduled', () => {
		const none = { nextPayout: null };
		expect(judgeBalance(balance({ ...none, availableMinor: 4_999 }), NOW).noNextPayout).toBe(false);
		expect(judgeBalance(balance({ ...none, availableMinor: 5_000 }), NOW).noNextPayout).toBe(true);
		expect(judgeBalance(balance({ availableMinor: 9_000 }), NOW).noNextPayout).toBe(false);
	});
});

describe('noGiftInSevenDays', () => {
	const NOW = new Date('2026-12-06T12:00:00Z');
	const ago = (days: number) => NOW.getTime() - days * DAY;
	const EACH_WEEK = [ago(10), ago(17), ago(24), ago(31)];

	it('is true with nothing in 7 days after a gift in each of the four weeks before', () => {
		expect(noGiftInSevenDays(EACH_WEEK, NOW)).toBe(true);
	});

	it('is false with a gift in the last 7 days', () => {
		expect(noGiftInSevenDays([ago(1), ...EACH_WEEK], NOW)).toBe(false);
	});

	it('is false when one of the four weeks before held none', () => {
		expect(noGiftInSevenDays([ago(10), ago(17), ago(31)], NOW)).toBe(false);
	});

	it('puts a gift exactly 7 days back in the week before', () => {
		expect(noGiftInSevenDays([ago(7), ago(14), ago(21), ago(28)], NOW)).toBe(true);
	});

	it('is false for a site with no gifts', () => {
		expect(noGiftInSevenDays([], NOW)).toBe(false);
	});
});
