import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { FORM_CURRENCY } from '../../forms/amounts';
import { postableId } from '../db/accounts';
import type { Db } from '../db/client';
import {
	contact,
	donation,
	entryGroup,
	ledgerEntry,
	payment,
	type PaymentMethod,
	type PaymentProviderName,
	type RecurringInterval,
	recurringPlan
} from '../db/schema';
import { isDatedByDay } from '../donations/rails';
import { monthKey, monthStart, SERIES_MONTHS } from '../months';
import { hasSettled, refundedInFull, succeeded, summed } from './settled-gifts';

// what /admin/donors/[id] states about one donor, in one `batch()`: the contact, their recurring
// plans, their gifts and what the books hold as the processor's fee on each.
//
// it crosses into `donation`, `payment`, `recurring_plan` and the ledger for ./queries.ts's reason:
// every figure here is a question about a donor. which gifts count is ./settled-gifts.ts's rule.
//
// a month is a UTC calendar month, as ../months.ts has it, and `now` is the caller's.

/** one of a donor's recurring plans. */
export type DonorPlan = {
	readonly id: string;
	readonly amountMinor: number;
	readonly currency: string;
	readonly interval: RecurringInterval;
	readonly active: boolean;
	readonly startedAt: Date;
	/** null once it has ended, and until the processor has said. */
	readonly nextChargeAt: Date | null;
	readonly endedAt: Date | null;
};

/** a gift money arrived on. */
export type DonorGift = {
	readonly id: string;
	readonly receivedAt: Date;
	/** whether `receivedAt` is a day rather than an instant. */
	readonly datedByDay: boolean;
	readonly currency: string;
	/** what is left of it after a refund, or all of it where every cent went back. */
	readonly amountMinor: number;
	/** null where a processor took the gift and the books hold no fee for it. */
	readonly feeMinor: number | null;
	readonly refunded: boolean;
	readonly planId: string | null;
	/** which of its plan's payments it is, the oldest being 1. null for a one-time gift. */
	readonly paymentNumber: number | null;
};

/** one month of the year's plans, in minor units of the site's currency. */
export type PlanMonth = {
	readonly billedMinor: number;
	/** what the active plans still have to collect in it. */
	readonly pendingMinor: number;
	/** what the plans stopped in the current month would have collected in it. */
	readonly cancelledMinor: number;
};

const FEE_BEARING = ['payment', 'refund', 'fee', 'adjustment'] as const;

/** the donor `id` names, or null where no contact in the file carries it. */
export async function readDonorPage(db: Db, id: string, now: Date) {
	const [contacts, planRows, giftRows, feeRows] = await db.batch([
		db
			.select({
				id: contact.id,
				kind: contact.kind,
				displayName: contact.displayName,
				email: contact.primaryEmail,
				phone: contact.primaryPhone,
				consentedToContact: contact.consentedToContact
			})
			.from(contact)
			.where(and(eq(contact.id, id), isNull(contact.archivedAt))),
		db
			.select({
				id: recurringPlan.id,
				amountMinor: recurringPlan.amountMinor,
				currency: recurringPlan.currency,
				interval: recurringPlan.interval,
				status: recurringPlan.status,
				startedAt: recurringPlan.startedAt,
				nextChargeAt: recurringPlan.nextChargeAt,
				endedAt: recurringPlan.endedAt
			})
			.from(recurringPlan)
			.where(eq(recurringPlan.contactId, id))
			.orderBy(asc(recurringPlan.startedAt), asc(recurringPlan.id)),
		db
			.select({
				id: donation.id,
				receivedAt: donation.receivedAt,
				currency: donation.currency,
				planId: donation.recurringId,
				collected: summed('inbound').as('collected'),
				taken: summed('refund').as('taken'),
				refunded: refundedInFull(db).mapWith(Boolean).as('refunded'),
				method:
					sql<PaymentMethod | null>`max(case when ${succeeded('inbound')} then ${payment.method} end)`.as(
						'settled_method'
					),
				provider:
					sql<PaymentProviderName | null>`max(case when ${succeeded('inbound')} then ${payment.provider} end)`.as(
						'settled_provider'
					)
			})
			.from(donation)
			.innerJoin(payment, eq(payment.donationId, donation.id))
			.where(eq(donation.contactId, id))
			.groupBy(donation.id)
			.having(hasSettled())
			.orderBy(desc(donation.receivedAt), desc(donation.id)),
		db
			.select({
				donationId: payment.donationId,
				fee: sql<
					number | null
				>`sum(case when ${eq(ledgerEntry.accountId, postableId('processorFees'))} then ${ledgerEntry.amountMinor} end)`.as(
					'fee'
				)
			})
			.from(donation)
			.innerJoin(payment, eq(payment.donationId, donation.id))
			// outer joins hold sqlite to this order. with inner ones it may start from every fee in the books.
			.leftJoin(
				entryGroup,
				and(
					eq(entryGroup.sourceId, payment.id),
					inArray(entryGroup.sourceType, FEE_BEARING),
					eq(entryGroup.currency, donation.currency)
				)
			)
			.leftJoin(ledgerEntry, eq(ledgerEntry.entryGroupId, entryGroup.id))
			.where(eq(donation.contactId, id))
			.groupBy(payment.donationId)
	]);

	const [person] = contacts;
	if (person === undefined) return null;

	const fees = new Map(feeRows.map((row) => [row.donationId, row.fee]));
	const numbers = paymentNumbers(giftRows);
	const gifts = giftRows.map((row): DonorGift => {
		const byProcessor = row.provider !== null && row.provider !== 'manual';
		return {
			id: row.id,
			receivedAt: row.receivedAt,
			datedByDay: isDatedByDay(row.method),
			currency: row.currency,
			amountMinor: row.refunded ? row.collected : row.collected - row.taken,
			feeMinor: fees.get(row.id) ?? (byProcessor ? null : 0),
			refunded: row.refunded,
			planId: row.planId,
			paymentNumber: numbers.get(row.id) ?? null
		};
	});
	const plans = planRows.map(
		({ status, ...plan }): DonorPlan => ({ ...plan, active: status === 'active' })
	);

	return {
		contact: person,
		lifetime: lifetimeOf(plans, gifts),
		plans,
		year: planYear(plans, gifts, now),
		gifts
	};
}

