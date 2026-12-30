import type { DonationState } from '@better-giving/form/v1';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { donation, payment } from '../db/schema';

/**
 * where a crypto gift stands, for `GET /api/v1/forms/:id/donations/:donationId`, or `null` where
 * `donationId` names no gift on `formId` with a crypto attempt.
 *
 * read off the gift's inbound `payment` rows alone, never the processor:
 *
 *   received — any attempt `succeeded`. a repeat deposit is a succeeded row of its own, and money
 *              that moved is not taken back by a later attempt.
 *   expired  — none succeeded and one ended `failed` or `cancelled`. `settlementOf` in
 *              ../payments/nowpayments.ts writes those only where nothing arrived; anything that
 *              did arrive settles as `succeeded`.
 *   waiting  — otherwise: the quoted row still `pending`.
 */
export async function readCryptoGiftState(
	db: Db,
	formId: string,
	donationId: string
): Promise<DonationState | null> {
	const attempts = await db
		.select({ status: payment.status })
		.from(payment)
		.innerJoin(donation, eq(donation.id, payment.donationId))
		.where(
			and(
				eq(payment.donationId, donationId),
				eq(donation.formId, formId),
				eq(payment.direction, 'inbound'),
				eq(payment.method, 'crypto')
			)
		);

	if (attempts.length === 0) return null;
	if (attempts.some((a) => a.status === 'succeeded')) return 'received';
	if (attempts.some((a) => a.status === 'failed' || a.status === 'cancelled')) return 'expired';
	return 'waiting';
}

/**
 * whether the attempt PayPal knows as `providerTxnId` already stands `failed` on a gift of
 * `formId`'s, read off the payment row settle wrote.
 *
 * the row is the settled word where the processor's own order may carry nothing a reader can
 * see: a capture refused for the payer's funding is answered as an error that may leave no
 * capture behind it, so an order read can keep saying approved, or waiting on the payer, after
 * this app has already ended the attempt. `failed` alone counts: a `cancelled` row is a voided or expired
 * order, which the window read already answers for itself.
 */
export async function attemptFailed(
	db: Db,
	formId: string,
	providerTxnId: string
): Promise<boolean> {
	const attempts = await db
		.select({ status: payment.status })
		.from(payment)
		.innerJoin(donation, eq(donation.id, payment.donationId))
		.where(
			and(
				eq(payment.provider, 'paypal'),
				eq(payment.providerTxnId, providerTxnId),
				eq(donation.formId, formId),
				eq(payment.direction, 'inbound'),
				eq(payment.status, 'failed')
			)
		)
		.limit(1);
	return attempts.length > 0;
}
