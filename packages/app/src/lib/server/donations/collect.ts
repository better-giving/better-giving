import type { PostalAddress } from '@better-giving/emails';
import { and, eq, isNull } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { uuidv7 } from 'uuidv7';
import { projectTribute } from '../../donations/tributes';
import type { RecurringPlanStatus } from '../../recurring/statuses';
import { settledGiftWrites } from '../books/writes';
import { readContactSummaries, type ContactSummary } from '../contacts/queries';
import type { Db } from '../db/client';
import type { PostableAccountId } from '../db/postable';
import { sqliteResultCode } from '../db/rejection';
import {
	donation,
	lineItem,
	payment,
	program,
	recurringPlan,
	RECURRING_INTERVALS,
	type Donation,
	type NewDonation,
	type NewLineItem,
	type NewPayment,
	type NewRecurringPlan,
	type PaymentMethod,
	type RecurringInterval,
	type RecurringPlan
} from '../db/schema';
import type { ReceiptContribution } from '../email/receipt';
import { readForm } from '../forms/queries';
import {
	DONATION_METADATA_KEY,
	FEE_COVERED_METADATA_KEY,
	GIFT_MINOR_METADATA_KEY,
	INTERVAL_METADATA_KEY,
	isRetryable,
	type FailedCollection,
	type ProcessorName,
	type RecurringEvent,
	type RecurringGiftNotice,
	type Settlement
} from '../payments/provider';
import { NO_RESEND, SEND_THIS_TO_WHOEVER_SET_IT_UP, TEST_THE_SMTP_SETTINGS } from '../email/alert';
import { alert, alertMoney, processorLabel, type SettleDeps, type SettleResult } from './delivery';
import { donorAddressColumns, donorAddressOf } from './donor-address';
import { chargeEntry, feeEntry, missingFeeCorrection, unpostable } from './entries';
import { sendReceipt, type ReceiptOutcome } from './receipt';
import { recordReversal } from './reverse';
import { sendSettledNotice, type Repeating } from './settled-notice';
import { sendTributeNotice } from './tribute-notice';
import { type PlanChange, planChangeStatements } from '../recurring/changes';
import {
	recurringChargeFailedWebhookStatements,
	recurringGiftStartedWebhookStatements
} from '../webhooks/events';
import { giftMatchInsert } from '../matching/match';
import { supporterPageCountingOf } from '../supporters/gifts';

// the books for a gift that repeats: what one collection under a standing commitment writes, and
// what the commitment's own standing writes when it stops.
//
// ---------------------------------------------------------------------------
// this is an INSERT where ./settle.ts is an UPDATE, except on the one charge that has a row waiting
// for it — and that exception is the whole shape of the module.
//
// a one-off gift is quoted before it is paid: ./record.ts mints the donation, its line and a
// `pending` payment when the donor presses the button, and ./settle.ts corrects that row and posts
// it. a repeating gift is quoted before it is paid too — `mintCommitment` in ./quote.ts records the
// gift and its line, and no payment, because nothing has been attempted from this side. so the
// charge that opens a commitment *claims* that gift: it names it in the commitment's metadata
// (`DONATION_METADATA_KEY`), and this path writes the plan, the settled payment and both entry
// groups against the row that is already there rather than opening a second one for money the donor
// is already recorded as giving.
//
// every charge after it has nothing waiting. the donor pressed a button once, months ago, and the
// rail collects with nobody at a browser — so a later collection writes its own gift, its line, its
// settled payment and both entry groups, and refreshes the commitment, in one `batch()`.
//
// a collection that cannot reach a gift of ours is not written at all. the money moved and an
// operator is told, because the alternative is a gift filed under a donor this path guessed at.
//
// ---------------------------------------------------------------------------
// how a charge finds the gift it belongs to, which is the only hard question here.
//
// a collection arrives naming an invoice. `readRecurringGift` resolves that to the commitment it
// was raised under (../payments/provider.ts), and the commitment is the anchor for everything else:
//
//   which gift the donor was recorded as making when they authorized it — `DONATION_METADATA_KEY`,
//   a pointer at a row of ours, and the only one the commitment carries. a collection's own charge
//   carries nothing: the processor mints it and copies nothing onto it, which is exactly why the
//   invoice — not the charge — is what this app subscribes to for a repeating gift.
//
//   which donor and which form — off that gift's own columns. they were on the commitment and left
//   it, because the field a commitment's metadata encodes into is small enough that two UUIDs on it
//   are what stops PayPal taking a repeating gift at all (`commitmentMetadata` in
//   ../payments/provider.ts). the row the pointer names holds both, and holds them as one truth
//   rather than as a copy that can disagree with it.
//
//   how often — `INTERVAL_METADATA_KEY`, with the rail's own schedule as the second answer where
//   the metadata cannot say. `attribution` below argues why that one fact is allowed a fallback and
//   the pointer is not.
//
//   and how much of the charge the donor chose to add — off the same metadata, through
//   `GIFT_MINOR_METADATA_KEY` and `FEE_COVERED_METADATA_KEY`. a commitment a donor covered the fee
//   on collects the grossed-up total every interval, so without those two the split is unreadable
//   at every charge and the fee is collected monthly and stated on no receipt. `coveredFeeOf`
//   below is what spends them.
//
//   and the donor's typed name, who the gift was dedicated to, and which cause it went to — off
//   that gift's own columns rather than off the commitment. nothing donor-typed reaches the
//   processor, and a cause is a pointer at a row of ours that the processor has no name for. the
//   charge that opens the series keeps what it was authorized with; every later one copies all
//   three from that opening charge (`openingGift` below), because a donor gives under that name,
//   dedicates the gift rather than January's instalment, and gives to the cause rather than to the
//   month. the person the donor asked us to tell stays on the opening charge alone, which is what
//   makes telling a family one act.
//
//   which commitment row — `recurring_plan_provider_subscription_idx` (../db/schema.ts), the
//   unique index on `(provider, provider_subscription_id)`. the subscription id is all a rebill
//   arrives with, so that index is both the lookup for charge two onward and the constraint that
//   refuses a second commitment for one subscription.
//
//   how much, on which rail, at what time, and what it cost — `readSettlement` against the
//   transaction the collection was attempted on. the money is read once, there, and no second copy
//   of those numbers is taken off the invoice.
//
// ---------------------------------------------------------------------------
// every way of writing this twice, and the constraint that refuses each.
//
// the settlement path's rule is that a redelivery is refused by the database rather than by a
// read-then-write check, because `batch()` cannot make a check-then-insert atomic (CLAUDE.md). the
// same rule holds here, and there are three doors instead of one:
//
//   the same collection delivered twice — `payment_provider_txn_idx`, on
//   `(provider, provider_txn_id)`. the second delivery's payment row names the same transaction
//   and is refused, and the whole batch rolls back with it, so the donation, the line and both
//   entry groups go with it. this is the load-bearing one on this path: the entry groups are keyed
//   to a `payment.id` this module has just minted, so they are unique by construction and
//   `entry_group_source_idx` cannot see the duplicate — the payment index is what does.
//
//   the first collection delivered twice — `recurring_plan_provider_subscription_idx` as well,
//   since the second delivery would open a second commitment for one subscription. either
//   constraint alone would refuse the batch; both fire.
//
//   the `payment_intent.succeeded` that accompanies every collection — refused in ./settle.ts,
//   whatever row its id matches, because the intent behind a collection names no gift in its
//   metadata. that is the guard which makes the order the two deliveries arrive in stop mattering;
//   read its header for what it costs to get wrong.
//
// a UNIQUE rejection therefore does not mean "stop" on its own, which is the one place this path
// is more than ./settle.ts. a commitment already opened is also what a *second* charge under a
// commitment this app has not yet recorded looks like, so a rejection is met by re-reading the
// commitment and writing the charge against it — the schema's own words for it are that the
// settlement "carries on to the donation it was really about". only a rejection from that second
// write means the books already hold this money.
//
// ---------------------------------------------------------------------------
// who is told, and what is still deliberately not written here.
//
// a collection that reached the books is receipted, by ./receipt.ts — the one sender ./settle.ts
// ends at too, so a repeating gift and a one-off one are receipted by the same code rather than by
// two copies of it. it is sent from `answerTo` below, the single arm both the first charge and
// every later one reach once their batch committed, and the stamp lands on that charge's own
// `donation.receipt_sent_at`: every collection is its own donation row (../db/schema.ts), so there
// is no per-commitment flag to keep honest against a redelivery. a send that fails leaves the
// column null, which is the backlog ../email/receipt.ts describes, and changes nothing
// about the collection — the money moved and the books have it.
//
// no thank-you: `donation.thankyou_sent_at` is written by nothing here. no email of any kind for a
// collection that failed either — the rail's own retry schedule is what tries again, and a
// deployment that mailed on every failed attempt would mail a donor whose card is merely expiring.
// a failed attempt the processor reports (`RecurringGiftNotice.failedAttempt`) goes to
// `recordFailedCollection`, which owes a destination listening a `recurring_gift.charge_failed` and
// writes no gift, payment or ledger row: it moved no money.
//
// nothing keeps a running total on the commitment. what a commitment has given is a `SUM` over its
// donations' ledger entries, at read time, like every other number in this app (CLAUDE.md).
// ---------------------------------------------------------------------------

/**
 * deals with one verified delivery about a repeating gift: resolve it to a commitment, read the
 * money where money moved, and write.
 *
 * an exception here is a 500, and the processor reads a 500 as "deliver this again" for three days,
 * so every port and every write answers with a result instead.
 */
