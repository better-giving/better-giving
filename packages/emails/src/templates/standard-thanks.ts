/**
 * what a receipt thanks its donor with where the charity has written nothing of its own, and what
 * the box it would write in shows while empty.
 *
 * it carries no figure and no date: those are lines of the record, and the sentence a donor reads
 * first cannot disagree with a number it does not state. it goes out on a one-off gift and on every
 * collection under a standing commitment alike, because that is what
 * packages/app/src/lib/server/donations/receipt.ts sends — there is no first-charge case for it to
 * know about and adding one would mean thanking a repeating donor once and billing them monthly.
 *
 * nothing here may be able to fail: that caller claims `receipt_sent_at` before it renders and
 * releases the claim when the send fails, and a release that itself fails leaves a donor recorded as
 * receipted who received nothing.
 *
 * a name that ends in a full stop, as `Inc.` does, ends the sentence with its own.
 */
export function standardThanks(legalName: string): string {
	const named = legalName.endsWith('.') ? legalName : `${legalName}.`;
	return `Thank you for your gift to ${named} Your support is what makes our work possible.`;
}
