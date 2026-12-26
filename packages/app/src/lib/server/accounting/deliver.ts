import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client';
import { entryGroup, quickbooksConnection, quickbooksSync } from '../db/schema';
import { alert } from '../email/alert';
import type { EmailProvider } from '../email/provider';
import { PACE } from '../outbox/budget';
import type {
	AccountingFailure,
	AccountingFailureReason,
	AccountingProvider,
	AccountingResult,
	RemoteRecord,
	SendAttempt,
	Sendable
} from './provider';
import { QUICKBOOKS_PAGE_PATH } from './connect-link';
import { saveQuickbooksStop } from './connection';
import { unsetQuickbooksKeys } from './factory';
import { awaitingWhatItAnswers, CONNECTED_REALM } from './outbox';
import { readSendable } from './record';

// the outbox, delivered: what reads `quickbooks_sync` and sends what it names.
//
// it is ../donations/pending-crypto-read.ts for the books — the same shape, for the same reasons: a
// bound on what one run reads, a deadline measured against the run's own start, one row's
// fault not stopping the rest, and a fault the whole backlog is behind ending the run. what is
// different is that this table is a queue rather than a recovery read, so a row here carries where
// it got to, and every run that moves it is this one.
//
// **it builds no provider and holds no credential.** an `AccountingProvider` is handed in, the way
// ../donations/pending-crypto-read.ts takes one off `Processors` — so every case below can be run
// against a provider written in a test file, and the client id, the secret and the API address
// reach this module through nobody.
//
// ---------------------------------------------------------------------------
// a run sends only what it claimed, and that is the whole of why a gift is posted once.
//
// a transport may run a group twice at once (../background/doorbell.ts), so two runs over one
// backlog is ordinary. `leased_until` is what keeps them apart (../db/schema.ts): a row is taken by
// the update's own `where` — due, and held by nobody — and only what that update *returns* is sent.
// the second run's update matches nothing and it sends nothing. there is no read of the row in
// front of that write, because the ledger's rule is that no invariant is enforced by an atomic
// read-then-write (../ledger/posting.ts), and this one could not be: Intuit's request id is kept
// for a period it does not publish (./quickbooks.ts), so a gift posted twice can be two records in
// the company's books, and a correcting entry in *this* app's ledger cannot settle it.
//
// the claim counts an attempt as it takes the row, so every row that ever left for Intuit reads
// `attempts > 0` whatever happened after. it is given back the moment the row is written — sent,
// given up on, or waiting — so nothing waits out a lease it no longer needs. a run that died
// mid-send writes nothing more, and its rows come back once the lease passes, counted, so the next
// send looks before it posts.
//
// the claim also names the company connected as it takes the row, so no row an attempt may have
// taken to Intuit reads as belonging to no company (`IN_THIS_COMPANY` in ./outbox.ts). the
// answer then writes the company the adapter says it addressed, which is another where the
// connection moved mid-send; an attempt given back leaves a row nothing has sent naming none again.
//
// ---------------------------------------------------------------------------
// the three statuses, and every one a *run* writes is written here.
//
// the one other writer is ./backlog.ts, and it writes one transition: `failed` back to `pending`,
// when an operator presses retry on the QuickBooks page. so a status moves by a run or by a person and by
// nothing else. moving the start date (./outbox.ts) adds `pending` rows and removes rows no run
// has ever sent, a connect adds what it owes (`queueOwedOnConnect` there), and neither changes the
// status of any.
//
//   pending — owed and not finished, whether or not it has failed before. `attempts` counts the
//             tries and `last_error` says why the last one was refused, until somebody acts on it
//             (./backlog.ts).
//   sent    — finished. `remote_id` is written by the same statement, so a row cannot read as sent
//             with nothing to point at; a row holding one is never sent again, whatever an
//             accountant does to that record afterwards (../db/schema.ts).
//   failed  — given up on, and reached only from a row-level terminal refusal. it is what the
//             QuickBooks page offers to retry, and a retry is that row put back to `pending`.
//
// ---------------------------------------------------------------------------
// where a refusal lands, and it is not `retryable` alone.
//
// six of the port's reasons are one fault the whole backlog is behind — no company connected, the
// income and fee accounts not picked, a dead credential, a renewed credential that could not be stored, a
// throttled provider, a provider that cannot be reached. none of them is about the row being sent,
// so none of them marks a row: the claim and its attempt are given back, the reason is not kept
// on it, and the backlog is read again next time. marking a hundred gifts over one revoked credential
// would leave an operator repairing rows instead of the one thing that is wrong. the one exception
// is the attempt on a provider that could not be reached, which stays, because that call may have
// created the record before the wait ran out — and `attempts` is what the next send reads to know
// it has to look before it posts (./quickbooks.ts). that row keeps the reason as well.
//
// four are about this row and no later run answers them differently — an id nothing carries, an
// account no role stands for, a payload the provider refused, a record this app should never have
// queued. the row becomes `failed` and the run carries on to the row behind it.
//
// two wait: the row stays `pending`, keeps the claim's attempt, and the backoff below decides when
// it is read again. `provider_error` is Intuit faulting on this one call. `holding_not_chosen` is
// the account this gift's processor holds its money in not yet picked — one party's gifts rather
// than the backlog, so the run goes on to the row behind it, which may be another processor's, and
// the held row is sent within the backoff's hour of somebody picking the account.
//
// ---------------------------------------------------------------------------
// no attempt cap, and that is deliberate.
//
// a gift owed to the books stays owed. a row abandoned after n tries is money in the ledger that
// nothing will ever send, with nothing anywhere saying so — `attempts` is a diagnostic and never a
// countdown. what keeps a row nothing can fix cheap is the backoff, not a limit.
//
// ---------------------------------------------------------------------------
// the notice re-arms on a cooldown, and there are two of them.
//
// a run with something to report sends one alert and stamps `notified_at` on every row of the set
// it reported. a set holding a stamp newer than `NOTICE_COOLDOWN_MS` is quiet, so the run a minute
// later says nothing and a backlog still stuck tomorrow is told about again. **what re-arms it is
// the clock and not the rows**: a gift given up on that nobody retries never leaves the failing
// set, so a notice suppressed on a stamp existing at all would be one row silencing every outage
// behind it for good.
//
// **rows failing.** a run that ends with rows given up on, or waiting after a failure, reports the
// whole of that set. a row that reaches `sent` leaves it, so a backlog that clears and then fails
// again is a fresh outage and is reported whatever the cooldown says. a row whose reason somebody
// acted on leaves it too, until it is refused again (`failing` below).
//
// **the run blocked.** what stops a run fails no row, so row state says nothing at all
// about a backlog piling up behind a dead credential — which is the outage most worth an email. it
// is reported off the blocking reason instead, over every unfinished row and stamped the same way.
// why QuickBooks refuses a connection (`reconnect_needed`) is kept for the QuickBooks page
// (`stoppedReason` in ../db/schema.ts); the page shows a missing company or account for itself, and
// the other reasons clear on their own.
// three of the six reasons say nothing here: a throttled provider clears itself within a run or
// two, a credential that could not be stored is renewed again by the next run while the one held
// still renews — and once it stops, that refusal is a dead credential, which says so at once —
// and a deployment nobody has connected is a deliberate act the QuickBooks page
// already shows. a provider that could not be reached waits an hour, so a blip between two runs
// costs no email.
//
// **a notice quotes no reason.** a refusal's detail carries Intuit's sentence, which names what is in
// the company's books, and mail leaves this deployment for good. the notice counts, and links to the
// QuickBooks page, which gives the reason for each entry that needs somebody. the one for a provider
// that could not be reached links nowhere, since there is nothing to do about it.
//
// one notice a run, never two. a blocked run sends its own or none, and whatever the failing-set arm
// would have said waits for a run that is not stopped.