export async function collectRecurringGift(
	deps: SettleDeps,
	event: RecurringEvent
): Promise<SettleResult> {
	const processor = processorLabel(deps);
	const read = await deps.provider.readRecurringGift(event);
	if (!read.ok) {
		if (isRetryable(read.reason)) return { ok: false, reason: 'incomplete', detail: read.detail };
		if (read.reason === 'not_found') {
			// an invoice raised by hand on the same processor account reaches this endpoint exactly as
			// a repeating gift's does, and only the second is a gift this app keeps books for. silent,
			// because nothing here is anybody's fault and no money of this deployment's is
			// unaccounted for — it is the one terminal reason that means "not ours".
			return {
				ok: true,
				outcome: 'ignored',
				detail: `event ${event.id} (${event.type}) is about no repeating gift here: ${read.detail}`
			};
		}
		// every other terminal reason is a fault rather than a stranger's invoice —
		// `internal_error` is what `sealed` in ../payments/provider.ts turns an adapter's own throw
		// into — and the delivery it lands on may be an `invoice.paid` for money already collected.
		// answered 200 with nothing said, that gift is lost with nobody told.
		await alert(deps, {
			headline: `A recurring gift update from ${processor} couldn’t be read`,
			body:
				`${processor} sent an update about a recurring gift that couldn’t be read, so nothing ` +
				'was recorded. If it was a successful payment, that money isn’t in your records. If it ' +
				'was a failed payment, your records are fine, but the destinations on your Webhooks page ' +
				'weren’t told about the failure.',
			facts: [
				{ label: `${processor} event ID`, value: event.id },
				{ label: `${processor} event type`, value: event.type },
				{ label: 'Reason', value: read.detail }
			],
			action:
				`Find this subscription in your ${processor} dashboard and check its latest payment. ` +
				'If money came in, record the gift yourself.'
		});
		return { ok: true, outcome: 'unactionable', detail: read.detail };
	}
	const notice = read.value;
	// the gift that opened the series, written when the donor authorized it. a later charge's own
	// gift is not written until it posts, so an alert about that charge names none.
	const authorized = (notice.metadata[DONATION_METADATA_KEY] ?? '').trim();
	const authorizedGift = authorized === '' ? {} : { giftId: authorized };
	if (notice.stateSaid !== undefined) {
		// the gift is recorded as lapsed below, so it is never kept collecting on a word nobody here knows.
		await alert(deps, {
			headline: `A recurring gift is in a state this app doesn’t know`,
			...authorizedGift,
			body:
				`${processor} reports a recurring gift as “${notice.stateSaid}”, which this app has no ` +
				'meaning for, so it is recorded as stopped. If the gift is still collecting, its record ' +
				'is wrong until you correct it.',
			facts: [
				{ label: `${processor} event ID`, value: event.id },
				{ label: `${processor} subscription ID`, value: notice.providerGiftId },
				{ label: 'State reported', value: notice.stateSaid }
			],
			action: `Check this gift in your ${processor} dashboard and correct its record if it is still collecting.`
		});
	}
	const plan = await findPlan(deps.db, deps.provider.processor, notice.providerGiftId);

	// a delivery about the commitment itself, which is about no collection at all.
	if (notice.about === 'commitment') return standingResult(deps.db, event, notice, plan);

	if (notice.failedAttempt) return failedResult(deps.db, event, notice, notice.failedAttempt, plan);

	if (notice.providerTxnId === null) {
		// a collection with no transaction behind it, which is an invoice settled outside the
		// processor and marked paid. it is not a delivery about nothing: `invoice.paid` is subscribed
		// to precisely because it covers the out-of-band case (../payments/stripe.ts), so this is
		// money the organisation has received.
		//
		// nothing is synthesised from the invoice for it. the amount, the rail, the time and the fee
		// all come from a transaction there is none of, and a gift posted from figures nobody read
		// is worse than a gift a person enters by hand — which is what the alert asks for.
		await alert(deps, {
			headline: `A recurring gift was marked paid outside ${processor}`,
			...(plan === null ? authorizedGift : {}),
			body:
				`A payment on a recurring gift was marked as paid in ${processor} without a ` +
				`${processor} payment behind it, so there’s no amount or fee to record. Nothing was ` +
				'recorded.',
			facts: [
				{ label: `${processor} event ID`, value: event.id },
				{ label: `${processor} subscription ID`, value: notice.providerGiftId }
			],
			action: `Find this payment in your ${processor} dashboard and record the gift yourself.`
		});
		return {
			ok: true,
			outcome: 'unmatched',
			detail: `a collection under ${notice.providerGiftId} was paid with no transaction to read it from; nothing was written.`
		};
	}

	// the money, read from the transaction rather than from the invoice that named it — the same
	// rule ./settle.ts follows, and for the same reason: deliveries carry no ordering guarantee.
	const money = await deps.provider.readSettlement(notice.providerTxnId);
	if (!money.ok) {
		if (isRetryable(money.reason)) return { ok: false, reason: 'incomplete', detail: money.detail };
		await alert(deps, {
			headline: 'A recurring gift payment couldn’t be read',
			...(plan === null ? authorizedGift : {}),
			body:
				`${processor} reported a payment on a recurring gift, but its details couldn’t be read, ` +
				'so it isn’t in your records. The money may have come in.',
			facts: [
				{ label: `${processor} event ID`, value: event.id },
				{ label: `${processor} subscription ID`, value: notice.providerGiftId },
				{ label: `${processor} payment ID`, value: notice.providerTxnId },
				{ label: 'Reason', value: money.detail }
			],
			action: `Find this payment in your ${processor} dashboard. If the money came in, record the gift yourself.`
		});
		return { ok: true, outcome: 'unactionable', detail: money.detail };
	}
	const settlement = money.value;

	if (settlement.status !== 'succeeded') {
		// nothing was collected, so there is nothing to record: unlike a one-off gift, no row was
		// opened at quote time for a failed attempt to correct. what the commitment's own standing
		// did over it is the one thing worth writing.
		const stood = await recordStanding(deps.db, event, notice, plan);
		if (stood !== null) return standingResult(deps.db, event, notice, plan, stood);
		return {
			ok: true,
			outcome: 'uncollected',
			detail: `a collection under ${notice.providerGiftId} is ${settlement.status}; nothing was written and the rail will try again.`
		};
	}

	// what the ledger will not take is decided here, at the door, rather than by a throw out of
	// `post()` further in. see `unpostable` in ./entries.ts, which ./settle.ts asks the same
	// question of — one settlement's own defects are one rule, and it is stated once.
	const refused = unpostable(settlement);
	if (refused !== null) {
		await alert(deps, {
			headline: 'A recurring gift payment came in but wasn’t recorded',
			...(plan === null ? authorizedGift : {}),
			body:
				`A payment on a recurring gift went through, but the figures ${processor} reported for ` +
				'it can’t be recorded. The money came in, but it isn’t in your records.',
			facts: [
				{ label: `${processor} event ID`, value: event.id },
				{ label: `${processor} subscription ID`, value: notice.providerGiftId },
				{ label: `${processor} payment ID`, value: settlement.providerTxnId },
				{ label: 'Why it wasn’t recorded', value: refused }
			],
			action: `Find this payment in your ${processor} dashboard and record the gift yourself.`
		});
		return {
			ok: true,
			outcome: 'unactionable',
			detail: `a collection under ${notice.providerGiftId} could not be posted: ${refused}`
		};
	}

	const recorded = await recordCharge(deps, event, notice, plan, settlement);
	return refundCarried(deps, event, settlement, recorded);
}

/**
 * the refund a collection's read reports beside it (`Settlement.alsoRefunded` in
 * ../payments/provider.ts), written through the one refund writer (`recordReversal` in ./reverse.ts)
 * once the collection is recorded here: the whole of what it collected, as ./settle.ts writes the
 * refund a one-off settlement carries. the writer is its idempotency, so a delivery that records
 * nothing new still writes a refund the books do not hold yet. a collection recorded in this delivery
 * was refunded before anyone was told of it, so its donor is owed no refund notice, and staff are told
 * of no new gift (`answerTo`).
 */
async function refundCarried(
	deps: SettleDeps,
	event: RecurringEvent,
	settlement: Settlement,
	recorded: SettleResult
): Promise<SettleResult> {
	const carried = settlement.alsoRefunded;
	if (carried === undefined || !recorded.ok) return recorded;
	if (recorded.outcome !== 'posted' && recorded.outcome !== 'already_posted') return recorded;
	const refunded = await recordReversal(
		deps,
		{
			kind: 'refund',
			reversedTxnId: settlement.providerTxnId,
			providerReversalId: carried.providerReversalId,
			amountMinor: null,
			currency: settlement.currency,
			feeReturnedMinor: null,
			occurredAt: carried.occurredAt,
			reversedMetadata: settlement.metadata
		},
		event.id,
		recorded.outcome === 'posted' ? 'withhold' : 'send'
	);
	if (!refunded.ok) return refunded;
	return {
		ok: true,
		outcome: recorded.outcome,
		detail: `${recorded.detail} ${refunded.detail}`
	};
}

/**
 * what a delivery that wrote nothing but the commitment's own standing answers with.
 *
 * shared by the two deliveries that reach it — the commitment's own event, and a collection that
 * did not collect — so that a gift ending is reported the same way whichever of them carried the
 * news.
 */
