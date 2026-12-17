import type { Client } from '@libsql/client';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAuth, inviteMember, redeemInvitation } from '$lib/server/auth';
import { losesRoleBeforeWrite } from '$lib/server/auth/roles.testing';
import { UNMAPPED_ROLE } from '$lib/server/auth/unmapped-role.testing';
import { resolveAuthSecret } from '$lib/server/auth/signing-key';
import { STAFF_USER_ID } from '$lib/server/auth/staff-plugin';
import { createDb, type Db } from '$lib/server/db/client';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import * as layout from './_app';
import * as members from './_app.admin.members';
import { client, first, run, stmt } from '$lib/server/db/database.testing';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';

/** the deploy-time values a request reads, with none set and the spec limiters. */
const env = readEnv({}, specRateLimiters());

// the members screen's server half, against a real database.
//
// the chain is mounted rather than the loader called, which is ../route-request.testing.ts's
// pattern and is load-bearing on this screen twice over: the session gate is a `middleware` on
// ./_app.tsx, and who is signed in is what this screen's every decision turns on — a loader called
// on its own would run with nothing on the router context to read.
//
// the deployment is set up in every case below, because the layout above this screen refuses to
// serve any child while a set-up job is outstanding (./_app.tsx). `smtp` decides what the mail
// variables hold, which is the one deploy-time value this screen's own action spends.

/** the origin every request in this file arrives on. not loopback, so the cookie is `__Host-`. */
const ORIGIN = 'https://give.example';

/** the address this screen answers on. */
const SCREEN = '/admin/members';

/** the deployment's staff password, long enough for `readStaffCredential` to accept it. */
const PASSWORD = 'a-very-long-random-staff-password';

/** what a colleague chooses when they accept, long enough for better-auth to accept it. */
const MEMBER_PASSWORD = 'a-colleagues-own-password';

/**
 * a deployment whose mail settings this server could dial.
 *
 * `smtp.example.org` is a hostname `parseSmtpEndpoint` accepts, so a send gets as far as opening a
 * socket — which is why no case below sends with it.
 */
const MAIL_CONFIGURED = {
	SMTP_HOST: 'smtp.example.org',
	SMTP_USERNAME: 'apikey',
	SMTP_PASSWORD: 'mail-secret',
	MAIL_FROM: 'giving@example.org'
};

/**
 * the same four set, and a host this deployment refuses to reach.
 *
 * it is what a send that fails looks like without a socket: `parseSmtpEndpoint` refuses a
 * private-network host before anything is dialled ($lib/server/email/smtp-config.ts), so the
 * refused arm below is reached in the same millisecond as every other case.
 */
const MAIL_UNREACHABLE = { ...MAIL_CONFIGURED, SMTP_HOST: 'localhost' };

/** the two values that make a site hosted: the sponsor rail's (`sponsorApiKey` in payments/factory.ts). */
const HOSTED = {
	SPONSOR_API_KEY: 'spk_test',
	SPONSOR_EVENTS_SECRET: 'whsec_bm90YXJlYWxzZWNyZXQ='
};

function deployed(
	mail: Record<string, string> = MAIL_CONFIGURED,
	site: Record<string, string> = {}
) {
	return {
		...env,
		ADMIN_PASSWORD: PASSWORD,
		STRIPE_SECRET_KEY: 'sk_test_x',
		STRIPE_PUBLISHABLE_KEY: 'pk_test_x',
		...mail,
		...site
	} as unknown as Env;
}

let db: Db;
let request: RouteRequester;
let staffSession: string;

beforeAll(async () => {
	db = createDb(client);
	// the pathless layout carries no path of its own, which is what makes the gate cover a screen
	// without adding a segment to its address.
	request = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/members', module: members }
	]);
});

beforeEach(async () => {
	await run(stmt('delete from auth_member_invitation'));
	await run(stmt('delete from auth_session'));
	await run(stmt('delete from auth_user'));
	await run(stmt('delete from org_profile'));
	await finished();
	staffSession = await signInAsDeployer();
});

/**
 * the one row the five set-up jobs are read off, so this deployment reads as finished.
 *
 * the same shape ./login.db.spec.ts states, and for the same reason: a screen that is only
 * served behind the gate has to be tested on a deployment somebody finished setting up.
 */
async function finished(): Promise<void> {
	await run(
		stmt(`insert into org_profile (id, legal_name, tax_id, notification_email, created_at, updated_at)
		 values ('default', 'Riverbank Trust', '12-3456789', 'alerts@example.org', 0, 0)`)
	);
}

/** the deployer's session, as the `Cookie` header a browser would send back. */
async function signInAsDeployer(): Promise<string> {
	const auth = await authInstance();
	const { headers } = await auth.api.signInStaff({
		body: { password: PASSWORD },
		headers: new Headers({ origin: ORIGIN }),
		returnHeaders: true
	});
	return asCookieHeader(headers.getSetCookie());
}

