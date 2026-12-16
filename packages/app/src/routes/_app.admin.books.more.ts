import { parseKeysetCursor } from '$lib/server/db/keyset-cursor';
import { listedEntry } from '$lib/server/ledger/listed';
import { listEntryGroups } from '$lib/server/ledger/queries';
import { moreRows } from '$lib/server/more-rows';
import { database } from '../context';
import type { Route } from './+types/_app.admin.books.more';

// Load more under the entries on /admin/books. what it answers is $lib/server/more-rows.ts's; asked
// by ./_app.admin.books.tsx.
//
// beneath ./_app.tsx, so the session gate is that layout's; staff and members read it alike, as they
// do the entries on the screen.

export function loader({ context, url }: Route.LoaderArgs) {
	return moreRows(url.searchParams, 'entries', parseKeysetCursor, async (after) => {
		const { groups, next } = await listEntryGroups(context.get(database), after);
		return { rows: groups.map(listedEntry), next };
	});
}
