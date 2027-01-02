import { and, desc, eq, gt, isNull, ne, or, type SQL } from 'drizzle-orm';
import { effectiveStatus, resolveSupporterEndDate } from '../../supporters/end-date';
import { resolveSupporterGoal, type SupporterEdit } from '../../supporters/input';
import type { Db } from '../db/client';
import { sqliteResultCode } from '../db/rejection';
import { supporterPage, type SupporterPageStatus } from '../db/schema';
import { freeLetGoStatements, unheldBeyond } from '../images/free';
import { readRaisedThroughFundraisers } from '../ledger/queries';
import { smartGoal } from '../pages/goal';

// a supporter's own fundraisers: what each has raised, the list, one page whole, direct edits to a
// live page, and the supporter’s final end. every read and write takes the signed-in supporter and
// answers only for their own pages, so another supporter's page id is not-found here exactly as an
// unknown one is.

/** the ledger supplies the amount, gift count and distinct donor count on every read. */
export type Raised = {
	readonly raisedMinor: number;
	readonly gifts: number;
	readonly donors: number;
};

const NOTHING_RAISED: Raised = { raisedMinor: 0, gifts: 0, donors: 0 };

/** what each page `where` admits has raised, by page id; a page with no gift reads as nothing. */
async function raisedByPage(db: Db, where: SQL): Promise<(pageId: string) => Raised> {
	const rows = await readRaisedThroughFundraisers(db, where);
	const byPage = new Map(
		rows.map((row): [string, Raised] => [
			row.pageId,
			{ raisedMinor: row.raisedMinor, gifts: row.gifts, donors: row.donors }
		])
	);
	return (pageId) => byPage.get(pageId) ?? NOTHING_RAISED;
}

/** what one fundraiser has raised. */
export async function fundraiserRaised(db: Db, pageId: string): Promise<Raised> {
	return (await raisedByPage(db, eq(supporterPage.id, pageId)))(pageId);
}

/** one of a supporter's pages, as their list shows it. */
export type OwnFundraiserListing = Raised & {
	readonly id: string;
	readonly slug: string;
	readonly title: string;
	readonly photoId: string | null;
	readonly status: SupporterPageStatus;
	/** staff took it down; it serves nothing and takes no gift until shown again. */
	readonly hidden: boolean;
	/** the stored fixed goal in minor units; null for no goal or a smart goal. */
	readonly goalMinor: number | null;
	readonly goalSmart: boolean;
	/** the effective goal donors see (the current smart-goal step or the fixed goal); null for none. */
	readonly targetMinor: number | null;
	readonly currency: string;
	/** the settings row its donation form takes gifts through. */
	readonly formId: string;
	/** when staff first published it; null for a page the public has never seen, ended or not. */
	readonly publishedAt: Date | null;
	/** when it was ended by hand; null when ended only by planned date or still open. */
	readonly endedAt: Date | null;
	/** when the campaign stops taking gifts on its own; null for none. */
	readonly endsAt: Date | null;
	/** the IANA time zone `endsAt` was chosen in; null for none. */
	readonly endsZone: string | null;
};

/** the supporter's own pages, newest first. */
export async function listOwnFundraisers(
	db: Db,
	supporterId: string,
	now: Date = new Date()
): Promise<OwnFundraiserListing[]> {
	const [rows, raised] = await Promise.all([
		db
			.select({
				id: supporterPage.id,
				slug: supporterPage.slug,
				title: supporterPage.title,
				photoId: supporterPage.photoId,
				status: supporterPage.status,
				hiddenAt: supporterPage.hiddenAt,
				goalMinor: supporterPage.goalMinor,
				goalSmart: supporterPage.goalSmart,
				currency: supporterPage.currency,
				formId: supporterPage.formId,
				publishedAt: supporterPage.publishedAt,
				endedAt: supporterPage.endedAt,
				endsAt: supporterPage.endsAt,
				endsZone: supporterPage.endsZone
			})
			.from(supporterPage)
			.where(eq(supporterPage.supporterId, supporterId))
			.orderBy(desc(supporterPage.createdAt), desc(supporterPage.id)),
		raisedByPage(db, eq(supporterPage.supporterId, supporterId))
	]);
	const nowMs = now.getTime();
	return rows.map(({ hiddenAt, ...row }) => {
		const raisedForRow = raised(row.id);
		return {
			...row,
			status: row.status === 'pending' ? 'pending' : effectiveStatus(row, nowMs),
			hidden: hiddenAt !== null,
			targetMinor: row.goalSmart ? smartGoal(raisedForRow.raisedMinor) : row.goalMinor,
			...raisedForRow
		};
	});
}

/** how many pages a supporter has, whatever state each is in. */
export function countOwnFundraisers(db: Db, supporterId: string): Promise<number> {
	return db.$count(supporterPage, eq(supporterPage.supporterId, supporterId));
}

/** one of a supporter's pages, whole, as its edit screen reads it. */
export type OwnFundraiser = OwnFundraiserListing & {
	readonly startedAt: Date;
	readonly story: string;
	/** staff's note on why they hid it, which no supporter screen shows; null with none or while shown. */
	readonly hiddenNote: string | null;
};

/** `pageId` where `supporterId` owns it, and never otherwise. */
const owned = (supporterId: string, pageId: string) =>
	and(eq(supporterPage.id, pageId), eq(supporterPage.supporterId, supporterId));

