import { and, eq, ne, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { uuidv7 } from 'uuidv7';
import { projectTribute } from '../../donations/tributes';
import {
	settledGiftEvents,
	settledGiftWrites,
	sponsoredGiftWrites,
	type Writes
} from '../books/writes';
import type { Db } from '../db/client';
import {
	contact,
	donation,
	form,
	giftChange,
	lineItem,
	payment,
	program,
	type Donation,
	type Payment,
	type PaymentMethod
} from '../db/schema';
import {
	FILL_IN_ORG_DETAILS,
	NO_RESEND,
	SEND_THIS_TO_WHOEVER_SET_IT_UP,
	TEST_THE_SMTP_SETTINGS
} from '../email/alert';
import type { CryptoReceived } from '../email/receipt';
import { renderUncollectedNotice } from '../email/uncollected';
import { findEntryGroup } from '../ledger/queries';
import { recordPayout } from '../ledger/record-payout';
import { recordReadiness } from '../sponsor/readiness';
import { readOrgProfile } from '../org/queries';
import {
	DONATION_METADATA_KEY,
	isRetryable,
	paidOutByDonee,
	takesRepeatingGifts,
	type PaymentFailure,
	type PayableCoin,
	type PaymentEvent,
	type PaymentFailureReason,
	type ProcessorName,
	type Settlement,
	type WebhookDelivery
} from '../payments/provider';
import { collectRecurringGift } from './collect';
import {
	alert,
	alertMoney,
	commit,
	processorLabel,
	type SettleDeps,
	type SettleResult
} from './delivery';
import {
	chargeEntry,
	feeEntry,
	missingFeeCorrection,
	unpostable,
	type GiftRevenue,
	type RevenueShare
} from './entries';
import { recordReversal, type RefundNotice, reverseDelivery } from './reverse';
import { sendGrantReceived, sendReceipt } from './receipt';
import { sendSettledNotice } from './settled-notice';
import { sendTributeNotice } from './tribute-notice';
import { giftMatchInsert } from '../matching/match';
import { supporterPageCountingOf } from '../supporters/gifts';

// what a verified delivery does to this deployment's records: it corrects the payment row
// and, where money actually moved, puts the gift in the books.
//
// ---------------------------------------------------------------------------
// this step is an UPDATE plus a posting, and the update is not a footnote.
//
// three columns on `payment` are quote-time claims rather than facts, and ../db/schema.ts says so
// on each of them. `status` is `pending` because nothing had settled; `method` is the rail the
// donor was quoted on, which is a claim about a settlement that had not happened; `occurred_at` is
// when the attempt was opened rather than when money moved. `Settlement` in
// ../payments/provider.ts is emphatic that the settled rail is read from the processor and never
// copied from the donor's pre-selection — so a donor quoted on a wallet and settling on a card
// leaves a row that is wrong until this runs.
//
// `donation.received_at` is deliberately not corrected here, and that is the same reasoning
// reaching the opposite answer: it is the business date of the gift, which is the day the donor
// gave. an ACH debit initiated on Monday and cleared on Thursday is a Monday gift whose money
// moved on Thursday, so the donation keeps Monday and the payment takes Thursday.
//
// ---------------------------------------------------------------------------
// the idempotency key is `payment.id`, and it is the schema's decision rather than this module's.
//
// `entry_group_source_idx` in ../db/schema.ts pins what `source_id` holds per `source_type`, and
// pins it for `payment` and `fee` to the settlement's own `payment.id`. that is what makes "revenue
// for this payment is recognised exactly once" the thing the database enforces.
//
// the key is never the delivery's event id: every one of `SETTLEMENT_EVENT_TYPES` — each
// processor's, stated in packages/operator/src/stripe/ and packages/operator/src/paypal/ alike —
// re-reads the transaction, because deliveries carry no ordering guarantee, so two events about one
// charge can both read `succeeded` and, keyed apart, would put the gift in the books twice.
//
// a redelivery therefore surfaces as a UNIQUE violation on insert, which ../ledger/posting.ts's
// header names as the correct and only reliable answer, and `alreadyPosted` below is what turns it
// back into a 200.
// the whole batch rolls back with it, the update included — which costs nothing, because the update
// writes what the previous delivery already wrote.
//
// ---------------------------------------------------------------------------
// nothing is settled here that the intent does not name, and that rule is what keeps a repeating
// gift out of these books twice.
//
// `payment_intent.succeeded` fires for a collection under a commitment exactly as it fires for a
// one-off gift, because a collection is paid by a PaymentIntent like anything else. the two are
// told apart by what they carry: this app writes the gift's id onto every intent it mints
// (`DONATION_METADATA_KEY` in ../payments/provider.ts, written by ./quote.ts), and the processor
// mints a collection's intent itself and copies nothing onto it. so a settled transaction whose
// intent names no gift is not one this app opened a payment row for, and it is answered `unnamed`
// whatever row its id matches.
//
// that is a refusal to act rather than a lookup that finds nothing, and the difference is the whole
// point. ./collect.ts writes a `payment` row for a collection carrying that collection's own
// transaction id, so the lookup by transaction id does find it — and posting against it would put
// every repeating gift in the books twice, both times reading clean. the database refuses the
// second posting as well (`entry_group_source_idx`, keyed on that payment row's id), so this is
// belt and braces rather than the only guard; what it buys over the constraint alone is that the
// order the two deliveries arrive in stops mattering.
//
// a processor that takes no repeating gift is outside that rule, because the rule's whole reason is
// a collection (`takesRepeatingGifts` in ../payments/provider.ts). Chariot is that processor, and a
// grant carries nothing this app wrote — Create Grant takes no metadata, and what a browser put on
// it is never read — so a Chariot settlement finds its gift by the grant id on the row alone.
//
// ---------------------------------------------------------------------------
// the payment row is looked up before the transaction is read, and a read that can move money is
// never made for a transaction no row names.
//
// PayPal's read is its capture (`readSettlement` in ../payments/paypal.ts), and another integration
// on the same PayPal app receives this app's deliveries, so reading an order it opened would take
// the money into books holding none of it, with nobody told. a PayPal transaction with no row here
// is therefore answered `unnamed` unread (`READ_CAPTURES`). every other rail's read moves nothing,
// and each still reads a transaction no row names, because the read is what says what the missing
// row means: a Stripe intent naming a gift this deployment lost is an operator's to record
// (`unmatched` below), and money sent again to a crypto address is named as a repeat by its read
// alone (`recordRepeatDeposit`).
//
// ---------------------------------------------------------------------------
// the fund a gift lands in is the one its own lines name, and no other.
//
// an operator chooses a fund per form; ./quote.ts copies that onto every `line_item` the gift is
// made of, and `problemWith` in ./record.ts refuses a gift whose lines do not add up to what the
// donor is charged, in those words: "the lines are what the settlement posts revenue from". this is
// the settlement, and the lines are what it reads. a gift itemized across two funds credits both,
// each by its own line's amount, against one debit for the settled total.
//
// reading them is one extra query per settled delivery, spent only where money moved. it is a read
// the write depends on and it is deliberately not a gate: nothing about the answer is checked and
// then relied on to still be true when the batch runs. a one-off gift's lines are written once, in
// the one `batch()` that writes the gift (./record.ts), and nothing updates or deletes one
// afterwards but in two arms, each restating the one line in the same batch as its posting: the
// charge that opens a repeating commitment (`claimWrites` in ./collect.ts), and a gift valued at what
// arrived (the section below). and what makes a redelivery safe is `entry_group_source_idx`
// refusing the second posting rather than anything read here, which is the shape CLAUDE.md's ban on
// read-then-write asks for.
//
// what happens when the lines and the money disagree: nothing is posted, the payment row is still
// corrected, and an operator is told. a partial capture is what parts them, and no allocation is
// invented to close the gap — spreading a short settlement across funds by ratio is a split nobody
// chose, and it needs a rounding rule to place a residual no fund has a claim to. the gift is
// therefore left for a person to record, which is the same answer `unmatched` below reaches for a
// settlement with no gift behind it and the same one ./collect.ts reaches for a collection the
// ledger cannot hold. no fee is posted with it either: `feeEntry` credits `1020` for what the
// processor withheld, and `1020` was never debited.
//
// ---------------------------------------------------------------------------
// a gift valued at what arrived is restated to it, and never refused for differing from what was
// asked.
//
// a crypto gift settles at the dollar value of the coins that reached the address
// (`Settlement.arrival` in ../payments/provider.ts), which is almost never the figure quoted. the
// gift's total, its one line and its payment's amount are restated to that value in the batch that
// posts it, and a covered fee is split out of it in the ratio the donor was quoted. a gift itemized
// across funds is not split — which fund takes the difference is a choice nobody made — so it goes
// to an operator as a disagreeing one does. a report of the same payment at another value posts
// nothing and tells an operator (`revalued`).
//
// money sent again to that address arrives as a payment of its own naming the first
// (`Arrival.repeatOf`) and is recorded as a new gift from the same donor (`recordRepeatDeposit`):
// nothing authorized it, so no row waits for it, and the settlement inserts it whole as
// `chargeWrites` in ./collect.ts inserts a later collection.
//
// where the payment cannot be read back — a key replaced since it was made, a repeat deposit the key
// never created — the settlement the verified delivery stated stands in (`fallbackFor`), and only
// for a state it ended in. a `pending` one writes nothing: the row was written pending when the
// quote was minted, so a pending stand-in either repeats what the row says or, older than the
// delivery that ended the attempt, reopens an attempt that is over.
//
// ---------------------------------------------------------------------------
// a payment that settled is never walked back here, on any rail (`write`).
//
// its entries, the row it owes QuickBooks and the rows it owes every listening Zap and destination
// stay whatever a later report says, so a status moved off `succeeded` would leave the gift reading
// `cancelled` or `pending` while the books count it. a fresh read reporting such a payment
// unsettled — a grant the fund cancelled — changes nothing and tells an operator, because whatever
// the books hold for it may be money the processor has taken back, and only a correction posted in
// /admin/books (../books/correct.ts) takes it out. two reports are stale rather than news and say
// nothing: a crypto read, which can report a state from before the coins landed, and a delivery's
// own state standing in for a read, which can be older than the one that settled the payment. money
// a refund takes back is a row of its own (./reverse.ts), never a status on this one.
//
// ---------------------------------------------------------------------------
// a read that reports the money sent back as well (`Settlement.alsoRefunded`) is the gift and its
// refund, and both are written: the settlement here, then the whole of it refunded through the one
// refund writer (`recordReversal` in ./reverse.ts), after any settlement that leaves the gift settled
// here — this delivery's, or an earlier one's. the refund's id is its idempotency, so a redelivery,
// or a refund its own notification already wrote, answers `already_posted`. a gift settled and
// refunded in one delivery is receipted to nobody, nobody is sent word of its refund, and no operator
// is asked to post a fee it arrived without; a gift that settled on an earlier delivery was receipted
// then, and its donor is sent the refund notice as for any refund.
//
// ---------------------------------------------------------------------------
// "three days" below is Stripe's and PayPal's redelivery window. NOWPayments sends a non-2xx again
// the number of times, at the interval, set under Payment Settings → Instant Payment Notifications
// in its dashboard, and starts again on the next status change; the reasoning is the same over a
// shorter window.
//
// ---------------------------------------------------------------------------
// nothing on this path throws, and that is one rule behind two doors.
//
// `post()` refuses an entry group by throwing, and a throw here is a 500 the processor reads as
// "deliver this again" for three days against figures that answer identically every time. so
// everything it would refuse is decided before an entry is built, in two places because there are
// two kinds of defect: `unpostable` in ./entries.ts for what the settlement itself carries — an
// amount that is not a positive whole number of minor units, a currency that is not three uppercase
// letters, a time that is not a time, a fee that is not whole — and `recognitionOf` below for the
// one only a gift itemized across funds can have. ./collect.ts asks the first of them the same way,
// which is why it lives beside the entries both halves build rather than in whichever half needed
// it first.
//
// ---------------------------------------------------------------------------
// email is downstream of the books and can never change the answer.
//
// the batch is the commit. the receipt, the donor's "we could not collect your gift" and the alert
// are all sent after it, and their failure is reported rather than raised, because a non-200 makes
// the processor redeliver and a redelivery whose posting is refused by the constraint above would
// re-send only the mail — a donor receipted twice for one gift. an unsent receipt leaves
// `donation.receipt_sent_at` null, which is exactly the backlog ../email/receipt.ts describes.
//
// "reported rather than raised" covers a transport that faults outright as well as one that answers
// `ok: false`, and the two sends below the commit are wrapped for it: `tellingFault` reports what
// could not be said and is guarded in turn, because it rides the transport that may be what
// faulted. an unwrapped send is a 500 against a gift already banked, retried for three days, with
// no alert firing because the throw happened in the thing that alerts.
//
// the receipt itself is ./receipt.ts's, and it is the one sender: ./collect.ts ends at the same
// function for a collection under a standing commitment, which is why the step is a module rather
// than a private function here.
//
// the second of those messages is sent under a guard rather than on every settlement that posted
// nothing, and each half of it is written at the line that asks it: the attempt has to have ended
// (`failed` or `cancelled`, never a payment still in flight), the rail has to be one whose failure
// the donor could not already have seen (`failureIsNewsToTheDonor` below), the row has to not have
// been terminal already (a redelivery is not a second donor to tell), and no attempt on the gift
// may have succeeded. nothing records that it went: there is no column for it and this path adds
// none — the row's own status is what a repeat is read off, and the message is worth exactly one
// read of it.
// ---------------------------------------------------------------------------

/**
 * deals with one delivery: verify, re-read, correct, post, then tell people.
 *
 * both ports are sealed by their factories and every write is a result, so the only way out is a
 * `SettleResult` — an exception here is a 500, and a processor reads a 500 as "deliver this again"
 * for three days.
 */
export async function settleDelivery(
	deps: SettleDeps,
	delivery: WebhookDelivery
): Promise<SettleResult> {
	// the signature first, and the body is not read before it. anyone can post JSON to a public
	// endpoint, so a handler that parsed first would be a way to grant yourself a donation record.
	const verified = await deps.provider.verifyEvent(delivery);
	if (!verified.ok) {
		// a delivery that did not verify is answered non-2xx rather than 200, and that is a
		// departure from the terminal-means-2xx rule `isRetryable` states — taken because of what
		// the two answers do to the one operator who can act. the processor treats every non-2xx as
		// a failed delivery and shows it as one, so a deployment holding the wrong verification
		// value for its own endpoint sees a dashboard full of failures. answered 200, the same
		// deployment reads as healthy while every settlement is silently dropped, and nothing
		// anywhere reports it. no alert goes with it: this endpoint is public, so an unverified
		// delivery is anyone's, and mailing on one is a way to send mail from outside. a verified body
		// naming nothing to act on (`invalid_request`) is refused without mail too, as `unreadable`,
		// so its answer does not say the signature failed.
		if (verified.reason === 'bad_signature') {
			return { ok: false, reason: 'unverified', detail: verified.detail };
		}
		if (verified.reason === 'invalid_request') {
			return { ok: false, reason: 'unreadable', detail: verified.detail };
		}
		if (isRetryable(verified.reason)) {
			return { ok: false, reason: 'incomplete', detail: verified.detail };
		}
		// every other terminal refusal is a delivery that verified and cannot be read into an event,
		// answered 2xx (204 on the sponsor route, 200 on the others) because a redelivery reads the
		// same, so the alert is the only sign a settlement
		// was dropped. `internal_error` is the one left in the logs alone: a provider that could not
		// be built answers every call with it, an unsigned body's verification included.
		if (verified.reason !== 'internal_error') await unreadableDelivery(deps, verified.detail);
		return { ok: true, outcome: 'unactionable', detail: verified.detail };
	}
	return settleEvent(deps, verified.value);
}

/**
 * deals with one event this app already trusts: a delivery `settleDelivery` verified, or one read
 * from a feed its key authenticates. re-read, correct, post, then tell people, with
 * `settleDelivery`'s answers and its rule that nothing here throws.
 */
export async function settleEvent(deps: SettleDeps, event: PaymentEvent): Promise<SettleResult> {
	// a delivery about a repeating gift is somebody else's write: this module settles one
	// transaction against the payment row a quote minted, and a collection under a commitment has
	// neither, so it is an insert of both plus a posting rather than an update. ./collect.ts owns
	// it, and the two halves answer in the vocabulary ./delivery.ts states.
	if (event.kind === 'recurring') return collectRecurringGift(deps, event);

	// a refund or a dispute names a transaction this module settled, and writes a row of its own
	// against it rather than correcting that one: ./reverse.ts owns it.
	if (event.kind === 'reversal') return reverseDelivery(deps, event);

	// a payout names no transaction to settle: it is booked from its own body by
	// ../ledger/record-payout.ts, which the sponsor's delivery route and its sweep pull both reach.
	if (event.kind === 'payout') return recordPayout(deps, event);

	// the sponsor's readiness names no transaction either: ../sponsor/readiness.ts stores its body,
	// reached the same two ways.
	if (event.kind === 'availability') return recordReadiness(deps, event);

	if (event.kind === 'ignored') {
		return {
			ok: true,
			outcome: 'ignored',
			detail: `event ${event.id} (${event.type}) is not one this app acts on.`
		};
	}

	return settleTransaction(deps, {
		providerTxnId: event.providerTxnId,
		eventId: event.id,
		eventType: event.type,
		...(event.delivered === undefined ? {} : { delivered: event.delivered })
	});
}

/** one transaction to settle, as a delivery names it or as a scheduled read comes to it. */
export type TransactionToSettle = {
	/** the processor's id for the transaction — `Intent.providerTxnId`. */
	readonly providerTxnId: string;
	/** what reached this, named in anything an operator is told: a delivery's event id, or a read's own. */
	readonly eventId: string;
	/** the processor's event type, where a delivery carried one. */
	readonly eventType?: string;
	/** `SettlementEvent.delivered`, where the verified delivery stated one. */
	readonly delivered?: Settlement;
	/**
	 * a transaction the processor does not find (`not_found`) is answered without telling an operator.
	 * a scheduled read reaches the same payment every run and logs it instead; a delivery arrives once
	 * and alerts. every other refusal alerts either way.
	 */
	readonly quietWhenUnreadable?: boolean;
};

/**
 * whether a processor's `readSettlement` can move money, which PayPal's alone does: it captures an
 * approved order (`readSettlement` in ../payments/paypal.ts). total over `ProcessorName`, so a
 * processor added without an answer stops the type check.
 */
const READ_CAPTURES: Readonly<Record<ProcessorName, boolean>> = Object.freeze({
	stripe: false,
	paypal: true,
	chariot: false,
	nowpayments: false,
	sponsor: false
});

/**
 * the half of a delivery after verification: re-read, correct, post, then tell people.
 *
 * exported so a scheduled read holding a transaction id and no delivery settles it through the same
 * write. it throws on exactly what `settleDelivery` says it throws on, and answers everything else
 * with a `SettleResult`.
 */
export async function settleTransaction(
	deps: SettleDeps,
	transaction: TransactionToSettle
): Promise<SettleResult> {
	// the row before the read, because on one rail the read moves money. the header says which, and
	// why every other rail still reads a transaction no row names.
	const processor = deps.provider.processor;
	const target = await findTarget(deps.db, processor, transaction.providerTxnId);
	if (target === null && READ_CAPTURES[processor]) {
		return {
			ok: true,
			outcome: 'unnamed',
			detail: `transaction ${transaction.providerTxnId} has no payment row in this deployment, and reading it could capture it; nothing was read or written.`
		};
	}

	// the transaction re-read rather than reconstructed from what arrived. deliveries carry no
	// ordering guarantee, so a handler that rebuilt state from the sequence it happened to receive
	// would be wrong for any donor whose bank was slow.
	const read = await deps.provider.readSettlement(transaction.providerTxnId);
	let settlement: Settlement;
	if (read.ok) {
		settlement = read.value;
	} else {
		const fallback = fallbackFor(read.reason, transaction.delivered);
		if (fallback === 'pending') {
			return {
				ok: true,
				outcome: 'ignored',
				detail: `transaction ${transaction.providerTxnId} could not be read back and the delivery states it still pending; nothing was written.`
			};
		}
		if (fallback === null) return unreadable(deps, transaction, read);
		settlement = fallback;
	}
	// a verified state standing in for a read may be older than the one that settled the payment,
	// and nothing here can say which came first.
	const stoodInForRead = !read.ok;

	// money sent again to an address whose payment already settled is a gift of its own. the read
	// names its first payment, and where a read that answered does not, the verified delivery does.
	const repeatOf = settlement.arrival?.repeatOf ?? transaction.delivered?.arrival?.repeatOf ?? null;
	if (repeatOf !== null && settlement.arrival !== null && settlement.status === 'succeeded') {
		const deposited = await recordRepeatDeposit(deps, transaction.eventId, settlement, repeatOf);
		if (
			!deposited.ok ||
			(deposited.outcome !== 'posted' && deposited.outcome !== 'already_posted')
		) {
			return deposited;
		}
		const notice = deposited.outcome === 'posted' ? 'withhold' : 'send';
		return refundCarried(deps, transaction.eventId, settlement, deposited, notice);
	}

	// the gift this transaction is for, as the intent itself names it. absent means this app did
	// not mint the intent, which every collection under a repeating gift is — see the metadata
	// paragraph in the header, which is where the reason this refuses whatever row it found lives. a
	// processor taking no repeating gift has no collection to confuse with a gift, and names its gift
	// by nothing but the transaction id on the row.
	const named = settlement.metadata[DONATION_METADATA_KEY]?.trim() || null;
	if (named === null && takesRepeatingGifts(processor)) {
		return {
			ok: true,
			outcome: 'unnamed',
			detail: `transaction ${settlement.providerTxnId} names no gift in this deployment; no row was written to.`
		};
	}

	if (target === null) {
		// named, it is a gift this deployment minted and lost, which a person has to record. unnamed,
		// nothing says it was ever this deployment's: a Chariot grant on the org's account can come
		// from any of the org's Chariot pages, and telling an operator about each would be noise.
		if (named !== null) return unmatched(deps, transaction.eventId, settlement);
		return {
			ok: true,
			outcome: 'unmatched',
			detail: `no payment row for ${settlement.providerTxnId}, and nothing names it as this deployment’s; nothing was written.`
		};
	}

	// a gift settled here before this delivery was receipted then, so its donor hears of the refund.
	const notice: RefundNotice = target.payment.status === 'succeeded' ? 'send' : 'withhold';
	// the sponsor reported a coin deposit expired or failed and its payment still reads pending: it is
	// skipped rather than answered `not_yet`, which would hold the pull on this one deposit and every
	// payment and payout behind it. a late arrival comes as its own `payment.settled`.
	if (
		paidOutByDonee(processor) &&
		settlement.status === 'pending' &&
		(transaction.eventType === 'payment.expired' || transaction.eventType === 'payment.failed')
	) {
		return {
			ok: true,
			outcome: 'ignored',
			detail: `payment ${target.payment.id} is reported ${transaction.eventType === 'payment.expired' ? 'expired' : 'failed'} and still reads pending; nothing was written.`
		};
	}
	const settled = await settleTarget(deps, target, settlement, stoodInForRead);
	return refundCarried(deps, transaction.eventId, settlement, settled, notice);
}

/** the write and what follows it, for a transaction whose payment row is here. */
async function settleTarget(
	deps: SettleDeps,
	target: Target,
	settlement: Settlement,
	stoodInForRead: boolean
): Promise<SettleResult> {
	// a gift whose donee is the sponsor posts nothing: its income is booked at the payout.
	if (paidOutByDonee(deps.provider.processor) && settlement.status === 'succeeded') {
		return settleForDonee(deps, target, settlement);
	}
	// what the gift's own lines say this money is for — read only where money moved, since a
	// settlement that did not succeed posts nothing and its read would be a query spent on nothing.
	const recognition =
		settlement.status === 'succeeded'
			? await recognitionOf(deps.db, target.donation.id, settlement)
			: null;
	const credits = recognition?.ok ? recognition.credits : null;

	const written = await write(deps.db, target, settlement, credits);
	if (written === 'already_posted') {
		// a dollar figure moves with every read — NOWPayments values what arrived at its estimate when
		// asked — so only a different coin or amount of it is news.
		if (
			settlement.arrival !== null &&
			target.payment.status === 'succeeded' &&
			(settlement.arrival.coin !== target.payment.coin ||
				settlement.arrival.coinAmount !== target.payment.coinAmount)
		) {
			await revalued(deps, target, settlement);
		}
		return {
			ok: true,
			outcome: 'already_posted',
			detail: `payment ${target.payment.id} is already in the books; this delivery changed nothing.`
		};
	}
	if (written === 'unchanged') {
		// settled on an earlier delivery, and this read's figures post nothing: either the books hold
		// the gift already, or they could not take it then and an operator was told then.
		if (settlement.status === 'succeeded') {
			return (await findEntryGroup(deps.db, 'payment', target.payment.id)) === null
				? {
						ok: true,
						outcome: 'unactionable',
						detail: `payment ${target.payment.id} settled on an earlier delivery and the books could not take it; an operator was told then.`
					}
				: {
						ok: true,
						outcome: 'already_posted',
						detail: `payment ${target.payment.id} is already in the books; this delivery changed nothing.`
					};
		}
		// the two stale reports the header names say nothing, and nor does one whose row settled
		// after it was looked up; any other is news.
		if (
			!stoodInForRead &&
			target.payment.method !== 'crypto' &&
			target.payment.status === 'succeeded'
		) {
			await reportedUnsettled(deps, target, settlement);
		}
		return {
			ok: true,
			outcome: 'ignored',
			detail: `payment ${target.payment.id} is already settled; the ${settlement.status} state this delivery reports was not applied.`
		};
	}
	if (written === 'failed') {
		// the database refused for a reason that is not a redelivery. the money may well have moved,
		// so this is worth a redelivery: the next one runs the identical batch, and the constraint
		// that refuses a duplicate is what makes repeating it safe.
		return {
			ok: false,
			reason: 'incomplete',
			detail: `the settlement of payment ${target.payment.id} could not be written.`
		};
	}

	if (recognition === null) {
		try {
			await tellDonorNothingWasCollected(deps, target, settlement);
		} catch (error) {
			await tellingFault(
				deps,
				target,
				'the email telling the donor their payment didn’t go through',
				error
			);
		}
		return {
			ok: true,
			outcome:
				paidOutByDonee(deps.provider.processor) && settlement.status === 'pending'
					? 'not_yet'
					: 'updated',
			detail: `payment ${target.payment.id} is ${settlement.status}; nothing was posted.`
		};
	}

	// the row is corrected and the books are not, which is the one outcome here that leaves a
	// person something to do. the alert goes after the batch for the same reason the receipt does.
	if (!recognition.ok) return unrecognisable(deps, target, settlement, recognition.problem);

	const settled = settledTarget(target, settlement);
	try {
		await tellPeople(deps, settled, settlement);
	} catch (error) {
		await tellingFault(deps, settled, 'the donor’s receipt and your new-gift email', error);
	}
	return {
		ok: true,
		outcome: 'posted',
		detail: `payment ${target.payment.id} settled and posted.`
	};
}

/**
 * a settled gift whose donee is the sponsor (`paidOutByDonee` in ../payments/provider.ts): the row is
 * corrected to `succeeded`, which is what counts it as raised, and nothing is posted or queued for
 * QuickBooks; its change row and its destinations' and Zaps' rows ride the same batch (`write`
 * below). the sponsor mails the receipt and the tribute notice, so staff's new-gift notice is the
 * one mail.
 *
 * the correction is guarded on the row not being settled already, so a repeat matches no row,
 * writes no change row, answers `already_posted` and tells nobody.
 */
async function settleForDonee(
	deps: SettleDeps,
	target: Target,
	settlement: Settlement
): Promise<SettleResult> {
	const written = await write(deps.db, target, settlement, 'sponsored');
	if (written === 'failed') {
		return {
			ok: false,
			reason: 'incomplete',
			detail: `the settlement of payment ${target.payment.id} could not be written.`
		};
	}
	if (written !== 'written') {
		// a dollar figure moves with every read, so only a different coin or amount of it is news
		// (`settleTarget`'s rule for a posted gift).
		if (
			settlement.arrival !== null &&
			target.payment.status === 'succeeded' &&
			(settlement.arrival.coin !== target.payment.coin ||
				settlement.arrival.coinAmount !== target.payment.coinAmount)
		) {
			await revalued(deps, target, settlement);
		}
		return {
			ok: true,
			outcome: 'already_posted',
			detail: `payment ${target.payment.id} is already settled; this event changed nothing.`
		};
	}
	if (settlement.alsoRefunded === undefined) {
		try {
			await sendSettledNotice(deps, {
				amountMinor: settlement.amountMinor,
				currency: settlement.currency,
				donorName: target.donorName,
				donorEmail: target.donorEmail,
				formName: target.formName,
				repeating: 'none',
				// the sponsor receipts the donor, and nothing here knows whether it reached them.
				receipt: 'not_sent',
				note: target.donation.note,
				tribute: projectTribute(target.donation.tributeKind, target.donation.tributeHonoree)
			});
		} catch (error) {
			await tellingFault(deps, target, 'your new-gift email', error);
		}
	}
	return {
		ok: true,
		outcome: 'updated',
		detail: `payment ${target.payment.id} settled; the sponsor took it, so nothing was posted.`
	};
}

/**
 * the refund a settlement reports beside it (`Settlement.alsoRefunded` in ../payments/provider.ts),
 * written through the one refund writer (`recordReversal` in ./reverse.ts) as the refund's own
 * notification would be, once the gift is settled here: the whole of what settled, and no fee given
 * back. the writer is its idempotency — a refund already written answers `already_posted` — so a
 * delivery that settles nothing new still posts a refund that is not in the books yet.
 *
 * only after a settlement that left the gift settled here. a write that failed is answered as it
 * was, and the redelivery that settles it posts the refund with it.
 */
async function refundCarried(
	deps: SettleDeps,
	eventId: string,
	settlement: Settlement,
	settled: SettleResult,
	notice: RefundNotice
): Promise<SettleResult> {
	const carried = settlement.alsoRefunded;
	if (carried === undefined || settlement.status !== 'succeeded' || !settled.ok) return settled;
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
		eventId,
		notice
	);
	if (!refunded.ok) return refunded;
	const outcome =
		settled.outcome === 'posted' || refunded.outcome === 'posted'
			? 'posted'
			: refunded.outcome === 'already_posted'
				? settled.outcome
				: refunded.outcome;
	return { ok: true, outcome, detail: `${settled.detail} ${refunded.detail}` };
}

