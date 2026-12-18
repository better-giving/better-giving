import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	createAuth,
	inviteMember,
	redeemInvitation,
	STAFF_USER_EMAIL,
	STAFF_USER_ID
} from '$lib/server/auth';
import {
	GOOGLE_ERROR_MESSAGES,
	type GoogleAuthAdapter,
	hasPasswordCredential,
	type StartGoogleAuthResult,
	type VerifyGoogleAuthResult
} from '$lib/server/auth/google';
import { PIN_UNUSABLE } from '$lib/server/auth/pin';
import { resolveAuthSecret, SIGNING_KEY_UNREADABLE } from '$lib/server/auth/signing-key';
import { withSigningKeyUnreadable } from '$lib/server/auth/signing-key.testing';
import {
	authAccount,
	authMemberInvitation,
	authSession,
	authUser
} from '$lib/server/db/auth-schema';
import { createDb } from '$lib/server/db/client';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { orgProfile } from '$lib/server/db/schema';
import { COOKIE_SCHEME_HEADER } from '$lib/server/runtime/cookie-scheme';
import { createDeferredWork } from '$lib/server/runtime/deferred';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';
import { requestContext } from '../request-context';
import { mountRoutes } from '../route-request.testing';
import * as appLayout from './_app';
import * as membersRoute from './_app.admin.members';
import * as passwordRoute from './_app.admin.members_.password';
import type { Route as CallbackRoute } from './+types/auth.google.callback';
import { loader as callbackLoader } from './auth.google.callback';
import type { Route as JoinRoute } from './+types/join';
import { action as joinAction, loader as joinLoader } from './join';
import type { Route as LoginRoute } from './+types/login';
import { action as loginAction, loader as loginLoader } from './login';

const ORIGIN = 'https://give.example';
const PASSWORD = 'a-very-long-random-staff-password';
const MEMBER_PASSWORD = 'a-very-long-random-member-password';
const SECRET = 'test-signing-secret-for-google-auth-tests';

interface FakeAdapter {
	readonly adapter: GoogleAuthAdapter;
	lastNonce: string | null;
	lastStartOrigin: string | null;
	lastVerifyOrigin: string | null;
	lastVerifyAdapterState: string | undefined;
	startResult: StartGoogleAuthResult;
	nextVerify: VerifyGoogleAuthResult;
}

function fakeAdapter(identity: { sub?: string; email?: string; name?: string } = {}): FakeAdapter {
	const state: FakeAdapter = {
		lastNonce: null,
		lastStartOrigin: null,
		lastVerifyOrigin: null,
		lastVerifyAdapterState: undefined,
		startResult: {
			ok: true,
			url: 'https://accounts.google.com/o/oauth2/v2/auth?state=stub',
			adapterState: 'pkce-verifier-stub'
		},
		nextVerify: {
			ok: true,
			nonce: '',
			sub: identity.sub ?? 'google-sub-123',
			email: identity.email ?? 'maya@riverside.org',
			name: identity.name ?? 'Maya Lin',
			emailVerified: true
		},
		adapter: {
			async start({ nonce, origin }) {
				state.lastNonce = nonce;
				state.lastStartOrigin = origin;
				if (state.nextVerify.ok) {
					state.nextVerify = { ...state.nextVerify, nonce };
				}
				return state.startResult;
			},
			async verify({ origin, adapterState }) {
				state.lastVerifyOrigin = origin;
				state.lastVerifyAdapterState = adapterState;
				return state.nextVerify;
			}
		}
	};
	return state;
}

function buildEnv(extra: Record<string, string> = {}, adapter?: GoogleAuthAdapter): Env {
	return readEnv(
		{
			ADMIN_PASSWORD: PASSWORD,
			BETTER_AUTH_SECRET: SECRET,
			...extra
		},
		specRateLimiters(),
		undefined,
		undefined,
		adapter
	);
}

function makeArgs<T>(request: Request, pattern: string, env: Env): T {
	return {
		request,
		url: new URL(request.url),
		params: {},
		pattern,
		context: requestContext({ env, deferred: createDeferredWork(), client })
	} as T;
}

function secureHeaders(extra: Record<string, string> = {}, origin = ORIGIN): Headers {
	return new Headers({
		origin,
		[COOKIE_SCHEME_HEADER]: 'https:',
		...extra
	});
}

function cookiePairFrom(response: Response, name: string): string {
	const found = response.headers.getSetCookie().find((line) => line.startsWith(`${name}=`));
	if (!found) throw new Error(`missing Set-Cookie for ${name}`);
	return found.split(';', 1)[0] ?? '';
}

function googleFormRequest(path: string, cookie?: string, origin = ORIGIN): Request {
	const body = new URLSearchParams({ intent: 'google' });
	return new Request(`${origin}${path}`, {
		method: 'POST',
		headers: secureHeaders(
			{
				'content-type': 'application/x-www-form-urlencoded',
				...(cookie ? { cookie } : {})
			},
			origin
		),
		body
	});
}

function fakeIdToken(claims: Record<string, unknown>): string {
	const enc = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
	return `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc(claims)}.sig`;
}

async function seedMember(
	email: string,
	name = 'Maya Lin'
): Promise<{ id: string; email: string }> {
	const db = createDb(client);
	const env = buildEnv();
	const key = await resolveAuthSecret(db, env);
	if (!key.ok) throw new Error(key.cause);
	const auth = createAuth(db, env, { secret: key.secret, requestOrigin: ORIGIN });
	const invited = await inviteMember(db, {
		email,
		now: new Date(),
		invitedBy: STAFF_USER_ID
	});
	if (!invited.ok) throw new Error(invited.reason);
	const redeemed = await redeemInvitation(db, auth, {
		token: invited.token,
		name,
		password: MEMBER_PASSWORD,
		headers: secureHeaders(),
		now: new Date()
	});
	if (!redeemed.ok) throw new Error(redeemed.reason);
	return redeemed.user;
}

