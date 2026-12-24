// the guarded way into Intuit's consent screen, and the single-use check on the way back.
//
// **an unguarded start address is a stranger's company connected to this deployment.** whoever
// opens `/quickbooks/connect` is sent to Intuit and comes back with a company connected — so left
// open, an outsider connects *their* books and every gift this organisation takes is posted into
// them. the deployer's QuickBooks screen is already behind a credential, so it is what mints the
// address; this module is where that address is minted and read, so the two halves cannot come to
// disagree about what is signed.
//
// **two different values, doing two different jobs.**
//
//   - the **start address** is the guard on who may begin, and it is the only guard there is. it
//     carries an expiry and a signature over it, and nothing else: there is no caller's identity to
//     carry, because what the signature stands in for is the credential on the press that minted
//     it. signing in at Intuit afterwards checks nothing on this deployment's behalf —
//     whoever opened the address is the one signing in, and the company they pick is theirs.
//   - the **OAuth `state`** is the check that the browser coming back is the one that went. it is
//     minted per start, set in a cookie, and compared against what Intuit hands back
//     (`authorizeUrl` in ./provider.ts states that it is the caller's to mint and to check). it is
//     signed with an expiry as well: `/quickbooks/callback` has no session check, so a cookie and a
//     query the caller wrote themselves would match each other, and only a signature this
//     deployment made tells its own round trip from one a stranger typed.
//
// **a shared return address is a setting, never a guess.** where one Intuit app serves many
// deployments, Intuit sends every browser back to one address it holds, and that address forwards
// each browser home by the label at the front of `state` (`QUICKBOOKS_REDIRECT_URI` and
// `QUICKBOOKS_SITE_LABEL`, read together by {@link readConnectReturn}). the forwarder handles no
// token and checks nothing this deployment relies on: the cookie, the signature and the label are
// all checked here, by the deployment the browser lands on. the cookie is this host's alone, so the
// host the forwarder sends a browser to has to be the one the QuickBooks page started it on: a
// deployment pinned to any other address gets every trip back refused.
//
// **single use belongs to the cookie rather than to the link.** nothing is spendable-once without
// storage, and the only store here is the database — a table for a value with a ten-minute life
// is a migration for a row nobody reads. so a replayed start address only ever mints a fresh
// `state`, and the cookie is what makes the round trip itself unrepeatable: the callback clears it.
//
// **the key is the one ../auth/signing-key.ts resolves, under a purpose label of its own.** the
// message signed below opens with {@link PURPOSE}, which no session token can contain — so a
// signature minted here can never be read as a cookie's and a cookie's can never be read as one of
// these. what reading that key out of the database would let somebody do is this flow, and that
// module's header states it.

import { type AuthEnv, pinnedOrigin } from '../auth/env';
import { readConfigEnv } from '../config/env';
import type { QuickbooksKeyName } from './factory';
import { secretEquals } from '../secret-compare';

/** where a browser begins, and where Intuit sends it back. both are addresses on this deployment. */
export const QUICKBOOKS_CONNECT_PATH = '/quickbooks/connect';
export const QUICKBOOKS_CALLBACK_PATH = '/quickbooks/callback';
/** the QuickBooks page, drawn for the deployer alone (../../../routes/_app.admin.integrations.quickbooks.tsx). */
export const QUICKBOOKS_PAGE_PATH = '/admin/integrations/quickbooks';

/**
 * the address this deployment answers on, as every spelling of those two paths is built from.
 *
 * Intuit compares every one of them byte for byte against what is registered: the QuickBooks page mints the
 * start address and prints the callback for an operator to register there
 * (`src/routes/_app.admin.integrations.quickbooks.tsx`), `src/routes/quickbooks.connect.tsx` sends a `redirect_uri`
 * with the consent screen, and `src/routes/quickbooks.callback.tsx` sends the same one again on the
 * exchange. a deployment reachable on two hostnames derives a different answer per request, and
 * what reports the disagreement is Intuit's own sentence about a mismatch rather than one of ours
 * naming a host.
 *
 * where a shared return address is set, that is the `redirect_uri` instead
 * ({@link readConnectReturn}), and only the start address is spelled from here.
 *
 * so the pin decides where an operator set one — `BETTER_AUTH_URL` is where this deployment answers
 * (../auth/env.ts), and the same value decides better-auth's `baseURL` (../auth/index.ts). where
 * none is set, the request is the only thing that knows, and a deployment on one hostname is a
 * deployment that never had the problem. no hostname is committed to this repository (CLAUDE.md),
 * which is why there is no third answer.
 *
 * the pin is read by its origin alone (`pinnedOrigin`), since a trailing slash or a path on it would
 * spell an address Intuit was never registered with.
 */
