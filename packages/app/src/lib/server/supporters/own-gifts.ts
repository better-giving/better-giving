import { FREQUENCY_LABELS } from '@better-giving/form/v1';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { href } from 'react-router';
import { formatMinor } from '../../donations/money';
import { sharesText } from '../../donations/shares';
import {
	DONATION_STATUS_LABELS,
	DONATION_STATUSES,
	type DonationStatus
} from '../../donations/statuses';
import { projectTribute } from '../../donations/tributes';
import { FORM_CURRENCY } from '../../forms/amounts';
import type { ListedOwnGift } from '../../supporter/dashboard/gifts';
import { type FilterDef, readFilter } from '../../table-filters';
import { isRateLimited, supporterReceiptRateLimitKey } from '../api/rate-limit';
import type { Db } from '../db/client';
import { inPage } from '../db/id-set';
import { cutBatch, type KeysetCursor, keysetCursorText, past } from '../db/keyset-cursor';
import {
	contact,
	dispute,
	donation,
	page,
	payment,
	pledge,
	program,
	recurringPlan,
	supporterPage
} from '../db/schema';
import { donorAddressOf } from '../donations/donor-address';
import {
	ATTEMPT_COLUMNS,
	type AttemptRow,
	DONATION_LIST_LIMIT,
	decidingAttempt,
	GIFT_INTERVAL,
	giftStatus,
	projectCoinReceived,
	projectRail,
	projectStatus,
	refundedMinorOf
} from '../donations/queries';
import { RAIL_LABELS } from '../donations/rails';
import { type ReceiptDeps, sendGrantReceivedCopy, sendReceiptCopy } from '../donations/receipt';
import type { CryptoReceived, PledgeReceived } from '../email/receipt';
import type { PayableCoin } from '../payments/provider';
import type { RateLimiter } from '../runtime/rate-limiter';
import type { SignedInSupporter } from './session';

// a signed-in person's own gifts: read across every unarchived contact row that carries their
// verified address (case ignored), so duplicate contacts with the same email never hide a gift.
// leaves out processor fees, covered-fee breakdowns and staff notes.
//
// every read and receipt resend is scoped strictly to the signed-in address, never to a contact id
// or gift id in a URL alone.

/** one gift as My gifts and gifts.csv show it. */
export type OwnGift = {
	readonly id: string;
	readonly receivedAt: Date;
	readonly status: DonationStatus;
	/** what the gift supported, linked while that page is still public. */
	readonly supports: {
		readonly name: string;
		readonly href: string | null;
	};
	readonly frequency: string;
	/** rail label (`RAIL_LABELS`): the one paid on or tried, else the one chosen, or null without either. */
	readonly method: string | null;
	/** formatted coin received on a crypto gift (`0.05 ETH`), or null. */
	readonly coin: string | null;
	/** what the donor gave, in minor units of `currency`. */
	readonly amountMinor: number;
	/** minor units refunded on a refunded or partly refunded gift, else 0. */
	readonly refundedMinor: number;
	readonly currency: string;
	/** whether Email receipt is offered on this row (`completed` or `partially_refunded`). */
	readonly canEmailReceipt: boolean;
};

export type OwnGiftBatch = {
	readonly gifts: readonly OwnGift[];
	readonly next: string | null;
	/** distinct statuses this person has across all their gifts, in `DONATION_STATUSES` order. */
	readonly availableStatuses: readonly DonationStatus[];
};

/** `0.05000000` + `eth` -> `0.05 ETH`. */
export function formatCoinAmount(amount: string, coin: string): string {
	const trimmed = amount.includes('.') ? amount.replace(/\.?0+$/, '') : amount;
	return `${trimmed} ${coin.toUpperCase()}`;
}

/** every unarchived contact id carrying `email` (case-insensitive, indexed on `lower(primary_email)`). */
export async function donorContactIds(db: Db, email: string): Promise<string[]> {
	const rows = await db
		.select({ id: contact.id })
		.from(contact)
		.where(and(sql`lower(${contact.primaryEmail}) = lower(${email})`, isNull(contact.archivedAt)));
	return rows.map((row) => row.id);
}

/**
 * one batch of the signed-in person's gifts, newest first. when `includeStatuses` is true (the
 * screen's initial load), also returns every distinct status across all of their gifts so the
 * status filter lists only statuses they have.
 */
