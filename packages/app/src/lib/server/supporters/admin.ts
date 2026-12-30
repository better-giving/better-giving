import { and, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { endedDayOf, isFundraiserEnded } from '../../supporters/end-date';
import type { Db } from '../db/client';
import { supporter, supporterPage } from '../db/schema';
import { fundraiserRaised } from './pages';
import { closeEnded } from './review';

// staff's side of supporter fundraisers: hiding one or showing it again, and ending a live campaign
// (`endFundraiserByStaff`). each is behind the staff gate, and the routes that call
// these gate on it; the organisation setting is `supporterFundraisersEnabled` and
// `setSupporterFundraisersEnabled` in ../org/queries.ts, gated on `STAFF_USER_ID` like the
// deployer's other settings.

/** how many campaigns staff's list holds at a time (`staffBatch` in ./review-views.ts). */
export const SUPPORTER_PAGE_LIST_LIMIT = 50;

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
	const [written] = await db.batch([
		db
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
			}),
		closeEnded(db, now, { pageId })
	]);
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
