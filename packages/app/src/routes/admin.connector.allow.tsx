import { Button } from '@better-giving/operator/components/controls/Button';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { Mark } from '@better-giving/operator/components/status/Mark';
import type { ReactNode } from 'react';
import { data, Form, href, redirect, useLocation } from 'react-router';
import betterGivingMark from '$lib/admin/connector/better-giving.webp';
import chatgptMark from '$lib/admin/connector/chatgpt.svg';
import claudeMark from '$lib/admin/connector/claude.svg';
import geminiMark from '$lib/admin/connector/gemini.svg';
import { operatorLinks } from '$lib/admin/operator-links';
import { type Assistant, ASSISTANT_NAMES, assistantFrom } from '$lib/connector/assistants';
import { STAFF_USER_ID } from '$lib/server/auth';
import { refuseWriteFromAnotherOrigin, staffGate } from '$lib/server/auth/gate';
import { readSetupState } from '$lib/server/config/setup-state';
import { issueCode } from '$lib/server/connector/keys';
import { connectorOrigin } from '$lib/server/connector/origin';
import { CONNECTOR_RETURN } from '$lib/server/connector/surface';
import { notFound } from '$lib/server/db/load-failure';
import { database, platform, staff } from '../context';
import type { ConnectorPolicyHandle } from '../document-policy';
import type { Route } from './+types/admin.connector.allow';

// the Allow screen: where Better Giving's connector sends an operator who asked an AI assistant to
// connect to this deployment. it is one question on a page of its own, so it is outside ./_app.tsx, whose
// frame would be drawn around it, and mounts that layout's session gate itself: a signed-out operator
// is sent to sign in and back here, so the deployment's sign-in is the only login there is. Allow
// issues a single-use code ($lib/server/connector/keys.ts) and sends the browser to the
// connector's return — `CONNECTOR_RETURN`, fixed in code — with it; Deny sends it there with
// `error=access_denied`. both carry `iss`, this deployment's published origin, so the connector can
// refuse a return arriving from a deployment other than the one it bound `state` to (RFC 9207).
// the key itself is minted only when the connector redeems the code (./connector.v1.exchange.ts).
// a route action, so no auth HTTP API is added (AGENTS.md → Never).
//
// **only the deployer can answer it**, since a connection reads donors and can publish pages. a
// member is shown why, with the way to another account, and the action refuses them.

/** an opaque `state` the connector sends and gets back; bounded, so nothing long is echoed. */
const STATE = /^[A-Za-z0-9._~-]{1,512}$/;

const NOT_HERE = 'Only the person who set up this deployment can connect it to an AI assistant.';

export const middleware: Route.MiddlewareFunction[] = [staffGate];

/** Deny and Allow pressed before the scripts load are form posts redirected to the connector. */
export const handle: ConnectorPolicyHandle = { documentPolicy: 'connector-return' };

export const links = operatorLinks;

export function meta(): Route.MetaDescriptors {
	return [{ title: 'Connect' }];
}

function readState(url: URL): string | null {
	const state = url.searchParams.get('state');
	return state !== null && STATE.test(state) ? state : null;
}

/** the assistant asking, which `?client=` names as a label only: it grants nothing. */
function readClient(url: URL): Assistant | null {
	return assistantFrom(url.searchParams.get('client'));
}

export async function loader({ context, url }: Route.LoaderArgs) {
	const member = context.get(staff);
	const setup = await readSetupState(context.get(database), context.get(platform).env);
	return {
		blocked: readState(url) === null,
		allowed: member.id === STAFF_USER_ID,
		org: setup?.profile?.legalName || null,
		email: member.email,
		client: readClient(url)
	};
}

export async function action({ context, request, url }: Route.ActionArgs) {
	refuseWriteFromAnotherOrigin(request);
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);
	const state = readState(url);
	// the page read after this says so: its loader finds the same `state` missing.
	if (state === null) return data(null, { status: 400 });
	const back = new URL(CONNECTOR_RETURN);
	back.searchParams.set('state', state);
	back.searchParams.set('iss', connectorOrigin(url, context.get(platform).env));
	const body = await request.formData();
	if (body.get('intent') === 'allow') {
		back.searchParams.set(
			'code',
			await issueCode(context.get(database), STAFF_USER_ID, readClient(url))
		);
	} else {
		back.searchParams.set('error', 'access_denied');
	}
	throw redirect(back.href, 303);
}

