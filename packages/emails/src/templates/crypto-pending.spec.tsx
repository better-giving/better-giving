import { describe, expect, it } from 'vitest';
import { renderEmail } from '../render';
import * as cryptoPending from './crypto-pending';
import type { CryptoPendingData } from './crypto-pending';

// pure, the same as the receipt: object literals in, a message out, no database in the file.

const MEMO_WARNING = 'Include the memo when you send.';

function data(overrides: Partial<CryptoPendingData> = {}): CryptoPendingData {
	return {
		legalName: 'Hope Foundation',
		donorName: 'Ada Lovelace',
		coinName: 'Tether USD',
		network: 'TRX',
		coinAmount: '50.123456789012345678',
		lines: [],
		address: 'TXYZabcdefghijklmnopqrstuvwxyz1234',
		memo: null,
		memoRequired: false,
		validUntil: new Date('2026-09-24T15:04:00Z'),
		...overrides
	};
}

/** renders, and hands back both arms. */
async function arms(
	overrides: Partial<CryptoPendingData> = {}
): Promise<readonly [string, string]> {
	const message = await renderEmail(cryptoPending.template(data(overrides)));
	return [message.text, message.html];
}

/** what a reader of the HTML arm sees, past the tags that set a value apart. */
const wordsOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('cryptoPending.template — where a donor sends a crypto gift', () => {
	it('names the coin and the organisation in the subject', () => {
		expect(cryptoPending.template(data()).subject).toBe(
			'Send your Tether USD gift to Hope Foundation'
		);
	});

	it('names the coin and its network, each on its own row', async () => {
		const [text, html] = await arms();
		expect(text).toContain('\nCoin          Tether USD\nNetwork       TRX\n');
		expect(wordsOf(html)).toContain('Coin Tether USD Network TRX Amount today');
	});

	/** a token's listed name ends on its network, which the row under it already says. */
	it('leaves a token’s network to its own row, out of the coin and the subject', async () => {
		const token = { coinName: 'Tether USD (Tron)', network: 'TRON' };
		expect(cryptoPending.template(data(token)).subject).toBe(
			'Send your Tether USD gift to Hope Foundation'
		);
		const [text, html] = await arms(token);
		expect(text).toContain('\nCoin          Tether USD\nNetwork       TRON\n');
		expect(wordsOf(html)).toContain('Coin Tether USD Network TRON Amount today');
	});

	it('keeps a bracket that names the network by another name', async () => {
		for (const arm of await arms({ coinName: 'Tether USD (BNB Chain)', network: 'BSC' })) {
			expect(arm).toContain('Tether USD (BNB Chain)');
		}
	});

	it('opens the text arm on what the donor is asked to do', async () => {
		const [text] = await arms();
		expect(text).toMatch(/^Send your Tether USD gift to Hope Foundation\n/);
	});

	/** a decimal string survives a float by nothing: past 17 digits a parse would round it. */
	it('prints the amount verbatim, named as today’s', async () => {
		for (const arm of await arms()) {
			expect(arm).toContain('50.123456789012345678');
			expect(arm).toContain('Amount today');
		}
	});

	it('states what the amount is made of above the total it adds up to', async () => {
		const lines = [
			{ label: 'Amount', coinAmount: '49.5' },
			{ label: 'Processing fee', coinAmount: '0.623456789012345678' }
		];
		const [text, html] = await arms({ lines });
		expect(text).toContain(
			'\nAmount          49.5\n' +
				'Processing fee  0.623456789012345678\n' +
				'Total to send   50.123456789012345678\n'
		);
		for (const { label, coinAmount } of lines) {
			expect(html).toContain(label);
			expect(html).toContain(coinAmount);
		}
		expect(html).toContain('Total to send');
	});

	/** a stripper would glue the address to its label; the text arm keeps it clean to copy. */
	it('prints the address in both arms, alone after its label in the text arm', async () => {
		const [text, html] = await arms();
		expect(html).toContain('TXYZabcdefghijklmnopqrstuvwxyz1234');
		expect(text).toContain('\nAddress       TXYZabcdefghijklmnopqrstuvwxyz1234\n');
	});

	it('states when to send by, to the minute, in UTC', async () => {
		for (const arm of await arms()) expect(arm).toContain('September 24, 2026 at 3:04 PM UTC');
	});

	it('warns that another network cannot be received', async () => {
		const [text, html] = await arms();
		for (const arm of [text, wordsOf(html)]) {
			expect(arm).toContain(
				'Send on the TRX network only. Coins sent on any other network cannot be received.'
			);
		}
	});

	it('says it is not a receipt and states no dollar figure', async () => {
		for (const arm of await arms()) {
			expect(arm).toContain(cryptoPending.NOT_A_RECEIPT);
			expect(arm).not.toMatch(/USD \d/);
		}
	});

	it('greets the donor as the receipt does, by the first token of an untrimmed name, and neutrally without one', async () => {
		for (const arm of await arms({ donorName: '  Ada Lovelace ' }))
			expect(arm).toContain('Dear Ada,');
		for (const arm of await arms({ donorName: null })) {
			expect(arm).toContain('Hello,');
			expect(arm).not.toContain('null');
		}
	});

	/** fundraiser words only: the processor behind the address is never the donor's business. */
	it('names no processor', async () => {
		const subject = cryptoPending.template(data()).subject;
		for (const arm of [subject, ...(await arms())]) expect(arm).not.toMatch(/nowpayments/i);
	});
});

describe('cryptoPending.template — the memo', () => {
	it('prints no memo row and no warning where the payment carries none', async () => {
		for (const arm of await arms()) {
			expect(arm).not.toContain('Memo');
			expect(arm).not.toContain(MEMO_WARNING);
		}
	});

	it('prints the memo with its warning where the coin requires one', async () => {
		const [text, html] = await arms({ memo: '104729', memoRequired: true });
		expect(text).toContain('\nMemo          104729\n');
		expect(html).toContain('104729');
		for (const arm of [text, html]) expect(arm).toContain(MEMO_WARNING);
		expect(html).toContain(`<strong>${MEMO_WARNING}`);
	});

	it('prints an optional memo the payment carries, without the warning', async () => {
		for (const arm of await arms({ memo: '104729', memoRequired: false })) {
			expect(arm).toContain('104729');
			expect(arm).not.toContain(MEMO_WARNING);
		}
	});

	/** the address rows sit in order, the memo after the address it belongs to. */
	it('orders coin, network, amount, address, memo, send-by in both arms', async () => {
		for (const arm of await arms({ memo: '104729', memoRequired: true })) {
			const order = ['Coin', 'Network', 'Amount today', 'Address', 'Memo', 'Send by'].map((label) =>
				arm.indexOf(label)
			);
			expect(order).toEqual([...order].sort((a, b) => a - b));
			expect(order).not.toContain(-1);
		}
	});
});

describe('cryptoPending.template — the HTML arm', () => {
	it('escapes the address and the memo', async () => {
		const [, html] = await arms({ address: '<b>x</b>', memo: '<i>y</i>', memoRequired: true });
		expect(html).not.toContain('<b>x</b>');
		expect(html).not.toContain('<i>y</i>');
	});
});
