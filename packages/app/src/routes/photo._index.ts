import { refuseWriteFromAnotherOrigin } from '$lib/server/auth/gate';
import { placePostedPhoto } from '$lib/server/connector/photos';
import { parseBearer } from '$lib/server/integrations/keys';
import { database } from '../context';
import type { Route } from './+types/photo._index';

// the token-free upload endpoint for a photo link ($lib/server/connector/photos.ts): the same
// single-use capability as ./photo.$token.tsx, presented in `Authorization: Bearer <token>` rather
// than in the URL so callers that trace or log outbound URLs do not record the token.
// `placePostedPhoto` checks `readLiveLink` before reading the multipart body, so an unknown, used,
// expired or disconnected token costs no upload read.

/** a GET, HEAD or OPTIONS, which react router sends to `loader`, answered with the method it takes. */
export function loader({ request }: Route.LoaderArgs): Response {
	if (isSingleFetchPath(request)) return notServed();
	return methodNotAllowed(request.method);
}

export async function action({ context, request }: Route.ActionArgs): Promise<Response> {
	if (isSingleFetchPath(request)) return notServed();
	if (request.method !== 'POST') return methodNotAllowed(request.method);
	try {
		refuseWriteFromAnotherOrigin(request);
	} catch (thrown) {
		if (thrown instanceof Response && thrown.status === 403) {
			return Response.json(
				{ placed: false, error: 'Cross-origin browser writes are not allowed on this endpoint.' },
				{ status: 403, headers: { 'cache-control': 'no-store' } }
			);
		}
		throw thrown;
	}
	const authorization = request.headers.get('authorization');
	const token = authorization === null ? null : parseBearer(authorization);
	if (token === null) {
		return Response.json(
			{ placed: false, error: 'Present the upload token in an Authorization: Bearer header.' },
			{
				status: 401,
				headers: { 'cache-control': 'no-store', 'www-authenticate': 'Bearer' }
			}
		);
	}
	const placed = await placePostedPhoto(context.get(database), token, request);
	if (placed.ok) {
		return Response.json(
			{ placed: true },
			{ status: 200, headers: { 'cache-control': 'no-store' } }
		);
	}
	return Response.json(
		{ placed: false, error: placed.error },
		{ status: placed.status, headers: { 'cache-control': 'no-store' } }
	);
}

/** a `.data` address is react router's single-fetch, a second format this endpoint does not serve. */
function isSingleFetchPath(request: Request): boolean {
	return new URL(request.url).pathname.endsWith('.data');
}

function notServed(): Response {
	return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
}

/**
 * the answer to a method this endpoint does not take.
 *
 * `Allow` is required on a 405 (https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/405).
 */
function methodNotAllowed(method: string): Response {
	return Response.json(
		{ placed: false, error: `This endpoint takes a photo by POST. ${method} is not allowed.` },
		{ status: 405, headers: { allow: 'POST', 'cache-control': 'no-store' } }
	);
}