/**
 * the settlement a verified delivery stated, where the read that should have settled it was refused
 * in a way a read made again answers the same — `SettlementEvent.delivered`'s rule. `pending` where
 * that settlement is one nothing is written from, and null where there is none to stand in.
 */
function fallbackFor(
	reason: PaymentFailureReason,
	delivered: Settlement | undefined
): Settlement | 'pending' | null {
	if (delivered === undefined || (reason !== 'not_found' && reason !== 'not_configured'))
		return null;
	return delivered.status === 'pending' ? 'pending' : delivered;
}

/** a verified delivery the adapter could not read into an event, told to an operator. */
async function unreadableDelivery(deps: SettleDeps, detail: string): Promise<void> {
	const processor = processorLabel(deps);
	await alert(deps, {
		headline: `An update from ${processor} couldn’t be read`,
		body:
			`${processor} sent an update this version of the app can’t read, so nothing was ` +
			'recorded. If it was about a payment, that payment may be missing from your records.',
		facts: [{ label: 'Reason', value: detail }],
		action: `In your ${processor} dashboard, find this update in the webhook log and record any payment it mentions yourself.`
	});
}

/** a transaction that could not be read, held open where the read is worth making again. */
async function unreadable(
	deps: SettleDeps,
	transaction: TransactionToSettle,
	read: PaymentFailure
): Promise<SettleResult> {
	if (isRetryable(read.reason)) return { ok: false, reason: 'incomplete', detail: read.detail };
	if (transaction.quietWhenUnreadable === true && read.reason === 'not_found') {
		return { ok: true, outcome: 'unactionable', detail: read.detail };
	}
	const processor = processorLabel(deps);
	await alert(deps, {
		headline: `A ${processor} payment couldn’t be read`,
		body:
			`${processor} reported a payment, but its details couldn’t be read, so nothing was ` +
			'recorded. If the payment went through, it’s missing from your records.',
		facts: [
			{ label: `${processor} event ID`, value: transaction.eventId },
			...(transaction.eventType === undefined
				? []
				: [{ label: `${processor} event type`, value: transaction.eventType }]),
			{ label: `${processor} payment ID`, value: transaction.providerTxnId },
			{ label: 'Reason', value: read.detail }
		],
		action: `Find this payment in your ${processor} dashboard. If it went through, record the gift yourself.`
	});
	return { ok: true, outcome: 'unactionable', detail: read.detail };
}

