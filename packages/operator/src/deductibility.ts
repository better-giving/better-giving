// the standard goods-or-services wording of a US 501(c)(3) organisation, as a served config carries
// it.
//
// it is in this package rather than beside a screen because it is not a screen's: no operator
// surface asks for a wording and no press stores one. `servedDeductibilityStatement` in
// `packages/app/src/lib/server/org/deductibility.ts` is the reader, and it puts this sentence on
// every config served from a deployment whose `org_profile.deductibility_statement` is empty —
// which is every deployment nobody has written one on. a form that gives something back carries a
// sentence about that instead.
//
// nothing here is a rule about what may be stored. ./console/org-rules.ts is where the profile's
// rules are, and the column is not one of them.

/**
 * the sentence `FormConfig.deductibilityStatement` (packages/form/src/v1.ts) carries by default.
 *
 * no screen of the form draws it, and the emailed receipt words its own (`goodsStatement` in
 * packages/emails/src/templates/receipt.tsx), so editing it changes neither. a page around a
 * sponsored form answers "Is my donation tax-deductible?" with it (`giftFaq` in
 * packages/app/src/lib/donate/gift-terms.ts).
 */
export const SUGGESTED_DEDUCTIBILITY_STATEMENT =
	'No goods or services were provided in exchange for this gift.';
