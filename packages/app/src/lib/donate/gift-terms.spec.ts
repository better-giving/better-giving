import { describe, expect, it } from 'vitest';
import { giftAgreement, giftFaq } from './gift-terms';

// the words are written out here rather than taken from ./gift-terms.ts, so a change to the
// sponsor's wording is a change this file has to see. they are the ones on the sponsor's own
// donation page.

const UNSPONSORED = {
	orgLegalName: 'Northside Neighbors',
	deductibilityStatement: 'Northside Neighbors is a 501(c)(3). Your gift is tax-deductible.'
} as const;

const SPONSORED = {
	orgLegalName: 'Northside Neighbors',
	deductibilityStatement:
		'100% of your donation is tax-deductible to the extent allowed by US law.',
	sponsor: {
		legalName: 'Better Giving, Inc.',
		ein: '87-3758939',
		termsUrl: 'https://sponsor.example/terms-of-use/',
		privacyUrl: 'https://sponsor.example/privacy-policy/'
	}
} as const;

describe('the line under a sponsored form', () => {
	it('says nothing under a form with no sponsor', () => {
		expect(giftAgreement(UNSPONSORED)).toBeNull();
	});

	it('names who the donation is made to and who it is for, and links the sponsor’s two documents', () => {
		expect(giftAgreement(SPONSORED)).toEqual([
			'100% of your donation is tax-deductible to the extent allowed by US law. Your donation is made to Better Giving, a tax-exempt US 501(c)(3) charity that grants unrestricted funds to Northside Neighbors on your behalf. As a legal matter, Better Giving must provide any donations to Northside Neighbors on an unrestricted basis, regardless of any designations or restrictions made by you. By making a donation to Better Giving, you agree to our ',
			{ text: 'Terms of Service', href: 'https://sponsor.example/terms-of-use/' },
			', ',
			{ text: 'Privacy Policy', href: 'https://sponsor.example/privacy-policy/' },
			'.'
		]);
	});
});

describe('how a sponsored gift works', () => {
	it('is asked nothing of a form with no sponsor', () => {
		expect(giftFaq({})).toBeNull();
	});

	it('answers two questions, naming the sponsor by its short name', () => {
		expect(giftFaq(SPONSORED)).toEqual({
			heading: 'How your gift works',
			items: [
				{
					question: 'How does my donation work to benefit nonprofits?',
					answer: [
						[
							'Better Giving handles all donation processing and reporting, and grants your donation to the nonprofit you selected. In rare cases, such as a nonprofit losing its charity status, Better Giving may grant it to another eligible charity instead, as ',
							{ text: 'our Terms', href: 'https://sponsor.example/terms-of-use/' },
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
		});
	});
});