/** everything one run needs, all per request: the books, the company to send to, and the mail. */
export type AccountingDeliveryDeps = {
	readonly db: Db;
	readonly provider: AccountingProvider;
	/** the mail transport the failure notice rides. its failures are reported, never raised. */
	readonly email: EmailProvider;
	/**
	 * where this deployment answers, or null where nothing states it — a background run has no request to
	 * read one off — and the notice then names the QuickBooks page by its path.
	 */
	readonly origin: string | null;
};

/**
 * no send starts this long after the run's start.
 *
 * the doorbell runs this at most once at a time, and rings again a minute on while rows stay owed
 * (src/lib/server/background/run.ts), so a run that kept sending past the minute would hold the
 * next one back; the margin left under the minute is for the send already under way. what is not
 * reached is read on the next run, because nothing here is finished by a run ending — the row is
 * still `pending` and still owed.
 */
const RUN_DEADLINE_MS = 20_000;

/**
 * how long a claimed row is the claiming run's alone, measured from that run's start.
 *
 * it covers a send still in flight and nothing longer: this is what a gift waits when the run
 * holding it died before it could write anything.
 */
const LEASE_MS = 5 * 60_000;

/** what a row that has failed once waits before it is tried again. */
const BACKOFF_FIRST_MS = 60_000;

/**
 * the longest a row ever waits. a day-long outage costs a row about one attempt an hour, which is
 * what makes a cap on attempts unnecessary rather than merely unkind.
 */
const BACKOFF_CEILING_MS = 60 * 60_000;

/**
 * how long a provider that could not be reached is given before a stopped run is worth an email.
 *
 * a timeout between two runs is not an outage. the two faults that never clear on their own — a
 * dead credential, and accounts nobody has picked — wait for nothing.
 */
