import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RecurringPlanStatus } from '$lib/recurring/statuses';
import { createDb, type Db } from '../db/client';
import { createDestination } from '../webhooks/destinations';
import {
	readActiveRecurringCount,
	readRecurringPlan,
	readRecurringPlanOfGift,
	stopRecurringPlan
} from './queries';
import { all, client, first, run, stmt } from '$lib/server/db/database.testing';

// a real database, over the committed migrations — so the check constraints and the
// `recurring_plan_ended_at_check` these rows have to satisfy are the deployed ones.

let db: Db;
let revenueAccountId: string;

const FORM_ID = 'frm_recurringqueries1';
const DONOR_ID = '019fb400-0000-7000-8000-000000000001';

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
	for (const table of ['gift_match', 'donation', 'recurring_plan', 'contact', 'form']) {
		await run(stmt(`delete from ${table}`));
	}
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
		                   suggested_amounts, allowed_origins, created_at, updated_at)
		 values (?, 'General Fund', 'live', ?, 'USD', 500, 1000000, '[]', '[]', 0, 0)`,
			FORM_ID,
			revenueAccountId
		)
	);
	await run(
		stmt(
			`insert into contact (id, kind, display_name, primary_email, created_at, updated_at)
		 values (?, 'individual', 'Ada Okafor', 'ada@example.org', 0, 0)`,
			DONOR_ID
		)
	);
});

let minted = 0;

/**
 * one commitment, written past drizzle: what these reads take is columns, and a fixture going
 * through the query that reads them would be testing itself.
 *
 * `ended_at` follows `status` rather than being asked for, because `recurring_plan_ended_at_check`
 * refuses the two disagreeing — a fixture able to spell that state is one that fails at insert
 * with nothing about the read under test.
 */
async function plan(
	over: {
		id?: string;
		contactId?: string;
		status?: RecurringPlanStatus;
		amountMinor?: number;
		interval?: 'monthly' | 'yearly';
		startedAt?: number;
		nextChargeAt?: number | null;
	} = {}
): Promise<string> {
	minted += 1;
	const {
		id = `019fb400-0000-7000-8000-${String(minted).padStart(12, '0')}`,
		contactId = DONOR_ID,
		status = 'active',
		amountMinor = 2500,
		interval = 'monthly',
		startedAt = Date.UTC(2026, 5, 1),
		nextChargeAt = Date.UTC(2026, 8, 4)
	} = over;
	await run(
		stmt(
			`insert into recurring_plan (id, contact_id, form_id, amount_minor, currency, interval,
		                             status, provider, provider_subscription_id,
		                             provider_customer_id, started_at, next_charge_at, ended_at,
		                             created_at, updated_at)
		 values (?, ?, ?, ?, 'USD', ?, ?, 'stripe', ?, ?, ?, ?, ?, 0, 0)`,
			id,
			contactId,
			FORM_ID,
			amountMinor,
			interval,
			status,
			`sub_${id}`,
			`cus_${id}`,
			startedAt,
			nextChargeAt,
			status === 'active' ? null : Date.UTC(2026, 6, 1)
		)
	);
	return id;
}

describe('readRecurringPlan', () => {
	it('reads the one commitment, with what the detail screen and the stop both need', async () => {
		// the subscription id is on this row because the stop names it, the processor because the
		// stop picks the adapter to cancel with off it, and the form id because the screen links to
		// the form rather than to the fund — the fund is read off the form at the moment each charge
		// settles, so a fund stated here would be today's answer over a series whose earlier charges
		// posted somewhere else.
		const id = await plan();
		expect(await readRecurringPlan(db, id)).toEqual({
			id,
			contactId: DONOR_ID,
			formId: FORM_ID,
			amountMinor: 2500,
			currency: 'USD',
			interval: 'monthly',
			status: 'active',
			provider: 'stripe',
			providerSubscriptionId: `sub_${id}`,
			startedAt: new Date(Date.UTC(2026, 5, 1)),
			nextChargeAt: new Date(Date.UTC(2026, 8, 4)),
			endedAt: null,
			donorName: null
		});
	});

	it('answers null for an id no commitment carries rather than throwing', async () => {
		expect(await readRecurringPlan(db, crypto.randomUUID())).toBeNull();
	});

	it('reads a stopped commitment, and says when it stopped', async () => {
		// a stopped commitment is a record rather than a 404: the screen it renders is the one a
		// staff member opens to check that the thing they were asked to stop is stopped.
		const id = await plan({ status: 'cancelled' });
		const record = await readRecurringPlan(db, id);
		expect(record?.status).toBe('cancelled');
		expect(record?.endedAt).toEqual(new Date(Date.UTC(2026, 6, 1)));
	});

	it('reads the opening gift’s donor name by earliest received_at', async () => {
		const id = await plan();
		await run(
			stmt(
				`insert into donation (id, contact_id, recurring_id, total_minor, currency, received_at, donor_name, created_at)
			 values ('019fb400-0000-7000-8000-100000000001', ?, ?, 2500, 'USD', ?, 'Carol Smith', 0),
			        ('019fb400-0000-7000-8000-100000000002', ?, ?, 2500, 'USD', ?, 'Bob Smith', 0)`,
				DONOR_ID,
				id,
				Date.UTC(2026, 6, 1),
				DONOR_ID,
				id,
				Date.UTC(2026, 5, 1)
			)
		);

		expect((await readRecurringPlan(db, id))?.donorName).toBe('Bob Smith');
	});

	it('breaks an opening-date tie by donation id', async () => {
		const id = await plan();
		const sameDate = Date.UTC(2026, 5, 1);
		// insert the higher id first so rowid order opposes id order.
		await run(
			stmt(
				`insert into donation (id, contact_id, recurring_id, total_minor, currency, received_at, donor_name, created_at)
			 values ('019fb400-0000-7000-8000-200000000002', ?, ?, 2500, 'USD', ?, 'Carol Smith', 0),
			        ('019fb400-0000-7000-8000-200000000001', ?, ?, 2500, 'USD', ?, 'Bob Smith', 0)`,
				DONOR_ID,
				id,
				sameDate,
				DONOR_ID,
				id,
				sameDate
			)
		);

		expect((await readRecurringPlan(db, id))?.donorName).toBe('Bob Smith');
	});
});

describe('readRecurringPlanOfGift', () => {
	it('reads the commitment and its opening gift’s donor name from any charge in the series', async () => {
		const id = await plan();
		const openingId = '019fb400-0000-7000-8000-300000000001';
		const renewalId = '019fb400-0000-7000-8000-300000000002';
		await run(
			stmt(
				`insert into donation (id, contact_id, recurring_id, total_minor, currency, received_at, donor_name, created_at)
			 values (?, ?, ?, 2500, 'USD', ?, 'Bob Smith', 0),
			        (?, ?, ?, 2500, 'USD', ?, 'Carol Smith', 0)`,
				openingId,
				DONOR_ID,
				id,
				Date.UTC(2026, 5, 1),
				renewalId,
				DONOR_ID,
				id,
				Date.UTC(2026, 6, 1)
			)
		);

		expect(await readRecurringPlanOfGift(db, renewalId)).toMatchObject({
			id,
			donorName: 'Bob Smith'
		});
	});

	it('answers null for a one-time gift with no recurring commitment', async () => {
		const oneTimeId = '019fb400-0000-7000-8000-300000000003';
		await run(
			stmt(
				`insert into donation (id, contact_id, recurring_id, total_minor, currency, received_at, donor_name, created_at)
			 values (?, ?, null, 2500, 'USD', ?, 'Bob Smith', 0)`,
				oneTimeId,
				DONOR_ID,
				Date.UTC(2026, 5, 1)
			)
		);

		expect(await readRecurringPlanOfGift(db, oneTimeId)).toBeNull();
	});
});

describe('stopRecurringPlan', () => {
	it('marks an active commitment stopped, dated, and expecting nothing further', async () => {
		const id = await plan();
		const endedAt = new Date(Date.UTC(2026, 7, 10, 9, 30));
		expect(await stopRecurringPlan(db, id, endedAt)).toBe(true);
		const record = await readRecurringPlan(db, id);
		expect(record?.status).toBe('cancelled');
		expect(record?.endedAt).toEqual(endedAt);
		// cleared, because null means "none expected" and a date left behind would be this
		// deployment saying a stopped commitment is due to charge.
		expect(record?.nextChargeAt).toBeNull();
	});

	it('stops a payment-failed commitment and keeps the date collection really ended', async () => {
		// `ended_at` means when collection ended, which for a lapsed commitment is when the rail
		// gave up rather than when a person pressed the button. overwriting it would lose the only
		// record of that, and the row label says `Stopped collecting` for exactly this reason.
		const id = await plan({ status: 'lapsed' });
		const lapsedOn = (await readRecurringPlan(db, id))?.endedAt;
		expect(await stopRecurringPlan(db, id, new Date(Date.UTC(2026, 7, 10)))).toBe(true);
		const record = await readRecurringPlan(db, id);
		expect(record?.status).toBe('cancelled');
		expect(record?.endedAt).toEqual(lapsedOn);
	});

	it('writes nothing over a commitment that is already stopped, and says so', async () => {
		// a double press or a stale tab. refusing it is what keeps `ended_at` from being
		// overwritten — the same reason `archiveForm` refuses a form that is already archived.
		const id = await plan({ status: 'cancelled' });
		const before = await readRecurringPlan(db, id);
		expect(await stopRecurringPlan(db, id, new Date(Date.UTC(2026, 7, 10)))).toBe(false);
		expect(await readRecurringPlan(db, id)).toEqual(before);
	});

	it('answers false for an id no commitment carries', async () => {
		expect(await stopRecurringPlan(db, crypto.randomUUID(), new Date())).toBe(false);
	});

	describe('what it owes a destination listening for a recurring gift ended', () => {
		beforeEach(async () => {
			await createDestination(db, {
				url: 'https://crm.example.org/recurring',
				events: ['recurring_gift.ended', 'recurring_gift.updated']
			});
		});

		afterEach(async () => {
			for (const table of [
				'webhook_delivery',
				'webhook_destination_event',
				'webhook_destination'
			]) {
				await run(stmt(`delete from ${table}`));
			}
		});

		async function owed() {
			const results = await all<{ event: string; subject_id: string }>(
				stmt('select event, subject_id from webhook_delivery')
			);
			return results;
		}

		// a lapsed commitment has already ended once; stopping it moves `payment_failed` to `stopped`.
		it.each([
			['active', 'recurring_gift.ended'],
			['lapsed', 'recurring_gift.updated']
		] as const)(
			'owes stopping a commitment that is %s as one %s, about that change',
			async (status, event) => {
				const id = await plan({ status });

				expect(await stopRecurringPlan(db, id, new Date(Date.UTC(2026, 7, 10)))).toBe(true);

				expect(await owed()).toEqual([
					{ event, subject_id: expect.stringMatching(`^${id}:\\d+$`) }
				]);
			}
		);

		it('owes a second stop nothing', async () => {
			const id = await plan();
			await stopRecurringPlan(db, id, new Date(Date.UTC(2026, 7, 10)));

			expect(await stopRecurringPlan(db, id, new Date(Date.UTC(2026, 7, 11)))).toBe(false);

			expect(await owed()).toHaveLength(1);
		});
	});
});

describe('readActiveRecurringCount', () => {
	it('counts the commitments still collecting and no others', async () => {
		// `active` and nothing else. a cancelled or lapsed commitment is one that is not collecting
		// now, so a dashboard counting either would state a figure for money that is not coming.
		await plan({ status: 'active' });
		await plan({ status: 'active' });
		await plan({ status: 'cancelled' });
		await plan({ status: 'lapsed' });

		expect(await readActiveRecurringCount(db)).toBe(2);
	});

	it('reads a deployment holding none as nought', async () => {
		// a `count()` over no rows is zero rather than null, and the figure a screen states is a
		// nought rather than a blank.
		expect(await readActiveRecurringCount(db)).toBe(0);
	});
});
