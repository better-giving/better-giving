import { and, eq, sql } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseContact } from '../contacts/contact-input';
import { listContacts } from '../contacts/queries';
import { postableId } from '../db/accounts';
import { createDb, type Db } from '../db/client';
import type { PostableAccountId } from '../db/postable';
import { dispute, entryGroup, ledgerEntry, payment, zapierDelivery } from '../db/schema';
import { consoleLines } from '../email/console.testing';
import type { EmailMessage, EmailProvider } from '../email/provider';
import {
	refusing,
	type PaymentResult,
	type RecurringGiftEnd,
	type Reversal,
	type ReversalRead,
	type Settlement
} from '../payments/provider';
import { soleProcessor } from '../payments/processors.testing';
import type { SettleDeps } from './delivery';
import { markMatched } from '../matching/match';
import { listDonations, readMatchGift } from './queries';
import { recordDonation } from './record';
import { createDestination } from '../webhooks/destinations';
import type { WebhookEvent } from '../../webhooks/catalog';
import { sendOwedRefundNotices } from './refund-notice';
import { recordReversal } from './reverse';
import { settleDelivery, settleTransaction } from './settle';
import { all, client, first, run, stmt } from '$lib/server/db/database.testing';

// the refund half, against a real database: what a refund or a dispute the port has read does to the gift
// it names.
//
// every case starts from a gift the settlement path itself put in the books, so what is reversed is
// the posting production writes rather than one drawn here. the reversal arrives through
// `recordReversal`, the seam below the processor's read — which processor reports one, and how,
// is each adapter's own spec.

const FORM_ID = 'frm_reversepath00001';
const SETTLED_AT = new Date('2026-08-03T12:00:00.000Z');
const REFUNDED_AT = new Date('2026-08-20T15:00:00.000Z');

let db: Db;
let fund: PostableAccountId;

beforeAll(() => {
	db = createDb(client);
	fund = postableId('donationsDeductible');
});

