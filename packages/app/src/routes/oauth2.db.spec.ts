import { afterAll, describe, expect, it } from 'vitest';
import { safeNext } from '$lib/server/auth';
import { authorizeResumeCookie, readAuthorizeResume } from '$lib/server/auth/authorize-resume';
import { platformClientStatement } from '$lib/server/auth/platform-client';
import { client } from '$lib/server/db/database.testing';
import { createDb } from '$lib/server/db/client';
import { carryingSponsorTransport } from '$lib/server/payments/sponsor-transport';
import { createDeferredWork } from '$lib/server/runtime/deferred';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';
import { requestContext } from '../request-context';
import * as discovery from './[.]well-known.openid-configuration';
import { signInAsDeployer, signInAsMember } from '../staff-session.testing';
import * as authorize from './oauth2.authorize';
import * as jwks from './oauth2.jwks';
import * as token from './oauth2.token';

// a hosted site as Better Giving's OpenID provider, driven through the route modules the way a
// request reaches them. a db spec because the client, the signing keys and the codes are rows.

const SITE = 'https://hope-water.better.giving';
const PLATFORM = 'https://better.giving';
const CLIENT_ID = 'bg-platform-client';
const CLIENT_SECRET = 'platform-client-secret-of-real-length-0123456789';

const db = createDb(client);

/** a hosted site's bindings: the sponsor rail on, which is what hosted means here. */
const HOSTED = readEnv(
	{
		SPONSOR_API_KEY: 'spk_test',
		SPONSOR_EVENTS_SECRET: 'whsec_test',
		BETTER_AUTH_SECRET: 'ab'.repeat(32)
	},
	specRateLimiters()
);
/** the same site with `BETTER_AUTH_URL` pinned to its public address. */
const PINNED = readEnv(
	{
		SPONSOR_API_KEY: 'spk_test',
		SPONSOR_EVENTS_SECRET: 'whsec_test',
		BETTER_AUTH_SECRET: 'ab'.repeat(32),
		BETTER_AUTH_URL: SITE
	},
	specRateLimiters()
);
/** where a TLS-terminating proxy's upstream request arrives, which is not the public address. */
const UPSTREAM = 'http://127.0.0.1:3000';
const SELF_HOSTED = readEnv({ BETTER_AUTH_SECRET: 'ab'.repeat(32) }, specRateLimiters());

/** provisioning's write of Better Giving's client. */
async function provision(clientId: string, clientSecret: string): Promise<void> {
	const { statement } = await platformClientStatement(
		db,
		{ platformUrl: PLATFORM, clientId, clientSecret },
		new Date()
	);
	await db.batch([statement]);
}

await provision(CLIENT_ID, CLIENT_SECRET);

type Args = {
	request: Request;
	context: ReturnType<typeof requestContext>;
	params: object;
	url: URL;
};

function args(path: string, env: Env, init?: RequestInit, origin: string = SITE): Args {
	const request = new Request(`${origin}${path}`, init);
	return {
		request,
		context: requestContext({ env, deferred: createDeferredWork(), client }),
		params: {},
		url: new URL(request.url)
	};
}

/** a loader's answer, a thrown `Response` included. */
async function answer(run: () => Promise<Response>): Promise<Response> {
	try {
		return await run();
	} catch (thrown) {
		if (thrown instanceof Response) return thrown;
		throw thrown;
	}
}

