/**
 * the coin's name without the `(network)` it ends on, where that names this payment's network: the
 * network is stated apart from it.
 */
export function withoutNetwork(coinName: string, network: string): string {
	const bracketed = ` (${network})`;
	return coinName.toLowerCase().endsWith(bracketed.toLowerCase())
		? coinName.slice(0, -bracketed.length)
		: coinName;
}
