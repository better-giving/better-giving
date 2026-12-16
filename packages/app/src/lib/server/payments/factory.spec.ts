import { envLine, RECREATE_APP, setupWebhookCommand } from '@better-giving/operator/deploy-split';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readConfigEnv } from '../config/env';
import { chargingProcessors, setupReadiness } from '../config/readiness';
import type { OrgProfile } from '../db/schema';
import { formsReadiness } from '../forms/readiness';
import {
	createPaymentProviders,
	isSponsored,
	servedProcessors,
	sponsorApiKey,
	sponsorCredentials
} from './factory';
import { carryingSponsorTransport, sponsorTransport } from './sponsor-transport';

afterEach(() => {
	vi.restoreAllMocks();
});

const PAYPAL_CONFIGURED = {
	PAYPAL_CLIENT_ID: 'notarealclientid',
	PAYPAL_CLIENT_SECRET: 'notarealclientsecret',
	PAYPAL_WEBHOOK_ID: 'WH-notareallistener'
};

const CHARIOT_HELD = {
	CHARIOT_API_KEY: 'notarealchariotkey',
	CHARIOT_CONNECT_ID: 'notarealconnectid',
	CHARIOT_WEBHOOK_SECRET: 'notarealsigningsecret'
};

const NOWPAYMENTS_HELD = {
	NOWPAYMENTS_API_KEY: 'notarealnowpaymentskey',
	NOWPAYMENTS_IPN_SECRET: 'notarealipnsecret',
	NOWPAYMENTS_OUTCOME_CURRENCY: 'usdttrc20'
};

const CONFIGURED = {
	STRIPE_SECRET_KEY: 'sk_test_notarealkey',
	STRIPE_WEBHOOK_SECRET: 'whsec_notarealsecret'
};

/**
 * the one call that reaches a refusal without needing a network or a valid request.
 *
 * only for the environments this module refuses outright. a provider that builds sends this one to
 * Stripe — the adapter has nothing local to reject a well-formed transaction id with — so a case
 * that expects the adapter asks it something the adapter itself refuses instead: an amount of zero
 * minor units, or an `http://` endpoint address.
 */
function anyCall(source: unknown) {
	return createPaymentProviders(source).for('stripe').readSettlement('pi_1');
}

