import { midSentence } from './dedication';
import type { Dedication } from './receipt';

// what ./grant-requested.tsx and ./grant-received.tsx say alike, so the two mails a donor gets
// about one gift from their fund cannot word the same fact two ways.

/** the fiscal sponsor a sponsored grant is paid to: its legal name and EIN. */
export interface GrantSponsor {
	readonly legalName: string;
	readonly ein: string;
}

/**
 * why neither mail is a receipt, in the words both carry.
 *
 * a gift from a donor-advised fund was deducted when the donor put the money into the fund, and
 * the fund's provider issued the receipt for that. "provider", not "sponsor", because a sponsored
 * form's fiscal sponsor is a sponsor too, and the donor should not take one for the other. a
 * second document reading like one, from whoever signs these mails, is a second deduction
 * somebody's return claims, so both mails say plainly what they are not, and neither carries the
 * receipt's goods-or-services statement or keep-this line.
 */
export const NOT_A_TAX_RECEIPT =
	'This email is not a tax receipt. Your tax deduction was for the contribution you made to ' +
	'your fund, and your fund’s provider receipted that.';

/**
 * the dedication as a sentence of its own, or `null` where the gift was given for nobody.
 *
 * tense-free, because one mail is sent before the fund pays and the other after, and the same
 * sentence serves both.
 */
export function dedicationSentence(dedication: Dedication | null): string | null {
	return dedication === null
		? null
		: `The gift is ${midSentence(dedication.label)} ${dedication.honoree}.`;
}
