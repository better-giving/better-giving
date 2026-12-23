import { describe, expect, it } from 'vitest';
import { giftAgreement, giftFaq } from './gift-terms';

// the words are written out here rather than taken from ./gift-terms.ts, so a change to the
// sponsor's wording is a change this file has to see.

const UNSPONSORED = {
	orgLegalName: 'Northside Neighbors',
	deductibilityStatement: 'Northside Neighbors is a 501(c)(3). Your gift is tax-deductible.'
} as const;

const SPONSORED = {
	orgLegalName: 'Northside Neighbors',
	deductibilityStatement: 'Better Giving is a 501(c)(3). Your gift is tax-deductible.',
	sponsor: {
		legalName: 'Better Giving, Inc.',
		ein: '87-3758939',
		termsUrl: 'https://sponsor.example/terms-of-use/',
		privacyUrl: 'https://sponsor.example/privacy-policy/'
	}
} as const;

describe('the agreement under a sponsored form', () => {
	it('names the sponsor as who the donation is made to, and links its two documents', () => {
		expect(giftAgreement(SPONSORED.sponsor)).toEqual([
			'By donating here, you make your donation to Better Giving and agree to its ',
			{ text: 'Terms of Service', href: 'https://sponsor.example/terms-of-use/' },
			' and ',
			{ text: 'Privacy Policy', href: 'https://sponsor.example/privacy-policy/' },
			'.'
		]);
	});
});

describe('how a sponsored gift works', () => {
	it('is asked nothing of a form with no sponsor', () => {
		expect(giftFaq(UNSPONSORED)).toBeNull();
	});

	it('answers four questions, naming the sponsor by its short name and its EIN', () => {
		expect(giftFaq(SPONSORED)).toEqual({
			heading: 'How your gift works',
			items: [
				{
					question: 'Who receives my donation?',
					answer: [
						'Your donation is made to Better Giving (EIN 87-3758939), a tax-exempt US 501(c)(3) charity, with your recommendation that it be granted to Northside Neighbors as unrestricted funds.'
					]
				},
				{
					question: 'Who decides where it goes?',
					answer: [
						'Better Giving has exclusive legal control over your donation and makes the final decision on grants. It may select another eligible charity to receive the grant, as Better Giving’s ',
						{ text: 'Terms of Service', href: 'https://sponsor.example/terms-of-use/' },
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
					answer: [
						'Better Giving is a 501(c)(3). Your gift is tax-deductible. Check with your tax advisor, as rules vary.'
					]
				}
			]
		});
	});
});
