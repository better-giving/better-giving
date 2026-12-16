import { parseKeysetCursor } from '$lib/server/db/keyset-cursor';
import { readGiftFilter } from '$lib/server/donations/list-filters';
import { listedGifts } from '$lib/server/donations/listed';
import { listDonations } from '$lib/server/donations/queries';
import { moreRows } from '$lib/server/more-rows';
import { createPaymentProviders } from '$lib/server/payments/factory';
import { database, platform } from '../context';
import type { Route } from './+types/_app.admin.donations.more';

// Load more on /admin/donations, under the first batch's own filter keys
// ($lib/server/donations/list-filters.ts). what it answers is $lib/server/more-rows.ts's; asked by
// $lib/admin/donations/gifts-table.tsx.
//
// beneath ./_app.tsx, so the session gate is that layout's; staff and members read it alike, as they
// do the screen.

export function loader({ context, url }: Route.LoaderArgs) {
	const db = context.get(database);
	return moreRows(url.searchParams, 'gifts', parseKeysetCursor, async (after) => {
		const { donations, next } = await listDonations(db, readGiftFilter(url.searchParams), after);
		const rows = await listedGifts(db, donations, () =>
			createPaymentProviders(context.get(platform).env)
		);
		return { rows, next };
	});
}