const BLIP_GRACE_MS = 60 * 60_000;

/**
 * how long one notice keeps the next one over the same set quiet.
 *
 * what it buys is the second outage being reported at all. a notice suppressed on a stamp existing
 * anywhere in the set is a notice one row can end for good: a gift given up on that nobody ever
 * retries keeps its stamp and never leaves the failing set, so every later backlog — a revoked
 * credential, a hundred gifts piling up — goes out to nobody. a day is long enough that an outage
 * nobody is repairing costs one email a day rather than one a minute, and short enough that the
 * next one is told about while it is still news.
 */
const NOTICE_COOLDOWN_MS = 24 * 60 * 60_000;

/**
 * how long a row that has failed `attempts` times waits, doubling from a minute to the ceiling.
 *
 * zero at zero: a row nobody has tried is due the moment it is queued, which is what makes the
 * sweep the delivery rather than a delay in front of one.
 */
export function backoffMs(attempts: number): number {
	if (attempts <= 0) return 0;
	return Math.min(BACKOFF_CEILING_MS, BACKOFF_FIRST_MS * 2 ** (attempts - 1));
}

/**
 * every rung up to the ceiling, read out of {@link backoffMs} itself.
 *
 * the query below has to express the same ladder in SQL, and a ladder written twice is two ladders:
 * generating the `case` from the function is what keeps the row a run reads and the row a test
 * calls `backoffMs` for the same row. it terminates because the ladder saturates.
 */
const LADDER: readonly number[] = (() => {
	const rungs: number[] = [];
	for (let attempts = 0; ; attempts++) {
		const wait = backoffMs(attempts);
		rungs.push(wait);
		if (wait === BACKOFF_CEILING_MS) return rungs;
	}
})();

/** when a row's wait ends, from its `updated_at` and `attempts`: what a run and the next-due read share. */
function waitEndsAt(): SQL<number> {
	const rungs = LADDER.map(
		(wait, attempts) => sql`when ${quickbooksSync.attempts} = ${attempts} then ${wait}`
	);
	return sql<number>`(${quickbooksSync.updatedAt} + (case ${sql.join(rungs, sql` `)} else ${BACKOFF_CEILING_MS} end))`;
}

/** the rows whose wait is over at `now`, as a condition on `updated_at` and `attempts`. */
function waitIsOver(now: Date): SQL {
	return sql`${waitEndsAt()} <= ${now.getTime()}`;
}

/**
 * whether a company is connected with its income account picked. the adapter asks only for the
 * roles a record's own lines name (`chosenAccounts` in ./quickbooks.ts). every gift names income,
 * so short of it a run stops at the first gift it reaches and writes no row, on
 * `accounts_not_chosen` where the credential is live (a dead one stops it on `reconnect_needed`
 * first; both are in ./quickbooks.ts). a correction with no income line, taken ahead of every gift,
 * would still go over, and this read does not tell it apart. fees are named only by a gift with a
 * fee or a correction with a fee line, so a gift with none is sent while fees are unpicked: fees
 * are left out here, and a row that needs them reads as due, the run that reaches it stopping on
 * `accounts_not_chosen`. the connection is the one row `quickbooks_connection_id_check` allows.
 */
const INCOME_PICKED = sql`exists (select 1 from ${quickbooksConnection}
	where ${quickbooksConnection.incomeAccountId} is not null)`;

/**
 * when a run could next send a queued entry, or null where nothing can be sent: the earliest of the
 * owed rows' waits (a lease on one that outlasts it counted), over the rows `unclaimed` admits
 * apart from its lease. a deployment with no company connected, one whose income account is not
 * picked yet (bar a correction with no income line, see `INCOME_PICKED`), or one short of a key the
 * books cannot be reached without (`unsetQuickbooksKeys`), sends nothing, and a reversal whose
 * gift has not gone over is not owed yet (`awaitingWhatItAnswers` in ./outbox.ts). one read over
 * the `status` range of `quickbooks_sync_status_due_idx`, the rows still pending.
 */
export async function nextBooksDue(db: Db, env: unknown): Promise<Date | null> {
	if (unsetQuickbooksKeys(env).length > 0) return null;
	const [row] = await db
		.select({
			at: sql<number | null>`min(max(${waitEndsAt()}, coalesce(${quickbooksSync.leasedUntil}, 0)))`
		})
		.from(quickbooksSync)
		.where(
			and(
				eq(quickbooksSync.status, 'pending'),
				sql`not ${awaitingWhatItAnswers(quickbooksSync.entryGroupId)}`,
				INCOME_PICKED
			)
		);
	return row?.at == null ? null : new Date(row.at);
}

