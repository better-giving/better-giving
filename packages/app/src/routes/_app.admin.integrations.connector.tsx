import { Button } from '@better-giving/operator/components/controls/Button';
import { Column } from '@better-giving/operator/components/shell/Layout';
import { useEffect } from 'react';
import { Form, useNavigation } from 'react-router';
import { z } from 'zod';
import { ScreenHeading } from '$lib/admin/crumbs';
import { useLandedToast } from '$lib/admin/landed-toast';
import { screenTitle } from '$lib/admin/screen-title';
import { whichForm } from '$lib/admin/use-admin-form';
import { LocalTime } from '$lib/admin/viewer-time.react';
import { defineForm, WHICH_FORM } from '$lib/forms/definition';
import { STAFF_USER_ID } from '$lib/server/auth';
import { listConnections, revokeConnectorKey } from '$lib/server/connector/keys';
import { invalid, parseForm } from '$lib/server/conform';
import { notFound } from '$lib/server/db/load-failure';
import { database, staff } from '../context';
import type { Route } from './+types/_app.admin.integrations.connector';

// the connections made from Claude and ChatGPT, each with the press that ends its key at once
// ($lib/server/connector/keys.ts). a connection is made from the chat, through
// ./admin.connector.allow.tsx, or by the deployment's own setup (`setupKeyInsert` in that file),
// never here.
//
// **only the deployer's session reaches this page**, as every page under Integrations: a member's
// GET and POST alike are answered with the dashboard's not-found (`notFound` in
// $lib/server/db/load-failure.ts), whose body says who can open this page.

/** the screen's name, in its heading and in the document title. */
const SCREEN_TITLE = 'Claude & ChatGPT';

const NOT_HERE = 'Only whoever set up this site can open Claude & ChatGPT.';

/** what a box the request did not carry is told. */
const MISSING = 'required';

/** the revoke, which states the row it acts on. */
const REVOKE_FORM = defineForm({
	id: 'connection-revoke',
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

export async function loader({ context }: Route.LoaderArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);

	const connections = await listConnections(context.get(database));
	return {
		connections: connections.map((row) => ({
			id: row.id,
			key: `${row.prefix}…${row.lastFour}`,
			allowedBy: row.allowedByName,
			createdAt: row.createdAt.toISOString(),
			lastUsedAt: row.lastUsedAt?.toISOString() ?? null
		}))
	};
}

/** a connection that had already ended answers as one ended now: either way its key is dead. */
export async function action({ context, request }: Route.ActionArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);

	const submission = parseForm(await request.formData(), REVOKE_FORM);
	if (!submission.ok) return invalid(400, submission.reject());

	await revokeConnectorKey(context.get(database), submission.value.connection_id, 'dashboard');
	return { revoked: true };
}

export default function Connector({ loaderData, actionData }: Route.ComponentProps) {
	return (
		<Column>
			<ScreenHeading title={SCREEN_TITLE} />
			<Connections
				connections={loaderData.connections}
				answer={actionData !== undefined && 'revoked' in actionData ? actionData : null}
			/>
		</Column>
	);
}

type Connection = Route.ComponentProps['loaderData']['connections'][number];

/**
 * every live connection, each with the press that ends it. a revoke takes its row and the press on
 * it off the page, so the page's heading takes the focus and a toast says what happened.
 */
function Connections({
	connections,
	answer
}: {
	readonly connections: readonly Connection[];
	/** the last press's answer where it was a revoke that landed. */
	readonly answer: { readonly revoked: boolean } | null;
}) {
	const navigation = useNavigation();
	// not while another revoke is under way, and not before the list has been read again.
	const landed =
		answer !== null &&
		(navigation.state === 'idle' || navigation.formData?.get(WHICH_FORM) !== REVOKE_FORM.id);
	useEffect(() => {
		if (landed && document.activeElement === document.body) {
			document.querySelector<HTMLElement>('h1')?.focus();
		}
	}, [landed]);
	useLandedToast(answer, landed ? 'Connection revoked' : null);

	if (connections.length === 0) {
		return (
			<p>
				No connections yet. To connect, add Better Giving in Claude or ChatGPT and type your
				donation page’s address there.
			</p>
		);
	}
	return (
		<ul className="adm-connections">
			{connections.map((connection) => (
				<ConnectionRow key={connection.id} connection={connection} />
			))}
		</ul>
	);
}

function ConnectionRow({ connection }: { readonly connection: Connection }) {
	const navigation = useNavigation();
	const revoking =
		navigation.state !== 'idle' && navigation.formData?.get('connection_id') === connection.id;
	return (
		<li className="adm-connection">
			<p className="adm-connection__key">{connection.key}</p>
			<dl className="adm-connection__facts">
				<dt>Allowed by</dt>
				<dd>{connection.allowedBy}</dd>
				<dt>Created</dt>
				<dd>
					<LocalTime at={connection.createdAt} style="day-time" />
				</dd>
				<dt>Last used</dt>
				<dd>
					{connection.lastUsedAt === null ? (
						'Never'
					) : (
						<LocalTime at={connection.lastUsedAt} style="day-time" />
					)}
				</dd>
			</dl>
			<Form method="post" preventScrollReset className="adm-connection__press">
				<input {...whichForm(REVOKE_FORM.id)} />
				<input type="hidden" name="connection_id" value={connection.id} />
				<Button
					type="submit"
					variant="danger"
					aria-label={`Revoke ${connection.key}`}
					aria-busy={revoking}
					aria-disabled={revoking || undefined}
					onClick={(event) => {
						if (revoking) event.preventDefault();
					}}
				>
					Revoke
				</Button>
			</Form>
		</li>
	);
}
