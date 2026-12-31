import { IDENTITY_FOLD } from '@better-giving/operator/setup-folds';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../db/client';
import { donation, giftMatch } from '../db/schema';
import { consoleLines } from '../email/console.testing';
import type { EmailMessage, EmailProvider } from '../email/provider';
import type { PaymentProvider } from '../payments/provider';
import type { SettleDeps } from './delivery';
import { sendGrantReceived, sendReceipt } from './receipt';
import { soleProcessor } from '../payments/processors.testing';
import { client, run, stmt } from '$lib/server/db/database.testing';

// the one sender, against a real database: what it sends, what it stamps, and what a second call for a
// gift already receipted does.
//
// the database is real because the claim is the whole subject — `receipt_sent_at` set only over a
// row where it is still null is a property of the statement rather than of this module's control
// flow, and standing in for the database would only prove the stand-in (CLAUDE.md).
//
// it is driven directly rather than through ./settle.ts or ./collect.ts on purpose: both of those
// reach this module and neither may be what makes "one receipt per gift" true, so the claim is
// asserted where it is enforced.

const CONTACT_ID = '019fb300-0000-7000-8000-000000000010';
const DONATION_ID = '019fb300-0000-7000-8000-000000000011';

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
			`insert into donation (id, contact_id, total_minor, currency, fee_minor, received_at, created_at)
		 values (?, ?, 2500, 'USD', 0, 1754222400000, 0)`,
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

/** the organisation's details, without which no donor receipt renders at all. */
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
 * every method refuses, so a receipt that reached the processor for anything would fail here rather
 * than pass quietly — which is the claim `MailDeps` in ./delivery.ts makes about this consumer.
 */
const provider = new Proxy({} as PaymentProvider, {
	get: (_, name) => async () => {
		throw new Error(`the receipt path called ${String(name)} on the payment port`);
	}
});

const deps = (email: EmailProvider): SettleDeps => ({
	db,
	provider,
	processors: soleProcessor(provider),
	email
});

const target = (over: Partial<Parameters<typeof sendReceipt>[1]> = {}) => ({
	donationId: DONATION_ID,
	donorName: 'Ada Okafor',
	donorEmail: 'ada@example.org' as string | null,
	donorAddress: null,
	contribution: {
		totalMinor: 2500,
		nonDeductibleMinor: 0,
		coveredFeeMinor: 0,
		currency: 'USD',
		receivedAt: new Date('2026-08-03T12:00:00.000Z')
	},
	// the ordinary gift, given for nobody. what a dedicated one prints is
	// packages/emails/src/templates/receipt.spec.tsx, and that it survives the whole settlement
	// path is ./settle.db.spec.ts.
	tribute: null,
	// the ordinary gift, credited to no cause. the row the template draws for one is
	// packages/emails/src/templates/receipt.spec.tsx; the two cases below are that this module
	// hands the name over rather than dropping it.
	program: null as string | null,
	// the ordinary gift, given for nothing in return.
	benefit: null as string | null,
	crypto: null,
	...over
});

const stampOf = async () => {
	const [row] = await db.select().from(donation).where(eq(donation.id, DONATION_ID));
	return row?.receiptSentAt ?? null;
};

