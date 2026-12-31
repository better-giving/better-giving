import type { Client } from '@libsql/client';
import { STAFF_USER_ID } from '$lib/server/auth/staff-plugin';
import { ADMIN_USERNAME } from '@better-giving/operator/admin-password';
import { CLIENT_IP_HEADER } from '$lib/server/runtime/client-ip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signInRateLimitMessage } from '$lib/server/api/rate-limit';
import { createAuth, inviteMember, redeemInvitation } from '$lib/server/auth';
import { resolveAuthSecret, SIGNING_KEY_UNREADABLE } from '$lib/server/auth/signing-key';
import { withSigningKeyUnreadable } from '$lib/server/auth/signing-key.testing';
import { STAFF_USER_EMAIL } from '$lib/server/auth/staff-plugin';
import { createDb } from '$lib/server/db/client';
import { requestContext } from '../request-context';
import { action, loader } from './forgot';
import { action as signIn } from './login';
import type { Route } from './+types/forgot';
import type { Route as LoginRoute } from './+types/login';
import { unreachableClient } from '$lib/server/db/unreachable-client.testing';
import { client, first, run, stmt } from '$lib/server/db/database.testing';
import { createDeferredWork, type DeferredWork } from '$lib/server/runtime/deferred';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';

/** the deploy-time values a request reads, with none set and the spec limiters. */
const env = readEnv({}, specRateLimiters());

// the screen a member who cannot sign in asks for a link from, against a real database.
//
// a db spec and not a node one, for ./login.db.spec.ts's reason: this route is outside
// every layout there is, so it resolves its own signing key and builds its own auth instance, and
// both are the database reads. the token the link carries is a row better-auth writes through the drizzle
// adapter, and a stand-in for it would only prove the stand-in (CLAUDE.md).
//
// the handlers are called rather than mounted, also for that file's reason: no `middleware` sits
// above this route, and `queryRoute` drops the status a form rejection carries.
//
// **the mailer is the one thing stubbed, and it is what this route uniquely owns.** the link is
// composed here and nowhere else — `$lib/server/auth/members.ts` hands over an address and a token
// and reads no origin — so the assertion worth having is the address in the message. the fixtures
// around it are ./login.db.spec.ts's and ./_app.admin.members.db.spec.ts's, copied rather
// than imported: a spec that imported another spec's helpers would make one file's clean-up decide
// another file's isolation.

type Message = { to: string; subject: string; html: string; text: string };

/** what the transport delivered, in order. */
const sent = vi.hoisted(() => [] as Message[]);

/**
 * how the transport answers a send. `null` delivers at once; a case that sets one answers for
 * itself, and the next case starts from `null` again.
 */
const transport = vi.hoisted(() => ({
	answer: null as null | ((message: Message) => Promise<unknown>)
}));

vi.mock('$lib/server/email/factory', () => ({
	createEmailProvider: () => ({
		async send(message: Message) {
			if (transport.answer !== null) return transport.answer(message);
			sent.push(message);
			return { ok: true as const };
		}
	})
}));

/** the origin every request in this file arrives on. not loopback, so the cookie is `__Host-`. */
const ORIGIN = 'https://give.example';

/** what an empty box and a box the request did not carry are both told, quoted rather than imported. */
const MISSING = 'required';

/** the deployment's staff password, long enough for `readStaffCredential` to accept it. */
const PASSWORD = 'a-very-long-random-staff-password';

/** what a colleague chooses when they accept, long enough for better-auth to accept it. */
const MEMBER_PASSWORD = 'a-colleagues-own-password';

/**
 * the deploy-time env every request here carries.
 *
 * the mail variables are set because this screen's whole job is to send a message, and the stub
 * above is what stands in for the socket.
 */
const DEPLOYED = {
	...env,
	ADMIN_PASSWORD: PASSWORD,
	STRIPE_SECRET_KEY: 'sk_test_x',
	STRIPE_PUBLISHABLE_KEY: 'pk_test_x',
	SMTP_HOST: 'smtp.example.org',
	SMTP_USERNAME: 'apikey',
	SMTP_PASSWORD: 'mail-secret',
	MAIL_FROM: 'giving@example.org'
};

/** the execution context the last call was made with, so the deferred send can be waited on. */
let running: DeferredWork;

