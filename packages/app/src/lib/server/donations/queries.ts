import type { PostalAddress } from '@better-giving/emails';
import type { TributeKind } from '@better-giving/form/v1';
import {
	and,
	count,
	desc,
	eq,
	exists,
	inArray,
	isNull,
	lt,
	ne,
	notExists,
	or,
	type SQL,
	sql
} from 'drizzle-orm';
import { alias, type SQLiteColumn } from 'drizzle-orm/sqlite-core';
import { readContactSummaries } from '../contacts/queries';
import { refundStands } from '../contacts/settled-gifts';
import type { Db } from '../db/client';
import { inPage } from '../db/id-set';
import { cutBatch, type KeysetCursor, keysetCursorText, past } from '../db/keyset-cursor';
import { type TimeWindow, withinWindow } from '../ledger/queries';
import {
	dispute,
	donation,
	form,
	giftMatch,
	page,
	payment,
	program,
	recurringPlan,
	supporterPage,
	type Donation,
	type Payment,
	type RecurringInterval
} from '../db/schema';
import { matchFilterWhere } from '../matching/match';
import { type Benefit, benefitOf } from '../../forms/benefit';
import { type MatchFilter, type MatchStatus, matchStatus } from '../../matching/status';
import type { PageType } from '../../page/keys';
import type { DonationStatus } from '../../donations/statuses';
import { projectTribute } from '../../donations/tributes';
import { donorAddressOf } from './donor-address';

// every read of `donation` but one, so the table object leaves this module in a single place —
// the same boundary ../forms/queries.ts and ../contacts/queries.ts draw, with the one crossing
// named rather than left for a reader to find.
//
// `program` is named here too, and only as a left join for the cause's name — the same crossing
// `findTarget` in ./settle.ts makes into `form`, and for the same saving: a name for a column on the
// page, at no second round trip. ../programs/queries.ts owns every write of that table and every
// read that has a rule in it. `gift_match` is named the same way, as a left join for the list's
// match word and its filter; ../matching/match.ts owns every write of it and the filter's rule.
// `form`, `page`, `supporter_page` and `recurring_plan` are named the same way, for what a gift was
// made through and how often its plan charges.
//
// the exceptions are `listContacts`, `readDonorSummary`, `readDonorGiving`, `countDonorsWithin` and
// `findPaymentDonor` in ../contacts/queries.ts. all but the last read `donation` and `payment` to
// answer questions about donors rather than about gifts: what each donor has given, and when each
// donor's money first moved. each is one statement that joins `contact` — the file is sorted by that
// total across the whole of it, and whether a donor is counted at all turns on
// `contact.archived_at`; that file's own header argues why, and why the last is there.
// `readRaisedThroughForm` in ../ledger/queries.ts names both as well, as the path from a form to its
// entries in the books, and counts money only as the ledger holds it. ../contacts/donor-page.ts names
// both for one donor's page and ../contacts/subscribers.ts for what plans billed this month, and
// their sums keep to the rule below too.
//
// **those reads, and `completedGift` and `giftStatus` below, say in SQL what `projectStatus` below
// says in TypeScript, and every one of them has to keep agreeing with it** — a succeeded inbound
// attempt collects, a succeeded refund takes back, every other attempt counts for nothing. the
// summary counts a donor by the gifts still standing, so a refund of all they gave takes them off it.
// `countDonorsWithin` counts whoever had a gift collected, and a refund takes nobody off it.
// `disputed` is the one state the sums need not mirror: it names no money, and what a dispute
// withdrew is already a succeeded refund row that they take off. `completedGift` and `giftStatus`
// mirror it all the same, since a gift with an open dispute is not `completed`. `refundStands` in
// ../contacts/settled-gifts.ts is the one read that parts from them on purpose, during an open
// dispute: it counts that withdrawal as nothing sent back yet, since a win returns it. it is there,
// and handed on from here, because this file imports ../contacts/. a change to the rule here is a
// change to the `case when` there, to `completedGift` and to `giftStatus`, and a screen calling a
// gift `pending` while the donor file counts it is the failure that costs.
//
// no writes. a gift is written by ./record.ts, which composes four tables in one `batch()` and is
// named for that; this file is the other half the name left room for. `contact` is not read here
// either: online gifts keep the typed name on `donation.donor_name`, while `readContactSummaries`
// in ../contacts/queries.ts supplies the donor's email and fallback name, for the reason stated there.

/**
 * the part of a `payment` row the projections read.
 *
 * derived from `Payment` rather than written out, so a column that is renamed or retyped is a
 * compile error here rather than a field that silently stops arriving.
 *
 * `method` and `provider` are both here because they answer different questions and the row keeps
 * them apart on purpose (../db/schema.ts): `method` is the rail as the donor used it and is NOT
 * NULL, `provider` is who moved the money and is null on a gift no processor stands behind. a
 * projection reading one for the other answers `paypal` to a gift given on Venmo.
 */
export type SettlementAttempt = Pick<
	Payment,
	'id' | 'direction' | 'status' | 'amountMinor' | 'method' | 'provider' | 'occurredAt'
> & {
	/**
	 * whether a `dispute` row with no outcome is keyed on this row — which makes it the money a
	 * donor's bank withdrew while the processor has not ruled. false on every other row.
	 */
	readonly disputeOpen: boolean;
};

/** minor units, added as the integers they are stored as. */
function sum(attempts: readonly SettlementAttempt[]): number {
	return attempts.reduce((total, a) => total + a.amountMinor, 0);
}

/**
 * the last of these attempts in business time, or `undefined` if there are none.
 *
 * `occurred_at` and never `created_at` or the order the rows came back in: the business time is
 * when the money moved, and it is the only one of the three that survives a webhook redelivered
 * out of order or a staff member entering last month's cheque today.
 *
 * ties are broken by `id`, and that is not decoration. `occurred_at` is Unix ms and workerd freezes
 * the clock between I/O, so two attempts opened in one request routinely share a timestamp — and
 * `id` is a uuidv7 minted app-side, so the greater id is the later row. without it the answer is
 * whatever order the rows arrived in, and a gift would read `failed` on one load and `cancelled` on
 * the next.
 */
