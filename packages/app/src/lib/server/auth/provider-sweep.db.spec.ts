import { beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '$lib/server/db/client';
import { all, client, run, stmt } from '$lib/server/db/database.testing';
import { createDeferredWork } from '$lib/server/runtime/deferred';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';
import * as authorize from '../../../routes/oauth2.authorize';
import * as tokenRoute from '../../../routes/oauth2.token';
import { requestContext } from '../../../request-context';
import { signInAsMember } from '../../../staff-session.testing';
import { platformClientStatement } from './platform-client';
import { sweepProviderLeftovers } from './provider-sweep';

// a db spec because what is asserted is which rows a sweep deletes from the real tables.

const NOW = new Date('2026-12-07T12:15:00Z');
const PAST = NOW.getTime() - 60_000;
const LATER = NOW.getTime() + 60_000;

const db = createDb(client);

beforeEach(async () => {
	await run(stmt('delete from auth_oauth_access_token'));
	await run(stmt('delete from auth_verification'));
});

async function token(id: string, expiresAt: number): Promise<void> {
	await run(
		stmt(
			`insert into auth_oauth_access_token (id, token, client_id, expires_at, created_at, scopes)
			 values (?, ?, 'bg-platform-client', ?, 0, '["openid"]')`,
			id,
			`access-${id}`,
			expiresAt
		)
	);
}

async function verification(identifier: string, expiresAt: number): Promise<void> {
	await run(
		stmt(
			`insert into auth_verification (id, identifier, value, expires_at, created_at, updated_at)
			 values (?, ?, '{}', ?, 0, 0)`,
			identifier,
			identifier,
			expiresAt
		)
	);
}

describe('sweepProviderLeftovers', () => {
	it('deletes access tokens past their expiry and keeps the rest', async () => {
		await token('spent', PAST);
		await token('live', LATER);
		await sweepProviderLeftovers(db, NOW);
		expect((await all(stmt('select id from auth_oauth_access_token'))).map((r) => r.id)).toEqual([
			'live'
		]);
	});

	it('deletes authorization codes past their expiry, and leaves reset links to their own deletes', async () => {
		await verification('expired-code', PAST);
		await verification('live-code', LATER);
		await verification('reset-password:expired-link', PAST);
		await sweepProviderLeftovers(db, NOW);
		expect(
			(await all(stmt('select identifier from auth_verification order by identifier'))).map(
				(r) => r.identifier
			)
		).toEqual(['live-code', 'reset-password:expired-link']);
	});
});

describe('sweepProviderLeftovers over rows a real exchange wrote', () => {
	const SITE = 'https://hope-water.better.giving';
	const PLATFORM = 'https://better.giving';
	const CLIENT_ID = 'bg-platform-client';
	const CLIENT_SECRET = 'platform-client-secret-of-real-length-0123456789';
	const REDIRECT = `${PLATFORM}/auth/site/callback`;
	const VERIFIER = 'a-pkce-code-verifier-that-is-at-least-forty-three-characters-long';
	const env = readEnv(
		{
			SPONSOR_API_KEY: 'spk_test',
			SPONSOR_EVENTS_SECRET: 'whsec_test',
			BETTER_AUTH_SECRET: 'ab'.repeat(32)
		},
		specRateLimiters()
	);

	function args(path: string, init?: RequestInit) {
		const request = new Request(`${SITE}${path}`, init);
		return {
			request,
			context: requestContext({ env, deferred: createDeferredWork(), client }),
			params: {},
			url: new URL(request.url)
		} as never;
	}

	let signedIn: Promise<string> | undefined;
	/** provisions Better Giving's client and signs the member in, once per file. */
	function memberCookie(): Promise<string> {
		signedIn ??= (async () => {
			const { statement } = await platformClientStatement(
				db,
				{ platformUrl: PLATFORM, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET },
				new Date()
			);
			await db.batch([statement]);
			return signInAsMember(db, { env, password: 'the-deployers-own-password', origin: SITE });
		})();
		return signedIn;
	}

	async function realAuthorize(): Promise<string> {
		const cookie = await memberCookie();
		const challenge = Buffer.from(
			await crypto.subtle.digest('SHA-256', new TextEncoder().encode(VERIFIER))
		).toString('base64url');
		const query = new URLSearchParams({
			response_type: 'code',
			client_id: CLIENT_ID,
			redirect_uri: REDIRECT,
			scope: 'openid email',
			state: 's',
			code_challenge: challenge,
			code_challenge_method: 'S256'
		});
		const sent = (await authorize.loader(
			args(`/oauth2/authorize?${query}`, {
				headers: { cookie, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
			})
		)) as Response;
		const code = new URL(sent.headers.get('location') ?? '').searchParams.get('code') ?? '';
		expect(code).toBeTruthy();
		return code;
	}

	async function realExchange(): Promise<void> {
		const code = await realAuthorize();
		const basic = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');
		const exchanged = (await tokenRoute.action(
			args('/oauth2/token', {
				method: 'POST',
				headers: {
					authorization: `Basic ${basic}`,
					'content-type': 'application/x-www-form-urlencoded'
				},
				body: new URLSearchParams({
					grant_type: 'authorization_code',
					redirect_uri: REDIRECT,
					code_verifier: VERIFIER,
					code
				})
			})
		)) as Response;
		expect(exchanged.status).toBe(200);
	}

	it('keeps the access token the exchange wrote while live, and deletes it once its expiry has passed', async () => {
		await realExchange();
		const written = await all(
			stmt('select client_id, scopes, expires_at from auth_oauth_access_token')
		);
		expect(written).toHaveLength(1);
		expect(written[0]?.client_id).toBe(CLIENT_ID);
		expect(JSON.parse(String(written[0]?.scopes))).toEqual(['openid', 'email']);
		// a millisecond epoch, which is what the sweep compares against: seconds would read as 1970.
		const expiresAt = Number(written[0]?.expires_at);
		expect(expiresAt).toBeGreaterThan(Date.now());
		expect(expiresAt).toBeLessThan(Date.now() + 24 * 3600 * 1000);

		await sweepProviderLeftovers(db, new Date());
		expect(await all(stmt('select id from auth_oauth_access_token'))).toHaveLength(1);

		await sweepProviderLeftovers(db, new Date(expiresAt + 1000));
		expect(await all(stmt('select id from auth_oauth_access_token'))).toHaveLength(0);
	});

	it('deletes the authorization code an unspent authorize wrote once its expiry has passed', async () => {
		await realAuthorize();
		const written = await all(
			stmt(
				"select identifier, value, expires_at from auth_verification where identifier not like 'reset-password:%'"
			)
		);
		expect(written).toHaveLength(1);
		expect(String(written[0]?.value)).toContain(CLIENT_ID);
		const expiresAt = Number(written[0]?.expires_at);
		expect(expiresAt).toBeGreaterThan(Date.now());
		expect(expiresAt).toBeLessThan(Date.now() + 3600 * 1000);

		await sweepProviderLeftovers(db, new Date());
		expect(await all(stmt('select id from auth_verification'))).toHaveLength(1);

		await sweepProviderLeftovers(db, new Date(expiresAt + 1000));
		expect(await all(stmt('select id from auth_verification'))).toHaveLength(0);
	});
});
