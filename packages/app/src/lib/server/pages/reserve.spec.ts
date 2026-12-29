import { firstStepHeight } from '@better-giving/form/embed/reservation';
import type { FormConfig, FormCurrency } from '@better-giving/form/v1';
import { describe, expect, it } from 'vitest';
import { servedConfig } from '../../donate/hydrate-form.testing';
import {
	type GiftFormReserve,
	giftFormReserve,
	NARROWEST_CARD_PX,
	RESERVES_HELD,
	WIDEST_CARD_PX
} from './reserve';

// the height a donor page's loader reckons for its gift form (./reserve.ts): `firstStepHeight` off
// the form's own sheets, as steps across the card widths a donor page draws. the sheets arrive as
// `?raw`, which vitest.config.ts includes in `css` for this pool.

const CONFIG = servedConfig('ff000000-0000-4000-8000-000000000001');

const PROGRAMS: FormConfig['program'] = {
	mode: 'choice',
	options: [
		{ id: 'prog-food', name: 'Food pantry' },
		{ id: 'prog-coats', name: 'Warm coats' }
	]
};

/** how a donor page mounts the form: neither the dedication open nor a monthly gift. */
const PLAIN = { openTribute: false, openMonthly: false } as const;

/** four suggestions in dollars and ways to give besides card, as a seeded campaign draws. */
const FOUR: FormConfig = {
	...CONFIG,
	currencies: [{ ...CONFIG.currencies[0], suggestedAmountsMinor: [2500, 5000, 10_000, 25_000] }],
	paymentMethods: ['card', 'ach', 'paypal']
};

/** configs whose first steps stand at different heights, each by what it holds. */
const SHAPES: readonly (readonly [string, FormConfig])[] = [
	['card alone, one cadence, three suggestions', CONFIG],
	['four suggestions', FOUR],
	[
		'both cadences and a way to give besides card',
		{ ...FOUR, frequencies: ['one_time', 'monthly'], paymentMethods: ['card', 'ach', 'paypal'] }
	],
	['three cadences', { ...FOUR, frequencies: ['one_time', 'monthly', 'yearly'] }],
	[
		'six suggestions with captions',
		{
			...CONFIG,
			currencies: [
				{
					...CONFIG.currencies[0],
					suggestedAmountsMinor: [1000, 2500, 5000, 10_000, 25_000, 50_000]
				}
			],
			amountLabels: {
				'1000': 'A bag of groceries',
				'5000': 'A week of meals for a family of four',
				'50000': 'Stocks the shelves'
			}
		}
	],
	['a cause to pick', { ...FOUR, program: PROGRAMS }]
];

/** the height the steps give a card `card` px wide. */
function heldAt(reserve: GiftFormReserve, card: number): number | undefined {
	return reserve.steps.findLast((step) => step.from <= card)?.height ?? reserve.steps[0]?.height;
}

/** card widths from the narrowest the steps reach to the widest, a quarter pixel apart. */
const WIDTHS = Array.from(
	{ length: (WIDEST_CARD_PX - NARROWEST_CARD_PX) * 4 + 1 },
	(_, at) => NARROWEST_CARD_PX + at / 4
);