function latestOf<T extends SettlementAttempt>(attempts: readonly T[]): T | undefined {
	return attempts.reduce<T | undefined>((latest, a) => {
		if (!latest) return a;
		const at = a.occurredAt.getTime();
		const best = latest.occurredAt.getTime();
		if (at > best) return a;
		if (at === best && a.id > latest.id) return a;
		return latest;
	}, undefined);
}

/**
 * what a gift is, from its settlement attempts alone — the projection the `donation` table exists
 * without a `status` column in order to have.
 *
 * it is written in TypeScript over rows already read rather than in SQL, and that is the shape of
 * the whole read below: the states are decided by "the latest inbound attempt" and "succeeded
 * refunds against what succeeded inbound collected", both of which are correlated subqueries per
 * donation. one extra read of `payment` for the page's donation ids answers all of them at once.
 *
 * a `succeeded` inbound attempt is what makes a gift collected, and once one exists no later
 * attempt takes it back — money that moved is undone by a refund, which is a row of its own, and
 * never by a retry the rail refused. only a gift with no succeeded attempt falls through to the
 * latest one, which is what separates a card being retried from a card that lost the gift.
 *
 * the total refunds are measured against is what the inbound attempts collected, not
 * `donation.total_minor`. the two are the same number on every gift this app writes, and where
 * they are not — a rail that settled short — the collected figure is the one a refund can reach,
 * so it is the one that decides whether a gift is whole again. it also keeps this function a
 * function of `payment` rows alone.
 *
 * a refund that is `pending`, `failed` or `cancelled` counts toward nothing. it is money the org
 * still holds, and reading it as gone reports a refund on the strength of an intention.
 *
 * an open dispute on a collected gift outranks both refund states. its withdrawal is a succeeded
 * refund row like any other, so without the check a bank taking a gift back reads as the
 * organisation giving it back. once the dispute closes the rows answer alone: a win leaves its row
 * `cancelled`, which counts for nothing, and a loss leaves it `succeeded`.
 */
export function projectStatus(attempts: readonly SettlementAttempt[]): DonationStatus {
	const inbound = attempts.filter((a) => a.direction === 'inbound');
	const collected = sum(inbound.filter((a) => a.status === 'succeeded'));
	if (collected > 0) {
		if (attempts.some((a) => a.disputeOpen)) return 'disputed';
		const refunded = sum(
			attempts.filter((a) => a.direction === 'refund' && a.status === 'succeeded')
		);
		if (refunded >= collected) return 'refunded';
		if (refunded > 0) return 'partially_refunded';
		return 'completed';
	}

	const latest = latestOf(inbound);
	if (latest?.status === 'failed') return 'failed';
	if (latest?.status === 'cancelled') return 'cancelled';
	return 'pending';
}

export { refundStands };

/**
 * the gift `donationId` names was collected and nothing of it is left: the refunds of it that stand
 * (`refundStands`) add up to what its inbound attempts collected, the total `projectStatus`
 * measures refunds against. a dispute still open takes nothing off, as there.
 */
export function nothingLeftOfGift(db: Db, donationId: SQLiteColumn): SQL {
	// one scan of the gift's payments for both sums; `coalesce` reads a gift with no rows as 0.
	const collected = sql`coalesce(sum(case when ${and(eq(payment.direction, 'inbound'), eq(payment.status, 'succeeded'))} then ${payment.amountMinor} end), 0)`;
	const taken = sql`coalesce(sum(case when ${refundStands(db, payment)} then ${payment.amountMinor} end), 0)`;
	return sql`(${db
		.select({ nothingLeft: sql`${collected} > 0 and ${collected} <= ${taken}` })
		.from(payment)
		.where(eq(payment.donationId, donationId))})`;
}

/**
 * `gift` is its donor's first settled gift: no other succeeded inbound payment of theirs exists.
 * the one rule both feeds read "new donor" by — `zapierStatements` in ../zapier/events.ts and
 * `webhookStatements` in ../webhooks/events.ts — inside the statement that owes the event, never
 * in a read before it; the first of those argues the race it settles.
 */
export function isFirstSettledGift(
	db: Db,
	gift: { readonly paymentId: string; readonly contactId: string }
): SQL {
	return notExists(settledGiftsOf(db, gift.contactId, gift.paymentId));
}

/**
 * the contact `contactId` has a settled gift: the fact {@link isFirstSettledGift} reads, held the
 * other way round — a `donor.updated` is queued only once a gift of theirs has settled
 * (`donorUpdatedWebhookStatements` in ../webhooks/events.ts, which lists where that still lets a
 * destination hear of a change before a `donor.added`).
 */
export function hasSettledGift(db: Db, contactId: string): SQL {
	return exists(settledGiftsOf(db, contactId));
}

/** the contact's succeeded inbound payments, but for `exceptPaymentId`. */
function settledGiftsOf(db: Db, contactId: string, exceptPaymentId?: string) {
	const prior = alias(payment, 'prior');
	const priorDonation = alias(donation, 'prior_donation');
	return db
		.select({ one: sql`1` })
		.from(prior)
		.innerJoin(priorDonation, eq(priorDonation.id, prior.donationId))
		.where(
			and(
				eq(priorDonation.contactId, contactId),
				eq(prior.status, 'succeeded'),
				eq(prior.direction, 'inbound'),
				exceptPaymentId === undefined ? undefined : ne(prior.id, exceptPaymentId)
			)
		);
}

/**
 * a settled gift from the same donor as the outer row's, dated before it — so the outer row with
 * none is that donor's first. a tie on the date falls to the lower id, so exactly one row per
 * donor is first. the outer query reads `payment` joined to `donation`, both unaliased: a
 * `new_donor` Zap's samples (../zapier/payload.ts) and a `donor.added` destination's
 * `first_gift` (../webhooks/payload.ts) read the first gift by it.
 */
