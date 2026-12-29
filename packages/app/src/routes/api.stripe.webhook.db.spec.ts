import { envLine, RECREATE_APP, setupWebhookCommand } from '@better-giving/operator/deploy-split';
import type { MiddlewareFunction } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseContact } from '$lib/server/contacts/contact-input';
import { postableId } from '$lib/server/db/accounts';
import { createDb } from '$lib/server/db/client';
import { recordDonation } from '$lib/server/donations/record';
import { sign } from '$lib/server/payments/stripe.testing';
import { mountRoutes } from '../route-request.testing';
import * as webhook from './api.stripe.webhook';
import { all, client, first, run, stmt } from '$lib/server/db/database.testing';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';

/** the deploy-time values a request reads, with none set and the spec limiters. */
const env = readEnv({}, specRateLimiters());

// the endpoint's own decision: which status the processor is told, which is the only thing about
// this response it reads. what a delivery does is `$lib/server/donations/settle.db.spec.ts`.
//
// a db spec because the refund cases at the foot of the file read the rows a delivery wrote. every
// case here runs the signature check the deployed adapter runs — `constructEventAsync` with the
// subtle-crypto provider (see $lib/server/payments/stripe.ts).
//
// nothing here reaches the network: a signature that does not verify is refused before any HTTP
// call, and a deployment with no credentials refuses before that. the refund cases at the foot of
// the file sign with the configured secret and answer the adapter's reads from a stubbed `fetch`.
//
// the route is driven through react router rather than by calling its `action`, for the reason
// ../route-request.testing.ts argues at length — `queryRoute` without `generateMiddlewareResponse`
// runs the handler with no middleware at all and says nothing. on this route that is not a
// convention but the subject: what the cases at the foot of this file assert is that the raw bytes
// reach the handler unread, which a spec that skipped the pipeline could not tell apart from a
// pipeline that had eaten them.

/** the address the processor delivers to. `STRIPE_WEBHOOK_PATH` in @better-giving/operator/stripe/webhook-endpoint. */
const ADDRESS = 'https://give.example.workers.dev/api/stripe/webhook';

/** the route, mounted alone — which is how ../routes.ts nests it, and the whole point of it. */
const callback = mountRoutes([{ path: 'api/stripe/webhook', module: webhook }]);

/** a deployment with a signing secret, so the verification is real rather than skipped. */
const CONFIGURED = {
	STRIPE_SECRET_KEY: 'sk_test_abc',
	STRIPE_PUBLISHABLE_KEY: 'pk_test_abc',
	STRIPE_WEBHOOK_SECRET: 'whsec_abc'
};

/**
 * the spec env with the deploy-time values a case wants.
 *
 * the spec env declares none of the three above, so the bare `env` is
 * the fresh fork: nothing set, and no delivery verifiable at all.
 */
function envWith(values: Record<string, string>): Env {
	return { ...env, ...values } as Env;
}

/**
 * the delivery as the processor sends it, counting what is read off it.
 *
 * a subclass rather than a spy on the prototype, so the count belongs to one request and no case
 * can be polluted by another. it is also self-checking: react router hands the handler the very
 * instance it was given, so a count of zero is a request that never reached the route rather than
 * a body nobody read.
 */
class CountedDelivery extends Request {
	reads = 0;

	override text(): Promise<string> {
		this.reads += 1;
		return super.text();
	}
}

/** what a route `middleware` is handed, the way $lib/server/api/meter.ts names it. */
type MiddlewareArgs = Parameters<MiddlewareFunction<Response>>[0];
type MiddlewareNext = Parameters<MiddlewareFunction<Response>>[1];

interface Delivered {
	readonly response: Response;
	/** how many times the handler read the body off the request it was handed. */
	readonly reads: number;
}

/** one delivery, exactly as it arrives on the wire. */
async function deliver(
	body = '{"id":"evt_1","type":"payment_intent.succeeded"}',
	signature: string | null = 't=1,v1=deadbeef',
	configEnv: Env = envWith(CONFIGURED)
): Promise<Delivered> {
	const headers = new Headers({ 'content-type': 'application/json' });
	if (signature !== null) headers.set('stripe-signature', signature);
	const request = new CountedDelivery(ADDRESS, { method: 'POST', headers, body });
	const response = await callback(request, { env: configEnv });
	return { response, reads: request.reads };
}

