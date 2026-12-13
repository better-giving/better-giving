import { firstStepHeight } from '@better-giving/form/embed/reservation';
import type { FormConfig } from '@better-giving/form/v1';
import { describe, expect, it } from 'vitest';
import { servedConfig } from '../../donate/hydrate-form.testing';
import { pageDrawsChooser } from '../../page/chooser';
import { giftFormReserve, PHONE_CARD_PX, WIDE_CARD_PX } from './reserve';

// the height a donor page's loader reckons for its gift form (./reserve.ts): `firstStepHeight` off
// the form's own sheets, at the card's width on a phone and from the page's `30rem`. the sheets
// arrive as `?raw`, which vitest.config.ts includes in `css` for this pool.

const CONFIG = servedConfig('ff000000-0000-4000-8000-000000000001');

const PROGRAMS: FormConfig['program'] = {
	mode: 'choice',
	options: [
		{ id: 'prog-food', name: 'Food pantry' },
		{ id: 'prog-coats', name: 'Warm coats' }
	]
};

/** a page that leaves the program to the form and the dedication closed. */
const PLAIN = { programOnPage: false, openTribute: false } as const;

/** configs whose first steps stand at different heights, each by what it holds. */
const SHAPES: readonly (readonly [string, FormConfig])[] = [
	['card alone, one cadence, three suggestions', CONFIG],
	[
		'both cadences and a way to give besides card',
		{ ...CONFIG, frequencies: ['one_time', 'monthly'], paymentMethods: ['card', 'ach', 'paypal'] }
	],
	[
		'six suggestions',
		{
			...CONFIG,
			currencies: [
				{
					...CONFIG.currencies[0],
					suggestedAmountsMinor: [1000, 2500, 5000, 10_000, 25_000, 50_000]
				}
			]
		}
	],
	['a cause to pick', { ...CONFIG, program: PROGRAMS }]
];

describe('the gift form’s reserve', () => {
	it.each(SHAPES)('is the first step %s draws, on a phone and wide', (_, config) => {
		const reserve = giftFormReserve(config, PLAIN);
		expect(reserve).toEqual({
			phone: firstStepHeight(config, PLAIN, PHONE_CARD_PX),
			wide: firstStepHeight(config, PLAIN, WIDE_CARD_PX)
		});
		// the card takes its wide inset only at the wider of the two
		expect(reserve.wide).toBeGreaterThan(reserve.phone);
	});

	it('differs for every config whose first step differs', () => {
		const wide = SHAPES.map(([, config]) => giftFormReserve(config, PLAIN).wide);
		expect(new Set(wide).size).toBe(SHAPES.length);
	});

	it('leaves the program select out where the page holds the program', () => {
		const config = { ...CONFIG, program: PROGRAMS };
		const choices = { ...PLAIN, programOnPage: true };
		const held = giftFormReserve(config, choices);
		expect(held).toEqual({
			phone: firstStepHeight(config, choices, PHONE_CARD_PX),
			wide: firstStepHeight(config, choices, WIDE_CARD_PX)
		});
		expect(held).toEqual(giftFormReserve(CONFIG, PLAIN));
		expect(giftFormReserve(config, PLAIN).wide).toBeGreaterThan(held.wide);
	});

	it('holds the dedication’s opened body where the page opens it', () => {
		const choices = { ...PLAIN, openTribute: true };
		const opened = giftFormReserve(CONFIG, choices);
		expect(opened).toEqual({
			phone: firstStepHeight(CONFIG, choices, PHONE_CARD_PX),
			wide: firstStepHeight(CONFIG, choices, WIDE_CARD_PX)
		});
		expect(opened.wide).toBeGreaterThan(giftFormReserve(CONFIG, PLAIN).wide);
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
