import { APIError } from 'better-auth/api';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, type Db } from '$lib/server/db/client';
import { client, run, stmt } from '$lib/server/db/database.testing';
import {
	authAccount,
	authMemberInvitation,
	authSession,
	authUser
} from '$lib/server/db/auth-schema';
import { completeGoogleSignIn, hasPasswordCredential } from './google';
import { type Auth, createAuth } from './index';
import {
	hashInvitationToken,
	inviteMember,
	redeemInvitation,
	revokeInvitation
} from './invitations';
import { resolveAuthSecret } from './signing-key';
import { removeMember } from './members';
import { STAFF_USER_EMAIL, STAFF_USER_ID } from './staff-plugin';

const ORIGIN = 'https://give.example';
const NOW = new Date('2026-02-01T12:00:00.000Z');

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

function cookieHeader(cookies: readonly string[]): string {
	return cookies.map((value) => value.split(';', 1)[0]).join('; ');
}

describe('googleMemberPlugin', () => {
	it('refuses STAFF_USER_ID even when the deployer row exists', async () => {
		await db.insert(authUser).values({
			id: STAFF_USER_ID,
			name: 'Staff',
			email: STAFF_USER_EMAIL,
			emailVerified: true,
			createdAt: NOW,
			updatedAt: NOW
		});

		await expect(
			auth.api.signInGoogleMember({
				body: { userId: STAFF_USER_ID },
				headers: new Headers({ origin: ORIGIN }),
				returnHeaders: true
			})
		).rejects.toSatisfy(
			(err: unknown) =>
				err instanceof APIError &&
				err.statusCode === 403 &&
				err.body?.code === 'STAFF_GOOGLE_SIGN_IN_FORBIDDEN'
		);
		expect(await db.select().from(authSession)).toHaveLength(0);
	});

	it('refuses missing member userId with NOT_FOUND', async () => {
		await expect(
			auth.api.signInGoogleMember({
				body: { userId: '019fb1c4-0000-7000-8000-00000000dead' },
				headers: new Headers({ origin: ORIGIN }),
				returnHeaders: true
			})
		).rejects.toSatisfy(
			(err: unknown) =>
				err instanceof APIError && err.statusCode === 404 && err.body?.code === 'MEMBER_NOT_FOUND'
		);
	});

	it('mints a resolvable session cookie for an existing member', async () => {
		const userId = '019fb1c4-0000-7000-8000-00000000beef';
		await db.insert(authUser).values({
			id: userId,
			name: 'Priya',
			email: 'priya@example.org',
			emailVerified: true,
			createdAt: NOW,
			updatedAt: NOW
		});

		const { headers } = await auth.api.signInGoogleMember({
			body: { userId },
			headers: new Headers({ origin: ORIGIN }),
			returnHeaders: true
		});

		const session = await auth.api.getSession({
			headers: new Headers({ cookie: cookieHeader(headers.getSetCookie()) })
		});
		expect(session?.user.id).toBe(userId);
		expect(session?.user.email).toBe('priya@example.org');
	});

	it('does not expose /api/auth/sign-in/google-member on auth.handler', async () => {
		const userId = '019fb1c4-0000-7000-8000-00000000cafe';
		await db.insert(authUser).values({
			id: userId,
			name: 'Priya',
			email: 'priya@example.org',
			emailVerified: true,
			createdAt: NOW,
			updatedAt: NOW
		});

		const response = await auth.handler(
			new Request(`${ORIGIN}/api/auth/sign-in/google-member`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', origin: ORIGIN },
				body: JSON.stringify({ userId })
			})
		);

		expect(response.status).toBe(404);
		expect(await db.select().from(authSession)).toHaveLength(0);
	});
});

