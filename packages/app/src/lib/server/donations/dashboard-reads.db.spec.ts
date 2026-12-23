import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../db/client';
import { readFormNames } from '../forms/queries';
import {
	listDonations,
	RECENT_GIFT_LIMIT,
	readGiftCollectedTimesWithin,
	readRecentGifts
} from './queries';
import { client, first, run, stmt } from '$lib/server/db/database.testing';

// the three reads only the dashboard makes, at the SQL layer, over a real database.
//
// `readRecentGifts` narrows in SQL (`completedGift` in ./queries.ts) what `projectStatus` decides in
// TypeScript, so its describe states every refund and dispute shape once and holds the two to the
// same answer: the gifts list's status says `completed` exactly where the recent list has the gift.
// that table catches SQL too narrow only: `readRecentGifts` re-filters on `completed`, so a row the
// SQL wrongly lets through is dropped there, and the tests below that put more than
// `RECENT_GIFT_LIMIT` newer non-completed gifts ahead of the completed ones are what pin SQL too wide.
// the route's own spec (routes/_app.admin._index.db.spec.ts) composes these reads with a clock;
// the window edges and the name lookup are pinned here, where an instant is a literal.
//
// fixtures are written past drizzle, as ./queries.db.spec.ts does: the reads under test are not
// the ones that write the rows.

let db: Db;
let revenueAccountId: string;

beforeAll(async () => {
	db = createDb(client);
	const row = await first<{ id: string }>(
		stmt(`select id from account where is_postable = 1 and code = '4110'`)
	);
	if (!row)
		throw new Error(
			'no 4110 account — has the chart of accounts in migrations/0000_initial_schema.sql moved?'
		);
	revenueAccountId = row.id;
});

beforeEach(async () => {
	// children first — every FK in this schema is `NO ACTION`.
	await run(stmt('delete from dispute'));
	await run(stmt('delete from payment'));
	await run(stmt('delete from donation'));
	await run(stmt('delete from contact'));
	await run(stmt('delete from page'));
	await run(stmt('delete from form'));
});

let sequence = 0;

/** an id in the shape the app mints, ordered by the counter so a case can rely on it. */
function nextId(): string {
	sequence += 1;
	return `019fb700-0000-7000-8000-${String(sequence).padStart(12, '0')}`;
}

const DONOR = nextId();

async function ensureDonor(): Promise<void> {
	await run(
		stmt(
			`insert or ignore into contact (id, kind, display_name, attributes, created_at, updated_at)
		 values (?, 'individual', 'Ada Okafor', '{}', 0, 0)`,
			DONOR
		)
	);
}

