import type { PaymentMethod } from '@better-giving/form/v1';
import { describe, expect, it } from 'vitest';
import {
	choiceOnForm,
	choiceRows,
	choiceTakes,
	drawsChoice,
	EVERY_WAY_TO_GIVE,
	type GivingChoice,
	leavesNoGift,
	withUndrawn
} from './giving-choice';

const choice = (
	paymentMethods: GivingChoice['paymentMethods'],
	frequencies: GivingChoice['frequencies'] = ['one_time']
): GivingChoice => ({ paymentMethods, frequencies });

describe('choiceOnForm', () => {
	it('is the site’s while the form has none, and the form’s own cut to the site’s once it does', () => {
		const site = choice(['card', 'paypal'], ['one_time', 'monthly']);
		expect(choiceOnForm(site, null)).toBe(site);
		expect(choiceOnForm(null, null)).toBeNull();
		expect(choiceOnForm(site, choice(['ach', 'paypal', 'card'], ['monthly', 'yearly']))).toEqual(
			choice(['paypal', 'card'], ['monthly'])
		);
	});
});

describe('choiceTakes', () => {
	it.each([
		['card', 'card'],
		['apple_pay', 'card'],
		['google_pay', 'card'],
		['ach', 'ach'],
		['paypal', 'paypal'],
		['venmo', 'venmo'],
		['daf', 'daf'],
		['crypto', 'crypto'],
		['stock', 'stock'],
		['ira_qcd', 'ira_qcd']
	] as const satisfies readonly (readonly [PaymentMethod, string])[])(
		'takes %s where %s is ticked, and only there',
		(rail, method) => {
			const others = EVERY_WAY_TO_GIVE.paymentMethods.filter((other) => other !== method);
			expect(choiceTakes(choice([method]), rail, 'one_time')).toBe(true);
			expect(choiceTakes(choice(others), rail, 'one_time')).toBe(false);
		}
	);

	it('takes a frequency only where it is ticked, and everything with no choice', () => {
		expect(choiceTakes(choice(['card'], ['monthly']), 'card', 'one_time')).toBe(false);
		expect(choiceTakes(null, 'stock', 'yearly')).toBe(true);
	});
});

describe('leavesNoGift', () => {
	it.each([
		['a method a benefit takes, one-time', choice(['card']), true, false],
		['only methods a benefit cannot take', choice(['daf', 'stock']), true, true],
		['only a repeating frequency beside a benefit', choice(['card'], ['monthly']), true, true],
		['a repeating frequency with no benefit', choice(['card'], ['monthly']), false, false],
		['a repeating frequency and a one-time method', choice(['venmo'], ['monthly']), false, true]
	])('reads %s', (_, given, givesBack, none) => {
		expect(leavesNoGift(given, givesBack)).toBe(none);
	});
});

describe('withUndrawn', () => {
	it('keeps a method the screen did not draw where the screen holds it', () => {
		expect(
			withUndrawn(choice(['paypal', 'daf', 'card']), {
				shown: choice(['card', 'paypal']),
				ticked: choice(['paypal']),
				order: ['card', 'daf', 'paypal', 'ach']
			}).paymentMethods
		).toEqual(['daf', 'paypal']);
	});

	it('keeps a frequency not drawn', () => {
		expect(
			withUndrawn(EVERY_WAY_TO_GIVE, {
				shown: { paymentMethods: ['card', 'venmo'], frequencies: [] },
				ticked: { paymentMethods: ['venmo'], frequencies: [] },
				order: EVERY_WAY_TO_GIVE.paymentMethods
			}).frequencies
		).toEqual(['one_time', 'monthly', 'yearly']);
	});
});

describe('the rows a screen draws', () => {
	it('stand ticked in the chosen order with the rest unticked after, unavailable ones left out', () => {
		expect(choiceRows(['card', 'ach', 'paypal'], choice(['venmo', 'paypal']))).toEqual([
			{ method: 'paypal', on: true },
			{ method: 'card', on: false },
			{ method: 'ach', on: false }
		]);
	});

	it('are drawn only where they leave something to choose', () => {
		const card = choice(['card']);
		expect(drawsChoice(choice([]), null)).toBe(false);
		expect(drawsChoice(card, null)).toBe(false);
		expect(drawsChoice(choice(['card', 'ach']), null)).toBe(true);
		expect(drawsChoice(choice(['card'], ['one_time', 'monthly']), null)).toBe(true);
		// a saved choice that leaves out the one thing on offer is what the boxes are there to undo.
		expect(drawsChoice(card, choice(['ach']))).toBe(true);
		expect(drawsChoice(card, choice(['card'], ['monthly']))).toBe(true);
	});
});
