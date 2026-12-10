import { describe, expect, it } from 'vitest';
import { sponsorStanding } from './readiness';

// what a stored readiness reads back as: the fee rules a donor is quoted by, the cadences a form
// offers and the coins it draws, judged one by one so a field the form could not use is dropped
// rather than served.

const SPONSOR = JSON.stringify({
	legal_name: 'Sponsor Inc',
	ein: '12-3456789',
	deductibility_statement: 'Gifts are deductible.'
});

const feeRules = (rules: unknown) =>
	sponsorStanding({ sponsor: SPONSOR, feeRules: JSON.stringify(rules) })?.feeRules;

describe('a stored fee rule', () => {
	it('is read with its cap and round-up where it states them', () => {
		expect(
			feeRules({ ach: { percent: 0.008, fixed_minor: 0, cap_minor: 500, round_up_minor: 5 } })?.ach
		).toEqual({ percent: 0.008, fixedMinor: 0, capMinor: 500, roundUpMinor: 5 });
	});

	it('caps the whole fee, so the form’s cap on the percent part is the stated cap less the flat charge', () => {
		expect(feeRules({ card: { percent: 0.02, fixed_minor: 30, cap_minor: 100 } })?.card).toEqual({
			percent: 0.02,
			fixedMinor: 30,
			capMinor: 70
		});
		// a cap equal to the flat charge, or under it, leaves a flat fee of the cap and no percent part.
		for (const cap of [30, 20]) {
			expect(feeRules({ card: { percent: 0.02, fixed_minor: 30, cap_minor: cap } })?.card).toEqual({
				percent: 0.02,
				fixedMinor: Math.min(30, cap),
				capMinor: 0
			});
		}
	});

	it('is read at exactly the widest rate the form prices, and dropped just over it', () => {
		expect(feeRules({ card: { percent: 0.5, fixed_minor: 0 } })?.card).toEqual({
			percent: 0.5,
			fixedMinor: 0
		});
		expect(feeRules({ card: { percent: 0.5000001, fixed_minor: 0 } })?.card).toBeUndefined();
	});

	it.each([
		['a negative rate', { percent: -0.01, fixed_minor: 0 }],
		['a rate that is no number', { percent: '0.029', fixed_minor: 0 }],
		['no flat charge', { percent: 0.029 }],
		['a negative flat charge', { percent: 0.029, fixed_minor: -1 }],
		['a fractional flat charge', { percent: 0.029, fixed_minor: 30.5 }],
		['a fractional cap', { percent: 0.029, fixed_minor: 30, cap_minor: 5.5 }],
		['a negative cap', { percent: 0.029, fixed_minor: 30, cap_minor: -5 }],
		['a round-up of nothing', { percent: 0.029, fixed_minor: 30, round_up_minor: 0 }]
	])('is dropped with %s, so the method keeps the deployment’s rate', (_what, rule) => {
		expect(feeRules({ card: rule })?.card).toBeUndefined();
	});

	it('is never read for a pledge rail', () => {
		expect(feeRules({ stock: { percent: 0.1, fixed_minor: 0 } })?.stock).toBeUndefined();
	});

	it('is read for a wallet from card’s where the body states none, and from its own where it does', () => {
		const rules = feeRules({
			card: { percent: 0.03, fixed_minor: 25 },
			google_pay: { percent: 0.02, fixed_minor: 0 }
		});
		expect(rules?.apple_pay).toEqual({ percent: 0.03, fixedMinor: 25 });
		expect(rules?.google_pay).toEqual({ percent: 0.02, fixedMinor: 0 });
	});
});

describe('stored cadences', () => {
	const intervals = (table: unknown) =>
		sponsorStanding({ sponsor: SPONSOR, intervals: JSON.stringify(table) })?.intervals;

	it('keep monthly and yearly and drop weekly', () => {
		expect(intervals({ card: ['weekly', 'monthly', 'yearly'] })?.card).toEqual([
			'monthly',
			'yearly'
		]);
	});

	it('read a wallet stated as null as not offered, though card repeats', () => {
		const table = intervals({ card: ['monthly'], apple_pay: null });
		expect(table?.apple_pay).toEqual([]);
		expect(table?.google_pay).toEqual(['monthly']);
		expect(
			feeRules({ card: { percent: 0.03, fixed_minor: 25 }, apple_pay: null })?.apple_pay
		).toBeUndefined();
	});

	it('narrow a wallet the body states as empty even where card repeats', () => {
		const table = intervals({ card: ['monthly'], apple_pay: [] });
		expect(table?.apple_pay).toEqual([]);
		expect(table?.google_pay).toEqual(['monthly']);
	});
});

describe('stored coins', () => {
	const coins = (list: unknown) =>
		sponsorStanding({ sponsor: SPONSOR, coins: JSON.stringify(list) })?.coins;
	const BTC = {
		coin: 'btc',
		ticker: 'btc',
		name: 'Bitcoin',
		network: 'Bitcoin',
		memo_required: false
	};

	it('keep an https logo and the popular and stablecoin flags, and drop an http logo', () => {
		expect(
			coins([{ ...BTC, logo: 'https://cdn.example/btc.svg', popular: true, stablecoin: false }])
		).toEqual([
			{
				coin: 'btc',
				ticker: 'btc',
				name: 'Bitcoin',
				network: 'Bitcoin',
				memoRequired: false,
				logo: 'https://cdn.example/btc.svg',
				popular: true,
				stablecoin: false
			}
		]);
		expect(coins([{ ...BTC, logo: 'http://cdn.example/btc.svg' }])?.[0]).not.toHaveProperty('logo');
	});

	it('drop an entry the form could not draw', () => {
		expect(coins([{ ...BTC, memo_required: 'no' }, { coin: 'eth' }, BTC])).toHaveLength(1);
	});
});
