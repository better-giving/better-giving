import { and, eq, exists, isNotNull, isNull, ne, notExists } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import type { Db } from '$lib/server/db/client';
import { sqliteResultCode } from '$lib/server/db/rejection';
import {
	authAccount,
	authMemberInvitation,
	authUser,
	type AuthMemberInvitation
} from '$lib/server/db/auth-schema';
import { type AuthEnv, pinnedOrigin, readAuthEnv } from './env';
import type { Auth } from './index';
import { liveInvitations, normaliseEmail } from './invitations';
import { LOGIN_PATH, NEXT_PARAM, safeNext } from './next';
import { STAFF_USER_EMAIL, STAFF_USER_ID } from './staff-plugin';

export type StartGoogleAuthResult =
	| { readonly ok: true; readonly url: string; readonly adapterState?: string }
	| { readonly ok: false; readonly reason: 'unconfigured' | 'invalid_nonce' };

export type VerifyGoogleAuthResult =
	| {
			readonly ok: true;
			readonly nonce: string;
			readonly sub: string;
			readonly email: string;
			readonly name: string;
			readonly emailVerified: true;
	  }
	| { readonly ok: false; readonly reason: 'unconfigured' | 'invalid' | 'expired' | 'failed' };

export interface GoogleAuthAdapter {
	start(input: { readonly nonce: string; readonly origin: string }): Promise<StartGoogleAuthResult>;
	verify(input: {
		readonly url: URL;
		readonly origin: string;
		readonly adapterState?: string;
		readonly now: Date;
	}): Promise<VerifyGoogleAuthResult>;
}

/** where Google sends the browser back after OAuth authorization. */
export const GOOGLE_CALLBACK_PATH = '/auth/google/callback';

/** closed query parameter naming a Google sign-in refusal on `/login`. */
export const GOOGLE_ERROR_PARAM = 'google_error';

/** closed set of user-facing Google sign-in refusal sentences. */
export const GOOGLE_ERROR_MESSAGES = {
	not_a_member:
		'That Google account isn’t on this site’s team. Ask a site admin to invite you, or try another account.',
	failed: 'Google sign-in didn’t finish. Try again.',
	invite_mismatch:
		'That Google account doesn’t match your invitation. Try again with the invited account, or open your invitation link to set a password.'
} as const;

export type GoogleErrorCode = keyof typeof GOOGLE_ERROR_MESSAGES;

/** how long a pending Google sign-in browser state cookie lasts: 10 minutes. */
export const GOOGLE_STATE_TTL_SECONDS = 600;
const GOOGLE_STATE_TTL_MS = GOOGLE_STATE_TTL_SECONDS * 1000;

const NONCE_BYTES = 32;
const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const VALID_NONCE_PATTERN = /^[A-Za-z0-9._~-]{16,128}$/;
const MAX_TOKEN_RESPONSE_BYTES = 64 * 1024;
const TOKEN_TIMEOUT_MS = 10_000;
const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const STATE_KEY_PREFIX = 'bg-google-state.v1:';
const STATE_IV_BYTES = 12;
const STATE_TAG_BYTES = 16;
const MAX_STATE_COOKIE_BASE64URL_LENGTH = 4096;
const MAX_ADAPTER_STATE_LENGTH = 512;
const GOOGLE_PROVIDER_ID = 'google';
const MAX_NAME_LENGTH = 200;

export type GoogleStatePayload =
	| {
			readonly v: 1;
			readonly flow: 'login';
			readonly nonce: string;
			readonly next: string | null;
			readonly adapterState?: string;
			readonly exp: number;
	  }
	| {
			readonly v: 1;
			readonly flow: 'join';
			readonly nonce: string;
			readonly joinTokenHash: string;
			readonly adapterState?: string;
			readonly exp: number;
	  };