describe('the provider one processor resolves to', () => {
	/**
	 * a missing secret key is a refusal, never a throw at construction.
	 *
	 * the deployment it describes is a real one — a fresh fork has none of these set — and it has
	 * to be able to serve `/admin` while it is in that state. a factory that threw would take the
	 * whole app down over a deployment that is merely not configured yet.
	 *
	 * it is the only variable that refuses every arm, and the refusal names it and the `.env` line
	 * that sets it. what a deployment is short of beyond this one is not in the sentence: the
	 * Payments screen reports each of them, and a refusal that listed the others would be this
	 * module answering a question nobody asked it.
	 */
	it('refuses every arm with the secret key named when it is unset', async () => {
		const result = await anyCall({});

		expect(result.ok === false && result.reason).toBe('not_configured');
		const detail = result.ok === false ? result.detail : '';
		expect(detail).toContain('STRIPE_SECRET_KEY');
		expect(detail).toContain('Add `STRIPE_SECRET_KEY=<value>` to `.env`, then recreate the app.');
	});

	/**
	 * the signing secret is refused at the one arm that reads it, and nowhere else.
	 *
	 * it is sent on no call to Stripe — its whole job is checking that an inbound delivery came from
	 * Stripe — so this is the arm that cannot be answered without it, and the sentence has to name it
	 * and the command that sets it. the delivery's body is not read either way: a delivery nothing
	 * can verify is anyone's delivery, and this refusal is reached before the signature header is
	 * even looked at.
	 *
	 * `not_configured` is also what holds the delivery open. it is a retryable reason
	 * (`RETRYABLE_FAILURE_REASONS` in ./provider.ts), so the webhook route answers 5xx and Stripe
	 * brings the delivery back across the days an operator needs to set the value — where
	 * `bad_signature` would be answered terminally and the gift behind it lost.
	 */
	it('refuses to verify a delivery with the signing secret named when it is unset', async () => {
		const result = await createPaymentProviders({
			STRIPE_SECRET_KEY: 'sk_test_notarealkey'
		})
			.for('stripe')
			.verifyEvent({
				body: '{"id":"evt_1"}',
				headers: { 'stripe-signature': 't=1,v1=notarealsignature' }
			});

		expect(result.ok === false && result.reason).toBe('not_configured');
		const detail = result.ok === false ? result.detail : '';
		expect(detail).toContain('STRIPE_WEBHOOK_SECRET');
		expect(detail).toContain(envLine('STRIPE_WEBHOOK_SECRET'));
		expect(detail).toContain(RECREATE_APP);
		expect(detail).not.toContain(setupWebhookCommand('stripe'));
	});

	/**
	 * blank is absent, and so is whitespace.
	 *
	 * a trailing newline off a paste or off a `.deploy.vars` line is the most common thing an operator
	 * does wrong, and `'   '` is literally truthy — so a presence check alone would build a client
	 * around a key that is a space and report it as configured. `readConfigEnv` is what collapses
	 * those onto "unset", and this is the assertion that this module goes through it rather than
	 * reading the bag itself.
	 */
	it.each([
		['empty', ''],
		['whitespace', '   ']
	])('treats a %s secret key as unset', async (_label, value) => {
		const result = await anyCall({ ...CONFIGURED, STRIPE_SECRET_KEY: value });

		expect(result.ok === false && result.reason).toBe('not_configured');
		expect(result.ok === false && result.detail).toContain('STRIPE_SECRET_KEY');
	});

	/**
	 * a value that is not a string is not a credential.
	 *
	 * `Env` carries rate limiters beside its strings (../runtime/env.ts), and a limiter is an
	 * object. coerced with `String(...)`, one would become a plausible-looking
	 * key and the deployment would report itself configured — which is the one thing this must not
	 * do.
	 */
	it('treats a non-string secret key as unset', async () => {
		const result = await anyCall({ ...CONFIGURED, STRIPE_SECRET_KEY: { binding: true } });

		expect(result.ok === false && result.reason).toBe('not_configured');
	});

	/**
	 * a configured deployment gets the adapter, not a refusal.
	 *
	 * asserted through a request the adapter rejects on its own — a fee of zero minor units — so
	 * that the answer distinguishes the two providers without a network call. a refusing provider
	 * would say `not_configured` to this; only the adapter reaches its own validation.
	 */
	it('builds the adapter when both variables are set', async () => {
		const result = await createPaymentProviders(CONFIGURED).for('stripe').createIntent({
			amountMinor: 0,
			currency: 'USD',
			method: 'card',
			idempotencyKey: 'attempt-1',
			deploymentOrigin: 'https://donate.example.org'
		});

		expect(result.ok === false && result.reason).toBe('invalid_request');
	});

	/**
	 * a deployment holding the secret key and nothing else still gets the adapter.
	 *
	 * the state this is written for is the one an operator is in before they have ever seen a
	 * signing secret: nothing mints one but registering this deployment's own endpoint, and that
	 * call is made with the secret key. a factory that refused to build without the secret would
	 * make the button that mints it unpressable, which is the deadlock this case pins open.
	 *
	 * asserted through a request the adapter rejects on its own — an `http://` address, which Stripe
	 * does not deliver to — so the answer distinguishes the two providers without a network call. a
	 * refusing provider would say `not_configured` to this; only the adapter reaches its own
	 * validation.
	 */
	it('builds the adapter for a deployment holding no signing secret', async () => {
		const result = await createPaymentProviders({
			STRIPE_SECRET_KEY: 'sk_test_notarealkey'
		})
			.for('stripe')
			.registerWebhookEndpoint('http://localhost/api/stripe/webhook');

		expect(result.ok === false && result.reason).toBe('invalid_request');
	});

	/**
	 * a provider that cannot be built at all is still a provider.
	 *
	 * the seal covers construction as well as calling, and the argument-evaluation order is the
	 * whole reason it is worth a test: `sealed(build(source))` evaluates `build` before the seal
	 * exists, so a throw inside it goes straight to a caller — the webhook route, where an
	 * exception is a 500 and a delivery redelivered for three days. nothing in `build` throws
	 * today; what is asserted is that nothing added to it can.
	 */
	it('answers with a refusal when building throws', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const hostile = {
			get STRIPE_SECRET_KEY(): string {
				throw new TypeError('a binding that refuses to be read');
			}
		};

		const result = await anyCall(hostile);

		expect(result.ok === false && result.reason).toBe('internal_error');
		expect(spy).toHaveBeenCalled();
	});
});

