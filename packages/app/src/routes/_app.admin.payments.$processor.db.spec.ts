import { SUBSCRIBED_EVENT_TYPES as PAYPAL_EVENTS } from '@better-giving/operator/paypal/webhook-listener';
import { secretFingerprint } from '@better-giving/operator/stripe/secret-fingerprint';
import { SUBSCRIBED_EVENT_TYPES as STRIPE_EVENTS } from '@better-giving/operator/stripe/webhook-endpoint';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseContact } from '$lib/server/contacts/contact-input';
import { createDb, type Db } from '$lib/server/db/client';
import { client, first, run, stmt } from '$lib/server/db/database.testing';
import type { PostableAccountId } from '$lib/server/db/postable';
import { recordDonation } from '$lib/server/donations/record';
import type { PaymentProvider, ProcessorName, WalletDomain } from '$lib/server/payments/provider';
import { refusing } from '$lib/server/payments/provider';
import {
	ACCOUNTS_ORIGIN,
	DRAWING,
	NOWPAYMENTS_VALUES,
	nowpaymentsAccount,
	STRIPE_WEBHOOK_SECRET,
	stripeAccount
} from '$lib/server/payments/stand-in-accounts.testing';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import { deployedBindings, signInAsDeployer, signInAsMember } from '../staff-session.testing';
import * as layout from './_app';
import * as screen from './_app.admin.payments.$processor';
import type { Route } from './+types/_app.admin.payments.$processor';

// one processor's page, its server half, against a real database, through the protected layout — who
// is signed in is what every answer here turns on, and the session gate is that layout's middleware
// (../route-request.testing.ts).
//
// the processors are stood in for at the port and nowhere nearer: a route builds its own providers
// from the request's env (`createPaymentProviders` in $lib/server/payments/factory.ts), so the
// factory is wrapped and the real one delegated to. a processor left out of `stub.ports` meets its
// real adapter, which is what the cases about variables that are not set rely on.

const ORIGIN = ACCOUNTS_ORIGIN;
const PASSWORD = 'a-very-long-random-staff-password';

const stub = vi.hoisted(() => ({
	ports: {} as Partial<Record<ProcessorName, PaymentProvider>>
}));

vi.mock('$lib/server/payments/factory', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/payments/factory')>();
	return {
		...actual,
		createPaymentProviders: (platformEnv: Env) => {
			const processors = actual.createPaymentProviders(platformEnv);
			return {
				...processors,
				for: (name: ProcessorName) => stub.ports[name] ?? processors.for(name)
			};
		}
	};
});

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
		{ path: 'admin/payments/:processor', module: screen }
	]);
});

beforeEach(async () => {
	stub.ports = {};
	for (const table of ['auth_member_invitation', 'auth_session', 'auth_user']) {
		await run(stmt(`delete from ${table}`));
	}
	deployer = await signInAsDeployer(db, DEPLOYMENT);
});

const addressOf = (processor: string) => `${ORIGIN}/admin/payments/${processor}`;

function get(processor: string, cookie: string, env: Env = deployed()): Promise<Response> {
	return request(new Request(addressOf(processor), { headers: { cookie } }), { env });
}

function post(
	processor: string,
	cookie: string,
	body: FormData,
	env: Env = deployed()
): Promise<Response> {
	return request(
		new Request(addressOf(processor), {
			method: 'POST',
			headers: { cookie, origin: ORIGIN },
			body
		}),
		{ env }
	);
}

/** a body naming one of this page's two presses, neither of which states anything more. */
function bodyOf(form: string): FormData {
	const body = new FormData();
	body.set('__form_id__', form);
	return body;
}

/** a Stripe account that counts every press made on it, and answers none of the reads. */
function countingPort(pressed: string[]): PaymentProvider {
	return {
		...refusing('stripe', 'not_configured', 'no case here asks this arm'),
		async prepareRecurringGifts() {
			pressed.push('recurring');
			return { ok: true, value: { created: true } };
		},
		async registerWalletDomain(host: string) {
			pressed.push(`wallet ${host}`);
			return { ok: false, reason: 'not_configured', detail: 'no case here registers' };
		}
	};
}

