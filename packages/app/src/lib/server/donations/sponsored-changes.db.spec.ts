import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, type Db } from '../db/client';
import { entryGroup } from '../db/schema';
import { readGiftPage } from '../integrations/gift';
import type { Keyset } from '../integrations/paging';
import {
	closeDispute,
	dispute,
	failRefund,
	inboundPaymentId,
	noteGift,
	refund,
	settleGift,
	sponsorGift
} from '../pages/settled-gifts.testing';
import { all, client, run, stmt } from '$lib/server/db/database.testing';

// a gift the fiscal sponsor took, in the read API's feed of changes: `updated_since` takes a gift's
// `updated_at` from its postings, and a sponsored gift posts none, so its settling writes one
// `gift_change` row of its own, and its refund and dispute move the refund row's `created_at` and the
// dispute's `updated_at`. every time here is the clock the write ran under, never the processor's.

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

/** the feed from `since` read `limit` gifts at a time, following each page's cursor: the ids of each page. */
async function pagesOf(since: Date, limit: number): Promise<string[][]> {
	const pages: string[][] = [];
	let after: Keyset | null = null;
	for (;;) {
		const page = await readGiftPage(db, { order: 'changed', limit, after, since });
		pages.push(page.rows.map((gift) => gift.id));
		if (page.next === null) return pages;
		after = page.next;
	}
}

async function changeRows(): Promise<number[]> {
	return (await all<{ at: number }>(stmt('select at from gift_change order by at'))).map(
		(row) => row.at
	);
}

/** a gift the sponsor took, quoted and settled while the clock reads `at`. */
async function sponsoredAt(at: string): Promise<{ txn: string; paymentId: string }> {
	clock(at);
	const { txn, paymentId } = await sponsorGift(db, FORM_ID, 10_000);
	return { txn, paymentId };
}

const EPOCH = new Date(0);