describe('hasPasswordCredential', () => {
	it('returns true only when the user has a credential account with a non-null password', async () => {
		const googleUserId = '019fb1c4-0000-7000-8000-000000001111';
		const nullPasswordUserId = '019fb1c4-0000-7000-8000-000000002222';
		await db.insert(authUser).values([
			{
				id: googleUserId,
				name: 'Google Only',
				email: 'g@example.org',
				emailVerified: true,
				createdAt: NOW,
				updatedAt: NOW
			},
			{
				id: nullPasswordUserId,
				name: 'No Pass',
				email: 'np@example.org',
				emailVerified: true,
				createdAt: NOW,
				updatedAt: NOW
			}
		]);
		await db.insert(authAccount).values([
			{
				id: '019fb1c4-0000-7000-8000-00000000a111',
				accountId: 'google-sub-1',
				providerId: 'google',
				userId: googleUserId,
				createdAt: NOW,
				updatedAt: NOW
			},
			{
				id: '019fb1c4-0000-7000-8000-00000000a222',
				accountId: nullPasswordUserId,
				providerId: 'credential',
				userId: nullPasswordUserId,
				password: null,
				createdAt: NOW,
				updatedAt: NOW
			}
		]);

		expect(await hasPasswordCredential(db, googleUserId)).toBe(false);
		expect(await hasPasswordCredential(db, nullPasswordUserId)).toBe(false);

		const invited = await inviteMember(db, {
			email: 'pw@example.org',
			now: NOW,
			invitedBy: STAFF_USER_ID
		});
		if (!invited.ok) throw new Error('invite failed');
		const redeemed = await redeemInvitation(db, auth, {
			token: invited.token,
			name: 'PW Member',
			password: 'a-long-enough-member-password',
			headers: new Headers({ origin: ORIGIN }),
			now: NOW
		});
		if (!redeemed.ok) throw new Error('redeem failed');
		expect(await hasPasswordCredential(db, redeemed.user.id)).toBe(true);
	});
});

