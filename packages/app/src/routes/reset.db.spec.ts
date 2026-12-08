import { beforeEach, describe, expect, it } from 'vitest';
import { STAFF_USER_ID } from '$lib/server/auth/staff-plugin';
import { CLIENT_IP_HEADER } from '$lib/server/runtime/client-ip';
import {
	createAuth,
	inviteMember,
	MEMBER_PASSWORD_MIN_LENGTH,
	redeemInvitation,
	requestPasswordReset,
	signInMember,
	type Auth
} from '$lib/server/auth';
import { resolveAuthSecret, SIGNING_KEY_UNREADABLE } from '$lib/server/auth/signing-key';
import { withSigningKeyUnreadable } from '$lib/server/auth/signing-key.testing';
import { createDb, type Db } from '$lib/server/db/client';
import { PASSWORD_RESET_FLASH } from '$lib/server/flash';
import { requestContext } from '../request-context';
import { action, loader } from './reset';
import type { Route } from './+types/reset';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { createDeferredWork } from '$lib/server/runtime/deferred';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';

/** the deploy-time values a request reads, with none set and the spec limiters. */
const env = readEnv({}, specRateLimiters());

// the screen a mailed link opens, against a real database.
//
// a db spec for ./forgot.db.spec.ts's reason and one of its own: every claim here is
// about a row — that a token was consumed, that the old password stopped signing in, that the
// second press of the same link finds nothing. CLAUDE.md refuses a stand-in for the database, and the write
// under test is better-auth's own through the drizzle adapter.
//
// the fixtures are ./login.db.spec.ts's and
// $lib/server/auth/password-reset.db.spec.ts's, copied rather than imported: a spec that
// imported another spec's helpers would make one file's clean-up decide another file's isolation.

/** the origin every request in this file arrives on. not loopback, so the cookie is `__Host-`. */
const ORIGIN = 'https://give.example';

/** the deployment's staff password, long enough for `readStaffCredential` to accept it. */
const STAFF_PASSWORD = 'a-very-long-random-staff-password';

/** what a colleague chose when they accepted, long enough for better-auth to accept it. */
const OLD_PASSWORD = 'a-colleagues-own-password';

/** what they choose from the link, also long enough. */
const NEW_PASSWORD = 'a-different-long-enough-password';

/** the address the member in every case below holds. */
const MEMBER = 'nadia@riverbanktrust.org';

const DEPLOYED = {
	...env,
	ADMIN_PASSWORD: STAFF_PASSWORD,
	STRIPE_SECRET_KEY: 'sk_test_x',
	STRIPE_PUBLISHABLE_KEY: 'pk_test_x'
};

let db: Db;

/** what react router hands a handler, built the way src/server/app.ts builds it for a real request. */
function args(request: Request, deployed: typeof DEPLOYED = DEPLOYED): Route.LoaderArgs {
	return {
		request,
		url: new URL(request.url),
		params: {},
		pattern: '/reset',
		context: requestContext({ env: deployed, deferred: createDeferredWork(), client })
	};
}

/** an instance for one request, with a way to send only where the caller wants the token back. */
async function authInstance(passwordReset?: {
	send(input: { email: string; token: string }): Promise<void>;
}): Promise<Auth> {
	const signingKey = await resolveAuthSecret(db, {});
	if (!signingKey.ok) throw new Error(signingKey.cause);
	return createAuth(
		db,
		{ ADMIN_PASSWORD: STAFF_PASSWORD },
		// spread rather than passed, because `exactOptionalPropertyTypes` refuses an explicit
		// `undefined` for an optional property.
		{
			secret: signingKey.secret,
			requestOrigin: ORIGIN,
			...(passwordReset ? { passwordReset } : {})
		}
	);
}

/** a colleague who accepted an invitation, made the way /join makes one. */
async function makeMember(): Promise<void> {
	const auth = await authInstance();
	const invited = await inviteMember(db, {
		email: MEMBER,
		now: new Date(),
		actor: STAFF_USER_ID,
		moneyAccess: false
	});
	if (!invited.ok) throw new Error(`the fixture could not invite: ${invited.reason}`);
	const redeemed = await redeemInvitation(db, auth, {
		token: invited.token,
		name: 'Nadia Hart',
		password: OLD_PASSWORD,
		headers: new Headers({ origin: ORIGIN }),
		now: new Date()
	});
	if (!redeemed.ok) throw new Error(`the fixture could not redeem: ${redeemed.reason}`);
	await run(stmt('delete from auth_session'));
}

