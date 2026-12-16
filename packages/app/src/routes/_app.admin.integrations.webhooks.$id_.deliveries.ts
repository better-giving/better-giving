import { STAFF_USER_ID } from '$lib/server/auth';
import { notFound } from '$lib/server/db/load-failure';
import { parseKeysetCursor } from '$lib/server/db/keyset-cursor';
import { moreRows } from '$lib/server/more-rows';
import { listDeliveries } from '$lib/server/webhooks/deliver';
import { database, staff } from '../context';
import type { Route } from './+types/_app.admin.integrations.webhooks.$id_.deliveries';

// Load more under a webhook destination's recent deliveries. what it answers is
// $lib/server/more-rows.ts's; asked by ./_app.admin.integrations.webhooks.$id.tsx.
//
// beneath ./_app.tsx, so the session gate is that layout's, and the deployer's alone, as the page
// is. an id no destination answers to has no deliveries, so it is answered an empty last batch.

const NOT_HERE =
	'No deliveries at /admin/integrations/webhooks/:id/deliveries for a member’s session. Webhook ' +
	'destinations are read from the deployer’s session: sign in with `ADMIN_PASSWORD` at /login.';

export function loader({ context, params, url }: Route.LoaderArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);
	return moreRows(url.searchParams, 'deliveries', parseKeysetCursor, async (after) => {
		const { deliveries, next } = await listDeliveries(context.get(database), params.id, after);
		return { rows: deliveries, next };
	});
}