describe('discovery', () => {
	it('answers the provider’s configuration on a hosted site', async () => {
		const response = await answer(
			() =>
				discovery.loader(
					args('/.well-known/openid-configuration', HOSTED) as never
				) as Promise<Response>
		);
		expect(response.status).toBe(200);
		const body = (await response.json()) as Record<string, unknown>;
		expect(body).toMatchObject({
			issuer: SITE,
			authorization_endpoint: `${SITE}/oauth2/authorize`,
			token_endpoint: `${SITE}/oauth2/token`,
			jwks_uri: `${SITE}/oauth2/jwks`,
			response_types_supported: ['code'],
			grant_types_supported: ['authorization_code'],
			code_challenge_methods_supported: ['S256'],
			scopes_supported: ['openid', 'email', 'profile'],
			id_token_signing_alg_values_supported: ['RS256'],
			authorization_response_iss_parameter_supported: true
		});
		for (const unserved of [
			'registration_endpoint',
			'userinfo_endpoint',
			'end_session_endpoint',
			'introspection_endpoint',
			'revocation_endpoint',
			'acr_values_supported',
			'introspection_endpoint_auth_methods_supported',
			'revocation_endpoint_auth_methods_supported',
			'prompt_values_supported'
		]) {
			expect(body).not.toHaveProperty(unserved);
		}
		expect(body.claims_supported).not.toContain('given_name');
		expect(body.claims_supported).not.toContain('family_name');
		expect(body.claims_supported).toContain('updated_at');
	});

	it('answers the provider’s configuration on a binding-hosted site without SPONSOR_API_KEY or SPONSOR_EVENTS_SECRET', async () => {
		const bindingHosted = carryingSponsorTransport(SELF_HOSTED, {
			fetch: async () => new Response(null, { status: 404 })
		});
		const response = await answer(
			() =>
				discovery.loader(
					args('/.well-known/openid-configuration', bindingHosted) as never
				) as Promise<Response>
		);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			issuer: SITE,
			authorization_endpoint: `${SITE}/oauth2/authorize`,
			token_endpoint: `${SITE}/oauth2/token`,
			jwks_uri: `${SITE}/oauth2/jwks`
		});
	});

	it('names the pinned origin as issuer when the request arrives at another', async () => {
		const response = await answer(
			() =>
				discovery.loader(
					args('/.well-known/openid-configuration', PINNED, undefined, UPSTREAM) as never
				) as Promise<Response>
		);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			issuer: SITE,
			authorization_endpoint: `${SITE}/oauth2/authorize`,
			token_endpoint: `${SITE}/oauth2/token`,
			jwks_uri: `${SITE}/oauth2/jwks`
		});
	});

	it('names an https issuer when an unpinned request arrives over plain http', async () => {
		const response = await answer(
			() =>
				discovery.loader(
					args(
						'/.well-known/openid-configuration',
						HOSTED,
						undefined,
						'http://hope-water.better.giving'
					) as never
				) as Promise<Response>
		);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			issuer: SITE,
			token_endpoint: `${SITE}/oauth2/token`
		});
	});

	it('is a 404 on a self-hosted site', async () => {
		const response = await answer(
			() =>
				discovery.loader(
					args('/.well-known/openid-configuration', SELF_HOSTED) as never
				) as Promise<Response>
		);
		expect(response.status).toBe(404);
	});
});

describe('JWKS', () => {
	it('answers one RS256 public key on a hosted site, and no private part', async () => {
		const response = await answer(() => jwks.loader(args('/oauth2/jwks', HOSTED) as never));
		expect(response.status).toBe(200);
		const { keys } = (await response.json()) as { keys: Record<string, unknown>[] };
		expect(keys).toHaveLength(1);
		expect(keys[0]).toMatchObject({ kty: 'RSA', alg: 'RS256' });
		expect(keys[0]).toHaveProperty('kid');
		expect(keys[0]).not.toHaveProperty('d');
	});

	it('is a 404 on a self-hosted site', async () => {
		const response = await answer(() => jwks.loader(args('/oauth2/jwks', SELF_HOSTED) as never));
		expect(response.status).toBe(404);
	});
});

const VERIFIER = 'a-pkce-code-verifier-that-is-at-least-forty-three-characters-long';
const REDIRECT = `${PLATFORM}/auth/site/callback`;

function base64url(bytes: ArrayBuffer | Uint8Array): string {
	return Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString(
		'base64url'
	);
}

async function s256(verifier: string): Promise<string> {
	return base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
}

/** Better Giving's authorize request, as its sign-in sends the browser here. */
async function authorizeQuery(overrides: Record<string, string | null> = {}): Promise<string> {
	const query: Record<string, string | null> = {
		response_type: 'code',
		client_id: CLIENT_ID,
		redirect_uri: REDIRECT,
		scope: 'openid email profile',
		state: 'state-from-better-giving',
		code_challenge: await s256(VERIFIER),
		code_challenge_method: 'S256',
		...overrides
	};
	const params = new URLSearchParams();
	for (const [name, value] of Object.entries(query)) if (value !== null) params.set(name, value);
	return `/oauth2/authorize?${params}`;
}

/**
 * a browser asking authorize: a document navigation unless `fetched`, which is React Router
 * following the login action's redirect client-side, as `GET /oauth2/authorize.data`.
 */