export function earlierSettledGiftOfDonor(db: Db) {
	const earlier = alias(payment, 'earlier');
	const earlierDonation = alias(donation, 'earlier_donation');
	return db
		.select({ one: sql`1` })
		.from(earlier)
		.innerJoin(earlierDonation, eq(earlierDonation.id, earlier.donationId))
		.where(
			and(
				eq(earlierDonation.contactId, donation.contactId),
				eq(earlier.status, 'succeeded'),
				eq(earlier.direction, 'inbound'),
				or(
					lt(earlier.occurredAt, payment.occurredAt),
					and(eq(earlier.occurredAt, payment.occurredAt), lt(earlier.id, payment.id))
				)
			)
		);
}

/**
 * how a gift arrived and who moved the money, or the rail chosen where nothing was attempted.
 *
 * the two columns and not one. Venmo is a rail PayPal settles, so a Venmo gift is
 * `provider = 'paypal'` with `method = 'venmo'` (../db/schema.ts) — collapsing them names a
 * processor where a donor would name a rail, and names one at all on a gift that has none.
 */
export type GiftRail = {
	readonly method: Payment['method'];
	/**
	 * null where no processor stands behind the gift: a staff entry, a rail recorded before it, or a
	 * repeating gift nothing has been attempted on.
	 */
	readonly provider: Payment['provider'];
};

/**
 * which rail a gift arrived on. where nothing has been attempted it is `chosen`, the rail the donor
 * picked for a repeating gift (`donation.chosen_method`), and `null` where that is null too. no
 * processor is named beside a chosen rail: a processor is read off an attempt, and there is none.
 *
 * the deciding attempt is the one `projectStatus` above decides on, and it has to be: a gift whose
 * money moved is the attempt that moved it, and a gift whose money has not is the latest one tried.
 * reading the latest attempt outright would name the rail of a retry the processor refused on a
 * gift already collected somewhere else.
 *
 * inbound only. a refund travels back down the same rail and is routinely the latest row on the
 * gift, and the question this answers is how the gift arrived.
 *
 * `method` is NOT NULL and is written at quote time from the rail the donor picked, then
 * overwritten by what the settlement reports (../donations/record.ts). so on a gift with nothing
 * settled this is what was tried, which is the whole of what anybody knows.
 */
export function projectRail(
	attempts: readonly SettlementAttempt[],
	chosen: Payment['method'] | null
): GiftRail | null {
	const deciding = decidingAttempt(attempts);
	if (deciding) return { method: deciding.method, provider: deciding.provider };
	return chosen === null ? null : { method: chosen, provider: null };
}

/**
 * how often a gift is given: its plan's interval, or what the donor chose while no charge has
 * settled and there is no plan. null on a one-time gift. the read left-joins `recurring_plan`.
 */
export const GIFT_INTERVAL = sql<RecurringInterval | null>`coalesce(${recurringPlan.interval}, ${donation.chosenInterval})`;

/** how much of which coin a crypto gift received, as the `payment` row stores both. */
export type CoinReceived = {
	/** NOWPayments' code, lowercased. */
	readonly coin: string;
	/** the canonical decimal text `payment.coin_amount` holds. */
	readonly amount: string;
};

/**
 * the coin and amount received off the attempt `projectRail` reads the rail off, or `null` where
 * nothing has arrived — every rail but crypto, and a crypto gift still waiting on its deposit.
 *
 * keyed on `coin_amount` and not on the attempt's status: a pending crypto row already carries the
 * coin the donor picked, and the amount is what stays null until the processor reports an arrival.
 */
export function projectCoinReceived(
	attempts: readonly (SettlementAttempt & Pick<Payment, 'coin' | 'coinAmount'>)[]
): CoinReceived | null {
	const deciding = decidingAttempt(attempts);
	return deciding !== undefined && deciding.coin !== null && deciding.coinAmount !== null
		? { coin: deciding.coin, amount: deciding.coinAmount }
		: null;
}

/** the attempt `projectRail` reads the rail off, whole. */
export function decidingAttempt<T extends SettlementAttempt>(
	attempts: readonly T[]
): T | undefined {
	const inbound = attempts.filter((a) => a.direction === 'inbound');
	return latestOf(inbound.filter((a) => a.status === 'succeeded')) ?? latestOf(inbound);
}

/** minor units refunded across succeeded refund attempts. */
export function refundedMinorOf(attempts: readonly SettlementAttempt[]): number {
	return sum(attempts.filter((a) => a.direction === 'refund' && a.status === 'succeeded'));
}

/** how many gifts `listDonations` hands over at a time, unless a caller asks for another number. */
export const DONATION_LIST_LIMIT = 50;

/** how many gifts one read of the list's file takes. each read is three queries. */
export const DONATION_EXPORT_BATCH = 500;

/**
 * the columns of `donation` the gifts list and its file are made from, and `contact_id`, which is
 * how the donor's email and fallback name (when `donation.donor_name` is null) are looked up.
 *
 * derived from `Donation` rather than written out, for the reason `FormListRow` is in
 * ../forms/queries.ts: a column renamed or retyped is a compile error here rather than a field that
 * silently stops arriving. everything else on the row stays out — the receipt timestamps, the tax
 * split, the attribution columns — because a column reaches a browser by being selected,
 * and a projection is the only thing that stops the next one added from doing so by default.
 */
type DonationRow = Pick<
	Donation,
	| 'id'
	| 'contactId'
	| 'donorName'
	| 'totalMinor'
	| 'feeMinor'
	| 'currency'
	| 'receivedAt'
	| 'source'
	| 'note'
	| 'formId'
	| 'tributeKind'
	| 'tributeHonoree'
	| 'donorStreet'
	| 'donorCity'
	| 'donorState'
	| 'donorPostalCode'
	| 'donorCountry'
	| 'chosenMethod'
>;

/**
 * the row plus what is read through a left join, `null` where the gift has no such row: what its
 * cause is called and what it was made through. how often it is given (`GIFT_INTERVAL`) falls back
 * to the row's own `chosen_interval`, and is null on a one-time gift.
 *
 * kept apart from `DonationRow` above because that type is derived from `Donation`, and a key no
 * column of that table carries would have to be written out and so could not be checked against
 * anything.
 *
 * the words and never `recurring_id` or `supporter_page_id`: a pointer in a browser payload that
 * nothing renders is a column reaching a browser by accident. those are not selected at all — the
 * joins are what answer. a cause's id is, because its name in the gifts table links to it.
 */