/**
 * the rows a run may take: owed, held by nobody, and not a reversal whose gift has yet to go over.
 *
 * a lease that has run out is no lease — the run that wrote it is gone and the gift is owed either
 * way. `pending` and no other status: a row given up on waits for a person, and a sent one is
 * finished. a reversal waits on the row it answers being `sent` (`awaitingWhatItAnswers` in
 * ./outbox.ts), and is taken by the first run after it is.
 */
function unclaimed(now: Date) {
	return and(
		eq(quickbooksSync.status, 'pending'),
		or(isNull(quickbooksSync.leasedUntil), lte(quickbooksSync.leasedUntil, now)),
		sql`not ${awaitingWhatItAnswers(quickbooksSync.entryGroupId)}`
	);
}

/**
 * the rows an operator is told about at `now`: given up on, or waiting after a failure.
 *
 * a `pending` row with no attempt behind it is a gift queued a moment ago and is nobody's problem,
 * which is what keeps an ordinary minute's gifts out of an outage's count. so is a row tried before
 * with no refusal standing on it, as where somebody acted on the last one and it has not been tried
 * since (./backlog.ts). a row under a live claim is not waiting either: the claim counted its
 * attempt before any answer came, so it is a send in flight. once that lease is out, the run holding
 * it died, and the row is counted.
 */
export function failing(now: Date) {
	return or(
		eq(quickbooksSync.status, 'failed'),
		and(
			eq(quickbooksSync.status, 'pending'),
			gt(quickbooksSync.attempts, 0),
			or(
				and(isNull(quickbooksSync.leasedUntil), isNotNull(quickbooksSync.lastError)),
				lte(quickbooksSync.leasedUntil, now)
			)
		)
	);
}

/**
 * the backlog: every row still owed to QuickBooks, whatever it has been through.
 *
 * `in` rather than "not sent", so the read is one the status index can answer. it is what a blocked
 * run counts, because a stop changes no row's status and row state does not say what is stuck.
 */
const UNFINISHED = inArray(quickbooksSync.status, ['pending', 'failed']);

/**
 * where a refusal lands.
 *
 *   run     — the whole backlog is behind this one fault. no row changes status and the run ends.
 *   row     — this row will be refused the same way forever. it becomes `failed`.
 *   attempt — worth asking again. the row stays `pending` and waits out its backoff.
 */
export type FailureLanding = 'run' | 'row' | 'attempt';

/**
 * total over the port's reasons, so one added to ./provider.ts is a compile error here rather than
 * a row quietly given up on. ./deliver.spec.ts holds the same table a second time, which is what
 * makes the decision somebody's rather than the default's.
 */
const LANDING_OF: Readonly<Record<AccountingFailureReason, FailureLanding>> = {
	not_connected: 'run',
	accounts_not_chosen: 'run',
	reconnect_needed: 'run',
	rate_limited: 'run',
	unreachable: 'run',
	credential_unsaved: 'run',
	not_found: 'row',
	unmapped_account: 'row',
	invalid_record: 'row',
	internal_error: 'row',
	provider_error: 'attempt',
	holding_not_chosen: 'attempt'
};

export function landingOf(reason: AccountingFailureReason): FailureLanding {
	return LANDING_OF[reason];
}

/**
 * whether a run stopped by a reason tells an operator, and how soon.
 *
 *   at_once       — nothing clears this without somebody acting, so a backlog behind it is a
 *                   backlog nobody will otherwise notice.
 *   after_a_while — worth an email only once the oldest gift has waited out {@link BLIP_GRACE_MS}.
 *   never         — a throttled provider comes back on its own, and a deployment nobody has
 *                   connected is a deliberate act the QuickBooks page shows.
 */
export type BlockedNotice = 'at_once' | 'after_a_while' | 'never';

/**
 * total over the port's reasons the way {@link LANDING_OF} is, so a reason added to ./provider.ts
 * is a compile error rather than one that silently never tells anybody.
 *
 * the row-level reasons are `never` because they cannot arrive here at all — `landingOf` is what
 * decides whether a refusal stops a run — and they are written out rather than left to a default,
 * because a default is how a reason that *should* stop a run comes to say nothing.
 */
const BLOCKED_NOTICE_OF: Readonly<Record<AccountingFailureReason, BlockedNotice>> = {
	reconnect_needed: 'at_once',
	accounts_not_chosen: 'at_once',
	unreachable: 'after_a_while',
	rate_limited: 'never',
	credential_unsaved: 'never',
	not_connected: 'never',
	not_found: 'never',
	unmapped_account: 'never',
	invalid_record: 'never',
	internal_error: 'never',
	provider_error: 'never',
	holding_not_chosen: 'never'
};

export function blockedNoticeOf(reason: AccountingFailureReason): BlockedNotice {
	return BLOCKED_NOTICE_OF[reason];
}

/**
 * what an operator does about a run stopped by `reason`, for the three reasons
 * {@link BLOCKED_NOTICE_OF} emails about — a reason moved off `never` there needs its own line here.
 * the presses are named as the QuickBooks page names them
 * (../../../routes/_app.admin.integrations.quickbooks.tsx).
 */
