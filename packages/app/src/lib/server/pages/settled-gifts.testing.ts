import { and, eq } from 'drizzle-orm';
import { parseContact } from '../contacts/contact-input';
import { postableId } from '../db/accounts';
import type { Db } from '../db/client';
import { type PledgeMethod, payment } from '../db/schema';
import type { SettleDeps, SettleResult } from '../donations/delivery';
import { savePledge } from '../donations/pledges';
import type { NoteOnPage } from '../donations/quote-input';
import { receivePledge } from '../donations/receive-pledge';
import { recordAuthorizedGift, recordDonation } from '../donations/record';
import { recordReversal } from '../donations/reverse';
import { settleDelivery, settleTransaction } from '../donations/settle';
import type { EmailProvider } from '../email/provider';
import {
	DONATION_METADATA_KEY,
	FEE_COVERED_METADATA_KEY,
	GIFT_MINOR_METADATA_KEY,
	INTERVAL_METADATA_KEY,
	type PaymentProvider,
	refusing,
	type Reversal,
	type Settlement
} from '../payments/provider';
import { soleProcessor } from '../payments/processors.testing';
import { run, stmt } from '$lib/server/db/database.testing';

// gifts through a form, put in the books by the path production writes them by — quoted by
// `recordDonation`, settled by `settleTransaction`, refunded by `recordReversal`, collected by
// `settleDelivery`, a pledge saved by `savePledge` and received by `receivePledge` — for a spec that
// reads what those writers post. every gift is in USD unless a
// one-off's `currency` says otherwise, and every one needs an `org_profile` row, which its receipt
// reads. not a spec itself: no project's `include` matches this name.

/** the time every fixture gift settles at, and so the change time its settlement is written with. */
export const SETTLED_AT = new Date('2026-09-10T12:00:00.000Z');

const quiet: EmailProvider = { send: async () => ({ ok: true }) };

/** the deps a delivery arrives with, on a deployment holding `provider` alone. */
function through(db: Db, provider: PaymentProvider): SettleDeps {
	return { db, provider, processors: soleProcessor(provider), email: quiet };
}

/** the same, over a port whose one read is `settlement`. */
function settling(db: Db, settlement: Settlement): SettleDeps {
	return through(db, {
		...refusing('stripe', 'unsupported', 'not part of the settlement path'),
		readSettlement: async () => ({ ok: true, value: settlement })
	});
}

/**
 * the sponsor as a settlement read: the same figure back, under the processor whose gifts the
 * sponsor takes and pays the organisation out for (`paidOutByDonee` in ../payments/provider.ts).
 */
function sponsorReads(txn: string, settlement: Settlement): PaymentProvider {
	return {
		...refusing('sponsor', 'unsupported', 'not part of the settlement path'),
		readSettlement: async () => ({ ok: true, value: { ...settlement, providerTxnId: txn } })
	};
}

/**
 * a gift the site's fiscal sponsor settled through `formId`, the way production settles one: quoted
 * and settled at `at`, or quoted as `noteGift` quotes and settled at `SETTLED_AT` where it is left out.
 */
export async function sponsorGift(
	db: Db,
	formId: string,
	amountMinor: number,
	email?: string,
	at?: Date
): Promise<{ txn: string; donationId: string; paymentId: string }> {
	const gift = await noteGift(db, formId, {
		amountMinor,
		...(email === undefined ? {} : { email }),
		...(at === undefined ? {} : { receivedAt: at }),
		processor: 'sponsor',
		settles: false
	});
	await settleGift(db, gift, {
		amountMinor,
		processor: 'sponsor',
		...(at === undefined ? {} : { occurredAt: at })
	});
	return { ...gift, paymentId: await inboundPaymentId(db, gift.donationId) };
}

/** the gift's own inbound payment row, which is the id the read API and the destinations name it by. */
export async function inboundPaymentId(db: Db, donationId: string): Promise<string> {
	const [row] = await db
		.select({ id: payment.id })
		.from(payment)
		.where(and(eq(payment.donationId, donationId), eq(payment.direction, 'inbound')));
	if (row === undefined) throw new Error('the fixture gift has no inbound row');
	return row.id;
}

let sequence = 0;

/**
 * a single gift quoted through `formId`, in USD unless `currency` says otherwise, left pending
 * unless `settles`; its transaction id.
 */
