import { describe, expect, it } from 'vitest';
import { SUGGESTED_DEDUCTIBILITY_STATEMENT } from '@better-giving/operator/deductibility';
import { readFormConfig } from '@better-giving/form/config';
import { PAYPAL_RAILS, type PledgeRail, STRIPE_RAILS } from '@better-giving/form/embed/rails';
import { EVERY_WAY_TO_GIVE, type GivingChoice } from '../../forms/giving-choice';
import { OFFERED_PAYMENT_METHODS } from '../../forms/offered-rails';
import { FORM_STATUS_LABELS } from '../../forms/statuses';
import { postableFromAccount, type PostableAccountId } from '../db/postable';
import type { OrgProfile } from '../db/schema';
import {
	PAYPAL_US_FEE_RULES_CHARITY,
	PAYPAL_US_FEE_RULES_STANDARD,
	servedFeeRules,
	STRIPE_US_FEE_RULES
} from '../payments/fees';
import type { FormRecord } from './form-input';
import { publishedConfig, renderableConfig, type PublishedConfigSources } from './published-config';
import { type PayableCoin, type PaymentMethod, WALLET_METHODS } from '@better-giving/form/v1';
import { chosen } from '../../forms/giving-choice.testing';

// the refusals, every one of them decidable without a database. the composer that reads the two
// rows is in `published-config.db.spec.ts`; everything here is the judgement it wraps.
//
// each case asserts its own `reason`, not merely that something was refused. `/api/v1` writes a
// different 4xx body per reason and CLAUDE.md requires each to name the offending value and
// where to fix it — so a spec that could not tell two refusals apart is a spec that would let
// the endpoint answer a draft form with a message about Stripe.

const FORM_ID = 'frm_publishedcfg001';

/**
 * how often a gift may repeat, as this deployment answers it.
 *
 * an argument rather than a column: `offeredCadences` in ./offered-cadences.ts reads it off the
 * processor's account, and every case here that is not about the cadences takes the answer a
 * deployment that has set up recurring gifts gives.
 */
const SERVED_CADENCES = ['one_time', 'monthly', 'yearly'] as const;

/**
 * the fund a stored form points at, minted through the door `../db/postable.ts` documents
 * rather than cast: a `form` row carries the brand on that column, so a fixture standing in for
 * one has to arrive at it the same way. nothing below reads the value — it is here because
 * `FormRecord` is the shape the composer hands over, and a fixture that is not one would be
 * testing a shape this function never sees.
 */
const REVENUE_ACCOUNT_ID = postableId('acc-revenue');

function postableId(id: string): PostableAccountId {
	const branded = postableFromAccount({ id, isPostable: true });
	if (branded === null) throw new Error(`a postable row did not mint a postable id for ${id}`);
	return branded;
}

function formRecord(overrides: Partial<FormRecord> = {}): FormRecord {
	return {
		id: FORM_ID,
		name: 'General Fund',
		status: 'live',
		revenueAccountId: REVENUE_ACCOUNT_ID,
		minMinor: 500,
		maxMinor: 1000000,
		currency: 'USD',
		suggestedAmounts: [2500, 5000, 10000],
		allowedOrigins: ['https://acme.org'],
		// on the record because the editor's program group saves them. nothing served reads either
		// yet — what a form does about causes reaches a donor in a later slice.
		programMode: 'none',
		programId: null,
		benefitDescription: null,
		benefitValueMinor: null,
		amountLabels: [],
		goalMinor: null,
		landingUrl: null,
		brandColour: null,
		givingChoice: null,
		...overrides
	};
}

function orgProfile(overrides: Partial<OrgProfile> = {}): OrgProfile {
	return {
		id: 'default',
		legalName: 'Hope Foundation',
		taxId: '12-3456789',
		addressLine1: '1 Hope Street',
		addressLine2: null,
		city: 'Springfield',
		region: 'IL',
		postalCode: '62701',
		country: 'US',
		deductibilityStatement: 'No goods or services were provided in exchange for this gift.',
		mission: null,
		vision: null,
		brandColour: null,
		socialLinks: [],
		logoImageId: null,
		bannerImageId: null,
		receiptMessage: null,
		website: null,
		createdAt: new Date(0),
		updatedAt: new Date(0),
		...overrides
	};
}

/** a deployment whose Stripe pair is set, each key in its own slot. */
const TURNSTILE = {
	TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
	TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA'
};

const STRIPE = {
	STRIPE_SECRET_KEY: 'sk_test_abc',
	STRIPE_PUBLISHABLE_KEY: 'pk_test_abc',
	STRIPE_WEBHOOK_SECRET: 'whsec_abc'
};

/** a deployment holding PayPal's pair, its listener id, and no Stripe key at all. */
const PAYPAL = {
	PAYPAL_CLIENT_ID: 'notarealclientid',
	PAYPAL_CLIENT_SECRET: 'notarealclientsecret',
	PAYPAL_WEBHOOK_ID: 'WH-notareallistener'
};

/** a deployment holding NOWPayments' values, its IPN secret, and no other processor's. */
const NOWPAYMENTS = {
	NOWPAYMENTS_API_KEY: 'notarealnowpaymentskey',
	NOWPAYMENTS_OUTCOME_CURRENCY: 'usdttrc20',
	NOWPAYMENTS_IPN_SECRET: 'notarealipnsecret'
};

/** a deployment with every processor ready to settle a gift. */
const EVERY_PROCESSOR = {
	...STRIPE,
	...PAYPAL,
	...NOWPAYMENTS,
	CHARIOT_API_KEY: 'notarealchariotkey',
	CHARIOT_CONNECT_ID: 'notarealconnectid',
	CHARIOT_WEBHOOK_SECRET: 'notarealchariotsecret'
};