function blockedAction(reason: AccountingFailureReason, origin: string | null): string {
	switch (reason) {
		case 'reconnect_needed':
			// not always a sign-in: an ended subscription and a missing permission stop a run under
			// this reason too, and the page says which (`classify` in ./quickbooks.ts).
			return `${seeWhy(quickbooksPage(origin))}${FORWARD_IF_HIDDEN}`;
		case 'accounts_not_chosen':
			return `Go to QuickBooks under Integrations, at ${quickbooksPage(origin)}, and choose the required accounts. Press Save accounts.${FORWARD_IF_HIDDEN}`;
		default:
			return 'Nothing. Gifts sync once QuickBooks can be reached again.';
	}
}

/**
 * where the QuickBooks page is, absolute where the origin is known. with none it is named
 * by its path, since a relative address is broken in every inbox.
 */
function quickbooksPage(origin: string | null): string {
	return origin === null
		? `${QUICKBOOKS_PAGE_PATH} on your dashboard`
		: `${origin}${QUICKBOOKS_PAGE_PATH}`;
}

/** the way to the reason, which no notice quotes. */
function seeWhy(page: string): string {
	return `Open your QuickBooks settings to see why, at ${page}.`;
}

/** the part of the QuickBooks page about the entries that didn't sync. */
function syncSection(origin: string | null): string {
	return origin === null ? quickbooksPage(origin) : `${quickbooksPage(origin)}#quickbooks-sync`;
}

/**
 * the notice goes to every joined member, and only the deployer can open QuickBooks
 * (`STAFF_USER_ID`, AGENTS.md → Boundaries) — so it says who can act on it.
 */
const FORWARD_IF_HIDDEN =
	' Only whoever set up this site can open that page, so if you can’t see it, forward this ' +
	'email to them.';

/**
 * what one queued entry group came to, and what it asks of the caller.
 *
 *   sent         — it is in the company's books, under `remoteId`.
 *   nothing_owed — nothing for this call to send: no queue row carries that id, the row is
 *                  finished or given up on, or another run is holding it. nothing was sent.
 *   given_up     — the row is `failed`. a person decides whether it is ever sent.
 *   waiting      — the row is still `pending` and is read again once its backoff is over.
 *   blocked      — nothing about this row: the deployment cannot send at all. **a caller working
 *                  through a backlog stops here**, because every row behind it answers the same.
 */
export type QueuedEntryResult =
	| { readonly disposition: 'sent'; readonly remoteId: string }
	| { readonly disposition: 'nothing_owed'; readonly detail: string }
	| {
			readonly disposition: 'given_up' | 'waiting' | 'blocked';
			readonly failure: AccountingFailure;
	  };

/**
 * one queued entry group sent, and its row written to say so.
 *
 * **the row is claimed before anything is sent**, by the update's own `where` — so a second run
 * over the same row claims nothing and sends nothing, and this one posts the gift once.
 *
 * `now` is the run's start and is what the row's `updated_at` is set to, so the backoff is
 * measured against the clock the next run reads rather than against whenever the write landed.
 *
 * the sweep below is what calls it. a retry on the QuickBooks page does not: ./backlog.ts puts every
 * given-up row back to `pending`, and the next sweep is what sends them.
 */
export async function sendQueuedEntry(
	deps: AccountingDeliveryDeps,
	entryGroupId: string,
	now: Date
): Promise<QueuedEntryResult> {
	const [claimed] = await deps.db
		.update(quickbooksSync)
		.set({
			leasedUntil: new Date(now.getTime() + LEASE_MS),
			// counted as the row is taken, not once the answer is in: a run can die between the post
			// landing and writing it down, and the count it left is what tells the next send to look
			// before it posts, and a start-date move not to drop the row (./outbox.ts).
			attempts: sql`${quickbooksSync.attempts} + 1`,
			realmId: CONNECTED_REALM,
			// held where it is, the way `stamp` below holds it: `updated_at` is what the backoff is
			// measured from, and it moves when a row-level answer is written.
			updatedAt: sql`${quickbooksSync.updatedAt}`
		})
		.where(and(eq(quickbooksSync.entryGroupId, entryGroupId), unclaimed(now)))
		.returning({ attempts: quickbooksSync.attempts, updatedAt: quickbooksSync.updatedAt });

	if (claimed === undefined) return unclaimable(deps.db, entryGroupId);

	const sendable = await readSendable(deps.db, entryGroupId);
	if (!sendable.ok) return land(deps.db, entryGroupId, sendable, 'unsent', now);

	// what the adapter spends on looking for a record it may already have posted (./quickbooks.ts):
	// one attempt is this claim's own, so a row claimed at one is a row nothing has ever sent.
	const attempt: SendAttempt = claimed.attempts > 1 ? 'again' : 'first';
	// held by the claim, so it is the `updated_at` the last row-level answer or retry wrote: the same
	// after a call that never answered, a stopped run or a run that died.
	const revision = String(claimed.updatedAt.getTime());
	const sent = await sendOver(deps.provider, sendable.value, attempt, revision);
	if (!sent.ok) return land(deps.db, entryGroupId, sent, 'sent', now);

	await deps.db
		.update(quickbooksSync)
		.set({
			status: 'sent',
			remoteId: sent.value.remoteId,
			lastError: null,
			leasedUntil: null,
			updatedAt: now,
			realmId: sent.value.companyId
		})
		.where(eq(quickbooksSync.entryGroupId, entryGroupId));
	return { disposition: 'sent', remoteId: sent.value.remoteId };
}

