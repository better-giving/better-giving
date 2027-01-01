import { describe, expect, it } from 'vitest';
import {
	allFormTakes,
	formStopped,
	ownChoiceProblem,
	SITE_CHOICE_INPUT,
	siteChoiceProblem,
	submittedChoice,
	type WayBox
} from './giving-choice-input';
import { chosen } from './giving-choice.testing';

/** what a body with these boxes ticked is refused with, on a screen that drew card and Venmo. */
const refusals = (ways_to_give: readonly WayBox[]) => {
	const read = SITE_CHOICE_INPUT.safeParse({
		ways_to_give,
		ways_to_give_shown: ['card:one_time', 'card:monthly', 'venmo:one_time']
	});
	return read.success ? [] : read.error.issues.map(({ path }) => path[0]);
};

describe('a submitted choice', () => {
	it('needs one box ticked, among the ones the screen drew', () => {
		expect(refusals([])).toEqual(['ways_to_give']);
		expect(refusals(['paypal:one_time'])).toEqual(['ways_to_give']);
		expect(refusals(['card:monthly'])).toEqual([]);
	});

	it('knows no box for a method at a frequency it cannot be given at', () => {
		expect(SITE_CHOICE_INPUT.safeParse({ ways_to_give: ['venmo:monthly'] }).success).toBe(false);
	});

	it('is read in the order submitted, with every method in it', () => {
		const { order, ticked } = submittedChoice({
			ways_to_give: ['card:yearly', 'card:one_time'],
			ways_to_give_shown: ['card:one_time', 'card:monthly', 'card:yearly'],
			ways_to_give_order: ['stock', 'card']
		});
		expect(order.slice(0, 3)).toEqual(['stock', 'card', 'ach']);
		expect(ticked[1]).toEqual({ method: 'card', frequencies: ['one_time', 'yearly'] });
	});
});

describe('a change to the site’s choice', () => {
	const gala = {
		name: 'Spring gala',
		campaignId: null,
		givingChoice: chosen(['paypal']),
		givesBack: false
	};
	const dinner = { name: 'Dinner', campaignId: 'pge_dinner', givingChoice: null, givesBack: true };
	const shown = chosen(['card', 'ach', 'paypal', 'daf'], ['one_time', 'monthly']);

	it('is refused where it leaves a form nothing it can take, naming the form and what it takes', () => {
		expect(
			siteChoiceProblem(null, chosen(['card'], ['one_time', 'monthly']), { forms: [gala], shown })
		).toBe(
			'One-time gifts by PayPal are all the Spring gala form takes.\nAdd another way to give there first.'
		);
		expect(allFormTakes(gala, 'paypal', 'one_time')).toBe(
			'One-time gifts by PayPal are all the Spring gala form takes.\nAdd another way to give there first.'
		);
		const noOnce = chosen(['card', 'paypal'], ['monthly']);
		for (const form of [gala, dinner]) {
			expect(formStopped(null, noOnce, { forms: [form], shown })).toBe(form);
		}
	});

	it.each([
		['campaign', dinner],
		['form', { ...dinner, campaignId: null }]
	])(
		'names every way to give a %s that follows the site stands on, and sends nobody to it',
		(kind, form) => {
			const lists = { forms: [form], shown };
			expect(siteChoiceProblem(null, chosen(['daf']), lists)).toBe(
				`One-time gifts by Card, Bank account and PayPal are all the Dinner ${kind} takes.\nAdd another way to give first.`
			);
			expect(siteChoiceProblem(null, chosen(['card']), lists)).toBeNull();
		}
	);

	it('counts nothing the screen did not draw as a way left to give', () => {
		const drawn = { forms: [dinner], shown: chosen(['card', 'daf']) };
		expect(formStopped(null, chosen(['daf', 'paypal']), drawn)).toBe(dinner);
	});

	it('is taken where it leaves a form no worse off than it was', () => {
		expect(
			siteChoiceProblem(chosen(['card']), chosen(['ach']), { forms: [gala], shown })
		).toBeNull();
	});
});

describe('ownChoiceProblem', () => {
	const shown = chosen(['card', 'paypal', 'stock'], ['one_time', 'monthly']);
	const plain = { givesBack: false, shown };
	const benefit = { givesBack: true, shown };

	it('takes a choice the site still holds part of', () => {
		expect(ownChoiceProblem(chosen(['card']), chosen(['card', 'ach']), plain)).toBeNull();
	});

	it('is stale where the site holds none of it any more', () => {
		expect(ownChoiceProblem(chosen(['card']), chosen(['paypal']), plain)).toBe('stale');
		expect(ownChoiceProblem(chosen(['card']), chosen(['card'], ['monthly']), plain)).toBe('stale');
	});

	it('takes one that nothing here can be given by today', () => {
		const monthly = chosen(['card'], ['monthly']);
		const drawn = { givesBack: true, shown: chosen(['card']) };
		expect(ownChoiceProblem(monthly, monthly, drawn)).toBeNull();
	});

	it('refuses one that leaves a form with a benefit no gift it can take, saying what would do', () => {
		const needsOne = { refused: 'A form with a benefit needs one-time gifts by Card or PayPal' };
		expect(ownChoiceProblem(null, chosen(['stock']), benefit)).toEqual(needsOne);
		// a bank account the site cannot take today is no way to give.
		expect(ownChoiceProblem(null, chosen(['stock', 'ach']), benefit)).toEqual(needsOne);
		expect(ownChoiceProblem(null, chosen(['card'], ['monthly']), benefit)).toEqual(needsOne);
		expect(ownChoiceProblem(null, chosen(['card']), benefit)).toBeNull();
	});

	it('says to take the benefit off where no box drawn goes with one', () => {
		const drawn = { givesBack: true, shown: chosen(['card'], ['monthly']) };
		expect(ownChoiceProblem(null, chosen(['card'], ['monthly']), drawn)).toEqual({
			refused: expect.stringContaining('Take the benefit off')
		});
	});
});
