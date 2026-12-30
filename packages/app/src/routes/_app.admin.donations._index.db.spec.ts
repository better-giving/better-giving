import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuth } from '$lib/server/auth';
import { resolveAuthSecret } from '$lib/server/auth/signing-key';
import { createDb, type Db } from '$lib/server/db/client';
import { TRACKING_ID_BUDGET_MS } from '$lib/server/donations/tracking-ids';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import { finishSetup } from '../webhook-routes.testing';
import { DONATION_LIST_LIMIT } from '$lib/server/donations/queries';
import { ensureDonationPage } from '$lib/server/pages/donation-page';
import { setNoteHidden } from '$lib/server/pages/messages';
import { noteGift } from '$lib/server/pages/settled-gifts.testing';
import * as layout from './_app';
import * as donations from './_app.admin.donations._index';
import * as more from './_app.admin.donations.more';
import { client, first, run, stmt } from '$lib/server/db/database.testing';

// a db spec rather than a node one because every case here reads a row, and CLAUDE.md splits
// the pools by what a spec needs. the screen has no action: nothing on it writes.
//
// what is asserted here is the projection — what crosses to the browser and in what form — and not
// the read, which is `$lib/server/donations/queries.db.spec.ts`, nor the states, which are
// that module's node spec.
//
// the chain is mounted rather than the loader called, which is ../route-request.testing.ts's
// pattern: the session gate is a `middleware` on ./_app.tsx and the handle is on the request
// context, so a loader called on its own is a loader with the gate above it never run.

/** the origin every request in this file arrives on. not loopback, so the cookie is `__Host-`. */
const ORIGIN = 'https://give.example';

/** the deploy-time values that make Chariot a processor this deployment can call. */
const CHARIOT_CONFIGURED = {
	CHARIOT_API_KEY: 'notarealchariotkey',
	CHARIOT_API_URL: 'https://sandboxapi.givechariot.com'
};

/** the deployment's staff password, long enough for `readStaffCredential` to accept it. */
const PASSWORD = 'a-long-enough-password';

let db: Db;
let request: RouteRequester;
let requestMore: RouteRequester;
let bindings: Env;
let cookie: string;
let donorId: string;
let revenueAccountId: string;

beforeAll(async () => {
	db = createDb(client);
	// the pathless layout carries no path of its own, which is what makes the gate cover a screen
	// without adding a segment to its address.
	bindings = await finishSetup(PASSWORD);
	const mounted = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/donations', module: donations }
	]);
	request = (incoming, options) => mounted(incoming, { env: bindings, ...options });
	const mountedMore = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/donations/more', module: more }
	]);
	requestMore = (incoming, options) => mountedMore(incoming, { env: bindings, ...options });
	cookie = await signIn();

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
	// the auth tables are left alone: the session above is signed in once and every case here is
	// about gifts rather than about who is reading them.
	await run(stmt('delete from payment'));
	await run(stmt('delete from gift_match'));
	await run(stmt('delete from donation'));
	await run(stmt('delete from recurring_plan'));
	await run(stmt('delete from contact'));
	await run(stmt('delete from form'));
	await run(stmt('delete from program'));
	donorId = '019fb300-0000-7000-8000-000000000001';
	await run(
		stmt(
			`insert into contact (id, kind, display_name, attributes, created_at, updated_at)
		 values (?, 'individual', 'Ada Okafor', '{}', 0, 0)`,
			donorId
		)
	);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

/**
 * the finished deployment's bindings with a case's deploy-time values.
 */
function envWith(values: Record<string, string>): Env {
	return { ...bindings, ...values } as Env;
}

/**
 * Get Grant, answered by `answer` for every grant asked for, and the paths asked.
 *
 * `answer` returning a promise that never settles is Chariot hanging.
 */
function chariotAnswers(answer: (grantId: string) => Response | Promise<Response>): {
	readonly reads: string[];
} {
	const reads: string[] = [];
	vi.stubGlobal('fetch', async (input: Request | string | URL, init?: RequestInit) => {
		const request = input instanceof Request ? input : new Request(String(input), init);
		const path = new URL(request.url).pathname;
		reads.push(`${request.method} ${path}`);
		return answer(decodeURIComponent(path.split('/').at(-1) ?? ''));
	});
	return { reads };
}

/** a grant still on its way, as Get Grant answers it. */
function pendingGrant(id: string, trackingId: string) {
	return {
		id,
		workflowSessionId: 'cfe09e64-6a74-4dab-a565-361185a6f248',
		fundId: 'daf-id',
		amount: 12_300,
		trackingId,
		createdAt: '2026-09-14T12:00:00.000Z',
		updatedAt: '2026-09-14T12:00:00.000Z',
		status: 'Initiated'
	};
}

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

