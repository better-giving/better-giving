import { uuidv7 } from 'uuidv7';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SortDir, SubscriberSort } from '$lib/contacts/sorts';
import { client, first, run, stmt } from '$lib/server/db/database.testing';
import { createDb, type Db } from '../db/client';
import { contact, donation, payment, recurringPlan } from '../db/schema';
import { CONTACT_LIST_LIMIT, parseContactCursor } from './queries';
import { readSubscribers } from './subscribers';

// the subscribers list over a real database: who is on it, what each donor's plans billed and have
// still to collect, and what every plan comes to in a month.

const NOW = new Date('2026-10-22T12:00:00Z');
const FORM_ID = '019fb300-0000-7000-8000-000000000001';

let db: Db;

beforeAll(async () => {
	db = createDb(client);
	const account = await first<{ id: string }>(
		stmt(`select id from account where is_postable = 1 and code = '4110'`)
	);
	if (!account) throw new Error('no 4110 account');
	await run(stmt('delete from form'));
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
		                   suggested_amounts, allowed_origins, created_at, updated_at)
		 values (?, 'General Fund', 'live', ?, 'USD', 500, 1000000, '[]', '[]', 0, 0)`,
			FORM_ID,
			account.id
		)
	);
});

beforeEach(async () => {
	for (const table of ['payment', 'donation', 'recurring_plan', 'contact']) {
		await run(stmt(`delete from ${table}`));
	}
});

async function donor(displayName: string, archivedAt: Date | null = null): Promise<string> {
	const id = uuidv7();
	await db.insert(contact).values({ id, kind: 'individual', displayName, archivedAt });
	return id;
}

type PlanOver = Partial<typeof recurringPlan.$inferInsert>;

async function plan(contactId: string, over: PlanOver = {}): Promise<string> {
	const id = uuidv7();
	await db.insert(recurringPlan).values({
		id,
		contactId,
		formId: FORM_ID,
		amountMinor: 2_500,
		currency: 'USD',
		interval: 'monthly',
		status: over.endedAt == null ? 'active' : 'cancelled',
		provider: 'stripe',
		providerSubscriptionId: `sub_${id}`,
		providerCustomerId: `cus_${id}`,
		startedAt: new Date('2026-08-05T09:00:00Z'),
		...over
	});
	return id;
}

/** a payment of `planId`, or a one-time gift where it is null. */
async function paid(
	contactId: string,
	planId: string | null,
	amountMinor: number,
	{
		at = '2026-10-05T09:00:00Z',
		refund = 0,
		cover = 0,
		status = 'succeeded'
	}: { at?: string; refund?: number; cover?: number; status?: 'succeeded' | 'failed' } = {}
) {
	const id = uuidv7();
	const when = new Date(at);
	await db.insert(donation).values({
		id,
		contactId,
		totalMinor: amountMinor,
		feeMinor: cover,
		currency: 'USD',
		receivedAt: when,
		recurringId: planId
	});
	const attempt = {
		donationId: id,
		currency: 'USD',
		method: 'card',
		provider: 'stripe',
		status,
		occurredAt: when
	} as const;
	const inbound = uuidv7();
	await db.insert(payment).values({
		...attempt,
		id: inbound,
		amountMinor,
		direction: 'inbound',
		providerTxnId: `txn_${inbound}`
	});
	if (refund > 0) {
		const back = uuidv7();
		await db.insert(payment).values({
			...attempt,
			id: back,
			amountMinor: refund,
			direction: 'refund',
			parentPaymentId: inbound,
			providerTxnId: `txn_${back}`
		});
	}
}

const read = (sort: SubscriberSort = 'billedMonth', dir: SortDir = 'desc', after?: string | null) =>
	readSubscribers(db, { sort, dir }, NOW, after == null ? null : parseContactCursor(after, sort));

describe('who is on the list', () => {
	it('is each donor who ever had a plan, once, a stopped plan’s included', async () => {
		const ada = await donor('Ada Okafor');
		await plan(ada);
		await plan(ada, { endedAt: new Date('2026-09-01T00:00:00Z') });
		await plan(await donor('Ben Cruz'), { endedAt: new Date('2026-09-01T00:00:00Z') });
		await paid(await donor('One off'), null, 5_000);
		await plan(await donor('Archived', NOW));

		const { subscribers, count } = await read('name', 'asc');

		expect(subscribers.map((row) => [row.displayName, row.active])).toEqual([
			['Ada Okafor', true],
			['Ben Cruz', false]
		]);
		expect(count).toBe(2);
	});
});

describe('a donor’s figures', () => {
	it('take what this month’s payments kept off what is pending, over all their plans', async () => {
		const ada = await donor('Ada Okafor');
		const collected = await plan(ada, { amountMinor: 5_000 });
		await paid(ada, collected, 5_000, { refund: 1_000 });
		await paid(ada, collected, 5_000, { at: '2026-09-05T09:00:00Z' });
		await paid(ada, null, 9_000);
		await plan(ada, { amountMinor: 1_000 });

		const { subscribers, totals } = await read();

		const figures = { billedMonth: 4_000, pendingMonth: 1_000, pendingYear: 13_000 };
		expect(subscribers).toEqual([expect.objectContaining(figures)]);
		expect(totals).toEqual(figures);
	});

	it('bill what a payment gave, without the fee the donor covered', async () => {
		const ada = await donor('Ada Okafor');
		await paid(ada, await plan(ada, { amountMinor: 2_600 }), 2_600, { cover: 100 });

		expect((await read()).totals.billedMonth).toBe(2_500);
	});

	it('bill only the kept share of a covered fee on a payment refunded in part', async () => {
		const ada = await donor('Ada Okafor');
		const covered = await plan(ada, { amountMinor: 10_300 });
		await paid(ada, covered, 10_300, { cover: 300, refund: 4_994 });

		// 5,306 was kept, and 154.54 of the covered 300 with it.
		expect((await read()).totals.billedMonth).toBe(5_151);
	});

	it('hold a yearly plan’s whole amount in the month it charges, and nothing in a year it does not', async () => {
		const ada = await donor('Ada Okafor');
		for (const [amountMinor, nextChargeAt] of [
			[12_000, '2026-10-28T09:00:00Z'],
			[24_000, '2026-12-03T09:00:00Z'],
			[36_000, '2027-02-01T09:00:00Z']
		] as const) {
			await plan(ada, { amountMinor, interval: 'yearly', nextChargeAt: new Date(nextChargeAt) });
		}

		expect((await read()).subscribers).toEqual([
			expect.objectContaining({ pendingMonth: 12_000, pendingYear: 36_000 })
		]);
	});

	it('bill nothing on a payment refunded in full, whose month is still done', async () => {
		const ada = await donor('Ada Okafor');
		await paid(ada, await plan(ada), 2_500, { refund: 2_500 });

		expect((await read()).subscribers).toEqual([
			expect.objectContaining({ billedMonth: 0, pendingMonth: 0, pendingYear: 5_000 })
		]);
	});

	it('leave a charge that failed out of what was billed, and its amount still pending', async () => {
		const ada = await donor('Ada Okafor');
		await paid(ada, await plan(ada), 2_500, { status: 'failed' });

		expect((await read()).subscribers).toEqual([
			expect.objectContaining({ billedMonth: 0, pendingMonth: 2_500, pendingYear: 7_500 })
		]);
	});

	it.each([
		['cancelled', false],
		['lapsed', true]
	] as const)(
		'hold nothing pending on a %s plan, failed only where the charge did',
		async (status, failed) => {
			await plan(await donor('Ada Okafor'), { status, endedAt: NOW });

			expect((await read()).subscribers).toEqual([
				expect.objectContaining({ active: false, failed, pendingMonth: 0, pendingYear: 0 })
			]);
		}
	);

	it('names a failed plan beside one that still stands', async () => {
		const ada = await donor('Ada Okafor');
		await plan(ada);
		await plan(ada, { status: 'lapsed', endedAt: NOW });

		expect((await read()).subscribers).toEqual([
			expect.objectContaining({ active: true, failed: true })
		]);
	});
});

describe('the order and the next batch', () => {
	it.each([
		['billedMonth', 'desc'],
		['billedMonth', 'asc'],
		['name', 'asc'],
		['name', 'desc'],
		['pendingYear', 'desc']
	] as const)('reads every subscriber once by %s %s, ties and all', async (sort, dir) => {
		const amounts = [2_500, 2_500, 9_000];
		for (let i = 0; i < CONTACT_LIST_LIMIT + 4; i += 1) {
			const id = await donor(i % 2 === 0 ? 'ada okafor' : `Donor ${i}`);
			const own = await plan(id, { amountMinor: amounts[i % 3] ?? 0 });
			if (i % 4 === 0) await paid(id, own, 2_500);
		}

		const one = await read(sort, dir);
		const two = await read(sort, dir, one.next);

		expect(one.subscribers).toHaveLength(CONTACT_LIST_LIMIT);
		expect(two.next).toBeNull();
		const rows = [...one.subscribers, ...two.subscribers];
		expect(new Set(rows.map((row) => row.id)).size).toBe(CONTACT_LIST_LIMIT + 4);
		const key = (row: (typeof rows)[number]) =>
			sort === 'name' ? row.displayName.toLowerCase() : row[sort];
		for (const [index, row] of rows.slice(1).entries()) {
			const before = rows[index] as typeof row;
			if (key(before) === key(row)) expect(before.id > row.id).toBe(true);
			else expect(key(before) < key(row)).toBe(dir === 'asc');
		}
		expect(two.totals).toEqual(one.totals);
	});
});

describe('monthly recurring revenue', () => {
	it('is what the plans standing at each month’s end come to, a yearly one at a twelfth', async () => {
		const ada = await donor('Ada Okafor');
		await plan(ada, { startedAt: new Date('2020-01-01T00:00:00Z') });
		await plan(ada, {
			amountMinor: 12_000,
			interval: 'yearly',
			startedAt: new Date('2026-08-31T23:59:59Z')
		});
		await plan(ada, {
			startedAt: new Date('2026-07-01T00:00:00Z'),
			endedAt: new Date('2026-09-01T00:00:00Z')
		});

		expect((await read()).mrr).toEqual({
			points: [...Array(8).fill(2_500), 5_000, 6_000, 3_500, 3_500],
			fresh: { count: 0, minor: 0 },
			cancelled: { count: 0, minor: 0 }
		});
	});

	it('counts the plans that began and ended this month, one that did both in each', async () => {
		const ada = await donor('Ada Okafor');
		const began = new Date('2026-10-01T00:00:00Z');
		await plan(ada, { startedAt: began });
		await plan(ada, { startedAt: began, endedAt: NOW, amountMinor: 1_000 });
		await plan(ada, { endedAt: NOW, amountMinor: 24_000, interval: 'yearly' });

		const { mrr } = await read();

		expect(mrr.points.at(-1)).toBe(2_500);
		expect(mrr.fresh).toEqual({ count: 2, minor: 3_500 });
		expect(mrr.cancelled).toEqual({ count: 2, minor: 3_000 });
	});
});
