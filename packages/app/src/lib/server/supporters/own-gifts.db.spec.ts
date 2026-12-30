import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POSTING_ACCOUNTS, postableId } from '$lib/server/db/accounts';
import { createDb, type Db } from '$lib/server/db/client';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { parseKeysetCursor } from '$lib/server/db/keyset-cursor';
import {
	contact,
	donation,
	payment,
	pledge,
	program,
	recurringPlan,
	supporter,
	type PaymentMethod,
	type PaymentStatus
} from '$lib/server/db/schema';
import { type AuthorizedGiftInput, recordAuthorizedGift } from '$lib/server/donations/record';
import type { EmailMessage, EmailProvider } from '$lib/server/email/provider';
import { writeOrgRow } from '$lib/server/org/org-row.testing';
import { createDeferredWork } from '$lib/server/runtime/deferred';
import { createRateLimiter } from '$lib/server/runtime/rate-limiter';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';
import { emptySupporterTables, fromCaller, STARTED_AT } from './fundraiser.testing';
import { formatCoinAmount, listOwnGifts, sendOwnGiftReceipt } from './own-gifts';
import { ownGiftsFile } from './gifts-file';
import { type LinkMail, requestSignInLink, signInWithLink } from './links';
import { sweepSupporterLeftovers } from './sweep';

let db: Db;
let seq = 0;
const nextId = (prefix = '019fc500-0000-7000-8000-') =>
	`${prefix}${String(++seq).padStart(12, '0')}`;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	// `pledge` references `donation`, `contact` and `form`, so clear it before `emptySupporterTables()`.
	await run(stmt('delete from pledge'));
	await emptySupporterTables();
	await run(stmt('delete from program'));
	await writeOrgRow(client, {
		tax_id: '12-3456789',
		address_line1: '400 Mill Street',
		city: 'Portland',
		region: 'OR',
		postal_code: '97205',
		country: 'US'
	});
});

async function createContact(email: string, name = 'Jordan Ellis', archivedAt: Date | null = null) {
	const id = nextId();
	await db.insert(contact).values({
		id,
		kind: 'individual',
		displayName: name,
		primaryEmail: email,
		createdAt: STARTED_AT,
		updatedAt: STARTED_AT,
		archivedAt
	});
	return id;
}

async function createGift(options: {
	readonly contactId: string;
	readonly amountMinor: number;
	readonly receivedAt: Date;
	readonly method?: PaymentMethod;
	readonly paymentStatus?: PaymentStatus;
	readonly refundMinor?: number;
	readonly programId?: string | null;
	readonly coin?: string | null;
	readonly coinAmount?: string | null;
	readonly receiptSentAt?: Date | null;
	readonly note?: string | null;
	readonly donorName?: string | null;
	readonly donorAddress?: {
		readonly street: string | null;
		readonly city: string | null;
		readonly state: string | null;
		readonly postalCode: string | null;
		readonly country: string | null;
	};
}) {
	const id = nextId();
	const formId = `frm_${String(++seq).padStart(16, '0')}`;
	await run(
		stmt(
			`insert into form (id, name, revenue_account_id, currency, created_at, updated_at)
			 values (?, 'Form', ?, 'USD', 0, 0)`,
			formId,
			POSTING_ACCOUNTS.donationsDeductible.id
		)
	);
	await db.insert(donation).values({
		id,
		contactId: options.contactId,
		formId,
		programId: options.programId ?? null,
		totalMinor: options.amountMinor,
		feeMinor: 0,
		nonDeductibleMinor: 0,
		currency: 'USD',
		receivedAt: options.receivedAt,
		receiptSentAt: options.receiptSentAt ?? null,
		note: options.note ?? null,
		donorName: options.donorName ?? null,
		donorStreet: options.donorAddress?.street ?? null,
		donorCity: options.donorAddress?.city ?? null,
		donorState: options.donorAddress?.state ?? null,
		donorPostalCode: options.donorAddress?.postalCode ?? null,
		donorCountry: options.donorAddress?.country ?? null,
		createdAt: options.receivedAt
	});
	await db.insert(payment).values({
		id: nextId(),
		donationId: id,
		direction: 'inbound',
		method: options.method ?? 'card',
		provider:
			options.method === 'daf' ? 'chariot' : options.method === 'crypto' ? 'nowpayments' : 'stripe',
		providerTxnId: `txn_${nextId()}`,
		amountMinor: options.amountMinor,
		currency: 'USD',
		status: options.paymentStatus ?? 'succeeded',
		coin: options.coin ?? null,
		coinAmount: options.coinAmount ?? null,
		occurredAt: options.receivedAt,
		createdAt: options.receivedAt
	});
	if (options.refundMinor && options.refundMinor > 0) {
		await db.insert(payment).values({
			id: nextId(),
			donationId: id,
			direction: 'refund',
			method: options.method ?? 'card',
			provider: 'stripe',
			providerTxnId: `txn_${nextId()}`,
			amountMinor: options.refundMinor,
			currency: 'USD',
			status: 'succeeded',
			occurredAt: new Date(options.receivedAt.getTime() + 1000),
			createdAt: new Date(options.receivedAt.getTime() + 1000)
		});
	}
	return id;
}

