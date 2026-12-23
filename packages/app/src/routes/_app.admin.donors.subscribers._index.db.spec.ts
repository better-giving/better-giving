import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTACT_LIST_LIMIT } from '$lib/server/contacts/queries';
import { client, first, run, stmt } from '$lib/server/db/database.testing';
import { createDb } from '$lib/server/db/client';
import { donation, payment } from '$lib/server/db/schema';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import { signInAsDeployer } from '../staff-session.testing';
import { finishSetup } from '../webhook-routes.testing';
import * as layout from './_app';
import * as subscribers from './_app.admin.donors.subscribers._index';
import * as more from './_app.admin.donors.subscribers.more';

// what crosses to the subscribers screen, and in what form: the figures themselves are pinned in
// $lib/server/contacts/subscribers.db.spec.ts. the chain is mounted, as next door in
// ./_app.admin.donors._index.db.spec.ts, so the session gate runs.

const ORIGIN = 'https://give.example';
const PASSWORD = 'a-long-enough-password';
const LIST = '/admin/donors/subscribers';
const FORM_ID = '019fb300-0000-7000-8000-000000000001';

let request: RouteRequester;
let requestMore: RouteRequester;
let session: string;

beforeAll(async () => {
	const db = createDb(client);
	const env = await finishSetup(PASSWORD);
	const mounted = (path: string, module: object): RouteRequester => {
		const routes = mountRoutes([
			{ path: undefined, module: layout },
			{ path, module }
		]);
		return (incoming, options) => routes(incoming, { env, ...options });
	};
	request = mounted('admin/donors/subscribers', subscribers);
	requestMore = mounted('admin/donors/subscribers/more', more);
	session = await signInAsDeployer(db, { env, password: PASSWORD, origin: ORIGIN });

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

// this month and this year are the clock's: June, so that the month and the year differ.
const NOW = new Date('2026-06-15T12:00:00Z');

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(NOW);
});

afterEach(() => {
	vi.useRealTimers();
});

let sequence = 0;

const nextId = () => {
	sequence += 1;
	return `019fb500-0000-7000-8000-${String(sequence).padStart(12, '0')}`;
};

/** a donor with one monthly plan, begun at `startedAt` and stopped at `endedAt`. */
async function subscriber(name: string, plan: Partial<Plan> = {}): Promise<string> {
	const id = nextId();
	await run(
		stmt(
			`insert into contact (id, kind, display_name, attributes, created_at, updated_at)
		 values (?, 'individual', ?, '{}', 0, 0)`,
			id,
			name
		)
	);
	await planOf(id, plan);
	return id;
}

type Plan = { amountMinor: number; startedAt: number; endedAt: number | null };

async function planOf(
	contactId: string,
	{ amountMinor = 250_000, startedAt = 0, endedAt = null }: Partial<Plan> = {}
): Promise<string> {
	const plan = nextId();
	await run(
		stmt(
			`insert into recurring_plan (id, contact_id, form_id, amount_minor, currency, interval,
		                             status, provider, provider_subscription_id,
		                             provider_customer_id, started_at, ended_at, created_at, updated_at)
		 values (?, ?, ?, ?, 'USD', 'monthly', ?, 'stripe', ?, ?, ?, ?, 0, 0)`,
			plan,
			contactId,
			FORM_ID,
			amountMinor,
			endedAt === null ? 'active' : 'cancelled',
			`sub_${plan}`,
			`cus_${plan}`,
			startedAt,
			endedAt
		)
	);
	return plan;
}

/** a settled payment of `recurringId`, received now. */
async function paid(contactId: string, recurringId: string, amountMinor: number): Promise<void> {
	const db = createDb(client);
	const donationId = nextId();
	await db.insert(donation).values({
		id: donationId,
		contactId,
		totalMinor: amountMinor,
		currency: 'USD',
		receivedAt: NOW,
		recurringId
	});
	await db.insert(payment).values({
		donationId,
		amountMinor,
		currency: 'USD',
		direction: 'inbound',
		method: 'card',
		provider: 'stripe',
		providerTxnId: `txn_${donationId}`,
		status: 'succeeded',
		occurredAt: NOW
	});
}

type Row = {
	displayName: string;
	email: string | null;
	active: boolean;
	billedMonth: string | null;
	pendingMonth: string | null;
	pendingYear: string | null;
};

type Loaded = {
	counts: { all: number; subscribers: number };
	mrr: {
		now: string;
		points: number[];
		net: string;
		fresh: object | null;
		cancelled: object | null;
	};
	subscribers: Row[];
	totals: Record<string, string>;
	next: string | null;
	under: string;
	sort: string;
	dir: string;
	sorts: Record<string, string>;
};

