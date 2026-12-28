import { and, desc, eq, exists, inArray, isNull, ne, type SQL, sql } from 'drizzle-orm';
import type { SupporterEdit } from '../../supporters/input';
import type { Db } from '../db/client';
import { cutBatch, type KeysetCursor, keysetCursorText, past } from '../db/keyset-cursor';
import { sqliteResultCode } from '../db/rejection';
import { donation, supporter, supporterPage, type SupporterPageStatus } from '../db/schema';
import { freeLetGoStatements, unheldBeyond } from '../images/free';
import { giftNetRaised, readRaisedThroughFundraisers } from '../ledger/queries';
import { supporterFundraisersEnabledSql } from '../org/queries';
import { noteShown } from '../pages/messages';

// a supporter's own fundraisers: what each has raised, the list, one page's manage view, and the
// supporter's edits to it. every read and write takes the signed-in supporter and answers only for
// their own pages, so another supporter's page id is not-found here exactly as an unknown one is.
//
// what a supporter is shown of a gift is its amount, when it came, and — only where the donor ticked
// Show my note and staff have not hidden it (`noteShown` in ../pages/messages.ts) — the name the
// note is signed with and the note. never the donor's email, address, contact or payment method:
// none of them is selected here.

/** what a fundraiser has raised and from how many gifts: a `SUM` on every read, never stored. */
export type Raised = { readonly raisedMinor: number; readonly gifts: number };

const NOTHING_RAISED: Raised = { raisedMinor: 0, gifts: 0 };

