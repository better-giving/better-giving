import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { href } from 'react-router';
import { imageSrc } from '../../page/image-src';
import {
	effectiveStatus,
	endedDayOf,
	isFundraiserEnded,
	plannedEndDayOf
} from '../../supporters/end-date';
import type { Db } from '../db/client';
import { cutBatch, type KeysetCursor, keysetCursorText, past } from '../db/keyset-cursor';
import { supporter, supporterPage, type SupporterPageStatus } from '../db/schema';
import { smartGoal } from '../pages/goal';
import { fundraiserRaised, type Raised, raisedByPage } from './pages';

// staff's side of supporter fundraisers: every page, hiding one or showing it again, and ending a
// live campaign (`endFundraiserByStaff`). each is behind the staff gate, and the routes that call
// these gate on it; the organisation setting is `supporterFundraisersEnabled` and
// `setSupporterFundraisersEnabled` in ../org/queries.ts, gated on `STAFF_USER_ID` like the
// deployer's other settings.

/** one fundraiser as staff's list shows it. */
export type FundraiserListing = Raised & {
	readonly id: string;
	readonly supporterName: string;
	readonly supporterEmail: string;
	readonly title: string;
	readonly slug: string;
	readonly photoId: string | null;
	readonly goalMinor: number | null;
	readonly currency: string;
	readonly status: SupporterPageStatus;
	readonly hidden: boolean;
	readonly hiddenNote: string | null;
	/** whether its supporter ever published it: a page never published has no public face. */
	readonly published: boolean;
	readonly createdAt: Date;
	/** when it was ended by hand; null when ended only by planned date or still open. */
	readonly endedAt: Date | null;
	/** when the campaign stops taking gifts on its own; null for none. */
	readonly endsAt: Date | null;
	/** the IANA time zone `endsAt` was chosen in; null for none. */
	readonly endsZone: string | null;
	/** the planned end date (`YYYY-MM-DD`) while open; null once ended or with none. */
	readonly endsOn: string | null;
	/** the calendar day (`YYYY-MM-DD`) it ended on once ended; null while open. */
	readonly endedOn: string | null;
};

/**
 * how many fundraisers staff's list holds at a time. the batch's ids are bound into the read of what
 * each has raised, one parameter per id, which keeps that read far under SQLite's
 * `SQLITE_MAX_VARIABLE_NUMBER` (https://www.sqlite.org/limits.html).
 */
export const SUPPORTER_PAGE_LIST_LIMIT = 50;

/** one batch of staff's list, how many fundraisers there are in all, and the cursor past it. */
export type FundraiserBatch = {
	readonly pages: readonly FundraiserListing[];
	readonly total: number;
	readonly next: string | null;
};

/** SQL predicate matching rows whose effective lifecycle at `now` is `status`. */
function statusMatches(status: SupporterPageStatus, now: Date) {
	const expired = and(isNotNull(supporterPage.endsAt), lte(supporterPage.endsAt, now));
	const notExpired = or(isNull(supporterPage.endsAt), gt(supporterPage.endsAt, now));
	if (status === 'ended') return or(eq(supporterPage.status, 'ended'), expired);
	return and(eq(supporterPage.status, status), notExpired);
}

/**
 * the batch of fundraisers after `after`, or from the newest, newest first by when each was started
 * and then by id; `supporter_page_created_idx` is the order. `statuses` narrows the batch and the
 * count alike by effective status at `now`, and an empty list is every page.
 */
export async function listAllFundraisers(
	db: Db,
	after: KeysetCursor | null,
	statuses: readonly SupporterPageStatus[] = [],
	now: Date = new Date()
): Promise<FundraiserBatch> {
	const kept =
		statuses.length === 0 ? undefined : or(...statuses.map((s) => statusMatches(s, now)));
	const [rows, [counted]] = await Promise.all([
		db
			.select({
				id: supporterPage.id,
				supporterName: supporter.name,
				supporterEmail: supporter.email,
				title: supporterPage.title,
				slug: supporterPage.slug,
				photoId: supporterPage.photoId,
				goalMinor: supporterPage.goalMinor,
				goalSmart: supporterPage.goalSmart,
				currency: supporterPage.currency,
				status: supporterPage.status,
				hiddenAt: supporterPage.hiddenAt,
				hiddenNote: supporterPage.hiddenNote,
				publishedAt: supporterPage.publishedAt,
				createdAt: supporterPage.createdAt,
				endedAt: supporterPage.endedAt,
				endsAt: supporterPage.endsAt,
				endsZone: supporterPage.endsZone
			})
			.from(supporterPage)
			.innerJoin(supporter, eq(supporter.id, supporterPage.supporterId))
			.where(and(kept, past(supporterPage.createdAt, supporterPage.id, after)))
			.orderBy(desc(supporterPage.createdAt), desc(supporterPage.id))
			.limit(SUPPORTER_PAGE_LIST_LIMIT + 1),
		db.select({ total: sql<number>`count(*)` }).from(supporterPage).where(kept)
	]);
	const { batch, next } = cutBatch(rows, SUPPORTER_PAGE_LIST_LIMIT, (last) =>
		keysetCursorText({ at: last.createdAt.getTime(), id: last.id })
	);
	const raised = await raisedByPage(
		db,
		inArray(
			supporterPage.id,
			batch.map((row) => row.id)
		)
	);
	const nowMs = now.getTime();
	return {
		pages: batch.map(({ hiddenAt, publishedAt, goalSmart, ...row }) => {
			const ended = isFundraiserEnded(row, nowMs);
			const raisedForRow = raised(row.id);
			return {
				...row,
				...raisedForRow,
				goalMinor: goalSmart ? smartGoal(raisedForRow.raisedMinor) : row.goalMinor,
				status: effectiveStatus(row, nowMs),
				hidden: hiddenAt !== null,
				published: publishedAt !== null,
				endsOn: ended ? null : plannedEndDayOf(row),
				endedOn: endedDayOf(row, nowMs)
			};
		}),
		total: counted?.total ?? 0,
		next
	};
}

