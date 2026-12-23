import { firstStepHeight } from '@better-giving/form/embed/reservation';
import type { FormConfig } from '@better-giving/form/v1';
import { describe, expect, it } from 'vitest';
import { servedConfig } from '../../donate/hydrate-form.testing';
import { pageDrawsChooser } from '../../page/chooser';
import {
	type GiftFormReserve,
	giftFormReserve,
	NARROWEST_CARD_PX,
	PANEL_CARD_PX,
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

/** a page that leaves the program to the form and the dedication closed. */
const PLAIN = { programOnPage: false, openTribute: false, openMonthly: false } as const;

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
		const reserve = giftFormReserve(config, PLAIN);
		const missed = WIDTHS.filter(
			(card) => heldAt(reserve, card) !== firstStepHeight(config, PLAIN, card)
		);
		expect(missed).toEqual([]);
	});

	it.each(SHAPES)('starts each step of %s where its height starts', (_, config) => {
		const { steps } = giftFormReserve(config, PLAIN);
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
		const { steps } = giftFormReserve(FOUR, PLAIN);
		expect(steps.map((step) => step.height)).toEqual([491, 471, 487]);
		expect(steps[1]?.from).toBe(315);
		expect(steps[2]?.from).toBe(416);
	});

	it('steps three cadences where their track stops wrapping as well', () => {
		const { steps } = giftFormReserve(
			{ ...FOUR, frequencies: ['one_time', 'monthly', 'yearly'] },
			PLAIN
		);
		expect(steps.map((step) => step.height)).toEqual([644, 624, 572, 588]);
		expect(steps[2]?.from).toBeGreaterThan(331);
		expect(steps[2]?.from).toBeLessThanOrEqual(332);
	});

	it('reckons the card layout’s panel at the card its column is the content of', () => {
		for (const [, config] of SHAPES)
			expect(giftFormReserve(config, PLAIN).panel).toBe(
				firstStepHeight(config, PLAIN, PANEL_CARD_PX)
			);
	});

	it('leaves the program select out where the page holds the program', () => {
		const config = { ...FOUR, program: PROGRAMS };
		const choices = { ...PLAIN, programOnPage: true };
		const held = giftFormReserve(config, choices);
		expect(held).toEqual(giftFormReserve(FOUR, PLAIN));
		const chosen = giftFormReserve(config, PLAIN);
		expect(chosen.steps.map((step) => step.from)).toEqual(held.steps.map((step) => step.from));
		for (const [at, step] of chosen.steps.entries())
			expect(step.height).toBeGreaterThan(held.steps[at]?.height ?? Number.POSITIVE_INFINITY);
	});

	it('holds the dedication’s opened body where the page opens it', () => {
		const choices = { ...PLAIN, openTribute: true };
		const opened = giftFormReserve(FOUR, choices);
		expect(
			WIDTHS.filter((card) => heldAt(opened, card) !== firstStepHeight(FOUR, choices, card))
		).toEqual([]);
		expect(opened.panel).toBeGreaterThan(giftFormReserve(FOUR, PLAIN).panel);
	});
});

describe('the reserve a page request reuses', () => {
	it('hands the same steps back for the same form and page, whatever else the config carries', () => {
		const first = giftFormReserve(FOUR, PLAIN);
		expect(giftFormReserve({ ...FOUR }, { ...PLAIN })).toBe(first);
		expect(
			giftFormReserve({ ...FOUR, orgLegalName: 'Another name', turnstileSiteKey: 'key' }, PLAIN)
		).toBe(first);
	});

	const CRYPTO: FormConfig = { ...FOUR, paymentMethods: ['card', 'crypto'] };
	const SPONSOR = { legalName: 'Better Giving, Inc.', ein: '12-3456789' };
	const BESIDE: FormConfig = { ...FOUR, frequencies: ['one_time', 'monthly'], sponsor: SPONSOR };
	const SPONSORED: FormConfig = { ...BESIDE, contribution: { options: [0.1, 0.2] } };
	const COIN = { coin: 'btc', ticker: 'BTC', name: 'Bitcoin', network: 'btc', memoRequired: false };

	it.each([
		['another cadence', FOUR, { ...FOUR, frequencies: ['one_time', 'monthly'] }, PLAIN],
		[
			'a second currency',
			FOUR,
			{ ...FOUR, currencies: [FOUR.currencies[0], { ...FOUR.currencies[0], code: 'EUR' }] },
			PLAIN
		],
		[
			'another gift currency',
			FOUR,
			{ ...FOUR, currencies: [{ ...FOUR.currencies[0], code: 'EUR' }] },
			PLAIN
		],
		[
			'other suggestions',
			FOUR,
			{ ...FOUR, currencies: [{ ...FOUR.currencies[0], suggestedAmountsMinor: [1000, 2000] }] },
			PLAIN
		],
		[
			'a caption',
			FOUR,
			{ ...FOUR, amountLabels: { '2500': 'A bag of groceries for a family' } },
			PLAIN
		],
		['a cause to pick', FOUR, { ...FOUR, program: PROGRAMS }, PLAIN],
		['other ways to give', FOUR, { ...FOUR, paymentMethods: ['card'] }, PLAIN],
		['a coin to pay in', CRYPTO, { ...CRYPTO, coins: [COIN] }, PLAIN],
		[
			'a program on the page',
			{ ...FOUR, program: PROGRAMS },
			{ ...FOUR, program: PROGRAMS },
			{ ...PLAIN, programOnPage: true }
		],
		['an opened dedication', FOUR, FOUR, { ...PLAIN, openTribute: true }],
		['a contribution', BESIDE, SPONSORED, PLAIN],
		[
			'a sponsor whose name wraps the line under it',
			SPONSORED,
			{ ...SPONSORED, sponsor: { ...SPONSOR, legalName: 'A Sponsor With Rather More Of A Name' } },
			PLAIN
		],
		['a card opened on monthly', SPONSORED, SPONSORED, { ...PLAIN, openMonthly: true }]
	] as const)('reckons afresh for %s', (_, base, changed, choices) => {
		const held = giftFormReserve(base, PLAIN);
		const reserve = giftFormReserve(changed as FormConfig, choices);
		expect(reserve).not.toBe(held);
		expect(reserve.panel).toBe(firstStepHeight(changed as FormConfig, choices, PANEL_CARD_PX));
	});

	it('holds a bounded number, dropping the one reckoned longest ago', () => {
		const captioned = (at: number): FormConfig => ({
			...CONFIG,
			amountLabels: { '2500': `bounded ${at}` }
		});
		const oldest = giftFormReserve(captioned(0), PLAIN);
		for (let at = 1; at <= RESERVES_HELD; at += 1) giftFormReserve(captioned(at), PLAIN);
		const newest = giftFormReserve(captioned(RESERVES_HELD), PLAIN);
		expect(giftFormReserve(captioned(RESERVES_HELD), PLAIN)).toBe(newest);
		expect(giftFormReserve(captioned(0), PLAIN)).not.toBe(oldest);
	});
});

describe('the page’s own chooser', () => {
	it.each([
		['donation_page', 'choice', 2, true],
		['donation_page', 'choice', 1, false],
		['donation_page', 'pinned', 0, false],
		['campaign', 'choice', 3, false]
	] as const)('on a %s whose form is %s over %i programs: %s', (type, mode, programs, drawn) => {
		expect(pageDrawsChooser(type, mode, programs)).toBe(drawn);
	});
});