describe('createPaymentProviders', () => {
	/**
	 * the four deployments, and which processors each of them can take a payment through.
	 *
	 * `configured` is the one list that answers it, and every consumer taking a union over
	 * processors takes it over this — an unconfigured processor contributing to that union is
	 * `offeredRails` in ../forms/offered-rails.ts widening one processor's rails onto a deployment
	 * that holds none of its keys.
	 */
	it.each([
		['neither', {}, []],
		['Stripe alone', CONFIGURED, ['stripe']],
		['PayPal alone', PAYPAL_CONFIGURED, ['paypal']],
		['both', { ...CONFIGURED, ...PAYPAL_CONFIGURED }, ['stripe', 'paypal']],
		['Chariot’s values alone', CHARIOT_HELD, ['chariot']],
		['NOWPayments’ values alone', NOWPAYMENTS_HELD, ['nowpayments']],
		[
			'all four',
			{ ...CONFIGURED, ...PAYPAL_CONFIGURED, ...CHARIOT_HELD, ...NOWPAYMENTS_HELD },
			['stripe', 'paypal', 'chariot', 'nowpayments']
		]
	])('names what a deployment holding %s can charge on', (_label, source, expected) => {
		expect(createPaymentProviders(source).configured).toEqual(expected);
	});

	/**
	 * a deployment short of one processor's credentials is refused in that processor's own name.
	 *
	 * the refusal an operator in this state must not get is the other processor's: their PayPal boxes
	 * are filled, so a sentence naming `STRIPE_SECRET_KEY` reads as this app having lost the values
	 * they typed. the pair is named the other way round here — the deployment holds Stripe's keys and
	 * not PayPal's — because that is the state a fresh fork reaches by filling one fold in.
	 *
	 * the arm asked is one that refuses before anything is built, so this case makes no network call
	 * on any deployment it describes.
	 */
	it('refuses a processor in its own name, naming the values it is short of', async () => {
		const result = await createPaymentProviders(CONFIGURED).for('paypal').createIntent({
			amountMinor: 1000,
			currency: 'USD',
			method: 'paypal',
			idempotencyKey: 'attempt-1',
			deploymentOrigin: 'https://donate.example.org'
		});

		expect(result.ok === false && result.reason).toBe('not_configured');
		const detail = result.ok === false ? result.detail : '';
		expect(detail).toContain('PayPal');
		expect(detail).toContain('PAYPAL_CLIENT_ID');
		expect(detail).not.toContain('STRIPE_SECRET_KEY');
	});

	/**
	 * the processor is carried on the provider, refusing or not.
	 *
	 * it is what a `payment` row is written with and what a screen reports a standing for, so a
	 * provider that did not say which processor it was would put the caller back to pairing one with
	 * a name by hand — which is the drift the whole value exists to remove.
	 */
	it.each([
		['stripe' as const, CONFIGURED],
		['paypal' as const, PAYPAL_CONFIGURED]
	])('carries %s as the processor that answered', (name, source) => {
		expect(createPaymentProviders(source).for(name).processor).toBe(name);
	});

	/**
	 * a rail selects its own processor's adapter and no caller says which.
	 *
	 * the table is `processorOf` at the port, which reads the three lists in
	 * packages/form/src/embed/rails.ts. a caller choosing by hand is a caller holding a second copy
	 * of it, and the copy is what offers a donor a rail the adapter that answers cannot mint.
	 */
	it.each([
		['card' as const, 'stripe'],
		['ach' as const, 'stripe'],
		['apple_pay' as const, 'stripe'],
		['google_pay' as const, 'stripe'],
		['paypal' as const, 'paypal'],
		['venmo' as const, 'paypal']
	])('hands %s to the processor that settles it', (rail, expected) => {
		const both = { ...CONFIGURED, ...PAYPAL_CONFIGURED };
		expect(createPaymentProviders(both).forRail(rail).processor).toBe(expected);
	});

	/**
	 * every variable a processor is listed as requiring is one it is actually refused without.
	 *
	 * the list that answers `configured` and the narrowing each adapter does are two statements of
	 * one requirement, and nothing but this holds them together: a variable dropped from the
	 * narrowing leaves a deployment reported as configured whose first call fails at the processor,
	 * and one dropped from the list leaves an adapter that builds and a `configured` that says it
	 * cannot.
	 */
	it.each([['STRIPE_SECRET_KEY']])(
		'refuses Stripe as unconfigured without %s',
		async (variable) => {
			const short: Record<string, string> = { ...CONFIGURED };
			delete short[variable];

			const result = await createPaymentProviders(short).for('stripe').readAccountChargeability();

			expect(result.ok === false && result.reason).toBe('not_configured');
			expect(result.ok === false && result.detail).toContain(variable);
			expect(createPaymentProviders(short).configured).toEqual([]);
		}
	);
});

