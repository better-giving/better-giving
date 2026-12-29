/**
 * a coin amount as a receipt states it: rounded at the decimal place whose worth is closest to a
 * cent, trailing zeros dropped and thousands in commas. two decimals of every coin would be six
 * dollars off on `0.041872539016482113` ether worth $138.40, and all eighteen are noise. the gift's
 * record and its export keep the exact amount.
 *
 * `coinAmount` is a canonical decimal string and `valueMinor` what the whole of it was worth. the
 * arithmetic is on integers, because a parse would round past the seventeenth digit.
 */
export function coinAmountShown(coinAmount: string, valueMinor: number): string {
	const [whole = '', fraction = ''] = coinAmount.split('.');
	const units = BigInt(whole + fraction);
	const scale = 10n ** BigInt(fraction.length);
	const worth = BigInt(valueMinor) * scale;

	// a unit of a place is worth `worth / (units * step)` minor units. of two neighbouring places the
	// finer one is closer to one minor unit once the coarser is worth more than 20/11 of one.
	let places = 0;
	while (places < fraction.length && 11n * worth > 20n * units * 10n ** BigInt(places)) places++;

	const step = 10n ** BigInt(places);
	const rounded = (2n * units * step + scale) / (2n * scale);
	const shownWhole = (rounded / step).toLocaleString('en-US');
	const shownFraction =
		places === 0 ? '' : (rounded % step).toString().padStart(places, '0').replace(/0+$/, '');
	return shownFraction === '' ? shownWhole : `${shownWhole}.${shownFraction}`;
}
