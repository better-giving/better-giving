import { uuidv7 } from 'uuidv7';
import type { InHandMethod } from '../../donations/methods';
import { FORM_CURRENCY } from '../../forms/amounts';
import type { Benefit } from '../../forms/benefit';
import { settledGiftWrites, type Writes } from '../books/writes';
import type { ParsedContact } from '../contacts/contact-input';
import { donationRevenueAccount } from '../db/accounts';
import type { Db } from '../db/client';
import { sqliteResultCode } from '../db/rejection';
import {
	donation,
	lineItem,
	payment,
	type NewDonation,
	type NewLineItem,
	type NewPayment,
	type PledgeMethod
} from '../db/schema';
import type { Posting } from '../ledger/posting';
import { giftMatchInsert } from '../matching/match';
import { type ResolvedDonor, resolveDonor } from './donor';
import type { RecordedGift } from './queries';
import { receivedInHandEntry } from './entries';
import { benefitColumns, type GiftPart, giftParts } from './gift-parts';

// a gift an operator enters by hand — cash or a cheque that arrived in an envelope — written whole:
// the donor where they are new, the gift, its lines, a settled payment and its entry in the books,
// in one `batch()`.
//
// a sibling of ./record.ts rather than a caller of it. `recordDonation` writes what a processor has
// only promised — a form, a transaction id, a `pending` attempt, and nothing in the books — and every
// one of those is wrong here. this money is already in hand, so the payment is written `succeeded`
// and the gift posts in the same commit that records it.
//
// the payment row is what makes the gift true everywhere else. `projectStatus`, `readGiftsByMonth`
// (./queries.ts), `listContacts` and `readDonorSummary` (../contacts/queries.ts) each read a gift as
// given only through a succeeded inbound attempt, so one written `manual` with this gift's date is
// what puts it on the gifts list as completed, in the month it is dated, and on its donor's total —
// with no change to any of those reads.
//
// the entry is ./entries.ts's `receivedInHandEntry`, keyed to the payment id as a `payment` source,
// the grain the card path posts at. ../ledger/posting.ts stays the only module that inserts into the
// books: this splices the statements it hands up, as ./settle.ts does.
//
// the currency is not an input. v0 is USD-only by decision (`FORM_CURRENCY` in
// `$lib/forms/amounts.ts`), and ../books/correct.ts keeps its books in the same one.

/**
 * who the gift is filed under: a donor the operator picked, or one they are creating.
 *
 * a new donor goes through `resolveDonor` in ./donor.ts, so an address already on file files the gift
 * under that contact rather than minting a second — the same match the donation form makes. the
 * consent answer is `null`: nobody asked the donor, and a matched donor's own answer is left alone.
 */
export type InHandDonor =
	| { readonly kind: 'existing'; readonly contactId: string }
	| { readonly kind: 'new'; readonly contact: ParsedContact };

/** one gift in hand, as the screen's action has parsed it. */
export type GiftInHand = {
	/**
	 * the gift's id and its payment's, both minted by the caller's loader and carried in the form.
	 *
	 * they are the idempotency key. a second press presents the same pair, and the database refuses
	 * the second write on the gift's primary key — atomically, which a lookup first could not be.
	 */
	readonly donationId: string;
	readonly paymentId: string;
	readonly donor: InHandDonor;
	/** minor units, positive. */
	readonly amountMinor: number;
	/**
	 * business time: the day the donor gave, freely backdated.
	 *
	 * written as the gift's `received_at`, the payment's `occurred_at` and the entry group's
	 * `occurred_at`, so a gift dated into an earlier month counts, reports and posts in that month.
	 */
	readonly dated: Date;
	readonly method: InHandMethod;
	/** the cause the gift is credited to, or `null`. */
	readonly programId: string | null;
	/**
	 * how the gift came in, in the operator's words — `donation.source`.
	 *
	 * never `donation.note`: that column is what a donor typed, and the gifts list prints it as the
	 * donor's message. the dashboard's Add a donation has no note box, so it leaves `note` out.
	 */
	readonly source: string | null;
	/**
	 * the donor's message — `donation.note`.
	 *
	 * `/connector/v1` `donations.record` is the caller that has one (`parseGift` in
	 * ../connector/record.ts). absent is none, the same as `null`.
	 */
	readonly note?: string | null;
	/** what the donor got back for the gift, worth `amountMinor` at most, or `null`. */
	readonly benefit: Benefit | null;
};

