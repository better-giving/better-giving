import type { RecordRow } from '../components/record';
import { formatMoney } from '../format';

// a gift's amount as the match pack, its reminder, the gift page and its copied details state it:
// the amount to file for a match, and, where refunds or a lost dispute took part of the gift, what
// was given, which is the figure on the receipt.

/**
 * the amount as rows, the first of them the figure to file: the gift's amount alone, or, where part
 * of it went back, what is left of it above what was given. `spell` is how the caller spells money,
 * given minor units.
 */
export function giftAmountRows(
	leftMinor: number,
	givenMinor: number,
	spell: (minor: number) => string
): [RecordRow, ...RecordRow[]] {
	return leftMinor < givenMinor
		? [
				{ label: 'Amount to file', value: spell(leftMinor) },
				{ label: 'Amount given', value: spell(givenMinor) }
			]
		: [{ label: 'Gift amount', value: spell(givenMinor) }];
}

/** the amount inside a sentence: what is left and what was given, each already spelled. */
export function amountAfterRefunds(left: string, given: string): string {
	return `${left} after refunds, of ${given} given`;
}

/** `amountAfterRefunds` as a mail spells money (../format.ts), or the amount alone where all of it is left. */
export function giftAmount(leftMinor: number, givenMinor: number, currency: string): string {
	const left = formatMoney(leftMinor, currency);
	return leftMinor < givenMinor
		? amountAfterRefunds(left, formatMoney(givenMinor, currency))
		: left;
}