/**
 * a step that ran after the batch and faulted rather than answering, reported and gone no further.
 *
 * the pattern ./receipt.ts and `receiptFault` in ./collect.ts already use, here for the reason both
 * of them state it: everything below the commit rides transports that can fault, and a throw out of
 * one of them is a 500 the processor reads as "deliver this again" for three days. against a gift
 * already banked every retry answers identically, no alert fires because the throw happened in the
 * thing that alerts, and a consistently failing endpoint is one the processor eventually stops
 * delivering to — which costs the deliveries that could have been handled.
 *
 * the alert is guarded in turn because it goes out over the same transport that may be what
 * faulted. it logs its headline and facts before it reaches that transport (./delivery.ts), so the
 * sentence is in the logs either way.
 *
 * nothing here changes what the delivery answered. what was written is written and what was posted
 * is posted; a message nobody could send is the whole of what is missing, and `what` is which one.
 */
async function tellingFault(
	deps: SettleDeps,
	target: Target,
	what: string,
	error: unknown
): Promise<void> {
	try {
		await alert(deps, {
			headline: 'Emails about a payment failed to send',
			body:
				'A payment was recorded correctly, but the emails that go with it failed with an ' +
				'unexpected error. Your records are fine; the email named below may not have reached ' +
				'anyone.',
			facts: [
				{ label: 'Payment ID', value: target.payment.id },
				{ label: 'Gift ID', value: target.donation.id },
				{ label: 'Not sent', value: what },
				{ label: 'Reason', value: error instanceof Error ? error.message : String(error) }
			],
			action: `${TEST_THE_SMTP_SETTINGS}${SEND_THIS_TO_WHOEVER_SET_IT_UP}`
		});
	} catch {
		// nothing to report it to, and nothing on this path may throw.
	}
}

