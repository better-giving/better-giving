import { and, eq, gte, isNotNull, isNull } from 'drizzle-orm';
import type { SubscriberSort } from '../../contacts/sorts';
import { FORM_CURRENCY } from '../../forms/amounts';
import type { Db } from '../db/client';
import { contact, donation, payment, type RecurringPlan, recurringPlan } from '../db/schema';
import { cursorText, cutBatch } from '../db/keyset-cursor';
import { giftPartOf } from '../donations/gift-amount';
import { monthStart, runMonths } from '../months';
import type { ListOrder } from './list-order';
import { planYear } from './plan-year';
import { CONTACT_LIST_LIMIT, type ContactCursor } from './queries';
import { hasSettled, kept } from './settled-gifts';

// what /admin/donors/subscribers states: the donors who ever signed up to give on a schedule, and what
// all their plans bring in a month.
//
// every plan is read and the figures are worked out here rather than in sql: what a plan has still to
// collect is ./plan-year.ts's rule, which the donor's own page reads too, and a deployment's plans
// number in the low thousands at most.

/** a donor who ever had a plan. every figure is in minor units of the site's currency. */
export type SubscriberRow = {
	readonly id: string;
	readonly displayName: string;
	readonly primaryEmail: string | null;
	/** whether any of their plans still stands. */
	readonly active: boolean;
	/** whether the processor gave up charging one of them, so somebody has to ask for a new card. */
	readonly failed: boolean;
	readonly billedMonth: number;
	readonly pendingMonth: number;
	readonly pendingYear: number;
};

type Plan = Awaited<ReturnType<typeof readPlans>>[number];

/**
 * the batch of subscribers after `after`, or from the first, with the figures over all of them.
 *
 * `id` breaks every tie, descending on every sort, as it does in the donor file (./queries.ts).
 */
export async function readSubscribers(
	db: Db,
	order: ListOrder<SubscriberSort>,
	now: Date,
	after: ContactCursor | null = null
) {
	const [plans, gifts] = await db.batch([readPlans(db), readGifts(db, now)]);

	const giftsByPlan = Map.groupBy(gifts, (gift) => gift.planId);
	const all = [...Map.groupBy(plans, (plan) => plan.contactId).values()].map((own) =>
		subscriber(
			own,
			own.flatMap((plan) => giftsByPlan.get(plan.id) ?? []),
			now
		)
	);

	const ahead = (a: ContactCursor, b: ContactCursor) => {
		const by = compared(a[0], b[0]);
		if (by !== 0) return order.dir === 'asc' ? by : -by;
		return a[1] === b[1] ? 0 : a[1] > b[1] ? -1 : 1;
	};
	const placeOf = (row: SubscriberRow): ContactCursor => [keyOf(row, order.sort), row.id];
	const rest = all
		.filter((row) => after === null || ahead(after, placeOf(row)) < 0)
		.sort((a, b) => ahead(placeOf(a), placeOf(b)));
	const { batch, next } = cutBatch(rest, CONTACT_LIST_LIMIT, (last) => cursorText(placeOf(last)));

	const summed = (figure: (row: SubscriberRow) => number) =>
		all.reduce((sum, row) => sum + figure(row), 0);
	return {
		subscribers: batch,
		/** the cursor past them, which `parseContactCursor` reads back: null where they end the list. */
		next,
		count: all.length,
		totals: {
			billedMonth: summed((row) => row.billedMonth),
			pendingMonth: summed((row) => row.pendingMonth),
			pendingYear: summed((row) => row.pendingYear)
		},
		mrr: monthlyRecurring(plans, now)
	};
}

/** `listContacts` leaves an archived contact out, and so does this. */
function readPlans(db: Db) {
	return db
		.select({
			id: recurringPlan.id,
			contactId: recurringPlan.contactId,
			displayName: contact.displayName,
			primaryEmail: contact.primaryEmail,
			amountMinor: recurringPlan.amountMinor,
			currency: recurringPlan.currency,
			interval: recurringPlan.interval,
			status: recurringPlan.status,
			startedAt: recurringPlan.startedAt,
			nextChargeAt: recurringPlan.nextChargeAt,
			endedAt: recurringPlan.endedAt
		})
		.from(recurringPlan)
		.innerJoin(contact, eq(contact.id, recurringPlan.contactId))
		.where(isNull(contact.archivedAt));
}

/**
 * what plans collected since this month began, which is all the list says of what they billed. a gift
 * refunded in full is here too, since its plan is done for the month.
 */
function readGifts(db: Db, now: Date) {
	return db
		.select({
			planId: donation.recurringId,
			receivedAt: donation.receivedAt,
			amountMinor: giftPartOf(kept()).as('given')
		})
		.from(donation)
		.innerJoin(payment, eq(payment.donationId, donation.id))
		.where(and(isNotNull(donation.recurringId), gte(donation.receivedAt, monthStart(now, 0))))
		.groupBy(donation.id)
		.having(hasSettled());
}

function subscriber(
	plans: readonly Plan[],
	gifts: Awaited<ReturnType<typeof readGifts>>,
	now: Date
): SubscriberRow {
	const own = plans.map((plan) => ({ ...plan, active: plan.status === 'active' }));
	const year = planYear(own, gifts, now);
	// a group holds the plan that made it.
	const { contactId, displayName, primaryEmail } = plans[0] as Plan;
	return {
		id: contactId,
		displayName,
		primaryEmail,
		active: own.some((plan) => plan.active),
		failed: own.some((plan) => plan.status === 'lapsed'),
		billedMonth: year.billedMonthMinor,
		pendingMonth: year.pendingMonthMinor,
		pendingYear: year.pendingYearMinor
	};
}

const NAMES = new Intl.Collator('en', { sensitivity: 'base' });

function compared(a: string | number, b: string | number): number {
	return typeof a === 'number' && typeof b === 'number'
		? a - b
		: NAMES.compare(String(a), String(b));
}

function keyOf(row: SubscriberRow, sort: SubscriberSort): string | number {
	return sort === 'name' ? row.displayName : row[sort];
}

/** what a plan comes to in a month, unrounded: a yearly one counts a twelfth. */
function monthlyMinor(plan: Pick<RecurringPlan, 'amountMinor' | 'interval'>): number {
	return plan.interval === 'yearly' ? plan.amountMinor / 12 : plan.amountMinor;
}

/**
 * what the plans standing at the end of each month of the run come to in a month, oldest first, and
 * what this month's new and ended ones moved it by. a plan that ended inside a month is not in that
 * month's figure, and one that began and ended in this month is both new and cancelled.
 */
function monthlyRecurring(every: readonly Plan[], now: Date) {
	const plans = every.filter((plan) => plan.currency === FORM_CURRENCY);
	const worth = (some: readonly Plan[]) =>
		Math.round(some.reduce((sum, plan) => sum + monthlyMinor(plan), 0));

	const began = monthStart(now, 0);
	const fresh = plans.filter((plan) => plan.startedAt >= began);
	const ended = plans.filter((plan) => plan.endedAt !== null && plan.endedAt >= began);
	return {
		points: runMonths(now).map((month) => {
			const over = monthStart(month, 1);
			return worth(
				plans.filter(
					(plan) => plan.startedAt < over && (plan.endedAt === null || plan.endedAt >= over)
				)
			);
		}),
		fresh: { count: fresh.length, minor: worth(fresh) },
		cancelled: { count: ended.length, minor: worth(ended) }
	};
}
