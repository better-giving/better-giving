import { sponsorShortName } from '@better-giving/form/terms';
import type { FormConfig, Sponsor } from '@better-giving/form/v1';

// a fiscal sponsor's donor terms, as a page holding its form states them: the line right under the
// form (./donate-form.tsx) and the "How your gift works" questions (./sections/gift-faq.tsx). the
// form itself states none of it, so a hosted form and a self-hosted one are the same card, and a
// page whose form has no sponsor states none of it either.
//
// the words are the ones the sponsor's own donation page (https://better.giving/donate/<id>) shows
// its donors, kept to the letter so a donor reads one set of terms on both. a wording is changed
// there first and followed here.

/** a run of words: plain, or a link that opens in a tab of its own. */
export type GiftRun = string | { readonly text: string; readonly href: string };

/** what the terms are worded from. */
type Terms = Pick<FormConfig, 'orgLegalName' | 'deductibilityStatement' | 'sponsor'>;

/**
 * the line under the form `config` is, null where it has no sponsor. it opens with the config's
 * deductibility statement, which no screen of the form draws, and links the sponsor's two documents.
 */
export function giftAgreement(config: Terms): readonly GiftRun[] | null {
	const sponsor = config.sponsor;
	if (sponsor === undefined) return null;
	const name = sponsorShortName(sponsor.legalName);
	const org = config.orgLegalName;
	return [
		`${config.deductibilityStatement} Your donation is made to ${name}, a tax-exempt US 501(c)(3) ` +
			`charity that grants unrestricted funds to ${org} on your behalf. As a legal matter, ${name} ` +
			`must provide any donations to ${org} on an unrestricted basis, regardless of any ` +
			`designations or restrictions made by you. By making a donation to ${name}, you agree to our `,
		{ text: 'Terms of Service', href: sponsor.termsUrl },
		', ',
		{ text: 'Privacy Policy', href: sponsor.privacyUrl },
		'.'
	];
}

/** one question about a sponsored gift, and its answer's paragraphs. */
export type GiftFaqItem = {
	readonly question: string;
	readonly answer: readonly (readonly GiftRun[])[];
};

/** the questions a page holding a sponsored form answers, under their heading. */
export type GiftFaq = { readonly heading: string; readonly items: readonly GiftFaqItem[] };

/**
 * the "How your gift works" questions on a page whose form `config` is, null where it has no
 * sponsor. the sponsor's own page answers more: its accounts, its charges and gifts by check, none
 * of which a page of the organisation's offers.
 */
export function giftFaq(config: { readonly sponsor?: Sponsor | undefined }): GiftFaq | null {
	const sponsor = config.sponsor;
	if (sponsor === undefined) return null;
	const name = sponsorShortName(sponsor.legalName);
	return {
		heading: 'How your gift works',
		items: [
			{
				question: 'How does my donation work to benefit nonprofits?',
				answer: [
					[
						`${name} handles all donation processing and reporting, and grants your donation to the ` +
							'nonprofit you selected. In rare cases, such as a nonprofit losing its charity status, ' +
							`${name} may grant it to another eligible charity instead, as `,
						{ text: 'our Terms', href: sponsor.termsUrl },
						' explain.'
					]
				]
			},
			{
				question: 'Can I receive a tax receipt?',
				answer: [
					['Yes! We will email you a tax receipt immediately after your donation.'],
					[
						'To ensure deductibility, please check with your tax advisor, as rules vary by country and state.'
					]
				]
			}
		]
	};
}
