// the sponsor's donor terms, as the card states them before every gift a sponsor receives, the
// name of the donee every sentence about who is paid uses, and what the program a gift names is
// called on a sponsored form.
//
// a fiscal sponsor is the donee (`Sponsor` in ./v1.ts), and the gift is the donor's to the sponsor,
// which then decides the grant. what makes that true is the donor agreeing to the sponsor's own
// terms in the act of giving, so the agreement is stated on every rail's review step beside the
// deductibility statement, and on the screens a coin or a pledge is committed from, linked to the
// terms and the privacy policy the sponsor serves (`Sponsor.termsUrl`, `Sponsor.privacyUrl`).
// a form with no sponsor states none: the organisation is the donee, and its terms are its own.
//
// the words are the sponsor's legal position and are not reworded per rail or per screen. the
// sentence says the grant to the organisation is the donor's recommendation and the sponsor's
// decision, and never that the sponsor must or will pay it: a promise to pay one organisation is
// what would take the decision away from the sponsor.
//
// no DOM: ./views.ts draws these parts, the two links as links. nothing imported but a type, so
// every module that words a screen (./unit.ts, ./connect.ts, ./views.ts) can import from here.

import type { FormConfig } from './v1';

/** a corporate designation closing a legal name, with the comma before it. */
const CORPORATE_SUFFIX =
	/,?\s+(?:inc\.?|incorporated|corp\.?|corporation|llc|l\.l\.c\.|ltd\.?|limited)$/i;

/**
 * the name a sponsor goes by on the card: its legal name less one closing corporate designation —
 * "Better Giving, Inc." is "Better Giving". the legal name itself where nothing is left without it.
 */
export function sponsorShortName(legalName: string): string {
	const name = legalName.trim();
	const short = name.replace(CORPORATE_SUFFIX, '').trim();
	return short === '' ? name : short;
}

/**
 * the name of whoever receives a gift: on a sponsored form the sponsor, by its short name, and the
 * organisation otherwise.
 *
 * the sponsor is the donee and decides the grant on to the organisation under the terms below. so a
 * sentence saying who is paid, who debits the account or who has the gift names the sponsor: one
 * naming the organisation tells the donor the gift is already the organisation's, which is the
 * promise those terms say nobody makes. a sentence about who the gift is for, or who is told it is
 * coming, keeps the organisation.
 */
export function doneeName(config: Pick<FormConfig, 'orgLegalName' | 'sponsor'>): string {
	return config.sponsor === undefined
		? config.orgLegalName
		: sponsorShortName(config.sponsor.legalName);
}

/**
 * what the program a gift names is called, on the picker and the review step. on a sponsored form
 * it is a recommendation, as the terms below say any designation is, and the sponsor decides the
 * grant; elsewhere the organisation applies the gift to it.
 */
export function programLabel(config: Pick<FormConfig, 'sponsor'>): string {
	return config.sponsor === undefined ? 'Program' : 'Recommended program';
}

/** the agreement's words, cut where its two links stand. */
export type DonorTerms = {
	readonly lead: string;
	readonly terms: string;
	readonly join: string;
	readonly privacy: string;
	readonly end: string;
};

/**
 * the agreement for a gift to `sponsor` that it is recommended to grant on to `org`, both as the
 * card names them: the sponsor by its short name (`sponsorShortName` above), the organisation by its
 * legal name.
 */
export function donorTerms(sponsor: string, org: string): DonorTerms {
	return {
		lead:
			`Your donation is made to ${sponsor}, a tax-exempt US 501(c)(3) charity, with your recommendation that it be granted to ${org} as unrestricted funds. ` +
			`${sponsor} has exclusive legal control over your donation and makes the final decision on grants; it may select another eligible charity to receive the grant, as our Terms of Service explain. ` +
			'Any designations or restrictions you add are treated as recommendations only. ' +
			`By making a donation to ${sponsor}, you agree to our `,
		terms: 'Terms of Service',
		join: ' and ',
		privacy: 'Privacy Policy',
		end: '.'
	};
}
