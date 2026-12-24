import { solveChallenge } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Altcha, createAltcha } from '$lib/server/api/altcha';
import { CLIENT_IP_HEADER } from '$lib/server/runtime/client-ip';
import { edgeCache } from '$lib/server/edge-cache.testing';
import { campaignOwning } from '$lib/server/pages/page-row.testing';
import { mountRoutes } from '../route-request.testing';
import * as donations from './api.v1.forms.$id.donations';
import * as surface from './api.v1';
import { countingClient } from '$lib/server/db/counting-client.testing';
import { createDb } from '$lib/server/db/client';
import { client, first, run, stmt } from '$lib/server/db/database.testing';
import { replaceTickers } from '$lib/server/donations/tickers';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';

/** the deploy-time values a request reads, with none set and the spec limiters. */
const env = readEnv({}, specRateLimiters());

// the endpoint's own three decisions: which status each refusal answers with, who is allowed to
// read the answer, and what a submission costs against this route's own bucket. which refusal a
// submission produces is `$lib/server/donations/quote.db.spec.ts`, against a real database and
// injected ports.
//
// a db spec because every answer here is decided from a row, the CORS headers included:
// `allowed_origins` is a column, so a case that stood in for it would be proving the stand-in
// (CLAUDE.md).
//
// the route is driven through react router rather than by calling its `action` — the surface's
// rate limit is a `middleware` on the layout above it, and ../route-request.testing.ts is where
// that is argued: `queryRoute` without `generateMiddlewareResponse` runs the handler with no
// middleware at all and says nothing, so a spec written that way is a spec for an unmetered
// endpoint. the chain below is the two files react router nests (../routes.spec.ts holds the
// nesting), and mounting the layout is also what puts every case here in front of the meter.
//
// ---------------------------------------------------------------------------
// every case below but the fund refusals at the foot of the file stops before the network, and
// that is a property of the fixtures rather than of a stub.
//
// this route builds its own payment provider and passes the real spam check, which is the point —
// those two lines are what a spec injecting both would never exercise. so the deployment these
// cases describe holds no Turnstile pair, which makes ALTCHA the check, and a body carrying no
// `altchaPayload` is refused by it without opening a connection, so no submission gets past it to
// the processor. what that buys is the whole route wired as it deploys: the body read once, the form
// row read, the headers built from it, the status chosen.
// ---------------------------------------------------------------------------

/** the api surface and the endpoint on it, outermost first, as ../routes.ts nests them. */
const surfaceRoutes = mountRoutes([
	{ path: 'api/v1', module: surface },
	{ path: 'forms/:id/donations', module: donations }
]);

const FORM_ID = 'frm_quoteendpoint01';
const ALLOWED = 'https://acme.org';

/**
 * this deployment's own origin, which is the host every request in this file is made to.
 *
 * no form names it and none can: the donation page it serves is stored on no form and is not something
 * an operator can untick, so the value comes off the request's own url.
 */
const OWN = 'https://give.example.workers.dev';

/** a deployment whose Stripe pair is set and agrees, and which has no challenge secret. */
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
		stmt(`insert into org_profile (id, legal_name, tax_id, deductibility_statement, created_at, updated_at)
		 values ('default', 'Hope Foundation', '12-3456789', 'No goods or services were provided.', 0, 0)`)
	);
	await warmCadences(CACHED_CADENCES);
});

/**
 * a caller nobody else in this file shares a bucket with.
 *
 * the meter on the layout charges every request that reaches this endpoint, the preflight
 * included, so a case reusing an address would eventually be answered 429 by the surface and go
 * green on a refusal it never asked for. the block the bucket cases at the foot of this file spend
 * is below this range and is not reachable from here.
 *
 * documentation range (TEST-NET-1), which no other spec keys on.
 */
let addresses = 0;
function nextAddress(): string {
	addresses += 1;
	return `192.0.2.${100 + (addresses % 150)}`;
}

/**
 * the spec env with the deploy-time values a case wants.
 *
 * `quoteLimiter: false` is the deployment that declares no `QUOTE_RATE_LIMITER`, which is a case
 * about this route rather than a convenience: absence there is `isRateLimited`'s decision to serve
 * ($lib/server/api/rate-limit.ts), and the surface bucket on the layout is still in front of it.
 */
function envWith(
	values: Record<string, string>,
	{
		quoteLimiter = true,
		altcha = env.ALTCHA
	}: { quoteLimiter?: boolean; altcha?: Altcha | undefined } = {}
): Env {
	return {
		...env,
		...values,
		ALTCHA: altcha,
		...(quoteLimiter ? {} : { QUOTE_RATE_LIMITER: undefined })
	} as Env;
}

/**
 * how often a gift may repeat, kept where this route's reader looks for it.
 *
 * both the served config and the quote read the same edge cache
 * ($lib/server/forms/cadence-cache.ts), so warming it is what keeps every case from reaching the network: a
 * cold entry would send the endpoint to Stripe with the fixture key above, which is a case that
 * passes or fails on somebody else's uptime.
 */
const CADENCE_KEY = new Request('https://give.example.workers.dev/__recurring-cadences');
const CACHED_CADENCES = ['one_time', 'monthly', 'yearly'];

const edge = edgeCache();

async function warmCadences(cadences: readonly string[]): Promise<void> {
	await edge.put(
		CADENCE_KEY,
		new Response(JSON.stringify(cadences), {
			headers: { 'content-type': 'application/json', 'cache-control': 'max-age=300' }
		})
	);
}

/** a body a donor's browser would send. */
const body = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
	formId: FORM_ID,
	amountMinor: 10_000,
	currency: 'USD',
	frequency: 'one_time',
	method: 'card',
	coversFee: false,
	email: 'ada@example.org',
	firstName: 'Ada',
	lastName: 'Okafor',
	consentedToContact: false,
	turnstileToken: 'tok',
	...over
});

type PostOptions = {
	id?: string;
	origin?: string | null;
	raw?: string;
	ip?: string;
	limiter?: boolean;
	vars?: Record<string, string>;
	altcha?: Altcha;
};

