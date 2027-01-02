import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { href } from 'react-router';
import { APP_NAME } from '../../app-name';
import { endedDayOf, plannedEndDayOf } from '../../supporters/end-date';
import type { ReviewState } from '../../supporters/page-status';
import { readConfigEnv } from '../config/env';
import { authUser } from '../db/auth-schema';
import type { Db } from '../db/client';
import { cutBatch, type KeysetCursor, keysetCursorText } from '../db/keyset-cursor';
import {
	supporter as owner,
	supporterPage as page,
	supporterReview as review,
	supporterBlock
} from '../db/schema';
import { formsReadiness } from '../forms/readiness';
import { readOrgProfile, readOrgProfileLogo, supporterFundraisersEnabled } from '../org/queries';
import { smartGoal } from '../pages/goal';
import { pageTakesGifts } from '../pages/view';
import { SUPPORTER_PAGE_LIST_LIMIT } from './admin';
import { readSupporterOrg } from './area';
import { fundraiserRaised } from './pages';
import {
	neverSent,
	QUEUE_LIMIT,
	type Review,
	SEND_LIMIT,
	waitingCount,
	waitingSql
} from './review';

export async function startHeld(db: Db, now: Date, supporterId?: string, creating = true) {
	const [enabled, count] = await Promise.all([
		supporterFundraisersEnabled(db),
		waitingCount(db, now)
	]);
	if (!enabled)
		return creating
			? 'This organization isn’t accepting new campaigns.'
			: 'This organization isn’t accepting campaigns or changes right now.';
	if (count >= QUEUE_LIMIT)
		return `${(await readSupporterOrg(db)).name} is reviewing other supporter campaigns right now.`;
	if (!supporterId) return null;
	const [blocked, waiting, draft] = await Promise.all([
		db
			.select({ id: owner.id })
			.from(owner)
			.innerJoin(supporterBlock, eq(owner.email, supporterBlock.email))
			.where(eq(owner.id, supporterId)),
		db.$count(review, and(eq(review.supporterId, supporterId), waitingSql(db, now))),
		db.$count(
			page,
			and(eq(page.supporterId, supporterId), eq(page.status, 'pending'), neverSent(db))
		)
	]);
	if (blocked.length) return 'This email address can’t send campaign requests.';
	if (waiting)
		return 'You already have a request waiting for approval. You can send another once it’s answered.';
	if (creating && draft) return 'Finish your draft before starting another campaign.';
	return null;
}

export async function latestReviews(db: Db, supporterId: string) {
	const rows = await db
		.select()
		.from(review)
		.where(eq(review.supporterId, supporterId))
		.orderBy(review.version);
	return new Map(rows.map((row) => [row.pageId, row]));
}

export function fieldsOf(
	row: Pick<
		Review,
		'title' | 'story' | 'photoId' | 'goalMinor' | 'goalSmart' | 'endsAt' | 'endsZone'
	>
) {
	const { title, story, photoId, goalMinor, goalSmart } = row;
	return { title, story, photoId, goalMinor, goalSmart, endDate: plannedEndDayOf(row) ?? '' };
}

export async function sendHeld(db: Db, now: Date, supporterId: string, version: number) {
	if (version >= SEND_LIMIT) return 'You’ve used all 3 submissions for this campaign.';
	return startHeld(db, now, supporterId, false);
}

