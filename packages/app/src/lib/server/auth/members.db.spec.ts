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
import { holdsMoneyAccess, refusalAfter } from './money-access';
import { losesAccessBeforeWrite } from './money-access.testing';
import {
	changeMemberPassword,
	listMembers,
	removeMember,
	requestPasswordReset,
	resetMemberPassword,
	setMoneyAccess,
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
		moneyAccess: false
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

/** a colleague who accepted an invitation sent with money access on, as their `auth_user` id. */
async function holder(email: string, name = 'Priya'): Promise<string> {
	const prepared = await prepareInvitation(db, {
		email,
		now: NOW,
		invitedBy: null,
		moneyAccess: true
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

/** each listed row's address and access, which is what every money-access write changes. */
async function accessList() {
	return (await listMembers(db, NOW)).map(({ email, moneyAccess }) => ({ email, moneyAccess }));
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
			moneyAccess: false
		});

		expect(await listMembers(db, NOW)).toEqual([
			{
				id: expect.any(String),
				email: 'ana@example.org',
				name: null,
				invited: true,
				moneyAccess: false
			},
			{
				id: expect.any(String),
				email: 'priya@example.org',
				name: 'Priya',
				invited: false,
				// the site's first member holds access whatever the invitation carried.
				moneyAccess: true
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
			moneyAccess: false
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

describe('removeMember', () => {
	it('deletes the member, their credential and every session they held', async () => {
		// a holder first, so priya joins without access and the deployer may remove her.
		await holder('ana@example.org', 'Ana');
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
			moneyAccess: false
		});
		if (!invited.ok) throw new Error('expected an invitation');
		const colleague = await inviteMember(db, {
			email: 'ana@example.org',
			now: NOW,
			actor: STAFF_USER_ID,
			moneyAccess: false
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
		await holder('ana@example.org', 'Ana');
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
			moneyAccess: false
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

describe('money access', () => {
	it('lets a holder invite with access on, and the member it becomes holds it', async () => {
		const priya = await holder('priya@example.org');

		const invited = await inviteMember(db, {
			email: 'ana@example.org',
			now: NOW,
			actor: priya,
			moneyAccess: true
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

		expect(await holdsMoneyAccess(db, redeemed.user.id)).toBe(true);
	});

	it('refuses an invitation with access on from a member or deployer without it, writing nothing', async () => {
		await holder('priya@example.org');
		const ana = await member('ana@example.org', 'Ana');

		for (const actor of [ana, STAFF_USER_ID]) {
			expect(
				await inviteMember(db, {
					email: 'sam@example.org',
					now: NOW,
					actor,
					moneyAccess: true
				})
			).toEqual({ ok: false, reason: 'not-holder' });
		}
		expect(
			await db
				.select()
				.from(authMemberInvitation)
				.where(eq(authMemberInvitation.email, 'sam@example.org'))
		).toEqual([]);
	});

	it('refuses a non-holder turning access on, for a member or an invitation', async () => {
		await holder('priya@example.org');
		const ana = await member('ana@example.org', 'Ana');
		await inviteMember(db, { email: 'sam@example.org', now: NOW, actor: ana, moneyAccess: false });
		const sam = await invitationAt('sam@example.org');

		for (const actor of [ana, STAFF_USER_ID]) {
			expect(await setMoneyAccess(db, { id: ana, actor, on: true, now: NOW })).toEqual({
				ok: false,
				reason: 'not-holder'
			});
			expect(await setMoneyAccess(db, { id: sam, actor, on: true, now: NOW })).toEqual({
				ok: false,
				reason: 'not-holder'
			});
		}
		expect(await accessList()).toEqual([
			{ email: 'ana@example.org', moneyAccess: false },
			{ email: 'priya@example.org', moneyAccess: true },
			{ email: 'sam@example.org', moneyAccess: false }
		]);
	});

	it('lets a holder turn a member’s access on and off', async () => {
		const priya = await holder('priya@example.org');
		const ana = await member('ana@example.org', 'Ana');

		expect(await setMoneyAccess(db, { id: ana, actor: priya, on: true, now: NOW })).toEqual({
			ok: true,
			target: 'member'
		});
		expect(await holdsMoneyAccess(db, ana)).toBe(true);
		expect(await setMoneyAccess(db, { id: ana, actor: priya, on: false, now: NOW })).toEqual({
			ok: true,
			target: 'member'
		});
		expect(await holdsMoneyAccess(db, ana)).toBe(false);
	});

	it('lets a holder turn a pending invitation’s access on and off', async () => {
		const priya = await holder('priya@example.org');
		await inviteMember(db, {
			email: 'sam@example.org',
			now: NOW,
			actor: priya,
			moneyAccess: false
		});
		const sam = await invitationAt('sam@example.org');

		expect(await setMoneyAccess(db, { id: sam, actor: priya, on: true, now: NOW })).toEqual({
			ok: true,
			target: 'invitation'
		});
		expect((await accessList())[1]).toEqual({ email: 'sam@example.org', moneyAccess: true });
		expect(await setMoneyAccess(db, { id: sam, actor: priya, on: false, now: NOW })).toEqual({
			ok: true,
			target: 'invitation'
		});
		expect((await accessList())[1]).toEqual({ email: 'sam@example.org', moneyAccess: false });
	});

	it('refuses a non-holder removing a member or an invitation with access, and leaves both', async () => {
		const priya = await holder('priya@example.org');
		await holder('ana@example.org', 'Ana');
		const sam = await member('sam@example.org', 'Sam');
		await inviteMember(db, { email: 'kim@example.org', now: NOW, actor: priya, moneyAccess: true });
		const kim = await invitationAt('kim@example.org');

		for (const actor of [sam, STAFF_USER_ID]) {
			expect(await removeMember(db, { id: priya, actor, now: NOW })).toEqual({
				ok: false,
				reason: 'not-holder'
			});
			expect(await removeMember(db, { id: kim, actor, now: NOW })).toEqual({
				ok: false,
				reason: 'not-holder'
			});
		}
		expect(await listMembers(db, NOW)).toHaveLength(4);
	});

	it('lets anyone remove a member or an invitation without access', async () => {
		await holder('priya@example.org');
		const sam = await member('sam@example.org', 'Sam');
		await inviteMember(db, { email: 'kim@example.org', now: NOW, actor: sam, moneyAccess: false });
		const kim = await invitationAt('kim@example.org');

		expect(await removeMember(db, { id: kim, actor: sam, now: NOW })).toEqual({
			ok: true,
			removed: 'invitation'
		});
		expect(await removeMember(db, { id: sam, actor: STAFF_USER_ID, now: NOW })).toEqual({
			ok: true,
			removed: 'member'
		});
		expect(await accessList()).toEqual([{ email: 'priya@example.org', moneyAccess: true }]);
		expect(await authUserCount()).toBe(1);
		expect(await invitationRows('kim@example.org')).toMatchObject([{ revokedAt: NOW }]);
	});

	it('lets a holder revoke an invitation that carries access', async () => {
		const priya = await holder('priya@example.org');
		await inviteMember(db, { email: 'kim@example.org', now: NOW, actor: priya, moneyAccess: true });
		const kim = await invitationAt('kim@example.org');

		expect(await removeMember(db, { id: kim, actor: priya, now: NOW })).toEqual({
			ok: true,
			removed: 'invitation'
		});
		expect(await accessList()).toEqual([{ email: 'priya@example.org', moneyAccess: true }]);
	});

	it('answers unknown to an access change for an id that is no member and no open invitation', async () => {
		const priya = await holder('priya@example.org');
		await member('ana@example.org', 'Ana'); // leaves an accepted invitation behind
		const accepted = await invitationAt('ana@example.org');
		await inviteMember(db, {
			email: 'kim@example.org',
			now: NOW,
			actor: priya,
			moneyAccess: false
		});
		const kim = await invitationAt('kim@example.org');
		await removeMember(db, { id: kim, actor: priya, now: NOW });

		for (const id of [accepted, kim, '019fb1c4-0000-7000-8000-000000000000']) {
			expect(await setMoneyAccess(db, { id, actor: priya, on: true, now: NOW })).toEqual({
				ok: false,
				reason: 'unknown'
			});
		}
	});

	// the actor holds access at the read and not at the write, so the answer is `lost-access`.
	describe('a holder who loses access while pressing', () => {
		it('is refused removing a member with access, who stays', async () => {
			const priya = await holder('priya@example.org');
			const ana = await holder('ana@example.org', 'Ana');
			// a third holder, so the target is no last holder and only the actor's access decides.
			await holder('sam@example.org', 'Sam');
			const racing = createDb(losesAccessBeforeWrite(client, priya));

			expect(await removeMember(racing, { id: ana, actor: priya, now: NOW })).toEqual({
				ok: false,
				reason: 'lost-access'
			});
			expect(await holdsMoneyAccess(db, ana)).toBe(true);
			expect(await listMembers(db, NOW)).toHaveLength(3);
		});

		it('is refused turning another member’s access on', async () => {
			const priya = await holder('priya@example.org');
			const ana = await member('ana@example.org', 'Ana');
			const racing = createDb(losesAccessBeforeWrite(client, priya));

			expect(await setMoneyAccess(racing, { id: ana, actor: priya, on: true, now: NOW })).toEqual({
				ok: false,
				reason: 'lost-access'
			});
			expect(await holdsMoneyAccess(db, ana)).toBe(false);
		});

		it('is refused revoking an invitation that carries access, which stays live', async () => {
			const priya = await holder('priya@example.org');
			await inviteMember(db, {
				email: 'kim@example.org',
				now: NOW,
				actor: priya,
				moneyAccess: true
			});
			const kim = await invitationAt('kim@example.org');
			const racing = createDb(losesAccessBeforeWrite(client, priya));

			expect(await revokeInvitation(racing, { id: kim, actor: priya, now: NOW })).toEqual({
				ok: false,
				reason: 'lost-access'
			});
			expect(await invitationRows('kim@example.org')).toMatchObject([{ revokedAt: null }]);
		});
	});

	// the write guards are asked inside the statement, behind a read that answers first; these call
	// the helpers that name the refusal when the write matched nothing.
	describe('naming a refused write', () => {
		it('names last-holder for an actor who still holds access, and lost-access or not-holder for one who does not', async () => {
			const priya = await holder('priya@example.org');
			const ana = await member('ana@example.org', 'Ana');

			expect(await refusalAfter(db, priya, true)).toBe('last-holder');
			expect(await refusalAfter(db, priya, false)).toBe('last-holder');
			expect(await refusalAfter(db, ana, true)).toBe('lost-access');
			expect(await refusalAfter(db, ana, false)).toBe('not-holder');
			expect(await refusalAfter(db, STAFF_USER_ID, true)).toBe('lost-access');
		});
	});

	/**
	 * an invitation carrying access is a member who may never arrive, so it does not stand in for
	 * the last accepted holder.
	 */
	it('keeps the last accepted holder’s access and row, even with an access invitation pending', async () => {
		const priya = await holder('priya@example.org');
		await inviteMember(db, { email: 'kim@example.org', now: NOW, actor: priya, moneyAccess: true });

		expect(await setMoneyAccess(db, { id: priya, actor: priya, on: false, now: NOW })).toEqual({
			ok: false,
			reason: 'last-holder'
		});
		expect(await removeMember(db, { id: priya, actor: priya, now: NOW })).toEqual({
			ok: false,
			reason: 'last-holder'
		});
		expect(await accessList()).toEqual([
			{ email: 'kim@example.org', moneyAccess: true },
			{ email: 'priya@example.org', moneyAccess: true }
		]);
	});

	/** a refused removal leaves the reset link a removal would have ended. */
	it('leaves a refused removal’s reset link working', async () => {
		const priya = await holder('priya@example.org');
		const token = await resetLinkFor('priya@example.org');

		expect(await removeMember(db, { id: priya, actor: priya, now: NOW })).toEqual({
			ok: false,
			reason: 'last-holder'
		});
		expect(await resetMemberPassword(auth, { token, newPassword: NEW_PASSWORD })).toEqual({
			ok: true
		});
	});

	it('lets a holder turn off their own access while another holder remains, and no further', async () => {
		const priya = await holder('priya@example.org');
		const ana = await holder('ana@example.org', 'Ana');

		expect(await setMoneyAccess(db, { id: priya, actor: priya, on: false, now: NOW })).toEqual({
			ok: true,
			target: 'member'
		});
		expect(await setMoneyAccess(db, { id: ana, actor: ana, on: false, now: NOW })).toEqual({
			ok: false,
			reason: 'last-holder'
		});
		expect(await removeMember(db, { id: ana, actor: priya, now: NOW })).toEqual({
			ok: false,
			reason: 'not-holder'
		});
		expect(await holdsMoneyAccess(db, ana)).toBe(true);
	});

	it('lets a holder remove another holder while one remains', async () => {
		const priya = await holder('priya@example.org');
		const ana = await holder('ana@example.org', 'Ana');

		expect(await removeMember(db, { id: ana, actor: priya, now: NOW })).toEqual({
			ok: true,
			removed: 'member'
		});
	});

	it('refuses to change the deployer’s row, whose authority is not this column', async () => {
		const priya = await holder('priya@example.org');

		expect(
			await setMoneyAccess(db, { id: STAFF_USER_ID, actor: priya, on: true, now: NOW })
		).toEqual({ ok: false, reason: 'staff' });
	});
});
