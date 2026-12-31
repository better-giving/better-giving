import { and, inArray, eq, exists, gt, isNull, notExists, or, sql, type SQL } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { END_DATE_PAST, plannedEndDayOf, resolveSupporterEndDate } from '../../supporters/end-date';
import { SEND_LIMIT, resolveSupporterGoal, type SupporterEdit } from '../../supporters/input';
import { sqliteResultCode } from '../db/rejection';
import { unheldBeyond } from '../images/free';
import type { Db } from '../db/client';
import {
	supporter,
	supporterPage,
	supporterReview,
	supporterBlock,
	supporterCampaignSettings
} from '../db/schema';
import { setSupporterFundraisersEnabled, supporterFundraisersEnabledSql } from '../org/queries';

export type Review = typeof supporterReview.$inferSelect;
export const QUEUE_LIMIT = 25;
export { SEND_LIMIT };

const openPage = (now: Date) =>
	or(
		eq(supporterPage.status, 'pending'),
		and(
			eq(supporterPage.status, 'live'),
			or(isNull(supporterPage.endsAt), gt(supporterPage.endsAt, now))
		)
	);

/** an expired proposal still needs a decline. an ended public page can never change again. */
export function waitingSql(db: Db, now: Date) {
	return and(
		eq(supporterReview.status, 'waiting'),
		exists(
			db
				.select({ id: supporterPage.id })
				.from(supporterPage)
				.where(and(eq(supporterPage.id, supporterReview.pageId), openPage(now)))
		)
	);
}

export async function waitingCount(db: Db, now: Date) {
	return db.$count(supporterReview, waitingSql(db, now));
}

export function neverSent(db: Db) {
	return notExists(
		db
			.select({ id: supporterReview.id })
			.from(supporterReview)
			.where(eq(supporterReview.pageId, supporterPage.id))
	);
}

function eligible(db: Db, owner: SQL | string, now: Date) {
	return and(
		supporterFundraisersEnabledSql(db),
		sql`${db.$count(supporterReview, waitingSql(db, now))} < ${QUEUE_LIMIT}`,
		notExists(
			db
				.select({ id: supporterReview.id })
				.from(supporterReview)
				.where(and(eq(supporterReview.supporterId, owner), waitingSql(db, now)))
		),
		notExists(
			db
				.select({ email: supporterBlock.email })
				.from(supporterBlock)
				.innerJoin(supporter, eq(supporter.email, supporterBlock.email))
				.where(eq(supporter.id, owner))
		)
	);
}

export function mayStart(db: Db, owner: SQL, now: Date) {
	return and(
		eligible(db, owner, now),
		notExists(
			db
				.select({ id: supporterPage.id })
				.from(supporterPage)
				.where(
					and(
						eq(supporterPage.supporterId, owner),
						eq(supporterPage.status, 'pending'),
						neverSent(db)
					)
				)
		)
	);
}

// queue arrivals, including simultaneous ones, claim their own mail in the insert itself.
function notice(db: Db, now: Date) {
	const priorDay = new Date(now.getTime() - 24 * 60 * 60 * 1000);
	const waiting = exists(
		db.select({ id: supporterReview.id }).from(supporterReview).where(waitingSql(db, now))
	);
	const recent = exists(
		db
			.select({ id: supporterReview.id })
			.from(supporterReview)
			.where(
				and(
					gt(supporterReview.submittedAt, priorDay),
					sql`${supporterReview.notification} is not null`
				)
			)
	);
	return sql`case when not ${waiting} then 'first' when not ${recent} then 'summary' end`;
}

/**
 * withdraws waiting requests on ended campaigns, by hand or by date, freeing the supporter's one
 * waiting place.
 */
export function closeEnded(
	db: Db,
	now: Date,
	subject: { supporterId: SQL | string } | { pageId: string }
) {
	return db
		.update(supporterReview)
		.set({ status: 'withdrawn', decidedAt: now })
		.where(
			and(
				eq(supporterReview.status, 'waiting'),
				'pageId' in subject
					? eq(supporterReview.pageId, subject.pageId)
					: eq(supporterReview.supporterId, subject.supporterId),
				notExists(
					db
						.select({ id: supporterPage.id })
						.from(supporterPage)
						.where(and(eq(supporterPage.id, supporterReview.pageId), openPage(now)))
				)
			)
		);
}

type Contents = Pick<
	Review,
	'title' | 'story' | 'photoId' | 'goalMinor' | 'goalSmart' | 'endsAt' | 'endsZone'
>;