describe('publishedConfig — refusals', () => {
	/**
	 * an id nothing matches, which is what a mistyped `form` attribute looks like from here.
	 *
	 * the id is echoed whole — it sits in the org's own public HTML and is quoted back by
	 * unauthenticated requests, so there is nobody a truncated one withholds it from, and the
	 * whole point of the message is letting someone compare it against what they pasted.
	 */
	it('refuses an id no form carries, naming the id', () => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: null,
			owner: null,
			profile: orgProfile(),
			env: STRIPE
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('form_not_found');
		expect(result.error.message).toContain(FORM_ID);
	});

	/**
	 * a draft form serves nothing, which is what makes `status` mean something at all.
	 *
	 * the accepted cost is that a snippet pasted ahead of publication renders nothing until the
	 * form is flipped live — the create and edit screens hand out the snippet in draft on
	 * purpose, so this is the sentence that explains an empty space on a site.
	 */
	it('refuses a draft form, naming the status and the screen that publishes it', () => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord({ status: 'draft' }),
			owner: null,
			profile: orgProfile(),
			env: STRIPE
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('form_not_published');
		expect(result.error.message).toContain('inactive');
		expect(result.error.fix).toContain('Donation forms');
		expect(result.error.fix).toContain(FORM_STATUS_LABELS.live);
	});

	it('refuses an unpublished campaign’s settings, saying it was taken down and how it comes back', () => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord({ status: 'draft' }),
			owner: { type: 'campaign', name: 'Winter coats', state: 'unpublished' },
			profile: orgProfile(),
			env: STRIPE
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('form_not_published');
		expect(result.error.message).toContain('unpublished');
		expect(result.error.fix).toContain('published again');
	});

	/**
	 * a retired form is a different answer from a draft one, and the difference is the fix.
	 *
	 * a draft is published from the screen that edits it; a retired form cannot be — the three
	 * `updateForm*` group writes and `archiveForm` in ./queries.ts all refuse a row with
	 * `archived_at` set, and this repo
	 * has no write that clears it. so the only way forward is a new form and a new snippet, and a
	 * refusal that collapsed the two would send someone to a page with no box that helps.
	 */
	it('refuses a retired form with its own reason, not the draft one', () => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord({ status: 'archived' }),
			owner: null,
			profile: orgProfile(),
			env: STRIPE
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('form_retired');
		expect(result.error.fix).not.toContain(FORM_STATUS_LABELS.live);
	});

	/**
	 * both bounds or nothing. the columns are nullable — `parseFormInput` refuses a blank on
	 * either, so no /admin save produces one, but a row written by a statement run by hand or
	 * an importer can — and `readFormConfig` in packages/form/src/config.ts refuses the same shape at the
	 * far end. served, it would be a form that renders and then refuses every amount a donor
	 * types, with nothing on the screen saying why.
	 *
	 * the inverted pair is here for the same reason even though `form_min_max_minor_check` in
	 * ../db/schema.ts makes it unstorable: this function's input is a `FormRecord`, not a row, so
	 * the constraint is not on this path.
	 */
	it.each([
		{ label: 'no smallest gift', bounds: { minMinor: null }, names: 'min_minor' },
		{ label: 'no largest gift', bounds: { maxMinor: null }, names: 'max_minor' },
		{
			label: 'neither bound',
			bounds: { minMinor: null, maxMinor: null },
			names: 'min_minor'
		},
		{
			label: 'a smallest gift above the largest',
			bounds: { minMinor: 20000, maxMinor: 5000 },
			names: '20000'
		}
	])('refuses a form with $label, naming $names', ({ bounds, names }) => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord(bounds),
			owner: null,
			profile: orgProfile(),
			env: STRIPE
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('form_unservable');
		expect(result.error.message).toContain(names);
	});

	/**
	 * a bound of zero, which the table stores and the donation form will not read.
	 *
	 * `form_min_minor_check` in ../db/schema.ts is `is null or >= 0`, so a 0 is a value that
	 * reaches this function — while `readFormConfig` in packages/form/src/config.ts reads both bounds
	 * through `wholeAtLeast(value, 1)` and returns `null` for the entire config when either falls
	 * below it. served, that is exactly the silently blank donation form this module exists to
	 * prevent, on a page nobody here can see.
	 *
	 * refused at 1 and not at `MIN_AMOUNT_MINOR` in ./form-input.ts, which is 50. the contract
	 * here is to refuse what the client refuses and nothing more: refusing at the larger figure
	 * would turn away a config the donation form would have rendered perfectly well.
	 */
	it.each([
		{ label: 'a smallest gift of zero', bounds: { minMinor: 0 }, names: 'min_minor' },
		{ label: 'a largest gift of zero', bounds: { maxMinor: 0 }, names: 'max_minor' }
	])('refuses a form with $label, naming the column and the value', ({ bounds, names }) => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord(bounds),
			owner: null,
			profile: orgProfile(),
			env: STRIPE
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('form_unservable');
		expect(result.error.message).toContain(`${names} is 0`);
	});

	/**
	 * the identity a gift is solicited under, which a served config may not omit. `readFormConfig` in
	 * packages/form/src/config.ts drops the whole config over any one of these, so serving one short
	 * is serving a form that will not render — and two of the three are legitimately absent on a
	 * fresh deployment, which is what makes this the likeliest refusal of the six rather than an
	 * exotic one.
	 *
	 * a blank string counts as absent, not just `null`. `org_profile`'s per-column `not_blank`
	 * checks make one unstorable, so these two rows are not a hole in the table — they are the
	 * claim that this function's answer does not depend on a constraint declared in another file,
	 * since its input is an `OrgProfile` value and nothing in that type records that the
	 * constraint ran.
	 */
	it.each([
		{ label: 'no profile saved at all', profile: null, names: 'legal_name' },
		{
			label: 'a blank registered name',
			profile: orgProfile({ legalName: '  ' }),
			names: 'legal_name'
		},
		{ label: 'no EIN', profile: orgProfile({ taxId: null }), names: 'tax_id' },
		{ label: 'a blank EIN', profile: orgProfile({ taxId: '' }), names: 'tax_id' }
	])('refuses a deployment with $label, naming $names', ({ profile, names }) => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord(),
			owner: null,
			profile,
			env: STRIPE
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('org_profile_incomplete');
		expect(result.error.message).toContain(names);
		expect(result.error.fix).toContain('on the Organization page');
	});

	/**
	 * no publishable key, no card field: it is the value the form's payment SDK is initialised
	 * with, and `readFormConfig` drops a config whose `provider` has no key. the secret key is
	 * checked here too because the next request the form makes is the one that charges, and a
	 * config served for a deployment that cannot charge is a form that fails at the last step.
	 */
	it.each([
		{
			label: 'no publishable key',
			env: { STRIPE_SECRET_KEY: 'sk_test_a' },
			names: 'STRIPE_PUBLISHABLE_KEY'
		},
		{
			label: 'no secret key',
			env: { STRIPE_PUBLISHABLE_KEY: 'pk_test_a' },
			names: 'STRIPE_SECRET_KEY'
		},
		{ label: 'no Stripe keys at all', env: {}, names: 'STRIPE_PUBLISHABLE_KEY' },
		{
			// the deployment whose operator filled one processor's boxes and half of the other's. a
			// refusal has to name the half that is missing rather than the processor that is whole,
			// or it reads as this app having lost the values they typed.
			label: 'PayPal’s client id and neither secret',
			env: { PAYPAL_CLIENT_ID: 'notarealclientid' },
			names: 'PAYPAL_CLIENT_SECRET'
		}
	])('refuses a deployment with $label, naming $names', ({ env, names }) => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord(),
			owner: null,
			profile: orgProfile(),
			env
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('payments_not_configured');
		expect(result.error.message).toContain(names);
	});

	/**
	 * the fix names the processor the operator is actually setting up.
	 *
	 * the message names every value that is short and this names where they come from, so it is the
	 * half that can send somebody to a dashboard they hold no account on. a half-filled pair is the
	 * choice this deployment has already made, and a deployment holding neither has made none —
	 * which is the one case where both are named.
	 */
	it.each([
		{
			label: 'PayPal’s client id alone',
			env: { PAYPAL_CLIENT_ID: 'notarealclientid' },
			names: 'PayPal',
			omits: 'Stripe'
		},
		{
			label: 'Stripe’s secret key alone',
			env: { STRIPE_SECRET_KEY: 'sk_test_abc' },
			names: 'Stripe',
			omits: 'PayPal'
		}
	])('sends a deployment holding $label to $names and nowhere else', ({ env, names, omits }) => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord(),
			owner: null,
			profile: orgProfile(),
			env
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error.fix).toContain(names);
		expect(result.error.fix).not.toContain(omits);
	});

	it('offers a deployment holding neither processor both, saying either finishes the job', () => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord(),
			owner: null,
			profile: orgProfile(),
			env: {}
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error.fix).toContain('Stripe');
		expect(result.error.fix).toContain('PayPal');
		expect(result.error.fix).toContain('Any one processor is enough on its own.');
	});

	/**
	 * an account approved for no rail is served by this ladder, not refused by it.
	 *
	 * the guard for that list is `renderableConfig` below, and it is deliberately not here:
	 * `mintQuote` in ../donations/quote.ts shares this function, so a refusal minted at this level
	 * lands on a donor's POST and turns away a gift already in flight. this case is the half of that
	 * pin living where the decision would have to be reintroduced.
	 */
	it('serves a deployment whose account can charge no rail, leaving the refusal to the route', () => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: [],
			coins: [],
			form: formRecord(),
			owner: null,
			profile: orgProfile(),
			env: STRIPE
		});
		expect(result.ok).toBe(true);
		expect(result.ok && result.config.paymentMethods).toEqual([]);
	});
});

