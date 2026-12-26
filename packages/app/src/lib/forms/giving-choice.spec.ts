import { PAYMENT_METHODS } from '@better-giving/form/v1';
import { describe, expect, it } from 'vitest';
import {
	choiceOnForm,
	choiceProblem,
	choiceRows,
	choiceTakes,
	drawsChoice,
	EVERY_WAY_TO_GIVE,
	type GivingChoice,
	inChosenOrder,
	leavesNoGift,
	siteOffers,
	withUndrawn
} from './giving-choice';

const choice = (
	paymentMethods: GivingChoice['paymentMethods'],
	frequencies: GivingChoice['frequencies'] = ['one_time']
): GivingChoice => ({ paymentMethods, frequencies });

describe('inChosenOrder', () => {
	it('gives what is offered back as it stands where nothing is chosen', () => {
		expect(inChosenOrder(PAYMENT_METHODS, null)).toEqual(PAYMENT_METHODS);
	});

	it('takes the chosen order, never adds a method, and carries the wallets with card', () => {
		expect(
			inChosenOrder(['card', 'apple_pay', 'paypal'], choice(['venmo', 'paypal', 'card']))
		).toEqual(['paypal', 'card', 'apple_pay']);
	});
});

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
	it('takes a method and a frequency both chosen, a wallet as card, and everything with no choice', () => {
		const monthlyCard = choice(['card'], ['monthly']);
		expect(choiceTakes(monthlyCard, 'google_pay', 'monthly')).toBe(true);
		expect(choiceTakes(monthlyCard, 'card', 'one_time')).toBe(false);
		expect(choiceTakes(monthlyCard, 'ach', 'monthly')).toBe(false);
		expect(choiceTakes(null, 'stock', 'yearly')).toBe(true);
	});
});

describe('choiceProblem', () => {
	it.each([
		['no method', choice([]), 'no_method'],
		['no frequency', choice(['card'], []), 'no_frequency'],
		['Monthly alone, every method once', choice(['venmo', 'daf'], ['monthly']), 'nothing_repeats'],
		[
			'One-time and Monthly, every method once',
			choice(['crypto', 'stock', 'ira_qcd'], ['one_time', 'monthly']),
			'nothing_repeats'
		],
		['One-time, every method once', choice(['venmo']), null],
		['Monthly beside one that repeats', choice(['venmo', 'ach'], ['monthly']), null]
	])('reads %s', (_, given, problem) => {
		expect(choiceProblem(given)).toBe(problem);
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
	it('keeps a method the screen did not draw at the place it held', () => {
		expect(
			withUndrawn(choice(['paypal', 'daf', 'card']), {
				shown: choice(['card', 'paypal']),
				ticked: choice(['card', 'paypal'])
			}).paymentMethods
		).toEqual(['card', 'daf', 'paypal']);
	});

	it('adds no method the prior choice left out', () => {
		expect(
			withUndrawn(choice(['card']), { shown: choice(['card']), ticked: choice(['card']) })
		).toEqual(choice(['card']));
	});

	it('keeps a frequency not drawn, and a repeating one only beside a method that repeats', () => {
		const drawnOnce = (ticked: GivingChoice['paymentMethods']) =>
			withUndrawn(EVERY_WAY_TO_GIVE, {
				shown: { paymentMethods: EVERY_WAY_TO_GIVE.paymentMethods, frequencies: [] },
				ticked: choice(ticked, [])
			}).frequencies;
		expect(drawnOnce(['card'])).toEqual(['one_time', 'monthly', 'yearly']);
		expect(drawnOnce(['venmo'])).toEqual(['one_time']);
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

	it('are on a form what the site can take and keeps, in the site’s order', () => {
		expect(
			siteOffers({
				methods: ['card', 'ach', 'paypal'],
				frequencies: ['one_time', 'monthly'],
				choice: choice(['venmo', 'paypal', 'card'], ['monthly', 'yearly'])
			})
		).toEqual(choice(['paypal', 'card'], ['monthly']));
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