/**
 * a colleague who accepted an invitation, and the session they hold.
 *
 * it goes through the real invite and the real redeem rather than writing the two rows, because
 * what the cases below turn on is the difference between that session and the deployer's — and a
 * hand-written `auth_user` row with no credential behind it is not the thing being told apart.
 */
async function signInAsMember(email: string): Promise<string> {
	const invited = await inviteMember(db, {
		email,
		now: new Date(),
		actor: STAFF_USER_ID,
		role: 'member'
	});
	if (!invited.ok) throw new Error(`the fixture could not invite ${email}: ${invited.reason}`);

	const redeemed = await redeemInvitation(db, await authInstance(), {
		token: invited.token,
		name: 'Nadia Hart',
		password: MEMBER_PASSWORD,
		headers: new Headers({ origin: ORIGIN }),
		now: new Date()
	});
	if (!redeemed.ok) throw new Error(`the fixture could not redeem ${email}: ${redeemed.reason}`);
	return asCookieHeader([...redeemed.cookies]);
}

async function authInstance() {
	const signingKey = await resolveAuthSecret(db, {});
	if (!signingKey.ok) throw new Error(signingKey.cause);
	return createAuth(
		db,
		{ ADMIN_PASSWORD: PASSWORD },
		{ secret: signingKey.secret, requestOrigin: ORIGIN }
	);
}

function asCookieHeader(setCookies: readonly string[]): string {
	const cookies = setCookies.map((value) => value.split(';', 1)[0]);
	expect(cookies.length).toBeGreaterThan(0);
	return cookies.join('; ');
}

/** a live invitation for one address, minted the way the screen mints it. */
async function invitationFor(email: string): Promise<string> {
	const invited = await inviteMember(db, {
		email,
		now: new Date(),
		actor: STAFF_USER_ID,
		role: 'member'
	});
	if (!invited.ok) throw new Error(`the fixture could not invite ${email}: ${invited.reason}`);
	return invited.token;
}

/** the loader's answer, as the screen's own data. */
async function visit(
	cookie: string,
	search = '',
	mail: Record<string, string> = MAIL_CONFIGURED
): Promise<{
	hosted: false;
	mayManage: boolean;
	members: Row[];
	sentTo: string | null;
	removing: Row | null;
}> {
	const response = await request(
		new Request(`${ORIGIN}${SCREEN}${search}`, { headers: { cookie } }),
		{
			env: deployed(mail)
		}
	);
	expect(response.status).toBe(200);
	return await response.json();
}

type Row = {
	id: string;
	email: string;
	name: string | null;
	invited: boolean;
	role: string;
};

/** a row on a hosted site, which says whether its role grants any permission. */
type HostedRow = Row & { elevated: boolean };

/** the loader's answer on a hosted site. */
async function visitHosted(
	cookie: string,
	search = ''
): Promise<{
	hosted: true;
	members: HostedRow[];
	canChangeRoles: boolean;
	lastAdminId: string | null;
	ownPassword: boolean;
	sentTo: string | null;
	removing: (HostedRow & { removable: boolean }) | null;
}> {
	const response = await request(
		new Request(`${ORIGIN}${SCREEN}${search}`, { headers: { cookie } }),
		{ env: deployed(MAIL_CONFIGURED, HOSTED) }
	);
	expect(response.status).toBe(200);
	return await response.json();
}

describe('GET /admin/members — who can sign in', () => {
	it('lists a colleague who accepted and an invitation still outstanding, by address', async () => {
		await signInAsMember('nadia@riverbanktrust.org');
		await invitationFor('sam@riverbanktrust.org');

		const screen = await visit(staffSession);

		expect(screen.members.map((m) => [m.email, m.name, m.invited])).toEqual([
			['nadia@riverbanktrust.org', 'Nadia Hart', false],
			['sam@riverbanktrust.org', null, true]
		]);
	});

	it('leaves the deployer off the list, which is the deployment rather than a member', async () => {
		const screen = await visit(staffSession);

		expect(screen.members).toEqual([]);
		expect(JSON.stringify(screen)).not.toContain(STAFF_USER_ID);
	});
});

describe('GET /admin/members — who may invite and remove', () => {
	it('is the deployer, who is offered both', async () => {
		const screen = await visit(staffSession);

		expect(screen.mayManage).toBe(true);
	});

	/**
	 * and a member sees the list and neither control. the decision is the route's own — a member is
	 * not offered the invite box and gets no remove column — and it is a screen-side reading of a
	 * refusal the action makes for itself.
	 */
	it('is not a member, who still sees the list', async () => {
		const memberSession = await signInAsMember('nadia@riverbanktrust.org');

		const screen = await visit(memberSession);

		expect(screen.mayManage).toBe(false);
		expect(screen.members.map((m) => m.email)).toEqual(['nadia@riverbanktrust.org']);
	});
});

