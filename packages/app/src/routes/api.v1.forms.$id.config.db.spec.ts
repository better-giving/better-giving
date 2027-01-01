import type { Client } from '@libsql/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfigCache, ConfigCacheEntry } from '$lib/server/api/config-cache';
import { CLIENT_IP_HEADER } from '$lib/server/runtime/client-ip';
import { edgeCache } from '$lib/server/edge-cache.testing';
import { defaultCampaign } from '$lib/page/defaults';
import { createDb } from '$lib/server/db/client';
import { campaignOwning } from '$lib/server/pages/page-row.testing';
import { noteGift } from '$lib/server/pages/settled-gifts.testing';
import { mountRoutes } from '../route-request.testing';
import * as config from './api.v1.forms.$id.config';
import * as surface from './api.v1';
import { client, first, run, stmt } from '$lib/server/db/database.testing';
import { createDeferredWork } from '$lib/server/runtime/deferred';
import type { RateLimitAnswer } from '$lib/server/runtime/rate-limiter';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';

/** the deploy-time values a request reads, with none set and the spec limiters. */
const env = readEnv({}, specRateLimiters());

// a db spec because every answer this route gives is decided from a row, the CORS headers
// included — `allowed_origins` is a column, so a case that stood in for it would be proving the
// stand-in (CLAUDE.md).
//
// what is under test is the endpoint's own two decisions and nothing else. which refusal a form
// produces is `published-config.spec.ts`'s, against values; what is here is the status each one
// answers with and who is allowed to read it, because those are the parts a browser on a site
// nobody here can see is held to.
//
// the route is driven through react router rather than by calling its `loader` — ../route-request.testing.ts
// is where that is argued, and the short of it is that the limit on this surface is a `middleware`
// on the layout above: a spec that called the loader would be a spec for an unmetered endpoint.
// the chain below is the two files react router nests (../routes.spec.ts holds that nesting), and
// mounting the layout is also what makes every case here pay the meter — which is why each request
// arrives from an address of its own.

/** the api surface and the endpoint on it, outermost first, as ../routes.ts nests them. */
const surfaceRoutes = mountRoutes([
	{ path: 'api/v1', module: surface },
	{ path: 'forms/:id/config', module: config }
]);

/** the form these cases read, written by this file: no migration seeds one. */
const FORM_ID = 'frm_configendpoint1';

/** the one site the form names. */
const ALLOWED = 'https://acme.org';

/**
 * this deployment's own origin, which is the host every request in this file is made to.
 *
 * no form names it and none can: the donation page it serves is not a site anyone ticks in /admin,
 * so a case that put it in `allowed_origins` would be proving the column rather than the reading off
 * the request.
 */
const OWN = 'https://give.example.workers.dev';

/** a deployment whose Stripe pair is set and agrees, so the env is never what refuses. */
const STRIPE = {
	STRIPE_SECRET_KEY: 'sk_test_abc',
	STRIPE_PUBLISHABLE_KEY: 'pk_test_abc',
	STRIPE_WEBHOOK_SECRET: 'whsec_abc'
};

let revenueAccountId: string;

beforeAll(async () => {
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
	// children first: the gift the goal counts names the form it was given through.
	for (const table of [
		'ledger_entry',
		'entry_group',
		'line_item',
		'payment',
		'gift_match',
		'donation'
	])
		await run(stmt(`delete from ${table}`));
	await run(stmt('delete from page'));
	await run(stmt('delete from form'));
	await run(stmt('delete from org_profile'));
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
		                   suggested_amounts, allowed_origins,
		                   created_at, updated_at)
		 values (?, 'General Fund', 'live', ?, 'USD', 500, 1000000, '[2500,5000]', ?, 0, 0)`,
			FORM_ID,
			revenueAccountId,
			JSON.stringify([ALLOWED])
		)
	);
	await run(
		stmt(`insert into org_profile (id, legal_name, tax_id, deductibility_statement,
		                          created_at, updated_at)
		 values ('default', 'Hope Foundation', '12-3456789',
		         'No goods or services were provided in exchange for this gift.', 0, 0)`)
	);
	await warmCadences();
});

/**
 * a caller nobody else in this file shares a bucket with.
 *
 * the meter on the layout charges every request that reaches this endpoint, the preflight
 * included, and the spec bucket is three ($lib/server/api/rate-limit.ts keys on the caller's
 * address, `SPEC_RATE_LIMITS` in $lib/server/runtime/rate-limiter.testing.ts sets the size). so each request here arrives from an
 * address of its own and no case can go green by being refused — which is the failure the retired
 * hook's spec named too, and the one that reads as a passing test.
 *
 * documentation range, and each address is used once and never reused.
 */
let addresses = 0;
function nextAddress(): string {
	addresses += 1;
	return `203.0.113.${addresses % 250}`;
}

/**
 * the spec env with the deploy-time values a case wants set.
 *
 * the spec env declares no Stripe variable at all, so the deployment that holds no keys is the spec
 * env unchanged.
 */
function envWith(values: Record<string, string>): Env {
	return { ...env, ...values } as Env;
}

/**
 * the address the served cadences are kept under, which every case here writes before it reads.
 *
 * how often a gift may repeat comes off this deployment's processor account, and this endpoint
 * reaches it through the edge cache (`$lib/server/forms/cadence-cache.ts`). warming that cache is
 * what keeps every case below off the network: a cold one would send the endpoint to Stripe with the
 * fixture key above, which is a case that passes or fails on somebody else's uptime — the same
 * reason the quote path takes its port as a dependency.
 *
 * it is also a claim rather than only a fixture: what this endpoint serves is what the cache held.
 */
const CADENCE_KEY = new Request('https://give.example.workers.dev/__recurring-cadences');
const CACHED_CADENCES = ['one_time', 'yearly'];

const edge = edgeCache();

/**
 * where the served rail list is kept, for the one case that puts this route in front of an account
 * approved for nothing.
 *
 * not warmed in `beforeEach` beside the cadences: every other case wants the ordinary reading, and
 * the ordinary reading is what a cold entry produces here — the provider is built from an env
 * whose key reaches nothing, so `offeredRails` in `$lib/server/forms/offered-rails.ts` answers
 * the unreadable arm with the deployment's list whole.
 */
const RAIL_KEY = new Request('https://give.example.workers.dev/__offered-rails');

async function warmCadences(): Promise<void> {
	await edge.put(
		CADENCE_KEY,
		new Response(JSON.stringify(CACHED_CADENCES), {
			headers: { 'content-type': 'application/json', 'cache-control': 'max-age=300' }
		})
	);
}

/** the read a browser makes, with or without an `Origin` header. */
function get(
	id = FORM_ID,
	origin: string | null = ALLOWED,
	vars: Record<string, string> = STRIPE
): Promise<Response> {
	const headers = new Headers({ accept: 'application/json', [CLIENT_IP_HEADER]: nextAddress() });
	if (origin !== null) headers.set('origin', origin);
	const request = new Request(`https://give.example.workers.dev/api/v1/forms/${id}/config`, {
		headers
	});
	return surfaceRoutes(request, { env: envWith(vars) });
}

