import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '$lib/server/db/client';
import {
	authAccount,
	authMemberInvitation,
	authSession,
	authUser
} from '$lib/server/db/auth-schema';
import type { Auth } from './index';
import { createAuth } from './index';
import {
	inviteMember,
	MEMBER_PASSWORD_MIN_LENGTH,
	prepareInvitation,
	redeemInvitation,
	revokeInvitation
} from './invitations';
import { hasPermission, refusalAfter } from './roles';
import { losesRoleBeforeWrite } from './roles.testing';
import { UNMAPPED_ROLE } from './unmapped-role.testing';
import {
	changeMemberPassword,
	listJoinedMemberEmails,
	listMembers,
	removeMember,
	requestPasswordReset,
	resetMemberPassword,
	setRole,
	signInMember
} from './members';
import { resolveAuthSecret } from './signing-key';
import { STAFF_USER_EMAIL, STAFF_USER_ID } from './staff-plugin';
import { client, run, stmt } from '$lib/server/db/database.testing';

// a db spec for the reason ./invitations.db.spec.ts is one, and for one more: what
// "removed" means here is a cascade the database performs, and a stand-in that deleted the rows itself would
// prove nothing about the schema that ships.

const ORIGIN = 'https://give.example';
const PASSWORD = 'a-long-enough-member-password';
/** what a colleague changes it to, also long enough for better-auth to accept it. */
const NEW_PASSWORD = 'a-different-long-enough-password';
/** the deployment's staff password, long enough for `readStaffCredential` to accept it. */
const STAFF_PASSWORD = 'a-long-enough-password';
const NOW = new Date('2026-02-01T12:00:00.000Z');

let db: Db;
let auth: Auth;
/** every reset link the instance under test handed to its mailer, in order. */
let sent: { email: string; token: string }[];

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await run(stmt('delete from auth_verification'));
	await run(stmt('delete from auth_member_invitation'));
	await run(stmt('delete from auth_session'));
	await run(stmt('delete from auth_account'));
	await run(stmt('delete from auth_user'));

	const signingKey = await resolveAuthSecret(db, {});
	if (!signingKey.ok) throw new Error(signingKey.cause);
	sent = [];
	auth = createAuth(
		db,
		{ ADMIN_PASSWORD: STAFF_PASSWORD },
		{
			secret: signingKey.secret,
			requestOrigin: ORIGIN,
			passwordReset: {
				send: async (input) => {
					sent.push(input);
				}
			}
		}
	);
});

/** a colleague who has accepted, as the `auth_user` id their session points at. */
async function member(email: string, name = 'Priya'): Promise<string> {
	const invited = await inviteMember(db, {
		email,
		now: NOW,
		actor: STAFF_USER_ID,
		role: 'member'
	});
	if (!invited.ok) throw new Error(`expected an invitation, got ${invited.reason}`);

	const redeemed = await redeemInvitation(db, auth, {
		token: invited.token,
		name,
		password: PASSWORD,
		headers: new Headers({ origin: ORIGIN }),
		now: NOW
	});
	if (!redeemed.ok) throw new Error(`expected a member, got ${redeemed.reason}`);
	return redeemed.user.id;
}

/** a colleague who accepted an invitation to an admin, as their `auth_user` id. */
async function admin(email: string, name = 'Priya'): Promise<string> {
	const prepared = await prepareInvitation(db, {
		email,
		now: NOW,
		invitedBy: null,
		role: 'admin'
	});
	if (!prepared.ok) throw new Error(`expected an invitation, got ${prepared.reason}`);
	await db.batch(prepared.statements);

	const redeemed = await redeemInvitation(db, auth, {
		token: prepared.token,
		name,
		password: PASSWORD,
		headers: new Headers({ origin: ORIGIN }),
		now: NOW
	});
	if (!redeemed.ok) throw new Error(`expected a member, got ${redeemed.reason}`);
	return redeemed.user.id;
}

/** the id of the open invitation at one address. */
async function invitationAt(email: string): Promise<string> {
	const [row] = await db
		.select({ id: authMemberInvitation.id })
		.from(authMemberInvitation)
		.where(eq(authMemberInvitation.email, email));
	if (!row) throw new Error(`no invitation at ${email}`);
	return row.id;
}

async function authUserCount(): Promise<number> {
	return (await db.select({ id: authUser.id }).from(authUser)).length;
}

/** every invitation row for one address, revoked or not. */
function invitationRows(email: string) {
	return db.select().from(authMemberInvitation).where(eq(authMemberInvitation.email, email));
}