/**
 * the row on the way back out, which is what keeps the endpoint to one read.
 *
 * `allowed_origins` decides the CORS headers on every answer, and a browser cannot read a 4xx
 * body without `Access-Control-Allow-Origin` — so a refusal handed back without its row is a
 * refusal the page that asked for it never sees, and re-reading the row to get the origins is a
 * second query on a public, unauthenticated endpoint.
 */
describe('publishedConfig — the row it carries out', () => {
	it.each([
		{ label: 'a draft form', form: formRecord({ status: 'draft' }) },
		{ label: 'a retired form', form: formRecord({ status: 'archived' }) },
		{ label: 'a form with no amount bounds', form: formRecord({ minMinor: null }) }
	])('carries the row back with the refusal of $label', ({ form }) => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form,
			owner: null,
			profile: orgProfile(),
			env: STRIPE
		});
		expect(result.ok).toBe(false);
		expect(result.form?.allowedOrigins).toEqual(['https://acme.org']);
	});

	// the refusals that are about the deployment rather than the form still carry it: the request
	// named a real form, so the page that asked has origins to be answered against.
	it.each([
		{ label: 'an incomplete organisation profile', sources: { profile: null } },
		{ label: 'unset Stripe keys', sources: { env: {} } }
	])('carries the row back when $label is what refused', ({ sources }) => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord(),
			owner: null,
			profile: orgProfile(),
			env: STRIPE,
			...sources
		});
		expect(result.ok).toBe(false);
		expect(result.form?.allowedOrigins).toEqual(['https://acme.org']);
	});

	/**
	 * the one refusal with no row, and no origins is the correct answer to it: there is nothing to
	 * read `allowed_origins` from, so nobody is authorised to read the body cross-origin.
	 */
	it('carries no row when no form matched the id', () => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: null,
			owner: null,
			profile: orgProfile(),
			env: STRIPE
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('form_not_found');
		expect(result.form).toBeNull();
	});

	it('carries the row alongside a config it agrees to serve', () => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord(),
			owner: null,
			profile: orgProfile(),
			env: STRIPE
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.form.allowedOrigins).toEqual(['https://acme.org']);
		expect(result.form.id).toBe(result.config.formId);
	});
});

/**
 * the one rule the config route adds on top of the ladder, and the one it must not share.
 *
 * every case here is about the same question asked from the other side: `readFormConfig` in
 * packages/form/src/config.ts drops a config offering no rail, so the route that hands a body to it refuses
 * rather than serving one — while the donation path, which shares `publishedConfig` above, goes on
 * charging. the donor half of that pin is `mintQuote() — a rail the account has stopped offering` in
 * ../donations/quote.db.spec.ts.
 */