describe('a member’s session', () => {
	it('gets not-found for each press, and no press reaches the processor', async () => {
		const member = await signInAsMember(db, DEPLOYMENT);
		const pressed: string[] = [];
		stub.ports.stripe = countingPort(pressed);

		const recurring = await post('stripe', member, bodyOf('payments-recurring'));
		const wallets = await post('stripe', member, bodyOf('payments-wallets'));

		expect(recurring.status).toBe(404);
		expect(wallets.status).toBe(404);
		expect(pressed).toEqual([]);
	});
});

/** a processor's page as the loader draws it for the deployer, as it crosses the wire. */
async function drawn(processor: string, env: Env = deployed()): Promise<Drawn> {
	const response = await get(processor, deployer, env);
	expect(response.status).toBe(200);
	return (await response.json()) as Drawn;
}

type Drawn = Route.ComponentProps['loaderData'];

/** a deployment holding no processor key at all, which is every fork before payments are set up. */
const NO_STRIPE = { STRIPE_SECRET_KEY: undefined, STRIPE_PUBLISHABLE_KEY: undefined };

it('names a processor whose keys are not in .env, with nothing to say about its account', async () => {
	expect(await drawn('paypal', deployed(NO_STRIPE))).toEqual({
		processor: 'paypal',
		label: 'PayPal',
		card: null
	});
});

it('answers an address no processor has with not-found', async () => {
	expect((await get('square', deployer)).status).toBe(404);
});

/** the deployment with its signing secret, which every case about a working Stripe holds. */
const STRIPE_SET = deployed({ STRIPE_WEBHOOK_SECRET });

/** what the page says of a processor that is set up. */
async function cardOf(processor: ProcessorName, env: Env = STRIPE_SET) {
	const { card } = await drawn(processor, env);
	if (card === null) throw new Error(`the page read ${processor} as not set up`);
	return card;
}

describe('a deployment set up on Stripe', () => {
	it('draws where the account stands', async () => {
		stub.ports.stripe = await stripeAccount();

		const stripe = await cardOf('stripe');

		expect(stripe.label).toBe('Stripe');
		expect(stripe.unreadable).toBeNull();
		expect(stripe.rails?.map((row) => [row.rail, row.standing])).toEqual([
			['card', 'approved'],
			['ach', 'never_requested'],
			['apple_pay', 'approved'],
			['google_pay', 'approved']
		]);
		expect(stripe.wallets).toBe('everywhere');
		expect(stripe.notices).toBe('working');
		expect(stripe.recurring).toBe('ready');
	});

	/**
	 * the signing secret's standing is computed from a digest that stays on the server
	 * (`packages/operator/src/stripe/secret-fingerprint.ts`), so neither credential, whole or cut,
	 * reaches the page.
	 */
	it('carries neither Stripe credential in its answer', async () => {
		const secretKey = 'sk_live_51SomethingSecretAndLong';
		stub.ports.stripe = await stripeAccount();

		const response = await get(
			'stripe',
			deployer,
			deployed({ STRIPE_SECRET_KEY: secretKey, STRIPE_WEBHOOK_SECRET })
		);
		const said = await response.text();

		expect(response.status).toBe(200);
		expect((JSON.parse(said) as Drawn).card?.processor).toBe('stripe');
		expect(said).not.toContain(secretKey);
		expect(said).not.toContain(STRIPE_WEBHOOK_SECRET);
		expect(said).not.toContain('sk_live');
		expect(said).not.toContain('whsec_');
	});
});

