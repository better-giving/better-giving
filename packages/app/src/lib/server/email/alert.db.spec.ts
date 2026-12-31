import { adminAlert } from '@better-giving/emails';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { inviteMember, STAFF_USER_EMAIL, STAFF_USER_ID } from '../auth';
import { authUser } from '../db/auth-schema';
import { createDb, type Db } from '../db/client';
import { client, run, stmt } from '../db/database.testing';
import { alert, mailOperator } from './alert';
import { consoleLines } from './console.testing';
import type { EmailMessage, EmailProvider, SendResult } from './provider';
import { classifySmtpFailure } from './smtp-failure';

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

/** a host's refusal of a mailbox, which quotes the address twice over. */
function unknownMailbox(to: string): SendResult {
	return {
		ok: false,
		...classifySmtpFailure(new Error(`Invalid RCPT TO: <${to}> 550 5.1.1 <${to}> User unknown`))
	};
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

	it('sends to the rest and answers sent where one address is refused, logging why and not the address', async () => {
		await addMember('01950000-0000-7000-8000-000000000001', 'amara@example.org', 'Amara');
		await addMember('01950000-0000-7000-8000-000000000002', 'jonas@example.org', 'Jonas');
		const lines = consoleLines();
		const email: EmailProvider = {
			send: async (message) =>
				message.to === 'amara@example.org' ? unknownMailbox(message.to) : { ok: true, id: 'msg-2' }
		};

		expect(await mailOperator({ db, email }, MESSAGE)).toEqual({ ok: true, id: 'msg-2' });
		expect(lines).toEqual([
			{ method: 'error', line: 'an operator email did not send: rejected: 550 5.1.1' }
		]);
	});

	it('sends to the rest and answers sent where one send throws, logging what threw and not the address', async () => {
		await addMember('01950000-0000-7000-8000-000000000001', 'amara@example.org', 'Amara');
		await addMember('01950000-0000-7000-8000-000000000002', 'jonas@example.org', 'Jonas');
		const boom = Object.assign(new Error('no such user: amara@example.org'), { code: 'EENVELOPE' });
		const lines = consoleLines();
		const email: EmailProvider = {
			send: async (message) => {
				if (message.to === 'amara@example.org') throw boom;
				return { ok: true, id: 'msg-2' };
			}
		};

		expect(await mailOperator({ db, email }, MESSAGE)).toEqual({ ok: true, id: 'msg-2' });
		expect(lines).toHaveLength(1);
		expect(lines[0]?.line).toContain('an operator email failed: Error EENVELOPE\n    at ');
		expect(lines[0]?.line).not.toContain('amara');
	});

	it('answers the first failure where nobody was reached, logging each failure', async () => {
		await addMember('01950000-0000-7000-8000-000000000001', 'amara@example.org', 'Amara');
		await addMember('01950000-0000-7000-8000-000000000002', 'jonas@example.org', 'Jonas');
		const boom = new Error('connection reset');
		const lines = consoleLines();
		const email: EmailProvider = {
			send: async (message) => {
				if (message.to === 'amara@example.org') return refused('mailbox full');
				throw boom;
			}
		};

		expect(await mailOperator({ db, email }, MESSAGE)).toEqual(refused('mailbox full'));
		expect(lines).toEqual([
			{ method: 'error', line: 'an operator email did not send: rejected' },
			{ method: 'error', line: expect.stringContaining('an operator email failed: Error') }
		]);
	});

	it.each<[Extract<SendResult, { ok: false }>['reason'], string, string]>([
		['connect_failed', 'connect ECONNREFUSED 10.0.0.5:587', ': connect ECONNREFUSED 10.0.0.5:587'],
		['not_configured', '`SMTP_HOST` is not set.', ': `SMTP_HOST` is not set.'],
		[
			'auth_failed',
			'The mail host refused the credential: Invalid login: 535 5.7.8 amara@example.org rejected.',
			': 535 5.7.8'
		],
		['invalid_message', 'amara@example.org is not an address mail can go to', '']
	])('logs why a send failed as %s, never with an address', async (reason, detail, why) => {
		await addMember('01950000-0000-7000-8000-000000000001', 'amara@example.org', 'Amara');
		const lines = consoleLines();
		const send: EmailProvider['send'] = async () => ({
			ok: false,
			reason,
			detail,
			indeterminate: false
		});

		await mailOperator({ db, email: { send } }, MESSAGE);

		expect(lines).toEqual([
			{ method: 'error', line: `an operator email did not send: ${reason}${why}` }
		]);
	});

	it('throws the first failure where nobody was reached and the first send threw', async () => {
		await addMember('01950000-0000-7000-8000-000000000001', 'amara@example.org', 'Amara');
		await addMember('01950000-0000-7000-8000-000000000002', 'jonas@example.org', 'Jonas');
		const boom = new Error('connection reset');
		const lines = consoleLines();
		const email: EmailProvider = {
			send: async (message) => {
				if (message.to === 'amara@example.org') throw boom;
				return refused('unknown user');
			}
		};

		await expect(mailOperator({ db, email }, MESSAGE)).rejects.toBe(boom);
		expect(lines).toHaveLength(2);
	});
});

describe('alert', () => {
	/** `SEND_THIS_TO_WHOEVER_SET_IT_UP` sends its reader to the log for where it happened. */
	it('logs what threw and where, without the values its message repeats', async () => {
		const lines = consoleLines();
		const busy = Object.assign(new Error('SQLITE_BUSY: database is locked'), {
			code: 'SQLITE_BUSY'
		});
		const thrown = new Error('Failed query: select ?\nparams: ada@example.org', { cause: busy });

		await alert(
			{ db, email: { send: vi.fn<EmailProvider['send']>() } },
			{
				headline: 'A donor’s receipt wasn’t sent',
				giftId: 'gift-1',
				thrown,
				body: 'Check this.',
				facts: [{ label: 'Reason', value: thrown.message }],
				action: null
			}
		);

		expect(lines.map(({ method }) => method)).toEqual(['error']);
		expect(lines[0]?.line).toContain(
			'A donor’s receipt wasn’t sent: gift gift-1: Error, caused by Error SQLITE_BUSY\n    at '
		);
		expect(lines[0]?.line).toContain('alert.db.spec.ts');
		expect(lines[0]?.line).not.toContain('ada@example.org');
	});
});