/** what react router hands a handler, built as src/server/app.ts builds it for a real request. */
function args(
	request: Request,
	deployed: typeof DEPLOYED = DEPLOYED,
	on: Client = client
): Route.LoaderArgs {
	running = createDeferredWork();
	return {
		request,
		url: new URL(request.url),
		params: {},
		pattern: '/forgot',
		context: requestContext({ env: deployed, deferred: running, client: on })
	};
}

/** the organisation's own row, so this deployment can say whose sign-in page this is. */
async function saveOrg(legalName = 'Acme Foundation'): Promise<void> {
	await run(
		stmt(
			`insert into org_profile (id, legal_name, tax_id, created_at, updated_at)
		 values ('default', ?, '12-3456789', 0, 0)`,
			legalName
		)
	);
}

/** a colleague who accepted an invitation, made the way /join makes one. */
async function makeMember(email: string): Promise<void> {
	const db = createDb(client);
	const signingKey = await resolveAuthSecret(db, {});
	if (!signingKey.ok) throw new Error(signingKey.cause);
	const auth = createAuth(
		db,
		{ ADMIN_PASSWORD: PASSWORD },
		{ secret: signingKey.secret, requestOrigin: ORIGIN }
	);

	const invited = await inviteMember(db, {
		email,
		now: new Date(),
		invitedBy: STAFF_USER_ID
	});
	if (!invited.ok) throw new Error(`the fixture could not invite ${email}: ${invited.reason}`);
	const redeemed = await redeemInvitation(db, auth, {
		token: invited.token,
		name: 'Nadia Hart',
		password: MEMBER_PASSWORD,
		headers: new Headers({ origin: ORIGIN }),
		now: new Date()
	});
	if (!redeemed.ok) throw new Error(`the fixture could not redeem ${email}: ${redeemed.reason}`);
	await run(stmt('delete from auth_session'));
}

beforeEach(async () => {
	await run(stmt('delete from auth_verification'));
	await run(stmt('delete from auth_member_invitation'));
	await run(stmt('delete from auth_session'));
	await run(stmt('delete from auth_account'));
	await run(stmt('delete from auth_user'));
	await run(stmt('delete from org_profile'));
	sent.length = 0;
	transport.answer = null;
});

describe('GET /forgot', () => {
	it('names the organisation this deployment was set up as', async () => {
		await saveOrg('Riverbank Trust');

		expect(await loader(args(new Request(`${ORIGIN}/forgot`)))).toEqual({
			orgName: 'Riverbank Trust'
		});
	});

	/**
	 * the deployment whose database is not answering, which this page has to keep working on for
	 * ./login.tsx's reason: a name that could not be read costs the name and nothing else.
	 */
	it('renders without a name when the organisation’s row cannot be read', async () => {
		expect(
			await loader(args(new Request(`${ORIGIN}/forgot`), DEPLOYED, unreachableClient()))
		).toEqual({
			orgName: null
		});
	});
});

// ---------------------------------------------------------------------------
// the write, which is served to a caller with no session and mails whoever is named.

/** what the action answers with when it refuses: `invalid()`'s data, with the status on it. */
type Refused = Exclude<Awaited<ReturnType<typeof action>>, { sent: true }>;

function typed(email: string): FormData {
	const body = new FormData();
	body.set('email', email);
	return body;
}

/** how many callers `post` has made up, so each is its own `/48` and its own fresh bucket. */
let callersMinted = 0;

/**
 * the form submitted from `ip`, which is the address the server entry stamps (`CLIENT_IP_HEADER`).
 *
 * left out, the caller is a new address every call, which is what production looks like — every
 * caller attributed — without one case spending another's bucket. `null` is a caller the server did
 * not attribute: no header at all.
 */
async function post(
	body: FormData,
	{
		ip = `2001:db8:${(0x1000 + callersMinted++).toString(16)}::1`,
		site,
		deployed = DEPLOYED
	}: { ip?: string | null; site?: string | undefined; deployed?: typeof DEPLOYED } = {}
) {
	const headers = new Headers({ origin: ORIGIN });
	if (ip !== null) headers.set(CLIENT_IP_HEADER, ip);
	if (site) headers.set('sec-fetch-site', site);
	const answer = await action(
		args(new Request(`${ORIGIN}/forgot`, { method: 'POST', headers, body }), deployed)
	);
	// the reset is handed to `waitUntil` rather than awaited, so the message only exists once the
	// isolate has finished the work the request left behind.
	await running.settled();
	return answer;
}

