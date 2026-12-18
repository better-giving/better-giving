import { createCipheriv, createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
	clearGoogleStateCookie,
	createDirectGoogleAuthAdapter,
	type GoogleAuthAdapter,
	googleCallbackOrigin,
	googleErrorMessage,
	googleStateCookie,
	loginWithGoogleError,
	mintGoogleNonce,
	noncesMatch,
	readGoogleState,
	resolveGoogleAuthAdapter
} from './google';
import { hashInvitationToken } from './invitations';

describe('hashInvitationToken', () => {
	it('hashes a token as 64 lowercase hex characters of SHA-256', async () => {
		expect(await hashInvitationToken('abc')).toBe(
			'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
		);
	});
});

describe('googleErrorMessage', () => {
	it('returns the closed user-facing refusal message for each known code', () => {
		expect(
			googleErrorMessage(new URL('https://give.example/login?google_error=not_a_member'))
		).toBe(
			'That Google account isn’t on this site’s team. Ask a site admin to invite you, or try another account.'
		);
		expect(googleErrorMessage(new URL('https://give.example/login?google_error=failed'))).toBe(
			'Google sign-in didn’t finish. Try again.'
		);
		expect(
			googleErrorMessage(new URL('https://give.example/login?google_error=invite_mismatch'))
		).toBe(
			'That Google account doesn’t match your invitation. Try again with the invited account, or open your invitation link to set a password.'
		);
	});

	it('returns null when absent, unknown, or naming an Object prototype key', () => {
		expect(googleErrorMessage(new URL('https://give.example/login'))).toBeNull();
		expect(
			googleErrorMessage(new URL('https://give.example/login?google_error=unknown'))
		).toBeNull();
		expect(
			googleErrorMessage(new URL('https://give.example/login?google_error=toString'))
		).toBeNull();
		expect(
			googleErrorMessage(new URL('https://give.example/login?google_error=constructor'))
		).toBeNull();
		expect(
			googleErrorMessage(new URL('https://give.example/login?google_error=__proto__'))
		).toBeNull();
	});
});

describe('loginWithGoogleError', () => {
	it('preserves a safe next destination and attaches google_error', () => {
		expect(loginWithGoogleError('not_a_member', '/admin/members')).toBe(
			'/login?next=%2Fadmin%2Fmembers&google_error=not_a_member'
		);
	});

	it('drops null or unsafe next destinations', () => {
		expect(loginWithGoogleError('failed', null)).toBe('/login?google_error=failed');
		expect(loginWithGoogleError('failed', '//evil.example/phish')).toBe(
			'/login?google_error=failed'
		);
		expect(loginWithGoogleError('failed', '/login?next=/admin')).toBe('/login?google_error=failed');
	});
});

describe('googleCallbackOrigin', () => {
	it('uses the pinned origin when BETTER_AUTH_URL is set, otherwise the request origin', () => {
		const requestUrl = new URL('https://give.example/auth/google/callback');
		expect(googleCallbackOrigin({}, requestUrl)).toBe('https://give.example');
		expect(
			googleCallbackOrigin({ BETTER_AUTH_URL: 'https://donate.example.org/admin/' }, requestUrl)
		).toBe('https://donate.example.org');
	});
});

describe('nonces', () => {
	it('mints distinct URL-safe nonces within the PKCE/state alphabet and compares in constant time', async () => {
		const a = mintGoogleNonce();
		const b = mintGoogleNonce();
		expect(a).toMatch(/^[A-Za-z0-9._~-]{16,128}$/);
		expect(b).toMatch(/^[A-Za-z0-9._~-]{16,128}$/);
		expect(a).not.toBe(b);
		expect(await noncesMatch(a, a)).toBe(true);
		expect(await noncesMatch(a, b)).toBe(false);
		expect(await noncesMatch(a, `${a}x`)).toBe(false);
	});
});

