import { eq } from 'drizzle-orm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, isRouteErrorResponse, type LoaderFunction } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONNECT_LINK_LIFETIME_MS, mintConnectState } from '$lib/server/accounting/connect-link';
import {
	readQuickbooksConnection,
	saveQuickbooksAccounts
} from '$lib/server/accounting/connection';
import { sendDueEntries } from '$lib/server/accounting/deliver';
import { createAccountingProvider } from '$lib/server/accounting/factory';
import { outboxStatements } from '$lib/server/accounting/outbox';
import { postCorrection } from '$lib/server/books/correct';
import { postableId } from '$lib/server/db/accounts';
import { createDb, type Db } from '$lib/server/db/client';
import { contact, donation, entryGroup, payment, quickbooksSync } from '$lib/server/db/schema';
import { post, postingStatements } from '$lib/server/ledger/posting';
import { requiredCredentials } from '$lib/server/payments/factory';
import {
	failed,
	type AccountingProvider,
	type AccountingResult,
	type CompanyIdentity,
	type LedgerAccount,
	type TokenPair
} from '$lib/server/accounting/provider';
import { SIGNING_KEY_UNREADABLE } from '$lib/server/auth/signing-key';
import { withSigningKeyUnreadable } from '$lib/server/auth/signing-key.testing';
import { requestContext } from '../request-context';
import * as callback from './quickbooks.callback';
import type { Route } from './+types/quickbooks.callback';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { createDeferredWork } from '$lib/server/runtime/deferred';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';

/** this deployment's signing key, set as the variable so a case can mint a `state` with it. */
const SECRET = 'a-signing-key-as-long-as-a-real-one-would-be';

/** the deploy-time values a request reads: the signing key alone, and the spec limiters. */
const env = readEnv({ BETTER_AUTH_SECRET: SECRET }, specRateLimiters());

// the trip back from Intuit, answered against a real database.
//
// a db spec because what these cases are about is rows: that a refused round trip writes nothing at
// all, that one that landed leaves a connection carrying the realm Intuit named, and what that
// connect queues. the provider is stood in for because nothing here is about Intuit's wire —
// $lib/server/accounting/quickbooks.spec.ts holds that side — and a refusal is handed over as the
// port's own `failed(...)` so the two cannot disagree about what a reason is called.
//
// the loader is run through react router's own matcher rather than called, so a refusal's status
// and the `set-cookie` it carries are read off the context the framework builds — the same reason
// ./login.db.spec.ts gives.

const OWN = 'https://give.example.workers.dev';
/** the second hostname the same deployment answers on, and the one an operator pinned it to. */
const PINNED = 'https://donate.example.org';
const REALM = '4620816365';
const OTHER_REALM = '9130357744';
/** the shared return address and this deployment's label there. */
const SHARED = 'https://give.example.net/quickbooks/callback';
const LABEL = 'hope-house';
const SHARED_RETURN = { QUICKBOOKS_REDIRECT_URI: SHARED, QUICKBOOKS_SITE_LABEL: LABEL };

/** a `state` as ./quickbooks.connect.tsx mints one, with no label. */
let STATE: string;

beforeAll(async () => {
	STATE = await mintConnectState({ secret: SECRET, label: null, now: new Date() });
});

/** the cookie a browser carries back with `state` in it. */
const carrying = (state: string): string => `__Host-quickbooks_connect_state=${state}`;

/** a chart holding an account for income, fees and undeposited funds, and a bank nothing posts to. */
const CHART: readonly LedgerAccount[] = [
	{
		id: '84',
		name: 'Accounts Receivable (A/R)',
		type: 'Accounts Receivable',
		subType: 'AccountsReceivable',
		classification: 'Asset'
	},
	{
		id: '4',
		name: 'Undeposited Funds',
		type: 'Other Current Asset',
		subType: 'UndepositedFunds',
		classification: 'Asset'
	},
	{ id: '35', name: 'Checking', type: 'Bank', subType: 'Checking', classification: 'Asset' },
	{
		id: '79',
		name: 'Donations',
		type: 'Income',
		subType: 'NonProfitIncome',
		classification: 'Revenue'
	},
	{
		id: '80',
		name: 'Bank charges',
		type: 'Expense',
		subType: 'BankCharges',
		classification: 'Expense'
	}
];

const TOKENS: TokenPair = {
	accessToken: 'access-one',
	accessTokenExpiresAt: new Date('2026-03-01T11:00:00.000Z'),
	refreshToken: 'refresh-one',
	refreshTokenExpiresAt: new Date('2026-06-01T10:00:00.000Z')
};

