import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../db/client';
import { donation } from '../db/schema';
import { consoleLines } from '../email/console.testing';
import type { EmailMessage, EmailProvider } from '../email/provider';
import { parseHeaderValue } from '../email/smtp-config';
import type { PaymentProvider } from '../payments/provider';
import type { SettleDeps } from './delivery';
import { sendTributeNotice } from './tribute-notice';
import { soleProcessor } from '../payments/processors.testing';
import { client, run, stmt } from '$lib/server/db/database.testing';

// the one sender of the tribute notice, against a real database: who it writes to, what it stamps, and
// what a second call for a gift already notified does.
//
// the database is real because the claim is the whole subject — `tribute_notified_at` set only
// over a row where it is still null is a property of the statement rather than of this module's
// control flow, and standing in for the database would only prove the stand-in (CLAUDE.md).
//
// it is driven directly rather than through ./settle.ts or ./collect.ts, the same as
// ./receipt.db.spec.ts: both of those reach this module and neither may be what makes "one
// notice per family" true.

const CONTACT_ID = '019fb300-0000-7000-8000-000000000020';
const DONATION_ID = '019fb300-0000-7000-8000-000000000021';

let db: Db;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	for (const table of [
		'payment',
		'line_item',
		'gift_match',
		'donation',
		'contact',
		'org_profile'
	]) {
		await run(stmt(`delete from ${table}`));
	}
	await run(
		stmt(
			`insert into contact (id, kind, display_name, primary_email, created_at, updated_at)
		 values (?, 'individual', 'Ada Okafor', 'ada@example.org', 0, 0)`,
			CONTACT_ID
		)
	);
	await run(
		stmt(
			`insert into donation (id, contact_id, total_minor, currency, fee_minor, received_at,
		                       created_at, tribute_kind, tribute_honoree, tribute_notify_name,
		                       tribute_notify_email)
		 values (?, ?, 2500, 'USD', 0, 1754222400000, 0, 'memory', 'Chidi Okafor', 'Ngozi Okafor',
		         'ngozi@example.org')`,
			DONATION_ID,
			CONTACT_ID
		)
	);
	await run(stmt('delete from auth_user'));
	await run(
		stmt(`insert into auth_user (id, name, email, email_verified, created_at, updated_at)
		 values ('01900000-0000-7000-8000-00000000a001', 'Hope Ops', 'ops@hope.example', 1, 0, 0)`)
	);
});

/** the organisation's details. only the registered name is what this notice cannot be written without. */
const orgProfile = () =>
	run(
		stmt(`insert into org_profile (id, legal_name, tax_id, deductibility_statement, address_line1,
		                          city, country, created_at, updated_at)
		 values ('default', 'Hope Foundation', '12-3456789', 'No goods or services were provided.',
		         '1 Main St', 'Springfield', 'US', 0, 0)`)
	);

function mailer(ok = true) {
	const sent: EmailMessage[] = [];
	const port: EmailProvider = {
		async send(message) {
			sent.push(message);
			return ok
				? { ok: true }
				: { ok: false, reason: 'connect_failed', detail: 'no route to host', indeterminate: false };
		}
	};
	return { port, sent };
}

/**
 * the payment port, which this module never calls.
 *
 * every method refuses, so a notice that reached the processor for anything would fail here rather
 * than pass quietly — which is the claim `SettleDeps` in ./delivery.ts makes about this consumer.
 */
const provider = new Proxy({} as PaymentProvider, {
	get: (_, name) => async () => {
		throw new Error(`the tribute notice path called ${String(name)} on the payment port`);
	}
});

const deps = (email: EmailProvider): SettleDeps => ({
	db,
	provider,
	processors: soleProcessor(provider),
	email
});

const target = (over: Partial<Parameters<typeof sendTributeNotice>[1]> = {}) => ({
	donationId: DONATION_ID,
	donorName: 'Ada Okafor' as string | null,
	tributeKind: 'memory' as string | null,
	tributeHonoree: 'Chidi Okafor' as string | null,
	notifyName: 'Ngozi Okafor' as string | null,
	notifyEmail: 'ngozi@example.org' as string | null,
	notifyMessage: null as string | null,
	...over
});

const stampOf = async () => {
	const [row] = await db.select().from(donation).where(eq(donation.id, DONATION_ID));
	return row?.tributeNotifiedAt ?? null;
};