export async function gift(
	db: Db,
	formId: string,
	amountMinor: number,
	settles = true,
	currency = 'USD'
): Promise<string> {
	// one returning donor, the address every case of `gift` uses.
	return (await noteGift(db, formId, { amountMinor, settles, currency, email: 'ada@example.org' }))
		.txn;
}

/** what a gift through `noteGift` says beside its money, each defaulted as `gift` writes it. */
export type NoteGiftOver = {
	readonly amountMinor?: number;
	readonly settles?: boolean;
	readonly currency?: string;
	readonly note?: string;
	readonly noteOnPage?: NoteOnPage | undefined;
	/** an empty string is a name the donor left out. */
	readonly firstName?: string;
	readonly lastName?: string;
	/** a fixed address makes the gifts one donor; left out, each gift is its own donor. */
	readonly email?: string;
	readonly receivedAt?: Date;
	/** the processor that settles it; `'sponsor'` for a gift the site's fiscal sponsor takes. */
	readonly processor?: 'stripe' | 'sponsor';
};

/**
 * `gift`'s single gift, with the note, the consent, the donor's name and the time it was received
 * a case asks for; its transaction id and its donation id.
 */
export async function noteGift(
	db: Db,
	formId: string,
	{
		amountMinor = 10_000,
		settles = true,
		currency = 'USD',
		note,
		noteOnPage,
		firstName = 'Ada',
		lastName = 'Okafor',
		email,
		receivedAt = new Date('2026-09-10T11:00:00.000Z'),
		processor = 'stripe'
	}: NoteGiftOver = {}
): Promise<{ txn: string; donationId: string }> {
	sequence += 1;
	const txn = `pi_goal_${sequence}`;
	const donationId = crypto.randomUUID();
	const donor = parseContact({
		kind: 'individual',
		first_name: firstName,
		last_name: lastName,
		// one donor per gift unless a case fixes the address, so each keeps the name its case gave: a
		// returning address is matched to the contact it already has (`resolveDonor` in
		// ../donations/donor.ts).
		primary_email: email ?? `donor${sequence}@example.org`
	});
	if (!donor.ok) throw new Error('the fixture donor did not parse');
	const recorded = await recordDonation(db, {
		donationId,
		donor: donor.value,
		formId,
		origin: null,
		currency,
		processor,
		totalMinor: amountMinor,
		feeMinor: 0,
		lines: [
			{ label: 'Donation', revenueAccountId: postableId('donationsDeductible'), amountMinor }
		],
		method: 'card',
		providerTxnId: txn,
		occurredAt: receivedAt,
		consentedToContact: false,
		note,
		noteOnPage,
		tribute: null,
		programId: null
	});
	if (!recorded.ok) throw new Error(`the fixture gift was not recorded: ${recorded.detail}`);
	if (!settles) return { txn, donationId };
	await settleGift(db, { txn, donationId }, { amountMinor, currency, processor });
	return { txn, donationId };
}

/**
 * the outcome a delivery that does what it was sent to do answers a gift on each processor: a posted
 * gift is `posted`, and one the sponsor took is `updated`, since nothing of it is posted
 * (`recordedForDonee` in ../donations/reverse.ts, `settleForDonee` in ../donations/settle.ts).
 */
function firstOutcome(processor: 'stripe' | 'sponsor'): 'posted' | 'updated' {
	return processor === 'sponsor' ? 'updated' : 'posted';
}

/** `result` as the outcome the fixture means, or a throw naming what it did instead. */
function stood(what: string, result: SettleResult, meant: readonly string[]): string {
	if (!result.ok) throw new Error(`${what}: ${result.detail}`);
	if (!meant.includes(result.outcome)) {
		throw new Error(
			`${what}: answered ${result.outcome}, not ${meant.join(' or ')}: ${result.detail}`
		);
	}
	return result.outcome;
}

/** what a settle delivery of a quoted gift says about it, each defaulted as `noteGift` settles it. */
export type SettleGiftOver = {
	readonly amountMinor: number;
	readonly currency?: string;
	readonly processor?: 'stripe' | 'sponsor';
	/** the time the processor says the money moved, which is not the time the delivery lands. */
	readonly occurredAt?: Date;
	/** the same delivery sent again, which answers `already_posted` and changes nothing. */
	readonly again?: boolean;
	/** one of two deliveries in flight together: whichever lands second answers `already_posted`. */
	readonly raced?: boolean;
};

