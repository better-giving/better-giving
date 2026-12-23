import { redirect } from 'react-router';
import { LOGIN_PATH, NEXT_PARAM, safeNext } from '$lib/server/auth/next';
import { auth } from '../context';
import type { Route } from './+types/_app.admin.sign-out';

/**
 * the way out, which is a form action and never a call from the browser.
 *
 * writes are form actions or endpoints in this app and there are no client-side mutation paths in
 * /admin (CLAUDE.md), and a sign-out is a write: it deletes the session row. the control that
 * posts here is on the rail in ./_app.tsx.
 *
 * it is under the protected layout rather than beside the login, which is what makes it
 * unreachable without a session — so there is no address here for a caller with nothing to give
 * up, and the gate answers one with the login like any other screen. the auth instance it signs
 * out through is the gate's own, off the request context (../context.ts): a second one here would
 * read the signing-key row again and would be a route resolving auth of its own, which
 * ../routes.spec.ts refuses.
 *
 * no component and no `loader`, so nothing of this module reaches a browser bundle and there is
 * nothing at this address to read. a bare path in the redirect, as every server redirect in this
 * app is — ./donate.tsx says what a fork configuring a base path would change at once.
 *
 * `?next=` is where the sign-in after this one returns to, for a press that changes who is signed in
 * without leaving the page's errand (./admin.connector.allow.tsx); held to a path by `safeNext`.
 */
export async function action({ context, request, url }: Route.ActionArgs) {
	// `returnHeaders` because the clearing cookie is on the response better-auth builds for its own
	// HTTP surface, which this deployment does not serve — nothing else copies it onto ours, and
	// dropped, the browser goes on sending a credential it was told to give up.
	const { headers } = await context.get(auth).api.signOut({
		headers: request.headers,
		returnHeaders: true
	});

	const next = safeNext(url.searchParams.get(NEXT_PARAM));
	const login =
		next === null ? LOGIN_PATH : `${LOGIN_PATH}?${new URLSearchParams({ [NEXT_PARAM]: next })}`;
	const response = redirect(login, 303);
	for (const cookie of headers.getSetCookie()) response.headers.append('set-cookie', cookie);
	return response;
}
