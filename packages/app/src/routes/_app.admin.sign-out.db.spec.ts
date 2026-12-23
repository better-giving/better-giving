import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '$lib/server/db/client';
import { createAuth } from '$lib/server/auth';
import { resolveAuthSecret } from '$lib/server/auth/signing-key';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import * as layout from './_app';
import * as signOut from './_app.admin.sign-out';
import { client, first, run, stmt } from '$lib/server/db/database.testing';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';

/** the deploy-time values a request reads, with none set and the spec limiters. */
const env = readEnv({}, specRateLimiters());

// a db spec because what is being asserted is a row: better-auth ends a session by deleting
// it from `auth_session`, and a stand-in for the database would only prove the stand-in (CLAUDE.md).
//
// the chain is mounted rather than the action called, so the gate on the layout runs above it —
// that is where the auth instance the action signs out through is built, and an action called on
// its own would be reaching for a context nothing set.

/** the origin every request in this file arrives on. not loopback, so the cookie is `__Host-`. */
const ORIGIN = 'https://give.example';

/** the deployment's staff password, long enough for `readStaffCredential` to accept it. */
const PASSWORD = 'a-long-enough-password';

/** the deploy-time env every request here carries, which is the staff credential and nothing else. */
const DEPLOYED = { ...env, ADMIN_PASSWORD: PASSWORD };

let db: Db;
let request: RouteRequester;
beforeAll(() => {
	db = createDb(client);
	// the pathless layout carries no path of its own, which is what makes the gate cover a screen
	// without adding a segment to its address.
	request = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/sign-out', module: signOut }
	]);
});

beforeEach(async () => {
	await run(stmt('delete from auth_session'));
	await run(stmt('delete from auth_user'));
});

/** a real session, as the `Cookie` header a browser would send back. */
async function signIn(): Promise<string> {
	const signingKey = await resolveAuthSecret(db, {});
	if (!signingKey.ok) throw new Error(signingKey.cause);

	const auth = createAuth(
		db,
		{ ADMIN_PASSWORD: PASSWORD },
		{ secret: signingKey.secret, requestOrigin: ORIGIN }
	);
	const { headers } = await auth.api.signInStaff({
		body: { password: PASSWORD },
		headers: new Headers({ origin: ORIGIN }),
		returnHeaders: true
	});

	const cookies = headers.getSetCookie().map((value) => value.split(';', 1)[0]);
	expect(cookies.length).toBeGreaterThan(0);
	return cookies.join('; ');
}

/** how many sessions this deployment is holding. */
async function sessions(): Promise<number> {
	const row = await first<{ n: number }>(stmt('select count(*) as n from auth_session'));
	return row?.n ?? 0;
}

function post(cookie: string, search = ''): Request {
	return new Request(`${ORIGIN}/admin/sign-out${search}`, {
		method: 'POST',
		headers: { cookie, origin: ORIGIN }
	});
}

describe('signing out', () => {
	it('ends the session', async () => {
		const cookie = await signIn();
		expect(await sessions()).toBe(1);

		await request(post(cookie), { env: DEPLOYED });

		// the row and not the cookie: a browser that kept the cookie is holding a name for a
		// session this deployment no longer has, and the gate turns it away like any other.
		expect(await sessions()).toBe(0);
	});

	it('lands on the login', async () => {
		const cookie = await signIn();

		const response = await request(post(cookie), { env: DEPLOYED });

		expect(response.status).toBe(303);
		expect(response.headers.get('location')).toBe('/login');
	});

	it('lands on a login that returns to the page the press was made from', async () => {
		const allow = '/admin/connector/allow?state=st-123&client=claude';
		const cookie = await signIn();

		const response = await request(post(cookie, `?next=${encodeURIComponent(allow)}`), {
			env: DEPLOYED
		});

		const login = new URL(response.headers.get('location') ?? '', ORIGIN);
		expect(login.pathname).toBe('/login');
		expect(login.searchParams.get('next')).toBe(allow);
	});

	it('takes no return to another site', async () => {
		const cookie = await signIn();

		const response = await request(post(cookie, '?next=%2F%2Fevil.example%2Fx'), {
			env: DEPLOYED
		});

		expect(response.headers.get('location')).toBe('/login');
	});

	it('clears the session cookie in the browser holding it', async () => {
		const cookie = await signIn();

		const response = await request(post(cookie), { env: DEPLOYED });

		// nothing else clears it. left behind, the operator's next request carries a name for a
		// row that is gone and the gate answers with the login anyway — but the browser goes on
		// sending a credential after being told it was given up.
		expect(response.headers.getSetCookie().some((value) => /max-age=0|expires=/i.test(value))).toBe(
			true
		);
	});

	// the returning-staff marker says this browser has been used by staff, not that anyone is signed
	// in now ($lib/staff-marker.ts), so signing out neither clears nor re-sets it.
	it('leaves the returning-staff marker alone', async () => {
		const cookie = await signIn();

		const response = await request(post(`${cookie}; bg_staff_seen=1`), { env: DEPLOYED });

		expect(response.headers.getSetCookie().some((value) => value.includes('bg_staff_seen'))).toBe(
			false
		);
	});

	it('turns an anonymous caller away instead of ending anything', async () => {
		// the route is under the gate, so there is no address here a caller without a session can
		// reach — which is what keeps this from being a way to spend somebody else's request.
		const response = await request(post(''), { env: DEPLOYED });

		expect(response.status).toBe(303);
		// a write never returns to its own address after sign-in (`returnTo` in
		// $lib/server/auth/gate.ts), and this one names no page it was pressed from.
		expect(response.headers.get('location')).toBe('/login');
	});
});