/**
 * what entering one gift did.
 *
 *   ok               — the gift is recorded and in the books, filed under `contactId`.
 *   already_recorded — these ids are already in the database: an earlier press landed, and this one
 *                      wrote nothing. the books are in the state the operator wanted.
 *   write_failed     — the write did not report success. it may have landed anyway, so presenting
 *                      the same ids again is safe and different ones are not; the cause is logged.
 */
export type GiftInHandResult =
	| { readonly ok: true; readonly contactId: string; readonly donorWasCreated: boolean }
	| { readonly ok: false; readonly reason: 'already_recorded' | 'write_failed' };

/**
 * record one gift received in hand, or report that its ids are already recorded.
 *
 * an amount that is not a positive whole number of minor units, or a date that is not a date, throws
 * before anything is read: both are a parse the caller skipped. the amount is checked here because
 * `post()` would balance a negative figure and post the gift the other way round.
 *
 * the receipt is not sent here. `sendReceipt` in ./receipt.ts runs after the commit, when the caller
 * decides to.
 */
export async function recordGiftInHand(db: Db, gift: GiftInHand): Promise<GiftInHandResult> {
	if (!Number.isSafeInteger(gift.amountMinor) || gift.amountMinor <= 0) {
		throw new Error(
			`a gift in hand is a positive whole number of minor units, and amountMinor is ${gift.amountMinor}. refuse the amount where it is parsed, before it reaches recordGiftInHand.`
		);
	}

	const parts = giftParts({
		label: IN_HAND_LABEL,
		totalMinor: gift.amountMinor,
		revenueAccountId: donationRevenueAccount(true),
		benefit: gift.benefit
	});
	// outside the `try`, so a date `post()` refuses surfaces as the `PostingError` it is rather than as
	// a write that failed.
	const posting = receivedInHandEntry({
		paymentId: gift.paymentId,
		donationId: gift.donationId,
		parts,
		currency: FORM_CURRENCY,
		dated: gift.dated
	});

	try {
		const donor: ResolvedDonor =
			gift.donor.kind === 'existing'
				? { contactId: gift.donor.contactId, created: false, statements: [] }
				: await resolveDonor(db, gift.donor.contact, null);

		const donationRow: NewDonation = {
			id: gift.donationId,
			contactId: donor.contactId,
			totalMinor: gift.amountMinor,
			currency: FORM_CURRENCY,
			receivedAt: gift.dated,
			formId: null,
			source: gift.source,
			note: gift.note ?? null,
			programId: gift.programId,
			...benefitColumns(gift.benefit)
		};
		await db.batch([
			...donor.statements,
			db.insert(donation).values(donationRow),
			...inHandWrites(db, {
				donationId: gift.donationId,
				paymentId: gift.paymentId,
				contactId: donor.contactId,
				amountMinor: gift.amountMinor,
				dated: gift.dated,
				method: gift.method,
				parts,
				posting
			})
		]);

		return { ok: true, contactId: donor.contactId, donorWasCreated: donor.created };
	} catch (error) {
		// every key this batch can collide on is one of the caller's two ids — the gift's and the
		// payment's primary keys, and `entry_group_source_idx` over the payment id. the contact, line,
		// group and entry ids are uuidv7s minted in this call, the queue row is keyed on the
		// group's, and the Zapier rows answer their own key with `on conflict do nothing`.
		const code = sqliteResultCode(error);
		if (code === 'SQLITE_CONSTRAINT_PRIMARYKEY' || code === 'SQLITE_CONSTRAINT_UNIQUE') {
			return { ok: false, reason: 'already_recorded' };
		}
		// wrapped, for the reason `logProviderFault` in ../payments/provider.ts states: `console.error`
		// runs the thrower's own getters.
		try {
			console.error('recording a gift in hand failed:', error);
		} catch {
			// nothing to report it to.
		}
		return { ok: false, reason: 'write_failed' };
	}
}

/** what a donor is told a gift in hand's own part is called, on every path that writes one. */
export const IN_HAND_LABEL = 'Donation';

