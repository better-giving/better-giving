import type { Client, InStatement } from '@libsql/client';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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
	INVITATION_LIFETIME_MS,
	MEMBER_PASSWORD_MIN_LENGTH,
	invitationRefusal,
	inviteMember,
	prepareInvitation,
	readInvitation,
	redeemInvitation,
	revokeInvitation,
	setInvitationRole,
	expiredInvitation
} from './invitations';
import { hasPermission, UNRESTRICTED } from './roles';
import { losesRoleBeforeWrite } from './roles.testing';
import { UNMAPPED_ROLE } from './unmapped-role.testing';
import { resolveAuthSecret } from './signing-key';
import { STAFF_USER_EMAIL, STAFF_USER_ID } from './staff-plugin';
import { client, run, stmt } from '$lib/server/db/database.testing';

// a db spec because every claim here is about what the database holds: that the token is not in the
// row, that a supersede moved the old one, that a second redeem finds the invitation already
// stamped. CLAUDE.md refuses a stand-in — and the sign-up under test is better-auth's own write
// through the drizzle adapter, so a fixture would prove the fixture and not the adapter.

/** the origin every request in this file arrives on. not loopback, so the cookie is `__Host-`. */
const ORIGIN = 'https://give.example';

/** a password the configured minimum accepts. */
const PASSWORD = 'a-long-enough-member-password';

const NOW = new Date('2026-02-01T12:00:00.000Z');

/** a joined admin. */
const ADMIN_ID = '019fb1c4-0000-7000-8000-00000000a11a';

let db: Db;
let auth: Auth;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await run(stmt('delete from auth_member_invitation'));
	await run(stmt('delete from auth_session'));
	await run(stmt('delete from auth_account'));
	await run(stmt('delete from auth_user'));

	const signingKey = await resolveAuthSecret(db, {});
	if (!signingKey.ok) throw new Error(signingKey.cause);
	auth = createAuth(db, {}, { secret: signingKey.secret, requestOrigin: ORIGIN });
});

/** an invitation for one address, or a failure naming what came back instead. */
async function invite(email: string, now: Date = NOW): Promise<{ token: string; expiresAt: Date }> {
	const result = await inviteMember(db, { email, now, actor: STAFF_USER_ID, role: 'member' });
	if (!result.ok) throw new Error(`expected an invitation, got ${result.reason}`);
	return { token: result.token, expiresAt: result.expiresAt };
}

/** an invitation to an admin, written the way provision writes the first member's. */
async function inviteAsAdmin(email: string): Promise<{ token: string }> {
	const prepared = await prepareInvitation(db, {
		email,
		now: NOW,
		invitedBy: null,
		role: 'admin'
	});
	if (!prepared.ok) throw new Error(`expected an invitation, got ${prepared.reason}`);
	await db.batch(prepared.statements);
	return { token: prepared.token };
}

/** every invitation row for one address, newest write last. */
function rowsFor(email: string) {
	return db.select().from(authMemberInvitation).where(eq(authMemberInvitation.email, email));
}

/** the deployer's row, so that "already a member" has something to be true about. */
async function seedStaffUser(): Promise<void> {
	await db.insert(authUser).values({
		id: STAFF_USER_ID,
		name: 'Staff',
		email: STAFF_USER_EMAIL,
		emailVerified: true,
		createdAt: NOW,
		updatedAt: NOW
	});
}

/** a joined admin, at `ADMIN_ID`. */
async function seedAdmin(): Promise<void> {
	await db.insert(authUser).values({
		id: ADMIN_ID,
		name: 'Ana',
		email: 'ana@example.org',
		emailVerified: true,
		role: 'admin',
		createdAt: NOW,
		updatedAt: NOW
	});
}

/** the instance under test, with `between` run after its sign-up has written the account. */
function signUpThen(between: () => Promise<unknown>): Auth {
	return {
		...auth,
		api: {
			...auth.api,
			signUpEmail: (async (...args: Parameters<Auth['api']['signUpEmail']>) => {
				const signedUp = await auth.api.signUpEmail(...args);
				await between();
				return signedUp;
			}) as Auth['api']['signUpEmail']
		}
	};
}

