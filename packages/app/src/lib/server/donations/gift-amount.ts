import { type SQL, sql } from 'drizzle-orm';
import { type Donation, donation } from '../db/schema';
import { splitCoin } from '../payments/coin-split';

// a gift's amount as /admin states it: without the fee the donor covered. `total_minor` is what the
// donor paid, the covered fee included, and `fee_minor` is that fee. receipts, the books and refunds state
// what was paid.

/** the gift, in minor units of its currency. */
export const giftMinor = (gift: Pick<Donation, 'totalMinor' | 'feeMinor'>): number =>
	gift.totalMinor - gift.feeMinor;

/**
 * the gift's part of `coinAmount`, the coin that arrived: it leaves out the covered fee's share, as
 * {@link giftMinor} leaves the fee out of the money.
 */
export function giftCoin(
	coinAmount: string,
	gift: Pick<Donation, 'totalMinor' | 'feeMinor'>
): string {
	if (gift.feeMinor === 0) return coinAmount;
	const [share = coinAmount] = splitCoin(coinAmount, [giftMinor(gift), gift.feeMinor]);
	return share.includes('.') ? share.replace(/\.?0+$/, '') : share;
}

/**
 * the gift's part of `paid`, an amount of its money, for a statement reading `donation`. what is left
 * after a part refund holds gift and cover in the ratio the donor paid them.
 */
export const giftPartOf = (paid: SQL<number>) =>
	sql<number>`${paid} - cast(round(1.0 * ${paid} * ${donation.feeMinor} / ${donation.totalMinor}) as integer)`;