/** what the port answers this route, per case. the real adapter is never reached. */
const stub = vi.hoisted(() => ({
	exchanged: null as AccountingResult<TokenPair> | null,
	company: null as AccountingResult<CompanyIdentity> | null,
	accounts: null as AccountingResult<readonly LedgerAccount[]> | null,
	/** a chart read that throws rather than answering, as a database or network fault would. */
	chartThrows: false,
	chartReads: 0,
	/** what else happens in the deployment while Intuit is answering the chart read. */
	duringChartRead: null as (() => Promise<void>) | null,
	/** the names of the holding accounts the fill asked the company to make. */
	made: [] as string[],
	exchanges: 0,
	/** the address the exchange was made against, which Intuit compares byte for byte. */
	redirectUri: null as string | null
}));

vi.mock('$lib/server/accounting/factory', () => ({
	createAccountingProvider: (): AccountingProvider => {
		// every arm, so the stub is the port rather than a cast over part of it — and the four this
		// route never calls refuse loudly, which is what turns a route that reached for one into a
		// failing case instead of an undefined.
		const unasked = async () => failed('internal_error', 'this route does not call this arm');
		return {
			exchangeCode: async (input) => {
				stub.exchanges += 1;
				stub.redirectUri = input.redirectUri;
				return stub.exchanged ?? failed('internal_error', 'no case set an exchange');
			},
			readCompany: async () => stub.company ?? failed('internal_error', 'no case set a company'),
			listAccounts: async () => {
				stub.chartReads += 1;
				await stub.duringChartRead?.();
				if (stub.chartThrows) throw new Error('D1_ERROR: the chart read fell over');
				return stub.accounts ?? failed('internal_error', 'no case set a chart');
			},
			createHoldingAccount: async (name) => {
				stub.made.push(name);
				return {
					ok: true,
					value: {
						id: `made-${stub.made.length}`,
						name,
						type: 'Other Current Asset',
						subType: 'OtherCurrentAssets',
						classification: 'Asset'
					}
				};
			},
			sendGift: unasked,
			sendCorrection: unasked,
			sendReversal: unasked,
			authorizeUrl: unasked,
			revokeTokens: unasked
		};
	}
}));

let db: Db;

beforeEach(async () => {
	db = createDb(client);
	for (const table of [
		'quickbooks_sync',
		'quickbooks_connection',
		'ledger_entry',
		'entry_group',
		'payment',
		'gift_match',
		'donation',
		'contact',
		'auth_user'
	]) {
		await run(stmt(`delete from ${table}`));
	}
	stub.exchanged = { ok: true, value: TOKENS };
	stub.company = { ok: true, value: { companyId: REALM, companyName: 'Hope Foundation' } };
	stub.accounts = null;
	stub.chartThrows = false;
	stub.chartReads = 0;
	stub.duringChartRead = null;
	stub.made = [];
	stub.exchanges = 0;
	stub.redirectUri = null;
});

/** the spec env with this deployment's values. */
function envWith(values: Record<string, string | undefined>): Env {
	return { ...env, ...values } as Env;
}

const ROUTE_ID = 'quickbooks-callback';
const handler = createStaticHandler([
	{
		id: ROUTE_ID,
		path: 'quickbooks/callback',
		loader: callback.loader as unknown as LoaderFunction
	}
]);

type LoaderData = Route.ComponentProps['loaderData'];

/** the trip back, as Intuit makes it: a code, the realm it is for, and the `state` that went out. */
async function back(
	query: Record<string, string> = { code: 'intuit-code', realmId: REALM, state: STATE },
	cookie: string | null = `__Host-quickbooks_connect_state=${STATE}`,
	vars: Record<string, string | undefined> = {}
): Promise<{ status: number; data: LoaderData; headers: Headers }> {
	const url = new URL(`${OWN}/quickbooks/callback`);
	for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
	const answered = await handler.query(
		new Request(url, { headers: cookie === null ? {} : { cookie } }),
		{
			requestContext: requestContext({ env: envWith(vars), deferred: createDeferredWork(), client })
		}
	);
	if (answered instanceof Response) throw new Error(`the loader short-circuited`);
	return {
		status: answered.statusCode,
		data: answered.loaderData[ROUTE_ID] as LoaderData,
		headers: answered.loaderHeaders[ROUTE_ID] ?? new Headers()
	};
}

/** every variable Stripe needs set, so the deployment reads as taking gifts through Stripe. */
const TAKES_STRIPE = Object.fromEntries(
	requiredCredentials('stripe').map((variable) => [variable, `${variable.toLowerCase()}-set`])
);

/** a connection's accounts with none picked, which a moved connection holds until someone saves. */
const NONE_PICKED = {
	income: null,
	fee: null,
	stripeBalance: null,
	paypalBalance: null,
	chariotBalance: null,
	nowpaymentsBalance: null,
	undepositedFunds: null
};

/**
 * a 100.00 gift sent to `sentTo`, and a refund of it the books took while no company was connected:
 * its group written, and no queue row, because the settle-time gate found no connection.
 */
