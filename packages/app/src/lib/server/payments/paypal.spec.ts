import { describe, expect, it, vi } from 'vitest';
import {
	commitmentMetadata,
	isRetryable,
	type DeliveredAttempt,
	type PaymentProvider,
	type RecurringGiftRequest
} from './provider';
import {
	createPaypalProvider,
	findOrCreateBillingPlan,
	PAYPAL_DEFAULT_API_URL,
	paypalSdkUrl,
	paypalSubscriptions
} from './paypal';
import { SUBSCRIBED_EVENT_TYPES } from '@better-giving/operator/paypal/webhook-listener';

// the adapter, exercised through a recording `fetch` rather than a stubbed SDK.
//
// the seam is one level lower than it looks like it should be, deliberately, and it is the same
// choice ./stripe.spec.ts makes for the same reason: a fake controller object would prove that this
// module calls a method — which was never in doubt — while every mistake worth catching lives in
// what actually goes on the wire. an amount in the wrong unit, a currency in the wrong case, an
// idempotency key that never left, a webhook id read off the request instead of out of the
// configuration: all of them are a request body, and all of them type-check.
//
// `fetch` rather than an injected client, because that is where this adapter's transport bottoms
// out. the SDK is built on axios's fetch adapter (`paypalClient` in ./paypal.ts says why),
// so the request under assertion is the request PayPal would receive, encoded by PayPal's own
// encoder — and the arms that reach past the SDK land in the same recording: the notification API
// and the catalog, neither of which the package ships a controller for. one seam covers both
// halves; ./stripe.spec.ts needs two because that SDK has a client of its own.
//
// ./vitest.config.ts sets `unstubGlobals`, so the stub installed here is taken back before the next
// test runs and no case leaks its script into another.
//
// what this pool cannot see is whether the transport works at all, because a stub answers every
// call. ./paypal-token.spec.ts is where that is covered, inside workerd.

/** one request the adapter made, as the assertions need to read it. */
type Recorded = {
	readonly url: string;
	readonly method: string;
	readonly headers: Record<string, string>;
	readonly body: string;
};

/**
 * a `fetch` that answers from a script and remembers what it was asked.
 *
 * the token request is answered automatically and is not scripted, because it is plumbing rather
 * than subject: the SDK mints one before the first call of every provider, so scripting it would put
 * the same entry at the head of every case and a case that forgot it would fail on the wrong line.
 * it is still recorded, so a case about authentication can assert it.
 *
 * everything else is consumed in order, and running out is an error rather than a default: a test
 * that made one more call than it scripted is a test whose subject did something it was not asked
 * to, and a permissive fallback would hide exactly that.
 */
function recording(responses: readonly { status: number; json: unknown }[]) {
	const remaining = [...responses];
	const calls: Recorded[] = [];

	vi.stubGlobal('fetch', async (input: Request | string | URL, init?: RequestInit) => {
		const request = input instanceof Request ? input : new Request(String(input), init);
		const url = request.url;
		calls.push({
			url,
			method: request.method,
			headers: Object.fromEntries(request.headers),
			body: await request.clone().text()
		});

		if (url.endsWith('/v1/oauth2/token')) {
			return Response.json({
				access_token: 'A21AA-token',
				token_type: 'Bearer',
				expires_in: 32400
			});
		}

		const next = remaining.shift();
		if (!next) throw new Error(`unscripted request: ${request.method} ${url}`);
		// a 204 is an answer this adapter has to read — PayPal's cancel is one — and a body is
		// illegal on it, so `Response.json` throws rather than answering. scripted as `null`.
		if (next.json === null) return new Response(null, { status: next.status });
		return Response.json(next.json, { status: next.status });
	});

	return { calls };
}

/** the call the adapter made past the token, which is the one every case is about. */
const apiCall = (calls: readonly Recorded[], index = 0): Recorded | undefined =>
	calls.filter((call) => !call.url.endsWith('/v1/oauth2/token'))[index];

/** the path one recorded call was made to, without the query the SDK appends for optional filters. */
const path = (call: Recorded | undefined): string => new URL(call?.url ?? 'https://x/').pathname;

/** the query one recorded call was made with, which is where a list's filter and its paging are. */
const query = (call: Recorded | undefined): URLSearchParams =>
	new URL(call?.url ?? 'https://x/').searchParams;

/** the request body of one recorded call, parsed. */
const sent = (call: Recorded | undefined): Record<string, unknown> =>
	JSON.parse(call?.body || '{}') as Record<string, unknown>;

const CREDENTIALS = {
	clientId: 'Aa-notarealclientid',
	clientSecret: 'EL-notarealsecret',
	apiUrl: PAYPAL_DEFAULT_API_URL,
	webhookId: '7YN47048TX2895013'
};

/** the smallest request that is valid, for cases asserting something other than validation. */
const REQUEST = {
	amountMinor: 1000,
	currency: 'USD',
	method: 'paypal',
	idempotencyKey: 'attempt-1',
	deploymentOrigin: 'https://donate.example.org'
} as const;

/** the fields the adapter reads off a created order, and nothing else. */
const ORDER = { id: '5O190127TN364715T', status: 'CREATED' };

/** the plan a monthly gift of $25.00 is charged on, as every case about one asks for it. */
const MONTHLY = { amountMinor: 2500, currency: 'USD', interval: 'monthly' } as const;

/**
 * one plan as PayPal lists it, matching {@link MONTHLY} until a case overrides a field.
 *
 * written out rather than built from the adapter's own request body: a fixture derived from the
 * subject agrees with it by construction, and what these cases are about is whether this app reads
 * PayPal's shape correctly.
 */
const heldPlan = (
	over: { id?: string; status?: string; currency?: string; value?: string; threshold?: number } = {}
) => ({
	id: over.id ?? 'P-5ML4271244454362WXNWU5NQ',
	product_id: 'BETTER-GIVING-RECURRING-GIFT',
	status: over.status ?? 'ACTIVE',
	billing_cycles: [
		{
			tenure_type: 'REGULAR',
			sequence: 1,
			total_cycles: 0,
			frequency: { interval_unit: 'MONTH', interval_count: 1 },
			pricing_scheme: {
				fixed_price: { currency_code: over.currency ?? 'USD', value: over.value ?? '25.00' }
			}
		}
	],
	payment_preferences: {
		auto_bill_outstanding: false,
		payment_failure_threshold: over.threshold ?? 1
	}
});

describe('createIntent', () => {
	/**
	 * minor units become a decimal string at the currency's own scale.
	 *
	 * this is the conversion Stripe's adapter does not have to make, which is exactly why it is the
	 * first thing asserted: PayPal's `value` is a decimal string in major units and this app stores
	 * integer minor units everywhere (CLAUDE.md), so every gift crosses a units boundary here. a
	 * divide by ten charges a tenth, a multiply charges ten times, and both are plausible figures
	 * nothing downstream disagrees with.
	 */
	it('sends the amount as a decimal string at the currency’s scale', async () => {
		const { calls } = recording([{ status: 201, json: ORDER }]);

		await createPaypalProvider(CREDENTIALS).createIntent({ ...REQUEST, amountMinor: 12345 });

		expect(path(apiCall(calls))).toBe('/v2/checkout/orders');
		expect(sent(apiCall(calls))).toMatchObject({
			purchase_units: [{ amount: { currency_code: 'USD', value: '123.45' } }]
		});
	});
});

describe('the metadata an order carries', () => {
	/**
	 * everything the port writes rides one field, because PayPal has one field to ride.
	 *
	 * there is no metadata map on an order: `custom_id` on the purchase unit is the whole of what an
	 * API caller may write on it, and it is the field the capture and the delivery carry back
	 * (https://developer.paypal.com/docs/api/orders/v2/#definition-purchase_unit_request). so the map
	 * the port defines is encoded into it, and the encoding is asserted here rather than left to the
	 * round trip below, because a settlement that cannot be read back is a gift with no donation
	 * attached and it is discovered when the books are read.
	 */
	it('writes the whole metadata map into the purchase unit’s custom_id', async () => {
		const { calls } = recording([{ status: 201, json: ORDER }]);

		await createPaypalProvider(CREDENTIALS).createIntent({
			...REQUEST,
			metadata: {
				donation_id: '019412e0-8a1f-7000-9000-a1b2c3d4e5f6',
				gift_minor: '9700',
				fee_covered: 'true',
				fee_rail: 'paypal'
			}
		});

		const unit = (sent(apiCall(calls)).purchase_units as { custom_id: string }[])[0];
		expect(JSON.parse(unit?.custom_id ?? '{}')).toEqual({
			donation_id: '019412e0-8a1f-7000-9000-a1b2c3d4e5f6',
			gift_minor: '9700',
			fee_covered: 'true',
			fee_rail: 'paypal'
		});
	});

	/**
	 * metadata too long for the field is refused, and nothing is charged.
	 *
	 * `custom_id` is capped at 255 characters and PayPal refuses a longer one outright, so the value
	 * either fits or there is no order. what this guard buys over that refusal is which failure the
	 * caller is told about — and what it forecloses is the alternative nobody would notice: an
	 * encoding that trimmed to fit would mint a perfectly good order whose `donation_id` is half a
	 * UUID, settle it, and leave the gift unroutable under a 200.
	 */
	it('refuses metadata that will not fit the field rather than trimming it', async () => {
		const { calls } = recording([]);

		const result = await createPaypalProvider(CREDENTIALS).createIntent({
			...REQUEST,
			metadata: { donation_id: 'd'.repeat(300) }
		});

		expect(result.ok === false && result.reason).toBe('invalid_request');
		expect(apiCall(calls)).toBeUndefined();
	});
});

/** the five headers PayPal signs a delivery with, as a listener receives them. */
const DELIVERY_HEADERS = {
	'paypal-transmission-id': '69cd13f0-d67a-11e5-baa3-778b53f4ae55',
	'paypal-transmission-time': '2026-08-16T22:20:08Z',
	'paypal-transmission-sig': 'thyEr3QCIhkC2gwCnZpU/4AS2A==',
	'paypal-cert-url': 'https://api.paypal.com/v1/notifications/certs/CERT-abc',
	'paypal-auth-algo': 'SHA256withRSA'
};

/** one delivery, as the route that owns the endpoint hands it over. */
function delivery(event: Record<string, unknown>, headers = DELIVERY_HEADERS) {
	return { body: JSON.stringify(event), headers };
}

const APPROVED_EVENT = {
	id: 'WH-1AB23456CD789012E-3FG45678HI901234J',
	event_type: 'CHECKOUT.ORDER.APPROVED',
	resource_type: 'checkout-order',
	resource_version: '2.0',
	create_time: '2026-08-16T22:20:08Z',
	resource: { id: '5O190127TN364715T' }
};

/**
 * a Payments v2 refund of {@link CAPTURE}, in the shape `GET /v2/payments/refunds/{id}` answers and
 * `PAYMENT.CAPTURE.REFUNDED` carries (`refund` in payments_payment_v2.json,
 * https://github.com/paypal/paypal-rest-api-specifications). `up` is the capture it reverses.
 */
const CAPTURE_REFUND = {
	id: '1JU08902781691411',
	status: 'COMPLETED',
	amount: { currency_code: 'USD', value: '97.00' },
	seller_payable_breakdown: {
		gross_amount: { currency_code: 'USD', value: '97.00' },
		paypal_fee: { currency_code: 'USD', value: '2.60' },
		net_amount: { currency_code: 'USD', value: '94.40' },
		total_refunded_amount: { currency_code: 'USD', value: '97.00' }
	},
	create_time: '2026-08-20T09:12:40Z',
	update_time: '2026-08-20T09:12:40Z',
	links: [
		{
			rel: 'self',
			method: 'GET',
			href: 'https://api-m.paypal.com/v2/payments/refunds/1JU08902781691411'
		},
		{
			rel: 'up',
			method: 'GET',
			href: 'https://api-m.paypal.com/v2/payments/captures/3C679366HH908993F'
		}
	]
};

const CAPTURE_REFUND_EVENT = {
	id: 'WH-3UE850097C805102A-18305212AB1299210',
	event_version: '1.0',
	event_type: 'PAYMENT.CAPTURE.REFUNDED',
	resource_type: 'refund',
	resource_version: '2.0',
	create_time: '2026-08-20T09:12:44Z',
	resource: CAPTURE_REFUND
};

/**
 * a Payments v1 refund of one collection, in the shape `GET /v1/payments/refund/{id}` answers and
 * `PAYMENT.SALE.REFUNDED` carries. no spec ships for Payments v1; the fields are `Refund` in
 * PayPal's own PHP SDK (https://github.com/paypal/PayPal-PHP-SDK, lib/PayPal/Api/Refund.php).
 */
const SALE_REFUND = {
	id: '0P209507D6694645N',
	state: 'completed',
	amount: { total: '97.13', currency: 'USD' },
	sale_id: '1KE4800513426762K',
	parent_payment: 'PAY-5YK922393D847794YKER7MUI',
	create_time: '2026-09-20T09:12:40Z',
	update_time: '2026-09-20T09:12:40Z',
	links: [
		{
			rel: 'self',
			method: 'GET',
			href: 'https://api-m.paypal.com/v1/payments/refund/0P209507D6694645N'
		},
		{
			rel: 'sale',
			method: 'GET',
			href: 'https://api-m.paypal.com/v1/payments/sale/1KE4800513426762K'
		}
	]
};

const SALE_REFUND_EVENT = {
	id: 'WH-7PW05393VB0425420-9TX43236LN297221L',
	event_version: '1.0',
	event_type: 'PAYMENT.SALE.REFUNDED',
	resource_type: 'refund',
	create_time: '2026-09-20T09:12:44Z',
	resource: SALE_REFUND
};

/**
 * a dispute over {@link CAPTURE}, in the shape `GET /v1/customer/disputes/{id}` answers and the
 * `CUSTOMER.DISPUTE.*` events carry (`dispute` in customer_disputes_v1.json,
 * https://github.com/paypal/paypal-rest-api-specifications): a claim holding the capture's money,
 * waiting on the merchant.
 */
const DISPUTE = {
	dispute_id: 'PP-D-27803',
	create_time: '2026-08-22T09:46:54.926Z',
	update_time: '2026-08-22T09:49:53.336Z',
	disputed_transactions: [
		{
			buyer_transaction_id: '7XB07472F52871902',
			seller_transaction_id: '3C679366HH908993F',
			create_time: '2026-08-16T22:21:19.000Z',
			transaction_status: 'HELD',
			gross_amount: { currency_code: 'USD', value: '97.00' }
		}
	],
	reason: 'UNAUTHORISED',
	status: 'WAITING_FOR_SELLER_RESPONSE',
	dispute_amount: { currency_code: 'USD', value: '97.00' },
	dispute_life_cycle_stage: 'CHARGEBACK',
	dispute_channel: 'INTERNAL',
	seller_response_due_date: '2026-09-01T09:46:54.926Z',
	links: [
		{ rel: 'self', method: 'GET', href: 'https://api-m.paypal.com/v1/customer/disputes/PP-D-27803' }
	]
};

const DISPUTE_EVENT = {
	id: 'WH-4M0448861G563140B-9EX36365822141321',
	event_version: '1.0',
	event_type: 'CUSTOMER.DISPUTE.CREATED',
	resource_type: 'dispute',
	create_time: '2026-08-22T09:46:55Z',
	resource: DISPUTE
};

/**
 * PayPal taking a capture's money back, in the shape `PAYMENT.CAPTURE.REVERSED` carries: a
 * Payments v2 refund of the capture, which is the method PayPal names for the event
 * (https://developer.paypal.com/api/rest/webhooks/event-names). its figure signed negative, the way
 * money leaving the merchant may be stated: what the reads hold to is its magnitude.
 */
const CAPTURE_REVERSAL = {
	...CAPTURE_REFUND,
	id: '4VD21843TJ104552R',
	amount: { currency_code: 'USD', value: '-97.00' },
	links: [
		{
			rel: 'self',
			method: 'GET',
			href: 'https://api-m.paypal.com/v2/payments/refunds/4VD21843TJ104552R'
		},
		CAPTURE_REFUND.links[1]
	]
};

