import { moreRows } from '$lib/server/more-rows';
import { readRecurringFilter } from '$lib/server/recurring/list-filters';
import { listedRecurring } from '$lib/server/recurring/listed';
import { listRecurringPlans, parseRecurringCursor } from '$lib/server/recurring/queries';
import { database } from '../context';
import type { Route } from './+types/_app.admin.recurring.more';

// Load more on /admin/recurring, under the first batch's own filter keys
// ($lib/server/recurring/list-filters.ts). what it answers is $lib/server/more-rows.ts's; asked by
// ./_app.admin.recurring._index.tsx.
//
// beneath ./_app.tsx, so the session gate is that layout's; staff and members read it alike, as they
// do the screen.

export function loader({ context, url }: Route.LoaderArgs) {
	return moreRows(url.searchParams, 'recurring gifts', parseRecurringCursor, async (after) => {
		const { plans, next } = await listRecurringPlans(
			context.get(database),
			readRecurringFilter(url.searchParams),
			after
		);
		return { rows: plans.map(listedRecurring), next };
	});
}