async function sentGiftRefundedWhileDisconnected(sentTo = REALM): Promise<void> {
	const contactId = crypto.randomUUID();
	const donationId = crypto.randomUUID();
	const giftId = crypto.randomUUID();
	const refundId = crypto.randomUUID();
	const at = new Date('2026-02-01T10:00:00.000Z');
	const moved = (sourceType: 'payment' | 'refund', sourceId: string, sign: 1 | -1) =>
		post({
			sourceType,
			sourceId,
			currency: 'USD',
			occurredAt: at,
			memo: null,
			lines: [
				{ accountId: postableId('undepositedFunds'), amountMinor: sign * 10_000 },
				{ accountId: postableId('donationsDeductible'), amountMinor: -sign * 10_000 }
			]
		});
	const gift = moved('payment', giftId, 1);
	const refund = moved('refund', refundId, -1);
	const giftGroup = gift.group.id;
	if (giftGroup === undefined) throw new Error('post() minted no entry group id');
	const paid = {
		donationId,
		currency: 'USD',
		method: 'card',
		status: 'succeeded',
		provider: 'stripe'
	} as const;
	await db.batch([
		db.insert(contact).values({ id: contactId, kind: 'individual', displayName: 'Ada Lovelace' }),
		db.insert(donation).values({
			id: donationId,
			contactId,
			totalMinor: 10_000,
			currency: 'USD',
			receivedAt: at
		}),
		db.insert(payment).values({
			...paid,
			id: giftId,
			amountMinor: 10_000,
			direction: 'inbound',
			providerTxnId: 'pi_1',
			occurredAt: at
		}),
		db.insert(payment).values({
			...paid,
			id: refundId,
			amountMinor: 10_000,
			direction: 'refund',
			parentPaymentId: giftId,
			providerTxnId: 're_1',
			occurredAt: at
		}),
		...postingStatements(db, gift),
		...postingStatements(db, refund),
		db.insert(quickbooksSync).values({
			entryGroupId: giftGroup,
			status: 'sent',
			attempts: 1,
			remoteId: '42',
			realmId: sentTo
		})
	]);
}

/** the page drawn from what the loader handed it; the cast is the props react router injects. */
function markup(loaderData: LoaderData): string {
	return renderToStaticMarkup(
		createElement(callback.default, { loaderData } as unknown as Route.ComponentProps)
	);
}