/**
 * the token a mailed link would carry, taken off the `send` the requesting route supplies.
 *
 * `/forgot` is not driven to get it: what that route owns is the address the link is written into,
 * and asking it for one here would make this file fail when that screen's copy changes.
 */
async function liveToken(): Promise<string> {
	let minted: string | null = null;
	const backgrounded: Promise<void>[] = [];
	const auth = await authInstance({
		send: async ({ token }) => {
			minted = token;
		}
	});
	// kept, as `waitUntil` keeps it: the request runs after the route has answered, so the token
	// exists only once the task has settled.
	requestPasswordReset(auth, { email: MEMBER }, (task) => {
		backgrounded.push(task);
	});
	await Promise.all(backgrounded);
	if (minted === null) throw new Error('the fixture was handed no token');
	return minted;
}

/** whether a password signs this member in. */
async function signsIn(password: string): Promise<boolean> {
	const signedIn = await signInMember(await authInstance(), {
		email: MEMBER,
		password,
		headers: new Headers({ origin: ORIGIN })
	});
	await run(stmt('delete from auth_session'));
	return signedIn.ok;
}

beforeEach(async () => {
	db = createDb(client);
	await run(stmt('delete from auth_verification'));
	await run(stmt('delete from auth_member_invitation'));
	await run(stmt('delete from auth_session'));
	await run(stmt('delete from auth_account'));
	await run(stmt('delete from auth_user'));
	await run(stmt('delete from org_profile'));
	await run(
		stmt(`insert into org_profile (id, legal_name, tax_id, notification_email, created_at, updated_at)
		 values ('default', 'Riverbank Trust', '12-3456789', 'alerts@example.org', 0, 0)`)
	);
});

describe('GET /reset', () => {
	it('draws the box for a caller holding a token', async () => {
		expect(await loader(args(new Request(`${ORIGIN}/reset?token=whatever-it-says`)))).toEqual({
			shape: 'form',
			orgName: 'Riverbank Trust'
		});
	});

	/**
	 * an address with nothing on it is the one thing this screen can answer without spending a
	 * token: better-auth's `auth.api` exposes no read of a reset token, so a link is proven by the
	 * press and by nothing before it.
	 */
	it('says the link is dead when the address carries no token at all', async () => {
		expect(await loader(args(new Request(`${ORIGIN}/reset`)))).toEqual({
			shape: 'dead',
			orgName: 'Riverbank Trust'
		});
	});

	/** and a token nobody minted still draws the box, because nothing here has looked it up. */
	it('draws the box for a token this deployment never minted', async () => {
		const answer = await loader(args(new Request(`${ORIGIN}/reset?token=never-minted`)));

		expect(answer).toMatchObject({ shape: 'form' });
	});
});

// ---------------------------------------------------------------------------
// the write. it charges nothing, exactly as /join charges nothing: a random token is not a
// credential anybody guesses at, and the sign-in bucket exists to bound guessing.

/** what the action answers with when it refuses: `invalid()`'s data, with the status on it. */
type Refused = Exclude<Awaited<ReturnType<typeof action>>, Response>;

function typed(password: string): FormData {
	const body = new FormData();
	body.set('password', password);
	return body;
}

function post(token: string, body: FormData, headers: Record<string, string> = {}) {
	return action(
		args(
			new Request(`${ORIGIN}/reset?token=${token}`, {
				method: 'POST',
				headers: new Headers({ origin: ORIGIN, ...headers }),
				body
			})
		)
	);
}

/** the refusal, or a loud failure rather than a case that silently asserted nothing. */
async function refused(token: string, body: FormData): Promise<Refused> {
	const answer = await post(token, body);
	if (answer instanceof Response) {
		throw new Error(`the reset answered ${answer.status} instead of refusing`);
	}
	return answer;
}

/** the form-level sentence a refusal carries, which is what the banner renders. */
function banner(answer: Refused): string | undefined {
	return answer.data.form.result.error?.['']?.[0];
}