async function standingResult(
	db: Db,
	event: RecurringEvent,
	notice: RecurringGiftNotice,
	plan: RecurringPlan | null,
	already?: Standing
): Promise<SettleResult> {
	const change = already === undefined ? await recordStanding(db, event, notice, plan) : already;

	if (change === 'unwritten') {
		return {
			ok: false,
			reason: 'incomplete',
			detail: `repeating gift ${notice.providerGiftId} is ${notice.state}, and its record could not be written to say so.`
		};
	}
	if (change === 'stopped') {
		return {
			ok: true,
			outcome: 'stopped',
			detail: `repeating gift ${notice.providerGiftId} has stopped and its record says so.`
		};
	}
	if (change === 'revived') {
		return {
			ok: true,
			outcome: 'updated',
			detail: `repeating gift ${notice.providerGiftId} is collecting again and its record says so.`
		};
	}
	return {
		ok: true,
		outcome: 'ignored',
		detail: `repeating gift ${notice.providerGiftId} is ${notice.state}; nothing here changed.`
	};
}

/**
 * what a delivery reporting a failed attempt answers with.
 *
 * answered off the notice alone: the attempt moved no money, so there is no transaction to read —
 * an attempt refused for want of a payment method has none at all, and it is not a collection
 * settled outside the processor. the commitment's own standing is still written, because the last
 * miss is often the delivery that carries its lapse — even where the attempt's own rows were not,
 * which then asks for the delivery again: both writes are keyed, so the second pass writes only
 * what the first did not.
 */
async function failedResult(
	db: Db,
	event: RecurringEvent,
	notice: RecurringGiftNotice,
	failed: FailedCollection,
	plan: RecurringPlan | null
): Promise<SettleResult> {
	const owed = await recordFailedCollection(db, plan, failed);
	const stood = await recordStanding(db, event, notice, plan);
	if (owed !== null && owed !== 'written') {
		return {
			ok: false,
			reason: 'incomplete',
			detail: `attempt ${failed.attemptCount} at a collection under ${notice.providerGiftId} failed, and the recurring charge failed it owes could not be written (${owed}).`
		};
	}
	if (stood !== null) return standingResult(db, event, notice, plan, stood);
	const retry = failed.nextRetryAt
		? `the rail has its next try scheduled for ${failed.nextRetryAt.toISOString()}`
		: 'the rail has no next try scheduled';
	return {
		ok: true,
		outcome: 'uncollected',
		detail:
			owed === null
				? `attempt ${failed.attemptCount} under ${notice.providerGiftId} failed, and no repeating gift here has collected under it; nothing was written.`
				: `attempt ${failed.attemptCount} at a collection under ${notice.providerGiftId} failed and ${retry}; no gift was written, and recurring charge failed is owed to the destinations listening.`
	};
}

/**
 * how the rows a failed attempt owes were written, or null where this deployment holds no
 * commitment to report it against — the donor's own first charge failing on the page, before any
 * repeating gift exists, or a subscription this app did not make.
 *
 * under a commitment with a row, the attempt owes each destination listening a
 * `recurring_gift.charge_failed`, keyed on the attempt, so a redelivery owes nothing
 * (`recurringChargeFailedWebhookStatements` in ../webhooks/events.ts). that row is the only write:
 * no gift, payment or ledger row, because the attempt moved no money.
 */
async function recordFailedCollection(
	db: Db,
	plan: RecurringPlan | null,
	failed: FailedCollection
): Promise<WriteOutcome | null> {
	if (plan === null) return null;
	return attempt(db, [recurringChargeFailedWebhookStatements(db, plan.id, failed)]);
}

/**
 * the commitment a subscription id names, or null.
 *
 * looked up on `recurring_plan_provider_subscription_idx`, which is unique — so this is one row or
 * none rather than a query with an ordering in it. it is a lookup and never a gate: nothing below
 * depends on the answer still being true when the write runs, because every write it leads to is
 * refused by that same index or by `payment_provider_txn_idx` if it stopped being true.
 */
async function findPlan(
	db: Db,
	processor: ProcessorName,
	providerGiftId: string
): Promise<RecurringPlan | null> {
	const [row] = await db
		.select()
		.from(recurringPlan)
		.where(
			and(
				eq(recurringPlan.provider, processor),
				eq(recurringPlan.providerSubscriptionId, providerGiftId)
			)
		)
		.limit(1);
	return row ?? null;
}

/** how a commitment stopped, or null while it is still standing. */
type Ending = { readonly status: RecurringPlanStatus; readonly endedAt: Date };

/**
 * what the processor's word for a commitment means for the row that records it.
 *
 * only the two stopped states write anything. `active` is a commitment collecting, and `pending` is
 * one nothing has been collected under yet — which cannot be acted on at all (../payments/
 * provider.ts) and, on this path, describes a commitment whose row does not exist yet anyway.
 *
 * `ended_at` falls back to the delivery's own time, and that is the case
 * `RecurringGiftNotice.endedAt` names: a commitment the processor gave up on has stopped
 * collecting without ending, so it reports no date. the column is NOT NULL whenever the status is
 * not `active` (`recurring_plan_ended_at_check`), so the fallback is what keeps a lapsed
 * commitment recordable at all — and the delivery's time is when this deployment learned of it,
 * never a guess.
 */
function endingOf(notice: RecurringGiftNotice, event: RecurringEvent): Ending | null {
	if (notice.state === 'ended') {
		return { status: 'cancelled', endedAt: notice.endedAt ?? event.occurredAt };
	}
	if (notice.state === 'lapsed') {
		return { status: 'lapsed', endedAt: notice.endedAt ?? event.occurredAt };
	}
	return null;
}

/** what a delivery did to a commitment's own standing, where it did anything. */
type StandingChange = 'stopped' | 'revived';

/** what writing a commitment's standing came to: a change, none, or a batch that did not land. */
type Standing = StandingChange | null | 'unwritten';

/**
 * whether a commitment the rail reports as collecting has a record that says otherwise.
 *
 * `lapsed` and `cancelled` are not the same kind of stopped, and this is the one place the
 * difference is load-bearing. `lapsed` is the rail's own giving-up — Stripe's `unpaid`
 * (../payments/stripe.ts) — and it is reversible: the donor pays the invoice that was outstanding
 * and the commitment goes back to collecting. a row that could not follow it back would read
 * "stopped on <date>" while the gift charged every month, which is the worst shape a record can
 * take, because nothing about it looks wrong.
 *
 * `cancelled` never comes back, and that is a decision rather than a limitation of the rail.
 * cancelling is this app's own act through `cancelRecurringGift`, an operator is told it is
 * permanent, and a donor who wants to give again makes a new commitment — so a delivery claiming
 * otherwise is answered by leaving the row alone.
 */
function revives(notice: RecurringGiftNotice, plan: RecurringPlan): boolean {
	return notice.state === 'active' && plan.status === 'lapsed';
}

/**
 * brings a commitment's own record into line with what the rail says of it, and says what it did.
 *
 * both directions are a single conditional UPDATE, and the condition is what makes a redelivery a
 * no-op: an ending is written only over a row that is still `active`, so the first ending recorded
 * is the one that stands; a revival is written only over a row that is `lapsed`, so it cannot
 * resurrect a cancellation whatever a delivery claims. the row is chosen by the statement rather
 * than by a read taken beforehand, so there is no window between deciding and writing — the shape
 * CLAUDE.md's ban on read-then-write asks for. each carries the `recurring_gift.ended` or
 * `recurring_gift.updated` it owes a webhook destination, under the same condition, in the same
 * `batch()` (../recurring/changes.ts), so a redelivery owes nothing either.
 *
 * silent where this deployment holds no row for the commitment. a gift whose first collection never
 * succeeded has no row here by design, and a subscription created outside this app on the same
 * account has none either; neither is a fault and neither is worth an operator's attention.
 */
async function recordStanding(
	db: Db,
	event: RecurringEvent,
	notice: RecurringGiftNotice,
	plan: RecurringPlan | null
): Promise<Standing> {
	if (plan === null) return null;

	if (revives(notice, plan)) {
		return writeStanding(
			db,
			plan.id,
			['lapsed'],
			{ status: 'active', endedAt: null, nextChargeAt: notice.nextChargeAt },
			'revived'
		);
	}

	const ending = endingOf(notice, event);
	if (ending === null) return null;

	return writeStanding(db, plan.id, ['active'], { ...ending, nextChargeAt: null }, 'stopped');
}

/**
 * `change` written over the commitment through {@link attemptBatch}: `landed` where it changed the
 * row, null where it matched nothing, `unwritten` where the batch did not land. the last statement
 * is the update, returning the id it wrote (`planChangeStatements` in ../recurring/changes.ts).
 */
async function writeStanding(
	db: Db,
	planId: string,
	from: readonly RecurringPlanStatus[],
	change: PlanChange,
	landed: StandingChange
): Promise<Standing> {
	const wrote = await attemptBatch(db, planChangeStatements(db, planId, from, change));
	if (wrote.outcome !== 'written') return 'unwritten';
	const updated = wrote.results.at(-1);
	return Array.isArray(updated) && updated.length > 0 ? landed : null;
}

/**
 * one collection that succeeded, written against the commitment it belongs to — opening that
 * commitment where this is the charge that started it.
 *
 * the retry after a duplicate is the "carries on to the donation it was really about" case
 * `recurring_plan`'s header describes, and it is why a UNIQUE rejection is not the end of this
 * path: another delivery opening the commitment first is indistinguishable, at the constraint,
 * from this delivery arriving twice — so the commitment is re-read and the charge written against
 * it, where a second rejection is what actually means the books already hold this money.
 */
