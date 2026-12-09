import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFormConfig } from '@better-giving/form/config';
import { createDb, type Db } from '$lib/server/db/client';
import { client, first, run, stmt } from '$lib/server/db/database.testing';
import { createPaymentProviders } from '$lib/server/payments/factory';
import type { ReadinessBody } from '$lib/server/payments/provider';
import { recordReadiness } from '$lib/server/sponsor/readiness';
import { readPublishedConfig, renderableConfig } from './published-config';
import { readCachedRails } from './rail-cache';

// a hosted site's served config, composed as the config route composes it: the real factory's set,
// the rail cache and `renderableConfig`, over the sponsor's readiness as the event writer stores it.
// the form's own `readFormConfig` reads the body, so "the form draws" is proven here rather than
// assumed.

const FORM_ID = 'frm_sponsoredcfg0001';
const SPONSOR_ENV = { SPONSOR_API_KEY: 'spk_test', SPONSOR_EVENTS_SECRET: 'whsec_dGVzdA==' };
const NOWPAYMENTS = { NOWPAYMENTS_API_KEY: 'np_test', NOWPAYMENTS_OUTCOME_CURRENCY: 'usdttrc20' };

const SPONSOR = {
	legal_name: 'Sponsor Inc',
	ein: '12-3456789',
	deductibility_statement: 'Sponsor Inc is a 501(c)(3); gifts are deductible.'
};
const active = { state: 'active', offered: true };
const READY: Omit<ReadinessBody, 'revision'> = {
	sponsor: SPONSOR,
	contribution: null,
	clients: [
		{ name: 'stripe', publishable_key: 'pk_test_sponsored' },
		{
			name: 'paypal',
			publishable_key: 'paypal_client',
			sdk_url: 'https://www.paypal.com/web-sdk/v6/core'
		}
	],
	rails: {
		card: active,
		ach: { state: 'unrequested', offered: false },
		apple_pay: active,
		google_pay: active,
		paypal: active,
		venmo: active,
		daf: { state: 'pending', offered: true }
	}
};

let db: Db;
let origins = 0;

/** an origin of its own per call: the rail cache is one store for the whole file. */
const origin = () => `https://sponsored-config-${(origins += 1)}.example`;

async function store(revision: number, over: Partial<ReadinessBody> = {}) {
	await recordReadiness(
		{ db },
		{
			kind: 'availability',
			id: `evt_${revision}`,
			type: 'availability.changed',
			occurredAt: new Date(0),
			readiness: { ...READY, ...over, revision }
		}
	);
}

const USDT = {
	coin: 'usdttrc20',
	name: 'Tether USD (Tron)',
	network: 'trx',
	ticker: 'usdt',
	memoRequired: false
};

async function served(
	env: Record<string, string>,
	{ at = origin(), coins = [] as readonly (typeof USDT)[] } = {}
) {
	const processors = createPaymentProviders(env);
	return renderableConfig(
		await readPublishedConfig(
			db,
			FORM_ID,
			env,
			async () => ['one_time'],
			async () => (await readCachedRails(processors, at)).rails,
			async () => coins
		)
	);
}