/** each listed row's address and role, which is what every role write changes. */
async function roleList() {
	return (await listMembers(db, NOW)).map(({ email, role }) => ({ email, role }));
}

/** the reset link a member is mailed when they ask for one, once the background has settled. */
async function resetLinkFor(email: string): Promise<string> {
	const tasks: Promise<void>[] = [];
	requestPasswordReset(auth, { email }, (task) => {
		tasks.push(task);
	});
	await Promise.all(tasks);
	const token = sent.at(-1)?.token;
	if (token === undefined) throw new Error('no reset link was sent');
	return token;
}

/** the `Cookie` header a browser would send back, from what a sign-in set. */
function cookieHeader(cookies: readonly string[]): string {
	return cookies.map((value) => value.split(';', 1)[0]).join('; ');
}

/** a member's live session, as the `Cookie` header their next request would carry. */
async function sessionOf(email: string, password: string): Promise<string> {
	const signedIn = await signInMember(auth, {
		email,
		password,
		headers: new Headers({ origin: ORIGIN })
	});
	if (!signedIn.ok) throw new Error(`expected a session, got ${signedIn.reason}`);
	return cookieHeader(signedIn.cookies);
}

describe('listMembers', () => {
	it('is empty on a deployment nobody has invited anybody to', async () => {
		expect(await listMembers(db, NOW)).toEqual([]);
	});

	/**
	 * the deployer is the deployment, not a member: their row has no password in the database and
	 * cannot be removed, so a line for it in a list of removable people is a press to refuse
	 * rather than a row to draw.
	 */
	it('leaves the deployer off the list', async () => {
		await db.insert(authUser).values({
			id: STAFF_USER_ID,
			name: 'Staff',
			email: STAFF_USER_EMAIL,
			emailVerified: true,
			createdAt: NOW,
			updatedAt: NOW
		});

		expect(await listMembers(db, NOW)).toEqual([]);
	});

	it('carries accepted colleagues and outstanding invitations in one list, by address', async () => {
		await member('priya@example.org', 'Priya');
		await inviteMember(db, {
			email: 'ana@example.org',
			now: NOW,
			actor: STAFF_USER_ID,
			role: 'member'
		});

		expect(await listMembers(db, NOW)).toEqual([
			{
				id: expect.any(String),
				email: 'ana@example.org',
				name: null,
				invited: true,
				role: 'member'
			},
			{
				id: expect.any(String),
				email: 'priya@example.org',
				name: 'Priya',
				invited: false,
				// the site's first member is an admin whatever the invitation carried.
				role: 'admin'
			}
		]);
	});

	/**
	 * an invitation the redeem would refuse is not on the list, which is what makes the two agree:
	 * an operator looking at a pending line can tell the colleague the link still works.
	 */
	it('drops an invitation that has run out', async () => {
		const invited = await inviteMember(db, {
			email: 'ana@example.org',
			now: NOW,
			actor: STAFF_USER_ID,
			role: 'member'
		});
		if (!invited.ok) throw new Error('expected an invitation');

		expect(await listMembers(db, invited.expiresAt)).toEqual([]);
	});

	// an accepted invitation is not a second line: the `auth_user` row it became carries the
	// address already.
	it('does not list an invitation beside the member it became', async () => {
		await member('priya@example.org');

		const list = await listMembers(db, NOW);
		expect(list).toHaveLength(1);
		expect(list[0]?.invited).toBe(false);
	});
});

describe('listJoinedMemberEmails', () => {
	it('returns empty when no members have joined', async () => {
		expect(await listJoinedMemberEmails(db)).toEqual([]);
	});

	it('returns joined member emails sorted ascending and excludes deployer and pending invitations', async () => {
		await db.insert(authUser).values({
			id: STAFF_USER_ID,
			name: 'Staff',
			email: STAFF_USER_EMAIL,
			emailVerified: true,
			createdAt: NOW,
			updatedAt: NOW
		});
		await member('zoe@example.org', 'Zoe');
		await member('amara@example.org', 'Amara');
		await inviteMember(db, {
			email: 'pending@example.org',
			now: NOW,
			actor: STAFF_USER_ID,
			role: 'member'
		});

		expect(await listJoinedMemberEmails(db)).toEqual(['amara@example.org', 'zoe@example.org']);
	});
});