describe('the gift form’s reserve', () => {
	it.each(SHAPES)('holds the first step %s draws, at every card width', (_, config) => {
		const reserve = giftFormReserve(config);
		const missed = WIDTHS.filter(
			(card) => heldAt(reserve, card) !== firstStepHeight(config, PLAIN, card)
		);
		expect(missed).toEqual([]);
	});

	it.each(SHAPES)('starts each step of %s where its height starts', (_, config) => {
		const { steps } = giftFormReserve(config);
		expect(steps[0]?.from).toBe(NARROWEST_CARD_PX);
		for (const [at, step] of steps.entries()) {
			expect(firstStepHeight(config, PLAIN, step.from)).toBe(step.height);
			if (at === 0) continue;
			expect(step.from).toBeGreaterThan(steps[at - 1]?.from ?? 0);
			expect(step.height).not.toBe(steps[at - 1]?.height);
			expect(firstStepHeight(config, PLAIN, step.from - 1 / 32)).not.toBe(step.height);
		}
	});

	// the trigger is drawn at its content's height rather than a 44px floor (seams.css in
	// packages/form), and its words and marks are one run of text (`.next > .ds-text-btn.ds-avatar-trigger`
	// in layout.css there): on a card too narrow for the run it wraps to a second line, the marks after
	// the last word, and the run fitting one line is a step of its own. the marks never stand on a line
	// of their own, so no step stands where the words alone fit (`triggerHeight` in
	// packages/form/src/embed/reservation.ts).
	it('steps four one-time suggestions where the trigger’s run fits one line and where the inset widens', () => {
		const { steps } = giftFormReserve(FOUR);
		expect(steps.map((step) => step.height)).toEqual([431, 411, 427]);
		expect(steps[1]?.from).toBe(315);
		expect(steps[2]?.from).toBe(416);
	});

	it('steps three cadences where their track stops wrapping as well', () => {
		const { steps } = giftFormReserve({ ...FOUR, frequencies: ['one_time', 'monthly', 'yearly'] });
		expect(steps.map((step) => step.height)).toEqual([584, 564, 512, 528]);
		expect(steps[2]?.from).toBeGreaterThan(331);
		expect(steps[2]?.from).toBeLessThanOrEqual(332);
	});
});