describe('PayPal', () => {
	/** a token and a created order the adapter is answered with, recording where each was sent. */
	function orderAddress(): string[] {
		const urls: string[] = [];
		vi.stubGlobal('fetch', async (input: Request | string | URL) => {
			const url = input instanceof Request ? input.url : String(input);
			urls.push(url);
			if (url.endsWith('/v1/oauth2/token')) {
				return Response.json({
					access_token: 'A21AA-token',
					token_type: 'Bearer',
					expires_in: 32400
				});
			}
			return Response.json({ id: '5O190127TN364715T', status: 'CREATED' }, { status: 201 });
		});
		return urls;
	}

	const ORDER = {
		amountMinor: 1000,
		currency: 'USD',
		method: 'paypal',
		idempotencyKey: 'attempt-1',
		deploymentOrigin: 'https://donate.example.org'
	} as const;

	it('calls PayPal’s own address where none is set', async () => {
		const urls = orderAddress();

		await createPaymentProviders(PAYPAL_CONFIGURED).for('paypal').createIntent(ORDER);

		expect(urls).toEqual([
			'https://api-m.paypal.com/v1/oauth2/token',
			'https://api-m.paypal.com/v2/checkout/orders'
		]);
	});

	it('mints its token and places its order at the address the deployment holds', async () => {
		const urls = orderAddress();

		await createPaymentProviders({
			...PAYPAL_CONFIGURED,
			PAYPAL_API_URL: 'https://paypal-api.example.test'
		})
			.for('paypal')
			.createIntent(ORDER);

		expect(urls).toEqual([
			'https://paypal-api.example.test/v1/oauth2/token',
			'https://paypal-api.example.test/v2/checkout/orders'
		]);
	});

	it('takes an address typed with a trailing slash as its origin', async () => {
		const urls = orderAddress();

		await createPaymentProviders({
			...PAYPAL_CONFIGURED,
			PAYPAL_API_URL: 'https://paypal-api.example.test/'
		})
			.for('paypal')
			.createIntent(ORDER);

		expect(urls).toEqual([
			'https://paypal-api.example.test/v1/oauth2/token',
			'https://paypal-api.example.test/v2/checkout/orders'
		]);
	});

	it.each([
		['a path after the host', 'https://paypal-api.example.test/v1'],
		['plain http', 'http://paypal-api.example.test'],
		['no address at all', 'paypal-api.example.test']
	])('reads an address with %s as PayPal not configured, naming it', async (_, address) => {
		const urls = orderAddress();
		const processors = createPaymentProviders({ ...PAYPAL_CONFIGURED, PAYPAL_API_URL: address });

		const result = await processors.for('paypal').createIntent(ORDER);

		expect(result.ok === false && result.reason).toBe('not_configured');
		expect(result.ok === false ? result.detail : '').toContain('PAYPAL_API_URL');
		expect(processors.configured).toEqual([]);
		expect(urls).toEqual([]);
	});

	it('serves no form on an address it cannot call, and names the address as what is short', () => {
		const served = servedProcessors({
			...PAYPAL_CONFIGURED,
			PAYPAL_API_URL: 'https://paypal-api.example.test/v1'
		});

		expect(served.serves).toBe(false);
		expect(served.providers).toEqual([]);
		expect(served.shortfall).toContain('`PAYPAL_API_URL`');
	});

	// the donor's page has to start the SDK against the address the keys belong to, so the served
	// entry names the core script derived from it.
	it('serves the script at the address the deployment holds', () => {
		const served = servedProcessors({
			...PAYPAL_CONFIGURED,
			PAYPAL_API_URL: 'https://api-m.paypal.example.test'
		});

		expect(served.providers).toEqual([
			{
				name: 'paypal',
				publishableKey: 'notarealclientid',
				sdkUrl: 'https://www.paypal.example.test/web-sdk/v6/core'
			}
		]);
	});

	it('serves PayPal’s own script where no address is set', () => {
		expect(servedProcessors(PAYPAL_CONFIGURED).providers).toEqual([
			{
				name: 'paypal',
				publishableKey: 'notarealclientid',
				sdkUrl: 'https://www.paypal.com/web-sdk/v6/core'
			}
		]);
	});

	// no script can be derived from a host without the `api-m.` label, so the entry names none and
	// the donor's page starts its own default one.
	it('names no script for an address it cannot derive one from', () => {
		const served = servedProcessors({
			...PAYPAL_CONFIGURED,
			PAYPAL_API_URL: 'https://paypal-api.example.test'
		});

		expect(served.providers).toEqual([{ name: 'paypal', publishableKey: 'notarealclientid' }]);
	});
});

describe('Chariot', () => {
	/** a Create Grant the adapter answers, recording the address it was sent to. */
	function grantAddress(): string[] {
		const urls: string[] = [];
		vi.stubGlobal('fetch', async (input: Request | string | URL) => {
			urls.push(input instanceof Request ? input.url : String(input));
			return Response.json({ id: 'grant-1' }, { status: 201 });
		});
		return urls;
	}

	const GRANT = {
		amountMinor: 5000,
		currency: 'USD',
		method: 'daf',
		idempotencyKey: 'attempt-1',
		deploymentOrigin: 'https://donate.example.org',
		authorizedSessionId: 'session-1'
	} as const;

	it('hands the DAF rail to Chariot’s adapter, on the live address where none is set', async () => {
		const urls = grantAddress();

		const result = await createPaymentProviders(CHARIOT_HELD).forRail('daf').createIntent(GRANT);

		expect(result.ok && result.value.providerTxnId).toBe('grant-1');
		expect(urls).toEqual(['https://api.givechariot.com/v1/grants']);
	});

	it('calls the address the deployment holds', async () => {
		const urls = grantAddress();

		await createPaymentProviders({
			...CHARIOT_HELD,
			CHARIOT_API_URL: 'https://sandboxapi.givechariot.com'
		})
			.for('chariot')
			.createIntent(GRANT);

		expect(urls).toEqual(['https://sandboxapi.givechariot.com/v1/grants']);
	});

	it('refuses Chariot as unconfigured without its key, naming it', async () => {
		const { CHARIOT_API_KEY: _, ...short } = CHARIOT_HELD;

		const result = await createPaymentProviders(short).for('chariot').createIntent(GRANT);

		expect(result.ok === false && result.reason).toBe('not_configured');
		expect(result.ok === false ? result.detail : '').toContain('CHARIOT_API_KEY');
		expect(createPaymentProviders(short).configured).toEqual([]);
	});

	// the signing secret is read by the one arm that verifies, as Stripe's and PayPal's are.
	it('refuses to verify a delivery with the signing secret named when it is unset', async () => {
		const { CHARIOT_WEBHOOK_SECRET: _, ...unsigned } = CHARIOT_HELD;

		const result = await createPaymentProviders(unsigned)
			.for('chariot')
			.verifyEvent({
				body: '{}',
				headers: { 'chariot-webhook-signature': 't=2024-01-19T18:48:56Z,v1=00' }
			});

		expect(result.ok === false && result.reason).toBe('not_configured');
		expect(result.ok === false ? result.detail : '').toContain('CHARIOT_WEBHOOK_SECRET');
	});

	it('serves a form on Chariot’s values, handing the browser the Connect id', () => {
		expect(servedProcessors(CHARIOT_HELD).providers).toEqual([
			{ name: 'chariot', publishableKey: 'notarealconnectid' }
		]);
	});

	it('names Chariot for a deployment part-way through Chariot’s values', () => {
		const fix = servedProcessors({ CHARIOT_API_KEY: 'notarealchariotkey' }).fix;

		expect(fix).toContain('Chariot');
		expect(fix).toContain('CHARIOT_CONNECT_ID');
		expect(fix).toContain('CHARIOT_WEBHOOK_SECRET');
		expect(fix).toContain(RECREATE_APP);
		expect(fix).not.toContain('CHARIOT_API_KEY');
		expect(fix).not.toContain(setupWebhookCommand('chariot'));
		expect(fix).not.toContain('Stripe');
	});

	// the script is the notice step. it is named when the api key and the connect id are set and the
	// signing secret is the only gap, and a line the script prints that is already in .env is not
	// asked for again.
	it('sends an operator whose only Chariot gap is the signing secret to the script', () => {
		const fix = servedProcessors({
			CHARIOT_API_KEY: 'notarealchariotkey',
			CHARIOT_CONNECT_ID: 'notarealconnectid'
		}).fix;

		expect(fix).toContain(setupWebhookCommand('chariot'));
		expect(fix).toContain(RECREATE_APP);
		expect(fix).toContain('still missing');
		expect(fix).not.toContain('CHARIOT_API_KEY');
		expect(fix).not.toContain('CHARIOT_CONNECT_ID');
		expect(fix).not.toContain('issues the org’s API key');
	});
});