/** the refusal, or a loud failure rather than a case that silently asserted nothing. */
async function refused(...call: Parameters<typeof post>): Promise<Refused> {
	const answer = await post(...call);
	// `invalid()` answers a `data()`, so the rejection is under `.data` rather than on the value
	// itself — the accepted arm is the bare `{ sent: true }`.
	if (!('data' in answer)) throw new Error('the request was accepted instead of refused');
	return answer;
}

/** how many reset links the database holds, live or not. */
async function resetLinks(): Promise<number> {
	const row = await first<{ n: number }>(
		stmt("select count(*) as n from auth_verification where identifier like 'reset-password:%'")
	);
	return row?.n ?? 0;
}

/** the form-level sentence a refusal carries, which is what the banner renders. */
function banner(answer: Refused): string | undefined {
	return answer.data.form.result.error?.['']?.[0];
}

describe('POST /forgot', () => {
	it('mails a member the link that sets a new password', async () => {
		await saveOrg('Riverbank Trust');
		await makeMember('nadia@riverbanktrust.org');

		const answer = await post(typed('nadia@riverbanktrust.org'));

		expect(answer).toEqual({ sent: true });
		expect(sent.map((message) => message.to)).toEqual(['nadia@riverbanktrust.org']);
		// the link is composed by this route and nowhere else, so the address in the message is the
		// one thing here no other module could have got right.
		expect(sent[0]?.text).toContain(`${ORIGIN}/reset?token=`);
	});

	/**
	 * an address nobody here has is answered exactly as a member's is, which is
	 * `requestPasswordReset`'s decision — telling them apart would turn this form into a way to ask
	 * whether a given person works here.
	 */
	it('answers an address this deployment has never seen the same way, and mails nobody', async () => {
		await saveOrg();

		const answer = await post(typed('stranger@example.org'));

		expect(answer).toEqual({ sent: true });
		expect(sent).toEqual([]);
	});

	/**
	 * the deployer's identifier gets the same sentence and no mail. their password is a deploy-time
	 * secret with no `auth_account` row behind it, and a token minted against that fixed row would
	 * hand it a hash this deployment never stores ($lib/server/auth/credential.ts).
	 */
	it('answers the deployer’s own identifier the same way, and mails nobody', async () => {
		await saveOrg();

		const answer = await post(typed(STAFF_USER_EMAIL));

		expect(answer).toEqual({ sent: true });
		expect(sent).toEqual([]);
	});

	it('tells a deployment with no schema to apply its migrations, and mails nobody', async () => {
		await withSigningKeyUnreadable(async (logged) => {
			const answer = await refused(typed('nadia@riverbanktrust.org'));

			expect(answer.init?.status).toBe(500);
			expect(banner(answer)).toBe(SIGNING_KEY_UNREADABLE);
			expect(logged.mock.calls.flat().join(' ')).toContain('`auth_signing_key` could not be read');
		});
		expect(sent).toHaveLength(0);
	});

	/**
	 * the answer waits on none of the work. a member's request writes a row and sends a message a
	 * stranger's does not, so a request that waited for either would answer a member more slowly — a
	 * stopwatch would say who works here. the transport is held shut until the action has answered:
	 * an action that waited on the work would wait on the transport too, and never answer.
	 */
	it('answers a member while the link’s message is still held, and sends it once released', async () => {
		await saveOrg();
		await makeMember('nadia@riverbanktrust.org');
		let release = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		transport.answer = async (message) => {
			await held;
			sent.push(message);
			return { ok: true };
		};
		const headers = new Headers({ origin: ORIGIN, [CLIENT_IP_HEADER]: '203.0.113.70' });
		const request = new Request(`${ORIGIN}/forgot`, {
			method: 'POST',
			headers,
			body: typed('nadia@riverbanktrust.org')
		});

		const answer = await action(args(request));
		const sentWhenAnswered = sent.length;
		release();
		await running.settled();

		expect(answer).toEqual({ sent: true });
		expect(sentWhenAnswered).toBe(0);
		expect(await resetLinks()).toBe(1);
		expect(sent.map((message) => message.to)).toEqual(['nadia@riverbanktrust.org']);
	});

	/**
	 * a transport that fails is the deployment's to read, for the reason the failing-reset case
	 * further down states: a page that said so would say so only for an address this deployment has.
	 */
	it('answers a member the same when the transport refuses the message, and logs why', async () => {
		await saveOrg();
		await makeMember('nadia@riverbanktrust.org');
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		transport.answer = async () => ({
			ok: false,
			reason: 'connect_failed',
			detail: 'No route to smtp.example.org on port 587.',
			indeterminate: false
		});

		const answer = await post(typed('nadia@riverbanktrust.org'));

		expect(answer).toEqual({ sent: true });
		expect(sent).toEqual([]);
		const line = logged.mock.calls.flat().join(' ');
		expect(line).toContain('a reset link could not be sent');
		expect(line).toContain('No route to smtp.example.org on port 587.');
	});

	it('logs the reply code of a refused recipient, and never the address', async () => {
		await saveOrg();
		await makeMember('nadia@riverbanktrust.org');
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		transport.answer = async ({ to }) => ({
			ok: false,
			reason: 'rejected',
			detail: `Invalid RCPT TO: <${to}> 550 5.1.1 no such user`,
			indeterminate: false
		});

		await post(typed('nadia@riverbanktrust.org'));

		expect(logged.mock.calls).toEqual([['a reset link could not be sent:', 'rejected: 550 5.1.1']]);
	});

	it('answers a member the same when the transport throws, and logs the throw', async () => {
		await saveOrg();
		await makeMember('nadia@riverbanktrust.org');
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		transport.answer = async () => {
			throw new Error('the socket closed mid-greeting');
		};

		const answer = await post(typed('nadia@riverbanktrust.org'));

		expect(answer).toEqual({ sent: true });
		expect(sent).toEqual([]);
		expect(logged.mock.calls.flat().map(String).join(' ')).toContain(
			'the socket closed mid-greeting'
		);
	});

	/**
	 * a reset that fails is the deployment's fault and the log's to report. a member's request fails
	 * at the write and a stranger's at the read, and a page that waited to say so would be the same
	 * stopwatch as above — so both are answered as if it worked, and the cause is in the log once the
	 * work has run. a fork that skipped a migration is the case: no `auth_verification` table.
	 */
	it.each([
		['a member', 'nadia@riverbanktrust.org'],
		['an address nobody here has', 'stranger@example.org']
	])('answers %s the same when the reset fails, and logs why', async (_, email) => {
		await saveOrg();
		await makeMember('nadia@riverbanktrust.org');
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		await run(stmt('alter table auth_verification rename to auth_verification_away'));
		try {
			const answer = await post(typed(email));

			expect(answer).toEqual({ sent: true });
			expect(logged.mock.calls.flat().join(' ')).toContain('a password reset request failed');
			expect(sent).toEqual([]);
		} finally {
			await run(stmt('alter table auth_verification_away rename to auth_verification'));
			logged.mockRestore();
		}
	});

	it('refuses an empty box under the box, and mails nobody', async () => {
		await saveOrg();

		const answer = await refused(typed('   '));

		expect(answer.init?.status).toBe(400);
		expect(answer.data.form.result.error?.email?.[0]).toBe(MISSING);
		expect(sent).toEqual([]);
	});
});

