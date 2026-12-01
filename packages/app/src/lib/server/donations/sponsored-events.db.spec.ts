import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../db/client';
import type { ZapierTrigger } from '../db/schema';
import { readGiftPage } from '../integrations/gift';
import { readRaisedByMonth } from '../ledger/queries';
import { createDestination } from '../webhooks/destinations';
import {
	closeDispute,
	dispute,
	noteGift,
	refund,
	settleGift,
	sponsorGift
} from './../pages/settled-gifts.testing';
import { all, client, first, run, stmt } from '$lib/server/db/database.testing';

// a gift the site's fiscal sponsor took, as the feeds outside this deployment hear of it: a
// destination on `gift.made` and a Zap on `new_gift`, keyed on the gift; `donor.added` and
// `new_donor` for its donor's first; and `gift.refunded`, `gift_refunded` and `gift.dispute_opened`
// as it is given back. nothing here posts, so nothing about it reaches QuickBooks.
//
// the gift is settled by the settlement path production settles one by (../pages/settled-gifts.testing.ts),
// which posts nothing for a processor that is the donee (`paidOutByDonee` in ../payments/provider.ts).

let db: Db;
const FORM_ID = 'frm_sponsored000001';

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	for (const table of [
		'dispute',
		'gift_change',
		'zapier_delivery',
		'zapier_subscription',
		'webhook_delivery',
		'webhook_destination_event',
		'webhook_destination',
		'quickbooks_sync',
		'ledger_entry',
		'entry_group',
		'payment',
		'line_item',
		'gift_match',
		'donation',
		'contact',
		'form',
		'org_profile',
		'quickbooks_connection'
	]) {
		await run(stmt(`delete from ${table}`));
	}
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
			                   suggested_amounts, allowed_origins, created_at, updated_at)
			 values (?, 'General Fund', 'live', (select id from account where is_postable = 1 and code = '4110'),
			         'USD', 500, 1000000, '[]', '[]', 0, 0)`,
			FORM_ID
		)
	);
	await run(
		stmt(`insert into org_profile (id, legal_name, tax_id, deductibility_statement, address_line1,
		                          city, country, notification_email, created_at, updated_at)
		 values ('default', 'Hope Foundation', '12-3456789', 'No goods or services were provided.',
		         '1 Main St', 'Springfield', 'US', 'ops@hope.example', 0, 0)`)
	);
	// a company connected, so a queue row a posting owed would be written and visible here.
	await run(
		stmt(`insert into quickbooks_connection (id, realm_id, access_token, access_token_expires_at,
		                                    refresh_token, start_at, created_at, updated_at)
		 values ('quickbooks', '4620816365', 'access', 0, 'refresh', 0, 0, 0)`)
	);
});

/** a destination taking every event, and a Zap on each trigger this file is about. */
async function listen(): Promise<void> {
	const created = await createDestination(db, {
		url: 'https://crm.example/hooks',
		events: ['gift.made', 'donor.added', 'gift.refunded', 'gift.dispute_opened']
	});
	if (!created.ok) throw new Error(created.box);
	for (const trigger of ['new_gift', 'new_donor', 'gift_refunded'] satisfies ZapierTrigger[]) {
		await run(
			stmt(
				`insert into zapier_subscription (id, trigger, hook_url, created_at, updated_at)
			      values (?, ?, ?, 0, 0)`,
				crypto.randomUUID(),
				trigger,
				`https://hooks.zapier.com/hooks/standard/1/${trigger}/`
			)
		);
	}
}

/** each delivery queued, as `event subject`, sorted: one batch's rows can straddle a millisecond. */
async function queued(): Promise<string[]> {
	const webhooks = await all<{ event: string; subject_id: string }>(
		stmt('select event, subject_id from webhook_delivery')
	);
	const zaps = await all<{ trigger: string; event_id: string }>(
		stmt(
			'select s.trigger, d.event_id from zapier_delivery d join zapier_subscription s on s.id = d.subscription_id'
		)
	);
	return [
		...webhooks.map((row) => `${row.event} ${row.subject_id}`),
		...zaps.map((row) => `${row.trigger} ${row.event_id}`)
	].sort();
}