/** the gift a settlement belongs to, read once. */
type Target = {
	readonly payment: Payment;
	readonly donation: Donation;
	readonly donorName: string | null;
	readonly donorEmail: string | null;
	/** what an operator calls the form this came in on. null where the gift names no form. */
	readonly formName: string | null;
	/** what the cause the gift was credited to is called. null where it went to none. */
	readonly programName: string | null;
};

/**
 * the payment row a transaction names, with the gift, the donor and the form behind it.
 *
 * looked up by `(provider, provider_txn_id)`, which is `payment_provider_txn_idx` — a unique index,
 * so this is one row or none rather than a query with an ordering in it. the donation id the intent
 * carries in its metadata is not what resolves this: it is the same one row either way, and the
 * index is the lookup the database is built for.
 *
 * the form is joined rather than read afterwards, and left-joined because `donation.form_id` is
 * nullable — a gift recorded by hand belongs to no form. `form.name` and not the fund it points at:
 * the name is what an operator typed and the only thing on this path they would recognise
 * (./settled-notice.ts). it costs no round trip.
 *
 * the cause is joined the same way and for the same saving, and left-joined for the same reason —
 * `donation.program_id` is nullable, and a gift given to no cause is the ordinary one. its name is
 * what the receipt states (`ReceiptTarget.program` in ./receipt.ts).
 */
async function findTarget(
	db: Db,
	processor: ProcessorName,
	providerTxnId: string
): Promise<Target | null> {
	const [row] = await db
		.select({
			payment,
			donation,
			donorName: contact.displayName,
			donorEmail: contact.primaryEmail,
			formName: form.name,
			programName: program.name
		})
		.from(payment)
		.innerJoin(donation, eq(payment.donationId, donation.id))
		.innerJoin(contact, eq(donation.contactId, contact.id))
		.leftJoin(form, eq(donation.formId, form.id))
		.leftJoin(program, eq(donation.programId, program.id))
		.where(and(eq(payment.provider, processor), eq(payment.providerTxnId, providerTxnId)))
		.limit(1);

	return row ?? null;
}

/**
 * what a settled gift credits, or the sentence saying why the books cannot take it.
 *
 * a sentence rather than a null on the refusing side, for the reason `attribution` in ./collect.ts
 * gives: it is what reaches an operator, and "this gift cannot be posted" is only actionable if it
 * says which figure is wrong.
 */
type Recognition =
	| { readonly ok: true; readonly credits: GiftRevenue }
	| { readonly ok: false; readonly problem: string };

/**
 * the funds a gift's own lines name, in the order they were written.
 *
 * `line_total_minor` and not `quantity * unit_price_minor`: the schema declines to hold the two in
 * agreement with a `CHECK` (see `line_item` in ../db/schema.ts, where the reason is discounts and
 * rounding residuals), so the total column is the one that is authoritative about what a line came
 * to. one row per line and no coalescing of two lines that name one fund — the entry group reads
 * back against the lines it was made from, and two credits to one account is what the gift says.
 *
 * `revenue_account_id` carries `PostableAccountId` off the column itself (../db/postable.ts), so
 * this is the brand arriving intact rather than a fourth way to mint one.
 */
async function readGiftFunds(db: Db, donationId: string): Promise<RevenueShare[]> {
	return db
		.select({ accountId: lineItem.revenueAccountId, amountMinor: lineItem.lineTotalMinor })
		.from(lineItem)
		.where(eq(lineItem.donationId, donationId))
		.orderBy(lineItem.id);
}