/** a form named `name`, and its id. */
async function form(name: string): Promise<string> {
	const id = nextId();
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
		                   suggested_amounts, allowed_origins, created_at, updated_at)
		 values (?, ?, 'live', ?, 'USD', 500, 1000000, '[]', '[]', 0, 0)`,
			id,
			name,
			revenueAccountId
		)
	);
	return id;
}

/** a gift of 10000 made at `receivedAt`, with no attempt on it yet. */
async function gift(receivedAt: number): Promise<string> {
	await ensureDonor();
	const id = nextId();
	await run(
		stmt(
			`insert into donation (id, contact_id, total_minor, currency, received_at, created_at)
		 values (?, ?, 10000, 'USD', ?, 0)`,
			id,
			DONOR,
			receivedAt
		)
	);
	return id;
}

type Status = 'pending' | 'succeeded' | 'failed' | 'cancelled';

/** one settlement attempt against a gift, and its id. */
async function attempt(
	donationId: string,
	direction: 'inbound' | 'refund',
	status: Status,
	occurredAt: number,
	amountMinor = 10_000
): Promise<string> {
	const id = nextId();
	await run(
		stmt(
			`insert into payment (id, donation_id, amount_minor, currency, direction, method, status, occurred_at, created_at)
		 values (?, ?, ?, 'USD', ?, 'card', ?, ?, 0)`,
			id,
			donationId,
			amountMinor,
			direction,
			status,
			occurredAt
		)
	);
	return id;
}

/** a dispute on one attempt: open, or closed with `outcome`. */
async function dispute(
	paymentId: string,
	outcome: 'won' | 'lost' | 'refunded' | null = null
): Promise<void> {
	await run(
		stmt(
			`insert into dispute (payment_id, outcome, closed_at, created_at, updated_at)
		 values (?, ?, ?, 0, 0)`,
			paymentId,
			outcome,
			outcome === null ? null : 1
		)
	);
}

/** a gift that completed: one succeeded inbound attempt at `at`, and its id. */
async function completed(at: number): Promise<string> {
	const id = await gift(at);
	await attempt(id, 'inbound', 'succeeded', at);
	return id;
}

describe('readRecentGifts lists every gift the gifts list calls completed, and no other', () => {
	// each shape is built on a gift with one succeeded inbound attempt of 10000, and names the
	// status `projectStatus` gives it; the recent list holds it only where that is `completed`.
	const shapes: readonly [
		name: string,
		status: string,
		build: (id: string, inbound: string) => Promise<void>
	][] = [
		['a gift with nothing against it', 'completed', async () => {}],
		[
			'a pending refund',
			'completed',
			async (id) => void (await attempt(id, 'refund', 'pending', 3_000))
		],
		[
			'a failed refund',
			'completed',
			async (id) => void (await attempt(id, 'refund', 'failed', 3_000))
		],
		[
			'a cancelled refund',
			'completed',
			async (id) => void (await attempt(id, 'refund', 'cancelled', 3_000))
		],
		[
			'a partial refund that succeeded',
			'partially_refunded',
			async (id) => void (await attempt(id, 'refund', 'succeeded', 3_000, 4_000))
		],
		[
			'a full refund that succeeded',
			'refunded',
			async (id) => void (await attempt(id, 'refund', 'succeeded', 3_000))
		],
		[
			'an open dispute with no withdrawal row',
			'disputed',
			async (_id, inbound) => dispute(inbound)
		],
		[
			'an open dispute and its succeeded withdrawal on the gift',
			'disputed',
			async (id, inbound) => {
				await attempt(id, 'refund', 'succeeded', 3_000);
				await dispute(inbound);
			}
		],
		[
			'an open dispute on the withdrawal row itself',
			'disputed',
			async (id) => dispute(await attempt(id, 'refund', 'succeeded', 3_000))
		],
		[
			'a won dispute whose withdrawal row was cancelled, as a win leaves it',
			'completed',
			async (id, inbound) => {
				await attempt(id, 'refund', 'cancelled', 3_000);
				await dispute(inbound, 'won');
			}
		],
		[
			'a won dispute that still carries its withdrawal as succeeded',
			'refunded',
			async (id, inbound) => {
				await attempt(id, 'refund', 'succeeded', 3_000);
				await dispute(inbound, 'won');
			}
		],
		[
			'a lost dispute and its withdrawal',
			'refunded',
			async (id, inbound) => {
				await attempt(id, 'refund', 'succeeded', 3_000);
				await dispute(inbound, 'lost');
			}
		],
		[
			'a dispute closed by the organisation’s own refund',
			'refunded',
			async (id, inbound) => {
				await attempt(id, 'refund', 'succeeded', 3_000);
				await dispute(inbound, 'refunded');
			}
		]
	];

	it.each(shapes)('%s reads as %s', async (_what, status, build) => {
		const id = await gift(2_000);
		const inbound = await attempt(id, 'inbound', 'succeeded', 2_000);
		await build(id, inbound);

		const listed = (await listDonations(db)).donations.find((row) => row.id === id);
		const recent = (await readRecentGifts(db)).map((row) => row.id);

		expect(listed?.status).toBe(status);
		expect(recent).toEqual(status === 'completed' ? [id] : []);
	});

	it('leaves out a gift whose inbound attempt never succeeded, however it ended', async () => {
		for (const status of ['pending', 'failed', 'cancelled'] as const) {
			await attempt(await gift(2_000), 'inbound', status, 2_000);
		}

		expect(await readRecentGifts(db)).toEqual([]);
	});
});

describe('readRecentGifts', () => {
	it('names the form a gift came through, and none for a gift in hand', async () => {
		const named = await form('Winter coat drive');
		const through = await completed(3_000);
		await run(stmt(`update donation set form_id = ? where id = ?`, named, through));
		await completed(2_000);

		const recent = await readRecentGifts(db);

		expect(recent.map((row) => row.formName)).toEqual(['Winter coat drive', null]);
	});

	it(`finds the ${RECENT_GIFT_LIMIT} completed gifts behind more than ${RECENT_GIFT_LIMIT} newer ones refunded in part or in full`, async () => {
		const older: string[] = [];
		for (let at = 1; at <= RECENT_GIFT_LIMIT; at++) older.push(await completed(at * 1_000));
		for (let i = 0; i < RECENT_GIFT_LIMIT + 1; i++) {
			const partly = await completed(100_000 + i);
			await attempt(partly, 'refund', 'succeeded', 100_000 + i, 2_500);
			const wholly = await completed(200_000 + i);
			await attempt(wholly, 'refund', 'succeeded', 200_000 + i);
		}

		const recent = await readRecentGifts(db);

		expect(recent.map((row) => row.id)).toEqual(older.toReversed());
	});

	it(`finds the ${RECENT_GIFT_LIMIT} completed gifts behind more than ${RECENT_GIFT_LIMIT} newer ones under an open dispute`, async () => {
		const older: string[] = [];
		for (let at = 1; at <= RECENT_GIFT_LIMIT; at++) older.push(await completed(at * 1_000));
		for (let i = 0; i < RECENT_GIFT_LIMIT + 1; i++) {
			const id = await gift(100_000 + i);
			await dispute(await attempt(id, 'inbound', 'succeeded', 100_000 + i));
		}

		expect((await readRecentGifts(db)).map((row) => row.id)).toEqual(older.toReversed());
	});

	it(`finds the ${RECENT_GIFT_LIMIT} completed gifts behind more than ${RECENT_GIFT_LIMIT} newer ones whose inbound attempt never succeeded`, async () => {
		const older: string[] = [];
		for (let at = 1; at <= RECENT_GIFT_LIMIT; at++) older.push(await completed(at * 1_000));
		const unsettled = ['pending', 'failed', 'cancelled'] as const;
		for (let i = 0; i < RECENT_GIFT_LIMIT + 1; i++) {
			await attempt(
				await gift(100_000 + i),
				'inbound',
				unsettled[i % unsettled.length] ?? 'pending',
				100_000 + i
			);
		}

		expect((await readRecentGifts(db)).map((row) => row.id)).toEqual(older.toReversed());
	});

	it(`finds the ${RECENT_GIFT_LIMIT} completed gifts behind more than ${RECENT_GIFT_LIMIT} newer ones whose open dispute sits on a refund row`, async () => {
		const older: string[] = [];
		for (let at = 1; at <= RECENT_GIFT_LIMIT; at++) older.push(await completed(at * 1_000));
		for (let i = 0; i < RECENT_GIFT_LIMIT + 1; i++) {
			const id = await completed(100_000 + i);
			// cancelled, so no succeeded refund excludes the gift: only the open dispute does
			await dispute(await attempt(id, 'refund', 'cancelled', 100_000 + i));
		}

		expect((await readRecentGifts(db)).map((row) => row.id)).toEqual(older.toReversed());
	});

	it(`lists only the newest ${RECENT_GIFT_LIMIT} of more completed gifts than that`, async () => {
		const ids: string[] = [];
		for (let at = 1; at <= RECENT_GIFT_LIMIT + 2; at++) ids.push(await completed(at * 1_000));

		expect((await readRecentGifts(db)).map((row) => row.id)).toEqual(ids.slice(2).toReversed());
	});

	it('breaks a tie on the day the gift was made by id, newest id first', async () => {
		const earlier = await completed(5_000);
		const later = await completed(5_000);

		expect((await readRecentGifts(db)).map((row) => row.id)).toEqual([later, earlier]);
	});
});

describe('readGiftCollectedTimesWithin', () => {
	const WINDOW = { from: new Date(10_000), before: new Date(20_000) };

	it('includes a gift collected exactly at from, and leaves out one at before', async () => {
		for (const at of [9_999, 10_000, 19_999, 20_000]) await completed(at);

		expect((await readGiftCollectedTimesWithin(db, WINDOW)).toSorted()).toEqual([10_000, 19_999]);
	});

	it('dates a gift by when its money first moved, not when it was made', async () => {
		const id = await gift(15_000);
		await attempt(id, 'inbound', 'succeeded', 12_000);

		expect(await readGiftCollectedTimesWithin(db, WINDOW)).toEqual([12_000]);
	});

	it('leaves out a gift first collected before the window whose retry fell inside it', async () => {
		const id = await gift(5_000);
		await attempt(id, 'inbound', 'succeeded', 5_000);
		await attempt(id, 'inbound', 'succeeded', 15_000);

		expect(await readGiftCollectedTimesWithin(db, WINDOW)).toEqual([]);
	});

	it('gives a gift with two succeeded attempts inside the window one value, the first', async () => {
		const id = await gift(11_000);
		await attempt(id, 'inbound', 'succeeded', 11_000);
		await attempt(id, 'inbound', 'succeeded', 18_000);

		expect(await readGiftCollectedTimesWithin(db, WINDOW)).toEqual([11_000]);
	});

	it('counts a refunded gift, which was collected, and a failed attempt before the success not at all', async () => {
		const id = await gift(11_000);
		await attempt(id, 'inbound', 'failed', 4_000);
		await attempt(id, 'inbound', 'succeeded', 11_000);
		await attempt(id, 'refund', 'succeeded', 12_000);

		expect(await readGiftCollectedTimesWithin(db, WINDOW)).toEqual([11_000]);
	});

	it('leaves out a gift that never collected', async () => {
		const id = await gift(15_000);
		await attempt(id, 'inbound', 'pending', 15_000);

		expect(await readGiftCollectedTimesWithin(db, WINDOW)).toEqual([]);
	});
});

describe('readFormNames', () => {
	it('is empty for a deployment with no form', async () => {
		expect(await readFormNames(db)).toEqual(new Map());
	});

	it('names every form, live, archived and a campaign page’s alike', async () => {
		const live = await form('Meal fund');
		const archived = await form('Spring appeal');
		await run(stmt(`update form set status = 'archived', archived_at = 0 where id = ?`, archived));
		const owned = await form('Campaign form');
		await run(
			stmt(
				`insert into page (id, type, name, slug, form_id, content, published, first_published_at, created_at, updated_at)
			 values (?, 'campaign', 'Campaign', 'campaign', ?, '{}', 1, 0, 0, 0)`,
				nextId(),
				owned
			)
		);

		expect(await readFormNames(db)).toEqual(
			new Map([
				[live, 'Meal fund'],
				[archived, 'Spring appeal'],
				[owned, 'Campaign form']
			])
		);
	});
});