describe('verifyEvent', () => {
	/**
	 * a deployment with no listener id verifies nothing, and says so before reading anything.
	 *
	 * `not_configured` rather than `bad_signature`, which is the difference between a delivery held
	 * open and a delivery lost: it is a retryable reason (`RETRYABLE_FAILURE_REASONS` in
	 * ./provider.ts), so the route answers 5xx and PayPal brings the delivery back across a window
	 * measured in days — which is the window an operator sets this value inside.
	 *
	 * checked before the headers, because a delivery carrying a perfect signature is no more
	 * verifiable here than one carrying none, and what an operator has to do about it is set a value
	 * rather than look at the request.
	 */
	it('refuses a delivery as not_configured when no webhook id is held', async () => {
		const { calls } = recording([]);

		const result = await createPaypalProvider({ ...CREDENTIALS, webhookId: null }).verifyEvent(
			delivery(APPROVED_EVENT)
		);

		expect(result.ok === false && result.reason).toBe('not_configured');
		expect(result.ok === false && result.detail).toContain('PAYPAL_WEBHOOK_ID');
		expect(calls).toEqual([]);
	});

	/**
	 * a delivery PayPal will not vouch for is refused, and nothing is read out of it.
	 *
	 * this endpoint is public and it grants donation records, so an unverified body is a way to write
	 * yourself a receipt. the order matters as much as the answer: the body is handed to PayPal to be
	 * vouched for and is read for nothing else until it has been, which is why a refusal here carries
	 * no event id and no order id — there is nothing in an unverified body that may be believed.
	 */
	it('refuses a delivery PayPal reports as FAILURE', async () => {
		const { calls } = recording([{ status: 200, json: { verification_status: 'FAILURE' } }]);

		const result = await createPaypalProvider(CREDENTIALS).verifyEvent(delivery(APPROVED_EVENT));

		expect(path(apiCall(calls))).toBe('/v1/notifications/verify-webhook-signature');
		expect(result.ok === false && result.reason).toBe('bad_signature');
	});

	/**
	 * the listener id sent for verification is the configured one, never a value off the request.
	 *
	 * this is the whole of what makes the check mean anything. every other field in that request is
	 * taken from the delivery, so an id taken from it too would be a caller vouching for their own
	 * delivery against their own listener — a signature check that verifies whatever it is handed.
	 */
	it('verifies against the configured listener id and not anything in the delivery', async () => {
		const { calls } = recording([{ status: 200, json: { verification_status: 'FAILURE' } }]);

		await createPaypalProvider(CREDENTIALS).verifyEvent(
			delivery({ ...APPROVED_EVENT, webhook_id: 'ATTACKERS-OWN-LISTENER' })
		);

		expect(sent(apiCall(calls))).toMatchObject({
			webhook_id: '7YN47048TX2895013',
			transmission_id: DELIVERY_HEADERS['paypal-transmission-id'],
			transmission_time: DELIVERY_HEADERS['paypal-transmission-time'],
			transmission_sig: DELIVERY_HEADERS['paypal-transmission-sig'],
			cert_url: DELIVERY_HEADERS['paypal-cert-url'],
			auth_algo: DELIVERY_HEADERS['paypal-auth-algo']
		});
	});

	/**
	 * a delivery short of a header it is signed with is refused before PayPal is asked.
	 *
	 * the shape a hand-rolled POST at a public address takes. asked anyway, the verification would be
	 * refused as a malformed request — which reads as this app's bug rather than as the delivery not
	 * being PayPal's, and spends a round trip to arrive at the wrong sentence.
	 */
	it('refuses a delivery missing any signing header without asking PayPal', async () => {
		const { calls } = recording([]);
		const { 'paypal-transmission-sig': _omitted, ...rest } = DELIVERY_HEADERS;

		const result = await createPaypalProvider(CREDENTIALS).verifyEvent(
			delivery(APPROVED_EVENT, rest as typeof DELIVERY_HEADERS)
		);

		expect(result.ok === false && result.reason).toBe('bad_signature');
		expect(apiCall(calls)).toBeUndefined();
	});

	/**
	 * a verification that cannot be reached holds the delivery open rather than losing it.
	 *
	 * the cost of routing verification through PayPal rather than through local cryptography is one
	 * more outbound call per delivery, and this is the failure that buys: `unreachable` is retryable
	 * (`RETRYABLE_FAILURE_REASONS` in ./provider.ts), so the route answers 5xx and PayPal brings the
	 * delivery back. reported as `bad_signature` — the neighbouring answer, and the tempting one,
	 * since neither says the delivery is genuine — it would be terminal, and one bad minute between
	 * two machines would be a settled gift that never reaches the books.
	 */
	it('reports a verification it could not reach as unreachable', async () => {
		vi.stubGlobal('fetch', async () => {
			throw new TypeError('Network connection lost.');
		});

		const result = await createPaypalProvider(CREDENTIALS).verifyEvent(delivery(APPROVED_EVENT));

		expect(result.ok === false && result.reason).toBe('unreachable');
	});

	/**
	 * a verified delivery this app subscribes to nothing for is answered rather than dropped.
	 *
	 * `ignored` is a success: the route answers 2xx and PayPal stops, which is what a delivery that
	 * needs nothing done deserves. a failure here would buy days of redelivery for a no-op.
	 */
	it('reports a verified delivery it acts on nothing for as ignored', async () => {
		recording([{ status: 200, json: { verification_status: 'SUCCESS' } }]);

		const result = await createPaypalProvider(CREDENTIALS).verifyEvent(
			delivery({ ...APPROVED_EVENT, event_type: 'INVOICING.INVOICE.PAID' })
		);

		expect(result).toEqual({
			ok: true,
			value: {
				id: APPROVED_EVENT.id,
				kind: 'ignored',
				type: 'INVOICING.INVOICE.PAID',
				occurredAt: new Date('2026-08-16T22:20:08Z')
			}
		});
	});

	/** the ordinary case: the payer approved, and the delivery names the order to reconcile. */
	it('reports an approved order as a settlement naming that order', async () => {
		recording([{ status: 200, json: { verification_status: 'SUCCESS' } }]);

		const result = await createPaypalProvider(CREDENTIALS).verifyEvent(delivery(APPROVED_EVENT));

		expect(result).toEqual({
			ok: true,
			value: {
				id: APPROVED_EVENT.id,
				kind: 'settlement',
				type: 'CHECKOUT.ORDER.APPROVED',
				providerTxnId: '5O190127TN364715T',
				occurredAt: new Date('2026-08-16T22:20:08Z')
			}
		});
	});

	/**
	 * a capture delivery is reconciled against the order behind it, never against the capture.
	 *
	 * the two deliveries about one gift name two different objects — an order event names the order,
	 * a capture event names the capture — and `payment.provider_txn_id` holds the order id, because
	 * that is what `createIntent` returned before either delivery existed. resolved to the capture
	 * instead, the second delivery would open a second row for money already recorded.
	 */
	it('reports a completed capture as a settlement naming the order behind it', async () => {
		recording([{ status: 200, json: { verification_status: 'SUCCESS' } }]);

		const result = await createPaypalProvider(CREDENTIALS).verifyEvent(
			delivery({
				...APPROVED_EVENT,
				event_type: 'PAYMENT.CAPTURE.COMPLETED',
				resource_type: 'capture',
				resource: {
					id: '3C679366HH908993F',
					supplementary_data: { related_ids: { order_id: '5O190127TN364715T' } }
				}
			})
		);

		expect(result.ok && result.value).toMatchObject({
			kind: 'settlement',
			providerTxnId: '5O190127TN364715T'
		});
	});

	/**
	 * a delivery under a name this app subscribes to whose resource it cannot read is refused, and
	 * terminally: no redelivery of the same shape reads any differently.
	 *
	 * `PAYMENT.CAPTURE.COMPLETED` is published under Payments v2 and under Payments v1, and the two
	 * carry different resources under one name — so this is the shape a listener subscribed to the
	 * older one produces. reported as `ignored` it would be a settled gift dropped in silence under a
	 * 200, which is the failure that loses money without anything to find later.
	 */
	it('refuses a subscribed delivery whose resource names no order', async () => {
		recording([{ status: 200, json: { verification_status: 'SUCCESS' } }]);

		const result = await createPaypalProvider(CREDENTIALS).verifyEvent(
			delivery({
				...APPROVED_EVENT,
				event_type: 'PAYMENT.CAPTURE.COMPLETED',
				resource_type: 'capture',
				resource: { id: '3C679366HH908993F' }
			})
		);

		expect(result.ok === false && result.reason).toBe('unsupported');
		expect(result.ok === false && result.detail).toContain('resource_version');
	});

	/**
	 * every delivery about a repeating gift is one kind, naming the object PayPal sent it about.
	 *
	 * the id is a sale's on the charge event and a subscription's on the five lifecycle ones, and
	 * which of the two it is stays inside the adapter — `RecurringEvent` in ./provider.ts says why a
	 * caller reading PayPal's own id prefixes is the thing this port exists to prevent.
	 *
	 * the table is the list this deployment subscribes to, and `PaypalEventTypes` in
	 * packages/console/internal/release/config.go registers each of them on the listener. a member
	 * missing here is a charge that reaches no books.
	 */
	it.each([
		['PAYMENT.SALE.COMPLETED', '1KE4800513426762K'],
		['BILLING.SUBSCRIPTION.ACTIVATED', 'I-BW452GLLEP1G'],
		['BILLING.SUBSCRIPTION.CANCELLED', 'I-BW452GLLEP1G'],
		['BILLING.SUBSCRIPTION.EXPIRED', 'I-BW452GLLEP1G'],
		['BILLING.SUBSCRIPTION.SUSPENDED', 'I-BW452GLLEP1G']
	])('reports %s as a recurring delivery naming its own resource', async (type, id) => {
		recording([{ status: 200, json: { verification_status: 'SUCCESS' } }]);

		const result = await createPaypalProvider(CREDENTIALS).verifyEvent(
			delivery({ ...APPROVED_EVENT, event_type: type, resource: { id } })
		);

		expect(result.ok && result.value).toEqual({
			id: APPROVED_EVENT.id,
			kind: 'recurring',
			type,
			providerNoticeId: id,
			occurredAt: new Date('2026-08-16T22:20:08Z')
		});
	});

	/**
	 * a failed payment's delivery carries the attempt as the subscription stood when it failed.
	 *
	 * its resource is the subscription, and a redelivery repeats it unchanged — so its
	 * `billing_info` is the one account of this attempt no later failure can overwrite, where a read
	 * made after the next failure reports that one.
	 */
	it('reads the failed attempt off the delivery itself', async () => {
		recording([{ status: 200, json: { verification_status: 'SUCCESS' } }]);

		const result = await createPaypalProvider(CREDENTIALS).verifyEvent(
			delivery({
				...APPROVED_EVENT,
				event_type: 'BILLING.SUBSCRIPTION.PAYMENT.FAILED',
				resource_type: 'subscription',
				resource: failedCommitment()
			})
		);

		expect(result.ok && result.value).toEqual({
			id: APPROVED_EVENT.id,
			kind: 'recurring',
			type: 'BILLING.SUBSCRIPTION.PAYMENT.FAILED',
			providerNoticeId: 'I-BW452GLLEP1G',
			occurredAt: new Date('2026-08-16T22:20:08Z'),
			delivered: {
				attemptCount: 1,
				nextRetryAt: new Date('2026-09-21T22:20:08Z'),
				failedAt: new Date('2026-09-16T22:20:08Z'),
				amountMinor: 2500,
				currency: 'USD'
			}
		});
	});

	it('reads no retry where the failed payment’s delivery names none', async () => {
		recording([{ status: 200, json: { verification_status: 'SUCCESS' } }]);

		const result = await createPaypalProvider(CREDENTIALS).verifyEvent(
			delivery({
				...APPROVED_EVENT,
				event_type: 'BILLING.SUBSCRIPTION.PAYMENT.FAILED',
				resource: failedCommitment({ count: 3, retry: null })
			})
		);

		expect(result.ok && result.value.kind === 'recurring' && result.value.delivered).toMatchObject({
			attemptCount: 3,
			nextRetryAt: null
		});
	});

	/**
	 * a failed payment's delivery that does not state the attempt is passed on without one, for the
	 * read to state it (`readRecurringGift` below): the subscription's `last_failed_payment` is
	 * optional in the spec, so a body short of it is still the failure it reports.
	 */
	it.each([
		['no billing_info at all', { id: 'I-BW452GLLEP1G' }],
		['an amount it cannot read', failedCommitment({ value: 'twenty-five' })],
		['a count of no failures', failedCommitment({ count: 0 })],
		['a failure time it cannot read', failedCommitment({ time: 'last tuesday' })],
		['a retry time it cannot read', failedCommitment({ retry: 'next tuesday' })],
		[
			'no count of failures',
			commitment({
				billing_info: {
					last_failed_payment: {
						amount: { currency_code: 'USD', value: '25.00' },
						time: '2026-09-16T22:20:08Z'
					}
				}
			})
		]
	])(
		'passes on a failed payment whose delivery carries %s without an attempt',
		async (_why, resource) => {
			recording([{ status: 200, json: { verification_status: 'SUCCESS' } }]);

			const result = await createPaypalProvider(CREDENTIALS).verifyEvent(
				delivery({
					...APPROVED_EVENT,
					event_type: 'BILLING.SUBSCRIPTION.PAYMENT.FAILED',
					resource_type: 'subscription',
					resource
				})
			);

			expect(result.ok && result.value).toStrictEqual({
				id: APPROVED_EVENT.id,
				kind: 'recurring',
				type: 'BILLING.SUBSCRIPTION.PAYMENT.FAILED',
				providerNoticeId: 'I-BW452GLLEP1G',
				occurredAt: new Date('2026-08-16T22:20:08Z')
			});
		}
	);

	/**
	 * a refund delivery is a reversal naming the refund, never the capture or the sale it reverses.
	 *
	 * the refund's id is what the reversal read fetches and what the refund row is keyed on; the
	 * object it reverses is read off the refund itself, fresh.
	 */
	it.each([
		['PAYMENT.CAPTURE.REFUNDED', CAPTURE_REFUND_EVENT],
		['PAYMENT.SALE.REFUNDED', SALE_REFUND_EVENT]
	])('reports %s as a reversal naming the refund', async (type, event) => {
		recording([{ status: 200, json: { verification_status: 'SUCCESS' } }]);

		const result = await createPaypalProvider(CREDENTIALS).verifyEvent(delivery(event));

		expect(result.ok && result.value).toEqual({
			id: event.id,
			kind: 'reversal',
			type,
			providerNoticeId: event.resource.id,
			occurredAt: new Date(event.create_time)
		});
	});

	/**
	 * a dispute delivery is a reversal naming the dispute, which a dispute resource carries as
	 * `dispute_id` rather than `id`; the dispute's own id is what every report of one chargeback
	 * resolves to.
	 */
	it.each(['CUSTOMER.DISPUTE.CREATED', 'CUSTOMER.DISPUTE.UPDATED', 'CUSTOMER.DISPUTE.RESOLVED'])(
		'reports %s as a reversal naming the dispute',
		async (type) => {
			recording([{ status: 200, json: { verification_status: 'SUCCESS' } }]);

			const result = await createPaypalProvider(CREDENTIALS).verifyEvent(
				delivery({ ...DISPUTE_EVENT, event_type: type })
			);

			expect(result.ok && result.value).toEqual({
				id: DISPUTE_EVENT.id,
				kind: 'reversal',
				type,
				providerNoticeId: 'PP-D-27803',
				occurredAt: new Date(DISPUTE_EVENT.create_time)
			});
		}
	);

	/** PayPal taking money back is a reversal naming the refund resource the event carries. */
	it.each(['PAYMENT.CAPTURE.REVERSED', 'PAYMENT.SALE.REVERSED'])(
		'reports %s as a reversal naming its refund',
		async (type) => {
			recording([{ status: 200, json: { verification_status: 'SUCCESS' } }]);

			const result = await createPaypalProvider(CREDENTIALS).verifyEvent(
				delivery({ ...CAPTURE_REFUND_EVENT, event_type: type, resource: CAPTURE_REVERSAL })
			);

			expect(result.ok && result.value).toMatchObject({
				kind: 'reversal',
				type,
				providerNoticeId: '4VD21843TJ104552R'
			});
		}
	);

	/**
	 * a subscribed refund delivery whose resource names nothing is refused, terminally, for the reason
	 * a settlement's is: reported as `ignored` it would be a refund dropped in silence under a 200.
	 */
	it('refuses a refund delivery whose resource names nothing', async () => {
		recording([{ status: 200, json: { verification_status: 'SUCCESS' } }]);

		const result = await createPaypalProvider(CREDENTIALS).verifyEvent(
			delivery({ ...CAPTURE_REFUND_EVENT, resource: {} })
		);

		expect(result.ok === false && result.reason).toBe('unsupported');
		expect(result.ok === false && result.detail).toContain('resource_version');
	});

	/**
	 * the events about a plan, a product, and a subscription being made or revised are answered and
	 * acted on for nothing: this app created each object itself and nothing here revises one
	 * (`SUBSCRIBED_EVENT_TYPES` in packages/operator/src/paypal/webhook-listener.ts names what is
	 * acted on). `ignored` is a success — the route answers 2xx and PayPal stops — where a refusal
	 * would buy days of redelivery for a no-op.
	 */
	it.each([
		'BILLING.SUBSCRIPTION.CREATED',
		'BILLING.SUBSCRIPTION.UPDATED',
		'CATALOG.PRODUCT.UPDATED',
		'BILLING.PLAN.UPDATED'
	])('reports %s as ignored', async (type) => {
		recording([{ status: 200, json: { verification_status: 'SUCCESS' } }]);

		const result = await createPaypalProvider(CREDENTIALS).verifyEvent(
			delivery({ ...APPROVED_EVENT, event_type: type })
		);

		expect(result.ok && result.value.kind).toBe('ignored');
	});

	/**
	 * a subscribed delivery about a repeating gift whose resource names nothing is refused, terminally.
	 *
	 * the same shape an unreadable capture takes above, and for the same reason: `BILLING.SUBSCRIPTION.*`
	 * is published under the live Subscriptions set and under the deprecated Billing Agreements set,
	 * and the two carry different resources under one name. reported as `ignored` it would be a
	 * charge dropped in silence under a 200.
	 */
	it('refuses a recurring delivery whose resource names nothing', async () => {
		recording([{ status: 200, json: { verification_status: 'SUCCESS' } }]);

		const result = await createPaypalProvider(CREDENTIALS).verifyEvent(
			delivery({ ...APPROVED_EVENT, event_type: 'PAYMENT.SALE.COMPLETED', resource: {} })
		);

		expect(result.ok === false && result.reason).toBe('unsupported');
		expect(result.ok === false && result.detail).toContain('resource_version');
	});

	/**
	 * the same delivery twice answers the same way, which is what makes a redelivery cost nothing.
	 *
	 * PayPal redelivers a non-2xx for days and a duplicate is ordinary rather than exceptional. the
	 * handler no-ops on `PaymentEvent.id`, so what this holds is that the id and the order a second
	 * delivery resolves to are the ones the first resolved to — a verification that read anything off
	 * the attempt rather than off the delivery would break that and nothing downstream would see it.
	 */
	it('answers a redelivered event exactly as it answered the first', async () => {
		recording([
			{ status: 200, json: { verification_status: 'SUCCESS' } },
			{ status: 200, json: { verification_status: 'SUCCESS' } }
		]);
		const provider = createPaypalProvider(CREDENTIALS);

		const first = await provider.verifyEvent(delivery(APPROVED_EVENT));
		const again = await provider.verifyEvent(delivery(APPROVED_EVENT));

		expect(again).toEqual(first);
		expect(first.ok).toBe(true);
	});
});

/** a capture as Payments v2 reports it, which is where the fee and the gross are read from. */
const CAPTURE = {
	id: '3C679366HH908993F',
	status: 'COMPLETED',
	custom_id: JSON.stringify({ donation_id: '019412e0-8a1f-7000-9000-a1b2c3d4e5f6' }),
	create_time: '2026-08-16T22:21:19Z',
	supplementary_data: { related_ids: { order_id: '5O190127TN364715T' } },
	seller_receivable_breakdown: {
		gross_amount: { currency_code: 'USD', value: '97.00' },
		paypal_fee: { currency_code: 'USD', value: '3.11' },
		net_amount: { currency_code: 'USD', value: '93.89' }
	}
};

/** the order a capture hangs off, as Orders v2 reports it once the payer has approved. */
const captured = (overrides: Record<string, unknown> = {}) => ({
	id: '5O190127TN364715T',
	status: 'COMPLETED',
	create_time: '2026-08-16T22:20:08Z',
	payment_source: { paypal: { email_address: 'payer@example.org' } },
	purchase_units: [
		{
			custom_id: CAPTURE.custom_id,
			amount: { currency_code: 'USD', value: '97.00' },
			payments: { captures: [{ id: CAPTURE.id, status: 'COMPLETED' }] }
		}
	],
	...overrides
});

/** one refund delivery, as `verifyEvent` hands it to the reversal read. */
const reversal = (type: string, providerNoticeId: string) => ({
	id: 'WH-3UE850097C805102A-18305212AB1299210',
	kind: 'reversal' as const,
	type,
	providerNoticeId,
	occurredAt: new Date('2026-08-20T09:12:44Z')
});