/**
 * the sentence a deployment that can serve no form is handed, beside the one naming what is unset.
 *
 * the message says which values are short and this says where they come from, so it is the half
 * that can send an operator to the wrong dashboard — and every deployment it is read on holds no
 * usable processor at all, which is the only arm `publishedConfig` in ../forms/published-config.ts
 * reads it on.
 */
describe('servedProcessors — the fix', () => {
	// the operator who filled one of PayPal's two boxes is setting PayPal up, whatever else is
	// unset. a sentence naming Stripe's dashboard sends them somewhere they have no account.
	it('names PayPal for a deployment part-way through PayPal’s pair', () => {
		const fix = servedProcessors({ PAYPAL_CLIENT_ID: 'notarealclientid' }).fix;

		expect(fix).toContain('PayPal');
		expect(fix).toContain('PAYPAL_CLIENT_SECRET');
		expect(fix).toContain('PAYPAL_WEBHOOK_ID');
		expect(fix).not.toContain('PAYPAL_CLIENT_ID');
		expect(fix).not.toContain(setupWebhookCommand('paypal'));
		expect(fix).not.toContain('Stripe');
		expect(fix).not.toContain('Any one processor is enough on its own.');
	});

	it('names Stripe for a deployment part-way through Stripe’s pair', () => {
		const fix = servedProcessors({ STRIPE_SECRET_KEY: 'sk_test_notarealkey' }).fix;

		expect(fix).toContain('Stripe');
		expect(fix).toContain('STRIPE_PUBLISHABLE_KEY');
		expect(fix).toContain('STRIPE_WEBHOOK_SECRET');
		expect(fix).not.toContain('STRIPE_SECRET_KEY');
		expect(fix).not.toContain(setupWebhookCommand('stripe'));
		expect(fix).not.toContain('take the secret key');
		expect(fix).not.toContain('PayPal');
	});

	// both charge keys are set, so the sentence is the notice step alone. telling an operator to
	// take the secret key and the publishable key from the dashboard sends them to copy values
	// this deployment already holds.
	it('names only the webhook step when Stripe’s keys are set and STRIPE_WEBHOOK_SECRET is not', () => {
		const fix = servedProcessors({
			STRIPE_SECRET_KEY: 'sk_test_notarealkey',
			STRIPE_PUBLISHABLE_KEY: 'pk_test_notarealkey'
		}).fix;

		expect(fix).toContain(setupWebhookCommand('stripe'));
		expect(fix).toContain('STRIPE_WEBHOOK_SECRET');
		expect(fix).toContain(RECREATE_APP);
		expect(fix).not.toContain('take the secret key');
		expect(fix).not.toContain('publishable key');
		expect(fix).not.toContain('STRIPE_SECRET_KEY');
		expect(fix).not.toContain('STRIPE_PUBLISHABLE_KEY');
	});

	it('names only the listener step when PayPal’s keys are set and PAYPAL_WEBHOOK_ID is not', () => {
		const fix = servedProcessors({
			PAYPAL_CLIENT_ID: 'notarealclientid',
			PAYPAL_CLIENT_SECRET: 'notarealclientsecret'
		}).fix;

		expect(fix).toContain(setupWebhookCommand('paypal'));
		expect(fix).toContain('PAYPAL_WEBHOOK_ID');
		expect(fix).toContain(RECREATE_APP);
		expect(fix).not.toContain('take the client id');
		expect(fix).not.toContain('PAYPAL_CLIENT_ID');
		expect(fix).not.toContain('PAYPAL_CLIENT_SECRET');
	});

	// a fresh fork holds nothing, so there is no processor an operator has chosen and picking one
	// for them would be inventing the answer. any one processor is enough on its own, and the
	// sentence says so — and it still says where the keys come from, because none are set.
	it('names both for a deployment that has started on neither', () => {
		const fix = servedProcessors({}).fix;

		expect(fix).toContain('Stripe');
		expect(fix).toContain('PayPal');
		expect(fix).toContain('Any one processor is enough on its own.');
		expect(fix).toContain('take the secret key and the publishable key');
		expect(fix).toContain(setupWebhookCommand('stripe'));
		expect(fix).toContain(setupWebhookCommand('paypal'));
	});
});

