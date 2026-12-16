import { createStaticHandler, type LoaderFunction, type MiddlewareFunction } from 'react-router';
import { uuidv7 } from 'uuidv7';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuth } from '$lib/server/auth';
import { resolveAuthSecret } from '$lib/server/auth/signing-key';
import { donationRevenueAccount, postableId } from '$lib/server/db/accounts';
import { createDb, type Db } from '$lib/server/db/client';
import { post, postingStatements, type PostingInput } from '$lib/server/ledger/posting';
import { SERIES_MONTHS } from '$lib/server/months';
import { DONATION_LIST_LIMIT } from '$lib/server/donations/queries';
import { forgetSponsorBalances } from '$lib/server/payments/sponsor';
import { carryingSponsorTransport } from '$lib/server/payments/sponsor-transport';
import { requestContext } from '../request-context';
import { queryDocument } from '../route-request.testing';
import { createDeferredWork } from '$lib/server/runtime/deferred';
import { finishSetup } from '../webhook-routes.testing';
import * as layout from './_app';
import * as dashboard from './_app.admin._index';
import { client, first, run, stmt } from '$lib/server/db/database.testing';

// the dashboard, against a real database. it is a db spec because every figure on it is a `SUM` or
// a `COUNT` the database takes, and the composition is what this file asserts: four reads, one
// clock, and the two ways the screen can be short of a figure.
//
// which month a gift falls in is pinned to the millisecond one layer down, in
// $lib/server/ledger/queries.db.spec.ts and $lib/server/donations/queries.db.spec.ts, and the
// window edges of the dashboard's own reads in $lib/server/donations/dashboard-reads.db.spec.ts —
// the loader reads the run against the clock the deployment is running on, so a case here states
// instants relative to that clock rather than fixed ones.
//
// the chain is queried rather than the loader called, which is ../route-request.testing.ts's
// pattern: the session gate is a `middleware` on ./_app.tsx, so a loader called on its own is a
// loader with the gate above it never run.

/** the origin every request in this file arrives on. not loopback, so the cookie is `__Host-`. */
const ORIGIN = 'https://give.example';

/** the dashboard's route id, which keys its loader data. */
const DASHBOARD_ID = 'dashboard';

/** the layout and the dashboard under it, as the router mounts them. */
const handler = createStaticHandler([
	{
		id: 'layout',
		middleware: layout.middleware as unknown as MiddlewareFunction[],
		loader: layout.loader as unknown as LoaderFunction,
		children: [
			{
				id: DASHBOARD_ID,
				path: 'admin',
				loader: dashboard.loader as unknown as LoaderFunction
			}
		]
	}
]);

/** the deployment's staff password, long enough for `readStaffCredential` to accept it. */
const PASSWORD = 'a-long-enough-password';

let db: Db;
let bindings: Env;
let session: string;

/** the revenue account the fixture form posts to — the chart of accounts' own `4110`. */
let revenueAccountId: string;

beforeAll(async () => {
	db = createDb(client);
	const account = await first<{ id: string }>(
		stmt(`select id from account where is_postable = 1 and code = '4110'`)
	);
	if (!account) {
		throw new Error(
			'no 4110 account — has the chart of accounts in migrations/0000_initial_schema.sql moved?'
		);
	}
	revenueAccountId = account.id;
	bindings = await finishSetup(PASSWORD);
});

// the clock is fixed for every case, in the middle of a month at midday, so no case reads a
// different month or day for being run at midnight or on the last day of one. `Date` only: timers
// and the database driver's own I/O stay real. the session outlives the clock it was signed in
// under only by days, so one is signed in under each clock.
const NOW = new Date('2026-12-15T12:00:00Z');
beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(NOW);
	session = await signIn();
});
afterEach(() => {
	vi.useRealTimers();
});

beforeEach(async () => {
	// children first — every FK in this schema is `NO ACTION`. the auth tables are left alone: the
	// session is signed in by the clock hook above and every case here is about figures rather than
	// about who reads them.
	await run(stmt('delete from ledger_entry'));
	await run(stmt('delete from entry_group'));
	await run(stmt('delete from dispute'));
	await run(stmt('delete from payment'));
	await run(stmt('delete from gift_match'));
	await run(stmt('delete from donation'));
	await run(stmt('delete from recurring_plan'));
	await run(stmt('delete from contact'));
	await run(stmt('delete from page'));
	await run(stmt('delete from form'));
});

/** a real session, as the `Cookie` header a browser would send back. */
async function signIn(): Promise<string> {
	const signingKey = await resolveAuthSecret(db, {});
	if (!signingKey.ok) throw new Error(signingKey.cause);

	const auth = createAuth(
		db,
		{ ADMIN_PASSWORD: PASSWORD },
		{ secret: signingKey.secret, requestOrigin: ORIGIN }
	);
	const { headers } = await auth.api.signInStaff({
		body: { password: PASSWORD },
		headers: new Headers({ origin: ORIGIN }),
		returnHeaders: true
	});

	const cookies = headers.getSetCookie().map((value) => value.split(';', 1)[0]);
	expect(cookies.length).toBeGreaterThan(0);
	return cookies.join('; ');
}

/** what the loader hands the screen. */
type Loaded = {
	month: string;
	raisedMonth: string;
	raisedAll: string;
	giftsMonth: number;
	recurringActive: number | null;
	series: { points: number[]; labels: string[] };
	span: {
		year: number;
		month: string;
		through: number;
		previousMonth: string;
		previousThrough: number;
	};
	donateUrl: string;
	donors: { total: number; thisMonth: number };
	hasForms: boolean;
	currency: string;
	balance?: Record<string, unknown>;
	balanceAt?: string;
	monthToDate: {
		raisedMinor: number;
		gifts: number;
		previous: { raisedMinor: number; gifts: number };
		tinyBase: boolean;
		problem: boolean;
	};
	recentGifts: {
		donorName: string;
		formName: string | null;
		receivedAt: string;
		amountMinor: number;
		currency: string;
		repeating: boolean;
	}[];
	noGiftInSevenDays: boolean;
	byForm?: { formId: string | null; name: string | null; raisedMinor: number }[];
};