/**
 * the client with one hiccup in it: a user delete sent as a round trip of its own fails, while the
 * same statement inside a `batch()` runs.
 */
function loneUserDeleteFails(on: Client): Client {
	return new Proxy(on, {
		get(target, key) {
			if (key === 'execute') {
				return (statement: InStatement) => {
					const sql = typeof statement === 'string' ? statement : statement.sql;
					return /^delete from "auth_user"/i.test(sql)
						? Promise.reject(new Error('network connection lost'))
						: target.execute(statement);
				};
			}
			const value: unknown = Reflect.get(target, key, target);
			return typeof value === 'function' ? value.bind(target) : value;
		}
	});
}

describe('inviteMember', () => {
	it('stores a hash of the token and never the token', async () => {
		const { token } = await invite('priya@example.org');

		const rows = await rowsFor('priya@example.org');
		// one row, so a second invitation written beside the first is not read past by the
		// destructuring below it.
		expect(rows).toHaveLength(1);
		const [row] = rows;
		expect(row?.tokenHash).toHaveLength(64);
		expect(row?.tokenHash).not.toBe(token);
		// the whole point of the column: the row a database backup carries is not a working link.
		expect(row?.tokenHash).not.toContain(token);
	});

	it('stores the expiry the caller is told about, a week out', async () => {
		const { expiresAt } = await invite('priya@example.org');

		expect(expiresAt.getTime()).toBe(NOW.getTime() + INVITATION_LIFETIME_MS);
		const [row] = await rowsFor('priya@example.org');
		expect(row?.expiresAt.getTime()).toBe(expiresAt.getTime());
	});

	it('lower-cases and trims the address, so one colleague is one invitation', async () => {
		await invite('  Priya@Example.ORG  ');

		const rows = await rowsFor('priya@example.org');
		expect(rows).toHaveLength(1);
	});

	it('prepares the address it stores, so a caller can say what was invited', async () => {
		const prepared = await prepareInvitation(db, {
			email: '  Priya@Example.ORG  ',
			now: NOW,
			invitedBy: null,
			role: 'member'
		});
		if (!prepared.ok) throw new Error(`expected an invitation, got ${prepared.reason}`);
		expect(prepared.email).toBe('priya@example.org');

		await db.batch(prepared.statements);
		const [row] = await rowsFor('priya@example.org');
		expect(row?.email).toBe(prepared.email);
	});

	/**
	 * one live token per address. the second invitation revokes the first rather than adding to
	 * it, so a link that was forwarded somewhere it should not have been stops working the moment
	 * a replacement is sent.
	 */
	it('supersedes a live invitation instead of minting a second one', async () => {
		const first = await invite('priya@example.org');
		const later = new Date(NOW.getTime() + 60_000);
		const second = await invite('priya@example.org', later);

		const rows = await rowsFor('priya@example.org');
		expect(rows).toHaveLength(2);
		expect(rows.filter((row) => row.revokedAt === null)).toHaveLength(1);

		expect(await readInvitation(db, { token: first.token, now: later })).toEqual({ ok: false });
		expect(await readInvitation(db, { token: second.token, now: later })).toMatchObject({
			ok: true,
			email: 'priya@example.org'
		});
	});

	// the deployer is never an admin (./roles.ts), so a re-invite is no way around
	// `revokeInvitation` refusing them an invitation to an admin.
	it('refuses a non-admin re-inviting over an invitation to an admin', async () => {
		const { token } = await inviteAsAdmin('priya@example.org');

		expect(
			await inviteMember(db, {
				email: 'priya@example.org',
				now: NOW,
				actor: STAFF_USER_ID,
				role: 'member'
			})
		).toEqual({ ok: false, reason: 'not-admin' });
		const rows = await rowsFor('priya@example.org');
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ role: 'admin', revokedAt: null });
		expect(await readInvitation(db, { token, now: NOW })).toMatchObject({ ok: true });
	});

	it('lets an admin re-invite over an invitation to an admin', async () => {
		await seedAdmin();
		const first = await inviteAsAdmin('priya@example.org');

		const second = await inviteMember(db, {
			email: 'priya@example.org',
			now: NOW,
			actor: ADMIN_ID,
			role: 'member'
		});

		expect(second).toMatchObject({ ok: true });
		expect(await readInvitation(db, { token: first.token, now: NOW })).toEqual({ ok: false });
	});

	// the admin question is asked once before the batch and again inside it; these demote the
	// sender between the two, so only the in-statement half can refuse.
	it('takes back an invitation to an admin when the sender is demoted before it lands', async () => {
		await seedAdmin();
		const racing = createDb(losesRoleBeforeWrite(client, ADMIN_ID));

		expect(
			await inviteMember(racing, {
				email: 'priya@example.org',
				now: NOW,
				actor: ADMIN_ID,
				role: 'admin'
			})
		).toEqual({ ok: false, reason: 'lost-admin' });
		expect(await rowsFor('priya@example.org')).toEqual([]);
	});

	it('leaves the old invitation live when the sender is demoted before a re-invite lands', async () => {
		await seedAdmin();
		const first = await inviteAsAdmin('priya@example.org');
		const racing = createDb(losesRoleBeforeWrite(client, ADMIN_ID));

		expect(
			await inviteMember(racing, {
				email: 'priya@example.org',
				now: NOW,
				actor: ADMIN_ID,
				role: 'member'
			})
		).toEqual({ ok: false, reason: 'lost-admin' });
		expect(await rowsFor('priya@example.org')).toMatchObject([{ role: 'admin', revokedAt: null }]);
		expect(await readInvitation(db, { token: first.token, now: NOW })).toMatchObject({ ok: true });
	});

	// a self-hosted site consults no one's role, so the deployer's re-invite is the repair for a
	// first member's lost link (`provisionSite` writes that one as an admin).
	it('lets an unrestricted actor re-invite over an invitation to an admin', async () => {
		const first = await inviteAsAdmin('priya@example.org');

		const second = await inviteMember(db, {
			email: 'priya@example.org',
			now: NOW,
			actor: UNRESTRICTED,
			role: 'member'
		});

		expect(second).toMatchObject({ ok: true });
		expect(await readInvitation(db, { token: first.token, now: NOW })).toEqual({ ok: false });
		const live = (await rowsFor('priya@example.org')).filter((row) => row.revokedAt === null);
		expect(live).toMatchObject([{ role: 'member', invitedBy: STAFF_USER_ID }]);
	});

	it('refuses an address that already signs in here', async () => {
		const { token } = await invite('priya@example.org');
		await redeemInvitation(db, auth, {
			token,
			name: 'Priya',
			password: PASSWORD,
			headers: new Headers({ origin: ORIGIN }),
			now: NOW
		});

		expect(
			await inviteMember(db, {
				email: 'priya@example.org',
				now: NOW,
				actor: STAFF_USER_ID,
				role: 'member'
			})
		).toEqual({ ok: false, reason: 'member' });
	});

	// the deployer's identifier is a username rather than an address, and the answer names that
	// rather than the shape of the value.
	it('refuses the deployer’s own identifier', async () => {
		await seedStaffUser();

		expect(
			await inviteMember(db, {
				email: STAFF_USER_EMAIL,
				now: NOW,
				actor: STAFF_USER_ID,
				role: 'member'
			})
		).toEqual({
			ok: false,
			reason: 'member'
		});
		expect(await rowsFor(STAFF_USER_EMAIL)).toHaveLength(0);
	});

	it('refuses a value that is not an address, before any mail is composed', async () => {
		expect(
			await inviteMember(db, {
				email: 'not an address',
				now: NOW,
				actor: STAFF_USER_ID,
				role: 'member'
			})
		).toEqual({
			ok: false,
			reason: 'invalid_email'
		});
	});

	// a removed colleague must not take the invitations they sent with them, so there is no
	// foreign key and the pointer is allowed to dangle.
	it('records who invited without pointing at a row that has to exist', async () => {
		await inviteMember(db, {
			email: 'priya@example.org',
			now: NOW,
			actor: '019fb1c4-0000-7000-8000-000000000000',
			role: 'member'
		});

		const [row] = await rowsFor('priya@example.org');
		expect(row?.invitedBy).toBe('019fb1c4-0000-7000-8000-000000000000');
	});
});

