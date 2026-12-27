import { describe, expect, it } from 'vitest';
import {
	APPLE_SRC,
	COIN_PRICE_FAILED,
	coinRefusalSentence,
	coinReview,
	currencyOf,
	giftEntry,
	giftPill,
	limitWords,
	noStockMatch,
	unitKey,
	unitOfKey,
	STOCK_SEARCH_FAILED
} from './unit';
import type { FormConfig } from './v1';

// node pool: the first step's words and the readings drawn from them, with no DOM. the element
// draws from these and from `connect` alone.

const BTC = {
	coin: 'btc',
	ticker: 'btc',
	name: 'Bitcoin',
	network: 'Bitcoin',
	memoRequired: false,
	logo: 'https://example.test/coins/btc.svg'
};
const ETH = {
	coin: 'eth',
	ticker: 'eth',
	name: 'Ethereum',
	network: 'Ethereum',
	memoRequired: false
};

const CONFIG = {
	currency: 'usd',
	locale: 'en-US',
	paymentMethods: ['card', 'ach', 'crypto', 'stock'],
	coins: [ETH, BTC],
	currencies: [{ code: 'USD' }]
} as unknown as FormConfig & { readonly currency: string };

describe('the gift pill', () => {
	it('is drawn as nothing where the form takes its currency alone', () => {
		expect(giftPill(CONFIG, undefined)).toEqual({
			state: 'none',
			code: 'USD',
			name: 'USD',
			marks: []
		});
	});

	it('names the picked currency by its code, and marks none', () => {
		const euro = { ...CONFIG, currency: 'eur', currencies: [{ code: 'USD' }, { code: 'EUR' }] };
		expect(giftPill(euro as unknown as typeof CONFIG, { kind: 'currency' })).toEqual({
			state: 'picked',
			code: 'EUR',
			name: 'Currency: EUR',
			marks: []
		});
	});

	it('names and marks a picked coin or stock alone', () => {
		expect(giftPill(CONFIG, { kind: 'coin', coin: 'btc' })).toEqual({
			state: 'picked',
			code: 'BTC',
			name: 'Crypto: BTC',
			marks: [{ mark: 'logo', src: BTC.logo }]
		});
		expect(giftPill(CONFIG, { kind: 'stock', ticker: 'AAPL' })).toEqual({
			state: 'picked',
			code: 'AAPL',
			name: 'Stock: AAPL',
			marks: [{ mark: 'apple', src: APPLE_SRC }]
		});
	});

	// a form embedded in a foreign page draws the Apple mark from no origin of its own.
	it('carries the Apple mark inline', () => {
		expect(decodeURIComponent(APPLE_SRC)).toMatch(
			/^data:image\/svg\+xml,<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/
		);
	});

	// a 14px disc with no logo draws no letter, so the pill carries no mark.
	it('carries no mark for a coin with no logo or a ticker other than AAPL', () => {
		expect(giftPill(CONFIG, { kind: 'coin', coin: 'eth' }).marks).toEqual([]);
		expect(giftPill(CONFIG, { kind: 'stock', ticker: 'AAL' }).marks).toEqual([]);
	});
});

describe('a currency’s name in the list', () => {
	it('is the locale’s plural with a capital first letter', () => {
		expect(currencyOf('usd', 'en-US')).toEqual({ code: 'USD', name: 'US dollars' });
		expect(currencyOf('EUR', 'en-US')).toEqual({ code: 'EUR', name: 'Euros' });
		expect(currencyOf('jpy', 'en-US')).toEqual({ code: 'JPY', name: 'Japanese yen' });
	});

	it('is the code where the locale has no name for it', () => {
		expect(currencyOf('zzz', 'en-US')).toEqual({ code: 'ZZZ', name: 'ZZZ' });
	});
});

describe('the words for a payment past what its method takes', () => {
	const yen = { locale: 'en-US', currency: 'JPY' };
	const PAYPAL = { method: 'paypal', frequency: 'monthly', mostMinor: 99_999 } as const;

	it('states the limit over the span it is counted in, then the way past it', () => {
		expect(limitWords({ ...PAYPAL, another: true }, yen)).toEqual({
			reason: 'PayPal takes up to ¥99,999 a month',
			remedy: 'To give more, choose another payment method'
		});
		expect(limitWords({ ...PAYPAL, frequency: 'yearly', another: false }, yen)).toEqual({
			reason: 'PayPal takes up to ¥99,999 a year',
			remedy: null
		});
		expect(limitWords({ ...PAYPAL, frequency: 'one_time', another: false }, yen).reason).toBe(
			'PayPal takes up to ¥99,999'
		);
	});

	it('names what the donor can take off the total', () => {
		const remedy = (lower: 'contribution' | 'fee' | null, another: boolean) =>
			limitWords({ ...PAYPAL, another, lower }, yen, 'Better Giving').remedy;

		expect(remedy('contribution', true)).toBe(
			'Lower your contribution to Better Giving, or choose another payment method'
		);
		expect(remedy('contribution', false)).toBe('Lower your contribution to Better Giving');
		expect(remedy('fee', true)).toBe(
			'Turn off the processing fee, or choose another payment method'
		);
		expect(remedy('fee', false)).toBe('Turn off the processing fee');
	});
});

