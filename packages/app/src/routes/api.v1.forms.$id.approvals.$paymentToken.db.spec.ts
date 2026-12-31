import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { first, run, stmt } from '$lib/server/db/database.testing';
import { CLIENT_IP_HEADER } from '$lib/server/runtime/client-ip';
import { readEnv } from '$lib/server/runtime/env';
import { SPEC_RATE_LIMITS, specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';
import { mountRoutes } from '../route-request.testing';
import * as surface from './api.v1';
import * as approvals from './api.v1.forms.$id.approvals.$paymentToken';

// a db spec because the CORS echo is read off the form's `allowed_origins` column. the answer comes
// from the real PayPal adapter behind a scripted `fetch`. driven through the layout, so every
// request pays the surface meter, and arrives from an address of its own unless the case names one.

const surfaceRoutes = mountRoutes([
	{ path: 'api/v1', module: surface },
	{ path: 'forms/:id/approvals/:paymentToken', module: approvals }
]);

const FORM_ID = 'frm_approvalroute01';
const ALLOWED = 'https://acme.org';
const ORDER = '5O190127TN364715T';

const PAYPAL = {
	PAYPAL_CLIENT_ID: 'notarealclientid',
	PAYPAL_CLIENT_SECRET: 'notarealclientsecret',
	PAYPAL_API_URL: 'https://api-m.sandbox.paypal.com'
};

/** every request PayPal was sent, as method and path, less the one for an access token. */
let asked: string[] = [];

function paypalAnswers(status: number, body: unknown): void {
	vi.stubGlobal('fetch', async (input: Request | string | URL, init?: RequestInit) => {
		const request = input instanceof Request ? input : new Request(String(input), init);
		const { pathname } = new URL(request.url);
		if (pathname === '/v1/oauth2/token') {
			return Response.json({ access_token: 'notarealtoken', token_type: 'Bearer', expires_in: 60 });
		}
		asked.push(`${request.method} ${pathname}`);
		return Response.json(body, { status });
	});
}

let addresses = 0;

function get({
	token = ORDER,
	id = FORM_ID,
	origin = ALLOWED,
	method = 'GET',
	address = `198.51.100.${(addresses += 1)}`,
	env = { ...readEnv({}, specRateLimiters()), ...PAYPAL } as Env
} = {}): Promise<Response> {
	const headers = { [CLIENT_IP_HEADER]: address, origin };
	const url = `https://give.example.org/api/v1/forms/${id}/approvals/${encodeURIComponent(token)}`;
	return surfaceRoutes(new Request(url, { method, headers }), { env });
}

beforeAll(async () => {
	const account = await first<{ id: string }>(
		stmt(`select id from account where is_postable = 1 and code = '4110'`)
	);
	if (!account) throw new Error('no 4110 account in migrations/0000_initial_schema.sql');
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
			                   suggested_amounts, allowed_origins, created_at, updated_at)
			 values (?, 'General Fund', 'live', ?, 'USD', 500, 1000000, '[2500]', ?, 0, 0)`,
			FORM_ID,
			account.id,
			JSON.stringify([ALLOWED])
		)
	);
});

beforeEach(() => {
	asked = [];
});

describe('GET /api/v1/forms/:id/approvals/:paymentToken', () => {
	it.each([
		['CREATED', 'unapproved'],
		['APPROVED', 'approved']
	])('answers an order PayPal calls %s with %s', async (status, state) => {
		paypalAnswers(200, { id: ORDER, status });

		const response = await get();

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ state });
		expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(asked).toEqual([`GET /v2/checkout/orders/${ORDER}`]);
	});

	/** one attempt this app holds under `token`, on a gift given through `formId`. */
	async function attempt(token: string, status: string, formId = FORM_ID): Promise<void> {
		const contact = crypto.randomUUID();
		const donation = crypto.randomUUID();
		await run(
			stmt(
				`insert into contact (id, kind, display_name, primary_email, created_at, updated_at)
				 values (?, 'individual', 'Ada Okafor', ?, 0, 0)`,
				contact,
				`${contact}@example.org`
			)
		);
		await run(
			stmt(
				`insert into donation (id, contact_id, form_id, total_minor, currency, fee_minor, received_at, created_at)
				 values (?, ?, ?, 2500, 'USD', 0, 0, 0)`,
				donation,
				contact,
				formId
			)
		);
		await run(
			stmt(
				`insert into payment (id, donation_id, amount_minor, currency, direction, method, status, provider, provider_txn_id, occurred_at, created_at)
				 values (?, ?, 2500, 'USD', 'inbound', 'paypal', ?, 'paypal', ?, 0, 0)`,
				crypto.randomUUID(),
				donation,
				status,
				token
			)
		);
	}

	// the row this app settled from outranks the order's own word: a refused capture can leave
	// nothing on the order to decline from, whatever status PayPal gives it afterwards.
	it.each([
		{ order: 'APPROVED', token: '1AB23456CD789012E' },
		{ order: 'PAYER_ACTION_REQUIRED', token: '2FG34567HJ890123K' }
	])(
		'answers declined for a gift that stands failed here, its order $order',
		async ({ order, token }) => {
			await attempt(token, 'failed');
			paypalAnswers(200, { id: token, status: order });

			const response = await get({ token });

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({ state: 'declined' });
		}
	);

	// a second payment is offered on `declined`, so money taken on the order outranks a failure
	// recorded here.
	it('answers collected for a paid order, whatever stands here', async () => {
		const token = '6BC78901DE234567F';
		await attempt(token, 'failed');
		paypalAnswers(200, {
			id: token,
			status: 'COMPLETED',
			purchase_units: [
				{ payments: { captures: [{ id: '3C679366HH908993F', status: 'COMPLETED' }] } }
			]
		});

		expect(await (await get({ token })).json()).toEqual({ state: 'collected' });
	});

	// the form offers a second payment on `declined`, and every gift being captured stands pending.
	it.each([
		{ status: 'pending', token: '3LM45678NP901234Q' },
		{ status: 'succeeded', token: '4RS56789TU012345V' }
	])(
		'answers approved for an approved gift that stands $status here',
		async ({ status, token }) => {
			await attempt(token, status);
			paypalAnswers(200, { id: token, status: 'APPROVED' });

			expect(await (await get({ token })).json()).toEqual({ state: 'approved' });
		}
	);

	it('answers nothing off a failed gift on another form', async () => {
		const other = 'frm_approvalroute02';
		await run(
			stmt(
				`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
				                   suggested_amounts, allowed_origins, created_at, updated_at)
				 select ?, 'Other Fund', status, revenue_account_id, currency, min_minor, max_minor,
				        suggested_amounts, allowed_origins, 0, 0 from form where id = ?`,
				other,
				FORM_ID
			)
		);
		const token = '5WX67890YZ123456A';
		await attempt(token, 'failed', other);
		paypalAnswers(200, { id: token, status: 'APPROVED' });

		expect(await (await get({ token })).json()).toEqual({ state: 'approved' });
	});

	it('answers no state where PayPal refused the read, and logs why', async () => {
		paypalAnswers(422, { name: 'UNPROCESSABLE_ENTITY' });
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		const response = await get();

		expect(response.status).toBe(503);
		expect(await response.json()).not.toHaveProperty('state');
		expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		expect(logged).toHaveBeenCalledTimes(1);
		logged.mockRestore();
	});

	it('asks for an order, then a subscription, and answers 404 where PayPal holds neither', async () => {
		paypalAnswers(404, { name: 'RESOURCE_NOT_FOUND' });

		const response = await get({ token: 'I-BW452GLLEP1G' });

		expect(asked).toEqual([
			'GET /v2/checkout/orders/I-BW452GLLEP1G',
			'GET /v1/billing/subscriptions/I-BW452GLLEP1G'
		]);
		expect(response.status).toBe(404);
		expect(await response.json()).not.toHaveProperty('state');
	});

	it.each([
		['a form that does not exist', { id: 'frm_nosuchform00001' }, 404],
		['a token that is no PayPal id', { token: '../../v1/oauth2' }, 400]
	])('refuses %s and asks PayPal nothing', async (_case, asking, status) => {
		paypalAnswers(200, { id: ORDER, status: 'CREATED' });

		expect((await get(asking)).status).toBe(status);
		expect(asked).toEqual([]);
	});

	it('refuses an address that has asked too often, before PayPal is asked again', async () => {
		paypalAnswers(200, { id: ORDER, status: 'CREATED' });
		const env = { ...readEnv({}, specRateLimiters()), ...PAYPAL } as Env;
		const { limit } = SPEC_RATE_LIMITS.QUOTE_RATE_LIMITER;

		for (let i = 0; i < limit; i += 1) {
			expect((await get({ address: '203.0.113.9', env })).status).toBe(200);
		}
		const refused = await get({ address: '203.0.113.9', env });

		expect(refused.status).toBe(429);
		expect(refused.headers.get('retry-after')).toBe('60');
		expect(refused.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		expect(asked).toHaveLength(limit);
	});

	it('grants a GET to a preflight from a page the form names, and nothing to another site', async () => {
		const granted = await get({ method: 'OPTIONS' });
		const other = await get({ method: 'OPTIONS', origin: 'https://attacker.test' });

		expect(granted.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		expect(granted.headers.get('access-control-allow-methods')).toBe('GET, OPTIONS');
		expect(other.headers.has('access-control-allow-origin')).toBe(false);
	});
});