describe('POST /api/stripe/webhook', () => {
	it('refuses a delivery whose signature does not verify', async () => {
		const { response } = await deliver();

		// 400 rather than 200: a deployment holding the wrong signing secret shows up as failed
		// deliveries in the processor's own dashboard, which is the only place that fault is
		// visible. answered 200 it would read as healthy while every settlement was dropped.
		expect(response.status).toBe(400);
		expect((await response.json()) as Record<string, unknown>).toMatchObject({
			message: expect.stringContaining('STRIPE_WEBHOOK_SECRET')
		});
	});

	it('refuses a delivery carrying no signature at all', async () => {
		const { response } = await deliver('{}', null);

		expect(response.status).toBe(400);
	});

	it('does not read the body of a delivery that did not verify', async () => {
		// not JSON at all. a handler that parsed before checking the signature would fault here
		// rather than refuse, which is the ordering this endpoint exists to keep.
		const { response } = await deliver('this is not json', 't=1,v1=deadbeef');

		expect(response.status).toBe(400);
	});

	it('asks for the delivery again when this deployment holds no credentials', async () => {
		const { response } = await deliver('{}', 't=1,v1=deadbeef', env);

		// not a fault in the delivery and not a permanent one: an operator sets a variable, and the
		// processor's redelivery window is measured in days, so a delivery held open across that
		// moment is a settlement recovered.
		expect(response.status).toBe(503);
	});

	it('never answers 2xx for a delivery it did not act on', async () => {
		const unverified = await deliver();
		const unconfigured = await deliver('{}', 't=1,v1=deadbeef', env);

		// 2xx means stop, and stopping on a delivery nothing was done with is a settlement lost.
		for (const { response } of [unverified, unconfigured]) {
			expect(response.ok).toBe(false);
		}
	});

	it('writes nothing on any refusal', async () => {
		await deliver();
		await deliver('{}', null);
		await deliver('{}', 't=1,v1=deadbeef', env);

		const groups = await first<{
			n: number;
		}>(stmt('select count(*) as n from entry_group'));
		expect(groups?.n).toBe(0);
	});

	/**
	 * a `GET` on this address, which react router sends to the `loader`. the operator opening the
	 * URL out of the processor's dashboard is who reads it, and without a `loader` what they would
	 * read is the framework's own 400 naming the route id.
	 */
	it('tells a browser what the address takes, and reads nothing off it', async () => {
		const request = new CountedDelivery(ADDRESS);
		const response = await callback(request, { env: envWith(CONFIGURED) });

		expect(response.status).toBe(405);
		expect(response.headers.get('allow')).toBe('POST');
		const { fix } = (await response.json()) as { fix: string };
		const keep = fix.indexOf(
			`keep it: reveal its signing secret, put it in \`.env\` as \`${envLine('STRIPE_WEBHOOK_SECRET')}\``
		);
		const register = fix.indexOf(
			`Only if no endpoint is listed, run \`${setupWebhookCommand('stripe')}\``
		);
		expect(fix).toContain('If Stripe’s dashboard already lists an endpoint for this address');
		expect(keep).toBeGreaterThan(-1);
		expect(register).toBeGreaterThan(keep);
		expect(fix).toContain(`recreate the app: \`${RECREATE_APP}\``);
		expect(request.reads).toBe(0);
	});
});

describe('the raw body the signature is computed over', () => {
	/**
	 * the whole of what this endpoint owes, stated as a count.
	 *
	 * one read means the bytes reached the handler as they were sent: nothing above the route
	 * parsed them, cloned them or re-serialised them, and the signature was checked against what
	 * the processor signed. the refusal beside it is what says the request got that far — a count
	 * of one against a 500 would be a body read on the way to a fault.
	 */
	it('is read exactly once, by the handler that owns it', async () => {
		const { response, reads } = await deliver();

		expect(reads).toBe(1);
		expect(response.status).toBe(400);
	});

	/**
	 * and what a `middleware` above this route would do to it, run rather than argued.
	 *
	 * this is the failure the placement exists to avoid, and it is invisible everywhere else: the
	 * delivery is well-formed, the signing secret is right, and the endpoint faults — in
	 * production, on every delivery, with the processor's dashboard the only place it shows. the
	 * chain below is composed here so the rule can be shown to fail; that the real tree has no
	 * layout over this route is ../routes.spec.ts's, against the route config react router serves.
	 */
	it('is gone by the time the handler runs if anything above it looked', async () => {
		const eavesdropper = {
			middleware: [
				async ({ request }: MiddlewareArgs, next: MiddlewareNext) => {
					await request.text();
					return next();
				}
			]
		};
		const nested = mountRoutes([
			{ path: 'api', module: eavesdropper },
			{ path: 'stripe/webhook', module: webhook }
		]);

		const request = new CountedDelivery(ADDRESS, {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=deadbeef' },
			body: '{"id":"evt_1","type":"payment_intent.succeeded"}'
		});
		const response = await nested(request, { env: envWith(CONFIGURED) });

		expect(request.reads).toBe(2);
		expect(response.status).toBe(500);
	});
});

/**
 * a refund reaching the books through this route, with Stripe's answers scripted on a stubbed
 * `fetch` by path — the adapter's own reads, as $lib/server/payments/stripe-refunds.db.spec.ts
 * scripts them, so the status asserted is the one Stripe reads for a delivery the writer acted on.
 */
