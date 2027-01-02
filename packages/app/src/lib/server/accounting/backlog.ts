import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { PICKER_LABELS } from '../../accounting/picker-labels';
import type { Db } from '../db/client';
import { entryGroup, quickbooksSync } from '../db/schema';
import { failing } from './deliver';
import { giftOf, isReversal } from './outbox';
import type { AccountRole, RefusalWords } from './provider';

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
// saving the accounts there also clears the reasons off waiting rows, bar those naming an account
// still unpicked (`forgetWaitingReasons` below), and changes nothing else about them.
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
	/** whether any gift is still owed to the books: waiting for a run, or given up on. */
	readonly owed: boolean;
	/** why the gifts given up on were refused, the reason holding the most first. */
	readonly failedReasons: readonly FailedReason[];
	/** the same for the gifts a run tries again by itself, those a refusal still stands on. */
	readonly retriedReasons: readonly HeldReason[];
}

/**
 * one reason and how many entries it holds. refusals whose problem and fix read the same are one
 * reason, whatever QuickBooks gave for each.
 */
export interface HeldReason {
	readonly reason: Pick<RefusalWords, 'problem' | 'fix' | 'docSection'> & {
		/** each different code and message QuickBooks gave, the pair on the most entries first. */
		readonly said: readonly Pick<RefusalWords, 'code' | 'message'>[];
	};
	readonly entries: number;
}

/** a reason gifts were given up on for, and what waits behind those gifts. */
export interface FailedReason extends HeldReason {
	/**
	 * the refunds and disputes waiting on those gifts, what puts one back or settles one up counted
	 * with them, and how many gifts they wait on. null for none.
	 *
	 * none of them is tried until the gift is sent (./deliver.ts), so none has an error of its own to
	 * show, and a gift an operator recorded in QuickBooks by hand instead of retrying leaves each one
	 * waiting for good — a refund to record there by hand too.
	 */
	readonly held: { readonly refunds: number; readonly gifts: number } | null;
}

/** every status that is not finished. `sent` is the one terminal state and is never read back. */
const UNFINISHED = inArray(quickbooksSync.status, ['pending', 'failed']);

const giftRow = alias(quickbooksSync, 'gift_row');

/** a reason's identity: what an operator reads of it before opening it. */
const reasonKey = ({ problem, fix }: Pick<RefusalWords, 'problem' | 'fix'>): string =>
	JSON.stringify([problem, fix]);

/** the stored refusals as reasons, from lines each holding a different one, the most entries first. */
function merged(
	lines: readonly { readonly reason: RefusalWords | null; readonly entries: number }[]
): HeldReason[] {
	const byKey = new Map<string, HeldReason>();
	for (const { reason: stored, entries } of lines) {
		if (stored === null) continue;
		const { problem, fix, code, message, docSection } = stored;
		const key = reasonKey(stored);
		const already = byKey.get(key);
		const said = already?.reason.said ?? [];
		const hasSaid =
			(code === null && message === null) ||
			said.some((entry) => entry.code === code && entry.message === message);
		const resolvedDocSection = already?.reason.docSection ?? docSection;
		byKey.set(key, {
			reason: {
				problem,
				fix,
				...(resolvedDocSection === undefined ? {} : { docSection: resolvedDocSection }),
				said: hasSaid ? said : [...said, { code, message }]
			},
			entries: (already?.entries ?? 0) + entries
		});
	}
	return [...byKey.values()].sort((a, b) => b.entries - a.entries);
}

/**
 * the queue as it stands at `now`, in one batch: two aggregates over the index the sweep already
 * has, the reasons on the rows an operator is told about (`failing` in ./deliver.ts), and each gift
 * given up on with reversals held behind it — each reversal keyed on the gift's own payment row or
 * a refund of it (`giftOf` in ./outbox.ts).
 */
export async function readQuickbooksBacklog(db: Db, now: Date): Promise<QuickbooksBacklog> {
	const waitsOn = giftOf(entryGroup.sourceId);
	const entries = sql<number>`count(*)`.as('entries');
	const [[row], waitedOn, reasons] = await db.batch([
		db
			.select({
				failed: sql<number>`coalesce(sum(case when ${eq(quickbooksSync.status, 'failed')} then 1 else 0 end), 0)`,
				owed: sql<number>`count(case when ${UNFINISHED} then 1 end)`
			})
			.from(quickbooksSync),
		db
			.select({
				reason: giftRow.lastError,
				refunds: sql<number>`count(*)`.as('refunds')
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
			.groupBy(giftRow.entryGroupId),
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
		merged(reasons.filter((line) => line.status === status));
	const heldFor = (reason: HeldReason['reason']): FailedReason['held'] => {
		const gifts = waitedOn.filter(
			(gift) => gift.reason !== null && reasonKey(gift.reason) === reasonKey(reason)
		);
		return gifts.length === 0
			? null
			: { refunds: gifts.reduce((sum, gift) => sum + gift.refunds, 0), gifts: gifts.length };
	};

	return {
		failed: row?.failed ?? 0,
		owed: (row?.owed ?? 0) > 0,
		failedReasons: reasonsOf('failed').map((line) => ({ ...line, held: heldFor(line.reason) })),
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
 * a reason naming one of `unpicked`, the pickers saved empty, still stands. it names each by its
 * `PICKER_LABELS` entry (`chosenAccounts` in ./quickbooks.ts), which no other reason carries.
 *
 * `updated_at` is held, since the wait and the request id are both read off it (./deliver.ts,
 * ./quickbooks.ts).
 */
export async function forgetWaitingReasons(
	db: Db,
	unpicked: readonly AccountRole[]
): Promise<void> {
	await db
		.update(quickbooksSync)
		.set({ lastError: null, updatedAt: sql`${quickbooksSync.updatedAt}` })
		.where(
			and(
				eq(quickbooksSync.status, 'pending'),
				isNotNull(quickbooksSync.lastError),
				...unpicked.map(
					(role) =>
						sql`instr(json_extract(${quickbooksSync.lastError}, '$.problem'), ${PICKER_LABELS[role]}) = 0`
				)
			)
		);
}