/**
 * the credits this settlement posts, or why it posts none.
 *
 * two questions, and the settlement's own is asked first. `unpostable` (./entries.ts) names what
 * the settlement carries that the ledger will not take whatever the gift is itemized as — a currency
 * that is not three uppercase letters, a time that is not a time — and ./collect.ts asks it the same
 * way, which is what keeps one rule from being stated twice and drifting. what follows it is the
 * half only this path can fail: a gift itemized across funds whose own lines cannot account for the
 * money that moved.
 *
 * every rule on both sides is one `post()` would otherwise reach by throwing — a line worth nothing,
 * a line that is not a whole number of minor units, an entry that does not balance — and a throw on
 * this path is a 500, which the processor reads as "deliver this again" for three days against
 * figures that answer identically every time. so it is decided at the door and the sentence is what
 * an operator gets.
 *
 * the wording mirrors `problemWith` in ./record.ts and `post()`'s: minor units spelled out, the
 * offending index named. a gift refused here was very likely written by a path that is not this
 * app — `line_item_line_total_minor_check` is `>= 0`, so a zero line stores clean — and the two
 * ends reading the same way is what lets somebody match them up.
 */
async function recognitionOf(
	db: Db,
	donationId: string,
	settlement: Settlement
): Promise<Recognition> {
	const refused = unpostable(settlement);
	// before the lines are read, not only before they are built: a settlement the books cannot take
	// posts nothing whichever funds it names, so the query would be spent to reach the same answer.
	if (refused !== null) return { ok: false, problem: refused };

	const funds = await readGiftFunds(db, donationId);

	const [first, ...rest] = funds;
	if (first === undefined) {
		return {
			ok: false,
			problem: `donation ${donationId} has no line items, and a line is what says which fund a gift posts to.`
		};
	}

	// valued at what arrived, the one line is restated to the settlement in `write` below; a second
	// line would need a split of the difference nobody chose.
	if (settlement.arrival !== null) {
		if (rest.length > 0) {
			return {
				ok: false,
				problem: `donation ${donationId} has ${funds.length} line items and settled at the value of what arrived, so no line says which fund takes the difference from what was asked.`
			};
		}
		return {
			ok: true,
			credits: [{ accountId: first.accountId, amountMinor: settlement.amountMinor }]
		};
	}

	let sum = 0;
	for (const [i, share] of funds.entries()) {
		if (!Number.isSafeInteger(share.amountMinor) || share.amountMinor <= 0) {
			return {
				ok: false,
				problem: `lines[${i}] is worth ${share.amountMinor}, which is not a positive whole number of minor units. a line records a positive part of the gift.`
			};
		}
		sum += share.amountMinor;
	}

	if (sum !== settlement.amountMinor) {
		return {
			ok: false,
			problem: `the gift's lines add up to ${sum} and ${settlement.amountMinor} was settled (minor units), so the lines do not say which fund gave up the difference.`
		};
	}

	return { ok: true, credits: [first, ...rest] };
}

/**
 * the correction, the postings and the rows they owe QuickBooks and every listening Zap and
 * destination, in one `batch()`.
 *
 * one statement per row and never a multi-row `INSERT` — D1 caps a query at 100 bound parameters
 * (https://developers.cloudflare.com/d1/platform/limits/) — and one commit, because a payment
 * corrected without its posting, or a posting without its correction, is a state nothing in the
 * schema detects.
 *
 * `credits` is null where nothing is posted at all: a transaction that did not succeed, a settled
 * one carrying figures the ledger will not take, and a settled one whose lines cannot account for
 * it. the correction still runs, alone, on a row not already settled — what the processor reports
 * about the rail and the time is a fact whatever the books do with it, and a row left saying
 * `pending` is a second thing for an operator to fix by hand. a row already settled with nothing
 * to post is left as the delivery that settled it wrote it, and the answer is `unchanged`. the
 * correction runs on exactly what was reported, though, which is why every column below but the
 * status is conditional: a column the processor said nothing usable about is left standing rather
 * than written with a guess or with a value the table will not hold.
 *
 * `credits` is `'sponsored'` for a settled gift the sponsor took (`settleForDonee` above): the
 * correction is guarded the same way, and it carries the gift's change row and the rows its
 * destinations and Zaps are owed (`settledGiftEvents` in ../books/writes.ts) instead of postings.
 */
async function write(
	db: Db,
	target: Target,
	settlement: Settlement,
	credits: GiftRevenue | 'sponsored' | null
): Promise<'written' | 'unchanged' | 'already_posted' | 'failed'> {
	const row = target.payment;
	const posts = credits !== null && credits !== 'sponsored';
	// a `succeeded` payment is never walked back, on any rail (the header says why), and one settled
	// with nothing to post is corrected once: the delivery whose correction moved it is the one that
	// tells an operator the books could not take it. the guard is in the statement, so no read taken
	// beforehand decides it.
	const correcting =
		settlement.status === 'succeeded' && posts
			? eq(payment.id, row.id)
			: and(eq(payment.id, row.id), ne(payment.status, 'succeeded'));
	const correction = db
		.update(payment)
		.set({
			status: settlement.status,
			// only where the processor named a rail. `payment.method` is NOT NULL, and a settled
			// rail this schema does not model reads null on the port rather than being coerced —
			// so the quoted rail is left standing rather than overwritten with a guess.
			...(settlement.method === null ? {} : { method: settlement.method }),
			// and only where the time it reported is one. `payment.occurred_at` is NOT NULL and
			// the column is `timestamp_ms`, so an Invalid Date is written as `getTime()`'s NaN,
			// binds NULL and the database refuses the whole batch with SQLITE_CONSTRAINT_NOTNULL — which
			// would fail the one answer such a settlement has left and hold the delivery open for
			// three days. `unpostable` in ./entries.ts is what tells an operator there is no time
			// to post it under; here the quoted one is simply left standing.
			...(Number.isNaN(settlement.occurredAt.getTime())
				? {}
				: { occurredAt: settlement.occurredAt }),
			// fills a row written without one and never replaces one: the first a gift showed is the
			// one staff may already have matched it by.
			...(settlement.reference === undefined
				? {}
				: {
						providerReference: sql`coalesce(${payment.providerReference}, ${settlement.reference})`
					})
		})
		.where(correcting)
		.returning({ id: payment.id });
	const changing = credits === 'sponsored' ? sponsoredChange(db, row.id) : null;
	const writes: Writes = changing === null ? [correction] : [changing, correction];

	if (posts) {
		if (settlement.arrival !== null) writes.push(...restatement(db, target, settlement));
		const gift = { paymentId: row.id, donationId: row.donationId, revenue: credits };
		writes.push(
			...settledGiftWrites(db, {
				charge: chargeEntry(gift, settlement),
				fee: feeEntry(gift, settlement),
				contactId: target.donation.contactId
			})
		);
	} else if (credits === 'sponsored' && row.status !== 'succeeded') {
		// a coin gift valued at what arrived is restated to it, as a posted one is: the sponsor restated
		// the parts to the arrival, and the gift's recorded figures follow them. it carries no guard of
		// its own either, for the reason the rows below do not.
		if (settlement.arrival !== null) writes.push(...restatement(db, target, settlement));
		// the correction's guard decides it and the change row, but these rows carry no guard of their
		// own, so a delivery that read the row settled leaves them out. two deliveries racing from a
		// pending read both queue them, and each delivery table's conflict key drops the second's.
		writes.push(
			...settledGiftEvents(db, { paymentId: row.id, contactId: target.donation.contactId })
		);
	}

	const committed = await commit(db, writes);
	if (typeof committed === 'string') return committed;
	// the correction's own rows: none is a guarded row that was already settled.
	const corrected = committed[changing === null ? 0 : 1];
	return Array.isArray(corrected) && corrected.length === 0 ? 'unchanged' : 'written';
}

/**
 * the `gift_change` row for a settling the sponsor took (`giftChange` in ../db/schema.ts): such a
 * gift posts no income, so nothing else in the batch moves its change time for the read API's
 * `updated_since`. it runs before the correction and matches `paymentId` while the row is not yet
 * `succeeded`, the guard `write`'s `correcting` holds for a settling that posts nothing, so it lands
 * exactly when the correction will move the row, and a repeat of the delivery, which `write`
 * answers `unchanged`, writes no second one. after the correction the guard would match nothing,
 * since the row is `succeeded` by then. `at` is the server's clock, as the other streams the walk
 * reads are.
 */
function sponsoredChange(db: Db, paymentId: string): BatchItem<'sqlite'> {
	return db.insert(giftChange).select(
		db
			.select({
				paymentId: payment.id,
				at: sql<number>`${Date.now()}`.as('at')
			})
			.from(payment)
			.where(and(eq(payment.id, paymentId), ne(payment.status, 'succeeded')))
	);
}

/**
 * the gift as it reads once a settlement valued at what arrived is written: the total, the covered
 * fee and the payment's amount at the settlement's value, and the coin that arrived.
 *
 * what arrived splits between gift and covered fee in the ratio the donor was quoted, rounded to the
 * nearest cent, so a donor who sent less covered proportionally less. every other settlement leaves
 * the gift as the quote wrote it.
 */
function settledTarget(target: Target, settlement: Settlement): Target {
	const arrival = settlement.arrival;
	if (arrival === null) return target;
	const { donation: gift, payment: row } = target;
	const feeMinor =
		gift.totalMinor > 0
			? Math.round((settlement.amountMinor * gift.feeMinor) / gift.totalMinor)
			: 0;
	return {
		...target,
		donation: { ...gift, totalMinor: settlement.amountMinor, feeMinor },
		payment: {
			...row,
			amountMinor: settlement.amountMinor,
			coin: arrival.coin,
			coinAmount: arrival.coinAmount,
			coinNetwork: networkOf(row, arrival.coin)
		}
	};
}

