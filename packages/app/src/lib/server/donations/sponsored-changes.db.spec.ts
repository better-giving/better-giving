import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, type Db } from '../db/client';
import { entryGroup } from '../db/schema';
import { readGiftPage } from '../integrations/gift';
import { dispute, refund, sponsorGift } from '../pages/settled-gifts.testing';
import { client, run, stmt } from '$lib/server/db/database.testing';

// a gift the fiscal sponsor took, in the read API's feed of changes: `updated_since` takes a gift's
// `updated_at` from its postings, and a sponsored gift posts none, so its settling, its refund and
// its dispute move a change time of their own rather than nothing.

let db: Db;
const FORM_ID = 'frm_sponsored000001';

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	vi.useRealTimers();
	for (const table of [
		'dispute',
		'gift_change',
		'zapier_delivery',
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
		'org_profile'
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
});

afterEach(() => {
	vi.useRealTimers();
});

/** the clock every write from here on reads, so two changes are told apart. */
function clock(at: string): void {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date(at));
}

/** every gift the change feed serves from `since`, oldest change first. */
async function changedSince(since: Date): Promise<{ id: string; updated_at: string }[]> {
	const page = await readGiftPage(db, { order: 'changed', limit: 100, after: null, since });
	return page.rows.map((gift) => ({ id: gift.id, updated_at: gift.updated_at }));
}

describe('a gift the fiscal sponsor took, in the change feed', () => {
	it('is served once it settled, and again by its refund, with a change time no posting gives it', async () => {
		const since = new Date('2026-09-01T00:00:00.000Z');
		clock('2026-09-10T12:00:00.000Z');
		const { txn, paymentId } = await sponsorGift(db, FORM_ID, 10_000);
		const settledAt = '2026-09-10T12:00:00.000Z';

		expect(await changedSince(since)).toEqual([{ id: paymentId, updated_at: settledAt }]);
		const resumed = new Date('2026-09-10T12:30:00.000Z');

		clock('2026-09-20T12:00:00.000Z');
		await refund(db, txn, 4_000, 'sponsor');
		expect(await changedSince(resumed)).toEqual([
			{ id: paymentId, updated_at: '2026-09-20T12:00:00.000Z' }
		]);
	});

	it('moves its change time for a dispute opened, and steps nothing on a replay', async () => {
		clock('2026-09-10T12:00:00.000Z');
		const { txn, paymentId } = await sponsorGift(db, FORM_ID, 10_000);

		clock('2026-09-20T12:00:00.000Z');
		await dispute(db, txn, null, undefined, 'sponsor');
		expect(await changedSince(new Date('2026-09-10T12:30:00.000Z'))).toEqual([
			{ id: paymentId, updated_at: '2026-09-20T12:00:00.000Z' }
		]);

		const again = await changedSince(new Date(0));
		clock('2026-09-25T12:00:00.000Z');
		await dispute(db, txn, null, undefined, 'sponsor');
		expect(await changedSince(new Date(0))).toEqual(again);

		// nothing about a sponsored gift is a posting, so the gift's change time is not on one.
		expect(await db.select({ id: entryGroup.id }).from(entryGroup)).toEqual([]);
	});
});
