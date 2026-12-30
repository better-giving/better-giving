import { and, eq, lt, type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import {
	image,
	orgProfile,
	page,
	program,
	supporter,
	supporterPage,
	supporterReview
} from '../db/schema';
import { deleteBytes } from './bytes';

// freeing an image: its metadata row and its bytes deleted together, and only where nothing names it.
//
// the guard is each statement's own `where not exists`, never a read ahead of the write, so a
// reference written between a caller's read and its `batch()` keeps the image rather than racing
// the delete. a holder of an image id added to the schema is added to `unreferenced` below. a key
// column left out refuses the metadata row's delete, and since both deletes ride the caller's one
// `batch()`, that fails the caller's whole write. a JSON holder left out refuses neither, so the
// image it names is freed from under it, bytes and all.

/** the one row a supporter's own write is about, by its id: their page, or themselves. */
export type PhotoHolder = { readonly supporterPage: string } | { readonly supporter: string };

/**
 * no row names `id`, bar the row `besides` where one is given: no cause's photo, the profile's logo
 * or unread `banner_image_id`, no page document, no supporter fundraiser's photo, no version sent for
 * review and no supporter's own. a page document is matched on its text, so an id anywhere in one keeps the image whichever
 * block holds it.
 */
function unreferenced(id: string | SQLWrapper, besides?: PhotoHolder): SQL {
	const besidesPage =
		besides !== undefined && 'supporterPage' in besides
			? sql` and ${supporterPage.id} <> ${besides.supporterPage}`
			: sql``;
	const besidesReview =
		besides && 'supporterPage' in besides
			? sql` and ${supporterReview.pageId} <> ${besides.supporterPage}`
			: sql``;
	const besidesSupporter =
		besides !== undefined && 'supporter' in besides
			? sql` and ${supporter.id} <> ${besides.supporter}`
			: sql``;
	return sql`not exists (select 1 from ${program} where ${program.imageId} = ${id})
		and not exists (select 1 from ${supporterPage} where ${supporterPage.photoId} = ${id}${besidesPage})
		and not exists (select 1 from ${supporterReview} where ${supporterReview.photoId} = ${id}${besidesReview})
		and not exists (select 1 from ${supporter} where ${supporter.photoId} = ${id}${besidesSupporter})
		and not exists (select 1 from ${orgProfile} where ${orgProfile.logoImageId} = ${id} or ${orgProfile.bannerImageId} = ${id})
		and not exists (select 1 from ${page} where instr(${page.content}, ${id}) > 0)`;
}

/**
 * nothing but `holder` names image `id`, by the same holders a free asks after: the guard a
 * supporter's edit writes a posted photo id under (../supporters/review.ts, ../supporters/profile.ts),
 * so a page or a profile takes only an image nothing else holds — its own, or one stored through
 * /fundraise/photo and not yet saved, whose id only the browser that stored it was told, and never
 * one another supporter uploaded (`supporterOwnerId`).
 */
export function unheldBeyond(id: string, holder: PhotoHolder): SQL {
	const owner =
		'supporter' in holder
			? sql`${holder.supporter}`
			: sql`(select ${supporterPage.supporterId} from ${supporterPage} where ${supporterPage.id} = ${holder.supporterPage})`;
	return sql`${unreferenced(id, holder)} and not exists (select 1 from ${image} where ${image.id} = ${id} and ${image.supporterOwnerId} is not null and ${image.supporterOwnerId} <> ${owner})`;
}

/**
 * the statements freeing `id` where nothing names it, for the caller's `batch()` — after the write
 * that stops naming it, so that write's own reference is gone when they run. bytes first: their key
 * names the metadata row.
 */
export function freeImageStatements(db: Db, id: string) {
	const when = unreferenced(id);
	return [deleteBytes(db, id, when), db.delete(image).where(and(eq(image.id, id), when))] as const;
}

/**
 * the ids of images made before `before` that nothing names: what a sweep frees with
 * `freeImageStatements`, whose own guard keeps any a reference written since this read names.
 */
export async function unheldImagesMadeBefore(db: Db, before: Date): Promise<string[]> {
	const rows = await db
		.select({ id: image.id })
		.from(image)
		.where(and(lt(image.createdAt, before), unreferenced(sql`${image}.${sql.identifier('id')}`)));
	return rows.map((row) => row.id);
}

/**
 * `freeImageStatements` for each id `before` names and `after` does not: what a write moving a row
 * from one to the other lets go of, for that write's `batch()` and after it. an id let go of that
 * something else still names is kept by the guard, so `before` and `after` are the written row's
 * own and nothing wider.
 */
export function freeLetGoStatements(
	db: Db,
	before: Iterable<string | null>,
	after: Iterable<string | null>
) {
	const kept = new Set(after);
	return [...new Set(before)].flatMap((id) =>
		id === null || kept.has(id) ? [] : freeImageStatements(db, id)
	);
}