export async function staffBatch(
	db: Db,
	after: KeysetCursor | null,
	statuses: readonly ReviewState[],
	now = new Date()
) {
	const state = sql<ReviewState>`case
 when ${page.status} = 'ended' or (${page.publishedAt} is not null and ${page.endsAt} <= ${now.getTime()}) then 'ended'
 when ${review.status} = 'waiting' then case when ${review.endsAt} <= ${now.getTime()} then 'expired'
 when ${page.publishedAt} is null then 'waiting' else 'changes' end
 when ${page.publishedAt} is not null then 'live' else 'declined' end`;
	const latest = sql`${review.version} = (select max(r.version) from supporter_review r where r.page_id = ${page.id})`;
	const kept = and(
		latest,
		sql`(${page.publishedAt} is not null or ${review.status} in ('waiting','declined'))`,
		statuses.length ? inArray(state, [...statuses]) : undefined
	);
	// keep requests above resolved campaigns across batches.
	const rank = sql<number>`case when ${state} in ('waiting','expired','changes') then 1 else 0 end`;
	const from = db
		.select({
			id: page.id,
			supporterName: owner.name,
			title: sql<string>`case when ${page.publishedAt} is null then ${review.title} else ${page.title} end`,
			status: state,
			rank,
			reviewId: review.id
		})
		.from(review)
		.innerJoin(page, eq(review.pageId, page.id))
		.innerJoin(owner, eq(page.supporterId, owner.id));
	const [rows, [count]] = await Promise.all([
		from
			.where(and(kept, after ? sql`(${rank},${review.id}) < (${after.at},${after.id})` : undefined))
			.orderBy(desc(rank), desc(review.id))
			.limit(SUPPORTER_PAGE_LIST_LIMIT + 1),
		db
			.select({ total: sql<number>`count(*)` })
			.from(review)
			.innerJoin(page, eq(review.pageId, page.id))
			.where(kept)
	]);
	const { batch, next } = cutBatch(rows, SUPPORTER_PAGE_LIST_LIMIT, (r) =>
		keysetCursorText({ at: r.rank, id: r.reviewId })
	);
	return {
		pages: batch.map(({ rank, reviewId, ...row }) => ({
			...row,
			reviewId: rank ? reviewId : null
		})),
		next,
		total: count?.total ?? 0
	};
}

export async function readStaffCampaign(db: Db, env: Env, request: Request, id: string, now: Date) {
	const [found] = await db
		.select({
			campaign: page,
			supporterName: owner.name,
			supporterEmail: owner.email,
			supporterPhotoId: owner.photoId
		})
		.from(page)
		.innerJoin(owner, eq(owner.id, page.supporterId))
		.where(eq(page.id, id));
	if (!found) return null;
	const { campaign, ...supporter } = found;
	const [reviews, raised, profile, logo, accepting, takesGifts] = await Promise.all([
		db
			.select({ request: review, staffName: authUser.name })
			.from(review)
			.leftJoin(authUser, eq(authUser.id, review.decidedBy))
			.where(eq(review.pageId, id))
			.orderBy(desc(review.version)),
		fundraiserRaised(db, id),
		readOrgProfile(db),
		readOrgProfileLogo(db),
		supporterFundraisersEnabled(db),
		pageTakesGifts(db, env, campaign.formId, request, { now: now.getTime(), preview: true })
	]);
	const latest = reviews[0]?.request;
	if (!latest || (!campaign.publishedAt && latest.status === 'withdrawn')) return null;
	const approved = reviews.find((r) => r.request.status === 'approved');
	const endedOn = campaign.publishedAt ? endedDayOf(campaign, now.getTime()) : null;
	const waiting = latest.status === 'waiting' && !endedOn;
	const live = campaign.publishedAt ? fieldsOf(campaign) : null;
	const proposed = waiting || !live ? fieldsOf(latest) : null;
	const content = proposed ?? fieldsOf(campaign);
	const state: ReviewState = endedOn
		? 'ended'
		: waiting
			? latest.endsAt && latest.endsAt <= now
				? 'expired'
				: live
					? 'changes'
					: 'waiting'
			: live
				? 'live'
				: 'declined';
	return {
		...supporter,
		accepting,
		takesGifts,
		readiness: formsReadiness(profile, readConfigEnv(env)),
		id,
		state,
		orgName: profile?.legalName ?? APP_NAME,
		logo,
		content,
		live,
		proposed,
		endedOn,
		reviewId: waiting ? latest.id : null,
		version: latest.version,
		submittedAt: latest.submittedAt.toISOString(),
		message: latest.message,
		approvedAt: approved?.request.decidedAt?.toISOString() ?? null,
		approvedBy: approved?.staffName ?? null,
		approvedVersion: approved?.request.version ?? null,
		hidden: campaign.hiddenAt !== null && endedOn === null,
		publicHref:
			live && campaign.hiddenAt === null && (endedOn || takesGifts)
				? href('/f/:slug', { slug: campaign.slug })
				: null,
		currency: campaign.currency,
		raisedMinor: raised.raisedMinor,
		targetMinor: content.goalSmart ? smartGoal(raised.raisedMinor) : content.goalMinor
	};
}