describe('whether payment notices reach this deployment', () => {
	it('is unset where the signing secret is not in .env, whatever the account holds', async () => {
		stub.ports.stripe = await stripeAccount();

		expect((await cardOf('stripe', deployed())).notices).toBe('unset');
	});

	it('is failing where the endpoint at this address is switched off', async () => {
		stub.ports.stripe = await stripeAccount({ endpoint: { enabled: false } });

		expect((await cardOf('stripe')).notices).toBe('failing');
	});

	it('is failing where the endpoint is short of an event', async () => {
		stub.ports.stripe = await stripeAccount({
			endpoint: { eventTypes: STRIPE_EVENTS.slice(1) }
		});

		expect((await cardOf('stripe')).notices).toBe('failing');
	});

	it('is failing where the account holds no endpoint at this address', async () => {
		stub.ports.stripe = await stripeAccount({ endpoint: null });

		expect((await cardOf('stripe')).notices).toBe('failing');
	});

	it('is working where the endpoint is at the pinned address and the page is opened at another', async () => {
		stub.ports.stripe = await stripeAccount();

		const response = await request(
			new Request('https://other.example/admin/payments/stripe', {
				headers: { cookie: deployer }
			}),
			{ env: deployed({ STRIPE_WEBHOOK_SECRET, BETTER_AUTH_URL: ORIGIN }) }
		);

		expect(((await response.json()) as Drawn).card?.notices).toBe('working');
	});

	it('is failing where the endpoint was created with another secret', async () => {
		stub.ports.stripe = await stripeAccount({
			endpoint: { stamp: await secretFingerprint('whsec_AnotherEndpointsSecret') }
		});

		expect((await cardOf('stripe')).notices).toBe('failing');
	});

	it('is working where the endpoint carries no stamp to compare against', async () => {
		// an endpoint registered in the dashboard was never stamped, and a deployment on one works.
		stub.ports.stripe = await stripeAccount({ endpoint: { stamp: null } });

		expect((await cardOf('stripe')).notices).toBe('working');
	});

	it('says whether the account lists an endpoint here, which a repair keeps', async () => {
		stub.ports.stripe = await stripeAccount();
		expect((await cardOf('stripe', deployed())).endpointListed).toBe(true);

		stub.ports.stripe = await stripeAccount({ endpoint: null });
		expect((await cardOf('stripe', deployed())).endpointListed).toBe(false);
	});
});

describe('a Stripe account this deployment could not read', () => {
	const REFUSED = {
		ok: false,
		reason: 'not_configured',
		detail: 'Stripe refused STRIPE_SECRET_KEY.'
	} as const;

	it('keeps the page up and says which reads it lost', async () => {
		stub.ports.stripe = await stripeAccount({
			rails: REFUSED,
			domains: REFUSED,
			endpoints: REFUSED,
			recurring: REFUSED
		});

		const stripe = await cardOf('stripe');

		expect(stripe.unreadable).toEqual({
			says: [
				'which ways of paying it can take',
				'which sites draw wallet buttons',
				'whether Stripe is telling it when a gift is paid',
				'whether recurring gifts are set up'
			],
			detail: 'The account’s own approvals could not be read. Stripe refused STRIPE_SECRET_KEY.',
			docSection: 'stripe'
		});
		expect([stripe.rails, stripe.wallets, stripe.notices, stripe.recurring]).toEqual([
			null,
			null,
			null,
			null
		]);
	});

	it('says only the read it lost, and draws the rest of the page', async () => {
		stub.ports.stripe = await stripeAccount({ recurring: REFUSED });

		const stripe = await cardOf('stripe');

		expect(stripe.unreadable).toEqual({
			says: ['whether recurring gifts are set up'],
			detail: 'Stripe refused STRIPE_SECRET_KEY.',
			docSection: 'stripe'
		});
		expect(stripe.notices).toBe('working');
	});
});