async function authorizeAs(
	cookie: string | null,
	path: string,
	{
		fetched = false,
		env = HOSTED,
		origin = SITE
	}: { fetched?: boolean; env?: Env; origin?: string } = {}
): Promise<Response> {
	const headers = new Headers(
		fetched
			? { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }
			: { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
	);
	if (cookie !== null) headers.set('cookie', cookie);
	return answer(
		() => authorize.loader(args(path, env, { headers }, origin) as never) as Promise<Response>
	);
}

/** Better Giving exchanging a code, its client authenticated with HTTP Basic. */
async function exchange(
	fields: Record<string, string>,
	credentials: { id: string; secret: string } = { id: CLIENT_ID, secret: CLIENT_SECRET },
	{ env = HOSTED, origin = SITE }: { env?: Env; origin?: string } = {}
): Promise<Response> {
	const basic = Buffer.from(`${credentials.id}:${credentials.secret}`).toString('base64');
	return answer(() =>
		token.action(
			args(
				'/oauth2/token',
				env,
				{
					method: 'POST',
					headers: {
						authorization: `Basic ${basic}`,
						'content-type': 'application/x-www-form-urlencoded'
					},
					body: new URLSearchParams({
						grant_type: 'authorization_code',
						redirect_uri: REDIRECT,
						code_verifier: VERIFIER,
						...fields
					})
				},
				origin
			) as never
		)
	);
}

/** the claims of an ID token whose signature verifies against this site's JWKS. */
async function verifiedClaims(idToken: string): Promise<Record<string, unknown>> {
	const [header, payload, signature] = idToken.split('.') as [string, string, string];
	const { kid, alg } = JSON.parse(Buffer.from(header, 'base64url').toString()) as {
		kid: string;
		alg: string;
	};
	expect(alg).toBe('RS256');
	const listed = (await (
		await answer(() => jwks.loader(args('/oauth2/jwks', HOSTED) as never))
	).json()) as { keys: (JsonWebKey & { kid: string })[] };
	const jwk = listed.keys.find((key) => key.kid === kid);
	expect(jwk).toBeDefined();
	const { kid: _kid, alg: _alg, ...material } = jwk as JsonWebKey & { kid: string };
	const key = await crypto.subtle.importKey(
		'jwk',
		material,
		{ name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
		false,
		['verify']
	);
	const valid = await crypto.subtle.verify(
		'RSASSA-PKCS1-v1_5',
		key,
		Buffer.from(signature, 'base64url'),
		new TextEncoder().encode(`${header}.${payload}`)
	);
	expect(valid).toBe(true);
	return JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<string, unknown>;
}

const NONCE = 'n-0S6_WzA2Mj';

const deployment = { env: HOSTED, password: 'the-deployers-own-password', origin: SITE };
const memberCookie = await signInAsMember(db, deployment);
const staffCookie = await signInAsDeployer(db, deployment);

describe('the code flow', () => {
	it('gives a signed-in member’s browser a code, and Better Giving an ID token for it', async () => {
		const sent = await authorizeAs(memberCookie, await authorizeQuery({ nonce: NONCE }));
		expect(sent.status).toBe(302);
		const back = new URL(sent.headers.get('location') ?? '');
		expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
		expect(back.searchParams.get('state')).toBe('state-from-better-giving');
		const code = back.searchParams.get('code');
		expect(code).toBeTruthy();

		const exchanged = await exchange({ code: code ?? '' });
		expect(exchanged.status).toBe(200);
		const body = (await exchanged.json()) as Record<string, unknown>;
		expect(body).not.toHaveProperty('refresh_token');
		const claims = await verifiedClaims(String(body.id_token));
		const member = await client.execute({
			sql: 'select id from auth_user where email = ?',
			args: ['nadia@riverbanktrust.org']
		});
		const stored = await client.execute({
			sql: 'select floor(updated_at / 1000) as seconds from auth_user where email = ?',
			args: ['nadia@riverbanktrust.org']
		});
		expect(claims).toMatchObject({
			iss: SITE,
			aud: CLIENT_ID,
			email: 'nadia@riverbanktrust.org',
			email_verified: true,
			nonce: NONCE,
			sub: member.rows[0]?.id
		});
		expect(claims.sub).toEqual(expect.stringMatching(/.+/));
		// seconds, as OpenID Connect Core 5.1 has it: auth_user.updated_at is milliseconds.
		expect(claims.updated_at).toBe(Number(stored.rows[0]?.seconds));
		expect(claims).not.toHaveProperty('acr');
		// the name as the member typed it, and no split of it: "Nadia Hart" is no given and family pair.
		expect(claims.name).toBe('Nadia Hart');
		expect(claims).not.toHaveProperty('given_name');
		expect(claims).not.toHaveProperty('family_name');
		const now = Math.floor(Date.now() / 1000);
		expect(claims.exp).toEqual(expect.any(Number));
		expect(claims.iat).toEqual(expect.any(Number));
		expect(claims.exp as number).toBeGreaterThan(now);
		expect(claims.iat as number).toBeLessThanOrEqual(now);
		expect(claims.exp as number).toBeGreaterThan(claims.iat as number);
		expect((claims.exp as number) - (claims.iat as number)).toBe(3600);
	});

	it('leaves updated_at out of an ID token for a code asked with no profile scope', async () => {
		const sent = await authorizeAs(
			memberCookie,
			await authorizeQuery({ scope: 'openid email', nonce: NONCE })
		);
		const code = new URL(sent.headers.get('location') ?? '').searchParams.get('code') ?? '';
		expect(code).toBeTruthy();
		const exchanged = await exchange({ code });
		expect(exchanged.status).toBe(200);
		const claims = await verifiedClaims(
			String(((await exchanged.json()) as { id_token: string }).id_token)
		);
		expect(claims).toMatchObject({ email: 'nadia@riverbanktrust.org', email_verified: true });
		expect(claims).not.toHaveProperty('updated_at');
	});

	it('signs an ID token with the pinned issuer when the request arrives at another origin', async () => {
		const sent = await authorizeAs(memberCookie, await authorizeQuery({ nonce: NONCE }), {
			env: PINNED,
			origin: UPSTREAM
		});
		expect(sent.status).toBe(302);
		const code = new URL(sent.headers.get('location') ?? '').searchParams.get('code') ?? '';
		expect(code).toBeTruthy();
		const exchanged = await exchange({ code }, undefined, { env: PINNED, origin: UPSTREAM });
		expect(exchanged.status).toBe(200);
		const claims = await verifiedClaims(
			String(((await exchanged.json()) as { id_token: string }).id_token)
		);
		expect(claims).toMatchObject({ iss: SITE, aud: CLIENT_ID });
	});

	it('sends the member on to the callback when React Router fetches authorize after sign-in', async () => {
		const sent = await authorizeAs(memberCookie, await authorizeQuery(), { fetched: true });
		expect(sent.status).toBe(302);
		const back = new URL(sent.headers.get('location') ?? '');
		expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
		expect(back.searchParams.get('state')).toBe('state-from-better-giving');
		expect(back.searchParams.get('code')).toBeTruthy();
	});

	it('carries the rolled-forward session cookie out on the redirect to Better Giving', async () => {
		// past `updateAge` ($lib/server/auth/index.ts), which is what makes better-auth write a fresh
		// expiry and a fresh cookie on the next read. both columns move together: the row stays
		// valid, it is only older than a day.
		const twoDays = 2 * 24 * 60 * 60 * 1000;
		await client.execute({
			sql: `update auth_session set updated_at = updated_at - ?1, expires_at = expires_at - ?1
				where user_id = (select id from auth_user where email = ?2)`,
			args: [twoDays, 'nadia@riverbanktrust.org']
		});

		const sent = await authorizeAs(memberCookie, await authorizeQuery());
		expect(sent.status).toBe(302);
		expect(sent.headers.getSetCookie().some((value) => value.includes('session_token'))).toBe(true);
	});

	it('spends a code once', async () => {
		const sent = await authorizeAs(memberCookie, await authorizeQuery());
		const code = new URL(sent.headers.get('location') ?? '').searchParams.get('code') ?? '';
		expect((await exchange({ code })).status).toBe(200);
		const again = await exchange({ code });
		expect(again.status).toBe(401);
		expect(await again.json()).toMatchObject({ error: 'invalid_grant' });
	});
});

/** where a refusal sent the browser, as Better Giving's callback reads it. */
function refusedTo(response: Response): { error: string | null; state: string | null; at: string } {
	expect(response.status).toBe(302);
	const back = new URL(response.headers.get('location') ?? '');
	expect(back.searchParams.get('code')).toBeNull();
	// RFC 9207: a refusal names the issuer it came from.
	expect(back.searchParams.get('iss')).toBe(SITE);
	return {
		at: `${back.origin}${back.pathname}`,
		error: back.searchParams.get('error'),
		state: back.searchParams.get('state')
	};
}

describe('what authorize refuses', () => {
	it('answers a redirect that is not Better Giving’s callback with a 400, and sends nobody there', async () => {
		const response = await authorizeAs(
			memberCookie,
			await authorizeQuery({ redirect_uri: `${PLATFORM}/auth/site/callback/../elsewhere` })
		);
		expect(response.status).toBe(400);
		expect(response.headers.get('location')).toBeNull();
		expect(await response.json()).toMatchObject({ error: 'invalid_request' });
	});

	it('answers another client with a 400', async () => {
		const response = await authorizeAs(
			memberCookie,
			await authorizeQuery({ client_id: 'some-other-client' })
		);
		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ error: 'invalid_client' });
	});

	it.each([
		['prompt=login', { prompt: 'login' }],
		['max_age=0', { max_age: '0' }]
	])('gives a signed-in member a code with %s, which is not passed on', async (_, extra) => {
		const sent = await authorizeAs(
			memberCookie,
			`${await authorizeQuery()}&${new URLSearchParams(extra)}`
		);
		expect(sent.status).toBe(302);
		const back = new URL(sent.headers.get('location') ?? '');
		expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
		expect(back.searchParams.get('code')).toBeTruthy();
	});

	it('refuses a request with no state', async () => {
		const refused = refusedTo(
			await authorizeAs(memberCookie, await authorizeQuery({ state: null }))
		);
		expect(refused).toEqual({ at: REDIRECT, error: 'invalid_request', state: null });
	});

	it.each([
		['no challenge', { code_challenge: null, code_challenge_method: null }],
		['a plain challenge', { code_challenge: VERIFIER, code_challenge_method: 'plain' }],
		['a challenge with no method', { code_challenge_method: null }]
	])('refuses %s', async (_, overrides) => {
		const refused = refusedTo(await authorizeAs(memberCookie, await authorizeQuery(overrides)));
		expect(refused).toEqual({
			at: REDIRECT,
			error: 'invalid_request',
			state: 'state-from-better-giving'
		});
	});

	it.each([
		['the implicit flow', 'token'],
		['an id_token response', 'id_token']
	])('refuses %s with unsupported_response_type', async (_, responseType) => {
		const refused = refusedTo(
			await authorizeAs(memberCookie, await authorizeQuery({ response_type: responseType }))
		);
		expect(refused).toEqual({
			at: REDIRECT,
			error: 'unsupported_response_type',
			state: 'state-from-better-giving'
		});
	});

	it('refuses a scope beyond openid email profile', async () => {
		const refused = refusedTo(
			await authorizeAs(memberCookie, await authorizeQuery({ scope: 'openid offline_access' }))
		);
		expect(refused.error).toBe('invalid_scope');
	});

	it('refuses a scope without openid, which would get no ID token', async () => {
		const refused = refusedTo(
			await authorizeAs(memberCookie, await authorizeQuery({ scope: 'email profile' }))
		);
		expect(refused).toEqual({
			at: REDIRECT,
			error: 'invalid_scope',
			state: 'state-from-better-giving'
		});
	});

	it('refuses the deployer’s staff credential with access_denied', async () => {
		const refused = refusedTo(await authorizeAs(staffCookie, await authorizeQuery()));
		expect(refused).toEqual({
			at: REDIRECT,
			error: 'access_denied',
			state: 'state-from-better-giving'
		});
	});

	it('is a 404 on a self-hosted site', async () => {
		const response = await answer(
			async () =>
				authorize.loader(
					args(await authorizeQuery(), SELF_HOSTED, {
						headers: { cookie: memberCookie }
					}) as never
				) as Promise<Response>
		);
		expect(response.status).toBe(404);
	});

	it('sends a browser with no session to the site’s own login, which resumes this request', async () => {
		const path = await authorizeQuery();
		const response = await authorizeAs(null, path);
		expect(response.status).toBe(302);
		const login = new URL(response.headers.get('location') ?? '', SITE);
		expect(login.pathname).toBe('/login');
		expect(login.searchParams.get('next')).toBe(path);
		expect(safeNext(login.searchParams.get('next'))).toBe(path);
	});

	// a member yet to accept their invitation opens the mailed /join link instead of signing in,
	// and that page reads this cookie to land them back here (./join.db.spec.ts).
	it('leaves this request for /join, and ends it once a session arrives', async () => {
		const path = await authorizeQuery();
		const unsigned = await authorizeAs(null, path);
		const kept = unsigned.headers
			.getSetCookie()
			.find((value) => value.startsWith('__Host-bg_authorize_resume='));
		// the flags are literals: a browser honours these, not the helper that builds them.
		expect(kept?.split('; ').slice(1)).toEqual([
			'Path=/',
			'Max-Age=3600',
			'HttpOnly',
			'SameSite=Lax',
			'Secure'
		]);
		expect(kept).not.toMatch(/domain/i);
		expect(decodeURIComponent(kept?.split(';', 1)[0]?.split('=')[1] ?? '')).toBe(path);
		expect(readAuthorizeResume(new Headers({ cookie: kept?.split(';', 1)[0] ?? '' }), true)).toBe(
			path
		);

		const signedIn = await authorizeAs(`${memberCookie}; ${kept?.split(';', 1)[0]}`, path);
		expect(signedIn.headers.getSetCookie()).toContain(
			'__Host-bg_authorize_resume=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure'
		);
	});

	it('sends no clear for a session that arrives with no resume cookie', async () => {
		const signedIn = await authorizeAs(memberCookie, await authorizeQuery());
		expect(
			signedIn.headers.getSetCookie().filter((v) => v.includes('bg_authorize_resume'))
		).toEqual([]);
	});

	it('clears the resume cookie when it refuses the deployer’s staff credential', async () => {
		const path = await authorizeQuery();
		const refused = await authorizeAs(
			`${staffCookie}; ${authorizeResumeCookie(path, true).split(';', 1)[0]}`,
			path
		);
		expect(refusedTo(refused).error).toBe('access_denied');
		expect(refused.headers.getSetCookie()).toContain(
			'__Host-bg_authorize_resume=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure'
		);
	});
});