/** resolves the Google auth adapter from an injected `GOOGLE_AUTH_ADAPTER` or `GOOGLE_CLIENT_*` env vars. */
export function resolveGoogleAuthAdapter(
	source: unknown,
	fetchImpl: typeof fetch = fetch
): GoogleAuthAdapter | null {
	if (typeof source === 'object' && source !== null) {
		const candidate = Reflect.get(source, 'GOOGLE_AUTH_ADAPTER');
		if (
			typeof candidate === 'object' &&
			candidate !== null &&
			typeof Reflect.get(candidate, 'start') === 'function' &&
			typeof Reflect.get(candidate, 'verify') === 'function'
		) {
			return candidate as GoogleAuthAdapter;
		}
	}

	const env = readAuthEnv(source);
	const clientId = env.GOOGLE_CLIENT_ID?.trim() ?? '';
	const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim() ?? '';
	if (!clientId || !clientSecret) return null;

	return createDirectGoogleAuthAdapter({ clientId, clientSecret }, fetchImpl);
}

/** builds the direct Google OAuth 2.0 + PKCE S256 adapter against Google's endpoints. */
export function createDirectGoogleAuthAdapter(
	config: { readonly clientId: string; readonly clientSecret: string },
	fetchImpl: typeof fetch = fetch
): GoogleAuthAdapter {
	const clientId = config.clientId.trim();
	const clientSecret = config.clientSecret.trim();

	return {
		async start({ nonce, origin }) {
			if (!clientId || !clientSecret) return { ok: false, reason: 'unconfigured' };
			if (!VALID_NONCE_PATTERN.test(nonce)) return { ok: false, reason: 'invalid_nonce' };

			const codeVerifier = toBase64Url(crypto.getRandomValues(new Uint8Array(NONCE_BYTES)));
			const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
			const codeChallenge = toBase64Url(new Uint8Array(digest));

			const url = new URL(GOOGLE_AUTHORIZE_URL);
			url.searchParams.set('client_id', clientId);
			url.searchParams.set('redirect_uri', `${origin}${GOOGLE_CALLBACK_PATH}`);
			url.searchParams.set('response_type', 'code');
			url.searchParams.set('scope', 'openid email profile');
			url.searchParams.set('code_challenge', codeChallenge);
			url.searchParams.set('code_challenge_method', 'S256');
			url.searchParams.set('state', nonce);
			url.searchParams.set('prompt', 'select_account');

			return { ok: true, url: url.toString(), adapterState: codeVerifier };
		},
		async verify({ url, origin, adapterState, now }) {
			if (!clientId || !clientSecret) return { ok: false, reason: 'unconfigured' };

			const code = url.searchParams.get('code');
			const returnedState = url.searchParams.get('state');
			if (
				typeof code !== 'string' ||
				code.trim().length === 0 ||
				typeof returnedState !== 'string' ||
				returnedState.trim().length === 0 ||
				typeof adapterState !== 'string' ||
				adapterState.trim().length === 0
			) {
				return { ok: false, reason: 'invalid' };
			}

			let response: Response;
			try {
				response = await fetchImpl(GOOGLE_TOKEN_URL, {
					method: 'POST',
					headers: {
						'content-type': 'application/x-www-form-urlencoded',
						accept: 'application/json'
					},
					body: new URLSearchParams({
						grant_type: 'authorization_code',
						code,
						code_verifier: adapterState,
						redirect_uri: `${origin}${GOOGLE_CALLBACK_PATH}`,
						client_id: clientId,
						client_secret: clientSecret
					}).toString(),
					signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS)
				});
			} catch (error) {
				console.error(
					'google token exchange request failed:',
					error instanceof Error ? error.name : 'unknown error'
				);
				return { ok: false, reason: 'failed' };
			}

			if (!response.ok) {
				await response.body?.cancel().catch(() => {});
				console.error('google token exchange failed with status:', response.status);
				return { ok: false, reason: 'failed' };
			}

			const tokenPayload = await readCappedJson(response, MAX_TOKEN_RESPONSE_BYTES);
			if (!isPlainObject(tokenPayload) || typeof tokenPayload.id_token !== 'string') {
				return { ok: false, reason: 'failed' };
			}

			return verifyIdTokenPayload(tokenPayload.id_token, clientId, returnedState, now);
		}
	};
}

/**
 * validates the ID token returned directly by Google's TLS token endpoint.
 *
 * OIDC Core 1.0 §3.1.3.7 Rule 6: an ID token received directly from the authorization server's
 * TLS token endpoint does not require an asymmetric JWKS signature verification round trip.
 */