/** a repeating gift as the donation endpoint records it: authorized, with no plan and no payment. */
async function authorizeGift(
	gift: Pick<AuthorizedGiftInput, 'contactId' | 'interval' | 'method'>
): Promise<{ donationId: string; formId: string }> {
	const donationId = nextId();
	const formId = `frm_${String(++seq).padStart(16, '0')}`;
	await run(
		stmt(
			`insert into form (id, name, revenue_account_id, currency, created_at, updated_at)
			 values (?, 'Form', ?, 'USD', 0, 0)`,
			formId,
			POSTING_ACCOUNTS.donationsDeductible.id
		)
	);
	const written = await recordAuthorizedGift(db, {
		...gift,
		donationId,
		formId,
		donorName: 'Jordan Ellis',
		donorAddress: null,
		origin: null,
		currency: 'USD',
		totalMinor: 2500,
		feeMinor: 0,
		lines: [
			{
				label: 'Donation',
				revenueAccountId: postableId('donationsDeductible'),
				amountMinor: 2500
			}
		],
		note: undefined,
		tribute: null,
		programId: null,
		occurredAt: new Date('2026-12-15T12:00:00.000Z')
	});
	if (!written.ok) throw new Error(`the authorized gift was not written: ${written.detail}`);
	return { donationId, formId };
}