describe('GET /admin/members — the row a removal is being confirmed for', () => {
	it('is the one the address names', async () => {
		await signInAsMember('nadia@riverbanktrust.org');
		const listed = await visit(staffSession);
		const row = listed.members[0];
		if (!row) throw new Error('the fixture listed no members');

		const screen = await visit(staffSession, `?confirm=${row.id}`);

		expect(screen.removing).toEqual(row);
	});

	it('is nothing for an id no row on this screen answers to', async () => {
		const screen = await visit(staffSession, '?confirm=0195-not-a-member');

		expect(screen.removing).toBeNull();
	});

	/** a member is never asked the question, because a member cannot press it. */
	it('is nothing for a member, whatever the address says', async () => {
		const memberSession = await signInAsMember('nadia@riverbanktrust.org');
		const listed = await visit(memberSession);
		const row = listed.members[0];
		if (!row) throw new Error('the fixture listed no members');

		const screen = await visit(memberSession, `?confirm=${row.id}`);

		expect(screen.removing).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// the two writes.

/** how many live invitations this deployment is holding, whatever address they are for. */
async function liveInvitations(): Promise<number> {
	const row = await first<{ n: number }>(
		stmt(
			`select count(*) as n from auth_member_invitation
		 where accepted_at is null and revoked_at is null and expires_at > ?`,
			Date.now()
		)
	);
	return row?.n ?? 0;
}

/** how many sessions this deployment is holding for one address. */
async function sessionsFor(email: string): Promise<number> {
	const row = await first<{ n: number }>(
		stmt(
			`select count(*) as n from auth_session s
		 join auth_user u on u.id = s.user_id where u.email = ?`,
			email
		)
	);
	return row?.n ?? 0;
}

function post(
	cookie: string,
	body: FormData,
	{
		search = '',
		mail = MAIL_CONFIGURED,
		hosted = false,
		through
	}: {
		search?: string;
		mail?: Record<string, string>;
		hosted?: boolean;
		through?: Client;
	} = {}
): Promise<Response> {
	return request(
		new Request(`${ORIGIN}${SCREEN}${search}`, {
			method: 'POST',
			headers: { cookie, origin: ORIGIN },
			body
		}),
		{ env: deployed(mail, hosted ? HOSTED : {}), ...(through ? { client: through } : {}) }
	);
}

function inviteBody(email: string): FormData {
	const body = new FormData();
	body.set('__form_id__', 'members-invite');
	body.set('email', email);
	return body;
}

function removeBody(id: string): FormData {
	const body = new FormData();
	body.set('__form_id__', 'members-remove');
	body.set('member_id', id);
	return body;
}

/** the form-level sentence a refusal carries, which is what a banner would render. */
async function formRefusal(response: Response): Promise<string | undefined> {
	const answer = (await response.json()) as {
		form: { result: { error?: Record<string, string[]> } };
	};
	return answer.form.result.error?.['']?.[0];
}

/** the sentence under the address box, off a rejection the screen would render. */
async function underTheBox(response: Response): Promise<string[] | undefined> {
	const answer = (await response.json()) as {
		form: { result: { error?: Record<string, string[]> } };
	};
	return answer.form.result.error?.email;
}

describe('POST /admin/members — inviting a colleague', () => {
	/**
	 * the whole of the send path, up to the message itself: the row is written, and the mail is
	 * handed to whatever transport this deployment is configured for. what cannot be asserted here
	 * is the message that went out — a route builds its provider from `platform.env` and there is
	 * no seam to hand it a recorder — so this case stops at the row, and ./join.db.spec.ts is
	 * where a minted token is carried through the link to a session.
	 */
	it('writes the invitation before the message goes, and leaves it when the message does not', async () => {
		const answer = await post(staffSession, inviteBody('sam@riverbanktrust.org'), {
			mail: MAIL_UNREACHABLE
		});

		expect(answer.status).toBe(500);
		expect(await underTheBox(answer)).toEqual([
			expect.stringContaining('In Settings, go to Mail and press Send test email')
		]);
		// the row survives the failure, which is what makes pressing again the whole repair.
		expect(await liveInvitations()).toBe(1);
	});

	it('refuses an address that can already sign in, under the box', async () => {
		await signInAsMember('nadia@riverbanktrust.org');

		const answer = await post(staffSession, inviteBody('nadia@riverbanktrust.org'));

		expect(answer.status).toBe(409);
		expect(await underTheBox(answer)).toEqual(['This address can already sign in here.']);
		expect(await liveInvitations()).toBe(0);
	});

	it('refuses a value that is not an address, under the same box', async () => {
		const answer = await post(staffSession, inviteBody('not-an-address'));

		expect(answer.status).toBe(400);
		expect(await underTheBox(answer)).toEqual([
			'This is not an email address an invitation could be sent to.'
		]);
		expect(await liveInvitations()).toBe(0);
	});

	it('refuses a blank box with the sentence an empty body gets', async () => {
		const blank = await post(staffSession, inviteBody(''));
		const empty = await post(
			staffSession,
			(() => {
				const body = new FormData();
				body.set('__form_id__', 'members-invite');
				return body;
			})()
		);

		expect(await underTheBox(blank)).toEqual(['required']);
		expect(await underTheBox(empty)).toEqual(['required']);
		expect(await liveInvitations()).toBe(0);
	});

	/** one address, one spelling — the row, the mail and the press's marker all take the stored one. */
	it('takes the address as it is stored, whatever case it was typed in', async () => {
		await post(staffSession, inviteBody('  SAM@Riverbanktrust.ORG  '), { mail: MAIL_UNREACHABLE });

		const screen = await visit(staffSession);

		expect(screen.members.map((m) => m.email)).toEqual(['sam@riverbanktrust.org']);
	});
});

describe('POST /admin/members — removing a colleague', () => {
	it('ends every session the colleague was holding', async () => {
		await signInAsMember('nadia@riverbanktrust.org');
		const listed = await visit(staffSession);
		const row = listed.members[0];
		if (!row) throw new Error('the fixture listed no members');
		expect(await sessionsFor('nadia@riverbanktrust.org')).toBe(1);

		const answer = await post(staffSession, removeBody(row.id), { search: `?confirm=${row.id}` });

		expect(answer.status).toBe(303);
		// back to the list without the question on the address, so the card closes on what it changed.
		expect(answer.headers.get('location')).toBe(SCREEN);
		expect(await sessionsFor('nadia@riverbanktrust.org')).toBe(0);
	});

	it('stops the link in an invitation nobody has accepted', async () => {
		await invitationFor('sam@riverbanktrust.org');
		const listed = await visit(staffSession);
		const row = listed.members[0];
		if (!row) throw new Error('the fixture listed no invitations');

		const answer = await post(staffSession, removeBody(row.id));

		expect(answer.status).toBe(303);
		expect(await liveInvitations()).toBe(0);
	});

	/** a second press of the same button, which is the ordinary way to name a row that has gone. */
	it('answers a row that is already gone the way it answers one it removed', async () => {
		const answer = await post(staffSession, removeBody('0195-nobody'));

		expect(answer.status).toBe(303);
		expect(answer.headers.get('location')).toBe(SCREEN);
	});

	/**
	 * a self-hosted site consults no one's role, so the deployer removes a row whatever its role —
	 * including the one admin who has joined, whom a hosted site would keep.
	 */
	it('removes an admin and an invitation to one', async () => {
		await signInAsMember('nadia@riverbanktrust.org');
		await makeAdmin('nadia@riverbanktrust.org');
		await invitationFor('sam@riverbanktrust.org');
		await run(stmt("update auth_member_invitation set role = 'admin'"));
		const listed = await visit(staffSession);

		for (const row of listed.members) {
			const answer = await post(staffSession, removeBody(row.id));
			expect(answer.status).toBe(303);
		}

		expect((await visit(staffSession)).members).toEqual([]);
	});

	/** a self-hosted site has no switch, so a body asking for an admin invites a member. */
	it('invites a member whatever the body asks', async () => {
		await post(staffSession, adminInviteBody('sam@riverbanktrust.org'), {
			mail: MAIL_UNREACHABLE
		});

		expect((await visit(staffSession)).members).toMatchObject([
			{ email: 'sam@riverbanktrust.org', role: 'member' }
		]);
	});

	/** the deployer is the deployment, and the id is refused by name rather than by the list. */
	it('refuses the deployer’s own row, which the list never showed', async () => {
		const answer = await post(staffSession, removeBody(STAFF_USER_ID));

		expect(answer.status).toBe(400);
		expect(await formRefusal(answer)).toContain('cannot be removed');
	});
});

describe('POST /admin/members — a press that is not the deployer’s', () => {
	it('is refused for invite and remove before the action acts', async () => {
		const memberSession = await signInAsMember('nadia@riverbanktrust.org');
		const listed = await visit(staffSession);
		const row = listed.members[0];
		if (!row) throw new Error('the fixture listed no members');

		const invited = await post(memberSession, inviteBody('sam@riverbanktrust.org'));
		const removed = await post(memberSession, removeBody(row.id));

		expect(invited.status).toBe(403);
		expect(removed.status).toBe(403);
		expect(await formRefusal(invited)).toContain('ADMIN_PASSWORD');
		// and neither press did anything.
		expect(await liveInvitations()).toBe(0);
		expect(await sessionsFor('nadia@riverbanktrust.org')).toBe(1);
	});
});

// ---------------------------------------------------------------------------
// a hosted site, where each member's role decides who may do what (`$lib/server/auth/roles.ts`).

/** makes one joined member an admin. */
async function makeAdmin(email: string): Promise<void> {
	await run(stmt("update auth_user set role = 'admin' where email = ?", email));
}

/** the id a row is listed under. */
async function idOf(email: string): Promise<string> {
	const row = (await visitHosted(staffSession)).members.find((m) => m.email === email);
	if (!row) throw new Error(`no row lists ${email}`);
	return row.id;
}

describe('GET /admin/members on a hosted site — who is an admin', () => {
	it('lists each row with its role and whether that role grants anything, says whether the viewer may change roles, and names the last admin', async () => {
		const nadia = await signInAsMember('nadia@riverbanktrust.org');
		await makeAdmin('nadia@riverbanktrust.org');
		await invitationFor('sam@riverbanktrust.org');

		const screen = await visitHosted(nadia);

		expect(screen.hosted).toBe(true);
		expect(screen.canChangeRoles).toBe(true);
		expect(screen.members.map((m) => [m.email, m.role, m.elevated])).toEqual([
			['nadia@riverbanktrust.org', 'admin', true],
			['sam@riverbanktrust.org', 'member', false]
		]);
		expect(screen.lastAdminId).toBe(await idOf('nadia@riverbanktrust.org'));
	});

	it('names no last admin while two members are admins, and offers either row for removal', async () => {
		const nadia = await signInAsMember('nadia@riverbanktrust.org');
		await signInAsSecondMember('wally@riverbanktrust.org');
		await makeAdmin('wally@riverbanktrust.org');
		const wallyId = await idOf('wally@riverbanktrust.org');
		const nadiaId = await idOf('nadia@riverbanktrust.org');

		const screen = await visitHosted(nadia);

		expect(screen.members.filter((m) => m.role === 'admin').map((m) => m.id)).toEqual([
			nadiaId,
			wallyId
		]);
		expect(screen.lastAdminId).toBeNull();
		expect((await visitHosted(nadia, `?confirm=${wallyId}`)).removing).toMatchObject({
			id: wallyId,
			removable: true
		});
		expect((await visitHosted(nadia, `?confirm=${nadiaId}`)).removing).toMatchObject({
			id: nadiaId,
			removable: true
		});
	});

	it('still names the one joined admin when an invitation to an admin sits beside them', async () => {
		const nadia = await signInAsMember('nadia@riverbanktrust.org');
		await invitationFor('priya@riverbanktrust.org');
		await run(stmt("update auth_member_invitation set role = 'admin'"));
		const nadiaId = await idOf('nadia@riverbanktrust.org');

		const screen = await visitHosted(nadia, `?confirm=${nadiaId}`);

		expect(screen.members.map((m) => [m.email, m.role, m.elevated])).toEqual([
			['nadia@riverbanktrust.org', 'admin', true],
			['priya@riverbanktrust.org', 'admin', true]
		]);
		expect(screen.lastAdminId).toBe(nadiaId);
		expect(screen.removing).toMatchObject({ id: nadiaId, removable: false });
	});

	// a member's password is theirs to change; the deployer's is `ADMIN_PASSWORD`, set in `.env`.
	it('offers a member their own password and the deployer none', async () => {
		const nadia = await signInAsMember('nadia@riverbanktrust.org');

		expect((await visitHosted(nadia)).ownPassword).toBe(true);
		expect((await visitHosted(staffSession)).ownPassword).toBe(false);
	});
});

function roleBody(id: string, admin: boolean): FormData {
	const body = new FormData();
	body.set('__form_id__', 'members-role');
	body.set('member_id', id);
	if (admin) body.set('admin', 'on');
	return body;
}

function adminInviteBody(email: string): FormData {
	const body = inviteBody(email);
	body.set('admin', 'on');
	return body;
}

/** a second colleague, joined, holding a session of their own. */
async function signInAsSecondMember(email: string): Promise<string> {
	const invited = await inviteMember(db, {
		email,
		now: new Date(),
		actor: STAFF_USER_ID,
		role: 'member'
	});
	if (!invited.ok) throw new Error(`the fixture could not invite ${email}: ${invited.reason}`);
	const redeemed = await redeemInvitation(db, await authInstance(), {
		token: invited.token,
		name: 'Wally Ng',
		password: MEMBER_PASSWORD,
		headers: new Headers({ origin: ORIGIN }),
		now: new Date()
	});
	if (!redeemed.ok) throw new Error(`the fixture could not redeem ${email}: ${redeemed.reason}`);
	return asCookieHeader([...redeemed.cookies]);
}

async function roleOf(email: string): Promise<string | undefined> {
	return (await visitHosted(staffSession)).members.find((m) => m.email === email)?.role;
}

/**
 * the site's first member, an admin by `redeemInvitation`'s rule ($lib/server/auth/invitations.ts),
 * so a colleague redeemed after them joins as a member.
 */
async function firstAdmin(): Promise<void> {
	await signInAsMember('ana@riverbanktrust.org');
}

describe('POST /admin/members on a hosted site — a role change on an invitation', () => {
	it('is refused with a 400 and writes nothing, whether the invitation is live or expired', async () => {
		const nadia = await signInAsMember('nadia@riverbanktrust.org');
		await invitationFor('sam@riverbanktrust.org');
		const id = await idOf('sam@riverbanktrust.org');
		const stored = async () =>
			(
				await client.execute({
					sql: 'select role from auth_member_invitation where id = ?',
					args: [id]
				})
			).rows.map((row) => row.role);

		const live = await post(nadia, roleBody(id, true), { hosted: true });
		expect(live.status).toBe(400);
		expect(await formRefusal(live)).toBeUndefined();
		expect(await stored()).toEqual(['member']);

		await run(
			stmt('update auth_member_invitation set expires_at = ? where id = ?', Date.now() - 1000, id)
		);
		const expired = await post(nadia, roleBody(id, true), { hosted: true });
		expect(expired.status).toBe(400);
		expect(await formRefusal(expired)).toBeUndefined();
		expect(await stored()).toEqual(['member']);
	});
});

describe('POST /admin/members on a hosted site — a member', () => {
	it('may invite a member and remove a row whose role grants nothing', async () => {
		await firstAdmin();
		const wally = await signInAsSecondMember('wally@riverbanktrust.org');
		await invitationFor('dana@riverbanktrust.org');

		const invited = await post(wally, inviteBody('sam@riverbanktrust.org'), {
			hosted: true,
			mail: MAIL_UNREACHABLE
		});
		const removed = await post(wally, removeBody(await idOf('dana@riverbanktrust.org')), {
			hosted: true
		});

		// the send failed, which is the mail and not the rules: the row was written.
		expect(invited.status).toBe(500);
		expect(removed.status).toBe(303);
		expect((await visitHosted(wally)).members.map((m) => m.email)).toEqual([
			'ana@riverbanktrust.org',
			'sam@riverbanktrust.org',
			'wally@riverbanktrust.org'
		]);
	});

	it('cannot make a member or an invitation an admin', async () => {
		await firstAdmin();
		const wally = await signInAsSecondMember('wally@riverbanktrust.org');
		await invitationFor('dana@riverbanktrust.org');

		for (const email of ['wally@riverbanktrust.org', 'dana@riverbanktrust.org']) {
			const id = await idOf(email);
			const answer = await post(wally, roleBody(id, true), { hosted: true });

			expect(answer.status).toBe(403);
			const reply = (await answer.json()) as {
				memberId: string;
				form: { result: { error?: Record<string, string[]> } };
			};
			expect(reply.memberId).toBe(id);
			expect(reply.form.result.error?.['']).toEqual(['Not saved. Only admins can do that.']);
			expect(await roleOf(email)).toBe('member');
		}
	});

	it('cannot invite an admin', async () => {
		await firstAdmin();
		const wally = await signInAsSecondMember('wally@riverbanktrust.org');

		const answer = await post(wally, adminInviteBody('sam@riverbanktrust.org'), { hosted: true });

		expect(answer.status).toBe(403);
		expect(await underTheBox(answer)).toEqual(['Not saved. Only admins can do that.']);
		expect(await liveInvitations()).toBe(0);
	});

	it('cannot remove an admin or an invitation to one', async () => {
		await firstAdmin();
		const wally = await signInAsSecondMember('wally@riverbanktrust.org');
		await invitationFor('priya@riverbanktrust.org');
		await run(stmt("update auth_member_invitation set role = 'admin'"));

		for (const email of ['ana@riverbanktrust.org', 'priya@riverbanktrust.org']) {
			const answer = await post(wally, removeBody(await idOf(email)), { hosted: true });

			expect(answer.status).toBe(403);
			expect(await formRefusal(answer)).toBe('Not saved. Only admins can do that.');
		}
		expect((await visitHosted(wally)).members).toHaveLength(3);
	});

	it('is told an admin’s row is not one it may remove', async () => {
		await firstAdmin();
		const wally = await signInAsSecondMember('wally@riverbanktrust.org');
		const anaId = await idOf('ana@riverbanktrust.org');

		const screen = await visitHosted(wally, `?confirm=${anaId}`);

		expect(screen.canChangeRoles).toBe(false);
		expect(screen.removing).toMatchObject({ id: anaId, removable: false });
	});

	it('is told a member’s row is one it may remove', async () => {
		await firstAdmin();
		await signInAsMember('nadia@riverbanktrust.org');
		const wally = await signInAsSecondMember('wally@riverbanktrust.org');
		const nadiaId = await idOf('nadia@riverbanktrust.org');

		const screen = await visitHosted(wally, `?confirm=${nadiaId}`);

		expect(screen.removing).toMatchObject({ id: nadiaId, removable: true });
	});

	/** the deployer's session holds no role that grants anything on a hosted site. */
	it('includes the deployer’s session', async () => {
		await firstAdmin();
		await signInAsMember('nadia@riverbanktrust.org');
		const anaId = await idOf('ana@riverbanktrust.org');

		const promoted = await post(
			staffSession,
			roleBody(await idOf('nadia@riverbanktrust.org'), true),
			{ hosted: true }
		);
		const screen = await visitHosted(staffSession, `?confirm=${anaId}`);

		expect(promoted.status).toBe(403);
		expect(await roleOf('nadia@riverbanktrust.org')).toBe('member');
		expect(screen.canChangeRoles).toBe(false);
		expect(screen.removing).toMatchObject({ id: anaId, removable: false });
	});
});

describe('POST /admin/members on a hosted site — an admin', () => {
	it('makes another member an admin, and the answer names the row', async () => {
		const nadia = await signInAsMember('nadia@riverbanktrust.org');
		await signInAsSecondMember('wally@riverbanktrust.org');
		const wallyId = await idOf('wally@riverbanktrust.org');

		const answer = await post(nadia, roleBody(wallyId, true), { hosted: true });

		expect(answer.status).toBe(200);
		expect(await answer.json()).toEqual({ roleSet: { memberId: wallyId, role: 'admin' } });
		expect(await roleOf('wally@riverbanktrust.org')).toBe('admin');
	});

	it('makes another admin a member when the box is absent', async () => {
		const nadia = await signInAsMember('nadia@riverbanktrust.org');
		await signInAsSecondMember('wally@riverbanktrust.org');
		await makeAdmin('wally@riverbanktrust.org');
		const wallyId = await idOf('wally@riverbanktrust.org');

		const answer = await post(nadia, roleBody(wallyId, false), { hosted: true });

		expect(await answer.json()).toEqual({ roleSet: { memberId: wallyId, role: 'member' } });
		expect(await roleOf('wally@riverbanktrust.org')).toBe('member');
	});

	it('invites an admin, which the list shows, and omits Settings > Mail on a hosted send failure', async () => {
		const nadia = await signInAsMember('nadia@riverbanktrust.org');

		const answer = await post(nadia, adminInviteBody('priya@riverbanktrust.org'), {
			hosted: true,
			mail: MAIL_UNREACHABLE
		});

		expect(answer.status).toBe(500);
		expect(await underTheBox(answer)).toEqual([
			'The invitation could not be sent. Try sending it again in a moment.'
		]);
		const priya = (await visitHosted(nadia)).members.find(
			(m) => m.email === 'priya@riverbanktrust.org'
		);
		expect(priya).toMatchObject({ invited: true, role: 'admin' });
	});

	it('cannot make the last joined admin a member, even with an invitation to an admin pending', async () => {
		const nadia = await signInAsMember('nadia@riverbanktrust.org');
		await invitationFor('priya@riverbanktrust.org');
		await run(stmt("update auth_member_invitation set role = 'admin'"));
		const nadiaId = await idOf('nadia@riverbanktrust.org');

		const answer = await post(nadia, roleBody(nadiaId, false), { hosted: true });

		expect(answer.status).toBe(409);
		expect(await formRefusal(answer)).toBe(
			"You're the only admin. Promote someone who has joined to admin before you turn this off."
		);
		expect(await roleOf('nadia@riverbanktrust.org')).toBe('admin');
	});

	it('cannot remove the last joined admin, even with an invitation to an admin pending', async () => {
		const nadia = await signInAsMember('nadia@riverbanktrust.org');
		await invitationFor('priya@riverbanktrust.org');
		await run(stmt("update auth_member_invitation set role = 'admin'"));
		const nadiaId = await idOf('nadia@riverbanktrust.org');

		const answer = await post(nadia, removeBody(nadiaId), {
			hosted: true,
			search: `?confirm=${nadiaId}`
		});

		expect(answer.status).toBe(409);
		expect(await formRefusal(answer)).toBe(
			"You're the only admin. Promote someone who has joined to admin before you remove yourself."
		);
		expect(await sessionsFor('nadia@riverbanktrust.org')).toBe(1);
		// the revalidated read still names the asked row, so the card that asked can say why.
		expect((await visitHosted(nadia, `?confirm=${nadiaId}`)).removing).toMatchObject({
			id: nadiaId,
			removable: false
		});
	});

	it('is refused once it is no longer an admin, though the screen it pressed on was an admin’s', async () => {
		const nadia = await signInAsMember('nadia@riverbanktrust.org');
		await signInAsSecondMember('wally@riverbanktrust.org');
		await makeAdmin('wally@riverbanktrust.org');
		const wallyId = await idOf('wally@riverbanktrust.org');
		// demoted before the press: the action re-asks, so this is `not-admin`, worded as for any
		// member. demoted between the action's read and its write is the next case.
		await run(
			stmt("update auth_user set role = 'member' where email = ?", 'nadia@riverbanktrust.org')
		);

		const answer = await post(nadia, roleBody(wallyId, false), { hosted: true });

		expect(answer.status).toBe(403);
		expect(await formRefusal(answer)).toBe('Not saved. Only admins can do that.');
		expect(await roleOf('wally@riverbanktrust.org')).toBe('admin');
	});
});

describe('POST /admin/members on a hosted site — demoted mid-press', () => {
	it('refuses an invitation to an admin in the lost-admin wording, and writes none', async () => {
		const nadia = await signInAsMember('nadia@riverbanktrust.org');
		const nadiaId = await idOf('nadia@riverbanktrust.org');

		const answer = await post(nadia, adminInviteBody('priya@riverbanktrust.org'), {
			hosted: true,
			through: losesRoleBeforeWrite(client, nadiaId)
		});

		expect(answer.status).toBe(403);
		expect(await underTheBox(answer)).toEqual(['Not saved. You are no longer an admin.']);
		expect(await liveInvitations()).toBe(0);
		expect(await roleOf('nadia@riverbanktrust.org')).toBe('member');
	});
});

// the role map is the only place a permission is granted (`ROLES` in $lib/server/auth/roles.ts),
// so a joined member whose stored role it does not name holds nothing, whatever the column says.
describe('a member on a hosted site whose stored role the map does not name', () => {
	/** ana, the site's admin, and kim, joined as a member and then stored under a role the map lacks. */
	async function anaAndUnmappedKim(): Promise<{ ana: string; kim: string; anaId: string }> {
		const ana = await signInAsMember('ana@riverbanktrust.org');
		const kim = await signInAsSecondMember('kim@riverbanktrust.org');
		await run(
			stmt('update auth_user set role = ? where email = ?', UNMAPPED_ROLE, 'kim@riverbanktrust.org')
		);
		return { ana, kim, anaId: await idOf('ana@riverbanktrust.org') };
	}

	it('sees no control to change roles, and the row reads as granting nothing', async () => {
		const { ana, kim } = await anaAndUnmappedKim();

		const asKim = await visitHosted(kim);
		const asAna = await visitHosted(ana);

		expect(asAna.canChangeRoles).toBe(true);
		expect(asKim.canChangeRoles).toBe(false);
		expect(asKim.members.map((m) => [m.email, m.role, m.elevated])).toEqual([
			['ana@riverbanktrust.org', 'admin', true],
			['kim@riverbanktrust.org', UNMAPPED_ROLE, false]
		]);
	});

	it('does not count toward the admins, so the one real admin is still the last', async () => {
		const { kim, anaId } = await anaAndUnmappedKim();

		const screen = await visitHosted(kim, `?confirm=${anaId}`);

		expect(screen.lastAdminId).toBe(anaId);
		expect(screen.removing).toMatchObject({ id: anaId, removable: false });
	});

	it('is refused a role change and an invitation to an admin', async () => {
		const { kim } = await anaAndUnmappedKim();
		const kimId = await idOf('kim@riverbanktrust.org');

		const promoted = await post(kim, roleBody(kimId, true), { hosted: true });
		const invited = await post(kim, adminInviteBody('sam@riverbanktrust.org'), { hosted: true });

		expect(promoted.status).toBe(403);
		expect(await formRefusal(promoted)).toBe('Not saved. Only admins can do that.');
		expect(invited.status).toBe(403);
		expect(await underTheBox(invited)).toEqual(['Not saved. Only admins can do that.']);
		expect(await roleOf('kim@riverbanktrust.org')).toBe(UNMAPPED_ROLE);
		expect(await liveInvitations()).toBe(0);
	});
});

describe('POST /admin/members on a hosted site — the address', () => {
	it('refuses a value that is not an address in the hosted wording', async () => {
		const wally = await signInAsSecondMember('wally@riverbanktrust.org');

		const answer = await post(wally, inviteBody('not-an-address'), { hosted: true });

		expect(answer.status).toBe(400);
		expect(await underTheBox(answer)).toEqual(['This isn’t a valid email address.']);
	});
});