describe('GET /quickbooks/callback', () => {
	it('connects the company Intuit named and labels it with what it is called', async () => {
		const answered = await back();

		expect(answered.status).toBe(200);
		expect(answered.data).toEqual({ outcome: 'connected', companyName: 'Hope Foundation' });
		expect(await readQuickbooksConnection(db)).toMatchObject({
			realmId: REALM,
			companyName: 'Hope Foundation'
		});
		// the accounts are filled from the chart on the way through, so the page sends nobody to pick them.
		const page = markup(answered.data);
		expect(page).toContain('Hope Foundation is connected');
		expect(page).toContain('Back to QuickBooks');
		expect(page).not.toContain('choose which accounts');
	});

	// Intuit compares the `redirect_uri` on the exchange against the one the consent screen was
	// opened with, byte for byte. both are built from the pin where there is one, so a deployment
	// answering on a second hostname exchanges against the address it registered rather than the
	// one this browser happened to arrive on.
	it('exchanges against the address this deployment is pinned to', async () => {
		await back(undefined, undefined, { BETTER_AUTH_URL: PINNED });

		expect(stub.redirectUri).toBe(`${PINNED}/quickbooks/callback`);
	});

	it('exchanges against the host it was reached on where nothing is pinned', async () => {
		await back();

		expect(stub.redirectUri).toBe(`${OWN}/quickbooks/callback`);
	});

	it('leaves the connection standing where the company name could not be read', async () => {
		stub.company = failed('rate_limited', 'Intuit is throttling this app.');

		const answered = await back();

		expect(answered.data).toEqual({ outcome: 'connected', companyName: null });
		expect(await readQuickbooksConnection(db)).toMatchObject({ realmId: REALM, companyName: null });
	});

	it('fills the accounts from the company’s own chart, and never the bank', async () => {
		stub.accounts = { ok: true, value: CHART };

		const answered = await back();

		expect(answered.data).toEqual({ outcome: 'connected', companyName: 'Hope Foundation' });
		expect((await readQuickbooksConnection(db))?.accounts).toEqual({
			...NONE_PICKED,
			income: { id: '79', name: 'Donations' },
			fee: { id: '80', name: 'Bank charges' },
			undepositedFunds: { id: '4', name: 'Undeposited Funds' }
		});
	});

	it('fills the roles the chart names and leaves the one it names none for unpicked', async () => {
		stub.accounts = { ok: true, value: CHART.filter((account) => account.type !== 'Expense') };

		const answered = await back();

		expect(answered.data).toEqual({ outcome: 'connected', companyName: 'Hope Foundation' });
		expect(await readQuickbooksConnection(db)).toMatchObject({
			realmId: REALM,
			accounts: { income: { id: '79', name: 'Donations' }, fee: null }
		});
	});

	it('makes a holding for a processor the deployment takes gifts through where the chart has none', async () => {
		stub.accounts = { ok: true, value: CHART };

		await back(undefined, undefined, TAKES_STRIPE);

		// the chart's only asset named for nothing is a bank account, which a holding never is.
		expect(stub.made).toEqual(['Stripe balance']);
		expect((await readQuickbooksConnection(db))?.accounts).toMatchObject({
			stripeBalance: { id: 'made-1', name: 'Stripe balance' },
			paypalBalance: null
		});
	});

	it('picks the processor’s holding the chart already names rather than making one', async () => {
		const clearing: LedgerAccount = {
			id: '140',
			name: 'Stripe clearing',
			type: 'Other Current Asset',
			subType: 'OtherCurrentAssets',
			classification: 'Asset'
		};
		stub.accounts = { ok: true, value: [...CHART, clearing] };

		await back(undefined, undefined, TAKES_STRIPE);

		expect(stub.made).toEqual([]);
		expect((await readQuickbooksConnection(db))?.accounts.stripeBalance).toEqual({
			id: '140',
			name: 'Stripe clearing'
		});
	});

	it('logs why the chart could not be read, without its detail, and answers connected', async () => {
		stub.accounts = failed('rate_limited', 'Intuit is throttling realm 4620816365.');
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		const answered = await back();

		expect(answered.status).toBe(200);
		expect(answered.data).toEqual({ outcome: 'connected', companyName: 'Hope Foundation' });
		expect(logged).toHaveBeenCalledTimes(1);
		const line = logged.mock.calls[0]?.join(' ') ?? '';
		expect(line).toContain('rate_limited');
		expect(line).not.toContain('throttling');
		logged.mockRestore();
	});

	it('logs a fill that threw, without its message, and answers connected', async () => {
		stub.chartThrows = true;
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		const answered = await back();

		expect(answered.status).toBe(200);
		expect(answered.data).toEqual({ outcome: 'connected', companyName: 'Hope Foundation' });
		expect(await readQuickbooksConnection(db)).toMatchObject({
			realmId: REALM,
			accounts: NONE_PICKED
		});
		expect(logged).toHaveBeenCalledTimes(1);
		const line = logged.mock.calls[0]?.join(' ') ?? '';
		expect(line).toContain('Error');
		expect(line).not.toContain('fell over');
		logged.mockRestore();
	});

	it('reads no chart when the same company is connected again with a role already filled', async () => {
		stub.accounts = { ok: true, value: CHART.filter((account) => account.type !== 'Bank') };
		await back();

		await back();

		expect(stub.chartReads).toBe(1);
	});

	it('queues a refund made while the company was disconnected, once it is connected again', async () => {
		await sentGiftRefundedWhileDisconnected();

		await back();

		const rows = await db
			.select({ entryGroupId: quickbooksSync.entryGroupId, status: quickbooksSync.status })
			.from(quickbooksSync);
		expect(rows.map((row) => row.status).sort()).toEqual(['pending', 'sent']);
	});

	it('queues no refund of a gift another company holds, on a connect to this one', async () => {
		await sentGiftRefundedWhileDisconnected(OTHER_REALM);

		await back();

		const rows = await db.select({ status: quickbooksSync.status }).from(quickbooksSync);
		expect(rows.map((row) => row.status)).toEqual(['sent']);
	});

	it('keeps what was picked when the same company is connected again', async () => {
		stub.accounts = { ok: true, value: CHART };
		await back();
		await saveQuickbooksAccounts(db, {
			...NONE_PICKED,
			income: { id: '79', name: 'Donations' },
			fee: { id: '80', name: 'Bank charges' },
			undepositedFunds: { id: '37', name: 'Cash to bank' }
		});

		await back();

		expect((await readQuickbooksConnection(db))?.accounts.undepositedFunds).toEqual({
			id: '37',
			name: 'Cash to bank'
		});
	});

	it('refills the accounts when the same company comes back with none picked', async () => {
		stub.accounts = failed('rate_limited', 'Intuit is throttling this app.');
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await back();
		stub.accounts = { ok: true, value: CHART };

		const answered = await back();

		expect(answered.data).toEqual({ outcome: 'connected', companyName: 'Hope Foundation' });
		expect(await readQuickbooksConnection(db)).toMatchObject({
			realmId: REALM,
			accounts: {
				income: { id: '79', name: 'Donations' },
				fee: { id: '80', name: 'Bank charges' },
				undepositedFunds: { id: '4', name: 'Undeposited Funds' }
			}
		});
	});

	it('connects a different company with its accounts unpicked, and names both on the page', async () => {
		stub.accounts = { ok: true, value: CHART };
		await back();
		stub.company = { ok: true, value: { companyId: OTHER_REALM, companyName: 'Grace Trust' } };

		const answered = await back({ code: 'intuit-code', realmId: OTHER_REALM, state: STATE });

		expect(answered.status).toBe(200);
		expect(answered.data).toEqual({
			outcome: 'switched',
			previousCompanyName: 'Hope Foundation',
			companyName: 'Grace Trust'
		});
		// nothing picked is what holds every send: `accounts_not_chosen` until the operator chooses.
		expect(await readQuickbooksConnection(db)).toMatchObject({
			realmId: OTHER_REALM,
			companyName: 'Grace Trust',
			accounts: NONE_PICKED
		});
		expect(stub.chartReads).toBe(1);
		const page = markup(answered.data);
		expect(page).toContain('moved from Hope Foundation to Grace Trust');
		expect(page).toContain('choose the accounts again');
	});

	it('keeps a moved connection held when the new company is connected again', async () => {
		stub.accounts = { ok: true, value: CHART };
		await back();
		stub.company = { ok: true, value: { companyId: OTHER_REALM, companyName: 'Grace Trust' } };
		const moved = { code: 'intuit-code', realmId: OTHER_REALM, state: STATE };
		await back(moved, undefined, TAKES_STRIPE);

		const again = await back(moved, undefined, TAKES_STRIPE);

		// the move's empty accounts read the same as a first connect's, and a fill here would release
		// every queued gift into books nobody has said are the right ones.
		expect(again.data).toEqual({
			outcome: 'switched',
			previousCompanyName: null,
			companyName: 'Grace Trust'
		});
		expect(await readQuickbooksConnection(db)).toMatchObject({
			realmId: OTHER_REALM,
			accounts: NONE_PICKED
		});
		expect(stub.chartReads).toBe(1);
		expect(stub.made).toEqual([]);
		expect(markup(again.data)).toContain('choose the accounts again');
	});

	it('reads a reconnect as an ordinary one once the moved company’s accounts are saved', async () => {
		stub.accounts = { ok: true, value: CHART };
		await back();
		stub.company = { ok: true, value: { companyId: OTHER_REALM, companyName: 'Grace Trust' } };
		const moved = { code: 'intuit-code', realmId: OTHER_REALM, state: STATE };
		await back(moved);
		await saveQuickbooksAccounts(db, {
			...NONE_PICKED,
			income: { id: '91', name: 'Grants' },
			fee: { id: '92', name: 'Card fees' }
		});

		const again = await back(moved);

		// the save answered the move, so the next trip is an ordinary reconnect again.
		expect(again.data).toEqual({ outcome: 'connected', companyName: 'Grace Trust' });
		expect((await readQuickbooksConnection(db))?.accounts.income).toEqual({
			id: '91',
			name: 'Grants'
		});
	});

	it('spends the state cookie whether the trip landed or not', async () => {
		const landed = await back();
		expect(landed.headers.get('set-cookie')).toContain('Max-Age=0');

		const refused = await back({ code: 'intuit-code', realmId: REALM }, null);
		expect(refused.headers.get('set-cookie')).toContain('Max-Age=0');
	});

	it('refuses a browser carrying no state cookie, and exchanges nothing', async () => {
		const answered = await back({ code: 'intuit-code', realmId: REALM, state: STATE }, null);

		expect(answered.status).toBe(403);
		expect(answered.data).toMatchObject({ outcome: 'refused', refusal: 'state' });
		const page = markup(answered.data);
		// the same page a refreshed success tab draws, since the cookie is spent by then.
		expect(page).toContain('This link has already been used or has expired');
		expect(stub.exchanges).toBe(0);
		expect(await readQuickbooksConnection(db)).toBeNull();
	});

	it('refuses a state that is not the one that went out', async () => {
		const answered = await back(
			{ code: 'intuit-code', realmId: REALM, state: STATE },
			'__Host-quickbooks_connect_state=someone-elses-state'
		);

		expect(answered.status).toBe(403);
		expect(stub.exchanges).toBe(0);
		expect(await readQuickbooksConnection(db)).toBeNull();
	});

	// a caller who writes both the cookie and the query matches them against each other, so a match
	// alone is no check: the value has to carry this deployment's signature.
	it('refuses a cookie and a query that agree on a value nobody signed', async () => {
		const unsigned = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2';
		const answered = await back(
			{ code: 'intuit-code', realmId: REALM, state: unsigned },
			carrying(unsigned)
		);

		expect(answered.status).toBe(403);
		expect(answered.data).toMatchObject({ outcome: 'refused', refusal: 'state' });
		expect(stub.exchanges).toBe(0);
		expect(await readQuickbooksConnection(db)).toBeNull();
	});

	it('refuses a signed state whose signature was changed', async () => {
		// the signature's first character, since its last carries bits a decoder may drop.
		const at = STATE.lastIndexOf('.') + 1;
		const tampered = `${STATE.slice(0, at)}${STATE[at] === 'A' ? 'B' : 'A'}${STATE.slice(at + 1)}`;
		const answered = await back(
			{ code: 'intuit-code', realmId: REALM, state: tampered },
			carrying(tampered)
		);

		expect(answered.status).toBe(403);
		expect(stub.exchanges).toBe(0);
	});

	it('refuses a signed state that has run out', async () => {
		const stale = await mintConnectState({
			secret: SECRET,
			label: null,
			now: new Date(Date.now() - CONNECT_LINK_LIFETIME_MS - 1)
		});
		const answered = await back(
			{ code: 'intuit-code', realmId: REALM, state: stale },
			carrying(stale)
		);

		expect(answered.status).toBe(403);
		expect(stub.exchanges).toBe(0);
	});

	it('refuses a trip back carrying no company to connect', async () => {
		const answered = await back({ code: 'intuit-code', state: STATE });

		expect(answered.status).toBe(400);
		expect(answered.data).toMatchObject({ outcome: 'refused', refusal: 'request' });
		expect(stub.exchanges).toBe(0);
		expect(await readQuickbooksConnection(db)).toBeNull();
	});

	it('refuses a trip back carrying no code', async () => {
		const answered = await back({ realmId: REALM, state: STATE });

		expect(answered.status).toBe(400);
		expect(stub.exchanges).toBe(0);
		expect(await readQuickbooksConnection(db)).toBeNull();
	});

	it('writes nothing where the code could not be exchanged, and neither logs nor shows what Intuit said', async () => {
		stub.exchanged = failed('reconnect_needed', 'Intuit refused the authorization code.', {
			message: 'Token of Riverside Food Pantry invalid'
		});
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		const answered = await back();

		const line = logged.mock.calls.flat().join(' ');
		logged.mockRestore();
		expect(line).toContain('reconnect_needed');
		expect(line).not.toContain('Intuit refused the authorization code.');
		expect(line).not.toContain('Riverside Food Pantry');
		expect(line).not.toContain('intuit-code');
		expect(answered.status).toBe(502);
		expect(answered.data).toEqual({ outcome: 'refused', refusal: 'exchange' });
		const page = markup(answered.data);
		expect(page).toContain('Intuit turned the connection down.');
		expect(page).not.toContain('authorization code');
		expect(page).not.toContain('Riverside Food Pantry');
		expect(await readQuickbooksConnection(db)).toBeNull();
	});

	// RFC 6749 §4.1.2.1: a cancel at Intuit comes back with `error=access_denied` and no code.
	it('says the operator cancelled where Intuit came back with access_denied', async () => {
		const answered = await back({ error: 'access_denied', state: STATE });

		expect(answered.status).toBe(400);
		expect(answered.data).toMatchObject({ outcome: 'refused', refusal: 'cancelled' });
		const page = markup(answered.data);
		expect(page).toContain('You cancelled at Intuit.');
		expect(stub.exchanges).toBe(0);
	});

	it('logs nothing for a cancel, which is the operator’s own choice', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		await back({ error: 'access_denied', state: STATE });

		const calls = logged.mock.calls.length;
		logged.mockRestore();
		expect(calls).toBe(0);
	});

	it.each([['temporarily_unavailable'], ['server_error']])(
		'says Intuit is having trouble where it came back with %s, and logs it',
		async (error) => {
			const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

			const answered = await back({ error, state: STATE });

			const line = logged.mock.calls[0]?.join(' ') ?? '';
			logged.mockRestore();
			expect(line).toContain(error);
			expect(answered.status).toBe(503);
			expect(answered.data).toEqual({ outcome: 'refused', refusal: 'unavailable' });
			const page = markup(answered.data);
			expect(page).toContain('Intuit is having trouble.');
			expect(page).toContain('Try again in a few minutes.');
			expect(stub.exchanges).toBe(0);
		}
	);

	it('says Intuit turned the connection down for any other error, and logs which', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		const answered = await back({ error: 'invalid_scope', state: STATE });

		const line = logged.mock.calls[0]?.join(' ') ?? '';
		logged.mockRestore();
		expect(line).toContain('invalid_scope');
		expect(answered.status).toBe(400);
		expect(markup(answered.data)).toContain('Intuit turned the connection down.');
		expect(stub.exchanges).toBe(0);
	});
});