export async function listOwnGifts(
	db: Db,
	email: string,
	orgName: string,
	options: {
		readonly statuses?: readonly DonationStatus[];
		readonly after?: KeysetCursor | null;
		readonly limit?: number;
		readonly includeStatuses?: boolean;
		readonly contactIds?: readonly string[];
	} = {}
): Promise<OwnGiftBatch> {
	const {
		statuses = [],
		after = null,
		limit = DONATION_LIST_LIMIT,
		includeStatuses = false
	} = options;
	const contactIds = options.contactIds ?? (await donorContactIds(db, email));
	if (contactIds.length === 0) return { gifts: [], next: null, availableStatuses: [] };

	const byOwner = inPage(donation.contactId, contactIds);
	const statusExpr = giftStatus(db);

	const [rows, statusRows] = await Promise.all([
		db
			.select({
				id: donation.id,
				totalMinor: donation.totalMinor,
				currency: donation.currency,
				receivedAt: donation.receivedAt,
				programId: donation.programId,
				programName: program.name,
				programArchivedAt: program.archivedAt,
				pageType: page.type,
				pageName: page.name,
				pageSlug: page.slug,
				pagePublished: page.published,
				supporterPageTitle: supporterPage.title,
				supporterPageSlug: supporterPage.slug,
				supporterPageStatus: supporterPage.status,
				supporterPageHiddenAt: supporterPage.hiddenAt,
				supporterPagePublishedAt: supporterPage.publishedAt,
				interval: GIFT_INTERVAL,
				chosenMethod: donation.chosenMethod
			})
			.from(donation)
			.leftJoin(program, eq(donation.programId, program.id))
			.leftJoin(page, eq(page.formId, donation.formId))
			.leftJoin(supporterPage, eq(donation.supporterPageId, supporterPage.id))
			.leftJoin(recurringPlan, eq(donation.recurringId, recurringPlan.id))
			.where(
				and(
					byOwner,
					statuses.length === 0 ? undefined : inArray(statusExpr, [...statuses]),
					past(donation.receivedAt, donation.id, after)
				)
			)
			.orderBy(desc(donation.receivedAt), desc(donation.id))
			.limit(limit + 1),
		includeStatuses
			? db.selectDistinct({ status: statusExpr }).from(donation).where(byOwner)
			: Promise.resolve([])
	]);

	const { batch, next } = cutBatch(rows, limit, (last) =>
		keysetCursorText({ at: last.receivedAt.getTime(), id: last.id })
	);

	const attemptsByGift = new Map<string, AttemptRow[]>();
	if (batch.length > 0) {
		const attempts = await db
			.select(ATTEMPT_COLUMNS)
			.from(payment)
			.leftJoin(dispute, eq(dispute.paymentId, payment.id))
			.where(
				inPage(
					payment.donationId,
					batch.map((row) => row.id)
				)
			);
		for (const attempt of attempts) {
			const held = attemptsByGift.get(attempt.donationId);
			if (held) held.push(attempt);
			else attemptsByGift.set(attempt.donationId, [attempt]);
		}
	}

	const gifts: OwnGift[] = batch.map((row) => {
		const attempts = attemptsByGift.get(row.id) ?? [];
		const status = projectStatus(attempts);
		const rail = projectRail(attempts, row.chosenMethod);
		const coinReceived = projectCoinReceived(attempts);
		return {
			id: row.id,
			receivedAt: row.receivedAt,
			status,
			supports: supportsOf(row, orgName),
			frequency: FREQUENCY_LABELS[row.interval ?? 'one_time'],
			method: rail === null ? null : RAIL_LABELS[rail.method],
			coin: coinReceived === null ? null : formatCoinAmount(coinReceived.amount, coinReceived.coin),
			amountMinor: row.totalMinor,
			refundedMinor:
				status === 'partially_refunded' || status === 'refunded' ? refundedMinorOf(attempts) : 0,
			currency: row.currency,
			canEmailReceipt: status === 'completed' || status === 'partially_refunded'
		};
	});

	const seen = new Set(statusRows.map((row) => row.status));
	const availableStatuses = DONATION_STATUSES.filter((status) => seen.has(status));

	return { gifts, next, availableStatuses };
}

