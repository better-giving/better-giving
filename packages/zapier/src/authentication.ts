import type { Authentication, Bundle, ZObject } from 'zapier-platform-core';
import { deploymentUrl } from './deployment.js';

// the connection is two values: where the deployment answers and the key made on its dashboard,
// under Integrations → Zapier. the key rides every request as a bearer, set once by ./middleware.ts.

/** who the key belongs to. `organisation` is the deployment's public field, `null` until it has a legal name. */
type Me = { organisation: string | null };

async function test(z: ZObject, bundle: Bundle): Promise<Me> {
	const response = await z.request({ url: deploymentUrl(z, bundle, '/zapier/me') });
	// any site can answer 200; a deployment's answer carries `organisation`.
	if (!isMe(response.data)) {
		throw new z.errors.Error(
			`The site at ${JSON.stringify(bundle.authData.address)} did not return a Better Giving account. Reconnect with the deployment address shown on the Zapier page under Integrations in Better Giving once a key exists.`,
			'NotADeployment'
		);
	}
	return response.data;
}

function isMe(value: unknown): value is Me {
	return typeof value === 'object' && value !== null && 'organisation' in value;
}

/** the name a connection is listed under: the organisation, or the deployment's host until it has one. */
async function connectionLabel(_z: ZObject, bundle: Bundle): Promise<string> {
	const { organisation } = bundle.inputData as Partial<Me>;
	return organisation ?? new URL(bundle.authData.address ?? '').host;
}

export default {
	type: 'custom',
	fields: [
		{
			key: 'address',
			label: 'Deployment address',
			type: 'string',
			required: true,
			helpText:
				'Use your Better Giving deployment’s HTTPS address, such as `https://give.example.org`.'
		},
		{
			key: 'key',
			label: 'Zapier key',
			type: 'password',
			required: true,
			helpText:
				'Paste your saved `bgz_` key. For your first connection, open Zapier under Integrations in Better Giving, select Generate key and copy the full key before closing the dialog. If you lost the key, select Replace key, then reconnect your existing Zaps and turn them back on.'
		}
	],
	test,
	connectionLabel
} satisfies Authentication;