/** the status a call answered or threw with — a refused write is thrown. */
async function statusOf(call: ReturnType<typeof post>): Promise<number | undefined> {
	try {
		const answer = await call;
		return 'data' in answer ? answer.init?.status : 200;
	} catch (thrown) {
		if (thrown instanceof Response) return thrown.status;
		throw thrown;
	}
}

describe('POST /forgot from a page on another origin', () => {
	// the browser writes `Sec-Fetch-Site` and a page's script cannot, so `same-site` is a page on the
	// organisation's own domain posting here ($lib/server/auth/gate.ts, `refuseWriteFromAnotherOrigin`).
	it('refuses a same-site post', async () => {
		expect(await statusOf(post(typed(''), { ip: '203.0.113.42', site: 'same-site' }))).toBe(403);
	});

	it.each([
		['from a page on this origin', 'same-origin'],
		['with no Sec-Fetch-Site at all', undefined]
	])('reaches the form %s', async (_, site) => {
		expect(await statusOf(post(typed(''), { ip: '203.0.113.43', site }))).toBe(400);
	});
});

// ---------------------------------------------------------------------------
// the bound on the write. the spec env holds a real `SIGN_IN_RATE_LIMITER`, so what is under test is
// the charge as it deploys rather than a description of it.

/** asks for a link until the limiter refuses, or fails loudly. */
async function untilRefused(ip: string): Promise<Refused> {
	for (let i = 0; i < 50; i++) {
		const answer = await post(typed('nadia@riverbanktrust.org'), { ip });
		if ('data' in answer && answer.init?.status === 429) return answer;
	}
	throw new Error(`50 reset requests from ${ip} and the limiter refused none of them`);
}