describe('sendTributeNotice()', () => {
	beforeEach(orgProfile);

	it('writes to the person the donor named and stamps the gift', async () => {
		const mail = mailer();

		const outcome = await sendTributeNotice(deps(mail.port), target());

		expect(outcome).toBe('sent');
		expect(mail.sent.map((m) => m.to)).toEqual(['ngozi@example.org']);
		expect(mail.sent[0]?.text).not.toContain('A message from');
		expect(await stampOf()).not.toBeNull();
	});

	it('includes the personal message in both arms when present', async () => {
		const mail = mailer();

		const outcome = await sendTributeNotice(
			deps(mail.port),
			target({ notifyMessage: 'Thinking of Chidi.\nSending love.' })
		);

		expect(outcome).toBe('sent');
		expect(mail.sent[0]?.text).toContain(
			'A message from Ada Okafor\nThinking of Chidi.\nSending love.'
		);
		expect(mail.sent[0]?.html).toContain('Thinking of Chidi.<br/>Sending love.');
	});

	/**
	 * the honoree comes off a public endpoint whose caller can send any string, and a line break in
	 * a subject is a refusal at the SMTP transport, which reads the subject through the same
	 * `parseHeaderValue` this mailer does. the notice reaches the family on one line instead.
	 */
	it.each([
		{
			kind: 'carries a line break',
			honoree: 'Ann\r\nBcc: x@y',
			subject: 'in memory of Ann Bcc: x@y'
		},
		{ kind: 'is ordinary', honoree: 'Chidi Okafor', subject: 'in memory of Chidi Okafor' }
	])(
		'reaches the transport with a one-line subject where the honoree $kind',
		async ({ honoree, subject }) => {
			const mail = mailer();
			const transport: EmailProvider = {
				async send(message) {
					const header = parseHeaderValue('subject line', message.subject);
					if (!header.ok) {
						return {
							ok: false,
							reason: 'invalid_message',
							detail: header.detail,
							indeterminate: false
						};
					}
					return mail.port.send(message);
				}
			};

			const outcome = await sendTributeNotice(deps(transport), target({ tributeHonoree: honoree }));

			expect(outcome).toBe('sent');
			expect(mail.sent.map((m) => m.subject)).toEqual([`A gift was made ${subject}`]);
		}
	);

	/**
	 * the guard that makes "once per series" hold.
	 *
	 * ./collect.ts writes both notify columns null on every collection after the one that opened the
	 * commitment (../db/schema.ts, `tribute_notified_at`), so a later collection arrives here naming
	 * nobody — and this is the arm that answers it. it costs no query, which is what keeps a monthly
	 * gift from claiming a stamp on every charge for a year.
	 */
	it('sends nothing and claims nothing where nobody was named', async () => {
		const mail = mailer();

		const outcome = await sendTributeNotice(
			deps(mail.port),
			target({ notifyName: null, notifyEmail: null })
		);

		expect(outcome).toBe('nobody_to_tell');
		expect(mail.sent).toHaveLength(0);
		expect(await stampOf()).toBeNull();
	});

	it('sends nothing for a gift already notified, and keeps the stamp it had', async () => {
		const first = mailer();
		await sendTributeNotice(deps(first.port), target());
		const stamped = await stampOf();

		const again = mailer();
		const outcome = await sendTributeNotice(deps(again.port), target());

		// the claim is what refuses it, so a redelivered webhook cannot tell one family twice by
		// reasoning its way to the same gift.
		expect(outcome).toBe('not_sent');
		expect(again.sent).toHaveLength(0);
		expect(await stampOf()).toEqual(stamped);
	});

	it('hands the claim back when the send fails, and can send on the next attempt', async () => {
		const outcome = await sendTributeNotice(deps(mailer(false).port), target());

		// the claim is taken before the mail, so a send that failed has to give it back: a gift left
		// reading "told" over a notice nobody got is a family nothing will ever tell.
		expect(outcome).toBe('not_sent');
		expect(await stampOf()).toBeNull();

		const retry = mailer();
		await sendTributeNotice(deps(retry.port), target());

		expect(retry.sent.map((m) => m.to)).toEqual(['ngozi@example.org']);
		expect(await stampOf()).not.toBeNull();
	});

	it('hands the claim back when the step faults outright, and logs the cause', async () => {
		const lines = consoleLines();
		const broken: EmailProvider = {
			async send() {
				throw new Error('the socket went away');
			}
		};

		// the alert goes out over the same transport, so this is also the case where reporting the
		// fault faults. neither may raise: the caller has already committed the gift to the books.
		await expect(sendTributeNotice(deps(broken), target())).resolves.toBe('not_sent');
		expect(await stampOf()).toBeNull();
		expect(lines).toContainEqual({
			method: 'error',
			line: expect.stringContaining(
				`The person a donor asked you to notify wasn’t told: gift ${target().donationId}: Error\n    at `
			)
		});
	});
});

describe('sendTributeNotice() — a deployment that cannot write one yet', () => {
	it('hands the claim back and leaves the family untold', async () => {
		const mail = mailer();

		// no `org_profile` row, so the notice refuses rather than reaching a grieving family from an
		// organisation that cannot name itself (../email/tribute.ts).
		const outcome = await sendTributeNotice(deps(mail.port), target());

		expect(outcome).toBe('not_sent');
		expect(mail.sent.map((m) => m.to)).not.toContain('ngozi@example.org');
		expect(await stampOf()).toBeNull();
	});
});