/** one document request through the chain, answered as the router's own context, whatever its status. */
function requestDashboard(env: Env = bindings, url = `${ORIGIN}/admin`) {
	return queryDocument(
		handler,
		new Request(url, { headers: { cookie: session } }),
		requestContext({ env, deferred: createDeferredWork(), client })
	);
}

/**
 * the loader's answer, off one document request through the chain the deployment serves it under.
 * the balance is the promise the page streams, settled here, since a spec reads what the page is
 * handed once it has landed.
 */
async function runLoad(env: Env = bindings, url = `${ORIGIN}/admin`): Promise<Loaded> {
	const answered = await requestDashboard(env, url);
	expect(answered.statusCode).toBe(200);
	const { balance, ...rest } = answered.loaderData[DASHBOARD_ID] as Omit<Loaded, 'balance'> & {
		balance?: Promise<Record<string, unknown>>;
	};
	return balance === undefined ? rest : { ...rest, balance: await balance };
}

/** a hosted site's environment: both values the sponsor rail requires (payments/factory.ts). */
const HOSTED: () => Env = () => ({
	...bindings,
	SPONSOR_API_KEY: 'spk_test',
	SPONSOR_EVENTS_SECRET: 'whsec_bm90YXJlYWxzZWNyZXQ='
});

const BALANCE_BODY = {
	currency: 'USD',
	as_of: '2026-12-15T11:00:00.000Z',
	available_minor: 124038,
	pending_minor: 31240,
	savings_minor: 100,
	investments_minor: 200,
	next_payout: { date: '2026-12-09', amount_minor: 124038 },
	payout_minimum_minor: 5000,
	manage_url: 'https://better.giving/payouts'
};

/** the global `fetch` the balance read makes its call through, answering as scripted. */
function sponsorAnswers(respond: () => Response | Promise<Response>) {
	const fake = vi.fn(async () => respond());
	vi.stubGlobal('fetch', fake);
	return fake;
}

beforeEach(() => forgetSponsorBalances());
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

let sequence = 0;

/** an id in the shape the app mints, ordered by the counter so a case can rely on it. */
function nextId(): string {
	sequence += 1;
	return `019fb600-0000-7000-8000-${String(sequence).padStart(12, '0')}`;
}

/** a gift of `amountMinor` credited to revenue, posted the way a call site posts one. */
async function raised(occurredAt: Date, amountMinor: number): Promise<void> {
	const input: PostingInput = {
		sourceType: 'donation',
		sourceId: uuidv7(),
		currency: 'USD',
		occurredAt,
		lines: [
			{ accountId: postableId('undepositedFunds'), amountMinor },
			{ accountId: donationRevenueAccount(true), amountMinor: -amountMinor }
		]
	};
	await db.batch(postingStatements(db, post(input)));
}

/** a donor, and one gift from them that settled at `occurredAt`. */
async function gift(occurredAt: Date, amountMinor = 10_000): Promise<void> {
	const contactId = nextId();
	await run(
		stmt(
			`insert into contact (id, kind, display_name, attributes, created_at, updated_at)
		 values (?, 'individual', 'Ada Okafor', '{}', 0, 0)`,
			contactId
		)
	);

	const donationId = nextId();
	await run(
		stmt(
			`insert into donation (id, contact_id, total_minor, currency, received_at, created_at)
		 values (?, ?, ?, 'USD', 0, 0)`,
			donationId,
			contactId,
			amountMinor
		)
	);

	await run(
		stmt(
			`insert into payment (id, donation_id, amount_minor, currency, direction, method, status,
		                      occurred_at, created_at)
		 values (?, ?, ?, 'USD', 'inbound', 'card', 'succeeded', ?, 0)`,
			nextId(),
			donationId,
			amountMinor,
			occurredAt.getTime()
		)
	);
}

/** a standing commitment at the status a case is about, and the form it was made on. */
async function commitment(status: 'active' | 'cancelled' | 'lapsed'): Promise<void> {
	const contactId = nextId();
	await run(
		stmt(
			`insert into contact (id, kind, display_name, attributes, created_at, updated_at)
		 values (?, 'individual', 'Ada Okafor', '{}', 0, 0)`,
			contactId
		)
	);

	const formId = nextId();
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
		                   suggested_amounts, allowed_origins, created_at, updated_at)
		 values (?, 'General Fund', 'live', ?, 'USD', 500, 1000000, '[]', '[]', 0, 0)`,
			formId,
			revenueAccountId
		)
	);

	const id = nextId();
	await run(
		stmt(
			`insert into recurring_plan (id, contact_id, form_id, amount_minor, currency, interval,
		                             status, provider, provider_subscription_id,
		                             provider_customer_id, started_at, next_charge_at, ended_at,
		                             created_at, updated_at)
		 values (?, ?, ?, 2500, 'USD', 'monthly', ?, 'stripe', ?, ?, 0, null, ?, 0, 0)`,
			id,
			contactId,
			formId,
			status,
			`sub_${id}`,
			`cus_${id}`,
			status === 'active' ? null : 0
		)
	);
}

/** a donation form, archived or not; its id. */
async function donationForm(archived = false): Promise<string> {
	const id = nextId();
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
		                   suggested_amounts, allowed_origins, created_at, updated_at, archived_at)
		 values (?, 'General Fund', ?, ?, 'USD', 500, 1000000, '[]', '[]', 0, 0, ?)`,
			id,
			archived ? 'archived' : 'draft',
			revenueAccountId,
			archived ? 0 : null
		)
	);
	return id;
}

