import { describe, expect, it } from 'vitest';
import { postableId } from '../db/accounts';
import { benefitColumns, giftParts } from './gift-parts';

const GIFT = {
	label: 'Donation',
	totalMinor: 10_000,
	revenueAccountId: postableId('donationsDeductible')
};
const TICKETS = { description: 'two gala tickets', valueMinor: 4_000 };

describe('giftParts', () => {
	it('is one part to the gift’s own account where nothing was given back', () => {
		expect(giftParts({ ...GIFT, benefit: null })).toEqual([
			{ label: 'Donation', revenueAccountId: GIFT.revenueAccountId, amountMinor: 10_000 }
		]);
	});

	it('takes the value of what was given back out of the gift, to the non-deductible account', () => {
		expect(giftParts({ ...GIFT, benefit: TICKETS })).toEqual([
			{ label: 'Donation', revenueAccountId: GIFT.revenueAccountId, amountMinor: 6_000 },
			{
				label: 'two gala tickets',
				revenueAccountId: postableId('donationsNonDeductible'),
				amountMinor: 4_000
			}
		]);
	});

	it('is the second part alone where the gift is worth just what was given back', () => {
		expect(giftParts({ ...GIFT, totalMinor: 4_000, benefit: TICKETS })).toEqual([
			{
				label: 'two gala tickets',
				revenueAccountId: postableId('donationsNonDeductible'),
				amountMinor: 4_000
			}
		]);
	});

	it('throws on a value above the gift, rather than writing a line below zero', () => {
		expect(() => giftParts({ ...GIFT, totalMinor: 3_999, benefit: TICKETS })).toThrow(/3999.*4000/);
	});
});

describe('benefitColumns', () => {
	it('sets both columns or neither', () => {
		expect(benefitColumns(TICKETS)).toEqual({
			nonDeductibleMinor: 4_000,
			benefitDescription: 'two gala tickets'
		});
		expect(benefitColumns(null)).toEqual({ nonDeductibleMinor: 0, benefitDescription: null });
	});
});