type DonationSelection = DonationRow & {
	readonly programId: string | null;
	readonly programName: string | null;
	readonly formName: string | null;
	/** the donation page or campaign the form belongs to, where a page owns it. */
	readonly pageType: PageType | null;
	readonly pageName: string | null;
	readonly supporterPageTitle: string | null;
	readonly interval: RecurringInterval | null;
};

/**
 * the columns above, as drizzle needs them named.
 *
 * spelled out beside the type it must agree with, and `satisfies` is what ties them together: a
 * column added to one and not the other stops compiling.
 */
const DONATION_COLUMNS = {
	id: donation.id,
	contactId: donation.contactId,
	donorName: donation.donorName,
	totalMinor: donation.totalMinor,
	feeMinor: donation.feeMinor,
	currency: donation.currency,
	receivedAt: donation.receivedAt,
	source: donation.source,
	note: donation.note,
	formId: donation.formId,
	// the two columns a dedication is stated from, and not the two beside them: who the donor asked
	// us to tell is operational state the notification owns, and `tribute_notified_at` — the column
	// that would report it — is written by nothing yet. a third party's address selected for no
	// screen is exactly what this projection exists to stop.
	tributeKind: donation.tributeKind,
	tributeHonoree: donation.tributeHonoree,
	donorStreet: donation.donorStreet,
	donorCity: donation.donorCity,
	donorState: donation.donorState,
	donorPostalCode: donation.donorPostalCode,
	donorCountry: donation.donorCountry,
	// off the joins below rather than off `donation`, which is the whole reason `DonationSelection`
	// exists beside `DonationRow`: the row carries ids and the page renders names.
	programId: donation.programId,
	programName: program.name,
	formName: form.name,
	pageType: page.type,
	pageName: page.name,
	supporterPageTitle: supporterPage.title,
	chosenMethod: donation.chosenMethod,
	interval: GIFT_INTERVAL
} satisfies Record<keyof DonationSelection, SQLiteColumn | SQL>;

/**
 * the stamps the list's match word is read off, and the row's id, which is what tells a gift with
 * a row and no stamps from a gift with none: drizzle answers a left-joined object `null` only where
 * every field in it is.
 */
const MATCH_COLUMNS = {
	id: giftMatch.id,
	employer: giftMatch.employer,
	packSentAt: giftMatch.packSentAt,
	packFailedAt: giftMatch.packFailedAt,
	remindedAt: giftMatch.remindedAt,
	filedAt: giftMatch.filedAt,
	matchedAt: giftMatch.matchedAt,
	voidedAt: giftMatch.voidedAt
};

/**
 * an attempt with the gift it settles, which the grouping needs, and the processor's own id for the
 * charge, which is what a screen asks the processor about the deciding attempt by.
 */
export type AttemptRow = SettlementAttempt &
	Pick<
		Payment,
		'donationId' | 'providerTxnId' | 'providerReference' | 'coin' | 'coinNetwork' | 'coinAmount'
	>;

/**
 * the columns of `payment` the projections read, and whether an open dispute is keyed on the row.
 *
 * `method` and `provider` are selected deliberately and not by widening a `select()`: they are what
 * `projectRail` answers with, and a rail nothing selects is the reason no screen could say how a
 * gift arrived. `provider_txn_id` is selected for the one question this app cannot answer from its
 * own rows — the reference a processor holds for the charge (`Settlement.reference` in
 * ../payments/provider.ts) — and stops at the loader that asks it. `provider_reference` is that same
 * reference where the processor gave it when the payment was written, which spares the question.
 * `coin` and `coin_amount` are what `projectCoinReceived` answers with. the rest of the row stays
 * out on the argument `DONATION_COLUMNS` above makes.
 *
 * `disputeOpen` is read off a left join to `dispute` on its primary key, which is the payment row's
 * id: at most one row per attempt, so the join adds no row and binds no parameter.
 *
 * these rows never cross to a browser: they are read here and collapsed into `DonationListRow`
 * below, which is where the narrowing a browser payload gets is stated.
 */
export const ATTEMPT_COLUMNS = {
	id: payment.id,
	donationId: payment.donationId,
	direction: payment.direction,
	status: payment.status,
	amountMinor: payment.amountMinor,
	method: payment.method,
	provider: payment.provider,
	providerTxnId: payment.providerTxnId,
	providerReference: payment.providerReference,
	occurredAt: payment.occurredAt,
	coin: payment.coin,
	coinNetwork: payment.coinNetwork,
	coinAmount: payment.coinAmount,
	disputeOpen:
		sql<boolean>`${dispute.paymentId} is not null and ${dispute.outcome} is null`.mapWith(Boolean)
} satisfies Record<keyof AttemptRow, SQLiteColumn | SQL<boolean>>;

/**
 * what an online gift was made through. `name` is what staff call it: the form's name, a
 * campaign's, or a supporter page's title; `null` for the donation page, which has none.
 */
export type GiftOrigin = {
	readonly kind: 'form' | PageType | 'supporter_page';
	readonly name: string | null;
};

/** `null` on a gift made through no form, which is one staff entered. */
function projectOrigin(row: DonationSelection): GiftOrigin | null {
	if (row.supporterPageTitle !== null) {
		return { kind: 'supporter_page', name: row.supporterPageTitle };
	}
	if (row.pageType !== null) return { kind: row.pageType, name: row.pageName };
	return row.formId === null ? null : { kind: 'form', name: row.formName };
}

/** one gift as a screen shows it: the row, the donor it came from, and the state it is in. */
export type DonationListRow = Omit<
	DonationSelection,
	| 'contactId'
	| 'donorName'
	| 'tributeKind'
	| 'tributeHonoree'
	| 'donorStreet'
	| 'donorCity'
	| 'donorState'
	| 'donorPostalCode'
	| 'donorCountry'
	| 'pageType'
	| 'pageName'
	| 'supporterPageTitle'
	| 'chosenMethod'
