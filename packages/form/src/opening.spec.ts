import { describe, expect, it } from 'vitest';
import { parseOpeningAmountMinor, parseOpeningFrequency } from './opening';
import type { FormConfig } from './v1';

const RULE = { percent: 0.029, fixedMinor: 30 };

const BASE_CONFIG: FormConfig = {
	formId: 'frm_a8x2k9',
	providers: [{ name: 'stripe', publishableKey: 'pk_live_x' }],
	currencies: [
		{
			code: 'USD',
			suggestedAmountsMinor: [2500, 5000, 10_000, 25_000],
			feeRules: {
				card: RULE,
				ach: RULE,
				apple_pay: RULE,
				google_pay: RULE,
				paypal: RULE,
				venmo: RULE,
				daf: { percent: 0.029, fixedMinor: 0, roundUpMinor: 100 },
				crypto: RULE,
				stock: RULE,
				ira_qcd: RULE
			}
		}
	],
	minAmountMinor: 500,
	maxAmountMinor: 500_000,
	frequencies: ['one_time', 'monthly', 'yearly'],
	paymentMethods: ['card', 'ach'],
	feeCoverage: 'optional',
	locale: 'en-US',
	orgLegalName: 'Acme Relief Fund',
	ein: '12-3456789',
	deductibilityStatement: 'No goods or services were provided in exchange for this gift.'
};

describe('parseOpeningFrequency', () => {
	const all = ['one_time', 'monthly', 'yearly'] as const;

	it('maps the documented aliases regardless of case and surrounding whitespace', () => {
		expect(parseOpeningFrequency('one_time', all)).toBe('one_time');
		expect(parseOpeningFrequency('one-time', all)).toBe('one_time');
		expect(parseOpeningFrequency('once', all)).toBe('one_time');
		expect(parseOpeningFrequency('  ONE-TIME  ', all)).toBe('one_time');
		expect(parseOpeningFrequency('monthly', all)).toBe('monthly');
		expect(parseOpeningFrequency(' Monthly ', all)).toBe('monthly');
		expect(parseOpeningFrequency('yearly', all)).toBe('yearly');
		expect(parseOpeningFrequency('annual', all)).toBe('yearly');
		expect(parseOpeningFrequency('\tAnnual\n', all)).toBe('yearly');
	});

	it('returns undefined when absent, unknown, or not a real alias', () => {
		expect(parseOpeningFrequency(null, all)).toBeUndefined();
		expect(parseOpeningFrequency(undefined, all)).toBeUndefined();
		expect(parseOpeningFrequency('', all)).toBeUndefined();
		expect(parseOpeningFrequency('   ', all)).toBeUndefined();
		expect(parseOpeningFrequency('weekly', all)).toBeUndefined();
		expect(parseOpeningFrequency('quarterly', all)).toBeUndefined();
		expect(parseOpeningFrequency('toString', all)).toBeUndefined();
		expect(parseOpeningFrequency('constructor', all)).toBeUndefined();
	});

	it('returns undefined when the mapped frequency is not offered', () => {
		expect(parseOpeningFrequency('monthly', ['one_time'])).toBeUndefined();
		expect(parseOpeningFrequency('annual', ['one_time', 'monthly'])).toBeUndefined();
		expect(parseOpeningFrequency('once', ['monthly'])).toBeUndefined();
	});
});

