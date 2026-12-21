import { describe, expect, it } from 'vitest';
import {
	APPLE_SRC,
	COIN_PRICE_FAILED,
	coinRefusalSentence,
	coinReview,
	FLAG_SRC,
	currencyOf,
	giftEntry,
	noStockMatch,
	unitKey,
	unitOfKey,
	unitPill,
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
	coins: [ETH, BTC]
} as unknown as FormConfig & { readonly currency: string };

const BOTH = { coin: true, stock: true };

const US_FLAG = { mark: 'flag', country: 'us', src: FLAG_SRC.us };
const APPLE = { mark: 'apple', src: APPLE_SRC };

describe('the unit pill', () => {
	it('is drawn as nothing where the deployment offers its currency alone', () => {
		expect(unitPill(CONFIG, { coin: false, stock: false }, undefined)).toEqual({
			state: 'none',
			code: 'USD',
			name: 'USD',
			marks: []
		});
	});

	it('names the kinds the deployment takes besides its currency until the donor picks', () => {
		const name = (offered: { coin: boolean; stock: boolean }) =>
			unitPill(CONFIG, offered, undefined).name;

		expect(name(BOTH)).toBe('Currency: USD. Also crypto and stocks');
		expect(name({ coin: true, stock: false })).toBe('Currency: USD. Also crypto');
		expect(name({ coin: false, stock: true })).toBe('Currency: USD. Also stocks');
		expect(unitPill(CONFIG, BOTH, undefined).state).toBe('initial');
	});

	it('stacks the flag, then a BTC coin and the Apple mark for the kinds offered', () => {
		expect(unitPill(CONFIG, BOTH, undefined).marks).toEqual([
			US_FLAG,
			{ mark: 'logo', src: BTC.logo },
			APPLE
		]);
		expect(unitPill(CONFIG, { coin: false, stock: true }, undefined).marks).toEqual([
			US_FLAG,
			APPLE
		]);
	});

	it('stacks no flag for a currency the table has none for', () => {
		const yen = { ...CONFIG, currency: 'jpy' };
		expect(unitPill(yen, { coin: false, stock: true }, undefined).marks).toEqual([APPLE]);
	});

	it('names and marks the picked unit alone, the currency included', () => {
		expect(unitPill(CONFIG, BOTH, { kind: 'currency' })).toEqual({
			state: 'picked',
			code: 'USD',
			name: 'Currency: USD',
			marks: [US_FLAG]
		});
		expect(unitPill(CONFIG, BOTH, { kind: 'coin', coin: 'btc' })).toEqual({
			state: 'picked',
			code: 'BTC',
			name: 'Crypto: BTC',
			marks: [{ mark: 'logo', src: BTC.logo }]
		});
		expect(unitPill(CONFIG, BOTH, { kind: 'stock', ticker: 'AAPL' })).toEqual({
			state: 'picked',
			code: 'AAPL',
			name: 'Stock: AAPL',
			marks: [APPLE]
		});
	});

	// a form embedded in a foreign page draws its flags and the Apple mark from no origin of its own,
	// and an image's svg keeps its mask ids to itself, so two flags on one page never share one.
	it('carries every mark as an image source, the flags and the Apple mark inline', () => {
		const sources = unitPill(CONFIG, BOTH, undefined).marks.map((mark) => mark.src);
		const [flag, coin, apple] = sources;

		expect(coin).toBe(BTC.logo);
		for (const inline of [flag, apple]) {
			expect(inline).toMatch(/^data:image\/svg\+xml,/);
			expect(decodeURIComponent(inline?.slice('data:image/svg+xml,'.length) ?? '')).toMatch(
				/^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/
			);
		}
		expect(flag).not.toBe(apple);
		expect(new Set((['us', 'eu', 'gb'] as const).map((country) => FLAG_SRC[country])).size).toBe(3);
		expect(flag).toBe(FLAG_SRC.us);
		expect(apple).toBe(APPLE_SRC);
	});

	// a 14px disc with no flag or logo draws no letter, so the pill carries no mark.
	it('carries no mark for a coin with no logo or a ticker other than AAPL', () => {
		expect(unitPill(CONFIG, BOTH, { kind: 'coin', coin: 'eth' }).marks).toEqual([]);
		expect(unitPill(CONFIG, BOTH, { kind: 'stock', ticker: 'AAL' }).marks).toEqual([]);
	});
});

describe('the currency table', () => {
	it('names the US dollar and maps the three flagged currencies to their country', () => {
		expect(currencyOf('usd', 'en-US')).toEqual({ code: 'USD', name: 'US dollar', country: 'us' });
		expect(currencyOf('EUR', 'en-US')).toMatchObject({ code: 'EUR', country: 'eu' });
		expect(currencyOf('gbp', 'en-US')).toMatchObject({ code: 'GBP', country: 'gb' });
	});

	it('has neither flag nor name of its own for any other code, and reads the name from Intl', () => {
		const yen = currencyOf('jpy', 'en-US');
		expect(yen).toEqual({
			code: 'JPY',
			name: new Intl.DisplayNames('en-US', { type: 'currency' }).of('JPY')
		});
		expect(yen.name).not.toBe('JPY');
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
	const ORG = { ...CONFIG, orgLegalName: 'Cedar Fork Community Pantry Inc.' };

	it('states the gift, the fee it adds and the total, each as about, with the switch on', () => {
		expect(
			coinReview(ORG, {
				quantity: '0.025',
				ticker: 'btc',
				giftMinor: 225_000,
				covers: true,
				feeMinor: 2273,
				totalMinor: 227_273
			})
		).toEqual({
			heading: 'Review',
			giftLabel: '0.025 BTC gift',
			gift: 'About $2,250.00',
			feeSwitch: 'Cover the processing fee',
			fee: '+ about $22.73',
			feeLine: 'You add about $22.73 toward the processing fee.',
			totalLabel: 'Total',
			total: 'About $2,272.73',
			action: 'Continue'
		});
	});

	it('names who pays the fee and adds nothing, with the switch off', () => {
		expect(
			coinReview(ORG, {
				quantity: '0.025',
				ticker: 'btc',
				giftMinor: 225_000,
				covers: false,
				feeMinor: null,
				totalMinor: 225_000
			})
		).toMatchObject({
			fee: null,
			feeLine: 'Cedar Fork Community Pantry Inc. pays the processing fee out of your gift.',
			total: 'About $2,250.00'
		});
	});

	it('names the sponsor as who pays the fee on a sponsored form', () => {
		expect(
			coinReview(
				{
					...ORG,
					sponsor: {
						legalName: 'Better Giving, Inc.',
						ein: ORG.ein,
						termsUrl: 'https://sponsor.example/terms-of-use/',
						privacyUrl: 'https://sponsor.example/privacy-policy/'
					}
				},
				{
					quantity: '0.025',
					ticker: 'btc',
					giftMinor: 225_000,
					covers: false,
					feeMinor: null,
					totalMinor: 225_000
				}
			).feeLine
		).toBe('Better Giving pays the processing fee out of your gift.');
	});

	it('states no fee and no fee line where the switch is on and the rail prices no fee', () => {
		expect(
			coinReview(ORG, {
				quantity: '0.025',
				ticker: 'btc',
				giftMinor: 225_000,
				covers: true,
				feeMinor: null,
				totalMinor: 225_000
			})
		).toMatchObject({ fee: null, feeLine: null, total: 'About $2,250.00' });
	});
});