async function recordCharge(
	deps: SettleDeps,
	event: RecurringEvent,
	notice: RecurringGiftNotice,
	plan: RecurringPlan | null,
	settlement: Settlement
): Promise<SettleResult> {
	if (plan !== null) return writeAgainstPlan(deps, event, notice, plan, settlement);

	const opened = await openCommitment(deps, event, notice, settlement);
	if (opened !== 'duplicate') return opened;

	const existing = await findPlan(deps.db, deps.provider.processor, notice.providerGiftId);
	if (existing === null) {
		// the write was refused for a duplicate and no commitment is there to have caused it, which
		// is a state nothing in this path produces. worth another delivery rather than a shrug: the
		// same batch runs again, and the constraints that refuse a duplicate are what make repeating
		// it safe.
		return {
			ok: false,
			reason: 'incomplete',
			detail: `a collection under ${notice.providerGiftId} was refused as a duplicate and no commitment could be found for it.`
		};
	}
	return writeAgainstPlan(deps, event, notice, existing, settlement);
}

/**
 * what one `batch()` did, in this module's vocabulary rather than the driver's.
 *
 *   written    — the rows are committed.
 *   duplicate  — a UNIQUE index refused it, which on this path means two different things: see
 *                `recordCharge`.
 *   refused    — the database will not hold what this write says, and will not hold it on any
 *                redelivery either. a check is what reaches it: a value one of the tables refuses
 *                outright, a blank customer id on `recurring_plan` being the one a processor can
 *                actually produce. a foreign key is not, on the arm that opens a commitment — the
 *                donor and the form are read off a row that names both, so they are there by the
 *                time this runs.
 *   failed     — refused for a reason this module does not classify, or the call faulted. nothing
 *                was written and the cause is in the logs.
 */
type WriteOutcome = 'written' | 'duplicate' | 'refused' | 'failed';

/**
 * the first collection: the commitment, the gift it claims, that gift's line, its payment and both
 * entry groups, in one `batch()`.
 *
 * every commitment this app makes names the gift the donor authorized, so this arm claims a row or
 * it writes nothing at all — there is no arm that opens a gift of its own here. what the pointer
 * names is also where the donor and the form come from, which is why a gift that cannot be claimed
 * is money with nowhere to go rather than a missing label.
 *
 * the commitment is written here rather than when the donor set it up, which is `recurring_plan`'s
 * own rule: there is no status meaning "created at the rail, nothing charged yet", and a
 * subscription that never charges would otherwise leave a row claiming a commitment the donor never
 * completed. so the row and the charge that proves it land together or not at all. that is
 * unchanged by the gift being recorded at authorization: a `donation` with no successful payment
 * claims no income, because every figure in this app is a `SUM` over `ledger_entry` at read time.
 * the `recurring_gift.started` a webhook destination is owed rides the same batch, keyed on the
 * commitment, so a second delivery of this charge — refused as a duplicate — owes no second one; a
 * commitment opened already stopped owes its `recurring_gift.ended` there too.
 */
async function openCommitment(
	deps: SettleDeps,
	event: RecurringEvent,
	notice: RecurringGiftNotice,
	settlement: Settlement
): Promise<SettleResult | 'duplicate'> {
	const processor = processorLabel(deps);
	const named = attribution(notice, processor);
	if ('facts' in named) {
		await alert(deps, {
			headline: named.headline,
			...(named.giftId === undefined ? {} : { giftId: named.giftId }),
			body: named.body,
			facts: [
				{ label: `${processor} event ID`, value: event.id },
				{ label: `${processor} subscription ID`, value: notice.providerGiftId },
				{ label: `${processor} payment ID`, value: settlement.providerTxnId },
				{
					label: 'Amount',
					value: alertMoney(settlement.amountMinor, settlement.currency)
				},
				...named.facts
			],
			action: `Find this payment in your ${processor} dashboard and record the gift yourself.`
		});
		return {
			ok: true,
			outcome: 'unmatched',
			detail: `the commitment ${notice.providerGiftId} cannot be recorded: ${named.detail}`
		};
	}

	// the gift the donor was already recorded as making, and the one read this arm resolves
	// everything else through: the donor, the form and the cause are its columns, and the commitment
	// carries none of them. read before the batch is built rather than gated on — the plan insert
	// below is in the same commit and is what refuses a second delivery.
	const authorized = await findAuthorizedGift(deps.db, named.authorizedGiftId);
	if (authorized === null) {
		await alert(deps, {
			headline: 'A recurring gift payment came in for a gift that isn’t in your records',
			giftId: named.authorizedGiftId,
			body:
				`A payment on a recurring gift went through, but the gift its ${processor} subscription ` +
				'points to either isn’t in your records or already belongs to another recurring gift. ' +
				'With no donor, fund or program to record it against, the money isn’t in your records.',
			facts: [
				{ label: `${processor} event ID`, value: event.id },
				{ label: `${processor} subscription ID`, value: notice.providerGiftId },
				{ label: 'Gift ID the subscription names', value: named.authorizedGiftId },
				{ label: `${processor} payment ID`, value: settlement.providerTxnId },
				{
					label: 'Amount',
					value: alertMoney(settlement.amountMinor, settlement.currency)
				}
			],
			action: `Find this payment in your ${processor} dashboard and record the gift yourself.`
		});
		return {
			ok: true,
			outcome: 'unmatched',
			detail: `the commitment ${notice.providerGiftId} names gift ${named.authorizedGiftId}, which is not a gift here this collection can claim.`
		};
	}
	const gift = authorized.gift;

	// `readForm` and not a query of its own, because it is the read that does not hide an archived
	// row (../forms/queries.ts): a commitment outlives the form it was made on being retired, and a
	// gift collected against a retired form still has to reach the books. the whole record because
	// the fund is what the charge posts to and the name is what the organisation's own notice calls
	// it (./settled-notice.ts) — one read for both.
	//
	// `donation.form_id` is nullable — a staff-entered gift names no form (../db/schema.ts) — and a
	// gift with none has no fund for this money to post to, which is the same answer as a form that
	// is gone. `recurring_plan.form_id` is NOT NULL precisely so that every later charge has one.
	const formId = gift.formId;
	const giving = formId === null ? null : await readForm(deps.db, formId);
	if (formId === null || giving === null) {
		const stated = formId === null ? 'no form at all' : `form ${formId}`;
		await alert(deps, {
			headline: 'A recurring gift payment came in for a form that doesn’t exist',
			giftId: gift.id,
			body:
				'A payment on a recurring gift went through, but its gift points to a donation form ' +
				'that isn’t in your dashboard, so there’s no fund to record it against. The money isn’t ' +
				'in your records.',
			facts: [
				{ label: `${processor} event ID`, value: event.id },
				{ label: `${processor} subscription ID`, value: notice.providerGiftId },
				{ label: 'Gift ID', value: gift.id },
				{ label: 'Form ID', value: formId ?? 'none' },
				{ label: `${processor} payment ID`, value: settlement.providerTxnId }
			],
			action: `Find this payment in your ${processor} dashboard and record the gift yourself.`
		});
		return {
			ok: true,
			outcome: 'unmatched',
			detail: `the commitment ${notice.providerGiftId} is for gift ${gift.id}, which names ${stated}, so there is no fund to post this money to.`
		};
	}

	const ending = endingOf(notice, event);
	// minted into a name rather than read back off the row: `NewRecurringPlan['id']` is optional,
	// because the column carries a `$defaultFn`, so `planRow.id` is `string | undefined` even where
	// it was just written — and the donation in the same batch has to name it.
	const planId = uuidv7();
	const planRow: NewRecurringPlan = {
		id: planId,
		// off the gift rather than off the commitment, which carries neither: one read answers who
		// gave and which form they gave on, and the two cannot disagree with the row the charge is
		// about because they are that row.
		contactId: gift.contactId,
		formId,
		// what the first charge actually collected, rather than a figure carried on the commitment:
		// the money that moved is the money the donor agreed to, and it is already read once here.
		// an amount and an interval are fixed for a commitment's life (../db/schema.ts), so this
		// stays true of charge fifty.
		amountMinor: settlement.amountMinor,
		currency: settlement.currency,
		interval: named.interval,
		status: ending?.status ?? 'active',
		provider: deps.provider.processor,
		providerSubscriptionId: notice.providerGiftId,
		providerCustomerId: notice.providerCustomerId,
		// when the commitment began, which `recurring_plan` defines as when its first charge
		// settled — this charge.
		startedAt: settlement.occurredAt,
		nextChargeAt: ending === null ? notice.nextChargeAt : null,
		endedAt: ending?.endedAt ?? null
	};

	const writes = claimWrites(
		deps.db,
		deps.provider.processor,
		planId,
		gift,
		authorized.program,
		giving.revenueAccountId,
		notice,
		settlement
	);

	const wrote = await attempt(deps.db, [
		deps.db.insert(recurringPlan).values(planRow),
		...recurringGiftStartedWebhookStatements(deps.db, { id: planId, status: planRow.status }),
		...writes.statements
	]);
	if (wrote === 'duplicate') return 'duplicate';

	return answerTo(deps, wrote, {
		event,
		notice,
		settlement,
		charge: writes.charge,
		// the charge that mints the commitment, which is the one the organisation hears about.
		announce: { formName: giving.name, repeating: 'first' },
		donorId: gift.contactId,
		formId
	});
}

/**
 * a later collection: the gift, its line, its payment, both entry groups, and the commitment
 * refreshed — in one `batch()`.
 *
 * the fund is read off the form now rather than off anything the commitment froze, which is the
 * decision `recurring_plan` was shaped for: `form_id` is NOT NULL there so that
 * `form.revenue_account_id` is reachable for every later charge. moving a form to another fund
 * therefore moves the gifts collected after the move, and leaves the ones before it where they
 * were posted. a commitment that had to keep posting to a retired fund would be the alternative,
 * and nothing in this app could correct it.
 *
 * `readForm` for the reason `openCommitment` states, and it matters more here: a commitment
 * outlives the form it was made on being archived, and this is the path every later charge takes.
 *
 * the opening gift costs a second read, spent only where a collection succeeded and only on this
 * arm. it buys what the commitment deliberately does not carry: the donor's typed name and honoree
 * never reach the processor, the cause is a pointer at a row of ours, and the rail is what the donor
 * chose, so all of it stays in this database and every later charge copies it from the charge that
 * opened the series.
 */