/**
 * the network a coin that arrived travelled on, as the payment it arrived against records it.
 *
 * a network belongs to the coin it was written with, so a deposit in another coin names none.
 */
function networkOf(recorded: Pick<Payment, 'coin' | 'coinNetwork'>, coin: string): string | null {
	return recorded.coin === coin ? recorded.coinNetwork : null;
}

/**
 * the statements that restate a gift to what arrived, for the same `batch()` as its posting.
 *
 * the gift's total, its covered fee, its one line and the payment's amount all move together:
 * a line left at the asked figure against a posting at another puts the gift's own record and the
 * books at odds. a redelivery valued at a drifted estimate is refused by `entry_group_source_idx`
 * with the rest of the batch, so the first posting's figures stand.
 */
function restatement(db: Db, target: Target, settlement: Settlement): BatchItem<'sqlite'>[] {
	const { donation: gift, payment: row } = settledTarget(target, settlement);
	return [
		db
			.update(donation)
			.set({ totalMinor: gift.totalMinor, feeMinor: gift.feeMinor })
			.where(eq(donation.id, gift.id)),
		db
			.update(lineItem)
			.set({ unitPriceMinor: gift.totalMinor, lineTotalMinor: gift.totalMinor })
			.where(eq(lineItem.donationId, gift.id)),
		db
			.update(payment)
			.set({
				amountMinor: row.amountMinor,
				coin: row.coin,
				coinAmount: row.coinAmount,
				coinNetwork: row.coinNetwork
			})
			.where(eq(payment.id, row.id))
	];
}

/**
 * the coin and amount a settled crypto payment received, as its receipt prints them, or null.
 *
 * the coin is named off the list the donor picked it from (`SettleDeps.payableCoins`). a coin that
 * list does not hold — enabled since it was cached, or a deposit in a coin nobody picked — is named
 * by its code uppercased, as `coinAsShown` in ./quote.ts names it, and so is every coin when the list
 * cannot be read.
 */
async function cryptoReceived(deps: SettleDeps, row: Payment): Promise<CryptoReceived | null> {
	if (row.coin === null || row.coinAmount === null) return null;
	let coins: readonly PayableCoin[] | null = null;
	try {
		coins = deps.payableCoins === undefined ? null : await deps.payableCoins();
	} catch {
		// a name is the one thing a failed list read costs; the receipt still goes.
	}
	const listed = coins?.find((coin) => coin.coin === row.coin);
	return { coinName: listed?.name ?? row.coin.toUpperCase(), coinAmount: row.coinAmount };
}

/**
 * a settled gift the books could not take, whichever half of the door refused it.
 *
 * two things reach it and they are one event from an operator's chair: a settlement carrying figures
 * the ledger will not hold (`unpostable` in ./entries.ts) and a gift whose own lines cannot account
 * for the money that moved (`recognitionOf` above). both mean money moved, nothing was posted, and a
 * sentence naming the offending figure is the whole of what a person has to go on — so they are told
 * and answered alike, and the `Problem` fact is what tells them apart.
 *
 * answered 200 with an alert rather than held open, on the same reasoning `unmatched` below is
 * written from: the same figures arrive on every redelivery, so a 5xx is three days of retries
 * ending exactly here and it puts this endpoint into the processor's failing state, which endangers
 * the deliveries that can be handled.
 *
 * the payment row is corrected before this runs, and that is deliberate rather than incidental:
 * what the processor reports about the rail and the state is a fact whatever the books do with it,
 * and a row still saying `pending` against money that moved is a second thing for the same person to
 * fix by hand. `write` above states which columns a settlement this defective can actually correct.
 *
 * `unactionable` rather than an outcome of its own, because it is the word the other half already
 * answers this with — a collection whose figures the ledger will not take is `unactionable` in
 * ./collect.ts — and the two halves answering one vocabulary is what ./delivery.ts exists for.
 *
 * no receipt goes with it. the donor is receipted for a gift that is in the books and this one is
 * not, so `donation.receipt_sent_at` stays null and the gift stays on the unreceipted list, which
 * is exactly the backlog ../email/receipt.ts describes.
 */
async function unrecognisable(
	deps: SettleDeps,
	target: Target,
	settlement: Settlement,
	problem: string
): Promise<SettleResult> {
	const processor = processorLabel(deps);
	await alert(deps, {
		headline: 'A gift came in but wasn’t recorded',
		body:
			`A ${processor} payment went through, but it wasn’t added to your records: either ` +
			`${processor}’s figures can’t be recorded, or the gift’s breakdown doesn’t add up to the ` +
			`money received. The payment was updated with what ${processor} reported. No receipt was ` +
			'sent.',
		facts: [
			{ label: 'Payment ID', value: target.payment.id },
			{ label: 'Gift ID', value: target.donation.id },
			{ label: `${processor} payment ID`, value: settlement.providerTxnId },
			{ label: 'Amount', value: alertMoney(settlement.amountMinor, settlement.currency) },
			{ label: 'Why it wasn’t recorded', value: problem }
		],
		action:
			`Find the gift on Gifts in your dashboard, compare it with the payment in your ${processor} ` +
			'dashboard, and record it on the Books page.'
	});

	return {
		ok: true,
		outcome: 'unactionable',
		detail: `payment ${target.payment.id} settled and was not posted: ${problem}`
	};
}

/**
 * whether any attempt on this gift has succeeded.
 *
 * a read that only ever decides whether to send a message — never what is posted, never what is
 * written — which is why it is a plain read-then-decide rather than the atomic read-then-write
 * CLAUDE.md bans. the worst a lost race costs is a message a donor did not need, or one they
 * needed and did not get, and the same read is what a later delivery repeats.
 *
 * every row on the gift, not this settlement's: a donor who retried is the case it exists for.
 */
async function somethingWasCollected(db: Db, donationId: string): Promise<boolean> {
	const [row] = await db
		.select({ id: payment.id })
		.from(payment)
		.where(and(eq(payment.donationId, donationId), eq(payment.status, 'succeeded')))
		.limit(1);

	return row !== undefined;
}

/**
 * whether a donor could have learned this failure any way other than by being written to.
 *
 * the rail is what answers it, and the answer is a property of when the rail fails rather than of
 * how it fails:
 *
 *   ach    — the debit is refused days after the donor closed the tab. nothing was ever on screen
 *            and there is nobody left to show it to, so a message is the only way they find out.
 *   card   — the decline happens while the donor is watching, and the form shows it. a message
 *            arriving afterwards contradicts the retry that succeeded, and tells somebody who
 *            already gave that they did not.
 *   paypal — refused in the processor's window while the donor watches, and refused days later
 *            when a delayed funding source is declined. one rail fails at both times and the row
 *            cannot say which, so it is written as ach is: a message to somebody who already saw
 *            the failure is the cheaper mistake than silence on a gift they believe they made.
 *   venmo  — the balance transfer is instant and the donor is still in that window when it is
 *            refused, so it fails the way card does.
 *   daf    — a grant the fund cancels reads cancelled on the gift and sends the donor nothing:
 *            they were already told the grant request was sent and that it comes from their fund.
 *   crypto — an address nothing reached before it expired is a gift not given, and nobody is
 *            written to: the donor was the one who did not send.
 *   cash,
 *   check,
 *   stock,
 *   ira_qcd — staff entry: there is no donor session, no processor and no attempt the donor made.
 *            a failure here is a correction to a record, and the person who typed it is the person
 *            who fixes it. a stock or IRA (QCD) payment is written only by Mark received.
 *
 * a rail added to `PAYMENT_METHODS` in ../db/schema.ts lands on the `default`-free switch below
 * and stops the type check, which is the point of writing it as one: whether a new rail's failure
 * reaches the donor on screen is a decision, not something to inherit by falling through.
 */
export function failureIsNewsToTheDonor(rail: PaymentMethod): boolean {
	switch (rail) {
		case 'ach':
		case 'paypal':
			return true;
		case 'card':
		case 'venmo':
		case 'daf':
		case 'crypto':
		case 'cash':
		case 'check':
		case 'stock':
		case 'ira_qcd':
			return false;
	}
}

/**
 * the donor's "we could not collect your gift", where the donor could not have learned it any
 * other way.
 *
 * after the batch, like the receipt, and its failure is reported rather than raised — the header's
 * rule about mail never changing the answer to a delivery covers this message exactly as it covers
 * that one.
 */
