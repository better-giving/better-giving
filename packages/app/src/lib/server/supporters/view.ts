import { eq, type SQL } from 'drizzle-orm';
import type { DonorMessages } from '../../donate/messages';
import { effectiveStatus, endedDayOf, isFundraiserEnded } from '../../supporters/end-date';
import type { Db } from '../db/client';
import { supporter, supporterPage, type SupporterPageStatus } from '../db/schema';
import { smartGoal } from '../pages/goal';
import { readShownMessages } from '../pages/messages';
import { fundraiserRaised } from './pages';

// a supporter's fundraiser as the public reads it at /f/<slug>, and as staff preview it.
//
// the public read answers one of three: live, ended, or `not_found` — and a page that is hidden,
// still pending, or ended before it was ever published is `not_found` exactly as an address nobody
// holds, so no title, name or total of one reaches a browser. nothing here names the donor of a
// gift but a message its donor chose to show.

/** a live fundraiser, whole, and the settings row its donation form takes gifts through. */
export type LiveFundraiser = {
	readonly kind: 'live';
	/** the page's id, which its Show more messages reads by. */
	readonly id: string;
	readonly title: string;
	readonly story: string;
	/** the supporter's name. */
	readonly name: string;
	/** the supporter's own photo, beside their name; null for none. */
	readonly namePhotoId: string | null;
	/** when it went live. */
	readonly startedAt: Date;
	readonly photoId: string | null;
	readonly raisedMinor: number;
	readonly goalMinor: number | null;
	readonly currency: string;
	readonly gifts: number;
	readonly goalReached: boolean;
	/** its own gifts' shown messages, the first page of them; null where there are none. */
	readonly messages: DonorMessages | null;
	/** when the campaign stops taking gifts on its own; null for none. */
	readonly endsAt: Date | null;
	/** the IANA time zone `endsAt` was chosen in; null for none. */
	readonly endsZone: string | null;
	/** the `form` id the donation element on the page is given. */
	readonly formId: string;
};

export type EndedFundraiser = {
	readonly kind: 'ended';
	readonly id: string;
	readonly title: string;
	readonly story: string;
	readonly name: string;
	readonly namePhotoId: string | null;
	readonly startedAt: Date;
	readonly photoId: string | null;
	readonly raisedMinor: number;
	readonly goalMinor: number | null;
	readonly currency: string;
	readonly gifts: number;
	readonly goalReached: boolean;
	readonly messages: DonorMessages | null;
	/** the calendar day (`YYYY-MM-DD`) the campaign ended on. */
	readonly endedOn: string;
};

export type PublicFundraiser = LiveFundraiser | EndedFundraiser | { readonly kind: 'not_found' };

const NOT_FOUND = { kind: 'not_found' } as const;

function readPage(db: Db, where: SQL) {
	return db
		.select({
			id: supporterPage.id,
			slug: supporterPage.slug,
			title: supporterPage.title,
			story: supporterPage.story,
			name: supporter.name,
			namePhotoId: supporter.photoId,
			photoId: supporterPage.photoId,
			goalMinor: supporterPage.goalMinor,
			goalSmart: supporterPage.goalSmart,
			currency: supporterPage.currency,
			formId: supporterPage.formId,
			status: supporterPage.status,
			publishedAt: supporterPage.publishedAt,
			endedAt: supporterPage.endedAt,
			endsAt: supporterPage.endsAt,
			endsZone: supporterPage.endsZone,
			hiddenAt: supporterPage.hiddenAt,
			hiddenNote: supporterPage.hiddenNote
		})
		.from(supporterPage)
		.innerJoin(supporter, eq(supporter.id, supporterPage.supporterId))
		.where(where)
		.limit(1);
}

type PageRow = Awaited<ReturnType<typeof readPage>>[number];

/** the live arm's figures for any page row, whatever its state. */
async function drawnLive(db: Db, row: PageRow): Promise<Omit<LiveFundraiser, 'startedAt'>> {
	const [raised, messages] = await Promise.all([
		fundraiserRaised(db, row.id),
		readShownMessages(db, null, row.id)
	]);
	return {
		kind: 'live',
		id: row.id,
		title: row.title,
		story: row.story,
		name: row.name,
		namePhotoId: row.namePhotoId,
		photoId: row.photoId,
		raisedMinor: raised.raisedMinor,
		gifts: raised.gifts,
		goalMinor: row.goalSmart ? smartGoal(raised.raisedMinor) : row.goalMinor,
		currency: row.currency,
		goalReached: !row.goalSmart && row.goalMinor !== null && raised.raisedMinor >= row.goalMinor,
		messages: messages.total > 0 ? messages : null,
		endsAt: row.endsAt,
		endsZone: row.endsZone,
		formId: row.formId
	};
}

/** the fundraiser at `/f/<slug>`, as the public may see it at `now`. */
export async function readPublicFundraiser(
	db: Db,
	slug: string,
	now: Date = new Date()
): Promise<PublicFundraiser> {
	const [row] = await readPage(db, eq(supporterPage.slug, slug));
	if (!row || row.hiddenAt !== null || row.status === 'pending') return NOT_FOUND;
	// a page ended before it was published holds words nobody at that address agreed to make public.
	if (row.publishedAt === null) return NOT_FOUND;
	const nowMs = now.getTime();
	if (isFundraiserEnded(row, nowMs)) {
		const {
			kind: _live,
			formId: _formId,
			endsAt: _endsAt,
			endsZone: _endsZone,
			...drawn
		} = await drawnLive(db, row);
		const endedOn = endedDayOf(row, nowMs);
		if (endedOn === null) return NOT_FOUND;
		return {
			kind: 'ended',
			...drawn,
			startedAt: row.publishedAt,
			endedOn
		};
	}
	return { ...(await drawnLive(db, row)), startedAt: row.publishedAt };
}

/** staff's preview of any fundraiser: drawn as live, with what keeps the public from it. */
export type FundraiserPreview = Omit<LiveFundraiser, 'kind' | 'startedAt'> & {
	/** its address under `/f/`, which the page's `sharing` is made from. */
	readonly slug: string;
	readonly startedAt: Date | null;
	readonly status: SupporterPageStatus;
	readonly endedAt: Date | null;
	/** the calendar day (`YYYY-MM-DD`) the campaign ended on, or null while open. */
	readonly endedOn: string | null;
	readonly hidden: boolean;
	readonly hiddenNote: string | null;
};

/**
 * the fundraiser `pageId` drawn for staff whatever its state, or null for no such page. the route
 * that serves it gates it on a staff session.
 */
export async function readFundraiserPreview(
	db: Db,
	pageId: string,
	now: Date = new Date()
): Promise<FundraiserPreview | null> {
	const [row] = await readPage(db, eq(supporterPage.id, pageId));
	if (!row) return null;
	const { kind: _live, ...drawn } = await drawnLive(db, row);
	const nowMs = now.getTime();
	return {
		...drawn,
		slug: row.slug,
		startedAt: row.publishedAt,
		status: effectiveStatus(row, nowMs),
		endedAt: row.endedAt,
		endedOn: endedDayOf(row, nowMs),
		hidden: row.hiddenAt !== null,
		hiddenNote: row.hiddenNote
	};
}