describe('the day a company is connected', () => {
	// one clock from the `state` that goes out to the last assertion: a `state` lasts ten minutes, and
	// the day a connect starts from is read off the same clock.
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T17:05:00.000Z') });
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	/** the trip back made at `at`, by a browser whose `admin_zone` cookie holds `zone`. */
	async function connectAt(at: string, zone: string | null, realmId = REALM) {
		vi.setSystemTime(new Date(at));
		const state = await mintConnectState({ secret: SECRET, label: null, now: new Date() });
		const zoned = zone === null ? '' : `; admin_zone=${zone}`;
		return back({ code: 'intuit-code', realmId, state }, `${carrying(state)}${zoned}`);
	}

	/**
	 * a gift the books hold, named by `memo`: an online one at the moment it was paid, one recorded by
	 * hand at midnight UTC of its day.
	 */
	async function gift(memo: string, occurredAt: string): Promise<void> {
		const entry = post({
			sourceType: 'payment',
			sourceId: crypto.randomUUID(),
			currency: 'USD',
			occurredAt: new Date(occurredAt),
			memo,
			lines: [
				{ accountId: postableId('undepositedFunds'), amountMinor: 10_000 },
				{ accountId: postableId('donationsDeductible'), amountMinor: -10_000 }
			]
		});
		await db.batch([...postingStatements(db, entry), ...outboxStatements(db, [entry])]);
	}

	/** a correction posted by hand and dated `day`, named by `note`. */
	async function correction(note: string, day: string): Promise<void> {
		await postCorrection(db, {
			sourceId: crypto.randomUUID(),
			occurredAt: new Date(`${day}T00:00:00.000Z`),
			amountMinor: 100,
			outOf: postableId('donationsDeductible'),
			into: postableId('bankCash'),
			note
		});
	}

	/** what is queued for QuickBooks, by name, one for each queue row. */
	async function queued(): Promise<(string | null)[]> {
		const rows = await db
			.select({ memo: entryGroup.memo })
			.from(quickbooksSync)
			.innerJoin(entryGroup, eq(entryGroup.id, quickbooksSync.entryGroupId));
		return rows.map((row) => row.memo).sort();
	}

	it('queues every gift and correction the books hold for that day once each, and nothing from the day before', async () => {
		await correction('correction that day', '2026-12-25');
		await gift('hand gift that day', '2026-12-25T00:00:00.000Z');
		await gift('online gift that morning', '2026-12-25T09:30:00.000Z');
		await gift('online gift the night before', '2026-12-24T23:59:59.999Z');
		await correction('correction the day before', '2026-12-24');

		// no zone cookie, so the day is the one in UTC.
		await connectAt('2026-12-25T17:05:00.000Z', null);

		const thatDay = ['correction that day', 'hand gift that day', 'online gift that morning'];
		expect(await queued()).toEqual(thatDay);

		const again = await connectAt('2026-12-25T17:10:00.000Z', null);

		expect(again.data).toMatchObject({ outcome: 'connected' });
		expect(await queued()).toEqual(thatDay);
	});

	// 20:05 on the 24th in New York is already the 25th in UTC.
	it('covers the date of an evening connect in the US', async () => {
		await correction('before that evening', '2026-12-24');
		await correction('the day before', '2026-12-23');

		await connectAt('2026-12-25T01:05:00.000Z', 'America/New_York');
		await correction('after that evening', '2026-12-24');

		expect(await queued()).toEqual(['after that evening', 'before that evening']);
	});

	// 06:00 on the 25th in Manila is still the 24th in UTC, and the 25th's midnight UTC is two hours
	// off.
	it('covers the gifts either side of a morning connect east of UTC, and not the day before', async () => {
		await gift('an hour before', '2026-12-24T21:00:00.000Z');
		await gift('late the night before', '2026-12-24T15:59:59.999Z');
		await correction('correction the day before', '2026-12-24');

		await connectAt('2026-12-24T22:00:00.000Z', 'Asia/Manila');
		await gift('an hour after', '2026-12-24T23:00:00.000Z');
		await correction('correction that day', '2026-12-25');

		expect(await queued()).toEqual(['an hour after', 'an hour before', 'correction that day']);
	});

	// a queue write starts a delivery run at once, and a run that finds a queued entry and no income
	// account emails every member that sync has stopped.
	it('mails nobody about missing accounts while a first connect is still filling them', async () => {
		await run(
			stmt(`insert into auth_user (id, name, email, email_verified, created_at, updated_at)
			 values ('01900000-0000-7000-8000-00000000a001', 'Hope Ops', 'ops@hope.example', 1, 0, 0)`)
		);
		stub.accounts = { ok: true, value: CHART };
		await correction('that day', '2026-12-25');
		const mailed: string[] = [];
		const deliver = () =>
			sendDueEntries(
				{
					db,
					provider: {
						...createAccountingProvider(env, db),
						sendCorrection: async () => failed('accounts_not_chosen', 'no income account')
					},
					email: {
						send: async (message) => {
							mailed.push(message.subject);
							return { ok: true };
						}
					},
					origin: OWN
				},
				new Date()
			);
		stub.duringChartRead = deliver;

		await connectAt('2026-12-25T17:05:00.000Z', 'UTC');

		expect(stub.chartReads).toBe(1);
		expect(mailed).toEqual([]);
		// the same run mails once the entry is queued, so the silence above is the queue's.
		await deliver();
		expect(mailed).toHaveLength(1);
	});

	it('starts another company from the day it is connected, with no accounts picked, and keeps what was waiting', async () => {
		stub.accounts = { ok: true, value: CHART };
		await connectAt('2026-12-20T17:05:00.000Z', 'UTC');
		await gift('still waiting', '2026-12-21T09:00:00.000Z');

		await connectAt('2026-12-25T17:05:00.000Z', 'UTC', OTHER_REALM);
		await correction('that day', '2026-12-25');
		await correction('the day before', '2026-12-24');

		expect(await readQuickbooksConnection(db)).toMatchObject({
			realmId: OTHER_REALM,
			startAt: new Date('2026-12-25T00:00:00.000Z'),
			movedAt: new Date('2026-12-25T17:05:00.000Z'),
			accounts: NONE_PICKED
		});
		// a queued gift nothing has sent goes to the company connected next, whatever its day.
		expect(await queued()).toEqual(['still waiting', 'that day']);
	});
});