> & {
	/** `donation.donor_name` when present, falling back to `contact.display_name`. */
	donorName: string;
	donorEmail: string | null;
	donorAddress: PostalAddress | null;
	/** see `projectOrigin`. */
	origin: GiftOrigin | null;
	/** derived, never stored. see `projectStatus`. */
	status: DonationStatus;
	/**
	 * how the gift arrived and who moved it, or the rail chosen for a repeating gift nothing has
	 * been attempted on.
	 *
	 * derived, never stored — see `projectRail`. both halves cross this boundary because this type
	 * is the read's answer rather than a browser payload; which of them a screen may name is the
	 * screen's own narrowing (src/routes/_app.admin.donations._index.tsx).
	 */
	rail: GiftRail | null;
	/**
	 * the processor's own id for the attempt `rail` is read off, or `null` where nothing has been
	 * attempted or no processor stands behind it. a pointer for a server read and never for a
	 * browser payload.
	 */
	providerTxnId: Payment['providerTxnId'];
	/**
	 * what the organisation matches that attempt by on the processor's own side, as stored when the
	 * payment was written, or `null` where nothing was. see `payment.provider_reference` in
	 * ../db/schema.ts.
	 */
	providerReference: Payment['providerReference'];
	/** what a crypto gift received, or `null` where nothing has. see `projectCoinReceived`. */
	coinReceived: CoinReceived | null;
	/**
	 * who the gift is given in honor or in memory of, or `null` where it is given for nobody.
	 *
	 * one value rather than the two columns it comes from, so a kind naming nobody is a shape no
	 * screen downstream has to answer for — the pairing is settled once, by `projectTribute` in
	 * ../../donations/tributes.ts, the same way `Tribute` in ./quote-input.ts settles it on the way
	 * in.
	 */
	tribute: { kind: TributeKind; honoree: string } | null;
	/**
	 * the gift's employer match: its one word (`matchStatus` in ../../matching/status.ts) and the
	 * employer the donor named, for staff. `null` on a gift recorded before matching, which has no
	 * row. the employer reaches no public surface; this read is /admin's.
	 */
	match: { status: MatchStatus | null; employer: string | null } | null;
};

/** what the gifts list is narrowed to. an empty or absent list is no filter: every gift. */
export type DonationListFilter = {
	/** the match words kept, as `MATCH_FILTERS` names them. */
	readonly matches?: readonly MatchFilter[];
	/** the states kept, as `projectStatus` reads them. */
	readonly statuses?: readonly DonationStatus[];
	/** the rails kept, as `projectRail` reads them. */
	readonly methods?: readonly Payment['method'][];
};

/** one batch of gifts, newest first: at most `DONATION_LIST_LIMIT` of them. */
export type DonationBatch = {
	donations: DonationListRow[];
	/** the cursor past them, null where they end on the oldest gift. */
	next: string | null;
};

/**
 * the gifts a deployment has taken that come after `after`, newest first, each with its donor and
 * its state; the first batch where `after` is null.
 *
 * three reads and no join, in that shape deliberately. the state is a projection over the gift's
 * settlement attempts — the latest inbound one, and what succeeded refunds add up to — and every
 * one of those is a correlated subquery per row if it is asked in SQL. reading the batch first and
 * then the `payment` rows for exactly those gifts answers all of them at once, in TypeScript, where
 * `projectStatus` above can be read and tested on its own. the third read is the donors' names and
 * emails, which is a separate read rather than a join for a reason about module boundaries rather
 * than cost — see `readContactSummaries` in ../contacts/queries.ts.
 *
 * a status or Method filter is the exception: it has to be decided before the cap, so it asks the
 * state or the rail in SQL, as a correlated subquery per row walked (`giftStatus`, `giftRail`), and
 * the kept rows are still projected in TypeScript.
 *
 * ordered by `received_at` then `id`, and the tiebreak is not decoration: the column is Unix ms, so
 * two gifts entered in one request tie on it, and a batch resumed past one of them has to know which
 * side the other fell. `donation_received_at_idx` backs the first key, so SQLite walks that index in
 * reverse and stops at the `LIMIT` rather than sorting the table — the tiebreak is resolved within a
 * run of equal timestamps and does not cost the plan. that is a weaker claim than `listContacts`
 * makes about the primary key, and it is the honest one for a secondary index: the rows themselves
 * are still fetched by rowid.
 *
 * the order is the stored instant's, and the screen re-sorts the rows it holds by the day each shows
 * in the viewer's zone (../../admin/received-order.ts), so a later batch can place a gift among the
 * last day of the one before.
 */
export async function listDonations(
	db: Db,
	filter: DonationListFilter = {},
	after: KeysetCursor | null = null,
	limit = DONATION_LIST_LIMIT
): Promise<DonationBatch> {
	const { matches = [], statuses = [], methods = [] } = filter;
	const rows = await selectDonations(
		db,
		and(
			matchFilterWhere(matches),
			statuses.length === 0 ? undefined : inArray(giftStatus(db), [...statuses]),
			methods.length === 0 ? undefined : inArray(giftRail(db), [...methods]),
			past(donation.receivedAt, donation.id, after)
		),
		limit + 1
	);
	const { batch, next } = cutBatch(rows, limit, (last) =>
		keysetCursorText({ at: last.receivedAt.getTime(), id: last.id })
	);

	return { donations: await projectDonations(db, batch), next };
}

/** the gifts `where` admits, newest first, at most `limit` — the first of `listDonations`' reads. */
function selectDonations(db: Db, where: SQL | undefined, limit: number) {
	return (
		db
			.select({ ...DONATION_COLUMNS, match: MATCH_COLUMNS })
			.from(donation)
			// left, because a gift credited to no cause is the ordinary one and an inner join would
			// answer with a page holding only the gifts that name one. a cause something names
			// is never deleted (../programs/queries.ts), so a gift naming one always finds its name.
			.leftJoin(program, eq(donation.programId, program.id))
			// left for the same reason, and each on a unique key, so no join adds a row: a gift staff
			// entered names no form, most forms are no page's (`page_form_id_idx`), and a one-time gift
			// has no plan. none asks whether the form is archived: a gift through one still shows its name.
			.leftJoin(form, eq(donation.formId, form.id))
			.leftJoin(page, eq(page.formId, donation.formId))
			.leftJoin(supporterPage, eq(donation.supporterPageId, supporterPage.id))
			.leftJoin(recurringPlan, eq(donation.recurringId, recurringPlan.id))
			// a gift recorded before matching has no row, and one per gift at most
			// (`gift_match_donation_id_idx`).
			.leftJoin(giftMatch, eq(giftMatch.donationId, donation.id))
			.where(where)
			.orderBy(desc(donation.receivedAt), desc(donation.id))
			.limit(limit)
	);
}

