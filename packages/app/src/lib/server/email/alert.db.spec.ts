import { adminAlert } from '@better-giving/emails';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { inviteMember, STAFF_USER_EMAIL, STAFF_USER_ID } from '../auth';
import { authUser } from '../db/auth-schema';
import { createDb, type Db } from '../db/client';
import { client, run, stmt } from '../db/database.testing';
import { alert, mailOperator } from './alert';
import type { EmailMessage, EmailProvider } from './provider';

const NOW = new Date('2026-12-17T00:00:00.000Z');

let db: Db;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	for (const table of ['auth_member_invitation', 'auth_user', 'org_profile']) {
		await run(stmt(`delete from ${table}`));
	}
});

async function addMember(id: string, email: string, name: string) {
	await db.insert(authUser).values({
		id,
		name,
		email,
		emailVerified: true,
		createdAt: NOW,
		updatedAt: NOW
	});
}

describe('mailOperator', () => {
	it('returns no_address when no members have joined, ignoring deployer and pending invites', async () => {
		await addMember(STAFF_USER_ID, STAFF_USER_EMAIL, 'Staff');
		await inviteMember(db, {
			email: 'pending@example.org',
			now: NOW,
			actor: STAFF_USER_ID,
			role: 'member'
		});
		const send = vi.fn<EmailProvider['send']>();

		const result = await mailOperator(
			{ db, email: { send } },
			adminAlert.template({ headline: 'Test', body: 'Body', facts: [], action: null })
		);

		expect(result).toBe('no_address');
		expect(send).not.toHaveBeenCalled();
	});

	it('sends to every joined member and skips pending invitations', async () => {
		await addMember(STAFF_USER_ID, STAFF_USER_EMAIL, 'Staff');
		await addMember('01950000-0000-7000-8000-000000000001', 'amara@example.org', 'Amara');
		await addMember('01950000-0000-7000-8000-000000000002', 'jonas@example.org', 'Jonas');
		await inviteMember(db, {
			email: 'priya@example.org',
			now: NOW,
			actor: STAFF_USER_ID,
			role: 'member'
		});
		const sent: EmailMessage[] = [];
		const email: EmailProvider = {
			send: async (message) => {
				sent.push(message);
				return { ok: true, id: `msg-${sent.length}` };
			}
		};

		const result = await mailOperator(
			{ db, email },
			adminAlert.template({ headline: 'Alert', body: 'Check this.', facts: [], action: null })
		);

		expect(result).toEqual({ ok: true, id: 'msg-1' });
		expect(sent.map((m) => m.to)).toEqual(['amara@example.org', 'jonas@example.org']);
	});

	it('continues delivering to remaining members if one send fails and returns the failure', async () => {
		await addMember('01950000-0000-7000-8000-000000000001', 'amara@example.org', 'Amara');
		await addMember('01950000-0000-7000-8000-000000000002', 'jonas@example.org', 'Jonas');
		const attempted: string[] = [];
		const email: EmailProvider = {
			send: async (message) => {
				attempted.push(message.to);
				if (message.to === 'amara@example.org') {
					return { ok: false, reason: 'rejected', detail: 'mailbox full', indeterminate: false };
				}
				return { ok: true, id: 'msg-2' };
			}
		};

		const result = await mailOperator(
			{ db, email },
			adminAlert.template({ headline: 'Alert', body: 'Check this.', facts: [], action: null })
		);

		expect(attempted).toEqual(['amara@example.org', 'jonas@example.org']);
		expect(result).toEqual({
			ok: false,
			reason: 'rejected',
			detail: 'mailbox full',
			indeterminate: false
		});
	});

	it('logs secondary failures when more than one recipient returns a failure and returns the first', async () => {
		await addMember('01950000-0000-7000-8000-000000000001', 'amara@example.org', 'Amara');
		await addMember('01950000-0000-7000-8000-000000000002', 'jonas@example.org', 'Jonas');
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		onTestFinished(() => logged.mockRestore());
		const email: EmailProvider = {
			send: async (message) =>
				message.to === 'amara@example.org'
					? { ok: false, reason: 'rejected', detail: 'mailbox full', indeterminate: false }
					: { ok: false, reason: 'rejected', detail: 'unknown user', indeterminate: false }
		};

		const result = await mailOperator(
			{ db, email },
			adminAlert.template({ headline: 'Alert', body: 'Check this.', facts: [], action: null })
		);

		expect(result).toEqual({
			ok: false,
			reason: 'rejected',
			detail: 'mailbox full',
			indeterminate: false
		});
		expect(logged).toHaveBeenCalledWith(
			'operator email to jonas@example.org did not send:',
			'rejected',
			'unknown user'
		);
	});

	it('continues delivering to remaining members if one send throws and rethrows that error', async () => {
		await addMember('01950000-0000-7000-8000-000000000001', 'amara@example.org', 'Amara');
		await addMember('01950000-0000-7000-8000-000000000002', 'jonas@example.org', 'Jonas');
		const attempted: string[] = [];
		const boom = new Error('socket hang up');
		const email: EmailProvider = {
			send: async (message) => {
				attempted.push(message.to);
				if (message.to === 'amara@example.org') throw boom;
				return { ok: true, id: 'msg-2' };
			}
		};

		await expect(
			mailOperator(
				{ db, email },
				adminAlert.template({ headline: 'Alert', body: 'Check this.', facts: [], action: null })
			)
		).rejects.toBe(boom);
		expect(attempted).toEqual(['amara@example.org', 'jonas@example.org']);
	});

	it('logs a later throw when an earlier recipient already returned a failure', async () => {
		await addMember('01950000-0000-7000-8000-000000000001', 'amara@example.org', 'Amara');
		await addMember('01950000-0000-7000-8000-000000000002', 'jonas@example.org', 'Jonas');
		const boom = new Error('connection reset');
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		onTestFinished(() => logged.mockRestore());
		const email: EmailProvider = {
			send: async (message) => {
				if (message.to === 'amara@example.org') {
					return { ok: false, reason: 'rejected', detail: 'mailbox full', indeterminate: false };
				}
				throw boom;
			}
		};

		const result = await mailOperator(
			{ db, email },
			adminAlert.template({ headline: 'Alert', body: 'Check this.', facts: [], action: null })
		);

		expect(result).toEqual({
			ok: false,
			reason: 'rejected',
			detail: 'mailbox full',
			indeterminate: false
		});
		expect(logged).toHaveBeenCalledWith('operator email failed:', boom);
	});

	it('alert delivers to every joined member in order', async () => {
		await addMember('01950000-0000-7000-8000-000000000001', 'amara@example.org', 'Amara');
		await addMember('01950000-0000-7000-8000-000000000002', 'jonas@example.org', 'Jonas');
		const sent: string[] = [];
		const email: EmailProvider = {
			send: async (message) => {
				sent.push(message.to);
				return { ok: true, id: `msg-${sent.length}` };
			}
		};

		await alert(
			{ db, email },
			{ headline: 'Gift issue', body: 'Check Gifts.', facts: [], action: null }
		);

		expect(sent).toEqual(['amara@example.org', 'jonas@example.org']);
	});

	it('logs secondary throws when more than one recipient throws and rethrows the first', async () => {
		await addMember('01950000-0000-7000-8000-000000000001', 'amara@example.org', 'Amara');
		await addMember('01950000-0000-7000-8000-000000000002', 'jonas@example.org', 'Jonas');
		const first = new Error('first socket failure');
		const second = new Error('second socket failure');
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		onTestFinished(() => logged.mockRestore());
		const email: EmailProvider = {
			send: async (message) => {
				if (message.to === 'amara@example.org') throw first;
				throw second;
			}
		};

		await expect(
			mailOperator(
				{ db, email },
				adminAlert.template({ headline: 'Alert', body: 'Check this.', facts: [], action: null })
			)
		).rejects.toBe(first);
		expect(logged).toHaveBeenCalledWith('operator email to jonas@example.org failed:', second);
	});

	it('alert logs when delivery fails', async () => {
		await addMember('01950000-0000-7000-8000-000000000001', 'amara@example.org', 'Amara');
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		onTestFinished(() => logged.mockRestore());
		const email: EmailProvider = {
			send: async () => ({
				ok: false,
				reason: 'rejected',
				detail: 'mailbox full',
				indeterminate: false
			})
		};

		await alert(
			{ db, email },
			{ headline: 'Gift issue', body: 'Check Gifts.', facts: [], action: null }
		);

		expect(logged).toHaveBeenCalledWith(
			'operator alert email did not send:',
			'rejected',
			'mailbox full'
		);
	});
});