function sendOver(
	provider: AccountingProvider,
	sendable: Sendable,
	attempt: SendAttempt,
	revision: string
): Promise<AccountingResult<RemoteRecord>> {
	switch (sendable.kind) {
		case 'gift':
			return provider.sendGift(sendable.gift, attempt, revision);
		case 'correction':
			return provider.sendCorrection(sendable.correction, attempt, revision);
		case 'reversal':
			return provider.sendReversal(sendable.reversal, attempt, revision);
	}
}

/** why nothing was claimed, in the words a person reads. nothing was sent on any of these paths. */
async function unclaimable(db: Db, entryGroupId: string): Promise<QueuedEntryResult> {
	const [queued] = await db
		.select({
			status: quickbooksSync.status,
			awaiting: sql<number>`${awaitingWhatItAnswers(quickbooksSync.entryGroupId)}`
		})
		.from(quickbooksSync)
		.where(eq(quickbooksSync.entryGroupId, entryGroupId));

	if (queued === undefined) {
		return {
			disposition: 'nothing_owed',
			detail: `No journal entry is queued for QuickBooks under the id ${entryGroupId}.`
		};
	}
	if (queued.status === 'sent') {
		// finished is finished: re-sending would duplicate a hand-edit or resurrect a record
		// somebody deleted in QuickBooks on purpose (../db/schema.ts).
		return {
			disposition: 'nothing_owed',
			detail: `The journal entry ${entryGroupId} is already in QuickBooks.`
		};
	}
	if (queued.status === 'failed') {
		return {
			disposition: 'nothing_owed',
			detail: `The journal entry ${entryGroupId} was given up on, and reaches QuickBooks only if somebody retries it.`
		};
	}
	if (queued.awaiting === 1) {
		return {
			disposition: 'nothing_owed',
			detail: `The journal entry ${entryGroupId} reverses one the connected QuickBooks company does not hold yet, and reaches QuickBooks only after that one does.`
		};
	}
	return {
		disposition: 'nothing_owed',
		detail: `Another delivery run is sending the journal entry ${entryGroupId}.`
	};
}

/**
 * the refusal written where it belongs, or left off the row where it is not about it. a send that
 * was never answered is the exception: its row keeps the attempt, and so the reason.
 *
 * `unsent` is a refusal from before anything was handed to the provider. a run or row landing
 * gives the claim's attempt back for it, since nothing left for Intuit; a waiting row keeps it,
 * because its wait is read off the count.
 */
async function land(
	db: Db,
	entryGroupId: string,
	failure: AccountingFailure,
	handed: 'sent' | 'unsent',
	now: Date
): Promise<QueuedEntryResult> {
	const landing = landingOf(failure.reason);
	// the run-level answers other than `unreachable` say nothing was made. `unreachable` keeps
	// the attempt: a call whose answer never came may have created the record, and the count is
	// what tells the next send to look before it posts.
	const givesBack = handed === 'unsent' || (landing === 'run' && failure.reason !== 'unreachable');
	// an attempt that stays counted may have reached the company the send addressed, so the row
	// names it where the adapter said, and keeps the claim's where it did not: a later record about
	// the same gift goes only to the books this one may be in (./outbox.ts). one given back leaves a
	// row nothing ever sent naming no company, which is what the outbox reads such a row by.
	const addressed = failure.companyId === undefined ? {} : { realmId: failure.companyId };
	const claimLeaves = givesBack
		? {
				attempts: sql`${quickbooksSync.attempts} - 1`,
				realmId: sql`case when ${quickbooksSync.attempts} = 1 and ${quickbooksSync.remoteId} is null then null else ${quickbooksSync.realmId} end`
			}
		: addressed;
	if (landing === 'run') {
		// the row is left as it stands, minus the claim: nothing about it is why the run stopped, and
		// the next run has to be free to read it again. one that keeps its attempt says why, since it
		// is counted as waiting after a failure from here ({@link failing}).
		await db
			.update(quickbooksSync)
			.set({
				...claimLeaves,
				...(givesBack ? {} : { lastError: failure.detail }),
				leasedUntil: null,
				updatedAt: sql`${quickbooksSync.updatedAt}`
			})
			.where(eq(quickbooksSync.entryGroupId, entryGroupId));
		return { disposition: 'blocked', failure };
	}

	if (landing === 'row') {
		await db
			.update(quickbooksSync)
			.set({
				...claimLeaves,
				status: 'failed',
				lastError: failure.detail,
				leasedUntil: null,
				updatedAt: now
			})
			.where(eq(quickbooksSync.entryGroupId, entryGroupId));
		return { disposition: 'given_up', failure };
	}

	await db
		.update(quickbooksSync)
		.set({
			...addressed,
			lastError: failure.detail,
			// given back rather than left to expire: the backoff is what decides when this row is
			// read again, and a lease outliving it would be a second, longer wait nobody asked for.
			leasedUntil: null,
			updatedAt: now
		})
		.where(eq(quickbooksSync.entryGroupId, entryGroupId));
	return { disposition: 'waiting', failure };
}