/** the preflight a browser sends before a request it is not allowed to send outright. */
function preflight(
	id = FORM_ID,
	origin: string | null = ALLOWED,
	vars: Record<string, string> = STRIPE
): Promise<Response> {
	const headers = new Headers({
		'access-control-request-method': 'GET',
		[CLIENT_IP_HEADER]: nextAddress()
	});
	if (origin !== null) headers.set('origin', origin);
	const request = new Request(`https://give.example.workers.dev/api/v1/forms/${id}/config`, {
		method: 'OPTIONS',
		headers
	});
	return surfaceRoutes(request, { env: envWith(vars) });
}

/** labels, a goal, a landing page and a colour on the fixture form. */
const ask = () =>
	run(
		stmt(
			`update form set amount_labels = ?, goal_minor = 500000,
			                 landing_url = 'https://acme.org/thank-you',
			                 brand_colour = '#ff5a1f' where id = ?`,
			JSON.stringify([{ amountMinor: 5000, label: 'Feeds a family for a week' }]),
			FORM_ID
		)
	);

describe('GET /api/v1/forms/:id/config', () => {
	it('serves the form’s config to a site the form names', async () => {
		const response = await get();
		expect(response.status).toBe(200);
		expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		expect(await response.json()).toMatchObject({
			formId: FORM_ID,
			currencies: [{ code: 'USD' }],
			minAmountMinor: 500,
			orgLegalName: 'Hope Foundation',
			// what the cache held, which the row seeded above does not agree with: this endpoint is
			// what assembles the cadence read and hands it the origin the request arrived on, so a
			// served list matching the column instead would mean it was never asked.
			frequencies: CACHED_CADENCES
		});
	});

	/**
	 * curl, a server-side fetch, an agent reading this deployment. there is nothing to echo and
	 * nothing to withhold: CORS governs what a browser lets a page read, and a caller that sent
	 * no `Origin` is not a page.
	 */
	it('serves a caller that sent no Origin, and echoes nothing back', async () => {
		const response = await get(FORM_ID, null);
		expect(response.status).toBe(200);
		expect(response.headers.has('access-control-allow-origin')).toBe(false);
		expect(await response.json()).toMatchObject({ formId: FORM_ID });
	});

	/**
	 * the answer is the same one; only the browser's permission to read it changes.
	 *
	 * `Origin` is an attribution signal and never an authorization control (CLAUDE.md), so a site
	 * the form does not name is refused by the missing header rather than by a status — anything
	 * else would be this endpoint claiming to authorize on a value the caller writes.
	 */
	it.each([
		{ what: 'another site', origin: 'https://not-acme.example' },
		// the same host over http is a different origin, and the form named the https one.
		{ what: 'the named site over http', origin: 'http://acme.org' },
		// nothing is normalised at this end: a stored entry is already the origin a browser sends,
		// normalised on the way in (`readOriginList` in `@better-giving/operator/origins`), so the
		// compare here is literal and a near miss in the header is a miss.
		{ what: 'a near miss on the named site', origin: 'https://acme.org/' }
	])('answers $what, without letting its page read it', async ({ origin }) => {
		const response = await get(FORM_ID, origin);
		expect(response.status).toBe(200);
		expect(response.headers.has('access-control-allow-origin')).toBe(false);
		expect(await response.json()).toMatchObject({ formId: FORM_ID });
	});

	/**
	 * an id nothing matches, and the one answer that carries no CORS at all.
	 *
	 * there is no row, so there is no `allowed_origins` to check the request against — and the
	 * endpoint has no other list to fall back on. echoing the caller's own origin here instead
	 * would make this a form-id oracle any page on the internet could read, so the body goes out
	 * unreadable to a browser and whole to `curl` and to an agent.
	 */
	it('is a 404 with no CORS at all for an id nothing matches', async () => {
		const response = await get('frm_nosuchformatall1');
		expect(response.status).toBe(404);
		expect(response.headers.has('access-control-allow-origin')).toBe(false);
		expect(await response.json()).toMatchObject({
			error: 'form_not_found',
			message: expect.stringContaining('frm_nosuchformatall1')
		});
	});

	/**
	 * a refusal the page that asked for it can actually read, which is the whole reason the row
	 * travels out with one (`PublishedConfigResult` in $lib/server/forms/published-config.ts).
	 * without the echoed header the browser rejects the response before any status is legible and
	 * the embedded runtime can only say the request never completed
	 * (`createLoadConfig` in packages/form/src/embed/runtime.ts).
	 */
	it('is a 409 a named site can read when the form is still a draft', async () => {
		await run(stmt(`update form set status = 'draft' where id = ?`, FORM_ID));
		const response = await get();
		expect(response.status).toBe(409);
		expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		expect(await response.json()).toMatchObject({ error: 'form_not_published' });
	});

	it('sends an inactive form to Forms to be made active', async () => {
		await run(stmt(`update form set status = 'draft' where id = ?`, FORM_ID));
		const { fix } = (await (await get()).json()) as { fix: string };
		expect(fix).toContain('In /admin, open Donation forms and select View next to this form');
	});

	/**
	 * a campaign's settings row is not set live on Forms — that screen 404s it — so the fix names
	 * the campaign and the screen it is published from.
	 */
	it.each([
		['never published', 'never_published', /not published/],
		['ended', 'ended', /has ended/]
	] as const)('sends a campaign %s to Campaigns rather than Forms', async (_, state, words) => {
		await run(stmt(`update form set status = 'draft' where id = ?`, FORM_ID));
		await campaignOwning(FORM_ID, state);
		const response = await get();
		expect(response.status).toBe(409);
		const body = (await response.json()) as { error: string; message: string; fix: string };
		expect(body.error).toBe('form_not_published');
		expect(body.message).toMatch(words);
		expect(body.fix).toContain('Campaigns in /admin');
		expect(body.fix).not.toContain('Forms');
	});

	/**
	 * the one refusal a caller must act on rather than wait out: a retired form is never
	 * published again, so the snippet in the page's own HTML is what has to change. 410 says
	 * that where 409 would say "try again after somebody saves".
	 */
	it('is a 410 when the form was retired', async () => {
		await run(stmt(`update form set status = 'archived', archived_at = 1 where id = ?`, FORM_ID));
		const response = await get();
		expect(response.status).toBe(410);
		expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		expect(await response.json()).toMatchObject({ error: 'form_retired' });
	});

	/**
	 * the same 409 as a draft, and deliberately: both are the named form's own stored state, and
	 * both are undone on the one /admin screen that edits it. the `error` code is what says which
	 * box, which is the division `PUBLISHED_CONFIG_REFUSALS` is drawn on.
	 */
	it('is a 409 when the stored form cannot serve', async () => {
		await run(stmt('update form set min_minor = null, max_minor = null where id = ?', FORM_ID));
		const response = await get();
		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({ error: 'form_unservable' });
	});

	/**
	 * nothing about the request or the form is wrong — this deployment has not been finished, and
	 * the integrator reading the answer may have no way to see /admin at all. 5xx is what tells
	 * them to stop debugging their own page, and it is what makes a donation form nobody can use
	 * register as an outage rather than as somebody's bad request.
	 *
	 * both of these sit behind the not-found answer, because `publishedConfig` refuses on the id
	 * first — so reaching either one takes a form id off a snippet the org itself published.
	 */
	it.each([
		{
			what: 'the organisation’s details were never saved',
			code: 'org_profile_incomplete',
			arrange: () => run(stmt('delete from org_profile')),
			stripe: STRIPE
		},
		{
			what: 'this deployment holds no Stripe keys',
			code: 'payments_not_configured',
			arrange: () => Promise.resolve(),
			stripe: {}
		}
	])('is a 503 when $what', async ({ code, arrange, stripe }) => {
		await arrange();
		const response = await get(FORM_ID, ALLOWED, stripe);
		expect(response.status).toBe(503);
		expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		expect(await response.json()).toMatchObject({ error: code });
	});

	/**
	 * the one refusal this route adds on top of the shared ladder, made through the real cache seam.
	 *
	 * `readPublishedConfig` serves a config with no rails rather than refusing it, because the
	 * donation path shares that reader and must go on charging a gift already in flight
	 * (`$lib/server/forms/published-config.ts`, `renderableConfig`). so the refusal exists only where
	 * a body is about to be handed to `readFormConfig` in `packages/form/src/config.ts`, which drops a config
	 * offering no rail — and this case is what says this route is that place.
	 *
	 * driven by warming the entry rather than by a port answer, the way the cadence cases above are:
	 * the served list is read through `$lib/server/forms/rail-cache.ts`, so an endpoint that never
	 * asked would answer 200 here.
	 */
	it('is a 503 when this deployment’s account is approved for no rail', async () => {
		await edge.put(
			RAIL_KEY,
			new Response('[]', {
				headers: { 'content-type': 'application/json', 'cache-control': 'max-age=300' }
			})
		);

		try {
			const response = await get();
			expect(response.status).toBe(503);
			expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
			expect(await response.json()).toMatchObject({ error: 'payments_not_configured' });
		} finally {
			// the entry is the zone's and outlives this case: left behind, every case after it would
			// be served a rail list nothing else asked for.
			await edge.delete(RAIL_KEY);
		}
	});

	/**
	 * both headers on every answer, and they are not two spellings of one thing.
	 *
	 * `no-store` is because this body turns over on an /admin save — a publish, a new origin, a
	 * key — with no way to purge whatever cached the answer from the pages it is embedded in.
	 * `Vary: Origin` is because the answer differs by the request header even when the body does
	 * not, so a cache that kept one page's copy would hand it to a site the form never named.
	 */
	it('carries no-store and Vary: Origin on an answer and on a refusal alike', async () => {
		const answered = await get();
		expect(answered.headers.get('cache-control')).toBe('no-store');
		expect(answered.headers.get('vary')).toBe('Origin');

		await run(stmt(`update form set status = 'draft' where id = ?`, FORM_ID));
		const refused = await get();
		expect(refused.status).toBe(409);
		expect(refused.headers.get('cache-control')).toBe('no-store');
		expect(refused.headers.get('vary')).toBe('Origin');
	});

	/**
	 * the cause reaches the wire, which is the one thing the endpoint adds to the reader's answer.
	 *
	 * two shapes and an absence, because the key is optional on `FormConfig` — a body that carried
	 * `program: null` would be a field the donation form reads as a control to draw.
	 */
	it('serves a pinned cause on the body a site reads', async () => {
		const programId = '019fb300-0000-7000-8000-0000000000d1';
		await run(
			stmt(
				`insert into program (id, name, status, created_at, updated_at)
			 values (?, 'Clean water', 'active', 0, 0)`,
				programId
			)
		);
		await run(
			stmt(
				`update form set program_mode = 'pinned', program_id = ? where id = ?`,
				programId,
				FORM_ID
			)
		);

		const response = await get();
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			program: { mode: 'pinned', name: 'Clean water' }
		});
	});

	it('omits the cause entirely for a form that asks about none', async () => {
		const response = await get();
		expect(response.status).toBe(200);
		expect(await response.json()).not.toHaveProperty('program');
	});

	it('serves the labels, the goal with what was given toward it, the landing page and the colour', async () => {
		await ask();
		await noteGift(createDb(client), FORM_ID, { amountMinor: 12_500 });

		expect(await (await get()).json()).toMatchObject({
			amountLabels: { '5000': 'Feeds a family for a week' },
			goal: { goalMinor: 500_000, raisedMinor: 12_500 },
			landingUrl: 'https://acme.org/thank-you',
			brandColour: '#ff5a1f'
		});
	});

	it('serves the organisation’s colour to a form with none, and the form’s own once it has one', async () => {
		await client.execute("update org_profile set brand_colour = '#0f766e'");
		expect(await (await get()).json()).toMatchObject({ brandColour: '#0f766e' });

		await ask();
		expect(await (await get()).json()).toMatchObject({ brandColour: '#ff5a1f' });
	});

	it('says none of the four where the form sets none and the organisation has no colour', async () => {
		const served = await (await get()).json();
		for (const key of ['amountLabels', 'goal', 'landingUrl', 'brandColour']) {
			expect(served).not.toHaveProperty(key);
		}
	});
});