describe('renderableConfig', () => {
	/** the served config as the ladder answers it, before this rule is applied. */
	const ladder = (rails: readonly PaymentMethod[]) =>
		publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails,
			coins: [],
			form: formRecord(),
			owner: null,
			profile: orgProfile(),
			env: STRIPE
		});

	it('refuses a config offering no rail, naming the rails and the screen', () => {
		const result = renderableConfig(ladder([]));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('payments_not_configured');
		expect(result.error.fix).toContain(
			'Under Payments, open the processor’s page, read the standing'
		);
		// the row still comes back: the endpoint answers this 4xx with CORS headers taken from
		// `allowed_origins`, and a body a browser cannot read is a refusal that reaches nobody.
		expect(result.form?.allowedOrigins).toEqual(['https://acme.org']);
	});

	/**
	 * the sentence names the account that answered and the rails that account settles.
	 *
	 * a PayPal-only deployment has no Stripe account to have its standings read, and card, bank
	 * debit and the two wallets are rails nothing here could mint whatever their standing — so a
	 * message naming either sends an operator to look for a screen that does not exist.
	 */
	it('names the processor whose account answered and only its own rails', () => {
		const result = renderableConfig(
			publishedConfig({
				id: FORM_ID,
				cadences: SERVED_CADENCES,
				program: null,
				rails: [],
				coins: [],
				form: formRecord(),
				owner: null,
				profile: orgProfile(),
				env: PAYPAL
			})
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error.message).toContain('PayPal');
		expect(result.error.message).not.toContain('Stripe');
		for (const rail of PAYPAL_RAILS) expect(result.error.message).toContain(rail);
		for (const rail of STRIPE_RAILS) expect(result.error.message).not.toContain(rail);
	});

	/** a NOWPayments-only deployment, whose crypto rail was withdrawn for want of a coin. */
	const nowpaymentsOnly = (coins: readonly PayableCoin[] | null) =>
		renderableConfig(
			publishedConfig({
				id: FORM_ID,
				cadences: ['one_time'],
				program: null,
				rails: ['crypto'],
				coins,
				form: formRecord(),
				owner: null,
				profile: orgProfile(),
				env: NOWPAYMENTS
			})
		);

	it('says NOWPayments did not answer where its coins could not be read, and to try again', () => {
		const result = nowpaymentsOnly(null);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('payments_not_configured');
		expect(result.error.message).toContain('NOWPayments did not answer');
		expect(result.error.fix).toContain('Try again');
		expect(result.error.fix).not.toContain('standing');
	});

	it('says the NOWPayments account has no coin switched on where the read answered none', () => {
		const result = nowpaymentsOnly([]);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error.message).toContain('NOWPayments account has no coin');
		expect(result.error.fix).toContain('NOWPayments dashboard');
		expect(result.error.fix).not.toContain('Try again');
	});

	/** the served config with the pledge rails Payments has switched on, beside no processor rail. */
	const pledgesOnly = (pledgeRails: readonly PledgeRail[]) =>
		publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: [],
			coins: [],
			pledgeRails,
			form: formRecord(),
			owner: null,
			profile: orgProfile(),
			env: STRIPE
		});

	it('passes a config offering the pledge rails alone', () => {
		for (const rails of [['stock'], ['stock', 'ira_qcd']] as const) {
			const answered = pledgesOnly(rails);
			expect(renderableConfig(answered)).toBe(answered);
			expect(answered.ok && answered.config.paymentMethods).toEqual(rails);
		}
	});

	it('refuses a form that gives something back where the one processor takes no such gift', () => {
		const result = renderableConfig(
			publishedConfig({
				id: FORM_ID,
				cadences: ['one_time'],
				program: null,
				rails: ['crypto'],
				coins: [USDT],
				form: formRecord({ benefitDescription: 'two gala tickets', benefitValueMinor: 500 }),
				owner: null,
				profile: orgProfile(),
				env: NOWPAYMENTS
			})
		);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('payments_not_configured');
		expect(result.error.fix).toContain('take the benefit off the form');
	});

	it.each([
		{ label: 'both rails', rails: OFFERED_PAYMENT_METHODS },
		{ label: 'one rail', rails: ['card'] as const }
	])('passes a config offering $label through untouched', ({ rails }) => {
		const answered = ladder(rails);
		expect(renderableConfig(answered)).toBe(answered);
	});

	/**
	 * a refusal the ladder already made is carried through as itself.
	 *
	 * the rails are empty on every refusing branch — nothing above assembles a config — so a rule
	 * that read the list without checking `ok` first would answer a draft form with a message about
	 * Stripe capabilities, which is the wrong screen and the wrong `error` code on the wire.
	 */
	it('carries an earlier refusal through under its own reason', () => {
		const draft = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: [],
			coins: [],
			form: formRecord({ status: 'draft' }),
			owner: null,
			profile: orgProfile(),
			env: STRIPE
		});
		const result = renderableConfig(draft);
		expect(result.ok).toBe(false);
		expect(result.ok === false && result.reason).toBe('form_not_published');
	});
});

/** a coin the account enabled, as `listPayableCoins` reads it. */
const USDT = {
	coin: 'usdttrc20',
	name: 'Tether USD (Tron)',
	network: 'trx',
	ticker: 'usdt',
	memoRequired: false,
	// the adapter carries both on every coin it reads, false where the processor's list flags
	// neither, so a coin without them is not a shape this module is ever handed.
	popular: false,
	stablecoin: false
};

/** the config a live form on a fully configured deployment produces. */

/** the four placeholders `.env.example` ships. */
const PLACEHOLDER_MAIL = {
	SMTP_HOST: 'smtp.example.org',
	SMTP_USERNAME: 'REPLACE_ME',
	SMTP_PASSWORD: 'REPLACE_ME',
	MAIL_FROM: 'donations@example.org'
};

/** a host, login, password and from-address that are not those placeholders. */
const DELIVERING_MAIL = {
	SMTP_HOST: 'mail.example.org',
	SMTP_USERNAME: 'apikey',
	SMTP_PASSWORD: 'pw',
	MAIL_FROM: 'giving@riverbanktrust.org'
};

/** the served config without `receipts`, which the donation form's reader does not copy. */
function withoutReceipts(value: object): object {
	const { receipts: _receipts, ...rest } = value as { receipts?: unknown };
	return rest;
}

function served(sources: Partial<PublishedConfigSources> = {}) {
	const result = publishedConfig({
		id: FORM_ID,
		cadences: SERVED_CADENCES,
		program: null,
		rails: OFFERED_PAYMENT_METHODS,
		coins: [USDT],
		form: formRecord(),
		owner: null,
		profile: orgProfile(),
		env: EVERY_PROCESSOR,
		...sources
	});
	if (!result.ok) throw new Error(`expected a config, got ${result.reason}`);
	return result.config;
}