/**
 * every entry group whose wait is over, sent, and an operator told where the backlog is stuck.
 *
 * `now` is the run's start. a run sends this feed's pace (../outbox/budget.ts), in the
 * order {@link dueRows} takes them. one row's fault does not stop the rest; a fault the whole
 * backlog is behind does, and leaves every row unsent for the next run to read again.
 */
export async function sendDueEntries(deps: AccountingDeliveryDeps, now: Date): Promise<void> {
	const due = await dueRows(deps.db, now, PACE.books);

	const deadline = now.getTime() + RUN_DEADLINE_MS;
	let blocked: AccountingFailure | null = null;
	let tried = false;
	for (const { entryGroupId } of due) {
		if (Date.now() >= deadline) break;
		try {
			const result = await sendQueuedEntry(deps, entryGroupId, now);
			if (result.disposition === 'blocked') {
				blocked = result.failure;
				report('the QuickBooks delivery stopped:', result.failure.reason);
				break;
			}
			tried ||= result.disposition !== 'nothing_owed';
		} catch (error) {
			// the row is left as the claim wrote it, lease and attempt: what throws here is the
			// database or a defect in the adapter, either can come after the post landed, and the row
			// is read again once the lease is out.
			report(`sending the journal entry ${entryGroupId} to QuickBooks faulted:`, error);
		}
	}

	if (blocked !== null) {
		if (blocked.reason === 'reconnect_needed') await saveQuickbooksStop(deps.db, blocked.detail);
		await notifyBlocked(deps, blocked, now);
		return;
	}
	if (tried) await saveQuickbooksStop(deps.db, null);
	await notifyFailing(deps, now);
}

/**
 * whether a row was queued by its own settlement rather than by a start-date move or a connect.
 *
 * a settlement's row copies its entry group's `created_at` and theirs carries their own time
 * (./outbox.ts's `pendingRow`), so equality is the whole test.
 */
const QUEUED_AS_SETTLED = sql`${quickbooksSync.createdAt} = ${entryGroup.createdAt}`;

/**
 * what one run reads: at most `sends` entry groups nobody is holding whose wait is over. gifts
 * queued as they settled come first, oldest queued first, then the history a move or a connect
 * queued, in date order.
 *
 * gifts first because a move earlier can queue the whole of a deployment's history, sent a run's
 * pace at a time, and a gift that settles after it would otherwise wait for all of it. the sort is
 * over every due row rather than read off `quickbooks_sync_status_due_idx`, which answers the
 * filter only — the tier comes from the entry group, and the table has no column of its own that
 * carries it.
 *
 * exported for its query rather than its rows, so ./deliver.db.spec.ts can read sqlite's plan
 * for this statement and ./outbox.db.spec.ts the order a move leaves. a second copy of the
 * query written there would be a second query.
 */
export function dueRows(db: Db, now: Date, sends: number) {
	return db
		.select({ entryGroupId: quickbooksSync.entryGroupId })
		.from(quickbooksSync)
		.innerJoin(entryGroup, eq(entryGroup.id, quickbooksSync.entryGroupId))
		.where(and(unclaimed(now), waitIsOver(now)))
		.orderBy(
			sql`case when ${QUEUED_AS_SETTLED} then 0 else 1 end`,
			sql`case when ${QUEUED_AS_SETTLED} then ${quickbooksSync.createdAt} else ${entryGroup.occurredAt} end`,
			asc(quickbooksSync.entryGroupId)
		)
		.limit(sends);
}