describe('readInvitation', () => {
	it('names the address a live token is for', async () => {
		const { token, expiresAt } = await invite('priya@example.org');

		expect(await readInvitation(db, { token, now: NOW })).toEqual({
			ok: true,
			email: 'priya@example.org',
			expiresAt
		});
	});

	it('refuses a token nobody minted', async () => {
		expect(await readInvitation(db, { token: 'ab'.repeat(32), now: NOW })).toEqual({ ok: false });
	});

	it('refuses one that has run out', async () => {
		const { token, expiresAt } = await invite('priya@example.org');

		expect(await readInvitation(db, { token, now: expiresAt })).toEqual({ ok: false });
	});

	it('refuses a revoked one', async () => {
		const { token } = await invite('priya@example.org');
		const [row] = await rowsFor('priya@example.org');
		if (!row) throw new Error('no invitation row');

		expect(await revokeInvitation(db, { id: row.id, actor: STAFF_USER_ID, now: NOW })).toEqual({
			ok: true
		});
		expect(await readInvitation(db, { token, now: NOW })).toEqual({ ok: false });
	});
});

describe('revokeInvitation', () => {
	it('answers unknown for one that was already used', async () => {
		const { token } = await invite('priya@example.org');
		await redeemInvitation(db, auth, {
			token,
			name: 'Priya',
			password: PASSWORD,
			headers: new Headers({ origin: ORIGIN }),
			now: NOW
		});
		const [row] = await rowsFor('priya@example.org');
		if (!row) throw new Error('no invitation row');

		expect(await revokeInvitation(db, { id: row.id, actor: STAFF_USER_ID, now: NOW })).toEqual({
			ok: false,
			reason: 'unknown'
		});
	});

	it('answers unknown for an id nobody minted', async () => {
		expect(
			await revokeInvitation(db, {
				id: '019fb1c4-0000-7000-8000-000000000000',
				actor: STAFF_USER_ID,
				now: NOW
			})
		).toEqual({ ok: false, reason: 'unknown' });
	});
});

