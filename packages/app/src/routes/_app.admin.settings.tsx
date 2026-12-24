import { href, redirect } from 'react-router';
import { STAFF_USER_ID } from '$lib/server/auth';
import { notFound } from '$lib/server/db/load-failure';
import { staff } from '../context';
import type { Route } from './+types/_app.admin.settings';

function refuseMember(context: Route.LoaderArgs['context']) {
	if (context.get(staff).id !== STAFF_USER_ID) {
		notFound('Only whoever set up this site can open Settings.');
	}
}

export function loader({ context }: Route.LoaderArgs) {
	refuseMember(context);
	throw redirect(href('/admin/settings/mail'));
}
