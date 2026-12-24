import { describe, expect, it } from 'vitest';
import {
	CLEARED_CONNECT_STATE_COOKIE,
	CONNECT_LINK_LIFETIME_MS,
	connectFlowOrigin,
	connectStateCookie,
	connectStateFrom,
	mintConnectLink,
	mintConnectState,
	readConnectLink,
	readConnectReturn,
	readConnectState,
	sharedAddressSet,
	unusableReturnKeys
} from './connect-link';

// the guard on who may begin a connection, both halves in one file: the console mints, the route
// that redirects to Intuit reads. a case here holds the pair against each other, which is the only
// thing worth asserting about a signature — that the reader accepts what the minter made, and
// nothing else.

const SECRET = 'a-signing-key-as-long-as-a-real-one-would-be';
const ORIGIN = 'https://give.example.workers.dev';
const NOW = new Date('2026-03-01T10:00:00.000Z');

/** the address as the operator's browser would open it. */
const start = (now = NOW): Promise<string> =>
	mintConnectLink({ secret: SECRET, origin: ORIGIN, now });

const reads = (link: string, now = NOW, secret = SECRET): Promise<boolean> =>
	readConnectLink({ secret, url: new URL(link), now });

describe('the start address', () => {
	it('is good the moment it was minted', async () => {
		expect(await reads(await start())).toBe(true);
	});

	it('is refused once it has run out', async () => {
		const later = new Date(NOW.getTime() + CONNECT_LINK_LIFETIME_MS);
		expect(await reads(await start(), later)).toBe(false);
	});

	it('is refused where the expiry was pushed out and the signature left alone', async () => {
		const link = new URL(await start());
		link.searchParams.set('exp', String(NOW.getTime() + CONNECT_LINK_LIFETIME_MS * 10));
		expect(await reads(link.toString())).toBe(false);
	});

	it('is refused where it carries no signature at all', async () => {
		const link = new URL(await start());
		link.searchParams.delete('sig');
		expect(await reads(link.toString())).toBe(false);
	});

	it('is refused by a deployment holding a different signing key', async () => {
		expect(await reads(await start(), NOW, 'some-other-deployments-key')).toBe(false);
	});
});

describe('the address this deployment answers on', () => {
	const arrived = new URL(`${ORIGIN}/quickbooks/callback`);

	it('is the host the request arrived on where nothing is pinned', () => {
		expect(connectFlowOrigin({}, arrived)).toBe(ORIGIN);
	});

	it('is the pin where there is one, whichever host the request arrived on', () => {
		expect(connectFlowOrigin({ BETTER_AUTH_URL: 'https://donate.example.org' }, arrived)).toBe(
			'https://donate.example.org'
		);
	});

	// the operator types this one, and every address built from it is compared byte for byte at
	// Intuit — so a pasted trailing slash or path has to come out as the same origin the deployment
	// would have derived for itself.
	it('is the origin of the pin and never the rest of what was typed', () => {
		expect(
			connectFlowOrigin({ BETTER_AUTH_URL: 'https://donate.example.org/admin/' }, arrived)
		).toBe('https://donate.example.org');
	});

	it('is the host the request arrived on where the pin is blank', () => {
		expect(connectFlowOrigin({ BETTER_AUTH_URL: '  ' }, arrived)).toBe(ORIGIN);
	});
});

/** a fresh `state` under this deployment's key, as the connect route mints one. */
const minted = (label: string | null = null, now = NOW, secret = SECRET): Promise<string> =>
	mintConnectState({ secret, label, now });

const stateReads = (
	state: string,
	label: string | null = null,
	now = NOW,
	secret = SECRET
): Promise<boolean> => readConnectState({ secret, label, state, now });

