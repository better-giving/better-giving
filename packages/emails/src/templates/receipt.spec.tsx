import { describe, expect, it } from 'vitest';
import { renderEmail } from '../render';
import * as receipt from './receipt';
import type { GoodsOrServices, ReceiptContribution, ReceiptData, ReceiptOrg } from './receipt';

// pure, so every case here is an object literal and there is no database anywhere in the
// file — which is the property that makes a receipt reproducible in the first place.

const ORG: ReceiptOrg = {
	legalName: 'Hope Foundation',
	taxId: '12-3456789',
	addressLine1: '1 Charity Way',
	addressLine2: null,
	city: 'Springfield',
	region: 'IL',
	postalCode: '62701',
	country: 'United States'
};

const ID = '01a2b300-4c1e-7d52-9a36-5f0c81e2b7d4';
const GIFT_PAGE = 'https://giving.example.org/gift/7Qk3-mVx9Lr2NpA4';

const CONTRIBUTION: ReceiptContribution = {
	totalMinor: 10_000,
	coveredFeeMinor: 0,
	nonDeductibleMinor: 0,
	currency: 'USD',
	receivedAt: new Date('2026-01-05T12:00:00Z')
};

/** $50 chosen with $1.81 added on top — the gift whose total is not the amount the donor picked. */
const COVERED: ReceiptContribution = { ...CONTRIBUTION, totalMinor: 5_181, coveredFeeMinor: 181 };

function data(overrides: Partial<ReceiptData> = {}): ReceiptData {
	return {
		org: ORG,
		transactionId: ID,
		donorName: 'Ada Lovelace',
		donorAddress: null,
		// the charity has written nothing. every case about its message states its own.
		message: null,
		contribution: CONTRIBUTION,
		goodsOrServices: { kind: 'none' },
		// the ordinary gift: given for nobody, recorded against no cause, and not in crypto.
		tribute: null,
		program: null,
		crypto: null,
		...overrides
	};
}

/** renders both arms. */
function rendered(overrides: Partial<ReceiptData> = {}) {
	return renderEmail(receipt.template(data(overrides)));
}

/** what a reader of the HTML arm sees, a line for each paragraph, heading and break. */
function linesShown(html: string): string[] {
	return html
		.slice(html.indexOf('<body'))
		.replace(/<br\/>|<\/p>|<\/h2>/g, '\n')
		.replace(/<!--[\s\S]*?-->|<[^>]*>/g, '')
		.replaceAll('&#x27;', "'")
		.replaceAll('&lt;', '<')
		.replaceAll('&gt;', '>')
		.replaceAll('&amp;', '&')
		.split('\n')
		.filter((line) => line !== '');
}

/** the text arm's lines, without the rules that stand in for the other arm's lines and sizes. */
function linesWritten(text: string): string[] {
	return text.split('\n').filter((line) => line !== '' && !/^-+$/.test(line));
}

/** every case must hold in both arms — a claim about the text alone proves half a message. */
async function arms(overrides: Partial<ReceiptData> = {}): Promise<string[][]> {
	const message = await rendered(overrides);
	return [linesWritten(message.text), linesShown(message.html)];
}

