import { describe, expect, it } from 'vitest';
import { renderEmail } from '../render';
import * as matchPack from './match-pack';
import type { MatchPackData } from './match-pack';
import type { MatchSponsor } from './match-sponsor';

// pure, the same as the receipt: object literals in, a message out, no database in the file.

const URL = 'https://giving.example.org/gift/7Qk3-mVx9Lr2NpA4';

const SPONSOR: MatchSponsor = {
	legalName: 'Better Giving, Inc.',
	shortName: 'Better Giving',
	ein: '87-3758939',
	address: '18 Cottekill Rd, Rosendale, NY 12472',
	giftId: 'don_1',
	beneficiary: 'Greenfield Community Food Bank, Inc.'
};

const NOTE =
	'Better Giving, Inc. is the US 501(c)(3) that received your gift and issued your receipt, then ' +
	'grants it on to Greenfield Community Food Bank, Inc. Wherever the form asks which charity you ' +
	"gave to, use Better Giving's details above. That's the record an employer verifies against. A " +
	'match Northwind Logistics sends reaches Greenfield Community Food Bank, Inc. the same way, ' +
	'through Better Giving.';

function data(overrides: Partial<MatchPackData> = {}): MatchPackData {
	return {
		donorName: 'Maya Reyes',
		employer: 'Northwind Logistics',
		filer: {
			legalName: 'Greenfield Community Food Bank, Inc.',
			ein: '84-2761093',
			address: '1250 Mill Street, Suite 200, Cincinnati, OH 45202, United States'
		},
		amountMinor: 15_000,
		givenMinor: 15_000,
		currency: 'USD',
		givenAt: new Date('2026-11-12T15:00:00Z'),
		receiptSentAt: new Date('2026-11-12T15:01:00Z'),
		giftPageUrl: URL,
		reminds: true,
		...overrides
	};
}

/** renders, and hands back both arms. */
async function arms(overrides: Partial<MatchPackData> = {}): Promise<[text: string, html: string]> {
	const message = await renderEmail(matchPack.template(data(overrides)));
	return [message.text, message.html];
}

