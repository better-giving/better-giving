import type { RecordRow } from '../components/record';
import { formatMoney } from '../format';

// a gift's amount as the match pack, its reminder, the gift page and its copied details state it:
// what was given, as the receipt the donor files states it, and what is left of it where refunds
// took part of the gift.

export const GIFT_AMOUNT_LABEL = 'Gift amount';
export const AFTER_REFUNDS_LABEL = 'After refunds';

/**
 * the amount as rows: what was given, and what is left on a row of its own where refunds took part
 * of the gift. `spell` is how the caller spells money, given minor units.
 */
export function giftAmountRows(
	leftMinor: number,
	givenMinor: number,
	spell: (minor: number) => string
): RecordRow[] {
	return [
		{ label: GIFT_AMOUNT_LABEL, value: spell(givenMinor) },
		...(leftMinor < givenMinor ? [{ label: AFTER_REFUNDS_LABEL, value: spell(leftMinor) }] : [])
	];
}

/** the amount inside a sentence: what is left and what was given, each already spelled. */
export function amountAfterRefunds(left: string, given: string): string {
	return `${left} after refunds, of ${given} given`;
}

/** `amountAfterRefunds` as a mail spells money (../format.ts), or the amount alone where nothing was refunded. */
export function giftAmount(leftMinor: number, givenMinor: number, currency: string): string {
	const left = formatMoney(leftMinor, currency);
	return leftMinor < givenMinor
		? amountAfterRefunds(left, formatMoney(givenMinor, currency))
		: left;
}
