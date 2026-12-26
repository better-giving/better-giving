import { Column } from '@better-giving/operator/components/shell/Layout';
import { data } from 'react-router';
import { z } from 'zod';
import { CONNECTIONS_SCREEN, Connections, REVOKE_FORM_ID } from '$lib/admin/connector/connections';
import { ScreenHeading } from '$lib/admin/crumbs';
import { useLandedToast } from '$lib/admin/landed-toast';
import { screenTitle } from '$lib/admin/screen-title';
import { formPress } from '$lib/admin/unreached';
import { resultFor } from '$lib/admin/use-admin-form';
import { ASSISTANT_NAMES } from '$lib/connector/assistants';
import { defineForm } from '$lib/forms/definition';
import { STAFF_USER_ID } from '$lib/server/auth';
import { invalid, parseForm } from '$lib/server/conform';
import { listConnections, revokeConnectorKey } from '$lib/server/connector/keys';
import { notFound } from '$lib/server/db/load-failure';
import { redirectWithFlash, SAVED_FLASH, takeFlash } from '$lib/server/flash';
import { database, staff } from '../context';
import type { Route } from './+types/_app.admin.integrations.connector';

// the AI assistants connected to this deployment, each with the press that ends its key at once
// ($lib/server/connector/keys.ts). a connection is made from the assistant, through
// ./admin.connector.allow.tsx, or by the deployment's own setup (`setupKeyInsert` in keys.ts),
// never here.
//
// Revoke asks first, on `?confirm={id}` ($lib/admin/connector/connections.tsx). a revoke that landed
// redirects to the list and says so once, by a flash ($lib/server/flash.ts); one that failed is
// answered on the question.
//
// **only the deployer's session reaches this page**, as every page under Integrations: a member's
// GET and POST alike are answered with the dashboard's not-found (`notFound` in
// $lib/server/db/load-failure.ts), whose body says who can open this page.

/** the screen's name, in its heading and in the document title. */
const SCREEN_TITLE = 'AI';

const NOT_HERE = 'Only whoever set up this site can open the AI page.';

/** what a box the request did not carry is told. */
const MISSING = 'required';

/** the revoke, which states the connection it ends. */
const REVOKE_FORM = defineForm({
	id: REVOKE_FORM_ID,
	schema: z.object({
		connection_id: z
			.string({ error: MISSING })
			.min(1, { error: MISSING })
			.max(64, { error: 'must be at most 64 characters' })
	})
});

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, request }: Route.LoaderArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);

	const connections = await listConnections(context.get(database));
	const flash = await takeFlash(request, SAVED_FLASH);
	return data(
		{
			connections: connections.map((row) => ({
				id: row.id,
				app: row.app,
				name: row.app === null ? null : ASSISTANT_NAMES[row.app],
				key: `${row.prefix}…${row.lastFour}`,
				allowedBy: row.allowedByName,
				createdAt: row.createdAt.toISOString(),
				lastUsedAt: row.lastUsedAt?.toISOString() ?? null
			})),
			revoked: flash !== null
		},
		flash === null ? {} : { headers: { 'Set-Cookie': flash.clear } }
	);
}

/** a connection that had already ended answers as one ended now: either way its key is dead. */
export async function action({ context, request }: Route.ActionArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);

	const submission = parseForm(await request.formData(), REVOKE_FORM);
	if (!submission.ok) return invalid(400, submission.reject());

	const id = submission.value.connection_id;
	try {
		await revokeConnectorKey(context.get(database), id, 'dashboard');
	} catch (e) {
		console.error(`revoking connection ${id} failed:`, e);
		return invalid(500, submission.reject({ formErrors: ['not revoked'] }));
	}
	return redirectWithFlash(request, SAVED_FLASH, CONNECTIONS_SCREEN, 'revoked');
}

export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

export default function Connector({ loaderData, actionData }: Route.ComponentProps) {
	const { connections, revoked } = loaderData;
	useLandedToast(loaderData, revoked ? 'Connection revoked' : null);
	return (
		<Column wide>
			<ScreenHeading title={SCREEN_TITLE} />
			{connections.length === 0 ? (
				<p>
					No connections yet. To connect, add Better Giving in Claude or ChatGPT and type your
					donation page’s address there.
				</p>
			) : null}
			<Connections
				connections={connections}
				refused={resultFor(REVOKE_FORM, actionData) !== undefined}
			/>
		</Column>
	);
}
