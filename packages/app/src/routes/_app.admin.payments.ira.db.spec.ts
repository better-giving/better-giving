import { REQUIRED } from '@better-giving/operator/console/org-rules';
import { beforeAll, beforeEach, expect, it } from 'vitest';
import { createDb, type Db } from '$lib/server/db/client';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import { deployedBindings, signInAsDeployer, signInAsMember } from '../staff-session.testing';
import * as layout from './_app';
import * as screen from './_app.admin.payments.ira';
import type { Route } from './+types/_app.admin.payments.ira';

// the IRA (QCD) page, its server half, against a real database, through the protected layout
// (../route-request.testing.ts).

const ORIGIN = 'https://give.example';
const SCREEN = '/admin/payments/ira';
const PASSWORD = 'a-very-long-random-staff-password';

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
		{ path: 'admin/payments/ira', module: screen }
	]);
});

beforeEach(async () => {
	for (const table of ['auth_member_invitation', 'auth_session', 'auth_user']) {
		await run(stmt(`delete from ${table}`));
	}
	deployer = await signInAsDeployer(db, DEPLOYMENT);
});

/** no processor's key: none has a part in this page. */
const NO_STRIPE = { STRIPE_SECRET_KEY: undefined, STRIPE_PUBLISHABLE_KEY: undefined };

function get(cookie: string): Promise<Response> {
	return request(new Request(`${ORIGIN}${SCREEN}`, { headers: { cookie } }), {
		env: deployed(NO_STRIPE)
	});
}

function post(cookie: string, body: FormData): Promise<Response> {
	return request(
		new Request(`${ORIGIN}${SCREEN}`, {
			method: 'POST',
			headers: { cookie, origin: ORIGIN },
			body
		}),
		{ env: deployed(NO_STRIPE) }
	);
}

/** a body naming one of this page's forms, with its boxes. */
function bodyOf(form: string, boxes: Record<string, string> = {}): FormData {
	const body = new FormData();
	body.set('__form_id__', form);
	for (const [name, value] of Object.entries(boxes)) body.set(name, value);
	return body;
}

/** the page as the loader draws it for the deployer. */
async function drawn(): Promise<Route.ComponentProps['loaderData']> {
	const response = await get(deployer);
	expect(response.status).toBe(200);
	return (await response.json()) as Route.ComponentProps['loaderData'];
}

/** the field errors a rejected press carries, keyed by box. */
async function errorsOf(response: Response): Promise<Record<string, string[] | null>> {
	const body = (await response.json()) as {
		form: { result: { error: Record<string, string[] | null> } };
	};
	return body.form.result.error;
}

const IRA = {
	payee_name: 'Cedar Fork Community Pantry Inc.',
	mailing_address: '412 Alder Lane, Suite 3\nCedar Fork, OR 97330'
};

beforeEach(async () => {
	await run(stmt('delete from pledge_rail'));
});

it('saves nothing where a box never arrived, and flags it', async () => {
	const response = await post(deployer, bodyOf('payments-ira-qcd', { payee_name: IRA.payee_name }));

	expect(response.status).toBe(400);
	expect((await errorsOf(response)).mailing_address).toEqual([REQUIRED]);
	expect(await drawn()).toEqual({
		standing: 'not_set_up',
		details: { payee_name: '', mailing_address: '' }
	});
});

it('is on with both boxes filled, and Disable keeps the details for the next press', async () => {
	const saved = await post(deployer, bodyOf('payments-ira-qcd', IRA));
	expect(await saved.json()).toEqual({ outcome: 'saved' });
	expect(await drawn()).toEqual({ standing: 'on', details: IRA });

	const off = await post(deployer, bodyOf('payments-ira-qcd-off'));
	expect(await off.json()).toEqual({ outcome: 'disabled' });
	expect(await drawn()).toEqual({ standing: 'off', details: IRA });
});

it('refuses a member’s Disable with not-found, and changes nothing', async () => {
	await post(deployer, bodyOf('payments-ira-qcd', IRA));
	const member = await signInAsMember(db, DEPLOYMENT);

	const disable = await post(member, bodyOf('payments-ira-qcd-off'));

	expect(disable.status).toBe(404);
	expect((await drawn()).standing).toBe('on');
});