/** the first instant of the month the deployment's clock is in, and of one `offset` from it. */
function monthAt(offset: number): Date {
	const now = new Date();
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
}

describe('/admin — the dashboard is the screen, not a forward', () => {
	it('answers with the figures rather than a redirect to a section', async () => {
		// the request is answered here rather than forwarded to a section, which is what makes this
		// a screen: the assertion is the status and a figure off the books rather than a `location`
		// header.
		await raised(monthAt(0), 12_480_00);
		await gift(monthAt(0));

		const loaded = await runLoad();
		expect(loaded.raisedMonth).toBe('$12,480.00');
		expect(loaded.giftsMonth).toBe(1);
	});
});

describe('/admin load — the figures a month is read for', () => {
	it('states the month by name and the money as the string a screen shows', async () => {
		// the division into major units is the last step before a screen and its result is never
		// read back as a number ($lib/donations/money.ts), so it is taken in the loader — a figure
		// formatted in the browser is formatted in the reader's own locale, which is a hydration
		// mismatch as well as a lie about whose thousands separator it is. the month is named for
		// the same reason and in the same zone the buckets are cut in.
		await raised(monthAt(0), 2_500_00);
		await raised(monthAt(-3), 1_000_00);

		const loaded = await runLoad();
		expect(loaded.raisedMonth).toBe('$2,500.00');
		expect(loaded.raisedAll).toBe('$3,500.00');
	});

	it('hands the run over as twelve months ending at the one now is in', async () => {
		await raised(monthAt(0), 300_00);
		await raised(monthAt(-11), 100_00);
		// a month past the far end of the run: in the all-time figure and in no bucket.
		await raised(monthAt(-13), 900_00);

		const loaded = await runLoad();
		expect(loaded.series.points).toHaveLength(SERIES_MONTHS);
		expect(loaded.series.points.at(0)).toBe(100_00);
		expect(loaded.series.points.at(-1)).toBe(300_00);
		expect(loaded.raisedAll).toBe('$1,300.00');
		expect(loaded.series.points.reduce((sum, n) => sum + n, 0)).toBe(400_00);
		// the names of those months are pinned to a fixed instant below.
		expect(loaded.series.labels).toHaveLength(SERIES_MONTHS);
	});

	it('names the donation page by the address the dashboard was asked on', async () => {
		// `/`, the donation page itself: `/donate` is only its old address's redirect (./donate.tsx).
		expect((await runLoad()).donateUrl).toBe(`${ORIGIN}/`);
	});

	it('names the donation page on the pinned https origin when the request reached the server over http', async () => {
		// a TLS-terminating proxy hands the server a plain http request (`publishedOrigin` in
		// $lib/server/auth/env.ts), and a link copied off it would send a donor over http.
		const loaded = await runLoad(
			{ ...bindings, BETTER_AUTH_URL: ORIGIN },
			`http://${new URL(ORIGIN).host}/admin`
		);
		expect(loaded.donateUrl).toBe(`${ORIGIN}/`);
	});

	it('counts the standing commitments that are still collecting', async () => {
		await commitment('active');
		await commitment('cancelled');
		await commitment('lapsed');

		expect((await runLoad()).recurringActive).toBe(1);
	});

	it('counts an unarchived contact whose gift has not settled, and not as new this month', async () => {
		// total is every unarchived contact, the donors screen's All donors count. new this
		// month is a first settled gift, and a pending one has not settled.
		const contactId = nextId();
		await run(
			stmt(
				`insert into contact (id, kind, display_name, attributes, created_at, updated_at)
			 values (?, 'individual', 'Ada Okafor', '{}', 0, 0)`,
				contactId
			)
		);
		const donationId = nextId();
		await run(
			stmt(
				`insert into donation (id, contact_id, total_minor, currency, received_at, created_at)
			 values (?, ?, 10000, 'USD', 0, 0)`,
				donationId,
				contactId
			)
		);
		await run(
			stmt(
				`insert into payment (id, donation_id, amount_minor, currency, direction, method, status,
			                      occurred_at, created_at)
			 values (?, ?, 10000, 'USD', 'inbound', 'card', 'pending', ?, 0)`,
				nextId(),
				donationId,
				Date.now()
			)
		);

		expect((await runLoad()).donors).toEqual({ total: 1, thisMonth: 0 });
	});

	it('reads a deployment that has taken nothing as noughts rather than blanks', async () => {
		// every figure is a real zero and the run is twelve empty months. a blank beside a label is
		// a read that did not land; nought is a figure, and it is what keeps the screen the same
		// screen with nothing in it yet.
		const loaded = await runLoad();

		expect(loaded.raisedMonth).toBe('$0.00');
		expect(loaded.raisedAll).toBe('$0.00');
		expect(loaded.giftsMonth).toBe(0);
		expect(loaded.recurringActive).toBe(0);
		expect(loaded.donors).toEqual({ total: 0, thisMonth: 0 });
		expect(loaded.series.points).toEqual(new Array(SERIES_MONTHS).fill(0));
	});
});

describe('/admin load — a read that fails on its own', () => {
	it('draws the rest of the screen and says the recurring figure could not be read', async () => {
		// the money figures, the gift count and the donor count fail as one and land the reader on
		// the error boundary. the commitments are a count over a table of their own, so that read
		// failing takes one figure off the screen and nothing else — and the slot says so rather
		// than rendering a nought, which is a figure and would read as "none".
		await raised(monthAt(0), 500_00);
		await run(stmt('alter table recurring_plan rename to recurring_plan_hidden'));
		try {
			const loaded = await runLoad();
			expect(loaded.recurringActive).toBeNull();
			expect(loaded.raisedMonth).toBe('$500.00');
		} finally {
			await run(stmt('alter table recurring_plan_hidden rename to recurring_plan'));
		}
	});
});