describe('what the token endpoint refuses', () => {
	async function freshCode(): Promise<string> {
		const sent = await authorizeAs(memberCookie, await authorizeQuery());
		return new URL(sent.headers.get('location') ?? '').searchParams.get('code') ?? '';
	}

	it('refuses an exchange with no PKCE verifier', async () => {
		const response = await exchange({ code: await freshCode(), code_verifier: '' });
		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ error: 'invalid_request' });
	});

	it('refuses a verifier that does not match the challenge', async () => {
		const response = await exchange({
			code: await freshCode(),
			code_verifier: `${VERIFIER}-not-the-one`
		});
		expect(response.status).toBe(401);
		const refusal = (await response.json()) as object;
		expect(refusal).toMatchObject({ error: 'invalid_request' });
		expect(refusal).not.toHaveProperty('id_token');
	});

	it('refuses another client', async () => {
		const response = await exchange(
			{ code: await freshCode() },
			{ id: 'some-other-client', secret: CLIENT_SECRET }
		);
		expect(response.status).toBe(401);
		expect(await response.json()).toMatchObject({ error: 'invalid_client' });
	});

	it('refuses a wrong secret', async () => {
		const response = await exchange(
			{ code: await freshCode() },
			{ id: CLIENT_ID, secret: 'not-the-secret' }
		);
		expect(response.status).toBe(401);
		expect(await response.json()).toMatchObject({ error: 'invalid_client' });
	});

	it('refuses a redirect other than the one the code was issued for', async () => {
		const response = await exchange({
			code: await freshCode(),
			redirect_uri: `${PLATFORM}/elsewhere`
		});
		expect(response.status).toBe(400);
		const refusal = (await response.json()) as object;
		expect(refusal).toMatchObject({ error: 'invalid_request' });
		expect(refusal).not.toHaveProperty('id_token');
	});

	it('takes a JSON body', async () => {
		const response = await answer(async () =>
			token.action(
				args('/oauth2/token', HOSTED, {
					method: 'POST',
					headers: {
						authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`,
						'content-type': 'application/json'
					},
					body: JSON.stringify({
						grant_type: 'authorization_code',
						code: await freshCode(),
						redirect_uri: REDIRECT,
						code_verifier: VERIFIER
					})
				}) as never
			)
		);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			id_token: expect.stringMatching(/^[\w-]+\.[\w-]+\.[\w-]+$/)
		});
	});

	it('refuses a body that is neither a form nor JSON', async () => {
		const response = await answer(async () =>
			token.action(
				args('/oauth2/token', HOSTED, {
					method: 'POST',
					headers: {
						authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`,
						'content-type': 'text/plain'
					},
					body: new URLSearchParams({
						grant_type: 'authorization_code',
						code: await freshCode(),
						redirect_uri: REDIRECT,
						code_verifier: VERIFIER
					}).toString()
				}) as never
			)
		);
		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ error: 'invalid_request' });
	});

	it('serves no refresh grant', async () => {
		const response = await exchange({ grant_type: 'refresh_token', refresh_token: 'anything' });
		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ error: 'unsupported_grant_type' });
	});

	it('is a 404 on a self-hosted site', async () => {
		const response = await answer(() =>
			token.action(args('/oauth2/token', SELF_HOSTED, { method: 'POST' }) as never)
		);
		expect(response.status).toBe(404);
	});

	it('marks every answer no-store, better-auth’s own refusals among them', async () => {
		const code = await freshCode();
		const answers = [
			await exchange({ code }),
			await exchange({ code }),
			await exchange({ code: await freshCode(), redirect_uri: `${PLATFORM}/elsewhere` }),
			await exchange({ code: await freshCode() }, { id: CLIENT_ID, secret: 'not-the-secret' }),
			await exchange({ grant_type: 'refresh_token' })
		];
		expect(answers.map((response) => response.status)).toEqual([200, 401, 400, 401, 400]);
		for (const response of answers) {
			expect(response.headers.get('cache-control')).toBe('no-store');
		}
	});

	it('names the Basic scheme on an invalid_client answered to HTTP Basic', async () => {
		const refusals = [
			await exchange(
				{ code: await freshCode() },
				{ id: 'some-other-client', secret: CLIENT_SECRET }
			),
			await exchange({ code: await freshCode() }, { id: CLIENT_ID, secret: 'not-the-secret' })
		];
		for (const response of refusals) {
			expect(response.status).toBe(401);
			expect(await response.clone().json()).toMatchObject({ error: 'invalid_client' });
			expect(response.headers.get('www-authenticate')).toBe('Basic realm="oauth2"');
		}
		const spent = await exchange({ code: 'no-such-code' });
		expect(spent.headers.get('www-authenticate')).toBeNull();
	});

	it('takes the client in the body as well as in HTTP Basic', async () => {
		const response = await answer(async () =>
			token.action(
				args('/oauth2/token', HOSTED, {
					method: 'POST',
					headers: { 'content-type': 'application/x-www-form-urlencoded' },
					body: new URLSearchParams({
						grant_type: 'authorization_code',
						code: await freshCode(),
						redirect_uri: REDIRECT,
						code_verifier: VERIFIER,
						client_id: CLIENT_ID,
						client_secret: CLIENT_SECRET
					})
				}) as never
			)
		);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			id_token: expect.stringMatching(/^[\w-]+\.[\w-]+\.[\w-]+$/)
		});
	});

	it('refuses a body client_id that differs from the one in HTTP Basic', async () => {
		const response = await exchange({ code: await freshCode(), client_id: 'some-other-client' });
		expect(response.status).toBe(401);
		expect(await response.json()).toEqual({
			error: 'invalid_client',
			error_description: 'client_id in the body does not match the header'
		});
		expect(response.headers.get('www-authenticate')).toBe('Basic realm="oauth2"');
	});

	it('authenticates a secret holding : and % sent form-encoded in HTTP Basic (RFC 6749 §2.3.1)', async () => {
		const secret = 'sec:ret%41+of/real length-0123456789';
		await provision(CLIENT_ID, secret);
		try {
			const encoded = encodeURIComponent(secret);
			const ok = await exchange({ code: await freshCode() }, { id: CLIENT_ID, secret: encoded });
			expect(ok.status).toBe(200);
			expect(await ok.json()).toMatchObject({ id_token: expect.any(String) });

			// the same secret unencoded is a different one: `%41` would read as `A`.
			const raw = await exchange({ code: await freshCode() }, { id: CLIENT_ID, secret });
			expect(raw.status).toBe(401);
			expect(await raw.json()).toMatchObject({ error: 'invalid_client' });
		} finally {
			await provision(CLIENT_ID, CLIENT_SECRET);
		}
	});
});

