import { count, eq, type SQL, sql } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import { applyPlanChange } from './changes';
import type { Db } from '../db/client';
import { donation, recurringPlan, type RecurringPlan } from '../db/schema';

// what a commitment's own screen, a donor's gift page and their receipt read, the write that stops
// one, and the dashboard's count.
//
// the same boundary ../donations/queries.ts and ../forms/queries.ts draw: the `recurringPlan` table
// object leaves this module in the named places below, so a screen takes rows and never a query builder,
// and every place the table is touched is in a file a reader can open.
//
// the crossings are ../contacts/queries.ts, which counts the donors who ever had a commitment;
// ../contacts/subscribers.ts, which lists them; and ../contacts/donor-page.ts, which reads one donor's
// plans in the same batch as their gifts. each is a question about donors rather than about
// commitments. a read that wants a commitment for its own sake belongs here.
//
// nothing here calls the payment provider. a read that asks a processor anything fails or hangs
// whenever that processor does, and nothing on the screen is a fact about the processor's
// account — what the commitment is, when it started and where it stands are all this deployment's
// own rows. the one call there is is the cancel in ./stop.ts, which is a write and never a read.

/**
 * one commitment as its own screen reads it, and as the stop names it.
 *
 * a projection rather than the row, so a column reaches a browser only by being selected. `form_id`
 * is here because the screen links to the form, `provider_subscription_id` because it is what
 * `cancelRecurringGift` names and what an operator looks the commitment up by in the processor's own
 * dashboard when a stop half-lands, and `ended_at` because a stopped commitment says when.
 *
 * `contact_id` is how the donor is looked up; the screen is handed a name rather than an id.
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
> & {
	/** the typed name on the series' opening gift, or null where none was recorded. */
	donorName: string | null;
};

// raw table-qualified identifiers: drizzle omits the table qualifier in single-table selects
// (`readRecurringPlan`), which would bind `id` to the subquery's `donation` row, and omits the
// `as` clause on an aliased table inside `sql`.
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
	endedAt: recurringPlan.endedAt,
	donorName: sql<
		string | null
	>`(select opening_gift.donor_name from donation as opening_gift where opening_gift.recurring_id = recurring_plan.id order by opening_gift.received_at, opening_gift.id limit 1)`
} satisfies Record<keyof RecurringPlanRecordRow, SQLiteColumn | SQL<string | null>>;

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

/** the commitment the gift `donationId` is a charge of, stopped or not; `null` on a one-time gift. */
export async function readRecurringPlanOfGift(
	db: Db,
	donationId: string
): Promise<RecurringPlanRecord | null> {
	const [row] = await db
		.select(RECORD_COLUMNS)
		.from(donation)
		.innerJoin(recurringPlan, eq(donation.recurringId, recurringPlan.id))
		.where(eq(donation.id, donationId))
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