describe('a gift the fiscal sponsor took, in the change feed', () => {
	it('is served at the time it settled when it was quoted earlier, to a walk that began between the two', async () => {
		clock('2026-09-10T10:00:00.000Z');
		const quoted = await noteGift(db, FORM_ID, {
			amountMinor: 10_000,
			settles: false,
			processor: 'sponsor'
		});
		const paymentId = await inboundPaymentId(db, quoted.donationId);

		clock('2026-09-10T12:00:00.000Z');
		await settleGift(db, quoted, { amountMinor: 10_000, processor: 'sponsor' });

		expect(await changedSince(new Date('2026-09-10T11:00:00.000Z'))).toEqual([
			{ id: paymentId, updated_at: '2026-09-10T12:00:00.000Z' }
		]);
	});

	it('stamps the change with the clock the settle was applied under, not the time the processor gives', async () => {
		clock('2026-09-10T10:00:00.000Z');
		const quoted = await noteGift(db, FORM_ID, {
			amountMinor: 10_000,
			settles: false,
			processor: 'sponsor'
		});
		const paymentId = await inboundPaymentId(db, quoted.donationId);

		// the processor says the money moved at 12:00; the delivery lands at 13:00.
		clock('2026-09-10T13:00:00.000Z');
		await settleGift(db, quoted, {
			amountMinor: 10_000,
			processor: 'sponsor',
			occurredAt: new Date('2026-09-10T12:00:00.000Z')
		});

		expect(await changeRows()).toEqual([Date.parse('2026-09-10T13:00:00.000Z')]);
		expect(await changedSince(new Date('2026-09-10T12:30:00.000Z'))).toEqual([
			{ id: paymentId, updated_at: '2026-09-10T13:00:00.000Z' }
		]);
	});

	it('is served at the clock the settle ran under when the processor gave no usable time', async () => {
		clock('2026-09-10T10:00:00.000Z');
		const quoted = await noteGift(db, FORM_ID, {
			amountMinor: 10_000,
			settles: false,
			processor: 'sponsor'
		});
		const paymentId = await inboundPaymentId(db, quoted.donationId);

		clock('2026-09-10T12:00:00.000Z');
		await settleGift(db, quoted, {
			amountMinor: 10_000,
			processor: 'sponsor',
			occurredAt: new Date(Number.NaN)
		});

		expect(await changedSince(new Date('2026-09-10T11:00:00.000Z'))).toEqual([
			{ id: paymentId, updated_at: '2026-09-10T12:00:00.000Z' }
		]);
	});

	it('writes one change row for a settle delivered twice, and the second moves nothing', async () => {
		clock('2026-09-10T10:00:00.000Z');
		const quoted = await noteGift(db, FORM_ID, {
			amountMinor: 10_000,
			settles: false,
			processor: 'sponsor'
		});
		clock('2026-09-10T12:00:00.000Z');
		await settleGift(db, quoted, { amountMinor: 10_000, processor: 'sponsor' });
		const served = await changedSince(EPOCH);

		clock('2026-09-12T12:00:00.000Z');
		await settleGift(db, quoted, { amountMinor: 10_000, processor: 'sponsor', again: true });

		expect(await changeRows()).toEqual([Date.parse('2026-09-10T12:00:00.000Z')]);
		expect(await changedSince(EPOCH)).toEqual(served);
	});

	it('is served again by a refund, whose own row moves the change time and writes no change row', async () => {
		const { txn, paymentId } = await sponsoredAt('2026-09-10T12:00:00.000Z');
		expect(await changedSince(new Date('2026-09-01T00:00:00.000Z'))).toEqual([
			{ id: paymentId, updated_at: '2026-09-10T12:00:00.000Z' }
		]);

		clock('2026-09-20T12:00:00.000Z');
		await refund(db, txn, 4_000, 'sponsor');

		expect(await changedSince(new Date('2026-09-10T12:30:00.000Z'))).toEqual([
			{ id: paymentId, updated_at: '2026-09-20T12:00:00.000Z' }
		]);
		expect(await changeRows()).toEqual([Date.parse('2026-09-10T12:00:00.000Z')]);
	});

	it('is served again by a refund that did not stand, with the refund no longer counted, and once for the same failure sent twice', async () => {
		const { txn, paymentId } = await sponsoredAt('2026-09-10T12:00:00.000Z');
		clock('2026-09-20T12:00:00.000Z');
		await refund(db, txn, 4_000, 'sponsor', 're_sponsored_failing');

		clock('2026-09-22T12:00:00.000Z');
		await failRefund(db, txn, 're_sponsored_failing', 'sponsor');

		const page = await readGiftPage(db, {
			order: 'changed',
			limit: 100,
			after: null,
			since: new Date('2026-09-21T00:00:00.000Z')
		});
		expect(
			page.rows.map((gift) => ({
				id: gift.id,
				updated_at: gift.updated_at,
				refunded: gift.amount_refunded_minor
			}))
		).toEqual([{ id: paymentId, updated_at: '2026-09-22T12:00:00.000Z', refunded: 0 }]);

		const served = await changedSince(EPOCH);
		clock('2026-09-23T12:00:00.000Z');
		await failRefund(db, txn, 're_sponsored_failing', 'sponsor');
		expect(await changedSince(EPOCH)).toEqual(served);
		expect(await changeRows()).toEqual([
			Date.parse('2026-09-10T12:00:00.000Z'),
			Date.parse('2026-09-22T12:00:00.000Z')
		]);
	});

	it('is served once, at its latest change, after two refunds', async () => {
		const { txn, paymentId } = await sponsoredAt('2026-09-10T12:00:00.000Z');
		clock('2026-09-20T12:00:00.000Z');
		await refund(db, txn, 1_000, 'sponsor');
		clock('2026-09-21T12:00:00.000Z');
		await refund(db, txn, 2_000, 'sponsor');

		expect(await changedSince(EPOCH)).toEqual([
			{ id: paymentId, updated_at: '2026-09-21T12:00:00.000Z' }
		]);
	});

	it('moves its change time for a dispute opened, writes no change row, and steps nothing on the same opening again', async () => {
		const { txn, paymentId } = await sponsoredAt('2026-09-10T12:00:00.000Z');

		clock('2026-09-20T12:00:00.000Z');
		const opened = await dispute(db, txn, null, undefined, 'sponsor');
		expect(await changedSince(new Date('2026-09-10T12:30:00.000Z'))).toEqual([
			{ id: paymentId, updated_at: '2026-09-20T12:00:00.000Z' }
		]);
		expect(await changeRows()).toEqual([Date.parse('2026-09-10T12:00:00.000Z')]);

		const again = await changedSince(EPOCH);
		clock('2026-09-25T12:00:00.000Z');
		expect(await dispute(db, txn, null, undefined, 'sponsor', opened, true)).toBe(opened);
		expect(await changedSince(EPOCH)).toEqual(again);
		expect(
			await all<{ n: number }>(
				stmt(
					`select (select count(*) from dispute) + (select count(*) from payment where direction = 'refund') as n`
				)
			)
		).toEqual([{ n: 2 }]);

		// nothing about a sponsored gift is a posting, so the gift's change time is not on one.
		expect(await db.select({ id: entryGroup.id }).from(entryGroup)).toEqual([]);
	});

	it.each(['won', 'lost'] as const)(
		'is served at the time its dispute was closed %s, though the close writes no change row',
		async (outcome) => {
			const { txn, paymentId } = await sponsoredAt('2026-09-10T12:00:00.000Z');
			clock('2026-09-20T12:00:00.000Z');
			const opened = await dispute(db, txn, null, undefined, 'sponsor');
			clock('2026-09-25T12:00:00.000Z');
			await closeDispute(db, txn, opened, outcome, null, 'sponsor');

			expect(await changedSince(new Date('2026-09-22T12:00:00.000Z'))).toEqual([
				{ id: paymentId, updated_at: '2026-09-25T12:00:00.000Z' }
			]);
			expect(await changeRows()).toEqual([Date.parse('2026-09-10T12:00:00.000Z')]);
		}
	);

	it('is served once, at the refund’s time, when a refund closes the dispute holding it', async () => {
		const { txn, paymentId } = await sponsoredAt('2026-09-10T12:00:00.000Z');
		clock('2026-09-20T12:00:00.000Z');
		await dispute(db, txn, null, undefined, 'sponsor');
		clock('2026-09-25T12:00:00.000Z');
		await refund(db, txn, 1_000, 'sponsor');

		expect(await changedSince(new Date('2026-09-22T12:00:00.000Z'))).toEqual([
			{ id: paymentId, updated_at: '2026-09-25T12:00:00.000Z' }
		]);
	});

	it('pages through the feed a gift at a time, each served once, in the order its latest change fell', async () => {
		const first = await sponsoredAt('2026-09-10T10:00:00.000Z');
		const second = await sponsoredAt('2026-09-10T11:00:00.000Z');
		const third = await sponsoredAt('2026-09-10T12:00:00.000Z');

		expect(await pagesOf(EPOCH, 2)).toEqual([
			[first.paymentId, second.paymentId],
			[third.paymentId]
		]);
		expect(await pagesOf(EPOCH, 1)).toEqual([
			[first.paymentId],
			[second.paymentId],
			[third.paymentId]
		]);
	});

	it('pages a refund’s gift to where the refund put it, and not where it settled', async () => {
		const early = await sponsoredAt('2026-09-10T10:00:00.000Z');
		const later = await sponsoredAt('2026-09-10T11:00:00.000Z');
		clock('2026-09-20T12:00:00.000Z');
		await refund(db, early.txn, 1_000, 'sponsor');

		expect(await pagesOf(EPOCH, 1)).toEqual([[later.paymentId], [early.paymentId]]);
	});

	it('pages two gifts that changed at the same instant, one on each page and neither twice', async () => {
		const one = await sponsoredAt('2026-09-10T12:00:00.000Z');
		const other = await sponsoredAt('2026-09-10T12:00:00.000Z');

		const [low, high] = [one.paymentId, other.paymentId].sort();
		expect(await pagesOf(EPOCH, 1)).toEqual([[low], [high]]);
	});
});
