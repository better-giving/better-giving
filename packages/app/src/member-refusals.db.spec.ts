import { beforeAll, expect, it } from 'vitest';
import { client } from '$lib/server/db/database.testing';
import { createDb } from '$lib/server/db/client';
import { type MountedRoute, mountRoutes } from './route-request.testing';
import * as layout from './routes/_app';
import * as apiKeys from './routes/_app.admin.integrations.api';
import * as connector from './routes/_app.admin.integrations.connector';
import * as webhook from './routes/_app.admin.integrations.webhooks.$id';
import * as deliveries from './routes/_app.admin.integrations.webhooks.$id_.deliveries';
import * as webhooks from './routes/_app.admin.integrations.webhooks._index';
import * as addWebhook from './routes/_app.admin.integrations.webhooks.new';
import * as zapier from './routes/_app.admin.integrations.zapier';
import * as processorPage from './routes/_app.admin.payments.$processor';
import * as payments from './routes/_app.admin.payments._index';
import * as ira from './routes/_app.admin.payments.ira';
import * as stocks from './routes/_app.admin.payments.stocks';
import * as settings from './routes/_app.admin.settings';
import * as logo from './routes/_app.admin.settings_.logo';
import * as mail from './routes/_app.admin.settings_.mail';
import * as nonprofits from './routes/_app.admin.settings_.nonprofits';
import * as nonprofit from './routes/_app.admin.settings_.nonprofits_.$ein';
import * as organisation from './routes/_app.admin.settings_.organisation';
import { deployedBindings, signInAsMember } from './staff-session.testing';

// what a member reads at an address that is the deployer's alone. the error page draws the
// sentence as it stands ($lib/error-state.tsx), so it tells a colleague whose page this is and
// never to sign in with the deployer's password.

const ORIGIN = 'https://give.example';
const PASSWORD = 'a-very-long-random-staff-password';
const DEPLOYMENT = { env: deployedBindings(PASSWORD), password: PASSWORD, origin: ORIGIN };

let member: string;

beforeAll(async () => {
	member = await signInAsMember(createDb(client), DEPLOYMENT);
});

function ask(address: string, module: MountedRoute['module'], method = 'GET'): Promise<Response> {
	const request = mountRoutes([
		{ path: undefined, module: layout },
		{ path: address.slice(1), module }
	]);
	return request(
		new Request(`${ORIGIN}${address}`, {
			method,
			headers: { cookie: member, origin: ORIGIN },
			...(method === 'POST' ? { body: new FormData() } : {})
		}),
		{ env: DEPLOYMENT.env }
	);
}

it.each([
	['/admin/settings', settings, 'open Settings'],
	['/admin/settings/mail', mail, 'open Settings'],
	['/admin/settings/organisation', organisation, 'open Organization'],
	['/admin/settings/nonprofits', nonprofits, 'look up an organization'],
	['/admin/settings/nonprofits/530196605', nonprofit, 'look up an organization'],
	['/admin/payments', payments, 'open Payments'],
	['/admin/payments/stripe', processorPage, 'open Payments'],
	['/admin/payments/stocks', stocks, 'open Payments'],
	['/admin/payments/ira', ira, 'open Payments'],
	['/admin/integrations/api', apiKeys, 'open API keys'],
	['/admin/integrations/webhooks', webhooks, 'open Webhooks'],
	['/admin/integrations/webhooks/new', addWebhook, 'open Webhooks'],
	['/admin/integrations/webhooks/some-id', webhook, 'open Webhooks'],
	['/admin/integrations/webhooks/some-id/deliveries', deliveries, 'open Webhooks'],
	['/admin/integrations/zapier', zapier, 'open Zapier'],
	['/admin/integrations/connector', connector, 'open the AI page']
])('tells a member at %s who can open it', async (address, module, act) => {
	const answered = await ask(address, module);

	expect(answered.status).toBe(404);
	expect(await answered.json()).toBe(`Only whoever set up this site can ${act}.`);
});

it('tells a member who posts a logo who can change it', async () => {
	const answered = await ask('/admin/settings/logo', logo, 'POST');

	expect(answered.status).toBe(404);
	expect(await answered.json()).toBe('Only whoever set up this site can change the logo.');
});
