import { FREQUENCIES } from '@better-giving/form/v1';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GivingChoice } from '$lib/forms/giving-choice';
import { chosen } from '$lib/forms/giving-choice.testing';
import { boxesOf } from '$lib/forms/giving-choice-input';
import { createDb, type Db } from '$lib/server/db/client';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { edgeCache } from '$lib/server/edge-cache.testing';
import { readGivingChoice, saveGivingChoice } from '$lib/server/payments/giving-choice';
import { disablePledgeRail, enablePledgeRail } from '$lib/server/payments/pledge-rails';
import type {
	PaymentProvider,
	ProcessorName,
	RecurringGiftStanding
} from '$lib/server/payments/provider';
import {
	ACCOUNTS_ORIGIN,
	NOWPAYMENTS_VALUES,
	nowpaymentsAccount,
	STRIPE_WEBHOOK_SECRET,
	stripeAccount
} from '$lib/server/payments/stand-in-accounts.testing';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import { deployedBindings, signInAsDeployer, signInAsMember } from '../staff-session.testing';
import * as layout from './_app';
import * as processorPage from './_app.admin.payments.$processor';
import * as screen from './_app.admin.payments._index';
import type { Route } from './+types/_app.admin.payments._index';

// Payments, its server half, against a real database, through the protected layout — who is signed
// in is what every answer here turns on, and the session gate is that layout's middleware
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
/** Stripe's own page, where repeating gifts are set up. */
let onStripe: RouteRequester;
let deployer: string;

beforeAll(() => {
	db = createDb(client);
	request = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/payments', module: screen }
	]);
	onStripe = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/payments/:processor', module: processorPage }
	]);
});

beforeEach(async () => {
	stub.ports = {};
	for (const table of ['auth_member_invitation', 'auth_session', 'auth_user']) {
		await run(stmt(`delete from ${table}`));
	}
	deployer = await signInAsDeployer(db, DEPLOYMENT);
});

const SCREEN = '/admin/payments';

function get(cookie: string, env: Env = deployed()): Promise<Response> {
	return request(new Request(`${ORIGIN}${SCREEN}`, { headers: { cookie } }), { env });
}

function post(cookie: string, body: FormData, env: Env = deployed()): Promise<Response> {
	return request(
		new Request(`${ORIGIN}${SCREEN}`, {
			method: 'POST',
			headers: { cookie, origin: ORIGIN },
			body
		}),
		{ env }
	);
}

/** a body naming one of this screen's forms, with its boxes. */
function bodyOf(form: string, boxes: Record<string, string | readonly string[]> = {}): FormData {
	const body = new FormData();
	body.set('__form_id__', form);
	for (const [name, value] of Object.entries(boxes)) {
		for (const one of typeof value === 'string' ? [value] : value) body.append(name, one);
	}
	return body;
}

/** the screen as the loader draws it for the deployer. */
async function drawn(env: Env = deployed()): Promise<Drawn> {
	const response = await get(deployer, env);
	expect(response.status).toBe(200);
	return (await response.json()) as Drawn;
}

/** the loader's answer as it crosses the wire, which is JSON of exactly this. */
type Drawn = Route.ComponentProps['loaderData'];

/** a deployment holding no processor key at all, which is every fork before payments are set up. */
const NO_STRIPE = { STRIPE_SECRET_KEY: undefined, STRIPE_PUBLISHABLE_KEY: undefined };

/** the deployment with its signing secret, which every case about a working Stripe holds. */
const STRIPE_SET = deployed({ STRIPE_WEBHOOK_SECRET });

/** each processor's standing, in the order the screen lists them. */
const standings = async (env: Env) =>
	(await drawn(env)).processors.map(({ processor, standing }) => [processor, standing]);

