import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { foldPlan, MARKS_SHOWN, px } from './method-marks';
import { PAYMENT_METHODS, type PaymentMethod } from './v1';

// node pool: the plan is data, and the stylesheet that shows it is read as text.

const ON_THE_PAYMENT_STEP = PAYMENT_METHODS.filter((m) => m !== 'crypto' && m !== 'stock');

/** every set of rails a `methods` Continue can head toward, in the design's order. */
const DEPLOYMENTS: PaymentMethod[][] = Array.from(
	{ length: 2 ** ON_THE_PAYMENT_STEP.length },
	(_, mask) => ON_THE_PAYMENT_STEP.filter((_, at) => (mask >> at) & 1)
).filter((rails) => rails.length > 1);

describe('the fold plan of the payment methods’ stack', () => {
	it('draws up to four items, each shown from the room the items before it and the chip need', () => {
		const plan = foldPlan([...ON_THE_PAYMENT_STEP]);

		expect(plan.items.map(({ method, lo }) => [method, px(lo)])).toEqual([
			['card', '57'],
			['ach', '84'],
			// Apple Pay is 46.99px wide and keeps 5px of clear space either side, not a 3px overlap: the
			// third item and the chip need 143.99px.
			['apple_pay', '143.99'],
			// Google Pay is 82.05px wide and touches what follows it: four items and the chip need
			// 226.04px.
			['google_pay', '226.04']
		]);
	});

	it('states each element’s gap: overlap between discs, clear round Apple Pay, none by Google Pay', () => {
		const plan = foldPlan([...ON_THE_PAYMENT_STEP]);

		expect(plan.items.map(({ method, gap }) => [method, gap])).toEqual([
			['card', 'none'],
			['ach', 'overlap'],
			['apple_pay', 'clear'],
			['google_pay', 'clear']
		]);
		// the chip after each count of items follows the last one drawn.
		expect(plan.chips.map(({ drawn, gap }) => [drawn, gap])).toEqual([
			[0, 'none'],
			[1, 'overlap'],
			[2, 'overlap'],
			[3, 'clear'],
			[4, 'none']
		]);
	});

	it('chains the chips so one shows at a time, each reading the whole remainder', () => {
		const plan = foldPlan([...ON_THE_PAYMENT_STEP]);

		expect(plan.chips.map(({ drawn, remainder }) => [drawn, remainder])).toEqual([
			[0, 8],
			[1, 7],
			[2, 6],
			[3, 5],
			[4, 4]
		]);
		for (const [at, chip] of plan.chips.entries()) {
			const next = plan.chips[at + 1];
			// a chip is hidden from the room the next chip is shown from, and the widest has no upper.
			expect(chip.hi).toBe(next === undefined ? null : next.lo);
		}
	});

	it('is the four-disc ladder where every rail is a disc', () => {
		const plan = foldPlan(['card', 'ach', 'paypal', 'venmo', 'daf']);

		expect(plan.chips.map(({ lo }) => px(lo))).toEqual(['30', '57', '84', '111', '138']);
	});

	it('has no chip for the count that draws every rail', () => {
		expect(foldPlan(['card', 'ach', 'paypal', 'venmo']).chips.map(({ drawn }) => drawn)).toEqual([
			0, 1, 2, 3
		]);
		expect(foldPlan(['card', 'ach', 'paypal']).chips.map(({ drawn }) => drawn)).toEqual([0, 1, 2]);
		// three rails drawn whole need 84px: three items less two overlaps, and no chip.
		expect(foldPlan(['card', 'ach', 'paypal']).items.map(({ lo }) => px(lo))).toEqual([
			'57',
			'84',
			'84'
		]);
	});

	it('draws no more than the cap, and counts every other rail in the chip', () => {
		const plan = foldPlan([...ON_THE_PAYMENT_STEP]);

		expect(plan.items).toHaveLength(MARKS_SHOWN);
		expect(plan.chips.at(-1)).toMatchObject({ drawn: MARKS_SHOWN, remainder: 4, hi: null });
	});
});

describe('the rooms the stylesheet states', () => {
	const sheet = readFileSync(new URL('./styles/parts.css', import.meta.url), 'utf8');
	const stated = [...sheet.matchAll(/@container \(min-inline-size: ([\d.]+)px\)/g)].map(
		(match) => match[1]
	);

	it('gives no item a negative block margin, which Chromium rounds apart and grows the button by 1/64px', () => {
		const rules = [...sheet.matchAll(/\.method-marks[^{}]*\{([^{}]*)\}/g)].map((m) => m[1] ?? '');

		expect(rules.filter((body) => /margin-block/.test(body) && /calc\(/.test(body))).toEqual([
			// the stack's own margin box, which is held to the line and is not an item.
			expect.stringContaining('margin-block: calc((var(--_disc-line)')
		]);
	});

	it('keeps each rule to the room it is written under', () => {
		// a block's selectors name its own threshold and no other: a rule moved under the wrong room, or
		// a mistyped `data-lo`, would otherwise leave the set of thresholds untouched.
		const blocks = [
			...sheet.matchAll(/@container \(min-inline-size: ([\d.]+)px\) \{([\s\S]*?)\n\}/g)
		];

		expect(blocks).toHaveLength(stated.length);
		for (const [, room, body] of blocks) {
			const named = [...(body ?? '').matchAll(/data-(?:lo|hi)='([\d.]+)'/g)].map((m) => m[1]);
			// the narrowest room only shows, since nothing is narrower to give way to it.
			expect(named).toEqual(room === '30' ? [room] : [room, room]);
		}
	});

	it('has one rule for every room a deployment’s plan can reach, and none besides', () => {
		const reached = new Set<string>();
		for (const rails of DEPLOYMENTS) {
			const plan = foldPlan(rails);
			for (const item of plan.items) reached.add(px(item.lo));
			for (const chip of plan.chips) {
				reached.add(px(chip.lo));
				if (chip.hi !== null) reached.add(px(chip.hi));
			}
		}

		expect([...stated].sort((a, b) => Number(a) - Number(b))).toEqual(
			[...reached].sort((a, b) => Number(a) - Number(b))
		);
		// ascending in the sheet, so a show rule comes before the hide rule of the same element.
		expect(stated.map(Number)).toEqual([...stated.map(Number)].sort((a, b) => a - b));
	});
});
