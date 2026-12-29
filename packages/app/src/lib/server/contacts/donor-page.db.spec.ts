import { uuidv7 } from 'uuidv7';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { client, first, run, stmt } from '$lib/server/db/database.testing';
import { postableId } from '../db/accounts';
import { createDb, type Db } from '../db/client';
import {
	contact,
	dispute,
	donation,
	payment,
	type PaymentMethod,
	type PaymentProviderName,
	recurringPlan
} from '../db/schema';
import { feeEntry } from '../donations/entries';
import { postingStatements } from '../ledger/posting';
import { readDonorPage } from './donor-page';

// one donor's figures, over a real database: what a refund, an unsettled attempt, the turn of a
// year and a yearly plan each do to them.

const NOW = new Date('2026-10-22T12:00:00Z');
const FORM_ID = '019fb300-0000-7000-8000-000000000001';

let db: Db;
let revenueAccountId: string;
let donorId: string;

beforeAll(async () => {
	db = createDb(client);
	const row = await first<{ id: string }>(
		stmt(`select id from account where is_postable = 1 and code = '4110'`)
	);
	if (!row) throw new Error('no 4110 account');
	revenueAccountId = row.id;
});

beforeEach(async () => {
	for (const table of ['dispute', 'payment', 'donation', 'recurring_plan', 'contact', 'form']) {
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
	donorId = await donor();
});

async function donor(over: Partial<typeof contact.$inferInsert> = {}): Promise<string> {
	const id = uuidv7();
	await db.insert(contact).values({ id, kind: 'individual', displayName: 'Ada Okafor', ...over });
	return id;
}

async function plan(over: Partial<typeof recurringPlan.$inferInsert> = {}): Promise<string> {
	const id = uuidv7();
	await db.insert(recurringPlan).values({
		id,
		contactId: donorId,
		formId: FORM_ID,
		amountMinor: 2_500,
		currency: 'USD',
		interval: 'monthly',
		status: 'active',
		provider: 'stripe',
		providerSubscriptionId: `sub_${id}`,
		providerCustomerId: `cus_${id}`,
		startedAt: new Date('2026-08-05T09:00:00Z'),
		endedAt: over.status === undefined || over.status === 'active' ? null : NOW,
		...over
	});
	return id;
}

type GiftOver = {
	at?: string;
	amount?: number;
	/** the fee the donor covered, held in `amount`. */
	cover?: number;
	refund?: number;
	/** the refund is what a dispute withdrew, and how the dispute stands. */
	dispute?: 'open' | 'lost';
	status?: 'succeeded' | 'pending' | 'failed';
	planId?: string;
	provider?: PaymentProviderName;
	method?: PaymentMethod;
	fee?: number;
	address?: {
		street: string | null;
		city: string | null;
		state: string | null;
		postalCode: string | null;
		country: string | null;
	};
};

async function gift(over: GiftOver = {}): Promise<string> {
	const { amount = 10_000, status = 'succeeded', provider = 'stripe', method = 'card' } = over;
	const at = new Date(over.at ?? '2026-10-02T09:00:00Z');
	const id = uuidv7();
	const paid = uuidv7();
	await db.insert(donation).values({
		id,
		contactId: donorId,
		totalMinor: amount,
		feeMinor: over.cover ?? 0,
		currency: 'USD',
		receivedAt: at,
		recurringId: over.planId ?? null,
		donorStreet: over.address?.street ?? null,
		donorCity: over.address?.city ?? null,
		donorState: over.address?.state ?? null,
		donorPostalCode: over.address?.postalCode ?? null,
		donorCountry: over.address?.country ?? null
	});
	const attempt = { donationId: id, currency: 'USD', method, provider, occurredAt: at } as const;
	const txn = (row: string) => (provider === 'manual' ? null : `txn_${row}`);
	await db.insert(payment).values({
		...attempt,
		id: paid,
		amountMinor: amount,
		direction: 'inbound',
		status,
		providerTxnId: txn(paid)
	});
	if (over.refund !== undefined) {
		const back = uuidv7();
		await db.insert(payment).values({
			...attempt,
			id: back,
			amountMinor: over.refund,
			direction: 'refund',
			status: 'succeeded',
			parentPaymentId: paid,
			providerTxnId: txn(back)
		});
		if (over.dispute !== undefined) {
			const closed = over.dispute === 'lost' ? { outcome: over.dispute, closedAt: at } : {};
			await db.insert(dispute).values({ paymentId: back, ...closed });
		}
	}
	const fee = feeEntry(
		{
			paymentId: paid,
			donationId: id,
			revenue: [{ accountId: postableId('donationsDeductible'), amountMinor: amount }]
		},
		{
			providerTxnId: `txn_${paid}`,
			status: 'succeeded',
			method,
			amountMinor: amount,
			currency: 'USD',
			feeMinor: over.fee ?? null,
			metadata: {},
			occurredAt: at,
			arrival: null
		}
	);
	if (fee !== null) {
		const [head, ...rest] = postingStatements(db, fee);
		if (head !== undefined) await db.batch([head, ...rest]);
	}
	return id;
}

async function page(now = NOW) {
	const read = await readDonorPage(db, donorId, now);
	if (read === null) throw new Error('the donor was not found');
	return read;
}

describe('who the page is about', () => {
	it('is nobody for an id the file does not hold, and for an archived contact', async () => {
		const archived = await donor({ archivedAt: NOW });

		expect(await readDonorPage(db, uuidv7(), NOW)).toBeNull();
		expect(await readDonorPage(db, archived, NOW)).toBeNull();
	});

	it('holds none of another donor’s plans, gifts or fees', async () => {
		await plan();
		await gift({ fee: 320 });
		donorId = await donor();

		const { plans, gifts, lifetime } = await page();

		expect({ plans, gifts, lifetime }).toEqual({
			plans: [],
			gifts: [],
			lifetime: { gifts: 0, totalMinor: 0, since: null }
		});
	});
});

describe('the lifetime figures', () => {
	it('leave a fully refunded gift out of both and count a partly refunded one at what is left', async () => {
		await gift({ amount: 10_000, at: '2026-05-04T09:00:00Z' });
		await gift({ amount: 8_000, refund: 8_000, at: '2025-01-04T09:00:00Z' });
		await gift({ amount: 5_000, refund: 2_000, at: '2026-06-04T09:00:00Z' });

		expect((await page()).lifetime).toEqual({
			gifts: 2,
			totalMinor: 13_000,
			since: new Date('2026-05-04T09:00:00Z')
		});
	});

	it('count nothing for an attempt that is pending or failed', async () => {
		await gift({ status: 'pending' });
		await gift({ status: 'failed' });

		const { lifetime, gifts } = await page();

		expect(lifetime).toEqual({ gifts: 0, totalMinor: 0, since: null });
		expect(gifts).toEqual([]);
	});

	it('run from a plan that started before the first gift', async () => {
		await plan({ startedAt: new Date('2025-05-31T23:30:00Z') });
		await gift({ at: '2026-02-02T09:00:00Z' });

		expect((await page()).lifetime.since).toEqual(new Date('2025-05-31T23:30:00Z'));
	});
});

describe('the gifts', () => {
	it('come newest first, a refunded one whole and a partly refunded one at what is left', async () => {
		const older = await gift({ amount: 8_000, refund: 8_000, at: '2026-03-01T09:00:00Z' });
		const newer = await gift({ amount: 5_000, refund: 2_000, at: '2026-04-01T09:00:00Z' });

		expect(
			(await page()).gifts.map(({ id, amountMinor, refunded }) => ({ id, amountMinor, refunded }))
		).toEqual([
			{ id: newer, amountMinor: 3_000, refunded: false },
			{ id: older, amountMinor: 8_000, refunded: true }
		]);
	});

	it('leave out the fee the donor covered, a refund’s share of it too, and net what was paid', async () => {
		const covered = { amount: 10_300, cover: 300, fee: 330 } as const;
		const whole = await gift({ ...covered, at: '2026-04-03T09:00:00Z' });
		const half = await gift({ ...covered, refund: 5_150, at: '2026-04-02T09:00:00Z' });
		const none = await gift({ ...covered, refund: 10_300, at: '2026-04-01T09:00:00Z' });

		const { gifts, lifetime } = await page();

		expect(gifts.map(({ id, amountMinor, netMinor }) => ({ id, amountMinor, netMinor }))).toEqual([
			{ id: whole, amountMinor: 10_000, netMinor: 9_970 },
			{ id: half, amountMinor: 5_000, netMinor: 4_820 },
			{ id: none, amountMinor: 10_000, netMinor: 9_970 }
		]);
		expect(lifetime).toMatchObject({ gifts: 2, totalMinor: 15_000 });
	});

	it('are refunded by a dispute only once it is lost, and hold none of what it withdrew until then', async () => {
		const lost = await gift({ refund: 10_000, dispute: 'lost', at: '2026-04-01T09:00:00Z' });
		const open = await gift({ refund: 10_000, dispute: 'open', at: '2026-05-01T09:00:00Z' });

		const { gifts, lifetime } = await page();

		expect(gifts.map(({ id, amountMinor, refunded }) => ({ id, amountMinor, refunded }))).toEqual([
			{ id: open, amountMinor: 0, refunded: false },
			{ id: lost, amountMinor: 10_000, refunded: true }
		]);
		expect(lifetime).toMatchObject({ gifts: 1, totalMinor: 0 });
	});

	it('carry the fee the books hold, none for money in hand, and no figure where a processor’s is unknown', async () => {
		const charged = await gift({ fee: 320 });
		const byHand = await gift({ provider: 'manual', method: 'check' });
		const unsaid = await gift({ provider: 'paypal' });

		const fees = new Map((await page()).gifts.map((each) => [each.id, each.feeMinor]));

		expect(fees.get(charged)).toBe(320);
		expect(fees.get(byHand)).toBe(0);
		expect(fees.get(unsaid)).toBeNull();
	});

	it('are numbered within their own plan from the oldest, a refunded payment included', async () => {
		const [one, other] = [await plan(), await plan()];
		const ids = [
			await gift({ planId: one, at: '2026-08-05T09:00:00Z', refund: 10_000 }),
			await gift({ planId: other, at: '2026-08-06T09:00:00Z' }),
			await gift({ planId: one, at: '2026-09-05T09:00:00Z' }),
			await gift({ at: '2026-09-06T09:00:00Z' })
		];

		const numbers = new Map((await page()).gifts.map((each) => [each.id, each.paymentNumber]));

		expect(ids.map((id) => numbers.get(id))).toEqual([1, 1, 2, null]);
	});
});

describe('the year of a plan', () => {
	const pendingOf = (months: readonly { pendingMinor: number }[]) =>
		months.map((month) => month.pendingMinor);

	it('bills what each month brought in and waits on the rest of the year', async () => {
		const id = await plan();
		await gift({ planId: id, amount: 2_500, at: '2026-08-05T09:00:00Z' });
		await gift({ planId: id, amount: 2_500, refund: 1_000, at: '2026-09-05T09:00:00Z' });

		const { year } = await page();

		expect(year.months.map((month) => month.billedMinor)).toEqual([
			0, 0, 0, 0, 0, 0, 0, 2_500, 1_500, 0, 0, 0
		]);
		expect(pendingOf(year.months)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 2_500, 2_500, 2_500]);
		expect(year.pendingMonthMinor).toBe(2_500);
		expect(year.pendingYearMinor).toBe(7_500);
	});

	it.each([
		['part', 1_000, 1_500],
		['all', 2_500, 0]
	])(
		'waits on nothing more in a month the plan was charged in, when %s of it went back',
		async (_what, refund, billedMinor) => {
			const id = await plan();
			await gift({ planId: id, amount: 2_500, refund });

			const { year } = await page();

			expect(year.months[9]).toEqual({ billedMinor, pendingMinor: 0, cancelledMinor: 0 });
			expect(year.pendingMonthMinor).toBe(0);
			expect(year.pendingYearMinor).toBe(5_000);
		}
	);

	it('waits on a yearly plan in the month of its next charge alone, and not at all past the year', async () => {
		const yearly = { interval: 'yearly', amountMinor: 10_000 } as const;
		await plan({ ...yearly, nextChargeAt: new Date('2026-11-02T09:00:00Z') });
		await plan({ ...yearly, nextChargeAt: new Date('2027-11-05T09:00:00Z') });

		const { year } = await page();

		expect(pendingOf(year.months)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10_000, 0]);
		expect(year.pendingMonthMinor).toBe(0);
		expect(year.pendingYearMinor).toBe(10_000);
	});

	it('turns at the UTC year: December’s last instant is not January’s, and only the month left waits', async () => {
		const id = await plan();
		await gift({ planId: id, amount: 2_500, at: '2026-12-31T23:59:59Z' });
		await gift({ planId: id, amount: 2_600, at: '2027-01-01T00:00:00Z' });

		const december = (await page(new Date('2026-12-31T23:59:59Z'))).year;
		const january = (await page(new Date('2027-01-01T00:00:00Z'))).year;

		expect(december.months[11]).toEqual({ billedMinor: 2_500, pendingMinor: 0, cancelledMinor: 0 });
		expect(december.pendingYearMinor).toBe(0);
		expect(january.months[0]?.billedMinor).toBe(2_600);
		expect(january.months[11]?.billedMinor).toBe(0);
		expect(january.pendingYearMinor).toBe(11 * 2_500);
	});

	it('tells a plan whose payment failed from one that was stopped', async () => {
		const failed = await plan({ status: 'lapsed' });
		await plan({ status: 'cancelled' });

		const { plans } = await page();

		expect(plans.filter((each) => each.failed).map((each) => each.id)).toEqual([failed]);
		expect(plans.some((each) => each.active)).toBe(false);
	});

	it('states what plans stopped this month would have charged in it, and nothing of older ones', async () => {
		await plan({ status: 'cancelled' });
		await plan({ status: 'lapsed', amountMinor: 1_000 });
		await plan({ status: 'cancelled', endedAt: new Date('2026-09-30T23:59:59Z') });
		await plan({ status: 'cancelled', endedAt: new Date('2025-10-22T12:00:00Z') });
		const charged = await plan({ status: 'cancelled', amountMinor: 4_000 });
		await gift({ planId: charged, amount: 4_000 });

		const { year } = await page();

		expect(year.months[9]?.billedMinor).toBe(4_000);
		expect(year.months.map((month) => month.cancelledMinor)).toEqual([
			0, 0, 0, 0, 0, 0, 0, 0, 0, 3_500, 0, 0
		]);
		expect(pendingOf(year.months)).toEqual(Array(12).fill(0));
	});

	it('states a yearly plan stopped this month as cancelled only where this is the month it charges in', async () => {
		const stopped = { interval: 'yearly', amountMinor: 10_000, status: 'cancelled' } as const;
		await plan({ ...stopped, startedAt: new Date('2025-10-30T09:00:00Z') });
		await plan({ ...stopped, startedAt: new Date('2025-03-02T09:00:00Z') });

		expect((await page()).year.months[9]?.cancelledMinor).toBe(10_000);
	});

	it('returns the address from the most recent settled gift that has one, or null when none do', async () => {
		expect((await page()).contact.address).toBeNull();

		await gift({
			at: '2026-08-01T09:00:00Z',
			address: {
				street: '10 First St',
				city: 'Austin',
				state: 'TX',
				postalCode: '78701',
				country: 'United States'
			}
		});
		await gift({ at: '2026-09-01T09:00:00Z' });
		await gift({
			at: '2026-10-01T09:00:00Z',
			status: 'pending',
			address: {
				street: '99 Pending Rd',
				city: 'Dallas',
				state: 'TX',
				postalCode: '75201',
				country: 'United States'
			}
		});
		expect((await page()).contact.address).toBe('10 First St, Austin, TX 78701, United States');

		await gift({
			at: '2026-09-15T09:00:00Z',
			address: {
				street: '20 Newer Ave',
				city: 'Houston',
				state: 'TX',
				postalCode: '77001',
				country: 'United States'
			}
		});
		expect((await page()).contact.address).toBe('20 Newer Ave, Houston, TX 77001, United States');
	});
});
