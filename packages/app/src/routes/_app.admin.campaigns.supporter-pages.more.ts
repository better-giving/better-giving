import { parseKeysetCursor } from '$lib/server/db/keyset-cursor';
import { moreRows } from '$lib/server/more-rows';
import { listAllFundraisers, listedRow } from '$lib/server/supporters/admin';
import { readSupporterPageStatuses } from '$lib/server/supporters/page-filters';
import { database } from '../context';
import type { Route } from './+types/_app.admin.campaigns.supporter-pages.more';

// Load more on the Supporter campaigns tab of /admin/campaigns, under the first batch's own filter keys
// ($lib/server/supporters/page-filters.ts). what it answers is $lib/server/more-rows.ts's; asked by
// $lib/admin/supporter-pages/supporter-tab.tsx.
//
// beneath ./_app.tsx, so the session gate is that layout's; staff and members read it alike, as they
// do the screen.

export function loader({ context, url }: Route.LoaderArgs) {
	return moreRows(url.searchParams, 'supporter campaigns', parseKeysetCursor, async (after) => {
		const { pages, total, next } = await listAllFundraisers(
			context.get(database),
			after,
			readSupporterPageStatuses(url.searchParams)
		);
		return { rows: pages.map(listedRow), total, next };
	});
}