describe('GET /quickbooks/callback behind a shared return address', () => {
	const labelled = (label: string) => mintConnectState({ secret: SECRET, label, now: new Date() });

	it('connects, exchanging against the shared address rather than this deployment’s own', async () => {
		const state = await labelled(LABEL);
		const answered = await back(
			{ code: 'intuit-code', realmId: REALM, state },
			carrying(state),
			SHARED_RETURN
		);

		expect(answered.data).toMatchObject({ outcome: 'connected' });
		expect(stub.redirectUri).toBe(SHARED);
	});

	// the shared address forwards by the label, and this deployment checks it again on arrival.
	it('refuses a state signed for another label, and does not log it as setup', async () => {
		const state = await labelled('other-house');
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const answered = await back(
			{ code: 'intuit-code', realmId: REALM, state },
			carrying(state),
			SHARED_RETURN
		);
		const line = logged.mock.calls.flat().join(' ');
		logged.mockRestore();

		expect(answered.status).toBe(403);
		expect(answered.data).toMatchObject({ outcome: 'refused', refusal: 'state' });
		expect(line).toContain('refused (state)');
		expect(line).not.toContain('not usable');
		expect(stub.exchanges).toBe(0);
	});

	it('refuses a state with no label once the shared address is set', async () => {
		const answered = await back(
			{ code: 'intuit-code', realmId: REALM, state: STATE },
			carrying(STATE),
			SHARED_RETURN
		);

		expect(answered.status).toBe(403);
		expect(stub.exchanges).toBe(0);
	});

	// a setup fault and a forgery get the same page, and the log tells whoever runs the server which.
	it('refuses every state where only half of the pair is set, and logs it as setup', async () => {
		const state = await labelled(LABEL);
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const answered = await back({ code: 'intuit-code', realmId: REALM, state }, carrying(state), {
			QUICKBOOKS_REDIRECT_URI: SHARED
		});
		const line = logged.mock.calls.flat().join(' ');
		logged.mockRestore();

		expect(answered.status).toBe(403);
		expect(answered.data).toMatchObject({ outcome: 'refused', refusal: 'state' });
		expect(line).toContain('the shared return values are not usable');
		expect(line).toContain(
			'QUICKBOOKS_REDIRECT_URI and QUICKBOOKS_SITE_LABEL are set together or not at all'
		);
		expect(stub.exchanges).toBe(0);
	});
});

