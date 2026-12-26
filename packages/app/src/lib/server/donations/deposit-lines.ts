import type { DepositLine } from '@better-giving/form/v1';
import type { DepositInstructions } from '../payments/provider';

// what a crypto payment is made of, worded once for the two places a donor reads it: the send screen
// (`Deposit.lines` in packages/form/src/v1.ts) and the email of the same address
// (./crypto-pending.ts). the coin figures add up to `DepositInstructions.coinAmount` and the money to
// the total charged, so neither place works a figure out.

/**
 * the gift and the fee the donor covered, or `undefined` where the total is the one figure to state
 * (`DepositInstructions.giftCoinAmount` in ../payments/provider.ts).
 */
export function depositLines(
	deposit: DepositInstructions,
	priced: { readonly chargeMinor: number; readonly feeMinor: number }
): readonly DepositLine[] | undefined {
	if (deposit.giftCoinAmount === undefined) return undefined;
	const fee = coinLess(deposit.coinAmount, deposit.giftCoinAmount);
	return [
		{
			label: 'Amount',
			// the gift again, carrying as many decimals as the fee under it.
			coinAmount: coinLess(deposit.coinAmount, fee),
			amountMinor: priced.chargeMinor - priced.feeMinor
		},
		{
			label: 'Processing fee',
			coinAmount: fee,
			amountMinor: priced.feeMinor
		}
	];
}

/**
 * one coin figure less a smaller one, on their digits at the wider of the two figures' places and
 * never on numbers: a coin carries more precision than a double keeps.
 */
function coinLess(from: string, part: string): string {
	const decimals = (figure: string): number => figure.split('.')[1]?.length ?? 0;
	const places = Math.max(decimals(from), decimals(part));
	const scaled = (figure: string): bigint => {
		const [whole = '0', fraction = ''] = figure.split('.');
		return BigInt(`${whole}${fraction.padEnd(places, '0')}`);
	};
	const digits = (scaled(from) - scaled(part)).toString().padStart(places + 1, '0');
	return places === 0 ? digits : `${digits.slice(0, -places)}.${digits.slice(-places)}`;
}