describe('removeMember', () => {
	it('deletes the member, their credential and every session they held', async () => {
		// an admin first, so priya joins as a member and the deployer may remove her.
		await admin('ana@example.org', 'Ana');
		const id = await member('priya@example.org');
		const signedIn = await signInMember(auth, {
			email: 'priya@example.org',
			password: PASSWORD,
			headers: new Headers({ origin: ORIGIN })
		});
		if (!signedIn.ok) throw new Error(`expected a session, got ${signedIn.reason}`);
		const cookie = cookieHeader(signedIn.cookies);
		expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).not.toBeNull();

		expect(await removeMember(db, { id, actor: STAFF_USER_ID, now: NOW })).toEqual({
			ok: true,
			removed: 'member'
		});

		expect(await db.select().from(authUser).where(eq(authUser.id, id))).toEqual([]);
		// both by cascade, which is a clause in a hand-edited migration and therefore worth
		// asserting rather than assuming (CONTRIBUTING.md → Migrations).
		expect(await db.select().from(authAccount).where(eq(authAccount.userId, id))).toEqual([]);
		expect(await db.select().from(authSession).where(eq(authSession.userId, id))).toEqual([]);

		// the cookie they are still holding resolves nothing on the next request, which is what
		// `session.cookieCache` being off buys.
		expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).toBeNull();
	});

	/**
	 * a member can still hold a live link: a redeem that wrote the account and never reached its
	 * stamp leaves one behind (./invitations.ts). removing them has to end it, or the link makes
	 * the account again until it expires — and it has to end that one alone.
	 */
	it('revokes a live invitation at the removed member’s address and no other', async () => {
		const invited = await inviteMember(db, {
			email: 'priya@example.org',
			now: NOW,
			actor: STAFF_USER_ID,
			role: 'member'
		});
		if (!invited.ok) throw new Error('expected an invitation');
		const colleague = await inviteMember(db, {
			email: 'ana@example.org',
			now: NOW,
			actor: STAFF_USER_ID,
			role: 'member'
		});
		if (!colleague.ok) throw new Error('expected an invitation');
		const id = '019fb1c4-0000-7000-8000-00000000dead';
		await db.insert(authUser).values({
			id,
			name: 'Priya',
			email: 'priya@example.org',
			emailVerified: true,
			createdAt: NOW,
			updatedAt: NOW
		});

		expect(await removeMember(db, { id, actor: STAFF_USER_ID, now: NOW })).toEqual({
			ok: true,
			removed: 'member'
		});

		const redeemed = await redeemInvitation(db, auth, {
			token: invited.token,
			name: 'Priya',
			password: PASSWORD,
			headers: new Headers({ origin: ORIGIN }),
			now: NOW
		});
		expect(redeemed).toEqual({ ok: false, reason: 'link' });
		expect(await db.select().from(authUser)).toEqual([]);

		expect(
			await redeemInvitation(db, auth, {
				token: colleague.token,
				name: 'Ana',
				password: PASSWORD,
				headers: new Headers({ origin: ORIGIN }),
				now: NOW
			})
		).toMatchObject({ ok: true, user: { email: 'ana@example.org' } });
	});

	/**
	 * a link mailed before the removal is one more way back to an account that is gone. it answers
	 * as any dead link does, rather than as a deployment fault.
	 */
	it('ends a reset link the removed member was mailed', async () => {
		await admin('ana@example.org', 'Ana');
		const id = await member('priya@example.org');
		const token = await resetLinkFor('priya@example.org');

		expect(await removeMember(db, { id, actor: STAFF_USER_ID, now: NOW })).toEqual({
			ok: true,
			removed: 'member'
		});

		expect(await resetMemberPassword(auth, { token, newPassword: NEW_PASSWORD })).toEqual({
			ok: false,
			reason: 'link'
		});
	});

	it('revokes a pending invitation instead of deleting a member', async () => {
		const invited = await inviteMember(db, {
			email: 'ana@example.org',
			now: NOW,
			actor: STAFF_USER_ID,
			role: 'member'
		});
		if (!invited.ok) throw new Error('expected an invitation');
		const [row] = await db
			.select()
			.from(authMemberInvitation)
			.where(eq(authMemberInvitation.email, 'ana@example.org'));
		if (!row) throw new Error('no invitation row');

		expect(await removeMember(db, { id: row.id, actor: STAFF_USER_ID, now: NOW })).toEqual({
			ok: true,
			removed: 'invitation'
		});
		expect(await listMembers(db, NOW)).toEqual([]);
	});

	/**
	 * by name and not only by absence from the list. the id arrives in a form body, so a caller
	 * can post one the list never showed.
	 */
	it('refuses the deployer’s row', async () => {
		await db.insert(authUser).values({
			id: STAFF_USER_ID,
			name: 'Staff',
			email: STAFF_USER_EMAIL,
			emailVerified: true,
			createdAt: NOW,
			updatedAt: NOW
		});

		expect(await removeMember(db, { id: STAFF_USER_ID, actor: STAFF_USER_ID, now: NOW })).toEqual({
			ok: false,
			reason: 'staff'
		});
		expect(await db.select().from(authUser).where(eq(authUser.id, STAFF_USER_ID))).toHaveLength(1);
	});

	it('answers unknown for an id that is neither', async () => {
		expect(
			await removeMember(db, {
				id: '019fb1c4-0000-7000-8000-000000000000',
				actor: STAFF_USER_ID,
				now: NOW
			})
		).toEqual({ ok: false, reason: 'unknown' });
	});
});