describe('completeGoogleSignIn', () => {
	it('refuses empty email, staff identifier, and uninvited strangers', async () => {
		for (const email of ['', '   ', STAFF_USER_EMAIL]) {
			expect(
				await completeGoogleSignIn(db, auth, {
					sub: 'sub-1',
					email,
					name: 'Staff',
					joinTokenHash: null,
					headers: new Headers({ origin: ORIGIN }),
					now: NOW
				})
			).toEqual({ ok: false, reason: 'not_a_member' });
		}

		expect(
			await completeGoogleSignIn(db, auth, {
				sub: 'sub-stranger',
				email: 'stranger@example.org',
				name: 'Stranger',
				joinTokenHash: null,
				headers: new Headers({ origin: ORIGIN }),
				now: NOW
			})
		).toEqual({ ok: false, reason: 'not_a_member' });
		expect(await db.select().from(authUser)).toHaveLength(0);
	});

	it('links Google sub on first sign-in for an existing member and reuses it on repeat sign-in', async () => {
		const userId = '019fb1c4-0000-7000-8000-000000003333';
		await db.insert(authUser).values({
			id: userId,
			name: 'Priya',
			email: 'priya@example.org',
			emailVerified: false,
			createdAt: NOW,
			updatedAt: NOW
		});

		const first = await completeGoogleSignIn(db, auth, {
			sub: 'google-sub-priya',
			email: '  Priya@Example.ORG ',
			name: 'Priya Updated',
			joinTokenHash: null,
			headers: new Headers({ origin: ORIGIN }),
			now: NOW
		});
		expect(first.ok).toBe(true);
		if (!first.ok) return;
		expect(first.user).toEqual({ id: userId, email: 'priya@example.org', name: 'Priya' });

		const session = await auth.api.getSession({
			headers: new Headers({ cookie: cookieHeader(first.cookies) })
		});
		expect(session?.user.id).toBe(userId);
		expect(session?.user.emailVerified).toBe(true);

		const accounts = await db.select().from(authAccount).where(eq(authAccount.userId, userId));
		expect(accounts).toHaveLength(1);
		expect(accounts[0]?.providerId).toBe('google');
		expect(accounts[0]?.accountId).toBe('google-sub-priya');

		const second = await completeGoogleSignIn(db, auth, {
			sub: 'google-sub-priya',
			email: 'priya@example.org',
			name: 'Priya',
			joinTokenHash: null,
			headers: new Headers({ origin: ORIGIN }),
			now: NOW
		});
		expect(second.ok).toBe(true);
		expect(await db.select().from(authAccount).where(eq(authAccount.userId, userId))).toHaveLength(
			1
		);
	});

	it('refuses a Google sub already linked to staff or a different member, and refuses a conflicting sub for an existing member', async () => {
		const priyaId = '019fb1c4-0000-7000-8000-000000004444';
		const anaId = '019fb1c4-0000-7000-8000-000000005555';
		await db.insert(authUser).values([
			{
				id: STAFF_USER_ID,
				name: 'Staff',
				email: STAFF_USER_EMAIL,
				emailVerified: true,
				createdAt: NOW,
				updatedAt: NOW
			},
			{
				id: priyaId,
				name: 'Priya',
				email: 'priya@example.org',
				emailVerified: true,
				createdAt: NOW,
				updatedAt: NOW
			},
			{
				id: anaId,
				name: 'Ana',
				email: 'ana@example.org',
				emailVerified: true,
				createdAt: NOW,
				updatedAt: NOW
			}
		]);
		await db.insert(authAccount).values([
			{
				id: '019fb1c4-0000-7000-8000-00000000b111',
				accountId: 'sub-staff',
				providerId: 'google',
				userId: STAFF_USER_ID,
				createdAt: NOW,
				updatedAt: NOW
			},
			{
				id: '019fb1c4-0000-7000-8000-00000000b222',
				accountId: 'sub-priya',
				providerId: 'google',
				userId: priyaId,
				createdAt: NOW,
				updatedAt: NOW
			}
		]);

		expect(
			await completeGoogleSignIn(db, auth, {
				sub: 'sub-staff',
				email: 'ana@example.org',
				name: 'Ana',
				joinTokenHash: null,
				headers: new Headers({ origin: ORIGIN }),
				now: NOW
			})
		).toEqual({ ok: false, reason: 'not_a_member' });

		expect(
			await completeGoogleSignIn(db, auth, {
				sub: 'sub-priya',
				email: 'ana@example.org',
				name: 'Ana',
				joinTokenHash: null,
				headers: new Headers({ origin: ORIGIN }),
				now: NOW
			})
		).toEqual({ ok: false, reason: 'not_a_member' });

		expect(
			await completeGoogleSignIn(db, auth, {
				sub: 'sub-other',
				email: 'priya@example.org',
				name: 'Priya',
				joinTokenHash: null,
				headers: new Headers({ origin: ORIGIN }),
				now: NOW
			})
		).toEqual({ ok: false, reason: 'not_a_member' });
	});

	it('refuses a Google sub already linked to another member during invitation redemption and refuses blank sub', async () => {
		const priyaId = '019fb1c4-0000-7000-8000-000000006666';
		await db.insert(authUser).values({
			id: priyaId,
			name: 'Priya',
			email: 'priya@example.org',
			emailVerified: true,
			createdAt: NOW,
			updatedAt: NOW
		});
		await db.insert(authAccount).values({
			id: '019fb1c4-0000-7000-8000-00000000b333',
			accountId: 'sub-priya',
			providerId: 'google',
			userId: priyaId,
			createdAt: NOW,
			updatedAt: NOW
		});

		const invited = await inviteMember(db, {
			email: 'new-invitee@example.org',
			now: NOW,
			invitedBy: STAFF_USER_ID
		});
		if (!invited.ok) throw new Error('invite failed');

		expect(
			await completeGoogleSignIn(db, auth, {
				sub: 'sub-priya',
				email: 'new-invitee@example.org',
				name: 'New Invitee',
				joinTokenHash: null,
				headers: new Headers({ origin: ORIGIN }),
				now: NOW
			})
		).toEqual({ ok: false, reason: 'not_a_member' });

		const users = await db.select().from(authUser);
		expect(users).toHaveLength(1);
		const [inviteRow] = await db.select().from(authMemberInvitation);
		expect(inviteRow?.acceptedAt).toBeNull();

		expect(
			await completeGoogleSignIn(db, auth, {
				sub: '   ',
				email: 'new-invitee@example.org',
				name: 'New Invitee',
				joinTokenHash: null,
				headers: new Headers({ origin: ORIGIN }),
				now: NOW
			})
		).toEqual({ ok: false, reason: 'failed' });
	});

	it('redeems a live invitation on login flow without joinTokenHash and mints a Google-only member session', async () => {
		const invited = await inviteMember(db, {
			email: 'ana@example.org',
			now: NOW,
			invitedBy: STAFF_USER_ID
		});
		if (!invited.ok) throw new Error('invite failed');

		const result = await completeGoogleSignIn(db, auth, {
			sub: 'sub-ana',
			email: 'Ana@Example.ORG',
			name: '   ',
			joinTokenHash: null,
			headers: new Headers({ origin: ORIGIN }),
			now: NOW
		});

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.user.email).toBe('ana@example.org');
		expect(result.user.name).toBe('ana');
		expect(await hasPasswordCredential(db, result.user.id)).toBe(false);

		const session = await auth.api.getSession({
			headers: new Headers({ cookie: cookieHeader(result.cookies) })
		});
		expect(session?.user.id).toBe(result.user.id);
		expect(session?.user.emailVerified).toBe(true);

		const [invRow] = await db
			.select()
			.from(authMemberInvitation)
			.where(eq(authMemberInvitation.email, 'ana@example.org'));
		expect(invRow?.acceptedAt?.getTime()).toBe(NOW.getTime());
	});

	it('enforces joinTokenHash email match (invite_mismatch) and dead join links (failed)', async () => {
		const invited = await inviteMember(db, {
			email: 'ana@example.org',
			now: NOW,
			invitedBy: STAFF_USER_ID
		});
		if (!invited.ok) throw new Error('invite failed');
		const tokenHash = await hashInvitationToken(invited.token);

		const mismatch = await completeGoogleSignIn(db, auth, {
			sub: 'sub-other',
			email: 'other@example.org',
			name: 'Other',
			joinTokenHash: tokenHash,
			headers: new Headers({ origin: ORIGIN }),
			now: NOW
		});
		expect(mismatch).toEqual({ ok: false, reason: 'invite_mismatch' });

		const [stillLive] = await db
			.select()
			.from(authMemberInvitation)
			.where(eq(authMemberInvitation.email, 'ana@example.org'));
		expect(stillLive?.acceptedAt).toBeNull();

		const deadJoin = await completeGoogleSignIn(db, auth, {
			sub: 'sub-ana',
			email: 'ana@example.org',
			name: 'Ana',
			joinTokenHash: '00'.repeat(32),
			headers: new Headers({ origin: ORIGIN }),
			now: NOW
		});
		expect(deadJoin).toEqual({ ok: false, reason: 'failed' });
		expect(await db.select().from(authUser)).toHaveLength(0);

		const okJoin = await completeGoogleSignIn(db, auth, {
			sub: 'sub-ana',
			email: 'ana@example.org',
			name: 'Ana',
			joinTokenHash: tokenHash,
			headers: new Headers({ origin: ORIGIN }),
			now: NOW
		});
		expect(okJoin.ok).toBe(true);
	});

	it('rolls back user and Google account when invitation is revoked mid-batch', async () => {
		const invited = await inviteMember(db, {
			email: 'race@example.org',
			now: NOW,
			invitedBy: STAFF_USER_ID
		});
		if (!invited.ok) throw new Error('invite failed');
		const [invRow] = await db
			.select()
			.from(authMemberInvitation)
			.where(eq(authMemberInvitation.email, 'race@example.org'));
		if (!invRow) throw new Error('missing invitation');

		const racingDb = new Proxy(db, {
			get(target, prop) {
				if (prop === 'batch') {
					return async (statements: Parameters<Db['batch']>[0]) => {
						await revokeInvitation(db, { id: invRow.id, now: NOW });
						return target.batch(statements);
					};
				}
				const value: unknown = Reflect.get(target, prop, target);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		});

		const result = await completeGoogleSignIn(racingDb, auth, {
			sub: 'sub-race',
			email: 'race@example.org',
			name: 'Race',
			joinTokenHash: null,
			headers: new Headers({ origin: ORIGIN }),
			now: NOW
		});

		expect(result).toEqual({ ok: false, reason: 'failed' });
		expect(await db.select().from(authUser)).toHaveLength(0);
		expect(await db.select().from(authAccount)).toHaveLength(0);
		expect(await db.select().from(authSession)).toHaveLength(0);
		const [after] = await db
			.select()
			.from(authMemberInvitation)
			.where(eq(authMemberInvitation.id, invRow.id));
		expect(after?.acceptedAt).toBeNull();
	});

	it('links an existing member idempotently under concurrent Google callbacks without creating duplicate auth_account rows', async () => {
		const userId = '019fb1c4-0000-7000-8000-000000006666';
		await db.insert(authUser).values({
			id: userId,
			name: 'Priya',
			email: 'priya@example.org',
			emailVerified: false,
			createdAt: NOW,
			updatedAt: NOW
		});

		const [first, second] = await Promise.all([
			completeGoogleSignIn(db, auth, {
				sub: 'google-sub-priya',
				email: 'priya@example.org',
				name: 'Priya',
				joinTokenHash: null,
				headers: new Headers({ origin: ORIGIN }),
				now: NOW
			}),
			completeGoogleSignIn(db, auth, {
				sub: 'google-sub-priya',
				email: 'priya@example.org',
				name: 'Priya',
				joinTokenHash: null,
				headers: new Headers({ origin: ORIGIN }),
				now: NOW
			})
		]);

		expect(first.ok).toBe(true);
		expect(second.ok).toBe(true);
		const accounts = await db.select().from(authAccount).where(eq(authAccount.userId, userId));
		expect(accounts).toHaveLength(1);
		expect(accounts[0]?.providerId).toBe('google');
		expect(accounts[0]?.accountId).toBe('google-sub-priya');
		const [user] = await db.select().from(authUser).where(eq(authUser.id, userId));
		expect(user?.emailVerified).toBe(true);
	});

	it('refuses with not_a_member when a concurrent link wins with a different Google sub', async () => {
		const userId = '019fb1c4-0000-7000-8000-000000007777';
		await db.insert(authUser).values({
			id: userId,
			name: 'Priya',
			email: 'priya@example.org',
			emailVerified: true,
			createdAt: NOW,
			updatedAt: NOW
		});

		const racingDb = new Proxy(db, {
			get(target, prop) {
				if (prop === 'batch') {
					return async (statements: Parameters<Db['batch']>[0]) => {
						await db.insert(authAccount).values({
							id: '019fb1c4-0000-7000-8000-00000000c111',
							accountId: 'sub-winner',
							providerId: 'google',
							userId,
							createdAt: NOW,
							updatedAt: NOW
						});
						return target.batch(statements);
					};
				}
				const value: unknown = Reflect.get(target, prop, target);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		});

		const result = await completeGoogleSignIn(racingDb, auth, {
			sub: 'sub-loser',
			email: 'priya@example.org',
			name: 'Priya',
			joinTokenHash: null,
			headers: new Headers({ origin: ORIGIN }),
			now: NOW
		});

		expect(result).toEqual({ ok: false, reason: 'not_a_member' });
		const accounts = await db.select().from(authAccount).where(eq(authAccount.userId, userId));
		expect(accounts).toHaveLength(1);
		expect(accounts[0]?.accountId).toBe('sub-winner');
	});

	it('returns failed without leaking secrets when member is removed before linking', async () => {
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const userId = '019fb1c4-0000-7000-8000-000000008888';
		await db.insert(authUser).values({
			id: userId,
			name: 'Priya',
			email: 'priya@example.org',
			emailVerified: false,
			createdAt: NOW,
			updatedAt: NOW
		});

		const racingDb = new Proxy(db, {
			get(target, prop) {
				if (prop === 'batch') {
					return async (statements: Parameters<Db['batch']>[0]) => {
						await removeMember(db, { id: userId, now: NOW });
						return target.batch(statements);
					};
				}
				const value: unknown = Reflect.get(target, prop, target);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		});

		const result = await completeGoogleSignIn(racingDb, auth, {
			sub: 'google-sub-priya',
			email: 'priya@example.org',
			name: 'Priya',
			joinTokenHash: null,
			headers: new Headers({ origin: ORIGIN, cookie: 'secret-session=super-secret-token' }),
			now: NOW
		});

		expect(result).toEqual({ ok: false, reason: 'failed' });
		const logged = errorSpy.mock.calls.flat().join(' ');
		expect(logged).toContain('SQLITE_CONSTRAINT_FOREIGNKEY');
		expect(logged).not.toContain('super-secret-token');
		expect(await db.select().from(authAccount).where(eq(authAccount.userId, userId))).toHaveLength(
			0
		);
	});

	it('returns failed when a concurrent link wins and the member is removed before re-reading the winning row', async () => {
		const userId = '019fb1c4-0000-7000-8000-000000009999';
		await db.insert(authUser).values({
			id: userId,
			name: 'Priya',
			email: 'priya@example.org',
			emailVerified: true,
			createdAt: NOW,
			updatedAt: NOW
		});

		const racingDb = new Proxy(db, {
			get(target, prop) {
				if (prop === 'batch') {
					return async (statements: Parameters<Db['batch']>[0]) => {
						await db.insert(authAccount).values({
							id: '019fb1c4-0000-7000-8000-00000000c222',
							accountId: 'sub-winner',
							providerId: 'google',
							userId,
							createdAt: NOW,
							updatedAt: NOW
						});
						const result = await target.batch(statements);
						await removeMember(db, { id: userId, now: NOW });
						return result;
					};
				}
				const value: unknown = Reflect.get(target, prop, target);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		});

		const result = await completeGoogleSignIn(racingDb, auth, {
			sub: 'sub-loser',
			email: 'priya@example.org',
			name: 'Priya',
			joinTokenHash: null,
			headers: new Headers({ origin: ORIGIN }),
			now: NOW
		});

		expect(result).toEqual({ ok: false, reason: 'failed' });
	});
});