/**
 * crypto on a served config, through the real NOWPayments adapter behind a scripted `fetch`: offered
 * beside the coins the account enabled, and on a one-time gift only — a deployment holding a
 * processor that collects repeating gifts beside it still offers those cadences.
 */
describe('GET /api/v1/forms/:id/config — crypto', () => {
	const NOWPAYMENTS = {
		NOWPAYMENTS_API_KEY: 'notarealnowpaymentskey',
		NOWPAYMENTS_OUTCOME_CURRENCY: 'btc',
		NOWPAYMENTS_IPN_SECRET: 'notarealipnsecret'
	};
	const BTC = {
		code: 'BTC',
		name: 'Bitcoin',
		enable: true,
		network: 'btc',
		ticker: 'btc',
		extra_id_exists: false,
		extra_id_optional: false,
		available_for_payment: true
	};
	const COIN_KEY = new Request('https://give.example.workers.dev/__payable-coins');

	function accountEnabling(codes: readonly string[]): void {
		vi.stubGlobal('fetch', async (input: Request | string | URL, init?: RequestInit) => {
			const request = input instanceof Request ? input : new Request(String(input), init);
			const path = new URL(request.url).pathname;
			if (path === '/v1/merchant/coins') return Response.json({ selectedCurrencies: codes });
			if (path === '/v1/full-currencies') return Response.json({ currencies: [BTC] });
			return Response.json({ message: 'unscripted' }, { status: 500 });
		});
	}

	afterEach(async () => {
		await Promise.all([edge.delete(COIN_KEY), edge.delete(RAIL_KEY), warmCadences()]);
	});

	const warm = (key: Request, value: unknown) =>
		edge.put(
			key,
			new Response(JSON.stringify(value), {
				headers: { 'content-type': 'application/json', 'cache-control': 'max-age=300' }
			})
		);

	it('offers crypto on a one-time gift alone where NOWPayments is the only processor', async () => {
		// the cadences read for real: no processor held here collects a repeating gift.
		await edge.delete(CADENCE_KEY);
		accountEnabling(['BTC']);

		const response = await get(FORM_ID, ALLOWED, NOWPAYMENTS);

		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			paymentMethods: ['crypto'],
			frequencies: ['one_time'],
			coins: [
				// the network's own words rather than its code: `networkNamesOf` in
				// $lib/server/payments/nowpayments.ts derives them off the same list.
				{ coin: 'btc', name: 'Bitcoin', network: 'Bitcoin', ticker: 'btc', memoRequired: false }
			]
		});
	});

	it('offers crypto beside a card processor that still offers monthly and yearly', async () => {
		await warm(CADENCE_KEY, ['one_time', 'monthly', 'yearly']);
		await warm(RAIL_KEY, ['card', 'crypto']);
		accountEnabling(['BTC']);

		const response = await get(FORM_ID, ALLOWED, { ...STRIPE, ...NOWPAYMENTS });

		expect(response.status).toBe(200);
		const config = (await response.json()) as Record<string, unknown>;
		expect(config).toMatchObject({
			paymentMethods: ['card', 'crypto'],
			frequencies: ['one_time', 'monthly', 'yearly']
		});
		expect(config.coins).toHaveLength(1);
	});

	it('withdraws crypto where no coin could be offered, whatever the rail read kept', async () => {
		await warm(RAIL_KEY, ['card', 'crypto']);
		accountEnabling([]);

		const response = await get(FORM_ID, ALLOWED, { ...STRIPE, ...NOWPAYMENTS });
		const config = (await response.json()) as Record<string, unknown>;

		expect(config.paymentMethods).not.toContain('crypto');
		expect(config).not.toHaveProperty('coins');
	});
});