describe('readReversal on a one-off gift’s capture', () => {
	/**
	 * a completed refund reads back as the order the gift settled on, never the capture.
	 *
	 * the order id is what `readSettlement` reports and what the gift's `payment` row holds, so it is
	 * the only id the writer can find the gift by; the refund's own id keys the refund row. the
	 * metadata is the capture's, because a refund carries a `custom_id` of its own rather than a
	 * copy. the fee PayPal gave back is `seller_payable_breakdown.paypal_fee`, the part of its fee
	 * the refund returned to the merchant (`refund` in payments_payment_v2.json).
	 */
	it('reads a completed refund against the order, with the capture’s metadata', async () => {
		const { calls } = recording([
			{ status: 200, json: CAPTURE_REFUND },
			disputesListed(),
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.CAPTURE.REFUNDED', CAPTURE_REFUND.id)
		);

		expect(path(apiCall(calls, 0))).toBe('/v2/payments/refunds/1JU08902781691411');
		expect(path(apiCall(calls, 2))).toBe('/v2/payments/captures/3C679366HH908993F');
		expect(result.ok && result.value).toEqual({
			kind: 'refund',
			reversedTxnId: '5O190127TN364715T',
			providerReversalId: '1JU08902781691411',
			amountMinor: 9700,
			currency: 'USD',
			occurredAt: new Date('2026-08-20T09:12:40Z'),
			reversedMetadata: { donation_id: '019412e0-8a1f-7000-9000-a1b2c3d4e5f6' },
			feeReturnedMinor: 260
		});
	});

	/**
	 * a fee PayPal did not give back is no figure: absent, zero, or stated in a currency other than
	 * the refund's, which is never converted (the rule `feeOf` states for a capture's fee).
	 */
	it.each([
		['absent', { gross_amount: { currency_code: 'USD', value: '97.00' } }],
		['zero', { paypal_fee: { currency_code: 'USD', value: '0.00' } }],
		['in another currency', { paypal_fee: { currency_code: 'EUR', value: '2.40' } }]
	])('reads a returned fee that is %s as none', async (_case, breakdown) => {
		recording([
			{ status: 200, json: { ...CAPTURE_REFUND, seller_payable_breakdown: breakdown } },
			disputesListed(),
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.CAPTURE.REFUNDED', CAPTURE_REFUND.id)
		);

		expect(result.ok && result.value.kind === 'refund' && result.value.feeReturnedMinor).toBeNull();
		expect(result.ok && result.value.kind === 'refund' && result.value.amountMinor).toBe(9700);
	});

	/**
	 * a refund PayPal has not completed has moved no money, whatever event named it: an
	 * eCheck-funded refund is `PENDING` while it clears, and a `FAILED` or `CANCELLED` one never went
	 * out. the next delivery reads it again, and nothing about the capture is needed to say so.
	 */
	it.each(['PENDING', 'FAILED', 'CANCELLED'])(
		'reads a %s refund as having moved nothing',
		async (status) => {
			const { calls } = recording([{ status: 200, json: { ...CAPTURE_REFUND, status } }]);

			const result = await createPaypalProvider(CREDENTIALS).readReversal(
				reversal('PAYMENT.CAPTURE.REFUNDED', CAPTURE_REFUND.id)
			);

			expect(result.ok && result.value).toEqual({
				kind: 'nothing_moved',
				providerReversalId: '1JU08902781691411'
			});
			expect(apiCall(calls, 1)).toBeUndefined();
		}
	);

	/**
	 * a refund whose figure cannot be read is refused rather than read as the whole of the gift.
	 *
	 * `amountMinor: null` on the port means "the rest of what the charge settled", so a figure this
	 * app failed to parse passed on as null would refund the whole gift for a part-refund. a
	 * completed refund's figure never changes, so every redelivery reads the same: `unsupported`,
	 * which the writer tells staff about and answers 200, where a retryable reason would be retried
	 * for three days and then dropped with nobody told.
	 */
	it('refuses a completed refund whose amount is not a figure at the currency’s scale', async () => {
		recording([
			{
				status: 200,
				json: { ...CAPTURE_REFUND, amount: { currency_code: 'USD', value: '25.001' } }
			},
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.CAPTURE.REFUNDED', CAPTURE_REFUND.id)
		);

		expect(result.ok === false && result.reason).toBe('unsupported');
	});

	/**
	 * a refund that names no capture reverses nothing this app can find, and every redelivery reads
	 * the same, so it is refused terminally — the writer tells staff and answers 200 — rather than
	 * held open for PayPal's whole retry window.
	 */
	it('refuses a completed refund that links to no capture, asking nothing more', async () => {
		const { calls } = recording([
			{ status: 200, json: { ...CAPTURE_REFUND, links: [CAPTURE_REFUND.links[0]] } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.CAPTURE.REFUNDED', CAPTURE_REFUND.id)
		);

		expect(result.ok === false && result.reason).toBe('unsupported');
		expect(apiCall(calls, 1)).toBeUndefined();
	});
});

describe('readReversal on a dispute', () => {
	/** PayPal listing the dispute read as the only one on its transaction. */
	const alone = () =>
		disputesListed({ dispute_id: 'PP-D-27803', create_time: DISPUTE.create_time });

	/**
	 * a dispute holding the capture's money reads as opened, against the order the gift settled on.
	 *
	 * the dispute names the capture as `seller_transaction_id`; the capture names the order and
	 * carries the gift's metadata, exactly as a refund's read reaches them. the deadline is the
	 * merchant's, and the link is PayPal's Resolution Center at the address this deployment talks to.
	 */
	it('reads a dispute whose transaction is held as opened, with the deadline and the reason', async () => {
		const { calls } = recording([
			{ status: 200, json: DISPUTE },
			alone(),
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.CREATED', 'PP-D-27803')
		);

		expect(path(apiCall(calls, 0))).toBe('/v1/customer/disputes/PP-D-27803');
		expect(path(apiCall(calls, 1))).toBe('/v1/customer/disputes');
		expect(path(apiCall(calls, 2))).toBe('/v2/payments/captures/3C679366HH908993F');
		expect(result.ok && result.value).toEqual({
			kind: 'dispute_opened',
			reversedTxnId: '5O190127TN364715T',
			providerReversalId: 'PP-D-27803',
			amountMinor: 9700,
			currency: 'USD',
			occurredAt: new Date('2026-08-22T09:46:54.926Z'),
			reversedMetadata: { donation_id: '019412e0-8a1f-7000-9000-a1b2c3d4e5f6' },
			feeMinor: null,
			respondBy: new Date('2026-09-01T09:46:54.926Z'),
			reason: 'UNAUTHORISED',
			dashboardUrl: 'https://www.paypal.com/resolutioncenter'
		});
	});

	/**
	 * an inquiry PayPal has placed no hold for has moved nothing, and the capture is not asked:
	 * the transaction still reads `COMPLETED`. the update reporting a hold reads it again.
	 */
	it('reads an open dispute whose transaction is not held as having moved nothing', async () => {
		const { calls } = recording([
			{
				status: 200,
				json: {
					...DISPUTE,
					dispute_life_cycle_stage: 'INQUIRY',
					disputed_transactions: [
						{ ...DISPUTE.disputed_transactions[0], transaction_status: 'COMPLETED' }
					]
				}
			}
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.CREATED', 'PP-D-27803')
		);

		expect(result.ok && result.value).toEqual({
			kind: 'nothing_moved',
			providerReversalId: 'PP-D-27803'
		});
		expect(apiCall(calls, 1)).toBeUndefined();
	});

	/**
	 * a dispute whose one transaction carries no seller id names no gift, and the refusal counts
	 * what it read in the singular.
	 */
	it('refuses a dispute over one transaction it cannot name, counting it as one', async () => {
		const { seller_transaction_id: _, ...unnamed } = { ...DISPUTE.disputed_transactions[0] };
		recording([{ status: 200, json: { ...DISPUTE, disputed_transactions: [unnamed] } }]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.CREATED', 'PP-D-27803')
		);

		expect(result.ok === false && result.reason).toBe('unsupported');
		expect(result.ok === false && result.detail).toContain('names 1 transaction,');
	});

	/**
	 * a dispute decided for the buyer is lost, at the figure PayPal refunded them, with the fee it
	 * charged the merchant: the seller's `DISPUTE_FEE` debit in `fund_movements`. once resolved the
	 * transaction no longer reads held, and the outcome is what decides.
	 */
	it('reads a dispute resolved for the buyer as lost, with the refunded figure and the fee', async () => {
		recording([
			{
				status: 200,
				json: {
					...DISPUTE,
					status: 'RESOLVED',
					update_time: '2026-09-03T11:00:00.000Z',
					disputed_transactions: [
						{ ...DISPUTE.disputed_transactions[0], transaction_status: 'REVERSED' }
					],
					dispute_outcome: {
						outcome_code: 'RESOLVED_BUYER_FAVOUR',
						amount_refunded: { currency_code: 'USD', value: '97.00' }
					},
					fund_movements: [
						{
							party: 'SELLER',
							type: 'DEBIT',
							reason: 'DISPUTE_SETTLEMENT',
							amount: { currency_code: 'USD', value: '97.00' },
							initiated_time: '2026-08-22T09:46:54.926Z'
						},
						{
							party: 'SELLER',
							type: 'DEBIT',
							reason: 'DISPUTE_FEE',
							amount: { currency_code: 'USD', value: '15.00' },
							initiated_time: '2026-09-03T11:00:00.000Z'
						}
					]
				}
			},
			alone(),
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.RESOLVED', 'PP-D-27803')
		);

		expect(result.ok && result.value).toEqual({
			kind: 'dispute_lost',
			reversedTxnId: '5O190127TN364715T',
			providerReversalId: 'PP-D-27803',
			amountMinor: 9700,
			currency: 'USD',
			occurredAt: new Date('2026-09-03T11:00:00.000Z'),
			reversedMetadata: { donation_id: '019412e0-8a1f-7000-9000-a1b2c3d4e5f6' },
			feeMinor: 1500,
			reason: 'UNAUTHORISED',
			dashboardUrl: 'https://www.paypal.com/resolutioncenter'
		});
	});

	/**
	 * the transaction's fee PayPal reimburses at a dispute's close (a seller `REVERSED_TRANSACTION_FEE`
	 * credit) is fee given back: on a loss it comes off what the dispute charged.
	 */
	it('reads a lost dispute’s fee net of the transaction fee PayPal reimbursed', async () => {
		recording([
			{
				status: 200,
				json: {
					...DISPUTE,
					status: 'RESOLVED',
					update_time: '2026-09-03T11:00:00.000Z',
					dispute_outcome: { outcome_code: 'RESOLVED_BUYER_FAVOUR' },
					fund_movements: [
						{
							party: 'SELLER',
							type: 'DEBIT',
							reason: 'DISPUTE_FEE',
							amount: { currency_code: 'USD', value: '15.00' }
						},
						{
							party: 'SELLER',
							type: 'CREDIT',
							reason: 'REVERSED_TRANSACTION_FEE',
							amount: { currency_code: 'USD', value: '3.11' }
						}
					]
				}
			},
			alone(),
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.RESOLVED', 'PP-D-27803')
		);

		expect(result.ok && result.value).toMatchObject({ kind: 'dispute_lost', feeMinor: 1189 });
	});

	/**
	 * a lost dispute carries no fee given back, so a reimbursement over what the dispute charged has
	 * nowhere to go: the fee reads as none, and what was left over is logged.
	 */
	it('logs a lost dispute’s reimbursed fee beyond what the dispute charged', async () => {
		const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
		recording([
			{
				status: 200,
				json: {
					...DISPUTE,
					status: 'RESOLVED',
					update_time: '2026-09-03T11:00:00.000Z',
					dispute_outcome: { outcome_code: 'RESOLVED_BUYER_FAVOUR' },
					fund_movements: [
						{
							party: 'SELLER',
							type: 'CREDIT',
							reason: 'REVERSED_TRANSACTION_FEE',
							amount: { currency_code: 'USD', value: '3.11' }
						}
					]
				}
			},
			alone(),
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.RESOLVED', 'PP-D-27803')
		);

		expect(result.ok && result.value).toMatchObject({ kind: 'dispute_lost', feeMinor: null });
		expect(warned).toHaveBeenCalledOnce();
		expect(JSON.stringify(warned.mock.calls[0])).toContain('PP-D-27803');
		expect(JSON.stringify(warned.mock.calls[0])).toContain('311');
	});

	/** a resolved dispute, its transaction back to completed, closed under `outcome_code`. */
	const resolved = (outcome_code: string, extra: Record<string, unknown> = {}) => ({
		...DISPUTE,
		status: 'RESOLVED',
		update_time: '2026-09-03T11:00:00.000Z',
		disputed_transactions: [
			{ ...DISPUTE.disputed_transactions[0], transaction_status: 'COMPLETED' }
		],
		dispute_outcome: { outcome_code },
		...extra
	});

	/**
	 * a dispute that leaves the merchant the money is won: decided for them, cancelled by the buyer,
	 * paid out by PayPal's own protection, or denied under the deprecated code. the fee PayPal gives
	 * back is the seller's `DISPUTE_FEE` credit.
	 */
	it.each(['RESOLVED_SELLER_FAVOUR', 'CANCELED_BY_BUYER', 'RESOLVED_WITH_PAYOUT', 'DENIED'])(
		'reads a dispute resolved %s as won, with the fee given back',
		async (outcome) => {
			recording([
				{
					status: 200,
					json: resolved(outcome, {
						fund_movements: [
							{
								party: 'SELLER',
								type: 'CREDIT',
								reason: 'DISPUTE_FEE',
								amount: { currency_code: 'USD', value: '15.00' }
							}
						]
					})
				},
				alone(),
				{ status: 200, json: CAPTURE }
			]);

			const result = await createPaypalProvider(CREDENTIALS).readReversal(
				reversal('CUSTOMER.DISPUTE.RESOLVED', 'PP-D-27803')
			);

			expect(result.ok && result.value).toEqual({
				kind: 'dispute_won',
				reversedTxnId: '5O190127TN364715T',
				providerReversalId: 'PP-D-27803',
				occurredAt: new Date('2026-09-03T11:00:00.000Z'),
				reversedMetadata: { donation_id: '019412e0-8a1f-7000-9000-a1b2c3d4e5f6' },
				feeReturnedMinor: 1500
			});
		}
	);

	/** a transaction fee PayPal reimburses at a win is fee given back beside the dispute fee. */
	it('reads a won dispute’s fee given back with the transaction fee PayPal reimbursed', async () => {
		recording([
			{
				status: 200,
				json: resolved('RESOLVED_SELLER_FAVOUR', {
					fund_movements: [
						{
							party: 'SELLER',
							type: 'CREDIT',
							reason: 'DISPUTE_FEE',
							amount: { currency_code: 'USD', value: '15.00' }
						},
						{
							party: 'SELLER',
							type: 'CREDIT',
							reason: 'REVERSED_TRANSACTION_FEE',
							amount: { currency_code: 'USD', value: '3.11' }
						}
					]
				})
			},
			alone(),
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.RESOLVED', 'PP-D-27803')
		);

		expect(result.ok && result.value).toMatchObject({
			kind: 'dispute_won',
			feeReturnedMinor: 1811
		});
	});

	/**
	 * a reimbursed transaction fee is capped at the fee PayPal charged on the transaction, which is
	 * all the books ever held of it, and the cap is logged.
	 */
	it('caps a reimbursed transaction fee at the fee the capture was charged, and logs the cap', async () => {
		const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
		recording([
			{
				status: 200,
				json: resolved('RESOLVED_SELLER_FAVOUR', {
					fund_movements: [
						{
							party: 'SELLER',
							type: 'CREDIT',
							reason: 'REVERSED_TRANSACTION_FEE',
							amount: { currency_code: 'USD', value: '5.00' }
						}
					]
				})
			},
			alone(),
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.RESOLVED', 'PP-D-27803')
		);

		expect(result.ok && result.value).toMatchObject({ kind: 'dispute_won', feeReturnedMinor: 311 });
		expect(warned).toHaveBeenCalledOnce();
		expect(JSON.stringify(warned.mock.calls[0])).toContain('PP-D-27803');
		warned.mockRestore();
	});

	/**
	 * an inquiry that never held the money moves nothing however it closes: no seller
	 * `DISPUTE_SETTLEMENT` debit and never past the inquiry stage. what moved, moved as the
	 * merchant's own refund, which its own event books.
	 */
	it.each(['RESOLVED_BUYER_FAVOUR', 'RESOLVED_SELLER_FAVOUR', 'CANCELED_BY_BUYER'])(
		'reads an inquiry that never held the money, resolved %s, as having moved nothing',
		async (outcome) => {
			const { calls } = recording([
				{ status: 200, json: resolved(outcome, { dispute_life_cycle_stage: 'INQUIRY' }) }
			]);

			const result = await createPaypalProvider(CREDENTIALS).readReversal(
				reversal('CUSTOMER.DISPUTE.RESOLVED', 'PP-D-27803')
			);

			expect(result.ok && result.value.kind).toBe('nothing_moved');
			expect(apiCall(calls, 1)).toBeUndefined();
		}
	);

	/** `ACCEPTED`, deprecated, is PayPal accepting the buyer's dispute: the money stays gone. */
	it('reads a dispute resolved under the deprecated ACCEPTED as lost', async () => {
		recording([
			{ status: 200, json: resolved('ACCEPTED') },
			alone(),
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.RESOLVED', 'PP-D-27803')
		);

		expect(result.ok && result.value).toMatchObject({ kind: 'dispute_lost', amountMinor: 9700 });
	});

	/** the seller's settlement debit is what says an inquiry held the money, whatever its stage. */
	it('reads an inquiry that held the money, resolved for the buyer, as lost', async () => {
		recording([
			{
				status: 200,
				json: resolved('RESOLVED_BUYER_FAVOUR', {
					dispute_life_cycle_stage: 'INQUIRY',
					fund_movements: [
						{
							party: 'SELLER',
							type: 'DEBIT',
							reason: 'DISPUTE_SETTLEMENT',
							amount: { currency_code: 'USD', value: '97.00' }
						}
					]
				})
			},
			disputesListed({ dispute_id: 'PP-D-27803', create_time: DISPUTE.create_time }),
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.RESOLVED', 'PP-D-27803')
		);

		expect(result.ok && result.value.kind).toBe('dispute_lost');
	});

	/**
	 * a dispute delivery on an app without PayPal's Disputes feature is refused terminally, so the
	 * writer tells staff on each one; held open it would be dropped after PayPal's window unheard.
	 */
	it('refuses a dispute PayPal will not show, naming the Disputes feature', async () => {
		recording([{ status: 403, json: { name: 'NOT_AUTHORIZED' } }]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.CREATED', 'PP-D-27803')
		);

		expect(result.ok === false && result.reason).toBe('unsupported');
		expect(result.ok === false && result.detail).toContain('enable Disputes on the PayPal app');
	});

	/**
	 * a chargeback that replaces a claim PayPal closed undecided (`NONE`) carries the claim's money:
	 * it is keyed on the earliest dispute on the transaction that took money and was not won, so the
	 * writer finds the withdrawal the claim recorded and the chargeback's close settles it.
	 */
	it('keys a dispute on the earlier one on its transaction that took the money and was not won', async () => {
		const { calls } = recording([
			{
				status: 200,
				json: {
					...DISPUTE,
					dispute_id: 'PP-D-30001',
					dispute_channel: 'EXTERNAL',
					create_time: '2026-08-29T10:00:00.000Z'
				}
			},
			disputesListed(
				{ dispute_id: 'PP-D-30001', create_time: '2026-08-29T10:00:00.000Z' },
				{ dispute_id: 'PP-D-27803', create_time: DISPUTE.create_time }
			),
			{ status: 200, json: resolved('NONE') },
			alone(),
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.CREATED', 'PP-D-30001')
		);

		expect(path(apiCall(calls, 2))).toBe('/v1/customer/disputes/PP-D-27803');
		expect(result.ok && result.value).toMatchObject({
			kind: 'dispute_opened',
			providerReversalId: 'PP-D-27803'
		});
	});

	/** an earlier dispute that was won gave its money back, so a later one is keyed on itself. */
	it('keys a dispute on itself where the earlier one on its transaction was won', async () => {
		recording([
			{
				status: 200,
				json: { ...DISPUTE, dispute_id: 'PP-D-30001', create_time: '2026-08-29T10:00:00.000Z' }
			},
			disputesListed(
				{ dispute_id: 'PP-D-27803', create_time: DISPUTE.create_time },
				{ dispute_id: 'PP-D-30001', create_time: '2026-08-29T10:00:00.000Z' }
			),
			{ status: 200, json: resolved('RESOLVED_SELLER_FAVOUR') },
			alone(),
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.CREATED', 'PP-D-30001')
		);

		expect(result.ok && result.value).toMatchObject({
			kind: 'dispute_opened',
			providerReversalId: 'PP-D-30001'
		});
	});

	/**
	 * a dispute fee PayPal states in another currency, or as no figure, is booked as none and said
	 * in the log, so an account whose fees land in its own currency is found rather than silent.
	 */
	it('logs a dispute fee it cannot book rather than dropping it unsaid', async () => {
		const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
		recording([
			{
				status: 200,
				json: {
					...DISPUTE,
					fund_movements: [
						{
							party: 'SELLER',
							type: 'DEBIT',
							reason: 'DISPUTE_FEE',
							amount: { currency_code: 'EUR', value: '14.00' }
						},
						{
							party: 'SELLER',
							type: 'DEBIT',
							reason: 'CHARGEBACK_FEE',
							amount: { currency_code: 'USD', value: 'twenty' }
						}
					]
				}
			},
			alone(),
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.CREATED', 'PP-D-27803')
		);

		expect(result.ok && result.value.kind === 'dispute_opened' && result.value.feeMinor).toBeNull();
		expect(warned).toHaveBeenCalledTimes(2);
		expect(JSON.stringify(warned.mock.calls[0])).toContain('PP-D-27803');
		warned.mockRestore();
	});

	/**
	 * a dispute over a transaction PayPal holds as neither a capture nor a sale this app can read —
	 * another integration's on the same account — reads with no metadata, so the writer answers it
	 * 200 as none of this deployment's rather than telling staff a gift is at stake.
	 */
	it('reads a dispute over a transaction that is neither capture nor sale with no metadata', async () => {
		recording([
			{ status: 200, json: DISPUTE },
			alone(),
			{ status: 404, json: { name: 'RESOURCE_NOT_FOUND' } },
			{ status: 404, json: { name: 'RESOURCE_NOT_FOUND' } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.CREATED', 'PP-D-27803')
		);

		expect(result.ok && result.value).toMatchObject({
			kind: 'dispute_opened',
			reversedTxnId: '3C679366HH908993F',
			reversedMetadata: {}
		});
	});

	/** a dispute closed undecided because another opened on the transaction moves nothing. */
	it('reads a dispute closed with no decision as having moved nothing', async () => {
		recording([{ status: 200, json: resolved('NONE') }]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.RESOLVED', 'PP-D-27803')
		);

		expect(result.ok && result.value.kind).toBe('nothing_moved');
	});

	/**
	 * an outcome this app has no reading for is refused terminally, so the writer tells staff,
	 * rather than guessed at.
	 */
	it('refuses a dispute resolved under an outcome it cannot read', async () => {
		recording([{ status: 200, json: resolved('UNPUBLISHED_OUTCOME') }]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.RESOLVED', 'PP-D-27803')
		);

		expect(result.ok === false && result.reason).toBe('unsupported');
	});

	/**
	 * a dispute over a collection names the sale, which the capture read answers 404 for; the sale
	 * is the collection's row and the commitment carries the gift's metadata.
	 */
	it('reads a dispute over a monthly charge against the sale, with the commitment’s metadata', async () => {
		const { calls } = recording([
			{
				status: 200,
				json: {
					...DISPUTE,
					disputed_transactions: [
						{ ...DISPUTE.disputed_transactions[0], seller_transaction_id: '1KE4800513426762K' }
					]
				}
			},
			alone(),
			{ status: 404, json: { name: 'RESOURCE_NOT_FOUND' } },
			{
				status: 200,
				json: {
					id: '1KE4800513426762K',
					state: 'completed',
					amount: { total: '97.00', currency: 'USD' },
					billing_agreement_id: 'I-BW452GLLEP1G'
				}
			},
			{
				status: 200,
				json: { id: 'I-BW452GLLEP1G', status: 'ACTIVE', custom_id: '{"donation_id":"d-1"}' }
			}
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.UPDATED', 'PP-D-27803')
		);

		expect(path(apiCall(calls, 3))).toBe('/v1/payments/sale/1KE4800513426762K');
		expect(result.ok && result.value).toMatchObject({
			kind: 'dispute_opened',
			reversedTxnId: '1KE4800513426762K',
			providerReversalId: 'PP-D-27803',
			reversedMetadata: { donation_id: 'd-1' }
		});
	});

	/** a monthly charge's reimbursed fee is capped at the sale's own `transaction_fee`. */
	it('reads a lost dispute over a monthly charge net of the fee reimbursed, up to the sale’s fee', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		recording([
			{
				status: 200,
				json: resolved('RESOLVED_BUYER_FAVOUR', {
					disputed_transactions: [
						{
							...DISPUTE.disputed_transactions[0],
							seller_transaction_id: '1KE4800513426762K',
							transaction_status: 'REVERSED'
						}
					],
					fund_movements: [
						{
							party: 'SELLER',
							type: 'DEBIT',
							reason: 'DISPUTE_FEE',
							amount: { currency_code: 'USD', value: '15.00' }
						},
						{
							party: 'SELLER',
							type: 'CREDIT',
							reason: 'REVERSED_TRANSACTION_FEE',
							amount: { currency_code: 'USD', value: '5.00' }
						}
					]
				})
			},
			alone(),
			{ status: 404, json: { name: 'RESOURCE_NOT_FOUND' } },
			{ status: 200, json: SALE },
			{ status: 200, json: commitment() }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('CUSTOMER.DISPUTE.RESOLVED', 'PP-D-27803')
		);

		expect(result.ok && result.value).toMatchObject({ kind: 'dispute_lost', feeMinor: 1189 });
	});
});

/** PayPal's answer to listing the disputes on a transaction: `dispute_search` in customer_disputes_v1.json. */
const disputesListed = (...items: { dispute_id: string; create_time: string }[]) => ({
	status: 200,
	json: { items, links: [] }
});

describe('readReversal on PayPal taking money back', () => {
	/**
	 * a reversal no dispute has stood behind for a day is lost: PayPal took the money and reports no
	 * case to answer, so the refund it carries is the whole of the record. its own id keys it and its
	 * figure is what was taken.
	 */
	it('reads a day-old capture reversal with no dispute on the capture as a dispute lost, keyed on itself', async () => {
		const { calls } = recording([
			{ status: 200, json: CAPTURE_REVERSAL },
			disputesListed(),
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.CAPTURE.REVERSED', CAPTURE_REVERSAL.id)
		);

		expect(path(apiCall(calls, 1))).toBe('/v1/customer/disputes');
		expect(query(apiCall(calls, 1)).get('disputed_transaction_id')).toBe('3C679366HH908993F');
		expect(result.ok && result.value).toEqual({
			kind: 'dispute_lost',
			reversedTxnId: '5O190127TN364715T',
			providerReversalId: '4VD21843TJ104552R',
			amountMinor: 9700,
			currency: 'USD',
			occurredAt: new Date('2026-08-20T09:12:40Z'),
			reversedMetadata: { donation_id: '019412e0-8a1f-7000-9000-a1b2c3d4e5f6' },
			feeMinor: null,
			reason: null,
			dashboardUrl: null
		});
	});

	/**
	 * a card chargeback is reported as a dispute and as the capture's reversal. the reversal reads
	 * as the dispute, fresh and under the dispute's id, so both deliveries resolve to one reversal.
	 */
	it('reads a capture reversal with a dispute on the capture as that dispute', async () => {
		const { calls } = recording([
			{ status: 200, json: CAPTURE_REVERSAL },
			disputesListed(
				{ dispute_id: 'PP-D-11111', create_time: '2026-03-01T00:00:00.000Z' },
				{ dispute_id: 'PP-D-27803', create_time: '2026-08-22T09:46:54.926Z' }
			),
			{
				status: 200,
				json: {
					...DISPUTE,
					dispute_channel: 'EXTERNAL',
					disputed_transactions: [
						{ ...DISPUTE.disputed_transactions[0], transaction_status: 'REVERSED' }
					]
				}
			},
			{
				status: 200,
				json: {
					...DISPUTE,
					dispute_id: 'PP-D-11111',
					status: 'RESOLVED',
					dispute_outcome: { outcome_code: 'RESOLVED_SELLER_FAVOUR' }
				}
			},
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.CAPTURE.REVERSED', CAPTURE_REVERSAL.id)
		);

		expect(path(apiCall(calls, 2))).toBe('/v1/customer/disputes/PP-D-27803');
		expect(result.ok && result.value).toMatchObject({
			kind: 'dispute_opened',
			providerReversalId: 'PP-D-27803',
			reversedTxnId: '5O190127TN364715T',
			amountMinor: 9700
		});
	});

	/**
	 * a reversal PayPal made within the day may be a chargeback whose dispute is not listed yet, so
	 * it is held open — retryable — rather than booked under an id its dispute would not share.
	 */
	it('holds a fresh capture reversal with no dispute listed open', async () => {
		recording([
			{ status: 200, json: { ...CAPTURE_REVERSAL, create_time: new Date().toISOString() } },
			disputesListed()
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.CAPTURE.REVERSED', CAPTURE_REVERSAL.id)
		);

		expect(result.ok === false && result.reason).toBe('provider_error');
	});

	/**
	 * a dispute that was won, or an inquiry that never held the money, is not what a new reversal
	 * took: the reversal is booked on its own rather than dropped under it.
	 */
	it.each([
		['won', { status: 'RESOLVED', dispute_outcome: { outcome_code: 'RESOLVED_SELLER_FAVOUR' } }],
		[
			'an inquiry that held nothing',
			{
				dispute_life_cycle_stage: 'INQUIRY',
				status: 'RESOLVED',
				dispute_outcome: { outcome_code: 'CANCELED_BY_BUYER' }
			}
		]
	])('books a day-old reversal on its own beside an older dispute %s', async (_case, over) => {
		recording([
			{ status: 200, json: CAPTURE_REVERSAL },
			disputesListed({ dispute_id: 'PP-D-27803', create_time: DISPUTE.create_time }),
			{ status: 200, json: { ...DISPUTE, ...over } },
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.CAPTURE.REVERSED', CAPTURE_REVERSAL.id)
		);

		expect(result.ok && result.value).toMatchObject({
			kind: 'dispute_lost',
			providerReversalId: '4VD21843TJ104552R'
		});
	});

	/** PayPal's answers for a refund of the capture, and its one dispute, as `dispute`. */
	const refundBeside = (dispute: Record<string, unknown>, refund: Record<string, unknown> = {}) => [
		{ status: 200, json: { ...CAPTURE_REFUND, ...refund } },
		disputesListed({ dispute_id: 'PP-D-27803', create_time: '2026-08-22T09:46:54.926Z' }),
		{ status: 200, json: dispute },
		{ status: 200, json: CAPTURE }
	];

	/**
	 * a claim the merchant accepts is settled by PayPal refunding the capture, and the dispute reads
	 * resolved for the buyer: the refund is the dispute's money, read as its close, so what the
	 * dispute already withdrew is not withdrawn again.
	 */
	it('reads a refund of a capture whose dispute was lost as that dispute’s close', async () => {
		recording(
			refundBeside({
				...DISPUTE,
				status: 'RESOLVED',
				dispute_outcome: {
					outcome_code: 'RESOLVED_BUYER_FAVOUR',
					amount_refunded: { currency_code: 'USD', value: '97.00' }
				}
			})
		);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.CAPTURE.REFUNDED', CAPTURE_REFUND.id)
		);

		expect(result.ok && result.value).toMatchObject({
			kind: 'dispute_lost',
			providerReversalId: 'PP-D-27803'
		});
	});

	/**
	 * a refund beside a dispute still holding the money is the dispute's or the merchant's by how
	 * the dispute closes, so it is held open — retryable — for a day after it was made.
	 */
	it('holds a refund of a capture whose dispute still holds the money open', async () => {
		recording(refundBeside(DISPUTE, { create_time: new Date().toISOString() }));

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.CAPTURE.REFUNDED', CAPTURE_REFUND.id)
		);

		expect(result.ok === false && result.reason).toBe('provider_error');
	});

	/**
	 * a day on, the dispute has not closed with the refund, so whether the refund is the dispute's or
	 * the merchant's is a person's call: refused terminally, naming both, so the writer tells staff
	 * rather than PayPal dropping it.
	 */
	it('refuses a day-old refund of a capture whose dispute still holds the money, naming both', async () => {
		recording(refundBeside(DISPUTE));

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.CAPTURE.REFUNDED', CAPTURE_REFUND.id)
		);

		expect(result.ok === false && result.reason).toBe('unsupported');
		expect(result.ok === false && result.detail).toContain('1JU08902781691411');
		expect(result.ok === false && result.detail).toContain('PP-D-27803');
	});

	/** beside a dispute the merchant won, a later refund is their own and reads as one. */
	it('reads a refund of a capture whose dispute was won as a refund', async () => {
		recording(
			refundBeside({
				...DISPUTE,
				status: 'RESOLVED',
				disputed_transactions: [
					{ ...DISPUTE.disputed_transactions[0], transaction_status: 'COMPLETED' }
				],
				dispute_outcome: { outcome_code: 'RESOLVED_SELLER_FAVOUR' }
			})
		);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.CAPTURE.REFUNDED', CAPTURE_REFUND.id)
		);

		expect(result.ok && result.value).toMatchObject({
			kind: 'refund',
			providerReversalId: '1JU08902781691411'
		});
	});

	/**
	 * an app without PayPal's Disputes feature is refused the list. a refund on it is read as the
	 * merchant's own — the writer caps it at what is left of the gift — and the missing feature is
	 * logged, naming the transaction, rather than the refund dropped.
	 */
	it('reads a refund as the merchant’s, and logs the missing Disputes feature, where PayPal refuses the disputes read', async () => {
		const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
		recording([
			{ status: 200, json: CAPTURE_REFUND },
			{ status: 403, json: { name: 'NOT_AUTHORIZED' } },
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.CAPTURE.REFUNDED', CAPTURE_REFUND.id)
		);

		expect(result.ok && result.value).toMatchObject({
			kind: 'refund',
			providerReversalId: '1JU08902781691411',
			reversedTxnId: '5O190127TN364715T',
			amountMinor: 9700
		});
		expect(warned).toHaveBeenCalledOnce();
		expect(JSON.stringify(warned.mock.calls[0])).toContain('3C679366HH908993F');
		expect(JSON.stringify(warned.mock.calls[0])).toContain('Disputes');
	});

	/**
	 * a reversal is a dispute's money or a dispute lost, and which cannot be read without the
	 * disputes list: refused terminally, so staff are told to switch the feature on.
	 */
	it('refuses a reversal, naming the Disputes feature, where PayPal refuses the disputes read', async () => {
		recording([
			{ status: 200, json: CAPTURE_REVERSAL },
			{ status: 403, json: { name: 'NOT_AUTHORIZED' } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.CAPTURE.REVERSED', CAPTURE_REVERSAL.id)
		);

		expect(result.ok === false && result.reason).toBe('unsupported');
		expect(result.ok === false && result.detail).toContain('enable Disputes on the PayPal app');
	});
});

describe('readSettlement', () => {
	/**
	 * an order the payer has approved is captured, and the capture is what the fee is read off.
	 *
	 * PayPal has no auto-capture: an order with `intent: CAPTURE` that a payer approved is money
	 * authorised and not yet moved, and the merchant has to ask for it. so the read that reconciles a
	 * delivery is also the call that takes the money, and the approval is never what the app acts on
	 * — CLAUDE.md's rule that settlement comes from the webhook rather than from the redirect is what
	 * puts the capture here rather than on a page the donor's browser returns to.
	 */
	it('captures an order the payer has approved', async () => {
		const { calls } = recording([
			{
				status: 200,
				json: {
					...captured(),
					status: 'APPROVED',
					purchase_units: [
						{ custom_id: CAPTURE.custom_id, amount: { currency_code: 'USD', value: '97.00' } }
					]
				}
			},
			{ status: 201, json: captured() },
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(path(apiCall(calls, 0))).toBe('/v2/checkout/orders/5O190127TN364715T');
		expect(apiCall(calls, 1)?.method).toBe('POST');
		expect(path(apiCall(calls, 1))).toBe('/v2/checkout/orders/5O190127TN364715T/capture');
		expect(result.ok).toBe(true);
	});

	/**
	 * the gross, the fee and the currency come off the capture, in this app's integer minor units.
	 *
	 * the fee is the figure the ledger's fee entry has to reconcile against a bank statement, so it is
	 * PayPal's own and never what this app quoted (`Settlement.feeMinor` in ./provider.ts). the units
	 * are the other half: PayPal states both as decimal strings and every figure in this app is an
	 * integer of minor units, so the conversion is asserted on the value rather than on its presence —
	 * `3.11` read as 3 is a fee understated by a hundred and nothing downstream disagrees.
	 */
	it('reads the gross, the fee and the currency PayPal reported', async () => {
		recording([
			{ status: 200, json: captured() },
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(result.ok && result.value).toMatchObject({
			providerTxnId: '5O190127TN364715T',
			status: 'succeeded',
			amountMinor: 9700,
			currency: 'USD',
			feeMinor: 311
		});
	});

	/**
	 * a fee stated in some other currency is no fee, never a converted one.
	 *
	 * `paypal_fee` is documented as being in the transaction's own currency, and the `exchange_rate`
	 * on the same breakdown describes crediting the merchant's account in another one — so a rate
	 * applied here would be a figure wrong by the rate, arithmetically sound and silently wrong. an
	 * entry group holds one currency (../ledger/posting.ts), so the honest answers are this figure or
	 * none.
	 */
	it('reports no fee where PayPal stated one in another currency', async () => {
		recording([
			{ status: 200, json: captured() },
			{
				status: 200,
				json: {
					...CAPTURE,
					seller_receivable_breakdown: {
						gross_amount: { currency_code: 'USD', value: '97.00' },
						paypal_fee: { currency_code: 'EUR', value: '2.85' },
						exchange_rate: { source_currency: 'USD', target_currency: 'EUR', value: '0.91' }
					}
				}
			}
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(result.ok && result.value.feeMinor).toBeNull();
		expect(result.ok && result.value.currency).toBe('USD');
	});

	/**
	 * the rail is read from what the payer used, never from what the donor picked beforehand.
	 *
	 * the fee was priced off the donor's choice and the money settled on whatever they actually used,
	 * and the two are allowed to differ — recording the second under the name of the first is what
	 * would make a divergence permanently invisible (`Settlement.method` in ./provider.ts).
	 */
	it('reads the rail off the payment source PayPal filled in', async () => {
		recording([
			{ status: 200, json: captured({ payment_source: { venmo: { user_name: 'payer' } } }) },
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(result.ok && result.value.method).toBe('venmo');
	});

	/**
	 * a funding source this app does not model is no rail rather than the nearest one.
	 *
	 * PayPal's window presents sources beyond the two a form here offers, and a row asserting a rail
	 * nobody used is worse than a row asserting none.
	 */
	it('reports no rail for a payment source it does not model', async () => {
		recording([
			{ status: 200, json: captured({ payment_source: { card: { last_digits: '7704' } } }) },
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(result.ok && result.value.method).toBeNull();
	});

	/**
	 * every key the order was minted with comes back off the settlement.
	 *
	 * this is the whole reason the encoding exists: the settlement path finds the gift by the
	 * donation id on the metadata (`settleDelivery` in ../donations/settle.ts), and a delivery can
	 * reach the webhook before the row that caused it is readable — so a settlement that could only
	 * find its gift by looking the order id up here would lose exactly the race the metadata was
	 * written for.
	 */
	it('reads every metadata key back off the capture', async () => {
		const metadata = {
			donation_id: '019412e0-8a1f-7000-9000-a1b2c3d4e5f6',
			gift_minor: '9700',
			fee_covered: 'true',
			fee_rail: 'paypal'
		};
		recording([
			{ status: 200, json: captured() },
			{ status: 200, json: { ...CAPTURE, custom_id: JSON.stringify(metadata) } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(result.ok && result.value.metadata).toEqual(metadata);
	});

	/**
	 * an order somebody else's `custom_id` is on carries no metadata rather than failing the read.
	 *
	 * an order made by hand in the dashboard, or before this encoding shipped, is the live case. a
	 * throw here would be a delivery redelivered for days over an object that will never parse; a
	 * settlement with no metadata is a state ../donations/settle.ts already answers by telling an
	 * operator.
	 */
	it('reads a custom_id that is not this app’s as no metadata', async () => {
		recording([
			{ status: 200, json: captured() },
			{ status: 200, json: { ...CAPTURE, custom_id: 'invoice 4471' } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(result.ok && result.value.metadata).toEqual({});
	});

	/**
	 * a redelivery about an order already captured reads it and takes no money again.
	 *
	 * PayPal redelivers for days and both of the subscribed capture events arrive about one gift, so
	 * this is the ordinary path rather than the exceptional one. what it holds is the absence of a
	 * second POST: a capture issued on every delivery would charge a donor once per redelivery, and
	 * the books would be right about the first one only.
	 */
	it('captures nothing again for an order already captured', async () => {
		const { calls } = recording([
			{ status: 200, json: captured() },
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(calls.filter((call) => call.method === 'POST' && call.url.includes('capture'))).toEqual(
			[]
		);
		expect(result.ok && result.value.status).toBe('succeeded');
	});

	/**
	 * two readings of one order agree, which is what makes a redelivery cost nothing to answer.
	 *
	 * the settlement is read fresh from the object rather than reconstructed from whichever delivery
	 * arrived, so `CHECKOUT.ORDER.APPROVED` and `PAYMENT.CAPTURE.COMPLETED` — which arrive in no
	 * guaranteed order — converge on the same state. the first reading here captures and the second
	 * does not, and they still have to be equal.
	 */
	it('converges on the same settlement whether it captured or found the capture', async () => {
		recording([
			{
				status: 200,
				json: {
					...captured(),
					status: 'APPROVED',
					purchase_units: [
						{ custom_id: CAPTURE.custom_id, amount: { currency_code: 'USD', value: '97.00' } }
					]
				}
			},
			{ status: 201, json: captured() },
			{ status: 200, json: CAPTURE },
			{ status: 200, json: captured() },
			{ status: 200, json: CAPTURE }
		]);
		const provider = createPaypalProvider(CREDENTIALS);

		const first = await provider.readSettlement('5O190127TN364715T');
		const again = await provider.readSettlement('5O190127TN364715T');

		expect(again).toEqual(first);
		expect(first.ok && first.value.feeMinor).toBe(311);
	});

	/**
	 * a capture PayPal refuses because the money already moved is a state, not a failure.
	 *
	 * the shape two deliveries racing each other leave: the order read as approved a moment ago and
	 * has been captured since, so the request id no longer covers it. reported as a failure this would
	 * be a 5xx and days of redelivery over money that is already in the account.
	 */
	it('re-reads an order PayPal says is already captured', async () => {
		recording([
			{
				status: 200,
				json: {
					...captured(),
					status: 'APPROVED',
					purchase_units: [{ amount: { currency_code: 'USD', value: '97.00' } }]
				}
			},
			{
				status: 422,
				json: {
					name: 'UNPROCESSABLE_ENTITY',
					details: [{ issue: 'ORDER_ALREADY_CAPTURED' }]
				}
			},
			{ status: 200, json: captured() },
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(result.ok && result.value.status).toBe('succeeded');
		expect(result.ok && result.value.feeMinor).toBe(311);
	});

	/**
	 * a capture PayPal refused is a failed settlement, never an unreadable payment.
	 *
	 * the donor approved and PayPal then said no to the instrument, which it answers as a 422
	 * rather than as a capture. read as a call this app built wrong it would be terminal, the
	 * gift's row would stand `pending` as if the money were still coming, and the donor
	 * would never be told. nothing was taken, and `failed` is the settlement that says so.
	 */
	it('reads a refused capture the order then carries as a failed settlement', async () => {
		recording([
			{
				status: 200,
				json: {
					...captured(),
					status: 'APPROVED',
					purchase_units: [{ amount: { currency_code: 'USD', value: '97.00' } }]
				}
			},
			{
				status: 422,
				json: { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'INSTRUMENT_DECLINED' }] }
			},
			{
				status: 200,
				json: {
					...captured(),
					status: 'APPROVED',
					purchase_units: [
						{
							custom_id: CAPTURE.custom_id,
							amount: { currency_code: 'USD', value: '97.00' },
							payments: { captures: [{ id: CAPTURE.id, status: 'DECLINED' }] }
						}
					]
				}
			},
			{ status: 200, json: { ...CAPTURE, status: 'DECLINED' } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(result.ok && result.value.status).toBe('failed');
		expect(result.ok && result.value.amountMinor).toBe(9700);
	});

	it('settles the capture that succeeded after a declined one on the same order', async () => {
		const { calls } = recording([
			{
				status: 200,
				json: {
					...captured(),
					status: 'COMPLETED',
					purchase_units: [
						{
							custom_id: CAPTURE.custom_id,
							amount: { currency_code: 'USD', value: '97.00' },
							payments: {
								captures: [
									{ id: 'DECLINED_CAPTURE', status: 'DECLINED' },
									{ id: CAPTURE.id, status: 'COMPLETED' }
								]
							}
						}
					]
				}
			},
			{ status: 200, json: CAPTURE }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(path(apiCall(calls, 1))).toBe(`/v2/payments/captures/${CAPTURE.id}`);
		expect(result.ok && result.value.status).toBe('succeeded');
		expect(result.ok && result.value.feeMinor).toBe(311);
	});

	// PayPal can also answer the capture itself, 2xx, with the capture it declined.
	it('reads a capture PayPal answered as declined as a failed settlement', async () => {
		recording([
			{
				status: 200,
				json: {
					...captured(),
					status: 'APPROVED',
					purchase_units: [{ amount: { currency_code: 'USD', value: '97.00' } }]
				}
			},
			{
				status: 201,
				json: {
					...captured(),
					purchase_units: [
						{
							custom_id: CAPTURE.custom_id,
							amount: { currency_code: 'USD', value: '97.00' },
							payments: { captures: [{ id: CAPTURE.id, status: 'DECLINED' }] }
						}
					]
				}
			},
			{ status: 200, json: { ...CAPTURE, status: 'DECLINED' } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(result.ok && result.value.status).toBe('failed');
	});

	// the same refusal where PayPal made no capture a reader can see: only the word it answered
	// the capture with separates this from an order still awaiting its money.
	it.each([
		'INSTRUMENT_DECLINED',
		'PAYER_ACTION_REQUIRED',
		'REDIRECT_PAYER_FOR_ALTERNATE_FUNDING',
		'TRANSACTION_REFUSED',
		'PAYMENT_DENIED',
		'PAYER_CANNOT_PAY',
		'PAYER_ACCOUNT_LOCKED_OR_CLOSED',
		'PAYER_ACCOUNT_RESTRICTED',
		'COMPLIANCE_VIOLATION',
		'TRANSACTION_LIMIT_EXCEEDED',
		'MAX_NUMBER_OF_PAYMENT_ATTEMPTS_EXCEEDED',
		'PAYEE_BLOCKED_TRANSACTION',
		'TRANSACTION_BLOCKED_BY_PAYEE'
	])(
		'reads a capture refused with %s, and none on the order, as a failed settlement',
		async (issue) => {
			recording([
				{
					status: 200,
					json: {
						...captured(),
						status: 'APPROVED',
						purchase_units: [{ amount: { currency_code: 'USD', value: '97.00' } }]
					}
				},
				{
					status: 422,
					json: { name: 'UNPROCESSABLE_ENTITY', details: [{ issue }] }
				},
				{
					status: 200,
					json: {
						...captured(),
						status: 'APPROVED',
						purchase_units: [{ amount: { currency_code: 'USD', value: '97.00' } }]
					}
				}
			]);

			const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

			expect(result.ok && result.value.status).toBe('failed');
			expect(result.ok && result.value.amountMinor).toBe(9700);
		}
	);

	// an issue about the call rather than the payment stays a refusal of the call: admitted by
	// mistake, it would end gifts this app built wrong as if donors had been refused.
	it('keeps a capture answered 422 with any other issue a refusal of the call', async () => {
		recording([
			{
				status: 200,
				json: {
					...captured(),
					status: 'APPROVED',
					purchase_units: [{ amount: { currency_code: 'USD', value: '97.00' } }]
				}
			},
			{
				status: 422,
				json: {
					name: 'UNPROCESSABLE_ENTITY',
					details: [{ issue: 'ACTION_DOES_NOT_MATCH_INTENT' }]
				}
			}
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(result.ok).toBe(false);
		expect(result.ok === false && result.reason).toBe('invalid_request');
	});

	// a delivery read again after the refusal landed reads the capture it carries instead of
	// presenting the declined instrument a second time.
	it('reads an order already carrying its declined capture without capturing again', async () => {
		const { calls } = recording([
			{
				status: 200,
				json: {
					...captured(),
					status: 'APPROVED',
					purchase_units: [
						{
							custom_id: CAPTURE.custom_id,
							amount: { currency_code: 'USD', value: '97.00' },
							payments: { captures: [{ id: CAPTURE.id, status: 'DECLINED' }] }
						}
					]
				}
			},
			{ status: 200, json: { ...CAPTURE, status: 'DECLINED' } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(result.ok && result.value.status).toBe('failed');
		expect(calls.some((call) => call.method === 'POST' && call.url.endsWith('/capture'))).toBe(
			false
		);
	});

	/**
	 * an order nobody has approved is money that has not moved, and that is a settlement.
	 *
	 * the payer who opened PayPal's window and closed it is the ordinary case rather than an edge, and
	 * the answer is a `pending` payment with no fee — never a failure, which would have the route ask
	 * for the delivery again forever.
	 */
	it('reports an order with no capture as pending and unpriced', async () => {
		recording([
			{
				status: 200,
				json: {
					id: '5O190127TN364715T',
					status: 'CREATED',
					create_time: '2026-08-16T22:20:08Z',
					purchase_units: [{ amount: { currency_code: 'USD', value: '97.00' } }]
				}
			}
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(result.ok && result.value).toMatchObject({
			status: 'pending',
			amountMinor: 9700,
			currency: 'USD',
			feeMinor: null,
			method: null
		});
	});

	/**
	 * a capture whose money later went back still settled, on the first read or any later one.
	 *
	 * PayPal reports the capture's state after the fact, so a read made after a refund — a late
	 * delivery about the order, or the first read of a gift refunded before its settlement was
	 * recorded — meets `REFUNDED`, `PARTIALLY_REFUNDED` or `REVERSED` where it would have met
	 * `COMPLETED`. the money that went back is a refund row of its own, posted from the refund's own
	 * delivery (../donations/reverse.ts); read here as `failed`, a gift whose first read met a
	 * refunded capture would never be counted, and its refund, finding no settled gift to reverse,
	 * would be retried and then dropped.
	 */
	it.each(['REFUNDED', 'PARTIALLY_REFUNDED', 'REVERSED'])(
		'reads a %s capture as the settlement it was',
		async (state) => {
			recording([
				{ status: 200, json: captured() },
				{ status: 200, json: { ...CAPTURE, status: state } }
			]);

			const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

			expect(result.ok && result.value).toMatchObject({
				providerTxnId: '5O190127TN364715T',
				status: 'succeeded',
				amountMinor: 9700,
				feeMinor: 311,
				reference: '3C679366HH908993F'
			});
		}
	);

	/**
	 * a capture PayPal is still holding — an eCheck clearing, a review — is money in flight, and the
	 * next read settles it. read as `failed` it would tell the donor nothing was collected while it
	 * still may be.
	 */
	it('reads a PENDING capture as pending', async () => {
		recording([
			{ status: 200, json: captured() },
			{ status: 200, json: { ...CAPTURE, status: 'PENDING' } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(result.ok && result.value.status).toBe('pending');
	});

	/**
	 * the capture carries the order's own id as its idempotency key, and no other.
	 *
	 * a key generated per attempt is new on every redelivery and would therefore guarantee the second
	 * capture it exists to prevent. this is invisible from the return value — a capture that sent no
	 * key produces a perfectly good settlement, and the duplicate appears only on the redelivery
	 * nobody tested — so it is asserted on the wire.
	 */
	it('derives the capture’s idempotency key from the order id', async () => {
		const { calls } = recording([
			{
				status: 200,
				json: {
					...captured(),
					status: 'APPROVED',
					purchase_units: [{ amount: { currency_code: 'USD', value: '97.00' } }]
				}
			},
			{ status: 201, json: captured() },
			{ status: 200, json: CAPTURE }
		]);

		await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(apiCall(calls, 1)?.headers['paypal-request-id']).toBe('capture-5O190127TN364715T');
	});
});

describe('what an order is minted with', () => {
	/**
	 * the caller's key reaches the header PayPal deduplicates on.
	 *
	 * this is the whole of what makes a lost answer safe, and it is invisible from the return value: a
	 * key that never left produces a perfectly good order, and the duplicate appears only on the
	 * retry nobody tested. so it is asserted on the wire.
	 */
	it('sends the caller’s idempotency key', async () => {
		const { calls } = recording([{ status: 201, json: ORDER }]);

		await createPaypalProvider(CREDENTIALS).createIntent({
			...REQUEST,
			idempotencyKey: 'donation-019412e0',
			deploymentOrigin: 'https://donate.example.org'
		});

		expect(apiCall(calls)?.headers['paypal-request-id']).toBe('donation-019412e0');
	});

	/**
	 * the order is minted to be captured rather than authorised.
	 *
	 * the two intents settle differently: an authorisation holds funds and has to be captured against
	 * a separate object with its own expiry, and nothing in this app reads one. an order minted the
	 * other way would be approved by a donor and never collected, with every screen reporting a gift.
	 */
	it('mints an order to be captured', async () => {
		const { calls } = recording([{ status: 201, json: ORDER }]);

		await createPaypalProvider(CREDENTIALS).createIntent(REQUEST);

		expect(sent(apiCall(calls))).toMatchObject({ intent: 'CAPTURE' });
	});

	/**
	 * a currency with no minor unit is written whole, not to two places.
	 *
	 * `100` sent as `100.00` for a currency PayPal defines as having no decimals is refused outright,
	 * and the shape that produces it is a hard-coded two. the scale is read from the currency itself
	 * (`minorUnitDigits` in ../../donations/money.ts), which is also what keeps a ¥2,500 gift from
	 * being sent as ¥25.
	 */
	it('writes a zero-decimal currency with no fractional part', async () => {
		const { calls } = recording([{ status: 201, json: ORDER }]);

		await createPaypalProvider(CREDENTIALS).createIntent({
			...REQUEST,
			amountMinor: 2500,
			currency: 'JPY'
		});

		expect(sent(apiCall(calls))).toMatchObject({
			purchase_units: [{ amount: { currency_code: 'JPY', value: '2500' } }]
		});
	});

	/**
	 * an amount that is not a positive integer of minor units is refused before anything is charged.
	 *
	 * a float here is money arithmetic done in dollars somewhere upstream, and rounding it would
	 * charge a number nobody computed. the key is not spent either, so the corrected attempt can
	 * still use it.
	 */
	it.each([0, -100, 12.5, Number.NaN])('refuses an amount of %s', async (amountMinor) => {
		const { calls } = recording([]);

		const result = await createPaypalProvider(CREDENTIALS).createIntent({
			...REQUEST,
			amountMinor
		});

		expect(result.ok === false && result.reason).toBe('invalid_request');
		expect(apiCall(calls)).toBeUndefined();
	});

	/** a currency the ledger would refuse is refused here, before the gift is taken. */
	it('refuses a currency that is not an uppercase ISO-4217 code', async () => {
		const { calls } = recording([]);

		const result = await createPaypalProvider(CREDENTIALS).createIntent({
			...REQUEST,
			currency: 'usd'
		});

		expect(result.ok === false && result.reason).toBe('invalid_request');
		expect(apiCall(calls)).toBeUndefined();
	});

	/**
	 * a rail this processor does not settle is refused rather than sent.
	 *
	 * not a donor's doing: `OFFERED_METHOD.safeParse` in ../donations/quote-input.ts has already
	 * narrowed what they picked to the offered set. what reaches here is this app's own routing —
	 * `IntentRequest.method` on ./provider.ts is the whole quoted-rail union, so a gift routed through
	 * `Processors.forRail` (../donations/quote.ts) to the wrong adapter arrives carrying a rail the
	 * other processor settles.
	 *
	 * the refusal is a 4xx naming the value rather than a `TypeError` out of the adapter on a public
	 * payment-initiating endpoint.
	 */
	it('refuses a rail another processor settles', async () => {
		const { calls } = recording([]);

		const result = await createPaypalProvider(CREDENTIALS).createIntent({
			...REQUEST,
			method: 'ach'
		});

		expect(result.ok === false && result.reason).toBe('invalid_request');
		expect(apiCall(calls)).toBeUndefined();
	});

	/** the order id is what the browser approves and what the settlement path reconciles against. */
	it('hands back the order id as both the transaction id and the token', async () => {
		recording([{ status: 201, json: ORDER }]);

		const result = await createPaypalProvider(CREDENTIALS).createIntent(REQUEST);

		expect(result.ok && result.value).toEqual({
			providerTxnId: '5O190127TN364715T',
			paymentToken: '5O190127TN364715T'
		});
	});
});

describe('how PayPal’s refusals are read', () => {
	/**
	 * a token PayPal issued and then refused is not a wrong pair, so the pair is not what is named.
	 *
	 * the token request in `recording` succeeds, so this 401 comes from the call after it — PayPal
	 * accepted the id and secret and refused what it minted from them.
	 *
	 * `not_configured` is also retryable (`RETRYABLE_FAILURE_REASONS` in ./provider.ts), which is what
	 * holds a delivery open across the minutes an operator spends correcting it.
	 */
	it('reads a 401 after a good token as a refused access token, not a wrong pair', async () => {
		recording([{ status: 401, json: { name: 'AUTHENTICATION_FAILURE' } }]);

		const result = await createPaypalProvider(CREDENTIALS).createIntent(REQUEST);

		expect(result.ok === false && result.reason).toBe('not_configured');
		expect(result.ok === false && result.detail).toContain('access token');
		expect(result.ok === false && result.detail).not.toContain('are not a pair');
	});

	/**
	 * a 403 is the pair accepted and the call refused, and PayPal's answer does not say which refusal.
	 *
	 * Orders and Payments answer every 403 as `NOT_AUTHORIZED` with no issue code, and the catalog's
	 * and subscriptions' `PERMISSION_DENIED` fits either cause (`classifyStatus` in ./paypal.ts), so
	 * the detail points to app permissions and credentials without blaming a mismatched pair.
	 */
	it('reads a 403 as not_configured without claiming a single cause', async () => {
		recording([{ status: 403, json: { name: 'NOT_AUTHORIZED' } }]);

		const result = await createPaypalProvider(CREDENTIALS).createIntent(REQUEST);

		expect(result.ok === false && result.reason).toBe('not_configured');
		expect(result.ok === false && result.detail).toContain(
			'PayPal app permissions and credentials'
		);
		expect(result.ok === false && result.detail).toContain('NOT_AUTHORIZED');
		expect(result.ok === false && result.detail).not.toContain('are not a pair');
		expect(result.ok === false && result.detail).not.toContain('PayPal refused the call');
	});

	/**
	 * a key from an app at another address is refused at the token, before any call it was for.
	 *
	 * the answer is PayPal's OAuth one rather than its REST one, and the sentence an operator reads
	 * has to name the address as well as the pair, because the pair is usually fine.
	 */
	it('reads a key refused at the token as not_configured, naming the address', async () => {
		vi.stubGlobal('fetch', async () =>
			Response.json(
				{ error: 'invalid_client', error_description: 'Client Authentication failed' },
				{ status: 401 }
			)
		);

		const result = await createPaypalProvider(CREDENTIALS).createIntent(REQUEST);

		expect(result.ok === false && result.reason).toBe('not_configured');
		expect(result.ok === false && result.detail).toContain('credentials');
		expect(result.ok === false && result.detail).toContain('API address');
		expect(result.ok === false && result.detail).not.toContain('PAYPAL_CLIENT_ID');
		expect(result.ok === false && result.detail).not.toContain('PAYPAL_API_URL');
		expect(result.ok === false && result.detail).toContain('invalid_client');
	});

	/** shedding load is the one 4xx worth making the same call again for. */
	it('reads a 429 as rate_limited', async () => {
		recording([{ status: 429, json: { name: 'RATE_LIMIT_REACHED' } }]);

		const result = await createPaypalProvider(CREDENTIALS).createIntent(REQUEST);

		expect(result.ok === false && result.reason).toBe('rate_limited');
	});

	/**
	 * an id on another account is a reading a caller already has an answer for.
	 *
	 * two refusals and not one: `readSettlement` takes an id that is an order on the single-gift path
	 * and a v1 sale on the repeating one, so an id PayPal holds as neither is the answer to both
	 * reads.
	 */
	it('reads a 404 as not_found', async () => {
		recording([
			{ status: 404, json: { name: 'RESOURCE_NOT_FOUND' } },
			{ status: 404, json: { name: 'RESOURCE_NOT_FOUND' } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(result.ok === false && result.reason).toBe('not_found');
	});

	/**
	 * the issue codes reach the message and PayPal's correlation handle does not.
	 *
	 * the issue is what distinguishes a payer's problem from ours and it is a closed vocabulary, so it
	 * is the part worth repeating. `debug_id` belongs in a support ticket rather than in a 4xx body an
	 * agent reads.
	 */
	it('names the issue codes and not the debug id', async () => {
		recording([
			{
				status: 422,
				json: {
					name: 'UNPROCESSABLE_ENTITY',
					debug_id: 'b8ff1d2a3c4d5',
					details: [{ issue: 'CURRENCY_NOT_SUPPORTED' }]
				}
			}
		]);

		const result = await createPaypalProvider(CREDENTIALS).createIntent(REQUEST);

		expect(result.ok === false && result.detail).toContain('CURRENCY_NOT_SUPPORTED');
		expect(result.ok === false && result.detail).not.toContain('b8ff1d2a3c4d5');
	});

	/** a call that never got an answer is retried under the same key rather than reported terminal. */
	it('reads a transport failure as unreachable', async () => {
		vi.stubGlobal('fetch', async () => {
			throw new TypeError('Network connection lost.');
		});

		const result = await createPaypalProvider(CREDENTIALS).createIntent(REQUEST);

		expect(result.ok === false && result.reason).toBe('unreachable');
	});
});

describe('what the account can be asked', () => {
	/**
	 * the chargeability read is the credentials being proved, which is as far as PayPal will answer.
	 *
	 * there is no capability read for a direct merchant — the merchant-integration read is the
	 * Partner Referrals API and takes a partner id nobody here has — so what this reports is that the
	 * credentials authenticate, and the rails are reported approved with the eligibility decision left
	 * where PayPal makes it: the payer's own browser. `readAccountChargeability` in ./paypal.ts argues
	 * it in full.
	 */
	it('reports both rails as approved once the credentials authenticate', async () => {
		recording([]);

		const result = await createPaypalProvider(CREDENTIALS).readAccountChargeability();

		expect(result.ok && result.value).toEqual({
			chargesEnabled: true,
			rails: { paypal: 'active', venmo: 'active' }
		});
	});

	/**
	 * credentials PayPal will not mint a token for report nothing rather than an approved account.
	 *
	 * this is the one fact the read actually establishes, so it is the one that has to be able to
	 * fail: reported as approved, a deployment with a mistyped secret would offer both rails on every
	 * form it serves and refuse every donor at the last step.
	 */
	it('refuses the read where the credentials are not accepted', async () => {
		vi.stubGlobal('fetch', async () => Response.json({ error: 'invalid_client' }, { status: 401 }));

		const result = await createPaypalProvider(CREDENTIALS).readAccountChargeability();

		expect(result.ok === false && result.reason).toBe('not_configured');
	});

	/** the switchboard answers for the same two rails, which is what the derivation is taken over. */
	it('reports both rails as switched on and offered', async () => {
		const result = await createPaypalProvider(CREDENTIALS).readRailSwitchboard();

		expect(result.ok && result.value).toEqual({
			paypal: { offered: true, switchedOn: true },
			venmo: { offered: true, switchedOn: true }
		});
	});
});

describe('what the account holds for repeating gifts', () => {
	/**
	 * the product is asked about by an id this app derives, rather than one it stored.
	 *
	 * the same rule the webhook endpoint is found under (./webhook-registration.ts): nothing about the
	 * object lives in a row, in an environment variable or in an operator’s clipboard, so there is one
	 * address to ask about and no page two to miss.
	 */
	it('reads the derived product and reports it ready', async () => {
		const { calls } = recording([{ status: 200, json: { id: 'BETTER-GIVING-RECURRING-GIFT' } }]);

		const result = await createPaypalProvider(CREDENTIALS).readRecurringGiftProvision();

		expect(result.ok && result.value).toBe('ready');
		expect(path(apiCall(calls))).toBe('/v1/catalogs/products/BETTER-GIVING-RECURRING-GIFT');
	});

	/**
	 * an account holding nothing is a standing rather than a failure.
	 *
	 * it is the fresh-fork state and the one the console's setup button belongs to, so reported as a
	 * failure it would draw an unreadable block over a deployment that is simply new
	 * (`RecurringProvision` in ./recurring-provision.ts).
	 */
	it('reports a product PayPal does not hold as absent', async () => {
		recording([{ status: 404, json: { name: 'RESOURCE_NOT_FOUND' } }]);

		const result = await createPaypalProvider(CREDENTIALS).readRecurringGiftProvision();

		expect(result.ok && result.value).toBe('absent');
	});

	/**
	 * a read that could not be made says nothing about what the account holds.
	 *
	 * read as `absent` it would draw a setup button over an account nobody can reach, and pressing it
	 * is how an account acquires a product per outage. a rejected credential is the operator's to fix
	 * and a 500 is PayPal's, so the two are different sentences and neither is a standing.
	 */
	it.each([
		[500, 'provider_error'],
		[401, 'not_configured']
	])('reports a read it could not make at %s as a failure', async (status, reason) => {
		recording([{ status, json: { name: 'INTERNAL_SERVER_ERROR' } }]);

		const result = await createPaypalProvider(CREDENTIALS).readRecurringGiftProvision();

		expect(result.ok === false && result.reason).toBe(reason);
	});
});

describe('putting what repeating gifts are charged against on the account', () => {
	/**
	 * the product is made where the account holds none, and the press says it was this call.
	 *
	 * the create carries a `PayPal-Request-Id` derived from the product id rather than a fresh value:
	 * the whole point of the header is that two requests arriving together resolve to one object, and a
	 * key that changes per attempt is not an idempotency key (PayPal stores one for 72 hours on this
	 * API).
	 */
	it('creates the derived product where the account holds none', async () => {
		const { calls } = recording([
			{ status: 404, json: { name: 'RESOURCE_NOT_FOUND' } },
			{ status: 201, json: { id: 'BETTER-GIVING-RECURRING-GIFT' } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).prepareRecurringGifts();

		expect(result.ok && result.value).toEqual({ created: true });
		expect(path(apiCall(calls, 1))).toBe('/v1/catalogs/products');
		expect(sent(apiCall(calls, 1))).toEqual({
			id: 'BETTER-GIVING-RECURRING-GIFT',
			name: 'Recurring gift',
			description: 'Repeating gifts made through this better-giving deployment.',
			type: 'SERVICE'
		});
		expect(apiCall(calls, 1)?.headers['paypal-request-id']).toBe(
			'better-giving:product:BETTER-GIVING-RECURRING-GIFT'
		);
	});

	/** a press on an account that already holds it writes nothing and says so. */
	it('creates nothing where the account already holds the product', async () => {
		const { calls } = recording([{ status: 200, json: { id: 'BETTER-GIVING-RECURRING-GIFT' } }]);

		const result = await createPaypalProvider(CREDENTIALS).prepareRecurringGifts();

		expect(result.ok && result.value).toEqual({ created: false });
		expect(apiCall(calls, 1)).toBeUndefined();
	});

	/**
	 * two requests that both found nothing leave one product, and the loser reports the truth.
	 *
	 * both carry the same derived `PayPal-Request-Id`, so PayPal ordinarily resolves them to one
	 * object — this is the case where it does not, because the window that key is stored for has
	 * passed or the two creates were not identical. the refusal is re-read rather than reported: what
	 * the loser asked for is on the account, and nothing is rolled back to make that true
	 * (CLAUDE.md).
	 */
	it('reconciles a create another request had already won', async () => {
		recording([
			{ status: 404, json: { name: 'RESOURCE_NOT_FOUND' } },
			{
				status: 400,
				json: { name: 'INVALID_REQUEST', details: [{ issue: 'DUPLICATE_RESOURCE' }] }
			},
			{ status: 200, json: { id: 'BETTER-GIVING-RECURRING-GIFT' } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).prepareRecurringGifts();

		expect(result.ok && result.value).toEqual({ created: false });
	});

	/** a create refused for any other reason is the refusal, not a provision nobody made. */
	it('reports a create the account still does not hold as the refusal it was', async () => {
		recording([
			{ status: 404, json: { name: 'RESOURCE_NOT_FOUND' } },
			{
				status: 422,
				json: { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'INVALID_PARAMETER_VALUE' }] }
			},
			{ status: 404, json: { name: 'RESOURCE_NOT_FOUND' } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).prepareRecurringGifts();

		expect(result.ok === false && result.reason).toBe('invalid_request');
		expect(result.ok === false && result.detail).toContain('INVALID_PARAMETER_VALUE');
	});
});

describe('the billing plan one amount and interval is charged on', () => {
	/**
	 * a plan the account does not hold is created once, against the product the arm above provisions.
	 *
	 * the wire body is what is asserted rather than the call, because every mistake worth catching here
	 * is a field: `total_cycles` defaulting to 1 is a gift that repeats once
	 * (https://github.com/paypal/paypal-rest-api-specifications/blob/main/openapi/billing_subscriptions_v1.json),
	 * a plan left `CREATED` is one no subscription can be made against, and an amount at the wrong
	 * scale is a charge nobody computed. all three type-check.
	 */
	it('creates the plan for a monthly gift and hands back its id', async () => {
		const { calls } = recording([
			{ status: 200, json: { plans: [] } },
			{ status: 201, json: { id: 'P-5ML4271244454362WXNWU5NQ', status: 'ACTIVE' } }
		]);

		const result = await findOrCreateBillingPlan(paypalSubscriptions(CREDENTIALS), {
			amountMinor: 2500,
			currency: 'USD',
			interval: 'monthly'
		});

		expect(result.ok && result.value).toBe('P-5ML4271244454362WXNWU5NQ');
		expect(path(apiCall(calls))).toBe('/v1/billing/plans');
		expect(query(apiCall(calls)).get('product_id')).toBe('BETTER-GIVING-RECURRING-GIFT');
		expect(sent(apiCall(calls, 1))).toEqual({
			product_id: 'BETTER-GIVING-RECURRING-GIFT',
			name: 'Recurring gift of 25.00 USD, monthly',
			status: 'ACTIVE',
			billing_cycles: [
				{
					tenure_type: 'REGULAR',
					sequence: 1,
					total_cycles: 0,
					frequency: { interval_unit: 'MONTH', interval_count: 1 },
					pricing_scheme: { fixed_price: { currency_code: 'USD', value: '25.00' } }
				}
			],
			payment_preferences: { auto_bill_outstanding: false, payment_failure_threshold: 1 }
		});
	});

	/** a plan the account already holds is used, and nothing is created beside it. */
	it('uses the plan the account already holds', async () => {
		const { calls } = recording([{ status: 200, json: { plans: [heldPlan()] } }]);

		const result = await findOrCreateBillingPlan(paypalSubscriptions(CREDENTIALS), MONTHLY);

		expect(result.ok && result.value).toBe('P-5ML4271244454362WXNWU5NQ');
		expect(apiCall(calls, 1)).toBeUndefined();
	});

	/** the cadence the donor picked is the cadence PayPal repeats on. */
	it('creates a yearly gift on a yearly interval', async () => {
		const { calls } = recording([
			{ status: 200, json: { plans: [heldPlan()] } },
			{ status: 201, json: { id: 'P-YEARLY', status: 'ACTIVE' } }
		]);

		await findOrCreateBillingPlan(paypalSubscriptions(CREDENTIALS), {
			...MONTHLY,
			interval: 'yearly'
		});

		expect(sent(apiCall(calls, 1)).billing_cycles).toMatchObject([
			{ frequency: { interval_unit: 'YEAR', interval_count: 1 } }
		]);
	});

	/**
	 * cents survive the units boundary in both directions.
	 *
	 * this repository holds integer minor units everywhere (CLAUDE.md) and PayPal takes a decimal
	 * string, so every repeating gift crosses that boundary twice — once into the plan it is created
	 * with, once back out of the plan it is matched against. the sibling product truncates the
	 * fraction on every repeating gift; a gift of $12.34 is $12.34 here.
	 */
	it('keeps an amount’s cents into the plan and back out of it', async () => {
		const { calls } = recording([
			{ status: 200, json: { plans: [] } },
			{ status: 201, json: { id: 'P-CENTS', status: 'ACTIVE' } },
			{
				status: 200,
				json: {
					plans: [heldPlan({ id: 'P-CENTS', value: '12.34' })]
				}
			}
		]);
		const plans = paypalSubscriptions(CREDENTIALS);
		const cents = { ...MONTHLY, amountMinor: 1234 };

		const created = await findOrCreateBillingPlan(plans, cents);
		const found = await findOrCreateBillingPlan(plans, cents);

		expect(sent(apiCall(calls, 1)).billing_cycles).toMatchObject([
			{ pricing_scheme: { fixed_price: { value: '12.34' } } }
		]);
		expect(created.ok && created.value).toBe('P-CENTS');
		expect(found.ok && found.value).toBe('P-CENTS');
	});

	/**
	 * a zero-decimal currency never gets a fractional part.
	 *
	 * the scale is the currency's own, and a plan created at the wrong one is every collection wrong
	 * rather than one — PayPal refuses `2500.00` for JPY outright, and a deployment would find that
	 * out at the first donor.
	 */
	it('writes a zero-decimal currency with no fractional part', async () => {
		const { calls } = recording([
			{ status: 200, json: { plans: [] } },
			{ status: 201, json: { id: 'P-JPY', status: 'ACTIVE' } }
		]);

		await findOrCreateBillingPlan(paypalSubscriptions(CREDENTIALS), {
			...MONTHLY,
			currency: 'JPY'
		});

		expect(sent(apiCall(calls, 1)).billing_cycles).toMatchObject([
			{ pricing_scheme: { fixed_price: { currency_code: 'JPY', value: '2500' } } }
		]);
	});

	/**
	 * the same derived key on every attempt, which is what makes two of them one plan.
	 *
	 * PayPal honours it for 72 hours on this API, so two donors giving the same amount at the same
	 * cadence at the same moment resolve to one plan rather than racing to make two. the key pins
	 * `failures-1` so a threshold change never replays a plan made on an earlier one inside that
	 * window; a key that changed per attempt would make each of them a first attempt, which is not
	 * an idempotency key.
	 */
	it('derives the create’s idempotency key from what the plan charges', async () => {
		const { calls } = recording([
			{ status: 200, json: { plans: [] } },
			{ status: 201, json: { id: 'P-1', status: 'ACTIVE' } }
		]);

		await findOrCreateBillingPlan(paypalSubscriptions(CREDENTIALS), MONTHLY);

		expect(apiCall(calls, 1)?.headers['paypal-request-id']).toBe(
			'better-giving:plan:monthly:USD:2500:failures-1'
		);
	});

	/**
	 * a plan charging this gift's amount on another failure threshold, or stating none, is brought
	 * to this one, never made again beside it: PayPal takes a `replace` of the threshold on an active
	 * plan
	 * (https://github.com/paypal/paypal-rest-api-specifications/blob/main/openapi/billing_subscriptions_v1.json).
	 */
	it.each([
		['holds PayPal’s default threshold of zero', heldPlan({ threshold: 0 })],
		['holds a higher failure threshold', heldPlan({ threshold: 3 })],
		['states no failure threshold', { ...heldPlan(), payment_preferences: undefined }]
	])('patches a held plan that %s rather than creating one', async (_why, held) => {
		const { calls } = recording([
			{ status: 200, json: { plans: [held] } },
			{ status: 204, json: null }
		]);

		const result = await findOrCreateBillingPlan(paypalSubscriptions(CREDENTIALS), MONTHLY);

		expect(result.ok && result.value).toBe('P-5ML4271244454362WXNWU5NQ');
		expect(apiCall(calls, 1)?.method).toBe('PATCH');
		expect(path(apiCall(calls, 1))).toBe('/v1/billing/plans/P-5ML4271244454362WXNWU5NQ');
		expect(JSON.parse(apiCall(calls, 1)?.body ?? '')).toEqual([
			{ op: 'replace', path: '/payment_preferences/payment_failure_threshold', value: 1 }
		]);
		expect(apiCall(calls, 2)).toBeUndefined();
	});

	/**
	 * the patch is upkeep on a plan that already charges the right figure, so a PayPal that will not
	 * take it leaves the donor's gift to go ahead on the plan found, and the refusal in the logs.
	 */
	it.each([
		['is rate-limited', { status: 429, json: { name: 'RATE_LIMIT_REACHED' } }],
		['fails', { status: 500, json: { name: 'INTERNAL_SERVER_ERROR' } }],
		[
			'refuses the change',
			{ status: 422, json: { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'INVALID_PATCH' }] } }
		]
	])('commits to the plan found when its patch %s', async (_why, answer) => {
		const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { calls } = recording([
			{ status: 200, json: { plans: [heldPlan({ threshold: 0 })] } },
			answer
		]);

		const result = await findOrCreateBillingPlan(paypalSubscriptions(CREDENTIALS), MONTHLY);

		expect(result.ok && result.value).toBe('P-5ML4271244454362WXNWU5NQ');
		expect(apiCall(calls, 1)?.method).toBe('PATCH');
		expect(apiCall(calls, 2)).toBeUndefined();
		expect(warned).toHaveBeenCalledOnce();
		expect(JSON.stringify(warned.mock.calls[0])).toContain('P-5ML4271244454362WXNWU5NQ');
		warned.mockRestore();
	});

	/**
	 * a duplicate that slipped through is reconciled rather than rolled back.
	 *
	 * two plans charging the same thing is the race PayPal's own key ordinarily prevents, and neither
	 * of them is deleted: a gift is already committed to whichever one won, so removing it is a
	 * commitment charged against nothing. what is fixed instead is the choice — every request picks
	 * the same one of the pair, whatever order PayPal lists them in (CLAUDE.md: a lost race is settled
	 * by a correcting entry).
	 */
	it('picks the same one of a duplicate pair whatever order they arrive in', async () => {
		recording([
			{ status: 200, json: { plans: [heldPlan({ id: 'P-SECOND' }), heldPlan({ id: 'P-FIRST' })] } },
			{ status: 200, json: { plans: [heldPlan({ id: 'P-FIRST' }), heldPlan({ id: 'P-SECOND' })] } }
		]);
		const plans = paypalSubscriptions(CREDENTIALS);

		const one = await findOrCreateBillingPlan(plans, MONTHLY);
		const other = await findOrCreateBillingPlan(plans, MONTHLY);

		expect(one.ok && one.value).toBe('P-FIRST');
		expect(other.ok && other.value).toBe('P-FIRST');
	});

	/**
	 * a plan that looks right and charges wrong is passed over.
	 *
	 * the account is an operator's own and a plan's price can be edited in PayPal's dashboard, so a
	 * match on anything but what is charged is a donor committed to a figure this app never computed.
	 * the right plan is made beside it rather than the wrong one repaired: every gift already
	 * repeating on the edited plan is charged against that one.
	 */
	it.each([
		['charges another amount', { value: '30.00' }],
		['charges another currency', { currency: 'EUR' }],
		['takes no new subscription', { status: 'INACTIVE' }]
	])('passes over a plan that %s', async (_why, over) => {
		const { calls } = recording([
			{ status: 200, json: { plans: [heldPlan(over)] } },
			{ status: 201, json: { id: 'P-NEW', status: 'ACTIVE' } }
		]);

		const result = await findOrCreateBillingPlan(paypalSubscriptions(CREDENTIALS), MONTHLY);

		expect(result.ok && result.value).toBe('P-NEW');
		expect(path(apiCall(calls, 1))).toBe('/v1/billing/plans');
	});

	/**
	 * a full page with no match is followed rather than treated as the whole catalogue.
	 *
	 * PayPal publishes no filter finer than the product and caps a page at 20, so a deployment
	 * offering more than twenty distinct amounts has its plans spread over pages — and a walk that
	 * stopped at the first would mint a second plan for an amount already on page two, every time.
	 */
	it('walks past a full page that holds no match', async () => {
		const { calls } = recording([
			{
				status: 200,
				json: {
					plans: Array.from({ length: 20 }, (_, index) =>
						heldPlan({ id: `P-OTHER-${index}`, value: `${index + 30}.00` })
					)
				}
			},
			{ status: 200, json: { plans: [heldPlan()] } }
		]);

		const result = await findOrCreateBillingPlan(paypalSubscriptions(CREDENTIALS), MONTHLY);

		expect(result.ok && result.value).toBe('P-5ML4271244454362WXNWU5NQ');
		expect(query(apiCall(calls, 1)).get('page')).toBe('2');
	});

	/**
	 * an amount that is not in minor units is refused before anything is created.
	 *
	 * the stake is higher here than on a one-off gift: a wrong amount on a plan is not one charge but
	 * every charge, for as long as nobody cancels it.
	 */
	it('refuses an amount that is not a positive safe integer', async () => {
		const { calls } = recording([]);

		const result = await findOrCreateBillingPlan(paypalSubscriptions(CREDENTIALS), {
			...MONTHLY,
			amountMinor: 25.5
		});

		expect(result.ok === false && result.reason).toBe('invalid_request');
		expect(calls).toEqual([]);
	});
});

/** the commitment metadata the port requires, exactly as ../donations/quote.ts assembles it. */
const GIFT_METADATA = commitmentMetadata({
	donationId: '019412e0-8a1f-7000-9000-a1b2c3d4e5f8',
	interval: 'monthly',
	giftMinor: 2500,
	coversFee: false
});

/** the smallest repeating gift that is valid, for cases asserting something other than validation. */
const GIFT = {
	amountMinor: 2500,
	currency: 'USD',
	interval: 'monthly',
	method: 'paypal',
	idempotencyKey: 'gift-1',
	metadata: GIFT_METADATA,
	donorPageUrl: 'https://give.example.org/019412e0-8a1f-7000-9000-a1b2c3d4e5f0'
} as const;

/** a subscription as PayPal answers a create it was asked to answer in full. */
const COMMITMENT = {
	id: 'I-BW452GLLEP1G',
	plan_id: 'P-5ML4271244454362WXNWU5NQ',
	status: 'APPROVAL_PENDING',
	start_time: '2026-08-16T22:20:08Z',
	create_time: '2026-08-16T22:20:08Z',
	custom_id: JSON.stringify(GIFT_METADATA)
};

describe('createRecurringGift', () => {
	/**
	 * a commitment is made against the plan its amount and cadence resolve to, and nothing else.
	 *
	 * the plan is the whole of what PayPal charges from — a subscription carries no figure of its own
	 * — so the one thing this call has to get right is which plan it names. the wire body is asserted
	 * rather than the call, because that is where every mistake worth catching lives.
	 */
	it('creates a subscription on the plan the amount and cadence resolve to', async () => {
		const { calls } = recording([
			{ status: 200, json: { plans: [heldPlan()] } },
			{ status: 201, json: COMMITMENT }
		]);

		const result = await createPaypalProvider(CREDENTIALS).createRecurringGift(GIFT);

		expect(path(apiCall(calls, 1))).toBe('/v1/billing/subscriptions');
		expect(sent(apiCall(calls, 1))).toEqual({
			plan_id: 'P-5ML4271244454362WXNWU5NQ',
			custom_id: JSON.stringify(GIFT_METADATA),
			application_context: {
				user_action: 'SUBSCRIBE_NOW',
				shipping_preference: 'NO_SHIPPING',
				return_url: 'https://give.example.org/019412e0-8a1f-7000-9000-a1b2c3d4e5f0',
				cancel_url: 'https://give.example.org/019412e0-8a1f-7000-9000-a1b2c3d4e5f0'
			}
		});
		expect(result.ok && result.value).toEqual({
			providerGiftId: 'I-BW452GLLEP1G',
			providerCustomerId: '',
			state: 'pending',
			paymentToken: 'I-BW452GLLEP1G',
			startedAt: new Date('2026-08-16T22:20:08Z')
		});
	});

	/** the cadence the donor picked is the cadence the plan repeats on. */
	it('commits a yearly gift against a yearly plan', async () => {
		const { calls } = recording([
			{ status: 200, json: { plans: [] } },
			{ status: 201, json: { id: 'P-YEARLY', status: 'ACTIVE' } },
			{ status: 201, json: { ...COMMITMENT, plan_id: 'P-YEARLY' } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).createRecurringGift({
			...GIFT,
			interval: 'yearly',
			metadata: { ...GIFT_METADATA, interval: 'yearly' }
		});

		expect(sent(apiCall(calls, 1)).billing_cycles).toMatchObject([
			{ frequency: { interval_unit: 'YEAR', interval_count: 1 } }
		]);
		expect(sent(apiCall(calls, 2))).toMatchObject({ plan_id: 'P-YEARLY' });
		expect(result.ok).toBe(true);
	});

	/**
	 * a commitment short of either key is refused, and nothing is created.
	 *
	 * every charge after the first arrives carrying none of its own metadata — PayPal mints the sale
	 * and copies nothing onto it — so what the commitment holds is the only path from money that
	 * moved to the gift it belongs to. created without the pointer, it collects money this deployment
	 * can record against nobody, every interval, until somebody notices and cancels it.
	 * {@link commitmentMetadata} in ./provider.ts argues both.
	 */
	it.each(['donation_id', 'interval'])(
		'refuses a commitment carrying no %s rather than making one',
		async (missing) => {
			const { calls } = recording([]);
			const { [missing]: _absent, ...rest } = GIFT_METADATA;

			const result = await createPaypalProvider(CREDENTIALS).createRecurringGift({
				...GIFT,
				metadata: rest
			});

			expect(result.ok === false && result.reason).toBe('invalid_request');
			expect(result.ok === false && result.detail).toContain(missing);
			expect(calls).toEqual([]);
		}
	);

	/**
	 * a commitment with no donor page is refused before anything is created.
	 *
	 * the approval context that makes PayPal collect on approval requires a return and a cancel
	 * address, and the donor page is both — created without one, the subscription is left to
	 * PayPal's own defaults for whether approval collects anything at all.
	 */
	it('refuses a commitment with no donor page rather than making one', async () => {
		const { calls } = recording([]);
		const { donorPageUrl: _absent, ...rest } = GIFT;

		// past the type, which requires the field: what is proved is the adapter's own refusal.
		const result = await createPaypalProvider(CREDENTIALS).createRecurringGift(
			rest as RecurringGiftRequest
		);

		expect(result.ok === false && result.reason).toBe('invalid_request');
		expect(result.ok === false && result.detail).toContain('donorPageUrl');
		expect(calls).toEqual([]);
	});

	/**
	 * the same attempt made twice resolves to one commitment, because the key does not move.
	 *
	 * this is the whole of what an idempotency key buys and it is lost by generating one: a value
	 * minted inside this call is new on every retry, so a lost answer becomes a donor committed
	 * twice — charged twice, every interval, until somebody notices. PayPal honours the header for
	 * 72 hours, which is the window a retry after a lost answer happens inside.
	 */
	it('sends one derived key for the same attempt made twice', async () => {
		const { calls } = recording([
			{ status: 200, json: { plans: [heldPlan()] } },
			{ status: 201, json: COMMITMENT },
			{ status: 200, json: { plans: [heldPlan()] } },
			{ status: 201, json: COMMITMENT }
		]);
		const provider = createPaypalProvider(CREDENTIALS);

		await provider.createRecurringGift(GIFT);
		await provider.createRecurringGift(GIFT);

		const first = apiCall(calls, 1)?.headers['paypal-request-id'];
		expect(first).toContain(GIFT.idempotencyKey);
		expect(apiCall(calls, 3)?.headers['paypal-request-id']).toBe(first);
	});

	/**
	 * the map a real repeating gift carries fits PayPal's field, which is what makes this rail usable
	 * at all.
	 *
	 * `custom_id` on a subscription holds 127 characters
	 * (https://github.com/paypal/paypal-rest-api-specifications/blob/main/openapi/billing_subscriptions_v1.json,
	 * `subscription_request_post`), against 255 on a purchase unit — and a map of six keys with two
	 * UUIDs among them encodes to 217, which is why the donor and the fund are read off the gift's
	 * own row rather than carried here.
	 *
	 * the fixture is `commitmentMetadata` itself rather than a map written out here: what has to fit is
	 * what ../donations/quote.ts actually sends, and a hand-written copy of it would go on fitting
	 * after the real one stopped. the amount is the largest a donor plausibly commits to, because the
	 * gift figure is the only value in the map whose length moves.
	 */
	it('creates a commitment carrying the map a repeating gift actually mints', async () => {
		const { calls } = recording([
			{ status: 200, json: { plans: [heldPlan()] } },
			{ status: 201, json: COMMITMENT }
		]);
		const metadata = commitmentMetadata({
			donationId: '019412e0-8a1f-7000-9000-a1b2c3d4e5f8',
			interval: 'monthly',
			giftMinor: 100_000_000,
			coversFee: true
		});

		const result = await createPaypalProvider(CREDENTIALS).createRecurringGift({
			...GIFT,
			metadata
		});

		expect(result.ok).toBe(true);
		expect(sent(apiCall(calls, 1)).custom_id).toBe(JSON.stringify(metadata));
	});

	/**
	 * a commitment whose metadata will not fit PayPal's field is refused rather than trimmed.
	 *
	 * a trimmed map is a collection with no gift attached to it, found when the books are read. what
	 * the refusal buys over PayPal's own 400 is a message naming the keys.
	 */
	it('refuses metadata that will not fit the subscription’s field', async () => {
		const { calls } = recording([]);

		const result = await createPaypalProvider(CREDENTIALS).createRecurringGift({
			...GIFT,
			metadata: { ...GIFT_METADATA, note: 'x'.repeat(128) }
		});

		expect(result.ok === false && result.reason).toBe('invalid_request');
		expect(result.ok === false && result.detail).toContain('note');
		expect(calls).toEqual([]);
	});
});

describe('cancelRecurringGift', () => {
	/**
	 * a stopped commitment is dated by this deployment's clock, because PayPal answers with nothing.
	 *
	 * the cancel is documented as `204 No Content`
	 * (https://github.com/paypal/paypal-rest-api-specifications/blob/main/openapi/billing_subscriptions_v1.json),
	 * so there is no `status_update_time` to take and the moment the call was made is the honest
	 * answer — which is what `RecurringGiftEnd.endedAt` in ./provider.ts already says it is.
	 */
	it('stops the commitment and dates it when the call was made', async () => {
		const { calls } = recording([{ status: 204, json: null }]);
		const before = Date.now();

		const result = await createPaypalProvider(CREDENTIALS).cancelRecurringGift('I-BW452GLLEP1G');

		expect(path(apiCall(calls))).toBe('/v1/billing/subscriptions/I-BW452GLLEP1G/cancel');
		expect(result.ok && result.value.providerGiftId).toBe('I-BW452GLLEP1G');
		const endedAt = result.ok ? result.value.endedAt.getTime() : 0;
		expect(endedAt).toBeGreaterThanOrEqual(before);
		expect(endedAt).toBeLessThanOrEqual(Date.now());
	});

	/**
	 * a cancel PayPal refused is a refusal, never a stop this app then records.
	 *
	 * ../recurring/stop.ts writes `ended_at` off this answer and writes nothing on a refusal, because
	 * a row marked stopped over a subscription still collecting is the dashboard saying a donor was
	 * let go while their card goes on being charged — the one disagreement no later read repairs.
	 */
	it('reports a cancel PayPal refused rather than a gift that stopped', async () => {
		recording([
			{
				status: 422,
				json: { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'SUBSCRIPTION_STATUS_INVALID' }] }
			},
			{ status: 200, json: { id: 'I-BW452GLLEP1G', status: 'APPROVAL_PENDING' } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).cancelRecurringGift('I-BW452GLLEP1G');

		expect(result.ok).toBe(false);
		expect(result.ok === false && result.detail).toContain('SUBSCRIPTION_STATUS_INVALID');
	});

	/** the first cancel landed and its answer was lost, or the donor cancelled at PayPal. */
	it('answers a second cancel as the end PayPal recorded for the first', async () => {
		recording([
			{
				status: 422,
				json: { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'SUBSCRIPTION_STATUS_INVALID' }] }
			},
			{
				status: 200,
				json: {
					id: 'I-BW452GLLEP1G',
					status: 'CANCELLED',
					status_update_time: '2026-08-04T09:30:00Z'
				}
			}
		]);

		expect(await createPaypalProvider(CREDENTIALS).cancelRecurringGift('I-BW452GLLEP1G')).toEqual({
			ok: true,
			value: { providerGiftId: 'I-BW452GLLEP1G', endedAt: new Date('2026-08-04T09:30:00Z') }
		});
	});

	/** the gift may have ended, so the press has to be worth making again. */
	it('reports a second cancel it could not settle as one to try again', async () => {
		recording([
			{
				status: 422,
				json: { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'SUBSCRIPTION_STATUS_INVALID' }] }
			},
			{ status: 503, json: { name: 'SERVICE_UNAVAILABLE' } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).cancelRecurringGift('I-BW452GLLEP1G');

		expect(result.ok === false && isRetryable(result.reason)).toBe(true);
	});

	/**
	 * a commitment PayPal does not hold is `not_found`, which is the one refusal the caller writes on:
	 * ../recurring/stop.ts reads it as "nothing is collecting under it" and stops the row all the
	 * same.
	 */
	it('reports a commitment PayPal does not hold as not_found', async () => {
		recording([{ status: 404, json: { name: 'RESOURCE_NOT_FOUND' } }]);

		const result = await createPaypalProvider(CREDENTIALS).cancelRecurringGift('I-GONE');

		expect(result.ok === false && result.reason).toBe('not_found');
	});
});

/**
 * a v1 sale, as one charge under a commitment is read back.
 *
 * the resource `PAYMENT.SALE.COMPLETED` carries, and the only shape that names both the money and
 * the subscription it was collected for. PayPal publishes no sample body for a subscription's sale;
 * the fields are the ones on its own schema.
 */
const SALE = {
	id: '1KE4800513426762K',
	state: 'completed',
	amount: { total: '97.13', currency: 'USD' },
	transaction_fee: { currency: 'USD', value: '3.11' },
	billing_agreement_id: 'I-BW452GLLEP1G',
	create_time: '2026-09-16T22:20:08Z'
};

/** a commitment as PayPal answers a read asked for its plan, until a case overrides a field. */
const commitment = (over: Record<string, unknown> = {}) => ({
	id: 'I-BW452GLLEP1G',
	plan_id: 'P-5ML4271244454362WXNWU5NQ',
	status: 'ACTIVE',
	start_time: '2026-08-16T22:20:08Z',
	custom_id: JSON.stringify(GIFT_METADATA),
	subscriber: { payer_id: 'QYR5Z8CTNNPXA' },
	// the two the SDK's schema requires beside the date this app reads, so the fixture is a body
	// PayPal's own decoder accepts.
	billing_info: {
		outstanding_balance: { currency_code: 'USD', value: '0.00' },
		failed_payments_count: 0,
		next_billing_time: '2026-10-16T22:20:08Z'
	},
	plan: {
		billing_cycles: [
			{
				tenure_type: 'REGULAR',
				sequence: 1,
				frequency: { interval_unit: 'MONTH', interval_count: 1 }
			}
		]
	},
	...over
});

/**
 * a commitment read back after one of its collections failed: the count of failures in a row, and
 * the last of them with its amount, its time and PayPal's next retry of it (`failed_payment_details`
 * in billing_subscriptions_v1.json in https://github.com/paypal/paypal-rest-api-specifications).
 */
const failedCommitment = (
	failure: {
		count?: number;
		time?: string;
		retry?: string | null;
		value?: string;
		paid?: string | undefined;
	} = {}
) =>
	commitment({
		billing_info: {
			outstanding_balance: { currency_code: 'USD', value: '0.00' },
			failed_payments_count: failure.count ?? 1,
			next_billing_time: '2026-10-16T22:20:08Z',
			...(failure.paid
				? { last_payment: { amount: { currency_code: 'USD', value: '25.00' }, time: failure.paid } }
				: {}),
			last_failed_payment: {
				amount: { currency_code: 'USD', value: failure.value ?? '25.00' },
				time: failure.time ?? '2026-09-16T22:20:08Z',
				reason_code: 'PAYMENT_DENIED',
				...(failure.retry === null
					? {}
					: { next_payment_retry_time: failure.retry ?? '2026-09-21T22:20:08Z' })
			}
		}
	});

/** one recurring delivery, as `verifyEvent` hands it to the read arm. */
const notice = (
	type: string,
	providerNoticeId: string,
	over: { id?: string; occurredAt?: Date; delivered?: DeliveredAttempt } = {}
) => ({
	id: over.id ?? 'WH-1AB23456CD789012E-3FG45678HI901234J',
	kind: 'recurring' as const,
	type,
	providerNoticeId,
	occurredAt: over.occurredAt ?? new Date('2026-09-16T22:20:08Z'),
	...(over.delivered ? { delivered: over.delivered } : {})
});

/** the first failed attempt at the september collection, as its own delivery states it. */
const FIRST_ATTEMPT: DeliveredAttempt = {
	attemptCount: 1,
	nextRetryAt: new Date('2026-09-21T22:20:08Z'),
	failedAt: new Date('2026-09-16T22:20:08Z'),
	amountMinor: 2500,
	currency: 'USD'
};

/**
 * a failed payment's delivery, carrying the attempt it reports. PayPal stamps the delivery a
 * moment after the failure it reports, and the two times differ here so a figure taken from the
 * wrong one shows.
 */
const failure = (over: { id?: string; occurredAt?: Date; delivered?: DeliveredAttempt } = {}) =>
	notice('BILLING.SUBSCRIPTION.PAYMENT.FAILED', 'I-BW452GLLEP1G', {
		occurredAt: new Date('2026-09-16T22:20:10Z'),
		delivered: FIRST_ATTEMPT,
		...over
	});

/** a failed payment's delivery whose body did not state the attempt it reports. */
const unstated = () =>
	notice('BILLING.SUBSCRIPTION.PAYMENT.FAILED', 'I-BW452GLLEP1G', {
		occurredAt: new Date('2026-09-16T22:20:10Z')
	});

describe('readApproval', () => {
	const approvalOf = (...answers: Parameters<typeof recording>[0]) => {
		const { calls } = recording(answers);
		return { calls, read: createPaypalProvider(CREDENTIALS).readApproval('5O190127TN364715T') };
	};

	/** the order, holding these captures. */
	const orderWith = (captures: { id: string; status: string }[], status = 'COMPLETED') =>
		captured({
			status,
			purchase_units: [
				{
					custom_id: CAPTURE.custom_id,
					amount: { currency_code: 'USD', value: '97.00' },
					...(captures.length > 0 && { payments: { captures } })
				}
			]
		});

	it.each([
		['CREATED', 'unapproved'],
		['PAYER_ACTION_REQUIRED', 'unapproved'],
		['VOIDED', 'unapproved'],
		['APPROVED', 'approved'],
		['COMPLETED', 'approved'],
		['A_STATE_PAYPAL_ADDED', 'approved']
	])('reads an order that is %s as %s, and captures nothing', async (status, state) => {
		const { calls, read } = approvalOf({ status: 200, json: orderWith([], status) });

		expect(await read).toEqual({ ok: true, value: state });
		expect(path(apiCall(calls))).toBe('/v2/checkout/orders/5O190127TN364715T');
		expect(apiCall(calls, 1)).toBeUndefined();
	});

	it.each([
		['COMPLETED', 'collected'],
		// an eCheck clears days later, and can still be refused.
		['PENDING', 'approved']
	])('reads an order whose capture is %s as %s', async (captureStatus, state) => {
		const { read } = approvalOf({
			status: 200,
			json: orderWith([{ id: CAPTURE.id, status: captureStatus }])
		});

		expect(await read).toEqual({ ok: true, value: state });
	});

	it.each([
		['APPROVAL_PENDING', 'unapproved', {}],
		['APPROVED', 'unapproved', { billing_info: null }],
		['ACTIVE', 'approved', {}]
	])('reads a subscription that is %s as %s', async (status, state, extra) => {
		const { calls, read } = approvalOf(
			{ status: 404, json: { name: 'RESOURCE_NOT_FOUND' } },
			{ status: 200, json: { ...commitment(), status, ...extra } }
		);

		expect(await read).toEqual({ ok: true, value: state });
		expect(path(apiCall(calls, 1))).toBe('/v1/billing/subscriptions/5O190127TN364715T');
	});

	// money taken on the same order outranks a refusal beside it: `declined` is the word a
	// second payment is offered on, so it may never answer for an order that collected.
	it('reads an order that collected after a refused capture as collected, not declined', async () => {
		const { read } = approvalOf({
			status: 200,
			json: orderWith([
				{ id: '3C679366HH908993F', status: 'DECLINED' },
				{ id: CAPTURE.id, status: 'COMPLETED' }
			])
		});

		expect(await read).toEqual({ ok: true, value: 'collected' });
	});

	it.each(['DECLINED', 'FAILED'])(
		'reads an order whose capture is %s as declined, and captures nothing',
		async (captureStatus) => {
			const { calls, read } = approvalOf({
				status: 200,
				json: orderWith([{ id: CAPTURE.id, status: captureStatus }])
			});

			expect(await read).toEqual({ ok: true, value: 'declined' });
			expect(apiCall(calls, 1)).toBeUndefined();
		}
	);

	// the form offers a second payment on `unapproved`, so a read PayPal refused must not answer it.
	it('answers a failure, and no state, where PayPal refuses the read', async () => {
		const { read } = approvalOf({ status: 422, json: { name: 'UNPROCESSABLE_ENTITY' } });

		expect((await read).ok).toBe(false);
	});
});

describe('readRecurringGift', () => {
	/**
	 * a charge is read back to the commitment it belongs to, through the sale and then the
	 * subscription.
	 *
	 * two reads and not one, because the sale is the only object that names both: there is no
	 * `custom_id` on a v1 sale, so the metadata that says whose gift this is lives on the commitment
	 * and `billing_agreement_id` is the whole path to it. everything on the notice comes from those
	 * reads rather than from the delivery — a delivery is serialised in whatever API version the
	 * account held when it happened (`RecurringGiftNotice` in ./provider.ts).
	 */
	it('reads a charge back to the commitment it belongs to', async () => {
		const { calls } = recording([
			{ status: 200, json: SALE },
			{ status: 200, json: commitment() }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readRecurringGift(
			notice('PAYMENT.SALE.COMPLETED', SALE.id)
		);

		expect(path(apiCall(calls))).toBe('/v1/payments/sale/1KE4800513426762K');
		expect(path(apiCall(calls, 1))).toBe('/v1/billing/subscriptions/I-BW452GLLEP1G');
		expect(query(apiCall(calls, 1)).get('fields')).toBe('plan');
		expect(result.ok && result.value).toEqual({
			about: 'collection',
			providerGiftId: 'I-BW452GLLEP1G',
			providerCustomerId: 'QYR5Z8CTNNPXA',
			state: 'active',
			interval: 'monthly',
			metadata: GIFT_METADATA,
			nextChargeAt: new Date('2026-10-16T22:20:08Z'),
			providerTxnId: '1KE4800513426762K',
			endedAt: null
		});
	});

	/**
	 * a sale naming no billing agreement is refused, never reconciled against whatever was readable.
	 *
	 * `billing_agreement_id` is documented only as the billing agreement's id and PayPal publishes no
	 * sample body for a subscription's sale, so nothing in its documentation establishes that a
	 * subscription id lands there. guessing the other way — taking the sale's own id, or the payer's
	 * — is a collection posted against the wrong donor's gift, which nothing downstream could see.
	 */
	it('refuses a sale that names no billing agreement', async () => {
		const { billing_agreement_id: _absent, ...orphan } = SALE;
		recording([{ status: 200, json: orphan }]);

		const result = await createPaypalProvider(CREDENTIALS).readRecurringGift(
			notice('PAYMENT.SALE.COMPLETED', SALE.id)
		);

		expect(result.ok === false && result.reason).toBe('provider_error');
		expect(result.ok === false && result.detail).toContain('billing_agreement_id');
	});

	/**
	 * a failed collection is a collection carrying the attempt, never the commitment's standing.
	 *
	 * money was meant to move and did not, and the resource PayPal sends is the subscription rather
	 * than a charge — so there is nothing for `readSettlement` to reconcile and `providerTxnId` is
	 * null. read as `commitment`, a gift whose card failed once would be recorded as having stopped;
	 * PayPal's own retries are still running against it and the state says `active`.
	 */
	it('reads a failed collection as a collection with no transaction', async () => {
		const { calls } = recording([{ status: 200, json: failedCommitment() }]);

		const result = await createPaypalProvider(CREDENTIALS).readRecurringGift(failure());

		expect(path(apiCall(calls))).toBe('/v1/billing/subscriptions/I-BW452GLLEP1G');
		expect(result.ok && result.value).toMatchObject({
			about: 'collection',
			providerTxnId: null,
			state: 'active'
		});
	});

	/**
	 * a failure a payment has since cured reports nothing but the commitment's standing.
	 *
	 * the count resets to 0 once a payment settles, so a fresh read counting none with a payment
	 * after the delivery is a delivery the paying retry overtook. told of it now, a destination hears
	 * the donor's card is failing after the charge that cured it.
	 */
	it('reads a failure a payment has since cured as the commitment’s standing', async () => {
		recording([
			{ status: 200, json: failedCommitment({ count: 0, paid: '2026-09-21T22:20:09Z' }) }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readRecurringGift(failure());

		expect(result.ok && result.value).toMatchObject({ about: 'commitment', state: 'active' });
		expect(result.ok && result.value.failedAttempt).toBeUndefined();
	});

	/**
	 * a read that does not count the failure yet still reports it, off the delivery.
	 *
	 * the subscription can be read before it records the failure the delivery reports, and after an
	 * operator reactivates a suspended one its count is 0 with no payment behind it. neither changes
	 * which attempt failed, and a delivery asked for again reads the same body.
	 */
	it.each([
		['no payment at all', undefined],
		['a payment from before the delivery', '2026-08-16T22:20:08Z']
	])('reports a failure the read does not count yet, with %s', async (_why, paid) => {
		recording([{ status: 200, json: failedCommitment({ count: 0, paid }) }]);

		const result = await createPaypalProvider(CREDENTIALS).readRecurringGift(failure());

		expect(result.ok && result.value.failedAttempt?.attemptCount).toBe(1);
	});

	it('reads a failed collection as the attempt that failed', async () => {
		recording([{ status: 200, json: failedCommitment() }]);

		const result = await createPaypalProvider(CREDENTIALS).readRecurringGift(failure());

		expect(result.ok && result.value.failedAttempt).toEqual({
			attemptKey: 'WH-1AB23456CD789012E-3FG45678HI901234J',
			attemptCount: 1,
			nextRetryAt: new Date('2026-09-21T22:20:08Z'),
			failedAt: new Date('2026-09-16T22:20:08Z'),
			amountMinor: 2500,
			currency: 'USD'
		});
	});

	/**
	 * a delivery reports the attempt it was sent for, however late it arrives.
	 *
	 * the first failure's delivery, refused once and redelivered after PayPal's retry of it failed
	 * too, reads a subscription already counting the second failure. reported off that read, the
	 * first delivery would carry the second attempt's figures under its own key and the second's own
	 * delivery would repeat them — a destination told of attempt 2 twice and of attempt 1 never.
	 */
	it('reports the attempt its delivery states, not the one read after it', async () => {
		const secondFailed = failedCommitment({
			count: 2,
			time: '2026-09-21T22:20:08Z',
			retry: '2026-09-26T22:20:08Z'
		});
		const reportOf = async (delivered: ReturnType<typeof failure>) => {
			recording([{ status: 200, json: secondFailed }]);
			const result = await createPaypalProvider(CREDENTIALS).readRecurringGift(delivered);
			return result.ok ? result.value.failedAttempt : undefined;
		};

		const redeliveredLate = await reportOf(failure({ id: 'WH-FIRST' }));
		const second = await reportOf(
			failure({
				id: 'WH-SECOND',
				occurredAt: new Date('2026-09-21T22:20:10Z'),
				delivered: {
					attemptCount: 2,
					nextRetryAt: new Date('2026-09-26T22:20:08Z'),
					failedAt: new Date('2026-09-21T22:20:08Z'),
					amountMinor: 2500,
					currency: 'USD'
				}
			})
		);

		expect(redeliveredLate).toEqual({
			attemptKey: 'WH-FIRST',
			attemptCount: 1,
			nextRetryAt: new Date('2026-09-21T22:20:08Z'),
			failedAt: new Date('2026-09-16T22:20:08Z'),
			amountMinor: 2500,
			currency: 'USD'
		});
		expect(second).toMatchObject({
			attemptKey: 'WH-SECOND',
			attemptCount: 2,
			failedAt: new Date('2026-09-21T22:20:08Z')
		});
	});

	/**
	 * a delivery whose body did not state the attempt takes it off the fresh read, where the read's
	 * last failed payment is no later than the delivery — the failure this delivery was sent for, or
	 * one before it that PayPal has not moved past.
	 */
	it('reads the attempt a delivery did not state off the subscription', async () => {
		recording([{ status: 200, json: failedCommitment() }]);

		const result = await createPaypalProvider(CREDENTIALS).readRecurringGift(unstated());

		expect(result.ok && result.value).toMatchObject({ about: 'collection', providerTxnId: null });
		expect(result.ok && result.value.failedAttempt).toEqual({
			attemptKey: 'WH-1AB23456CD789012E-3FG45678HI901234J',
			attemptCount: 1,
			nextRetryAt: new Date('2026-09-21T22:20:08Z'),
			failedAt: new Date('2026-09-16T22:20:08Z'),
			amountMinor: 2500,
			currency: 'USD'
		});
	});

	/**
	 * a read whose last failed payment is later than the delivery is the next attempt's, and its
	 * figures are not this delivery's to report: the commitment's standing alone is, and that later
	 * attempt is reported by its own delivery.
	 */
	it('reports only the standing where the read has moved past the delivery', async () => {
		recording([
			{
				status: 200,
				json: failedCommitment({
					count: 2,
					time: '2026-09-21T22:20:08Z',
					retry: '2026-09-26T22:20:08Z'
				})
			}
		]);

		const result = await createPaypalProvider(CREDENTIALS).readRecurringGift(unstated());

		expect(result.ok && result.value).toMatchObject({ about: 'commitment', state: 'active' });
		expect(result.ok && result.value.failedAttempt).toBeUndefined();
	});

	/**
	 * neither the delivery nor the read states the attempt, so it is refused terminally and an
	 * operator told (../donations/collect.ts). the refusal says what is lost: a failed payment moved
	 * no money, so the books are whole and only the charge failed notice is missing.
	 */
	it.each([
		['counts no failure', failedCommitment({ count: 0 })],
		['holds a failed payment it cannot read', failedCommitment({ value: 'twenty-five' })]
	])('refuses a failure no read states where the subscription %s', async (_why, read) => {
		recording([{ status: 200, json: read }]);

		const result = await createPaypalProvider(CREDENTIALS).readRecurringGift(unstated());

		expect(result.ok === false && result.reason).toBe('unsupported');
		expect(result.ok === false && result.detail).toContain('No money moved');
		expect(result.ok === false && result.detail).toContain('recurring_gift.charge_failed');
	});

	/** a lifecycle delivery is about the commitment itself and names no charge at all. */
	it('reads a lifecycle delivery as the commitment’s own standing', async () => {
		recording([
			{
				status: 200,
				json: commitment({ status: 'CANCELLED', status_update_time: '2026-09-16T22:20:08Z' })
			}
		]);

		const result = await createPaypalProvider(CREDENTIALS).readRecurringGift(
			notice('BILLING.SUBSCRIPTION.CANCELLED', 'I-BW452GLLEP1G')
		);

		expect(result.ok && result.value).toMatchObject({
			about: 'commitment',
			providerTxnId: null,
			state: 'ended',
			endedAt: new Date('2026-09-16T22:20:08Z')
		});
	});

	/**
	 * every status PayPal can report reads back as one of the port's four.
	 *
	 * the closed set is the six on `subscription_status` in the shipped spec, and the two readings
	 * worth pinning are `APPROVED` and `SUSPENDED`: approval is not collection, so a gift nobody has
	 * paid for yet must not read as collecting; and PayPal's suspension is reversible, so `ended`
	 * would be a commitment this deployment could never see come back — `revives` in
	 * ../donations/collect.ts is written for exactly that return.
	 */
	it.each([
		['APPROVAL_PENDING', 'pending'],
		['APPROVED', 'pending'],
		['ACTIVE', 'active'],
		['SUSPENDED', 'lapsed'],
		['CANCELLED', 'ended'],
		['EXPIRED', 'ended']
	])('reads %s back as %s', async (status, state) => {
		recording([{ status: 200, json: commitment({ status }) }]);

		const result = await createPaypalProvider(CREDENTIALS).readRecurringGift(
			notice('BILLING.SUBSCRIPTION.ACTIVATED', 'I-BW452GLLEP1G')
		);

		expect(result.ok && result.value.state).toBe(state);
	});

	/**
	 * a cadence outside the two this app models is no cadence rather than the nearest one.
	 *
	 * PayPal's plans can repeat daily, weekly and every third month, and a commitment on one of those
	 * was not made by this app. `RecurringGiftNotice.interval` in ./provider.ts is null for it so the
	 * collection is still recorded — a cadence is a label on money that has already moved.
	 */
	it('reports a cadence it does not model as none', async () => {
		recording([
			{
				status: 200,
				json: commitment({
					plan: {
						billing_cycles: [
							{
								tenure_type: 'REGULAR',
								sequence: 1,
								frequency: { interval_unit: 'WEEK', interval_count: 1 }
							}
						]
					}
				})
			}
		]);

		const result = await createPaypalProvider(CREDENTIALS).readRecurringGift(
			notice('BILLING.SUBSCRIPTION.ACTIVATED', 'I-BW452GLLEP1G')
		);

		expect(result.ok && result.value.interval).toBe(null);
	});
});

describe('readSettlement on a repeating gift’s charge', () => {
	/** an order read that answers with nothing, which is how a sale id reaches the sale read. */
	const NO_ORDER = { status: 404, json: { name: 'RESOURCE_NOT_FOUND' } };

	/**
	 * a collection reconciles through the same arm a single gift does, and keeps its cents.
	 *
	 * the port hands `readSettlement` one id and a repeating gift's charge is a v1 sale rather than
	 * an order, so this arm reads both — the order first, because that is the majority of what the
	 * column holds and a one-off gift must not pay for a second call. the three field vocabularies
	 * are the adapter's to absorb: a sale states `amount.total` and `transaction_fee` and no net,
	 * where an Orders v2 capture states a breakdown.
	 */
	it('reads the gross, the fee and the time PayPal reported for one charge', async () => {
		const { calls } = recording([NO_ORDER, { status: 200, json: SALE }]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement(SALE.id);

		expect(path(apiCall(calls, 1))).toBe('/v1/payments/sale/1KE4800513426762K');
		expect(result.ok && result.value).toEqual({
			providerTxnId: '1KE4800513426762K',
			status: 'succeeded',
			// PayPal publishes no funding source on a sale, so a collection records none rather than
			// asserting the rail the commitment was quoted on.
			method: null,
			amountMinor: 9713,
			currency: 'USD',
			feeMinor: 311,
			// a sale carries no `custom_id`; a collection is attributed through the commitment's,
			// which `readRecurringGift` reads.
			metadata: {},
			occurredAt: new Date('2026-09-16T22:20:08Z'),
			arrival: null
		});
	});

	/**
	 * a charge PayPal refused is `failed`, and its money is still read.
	 *
	 * a denied collection is a `payment` row of its own — the books record the attempt — so the
	 * figures matter as much as the state does.
	 */
	it('reads a denied charge as failed', async () => {
		recording([NO_ORDER, { status: 200, json: { ...SALE, state: 'denied' } }]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement(SALE.id);

		expect(result.ok && result.value.status).toBe('failed');
	});

	/**
	 * a fee PayPal stated in another currency is no fee rather than a converted one.
	 *
	 * an entry group holds one currency (../ledger/posting.ts), and a rate applied to a figure whose
	 * denomination this app is guessing at is a fee wrong by that rate — arithmetically sound and
	 * silently wrong. ../donations/settle.ts posts the charge and tells an operator.
	 */
	it('reports no fee where PayPal stated one in another currency', async () => {
		recording([
			NO_ORDER,
			{ status: 200, json: { ...SALE, transaction_fee: { currency: 'GBP', value: '2.44' } } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement(SALE.id);

		expect(result.ok && result.value.feeMinor).toBe(null);
		expect(result.ok && result.value.amountMinor).toBe(9713);
	});

	/**
	 * a charge read that came back gone fails loudly, naming what replaces it.
	 *
	 * the read is on the deprecated Payments v1 API and it is deliberate — the current substitute is
	 * keyed by the subscription and a time window and returns a list with no read-one-by-id. the day
	 * PayPal retires the endpoint, every collection stops reconciling, and what stands between that
	 * and a silent 200 is this refusal.
	 */
	it('refuses a charge it could not read rather than reporting nothing', async () => {
		recording([NO_ORDER, { status: 404, json: { name: 'RESOURCE_NOT_FOUND' } }]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement(SALE.id);

		expect(result.ok).toBe(false);
		expect(result.ok === false && result.detail).toContain(
			'/v1/billing/subscriptions/{id}/transactions'
		);
	});

	/**
	 * a sale whose gross this app cannot read is refused, never posted as zero.
	 *
	 * the same refusal a capture takes, and for the same reason: the amount is what a `payment` row
	 * and both ledger entries are written from, so a settlement carrying 0 balances and posts a gift
	 * of nothing.
	 */
	it('refuses a charge whose gross is not a figure at the currency’s scale', async () => {
		recording([
			NO_ORDER,
			{ status: 200, json: { ...SALE, amount: { total: '97.1301', currency: 'USD' } } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement(SALE.id);

		expect(result.ok === false && result.reason).toBe('provider_error');
	});
});

describe('readReversal on a repeating gift’s charge', () => {
	/**
	 * a refunded collection reads back as the sale it settled on, carrying the commitment's metadata.
	 *
	 * the sale id is what `readSettlement` reports for a collection and what its `payment` row holds.
	 * a sale carries no `custom_id`, so what says whose gift it was is the commitment's — the same
	 * path `readRecurringGift` takes, through the sale's `billing_agreement_id` — and it is what tells
	 * a refund of a charge not recorded yet from one this deployment never took.
	 */
	it('reads a completed refund against the sale, with the commitment’s metadata', async () => {
		const { calls } = recording([
			{ status: 200, json: SALE_REFUND },
			disputesListed(),
			{ status: 200, json: SALE },
			{ status: 200, json: commitment() }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.SALE.REFUNDED', SALE_REFUND.id)
		);

		expect(path(apiCall(calls, 0))).toBe('/v1/payments/refund/0P209507D6694645N');
		expect(path(apiCall(calls, 2))).toBe('/v1/payments/sale/1KE4800513426762K');
		expect(path(apiCall(calls, 3))).toBe('/v1/billing/subscriptions/I-BW452GLLEP1G');
		expect(result.ok && result.value).toEqual({
			kind: 'refund',
			reversedTxnId: '1KE4800513426762K',
			providerReversalId: '0P209507D6694645N',
			amountMinor: 9713,
			currency: 'USD',
			occurredAt: new Date('2026-09-20T09:12:40Z'),
			reversedMetadata: GIFT_METADATA,
			// a v1 refund's read carries no fee figure (`Refund` in PayPal's PHP SDK).
			feeReturnedMinor: null
		});
	});

	/** a reversed collection no dispute stands behind is lost at once, keyed on the reversal. */
	it('reads a sale reversal with no dispute on the sale as a dispute lost', async () => {
		const { calls } = recording([
			{ status: 200, json: { ...SALE_REFUND, amount: { total: '-97.13', currency: 'USD' } } },
			disputesListed(),
			{ status: 200, json: SALE },
			{ status: 200, json: commitment() }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.SALE.REVERSED', SALE_REFUND.id)
		);

		expect(query(apiCall(calls, 1)).get('disputed_transaction_id')).toBe('1KE4800513426762K');
		expect(result.ok && result.value).toMatchObject({
			kind: 'dispute_lost',
			reversedTxnId: '1KE4800513426762K',
			providerReversalId: '0P209507D6694645N',
			amountMinor: 9713,
			reversedMetadata: GIFT_METADATA,
			feeMinor: null
		});
	});

	/** only a `completed` refund moved money, and nothing past the refund is read to say otherwise. */
	it.each(['pending', 'failed', 'cancelled'])(
		'reads a %s refund as having moved nothing',
		async (state) => {
			const { calls } = recording([{ status: 200, json: { ...SALE_REFUND, state } }]);

			const result = await createPaypalProvider(CREDENTIALS).readReversal(
				reversal('PAYMENT.SALE.REFUNDED', SALE_REFUND.id)
			);

			expect(result.ok && result.value).toEqual({
				kind: 'nothing_moved',
				providerReversalId: '0P209507D6694645N'
			});
			expect(apiCall(calls, 1)).toBeUndefined();
		}
	);

	/** the same refusal a capture's refund takes: never a null figure, which reads as the whole. */
	it('refuses a completed refund whose amount is not a figure at the currency’s scale', async () => {
		recording([
			{ status: 200, json: { ...SALE_REFUND, amount: { total: '97.131', currency: 'USD' } } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.SALE.REFUNDED', SALE_REFUND.id)
		);

		expect(result.ok === false && result.reason).toBe('unsupported');
	});

	/**
	 * a sale whose agreement PayPal does not hold as a subscription — another integration's legacy
	 * billing agreement on the same account — reads with no metadata, the same as a sale under none.
	 * the writer then finds the sale by its own id where it is one of this app's, and leaves it where
	 * it is not; a refusal would tell staff a gift was at stake over a refund that is not this app's.
	 */
	it('reads a refunded sale whose subscription PayPal does not hold with no metadata', async () => {
		recording([
			{ status: 200, json: SALE_REFUND },
			disputesListed(),
			{ status: 200, json: { ...SALE, billing_agreement_id: 'B-4MR73593JD2261049' } },
			{
				status: 404,
				json: { name: 'RESOURCE_NOT_FOUND', details: [{ issue: 'INVALID_RESOURCE_ID' }] }
			}
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.SALE.REFUNDED', SALE_REFUND.id)
		);

		expect(result.ok && result.value).toMatchObject({
			kind: 'refund',
			reversedTxnId: '1KE4800513426762K',
			reversedMetadata: {}
		});
	});

	/** a subscription read PayPal refused for any other reason is its own refusal, never no metadata. */
	it('refuses a refunded sale whose subscription could not be read', async () => {
		recording([
			{ status: 200, json: SALE_REFUND },
			disputesListed(),
			{ status: 200, json: SALE },
			{ status: 503, json: { name: 'SERVICE_UNAVAILABLE' } }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.SALE.REFUNDED', SALE_REFUND.id)
		);

		expect(result.ok === false && result.reason).toBe('provider_error');
	});

	/** an answer with no refund in it is no reading at all, never a refund that moved nothing. */
	it('refuses a refund read that answered with no object', async () => {
		recording([{ status: 200, json: null }]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.SALE.REFUNDED', SALE_REFUND.id)
		);

		expect(result.ok === false && result.reason).toBe('provider_error');
	});

	/** a refund naming no sale reverses nothing this app can find, and reads the same every time. */
	it('refuses a completed refund that names no sale, asking nothing more', async () => {
		const { sale_id: _none, ...unnamed } = SALE_REFUND;
		const { calls } = recording([{ status: 200, json: unnamed }]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.SALE.REFUNDED', SALE_REFUND.id)
		);

		expect(result.ok === false && result.reason).toBe('unsupported');
		expect(apiCall(calls, 1)).toBeUndefined();
	});

	/**
	 * a sale under no subscription is none of this app's collections — every one it collects is
	 * under a commitment — so it reads with no metadata, and the writer answers it 200 and leaves it.
	 */
	it('reads a refunded sale under no subscription with no metadata', async () => {
		const { billing_agreement_id: _none, ...unsubscribed } = SALE;
		const { calls } = recording([
			{ status: 200, json: SALE_REFUND },
			disputesListed(),
			{ status: 200, json: unsubscribed }
		]);

		const result = await createPaypalProvider(CREDENTIALS).readReversal(
			reversal('PAYMENT.SALE.REFUNDED', SALE_REFUND.id)
		);

		expect(result.ok && result.value.kind === 'refund' && result.value.reversedMetadata).toEqual(
			{}
		);
		expect(apiCall(calls, 3)).toBeUndefined();
	});
});

describe('what a donor typed', () => {
	/**
	 * no name, email address or message a donor gave this deployment reaches PayPal on either call.
	 *
	 * a commitment carries pointers and figures only (CLAUDE.md, *Bans* → **Repeating gifts**), and
	 * the field that would break that is `subscriber` — it takes a name, an email address and a
	 * shipping address, and PayPal asks the payer for what it needs in its own window anyway. the
	 * approval context beside it carries the form's donor page and fixed settings. the cancel's
	 * reason is the other one: it is a fixed sentence rather than anything about the gift.
	 */
	it('reaches PayPal on neither the create nor the cancel', async () => {
		const { calls } = recording([
			{ status: 200, json: { plans: [heldPlan()] } },
			{ status: 201, json: COMMITMENT },
			{ status: 204, json: null }
		]);
		const provider = createPaypalProvider(CREDENTIALS);

		await provider.createRecurringGift(GIFT);
		await provider.cancelRecurringGift('I-BW452GLLEP1G');

		expect(Object.keys(sent(apiCall(calls, 1))).sort()).toEqual([
			'application_context',
			'custom_id',
			'plan_id'
		]);
		expect(Object.keys(sent(apiCall(calls, 2)))).toEqual(['reason']);
	});
});

describe('the listeners the app holds', () => {
	/**
	 * one read of the app's listeners, each summarised with its own id as the stamp.
	 *
	 * the id is what `PAYPAL_WEBHOOK_ID` holds and what a delivery is verified against, so it is the
	 * whole of what ./webhook-secret.ts compares — and it is public, so nothing is digested.
	 */
	it('summarises every listener with its id as the stamp and the whole subscription as required', async () => {
		const { calls } = recording([
			{
				status: 200,
				json: {
					webhooks: [
						{
							id: '7YN47048TX2895013',
							url: 'https://give.example.org/api/paypal/webhook',
							event_types: [
								{ name: 'CHECKOUT.ORDER.APPROVED', description: 'x', status: 'ENABLED' },
								{ name: 'PAYMENT.CAPTURE.COMPLETED', description: 'x', status: 'ENABLED' }
							]
						}
					]
				}
			}
		]);

		const result = await createPaypalProvider(CREDENTIALS).listWebhookEndpoints();

		expect(apiCall(calls)?.method).toBe('GET');
		expect(path(apiCall(calls))).toBe('/v1/notifications/webhooks');
		expect(result.ok && result.value).toEqual({
			endpoints: [
				{
					id: '7YN47048TX2895013',
					url: 'https://give.example.org/api/paypal/webhook',
					enabled: true,
					eventTypes: ['CHECKOUT.ORDER.APPROVED', 'PAYMENT.CAPTURE.COMPLETED'],
					apiVersion: null,
					verificationStamp: '7YN47048TX2895013'
				}
			],
			requiredEventTypes: [
				'CHECKOUT.ORDER.APPROVED',
				'PAYMENT.CAPTURE.COMPLETED',
				'PAYMENT.CAPTURE.DENIED',
				'PAYMENT.SALE.COMPLETED',
				'BILLING.SUBSCRIPTION.PAYMENT.FAILED',
				'BILLING.SUBSCRIPTION.ACTIVATED',
				'BILLING.SUBSCRIPTION.CANCELLED',
				'BILLING.SUBSCRIPTION.EXPIRED',
				'BILLING.SUBSCRIPTION.SUSPENDED',
				'PAYMENT.CAPTURE.REFUNDED',
				'PAYMENT.SALE.REFUNDED',
				'PAYMENT.CAPTURE.REVERSED',
				'PAYMENT.SALE.REVERSED',
				'CUSTOMER.DISPUTE.CREATED',
				'CUSTOMER.DISPUTE.UPDATED',
				'CUSTOMER.DISPUTE.RESOLVED'
			]
		});
	});

	/** an app holding no listener is an empty list, which is what reads as unregistered. */
	it('reads an app with no listener as an empty list', async () => {
		recording([{ status: 200, json: {} }]);

		const result = await createPaypalProvider(CREDENTIALS).listWebhookEndpoints();

		expect(result.ok && result.value.endpoints).toEqual([]);
	});

	/** a refused read is the credentials' sentence, never an app holding nothing. */
	it('refuses the read where PayPal does not accept the credentials', async () => {
		recording([{ status: 401, json: { name: 'AUTHENTICATION_FAILURE' } }]);

		const result = await createPaypalProvider(CREDENTIALS).listWebhookEndpoints();

		expect(result.ok === false && result.reason).toBe('not_configured');
	});
});

describe('registering this deployment’s listener', () => {
	const HERE = 'https://give.example.org/api/paypal/webhook';
	const listener = (
		id: string,
		url: string,
		names: readonly string[] = SUBSCRIBED_EVENT_TYPES
	) => ({
		id,
		url,
		event_types: names.map((name) => ({ name, description: 'x', status: 'ENABLED' }))
	});

	/** the listener's own id is what `PAYPAL_WEBHOOK_ID` takes, so it is the verification value. */
	it('creates a listener at the address, subscribed to what the listener route reads', async () => {
		const { calls } = recording([
			{ status: 200, json: { webhooks: [listener('WH-OTHER', 'https://other.example/x')] } },
			{ status: 201, json: listener('WH-NEW', HERE) }
		]);

		const result = await createPaypalProvider(CREDENTIALS).registerWebhookEndpoint(HERE);

		const create = apiCall(calls, 1);
		expect(create?.method).toBe('POST');
		expect(path(create)).toBe('/v1/notifications/webhooks');
		expect(sent(create)).toEqual({
			url: HERE,
			event_types: SUBSCRIBED_EVENT_TYPES.map((name) => ({ name }))
		});
		expect(result.ok && result.value.verificationValue).toBe('WH-NEW');
		expect(result.ok && result.value.endpoint.id).toBe('WH-NEW');
	});

	/** the list is the idempotency guard: a create that landed unanswered is found, never doubled. */
	it('refuses where a listener is already at the address, naming its id, and creates nothing', async () => {
		const { calls } = recording([{ status: 200, json: { webhooks: [listener('WH-HERE', HERE)] } }]);

		const result = await createPaypalProvider(CREDENTIALS).registerWebhookEndpoint(HERE);

		expect(result.ok === false && result.reason).toBe('invalid_request');
		expect(result.ok === false && result.detail).toContain('WH-HERE');
		expect(apiCall(calls, 1)).toBeUndefined();
	});

	it('refuses an app already holding ten listeners, before any create', async () => {
		const full = Array.from({ length: 10 }, (_, n) =>
			listener(`WH-${n}`, `https://f${n}.example/x`)
		);
		const { calls } = recording([{ status: 200, json: { webhooks: full } }]);

		const result = await createPaypalProvider(CREDENTIALS).registerWebhookEndpoint(HERE);

		expect(result.ok === false && result.reason).toBe('invalid_request');
		expect(result.ok === false && result.detail).toMatch(/ten listeners/);
		expect(apiCall(calls, 1)).toBeUndefined();
	});

	it('refuses an address that is not https, asking PayPal nothing', async () => {
		const { calls } = recording([]);

		const result = await createPaypalProvider(CREDENTIALS).registerWebhookEndpoint(
			'http://localhost:5173/api/paypal/webhook'
		);

		expect(result.ok === false && result.reason).toBe('invalid_request');
		expect(result.ok === false && result.detail).toMatch(/https/);
		expect(calls).toEqual([]);
	});

	/** its id is unchanged by the patch, so `PAYPAL_WEBHOOK_ID` goes on verifying across it. */
	it('brings a listener’s subscription to exactly what the listener route reads, keeping its id', async () => {
		const { calls } = recording([
			{ status: 200, json: listener('WH-HERE', HERE, SUBSCRIBED_EVENT_TYPES) }
		]);

		const result = await createPaypalProvider(CREDENTIALS).resubscribeWebhookEndpoint('WH-HERE');

		const patch = apiCall(calls);
		expect(patch?.method).toBe('PATCH');
		expect(path(patch)).toBe('/v1/notifications/webhooks/WH-HERE');
		expect(JSON.parse(patch?.body ?? 'null')).toEqual([
			{
				op: 'replace',
				path: '/event_types',
				value: SUBSCRIBED_EVENT_TYPES.map((name) => ({ name }))
			}
		]);
		expect(result.ok && result.value.id).toBe('WH-HERE');
	});
});

describe('the arms this release does not build', () => {
	/**
	 * every unbuilt arm refuses with a member of the closed set, and none of them throws.
	 *
	 * `unsupported` is terminal (`TERMINAL_FAILURE_REASONS` in ./provider.ts), which is what keeps a
	 * webhook route from asking for the same delivery for days against an answer a release rather
	 * than a deployment would have to change. the sentence matters as much: a refusal that told an
	 * operator to set a value would send them somewhere that changes nothing.
	 */
	it.each([
		[
			'replaceWebhookEndpoint',
			(p: PaymentProvider) => p.replaceWebhookEndpoint('WH-1', 'https://x.org')
		],
		['listWalletDomains', (p: PaymentProvider) => p.listWalletDomains()],
		['registerWalletDomain', (p: PaymentProvider) => p.registerWalletDomain('example.org')]
	])('refuses %s as unsupported', async (_arm, call) => {
		const { calls } = recording([]);

		const result = await call(createPaypalProvider(CREDENTIALS));

		expect(result.ok === false && result.reason).toBe('unsupported');
		expect(calls).toEqual([]);
	});
});

describe('a settlement whose money cannot be read', () => {
	/**
	 * an amount this app cannot read is refused, never posted as zero.
	 *
	 * the amount is what a `payment` row and both ledger entries are written from, so a settlement
	 * carrying 0 balances and posts a gift of nothing — found only by somebody reading the books
	 * against a statement. `provider_error` is retryable (`RETRYABLE_FAILURE_REASONS` in
	 * ./provider.ts), so the delivery is held open instead.
	 */
	it('refuses a capture whose gross is not a figure at the currency’s scale', async () => {
		recording([
			{ status: 200, json: captured() },
			{
				status: 200,
				json: {
					...CAPTURE,
					seller_receivable_breakdown: {
						gross_amount: { currency_code: 'USD', value: '97.0001' }
					}
				}
			}
		]);

		const result = await createPaypalProvider(CREDENTIALS).readSettlement('5O190127TN364715T');

		expect(result.ok === false && result.reason).toBe('provider_error');
	});
});

describe('where the donor’s page loads PayPal’s script from', () => {
	/**
	 * the address a deployment's keys are good at is the address the donor's page has to start the
	 * SDK against, so the script is derived from it rather than typed a second time.
	 */
	it.each([
		['https://api-m.paypal.com', 'https://www.paypal.com/web-sdk/v6/core'],
		['https://api-m.paypal.example.test', 'https://www.paypal.example.test/web-sdk/v6/core']
	])('reads %s as the script at %s', (address, script) => {
		expect(paypalSdkUrl(address)).toBe(script);
	});

	it('derives nothing from a host with no api-m label to replace', () => {
		expect(paypalSdkUrl('https://paypal-api.example.test')).toBeNull();
	});
});