describe('the state', () => {
	it('is good the moment it was minted, with no label and with one', async () => {
		expect(await stateReads(await minted())).toBe(true);
		expect(await stateReads(await minted('hope-house'), 'hope-house')).toBe(true);
	});

	// the shared return address splits at the first `.` and forwards by what is in front of it.
	it('opens with the label and a dot where there is one, and with neither where there is not', async () => {
		expect((await minted('hope-house')).startsWith('hope-house.')).toBe(true);
		expect(await minted()).toMatch(/^[0-9a-f]{64}\./);
	});

	it('mints a different value every time, which is what makes it a check at all', async () => {
		expect(await minted()).not.toBe(await minted());
	});

	// the callback has no session check, so a caller who writes the cookie and the query alike
	// matches them against each other. only the signature tells that apart from a real trip.
	it('is refused where it is random bytes nobody signed', async () => {
		const unsigned = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2';
		expect(await stateReads(unsigned)).toBe(false);
	});

	it('is refused where its expiry was pushed out and the signature left alone', async () => {
		const [nonce, , signature] = (await minted()).split('.');
		const pushed = `${nonce}.${NOW.getTime() + CONNECT_LINK_LIFETIME_MS * 10}.${signature}`;
		expect(await stateReads(pushed)).toBe(false);
	});

	// the first character of the signature rather than the last: the last of a base64url
	// SHA-256 carries bits a decoder drops, so changing it can leave the bytes as they were.
	it('is refused where its signature was changed', async () => {
		const state = await minted();
		const at = state.lastIndexOf('.') + 1;
		const flipped = `${state.slice(0, at)}${state[at] === 'A' ? 'B' : 'A'}${state.slice(at + 1)}`;
		expect(await stateReads(flipped)).toBe(false);
	});

	it('is still good a moment before it runs out', async () => {
		const almost = new Date(NOW.getTime() + CONNECT_LINK_LIFETIME_MS - 1);
		expect(await stateReads(await minted(), null, almost)).toBe(true);
	});

	it('is refused once it has run out', async () => {
		const later = new Date(NOW.getTime() + CONNECT_LINK_LIFETIME_MS);
		expect(await stateReads(await minted(), null, later)).toBe(false);
	});

	it('is refused by a deployment holding a different signing key', async () => {
		expect(await stateReads(await minted(), null, NOW, 'some-other-deployments-key')).toBe(false);
	});

	it('is refused by a deployment with another label, or with none', async () => {
		const state = await minted('hope-house');
		expect(await stateReads(state, 'other-house')).toBe(false);
		expect(await stateReads(state, null)).toBe(false);
	});

	// the signature covers the label, so moving a state from one deployment's label to another's
	// is a forgery rather than a match.
	it('is refused where its label was swapped and the rest left alone', async () => {
		const state = await minted('hope-house');
		const swapped = `other-house${state.slice('hope-house'.length)}`;
		expect(await stateReads(swapped, 'other-house')).toBe(false);
	});

	it('is refused where a label was put on a state minted without one', async () => {
		expect(await stateReads(`hope-house.${await minted()}`, 'hope-house')).toBe(false);
	});
});

describe('where Intuit sends the browser back', () => {
	const arrived = new URL(`${ORIGIN}/quickbooks/connect`);
	const SHARED = 'https://give.example.net/quickbooks/callback';

	it('is this deployment’s own callback, with no label, where neither variable is set', () => {
		expect(readConnectReturn({}, {}, arrived)).toEqual({
			redirectUri: `${ORIGIN}/quickbooks/callback`,
			label: null
		});
	});

	it('is the shared address as written, with the label, where both are set', () => {
		expect(
			readConnectReturn(
				{ QUICKBOOKS_REDIRECT_URI: SHARED, QUICKBOOKS_SITE_LABEL: 'hope-house' },
				{ BETTER_AUTH_URL: 'https://donate.example.org' },
				arrived
			)
		).toEqual({ redirectUri: SHARED, label: 'hope-house' });
	});

	it('is nowhere where only one of the pair is set', () => {
		expect(readConnectReturn({ QUICKBOOKS_REDIRECT_URI: SHARED }, {}, arrived)).toBeNull();
		expect(readConnectReturn({ QUICKBOOKS_SITE_LABEL: 'hope-house' }, {}, arrived)).toBeNull();
	});

	// the shared address splits `state` at its first `.`, so a label holding one would forward the
	// browser to another deployment.
	it('is nowhere where the label is not a DNS label', () => {
		for (const label of ['hope.house', 'Hope', '-hope', 'hope-', 'a'.repeat(64)]) {
			expect(
				readConnectReturn(
					{ QUICKBOOKS_REDIRECT_URI: SHARED, QUICKBOOKS_SITE_LABEL: label },
					{},
					arrived
				)
			).toBeNull();
		}
	});

	it('takes a one-character label, a 63-character one and one with inner hyphens', () => {
		for (const label of ['a', 'a'.repeat(63), 'hope-house-2']) {
			expect(
				readConnectReturn(
					{ QUICKBOOKS_REDIRECT_URI: SHARED, QUICKBOOKS_SITE_LABEL: label },
					{},
					arrived
				)
			).toEqual({ redirectUri: SHARED, label });
		}
	});

	it('takes a plain http shared address, as a local stand-in for the shared page', () => {
		const local = 'http://localhost:5173/quickbooks/callback';
		expect(
			readConnectReturn(
				{ QUICKBOOKS_REDIRECT_URI: local, QUICKBOOKS_SITE_LABEL: 'hope-house' },
				{},
				arrived
			)
		).toEqual({ redirectUri: local, label: 'hope-house' });
	});

	it('is nowhere where the shared address is not an http or https URL, or carries a fragment', () => {
		for (const address of [
			'give.example.net/quickbooks/callback',
			'ftp://give.example.net/cb',
			'https://give.example.net/quickbooks/callback#top',
			'https://give.example.net/quickbooks/callback#'
		]) {
			expect(
				readConnectReturn(
					{ QUICKBOOKS_REDIRECT_URI: address, QUICKBOOKS_SITE_LABEL: 'hope-house' },
					{},
					arrived
				)
			).toBeNull();
		}
	});
});