async function writeAgainstPlan(
	deps: SettleDeps,
	event: RecurringEvent,
	notice: RecurringGiftNotice,
	plan: RecurringPlan,
	settlement: Settlement
): Promise<SettleResult> {
	const giving = await readForm(deps.db, plan.formId);
	if (giving === null) {
		const processor = processorLabel(deps);
		await alert(deps, {
			headline: 'A recurring gift payment came in for a form that no longer exists',
			body:
				'A payment on a recurring gift went through, but the donation form it was set up on no ' +
				'longer exists, so there’s no fund to record it against. The money isn’t in your records.',
			facts: [
				{ label: `${processor} event ID`, value: event.id },
				{ label: `${processor} subscription ID`, value: notice.providerGiftId },
				{ label: 'Form ID', value: plan.formId },
				{ label: `${processor} payment ID`, value: settlement.providerTxnId }
			],
			action: `Find this payment in your ${processor} dashboard and record the gift yourself.`
		});
		return {
			ok: true,
			outcome: 'unmatched',
			detail: `the commitment ${notice.providerGiftId} is recorded against form ${plan.formId}, which is not in this database.`
		};
	}

	const writes = chargeWrites(
		deps.db,
		deps.provider.processor,
		plan.id,
		plan.contactId,
		plan.formId,
		giving.revenueAccountId,
		// what the series was authorized with, off the charge that opened it — the only place the
		// typed donor name, dedication and cause are written, since none of them reaches the processor.
		await openingGift(deps.db, plan.id),
		notice,
		settlement
	);
	const wrote = await attempt(deps.db, [
		...writes.statements,
		// `refreshOf` decides from `plan` as it was read, and an operator's stop or a concurrent
		// delivery lapsing the plan can commit before this batch does, so it applies only over the
		// status it read: whichever change landed first matches nothing here and stands, and the gift
		// is recorded all the same, because the money moved. a refresh that changes nothing writes
		// nothing, so it owes a webhook destination no `recurring_gift.updated`.
		...planChangeStatements(deps.db, plan.id, [plan.status], refreshOf(plan, notice, event))
	]);

	if (wrote === 'duplicate') {
		return {
			ok: true,
			outcome: 'already_posted',
			detail: `the collection on ${settlement.providerTxnId} is already in the books; this delivery changed nothing.`
		};
	}
	return answerTo(deps, wrote, {
		event,
		notice,
		settlement,
		charge: writes.charge,
		// a charge under a commitment that already exists, whichever delivery opened it. the
		// organisation was told when it opened and is told nothing now.
		announce: { formName: giving.name, repeating: 'later' },
		donorId: plan.contactId,
		formId: plan.formId
	});
}

/**
 * what a write that was not a duplicate answers with, and — where it committed — who is told.
 *
 * the receipt is sent from here rather than from either caller, and that is what makes "one receipt
 * per collection" a property of this module instead of a rule two functions have to keep. both the
 * charge that opens a commitment and every charge after it end at this arm, and neither reaches it
 * twice: a first collection delivered again is refused as a `duplicate` before this and carries on
 * to `writeAgainstPlan`, whose own duplicate arm answers `already_posted` without returning here.
 *
 * the organisation's own notice is sent from here on every collection and reaches an inbox on one
 * of them. which one is ./settled-notice.ts's rule and is refused inside it, so what this arm owes
 * it is only `announce.repeating` — which charge in the series this is, a thing the callers know
 * and nothing reachable from here does.
 *
 * the refused arm is the one worth stating: a write these tables will not hold fails identically on
 * every redelivery, so it is answered 200 with an alert rather than held open for three days. that
 * is the same reasoning `unmatched` in ./settle.ts is written from — a delivery nothing can be done
 * about is worse than useless in the processor's retry queue, because it also puts the endpoint into
 * the failing state that endangers the deliveries that can be handled.
 */
async function answerTo(
	deps: SettleDeps,
	wrote: Exclude<WriteOutcome, 'duplicate'>,
	about: {
		readonly event: RecurringEvent;
		readonly notice: RecurringGiftNotice;
		readonly settlement: Settlement;
		readonly charge: WrittenCharge;
		/**
		 * what the organisation's own notice is told about this charge — the form by the name an
		 * operator gave it, and which collection in the series this is. one name because they travel
		 * together and go to one place; `notice` above is the processor's word for the commitment and
		 * is a different thing entirely.
		 */
		readonly announce: { readonly formName: string; readonly repeating: Repeating };
		readonly donorId: string;
		readonly formId: string;
	}
): Promise<SettleResult> {
	const processor = processorLabel(deps);
	if (wrote === 'written') {
		// every send is behind the commit, so everything they touch is touched after the money is in
		// the books. ./receipt.ts and ./settled-notice.ts report their own failures and raise none,
		// and this covers what is left: the alert and the donor read, each against a binding that can
		// fault like any other.
		// an exception escaping here is a 500 — everything `collectRecurringGift` may throw is in
		// front of the commit, and a 500 behind it is one the processor reads as "deliver this again"
		// for three days against a collection `payment_provider_txn_idx` refuses every time: the gift
		// banked and nobody told.
		//
		// the alert is inside the guard rather than in front of it, which is what makes a fault in it
		// reported as the receipt fault it causes: it runs first, so a throw there is also a receipt
		// that was never attempted, and `receiptFault` says exactly that.
		try {
			if (about.settlement.feeMinor === null) {
				// the same thing ./settle.ts says about a one-off gift, and it needs saying more here
				// rather than less: a commitment collects every month, so a fee this app cannot read
				// is `1020` overstated again on every collection, with no error anywhere and nothing
				// but a reconciliation to find it.
				await alert(deps, {
					headline: `A recurring gift was recorded without its ${processor} fee`,
					giftId: about.charge.donationId,
					body:
						'A recurring gift payment was recorded at its full amount, but ' +
						`${processor} didn’t report the fee it took in the gift’s currency. Until you add ` +
						'the fee, Undeposited Funds shows more than you’ll actually receive. Later payments ' +
						'on this gift may be missing their fee too.',
					facts: [
						{ label: `${processor} subscription ID`, value: about.notice.providerGiftId },
						{ label: `${processor} payment ID`, value: about.settlement.providerTxnId }
					],
					action: missingFeeCorrection(processor)
				});
			}

			const receipt = await receiptFor(deps, about.charge);

			// unconditional, including on the collections it says nothing about: which of them are
			// news is ./settled-notice.ts's rule to keep, not this arm's.
			// none where the same read reports the collection sent back (`refundCarried`).
			if (about.settlement.alsoRefunded === undefined) {
				await sendSettledNotice(deps, {
					donationId: about.charge.donationId,
					// this collection's own figures, which are the commitment's as well on the charge that
					// opens it — `recurring_plan.amount_minor` is written from exactly these.
					amountMinor: about.settlement.amountMinor,
					currency: about.settlement.currency,
					donorName: receipt.donorName,
					donorEmail: receipt.donor?.primaryEmail ?? null,
					donorAddress: about.charge.donorAddress,
					formName: about.announce.formName,
					repeating: about.announce.repeating,
					receipt: receipt.outcome,
					note: about.charge.note,
					tribute: about.charge.tribute
				});
			}
		} catch (error) {
			await receiptFault(deps, about.charge, error);
		}
		return {
			ok: true,
			outcome: 'posted',
			detail: `a collection under ${about.notice.providerGiftId} was recorded and posted.`
		};
	}

	if (wrote === 'refused') {
		await alert(deps, {
			headline: 'A recurring gift payment came in but couldn’t be saved',
			// the first charge claims the gift the donor authorized; a later one's was never written.
			...(about.announce.repeating === 'first' ? { giftId: about.charge.donationId } : {}),
			body:
				'A payment on a recurring gift went through, but saving it failed because something in ' +
				'it can’t be stored. The money isn’t in your records, and retrying won’t fix it.',
			facts: [
				{ label: `${processor} event ID`, value: about.event.id },
				{ label: `${processor} subscription ID`, value: about.notice.providerGiftId },
				{ label: 'Donor ID', value: about.donorId },
				{ label: 'Form ID', value: about.formId },
				{ label: `${processor} payment ID`, value: about.settlement.providerTxnId },
				{
					label: 'Amount',
					value: alertMoney(about.settlement.amountMinor, about.settlement.currency)
				}
			],
			action: `Find this payment in your ${processor} dashboard and record the gift yourself.`
		});
		return {
			ok: true,
			outcome: 'unmatched',
			detail: `a collection under ${about.notice.providerGiftId} is for donor ${about.donorId} and form ${about.formId}, and the database refused to record a gift against it.`
		};
	}

	return {
		ok: false,
		reason: 'incomplete',
		detail: `a collection under ${about.notice.providerGiftId} could not be written and nothing about it was stored.`
	};
}

