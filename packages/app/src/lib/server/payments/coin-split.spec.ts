import { describe, expect, it } from 'vitest';
import { splitCoin } from './coin-split';

// a coin amount cut in the ratio of the money beside it. the split has to hold past the seventeenth
// digit, where a number would round, and its parts have to come back to what arrived.

describe('splitCoin()', () => {
	it('cuts the gift’s share down and leaves the rest to the fee', () => {
		expect(splitCoin('0.03032842', [4_957, 51])).toEqual(['0.03001956', '0.00030886']);
	});

	it('keeps every digit of a coin with eighteen decimals', () => {
		const [gift, fee] = splitCoin('1.234567890123456789', [10_000, 309]);

		expect(gift).toBe('1.197563187625818982');
		expect(fee).toBe('0.037004702497637807');
	});

	it('splits a coin stated in whole units to eight decimals', () => {
		expect(splitCoin('3', [100, 3])).toEqual(['2.91262135', '0.08737865']);
	});

	it('gives the whole amount to the gift where no fee was covered', () => {
		expect(splitCoin('19.36121163', [12_345, 0])[0]).toBe('19.36121163');
	});
});
