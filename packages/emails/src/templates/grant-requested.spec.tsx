import { describe, expect, it } from 'vitest';
import { renderEmail } from '../render';
import { NOT_A_TAX_RECEIPT } from './grant';
import * as grantRequested from './grant-requested';
import type { GrantRequestedData } from './grant-requested';

// pure, the same as the receipt: object literals in, a message out, no database in the file.

function data(overrides: Partial<GrantRequestedData> = {}): GrantRequestedData {
	return {
		legalName: 'Hope Foundation',
		donorName: 'Ada Lovelace',
		amountMinor: 50_000,
		currency: 'USD',
		dedication: null,
		sponsor: null,
		...overrides
	};
}

/** renders, and hands back both arms. */
async function arms(overrides: Partial<GrantRequestedData> = {}): Promise<string[]> {
	const message = await renderEmail(grantRequested.template(data(overrides)));
	return [message.text, message.html];
}

describe('grantRequested.template — what the donor is told when their fund has the request', () => {
	it('says the request is on its way to the organisation', () => {
		expect(grantRequested.template(data()).subject).toBe(
			'Your grant request to Hope Foundation is on its way'
		);
	});

	it('names the amount, formatted, in both arms', async () => {
		for (const arm of await arms()) {
			expect(arm).toContain(
				'Your donor-advised fund has your request to give USD 500.00 to Hope Foundation.'
			);
		}
	});

	/** the fund pays on its own timing, and a donor left wondering whether to chase it will. */
	it('says the fund pays the organisation directly and nothing more is needed', async () => {
		for (const arm of await arms()) {
			expect(arm).toContain('Your fund pays Hope Foundation directly, usually within a few weeks.');
			expect(arm).toContain('There is nothing more you need to do.');
		}
	});

	/**
	 * the gift was deducted when the donor funded their account; a mail from the organisation that
	 * reads like a receipt is a second deduction somebody claims.
	 */
	it('says plainly it is not a tax receipt', async () => {
		for (const arm of await arms()) expect(arm).toContain(NOT_A_TAX_RECEIPT);
	});

	it('greets the donor as the receipt does, by the first token of an untrimmed name, and neutrally without one', async () => {
		for (const arm of await arms({ donorName: '  Ada Lovelace ' }))
			expect(arm).toContain('Dear Ada,');
		for (const arm of await arms({ donorName: null })) {
			expect(arm).toContain('Hello,');
			expect(arm).not.toContain('null');
		}
	});

	it('states the dedication when the gift has one, and nothing when it has none', async () => {
		for (const arm of await arms({
			dedication: { label: 'In memory of', honoree: 'Grace Hopper' }
		})) {
			expect(arm).toContain('The gift is in memory of Grace Hopper.');
		}
		for (const arm of await arms()) expect(arm).not.toContain('The gift is');
	});

	// a sponsored gift is a grant to the sponsor for the organisation: the fund pays the
	// sponsor under its EIN, and the mail never says the organisation is paid.
	describe('on a sponsored gift', () => {
		const SPONSOR = { legalName: 'Better Giving', ein: '87-3758939' };

		it('names the sponsor as the grant’s recipient and the organisation as who it is for', async () => {
			expect(grantRequested.template(data({ sponsor: SPONSOR })).subject).toBe(
				'Your grant request to Better Giving for Hope Foundation is on its way'
			);
			for (const arm of await arms({ sponsor: SPONSOR })) {
				expect(arm).toContain(
					'Your donor-advised fund has your request to give USD 500.00 to Better Giving for Hope Foundation.'
				);
			}
		});

		it('says the fund pays the sponsor, under its EIN', async () => {
			for (const arm of await arms({ sponsor: SPONSOR })) {
				expect(arm).toContain(
					'Your fund pays Better Giving (EIN 87-3758939), usually within a few weeks. There is nothing more you need to do.'
				);
				expect(arm).not.toContain('pays Hope Foundation');
			}
		});

		// written out, so a change to the shared sentence back to calling the fund's provider a
		// sponsor shows here.
		it('says it is not a tax receipt without calling the fund’s provider a sponsor', async () => {
			for (const arm of await arms({ sponsor: SPONSOR })) {
				expect(arm).toContain(
					'This email is not a tax receipt. Your tax deduction was for the contribution you made to your fund, and your fund’s provider receipted that.'
				);
			}
		});

		it('signs off as the sponsor', async () => {
			const message = await renderEmail(grantRequested.template(data({ sponsor: SPONSOR })));
			expect(message.text.trim().split('\n').at(-1)).toBe('Better Giving');
		});
	});

	it('closes on a name that ends in its own stop without a second one', async () => {
		const legalName = 'Hope Foundation, Inc.';
		const sponsor = { legalName: 'Better Giving', ein: '87-3758939' };
		for (const arm of [...(await arms({ legalName })), ...(await arms({ legalName, sponsor }))]) {
			expect(arm).not.toContain('Inc..');
		}
	});

	/** fundraiser words only: the processor behind the fund's window is never the donor's business. */
	it('names no processor', async () => {
		const subject = grantRequested.template(data()).subject;
		for (const arm of [subject, ...(await arms())]) {
			expect(arm).not.toMatch(/chariot|dafpay/i);
		}
	});
});