function supportsOf(
	row: {
		readonly programId: string | null;
		readonly programName: string | null;
		readonly programArchivedAt: Date | null;
		readonly pageType: 'donation_page' | 'campaign' | null;
		readonly pageName: string | null;
		readonly pageSlug: string | null;
		readonly pagePublished: boolean | null;
		readonly supporterPageTitle: string | null;
		readonly supporterPageSlug: string | null;
		readonly supporterPageStatus: 'pending' | 'live' | 'ended' | null;
		readonly supporterPageHiddenAt: Date | null;
		readonly supporterPagePublishedAt: Date | null;
	},
	orgName: string
): OwnGift['supports'] {
	if (row.supporterPageTitle !== null) {
		const publicSupporter =
			row.supporterPageSlug !== null &&
			row.supporterPageHiddenAt === null &&
			row.supporterPageStatus !== 'pending' &&
			row.supporterPagePublishedAt !== null;
		return {
			name: row.supporterPageTitle,
			href:
				publicSupporter && row.supporterPageSlug !== null
					? href('/f/:slug', { slug: row.supporterPageSlug })
					: null
		};
	}
	if (row.pageType === 'campaign' && row.pageName !== null) {
		return {
			name: row.pageName,
			href:
				row.pagePublished && row.pageSlug !== null ? href('/:slug', { slug: row.pageSlug }) : null
		};
	}
	if (row.programId !== null && row.programName !== null) {
		return {
			name: row.programName,
			href: row.programArchivedAt === null ? href('/programs/:id', { id: row.programId }) : null
		};
	}
	return { name: orgName, href: '/' };
}

export type OwnReceiptDeps = ReceiptDeps & {
	readonly receiptLimiter: RateLimiter | undefined;
	readonly payableCoins?: () => Promise<readonly PayableCoin[]>;
};

export type OwnReceiptOutcome = 'sent' | 'not_found' | 'too_many' | 'failed';

/**
 * emails a fresh copy of `donationId`'s receipt (or DAF thank-you) to the signed-in address alone,
 * without touching `receipt_sent_at`. returns `not_found` for a gift belonging to another address
 * or one in a status that carries no receipt, and `too_many` once the supporter's bucket is spent.
 */
export async function sendOwnGiftReceipt(
	deps: OwnReceiptDeps,
	signedIn: Pick<SignedInSupporter, 'supporterId' | 'email'>,
	donationId: string
): Promise<OwnReceiptOutcome> {
	if (
		await isRateLimited(deps.receiptLimiter, supporterReceiptRateLimitKey(signedIn.supporterId))
	) {
		return 'too_many';
	}
	const contactIds = await donorContactIds(deps.db, signedIn.email);
	if (contactIds.length === 0) return 'not_found';

	const [row] = await deps.db
		.select({
			id: donation.id,
			totalMinor: donation.totalMinor,
			nonDeductibleMinor: donation.nonDeductibleMinor,
			feeMinor: donation.feeMinor,
			currency: donation.currency,
			receivedAt: donation.receivedAt,
			tributeKind: donation.tributeKind,
			tributeHonoree: donation.tributeHonoree,
			donorStreet: donation.donorStreet,
			donorCity: donation.donorCity,
			donorState: donation.donorState,
			donorPostalCode: donation.donorPostalCode,
			donorCountry: donation.donorCountry,
			benefitDescription: donation.benefitDescription,
			donorName: sql<string>`coalesce(${donation.donorName}, ${contact.displayName})`,
			programName: program.name,
			pledgeMethod: pledge.method,
			pledgeTicker: pledge.ticker,
			pledgeSharesMillionths: pledge.sharesMillionths,
			pledgeCustodian: pledge.custodian
		})
		.from(donation)
		.innerJoin(contact, eq(contact.id, donation.contactId))
		.leftJoin(program, eq(program.id, donation.programId))
		.leftJoin(pledge, eq(pledge.donationId, donation.id))
		.where(and(eq(donation.id, donationId), inPage(donation.contactId, contactIds)))
		.limit(1);
	if (!row) return 'not_found';

	const attempts = await deps.db
		.select(ATTEMPT_COLUMNS)
		.from(payment)
		.leftJoin(dispute, eq(dispute.paymentId, payment.id))
		.where(eq(payment.donationId, row.id));
	const status = projectStatus(attempts);
	if (status !== 'completed' && status !== 'partially_refunded') return 'not_found';

	const deciding = decidingAttempt(attempts);
	if (deciding?.method === 'daf') {
		return sendGrantReceivedCopy(
			deps,
			{
				donationId: row.id,
				donorName: row.donorName,
				amountMinor: row.totalMinor - row.feeMinor,
				currency: row.currency,
				tribute: projectTribute(row.tributeKind, row.tributeHonoree)
			},
			signedIn.email
		);
	}

	const crypto = deciding ? await cryptoCopy(deps, deciding) : null;
	const receivedPledge = pledgeCopy(row);
	return sendReceiptCopy(
		deps,
		{
			donationId: row.id,
			donorName: row.donorName,
			donorAddress: donorAddressOf(row),
			contribution: {
				totalMinor: row.totalMinor,
				nonDeductibleMinor: row.nonDeductibleMinor,
				coveredFeeMinor: row.feeMinor,
				currency: receivedPledge ? FORM_CURRENCY : row.currency,
				receivedAt: row.receivedAt
			},
			tribute: projectTribute(row.tributeKind, row.tributeHonoree),
			program: row.programName,
			benefit: row.benefitDescription,
			crypto,
			...(receivedPledge === undefined ? {} : { pledge: receivedPledge })
		},
		signedIn.email
	);
}