/**
 * the donor's receipt for one collection, once the books have taken it — and who it was for.
 *
 * the contact is looked up here and nowhere earlier: this path plumbs a `contact_id` (and the
 * gift's `donor_name`) through every write, and the contact's email and fallback name (used when
 * `charge.donorName` is null) are only needed once there is a gift to write about — a delivery
 * that posted nothing spends no read on it. `readContactSummaries` rather than a query of its own,
 * because every read of `contact` lives in ../contacts/queries.ts (its header says why).
 *
 * what it read and what came of it are handed back together, for the message that follows: the
 * organisation's notice names the same donor and says whether they were written to, and taking the
 * read out of here to share it would let a caller hand this function a donor belonging to some
 * other charge.
 *
 * a donor this deployment has no address for is answered by ./receipt.ts sending nothing, which
 * leaves `donation.receipt_sent_at` null — the same backlog an unrenderable receipt leaves. nothing
 * here is allowed to change what the delivery answered: the money moved, the books hold it, and a
 * failure to say so is reported rather than raised (./settle.ts's header states the rule for both
 * halves).
 */
async function receiptFor(
	deps: SettleDeps,
	charge: WrittenCharge
): Promise<{
	donor: ContactSummary | undefined;
	donorName: string | null;
	outcome: ReceiptOutcome;
}> {
	const donor = (await readContactSummaries(deps.db, [charge.contactId])).get(charge.contactId);
	const donorName = charge.donorName ?? donor?.displayName ?? null;

	const outcome = await sendReceipt(deps, {
		donationId: charge.donationId,
		donorName,
		donorEmail: donor?.primaryEmail ?? null,
		donorAddress: charge.donorAddress,
		contribution: charge.contribution,
		// the row just written, said back rather than the commitment read a second time — the same
		// rule `contribution` is under, so the document a donor files cannot disagree with the gift
		// it is about.
		tribute: charge.tribute,
		program: charge.program,
		// a form that gives something back takes one-time gifts alone (./quote.ts).
		benefit: null,
		// no coin arrives on a collection under a commitment.
		crypto: null
	});

	// the person the donor asked us to tell, after the donor's own receipt. every collection but the
	// one that opened the series names nobody, and ./tribute-notice.ts answers that without a query.
	await sendTributeNotice(deps, {
		donationId: charge.donationId,
		donorName,
		tributeKind: charge.tribute?.kind ?? null,
		tributeHonoree: charge.tribute?.honoree ?? null,
		notifyName: charge.notifyName,
		notifyEmail: charge.notifyEmail,
		notifyMessage: charge.notifyMessage
	});

	return { donor, donorName, outcome };
}

/**
 * a receipt step that faulted rather than answering, reported and gone no further.
 *
 * the gift is collected and posted by the time this can run, so there is nothing to undo and
 * nothing to hold the delivery open for: what is left is telling somebody, and `receipt_sent_at`
 * staying null is what keeps the gift on the unreceipted list until they act.
 *
 * the alert is guarded in turn because it goes out over the same transport that may be what
 * faulted. it logs its headline, the gift and what threw before it reaches that transport
 * (../email/alert.ts), so they are in the logs either way.
 */
async function receiptFault(
	deps: SettleDeps,
	charge: WrittenCharge,
	error: unknown
): Promise<void> {
	try {
		await alert(deps, {
			headline: 'A donor’s receipt wasn’t sent',
			giftId: charge.donationId,
			thrown: error,
			body:
				'A recurring gift payment was recorded, but sending its receipt failed with an ' +
				'unexpected error, so the donor hasn’t received one. The gift itself is safe. Nothing ' +
				'will resend this receipt automatically.',
			facts: [
				{ label: 'Gift ID', value: charge.donationId },
				{ label: 'Donor ID', value: charge.contactId },
				{ label: 'Reason', value: error instanceof Error ? error.message : String(error) }
			],
			action: `${TEST_THE_SMTP_SETTINGS}${SEND_THIS_TO_WHOEVER_SET_IT_UP}${NO_RESEND}`
		});
	} catch {
		// nothing to report it to, and nothing on this path may throw.
	}
}

/**
 * what a collection tells the commitment's own row.
 *
 * `next_charge_at` is refreshed from what the rail expects, and cleared on a commitment that has
 * stopped — null is "none expected", which the column's own note defines. an ending is written
 * once: a row that is already stopped keeps the status and the date it stopped with, for the reason
 * `recordStanding` states.
 *
 * a collection is also the strongest possible statement that a lapsed commitment is collecting
 * again — money just moved under it — so it revives the row on the same terms `revives` sets out,
 * in the same batch as the gift it collected. a cancelled row is left alone, and its
 * `next_charge_at` cleared: whatever the rail collected, this deployment was told the gift was
 * over, and that is a reconciliation for a person rather than a status this path may overwrite.
 */
function refreshOf(plan: RecurringPlan, notice: RecurringGiftNotice, event: RecurringEvent) {
	if (revives(notice, plan)) {
		return { status: 'active' as const, endedAt: null, nextChargeAt: notice.nextChargeAt };
	}
	if (plan.status !== 'active') return { nextChargeAt: null };
	const ending = endingOf(notice, event);
	return ending === null
		? { nextChargeAt: notice.nextChargeAt }
		: { ...ending, nextChargeAt: null };
}

/**
 * the gift one collection wrote, as the donor has to be told it.
 *
 * minted alongside the statements rather than read back afterwards: the donation id is this
 * module's own (`uuidv7` below), so a caller that looked the gift up again would be looking it up
 * by the transaction it has just written. every figure here is this charge's own, which is what
 * makes charge fifty's receipt say what charge fifty collected rather than what the commitment
 * says or what the first charge did.
 *
 * the donor is a `contact_id` and the gift's `donor_name` (null when none was captured): who to
 * email, and the `contact.display_name` fallback when `donorName` is null, come from a read of
 * ../contacts/queries.ts taken once the books have taken the money.
 */
type WrittenCharge = {
	readonly donationId: string;
	readonly contactId: string;
	readonly donorName: string | null;
	readonly donorAddress: PostalAddress | null;
	/** what the row just written says the gift was dedicated to, or null where it says nothing. */
	readonly tribute: Dedication | null;
	/**
	 * the person the donor asked us to tell, off the row just written — all three null on every
	 * charge but the one that opened the series, because that is what `chargeWrites` writes.
	 *
	 * they are on this type rather than read back because ./tribute-notice.ts's null-guard is what
	 * makes "one family told once" hold, and a read would be a second answer to a question the write
	 * has already settled.
	 */
	readonly notifyName: string | null;
	readonly notifyEmail: string | null;
	readonly notifyMessage: string | null;
	/** `donation.note`, and null on a collection: nobody was at a browser to write one. */
	readonly note: string | null;
	/**
	 * what the cause this charge is credited to is called, or null where it went to none.
	 *
	 * the name and not the id: this is what the receipt states, and the pointer is already on the
	 * row. it is said back from the same read the row was written from rather than looked up again,
	 * the same rule `contribution` below is under.
	 */
	readonly program: string | null;
	readonly contribution: ReceiptContribution;
};

/** one collection's rows, and the gift they record, minted together. */
type ChargeWrites = {
	readonly statements: BatchItem<'sqlite'>[];
	readonly charge: WrittenCharge;
};

/**
 * the fee the donor agreed to add, out of what this collection actually took.
 *
 * the commitment is what says there is one: `FEE_COVERED_METADATA_KEY` and
 * `GIFT_MINOR_METADATA_KEY` ride it from `mintCommitment` in ./quote.ts, and the difference between
 * what settled and the gift they name is the figure `donation.fee_minor` holds. it is derived from
 * the money that moved rather than from anything carried on the commitment's own row, so a
 * collection worth something else records its own split.
 *
 * never `settlement.feeMinor`, which is what the processor withheld: that one is posted by
 * `feeEntry` (./entries.ts) and printed on no receipt.
 *
 * zero where the commitment does not say, and that is not the "absence means unknown" rule in
 * ../payments/provider.ts being broken. that rule is about charges minted before those keys shipped;
 * a commitment carries what ./quote.ts wrote when it was created, and every commitment any fork of
 * this app can create carries both. so a shape that arrives without them is not a gift from before
 * the keys — it is a commitment made outside this app, whose donor agreed to no fee here. the money
 * is recorded either way: a split is a label on a charge that has already been collected.
 */
function coveredFeeOf(notice: RecurringGiftNotice, settlement: Settlement): number {
	if ((notice.metadata[FEE_COVERED_METADATA_KEY] ?? '').trim() !== 'true') return 0;
	const gift = Number((notice.metadata[GIFT_MINOR_METADATA_KEY] ?? '').trim());
	if (!Number.isSafeInteger(gift) || gift <= 0) return 0;
	const fee = settlement.amountMinor - gift;
	return Number.isSafeInteger(fee) && fee > 0 ? fee : 0;
}

/** a dedication once it is known to be one, which is what a row and a receipt both take. */
type Dedication = NonNullable<ReturnType<typeof projectTribute>>;

/**
 * what the charge that opened a series was authorized with, and what every later one copies.
 *
 * the cause carries its name as well as its id because the two are spent in different places from
 * one read: the id goes on the row and the name goes on the receipt (`ReceiptTarget.program` in
 * ./receipt.ts). a row with a pointer to a cause and a receipt that does not name it are the same
 * gift described two ways.
 */
type OpeningGift = {
	readonly donorName: string | null;
	readonly dedication: Dedication | null;
	readonly program: { readonly id: string; readonly name: string } | null;
	readonly donorAddress: PostalAddress | null;
	readonly chosenMethod: PaymentMethod | null;
};

/**
 * what a collection writes when it has no gift waiting for it: the gift and the money.
 *
 * every charge in a series but the one that opened it takes this path — the opening charge has a row
 * waiting and `claimWrites` below is what corrects it. `opening` is what the series was authorized
 * with — the donor's typed name, the dedication, the cause and the rail they chose, which the
 * opening charge kept and every later one reads (`openingGift` below) — and each is null where the
 * series carries none.
 */