describe('OPTIONS /api/v1/forms/:id/config', () => {
	/**
	 * the preflight is answered from the same list the answer itself is, because it is the same
	 * question one step earlier: may this page talk to this form. it never reaches
	 * `publishedConfig` — whether the form is a draft, or the deployment has no keys, is nothing
	 * a browser asked here and would turn the preflight into a second, statusless copy of the
	 * refusal ladder.
	 */
	it('grants a named site the method it asked about', async () => {
		const response = await preflight();
		expect(response.status).toBe(204);
		expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		expect(response.headers.get('access-control-allow-methods')).toContain('GET');
	});

	/**
	 * one answer for a site the form does not name and for an id no form carries, and the same
	 * answer either way: 204 with nothing granted. a preflight that 404'd would tell any page on
	 * the internet which form ids this deployment holds, before the browser has been allowed to
	 * ask anything at all.
	 */
	it.each([
		{ what: 'a site the form does not name', id: FORM_ID, origin: 'https://not-acme.example' },
		{ what: 'an id nothing matches', id: 'frm_nosuchformatall1', origin: ALLOWED }
	])('grants nothing to $what, and says nothing else either', async ({ id, origin }) => {
		const response = await preflight(id, origin);
		expect(response.status).toBe(204);
		expect(response.headers.has('access-control-allow-origin')).toBe(false);
		expect(response.headers.get('vary')).toBe('Origin');
	});

	/**
	 * the grant is a method and a cache lifetime, and that is the whole of it. pinned, because a
	 * preflight is where a permission surface grows without anyone deciding to grow it — the two
	 * headers below are the ones a copied CORS snippet adds.
	 *
	 * no `Access-Control-Allow-Headers`: this endpoint takes nothing a browser has to ask
	 * permission for. `Accept` is CORS-safelisted, so the read the donation form makes is a
	 * simple request and is never preflighted at all — a caller that got here sent a header this
	 * route has no use for.
	 *
	 * no `Access-Control-Allow-Credentials`: a cookie on this request would be a session on the
	 * one surface in the app that has none, and the header is also what makes a browser refuse an
	 * echoed origin outright.
	 */
	it('grants a method and a lifetime, and no vocabulary beyond them', async () => {
		const response = await preflight();
		expect(response.headers.get('access-control-allow-methods')).toBe('GET, OPTIONS');
		expect(response.headers.get('access-control-max-age')).toBe('600');
		expect(response.headers.has('access-control-allow-headers')).toBe(false);
		expect(response.headers.has('access-control-allow-credentials')).toBe(false);
	});
});