async function cryptoCopy(
	deps: OwnReceiptDeps,
	attempt: AttemptRow
): Promise<CryptoReceived | null> {
	if (attempt.coin === null || attempt.coinAmount === null) return null;
	let coins: readonly PayableCoin[] | null = null;
	try {
		coins = deps.payableCoins === undefined ? null : await deps.payableCoins();
	} catch {
		// fall back to uppercase code when the coin list cannot be read.
	}
	const listed = coins?.find((coin) => coin.coin === attempt.coin);
	return {
		coinName: listed?.name ?? attempt.coin.toUpperCase(),
		network: attempt.coinNetwork,
		coinAmount: attempt.coinAmount
	};
}

function pledgeCopy(row: {
	readonly pledgeMethod: 'stock' | 'ira_qcd' | null;
	readonly pledgeTicker: string | null;
	readonly pledgeSharesMillionths: number | null;
	readonly pledgeCustodian: string | null;
}): PledgeReceived | undefined {
	if (
		row.pledgeMethod === 'stock' &&
		row.pledgeTicker !== null &&
		row.pledgeSharesMillionths !== null
	) {
		return {
			method: 'stock',
			ticker: row.pledgeTicker,
			shares: sharesText(row.pledgeSharesMillionths)
		};
	}
	if (row.pledgeMethod === 'ira_qcd') {
		return { method: 'ira_qcd' };
	}
	return undefined;
}

/** the Status column filter definition, narrowed to the statuses this donor actually has. */
export function ownGiftFilterDef(availableStatuses: readonly DonationStatus[]): FilterDef {
	return {
		param: 'status',
		column: 'status',
		label: 'Status',
		allLabel: 'All statuses',
		options: availableStatuses.map((value) => ({ value, label: DONATION_STATUS_LABELS[value] })),
		defaultSel: []
	};
}

const ALL_STATUSES_DEF = ownGiftFilterDef(DONATION_STATUSES);

/** the valid status values read from `?status=…`; unknown tokens are dropped. */
export function readOwnGiftStatuses(search: URLSearchParams): DonationStatus[] {
	return readFilter(search, ALL_STATUSES_DEF) as DonationStatus[];
}

/** formats `OwnGift` rows for My gifts and Load more. */
export function serializeOwnGifts(gifts: readonly OwnGift[]): ListedOwnGift[] {
	return gifts.map((gift) => ({
		id: gift.id,
		receivedAt: gift.receivedAt.toISOString(),
		receivedOn: gift.receivedAt.toISOString().slice(0, 10),
		status: gift.status,
		supports: gift.supports,
		frequency: gift.frequency,
		method: gift.method,
		coin: gift.coin,
		amount: formatMinor(gift.amountMinor, gift.currency),
		refunded:
			gift.status === 'partially_refunded' && gift.refundedMinor > 0
				? formatMinor(gift.refundedMinor, gift.currency)
				: null,
		canEmailReceipt: gift.canEmailReceipt
	}));
}