describe('signInMember', () => {
	it('mints a session the gate resolves', async () => {
		await member('priya@example.org');

		const result = await signInMember(auth, {
			email: 'priya@example.org',
			password: PASSWORD,
			headers: new Headers({ origin: ORIGIN })
		});

		expect(result).toMatchObject({ ok: true });
		if (!result.ok) return;
		const session = await auth.api.getSession({
			headers: new Headers({ cookie: cookieHeader(result.cookies) })
		});
		expect(session?.user.email).toBe('priya@example.org');
	});

	// better-auth lower-cases on every lookup, and the invitation stored the address lower-cased,
	// so a colleague typing their address the way their mail client shows it still gets in.
	it('does not care how the address was capitalised', async () => {
		await member('priya@example.org');

		expect(
			await signInMember(auth, {
				email: 'Priya@Example.ORG',
				password: PASSWORD,
				headers: new Headers({ origin: ORIGIN })
			})
		).toMatchObject({ ok: true });
	});

	/**
	 * one refusal for both, which is what stops this form being a way to ask whether a given
	 * person works here.
	 */
	it('answers a wrong password and an unknown address the same way', async () => {
		await member('priya@example.org');

		expect(
			await signInMember(auth, {
				email: 'priya@example.org',
				password: 'not-the-right-password',
				headers: new Headers({ origin: ORIGIN })
			})
		).toEqual({ ok: false, reason: 'credential' });

		expect(
			await signInMember(auth, {
				email: 'nobody@example.org',
				password: PASSWORD,
				headers: new Headers({ origin: ORIGIN })
			})
		).toEqual({ ok: false, reason: 'credential' });
	});

	/**
	 * the deployer has no `auth_account` row — `ADMIN_PASSWORD` is a deploy-time var and
	 * nothing hashes it (./credential.ts) — so their identifier is refused here whatever is
	 * typed, and `signInStaff` stays the only way that credential works.
	 */
	it('refuses the deployer’s credential, which is not a member credential', async () => {
		await auth.api.signInStaff({
			body: { password: STAFF_PASSWORD },
			headers: new Headers({ origin: ORIGIN })
		});

		expect(
			await signInMember(auth, {
				email: STAFF_USER_EMAIL,
				password: STAFF_PASSWORD,
				headers: new Headers({ origin: ORIGIN })
			})
		).toEqual({ ok: false, reason: 'credential' });
	});

	// the staff way in is untouched by any of this, and a member existing does not change it.
	it('leaves the deployer’s own sign-in working', async () => {
		await member('priya@example.org');

		const { headers } = await auth.api.signInStaff({
			body: { password: STAFF_PASSWORD },
			headers: new Headers({ origin: ORIGIN }),
			returnHeaders: true
		});
		const session = await auth.api.getSession({
			headers: new Headers({ cookie: cookieHeader(headers.getSetCookie()) })
		});
		expect(session?.user.id).toBe(STAFF_USER_ID);
	});
});

