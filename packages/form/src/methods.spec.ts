import { describe, expect, it } from 'vitest';
import { continueLabel, methodRows, methodTrigger, reviewMethod } from './methods';
import type { FeeRules, FormConfig } from './v1';

// flat fees, so each figure below reads straight off its rule: card 3.30, a bank debit 0.90.
const RULES: FeeRules = {
	card: { percent: 0, fixedMinor: 330 },
	ach: { percent: 0, fixedMinor: 90 },
	apple_pay: { percent: 0, fixedMinor: 330 },
	google_pay: { percent: 0, fixedMinor: 330 },
	paypal: { percent: 0, fixedMinor: 478 },
	venmo: { percent: 0, fixedMinor: 478 },
	daf: { percent: 0, fixedMinor: 330 },
	crypto: { percent: 0, fixedMinor: 330 },
	stock: { percent: 0, fixedMinor: 0 },
	ira_qcd: { percent: 0, fixedMinor: 0 }
};

const CONFIG: Pick<FormConfig, 'currencies' | 'locale'> = {
	locale: 'en-US',
	currencies: [
		{ code: 'USD', suggestedAmountsMinor: [10_000], feeRules: RULES },
		{ code: 'EUR', suggestedAmountsMinor: [10_000], feeRules: RULES }
	]
};

const EVERY = [
	'card',
	'ach',
	'apple_pay',
	'google_pay',
	'paypal',
	'venmo',
	'daf',
	'crypto',
	'stock',
	'ira_qcd'
] as const;

const at = (over: Partial<Parameters<typeof methodRows>[1]> = {}) => ({
	offered: EVERY,
	picked: 'card' as const,
	currency: 'USD',
	amountMinor: 10_000,
	coversFee: true,
	...over
});

describe('the drawer rows', () => {
	it('lists the offered rails in the design’s order with the check on the one picked', () => {
		const rows = methodRows(CONFIG, at({ offered: ['stock', 'paypal', 'card'], picked: 'paypal' }));

		expect(rows.map((row) => [row.method, row.label, row.picked])).toEqual([
			['card', 'Card', false],
			['paypal', 'PayPal', true],
			['stock', 'Stocks', false]
		]);
	});

	it('states what a rail costs beside card, a saving only while the fee is covered', () => {
		const words = (coversFee: boolean) =>
			Object.fromEntries(
				methodRows(CONFIG, at({ coversFee })).map((row) => [row.method, row.cost?.words ?? null])
			);

		expect(words(true)).toMatchObject({
			card: null,
			ach: 'Saves $2.40',
			apple_pay: null,
			paypal: '$1.48 more',
			stock: 'No fee',
			ira_qcd: 'No fee'
		});
		expect(methodRows(CONFIG, at()).find((row) => row.method === 'ach')?.cost?.kind).toBe('saves');
		expect(words(false)).toMatchObject({ ach: null, paypal: null, stock: 'No fee' });
	});

	it('states no cost before there is an amount', () => {
		const rows = methodRows(CONFIG, at({ amountMinor: undefined }));
		expect(rows.every((row) => row.cost === null)).toBe(true);
	});

	it('keeps the US-dollar rails listed and refused in another currency, stocks and crypto taken', () => {
		const rows = methodRows(CONFIG, at({ currency: 'EUR' }));
		const refused = rows.filter((row) => row.refusal !== null).map((row) => row.method);

		expect(refused).toEqual(['ach', 'venmo', 'daf', 'ira_qcd']);
		expect(rows.find((row) => row.method === 'ach')).toMatchObject({
			name: 'Bank account, US dollars only',
			tag: 'USD only',
			cost: null
		});
		expect(rows.find((row) => row.method === 'paypal')?.cost?.words).toBe('€1.48 more');
	});

	/**
	 * the cost `rail`'s row states where card's flat fee is `card` and the rail's is `own`, in
	 * `currency`. the bank by default; PayPal where the currency is not US dollars, which the bank
	 * refuses.
	 */
	const bankBeside = (
		currency: string,
		card: number,
		own: number,
		amountMinor = 10_000,
		rail: 'ach' | 'paypal' = currency === 'USD' ? 'ach' : 'paypal'
	) => {
		const rules: FeeRules = {
			...RULES,
			card: { percent: 0, fixedMinor: card },
			[rail]: { percent: 0, fixedMinor: own }
		};
		const config: Pick<FormConfig, 'currencies' | 'locale'> = {
			locale: 'en-US',
			currencies: [{ code: currency, suggestedAmountsMinor: [amountMinor], feeRules: rules }]
		};
		return methodRows(config, at({ currency, amountMinor, offered: ['card', rail] })).find(
			(row) => row.method === rail
		)?.cost;
	};

	// a difference is a sum a donor weighs only from one major unit of the currency up: under it the
	// row says nothing rather than a saving of pennies.
	it('states a difference from one major unit up and nothing under it', () => {
		expect(bankBeside('USD', 330, 230)?.words).toBe('Saves $1.00');
		expect(bankBeside('USD', 330, 231)).toBeNull();
		expect(bankBeside('USD', 330, 324)).toBeNull();
		expect(bankBeside('USD', 230, 330)?.words).toBe('$1.00 more');
		expect(bankBeside('USD', 231, 330)).toBeNull();
	});

	// the floor is the currency's own major unit, read off its exponent: in yen the smallest unit is
	// the major one, so a one-yen difference is already stated.
	it('takes the floor from the currency’s exponent, so a yen is stated', () => {
		expect(bankBeside('JPY', 330, 329, 2500)?.words).toBe('Saves ¥1');
		expect(bankBeside('JPY', 330, 330, 2500)).toBeNull();
	});

	// "No fee" is a fact about the rail, not a sum, and stands at every gift size.
	it('says No fee at a gift whose card fee is pennies', () => {
		expect(bankBeside('USD', 6, 0, 200)?.words).toBe('No fee');
	});
});

