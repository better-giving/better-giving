import { FREQUENCIES, type Frequency } from '@better-giving/form/v1';
import type { Processors } from '../payments/factory';
import { responseCache } from '../runtime/response-cache';
import { readRecurringProvisions } from '../payments/recurring-provision';
import { offeredCadences } from './offered-cadences';

// the repeating-gifts read, kept in the process's cache for a few minutes at a time.
//
// what it is in front of: `GET /api/v1/forms/:id/config` is what every embedded donation form boots
// on, from a donor's browser on somebody else's website, and it is public and unauthenticated.
// asking the processor on each of those is a slower boot for every donor, a processor blip that
// quietly stops offering Monthly, and an outbound call anybody on the internet can make this
// deployment issue by asking repeatedly.
//
// **this is not the balance cache CLAUDE.md bans.** that rule is about money: no running balance is
// stored and no gate reads one, because every figure in the books is a `SUM` at read time — and it
// still is, with nothing here touching the ledger or the database at all. what is kept here is what
// a third party's account holds, which no query of ours can answer and which changes only when an
// operator presses a button on the console.
//
// what a stale entry costs is bounded by the TTL. setting up repeating gifts on a processor's page
// under /admin/payments drops the entry for the address it was pressed on (`forgetCadences`); what
// an operator changes on the processor's own dashboard waits it out. one who has just saved a
// second processor's last variable, where that takes no restart, can have Monthly offered on a
// processor whose account is not set up for it. PayPal refuses that gift, and Stripe refuses one
// whose product is archived: the donor sees an error and is not charged. Stripe's adapter creates a
// product that is missing, so that gift is charged. nothing about collecting a gift waits on this —
// `createRecurringGift` on the port charges against whatever the account holds at the moment it is
// called — and `parseQuoteRequest` in ../donations/quote-input.ts accepts every cadence in
// `FREQUENCIES` rather than the served list, so a cadence a stale page still offers is charged
// wherever the account can, unless staff turned it off (`mintQuote` in ../donations/quote.ts).
//
// nothing built from a binding is a module-scope singleton (CLAUDE.md): the store is reached inside
// the call, and the processor set arrives as an argument from whichever request built it.

/**
 * how long an answer is kept, in seconds.
 *
 * five minutes: long enough that a form boot almost never waits on the processor, short enough that
 * a change an operator made on the processor's own dashboard is not mistaken for one that failed.
 */
const TTL_SECONDS = 300;

/**
 * the address an answer is kept under, on the request's own origin.
 *
 * the process's cache (../runtime/response-cache.ts) is keyed by URL and read only by a `match`
 * this app makes — and the one that reads this key is below. a path of its own is what keeps that
 * read from meeting an entry another module wrote.
 */
const CACHE_PATH = '/__recurring-cadences';

/**
 * how often a gift may repeat here, from the cache where there is an answer and from the processor
 * where there is not.
 *
 * `origin` is the origin the request arrived on, so the key names an address this deployment
 * answers on. it is taken as an argument rather than invented, because a synthetic hostname is one
 * this deployment does not own.
 *
 * a standing that could not be read is answered and never stored: a failure kept for five minutes
 * is a blip turned into a form that has stopped offering Monthly. every other standing is stored,
 * including the two that offer one-time alone — those are answers, and re-asking for them costs a
 * donor the same wait as re-asking for a ready one.
 *
 * never throws and never rejects: the read below turns every failing arm of the port into a state.
 */
export async function cachedCadences(
	processors: Processors,
	origin: string
): Promise<readonly Frequency[]> {
	return (await readCachedCadences(processors, origin)).cadences;
}

/**
 * `cachedCadences`, and whether every processor asked answered: `readable` is false exactly
 * when the answer was not stored, so a caller keeping the answer in a cache of its own keeps it on
 * the same terms (`loader` in src/routes/api.v1.forms.$id.config.ts).
 */
export async function readCachedCadences(
	processors: Processors,
	origin: string
): Promise<{ readonly cadences: readonly Frequency[]; readonly readable: boolean }> {
	const key = new Request(new URL(CACHE_PATH, origin));

	const kept = await storedCadences(key);
	if (kept !== null) return { cadences: kept, readable: true };

	const provisions = await readRecurringProvisions(processors);
	const cadences = offeredCadences(provisions);

	// every processor asked answered, or nothing is kept: a failure kept for five minutes is a
	// blip turned into a form that has stopped offering Monthly.
	const readable = Object.values(provisions).every((reading) => reading.state !== 'unreadable');
	if (readable) {
		await responseCache.put(
			key,
			new Response(JSON.stringify(cadences), {
				headers: {
					'content-type': 'application/json',
					'cache-control': `max-age=${TTL_SECONDS}`
				}
			})
		);
	}

	return { cadences, readable };
}

/** drops the kept answer, once a press here has changed what the account holds. */
export async function forgetCadences(origin: string): Promise<void> {
	await responseCache.delete(new URL(CACHE_PATH, origin).href);
}

/**
 * a kept answer, or `null` for anything that is not one.
 *
 * fails closed the way ./form-json.ts's decoders do and for a sharper reason: this store is
 * shared, so what comes back under an address is whatever is there. a body that is not a non-empty
 * list of `v1` cadences is read past rather than served — an empty one would reach `readFormConfig`
 * in packages/form/src/config.ts, which drops the whole config, leaving a donation form that renders
 * nothing on a site nobody here can see.
 */
async function storedCadences(key: Request): Promise<readonly Frequency[] | null> {
	const hit = await responseCache.match(key);
	if (hit === undefined) return null;

	let decoded: unknown;
	try {
		decoded = await hit.json();
	} catch {
		return null;
	}

	if (!Array.isArray(decoded) || decoded.length === 0) return null;
	const named: readonly string[] = FREQUENCIES;
	const cadences = decoded.filter(
		(entry): entry is Frequency => typeof entry === 'string' && named.includes(entry)
	);
	return cadences.length === decoded.length ? cadences : null;
}