describe('donor sign-in without a campaign', () => {
	it('creates a supporter row for a donor contact with a gift, mails a sign-in link, and keeps the row after sweep', async () => {
		const donorId = await createContact('Jordan@Example.org', 'Jordan Ellis');
		await createGift({ contactId: donorId, amountMinor: 2500, receivedAt: STARTED_AT });

		const mailed: LinkMail[] = [];
		const deferred = createDeferredWork();
		const limiters = specRateLimiters();
		const asked = await requestSignInLink(
			{
				db,
				limiters: {
					signInByCaller: limiters.SUPPORTER_SIGN_IN_CALLER_RATE_LIMITER,
					signInByAddress: limiters.SUPPORTER_SIGN_IN_ADDRESS_RATE_LIMITER,
					resendByCaller: limiters.SUPPORTER_RESEND_CALLER_RATE_LIMITER,
					resendByPage: limiters.SUPPORTER_RESEND_RATE_LIMITER
				},
				defer: (work) => deferred.waitUntil(work),
				sendLink: async (mail) => {
					mailed.push(mail);
				},
				now: STARTED_AT
			},
			fromCaller(),
			'jordan@example.org'
		);
		expect(asked).toBe('sent');
		await deferred.settled();
		expect(mailed).toHaveLength(1);
		expect(mailed[0]?.arm).toEqual({ kind: 'returning' });

		const opened = await signInWithLink(
			db,
			fromCaller(),
			mailed[0]!.token,
			new Date(STARTED_AT.getTime() + 1000)
		);
		expect(opened.ok).toBe(true);

		// after the link expires and is swept, a signed-in donor with no campaigns stays in supporter.
		await sweepSupporterLeftovers(db, new Date(STARTED_AT.getTime() + 40 * 24 * 60 * 60_000));
		const [kept] = await db
			.select({ email: supporter.email, name: supporter.name })
			.from(supporter)
			.where(eq(supporter.email, 'jordan@example.org'));
		expect(kept).toEqual({ email: 'jordan@example.org', name: 'Jordan Ellis' });
	});

	it('mails nothing for a contact with no gifts or plans', async () => {
		await createContact('no-gifts@example.org', 'No Gifts');
		const mailed: LinkMail[] = [];
		const deferred = createDeferredWork();
		const limiters = specRateLimiters();
		await requestSignInLink(
			{
				db,
				limiters: {
					signInByCaller: limiters.SUPPORTER_SIGN_IN_CALLER_RATE_LIMITER,
					signInByAddress: limiters.SUPPORTER_SIGN_IN_ADDRESS_RATE_LIMITER,
					resendByCaller: limiters.SUPPORTER_RESEND_CALLER_RATE_LIMITER,
					resendByPage: limiters.SUPPORTER_RESEND_RATE_LIMITER
				},
				defer: (work) => deferred.waitUntil(work),
				sendLink: async (mail) => {
					mailed.push(mail);
				},
				now: STARTED_AT
			},
			fromCaller(),
			'no-gifts@example.org'
		);
		await deferred.settled();
		expect(mailed).toHaveLength(0);
	});

	it('mails a sign-in link for a contact with only a recurring plan, and ignores archived contacts', async () => {
		const subscriberId = await createContact('plan-only@example.org', 'Plan Only');
		const archivedId = await createContact('archived-donor@example.org', 'Archived', STARTED_AT);
		const formId = `frm_${String(++seq).padStart(16, '0')}`;
		await run(
			stmt(
				`insert into form (id, name, revenue_account_id, currency, created_at, updated_at)
				 values (?, 'Form', ?, 'USD', 0, 0)`,
				formId,
				POSTING_ACCOUNTS.donationsDeductible.id
			)
		);
		await db.insert(recurringPlan).values({
			id: nextId(),
			contactId: subscriberId,
			formId,
			amountMinor: 2500,
			currency: 'USD',
			interval: 'monthly',
			status: 'active',
			provider: 'stripe',
			providerSubscriptionId: `sub_${nextId()}`,
			providerCustomerId: `cus_${nextId()}`,
			startedAt: STARTED_AT,
			createdAt: STARTED_AT,
			updatedAt: STARTED_AT
		});
		await createGift({ contactId: archivedId, amountMinor: 5000, receivedAt: STARTED_AT });

		const mailed: LinkMail[] = [];
		const deferred = createDeferredWork();
		const limiters = specRateLimiters();
		const deps = {
			db,
			limiters: {
				signInByCaller: limiters.SUPPORTER_SIGN_IN_CALLER_RATE_LIMITER,
				signInByAddress: limiters.SUPPORTER_SIGN_IN_ADDRESS_RATE_LIMITER,
				resendByCaller: limiters.SUPPORTER_RESEND_CALLER_RATE_LIMITER,
				resendByPage: limiters.SUPPORTER_RESEND_RATE_LIMITER
			},
			defer: (work: Promise<unknown>) => deferred.waitUntil(work),
			sendLink: async (mail: LinkMail) => {
				mailed.push(mail);
			},
			now: STARTED_AT
		};

		await requestSignInLink(deps, fromCaller(), 'plan-only@example.org');
		await requestSignInLink(deps, fromCaller(), 'archived-donor@example.org');
		await deferred.settled();
		expect(mailed.map((m) => m.to)).toEqual(['plan-only@example.org']);
	});
});

