import { corsHeaders, preflightResponse } from '$lib/server/api/cors';
import { readPublishedForms } from '$lib/server/forms/queries';
import { database } from '../context';
import type { Route } from './+types/api.v1.forms._index';

// public listing of a deployment's live standalone forms, so server-side integrations (such as the
// WordPress plugin) and allowed sites can discover live form ids by name from the site's address
// alone. live standalone forms are listed regardless of processor readiness so pickers stay
// populated while payments are configured; `GET /api/v1/forms/:id/config` still gates serving.
//
// resource route (no default export) named with `._index` so `@react-router/fs-routes` serves
// `/api/v1/forms` as a leaf under ./api.v1.ts instead of wrapping `api.v1.forms.$id.*` as a parent
// layout. inherits `meterPublicApi` from ./api.v1.ts, so no limiter is called here.
//
// only `id` and `name` reach the body, and the body is identical regardless of `Origin` (AGENTS.md
// -> Routes). deduplicated `allowedOrigins` across those live standalone forms drives `corsHeaders`
// and `preflightResponse` together with the deployment's own origin; server-side callers send no
// `Origin` and receive the same body. no spam check and no amount bounds, because this endpoint
// takes no submission and initiates no payment.

const GRANT = { methods: 'GET, OPTIONS', headers: null, maxAge: '600' } as const;

export async function loader({ context, request }: Route.LoaderArgs): Promise<Response> {
	const rows = await readPublishedForms(context.get(database));
	const allowedOrigins = [...new Set(rows.flatMap((row) => row.allowedOrigins))];
	if (request.method === 'OPTIONS') {
		return preflightResponse(request, allowedOrigins, GRANT);
	}
	const headers = corsHeaders(request, allowedOrigins);
	headers.set('content-type', 'application/json');
	return new Response(JSON.stringify({ forms: rows.map(({ id, name }) => ({ id, name })) }), {
		status: 200,
		headers
	});
}