describe('a hosted site not yet provisioned with Better Giving’s client', () => {
	afterAll(async () => {
		await provision(CLIENT_ID, CLIENT_SECRET);
	});

	it('serves no provider route', async () => {
		await provision(CLIENT_ID, CLIENT_SECRET);
		const path = await authorizeQuery();
		await client.execute('delete from auth_oauth_client');
		const answers = [
			await answer(
				() =>
					discovery.loader(
						args('/.well-known/openid-configuration', HOSTED) as never
					) as Promise<Response>
			),
			await answer(() => jwks.loader(args('/oauth2/jwks', HOSTED) as never)),
			await authorizeAs(memberCookie, path),
			await exchange({ code: 'any-code' })
		];
		expect(answers.map((response) => response.status)).toEqual([404, 404, 404, 404]);
	});
});

describe('a new provisioning', () => {
	const NEW_ID = 'bg-platform-client-2';
	const NEW_SECRET = 'the-replacement-secret-better-giving-minted-0123456789';

	afterAll(async () => {
		await provision(CLIENT_ID, CLIENT_SECRET);
	});

	it('replaces the client, and the old one stops working', async () => {
		await provision(CLIENT_ID, CLIENT_SECRET);
		const code = new URL(
			(await authorizeAs(memberCookie, await authorizeQuery())).headers.get('location') ?? ''
		).searchParams.get('code');
		await provision(NEW_ID, NEW_SECRET);

		const old = await exchange({ code: code ?? '' });
		expect(old.status).toBe(401);
		expect(await old.json()).toMatchObject({ error: 'invalid_client' });
		expect((await authorizeAs(memberCookie, await authorizeQuery())).status).toBe(400);

		const sent = await authorizeAs(memberCookie, await authorizeQuery({ client_id: NEW_ID }));
		const fresh = new URL(sent.headers.get('location') ?? '').searchParams.get('code') ?? '';
		expect((await exchange({ code: fresh }, { id: NEW_ID, secret: CLIENT_SECRET })).status).toBe(
			401
		);
		const again = new URL(
			(await authorizeAs(memberCookie, await authorizeQuery({ client_id: NEW_ID }))).headers.get(
				'location'
			) ?? ''
		).searchParams.get('code');
		expect((await exchange({ code: again ?? '' }, { id: NEW_ID, secret: NEW_SECRET })).status).toBe(
			200
		);
	});
});

