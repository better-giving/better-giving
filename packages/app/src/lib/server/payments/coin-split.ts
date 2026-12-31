/** the fewest decimals a coin is split at, so a total stated in few still splits to the cent. */
const SPLIT_PLACES = 8;

/**
 * a coin amount split in the ratio of `parts`, which are whole minor units and not all 0. every part
 * but the last is cut down and the last is what is left, so they add up to `coinAmount` exactly and
 * none before the last is overstated. all carry the same count of decimals.
 *
 * on whole digits and never on numbers: a coin carries more precision than a double keeps.
 */
export function splitCoin(coinAmount: string, parts: readonly number[]): readonly string[] {
	const [whole = '0', fraction = ''] = coinAmount.split('.');
	let places = Math.max(fraction.length, SPLIT_PLACES);
	const total = BigInt(`${whole}${fraction.padEnd(places, '0')}`);
	const asked = BigInt(parts.reduce((sum, part) => sum + part, 0));
	let left = total;
	let shares = parts.map((part, at) => {
		const share = at === parts.length - 1 ? left : (total * BigInt(part)) / asked;
		left -= share;
		return share;
	});
	// the zeros every part ends in say nothing.
	while (places > 0 && shares.every((share) => share % 10n === 0n)) {
		shares = shares.map((share) => share / 10n);
		places -= 1;
	}
	return shares.map((share) => {
		const digits = share.toString().padStart(places + 1, '0');
		return places === 0 ? digits : `${digits.slice(0, -places)}.${digits.slice(-places)}`;
	});
}