export function connectFlowOrigin(env: AuthEnv, requestUrl: URL): string {
	return pinnedOrigin(env) ?? requestUrl.origin;
}

/** where Intuit sends the browser back, and the label `state` opens with when that is not here. */
export type ConnectReturn = {
	readonly redirectUri: string;
	readonly label: string | null;
};

/**
 * the label is a DNS label (lowercase letters, digits and inner hyphens, at most 63) because the
 * address it is forwarded to is `<label>.<domain>`, and because the forwarder splits `state` at its
 * first `.`, so a label holding one would be read as a different deployment's.
 */
const SITE_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * an address Intuit can send a browser back to: an http or https URL with no fragment, which a
 * redirect URI may not carry (RFC 6749 §3.1.2). the check is on the raw text, since a bare
 * trailing `#` parses to an empty `hash`.
 */
function isWebAddress(value: string): boolean {
	const parsed = URL.parse(value);
	return (
		parsed !== null &&
		(parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
		!value.includes('#')
	);
}

/**
 * the form the shared-return pair has to take, as the connect and callback logs both name it, so
 * the two never describe a different rule.
 */
export const RETURN_PAIR_RULE =
	'QUICKBOOKS_REDIRECT_URI and QUICKBOOKS_SITE_LABEL are set together or not at all, as an http(s) address with no fragment and a DNS label';

/**
 * whether a shared return address is set in a form Intuit can use, whatever state the label is in.
 *
 * that alone means the app's keys are the shared app's own: a new app's would not match the address
 * the shared one registered, and that holds while the label still needs fixing.
 */
export function sharedAddressSet(source: unknown): boolean {
	const shared = readConfigEnv(source).QUICKBOOKS_REDIRECT_URI;
	return shared !== undefined && isWebAddress(shared);
}

/**
 * the shared-return variables that stop a connect from starting: the missing half of a pair set by
 * halves, and either one set to a value it cannot hold. none where neither is set, or both are and
 * both hold.
 *
 * a shared address with no label is a browser nobody can forward home, and a label with no shared
 * address is a value nothing reads. a connected company's gifts need neither, which is why these are
 * kept apart from `unsetQuickbooksKeys` (./factory.ts).
 */
export function unusableReturnKeys(source: unknown): readonly QuickbooksKeyName[] {
	const env = readConfigEnv(source);
	const shared = env.QUICKBOOKS_REDIRECT_URI;
	const label = env.QUICKBOOKS_SITE_LABEL;
	if (shared === undefined && label === undefined) return [];
	const unusable: QuickbooksKeyName[] = [];
	if (shared === undefined || !isWebAddress(shared)) unusable.push('QUICKBOOKS_REDIRECT_URI');
	if (label === undefined || !SITE_LABEL.test(label)) unusable.push('QUICKBOOKS_SITE_LABEL');
	return unusable;
}

/**
 * where Intuit sends the browser back, and the label `state` opens with when that is not here.
 *
 *   - neither variable set: this deployment's own `/quickbooks/callback`, and no label.
 *   - both set and usable: `QUICKBOOKS_REDIRECT_URI` as written, which is the one address
 *     registered on the shared Intuit app, and `QUICKBOOKS_SITE_LABEL` at the front of `state`,
 *     which is how the address there knows which deployment to forward the browser to.
 *   - anything {@link unusableReturnKeys} names: `null`, and nothing is started.
 */
export function readConnectReturn(
	source: unknown,
	authEnv: AuthEnv,
	requestUrl: URL
): ConnectReturn | null {
	if (unusableReturnKeys(source).length > 0) return null;
	const env = readConfigEnv(source);
	const shared = env.QUICKBOOKS_REDIRECT_URI;
	const label = env.QUICKBOOKS_SITE_LABEL;
	if (shared === undefined || label === undefined) {
		return {
			redirectUri: `${connectFlowOrigin(authEnv, requestUrl)}${QUICKBOOKS_CALLBACK_PATH}`,
			label: null
		};
	}
	return { redirectUri: shared, label };
}

/**
 * how long a start address is good for, and how long the cookie beside it lives.
 *
 * ten minutes: the operator presses Choose a company on the QuickBooks page and the browser opens the
 * address immediately, so the only thing this length has to survive is one consent screen at Intuit. a
 * fresh address is one press, which is what makes the short life cost nothing.
 */
export const CONNECT_LINK_LIFETIME_MS = 10 * 60_000;

/**
 * what the signature is over, in front of the expiry.
 *
 * a session cookie's signature is over a random token, and this one is over a string that opens
 * with a word — so neither value can ever be presented as the other, however the two are moved
 * about. it carries a version so a second grammar can be told from this one rather than parsed
 * hopefully.
 */
const PURPOSE = 'quickbooks-connect.v1';

/**
 * what a `state`'s signature is over, in front of its label, nonce and expiry. a word of its own,
 * for {@link PURPOSE}'s reason: no other signature this deployment makes passes as a `state`'s.
 */
const STATE_PURPOSE = 'quickbooks-state.v1';

/** the expiry on the address, in epoch milliseconds. */
const EXPIRES_PARAM = 'exp';
/** the signature over {@link PURPOSE} and the expiry. */
const SIGNATURE_PARAM = 'sig';

/**
 * the address the operator's browser opens, good for {@link CONNECT_LINK_LIFETIME_MS}.
 *
 * `now` is a parameter for the reason every module under `$lib/server` takes one: a function that
 * reads the clock cannot be asserted about.
 */
export async function mintConnectLink(input: {
	readonly secret: string;
	readonly origin: string;
	readonly now: Date;
}): Promise<string> {
	const expiresAt = input.now.getTime() + CONNECT_LINK_LIFETIME_MS;
	const query = new URLSearchParams({
		[EXPIRES_PARAM]: String(expiresAt),
		[SIGNATURE_PARAM]: await sign(input.secret, `${PURPOSE}.${expiresAt}`)
	});
	return `${input.origin}${QUICKBOOKS_CONNECT_PATH}?${query}`;
}

/**
 * whether an address carries any part of a link at all — what is checked before the signing key is
 * read, so an address with none of it is refused without a database read. an answer of `true` says
 * nothing about whether the link is good: {@link readConnectLink} is that check.
 */
export function carriesConnectLink(url: URL): boolean {
	return url.searchParams.has(EXPIRES_PARAM) || url.searchParams.has(SIGNATURE_PARAM);
}

/**
 * whether an address is one this deployment minted and is still good for.
 *
 * one bit, deliberately. absent, altered and expired are the same answer to whoever is holding it —
 * start again from the QuickBooks page — and telling an altered signature apart from an expired
 * one in the answer would be this deployment reporting on a forgery attempt to the forger.
 */
export async function readConnectLink(input: {
	readonly secret: string;
	readonly url: URL;
	readonly now: Date;
}): Promise<boolean> {
	const expiresAt = Number(input.url.searchParams.get(EXPIRES_PARAM));
	const signature = input.url.searchParams.get(SIGNATURE_PARAM);
	if (!Number.isSafeInteger(expiresAt) || signature === null) return false;
	if (expiresAt <= input.now.getTime()) return false;
	return secretEquals(signature, await sign(input.secret, `${PURPOSE}.${expiresAt}`));
}

/**
 * the cookie the `state` rides in.
 *
 * `__Host-` holds the browser to `Secure`, `Path=/` and no `Domain`, so a sibling host under the
 * same parent domain cannot plant a `state` cookie that pairs with a forged `/quickbooks/callback`
 * (which has no session check of its own).
 */
const STATE_COOKIE = '__Host-quickbooks_connect_state';

/**
 * every attribute the cookie carries, in one place so the set and the clear cannot differ.
 *
 * `Path=/`, `Secure` and no `Domain` are what `__Host-` requires (`Secure` also matches that this
 * flow happens over TLS on a deployment); `HttpOnly` because nothing in a page ever reads it;
 * `SameSite=Lax` because the request that has to carry it is a top-level navigation arriving from
 * Intuit, which `Strict` would strip — and stripping it is the callback refusing every real round
 * trip.
 */
const COOKIE_ATTRIBUTES = 'Path=/; HttpOnly; Secure; SameSite=Lax';

/**
 * a fresh `state`: `[label.]nonce.expiry.signature`.
 *
 * the nonce is 32 random bytes as 64 hex characters, the expiry is epoch milliseconds
 * {@link CONNECT_LINK_LIFETIME_MS} on, and the signature is over {@link STATE_PURPOSE}, the label
 * (empty where there is none), the nonce and the expiry — so a `state` can be neither relabelled for
 * another deployment nor kept alive past its cookie. the label goes first and bare because the
 * shared return address reads it there ({@link readConnectReturn}); nothing after it is anybody's
 * to parse but this module.
 */
export async function mintConnectState(input: {
	readonly secret: string;
	readonly label: string | null;
	readonly now: Date;
}): Promise<string> {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	const nonce = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
	const body = `${nonce}.${input.now.getTime() + CONNECT_LINK_LIFETIME_MS}`;
	const signature = await sign(input.secret, stateMessage(input.label, body));
	return input.label === null ? `${body}.${signature}` : `${input.label}.${body}.${signature}`;
}

/**
 * whether a `state` is one this deployment minted, for this deployment's label, and still good.
 *
 * one bit, for {@link readConnectLink}'s reason.
 */
export async function readConnectState(input: {
	readonly secret: string;
	readonly label: string | null;
	readonly state: string;
	readonly now: Date;
}): Promise<boolean> {
	const parts = input.state.split('.');
	if (input.label !== null && parts.shift() !== input.label) return false;
	if (parts.length !== 3) return false;
	const [nonce, expiry, signature] = parts as [string, string, string];
	const expiresAt = Number(expiry);
	if (!/^[0-9a-f]{64}$/.test(nonce) || !Number.isSafeInteger(expiresAt)) return false;
	if (expiresAt <= input.now.getTime()) return false;
	return secretEquals(
		signature,
		await sign(input.secret, stateMessage(input.label, `${nonce}.${expiry}`))
	);
}

function stateMessage(label: string | null, body: string): string {
	return `${STATE_PURPOSE}.${label ?? ''}.${body}`;
}

/** the `set-cookie` the redirect to Intuit carries, living as long as the address that minted it. */
export function connectStateCookie(state: string): string {
	return `${STATE_COOKIE}=${state}; ${COOKIE_ATTRIBUTES}; Max-Age=${CONNECT_LINK_LIFETIME_MS / 1000}`;
}

/**
 * the `set-cookie` the callback carries, on every arm it has.
 *
 * spent whether the round trip landed or was refused: what makes the flow unrepeatable is the
 * cookie being gone afterwards, and an arm that returned early without clearing would leave a live
 * `state` for the next attempt to match against.
 */
export const CLEARED_CONNECT_STATE_COOKIE = `${STATE_COOKIE}=; ${COOKIE_ATTRIBUTES}; Max-Age=0`;

/** the `state` this browser was sent with, or null where it carries none. */
export function connectStateFrom(headers: Headers): string | null {
	const cookie = headers.get('cookie');
	if (cookie === null) return null;
	for (const element of cookie.split(';')) {
		const at = element.indexOf('=');
		if (at === -1) continue;
		if (element.slice(0, at).trim() !== STATE_COOKIE) continue;
		const value = element.slice(at + 1).trim();
		return value === '' ? null : value;
	}
	return null;
}

/** the signature over one message, in base64url. */
async function sign(secret: string, message: string): Promise<string> {
	const encoder = new TextEncoder();
	const key = await crypto.subtle.importKey(
		'raw',
		encoder.encode(secret),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign']
	);
	const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
	return base64url(new Uint8Array(signature));
}

/** base64url with no padding, which is what a query string carries without escaping. */
function base64url(bytes: Uint8Array): string {
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
