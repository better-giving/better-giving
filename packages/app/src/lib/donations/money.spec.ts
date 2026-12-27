import { describe, expect, it } from 'vitest';
import {
	formatMinor,
	formatMinorBare,
	formatMinorBrief,
	formatMinorWhole,
	minorUnitDigits
} from './money';

// node pool, no database: formatting is a pure function of an integer and a currency code.

describe('formatting a stored amount', () => {
	it('puts the decimal point where the currency puts it', () => {
		// the column holds minor units, so the digits are the money and nothing about them is a
		// fraction until they are shown. an integer rendered raw reads as a hundredfold gift.
		expect(formatMinor(10_000, 'USD')).toBe('$100.00');
		expect(formatMinor(1_234_567, 'USD')).toBe('$12,345.67');
	});

	it('leaves a currency with no minor unit undivided', () => {
		// the exponent is the currency's, not two. dividing yen by a hundred is a gift a
		// hundredth of its size, and every figure on the screen agrees with every other one about
		// it — so nothing about the page looks wrong.
		expect(formatMinor(10_000, 'JPY')).toBe('¥10,000');
	});
});

describe('echoing a stored amount as it was written', () => {
	it('drops the minor units when there are none', () => {
		expect(formatMinorBrief(2000, 'USD')).toBe('$20');
		expect(formatMinorBrief(1000000, 'USD')).toBe('$10,000');
	});

	it('keeps them at full width when there are', () => {
		expect(formatMinorBrief(2050, 'USD')).toBe('$20.50');
		expect(formatMinorBrief(50, 'USD')).toBe('$0.50');
	});

	it('is the plain figure for a currency with no minor unit', () => {
		expect(formatMinorBrief(2500, 'JPY')).toBe('¥2,500');
	});
});

describe('a figure whose currency is named beside it', () => {
	it('keeps the currency’s own decimals and drops its mark', () => {
		expect(formatMinorBare(1_234_567, 'USD')).toBe('12,345.67');
		expect(formatMinorBare(10_000, 'JPY')).toBe('10,000');
	});
});

describe('a currency stating its own decimals', () => {
	// a payment service counts a rupiah in hundredths, and `Intl` writes one with no decimals. read by
	// `Intl`'s count the first figure below is Rp 2.8 billion for a gift of Rp 28 million.
	const RUPIAH = { code: 'IDR', decimals: 2 };

	it('is divided by them, and written without them where there are none to write', () => {
		expect(minorUnitDigits(RUPIAH)).toBe(2);
		expect(formatMinor(2_832_000_000, RUPIAH)).toBe('IDR\u00A028,320,000');
		expect(formatMinorBrief(2_832_000_000, RUPIAH)).toBe('IDR\u00A028,320,000');
		expect(formatMinorBare(2_832_000_000, RUPIAH)).toBe('28,320,000');
	});

	it('keeps a real fraction', () => {
		expect(formatMinor(2_832_050, RUPIAH)).toBe('IDR\u00A028,320.50');
		expect(formatMinorBare(2_832_050, RUPIAH)).toBe('28,320.50');
	});
});

describe('a headline total', () => {
	it('is rounded to whole major units, whatever the currency’s minor unit', () => {
		expect(formatMinorWhole(123_456, 'USD')).toBe('$1,235');
		expect(formatMinorWhole(0, 'USD')).toBe('$0');
		expect(formatMinorWhole(2_500, 'JPY')).toBe('¥2,500');
	});
});