describe('/admin load — a screen read that fails', () => {
	// the reads a card of noughts would hide: the books, the gifts, the donors, whether a form exists.
	it.each([
		['the books', 'ledger_entry'],
		['the payments', 'payment'],
		['the donors', 'contact'],
		['the forms', 'form']
	])(
		'answers the error boundary rather than zeros when %s cannot be read',
		async (_what, table) => {
			const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
			await raised(monthAt(0), 500_00);
			await run(stmt(`alter table ${table} rename to ${table}_hidden`));
			try {
				const answered = await requestDashboard();

				expect(answered.statusCode).toBe(500);
				expect(answered.loaderData[DASHBOARD_ID]).toBeUndefined();
				// no route here exports an error boundary, so the error is keyed to the layout above it.
				expect(Object.values(answered.errors ?? {})).toEqual([
					expect.objectContaining({
						status: 500,
						data: expect.stringContaining('The dashboard could not be loaded.')
					})
				]);
				expect(logged).toHaveBeenCalledWith('loading the dashboard failed:', expect.anything());
			} finally {
				await run(stmt(`alter table ${table}_hidden rename to ${table}`));
			}
		}
	);
});

describe('/admin load — whether the deployment has a donation form', () => {
	it('says it has none on a deployment nobody has made one on', async () => {
		expect((await runLoad()).hasForms).toBe(false);
	});

	it('says it has one once a form is made', async () => {
		await donationForm();

		expect((await runLoad()).hasForms).toBe(true);
	});

	it('does not count a form that was archived', async () => {
		await donationForm(true);

		expect((await runLoad()).hasForms).toBe(false);
	});

	it('does not count a form a page owns, and counts one beside it that no page owns', async () => {
		// a campaign's donation settings are a form row the forms list leaves out, so a deployment
		// whose only form is one has none to show and the lead to make one stays.
		const owned = await donationForm();
		await run(
			stmt(
				`insert into page (id, type, state, form_id, draft, published, created_at, updated_at)
			 values (?, 'donation_page', 'live', ?, '{}', '{}', 0, 0)`,
				nextId(),
				owned
			)
		);

		expect((await runLoad()).hasForms).toBe(false);

		await donationForm();

		expect((await runLoad()).hasForms).toBe(true);
	});
});