describe('My gifts listing and CSV export', () => {
	it('reads gifts across multiple contacts with the same email (case ignored), filters by status, paginates, and exports CSV', async () => {
		const first = await createContact('jordan@example.org', 'Jordan Ellis');
		const second = await createContact('JORDAN@example.org', 'Jordan E.');
		const other = await createContact('other@example.org', 'Other Person');

		const liveProgId = nextId();
		const archivedProgId = nextId();
		await db.insert(program).values([
			{
				id: liveProgId,
				name: 'Backpack meals',
				createdAt: STARTED_AT,
				updatedAt: STARTED_AT
			},
			{
				id: archivedProgId,
				name: 'Old program',
				archivedAt: STARTED_AT,
				createdAt: STARTED_AT,
				updatedAt: STARTED_AT
			}
		]);

		await createGift({
			contactId: first,
			amountMinor: 2500,
			receivedAt: new Date('2026-12-15T12:00:00.000Z'),
			programId: liveProgId,
			note: 'internal note must not appear'
		});
		await createGift({
			contactId: second,
			amountMinor: 18240,
			receivedAt: new Date('2026-11-26T12:00:00.000Z'),
			method: 'crypto',
			coin: 'eth',
			coinAmount: '0.05'
		});
		await createGift({
			contactId: first,
			amountMinor: 12000,
			refundMinor: 2000,
			receivedAt: new Date('2026-11-02T12:00:00.000Z'),
			method: 'paypal',
			programId: archivedProgId
		});
		await createGift({
			contactId: second,
			amountMinor: 1000,
			receivedAt: new Date('2026-12-28T12:00:00.000Z'),
			method: 'ach',
			paymentStatus: 'pending'
		});
		await createGift({
			contactId: other,
			amountMinor: 999900,
			receivedAt: new Date('2026-12-29T12:00:00.000Z')
		});

		const whole = await listOwnGifts(db, 'jordan@example.org', 'Riverside Food Pantry', {
			includeStatuses: true
		});
		expect(whole.gifts.map((g) => g.amountMinor)).toEqual([1000, 2500, 18240, 12000]);
		expect(whole.availableStatuses).toEqual(['pending', 'completed', 'partially_refunded']);
		expect(whole.gifts[0]).toMatchObject({
			status: 'pending',
			canEmailReceipt: false,
			method: 'Bank transfer',
			supports: { name: 'Riverside Food Pantry', href: '/' }
		});
		expect(whole.gifts[1]).toMatchObject({
			status: 'completed',
			canEmailReceipt: true,
			supports: { name: 'Backpack meals', href: `/programs/${liveProgId}` }
		});
		expect(whole.gifts[2]).toMatchObject({
			method: 'Crypto',
			coin: '0.05 ETH'
		});
		expect(whole.gifts[3]).toMatchObject({
			status: 'partially_refunded',
			refundedMinor: 2000,
			canEmailReceipt: true,
			supports: { name: 'Old program', href: null }
		});

		const page1 = await listOwnGifts(db, 'jordan@example.org', 'Riverside Food Pantry', {
			statuses: ['completed'],
			limit: 1
		});
		expect(page1.gifts).toHaveLength(1);
		if (page1.next === null) throw new Error('expected next cursor');
		const page2 = await listOwnGifts(db, 'jordan@example.org', 'Riverside Food Pantry', {
			statuses: ['completed'],
			after: parseKeysetCursor(page1.next),
			limit: 1
		});
		expect(page2.gifts).toHaveLength(1);
		expect(page2.next).toBeNull();

		const csv = ownGiftsFile(whole.gifts);
		expect(
			csv.startsWith('\uFEFFDate,Status,Supports,Amount,Refunded,Currency,How often,Method')
		).toBe(true);
		expect(csv).toContain(
			'2026-11-02,Partly refunded,Old program,120.00,20.00,USD,One-time,PayPal'
		);
		expect(csv).toContain(
			'2026-11-26,Completed,Riverside Food Pantry,182.40,,USD,One-time,Crypto (0.05 ETH)'
		);
		expect(csv).not.toContain('internal note');
		expect(csv).not.toContain('9999.00');
	});

	it('shows a repeating gift nobody finished with the frequency and method its donor chose', async () => {
		const contactId = await createContact('jordan@example.org');
		await authorizeGift({ contactId, interval: 'yearly', method: 'paypal' });

		const { gifts } = await listOwnGifts(db, 'jordan@example.org', 'Riverside Food Pantry');

		expect(gifts).toMatchObject([{ status: 'pending', frequency: 'Yearly', method: 'PayPal' }]);
		expect(ownGiftsFile(gifts)).toContain(
			'2026-12-15,Pending,Riverside Food Pantry,25.00,,USD,Yearly,PayPal'
		);
	});

	it('shows a repeating gift as its plan and payment have it once they exist', async () => {
		const contactId = await createContact('jordan@example.org');
		const { donationId, formId } = await authorizeGift({
			contactId,
			interval: 'yearly',
			method: 'paypal'
		});
		const planId = nextId();
		await db.insert(recurringPlan).values({
			id: planId,
			contactId,
			formId,
			amountMinor: 2500,
			currency: 'USD',
			interval: 'monthly',
			status: 'active',
			provider: 'stripe',
			providerSubscriptionId: `sub_${planId}`,
			providerCustomerId: `cus_${planId}`,
			startedAt: STARTED_AT,
			createdAt: STARTED_AT,
			updatedAt: STARTED_AT
		});
		await db.update(donation).set({ recurringId: planId }).where(eq(donation.id, donationId));
		await db.insert(payment).values({
			id: nextId(),
			donationId,
			direction: 'inbound',
			method: 'ach',
			provider: 'stripe',
			providerTxnId: `txn_${planId}`,
			amountMinor: 2500,
			currency: 'USD',
			status: 'succeeded',
			occurredAt: STARTED_AT,
			createdAt: STARTED_AT
		});

		const { gifts } = await listOwnGifts(db, 'jordan@example.org', 'Riverside Food Pantry');

		expect(gifts).toMatchObject([
			{ status: 'completed', frequency: 'Monthly', method: 'Bank transfer' }
		]);
	});

	it('trims trailing decimal zeros from crypto coin amounts', () => {
		expect(formatCoinAmount('0.05000000', 'eth')).toBe('0.05 ETH');
		expect(formatCoinAmount('2.0000', 'btc')).toBe('2 BTC');
		expect(formatCoinAmount('100', 'usdc')).toBe('100 USDC');
	});
});

