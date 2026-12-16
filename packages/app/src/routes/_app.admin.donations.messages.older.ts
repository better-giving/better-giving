import { parseKeysetCursor } from '$lib/server/db/keyset-cursor';
import { moreRows } from '$lib/server/more-rows';
import { readMessageStandings } from '$lib/server/pages/message-filters';
import { readModeratedMessages } from '$lib/server/pages/messages';
import { database } from '../context';
import type { Route } from './+types/_app.admin.donations.messages.older';

// Load more on /admin/donations/messages, under the first batch's own filter keys
// ($lib/server/pages/message-filters.ts). what it answers is $lib/server/more-rows.ts's; asked by
// ./_app.admin.donations.messages.tsx.
//
// beneath ./_app.tsx, so the session gate is that layout's; staff and members read it alike, as they
// do the screen.

export function loader({ context, url }: Route.LoaderArgs) {
	return moreRows(url.searchParams, 'public messages', parseKeysetCursor, async (after) => {
		const { messages, next } = await readModeratedMessages(
			context.get(database),
			after,
			readMessageStandings(url.searchParams)
		);
		return { rows: messages, next };
	});
}
