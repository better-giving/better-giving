import { parseKeysetCursor } from '$lib/server/db/keyset-cursor';
import { readListedForms } from '$lib/server/forms/listed';
import { moreRows } from '$lib/server/more-rows';
import { database } from '../context';
import type { Route } from './+types/_app.admin.forms.more';

// Load more on /admin/forms, under the first batch's own filter key
// ($lib/server/forms/list-filters.ts). what it answers is $lib/server/more-rows.ts's; asked by
// ./_app.admin.forms._index.tsx. the session gate is ./_app.tsx's.

export function loader({ context, url }: Route.LoaderArgs) {
	return moreRows(url.searchParams, 'donation forms', parseKeysetCursor, (after) =>
		readListedForms(context.get(database), url.searchParams, after)
	);
}
