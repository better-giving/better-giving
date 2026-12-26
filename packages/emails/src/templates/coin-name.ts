/**
 * the coin's name without the `(network)` it ends on, where that names this payment's network: the
 * network has a row of its own.
 */
export function withoutNetwork(coinName: string, network: string): string {
	const bracketed = ` (${network})`;
	return coinName.toLowerCase().endsWith(bracketed.toLowerCase())
		? coinName.slice(0, -bracketed.length)
		: coinName;
}