/**
 * the settlement of a gift `noteGift` quoted and left pending (`settles: false`), delivered as the
 * processor reads it back, at whatever the clock reads now. the outcome it answered.
 */
export async function settleGift(
	db: Db,
	{ txn, donationId }: { txn: string; donationId: string },
	{
		amountMinor,
		currency = 'USD',
		processor = 'stripe',
		occurredAt = SETTLED_AT,
		again = false,
		raced = false
	}: SettleGiftOver
): Promise<string> {
	const settlement: Settlement = {
		providerTxnId: txn,
		status: 'succeeded',
		method: 'card',
		amountMinor,
		currency,
		feeMinor: 150,
		metadata: { donation_id: donationId },
		occurredAt,
		arrival: null
	};
	const settled = await settleTransaction(
		processor === 'sponsor' ? through(db, sponsorReads(txn, settlement)) : settling(db, settlement),
		{ providerTxnId: txn, eventId: `evt_${txn}` }
	);
	return stood('the fixture gift did not settle', settled, [
		...(again ? [] : [firstOutcome(processor)]),
		...(again || raced ? ['already_posted'] : [])
	]);
}

/** how far above what `receivedPledge` marks received its IRA (QCD) pledge was for. */
const IRA_PLEDGED_ABOVE_RECEIVED = 50_000;

/**
 * a stock or IRA (QCD) pledge from the returning donor through `formId`, saved by `savePledge` and
 * left waiting: it is no gift until `receivePledge` marks it received. an IRA pledge is for
 * `pledgedMinor`; a stock pledge states 50 shares and no amount. its id, which is its gift's id once
 * received.
 */
export async function waitingPledge(
	db: Db,
	formId: string,
	method: PledgeMethod,
	pledgedMinor = 300_000
): Promise<string> {
	sequence += 1;
	const id = crypto.randomUUID();
	const donor = parseContact({
		kind: 'individual',
		first_name: 'Ada',
		last_name: 'Okafor',
		primary_email: 'ada@example.org'
	});
	if (!donor.ok) throw new Error('the fixture donor did not parse');
	const saved = await savePledge(
		db,
		{
			id,
			formId,
			origin: null,
			currency: 'USD',
			pledged:
				method === 'stock'
					? { method, ticker: 'AAPL', sharesMillionths: 50_000_000 }
					: { method, amountMinor: pledgedMinor, custodian: 'Fidelity Investments' },
			donor: donor.value,
			consentedToContact: false,
			note: undefined,
			noteOnPage: undefined,
			tribute: null,
			programId: null
		},
		() => `CFCP-GOAL-${sequence}`
	);
	if (!saved.ok) throw new Error(`the fixture pledge was not saved: ${saved.detail}`);
	return id;
}

/**
 * `waitingPledge`, marked received by `receivePledge` at `amountMinor` on the settled day. an IRA
 * pledge was for `IRA_PLEDGED_ABOVE_RECEIVED` more than that, so a read of the pledged amount where
 * the received one is owed shows. its gift's id, which is the pledge's.
 */
export async function receivedPledge(
	db: Db,
	formId: string,
	method: PledgeMethod,
	amountMinor: number
): Promise<string> {
	const id = await waitingPledge(db, formId, method, amountMinor + IRA_PLEDGED_ABOVE_RECEIVED);
	const received = await receivePledge(db, {
		pledgeId: id,
		amountMinor,
		dated: new Date('2026-09-10T00:00:00.000Z')
	});
	if (!received.ok) throw new Error(`the fixture pledge was not received: ${received.reason}`);
	return id;
}

/**
 * part or all of the charge on `txn` refunded, as the processor reads the refund back; the outcome
 * it answered. a refund of money an open dispute holds is read as that dispute's loss and, on the
 * sponsor, answers `updated`, as every sponsored reversal does. a `providerReversalId` names a
 * delivery a case sends twice, so the repeat's `already_posted` is accepted too.
 */
