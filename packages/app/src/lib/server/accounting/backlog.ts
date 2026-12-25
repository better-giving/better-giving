import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import type { Db } from '../db/client';
import { entryGroup, quickbooksSync } from '../db/schema';
import { failing } from './deliver';
import { giftOf, isReversal } from './outbox';
import type { RefusalWords } from './provider';

// what the console says about the queue, and the one press an operator has over it.
//
// it is separate from ./deliver.ts because the questions are different: that module is the run —
// what to send next, where a refusal lands, when a notice goes out — and this one is a screen's
// read and a person's press. what they share is the table, and the split between them is stated at
// ./deliver.ts's own header: every status a *run* writes is written there, and the one status a
// *person* writes is written here.
//
// **a retry is the only thing an operator may do to a row, and it is the only thing worth
// offering.** a row that was given up on is one no later run reads (`failed` in ./deliver.ts), so
// something has to put it back — and what is being repaired is never the row itself but the mapping
// or the connection behind it, which the operator has just fixed on the screen this press sits on.
// saving the accounts there also clears the reasons off waiting rows (`forgetWaitingReasons` below),
// and changes nothing else about them.
// no press here deletes a row and none marks one sent: a gift owed to the books stays owed, and a
// row claiming a record that was never created is a gift nothing will ever find. the one thing that
// removes a row is moving the start date later (./outbox.ts), and only a row no run has ever sent:
// one waiting for its first send. that is a gift dated before the new date, which the operator has
// just said the books do not take, or a refund or dispute of such a gift, whatever its own date —
// a reversal's row goes with its gift's.

/** the queue as an operator is shown it. */
export interface QuickbooksBacklog {
	/** how many gifts were given up on. what a retry acts on, and nothing else. */
	readonly failed: number;
	/**
	 * when the oldest gift still owed to the books was queued, or null where none is.
	 *
	 * every unfinished row counts, `pending` as well as `failed`: what it answers is how far behind
	 * the books are, and a gift waiting on a backoff is as far behind as one given up on.
	 */
	readonly oldestWaitingAt: Date | null;
	/**
	 * every refund, dispute, what puts one back or settles one up that waits on a gift given up on,
	 * with that gift.
	 *
	 * none of them is tried until the gift is sent (./deliver.ts), so none has an error of its own to
	 * show, and a gift an operator recorded in QuickBooks by hand instead of retrying leaves each one
	 * waiting for good — a refund to record there by hand too.
	 */
	readonly heldBehindFailed: readonly HeldReversal[];
	/** why the gifts given up on were refused, the reason holding the most first. */
	readonly failedReasons: readonly HeldReason[];
	/** the same for the gifts a run tries again by itself, those a refusal still stands on. */
	readonly retriedReasons: readonly HeldReason[];
}

/** one reason as the last refusal left it on the row, and how many entries it holds. */
export interface HeldReason {
	readonly reason: RefusalWords;
	readonly entries: number;
}

/** a reversal's queue row, by its entry group, and the gift's entry group it waits on. */
export interface HeldReversal {
	readonly entryGroupId: string;
	readonly waitsOn: string;
}

/** every status that is not finished. `sent` is the one terminal state and is never read back. */
const UNFINISHED = inArray(quickbooksSync.status, ['pending', 'failed']);

const giftRow = alias(quickbooksSync, 'gift_row');

/**
 * the queue as it stands at `now`, in one batch: two aggregates over the index the sweep already
 * has, the reasons on the rows an operator is told about (`failing` in ./deliver.ts), and the
 * reversals held behind a gift given up on — each keyed on the gift's own payment row or a refund
 * of it (`giftOf` in ./outbox.ts).
 */
