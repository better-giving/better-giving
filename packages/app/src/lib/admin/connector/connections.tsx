import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { Button } from '@better-giving/operator/components/controls/Button';
import { CodeChip } from '@better-giving/operator/components/data/CodeSlab';
import { DataTable } from '@better-giving/operator/components/data/DataTable';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { type RefObject, useEffect, useId, useRef } from 'react';
import { Form, Link, useNavigate, useNavigation, useSearchParams } from 'react-router';
import { z } from 'zod';
import { whichForm } from '$lib/admin/use-admin-form';
import { formatInstant } from '$lib/admin/viewer-time';
import { LocalTime, useViewerZone } from '$lib/admin/viewer-time.react';
import type { Assistant } from '$lib/connector/assistants';
import { defineForm, WHICH_FORM } from '$lib/forms/definition';
import { AssistantName } from './assistant-name';

// the connected assistants as the AI page lists them, and the question Revoke asks about one. where
// the connections come from and what a revoke does are the route's
// (../../../routes/_app.admin.integrations.connector.tsx).
//
// the list is a table where its column has room for every fact on one row, and one short block per
// connection where it hasn't: a table there scrolls sideways and takes Revoke out of sight. the
// column's width is only known to the stylesheet, so both are drawn and
// packages/operator/src/styles/adm.css (`.adm-connections`) shows one, out of the accessibility tree
// with the other.

/** the address the AI page answers on, and the one a revoke redirects back to. */
export const CONNECTIONS_SCREEN = '/admin/integrations/connector';

/** the address's param naming, by id, the connection the question asks about. */
const REVOKE_PARAM = 'confirm';

/** what a box the request did not carry is told. */
const MISSING = 'required';

/** the revoke, which states the connection it ends. */
export const REVOKE_FORM = defineForm({
	id: 'connection-revoke',
	schema: z.object({
		connection_id: z
			.string({ error: MISSING })
			.min(1, { error: MISSING })
			.max(64, { error: 'must be at most 64 characters' })
	})
});

/** one connection, as a loader hands it over. */
export type Connection = {
	readonly id: string;
	/** the assistant whose logo stands beside the name; null for one this app has no logo for. */
	readonly app: Assistant | null;
	/** the assistant's name; null where the connection says none. */
	readonly name: string | null;
	/** the key's head and tail, never the key. */
	readonly key: string;
	/** who pressed Allow, by name; null where nobody is known. */
	readonly allowedBy: string | null;
	readonly createdAt: string;
	readonly lastUsedAt: string | null;
};

const UNKNOWN = 'Unknown assistant';

const HEADING = 'Connected assistants';

/**
 * every connection, and the question over them while the address asks it. `refused` is whether the
 * last press on that question failed.
 */
export function Connections({
	connections,
	refused
}: {
	readonly connections: readonly Connection[];
	readonly refused: boolean;
}) {
	const [params] = useSearchParams();
	const asked = params.get(REVOKE_PARAM);
	const revoking = connections.find(({ id }) => id === asked);
	// the page's heading, where focus goes when a revoke has taken its row's own press off the page.
	const heading = useRef<HTMLElement>(null);
	useEffect(() => {
		heading.current = document.querySelector<HTMLElement>('h1');
	}, []);
	return (
		<>
			{connections.length === 0 ? null : <ConnectionList connections={connections} />}
			{revoking === undefined ? null : (
				<RevokeQuestion
					key={revoking.id}
					connection={revoking}
					refused={refused}
					fallbackFocus={heading}
				/>
			)}
		</>
	);
}

const COLUMNS = [
	{ key: 'assistant', label: 'Assistant' },
	{ key: 'allowedBy', label: 'Allowed by' },
	{ key: 'lastUsed', label: 'Last used', kind: 'date' },
	{ key: 'connected', label: 'Connected', kind: 'date' },
	{ key: 'key', label: 'Key' },
	{ key: 'revoke', label: <span className="adm-vh">Revoke</span>, actions: true }
] as const;

function ConnectionList({ connections }: { readonly connections: readonly Connection[] }) {
	const headingId = useId();
	return (
		<section className="adm-connections" aria-labelledby={headingId}>
			<h2 className="adm-vh" id={headingId}>
				{HEADING}
			</h2>
			<div className="adm-connections__table">
				<DataTable
					namedBy={headingId}
					columns={COLUMNS}
					rows={connections.map((connection) => ({
						id: connection.id,
						cells: {
							assistant: <AssistantName app={connection.app} name={connection.name ?? UNKNOWN} />,
							allowedBy: connection.allowedBy,
							lastUsed: <LastUsed at={connection.lastUsedAt} />,
							connected: <LocalTime at={connection.createdAt} style="day" />,
							key: <CodeChip>{connection.key}</CodeChip>,
							revoke: <RevokePress connection={connection} />
						}
					}))}
				/>
			</div>
			<ul className="adm-connections__stack" aria-labelledby={headingId}>
				{connections.map((connection) => (
					<li key={connection.id} className="adm-connection">
						<p className="adm-connection__name">
							<AssistantName app={connection.app} name={connection.name ?? UNKNOWN} />
						</p>
						<RevokePress connection={connection} />
						<ConnectionFacts connection={connection} />
					</li>
				))}
			</ul>
		</section>
	);
}