describe('the unit keys a list option carries', () => {
	it('reads back each kind of unit it writes, and nothing else', () => {
		for (const unit of [
			{ kind: 'currency' },
			{ kind: 'coin', coin: 'usdttrc20' },
			{ kind: 'stock', ticker: 'BRK.B' }
		] as const) {
			expect(unitOfKey(unitKey(unit))).toEqual(unit);
		}
		expect(unitOfKey('')).toBeNull();
		expect(unitOfKey('coin:')).toBeNull();
		expect(unitOfKey('bond:x')).toBeNull();
	});
});

describe('the in-group sentences', () => {
	it('quotes what the donor typed when no stock matches it', () => {
		expect(noStockMatch('zzq')).toBe('No match for “zzq”. Try a name or a ticker.');
		expect(STOCK_SEARCH_FAILED).toBe('Couldn’t search stocks. Try again in a moment.');
	});
});

describe('the entry for a gift in kind', () => {
	const BTC_UNIT = { kind: 'coin', coin: 'btc' } as const;

	it('says the price could not be checked only where the check failed', () => {
		expect(COIN_PRICE_FAILED).toBe(
			'Couldn’t check the price. Retype the amount or pick the coin again.'
		);
		expect(giftEntry(CONFIG, BTC_UNIT, { status: 'unpriced' }, null)).toEqual({
			label: null,
			name: 'Amount',
			figure: null,
			description: null,
			unpriced: COIN_PRICE_FAILED
		});
		expect(giftEntry(CONFIG, BTC_UNIT, { status: 'pricing' }, null)?.unpriced).toBeNull();
		expect(giftEntry(CONFIG, BTC_UNIT, null, null)?.unpriced).toBeNull();
		expect(
			giftEntry(CONFIG, { kind: 'stock', ticker: 'AAPL' }, { status: 'unpriced' }, null)?.unpriced
		).toBeNull();
	});

	it('draws a priced coin amount’s figure in the box and describes the box in words', () => {
		expect(giftEntry(CONFIG, BTC_UNIT, { status: 'priced', minor: 48_210 }, null)).toEqual({
			label: null,
			name: 'Amount',
			figure: '~$482.10',
			description: 'About $482.10 in US dollars',
			unpriced: null
		});
		expect(
			giftEntry({ ...CONFIG, currency: 'eur' }, BTC_UNIT, { status: 'priced', minor: 48_210 }, null)
		).toMatchObject({ figure: '~€482.10', description: 'About €482.10' });
	});

	it('states no figure under a share count whose ticker has no price', () => {
		expect(giftEntry(CONFIG, { kind: 'stock', ticker: 'AAPL' }, null, '10')).toEqual({
			label: 'How many shares',
			name: 'How many shares',
			figure: null,
			description: null,
			unpriced: null
		});
	});
});

describe('a coin refusal beside the entry', () => {
	it('keeps the amount refusals’ words, naming the coin by its listed name or its code', () => {
		const say = (refusal: Parameters<typeof coinRefusalSentence>[0]) =>
			coinRefusalSentence(refusal, CONFIG);

		expect(say({ code: 'above_maximum', coin: 'btc' })).toBe(
			'Enter a smaller amount for Bitcoin, or choose another coin'
		);
		expect(say({ code: 'below_minimum', coin: 'btc' })).toBe(
			'Enter a larger amount for Bitcoin, or choose another coin'
		);
		expect(say({ code: 'below_minimum', coin: 'doge', minAmountMinor: 1200 })).toBe(
			'Enter at least $12 in DOGE, or choose another coin'
		);
		expect(say({ code: 'coin_not_accepted', coin: 'btc' })).toBe('Bitcoin is no longer accepted');
		expect(say({ code: 'coin_not_accepted', coin: 'doge' })).toBe('DOGE is no longer accepted');
	});
});

describe('a coin gift’s review step', () => {
	it('states the gift, the fee it adds and the total, with the switch on', () => {
		expect(
			coinReview(CONFIG, {
				quantity: '0.025',
				ticker: 'btc',
				giftMinor: 225_000,
				covers: true,
				feeMinor: 2273,
				totalMinor: 227_273
			})
		).toEqual({
			heading: 'Review',
			giftLabel: '0.025 BTC',
			gift: '$2,250.00',
			feeSwitch: 'Cover the processing fee',
			fee: '+ $22.73',
			totalLabel: 'Total',
			total: '$2,272.73',
			action: 'Continue'
		});
	});

	it('states no fee and adds nothing, with the switch off', () => {
		expect(
			coinReview(CONFIG, {
				quantity: '0.025',
				ticker: 'btc',
				giftMinor: 225_000,
				covers: false,
				feeMinor: null,
				totalMinor: 225_000
			})
		).toMatchObject({
			fee: null,
			total: '$2,250.00'
		});
	});

	it('states no fee where the switch is on and the rail prices no fee', () => {
		expect(
			coinReview(CONFIG, {
				quantity: '0.025',
				ticker: 'btc',
				giftMinor: 225_000,
				covers: true,
				feeMinor: null,
				totalMinor: 225_000
			})
		).toMatchObject({ fee: null, total: '$2,250.00' });
	});
});