describe('a deployment set up on a processor that publishes no per-rail approval', () => {
	const PAYPAL_VALUES = {
		PAYPAL_CLIENT_ID: 'notarealclientid',
		PAYPAL_CLIENT_SECRET: 'notarealclientsecret'
	};
	/** the id PayPal minted for the listener registered at this deployment's address. */
	const LISTENER_ID = '7YN47048TX2895013';

	/** PayPal's two rails, asserted the way the adapter asserts them, and the one listener. */
	function paypalAccount(venmo: 'active' | 'inactive' = 'active'): PaymentProvider {
		return {
			...refusing('paypal', 'not_configured', 'no case here asks this arm'),
			readAccountChargeability: async () => ({
				ok: true,
				value: { chargesEnabled: true, rails: { paypal: 'active', venmo } }
			}),
			readRailSwitchboard: async () => ({
				ok: true,
				value: {
					paypal: { offered: true, switchedOn: true },
					venmo: { offered: venmo === 'active', switchedOn: true }
				}
			}),
			listWebhookEndpoints: async () => ({
				ok: true,
				value: {
					endpoints: [
						{
							id: LISTENER_ID,
							url: `${ORIGIN}/api/paypal/webhook`,
							enabled: true,
							eventTypes: [...PAYPAL_EVENTS],
							apiVersion: null,
							verificationStamp: LISTENER_ID
						}
					],
					requiredEventTypes: PAYPAL_EVENTS
				}
			}),
			listWalletDomains: async () => ({
				ok: false,
				reason: 'unsupported',
				detail: 'PayPal registers no hostname for wallets.'
			}),
			readRecurringGiftProvision: async () => ({ ok: true, value: 'absent' })
		};
	}

	const PAYPAL_ONLY = deployed({ ...NO_STRIPE, ...PAYPAL_VALUES, PAYPAL_WEBHOOK_ID: LISTENER_ID });

	beforeEach(() => {
		stub.ports.paypal = paypalAccount();
	});

	it('draws no ledger where every rail is approved on the keys alone', async () => {
		// an approval here is the keys authenticating, so a tick per rail would say a rail works
		// that nothing has read ($lib/server/payments/rail-evidence.ts).
		const paypal = await cardOf('paypal', PAYPAL_ONLY);

		expect(paypal.rails).toBeNull();
		expect(paypal.wallets).toBeNull();
	});

	it('draws the rail that is short of approval, with the deployment’s sentence about it', async () => {
		stub.ports.paypal = paypalAccount('inactive');

		const rails = (await cardOf('paypal', PAYPAL_ONLY)).rails ?? [];

		expect(rails.map((row) => [row.rail, row.standing])).toEqual([['venmo', 'not_approved']]);
		expect(rails[0]?.note).toMatch(/PayPal/);
	});

	it('reads the listener this deployment holds the id of as working, and another’s as failing', async () => {
		expect((await cardOf('paypal', PAYPAL_ONLY)).notices).toBe('working');
		expect(
			(
				await cardOf(
					'paypal',
					deployed({ ...NO_STRIPE, ...PAYPAL_VALUES, PAYPAL_WEBHOOK_ID: 'WH-OTHER' })
				)
			).notices
		).toBe('failing');
	});

	it('reads repeating gifts on its own account', async () => {
		expect((await cardOf('paypal', PAYPAL_ONLY)).recurring).toBe('absent');
	});

	it('reads the charity rate off .env, as the fee quote does', async () => {
		expect((await cardOf('paypal', PAYPAL_ONLY)).charityRate).toBe(false);
		expect(
			(
				await cardOf(
					'paypal',
					deployed({ ...NO_STRIPE, ...PAYPAL_VALUES, PAYPAL_CHARITY_RATE_APPROVED: 'True' })
				)
			).charityRate
		).toBe(true);
	});

	it('says nothing about a charity rate on a processor that has none', async () => {
		stub.ports.stripe = await stripeAccount();

		expect((await cardOf('stripe')).charityRate).toBeNull();
	});
});