// the guards below are asked inside the write, behind a pre-read in `setRole` and
// `removeMember` that answers first; called directly, nothing shadows them.
describe('setInvitationRole', () => {
	it('sets the role of an open invitation for an admin', async () => {
		await seedAdmin();
		await invite('priya@example.org');
		const [row] = await rowsFor('priya@example.org');
		if (!row) throw new Error('no invitation row');

		expect(
			await setInvitationRole(db, { id: row.id, actor: ADMIN_ID, role: 'admin', now: NOW })
		).toBe(true);
		expect(await rowsFor('priya@example.org')).toMatchObject([{ role: 'admin' }]);
	});

	it('writes nothing for an actor who is not an admin', async () => {
		await seedAdmin();
		await invite('priya@example.org');
		const [row] = await rowsFor('priya@example.org');
		if (!row) throw new Error('no invitation row');

		expect(
			await setInvitationRole(db, { id: row.id, actor: STAFF_USER_ID, role: 'admin', now: NOW })
		).toBe(false);
		expect(await rowsFor('priya@example.org')).toMatchObject([{ role: 'member' }]);
	});

	it('writes nothing for an invitation that was revoked', async () => {
		await seedAdmin();
		await invite('priya@example.org');
		const [row] = await rowsFor('priya@example.org');
		if (!row) throw new Error('no invitation row');
		await revokeInvitation(db, { id: row.id, actor: ADMIN_ID, now: NOW });

		expect(
			await setInvitationRole(db, { id: row.id, actor: ADMIN_ID, role: 'admin', now: NOW })
		).toBe(false);
		expect(await rowsFor('priya@example.org')).toMatchObject([{ role: 'member' }]);
	});
});

