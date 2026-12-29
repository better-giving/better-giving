import { and, eq, isNull } from 'drizzle-orm';
import type { SupporterProfile } from '../../supporters/input';
import type { Db } from '../db/client';
import { sqliteResultCode } from '../db/rejection';
import { supporter } from '../db/schema';
import { freeLetGoStatements, unheldBeyond } from '../images/free';

// a supporter's own name and photo, which stand by every campaign of theirs. the email is what they
// sign in with and is not theirs to change here.

/**
 * writes the name and the photo in one `batch()` with the photo let go of freed where nothing else
 * names it (../images/free.ts), as a page's edit does (`editOwnFundraiser` in ./pages.ts): guarded
 * on the photo read before the write, and read again where another save moved it first.
 * `photo_missing` for an id no stored image carries, or one something else holds.
 */
export async function editOwnProfile(
	db: Db,
	supporterId: string,
	input: SupporterProfile
): Promise<'saved' | 'photo_missing'> {
	let held = await photoOf(db, supporterId);
	for (;;) {
		try {
			const [written] = await db.batch([
				db
					.update(supporter)
					.set({ name: input.name, photoId: input.photo_id })
					.where(
						and(
							eq(supporter.id, supporterId),
							held === null ? isNull(supporter.photoId) : eq(supporter.photoId, held),
							input.photo_id === null
								? undefined
								: unheldBeyond(input.photo_id, { supporter: supporterId })
						)
					)
					.returning({ id: supporter.id }),
				...freeLetGoStatements(db, [held], [input.photo_id])
			]);
			if (written.length > 0) return 'saved';
		} catch (error) {
			if (sqliteResultCode(error) === 'SQLITE_CONSTRAINT_FOREIGNKEY') return 'photo_missing';
			throw error;
		}
		const now = await photoOf(db, supporterId);
		if (now === held) return 'photo_missing';
		held = now;
	}
}

async function photoOf(db: Db, supporterId: string): Promise<string | null> {
	const [row] = await db
		.select({ photoId: supporter.photoId })
		.from(supporter)
		.where(eq(supporter.id, supporterId));
	return row?.photoId ?? null;
}