export async function readQuickbooksBacklog(db: Db, now: Date): Promise<QuickbooksBacklog> {
	const waitsOn = giftOf(entryGroup.sourceId);
	const entries = sql<number>`count(*)`.as('entries');
	const [[row], held, reasons] = await db.batch([
		db
			.select({
				failed: sql<number>`coalesce(sum(case when ${eq(quickbooksSync.status, 'failed')} then 1 else 0 end), 0)`,
				oldestWaitingAt: sql<
					number | null
				>`min(case when ${UNFINISHED} then ${quickbooksSync.createdAt} end)`
			})
			.from(quickbooksSync),
		db
			.select({
				entryGroupId: quickbooksSync.entryGroupId,
				// aliased: a batch reads a row back by column name, and both of these are `entry_group_id`.
				waitsOn: sql<string>`${giftRow.entryGroupId}`.as('waits_on')
			})
			.from(quickbooksSync)
			.innerJoin(entryGroup, eq(entryGroup.id, quickbooksSync.entryGroupId))
			.innerJoin(giftRow, eq(giftRow.entryGroupId, waitsOn))
			.where(
				and(
					eq(quickbooksSync.status, 'pending'),
					isReversal(entryGroup.sourceType, entryGroup.sourceId),
					eq(giftRow.status, 'failed')
				)
			)
			.orderBy(asc(quickbooksSync.entryGroupId)),
		db
			.select({
				status: quickbooksSync.status,
				reason: quickbooksSync.lastError,
				entries
			})
			.from(quickbooksSync)
			.where(and(failing(now), isNotNull(quickbooksSync.lastError)))
			.groupBy(quickbooksSync.status, quickbooksSync.lastError)
			.orderBy(desc(entries), asc(quickbooksSync.lastError))
	]);
	const reasonsOf = (status: 'failed' | 'pending') =>
		reasons
			.filter((line) => line.status === status)
			.flatMap(({ reason, entries: held }) => (reason === null ? [] : [{ reason, entries: held }]));

	return {
		failed: row?.failed ?? 0,
		oldestWaitingAt: row?.oldestWaitingAt == null ? null : new Date(row.oldestWaitingAt),
		heldBehindFailed: held,
		failedReasons: reasonsOf('failed'),
		retriedReasons: reasonsOf('pending')
	};
}

/**
 * every row that was given up on, queued again, and how many there were.
 *
 * **the notice stamp goes with the status.** a row's stamp is what makes the failure notice once
 * per outage (../db/schema.ts), so a retry that left it standing would leave the outage marked as
 * already reported — and the next failure behind it, on rows an operator has just asked to be tried
 * again, would go out to nobody.
 *
 * **the reason goes too.** somebody has just acted on it, and a row waiting with no reason is one the
 * page and the notice leave alone (`failing` in ./deliver.ts) until it is refused again.
 *
 * `attempts` is left where it is. above zero it says a send may have reached QuickBooks, so the
 * next one looks before it posts and a start-date move never drops the row (./deliver.ts,
 * ./outbox.ts) — zeroing it here would post a gift already in the books a second time. the backoff
 * it feeds is measured from `updated_at`, which this write moves — so the first attempt after a
 * retry waits out one rung rather than going at once, a hundred rows released together do not all
 * call Intuit in the same second, and that send is posted under a fresh request id (./quickbooks.ts).
 */
export async function retryFailedEntries(db: Db): Promise<number> {
	const retried = await db
		.update(quickbooksSync)
		.set({ status: 'pending', notifiedAt: null, lastError: null })
		.where(eq(quickbooksSync.status, 'failed'))
		.returning({ entryGroupId: quickbooksSync.entryGroupId });
	return retried.length;
}

/**
 * drops the reasons off the rows a run tries again by itself, once the accounts are saved: a reason
 * naming a missing account would stand under the picker that now holds one until the row's next try.
 *
 * `updated_at` is held, since the wait and the request id are both read off it (./deliver.ts,
 * ./quickbooks.ts).
 */
export async function forgetWaitingReasons(db: Db): Promise<void> {
	await db
		.update(quickbooksSync)
		.set({ lastError: null, updatedAt: sql`${quickbooksSync.updatedAt}` })
		.where(and(eq(quickbooksSync.status, 'pending'), isNotNull(quickbooksSync.lastError)));
}