describe('the client secret', () => {
	// no log half: none of these paths writes a log line (a spy on console saw nothing), so an
	// assertion on one could not go red.
	it('is in no answer and no row', async () => {
		await provision(CLIENT_ID, CLIENT_SECRET);
		const bodies: string[] = [];
		const keep = async (response: Response) => {
			bodies.push(await response.clone().text(), JSON.stringify([...response.headers]));
			return response;
		};
		await keep(
			await answer(
				() =>
					discovery.loader(
						args('/.well-known/openid-configuration', HOSTED) as never
					) as Promise<Response>
			)
		);
		const sent = await keep(await authorizeAs(memberCookie, await authorizeQuery()));
		const code = new URL(sent.headers.get('location') ?? '').searchParams.get('code') ?? '';
		await keep(await exchange({ code }));
		await keep(await exchange({ code }));
		await keep(await exchange({ code }, { id: CLIENT_ID, secret: 'not-the-secret' }));

		const rows = await client.execute('select * from auth_oauth_client');
		const stored = JSON.stringify(rows.rows);

		// the row read is live: it holds the client id.
		expect(stored).toContain(CLIENT_ID);
		for (const text of [...bodies, stored]) {
			expect(text).not.toContain(CLIENT_SECRET);
		}
	});
});

describe('a hosted site with no BETTER_AUTH_SECRET', () => {
	// the signing key falls back to the `auth_signing_key` row, which a copy of the database file
	// carries, so the provider is never served on it.
	const UNKEYED = readEnv(
		{ SPONSOR_API_KEY: 'spk_test', SPONSOR_EVENTS_SECRET: 'whsec_test' },
		specRateLimiters()
	);

	it('refuses every provider route with a 503 naming the variable, and mints no key', async () => {
		const before = (await client.execute('select count(*) n from auth_jwks')).rows[0]?.n;
		const answers = [
			await answer(
				() =>
					discovery.loader(
						args('/.well-known/openid-configuration', UNKEYED) as never
					) as Promise<Response>
			),
			await answer(() => jwks.loader(args('/oauth2/jwks', UNKEYED) as never)),
			(await answer(async () =>
				authorize.loader(args(await authorizeQuery(), UNKEYED) as never)
			)) as Response,
			await answer(() => token.action(args('/oauth2/token', UNKEYED, { method: 'POST' }) as never))
		];
		for (const refused of answers) {
			expect(refused.status).toBe(503);
			expect(await refused.text()).toContain('BETTER_AUTH_SECRET');
		}
		expect((await client.execute('select count(*) n from auth_jwks')).rows[0]?.n).toBe(before);
	});

	it('refuses every provider route with 503 on a binding-hosted site missing BETTER_AUTH_SECRET', async () => {
		const unkeyedBinding = carryingSponsorTransport(readEnv({}, specRateLimiters()), {
			fetch: async () => new Response(null, { status: 404 })
		});
		const answers = [
			await answer(
				() =>
					discovery.loader(
						args('/.well-known/openid-configuration', unkeyedBinding) as never
					) as Promise<Response>
			),
			await answer(() => jwks.loader(args('/oauth2/jwks', unkeyedBinding) as never)),
			(await answer(async () =>
				authorize.loader(args(await authorizeQuery(), unkeyedBinding) as never)
			)) as Response,
			await answer(() =>
				token.action(args('/oauth2/token', unkeyedBinding, { method: 'POST' }) as never)
			)
		];
		for (const refused of answers) {
			expect(refused.status).toBe(503);
			expect(await refused.text()).toContain('BETTER_AUTH_SECRET');
		}
	});
});