async function runLoad(search = ''): Promise<Loaded> {
	const response = await request(
		new Request(`${ORIGIN}${LIST}${search}`, { headers: { cookie: session } })
	);
	expect(response.status).toBe(200);
	return (await response.json()) as Loaded;
}

async function loadMore(loaded: Loaded, after = loaded.next ?? ''): Promise<Response> {
	const asking = new URLSearchParams(loaded.under);
	asking.set('after', after);
	return requestMore(
		new Request(`${ORIGIN}${LIST}/more?${asking}`, { headers: { cookie: session } })
	);
}

describe('/admin/donors/subscribers load — the figures', () => {
	it('each reach their own column, in the row and in the total', async () => {
		const id = await subscriber('Ada Okafor', { amountMinor: 100_000 });
		await paid(id, await planOf(id), 250_000);

		const loaded = await runLoad();

		// the paid plan has July to December to come, and the other this month as well.
		const figures = { billedMonth: '$2,500', pendingMonth: '$1,000', pendingYear: '$22,000' };
		expect(loaded.subscribers).toEqual([
			{ id, displayName: 'Ada Okafor', email: null, active: true, failed: false, ...figures }
		]);
		expect(loaded.totals).toEqual(figures);
		expect(loaded.counts).toEqual({ all: 1, subscribers: 1 });
	});

	it('are whole, with a signed net over parts that keep their cents, and a row’s nothing is none', async () => {
		await subscriber('Standing');
		await subscriber('New', { startedAt: Date.now(), amountMinor: 250_040 });
		await subscriber('Stopped', { endedAt: Date.now() });
		await subscriber('Stopped too', { endedAt: Date.now() });

		const loaded = await runLoad('?sort=name&dir=asc');

		expect(loaded.mrr).toMatchObject({
			now: '$5,000',
			net: '−$2,500',
			fresh: { count: 1, amount: '$2,500.40' },
			cancelled: { count: 2, amount: '$5,000' }
		});
		// the last twelve months, up to the one the card names.
		expect(loaded.mrr.points).toEqual([...Array(11).fill(750_000), 500_040]);
		expect(loaded.subscribers.at(-1)).toMatchObject({
			displayName: 'Stopped too',
			active: false,
			failed: false,
			billedMonth: null,
			pendingMonth: null,
			pendingYear: null
		});
		expect(loaded.counts).toEqual({ all: 0, subscribers: 4 });
	});

	it('sign a net gain, and nothing where nothing moved', async () => {
		await subscriber('Standing');
		expect((await runLoad()).mrr).toMatchObject({ net: '$0', fresh: null, cancelled: null });
		await subscriber('Cents', { startedAt: Date.now(), amountMinor: 40 });
		expect((await runLoad()).mrr.net).toBe('$0');
		await subscriber('New', { startedAt: Date.now() });
		expect((await runLoad()).mrr.net).toBe('+$2,500');
	});
});

describe('/admin/donors/subscribers load — the order and the next batch', () => {
	it('starts on what was billed this month, highest first', async () => {
		expect(await runLoad()).toMatchObject({ sort: 'billedMonth', dir: 'desc' });
		expect(await runLoad('?sort=given&dir=desc')).toMatchObject({ sort: 'billedMonth' });
	});

	it('addresses all four heads', async () => {
		expect((await runLoad()).sorts).toEqual({
			name: `${LIST}?sort=name&dir=desc`,
			billedMonth: `${LIST}?sort=billedMonth&dir=asc`,
			pendingMonth: `${LIST}?sort=pendingMonth&dir=desc`,
			pendingYear: `${LIST}?sort=pendingYear&dir=desc`
		});
	});

	it('loads the rest in the first batch’s order, each row the same shape', async () => {
		for (let i = 0; i < CONTACT_LIST_LIMIT + 2; i += 1) {
			await subscriber(`Donor ${String(i).padStart(3, '0')}`);
		}
		const loaded = await runLoad('?sort=name&dir=desc');
		expect(loaded.subscribers).toHaveLength(CONTACT_LIST_LIMIT);

		const answer = await loadMore(loaded);
		expect(answer.status).toBe(200);
		const batch = (await answer.json()) as { rows: Row[]; next: string | null };
		expect(batch.next).toBeNull();
		expect(batch.rows.map((row) => row.displayName)).toEqual(['Donor 001', 'Donor 000']);
		expect(Object.keys(batch.rows[0] ?? {})).toEqual(Object.keys(loaded.subscribers[0] ?? {}));
	});

	it('refuses a name cursor when sorting by a figure', async () => {
		for (let i = 0; i < CONTACT_LIST_LIMIT + 1; i += 1) await subscriber(`Donor ${i}`);
		const byName = await runLoad('?sort=name&dir=asc');
		expect((await loadMore(await runLoad(), byName.next ?? '')).status).toBe(400);
	});
});