describe('NOWPayments', () => {
	/** a coin read the adapter answers, recording the address and key it was sent with. */
	function coinRead(): { url: string; key: string | null }[] {
		const calls: { url: string; key: string | null }[] = [];
		vi.stubGlobal('fetch', async (input: Request | string | URL, init?: RequestInit) => {
			const request = input instanceof Request ? input : new Request(String(input), init);
			calls.push({ url: request.url, key: request.headers.get('x-api-key') });
			// the payout coin is listed, or the read refuses the deployment's own configuration.
			return Response.json({ selectedCurrencies: [], currencies: [{ code: 'USDTTRC20' }] });
		});
		return calls;
	}

	it('builds the adapter on a deployment holding NOWPayments’ values', async () => {
		const calls = coinRead();

		await createPaymentProviders(NOWPAYMENTS_HELD).for('nowpayments').listPayableCoins();

		expect(calls[0]?.url).toBe('https://api.nowpayments.io/v1/merchant/coins');
		expect(calls[0]?.key).toBe('notarealnowpaymentskey');
	});

	// a minimum is only right quoted against the coin the account pays out in, and no NOWPayments
	// call reports it — so a deployment without it can price no coin at all.
	it.each([['NOWPAYMENTS_API_KEY'], ['NOWPAYMENTS_OUTCOME_CURRENCY']])(
		'refuses NOWPayments as unconfigured without %s, naming it',
		async (variable) => {
			const short: Record<string, string> = { ...NOWPAYMENTS_HELD };
			delete short[variable];

			const result = await createPaymentProviders(short).for('nowpayments').listPayableCoins();

			expect(result.ok === false && result.reason).toBe('not_configured');
			expect(result.ok === false ? result.detail : '').toContain(variable);
			expect(createPaymentProviders(short).configured).toEqual([]);
		}
	);

	// read by the IPN arm alone, as every other processor's signing value is.
	// the rails read, the coin list and the quote each take the adapter off one request's set, and
	// what the adapter keeps for the request (`accountSelection` in ./nowpayments.ts) is shared by all three.
	it('hands one request the same adapter however it is asked for', async () => {
		const calls = coinRead();
		const processors = createPaymentProviders(NOWPAYMENTS_HELD);

		await processors.for('nowpayments').listPayableCoins();
		await processors.forRail('crypto').listPayableCoins();

		expect(calls.filter((call) => call.url.endsWith('/v1/merchant/coins'))).toHaveLength(1);
	});

	it('builds the adapter for a deployment holding no IPN secret', async () => {
		const calls = coinRead();
		const { NOWPAYMENTS_IPN_SECRET: _, ...unsigned } = NOWPAYMENTS_HELD;

		const result = await createPaymentProviders(unsigned).for('nowpayments').listPayableCoins();

		expect(result.ok).toBe(true);
		expect(calls).not.toHaveLength(0);
	});

	// `Provider.publishableKey` on the wire starts a browser SDK, and NOWPayments has none to start.
	it('names no NOWPayments entry for the donor’s page', () => {
		expect(servedProcessors({ ...CONFIGURED, ...NOWPAYMENTS_HELD }).providers).toEqual([]);
		expect(
			servedProcessors({
				...CONFIGURED,
				STRIPE_PUBLISHABLE_KEY: 'pk_test_notarealkey',
				...NOWPAYMENTS_HELD
			}).providers
		).toEqual([{ name: 'stripe', publishableKey: 'pk_test_notarealkey' }]);
	});

	// no browser half is owed, so its server half alone is a deployment that can take a gift.
	it('counts a deployment holding NOWPayments’ values as one that can take a gift', () => {
		expect(servedProcessors(NOWPAYMENTS_HELD).serves).toBe(true);
		expect(servedProcessors({}).serves).toBe(false);
		expect(servedProcessors({ STRIPE_SECRET_KEY: 'sk_test_notarealkey' }).serves).toBe(false);
	});

	it('names NOWPayments for a deployment part-way through NOWPayments’ values', () => {
		const served = servedProcessors({ NOWPAYMENTS_API_KEY: 'notarealnowpaymentskey' });

		expect(served.fix).toContain('NOWPayments');
		expect(served.fix).toContain('NOWPAYMENTS_OUTCOME_CURRENCY');
		expect(served.fix).toContain('NOWPAYMENTS_IPN_SECRET');
		expect(served.fix).not.toContain('NOWPAYMENTS_API_KEY');
		expect(served.fix).not.toContain('take the API key');
		expect(served.fix).not.toContain('Stripe');
		expect(served.shortfall).toContain('NOWPAYMENTS_OUTCOME_CURRENCY');
	});

	it('names only the IPN secret when NOWPayments’ charge keys are set and NOWPAYMENTS_IPN_SECRET is not', () => {
		const fix = servedProcessors({
			NOWPAYMENTS_API_KEY: 'notarealnowpaymentskey',
			NOWPAYMENTS_OUTCOME_CURRENCY: 'usdttrc20'
		}).fix;

		expect(fix).toContain(envLine('NOWPAYMENTS_IPN_SECRET'));
		expect(fix).toContain('Payment Settings');
		expect(fix).toContain(RECREATE_APP);
		expect(fix).not.toContain('NOWPAYMENTS_API_KEY');
		expect(fix).not.toContain('NOWPAYMENTS_OUTCOME_CURRENCY');
		expect(fix).not.toContain('take the API key');
	});
});