describe('where each processor stands', () => {
	it('is not set up on every one, in the order they are listed, with no key in .env', async () => {
		expect((await drawn(deployed(NO_STRIPE))).processors).toEqual([
			{ processor: 'stripe', label: 'Stripe', standing: 'not_set_up' },
			{ processor: 'paypal', label: 'PayPal', standing: 'not_set_up' },
			{ processor: 'chariot', label: 'Chariot', standing: 'not_set_up' },
			{ processor: 'nowpayments', label: 'NOWPayments', standing: 'not_set_up' }
		]);
	});

	it('says nothing of one that works, beside the ones not set up', async () => {
		stub.ports.stripe = await stripeAccount();

		expect(await standings(STRIPE_SET)).toEqual([
			['stripe', null],
			['paypal', 'not_set_up'],
			['chariot', 'not_set_up'],
			['nowpayments', 'not_set_up']
		]);
	});

	it('says one whose notice value is not in .env takes no gifts', async () => {
		stub.ports.stripe = await stripeAccount({ endpoint: null });

		expect((await standings(deployed()))[0]).toEqual(['stripe', 'not_taking']);
	});

	it('says one whose account approves no way of paying takes no gifts', async () => {
		stub.ports.stripe = await stripeAccount({
			rails: {
				ok: true,
				value: { chargesEnabled: false, rails: { card: 'inactive', ach: 'unrequested' } }
			}
		});

		expect((await standings(STRIPE_SET))[0]).toEqual(['stripe', 'not_taking']);
	});

	it('says one whose ways of paying could not be read could not be checked, not that it takes no gifts', async () => {
		stub.ports.stripe = await stripeAccount({
			rails: { ok: false, reason: 'not_configured', detail: 'Stripe refused the key.' }
		});

		expect((await standings(STRIPE_SET))[0]).toEqual(['stripe', 'unreadable']);
	});

	it('says notices are failing over repeating gifts not being set up', async () => {
		stub.ports.stripe = await stripeAccount({
			endpoint: null,
			recurring: { ok: true, value: 'absent' }
		});

		expect((await standings(STRIPE_SET))[0]).toEqual(['stripe', 'notices_failing']);
	});

	it.each(['absent', 'archived'] as const)(
		'says repeating gifts are not set up where the item is %s',
		async (value) => {
			stub.ports.stripe = await stripeAccount({ recurring: { ok: true, value } });

			expect((await standings(STRIPE_SET))[0]).toEqual(['stripe', 'recurring_unset']);
		}
	);

	it('says which one could not be read, and lists every other as it stands', async () => {
		stub.ports.stripe = await stripeAccount({
			recurring: { ok: false, reason: 'not_configured', detail: 'Stripe refused the key.' }
		});
		stub.ports.nowpayments = nowpaymentsAccount();

		expect(
			await standings(
				deployed({
					STRIPE_WEBHOOK_SECRET,
					...NOWPAYMENTS_VALUES,
					NOWPAYMENTS_IPN_SECRET: 'notarealipn'
				})
			)
		).toEqual([
			['stripe', 'unreadable'],
			['paypal', 'not_set_up'],
			['chariot', 'not_set_up'],
			['nowpayments', null]
		]);
	});
});

describe('where Stocks and IRA (QCD) stand', () => {
	beforeEach(async () => {
		await run(stmt('delete from pledge_rail'));
	});

	it('is not set up until one is enabled, then on, and off once it is disabled', async () => {
		const read = async () => {
			const { stocks, ira } = await drawn(deployed(NO_STRIPE));
			return { stocks, ira };
		};
		expect(await read()).toEqual({ stocks: 'not_set_up', ira: 'not_set_up' });

		await enablePledgeRail(db, {
			rail: 'ira_qcd',
			details: { payeeName: 'Cedar Fork Community Pantry Inc.', mailingAddress: '412 Alder Lane' }
		});
		expect(await read()).toEqual({ stocks: 'not_set_up', ira: 'on' });

		await disablePledgeRail(db, 'ira_qcd');
		expect(await read()).toEqual({ stocks: 'not_set_up', ira: 'off' });
	});
});

