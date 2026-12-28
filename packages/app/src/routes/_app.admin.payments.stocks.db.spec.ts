import { REQUIRED } from '@better-giving/operator/console/org-rules';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, type Db } from '$lib/server/db/client';
import { client, first, run, stmt } from '$lib/server/db/database.testing';
import { EXCHANGE_FILE_URL, FUND_FILE_URL } from '$lib/server/donations/ticker-refresh';
import { secStandIn, wholeFiles } from '$lib/server/donations/ticker-refresh.testing';
import { replaceTickers, tickerListed } from '$lib/server/donations/tickers';
import { createDeferredWork } from '$lib/server/runtime/deferred';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import { deployedBindings, signInAsDeployer, signInAsMember } from '../staff-session.testing';
import * as layout from './_app';
import * as screen from './_app.admin.payments.stocks';
import type { Route } from './+types/_app.admin.payments.stocks';

// the Stocks page, its server half, against a real database, through the protected layout
// (../route-request.testing.ts).

const ORIGIN = 'https://give.example';
const SCREEN = '/admin/payments/stocks';
const PASSWORD = 'a-very-long-random-staff-password';

// the mail transport, stood in for: a Stocks Save's ticker refresh alerts through it when sec.gov
// refuses, and no case here may reach an SMTP host.
vi.mock('$lib/server/email/factory', () => ({
	createEmailProvider: () => ({
		async send() {
			return { ok: true as const };
		}
	})
}));

/** a set-up deployment: Stripe's two keys and the mail values, as the other /admin specs hold it. */
const deployed = (vars: Record<string, string | undefined> = {}): Env =>
	({ ...deployedBindings(PASSWORD), ...vars }) as Env;

const DEPLOYMENT = { env: deployed(), password: PASSWORD, origin: ORIGIN };

let db: Db;
let request: RouteRequester;
let deployer: string;

beforeAll(() => {
	db = createDb(client);
	request = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/payments/stocks', module: screen }
	]);
});

beforeEach(async () => {
	for (const table of ['auth_member_invitation', 'auth_session', 'auth_user']) {
		await run(stmt(`delete from ${table}`));
	}
	deployer = await signInAsDeployer(db, DEPLOYMENT);
});

/** no processor's key: none has a part in this page. */
const NO_STRIPE = { STRIPE_SECRET_KEY: undefined, STRIPE_PUBLISHABLE_KEY: undefined };

function get(cookie: string): Promise<Response> {
	return request(new Request(`${ORIGIN}${SCREEN}`, { headers: { cookie } }), {
		env: deployed(NO_STRIPE)
	});
}

function post(cookie: string, body: FormData): Promise<Response> {
	return request(
		new Request(`${ORIGIN}${SCREEN}`, {
			method: 'POST',
			headers: { cookie, origin: ORIGIN },
			body
		}),
		{ env: deployed(NO_STRIPE) }
	);
}

/** a body naming one of this page's forms, with its boxes. */
function bodyOf(form: string, boxes: Record<string, string> = {}): FormData {
	const body = new FormData();
	body.set('__form_id__', form);
	for (const [name, value] of Object.entries(boxes)) body.set(name, value);
	return body;
}

/** the page as the loader draws it for the deployer. */
async function drawn(): Promise<Route.ComponentProps['loaderData']> {
	const response = await get(deployer);
	expect(response.status).toBe(200);
	return (await response.json()) as Route.ComponentProps['loaderData'];
}

/** the field errors a rejected press carries, keyed by box. */
async function errorsOf(response: Response): Promise<Record<string, string[] | null>> {
	const body = (await response.json()) as {
		form: { result: { error: Record<string, string[] | null> } };
	};
	return body.form.result.error;
}

const STOCK = {
	brokerage_name: 'Harbor Street Securities',
	dtc_number: '0164',
	account_number: 'Z12-345678',
	account_name: 'Cedar Fork Community Pantry Inc.'
};

beforeEach(async () => {
	await run(stmt('delete from pledge_rail'));
	// a list held, so a Save fetches nothing from sec.gov unless a case empties it.
	await replaceTickers(db, [
		{ symbol: 'AAPL', name: 'Apple Inc.', exchange: 'Nasdaq', kind: 'company' }
	]);
});

it('draws every detail blank, on a deployment that never saved one', async () => {
	expect(await drawn()).toEqual({
		standing: 'not_set_up',
		details: { brokerage_name: '', dtc_number: '', account_number: '', account_name: '' }
	});
});

