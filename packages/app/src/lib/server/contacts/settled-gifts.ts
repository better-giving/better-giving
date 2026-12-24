import { and, eq, isNull, not, notExists, notInArray, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { dispute, donation, payment } from '../db/schema';
import { giftPartOf } from '../donations/gift-amount';

// which gifts count as a donor's, for the donor list (./queries.ts), the subscribers list
// (./subscribers.ts) and the donor's own page (./donor-page.ts) alike. it is `projectStatus`'s rule
// in ../donations/queries.ts: a succeeded inbound attempt collects, a succeeded refund takes back,
// and every other attempt counts for nothing. a gift standing is one that collected and was not
// refunded in full. what an open dispute withdrew is off its money and leaves it standing, since a
// win brings it back.
//
// `succeeded` and `refundStands` ask one row of `payment`. every other expression is an aggregate, for a
// statement over it grouped by the gift.

type Direction = 'inbound' | 'refund';

export const succeeded = (direction: Direction) =>
	and(eq(payment.direction, direction), eq(payment.status, 'succeeded'));

export const summed = (direction: Direction) =>
	sql<number>`coalesce(sum(case when ${succeeded(direction)} then ${payment.amountMinor} end), 0)`;

export const hasSettled = () => sql`${summed('inbound')} > 0`;

/**
 * `row` is a refund whose money is gone for good: a refund-direction row still `succeeded`, and no
 * dispute on it that is open or was won — one lost, or closed by the organisation's refund, stands.
 * every read of what a gift has lost for good takes it from here — the Zapier feed, the read API's
 * `amount_refunded_minor`, the refund notice.
 *
 * it parts from `projectStatus` during an open dispute: there the withdrawal is a succeeded refund
 * and the gift reads `disputed`; here it stands for nothing until the dispute is lost or refunded.
 */
export function refundStands(db: Db, row: typeof payment) {
	const unsettled = db
		.select({ one: sql`1` })
		.from(dispute)
		.where(
			and(
				eq(dispute.paymentId, row.id),
				or(isNull(dispute.outcome), notInArray(dispute.outcome, ['lost', 'refunded']))
			)
		);
	return and(eq(row.direction, 'refund'), eq(row.status, 'succeeded'), notExists(unsettled));
}

export const refundedInFull = (db: Db) =>
	sql<number>`coalesce(sum(case when ${refundStands(db, payment)} then ${payment.amountMinor} end), 0) >= ${summed('inbound')}`;

/** what is left of what a gift collected, after what was sent back or withdrawn. */
export const kept = () => sql<number>`(${summed('inbound')} - ${summed('refund')})`;

/**
 * one row per standing gift: whose it is, what is left of what was paid (`kept`) and the gift's part
 * of that (`given`), and when its money first moved.
 */
export function standingGifts(db: Db) {
	return db
		.select({
			contactId: donation.contactId,
			currency: donation.currency,
			kept: kept().as('kept'),
			given: giftPartOf(kept()).as('given'),
			firstAt:
				sql<number>`min(case when ${succeeded('inbound')} then ${payment.occurredAt} end)`.as(
					'first_at'
				)
		})
		.from(donation)
		.innerJoin(payment, eq(payment.donationId, donation.id))
		.groupBy(donation.id)
		.having(and(hasSettled(), not(refundedInFull(db))))
		.as('standing');
}
