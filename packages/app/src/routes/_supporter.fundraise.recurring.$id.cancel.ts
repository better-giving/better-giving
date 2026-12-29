import { data } from 'react-router';
import { refuseWriteFromAnotherOrigin } from '$lib/server/auth/gate';
import { createPaymentProviders } from '$lib/server/payments/factory';
import { signedInSupporter } from '$lib/server/supporters/area';
import { cancelOwnRecurring } from '$lib/server/supporters/own-recurring';
import { database, platform } from '../context';
import type { Route } from './+types/_supporter.fundraise.recurring.$id.cancel';

// Cancel a recurring gift from the signed-in user dashboard: verifies the plan belongs to one of
// the signed-in person's contacts and delegates to `cancelForDonor`.

const NO_STORE = { 'cache-control': 'no-store' } as const;

export function loader(): Response {
	return new Response('This address cancels a recurring gift by POST.', {
		status: 405,
		headers: { allow: 'POST', 'content-type': 'text/plain; charset=utf-8', ...NO_STORE }
	});
}

export async function action({ context, params, request }: Route.ActionArgs) {
	refuseWriteFromAnotherOrigin(request);
	const db = context.get(database);
	const { env } = context.get(platform);
	const signedIn = await signedInSupporter(db, request);
	const outcome = await cancelOwnRecurring(
		db,
		createPaymentProviders(env),
		signedIn.email,
		params.id
	);
	if (outcome.ok) {
		return data({ status: 'cancelled' as const }, { status: 200, headers: NO_STORE });
	}
	switch (outcome.reason) {
		case 'not_found':
			return data({ status: 'not_found' as const }, { status: 404, headers: NO_STORE });
		case 'unreached':
			return data({ status: 'unreached' as const }, { status: 503, headers: NO_STORE });
		case 'unrecorded':
			return data({ status: 'unrecorded' as const }, { status: 500, headers: NO_STORE });
		case 'refused':
			return data({ status: 'refused' as const }, { status: 422, headers: NO_STORE });
	}
}
