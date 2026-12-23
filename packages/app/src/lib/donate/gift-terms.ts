import { sponsorShortName } from '@better-giving/form/terms';
import type { FormConfig, Sponsor } from '@better-giving/form/v1';

// a fiscal sponsor's donor terms, as a page holding its form states them: the agreement right under
// the form (./donate-form.tsx) and the "How your gift works" questions
// (./sections/gift-faq.tsx). the form itself states none of it, so a hosted form and a self-hosted
// one are the same card, and a page whose form has no sponsor states none of it either.
//
// the words are the sponsor's legal position and are not reworded per page. they say the grant to
// the organisation is the donor's recommendation and the sponsor's decision, and never that the
// sponsor must or will pay it: a promise to pay one organisation is what would take the decision
// away from the sponsor.

/** a run of words: plain, or a link that opens in a tab of its own. */
export type GiftRun = string | { readonly text: string; readonly href: string };

/**
 * the donor's agreement to `sponsor`'s terms and privacy policy, both linked. it says the donation
 * itself is made to the sponsor, since "your contribution" to it on the form is the optional one.
 */
export function giftAgreement(sponsor: Sponsor): readonly GiftRun[] {
	return [
		`By donating here, you make your donation to ${sponsorShortName(sponsor.legalName)} and agree to its `,
		{ text: 'Terms of Service', href: sponsor.termsUrl },
		' and ',
		{ text: 'Privacy Policy', href: sponsor.privacyUrl },
		'.'
	];
}

/** one question about a sponsored gift, and its answer as runs. */
export type GiftFaqItem = { readonly question: string; readonly answer: readonly GiftRun[] };

/** the questions a page holding a sponsored form answers, under their heading. */
export type GiftFaq = { readonly heading: string; readonly items: readonly GiftFaqItem[] };

/**
 * the "How your gift works" questions on a page whose form `config` is, null where it has no
 * sponsor. the sponsor is named by its short name and its EIN, the organisation by its legal name,
 * and the last answer opens with the config's deductibility statement. "Terms of Service" in the
 * second answer is a link to the sponsor's terms.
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