describe('binding-hosted OpenID provider (no SPONSOR_API_KEY or SPONSOR_EVENTS_SECRET)', () => {
	const BINDING_HOSTED = carryingSponsorTransport(SELF_HOSTED, {
		fetch: async () => new Response(null, { status: 404 })
	});

	it('serves /oauth2/jwks and completes an authorize -> token code exchange without sponsor secrets', async () => {
		const jwksRes = await answer(() => jwks.loader(args('/oauth2/jwks', BINDING_HOSTED) as never));
		expect(jwksRes.status).toBe(200);
		expect(await jwksRes.json()).toMatchObject({ keys: expect.any(Array) });

		const query = await authorizeQuery();
		const authRes = (await answer(() =>
			authorize.loader(args(query, BINDING_HOSTED, { headers: { cookie: memberCookie } }) as never)
		)) as Response;
		expect(authRes.status).toBe(302);
		const code = new URL(authRes.headers.get('location') ?? '').searchParams.get('code') ?? '';
		expect(code).not.toBe('');

		const tokenRes = await exchange({ code }, undefined, { env: BINDING_HOSTED });
		expect(tokenRes.status).toBe(200);
		expect(await tokenRes.json()).toMatchObject({
			token_type: 'Bearer',
			id_token: expect.any(String)
		});
	});

	it('returns 404 when only SPONSOR_API_KEY is set without SPONSOR_EVENTS_SECRET or SponsorTransport', async () => {
		const partial = readEnv(
			{ SPONSOR_API_KEY: 'spk_only', BETTER_AUTH_SECRET: 'ab'.repeat(32) },
			specRateLimiters()
		);
		const res = await answer(
			() =>
				discovery.loader(
					args('/.well-known/openid-configuration', partial) as never
				) as Promise<Response>
		);
		expect(res.status).toBe(404);
	});
});