function verifyIdTokenPayload(
	idToken: string,
	clientId: string,
	state: string,
	now: Date
): VerifyGoogleAuthResult {
	const parts = idToken.split('.');
	if (parts.length !== 3 || parts.some((part) => part.length === 0)) {
		return { ok: false, reason: 'invalid' };
	}

	const [headerPart, payloadPart, signaturePart] = parts;
	if (!headerPart || !payloadPart || !signaturePart) {
		return { ok: false, reason: 'invalid' };
	}
	if (
		fromBase64Url(headerPart, MAX_TOKEN_RESPONSE_BYTES) === null ||
		fromBase64Url(signaturePart, MAX_TOKEN_RESPONSE_BYTES) === null
	) {
		return { ok: false, reason: 'invalid' };
	}

	const payloadBytes = fromBase64Url(payloadPart, MAX_TOKEN_RESPONSE_BYTES);
	if (payloadBytes === null) return { ok: false, reason: 'invalid' };

	let payload: unknown;
	try {
		const decoded = new TextDecoder('utf-8', { fatal: true }).decode(payloadBytes);
		payload = JSON.parse(decoded);
	} catch {
		return { ok: false, reason: 'invalid' };
	}
	if (!isPlainObject(payload)) return { ok: false, reason: 'invalid' };

	if (typeof payload.iss !== 'string' || !GOOGLE_ISSUERS.has(payload.iss)) {
		return { ok: false, reason: 'invalid' };
	}
	if (payload.aud !== clientId) return { ok: false, reason: 'invalid' };

	const nowSeconds = Math.floor(now.getTime() / 1000);
	if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
		return { ok: false, reason: 'invalid' };
	}
	if (payload.exp <= nowSeconds) return { ok: false, reason: 'expired' };

	if (
		payload.nbf !== undefined &&
		(typeof payload.nbf !== 'number' || !Number.isFinite(payload.nbf) || payload.nbf > nowSeconds)
	) {
		return { ok: false, reason: 'invalid' };
	}

	if (payload.email_verified !== true) return { ok: false, reason: 'invalid' };
	if (typeof payload.sub !== 'string' || payload.sub.trim().length === 0) {
		return { ok: false, reason: 'invalid' };
	}
	if (typeof payload.email !== 'string' || payload.email.trim().length === 0) {
		return { ok: false, reason: 'invalid' };
	}

	const name = typeof payload.name === 'string' ? payload.name : '';
	return {
		ok: true,
		nonce: state,
		sub: payload.sub,
		email: payload.email,
		name,
		emailVerified: true
	};
}

async function readCappedJson(response: Response, maxBytes: number): Promise<unknown> {
	const rawLength = response.headers.get('content-length');
	if (rawLength !== null) {
		const declared = Number(rawLength);
		if (!Number.isFinite(declared) || declared < 0 || declared > maxBytes) {
			await response.body?.cancel().catch(() => {});
			return null;
		}
	}

	if (!response.body) return null;
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;

	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			totalBytes += value.byteLength;
			if (totalBytes > maxBytes) {
				await reader.cancel().catch(() => {});
				return null;
			}
			chunks.push(value);
		}
	} catch {
		return null;
	}

	const bytes = new Uint8Array(totalBytes);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}

	try {
		const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
		return JSON.parse(text);
	} catch {
		return null;
	}
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fromBase64Url(input: string, maxLength: number): Uint8Array | null {
	if (input.length === 0 || input.length > maxLength || !/^[A-Za-z0-9_-]+$/.test(input)) {
		return null;
	}
	const rem = input.length % 4;
	if (rem === 1) return null;
	const padded = rem === 0 ? input : input + '='.repeat(4 - rem);
	try {
		const binary = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
		const out = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
		return out;
	} catch {
		return null;
	}
}

/** the user-facing Google refusal named on `url`, or `null` when absent or unrecognised. */
export function googleErrorMessage(url: URL): string | null {
	const raw = url.searchParams.get(GOOGLE_ERROR_PARAM);
	if (raw === null || !Object.hasOwn(GOOGLE_ERROR_MESSAGES, raw)) return null;
	return GOOGLE_ERROR_MESSAGES[raw as GoogleErrorCode];
}