describe('POST /reset', () => {
	it('sets the new password and sends the member to the sign-in page', async () => {
		await makeMember();
		const token = await liveToken();

		const answer = (await post(token, typed(NEW_PASSWORD))) as Response;

		expect(answer.status).toBe(303);
		expect(answer.headers.get('location')).toBe('/login');
		// the marker the sign-in screen turns into its banner, and the only thing this response
		// carries: no session is minted here ($lib/server/auth/members.ts).
		expect(answer.headers.get('set-cookie')).toContain(PASSWORD_RESET_FLASH);
		expect(answer.headers.getSetCookie().some((value) => value.includes('session'))).toBe(false);
		expect(await signsIn(NEW_PASSWORD)).toBe(true);
		expect(await signsIn(OLD_PASSWORD)).toBe(false);
	});

	/**
	 * the link works once. expired, already used and never minted are one answer, which is
	 * `resetMemberPassword`'s decision: an answer that told them apart would tell somebody feeding
	 * tokens at this address which of theirs had ever been real.
	 */
	it('refuses the same link a second time and leaves the password alone', async () => {
		await makeMember();
		const token = await liveToken();
		await post(token, typed(NEW_PASSWORD));

		const answer = await refused(token, typed('a-third-long-enough-password'));

		expect(answer.init?.status).toBe(400);
		expect(banner(answer)).toBe('This link has expired or was already used.');
		expect(await signsIn(NEW_PASSWORD)).toBe(true);
	});

	it('refuses a token this deployment never minted, in the same words', async () => {
		await makeMember();

		const answer = await refused('never-minted', typed(NEW_PASSWORD));

		expect(answer.init?.status).toBe(400);
		expect(banner(answer)).toBe('This link has expired or was already used.');
	});

	/**
	 * a short password lands under the box and leaves the link working, because better-auth
	 * measures the length before it consumes the row — so the member can answer it in place.
	 */
	it('puts a short password under the box and leaves the old one signing in', async () => {
		await makeMember();
		const token = await liveToken();

		const answer = await refused(token, typed('short'));

		expect(answer.init?.status).toBe(400);
		expect(answer.data.form.result.error?.password?.[0]).toBe(
			`must be at least ${MEMBER_PASSWORD_MIN_LENGTH} characters`
		);
		expect(await signsIn(OLD_PASSWORD)).toBe(true);
	});

	/** and the box is never echoed back, whatever the refusal was about. */
	it('tells a deployment with no schema to apply its migrations, and logs the cause', async () => {
		await withSigningKeyUnreadable(async (logged) => {
			const answer = await refused('any-token', typed(NEW_PASSWORD));

			expect(answer.init?.status).toBe(500);
			expect(banner(answer)).toBe(SIGNING_KEY_UNREADABLE);
			expect(logged.mock.calls.flat().join(' ')).toContain('`auth_signing_key` could not be read');
		});
	});

	it('never sends the password back to the browser', async () => {
		await makeMember();

		const answer = await refused('never-minted', typed(NEW_PASSWORD));

		expect(JSON.stringify(answer.data)).not.toContain(NEW_PASSWORD);
	});
});

/** an empty post carrying `headers`, which the form refuses once it is reached. */
function blank(headers: Record<string, string>) {
	return post('', new FormData(), headers);
}

/** what a call answered with, or the `Response` it threw — a refused write is thrown. */
async function thrownOrAnswered<T>(call: Promise<T>): Promise<T | Response> {
	try {
		return await call;
	} catch (thrown) {
		if (thrown instanceof Response) return thrown;
		throw thrown;
	}
}

/** the status a call answered or threw with. */
async function statusOf(call: Promise<Response | { init: ResponseInit | null }>) {
	const answer = await thrownOrAnswered(call);
	return answer instanceof Response ? answer.status : answer.init?.status;
}

describe('POST /reset from a page on another origin', () => {
	// the browser writes `Sec-Fetch-Site` and a page's script cannot, so `same-site` is a page on the
	// organisation's own domain posting here ($lib/server/auth/gate.ts, `refuseWriteFromAnotherOrigin`).
	it('refuses a same-site post', async () => {
		expect(
			await statusOf(blank({ [CLIENT_IP_HEADER]: '203.0.113.70', 'sec-fetch-site': 'same-site' }))
		).toBe(403);
	});

	it.each([
		['from a page on this origin', { 'sec-fetch-site': 'same-origin' }],
		['with no Sec-Fetch-Site at all', {}]
	])('reaches the form %s', async (_, site) => {
		expect(await statusOf(blank({ [CLIENT_IP_HEADER]: '203.0.113.71', ...site }))).toBe(400);
	});

	// a refusal that cost nothing would be a free probe; it is charged on the sign-in bucket first.
	it('spends the sign-in bucket on every refused post', async () => {
		const statuses: (number | undefined)[] = [];
		for (let i = 0; i < 12 && statuses.at(-1) !== 429; i++) {
			statuses.push(
				await statusOf(blank({ [CLIENT_IP_HEADER]: '203.0.113.72', 'sec-fetch-site': 'same-site' }))
			);
		}

		expect(statuses.at(-1)).toBe(429);
		expect(new Set(statuses.slice(0, -1))).toEqual(new Set([403]));
	});
});