/** a form with a name, and the id. */
async function namedForm(name: string): Promise<string> {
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

/**
 * a gift made at `at`, through `formId` and under `recurringId` where given, whose one inbound
 * attempt is `status` — `succeeded` unless a case says otherwise. its id.
 */
async function settledGift(
	at: Date,
	options: {
		donor?: string;
		formId?: string;
		recurringId?: string;
		amountMinor?: number;
		provider?: string;
		currency?: string;
		status?: 'succeeded' | 'failed' | 'pending';
		/** when the one attempt moved the money, where that is not `at`, the day the gift was made. */
		occurredAt?: Date;
	} = {}
): Promise<string> {
	const contactId = nextId();
	await run(
		stmt(
			`insert into contact (id, kind, display_name, attributes, created_at, updated_at)
		 values (?, 'individual', ?, '{}', 0, 0)`,
			contactId,
			options.donor ?? 'Ada Okafor'
		)
	);
	const donationId = nextId();
	const amountMinor = options.amountMinor ?? 5_000;
	const currency = options.currency ?? 'USD';
	await run(
		stmt(
			`insert into donation (id, contact_id, total_minor, currency, received_at, created_at, form_id, recurring_id)
		 values (?, ?, ?, ?, ?, 0, ?, ?)`,
			donationId,
			contactId,
			amountMinor,
			currency,
			at.getTime(),
			options.formId ?? null,
			options.recurringId ?? null
		)
	);
	await run(
		stmt(
			`insert into payment (id, donation_id, amount_minor, currency, direction, method, status,
		                      occurred_at, created_at, provider, provider_txn_id)
		 values (?, ?, ?, ?, 'inbound', 'card', ?, ?, 0, ?, ?)`,
			nextId(),
			donationId,
			amountMinor,
			currency,
			options.status ?? 'succeeded',
			(options.occurredAt ?? at).getTime(),
			options.provider ?? null,
			options.provider === undefined ? null : `txn_${nextId()}`
		)
	);
	return donationId;
}

/** a refund attempt on a gift, in the state a case is about. */
async function refundOf(
	donationId: string,
	status: 'succeeded' | 'pending' | 'failed' | 'cancelled'
): Promise<void> {
	await run(
		stmt(
			`insert into payment (id, donation_id, amount_minor, currency, direction, method, status,
		                      occurred_at, created_at)
		 values (?, ?, 1000, 'USD', 'refund', 'card', ?, ?, 0)`,
			nextId(),
			donationId,
			status,
			Date.now()
		)
	);
}

/** a dispute on a gift's one inbound attempt: open, or closed with `outcome`. */
async function disputeOn(donationId: string, outcome: 'won' | null = null): Promise<void> {
	await run(
		stmt(
			`insert into dispute (payment_id, outcome, closed_at, created_at, updated_at)
		 select id, ?, ?, 0, 0 from payment where donation_id = ? and direction = 'inbound'`,
			outcome,
			outcome === null ? null : Date.now(),
			donationId
		)
	);
}

/** the instant `days` before the clock. */
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

describe('/admin load — the balance of a hosted site', () => {
	it('reads it from the sponsor with the stored key and returns it in minor units', async () => {
		const fake = sponsorAnswers(() => Response.json(BALANCE_BODY));

		const loaded = await runLoad(HOSTED());

		expect(fake).toHaveBeenCalledTimes(1);
		const call = fake.mock.calls[0] as unknown as [string, RequestInit];
		expect(call[0]).toBe('https://better.giving/api/partner/v1/balance');
		expect(new Headers(call[1].headers).get('authorization')).toBe('Bearer spk_test');
		expect(loaded.balance).toEqual({
			failed: false,
			currency: 'USD',
			availableMinor: 124038,
			pendingMinor: 31240,
			savingsMinor: 100,
			investmentsMinor: 200,
			nextPayout: { date: '2026-12-09', amountMinor: 124038 },
			payoutMinimumMinor: 5000,
			asOf: BALANCE_BODY.as_of,
			manageUrl: 'https://better.giving/payouts',
			stale: false,
			noNextPayout: false
		});
	});

	it('states the balance in the sponsor’s currency and every other figure in the form’s', async () => {
		sponsorAnswers(() => Response.json({ ...BALANCE_BODY, currency: 'eur' }));

		const loaded = await runLoad(HOSTED());

		expect(loaded.balance).toMatchObject({ failed: false, currency: 'EUR' });
		expect(loaded.currency).toBe('USD');
	});

	it('flags a stale as_of and a missing next payout from the payload', async () => {
		sponsorAnswers(() =>
			Response.json({
				...BALANCE_BODY,
				as_of: daysAgo(2).toISOString(),
				next_payout: null
			})
		);

		expect((await runLoad(HOSTED())).balance).toMatchObject({ stale: true, noNextPayout: true });
	});

	it.each([
		['a refusal', () => new Response('nope', { status: 500 })],
		['a bad body', () => Response.json({ ...BALANCE_BODY, available_minor: 'a lot' })],
		[
			'a timeout',
			() => {
				throw new DOMException('timed out', 'TimeoutError');
			}
		]
	])('answers the failed state, never the error boundary, on %s', async (_what, respond) => {
		sponsorAnswers(respond);

		const loaded = await runLoad(HOSTED());

		expect(loaded.balance).toEqual({ failed: true });
		expect(loaded.raisedMonth).toBe('$0.00');
	});

	it('releases the dashboard with the failed state and every figure when the sponsor hangs past its timeout', async () => {
		// the real timeout is 5 seconds; a signal that aborts a tick later stands in for it.
		vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
			const controller = new AbortController();
			setTimeout(() => controller.abort(new DOMException('timed out', 'TimeoutError')), 1);
			return controller.signal;
		});
		vi.stubGlobal(
			'fetch',
			(_input: RequestInfo | URL, init?: RequestInit) =>
				new Promise<Response>((_resolve, reject) => {
					init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
				})
		);
		await raised(monthAt(0), 4_000_00);

		const loaded = await runLoad(HOSTED());

		expect(loaded.balance).toEqual({ failed: true });
		expect(loaded.raisedMonth).toBe('$4,000.00');
	});

	it('hands the page the dashboard while the sponsor read is still pending', async () => {
		// a fetch that never answers: the page may only be drawn at once if the loader returns with
		// the balance still a promise, so the sponsor's wait is never on the critical path.
		vi.stubGlobal('fetch', () => new Promise<Response>(() => {}));
		await raised(monthAt(0), 4_000_00);

		const answered = await requestDashboard(HOSTED());

		expect(answered.statusCode).toBe(200);
		const data = answered.loaderData[DASHBOARD_ID] as Loaded & { balance: Promise<unknown> };
		expect(data.raisedMonth).toBe('$4,000.00');
		expect(data.balance).toBeInstanceOf(Promise);
		const pending = Symbol('pending');
		expect(await Promise.race([data.balance, Promise.resolve(pending)])).toBe(pending);
	}, 2_000);

	it('logs what the sponsor said on a refusal, and never the key', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		sponsorAnswers(() =>
			Response.json({ code: 'key_invalid', title: 'Unknown key' }, { status: 401 })
		);

		await runLoad(HOSTED());

		const line = logged.mock.calls.map((args) => args.join(' ')).join('\n');
		expect(line).toContain('not_configured');
		expect(line).toContain('key_invalid');
		expect(line).not.toContain('spk_test');
	});

	it('holds a good answer for the next load and never a failed one', async () => {
		const fake = sponsorAnswers(() => new Response(null, { status: 503 }));
		await runLoad(HOSTED());
		await runLoad(HOSTED());
		expect(fake).toHaveBeenCalledTimes(2);

		fake.mockImplementation(async () => Response.json(BALANCE_BODY));
		await runLoad(HOSTED());
		await runLoad(HOSTED());
		expect(fake).toHaveBeenCalledTimes(3);
	});

	it('stamps each read with the instant the load started it, so a retry is a new read to the page', async () => {
		sponsorAnswers(() => Response.json(BALANCE_BODY));

		const before = Date.now();
		const first = await runLoad(HOSTED());
		vi.setSystemTime(before + 60_000);
		const between = Date.now();
		const second = await runLoad(HOSTED());
		const after = Date.now();

		const at = (loaded: Loaded) => {
			expect(loaded.balanceAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
			return Date.parse(loaded.balanceAt ?? '');
		};
		expect(at(first)).toBeGreaterThanOrEqual(before);
		expect(at(first)).toBeLessThanOrEqual(between);
		expect(at(second)).toBeGreaterThanOrEqual(between);
		expect(at(second)).toBeLessThanOrEqual(after);
	});

	it('makes no read and carries no balance key on a self-hosted site', async () => {
		const fake = sponsorAnswers(() => Response.json(BALANCE_BODY));

		const loaded = await runLoad();

		expect(fake).not.toHaveBeenCalled();
		expect('balance' in loaded).toBe(false);
		expect('balanceAt' in loaded).toBe(false);
	});

	it.each([
		['an empty key', (): Env => ({ ...HOSTED(), SPONSOR_API_KEY: '' })],
		[
			'a key without the events secret',
			(): Env => {
				const { SPONSOR_EVENTS_SECRET: _, ...keyOnly } = HOSTED();
				return keyOnly;
			}
		]
	])(
		'reads %s as self-hosted, as payments does: no balance read, and the per-form split',
		async (_, env) => {
			const formId = await namedForm('Winter coat drive');
			await settledGift(daysAgo(3), { formId, amountMinor: 5_000, provider: 'sponsor' });
			const fake = sponsorAnswers(() => Response.json(BALANCE_BODY));

			const loaded = await runLoad(env());

			expect(fake).not.toHaveBeenCalled();
			expect('balance' in loaded).toBe(false);
			expect(loaded.byForm).toEqual([{ formId, name: 'Winter coat drive', raisedMinor: 5_000 }]);
		}
	);

	it('sends the key trimmed, as payments reads it', async () => {
		const fake = sponsorAnswers(() => Response.json(BALANCE_BODY));

		await runLoad({ ...HOSTED(), SPONSOR_API_KEY: ' spk_test\n' });

		const call = fake.mock.calls[0] as unknown as [string, RequestInit];
		expect(new Headers(call[1].headers).get('authorization')).toBe('Bearer spk_test');
	});

	it('reads the balance over a host-supplied SponsorTransport without SPONSOR_API_KEY or Authorization header', async () => {
		const calls: { url: string; headers: Headers }[] = [];
		const transportFetch: typeof globalThis.fetch = async (input, init) => {
			calls.push({ url: String(input), headers: new Headers(init?.headers) });
			return Response.json(BALANCE_BODY);
		};
		const bindingHosted = carryingSponsorTransport(bindings, {
			fetch: transportFetch,
			cacheKey: 'tenant-hope'
		});

		const loaded = await runLoad(bindingHosted);
		expect('balance' in loaded).toBe(true);
		const balance = await (loaded as { balance: Promise<unknown> }).balance;
		expect(balance).toMatchObject({ failed: false, availableMinor: BALANCE_BODY.available_minor });
		expect(calls).toHaveLength(1);
		expect(calls[0]?.url).toBe('https://better.giving/api/partner/v1/balance');
		expect(calls[0]?.headers.has('authorization')).toBe(false);
	});
});