describe('sendReceipt()', () => {
	beforeEach(orgProfile);

	it('sends the donor their receipt and stamps the gift', async () => {
		const mail = mailer();

		const outcome = await sendReceipt(deps(mail.port), target());

		expect(outcome).toBe('sent');
		expect(mail.sent.map((m) => m.to)).toEqual(['ada@example.org']);
		expect(await stampOf()).not.toBeNull();
	});

	it('says what the donor got back and its value, and that nothing was given where nothing was', async () => {
		const mail = mailer();
		const { contribution } = target();

		await sendReceipt(
			deps(mail.port),
			target({
				contribution: { ...contribution, totalMinor: 10_000, nonDeductibleMinor: 4_000 },
				benefit: 'two gala tickets'
			})
		);
		await db.update(donation).set({ receiptSentAt: null }).where(eq(donation.id, DONATION_ID));
		await sendReceipt(deps(mail.port), target());

		const [given, plain] = mail.sent;
		expect(given?.text).toContain('You received in exchange: two gala tickets');
		expect(given?.text).toContain('Estimated fair market value: 40.00 USD');
		expect(plain?.text).toContain('No goods or services were provided');
	});

	it('carries the charity’s saved message and the gift’s own ID', async () => {
		await run(stmt("update org_profile set receipt_message = 'Come in March.'"));
		const mail = mailer();

		await sendReceipt(deps(mail.port), target());

		expect(mail.sent[0]?.text).toContain('\n\nCome in March.\n\n');
		expect(mail.sent[0]?.text).toContain(`Transaction ID: ${DONATION_ID}`);
	});

	it('carries the match note linking the gift page, where the gift has a match row', async () => {
		const [match] = await db.insert(giftMatch).values({ donationId: DONATION_ID }).returning();
		const mail = mailer();

		await sendReceipt(
			{ ...deps(mail.port), giftOrigin: { origin: 'https://give.example.org', pinned: true } },
			target()
		);

		expect(mail.sent[0]?.text).toContain(`https://give.example.org/gift/${match?.token}`);
	});

	it('carries no match note on a gift that has no match row, nor where no origin names the page', async () => {
		const mail = mailer();
		await sendReceipt(
			{ ...deps(mail.port), giftOrigin: { origin: 'https://give.example.org', pinned: true } },
			target()
		);
		await db.update(donation).set({ receiptSentAt: null }).where(eq(donation.id, DONATION_ID));
		await db.insert(giftMatch).values({ donationId: DONATION_ID });
		await sendReceipt({ ...deps(mail.port), giftOrigin: null }, target());

		expect(mail.sent).toHaveLength(2);
		for (const message of mail.sent) expect(message.text).not.toContain('/gift/');
	});

	it('sends the pack owed for an employer named before the gift reached the books', async () => {
		await db.insert(giftMatch).values({ donationId: DONATION_ID, employer: 'Northwind Logistics' });
		await run(
			stmt(
				`insert into payment (id, donation_id, amount_minor, currency, direction, method, status, occurred_at, created_at)
				 values ('019fb300-0000-7000-8000-000000000012', ?, 2500, 'USD', 'inbound', 'card', 'succeeded', 0, 0)`,
				DONATION_ID
			)
		);
		const mail = mailer();

		await sendReceipt(
			{ ...deps(mail.port), giftOrigin: { origin: 'https://give.example.org', pinned: true } },
			target()
		);

		expect(mail.sent.map((m) => m.subject)).toEqual([
			expect.stringContaining('receipt'),
			expect.stringContaining('Northwind Logistics')
		]);
	});

	it('sends with only the database and the mail transport, for a gift no processor took', async () => {
		const mail = mailer();

		const outcome = await sendReceipt({ db, email: mail.port }, target());

		expect(outcome).toBe('sent');
		expect(mail.sent.map((m) => m.to)).toEqual(['ada@example.org']);
	});

	it('sends nothing for a gift already receipted, and keeps the stamp it had', async () => {
		const first = mailer();
		await sendReceipt(deps(first.port), target());
		const stamped = await stampOf();

		const again = mailer();
		await sendReceipt(deps(again.port), target());

		// the claim is what refuses it, so a second caller cannot receipt a donor twice by reasoning
		// its way to the same gift — which is the rule this module exists to hold rather than to
		// document.
		expect(again.sent).toHaveLength(0);
		expect(await stampOf()).toEqual(stamped);
	});

	/**
	 * the one outcome a caller can say something true about.
	 *
	 * every other way of not sending has already told an operator on its own, and a donor with no
	 * address has not — so it is answered distinctly rather than collapsed into "not sent", which is
	 * what lets ./settled-notice.ts state it without predicting anything about this module.
	 */
	it('sends nothing for a donor there is no address for, and says which it was', async () => {
		const mail = mailer();

		const outcome = await sendReceipt(deps(mail.port), target({ donorEmail: null }));

		expect(outcome).toBe('no_address');
		expect(mail.sent).toHaveLength(0);
		expect(await stampOf()).toBeNull();
	});

	it('answers a gift already receipted without claiming it sent anything', async () => {
		await sendReceipt(deps(mailer().port), target());

		const outcome = await sendReceipt(deps(mailer().port), target());

		// a receipt did go, just not on this call — and the caller must not read that as the donor
		// having been left with nothing.
		expect(outcome).toBe('not_sent');
	});

	it('answers a send that failed the same way, having already reported it', async () => {
		const outcome = await sendReceipt(deps(mailer(false).port), target());

		expect(outcome).toBe('not_sent');
	});

	it('hands the claim back when the send fails, and can send on the next attempt', async () => {
		await sendReceipt(deps(mailer(false).port), target());

		// the claim is taken before the mail, so a send that failed has to give it back: a gift left
		// reading "receipted" over a receipt nobody got is the one state the unreceipted list cannot
		// show anybody.
		expect(await stampOf()).toBeNull();

		const retry = mailer();
		await sendReceipt(deps(retry.port), target());

		expect(retry.sent.map((m) => m.to)).toEqual(['ada@example.org']);
		expect(await stampOf()).not.toBeNull();
	});

	it('states the cause the gift was credited to', async () => {
		const mail = mailer();

		await sendReceipt(deps(mail.port), target({ program: 'Clean water' }));

		expect(mail.sent[0]?.text).toContain('Clean water');
	});

	it('states no cause on a gift credited to none', async () => {
		const mail = mailer();

		await sendReceipt(deps(mail.port), target());

		// the row is omitted rather than printed empty — a receipt naming a blank cause is a
		// document a donor files with a gap in it.
		expect(mail.sent[0]?.text).not.toContain('Program');
	});

	it('hands the claim back when the receipt step faults outright, and logs the cause', async () => {
		const lines = consoleLines();
		const broken: EmailProvider = {
			async send() {
				throw new Error('the socket went away');
			}
		};

		// the alert goes out over the same transport, so this is also the case where reporting the
		// fault faults. neither may raise: the caller has already committed the gift to the books.
		await expect(sendReceipt(deps(broken), target())).resolves.toBe('not_sent');
		expect(await stampOf()).toBeNull();
		expect(lines).toContainEqual({
			method: 'error',
			line: expect.stringContaining(
				`A donor’s receipt wasn’t sent: gift ${DONATION_ID}: Error\n    at `
			)
		});
	});
});

