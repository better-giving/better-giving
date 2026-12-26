import { describe, expect, it } from 'vitest';
import { depositLines } from './deposit-lines';

const DEPOSIT = {
	address: 'rPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY',
	memo: null,
	coin: 'xrp',
	network: 'Ripple',
	coinAmount: '20.06',
	validUntil: new Date('2026-09-24T15:00:22.742Z')
};

describe('depositLines', () => {
	it('states the gift and the covered fee in coin and in money', () => {
		expect(
			depositLines({ ...DEPOSIT, giftCoinAmount: '19.36' }, { chargeMinor: 2590, feeMinor: 90 })
		).toEqual([
			{ label: 'Amount', coinAmount: '19.36', amountMinor: 2500 },
			{ label: 'Processing fee', coinAmount: '0.70', amountMinor: 90 }
		]);
	});

	it.each([
		['20.06', '19.3', '19.30', '0.76'],
		['74', '71.42857143', '71.42857143', '2.57142857'],
		['3', '2', '2', '1']
	])('splits %s with a gift of %s into parts that add up to it', (total, gift, amount, fee) => {
		const lines = depositLines(
			{ ...DEPOSIT, coinAmount: total, giftCoinAmount: gift },
			{ chargeMinor: 2590, feeMinor: 90 }
		);
		expect(lines?.map((line) => line.coinAmount)).toEqual([amount, fee]);
	});

	it('states no line where the total is the only figure', () => {
		expect(depositLines(DEPOSIT, { chargeMinor: 2500, feeMinor: 0 })).toBeUndefined();
	});
});