describe('resolveGoogleAuthAdapter', () => {
	it('returns null when credentials are absent, blank, partial, or non-string', () => {
		expect(resolveGoogleAuthAdapter(null)).toBeNull();
		expect(resolveGoogleAuthAdapter(undefined)).toBeNull();
		expect(resolveGoogleAuthAdapter({})).toBeNull();
		expect(
			resolveGoogleAuthAdapter({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: '   ' })
		).toBeNull();
		expect(resolveGoogleAuthAdapter({ GOOGLE_CLIENT_ID: 'id' })).toBeNull();
		expect(resolveGoogleAuthAdapter({ GOOGLE_CLIENT_SECRET: 'secret' })).toBeNull();
		expect(
			resolveGoogleAuthAdapter({ GOOGLE_CLIENT_ID: 123, GOOGLE_CLIENT_SECRET: 'secret' })
		).toBeNull();
		expect(resolveGoogleAuthAdapter({ GOOGLE_AUTH_ADAPTER: { start: () => {} } })).toBeNull();
	});

	it('returns a direct adapter when both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set', async () => {
		const adapter = resolveGoogleAuthAdapter({
			GOOGLE_CLIENT_ID: '  client-id  ',
			GOOGLE_CLIENT_SECRET: '  client-secret  '
		});
		expect(adapter).not.toBeNull();
		const started = await adapter?.start({
			nonce: 'valid_nonce_123456',
			origin: 'https://give.example'
		});
		expect(started?.ok).toBe(true);
		if (started?.ok) {
			expect(new URL(started.url).searchParams.get('client_id')).toBe('client-id');
		}
	});

	it('prefers an injected GOOGLE_AUTH_ADAPTER over client id and secret', () => {
		const injected: GoogleAuthAdapter = {
			start: async () => ({ ok: false, reason: 'unconfigured' }),
			verify: async () => ({ ok: false, reason: 'unconfigured' })
		};
		expect(
			resolveGoogleAuthAdapter({
				GOOGLE_CLIENT_ID: 'client-id',
				GOOGLE_CLIENT_SECRET: 'client-secret',
				GOOGLE_AUTH_ADAPTER: injected
			})
		).toBe(injected);
	});
});

describe('createDirectGoogleAuthAdapter.start', () => {
	const adapter = createDirectGoogleAuthAdapter({
		clientId: 'my-client-id',
		clientSecret: 'my-client-secret'
	});

	it('builds a Google authorize URL with PKCE S256 challenge matching adapterState', async () => {
		const nonce = 'nonce_0123456789abcdef';
		const first = await adapter.start({ nonce, origin: 'https://give.example' });
		const second = await adapter.start({ nonce, origin: 'https://give.example' });

		expect(first.ok).toBe(true);
		expect(second.ok).toBe(true);
		if (!first.ok || !second.ok) return;

		expect(first.adapterState).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(first.adapterState).not.toBe(second.adapterState);

		const authUrl = new URL(first.url);
		expect(`${authUrl.origin}${authUrl.pathname}`).toBe(
			'https://accounts.google.com/o/oauth2/v2/auth'
		);
		expect(authUrl.searchParams.get('client_id')).toBe('my-client-id');
		expect(authUrl.searchParams.get('redirect_uri')).toBe(
			'https://give.example/auth/google/callback'
		);
		expect(authUrl.searchParams.get('response_type')).toBe('code');
		expect(authUrl.searchParams.get('scope')).toBe('openid email profile');
		expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
		expect(authUrl.searchParams.get('state')).toBe(nonce);
		expect(authUrl.searchParams.get('prompt')).toBe('select_account');

		const expectedChallenge = createHash('sha256').update(first.adapterState!).digest('base64url');
		expect(authUrl.searchParams.get('code_challenge')).toBe(expectedChallenge);
	});

	it.each([
		'short',
		'a'.repeat(129),
		'bad space 1234567890',
		'bad/slash/1234567890',
		'bad=pad=1234567890'
	])('rejects invalid nonce %s', async (badNonce) => {
		expect(await adapter.start({ nonce: badNonce, origin: 'https://give.example' })).toEqual({
			ok: false,
			reason: 'invalid_nonce'
		});
	});

	it('returns unconfigured when clientId or clientSecret is blank', async () => {
		const blank = createDirectGoogleAuthAdapter({ clientId: ' ', clientSecret: 'sec' });
		expect(
			await blank.start({ nonce: 'nonce_0123456789abcdef', origin: 'https://give.example' })
		).toEqual({ ok: false, reason: 'unconfigured' });
	});
});

function fakeJwt(payload: Record<string, unknown>, header = { alg: 'RS256', typ: 'JWT' }): string {
	const enc = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
	return `${enc(header)}.${enc(payload)}.fake_sig`;
}