describe('matchPack.template — the details a donor files with their employer', () => {
	it('asks the employer by name in the subject', () => {
		expect(matchPack.template(data()).subject).toBe(
			'Details to ask Northwind Logistics to match your gift'
		);
	});

	it('says what it says in the order the copy settles, in both arms', async () => {
		const [text, html] = await arms();
		const sentences = [
			'Details to ask Northwind Logistics to match your gift',
			'Dear Maya,',
			'Thank you for naming your employer. If Northwind Logistics matches gifts, you claim the ' +
				'match yourself through its giving portal.',
			'Here is what the portal will ask for:',
			'When you have filed, mark it on your gift page so we stop reminding you:',
			'We will remind you once, in three days, if it isn'
		];
		for (const arm of [text, html]) {
			let from = -1;
			for (const sentence of sentences) {
				const at = arm.indexOf(sentence, from + 1);
				expect(at, sentence).toBeGreaterThan(from);
				from = at;
			}
		}
		expect(text).toContain(
			"We can't say whether it matches or how much; its portal or HR team can."
		);
		expect(text).toContain(`so we stop reminding you: ${URL}`);
		expect(html).toContain(`<a href="${URL}"`);
	});

	it('promises no reminder, and asks to mark the gift filed, where none will be sent', async () => {
		const [text, html] = await arms({ reminds: false });
		for (const arm of [text, html]) {
			expect(arm).not.toMatch(/remind/i);
			expect(arm).toContain('When you have filed, mark it on your gift page:');
		}
		expect(text).toContain(`mark it on your gift page: ${URL}`);
	});

	it('states the filing details with the nonprofit as the filer, in both arms', async () => {
		const [text, html] = await arms();
		expect(text).toContain('Nonprofit    Greenfield Community Food Bank, Inc.');
		expect(text).toContain('EIN          84-2761093');
		expect(text).toContain(
			'Address      1250 Mill Street, Suite 200, Cincinnati, OH 45202, United States'
		);
		expect(text).toContain('Gift amount  USD 150.00');
		expect(text).toContain('Gift date    November 12, 2026');
		expect(text).toContain('Receipt      Emailed to you on November 12, 2026');
		for (const label of ['Nonprofit', 'EIN', 'Address', 'Gift amount', 'Gift date', 'Receipt']) {
			expect(html).toContain(`>${label}</td>`);
		}
		expect(html).toContain('<strong>USD 150.00</strong>');
	});

	/**
	 * the frame (u0iJjljOBA) sets every label on one line and at the top of its row, so a value that
	 * wraps — the legal name, the address — hangs under its label rather than centring against it.
	 */
	it('keeps each label on one line, at the top of its row', async () => {
		const [, html] = await arms();
		const label = /<td style="([^"]*)">Gift amount<\/td>/.exec(html);
		expect(label?.[1]).toContain('white-space:nowrap');
		expect(label?.[1]).toContain('vertical-align:top');
		const value = /<td style="([^"]*)">1250 Mill Street/.exec(html);
		expect(value?.[1]).toContain('vertical-align:top');
	});

	/** the receipt states what was given, so a figure below it says why, in its own row. */
	it('states what is left after refunds beside what was given, in both arms', async () => {
		const [text, html] = await arms({ amountMinor: 10_000, givenMinor: 15_000 });
		expect(text).toContain('Gift amount  USD 100.00 after refunds, of USD 150.00 given');
		expect(html).toContain('<strong>USD 100.00 after refunds, of USD 150.00 given</strong>');
	});

	/** never invent an address: a profile without one drops the row in both arms. */
	it('leaves the address row out when the profile holds no mailing address', async () => {
		const [text, html] = await arms({ filer: { ...data().filer, address: null } });
		for (const arm of [text, html]) {
			expect(arm).not.toContain('Address');
			expect(arm).toContain('84-2761093');
			expect(arm).toContain('USD 150.00');
		}
	});

	it('leaves the receipt row out when no receipt has gone out', async () => {
		for (const arm of await arms({ receiptSentAt: null })) {
			expect(arm).not.toContain('Emailed to you');
			expect(arm).toContain('November 12, 2026');
		}
	});

	it('escapes the employer the donor typed', async () => {
		const [, html] = await arms({ employer: '<img src=x onerror=alert(1)> & Co' });
		expect(html).not.toContain('<img');
		expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; Co');
	});

	it('keeps line breaks out of the subject and the body', async () => {
		const employer = 'Northwind\r\nBcc: everyone@example.org\nLogistics';
		const message = await renderEmail(matchPack.template(data({ employer })));
		expect(message.subject).toBe(
			'Details to ask Northwind Bcc: everyone@example.org Logistics to match your gift'
		);
		expect(message.subject).not.toMatch(/[\r\n]/);
		expect(message.text).toContain('If Northwind Bcc: everyone@example.org Logistics matches');
	});

	it('cuts the employer at 60 characters in the subject and 200 in the body', async () => {
		const employer = `${'A'.repeat(250)}Z`;
		const message = await renderEmail(matchPack.template(data({ employer })));
		expect(message.subject).toBe(`Details to ask ${'A'.repeat(59)}… to match your gift`);
		expect(message.text).toContain(`If ${'A'.repeat(199)}… matches gifts`);
		expect(message.html).not.toContain('Z');
	});

	/**
	 * only the employer's own portal knows; a mail that guessed would be quoted back. read off the
	 * text arm, which carries every sentence the html arm does and none of its markup.
	 */
	it.each(['ratio', 'deadline', '%', 'up to', 'double'])('never says "%s"', async (word) => {
		const [text] = await arms();
		expect(text.toLowerCase()).not.toContain(word);
	});
});

describe('matchPack.template on a sponsored gift', () => {
	it('files under the sponsor, with the nonprofit as the grant’s beneficiary, in both arms', async () => {
		const [text, html] = await arms({ filer: SPONSOR, receiptSentAt: null });

		expect(text).toContain(
			[
				'Organization legal name  Better Giving, Inc.',
				'EIN                      87-3758939',
				'Organization address     18 Cottekill Rd, Rosendale, NY 12472',
				'Grant beneficiary        Greenfield Community Food Bank, Inc.',
				'Gift amount              USD 150.00',
				'Gift date                November 12, 2026',
				'',
				NOTE
			].join('\n')
		);
		for (const value of [SPONSOR.legalName, SPONSOR.ein, SPONSOR.address, SPONSOR.beneficiary]) {
			expect(html).toContain(`>${value}</td>`);
		}
		expect(html).toContain(NOTE.replaceAll("'", '&#x27;'));
	});

	it('says where an employer mails a check, naming the gift it is for, in both arms', async () => {
		const [text, html] = await arms({ filer: SPONSOR });

		expect(text).toContain(
			[
				'Make checks payable to  Better Giving, Inc.',
				'Mail to                 18 Cottekill Rd, Rosendale, NY 12472',
				'Reference               Donation don_1'
			].join('\n')
		);
		for (const arm of [text, html]) {
			expect(arm).toContain('If your employer sends the match directly');
			expect(arm).toContain('Donation don_1');
		}
	});

	it('says none of it on a gift paid straight to the nonprofit', async () => {
		for (const arm of await arms()) {
			expect(arm).not.toMatch(/beneficiary|501\(c\)\(3\)|sends the match directly|payable to/);
		}
	});
});
