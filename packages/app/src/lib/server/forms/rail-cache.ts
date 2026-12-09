import { PAYMENT_METHODS, type PaymentMethod } from '@better-giving/form/v1';
import type { Processors } from '../payments/factory';
import { responseCache } from '../runtime/response-cache';
import { readRailChargeabilities } from '../payments/rail-chargeability';
import type { Db } from '../db/client';
import { readSponsorStanding } from '../sponsor/readiness';
import { offeredRails, withSponsorRails } from './offered-rails';

// the rail-chargeability read, kept in the process's cache for a few minutes at a time.
//
// the same store, the same window and the same reasoning as ./cadence-cache.ts, whose header states
// it in full: `GET /api/v1/forms/:id/config` is what every embedded donation form boots on, from a
// donor's browser on somebody else's website, and it is public and unauthenticated. this read costs
// more than that one — `readRailChargeability` in ../payments/rail-chargeability.ts issues two calls
// rather than one — so the case for not making it per boot is the stronger of the two.
//
// what a cold boot costs on a deployment settling its own gifts, stated because it is easy to
// under-count (on a sponsored site this read asks NOWPayments alone, and only where it holds those keys): three
// outbound Stripe calls, the cadence read's one and this read's two; and on a deployment holding
// NOWPayments, two more — this read's `merchant/coins`, asked once per provider, and
// `full-currencies` for ./coin-cache.ts — each bounded by `LIST_TIMEOUT_MS` in
// ../payments/nowpayments.ts. **there is no stampede protection and
// none of them is deduplicated across concurrent requests** — the entry is written after an answer
// arrives, so a burst that misses together asks together. and while an account reads unreadable
// nothing is stored at all (below), so a processor outage is every request re-issuing all of them
// for its duration rather than one request paying for the rest. that is the ceiling to weigh before
// another read joins them here.
//
// **this is not the balance cache CLAUDE.md bans**, and it is the same carve-out that file already
// names: what is kept here is which rails a third party's account is approved for, which is a
// capability and not money. nothing here touches the ledger or the database, and every figure in the
// books is still a `SUM` at read time.
//
// what a stale entry costs runs in both directions here, unlike the cadence one, and that is why the
// window is short. an operator who has just been approved for a rail waits it out before the rail
// appears; an account that has just lost one keeps offering it for the same few minutes, which is a
// donor meeting a failure at the last step. nothing about collecting a gift waits on this —
// `createIntent` and `createRecurringGift` on the port both name the rail they were quoted on
// (`INTENT_METHODS` in ../payments/stripe.ts) and charge against whatever the account holds at the
// moment they are called.
//
// a rail this list has stopped offering is still charged rather than refused: `parseQuoteRequest` in
// ../donations/quote-input.ts gates a submitted rail against `OFFERED_PAYMENT_METHODS` whole rather
// than against this answer, because the served config is cached and reaches pages this deployment
// cannot recall (CLAUDE.md).
//
// nothing built from a binding is a module-scope singleton (CLAUDE.md): the store is reached inside
// the call, and the processor set arrives as an argument from whichever request built it.

/**
 * how long an answer is kept, in seconds.
 *
 * five minutes, the same window ./cadence-cache.ts keeps: long enough that a form boot almost never
 * waits on the processor, short enough that an operator who has just cleared a rail's standing on
 * the processor's dashboard sits through it once rather than wondering whether it took.
 */
const TTL_SECONDS = 300;

/**
 * the address an answer is kept under, on the request's own origin.
 *
 * the process's cache (../runtime/response-cache.ts) is keyed by URL and read only by a `match`
 * this app makes — and the one that reads this key is below. a path of its own is what keeps that
 * read from meeting an entry another module wrote.
 */
const CACHE_PATH = '/__offered-rails';