/** what tells one connection from another of the same assistant. */
function ConnectionFacts({ connection }: { readonly connection: Connection }) {
	return (
		<dl className="adm-pairs">
			{connection.allowedBy === null ? null : (
				<>
					<dt>Allowed by</dt>
					<dd>{connection.allowedBy}</dd>
				</>
			)}
			<dt>Last used</dt>
			<dd>
				<LastUsed at={connection.lastUsedAt} />
			</dd>
			<dt>Connected</dt>
			<dd>
				<LocalTime at={connection.createdAt} style="day" />
			</dd>
			<dt>Key</dt>
			<dd>
				<CodeChip>{connection.key}</CodeChip>
			</dd>
		</dl>
	);
}

function LastUsed({ at }: { readonly at: string | null }) {
	return at === null ? 'Never' : <LocalTime at={at} style="day-time" />;
}

/**
 * a link dressed as a button, because it writes nothing: it asks. its name says who allowed the
 * connection and when, so two of the same assistant are told apart out of their rows.
 */
function RevokePress({ connection }: { readonly connection: Connection }) {
	const zone = useViewerZone();
	const name = [
		`Revoke ${connection.name ?? UNKNOWN}`,
		connection.allowedBy === null ? null : `allowed by ${connection.allowedBy}`,
		// the server does not know a first visit's zone, and names no day rather than guess one.
		zone === null ? null : `connected ${formatInstant(connection.createdAt, zone, 'day')}`
	]
		.filter((part) => part !== null)
		.join(', ');
	return (
		<Button
			as={Link}
			variant="soft"
			size="sm"
			to={`${CONNECTIONS_SCREEN}?${REVOKE_PARAM}=${encodeURIComponent(connection.id)}`}
			preventScrollReset
			aria-label={name}
		>
			Revoke
		</Button>
	);
}

const ACT = 'Yes, revoke';

/**
 * the question over the list, in the top layer: the assistant is cut off at once, and only the
 * person who allowed it can bring it back, by connecting again. a refused press keeps the question
 * up with the act offered again; a landed one takes the row, and this with it, off the page.
 */
function RevokeQuestion({
	connection,
	refused,
	fallbackFocus
}: {
	readonly connection: Connection;
	readonly refused: boolean;
	readonly fallbackFocus: RefObject<HTMLElement | null>;
}) {
	const navigate = useNavigate();
	const navigation = useNavigation();
	const cancel = useRef<HTMLAnchorElement>(null);
	const refusalId = useId();
	const ending =
		navigation.state !== 'idle' && navigation.formData?.get(WHICH_FORM) === REVOKE_FORM.id;
	const named = connection.name ?? 'this assistant';
	return (
		<Form method="post" preventScrollReset>
			<input {...whichForm(REVOKE_FORM.id)} />
			<input type="hidden" name="connection_id" value={connection.id} />
			<Modal
				alert
				title={`Revoke ${named}?`}
				busy={ending}
				danger={
					// as wide as its longest word whichever it says, so Cancel stays where it was.
					<span className="adm-steady" data-widest={ACT}>
						{refused ? 'Try again' : ACT}
					</span>
				}
				dangerProps={{
					type: 'submit',
					'aria-busy': ending,
					'aria-disabled': ending || undefined,
					'aria-describedby': refused ? refusalId : undefined,
					onClick: (event) => {
						if (ending) event.preventDefault();
					}
				}}
				cancel="Cancel"
				cancelProps={{ as: Link, ref: cancel, to: CONNECTIONS_SCREEN, preventScrollReset: true }}
				initialFocus={cancel}
				onDismiss={() => navigate(CONNECTIONS_SCREEN, { preventScrollReset: true })}
				fallbackFocus={fallbackFocus}
			>
				<p className="adm-prose">This connection stops working right away.</p>
				<ConnectionFacts connection={connection} />
				{/* there before it speaks, so the refusal is announced as it arrives. */}
				<p className="adm-dialog__refusal" id={refusalId} role="alert">
					{refused && !ending ? (
						<StatusWord register="momentary" blocked mark="circle-alert">
							Couldn’t revoke {named}
						</StatusWord>
					) : null}
				</p>
			</Modal>
		</Form>
	);
}