/**
 * the submission, as a browser on the org's own site makes it.
 *
 * `ip` defaults to an address of this case's own, because the meter on the layout charges one per
 * request. `limiter` is this route's own bucket and defaults to the limiter the spec env declares.
 */
function post(
	over: Record<string, unknown> = {},
	{
		id = FORM_ID,
		origin = ALLOWED as string | null,
		raw,
		ip,
		limiter = true,
		vars = STRIPE,
		altcha
	}: PostOptions = {}
): Promise<Response> {
	const headers = new Headers({
		'content-type': 'application/json',
		accept: 'application/json',
		[CLIENT_IP_HEADER]: ip ?? nextAddress()
	});
	if (origin !== null) headers.set('origin', origin);
	const request = new Request(`https://give.example.workers.dev/api/v1/forms/${id}/donations`, {
		method: 'POST',
		headers,
		body: raw ?? JSON.stringify(body(over))
	});
	return surfaceRoutes(request, { env: envWith(vars, { quoteLimiter: limiter, altcha }) });
}

/** the preflight a browser sends before a JSON POST, which is never a simple request. */
function preflight(
	id = FORM_ID,
	origin: string | null = ALLOWED,
	vars: Record<string, string> = STRIPE
): Promise<Response> {
	const headers = new Headers({
		'access-control-request-method': 'POST',
		'access-control-request-headers': 'content-type',
		[CLIENT_IP_HEADER]: nextAddress()
	});
	if (origin !== null) headers.set('origin', origin);
	const request = new Request(`https://give.example.workers.dev/api/v1/forms/${id}/donations`, {
		method: 'OPTIONS',
		headers
	});
	return surfaceRoutes(request, { env: envWith(vars) });
}

describe('OPTIONS /api/v1/forms/:id/donations', () => {
	it('grants POST and the one header a JSON body needs', async () => {
		const response = await preflight();

		expect(response.status).toBe(204);
		expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		expect(response.headers.get('access-control-allow-methods')).toBe('POST, OPTIONS');
		// `content-type: application/json` is not CORS-safelisted, so a route granting no headers
		// would refuse every submission it exists to take. this is the whole difference from the
		// config route's preflight, which grants none.
		expect(response.headers.get('access-control-allow-headers')).toBe('content-type');
		expect(response.headers.get('access-control-max-age')).toBe('600');
	});

	it('grants nothing to a site the form does not name', async () => {
		const response = await preflight(FORM_ID, 'https://attacker.test');

		expect(response.status).toBe(204);
		expect(response.headers.get('access-control-allow-origin')).toBeNull();
	});

	it('answers an id nothing matches exactly as it answers a site it will not grant', async () => {
		const unknown = await preflight('frm_nosuchform00001');

		// a preflight that 404'd would tell any page on the internet which form ids this deployment
		// holds.
		expect(unknown.status).toBe(204);
		expect(unknown.headers.get('access-control-allow-origin')).toBeNull();
	});
});

describe('POST /api/v1/forms/:id/donations — who may read the answer', () => {
	it('echoes the origin of a site the form names, on a refusal too', async () => {
		const response = await post();

		expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(response.headers.get('vary')).toBe('Origin');
	});

	it('echoes nothing to a site the form does not name, and answers the same body', async () => {
		const named = await post();
		const stranger = await post({}, { origin: 'https://attacker.test' });

		// `Origin` is an attribution signal and never an authorization control (CLAUDE.md), so the
		// refusal is the same refusal — it is only unreadable in a browser.
		expect(stranger.headers.get('access-control-allow-origin')).toBeNull();
		expect(stranger.status).toBe(named.status);
	});

	it('answers a caller with no Origin at all', async () => {
		const response = await post({}, { origin: null });

		// curl, a server-side fetch, an agent. there is nothing to echo, and CORS governs what a
		// browser lets a page read rather than who may call.
		expect(response.headers.get('access-control-allow-origin')).toBeNull();
		expect(response.status).toBeGreaterThan(0);
	});
});

/**
 * this deployment's own origin, which no form names and every form answers.
 *
 * the donation page is a route on this deployment, so the gift it sends is same-origin — and a
 * browser still needs the echo on the answer, because the endpoint sets one or sets none and never
 * distinguishes. the hostname is already accepted by the challenge check (`mintQuote` in
 * $lib/server/donations/quote.ts); this is the second gate on the same donation.
 */
describe('POST /api/v1/forms/:id/donations — this deployment’s own origin', () => {
	beforeEach(async () => {
		// a form ticked onto no site at all, which is the form an organisation with no website of
		// its own has. nothing in `allowed_origins` can make these pass.
		await run(stmt(`update form set allowed_origins = '[]' where id = ?`, FORM_ID));
	});

	it('reads the answer to a gift sent from a form that names no site', async () => {
		const response = await post({}, { origin: OWN });

		// the challenge, which is where every submission in this file ends. what is under test is
		// who may read it, not what it says.
		expect(response.status).toBe(403);
		expect(response.headers.get('access-control-allow-origin')).toBe(OWN);
	});

	it('is granted the preflight a JSON body needs', async () => {
		const response = await preflight(FORM_ID, OWN);

		expect(response.status).toBe(204);
		expect(response.headers.get('access-control-allow-origin')).toBe(OWN);
		expect(response.headers.get('access-control-allow-headers')).toBe('content-type');
	});

	/** compared literally, exactly as a stored line is: a near miss is a miss. */
	it('echoes nothing to a site this deployment’s origin merely resembles', async () => {
		const response = await post({}, { origin: 'https://give.example.workers.dev.attacker.test' });

		expect(response.headers.get('access-control-allow-origin')).toBeNull();
	});
});

