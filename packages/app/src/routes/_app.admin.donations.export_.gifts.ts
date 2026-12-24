import { type KeysetCursor, parseKeysetCursor } from '$lib/server/db/keyset-cursor';
import { giftsFile } from '$lib/server/donations/gifts-file';
import { readGiftFilter } from '$lib/server/donations/list-filters';
import {
	DONATION_EXPORT_BATCH,
	type DonationListRow,
	listDonations
} from '$lib/server/donations/queries';
import { database } from '../context';
import type { Route } from './+types/_app.admin.donations.export_.gifts';

// Export CSV on /admin/donations: every gift under the filters the list stands on, the batches it
// has not loaded yet with them.
//
// a `loader` and no component, so the answer is the file. `export_` keeps the address under
// /admin/donations/export and out of that screen's chain, beneath the session gate alone, which is
// where ./_app.admin.donations.export_.journal.ts stands.

export async function loader({ context, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const filter = readGiftFilter(new URL(request.url).searchParams);
	const gifts: DonationListRow[] = [];
	let after: KeysetCursor | null = null;
	do {
		const batch: Awaited<ReturnType<typeof listDonations>> = await listDonations(
			db,
			filter,
			after,
			DONATION_EXPORT_BATCH
		);
		gifts.push(...batch.donations);
		after = batch.next === null ? null : parseKeysetCursor(batch.next);
	} while (after !== null);

	return new Response(giftsFile(gifts), {
		headers: {
			'content-type': 'text/csv; charset=utf-8',
			'content-disposition': 'attachment; filename="gifts.csv"'
		}
	});
}
