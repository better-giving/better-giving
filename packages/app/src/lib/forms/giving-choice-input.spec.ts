import { describe, expect, it } from 'vitest';
import type { GivingChoice } from './giving-choice';
import { ownChoiceProblem, SITE_CHOICE_INPUT, siteChoiceProblem } from './giving-choice-input';

const boxes = (over: Record<string, readonly string[]>) => ({
	payment_methods_shown: ['card', 'venmo'],
	payment_methods: ['card', 'venmo'],
	frequencies_shown: ['one_time', 'monthly'],
	frequencies: ['one_time'],
	...over
});

/** the boxes a body is refused at, each with its message. */
const refusals = (over: Record<string, readonly string[]>) => {
	const read = SITE_CHOICE_INPUT.safeParse(boxes(over));
	return read.success ? [] : read.error.issues.map(({ path, message }) => [path[0], message]);
};

describe('a submitted choice', () => {
	it('is refused under the frequencies, naming what cannot be given, where nothing ticked repeats', () => {
		const monthly = [
			['frequencies', 'Monthly needs a method that repeats'],
			['frequencies', 'Tick Card, or untick Monthly.']
		];
		expect(refusals({ payment_methods: ['venmo'], frequencies: ['monthly'] })).toEqual(monthly);
		expect(refusals({ payment_methods: ['venmo'], frequencies: ['one_time', 'monthly'] })).toEqual(
			monthly
		);
	});

	it('names every method on the screen that would put it right', () => {
		const every = ['monthly', 'yearly'];
		expect(
			refusals({
				payment_methods_shown: ['card', 'venmo', 'paypal', 'ach'],
				payment_methods: ['venmo'],
				frequencies_shown: every,
				frequencies: every
			}).map(([, message]) => message)
		).toEqual([
			'Monthly and Yearly need a method that repeats',
			'Tick Card, PayPal or Bank account, or untick Monthly and Yearly.'
		]);
	});

	it('is taken where a method that repeats is still ticked, and where only one-time is', () => {
		expect(refusals({ frequencies: ['one_time', 'monthly'] })).toEqual([]);
		expect(refusals({ payment_methods: ['venmo'] })).toEqual([]);
	});

	it('needs one method, and one frequency where any was drawn', () => {
		expect(refusals({ payment_methods: [] }).map(([box]) => box)).toEqual(['payment_methods']);
		expect(refusals({ frequencies: [] }).map(([box]) => box)).toEqual(['frequencies']);
		expect(refusals({ frequencies: [], frequencies_shown: [] })).toEqual([]);
	});

	it('counts no tick for a method the screen did not draw', () => {
		expect(refusals({ payment_methods: ['paypal'] }).map(([box]) => box)).toEqual([
			'payment_methods'
		]);
	});
});

const choice = (
	paymentMethods: GivingChoice['paymentMethods'],
	frequencies: GivingChoice['frequencies'] = ['one_time']
): GivingChoice => ({ paymentMethods, frequencies });

describe('siteChoiceProblem', () => {
	const gala = { name: 'Spring gala', givingChoice: choice(['paypal']), givesBack: false };
	const dinner = { name: 'Dinner', givingChoice: null, givesBack: true };
	const shown = choice(['card', 'ach', 'paypal', 'daf'], ['one_time', 'monthly']);

	it('refuses a change that leaves a form nothing it can take, naming it, under the list changed', () => {
		expect(
			siteChoiceProblem(null, choice(['card'], ['one_time', 'monthly']), { forms: [gala], shown })
		).toEqual({
			refusal: { box: 'payment_methods', message: expect.stringContaining('Spring gala') },
			stopped: gala
		});
		const noOnce = choice(['card', 'paypal'], ['monthly']);
		for (const form of [gala, dinner]) {
			expect(siteChoiceProblem(null, noOnce, { forms: [form], shown })?.refusal.box).toBe(
				'frequencies'
			);
		}
	});

	it('refuses one that leaves a form with a benefit only methods that take none', () => {
		const forms = [dinner];
		expect(siteChoiceProblem(null, choice(['daf']), { forms, shown })).not.toBeNull();
		expect(siteChoiceProblem(null, choice(['card']), { forms, shown })).toBeNull();
	});

	it('counts nothing the screen did not draw as a way left to give', () => {
		const drawn = { forms: [dinner], shown: choice(['card', 'daf']) };
		expect(siteChoiceProblem(null, choice(['daf', 'paypal']), drawn)?.stopped).toBe(dinner);
	});

	it('takes a change that leaves a form no worse off than it was', () => {
		expect(
			siteChoiceProblem(choice(['card']), choice(['ach']), { forms: [gala], shown })
		).toBeNull();
	});
});

describe('ownChoiceProblem', () => {
	const shown = choice(['card', 'paypal', 'stock'], ['one_time', 'monthly']);
	const plain = { givesBack: false, shown };
	const benefit = { givesBack: true, shown };

	it('takes a choice the site still holds part of', () => {
		expect(ownChoiceProblem(choice(['card']), choice(['card', 'ach']), plain)).toBeNull();
	});

	it('is stale where the site holds none of it any more', () => {
		expect(ownChoiceProblem(choice(['card']), choice(['paypal']), plain)).toBe('stale');
	});

	it('takes one that nothing here can be given by today', () => {
		const monthly = choice(['card'], ['monthly']);
		const drawn = { ...benefit, shown: choice(['card'], []) };
		expect(ownChoiceProblem(monthly, choice(['card'], ['one_time', 'monthly']), drawn)).toBeNull();
	});

	it('refuses a choice that leaves a form with a benefit no gift it can take', () => {
		const needsOne = {
			box: 'payment_methods',
			message: 'A form with a benefit needs Card or PayPal',
			fix: 'Tick at least one.'
		};
		expect(ownChoiceProblem(null, choice(['stock']), benefit)).toEqual(needsOne);
		// a bank account the site cannot take today is no way to give.
		expect(ownChoiceProblem(null, choice(['stock', 'ach']), benefit)).toEqual(needsOne);
		expect(ownChoiceProblem(null, choice(['card'], ['monthly']), benefit)).toMatchObject({
			box: 'frequencies'
		});
		expect(ownChoiceProblem(null, choice(['card']), benefit)).toBeNull();
	});

	it('tells of a One-time box only where the screen drew one', () => {
		const fix = (frequencies: GivingChoice['frequencies']) =>
			ownChoiceProblem(null, choice(['card'], ['monthly']), {
				givesBack: true,
				shown: choice(['card'], frequencies)
			});
		expect(fix(['one_time', 'monthly'])).toMatchObject({ fix: 'Tick One-time.' });
		expect(fix(['monthly', 'yearly'])).toMatchObject({ fix: 'Take the benefit off.' });
	});
});
