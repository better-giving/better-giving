import { readContactOrder } from '$lib/server/contacts/list-order';
import { listedDonor } from '$lib/server/contacts/listed';
import { listContacts, parseContactCursor } from '$lib/server/contacts/queries';
import { moreRows } from '$lib/server/more-rows';
import { database } from '../context';
import type { Route } from './+types/_app.admin.donors.more';

// Load more on /admin/donors, in the first batch's own order and view
// ($lib/server/contacts/list-order.ts). name cursors carry text and both numeric sorts
// carry a number. ./_app.admin.donors._index.tsx resets the cursor on every change of order.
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