describe('publishedConfig — the config it serves', () => {
	it('carries the form’s own amounts', () => {
		expect(served()).toMatchObject({
			formId: FORM_ID,
			minAmountMinor: 500,
			maxAmountMinor: 1000000
		});
	});

	it('offers the form’s own currency alone, with its presets and the served prices', () => {
		const config = served();

		expect(config.currencies).toEqual([
			{
				code: 'USD',
				suggestedAmountsMinor: [2500, 5000, 10000],
				feeRules: servedFeeRules(PAYPAL_US_FEE_RULES_STANDARD)
			}
		]);
	});

	/**
	 * with nothing chosen, how often a gift may repeat is the deployment's answer.
	 *
	 * over rows differing on other axes this function reads, because a single fixture would pass this
	 * whatever the source was: the served value moves with the argument and with nothing else on the
	 * row.
	 */
	it.each([
		{ label: 'a deployment that can collect a repeating gift', cadences: SERVED_CADENCES },
		{ label: 'a deployment that cannot', cadences: ['one_time'] as const }
	])('serves the cadences $label was read as offering', ({ cadences }) => {
		expect(served({ cadences }).frequencies).toEqual([...cadences]);
		expect(served({ cadences, form: formRecord({ suggestedAmounts: [] }) }).frequencies).toEqual([
			...cadences
		]);
	});

	// a donor picks a cadence before a rail, and the form drops every one-time rail on a repeating
	// cadence (`pledgeIsOffered` and its neighbours in packages/form/src/checkout.machine.ts).
	it.each([
		{ label: 'IRA (QCD) alone', rails: [], pledgeRails: ['ira_qcd'] as const },
		{
			label: 'only one-time rails',
			rails: ['venmo', 'daf', 'crypto'] as const,
			pledgeRails: ['stock', 'ira_qcd'] as const
		}
	])('serves one-time alone on a deployment that can repeat a gift, offering $label', (sources) => {
		const config = served({ cadences: SERVED_CADENCES, ...sources });
		expect(config.frequencies).toEqual(['one_time']);
		expect(config.paymentMethods).toEqual([...sources.rails, ...sources.pledgeRails]);
	});

	it('serves one-time gifts alone on a form that gives something back, by the rails that take one', () => {
		const config = served({
			cadences: SERVED_CADENCES,
			rails: ['card', 'ach', 'paypal', 'daf', 'crypto'],
			pledgeRails: ['stock', 'ira_qcd'],
			form: formRecord({ benefitDescription: 'two gala tickets', benefitValueMinor: 500 })
		});

		expect(config.frequencies).toEqual(['one_time']);
		expect(config.paymentMethods).toEqual(['card', 'ach', 'paypal']);
	});

	it('states what the form gives back, over the organisation’s own wording', () => {
		const config = served({
			form: formRecord({ benefitDescription: 'two gala tickets', benefitValueMinor: 500 }),
			profile: orgProfile({ deductibilityStatement: 'Nothing was given in return.' })
		});

		expect(config.deductibilityStatement).toBe(
			'In return for this gift you receive two gala tickets, with an estimated fair market value ' +
				'of $5. Only the part of your gift above $5 is tax-deductible.'
		);
	});

	it('serves every cadence beside one rail that repeats a gift', () => {
		expect(
			served({ cadences: SERVED_CADENCES, rails: ['paypal'], pledgeRails: ['ira_qcd'] }).frequencies
		).toEqual([...SERVED_CADENCES]);
	});

	/**
	 * with nothing chosen, the rails are this deployment's, and the answer does not move with the rest of
	 * the row.
	 *
	 * over rows differing on other axes this function reads, because a single fixture would pass this
	 * whatever the source was.
	 */
	it.each([
		{ label: 'the default fixture', form: formRecord() },
		{
			label: 'no suggested amounts and the tightest bounds',
			form: formRecord({ suggestedAmounts: [], minMinor: 1, maxMinor: 1 })
		}
	])('serves the deployment’s own rails over a row holding $label', ({ form }) => {
		expect(served({ form }).paymentMethods).toEqual(OFFERED_PAYMENT_METHODS);
	});

	/**
	 * with nothing chosen, which rails are served is the deployment's answer and never the
	 * repository's constant.
	 *
	 * the same shape the cadences are held to above, and the defect it closes is the one
	 * ../payments/rail-chargeability.ts's header names: the processor enforces none of the operator's
	 * switches on a charge this app mints, so a form offering a rail the account is not approved for
	 * is a donor picking Bank and meeting a failure at the last step, on a page nobody here can see.
	 * `offeredRails` in ./offered-rails.ts is what reads it.
	 *
	 * over rows differing on another axis this function reads, because a single fixture would pass
	 * this whatever the source was.
	 */
	it.each([
		{ label: 'both rails', rails: OFFERED_PAYMENT_METHODS },
		{ label: 'cards alone', rails: ['card'] as const }
	])('serves the rails $label was read as offering', ({ rails }) => {
		expect(served({ rails }).paymentMethods).toEqual([...rails]);
		expect(served({ rails, form: formRecord({ suggestedAmounts: [] }) }).paymentMethods).toEqual([
			...rails
		]);
	});

	/**
	 * crypto is served with the coins to pick, or not at all: a donor offered the rail with nothing
	 * to send is a form that stops at the coin picker (`readFormConfig` in packages/form/src/config.ts
	 * withdraws it the same way).
	 */
	it('serves crypto with the coins the account enabled', () => {
		const config = served({ rails: ['card', 'crypto'], coins: [USDT] });

		expect(config.paymentMethods).toEqual(['card', 'crypto']);
		expect(config.coins).toEqual([USDT]);
	});

	it('withdraws crypto where no coin was read, and serves no coin list', () => {
		const config = served({ rails: ['card', 'crypto'], coins: [] });

		expect(config.paymentMethods).toEqual(['card']);
		expect(config).not.toHaveProperty('coins');
	});

	/**
	 * a processor with its notice value unset charges a donor and never hears of it, so its rails and
	 * its coins are left out beside one that is ready, which is what Payments says of it.
	 */
	it.each([
		['Stripe', 'STRIPE_WEBHOOK_SECRET', ['card', 'ach', 'apple_pay', 'google_pay']],
		['PayPal', 'PAYPAL_WEBHOOK_ID', ['paypal', 'venmo']],
		['Chariot', 'CHARIOT_WEBHOOK_SECRET', ['daf']],
		['NOWPayments', 'NOWPAYMENTS_IPN_SECRET', ['crypto']]
	] as const)('leaves out the rails of %s while %s is unset', (_label, notice, rails) => {
		const { [notice]: _unset, ...env } = EVERY_PROCESSOR;
		const config = served({ env });
		const without: readonly PaymentMethod[] = rails;

		expect(config.paymentMethods).toEqual(
			OFFERED_PAYMENT_METHODS.filter((rail) => !without.includes(rail))
		);
		expect('coins' in config).toBe(notice !== 'NOWPAYMENTS_IPN_SECRET');
	});

	it('names only a ready processor where it offers no rail', () => {
		const { NOWPAYMENTS_IPN_SECRET: _unset, ...coins } = NOWPAYMENTS;
		const result = renderableConfig(
			publishedConfig({
				id: FORM_ID,
				cadences: SERVED_CADENCES,
				program: null,
				rails: ['crypto'],
				coins: [USDT],
				form: formRecord(),
				owner: null,
				profile: orgProfile(),
				env: { ...STRIPE, ...coins }
			})
		);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error.message).toContain('Stripe');
		expect(result.error.message).not.toContain('NOWPayments');
	});

	it('serves no coin list on a deployment not offering crypto', () => {
		expect(served({ rails: ['card'], coins: [USDT] })).not.toHaveProperty('coins');
	});

	it('carries the organisation’s identity from the saved profile', () => {
		expect(served()).toMatchObject({
			orgLegalName: 'Hope Foundation',
			ein: '12-3456789',
			deductibilityStatement: 'No goods or services were provided in exchange for this gift.'
		});
	});

	/**
	 * the sentence a served config carries, on a deployment that has never written one.
	 *
	 * the column is unseeded and no screen asks for it, so the standard 501(c)(3) wording is what
	 * is served — a form is refused for a missing legal name or EIN and never for
	 * this, and `SUGGESTED_DEDUCTIBILITY_STATEMENT` is the whole of what "unwritten" means.
	 */
	it.each([
		{ label: 'never written', stored: null },
		{ label: 'written blank by hand', stored: '  ' }
	])('serves the standard wording where the statement is $label', ({ stored }) => {
		const config = served({ profile: orgProfile({ deductibilityStatement: stored }) });
		expect(config.deductibilityStatement).toBe(SUGGESTED_DEDUCTIBILITY_STATEMENT);
	});

	it('serves an organisation’s own wording ahead of the standard one', () => {
		const own = 'Your gift funds the clinic and nothing was given in return.';
		expect(
			served({ profile: orgProfile({ deductibilityStatement: own }) }).deductibilityStatement
		).toBe(own);
	});

	/**
	 * the publishable key and nothing else about Stripe. `name` is what tells an adapter which
	 * SDK to reach for — the vendor is data on this contract rather than a field named after one.
	 *
	 * a set of one, because this deployment holds one processor's keys: the field is plural so that
	 * a deployment holding two names both, and a deployment holding one says exactly what it said
	 * when the field was singular.
	 */
	it('names the payment provider and hands over the publishable key', () => {
		expect(served({ env: STRIPE }).providers).toEqual([
			{ name: 'stripe', publishableKey: 'pk_test_abc' }
		]);
	});

	/**
	 * a deployment holding PayPal's credentials and its listener id is served on PayPal.
	 *
	 * PayPal's client id is the browser half as well as part of the server pair, so one variable
	 * short is a form that cannot be drawn. the key handed over is that client id — it is the half
	 * that is public, and the secret never crosses to a browser (CLAUDE.md). the listener id is
	 * what hears a payment settle; without it the form is refused below.
	 */
	it('serves a deployment holding PayPal’s credentials and PAYPAL_WEBHOOK_ID', () => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord(),
			owner: null,
			profile: orgProfile(),
			env: PAYPAL
		});

		expect(result.ok && result.config.providers).toEqual([
			{
				name: 'paypal',
				publishableKey: 'notarealclientid',
				sdkUrl: 'https://www.paypal.com/web-sdk/v6/core'
			}
		]);
	});

	it('does not serve a form on PayPal without PAYPAL_WEBHOOK_ID', () => {
		const { PAYPAL_WEBHOOK_ID: _, ...keys } = PAYPAL;
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord(),
			owner: null,
			profile: orgProfile(),
			env: keys
		});

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('payments_not_configured');
		expect(result.error.message).toContain('PAYPAL_WEBHOOK_ID');
	});

	/**
	 * a deployment holding NOWPayments' values and its IPN secret is served, with no provider named.
	 *
	 * a crypto gift starts no script on the donor's page, so nothing is owed to `providers`: the
	 * deployment can settle a gift from its server half and the IPN secret, and refusing it would
	 * send an operator to set values they have already set.
	 */
	it('serves a deployment holding NOWPayments’ values and NOWPAYMENTS_IPN_SECRET', () => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord(),
			owner: null,
			profile: orgProfile(),
			env: NOWPAYMENTS
		});

		expect(result.ok && result.config.providers).toEqual([]);
	});

	it('omits askDonorAddress when off and includes true when on', () => {
		const off = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord(),
			owner: null,
			profile: orgProfile(),
			env: STRIPE,
			askDonorAddress: false
		});
		const on = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord(),
			owner: null,
			profile: orgProfile(),
			env: STRIPE,
			askDonorAddress: true
		});

		expect(off.ok && 'askDonorAddress' in off.config).toBe(false);
		expect(on.ok && on.config.askDonorAddress).toBe(true);
	});

	it('does not serve a form on NOWPayments without NOWPAYMENTS_IPN_SECRET', () => {
		const { NOWPAYMENTS_IPN_SECRET: _, ...keys } = NOWPAYMENTS;
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord(),
			owner: null,
			profile: orgProfile(),
			env: keys
		});

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('payments_not_configured');
		expect(result.error.message).toContain('NOWPAYMENTS_IPN_SECRET');
	});

	it('does not serve a form on Stripe keys without STRIPE_WEBHOOK_SECRET', () => {
		const { STRIPE_WEBHOOK_SECRET: _, ...keys } = STRIPE;
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord(),
			owner: null,
			profile: orgProfile(),
			env: keys
		});

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('payments_not_configured');
		expect(result.error.message).toContain('STRIPE_WEBHOOK_SECRET');
	});

	it('does not serve a form on Chariot without CHARIOT_WEBHOOK_SECRET', () => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [],
			form: formRecord(),
			owner: null,
			profile: orgProfile(),
			env: { CHARIOT_API_KEY: 'notarealchariotkey', CHARIOT_CONNECT_ID: 'notarealconnectid' }
		});

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('payments_not_configured');
		expect(result.error.message).toContain('CHARIOT_WEBHOOK_SECRET');
	});

	/**
	 * the fee rules are the repo constants, served whole.
	 *
	 * each rail's rule asserted by identity rather than by value, because the point is that nothing
	 * between the constants and the wire gets to reshape one: a rail dropped or a rate rounded on
	 * the way out is a fee line quoting a number the processor does not charge. the table itself is
	 * composed per served config (`servedFeeRules` in ../payments/fees.ts), so identity is the
	 * claim to make about the rules inside it rather than about the object holding them.
	 */
	it('serves the published fee rules unchanged, rail by rail', () => {
		const { feeRules } = served().currencies[0];

		for (const rail of STRIPE_RAILS) expect(feeRules[rail]).toBe(STRIPE_US_FEE_RULES[rail]);
		for (const rail of PAYPAL_RAILS) {
			expect(feeRules[rail]).toBe(PAYPAL_US_FEE_RULES_STANDARD[rail]);
		}
	});

	/**
	 * which PayPal table a donor is quoted from is the one thing about PayPal's pricing this
	 * deployment cannot read off the account, so it comes off a deploy-time answer
	 * (`paypalFeeRules` in ../payments/fees.ts). the Stripe half is untouched by it: the two tables
	 * price disjoint rails.
	 */
	it('quotes PayPal’s rails at the charity rate where the organisation is approved for it', () => {
		const { feeRules } = served({ env: { ...STRIPE, PAYPAL_CHARITY_RATE_APPROVED: 'true' } })
			.currencies[0];

		for (const rail of PAYPAL_RAILS) expect(feeRules[rail]).toBe(PAYPAL_US_FEE_RULES_CHARITY[rail]);
		for (const rail of STRIPE_RAILS) expect(feeRules[rail]).toBe(STRIPE_US_FEE_RULES[rail]);
	});

	/**
	 * `optional` is served rather than stored, and no `form` column decides it.
	 *
	 * `DEFAULT_COVERS_FEE` in packages/form/src/value.ts is `true` and `payerCoversFee` beside it returns
	 * the donor's own answer, falling back to that default — so the fee line is opt-out with the box
	 * already ticked. that is a donor toggle with an on-by-default, not a per-form setting, which is
	 * why nothing in /admin offers it. `optional` is the only member of `FEE_COVERAGE_MODES`, and
	 * the field stays on the wire because `v1` is add-never-rename (CLAUDE.md).
	 */
	it('serves fee coverage as optional, the donor-toggle mode', () => {
		expect(served().feeCoverage).toBe('optional');
	});

	/**
	 * the locale is sent rather than left to the client's fallback.
	 *
	 * `FormConfig` types it as a required string, and a response that omits a field its own
	 * contract calls required is a response the type describes wrongly — the client's fallback at
	 * `readFormConfig` is there for a garbled response, not as this endpoint's storage. the value
	 * is fixed because there is no column behind it and every form is USD (`FORM_CURRENCY` in
	 * `$lib/forms/amounts.ts`); a form denominated elsewhere is what makes it data.
	 */
	it('states the locale explicitly', () => {
		expect(served().locale).toBe('en-US');
	});

	// the sitekey is public by design — it is rendered into the widget — and optional on the
	// contract, so a deployment without the pair serves a config with no such field rather than a
	// field holding an empty string, which `readFormConfig` would drop anyway.
	it('passes the Turnstile sitekey through, and no ALTCHA address, where the pair is set', () => {
		const config = served({ env: { ...STRIPE, ...TURNSTILE } });
		expect(config).toHaveProperty('turnstileSiteKey', '1x00000000000000000000AA');
		expect(config).not.toHaveProperty('altchaChallengeUrl');
	});

	it('serves the ALTCHA challenge address, and no sitekey, where the pair is unset', () => {
		const config = served();
		expect(config).not.toHaveProperty('turnstileSiteKey');
		expect(config).toHaveProperty('altchaChallengeUrl', `/api/v1/forms/${FORM_ID}/challenge`);
	});

	// half a pair cannot verify a token, so the form is told to run the check that can.
	it('serves ALTCHA where only the sitekey is set', () => {
		const config = served({ env: { ...STRIPE, TURNSTILE_SITE_KEY: '1x00000000000000000000AA' } });
		expect(config).not.toHaveProperty('turnstileSiteKey');
		expect(config).toHaveProperty('altchaChallengeUrl');
	});

	/**
	 * the claim this module exists for, made end to end.
	 *
	 * the config goes through `JSON.stringify`/`parse` and then through the client's own reader,
	 * because that is the exact path it takes to a donation form: anything this side serves that
	 * `readFormConfig` drops is a form that renders nothing on a site nobody here can see. a
	 * round trip is what catches a field that survives an object comparison and not a serialise —
	 * an `undefined`, a `Date`, a `Map`.
	 *
	 * over every shape that is actually served rather than over the default fixture alone, and
	 * that is the difference between this case holding the claim and merely appearing to. one
	 * comfortable row exercises one point in the middle of the space; the reader's disagreements
	 * live at its edges — a bound at the smallest value it will take, an empty suggested list, an
	 * optional field present and absent. run on the fixture alone, this passes over a bound of `0`
	 * that is served here and dropped there.
	 */
	it.each([
		{ label: 'the default fixture', sources: {} },
		{
			label: 'bounds at the smallest value the reader accepts',
			sources: { form: formRecord({ minMinor: 1, maxMinor: 1, suggestedAmounts: [1] }) }
		},
		{
			label: 'a deployment that cannot collect a repeating gift',
			sources: { cadences: ['one_time'] as const }
		},
		{
			label: 'no suggested amounts at all',
			sources: { form: formRecord({ suggestedAmounts: [] }) }
		},
		{
			label: 'a deployment with a Turnstile pair',
			sources: { env: { ...STRIPE, ...TURNSTILE } }
		},
		{
			// the ordinary deployment, and the one the embed's reader would drop whole: it requires
			// `deductibilityStatement` and hard-nulls a config that omits it, which is why the
			// fallback is applied before the config is built rather than after it is read.
			label: 'a profile that has never carried a deductibility statement',
			sources: { profile: orgProfile({ deductibilityStatement: null }) }
		},
		{
			label: 'a form pinned to one cause',
			sources: { program: { mode: 'pinned', name: 'Clean water' } as const }
		},
		{
			label: 'a form offering a donor the choice',
			sources: {
				program: {
					mode: 'choice',
					options: [{ id: '019fb300-0000-7000-8000-0000000000a1', name: 'Clean water' }]
				} as const
			}
		}
	])('produces a config the donation form’s own reader accepts, with $label', ({ sources }) => {
		const config = served(sources);
		const read = readFormConfig(JSON.parse(JSON.stringify(config)));
		expect(read).not.toBeNull();
		if (read === null) return;
		// `readFormConfig` keeps `receipts` only when it is boolean true
		// (packages/form/src/config.ts) and drops a false, so the comparison is over the fields
		// it rebuilds either way.
		expect(withoutReceipts(read)).toEqual(withoutReceipts(config));
	});

	it('serves receipts as false when mail is still the placeholders', () => {
		expect(served({ env: { ...STRIPE, ...PLACEHOLDER_MAIL } })).toMatchObject({ receipts: false });
	});

	it('serves receipts as true when mail is a real host, login, password and from-address', () => {
		expect(served({ env: { ...STRIPE, ...DELIVERING_MAIL } })).toMatchObject({ receipts: true });
	});

	/**
	 * the cause, in the two shapes `Program` in packages/form/src/v1.ts admits and the absence that
	 * is neither.
	 *
	 * the shape arrives already read (`PublishedConfigSources.program`), so what is held here is the
	 * one judgement this half makes over it: a `choice` offering nothing is served as no program at
	 * all, because that is how `readFormConfig` reads it — a select drawn over no options is a
	 * question with no answers, and the config would carry a control the donation form then drops.
	 */
	it('serves a pinned cause as the name a donor reads', () => {
		expect(served({ program: { mode: 'pinned', name: 'Clean water' } }).program).toEqual({
			mode: 'pinned',
			name: 'Clean water'
		});
	});

	it('serves a choice as the options in the order they were read', () => {
		const options = [
			{ id: '019fb300-0000-7000-8000-0000000000a1', name: 'Clean water' },
			{ id: '019fb300-0000-7000-8000-0000000000a2', name: 'School meals' }
		];
		expect(served({ program: { mode: 'choice', options } }).program).toEqual({
			mode: 'choice',
			options
		});
	});

	it('omits the key entirely for a choice with nothing to choose from', () => {
		expect(served({ program: { mode: 'choice', options: [] } })).not.toHaveProperty('program');
	});

	it('omits the key entirely for a form that names no cause', () => {
		expect(served()).not.toHaveProperty('program');
	});
});