/**
 * this deployment's own origin, which no form names and every form answers.
 *
 * the donation page is a route on this deployment, so the call the page makes is same-origin — and
 * a browser still needs the echo on it, because the endpoint sets one or sets none and never
 * distinguishes. it is not a site an operator can untick and no form stores it — untickable is the
 * point, since a page an operator can untick is a page they can break — so the value comes off the
 * request's own url and is compared as literally as a stored line is.
 */
describe('this deployment’s own origin', () => {
	beforeEach(async () => {
		// a form ticked onto no site at all, which is the form an organisation with no website of
		// its own has. nothing in `allowed_origins` can make this pass.
		await run(stmt(`update form set allowed_origins = '[]' where id = ?`, FORM_ID));
	});

	it('reads the config of a form that names no site', async () => {
		const response = await get(FORM_ID, OWN);
		expect(response.status).toBe(200);
		expect(response.headers.get('access-control-allow-origin')).toBe(OWN);
		expect(await response.json()).toMatchObject({ formId: FORM_ID });
	});

	/**
	 * a hosted page mounts the form element against the settings row it owns, and the element reads
	 * that row's config here like any embed. one case per frame a hosted page mounts it in: a program
	 * page reads the Donation page's row, and a page whose document the rule refuses draws the plain
	 * page over the same row.
	 */
	describe('from a hosted page, on the row it owns', () => {
		const SUPPORTER_ID = '019fb600-0000-7000-8000-0000000000f1';

		afterEach(async () => {
			await run(stmt('delete from supporter_page'));
			await run(stmt('delete from supporter'));
		});

		const ownedBy = (type: 'donation_page' | 'campaign', content: string) =>
			run(
				stmt(
					`insert into page (id, type, name, slug, form_id, content, published, first_published_at, created_at, updated_at)
				 values (?, ?, ?, ?, ?, ?, 1, 0, 0, 0)`,
					crypto.randomUUID(),
					type,
					type === 'campaign' ? 'Winter coat drive' : null,
					type === 'campaign' ? 'winter-coats' : null,
					FORM_ID,
					content
				)
			);

		const campaign = JSON.stringify({
			...defaultCampaign(),
			amountLabels: [{ amountMinor: 2500, label: 'A warm coat' }]
		});

		it('reads a campaign’s config with the amount labels its page holds', async () => {
			await ownedBy('campaign', campaign);
			const response = await get(FORM_ID, OWN);
			expect(response.status).toBe(200);
			expect(response.headers.get('access-control-allow-origin')).toBe(OWN);
			expect(await response.json()).toMatchObject({
				formId: FORM_ID,
				amountLabels: { '2500': 'A warm coat' }
			});
		});

		it.each([
			{ frame: 'the Donation page, and a program page on its row', content: '{}' },
			{ frame: 'the plain page of a document the page rule refuses', content: '{"x":1}' }
		])('reads the config for $frame', async ({ content }) => {
			await ownedBy('donation_page', content);
			const response = await get(FORM_ID, OWN);
			expect(response.status).toBe(200);
			expect(response.headers.get('access-control-allow-origin')).toBe(OWN);
			const body = await response.json();
			expect(body).toMatchObject({ formId: FORM_ID });
			expect('amountLabels' in body).toBe(false);
		});

		it('reads the config of a supporter’s live fundraiser', async () => {
			await run(
				stmt(
					`insert into supporter (id, email, name, created_at)
				 values (?, 'ada@example.org', 'Ada Rivera', 0)`,
					SUPPORTER_ID
				)
			);
			await run(
				stmt(
					`insert into supporter_page (id, supporter_id, slug, title, story, goal_minor, currency,
				                            form_id, status, published_at, created_at, updated_at)
				 values (?, ?, 'run-for-the-pantry', 'Run for the pantry', 'I am running.', 50000,
				         'USD', ?, 'live', 0, 0, 0)`,
					crypto.randomUUID(),
					SUPPORTER_ID,
					FORM_ID
				)
			);
			const response = await get(FORM_ID, OWN);
			expect(response.status).toBe(200);
			expect(response.headers.get('access-control-allow-origin')).toBe(OWN);
			expect(await response.json()).toMatchObject({ formId: FORM_ID });
		});
	});

	it('is granted the preflight it sends before that read', async () => {
		const response = await preflight(FORM_ID, OWN);
		expect(response.status).toBe(204);
		expect(response.headers.get('access-control-allow-origin')).toBe(OWN);
		expect(response.headers.get('access-control-allow-methods')).toContain('GET');
	});

	/**
	 * a refusal is the answer the page most needs to read: without the echo the browser rejects it
	 * before any status is legible and the runtime can only say the request never completed
	 * (`createLoadConfig` in packages/form/src/embed/runtime.ts).
	 */
	it('reads a refusal about a form that is still a draft', async () => {
		await run(stmt(`update form set status = 'draft' where id = ?`, FORM_ID));
		const response = await get(FORM_ID, OWN);
		expect(response.status).toBe(409);
		expect(response.headers.get('access-control-allow-origin')).toBe(OWN);
		expect(await response.json()).toMatchObject({ error: 'form_not_published' });
	});

	/**
	 * and the one answer no site ever reads, which the page does.
	 *
	 * the not-found refusal carries no echo for a named site because there is no row to check one
	 * against, and echoing the caller's own origin would make this a form-id oracle for every page
	 * on the internet. the page is not that: it is on this deployment's own origin, so nobody else
	 * can put a script there to read the answer — and the page carrying an id nothing matches is
	 * exactly the case that has to say so.
	 */
	it('reads a 404 for an id nothing matches', async () => {
		const response = await get('frm_nosuchformatall1', OWN);
		expect(response.status).toBe(404);
		expect(response.headers.get('access-control-allow-origin')).toBe(OWN);
		expect(await response.json()).toMatchObject({ error: 'form_not_found' });
	});

	/**
	 * the value is compared literally, exactly as a stored line is: an origin this deployment answers
	 * on does not make its host over another scheme, or a neighbouring worker, readable.
	 */
	it.each([
		{ what: 'another site', origin: 'https://attacker.test' },
		{ what: 'this deployment over http', origin: 'http://give.example.workers.dev' },
		{ what: 'a near miss on it', origin: 'https://give.example.workers.dev/' }
	])('echoes nothing to $what', async ({ origin }) => {
		const response = await get(FORM_ID, origin);
		expect(response.status).toBe(200);
		expect(response.headers.has('access-control-allow-origin')).toBe(false);
	});
});