async function tellDonorNothingWasCollected(
	deps: SettleDeps,
	target: Target,
	settlement: Settlement
): Promise<void> {
	// the settled status, never `recognition === null`. that arm is "nothing was posted", which is
	// also every live payment — an ACH debit on its way, one awaiting the donor's action, one still
	// being processed — and a donor told a gift failed while their bank is still working on it has
	// been told something untrue.
	if (settlement.status !== 'failed' && settlement.status !== 'cancelled') return;
	if (!failureIsNewsToTheDonor(settlement.method ?? target.payment.method)) return;
	// whether this delivery is the one that ended the attempt, read off the row as it stood before
	// the correction above. deliveries repeat for three days and nothing is posted on this path, so
	// the unique index that makes a second receipt impossible has nothing to refuse here — a row
	// already terminal is a donor already written to.
	if (target.payment.status === 'failed' || target.payment.status === 'cancelled') return;
	if (target.donorEmail === null) return;
	// last, because it is the only question here that costs a query. a donor who retried and gave
	// must never be told the gift failed, and the two attempts arrive in whatever order the
	// processor sends them — so this is asked of the rows as they stand now rather than of the one
	// this delivery is about.
	if (await somethingWasCollected(deps.db, target.donation.id)) return;

	const rendered = await renderUncollectedNotice({
		org: await readOrgProfile(deps.db),
		donorName: target.donorName,
		// the attempt's own amount, not the gift's total: it is the payment that failed, and it is
		// the figure the donor agreed to and was not charged.
		amountMinor: target.payment.amountMinor,
		currency: target.payment.currency
	});

	if (!rendered.ok) {
		await alert(deps, {
			headline: 'A donor wasn’t told their payment failed',
			body:
				'A donor’s payment didn’t go through, and the email telling them couldn’t be prepared. ' +
				'No money was taken and your records are fine, but the donor may think they gave.',
			facts: [
				{ label: 'Payment ID', value: target.payment.id },
				{ label: 'Gift ID', value: target.donation.id },
				{ label: 'Reason', value: rendered.detail }
			],
			action: `${FILL_IN_ORG_DETAILS}${NO_RESEND}`
		});
		return;
	}

	const sent = await deps.email.send({ to: target.donorEmail, ...rendered.message });
	if (!sent.ok) {
		await alert(deps, {
			headline: 'A donor wasn’t told their payment failed',
			body:
				'A donor’s payment didn’t go through, and the email telling them failed to send. No ' +
				'money was taken and your records are fine, but the donor may think they gave.',
			facts: [
				{ label: 'Payment ID', value: target.payment.id },
				{ label: 'Gift ID', value: target.donation.id },
				{ label: 'What went wrong', value: sent.detail },
				{ label: 'May have been delivered anyway', value: sent.indeterminate ? 'yes' : 'no' },
				{ label: 'Error code', value: sent.reason }
			],
			action: `${TEST_THE_SMTP_SETTINGS}${NO_RESEND}`
		});
	}
}

/**
 * a verified settlement this deployment has no payment row for.
 *
 * answered 200 rather than 5xx, and the reasoning is what makes it a decision rather than a shrug.
 * nothing a redelivery does can make the row appear: on this path a `payment` row is written when
 * the quote is minted or never, and no delivery reaching here fills one in later. so a 5xx is three
 * days of retries ending exactly here, and it also puts this endpoint into the processor's failing
 * state — which endangers the deliveries that can be handled.
 *
 * the alert is therefore the whole answer, and it names the transaction so a person can find it in
 * the processor's own dashboard. it carries the donation id the intent was minted with, which is
 * what `DONATION_METADATA_KEY` in ../payments/provider.ts buys here — and by the time this is
 * reached the intent is known to carry one, because a transaction naming no gift is answered
 * `unnamed` above whatever row it matches.
 */
async function unmatched(
	deps: SettleDeps,
	eventId: string,
	settlement: Settlement
): Promise<SettleResult> {
	const named = settlement.metadata[DONATION_METADATA_KEY] ?? '';
	const processor = processorLabel(deps);
	await alert(deps, {
		headline: `A ${processor} payment doesn’t match any gift`,
		body:
			`${processor} reported a payment that doesn’t match any gift in your records, so nothing ` +
			'was recorded. If it went through, money came in that your records don’t show.',
		facts: [
			{ label: `${processor} event ID`, value: eventId },
			{ label: `${processor} payment ID`, value: settlement.providerTxnId },
			{ label: 'Status', value: settlement.status },
			{ label: 'Amount', value: alertMoney(settlement.amountMinor, settlement.currency) },
			{ label: 'Gift ID it names', value: named }
		],
		action: `Find this payment in your ${processor} dashboard. If it went through, record the gift yourself.`
	});

	return {
		ok: true,
		outcome: 'unmatched',
		detail: `no payment row for ${settlement.providerTxnId}; an alert was sent.`
	};
}

/**
 * a payment valued at what arrived, reported again as a different coin or amount of it than the one
 * posted.
 *
 * nothing is posted: the books hold the first figure, refused a second time by
 * `entry_group_source_idx`.
 */
async function revalued(deps: SettleDeps, target: Target, settlement: Settlement): Promise<void> {
	const processor = processorLabel(deps);
	await alert(deps, {
		headline: `${processor} changed the amount received for a crypto gift`,
		body:
			`${processor} reported a crypto gift again with a different amount received. Nothing was ` +
			'changed: your records keep the first amount.',
		facts: [
			{ label: 'Payment ID', value: target.payment.id },
			{ label: 'Gift ID', value: target.donation.id },
			{ label: `${processor} payment ID`, value: settlement.providerTxnId },
			{
				label: 'Recorded as',
				value: `${target.payment.coinAmount ?? ''} ${target.payment.coin ?? ''}, ${alertMoney(target.payment.amountMinor, target.payment.currency)}`
			},
			{
				label: 'Now reported as',
				value: `${settlement.arrival?.coinAmount ?? ''} ${settlement.arrival?.coin ?? ''}, ${alertMoney(settlement.amountMinor, settlement.currency)}`
			}
		],
		action:
			`Compare the payment in your ${processor} dashboard with the gift on Gifts in your dashboard. ` +
			'If the recorded amount is wrong, post a correction on the Books page.'
	});
}

/** a settled payment a fresh read reports unsettled, told to an operator and changing nothing. */
async function reportedUnsettled(
	deps: SettleDeps,
	target: Target,
	settlement: Settlement
): Promise<void> {
	const processor = processorLabel(deps);
	await alert(deps, {
		headline: `${processor} changed the status of a completed payment`,
		body:
			`A payment recorded as complete is now reported by ${processor} as ${settlement.status}. ` +
			'Nothing was changed: it still counts as received until you correct it.',
		facts: [
			{ label: 'Payment ID', value: target.payment.id },
			{ label: 'Gift ID', value: target.donation.id },
			{ label: `${processor} payment ID`, value: settlement.providerTxnId },
			{ label: 'Now reported as', value: settlement.status },
			{
				label: 'Recorded amount',
				value: alertMoney(target.payment.amountMinor, target.payment.currency)
			}
		],
		action:
			`Check the payment in your ${processor} dashboard. If the money went back, post a ` +
			'correction for it on the Books page.'
	});
}

/**
 * a repeat deposit: money sent again to an address whose payment already settled, recorded as a gift
 * of its own.
 *
 * nothing was authorized for it, so no row waits for it and it is inserted whole — the donation, its
 * one line, its employer match row, a payment pointing at the first one
 * (`payment.parent_payment_id`), the postings and the queue row they owe QuickBooks, in one `batch()`. the donor, the form, the cause, the fund and the
 * dedication are the first gift's; the date is the day it arrived, and no covered fee is recorded because none was quoted. nobody the
 * donor named is told again: the notify columns stay null, as `chargeWrites` in ./collect.ts leaves
 * them. the first gift is read and never written.
 *
 * the first payment is found by its own transaction id, which is what the deposit names. one not here
 * never will be — its row is written before its address exists — so it is answered as `unmatched`
 * is, with an alert, rather than held open for redeliveries that end the same way. a redelivery is
 * `payment_provider_txn_idx` refusing the insert, so the batch is its own idempotency.
 */
async function recordRepeatDeposit(
	deps: SettleDeps,
	eventId: string,
	settlement: Settlement,
	repeatOf: string
): Promise<SettleResult> {
	const processor = deps.provider.processor;
	const first = await findTarget(deps.db, processor, repeatOf);
	if (first === null) return unmatchedDeposit(deps, eventId, settlement, repeatOf);
	const [fund] = await readGiftFunds(deps.db, first.donation.id);
	const refused =
		unpostable(settlement) ??
		(fund === undefined
			? `donation ${first.donation.id} has no line items, so no fund says where a deposit to its address posts.`
			: null);
	if (refused !== null || fund === undefined) {
		return unrecordedDeposit(deps, first, settlement, refused ?? '');
	}

	const donationId = uuidv7();
	const paymentId = uuidv7();
	const dedication = projectTribute(first.donation.tributeKind, first.donation.tributeHonoree);
	const coin = settlement.arrival?.coin ?? null;
	const gift = {
		paymentId,
		donationId,
		revenue: [{ accountId: fund.accountId, amountMinor: settlement.amountMinor }] as const
	};
	const written = await commit(deps.db, [
		deps.db.insert(donation).values({
			id: donationId,
			contactId: first.donation.contactId,
			totalMinor: settlement.amountMinor,
			currency: settlement.currency,
			feeMinor: 0,
			receivedAt: settlement.occurredAt,
			formId: first.donation.formId,
			origin: null,
			tributeKind: dedication?.kind ?? null,
			tributeHonoree: dedication?.honoree ?? null,
			programId: first.donation.programId,
			supporterPageId: supporterPageCountingOf(first.donation.formId, settlement.occurredAt)
		}),
		deps.db.insert(lineItem).values({
			id: uuidv7(),
			donationId,
			label: 'Donation',
			revenueAccountId: fund.accountId,
			unitPriceMinor: settlement.amountMinor,
			lineTotalMinor: settlement.amountMinor
		}),
		deps.db.insert(payment).values({
			id: paymentId,
			donationId,
			amountMinor: settlement.amountMinor,
			currency: settlement.currency,
			direction: 'inbound',
			method: settlement.method ?? first.payment.method,
			status: 'succeeded',
			provider: processor,
			providerTxnId: settlement.providerTxnId,
			occurredAt: settlement.occurredAt,
			coin,
			coinNetwork: coin === null ? null : networkOf(first.payment, coin),
			coinAmount: settlement.arrival?.coinAmount ?? null,
			parentPaymentId: first.payment.id
		}),
		giftMatchInsert(deps.db, donationId),
		// a deposit to a gift the sponsor took posts nothing, as its first one did.
		...(paidOutByDonee(processor)
			? sponsoredGiftWrites(deps.db, { paymentId, contactId: first.donation.contactId })
			: settledGiftWrites(deps.db, {
					charge: chargeEntry(gift, settlement),
					fee: feeEntry(gift, settlement),
					contactId: first.donation.contactId
				}))
	]);
	if (written === 'already_posted') {
		return {
			ok: true,
			outcome: 'already_posted',
			detail: `repeat deposit ${settlement.providerTxnId} is already in the books; this delivery changed nothing.`
		};
	}
	if (written === 'failed') {
		return {
			ok: false,
			reason: 'incomplete',
			detail: `repeat deposit ${settlement.providerTxnId} could not be written.`
		};
	}

	// the row just written, read back with the donor and form the receipt and notice address.
	const target = await findTarget(deps.db, processor, settlement.providerTxnId);
	if (target !== null && paidOutByDonee(processor)) {
		// the sponsor mails the receipt for a gift it took, so staff's notice is the one mail, and none
		// where the same read reports the deposit sent back (`settleForDonee`'s rule).
		try {
			if (settlement.alsoRefunded === undefined) {
				await sendSettledNotice(deps, {
					amountMinor: settlement.amountMinor,
					currency: settlement.currency,
					donorName: target.donorName,
					donorEmail: target.donorEmail,
					formName: target.formName,
					repeating: 'none',
					receipt: 'not_sent',
					note: target.donation.note,
					tribute: projectTribute(target.donation.tributeKind, target.donation.tributeHonoree)
				});
			}
		} catch (error) {
			await tellingFault(deps, target, 'your new-gift email', error);
		}
	} else if (target !== null) {
		try {
			await tellPeople(deps, target, settlement);
		} catch (error) {
			await tellingFault(deps, target, 'the donor’s receipt and your new-gift email', error);
		}
	}
	return {
		ok: true,
		outcome: 'posted',
		detail: paidOutByDonee(processor)
			? `repeat deposit ${settlement.providerTxnId} recorded as donation ${donationId}; the sponsor took it, so nothing was posted.`
			: `repeat deposit ${settlement.providerTxnId} recorded as donation ${donationId} and posted.`
	};
}