describe('/admin load — this month against the same days of the last', () => {
	it('sums the raised figure and the gifts of each side and judges them', async () => {
		await raised(monthAt(0), 4_000_00);
		await raised(monthAt(-1), 100_00);
		await gift(monthAt(0));
		await gift(monthAt(-1));

		const { monthToDate } = await runLoad();

		expect(monthToDate).toMatchObject({
			raisedMinor: 4_000_00,
			gifts: 1,
			previous: { raisedMinor: 100_00, gifts: 1 },
			tinyBase: true,
			problem: false
		});
	});

	it('adds up the gifts of two forms and of none on each side', async () => {
		const coat = await namedForm('Winter coat drive');
		const meal = await namedForm('Meal fund');
		await raised(monthAt(0), 4_000_00);
		await gift(monthAt(0));
		await settledGift(monthAt(0), { formId: coat, amountMinor: 200_00, provider: 'sponsor' });
		await settledGift(monthAt(0), { formId: meal, amountMinor: 300_00, provider: 'sponsor' });
		await raised(monthAt(-1), 100_00);
		await gift(monthAt(-1));
		await settledGift(monthAt(-1), { formId: coat, amountMinor: 100_00, provider: 'sponsor' });
		await settledGift(monthAt(-1), { formId: meal, amountMinor: 50_00, provider: 'sponsor' });

		const { monthToDate } = await runLoad();

		expect(monthToDate).toMatchObject({
			raisedMinor: 4_500_00,
			gifts: 3,
			previous: { raisedMinor: 250_00, gifts: 3 }
		});
	});

	it('flags a problem when last month held at least $200 and this has raised under 60% of it', async () => {
		await raised(monthAt(-1), 1_000_00);
		await raised(monthAt(0), 500_00);

		expect((await runLoad()).monthToDate).toMatchObject({ problem: true });
	});

	it('reads a deployment with nothing on either side as noughts', async () => {
		expect((await runLoad()).monthToDate).toEqual({
			raisedMinor: 0,
			gifts: 0,
			previous: { raisedMinor: 0, gifts: 0 },
			tinyBase: true,
			problem: false
		});
	});
});

