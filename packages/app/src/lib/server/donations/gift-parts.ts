import type { Benefit } from '../../forms/benefit';
import { donationRevenueAccount } from '../db/accounts';
import type { PostableAccountId } from '../db/postable';

// a gift that gave something back is two kinds of money: the fair market value of what the donor
// received, which is not deductible (IRC §6115), and the rest, which is a gift like any other. this
// splits one total between the accounts the two post to, for every path that writes such a gift
// (./quote.ts, ./record-in-hand.ts).

/** one part of a gift, as its `line_item` row and its credit in the books each name it. */
export type GiftPart = {
	/** what the donor is told this part of the gift is. */
	readonly label: string;
	readonly revenueAccountId: PostableAccountId;
	/** minor units, positive. */
	readonly amountMinor: number;
};

/**
 * the parts of `gift.totalMinor`, summing to it: the gift to `revenueAccountId`, then the value of
 * what the donor got back. a gift of exactly that value is the second part alone, since a line of
 * zero records nothing. a value above the total throws: no form serves one, because its smallest
 * gift covers the value (`floorProblem` in ../../forms/benefit.ts).
 */
export function giftParts(gift: {
	readonly label: string;
	readonly totalMinor: number;
	readonly revenueAccountId: PostableAccountId;
	readonly benefit: Benefit | null;
}): readonly GiftPart[] {
	const { label, totalMinor, revenueAccountId, benefit } = gift;
	if (benefit === null) return [{ label, revenueAccountId, amountMinor: totalMinor }];
	const givenMinor = totalMinor - benefit.valueMinor;
	if (givenMinor < 0) {
		throw new Error(
			`a gift of ${totalMinor} cannot give back ${benefit.valueMinor} (minor units). refuse the amount where it is parsed, before it reaches giftParts().`
		);
	}
	const returned: GiftPart = {
		label: benefit.description,
		revenueAccountId: donationRevenueAccount(false),
		amountMinor: benefit.valueMinor
	};
	return givenMinor === 0
		? [returned]
		: [{ label, revenueAccountId, amountMinor: givenMinor }, returned];
}

/** the two columns `donation` holds a benefit in, set together or not at all. */
export function benefitColumns(benefit: Benefit | null): {
	nonDeductibleMinor: number;
	benefitDescription: string | null;
} {
	return {
		nonDeductibleMinor: benefit?.valueMinor ?? 0,
		benefitDescription: benefit?.description ?? null
	};
}