export async function refund(
	db: Db,
	txn: string,
	amountMinor: number,
	processor: 'stripe' | 'sponsor' = 'stripe',
	/** the reversal's own id, so a case can send the same refund twice; a new one by default. */
	providerReversalId?: string,
	/** the id was recorded already: the delivery must answer `already_posted`, and nothing else. */
	repeat = false
): Promise<string> {
	sequence += 1;
	const reversalId = providerReversalId ?? `re_goal_${sequence}`;
	const refunded = await recordReversal(
		through(db, refusing(processor, 'unsupported', 'not part of the refund path')),
		{
			kind: 'refund',
			reversedTxnId: txn,
			providerReversalId: reversalId,
			amountMinor,
			currency: 'USD',
			occurredAt: new Date('2026-09-20T12:00:00.000Z'),
			reversedMetadata: {},
			feeReturnedMinor: null
		},
		`evt_${reversalId}`
	);
	return stood(
		'the fixture refund was not recorded',
		refunded,
		repeat ? ['already_posted'] : [firstOutcome(processor)]
	);
}

/**
 * the refund `providerReversalId` that `refund` recorded on `txn`, reported as not having stood:
 * the money is the organisation's again. the outcome it answered.
 */
export async function failRefund(
	db: Db,
	txn: string,
	providerReversalId: string,
	processor: 'stripe' | 'sponsor' = 'stripe'
): Promise<string> {
	sequence += 1;
	const failed = await recordReversal(
		through(db, refusing(processor, 'unsupported', 'not part of the refund path')),
		{
			kind: 'refund_failed',
			reversedTxnId: txn,
			providerReversalId,
			occurredAt: new Date('2026-09-22T12:00:00.000Z'),
			reversedMetadata: {}
		},
		`evt_failed_${providerReversalId}_${sequence}`
	);
	return stood('the fixture refund was not put back', failed, [
		'posted',
		'updated',
		'already_posted'
	]);
}

/**
 * the charge on `txn` disputed and withdrawn while the processor decides: `amountMinor` of it, or the
 * whole charge where that is null. `closes` then closes it the way the processor decides —
 * `'won'` returns the money, `'lost'` leaves it gone — and left out, the dispute stays open. the
 * dispute's own id, which `closeDispute` closes it by; a `providerReversalId` sends the same opening
 * again, which answers `already_posted`.
 */
export async function dispute(
	db: Db,
	txn: string,
	amountMinor: number | null = null,
	closes?: 'won' | 'lost',
	processor: 'stripe' | 'sponsor' = 'stripe',
	providerReversalId?: string,
	/** the id was opened already: the delivery must answer `already_posted`, and nothing else. */
	repeat = false
): Promise<string> {
	sequence += 1;
	const reversalId = providerReversalId ?? `dp_goal_${sequence}`;
	const opened = await recordReversal(
		through(db, refusing(processor, 'unsupported', 'not part of the dispute path')),
		{
			reversedTxnId: txn,
			providerReversalId: reversalId,
			currency: 'USD',
			reversedMetadata: {},
			kind: 'dispute_opened',
			amountMinor,
			occurredAt: new Date('2026-09-20T12:00:00.000Z'),
			feeMinor: null,
			respondBy: null,
			reason: 'fraudulent',
			dashboardUrl: null
		},
		`evt_dp_goal_${sequence}`
	);
	stood(
		'the fixture dispute was not recorded',
		opened,
		repeat ? ['already_posted'] : [firstOutcome(processor)]
	);
	if (closes !== undefined) await closeDispute(db, txn, reversalId, closes, amountMinor, processor);
	return reversalId;
}

/**
 * the dispute `providerReversalId` that `dispute` opened on `txn`, closed the way the processor
 * decides: `'won'` returns the money, `'lost'` leaves `amountMinor` of it gone (the whole charge
 * where that is null). a close on the sponsor answers `updated`; a posted gift's close is left to
 * the books' own answer, since which of `posted` and `updated` it gives depends on the settle-up.
 */