describe('GET /quickbooks/callback with no readable signing key', () => {
	/**
	 * whoever holds the tab holds no session, so the database's own error text stays in the logs,
	 * and the browser is told a fixed sentence.
	 */
	it('answers with a fixed sentence, logs the cause, spends the cookie and exchanges nothing', async () => {
		await withSigningKeyUnreadable(async (logged) => {
			const url = new URL(`${OWN}/quickbooks/callback`);
			url.search = new URLSearchParams({
				code: 'intuit-code',
				realmId: REALM,
				state: STATE
			}).toString();
			const answered = await handler.query(
				new Request(url, { headers: { cookie: carrying(STATE) } }),
				{
					requestContext: requestContext({
						env: envWith({ BETTER_AUTH_SECRET: undefined }),
						deferred: createDeferredWork(),
						client
					})
				}
			);
			if (answered instanceof Response) throw new Error('the loader short-circuited');

			expect(answered.statusCode).toBe(500);
			const error = answered.errors?.[ROUTE_ID];
			expect(isRouteErrorResponse(error) && error.data).toBe(SIGNING_KEY_UNREADABLE);
			expect(answered.loaderHeaders[ROUTE_ID]?.get('set-cookie')).toContain('Max-Age=0');
			const [prefix, cause] = logged.mock.calls[0] ?? [];
			expect(prefix).toBe('a QuickBooks callback could not be checked — no signing key:');
			expect(String(cause ?? '').trim()).not.toBe('');
			expect(stub.exchanges).toBe(0);
		});
	});
});