describe('an invitation past its expiry', () => {
	it('takes no role and is named expired, where a live or revoked one is not', async () => {
		await seedAdmin();
		await invite('priya@example.org');
		const [row] = await rowsFor('priya@example.org');
		if (!row) throw new Error('no invitation row');
		const due = new Date(NOW.getTime() + INVITATION_LIFETIME_MS);

		expect(await expiredInvitation(db, row.id, NOW)).toBe(false);
		expect(await expiredInvitation(db, row.id, new Date(due.getTime() - 1))).toBe(false);
		expect(await expiredInvitation(db, row.id, due)).toBe(true);
		expect(
			await setInvitationRole(db, {
				id: row.id,
				actor: ADMIN_ID,
				role: 'admin',
				now: new Date(due.getTime() - 1)
			})
		).toBe(true);
		await db.update(authMemberInvitation).set({ role: 'member' });
		expect(
			await setInvitationRole(db, { id: row.id, actor: ADMIN_ID, role: 'admin', now: due })
		).toBe(false);
		expect(await rowsFor('priya@example.org')).toMatchObject([{ role: 'member' }]);

		await revokeInvitation(db, { id: row.id, actor: ADMIN_ID, now: NOW });
		expect(await expiredInvitation(db, row.id, due)).toBe(false);
	});
});

describe('invitationRefusal', () => {
	it('answers unknown for an id that is no open invitation, whoever asked', async () => {
		await invite('priya@example.org');
		const [row] = await rowsFor('priya@example.org');
		if (!row) throw new Error('no invitation row');
		await revokeInvitation(db, { id: row.id, actor: STAFF_USER_ID, now: NOW });

		for (const id of [row.id, '019fb1c4-0000-7000-8000-000000000000']) {
			expect(await invitationRefusal(db, id, true)).toBe('unknown');
			expect(await invitationRefusal(db, id, false)).toBe('unknown');
		}
	});

	it('answers lost-admin for an open invitation when the actor was an admin, not-admin when not', async () => {
		await invite('priya@example.org');
		const [row] = await rowsFor('priya@example.org');
		if (!row) throw new Error('no invitation row');

		expect(await invitationRefusal(db, row.id, true)).toBe('lost-admin');
		expect(await invitationRefusal(db, row.id, false)).toBe('not-admin');
	});
});