export async function closeDispute(
	db: Db,
	txn: string,
	providerReversalId: string,
	closes: 'won' | 'lost',
	amountMinor: number | null = null,
	processor: 'stripe' | 'sponsor' = 'stripe'
): Promise<string> {
	sequence += 1;
	const facts = {
		reversedTxnId: txn,
		providerReversalId,
		currency: 'USD',
		reversedMetadata: {}
	};
	const closedAt = new Date('2026-09-25T12:00:00.000Z');
	const closed = await recordReversal(
		through(db, refusing(processor, 'unsupported', 'not part of the dispute path')),
		closes === 'won'
			? { ...facts, kind: 'dispute_won', occurredAt: closedAt, feeReturnedMinor: null }
			: {
					...facts,
					kind: 'dispute_lost',
					amountMinor,
					occurredAt: closedAt,
					feeMinor: null,
					reason: 'fraudulent',
					dashboardUrl: null
				},
		`evt_dp_close_goal_${sequence}`
	);
	if (!closed.ok) throw new Error(`the fixture dispute was not closed: ${closed.detail}`);
	if (processor === 'sponsor')
		return stood('the fixture dispute was not closed', closed, ['updated']);
	return closed.outcome;
}

/**
 * a monthly commitment of `amountMinor` authorized through `formId`, and its first `charges`
 * collections, each delivered and settled as the processor reports it.
 */
export async function repeatingGift(
	db: Db,
	formId: string,
	amountMinor: number,
	charges: number
): Promise<void> {
	const collect = await repeatingSeries(db, formId, amountMinor);
	for (let charge = 1; charge <= charges; charge += 1) {
		await collect(new Date(Date.UTC(2026, 7 + charge, 3, 12)));
	}
}

/**
 * a monthly commitment of `amountMinor` authorized through `formId`, and a collector that delivers
 * and settles its next charge as made at `at` — the first claims the authorized row, each later one
 * is a gift row of its own.
 */
export async function repeatingSeries(
	db: Db,
	formId: string,
	amountMinor: number
): Promise<(at: Date) => Promise<void>> {
	sequence += 1;
	const contactId = crypto.randomUUID();
	await run(
		stmt(
			`insert into contact (id, kind, display_name, primary_email, created_at, updated_at)
		 values (?, 'individual', 'Ada Okafor', 'ada@example.org', 0, 0)`,
			contactId
		)
	);
	const authorized = crypto.randomUUID();
	const written = await recordAuthorizedGift(db, {
		donationId: authorized,
		contactId,
		formId,
		origin: null,
		currency: 'USD',
		totalMinor: amountMinor,
		feeMinor: 0,
		lines: [
			{ label: 'Donation', revenueAccountId: postableId('donationsDeductible'), amountMinor }
		],
		note: undefined,
		tribute: null,
		programId: null,
		occurredAt: new Date('2026-08-01T09:00:00.000Z')
	});
	if (!written.ok) throw new Error(`the authorized gift was not written: ${written.detail}`);

	const subscription = `sub_goal_${sequence}`;
	let charge = 0;
	return async (at) => {
		charge += 1;
		const txn = `${subscription}_pi_${charge}`;
		const provider = {
			...refusing('stripe', 'unsupported', 'not part of the collection path'),
			verifyEvent: async () => ({
				ok: true as const,
				value: {
					id: `evt_${txn}`,
					kind: 'recurring' as const,
					type: 'invoice.paid',
					providerNoticeId: `in_${txn}`,
					occurredAt: at
				}
			}),
			readRecurringGift: async () => ({
				ok: true as const,
				value: {
					about: 'collection' as const,
					providerGiftId: subscription,
					providerCustomerId: `cus_${subscription}`,
					state: 'active' as const,
					interval: 'monthly' as const,
					providerTxnId: txn,
					endedAt: null,
					nextChargeAt: new Date(at.getTime() + 30 * 86_400_000),
					metadata: {
						[DONATION_METADATA_KEY]: authorized,
						[INTERVAL_METADATA_KEY]: 'monthly',
						[GIFT_MINOR_METADATA_KEY]: String(amountMinor),
						[FEE_COVERED_METADATA_KEY]: 'false'
					}
				}
			}),
			readSettlement: async () => ({
				ok: true as const,
				value: {
					providerTxnId: txn,
					status: 'succeeded' as const,
					method: 'card' as const,
					amountMinor,
					currency: 'USD',
					feeMinor: 103,
					metadata: {},
					occurredAt: at,
					arrival: null
				}
			})
		};
		const collected = await settleDelivery(through(db, provider), {
			body: `{"id":"evt_${txn}"}`,
			headers: { 'stripe-signature': 't=1,v1=abc' }
		});
		if (!collected.ok || collected.outcome !== 'posted') {
			throw new Error(`collection ${charge} did not post: ${collected.detail}`);
		}
	};
}