describe('the reserve a page request reuses', () => {
	it('hands the same steps back for the same form and page, whatever else the config carries', () => {
		const first = giftFormReserve(FOUR);
		expect(giftFormReserve({ ...FOUR })).toBe(first);
		expect(
			giftFormReserve({ ...FOUR, orgLegalName: 'Another name', turnstileSiteKey: 'key' })
		).toBe(first);
	});

	const CRYPTO: FormConfig = { ...FOUR, paymentMethods: ['card', 'crypto'] };
	const COIN = { coin: 'btc', ticker: 'BTC', name: 'Bitcoin', network: 'btc', memoRequired: false };

	const YEN: FormCurrency = {
		...FOUR.currencies[0],
		code: 'JPY',
		decimals: 0,
		suggestedAmountsMinor: [4_100, 8_100]
	};
	const WITH_YEN: FormConfig = { ...FOUR, currencies: [FOUR.currencies[0], YEN] };
	/**
	 * the dollars again as `CHF`, which this locale writes as its code and not a sign. the two differ
	 * in nothing but the code.
	 */
	const WITH_TWIN: FormConfig = {
		...FOUR,
		currencies: [FOUR.currencies[0], { ...FOUR.currencies[0], code: 'CHF' }]
	};

	it.each([
		['another cadence', FOUR, { ...FOUR, frequencies: ['one_time', 'monthly'] }],
		[
			'a second currency',
			FOUR,
			{ ...FOUR, currencies: [FOUR.currencies[0], { ...FOUR.currencies[0], code: 'EUR' }] }
		],
		[
			'another gift currency',
			FOUR,
			{ ...FOUR, currencies: [{ ...FOUR.currencies[0], code: 'EUR' }] }
		],
		[
			'the code alone of the currency the form opens on',
			WITH_TWIN,
			{ ...WITH_TWIN, openingCurrency: 'CHF' }
		],
		['a currency the form opens on', WITH_YEN, { ...WITH_YEN, openingCurrency: 'JPY' }],
		[
			'the methods the opening currency takes',
			{ ...WITH_YEN, openingCurrency: 'JPY' },
			{
				...WITH_YEN,
				openingCurrency: 'JPY',
				currencies: [FOUR.currencies[0], { ...YEN, methods: { card: {} } }]
			}
		],
		[
			'captions of the opening currency’s own',
			{ ...WITH_YEN, openingCurrency: 'JPY' },
			{
				...WITH_YEN,
				openingCurrency: 'JPY',
				currencies: [
					FOUR.currencies[0],
					{ ...YEN, amountLabels: { '4100': 'A bag of groceries for a family' } }
				]
			}
		],
		[
			'other suggestions',
			FOUR,
			{ ...FOUR, currencies: [{ ...FOUR.currencies[0], suggestedAmountsMinor: [1000, 2000] }] }
		],
		['a caption', FOUR, { ...FOUR, amountLabels: { '2500': 'A bag of groceries for a family' } }],
		['a cause to pick', FOUR, { ...FOUR, program: PROGRAMS }],
		['a goal', FOUR, { ...FOUR, goal: { goalMinor: 500_000, raisedMinor: 125_000 } }],
		['other ways to give', FOUR, { ...FOUR, paymentMethods: ['card'] }],
		['a coin to pay in', CRYPTO, { ...CRYPTO, coins: [COIN] }],
		[
			'a card taken only monthly',
			{ ...CRYPTO, frequencies: ['one_time', 'monthly'], coins: [COIN] },
			{
				...CRYPTO,
				frequencies: ['one_time', 'monthly'],
				coins: [COIN],
				methodFrequencies: { card: ['monthly'] }
			}
		]
	] as const)('reckons afresh for %s', (_, base, changed) => {
		const held = giftFormReserve(base);
		const reserve = giftFormReserve(changed as FormConfig);
		expect(reserve).not.toBe(held);
		expect(
			WIDTHS.filter(
				(card) => heldAt(reserve, card) !== firstStepHeight(changed as FormConfig, PLAIN, card)
			)
		).toEqual([]);
	});

	it('holds a bounded number, dropping the one reckoned longest ago', () => {
		const captioned = (at: number): FormConfig => ({
			...CONFIG,
			amountLabels: { '2500': `bounded ${at}` }
		});
		const oldest = giftFormReserve(captioned(0));
		for (let at = 1; at <= RESERVES_HELD; at += 1) giftFormReserve(captioned(at));
		const newest = giftFormReserve(captioned(RESERVES_HELD));
		expect(giftFormReserve(captioned(RESERVES_HELD))).toBe(newest);
		expect(giftFormReserve(captioned(0))).not.toBe(oldest);
	});

	it('evicts the least recently used entry when full', () => {
		const captioned = (at: number): FormConfig => ({
			...CONFIG,
			amountLabels: { '2500': `lru ${at}` }
		});
		const first = giftFormReserve(captioned(0));
		const second = giftFormReserve(captioned(1));
		for (let at = 2; at < RESERVES_HELD; at += 1) giftFormReserve(captioned(at));
		expect(giftFormReserve(captioned(0))).toBe(first);
		giftFormReserve(captioned(RESERVES_HELD));
		expect(giftFormReserve(captioned(0))).toBe(first);
		expect(giftFormReserve(captioned(1))).not.toBe(second);
	});

	it('increases the reserved height for a non-preset opening amount and shares one entry across non-presets', () => {
		const base = giftFormReserve(FOUR);
		const defaultPreset = giftFormReserve(FOUR, { amountMinor: 2500 });
		const preset = giftFormReserve(FOUR, { amountMinor: 5000 });
		const custom = giftFormReserve(FOUR, { amountMinor: 3500 });
		const otherCustom = giftFormReserve(FOUR, { amountMinor: 4750 });

		expect(defaultPreset).toBe(base);
		expect(preset).not.toBe(base);
		expect(preset.steps).toEqual(base.steps);
		expect(custom).not.toBe(base);
		expect(otherCustom).toBe(custom);
		expect(custom.steps[0]?.height).toBeGreaterThan(base.steps[0]?.height ?? Infinity);
		expect(
			WIDTHS.filter(
				(card) =>
					heldAt(custom, card) !== firstStepHeight(FOUR, { ...PLAIN, openAmountMinor: 3500 }, card)
			)
		).toEqual([]);
	});

	it('keys the reserve by effective opening frequency', () => {
		const withCadences: FormConfig = { ...FOUR, frequencies: ['one_time', 'monthly'] };
		const base = giftFormReserve(withCadences);
		const explicitDefault = giftFormReserve(withCadences, { frequency: 'one_time' });
		const unoffered = giftFormReserve(withCadences, { frequency: 'yearly' });
		const monthly = giftFormReserve(withCadences, { frequency: 'monthly' });

		expect(explicitDefault).toBe(base);
		expect(unoffered).toBe(base);
		expect(monthly).not.toBe(base);
		expect(
			WIDTHS.filter(
				(card) =>
					heldAt(monthly, card) !==
					firstStepHeight(withCadences, { ...PLAIN, openFrequency: 'monthly' }, card)
			)
		).toEqual([]);
	});
});