describe('redeemInvitation', () => {
	async function redeem(token: string, overrides: { password?: string; now?: Date } = {}) {
		return redeemInvitation(db, auth, {
			token,
			name: 'Priya',
			password: overrides.password ?? PASSWORD,
			headers: new Headers({ origin: ORIGIN }),
			now: overrides.now ?? NOW
		});
	}

	it('creates the member, their credential and a session that resolves', async () => {
		const { token } = await invite('priya@example.org');

		const result = await redeem(token);
		expect(result).toMatchObject({ ok: true });
		if (!result.ok) return;

		const [user] = await db.select().from(authUser).where(eq(authUser.email, 'priya@example.org'));
		expect(user?.name).toBe('Priya');

		// the credential is a row on `auth_account` with a hash in it, and the hash is not the
		// password — the whole reason that table exists on this deployment.
		const accounts = await db
			.select()
			.from(authAccount)
			.where(eq(authAccount.userId, result.user.id));
		expect(accounts).toHaveLength(1);
		expect(accounts[0]?.providerId).toBe('credential');
		expect(accounts[0]?.password).not.toBe(PASSWORD);
		expect(accounts[0]?.password).toBeTruthy();

		// the cookies the route sets are a session the gate would resolve.
		const cookie = result.cookies.map((value) => value.split(';', 1)[0]).join('; ');
		const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
		expect(session?.user.email).toBe('priya@example.org');
	});

	/**
	 * the invitation link is the proof of the address, so the row says so. nothing gates on the
	 * column today, which is why it is asserted here rather than left to a flow to reveal.
	 */
	it('records the address as verified, because the link proved it', async () => {
		const { token } = await invite('priya@example.org');
		await redeem(token);

		const [user] = await db.select().from(authUser).where(eq(authUser.email, 'priya@example.org'));
		expect(user?.emailVerified).toBe(true);
	});

	it('carries the invitation’s role onto the member it becomes', async () => {
		// an admin exists, so priya's role can only have come from her invitation.
		await seedAdmin();
		const prepared = await prepareInvitation(db, {
			email: 'priya@example.org',
			now: NOW,
			invitedBy: null,
			role: 'admin'
		});
		if (!prepared.ok) throw new Error(`expected an invitation, got ${prepared.reason}`);
		await db.batch(prepared.statements);
		const { token: without } = await invite('sam@example.org');

		await redeem(prepared.token);
		await redeemInvitation(db, auth, {
			token: without,
			name: 'Sam',
			password: PASSWORD,
			headers: new Headers({ origin: ORIGIN }),
			now: NOW
		});

		const users = await db
			.select({ email: authUser.email, role: authUser.role })
			.from(authUser)
			.orderBy(authUser.email);
		expect(users).toEqual([
			{ email: 'ana@example.org', role: 'admin' },
			{ email: 'priya@example.org', role: 'admin' },
			{ email: 'sam@example.org', role: 'member' }
		]);
	});

	/** the admin invitation provision sent ran out with its link, and nobody is left to send one. */
	it('makes the member an admin while the site has none, whatever the invitation carried', async () => {
		await inviteAsAdmin('priya@example.org');
		const later = new Date(NOW.getTime() + INVITATION_LIFETIME_MS);
		const { token } = await invite('priya@example.org', later);

		expect(await redeem(token, { now: later })).toMatchObject({ ok: true });

		const [user] = await db.select().from(authUser).where(eq(authUser.email, 'priya@example.org'));
		expect(user?.role).toBe('admin');
	});

	it('keeps an invitation’s member role once the site has an admin', async () => {
		await seedAdmin();
		const { token } = await invite('priya@example.org');

		expect(await redeem(token)).toMatchObject({ ok: true });

		const [user] = await db.select().from(authUser).where(eq(authUser.email, 'priya@example.org'));
		expect(user?.role).toBe('member');
	});

	it('does not count the deployer’s row as an admin', async () => {
		await seedStaffUser();
		const { token } = await invite('priya@example.org');

		expect(await redeem(token)).toMatchObject({ ok: true });

		const [user] = await db.select().from(authUser).where(eq(authUser.email, 'priya@example.org'));
		expect(user?.role).toBe('admin');
	});

	/** an admin can change an invitation's role while the colleague is on the form. */
	it('carries the role the invitation holds when the redeem lands, not when it began', async () => {
		await seedAdmin();
		const { token } = await invite('priya@example.org');
		const [row] = await rowsFor('priya@example.org');
		if (!row) throw new Error('no invitation row');

		await redeemInvitation(
			db,
			signUpThen(() =>
				db
					.update(authMemberInvitation)
					.set({ role: 'admin' })
					.where(eq(authMemberInvitation.id, row.id))
			),
			{
				token,
				name: 'Priya',
				password: PASSWORD,
				headers: new Headers({ origin: ORIGIN }),
				now: NOW
			}
		);

		const [user] = await db.select().from(authUser).where(eq(authUser.email, 'priya@example.org'));
		expect(user?.role).toBe('admin');
	});

	it('stamps the invitation as accepted', async () => {
		const { token } = await invite('priya@example.org');
		await redeem(token);

		const [row] = await rowsFor('priya@example.org');
		expect(row?.acceptedAt?.getTime()).toBe(NOW.getTime());
	});

	/**
	 * the four dead-link cases are one answer. they are asserted together so that a change making
	 * one of them distinguishable fails here rather than shipping an oracle.
	 */
	it('refuses a used, expired, revoked or unknown link with the same answer', async () => {
		const used = await invite('priya@example.org');
		await redeem(used.token);
		expect(await redeem(used.token)).toEqual({ ok: false, reason: 'link' });

		const expired = await invite('sam@example.org');
		expect(await redeem(expired.token, { now: expired.expiresAt })).toEqual({
			ok: false,
			reason: 'link'
		});

		const revoked = await invite('lee@example.org');
		const [row] = await rowsFor('lee@example.org');
		if (!row) throw new Error('no invitation row');
		await revokeInvitation(db, { id: row.id, actor: STAFF_USER_ID, now: NOW });
		expect(await redeem(revoked.token)).toEqual({ ok: false, reason: 'link' });

		expect(await redeem('ab'.repeat(32))).toEqual({ ok: false, reason: 'link' });
	});

	/**
	 * a revoke pressed while the colleague is on the form lands between the liveness read and the
	 * stamp. the sign-up has already written the account by then, so the revoke only holds if the
	 * redeem takes that account back out and answers as a revoked link does.
	 */
	it('takes the account back out when the link is revoked mid-redeem', async () => {
		const { token } = await invite('priya@example.org');
		const [row] = await rowsFor('priya@example.org');
		if (!row) throw new Error('no invitation row');
		const revokedMidRedeem = signUpThen(() =>
			revokeInvitation(db, { id: row.id, actor: STAFF_USER_ID, now: NOW })
		);

		const result = await redeemInvitation(db, revokedMidRedeem, {
			token,
			name: 'Priya',
			password: PASSWORD,
			headers: new Headers({ origin: ORIGIN }),
			now: NOW
		});

		expect(result).toEqual({ ok: false, reason: 'link' });
		expect(await db.select().from(authUser)).toHaveLength(0);
		expect(await db.select().from(authAccount)).toHaveLength(0);
		expect(await db.select().from(authSession)).toHaveLength(0);
		const [after] = await rowsFor('priya@example.org');
		expect(after?.acceptedAt).toBeNull();
	});

	/**
	 * the other way the stamp can miss: the invitation was accepted in that window, so this account
	 * is one nothing will ever be stamped for. it goes back out exactly as on a revoke, and the log
	 * line is what tells an operator it happened.
	 */
	it('takes the account back out when the link is used mid-redeem, and logs it', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { token } = await invite('priya@example.org');
		const [row] = await rowsFor('priya@example.org');
		if (!row) throw new Error('no invitation row');
		const usedMidRedeem = signUpThen(() =>
			db
				.update(authMemberInvitation)
				.set({ acceptedAt: NOW })
				.where(eq(authMemberInvitation.id, row.id))
		);

		const result = await redeemInvitation(db, usedMidRedeem, {
			token,
			name: 'Priya',
			password: PASSWORD,
			headers: new Headers({ origin: ORIGIN }),
			now: NOW
		});

		expect(result).toEqual({ ok: false, reason: 'link' });
		expect(await db.select().from(authUser)).toHaveLength(0);
		expect(warn.mock.calls).toEqual([
			['an invitation could not be redeemed: revoked or used while it was redeemed']
		]);
	});

	/**
	 * the take-back rides in the stamp's own `batch()`. a delete sent as a round trip of its own
	 * can fail after the stamp missed, and the account it should have removed would then sign in
	 * behind a revoked link.
	 */
	it('takes the account back out even when a lone delete would have failed', async () => {
		const { token } = await invite('priya@example.org');
		const [row] = await rowsFor('priya@example.org');
		if (!row) throw new Error('no invitation row');

		const result = await redeemInvitation(
			createDb(loneUserDeleteFails(client)),
			signUpThen(() => revokeInvitation(db, { id: row.id, actor: STAFF_USER_ID, now: NOW })),
			{
				token,
				name: 'Priya',
				password: PASSWORD,
				headers: new Headers({ origin: ORIGIN }),
				now: NOW
			}
		);

		expect(result).toEqual({ ok: false, reason: 'link' });
		expect(await db.select().from(authUser)).toHaveLength(0);
	});

	it('creates nothing when the link is dead', async () => {
		await redeem('ab'.repeat(32));

		expect(await db.select().from(authUser)).toHaveLength(0);
		expect(await db.select().from(authAccount)).toHaveLength(0);
	});

	// the minimum is the deployer's, not better-auth's 8, and the refusal is the one the form can
	// act on rather than the one that names the deployment.
	it('refuses a password under the minimum, leaving the link live', async () => {
		const { token } = await invite('priya@example.org');
		const short = 'a'.repeat(MEMBER_PASSWORD_MIN_LENGTH - 1);

		expect(await redeem(token, { password: short })).toEqual({ ok: false, reason: 'password' });
		expect(await readInvitation(db, { token, now: NOW })).toMatchObject({ ok: true });
		expect(await db.select().from(authUser)).toHaveLength(0);
	});

	/**
	 * the shape a crash between the two writes leaves behind: an account made, the invitation
	 * still live. the retry is told the address is already a member, which is true and is
	 * something they can act on — they hold the password they just chose.
	 */
	it('tells a colleague whose account already exists to sign in instead', async () => {
		const { token } = await invite('priya@example.org');
		await db.insert(authUser).values({
			id: '019fb1c4-0000-7000-8000-00000000dead',
			name: 'Priya',
			email: 'priya@example.org',
			emailVerified: true,
			createdAt: NOW,
			updatedAt: NOW
		});

		expect(await redeem(token)).toEqual({ ok: false, reason: 'member' });
	});
});