function insertReview(
	db: Db,
	owner: SQL | string,
	pageId: SQL | string,
	version: number,
	now: Date,
	proposal: Contents | null,
	allowed: SQL | undefined
) {
	return db
		.insert(supporterReview)
		.select(
			db
				.select({
					id: sql`${uuidv7()}`.as('id'),
					pageId: supporterPage.id,
					supporterId: supporterPage.supporterId,
					version: sql`${version + 1}`.as('version'),
					title: proposal ? sql`${proposal.title}`.as('title') : supporterPage.title,
					story: proposal ? sql`${proposal.story}`.as('story') : supporterPage.story,
					photoId: proposal ? sql`${proposal.photoId}`.as('photoId') : supporterPage.photoId,
					goalMinor: proposal
						? sql`${proposal.goalMinor}`.as('goalMinor')
						: supporterPage.goalMinor,
					goalSmart: proposal
						? sql`${Number(proposal.goalSmart)}`.as('goalSmart')
						: supporterPage.goalSmart,
					endsAt: proposal
						? sql`${proposal.endsAt?.getTime() ?? null}`.as('endsAt')
						: supporterPage.endsAt,
					endsZone: proposal ? sql`${proposal.endsZone}`.as('endsZone') : supporterPage.endsZone,
					status: sql`'waiting'`.as('status'),
					submittedAt: sql`${now.getTime()}`.as('submittedAt'),
					decidedAt: sql`null`.as('decidedAt'),
					decidedBy: sql`null`.as('decidedBy'),
					decisionId: sql`null`.as('decisionId'),
					message: sql`null`.as('message'),
					notification: notice(db, now).as('notification')
				})
				.from(supporterPage)
				.where(
					and(
						eq(supporterPage.id, pageId),
						eq(supporterPage.supporterId, owner),
						openPage(now),
						isNull(supporterPage.hiddenAt),
						eligible(db, owner, now),
						sql`${db.$count(supporterReview, eq(supporterReview.pageId, pageId))} = ${version}`,
						allowed
					)
				)
		)
		.returning();
}

export function firstReview(db: Db, pageId: SQL, owner: SQL, now: Date) {
	return insertReview(
		db,
		owner,
		pageId,
		0,
		now,
		null,
		and(
			eq(supporterPage.status, 'pending'),
			or(isNull(supporterPage.endsAt), gt(supporterPage.endsAt, now))
		)
	);
}

type Submission =
	| { ok: true; review: Review }
	| {
			ok: false;
			reason: 'refused' | 'photo_missing' | 'end_date_invalid' | 'not_found';
			error: string;
	  };

export async function submitReview(
	db: Db,
	supporterId: string,
	pageId: string,
	version: number,
	input: SupporterEdit,
	now: Date
): Promise<Submission> {
	const refused = {
		ok: false,
		reason: 'refused',
		error: 'This campaign can’t be sent now. Reload to check its status.'
	} as const;
	if (!Number.isInteger(version) || version < 0 || version >= SEND_LIMIT) return refused;
	// the stored zone stays with an unchanged date, even when an editor travels.
	const [held] = await db
		.select({
			endsAt: supporterPage.endsAt,
			endsZone: supporterPage.endsZone,
			previous: supporterReview.id,
			previousAt: supporterReview.endsAt,
			previousZone: supporterReview.endsZone
		})
		.from(supporterPage)
		.leftJoin(
			supporterReview,
			and(eq(supporterReview.pageId, supporterPage.id), eq(supporterReview.version, version))
		)
		.where(and(eq(supporterPage.id, pageId), eq(supporterPage.supporterId, supporterId)));
	if (!held) return { ok: false, reason: 'not_found', error: 'Campaign not found.' };
	const end = resolveSupporterEndDate({
		day: input.end_date,
		timeZone: input.time_zone,
		now: now.getTime(),
		held:
			held.previous && input.end_date !== plannedEndDayOf(held)
				? { endsAt: held.previousAt, endsZone: held.previousZone }
				: held
	});
	if (!end.ok || (end.endsAt !== null && end.endsAt <= now))
		return { ok: false, reason: 'end_date_invalid', error: end.ok ? END_DATE_PAST : end.error };
	const photo = input.photo_id;
	const photoMissing = {
		ok: false,
		reason: 'photo_missing',
		error: 'Choose a new photo or remove this one.'
	} as const;
	const allowed = photo === null ? undefined : unheldBeyond(photo, { supporterPage: pageId });
	try {
		const [, [review]] = await db.batch([
			closeEnded(db, now, { supporterId }),
			insertReview(
				db,
				supporterId,
				pageId,
				version,
				now,
				{
					title: input.title,
					story: input.story,
					photoId: photo,
					...resolveSupporterGoal(input),
					endsAt: end.endsAt,
					endsZone: end.endsZone
				},
				allowed
			)
		]);
		if (review) return { ok: true, review };
		if (allowed && !(await db.$count(supporterPage, and(eq(supporterPage.id, pageId), allowed))))
			return photoMissing;
		return refused;
	} catch (error) {
		if (sqliteResultCode(error) === 'SQLITE_CONSTRAINT_FOREIGNKEY') return photoMissing;
		throw error;
	}
}

type Decision = { kind: 'approve' } | { kind: 'decline'; message: string | null; block: boolean };