const ACCESS = 'connect-access';

export default function ConnectorAllow({ loaderData }: Route.ComponentProps) {
	const { blocked, allowed, org, email, client } = loaderData;
	const { pathname, search } = useLocation();
	const back = new URLSearchParams({ next: pathname + search });
	return (
		<main className="adm-connect">
			<div className="adm-panel">
				<header className="adm-connect__head">
					<div className="adm-connect__apps" aria-hidden="true">
						<ClientTile client={client} />
						<Mark name="ellipsis" />
						<span className="ds-avatar ds-avatar-lg-plus ds-avatar-square ds-avatar-logo">
							<img className="ds-avatar-img adm-connect__inset" src={betterGivingMark} alt="" />
						</span>
					</div>
					<h1>
						{client === null ? 'An AI assistant' : ASSISTANT_NAMES[client]} wants to connect to
						Better Giving
					</h1>
				</header>
				<div className="adm-connect__account">
					<span className="ds-avatar ds-avatar-lg" aria-hidden="true">
						{email.charAt(0)}
					</span>
					<div className="adm-connect__who">
						<p className="adm-caption">Signed in as</p>
						<p className="adm-connect__email">{email}</p>
					</div>
					<Form method="post" action={`${href('/admin/sign-out')}?${back}`}>
						<Button type="submit" size="sm">
							Switch account
						</Button>
					</Form>
				</div>
				{blocked ? null : allowed ? (
					<Organization name={org} />
				) : (
					<div className="adm-connect__refused">
						<p className="adm-connect__label">This account can't connect</p>
						<p className="adm-hint">Switch to the account that set up this deployment.</p>
					</div>
				)}
				{/* every claim here is an action the connector's surface serves
				    ($lib/server/connector/surface.ts), so one added there is weighed against this. */}
				<p id={ACCESS} className="adm-hint">
					The connection can read donors' names and email addresses, donations, recurring gifts,
					campaigns, forms, and results. It can create, edit, publish, and end campaigns, edit your
					home page, and add photos to them. It can create, edit, and publish donation forms, and
					record gifts received offline. It cannot move money.
				</p>
				{blocked ? (
					<Banner tone="blocker">
						This connection request can't be completed. Start again from the chat.
					</Banner>
				) : allowed ? (
					<Form method="post" className="adm-connect__answers">
						<Button type="submit" name="intent" value="deny" aria-describedby={ACCESS}>
							Deny
						</Button>
						<Button
							type="submit"
							variant="primary"
							name="intent"
							value="allow"
							aria-describedby={ACCESS}
						>
							Allow
						</Button>
					</Form>
				) : null}
			</div>
		</main>
	);
}

/** which organization the connection would reach. */
function Organization({ name }: { readonly name: string | null }) {
	if (name === null) return null;
	return (
		<div className="adm-connect__org">
			<p className="adm-connect__label">Organization</p>
			<p className="adm-connect__name">{name}</p>
		</div>
	);
}

/** each assistant's logo on its tile: Claude's fills it, the others stand inside it. */
const TILES: Record<Assistant, ReactNode> = {
	chatgpt: (
		<span className="ds-avatar ds-avatar-lg-plus ds-avatar-square">
			<img
				className="ds-avatar-img adm-connect__inset adm-connect__chatgpt"
				src={chatgptMark}
				alt=""
			/>
		</span>
	),
	claude: (
		<span className="ds-avatar ds-avatar-lg-plus ds-avatar-square">
			<img className="ds-avatar-img" src={claudeMark} alt="" />
		</span>
	),
	gemini: (
		<span className="ds-avatar ds-avatar-lg-plus ds-avatar-square ds-avatar-logo">
			<img className="ds-avatar-img adm-connect__inset" src={geminiMark} alt="" />
		</span>
	)
};

function ClientTile({ client }: { readonly client: Assistant | null }) {
	if (client !== null) return TILES[client];
	return (
		<span className="ds-avatar ds-avatar-lg-plus ds-avatar-square ds-avatar-logo">
			<Mark name="bot" />
		</span>
	);
}