describe('receipt.template — what every receipt carries', () => {
	/**
	 * the record from its title down, line for line. a receipt missing the legal name, the amount,
	 * the date or the goods-or-services sentence is not a receipt, and the EIN and the address are
	 * what a donor checks the charity by.
	 */
	it('states the gift line by line, in one order, in both arms', async () => {
		for (const lines of await arms()) {
			expect(lines.slice(lines.indexOf('Your donation receipt'))).toEqual([
				'Your donation receipt',
				'Date: January 5, 2026',
				`Transaction ID: ${ID}`,
				'Issued by: Hope Foundation',
				'EIN: 12-3456789',
				'Address: 1 Charity Way, Springfield, IL 62701, United States',
				'Donor: Ada Lovelace',
				'Amount: 100.00 USD',
				'No goods or services were provided to you in exchange for this contribution. ' +
					'Please keep this receipt with your tax records.'
			]);
		}
	});

	/** the fullest receipt, because an arm that drops a line drops it for half of the readers. */
	it('says the same in both arms', async () => {
		const message = await rendered({
			org: { ...ORG, addressLine2: 'Suite 4' },
			donorAddress: {
				street: '410 Congress Ave',
				city: 'Austin',
				state: 'TX',
				postalCode: '78701',
				country: 'United States'
			},
			message: 'Thank you for the well.\nIt opens in March.\n\nCome and see it.',
			contribution: {
				...CONTRIBUTION,
				totalMinor: 20_629,
				coveredFeeMinor: 629,
				nonDeductibleMinor: 6_000
			},
			goodsOrServices: { kind: 'provided', description: 'two gala tickets' },
			tribute: { label: 'In memory of', honoree: 'Margaret Chen' },
			program: 'Clean water',
			giftPageUrl: GIFT_PAGE,
			repeats: 'monthly'
		});
		const written = linesWritten(message.text.replaceAll(`: ${GIFT_PAGE}`, '.')).map((line) =>
			line === 'IMPORTANT FOR YOUR TAX RETURN' ? 'Important for your tax return' : line
		);
		expect(linesShown(message.html)).toEqual(written);
		expect(written).toContain('Donor address: 410 Congress Ave, Austin, TX 78701, United States');
		expect(written).toContain('Dedication: In memory of Margaret Chen');
		expect(written).toContain('Program: Clean water');
		expect(written).toContain(
			'Address: 1 Charity Way, Suite 4, Springfield, IL 62701, United States'
		);
	});

	it('prints the donor address right after Donor in both arms when provided', async () => {
		for (const lines of await arms({
			donorAddress: {
				street: ' 410 Congress Ave ',
				city: 'Austin',
				state: 'TX',
				postalCode: '78701',
				country: ' United States '
			}
		})) {
			const at = lines.indexOf('Donor: Ada Lovelace');
			expect(lines.slice(at, at + 2)).toEqual([
				'Donor: Ada Lovelace',
				'Donor address: 410 Congress Ave, Austin, TX 78701, United States'
			]);
		}
	});

	it('omits the donor address when every part is null or blank', async () => {
		for (const lines of await arms({
			donorAddress: {
				street: '   ',
				city: null,
				state: '',
				postalCode: null,
				country: ' '
			}
		})) {
			expect(lines.join('\n')).not.toContain('Donor address');
		}
	});

	it('leaves out the lines a gift has nothing for', async () => {
		for (const lines of await arms({ donorName: null })) {
			expect(lines[0]).toBe('Hello,');
			expect(lines.join('\n')).not.toMatch(/Donor:|Dedication|Program|null/);
		}
	});

	// the parts plenty of countries do not have.
	it('writes an address with no region or postcode without a gap', async () => {
		for (const lines of await arms({ org: { ...ORG, region: null, postalCode: null } })) {
			expect(lines).toContain('Address: 1 Charity Way, Springfield, United States');
		}
	});

	it('names the organization in the subject', async () => {
		expect((await rendered()).subject).toBe('Your donation receipt from Hope Foundation');
	});

	/**
	 * the first name and nothing else, because that is what a greeting is. `donorName` is one
	 * unstructured string, which the caller allows to arrive untrimmed.
	 */
	it.each([
		{ shape: 'a first and family name', donorName: 'Ada Lovelace' },
		{ shape: 'a single token', donorName: 'Ada' },
		{ shape: 'an untrimmed name', donorName: '  Ada Lovelace ' }
	])('greets $shape by its first token', async ({ donorName }) => {
		for (const lines of await arms({ donorName })) expect(lines[0]).toBe('Dear Ada,');
	});

	/** a name is whatever was typed into a public form, and a message whatever staff wrote. */
	it('escapes what people typed', async () => {
		const { html, text } = await rendered({
			org: { ...ORG, legalName: 'Smith & Sons <Trust>' },
			donorName: '<script>alert(1)</script>',
			message: 'Come <b>soon</b>',
			goodsOrServices: { kind: 'provided', description: '<i>two</i> tickets' },
			contribution: { ...CONTRIBUTION, nonDeductibleMinor: 4_000 }
		});
		for (const raw of ['<script>', '<b>', '<i>', 'Sons <Trust>']) expect(html).not.toContain(raw);
		expect(html).toContain('Smith &amp; Sons &lt;Trust&gt;');
		expect(text).toContain('Smith & Sons <Trust>');
	});
});