it('saves nothing and flags every blank box at once where a press leaves boxes empty', async () => {
	const response = await post(
		deployer,
		bodyOf('payments-stock', { ...STOCK, dtc_number: '', account_name: '   ' })
	);

	expect(response.status).toBe(400);
	const errors = await errorsOf(response);
	expect(errors.dtc_number).toEqual([REQUIRED]);
	expect(errors.account_name).toEqual([REQUIRED]);
	expect(errors.brokerage_name ?? null).toBeNull();
	expect(errors.account_number ?? null).toBeNull();
	expect(await first(stmt('select count(*) as n from pledge_rail'))).toEqual({ n: 0 });
});

it('is on with every box filled, and Disable keeps the details for the next press', async () => {
	const saved = await post(deployer, bodyOf('payments-stock', STOCK));
	expect(saved.status).toBe(200);
	expect(await saved.json()).toEqual({ outcome: 'saved' });
	expect(await drawn()).toEqual({ standing: 'on', details: STOCK });

	const off = await post(deployer, bodyOf('payments-stock-off'));
	expect(off.status).toBe(200);
	expect(await off.json()).toEqual({ outcome: 'disabled' });
	expect(await drawn()).toEqual({ standing: 'off', details: STOCK });
});

it('refuses a member’s press with not-found, and changes nothing', async () => {
	const member = await signInAsMember(db, DEPLOYMENT);

	const save = await post(member, bodyOf('payments-stock', STOCK));

	expect(save.status).toBe(404);
	expect((await drawn()).standing).toBe('not_set_up');
});

describe('a Save and the ticker list it may refresh', () => {
	beforeEach(async () => {
		await run(stmt('delete from ticker'));
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	/** one Stocks Save, its after-response work waited for. */
	async function saveStock(): Promise<Response> {
		const deferred = createDeferredWork();
		const response = await request(
			new Request(`${ORIGIN}${SCREEN}`, {
				method: 'POST',
				headers: { cookie: deployer, origin: ORIGIN },
				body: bodyOf('payments-stock', STOCK)
			}),
			{ env: deployed(NO_STRIPE), deferred }
		);
		await deferred.settled();
		return response;
	}

	it('fetches the list after the answer, so the first stock gift need not wait for a donor’s search', async () => {
		const sec = wholeFiles();
		vi.stubGlobal('fetch', sec.fetch);

		const saved = await saveStock();

		expect(await saved.json()).toEqual({ outcome: 'saved' });
		expect(sec.requests.map((r) => r.url)).toEqual([EXCHANGE_FILE_URL, FUND_FILE_URL]);
		expect(await tickerListed(db, 'C0')).toBe(true);
	});

	it('names MAIL_FROM to sec.gov', async () => {
		const sec = wholeFiles();
		vi.stubGlobal('fetch', sec.fetch);

		await saveStock();

		expect(sec.requests.map((r) => r.headers.get('user-agent'))).toEqual([
			`better-giving ${deployed().MAIL_FROM}`,
			`better-giving ${deployed().MAIL_FROM}`
		]);
	});

	it('still saves when sec.gov refuses, and alerts the operator', async () => {
		vi.stubGlobal(
			'fetch',
			secStandIn({ exchange: { status: 503, body: {} }, fund: { status: 503, body: {} } }).fetch
		);
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		const saved = await saveStock();

		expect(saved.status).toBe(200);
		expect(await drawn()).toEqual({ standing: 'on', details: STOCK });
		expect(logged).toHaveBeenCalledWith(
			'The stock ticker list did not refresh:',
			expect.stringContaining('sec.gov answered 503')
		);
	});

	it('fetches nothing where a list was changed within the day', async () => {
		await replaceTickers(db, [
			{ symbol: 'AAPL', name: 'Apple Inc.', exchange: 'Nasdaq', kind: 'company' }
		]);
		const sec = wholeFiles();
		vi.stubGlobal('fetch', sec.fetch);

		await saveStock();

		expect(sec.requests).toEqual([]);
	});

	it('fetches again at the Save where the list held has gone a day without a change', async () => {
		await replaceTickers(db, [
			{ symbol: 'AAPL', name: 'Apple Inc.', exchange: 'Nasdaq', kind: 'company' }
		]);
		await run(stmt('update ticker set replaced_at = ?', Date.now() - 2 * 24 * 60 * 60_000));
		const sec = wholeFiles();
		vi.stubGlobal('fetch', sec.fetch);

		await saveStock();

		expect(sec.requests.map((r) => r.url)).toEqual([EXCHANGE_FILE_URL, FUND_FILE_URL]);
		expect(await tickerListed(db, 'C0')).toBe(true);
	});
});