describe('POST /api/v1/forms/:id/donations — the status each refusal carries', () => {
	// the first two stop before the challenge, and the third clears it on a solved ALTCHA payload:
	// nothing here reaches the network.
	describe('a stock pledge', () => {
		beforeEach(async () => {
			await run(stmt('delete from pledge_rail'));
			await run(
				stmt(`insert into pledge_rail (id, enabled, brokerage_name, dtc_number, account_number,
				                               account_name, created_at, updated_at)
				      values ('stock', 1, 'Harbor Street Securities', '0164', 'Z12-345678', 'Hope Foundation', 0, 0)`)
			);
		});

		const stock = (over: Record<string, unknown>) => ({
			method: 'stock',
			amountMinor: undefined,
			pledgeId: '0b5f7a52-3d1e-4c8a-9f2b-6e4d1c0a7b93',
			ticker: 'AAPL',
			shares: '50',
			...over
		});

		it('answers 400 naming the field for shares that are not a share count', async () => {
			const response = await post(stock({ shares: '1.0000001' }));

			expect(response.status).toBe(400);
			expect(await response.json()).toMatchObject({
				error: 'pledge_detail_invalid',
				field: 'shares'
			});
			expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		});

		it('answers 422 naming the field for a ticker the list does not hold', async () => {
			const response = await post(stock({ ticker: 'ZZQ' }));

			expect(response.status).toBe(422);
			expect(await response.json()).toMatchObject({ error: 'ticker_not_listed', field: 'ticker' });
		});

		// past the challenge on a solved ALTCHA payload, as the fund gift at the foot of the file is.
		it('answers 409 with no field for a pledge id a gift already holds', async () => {
			await replaceTickers(createDb(client), [
				{ symbol: 'AAPL', name: 'Apple Inc.', exchange: 'Nasdaq', kind: 'company' }
			]);
			await run(
				stmt(
					`insert into contact (id, kind, display_name, primary_email, created_at, updated_at)
					 values ('019fb600-0000-7000-8000-0000000009c1', 'individual', 'James Whitfield',
					         'j.whitfield@example.com', 0, 0)`
				)
			);
			await run(
				stmt(
					`insert into donation (id, contact_id, total_minor, currency, received_at, created_at)
					 values ('0b5f7a52-3d1e-4c8a-9f2b-6e4d1c0a7b93', '019fb600-0000-7000-8000-0000000009c1',
					         10000, 'USD', 0, 0)`
				)
			);
			const issued = await env.ALTCHA.challenge();
			const solution = await solveChallenge({ challenge: issued, deriveKey });
			const altchaPayload = btoa(JSON.stringify({ challenge: issued, solution }));

			const response = await post(stock({ altchaPayload }));

			expect(response.status).toBe(409);
			const answered = await response.json();
			expect(answered).toMatchObject({ error: 'pledge_id_taken' });
			expect(answered).not.toHaveProperty('field');
			await run(stmt(`delete from donation where id = '0b5f7a52-3d1e-4c8a-9f2b-6e4d1c0a7b93'`));
			await run(stmt(`delete from contact where id = '019fb600-0000-7000-8000-0000000009c1'`));
		});
	});

	it('answers 404 for an id this deployment never had', async () => {
		const response = await post({}, { id: 'frm_nosuchform00001' });

		expect(response.status).toBe(404);
		expect(await response.json()).toMatchObject({ error: 'form_not_found' });
	});

	/**
	 * a program page's `pageProgramId` is honoured on the Donation page's form alone, the form
	 * `/programs/{id}` serves, and only for an active program. anything else reads as the form being
	 * unknown: the same status, body and headers, so an archived id, an unknown id and another form
	 * read alike. an active id on the Donation page's form passes on to the spam check, so the field
	 * can still tell a caller an id is active. the program page reads the answer same-origin, which
	 * needs no echo from the form's own sites.
	 */
	describe('a program page’s `pageProgramId`', () => {
		const ACTIVE = '019fb601-0000-7000-8000-000000000002';
		const ARCHIVED = '019fb601-0000-7000-8000-000000000001';
		const OTHER_FORM_ID = 'frm_quoteendpoint02';

		beforeEach(async () => {
			await run(stmt('delete from program'));
			await run(
				stmt(
					`insert into program (id, name, status, archived_at, created_at, updated_at)
					 values (?, 'Clean water', 'archived', 1, 0, 0), (?, 'School meals', 'active', null, 0, 0)`,
					ARCHIVED,
					ACTIVE
				)
			);
			await run(
				stmt(
					`insert into page (id, type, form_id, content, published, first_published_at, created_at, updated_at)
				 values ('pge_donationpage', 'donation_page', ?, '{}', 1, 0, 0, 0)`,
					FORM_ID
				)
			);
			await run(
				stmt(
					`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
				                   suggested_amounts, allowed_origins, created_at, updated_at)
				 values (?, 'Spring appeal', 'live', ?, 'USD', 500, 1000000, '[2500,5000]', ?, 0, 0)`,
					OTHER_FORM_ID,
					revenueAccountId,
					JSON.stringify([ALLOWED])
				)
			);
			// the other form is a live campaign's own, so a page owns it as a page owns FORM_ID.
			await run(
				stmt(
					`insert into page (id, type, name, slug, form_id, content, published, first_published_at, created_at, updated_at)
				 values ('pge_springappeal', 'campaign', 'Spring appeal', 'spring-appeal', ?, '{}', 1, 0, 0, 0)`,
					OTHER_FORM_ID
				)
			);
		});

		/** the refusal as a caller sees it, headers included. */
		async function answerOf(response: Response) {
			return {
				status: response.status,
				body: await response.json(),
				headers: Object.fromEntries(response.headers)
			};
		}

		/** the same submission once `id` matches no form on this deployment. */
		async function unknownFormAnswer(id: string, over: Record<string, unknown>) {
			await run(stmt('delete from page'));
			await run(stmt('delete from form where id = ?', id));
			return answerOf(await post({ formId: id, ...over }, { id }));
		}

		const gifts = async () =>
			(await first<{ n: number }>(stmt('select count(*) as n from donation')))?.n;

		it('takes an active program on the Donation page’s form on to the challenge', async () => {
			const response = await post({ pageProgramId: ACTIVE });

			expect(response.status).toBe(403);
			expect(await response.json()).toMatchObject({ error: 'challenge_failed' });
		});

		it('answers it on a form that is not the Donation page’s exactly as an unknown form, to a site that form names', async () => {
			const over = { formId: OTHER_FORM_ID, pageProgramId: ACTIVE };

			const refused = await answerOf(await post(over, { id: OTHER_FORM_ID }));
			const written = await gifts();

			expect(written).toBe(0);
			expect(refused.status).toBe(404);
			expect(refused).toEqual(await unknownFormAnswer(OTHER_FORM_ID, over));
		});

		it.each([
			['an archived program', ARCHIVED],
			['an id no program has', '019fb601-0000-7000-8000-0000000000ff']
		])(
			'answers %s on the Donation page’s form exactly as an unknown form',
			async (_, pageProgramId) => {
				const refused = await answerOf(await post({ pageProgramId }));
				const written = await gifts();

				expect(written).toBe(0);
				expect(refused.status).toBe(404);
				expect(refused).toEqual(await unknownFormAnswer(FORM_ID, { pageProgramId }));
			}
		);

		it('answers a form that is not the Donation page’s as before when the field is absent', async () => {
			const response = await post({ formId: OTHER_FORM_ID }, { id: OTHER_FORM_ID });

			expect(response.status).toBe(403);
			expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		});
	});

	it('answers 409 for a form that is still a draft, naming Forms', async () => {
		await run(stmt(`update form set status = 'draft' where id = ?`, FORM_ID));

		const response = await post();

		expect(response.status).toBe(409);
		const body = (await response.json()) as { error: string; fix: string };
		expect(body.error).toBe('form_not_published');
		expect(body.fix).toContain('Open Donation forms in /admin');
	});

	/**
	 * a donor on an ended campaign's page submits into this — the page was drawn before it ended.
	 * the fix names Campaigns, since the Forms screen 404s a campaign's row.
	 */
	it.each([
		['never published', 'never_published', /not published/],
		['ended', 'ended', /has ended/]
	] as const)('answers 409 naming Campaigns for a campaign %s', async (_, state, words) => {
		await run(stmt(`update form set status = 'draft' where id = ?`, FORM_ID));
		await campaignOwning(FORM_ID, state);

		const response = await post();

		expect(response.status).toBe(409);
		const body = (await response.json()) as { error: string; message: string; fix: string };
		expect(body.error).toBe('form_not_published');
		expect(body.message).toMatch(words);
		expect(body.fix).toContain('Campaigns in /admin');
		expect(body.fix).not.toContain('Forms');
	});

	it('answers 410 for a form that was retired', async () => {
		await run(stmt(`update form set status = 'archived' where id = ?`, FORM_ID));

		const response = await post();

		expect(response.status).toBe(410);
		expect(await response.json()).toMatchObject({ error: 'form_retired' });
	});

	it('answers 400 for a body the form’s own bounds refuse', async () => {
		const response = await post({ amountMinor: 100 });

		expect(response.status).toBe(400);
		const answered = (await response.json()) as Record<string, unknown>;
		// no `error` code: the fix is in the integrator's own code rather than on any screen, and
		// `API_ERROR_CODES` members each name one.
		expect(answered.error).toBeUndefined();
		expect(answered.message).toContain('amountMinor');
		// the bounds fix and not some other refusal's: what it tells the integrator is where the
		// range is set, and a sentence about minor units instead would send them to the wrong file.
		expect(answered.fix).toContain('smallest and largest gift');
	});

	/**
	 * the bound read off the row rather than written into the case, on both ends.
	 *
	 * what an endpoint that takes money owes instead of a session is an amount checked against the
	 * form record and never against the body (CLAUDE.md), and a case posting a number this file
	 * chose would pass just as well against a constant compiled into the app. so the row is what
	 * says what is out of range, and the submission is one minor unit past it — which is also the
	 * boundary an off-by-one lands on.
	 */
	it.each([
		{ end: 'below the minimum', column: 'min_minor', step: -1 },
		{ end: 'above the maximum', column: 'max_minor', step: 1 }
	])('answers 400 for an amount $end the form record holds', async ({ column, step }) => {
		const row = await first<{ bound: number }>(
			stmt(`select ${column} as bound from form where id = ?`, FORM_ID)
		);
		expect(row?.bound).toBeGreaterThan(0);

		const response = await post({ amountMinor: (row?.bound ?? 0) + step });

		expect(response.status).toBe(400);
		const answered = (await response.json()) as Record<string, unknown>;
		expect(answered.message).toContain('amountMinor');
		// the figure the record holds is in the sentence, so an integrator reads the bound rather
		// than being told to go and look for it.
		expect(String(answered.message) + String(answered.fix)).toContain(String(row?.bound));
	});

	/** and the amount the record does allow gets past the parse entirely. */
	it('takes an amount the form record’s own bounds allow', async () => {
		const row = await first<{ bound: number }>(
			stmt('select min_minor as bound from form where id = ?', FORM_ID)
		);

		const response = await post({ amountMinor: row?.bound });

		// the challenge, which is where every submission in this file ends — so the amount was not
		// what stopped it.
		expect(response.status).toBe(403);
	});

	it('answers 400 for a body that left `consentedToContact` out', async () => {
		const response = await post({ consentedToContact: undefined });

		// the field is three-valued and still required (packages/form/src/v1.ts). an integrator who forgot
		// the question is told which value is missing rather than quietly filed as not-asked.
		expect(response.status).toBe(400);
		const answered = (await response.json()) as Record<string, unknown>;
		expect(answered.message).toContain('consentedToContact');
		expect(answered.fix).toContain('`null`');
	});

	it('takes `consentedToContact: null` from an integrator who never asked', async () => {
		const response = await post({ consentedToContact: null });

		// past the body entirely: 403 is this deployment's challenge answer, which every submission
		// this file makes ends at (see the note at the top). what it proves here is that `null` is
		// not a 400 — the parse accepted it, and where the gift is written is
		// $lib/server/donations/quote.db.spec.ts.
		expect(response.status).toBe(403);
	});

	it('answers 400 for a body that is not JSON at all, readably', async () => {
		const response = await post({}, { raw: 'amountMinor=10000' });

		expect(response.status).toBe(400);
		// the CORS header is the reason this is not refused before the form row is read: a browser
		// cannot read a 4xx body without it.
		expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		expect((await response.json()) as Record<string, unknown>).toMatchObject({
			message: expect.stringContaining('JSON object')
		});
	});

	it('answers 403 naming the ALTCHA challenge where no proof of work came with the gift', async () => {
		const response = await post();

		// no Turnstile pair on this deployment, so ALTCHA is the check and a fresh solve fixes it.
		expect(response.status).toBe(403);
		const answered = (await response.json()) as Record<string, unknown>;
		expect(answered.error).toBe('challenge_failed');
		expect(answered.message).not.toContain('TURNSTILE_');
		expect(answered.fix).toContain('`altchaPayload`');
	});

	it('answers 503 for a solved ALTCHA challenge its spend store could not check, and logs why', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const altcha = createAltcha({
			spendStore: { spend: () => Promise.reject(new Error('spend store unreachable')) }
		});
		const issued = await altcha.challenge();
		const solution = await solveChallenge({ challenge: issued, deriveKey });
		const altchaPayload = btoa(JSON.stringify({ challenge: issued, solution }));

		const response = await post({ altchaPayload }, { altcha });

		// an outage rather than the donor's payload: a fresh challenge would loop them.
		expect(response.status).toBe(503);
		const answered = (await response.json()) as Record<string, unknown>;
		// `challenge_unavailable` publishes no code (`refusalCode` in $lib/server/donations/quote.ts).
		expect(answered.error).toBeUndefined();
		expect(answered.fix).toContain('ALTCHA');
		expect(answered.fix).not.toContain('Turnstile');
		// the store's error is for the log; none of it reaches the donor.
		expect(JSON.stringify(answered)).not.toContain('spend store unreachable');
		expect(logged.mock.calls.flat().join(' ')).toContain('spend store unreachable');
	});

	it('never publishes a deploy-time variable in the body', async () => {
		const response = await post();

		const answered = JSON.stringify(await response.json());
		expect(answered).not.toContain('TURNSTILE_SECRET_KEY');
		expect(answered).not.toContain('STRIPE_SECRET_KEY');
	});
});

