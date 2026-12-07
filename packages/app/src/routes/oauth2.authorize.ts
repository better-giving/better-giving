import { LOGIN_PATH, NEXT_PARAM, STAFF_USER_ID } from '$lib/server/auth';
import {
	authorizeResumeCookie,
	clearAuthorizeResume,
	readAuthorizeResume
} from '$lib/server/auth/authorize-resume';
import { providerForRequest } from '$lib/server/auth/provider';
import { cookiesSecure } from '$lib/server/runtime/cookie-scheme';
import { PROVIDER_SCOPES } from '$lib/server/auth/provider-plugins';
import { redirect } from 'react-router';
import type { Route } from './+types/oauth2.authorize';

// where Better Giving sends a member's browser to sign in through this site. 404 where the site
// serves no provider (`providerForRequest` in $lib/server/auth/provider.ts).
//
// this route checks the request before better-auth's `oauth2Authorize` sees it, and hands that
// endpoint only the parameters it checked:
//   - a client id or redirect other than Better Giving's is answered here, a 400, and never
//     redirected: the address to redirect to is the thing in doubt.
//   - from there every refusal goes back to the registered redirect, as RFC 6749 §4.1.2.1 has it:
//     no `state`, a response type but `code`, a scope without `openid` or beyond `openid email
//     profile` (better-auth issues an ID token only for `openid`), no S256 PKCE challenge, and
//     the deployer's own credential, which is never a member (`access_denied`).
//   - nobody signed in goes to `/login`, with this request as its `next`, so signing in lands back
//     here and every check above runs again for whoever signed in; accepting an invitation at
//     `/join` lands back here too ($lib/server/auth/authorize-resume.ts).
// `prompt` and `max_age` are not passed on: better-auth reads no `max_age`, and with `prompt` it
// would send the browser to its own login resume, which $lib/server/auth/provider-plugins.ts takes
// out.

export async function loader({ context, request, url }: Route.LoaderArgs) {
	const provider = await providerForRequest(context, url);
	if (provider === null) throw new Response(null, { status: 404 });
	const { auth, client } = provider;
	const query = url.searchParams;

	if (query.get('client_id') !== client.clientId) {
		return Response.json(
			{ error: 'invalid_client', error_description: 'this site has no such client' },
			{ status: 400 }
		);
	}
	if (query.get('redirect_uri') !== client.redirectUri) {
		return Response.json(
			{ error: 'invalid_request', error_description: 'redirect_uri is not registered' },
			{ status: 400 }
		);
	}

	const state = query.get('state');
	// `iss` on every refusal, as RFC 9207 §2 has it once discovery advertises
	// `authorization_response_iss_parameter_supported`, which the plugin's discovery does.
	const refuse = (error: string, description: string) => {
		const back = new URL(client.redirectUri);
		back.searchParams.set('error', error);
		back.searchParams.set('error_description', description);
		if (state) back.searchParams.set('state', state);
		back.searchParams.set('iss', provider.issuer);
		return redirect(back.toString(), 302);
	};

	if (!state) return refuse('invalid_request', 'state is required');
	if (query.get('response_type') !== 'code') {
		return refuse('unsupported_response_type', 'only response_type=code is served');
	}
	const scopes = (query.get('scope') ?? '').split(' ').filter(Boolean);
	if (scopes.some((scope) => !(PROVIDER_SCOPES as readonly string[]).includes(scope))) {
		return refuse('invalid_scope', `scopes served: ${PROVIDER_SCOPES.join(' ')}`);
	}
	if (!scopes.includes('openid')) return refuse('invalid_scope', 'openid is required');
	const challenge = query.get('code_challenge');
	if (!challenge || query.get('code_challenge_method') !== 'S256') {
		return refuse('invalid_request', 'a PKCE code_challenge with method S256 is required');
	}

	// `returnHeaders` because better-auth rolls the session forward on read, past `updateAge`
	// ($lib/server/auth/index.ts), with a fresh cookie nothing else copies onto the response. dropped,
	// a member who reaches this site only to sign in to Better Giving is signed out seven days after
	// signing in however often they came back (the same read in $lib/server/auth/gate.ts).
	const { headers: sessionHeaders, response: session } = await auth.api.getSession({
		headers: request.headers,
		returnHeaders: true
	});
	const secure = cookiesSecure(request);
	const withSessionCookies = (response: Response) => {
		for (const cookie of sessionHeaders.getSetCookie()) {
			response.headers.append('set-cookie', cookie);
		}
		// a session ends the wait for `/join` that the branch below starts.
		if (session !== null && readAuthorizeResume(request.headers, secure) !== null) {
			response.headers.append('set-cookie', clearAuthorizeResume(secure));
		}
		return response;
	};
	if (session === null) {
		const resume = `${url.pathname}${url.search}`;
		const toLogin = redirect(`${LOGIN_PATH}?${NEXT_PARAM}=${encodeURIComponent(resume)}`, 302);
		// for a member who accepts their invitation at `/join` instead of signing in.
		toLogin.headers.append('set-cookie', authorizeResumeCookie(resume, secure));
		return withSessionCookies(toLogin);
	}
	if (session.user.id === STAFF_USER_ID) {
		return withSessionCookies(refuse('access_denied', 'the deployer’s credential is not a member'));
	}

	const nonce = query.get('nonce');
	const checked = {
		response_type: 'code',
		client_id: client.clientId,
		redirect_uri: client.redirectUri,
		scope: scopes.join(' '),
		state,
		code_challenge: challenge,
		code_challenge_method: 'S256',
		...(nonce === null ? {} : { nonce })
	} as const;
	// better-auth answers a `sec-fetch-mode: cors` request, or one whose `accept` names
	// `application/json`, with JSON naming the redirect, never a 302. React Router follows the login
	// action's redirect client-side, so a member who signed in reaches this loader as a fetch of
	// `/oauth2/authorize.data`; asked as a navigation, better-auth throws its 302, which React
	// Router's client follows to the cross-origin callback as a document.
	const headers = new Headers(request.headers);
	headers.set('sec-fetch-mode', 'navigate');
	return withSessionCookies(
		await auth.api.oauth2Authorize({
			query: checked,
			headers,
			request: new Request(request.url, { headers }),
			asResponse: true
		})
	);
}