/**
 * which rails a donor may be shown here, from the cache where there is an answer and from the
 * processor where there is not.
 *
 * `origin` is the origin the request arrived on, so the key names an address this deployment
 * answers on. it is taken as an argument rather than invented, because a synthetic hostname is one
 * this deployment does not own.
 *
 * a chargeability that could not be read is answered and never stored. the answer on that arm is that
 * processor's rails whole (`offeredRails` in ./offered-rails.ts), so keeping it would turn a
 * processor blip into minutes of a form offering rails the account may not be approved for, with
 * nothing on either side able to clear it early.
 *
 * an empty answer *is* stored, which is where this parts company with the cadence cache: an account
 * approved for no rail is a read that succeeded, and re-asking on every form boot would be an
 * outbound call per donor for as long as the account stayed that way. what stops it reaching a
 * donation form is `publishedConfig`'s refusal in ./published-config.ts.
 *
 * never throws and never rejects: the read below turns every failing arm of the port into a state.
 */
export async function cachedRails(
	processors: Processors,
	origin: string,
	db: Db
): Promise<readonly PaymentMethod[]> {
	return (await readCachedRails(processors, origin, db)).rails;
}

/**
 * `cachedRails`, and whether every processor asked answered: `readable` is false exactly when
 * the answer was not stored, so a caller keeping the answer in a cache of its own keeps it on the
 * same terms (`loader` in src/routes/api.v1.forms.$id.config.ts).
 *
 * on a sponsored site the sponsor's own rails are the stored readiness's, read from `db` on every
 * call and never kept here: what the cache holds is the part the processors' readings decide
 * (crypto), because the readiness changes with the sponsor's next event and a kept copy would hold
 * the old one open for the window. a request reads the database and never calls the sponsor.
 */
export async function readCachedRails(
	processors: Processors,
	origin: string,
	db: Db
): Promise<{ readonly rails: readonly PaymentMethod[]; readonly readable: boolean }> {
	const key = new Request(new URL(CACHE_PATH, origin));
	const sponsorRails = processors.configured.includes('sponsor')
		? ((await readSponsorStanding(db))?.rails ?? [])
		: null;
	const settled = (decided: readonly PaymentMethod[]) =>
		sponsorRails === null ? decided : withSponsorRails(decided, sponsorRails);

	const kept = await storedRails(key);
	if (kept !== null) return { rails: settled(kept), readable: true };

	const readings = await readRailChargeabilities(processors);
	const decided = offeredRails(readings, sponsorRails === null ? null : []);

	// every processor asked answered, or nothing is kept. one processor's blip widens its own
	// rails (`offeredRails` in ./offered-rails.ts), and storing that would hold the widening open
	// for the whole window with nothing on either side able to clear it early.
	const readable = Object.values(readings).every((reading) => reading.state !== 'unreadable');
	if (readable) {
		await responseCache.put(
			key,
			new Response(JSON.stringify(decided), {
				headers: {
					'content-type': 'application/json',
					'cache-control': `max-age=${TTL_SECONDS}`
				}
			})
		);
	}

	return { rails: settled(decided), readable };
}

/**
 * a kept answer, or `null` for anything that is not one.
 *
 * fails closed the way ./form-json.ts's decoders do and for the reason ./cadence-cache.ts states:
 * this store is shared, so what comes back under an address is whatever is there. an empty list
 * is the one difference from that reader — here it is an answer rather than a body to read past, so
 * emptiness is not what disqualifies an entry. a member outside `PAYMENT_METHODS` still does.
 */
async function storedRails(key: Request): Promise<readonly PaymentMethod[] | null> {
	const hit = await responseCache.match(key);
	if (hit === undefined) return null;

	let decoded: unknown;
	try {
		decoded = await hit.json();
	} catch {
		return null;
	}

	if (!Array.isArray(decoded)) return null;
	const named: readonly string[] = PAYMENT_METHODS;
	const rails = decoded.filter(
		(entry): entry is PaymentMethod => typeof entry === 'string' && named.includes(entry)
	);
	return rails.length === decoded.length ? rails : null;
}
