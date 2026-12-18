import { redirect } from 'react-router';
import { createAuth, readAuthEnv, readPin, resolveAuthSecret, safeNext } from '$lib/server/auth';
import {
	clearGoogleStateCookie,
	completeGoogleSignIn,
	googleCallbackOrigin,
	loginWithGoogleError,
	noncesMatch,
	readGoogleState,
	resolveGoogleAuthAdapter,
	type VerifyGoogleAuthResult
} from '$lib/server/auth/google';
import { cookiesSecure } from '$lib/server/runtime/cookie-scheme';
import { staffMarkerCookie } from '$lib/staff-marker';
import { database, platform } from '../context';
import type { Route } from './+types/auth.google.callback';

// finishes a Google OAuth 2.0 + PKCE sign-in on `/auth/google/callback`.
//
// public and outside `./_app.tsx` (listed in `PUBLIC_ROUTE_FILES` in `../routes.spec.ts`): the
// caller is arriving back from Google with no session yet. what stands in for one is the
// AES-256-GCM encrypted browser state cookie (`__Host-bg_google_state`), cleared on every redirect
// so the browser cannot replay a callback, plus adapter verification and a constant-time nonce
// match.
//
// when neither `GOOGLE_AUTH_ADAPTER` nor `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` is configured,
// this route answers 404.

const DASHBOARD_PATH = '/admin';

export async function loader({ context, request, url }: Route.LoaderArgs): Promise<Response> {
	const { env } = context.get(platform);
	const adapter = resolveGoogleAuthAdapter(env);
	if (adapter === null) return new Response(null, { status: 404 });

	const secure = cookiesSecure(request);
	const clearState = clearGoogleStateCookie(secure);

	const respondRedirect = (location: string, extraCookies: readonly string[] = []): Response => {
		const response = redirect(location, 303);
		response.headers.set('cache-control', 'no-store');
		response.headers.append('set-cookie', clearState);
		for (const cookie of extraCookies) response.headers.append('set-cookie', cookie);
		return response;
	};

	const db = context.get(database);
	const authEnv = readAuthEnv(env);
	const signingKey = await resolveAuthSecret(db, authEnv);
	if (!signingKey.ok) {
		console.error('google sign-in callback has no signing key:', signingKey.cause);
		return respondRedirect(loginWithGoogleError('failed', null));
	}

	const now = new Date();
	const state = await readGoogleState(request.headers, signingKey.secret, secure, now);
	const next = state?.flow === 'login' ? safeNext(state.next) : null;

	if (url.searchParams.has('error')) {
		return respondRedirect(loginWithGoogleError('failed', next));
	}

	if (state === null) {
		return respondRedirect(loginWithGoogleError('failed', next));
	}

	const pin = readPin(authEnv);
	if (!pin.ok) {
		console.error('google sign-in callback has no usable pin:', pin.message);
		return respondRedirect(loginWithGoogleError('failed', next));
	}

	let verified: VerifyGoogleAuthResult;
	try {
		verified = await adapter.verify({
			url,
			origin: googleCallbackOrigin(authEnv, url),
			...(state.adapterState !== undefined ? { adapterState: state.adapterState } : {}),
			now
		});
	} catch (error) {
		console.error(
			'google auth verify threw:',
			error instanceof Error ? error.name : 'unknown error'
		);
		return respondRedirect(loginWithGoogleError('failed', next));
	}
	if (
		!verified.ok ||
		!verified.emailVerified ||
		!(await noncesMatch(verified.nonce, state.nonce))
	) {
		return respondRedirect(loginWithGoogleError('failed', next));
	}

	const auth = createAuth(db, authEnv, {
		secret: signingKey.secret,
		requestOrigin: url.origin
	});

	const completed = await completeGoogleSignIn(db, auth, {
		sub: verified.sub,
		email: verified.email,
		name: verified.name,
		joinTokenHash: state.flow === 'join' ? state.joinTokenHash : null,
		headers: request.headers,
		now
	});
	if (!completed.ok) {
		return respondRedirect(loginWithGoogleError(completed.reason, next));
	}

	return respondRedirect(next ?? DASHBOARD_PATH, [...completed.cookies, staffMarkerCookie(secure)]);
}
