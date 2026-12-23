import { readConfigEnv } from '$lib/server/config/env';
import { readConnectorForm, updateConnectorForm } from '$lib/server/connector/forms';
import { connectorOrigin, jsonBody } from '$lib/server/connector/origin';
import { levelFormWallets } from '$lib/server/payments/form-wallets';
import {
	connectorJson,
	connectorProblem,
	notFound,
	unknownAction
} from '$lib/server/connector/surface';
import { database, platform } from '../context';
import type { Route } from './+types/connector.v1.forms.$id';

// `forms.get` (GET) and `forms.update` (PATCH).

export async function loader({ context, params, request }: Route.LoaderArgs): Promise<Response> {
	const form = await readConnectorForm(
		context.get(database),
		connectorOrigin(new URL(request.url), context.get(platform).env),
		params.id
	);
	return form === null ? notFound(`Form ${params.id}`) : connectorJson(form);
}

export async function action({ context, params, request }: Route.ActionArgs): Promise<Response> {
	if (request.method !== 'PATCH')
		return unknownAction(new URL(request.url).pathname, request.method);
	const body = await jsonBody(request);
	const db = context.get(database);
	const done = await updateConnectorForm(
		db,
		connectorOrigin(new URL(request.url), context.get(platform).env),
		readConfigEnv(context.get(platform).env),
		params.id,
		body
	);
	if (!done.ok)
		return connectorProblem(done.status, done.code, 'Refused', done.detail, done.errors);
	// a save of a form's sites registers every form's sites for wallet buttons, as the dashboard's
	// save does ($lib/server/payments/form-wallets.ts).
	if (typeof body === 'object' && body !== null && 'allowed_origins' in body)
		await levelFormWallets(context.get(platform).env, db, request.url);
	return connectorJson(done.form);
}
