import { readConfigEnv } from '$lib/server/config/env';
import { createConnectorForm, listConnectorForms } from '$lib/server/connector/forms';
import { connectorOrigin, jsonBody } from '$lib/server/connector/origin';
import { levelFormWallets } from '$lib/server/payments/form-wallets';
import { connectorJson, connectorProblem, unknownAction } from '$lib/server/connector/surface';
import { database, platform } from '../context';
import type { Route } from './+types/connector.v1.forms._index';

// `forms.list` (GET) and `forms.create` (POST).

const LIMIT_DEFAULT = 25;
const LIMIT_MAX = 100;

export async function loader({ context, request }: Route.LoaderArgs): Promise<Response> {
	const url = new URL(request.url);
	const limit = Math.min(
		Math.max(Number(url.searchParams.get('limit') ?? LIMIT_DEFAULT) || LIMIT_DEFAULT, 1),
		LIMIT_MAX
	);
	const from = Math.max(Number(url.searchParams.get('cursor') ?? 0) || 0, 0);
	const { data, more } = await listConnectorForms(
		context.get(database),
		connectorOrigin(url, context.get(platform).env),
		from,
		limit
	);
	return connectorJson({ data, next_cursor: more ? String(from + limit) : null });
}

export async function action({ context, request }: Route.ActionArgs): Promise<Response> {
	if (request.method !== 'POST')
		return unknownAction(new URL(request.url).pathname, request.method);
	const db = context.get(database);
	const made = await createConnectorForm(
		db,
		connectorOrigin(new URL(request.url), context.get(platform).env),
		readConfigEnv(context.get(platform).env),
		await jsonBody(request)
	);
	if (!made.ok)
		return connectorProblem(made.status, made.code, 'Refused', made.detail, made.errors);
	// a new form's sites are registered for wallet buttons, as the dashboard's save does
	// ($lib/server/payments/form-wallets.ts). the first is the default site on every form, so a list
	// of one adds no site to register.
	if (made.form.allowed_origins.length > 1)
		await levelFormWallets(context.get(platform).env, db, request.url);
	return connectorJson(made.form, 201);
}