/**
 * this endpoint's own bucket, tighter than the surface bucket the layout charges above it.
 *
 * the surface limit bounds a caller against one database read; what a submission costs is a read, a
 * Turnstile verification and a payment intent minted at the processor, so this route carries a
 * limit of its own — sixty a minute against the surface's six hundred (`RATE_LIMITS` in
 * $lib/server/runtime/rate-limiter.ts). the spec env
 * holds the same ordering with smaller numbers (`SPEC_RATE_LIMITS` in $lib/server/runtime/rate-limiter.testing.ts), which is what
 * lets a case here reach this bucket at all.
 *
 * the charge is the first thing the handler does, and where it sits is the design decision worth
 * stating. the surface refusal on ./api.v1.ts is bare — no CORS headers — because decorating it
 * would need the `allowed_origins` read it exists to avoid. that argument does not carry over
 * here: this refusal is aimed at a donor mid-checkout on somebody's site, quite possibly behind a
 * carrier NAT they share with the caller who spent the bucket, and without the echo their browser
 * refuses the response and the embedded runtime can only report that the request never completed
 * (`createQuote` in packages/form/src/embed/api.ts) — a sentence about CORS, for a refusal
 * that has nothing to do with it. so the refusal pays for one read of `allowed_origins` to say what
 * happened. that read is bounded by the surface bucket the layout already charged, which is sized
 * for exactly this: six hundred reads a minute per address is the cost the config endpoint carries
 * on every request anyway.
 */