describe('parseOpeningAmountMinor', () => {
	it('parses valid decimal amounts strictly in the opening currency minor units', () => {
		expect(parseOpeningAmountMinor('50', BASE_CONFIG)).toBe(5000);
		expect(parseOpeningAmountMinor('  50  ', BASE_CONFIG)).toBe(5000);
		expect(parseOpeningAmountMinor('25.5', BASE_CONFIG)).toBe(2550);
		expect(parseOpeningAmountMinor('25.50', BASE_CONFIG)).toBe(2550);
		expect(parseOpeningAmountMinor('50.00', BASE_CONFIG)).toBe(5000);
		expect(parseOpeningAmountMinor('5', BASE_CONFIG)).toBe(500);
		expect(parseOpeningAmountMinor('5000', BASE_CONFIG)).toBe(500_000);
		expect(parseOpeningAmountMinor('0050.25', BASE_CONFIG)).toBe(5025);
		expect(parseOpeningAmountMinor('0000000000000050', BASE_CONFIG)).toBe(5000);
	});

	it('supports zero-decimal opening currencies and rejects decimals on them', () => {
		const jpy: FormConfig = {
			...BASE_CONFIG,
			currencies: [
				{
					...BASE_CONFIG.currencies[0],
					code: 'JPY',
					suggestedAmountsMinor: [1000, 3000, 5000]
				}
			],
			minAmountMinor: 100,
			maxAmountMinor: 1_000_000,
			locale: 'ja-JP'
		};

		expect(parseOpeningAmountMinor('1500', jpy)).toBe(1500);
		expect(parseOpeningAmountMinor('1500.0', jpy)).toBeUndefined();
		expect(parseOpeningAmountMinor('1500.5', jpy)).toBeUndefined();
	});

	it('uses the explicit openingCurrency when the form lists several currencies', () => {
		const multi: FormConfig = {
			...BASE_CONFIG,
			openingCurrency: 'JPY',
			currencies: [
				BASE_CONFIG.currencies[0],
				{
					...BASE_CONFIG.currencies[0],
					code: 'JPY',
					suggestedAmountsMinor: [1000, 3000],
					minAmountMinor: 500,
					maxAmountMinor: 500_000
				}
			]
		};

		expect(parseOpeningAmountMinor('1200', multi)).toBe(1200);
		expect(parseOpeningAmountMinor('12.50', multi)).toBeUndefined();
	});

	it('rejects null, empty, non-numeric, signed, grouped, exponent, and malformed values', () => {
		for (const bad of [
			null,
			undefined,
			'',
			'   ',
			'0',
			'0.00',
			'-5',
			'+50',
			'abc',
			'$50',
			'1e2',
			'50.',
			'.5',
			'1,000',
			'50 00',
			'12.345',
			'12.340',
			'1000000000000000'
		]) {
			expect(parseOpeningAmountMinor(bad, BASE_CONFIG), String(bad)).toBeUndefined();
		}
	});

	it('rejects amounts that overflow safe integers once scaled to minor units', () => {
		const huge: FormConfig = {
			...BASE_CONFIG,
			maxAmountMinor: Number.MAX_SAFE_INTEGER
		};

		expect(parseOpeningAmountMinor('900719925474099', huge)).toBeUndefined();
	});

	it('rejects amounts outside the opening currency bounds', () => {
		expect(parseOpeningAmountMinor('4.99', BASE_CONFIG)).toBeUndefined();
		expect(parseOpeningAmountMinor('5000.01', BASE_CONFIG)).toBeUndefined();
	});

	it('rejects amounts above the opening money rail limit for the resolved frequency', () => {
		const limited: FormConfig = {
			...BASE_CONFIG,
			currencies: [
				{
					...BASE_CONFIG.currencies[0],
					methods: {
						card: { maxTotalMinor: 100_000, maxRecurringTotalMinor: 20_000 }
					}
				}
			]
		};

		expect(parseOpeningAmountMinor('500', limited, 'one_time')).toBe(50_000);
		expect(parseOpeningAmountMinor('1000.01', limited, 'one_time')).toBeUndefined();
		expect(parseOpeningAmountMinor('200', limited, 'monthly')).toBe(20_000);
		expect(parseOpeningAmountMinor('200.01', limited, 'monthly')).toBeUndefined();
	});

	it('derives the opening frequency from config.frequencies when frequency is omitted', () => {
		const monthlyOnly: FormConfig = {
			...BASE_CONFIG,
			frequencies: ['monthly'],
			currencies: [
				{
					...BASE_CONFIG.currencies[0],
					methods: {
						card: { maxTotalMinor: 100_000, maxRecurringTotalMinor: 20_000 }
					}
				}
			]
		};

		expect(parseOpeningAmountMinor('200', monthlyOnly)).toBe(20_000);
		expect(parseOpeningAmountMinor('200.01', monthlyOnly)).toBeUndefined();
	});

	it('rejects amounts off the opening money rail rounding step', () => {
		const dafFirst: FormConfig = {
			...BASE_CONFIG,
			paymentMethods: ['daf']
		};

		expect(parseOpeningAmountMinor('25', dafFirst, 'one_time')).toBe(2500);
		expect(parseOpeningAmountMinor('25.50', dafFirst, 'one_time')).toBeUndefined();
	});

	it('treats a non-positive roundUpMinor step as 1 rather than rejecting every amount', () => {
		const degenerate: FormConfig = {
			...BASE_CONFIG,
			paymentMethods: ['card'],
			currencies: [
				{
					...BASE_CONFIG.currencies[0],
					feeRules: {
						...BASE_CONFIG.currencies[0].feeRules,
						card: { ...RULE, roundUpMinor: 0 }
					}
				}
			]
		};

		expect(parseOpeningAmountMinor('25.50', degenerate, 'one_time')).toBe(2550);
	});

	it('returns undefined when the opening rail is crypto or stock, and checks the fallback money rail otherwise', () => {
		const cryptoFirst: FormConfig = {
			...BASE_CONFIG,
			paymentMethods: ['crypto', 'card'],
			coins: [{ coin: 'btc', ticker: 'BTC', name: 'Bitcoin', network: 'btc', memoRequired: false }],
			currencies: [
				{
					...BASE_CONFIG.currencies[0],
					methods: {
						card: { maxTotalMinor: 10_000 }
					}
				}
			]
		};
		const stockFirst: FormConfig = {
			...BASE_CONFIG,
			paymentMethods: ['stock', 'card']
		};

		expect(
			parseOpeningAmountMinor('50.25', cryptoFirst, 'one_time', { coin: true, stock: false })
		).toBeUndefined();
		expect(
			parseOpeningAmountMinor('50.25', stockFirst, 'one_time', { coin: false, stock: true })
		).toBeUndefined();
		// monthly skips crypto (one-time only) and validates against card.
		expect(
			parseOpeningAmountMinor('50.25', cryptoFirst, 'monthly', { coin: true, stock: false })
		).toBe(5025);
		expect(
			parseOpeningAmountMinor('150', cryptoFirst, 'monthly', { coin: true, stock: false })
		).toBeUndefined();
		// unavailable in-kind units fall through to card and enforce card limits.
		expect(
			parseOpeningAmountMinor('50.25', cryptoFirst, 'one_time', { coin: false, stock: false })
		).toBe(5025);
		expect(
			parseOpeningAmountMinor('150', cryptoFirst, 'one_time', { coin: false, stock: false })
		).toBeUndefined();
		expect(
			parseOpeningAmountMinor('50.25', stockFirst, 'one_time', { coin: false, stock: false })
		).toBe(5025);
	});

	it('derives in-kind availability from config when inKind is omitted', () => {
		const cryptoFirst: FormConfig = {
			...BASE_CONFIG,
			paymentMethods: ['crypto', 'card'],
			coins: [{ coin: 'btc', ticker: 'BTC', name: 'Bitcoin', network: 'btc', memoRequired: false }]
		};
		const cryptoWithoutCoins: FormConfig = {
			...BASE_CONFIG,
			paymentMethods: ['crypto', 'card']
		};
		const stockFirst: FormConfig = {
			...BASE_CONFIG,
			paymentMethods: ['stock', 'card']
		};

		expect(parseOpeningAmountMinor('50.25', cryptoFirst)).toBeUndefined();
		expect(parseOpeningAmountMinor('50.25', stockFirst)).toBeUndefined();
		expect(parseOpeningAmountMinor('50.25', cryptoWithoutCoins)).toBe(5025);
	});
});