function chargeWrites(
	db: Db,
	processor: ProcessorName,
	planId: string,
	contactId: string,
	formId: string,
	fund: PostableAccountId,
	opening: OpeningGift,
	notice: RecurringGiftNotice,
	settlement: Settlement
): ChargeWrites {
	const donationId = uuidv7();
	const paymentId = uuidv7();
	const coveredFeeMinor = coveredFeeOf(notice, settlement);
	const dedication = opening.dedication;

	const giftRow: NewDonation = {
		id: donationId,
		contactId,
		donorName: opening.donorName,
		totalMinor: settlement.amountMinor,
		currency: settlement.currency,
		// the fee the donor was quoted and chose to add on top, included in the total above
		// (packages/emails/src/templates/receipt.tsx) — never what the processor took. read off the
		// commitment for every charge in the series, because a collection arrives with metadata of
		// its own on none of them.
		feeMinor: coveredFeeMinor,
		// the business date of a collection is the day the money moved. the one-off path keeps the
		// day the donor gave, which is earlier than its settlement; here there is no earlier moment
		// — nobody was at a browser.
		receivedAt: settlement.occurredAt,
		formId,
		// no origin. it is the validated `Origin` of the request that made the gift, and a
		// collection is made by the rail with no request and no page behind it.
		origin: null,
		recurringId: planId,
		// the dedication the donor made when they set the commitment up, on this charge as on every
		// other in the series. the two notify columns are left null: the person to tell is named on
		// the charge that opened the series and on no other, which is what stops a family being
		// emailed every month for a year.
		tributeKind: dedication?.kind ?? null,
		tributeHonoree: dedication?.honoree ?? null,
		...donorAddressColumns(opening.donorAddress),
		// the cause the donor gave to when they set the commitment up, on this charge as on every
		// other in the series: a report of what one cause raised is wrong without it, and a form
		// re-pinned next quarter must not rewrite what this series was given to.
		programId: opening.program?.id ?? null
	};

	const lineRow: NewLineItem = {
		id: uuidv7(),
		donationId,
		// what a donor is told this part of the gift is, which reads the same on a repeating gift as
		// on a one-off one. never a schema word (CLAUDE.md).
		label: 'Donation',
		revenueAccountId: fund,
		unitPriceMinor: settlement.amountMinor,
		lineTotalMinor: settlement.amountMinor
	};

	const paymentRow: NewPayment = {
		id: paymentId,
		donationId,
		amountMinor: settlement.amountMinor,
		currency: settlement.currency,
		direction: 'inbound',
		// the rail the processor says settled it. `payment.method` is NOT NULL, so where the processor
		// names none, which is every PayPal subscription charge, it is the one the donor chose for the
		// series, and `card` where the series stored no choice.
		method: settlement.method ?? opening.chosenMethod ?? 'card',
		// written settled rather than corrected into it: this row is minted by the settlement that
		// produced it, so `pending` never describes it.
		status: 'succeeded',
		provider: processor,
		providerTxnId: settlement.providerTxnId,
		occurredAt: settlement.occurredAt
	};

	// one fund, taking the whole of what was collected: a commitment records one amount with no
	// split in it, and the line written just above says the same thing. `chargeEntry` takes a list
	// because a one-off gift can be itemized across funds (./settle.ts); a collection cannot.
	const gift = {
		paymentId,
		donationId,
		revenue: [{ accountId: fund, amountMinor: settlement.amountMinor }] as const
	};

	return {
		// foreign-key order: the gift, its line, its payment and its employer match row, then the
		// entries keyed to that payment, then the queue row keyed to one of those entries, then the rows each listening
		// Zap and destination is owed, about the payment. one statement per row and never a
		// multi-row INSERT — D1 caps a query at 100 bound parameters
		// (https://developers.cloudflare.com/d1/platform/limits/).
		statements: [
			db
				.insert(donation)
				// the fundraiser the series was begun on, off the form every charge in it is made through,
				// while that page was neither ended nor hidden when this charge was made (../supporters/gifts.ts).
				.values({
					...giftRow,
					supporterPageId: supporterPageCountingOf(formId, settlement.occurredAt)
				}),
			db.insert(lineItem).values(lineRow),
			db.insert(payment).values(paymentRow),
			giftMatchInsert(db, donationId),
			...settledGiftWrites(db, {
				charge: chargeEntry(gift, settlement),
				fee: feeEntry(gift, settlement),
				contactId
			})
		],
		charge: {
			donationId,
			contactId,
			donorName: opening.donorName,
			donorAddress: opening.donorAddress,
			tribute: dedication,
			// the notify columns the gift row above leaves null, said back rather than read: a later
			// collection names nobody to tell, which is what stops a family being mailed every month.
			notifyName: null,
			notifyEmail: null,
			notifyMessage: null,
			// this path writes no note. a note is what a donor typed at a browser, and nobody was at
			// one — the opening charge kept theirs and `claimWrites` says it back.
			note: null,
			program: opening.program?.name ?? null,
			contribution: {
				// the row above, said back rather than the settlement read a second time, so the
				// document a donor files cannot disagree with the gift it is about.
				totalMinor: giftRow.totalMinor,
				currency: giftRow.currency,
				receivedAt: giftRow.receivedAt,
				coveredFeeMinor,
				// a commitment gives nothing back, so the template says exactly that.
				nonDeductibleMinor: 0
			}
		}
	};
}

/**
 * what the charge that opens a commitment writes: the gift it is paying corrected to what moved, its
 * line with it, the money, and the postings.
 *
 * an UPDATE where `chargeWrites` is an INSERT, and the three columns it corrects are the three the
 * quote could only claim. `total_minor` and the line's two amounts take what actually settled, which
 * is the rule the whole repeating path is written under — and it has to be all three together,
 * because the lines are what a posting credits and a line left at the quoted figure against a
 * settlement of another would put the gift's own record and the books at odds. `fee_minor` is
 * re-derived from what moved for the same reason (`coveredFeeOf` above).
 *
 * `received_at` is deliberately not corrected, which is the same call ./settle.ts makes about a
 * one-off gift: it is the business date of the gift, the day the donor gave, and somebody was at a
 * browser for this one. the money's own time goes on the payment row and on `recurring_plan
 * .started_at`. the note, the attributed origin, the dedication and the cause are left standing for
 * the same reason — they are what the donor said, and nothing about the charge revises them.
 *
 * the fund is written onto the line rather than assumed unchanged: a form moved to another fund
 * between the authorization and the first charge posts to where it points now, which is the same
 * answer `writeAgainstPlan` gives every later charge.
 *
 * the `is null` in the where is documentation on top of a guarantee: this statement is in the same
 * `batch()` as the commitment's own INSERT, so `recurring_plan_provider_subscription_idx` is what
 * refuses a second delivery, and a claim cannot half-happen.
 */
function claimWrites(
	db: Db,
	processor: ProcessorName,
	planId: string,
	gift: Donation,
	program: string | null,
	fund: PostableAccountId,
	notice: RecurringGiftNotice,
	settlement: Settlement
): ChargeWrites {
	const paymentId = uuidv7();
	const coveredFeeMinor = coveredFeeOf(notice, settlement);
	const dedication = projectTribute(gift.tributeKind, gift.tributeHonoree);

	const paymentRow: NewPayment = {
		id: paymentId,
		donationId: gift.id,
		amountMinor: settlement.amountMinor,
		currency: settlement.currency,
		direction: 'inbound',
		// the rail the processor says settled it, or the one the donor chose, for the reason
		// `chargeWrites` states.
		method: settlement.method ?? gift.chosenMethod ?? 'card',
		status: 'succeeded',
		provider: processor,
		providerTxnId: settlement.providerTxnId,
		occurredAt: settlement.occurredAt
	};

	const posting = {
		paymentId,
		donationId: gift.id,
		revenue: [{ accountId: fund, amountMinor: settlement.amountMinor }] as const
	};

	return {
		statements: [
			db
				.update(donation)
				.set({
					recurringId: planId,
					totalMinor: settlement.amountMinor,
					currency: settlement.currency,
					feeMinor: coveredFeeMinor
				})
				.where(and(eq(donation.id, gift.id), isNull(donation.recurringId))),
			// one line, because a form that gives something back takes no repeating gift.
			db
				.update(lineItem)
				.set({
					revenueAccountId: fund,
					unitPriceMinor: settlement.amountMinor,
					lineTotalMinor: settlement.amountMinor
				})
				.where(eq(lineItem.donationId, gift.id)),
			db.insert(payment).values(paymentRow),
			...settledGiftWrites(db, {
				charge: chargeEntry(posting, settlement),
				fee: feeEntry(posting, settlement),
				contactId: gift.contactId
			})
		],
		charge: {
			donationId: gift.id,
			contactId: gift.contactId,
			donorName: gift.donorName,
			donorAddress: donorAddressOf(gift),
			tribute: dedication,
			// the charge that opens a series is the one row of it that names anybody to tell, and the
			// correction above leaves all four of these standing.
			notifyName: gift.tributeNotifyName,
			notifyEmail: gift.tributeNotifyEmail,
			notifyMessage: gift.tributeNotifyMessage,
			note: gift.note,
			// the cause the donor gave to, read with the row this is correcting: `program_id` is in no
			// `set` above, for the reason the note and the dedication are in none — it is what the
			// donor said, and nothing about the charge revises it.
			program,
			contribution: {
				totalMinor: settlement.amountMinor,
				currency: settlement.currency,
				// the donor's own date, said back off the row this is correcting — the receipt states
				// the day the gift was made, which the correction above leaves standing.
				receivedAt: gift.receivedAt,
				coveredFeeMinor,
				nonDeductibleMinor: gift.nonDeductibleMinor
			}
		}
	};
}