// the invitation-side rules ask whether the stored role grants anything (`grantsNothing` in
// ./roles.ts), so a role the map lacks is as open to anyone as `member` is.
describe('an invitation whose stored role the map does not name', () => {
	/** a joined member holding `member`, who is neither an admin nor the deployer. */
	const MEMBER_ID = '019fb1c4-0000-7000-8000-00000000b0b0';

	async function seedJoined(id: string, email: string, role: string): Promise<void> {
		await db.insert(authUser).values({
			id,
			name: 'Someone',
			email,
			emailVerified: true,
			role,
			createdAt: NOW,
			updatedAt: NOW
		});
	}

	/** an open invitation for the address, then its stored role rewritten to `role`. */
	async function inviteWithRole(
		email: string,
		role: string
	): Promise<{ id: string; token: string }> {
		const { token } = await invite(email);
		await run(stmt('update auth_member_invitation set role = ? where email = ?', role, email));
		const [row] = await rowsFor(email);
		if (!row) throw new Error('no invitation row');
		return { id: row.id, token };
	}

	it('may be revoked by a joined member who is not an admin, as an admin’s invitation may not', async () => {
		await seedAdmin();
		await seedJoined(MEMBER_ID, 'wally@example.org', 'member');
		const unmapped = await inviteWithRole('kim@example.org', UNMAPPED_ROLE);
		const admins = await inviteWithRole('priya@example.org', 'admin');

		expect(await revokeInvitation(db, { id: admins.id, actor: MEMBER_ID, now: NOW })).toEqual({
			ok: false,
			reason: 'not-admin'
		});
		expect(await revokeInvitation(db, { id: unmapped.id, actor: MEMBER_ID, now: NOW })).toEqual({
			ok: true
		});
		expect(await rowsFor('kim@example.org')).toMatchObject([{ revokedAt: NOW }]);
	});

	it('may be superseded by a joined member who is not an admin', async () => {
		await seedAdmin();
		await seedJoined(MEMBER_ID, 'wally@example.org', 'member');
		const old = await inviteWithRole('kim@example.org', UNMAPPED_ROLE);

		const again = await inviteMember(db, {
			email: 'kim@example.org',
			now: NOW,
			actor: MEMBER_ID,
			role: 'member'
		});

		expect(again).toMatchObject({ ok: true });
		expect(await readInvitation(db, { token: old.token, now: NOW })).toEqual({ ok: false });
	});

	it('is redeemed while another admin exists, and the member it makes holds no permission', async () => {
		await seedAdmin();
		const { token } = await inviteWithRole('kim@example.org', UNMAPPED_ROLE);

		expect(
			await redeemInvitation(db, auth, {
				token,
				name: 'Kim',
				password: PASSWORD,
				headers: new Headers({ origin: ORIGIN }),
				now: NOW
			})
		).toMatchObject({ ok: true });

		const [user] = await db.select().from(authUser).where(eq(authUser.email, 'kim@example.org'));
		if (!user) throw new Error('kim did not join');
		expect(await hasPermission(db, user.id, 'roles')).toBe(false);
		expect(await hasPermission(db, user.id, 'money')).toBe(false);
	});

	it('leaves the next joiner the site’s first admin when the only joined member holds an unmapped role', async () => {
		await seedJoined(MEMBER_ID, 'kim@example.org', UNMAPPED_ROLE);
		const { token } = await invite('sam@example.org');

		expect(
			await redeemInvitation(db, auth, {
				token,
				name: 'Sam',
				password: PASSWORD,
				headers: new Headers({ origin: ORIGIN }),
				now: NOW
			})
		).toMatchObject({ ok: true });

		const [user] = await db.select().from(authUser).where(eq(authUser.email, 'sam@example.org'));
		expect(user?.role).toBe('admin');
	});
});