/** one alert for the whole failing backlog, and no second one until the cooldown is out. */
async function notifyFailing(deps: AccountingDeliveryDeps, now: Date): Promise<void> {
	const [tally] = await deps.db
		.select({
			rows: sql<number>`count(*)`,
			givenUp: sql<number>`count(case when ${quickbooksSync.status} = 'failed' then 1 end)`,
			// a waiting row whose reason names a fix is one an operator acts on, as on the QuickBooks
			// page (./quickbooks-screen.ts).
			toFix: sql<number>`count(case when ${quickbooksSync.status} = 'pending'
				and json_extract(${quickbooksSync.lastError}, '$.fix') is not null then 1 end)`,
			reported: reportedSince(now)
		})
		.from(quickbooksSync)
		.where(failing(now));

	if (tally === undefined || tally.rows === 0) return;
	if (tally.reported > 0) return;

	const needed = tally.givenUp + tally.toFix;
	const page = syncSection(deps.origin);
	const action =
		tally.givenUp > 0
			? `${seeWhy(page)} Fix what it says, then try those entries again.`
			: needed > 0
				? `${seeWhy(page)} Fix what it says. Those entries are then sent again automatically.`
				: `There’s nothing to do. Your QuickBooks settings show how many are waiting, at ${page}.`;

	await alert(deps, {
		headline: 'Some entries couldn’t be sent to QuickBooks',
		body:
			'They’re safe in your donations app; only QuickBooks is missing them. This email comes at ' +
			'most once a day for the same problem, not once per entry.',
		facts: [
			{ label: 'Being retried automatically', value: String(tally.rows - needed) },
			{ label: 'Need your help', value: String(needed) }
		],
		action: `${action}${FORWARD_IF_HIDDEN}`
	});

	await stamp(deps.db, failing(now), now);
}

/**
 * one alert for a run that could not send anything at all, and no second one until the cooldown
 * is out.
 *
 * the count is every unfinished row rather than the rows this run read: what is waiting is the
 * whole backlog, and the run stopped before reading most of it.
 */
async function notifyBlocked(
	deps: AccountingDeliveryDeps,
	failure: AccountingFailure,
	now: Date
): Promise<void> {
	const notice = blockedNoticeOf(failure.reason);
	if (notice === 'never') return;

	const [backlog] = await deps.db
		.select({
			waiting: sql<number>`count(*)`,
			oldest: sql<number | null>`min(${quickbooksSync.createdAt})`,
			reported: reportedSince(now)
		})
		.from(quickbooksSync)
		.where(UNFINISHED);

	if (backlog === undefined || backlog.waiting === 0 || backlog.oldest === null) return;
	if (notice === 'after_a_while' && backlog.oldest > now.getTime() - BLIP_GRACE_MS) return;
	if (backlog.reported > 0) return;

	await alert(deps, {
		headline: 'No gifts are syncing to QuickBooks',
		body:
			'One problem with your QuickBooks connection is holding up every gift. Your gifts are safe ' +
			'in your donations app, and all of them sync once it’s fixed. This email repeats once a ' +
			'day until then.',
		facts: [
			{ label: 'Gifts waiting', value: String(backlog.waiting) },
			{ label: 'Oldest waiting for', value: waited(now.getTime() - backlog.oldest) }
		],
		action: blockedAction(failure.reason, deps.origin)
	});

	await stamp(deps.db, UNFINISHED, now);
}

/** how many rows of the set were reported inside {@link NOTICE_COOLDOWN_MS} of `now`. */
function reportedSince(now: Date): SQL<number> {
	const since = now.getTime() - NOTICE_COOLDOWN_MS;
	return sql<number>`count(case when ${quickbooksSync.notifiedAt} > ${since} then 1 end)`;
}

/**
 * `notified_at` written on every row of `set`, whatever it carried.
 *
 * every row and not only the unstamped ones, because the stamp is what the next cooldown is
 * measured from: a row left holding an older one would put the set back over the rung the moment
 * that one aged out, and report a backlog already reported.
 *
 * `updated_at` is held where it is, because it is what the wait is measured from: a row costed
 * another interval for having been reported is a gift that reaches the books later for no reason.
 * `attempts` is untouched for the same reason — being reported is not an attempt.
 */
async function stamp(db: Db, set: SQL | undefined, now: Date): Promise<void> {
	await db
		.update(quickbooksSync)
		.set({ notifiedAt: now, updatedAt: sql`${quickbooksSync.updatedAt}` })
		.where(set);
}

/** how long the oldest gift has waited, in the words somebody reading it would use. */
function waited(ms: number): string {
	const minutes = Math.max(0, Math.round(ms / 60_000));
	if (minutes < 90) return counted(minutes, 'minute');
	const hours = Math.round(minutes / 60);
	return hours < 48 ? counted(hours, 'hour') : counted(Math.round(hours / 24), 'day');
}

function counted(n: number, word: string): string {
	return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function report(message: string, detail: unknown): void {
	try {
		console.error(message, detail);
	} catch {
		// nothing to report it to, and nothing here may throw.
	}
}
