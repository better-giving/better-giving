import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { POSTING_ACCOUNTS, postableId } from '../db/accounts';
import { createDb, type Db } from '../db/client';
import type { PostableAccountId } from '../db/postable';
import { donation, entryGroup, giftMatch, ledgerEntry, lineItem, payment } from '../db/schema';
import type { EmailMessage, EmailProvider } from '../email/provider';
import { parseContact, type ParsedContact } from '../contacts/contact-input';
import type {
	PaymentEvent,
	PaymentFailureReason,
	PaymentProvider,
	PaymentResult,
	ProcessorName,
	Settlement,
	SettlementEvent
} from '../payments/provider';
import { recordDonation } from './record';
import { sendOwedRefundNotices } from './refund-notice';
import { recordReversal } from './reverse';
import type { SettleDeps, SettleOutcome } from './delivery';
import { failureIsNewsToTheDonor, settleDelivery, settleTransaction } from './settle';
import { soleProcessor } from '../payments/processors.testing';
import { createDestination } from '../webhooks/destinations';
import { all, client, first, run, stmt } from '$lib/server/db/database.testing';

// the settlement half, against a real database: what a verified delivery does to the payment row and to
// the books.
//
// the database is real because every claim here is about rows — a payment corrected, an entry
// group that sums to zero, a redelivery refused by a unique index. the two ports are injected,
// which is the seam ../payments/stripe.spec.ts takes one level lower: both are outbound HTTP, and a
// spec that reached either would pass or fail on somebody else's uptime.
//
// the pending row every case starts from is written by `recordDonation` rather than by hand, so
// what is being settled is the row the quote endpoint actually produces — including the quote-time
// claims this step exists to correct.

const FORM_ID = 'frm_settlepath00001';
/** the cause a gift in this file may be credited to. */
const PROGRAM_ID = '019fb800-0000-7000-8000-000000000001';

/**
 * a second fund, so that "the gift posts to the fund its line names" is a claim with two answers.
 *
 * 4120 is seeded in every fork and is not the fund the fixture gift's own line names, which is the
 * whole of what makes it usable here — any postable account that is not 4110 would do.
 */
const OTHER_FUND = postableId('donationsNonDeductible');

let db: Db;
let revenueAccountId: PostableAccountId;

beforeAll(async () => {
	db = createDb(client);
	const row = await first<{ id: string }>(
		stmt(`select id from account where is_postable = 1 and code = '4110'`)
	);
	if (!row)
		throw new Error(
			'no 4110 account — has the chart of accounts in migrations/0000_initial_schema.sql moved?'
		);
	revenueAccountId = row.id as PostableAccountId;
});