describe('the shared-return values the QuickBooks page names', () => {
	const SHARED = 'https://give.example.net/quickbooks/callback';

	it('names none where neither is set, or both are usable', () => {
		expect(unusableReturnKeys({})).toEqual([]);
		expect(
			unusableReturnKeys({ QUICKBOOKS_REDIRECT_URI: SHARED, QUICKBOOKS_SITE_LABEL: 'hope-house' })
		).toEqual([]);
	});

	it('names the missing half of a pair set by halves', () => {
		expect(unusableReturnKeys({ QUICKBOOKS_REDIRECT_URI: SHARED })).toEqual([
			'QUICKBOOKS_SITE_LABEL'
		]);
		expect(unusableReturnKeys({ QUICKBOOKS_SITE_LABEL: 'hope-house' })).toEqual([
			'QUICKBOOKS_REDIRECT_URI'
		]);
	});

	it('names a value set to something it cannot hold', () => {
		expect(
			unusableReturnKeys({ QUICKBOOKS_REDIRECT_URI: SHARED, QUICKBOOKS_SITE_LABEL: 'Hope.House' })
		).toEqual(['QUICKBOOKS_SITE_LABEL']);
		expect(
			unusableReturnKeys({
				QUICKBOOKS_REDIRECT_URI: 'give.example.net',
				QUICKBOOKS_SITE_LABEL: 'hope-house'
			})
		).toEqual(['QUICKBOOKS_REDIRECT_URI']);
	});

	it('names both where both are wrong, the address first', () => {
		expect(unusableReturnKeys({ QUICKBOOKS_SITE_LABEL: 'Hope' })).toEqual([
			'QUICKBOOKS_REDIRECT_URI',
			'QUICKBOOKS_SITE_LABEL'
		]);
	});

	// the address alone decides whose keys a server short of them needs; a label still to fix does not.
	it('reads a usable shared address as set whatever the label holds, and nothing else as set', () => {
		expect(sharedAddressSet({ QUICKBOOKS_REDIRECT_URI: SHARED })).toBe(true);
		expect(
			sharedAddressSet({ QUICKBOOKS_REDIRECT_URI: SHARED, QUICKBOOKS_SITE_LABEL: 'Hope.House' })
		).toBe(true);
		expect(sharedAddressSet({})).toBe(false);
		expect(sharedAddressSet({ QUICKBOOKS_SITE_LABEL: 'hope-house' })).toBe(false);
		expect(sharedAddressSet({ QUICKBOOKS_REDIRECT_URI: 'give.example.net' })).toBe(false);
		expect(sharedAddressSet({ QUICKBOOKS_REDIRECT_URI: `${SHARED}#top` })).toBe(false);
	});
});

describe('the state cookie', () => {
	it('reads back the value it was set with, beside whatever else the browser holds', async () => {
		const state = await minted();
		const header = connectStateCookie(state).split(';')[0] ?? '';
		expect(
			connectStateFrom(new Headers({ cookie: `better-auth.session_token=abc; ${header}` }))
		).toBe(state);
	});

	it('reads nothing off a request carrying no cookie at all', () => {
		expect(connectStateFrom(new Headers())).toBeNull();
	});

	it('sets and clears under `__Host-` with Path=/, Secure, HttpOnly, SameSite=Lax and no Domain', () => {
		const set = connectStateCookie('abc123');
		expect(set).toMatch(
			/^__Host-quickbooks_connect_state=abc123; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=\d+$/
		);
		expect(set).not.toContain('Domain=');
		expect(CLEARED_CONNECT_STATE_COOKIE).toBe(
			'__Host-quickbooks_connect_state=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0'
		);
	});

	it('ignores an unprefixed quickbooks_connect_state cookie', () => {
		expect(
			connectStateFrom(new Headers({ cookie: 'quickbooks_connect_state=planted' }))
		).toBeNull();
	});
});
