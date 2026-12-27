import { describe, expect, it } from 'vitest';
import {
	amountIn,
	amountLabelIn,
	boundsIn,
	currencyName,
	maxContributionIn,
	methodInCurrency,
	mostOn,
	openingCurrency
} from './currency';
import { type FormCurrency, PAYMENT_METHODS, type PaymentMethod } from './v1';

// node pool: which rail takes which currency is a table, decidable with no network.

describe('which rail takes a gift in which currency', () => {
	it('takes every rail in USD', () => {
		expect(PAYMENT_METHODS.map((method) => methodInCurrency(method, { code: 'USD' }))).toEqual(
			PAYMENT_METHODS.map(() => ({ ok: true }))
		);
	});

	it.each<PaymentMethod>(['ach', 'venmo', 'daf', 'ira_qcd'])(
		'refuses %s in EUR as a USD-only rail',
		(method) => {
			expect(methodInCurrency(method, { code: 'EUR' })).toEqual({ ok: false, reason: 'usd_only' });
		}
	);

	it.each<PaymentMethod>(['card', 'apple_pay', 'google_pay', 'paypal', 'crypto', 'stock'])(
		'takes %s in EUR',
		(method) => {
			expect(methodInCurrency(method, { code: 'EUR' })).toEqual({ ok: true });
		}
	);

	it('reads a currency code in either case', () => {
		expect(methodInCurrency('ach', { code: 'usd' })).toEqual({ ok: true });
		expect(methodInCurrency('ach', { code: 'eur' })).toEqual({ ok: false, reason: 'usd_only' });
	});

	it('refuses a rail the currency’s own list leaves out, a gift in kind aside', () => {
		const rupee = { code: 'INR', methods: { card: {} } };
		expect(methodInCurrency('card', rupee)).toEqual({ ok: true });
		expect(methodInCurrency('paypal', rupee)).toEqual({ ok: false, reason: 'not_in_currency' });
		expect(methodInCurrency('ach', rupee)).toEqual({ ok: false, reason: 'usd_only' });
		expect(methodInCurrency('crypto', rupee)).toEqual({ ok: true });
	});
});

const NO_FEES = {} as FormCurrency['feeRules'];
const DOLLAR: FormCurrency = {
	code: 'USD',
	suggestedAmountsMinor: [2_500, 5_000, 10_000],
	feeRules: NO_FEES
};
const YEN: FormCurrency = {
	code: 'JPY',
	decimals: 0,
	suggestedAmountsMinor: [4_100, 8_100],
	feeRules: NO_FEES,
	minAmountMinor: 810,
	maxAmountMinor: 8_100_000,
	maxContributionMinor: 810_000,
	amountLabels: { '4100': 'Feeds a family' },
	methods: { card: { maxTotalMinor: 9_000_000 }, paypal: { maxRecurringTotalMinor: 99_999 } }
};
const FORM = {
	currencies: [DOLLAR, YEN] as const,
	minAmountMinor: 500,
	maxAmountMinor: 5_000_000,
	amountLabels: { '2500': 'A week of meals' }
};

describe('what a form states in each currency', () => {
	it('opens on the currency named, and on its own where none is or it is not offered', () => {
		expect(openingCurrency({ ...FORM, openingCurrency: 'JPY' })).toBe(YEN);
		expect(openingCurrency(FORM)).toBe(DOLLAR);
		expect(openingCurrency({ ...FORM, openingCurrency: 'EUR' })).toBe(DOLLAR);
	});

	it('takes a currency’s own bounds and contribution cap, and the form’s where it has none', () => {
		expect(boundsIn(FORM, YEN)).toEqual({ minAmountMinor: 810, maxAmountMinor: 8_100_000 });
		expect(boundsIn(FORM, DOLLAR)).toEqual({ minAmountMinor: 500, maxAmountMinor: 5_000_000 });
		expect(maxContributionIn(YEN)).toBe(810_000);
		expect(maxContributionIn(DOLLAR)).toBe(500_000);
	});

	// the form's captions are written for its own currency's amounts: ¥2,500 is not a week of meals.
	it('captions an amount from its own currency’s words alone', () => {
		expect(amountLabelIn(FORM, DOLLAR, 2_500)).toBe('A week of meals');
		expect(amountLabelIn(FORM, YEN, 4_100)).toBe('Feeds a family');
		expect(amountLabelIn(FORM, { ...DOLLAR, code: 'EUR' }, 2_500)).toBe(undefined);
	});
});

describe('the most a rail takes in one payment', () => {
	it('is the recurring limit on a repeating gift alone', () => {
		expect(mostOn(YEN, 'paypal', 'one_time')).toBe(Number.POSITIVE_INFINITY);
		expect(mostOn(YEN, 'paypal', 'monthly')).toBe(99_999);
		expect(mostOn(YEN, 'paypal', 'yearly')).toBe(99_999);
		expect(mostOn(YEN, 'card', 'monthly')).toBe(9_000_000);
		expect(mostOn(DOLLAR, 'paypal', 'monthly')).toBe(Number.POSITIVE_INFINITY);
	});
});

describe('an amount carried into another currency', () => {
	const dollar = { currency: DOLLAR, digits: 2 };
	const yen = { currency: YEN, digits: 0 };

	it('keeps a suggested amount’s place, the last where the new list is shorter', () => {
		expect(amountIn(5_000, dollar, yen)).toBe(8_100);
		expect(amountIn(10_000, dollar, yen)).toBe(8_100);
		expect(amountIn(4_100, yen, dollar)).toBe(2_500);
	});

	it('keeps a typed amount’s number', () => {
		expect(amountIn(3_000, dollar, yen)).toBe(30);
		expect(amountIn(3_050, dollar, yen)).toBe(31);
		expect(amountIn(30, yen, dollar)).toBe(3_000);
	});
});

describe('a currency’s name in a sentence', () => {
	it('is the locale’s plural', () => {
		expect(currencyName('USD', 'en-US')).toBe('US dollars');
		expect(currencyName('INR', 'en-US')).toBe('Indian rupees');
		expect(currencyName('nope', 'en-US')).toBe('nope');
	});
});