/**
 * a processor is served only when it can settle a gift: the charge credentials, the browser half,
 * and the notice variable. keys alone charge a donor and leave the gift pending.
 */
describe('a form is served only on a processor that can settle', () => {
	const STRIPE_KEYS = {
		STRIPE_SECRET_KEY: 'sk_test_notarealkey',
		STRIPE_PUBLISHABLE_KEY: 'pk_test_notarealkey'
	};

	it('does not serve a form on Stripe keys without STRIPE_WEBHOOK_SECRET', () => {
		const served = servedProcessors(STRIPE_KEYS);

		expect(served.serves).toBe(false);
		expect(served.providers).toEqual([]);
		expect(served.shortfall).toContain('STRIPE_WEBHOOK_SECRET');
	});

	it('serves a form on the same Stripe keys with STRIPE_WEBHOOK_SECRET set', () => {
		const served = servedProcessors({
			...STRIPE_KEYS,
			STRIPE_WEBHOOK_SECRET: 'whsec_notarealsecret'
		});

		expect(served.serves).toBe(true);
		expect(served.providers).toEqual([{ name: 'stripe', publishableKey: 'pk_test_notarealkey' }]);
	});

	it('does not serve a form on PayPal without PAYPAL_WEBHOOK_ID', () => {
		const served = servedProcessors({
			PAYPAL_CLIENT_ID: 'notarealclientid',
			PAYPAL_CLIENT_SECRET: 'notarealclientsecret'
		});

		expect(served.serves).toBe(false);
		expect(served.providers).toEqual([]);
		expect(served.shortfall).toContain('PAYPAL_WEBHOOK_ID');
	});

	it('does not serve a form on Chariot without CHARIOT_WEBHOOK_SECRET', () => {
		const { CHARIOT_WEBHOOK_SECRET: _, ...keys } = CHARIOT_HELD;
		const served = servedProcessors(keys);

		expect(served.serves).toBe(false);
		expect(served.providers).toEqual([]);
		expect(served.shortfall).toContain('CHARIOT_WEBHOOK_SECRET');
	});

	it('does not serve a form on NOWPayments without NOWPAYMENTS_IPN_SECRET', () => {
		const { NOWPAYMENTS_IPN_SECRET: _, ...keys } = NOWPAYMENTS_HELD;

		expect(servedProcessors(keys).serves).toBe(false);
		expect(servedProcessors(NOWPAYMENTS_HELD).serves).toBe(true);
	});
});

