import { type KeysetCursor, parseKeysetCursor } from '$lib/server/db/keyset-cursor';
import { DONATION_EXPORT_BATCH } from '$lib/server/donations/queries';
import { readSupporterOrg, signedInSupporter } from '$lib/server/supporters/area';
import {
	donorContactIds,
	listOwnGifts,
	type OwnGift,
	readOwnGiftStatuses
} from '$lib/server/supporters/own-gifts';
import { ownGiftsFile } from '$lib/server/supporters/gifts-file';
import { database } from '../context';
import type { Route } from './+types/_supporter.fundraise.gifts.export';

// Export CSV on My gifts: every gift matching the active status filter, all batches, this
// signed-in person's only.

export async function loader({ context, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const signedIn = await signedInSupporter(db, request);
	const org = await readSupporterOrg(db);
	const statuses = readOwnGiftStatuses(new URL(request.url).searchParams);
	const contactIds = await donorContactIds(db, signedIn.email);
	const gifts: OwnGift[] = [];
	let after: KeysetCursor | null = null;
	if (contactIds.length > 0) {
		do {
			const batch = await listOwnGifts(db, signedIn.email, org.name, {
				statuses,
				after,
				limit: DONATION_EXPORT_BATCH,
				contactIds
			});
			gifts.push(...batch.gifts);
			after = batch.next === null ? null : parseKeysetCursor(batch.next);
		} while (after !== null);
	}

	return new Response(ownGiftsFile(gifts), {
		headers: {
			'content-type': 'text/csv; charset=utf-8',
			'content-disposition': 'attachment; filename="gifts.csv"',
			'cache-control': 'no-store'
		}
	});
}