describe('the limit on POST /forgot', () => {
	/**
	 * charged before the body is read, because a request here mails whoever is named: unbounded,
	 * this form is a way to post somebody else's inbox from this deployment's own address.
	 */
	it('refuses a caller who has asked too often, before the body is read', async () => {
		await saveOrg();
		await makeMember('nadia@riverbanktrust.org');

		const refusal = await untilRefused('203.0.113.40');
		const mailedWhenRefused = sent.length;
		await post(typed('nadia@riverbanktrust.org'), { ip: '203.0.113.40' });

		expect(refusal.init?.status).toBe(429);
		expect(banner(refusal)).toBe(signInRateLimitMessage());
		// the form it answers with is built from the statement rather than from the request, so the
		// body was never read — and no message went either.
		expect(refusal.data.form.result.initialValue).toEqual({});
		expect(sent.length).toBe(mailedWhenRefused);
	});

	/**
	 * the same bucket the login spends, which is the whole point of `signInRateLimitKey` not moving
	 * with the path: a guesser who has spent the sign-in bucket cannot buy a fresh budget here, and
	 * somebody flooding this form cannot leave the login untouched.
	 */
	it('shares one bucket with the sign-in', async () => {
		await saveOrg();
		await makeMember('nadia@riverbanktrust.org');
		await untilRefused('203.0.113.41');
		const signInBody = new FormData();
		// a body the sign-in would otherwise serve, so what the 429 stands in front of is a real
		// attempt: the deployer's username in the identifier box, and the deployment's own password.
		signInBody.set('identifier', ADMIN_USERNAME);
		signInBody.set('password', PASSWORD);
		const request = new Request(`${ORIGIN}/login`, {
			method: 'POST',
			headers: new Headers({ origin: ORIGIN, [CLIENT_IP_HEADER]: '203.0.113.41' }),
			body: signInBody
		});

		const attempt = await signIn({
			request,
			url: new URL(request.url),
			params: {},
			pattern: '/login',
			context: requestContext({ env: DEPLOYED, deferred: createDeferredWork(), client })
		} as LoginRoute.ActionArgs);

		expect(attempt instanceof Response ? 0 : attempt.init?.status).toBe(429);
	});
});

describe('the limit on POST /forgot — a caller the edge did not attribute', () => {
	/**
	 * no address means no bucket to charge, and the bucket is the whole of what bounds this form
	 * mailing whoever it is told to. a member's address is the case that discriminates: refused with
	 * no message sent is a refusal made before the reset was requested, where a stranger's address
	 * would send nothing either way.
	 */
	it.each([
		['with no address header', null],
		['with a header that is not an address', 'not-an-address']
	])('refuses a request %s, before the body is read, and mails nobody', async (_, ip) => {
		await saveOrg();
		await makeMember('nadia@riverbanktrust.org');

		const answer = await refused(typed('nadia@riverbanktrust.org'), { ip });

		expect(answer.init?.status).toBe(403);
		expect(answer.data.form.result.initialValue).toEqual({});
		expect(sent).toEqual([]);
	});

	/**
	 * the person who can fix it is whoever runs the deployment, so the sentence carries the cause and
	 * who to tell — and nothing about the address typed, which was never read.
	 */
	it('says the deployment could not tell the visitor’s address, and who to tell', async () => {
		const answer = await refused(typed('nadia@riverbanktrust.org'), { ip: null });

		expect(banner(answer)).toMatch(/^A reset link could not be sent\./);
		// the only box on this page is an email address, so "your address" alone reads as that.
		expect(banner(answer)).toContain('your connection’s IP address');
		expect(banner(answer)).toContain('tell whoever set up this site');
	});

	/**
	 * and the other half, so the refusal above is about the missing address: one attributed address
	 * gets the member's link, and keeps getting one until its bucket is spent.
	 */
	it('mails an attributed caller the link, and charges every request to their address', async () => {
		await saveOrg();
		await makeMember('nadia@riverbanktrust.org');
		const statuses: number[] = [];
		for (let i = 0; i < 50 && statuses.at(-1) !== 429; i++) {
			const answer = await post(typed('nadia@riverbanktrust.org'), { ip: '203.0.113.60' });
			statuses.push('data' in answer ? (answer.init?.status ?? 200) : 200);
		}

		expect(statuses[0]).toBe(200);
		expect(statuses.at(-1)).toBe(429);
		expect(sent).toHaveLength(statuses.length - 1);
	});
});
