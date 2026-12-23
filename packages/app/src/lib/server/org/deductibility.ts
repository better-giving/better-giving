import { SUGGESTED_DEDUCTIBILITY_STATEMENT } from '@better-giving/operator/deductibility';
import { formatMinorBrief } from '../../donations/money';
import { FORM_CURRENCY } from '../../forms/amounts';
import type { Benefit } from '../../forms/benefit';
import { present } from './receipt-fields';

// the goods-or-services sentence a served config carries, decided here for every path that serves
// one.
//
// **a form that gives something back says so, whatever the column holds.** the standard wording and
// any an organisation stored are about a gift with nothing in return, and on such a form either one
// would be false.
//
// **the standard wording is the answer and the column is the exception.** this product is for US
// 501(c)(3) organisations (`README.md`), whose receipts say the same thing — so a deployment is not
// asked to compose one and nothing on either operator surface draws a box for it.
//
// **the column is read and never written by a screen.** `saveOrgProfile` in ./queries.ts leaves it
// out of the columns it stores, so a wording a fork wrote survives every profile save — and there
// is nothing to seed, because an unwritten column is the standard sentence by this reading rather
// than by a default.
//
// `present` is ./receipt-fields.ts's, so a whitespace-only value written by hand reads as unwritten
// here and everywhere else rather than serving a blank statement, which the form refuses.

/** what a config carries: the form's benefit, else the organisation's own wording or the standard one. */
export function servedDeductibilityStatement(
	stored: string | null,
	benefit: Benefit | null
): string {
	if (benefit !== null) {
		const value = formatMinorBrief(benefit.valueMinor, FORM_CURRENCY);
		return (
			`In return for this gift you receive ${benefit.description}, with an estimated fair market ` +
			`value of ${value}. Only the part of your gift above ${value} is tax-deductible.`
		);
	}
	return present(stored) ? stored : SUGGESTED_DEDUCTIBILITY_STATEMENT;
}