describe('the payment methods and frequencies for the whole site', () => {
	const CARD_AND_BANK = chosen(['card', 'ach'], FREQUENCIES);
	const save = (ticked: GivingChoice, shown = CARD_AND_BANK, cookie = deployer) =>
		post(
			cookie,
			bodyOf('payments-choice', {
				ways_to_give: boxesOf(ticked),
				ways_to_give_shown: boxesOf(shown),
				ways_to_give_order: ticked.map(({ method }) => method)
			}),
			STRIPE_SET
		);
	const errorsOf = async (response: Response) =>
		((await response.json()) as { form: { result: { error: Record<string, string[]> } } }).form
			.result.error;

	async function form(over: { own?: GivingChoice; benefit?: boolean }): Promise<void> {
		await run(
			stmt(
				`insert into form (id, name, status, revenue_account_id, currency, min_minor, max_minor,
				                   suggested_amounts, allowed_origins, ways_to_give,
				                   benefit_description, benefit_value_minor, created_at, updated_at)
				 values ('frm_paymentschoice1', 'Spring gala', 'live',
				         (select id from account where is_postable = 1 and code = '4110'),
				         'USD', 500, 1000000, '[]', '[]', ?, ?, ?, 0, 0)`,
				over.own === undefined ? null : JSON.stringify(over.own),
				over.benefit === true ? 'a table for two' : null,
				over.benefit === true ? 400 : null
			)
		);
	}

	beforeEach(async () => {
		await run(stmt('delete from form'));
		await run(stmt('delete from giving_choice'));
		await run(stmt('delete from pledge_rail'));
		// each reading is kept for minutes, so an earlier case's account would answer for this one's.
		for (const path of ['/__offered-rails', '/__recurring-cadences']) {
			await edgeCache().delete(new Request(`${ORIGIN}${path}`));
		}
		stub.ports.stripe = await stripeAccount();
	});

	it('offers Monthly as soon as repeating gifts are set up here', async () => {
		let standing: RecurringGiftStanding = 'absent';
		stub.ports.stripe = {
			...(await stripeAccount()),
			readRecurringGiftProvision: async () => ({ ok: true, value: standing }),
			async prepareRecurringGifts() {
				standing = 'ready';
				return { ok: true, value: { created: true } };
			}
		};
		expect((await drawn(STRIPE_SET)).offer.frequencies).toEqual(['one_time']);

		await onStripe(
			new Request(`${ORIGIN}${SCREEN}/stripe`, {
				method: 'POST',
				headers: { cookie: deployer, origin: ORIGIN },
				body: bodyOf('payments-recurring')
			}),
			{ env: STRIPE_SET }
		);

		expect((await drawn(STRIPE_SET)).offer.frequencies).toEqual(['one_time', 'monthly', 'yearly']);
	});

	it('offers what the site can take today, and what was saved after a reload', async () => {
		const first = await drawn(STRIPE_SET);
		expect(first.offer).toEqual({
			methods: ['card'],
			frequencies: ['one_time', 'monthly', 'yearly'],
			choice: null,
			wallets: ['apple_pay', 'google_pay']
		});

		const choice = [
			{ method: 'ach', frequencies: ['monthly'] },
			...chosen(['card']).filter(({ method }) => method !== 'ach')
		] as const;
		const answered = await save(choice);
		expect(answered.status).toBe(200);
		// what the list on the screen reads as stored.
		expect(await answered.json()).toEqual({ choice: 'saved' });
		expect((await drawn(STRIPE_SET)).offer.choice?.slice(0, 2)).toEqual(choice.slice(0, 2));
	});

	it('keeps the order saved, and the methods it could not draw', async () => {
		await save(chosen(['ach', 'paypal', 'card'], FREQUENCIES));
		expect((await readGivingChoice(db))?.slice(0, 3)).toEqual(
			['ach', 'paypal', 'card'].map((method) => ({ method, frequencies: FREQUENCIES }))
		);
	});

	it('refuses a choice with nothing ticked, and writes nothing', async () => {
		const response = await save(chosen([]));
		expect(response.status).toBe(400);
		expect(Object.keys(await errorsOf(response))).toEqual(['ways_to_give']);
		expect(await readGivingChoice(db)).toBeNull();
	});

	it('refuses a change that would leave a form no way to give, naming the form', async () => {
		await form({ own: chosen(['ach']) });
		const before = chosen(['card', 'ach']);
		await saveGivingChoice(db, before);

		const response = await save(chosen(['card']));

		expect(response.status).toBe(400);
		expect((await errorsOf(response)).ways_to_give).toEqual([
			expect.stringContaining('all the Spring gala form takes')
		]);
		expect(await readGivingChoice(db)).toEqual(before);
	});

	it('refuses one that leaves a form with a benefit only methods never set up here', async () => {
		await form({ benefit: true });

		const response = await save(chosen(['daf']), chosen(['card', 'ach', 'daf']));

		expect(response.status).toBe(400);
		expect((await errorsOf(response)).ways_to_give).toEqual([
			expect.stringContaining('all the Spring gala form takes')
		]);
		expect(await readGivingChoice(db)).toBeNull();
	});

	it('answers a member with not found, and writes nothing', async () => {
		const member = await signInAsMember(db, DEPLOYMENT);
		expect((await save(CARD_AND_BANK, CARD_AND_BANK, member)).status).toBe(404);
		expect(await readGivingChoice(db)).toBeNull();
	});
});
