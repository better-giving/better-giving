import { readSponsorBalanceCached, type SponsorCallCredentials } from '../payments/sponsor';
import { judgeBalance } from './comparison';

// the dashboard's balance read, which lives under `$lib/server` so the route module that streams
// it carries nothing of the server tree into a browser bundle (src/routes.spec.ts).

/**
 * the sponsor's balance as the page draws it, or `{ failed: true }`. a refusal, a timeout, a body
 * that is not the contract's and a throw all read the same, and none rejects: the loader hands this
 * promise to the page unawaited, and a rejection nobody awaits would end the process.
 */
export async function readBalance(credentials: string | SponsorCallCredentials, now: Date) {
	const call: SponsorCallCredentials =
		typeof credentials === 'string' ? { apiKey: credentials, fetch } : credentials;
	try {
		const read = await readSponsorBalanceCached(call, now);
		if (!read.ok) {
			console.error('reading the sponsor balance failed:', read.reason, read.detail);
			return { failed: true as const };
		}
		const balance = read.value;
		return {
			failed: false as const,
			// every `SponsorBalance` field reaches the browser. a new one fails the whole-balance
			// `toEqual` in ../../../routes/_app.admin._index.db.spec.ts ("reads it from the sponsor with the stored
			// key and returns it in minor units") until it is chosen there.
			...balance,
			asOf: balance.asOf.toISOString(),
			...judgeBalance(balance, now)
		};
	} catch (e) {
		console.error('reading the sponsor balance threw:', e);
		return { failed: true as const };
	}
}