describe('the sponsor', () => {
	const SPONSOR_HELD = {
		SPONSOR_API_KEY: 'spk_notarealkey',
		SPONSOR_EVENTS_SECRET: 'whsec_bm90YXJlYWxzZWNyZXQ='
	};

	it('counts a deployment holding both sponsor values as one that can charge and serve', () => {
		expect(createPaymentProviders(SPONSOR_HELD).configured).toEqual(['sponsor']);
		const served = servedProcessors(SPONSOR_HELD);
		expect(served.serves).toBe(true);
		expect(served.configured).toEqual(['sponsor']);
	});

	it.each(['SPONSOR_API_KEY', 'SPONSOR_EVENTS_SECRET'] as const)(
		'refuses the sponsor as unconfigured without %s',
		async (variable) => {
			const { [variable]: _, ...short } = SPONSOR_HELD;
			const result = await createPaymentProviders(short).for('sponsor').readSettlement('pay_1');

			expect(result.ok === false && result.reason).toBe('not_configured');
			expect(result.ok === false && result.detail).toContain(variable);
			expect(createPaymentProviders(short).configured).toEqual([]);
			expect(servedProcessors(short).serves).toBe(false);
		}
	);

	it.each(['card', 'ach', 'apple_pay', 'google_pay', 'paypal', 'venmo', 'daf'] as const)(
		'hands %s to the sponsor where it is on, whatever else is held',
		(rail) => {
			const held = { ...CONFIGURED, ...PAYPAL_CONFIGURED, ...CHARIOT_HELD, ...SPONSOR_HELD };
			expect(createPaymentProviders(held).forRail(rail).processor).toBe('sponsor');
		}
	);

	it('hands the trimmed sponsor key only where both sponsor values are set', () => {
		expect(sponsorApiKey({ ...SPONSOR_HELD, SPONSOR_API_KEY: ' spk_notarealkey\n' })).toBe(
			'spk_notarealkey'
		);
		expect(sponsorApiKey({ ...SPONSOR_HELD, SPONSOR_API_KEY: ' ' })).toBeNull();
		expect(sponsorApiKey({ SPONSOR_API_KEY: 'spk_notarealkey' })).toBeNull();
	});

	it.each([
		['a secret only', { SPONSOR_EVENTS_SECRET: SPONSOR_HELD.SPONSOR_EVENTS_SECRET }],
		['a blank secret', { ...SPONSOR_HELD, SPONSOR_EVENTS_SECRET: '  ' }],
		['a blank key and a blank secret', { SPONSOR_API_KEY: ' ', SPONSOR_EVENTS_SECRET: ' ' }],
		['an empty environment', {}],
		['no environment object', null]
	])('hands no sponsor key from %s', (_what, source) => {
		expect(sponsorApiKey(source)).toBeNull();
	});

	it('hands crypto to the sponsor too where it is on, whether or not NOWPayments is held', () => {
		const held = { ...NOWPAYMENTS_HELD, ...SPONSOR_HELD };
		expect(createPaymentProviders(held).forRail('crypto').processor).toBe('sponsor');
		expect(createPaymentProviders(SPONSOR_HELD).forRail('crypto').processor).toBe('sponsor');
	});

	it('leaves crypto on NOWPayments where the sponsor is not on', () => {
		expect(createPaymentProviders(NOWPAYMENTS_HELD).forRail('crypto').processor).toBe(
			'nowpayments'
		);
	});

	it('routes nothing to the sponsor where only one of its values is set', () => {
		const held = { ...CONFIGURED, SPONSOR_API_KEY: 'spk_notarealkey' };
		expect(createPaymentProviders(held).forRail('card').processor).toBe('stripe');
	});

	it('names no sponsor value to a deployment that has started on no processor', () => {
		const served = servedProcessors({});
		expect(served.fix).not.toContain('SPONSOR_');
		expect(served.fix).not.toContain('Better Giving');
		expect(served.shortfall).not.toContain('SPONSOR_');
	});

	it('activates the sponsor rail over a host-supplied SponsorTransport without SPONSOR_API_KEY or SPONSOR_EVENTS_SECRET', async () => {
		const calls: { url: string; headers: Headers }[] = [];
		const transportFetch: typeof globalThis.fetch = async (input, init) => {
			calls.push({ url: String(input), headers: new Headers(init?.headers) });
			return Response.json({
				id: 'pay_1',
				status: 'succeeded',
				method: 'card',
				currency: 'USD',
				amount: { gift: 5000, gift_fee_cover: 0, contribution: 0, total: 5000 },
				settled_at: '2026-12-17T00:00:00Z'
			});
		};
		const hosted = carryingSponsorTransport({}, { fetch: transportFetch, cacheKey: 'tenant-hope' });

		expect(isSponsored(hosted)).toBe(true);
		expect(sponsorApiKey(hosted)).toBeNull();
		expect(sponsorCredentials(hosted)).toEqual({
			apiKey: null,
			fetch: transportFetch,
			cacheKey: 'tenant-hope'
		});

		const providers = createPaymentProviders(hosted);
		expect(providers.configured).toEqual(['sponsor']);
		expect(providers.unset('sponsor')).toEqual([]);
		expect(providers.forRail('card').processor).toBe('sponsor');
		expect(providers.forRail('crypto').processor).toBe('sponsor');

		const served = servedProcessors(hosted);
		expect(served.serves).toBe(true);
		expect(served.configured).toEqual(['sponsor']);

		// readConfigEnv preserves the transport symbol so readiness checks recognize the hosted sponsor.
		const config = readConfigEnv(hosted);
		expect(sponsorTransport(config)).not.toBeNull();
		expect(chargingProcessors(config)).toEqual(['sponsor']);
		expect(
			setupReadiness({ password: true, profile: null, config }).find((l) => l.id === 'payments')
				?.state
		).toBe('ready');
		const profile = {
			legalName: 'Hope Water',
			taxId: '12-3456789',
			notificationEmail: 'office@hope.example'
		} as unknown as OrgProfile;
		expect(formsReadiness(profile, config)).toBeNull();

		// Partner API call routes through transportFetch with no Authorization header.
		await providers.for('sponsor').readSettlement('pay_1');
		expect(calls).toHaveLength(1);
		expect(calls[0]?.url).toBe('https://better.giving/api/partner/v1/payments/pay_1');
		expect(calls[0]?.headers.has('authorization')).toBe(false);
	});

	it('returns null from sponsorApiKey when a SponsorTransport overrides leftover sponsor secrets, and rejects forged transports', () => {
		const transportFetch: typeof globalThis.fetch = async () => new Response(null, { status: 404 });
		const hostedWithStaleKey = carryingSponsorTransport(
			{ SPONSOR_API_KEY: 'spk_stale', SPONSOR_EVENTS_SECRET: 'whsec_stale' },
			{ fetch: transportFetch }
		);
		expect(isSponsored(hostedWithStaleKey)).toBe(true);
		expect(sponsorApiKey(hostedWithStaleKey)).toBeNull();

		expect(isSponsored({})).toBe(false);
		expect(isSponsored({ SPONSOR_API_KEY: 'spk_only' })).toBe(false);
		expect(isSponsored(JSON.parse(JSON.stringify(hostedWithStaleKey)))).toBe(true);
		const hostedNoSecrets = carryingSponsorTransport({}, { fetch: transportFetch });
		expect(isSponsored(JSON.parse(JSON.stringify(hostedNoSecrets)))).toBe(false);
		expect(isSponsored({ [Symbol.for('the sponsor transport')]: { fetch: transportFetch } })).toBe(
			false
		);
	});
});