/** `/login` carrying a closed refusal code and preserving any safe `next` destination. */
export function loginWithGoogleError(code: GoogleErrorCode, next: string | null): string {
	const params = new URLSearchParams();
	const safe = safeNext(next);
	if (safe !== null) params.set(NEXT_PARAM, safe);
	params.set(GOOGLE_ERROR_PARAM, code);
	return `${LOGIN_PATH}?${params.toString()}`;
}

/** canonical callback origin: `BETTER_AUTH_URL` when pinned, else the incoming request origin. */
export function googleCallbackOrigin(env: AuthEnv, requestUrl: URL): string {
	return pinnedOrigin(env) ?? requestUrl.origin;
}

/** 32 random bytes as base64url (43 URL-safe chars, within the 16-128 char state/nonce check). */
export function mintGoogleNonce(): string {
	return toBase64Url(crypto.getRandomValues(new Uint8Array(NONCE_BYTES)));
}

/** constant-time equality over two nonces so timing reveals nothing about the cookie value. */
export async function noncesMatch(a: string, b: string): Promise<boolean> {
	const encoder = new TextEncoder();
	const [da, db] = await Promise.all([
		crypto.subtle.digest('SHA-256', encoder.encode(a)),
		crypto.subtle.digest('SHA-256', encoder.encode(b))
	]);
	const ba = new Uint8Array(da);
	const bb = new Uint8Array(db);
	let diff = 0;
	for (let i = 0; i < ba.length; i++) diff |= (ba[i] ?? 0) ^ (bb[i] ?? 0);
	return diff === 0;
}

function stateCookieName(secure: boolean): string {
	return secure ? '__Host-bg_google_state' : 'bg_google_state';
}