describe('POST /api/v1/forms/:id/donations — the bucket this endpoint carries', () => {
	/**
	 * asked until refused rather than counted to a number: the bucket size is the deployment's
	 * policy (`RATE_LIMITS` in $lib/server/runtime/rate-limiter.ts) and the spec's is deliberately
	 * smaller, so a case that knew the number would be a case about that table.
	 * `rate-limit.config.spec.ts` is what reads it.
	 */
	async function untilRefused(options: PostOptions): Promise<Response> {
		for (let i = 0; i < 50; i++) {
			const response = await post({}, options);
			if (response.status !== 429) continue;
			// this endpoint's refusal and not the layout's, which is a 429 too and would otherwise
			// answer every case in this block whether or not the charge below it ran at all. the two
			// are told apart by `Vary`: the layout's carries no CORS at all, because building one
			// needs the `allowed_origins` read it exists to avoid, and this one is built from the
			// form's row ($lib/server/api/rate-limit.ts).
			expect(response.headers.get('vary')).toBe('Origin');
			return response;
		}
		throw new Error('50 submissions and the limiter refused none of them');
	}

	it('refuses an address that has submitted too often', async () => {
		const refused = await untilRefused({ limiter: true, ip: '192.0.2.40' });

		expect(refused.status).toBe(429);
		expect(refused.headers.get('retry-after')).toBe('60');
		expect(refused.headers.get('cache-control')).toBe('no-store');
	});

	/**
	 * the id a caller writes is not in the key (`quoteRateLimitKey` in
	 * $lib/server/api/rate-limit.ts), so a scanner inventing a thousand ids spends one bucket and
	 * not a thousand — which is the caller a per-form limit cannot see at all, since an id nothing
	 * matches arrives with no form to attribute it to.
	 *
	 * the refusal does still cost a read: the CORS echo is built from the form's own
	 * `allowed_origins` and the route pays for it before answering. that is the trade the describe
	 * block above states, and it is the reason this bucket is not the layout's.
	 */
	it('counts a caller scanning invented ids in one bucket, not one per id', async () => {
		const known = await post({}, { id: 'frm_nosuchform00001', limiter: true, ip: '192.0.2.41' });
		expect(known.status).toBe(404);

		const refused = await untilRefused({
			id: 'frm_nosuchform00001',
			limiter: true,
			ip: '192.0.2.41'
		});
		expect(refused.status).toBe(429);

		// a fresh id from the same caller does not buy a fresh bucket, and it is still this
		// endpoint's bucket answering rather than the layout's.
		const another = await post({}, { id: 'frm_nosuchform00002', limiter: true, ip: '192.0.2.41' });
		expect(another.status).toBe(429);
		expect(another.headers.get('vary')).toBe('Origin');
	});

	/**
	 * the trade this route takes and the layout does not: the donor's page may read the refusal. the
	 * echo is built from the form's own `allowed_origins`, exactly as every other answer here is, so
	 * the runtime renders the sentence instead of a failure card about a header.
	 */
	it('lets the donor’s page read why the gift was refused', async () => {
		const refused = await untilRefused({ limiter: true, ip: '192.0.2.42' });

		expect(refused.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		expect(refused.headers.get('vary')).toBe('Origin');
		const refusal = (await refused.json()) as Record<string, unknown>;
		// the gift bucket's sentence and not the surface bucket's: a donor who pressed Donate is
		// told nothing was charged, where a page asking in a loop is told nothing about a charge.
		expect(refusal.message).toContain('nothing has been charged');
		expect(refusal.fix).toContain('60');
		// no code, for the same reason every other refusal without one here has none: waiting is not
		// a screen, and every `API_ERROR_CODES` member names one.
		expect(refusal.error).toBeUndefined();
	});

	/**
	 * and the page mid-checkout reads it too, off the deployment's env rather than off the row —
	 * the form here names a site and it is not the page, so nothing in `allowed_origins` answers
	 * this.
	 */
	it('lets this deployment’s own donation page read why the gift was refused', async () => {
		const refused = await untilRefused({
			limiter: true,
			ip: '192.0.2.46',
			origin: OWN
		});

		expect(refused.status).toBe(429);
		expect(refused.headers.get('access-control-allow-origin')).toBe(OWN);
		expect(((await refused.json()) as Record<string, unknown>).fix).toContain('60');
	});

	/** and the echo is still the form's decision, not the refusal's. */
	it('echoes nothing to a site the form does not name', async () => {
		const refused = await untilRefused({
			limiter: true,
			ip: '192.0.2.43',
			origin: 'https://attacker.test'
		});

		expect(refused.status).toBe(429);
		expect(refused.headers.get('access-control-allow-origin')).toBeNull();
	});

	/** two addresses are two buckets, or one caller closes the form on every donor at once. */
	it('leaves another address alone', async () => {
		await untilRefused({ limiter: true, ip: '192.0.2.44' });

		const other = await post({}, { limiter: true, ip: '192.0.2.45' });

		expect(other.status).not.toBe(429);
	});

	/**
	 * a deployment with no `QUOTE_RATE_LIMITER` takes gifts, and that is the decision rather than an
	 * oversight — `isRateLimited` in $lib/server/api/rate-limit.ts is where it is argued. what is
	 * local to this route is that absence leaves nothing unmetered: the layout charged the surface
	 * bucket above it and refuses 500 when that binding is gone.
	 *
	 * the address is spent against the real binding first, and that half is what makes the case
	 * discriminating rather than decorative: without it, a route that charged nothing at all would
	 * pass this identically. the same caller is refused with the binding and served without it.
	 */
	it('takes submissions on a deployment that has no limiter at all', async () => {
		const refused = await untilRefused({ limiter: true, ip: '192.0.2.46' });
		expect(refused.status).toBe(429);

		for (let i = 0; i < 8; i++) {
			const response = await post({}, { limiter: false, ip: '192.0.2.46' });
			expect(response.status).not.toBe(429);
		}
	});

	/**
	 * and the same for a caller the edge attributed no address to, with the binding present.
	 *
	 * under the zone-level "Remove visitor IP headers" managed transform that is every caller of
	 * the deployment at once, so a bucket that counted them would be one tap across every donor
	 * there is — sixty gifts a minute for the whole deployment, held closed by whoever spends it
	 * first. the surface bucket still counts them; this one must not.
	 */
	it('takes submissions from a caller the edge attributed no address to', async () => {
		for (let i = 0; i < 8; i++) {
			const response = await post({}, { limiter: true, ip: 'not-an-address' });
			expect(response.status).not.toBe(429);
		}
	});
});

/**
 * every other method this address answers.
 *
 * react router routes `GET`, `HEAD` and `OPTIONS` to the `loader` and every mutating method to the
 * `action`, so both handlers see verbs this endpoint does not take and both have to say so. the
 * one that matters is `PUT`: unanswered, it would arrive at the `action` and be minted as a
 * submission.
 */
describe('the methods this endpoint does not take', () => {
	async function send(method: string): Promise<Response> {
		const headers = new Headers({ [CLIENT_IP_HEADER]: nextAddress() });
		// a body only where the method takes one, and it is a well-formed one: a route that read
		// the body before the method would then be refusing the verb rather than the JSON.
		const carries = method !== 'GET' && method !== 'HEAD';
		if (carries) headers.set('content-type', 'application/json');
		return surfaceRoutes(
			new Request(`https://give.example.workers.dev/api/v1/forms/${FORM_ID}/donations`, {
				method,
				headers,
				...(carries ? { body: JSON.stringify(body()) } : {})
			}),
			{ env: envWith(STRIPE) }
		);
	}

	it.each(['GET', 'PUT', 'DELETE', 'PATCH'])(
		'answers %s with 405 and what it does take',
		async (method) => {
			const response = await send(method);

			expect(response.status).toBe(405);
			expect(response.headers.get('allow')).toBe('POST, OPTIONS');
			const answered = (await response.json()) as Record<string, unknown>;
			expect(String(answered.message)).toContain(method);
			expect(String(answered.fix)).toContain('POST');
			// no `error` code: every `API_ERROR_CODES` member names the screen that fixes it, and no
			// screen fixes a request made with the wrong verb.
			expect(answered).not.toHaveProperty('error');
		}
	);

	/**
	 * and it costs no read. the answer names no form, so there is no `allowed_origins` to build an
	 * echo from and nothing for a row to decide — a read spent here is one anybody on the internet
	 * can ask for, bounded only by the surface bucket.
	 */
	it('reads nothing to say so', async () => {
		const counted = countingClient();

		const response = await surfaceRoutes(
			new Request(`https://give.example.workers.dev/api/v1/forms/${FORM_ID}/donations`, {
				headers: { [CLIENT_IP_HEADER]: nextAddress() }
			}),
			{ client: counted.client }
		);

		expect(response.status).toBe(405);
		expect(counted.statements()).toBe(0);
	});
});

describe('POST /api/v1/forms/:id/donations — what a refused submission costs', () => {
	it('takes nothing, and writes nothing, on any of these', async () => {
		await post();
		await post({ amountMinor: 100 });

		const gifts = await first<{ n: number }>(stmt('select count(*) as n from donation'));
		const payments = await first<{
			n: number;
		}>(stmt('select count(*) as n from payment'));
		expect(gifts?.n).toBe(0);
		expect(payments?.n).toBe(0);
	});

	/**
	 * and no commitment, on any path out of this endpoint.
	 *
	 * a `recurring_plan` row is written by the first charge that settles and by
	 * $lib/server/donations/collect.ts alone (CLAUDE.md). this endpoint authorizes a repeating gift
	 * at the processor and records the gift for it — but no commitment, because an authorization is
	 * not a collection and a plan minted here would claim a commitment the donor's bank may still
	 * refuse.
	 *
	 * the repeating submission below is refused at the challenge like every other case in this
	 * file, so what this holds is the near half of the rule — nothing on the way in mints one. the
	 * far half, a commitment created at the processor and still no row, is
	 * `$lib/server/donations/quote.db.spec.ts`'s, against an injected port.
	 */
	it('writes no commitment for a repeating gift it did not collect', async () => {
		await post({ frequency: 'monthly' });

		const plans = await first<{
			n: number;
		}>(stmt('select count(*) as n from recurring_plan'));
		expect(plans?.n).toBe(0);
	});
});

/**
 * a capability of this deployment that lapsed after the donor's page was served.
 *
 * the served config is cached and reaches pages this deployment cannot recall, so a submission
 * carrying a rail the account has since stopped being approved for is charged rather than refused
 * (CLAUDE.md). the fixture is the state that produces it: the edge entry both the served config
 * and this endpoint read is emptied, so the deployment offers no rail at all, and the body still
 * asks for one.
 *
 * driven through the real cache seam rather than a port answer, because that is the seam the
 * narrowing happens at: `readPublishedConfig` mints no refusal over an empty rail list, and
 * `parseQuoteRequest` gates a submitted rail against `OFFERED_PAYMENT_METHODS` whole rather than
 * against the served list ($lib/server/donations/quote-input.ts). this is the case that says the
 * endpoint composes neither of them into one.
 *
 * what is asserted is that the rail was not what stopped it — the submission reaches the
 * challenge, which is where every case in this file ends. the refusal it must not be is
 * `invalid_request`, which is 400, and the other is the config route's own 503 over an
 * unrenderable config, which carries `payments_not_configured`.
 */
describe('POST /api/v1/forms/:id/donations — the capability it does not gate on', () => {
	const RAIL_KEY = new Request('https://give.example.workers.dev/__offered-rails');

	it('charges a gift on a rail this deployment no longer offers', async () => {
		await edge.put(
			RAIL_KEY,
			new Response('[]', {
				headers: { 'content-type': 'application/json', 'cache-control': 'max-age=300' }
			})
		);

		try {
			const response = await post({ method: 'card' });

			expect(response.status).toBe(403);
			expect(await response.json()).toMatchObject({ error: 'challenge_failed' });
		} finally {
			// the entry is the zone's and outlives this case: left behind, every case after it would
			// be served a rail list nothing else asked for.
			await edge.delete(RAIL_KEY);
		}
	});

	// no served config offers Venmo on a repeating cadence (`venmoIsOffered` in
	// packages/form/src/checkout.machine.ts), and a submission that names the pair anyway is the
	// cached-page case above: charged rather than refused.
	it('charges a Venmo gift on a repeating cadence no form offers it on', async () => {
		const response = await post({ method: 'venmo', frequency: 'monthly' });

		expect(response.status).toBe(403);
		expect(await response.json()).toMatchObject({ error: 'challenge_failed' });
	});
});

/**
 * the two refusals a donor-advised fund answers with, the only cases in this file that go past the
 * challenge.
 *
 * the route builds the real Chariot adapter and the real `verifyTurnstile`, so both are reached
 * through a scripted `fetch` rather than an injected port: siteverify honours the token on the
 * form's own site, and Create Grant answers what Chariot answers. `SPEC_RATE_LIMITS` in $lib/server/runtime/rate-limiter.testing.ts
 * sets `unstubGlobals`, so the stub is gone before the next case.
 */
describe('POST /api/v1/forms/:id/donations — a fund gift the fund refuses', () => {
	const CHARIOT = {
		CHARIOT_API_KEY: 'notarealchariotkey',
		CHARIOT_CONNECT_ID: 'notarealconnectid',
		CHARIOT_WEBHOOK_SECRET: 'notarealsigningsecret',
		TURNSTILE_SITE_KEY: '0xSITE',
		TURNSTILE_SECRET_KEY: '0xSECRET'
	};
	const fundGift = {
		method: 'daf',
		authorizationId: 'cfe09e64-6a74-4dab-a565-361185a6f248',
		authorizedMinor: 10_000
	};

	function chariotAnswers(grant: Response): void {
		vi.stubGlobal('fetch', async (input: Request | string | URL, init?: RequestInit) => {
			const request = input instanceof Request ? input : new Request(String(input), init);
			if (request.url.startsWith('https://challenges.cloudflare.com/')) {
				return Response.json({ success: true, hostname: new URL(ALLOWED).hostname });
			}
			if (request.method === 'POST' && new URL(request.url).pathname.endsWith('/grants')) {
				return grant.clone();
			}
			return Response.json({ title: 'Not Found' }, { status: 404 });
		});
	}

	it('answers 409 for an approval the fund no longer holds', async () => {
		chariotAnswers(Response.json({ title: 'Gone' }, { status: 410 }));

		const response = await post(fundGift, { vars: CHARIOT });

		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({ error: 'daf_authorization_expired' });
		expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
	});

	it('answers 422 for an amount the fund will not grant', async () => {
		chariotAnswers(
			Response.json(
				{ title: 'Bad Request', detail: 'amount exceeds the fund balance' },
				{ status: 400 }
			)
		);

		const response = await post(fundGift, { vars: CHARIOT });

		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({ error: 'daf_grant_declined' });
		expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
	});

	// the same gift on a deployment holding no Turnstile pair: past the challenge on a solved ALTCHA
	// payload, and refused by it on that payload a second time.
	it('takes a solved ALTCHA challenge once, and refuses it the second time', async () => {
		chariotAnswers(Response.json({ title: 'Gone' }, { status: 410 }));
		const { TURNSTILE_SITE_KEY: _, TURNSTILE_SECRET_KEY: __, ...noTurnstile } = CHARIOT;
		const issued = await env.ALTCHA.challenge();
		const solution = await solveChallenge({ challenge: issued, deriveKey });
		const altchaPayload = btoa(JSON.stringify({ challenge: issued, solution }));

		const taken = await post({ ...fundGift, altchaPayload }, { vars: noTurnstile });
		expect(taken.status).toBe(409);

		const replayed = await post({ ...fundGift, altchaPayload }, { vars: noTurnstile });
		expect(replayed.status).toBe(403);
		expect(await replayed.json()).toMatchObject({ error: 'challenge_failed' });
	});
});

/**
 * the three refusals a crypto gift answers with, past the challenge through the real NOWPayments
 * adapter behind a scripted `fetch`: 422, because the donor's own choice of coin or amount is what
 * moves it, and nothing about the deployment is wrong.
 */
describe('POST /api/v1/forms/:id/donations — a crypto gift NOWPayments will not take', () => {
	const NOWPAYMENTS = {
		NOWPAYMENTS_API_KEY: 'notarealnowpaymentskey',
		NOWPAYMENTS_OUTCOME_CURRENCY: 'btc',
		NOWPAYMENTS_IPN_SECRET: 'notarealipnsecret',
		TURNSTILE_SITE_KEY: '0xSITE',
		TURNSTILE_SECRET_KEY: '0xSECRET'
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
	/** the edge entries a crypto boot writes, which outlive the case unless deleted. */
	const KEPT = ['/__offered-rails', '/__payable-coins'].map(
		(path) => new Request(`https://give.example.workers.dev${path}`)
	);

	/** an account taking BTC, answering the pricing and creating calls `pricing` scripts. */
	function stubAccount(pricing: (path: string) => Response | undefined = () => undefined) {
		vi.stubGlobal('fetch', async (input: Request | string | URL, init?: RequestInit) => {
			const request = input instanceof Request ? input : new Request(String(input), init);
			if (request.url.startsWith('https://challenges.cloudflare.com/')) {
				return Response.json({ success: true, hostname: new URL(ALLOWED).hostname });
			}
			const path = new URL(request.url).pathname;
			if (path === '/v1/merchant/coins') return Response.json({ selectedCurrencies: ['BTC'] });
			if (path === '/v1/full-currencies') return Response.json({ currencies: [BTC] });
			return pricing(path) ?? Response.json({ message: 'unscripted' }, { status: 500 });
		});
	}

	it('answers 422 naming a coin the account does not take', async () => {
		stubAccount();

		try {
			const response = await post({ method: 'crypto', coin: 'doge' }, { vars: NOWPAYMENTS });

			expect(response.status).toBe(422);
			const answered = (await response.json()) as Record<string, unknown>;
			expect(answered).toMatchObject({ error: 'coin_not_accepted' });
			expect(String(answered.message)).toContain('`doge`');
			expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
		} finally {
			await Promise.all(KEPT.map((key) => edge.delete(key)));
		}
	});

	// $12.9010644 is NOWPayments' floor for the coin; the form shows it under the amount box.
	it('answers 422 stating the least gift the coin takes, in cents', async () => {
		stubAccount((path) => {
			if (path === '/v1/estimate') return Response.json({ estimated_amount: '0.0001' });
			if (path === '/v1/min-amount') {
				return Response.json({ min_amount: 0.0002, fiat_equivalent: 12.9010644 });
			}
			return undefined;
		});

		try {
			const response = await post({ method: 'crypto', coin: 'btc' }, { vars: NOWPAYMENTS });

			expect(response.status).toBe(422);
			expect(await response.json()).toMatchObject({
				error: 'below_minimum',
				minAmountMinor: 1291
			});
		} finally {
			await Promise.all(KEPT.map((key) => edge.delete(key)));
		}
	});

	// the rate moved between the estimate and the create, and NOWPayments' refusal names no figure.
	it('answers 422 stating no least gift where NOWPayments named none', async () => {
		stubAccount((path) => {
			if (path === '/v1/estimate') return Response.json({ estimated_amount: '0.001' });
			if (path === '/v1/min-amount') {
				return Response.json({ min_amount: 0.0002, fiat_equivalent: 12.9010644 });
			}
			if (path === '/v1/payment') {
				return Response.json(
					{ code: 'AMOUNT_MINIMAL_ERROR', message: 'Amount is less than minimal' },
					{ status: 400 }
				);
			}
			return undefined;
		});

		try {
			const response = await post({ method: 'crypto', coin: 'btc' }, { vars: NOWPAYMENTS });

			expect(response.status).toBe(422);
			const answered = await response.json();
			expect(answered).toMatchObject({ error: 'below_minimum' });
			expect(answered).not.toHaveProperty('minAmountMinor');
		} finally {
			await Promise.all(KEPT.map((key) => edge.delete(key)));
		}
	});
});