/**
 * the only three values `Access-Control-Allow-Origin` may ever hold here, swept over every shape of
 * answer this endpoint gives: the one site the form names, this deployment's own origin, or nothing
 * at all.
 *
 * stated as a whitelist rather than as `not.toBe('*')`, which asserts almost nothing here: most of
 * these answers carry no header, so that sweep passes trivially on them — and on the ones that do
 * carry one it passes against the mistake somebody actually makes, which is not a literal `*`
 * but the request's own `Origin` echoed back with no membership test. that reads as working from
 * every site at once. a wildcard, a reflection and an origin left over from a form that no longer
 * names it all fail this.
 *
 * a sweep rather than a case because the way a wrong value gets here is somebody adding a branch,
 * not somebody editing one that exists.
 */
describe('what may be echoed, and the whole of it', () => {
	it('is the named site or nothing, on every answer this endpoint gives', async () => {
		const answers = [
			await get(),
			await get(FORM_ID, null),
			await get(FORM_ID, 'https://not-acme.example'),
			await get('frm_nosuchformatall1'),
			await get(FORM_ID, ALLOWED, {}),
			await preflight(),
			await preflight(FORM_ID, 'https://not-acme.example'),
			await preflight(FORM_ID, null)
		];
		await run(stmt(`update form set status = 'archived', archived_at = 1 where id = ?`, FORM_ID));
		answers.push(await get(), await preflight());
		answers.push(
			await get(FORM_ID, OWN),
			await get('frm_nosuchformatall1', OWN),
			await get(FORM_ID, 'https://attacker.test'),
			await preflight(FORM_ID, OWN)
		);

		for (const answer of answers) {
			expect([null, ALLOWED, OWN]).toContain(answer.headers.get('access-control-allow-origin'));
		}
	});
});

/**
 * the shared cache a host may pass (`ConfigCache` in $lib/server/api/config-cache.ts): an entry
 * serves the read without the form row and without a charge, and the CORS echo is still each
 * request's own.
 */