describe('the trigger', () => {
	it('is absent where card is the one rail', () => {
		expect(methodTrigger(methodRows(CONFIG, at({ offered: ['card'] })))).toBeNull();
	});

	it('names every other rail and stacks three marks and a count where more are offered', () => {
		const trigger = methodTrigger(methodRows(CONFIG, at()));

		expect(trigger).toEqual({
			label: 'Choose another payment method',
			name: 'Choose another payment method: Bank account, Apple Pay, Google Pay, PayPal, Venmo, Donor-advised fund, Crypto, Stocks, IRA (QCD)',
			marks: ['ach', 'apple_pay', 'google_pay'],
			more: 6
		});
	});

	// every other rail's mark is stacked, a plain glyph beside a brand's own file: the bank's and the
	// stocks' arrow are what a donor knows those rails by, so a stack of the branded ones alone leaves
	// out the two a card payer is most likely to pick instead.
	it('stacks a plain glyph beside a brand’s own file, where four or fewer are offered', () => {
		const trigger = methodTrigger(
			methodRows(CONFIG, at({ offered: ['card', 'ach', 'apple_pay', 'daf', 'stock'] }))
		);

		expect(trigger).toMatchObject({ marks: ['ach', 'apple_pay', 'daf', 'stock'], more: 0 });
	});

	it('stacks three marks and counts the rest where the currency leaves five rails', () => {
		const trigger = methodTrigger(methodRows(CONFIG, at({ currency: 'EUR' })));

		expect(trigger).toMatchObject({
			marks: ['apple_pay', 'google_pay', 'paypal'],
			more: 2
		});
		expect(trigger?.name).toBe(
			'Choose another payment method: Apple Pay, Google Pay, PayPal, Crypto, Stocks'
		);
	});

	// one other way to pay is named by the words alone: a stack of one mark beside them says nothing
	// the name does not.
	it('stacks no mark where one other rail is offered', () => {
		for (const other of ['paypal', 'crypto', 'stock'] as const) {
			const trigger = methodTrigger(methodRows(CONFIG, at({ offered: ['card', other] })));

			expect(trigger, other).toMatchObject({ marks: [], more: 0 });
			expect(trigger?.name, other).toMatch(/^Choose another payment method: \w/);
		}
	});

	// card picked in euros with only US-dollar rails beside it: the drawer still lists them, refused,
	// and the trigger that opens it lists none.
	it('names no rail and stacks no mark where every other rail is refused', () => {
		const trigger = methodTrigger(
			methodRows(CONFIG, at({ currency: 'EUR', offered: ['card', 'ach', 'venmo'] }))
		);

		expect(trigger).toEqual({
			label: 'Choose another payment method',
			name: 'Choose another payment method',
			marks: [],
			more: 0
		});
	});
});

describe('the first step’s button', () => {
	it('names the rail it continues with', () => {
		expect(continueLabel('card')).toBe('Continue with card');
		expect(continueLabel('ach')).toBe('Continue with bank account');
		expect(continueLabel('apple_pay')).toBe('Continue with Apple Pay');
		expect(continueLabel('stock')).toBe('Continue with stocks');
		expect(continueLabel('ira_qcd')).toBe('Continue with IRA (QCD)');
	});
});

describe('the review step’s method row', () => {
	const coins = [
		{ coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'Bitcoin', memoRequired: false }
	];

	it('names the rail picked, and stands no row for card', () => {
		expect(reviewMethod('card', undefined, coins)).toBeNull();
		expect(reviewMethod('ach', undefined, coins)).toEqual({ method: 'ach', name: 'Bank account' });
		expect(reviewMethod('apple_pay', undefined, coins)).toEqual({
			method: 'apple_pay',
			name: 'Apple Pay'
		});
		expect(reviewMethod('stock', undefined, coins)).toEqual({ method: 'stock', name: 'Stocks' });
	});

	it('names a coin gift’s amount and ticker beside the rail', () => {
		expect(reviewMethod('crypto', { kind: 'coin', coin: 'btc', quantity: '0.005' }, coins)).toEqual(
			{ method: 'crypto', name: 'Crypto, 0.005 BTC' }
		);
	});
});
