import { readContactOrder } from '$lib/server/contacts/list-order';
import { listedDonor } from '$lib/server/contacts/listed';
import { listContacts, parseContactCursor } from '$lib/server/contacts/queries';
import { moreRows } from '$lib/server/more-rows';
import { database } from '../context';
import type { Route } from './+types/_app.admin.donors.more';

// Load more on /admin/donors, in the first batch's own order and view
// ($lib/server/contacts/list-order.ts). a cursor is one order's, so one from another is refused. what
// it answers is $lib/server/more-rows.ts's; asked by ./_app.admin.donors._index.tsx.
//
// beneath ./_app.tsx, so the session gate is that layout's; staff and members read it alike, as they
// do the screen.

export function loader({ context, url }: Route.LoaderArgs) {
	const order = readContactOrder(url.searchParams);
	return moreRows(
		url.searchParams,
		'donors',
		(text) => parseContactCursor(text, order.sort),
		async (after) => {
			const { contacts, total, next } = await listContacts(context.get(database), order, after);
			return { rows: contacts.map(listedDonor), total, next };
		}
	);
}