/**
 * a fundraiser as staff's list is handed it, by the screen's loader and by Load more alike. View goes
 * to the public address, or to the staff preview for a page the public cannot see: hidden, or never
 * published.
 */
export function listedRow(page: FundraiserListing) {
	const unseen = page.hidden || !page.published;
	return {
		id: page.id,
		supporterName: page.supporterName,
		supporterEmail: page.supporterEmail,
		title: page.title,
		photo: page.photoId === null ? null : imageSrc(page.photoId),
		viewHref: unseen
			? href('/admin/supporter-pages/:id/preview', { id: page.id })
			: href('/f/:slug', { slug: page.slug }),
		goalMinor: page.goalMinor,
		raisedMinor: page.raisedMinor,
		currency: page.currency,
		status: page.status,
		hidden: page.hidden,
		endedAt: page.endedAt?.toISOString() ?? null,
		endsOn: page.endsOn,
		endedOn: page.endedOn
	};
}

/**
 * takes a fundraiser off its address: it reads as not found to the public and takes no gift
 * (./gifts.ts) until shown again. a second hide keeps the first one's time and writes the note it
 * carries, null for none.
 */
export async function hideFundraiser(
	db: Db,
	pageId: string,
	note: string | null,
	now: Date
): Promise<'hidden' | 'not_found'> {
	const written = await db
		.update(supporterPage)
		.set({
			hiddenAt: sql`coalesce(${supporterPage.hiddenAt}, ${now.getTime()})`,
			hiddenNote: note,
			updatedAt: now
		})
		.where(eq(supporterPage.id, pageId))
		.returning({ id: supporterPage.id });
	return written.length > 0 ? 'hidden' : 'not_found';
}

/** puts a hidden fundraiser back as it stands, its note cleared. */
export async function showFundraiser(db: Db, pageId: string): Promise<'shown' | 'not_found'> {
	const written = await db
		.update(supporterPage)
		.set({ hiddenAt: null, hiddenNote: null })
		.where(eq(supporterPage.id, pageId))
		.returning({ id: supporterPage.id });
	return written.length > 0 ? 'shown' : 'not_found';
}

export type StaffEndResult =
	| {
			readonly kind: 'ended';
			readonly supporterId: string;
			readonly title: string;
			readonly slug: string;
			readonly currency: string;
			readonly hidden: boolean;
			readonly endedAt: Date;
			readonly endedOn: string | null;
			readonly endsZone: string | null;
	  }
	| { readonly kind: 'already_ended'; readonly endedAt: Date; readonly endedOn: string | null }
	| { readonly kind: 'not_live' }
	| { readonly kind: 'not_found' };

/**
 * only the request that changes a live campaign to `ended` gets the details that trigger
 * the email in ./screen.ts. concurrent requests see `already_ended`.
 */
export async function endFundraiserByStaff(
	db: Db,
	pageId: string,
	now: Date
): Promise<StaffEndResult> {
	const notExpired = or(isNull(supporterPage.endsAt), gt(supporterPage.endsAt, now));
	const written = await db
		.update(supporterPage)
		.set({ status: 'ended', endedAt: now, updatedAt: now })
		.where(and(eq(supporterPage.id, pageId), eq(supporterPage.status, 'live'), notExpired))
		.returning({
			endsAt: supporterPage.endsAt,
			supporterId: supporterPage.supporterId,
			title: supporterPage.title,
			slug: supporterPage.slug,
			currency: supporterPage.currency,
			hiddenAt: supporterPage.hiddenAt,
			endsZone: supporterPage.endsZone
		});
	const [row] = written;
	if (!row) {
		const [existing] = await db
			.select({
				status: supporterPage.status,
				endsAt: supporterPage.endsAt,
				endedAt: supporterPage.endedAt,
				endsZone: supporterPage.endsZone
			})
			.from(supporterPage)
			.where(eq(supporterPage.id, pageId));
		if (!existing) return { kind: 'not_found' };
		const endedAt = existing.endedAt ?? existing.endsAt;
		if (!endedAt || !isFundraiserEnded(existing, now.getTime())) return { kind: 'not_live' };
		return { kind: 'already_ended', endedAt, endedOn: endedDayOf(existing, now.getTime()) };
	}
	return {
		kind: 'ended',
		supporterId: row.supporterId,
		title: row.title,
		slug: row.slug,
		currency: row.currency,
		hidden: row.hiddenAt !== null,
		endedAt: now,
		endedOn: endedDayOf({ ...row, status: 'ended', endedAt: now }, now.getTime()),
		endsZone: row.endsZone
	};
}

/** ./screen.ts reads the totals after the write so a ledger failure cannot undo the end. */
export async function readEndNotice(db: Db, pageId: string, supporterId: string) {
	const [[owner], raised] = await Promise.all([
		db.select({ email: supporter.email }).from(supporter).where(eq(supporter.id, supporterId)),
		fundraiserRaised(db, pageId)
	]);
	if (!owner) throw new Error(`supporter ${supporterId} missing for page ${pageId}`);
	return { email: owner.email, raisedMinor: raised.raisedMinor, donors: raised.donors };
}