/** what follows a gift in hand's `donation` row into its batch. */
export type InHandWrite = {
	readonly donationId: string;
	readonly paymentId: string;
	readonly contactId: string;
	/** minor units, positive, in `FORM_CURRENCY`. */
	readonly amountMinor: number;
	readonly dated: Date;
	/** cash or a cheque, or a received stock or IRA (QCD) pledge (./receive-pledge.ts). */
	readonly method: InHandMethod | PledgeMethod;
	/** what the gift is made of, summing to `amountMinor` (./gift-parts.ts). */
	readonly parts: readonly GiftPart[];
	/** `receivedInHandEntry` over the same payment, built by the caller ahead of its `try`. */
	readonly posting: Posting;
};

/**
 * the rows a gift in hand writes after its `donation` row: a line for each of its parts, a
 * `succeeded` `manual` payment, its employer match row and its entry in the books, with no fee. this
 * module and ./receive-pledge.ts each splice them into their own batch.
 */
export function inHandWrites(db: Db, gift: InHandWrite): Writes {
	const lineRows: NewLineItem[] = gift.parts.map((part) => ({
		id: uuidv7(),
		donationId: gift.donationId,
		label: part.label,
		revenueAccountId: part.revenueAccountId,
		unitPriceMinor: part.amountMinor,
		lineTotalMinor: part.amountMinor
	}));
	const paymentRow: NewPayment = {
		id: gift.paymentId,
		donationId: gift.donationId,
		amountMinor: gift.amountMinor,
		currency: FORM_CURRENCY,
		direction: 'inbound',
		method: gift.method,
		status: 'succeeded',
		// `manual` mints no transaction id, and `NON_PROCESSOR_PROVIDERS` in ../db/schema.ts is what
		// lets the column stay null for it.
		provider: 'manual',
		occurredAt: gift.dated
	};

	// foreign-key order, after the donor and the gift: what names the gift and its employer match row
	// (../matching/match.ts), then the books, then what the books owe QuickBooks
	// (`quickbooks_sync.entry_group_id` points at the group above it), then what the gift owes each
	// listening Zap and destination, about the payment above.
	return [
		db.insert(lineItem).values(lineRows),
		db.insert(payment).values(paymentRow),
		giftMatchInsert(db, gift.donationId),
		...settledGiftWrites(db, { charge: gift.posting, fee: null, contactId: gift.contactId })
	];
}

/** a gift in hand as a press or a call submitted it, to compare with what its ids already hold. */
export type SubmittedGiftInHand = {
	readonly amountMinor: number;
	readonly receivedAt: Date;
	readonly method: InHandMethod;
	readonly programId: string | null;
	readonly source: string | null;
	/** the donor's message, or `null`. a retry under one key is the same gift only when this matches. */
	readonly note: string | null;
	readonly benefit: Benefit | null;
	readonly donor:
		| { readonly kind: 'existing'; readonly contactId: string }
		| { readonly kind: 'new'; readonly email: string | null; readonly name: string };
};

/**
 * whether the gift the database holds under a submission's ids is the gift that submission sent —
 * the dashboard's second press of Add a donation, or a retry on `/connector/v1` under one
 * idempotency key.
 *
 * what a refused duplicate is checked against before it is answered as already recorded: the figure,
 * the day, how it arrived, the cause, the source, the note, what the donor got back and the donor. a
 * new donor is compared the way `resolveDonor` in ./donor.ts files one — by address where one was
 * given, since an address on file files the gift under that contact whatever name was typed, and by
 * name where none was.
 */
export function holdsSubmittedGift(found: RecordedGift, submitted: SubmittedGiftInHand): boolean {
	const { donor } = submitted;
	const sameDonor =
		donor.kind === 'existing'
			? found.contactId === donor.contactId
			: donor.email === null
				? found.donorName === donor.name
				: found.donorEmail?.toLowerCase() === donor.email.toLowerCase();
	return (
		sameDonor &&
		found.totalMinor === submitted.amountMinor &&
		found.receivedAt.getTime() === submitted.receivedAt.getTime() &&
		found.method === submitted.method &&
		found.programId === submitted.programId &&
		found.source === submitted.source &&
		found.note === submitted.note &&
		found.nonDeductibleMinor === (submitted.benefit?.valueMinor ?? 0) &&
		found.benefitDescription === (submitted.benefit?.description ?? null)
	);
}