describe('Email receipt', () => {
	function fakeEmail() {
		const sent: EmailMessage[] = [];
		const provider: EmailProvider = {
			send: async (message) => {
				sent.push(message);
				return { ok: true, id: 'msg-1' };
			}
		};
		return { sent, provider };
	}

	it('sends a fresh receipt copy to the signed-in address without touching receipt_sent_at, and sends DAF thank-you for grants', async () => {
		const jordan = await createContact('Jordan@Example.org', 'Jordan Ellis');
		const other = await createContact('other@example.org', 'Other');
		const stamped = new Date('2026-12-15T12:05:00.000Z');
		const cardGift = await createGift({
			contactId: jordan,
			amountMinor: 2500,
			receivedAt: new Date('2026-12-15T12:00:00.000Z'),
			receiptSentAt: stamped
		});
		const dafGift = await createGift({
			contactId: jordan,
			amountMinor: 50000,
			method: 'daf',
			receivedAt: new Date('2026-12-16T12:00:00.000Z')
		});
		const pendingGift = await createGift({
			contactId: jordan,
			amountMinor: 1000,
			paymentStatus: 'pending',
			receivedAt: new Date('2026-12-17T12:00:00.000Z')
		});
		const othersGift = await createGift({
			contactId: other,
			amountMinor: 5000,
			receivedAt: new Date('2026-12-18T12:00:00.000Z')
		});

		const { sent, provider } = fakeEmail();
		const limiter = createRateLimiter({ limit: 5, period: 3600 });
		const deps = { db, email: provider, receiptLimiter: limiter };
		const signedIn = { supporterId: 'sup-1', email: 'jordan@example.org' };

		expect(await sendOwnGiftReceipt(deps, signedIn, cardGift)).toBe('sent');
		expect(await sendOwnGiftReceipt(deps, signedIn, dafGift)).toBe('sent');
		expect(sent).toHaveLength(2);
		expect(sent[0]?.to).toBe('jordan@example.org');
		expect(sent[1]?.to).toBe('jordan@example.org');

		const [cardRow] = await db
			.select({ receiptSentAt: donation.receiptSentAt })
			.from(donation)
			.where(eq(donation.id, cardGift));
		const [dafRow] = await db
			.select({ receiptSentAt: donation.receiptSentAt })
			.from(donation)
			.where(eq(donation.id, dafGift));
		expect(cardRow?.receiptSentAt?.getTime()).toBe(stamped.getTime());
		expect(dafRow?.receiptSentAt).toBeNull();

		expect(await sendOwnGiftReceipt(deps, signedIn, pendingGift)).toBe('not_found');
		expect(await sendOwnGiftReceipt(deps, signedIn, othersGift)).toBe('not_found');
	});

	it('rate-limits resends per supporter', async () => {
		const jordan = await createContact('jordan@example.org');
		const gift = await createGift({ contactId: jordan, amountMinor: 2500, receivedAt: STARTED_AT });
		const { provider } = fakeEmail();
		const limiter = createRateLimiter({ limit: 1, period: 3600 });
		const deps = { db, email: provider, receiptLimiter: limiter };
		const signedIn = { supporterId: 'sup-1', email: 'jordan@example.org' };

		expect(await sendOwnGiftReceipt(deps, signedIn, gift)).toBe('sent');
		expect(await sendOwnGiftReceipt(deps, signedIn, gift)).toBe('too_many');
	});

	it('sends crypto, stock, and IRA QCD receipt copies with their asset details', async () => {
		const jordan = await createContact('jordan@example.org');
		const cryptoGift = await createGift({
			contactId: jordan,
			amountMinor: 18240,
			method: 'crypto',
			coin: 'eth',
			coinAmount: '0.05',
			receivedAt: STARTED_AT
		});
		const stockGift = await createGift({
			contactId: jordan,
			amountMinor: 120000,
			method: 'stock',
			receivedAt: STARTED_AT
		});
		const [stockRow] = await db
			.select({ formId: donation.formId })
			.from(donation)
			.where(eq(donation.id, stockGift));
		if (!stockRow?.formId) throw new Error('missing stock formId');
		await db.insert(pledge).values({
			id: nextId(),
			contactId: jordan,
			formId: stockRow.formId,
			donationId: stockGift,
			currency: 'USD',
			reference: 'HL-AAPL-1A2B',
			method: 'stock',
			ticker: 'AAPL',
			sharesMillionths: 5_000_000,
			createdAt: STARTED_AT
		});
		const iraGift = await createGift({
			contactId: jordan,
			amountMinor: 250000,
			method: 'ira_qcd',
			receivedAt: STARTED_AT
		});
		const [iraRow] = await db
			.select({ formId: donation.formId })
			.from(donation)
			.where(eq(donation.id, iraGift));
		if (!iraRow?.formId) throw new Error('missing ira formId');
		await db.insert(pledge).values({
			id: nextId(),
			contactId: jordan,
			formId: iraRow.formId,
			donationId: iraGift,
			currency: 'USD',
			reference: 'HL-IRA-3C4D',
			method: 'ira_qcd',
			custodian: 'Fidelity',
			amountMinor: 250000,
			createdAt: STARTED_AT
		});

		const { sent, provider } = fakeEmail();
		const deps = {
			db,
			email: provider,
			receiptLimiter: createRateLimiter({ limit: 5, period: 3600 }),
			payableCoins: async () => [
				{ coin: 'eth', ticker: 'ETH', name: 'Ethereum', network: 'ETH', memoRequired: false }
			]
		};
		const signedIn = { supporterId: 'sup-1', email: 'jordan@example.org' };

		expect(await sendOwnGiftReceipt(deps, signedIn, cryptoGift)).toBe('sent');
		expect(await sendOwnGiftReceipt(deps, signedIn, stockGift)).toBe('sent');
		expect(await sendOwnGiftReceipt(deps, signedIn, iraGift)).toBe('sent');
		expect(sent).toHaveLength(3);
		expect(sent[0]?.text).toContain('Ethereum');
		expect(sent[1]?.text).toContain('AAPL');
		expect(sent[2]?.text).toContain('IRA');
	});

	it('addresses a resent receipt copy to the gift donor name instead of the contact display name', async () => {
		const alice = await createContact('shared@example.org', 'Alice Smith');
		const gift = await createGift({
			contactId: alice,
			donorName: 'Bob Smith',
			amountMinor: 2500,
			receivedAt: STARTED_AT
		});
		const { sent, provider } = fakeEmail();
		const deps = {
			db,
			email: provider,
			receiptLimiter: createRateLimiter({ limit: 5, period: 3600 })
		};

		expect(
			await sendOwnGiftReceipt(deps, { supporterId: 'sup-1', email: 'shared@example.org' }, gift)
		).toBe('sent');
		expect(sent).toHaveLength(1);
		expect(sent[0]?.text).toContain('Dear Bob,');
		expect(sent[0]?.text).toContain('Bob Smith');
		expect(sent[0]?.text).not.toContain('Alice');
	});

	it('addresses a resent DAF thank-you copy to the gift donor name instead of the contact display name', async () => {
		const alice = await createContact('shared@example.org', 'Alice Smith');
		const dafGift = await createGift({
			contactId: alice,
			donorName: 'Bob Smith',
			amountMinor: 50000,
			method: 'daf',
			receivedAt: STARTED_AT
		});
		const { sent, provider } = fakeEmail();
		const deps = {
			db,
			email: provider,
			receiptLimiter: createRateLimiter({ limit: 5, period: 3600 })
		};

		expect(
			await sendOwnGiftReceipt(deps, { supporterId: 'sup-1', email: 'shared@example.org' }, dafGift)
		).toBe('sent');
		expect(sent).toHaveLength(1);
		expect(sent[0]?.text).toContain('Dear Bob,');
		expect(sent[0]?.text).not.toContain('Alice');
	});

	it('falls back to the contact display name when the gift donor name is null', async () => {
		const alice = await createContact('alice@example.org', 'Alice Smith');
		const gift = await createGift({
			contactId: alice,
			donorName: null,
			amountMinor: 2500,
			receivedAt: STARTED_AT
		});
		const { sent, provider } = fakeEmail();
		const deps = {
			db,
			email: provider,
			receiptLimiter: createRateLimiter({ limit: 5, period: 3600 })
		};

		expect(
			await sendOwnGiftReceipt(deps, { supporterId: 'sup-1', email: 'alice@example.org' }, gift)
		).toBe('sent');
		expect(sent).toHaveLength(1);
		expect(sent[0]?.text).toContain('Dear Alice,');
		expect(sent[0]?.text).toContain('Alice Smith');
	});

	it('includes donor address on a resent receipt copy when the gift stores one', async () => {
		const jordan = await createContact('jordan@example.org', 'Jordan Ellis');
		const gift = await createGift({
			contactId: jordan,
			amountMinor: 5000,
			receivedAt: STARTED_AT,
			donorAddress: {
				street: '123 Oak St',
				city: 'Austin',
				state: 'TX',
				postalCode: '78701',
				country: 'United States'
			}
		});
		const { sent, provider } = fakeEmail();
		const deps = {
			db,
			email: provider,
			receiptLimiter: createRateLimiter({ limit: 5, period: 3600 })
		};

		expect(
			await sendOwnGiftReceipt(deps, { supporterId: 'sup-1', email: 'jordan@example.org' }, gift)
		).toBe('sent');
		expect(sent).toHaveLength(1);
		expect(sent[0]?.text).toContain('Donor address: 123 Oak St, Austin, TX 78701, United States');
		expect(sent[0]?.html).toContain('Donor address');
		expect(sent[0]?.html.replaceAll(/<[^>]+>/g, '')).toContain(
			'Donor address: 123 Oak St, Austin, TX 78701, United States'
		);
	});
});