describe('receipt.template — the letter over the record', () => {
	const STANDARD =
		'Thank you for your gift to Hope Foundation. Your support is what makes our work possible.';

	it('thanks the donor and is signed with the charity’s name', async () => {
		for (const lines of await arms()) {
			expect(lines.slice(0, lines.indexOf('Your donation receipt'))).toEqual([
				'Dear Ada,',
				STANDARD,
				'Warm regards,',
				'Hope Foundation'
			]);
		}
	});

	it('ends the thank-you once where the charity’s name ends in a full stop', async () => {
		for (const lines of await arms({ org: { ...ORG, legalName: 'Hope Foundation Inc.' } })) {
			expect(lines).toContain(
				'Thank you for your gift to Hope Foundation Inc. Your support is what makes our work possible.'
			);
		}
	});

	it('says the charity’s own message in place of the standard thank-you', async () => {
		const message = 'Forty families eat from this garden.\nCome in March.\n\nThe soup is on us.';
		for (const lines of await arms({ message })) {
			expect(lines.slice(0, lines.indexOf('Your donation receipt'))).toEqual([
				'Dear Ada,',
				'Forty families eat from this garden.',
				'Come in March.',
				'The soup is on us.',
				'Warm regards,',
				'Hope Foundation'
			]);
		}
	});

	it('starts a paragraph of the message at a blank line and nowhere else', async () => {
		const { html, text } = await rendered({ message: 'One.\nStill one.\n\nTwo.' });
		expect(html).toMatch(/<p[^>]*>One\.<br\/>Still one\.<\/p><p[^>]*>Two\.<\/p>/);
		expect(text).toContain('\n\nOne.\nStill one.\n\nTwo.\n\n');
	});

	it('links the donor’s gift page for their employer’s match, and says nothing of one without it', async () => {
		const { html, text } = await rendered({ giftPageUrl: GIFT_PAGE });
		const sentence =
			'Does your employer match gifts? Everything their giving portal will ask for, including ' +
			"our legal name, EIN and address and this gift's date and amount, is on your gift page";
		expect(text).toContain(`${sentence}: ${GIFT_PAGE}\n`);
		expect(linesShown(html)).toContain(`${sentence}.`);
		expect(html).toMatch(new RegExp(`<a href="${GIFT_PAGE}"[^>]*>gift page</a>`));

		for (const lines of await arms()) expect(lines.join('\n')).not.toContain('employer');
	});

	it.each(['monthly', 'yearly'] as const)(
		'links the page a donor cancels their %s gift on',
		async (repeats) => {
			const { html, text } = await rendered({ giftPageUrl: GIFT_PAGE, repeats });
			const sentence = `To see or cancel your ${repeats} gift, open your gift page`;
			expect(text).toContain(`\n\n${sentence}: ${GIFT_PAGE}\n\n`);
			expect(linesShown(html)).toContain(`${sentence}.`);
			expect(html).toMatch(
				new RegExp(`${repeats} gift, open your[^.]*<a href="${GIFT_PAGE}"[^>]*>gift page</a>`)
			);
		}
	);

	it('says nothing of a cancel on a one-time gift, nor where there is no page to cancel on', async () => {
		for (const over of [{ giftPageUrl: GIFT_PAGE }, { repeats: 'monthly' }] as const) {
			for (const lines of await arms(over)) expect(lines.join('\n')).not.toContain('cancel');
		}
	});
});

