import { describe, expect, it } from 'vitest';
import { EIN, einAsTyped, readReceiptMessage } from './org-rules';

describe('the EIN box as it is typed', () => {
	it.each([
		['', ''],
		['1', '1'],
		['12', '12'],
		['123', '12-3'],
		['12-', '12'],
		['123456789', '12-3456789'],
		['12-3456789', '12-3456789']
	])('spells %j as %j', (typed, shown) => {
		expect(einAsTyped(typed)).toBe(shown);
	});

	it('drops what is not a digit', () => {
		expect(einAsTyped('12-34a56b789')).toBe('12-3456789');
	});

	it('drops a tenth digit', () => {
		expect(einAsTyped('12-3456789x')).toBe('12-3456789');
		expect(einAsTyped('1234567890')).toBe('12-3456789');
	});

	it('reads a pasted number written with spaces', () => {
		expect(einAsTyped('12 345 6789')).toBe('12-3456789');
	});

	it('hands back a complete number in a spelling the stored rule accepts', () => {
		expect(EIN.test(einAsTyped('123456789'))).toBe(true);
	});
});

describe('the receipt message as it is stored', () => {
	it('keeps its line breaks, one character each, and drops the space around it', () => {
		expect(readReceiptMessage('  One.\r\n\r\nTwo.\r\n')).toEqual({
			ok: true,
			message: 'One.\n\nTwo.'
		});
	});

	it('is none where the box is blank', () => {
		expect(readReceiptMessage(' \r\n ')).toEqual({ ok: true, message: null });
	});

	it('is measured as stored, and refused over 500 characters with how much to cut', () => {
		expect(readReceiptMessage(`${'a'.repeat(498)}\r\nb`).ok).toBe(true);
		expect(readReceiptMessage('a'.repeat(501))).toEqual({ ok: false, error: 'Cut 1 character.' });
		expect(readReceiptMessage('a'.repeat(1_700))).toEqual({
			ok: false,
			error: 'Cut 1,200 characters.'
		});
	});
});