/** one gift, written past drizzle: what this page reads is columns. */
async function gift(
	over: {
		id?: string;
		/** the fee the donor covered, held in the gift's 123.45. */
		feeMinor?: number;
		note?: string | null;
		receivedAt?: number;
		recurringId?: string | null;
		tributeKind?: string | null;
		tributeHonoree?: string | null;
		programId?: string | null;
	} = {}
) {
	const {
		id = '019fb300-0000-7000-8000-000000000002',
		feeMinor = 0,
		note = null,
		receivedAt = Date.UTC(2026, 6, 4, 23, 30),
		recurringId = null,
		tributeKind = null,
		tributeHonoree = null,
		programId = null
	} = over;
	await run(
		stmt(
			`insert into donation (id, contact_id, total_minor, fee_minor, currency, received_at, source, note,
		                       recurring_id, tribute_kind, tribute_honoree, program_id, created_at)
		 values (?, ?, 12345, ?, 'USD', ?, 'Annual appeal', ?, ?, ?, ?, ?, 0)`,
			id,
			donorId,
			feeMinor,
			receivedAt,
			note,
			recurringId,
			tributeKind,
			tributeHonoree,
			programId
		)
	);
	return id;
}

/**
 * one settlement attempt against a gift, written past drizzle for the same reason `gift` is.
 *
 * `provider` is passed rather than defaulted, because the column being nullable is half of what
 * these cases are about: a gift no processor stands behind is a row with a rail and no provider.
 */
async function attempt(
	donationId: string,
	over: {
		id?: string;
		method?: string;
		provider?: string | null;
		status?: string;
		coin?: string | null;
		coinAmount?: string | null;
		parentPaymentId?: string | null;
		providerReference?: string | null;
	} = {}
) {
	const {
		id = '019fb300-0000-7000-8000-000000000009',
		method = 'card',
		provider = 'stripe',
		status = 'succeeded',
		coin = null,
		coinAmount = null,
		parentPaymentId = null,
		providerReference = null
	} = over;
	await run(
		stmt(
			`insert into payment (id, donation_id, amount_minor, currency, direction, method, status,
		                      provider, provider_txn_id, occurred_at, created_at, coin, coin_amount,
		                      parent_payment_id, provider_reference)
		 values (?, ?, 12345, 'USD', 'inbound', ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)`,
			id,
			donationId,
			method,
			status,
			provider,
			provider === null ? null : `txn_${id}`,
			coin,
			coinAmount,
			parentPaymentId,
			providerReference
		)
	);
}