/** one row of `selectDonations`, which is what `projectDonations` reads. */
type SelectedDonation = Awaited<ReturnType<typeof selectDonations>>[number];

/**
 * `rows` as a screen shows them, in the order given — the other two of `listDonations`' reads. the
 * ids are bound as one parameter each time (`inPage` in ../db/id-set.ts), so the batch may be of
 * any size.
 */
async function projectDonations(
	db: Db,
	rows: readonly SelectedDonation[]
): Promise<DonationListRow[]> {
	if (rows.length === 0) return [];

	const ids = rows.map((row) => row.id);
	const [attempts, donors] = await Promise.all([
		db
			.select(ATTEMPT_COLUMNS)
			.from(payment)
			.leftJoin(dispute, eq(dispute.paymentId, payment.id))
			.where(inPage(payment.donationId, ids)),
		readContactSummaries(
			db,
			rows.map((row) => row.contactId)
		)
	]);

	const byDonation = new Map<string, AttemptRow[]>();
	for (const attempt of attempts) {
		const held = byDonation.get(attempt.donationId);
		if (held) held.push(attempt);
		else byDonation.set(attempt.donationId, [attempt]);
	}

	return rows.map((selected) => {
		const {
			contactId,
			donorName: giftDonorName,
			tributeKind,
			tributeHonoree,
			donorStreet,
			donorCity,
			donorState,
			donorPostalCode,
			donorCountry,
			pageType: _pageType,
			pageName: _pageName,
			supporterPageTitle: _supporterPageTitle,
			chosenMethod,
			match,
			...row
		} = selected;
		const attempts = byDonation.get(row.id) ?? [];
		const deciding = decidingAttempt(attempts);
		const donor = donors.get(contactId);
		return {
			...row,
			// a gift whose donor row is missing is unreachable — `donation.contact_id` is NOT NULL
			// and its foreign key is `NO ACTION`, so the parent cannot be deleted out from under it.
			// the fallback is here because the lookup is a `Map`, and a blank cell would be a worse
			// answer to a state that cannot happen than a word saying so.
			donorName: giftDonorName ?? donor?.displayName ?? 'Unknown donor',
			donorEmail: donor?.primaryEmail ?? null,
			donorAddress: donorAddressOf({
				donorStreet,
				donorCity,
				donorState,
				donorPostalCode,
				donorCountry
			}),
			origin: projectOrigin(selected),
			status: projectStatus(attempts),
			rail: projectRail(attempts, chosenMethod),
			providerTxnId: deciding?.providerTxnId ?? null,
			providerReference: deciding?.providerReference ?? null,
			coinReceived: projectCoinReceived(attempts),
			tribute: projectTribute(tributeKind, tributeHonoree),
			match: match === null ? null : { status: matchStatus(match), employer: match.employer }
		};
	});
}

/** how many completed gifts the dashboard's recent list states. */
export const RECENT_GIFT_LIMIT = 5;

/**
 * the outer `donation` row is `completed` as `projectStatus` above decides it, said in SQL: a
 * succeeded inbound attempt, no succeeded refund, and no open dispute on any of its attempts.
 * `payment_amount_minor_positive_check` is what makes the first the same fact as "collected > 0"
 * there. it keeps agreeing with that function by hand; `readRecentGifts` still confirms every row
 * with it, so a drift here lists fewer gifts and never a wrong one.
 */
function completedGift(db: Db): SQL {
	const succeededAttempts = (direction: Payment['direction']) =>
		db
			.select({ one: sql`1` })
			.from(payment)
			.where(
				and(
					eq(payment.donationId, donation.id),
					eq(payment.direction, direction),
					eq(payment.status, 'succeeded')
				)
			);
	const openDispute = db
		.select({ one: sql`1` })
		.from(payment)
		.innerJoin(dispute, eq(dispute.paymentId, payment.id))
		.where(and(eq(payment.donationId, donation.id), isNull(dispute.outcome)));
	return sql`(${exists(succeededAttempts('inbound'))}
		and ${notExists(succeededAttempts('refund'))}
		and ${notExists(openDispute)})`;
}

/**
 * the outer `donation` row's state as `projectStatus` above decides it, said in SQL: one pass over
 * the gift's attempts for what was collected, refunded and disputed, and the latest inbound attempt
 * by `occurred_at` then `id`, as `latestOf` breaks the tie, where nothing was collected. it keeps
 * agreeing with that function by hand, and `listDonations() — the status filter` in
 * ./queries.db.spec.ts holds the two together over every state.
 */
export function giftStatus(db: Db): SQL<DonationStatus> {
	const succeeded = (direction: Payment['direction']) =>
		and(eq(payment.direction, direction), eq(payment.status, 'succeeded'));
	const collected = sql`coalesce(sum(case when ${succeeded('inbound')} then ${payment.amountMinor} end), 0)`;
	const refunded = sql`coalesce(sum(case when ${succeeded('refund')} then ${payment.amountMinor} end), 0)`;
	const disputeOpen = sql`max(${dispute.paymentId} is not null and ${dispute.outcome} is null)`;
	const latest = alias(payment, 'latest_inbound');
	const latestStatus = db
		.select({ status: latest.status })
		.from(latest)
		.where(and(eq(latest.donationId, donation.id), eq(latest.direction, 'inbound')))
		.orderBy(desc(latest.occurredAt), desc(latest.id))
		.limit(1);
	const state = sql`case
		when ${collected} > 0 then case
			when ${disputeOpen} then 'disputed'
			when ${refunded} >= ${collected} then 'refunded'
			when ${refunded} > 0 then 'partially_refunded'
			else 'completed' end
		else case (${latestStatus})
			when 'failed' then 'failed'
			when 'cancelled' then 'cancelled'
			else 'pending' end
	end`;
	return sql<DonationStatus>`(${db
		.select({ state })
		.from(payment)
		.leftJoin(dispute, eq(dispute.paymentId, payment.id))
		.where(eq(payment.donationId, donation.id))})`;
}

