import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createDb, type Db } from '$lib/server/db/client';
import { client, first, run, stmt } from '$lib/server/db/database.testing';
import { edgeCache } from '$lib/server/edge-cache.testing';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';
import { readFormPreview } from './preview';
import { chosen } from '../../forms/giving-choice.testing';

/** a deployment whose Stripe values are set, which is one that can take cards. */
const env = readEnv(
	{
		STRIPE_SECRET_KEY: 'sk_test_abc',
		STRIPE_PUBLISHABLE_KEY: 'pk_test_abc',
		STRIPE_WEBHOOK_SECRET: 'whsec_abc'
	},
	specRateLimiters()
);
const ORIGIN = 'https://giving.example.org';
const FORM_ID = 'frm_previewtest00001';

let db: Db;
let revenueAccountId: string;

beforeAll(async () => {
	db = createDb(client);
	const row = await first<{ id: string }>(
		stmt(`select id from account where is_postable = 1 and code = '4110'`)
	);
	if (!row) throw new Error('no 4110 account in the seeded chart of accounts');
	revenueAccountId = row.id;
});

beforeEach(async () => {
	// what the processor would answer about its methods is not what these cases are about.
	vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
	// kept for minutes, so an earlier case's processors would answer for this one's.
	await edgeCache().delete(new Request(`${ORIGIN}/__offered-rails`));
	for (const table of ['page', 'form', 'org_profile']) {
		await run(stmt(`delete from ${table}`));
	}
	await run(
		stmt(
			`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
			                   suggested_amounts, allowed_origins, created_at, updated_at)
			 values (?, 'In mywebsite.com', 'draft', ?, 'USD', 500, 1000000, '[2500,5000]', '[]', 0, 0)`,
			FORM_ID,
			revenueAccountId
		)
	);
	await run(
		stmt(`insert into org_profile (id, legal_name, tax_id, created_at, updated_at)
		 values ('default', 'Hope Foundation', '12-3456789', 0, 0)`)
	);
});

it('draws an inactive form from its saved settings', async () => {
	await run(stmt(`update form set goal_minor = 500000`));

	expect(await readFormPreview(db, env, FORM_ID, ORIGIN)).toMatchObject({
		kind: 'form',
		config: {
			formId: FORM_ID,
			currencies: [{ code: 'USD', suggestedAmountsMinor: [2500, 5000] }],
			goal: { goalMinor: 500_000, raisedMinor: 0 }
		}
	});
});

it('says why there is no form to draw', async () => {
	const preview = await readFormPreview(db, readEnv({}, specRateLimiters()), FORM_ID, ORIGIN);
	expect(preview).toMatchObject({
		kind: 'refused',
		message: expect.stringContaining('cannot take a donation'),
		noMethod: 'methods'
	});
});

it('says the choice is what is short where the form chose only what cannot be taken here', async () => {
	await run(stmt('update form set ways_to_give = ?', JSON.stringify(chosen(['paypal']))));
	expect(await readFormPreview(db, env, FORM_ID, ORIGIN)).toMatchObject({
		kind: 'refused',
		noMethod: 'choice'
	});
});

it('says whether NOWPayments alone is short of a coin or cannot take the benefit', async () => {
	const nowpayments = readEnv(
		{
			NOWPAYMENTS_API_KEY: 'notarealnowpaymentskey',
			NOWPAYMENTS_OUTCOME_CURRENCY: 'usdttrc20',
			NOWPAYMENTS_IPN_SECRET: 'notarealipnsecret'
		},
		specRateLimiters()
	);
	expect(await readFormPreview(db, nowpayments, FORM_ID, ORIGIN)).toMatchObject({
		kind: 'refused',
		noMethod: 'coins'
	});

	await run(stmt(`update form set benefit_description = 'A tote bag', benefit_value_minor = 100`));
	expect(await readFormPreview(db, nowpayments, FORM_ID, ORIGIN)).toMatchObject({
		kind: 'refused',
		noMethod: 'benefit'
	});
});

it('answers a sentence when a read fails, so the editor around it still opens', async () => {
	const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
	const broken = new Proxy(db, {
		get() {
			throw new Error('the database is away');
		}
	});
	expect(await readFormPreview(broken, env, FORM_ID, ORIGIN)).toEqual({
		kind: 'refused',
		message: 'The preview could not be loaded. Reload the page to try again.',
		noMethod: null
	});
	expect(logged).toHaveBeenCalledOnce();
});