export async function decideReviews(
	db: Db,
	ids: readonly string[],
	staffId: string,
	decision: Decision,
	now: Date
): Promise<Review[]> {
	const [id] = ids;
	if (!id || ids.length > QUEUE_LIMIT) return [];
	if (decision.kind === 'decline') {
		if (decision.block && ids.length !== 1) return [];
		return declineReviews(db, ids, staffId, decision.message, now, decision.block ? 'block' : null);
	}
	if (ids.length !== 1) return [];
	// only this decision can copy its submitted version onto the public page, even if two
	// reviewers press approve at the same time.
	const decisionId = uuidv7();
	const allowed = and(
		eq(supporterReview.id, id),
		waitingSql(db, now),
		or(isNull(supporterReview.endsAt), gt(supporterReview.endsAt, now)),
		exists(
			db
				.select({ id: supporterPage.id })
				.from(supporterPage)
				.innerJoin(supporter, eq(supporter.id, supporterPage.supporterId))
				.leftJoin(supporterBlock, eq(supporterBlock.email, supporter.email))
				.where(
					and(
						eq(supporterPage.id, supporterReview.pageId),
						isNull(supporterPage.hiddenAt),
						isNull(supporterBlock.email)
					)
				)
		)
	);
	const [approved] = await db.batch([
		db
			.update(supporterReview)
			.set({ status: 'approved', decidedAt: now, decidedBy: staffId, decisionId })
			.where(allowed)
			.returning(),
		db
			.update(supporterPage)
			.set({
				status: 'live',
				publishedAt: sql`coalesce(${supporterPage.publishedAt},${now.getTime()})`,
				title: sql`${supporterReview.title}`,
				story: sql`${supporterReview.story}`,
				photoId: sql`${supporterReview.photoId}`,
				goalMinor: sql`${supporterReview.goalMinor}`,
				goalSmart: sql`${supporterReview.goalSmart}`,
				endsAt: sql`${supporterReview.endsAt}`,
				endsZone: sql`${supporterReview.endsZone}`,
				updatedAt: now
			})
			.from(supporterReview)
			.where(
				and(
					eq(supporterPage.id, supporterReview.pageId),
					eq(supporterReview.id, id),
					eq(supporterReview.decisionId, decisionId)
				)
			)
	]);
	return approved;
}

export async function withdrawReview(
	db: Db,
	supporterId: string,
	pageId: string,
	reviewId: string,
	now: Date
) {
	const rows = await db
		.update(supporterReview)
		.set({ status: 'withdrawn', decidedAt: now })
		.where(
			and(
				eq(supporterReview.id, reviewId),
				eq(supporterReview.supporterId, supporterId),
				eq(supporterReview.pageId, pageId),
				waitingSql(db, now)
			)
		)
		.returning({ id: supporterReview.id });
	return rows.length === 1;
}

export async function unblockSupporter(db: Db, email: string) {
	const rows = await db
		.delete(supporterBlock)
		.where(eq(supporterBlock.email, email))
		.returning({ email: supporterBlock.email });
	return rows.length === 1;
}

async function declineReviews(
	db: Db,
	ids: readonly string[],
	staffId: string,
	message: string | null,
	now: Date,
	also: 'block' | 'turnOff' | null
) {
	const decisionId = uuidv7();
	const selected = and(inArray(supporterReview.id, [...ids]), waitingSql(db, now));
	// never decline a replacement submission or silently apply only part of a selection.
	const decline = db
		.update(supporterReview)
		.set({ status: 'declined', decidedAt: now, decidedBy: staffId, message, decisionId })
		.where(
			and(
				selected,
				sql`${db.$count(supporterReview, selected)} = ${ids.length}`,
				also === 'turnOff'
					? and(
							supporterFundraisersEnabledSql(db),
							sql`${db.$count(supporterReview, waitingSql(db, now))} = ${ids.length}`
						)
					: undefined
			)
		)
		.returning();
	if (!also) return decline;
	const matched = and(
		inArray(supporterReview.id, [...ids]),
		eq(supporterReview.decisionId, decisionId)
	);
	const companion =
		also === 'block'
			? db
					.insert(supporterBlock)
					.select(
						db
							.select({
								email: supporter.email,
								blockedAt: sql`${now.getTime()}`.as('blockedAt'),
								blockedBy: sql`${staffId}`.as('blockedBy')
							})
							.from(supporterReview)
							.innerJoin(supporter, eq(supporter.id, supporterReview.supporterId))
							.where(matched)
					)
					.onConflictDoNothing()
			: db
					.insert(supporterCampaignSettings)
					.select(
						db
							.select({ id: sql`'default'`.as('id'), enabled: sql`0`.as('enabled') })
							.from(supporterReview)
							.where(matched)
							.limit(1)
					)
					.onConflictDoUpdate({ target: supporterCampaignSettings.id, set: { enabled: false } });
	const [declined] = await db.batch([decline, companion]);
	return declined;
}

export async function turnOffFundraisers(
	db: Db,
	staffId: string,
	decline: { ids: readonly string[]; message: string | null } | null,
	now: Date
): Promise<Review[] | null> {
	if (!decline) {
		await setSupporterFundraisersEnabled(db, false);
		return [];
	}
	if (decline.ids.length === 0 || decline.ids.length > QUEUE_LIMIT) return null;
	const declined = await declineReviews(db, decline.ids, staffId, decline.message, now, 'turnOff');
	return declined.length ? declined : null;
}