describe('a deployment set up on NOWPayments', () => {
	const NOWPAYMENTS_ONLY = deployed({ ...NO_STRIPE, ...NOWPAYMENTS_VALUES });

	beforeEach(() => {
		stub.ports.nowpayments = nowpaymentsAccount();
	});

	const IPN_SET = deployed({
		...NO_STRIPE,
		...NOWPAYMENTS_VALUES,
		NOWPAYMENTS_IPN_SECRET: 'notarealipn'
	});

	/**
	 * a crypto gift whose posting landed `minutesAfter` its payment was minted — sooner than half an
	 * hour only an IPN can post it ($lib/server/donations/pending-crypto-read.ts).
	 */
	async function settledCryptoGift(minutesAfter: number): Promise<void> {
		const revenue = await first<{ id: string }>(
			stmt(`select id from account where is_postable = 1 and code = '4110'`)
		);
		if (!revenue) throw new Error('no 4110 account in migrations/0000_initial_schema.sql');
		await run(
			stmt(
				`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
			                   suggested_amounts, allowed_origins, created_at, updated_at)
			 values ('frm_paymentscrypto1', 'General Fund', 'live', ?, 'USD', 500, 1000000, '[]', '[]', 0, 0)`,
				revenue.id
			)
		);
		const donor = parseContact({
			kind: 'individual',
			first_name: 'Ada',
			last_name: 'Okafor',
			primary_email: 'ada@example.org'
		});
		if (!donor.ok) throw new Error('the fixture donor did not parse');
		const minted = Date.parse('2026-10-01T12:00:00.000Z');
		const recorded = await recordDonation(db, {
			donationId: crypto.randomUUID(),
			donor: donor.value,
			donorAddress: null,
			formId: 'frm_paymentscrypto1',
			origin: 'https://acme.org',
			currency: 'USD',
			processor: 'nowpayments',
			totalMinor: 2_500,
			feeMinor: 0,
			lines: [
				{ label: 'Donation', revenueAccountId: revenue.id as PostableAccountId, amountMinor: 2_500 }
			],
			method: 'crypto',
			providerTxnId: '5745459419',
			deposit: { coin: 'xrp', network: 'xrp', validUntil: new Date(minted + 20 * 60_000) },
			occurredAt: new Date(minted),
			consentedToContact: false,
			note: undefined,
			benefit: null,
			tribute: null,
			programId: null
		});
		if (!recorded.ok) throw new Error(`the fixture gift was not recorded: ${recorded.detail}`);
		const { paymentId } = recorded.value;
		await run(stmt('update payment set created_at = ? where id = ?', minted, paymentId));
		await run(
			stmt(
				`insert into entry_group (id, source_type, source_id, currency, occurred_at, created_at)
			 values (?, 'payment', ?, 'USD', ?, ?)`,
				crypto.randomUUID(),
				paymentId,
				minted,
				minted + minutesAfter * 60_000
			)
		);
	}

	beforeEach(async () => {
		for (const table of [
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
	});

	it('reads notices as unset where the IPN secret is not in .env', async () => {
		expect((await cardOf('nowpayments', NOWPAYMENTS_ONLY)).notices).toBe('unset');
	});

	it('reads a set IPN secret as unconfirmed until a notice has settled a gift here', async () => {
		await settledCryptoGift(45);

		expect((await cardOf('nowpayments', IPN_SET)).notices).toBe('unconfirmed');
	});

	it('reads a set IPN secret as working once a notice has settled a gift here', async () => {
		await settledCryptoGift(5);

		expect((await cardOf('nowpayments', IPN_SET)).notices).toBe('working');
	});

	it('draws no ledger, no wallet buttons and no repeating gifts where the account has a coin', async () => {
		const card = await cardOf('nowpayments', NOWPAYMENTS_ONLY);

		expect([card.rails, card.wallets, card.recurring, card.unreadable]).toEqual([
			null,
			null,
			null,
			null
		]);
	});

	it('says it could not read the account where the key is refused', async () => {
		stub.ports.nowpayments = nowpaymentsAccount({
			ok: false,
			reason: 'not_configured',
			detail: 'NOWPayments rejected this site’s API key.'
		});

		const card = await cardOf('nowpayments', NOWPAYMENTS_ONLY);

		expect(card.unreadable).toEqual({
			says: ['which ways of paying it can take'],
			detail:
				'The account’s own approvals could not be read. NOWPayments rejected this site’s API key.',
			docSection: 'nowpayments'
		});
	});

	it('carries no NOWPayments credential in its answer', async () => {
		const said = await (
			await get(
				'nowpayments',
				deployer,
				deployed({ ...NOWPAYMENTS_VALUES, NOWPAYMENTS_IPN_SECRET: 'notarealipnsecret' })
			)
		).text();

		expect(said).not.toContain(NOWPAYMENTS_VALUES.NOWPAYMENTS_API_KEY);
		expect(said).not.toContain('notarealipnsecret');
	});
});

describe('a deployment set up on Chariot', () => {
	const CHARIOT_VALUES = { CHARIOT_API_KEY: 'notarealchariotkey', CHARIOT_CONNECT_ID: 'connect_1' };
	const CHARIOT_SECRET = 'notarealchariotsecret';

	/** a Chariot account holding the subscription at this address, or none. */
	function chariotAccount(subscribed: boolean): PaymentProvider {
		return {
			...refusing('chariot', 'not_configured', 'no case here asks this arm'),
			readAccountChargeability: async () => ({
				ok: true,
				value: { chargesEnabled: true, rails: { daf: 'active' } }
			}),
			readRailSwitchboard: async () => ({
				ok: true,
				value: { daf: { offered: true, switchedOn: true } }
			}),
			listWebhookEndpoints: async () => ({
				ok: true,
				value: {
					endpoints: subscribed
						? [
								{
									id: 'sub_1',
									url: `${ORIGIN}/api/chariot/webhook`,
									enabled: true,
									eventTypes: ['grant.updated'],
									apiVersion: null,
									verificationStamp: await secretFingerprint(CHARIOT_SECRET)
								}
							]
						: [],
					requiredEventTypes: ['grant.updated']
				}
			}),
			listWalletDomains: async () => ({ ok: false, reason: 'unsupported', detail: 'none' })
		};
	}

	const CHARIOT_ONLY = deployed({
		...NO_STRIPE,
		...CHARIOT_VALUES,
		CHARIOT_WEBHOOK_SECRET: CHARIOT_SECRET
	});

	it('reads the subscription at this address as working, and none there as failing', async () => {
		stub.ports.chariot = chariotAccount(true);
		expect((await cardOf('chariot', CHARIOT_ONLY)).notices).toBe('working');

		stub.ports.chariot = chariotAccount(false);
		expect((await cardOf('chariot', CHARIOT_ONLY)).notices).toBe('failing');
	});

	it('reads notices as unset where the secret is not in .env', async () => {
		stub.ports.chariot = chariotAccount(true);

		const card = await cardOf('chariot', deployed({ ...NO_STRIPE, ...CHARIOT_VALUES }));

		expect(card.notices).toBe('unset');
	});

	it('draws no ledger and no repeating gifts, since a grant is one gift', async () => {
		stub.ports.chariot = chariotAccount(true);

		const card = await cardOf('chariot', CHARIOT_ONLY);

		expect([card.rails, card.recurring]).toEqual([null, null]);
	});

	it('carries no Chariot credential in its answer', async () => {
		stub.ports.chariot = chariotAccount(true);

		const said = await (await get('chariot', deployer, CHARIOT_ONLY)).text();

		expect(said).not.toContain(CHARIOT_VALUES.CHARIOT_API_KEY);
		expect(said).not.toContain(CHARIOT_SECRET);
	});
});

/** a form ticked on `origins`: the wallet buttons are owed on every site any form is on. */
function putFormOn(id: string, origins: string[]): Promise<unknown> {
	return run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
			                   suggested_amounts, allowed_origins, created_at, updated_at)
			 values (?, 'Events', 'draft',
			         (select id from account where is_postable = 1 and code = '4110'),
			         'USD', 500, 1000000, '[]', ?, 0, 0)`,
			id,
			JSON.stringify(origins)
		)
	);
}

/** the forms `putFormOn` made, so a case's sites end with it. */
function clearFormsOn(): Promise<unknown> {
	return run(stmt(`delete from form where id like 'frm_paysites%'`));
}

describe('where the wallet buttons are drawn', () => {
	afterEach(clearFormsOn);

	it('is everywhere where this address and every form’s site are registered and drawing them', async () => {
		await putFormOn('frm_paysites00000001', ['https://www.hope.example']);
		stub.ports.stripe = await stripeAccount({
			domains: {
				ok: true,
				value: [
					{ host: 'give.example', enabled: true, wallets: DRAWING },
					{ host: 'www.hope.example', enabled: true, wallets: DRAWING }
				]
			}
		});

		expect((await cardOf('stripe')).wallets).toBe('everywhere');
	});

	it('is not everywhere where a form’s site is not registered', async () => {
		await putFormOn('frm_paysites00000001', ['https://www.hope.example']);
		stub.ports.stripe = await stripeAccount();

		expect((await cardOf('stripe')).wallets).toBe('not_everywhere');
	});

	it('is not everywhere where a registration is switched off', async () => {
		stub.ports.stripe = await stripeAccount({
			domains: { ok: true, value: [{ host: 'give.example', enabled: false, wallets: DRAWING }] }
		});

		expect((await cardOf('stripe')).wallets).toBe('not_everywhere');
	});

	it.each(['apple_pay', 'google_pay'] as const)(
		'is not everywhere where %s alone is inactive on a registered site',
		async (wallet) => {
			stub.ports.stripe = await stripeAccount({
				domains: {
					ok: true,
					value: [
						{
							host: 'give.example',
							enabled: true,
							wallets: { ...DRAWING, [wallet]: { state: 'inactive', detail: 'Not yet.' } }
						}
					]
				}
			});

			expect((await cardOf('stripe')).wallets).toBe('not_everywhere');
		}
	);
});

describe('Set up recurring gifts', () => {
	/** a Stripe account whose repeating-gift press answers `prepare`, recording each press. */
	async function recurringAccount(
		prepare: Awaited<ReturnType<PaymentProvider['prepareRecurringGifts']>>,
		pressed: string[]
	): Promise<PaymentProvider> {
		return {
			...(await stripeAccount({ recurring: { ok: true, value: 'absent' } })),
			async prepareRecurringGifts() {
				pressed.push('stripe');
				return prepare;
			}
		};
	}

	it('sets the item up on the account whose page it is, and says so', async () => {
		const pressed: string[] = [];
		stub.ports.stripe = await recurringAccount({ ok: true, value: { created: true } }, pressed);

		const response = await post('stripe', deployer, bodyOf('payments-recurring'), STRIPE_SET);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			recurring: { label: 'Stripe', outcome: 'set_up', detail: null }
		});
		expect(pressed).toEqual(['stripe']);
	});

	it('says the account already had it, where it did', async () => {
		stub.ports.stripe = await recurringAccount({ ok: true, value: { created: false } }, []);

		const response = await post('stripe', deployer, bodyOf('payments-recurring'), STRIPE_SET);

		expect(((await response.json()) as { recurring: { outcome: string } }).recurring.outcome).toBe(
			'already_set_up'
		);
	});

	it('answers a refusal from the processor with its own sentence, and adds docSection when not configured', async () => {
		stub.ports.stripe = await recurringAccount(
			{ ok: false, reason: 'invalid_request', detail: 'Stripe holds an archived product.' },
			[]
		);

		const response = await post('stripe', deployer, bodyOf('payments-recurring'), STRIPE_SET);

		expect(response.status).toBe(500);
		expect(((await response.json()) as { recurring: unknown }).recurring).toEqual({
			label: 'Stripe',
			outcome: 'failed',
			detail: 'Stripe holds an archived product.'
		});

		stub.ports.stripe = await recurringAccount(
			{ ok: false, reason: 'not_configured', detail: 'Stripe rejected this site’s credentials.' },
			[]
		);

		const unconfigured = await post('stripe', deployer, bodyOf('payments-recurring'), STRIPE_SET);

		expect(unconfigured.status).toBe(500);
		expect(((await unconfigured.json()) as { recurring: unknown }).recurring).toEqual({
			label: 'Stripe',
			outcome: 'failed',
			detail: 'Stripe rejected this site’s credentials.',
			docSection: 'stripe'
		});
	});

	it('answers a press on a processor that takes no repeating gifts with not-found, having pressed nothing', async () => {
		const pressed: string[] = [];
		stub.ports.stripe = await recurringAccount({ ok: true, value: { created: true } }, pressed);

		const response = await post('chariot', deployer, bodyOf('payments-recurring'));

		expect(response.status).toBe(404);
		expect(pressed).toEqual([]);
	});
});

describe('Register all sites', () => {
	afterEach(clearFormsOn);

	/** a Stripe account holding `held`, recording every hostname it is asked to register. */
	async function walletAccount(
		held: readonly WalletDomain[],
		registered: string[],
		refuse: string | null = null
	): Promise<PaymentProvider> {
		return {
			...(await stripeAccount({ domains: { ok: true, value: held } })),
			async registerWalletDomain(host: string) {
				registered.push(host);
				if (refuse === host) {
					return { ok: false, reason: 'invalid_request', detail: `Stripe refused ${host}.` };
				}
				return { ok: true, value: { host, enabled: true, wallets: DRAWING } };
			}
		};
	}

	it('registers this address and every form’s site the account does not hold, once each', async () => {
		await putFormOn('frm_paysites00000001', ['https://www.hope.example', ORIGIN]);
		await putFormOn('frm_paysites00000002', ['https://hope.example:8443']);
		const registered: string[] = [];
		stub.ports.stripe = await walletAccount([], registered);

		const response = await post('stripe', deployer, bodyOf('payments-wallets'), STRIPE_SET);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ wallets: { state: 'levelled', failed: [] } });
		expect(registered).toEqual(['give.example', 'hope.example', 'www.hope.example']);
	});

	it('reads and registers the pinned address, whichever host the screen is opened at', async () => {
		const env = deployed({ STRIPE_WEBHOOK_SECRET, BETTER_AUTH_URL: 'https://donate.hope.example' });
		stub.ports.stripe = await stripeAccount({
			domains: { ok: true, value: [{ host: 'give.example', enabled: true, wallets: DRAWING }] }
		});
		expect((await cardOf('stripe', env)).wallets).toBe('not_everywhere');

		const registered: string[] = [];
		stub.ports.stripe = await walletAccount([], registered);
		await post('stripe', deployer, bodyOf('payments-wallets'), env);

		expect(registered).toEqual(['donate.hope.example']);
	});

	it('leaves alone a site already registered and drawing everything', async () => {
		await putFormOn('frm_paysites00000001', ['https://www.hope.example']);
		const registered: string[] = [];
		stub.ports.stripe = await walletAccount(
			[{ host: 'give.example', enabled: true, wallets: DRAWING }],
			registered
		);

		await post('stripe', deployer, bodyOf('payments-wallets'), STRIPE_SET);

		expect(registered).toEqual(['www.hope.example']);
	});

	it('names each site it could not register, with the processor’s sentence, and registers the rest', async () => {
		await putFormOn('frm_paysites00000001', ['https://www.hope.example']);
		const registered: string[] = [];
		stub.ports.stripe = await walletAccount([], registered, 'give.example');

		const response = await post('stripe', deployer, bodyOf('payments-wallets'), STRIPE_SET);

		expect(response.status).toBe(200);
		expect(registered).toEqual(['give.example', 'www.hope.example']);
		expect(((await response.json()) as { wallets: { failed: unknown } }).wallets.failed).toEqual([
			{ host: 'give.example', detail: 'Stripe refused give.example.' }
		]);

		stub.ports.stripe = {
			...(await stripeAccount({ domains: { ok: true, value: [] } })),
			registerWalletDomain: async () => ({
				ok: false,
				reason: 'not_configured',
				detail: 'Stripe rejected this site’s credentials.'
			})
		};
		const unconfigured = await post('stripe', deployer, bodyOf('payments-wallets'), STRIPE_SET);
		expect(
			((await unconfigured.json()) as { wallets: { failed: unknown } }).wallets.failed
		).toEqual([
			{
				host: 'give.example',
				detail: 'Stripe rejected this site’s credentials.',
				docSection: 'stripe'
			},
			{
				host: 'www.hope.example',
				detail: 'Stripe rejected this site’s credentials.',
				docSection: 'stripe'
			}
		]);
	});

	it('registers nothing and says why where the account could not be read', async () => {
		const registered: string[] = [];
		stub.ports.stripe = {
			...(await walletAccount([], registered)),
			listWalletDomains: async () => ({
				ok: false,
				reason: 'not_configured',
				detail: 'Stripe refused STRIPE_SECRET_KEY.'
			})
		};

		const response = await post('stripe', deployer, bodyOf('payments-wallets'), STRIPE_SET);

		expect(response.status).toBe(500);
		expect(((await response.json()) as { wallets: unknown }).wallets).toEqual({
			state: 'unreadable',
			detail: 'Stripe refused STRIPE_SECRET_KEY.',
			docSection: 'stripe'
		});
		expect(registered).toEqual([]);
	});
});
