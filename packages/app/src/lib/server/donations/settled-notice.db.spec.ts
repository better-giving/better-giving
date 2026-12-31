import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../db/client';
import { consoleLines } from '../email/console.testing';
import type { EmailMessage, EmailProvider } from '../email/provider';
import type { PaymentProvider } from '../payments/provider';
import type { SettleDeps } from './delivery';
import { sendSettledNotice, type SettledGift } from './settled-notice';
import { soleProcessor } from '../payments/processors.testing';
import { client, run, stmt } from '$lib/server/db/database.testing';

// the organisation's own news that a gift settled, against a real database: `alert` reads `org_profile`
// for the address to send to, so there is a database in the path and the db project follows from that
// (CONTRIBUTING.md).
//
// what is asserted is the text of the message rather than the call, because the two facts under
// test are words an operator reads in their inbox — the donor's own note and the donor's
// dedication, worded the way the receipt words it.

let db: Db;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await run(stmt('delete from auth_user'));
	await run(
		stmt(`insert into auth_user (id, name, email, email_verified, created_at, updated_at)
		 values ('01900000-0000-7000-8000-00000000a001', 'Hope Ops', 'ops@hope.example', 1, 0, 0)`)
	);
	await run(stmt('delete from org_profile'));
	await run(
		stmt(`insert into org_profile (id, legal_name, tax_id, deductibility_statement, address_line1,
		                          city, country, created_at, updated_at)
		 values ('default', 'Hope Foundation', '12-3456789', 'No goods or services were provided.',
		         '1 Main St', 'Springfield', 'US', 0, 0)`)
	);
});

function mailer() {
	const sent: EmailMessage[] = [];
	const port: EmailProvider = {
		async send(message) {
			sent.push(message);
			return { ok: true };
		}
	};
	return { port, sent };
}

/** the payment port, which this module never calls. */
const provider = new Proxy({} as PaymentProvider, {
	get: (_, name) => async () => {
		throw new Error(`the settled notice path called ${String(name)} on the payment port`);
	}
});

const deps = (email: EmailProvider): SettleDeps => ({
	db,
	provider,
	processors: soleProcessor(provider),
	email
});

const gift = (over: Partial<SettledGift> = {}): SettledGift => ({
	donationId: '01900000-0000-7000-8000-00000000d001',
	amountMinor: 2500,
	currency: 'USD',
	donorName: 'Ada Okafor',
	donorEmail: 'ada@example.org',
	donorAddress: null,
	formName: 'General giving',
	repeating: 'none',
	receipt: 'sent',
	note: null,
	tribute: null,
	...over
});

/** the one message this sends, as plain text — which is the arm an operator's client may show. */
async function noticeFor(over: Partial<SettledGift> = {}): Promise<string> {
	const mail = mailer();
	await sendSettledNotice(deps(mail.port), gift(over));
	const [message] = mail.sent;
	if (message === undefined) throw new Error('no notice was sent');
	return message.text;
}

describe('sendSettledNotice()', () => {
	it('logs the headline and the gift’s id as news, and nothing about the donor', async () => {
		const lines = consoleLines();

		const text = await noticeFor({
			donorAddress: {
				street: '7 Harbour Road',
				city: 'Galway',
				state: null,
				postalCode: 'H91',
				country: 'IE'
			},
			note: 'For the winter shelter.',
			tribute: { kind: 'memory', honoree: 'Chidi Okafor' }
		});

		const personal = [
			'Ada Okafor',
			'ada@example.org',
			'7 Harbour Road',
			'For the winter shelter.',
			'Chidi Okafor'
		];
		// each is in the email, so its absence from the log is not a gift that lacks it.
		for (const detail of personal) expect(text).toContain(detail);
		expect(lines).toEqual([
			{ method: 'info', line: `You received a USD 25.00 gift: gift ${gift().donationId}` }
		]);
	});

	it('carries the donor’s dedication, worded the way the receipt words it', async () => {
		const text = await noticeFor({ tribute: { kind: 'memory', honoree: 'Chidi Okafor' } });

		expect(text).toContain('In memory of Chidi Okafor');
	});

	it('carries the donor’s own note', async () => {
		const text = await noticeFor({ note: 'For the new roof, with thanks.' });

		expect(text).toContain('Message: For the new roof, with thanks.');
	});

	it('says neither where the gift carries neither', async () => {
		const text = await noticeFor();

		expect(text).not.toContain('Dedication');
		expect(text).not.toContain('Message');
		expect(text).not.toContain('Donor address');
	});

	it('carries the donor’s postal address right after Donor email when present', async () => {
		const text = await noticeFor({
			donorAddress: {
				street: '123 Oak St',
				city: 'Austin',
				state: 'TX',
				postalCode: '78701',
				country: 'United States'
			}
		});

		expect(text).toContain(
			'Donor email: ada@example.org\n\nDonor address: 123 Oak St, Austin, TX 78701, United States'
		);
	});
});