/** a repeat deposit to the address of a payment this deployment has no row for. */
async function unmatchedDeposit(
	deps: SettleDeps,
	eventId: string,
	settlement: Settlement,
	repeatOf: string
): Promise<SettleResult> {
	const processor = processorLabel(deps);
	await alert(deps, {
		headline: 'Crypto arrived for a payment that isn’t in your records',
		body:
			'Someone sent crypto to the address of an earlier payment that isn’t in your records, so ' +
			'nothing was recorded. The money came in, but your records don’t show it.',
		facts: [
			{ label: `${processor} event ID`, value: eventId },
			{ label: `${processor} payment ID`, value: settlement.providerTxnId },
			{ label: 'Sent to the address of payment', value: repeatOf },
			{
				label: 'Received',
				value: `${settlement.arrival?.coinAmount ?? ''} ${settlement.arrival?.coin ?? ''}`
			},
			{ label: 'Amount', value: alertMoney(settlement.amountMinor, settlement.currency) }
		],
		action: `Find both payments in your ${processor} dashboard and record the gift yourself.`
	});
	return {
		ok: true,
		outcome: 'unmatched',
		detail: `repeat deposit ${settlement.providerTxnId} was sent to the address of payment ${repeatOf}, which has no payment row here; an alert was sent.`
	};
}

/** a repeat deposit the books could not take: nothing written, and an operator told. */
async function unrecordedDeposit(
	deps: SettleDeps,
	first: Target,
	settlement: Settlement,
	problem: string
): Promise<SettleResult> {
	const processor = processorLabel(deps);
	await alert(deps, {
		headline: 'A second crypto payment came in but wasn’t recorded',
		body:
			'Someone sent crypto again to the address of a gift they’d already given, and the new ' +
			'payment couldn’t be recorded. The money came in, but your records don’t show it.',
		facts: [
			{ label: 'First gift ID', value: first.donation.id },
			{ label: `${processor} payment ID`, value: settlement.providerTxnId },
			{ label: 'Amount', value: alertMoney(settlement.amountMinor, settlement.currency) },
			{ label: 'Why it wasn’t recorded', value: problem }
		],
		action: `Find this payment in your ${processor} dashboard and record the gift yourself.`
	});
	return {
		ok: true,
		outcome: 'unactionable',
		detail: `repeat deposit ${settlement.providerTxnId} was not recorded: ${problem}`
	};
}

/**
 * the receipt, the organisation's notice, and — where something needs saying — the alert, after the
 * books are committed.
 *
 * every failure here is reported and none of them changes the answer to the delivery. see the
 * header: a redelivery driven by a mail fault re-sends the mail and posts nothing, because the
 * posting is refused by the constraint — which is a donor receipted twice for one gift.
 *
 * the receipt is first and the notice second, which is the order they matter in: the donor is
 * waiting for a document and the organisation is being told something it has to act on nothing
 * about. neither is sent twice for one gift, and no guard here is what stops it — a second delivery
 * is refused by `entry_group_source_idx` and answered `already_posted` above, before this runs.
 */
async function tellPeople(deps: SettleDeps, target: Target, settlement: Settlement): Promise<void> {
	// a gift the same read reports sent back (`refundCarried` writes the refund) is no gift to thank
	// anybody for, and nobody is told of it: not the donor, not the person they named, not the
	// organisation, and no operator is asked to post the fee of a gift that no longer stands.
	if (settlement.alsoRefunded !== undefined) return;

	if (settlement.feeMinor === null) {
		// a figure that is genuinely absent rather than one this delivery arrived ahead of, and each
		// adapter earns that for its own processor: ../payments/stripe.ts asks again inside the
		// delivery and refuses it while the figure is still coming, and PayPal publishes the fee on
		// the capture that carries it (`feeOf` in ../payments/paypal.ts), so a completed capture has
		// it in the same answer. so this alert is no guess at a race.
		const processor = processorLabel(deps);
		await alert(deps, {
			headline: `A gift was recorded without its ${processor} fee`,
			body:
				`A gift was recorded at its full amount, but ${processor} didn’t report the fee it took ` +
				'in the gift’s currency. Until you add the fee, Undeposited Funds shows more than ' +
				'you’ll actually receive.',
			facts: [
				{ label: 'Payment ID', value: target.payment.id },
				{ label: 'Gift ID', value: target.donation.id },
				{ label: `${processor} payment ID`, value: settlement.providerTxnId }
			],
			action: missingFeeCorrection(processor)
		});
	}

	// a donor-advised fund gift was deducted when the donor funded their account, so the grant gets
	// a thank-you in place of a receipt, stamped on the same column (./receipt.ts).
	const rail = settlement.method ?? target.payment.method;
	const receipt =
		rail === 'daf'
			? await sendGrantReceived(deps, {
					donationId: target.donation.id,
					donorName: target.donorName,
					donorEmail: target.donorEmail,
					// the gift portion, never the grant total with a covered fee in it.
					amountMinor: target.donation.totalMinor - target.donation.feeMinor,
					currency: target.donation.currency,
					tribute: projectTribute(target.donation.tributeKind, target.donation.tributeHonoree)
				})
			: await sendReceipt(deps, {
					donationId: target.donation.id,
					donorName: target.donorName,
					donorEmail: target.donorEmail,
					contribution: {
						totalMinor: target.donation.totalMinor,
						nonDeductibleMinor: target.donation.nonDeductibleMinor,
						// the fee the donor was quoted and agreed to, off the gift's own row — never
						// `settlement.feeMinor`, which is what the processor took and reaches this file a few
						// lines above. the receipt states what the donor pressed; ./entries.ts is where the two
						// figures are kept apart on the ledger's side.
						coveredFeeMinor: target.donation.feeMinor,
						currency: target.donation.currency,
						receivedAt: target.donation.receivedAt
					},
					// off the gift's own two columns, narrowed rather than passed through: `tribute_kind` has no
					// CHECK and cannot be given one, so `projectTribute` (../../donations/tributes.ts) is what
					// decides whether what is stored is a dedication at all. the two columns naming who to tell
					// stay where they are — this document goes to the donor.
					tribute: projectTribute(target.donation.tributeKind, target.donation.tributeHonoree),
					// the cause's name, joined with the gift rather than looked up here: a receipt is
					// reproducible from what is on it, and a pointer is not something a donor reads.
					program: target.programName,
					crypto: await cryptoReceived(deps, target.payment)
				});

	// the person the donor asked us to tell, after the donor's own receipt and before the
	// organisation's notice. it decides for itself whether there is anybody to tell and stamps its
	// own column; what it answers is not read, because nothing here has anything to add to it.
	await sendTributeNotice(deps, {
		donationId: target.donation.id,
		donorName: target.donorName,
		tributeKind: target.donation.tributeKind,
		tributeHonoree: target.donation.tributeHonoree,
		notifyName: target.donation.tributeNotifyName,
		notifyEmail: target.donation.tributeNotifyEmail
	});

	await sendSettledNotice(deps, {
		// what settled, not what the gift's row says it came to: this message is about money that
		// moved, and a partial capture that reached here is one the lines already accounted for.
		amountMinor: settlement.amountMinor,
		currency: settlement.currency,
		donorName: target.donorName,
		donorEmail: target.donorEmail,
		formName: target.formName,
		// a one-off gift. a commitment's collections are ./collect.ts's, and only the one that opens
		// it is announced.
		repeating: 'none',
		// what the receipt above actually did, so the notice states it rather than working it out
		// from the same address a second time.
		receipt,
		note: target.donation.note,
		// the same narrowing the receipt is handed, off the same two columns.
		tribute: projectTribute(target.donation.tributeKind, target.donation.tributeHonoree)
	});
}
