import { and, count, desc, eq, gt, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import { z } from 'zod';
import { RECURRING_PLAN_STATUSES, type RecurringPlanStatus } from '$lib/recurring/statuses';
import { readContactSummaries } from '../contacts/queries';
import { applyPlanChange } from './changes';
import type { Db } from '../db/client';
import { cursorText, cutBatch, parseCursor, past } from '../db/keyset-cursor';
import { type RecurringInterval, recurringPlan, type RecurringPlan } from '../db/schema';

// what /admin/recurring reads, and the one write it performs.
//
// the same boundary ../donations/queries.ts and ../forms/queries.ts draw: the `recurringPlan` table
// object leaves this module in one named place, so a screen takes rows and never a query builder,
// and every place the table is touched is in a file a reader can open.
//
// that place is `everSubscribed` in ../contacts/queries.ts, which the donor file's subscribers view
// and its count spend. it is the crossing that file's header names from the other end, and it
// is forced by the same thing every other crossing in this app is: the question is about donors
// rather than about commitments, so the test has to be a predicate on a statement paging `contact`.
// nothing about a commitment is read there — only whether there ever was one — and a read that wanted a
// row belongs here. the exception is ../contacts/donor-page.ts, which reads one donor's plans in the
// same batch as their gifts.
//
// the donor's name and email come from ../contacts/queries.ts rather than from a join here, for
// the reason `readContactNames` states one module over: a join written here would read `contact`
// out of a file nobody looking for every reader of that table would think to open.
//
// nothing here calls the payment provider. a list that asks a processor anything fails or hangs
// whenever that processor does, and nothing on these screens is a fact about the processor's
// account — what the commitment is, when it started and where it stands are all this deployment's
// own rows. the one call there is is the cancel in ./stop.ts, which is a write an operator pressed.

/** how many commitments `listRecurringPlans` hands over at a time: a reading choice. */
export const RECURRING_LIST_LIMIT = 50;

/**
 * where a status sits in the order this list is read in.
 *
 * a `Record` over the union rather than an array, so a fourth status is a compile error here
 * rather than a row silently sorted last by an `else` arm — which on this screen would be a
 * commitment an operator can act on, listed behind every one they cannot.
 *
 * the order is the job rather than the chronology: this screen exists to act on a gift and only
 * the first two can be acted on, so those come first.
 */
const STATUS_RANK: Record<RecurringPlanStatus, number> = {
	active: 0,
	lapsed: 1,
	cancelled: 2
};

/**
 * that order as SQLite has to be told it.
 *
 * built from the record above rather than written out, so the two cannot drift — and built once at
 * module load rather than per call, because it is the same expression every time.
 */
const STATUS_ORDER: SQL = sql`case ${recurringPlan.status} ${sql.join(
	RECURRING_PLAN_STATUSES.map((status) => sql`when ${status} then ${STATUS_RANK[status]}`),
	sql.raw(' ')
)} end`;

/**
 * the columns of `recurring_plan` a list page renders, and `contact_id`, which it does not — that
 * one is how the donor is looked up.
 *
 * derived from `RecurringPlan` rather than written out, for the reason `DonationRow` is in
 * ../donations/queries.ts: a column renamed or retyped is a compile error here rather than a field
 * that silently stops arriving. everything else stays out — the two processor ids, the form, the
 * timestamps — because a column reaches a browser by being selected, and a projection is the only
 * thing that stops the next one added from doing so by default.
 */
type RecurringPlanRow = Pick<
	RecurringPlan,
	'id' | 'contactId' | 'amountMinor' | 'currency' | 'interval' | 'status' | 'nextChargeAt'
>;

/**
 * the columns above, as drizzle needs them named.
 *
 * spelled out beside the type it must agree with, and `satisfies` is what ties them together: a
 * column added to one and not the other stops compiling.
 */
const LIST_COLUMNS = {
	id: recurringPlan.id,
	contactId: recurringPlan.contactId,
	amountMinor: recurringPlan.amountMinor,
	currency: recurringPlan.currency,
	interval: recurringPlan.interval,
	status: recurringPlan.status,
	nextChargeAt: recurringPlan.nextChargeAt
} satisfies Record<keyof RecurringPlanRow, SQLiteColumn>;

/** one commitment as the list shows it: the row, and the donor it belongs to. */
export type RecurringListRow = Omit<RecurringPlanRow, 'contactId'> & {
	/** always populated — `contact.display_name` is denormalized, so no list branches on kind. */
	donorName: string;
	/** `null` for a donor nobody holds an address for, which the screen draws as a state. */
	donorEmail: string | null;
};

/** what the list is narrowed to. an empty or absent list is no filter: every value. */
export type RecurringListFilter = {
	readonly statuses?: readonly RecurringPlanStatus[];
	readonly intervals?: readonly RecurringInterval[];
};

/** one batch of commitments, still collecting first: at most `RECURRING_LIST_LIMIT` of them. */
export type RecurringBatch = {
	readonly plans: RecurringListRow[];
	/** the cursor past them, which `parseRecurringCursor` reads back: null where they end the list. */
	readonly next: string | null;
};

/**
 * a commitment's place in the order the list is read in: its status's rank, when it started in epoch
 * milliseconds, and its id.
 */
export type RecurringCursor = readonly [rank: number, startedAt: number, id: string];

const RECURRING_CURSOR = z.tuple([z.int().min(0), z.int(), z.string().min(1)]);

/** the cursor `text` holds, or null where `listRecurringPlans` handed out no such text. */
export function parseRecurringCursor(text: string): RecurringCursor | null {
	return parseCursor(text, RECURRING_CURSOR);
}

/**
 * the batch of standing commitments after `after`, or from the first, the ones that can still be
 * acted on first.
 *
 * two reads and no join, the shape `listDonations` uses and for the reasons stated there. the
 * second read is the donors, which is a read rather than a join for a reason about module
 * boundaries rather than cost.
 *
 * ordered by status, then `started_at` descending, then `id` descending. the tiebreak is not
 * decoration: `started_at` is Unix ms and two commitments opened in one `batch()` tie on it, so
 * without it the list reshuffles between loads. there is no index behind either key and none is
 * wanted — the schema states this read is a full list over "commitments in the low thousands at
 * most" ($lib/server/db/schema.ts, on `recurring_plan_contact_id_idx`).
 */
export async function listRecurringPlans(
	db: Db,
	filter: RecurringListFilter = {},
	after: RecurringCursor | null = null
): Promise<RecurringBatch> {
	const { statuses = [], intervals = [] } = filter;
	const rows = await db
		.select({ ...LIST_COLUMNS, startedAt: recurringPlan.startedAt })
		.from(recurringPlan)
		.where(
			and(
				statuses.length === 0 ? undefined : inArray(recurringPlan.status, [...statuses]),
				intervals.length === 0 ? undefined : inArray(recurringPlan.interval, [...intervals]),
				after === null ? undefined : pastCommitment(after)
			)
		)
		.orderBy(STATUS_ORDER, desc(recurringPlan.startedAt), desc(recurringPlan.id))
		.limit(RECURRING_LIST_LIMIT + 1);

	const { batch, next } = cutBatch(rows, RECURRING_LIST_LIMIT, (last) =>
		cursorText([STATUS_RANK[last.status], last.startedAt.getTime(), last.id])
	);
	if (batch.length === 0) return { plans: [], next };

	const donors = await readContactSummaries(
		db,
		batch.map((row) => row.contactId)
	);

	return {
		plans: batch.map(({ contactId, startedAt: _startedAt, ...row }) => {
			const donor = donors.get(contactId);
			return {
				...row,
				// a commitment whose donor row is missing is unreachable — `contact_id` is NOT NULL
				// and its foreign key is `NO ACTION`, so the parent cannot be deleted out from
				// under it. the fallback is here because the lookup is a `Map`, and a blank cell on
				// the screen whose whole job is finding a named person would be a worse answer to a
				// state that cannot happen than a word saying so.
				donorName: donor?.displayName ?? 'Unknown donor',
				donorEmail: donor?.primaryEmail ?? null
			};
		}),
		next
	};
}

/** the rows past `after`: later in its own status, or in a status ranked after it. */
function pastCommitment([rank, at, id]: RecurringCursor): SQL | undefined {
	return or(
		gt(STATUS_ORDER, rank),
		and(eq(STATUS_ORDER, rank), past(recurringPlan.startedAt, recurringPlan.id, { at, id }))
	);
}

/**
 * one commitment as its own screen reads it, and as the stop names it.
 *
 * a projection again rather than the row, and it is wider than the list's by three columns, each
 * of which the detail screen genuinely uses: `form_id` because the screen links to the form,
 * `provider_subscription_id` because it is what `cancelRecurringGift` names and what an operator
 * looks the commitment up by in the processor's own dashboard when a stop half-lands, and
 * `ended_at` because a stopped commitment says when.
 *
 * `contact_id` is here for the same reason it is on the list row and leaves for the same one: it
 * is how the donor is looked up, and the screen is handed a name rather than an id.
 *
 * the two processor ids are not both here. `provider_customer_id` names the donor's record on the
 * account and nothing on this screen or in the stop reaches it, so it stays out — a column reaches
 * a browser by being selected.
 *
 * `provider` is read by the stop and by the screen alike, and for one reason: the commitment lives
 * on whichever processor collected its first charge. `stopRecurringGift` in ./stop.ts picks the
 * adapter to cancel with off this column rather than off a name the route supplied, and every
 * sentence on the screen that names a processor — the subscription row's own term included — is
 * written off it too, so a deployment holding both processors' keys cannot be sent to the wrong
 * dashboard. it is the processor's own name and nothing about the donor or the account.
 */
type RecurringPlanRecordRow = Pick<
	RecurringPlan,
	| 'id'
	| 'contactId'
	| 'formId'
	| 'amountMinor'
	| 'currency'
	| 'interval'
	| 'status'
	| 'provider'
	| 'providerSubscriptionId'
	| 'startedAt'
	| 'nextChargeAt'
	| 'endedAt'
>;

const RECORD_COLUMNS = {
	id: recurringPlan.id,
	contactId: recurringPlan.contactId,
	formId: recurringPlan.formId,
	amountMinor: recurringPlan.amountMinor,
	currency: recurringPlan.currency,
	interval: recurringPlan.interval,
	status: recurringPlan.status,
	provider: recurringPlan.provider,
	providerSubscriptionId: recurringPlan.providerSubscriptionId,
	startedAt: recurringPlan.startedAt,
	nextChargeAt: recurringPlan.nextChargeAt,
	endedAt: recurringPlan.endedAt
} satisfies Record<keyof RecurringPlanRecordRow, SQLiteColumn>;

export type RecurringPlanRecord = RecurringPlanRecordRow;

/**
 * one commitment by id, or `null` when there is none.
 *
 * a stopped commitment comes back, deliberately, the same way `readForm` returns an archived form:
 * "this gift was stopped" and "there is no such gift" are different sentences on a screen, and a
 * lookup that hid the first would collapse them into a 404 an operator cannot act on — on the one
 * screen a staff member opens to check that what they were asked to stop is stopped.
 */
export async function readRecurringPlan(db: Db, id: string): Promise<RecurringPlanRecord | null> {
	const [row] = await db
		.select(RECORD_COLUMNS)
		.from(recurringPlan)
		.where(eq(recurringPlan.id, id))
		.limit(1);
	return row ?? null;
}

/**
 * records that a commitment has stopped: the status, the date and the expectation, in one
 * statement, with the event it owes a destination in front of it in the same `batch()`
 * (./changes.ts): `recurring_gift.ended` for a live commitment, `recurring_gift.updated` for a
 * lapsed one, which has ended already.
 *
 * the three have to be one statement. `recurring_plan_ended_at_check` refuses a row whose status
 * and `ended_at` disagree, and a `next_charge_at` left behind would be this deployment saying a
 * stopped commitment is due to charge. one `set` is what makes all three unrepresentable apart
 * rather than merely unlikely.
 *
 * `endedAt` is only written where there is none, which is what keeps a payment-failed commitment's
 * own date. that date means when collection really ended — the moment the rail gave up — and
 * overwriting it with the moment somebody pressed a button would lose the only record of it, which
 * is why the screen labels that row `Stopped collecting`. `coalesce` rather than a branch, because
 * a branch is a read-then-write and this is one statement by construction.
 *
 * the `where` is the whole idempotency of the act and it is not a convenience: `revives` in
 * ../donations/collect.ts requires `status = 'lapsed'`, so moving the row to `cancelled` is what
 * guarantees no delivery can bring it back — and refusing a row that is already `cancelled` is
 * what keeps a double press from overwriting the timestamp that records when it happened.
 *
 * `false` means nothing was written, and the caller decides what that is. it is **not** on its own
 * a failure: the inbound `customer.subscription.deleted` for a cancel this app just made can reach
 * the row first (`recordStanding` in ../donations/collect.ts), and a screen that reported a failure
 * there would be reporting one over a completed act. ./stop.ts is where that reading is made.
 *
 * the statements and the answer are ./changes.ts's: the update's own `returning()`, with no select
 * in front of it, because D1 has no transaction and a check-then-write would be two commits with a
 * race between them.
 */
export async function stopRecurringPlan(db: Db, id: string, endedAt: Date): Promise<boolean> {
	return applyPlanChange(db, id, ['active', 'lapsed'], {
		status: 'cancelled',
		endedAt: sql`coalesce(${recurringPlan.endedAt}, ${endedAt.getTime()})`,
		nextChargeAt: null
	});
}

/**
 * how many commitments this deployment is still collecting on.
 *
 * `status = 'active'` and nothing else: `cancelled` and `lapsed` are both commitments that are not
 * collecting now, so a figure holding either answers "who ever set one
 * up" rather than "what is coming". `ended_at` is deliberately not tested beside it —
 * `recurring_plan_ended_at_check` in ../db/schema.ts makes the status and the end one fact, so a
 * second condition would be the same condition written twice and able to disagree with the
 * constraint that enforces it.
 *
 * a `count()` over no rows is zero rather than null, so a deployment holding none reads as a
 * nought and a screen states one.
 */
export async function readActiveRecurringCount(db: Db): Promise<number> {
	const [row] = await db
		.select({ active: count() })
		.from(recurringPlan)
		.where(eq(recurringPlan.status, 'active'));

	return row?.active ?? 0;
}
