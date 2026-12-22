import { adminAlert } from '@better-giving/emails';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { inviteMember, STAFF_USER_EMAIL, STAFF_USER_ID } from '../auth';
import { authUser } from '../db/auth-schema';
import { createDb, type Db } from '../db/client';
import { client, run, stmt } from '../db/database.testing';
import { alert, mailOperator } from './alert';
import type { EmailMessage, EmailProvider, SendResult } from './provider';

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

const MESSAGE = adminAlert.template({
	headline: 'Alert',
	body: 'Check this.',
	facts: [],
	action: null
});

function refused(detail: string): SendResult {
	return { ok: false, reason: 'rejected', detail, indeterminate: false };
}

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
			invitedBy: null
		});
		const send = vi.fn<EmailProvider['send']>();

		const result = await mailOperator({ db, email: { send } }, MESSAGE);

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
			invitedBy: null
		});
		const sent: EmailMessage[] = [];
		const email: EmailProvider = {
			send: async (message) => {
				sent.push(message);
				return { ok: true, id: `msg-${sent.length}` };
			}
		};

		const result = await mailOperator({ db, email }, MESSAGE);

		expect(result).toEqual({ ok: true, id: 'msg-1' });
		expect(sent.map((m) => m.to)).toEqual(['amara@example.org', 'jonas@example.org']);
	});

	it('sends to the rest and answers sent where one address is refused, logging that address', async () => {
		await addMember('01950000-0000-7000-8000-000000000001', 'amara@example.org', 'Amara');
		await addMember('01950000-0000-7000-8000-000000000002', 'jonas@example.org', 'Jonas');
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		onTestFinished(() => logged.mockRestore());
		const email: EmailProvider = {
			send: async (message) =>
				message.to === 'amara@example.org' ? refused('mailbox full') : { ok: true, id: 'msg-2' }
		};

		expect(await mailOperator({ db, email }, MESSAGE)).toEqual({ ok: true, id: 'msg-2' });
		expect(logged.mock.calls).toEqual([
			['operator email to amara@example.org did not send:', 'rejected', 'mailbox full']
		]);
	});

	it('sends to the rest and answers sent where one send throws, logging that address', async () => {
		await addMember('01950000-0000-7000-8000-000000000001', 'amara@example.org', 'Amara');
		await addMember('01950000-0000-7000-8000-000000000002', 'jonas@example.org', 'Jonas');
		const boom = new Error('socket hang up');
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		onTestFinished(() => logged.mockRestore());
		const email: EmailProvider = {
			send: async (message) => {
				if (message.to === 'amara@example.org') throw boom;
				return { ok: true, id: 'msg-2' };
			}
		};

		expect(await mailOperator({ db, email }, MESSAGE)).toEqual({ ok: true, id: 'msg-2' });
		expect(logged.mock.calls).toEqual([['operator email to amara@example.org failed:', boom]]);
	});

	it('answers the first failure where nobody was reached, logging each address', async () => {
		await addMember('01950000-0000-7000-8000-000000000001', 'amara@example.org', 'Amara');
		await addMember('01950000-0000-7000-8000-000000000002', 'jonas@example.org', 'Jonas');
		const boom = new Error('connection reset');
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		onTestFinished(() => logged.mockRestore());
		const email: EmailProvider = {
			send: async (message) => {
				if (message.to === 'amara@example.org') return refused('mailbox full');
				throw boom;
			}
		};

		expect(await mailOperator({ db, email }, MESSAGE)).toEqual(refused('mailbox full'));
		expect(logged.mock.calls).toEqual([
			['operator email to amara@example.org did not send:', 'rejected', 'mailbox full'],
			['operator email to jonas@example.org failed:', boom]
		]);
	});

	it('throws the first failure where nobody was reached and the first send threw', async () => {
		await addMember('01950000-0000-7000-8000-000000000001', 'amara@example.org', 'Amara');
		await addMember('01950000-0000-7000-8000-000000000002', 'jonas@example.org', 'Jonas');
		const boom = new Error('connection reset');
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		onTestFinished(() => logged.mockRestore());
		const email: EmailProvider = {
			send: async (message) => {
				if (message.to === 'amara@example.org') throw boom;
				return refused('unknown user');
			}
		};

		await expect(mailOperator({ db, email }, MESSAGE)).rejects.toBe(boom);
		expect(logged).toHaveBeenCalledTimes(2);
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
});
