import type { FormConfig } from '@better-giving/form/v1';
import { describe, expect, it } from 'vitest';
import { readFormPrefill } from './prefill';

const RULE = { percent: 0.029, fixedMinor: 30 };

const BASE_CURRENCY: FormConfig['currencies'][number] = {
	code: 'USD',
	suggestedAmountsMinor: [2500, 5000, 10_000],
	feeRules: {
		card: RULE,
		ach: RULE,
		apple_pay: RULE,
		google_pay: RULE,
		paypal: RULE,
		venmo: RULE,
		daf: RULE,
		crypto: RULE,
		stock: RULE,
		ira_qcd: RULE
	}
};

function config(over: Partial<FormConfig> = {}): FormConfig {
	return {
		formId: 'ff000000-0000-4000-8000-000000000001',
		providers: [{ name: 'stripe', publishableKey: 'pk_test_spec' }],
		currencies: [BASE_CURRENCY],
		minAmountMinor: 500,
		maxAmountMinor: 500_000,
		frequencies: ['one_time', 'monthly', 'yearly'],
		paymentMethods: ['card'],
		feeCoverage: 'optional',
		locale: 'en-US',
		orgLegalName: 'Northside Neighbors',
		ein: '84-2913377',
		deductibilityStatement: 'Northside Neighbors is a 501(c)(3).',
		...over
	};
}

const at = (search: string) => new URL(`https://give.example.org/${search}`);

describe('readFormPrefill', () => {
	it('returns undefined for an empty search or blank values', () => {
		expect(readFormPrefill(at(''), config())).toBeUndefined();
		expect(readFormPrefill(at('?amount=%20%20&frequency=%20'), config())).toBeUndefined();
	});

	it('parses a valid amount and frequency together, trimming surrounding whitespace', () => {
		expect(readFormPrefill(at('?amount=%2037.50%20&frequency=monthly'), config())).toEqual({
			amount: '37.50',
			amountMinor: 3750,
			frequency: 'monthly'
		});
	});

	it.each([
		['one-time', 'one_time'],
		['once', 'one_time'],
		['annual', 'yearly'],
		['yearly', 'yearly'],
		['monthly', 'monthly']
	] as const)('maps frequency %s to %s', (raw, expected) => {
		expect(readFormPrefill(at(`?frequency=${raw}`), config())).toEqual({
			frequency: expected
		});
	});

	it.each(['12.345', '0', '-5', 'abc', '5000.01'])(
		'silently ignores invalid or over-max amount %s',
		(raw) => {
			expect(readFormPrefill(at(`?amount=${encodeURIComponent(raw)}`), config())).toBeUndefined();
		}
	);

	it('silently ignores an unoffered frequency', () => {
		const oneTimeAndMonthly = config({ frequencies: ['one_time', 'monthly'] });
		expect(readFormPrefill(at('?frequency=yearly'), oneTimeAndMonthly)).toBeUndefined();
		expect(readFormPrefill(at('?frequency=annual'), oneTimeAndMonthly)).toBeUndefined();
	});

	it('keeps whichever parameter is valid when the other is invalid', () => {
		expect(readFormPrefill(at('?amount=50&frequency=weekly'), config())).toEqual({
			amount: '50',
			amountMinor: 5000
		});
		expect(readFormPrefill(at('?amount=12.345&frequency=once'), config())).toEqual({
			frequency: 'one_time'
		});
	});

	it('evaluates amount against the opening crypto rail and coin availability', () => {
		const cryptoFirst = config({
			paymentMethods: ['crypto', 'card'],
			coins: [{ coin: 'btc', ticker: 'BTC', name: 'Bitcoin', network: 'BTC', memoRequired: false }]
		});
		expect(readFormPrefill(at('?amount=25.5'), cryptoFirst)).toBeUndefined();

		// without coins, crypto is not offered, so card rests first and accepts 25.50.
		const cryptoNoCoins = config({ paymentMethods: ['crypto', 'card'], coins: [] });
		expect(readFormPrefill(at('?amount=25.5'), cryptoNoCoins)).toEqual({
			amount: '25.5',
			amountMinor: 2550
		});
	});

	it('evaluates amount against the opening stock rail and one_time availability', () => {
		const stockFirst = config({ paymentMethods: ['stock', 'card'] });
		expect(readFormPrefill(at('?amount=25.5'), stockFirst)).toBeUndefined();
		expect(readFormPrefill(at('?amount=25.5&frequency=monthly'), stockFirst)).toEqual({
			amount: '25.5',
			amountMinor: 2550,
			frequency: 'monthly'
		});

		const recurringOnly = config({
			paymentMethods: ['stock', 'card'],
			frequencies: ['monthly', 'yearly']
		});
		expect(readFormPrefill(at('?amount=25.5'), recurringOnly)).toEqual({
			amount: '25.5',
			amountMinor: 2550
		});
	});

	it('evaluates amount against effectiveFrequency for recurring rail limits', () => {
		const capped = config({
			currencies: [
				{
					...BASE_CURRENCY,
					methods: {
						card: { maxTotalMinor: 50_000, maxRecurringTotalMinor: 20_000 }
					}
				}
			],
			paymentMethods: ['card']
		});
		expect(readFormPrefill(at('?amount=300&frequency=one-time'), capped)).toEqual({
			amount: '300',
			amountMinor: 30_000,
			frequency: 'one_time'
		});
		expect(readFormPrefill(at('?amount=300&frequency=monthly'), capped)).toEqual({
			frequency: 'monthly'
		});

		const monthlyFirst = config({ ...capped, frequencies: ['monthly', 'yearly'] });
		expect(readFormPrefill(at('?amount=300'), monthlyFirst)).toBeUndefined();
		expect(readFormPrefill(at('?amount=150'), monthlyFirst)).toEqual({
			amount: '150',
			amountMinor: 15_000
		});
	});
});
