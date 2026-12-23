import { href, redirect } from 'react-router';
import { STAFF_USER_ID } from '$lib/server/auth';
import { notFound } from '$lib/server/db/load-failure';
import { staff } from '../context';
import type { Route } from './+types/_app.admin.settings';

// Settings is no page of its own: it is the tabs beside this route
// ($lib/admin/settings/settings-screen.tsx), and the rail's row for it leads here
// ($lib/admin/destinations.ts). an address that names Settings alone lands on the first.
//
// a member is answered not-found here as on every tab, rather than sent on to one, so the redirect
// says nothing a member's session may not know.

const FIRST_TAB = href('/admin/settings/supporter-campaigns');

function refuseMember(context: Route.LoaderArgs['context']) {
	if (context.get(staff).id !== STAFF_USER_ID) {
		notFound('No page at /admin/settings for a member’s session. Settings are the deployer’s.');
	}
}

export function loader({ context }: Route.LoaderArgs) {
	refuseMember(context);
	throw redirect(FIRST_TAB);
}