describe('receipt.template — a covered processing fee', () => {
	it('states the donation and the fee over the total they add up to', async () => {
		for (const lines of await arms({ contribution: COVERED })) {
			const at = lines.indexOf('Donation: 50.00 USD');
			expect(lines.slice(at, at + 3)).toEqual([
				'Donation: 50.00 USD',
				'Covered processing fee: 1.81 USD',
				'Total: 51.81 USD'
			]);
			expect(lines.join('\n')).not.toContain('Amount');
		}
	});
});

describe('receipt.template — the goods-or-services statement', () => {
	it.each([
		{
			branch: 'nothing was provided',
			goods: { kind: 'none' } as GoodsOrServices,
			says: 'No goods or services were provided to you in exchange for this contribution.'
		},
		{
			branch: 'the only benefits were intangible and religious',
			goods: { kind: 'intangible_religious' } as GoodsOrServices,
			says: 'The only benefits you received in exchange for this contribution were intangible religious benefits.'
		}
	])('closes on its sentence when $branch', async ({ goods, says }) => {
		for (const lines of await arms({ goodsOrServices: goods })) {
			expect(lines.at(-1)).toBe(`${says} Please keep this receipt with your tax records.`);
			expect(lines.join('\n')).not.toContain('Estimated fair market value');
		}
	});

	/** the description and good-faith estimate IRS Publication 1771 asks for, each said once. */
	it('states what was provided and its value right after the total', async () => {
		for (const lines of await arms({
			goodsOrServices: { kind: 'provided', description: 'two gala tickets' },
			contribution: { ...COVERED, nonDeductibleMinor: 4_000 }
		})) {
			expect(lines.slice(lines.indexOf('Total: 51.81 USD') + 1)).toEqual([
				'You received in exchange: two gala tickets',
				'Estimated fair market value: 40.00 USD',
				'Please keep this receipt with your tax records.'
			]);
		}
	});
});

describe('receipt.template — the §6115 quid pro quo disclosure', () => {
	const TICKETS: GoodsOrServices = { kind: 'provided', description: 'a gala ticket' };
	const DISCLOSURE =
		'The amount of your contribution that is deductible for federal income tax purposes is ' +
		'limited to the excess of the money you contributed over the value of the goods and ' +
		'services we provided to you.';

	/**
	 * it triggers on the gross payment, covered fee included, and not on the deductible part — a $90
	 * dinner ticket worth $60 is a $90 payment, so it discloses even though only $30 of it is a
	 * contribution. "in a manner likely to come to the attention of the donor" is the statutory
	 * standard, so it stands under a heading of its own and not in the closing line.
	 */
	it('discloses under its own heading on a quid pro quo payment over $75', async () => {
		const over = {
			goodsOrServices: TICKETS,
			contribution: {
				...CONTRIBUTION,
				totalMinor: 7_600,
				coveredFeeMinor: 200,
				nonDeductibleMinor: 6_000
			}
		};
		for (const lines of await arms(over)) {
			const at = lines.indexOf(DISCLOSURE);
			expect(at).toBeGreaterThan(-1);
			expect(lines[at - 1]?.toLowerCase()).toBe('important for your tax return');
		}
		const { text, html } = await rendered(over);
		expect(text).toContain('IMPORTANT FOR YOUR TAX RETURN');
		expect(html).toMatch(/<h2[^>]*>Important for your tax return<\/h2>/);
	});

	// over, not at: a payment of exactly $75.00 does not trigger it.
	it('does not disclose at exactly $75', async () => {
		for (const lines of await arms({
			goodsOrServices: TICKETS,
			contribution: { ...CONTRIBUTION, totalMinor: 7_500, nonDeductibleMinor: 4_000 }
		})) {
			expect(lines).not.toContain(DISCLOSURE);
		}
	});

	/**
	 * a gift with nothing given back is not a quid pro quo contribution at any size, and
	 * neither is one whose only benefit was intangible and religious — §6115 excepts it by
	 * name. printing the disclosure on either would tell a donor their deduction is limited
	 * when it is not.
	 */
	it.each([
		{ branch: 'nothing was provided', goods: { kind: 'none' } as GoodsOrServices },
		{
			branch: 'intangible religious benefits',
			goods: { kind: 'intangible_religious' } as GoodsOrServices
		}
	])('does not disclose on a large gift when $branch', async ({ goods }) => {
		for (const lines of await arms({
			goodsOrServices: goods,
			contribution: { ...CONTRIBUTION, totalMinor: 500_000 }
		})) {
			expect(lines).not.toContain(DISCLOSURE);
		}
	});
});