describe('a gift the fiscal sponsor took', () => {
	it('queues gift, new-donor, refund and dispute events with no posting, and repeating either changes nothing', async () => {
		await listen();
		const { txn, paymentId } = await sponsorGift(db, FORM_ID, 10_000, 'ada@example.org');
		const donor = await onlyContact();

		expect(await queued()).toEqual(
			[
				`donor.added ${donor}`,
				`gift.made ${paymentId}`,
				`new_donor ${donor}`,
				`new_gift ${paymentId}`
			].sort()
		);

		await refund(db, txn, 4_000, 'sponsor', 're_goal_replay');
		const refundId = await paymentIdOf('re_goal_replay');
		const opened = await dispute(db, txn, 1_000, undefined, 'sponsor');
		const disputeId = await paymentIdOf(opened);
		const wanted = [
			`donor.added ${donor}`,
			`gift.made ${paymentId}`,
			`new_donor ${donor}`,
			`new_gift ${paymentId}`,
			`gift.refunded ${refundId}`,
			`gift_refunded ${refundId}`,
			`gift.dispute_opened ${disputeId}`
		];
		expect(await queued()).toEqual(wanted.sort());

		const before = await queued();
		const totals = await readRaisedByMonth(db);
		const feed = await readGiftPage(db, {
			order: 'changed',
			limit: 50,
			after: null,
			since: new Date(0)
		});
		// the same refund and the same opening delivered again, not a second of each
		await refund(db, txn, 4_000, 'sponsor', 're_goal_replay', true);
		await dispute(db, txn, 1_000, undefined, 'sponsor', opened, true);
		expect(await queued()).toEqual(before);
		expect(await readRaisedByMonth(db)).toEqual(totals);
		expect(
			await readGiftPage(db, { order: 'changed', limit: 50, after: null, since: new Date(0) })
		).toEqual(feed);
	});

	it('queues the same events once for a settle delivered twice, and writes one change row', async () => {
		await listen();
		const quoted = await noteGift(db, FORM_ID, {
			amountMinor: 10_000,
			settles: false,
			processor: 'sponsor',
			email: 'ada@example.org'
		});
		await settleGift(db, quoted, { amountMinor: 10_000, processor: 'sponsor' });
		const before = await queued();
		expect(before).toHaveLength(4);

		await settleGift(db, quoted, { amountMinor: 10_000, processor: 'sponsor', again: true });

		expect(await queued()).toEqual(before);
		expect(await first<{ n: number }>(stmt('select count(*) as n from gift_change'))).toEqual({
			n: 1
		});
	});

	it('queues the same events once for two settle deliveries in flight together, and writes one change row', async () => {
		await listen();
		const quoted = await noteGift(db, FORM_ID, {
			amountMinor: 10_000,
			settles: false,
			processor: 'sponsor',
			email: 'ada@example.org'
		});
		const delivery = { amountMinor: 10_000, processor: 'sponsor', raced: true } as const;

		const outcomes = await Promise.all([
			settleGift(db, quoted, delivery),
			settleGift(db, quoted, delivery)
		]);

		expect(outcomes.sort()).toEqual(['already_posted', 'updated']);
		expect(await queued()).toHaveLength(4);
		expect(await first<{ n: number }>(stmt('select count(*) as n from gift_change'))).toEqual({
			n: 1
		});
	});

	it('queues nothing more for a dispute won, and no QuickBooks row for it', async () => {
		await listen();
		const { txn } = await sponsorGift(db, FORM_ID, 10_000, 'ada@example.org');
		const opened = await dispute(db, txn, null, undefined, 'sponsor');
		const disputeId = await paymentIdOf(opened);
		const open = await queued();
		expect(open).toContain(`gift.dispute_opened ${disputeId}`);
		expect(open).toHaveLength(5);

		await closeDispute(db, txn, opened, 'won', null, 'sponsor');

		expect(await queued()).toEqual(open);
		expect(await first<{ n: number }>(stmt('select count(*) as n from quickbooks_sync'))).toEqual({
			n: 0
		});
	});

	it('queues gift.refunded and gift_refunded for a dispute lost, whether or not it was opened first', async () => {
		await listen();
		const opened = await sponsorGift(db, FORM_ID, 10_000);
		const disputeOpened = await dispute(db, opened.txn, null, undefined, 'sponsor');
		const openedId = await paymentIdOf(disputeOpened);
		expect(await queued()).not.toContain(`gift.refunded ${openedId}`);

		await closeDispute(db, opened.txn, disputeOpened, 'lost', null, 'sponsor');
		expect(await queued()).toEqual(
			expect.arrayContaining([`gift.refunded ${openedId}`, `gift_refunded ${openedId}`])
		);

		const direct = await sponsorGift(db, FORM_ID, 5_000);
		const directId = await dispute(db, direct.txn, null, 'lost', 'sponsor');
		const directRow = await paymentIdOf(directId);
		expect(await queued()).toEqual(
			expect.arrayContaining([`gift.refunded ${directRow}`, `gift_refunded ${directRow}`])
		);
		expect(await first<{ n: number }>(stmt('select count(*) as n from quickbooks_sync'))).toEqual({
			n: 0
		});
	});

	it('queues no QuickBooks row, and no receipt or refund notice, for a refund', async () => {
		await listen();
		const { donationId, txn } = await sponsorGift(db, FORM_ID, 10_000);
		await refund(db, txn, 10_000, 'sponsor');

		const [counts] = await all<{ owed: number; notices: number; receipt: number | null }>(
			stmt(
				`select (select count(*) from quickbooks_sync) as owed,
			             (select count(*) from payment where notice_owed_since is not null) as notices,
			             (select receipt_sent_at from donation where id = ?) as receipt`,
				donationId
			)
		);
		expect(counts).toEqual({ owed: 0, notices: 0, receipt: null });
	});

	it('queues a QuickBooks row for the same gift through a card processor, so the sponsor’s none is the rule', async () => {
		await listen();
		await noteGift(db, FORM_ID, { amountMinor: 10_000 });

		const owed = await first<{ n: number }>(stmt('select count(*) as n from quickbooks_sync'));
		expect(owed?.n).toBeGreaterThan(0);
	});
});

/** the payment row a reversal's own id names, which is the subject its events are queued under. */
async function paymentIdOf(providerTxnId: string): Promise<string> {
	const row = await first<{ id: string }>(
		stmt('select id from payment where provider_txn_id = ?', providerTxnId)
	);
	if (!row) throw new Error(`no payment row for ${providerTxnId}`);
	return row.id;
}

async function onlyContact(): Promise<string> {
	const [row] = await all<{ id: string }>(stmt('select id from contact'));
	if (!row) throw new Error('the fixture gift names no donor');
	return row.id;
}
