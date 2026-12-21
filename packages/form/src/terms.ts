// the sponsor's donor terms, as the card states them before every gift a sponsor receives, the
// questions a page holding a sponsored form answers about the gift, the name of the donee every
// sentence about who is paid uses, and what the program a gift names is called on a sponsored form.
//
// a fiscal sponsor is the donee (`Sponsor` in ./v1.ts), and the gift is the donor's to the sponsor,
// which then decides the grant. what makes that true is the donor agreeing to the sponsor's own
// terms in the act of giving, so on every rail's review step, and on the screens a coin or a pledge
// is committed from, the deductibility statement is followed by one sentence naming the sponsor as
// the donee and the organisation as the donor's recommendation, then the agreement, linked to the
// terms and the privacy policy the sponsor serves (`Sponsor.termsUrl`, `Sponsor.privacyUrl`). the
// rest of the sponsor's position — its legal control, its EIN, that a program or a note is a
// recommendation — is the page's "How your gift works" questions (`giftFaq` below), drawn beside
// the page's own questions by packages/app/src/lib/donate/sections/gift-faq.tsx. a form with no
// sponsor states none of it: the organisation is the donee, and its terms are its own.
//
// the words are the sponsor's legal position and are not reworded per rail, per screen or per page.
// they say the grant to the organisation is the donor's recommendation and the sponsor's decision,
// and never that the sponsor must or will pay it: a promise to pay one organisation is what would
// take the decision away from the sponsor. the card and the page read them from this one module, so
// both are worded in one place.
//
// no DOM: ./views.ts draws the card's parts, the two links as links, and the app draws the page's.
// nothing imported but a type, so every module that words a screen (./unit.ts, ./connect.ts,
// ./views.ts) and the app's pages can import from here.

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
 * it is a recommendation, as the page's questions below (`giftFaq`) say any program is, and the
 * sponsor decides the grant; elsewhere the organisation applies the gift to it.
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
 * the sentence naming the donee and the agreement after it, for a gift to `sponsor` that is
 * recommended for `org`, both as the card names them: the sponsor by its short name
 * (`sponsorShortName` above), the organisation by its legal name.
 */
export function donorTerms(sponsor: string, org: string): DonorTerms {
	return {
		lead:
			`Your donation is made to ${sponsor}, a US 501(c)(3) charity, as a recommendation for ${org}; ` +
			`${sponsor} makes the final decision and may grant it to another eligible charity. ` +
			`By making a donation to ${sponsor}, you agree to our `,
		terms: 'Terms of Service',
		join: ' and ',
		privacy: 'Privacy Policy',
		end: '.'
	};
}

/** a run of an answer's words: plain, or a link that opens in a tab of its own. */
export type GiftFaqRun = string | { readonly text: string; readonly href: string };

/** one question about a sponsored gift, and its answer as runs. */
export type GiftFaqItem = { readonly question: string; readonly answer: readonly GiftFaqRun[] };

/** the questions a page holding a sponsored form answers, under their heading. */
export type GiftFaq = { readonly heading: string; readonly items: readonly GiftFaqItem[] };

/**
 * the "How your gift works" questions on a page whose form `config` is, null where it has no
 * sponsor. the sponsor is named by its short name and its EIN, the organisation by its legal name,
 * as `donorTerms` above names them, and the last answer opens with the deductibility statement the
 * card states. "Terms of Service" in the second answer is a link to the sponsor's terms.
 */
export function giftFaq(
	config: Pick<FormConfig, 'orgLegalName' | 'deductibilityStatement' | 'sponsor'>
): GiftFaq | null {
	const sponsor = config.sponsor;
	if (sponsor === undefined) return null;
	const name = sponsorShortName(sponsor.legalName);
	return {
		heading: 'How your gift works',
		items: [
			{
				question: 'Who receives my donation?',
				answer: [
					`Your donation is made to ${name} (EIN ${sponsor.ein}), a tax-exempt US 501(c)(3) charity, ` +
						`with your recommendation that it be granted to ${config.orgLegalName} as unrestricted funds.`
				]
			},
			{
				question: 'Who decides where it goes?',
				answer: [
					`${name} has exclusive legal control over your donation and makes the final decision on grants. ` +
						`It may select another eligible charity to receive the grant, as ${name}’s `,
					{ text: 'Terms of Service', href: sponsor.termsUrl },
					' explain.'
				]
			},
			{
				question: 'What if I pick a program or add a note?',
				answer: [
					'Any program, fund, designation or restriction you choose is treated as a recommendation only.'
				]
			},
			{
				question: 'Is my donation tax-deductible?',
				answer: [`${config.deductibilityStatement} Check with your tax advisor, as rules vary.`]
			}
		]
	};
}