describe('receipt.template — a gift that was not money', () => {
	const ETHER = {
		coinName: 'Ethereum (Base)',
		network: 'Base',
		coinAmount: '0.041872539016482113'
	} as const;
	const ETHER_WORTH: ReceiptContribution = { ...CONTRIBUTION, totalMinor: 13_840 };

	it('states the coins, their network and their approximate dollar value', async () => {
		const gift = { crypto: ETHER, contribution: ETHER_WORTH };
		for (const lines of await arms(gift)) {
			const at = lines.indexOf('Amount: 0.041873 Ethereum on Base');
			expect(at).toBeGreaterThan(-1);
			expect(lines[at + 1]).toBe('approx. 138.40 USD');
		}
	});

	it.each([
		['the coin’s name doesn’t say it', 'Bitcoin', 'Bitcoin'],
		['the payment names none', 'Bitcoin', null]
	])('names no network where %s', async (_, coinName, network) => {
		for (const lines of await arms({
			crypto: { coinName, network, coinAmount: '0.0021' },
			contribution: { ...CONTRIBUTION, totalMinor: 18_000 }
		})) {
			expect(lines).toContain('Amount: 0.0021 Bitcoin');
		}
	});

	/** the coins arrive as one sum, so a split of their value would be two made-up figures. */
	it('never splits a covered fee out of crypto', async () => {
		for (const lines of await arms({
			crypto: ETHER,
			contribution: { ...ETHER_WORTH, coveredFeeMinor: 140 }
		})) {
			expect(lines).toContain('approx. 138.40 USD');
			expect(lines.join('\n')).not.toContain('processing fee');
		}
	});

	it('states shares, the value staff recorded for them, and the day they arrived', async () => {
		const gift = {
			pledge: { method: 'stock', ticker: 'AAPL', shares: '1200' },
			contribution: { ...CONTRIBUTION, totalMinor: 951_240 },
			giftPageUrl: GIFT_PAGE
		} as const;
		for (const lines of await arms(gift)) {
			expect(lines).toContain('Date received: January 5, 2026');
			const at = lines.indexOf('Amount: 1,200 shares of AAPL');
			expect(at).toBeGreaterThan(-1);
			expect(lines[at + 1]).toBe('approx. 9,512.40 USD');
			expect(lines.join('\n')).toContain('Does your employer match gifts?');
		}
	});

	it.each([
		['12.345678', 'Amount: 12.345678 shares of AAPL'],
		['1', 'Amount: 1 share of AAPL']
	])('states a count of %s as it was recorded', async (shares, says) => {
		for (const lines of await arms({ pledge: { method: 'stock', ticker: 'AAPL', shares } })) {
			expect(lines).toContain(says);
		}
	});
});

describe('receipt.template — a gift given from an IRA (QCD)', () => {
	it('says where the gift came from over its amount, and that nothing was given in return', async () => {
		for (const lines of await arms({ pledge: { method: 'ira_qcd' } })) {
			expect(lines).toContain('Date received: January 5, 2026');
			expect(lines.slice(lines.indexOf('Item: Donation from your IRA'))).toEqual([
				'Item: Donation from your IRA',
				'We received this gift from your IRA custodian on your behalf.',
				'Amount: 100.00 USD',
				'No goods or services were provided in return for this gift. ' +
					'Please keep this receipt with your tax records.'
			]);
		}
	});
});
