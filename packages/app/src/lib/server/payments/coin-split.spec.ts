import { describe, expect, it } from 'vitest';
import { splitCoin } from './coin-split';

// a coin amount cut in the ratio of the money beside it. the split has to hold past the seventeenth
// digit, where a number would round, and its parts have to come back to what arrived.

describe('splitCoin()', () => {
	it('keeps every digit of a coin with eighteen decimals', () => {
		const [gift, fee] = splitCoin('1.234567890123456789', [10_000, 309]);

		expect(gift).toBe('1.197563187625818982');
		expect(fee).toBe('0.037004702497637807');
	});

	it('splits a coin stated in whole units to eight decimals', () => {
		expect(splitCoin('3', [100, 3])).toEqual(['2.91262135', '0.08737865']);
	});
});