/**
 * runs one `batch()` and reads its rejection.
 *
 * the constraint codes are told apart rather than collapsed, because they have opposite answers: a
 * duplicate is work already done, and a refusal is a write the database will decline identically
 * for as long as anybody sends it. everything else is a delivery worth having again — nothing was
 * written, the next one runs the identical batch, and the constraints this module leans on are what
 * make repeating it safe.
 */
async function attempt(db: Db, writes: BatchItem<'sqlite'>[]): Promise<WriteOutcome> {
	return (await attemptBatch(db, writes)).outcome;
}

/** {@link attempt}, with each statement's result where the batch was written. */
async function attemptBatch(
	db: Db,
	writes: BatchItem<'sqlite'>[]
): Promise<
	| { readonly outcome: 'written'; readonly results: readonly unknown[] }
	| { readonly outcome: Exclude<WriteOutcome, 'written'> }
> {
	const [first, ...rest] = writes;
	if (first === undefined) return { outcome: 'failed' };

	try {
		return { outcome: 'written', results: await db.batch([first, ...rest]) };
	} catch (error) {
		switch (sqliteResultCode(error)) {
			case 'SQLITE_CONSTRAINT_UNIQUE':
				return { outcome: 'duplicate' };
			case 'SQLITE_CONSTRAINT_FOREIGNKEY':
			case 'SQLITE_CONSTRAINT_CHECK':
				return { outcome: 'refused' };
			default:
				try {
					console.error('recording a collection under a repeating gift failed:', error);
				} catch {
					// nothing to report it to, and nothing on this path may throw.
				}
				return { outcome: 'failed' };
		}
	}
}

/** which gift the commitment says this money is for, or what is wrong with what it says. */
type Attribution = {
	/** the gift this deployment recorded when the donor authorized the commitment. */
	readonly authorizedGiftId: string;
	readonly interval: RecurringInterval;
};

/** a commitment that names no gift, or no cadence, as the alert that says so reads. */
type Unattributable = {
	/** the gift the subscription names, absent where it names none. */
	readonly giftId?: string;
	readonly headline: string;
	readonly body: string;
	/** what the subscription lacks or states that can't be recorded, as the alert's own rows. */
	readonly facts: readonly { readonly label: string; readonly value: string }[];
	/** the same, for the delivery's answer. */
	readonly detail: string;
};

/**
 * the two facts a commitment has to carry, read off its metadata — and, for the one of them that
 * has a second source, off the rail's own schedule where the metadata cannot say.
 *
 * the alert's words rather than a null on failure, because they are what reaches an operator, and
 * "this gift is not attributable" is only actionable if it says which fact is missing. the contract
 * itself is stated on `commitmentMetadata` in ../payments/provider.ts.
 *
 * blank is treated as absent: a metadata value the processor holds as an empty string satisfies
 * every presence check and then fails at the foreign key, which is the same defect one step later
 * and with a worse message.
 *
 * the gift has no second source and never will: a `donation_id` is this deployment's own row and
 * nothing at the processor knows it, so a collection that cannot name one is money with nobody to
 * file it under and is refused — which is also what a commitment made outside this app looks like.
 * the cadence is not like that. it is a label on money that has already moved, the rail's own
 * schedule states it (`RecurringGiftNotice.interval`), and refusing a gift the books could otherwise
 * hold over this app's preferred spelling of "monthly" is the worse trade — so the metadata leads
 * and the schedule answers when it cannot. it is refused only when neither can say, which is a
 * commitment collecting on a cadence this app does not model at all and therefore cannot record
 * honestly.
 */
function attribution(notice: RecurringGiftNotice, processor: string): Attribution | Unattributable {
	const authorized = (notice.metadata[DONATION_METADATA_KEY] ?? '').trim();
	const stated = (notice.metadata[INTERVAL_METADATA_KEY] ?? '').trim();

	if (authorized === '') {
		return {
			headline: 'A recurring gift payment couldn’t be matched to a gift',
			body:
				`A payment on a recurring gift went through, but its ${processor} subscription doesn’t ` +
				'say which gift it belongs to, so the money isn’t in your records.',
			facts: [{ label: 'Missing subscription field', value: DONATION_METADATA_KEY }],
			detail: `the subscription has no \`${DONATION_METADATA_KEY}\`.`
		};
	}

	const interval = (RECURRING_INTERVALS as readonly string[]).includes(stated)
		? (stated as RecurringInterval)
		: notice.interval;
	if (interval === null) {
		return {
			headline: 'A recurring gift payment came in on a schedule that can’t be recorded',
			giftId: authorized,
			body:
				`A payment on a recurring gift went through, but its ${processor} subscription charges ` +
				'on a schedule your donations app can’t record, so the money isn’t in your records.',
			facts: [
				{ label: 'Schedule', value: stated === '' ? 'Unknown' : stated },
				{ label: 'Schedules that can be recorded', value: RECURRING_INTERVALS.join(' or ') },
				{ label: 'Subscription field', value: INTERVAL_METADATA_KEY }
			],
			detail: `the subscription’s \`${INTERVAL_METADATA_KEY}\` is ${JSON.stringify(stated)}.`
		};
	}

	return { authorizedGiftId: authorized, interval };
}

/**
 * the gift a commitment names, with what the cause it was given to is called.
 *
 * the name is joined rather than read afterwards, and left-joined because `donation.program_id` is
 * nullable — a gift given to no cause. it costs no round trip and it is what the receipt states,
 * the same shape `findTarget` in ./settle.ts joins the form's name in.
 */
type AuthorizedGift = { readonly gift: Donation; readonly program: string | null };

/**
 * the gift a commitment names, where it is still one this charge may claim.
 *
 * two conditions, and each of them is the reason a row is not claimable rather than a defensive
 * check. `recurring_id is null` is the whole idempotency of the claim as a statement: a gift already
 * attached to a commitment has been claimed, by this delivery's twin or by this delivery itself, and
 * claiming it again would put a second charge's money onto one row. and the id has to name a row at
 * all — a commitment made outside this app names none.
 *
 * the donor is read off the row rather than matched against a second copy of itself. the commitment
 * carries no `contact_id` (`commitmentMetadata` in ../payments/provider.ts), so this row is the only
 * thing that says who gave, and the commitment it opens is filed under exactly whom the gift is.
 *
 * it is a lookup and never a gate. what makes the claim safe under a redelivery is
 * `recurring_plan_provider_subscription_idx` refusing the second commitment in the same `batch()`,
 * which is the shape CLAUDE.md's ban on read-then-write asks for; the `is null` above rides on the
 * statement so the read cannot go stale between here and the write either.
 */
async function findAuthorizedGift(db: Db, donationId: string): Promise<AuthorizedGift | null> {
	const [row] = await db
		.select({ gift: donation, program: program.name })
		.from(donation)
		.leftJoin(program, eq(donation.programId, program.id))
		.where(and(eq(donation.id, donationId), isNull(donation.recurringId)))
		.limit(1);
	return row ?? null;
}

/**
 * what a series was authorized with, read off the charge that opened it: the donor's typed name,
 * the dedication, the cause, and the rail the donor chose.
 *
 * one read because they are copied together onto every later collection, for one
 * reason — a donor gives under that name, dedicates the gift, and gives to the cause, rather than
 * doing any of those to January's instalment — and because none reaches the processor, so this
 * database is the only place they are. splitting them would be another query answering part of a
 * question.
 *
 * `donation_recurring_id_idx` and `order by received_at`, which is how `recurring_plan`'s header
 * says a first charge is identified — there is no sequence number and no first-charge flag, and
 * neither could be kept honest against a redelivered webhook. the opening charge is always the
 * earliest: a claimed gift carries the instant the donor authorized it, which is before any
 * collection, and an unclaimed series starts at its own first settlement.
 *
 * `projectTribute` rather than a check of its own, because `donation.tribute_kind` carries no CHECK
 * and cannot be given one — so what is stored is narrowed by the one rule every surface shares
 * (../../donations/tributes.ts). the cause needs no such narrowing: `donation.program_id` is a
 * foreign key, so a value in it names a row, and the join is what reads that row's name for the
 * receipt at no extra round trip.
 *
 * the notify columns are not read and are not copied. they name the person the donor asked us to
 * tell, telling a family is one act, and the opening charge is the only row of the series that names
 * anybody — which is the failure `donation.tribute_notified_at` in ../db/schema.ts is written
 * against.
 */
async function openingGift(db: Db, planId: string): Promise<OpeningGift> {
	const [row] = await db
		.select({
			donorName: donation.donorName,
			kind: donation.tributeKind,
			honoree: donation.tributeHonoree,
			programId: donation.programId,
			programName: program.name,
			donorStreet: donation.donorStreet,
			donorCity: donation.donorCity,
			donorState: donation.donorState,
			donorPostalCode: donation.donorPostalCode,
			donorCountry: donation.donorCountry,
			chosenMethod: donation.chosenMethod
		})
		.from(donation)
		.leftJoin(program, eq(donation.programId, program.id))
		.where(eq(donation.recurringId, planId))
		.orderBy(donation.receivedAt, donation.id)
		.limit(1);
	if (row === undefined) {
		return {
			donorName: null,
			dedication: null,
			program: null,
			donorAddress: null,
			chosenMethod: null
		};
	}
	return {
		donorName: row.donorName,
		dedication: projectTribute(row.kind, row.honoree),
		program:
			row.programId === null || row.programName === null
				? null
				: { id: row.programId, name: row.programName },
		donorAddress: donorAddressOf(row),
		chosenMethod: row.chosenMethod
	};
}
