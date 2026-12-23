import { href, redirect } from 'react-router';
import { STAFF_USER_ID } from '$lib/server/auth';
import { notFound } from '$lib/server/db/load-failure';
import { staff } from '../context';
import type { Route } from './+types/_app.admin.settings';

// Settings is no page of its own: the rail's row for it leads here ($lib/admin/destinations.ts), and
// an address that names Settings alone lands on the first screen under it
// ($lib/admin/settings/settings-screen.tsx).
//
// a member is answered not-found here as there, rather than sent on, so the redirect says nothing a
// member's session may not know.

const FIRST_TAB = href('/admin/settings/mail');

function refuseMember(context: Route.LoaderArgs['context']) {
	if (context.get(staff).id !== STAFF_USER_ID) {
		notFound('No page at /admin/settings for a member’s session. Settings are the deployer’s.');
	}
}

export function loader({ context }: Route.LoaderArgs) {
	refuseMember(context);
	throw redirect(FIRST_TAB);
}