/** what each page `where` admits has raised, by page id; a page with no gift reads as nothing. */
export async function raisedByPage(db: Db, where: SQL): Promise<(pageId: string) => Raised> {
	const rows = await readRaisedThroughFundraisers(db, where);
	const byPage = new Map(
		rows.map((row): [string, Raised] => [
			row.pageId,
			{ raisedMinor: row.raisedMinor, gifts: row.gifts }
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
	readonly status: SupporterPageStatus;
	/** staff took it down; it serves nothing and takes no gift until shown again. */
	readonly hidden: boolean;
	readonly goalMinor: number;
	readonly currency: string;
	/** the settings row its donation form takes gifts through. */
	readonly formId: string;
	/** when its supporter published it; null for a page the public has never seen, ended or not. */
	readonly publishedAt: Date | null;
	/** when it ended, while ended. */
	readonly endedAt: Date | null;
};

/** the supporter's own pages, newest first. */
export async function listOwnFundraisers(
	db: Db,
	supporterId: string
): Promise<OwnFundraiserListing[]> {
	const [rows, raised] = await Promise.all([
		db
			.select({
				id: supporterPage.id,
				slug: supporterPage.slug,
				title: supporterPage.title,
				status: supporterPage.status,
				hiddenAt: supporterPage.hiddenAt,
				goalMinor: supporterPage.goalMinor,
				currency: supporterPage.currency,
				formId: supporterPage.formId,
				publishedAt: supporterPage.publishedAt,
				endedAt: supporterPage.endedAt
			})
			.from(supporterPage)
			.where(eq(supporterPage.supporterId, supporterId))
			.orderBy(desc(supporterPage.createdAt), desc(supporterPage.id)),
		raisedByPage(db, eq(supporterPage.supporterId, supporterId))
	]);
	return rows.map(({ hiddenAt, ...row }) => ({
		...row,
		hidden: hiddenAt !== null,
		...raised(row.id)
	}));
}

/** how many gifts the manage view lists at a time, newest first. */
export const OWN_GIFT_LIST_LIMIT = 50;

/** one gift on a supporter's page, as its supporter sees it. */
export type OwnFundraiserGift = {
	/** what it stands at in the books: partly given back is less, settled only. */
	readonly amountMinor: number;
	readonly receivedAt: Date;
	/** the donor's shown name and note, or null for a gift that reads as an anonymous donor's. */
	readonly shown: { readonly name: string; readonly note: string } | null;
};

/** a gift as the manage screen is handed it, by its first batch and by every one after. */
export function servedGift(gift: OwnFundraiserGift) {
	return {
		amountMinor: gift.amountMinor,
		receivedAt: gift.receivedAt.toISOString(),
		shown: gift.shown
	};
}

/** one of a supporter's pages, whole, as its manage view and edit form read it. */
export type OwnFundraiser = OwnFundraiserListing & {
	readonly startedAt: Date;
	readonly story: string;
	/** the supporter's own name, which every page of theirs is signed with. */
	readonly name: string;
	readonly photoId: string | null;
	/** the note staff left when they hid it, passed on as written; null with none or while shown. */
	readonly hiddenNote: string | null;
	/** the newest `OWN_GIFT_LIST_LIMIT` gifts. */
	readonly giftList: readonly OwnFundraiserGift[];
	/** every gift the list lists, across all its batches. */
	readonly giftTotal: number;
	/** the cursor to the batch after `giftList`, null where it is every gift. */
	readonly giftNext: string | null;
};

/** one batch of a supporter's gifts, how many the list holds in all, and the cursor past it. */
export type OwnGiftBatch = {
	readonly gifts: readonly OwnFundraiserGift[];
	readonly total: number;
	readonly next: string | null;
};

/** `pageId` where `supporterId` owns it, and never otherwise. */
const owned = (supporterId: string, pageId: string) =>
	and(eq(supporterPage.id, pageId), eq(supporterPage.supporterId, supporterId));

/** the supporter's page `pageId`, or null where it is not theirs or not there. */
export async function readOwnFundraiser(
	db: Db,
	supporterId: string,
	pageId: string
): Promise<OwnFundraiser | null> {
	const [row] = await db
		.select({
			id: supporterPage.id,
			slug: supporterPage.slug,
			title: supporterPage.title,
			story: supporterPage.story,
			name: supporter.name,
			photoId: supporterPage.photoId,
			status: supporterPage.status,
			hiddenAt: supporterPage.hiddenAt,
			hiddenNote: supporterPage.hiddenNote,
			goalMinor: supporterPage.goalMinor,
			currency: supporterPage.currency,
			formId: supporterPage.formId,
			startedAt: supporterPage.createdAt,
			publishedAt: supporterPage.publishedAt,
			endedAt: supporterPage.endedAt
		})
		.from(supporterPage)
		.innerJoin(supporter, eq(supporter.id, supporterPage.supporterId))
		.where(owned(supporterId, pageId));
	if (!row) return null;
	const [raised, gifts] = await Promise.all([
		fundraiserRaised(db, pageId),
		readOwnGifts(db, pageId, null)
	]);
	const { hiddenAt, ...page } = row;
	return {
		...page,
		hidden: hiddenAt !== null,
		...raised,
		giftList: gifts.gifts,
		giftTotal: gifts.total,
		giftNext: gifts.next
	};
}

/** the batch of gifts after `after` on the supporter's page `pageId`; null where it is not theirs. */
export async function readMoreOwnGifts(
	db: Db,
	supporterId: string,
	pageId: string,
	after: KeysetCursor
): Promise<OwnGiftBatch | null> {
	const [[owner], batch] = await Promise.all([
		db.select({ id: supporterPage.id }).from(supporterPage).where(owned(supporterId, pageId)),
		readOwnGifts(db, pageId, after)
	]);
	return owner === undefined ? null : batch;
}

/**
 * the gifts the manage view lists: those still standing above nothing in the books. the join to the
 * page is what makes drizzle name every column with its table in the select list, which the
 * subqueries in `giftNetRaised` and `noteShown` need: unqualified, `amount_minor` is ambiguous
 * between `donation` and the `ledger_entry` they read.
 */
function listedGifts(pageId: string): SQL | undefined {
	return and(eq(supporterPage.id, pageId), sql`${giftNetRaised()} > 0`);
}

/**
 * one batch of the gifts on `pageId`, newest first, after `after` or from the newest. the total is
 * a count over the same rows rather than `fundraiserRaised`'s `gifts`, which matches a gift's
 * entries on the page's currency where `giftNetRaised` matches them on the gift's own.
 */
async function readOwnGifts(
	db: Db,
	pageId: string,
	after: KeysetCursor | null
): Promise<OwnGiftBatch> {
	const [rows, [counted]] = await Promise.all([
		db
			.select({
				id: donation.id,
				amountMinor: giftNetRaised(),
				receivedAt: donation.receivedAt,
				shown: sql<number>`${noteShown(db)}`,
				name: donation.noteShownName,
				note: donation.note
			})
			.from(donation)
			.innerJoin(supporterPage, eq(supporterPage.id, donation.supporterPageId))
			.where(and(listedGifts(pageId), past(donation.receivedAt, donation.id, after)))
			.orderBy(desc(donation.receivedAt), desc(donation.id))
			.limit(OWN_GIFT_LIST_LIMIT + 1),
		db
			.select({ total: sql<number>`count(*)` })
			.from(donation)
			.innerJoin(supporterPage, eq(supporterPage.id, donation.supporterPageId))
			.where(listedGifts(pageId))
	]);
	const { batch, next } = cutBatch(rows, OWN_GIFT_LIST_LIMIT, (last) =>
		keysetCursorText({ at: last.receivedAt.getTime(), id: last.id })
	);
	return {
		gifts: batch.map((row) => ({
			amountMinor: row.amountMinor,
			receivedAt: row.receivedAt,
			shown: row.shown ? { name: row.name ?? 'Anonymous', note: row.note ?? '' } : null
		})),
		total: counted?.total ?? 0,
		next
	};
}

/**
 * an edit written; `not_found` where the page is not the supporter's or has ended, and
 * `photo_missing` for a photo id no stored image carries, or one something other than this page
 * holds: another supporter's page, the organisation's profile, a cause or a page document
 * (`unheldBeyond` in ../images/free.ts). the address and the email are not the supporter's to change.
 */
export type OwnEdit = 'saved' | 'not_found' | 'photo_missing';

/** the photo of `pageId` where it is the supporter's and not ended, or null otherwise. */
async function editablePhoto(
	db: Db,
	supporterId: string,
	pageId: string
): Promise<{ readonly photoId: string | null } | null> {
	const [row] = await db
		.select({ photoId: supporterPage.photoId })
		.from(supporterPage)
		.where(and(owned(supporterId, pageId), ne(supporterPage.status, 'ended')));
	return row ?? null;
}

/**
 * writes a supporter's edit: their name, which signs every page of theirs, and the page's title,
 * goal, story and photo, in one `batch()` with the photo it let go of freed where nothing else
 * names it (../images/free.ts). both updates are guarded on the page being the supporter's, not
 * ended, and still holding the photo read before the write; where another edit moved that photo
 * first, the edit reads again and writes over it, so the photo that edit set is the one freed.
 */
export async function editOwnFundraiser(
	db: Db,
	supporterId: string,
	pageId: string,
	input: SupporterEdit,
	now: Date
): Promise<OwnEdit> {
	let before = await editablePhoto(db, supporterId, pageId);
	while (before !== null) {
		const held = before.photoId;
		// every write rides the photo's guard, so a refused photo lands none of the edit.
		const allowed = and(
			owned(supporterId, pageId),
			ne(supporterPage.status, 'ended'),
			held === null ? isNull(supporterPage.photoId) : eq(supporterPage.photoId, held),
			input.photo_id === null ? undefined : unheldBeyond(input.photo_id, pageId)
		);
		try {
			const [, written] = await db.batch([
				db
					.update(supporter)
					.set({ name: input.name })
					.where(
						and(
							eq(supporter.id, supporterId),
							exists(db.select({ id: supporterPage.id }).from(supporterPage).where(allowed))
						)
					),
				db
					.update(supporterPage)
					.set({
						title: input.title,
						goalMinor: input.goal,
						story: input.story,
						photoId: input.photo_id,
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
		before = await editablePhoto(db, supporterId, pageId);
		if (before !== null && before.photoId === held) return 'photo_missing';
	}
	return 'not_found';
}

/**
 * publishes a supporter's page from its manage screen: pending to live, stamped `now`, as opening
 * its confirm link does (`signInWithLink` in ./links.ts). the session proves the address the way
 * that link would, since every session starts from a mailed link. `published` too for a page
 * already live, which keeps its first stamp; `refused` where the page has ended, or is still
 * pending because the organisation has switched supporter campaigns off; `not_found` where it is
 * not the supporter's.
 */
export async function publishOwnFundraiser(
	db: Db,
	supporterId: string,
	pageId: string,
	now: Date
): Promise<'published' | 'refused' | 'not_found'> {
	const written = await db
		.update(supporterPage)
		.set({ status: 'live', publishedAt: now })
		.where(
			and(
				owned(supporterId, pageId),
				eq(supporterPage.status, 'pending'),
				supporterFundraisersEnabledSql(db)
			)
		)
		.returning({ id: supporterPage.id });
	if (written.length > 0) return 'published';
	const [still] = await db
		.select({ status: supporterPage.status })
		.from(supporterPage)
		.where(owned(supporterId, pageId));
	if (!still) return 'not_found';
	return still.status === 'live' ? 'published' : 'refused';
}

/**
 * ends a supporter's page for good: pending or live to `ended`, stamped `now`. `ended` too for a page
 * already ended, which keeps its first stamp; `not_found` where it is not the supporter's.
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
		.where(and(owned(supporterId, pageId), inArray(supporterPage.status, ['pending', 'live'])))
		.returning({ id: supporterPage.id });
	if (written.length > 0) return 'ended';
	const [still] = await db
		.select({ id: supporterPage.id })
		.from(supporterPage)
		.where(owned(supporterId, pageId));
	return still ? 'ended' : 'not_found';
}