/** the standing commitment a repeating charge is collected under, and the form it was made on. */
async function commitment() {
	const formId = 'frm_giftslistrepeat1';
	const id = '019fb300-0000-7000-8000-00000000000a';
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
		                   suggested_amounts, allowed_origins, created_at, updated_at)
		 values (?, 'General Fund', 'live', ?, 'USD', 500, 1000000, '[]', '[]', 0, 0)`,
			formId,
			revenueAccountId
		)
	);
	await run(
		stmt(
			`insert into recurring_plan (id, contact_id, form_id, amount_minor, currency, interval,
		                             status, provider, provider_subscription_id,
		                             provider_customer_id, started_at, next_charge_at, ended_at,
		                             created_at, updated_at)
		 values (?, ?, ?, 12345, 'USD', 'monthly', 'active', 'stripe', 'sub_giftslist1',
		         'cus_giftslist1', 0, null, null, 0, 0)`,
			id,
			donorId,
			formId
		)
	);
	return id;
}

/**
 * what the screen is handed, off one request through the chain the deployment serves it under.
 *
 * the loader returns a plain object, so ../route-request.testing.ts answers with it as json — the
 * same serialization a browser receives, which is what makes the key sweep below a claim about
 * what crosses rather than about what was constructed.
 */
async function runLoad(configEnv?: Env, search = '') {
	const response = await request(
		new Request(`${ORIGIN}/admin/donations${search}`, { headers: { cookie } }),
		configEnv === undefined ? undefined : { env: configEnv }
	);
	expect(response.status).toBe(200);
	return (await response.json()) as {
		donations: {
			id: string;
			donorName: string;
			donorEmail: string | null;
			amount: { currency: string; figure: string; quoted: string | null; frequency: string };
			receivedOn?: string;
			receivedAt?: string;
			origin: { label: string; name: string | null } | null;
			note: string | null;
			noteStanding: string;
			status: string;
			method: string | null;
			tribute: { kind: string; honoree: string } | null;
			program: { id: string; name: string } | null;
			trackingId: string | null;
			match: { status: string | null; employer: string | null } | null;
		}[];
		next: string | null;
		filters: { param: string; options: { value: string; label: string }[] }[];
		filtered: boolean;
	};
}

/** a match row on the gift `donationId`, holding these columns. */
async function matchRow(
	donationId: string,
	columns: Record<string, string | number> = {}
): Promise<void> {
	const names = Object.keys(columns);
	await run(
		stmt(
			`insert into gift_match (id, donation_id, token, created_at${names.map((n) => `, ${n}`).join('')})
			 values (?, ?, ?, 0${names.map(() => ', ?').join('')})`,
			`${donationId.slice(0, -4)}f${donationId.slice(-3)}`,
			donationId,
			`${donationId.slice(-4)}abcdefghjkmnpqrstvwxyz012345`,
			...Object.values(columns)
		)
	);
}

describe('/admin/donations — a note on the donate page', () => {
	afterEach(async () => {
		for (const table of [
			'dispute',
			'zapier_delivery',
			'quickbooks_sync',
			'ledger_entry',
			'entry_group',
			'line_item',
			'payment',
			'gift_match',
			'donation',
			'page'
		]) {
			await run(stmt(`delete from ${table}`));
		}
	});

	it('says which notes are on the page and which are hidden', async () => {
		const { formId: pageForm } = await ensureDonationPage(db);
		const shown = await noteGift(db, pageForm, { note: 'shown', noteOnPage: 'named' });
		const hidden = await noteGift(db, pageForm, { note: 'hidden', noteOnPage: 'named' });
		await setNoteHidden(db, hidden.donationId, true, new Date());
		const pending = await noteGift(db, pageForm, {
			note: 'pending',
			noteOnPage: 'named',
			settles: false
		});

		const rows = new Map((await runLoad()).donations.map((d) => [d.id, d.noteStanding]));

		expect([shown, hidden, pending].map(({ donationId }) => rows.get(donationId))).toEqual([
			'shown',
			'hidden',
			'private'
		]);
	});
});

describe('/admin/donations load', () => {
	it('formats the amount from the minor units the column holds', async () => {
		await gift();
		const { donations } = await runLoad();
		expect(donations[0]?.amount).toMatchObject({ currency: 'USD', figure: '123.45' });
	});

	it('hands over the instant a gift was given, for the page to write in the viewer’s zone', async () => {
		// 23:30 UTC is the next day east of Greenwich, so a day cut here would be UTC's day and not
		// the viewer's ($lib/admin/viewer-time.ts).
		const id = await gift();
		await attempt(id);
		const [row] = (await runLoad()).donations;
		expect(row?.receivedAt).toBe('2026-07-04T23:30:00.000Z');
		expect(row?.receivedOn).toBeUndefined();
	});

	it('hands over the day of a gift that arrived in hand, which is a date and no instant', async () => {
		// `recordGiftInHand` stores the day typed as that day's UTC midnight, so the day is UTC's.
		for (const method of ['cash', 'check']) {
			await run(stmt('delete from payment'));
			await run(stmt('delete from gift_match'));
			await run(stmt('delete from donation'));
			const id = await gift({ receivedAt: Date.UTC(2026, 6, 4) });
			await attempt(id, { method, provider: null });
			const [row] = (await runLoad()).donations;
			expect(row?.receivedOn).toBe('2026-07-04');
			expect(row?.receivedAt).toBeUndefined();
		}
	});

	it('hands the state over as a value, for the page to put a word to', async () => {
		// the word an operator reads is `DONATION_STATUS_LABELS` in `$lib/donations/statuses.ts`,
		// which a component may import — so the label is not built here. a state the page has no
		// word for is a type error rather than a blank on a screen.
		const id = await gift();
		const { donations } = await runLoad();
		expect(donations[0]?.status).toBe('pending');

		await run(
			stmt(
				`insert into payment (id, donation_id, amount_minor, currency, direction, method, status, occurred_at, created_at)
			 values ('019fb300-0000-7000-8000-000000000009', ?, 12345, 'USD', 'inbound', 'card', 'succeeded', 0, 0)`,
				id
			)
		);
		expect((await runLoad()).donations[0]?.status).toBe('completed');
	});

	it('carries the donor’s message through untouched', async () => {
		// stored and never shown is the defect this screen exists to close, and a truncated
		// message is the same defect with a nicer table.
		const message = 'In memory of my mother, who taught at the school for thirty years. '.repeat(4);
		await gift({ note: message });
		expect((await runLoad()).donations[0]?.note).toBe(message);
	});

	it('says a note the donor kept to themselves is on no page', async () => {
		await gift({ note: 'just for you' });
		expect((await runLoad()).donations[0]?.noteStanding).toBe('private');
	});

	it('hands over the donor’s name and email address', async () => {
		await run(stmt("update contact set primary_email = 'ada@example.org' where id = ?", donorId));
		await gift();
		expect((await runLoad()).donations[0]).toMatchObject({
			donorName: 'Ada Okafor',
			donorEmail: 'ada@example.org'
		});
	});

	it('publishes nothing the page does not render', async () => {
		// a column reaches a browser by being selected. the projection is what stops the next one
		// added to `donation` from doing so by default.
		await gift();
		const [row] = (await runLoad()).donations;
		expect(Object.keys(row ?? {}).sort()).toEqual([
			'amount',
			'donorEmail',
			'donorName',
			'id',
			'match',
			'method',
			'note',
			'noteStanding',
			'origin',
			'program',
			'receivedAt',
			'status',
			'trackingId',
			'tribute'
		]);
	});

	it('hands the dedication over as a value, for the page to put the phrase to', async () => {
		// the kind and never the sentence. `TRIBUTE_KIND_LABELS` in `@better-giving/form/v1` is what
		// the page writes it out with — the same split `status` takes, and the reason a third kind
		// would be a type error there rather than a blank on a screen.
		await gift({ tributeKind: 'memory', tributeHonoree: 'Margaret Chen' });
		const [row] = (await runLoad()).donations;
		expect(row?.tribute).toEqual({ kind: 'memory', honoree: 'Margaret Chen' });
	});

	it('names the cause a gift was credited to, with the id its name links to', async () => {
		const programId = '019fb300-0000-7000-8000-0000000000b1';
		await run(
			stmt(
				`insert into program (id, name, status, created_at, updated_at)
			 values (?, 'Clean water', 'active', 0, 0)`,
				programId
			)
		);
		await gift({ programId });

		expect((await runLoad()).donations[0]?.program).toEqual({ id: programId, name: 'Clean water' });
	});

	it('leaves a gift credited to no cause with no program', async () => {
		await gift();
		expect((await runLoad()).donations[0]?.program).toBeNull();
	});

	it('leaves a gift given for nobody with no dedication', async () => {
		await gift();
		expect((await runLoad()).donations[0]?.tribute).toBeNull();
	});

	it('never publishes who the donor asked us to tell', async () => {
		// the recipient is operational state, and the column that reports it —
		// `tribute_notified_at` — is written by nothing yet. it is a third party's address the donor
		// typed, and the donor is not who reads this screen.
		const id = await gift({ tributeKind: 'honor', tributeHonoree: 'Margaret Chen' });
		await run(
			stmt(
				`update donation set tribute_notify_name = 'Iris Chen',
			                     tribute_notify_email = 'iris@example.org',
			                     tribute_notify_message = 'Thinking of Iris.' where id = ?`,
				id
			)
		);

		const { donations } = await runLoad();
		// the honoree does cross on the same row, which is what makes the absences a claim
		// about the projection rather than about an empty row.
		expect(donations[0]?.tribute?.honoree).toBe('Margaret Chen');
		expect(JSON.stringify(donations)).not.toContain('iris@example.org');
		expect(JSON.stringify(donations)).not.toContain('Iris Chen');
		expect(JSON.stringify(donations)).not.toContain('Thinking of Iris.');
	});

	it('says how often a repeating gift is given, and never sends its plan’s id', async () => {
		const plan = await commitment();
		await gift({ recurringId: plan });
		const [row] = (await runLoad()).donations;
		expect(row?.amount.frequency).toBe('Monthly');
		expect(JSON.stringify(row)).not.toContain(plan);
	});

	it('states a card gift in its own currency, given once, and what staff typed as its origin', async () => {
		await attempt(await gift());
		const [row] = (await runLoad()).donations;
		expect(row?.amount).toEqual({
			currency: 'USD',
			figure: '123.45',
			quoted: null,
			frequency: 'One-time'
		});
		expect(row?.origin).toEqual({ label: 'Annual appeal', name: null });
	});

	it('says the frequency and method chosen for a repeating gift nobody finished', async () => {
		// `recordAuthorizedGift` writes one with no plan and no payment, which is this row.
		const id = await gift();
		await run(
			stmt(
				`update donation set chosen_interval = 'monthly', chosen_method = 'paypal' where id = ?`,
				id
			)
		);
		const [row] = (await runLoad()).donations;
		expect(row).toMatchObject({
			status: 'pending',
			amount: { frequency: 'Monthly' },
			method: 'PayPal'
		});
	});

	it('states a gift without the fee the donor covered, given once or every month', async () => {
		const plan = await commitment();
		const once = await gift({ feeMinor: 545 });
		const monthly = await gift({
			id: '019fb300-0000-7000-8000-000000000003',
			feeMinor: 545,
			recurringId: plan
		});
		const uncovered = await gift({ id: '019fb300-0000-7000-8000-000000000004' });
		for (const [n, id] of [once, monthly, uncovered].entries()) {
			await attempt(id, { id: `019fb300-0000-7000-8000-00000000001${n}` });
		}

		const { donations } = await runLoad();

		expect(
			new Map(donations.map(({ id, amount }) => [id, [amount.figure, amount.frequency]]))
		).toEqual(
			new Map([
				[once, ['118.00', 'One-time']],
				[monthly, ['118.00', 'Monthly']],
				[uncovered, ['123.45', 'One-time']]
			])
		);
	});

	it('states a crypto gift in the coin that arrived, with its dollar value', async () => {
		// the code and never a name off NOWPayments' coin list: the loader asks the processor nothing.
		const id = await gift();
		await attempt(id, {
			method: 'crypto',
			provider: 'nowpayments',
			coin: 'xrp',
			coinAmount: '19.36121163'
		});
		const [row] = (await runLoad()).donations;
		expect(row?.method).toBe('Crypto');
		expect(row?.amount).toMatchObject({
			currency: 'XRP',
			figure: '19.36121163',
			quoted: '$123.45'
		});
	});

	it('states a crypto gift still waiting on its deposit in the currency it was quoted in', async () => {
		const id = await gift();
		await attempt(id, {
			method: 'crypto',
			provider: 'nowpayments',
			status: 'pending',
			coin: 'xrp'
		});
		const [row] = (await runLoad()).donations;
		expect(row?.status).toBe('pending');
		expect(row?.amount).toMatchObject({ currency: 'USD', figure: '123.45', quoted: null });
	});

	it('leaves the fee the donor covered out of a crypto gift’s dollar value, and its coin as it arrived', async () => {
		const id = await gift({ feeMinor: 545 });
		await attempt(id, {
			method: 'crypto',
			provider: 'nowpayments',
			coin: 'xrp',
			coinAmount: '19.36121163'
		});
		const [row] = (await runLoad()).donations;
		expect(row?.amount).toMatchObject({ figure: '19.36121163', quoted: '$118.00' });
	});

	it('names the rail a card gift arrived on', async () => {
		// the word and not the value, unlike `status` above: the rail vocabulary is the `payment`
		// table's own and is declared in `$lib/server/db/schema.ts`, which a component may not
		// import — so the screen is handed what it prints.
		const id = await gift();
		await attempt(id);
		expect((await runLoad()).donations[0]?.method).toBe('Card');
	});

	it('names a PayPal gift and a Venmo gift apart, on one page', async () => {
		// the pair the schema's two columns keep apart: Venmo is a rail PayPal settles, so both rows
		// carry `provider = 'paypal'`, and only `method` tells them apart. a screen reading the provider
		// would call a Venmo gift PayPal, which is a processor the donor never saw — and both on
		// one page is what makes that a difference the case can see.
		const paypal = await gift({
			id: '019fb300-0000-7000-8000-00000000000b',
			receivedAt: Date.UTC(2026, 6, 5)
		});
		await attempt(paypal, { id: '019fb300-0000-7000-8000-00000000000c', method: 'paypal' });
		const venmo = await gift({
			id: '019fb300-0000-7000-8000-00000000000d',
			receivedAt: Date.UTC(2026, 6, 4)
		});
		await attempt(venmo, {
			id: '019fb300-0000-7000-8000-00000000000e',
			method: 'venmo',
			provider: 'paypal'
		});

		// newest first, which is the order this list is read in.
		const { donations } = await runLoad();
		expect(donations.map((d) => d.method)).toEqual(['PayPal', 'Venmo']);
	});

	it('never sends the processor that moved the money', async () => {
		// the narrowing that makes "no sentence names a processor that did not move the money"
		// structural rather than a copy review: nothing on this screen sends an operator to a
		// processor's dashboard, so the provider stops at the loader and cannot be printed by
		// anything downstream.
		const id = await gift();
		await attempt(id, { method: 'venmo', provider: 'paypal' });
		const { donations } = await runLoad();
		expect(donations[0]?.method).toBe('Venmo');
		expect(JSON.stringify(donations)).not.toContain('paypal');
		expect(JSON.stringify(donations)).not.toContain('stripe');
	});

	it('names the rail alone on a gift no processor stands behind', async () => {
		// a cheque a staff member entered. `payment.provider` is nullable, and a rail with nothing
		// behind it is named by the rail — inventing a processor for it is worse than naming none.
		const id = await gift();
		await attempt(id, { method: 'check', provider: null });
		const { donations } = await runLoad();
		expect(donations[0]?.method).toBe('Cheque');
		expect(JSON.stringify(donations)).not.toContain('manual');
	});

	it('lists a repeat deposit as a gift of its own, and never the payment it followed', async () => {
		const first = await gift({
			id: '019fb300-0000-7000-8000-00000000000b',
			receivedAt: Date.UTC(2026, 6, 4)
		});
		const firstPayment = '019fb300-0000-7000-8000-00000000000c';
		await attempt(first, {
			id: firstPayment,
			method: 'crypto',
			provider: 'nowpayments',
			coin: 'xrp',
			coinAmount: '19.36121163'
		});
		const repeat = await gift({
			id: '019fb300-0000-7000-8000-00000000000d',
			receivedAt: Date.UTC(2026, 6, 5)
		});
		await attempt(repeat, {
			id: '019fb300-0000-7000-8000-00000000000e',
			method: 'crypto',
			provider: 'nowpayments',
			coin: 'xrp',
			coinAmount: '2.5',
			parentPaymentId: firstPayment
		});

		const { donations } = await runLoad();
		expect(donations.map((d) => [d.id, d.amount.figure])).toEqual([
			[repeat, '2.5'],
			[first, '19.36121163']
		]);
		expect(JSON.stringify(donations)).not.toContain(firstPayment);
	});

	it('leaves a gift with no attempt and no chosen rail with no rail', async () => {
		// a gift is written with its own attempt or with the rail chosen for it, so this is a shape the
		// app does not produce, and the page draws the absence rather than a rail nobody used.
		await gift();
		expect((await runLoad()).donations[0]?.method).toBeNull();
	});

	it('reads the tracking id of a grant still on its way from Chariot, where none is stored', async () => {
		// the organisation marks a grant received in Chariot's dashboard, matching the fund's payment
		// by this id. a grant written before the id was stored is asked about live.
		const id = await gift();
		await attempt(id, { method: 'daf', provider: 'chariot', status: 'pending' });
		const { reads } = chariotAnswers((grantId) =>
			Response.json(pendingGrant(grantId, 'L9E182VBGP'))
		);

		const { donations } = await runLoad(envWith(CHARIOT_CONFIGURED));
		expect(donations[0]?.trackingId).toBe('L9E182VBGP');
		expect(reads).toEqual(['GET /v1/grants/txn_019fb300-0000-7000-8000-000000000009']);
	});

	it('draws the page without the id when Chariot refuses', async () => {
		const id = await gift();
		await attempt(id, { method: 'daf', provider: 'chariot', status: 'pending' });
		chariotAnswers(() => Response.json({ title: 'Internal Server Error' }, { status: 500 }));

		const { donations } = await runLoad(envWith(CHARIOT_CONFIGURED));
		expect(donations[0]?.status).toBe('pending');
		expect(donations[0]?.trackingId).toBeNull();
	});

	it('draws the page without the id when Chariot does not answer in time', async () => {
		const id = await gift();
		await attempt(id, { method: 'daf', provider: 'chariot', status: 'pending' });
		chariotAnswers(() => new Promise<Response>(() => {}));
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

		const loading = runLoad(envWith(CHARIOT_CONFIGURED));
		await vi.waitUntil(() => vi.getTimerCount() > 0);
		await vi.advanceTimersByTimeAsync(TRACKING_ID_BUDGET_MS);
		const { donations } = await loading;
		expect(donations[0]?.trackingId).toBeNull();
	});

	it('asks Chariot nothing about a gift that is not a grant still on its way', async () => {
		const card = await gift({ id: '019fb300-0000-7000-8000-00000000000b' });
		await attempt(card, { id: '019fb300-0000-7000-8000-00000000000c', status: 'pending' });
		const received = await gift({ id: '019fb300-0000-7000-8000-00000000000d' });
		await attempt(received, {
			id: '019fb300-0000-7000-8000-00000000000e',
			method: 'daf',
			provider: 'chariot'
		});
		const { reads } = chariotAnswers((grantId) =>
			Response.json(pendingGrant(grantId, 'L9E182VBGP'))
		);

		const { donations } = await runLoad(envWith(CHARIOT_CONFIGURED));
		expect(reads).toEqual([]);
		expect(donations.map((d) => d.trackingId)).toEqual([null, null]);
	});

	it('draws the tracking id stored on a grant that has settled', async () => {
		const id = await gift();
		await attempt(id, { method: 'daf', provider: 'chariot', providerReference: 'L9E182VBGP' });

		const { donations } = await runLoad();
		expect(donations[0]?.trackingId).toBe('L9E182VBGP');
	});

	it('draws the tracking id stored on a grant still on its way, asking Chariot nothing', async () => {
		const id = await gift();
		await attempt(id, {
			method: 'daf',
			provider: 'chariot',
			status: 'pending',
			providerReference: 'L9E182VBGP'
		});
		const { reads } = chariotAnswers((grantId) =>
			Response.json(pendingGrant(grantId, 'LIVEANSWER'))
		);

		const { donations } = await runLoad(envWith(CHARIOT_CONFIGURED));
		expect(reads).toEqual([]);
		expect(donations[0]?.trackingId).toBe('L9E182VBGP');
	});

	it('draws no tracking id on a gift Chariot did not move, whatever its payment stores', async () => {
		const id = await gift();
		await attempt(id, { providerReference: 'ch_reference' });

		const { donations } = await runLoad();
		expect(donations[0]?.trackingId).toBeNull();
	});

	it('loads the gifts past the first batch under the filter it was read under', async () => {
		// the gifts the filter leaves out are the oldest, so a batch read without it lists them.
		for (let i = 0; i < DONATION_LIST_LIMIT + 4; i += 1) {
			const id = await gift({
				id: `019fb300-0000-7000-8000-${String(100 + i).padStart(12, '0')}`,
				receivedAt: Date.UTC(2026, 6, 4) + i * 60_000
			});
			await attempt(id, {
				id: `019fb300-0000-7000-8000-${String(300 + i).padStart(12, '0')}`,
				provider: null,
				status: i < 2 ? 'failed' : 'succeeded'
			});
		}

		const loaded = await runLoad(undefined, '?status=completed');
		expect(loaded.donations).toHaveLength(DONATION_LIST_LIMIT);

		const asking = new URLSearchParams({ after: loaded.next ?? '', status: 'completed' });
		const answer = await requestMore(
			new Request(`${ORIGIN}/admin/donations/more?${asking}`, { headers: { cookie } })
		);
		expect(answer.status).toBe(200);
		const batch = (await answer.json()) as { rows: typeof loaded.donations };
		expect(batch).toMatchObject({ kind: 'rows', next: null });
		expect(batch.rows.map((d) => d.receivedAt)).toEqual([
			'2026-07-04T00:03:00.000Z',
			'2026-07-04T00:02:00.000Z'
		]);
		expect(Object.keys(batch.rows[0] ?? {})).toEqual(Object.keys(loaded.donations[0] ?? {}));
	});

	it('hands back an empty list on a deployment that has taken no gifts', async () => {
		expect(await runLoad()).toMatchObject({ donations: [], next: null });
	});

	it('turns an anonymous caller away rather than listing anything', async () => {
		// the gate is on ./_app.tsx and this screen is under it, which is what puts it behind the
		// login — ../routes.spec.ts holds the other half, that the file is named so it nests there.
		await gift();
		const response = await request(new Request(`${ORIGIN}/admin/donations`));
		expect(response.status).toBe(303);
		expect(response.headers.get('location')).toContain('/login');
	});
});

describe('/admin/donations — the Status and Method filters', () => {
	it('hands the screen its three filters in column order, each value with its word', async () => {
		const { filters } = await runLoad();
		expect(filters.map((f) => f.param)).toEqual(['method', 'match', 'status']);
		const method = filters.find((f) => f.param === 'method');
		expect(method?.options).toContainEqual({ value: 'ach', label: 'Bank transfer' });
	});

	it('keeps the gifts both filters name, and every gift on neither', async () => {
		const card = await gift({ id: '019fb300-0000-7000-8000-000000000101' });
		await attempt(card, { id: '019fb300-0000-7000-8000-000000000201' });
		const venmo = await gift({ id: '019fb300-0000-7000-8000-000000000102' });
		await attempt(venmo, { id: '019fb300-0000-7000-8000-000000000202', method: 'venmo' });
		const failed = await gift({ id: '019fb300-0000-7000-8000-000000000103' });
		await attempt(failed, { id: '019fb300-0000-7000-8000-000000000203', status: 'failed' });

		const both = await runLoad(undefined, '?status=completed&method=CARD,card');
		expect(both.filtered).toBe(true);
		expect(both.donations.map((d) => d.id)).toEqual([card]);

		const statusOnly = await runLoad(undefined, '?status=failed,bogus');
		expect(statusOnly.donations.map((d) => d.id)).toEqual([failed]);

		const neither = await runLoad(undefined, '?status=all&method=');
		expect(neither.filtered).toBe(false);
		expect(neither.donations).toHaveLength(3);
	});
});

describe('/admin/donations — the Match filter', () => {
	/** one gift per word, one with a row naming nobody, and one recorded before matching. */
	async function seedEveryState() {
		const ids: Record<string, string> = {};
		const seeded: [string, Record<string, string | number> | null][] = [
			[
				'voided',
				{ employer: 'Northwind', voided_at: 2, voided_by: 'system', void_reason: 'Gift refunded' }
			],
			['matched', { employer: 'Northwind', matched_at: 1, matched_by: 's', pack_sent_at: 1 }],
			['filed', { employer: 'Northwind', filed_at: 1, filed_by: 'donor' }],
			['send_failed', { employer: 'Northwind', pack_failed_at: 1 }],
			['reminded', { employer: 'Northwind', pack_sent_at: 1, reminded_at: 2 }],
			['pack_sent', { employer: 'Northwind', pack_sent_at: 1 }],
			['untouched', {}],
			['before', null]
		];
		for (const [at, [word, columns]] of seeded.entries()) {
			const id = await gift({
				id: `019fb300-0000-7000-8000-0000000001${String(at).padStart(2, '0')}`,
				receivedAt: Date.UTC(2026, 6, 4, at)
			});
			if (columns !== null) await matchRow(id, columns);
			ids[word] = id;
		}
		return ids;
	}

	it('lists every gift under Any, each with its word and employer', async () => {
		const ids = await seedEveryState();
		const loaded = await runLoad();
		const byId = new Map(loaded.donations.map((d) => [d.id, d.match]));

		expect(loaded.filtered).toBe(false);
		expect(byId.size).toBe(8);
		expect(byId.get(ids.reminded ?? '')).toEqual({ status: 'reminded', employer: 'Northwind' });
		expect(byId.get(ids.untouched ?? '')).toEqual({ status: null, employer: null });
		expect(byId.get(ids.before ?? '')).toBeNull();
	});

	it.each(['voided', 'matched', 'filed', 'send_failed', 'reminded', 'pack_sent'] as const)(
		'keeps exactly the gift whose word is %s',
		async (word) => {
			const ids = await seedEveryState();
			const loaded = await runLoad(undefined, `?match=${word}`);

			expect(loaded.filtered).toBe(true);
			expect(loaded.donations.map((d) => d.id)).toEqual([ids[word]]);
		}
	);

	it('keeps a gift whose match names no employer under No employer named', async () => {
		const ids = await seedEveryState();
		const kept = (await runLoad(undefined, '?match=no_employer')).donations.map((d) => d.id);

		expect(kept).toContain(ids.untouched);
		expect(kept).not.toContain(ids.reminded);
	});

	it('reads an empty, unknown or `all` filter as every gift rather than refusing it', async () => {
		await seedEveryState();
		for (const search of ['?match=', '?match=bogus', '?match=all', '?match=all,voided']) {
			const loaded = await runLoad(undefined, search);
			expect(loaded.filtered).toBe(false);
			expect(loaded.donations).toHaveLength(8);
		}
	});

	it('reads a hand-typed list: case folded, unknown dropped, a repeat once, words or’d', async () => {
		const ids = await seedEveryState();
		const loaded = await runLoad(undefined, '?match=%20VOIDED,bogus,matched,voided');

		expect(loaded.filtered).toBe(true);
		expect(loaded.donations.map((d) => d.id).sort()).toEqual([ids.voided, ids.matched].sort());
	});

	it('names the employer for staff and never sends the void reason', async () => {
		const ids = await seedEveryState();
		const loaded = await runLoad();
		const voided = loaded.donations.find((d) => d.id === ids.voided);

		expect(voided?.match).toEqual({ status: 'voided', employer: 'Northwind' });
		expect(JSON.stringify(loaded)).not.toContain('Gift refunded');
	});
});