beforeEach(async () => {
	for (const table of [
		'dispute',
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
		'recurring_plan',
		'contact',
		'form',
		'org_profile'
	]) {
		await run(stmt(`delete from ${table}`));
	}
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
		                   suggested_amounts, allowed_origins, created_at, updated_at)
		 values (?, 'General Fund', 'live', ?, 'USD', 500, 1000000, '[]', '[]', 0, 0)`,
			FORM_ID,
			fund
		)
	);
	await run(stmt('delete from auth_user'));
	await run(
		stmt(`insert into auth_user (id, name, email, email_verified, created_at, updated_at)
		 values ('01900000-0000-7000-8000-00000000a001', 'Hope Ops', 'ops@hope.example', 1, 0, 0)`)
	);
	await run(
		stmt(`insert into org_profile (id, legal_name, tax_id, deductibility_statement, address_line1,
		                          city, country, created_at, updated_at)
		 values ('default', 'Hope Foundation', '12-3456789', 'No goods or services were provided.',
		         '1 Main St', 'Springfield', 'US', 0, 0)`)
	);
});

/** the mail transport, recording what it was handed. */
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

/** the processor's read of the gift's own charge, which is all the settlement path asks of it. */
function charged(settlement: Settlement): SettleDeps['provider'] {
	return {
		...refusing('stripe', 'unsupported', 'not part of the refund path'),
		readSettlement: async () => ({ ok: true, value: settlement })
	};
}

/** the deps a delivery arrives with; the processors a stop is made through hold `provider` alone. */
function deps(over: Partial<SettleDeps> = {}): SettleDeps {
	const provider =
		over.provider ?? refusing('stripe', 'unsupported', 'not part of the refund path');
	return {
		db,
		provider,
		processors: soleProcessor(provider),
		email: mailer().port,
		...over
	};
}

type GiftOptions = {
	/** what the gift is made of. the total follows from it. */
	readonly lines?: readonly { revenueAccountId: PostableAccountId; amountMinor: number }[];
	/** where the settlement stops: `pending` leaves the gift as the quote wrote it. */
	readonly settles?: boolean;
	/** the processor's fee on the charge. */
	readonly feeMinor?: number | null;
	/** what the processor says settled, where it is not what the lines add up to. */
	readonly settledMinor?: number;
};

/** a gift the settlement path has put in the books, on transaction `pi_1`. */
async function settledGift(options: GiftOptions = {}) {
	const donationId = crypto.randomUUID();
	const lines = (options.lines ?? [{ revenueAccountId: fund, amountMinor: 10_000 }]).map(
		(line) => ({ label: 'Donation', ...line })
	);
	const totalMinor = lines.reduce((total, line) => total + line.amountMinor, 0);
	const donor = parseContact({
		kind: 'individual',
		first_name: 'Ada',
		last_name: 'Okafor',
		primary_email: 'ada@example.org'
	});
	if (!donor.ok) throw new Error('the fixture donor did not parse');
	const recorded = await recordDonation(db, {
		donationId,
		donor: donor.value,
		donorAddress: null,
		formId: FORM_ID,
		origin: 'https://acme.org',
		currency: 'USD',
		processor: 'stripe',
		totalMinor,
		feeMinor: 0,
		lines,
		method: 'card',
		providerTxnId: 'pi_1',
		occurredAt: new Date('2026-08-01T09:00:00.000Z'),
		consentedToContact: false,
		note: undefined,
		benefit: null,
		tribute: null,
		programId: null
	});
	if (!recorded.ok) throw new Error(`the fixture gift was not recorded: ${recorded.detail}`);
	if (options.settles !== false) {
		const settled = await settleTransaction(
			deps({
				provider: charged({
					providerTxnId: 'pi_1',
					status: 'succeeded',
					method: 'card',
					amountMinor: options.settledMinor ?? totalMinor,
					currency: 'USD',
					feeMinor: options.feeMinor === undefined ? 320 : options.feeMinor,
					metadata: { donation_id: donationId },
					occurredAt: SETTLED_AT,
					arrival: null
				})
			}),
			{ providerTxnId: 'pi_1', eventId: 'evt_settle' }
		);
		if (!settled.ok || (settled.outcome !== 'posted' && options.settledMinor === undefined)) {
			throw new Error(`the fixture gift did not settle: ${settled.detail}`);
		}
	}
	return { donationId, paymentId: recorded.value.paymentId, contactId: recorded.value.contactId };
}

/** a refund the processor has read back, of the whole `pi_1` charge unless told otherwise. */
function refund(over: Partial<Extract<Reversal, { kind: 'refund' }>> = {}): Reversal {
	return {
		kind: 'refund',
		reversedTxnId: 'pi_1',
		providerReversalId: 're_1',
		amountMinor: 10_000,
		currency: 'USD',
		occurredAt: REFUNDED_AT,
		reversedMetadata: { donation_id: 'named-by-the-charge' },
		feeReturnedMinor: null,
		...over
	};
}

/** the processor reporting refund `re_1` failed after it had gone out. */
function refundFailed(): Reversal {
	return {
		kind: 'refund_failed',
		reversedTxnId: 'pi_1',
		providerReversalId: 're_1',
		occurredAt: new Date('2026-08-25T10:00:00.000Z'),
		reversedMetadata: { donation_id: 'named-by-the-charge' }
	};
}

/** the refund-direction rows, oldest first. */
async function refundRows() {
	return db
		.select()
		.from(payment)
		.where(eq(payment.direction, 'refund'))
		.orderBy(payment.createdAt);
}

/** one entry group's lines as `[account, amount]`, sorted, or null where there is no such group. */
async function linesOf(sourceType: 'payment' | 'refund' | 'fee' | 'adjustment', sourceId: string) {
	const [group] = await db
		.select()
		.from(entryGroup)
		.where(and(eq(entryGroup.sourceType, sourceType), eq(entryGroup.sourceId, sourceId)));
	if (!group) return null;
	const lines = await db.select().from(ledgerEntry).where(eq(ledgerEntry.entryGroupId, group.id));
	return lines.map((l) => [l.accountId, l.amountMinor] as const).sort();
}

describe('recordReversal() — a full refund of a settled gift', () => {
	it('writes the refund as its own row, pointing at the payment it reverses', async () => {
		const gift = await settledGift();

		const result = await recordReversal(deps(), refund(), 'evt_r1');

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(await refundRows()).toEqual([
			expect.objectContaining({
				donationId: gift.donationId,
				direction: 'refund',
				status: 'succeeded',
				provider: 'stripe',
				providerTxnId: 're_1',
				amountMinor: 10_000,
				currency: 'USD',
				method: 'card',
				occurredAt: REFUNDED_AT,
				parentPaymentId: gift.paymentId
			})
		]);
	});
});

/** the gift's employer match stamps a refund may close. */
async function matchOf(donationId: string) {
	return first<{ voided_at: number | null; voided_by: string | null; void_reason: string | null }>(
		stmt(
			'select voided_at, voided_by, void_reason from gift_match where donation_id = ?',
			donationId
		)
	);
}

describe('recordReversal() — the gift’s employer match', () => {
	it('is left open by a partial refund, its status and stamps untouched', async () => {
		const gift = await settledGift();
		const before = await first(
			stmt('select * from gift_match where donation_id = ?', gift.donationId)
		);

		await recordReversal(deps(), refund({ amountMinor: 2_500 }), 'evt_r1');

		expect(
			await first(stmt('select * from gift_match where donation_id = ?', gift.donationId))
		).toEqual(before);
	});

	it('is voided by a full refund, by system, with the reason Gift refunded', async () => {
		const gift = await settledGift();

		await recordReversal(deps(), refund(), 'evt_r1');

		expect(await matchOf(gift.donationId)).toEqual({
			voided_at: expect.any(Number),
			voided_by: 'system',
			void_reason: 'Gift refunded'
		});
	});

	it('is voided by the refund that takes what earlier refunds left', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), refund({ amountMinor: 2_500 }), 'evt_r1');

		await recordReversal(
			deps(),
			refund({ providerReversalId: 're_2', amountMinor: 7_500 }),
			'evt_r2'
		);

		expect(await matchOf(gift.donationId)).toMatchObject({
			voided_by: 'system',
			void_reason: 'Gift refunded'
		});
	});

	it('keeps the first void when the refund is delivered again', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), refund(), 'evt_r1');
		const voided = await matchOf(gift.donationId);

		await recordReversal(deps(), refund(), 'evt_r2');

		expect(await matchOf(gift.donationId)).toEqual(voided);
	});

	it('is left open by a dispute opened, and by its win', async () => {
		const gift = await settledGift();

		await recordReversal(deps(), opened(), 'evt_d1');
		expect(await matchOf(gift.donationId)).toMatchObject({ voided_at: null });

		await recordReversal(deps(), won(), 'evt_d2');
		expect(await matchOf(gift.donationId)).toMatchObject({ voided_at: null });
	});

	it('is voided by a dispute lost after it opened, by system, with the reason Dispute lost', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');

		await recordReversal(deps(), lost(), 'evt_d2');

		expect(await matchOf(gift.donationId)).toEqual({
			voided_at: expect.any(Number),
			voided_by: 'system',
			void_reason: 'Dispute lost'
		});
	});

	it('is voided by a dispute lost on a matched gift, keeping matched_at', async () => {
		const gift = await settledGift();
		await markMatched(db, { donationId: gift.donationId }, 'staff-1', REFUNDED_AT);
		await recordReversal(deps(), opened(), 'evt_d1');

		await recordReversal(deps(), lost(), 'evt_d2');

		expect(
			await first(
				stmt(
					'select matched_at, voided_by, void_reason from gift_match where donation_id = ?',
					gift.donationId
				)
			)
		).toEqual({
			matched_at: REFUNDED_AT.getTime(),
			voided_by: 'system',
			void_reason: 'Dispute lost'
		});
	});

	it('is voided by a dispute lost with no opening recorded', async () => {
		const gift = await settledGift();

		await recordReversal(deps(), lost(), 'evt_d1');

		expect(await matchOf(gift.donationId)).toMatchObject({
			voided_by: 'system',
			void_reason: 'Dispute lost'
		});
	});

	it('is voided as a refund by a full refund that closes an open dispute', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');

		await recordReversal(deps(), refund(), 'evt_r1');

		expect(await matchOf(gift.donationId)).toMatchObject({
			voided_by: 'system',
			void_reason: 'Gift refunded'
		});
	});

	it('reads a gift whose open dispute a full refund closed as refunded, never as $0 never refunded', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');

		await recordReversal(deps(), refund(), 'evt_r1');

		expect(await disputeRows()).toEqual([expect.objectContaining({ outcome: 'refunded' })]);
		expect(await readMatchGift(db, gift.donationId)).toMatchObject({
			remainingMinor: 0,
			refundedAt: REFUNDED_AT
		});
	});

	it('is reopened when the refund that voided it fails, and staff are told', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), refund(), 'evt_r1');
		const mail = mailer();

		await recordReversal(deps({ email: mail.port }), refundFailed(), 'evt_r2');

		expect(await matchOf(gift.donationId)).toEqual({
			voided_at: null,
			voided_by: null,
			void_reason: null
		});
		expect(mail.sent[0]?.text).toMatch(
			/employer match, which the refund had closed, is open again/
		);
	});

	it('is reopened when a dispute lost is later won, keeping matched, and staff are told', async () => {
		const gift = await settledGift();
		await markMatched(db, { donationId: gift.donationId }, 'staff-1', REFUNDED_AT);
		await recordReversal(deps(), opened(), 'evt_d1');
		await recordReversal(deps(), lost(), 'evt_d2');
		const mail = mailer();

		await recordReversal(deps({ email: mail.port }), won(), 'evt_d3');

		expect(
			await first(
				stmt(
					'select voided_at, voided_by, void_reason, matched_by from gift_match where donation_id = ?',
					gift.donationId
				)
			)
		).toEqual({ voided_at: null, voided_by: null, void_reason: null, matched_by: 'staff-1' });
		expect(mail.sent[0]?.text).toMatch(/employer match, which the loss had closed, is open again/);
	});

	// a dispute lost for part of the gift leaves the match open, as a partial refund does.
	it('is reopened when a refund fails while a lost dispute took only part of the gift', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), lost({ amountMinor: 4_000 }), 'evt_d1');
		expect(await matchOf(gift.donationId)).toMatchObject({ voided_at: null });
		await recordReversal(deps(), refund({ amountMinor: 6_000 }), 'evt_r1');
		expect(await matchOf(gift.donationId)).toMatchObject({ void_reason: 'Gift refunded' });
		const mail = mailer();

		await recordReversal(deps({ email: mail.port }), refundFailed(), 'evt_r2');

		expect(await matchOf(gift.donationId)).toEqual({
			voided_at: null,
			voided_by: null,
			void_reason: null
		});
		expect(mail.sent[0]?.text).toMatch(
			/employer match, which the refund had closed, is open again/
		);
	});

	it('is reopened when a refund fails while the rest went back through a refund that closed a dispute', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), refund({ amountMinor: 4_000 }), 'evt_r1');
		await recordReversal(deps(), opened({ amountMinor: 6_000 }), 'evt_d1');
		await recordReversal(
			deps(),
			refund({
				providerReversalId: 're_2',
				amountMinor: 6_000,
				occurredAt: new Date('2026-08-23T09:00:00.000Z')
			}),
			'evt_r2'
		);
		expect(await matchOf(gift.donationId)).toMatchObject({ void_reason: 'Gift refunded' });

		await recordReversal(deps(), refundFailed(), 'evt_r3');

		expect(await matchOf(gift.donationId)).toEqual({
			voided_at: null,
			voided_by: null,
			void_reason: null
		});
	});

	it('keeps a staff void when the refund after it fails', async () => {
		const gift = await settledGift();
		await run(
			stmt(
				`update gift_match set voided_at = 1, voided_by = 'staff-1', void_reason = 'Gift refunded'
				 where donation_id = ?`,
				gift.donationId
			)
		);
		await recordReversal(deps(), refund(), 'evt_r1');

		await recordReversal(deps(), refundFailed(), 'evt_r2');

		expect(await matchOf(gift.donationId)).toEqual({
			voided_at: 1,
			voided_by: 'staff-1',
			void_reason: 'Gift refunded'
		});
	});

	it('is left open by a partial refund that closes a dispute of the whole gift', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');

		await recordReversal(deps(), refund({ amountMinor: 4_000 }), 'evt_r1');

		expect(await disputeRows()).toEqual([expect.objectContaining({ outcome: 'refunded' })]);
		expect(await matchOf(gift.donationId)).toMatchObject({ voided_at: null });
	});

	it('keeps the first void when a lost dispute is delivered again', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), lost(), 'evt_d1');
		const voided = await matchOf(gift.donationId);

		await recordReversal(deps(), lost(), 'evt_d2');

		expect(await matchOf(gift.donationId)).toEqual(voided);
	});

	it('keeps a staff void when a full refund follows it', async () => {
		const gift = await settledGift();
		await run(
			stmt(
				`update gift_match set voided_at = 1, voided_by = 'staff-1', void_reason = 'Duplicate gift'
				 where donation_id = ?`,
				gift.donationId
			)
		);

		await recordReversal(deps(), refund(), 'evt_r1');

		expect(await matchOf(gift.donationId)).toEqual({
			voided_at: 1,
			voided_by: 'staff-1',
			void_reason: 'Duplicate gift'
		});
	});

	it('records the refund of a gift that has no match row', async () => {
		const gift = await settledGift();
		await run(stmt('delete from gift_match where donation_id = ?', gift.donationId));

		expect(await recordReversal(deps(), refund(), 'evt_r1')).toMatchObject({
			ok: true,
			outcome: 'posted'
		});
	});
});

describe('recordReversal() — the books after a full refund', () => {
	it('posts a refund group that exactly negates the gift’s own lines', async () => {
		const gift = await settledGift();

		await recordReversal(deps(), refund(), 'evt_r1');

		const [row] = await refundRows();
		const charge = (await linesOf('payment', gift.paymentId)) ?? [];
		expect(await linesOf('refund', row?.id ?? '')).toEqual(
			charge.map(([account, amount]) => [account, -amount] as const).sort()
		);
	});
});

/** the gift's status word and the donor's given, as /admin reads them: a donor off the list has given 0. */
async function asAdminReads(donationId: string) {
	const { donations } = await listDonations(db);
	const { contacts } = await listContacts(db, { sort: 'given', dir: 'desc' });
	return {
		status: donations.find((d) => d.id === donationId)?.status,
		given: contacts[0]?.given ?? 0
	};
}

describe('recordReversal() — what a refund does to the gift and the donor', () => {
	it('reads a gift refunded in full as refunded, and takes it off the donor’s given', async () => {
		const gift = await settledGift();
		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'completed', given: 10_000 });

		await recordReversal(deps(), refund(), 'evt_r1');

		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'refunded', given: 0 });
	});

	it('reads a gift refunded in part as partly refunded, and takes the part off', async () => {
		const gift = await settledGift();

		await recordReversal(deps(), refund({ amountMinor: 2_500 }), 'evt_r1');

		expect(await asAdminReads(gift.donationId)).toEqual({
			status: 'partially_refunded',
			given: 7_500
		});
	});

	it('takes a refund of the whole charge, where the processor names no figure, off the whole gift', async () => {
		const gift = await settledGift();

		await recordReversal(deps(), refund({ amountMinor: null }), 'evt_r1');

		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'refunded', given: 0 });
	});
});

describe('recordReversal() — a partial refund', () => {
	it('comes off every fund the gift credited in proportion, each side summing to the refund', async () => {
		const other = postableId('donationsNonDeductible');
		await settledGift({
			lines: [
				{ revenueAccountId: fund, amountMinor: 6_000 },
				{ revenueAccountId: other, amountMinor: 4_000 }
			]
		});

		await recordReversal(deps(), refund({ amountMinor: 2_500 }), 'evt_r1');

		const [row] = await refundRows();
		expect(await linesOf('refund', row?.id ?? '')).toEqual(
			[
				[postableId('undepositedFunds'), -2_500],
				[fund, 1_500],
				[other, 1_000]
			].sort()
		);
	});

	it('comes out of the account a card gift went into, and leaves the processor’s fee booked', async () => {
		const gift = await settledGift({ feeMinor: 320 });
		const fee = await linesOf('fee', gift.paymentId);

		await recordReversal(deps(), refund({ amountMinor: 4_000 }), 'evt_r1');

		const [row] = await refundRows();
		const refunded = await linesOf('refund', row?.id ?? '');
		expect(refunded).toContainEqual([postableId('undepositedFunds'), -4_000]);
		expect(await linesOf('fee', gift.paymentId)).toEqual(fee);
		expect(fee).toContainEqual([postableId('processorFees'), 320]);
	});
});

/** minor units: what every group in the books nets to on one account. */
async function netOn(accountId: PostableAccountId) {
	const [row] = await db
		.select({ net: sql<number>`coalesce(sum(${ledgerEntry.amountMinor}), 0)` })
		.from(ledgerEntry)
		.where(eq(ledgerEntry.accountId, accountId));
	return row?.net ?? 0;
}

describe('recordReversal() — a refund that gives back part of the gift’s fee', () => {
	it('books what came back inside the refund’s group, so fees and 1020 net to what the processor kept and moved', async () => {
		await settledGift({ feeMinor: 320 });

		await recordReversal(deps(), refund({ feeReturnedMinor: 260 }), 'evt_r1');

		const [row] = await refundRows();
		expect(await linesOf('refund', row?.id ?? '')).toEqual(
			[
				[postableId('undepositedFunds'), -10_000],
				[fund, 10_000],
				[postableId('undepositedFunds'), 260],
				[postableId('processorFees'), -260]
			].sort()
		);
		expect(await netOn(postableId('processorFees'))).toBe(60);
		// the charge put 9,680 in and the refund took 9,740 out of the processor's balance.
		expect(await netOn(postableId('undepositedFunds'))).toBe(9_680 - 9_740);
	});

	it('gives back no more of the fee over two refunds than the gift booked, logging the cap and telling no staff', async () => {
		await settledGift({ feeMinor: 320 });
		const mail = mailer();
		const logged = vi.spyOn(console, 'warn').mockImplementation(() => {});

		await recordReversal(deps(), refund({ amountMinor: 5_000, feeReturnedMinor: 200 }), 'evt_r1');
		await recordReversal(
			deps({ email: mail.port }),
			refund({ providerReversalId: 're_2', amountMinor: 5_000, feeReturnedMinor: 200 }),
			'evt_r2'
		);

		const [, second] = await refundRows();
		expect(await linesOf('refund', second?.id ?? '')).toContainEqual([
			postableId('processorFees'),
			-120
		]);
		expect(await netOn(postableId('processorFees'))).toBe(0);
		expect(logged).toHaveBeenCalledTimes(1);
		expect(mail.sent.filter((m) => m.to === 'ops@hope.example')).toEqual([]);
		logged.mockRestore();
	});

	it('books none of a fee given back on a gift whose fee was never booked, and logs it', async () => {
		const gift = await settledGift({ feeMinor: null });
		const logged = vi.spyOn(console, 'warn').mockImplementation(() => {});

		await recordReversal(deps(), refund({ feeReturnedMinor: 260 }), 'evt_r1');

		const [row] = await refundRows();
		const charge = (await linesOf('payment', gift.paymentId)) ?? [];
		expect(await linesOf('refund', row?.id ?? '')).toEqual(
			charge.map(([account, amount]) => [account, -amount] as const).sort()
		);
		expect(logged).toHaveBeenCalledTimes(1);
		logged.mockRestore();
	});

	it('takes the fee given back again when the refund does not stand', async () => {
		await settledGift({ feeMinor: 320 });
		await recordReversal(deps(), refund({ feeReturnedMinor: 260 }), 'evt_r1');

		await recordReversal(
			deps(),
			{
				kind: 'refund_failed',
				reversedTxnId: 'pi_1',
				providerReversalId: 're_1',
				occurredAt: new Date('2026-08-25T10:00:00.000Z'),
				reversedMetadata: { donation_id: 'named-by-the-charge' }
			},
			'evt_r2'
		);

		const [row] = await refundRows();
		expect(await linesOf('payment', row?.id ?? '')).toEqual(
			[
				[postableId('undepositedFunds'), 10_000],
				[fund, -10_000],
				[postableId('undepositedFunds'), -260],
				[postableId('processorFees'), 260]
			].sort()
		);
		expect(await netOn(postableId('processorFees'))).toBe(320);
	});

	it('books nothing of the fee where the processor reports none given back', async () => {
		const gift = await settledGift({ feeMinor: 320 });

		await recordReversal(deps(), refund({ feeReturnedMinor: 0 }), 'evt_r1');

		const [row] = await refundRows();
		const charge = (await linesOf('payment', gift.paymentId)) ?? [];
		expect(await linesOf('refund', row?.id ?? '')).toEqual(
			charge.map(([account, amount]) => [account, -amount] as const).sort()
		);
		expect(await netOn(postableId('processorFees'))).toBe(320);
	});

	it('refuses a fee given back that is not whole, writing nothing and telling an operator', async () => {
		const gift = await settledGift({ feeMinor: 320 });
		const mail = mailer();
		const lines = consoleLines();

		const result = await recordReversal(
			deps({ email: mail.port }),
			refund({ feeReturnedMinor: 12.5 }),
			'evt_r1'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(await refundRows()).toEqual([]);
		expect(mail.sent).toHaveLength(1);
		expect(lines).toContainEqual({
			method: 'error',
			line: `A Stripe refund or dispute couldn’t be recorded: gift ${gift.donationId}`
		});
	});
});

describe('recordReversal() — a refund delivered twice', () => {
	it('posts once, and answers the second as already posted', async () => {
		await settledGift();
		await recordReversal(deps(), refund(), 'evt_r1');

		const again = await recordReversal(deps(), refund(), 'evt_r2');

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect(await refundRows()).toHaveLength(1);
		const [groups] = await db
			.select({ n: sql<number>`count(*)` })
			.from(entryGroup)
			.where(eq(entryGroup.sourceType, 'refund'));
		expect(groups?.n).toBe(1);
	});
});

describe('recordReversal() — a refund of the whole charge, with no figure, delivered twice', () => {
	it('answers the second as already posted and tells nobody', async () => {
		await settledGift();
		await recordReversal(deps(), refund({ amountMinor: null }), 'evt_r1');
		const mail = mailer();

		const again = await recordReversal(
			deps({ email: mail.port }),
			refund({ amountMinor: null }),
			'evt_r2'
		);

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect(mail.sent).toEqual([]);
	});
});

describe('recordReversal() — a refund of a charge naming a gift with no row here', () => {
	/** every gift is recorded at authorization, so a pointer to none is not one that arrives later. */
	it('answers it with a 200, writes nothing, and tells an operator once, naming the gift', async () => {
		const mail = mailer();
		const named = crypto.randomUUID();

		const result = await recordReversal(
			deps({ email: mail.port }),
			refund({ reversedMetadata: { donation_id: named } }),
			'evt_r1'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unmatched' });
		expect(await refundRows()).toEqual([]);
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(mail.sent[0]?.text).toContain(named);
	});
});

describe('recordReversal() — a refund that arrives before its gift', () => {
	it('holds a refund of a gift not settled yet open, and posts it once the gift settles', async () => {
		const gift = await settledGift({ settles: false });

		const early = await recordReversal(deps(), refund(), 'evt_r1');

		expect(early).toMatchObject({ ok: false, reason: 'incomplete' });
		expect(await refundRows()).toEqual([]);

		await settleTransaction(
			deps({
				provider: charged({
					providerTxnId: 'pi_1',
					status: 'succeeded',
					method: 'card',
					amountMinor: 10_000,
					currency: 'USD',
					feeMinor: 320,
					metadata: { donation_id: gift.donationId },
					occurredAt: SETTLED_AT,
					arrival: null
				})
			}),
			{ providerTxnId: 'pi_1', eventId: 'evt_settle' }
		);
		const redelivered = await recordReversal(deps(), refund(), 'evt_r1');

		expect(redelivered).toMatchObject({ ok: true, outcome: 'posted' });
		expect(await refundRows()).toHaveLength(1);
	});
});

describe('recordReversal() — a refund of a charge that ended unsettled', () => {
	it.each(['failed', 'cancelled'] as const)(
		'answers a reversal of a %s charge with a 200, writes nothing, and tells an operator once',
		async (status) => {
			await settledGift({ settles: false });
			await run(stmt(`update payment set status = ? where provider_txn_id = 'pi_1'`, status));
			const mail = mailer();

			const result = await recordReversal(deps({ email: mail.port }), refund(), 'evt_r1');

			expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
			expect(await refundRows()).toEqual([]);
			expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
			expect(mail.sent[0]?.text).toContain(status);
		}
	);
});

describe('recordReversal() — a refund of a monthly charge that arrives before the charge', () => {
	it('holds it open where the commitment’s pointer names the gift it was set up under', async () => {
		const gift = await settledGift();

		const result = await recordReversal(
			deps(),
			refund({
				reversedTxnId: 'pi_collection_1',
				reversedMetadata: { donation_id: gift.donationId, interval: 'monthly' }
			}),
			'evt_r1'
		);

		expect(result).toMatchObject({ ok: false, reason: 'incomplete' });
		expect(await refundRows()).toEqual([]);
	});

	it('answers a charge naming a cadence and no gift with a 200, telling nobody', async () => {
		const mail = mailer();

		const result = await recordReversal(
			deps({ email: mail.port }),
			refund({ reversedTxnId: 'pi_collection_1', reversedMetadata: { interval: 'monthly' } }),
			'evt_r1'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unmatched' });
		expect(mail.sent).toEqual([]);
	});
});

describe('recordReversal() — a refund of a charge this deployment never took', () => {
	it('answers it with a 200 and writes nothing', async () => {
		const result = await recordReversal(deps(), refund({ reversedMetadata: {} }), 'evt_r1');

		expect(result).toMatchObject({ ok: true, outcome: 'unmatched' });
		expect(await refundRows()).toEqual([]);
		expect(await db.select().from(entryGroup)).toEqual([]);
	});
});

describe('recordReversal() — a refund of a settled gift the books do not hold', () => {
	/** a gift that settled for less than its lines add up to, which the books could not take. */
	const unposted = () => settledGift({ settledMinor: 9_000 });

	it('writes the refund row alone, posts nothing, and tells an operator', async () => {
		const gift = await unposted();
		const mail = mailer();

		const result = await recordReversal(
			deps({ email: mail.port }),
			refund({ amountMinor: 9_000 }),
			'evt_r1'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(await refundRows()).toEqual([
			expect.objectContaining({ status: 'succeeded', parentPaymentId: gift.paymentId })
		]);
		expect(await db.select().from(entryGroup)).toEqual([]);
		expect(mail.sent.map((m) => m.to)).toEqual(['ada@example.org', 'ops@hope.example']);
	});

	it('answers the refund delivered again as already posted, and tells nobody twice', async () => {
		await unposted();
		await recordReversal(deps(), refund({ amountMinor: 9_000 }), 'evt_r1');
		const mail = mailer();

		const again = await recordReversal(
			deps({ email: mail.port }),
			refund({ amountMinor: 9_000 }),
			'evt_r2'
		);

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect(mail.sent).toEqual([]);
	});
});

describe('recordReversal() — a refund the books cannot take', () => {
	it('refuses a refund in another currency than the gift, writing nothing and telling an operator', async () => {
		const gift = await settledGift();
		const mail = mailer();

		const result = await recordReversal(
			deps({ email: mail.port }),
			refund({ currency: 'EUR', amountMinor: 9_000 }),
			'evt_r1'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(await refundRows()).toEqual([]);
		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'completed', given: 10_000 });
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(mail.sent[0]?.text).toContain('EUR');
	});

	it.each([
		['no money at all', { amountMinor: 0 }],
		['an amount that is not whole', { amountMinor: 25.5 }],
		['a currency the ledger will not hold', { currency: 'usd' }],
		['no time it happened', { occurredAt: new Date('nonsense') }],
		['a blank refund id', { providerReversalId: '  ' }],
		['a blank id for the charge it reverses', { reversedTxnId: '' }]
	] as const)(
		'answers a refund with %s rather than throwing, and writes nothing',
		async (_, over) => {
			await settledGift();
			const mail = mailer();

			const result = await recordReversal(deps({ email: mail.port }), refund(over), 'evt_r1');

			expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
			expect(await refundRows()).toEqual([]);
			expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		}
	);
});

describe('recordReversal() — a refund that did not stand', () => {
	it('flips the refund row to cancelled and posts the refund’s exact mirror', async () => {
		await settledGift();
		await recordReversal(deps(), refund({ amountMinor: 2_500 }), 'evt_r1');

		const result = await recordReversal(deps(), refundFailed(), 'evt_r2');

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const [row] = await refundRows();
		expect(row?.status).toBe('cancelled');
		const withdrawn = (await linesOf('refund', row?.id ?? '')) ?? [];
		expect(await linesOf('payment', row?.id ?? '')).toEqual(
			withdrawn.map(([account, amount]) => [account, -amount] as const).sort()
		);
	});

	it('gives the gift back its status and the donor back their total', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), refund(), 'evt_r1');

		await recordReversal(deps(), refundFailed(), 'evt_r2');

		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'completed', given: 10_000 });
	});

	it('answers the failure delivered again as already posted, and puts nothing back twice', async () => {
		await settledGift();
		await recordReversal(deps(), refund(), 'evt_r1');
		await recordReversal(deps(), refundFailed(), 'evt_r2');

		const again = await recordReversal(deps(), refundFailed(), 'evt_r3');

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		const [groups] = await db
			.select({ n: sql<number>`count(*)` })
			.from(entryGroup)
			.where(eq(entryGroup.sourceType, 'payment'));
		// the gift's own charge, and one mirror.
		expect(groups?.n).toBe(2);
	});

	it('tells staff once, and writes to nobody else', async () => {
		await settledGift();
		await run(
			stmt(`insert into zapier_subscription (id, trigger, hook_url, created_at, updated_at)
			 values ('019fb6ff-0000-7000-8000-000000000003', 'gift_refunded',
			         'https://hooks.zapier.com/hooks/standard/1/refund/', 0, 0),
			        ('019fb6ff-0000-7000-8000-000000000004', 'new_gift',
			         'https://hooks.zapier.com/hooks/standard/1/gift/', 0, 0)`)
		);
		await run(stmt('delete from zapier_delivery'));
		await recordReversal(deps(), refund(), 'evt_r1');
		const zaps = async () =>
			(await db.select({ n: sql<number>`count(*)` }).from(zapierDelivery))[0]?.n;
		// the read is live: the refund itself owed its gift_refunded Zap one row.
		expect(await zaps()).toBe(1);
		const mail = mailer();

		await recordReversal(deps({ email: mail.port }), refundFailed(), 'evt_r2');
		await recordReversal(deps({ email: mail.port }), refundFailed(), 'evt_r3');

		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(mail.sent[0]?.text).toContain('re_1');
		expect(await zaps()).toBe(1);
	});

	/** a Zap hears of a refund as it commits, and nothing follows it when the refund fails. */
	it('tells staff that Zaps on Gift Refunded may already have heard of the refund, by its id there', async () => {
		await settledGift();
		await recordReversal(deps(), refund(), 'evt_r1');
		const [row] = await refundRows();
		const mail = mailer();

		await recordReversal(deps({ email: mail.port }), refundFailed(), 'evt_r2');

		expect(mail.sent[0]?.text).toMatch(/Gift Refunded/);
		expect(mail.sent[0]?.text).toContain(row?.id ?? 'no refund row');
	});

	it('answers a failure with no time it happened rather than throwing, and changes nothing', async () => {
		await settledGift();
		await recordReversal(deps(), refund(), 'evt_r1');
		const mail = mailer();

		const result = await recordReversal(
			deps({ email: mail.port }),
			{ ...refundFailed(), occurredAt: new Date('nonsense') },
			'evt_r2'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		const [row] = await refundRows();
		expect(row?.status).toBe('succeeded');
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
	});

	it('answers a failure of a refund never recorded here with a 200, and writes nothing', async () => {
		await settledGift();

		const result = await recordReversal(deps(), refundFailed(), 'evt_r2');

		expect(result).toMatchObject({ ok: true, outcome: 'ignored' });
		expect(await refundRows()).toEqual([]);
	});

	it('flips a refund the books never held, alone, once', async () => {
		await settledGift({ settledMinor: 9_000 });
		await recordReversal(deps(), refund({ amountMinor: 9_000 }), 'evt_r1');

		const first = await recordReversal(deps(), refundFailed(), 'evt_r2');
		const again = await recordReversal(deps(), refundFailed(), 'evt_r3');

		expect(first).toMatchObject({ ok: true, outcome: 'updated' });
		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		const [row] = await refundRows();
		expect(row?.status).toBe('cancelled');
		expect(await linesOf('payment', row?.id ?? '')).toBeNull();
	});
});

describe('recordReversal() — a refund of one monthly charge', () => {
	it('leaves the monthly gift collecting, and asks the processor to stop nothing', async () => {
		const gift = await settledGift();
		const planId = '019fb900-0000-7000-8000-000000000001';
		await run(
			stmt(
				`insert into recurring_plan (id, contact_id, form_id, amount_minor, currency, interval,
			                             status, provider, provider_subscription_id,
			                             provider_customer_id, started_at, next_charge_at,
			                             created_at, updated_at)
			 values (?, ?, ?, 10000, 'USD', 'monthly', 'active', 'stripe', 'sub_1', 'cus_1', ?, ?, 0, 0)`,
				planId,
				gift.contactId,
				FORM_ID,
				SETTLED_AT.getTime(),
				Date.UTC(2026, 8, 3)
			)
		);
		await run(stmt('update donation set recurring_id = ? where id = ?', planId, gift.donationId));
		const stops: string[] = [];
		const provider = {
			...refusing('stripe', 'unsupported', 'not part of the refund path'),
			cancelRecurringGift: async (id: string) => {
				stops.push(id);
				return { ok: false, reason: 'unsupported', detail: 'not part of the refund path' } as const;
			}
		};

		const result = await recordReversal(
			deps({ provider }),
			refund({ amountMinor: 10_000 }),
			'evt_r1'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const plan = await first<{ status: string; ended_at: number | null }>(
			stmt('select status, ended_at from recurring_plan where id = ?', planId)
		);
		expect(plan).toEqual({ status: 'active', ended_at: null });
		expect(stops).toEqual([]);
	});
});

describe('recordReversal() — what a refund owes QuickBooks and the Zaps', () => {
	it('queues one QuickBooks row for the refund of a queued gift, and one row for each gift_refunded Zap', async () => {
		await run(
			stmt(
				`insert into quickbooks_connection (id, realm_id, access_token, access_token_expires_at,
			                                    refresh_token, start_at, created_at, updated_at)
			 values ('quickbooks', '4620816365', 'access', 0, 'refresh', ?, 0, 0)`,
				Date.parse('2026-01-01T00:00:00.000Z')
			)
		);
		await run(
			stmt(`insert into zapier_subscription (id, trigger, hook_url, created_at, updated_at)
			 values ('019fb6ff-0000-7000-8000-000000000005', 'gift_refunded',
			         'https://hooks.zapier.com/hooks/standard/1/refund/', 0, 0),
			        ('019fb6ff-0000-7000-8000-000000000006', 'new_gift',
			         'https://hooks.zapier.com/hooks/standard/1/gift/', 0, 0)`)
		);
		const gift = await settledGift();
		const owed = async () => ({
			quickbooks: await all(stmt('select entry_group_id from quickbooks_sync')),
			zaps: await all(stmt('select payment_id from zapier_delivery'))
		});
		const before = await owed();
		// the read is live: the gift's own settlement owed both.
		expect(before.quickbooks).toHaveLength(1);
		expect(before.zaps).toEqual([{ payment_id: gift.paymentId }]);

		await recordReversal(deps(), refund(), 'evt_r1');

		const after = await owed();
		const refundGroup = await first(
			stmt(`select id as entry_group_id from entry_group where source_type = 'refund'`)
		);
		expect(after.quickbooks).toHaveLength(2);
		expect(after.quickbooks).toEqual(expect.arrayContaining([...before.quickbooks, refundGroup]));
		const [refunded] = await refundRows();
		expect(after.zaps).toEqual([...before.zaps, { payment_id: refunded?.id }]);
	});
});

describe('settleDelivery() — a delivery about a refund', () => {
	/** a verified refund delivery, and the processor's read of the refund it names. */
	function refundDelivery(read: PaymentResult<ReversalRead>): SettleDeps['provider'] {
		return {
			...refusing('stripe', 'unsupported', 'not part of the refund path'),
			verifyEvent: async () => ({
				ok: true,
				value: {
					id: 'evt_r1',
					kind: 'reversal',
					type: 'refund.created',
					providerNoticeId: 're_1',
					occurredAt: REFUNDED_AT
				}
			}),
			readReversal: async () => read
		};
	}
	const DELIVERY = { body: '{"id":"evt_r1"}', headers: { 'stripe-signature': 't=1,v1=abc' } };

	it('reads the refund it names and records it against the gift', async () => {
		const gift = await settledGift();

		const result = await settleDelivery(
			deps({ provider: refundDelivery({ ok: true, value: refund({ amountMinor: 2_500 }) }) }),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(await asAdminReads(gift.donationId)).toEqual({
			status: 'partially_refunded',
			given: 7_500
		});
	});

	it('answers a refund, or a dispute that is an inquiry, that has moved no money yet with a 200, and writes nothing', async () => {
		await settledGift();

		const result = await settleDelivery(
			deps({
				provider: refundDelivery({
					ok: true,
					value: { kind: 'nothing_moved', providerReversalId: 're_1' }
				})
			}),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'ignored' });
		expect(await refundRows()).toEqual([]);
	});

	it('tells an operator of a refund that moved nothing on a gift that settled here, still answering 200', async () => {
		await settledGift();
		const mail = mailer();

		const result = await settleDelivery(
			deps({
				email: mail.port,
				provider: refundDelivery({
					ok: true,
					value: { kind: 'nothing_moved', providerReversalId: 're_1', reversedTxnId: 'pi_1' }
				})
			}),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true });
		expect(await refundRows()).toEqual([]);
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(mail.sent[0]?.text).toContain('re_1');
	});

	it('tells nobody of a refund that moved nothing on a gift that has not settled', async () => {
		await settledGift({ settles: false });
		const mail = mailer();

		const result = await settleDelivery(
			deps({
				email: mail.port,
				provider: refundDelivery({
					ok: true,
					value: { kind: 'nothing_moved', providerReversalId: 're_1', reversedTxnId: 'pi_1' }
				})
			}),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'ignored' });
		expect(mail.sent).toEqual([]);
	});

	it('holds the delivery open where the refund could not be read for now', async () => {
		await settledGift();

		const result = await settleDelivery(
			deps({
				provider: refundDelivery({ ok: false, reason: 'rate_limited', detail: 'slow down' })
			}),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: false, reason: 'incomplete' });
		expect(await refundRows()).toEqual([]);
	});

	it('answers a refund that cannot be read at all with a 200, and tells an operator', async () => {
		await settledGift();
		const mail = mailer();

		const result = await settleDelivery(
			deps({
				email: mail.port,
				provider: refundDelivery({ ok: false, reason: 'not_found', detail: 'no such refund' })
			}),
			DELIVERY
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(mail.sent[0]?.text).toContain('re_1');
	});
});

describe('recordReversal() — an alert whose transport faults', () => {
	it('answers as it would have, with the refund recorded, rather than throwing', async () => {
		await settledGift({ settledMinor: 9_000 });
		const faulting: EmailProvider = {
			async send() {
				throw new Error('the socket went away');
			}
		};

		const result = await recordReversal(
			deps({ email: faulting }),
			refund({ amountMinor: 9_000 }),
			'evt_r1'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(await refundRows()).toHaveLength(1);
	});
});

describe('recordReversal() — refunds that add up to the whole gift', () => {
	it('take every fund back exactly to nothing', async () => {
		const [second, third] = [postableId('donationsNonDeductible'), postableId('bankCash')];
		await settledGift({
			lines: [
				{ revenueAccountId: fund, amountMinor: 3_334 },
				{ revenueAccountId: second, amountMinor: 3_333 },
				{ revenueAccountId: third, amountMinor: 3_333 }
			]
		});

		await recordReversal(deps(), refund({ amountMinor: 5_000 }), 'evt_r1');
		await recordReversal(
			deps(),
			refund({ providerReversalId: 're_2', amountMinor: 5_000 }),
			'evt_r2'
		);

		const results = await all<{ account_id: string; net: number }>(
			stmt(`select l.account_id, sum(l.amount_minor) as net from ledger_entry l
			 join entry_group g on g.id = l.entry_group_id
			 where g.source_type in ('payment', 'refund') group by l.account_id`)
		);
		expect(results.map((r) => r.net)).toEqual([0, 0, 0, 0]);
	});

	it('takes a refund of the whole charge with no figure as whatever is left of it', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), refund({ amountMinor: 2_500 }), 'evt_r1');

		await recordReversal(
			deps(),
			refund({ providerReversalId: 're_2', amountMinor: null }),
			'evt_r2'
		);

		expect((await refundRows()).map((r) => r.amountMinor)).toEqual([2_500, 7_500]);
		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'refunded', given: 0 });
	});
});

describe('recordReversal() — a refund of more than is left of the gift', () => {
	const staffMail = (sent: readonly EmailMessage[]) =>
		sent.filter((m) => m.to === 'ops@hope.example');

	it('takes only what is left, so the gift reads refunded and the donor gave nothing, and tells staff once of the cap', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), refund({ amountMinor: 6_000 }), 'evt_r1');
		const mail = mailer();

		const result = await recordReversal(
			deps({ email: mail.port }),
			refund({ providerReversalId: 're_2', amountMinor: 6_000 }),
			'evt_r2'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect((await refundRows()).map((r) => r.amountMinor)).toEqual([6_000, 4_000]);
		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'refunded', given: 0 });
		const alerts = staffMail(mail.sent);
		expect(alerts).toHaveLength(1);
		expect(alerts[0]?.text).toMatch(
			/Amount recorded: USD 40\.00\n+Amount Stripe reported: USD 60\.00\n/
		);
	});

	it('writes nothing where nothing is left, answers 200, and tells staff once', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), refund(), 'evt_r1');
		const mail = mailer();

		const result = await recordReversal(
			deps({ email: mail.port }),
			refund({ providerReversalId: 're_2', amountMinor: 1_000 }),
			'evt_r2'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(await refundRows()).toHaveLength(1);
		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'refunded', given: 0 });
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(mail.sent[0]?.text).toContain('re_2');
	});
});

const DISPUTED_AT = new Date('2026-08-22T08:00:00.000Z');
const RESPOND_BY = new Date('2026-09-05T23:59:59.000Z');

/** a dispute of the whole `pi_1` charge the processor has read back as opened, unless told otherwise. */
function opened(over: Partial<Extract<Reversal, { kind: 'dispute_opened' }>> = {}): Reversal {
	return {
		kind: 'dispute_opened',
		reversedTxnId: 'pi_1',
		providerReversalId: 'dp_1',
		amountMinor: 10_000,
		currency: 'USD',
		occurredAt: DISPUTED_AT,
		reversedMetadata: { donation_id: 'named-by-the-charge' },
		feeMinor: 1_500,
		respondBy: RESPOND_BY,
		reason: 'fraudulent',
		dashboardUrl: 'https://dashboard.stripe.com/disputes/dp_1',
		...over
	};
}

/** every dispute row, with the fields a case reads. */
async function disputeRows() {
	return db
		.select({
			paymentId: dispute.paymentId,
			outcome: dispute.outcome,
			respondBy: dispute.respondBy,
			reason: dispute.reason,
			closedAt: dispute.closedAt
		})
		.from(dispute);
}

describe('recordReversal() — a dispute opened on a settled gift', () => {
	it('logs the dispute by its headline and the gift’s id', async () => {
		const gift = await settledGift();
		const lines = consoleLines();

		await recordReversal(deps(), opened(), 'evt_d1');

		expect(lines).toContainEqual({
			method: 'error',
			line: expect.stringMatching(
				new RegExp(`^A donor’s bank disputed a \\w+ gift: gift ${gift.donationId}$`)
			)
		});
	});

	it('withdraws the disputed money as a row of its own with an open dispute on it', async () => {
		const gift = await settledGift();

		const result = await recordReversal(deps(), opened({ amountMinor: 4_000 }), 'evt_d1');

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const rows = await refundRows();
		expect(rows).toEqual([
			expect.objectContaining({
				donationId: gift.donationId,
				direction: 'refund',
				status: 'succeeded',
				providerTxnId: 'dp_1',
				amountMinor: 4_000,
				currency: 'USD',
				occurredAt: DISPUTED_AT,
				parentPaymentId: gift.paymentId
			})
		]);
		expect(await disputeRows()).toEqual([
			{
				paymentId: rows[0]?.id,
				outcome: null,
				respondBy: RESPOND_BY,
				reason: 'fraudulent',
				closedAt: null
			}
		]);
	});

	it('reverses the gift pro rata and books the dispute fee as a processor fee out of 1020', async () => {
		const other = postableId('donationsNonDeductible');
		await settledGift({
			lines: [
				{ revenueAccountId: fund, amountMinor: 6_000 },
				{ revenueAccountId: other, amountMinor: 4_000 }
			]
		});

		await recordReversal(deps(), opened({ amountMinor: 2_500, feeMinor: 1_500 }), 'evt_d1');

		const [row] = await refundRows();
		expect(await linesOf('refund', row?.id ?? '')).toEqual(
			[
				[postableId('undepositedFunds'), -2_500],
				[fund, 1_500],
				[other, 1_000],
				[postableId('processorFees'), 1_500],
				[postableId('undepositedFunds'), -1_500]
			].sort()
		);
	});

	it('takes the disputed money off the donor’s given', async () => {
		const gift = await settledGift();

		await recordReversal(deps(), opened({ amountMinor: 4_000 }), 'evt_d1');

		expect((await asAdminReads(gift.donationId)).given).toBe(6_000);
	});

	it('reads the gift as disputed while the dispute is open, never as refunded', async () => {
		const gift = await settledGift();

		await recordReversal(deps(), opened(), 'evt_d1');

		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'disputed', given: 0 });
	});

	it('reads a gift refunded in part and then disputed as disputed', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), refund({ amountMinor: 3_000 }), 'evt_r1');

		await recordReversal(deps(), opened({ amountMinor: 4_000 }), 'evt_d1');

		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'disputed', given: 3_000 });
	});
});

const PLAN_ID = '019fb900-0000-7000-8000-000000000001';

/** a settled gift collected under monthly plan `sub_1`, still collecting. */
async function monthlyGift() {
	const gift = await settledGift();
	await run(
		stmt(
			`insert into recurring_plan (id, contact_id, form_id, amount_minor, currency, interval,
		                             status, provider, provider_subscription_id,
		                             provider_customer_id, started_at, next_charge_at,
		                             created_at, updated_at)
		 values (?, ?, ?, 10000, 'USD', 'monthly', 'active', 'stripe', 'sub_1', 'cus_1', ?, ?, 0, 0)`,
			PLAN_ID,
			gift.contactId,
			FORM_ID,
			SETTLED_AT.getTime(),
			Date.UTC(2026, 8, 3)
		)
	);
	await run(stmt('update donation set recurring_id = ? where id = ?', PLAN_ID, gift.donationId));
	return gift;
}

/** the plan's status as the row holds it. */
async function planStatus() {
	return (
		await first<{ status: string }>(stmt('select status from recurring_plan where id = ?', PLAN_ID))
	)?.status;
}

/** a processor answering each cancel with the next of `answers`, recording what it was asked to stop. */
function cancelling(...answers: PaymentResult<RecurringGiftEnd>[]) {
	const stops: string[] = [];
	const provider: SettleDeps['provider'] = {
		...refusing('stripe', 'unsupported', 'not part of the dispute path'),
		cancelRecurringGift: async (id) => {
			stops.push(id);
			return (
				answers.shift() ?? { ok: false, reason: 'internal_error', detail: 'asked once too often' }
			);
		}
	};
	return { provider, stops };
}

const CANCELLED: PaymentResult<RecurringGiftEnd> = {
	ok: true,
	value: { providerGiftId: 'sub_1', endedAt: DISPUTED_AT }
};

describe('recordReversal() — a dispute opened on a monthly gift', () => {
	it('stops the monthly plan the gift was collected under', async () => {
		await monthlyGift();
		const processor = cancelling(CANCELLED);

		const result = await recordReversal(deps({ provider: processor.provider }), opened(), 'evt_d1');

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(processor.stops).toEqual(['sub_1']);
		expect(await planStatus()).toBe('cancelled');
	});

	it('holds the delivery open when the stop is refused for now, and stops the plan on the redelivery', async () => {
		await monthlyGift();
		const processor = cancelling(
			{ ok: false, reason: 'rate_limited', detail: 'slow down' },
			CANCELLED
		);

		const first = await recordReversal(deps({ provider: processor.provider }), opened(), 'evt_d1');

		expect(first).toMatchObject({ ok: false, reason: 'incomplete' });
		expect(await refundRows()).toHaveLength(1);
		expect(await planStatus()).toBe('active');

		const again = await recordReversal(deps({ provider: processor.provider }), opened(), 'evt_d1');

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect(processor.stops).toEqual(['sub_1', 'sub_1']);
		expect(await planStatus()).toBe('cancelled');
		expect(await refundRows()).toHaveLength(1);
	});

	it('tells staff on its own when the stop is refused for good, and still answers 200', async () => {
		await monthlyGift();
		const processor = cancelling({
			ok: false,
			reason: 'invalid_request',
			detail: 'No such subscription owner: acct_9'
		});
		const mail = mailer();

		const result = await recordReversal(
			deps({ provider: processor.provider, email: mail.port }),
			opened(),
			'evt_d1'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(await planStatus()).toBe('active');
		const stopAlerts = mail.sent.filter((m) => /couldn’t be stopped/i.test(m.subject));
		expect(stopAlerts).toHaveLength(1);
		expect(stopAlerts[0]?.text).toContain(
			'Why it wasn’t stopped: No such subscription owner: acct_9'
		);
		// the one way to the gift's page an alert has: it is on no list, and its donor is not named.
		expect(stopAlerts[0]?.text).toContain(`Gift’s page: /admin/recurring/${PLAN_ID}`);
	});
});

describe('recordReversal() — what staff are told when a dispute opens', () => {
	it('tells them once: the amount, when to respond by, where to respond, and how the stop ended', async () => {
		await monthlyGift();
		const processor = cancelling(CANCELLED);
		const mail = mailer();

		await recordReversal(
			deps({ provider: processor.provider, email: mail.port }),
			opened({ amountMinor: 4_000 }),
			'evt_d1'
		);

		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		const text = mail.sent[0]?.text ?? '';
		expect(text).toContain('USD 40.00');
		expect(text).not.toContain('(minor units)');
		expect(text).toContain('Respond by: September 5, 2026');
		expect(text).toContain('https://dashboard.stripe.com/disputes/dp_1');
		expect(text).toContain('Stopped. No more payments will be taken.');
	});

	it('answers the dispute delivered again as already posted, and tells nobody twice', async () => {
		await monthlyGift();
		const processor = cancelling(CANCELLED);
		const mail = mailer();
		const delivered = deps({ provider: processor.provider, email: mail.port });
		await recordReversal(delivered, opened(), 'evt_d1');

		const again = await recordReversal(delivered, opened(), 'evt_d2');

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect(mail.sent).toHaveLength(1);
		expect(await refundRows()).toHaveLength(1);
		expect(await disputeRows()).toHaveLength(1);
		const [row] = await refundRows();
		expect(await linesOf('refund', row?.id ?? '')).not.toBeNull();
	});
});

/** the processor reporting dispute `dp_1` won. */
function won(over: Partial<Extract<Reversal, { kind: 'dispute_won' }>> = {}): Reversal {
	return {
		kind: 'dispute_won',
		reversedTxnId: 'pi_1',
		providerReversalId: 'dp_1',
		occurredAt: new Date('2026-09-20T10:00:00.000Z'),
		reversedMetadata: { donation_id: 'named-by-the-charge' },
		feeReturnedMinor: null,
		...over
	};
}

describe('recordReversal() — a dispute won', () => {
	it('closes the dispute won, flips the withdrawal to cancelled, and mirrors back its lines but the fee', async () => {
		const other = postableId('donationsNonDeductible');
		await settledGift({
			lines: [
				{ revenueAccountId: fund, amountMinor: 6_000 },
				{ revenueAccountId: other, amountMinor: 4_000 }
			]
		});
		await recordReversal(deps(), opened({ amountMinor: 2_500, feeMinor: 1_500 }), 'evt_d1');

		const result = await recordReversal(deps(), won(), 'evt_d2');

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const [row] = await refundRows();
		expect(row?.status).toBe('cancelled');
		expect(await disputeRows()).toEqual([
			expect.objectContaining({ outcome: 'won', closedAt: new Date('2026-09-20T10:00:00.000Z') })
		]);
		expect(await linesOf('payment', row?.id ?? '')).toEqual(
			[
				[postableId('undepositedFunds'), 2_500],
				[fund, -1_500],
				[other, -1_000]
			].sort()
		);
	});

	it('puts the dispute fee back as well where the processor returned it', async () => {
		await settledGift();
		await recordReversal(deps(), opened({ amountMinor: 10_000, feeMinor: 1_500 }), 'evt_d1');

		await recordReversal(deps(), won({ feeReturnedMinor: 1_500 }), 'evt_d2');

		const [row] = await refundRows();
		expect(await linesOf('payment', row?.id ?? '')).toEqual(
			[
				[postableId('undepositedFunds'), 10_000],
				[fund, -10_000],
				[postableId('processorFees'), -1_500],
				[postableId('undepositedFunds'), 1_500]
			].sort()
		);
	});

	it('gives the donor back their given', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), opened({ amountMinor: 4_000 }), 'evt_d1');
		expect((await asAdminReads(gift.donationId)).given).toBe(6_000);

		await recordReversal(deps(), won(), 'evt_d2');

		expect((await asAdminReads(gift.donationId)).given).toBe(10_000);
	});

	it('reads the gift as it read before the dispute', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');

		await recordReversal(deps(), won(), 'evt_d2');

		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'completed', given: 10_000 });
	});

	it('answers the win delivered again as already posted, and puts nothing back twice', async () => {
		await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');
		await recordReversal(deps(), won(), 'evt_d2');

		const again = await recordReversal(deps(), won(), 'evt_d3');

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		const [groups] = await db
			.select({ n: sql<number>`count(*)` })
			.from(entryGroup)
			.where(eq(entryGroup.sourceType, 'payment'));
		// the gift's own charge, and one mirror.
		expect(groups?.n).toBe(2);
	});

	it('answers a win whose opening was never recorded with a 200, writes nothing, and tells staff the fee', async () => {
		await settledGift();
		const groups = await groupCount();
		const mail = mailer();

		const result = await recordReversal(
			deps({ email: mail.port }),
			won({ feeReturnedMinor: 1_500 }),
			'evt_d2'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(await refundRows()).toEqual([]);
		expect(await disputeRows()).toEqual([]);
		expect(await groupCount()).toBe(groups);
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(mail.sent[0]?.text).toMatch(/dp_1/);
		expect(mail.sent[0]?.text).toContain('USD 15.00');
	});

	it('tells staff of a win whose opening was never recorded once per delivery, each answered 200', async () => {
		await settledGift();
		const mail = mailer();

		const first = await recordReversal(deps({ email: mail.port }), won(), 'evt_d2');
		const later = await recordReversal(deps({ email: mail.port }), won(), 'evt_d3');

		expect([first.ok, later.ok]).toEqual([true, true]);
		expect(mail.sent).toHaveLength(2);
		expect(mail.sent[1]?.text).toContain('Dispute fee given back: None');
		expect(await refundRows()).toEqual([]);
	});
});

describe('recordReversal() — a dispute won after it opened, settling up the fee kept', () => {
	it('books a kept fee the opening did not, out of 1020, keyed on the withdrawal', async () => {
		await settledGift();
		await recordReversal(deps(), opened({ feeMinor: null }), 'evt_d1');

		const result = await recordReversal(deps(), won({ feeKeptMinor: 1_500 }), 'evt_d2');

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const [row] = await refundRows();
		expect(await linesOf('adjustment', row?.id ?? '')).toEqual(
			[
				[postableId('processorFees'), 1_500],
				[postableId('undepositedFunds'), -1_500]
			].sort()
		);
	});

	it('gives back into 1020 what the books hold of the fee beyond what the processor kept', async () => {
		await settledGift();
		await recordReversal(deps(), opened({ feeMinor: 1_500 }), 'evt_d1');

		await recordReversal(deps(), won({ feeKeptMinor: 0 }), 'evt_d2');

		const [row] = await refundRows();
		expect(await linesOf('adjustment', row?.id ?? '')).toEqual(
			[
				[postableId('processorFees'), -1_500],
				[postableId('undepositedFunds'), 1_500]
			].sort()
		);
	});

	it('posts no settle-up where the fee kept is what the books hold after the fee given back', async () => {
		await settledGift();
		await recordReversal(deps(), opened({ feeMinor: 1_500 }), 'evt_d1');

		await recordReversal(deps(), won({ feeReturnedMinor: 1_000, feeKeptMinor: 500 }), 'evt_d2');

		const [row] = await refundRows();
		expect(await linesOf('adjustment', row?.id ?? '')).toBeNull();
		expect(await linesOf('payment', row?.id ?? '')).not.toBeNull();
	});

	it('settles up once when the win is delivered again', async () => {
		await settledGift();
		await recordReversal(deps(), opened({ feeMinor: null }), 'evt_d1');
		await recordReversal(deps(), won({ feeKeptMinor: 1_500 }), 'evt_d2');

		const again = await recordReversal(deps(), won({ feeKeptMinor: 1_500 }), 'evt_d3');

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		const [adjustments] = await db
			.select({ n: sql<number>`count(*)` })
			.from(entryGroup)
			.where(eq(entryGroup.sourceType, 'adjustment'));
		expect(adjustments?.n).toBe(1);
	});
});

describe('recordReversal() — a dispute won with no opening recorded, whose kept fee is known', () => {
	it('books the fee kept out of 1020 against the disputed payment, and names it to staff once', async () => {
		const gift = await settledGift();
		const mail = mailer();

		const result = await recordReversal(
			deps({ email: mail.port }),
			won({ feeKeptMinor: 1_500 }),
			'evt_d2'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(await linesOf('adjustment', gift.paymentId)).toEqual(
			[
				[postableId('processorFees'), 1_500],
				[postableId('undepositedFunds'), -1_500]
			].sort()
		);
		expect(await refundRows()).toEqual([]);
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(mail.sent[0]?.text).toContain('USD 15.00');
		expect(mail.sent[0]?.text).not.toMatch(/dashboard/i);
	});

	it('answers the win delivered again as already posted, booking and telling nothing more', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), won({ feeKeptMinor: 1_500 }), 'evt_d2');
		const mail = mailer();

		const again = await recordReversal(
			deps({ email: mail.port }),
			won({ feeKeptMinor: 1_500 }),
			'evt_d3'
		);

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect((await linesOf('adjustment', gift.paymentId))?.length).toBe(2);
		expect(mail.sent).toEqual([]);
	});

	it('books nothing where the processor kept no fee, and tells staff nothing needs booking', async () => {
		await settledGift();
		const groups = await groupCount();
		const mail = mailer();

		const result = await recordReversal(
			deps({ email: mail.port }),
			won({ feeReturnedMinor: 1_500, feeKeptMinor: 0 }),
			'evt_d2'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(await groupCount()).toBe(groups);
		expect(mail.sent[0]?.text).toContain('What to do: Nothing.');
	});

	it('books nothing on a gift the books never held, naming the fee to staff to post by hand', async () => {
		await settledGift({ settledMinor: 9_000 });
		const groups = await groupCount();
		const mail = mailer();

		const result = await recordReversal(
			deps({ email: mail.port }),
			won({ feeKeptMinor: 1_500 }),
			'evt_d2'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(await groupCount()).toBe(groups);
		expect(mail.sent[0]?.text).toContain('USD 15.00');
		expect(mail.sent[0]?.text).toMatch(/on\s+the\s+Books\s+page/);
	});

	it('refuses a kept fee that is not a whole number of minor units, writing nothing', async () => {
		await settledGift();
		const groups = await groupCount();

		const result = await recordReversal(deps(), won({ feeKeptMinor: 12.5 }), 'evt_d2');

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(await groupCount()).toBe(groups);
	});
});

/** the processor reporting dispute `dp_1` lost, of the whole `pi_1` charge unless told otherwise. */
function lost(over: Partial<Extract<Reversal, { kind: 'dispute_lost' }>> = {}): Reversal {
	return {
		kind: 'dispute_lost',
		reversedTxnId: 'pi_1',
		providerReversalId: 'dp_1',
		amountMinor: 10_000,
		currency: 'USD',
		occurredAt: new Date('2026-09-18T10:00:00.000Z'),
		reversedMetadata: { donation_id: 'named-by-the-charge' },
		feeMinor: 1_500,
		reason: 'fraudulent',
		dashboardUrl: 'https://dashboard.stripe.com/disputes/dp_1',
		...over
	};
}

/** how many entry groups the books hold. */
async function groupCount() {
	const [row] = await db.select({ n: sql<number>`count(*)` }).from(entryGroup);
	return row?.n;
}

/** every ledger line, so a later write can be checked to have left these rows as they were. */
async function ledgerRows() {
	return db
		.select({
			id: ledgerEntry.id,
			entryGroupId: ledgerEntry.entryGroupId,
			accountId: ledgerEntry.accountId,
			amountMinor: ledgerEntry.amountMinor
		})
		.from(ledgerEntry)
		.orderBy(ledgerEntry.id);
}

describe('recordReversal() — a dispute lost after it opened', () => {
	it('closes the dispute lost and moves no money, leaving the gift reversed', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');
		const groups = await groupCount();

		const result = await recordReversal(deps(), lost(), 'evt_d2');

		expect(result).toMatchObject({ ok: true, outcome: 'updated' });
		expect(await disputeRows()).toEqual([
			expect.objectContaining({ outcome: 'lost', closedAt: new Date('2026-09-18T10:00:00.000Z') })
		]);
		expect((await refundRows()).map((r) => r.status)).toEqual(['succeeded']);
		expect(await groupCount()).toBe(groups);
		expect((await asAdminReads(gift.donationId)).given).toBe(0);
	});

	it('reads the gift as refunded', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');

		await recordReversal(deps(), lost(), 'evt_d2');

		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'refunded', given: 0 });
	});

	it('answers the loss delivered again as already posted', async () => {
		await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');
		await recordReversal(deps(), lost(), 'evt_d2');

		const again = await recordReversal(deps(), lost(), 'evt_d3');

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
	});
});

describe('recordReversal() — a refund of a gift whose open dispute holds the money', () => {
	it('closes the dispute refunded at the refund’s amount rather than withdrawing the gift again', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');

		const result = await recordReversal(deps(), refund(), 'evt_r1');

		expect(result).toMatchObject({ ok: true });
		expect((await refundRows()).map((r) => [r.providerTxnId, r.amountMinor])).toEqual([
			['dp_1', 10_000]
		]);
		expect(await disputeRows()).toEqual([
			expect.objectContaining({ outcome: 'refunded', closedAt: REFUNDED_AT })
		]);
		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'refunded', given: 0 });
	});

	it('settles up a refund of part of what the dispute holds, putting the rest back', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');

		await recordReversal(deps(), refund({ amountMinor: 4_000 }), 'evt_r1');

		expect((await refundRows()).map((r) => [r.providerTxnId, r.amountMinor])).toEqual([
			['dp_1', 4_000]
		]);
		expect(await asAdminReads(gift.donationId)).toEqual({
			status: 'partially_refunded',
			given: 6_000
		});
	});

	it('tells staff once of a refund larger than the dispute it closes, naming the difference, and posts as ever', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), opened({ amountMinor: 4_000 }), 'evt_d1');
		const groups = await groupCount();
		const mail = mailer();

		const result = await recordReversal(
			deps({ email: mail.port }),
			refund({ amountMinor: 10_000 }),
			'evt_r1'
		);
		const again = await recordReversal(
			deps({ email: mail.port }),
			refund({ amountMinor: 10_000 }),
			'evt_r2'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'updated' });
		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect((await refundRows()).map((r) => [r.providerTxnId, r.amountMinor])).toEqual([
			['dp_1', 4_000]
		]);
		expect(await groupCount()).toBe(groups);
		expect((await asAdminReads(gift.donationId)).given).toBe(6_000);
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(mail.sent[0]?.text).toContain('USD 60.00');
		expect(mail.sent[0]?.text).not.toContain('(minor units)');
	});

	it('tells staff nothing of a refund no larger than the dispute it closes', async () => {
		await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');
		const mail = mailer();

		await recordReversal(deps({ email: mail.port }), refund({ amountMinor: 4_000 }), 'evt_r1');

		expect(mail.sent).toEqual([]);
	});

	it('answers the refund delivered again as already posted, taking nothing more', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');
		await recordReversal(deps(), refund({ amountMinor: 4_000 }), 'evt_r1');

		const again = await recordReversal(deps(), refund({ amountMinor: 4_000 }), 'evt_r2');

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect(await refundRows()).toHaveLength(1);
		expect((await asAdminReads(gift.donationId)).given).toBe(6_000);
	});

	it('withdraws a later refund of the gift as a refund of its own', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');
		await recordReversal(deps(), refund({ amountMinor: 4_000 }), 'evt_r1');

		await recordReversal(
			deps(),
			refund({
				providerReversalId: 're_2',
				amountMinor: 1_000,
				occurredAt: new Date('2026-08-25T09:00:00.000Z')
			}),
			'evt_r2'
		);

		expect((await refundRows()).map((r) => [r.providerTxnId, r.amountMinor])).toEqual([
			['dp_1', 4_000],
			['re_2', 1_000]
		]);
		expect((await asAdminReads(gift.donationId)).given).toBe(5_000);
	});
});

/** a Zap listening on each trigger. */
async function zapsListening() {
	await run(
		stmt(`insert into zapier_subscription (id, trigger, hook_url, created_at, updated_at)
		 values ('019fb6ff-0000-7000-8000-000000000011', 'gift_refunded',
		         'https://hooks.zapier.com/hooks/standard/1/refund/', 0, 0),
		        ('019fb6ff-0000-7000-8000-000000000012', 'new_gift',
		         'https://hooks.zapier.com/hooks/standard/1/gift/', 0, 0),
		        ('019fb6ff-0000-7000-8000-000000000013', 'new_donor',
		         'https://hooks.zapier.com/hooks/standard/1/donor/', 0, 0)`)
	);
}

/** the `gift_refunded` rows owed, by the payment each renders. */
async function owedGiftRefunded() {
	const results = await all<{ event_id: string; payment_id: string }>(
		stmt(`select d.event_id, d.payment_id from zapier_delivery d
		 join zapier_subscription s on s.id = d.subscription_id
		 where s.trigger = 'gift_refunded' order by d.created_at`)
	);
	return results;
}

/** the statuses of the `gift_refunded` rows. */
async function giftRefundedStatuses() {
	const results = await all<{ status: string }>(
		stmt(`select d.status from zapier_delivery d
		 join zapier_subscription s on s.id = d.subscription_id where s.trigger = 'gift_refunded'`)
	);
	return results;
}

describe('recordReversal() — what a dispute owes a gift_refunded Zap', () => {
	it('owes nothing when it opens, and one row keyed on its withdrawal when it is lost', async () => {
		await zapsListening();
		await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');
		const atOpening = await owedGiftRefunded();

		await recordReversal(deps(), lost(), 'evt_d2');

		expect(atOpening).toEqual([]);
		const [withdrawn] = await refundRows();
		expect(await owedGiftRefunded()).toEqual([
			{ event_id: withdrawn?.id, payment_id: withdrawn?.id }
		]);
	});

	it('owes one row keyed on its withdrawal when it is lost with no opening recorded', async () => {
		await zapsListening();
		await settledGift();

		await recordReversal(deps(), lost(), 'evt_d1');

		const [withdrawn] = await refundRows();
		expect(await owedGiftRefunded()).toEqual([
			{ event_id: withdrawn?.id, payment_id: withdrawn?.id }
		]);
	});

	it('owes nothing when it is won', async () => {
		await zapsListening();
		await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');

		const result = await recordReversal(deps(), won(), 'evt_d2');

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(await owedGiftRefunded()).toEqual([]);
	});

	it('owes nothing more when the loss is delivered again', async () => {
		await zapsListening();
		await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');
		await recordReversal(deps(), lost(), 'evt_d2');
		await run(stmt(`update zapier_delivery set status = 'sent'`));

		await recordReversal(deps(), lost(), 'evt_d3');

		expect(await giftRefundedStatuses()).toEqual([{ status: 'sent' }]);
	});

	it('owes nothing when it is lost on a gift the books never held', async () => {
		await zapsListening();
		await settledGift({ settledMinor: 9_000 });
		await recordReversal(deps(), opened({ amountMinor: 9_000 }), 'evt_d1');

		await recordReversal(deps(), lost({ amountMinor: 9_000 }), 'evt_d2');

		expect(await disputeRows()).toEqual([expect.objectContaining({ outcome: 'lost' })]);
		expect(await owedGiftRefunded()).toEqual([]);
	});
});

describe('recordReversal() — what a refund owes a gift_refunded Zap', () => {
	it('owes nothing more when the refund is delivered again', async () => {
		await zapsListening();
		await settledGift();
		await recordReversal(deps(), refund({ amountMinor: 2_500 }), 'evt_r1');
		await run(stmt(`update zapier_delivery set status = 'sent'`));

		await recordReversal(deps(), refund({ amountMinor: 2_500 }), 'evt_r2');

		const [refunded] = await refundRows();
		expect(await owedGiftRefunded()).toEqual([
			{ event_id: refunded?.id, payment_id: refunded?.id }
		]);
		expect(await giftRefundedStatuses()).toEqual([{ status: 'sent' }]);
	});
});

describe('recordReversal() — a dispute lost after it opened, settling up at the close', () => {
	it('books a fee charged at the close that the opening did not book, out of 1020', async () => {
		await settledGift();
		await recordReversal(deps(), opened({ feeMinor: null }), 'evt_d1');

		const result = await recordReversal(deps(), lost({ feeMinor: 2_000 }), 'evt_d2');

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(await disputeRows()).toEqual([expect.objectContaining({ outcome: 'lost' })]);
		const [row] = await refundRows();
		expect(await linesOf('adjustment', row?.id ?? '')).toEqual(
			[
				[postableId('processorFees'), 2_000],
				[postableId('undepositedFunds'), -2_000]
			].sort()
		);
	});

	it('puts back pro rata to the gift’s funds what the close took less than the opening withdrew', async () => {
		const other = postableId('donationsNonDeductible');
		await settledGift({
			lines: [
				{ revenueAccountId: fund, amountMinor: 6_000 },
				{ revenueAccountId: other, amountMinor: 4_000 }
			]
		});
		await recordReversal(deps(), opened({ amountMinor: 10_000 }), 'evt_d1');

		const result = await recordReversal(deps(), lost({ amountMinor: 6_000 }), 'evt_d2');

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const [row] = await refundRows();
		expect(await linesOf('adjustment', row?.id ?? '')).toEqual(
			[
				[postableId('undepositedFunds'), 4_000],
				[fund, -2_400],
				[other, -1_600]
			].sort()
		);
	});

	it('lowers the withdrawal to what the close took, so the gift reads partly refunded and the donor gave the rest', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), opened({ amountMinor: 10_000 }), 'evt_d1');
		const [opening] = await refundRows();

		await recordReversal(deps(), lost({ amountMinor: 6_000 }), 'evt_d2');

		expect((await refundRows()).map((r) => r.amountMinor)).toEqual([6_000]);
		expect(await linesOf('refund', opening?.id ?? '')).toContainEqual([
			postableId('undepositedFunds'),
			-10_000
		]);
		expect(await asAdminReads(gift.donationId)).toEqual({
			status: 'partially_refunded',
			given: 4_000
		});
	});

	it('leaves a later dispute of the whole charge only what the close left, taking every fund to nothing', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), opened({ amountMinor: 10_000, feeMinor: null }), 'evt_d1');
		await recordReversal(deps(), lost({ amountMinor: 6_000, feeMinor: null }), 'evt_d2');

		await recordReversal(
			deps(),
			opened({ providerReversalId: 'dp_2', amountMinor: 10_000, feeMinor: null }),
			'evt_d3'
		);

		expect((await refundRows()).map((r) => r.amountMinor)).toEqual([6_000, 4_000]);
		expect(await netByAccount()).toEqual({ [fund]: 0, [postableId('undepositedFunds')]: 0 });
		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'disputed', given: 0 });
	});

	it('changes nothing when a close that lowered the withdrawal is delivered again', async () => {
		await settledGift();
		await recordReversal(deps(), opened({ amountMinor: 10_000 }), 'evt_d1');
		await recordReversal(deps(), lost({ amountMinor: 6_000 }), 'evt_d2');
		const groups = await groupCount();

		const again = await recordReversal(deps(), lost({ amountMinor: 5_000 }), 'evt_d3');

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect((await refundRows()).map((r) => r.amountMinor)).toEqual([6_000]);
		expect(await groupCount()).toBe(groups);
	});

	it('leaves the withdrawal’s amount alone when a win closes the dispute between the loss’s reads and its batch', async () => {
		await settledGift();
		await recordReversal(deps(), opened({ amountMinor: 10_000 }), 'evt_d1');
		let raced = false;
		const racing = new Proxy(db, {
			get(target, property, receiver) {
				if (property !== 'batch' || raced) return Reflect.get(target, property, receiver);
				return async (writes: Parameters<Db['batch']>[0]) => {
					raced = true;
					await recordReversal(deps(), won(), 'evt_d2');
					return target.batch(writes);
				};
			}
		});

		await recordReversal(deps({ db: racing }), lost({ amountMinor: 6_000 }), 'evt_d3');

		expect(await refundRows()).toEqual([
			expect.objectContaining({ amountMinor: 10_000, status: 'cancelled' })
		]);
		expect(await disputeRows()).toEqual([expect.objectContaining({ outcome: 'won' })]);
	});

	it('never raises a withdrawal capped at what a refund left when the close names more', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), refund({ amountMinor: 3_000 }), 'evt_r1');
		await recordReversal(deps(), opened({ amountMinor: 10_000 }), 'evt_d1');

		await recordReversal(deps(), lost({ amountMinor: 10_000 }), 'evt_d2');

		expect((await refundRows()).map((r) => r.amountMinor)).toEqual([3_000, 7_000]);
		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'refunded', given: 0 });
	});

	it('settles the fee and the difference in one group when the close carries both', async () => {
		await settledGift();
		await recordReversal(deps(), opened({ feeMinor: null }), 'evt_d1');

		await recordReversal(deps(), lost({ amountMinor: 6_000, feeMinor: 2_000 }), 'evt_d2');

		const [row] = await refundRows();
		expect(await linesOf('adjustment', row?.id ?? '')).toEqual(
			[
				[postableId('undepositedFunds'), 4_000],
				[fund, -4_000],
				[postableId('processorFees'), 2_000],
				[postableId('undepositedFunds'), -2_000]
			].sort()
		);
	});

	it('posts once when the close is delivered again', async () => {
		await settledGift();
		await recordReversal(deps(), opened({ feeMinor: null }), 'evt_d1');
		await recordReversal(deps(), lost({ feeMinor: 2_000 }), 'evt_d2');
		const groups = await groupCount();

		const again = await recordReversal(deps(), lost({ feeMinor: 2_000 }), 'evt_d3');

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect(await groupCount()).toBe(groups);
	});

	it('posts once when two deliveries of the close race, the second refused by its key', async () => {
		await settledGift();
		await recordReversal(deps(), opened({ feeMinor: null }), 'evt_d1');
		let raced = false;
		// the other delivery commits between this delivery's reads and its batch.
		const racing = new Proxy(db, {
			get(target, property, receiver) {
				if (property !== 'batch' || raced) return Reflect.get(target, property, receiver);
				return async (writes: Parameters<Db['batch']>[0]) => {
					raced = true;
					await recordReversal(deps(), lost({ feeMinor: 2_000 }), 'evt_d2');
					return target.batch(writes);
				};
			}
		});

		const second = await recordReversal(deps({ db: racing }), lost({ feeMinor: 2_000 }), 'evt_d3');

		expect(second).toMatchObject({ ok: true, outcome: 'already_posted' });
		const settleUps = await db
			.select({ sourceId: entryGroup.sourceId })
			.from(entryGroup)
			.where(eq(entryGroup.sourceType, 'adjustment'));
		const [row] = await refundRows();
		expect(settleUps).toEqual([{ sourceId: row?.id }]);
		expect(await linesOf('adjustment', row?.id ?? '')).toEqual(
			[
				[postableId('processorFees'), 2_000],
				[postableId('undepositedFunds'), -2_000]
			].sort()
		);
	});

	it('refuses a close in another currency than the gift, writing nothing and telling an operator', async () => {
		await settledGift();
		await recordReversal(deps(), opened({ feeMinor: null }), 'evt_d1');
		const groups = await groupCount();
		const mail = mailer();

		const result = await recordReversal(
			deps({ email: mail.port }),
			lost({ currency: 'EUR', feeMinor: 2_000 }),
			'evt_d2'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(await groupCount()).toBe(groups);
		expect(await disputeRows()).toEqual([expect.objectContaining({ outcome: null })]);
		expect(mail.sent).toHaveLength(1);
		expect(mail.sent[0]?.text).toMatch(/EUR/);
	});

	it('posts no settle-up where the close carries the opening’s own figures', async () => {
		await settledGift();
		await recordReversal(deps(), opened({ amountMinor: 10_000, feeMinor: 1_500 }), 'evt_d1');

		await recordReversal(deps(), lost({ amountMinor: 10_000, feeMinor: 1_500 }), 'evt_d2');

		const [row] = await refundRows();
		expect(await linesOf('adjustment', row?.id ?? '')).toBeNull();
		expect(await disputeRows()).toEqual([expect.objectContaining({ outcome: 'lost' })]);
	});
});

describe('recordReversal() — a dispute lost with no opening recorded', () => {
	it('writes the opening’s batch with the dispute already lost, and tells staff once', async () => {
		const gift = await settledGift();
		const mail = mailer();

		const result = await recordReversal(
			deps({ email: mail.port }),
			lost({ amountMinor: 4_000 }),
			'evt_d2'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const [row] = await refundRows();
		expect(row).toMatchObject({ providerTxnId: 'dp_1', amountMinor: 4_000, status: 'succeeded' });
		expect(await disputeRows()).toEqual([
			expect.objectContaining({
				paymentId: row?.id,
				outcome: 'lost',
				closedAt: new Date('2026-09-18T10:00:00.000Z')
			})
		]);
		expect(await linesOf('refund', row?.id ?? '')).toContainEqual([
			postableId('processorFees'),
			1_500
		]);
		expect((await asAdminReads(gift.donationId)).given).toBe(6_000);
		expect(mail.sent.map((m) => m.subject)).toEqual([expect.stringMatching(/dispute was lost/)]);
	});

	it('holds a loss that races the opening open, and closes the dispute on the next delivery', async () => {
		await settledGift();
		let raced = false;
		// the opening's delivery commits between this delivery's reads and its batch.
		const racing = new Proxy(db, {
			get(target, property, receiver) {
				if (property !== 'batch' || raced) return Reflect.get(target, property, receiver);
				return async (writes: Parameters<Db['batch']>[0]) => {
					raced = true;
					await recordReversal(deps(), opened(), 'evt_d1');
					return target.batch(writes);
				};
			}
		});

		const first = await recordReversal(deps({ db: racing }), lost(), 'evt_d2');

		expect(first).toMatchObject({ ok: false, reason: 'incomplete' });
		expect(await disputeRows()).toEqual([expect.objectContaining({ outcome: null })]);

		const next = await recordReversal(deps(), lost(), 'evt_d2');

		expect(next).toMatchObject({ ok: true, outcome: 'updated' });
		expect(await disputeRows()).toEqual([expect.objectContaining({ outcome: 'lost' })]);
		expect(await refundRows()).toHaveLength(1);
	});
});

describe('recordReversal() — a dispute won after it was lost', () => {
	it('puts the money back in a new group, closes the dispute won, and leaves the loss’s lines', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');
		await recordReversal(deps(), lost(), 'evt_d2');
		const [row] = await refundRows();
		const taken = await linesOf('refund', row?.id ?? '');
		const written = await ledgerRows();
		const groups = await groupCount();
		const mail = mailer();

		const result = await recordReversal(deps({ email: mail.port }), won(), 'evt_d3');

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(await disputeRows()).toEqual([
			expect.objectContaining({ outcome: 'won', closedAt: new Date('2026-09-20T10:00:00.000Z') })
		]);
		expect((await refundRows()).map((r) => r.status)).toEqual(['cancelled']);
		expect(await linesOf('refund', row?.id ?? '')).toEqual(taken);
		expect(await linesOf('payment', row?.id ?? '')).toEqual(
			[
				[postableId('undepositedFunds'), 10_000],
				[fund, -10_000]
			].sort()
		);
		expect(await groupCount()).toBe((groups ?? 0) + 1);
		for (const line of written) expect(await ledgerRows()).toContainEqual(line);
		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'completed', given: 10_000 });
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(mail.sent[0]?.text).toContain('dp_1');
		expect(mail.sent[0]?.text).toContain('a new one puts it back');
		expect(mail.sent[0]?.subject).toMatch(/marked lost is now reported won/i);
	});

	it('cancels the row and posts nothing where the loss was never in the books', async () => {
		await settledGift({ settledMinor: 9_000 });
		await recordReversal(deps(), lost({ amountMinor: 9_000 }), 'evt_d1');
		const groups = await groupCount();
		const mail = mailer();

		const result = await recordReversal(deps({ email: mail.port }), won(), 'evt_d2');

		expect(result).toMatchObject({ ok: true, outcome: 'updated' });
		expect((await refundRows()).map((r) => r.status)).toEqual(['cancelled']);
		expect(await disputeRows()).toEqual([expect.objectContaining({ outcome: 'won' })]);
		expect(await linesOf('payment', (await refundRows())[0]?.id ?? '')).toBeNull();
		expect(await groupCount()).toBe(groups);
		expect(mail.sent).toHaveLength(1);
		expect(mail.sent[0]?.text).toContain('never held the money it took');
		expect(mail.sent[0]?.text).not.toContain('puts it back');
	});

	it('puts the money back where the loss arrived with no opening before it', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), lost(), 'evt_d1');

		const result = await recordReversal(deps(), won(), 'evt_d2');

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const [row] = await refundRows();
		expect(row?.status).toBe('cancelled');
		expect(await disputeRows()).toEqual([expect.objectContaining({ outcome: 'won' })]);
		expect(await linesOf('refund', row?.id ?? '')).not.toBeNull();
		expect(await linesOf('payment', row?.id ?? '')).toEqual(
			[
				[postableId('undepositedFunds'), 10_000],
				[fund, -10_000]
			].sort()
		);
		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'completed', given: 10_000 });
	});

	it('answers the win delivered again as already posted, and writes nothing more', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');
		await recordReversal(deps(), lost(), 'evt_d2');
		const mail = mailer();
		await recordReversal(deps({ email: mail.port }), won(), 'evt_d3');
		const groups = await groupCount();
		const written = await ledgerRows();

		const again = await recordReversal(deps({ email: mail.port }), won(), 'evt_d4');

		expect(again).toMatchObject({ ok: true, outcome: 'already_posted' });
		expect(await groupCount()).toBe(groups);
		expect(await ledgerRows()).toEqual(written);
		expect(await disputeRows()).toEqual([expect.objectContaining({ outcome: 'won' })]);
		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'completed', given: 10_000 });
		expect(mail.sent).toHaveLength(1);
	});
});

describe('recordReversal() — a dispute whose after-steps fault', () => {
	it('answers as it would have when the alert’s transport faults', async () => {
		await monthlyGift();
		const faulting: EmailProvider = {
			async send() {
				throw new Error('the socket went away');
			}
		};

		const result = await recordReversal(
			deps({ provider: cancelling(CANCELLED).provider, email: faulting }),
			opened(),
			'evt_d1'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(await planStatus()).toBe('cancelled');
	});

	it('answers as it would have when the processor throws on the stop, and tells staff it did not stop', async () => {
		await monthlyGift();
		const provider: SettleDeps['provider'] = {
			...refusing('stripe', 'unsupported', 'not part of the dispute path'),
			cancelRecurringGift: async () => {
				throw new Error('the connection reset');
			}
		};
		const mail = mailer();

		const result = await recordReversal(deps({ provider, email: mail.port }), opened(), 'evt_d1');

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(await planStatus()).toBe('active');
		expect(mail.sent.filter((m) => /couldn’t be stopped/i.test(m.subject))).toHaveLength(1);
	});
});

describe('SettleDeps — the processors a disputed gift’s plan is stopped through', () => {
	// refused by `tsc --noEmit` first, which gates CI: the `@ts-expect-error` is the assertion, and
	// one that stopped being needed would itself fail the type check.
	it('does not type-check without them, so a webhook route cannot forget them', () => {
		// @ts-expect-error `processors` is required
		const forgotten: SettleDeps = {
			db,
			provider: refusing('stripe', 'unsupported', 'x'),
			email: mailer().port
		};

		expect(Object.keys(forgotten)).not.toContain('processors');
	});
});

describe('recordReversal() — a dispute lost after it was won', () => {
	it('answers it with a 200, changes nothing, and tells staff', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), opened(), 'evt_d1');
		await recordReversal(deps(), won(), 'evt_d2');
		const groups = await groupCount();
		const mail = mailer();

		const result = await recordReversal(deps({ email: mail.port }), lost(), 'evt_d3');

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(await disputeRows()).toEqual([expect.objectContaining({ outcome: 'won' })]);
		expect(await groupCount()).toBe(groups);
		expect((await asAdminReads(gift.donationId)).given).toBe(10_000);
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(mail.sent[0]?.text).toContain('dp_1');
	});
});

describe('recordReversal() — a dispute whose details are not usable', () => {
	it('records a respond-by that is no date as none, and still tells staff once', async () => {
		await settledGift();
		const mail = mailer();

		const result = await recordReversal(
			deps({ email: mail.port }),
			opened({ respondBy: new Date('nonsense') }),
			'evt_d1'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(await disputeRows()).toEqual([expect.objectContaining({ respondBy: null })]);
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
	});

	it('records a blank reason as none', async () => {
		await settledGift();

		const result = await recordReversal(deps(), opened({ reason: '  ' }), 'evt_d1');

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(await disputeRows()).toEqual([expect.objectContaining({ reason: null })]);
	});
});

describe('recordReversal() — a dispute of a settled gift the books do not hold', () => {
	it('writes its row and the dispute alone, tells staff once with what the books hold, and answers a later win', async () => {
		await settledGift({ settledMinor: 9_000 });
		const mail = mailer();

		const result = await recordReversal(
			deps({ email: mail.port }),
			opened({ amountMinor: 9_000 }),
			'evt_d1'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		const [row] = await refundRows();
		expect(row).toMatchObject({ providerTxnId: 'dp_1', amountMinor: 9_000 });
		expect(await disputeRows()).toEqual([expect.objectContaining({ outcome: null })]);
		expect(await linesOf('refund', row?.id ?? '')).toBeNull();
		expect(mail.sent).toHaveLength(1);
		expect(mail.sent[0]?.text).toContain('never posted');

		const win = await recordReversal(deps(), won(), 'evt_d2');

		expect(win).toMatchObject({ ok: true, outcome: 'updated' });
		expect((await refundRows())[0]?.status).toBe('cancelled');
		expect(await linesOf('payment', row?.id ?? '')).toBeNull();
	});
});

describe('recordReversal() — a dispute after a partial refund', () => {
	it('is apportioned against what the refund already took, so the two take every fund back exactly', async () => {
		const [second, third] = [postableId('donationsNonDeductible'), postableId('bankCash')];
		await settledGift({
			lines: [
				{ revenueAccountId: fund, amountMinor: 3_334 },
				{ revenueAccountId: second, amountMinor: 3_333 },
				{ revenueAccountId: third, amountMinor: 3_333 }
			]
		});
		await recordReversal(deps(), refund({ amountMinor: 5_000 }), 'evt_r1');

		const result = await recordReversal(
			deps(),
			opened({ amountMinor: null, feeMinor: null }),
			'evt_d1'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect((await refundRows()).map((r) => r.amountMinor)).toEqual([5_000, 5_000]);
		const results = await all<{ account_id: string; net: number }>(
			stmt(`select l.account_id, sum(l.amount_minor) as net from ledger_entry l
			 join entry_group g on g.id = l.entry_group_id
			 where g.source_type in ('payment', 'refund') group by l.account_id`)
		);
		expect(results.map((r) => r.net)).toEqual([0, 0, 0, 0]);
	});
});

/** every account's net over the gift's own groups, every reversal of it, and every settle-up. */
async function netByAccount() {
	const results = await all<{ account_id: string; net: number }>(
		stmt(`select l.account_id, sum(l.amount_minor) as net from ledger_entry l
		 join entry_group g on g.id = l.entry_group_id
		 where g.source_type in ('payment', 'refund', 'adjustment') group by l.account_id`)
	);
	return Object.fromEntries(results.map((r) => [r.account_id, r.net]));
}

describe('recordReversal() — a dispute of the whole charge after a partial refund', () => {
	it('withdraws only what the refund left, so a loss takes every fund to nothing and staff hear of the cap', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), refund({ amountMinor: 3_000 }), 'evt_r1');
		const mail = mailer();

		const result = await recordReversal(
			deps({ email: mail.port }),
			lost({ amountMinor: 10_000, feeMinor: 1_500 }),
			'evt_d1'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect((await refundRows()).map((r) => r.amountMinor)).toEqual([3_000, 7_000]);
		expect(await netByAccount()).toEqual({
			[fund]: 0,
			[postableId('undepositedFunds')]: -1_500,
			[postableId('processorFees')]: 1_500
		});
		expect(await asAdminReads(gift.donationId)).toEqual({ status: 'refunded', given: 0 });
		expect(mail.sent).toHaveLength(1);
		expect(mail.sent[0]?.text).toMatch(
			/Amount: USD 70\.00\n+Amount Stripe reported: USD 100\.00\n+Why less was taken off: /
		);
		expect(mail.sent[0]?.text).not.toContain('(minor units)');
	});

	it('puts back, when won, exactly what it took, leaving the gift as the refund left it', async () => {
		const gift = await settledGift();
		await recordReversal(deps(), refund({ amountMinor: 3_000 }), 'evt_r1');
		const afterRefund = await netByAccount();
		await recordReversal(deps(), opened({ amountMinor: 10_000, feeMinor: 1_500 }), 'evt_d1');

		const result = await recordReversal(deps(), won({ feeReturnedMinor: 1_500 }), 'evt_d2');

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		expect(await netByAccount()).toEqual({ ...afterRefund, [postableId('processorFees')]: 0 });
		expect(await asAdminReads(gift.donationId)).toEqual({
			status: 'partially_refunded',
			given: 7_000
		});
	});

	it('refuses a dispute of a gift earlier refunds took whole, writing nothing and naming the fee to staff', async () => {
		await settledGift();
		await recordReversal(deps(), refund({ amountMinor: 10_000 }), 'evt_r1');
		const groups = await groupCount();
		const mail = mailer();

		const result = await recordReversal(
			deps({ email: mail.port }),
			opened({ amountMinor: 10_000, feeMinor: 1_500 }),
			'evt_d1'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(await refundRows()).toHaveLength(1);
		expect(await groupCount()).toBe(groups);
		expect(mail.sent).toHaveLength(1);
		expect(mail.sent[0]?.text).toMatch(/took the whole gift.*USD 15\.00/s);
	});
});

describe('recordReversal() — a dispute the books cannot take, on a monthly gift', () => {
	/** a monthly gift its donor was refunded in full before they disputed the charge anyway. */
	async function refundedMonthlyGift() {
		const gift = await monthlyGift();
		await recordReversal(deps(), refund(), 'evt_r1');
		return gift;
	}

	it('still stops the plan, and tells staff once that only the fee needs booking and how the stop ended', async () => {
		await refundedMonthlyGift();
		const processor = cancelling(CANCELLED);
		const mail = mailer();

		const result = await recordReversal(
			deps({ provider: processor.provider, email: mail.port }),
			opened({ feeMinor: 1_500 }),
			'evt_d1'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(await refundRows()).toHaveLength(1);
		expect(processor.stops).toEqual(['sub_1']);
		expect(await planStatus()).toBe('cancelled');
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		const text = mail.sent[0]?.text ?? '';
		expect(text).toContain('Dispute fee not recorded: USD 15.00');
		expect(text).toContain('Stopped. No more payments will be taken.');
		expect(text).not.toMatch(/for\s+what\s+it\s+took/i);
	});

	it('still stops the plan of a dispute in another currency than the gift, naming the problem', async () => {
		await monthlyGift();
		const processor = cancelling(CANCELLED);
		const mail = mailer();

		const result = await recordReversal(
			deps({ provider: processor.provider, email: mail.port }),
			opened({ currency: 'EUR' }),
			'evt_d1'
		);

		expect(result).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(await refundRows()).toEqual([]);
		expect(await planStatus()).toBe('cancelled');
		expect(mail.sent.map((m) => m.to)).toEqual(['ops@hope.example']);
		expect(mail.sent[0]?.text).toContain('EUR');
	});

	it('holds the delivery open when the stop is refused for now, and stops the plan on the redelivery', async () => {
		await refundedMonthlyGift();
		const processor = cancelling(
			{ ok: false, reason: 'rate_limited', detail: 'slow down' },
			CANCELLED
		);

		const first = await recordReversal(deps({ provider: processor.provider }), opened(), 'evt_d1');
		expect(first).toMatchObject({ ok: false, reason: 'incomplete' });

		const again = await recordReversal(deps({ provider: processor.provider }), opened(), 'evt_d1');

		expect(again).toMatchObject({ ok: true, outcome: 'unactionable' });
		expect(await planStatus()).toBe('cancelled');
	});
});

/** what reached the donor of the fixture gift, as opposed to the joined member alerts go to. */
function toDonor(sent: readonly EmailMessage[]) {
	return sent.filter((m) => m.to === 'ada@example.org');
}

describe('recordReversal() — what the donor is told of a refund', () => {
	it('tells the donor of a full refund once, with nothing left deductible', async () => {
		await settledGift();
		const mail = mailer();

		const result = await recordReversal(deps({ email: mail.port }), refund(), 'evt_r1');

		expect(result).toMatchObject({ ok: true, outcome: 'posted' });
		const notices = toDonor(mail.sent);
		expect(notices).toHaveLength(1);
		expect(notices[0]?.subject).toBe('Your gift to Hope Foundation has been refunded');
		expect(notices[0]?.text).toMatch(/This refund +USD 100\.00\n/);
		expect(notices[0]?.text).toMatch(/Deductible +USD 0\.00\n/);
	});

	it('names each partial refund’s own amount and the remainder after it', async () => {
		await settledGift();
		const first = mailer();
		const second = mailer();

		await recordReversal(deps({ email: first.port }), refund({ amountMinor: 2_500 }), 'evt_r1');
		await recordReversal(
			deps({ email: second.port }),
			refund({ providerReversalId: 're_2', amountMinor: 5_000 }),
			'evt_r2'
		);

		const [one] = toDonor(first.sent);
		expect(one?.subject).toBe('Part of your gift to Hope Foundation has been refunded');
		expect(one?.text).toMatch(/Gift amount +USD 100\.00\n/);
		expect(one?.text).toMatch(/This refund +USD 25\.00\n/);
		expect(one?.text).toMatch(/Deductible +USD 75\.00\n/);
		const [two] = toDonor(second.sent);
		expect(two?.text).toMatch(/This refund +USD 50\.00\n/);
		expect(two?.text).toMatch(/Deductible +USD 25\.00\n/);
	});

	it('tells the donor nothing more when the refund is delivered again', async () => {
		await settledGift();
		await recordReversal(deps(), refund({ amountMinor: 2_500 }), 'evt_r1');
		const mail = mailer();

		await recordReversal(deps({ email: mail.port }), refund({ amountMinor: 2_500 }), 'evt_r2');

		expect(toDonor(mail.sent)).toEqual([]);
	});

	it('tells the donor nothing of a refund that did not stand', async () => {
		await settledGift();
		await recordReversal(deps(), refund(), 'evt_r1');
		const mail = mailer();

		await recordReversal(
			deps({ email: mail.port }),
			{
				kind: 'refund_failed',
				reversedTxnId: 'pi_1',
				providerReversalId: 're_1',
				occurredAt: new Date('2026-08-25T10:00:00.000Z'),
				reversedMetadata: { donation_id: 'named-by-the-charge' }
			},
			'evt_r2'
		);

		expect(toDonor(mail.sent)).toEqual([]);
	});

	it.each([
		{ state: 'opened', before: [], reversal: () => opened() },
		{ state: 'won after it opened', before: [() => opened()], reversal: () => won() },
		{ state: 'lost after it opened', before: [() => opened()], reversal: () => lost() },
		{ state: 'lost with no opening recorded', before: [], reversal: () => lost() }
	])('tells the donor nothing of a dispute $state', async ({ before, reversal }) => {
		await settledGift();
		for (const [i, earlier] of before.entries()) {
			await recordReversal(deps(), earlier(), `evt_d0${i}`);
		}
		const mail = mailer();

		await recordReversal(deps({ email: mail.port }), reversal(), 'evt_d1');

		expect(toDonor(mail.sent)).toEqual([]);
	});

	/** a run an hour from now, past the grace a delivery has for its own send. */
	const laterRun = (email: EmailProvider) =>
		sendOwedRefundNotices({ db, email }, new Date(Date.now() + 60 * 60_000));

	it.each([
		{ state: 'opened', before: [], reversal: () => opened() },
		{ state: 'lost after it opened', before: [() => opened()], reversal: () => lost() },
		{ state: 'lost with no opening recorded', before: [], reversal: () => lost() }
	])(
		'leaves no notice owed for a later run to send of a dispute $state',
		async ({ before, reversal }) => {
			await settledGift();
			for (const [i, earlier] of before.entries()) {
				await recordReversal(deps(), earlier(), `evt_d0${i}`);
			}
			await recordReversal(deps(), reversal(), 'evt_d1');
			const mail = mailer();

			await laterRun(mail.port);

			expect(toDonor(mail.sent)).toEqual([]);
		}
	);

	it('leaves a notice that did not send owed, and a later run sends it', async () => {
		await settledGift();
		const refusing: EmailProvider = {
			async send(message) {
				return message.to === 'ada@example.org'
					? {
							ok: false,
							reason: 'connect_failed',
							detail: 'no route to host',
							indeterminate: false
						}
					: { ok: true };
			}
		};
		await recordReversal(deps({ email: refusing }), refund(), 'evt_r1');
		const mail = mailer();

		await laterRun(mail.port);

		const notices = toDonor(mail.sent);
		expect(notices).toHaveLength(1);
		expect(notices[0]?.subject).toBe('Your gift to Hope Foundation has been refunded');
	});

	it.each([
		{
			failure: 'refuses',
			send: async (message: EmailMessage) =>
				message.to === 'ada@example.org'
					? {
							ok: false as const,
							reason: 'connect_failed' as const,
							detail: 'no route to host',
							indeterminate: false
						}
					: { ok: true as const }
		},
		{
			failure: 'faults',
			send: async (message: EmailMessage) => {
				if (message.to === 'ada@example.org') throw new Error('the socket went away');
				return { ok: true as const };
			}
		}
	])(
		'answers as posted, and tells staff, when the notice’s transport $failure',
		async ({ send }) => {
			await settledGift();
			const sent: EmailMessage[] = [];
			const email: EmailProvider = {
				async send(message) {
					sent.push(message);
					return send(message);
				}
			};

			const result = await recordReversal(deps({ email }), refund(), 'evt_r1');

			expect(result).toMatchObject({ ok: true, outcome: 'posted' });
			expect(sent.map((m) => m.to)).toEqual(['ada@example.org', 'ops@hope.example']);
		}
	);
});

describe('recordReversal() — what a reversal owes a webhook destination', () => {
	async function clearDestinations() {
		for (const table of ['webhook_delivery', 'webhook_destination_event', 'webhook_destination']) {
			await run(stmt(`delete from ${table}`));
		}
	}
	beforeEach(clearDestinations);
	afterEach(clearDestinations);

	/** one destination per set of events, made after the gift settled so none hears of it made. */
	async function listening(...sets: (readonly WebhookEvent[])[]): Promise<string[]> {
		const ids: string[] = [];
		for (const events of sets) {
			const created = await createDestination(db, {
				url: `https://crm.example.org/hooks/${crypto.randomUUID()}`,
				events
			});
			if (!created.ok) throw new Error(created.box);
			ids.push(created.destination.id);
		}
		return ids;
	}

	/** every row owed, by destination and event. */
	async function owed() {
		const results = await all<{ destination_id: string; event: string; subject_id: string }>(
			stmt(`select destination_id, event, subject_id from webhook_delivery
			 order by destination_id, event, subject_id`)
		);
		return results;
	}

	it('owes each gift.refunded destination one row about a full refund, keyed on the refund row, and nothing to one not taking it', async () => {
		await settledGift();
		const [refunded = '', both = ''] = await listening(
			['gift.refunded'],
			['gift.refunded', 'gift.dispute_opened'],
			['gift.made', 'gift.dispute_opened']
		);

		await recordReversal(deps(), refund(), 'evt_r1');

		const [row] = await refundRows();
		expect(await owed()).toEqual(
			[refunded, both].sort().map((destination_id) => ({
				destination_id,
				event: 'gift.refunded',
				subject_id: row?.id
			}))
		);
	});

	it('owes one row per partial refund, each keyed on its own refund row', async () => {
		await settledGift();
		const [refunded] = await listening(['gift.refunded']);

		await recordReversal(deps(), refund({ amountMinor: 2_500 }), 'evt_r1');
		await recordReversal(
			deps(),
			refund({ providerReversalId: 're_2', amountMinor: 1_000 }),
			'evt_r2'
		);

		const rows = await refundRows();
		expect(rows).toHaveLength(2);
		expect(await owed()).toEqual(
			rows
				.map((row) => ({ destination_id: refunded, event: 'gift.refunded', subject_id: row.id }))
				.sort((a, b) => a.subject_id.localeCompare(b.subject_id))
		);
	});

	it('owes each gift.dispute_opened destination one row about an opening, keyed on its withdrawal, and no gift.refunded', async () => {
		await settledGift();
		const [both] = await listening(['gift.refunded', 'gift.dispute_opened'], ['gift.refunded']);

		await recordReversal(deps(), opened(), 'evt_d1');

		const [withdrawn] = await refundRows();
		expect(await owed()).toEqual([
			{ destination_id: both, event: 'gift.dispute_opened', subject_id: withdrawn?.id }
		]);
	});

	it('owes gift.refunded about the same withdrawal when an opened dispute is lost, and no second gift.dispute_opened', async () => {
		await settledGift();
		const [both] = await listening(['gift.refunded', 'gift.dispute_opened']);
		await recordReversal(deps(), opened(), 'evt_d1');

		await recordReversal(deps(), lost(), 'evt_d2');

		const [withdrawn] = await refundRows();
		expect(await owed()).toEqual([
			{ destination_id: both, event: 'gift.dispute_opened', subject_id: withdrawn?.id },
			{ destination_id: both, event: 'gift.refunded', subject_id: withdrawn?.id }
		]);
	});

	it('owes gift.refunded alone for a dispute lost with no opening recorded', async () => {
		await settledGift();
		const [both] = await listening(['gift.refunded', 'gift.dispute_opened']);

		await recordReversal(deps(), lost(), 'evt_d1');

		const [withdrawn] = await refundRows();
		expect(await owed()).toEqual([
			{ destination_id: both, event: 'gift.refunded', subject_id: withdrawn?.id }
		]);
	});

	it('owes nothing more when an opened dispute is won', async () => {
		await settledGift();
		await listening(['gift.refunded', 'gift.dispute_opened']);
		await recordReversal(deps(), opened(), 'evt_d1');
		const atOpening = await owed();

		await recordReversal(deps(), won(), 'evt_d2');

		expect(await owed()).toEqual(atOpening);
	});

	it('owes nothing more when a refund, an opening or a loss is delivered again', async () => {
		await settledGift();
		await listening(['gift.refunded', 'gift.dispute_opened']);
		await recordReversal(deps(), refund({ amountMinor: 2_500 }), 'evt_r1');
		await recordReversal(deps(), opened({ amountMinor: 5_000 }), 'evt_d1');
		await recordReversal(deps(), lost({ amountMinor: 5_000 }), 'evt_d2');
		const once = await owed();

		await recordReversal(deps(), refund({ amountMinor: 2_500 }), 'evt_r2');
		await recordReversal(deps(), opened({ amountMinor: 5_000 }), 'evt_d3');
		await recordReversal(deps(), lost({ amountMinor: 5_000 }), 'evt_d4');

		expect(once).toHaveLength(3);
		expect(await owed()).toEqual(once);
	});

	it('owes nothing about a refund that did not stand', async () => {
		await settledGift();
		await recordReversal(deps(), refund({ amountMinor: 2_500 }), 'evt_r1');
		await listening(['gift.refunded', 'gift.dispute_opened']);

		await recordReversal(
			deps(),
			{
				kind: 'refund_failed',
				reversedTxnId: 'pi_1',
				providerReversalId: 're_1',
				occurredAt: new Date('2026-08-25T10:00:00.000Z'),
				reversedMetadata: { donation_id: 'named-by-the-charge' }
			},
			'evt_r2'
		);

		expect(await owed()).toEqual([]);
	});
});