function stateCookieAttributes(secure: boolean, maxAge: number): string {
	return `Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

/** the `Set-Cookie` header that clears the browser's Google sign-in state. */
export function clearGoogleStateCookie(secure: boolean): string {
	return `${stateCookieName(secure)}=; ${stateCookieAttributes(secure, 0)}`;
}

/** builds an AES-256-GCM encrypted `Set-Cookie` header holding the pending Google sign-in state. */
export async function googleStateCookie(
	input:
		| {
				readonly flow: 'login';
				readonly nonce: string;
				readonly next: string | null;
				readonly adapterState?: string | undefined;
		  }
		| {
				readonly flow: 'join';
				readonly nonce: string;
				readonly joinTokenHash: string;
				readonly adapterState?: string | undefined;
		  },
	secret: string,
	secure: boolean,
	now: Date = new Date()
): Promise<string> {
	if (!secret.trim()) {
		throw new Error('googleStateCookie requires a non-empty signing secret.');
	}
	if (
		input.adapterState !== undefined &&
		(input.adapterState.length === 0 || input.adapterState.length > MAX_ADAPTER_STATE_LENGTH)
	) {
		throw new Error('googleStateCookie adapterState must be 1-512 characters.');
	}

	const exp = now.getTime() + GOOGLE_STATE_TTL_MS;
	const adapterField = input.adapterState === undefined ? {} : { adapterState: input.adapterState };
	const payload: GoogleStatePayload =
		input.flow === 'login'
			? {
					v: 1,
					flow: 'login',
					nonce: input.nonce,
					next: safeNext(input.next),
					...adapterField,
					exp
				}
			: {
					v: 1,
					flow: 'join',
					nonce: input.nonce,
					joinTokenHash: input.joinTokenHash,
					...adapterField,
					exp
				};

	const iv = crypto.getRandomValues(new Uint8Array(STATE_IV_BYTES));
	const key = await deriveStateKey(secret, 'encrypt');
	const plaintext = new TextEncoder().encode(JSON.stringify(payload));
	const ciphertext = new Uint8Array(
		await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext)
	);
	const combined = new Uint8Array(iv.byteLength + ciphertext.byteLength);
	combined.set(iv, 0);
	combined.set(ciphertext, iv.byteLength);

	return `${stateCookieName(secure)}=${toBase64Url(combined)}; ${stateCookieAttributes(secure, GOOGLE_STATE_TTL_SECONDS)}`;
}

/** reads and decrypts the Google sign-in state cookie, or returns `null` when missing/invalid/expired. */
export async function readGoogleState(
	headers: Headers,
	secret: string,
	secure: boolean,
	now: Date = new Date()
): Promise<GoogleStatePayload | null> {
	if (!secret.trim()) return null;
	const raw = readCookieValue(headers, stateCookieName(secure));
	if (raw === null) return null;

	const combined = fromBase64Url(raw, MAX_STATE_COOKIE_BASE64URL_LENGTH);
	if (combined === null || combined.byteLength <= STATE_IV_BYTES + STATE_TAG_BYTES) return null;

	const iv = new Uint8Array(combined.subarray(0, STATE_IV_BYTES));
	const ciphertext = new Uint8Array(combined.subarray(STATE_IV_BYTES));

	let decrypted: ArrayBuffer;
	try {
		const key = await deriveStateKey(secret, 'decrypt');
		decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
	} catch {
		return null;
	}

	let parsed: unknown;
	try {
		const json = new TextDecoder('utf-8', { fatal: true }).decode(decrypted);
		parsed = JSON.parse(json);
	} catch {
		return null;
	}

	const payload = parseGoogleStatePayload(parsed);
	if (payload === null || payload.exp <= now.getTime()) return null;
	return payload;
}

async function deriveStateKey(secret: string, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
	const digest = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(`${STATE_KEY_PREFIX}${secret}`)
	);
	return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, [usage]);
}

function readCookieValue(headers: Headers, name: string): string | null {
	for (const pair of headers.get('cookie')?.split(';') ?? []) {
		const at = pair.indexOf('=');
		if (at === -1 || pair.slice(0, at).trim() !== name) continue;
		return pair.slice(at + 1).trim();
	}
	return null;
}

function parseGoogleStatePayload(value: unknown): GoogleStatePayload | null {
	if (!isPlainObject(value)) return null;
	if (value.v !== 1) return null;
	if (typeof value.nonce !== 'string' || !VALID_NONCE_PATTERN.test(value.nonce)) return null;
	if (typeof value.exp !== 'number' || !Number.isFinite(value.exp)) return null;

	let adapterField: { readonly adapterState?: string } = {};
	if (value.adapterState !== undefined) {
		if (
			typeof value.adapterState !== 'string' ||
			value.adapterState.length === 0 ||
			value.adapterState.length > MAX_ADAPTER_STATE_LENGTH
		) {
			return null;
		}
		adapterField = { adapterState: value.adapterState };
	}

	if (value.flow === 'login') {
		if (
			value.next !== null &&
			(typeof value.next !== 'string' || safeNext(value.next) !== value.next)
		) {
			return null;
		}
		return {
			v: 1,
			flow: 'login',
			nonce: value.nonce,
			next: value.next,
			...adapterField,
			exp: value.exp
		};
	}

	if (value.flow === 'join') {
		if (typeof value.joinTokenHash !== 'string' || !/^[0-9a-f]{64}$/.test(value.joinTokenHash)) {
			return null;
		}
		return {
			v: 1,
			flow: 'join',
			nonce: value.nonce,
			joinTokenHash: value.joinTokenHash,
			...adapterField,
			exp: value.exp
		};
	}

	return null;
}

export type CompleteGoogleSignInResult =
	| {
			readonly ok: true;
			readonly cookies: readonly string[];
			readonly user: { readonly id: string; readonly email: string; readonly name: string };
	  }
	| { readonly ok: false; readonly reason: GoogleErrorCode };

/**
 * finishes a verified Google sign-in against this deployment's invite-only team:
 * - refuses `STAFF_USER_EMAIL` / `STAFF_USER_ID`
 * - signs in an existing member (linking their Google `sub` once, refusing a conflicting `sub`)
 * - or auto-redeems a live invitation for that verified email (enforcing `joinTokenHash` when
 *   started from `/join`)
 * - refuses uninvited strangers (`not_a_member`).
 */
export async function completeGoogleSignIn(
	db: Db,
	auth: Auth,
	input: {
		readonly sub: string;
		readonly email: string;
		readonly name: string;
		readonly joinTokenHash: string | null;
		readonly headers: Headers;
		readonly now: Date;
	}
): Promise<CompleteGoogleSignInResult> {
	const email = normaliseEmail(input.email);
	if (!email || email === normaliseEmail(STAFF_USER_EMAIL)) {
		return { ok: false, reason: 'not_a_member' };
	}
	if (!input.sub.trim()) return { ok: false, reason: 'failed' };

	// look up any existing link for this Google subject so it cannot be rebound to staff or
	// another user.
	const linkedBySub = await db
		.select({ userId: authAccount.userId })
		.from(authAccount)
		.where(
			and(eq(authAccount.providerId, GOOGLE_PROVIDER_ID), eq(authAccount.accountId, input.sub))
		)
		.limit(1);
	const linkedUserId = linkedBySub[0]?.userId ?? null;
	if (linkedUserId === STAFF_USER_ID) return { ok: false, reason: 'not_a_member' };

	let joinInvitation: AuthMemberInvitation | null = null;
	if (input.joinTokenHash !== null) {
		const rows = await db
			.select()
			.from(authMemberInvitation)
			.where(eq(authMemberInvitation.tokenHash, input.joinTokenHash))
			.limit(1);
		const candidate = rows[0];
		const live =
			candidate !== undefined &&
			candidate.acceptedAt === null &&
			candidate.revokedAt === null &&
			candidate.expiresAt.getTime() > input.now.getTime();
		if (live) {
			if (candidate.email !== email) return { ok: false, reason: 'invite_mismatch' };
			joinInvitation = candidate;
		}
	}

	const existingUsers = await db
		.select({
			id: authUser.id,
			email: authUser.email,
			name: authUser.name,
			emailVerified: authUser.emailVerified
		})
		.from(authUser)
		.where(and(eq(authUser.email, email), ne(authUser.id, STAFF_USER_ID)))
		.limit(1);
	const existing = existingUsers[0];

	if (existing !== undefined) {
		if (linkedUserId !== null && linkedUserId !== existing.id) {
			return { ok: false, reason: 'not_a_member' };
		}
		const existingGoogle = await db
			.select({ accountId: authAccount.accountId })
			.from(authAccount)
			.where(
				and(eq(authAccount.userId, existing.id), eq(authAccount.providerId, GOOGLE_PROVIDER_ID))
			)
			.limit(1);
		if (existingGoogle[0] !== undefined && existingGoogle[0].accountId !== input.sub) {
			return { ok: false, reason: 'not_a_member' };
		}

		try {
			if (existingGoogle[0] === undefined) {
				const newAccountId = uuidv7();
				const insertLink = db.insert(authAccount).values({
					id: newAccountId,
					accountId: input.sub,
					providerId: GOOGLE_PROVIDER_ID,
					userId: existing.id,
					createdAt: input.now,
					updatedAt: input.now
				});
				const deleteTakenBack = db
					.delete(authAccount)
					.where(
						and(
							eq(authAccount.id, newAccountId),
							exists(
								db
									.select({ id: authAccount.id })
									.from(authAccount)
									.where(
										and(
											eq(authAccount.userId, existing.id),
											eq(authAccount.providerId, GOOGLE_PROVIDER_ID),
											ne(authAccount.id, newAccountId)
										)
									)
							)
						)
					)
					.returning({ id: authAccount.id });
				const markVerified = !existing.emailVerified
					? db
							.update(authUser)
							.set({ emailVerified: true, updatedAt: input.now })
							.where(eq(authUser.id, existing.id))
					: null;

				const [, takenBack] =
					markVerified !== null
						? await db.batch([insertLink, deleteTakenBack, markVerified])
						: await db.batch([insertLink, deleteTakenBack]);

				if (takenBack.length > 0) {
					const [winning] = await db
						.select({ accountId: authAccount.accountId })
						.from(authAccount)
						.where(
							and(
								eq(authAccount.userId, existing.id),
								eq(authAccount.providerId, GOOGLE_PROVIDER_ID)
							)
						)
						.limit(1);
					if (winning === undefined) return { ok: false, reason: 'failed' };
					if (winning.accountId !== input.sub) return { ok: false, reason: 'not_a_member' };
				}
			} else if (!existing.emailVerified) {
				await db
					.update(authUser)
					.set({ emailVerified: true, updatedAt: input.now })
					.where(eq(authUser.id, existing.id));
			}
		} catch (error) {
			console.error(
				'google account link failed:',
				sqliteResultCode(error) ?? (error instanceof Error ? error.name : 'unknown error')
			);
			return { ok: false, reason: 'failed' };
		}

		return mintGoogleSession(
			auth,
			{ id: existing.id, email: existing.email, name: existing.name },
			input.headers
		);
	}

	// no existing account: a `/join` attempt whose invitation is no longer live fails cleanly.
	if (input.joinTokenHash !== null && joinInvitation === null) {
		return { ok: false, reason: 'failed' };
	}

	// cannot bind a Google subject that already belongs to another account.
	if (linkedUserId !== null) return { ok: false, reason: 'not_a_member' };

	const invitation =
		joinInvitation ??
		(
			await db
				.select()
				.from(authMemberInvitation)
				.where(and(eq(authMemberInvitation.email, email), liveInvitations(input.now)))
				.limit(1)
		)[0];
	if (invitation === undefined) return { ok: false, reason: 'not_a_member' };

	const userId = uuidv7();
	const displayName = input.name.trim().slice(0, MAX_NAME_LENGTH) || email.split('@')[0] || email;
	const open = and(
		eq(authMemberInvitation.id, invitation.id),
		isNull(authMemberInvitation.acceptedAt),
		isNull(authMemberInvitation.revokedAt)
	);
	const userExists = exists(
		db.select({ id: authUser.id }).from(authUser).where(eq(authUser.id, userId))
	);

	let takenBack: { id: string }[];
	try {
		const results = await db.batch([
			db.insert(authUser).values({
				id: userId,
				name: displayName,
				email,
				emailVerified: true,
				createdAt: input.now,
				updatedAt: input.now
			}),
			db.insert(authAccount).values({
				id: uuidv7(),
				accountId: input.sub,
				providerId: GOOGLE_PROVIDER_ID,
				userId,
				createdAt: input.now,
				updatedAt: input.now
			}),
			// if a concurrent revoke or redeem closed the invitation, remove the user (cascading
			// the Google account row) inside the same batch.
			db
				.delete(authUser)
				.where(
					and(
						eq(authUser.id, userId),
						notExists(
							db.select({ id: authMemberInvitation.id }).from(authMemberInvitation).where(open)
						)
					)
				)
				.returning({ id: authUser.id }),
			db.update(authMemberInvitation).set({ acceptedAt: input.now }).where(and(open, userExists))
		]);
		takenBack = results[2];
	} catch (error) {
		console.error(
			'google invitation redeem failed:',
			sqliteResultCode(error) ?? (error instanceof Error ? error.name : 'unknown error')
		);
		return { ok: false, reason: 'failed' };
	}

	if (takenBack.length > 0) {
		console.warn('google invitation could not be redeemed: revoked or used concurrently');
		return { ok: false, reason: 'failed' };
	}

	return mintGoogleSession(auth, { id: userId, email, name: displayName }, input.headers);
}

/** whether `userId` holds a password credential row in `auth_account`. */
export async function hasPasswordCredential(db: Db, userId: string): Promise<boolean> {
	const rows = await db
		.select({ id: authAccount.id })
		.from(authAccount)
		.where(
			and(
				eq(authAccount.userId, userId),
				eq(authAccount.providerId, 'credential'),
				isNotNull(authAccount.password)
			)
		)
		.limit(1);
	return rows.length > 0;
}

async function mintGoogleSession(
	auth: Auth,
	user: { readonly id: string; readonly email: string; readonly name: string },
	headers: Headers
): Promise<CompleteGoogleSignInResult> {
	try {
		const { headers: outHeaders } = await auth.api.signInGoogleMember({
			body: { userId: user.id },
			headers,
			returnHeaders: true
		});
		return { ok: true, cookies: outHeaders.getSetCookie(), user };
	} catch (error) {
		console.error(
			'google member session mint failed:',
			sqliteResultCode(error) ?? (error instanceof Error ? error.name : 'unknown error')
		);
		return { ok: false, reason: 'failed' };
	}
}

function toBase64Url(bytes: Uint8Array): string {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
