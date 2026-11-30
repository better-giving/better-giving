import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../db/client';
import type { ZapierTrigger } from '../db/schema';
import { readGiftPage } from '../integrations/gift';
import { readRaisedByMonth } from '../ledger/queries';
import { createDestination } from '../webhooks/destinations';
import { dispute, refund, sponsorGift } from './../pages/settled-gifts.testing';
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
			stmt(`insert into zapier_subscription (id, trigger, hook_url, created_at, updated_at)
			      values (?, ?, ?, 0, 0)`,
				crypto.randomUUID(),
				trigger,
				`https://hooks.zapier.com/hooks/standard/1/${trigger}/`
			)
		);
	}
}

/** each delivery queued, as `event subject`, oldest first. */
async function queued(): Promise<string[]> {
	const webhooks = await all<{ event: string; subject_id: string }>(
		stmt('select event, subject_id from webhook_delivery order by created_at, event')
	);
	const zaps = await all<{ trigger: string; event_id: string }>(
		stmt(
			'select s.trigger, d.event_id from zapier_delivery d join zapier_subscription s on s.id = d.subscription_id order by d.created_at, s.trigger'
		)
	);
	return [
		...webhooks.map((row) => `${row.event} ${row.subject_id}`),
		...zaps.map((row) => `${row.trigger} ${row.event_id}`)
	];
}

describe('a gift the fiscal sponsor took', () => {
	it('queues gift, new-donor, refund and dispute events with no posting, and repeating either changes nothing', async () => {
		await listen();
		const { txn, paymentId } = await sponsorGift(db, FORM_ID, 10_000, 'ada@example.org');

		expect(await queued()).toEqual([
			`donor.added ${(await onlyContact())}`,
			`gift.made ${paymentId}`,
			`new_donor ${(await onlyContact())}`,
			`new_gift ${paymentId}`,
		]);

		await refund(db, txn, 4_000, 'sponsor', 're_goal_replay');
		await dispute(db, txn, 1_000, undefined, 'sponsor');
		const refunded = await first<{ id: string }>(
			stmt(`select id from payment where provider_txn_id like 're_goal_%'`),
			[]
		);
		expect(await queued()).toHaveLength(7);
		expect(await queued()).toEqual(
			expect.arrayContaining([
				`gift.refunded ${refunded?.id}`,
				`gift_refunded ${refunded?.id}`
			])
		);
		const disputeQueued = await all<{ subject_id: string }>(
			stmt(`select subject_id from webhook_delivery where event = 'gift.dispute_opened'`)
		);
		expect(disputeQueued).toHaveLength(1);
		expect(disputeQueued[0]?.subject_id).toBe(
			(await first<{ id: string }>(stmt(`select payment_id as id from dispute`), []))?.id
		);

		const before = await queued();
		const totals = await readRaisedByMonth(db);
		const feed = await readGiftPage(db, {
			order: 'changed',
			limit: 50,
			after: null,
			since: new Date(0)
		});
		// the same refund delivered again, not a second one of the same size
		await refund(db, txn, 4_000, 'sponsor', 're_goal_replay');
		expect(await queued()).toEqual(before);
		expect(await readRaisedByMonth(db)).toEqual(totals);
		expect(
			await readGiftPage(db, { order: 'changed', limit: 50, after: null, since: new Date(0) })
		).toEqual(feed);
	});

	it('queues no QuickBooks row, and no receipt, refund notice or operator alert for a refund', async () => {
		await listen();
		const { donationId, txn } = await sponsorGift(db, FORM_ID, 10_000);
		await refund(db, txn, 10_000, 'sponsor');

		const [counts] = await all<{ owed: number; notices: number; receipt: number | null }>(
			stmt(`select (select count(*) from quickbooks_sync) as owed,
			             (select count(*) from payment where notice_owed_since is not null) as notices,
			             (select receipt_sent_at from donation where id = ?) as receipt`,
				donationId
			)
		);
		expect(counts).toEqual({ owed: 0, notices: 0, receipt: null });
	});
});

async function onlyContact(): Promise<string> {
	const [row] = await all<{ id: string }>(stmt('select id from contact'));
	if (!row) throw new Error('the fixture gift names no donor');
	return row.id;
}