describe('sendGrantReceived()', () => {
	beforeEach(orgProfile);

	const grantTarget = () => ({
		donationId: DONATION_ID,
		donorName: 'Ada Okafor',
		donorEmail: 'ada@example.org',
		amountMinor: 2500,
		currency: 'USD',
		tribute: null
	});

	it('thanks the donor and stamps the gift', async () => {
		const mail = mailer();

		const outcome = await sendGrantReceived(deps(mail.port), grantTarget());

		expect(outcome).toBe('sent');
		expect(mail.sent.map((m) => [m.to, m.subject])).toEqual([
			['ada@example.org', 'Hope Foundation received your gift']
		]);
		expect(await stampOf()).not.toBeNull();
	});

	it('leaves nothing for a receipt to send afterwards', async () => {
		await sendGrantReceived(deps(mailer().port), grantTarget());
		const later = mailer();

		await sendReceipt(deps(later.port), target());

		expect(later.sent).toHaveLength(0);
	});
});

describe('sendReceipt() — a deployment that cannot render one yet', () => {
	it('hands the claim back and leaves the gift owed a receipt', async () => {
		const mail = mailer();

		// no `org_profile` row, so the donor audience refuses rather than printing a document with a
		// blank legal name on it (../email/receipt.ts), and members are alerted.
		await sendReceipt(deps(mail.port), target());

		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(await stampOf()).toBeNull();
	});
});

/**
 * a refusal's action is the one sentence an operator acts on, so each says what fixes its own
 * reason. the organisation's details fix only a missing detail: the refusal of a gift whose own
 * figures contradict each other sends the operator to no settings screen, and names the figures.
 */
describe('sendReceipt() — what the operator is told to do about a refusal', () => {
	beforeEach(orgProfile);

	const alertText = (sent: readonly EmailMessage[]) => {
		expect(sent).toHaveLength(1);
		expect(sent[0]?.to).toBe('ops@hope.example');
		return sent[0]?.text ?? '';
	};

	it('names the non-deductible amount a gift carries when the gift records nothing given in return', async () => {
		const mail = mailer();
		await sendReceipt(
			deps(mail.port),
			target({
				contribution: { ...target().contribution, nonDeductibleMinor: 600 }
			})
		);

		const text = alertText(mail.sent);
		expect(text).toContain(
			'This gift has $6.00 marked as not tax-deductible, but nothing is recorded as given in ' +
				'return, so the receipt can’t explain it.'
		);
		// no screen edits the amount, so the operator is sent to none.
		expect(text).toContain('changed outside the app and needs correcting there');
		expect(text).not.toContain(`the ${IDENTITY_FOLD} page`);
		expect(await stampOf()).toBeNull();
	});

	it('names the fee and the payment on a gift whose fee is larger than what was paid', async () => {
		const mail = mailer();
		await sendReceipt(
			deps(mail.port),
			target({
				contribution: { ...target().contribution, coveredFeeMinor: 3000 }
			})
		);

		const text = alertText(mail.sent);
		expect(text).toContain(
			'This gift records a $30.00 processing fee that doesn’t fit its $25.00 payment.'
		);
		expect(text).not.toContain(`the ${IDENTITY_FOLD} page`);
	});

	it('sends an organisation missing a receipt detail to the page it is saved on', async () => {
		await run(stmt(`update org_profile set tax_id = null`));
		const mail = mailer();
		await sendReceipt(deps(mail.port), target());

		expect(alertText(mail.sent)).toContain(`On the ${IDENTITY_FOLD} page, fill in what’s missing.`);
	});
});