describe('changeMemberPassword', () => {
	it('swaps which password signs in', async () => {
		await member('priya@example.org');
		const cookie = await sessionOf('priya@example.org', PASSWORD);

		const changed = await changeMemberPassword(db, auth, {
			currentPassword: PASSWORD,
			newPassword: NEW_PASSWORD,
			headers: new Headers({ origin: ORIGIN, cookie })
		});

		expect(changed).toMatchObject({ ok: true });
		expect(
			await signInMember(auth, {
				email: 'priya@example.org',
				password: PASSWORD,
				headers: new Headers({ origin: ORIGIN })
			})
		).toEqual({ ok: false, reason: 'credential' });
		expect(
			await signInMember(auth, {
				email: 'priya@example.org',
				password: NEW_PASSWORD,
				headers: new Headers({ origin: ORIGIN })
			})
		).toMatchObject({ ok: true });
	});

	it('refuses a wrong current password and leaves the old one working', async () => {
		await member('priya@example.org');
		const cookie = await sessionOf('priya@example.org', PASSWORD);

		expect(
			await changeMemberPassword(db, auth, {
				currentPassword: 'not-the-right-password',
				newPassword: NEW_PASSWORD,
				headers: new Headers({ origin: ORIGIN, cookie })
			})
		).toEqual({ ok: false, reason: 'current' });

		expect(
			await signInMember(auth, {
				email: 'priya@example.org',
				password: PASSWORD,
				headers: new Headers({ origin: ORIGIN })
			})
		).toMatchObject({ ok: true });
	});

	/**
	 * the minimum the redeem screen states is the minimum here too, because it is one number
	 * (`MEMBER_PASSWORD_MIN_LENGTH`) and better-auth is configured with it once.
	 */
	it('refuses a new password shorter than the minimum', async () => {
		await member('priya@example.org');
		const cookie = await sessionOf('priya@example.org', PASSWORD);

		expect(
			await changeMemberPassword(db, auth, {
				currentPassword: PASSWORD,
				newPassword: 'x'.repeat(MEMBER_PASSWORD_MIN_LENGTH - 1),
				headers: new Headers({ origin: ORIGIN, cookie })
			})
		).toEqual({ ok: false, reason: 'password' });
	});

	/**
	 * the whole of what `revokeOtherSessions` buys, and why the cookies come back: better-auth
	 * deletes every session the member held — the one that made the change included — and mints a
	 * replacement, so a caller that dropped the returned `set-cookie` would sign the member out of
	 * the browser they are looking at.
	 */
	it('ends the member’s other sessions and carries the current one on', async () => {
		await member('priya@example.org');
		const other = await sessionOf('priya@example.org', PASSWORD);
		const cookie = await sessionOf('priya@example.org', PASSWORD);

		const changed = await changeMemberPassword(db, auth, {
			currentPassword: PASSWORD,
			newPassword: NEW_PASSWORD,
			headers: new Headers({ origin: ORIGIN, cookie })
		});
		if (!changed.ok) throw new Error(`expected a change, got ${changed.reason}`);

		expect(await auth.api.getSession({ headers: new Headers({ cookie: other }) })).toBeNull();
		const session = await auth.api.getSession({
			headers: new Headers({ cookie: cookieHeader(changed.cookies) })
		});
		expect(session?.user.email).toBe('priya@example.org');
	});

	/**
	 * the deployer holds a session like anybody's but no credential in the database, so this is the
	 * screen's own refusal rather than a wrong password: their password is a deploy-time var and
	 * the console is where it is changed (./credential.ts).
	 */
	it('refuses the deployer, whose password is not a row', async () => {
		const { headers } = await auth.api.signInStaff({
			body: { password: STAFF_PASSWORD },
			headers: new Headers({ origin: ORIGIN }),
			returnHeaders: true
		});
		const cookie = cookieHeader(headers.getSetCookie());

		expect(
			await changeMemberPassword(db, auth, {
				currentPassword: STAFF_PASSWORD,
				newPassword: NEW_PASSWORD,
				headers: new Headers({ origin: ORIGIN, cookie })
			})
		).toEqual({ ok: false, reason: 'deployer' });

		// no credential was written for them, and the session they were holding still resolves.
		expect(
			await db.select().from(authAccount).where(eq(authAccount.userId, STAFF_USER_ID))
		).toEqual([]);
		const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
		expect(session?.user.id).toBe(STAFF_USER_ID);
	});
});

