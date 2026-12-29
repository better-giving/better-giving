import { describe, expect, it } from 'vitest';
import { coinAmountShown } from './coin-amount';

describe('coinAmountShown', () => {
	it.each([
		{ coin: 'a dollar coin', amount: '250.314207', worth: 25_000, shown: '250.31' },
		{ coin: 'ether', amount: '0.041872539016482113', worth: 13_840, shown: '0.041873' },
		{
			coin: 'a coin worth less than a cent',
			amount: '250000000.4',
			worth: 600,
			shown: '250,000,000'
		},
		{ coin: 'an amount with zeros at its end', amount: '1.500000', worth: 500_000, shown: '1.5' },
		{ coin: 'an amount already short', amount: '0.5', worth: 4_000_000, shown: '0.5' },
		{ coin: 'an amount that rounds up to a whole one', amount: '0.9999999', worth: 100, shown: '1' }
	])('states $coin to about a cent', ({ amount, worth, shown }) => {
		expect(coinAmountShown(amount, worth)).toBe(shown);
	});

	// past the seventeenth digit a parse would round the coins themselves.
	it('keeps every digit of the whole coins', () => {
		expect(coinAmountShown('12345678901234567890.4', 1_000_000)).toBe('12,345,678,901,234,567,890');
	});
});