/**
 * the outer `donation` row's rail as `projectRail` above reads it, said in SQL: the method of the
 * latest succeeded inbound attempt, or of the latest inbound one where none succeeded, and the rail
 * the donor chose where nothing was attempted. `listDonations() — the Method filter` in ./queries.db.spec.ts
 * holds the two together.
 */
function giftRail(db: Db): SQL<Payment['method'] | null> {
	return sql`coalesce((${db
		.select({ method: payment.method })
		.from(payment)
		.where(and(eq(payment.donationId, donation.id), eq(payment.direction, 'inbound')))
		.orderBy(desc(eq(payment.status, 'succeeded')), desc(payment.occurredAt), desc(payment.id))
		.limit(1)}), ${donation.chosenMethod})`;
}

/**
 * the newest completed gifts, at most `RECENT_GIFT_LIMIT`, newest first. narrowed in SQL
 * (`completedGift` above) rather than off `listDonations`' page, so any number of newer gifts that
 * did not complete — a burst of declines, abandoned crypto invoices, open pledges — cannot crowd
 * them out.
 */
export async function readRecentGifts(db: Db): Promise<DonationListRow[]> {
	const rows = await selectDonations(db, completedGift(db), RECENT_GIFT_LIMIT);
	const gifts = await projectDonations(db, rows);
	return gifts.filter((gift) => gift.status === 'completed');
}

/**
 * when each gift whose money first moved inside `window` did so, in epoch milliseconds: the gifts
 * `readGiftsByMonth` counts, one value each, for a caller that buckets them itself.
 */
export async function readGiftCollectedTimesWithin(db: Db, window: TimeWindow): Promise<number[]> {
	const collected = firstCollected(db);
	const rows = await db
		.select({ at: collected.firstAt })
		.from(collected)
		.where(withinWindow(collected.firstAt, window));
	return rows.map((row) => row.at);
}

/** one month's gift count, as the grouped read hands it back. */
export type GiftMonth = {
	/** the UTC calendar month, `2026-09` — `../months.ts` is the spelling on the other side. */
	month: string;
	gifts: number;
};

/**
 * how many gifts this deployment collected, by month — one row per month there has ever been one
 * in, and no row for a month there has not.
 *
 * **a gift counts in the month its money first moved.** that is the first `succeeded` inbound
 * attempt's `occurred_at`, which is the rule `projectStatus` above states and the one
 * `readDonorSummary` in ../contacts/queries.ts applies to a donor — a gift with no succeeded
 * attempt has collected nothing and is counted nowhere, and one that failed in August and settled
 * in September is September's. `received_at` is deliberately not the column: it is when the gift was
 * made rather than when it settled, and the two are different months exactly when a rail took its
 * time.
 *
 * counted once, whatever a gift's attempts came to. the grouping is two deep for that reason: the
 * inner select asks each gift when its money first moved, and the outer one counts gifts by the
 * month that instant falls in. a refund takes nothing off it — the gift was collected, and this is
 * a count rather than money, the same reading `countDonorsWithin` in ../contacts/queries.ts takes.
 *
 * every month rather than twelve, for the reason `readRaisedByMonth` in ../ledger/queries.ts hands
 * back every month: `overMonths` in ../months.ts is what cuts the run out of it.
 */
export async function readGiftsByMonth(db: Db): Promise<GiftMonth[]> {
	const collected = firstCollected(db);

	const month = sql<string>`strftime('%Y-%m', ${collected.firstAt} / 1000, 'unixepoch')`;
	return db
		.select({ month: month.as('month'), gifts: count() })
		.from(collected)
		.groupBy(month);
}

/** how many gifts were collected through one form; `formId` null for gifts made through none. */
export type GiftsByForm = { formId: string | null; gifts: number };

/**
 * `readGiftsByMonth`'s count — a gift counted once, at its first `succeeded` inbound attempt — over
 * the gifts whose money first moved inside `window`, split by the form each was made through.
 */
export async function readGiftsByFormWithin(db: Db, window: TimeWindow): Promise<GiftsByForm[]> {
	const collected = firstCollected(db);
	return db
		.select({ formId: donation.formId, gifts: count() })
		.from(collected)
		.innerJoin(donation, eq(donation.id, collected.donationId))
		.where(withinWindow(collected.firstAt, window))
		.groupBy(donation.formId);
}

/** each gift that has collected anything, and when its money first moved, in epoch milliseconds. */
function firstCollected(db: Db) {
	return db
		.select({
			donationId: payment.donationId,
			firstAt: sql<number>`min(${payment.occurredAt})`.as('first_at')
		})
		.from(payment)
		.where(and(eq(payment.direction, 'inbound'), eq(payment.status, 'succeeded')))
		.groupBy(payment.donationId)
		.as('collected');
}

/**
 * a gift as the screen that recorded it reads it back: to report it once it lands, and to tell a
 * second press of the same ids from a press of different boxes under them.
 */
export type RecordedGift = Pick<
	Donation,
	| 'totalMinor'
	| 'currency'
	| 'receivedAt'
	| 'contactId'
	| 'programId'
	| 'source'
	| 'note'
	| 'nonDeductibleMinor'
	| 'benefitDescription'
> & {
	readonly donorName: string;
	readonly donorEmail: string | null;
	/** how the money arrived, off the gift's first payment row, or `null` where it has none. */
	readonly method: Payment['method'] | null;
};

/**
 * one gift's figure, day, donor, cause, source, note, what it gave back and method, or `null`
 * where no gift has the id.
 *
 * read back by the id the flash or the press carried rather than carried itself: a cookie holds a
 * marker and never a sentence (`$lib/server/flash.ts`).
 */