beforeEach(async () => {
	for (const table of [
		'zapier_delivery',
		'zapier_subscription',
		'quickbooks_sync',
		'quickbooks_connection',
		'ledger_entry',
		'entry_group',
		'payment',
		'line_item',
		'gift_match',
		'donation',
		'contact',
		'form',
		'program',
		'auth_user',
		'org_profile'
	]) {
		await run(stmt(`delete from ${table}`));
	}
	await run(
		stmt(`insert into auth_user (id, name, email, email_verified, created_at, updated_at)
		 values ('01900000-0000-7000-8000-00000000a001', 'Hope Ops', 'ops@hope.example', 1, 0, 0)`)
	);
	// a cause a gift may be credited to. no migration seeds one.
	await run(
		stmt(
			`insert into program (id, name, status, created_at, updated_at)
		 values (?, 'Clean water', 'active', 0, 0)`,
			PROGRAM_ID
		)
	);
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
		                   suggested_amounts, allowed_origins,
		                   created_at, updated_at)
		 values (?, 'General Fund', 'live', ?, 'USD', 500, 1000000, '[]', '[]', 0, 0)`,
			FORM_ID,
			revenueAccountId
		)
	);
	await run(
		stmt(`insert into org_profile (id, legal_name, tax_id, deductibility_statement, address_line1,
		                          city, country, created_at, updated_at)
		 values ('default', 'Hope Foundation', '12-3456789', 'No goods or services were provided.',
		         '1 Main St', 'Springfield', 'US', 0, 0)`)
	);
});

/** the fixture donor. `email: null` is the donor who gave one, which the form does not insist on. */
function donor(
	over: { email?: string | null; firstName?: string; lastName?: string } = {}
): ParsedContact {
	const parsed = parseContact({
		kind: 'individual',
		first_name: over.firstName ?? 'Ada',
		last_name: over.lastName ?? 'Okafor',
		...(over.email === null ? {} : { primary_email: over.email ?? 'ada@example.org' })
	});
	if (!parsed.ok) throw new Error('the fixture donor did not parse');
	return parsed.value;
}

/** the pending gift a quote leaves behind, written by the module that writes it in production. */
async function pendingGift(
	over: {
		method?: 'card' | 'apple_pay' | 'ach' | 'paypal' | 'venmo' | 'daf' | 'crypto';
		/** the address facts a crypto gift is recorded with, and only a crypto gift. */
		deposit?: Parameters<typeof recordDonation>[1]['deposit'];
		/**
		 * which processor minted the intent, written onto the row exactly as ./record.ts writes it.
		 *
		 * it is half of `payment_provider_txn_idx`, which is the lookup the settlement path makes —
		 * so a fixture whose processor is not the answering provider's is a gift no delivery can
		 * find, and a case built on one silently tests the `unmatched` arm instead of its own.
		 */
		processor?: ProcessorName;
		providerTxnId?: string;
		/** what the intent's processor gave to match the payment by, where it gave one. */
		providerReference?: string;
		/** `null` is a gift from a donor who left the address box empty. */
		donorEmail?: string | null;
		donorName?: { firstName: string; lastName: string };
		/** what the gift is made of. the total follows from it, the way `recordDonation` requires. */
		lines?: readonly { revenueAccountId: PostableAccountId; amountMinor: number }[];
		/** what the donor gets back, its value already one of `lines`. */
		benefit?: Parameters<typeof recordDonation>[1]['benefit'];
		/** who the gift is given for, and who the donor asked us to tell about it. */
		tribute?: Parameters<typeof recordDonation>[1]['tribute'];
		/** the cause the gift is credited to, where it went to one. */
		programId?: string | null;
	} = {}
): Promise<{ donationId: string; paymentId: string }> {
	const donationId = crypto.randomUUID();
	const lines = (over.lines ?? [{ revenueAccountId, amountMinor: 10_000 }]).map((line) => ({
		label: 'Donation',
		...line
	}));
	const result = await recordDonation(db, {
		donationId,
		donor: donor({
			...(over.donorEmail === undefined ? {} : { email: over.donorEmail }),
			...over.donorName
		}),
		donorAddress: null,
		formId: FORM_ID,
		origin: 'https://acme.org',
		currency: 'USD',
		processor: over.processor ?? 'stripe',
		totalMinor: lines.reduce((total, line) => total + line.amountMinor, 0),
		feeMinor: 330,
		lines,
		method: over.method ?? 'card',
		providerTxnId: over.providerTxnId ?? 'pi_settle_1',
		...(over.providerReference === undefined ? {} : { providerReference: over.providerReference }),
		...(over.deposit === undefined ? {} : { deposit: over.deposit }),
		occurredAt: new Date('2026-08-01T09:00:00.000Z'),
		consentedToContact: false,
		note: undefined,
		benefit: over.benefit ?? null,
		tribute: over.tribute ?? null,
		programId: over.programId ?? null
	});
	if (!result.ok) throw new Error(`the fixture gift was not recorded: ${result.detail}`);
	return { donationId, paymentId: result.value.paymentId };
}

/** what the processor says the transaction turned out to be. */
const settlement = (over: Partial<Settlement> = {}): Settlement => ({
	providerTxnId: 'pi_settle_1',
	status: 'succeeded',
	method: 'card',
	amountMinor: 10_000,
	currency: 'USD',
	feeMinor: 320,
	metadata: { donation_id: 'unused-by-the-lookup' },
	occurredAt: new Date('2026-08-03T12:00:00.000Z'),
	arrival: null,
	...over
});

const settledEvent = (over: Partial<SettlementEvent> = {}): PaymentEvent => ({
	id: 'evt_1',
	kind: 'settlement',
	type: 'payment_intent.succeeded',
	providerTxnId: 'pi_settle_1',
	occurredAt: new Date('2026-08-03T12:00:00.000Z'),
	...over
});

/** the payment port, answering from a script. */
function provider(
	verify: PaymentResult<PaymentEvent> = { ok: true, value: settledEvent() },
	read: PaymentResult<Settlement> = { ok: true, value: settlement() },
	processor: ProcessorName = 'stripe'
): PaymentProvider {
	return {
		processor,

		async createIntent() {
			throw new Error('createIntent is not part of the settlement path');
		},
		async verifyEvent() {
			return verify;
		},
		async readSettlement() {
			return read;
		},
		async readApproval() {
			throw new Error('readApproval is not part of the settlement path');
		},
		async readRecurringGift() {
			throw new Error('readRecurringGift is not part of the settlement path');
		},
		async readReversal() {
			throw new Error('readReversal is not part of the settlement path');
		},
		async readAccountChargeability() {
			throw new Error('readAccountChargeability is not part of the settlement path');
		},
		async prepareRecurringGifts() {
			throw new Error('prepareRecurringGifts is not part of the settlement path');
		},
		async readRecurringGiftProvision() {
			throw new Error('readRecurringGiftProvision is not part of the settlement path');
		},
		async createRecurringGift() {
			throw new Error('createRecurringGift is not part of the settlement path');
		},
		async cancelRecurringGift() {
			throw new Error('cancelRecurringGift is not part of the settlement path');
		},
		async readRailSwitchboard() {
			throw new Error('readRailSwitchboard is not part of the settlement path');
		},
		async listWebhookEndpoints() {
			throw new Error('listWebhookEndpoints is not part of the settlement path');
		},
		async registerWebhookEndpoint() {
			throw new Error('registerWebhookEndpoint is not part of the settlement path');
		},
		async resubscribeWebhookEndpoint() {
			throw new Error('resubscribeWebhookEndpoint is not part of the settlement path');
		},
		async replaceWebhookEndpoint() {
			throw new Error('replaceWebhookEndpoint is not part of the settlement path');
		},
		async listWalletDomains() {
			throw new Error('listWalletDomains is not part of the settlement path');
		},
		async registerWalletDomain() {
			throw new Error('registerWalletDomain is not part of the settlement path');
		},
		async listPayableCoins() {
			throw new Error('listPayableCoins is not part of the settlement path');
		},
		async estimateCoinValue() {
			throw new Error('estimateCoinValue is not part of the settlement path');
		}
	};
}

/** the mail transport, recording what it was handed. */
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
 * a transport that throws on the messages a predicate picks, and records the rest.
 *
 * a throw rather than an `ok: false`, because they are different failures and only one of them is
 * modelled: `EmailProvider.send` promises a result, and what this stands in for is the binding
 * underneath it faulting — which is what escapes a send nobody wrapped.
 */
function brittleMailer(faultsOn: (message: EmailMessage) => boolean) {
	const sent: EmailMessage[] = [];
	const port: EmailProvider = {
		async send(message) {
			if (faultsOn(message)) throw new Error('the socket went away');
			sent.push(message);
			return { ok: true };
		}
	};
	return { port, sent };
}

const DELIVERY = { body: '{"id":"evt_1"}', headers: { 'stripe-signature': 't=1,v1=abc' } };

function deps(over: Partial<SettleDeps> = {}): SettleDeps {
	const port = over.provider ?? provider();
	return { db, provider: port, processors: soleProcessor(port), email: mailer().port, ...over };
}

/** the company connected, taking everything posted on or after `startAt`. */
async function connect(startAt = new Date('2026-01-01T00:00:00.000Z')): Promise<void> {
	await run(
		stmt(
			`insert into quickbooks_connection (id, realm_id, access_token, access_token_expires_at,
		                                    refresh_token, start_at, created_at, updated_at)
		 values ('quickbooks', '4620816365', 'access', 0, 'refresh', ?, 0, 0)`,
			startAt.getTime()
		)
	);
}

/** what the books owe QuickBooks, as the outbox holds it. */
async function queuedForQuickbooks() {
	const results = await all<{ entry_group_id: string; status: string; attempts: number }>(
		stmt('select entry_group_id, status, attempts from quickbooks_sync')
	);
	return results;
}

/** a Zap subscribed to both triggers. */
async function subscribeZaps(): Promise<void> {
	await run(
		stmt(`insert into zapier_subscription (id, trigger, hook_url, created_at, updated_at)
		 values ('019fb6ff-0000-7000-8000-000000000001', 'new_gift',
		         'https://hooks.zapier.com/hooks/standard/1/gift/', 0, 0),
		        ('019fb6ff-0000-7000-8000-000000000002', 'new_donor',
		         'https://hooks.zapier.com/hooks/standard/1/donor/', 0, 0)`)
	);
}

/** what the listening Zaps are owed, by trigger. */
async function owedToZaps() {
	const results = await all<{ trigger: string; payment_id: string }>(
		stmt(`select s.trigger, d.payment_id from zapier_delivery d
		 join zapier_subscription s on s.id = d.subscription_id order by s.trigger`)
	);
	return results;
}

/** every ledger line of one entry group, by source. */
async function groupLines(sourceType: string, sourceId: string) {
	const [group] = await db
		.select()
		.from(entryGroup)
		.where(sql`${entryGroup.sourceType} = ${sourceType} and ${entryGroup.sourceId} = ${sourceId}`);
	if (!group) return null;
	const lines = await db.select().from(ledgerEntry).where(eq(ledgerEntry.entryGroupId, group.id));
	return { group, lines };
}

describe('settleDelivery() — a card that succeeded', () => {
	it('corrects the payment row the quote left behind', async () => {
		const gift = await pendingGift({ method: 'apple_pay' });

		const result = await settleDelivery(deps(), DELIVERY);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const [row] = await db.select().from(payment).where(eq(payment.id, gift.paymentId));
		// the wallet was the rail the donor was quoted on; the card is the rail that settled.
		expect(row).toMatchObject({
			status: 'succeeded',
			method: 'card',
			occurredAt: new Date('2026-08-03T12:00:00.000Z')
		});
	});

	it('sends the receipt, tribute email, and staff new-gift email with the gift’s typed donor name when sharing an email', async () => {
		await run(
			stmt(
				`insert into contact (id, kind, display_name, primary_email, created_at, updated_at)
				 values ('019fb800-0000-7000-8000-0000000000c2', 'individual', 'Alice Smith', 'couple@example.org', 0, 0)`
			)
		);
		await pendingGift({
			donorEmail: 'couple@example.org',
			donorName: { firstName: 'Bob', lastName: 'Smith' },
			tribute: {
				kind: 'honor',
				honoree: 'Carol Smith',
				notify: { name: 'Carol Smith', email: 'carol@example.org', message: null }
			}
		});
		const mail = mailer();

		const result = await settleDelivery(deps({ email: mail.port }), DELIVERY);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const receipt = mail.sent.find((m) => m.to === 'couple@example.org');
		const tribute = mail.sent.find((m) => m.to === 'carol@example.org');
		const staff = mail.sent.find((m) => m.to === 'ops@hope.example');
		expect(receipt?.text).toContain('Dear Bob,');
		expect(receipt?.text).not.toContain('Alice');
		expect(tribute?.text).toContain('Bob Smith');
		expect(tribute?.text).not.toContain('Alice');
		expect(staff?.text).toContain('Bob Smith');
		expect(staff?.text).not.toContain('Alice');
	});

	it('falls back to the contact display name on the receipt when the gift’s donor name is null', async () => {
		const gift = await pendingGift();
		await run(stmt(`update donation set donor_name = null where id = ?`, gift.donationId));
		const mail = mailer();

		const result = await settleDelivery(deps({ email: mail.port }), DELIVERY);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const receipt = mail.sent.find((m) => m.to === 'ada@example.org');
		expect(receipt?.text).toContain('Dear Ada,');
	});

	it('leaves the gift’s own business date alone', async () => {
		const gift = await pendingGift();

		await settleDelivery(deps(), DELIVERY);

		// the day the donor gave, which is not the day the money moved.
		const [row] = await db.select().from(donation).where(eq(donation.id, gift.donationId));
		expect(row?.receivedAt).toEqual(new Date('2026-08-01T09:00:00.000Z'));
	});

	it('recognises the gift against undeposited funds, not the bank', async () => {
		const gift = await pendingGift();

		await settleDelivery(deps(), DELIVERY);

		const charge = await groupLines('payment', gift.paymentId);
		expect(charge?.lines).toHaveLength(2);
		// 4110 because the fixture gift's own line names it, not because this path has a default
		// fund — see the `settleDelivery() — the fund the gift lands in` block below.
		expect(charge?.lines.map((l) => [l.accountId, l.amountMinor]).sort()).toEqual(
			[
				[POSTING_ACCOUNTS.undepositedFunds.id, 10_000],
				[POSTING_ACCOUNTS.donationsDeductible.id, -10_000]
			].sort()
		);
		// a card charge is money the processor owes, so nothing reaches 1010 here.
		expect(charge?.lines.some((l) => l.accountId === POSTING_ACCOUNTS.bankCash.id)).toBe(false);
	});

	it('posts the processor’s own fee, never the figure the donor was quoted', async () => {
		const gift = await pendingGift();

		await settleDelivery(deps(), DELIVERY);

		const fee = await groupLines('fee', gift.paymentId);
		// the gift was quoted at 330 and the processor took 320.
		expect(fee?.lines.map((l) => [l.accountId, l.amountMinor]).sort()).toEqual(
			[
				[POSTING_ACCOUNTS.processorFees.id, 320],
				[POSTING_ACCOUNTS.undepositedFunds.id, -320]
			].sort()
		);
	});

	it('leaves both entry groups summing to exactly zero', async () => {
		await pendingGift();

		await settleDelivery(deps(), DELIVERY);

		const groups = await db.select().from(entryGroup);
		expect(groups).toHaveLength(2);
		for (const group of groups) {
			const lines = await db
				.select()
				.from(ledgerEntry)
				.where(eq(ledgerEntry.entryGroupId, group.id));
			expect(lines.reduce((total, line) => total + line.amountMinor, 0)).toBe(0);
		}
	});

	it('posts the business date the money moved on, not the date it was written', async () => {
		const gift = await pendingGift();

		await settleDelivery(deps(), DELIVERY);

		expect((await groupLines('payment', gift.paymentId))?.group.occurredAt).toEqual(
			new Date('2026-08-03T12:00:00.000Z')
		);
	});

	it('sends the donor a receipt and records that it went', async () => {
		const gift = await pendingGift();
		const mail = mailer();

		await settleDelivery(deps({ email: mail.port }), DELIVERY);

		// the fee on it is the part the donor added, never what the processor took.
		const receipt = mail.sent.find((m) => m.to === 'ada@example.org');
		expect(receipt?.text).toContain(
			'Donation: 96.70 USD\nCovered processing fee: 3.30 USD\nTotal: 100.00 USD'
		);
		const [row] = await db.select().from(donation).where(eq(donation.id, gift.donationId));
		expect(row?.receiptSentAt).not.toBeNull();
	});

	/**
	 * the cause reaches the receipt through the join `findTarget` takes, rather than through a read
	 * of its own — the whole path, off the gift's own `program_id`.
	 */
	it('states the cause the gift was credited to', async () => {
		await pendingGift({ programId: PROGRAM_ID });
		const mail = mailer();

		await settleDelivery(deps({ email: mail.port }), DELIVERY);

		const receipt = mail.sent.find((m) => m.to === 'ada@example.org');
		expect(receipt?.text).toContain('Clean water');
		expect(receipt?.html).toContain('Clean water');
	});

	it('states the dedication back to the donor, and never the person they asked us to tell', async () => {
		// the whole path, off the gift's own columns: the donor said who the gift is for and who to
		// tell, and only the first of those is a fact about their gift. the second is a third
		// party's name and address, and this document goes to the donor.
		await pendingGift({
			tribute: {
				kind: 'memory',
				honoree: 'Margaret Chen',
				notify: {
					name: 'Iris Chen',
					email: 'iris@example.org',
					message: 'Sending love to you.'
				}
			}
		});
		const mail = mailer();

		await settleDelivery(deps({ email: mail.port }), DELIVERY);

		const receipt = mail.sent.find((m) => m.to === 'ada@example.org');
		expect(receipt?.text).toContain('In memory of Margaret Chen');
		expect(receipt?.html).toContain('In memory of Margaret Chen');
		for (const arm of [receipt?.text ?? '', receipt?.html ?? '']) {
			expect(arm).not.toContain('Iris Chen');
			expect(arm).not.toContain('iris@example.org');
			expect(arm).not.toContain('Sending love to you.');
		}
		const notice = mail.sent.find((m) => m.to === 'iris@example.org');
		expect(notice?.text).toContain('Sending love to you.');
		expect(notice?.html).toContain('Sending love to you.');
	});
});

describe('settleDelivery() — the fund the gift lands in', () => {
	it('credits the fund the gift’s own line names', async () => {
		// the form points at 4110 and this gift's line does not, which is the whole claim: an
		// operator choosing a fund gets that fund, and the line is what carries the choice.
		const gift = await pendingGift({
			lines: [{ revenueAccountId: OTHER_FUND, amountMinor: 10_000 }]
		});

		await settleDelivery(deps(), DELIVERY);

		const charge = await groupLines('payment', gift.paymentId);
		expect(charge?.lines.map((l) => [l.accountId, l.amountMinor]).sort()).toEqual(
			[
				[POSTING_ACCOUNTS.undepositedFunds.id, 10_000],
				[POSTING_ACCOUNTS.donationsNonDeductible.id, -10_000]
			].sort()
		);
	});

	it('credits every fund a split gift names, each by its own line’s amount', async () => {
		const gift = await pendingGift({
			lines: [
				{ revenueAccountId, amountMinor: 6_000 },
				{ revenueAccountId: OTHER_FUND, amountMinor: 4_000 }
			]
		});

		await settleDelivery(deps(), DELIVERY);

		const charge = await groupLines('payment', gift.paymentId);
		// one debit for what moved, one credit per fund — never one credit for the total.
		expect(charge?.lines).toHaveLength(3);
		expect(charge?.lines.map((l) => [l.accountId, l.amountMinor]).sort()).toEqual(
			[
				[POSTING_ACCOUNTS.undepositedFunds.id, 10_000],
				[POSTING_ACCOUNTS.donationsDeductible.id, -6_000],
				[POSTING_ACCOUNTS.donationsNonDeductible.id, -4_000]
			].sort()
		);
		expect(charge?.lines.reduce((total, line) => total + line.amountMinor, 0)).toBe(0);
	});

	it('receipts a gift that gave something back for it, naming its fair market value', async () => {
		await pendingGift({
			lines: [
				{ revenueAccountId, amountMinor: 6_000 },
				{ revenueAccountId: OTHER_FUND, amountMinor: 4_000 }
			],
			benefit: { description: 'two gala tickets', valueMinor: 4_000 }
		});
		const mail = mailer();

		await settleDelivery(deps({ email: mail.port }), DELIVERY);

		const receipt = mail.sent.find((m) => m.to === 'ada@example.org');
		expect(receipt?.text).toContain('You received in exchange: two gala tickets');
		expect(receipt?.text).toContain('Estimated fair market value: 40.00 USD');
		expect(receipt?.text).not.toContain('No goods or services');
	});

	it('posts a split gift’s fee once, against undeposited funds', async () => {
		const gift = await pendingGift({
			lines: [
				{ revenueAccountId, amountMinor: 6_000 },
				{ revenueAccountId: OTHER_FUND, amountMinor: 4_000 }
			]
		});

		await settleDelivery(deps(), DELIVERY);

		// the fee is what the processor withheld and belongs to no fund, so splitting the gift
		// leaves it alone.
		expect(
			(await groupLines('fee', gift.paymentId))?.lines
				.map((l) => [l.accountId, l.amountMinor])
				.sort()
		).toEqual(
			[
				[POSTING_ACCOUNTS.processorFees.id, 320],
				[POSTING_ACCOUNTS.undepositedFunds.id, -320]
			].sort()
		);
	});
});

describe('settleDelivery() — a settlement the gift’s lines cannot account for', () => {
	it('posts nothing when the money that moved and the lines disagree', async () => {
		const gift = await pendingGift({
			lines: [
				{ revenueAccountId, amountMinor: 6_000 },
				{ revenueAccountId: OTHER_FUND, amountMinor: 4_000 }
			]
		});
		const mail = mailer();

		const result = await settleDelivery(
			deps({
				email: mail.port,
				// a partial capture: 60.00 moved against a gift itemized at 100.00.
				provider: provider(undefined, { ok: true, value: settlement({ amountMinor: 6_000 }) })
			}),
			DELIVERY
		);

		// no proportional allocation: which fund gave up the missing 40.00 is not something the
		// lines say, and a split nobody chose is worse than a gift a person posts by hand.
		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
		expect(groups?.n).toBe(0);
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(mail.sent[0]?.text).toContain(gift.paymentId);
		expect(mail.sent[0]?.text).toContain('Amount: USD 60.00');
		// Donations leaves out a covered fee, so the figure to hold beside the processor's is the alert's.
		expect(mail.sent[0]?.text).toContain(
			'Compare the amount above with the payment in your Stripe'
		);
	});

	it('corrects the payment row it refused to post', async () => {
		const gift = await pendingGift();

		await settleDelivery(
			deps({
				provider: provider(undefined, { ok: true, value: settlement({ amountMinor: 6_000 }) })
			}),
			DELIVERY
		);

		// what the processor reports about the transaction is a fact whatever the books do with it,
		// and a row left `pending` would be a second thing for the operator to fix by hand.
		const [row] = await db.select().from(payment).where(eq(payment.id, gift.paymentId));
		expect(row).toMatchObject({
			status: 'succeeded',
			occurredAt: new Date('2026-08-03T12:00:00.000Z')
		});
	});

	it('refuses a gift carrying a line worth nothing', async () => {
		const gift = await pendingGift();
		// `line_item_line_total_minor_check` is `>= 0`, so this row is one a hand-written
		// hand-run SQL or an import can leave behind — and the lines still add up.
		await db.insert(lineItem).values({
			id: crypto.randomUUID(),
			donationId: gift.donationId,
			label: 'Donation',
			revenueAccountId: OTHER_FUND,
			unitPriceMinor: 0,
			lineTotalMinor: 0
		});

		const result = await settleDelivery(deps(), DELIVERY);

		// `post()` refuses a zero line by throwing, and a throw on this path is a 500 the processor
		// redelivers for three days against figures that answer identically every time.
		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
		expect(groups?.n).toBe(0);
	});

	it('sends no receipt for a gift it did not post', async () => {
		const gift = await pendingGift();
		const mail = mailer();

		await settleDelivery(
			deps({
				email: mail.port,
				provider: provider(undefined, { ok: true, value: settlement({ amountMinor: 6_000 }) })
			}),
			DELIVERY
		);

		// the donor is receipted for a gift that is in the books, and this one is not. the null in
		// `receipt_sent_at` is the backlog that keeps it owed.
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		const [row] = await db.select().from(donation).where(eq(donation.id, gift.donationId));
		expect(row?.receiptSentAt).toBeNull();
	});
});

describe('settleDelivery() — a settlement the books cannot take', () => {
	// the gift's own lines are beyond reproach in every case here: what is wrong is the settlement,
	// which is the half `recognitionOf` has to refuse rather than let reach a `PostingError`.
	/** every figure `post()` refuses about the settlement itself, each otherwise a throw and a 500. */
	const unpostable: readonly [string, Partial<Settlement>][] = [
		['no money at all', { amountMinor: 0 }],
		['a negative amount', { amountMinor: -2500 }],
		['an amount that is not whole', { amountMinor: 25.5 }],
		['a currency the ledger will not hold', { currency: 'usd' }],
		['no time it happened', { occurredAt: new Date('nonsense') }],
		['a fee that is not whole', { feeMinor: 10.5 }]
	];

	it.each(unpostable)('answers a settlement with %s rather than throwing', async (_, over) => {
		const gift = await pendingGift();
		const mail = mailer();

		const result = await settleDelivery(
			deps({
				email: mail.port,
				provider: provider(undefined, { ok: true, value: settlement(over) })
			}),
			DELIVERY
		);

		// answered rather than held open: a 500 is read by the processor as "deliver this again" for
		// three days, against a figure that would be refused identically every time.
		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		// the operator is told and the donor is not — the gift is not in the books to receipt.
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(await db.select().from(entryGroup)).toHaveLength(0);
		// and the row the quote left behind is still corrected, so `pending` is not a second thing
		// to fix by hand.
		const [row] = await db.select().from(payment).where(eq(payment.id, gift.paymentId));
		expect(row?.status).toBe('succeeded');
	});

	it('tells the operator on the delivery that settled it, and on no later one', async () => {
		await pendingGift();
		const mail = mailer();
		const unposted = deps({
			email: mail.port,
			provider: provider(undefined, { ok: true, value: settlement({ currency: 'usd' }) })
		});

		await settleDelivery(unposted, DELIVERY);
		const again = await settleDelivery(unposted, DELIVERY);

		expect(again).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
	});

	it('answers a later read of a gift already posted as already posted, whatever it reports', async () => {
		await pendingGift();
		await settleDelivery(deps(), DELIVERY);
		const mail = mailer();

		const again = await settleDelivery(
			deps({
				email: mail.port,
				provider: provider(undefined, { ok: true, value: settlement({ currency: 'usd' }) })
			}),
			DELIVERY
		);

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect(mail.sent).toEqual([]);
	});

	it('prints an amount that is not a whole number of minor units as it arrived, never rounded', async () => {
		await pendingGift();
		const mail = mailer();

		await settleDelivery(
			deps({
				email: mail.port,
				provider: provider(undefined, { ok: true, value: settlement({ amountMinor: 1250.5 }) })
			}),
			DELIVERY
		);

		const text = mail.sent[0]?.text ?? '';
		expect(text).toContain('Amount: 1250.5 USD (not a whole number of minor units)');
		expect(text).not.toMatch(/USD 12\.5\d/);
	});

	it('names the offending figure in what it sends the operator', async () => {
		await pendingGift();
		const mail = mailer();

		await settleDelivery(
			deps({
				email: mail.port,
				provider: provider(undefined, { ok: true, value: settlement({ currency: 'usd' }) })
			}),
			DELIVERY
		);

		// "this gift cannot be posted" is only actionable if it says which figure is wrong.
		expect(mail.sent[0]?.text).toContain('"usd"');
	});

	it('corrects the settled time on the row of a settlement it will not post', async () => {
		const gift = await pendingGift();

		await settleDelivery(
			deps({
				provider: provider(undefined, { ok: true, value: settlement({ currency: 'usd' }) })
			}),
			DELIVERY
		);

		// what the processor reports about the rail and the time is a fact whatever the books do
		// with it, so the whole correction runs even where nothing is posted.
		const [row] = await db.select().from(payment).where(eq(payment.id, gift.paymentId));
		expect(row?.occurredAt).toEqual(new Date('2026-08-03T12:00:00.000Z'));
	});

	it('leaves the quoted time standing where the processor reported none it can use', async () => {
		const gift = await pendingGift();

		await settleDelivery(
			deps({
				provider: provider(undefined, {
					ok: true,
					value: settlement({ occurredAt: new Date('nonsense') })
				})
			}),
			DELIVERY
		);

		// `payment.occurred_at` is NOT NULL and an Invalid Date binds NULL, so writing it would
		// take the correction down with the posting and hold the delivery open for three days.
		const [row] = await db.select().from(payment).where(eq(payment.id, gift.paymentId));
		expect(row?.occurredAt).toEqual(new Date('2026-08-01T09:00:00.000Z'));
	});
});

describe('settleDelivery() — a delivery that arrives twice', () => {
	it('answers the redelivery without posting a second time', async () => {
		await pendingGift();
		await settleDelivery(deps(), DELIVERY);

		const again = await settleDelivery(deps(), DELIVERY);

		// refused by `entry_group_source_idx`, which is where webhook idempotency lives.
		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
		expect(groups?.n).toBe(2);
	});

	it('answers a redelivery of a gift split across funds the same way', async () => {
		await pendingGift({
			lines: [
				{ revenueAccountId, amountMinor: 6_000 },
				{ revenueAccountId: OTHER_FUND, amountMinor: 4_000 }
			]
		});
		await settleDelivery(deps(), DELIVERY);

		const again = await settleDelivery(deps(), DELIVERY);

		// the index is on `(source_type, source_id)` and the payment id is one whatever the gift is
		// made of, so more credit lines is not more ways in.
		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		const [lines] = await db.select({ n: sql<number>`count(*)` }).from(ledgerEntry);
		expect(lines?.n).toBe(5);
	});

	it('does not receipt the donor twice', async () => {
		await pendingGift();
		const mail = mailer();
		await settleDelivery(deps({ email: mail.port }), DELIVERY);
		const before = mail.sent.length;

		await settleDelivery(deps({ email: mail.port }), DELIVERY);

		// the whole point of not letting mail decide the answer: a redelivery re-runs a batch the
		// database refuses, and a donor must not get a second receipt out of it.
		expect(mail.sent).toHaveLength(before);
	});
});

describe('settleDelivery() — a transaction that did not settle', () => {
	it.each(['failed', 'cancelled', 'pending'] as const)(
		'records %s and posts nothing',
		async (status) => {
			const gift = await pendingGift();

			const result = await settleDelivery(
				deps({ provider: provider(undefined, { ok: true, value: settlement({ status }) }) }),
				DELIVERY
			);

			expect(result).toMatchObject({ ok: true, outcome: 'updated' });
			const [row] = await db.select().from(payment).where(eq(payment.id, gift.paymentId));
			expect(row?.status).toBe(status);
			const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
			expect(groups?.n).toBe(0);
		}
	);

	it('sends no receipt for a gift that did not settle', async () => {
		await pendingGift();
		const mail = mailer();

		await settleDelivery(
			deps({
				email: mail.port,
				provider: provider(undefined, { ok: true, value: settlement({ status: 'failed' }) })
			}),
			DELIVERY
		);

		expect(mail.sent).toHaveLength(0);
	});

	/**
	 * a verified delivery stating the attempt ended corrects a read still calling it
	 * `pending`, which is the shape of a processor whose read is built from rows a refused
	 * capture never wrote: on the read alone the gift would stand forever as if the money
	 * were coming.
	 */
	it('ends a gift a verified delivery states as failed where the read still says pending', async () => {
		const gift = await pendingGift();

		const result = await settleDelivery(
			deps({
				provider: provider(
					{ ok: true, value: settledEvent({ delivered: settlement({ status: 'failed' }) }) },
					{ ok: true, value: settlement({ status: 'pending' }) }
				)
			}),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'updated' });
		const [row] = await db.select().from(payment).where(eq(payment.id, gift.paymentId));
		expect(row?.status).toBe('failed');
		const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
		expect(groups?.n).toBe(0);
	});

	// the other half of that guard: a body about another transaction ends nothing here.
	it('ignores a verified delivery stating another transaction failed', async () => {
		const gift = await pendingGift();

		const result = await settleDelivery(
			deps({
				provider: provider(
					{
						ok: true,
						value: settledEvent({
							delivered: settlement({ status: 'failed', providerTxnId: 'pi_someone_else' })
						})
					},
					{ ok: true, value: settlement({ status: 'pending' }) }
				)
			}),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'updated' });
		const [row] = await db.select().from(payment).where(eq(payment.id, gift.paymentId));
		expect(row?.status).toBe('pending');
	});
});

describe('settleDelivery() — a gift that could not be collected', () => {
	/** a bank debit that failed days after the donor left the form. */
	const failedAch = (over: Partial<Settlement> = {}) =>
		provider(undefined, {
			ok: true,
			value: settlement({ status: 'failed', method: 'ach', ...over })
		});

	it('tells the donor nothing was collected', async () => {
		await pendingGift({ method: 'ach' });
		const mail = mailer();

		await settleDelivery(deps({ email: mail.port, provider: failedAch() }), DELIVERY);

		// an ACH failure arrives days later, so nothing was ever on screen and the donor is gone.
		expect(mail.sent.map((m) => m.to)).toEqual(['ada@example.org']);
		expect(mail.sent[0]?.subject).toContain('did not go through');
	});

	it.each([
		{ method: 'paypal', named: 'PayPal payment' },
		{ method: 'venmo', named: 'Venmo payment' }
	] as const)(
		'tells the donor when a $method capture is refused, naming it',
		async ({ method, named }) => {
			await pendingGift({ processor: 'paypal', method });
			const mail = mailer();

			await settleDelivery(
				deps({
					email: mail.port,
					provider: provider(
						undefined,
						{ ok: true, value: settlement({ status: 'failed', method }) },
						'paypal'
					)
				}),
				DELIVERY
			);

			expect(mail.sent.map((m) => m.to)).toEqual(['ada@example.org']);
			expect(mail.sent[0]?.text).toContain(named);
		}
	);

	it('greets the gift’s typed donor name on an uncollected ACH notice when sharing an email', async () => {
		await run(
			stmt(
				`insert into contact (id, kind, display_name, primary_email, created_at, updated_at)
				 values ('019fb800-0000-7000-8000-0000000000c3', 'individual', 'Alice Smith', 'couple@example.org', 0, 0)`
			)
		);
		await pendingGift({
			method: 'ach',
			donorEmail: 'couple@example.org',
			donorName: { firstName: 'Bob', lastName: 'Smith' }
		});
		const mail = mailer();

		await settleDelivery(deps({ email: mail.port, provider: failedAch() }), DELIVERY);

		const notice = mail.sent.find((m) => m.to === 'couple@example.org');
		expect(notice?.text).toContain('Dear Bob,');
		expect(notice?.text).not.toContain('Alice');
	});

	it('says nothing to a donor whose card was declined', async () => {
		await pendingGift();
		const mail = mailer();

		await settleDelivery(
			deps({
				email: mail.port,
				provider: provider(undefined, { ok: true, value: settlement({ status: 'failed' }) })
			}),
			DELIVERY
		);

		// the decline was shown in the donor's browser as it happened, and a message arriving after
		// it would contradict the retry that succeeded.
		expect(mail.sent).toHaveLength(0);
	});

	it('says nothing about a bank debit still on its way', async () => {
		await pendingGift({ method: 'ach' });
		const mail = mailer();

		await settleDelivery(
			deps({ email: mail.port, provider: failedAch({ status: 'pending' }) }),
			DELIVERY
		);

		// nothing was posted, which is not the same fact as the attempt having ended: an ACH debit
		// in flight, a payment awaiting action and a payment being processed all land here, and
		// every one of them is a live gift.
		expect(mail.sent).toHaveLength(0);
	});

	it('tells the donor about a cancelled bank debit too', async () => {
		await pendingGift({ method: 'ach' });
		const mail = mailer();

		await settleDelivery(
			deps({ email: mail.port, provider: failedAch({ status: 'cancelled' }) }),
			DELIVERY
		);

		// `failed` and `cancelled` are the two terminal states of `PAYMENT_STATUSES`, and from the
		// donor's chair they are one fact: the gift was not collected.
		expect(mail.sent.map((m) => m.to)).toEqual(['ada@example.org']);
	});

	it('tells the donor once, however many times the delivery arrives', async () => {
		await pendingGift({ method: 'ach' });
		const mail = mailer();
		await settleDelivery(deps({ email: mail.port, provider: failedAch() }), DELIVERY);

		const again = await settleDelivery(deps({ email: mail.port, provider: failedAch() }), DELIVERY);

		// nothing is posted on this path, so no unique index refuses the repeat the way it does for
		// a receipt — the row's own status before the write is what says the donor has been told.
		expect(again).toMatchObject({ ok: true, outcome: 'updated' });
		expect(mail.sent).toHaveLength(1);
	});

	it('says nothing when the donor has already given on this gift', async () => {
		const gift = await pendingGift({ method: 'ach' });
		// the retry that worked: a second attempt against the same gift, settled by another rail.
		await db.insert(payment).values({
			id: crypto.randomUUID(),
			donationId: gift.donationId,
			amountMinor: 10_000,
			currency: 'USD',
			direction: 'inbound',
			method: 'card',
			status: 'succeeded',
			provider: 'stripe',
			providerTxnId: 'pi_settle_retry',
			occurredAt: new Date('2026-08-02T09:00:00.000Z')
		});
		const mail = mailer();

		await settleDelivery(deps({ email: mail.port, provider: failedAch() }), DELIVERY);

		// a donor who gave must never be told their gift failed, whichever attempt the delivery is
		// about and whichever order the two arrive in.
		expect(mail.sent).toHaveLength(0);
	});

	it('falls back to the rail the row carries where the processor named none', async () => {
		await pendingGift({ method: 'ach' });
		const mail = mailer();

		await settleDelivery(
			deps({ email: mail.port, provider: failedAch({ method: null }) }),
			DELIVERY
		);

		// a failed attempt frequently reports no settled rail, and the quoted one is then the only
		// answer to "could the donor have seen this" there is.
		expect(mail.sent.map((m) => m.to)).toEqual(['ada@example.org']);
	});
});

describe('settleDelivery() — what the donor’s message cannot do', () => {
	const failedAch = provider(undefined, {
		ok: true,
		value: settlement({ status: 'failed', method: 'ach' })
	});

	it('names the amount that was not collected', async () => {
		await pendingGift({ method: 'ach' });
		const mail = mailer();

		await settleDelivery(deps({ email: mail.port, provider: failedAch }), DELIVERY);

		// the attempt's own figure, off the payment row — the message is about a payment, not about
		// what the gift would have come to.
		expect(mail.sent[0]?.text).toContain('USD 100.00');
		expect(mail.sent[0]?.text).toContain('Hope Foundation');
	});

	it('tells an operator when the donor’s message does not send', async () => {
		await pendingGift({ method: 'ach' });
		const mail = mailer(false);

		const result = await settleDelivery(deps({ email: mail.port, provider: failedAch }), DELIVERY);

		// the delivery is answered exactly as it would have been: a non-200 would bring the whole
		// thing back for three days over a message, against a row that is already corrected.
		expect(result).toMatchObject({ ok: true, outcome: 'updated' });
		expect(mail.sent.map((m) => m.to)).toEqual(['ada@example.org', 'ops@hope.example']);
	});

	it('says it is the donor’s email that nothing resends, and who to contact', async () => {
		await pendingGift({ method: 'ach' });
		const mail = mailer(false);

		await settleDelivery(deps({ email: mail.port, provider: failedAch }), DELIVERY);

		expect(mail.sent[1]?.text).toContain(
			'ask whoever set up this site to send the test and fix what it reports. The email won’t be resent, so contact whoever it was for ' +
				'if they need it.'
		);
	});

	it('answers the delivery when there is no organisation to write on behalf of', async () => {
		await pendingGift({ method: 'ach' });
		await run(stmt(`delete from org_profile`));
		const mail = mailer();

		const result = await settleDelivery(deps({ email: mail.port, provider: failedAch }), DELIVERY);

		// nothing to sign the donor's message with, so no donor mail goes out and members are told.
		// what it must not do is throw on the money path.
		expect(result).toMatchObject({ ok: true, outcome: 'updated' });
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
	});
});

describe('failureIsNewsToTheDonor()', () => {
	// the whole of the rule, stated rail by rail rather than as the two answers: a rail added
	// to `PAYMENT_METHODS` is a decision somebody has to make here, and an `it.each` over the list
	// is where they will be made to make it.
	it.each([
		{ rail: 'ach', news: true, why: 'it fails days later, with the donor long gone' },
		{
			rail: 'paypal',
			news: true,
			why: 'its capture is this app’s, after the window closed, so a refused capture is news'
		},
		{ rail: 'card', news: false, why: 'the decline was on screen in the donor’s browser' },
		{
			rail: 'venmo',
			news: true,
			why: 'its capture is this app’s, after the window closed, so a refused capture is news'
		},
		{
			rail: 'crypto',
			news: false,
			why: 'an address that expires unfilled was a deposit the donor chose not to send'
		},
		{ rail: 'daf', news: false, why: 'the donor was told the grant request went to their fund' },
		{ rail: 'cash', news: false, why: 'staff entered it and no donor session existed' },
		{ rail: 'check', news: false, why: 'staff entered it and no donor session existed' },
		{ rail: 'stock', news: false, why: 'staff marked it received and no donor session existed' },
		{ rail: 'ira_qcd', news: false, why: 'staff marked it received and no donor session existed' }
	] as const)('is $news for $rail — $why', ({ rail, news }) => {
		expect(failureIsNewsToTheDonor(rail)).toBe(news);
	});
});

describe('settleDelivery() — a settlement with no gift behind it', () => {
	it('answers the delivery and tells an operator rather than asking for it again', async () => {
		// no `pendingGift`, so nothing in this deployment names that transaction.
		const mail = mailer();

		const result = await settleDelivery(deps({ email: mail.port }), DELIVERY);

		// nothing a redelivery does can make the row appear: a payment row is written when a quote
		// is minted or never.
		expect(result).toMatchObject({ ok: true, outcome: 'unmatched' });
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(mail.sent[0]?.text).toContain('pi_settle_1');
	});

	it('names the status as this app reads it, never as the processor’s own word', async () => {
		const mail = mailer();

		await settleDelivery(deps({ email: mail.port }), DELIVERY);

		// `settlement.status` is the app's own reading, which PayPal for one spells `COMPLETED`.
		const text = mail.sent[0]?.text;
		expect(text).toContain(
			'Stripe reported a payment that doesn’t match any gift in your records, so nothing was ' +
				'recorded. If it went through, money came in that your records don’t show.'
		);
		expect(text).toMatch(/^Status: succeeded$/m);
	});

	it('writes nothing at all', async () => {
		await settleDelivery(deps(), DELIVERY);

		const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
		expect(groups?.n).toBe(0);
	});

	it('stays quiet where no members have joined', async () => {
		await run(stmt(`delete from auth_user`));
		const mail = mailer();

		const result = await settleDelivery(deps({ email: mail.port }), DELIVERY);

		// there is nowhere to send it, and an alert with no reader must not become an exception
		// on the money path.
		expect(result.ok).toBe(true);
		expect(mail.sent).toHaveLength(0);
	});
});

/**
 * a grant through Chariot, which names no gift on itself.
 *
 * nothing this app sends reaches a grant's metadata, and what a browser wrote there in Chariot's
 * window is never read back (`readSettlement` in ../payments/chariot.ts answers `{}`), so the grant
 * id on the row the server bound it to is the whole of how a delivery finds its gift.
 */
describe('settleDelivery() — a grant through Chariot', () => {
	const GRANT_ID = 'grant-settle-1';

	const grant = (over: Partial<Settlement> = {}) =>
		provider(
			{ ok: true, value: settledEvent({ providerTxnId: GRANT_ID, type: 'grant.updated' }) },
			{
				ok: true,
				value: settlement({
					providerTxnId: GRANT_ID,
					method: 'daf',
					feeMinor: 290,
					metadata: {},
					...over
				})
			},
			'chariot'
		);

	const pendingGrant = (providerReference?: string) =>
		pendingGift({
			method: 'daf',
			processor: 'chariot',
			providerTxnId: GRANT_ID,
			...(providerReference === undefined ? {} : { providerReference })
		});

	const storedReference = async (paymentId: string) => {
		const [row] = await db
			.select({ reference: payment.providerReference })
			.from(payment)
			.where(eq(payment.id, paymentId));
		return row?.reference;
	};

	// Create Grant may answer a grant with no tracking ID; the grant read later carries it.
	it('stores the tracking ID a settlement reads on a gift written without one', async () => {
		const gift = await pendingGrant();

		await settleDelivery(deps({ provider: grant({ reference: 'CH-LATE0001' }) }), DELIVERY);

		expect(await storedReference(gift.paymentId)).toBe('CH-LATE0001');
	});

	it('keeps the tracking ID a gift was written with over the one a settlement reads', async () => {
		const gift = await pendingGrant('CH-FIRST001');

		await settleDelivery(deps({ provider: grant({ reference: 'CH-OTHER001' }) }), DELIVERY);

		expect(await storedReference(gift.paymentId)).toBe('CH-FIRST001');
	});

	it('settles the gift the grant id is bound to, with no gift named on the grant', async () => {
		const gift = await pendingGrant();

		const result = await settleDelivery(deps({ provider: grant() }), DELIVERY);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const [row] = await db.select().from(payment).where(eq(payment.id, gift.paymentId));
		expect(row).toMatchObject({ status: 'succeeded', method: 'daf' });
	});

	it('posts Chariot’s fee after the gift', async () => {
		const gift = await pendingGrant();

		await settleDelivery(deps({ provider: grant() }), DELIVERY);

		const fee = await groupLines('fee', gift.paymentId);
		expect(fee?.lines.map((l) => [l.accountId, l.amountMinor]).sort()).toEqual(
			[
				[POSTING_ACCOUNTS.processorFees.id, 290],
				[POSTING_ACCOUNTS.undepositedFunds.id, -290]
			].sort()
		);
	});

	/**
	 * a grant on the organisation's Chariot account that this deployment never recorded — one given
	 * through another of the org's Chariot pages — is none of these books' business: answered, and
	 * asked for again never, since no redelivery makes a row appear.
	 */
	it('answers a grant no gift here is bound to, writing nothing and telling nobody', async () => {
		const mail = mailer();

		const result = await settleDelivery(deps({ email: mail.port, provider: grant() }), DELIVERY);

		expect(result).toMatchObject({ ok: true, outcome: 'unmatched' });
		const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
		expect(groups?.n).toBe(0);
		expect(mail.sent).toHaveLength(0);
	});

	it('posts a redelivered grant update once', async () => {
		await pendingGrant();
		await settleDelivery(deps({ provider: grant() }), DELIVERY);

		const again = await settleDelivery(deps({ provider: grant() }), DELIVERY);

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
		expect(groups?.n).toBe(2);
	});

	it('thanks the donor for the gift the fund granted, sends no tax receipt, and records that it went', async () => {
		const gift = await pendingGrant();
		const mail = mailer();

		await settleDelivery(deps({ email: mail.port, provider: grant() }), DELIVERY);

		const donorMail = mail.sent.filter((m) => m.to === 'ada@example.org');
		expect(donorMail.map((m) => m.subject)).toEqual(['Hope Foundation received your gift']);
		// the fixture gift is $100.00 with $3.30 of it the covered fee.
		expect(donorMail[0]?.text).toContain('96.70');
		const [row] = await db.select().from(donation).where(eq(donation.id, gift.donationId));
		expect(row?.receiptSentAt).not.toBeNull();
	});

	it('greets the gift’s typed donor name on a DAF grant-received email when sharing an email', async () => {
		await run(
			stmt(
				`insert into contact (id, kind, display_name, primary_email, created_at, updated_at)
				 values ('019fb800-0000-7000-8000-0000000000c4', 'individual', 'Alice Smith', 'couple@example.org', 0, 0)`
			)
		);
		await pendingGift({
			method: 'daf',
			processor: 'chariot',
			providerTxnId: GRANT_ID,
			donorEmail: 'couple@example.org',
			donorName: { firstName: 'Bob', lastName: 'Smith' }
		});
		const mail = mailer();

		await settleDelivery(deps({ email: mail.port, provider: grant() }), DELIVERY);

		const donorMail = mail.sent.find((m) => m.to === 'couple@example.org');
		expect(donorMail?.text).toContain('Dear Bob,');
		expect(donorMail?.text).not.toContain('Alice');
	});

	it('reads a cancelled grant cancelled, posting nothing and writing to nobody', async () => {
		const gift = await pendingGrant();
		const mail = mailer();

		const result = await settleDelivery(
			deps({ email: mail.port, provider: grant({ status: 'cancelled', feeMinor: null }) }),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'updated' });
		const [row] = await db.select().from(payment).where(eq(payment.id, gift.paymentId));
		expect(row?.status).toBe('cancelled');
		const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
		expect(groups?.n).toBe(0);
		expect(mail.sent).toHaveLength(0);
	});

	it('keeps a grant posted when Chariot later reports it cancelled, and tells an operator', async () => {
		const gift = await pendingGrant();
		await settleDelivery(deps({ provider: grant() }), DELIVERY);
		const mail = mailer();

		const result = await settleDelivery(
			deps({ email: mail.port, provider: grant({ status: 'cancelled', feeMinor: null }) }),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'ignored' });
		const [row] = await db.select().from(payment).where(eq(payment.id, gift.paymentId));
		expect(row?.status).toBe('succeeded');
		expect(await groupLines('payment', gift.paymentId)).not.toBeNull();
		expect(await groupLines('fee', gift.paymentId)).not.toBeNull();
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(mail.sent[0]?.text).toContain(gift.paymentId);
		expect(mail.sent[0]?.text).toContain('cancelled');
	});
});

/**
 * a card transaction still has to name its gift, whatever row its id matches: a collection under a
 * repeating gift carries the same kind of id and names none — the metadata paragraph in
 * ./settle.ts's header.
 */
describe('settleDelivery() — a card transaction that names no gift', () => {
	it('is answered unnamed, even where a row carries its id', async () => {
		await pendingGift();

		const result = await settleDelivery(
			deps({ provider: provider(undefined, { ok: true, value: settlement({ metadata: {} }) }) }),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unnamed' });
		const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
		expect(groups?.n).toBe(0);
	});
});

describe('settleDelivery() — a delivery this app cannot act on', () => {
	it('refuses one whose signature did not check out, and asks for it again', async () => {
		const failed: PaymentResult<PaymentEvent> = {
			ok: false,
			reason: 'bad_signature',
			detail: 'the delivery did not verify'
		};

		const result = await settleDelivery(deps({ provider: provider(failed) }), DELIVERY);

		// a deployment holding the wrong signing secret has exactly one place this is visible, and
		// it is the processor's own delivery log.
		expect(result).toMatchObject({ ok: false, reason: 'unverified' });
	});

	it('sends no mail on an unverified delivery', async () => {
		const mail = mailer();

		await settleDelivery(
			deps({
				email: mail.port,
				provider: provider({ ok: false, reason: 'bad_signature', detail: 'nope' })
			}),
			DELIVERY
		);

		// this endpoint is public, so an unverified delivery is anyone's — mailing on one would be
		// a way to send mail from outside.
		expect(mail.sent).toHaveLength(0);
	});

	it('refuses a verified body naming nothing to act on as unreadable, not unverified, and mails nobody', async () => {
		const mail = mailer();
		const detail = 'The webhook event carried a body in a shape this app cannot read.';

		const result = await settleDelivery(
			deps({
				email: mail.port,
				provider: provider({ ok: false, reason: 'invalid_request', detail })
			}),
			DELIVERY
		);

		expect(result).toEqual({ ok: false, reason: 'unreadable', detail });
		expect(mail.sent).toHaveLength(0);
	});

	/**
	 * a delivery that verified and that the adapter cannot read into an event — a resource shape it
	 * does not read, a body naming no event. answered 200, since every redelivery reads the same, so
	 * the one sign of a settlement dropped is the alert.
	 */
	it.each([
		['paypal', 'PayPal'],
		['chariot', 'Chariot']
	] as const)(
		'tells an operator about a verified %s delivery it cannot read, and answers it',
		async (processor, label) => {
			const mail = mailer();
			const detail =
				'A verified delivery named no order, so there is nothing to reconcile it against.';

			const result = await settleDelivery(
				deps({
					email: mail.port,
					provider: provider({ ok: false, reason: 'unsupported', detail }, undefined, processor)
				}),
				DELIVERY
			);

			expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
			expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
			expect(mail.sent[0]?.subject).toContain(label);
			expect(mail.sent[0]?.text).toContain(detail);
		}
	);

	/**
	 * `internal_error` is also what a provider that could not be built answers every call with,
	 * `verifyEvent` on an unsigned body included — so mailing on it would be a way to send mail from
	 * outside, exactly as mailing on `bad_signature` would.
	 */
	it('sends no mail on a verification that faulted', async () => {
		const mail = mailer();

		const result = await settleDelivery(
			deps({
				email: mail.port,
				provider: provider({ ok: false, reason: 'internal_error', detail: 'could not be built' })
			}),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(mail.sent).toHaveLength(0);
	});

	it.each(['rate_limited', 'unreachable', 'provider_error'] as const)(
		'asks for the delivery again when the read failed with %s',
		async (reason: PaymentFailureReason) => {
			await pendingGift();

			const result = await settleDelivery(
				deps({ provider: provider(undefined, { ok: false, reason, detail: 'no answer' }) }),
				DELIVERY
			);

			expect(result).toMatchObject({ ok: false, reason: 'incomplete' });
		}
	);

	/**
	 * a fee the processor has not computed yet holds the delivery open, and holds it open before
	 * anything is written.
	 *
	 * this is what makes the redelivery worth having rather than merely harmless: the charge and its
	 * fee are posted in one batch and the fee is resolved by the read that runs in front of it, so a
	 * refusal here leaves the books untouched and the next delivery posts both together. answered any
	 * other way it is the defect itself — a 200 stops the redeliveries and the fee is never posted;
	 * a posting first and a refusal after is a charge in the books that no redelivery can add the fee
	 * to, because `entry_group_source_idx` refuses the second write.
	 *
	 * nobody is told either. the operator's alert is for a fee that is not coming, and one sent here
	 * would be sent again on every redelivery of a gift that is about to post correctly.
	 */
	it('asks for the delivery again when the fee is not computed yet, and writes nothing', async () => {
		await pendingGift();
		const mail = mailer();

		const result = await settleDelivery(
			deps({
				email: mail.port,
				provider: provider(undefined, {
					ok: false,
					reason: 'fee_not_ready',
					detail: 'the balance transaction has not been computed'
				})
			}),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: false, reason: 'incomplete' });
		const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
		expect(groups?.n).toBe(0);
		expect(mail.sent).toHaveLength(0);
	});

	it('answers a read that will fail identically, and tells an operator', async () => {
		await pendingGift();
		const mail = mailer();

		const result = await settleDelivery(
			deps({
				email: mail.port,
				provider: provider(undefined, {
					ok: false,
					reason: 'not_found',
					detail: 'no such object on this account'
				})
			}),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
	});

	it('answers an event it subscribes to nothing for, and writes nothing', async () => {
		await pendingGift();

		const result = await settleDelivery(
			deps({
				provider: provider({
					ok: true,
					value: {
						id: 'evt_1',
						kind: 'ignored',
						type: 'customer.created',
						occurredAt: new Date('2026-08-03T12:00:00.000Z')
					}
				})
			}),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'ignored' });
		const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
		expect(groups?.n).toBe(0);
	});
});

describe('settleDelivery() — what mail cannot do', () => {
	it('keeps the gift in the books when the receipt does not send', async () => {
		const gift = await pendingGift();
		const mail = mailer(false);

		const result = await settleDelivery(deps({ email: mail.port }), DELIVERY);

		// a non-200 here would make the processor redeliver, and a redelivery re-sends only the
		// mail — the posting is refused by the constraint.
		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
		expect(groups?.n).toBe(2);
		const [row] = await db.select().from(donation).where(eq(donation.id, gift.donationId));
		// the unreceipted backlog, which is what a null in this column is for.
		expect(row?.receiptSentAt).toBeNull();
	});
});

describe('settleDelivery() — a send that faults after the delivery was dealt with', () => {
	/** a gift settled with no fee reported, which is the case that alerts before it receipts. */
	const noFee = () => provider(undefined, { ok: true, value: settlement({ feeMinor: null }) });

	/** a bank debit that failed days after the donor left the form, which writes to the donor. */
	const failedAch = () =>
		provider(undefined, { ok: true, value: settlement({ status: 'failed', method: 'ach' }) });

	it('keeps a banked gift banked when the operator’s alert throws', async () => {
		await pendingGift();
		const mail = brittleMailer((m) => m.subject.includes('recorded without its'));

		const result = await settleDelivery(deps({ email: mail.port, provider: noFee() }), DELIVERY);

		// the batch committed before any of this ran, and a throw out of it would be a 500 the
		// processor reads as "deliver this again" for three days — every retry refused by
		// `payment_provider_txn_idx`, with the gift banked and nobody told.
		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
		expect(groups?.n).toBe(1);
		expect(mail.sent.some((m) => m.subject.includes('Emails about a payment failed'))).toBe(true);
	});

	it('answers the delivery when the donor’s message throws', async () => {
		await pendingGift({ method: 'ach' });
		const mail = brittleMailer((m) => m.subject.includes('did not go through'));

		const result = await settleDelivery(
			deps({ email: mail.port, provider: failedAch() }),
			DELIVERY
		);

		// nothing was banked here, and the answer still matters: a 5xx puts a public endpoint into
		// the processor's failing state, which endangers the deliveries that can be handled.
		expect(result).toMatchObject({ ok: true, outcome: 'updated' });
		const [row] = await db.select().from(payment);
		expect(row?.status).toBe('failed');
		expect(mail.sent.some((m) => m.subject.includes('Emails about a payment failed'))).toBe(true);
	});

	it('sends whoever set the app up to the logs that hold a past fault', async () => {
		await pendingGift({ method: 'ach' });
		const mail = brittleMailer((m) => m.subject.includes('did not go through'));

		await settleDelivery(deps({ email: mail.port, provider: failedAch() }), DELIVERY);

		const report = mail.sent.find((m) => m.subject.includes('Emails about a payment failed'));
		expect(report?.text).toContain('send this email to whoever set up this site');
		expect(report?.text).toMatch(/[^`]docker compose logs app[^`]/);
		expect(report?.text).not.toContain('pnpm');
	});

	it('does not escape when the report itself throws too', async () => {
		await pendingGift();
		const mail = brittleMailer(() => true);

		const result = await settleDelivery(deps({ email: mail.port, provider: noFee() }), DELIVERY);

		// the report rides the transport that may be what faulted, so it is guarded in turn — the
		// sentence reaches the logs before it reaches the transport (./delivery.ts).
		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(mail.sent).toHaveLength(0);
		const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
		expect(groups?.n).toBe(1);
	});

	it('does not escape when the report about the donor’s message throws too', async () => {
		await pendingGift({ method: 'ach' });
		const mail = brittleMailer(() => true);

		const result = await settleDelivery(
			deps({ email: mail.port, provider: failedAch() }),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'updated' });
		expect(mail.sent).toHaveLength(0);
	});
});

describe('settleDelivery() — a settled charge whose fee is unknown', () => {
	it('posts the gift, posts no fee, and says so', async () => {
		const gift = await pendingGift();
		const mail = mailer();

		const result = await settleDelivery(
			deps({
				email: mail.port,
				provider: provider(undefined, { ok: true, value: settlement({ feeMinor: null }) })
			}),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(await groupLines('payment', gift.paymentId)).not.toBeNull();
		// no number is invented for it: undeposited funds is overstated until somebody posts it.
		expect(await groupLines('fee', gift.paymentId)).toBeNull();
		expect(mail.sent.map((m) => m.to)).toContain('ops@hope.example');
	});

	it('sends the operator to the Books correction that posts the fee', async () => {
		await pendingGift();
		const mail = mailer();

		await settleDelivery(
			deps({
				email: mail.port,
				provider: provider(undefined, { ok: true, value: settlement({ feeMinor: null }) })
			}),
			DELIVERY
		);

		const alerted = mail.sent.find((m) => m.subject.includes('recorded without its'));
		expect(alerted?.text).toContain(
			'What to do: Find this payment in your Stripe dashboard and note the fee in the currency ' +
				'the gift was charged in. Don’t convert a fee shown in another currency. Then, on the ' +
				'Books page in your dashboard, post a correction dated the day the payment settled: out ' +
				'of 1020 — Undeposited Funds, into 5200 — Processor Fees.'
		);
	});
});

describe('settleDelivery() — the notice that a gift settled', () => {
	/** the operational mail, which is every message that went to the joined member. */
	const noticesIn = (sent: readonly EmailMessage[]) =>
		sent.filter((m) => m.to === 'ops@hope.example');

	it('tells the organisation once that the gift is in the books', async () => {
		await pendingGift();
		const mail = mailer();

		const result = await settleDelivery(deps({ email: mail.port }), DELIVERY);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const notices = noticesIn(mail.sent);
		expect(notices).toHaveLength(1);
		// the thing that happened, amount included, because the subject line is the whole of what an
		// operator reads on a phone.
		expect(notices[0]?.subject).toContain('USD 100.00');
	});

	it('names the donor, the address it will be receipted at, and the form', async () => {
		await pendingGift();
		const mail = mailer();

		await settleDelivery(deps({ email: mail.port }), DELIVERY);

		const notice = noticesIn(mail.sent)[0];
		expect(notice?.text).toContain('Ada Okafor');
		expect(notice?.text).toContain('ada@example.org');
		// the name an operator gave the form, not the id they have never seen.
		expect(notice?.text).toContain('General Fund');
		// the screen the dashboard actually has. the rail calls it Donations
		// (src/lib/admin/destinations.ts),
		// and an instruction naming a screen that is not there is worse than none.
		expect(notice?.text).toContain('recorded on Donations in your dashboard');
		// nothing to do about a gift that worked, which is what `action: null` renders as.
		expect(notice?.text).not.toContain('What to do');
	});
	it('still goes for a donor who gave no address, and says no receipt went with it', async () => {
		await pendingGift({ donorEmail: null });
		const mail = mailer();

		const result = await settleDelivery(deps({ email: mail.port }), DELIVERY);

		// the case this message exists for: ./receipt.ts sends nothing to a donor with no address and
		// stamps nothing, so before the notice a gift like this reached the books in silence.
		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const notices = noticesIn(mail.sent);
		expect(notices).toHaveLength(1);
		expect(mail.sent).toHaveLength(1);
		expect(notices[0]?.text).toContain('didn’t give an email address');
		expect(notices[0]?.text).toContain('no receipt was sent');
	});

	it('says nothing about a receipt when one is going out', async () => {
		await pendingGift();
		const mail = mailer();

		await settleDelivery(deps({ email: mail.port }), DELIVERY);

		// a receipt that could not be rendered or could not be sent alerts on its own (./receipt.ts),
		// so the only unreceipted case this message speaks about is the donor who gave no address.
		expect(noticesIn(mail.sent)[0]?.text).not.toContain('no receipt was sent');
	});

	it('stays quiet where no members have joined, and still says it in the logs', async () => {
		await pendingGift();
		await run(stmt(`delete from auth_user`));
		const mail = mailer();
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		const result = await settleDelivery(deps({ email: mail.port }), DELIVERY);

		// there is nowhere to send it, and a message with no reader must not become an exception
		// on the money path. the sentence is logged before the transport is reached (./delivery.ts),
		// so a fresh deployment still has a record of the gift landing.
		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(mail.sent.map((m) => m.to)).toEqual(['ada@example.org']);
		expect(logged.mock.calls.flat().join(' ')).toContain('USD 100.00');
		logged.mockRestore();
	});

	it('answers the delivery the same way when the notice itself faults', async () => {
		const gift = await pendingGift();
		const mail = brittleMailer((m) => m.subject.includes('You received'));

		const result = await settleDelivery(deps({ email: mail.port }), DELIVERY);

		// a throw here is a 500 the processor reads as "deliver this again" for three days, against a
		// posting `entry_group_source_idx` refuses every time — the gift banked and the donor
		// receipted again on every retry.
		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(await groupLines('payment', gift.paymentId)).not.toBeNull();
		// the receipt goes first and is unaffected by what happens after it.
		expect(mail.sent.map((m) => m.to)).toEqual(['ada@example.org']);
	});
});

describe('the processor an operator is sent to', () => {
	/**
	 * every path in ./settle.ts that writes an operator a sentence, each run against one processor.
	 *
	 * a table rather than four cases, because the claim is about the file and not about any one
	 * alert: a headline naming the wrong processor sends an operator to a dashboard the payment is
	 * not in, and the way that gets written is a sentence added beside three that already say the
	 * name. an arm added here is the same decision being made again on purpose.
	 *
	 * the outcome is on the table rather than left implied, and it is what keeps every case honest:
	 * the gift and the provider have to name the same processor for the lookup to find the row, and
	 * a case where they disagree reaches `unmatched` — which names a processor correctly while
	 * testing none of the paths below.
	 */
	const alerting: readonly [string, SettleOutcome, (p: ProcessorName) => PaymentProvider][] = [
		[
			'a transaction that could not be read',
			'unactionable',
			(p) =>
				provider(
					undefined,
					{ ok: false, reason: 'not_found', detail: 'no such object on this account' },
					p
				)
		],
		[
			'a settlement the books cannot take',
			'unactionable',
			(p) => provider(undefined, { ok: true, value: settlement({ currency: 'usd' }) }, p)
		],
		[
			'a settled charge whose fee is unknown',
			'posted',
			(p) => provider(undefined, { ok: true, value: settlement({ feeMinor: null }) }, p)
		]
	];

	/** every word this delivery put in front of a person, whichever message carried it. */
	const operatorProse = (sent: readonly EmailMessage[]) =>
		sent.map((m) => `${m.subject} ${m.text} ${m.html}`).join(' ');

	it.each(alerting)('names PayPal and never Stripe for %s', async (_, outcome, build) => {
		await pendingGift({ processor: 'paypal', method: 'paypal' });
		const mail = mailer();

		const result = await settleDelivery(
			deps({ email: mail.port, provider: build('paypal') }),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome });
		// somewhere in the operational mail, because not every message on a path has a processor to
		// name — the notice that a gift reached the books is about the books.
		expect(operatorProse(mail.sent)).toContain('PayPal');
		// and nowhere at all, donor mail included: an operator reading the wrong name goes to a
		// dashboard the payment is not in.
		expect(operatorProse(mail.sent)).not.toContain('Stripe');
	});

	it.each(alerting)('names Stripe and never PayPal for %s', async (_, outcome, build) => {
		await pendingGift();
		const mail = mailer();

		const result = await settleDelivery(
			deps({ email: mail.port, provider: build('stripe') }),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome });
		expect(operatorProse(mail.sent)).toContain('Stripe');
		expect(operatorProse(mail.sent)).not.toContain('PayPal');
	});

	/**
	 * the fourth path, which takes no `pendingGift` — it is the one reached precisely because this
	 * deployment has no payment row for the transaction, so it cannot share the table above. and on
	 * a processor other than PayPal, whose read of a transaction no row names is never made.
	 */
	it('names the processor that settled against no gift here', async () => {
		const mail = mailer();

		const result = await settleDelivery(
			deps({ email: mail.port, provider: provider(undefined, undefined, 'nowpayments') }),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unmatched' });
		expect(mail.sent[0]?.subject).toContain('NOWPayments');
		expect(`${mail.sent[0]?.subject} ${mail.sent[0]?.text}`).not.toContain('Stripe');
		expect(mail.sent[0]?.text).toContain('USD 100.00');
		expect(mail.sent[0]?.text).not.toContain('(minor units)');
	});
});

describe('settleDelivery() — a gift settled on PayPal', () => {
	/** the one-off gift as PayPal's half opens it: an order id in the column, the PayPal rail. */
	const paypalGift = () =>
		pendingGift({ processor: 'paypal', method: 'paypal', providerTxnId: '5O190127TN364715T' });

	/** what the capture reports, which is PayPal's own gross and its own fee. */
	const captured = (over: Partial<Settlement> = {}) =>
		provider(
			{ ok: true, value: settledEvent({ providerTxnId: '5O190127TN364715T' }) },
			{
				ok: true,
				value: settlement({
					providerTxnId: '5O190127TN364715T',
					method: 'paypal',
					feeMinor: 319,
					...over
				})
			},
			'paypal'
		);

	it('posts the gift at PayPal’s gross, with PayPal’s own fee', async () => {
		const gift = await paypalGift();

		const result = await settleDelivery(deps({ provider: captured() }), DELIVERY);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const charge = await groupLines('payment', gift.paymentId);
		expect(charge?.lines.map((l) => l.amountMinor).sort()).toEqual([-10_000, 10_000]);
		// the figure the capture reported, never the 330 the donor was quoted and agreed to.
		const fee = await groupLines('fee', gift.paymentId);
		expect(fee?.lines.map((l) => l.amountMinor).sort()).toEqual([-319, 319]);
	});

	it('records the rail the capture settled on', async () => {
		const gift = await paypalGift();

		await settleDelivery(deps({ provider: captured() }), DELIVERY);

		const [row] = await db.select().from(payment).where(eq(payment.id, gift.paymentId));
		expect(row).toMatchObject({ status: 'succeeded', provider: 'paypal', method: 'paypal' });
	});

	it('posts nothing a second time when the delivery arrives again', async () => {
		const gift = await paypalGift();
		await settleDelivery(deps({ provider: captured() }), DELIVERY);

		const again = await settleDelivery(deps({ provider: captured() }), DELIVERY);

		// `entry_group_source_idx` refuses it, keyed on the payment row rather than on the event —
		// which is what makes PayPal's whole redelivery window a no-op rather than a second gift.
		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
		expect(groups?.n).toBe(2);
		expect(await groupLines('payment', gift.paymentId)).not.toBeNull();
	});

	/**
	 * a later read reporting a posted payment `failed` leaves it settled. PayPal's own read never
	 * reports a settled capture `failed` — one refunded or reversed still reads `succeeded`
	 * (`CAPTURE_STATUSES` in ../payments/paypal.ts) — so this holds the rule for any read that does.
	 */
	it('keeps a posted capture settled when a later read finds it no longer completed, and tells an operator', async () => {
		const gift = await paypalGift();
		await settleDelivery(deps({ provider: captured() }), DELIVERY);
		const mail = mailer();

		const result = await settleDelivery(
			deps({ email: mail.port, provider: captured({ status: 'failed', feeMinor: null }) }),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'ignored' });
		const [row] = await db.select().from(payment).where(eq(payment.id, gift.paymentId));
		expect(row?.status).toBe('succeeded');
		expect(await groupLines('payment', gift.paymentId)).not.toBeNull();
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(mail.sent[0]?.text).toContain(gift.paymentId);
		expect(mail.sent[0]?.text).toContain('failed');
	});

	/**
	 * PayPal's read captures an approved order, so an order another integration on the same PayPal
	 * app opened would be captured by reading it — and none of these books would hold the money.
	 */
	it('never reads, and so never captures, an order this deployment holds no row for', async () => {
		// the same order id against a row Stripe wrote: `payment_provider_txn_idx` is on the pair,
		// so the processor is half the key and not decoration on it.
		await pendingGift({ providerTxnId: '5O190127TN364715T' });
		const mail = mailer();
		const reads = vi.fn(captured().readSettlement);

		const result = await settleDelivery(
			deps({ email: mail.port, provider: { ...captured(), readSettlement: reads } }),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unnamed' });
		expect(reads).not.toHaveBeenCalled();
		const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
		expect(groups?.n).toBe(0);
		expect(mail.sent).toHaveLength(0);
	});

	it('still captures an order it does hold a row for', async () => {
		await paypalGift();
		const reads = vi.fn(captured().readSettlement);

		const result = await settleDelivery(
			deps({ provider: { ...captured(), readSettlement: reads } }),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(reads).toHaveBeenCalledWith('5O190127TN364715T');
	});
});

/**
 * a crypto gift settles at the dollar value of what arrived, whatever was asked, so the gift's own
 * figures are restated to it before it is posted.
 */
describe('settleDelivery() — a crypto gift valued at what arrived', () => {
	const PAYMENT_ID = '5745459419';

	const arrived = (over: Partial<Settlement> = {}): Settlement =>
		settlement({
			providerTxnId: PAYMENT_ID,
			method: 'crypto',
			amountMinor: 8_000,
			feeMinor: null,
			metadata: {},
			arrival: {
				coin: 'xrp',
				coinAmount: '19.36121163',
				valuedBy: 'arrival_rate',
				repeatOf: null
			},
			...over
		});

	const nowpayments = (read: Settlement = arrived()) =>
		provider(
			{ ok: true, value: settledEvent({ providerTxnId: PAYMENT_ID, type: 'finished' }) },
			{ ok: true, value: read },
			'nowpayments'
		);

	/** $100.00 asked, $3.30 of it the fee the donor chose to cover. */
	const pendingCrypto = (over: Parameters<typeof pendingGift>[0] = {}) =>
		pendingGift({
			method: 'crypto',
			processor: 'nowpayments',
			providerTxnId: PAYMENT_ID,
			deposit: { coin: 'xrp', network: 'xrp', validUntil: new Date('2026-08-08T09:00:00.000Z') },
			...over
		});

	it('splits what arrived between gift and covered fee in the ratio the donor was quoted', async () => {
		const gift = await pendingCrypto();

		const result = await settleDelivery(deps({ provider: nowpayments() }), DELIVERY);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const [row] = await db.select().from(donation).where(eq(donation.id, gift.donationId));
		// 330 of 10_000 was fee; 8_000 arrived, so 264 of it is.
		expect(row).toMatchObject({ totalMinor: 8_000, feeMinor: 264 });
		const [line] = await db.select().from(lineItem).where(eq(lineItem.donationId, gift.donationId));
		expect(line).toMatchObject({ unitPriceMinor: 8_000, lineTotalMinor: 8_000 });
		const charge = await groupLines('payment', gift.paymentId);
		expect(charge?.lines.map((l) => l.amountMinor).sort((a, b) => a - b)).toEqual([-8_000, 8_000]);
	});

	it('receipts the coin by the name the donor picked it by, with its network, the amount received rounded and its value', async () => {
		const usdt = { coin: 'usdttrc20', network: 'Tron' };
		await pendingCrypto({
			deposit: { ...usdt, validUntil: new Date('2026-08-08T09:00:00.000Z') }
		});
		const mail = mailer();

		await settleDelivery(
			deps({
				provider: nowpayments(
					arrived({
						arrival: {
							coin: usdt.coin,
							coinAmount: '19.36121163',
							valuedBy: 'arrival_rate',
							repeatOf: null
						}
					})
				),
				email: mail.port,
				payableCoins: async () => [
					{ ...usdt, name: 'Tether USD (Tron)', ticker: 'usdt', memoRequired: false }
				]
			}),
			DELIVERY
		);

		const receipt = mail.sent.find((m) => m.to === 'ada@example.org');
		expect(receipt?.text).toContain('Amount: 19.361 Tether USD on Tron\napprox. 80.00 USD\n');
	});

	it('names a coin the served list does not hold by its code', async () => {
		await pendingCrypto();
		const mail = mailer();

		await settleDelivery(
			deps({ provider: nowpayments(), email: mail.port, payableCoins: async () => null }),
			DELIVERY
		);

		expect(mail.sent.find((m) => m.to === 'ada@example.org')?.text).toContain('XRP');
	});

	it('settles a transaction a scheduled read names, with no delivery behind it', async () => {
		const gift = await pendingCrypto();

		const result = await settleTransaction(deps({ provider: nowpayments() }), {
			providerTxnId: PAYMENT_ID,
			eventId: 'expiry-read'
		});

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const [row] = await db.select().from(payment).where(eq(payment.id, gift.paymentId));
		expect(row).toMatchObject({ status: 'succeeded', amountMinor: 8_000 });
	});

	it('refuses to restate a gift itemized across two funds, posting nothing and telling an operator', async () => {
		await pendingCrypto({
			lines: [
				{ revenueAccountId, amountMinor: 6_000 },
				{ revenueAccountId: OTHER_FUND, amountMinor: 4_000 }
			]
		});
		const mail = mailer();

		const result = await settleDelivery(
			deps({ provider: nowpayments(), email: mail.port }),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
		expect(groups?.n).toBe(0);
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
	});

	it('tells an operator when a payment already posted is reported as another amount received, changing nothing', async () => {
		const gift = await pendingCrypto();
		await settleDelivery(deps({ provider: nowpayments() }), DELIVERY);
		const mail = mailer();

		const result = await settleDelivery(
			deps({
				provider: nowpayments(
					arrived({
						amountMinor: 8_100,
						arrival: {
							coin: 'xrp',
							coinAmount: '19.5',
							valuedBy: 'processor_estimate',
							repeatOf: null
						}
					})
				),
				email: mail.port
			}),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		for (const fact of [
			'Recorded amount: 19.36121163 XRP',
			'Recorded value: USD 80.00',
			'Reported amount: 19.5 XRP',
			'Reported value: USD 81.00'
		]) {
			expect(mail.sent[0]?.text.split('\n')).toContain(fact);
		}
		expect(mail.sent[0]?.text).toContain('with the recorded amount above');
		const [row] = await db.select().from(donation).where(eq(donation.id, gift.donationId));
		expect(row?.totalMinor).toBe(8_000);
	});

	/** each read values the same coins at the estimate of the moment, so the dollars drift. */
	it('tells nobody when a payment already posted is reported at another dollar value alone', async () => {
		await pendingCrypto();
		await settleDelivery(deps({ provider: nowpayments() }), DELIVERY);
		const mail = mailer();

		const result = await settleDelivery(
			deps({ provider: nowpayments(arrived({ amountMinor: 8_100 })), email: mail.port }),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect(mail.sent).toHaveLength(0);
	});

	/** a read can report a state from before the coins landed, which is no news about the gift. */
	it('tells nobody when a payment already posted is read back as still confirming', async () => {
		const gift = await pendingCrypto();
		await settleDelivery(deps({ provider: nowpayments() }), DELIVERY);
		const mail = mailer();

		const result = await settleDelivery(
			deps({ provider: nowpayments(arrived({ status: 'pending' })), email: mail.port }),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'ignored' });
		const [row] = await db.select().from(payment).where(eq(payment.id, gift.paymentId));
		expect(row?.status).toBe('succeeded');
		expect(mail.sent).toHaveLength(0);
	});

	it('still receipts the gift when the coin list cannot be read, naming the coin by its code', async () => {
		await pendingCrypto();
		const mail = mailer();

		await settleDelivery(
			deps({
				provider: nowpayments(),
				email: mail.port,
				payableCoins: async () => {
					throw new Error('the cache went away');
				}
			}),
			DELIVERY
		);

		expect(mail.sent.find((m) => m.to === 'ada@example.org')?.text).toContain('XRP');
	});

	describe('a repeat deposit', () => {
		const CHILD_ID = '5745460001';

		const repeat = () =>
			provider(
				{ ok: true, value: settledEvent({ providerTxnId: CHILD_ID, type: 'finished' }) },
				{
					ok: true,
					value: arrived({
						providerTxnId: CHILD_ID,
						amountMinor: 514,
						occurredAt: new Date('2026-08-10T10:00:00.000Z'),
						arrival: {
							coin: 'xrp',
							coinAmount: '4',
							valuedBy: 'arrival_rate',
							repeatOf: PAYMENT_ID
						}
					})
				},
				'nowpayments'
			);

		it('copies the first gift’s dedication, cause, and typed donor name, and tells nobody the donor named', async () => {
			await run(
				stmt(
					`insert into contact (id, kind, display_name, primary_email, created_at, updated_at)
					 values ('019fb800-0000-7000-8000-0000000000c1', 'individual', 'Alice Smith', 'ada@example.org', 0, 0)`
				)
			);
			const first = await pendingCrypto({
				donorName: { firstName: 'Bob', lastName: 'Smith' },
				programId: PROGRAM_ID,
				tribute: {
					kind: 'memory',
					honoree: 'Margaret Chen',
					notify: {
						name: 'Iris Chen',
						email: 'iris@example.org',
						message: 'Sending love to you.'
					}
				}
			});
			const mail = mailer();

			const result = await settleDelivery(deps({ provider: repeat(), email: mail.port }), DELIVERY);

			expect(result).toMatchObject({ ok: true, outcome: 'posted' });
			const [child] = await db.select().from(payment).where(eq(payment.providerTxnId, CHILD_ID));
			expect(child).toMatchObject({ parentPaymentId: first.paymentId });
			const [gift] = await db
				.select()
				.from(donation)
				.where(eq(donation.id, child?.donationId ?? ''));
			expect(gift).toMatchObject({
				donorName: 'Bob Smith',
				tributeKind: 'memory',
				tributeHonoree: 'Margaret Chen',
				tributeNotifyName: null,
				tributeNotifyEmail: null,
				tributeNotifyMessage: null,
				programId: PROGRAM_ID,
				feeMinor: 0,
				receivedAt: new Date('2026-08-10T10:00:00.000Z')
			});
			expect(mail.sent.map((m) => m.to)).not.toContain('iris@example.org');
			const receipt = mail.sent.find((m) => m.to === 'ada@example.org');
			expect(receipt?.text).toContain('Dear Bob,');
			expect(receipt?.text).toContain('In memory of Margaret Chen');
			expect(receipt?.text).toContain('5.14');
		});

		it('writes the deposit’s own gift an employer match row', async () => {
			await pendingCrypto();

			await settleDelivery(deps({ provider: repeat() }), DELIVERY);

			const [child] = await db.select().from(payment).where(eq(payment.providerTxnId, CHILD_ID));
			const rows = await db
				.select()
				.from(giftMatch)
				.where(eq(giftMatch.donationId, child?.donationId ?? ''));
			expect(rows).toHaveLength(1);
		});

		it('queues the deposit’s own gift for QuickBooks', async () => {
			await connect();
			await pendingCrypto();

			await settleDelivery(deps({ provider: repeat() }), DELIVERY);

			const [child] = await db.select().from(payment).where(eq(payment.providerTxnId, CHILD_ID));
			const charge = await groupLines('payment', child?.id ?? '');
			expect(await queuedForQuickbooks()).toEqual([
				{ entry_group_id: charge?.group.id, status: 'pending', attempts: 0 }
			]);
		});

		it('owes a listening Zap the deposit’s own gift, and the donor no second time', async () => {
			await subscribeZaps();
			const first = await pendingCrypto();
			// the first deposit settled, as it has by the time an address takes a second.
			await db.update(payment).set({ status: 'succeeded' }).where(eq(payment.id, first.paymentId));

			await settleDelivery(deps({ provider: repeat() }), DELIVERY);

			const [child] = await db.select().from(payment).where(eq(payment.providerTxnId, CHILD_ID));
			expect(await owedToZaps()).toEqual([{ trigger: 'new_gift', payment_id: child?.id }]);
		});

		it('never adds to or settles the first gift', async () => {
			const first = await pendingCrypto();

			await settleDelivery(deps({ provider: repeat() }), DELIVERY);

			const [row] = await db.select().from(payment).where(eq(payment.id, first.paymentId));
			expect(row).toMatchObject({ status: 'pending', amountMinor: 10_000 });
			expect(await groupLines('payment', first.paymentId)).toBeNull();
		});

		it('tells an operator about a deposit to an address with no payment here, writing nothing', async () => {
			const mail = mailer();

			const result = await settleDelivery(deps({ provider: repeat(), email: mail.port }), DELIVERY);

			expect(result).toMatchObject({ ok: true, outcome: 'unmatched' });
			expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
			const [groups] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
			expect(groups?.n).toBe(0);
		});
	});

	describe('a payment the read reports refunded as well', () => {
		const REFUND_ID = `${PAYMENT_ID}:refunded`;
		const REFUNDED_AT = new Date('2026-08-05T16:00:00.000Z');

		const refunded = () =>
			nowpayments(
				arrived({ alsoRefunded: { providerReversalId: REFUND_ID, occurredAt: REFUNDED_AT } })
			);

		/** the refund-direction rows. */
		const refundRows = () => db.select().from(payment).where(eq(payment.direction, 'refund'));

		it('settles the gift and posts its whole refund in one delivery, receipting nobody and sending no refund notice', async () => {
			const gift = await pendingCrypto();
			const mail = mailer();

			const result = await settleDelivery(
				deps({ provider: refunded(), email: mail.port }),
				DELIVERY
			);

			expect(result).toMatchObject({ ok: true, outcome: 'posted' });
			expect(await refundRows()).toEqual([
				expect.objectContaining({
					donationId: gift.donationId,
					status: 'succeeded',
					provider: 'nowpayments',
					providerTxnId: REFUND_ID,
					amountMinor: 8_000,
					occurredAt: REFUNDED_AT,
					parentPaymentId: gift.paymentId
				})
			]);
			const [refund] = await refundRows();
			const withdrawn = await groupLines('refund', refund?.id ?? '');
			expect(withdrawn?.lines.map((l) => l.amountMinor).sort((a, b) => a - b)).toEqual([
				-8_000, 8_000
			]);
			expect(mail.sent.map((m) => m.to)).not.toContain('ada@example.org');
		});

		it('leaves no refund notice owed for a later run to send', async () => {
			await pendingCrypto();
			await settleDelivery(deps({ provider: refunded() }), DELIVERY);
			const mail = mailer();

			await sendOwedRefundNotices({ db, email: mail.port }, new Date(Date.now() + 60 * 60_000));

			expect(mail.sent.map((m) => m.to)).not.toContain('ada@example.org');
		});

		it('asks nobody to post the missing fee of a gift refunded in the same delivery', async () => {
			await pendingCrypto();
			const mail = mailer();

			await settleDelivery(deps({ provider: refunded(), email: mail.port }), DELIVERY);

			expect(mail.sent.filter((m) => m.subject.includes('recorded without its'))).toEqual([]);
		});

		it('still asks for the missing fee of a gift the same read reports standing', async () => {
			await pendingCrypto();
			const mail = mailer();

			await settleDelivery(deps({ provider: nowpayments(), email: mail.port }), DELIVERY);

			expect(
				mail.sent.filter((m) => m.subject.includes('recorded without its')).map((m) => m.to)
			).toEqual(['ops@hope.example']);
		});

		it('posts the refund of a gift settled and receipted on an earlier delivery, and tells the donor of it', async () => {
			const gift = await pendingCrypto();
			await settleDelivery(deps({ provider: nowpayments() }), DELIVERY);
			const mail = mailer();

			const result = await settleDelivery(
				deps({ provider: refunded(), email: mail.port }),
				DELIVERY
			);

			expect(result).toMatchObject({ ok: true, outcome: 'posted' });
			expect((await refundRows()).map((r) => [r.providerTxnId, r.parentPaymentId])).toEqual([
				[REFUND_ID, gift.paymentId]
			]);
			expect(mail.sent.map((m) => m.to)).toEqual(['ada@example.org']);
		});

		it('answers the delivery again as already posted, refunding once and telling nobody', async () => {
			await pendingCrypto();
			await settleDelivery(deps({ provider: refunded() }), DELIVERY);
			const mail = mailer();

			const again = await settleDelivery(
				deps({ provider: refunded(), email: mail.port }),
				DELIVERY
			);

			expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
			expect(await refundRows()).toHaveLength(1);
			expect(mail.sent).toEqual([]);
		});

		it('answers a refund its own notification already posted as already posted', async () => {
			await pendingCrypto();
			await settleDelivery(deps({ provider: nowpayments() }), DELIVERY);
			await recordReversal(
				deps({ provider: nowpayments() }),
				{
					kind: 'refund',
					reversedTxnId: PAYMENT_ID,
					providerReversalId: REFUND_ID,
					amountMinor: null,
					currency: 'USD',
					feeReturnedMinor: null,
					occurredAt: REFUNDED_AT,
					reversedMetadata: {}
				},
				'refunded-ipn'
			);

			const again = await settleTransaction(deps({ provider: refunded() }), {
				providerTxnId: PAYMENT_ID,
				eventId: 'scheduled-read'
			});

			expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
			expect(await refundRows()).toHaveLength(1);
		});

		it('settles and refunds a gift a scheduled read finds sent back, with no delivery behind it', async () => {
			const gift = await pendingCrypto();
			const mail = mailer();

			const result = await settleTransaction(deps({ provider: refunded(), email: mail.port }), {
				providerTxnId: PAYMENT_ID,
				eventId: 'scheduled-read'
			});

			expect(result).toMatchObject({ ok: true, outcome: 'posted' });
			const [row] = await db.select().from(payment).where(eq(payment.id, gift.paymentId));
			expect(row?.status).toBe('succeeded');
			expect((await refundRows()).map((r) => r.providerTxnId)).toEqual([REFUND_ID]);
			expect(mail.sent.map((m) => m.to)).not.toContain('ada@example.org');
		});
	});
});

describe('settleDelivery() — what a settled gift owes QuickBooks', () => {
	it('queues nothing where no company is connected', async () => {
		await pendingGift();

		const result = await settleDelivery(deps(), DELIVERY);

		// not connected is the ordinary state of a deployment, and the books do not notice it.
		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(await queuedForQuickbooks()).toEqual([]);
	});

	it('queues the gift and not the processor’s cut, in the commit that posted it', async () => {
		await connect();
		const gift = await pendingGift();

		await settleDelivery(deps(), DELIVERY);

		// the fee posted too — it becomes a line on the sales receipt the gift is sent as, so a row
		// of its own would send the same money twice.
		expect(await groupLines('fee', gift.paymentId)).not.toBeNull();
		const charge = await groupLines('payment', gift.paymentId);
		expect(await queuedForQuickbooks()).toEqual([
			{ entry_group_id: charge?.group.id, status: 'pending', attempts: 0 }
		]);
	});

	it('queues nothing for a gift settled before the company was connected', async () => {
		// the money moved on 3 August and the operator connected from September; what is already in
		// the books from before a connect is the connect flow's backfill.
		await connect(new Date('2026-09-01T00:00:00.000Z'));
		await pendingGift();

		const result = await settleDelivery(deps(), DELIVERY);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(await queuedForQuickbooks()).toEqual([]);
	});

	it('queues nothing a second time for a delivery that arrives again', async () => {
		await connect();
		const gift = await pendingGift();
		await settleDelivery(deps(), DELIVERY);
		// the row as a delivery run already would have left it.
		await run(stmt(`update quickbooks_sync set status = 'sent', remote_id = '42'`));

		const again = await settleDelivery(deps(), DELIVERY);

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		const charge = await groupLines('payment', gift.paymentId);
		expect(await queuedForQuickbooks()).toEqual([
			{ entry_group_id: charge?.group.id, status: 'sent', attempts: 0 }
		]);
	});
});

describe('settleDelivery() — what a settled gift owes a listening Zap', () => {
	it('owes the new gift and the new donor, in the commit that posted it', async () => {
		await subscribeZaps();
		const gift = await pendingGift();

		await settleDelivery(deps(), DELIVERY);

		expect(await owedToZaps()).toEqual([
			{ trigger: 'new_donor', payment_id: gift.paymentId },
			{ trigger: 'new_gift', payment_id: gift.paymentId }
		]);
	});
});

describe('settleDelivery() — what a settled gift owes a listening destination', () => {
	// per-file storage: the destinations are put up and taken down around these cases alone.
	afterEach(async () => {
		for (const table of ['webhook_delivery', 'webhook_destination_event', 'webhook_destination']) {
			await run(stmt(`delete from ${table}`));
		}
	});

	it('owes each destination taking gift.made one row about the gift, in the commit that posted it', async () => {
		await createDestination(db, { url: 'https://crm.example.org/a', events: ['gift.made'] });
		await createDestination(db, { url: 'https://crm.example.org/b', events: ['gift.made'] });
		await createDestination(db, { url: 'https://crm.example.org/c', events: ['gift.refunded'] });
		const gift = await pendingGift();

		await settleDelivery(deps(), DELIVERY);

		const results = await all(
			stmt(`select d.url, w.event, w.subject_id, w.status from webhook_delivery w
			 join webhook_destination d on d.id = w.destination_id order by d.url`)
		);
		expect(results).toEqual(
			['https://crm.example.org/a', 'https://crm.example.org/b'].map((url) => ({
				url,
				event: 'gift.made',
				subject_id: gift.paymentId,
				status: 'pending'
			}))
		);
	});

	it('owes each destination taking donor.added the donor of a first gift, in the commit that posted it', async () => {
		await createDestination(db, { url: 'https://crm.example.org/a', events: ['donor.added'] });
		const gift = await pendingGift();

		await settleDelivery(deps(), DELIVERY);

		const [recorded] = await db
			.select({ contactId: donation.contactId })
			.from(donation)
			.where(eq(donation.id, gift.donationId));
		const results = await all(stmt('select event, subject_id, status from webhook_delivery'));
		expect(results).toEqual([
			{ event: 'donor.added', subject_id: recorded?.contactId, status: 'pending' }
		]);
	});

	it('owes no donor.added for a donor whose checkout never settles', async () => {
		await createDestination(db, { url: 'https://crm.example.org/a', events: ['donor.added'] });

		await pendingGift();

		const results = await all(stmt('select id from webhook_delivery'));
		expect(results).toEqual([]);
	});

	it('owes nothing a second time when the same settlement is delivered again', async () => {
		await createDestination(db, { url: 'https://crm.example.org/a', events: ['gift.made'] });
		await pendingGift();
		await settleDelivery(deps(), DELIVERY);

		const again = await settleDelivery(deps(), DELIVERY);

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		const results = await all(stmt('select id from webhook_delivery'));
		expect(results).toHaveLength(1);
	});
});