describe('/admin load — this month against the same days of the last, at a fixed clock', () => {
	it('names the two spans the comparison reads, through the day now is in', async () => {
		expect((await runLoad()).span).toEqual({
			year: 2026,
			month: 'Dec',
			through: 15,
			previousMonth: 'Nov',
			previousThrough: 15
		});
	});

	// the loader's own `now` and the spec's expectation come from the one instant set here, so a
	// month boundary cannot put them in different months.
	it.each([
		['the first instant of a month', '2027-01-01T00:00:00Z', 'January', 'Jan', 'Feb', 'Dec', 1],
		['the last second of a month', '2026-12-31T23:59:59Z', 'December', 'Dec', 'Jan', 'Nov', 31]
	])(
		'names the month, the run and the spans from %s',
		async (_when, instant, month, short, firstLabel, previousShort, through) => {
			vi.setSystemTime(new Date(instant));
			session = await signIn();
			await raised(new Date(instant), 700_00);

			const loaded = await runLoad();

			expect(loaded.month).toBe(month);
			expect(loaded.raisedMonth).toBe('$700.00');
			expect(loaded.series.labels).toHaveLength(SERIES_MONTHS);
			expect(loaded.series.labels.at(0)).toBe(firstLabel);
			expect(loaded.series.labels.at(-1)).toBe(short);
			expect(loaded.series.points.at(-1)).toBe(700_00);
			expect(loaded.span).toMatchObject({ month: short, previousMonth: previousShort, through });
		}
	);

	// the earlier span ends on the same day number, cut to the earlier month's own last day.
	it.each([
		['Mar 31 into a 28-day February', '2027-03-31T12:00:00Z', 'Mar', 31, 'Feb', 28],
		['Mar 31 into a 29-day leap February', '2028-03-31T12:00:00Z', 'Mar', 31, 'Feb', 29],
		['Dec 31 into a 30-day November', '2026-12-31T12:00:00Z', 'Dec', 31, 'Nov', 30]
	])(
		'clamps the earlier span to a shorter month’s own last day: %s',
		async (_name, instant, month, through, previousMonth, previousThrough) => {
			vi.setSystemTime(new Date(instant));
			session = await signIn();

			expect((await runLoad()).span).toMatchObject({
				month,
				through,
				previousMonth,
				previousThrough
			});
		}
	);

	it('counts what falls in each window and leaves out what falls past it', async () => {
		const at = (iso: string) => new Date(iso);
		// this month: through the end of Dec 15, so later today is in and Dec 16 is out.
		await raised(at('2026-12-10T08:00:00Z'), 100_00);
		await gift(at('2026-12-10T08:00:00Z'));
		await raised(at('2026-12-15T18:00:00Z'), 10_00);
		await raised(at('2026-12-16T00:00:00Z'), 900_00);
		await gift(at('2026-12-20T08:00:00Z'));
		// last month: through the same hour of Nov 15, so Nov 15 at 18:00 and Nov 20 are out.
		await raised(at('2026-11-10T08:00:00Z'), 200_00);
		await gift(at('2026-11-10T08:00:00Z'));
		await raised(at('2026-11-15T11:59:00Z'), 5_00);
		await raised(at('2026-11-15T18:00:00Z'), 700_00);
		await raised(at('2026-11-20T08:00:00Z'), 800_00);
		await gift(at('2026-11-20T08:00:00Z'));

		expect((await runLoad()).monthToDate).toEqual({
			raisedMinor: 110_00,
			gifts: 1,
			previous: { raisedMinor: 205_00, gifts: 1 },
			tinyBase: true,
			problem: true
		});
	});
});

describe('/admin load — recent gifts', () => {
	it('lists the newest five completed gifts, newest first, with form, amount and repeat', async () => {
		const formId = await namedForm('Winter coat drive');
		const planId = nextId();
		const contactId = nextId();
		await run(
			stmt(
				`insert into contact (id, kind, display_name, attributes, created_at, updated_at)
			 values (?, 'individual', 'Plan Donor', '{}', 0, 0)`,
				contactId
			)
		);
		await run(
			stmt(
				`insert into recurring_plan (id, contact_id, form_id, amount_minor, currency, interval,
			                             status, provider, provider_subscription_id,
			                             provider_customer_id, started_at, next_charge_at, ended_at,
			                             created_at, updated_at)
			 values (?, ?, ?, 2500, 'USD', 'monthly', 'active', 'stripe', ?, ?, 0, null, null, 0, 0)`,
				planId,
				contactId,
				formId,
				`sub_${planId}`,
				`cus_${planId}`
			)
		);
		const madeAt = new Map([1, 2, 3, 4, 5, 6, 7].map((day) => [day, daysAgo(day)]));
		for (let day = 7; day >= 1; day--) {
			await settledGift(madeAt.get(day) as Date, {
				donor: `Donor ${day}`,
				// the newest gift's money moved long before it was made: `received_at`, not the attempt's
				// `occurred_at`, is the gift's day and its place in the list.
				...(day === 1 ? { formId, occurredAt: daysAgo(40) } : {}),
				...(day === 2 ? { recurringId: planId } : {}),
				amountMinor: day * 1_000
			});
		}

		const { recentGifts } = await runLoad();

		expect(recentGifts.map((row) => row.donorName)).toEqual([
			'Donor 1',
			'Donor 2',
			'Donor 3',
			'Donor 4',
			'Donor 5'
		]);
		expect(recentGifts[0]).toMatchObject({
			formName: 'Winter coat drive',
			amountMinor: 1_000,
			currency: 'USD',
			repeating: false
		});
		expect(recentGifts[0]?.receivedAt).toBe((madeAt.get(1) as Date).toISOString());
		expect(recentGifts[1]).toMatchObject({ formName: null, repeating: true });
	});

	it('names the form of a campaign page on a gift made through it', async () => {
		const campaignForm = await namedForm('Spring appeal');
		await run(
			stmt(
				`insert into page (id, type, state, name, slug, form_id, draft, published, created_at, updated_at)
			 values (?, 'campaign', 'live', 'Spring appeal', 'spring-appeal', ?, '{}', '{}', 0, 0)`,
				nextId(),
				campaignForm
			)
		);
		await settledGift(daysAgo(1), { donor: 'Via page', formId: campaignForm, amountMinor: 2_500 });

		expect((await runLoad()).recentGifts).toMatchObject([
			{ donorName: 'Via page', formName: 'Spring appeal', amountMinor: 2_500 }
		]);
	});

	it('leaves out a gift that has not completed', async () => {
		await settledGift(daysAgo(1), { donor: 'Settled' });
		await run(
			stmt(`update payment set status = 'pending' where donation_id in (select id from donation)`)
		);
		await settledGift(daysAgo(2), { donor: 'Also settled' });

		expect((await runLoad()).recentGifts.map((row) => row.donorName)).toEqual(['Also settled']);
	});

	it('lists a gift in another currency in its own', async () => {
		await settledGift(daysAgo(1), { donor: 'Euro donor', currency: 'EUR', amountMinor: 7_000 });
		await settledGift(daysAgo(2), { donor: 'Dollar donor' });

		const { recentGifts, currency } = await runLoad();

		expect(currency).toBe('USD');
		expect(recentGifts.map((row) => [row.donorName, row.currency, row.amountMinor])).toEqual([
			['Euro donor', 'EUR', 7_000],
			['Dollar donor', 'USD', 5_000]
		]);
	});

	it('does not let a newer gift with an open dispute take a place among five completed', async () => {
		for (let day = 7; day >= 3; day--) await settledGift(daysAgo(day), { donor: `Donor ${day}` });
		await disputeOn(await settledGift(daysAgo(1), { donor: 'Disputed' }));

		expect((await runLoad()).recentGifts.map((row) => row.donorName)).toEqual([
			'Donor 3',
			'Donor 4',
			'Donor 5',
			'Donor 6',
			'Donor 7'
		]);
	});

	it('lists a gift whose dispute has closed', async () => {
		await disputeOn(await settledGift(daysAgo(1), { donor: 'Won' }), 'won');

		expect((await runLoad()).recentGifts.map((row) => row.donorName)).toEqual(['Won']);
	});

	it.each(['pending', 'failed', 'cancelled'] as const)(
		'lists a gift whose refund is %s',
		async (status) => {
			await refundOf(await settledGift(daysAgo(1), { donor: 'Refund tried' }), status);

			expect((await runLoad()).recentGifts.map((row) => row.donorName)).toEqual(['Refund tried']);
		}
	);

	it('finds the completed gifts behind a burst of newer ones that did not complete', async () => {
		for (let day = 7; day >= 3; day--) await settledGift(daysAgo(day), { donor: `Donor ${day}` });
		const refunded = await settledGift(daysAgo(2), { donor: 'Refunded' });
		await run(
			stmt(
				`insert into payment (id, donation_id, amount_minor, currency, direction, method, status,
			                      occurred_at, created_at)
			 values (?, ?, 5000, 'USD', 'refund', 'card', 'succeeded', ?, 0)`,
				nextId(),
				refunded,
				daysAgo(2).getTime()
			)
		);
		// more declines than the gifts list's own page holds, all newer than every completed gift.
		for (let i = 0; i < DONATION_LIST_LIMIT + 1; i++) {
			await settledGift(daysAgo(1), { donor: 'Declined', status: i % 2 ? 'failed' : 'pending' });
		}

		expect((await runLoad()).recentGifts.map((row) => row.donorName)).toEqual([
			'Donor 3',
			'Donor 4',
			'Donor 5',
			'Donor 6',
			'Donor 7'
		]);
	});
});