describe('POST /api/stripe/webhook — a refund', () => {
	const FORM_ID = 'frm_striperoute00001';
	/** when the gift's charge settled and when the refund was made, in Stripe's seconds. */
	const SETTLED = 1_786_000_000;
	const REFUNDED = 1_787_000_000;

	beforeEach(async () => {
		for (const table of [
			'dispute',
			'zapier_delivery',
			'quickbooks_sync',
			'ledger_entry',
			'entry_group',
			'payment',
			'line_item',
			'gift_match',
			'donation',
			'contact',
			'form'
		]) {
			await run(stmt(`delete from ${table}`));
		}
		await run(
			stmt(
				`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
			                   suggested_amounts, allowed_origins, created_at, updated_at)
			 values (?, 'General Fund', 'live', ?, 'USD', 500, 1000000, '[]', '[]', 0, 0)`,
				FORM_ID,
				postableId('donationsDeductible')
			)
		);
	});

	/** a $100 card gift quoted on `pi_1`, as the donation endpoint records one. */
	async function quotedGift(): Promise<string> {
		const donationId = crypto.randomUUID();
		const donor = parseContact({
			kind: 'individual',
			first_name: 'Ada',
			last_name: 'Okafor',
			primary_email: 'ada@example.org'
		});
		if (!donor.ok) throw new Error('the fixture donor did not parse');
		const recorded = await recordDonation(createDb(client), {
			donationId,
			donor: donor.value,
			donorAddress: null,
			formId: FORM_ID,
			origin: 'https://acme.org',
			currency: 'USD',
			processor: 'stripe',
			totalMinor: 10_000,
			feeMinor: 0,
			lines: [
				{
					label: 'Donation',
					revenueAccountId: postableId('donationsDeductible'),
					amountMinor: 10_000
				}
			],
			method: 'card',
			providerTxnId: 'pi_1',
			occurredAt: new Date(SETTLED * 1000),
			consentedToContact: false,
			note: undefined,
			benefit: null,
			tribute: null,
			programId: null
		});
		if (!recorded.ok) throw new Error(`the fixture gift was not recorded: ${recorded.detail}`);
		return donationId;
	}

	/** Stripe answering the settlement read of `pi_1` and the reversal read of `re_1`; anything else 404s. */
	function stripeHolds(donationId: string): void {
		const answers: Readonly<Record<string, unknown>> = {
			'GET /v1/payment_intents/pi_1': {
				id: 'pi_1',
				object: 'payment_intent',
				status: 'succeeded',
				amount: 10_000,
				currency: 'usd',
				created: SETTLED,
				metadata: { donation_id: donationId },
				latest_charge: {
					id: 'ch_1',
					object: 'charge',
					amount: 10_000,
					created: SETTLED,
					payment_method_details: { type: 'card' },
					balance_transaction: {
						id: 'txn_1',
						object: 'balance_transaction',
						currency: 'usd',
						fee: 320,
						exchange_rate: null,
						created: SETTLED
					}
				}
			},
			'GET /v1/refunds/re_1': {
				id: 're_1',
				object: 'refund',
				amount: 10_000,
				currency: 'usd',
				created: REFUNDED,
				status: 'succeeded',
				charge: 'ch_1',
				balance_transaction: 'txn_r1',
				metadata: {},
				reason: 'requested_by_customer',
				payment_intent: {
					id: 'pi_1',
					object: 'payment_intent',
					metadata: { donation_id: donationId }
				}
			}
		};
		vi.stubGlobal('fetch', async (input: Request | string | URL, init?: RequestInit) => {
			const request = input instanceof Request ? input : new Request(String(input), init);
			const route = `${request.method} ${new URL(request.url).pathname}`;
			return route in answers
				? Response.json(answers[route])
				: Response.json({ error: { type: 'invalid_request_error' } }, { status: 404 });
		});
	}

	/** one event, signed under the configured secret as Stripe signs it. */
	async function signed(id: string, type: string, object: Record<string, unknown>) {
		const body = JSON.stringify({ id, object: 'event', type, created: REFUNDED, data: { object } });
		return deliver(body, await sign(body, CONFIGURED.STRIPE_WEBHOOK_SECRET));
	}

	const settlement = () =>
		signed('evt_settle', 'payment_intent.succeeded', { id: 'pi_1', object: 'payment_intent' });
	const refund = () => signed('evt_r1', 'refund.created', { id: 're_1', object: 'refund' });

	async function refundRows() {
		const results = await all<{ provider_txn_id: string; amount_minor: number }>(
			stmt(`select provider_txn_id, amount_minor from payment where direction = 'refund'`)
		);
		return results;
	}

	it('posts the refund of a settled gift, and answers 200', async () => {
		stripeHolds(await quotedGift());
		await settlement();

		const { response } = await refund();

		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ outcome: 'posted' });
		expect(await refundRows()).toEqual([{ provider_txn_id: 're_1', amount_minor: 10_000 }]);
	});

	it('asks again for a refund that arrives before its gift settles, and posts it once it has', async () => {
		stripeHolds(await quotedGift());

		const early = await refund();

		expect(early.response.status).toBe(503);
		expect(await refundRows()).toEqual([]);

		await settlement();
		const again = await refund();

		expect(again.response.status).toBe(200);
		expect(await refundRows()).toEqual([{ provider_txn_id: 're_1', amount_minor: 10_000 }]);
	});
});