export async function findRecordedGift(db: Db, id: string): Promise<RecordedGift | null> {
	const [row] = await db
		.select({
			totalMinor: donation.totalMinor,
			currency: donation.currency,
			receivedAt: donation.receivedAt,
			contactId: donation.contactId,
			donorName: donation.donorName,
			programId: donation.programId,
			source: donation.source,
			note: donation.note,
			nonDeductibleMinor: donation.nonDeductibleMinor,
			benefitDescription: donation.benefitDescription
		})
		.from(donation)
		.where(eq(donation.id, id))
		.limit(1);
	if (row === undefined) return null;

	const { donorName: giftDonorName, ...gift } = row;
	const [summaries, [attempt]] = await Promise.all([
		readContactSummaries(db, [gift.contactId]),
		db
			.select({ method: payment.method })
			.from(payment)
			.where(eq(payment.donationId, id))
			.orderBy(payment.id)
			.limit(1)
	]);
	const summary = summaries.get(gift.contactId);
	return {
		...gift,
		// the donor row cannot be missing — see `listDonations` above for why, and for the word.
		donorName: giftDonorName ?? summary?.displayName ?? 'Unknown donor',
		donorEmail: summary?.primaryEmail ?? null,
		method: attempt?.method ?? null
	};
}

/** one gift as its employer match reads it: the paperwork's figures, the donor, and its standing. */
export type MatchGift = Pick<
	Donation,
	'id' | 'formId' | 'totalMinor' | 'feeMinor' | 'currency' | 'receivedAt' | 'receiptSentAt'
> & {
	readonly donorName: string;
	readonly donorEmail: string | null;
	readonly donorAddress: PostalAddress | null;
	/** derived, never stored. see `projectStatus`. */
	readonly status: DonationStatus;
	/** how the gift arrived, or the rail chosen for it. see `projectRail`. */
	readonly method: Payment['method'] | null;
	/** what a crypto gift received, or `null` where nothing has. see `projectCoinReceived`. */
	readonly coinReceived: CoinReceived | null;
	/** what the donor got back for the gift, or `null` where they got nothing. */
	readonly benefit: Benefit | null;
	/** whether an inbound attempt succeeded: the gift is in the books. */
	readonly inBooks: boolean;
	/**
	 * what is left of the gift: what it collected, less the refunds of it that stand
	 * (`refundStands`), never below nothing — the same rule ./refund-notice.ts applies. a dispute
	 * still open takes nothing off; a lost one does.
	 */
	readonly remainingMinor: number;
	/**
	 * when the latest refund went back, where refunds alone left nothing of the gift — a dispute the
	 * organisation's refund closed among them; `null` where something is left, or where a lost
	 * dispute took part of it, which is no refund.
	 */
	readonly refundedAt: Date | null;
};

/** one gift's figures, donor and standing for its employer match, or `null` where no gift has the id. */
export async function readMatchGift(db: Db, id: string): Promise<MatchGift | null> {
	const [row] = await db
		.select({
			id: donation.id,
			formId: donation.formId,
			totalMinor: donation.totalMinor,
			feeMinor: donation.feeMinor,
			currency: donation.currency,
			receivedAt: donation.receivedAt,
			receiptSentAt: donation.receiptSentAt,
			contactId: donation.contactId,
			donorName: donation.donorName,
			benefitDescription: donation.benefitDescription,
			benefitValueMinor: donation.nonDeductibleMinor,
			donorStreet: donation.donorStreet,
			donorCity: donation.donorCity,
			donorState: donation.donorState,
			donorPostalCode: donation.donorPostalCode,
			donorCountry: donation.donorCountry,
			chosenMethod: donation.chosenMethod
		})
		.from(donation)
		.where(eq(donation.id, id))
		.limit(1);
	if (row === undefined) return null;

	// a refund row's dispute, where it has one, is lost or refunded (`refundStands`): a loss is no
	// refund, and a refund's close is dated by the refund (`closedByRefund` in ./reverse.ts).
	const notLost = sql`${dispute.outcome} is not 'lost'`;
	const [summaries, attempts, [taken]] = await Promise.all([
		readContactSummaries(db, [row.contactId]),
		db
			.select(ATTEMPT_COLUMNS)
			.from(payment)
			.leftJoin(dispute, eq(dispute.paymentId, payment.id))
			.where(eq(payment.donationId, id)),
		db
			.select({
				standingMinor: sql<number>`coalesce(sum(${payment.amountMinor}), 0)`,
				refundedMinor: sql<number>`coalesce(sum(case when ${notLost} then ${payment.amountMinor} else 0 end), 0)`,
				lastRefundedAt:
					sql<Date | null>`max(case when ${notLost} then coalesce(${dispute.closedAt}, ${payment.occurredAt}) end)`.mapWith(
						payment.occurredAt
					)
			})
			.from(payment)
			.leftJoin(dispute, eq(dispute.paymentId, payment.id))
			.where(and(eq(payment.donationId, id), refundStands(db, payment)))
	]);
	const {
		contactId,
		donorName: giftDonorName,
		benefitDescription,
		benefitValueMinor,
		donorStreet,
		donorCity,
		donorState,
		donorPostalCode,
		donorCountry,
		chosenMethod,
		...gift
	} = row;
	const summary = summaries.get(contactId);
	const settled = attempts.filter((a) => a.direction === 'inbound' && a.status === 'succeeded');
	const collected = sum(settled);
	const refundedWhole = collected > 0 && (taken?.refundedMinor ?? 0) >= collected;
	return {
		...gift,
		benefit: benefitOf({ benefitDescription, benefitValueMinor }),
		// the donor row cannot be missing — see `listDonations` above for why, and for the word.
		donorName: giftDonorName ?? summary?.displayName ?? 'Unknown donor',
		donorEmail: summary?.primaryEmail ?? null,
		donorAddress: donorAddressOf({
			donorStreet,
			donorCity,
			donorState,
			donorPostalCode,
			donorCountry
		}),
		status: projectStatus(attempts),
		method: projectRail(attempts, chosenMethod)?.method ?? null,
		coinReceived: projectCoinReceived(attempts),
		inBooks: settled.length > 0,
		remainingMinor: Math.max(0, collected - (taken?.standingMinor ?? 0)),
		refundedAt: refundedWhole ? (taken?.lastRefundedAt ?? null) : null
	};
}