/** each repeating gift's place in its plan, counted from the oldest. `newestFirst` is the read's order. */
function paymentNumbers(
	newestFirst: readonly { readonly id: string; readonly planId: string | null }[]
): Map<string, number> {
	const numbers = new Map<string, number>();
	const reached = new Map<string, number>();
	for (const { id, planId } of [...newestFirst].reverse()) {
		if (planId === null) continue;
		const number = (reached.get(planId) ?? 0) + 1;
		reached.set(planId, number);
		numbers.set(id, number);
	}
	return numbers;
}

/** the gifts still standing, what is left of them, and when this donor first gave or signed up. */
function lifetimeOf(plans: readonly DonorPlan[], gifts: readonly DonorGift[]) {
	const standing = gifts.filter((gift) => !gift.refunded);
	const starts = [
		...standing.map((gift) => gift.receivedAt.getTime()),
		...plans.map((plan) => plan.startedAt.getTime())
	];
	return {
		gifts: standing.length,
		totalMinor: standing
			.filter((gift) => gift.currency === FORM_CURRENCY)
			.reduce((sum, gift) => sum + gift.amountMinor, 0),
		since: starts.length === 0 ? null : new Date(Math.min(...starts))
	};
}

/**
 * the plans' year, January to December of the one `now` is in: what each month billed, and what it
 * has still to bring in. a month a plan was charged in is done for it, whatever was refunded since.
 */
function planYear(plans: readonly DonorPlan[], gifts: readonly DonorGift[], now: Date) {
	const current = now.getUTCMonth();
	const billed = new Map<string, number>();
	for (const gift of gifts) {
		if (gift.planId === null) continue;
		const key = `${gift.planId} ${monthKey(gift.receivedAt)}`;
		billed.set(key, (billed.get(key) ?? 0) + (gift.refunded ? 0 : gift.amountMinor));
	}

	const months = Array.from({ length: SERIES_MONTHS }, (_, index): PlanMonth => {
		const key = monthKey(monthStart(now, index - current));
		const month = { billedMinor: 0, pendingMinor: 0, cancelledMinor: 0 };
		for (const plan of plans) {
			if (plan.currency !== FORM_CURRENCY) continue;
			const paid = billed.get(`${plan.id} ${key}`);
			if (paid !== undefined) month.billedMinor += paid;
			else if (plan.active && index >= current && chargesIn(plan, key))
				month.pendingMinor += plan.amountMinor;
			else if (index === current && stoppedIn(plan, key)) month.cancelledMinor += plan.amountMinor;
		}
		return month;
	});

	return {
		months,
		pendingMonthMinor: months[current]?.pendingMinor ?? 0,
		pendingYearMinor: months.reduce((sum, month) => sum + month.pendingMinor, 0)
	};
}

/** whether an active plan has a charge to come in the month `key`: a yearly one has a single month. */
function chargesIn(plan: DonorPlan, key: string): boolean {
	if (plan.interval === 'monthly') return true;
	return plan.nextChargeAt !== null && monthKey(plan.nextChargeAt) === key;
}

/** whether a plan stopped in the month `key`, and so kept that month's charge from coming. */
function stoppedIn(plan: DonorPlan, key: string): boolean {
	if (plan.endedAt === null || monthKey(plan.endedAt) !== key) return false;
	// `nextChargeAt` is cleared when a plan ends, so a yearly one's month is the one it began in.
	return plan.interval === 'monthly' || plan.startedAt.getUTCMonth() === plan.endedAt.getUTCMonth();
}
