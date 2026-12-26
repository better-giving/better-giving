import type { PaymentMethod } from '@better-giving/form/v1';
import { describe, expect, it } from 'vitest';
import {
	CHOOSABLE_METHODS,
	choiceOnForm,
	choiceTakes,
	drawsChoice,
	EVERY_WAY_TO_GIVE,
	leavesNoGift,
	siteOffers,
	withUndrawn
} from './giving-choice';
import { chosen } from './giving-choice.testing';

describe('choiceOnForm', () => {
	it('is the site’s while the form has none, and the form’s own cut to the site’s once it does', () => {
		const site = chosen(['card', 'paypal'], ['one_time', 'monthly']);
		expect(choiceOnForm(site, null)).toBe(site);
		expect(choiceOnForm(null, null)).toBeNull();
		const own = chosen(['ach', 'paypal', 'card'], ['monthly', 'yearly']);
		const offered = choiceOnForm(site, own)?.filter(({ frequencies }) => frequencies.length > 0);
		expect(offered).toEqual([
			{ method: 'paypal', frequencies: ['monthly'] },
			{ method: 'card', frequencies: ['monthly'] }
		]);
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
			const others = CHOOSABLE_METHODS.filter((other) => other !== method);
			expect(choiceTakes(chosen([method]), rail, 'one_time')).toBe(true);
			expect(choiceTakes(chosen(others), rail, 'one_time')).toBe(false);
		}
	);

	it('takes a frequency only where the method is ticked for it, and everything with no choice', () => {
		const choice = [
			{ method: 'card', frequencies: ['monthly'] },
			{ method: 'paypal', frequencies: ['one_time'] }
		] as const;
		expect(choiceTakes(choice, 'card', 'one_time')).toBe(false);
		expect(choiceTakes(choice, 'paypal', 'monthly')).toBe(false);
		expect(choiceTakes(choice, 'card', 'monthly')).toBe(true);
		expect(choiceTakes(null, 'stock', 'one_time')).toBe(true);
	});
});

describe('siteOffers', () => {
	it('is the site’s choice, less what cannot be taken here and each method left with nothing', () => {
		expect(
			siteOffers({
				methods: ['card', 'paypal', 'venmo'],
				frequencies: ['one_time', 'monthly'],
				choice: [
					{ method: 'ach', frequencies: ['one_time'] },
					{ method: 'paypal', frequencies: ['monthly', 'yearly'] },
					{ method: 'venmo', frequencies: [] },
					{ method: 'card', frequencies: ['yearly'] }
				]
			})
		).toEqual([{ method: 'paypal', frequencies: ['monthly'] }]);
	});
});

describe('leavesNoGift', () => {
	it.each([
		['a method a benefit takes, one-time', chosen(['card']), true, false],
		['only methods a benefit cannot take', chosen(['daf', 'stock']), true, true],
		['only a repeating frequency beside a benefit', chosen(['card'], ['monthly']), true, true],
		['a repeating frequency with no benefit', chosen(['card'], ['monthly']), false, false],
		['every method off', chosen([]), false, true]
	])('reads %s', (_, given, givesBack, none) => {
		expect(leavesNoGift(given, givesBack)).toBe(none);
	});
});

describe('withUndrawn', () => {
	const every = ['one_time', 'monthly', 'yearly'] as const;
	const read = (choice: ReturnType<typeof withUndrawn>, method: string) =>
		choice.find((way) => way.method === method)?.frequencies;

	it('stores the order the screen holds, a method it did not draw where it stands', () => {
		const order = [...new Set(['card', 'daf', 'paypal', ...CHOOSABLE_METHODS] as const)];
		const stored = withUndrawn(chosen(['paypal', 'daf', 'card']), {
			shown: chosen(['card', 'paypal']),
			ticked: chosen(['paypal']),
			order
		});
		expect(stored.map(({ method }) => method)).toEqual(order);
		expect(read(stored, 'daf')).toEqual(['one_time']);
		expect(read(stored, 'card')).toEqual([]);
	});

	it('keeps a frequency not drawn while the method has a tick, and none once its last is off', () => {
		const stored = withUndrawn(EVERY_WAY_TO_GIVE, {
			shown: chosen(['card', 'paypal']),
			ticked: chosen(['paypal']),
			order: CHOOSABLE_METHODS
		});
		expect(read(stored, 'paypal')).toEqual(every);
		expect(read(stored, 'card')).toEqual([]);
	});
});

describe('drawsChoice', () => {
	it('is so only where there is something to choose', () => {
		const card = chosen(['card']);
		expect(drawsChoice(chosen([]), null)).toBe(false);
		expect(drawsChoice(card, null)).toBe(false);
		expect(drawsChoice(chosen(['card', 'ach']), null)).toBe(true);
		expect(drawsChoice(chosen(['card'], ['one_time', 'monthly']), null)).toBe(true);
		// a saved choice that leaves out the one thing on offer is what the box is there to undo.
		expect(drawsChoice(card, chosen(['ach']))).toBe(true);
		expect(drawsChoice(card, chosen(['card'], ['monthly']))).toBe(true);
	});
});