/** the supporter's page `pageId`, or null where it is not theirs or not there. */
export async function readOwnFundraiser(
	db: Db,
	supporterId: string,
	pageId: string,
	now: Date = new Date()
): Promise<OwnFundraiser | null> {
	const [row] = await db
		.select({
			id: supporterPage.id,
			slug: supporterPage.slug,
			title: supporterPage.title,
			story: supporterPage.story,
			photoId: supporterPage.photoId,
			status: supporterPage.status,
			hiddenAt: supporterPage.hiddenAt,
			hiddenNote: supporterPage.hiddenNote,
			goalMinor: supporterPage.goalMinor,
			goalSmart: supporterPage.goalSmart,
			currency: supporterPage.currency,
			formId: supporterPage.formId,
			startedAt: supporterPage.createdAt,
			publishedAt: supporterPage.publishedAt,
			endedAt: supporterPage.endedAt,
			endsAt: supporterPage.endsAt,
			endsZone: supporterPage.endsZone
		})
		.from(supporterPage)
		.where(owned(supporterId, pageId));
	if (!row) return null;
	const { hiddenAt, ...page } = row;
	const raised = await fundraiserRaised(db, pageId);
	return {
		...page,
		status: page.status === 'pending' ? 'pending' : effectiveStatus(page, now.getTime()),
		hidden: hiddenAt !== null,
		targetMinor: page.goalSmart ? smartGoal(raised.raisedMinor) : page.goalMinor,
		...raised
	};
}

/** whether the page has not reached any planned end date as of `now`. */
const notExpired = (now: Date) => or(isNull(supporterPage.endsAt), gt(supporterPage.endsAt, now));

/** what a live campaign's direct save returns. */
export type OwnEdit =
	| 'saved'
	| 'photo_missing'
	| 'not_found'
	| { readonly kind: 'end_date_invalid'; readonly error: string };

async function editableLiveState(
	db: Db,
	supporterId: string,
	pageId: string,
	now: Date
): Promise<{
	readonly photoId: string | null;
	readonly endsAt: Date | null;
	readonly endsZone: string | null;
} | null> {
	const [row] = await db
		.select({
			photoId: supporterPage.photoId,
			endsAt: supporterPage.endsAt,
			endsZone: supporterPage.endsZone
		})
		.from(supporterPage)
		.where(
			and(
				owned(supporterId, pageId),
				eq(supporterPage.status, 'live'),
				isNull(supporterPage.hiddenAt),
				notExpired(now)
			)
		);
	return row ?? null;
}

/**
 * writes a supporter's edit directly onto their live page's title, goal, story, photo and planned
 * end date, in one `batch()` with any replaced photo freed where nothing else names it
 * (../images/free.ts). guarded on the page being live, visible, not past its end date, and still
 * holding the photo read before the write.
 */
export async function editOwnFundraiser(
	db: Db,
	supporterId: string,
	pageId: string,
	input: SupporterEdit,
	now: Date
): Promise<OwnEdit> {
	let before = await editableLiveState(db, supporterId, pageId, now);
	while (before !== null) {
		const end = resolveSupporterEndDate({
			day: input.end_date,
			timeZone: input.time_zone,
			now: now.getTime(),
			held: before
		});
		if (!end.ok) return { kind: 'end_date_invalid', error: end.error };
		const held = before.photoId;
		const allowed = and(
			owned(supporterId, pageId),
			eq(supporterPage.status, 'live'),
			isNull(supporterPage.hiddenAt),
			notExpired(now),
			held === null ? isNull(supporterPage.photoId) : eq(supporterPage.photoId, held),
			input.photo_id === null ? undefined : unheldBeyond(input.photo_id, { supporterPage: pageId })
		);
		const goal = resolveSupporterGoal(input);
		try {
			const [written] = await db.batch([
				db
					.update(supporterPage)
					.set({
						title: input.title,
						goalMinor: goal.goalMinor,
						goalSmart: goal.goalSmart,
						story: input.story,
						photoId: input.photo_id,
						endsAt: end.endsAt,
						endsZone: end.endsZone,
						updatedAt: now
					})
					.where(allowed)
					.returning({ id: supporterPage.id }),
				...freeLetGoStatements(db, [held], [input.photo_id])
			]);
			if (written.length > 0) return 'saved';
		} catch (error) {
			if (sqliteResultCode(error) === 'SQLITE_CONSTRAINT_FOREIGNKEY') return 'photo_missing';
			throw error;
		}
		before = await editableLiveState(db, supporterId, pageId, now);
		if (before !== null && before.photoId === held) return 'photo_missing';
	}
	return 'not_found';
}

/**
 * ends a supporter's page for good: live to `ended`, stamped `now`. `ended` too for a page
 * already ended (by hand or by its planned end date), which leaves the row unchanged; `not_found`
 * where it is pending or not the supporter's.
 */
export async function endOwnFundraiser(
	db: Db,
	supporterId: string,
	pageId: string,
	now: Date
): Promise<'ended' | 'not_found'> {
	const written = await db
		.update(supporterPage)
		.set({ status: 'ended', endedAt: now, updatedAt: now })
		.where(and(owned(supporterId, pageId), eq(supporterPage.status, 'live'), notExpired(now)))
		.returning({ id: supporterPage.id });
	if (written.length > 0) return 'ended';
	const [still] = await db
		.select({ id: supporterPage.id })
		.from(supporterPage)
		.where(and(owned(supporterId, pageId), ne(supporterPage.status, 'pending')));
	return still ? 'ended' : 'not_found';
}