describe('roles', () => {
	it('lets an admin invite an admin, and the member it becomes is one', async () => {
		const priya = await admin('priya@example.org');

		const invited = await inviteMember(db, {
			email: 'ana@example.org',
			now: NOW,
			actor: priya,
			role: 'admin'
		});
		if (!invited.ok) throw new Error(`expected an invitation, got ${invited.reason}`);
		const redeemed = await redeemInvitation(db, auth, {
			token: invited.token,
			name: 'Ana',
			password: PASSWORD,
			headers: new Headers({ origin: ORIGIN }),
			now: NOW
		});
		if (!redeemed.ok) throw new Error(`expected a member, got ${redeemed.reason}`);

		expect(await hasPermission(db, redeemed.user.id, 'roles')).toBe(true);
	});

	it('refuses an invitation to an admin from a member or the deployer, writing nothing', async () => {
		await admin('priya@example.org');
		const ana = await member('ana@example.org', 'Ana');

		for (const actor of [ana, STAFF_USER_ID]) {
			expect(
				await inviteMember(db, {
					email: 'sam@example.org',
					now: NOW,
					actor,
					role: 'admin'
				})
			).toEqual({ ok: false, reason: 'not-admin' });
		}
		expect(
			await db
				.select()
				.from(authMemberInvitation)
				.where(eq(authMemberInvitation.email, 'sam@example.org'))
		).toEqual([]);
	});

	it('refuses a non-admin changing a role, for a member or an invitation', async () => {
		await admin('priya@example.org');
		const ana = await member('ana@example.org', 'Ana');
		await inviteMember(db, { email: 'sam@example.org', now: NOW, actor: ana, role: 'member' });
		const sam = await invitationAt('sam@example.org');

		for (const actor of [ana, STAFF_USER_ID]) {
			expect(await setRole(db, { id: ana, actor, role: 'admin', now: NOW })).toEqual({
				ok: false,
				reason: 'not-admin'
			});
			expect(await setRole(db, { id: sam, actor, role: 'admin', now: NOW })).toEqual({
				ok: false,
				reason: 'not-admin'
			});
		}
		expect(await roleList()).toEqual([
			{ email: 'ana@example.org', role: 'member' },
			{ email: 'priya@example.org', role: 'admin' },
			{ email: 'sam@example.org', role: 'member' }
		]);
	});

	it('lets an admin promote a member and demote them again', async () => {
		const priya = await admin('priya@example.org');
		const ana = await member('ana@example.org', 'Ana');

		expect(await setRole(db, { id: ana, actor: priya, role: 'admin', now: NOW })).toEqual({
			ok: true,
			target: 'member'
		});
		expect(await hasPermission(db, ana, 'roles')).toBe(true);
		expect(await setRole(db, { id: ana, actor: priya, role: 'member', now: NOW })).toEqual({
			ok: true,
			target: 'member'
		});
		expect(await hasPermission(db, ana, 'roles')).toBe(false);
	});

	it('refuses a role change on an invitation, live or expired, and leaves its role', async () => {
		const priya = await admin('priya@example.org');
		await inviteMember(db, { email: 'sam@example.org', now: NOW, actor: priya, role: 'member' });
		const sam = await invitationAt('sam@example.org');
		const after = new Date(NOW.getTime() + 8 * 24 * 60 * 60 * 1000);
		const stored = async () =>
			(
				await db
					.select({ role: authMemberInvitation.role })
					.from(authMemberInvitation)
					.where(eq(authMemberInvitation.id, sam))
			)[0]?.role;

		expect(await setRole(db, { id: sam, actor: priya, role: 'admin', now: NOW })).toEqual({
			ok: false,
			reason: 'invitation'
		});
		expect(await stored()).toBe('member');

		await db
			.update(authMemberInvitation)
			.set({ expiresAt: new Date(NOW.getTime() + 1000) })
			.where(eq(authMemberInvitation.id, sam));
		expect(await setRole(db, { id: sam, actor: priya, role: 'admin', now: after })).toEqual({
			ok: false,
			reason: 'invitation'
		});
		expect(await stored()).toBe('member');
	});

	it('refuses a non-admin removing an admin or an invitation to one, and leaves both', async () => {
		const priya = await admin('priya@example.org');
		await admin('ana@example.org', 'Ana');
		const sam = await member('sam@example.org', 'Sam');
		await inviteMember(db, { email: 'kim@example.org', now: NOW, actor: priya, role: 'admin' });
		const kim = await invitationAt('kim@example.org');

		for (const actor of [sam, STAFF_USER_ID]) {
			expect(await removeMember(db, { id: priya, actor, now: NOW })).toEqual({
				ok: false,
				reason: 'not-admin'
			});
			expect(await removeMember(db, { id: kim, actor, now: NOW })).toEqual({
				ok: false,
				reason: 'not-admin'
			});
		}
		expect(await listMembers(db, NOW)).toHaveLength(4);
	});

	it('lets anyone remove a member or an invitation to one', async () => {
		await admin('priya@example.org');
		const sam = await member('sam@example.org', 'Sam');
		await inviteMember(db, { email: 'kim@example.org', now: NOW, actor: sam, role: 'member' });
		const kim = await invitationAt('kim@example.org');

		expect(await removeMember(db, { id: kim, actor: sam, now: NOW })).toEqual({
			ok: true,
			removed: 'invitation'
		});
		expect(await removeMember(db, { id: sam, actor: STAFF_USER_ID, now: NOW })).toEqual({
			ok: true,
			removed: 'member'
		});
		expect(await roleList()).toEqual([{ email: 'priya@example.org', role: 'admin' }]);
		expect(await authUserCount()).toBe(1);
		expect(await invitationRows('kim@example.org')).toMatchObject([{ revokedAt: NOW }]);
	});

	it('lets an admin revoke an invitation to an admin', async () => {
		const priya = await admin('priya@example.org');
		await inviteMember(db, { email: 'kim@example.org', now: NOW, actor: priya, role: 'admin' });
		const kim = await invitationAt('kim@example.org');

		expect(await removeMember(db, { id: kim, actor: priya, now: NOW })).toEqual({
			ok: true,
			removed: 'invitation'
		});
		expect(await roleList()).toEqual([{ email: 'priya@example.org', role: 'admin' }]);
	});

	it('answers invitation to a role change on any invitation row, and unknown to an id that names none', async () => {
		const priya = await admin('priya@example.org');
		await member('ana@example.org', 'Ana'); // leaves an accepted invitation behind
		const accepted = await invitationAt('ana@example.org');
		await inviteMember(db, {
			email: 'kim@example.org',
			now: NOW,
			actor: priya,
			role: 'member'
		});
		const kim = await invitationAt('kim@example.org');
		await removeMember(db, { id: kim, actor: priya, now: NOW });

		for (const id of [accepted, kim]) {
			expect(await setRole(db, { id, actor: priya, role: 'admin', now: NOW })).toEqual({
				ok: false,
				reason: 'invitation'
			});
		}
		expect(
			await setRole(db, {
				id: '019fb1c4-0000-7000-8000-000000000000',
				actor: priya,
				role: 'admin',
				now: NOW
			})
		).toEqual({ ok: false, reason: 'unknown' });
	});

	// the actor is an admin at the read and not at the write, so the answer is `lost-admin`.
	describe('an admin demoted while pressing', () => {
		it('is refused removing an admin, who stays', async () => {
			const priya = await admin('priya@example.org');
			const ana = await admin('ana@example.org', 'Ana');
			// a third admin, so the target is not the last admin and only the actor's role decides.
			await admin('sam@example.org', 'Sam');
			const racing = createDb(losesRoleBeforeWrite(client, priya));

			expect(await removeMember(racing, { id: ana, actor: priya, now: NOW })).toEqual({
				ok: false,
				reason: 'lost-admin'
			});
			expect(await hasPermission(db, ana, 'roles')).toBe(true);
			expect(await listMembers(db, NOW)).toHaveLength(3);
		});

		it('is refused promoting another member', async () => {
			const priya = await admin('priya@example.org');
			const ana = await member('ana@example.org', 'Ana');
			const racing = createDb(losesRoleBeforeWrite(client, priya));

			expect(await setRole(racing, { id: ana, actor: priya, role: 'admin', now: NOW })).toEqual({
				ok: false,
				reason: 'lost-admin'
			});
			expect(await hasPermission(db, ana, 'roles')).toBe(false);
		});

		it('is refused revoking an invitation to an admin, which stays live', async () => {
			const priya = await admin('priya@example.org');
			await inviteMember(db, {
				email: 'kim@example.org',
				now: NOW,
				actor: priya,
				role: 'admin'
			});
			const kim = await invitationAt('kim@example.org');
			const racing = createDb(losesRoleBeforeWrite(client, priya));

			expect(await revokeInvitation(racing, { id: kim, actor: priya, now: NOW })).toEqual({
				ok: false,
				reason: 'lost-admin'
			});
			expect(await invitationRows('kim@example.org')).toMatchObject([{ revokedAt: null }]);
		});
	});

	// the write guards are asked inside the statement, behind a read that answers first; these call
	// the helpers that name the refusal when the write matched nothing.
	describe('naming a refused write', () => {
		it('names last-admin for an actor who is still an admin, and lost-admin or not-admin for one who is not', async () => {
			const priya = await admin('priya@example.org');
			const ana = await member('ana@example.org', 'Ana');

			expect(await refusalAfter(db, priya, true)).toBe('last-admin');
			expect(await refusalAfter(db, priya, false)).toBe('last-admin');
			expect(await refusalAfter(db, ana, true)).toBe('lost-admin');
			expect(await refusalAfter(db, ana, false)).toBe('not-admin');
			expect(await refusalAfter(db, STAFF_USER_ID, true)).toBe('lost-admin');
		});
	});

	/**
	 * an invitation to an admin is a member who may never arrive, so it does not stand in for the
	 * last joined admin.
	 */
	it('keeps the last joined admin’s role and row, even with an invitation to an admin pending', async () => {
		const priya = await admin('priya@example.org');
		await inviteMember(db, { email: 'kim@example.org', now: NOW, actor: priya, role: 'admin' });

		expect(await setRole(db, { id: priya, actor: priya, role: 'member', now: NOW })).toEqual({
			ok: false,
			reason: 'last-admin'
		});
		expect(await removeMember(db, { id: priya, actor: priya, now: NOW })).toEqual({
			ok: false,
			reason: 'last-admin'
		});
		expect(await roleList()).toEqual([
			{ email: 'kim@example.org', role: 'admin' },
			{ email: 'priya@example.org', role: 'admin' }
		]);
	});

	/** a refused removal leaves the reset link a removal would have ended. */
	it('leaves a refused removal’s reset link working', async () => {
		const priya = await admin('priya@example.org');
		const token = await resetLinkFor('priya@example.org');

		expect(await removeMember(db, { id: priya, actor: priya, now: NOW })).toEqual({
			ok: false,
			reason: 'last-admin'
		});
		expect(await resetMemberPassword(auth, { token, newPassword: NEW_PASSWORD })).toEqual({
			ok: true
		});
	});

	it('lets an admin demote themselves while another admin remains, and no further', async () => {
		const priya = await admin('priya@example.org');
		const ana = await admin('ana@example.org', 'Ana');

		expect(await setRole(db, { id: priya, actor: priya, role: 'member', now: NOW })).toEqual({
			ok: true,
			target: 'member'
		});
		expect(await setRole(db, { id: ana, actor: ana, role: 'member', now: NOW })).toEqual({
			ok: false,
			reason: 'last-admin'
		});
		expect(await removeMember(db, { id: ana, actor: priya, now: NOW })).toEqual({
			ok: false,
			reason: 'not-admin'
		});
		expect(await hasPermission(db, ana, 'roles')).toBe(true);
	});

	it('lets an admin remove another admin while one remains', async () => {
		const priya = await admin('priya@example.org');
		const ana = await admin('ana@example.org', 'Ana');

		expect(await removeMember(db, { id: ana, actor: priya, now: NOW })).toEqual({
			ok: true,
			removed: 'member'
		});
	});

	it('refuses to change the deployer’s row, whose authority is not this column', async () => {
		const priya = await admin('priya@example.org');

		expect(await setRole(db, { id: STAFF_USER_ID, actor: priya, role: 'admin', now: NOW })).toEqual(
			{ ok: false, reason: 'staff' }
		);
	});

	/**
	 * the role map in ./roles.ts is the only place a permission is granted, so a role stored before
	 * the code that names it (or after the code that named it is gone) grants nothing.
	 */
	describe('a stored role the map does not name', () => {
		async function asUnnamedRole(email: string): Promise<string> {
			const id = await member(email, 'Kim');
			await run(stmt('update auth_user set role = ? where id = ?', UNMAPPED_ROLE, id));
			return id;
		}

		it('grants no permission and cannot change a role or invite an admin', async () => {
			await admin('priya@example.org');
			const kim = await asUnnamedRole('kim@example.org');
			const ana = await member('ana@example.org', 'Ana');

			expect(await hasPermission(db, kim, 'roles')).toBe(false);
			expect(await hasPermission(db, kim, 'money')).toBe(false);
			expect(await setRole(db, { id: ana, actor: kim, role: 'admin', now: NOW })).toEqual({
				ok: false,
				reason: 'not-admin'
			});
			expect(
				await inviteMember(db, { email: 'sam@example.org', now: NOW, actor: kim, role: 'admin' })
			).toEqual({ ok: false, reason: 'not-admin' });
		});

		it('does not count as an admin, so the last admin stays the last', async () => {
			const priya = await admin('priya@example.org');
			await asUnnamedRole('kim@example.org');

			expect(await setRole(db, { id: priya, actor: priya, role: 'member', now: NOW })).toEqual({
				ok: false,
				reason: 'last-admin'
			});
		});

		it('is removable by anyone, as a role granting nothing is', async () => {
			await admin('priya@example.org');
			const kim = await asUnnamedRole('kim@example.org');
			const wally = await member('wally@example.org', 'Wally');

			expect(await removeMember(db, { id: kim, actor: wally, now: NOW })).toEqual({
				ok: true,
				removed: 'member'
			});
		});
	});
});
