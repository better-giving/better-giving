import { describe, expect, it } from 'vitest';
import { renderEmail } from '../render';
import * as refundNotice from './refund-notice';
import type { RefundNoticeData } from './refund-notice';

// pure, the same as the receipt: object literals in, a message out, no database in the file.

function data(overrides: Partial<RefundNoticeData> = {}): RefundNoticeData {
	return {
		legalName: 'Hope Foundation',
		donorName: 'Ada Lovelace',
		giftMinor: 10_000,
		givenAt: new Date('2026-08-03T12:00:00Z'),
		refundedMinor: 2_500,
		remainingMinor: 7_500,
		deductibleMinor: 7_500,
		currency: 'USD',
		...overrides
	};
}

/** renders, and hands back both arms. */
async function arms(overrides: Partial<RefundNoticeData> = {}): Promise<string[]> {
	const message = await renderEmail(refundNotice.template(data(overrides)));
	return [message.text, message.html];
}

/** the block's rows as `label value`, from either arm. */
function rowsOf(arm: string): string[] {
	return arm
		.replaceAll('<tr', '\n<tr')
		.replaceAll('</tr>', '\n')
		.replaceAll('</td>', ' ')
		.replace(/<[^>]+>/g, '')
		.split('\n')
		.map((line) => line.replace(/\s+/g, ' ').trim());
}

describe('refundNotice.template — what the donor is told of a refund', () => {
	/**
	 * the two figures the notice exists for, in both arms: the plain-text one is what some clients
	 * render, and it carries the same message rather than a stub of it.
	 */
	it('names the amount refunded and the amount now deductible, in both arms', async () => {
		for (const arm of await arms()) {
			expect(rowsOf(arm)).toContain('This refund USD 25.00');
			expect(rowsOf(arm)).toContain('Deductible USD 75.00');
		}
	});

	/**
	 * zero is printed rather than left out. a donor holding a receipt for the whole gift reads the
	 * figure that replaces it, and "nothing" said as a number is the one they cannot misread.
	 */
	it('names a full refund as one, and zero as what is now deductible', async () => {
		const full = { refundedMinor: 10_000, remainingMinor: 0, deductibleMinor: 0 };
		expect(refundNotice.template(data(full)).subject).toBe(
			'Your gift to Hope Foundation has been refunded'
		);
		for (const arm of await arms(full)) {
			expect(rowsOf(arm)).toContain('This refund USD 100.00');
			expect(rowsOf(arm)).toContain('Deductible USD 0.00');
		}
	});

	it('says in the subject when only part of the gift was refunded', () => {
		expect(refundNotice.template(data()).subject).toBe(
			'Part of your gift to Hope Foundation has been refunded'
		);
	});

	/**
	 * the subject reads what is left of the gift, never what is deductible: a gift with a part that
	 * was never deductible has nothing deductible long before nothing is left of it.
	 */
	it('says part of the gift was refunded while some is left, though none of it is deductible', () => {
		const partOfAPartlyDeductibleGift = {
			refundedMinor: 8_000,
			remainingMinor: 2_000,
			deductibleMinor: 0
		};
		expect(refundNotice.template(data(partOfAPartlyDeductibleGift)).subject).toBe(
			'Part of your gift to Hope Foundation has been refunded'
		);
	});

	/** the last part is smaller than the gift, and nothing is left all the same. */
	it('says the gift has been refunded once its last part is', () => {
		const last = { refundedMinor: 7_500, remainingMinor: 0, deductibleMinor: 0 };
		expect(refundNotice.template(data(last)).subject).toBe(
			'Your gift to Hope Foundation has been refunded'
		);
	});

	/** 250 less 50 is not 75: the rows between them are what makes the deductible figure add up. */
	it('states what else came back and what was never deductible, only where there is some', async () => {
		const secondPart = {
			giftMinor: 25_000,
			refundedMinor: 5_000,
			remainingMinor: 10_000,
			deductibleMinor: 7_500
		};
		for (const arm of await arms(secondPart)) {
			expect(rowsOf(arm).filter(Boolean).join('\n')).toContain(
				'Gift amount USD 250.00\nOther refunds USD 100.00\nThis refund USD 50.00\n' +
					'Not deductible USD 25.00\nDeductible USD 75.00'
			);
		}
		for (const arm of await arms()) {
			expect(arm).not.toContain('Other refunds');
			expect(arm).not.toContain('Not deductible');
		}
	});

	/** a donor who gave more than once has to be able to tell which gift this is. */
	it('names the gift by its amount and the day it was made', async () => {
		for (const arm of await arms()) {
			expect(rowsOf(arm)).toContain('Gift date August 3, 2026');
			expect(rowsOf(arm)).toContain('Gift amount USD 100.00');
		}
	});

	/**
	 * the receipt the donor already holds names the whole gift, and it is the document they file.
	 * this notice is not a second receipt; it tells them which figure now stands in its place.
	 */
	it('tells the donor this figure replaces the one on their receipt', async () => {
		for (const arm of await arms()) {
			expect(arm).toMatch(/deductible amount .*in place of the .*on your original receipt/);
		}
	});

	it('names the organisation it comes from, in both arms', async () => {
		for (const arm of await arms()) expect(arm).toContain('Hope Foundation');
	});

	it('greets the donor as the receipt does, by the first token of an untrimmed name, and neutrally without one', async () => {
		for (const arm of await arms({ donorName: '  Ada Lovelace ' }))
			expect(arm).toContain('Dear Ada,');
		for (const arm of await arms({ donorName: null })) {
			expect(arm).toContain('Hello,');
			expect(arm).not.toContain('null');
		}
	});

	/**
	 * no address this message could carry is one the deployment knows the donor was on, the same
	 * as ./uncollected.spec.tsx argues. the doctype's W3C URL is the shell's, not the template's.
	 */
	it('carries no link at all', async () => {
		const [text, html] = await arms();
		expect(text).not.toContain('http');
		for (const arm of [text, html]) {
			expect(arm).not.toContain('<a ');
			expect(arm).not.toContain('href=');
		}
	});

	/** the words the books use for this are not the words a donor reads (CLAUDE.md, Product surface). */
	it.each(['reversal', 'ledger', 'minor units', 'payment', 'constituent'])(
		'never says "%s"',
		async (word) => {
			for (const arm of await arms()) expect(arm.toLowerCase()).not.toContain(word);
		}
	);
});