describe('createDirectGoogleAuthAdapter.verify', () => {
	const NOW = new Date('2026-02-01T12:00:00.000Z');
	const NOW_SEC = Math.floor(NOW.getTime() / 1000);
	const ORIGIN = 'https://give.example';
	const CLIENT_ID = 'my-client-id';
	const CLIENT_SECRET = 'my-client-secret';

	it('rejects missing or empty code, state, or adapterState before calling fetch', async () => {
		const fetchImpl = vi.fn<typeof fetch>();
		const adapter = createDirectGoogleAuthAdapter(
			{ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET },
			fetchImpl
		);

		for (const [urlStr, adapterState] of [
			['https://give.example/auth/google/callback?state=nonce_1234567890ab', 'verifier'],
			[
				'https://give.example/auth/google/callback?code=authcode&state=nonce_1234567890ab',
				undefined
			],
			['https://give.example/auth/google/callback?code=authcode&state=nonce_1234567890ab', ''],
			['https://give.example/auth/google/callback?code=authcode', 'verifier'],
			['https://give.example/auth/google/callback?code=&state=nonce_1234567890ab', 'verifier']
		] as const) {
			const result = await adapter.verify({
				url: new URL(urlStr),
				origin: ORIGIN,
				...(adapterState === undefined ? {} : { adapterState }),
				now: NOW
			});
			expect(result).toEqual({ ok: false, reason: 'invalid' });
		}
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it('exchanges code with PKCE verifier and returns verified identity claims', async () => {
		const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
		const idToken = fakeJwt({
			iss: 'https://accounts.google.com',
			aud: CLIENT_ID,
			sub: '112233445566778899',
			email: 'priya@example.org',
			email_verified: true,
			name: 'José García',
			nbf: NOW_SEC - 10,
			exp: NOW_SEC + 300
		});
		const fetchImpl: typeof fetch = async (input, init) => {
			calls.push({ url: typeof input === 'string' ? input : input.toString(), init });
			return new Response(JSON.stringify({ id_token: idToken }), {
				status: 200,
				headers: { 'content-type': 'application/json' }
			});
		};
		const adapter = createDirectGoogleAuthAdapter(
			{ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET },
			fetchImpl
		);

		const result = await adapter.verify({
			url: new URL('https://give.example/auth/google/callback?code=the-code&state=the-state'),
			origin: ORIGIN,
			adapterState: 'the-verifier',
			now: NOW
		});

		expect(result).toEqual({
			ok: true,
			nonce: 'the-state',
			sub: '112233445566778899',
			email: 'priya@example.org',
			name: 'José García',
			emailVerified: true
		});
		expect(calls).toHaveLength(1);
		const call = calls[0]!;
		expect(call.url).toBe('https://oauth2.googleapis.com/token');
		expect(call.init?.method).toBe('POST');
		expect(call.init?.signal).toBeInstanceOf(AbortSignal);
		const body = new URLSearchParams(String(call.init?.body));
		expect(Object.fromEntries(body.entries())).toEqual({
			grant_type: 'authorization_code',
			code: 'the-code',
			code_verifier: 'the-verifier',
			redirect_uri: 'https://give.example/auth/google/callback',
			client_id: CLIENT_ID,
			client_secret: CLIENT_SECRET
		});
	});

	it('accepts accounts.google.com issuer and defaults absent name to empty string', async () => {
		const idToken = fakeJwt({
			iss: 'accounts.google.com',
			aud: CLIENT_ID,
			sub: '112233445566778899',
			email: 'priya@example.org',
			email_verified: true,
			exp: NOW_SEC + 1
		});
		const adapter = createDirectGoogleAuthAdapter(
			{ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET },
			async () => new Response(JSON.stringify({ id_token: idToken }), { status: 200 })
		);

		expect(
			await adapter.verify({
				url: new URL('https://give.example/auth/google/callback?code=c&state=s'),
				origin: ORIGIN,
				adapterState: 'v',
				now: NOW
			})
		).toEqual({
			ok: true,
			nonce: 's',
			sub: '112233445566778899',
			email: 'priya@example.org',
			name: '',
			emailVerified: true
		});
	});

	it('rejects non-OK HTTP responses, cancels body, and logs no secrets', async () => {
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		let canceled = false;
		const body = new ReadableStream({
			start(controller) {
				controller.enqueue(new TextEncoder().encode('error'));
			},
			cancel() {
				canceled = true;
			}
		});
		const adapter = createDirectGoogleAuthAdapter(
			{ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET },
			async () => new Response(body, { status: 400 })
		);

		const result = await adapter.verify({
			url: new URL('https://give.example/auth/google/callback?code=secret-code&state=s'),
			origin: ORIGIN,
			adapterState: 'secret-verifier',
			now: NOW
		});

		expect(result).toEqual({ ok: false, reason: 'failed' });
		expect(canceled).toBe(true);
		const logged = errorSpy.mock.calls.flat().join(' ');
		expect(logged).not.toContain(CLIENT_SECRET);
		expect(logged).not.toContain('secret-code');
		expect(logged).not.toContain('secret-verifier');
	});

	it('rejects network throws and logs without leaking clientSecret, code, or verifier', async () => {
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const adapter = createDirectGoogleAuthAdapter(
			{ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET },
			async () => {
				throw new Error(`network fail with ${CLIENT_SECRET} and secret-code`);
			}
		);

		const result = await adapter.verify({
			url: new URL('https://give.example/auth/google/callback?code=secret-code&state=s'),
			origin: ORIGIN,
			adapterState: 'secret-verifier',
			now: NOW
		});

		expect(result).toEqual({ ok: false, reason: 'failed' });
		const logged = errorSpy.mock.calls.flat().join(' ');
		expect(logged).not.toContain(CLIENT_SECRET);
		expect(logged).not.toContain('secret-code');
		expect(logged).not.toContain('secret-verifier');
	});

	it('rejects responses whose declared content-length exceeds 64 KiB without reading body', async () => {
		let readCalled = false;
		let canceled = false;
		const stream = new ReadableStream(
			{
				pull() {
					readCalled = true;
				},
				cancel() {
					canceled = true;
				}
			},
			{ highWaterMark: 0 }
		);
		const adapter = createDirectGoogleAuthAdapter(
			{ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET },
			async () =>
				({
					ok: true,
					status: 200,
					headers: new Headers({ 'content-length': String(64 * 1024 + 1) }),
					body: stream
				}) as unknown as Response
		);

		const result = await adapter.verify({
			url: new URL('https://give.example/auth/google/callback?code=c&state=s'),
			origin: ORIGIN,
			adapterState: 'v',
			now: NOW
		});

		expect(result).toEqual({ ok: false, reason: 'failed' });
		expect(readCalled).toBe(false);
		expect(canceled).toBe(true);
	});

	it('rejects streamed bodies exceeding 64 KiB without content-length and accepts exact 64 KiB', async () => {
		let chunksPulled = 0;
		let canceled = false;
		const oversizeStream = new ReadableStream<Uint8Array>(
			{
				pull(controller) {
					chunksPulled += 1;
					controller.enqueue(new Uint8Array(32 * 1024).fill(0x20));
				},
				cancel() {
					canceled = true;
				}
			},
			{ highWaterMark: 0 }
		);
		const adapterOversize = createDirectGoogleAuthAdapter(
			{ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET },
			async () => new Response(oversizeStream, { status: 200 })
		);

		expect(
			await adapterOversize.verify({
				url: new URL('https://give.example/auth/google/callback?code=c&state=s'),
				origin: ORIGIN,
				adapterState: 'v',
				now: NOW
			})
		).toEqual({ ok: false, reason: 'failed' });
		expect(canceled).toBe(true);
		expect(chunksPulled).toBe(3);

		const idToken = fakeJwt({
			iss: 'https://accounts.google.com',
			aud: CLIENT_ID,
			sub: '1122',
			email: 'priya@example.org',
			email_verified: true,
			exp: NOW_SEC + 60
		});
		const baseJson = JSON.stringify({ id_token: idToken });
		const padLength = 64 * 1024 - baseJson.length;
		const exactPayload = `${baseJson}${' '.repeat(padLength)}`;
		expect(Buffer.byteLength(exactPayload, 'utf8')).toBe(64 * 1024);

		const adapterExact = createDirectGoogleAuthAdapter(
			{ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET },
			async () => new Response(exactPayload, { status: 200 })
		);
		expect(
			await adapterExact.verify({
				url: new URL('https://give.example/auth/google/callback?code=c&state=s'),
				origin: ORIGIN,
				adapterState: 'v',
				now: NOW
			})
		).toMatchObject({ ok: true, sub: '1122' });
	});

	it.each([
		['invalid JSON', 'not-json'],
		['missing id_token', JSON.stringify({ access_token: 'abc' })]
	])('returns failed on %s token response', async (_label, responseBody) => {
		const adapter = createDirectGoogleAuthAdapter(
			{ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET },
			async () => new Response(responseBody, { status: 200 })
		);
		expect(
			await adapter.verify({
				url: new URL('https://give.example/auth/google/callback?code=c&state=s'),
				origin: ORIGIN,
				adapterState: 'v',
				now: NOW
			})
		).toEqual({ ok: false, reason: 'failed' });
	});

	it.each([
		['two-part JWT', 'aaa.bbb'],
		['four-part JWT', 'aaa.bbb.ccc.ddd'],
		['empty segment', 'aaa..ccc'],
		['invalid base64url payload', 'eyJhbGciOiJSUzI1NiJ9.not*base64.sig'],
		[
			'invalid UTF-8 payload',
			`eyJhbGciOiJSUzI1NiJ9.${Buffer.from([0xff, 0xfe, 0x7b]).toString('base64url')}.sig`
		],
		[
			'array JSON payload',
			`eyJhbGciOiJSUzI1NiJ9.${Buffer.from('[]', 'utf8').toString('base64url')}.sig`
		]
	])('rejects malformed JWT (%s)', async (_label, badToken) => {
		const adapter = createDirectGoogleAuthAdapter(
			{ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET },
			async () => new Response(JSON.stringify({ id_token: badToken }), { status: 200 })
		);
		expect(
			await adapter.verify({
				url: new URL('https://give.example/auth/google/callback?code=c&state=s'),
				origin: ORIGIN,
				adapterState: 'v',
				now: NOW
			})
		).toEqual({ ok: false, reason: 'invalid' });
	});

	it('rejects expired ID tokens with reason expired (including exp === nowSeconds)', async () => {
		for (const exp of [NOW_SEC, NOW_SEC - 1]) {
			const idToken = fakeJwt({
				iss: 'https://accounts.google.com',
				aud: CLIENT_ID,
				sub: '1122',
				email: 'priya@example.org',
				email_verified: true,
				exp
			});
			const adapter = createDirectGoogleAuthAdapter(
				{ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET },
				async () => new Response(JSON.stringify({ id_token: idToken }), { status: 200 })
			);
			expect(
				await adapter.verify({
					url: new URL('https://give.example/auth/google/callback?code=c&state=s'),
					origin: ORIGIN,
					adapterState: 'v',
					now: NOW
				})
			).toEqual({ ok: false, reason: 'expired' });
		}
	});

	it.each([
		[
			'wrong iss',
			{
				iss: 'https://evil.example',
				aud: CLIENT_ID,
				sub: '1122',
				email: 'priya@example.org',
				email_verified: true,
				exp: NOW_SEC + 60
			}
		],
		[
			'wrong aud',
			{
				iss: 'https://accounts.google.com',
				aud: 'other-client',
				sub: '1122',
				email: 'priya@example.org',
				email_verified: true,
				exp: NOW_SEC + 60
			}
		],
		[
			'missing exp',
			{
				iss: 'https://accounts.google.com',
				aud: CLIENT_ID,
				sub: '1122',
				email: 'priya@example.org',
				email_verified: true
			}
		],
		[
			'future nbf',
			{
				iss: 'https://accounts.google.com',
				aud: CLIENT_ID,
				sub: '1122',
				email: 'priya@example.org',
				email_verified: true,
				nbf: NOW_SEC + 1,
				exp: NOW_SEC + 60
			}
		],
		[
			'non-finite nbf',
			{
				iss: 'https://accounts.google.com',
				aud: CLIENT_ID,
				sub: '1122',
				email: 'priya@example.org',
				email_verified: true,
				nbf: '100',
				exp: NOW_SEC + 60
			}
		],
		[
			'email_verified false',
			{
				iss: 'https://accounts.google.com',
				aud: CLIENT_ID,
				sub: '1122',
				email: 'priya@example.org',
				email_verified: false,
				exp: NOW_SEC + 60
			}
		],
		[
			'email_verified string true',
			{
				iss: 'https://accounts.google.com',
				aud: CLIENT_ID,
				sub: '1122',
				email: 'priya@example.org',
				email_verified: 'true',
				exp: NOW_SEC + 60
			}
		],
		[
			'missing sub',
			{
				iss: 'https://accounts.google.com',
				aud: CLIENT_ID,
				email: 'priya@example.org',
				email_verified: true,
				exp: NOW_SEC + 60
			}
		],
		[
			'blank email',
			{
				iss: 'https://accounts.google.com',
				aud: CLIENT_ID,
				sub: '1122',
				email: '   ',
				email_verified: true,
				exp: NOW_SEC + 60
			}
		]
	])('rejects ID token with %s', async (_label, claims) => {
		const idToken = fakeJwt(claims);
		const adapter = createDirectGoogleAuthAdapter(
			{ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET },
			async () => new Response(JSON.stringify({ id_token: idToken }), { status: 200 })
		);
		expect(
			await adapter.verify({
				url: new URL('https://give.example/auth/google/callback?code=c&state=s'),
				origin: ORIGIN,
				adapterState: 'v',
				now: NOW
			})
		).toEqual({ ok: false, reason: 'invalid' });
	});
});

function extractCookiePair(setCookie: string): { name: string; value: string } {
	const first = setCookie.split(';', 1)[0] ?? '';
	const eq = first.indexOf('=');
	return { name: first.slice(0, eq), value: first.slice(eq + 1) };
}

function encryptRawStateCookie(payload: unknown, secret: string): string {
	const key = createHash('sha256').update(`bg-google-state.v1:${secret}`, 'utf8').digest();
	const iv = Buffer.alloc(12, 7);
	const cipher = createCipheriv('aes-256-gcm', key, iv);
	const ciphertext = Buffer.concat([
		cipher.update(JSON.stringify(payload), 'utf8'),
		cipher.final(),
		cipher.getAuthTag()
	]);
	return Buffer.concat([iv, ciphertext]).toString('base64url');
}

describe('AES-256-GCM state cookie', () => {
	const SECRET = 'ab'.repeat(32);
	const NOW = new Date('2026-02-01T12:00:00.000Z');
	const NONCE = 'nonce_0123456789abcdef';

	it('round-trips login state with encrypted adapterState and secure __Host- attributes', async () => {
		const setCookie = await googleStateCookie(
			{
				flow: 'login',
				nonce: NONCE,
				next: '/admin/members',
				adapterState: 'secret-pkce-verifier'
			},
			SECRET,
			true,
			NOW
		);

		expect(setCookie).toMatch(/^__Host-bg_google_state=[A-Za-z0-9_-]+;/);
		expect(setCookie).toContain('Path=/');
		expect(setCookie).toContain('Max-Age=600');
		expect(setCookie).toContain('HttpOnly');
		expect(setCookie).toContain('SameSite=Lax');
		expect(setCookie).toContain('Secure');
		expect(setCookie).not.toContain('secret-pkce-verifier');
		expect(setCookie).not.toContain(NONCE);
		expect(setCookie).not.toContain('/admin/members');

		const { name, value } = extractCookiePair(setCookie);
		const parsed = await readGoogleState(
			new Headers({ cookie: `${name}=${value}` }),
			SECRET,
			true,
			new Date(NOW.getTime() + 599_000)
		);
		expect(parsed).toEqual({
			v: 1,
			flow: 'login',
			nonce: NONCE,
			next: '/admin/members',
			adapterState: 'secret-pkce-verifier',
			exp: NOW.getTime() + 600_000
		});
	});

	it('round-trips join state without Secure on local http and omits adapterState when unset', async () => {
		const joinTokenHash = 'cd'.repeat(32);
		const setCookie = await googleStateCookie(
			{ flow: 'join', nonce: NONCE, joinTokenHash },
			SECRET,
			false,
			NOW
		);

		expect(setCookie).toMatch(/^bg_google_state=[A-Za-z0-9_-]+;/);
		expect(setCookie).not.toContain('__Host-');
		expect(setCookie).not.toContain('Secure');
		expect(setCookie).not.toContain(joinTokenHash);

		const { name, value } = extractCookiePair(setCookie);
		const parsed = await readGoogleState(
			new Headers({ cookie: `${name}=${value}` }),
			SECRET,
			false,
			NOW
		);
		expect(parsed).toEqual({
			v: 1,
			flow: 'join',
			nonce: NONCE,
			joinTokenHash,
			exp: NOW.getTime() + 600_000
		});
		expect('adapterState' in (parsed ?? {})).toBe(false);
	});

	it('uses a fresh random IV per cookie and sanitizes unsafe login next targets', async () => {
		const a = await googleStateCookie(
			{ flow: 'login', nonce: NONCE, next: '//evil.example/phish' },
			SECRET,
			true,
			NOW
		);
		const b = await googleStateCookie(
			{ flow: 'login', nonce: NONCE, next: '//evil.example/phish' },
			SECRET,
			true,
			NOW
		);
		expect(extractCookiePair(a).value).not.toBe(extractCookiePair(b).value);

		const { name, value } = extractCookiePair(a);
		const parsed = await readGoogleState(
			new Headers({ cookie: `${name}=${value}` }),
			SECRET,
			true,
			NOW
		);
		expect(parsed).toEqual({
			v: 1,
			flow: 'login',
			nonce: NONCE,
			next: null,
			exp: NOW.getTime() + 600_000
		});
	});

	it('rejects tampered ciphertext, wrong secret, mismatched secure cookie name, and expired cookies', async () => {
		const setCookie = await googleStateCookie(
			{ flow: 'login', nonce: NONCE, next: null, adapterState: 'pkce' },
			SECRET,
			true,
			NOW
		);
		const { name, value } = extractCookiePair(setCookie);
		const flipped = value.slice(0, -1) + (value.at(-1) === 'A' ? 'B' : 'A');

		expect(
			await readGoogleState(new Headers({ cookie: `${name}=${flipped}` }), SECRET, true, NOW)
		).toBeNull();
		expect(
			await readGoogleState(new Headers({ cookie: `${name}=${value}` }), 'wrong-secret', true, NOW)
		).toBeNull();
		expect(
			await readGoogleState(new Headers({ cookie: `${name}=${value}` }), SECRET, false, NOW)
		).toBeNull();
		expect(
			await readGoogleState(
				new Headers({ cookie: `${name}=${value}` }),
				SECRET,
				true,
				new Date(NOW.getTime() + 600_000)
			)
		).toBeNull();
		expect(await readGoogleState(new Headers(), SECRET, true, NOW)).toBeNull();
	});

	it.each([
		[
			'empty adapterState',
			{ v: 1, flow: 'login', nonce: NONCE, next: null, adapterState: '', exp: NOW.getTime() + 1000 }
		],
		[
			'oversize adapterState',
			{
				v: 1,
				flow: 'login',
				nonce: NONCE,
				next: null,
				adapterState: 'x'.repeat(513),
				exp: NOW.getTime() + 1000
			}
		],
		['short nonce', { v: 1, flow: 'login', nonce: 'short', next: null, exp: NOW.getTime() + 1000 }],
		[
			'unsafe next',
			{ v: 1, flow: 'login', nonce: NONCE, next: '//evil.example', exp: NOW.getTime() + 1000 }
		],
		[
			'invalid joinTokenHash',
			{ v: 1, flow: 'join', nonce: NONCE, joinTokenHash: 'not-hex', exp: NOW.getTime() + 1000 }
		],
		['wrong version', { v: 2, flow: 'login', nonce: NONCE, next: null, exp: NOW.getTime() + 1000 }]
	])('rejects invalid decrypted payload (%s)', async (_label, payload) => {
		const raw = encryptRawStateCookie(payload, SECRET);
		expect(
			await readGoogleState(
				new Headers({ cookie: `__Host-bg_google_state=${raw}` }),
				SECRET,
				true,
				NOW
			)
		).toBeNull();
	});

	it('clears the matching cookie name with Max-Age=0', () => {
		expect(clearGoogleStateCookie(true)).toBe(
			'__Host-bg_google_state=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure'
		);
		expect(clearGoogleStateCookie(false)).toBe(
			'bg_google_state=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax'
		);
	});
});