describe('the payment methods and frequencies staff chose', () => {
	const COIN: PayableCoin = {
		coin: 'btc',
		ticker: 'btc',
		name: 'Bitcoin',
		network: 'btc',
		popular: true,
		stablecoin: false,
		memoRequired: false
	};
	const EVERYTHING = [...OFFERED_PAYMENT_METHODS, 'stock', 'ira_qcd'];
	const served = (
		siteChoice: GivingChoice | null,
		givingChoice: GivingChoice | null = null,
		over: Partial<PublishedConfigSources> = {},
		form: Partial<FormRecord> = {}
	) => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: OFFERED_PAYMENT_METHODS,
			coins: [COIN],
			pledgeRails: ['stock', 'ira_qcd'],
			form: formRecord({ givingChoice, ...form }),
			owner: null,
			profile: orgProfile(),
			env: EVERY_PROCESSOR,
			siteChoice,
			...over
		});
		if (!result.ok) throw new Error(result.error.message);
		const { paymentMethods, frequencies, methodFrequencies } = result.config;
		return { paymentMethods, frequencies, methodFrequencies, renders: renderableConfig(result).ok };
	};

	it('are everything, in the default order, where nothing is saved', () => {
		expect(served(null)).toEqual({
			paymentMethods: EVERYTHING,
			frequencies: SERVED_CADENCES,
			renders: true
		});
	});

	it('stand in the same order once everything is ticked as where nothing is saved', () => {
		const inOrder = (choice: GivingChoice | null) =>
			served(choice).paymentMethods.filter(
				(method) => !WALLET_METHODS.some((wallet) => wallet === method)
			);
		expect(inOrder(EVERY_WAY_TO_GIVE)).toEqual(inOrder(null));
	});

	it('reach donors in the site’s order, the wallets beside card', () => {
		expect(served(chosen(['paypal', 'stock', 'card'], ['one_time', 'monthly']))).toMatchObject({
			paymentMethods: ['paypal', 'stock', 'card', 'apple_pay', 'google_pay'],
			frequencies: ['one_time', 'monthly']
		});
	});

	it('say which methods are taken less often than the form offers', () => {
		expect(
			served([
				{ method: 'card', frequencies: ['one_time'] },
				{ method: 'venmo', frequencies: ['one_time'] },
				{ method: 'paypal', frequencies: ['one_time', 'monthly'] },
				{ method: 'ach', frequencies: [] }
			])
		).toEqual({
			paymentMethods: ['card', 'apple_pay', 'google_pay', 'venmo', 'paypal'],
			frequencies: ['one_time', 'monthly'],
			methodFrequencies: {
				card: ['one_time'],
				apple_pay: ['one_time'],
				google_pay: ['one_time']
			},
			renders: true
		});
	});

	it('are the form’s own where it has them, less what the site turned off', () => {
		expect(
			served(
				chosen(['card', 'ach', 'paypal'], ['one_time', 'yearly']),
				chosen(['venmo', 'paypal', 'ach'], ['one_time', 'monthly'])
			)
		).toMatchObject({ paymentMethods: ['paypal', 'ach'], frequencies: ['one_time'] });
	});

	it('leave out a method the account cannot take, which is back in its place once it can', () => {
		const choice: GivingChoice = chosen(['ach', 'paypal', 'card']);
		expect(served(choice, null, { rails: ['ach'] }).paymentMethods).toEqual(['ach']);
		expect(served(choice, null, { rails: ['ach', 'paypal'] }).paymentMethods).toEqual([
			'ach',
			'paypal'
		]);
	});

	it('leave out a method that gives once where only repeating gifts are ticked', () => {
		expect(served(chosen(['venmo', 'daf', 'paypal'], ['monthly']))).toEqual({
			paymentMethods: ['paypal'],
			frequencies: ['monthly'],
			renders: true
		});
	});

	it('are cut again on a form that gives something back', () => {
		expect(
			served(
				chosen(['daf', 'venmo', 'card'], ['one_time', 'monthly']),
				null,
				{},
				{ benefitDescription: 'two gala tickets', benefitValueMinor: 400 }
			)
		).toMatchObject({
			paymentMethods: ['venmo', 'card', 'apple_pay', 'google_pay'],
			frequencies: ['one_time']
		});
	});

	it.each([
		['no method chosen can be taken', chosen(['paypal']), {}],
		[
			'the only frequency chosen cannot be collected',
			chosen(['card'], ['monthly']),
			{ cadences: ['one_time'] }
		]
	] as const)('draw no form where %s, and say the choice is why', (_, choice, over) => {
		const result = publishedConfig({
			id: FORM_ID,
			cadences: SERVED_CADENCES,
			program: null,
			rails: ['card'],
			coins: [],
			form: formRecord(),
			owner: null,
			profile: orgProfile(),
			env: EVERY_PROCESSOR,
			siteChoice: choice,
			...over
		});
		// a gift already in flight still reads its config.
		expect(result.ok).toBe(true);
		const refused = renderableConfig(result);
		expect(refused.ok || refused.reason).toBe('payments_not_configured');
		expect(refused.ok || refused.error.message).toContain('chosen for this form');
	});
});