beforeAll(async () => {
	db = createDb(client);
	const row = await first<{ id: string }>(
		stmt(`select id from account where is_postable = 1 and code = '4110'`)
	);
	if (!row) throw new Error('no 4110 account');
	await run(stmt('delete from form'));
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
			                   suggested_amounts, allowed_origins, created_at, updated_at)
			 values (?, 'General Fund', 'live', ?, 'USD', 500, 1000000, '[2500]', '[]', 0, 0)`,
			FORM_ID,
			row.id
		)
	);
	await run(
		stmt(`insert into org_profile (id, legal_name, tax_id, created_at, updated_at)
		 values ('default', 'Hope Foundation', '98-7654321', 0, 0)`)
	);
});

beforeEach(() => run(stmt('delete from sponsor_readiness')));
afterEach(() => vi.unstubAllGlobals());

describe('a sponsored site’s served config', () => {
	it('serves the stored clients as its providers, in a config the form reads', async () => {
		await store(1);

		const result = await served(SPONSOR_ENV);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.config.providers).toEqual([
			{ name: 'stripe', publishableKey: 'pk_test_sponsored' },
			{
				name: 'paypal',
				publishableKey: 'paypal_client',
				sdkUrl: 'https://www.paypal.com/web-sdk/v6/core'
			}
		]);
		const read = readFormConfig(JSON.parse(JSON.stringify(result.config)));
		expect(read).not.toBeNull();
		expect(read?.providers).toEqual(result.config.providers);
		expect(read?.paymentMethods).toEqual(['card', 'apple_pay', 'google_pay', 'paypal', 'venmo']);
	});

	it('offers neither a rail the sponsor has not requested nor one still pending', async () => {
		await store(1);

		const result = await served(SPONSOR_ENV);

		expect(result.ok).toBe(true);
		const methods = result.ok ? result.config.paymentMethods : [];
		expect(methods).not.toContain('ach');
		expect(methods).not.toContain('daf');
	});

	it('takes a client the form could not start on out of the providers', async () => {
		await store(1, {
			clients: [
				{ name: 'sponsor', publishable_key: 'pk_x' },
				{ name: 'paypal', publishable_key: 'p', sdk_url: 'https://evil.example/other' },
				{ name: 'chariot', publishable_key: 'connect_id' }
			],
			rails: { daf: active }
		});

		const result = await served(SPONSOR_ENV);

		expect(result.ok && result.config.providers).toEqual([
			{ name: 'chariot', publishableKey: 'connect_id' }
		]);
	});

	it('is refused where no client is stored though crypto is offered, so no form is dropped by the reader', async () => {
		await store(1, { clients: null });
		vi.stubGlobal('fetch', async () => new Response('{}', { status: 500 }));
		const env = { ...SPONSOR_ENV, ...NOWPAYMENTS };

		const result = await served(env, { coins: [USDT] });

		expect(result.ok).toBe(false);
		expect(!result.ok && result.error.message).toContain('a form can start');
	});

	it('is refused where no readiness is stored', async () => {
		const result = await served(SPONSOR_ENV);

		expect(result.ok).toBe(false);
		expect(!result.ok && result.reason).toBe('payments_not_configured');
	});

	it.each([
		['no clients', { clients: null }],
		['a client list with nothing a form could start on', { clients: [{ name: 'sponsor' }] }]
	])('is refused where the stored readiness has %s', async (_what, over) => {
		await store(1, over);

		const result = await served(SPONSOR_ENV);

		expect(!result.ok && result.reason).toBe('payments_not_configured');
		// the sentence names the missing client, which the empty-rails refusal below never does.
		expect(!result.ok && result.error.message).toContain('a form can start');
	});

	it('is refused, saying so, where the sponsor marks no way to give ready', async () => {
		await store(1, { rails: {} });

		const result = await served(SPONSOR_ENV);

		expect(result.ok).toBe(false);
		expect(!result.ok && result.error.message).toContain('Better Giving has marked none');
	});

	it('offers no rail the sponsor marks active but offered: false', async () => {
		await store(1, { rails: { ...READY.rails, venmo: { state: 'active', offered: false } } });

		const result = await served(SPONSOR_ENV);

		expect(result.ok && result.config.paymentMethods).not.toContain('venmo');
	});

	it('offers no rail whose client the readiness did not store', async () => {
		await store(1, { clients: [{ name: 'stripe', publishable_key: 'pk_test_sponsored' }] });

		const result = await served(SPONSOR_ENV);

		expect(result.ok && result.config.paymentMethods).toEqual(['card', 'apple_pay', 'google_pay']);
	});

	it('is refused where clients are stored and no rail table is', async () => {
		await store(1, { rails: null });

		const result = await served(SPONSOR_ENV);

		expect(!result.ok && result.error.message).toContain('Better Giving has marked none');
	});

	it('shows a newer readiness at once, since the stored row is read each time', async () => {
		await store(1);
		const at = origin();
		const before = await served(SPONSOR_ENV, { at });
		expect(before.ok && before.config.paymentMethods).not.toContain('daf');

		await store(2, {
			clients: [...(READY.clients ?? []), { name: 'chariot', publishable_key: 'connect_id' }],
			rails: { ...READY.rails, daf: active }
		});

		const after = await served(SPONSOR_ENV, { at });
		expect(after.ok && after.config.paymentMethods).toContain('daf');
	});

	it('adds crypto only where NOWPayments is also set up, from its own reading, and keeps nothing when it cannot be read', async () => {
		await store(1);
		const reads: string[] = [];
		vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
			reads.push(String(input));
			return new Response('{}', { status: 500 });
		});
		const without = await served(SPONSOR_ENV, { coins: [USDT] });
		expect(without.ok && without.config.paymentMethods).not.toContain('crypto');
		expect(reads).toEqual([]);

		const at = origin();
		const processors = createPaymentProviders({ ...SPONSOR_ENV, ...NOWPAYMENTS });
		const withCrypto = await served({ ...SPONSOR_ENV, ...NOWPAYMENTS }, { at, coins: [USDT] });

		expect(withCrypto.ok && withCrypto.config.paymentMethods).toEqual([
			'card',
			'apple_pay',
			'google_pay',
			'paypal',
			'venmo',
			'crypto'
		]);
		// the NOWPayments read failed, so nothing was kept and the next request asks again.
		expect(await readCachedRails(processors, at)).toMatchObject({ readable: false });
		expect(reads.length).toBeGreaterThan(0);
		expect(reads.every((url) => url.includes('nowpayments'))).toBe(true);
	});

	it('answers a sponsor-only site with no rail of its own and nothing unreadable', async () => {
		const first = await readCachedRails(createPaymentProviders(SPONSOR_ENV), origin());
		expect(first).toEqual({ rails: [], readable: true });
	});
});