describe('Google auth callback route', () => {
	beforeEach(async () => {
		const db = createDb(client);
		await db.batch([
			db.delete(authSession),
			db.delete(authAccount),
			db.delete(authMemberInvitation),
			db.delete(authUser),
			db.delete(orgProfile)
		]);
	});

	it('returns 404 on /auth/google/callback when Google sign-in is unconfigured', async () => {
		const request = new Request(`${ORIGIN}/auth/google/callback?code=abc&state=xyz`, {
			headers: secureHeaders()
		});
		const response = await callbackLoader(
			makeArgs<CallbackRoute.LoaderArgs>(request, '/auth/google/callback', buildEnv())
		);
		expect(response.status).toBe(404);
	});

	it('starts Google sign-in from /login with GOOGLE_AUTH_ADAPTER, preserves ?next=, links member, and mints a Better Auth session', async () => {
		const member = await seedMember('maya@riverside.org');
		const fake = fakeAdapter({ sub: 'sub-maya', email: 'MAYA@Riverside.org', name: 'Maya Lin' });
		const env = buildEnv({}, fake.adapter);

		const startRes = (await loginAction(
			makeArgs<LoginRoute.ActionArgs>(
				googleFormRequest('/login?next=%2Fadmin%2Fforms'),
				'/login',
				env
			)
		)) as Response;
		expect(startRes.status).toBe(303);
		expect(startRes.headers.get('location')).toBe(
			'https://accounts.google.com/o/oauth2/v2/auth?state=stub'
		);
		expect(startRes.headers.get('cache-control')).toBe('no-store');
		expect(fake.lastStartOrigin).toBe(ORIGIN);
		expect(fake.lastNonce).toMatch(/^[A-Za-z0-9_-]{43}$/);

		const stateCookieLine = startRes.headers
			.getSetCookie()
			.find((c) => c.startsWith('__Host-bg_google_state='));
		expect(stateCookieLine).toContain('HttpOnly');
		expect(stateCookieLine).toContain('Secure');
		expect(stateCookieLine).toContain('SameSite=Lax');
		expect(stateCookieLine).toContain('Max-Age=600');
		const statePair = cookiePairFrom(startRes, '__Host-bg_google_state');

		const cbReq = new Request(`${ORIGIN}/auth/google/callback?code=c&state=${fake.lastNonce}`, {
			headers: secureHeaders({ cookie: statePair })
		});
		const cbRes = await callbackLoader(
			makeArgs<CallbackRoute.LoaderArgs>(cbReq, '/auth/google/callback', env)
		);
		expect(cbRes.status).toBe(303);
		expect(cbRes.headers.get('location')).toBe('/admin/forms');
		expect(cbRes.headers.get('cache-control')).toBe('no-store');
		expect(fake.lastVerifyAdapterState).toBe('pkce-verifier-stub');

		const setCookies = cbRes.headers.getSetCookie();
		expect(
			setCookies.some((c) => c.startsWith('__Host-bg_google_state=;') && c.includes('Max-Age=0'))
		).toBe(true);
		expect(setCookies.some((c) => c.startsWith('__Host-better-auth.session_token='))).toBe(true);
		expect(setCookies.some((c) => c.startsWith('bg_staff_seen=1'))).toBe(true);

		const db = createDb(client);
		const accounts = await db.select().from(authAccount).where(eq(authAccount.userId, member.id));
		expect(accounts.some((a) => a.providerId === 'google' && a.accountId === 'sub-maya')).toBe(
			true
		);

		const sessionPair = cookiePairFrom(cbRes, '__Host-better-auth.session_token');
		const key = await resolveAuthSecret(db, env);
		if (!key.ok) throw new Error(key.cause);
		const auth = createAuth(db, env, { secret: key.secret, requestOrigin: ORIGIN });
		const session = await auth.api.getSession({ headers: new Headers({ cookie: sessionPair }) });
		expect(session?.user.id).toBe(member.id);
	});

	it('completes a direct GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET round-trip with real PKCE S256 verification', async () => {
		const member = await seedMember('maya@riverside.org');
		const clientId = 'google-client-id-123';
		const clientSecret = 'google-client-secret-456';
		const env = buildEnv({
			GOOGLE_CLIENT_ID: clientId,
			GOOGLE_CLIENT_SECRET: clientSecret
		});

		const startRes = (await loginAction(
			makeArgs<LoginRoute.ActionArgs>(googleFormRequest('/login'), '/login', env)
		)) as Response;
		expect(startRes.status).toBe(303);
		const authUrl = new URL(startRes.headers.get('location') ?? '');
		expect(`${authUrl.origin}${authUrl.pathname}`).toBe(
			'https://accounts.google.com/o/oauth2/v2/auth'
		);
		expect(authUrl.searchParams.get('client_id')).toBe(clientId);
		expect(authUrl.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/auth/google/callback`);
		expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
		const challenge = authUrl.searchParams.get('code_challenge') ?? '';
		const state = authUrl.searchParams.get('state') ?? '';
		expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);

		const statePair = cookiePairFrom(startRes, '__Host-bg_google_state');
		expect(statePair).not.toContain(challenge);

		const nowSec = Math.floor(Date.now() / 1000);
		let verifiedPkce = false;
		vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
			expect(String(input)).toBe('https://oauth2.googleapis.com/token');
			const body = new URLSearchParams(String(init?.body));
			expect(body.get('code')).toBe('google-auth-code');
			expect(body.get('redirect_uri')).toBe(`${ORIGIN}/auth/google/callback`);
			expect(body.get('client_id')).toBe(clientId);
			expect(body.get('client_secret')).toBe(clientSecret);
			const verifier = body.get('code_verifier') ?? '';
			expect(createHash('sha256').update(verifier).digest('base64url')).toBe(challenge);
			verifiedPkce = true;

			const idToken = fakeIdToken({
				iss: 'https://accounts.google.com',
				aud: clientId,
				sub: 'sub-direct-maya',
				email: 'maya@riverside.org',
				email_verified: true,
				name: 'Maya Lin',
				exp: nowSec + 300
			});
			return new Response(JSON.stringify({ id_token: idToken }), {
				status: 200,
				headers: { 'content-type': 'application/json' }
			});
		});

		const cbReq = new Request(
			`${ORIGIN}/auth/google/callback?code=google-auth-code&state=${encodeURIComponent(state)}`,
			{ headers: secureHeaders({ cookie: statePair }) }
		);
		const cbRes = await callbackLoader(
			makeArgs<CallbackRoute.LoaderArgs>(cbReq, '/auth/google/callback', env)
		);
		expect(verifiedPkce).toBe(true);
		expect(cbRes.status).toBe(303);
		expect(cbRes.headers.get('location')).toBe('/admin');

		const db = createDb(client);
		const sessionPair = cookiePairFrom(cbRes, '__Host-better-auth.session_token');
		const key = await resolveAuthSecret(db, env);
		if (!key.ok) throw new Error(key.cause);
		const auth = createAuth(db, env, { secret: key.secret, requestOrigin: ORIGIN });
		const session = await auth.api.getSession({ headers: new Headers({ cookie: sessionPair }) });
		expect(session?.user.id).toBe(member.id);
	});

	it('refuses a conflicting Google sub for an already-linked member', async () => {
		await seedMember('maya@riverside.org');
		const first = fakeAdapter({ sub: 'sub-original', email: 'maya@riverside.org' });
		const firstEnv = buildEnv({}, first.adapter);

		const start1 = (await loginAction(
			makeArgs<LoginRoute.ActionArgs>(googleFormRequest('/login'), '/login', firstEnv)
		)) as Response;
		const cb1 = await callbackLoader(
			makeArgs<CallbackRoute.LoaderArgs>(
				new Request(`${ORIGIN}/auth/google/callback?code=c1&state=${first.lastNonce}`, {
					headers: secureHeaders({ cookie: cookiePairFrom(start1, '__Host-bg_google_state') })
				}),
				'/auth/google/callback',
				firstEnv
			)
		);
		expect(cb1.headers.get('location')).toBe('/admin');

		const second = fakeAdapter({ sub: 'sub-hijack', email: 'maya@riverside.org' });
		const secondEnv = buildEnv({}, second.adapter);
		const start2 = (await loginAction(
			makeArgs<LoginRoute.ActionArgs>(googleFormRequest('/login'), '/login', secondEnv)
		)) as Response;
		const cb2 = await callbackLoader(
			makeArgs<CallbackRoute.LoaderArgs>(
				new Request(`${ORIGIN}/auth/google/callback?code=c2&state=${second.lastNonce}`, {
					headers: secureHeaders({ cookie: cookiePairFrom(start2, '__Host-bg_google_state') })
				}),
				'/auth/google/callback',
				secondEnv
			)
		);
		expect(cb2.status).toBe(303);
		expect(cb2.headers.get('location')).toBe('/login?google_error=not_a_member');
		expect(
			cb2.headers.getSetCookie().some((c) => c.startsWith('__Host-better-auth.session_token='))
		).toBe(false);
	});

	it('auto-redeems a live invitation on /login with Google', async () => {
		const db = createDb(client);
		const invited = await inviteMember(db, {
			email: 'alex@riverside.org',
			now: new Date(),
			invitedBy: STAFF_USER_ID
		});
		if (!invited.ok) throw new Error(invited.reason);

		const fake = fakeAdapter({
			sub: 'sub-alex',
			email: 'alex@riverside.org',
			name: 'Alex Rivera'
		});
		const env = buildEnv({}, fake.adapter);

		const startRes = (await loginAction(
			makeArgs<LoginRoute.ActionArgs>(googleFormRequest('/login'), '/login', env)
		)) as Response;
		const statePair = cookiePairFrom(startRes, '__Host-bg_google_state');

		const cbRes = await callbackLoader(
			makeArgs<CallbackRoute.LoaderArgs>(
				new Request(`${ORIGIN}/auth/google/callback?code=c&state=${fake.lastNonce}`, {
					headers: secureHeaders({ cookie: statePair })
				}),
				'/auth/google/callback',
				env
			)
		);
		expect(cbRes.status).toBe(303);
		expect(cbRes.headers.get('location')).toBe('/admin');
		expect(
			cbRes.headers.getSetCookie().some((c) => c.startsWith('__Host-better-auth.session_token='))
		).toBe(true);

		const users = await db.select().from(authUser).where(eq(authUser.email, 'alex@riverside.org'));
		expect(users).toHaveLength(1);
		expect(users[0]?.emailVerified).toBe(true);
		expect(await hasPasswordCredential(db, users[0]?.id ?? '')).toBe(false);

		const invites = await db
			.select()
			.from(authMemberInvitation)
			.where(eq(authMemberInvitation.email, 'alex@riverside.org'));
		expect(invites[0]?.acceptedAt).not.toBeNull();
	});

	it('redeems a /join invitation with matching Google email and never puts the raw token in the state cookie', async () => {
		const db = createDb(client);
		const invited = await inviteMember(db, {
			email: 'sam@riverside.org',
			now: new Date(),
			invitedBy: STAFF_USER_ID
		});
		if (!invited.ok) throw new Error(invited.reason);

		const fake = fakeAdapter({ sub: 'sub-sam', email: 'sam@riverside.org', name: 'Sam Cho' });
		const env = buildEnv({}, fake.adapter);

		const startRes = (await joinAction(
			makeArgs<JoinRoute.ActionArgs>(
				googleFormRequest(`/join?token=${invited.token}`),
				'/join',
				env
			)
		)) as Response;
		expect(startRes.status).toBe(303);
		expect(startRes.headers.get('cache-control')).toBe('no-store');
		const statePair = cookiePairFrom(startRes, '__Host-bg_google_state');
		expect(statePair).not.toContain(invited.token);

		const cbRes = await callbackLoader(
			makeArgs<CallbackRoute.LoaderArgs>(
				new Request(`${ORIGIN}/auth/google/callback?code=c&state=${fake.lastNonce}`, {
					headers: secureHeaders({ cookie: statePair })
				}),
				'/auth/google/callback',
				env
			)
		);
		expect(cbRes.status).toBe(303);
		expect(cbRes.headers.get('location')).toBe('/admin');
		expect(
			cbRes.headers.getSetCookie().some((c) => c.startsWith('__Host-better-auth.session_token='))
		).toBe(true);
		expect(cbRes.headers.getSetCookie().some((c) => c.startsWith('bg_staff_seen=1'))).toBe(true);
	});

	it('refuses a /join Google sign-in whose verified email does not match the invitation email', async () => {
		const db = createDb(client);
		const invited = await inviteMember(db, {
			email: 'invited@riverside.org',
			now: new Date(),
			invitedBy: STAFF_USER_ID
		});
		if (!invited.ok) throw new Error(invited.reason);

		const fake = fakeAdapter({
			sub: 'sub-wrong',
			email: 'personal@gmail.com',
			name: 'Wrong Account'
		});
		const env = buildEnv({}, fake.adapter);

		const startRes = (await joinAction(
			makeArgs<JoinRoute.ActionArgs>(
				googleFormRequest(`/join?token=${invited.token}`),
				'/join',
				env
			)
		)) as Response;
		const statePair = cookiePairFrom(startRes, '__Host-bg_google_state');

		const cbRes = await callbackLoader(
			makeArgs<CallbackRoute.LoaderArgs>(
				new Request(`${ORIGIN}/auth/google/callback?code=c&state=${fake.lastNonce}`, {
					headers: secureHeaders({ cookie: statePair })
				}),
				'/auth/google/callback',
				env
			)
		);
		expect(cbRes.status).toBe(303);
		expect(cbRes.headers.get('location')).toBe('/login?google_error=invite_mismatch');

		const invites = await db
			.select()
			.from(authMemberInvitation)
			.where(eq(authMemberInvitation.email, 'invited@riverside.org'));
		expect(invites[0]?.acceptedAt).toBeNull();
	});

	it('refuses strangers and STAFF_USER_EMAIL without creating any account', async () => {
		const db = createDb(client);
		for (const email of ['stranger@example.com', STAFF_USER_EMAIL]) {
			const fake = fakeAdapter({ sub: `sub-${email}`, email });
			const env = buildEnv({}, fake.adapter);

			const startRes = (await loginAction(
				makeArgs<LoginRoute.ActionArgs>(googleFormRequest('/login'), '/login', env)
			)) as Response;
			const statePair = cookiePairFrom(startRes, '__Host-bg_google_state');

			const cbRes = await callbackLoader(
				makeArgs<CallbackRoute.LoaderArgs>(
					new Request(`${ORIGIN}/auth/google/callback?code=c&state=${fake.lastNonce}`, {
						headers: secureHeaders({ cookie: statePair })
					}),
					'/auth/google/callback',
					env
				)
			);
			expect(cbRes.status).toBe(303);
			expect(cbRes.headers.get('location')).toBe('/login?google_error=not_a_member');
			expect(
				cbRes.headers.getSetCookie().some((c) => c.startsWith('__Host-better-auth.session_token='))
			).toBe(false);
		}

		expect(await db.select().from(authUser)).toHaveLength(0);
	});

	it('clears state cookie and preserves ?next= on ?error=access_denied and nonce mismatch', async () => {
		const fake = fakeAdapter({ sub: 'sub-x', email: 'x@riverside.org' });
		const env = buildEnv({}, fake.adapter);

		const startRes = (await loginAction(
			makeArgs<LoginRoute.ActionArgs>(
				googleFormRequest('/login?next=%2Fadmin%2Fmembers'),
				'/login',
				env
			)
		)) as Response;
		const statePair = cookiePairFrom(startRes, '__Host-bg_google_state');

		const deniedRes = await callbackLoader(
			makeArgs<CallbackRoute.LoaderArgs>(
				new Request(`${ORIGIN}/auth/google/callback?error=access_denied`, {
					headers: secureHeaders({ cookie: statePair })
				}),
				'/auth/google/callback',
				env
			)
		);
		expect(deniedRes.status).toBe(303);
		expect(deniedRes.headers.get('location')).toBe(
			'/login?next=%2Fadmin%2Fmembers&google_error=failed'
		);
		expect(
			deniedRes.headers
				.getSetCookie()
				.some((c) => c.startsWith('__Host-bg_google_state=;') && c.includes('Max-Age=0'))
		).toBe(true);

		fake.nextVerify = {
			ok: true,
			nonce: 'different-nonce-value-123456',
			sub: 'sub-x',
			email: 'x@riverside.org',
			name: 'X',
			emailVerified: true
		};
		const mismatchRes = await callbackLoader(
			makeArgs<CallbackRoute.LoaderArgs>(
				new Request(`${ORIGIN}/auth/google/callback?code=c&state=different-nonce-value-123456`, {
					headers: secureHeaders({ cookie: statePair })
				}),
				'/auth/google/callback',
				env
			)
		);
		expect(mismatchRes.status).toBe(303);
		expect(mismatchRes.headers.get('location')).toBe(
			'/login?next=%2Fadmin%2Fmembers&google_error=failed'
		);
		expect(
			mismatchRes.headers
				.getSetCookie()
				.some((c) => c.startsWith('__Host-bg_google_state=;') && c.includes('Max-Age=0'))
		).toBe(true);
	});

	it('publishes only closed Google error messages on /login loader when configured', async () => {
		const env = buildEnv({}, fakeAdapter().adapter);
		const valid = await loginLoader(
			makeArgs<LoginRoute.LoaderArgs>(
				new Request(`${ORIGIN}/login?google_error=not_a_member`, { headers: secureHeaders() }),
				'/login',
				env
			)
		);
		expect('googleEnabled' in valid.data && valid.data.googleEnabled).toBe(true);
		expect('googleError' in valid.data ? valid.data.googleError : null).toBe(
			GOOGLE_ERROR_MESSAGES.not_a_member
		);

		const unknown = await loginLoader(
			makeArgs<LoginRoute.LoaderArgs>(
				new Request(`${ORIGIN}/login?google_error=injected_text`, { headers: secureHeaders() }),
				'/login',
				env
			)
		);
		expect('googleError' in unknown.data ? unknown.data.googleError : null).toBeNull();

		const protoKey = await loginLoader(
			makeArgs<LoginRoute.LoaderArgs>(
				new Request(`${ORIGIN}/login?google_error=toString`, { headers: secureHeaders() }),
				'/login',
				env
			)
		);
		expect('googleError' in protoKey.data ? protoKey.data.googleError : null).toBeNull();
	});

	it('returns 404/500 cleanly on /login and /join intent=google when unconfigured, missing signing key, dead token, or invalid pin', async () => {
		const unconfiguredLogin = await loginAction(
			makeArgs<LoginRoute.ActionArgs>(googleFormRequest('/login'), '/login', buildEnv())
		);
		expect(unconfiguredLogin).not.toBeInstanceOf(Response);
		if (!(unconfiguredLogin instanceof Response)) {
			expect(unconfiguredLogin.init?.status).toBe(404);
		}

		const unconfiguredJoin = await joinAction(
			makeArgs<JoinRoute.ActionArgs>(googleFormRequest('/join?token=abc'), '/join', buildEnv())
		);
		expect(unconfiguredJoin).not.toBeInstanceOf(Response);
		if (!(unconfiguredJoin instanceof Response)) {
			expect(unconfiguredJoin.init?.status).toBe(404);
		}

		const adapterEnv = buildEnv({}, fakeAdapter().adapter);
		const deadJoin = (await joinAction(
			makeArgs<JoinRoute.ActionArgs>(googleFormRequest('/join?token=dead'), '/join', adapterEnv)
		)) as Response;
		expect(deadJoin.status).toBe(303);
		expect(deadJoin.headers.get('location')).toBe('/join');

		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const badPinEnv = buildEnv({ BETTER_AUTH_URL: 'localhost:8787' }, fakeAdapter().adapter);
			const loginBadPin = await loginAction(
				makeArgs<LoginRoute.ActionArgs>(googleFormRequest('/login'), '/login', badPinEnv)
			);
			expect(loginBadPin).not.toBeInstanceOf(Response);
			if (!(loginBadPin instanceof Response)) {
				expect(loginBadPin.init?.status).toBe(500);
				expect(loginBadPin.data.form.result.error?.['']?.[0]).toBe(PIN_UNUSABLE);
			}
		} finally {
			logged.mockRestore();
		}

		const noSecretEnv = readEnv(
			{ ADMIN_PASSWORD: PASSWORD },
			specRateLimiters(),
			undefined,
			undefined,
			fakeAdapter().adapter
		);
		await withSigningKeyUnreadable(async () => {
			const loginNoKey = await loginAction(
				makeArgs<LoginRoute.ActionArgs>(googleFormRequest('/login'), '/login', noSecretEnv)
			);
			expect(loginNoKey).not.toBeInstanceOf(Response);
			if (!(loginNoKey instanceof Response)) {
				expect(loginNoKey.init?.status).toBe(500);
				expect(loginNoKey.data.form.result.error?.['']?.[0]).toBe(SIGNING_KEY_UNREADABLE);
			}
		});
	});

	it('logs verify throws without secrets and clears state cookie on callback failure', async () => {
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const throwingAdapter: GoogleAuthAdapter = {
			start: async () => ({
				ok: true,
				url: 'https://accounts.google.com/o/oauth2/v2/auth?state=s',
				adapterState: 'secret-verifier'
			}),
			verify: async () => {
				throw new Error('upstream fail with super-secret-code');
			}
		};
		const env = buildEnv({}, throwingAdapter);
		const startRes = (await loginAction(
			makeArgs<LoginRoute.ActionArgs>(googleFormRequest('/login?next=%2Fadmin'), '/login', env)
		)) as Response;
		const statePair = cookiePairFrom(startRes, '__Host-bg_google_state');

		const cbRes = await callbackLoader(
			makeArgs<CallbackRoute.LoaderArgs>(
				new Request(`${ORIGIN}/auth/google/callback?code=super-secret-code&state=s`, {
					headers: secureHeaders({ cookie: statePair })
				}),
				'/auth/google/callback',
				env
			)
		);
		expect(cbRes.status).toBe(303);
		expect(cbRes.headers.get('location')).toBe('/login?next=%2Fadmin&google_error=failed');
		expect(
			cbRes.headers
				.getSetCookie()
				.some((c) => c.startsWith('__Host-bg_google_state=;') && c.includes('Max-Age=0'))
		).toBe(true);
		expect(errorSpy.mock.calls.flat().join(' ')).not.toContain('super-secret-code');
	});

	it('redirects /auth/google/callback to /login?google_error=failed and clears state on missing/tampered state or failed verification', async () => {
		const fake = fakeAdapter({ sub: 'sub-x', email: 'x@riverside.org' });
		const env = buildEnv({}, fake.adapter);

		for (const cookie of [undefined, '__Host-bg_google_state=tampered-cookie-value']) {
			const cbRes = await callbackLoader(
				makeArgs<CallbackRoute.LoaderArgs>(
					new Request(`${ORIGIN}/auth/google/callback?code=c&state=s`, {
						headers: secureHeaders(cookie ? { cookie } : {})
					}),
					'/auth/google/callback',
					env
				)
			);
			expect(cbRes.status).toBe(303);
			expect(cbRes.headers.get('location')).toBe('/login?google_error=failed');
			expect(cbRes.headers.get('cache-control')).toBe('no-store');
			expect(
				cbRes.headers
					.getSetCookie()
					.some((c) => c.startsWith('__Host-bg_google_state=;') && c.includes('Max-Age=0'))
			).toBe(true);
		}

		const startRes = (await loginAction(
			makeArgs<LoginRoute.ActionArgs>(
				googleFormRequest('/login?next=%2Fadmin%2Fforms'),
				'/login',
				env
			)
		)) as Response;
		const statePair = cookiePairFrom(startRes, '__Host-bg_google_state');
		fake.nextVerify = { ok: false, reason: 'invalid' };

		const invalidRes = await callbackLoader(
			makeArgs<CallbackRoute.LoaderArgs>(
				new Request(`${ORIGIN}/auth/google/callback?code=c&state=${fake.lastNonce}`, {
					headers: secureHeaders({ cookie: statePair })
				}),
				'/auth/google/callback',
				env
			)
		);
		expect(invalidRes.status).toBe(303);
		expect(invalidRes.headers.get('location')).toBe(
			'/login?next=%2Fadmin%2Fforms&google_error=failed'
		);
		expect(invalidRes.headers.get('cache-control')).toBe('no-store');
		expect(
			invalidRes.headers
				.getSetCookie()
				.some((c) => c.startsWith('__Host-bg_google_state=;') && c.includes('Max-Age=0'))
		).toBe(true);
	});

	it('handles adapter.start failures and throws on POST /login and POST /join intent=google', async () => {
		const db = createDb(client);
		const invited = await inviteMember(db, {
			email: 'start-fail@riverside.org',
			now: new Date(),
			invitedBy: STAFF_USER_ID
		});
		if (!invited.ok) throw new Error(invited.reason);

		const unconfiguredAdapter: GoogleAuthAdapter = {
			start: async () => ({ ok: false, reason: 'unconfigured' }),
			verify: async () => ({ ok: false, reason: 'unconfigured' })
		};
		const throwingAdapter: GoogleAuthAdapter = {
			start: async () => {
				throw new Error('oauth start boom');
			},
			verify: async () => ({ ok: false, reason: 'unconfigured' })
		};

		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		for (const adapter of [unconfiguredAdapter, throwingAdapter]) {
			const env = buildEnv({}, adapter);
			const loginRes = (await loginAction(
				makeArgs<LoginRoute.ActionArgs>(
					googleFormRequest('/login?next=%2Fadmin%2Fforms'),
					'/login',
					env
				)
			)) as Response;
			expect(loginRes.status).toBe(303);
			expect(loginRes.headers.get('location')).toBe(
				'/login?next=%2Fadmin%2Fforms&google_error=failed'
			);

			const joinRes = await joinAction(
				makeArgs<JoinRoute.ActionArgs>(
					googleFormRequest(`/join?token=${invited.token}`),
					'/join',
					env
				)
			);
			expect(joinRes).not.toBeInstanceOf(Response);
			if (!(joinRes instanceof Response)) {
				expect(joinRes.init?.status).toBe(500);
				expect(joinRes.data.form.result.error?.['']?.[0]).toBe(GOOGLE_ERROR_MESSAGES.failed);
			}
		}
		expect(errorSpy).toHaveBeenCalled();
	});

	it('omits googleEnabled and googleError on GET /login when Google sign-in is unconfigured', async () => {
		const res = await loginLoader(
			makeArgs<LoginRoute.LoaderArgs>(
				new Request(`${ORIGIN}/login?google_error=not_a_member`, { headers: secureHeaders() }),
				'/login',
				buildEnv()
			)
		);
		expect('googleEnabled' in res.data).toBe(false);
		expect('googleError' in res.data).toBe(false);
		expect(new Headers(res.init?.headers).get('cache-control')).toBe('no-store');
	});

	it('emits googleEnabled on GET /join for accept and dead shapes only when Google sign-in is configured', async () => {
		const db = createDb(client);
		const invited = await inviteMember(db, {
			email: 'join-loader@riverside.org',
			now: new Date(),
			invitedBy: STAFF_USER_ID
		});
		if (!invited.ok) throw new Error(invited.reason);

		const configuredEnv = buildEnv({}, fakeAdapter().adapter);
		const acceptData = await joinLoader(
			makeArgs<JoinRoute.LoaderArgs>(
				new Request(`${ORIGIN}/join?token=${invited.token}`, { headers: secureHeaders() }),
				'/join',
				configuredEnv
			)
		);
		expect(acceptData.shape).toBe('accept');
		expect('googleEnabled' in acceptData && acceptData.googleEnabled).toBe(true);

		const deadData = await joinLoader(
			makeArgs<JoinRoute.LoaderArgs>(
				new Request(`${ORIGIN}/join?token=dead`, { headers: secureHeaders() }),
				'/join',
				configuredEnv
			)
		);
		expect(deadData.shape).toBe('dead');
		expect('googleEnabled' in deadData && deadData.googleEnabled).toBe(true);

		const unconfiguredData = await joinLoader(
			makeArgs<JoinRoute.LoaderArgs>(
				new Request(`${ORIGIN}/join?token=${invited.token}`, { headers: secureHeaders() }),
				'/join',
				buildEnv()
			)
		);
		expect(unconfiguredData.shape).toBe('accept');
		expect('googleEnabled' in unconfiguredData).toBe(false);
	});

	it('clears state cookie and redirects to failed on /auth/google/callback when signing key is unreadable or BETTER_AUTH_URL pin is invalid', async () => {
		const fake = fakeAdapter({ sub: 'sub-pin-fail', email: 'pin-fail@riverside.org' });
		const startEnv = buildEnv({}, fake.adapter);
		const startRes = (await loginAction(
			makeArgs<LoginRoute.ActionArgs>(googleFormRequest('/login?next=%2Fadmin'), '/login', startEnv)
		)) as Response;
		const statePair = cookiePairFrom(startRes, '__Host-bg_google_state');

		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const noSecretEnv = readEnv(
				{ ADMIN_PASSWORD: PASSWORD },
				specRateLimiters(),
				undefined,
				undefined,
				fake.adapter
			);
			await withSigningKeyUnreadable(async () => {
				const noKeyRes = await callbackLoader(
					makeArgs<CallbackRoute.LoaderArgs>(
						new Request(`${ORIGIN}/auth/google/callback?code=c&state=${fake.lastNonce}`, {
							headers: secureHeaders({ cookie: statePair })
						}),
						'/auth/google/callback',
						noSecretEnv
					)
				);
				expect(noKeyRes.status).toBe(303);
				expect(noKeyRes.headers.get('location')).toBe('/login?google_error=failed');
				expect(noKeyRes.headers.get('cache-control')).toBe('no-store');
				expect(
					noKeyRes.headers
						.getSetCookie()
						.some((c) => c.startsWith('__Host-bg_google_state=;') && c.includes('Max-Age=0'))
				).toBe(true);
			});

			const badPinEnv = buildEnv({ BETTER_AUTH_URL: 'localhost:8787' }, fake.adapter);
			const badPinRes = await callbackLoader(
				makeArgs<CallbackRoute.LoaderArgs>(
					new Request(`${ORIGIN}/auth/google/callback?code=c&state=${fake.lastNonce}`, {
						headers: secureHeaders({ cookie: statePair })
					}),
					'/auth/google/callback',
					badPinEnv
				)
			);
			expect(badPinRes.status).toBe(303);
			expect(badPinRes.headers.get('location')).toBe('/login?next=%2Fadmin&google_error=failed');
			expect(badPinRes.headers.get('cache-control')).toBe('no-store');
			expect(
				badPinRes.headers
					.getSetCookie()
					.some((c) => c.startsWith('__Host-bg_google_state=;') && c.includes('Max-Age=0'))
			).toBe(true);
		} finally {
			logged.mockRestore();
		}
	});

	it('forwards BETTER_AUTH_URL pinned origin to adapter.start and adapter.verify across hosts', async () => {
		const fake = fakeAdapter({ sub: 'sub-pinned', email: 'pinned@riverside.org' });
		const env = buildEnv({ BETTER_AUTH_URL: 'https://donate.example.org/admin/' }, fake.adapter);
		const incomingHost = 'https://internal.proxy.local';

		const startRes = (await loginAction(
			makeArgs<LoginRoute.ActionArgs>(
				googleFormRequest('/login', undefined, incomingHost),
				'/login',
				env
			)
		)) as Response;
		expect(startRes.status).toBe(303);
		expect(fake.lastStartOrigin).toBe('https://donate.example.org');

		const statePair = cookiePairFrom(startRes, '__Host-bg_google_state');
		await callbackLoader(
			makeArgs<CallbackRoute.LoaderArgs>(
				new Request(`${incomingHost}/auth/google/callback?code=c&state=${fake.lastNonce}`, {
					headers: secureHeaders({ cookie: statePair }, incomingHost)
				}),
				'/auth/google/callback',
				env
			)
		);
		expect(fake.lastVerifyOrigin).toBe('https://donate.example.org');

		const db = createDb(client);
		const invited = await inviteMember(db, {
			email: 'join-pinned@riverside.org',
			now: new Date(),
			invitedBy: STAFF_USER_ID
		});
		if (!invited.ok) throw new Error(invited.reason);
		fake.lastStartOrigin = null;
		const joinStart = (await joinAction(
			makeArgs<JoinRoute.ActionArgs>(
				googleFormRequest(`/join?token=${invited.token}`, undefined, incomingHost),
				'/join',
				env
			)
		)) as Response;
		expect(joinStart.status).toBe(303);
		expect(fake.lastStartOrigin).toBe('https://donate.example.org');
	});

	it('hides ownPassword on /admin/members and blocks /admin/members/password for Google-only members', async () => {
		await run(
			stmt(
				`insert into org_profile (id, legal_name, tax_id, notification_email, created_at, updated_at)
				 values ('default', 'Riverbank Trust', '12-3456789', 'alerts@example.org', 0, 0)`
			)
		);

		const db = createDb(client);
		const invited = await inviteMember(db, {
			email: 'google-only@riverside.org',
			now: new Date(),
			invitedBy: STAFF_USER_ID
		});
		if (!invited.ok) throw new Error(invited.reason);

		const fake = fakeAdapter({
			sub: 'sub-google-only',
			email: 'google-only@riverside.org',
			name: 'Google Member'
		});
		const env = buildEnv(
			{
				STRIPE_SECRET_KEY: 'sk_test_x',
				STRIPE_PUBLISHABLE_KEY: 'pk_test_x',
				SMTP_HOST: 'smtp.example.org',
				SMTP_USERNAME: 'apikey',
				SMTP_PASSWORD: 'mail-secret',
				MAIL_FROM: 'giving@example.org'
			},
			fake.adapter
		);

		const startRes = (await joinAction(
			makeArgs<JoinRoute.ActionArgs>(
				googleFormRequest(`/join?token=${invited.token}`),
				'/join',
				env
			)
		)) as Response;
		const cbRes = await callbackLoader(
			makeArgs<CallbackRoute.LoaderArgs>(
				new Request(`${ORIGIN}/auth/google/callback?code=c&state=${fake.lastNonce}`, {
					headers: secureHeaders({ cookie: cookiePairFrom(startRes, '__Host-bg_google_state') })
				}),
				'/auth/google/callback',
				env
			)
		);
		const sessionCookie = cookiePairFrom(cbRes, '__Host-better-auth.session_token');

		const membersRequest = mountRoutes([
			{ path: undefined, module: appLayout },
			{ path: 'admin/members', module: membersRoute }
		]);
		const membersRes = await membersRequest(
			new Request(`${ORIGIN}/admin/members`, { headers: { cookie: sessionCookie } }),
			{ env }
		);
		expect(membersRes.status).toBe(200);
		const membersData = (await membersRes.json()) as { mayManage: boolean; ownPassword: boolean };
		expect(membersData.mayManage).toBe(false);
		expect(membersData.ownPassword).toBe(false);

		const passwordRequest = mountRoutes([
			{ path: undefined, module: appLayout },
			{ path: 'admin/members/password', module: passwordRoute }
		]);
		const getPassword = await passwordRequest(
			new Request(`${ORIGIN}/admin/members/password`, { headers: { cookie: sessionCookie } }),
			{ env }
		);
		expect(getPassword.status).toBe(303);
		expect(getPassword.headers.get('location')).toBe('/admin/members');

		const body = new FormData();
		body.set('current_password', 'anything-at-all');
		body.set('new_password', 'another-long-password');
		const postPassword = await passwordRequest(
			new Request(`${ORIGIN}/admin/members/password`, {
				method: 'POST',
				headers: { cookie: sessionCookie, origin: ORIGIN },
				body
			}),
			{ env }
		);
		expect(postPassword.status).toBe(403);
		const payload = (await postPassword.json()) as {
			form: { result: { error?: Record<string, string[]> } };
		};
		expect(payload.form.result.error?.['']?.[0]).toContain(
			'This account signs in with Google and has no password to change.'
		);
	});

	it('keeps ownPassword true on /admin/members and allows /admin/members/password for dual-auth members', async () => {
		await run(
			stmt(
				`insert into org_profile (id, legal_name, tax_id, notification_email, created_at, updated_at)
				 values ('default', 'Riverbank Trust', '12-3456789', 'alerts@example.org', 0, 0)`
			)
		);

		const member = await seedMember('dual@riverside.org', 'Dual Auth');
		const fake = fakeAdapter({
			sub: 'sub-dual',
			email: 'dual@riverside.org',
			name: 'Dual Auth'
		});
		const env = buildEnv(
			{
				STRIPE_SECRET_KEY: 'sk_test_x',
				STRIPE_PUBLISHABLE_KEY: 'pk_test_x',
				SMTP_HOST: 'smtp.example.org',
				SMTP_USERNAME: 'apikey',
				SMTP_PASSWORD: 'mail-secret',
				MAIL_FROM: 'giving@example.org'
			},
			fake.adapter
		);

		const startRes = (await loginAction(
			makeArgs<LoginRoute.ActionArgs>(googleFormRequest('/login'), '/login', env)
		)) as Response;
		const cbRes = await callbackLoader(
			makeArgs<CallbackRoute.LoaderArgs>(
				new Request(`${ORIGIN}/auth/google/callback?code=c&state=${fake.lastNonce}`, {
					headers: secureHeaders({ cookie: cookiePairFrom(startRes, '__Host-bg_google_state') })
				}),
				'/auth/google/callback',
				env
			)
		);
		expect(cbRes.status).toBe(303);

		const db = createDb(client);
		expect(await hasPasswordCredential(db, member.id)).toBe(true);
		const accounts = await db.select().from(authAccount).where(eq(authAccount.userId, member.id));
		expect(accounts.map((a) => a.providerId).sort()).toEqual(['credential', 'google']);

		const sessionCookie = cookiePairFrom(cbRes, '__Host-better-auth.session_token');
		const membersRequest = mountRoutes([
			{ path: undefined, module: appLayout },
			{ path: 'admin/members', module: membersRoute }
		]);
		const membersRes = await membersRequest(
			new Request(`${ORIGIN}/admin/members`, { headers: { cookie: sessionCookie } }),
			{ env }
		);
		expect(membersRes.status).toBe(200);
		const membersData = (await membersRes.json()) as { mayManage: boolean; ownPassword: boolean };
		expect(membersData.mayManage).toBe(false);
		expect(membersData.ownPassword).toBe(true);

		const passwordRequest = mountRoutes([
			{ path: undefined, module: appLayout },
			{ path: 'admin/members/password', module: passwordRoute }
		]);
		const getPassword = await passwordRequest(
			new Request(`${ORIGIN}/admin/members/password`, { headers: { cookie: sessionCookie } }),
			{ env }
		);
		expect(getPassword.status).toBe(200);
	});
});