describe('GET /api/v1/forms/:id/config — with a config cache', () => {
	type Put = { key: string; entry: ConfigCacheEntry; ttlSeconds: number };

	// a rail list the account answered, so the read is one the host's cache may keep: a cold entry
	// reads Stripe with a fixture key that reaches nothing, and that answer is never stored. it also
	// replaces the empty list a read with no processor keys, as the case above makes, leaves behind.
	beforeEach(async () => {
		await edge.put(
			RAIL_KEY,
			new Response(JSON.stringify(['card']), {
				headers: { 'content-type': 'application/json', 'cache-control': 'max-age=300' }
			})
		);
	});

	afterEach(async () => {
		await Promise.all([edge.delete(RAIL_KEY), warmCadences()]);
	});

	function memoryCache(): ConfigCache & { readonly puts: Put[]; gets: number } {
		const held = new Map<string, ConfigCacheEntry>();
		const puts: Put[] = [];
		return {
			puts,
			gets: 0,
			async get(key) {
				this.gets += 1;
				return held.get(key) ?? null;
			},
			async put(key, entry, ttlSeconds) {
				puts.push({ key, entry, ttlSeconds });
				held.set(key, entry);
			}
		};
	}

	function countingLimiter(success = true) {
		const answer: RateLimitAnswer = success
			? { success: true }
			: { success: false, retryAfterSeconds: 60 };
		return { limit: vi.fn(async () => answer) };
	}

	async function read(
		cache: ConfigCache,
		options: {
			readonly id?: string;
			readonly origin?: string;
			readonly method?: string;
			readonly limiter?: ReturnType<typeof countingLimiter> | undefined;
			readonly served?: string | undefined;
			readonly client?: Client;
			readonly vars?: Record<string, string>;
		} = {}
	): Promise<Response> {
		const deferred = createDeferredWork();
		const headers = new Headers({
			origin: options.origin ?? ALLOWED,
			[CLIENT_IP_HEADER]: nextAddress()
		});
		if (options.method === 'OPTIONS') headers.set('access-control-request-method', 'GET');
		const request = new Request(
			`https://give.example.workers.dev/api/v1/forms/${options.id ?? FORM_ID}/config`,
			{ method: options.method ?? 'GET', headers }
		);
		const served = 'served' in options ? options.served : OWN;
		const limiter = 'limiter' in options ? options.limiter : countingLimiter();
		const cached = {
			...envWith(options.vars ?? STRIPE),
			...(served === undefined ? {} : { BETTER_AUTH_URL: served }),
			API_RATE_LIMITER: limiter,
			CONFIG_CACHE: cache
		} as Env;
		const response = await surfaceRoutes(request, {
			env: cached,
			deferred,
			...(options.client ? { client: options.client } : {})
		});
		await deferred.settled();
		return response;
	}

	it('stores a served config for 45 to 60 seconds, charging the read that missed', async () => {
		const cache = memoryCache();
		const limiter = countingLimiter();
		const response = await read(cache, { limiter });

		expect(response.status).toBe(200);
		expect(limiter.limit).toHaveBeenCalledTimes(1);
		expect(cache.puts).toHaveLength(1);
		const [put] = cache.puts;
		expect(put?.entry).toEqual({
			status: 200,
			body: await response.text(),
			allowedOrigins: [ALLOWED]
		});
		expect(put?.ttlSeconds).toBeGreaterThanOrEqual(45);
		expect(put?.ttlSeconds).toBeLessThanOrEqual(60);
	});

	// what a form has raised is summed on every read of it, so an answer holding it is never kept.
	it('stores nothing for a form with a goal', async () => {
		await ask();
		const cache = memoryCache();
		expect((await read(cache)).status).toBe(200);
		expect(cache.puts).toHaveLength(0);
	});

	it('serves a hit uncharged, echoing each request’s own origin', async () => {
		const cache = memoryCache();
		const fresh = await (await read(cache)).text();
		await run(stmt('delete from form'));

		const limiter = countingLimiter();
		const named = await read(cache, { origin: ALLOWED, limiter });
		const own = await read(cache, { origin: OWN, limiter });
		const stranger = await read(cache, { origin: 'https://elsewhere.example', limiter });

		expect(limiter.limit).not.toHaveBeenCalled();
		for (const response of [named, own, stranger]) {
			expect(response.status).toBe(200);
			expect(response.headers.get('content-type')).toBe('application/json');
			expect(response.headers.get('cache-control')).toBe('no-store');
			expect(await response.text()).toBe(fresh);
		}
		expect(named.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		expect(own.headers.get('access-control-allow-origin')).toBe(OWN);
		expect(stranger.headers.has('access-control-allow-origin')).toBe(false);
		expect(cache.puts).toHaveLength(1);
	});

	it('stores a readable refusal of a form that exists', async () => {
		await run(stmt(`update form set status = 'draft' where id = ?`, FORM_ID));
		const cache = memoryCache();
		const response = await read(cache);

		expect(response.status).toBe(409);
		expect(cache.puts.map((put) => put.entry.status)).toEqual([409]);
	});

	// every decision but form_not_found is kept: a retired form and an unfinished deployment are as
	// much a form's own answer as a draft is, and replay as stored until the entry expires.
	it.each([
		{
			what: 'retired form',
			status: 410,
			error: 'form_retired',
			arrange: () =>
				run(stmt(`update form set status = 'archived', archived_at = 1 where id = ?`, FORM_ID))
		},
		{
			what: 'deployment whose organisation details were never saved',
			status: 503,
			error: 'org_profile_incomplete',
			arrange: () => run(stmt('delete from org_profile'))
		}
	])('stores and replays a refusal for a $what', async ({ status, error, arrange }) => {
		await arrange();
		const cache = memoryCache();
		const fresh = await read(cache);
		const body = await fresh.text();
		expect(fresh.status).toBe(status);
		expect(JSON.parse(body)).toMatchObject({ error });
		expect(cache.puts.map((put) => put.entry.status)).toEqual([status]);
		await run(stmt('delete from form'));

		const limiter = countingLimiter();
		const hit = await read(cache, { limiter });

		expect(limiter.limit).not.toHaveBeenCalled();
		expect(hit.status).toBe(status);
		expect(await hit.text()).toBe(body);
		expect(hit.headers.get('access-control-allow-origin')).toBe(ALLOWED);
	});

	it('stores nothing for an id nothing matches', async () => {
		const cache = memoryCache();
		const response = await read(cache, { id: 'frm_nosuchformatall1' });

		expect(response.status).toBe(404);
		expect(cache.puts).toEqual([]);
	});

	it('stores no 429, and answers it readable by any page', async () => {
		const cache = memoryCache();
		const response = await read(cache, { limiter: countingLimiter(false) });

		expect(response.status).toBe(429);
		expect(response.headers.get('access-control-allow-origin')).toBe('*');
		expect(response.headers.has('access-control-allow-credentials')).toBe(false);
		expect(cache.puts).toEqual([]);
	});

	it('stores no 500 from a deployment with no limiter', async () => {
		const cache = memoryCache();
		const response = await read(cache, { limiter: undefined });

		expect(response.status).toBe(500);
		expect(response.headers.get('access-control-allow-origin')).toBe('*');
		expect(cache.puts).toEqual([]);
	});

	it('stores nothing when the read faults', async () => {
		const cache = memoryCache();
		const failing = new Proxy(client, {
			get: (target, property, receiver) =>
				property === 'execute' || property === 'batch'
					? () => Promise.reject(new Error('the database file is unreadable'))
					: Reflect.get(target, property, receiver)
		});
		const response = await read(cache, { client: failing });

		expect(response.status).toBe(500);
		expect(cache.puts).toEqual([]);
	});

	// the process's rail, cadence and coin caches never keep an answer built from a processor read
	// that failed ($lib/server/forms/rail-cache.ts, cadence-cache.ts, coin-cache.ts), and an entry
	// here would hold that answer for its whole lifetime, uncharged, with nothing able to clear it.
	describe('when a processor read fails', () => {
		beforeEach(() => {
			vi.stubGlobal('fetch', async () =>
				Response.json({ error: { message: 'processor down' } }, { status: 500 })
			);
		});

		it('stores nothing when the rail read fails', async () => {
			await edge.delete(RAIL_KEY);
			const cache = memoryCache();
			const response = await read(cache);

			expect(response.status).toBe(200);
			expect(cache.puts).toEqual([]);
		});

		it('stores nothing when the cadence read fails', async () => {
			await edge.delete(CADENCE_KEY);
			const cache = memoryCache();
			const response = await read(cache);

			expect(response.status).toBe(200);
			expect(await response.json()).toMatchObject({ frequencies: ['one_time'] });
			expect(cache.puts).toEqual([]);
		});

		it('stores nothing when the coin read fails and a crypto-only form is refused', async () => {
			await edge.put(
				RAIL_KEY,
				new Response(JSON.stringify(['crypto']), {
					headers: { 'content-type': 'application/json', 'cache-control': 'max-age=300' }
				})
			);
			const cache = memoryCache();
			const response = await read(cache, {
				vars: {
					NOWPAYMENTS_API_KEY: 'notarealnowpaymentskey',
					NOWPAYMENTS_OUTCOME_CURRENCY: 'btc',
					NOWPAYMENTS_IPN_SECRET: 'notarealipnsecret'
				}
			});

			expect(response.status).toBe(503);
			expect(await response.text()).toContain('NOWPayments did not answer');
			expect(cache.puts).toEqual([]);
		});
	});

	it('reads uncached and charges when the cache cannot be read or written', async () => {
		const broken: ConfigCache = {
			get: () => Promise.reject(new Error('cache unreachable')),
			put: () => Promise.reject(new Error('cache unreachable'))
		};
		const limiter = countingLimiter();
		const response = await read(broken, { limiter });

		expect(response.status).toBe(200);
		expect(limiter.limit).toHaveBeenCalledTimes(1);
	});

	// the failure must reach the deferred-work log: a write the route let go unobserved would
	// surface as an unhandled rejection instead.
	it.each([
		{
			what: 'rejects',
			put: () => Promise.reject(new Error('cache unreachable')) as Promise<void>
		},
		{
			what: 'throws synchronously on',
			put: (): Promise<void> => {
				throw new Error('cache unreachable');
			}
		}
	])(
		'still answers, and logs it, when the cache $what the write it is offered',
		async ({ put }) => {
			const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
			const offered = vi.fn<ConfigCache['put']>(put);
			const response = await read({ get: async () => null, put: offered });

			expect(response.status).toBe(200);
			expect(offered).toHaveBeenCalledTimes(1);
			expect(offered.mock.calls[0]?.[1]).toMatchObject({ status: 200, allowedOrigins: [ALLOWED] });
			expect(logged).toHaveBeenCalledTimes(1);
			expect(logged).toHaveBeenCalledWith('deferred work threw', new Error('cache unreachable'));
		}
	);

	it('stores the answer to a HEAD that missed, and a later GET is served it uncharged', async () => {
		const cache = memoryCache();
		const head = await read(cache, { method: 'HEAD' });
		expect(head.status).toBe(200);
		expect(cache.puts).toHaveLength(1);
		expect(JSON.parse(cache.puts[0]?.entry.body ?? '')).toMatchObject({ formId: FORM_ID });
		await run(stmt('delete from form'));

		const limiter = countingLimiter();
		const hit = await read(cache, { limiter });

		expect(limiter.limit).not.toHaveBeenCalled();
		expect(hit.status).toBe(200);
		expect(await hit.json()).toMatchObject({ formId: FORM_ID });
		expect(cache.puts).toHaveLength(1);
	});

	it('serves a HEAD hit uncharged and writes nothing', async () => {
		const cache = memoryCache();
		await read(cache);
		await run(stmt('delete from form'));

		const limiter = countingLimiter();
		const response = await read(cache, { method: 'HEAD', limiter });

		expect(response.status).toBe(200);
		expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		expect(limiter.limit).not.toHaveBeenCalled();
		expect(cache.puts).toHaveLength(1);
	});

	it('misses on an entry another build stored', async () => {
		const cache = memoryCache();
		vi.stubGlobal('__BETTER_GIVING_VERSION__', 'build-a');
		await read(cache);

		vi.stubGlobal('__BETTER_GIVING_VERSION__', 'build-b');
		const limiter = countingLimiter();
		const response = await read(cache, { limiter });

		expect(response.status).toBe(200);
		expect(limiter.limit).toHaveBeenCalledTimes(1);
		expect(cache.puts).toHaveLength(2);
		expect(cache.puts[0]?.key).not.toBe(cache.puts[1]?.key);
	});

	it('serves a stored refusal as its own status, uncharged, with the stored body', async () => {
		await run(stmt(`update form set status = 'draft' where id = ?`, FORM_ID));
		const cache = memoryCache();
		const fresh = await read(cache);
		const body = await fresh.text();
		expect(fresh.status).toBe(409);
		await run(stmt('delete from form'));

		const limiter = countingLimiter();
		const hit = await read(cache, { limiter });

		expect(limiter.limit).not.toHaveBeenCalled();
		expect(hit.status).toBe(409);
		expect(await hit.text()).toBe(body);
		expect(hit.headers.get('access-control-allow-origin')).toBe(ALLOWED);
	});

	// there is no invalidation: an entry outlives a save to its form until its 45 to 60 seconds run
	// out, and that is the contract a host accepts by passing a cache.
	it('keeps serving the stored origins after the form’s list changes, until the entry expires', async () => {
		const cache = memoryCache();
		await read(cache);
		await run(
			stmt(
				`update form set allowed_origins = ?, status = 'draft' where id = ?`,
				JSON.stringify(['https://other.example']),
				FORM_ID
			)
		);

		const hit = await read(cache, { origin: ALLOWED });
		expect(hit.status).toBe(200);
		expect(hit.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		const stale = await read(cache, { origin: 'https://other.example' });
		expect(stale.headers.has('access-control-allow-origin')).toBe(false);
	});

	it('draws the lifetime it stores from the 45 to 60 second draw', async () => {
		const random = vi.spyOn(Math, 'random');
		try {
			random.mockReturnValue(0);
			const low = memoryCache();
			await read(low);
			random.mockReturnValue(0.999_999);
			const high = memoryCache();
			await read(high);

			expect(low.puts.map((put) => put.ttlSeconds)).toEqual([45]);
			expect(high.puts.map((put) => put.ttlSeconds)).toEqual([60]);
		} finally {
			random.mockRestore();
		}
	});

	it('keeps one deployment’s entry from answering a read pinned to another address', async () => {
		const cache = memoryCache();
		await read(cache, { served: 'https://a.example' });
		expect(cache.puts).toHaveLength(1);

		const limiter = countingLimiter();
		const other = await read(cache, { served: 'https://b.example', limiter });
		expect(other.status).toBe(200);
		expect(limiter.limit).toHaveBeenCalledTimes(1);
		expect(cache.puts).toHaveLength(2);
		expect(cache.puts[0]?.key).not.toBe(cache.puts[1]?.key);

		const again = countingLimiter();
		await read(cache, { served: 'https://a.example', limiter: again });
		expect(again.limit).not.toHaveBeenCalled();
	});

	it('keeps the preflight off the cache and charges it', async () => {
		const cache = memoryCache();
		const limiter = countingLimiter();
		const response = await read(cache, { method: 'OPTIONS', limiter });

		expect(response.status).toBe(204);
		expect(cache.gets).toBe(0);
		expect(cache.puts).toEqual([]);
		expect(limiter.limit).toHaveBeenCalledTimes(1);
	});

	it('keeps a deployment that pins no address off the cache', async () => {
		const cache = memoryCache();
		const limiter = countingLimiter();
		const response = await read(cache, { served: undefined, limiter });

		expect(response.status).toBe(200);
		expect(cache.gets).toBe(0);
		expect(cache.puts).toEqual([]);
		expect(limiter.limit).toHaveBeenCalledTimes(1);
	});
});
