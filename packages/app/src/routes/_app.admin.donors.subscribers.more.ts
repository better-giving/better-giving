import { readSubscriberOrder } from '$lib/server/contacts/list-order';
import { listedSubscriber } from '$lib/server/contacts/listed';
import { parseContactCursor } from '$lib/server/contacts/queries';
import { readSubscribers } from '$lib/server/contacts/subscribers';
import { moreRows } from '$lib/server/more-rows';
import { database } from '../context';
import type { Route } from './+types/_app.admin.donors.subscribers.more';

// View More on /admin/donors/subscribers, in the first batch's own order. beneath ./_app.tsx, so the
// session gate is that layout's.

export function loader({ context, url }: Route.LoaderArgs) {
	const order = readSubscriberOrder(url.searchParams);
	return moreRows(
		url.searchParams,
		'subscribers',
		(text) => parseContactCursor(text, order.sort),
		async (after) => {
			const list = await readSubscribers(context.get(database), order, new Date(), after);
			return { rows: list.subscribers.map(listedSubscriber), next: list.next };
		}
	);
}