describe('/admin load — no gift in 7 days', () => {
	it('is true after a gift in each of the four weeks before and none since', async () => {
		for (const days of [9, 16, 23, 30]) await settledGift(daysAgo(days));

		expect((await runLoad()).noGiftInSevenDays).toBe(true);
	});

	it('is false with a gift in the last 7 days', async () => {
		for (const days of [2, 9, 16, 23, 30]) await settledGift(daysAgo(days));

		expect((await runLoad()).noGiftInSevenDays).toBe(false);
	});

	it('is false when one of the four weeks before held none', async () => {
		for (const days of [9, 16, 30]) await settledGift(daysAgo(days));

		expect((await runLoad()).noGiftInSevenDays).toBe(false);
	});

	it('is not broken by a gift in the last 7 days that never settled', async () => {
		for (const days of [9, 16, 23, 30]) await settledGift(daysAgo(days));
		await settledGift(daysAgo(2), { status: 'pending' });
		await settledGift(daysAgo(3), { status: 'failed' });

		expect((await runLoad()).noGiftInSevenDays).toBe(true);
	});
});

describe('/admin load — raised by form over 30 days', () => {
	it('lists each form with the money raised through it on a self-hosted site', async () => {
		const formId = await namedForm('Winter coat drive');
		await settledGift(daysAgo(3), { formId, amountMinor: 5_000, provider: 'sponsor' });
		// a day either side of the 30-day edge: the clock is real here, so the margin is a day, not the ms.
		await settledGift(daysAgo(29), { formId, amountMinor: 1_000, provider: 'sponsor' });
		await settledGift(daysAgo(31), { formId, amountMinor: 7_000, provider: 'sponsor' });
		await settledGift(daysAgo(40), { formId, amountMinor: 9_000, provider: 'sponsor' });

		expect((await runLoad()).byForm).toEqual([
			{ formId, name: 'Winter coat drive', raisedMinor: 6_000 }
		]);
	});

	it('names a form archived since its gifts, and leaves only a gift through no form unnamed', async () => {
		const formId = await namedForm('Spring appeal');
		await settledGift(daysAgo(3), { formId, amountMinor: 5_000, provider: 'sponsor' });
		await settledGift(daysAgo(4), { amountMinor: 2_000, provider: 'sponsor' });
		await run(stmt(`update form set status = 'archived', archived_at = 0 where id = ?`, formId));

		const byForm = (await runLoad()).byForm ?? [];
		expect(byForm.toSorted((a, b) => b.raisedMinor - a.raisedMinor)).toEqual([
			{ formId, name: 'Spring appeal', raisedMinor: 5_000 },
			{ formId: null, name: null, raisedMinor: 2_000 }
		]);
	});

	it('carries no byForm key on a hosted site', async () => {
		sponsorAnswers(() => Response.json(BALANCE_BODY));

		expect('byForm' in (await runLoad(HOSTED()))).toBe(false);
	});
});
