import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { ShownOnce, useShownOnce } from '@better-giving/operator/behaviour/ShownOnce';
import { Button } from '@better-giving/operator/components/controls/Button';
import { CodeSlab } from '@better-giving/operator/components/data/CodeSlab';
import { Field } from '@better-giving/operator/components/forms/Field';
import { FieldMessage } from '@better-giving/operator/components/forms/FieldMessage';
import { StatedValue } from '@better-giving/operator/components/forms/StatedValue';
import { Grouped, Section, Stack } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { type RefObject, useEffect, useRef } from 'react';
import {
	Form,
	href,
	Link,
	type ShouldRevalidateFunctionArgs,
	useNavigate,
	useNavigation
} from 'react-router';
import { z } from 'zod';
import { ScreenHeading } from '$lib/admin/crumbs';
import { useLandedToast } from '$lib/admin/landed-toast';
import { screenTitle } from '$lib/admin/screen-title';
import { type AdminActionData, resultFor, whichForm } from '$lib/admin/use-admin-form';
import { LocalTime } from '$lib/admin/viewer-time.react';
import type { ZapierPressReport, ZapierReport } from '$lib/zapier/report';
import { defineForm, WHICH_FORM } from '$lib/forms/definition';
import { publishedOrigin, readAuthEnv, readPin, STAFF_USER_ID } from '$lib/server/auth';
import { invalid, parseForm, submittedForm, unread } from '$lib/server/conform';
import { listConnections, revokeConnectorKey } from '$lib/server/connector/keys';
import { notFound } from '$lib/server/db/load-failure';
import { makeZapierKey, readZapierKey, replaceZapierKey } from '$lib/server/zapier/key';
import { readZapierDeliveries } from '$lib/server/zapier/report';
import { countListening } from '$lib/server/zapier/subscriptions';
import { database, platform, staff } from '../context';
import type { Route } from './+types/_app.admin.integrations._index';

// the ways a system outside this deployment reaches it: Zapier's one key, the connections made from
// Claude and ChatGPT, and a row each to the API keys and the webhooks, which have pages of their own.
//
// Zapier's key is made and replaced here, shown once, and after that shown only by its head and
// tail — with the other thing Zapier asks for when an account connects (this address) once there is
// a key to paste beside it, and a strip over a feed that stopped reaching the Zaps. a connection is
// made from the chat, through ./admin.connector.allow.tsx, or by the deployment's own setup
// (`setupKeyInsert` in $lib/server/connector/keys.ts), never here; Revoke ends its key at once.
//
// what the key is and why nothing can show it twice is `$lib/server/zapier/key.ts`'s header; what
// a replace does to the Zaps on the old key is `replaceZapierKey` there. this route turns a press
// into one of those calls.
//
// **only the deployer's session reaches this page**, the predicate ./_app.admin.members.tsx reads
// — `context.get(staff).id === STAFF_USER_ID` — read here by the loader and by the action alike, and
// by ./_app.tsx to leave the rail's Integrations row out for anyone else. a member's GET and
// POST alike are answered with the dashboard's not-found (`notFound` in
// $lib/server/db/load-failure.ts); its body names the rule for an agent that sent the request by
// hand.
//
// **the key is in the press's answer and nowhere else.** the action answers it rather than
// redirecting, so it rides that one response into `ShownOnce`; no loader returns it.
//
// **a replace names the key it was asked about**, the id the page was shown, so a second press
// sent against a page still showing that key ends nothing: it answers `conflict`. a refused press —
// a second make, a replace naming a key already replaced — answers 409 with a sentence under the
// key, and `shouldRevalidate` reads the page again after it, so the row the sentence sits in
// shows the key that stands and the press it offers.
//
// the address is the origin the API page publishes (`publishedOrigin` in $lib/server/auth/env.ts):
// the pinned one where `BETTER_AUTH_URL` names one, this request's own where not, and `https:`
// whichever it is, so a page reached over plain http never hands Zapier an address it would send
// the key over in the clear.

/** the screen's name, in its heading and in the document title. */
const SCREEN_TITLE = 'Integrations';

/** the address this screen answers on, and the one every press posts to. */
const SCREEN = '/admin/integrations';

/** the operator's own list of Zaps on Zapier, where an erroring or switched-off Zap is found. */
const YOUR_ZAPS = 'https://zapier.com/app/zaps';

const NOT_HERE =
	`No page at ${SCREEN} for a member’s session. Integrations are managed from the ` +
	'deployer’s session: sign in with `ADMIN_PASSWORD` at /login.';

const MAKE_FORM_ID = 'zapier-key-make';
const REPLACE_FORM_ID = 'zapier-key-replace';
const REVOKE_FORM_ID = 'connection-revoke';
const SCREEN_FORMS = [MAKE_FORM_ID, REPLACE_FORM_ID, REVOKE_FORM_ID] as const;

/** what a box the request did not carry is told. */
const MISSING = 'required';

/** the make states no box; the body says which form it came from, and nothing else. */
const MAKE_FORM = defineForm({ id: MAKE_FORM_ID, schema: z.object({}) });

/** the id of the row a press acts on, as its hidden box posts it. */
const ROW_ID = z
	.string({ error: MISSING })
	.min(1, { error: MISSING })
	.max(64, { error: 'must be at most 64 characters' });

/** the replace states the id of the key the question was asked about; the header says why. */
const REPLACE_FORM = defineForm({
	id: REPLACE_FORM_ID,
	schema: z.object({ key_id: ROW_ID })
});

const REVOKE_FORM = defineForm({
	id: REVOKE_FORM_ID,
	schema: z.object({ connection_id: ROW_ID })
});

/** what each refusal `makeZapierKey` and `replaceZapierKey` can answer with says, under the key. */
const REFUSED = {
	key_exists: 'A key was already made, so no second one was. Replace it to get a key you can copy.',
	no_key: 'There was no key to replace, so nothing changed. Generate one.',
	conflict:
		'The key this page showed was already replaced, so nothing changed. The key shown now is the current one: replace it to get a key you can copy.'
} as const;

/** how long the oldest event still owed may wait before the page says your Zaps are behind. */
const LATE_MS = 60 * 60_000;

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, url }: Route.LoaderArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);

	const db = context.get(database);
	const now = new Date();
	const [key, listening, deliveries, connections] = await Promise.all([
		readZapierKey(db),
		countListening(db),
		readZapierDeliveries(db, now),
		listConnections(db)
	]);
	const report: ZapierReport = {
		key:
			key === null
				? null
				: {
						id: key.id,
						prefix: key.prefix,
						lastFour: key.lastFour,
						madeAt: key.madeAt.toISOString()
					},
		listening,
		deliveries: {
			waiting: deliveries.waiting,
			failed: deliveries.failed,
			oldestWaitingAt: deliveries.oldestWaitingAt?.toISOString() ?? null
		}
	};
	const late =
		deliveries.oldestWaitingAt !== null &&
		now.getTime() - deliveries.oldestWaitingAt.getTime() > LATE_MS;
	return {
		address: publishedOrigin(url, readPin(readAuthEnv(context.get(platform).env))),
		report,
		late,
		replacing: key !== null && url.searchParams.get('confirm') === 'replace',
		connections: connections.map((row) => ({
			id: row.id,
			key: `${row.prefix}…${row.lastFour}`,
			allowedBy: row.allowedByName,
			createdAt: row.createdAt.toISOString(),
			lastUsedAt: row.lastUsedAt?.toISOString() ?? null
		}))
	};
}

/**
 * every press this screen takes. **the request body is read exactly once, here** — and not at all
 * for a member, who is answered before it.
 */
export async function action(args: Route.ActionArgs) {
	if (args.context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);

	const body = await args.request.formData();
	switch (submittedForm(body, SCREEN_FORMS)) {
		case MAKE_FORM_ID:
			return make(args, body);
		case REPLACE_FORM_ID:
			return replace(args, body);
		case REVOKE_FORM_ID:
			return revoke(args, body);
	}

	// the arms are declared inside the action for the reason ./_app.admin.integrations.api.tsx gives:
	// react router strips the `action` export from the browser bundle and nothing else.

	async function make({ context }: Route.ActionArgs, body: FormData) {
		const submission = parseForm(body, MAKE_FORM);
		if (!submission.ok) return invalid(400, submission.reject());

		const made = await makeZapierKey(context.get(database));
		if (!made.ok) return invalid(409, unread(MAKE_FORM, REFUSED[made.reason]));
		const report: ZapierPressReport = {
			press: 'make',
			key: made.key,
			madeAt: made.madeAt.toISOString(),
			disconnected: 0,
			paused: 0,
			notPaused: 0
		};
		return { made: report };
	}

	async function replace({ context }: Route.ActionArgs, body: FormData) {
		const submission = parseForm(body, REPLACE_FORM);
		if (!submission.ok) return invalid(400, submission.reject());

		const replaced = await replaceZapierKey(context.get(database), fetch, submission.value.key_id);
		if (!replaced.ok) return invalid(409, unread(REPLACE_FORM, REFUSED[replaced.reason]));
		const report: ZapierPressReport = {
			press: 'replace',
			key: replaced.key,
			madeAt: replaced.madeAt.toISOString(),
			disconnected: replaced.disconnected,
			paused: replaced.paused,
			notPaused: replaced.notPaused
		};
		return { made: report };
	}

	/** a connection that had already ended answers as one ended now: either way its key is dead. */
	async function revoke({ context }: Route.ActionArgs, body: FormData) {
		const submission = parseForm(body, REVOKE_FORM);
		if (!submission.ok) return invalid(400, submission.reject());

		await revokeConnectorKey(context.get(database), submission.value.connection_id, 'dashboard');
		return { revoked: true };
	}
}

/**
 * the page is read again after a refused press on Zapier's key, which react router skips for a
 * 4xx by default: a 409 here means the key changed under the page, and the sentence it answers
 * with names the key the row now shows.
 */
export function shouldRevalidate({
	actionStatus,
	formData,
	defaultShouldRevalidate
}: ShouldRevalidateFunctionArgs) {
	const form = formData?.get(WHICH_FORM);
	const keyPress = form === MAKE_FORM_ID || form === REPLACE_FORM_ID;
	return actionStatus === 409 && keyPress ? true : defaultShouldRevalidate;
}

type Listening = ZapierReport['listening'];

export default function Integrations({ loaderData, actionData }: Route.ComponentProps) {
	const { address, report, late, replacing, connections } = loaderData;
	const made = actionData && 'made' in actionData ? actionData.made : undefined;
	const [shown, done] = useShownOnce(made?.key);

	// the key row's press — Generate or Replace key, whichever stands — handed to both dialogs as
	// `fallbackFocus` and focused when a refusal lands. a refusal commits before the read that follows
	// it, and that read can swap Generate for Replace key under the focus, so the effect runs again
	// once the key the page shows has changed and focuses whichever press stands then.
	const press = useRef<HTMLElement>(null);
	const refused = pressRefusal(actionData);
	const shownKey = report.key?.id;
	useEffect(() => {
		if (refused !== undefined) press.current?.focus();
	}, [refused, shownKey]);

	return (
		<Stack>
			<ScreenHeading title={SCREEN_TITLE} />
			<FeedStrips deliveries={report.deliveries} late={late} />
			<Section card labelledBy="integrations-zapier">
				<h2 id="integrations-zapier">Zapier</h2>
				<KeyRow held={report.key} refused={refused} press={press} />
				{report.key === null ? null : (
					<StatedValue
						flush
						label="Your deployment address"
						block={<CodeSlab content={address} oneline copyable copyLabel="Copy address" />}
					/>
				)}
			</Section>
			<Connections
				connections={connections}
				answer={actionData !== undefined && 'revoked' in actionData ? actionData : null}
			/>
			<ul className="adm-card adm-links">
				{PAGES.map(({ to, name }) => (
					<li key={to}>
						<Link to={to} className="adm-links__link">
							{name}
							<Mark name="chevron-right" />
						</Link>
					</li>
				))}
			</ul>
			{replacing && report.key !== null ? (
				<ReplaceCard held={report.key} listening={report.listening} press={press} />
			) : null}
			{shown ? (
				<ShownOnce
					title="Copy the key for Zapier"
					secret={shown}
					copyLabel="Copy the key"
					onDone={done}
					fallbackFocus={press}
				>
					{made?.press === 'replace' && made.disconnected > 0 ? <Disconnected made={made} /> : null}
				</ShownOnce>
			) : null}
		</Stack>
	);
}

/** the two integrations with pages of their own. */
const PAGES = [
	{ to: href('/admin/integrations/api'), name: 'API keys' },
	{ to: href('/admin/integrations/webhooks'), name: 'Webhooks' }
];

type Connection = Route.ComponentProps['loaderData']['connections'][number];

/**
 * every live connection, each with the press that ends it. a revoke takes its row and the press on
 * it off the page, so the heading takes the focus and a toast says what happened.
 */
function Connections({
	connections,
	answer
}: {
	readonly connections: readonly Connection[];
	/** the last press's answer where it was a revoke that landed. */
	readonly answer: { readonly revoked: boolean } | null;
}) {
	const heading = useRef<HTMLHeadingElement>(null);
	const navigation = useNavigation();
	// not while another revoke is under way, and not before the list has been read again.
	const landed =
		answer !== null &&
		(navigation.state === 'idle' || navigation.formData?.get(WHICH_FORM) !== REVOKE_FORM.id);
	useEffect(() => {
		if (landed && document.activeElement === document.body) heading.current?.focus();
	}, [landed]);
	useLandedToast(answer, landed ? 'Connection revoked' : null);

	return (
		<Section card labelledBy="integrations-connections">
			<h2 id="integrations-connections" ref={heading} tabIndex={-1}>
				Claude & ChatGPT connections
			</h2>
			{connections.length === 0 ? (
				<p className="adm-hint">No connections yet.</p>
			) : (
				<ul className="adm-connections">
					{connections.map((connection) => (
						<ConnectionRow key={connection.id} connection={connection} />
					))}
				</ul>
			)}
		</Section>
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

/** the sentence a refused press answered with, from whichever of the two it was. */
function pressRefusal(actionData: AdminActionData): string | undefined {
	return (
		resultFor(MAKE_FORM, actionData)?.error?.['']?.at(-1) ??
		resultFor(REPLACE_FORM, actionData)?.error?.['']?.at(-1)
	);
}

const zaps = (n: number) => `${n} ${n === 1 ? 'Zap' : 'Zaps'}`;

/** what the owner of `n` disconnected Zaps does next, whichever Zapier turned off. */
const reconnect = (n: number) =>
	`Reconnect ${n === 1 ? 'it' : 'each'} in Zapier with the new key, then turn it back on.`;

/**
 * the key as a page may show it — its head and tail, never the key — with Replace key, which asks
 * first, beside it; and Generate where there is none.
 *
 * the refusal is a sibling of both and never inside either: a refused make is read again into the
 * key's own row, and a refusal drawn again there would be said twice by a screen reader.
 */
function KeyRow({
	held,
	refused,
	press
}: {
	readonly held: ZapierReport['key'];
	readonly refused: string | undefined;
	readonly press: RefObject<HTMLElement | null>;
}) {
	const navigation = useNavigation();
	// the make's own submission, through the `loading` that follows it: a press re-armed before the
	// answer lands is a second make, which is refused.
	const making =
		navigation.state !== 'idle' && navigation.formData?.get(WHICH_FORM) === MAKE_FORM.id;
	const describedBy = refused === undefined ? undefined : KEY_REFUSED;
	const hold = (node: HTMLElement | null) => {
		press.current = node;
	};

	return (
		<Grouped>
			{held === null ? (
				<Form method="post" preventScrollReset className="adm-grouped">
					<input {...whichForm(MAKE_FORM.id)} />
					<p>{KEY_LABEL}</p>
					<div className="adm-actions">
						<Button
							ref={hold}
							type="submit"
							variant="primary"
							aria-describedby={describedBy}
							aria-busy={making}
							aria-disabled={making || undefined}
							onClick={(event) => {
								if (making) event.preventDefault();
							}}
						>
							{making ? 'Generating...' : 'Generate'}
						</Button>
					</div>
				</Form>
			) : (
				<Field
					id="zapier-key"
					label={KEY_LABEL}
					code
					readOnly
					spellCheck={false}
					value={`${held.prefix}${'•'.repeat(12)}${held.lastFour}`}
					beside={
						// a link dressed as a button, because it writes nothing: it asks.
						<Button
							ref={hold}
							as={Link}
							to={`${SCREEN}?confirm=replace`}
							preventScrollReset
							mark="refresh-cw"
							aria-label="Replace key"
							aria-describedby={describedBy}
						/>
					}
				/>
			)}
			{refused === undefined ? null : <FieldMessage id={KEY_REFUSED}>{refused}</FieldMessage>}
		</Grouped>
	);
}

const KEY_LABEL = 'API key to use with Better Giving Zapier Integration';

const KEY_REFUSED = 'zapier-key-err';

/**
 * the question over the page, in the top layer: a replace ends every Zap on the old key, and that
 * cannot be taken back. it states what the press costs against this deployment's own Zaps.
 *
 * the form states the key the question names, and the press posts to the screen's own address
 * rather than to this question's, in place of it in the history: whatever the action answers
 * lands on the page with the question down — the new key shown once in its own card, or a refusal
 * said under the key once the page is read again — and Back does not ask it again.
 */
function ReplaceCard({
	held,
	listening,
	press
}: {
	readonly held: NonNullable<ZapierReport['key']>;
	readonly listening: Listening;
	readonly press: RefObject<HTMLElement | null>;
}) {
	const navigate = useNavigate();
	const navigation = useNavigation();
	const replacing =
		navigation.state !== 'idle' && navigation.formData?.get(WHICH_FORM) === REPLACE_FORM.id;
	const total = listening.newGift + listening.newDonor + listening.giftRefunded;
	const each = [
		{ n: listening.newGift, on: 'settled gifts' },
		{ n: listening.newDonor, on: 'new donors' },
		{ n: listening.giftRefunded, on: 'refunds' }
	]
		.filter(({ n }) => n > 0)
		.map(({ n, on }) => `${n} on ${on}`)
		.join(', ');

	return (
		<Form method="post" replace preventScrollReset>
			<input {...whichForm(REPLACE_FORM.id)} />
			<input type="hidden" name="key_id" value={held.id} />
			<Modal
				title="Replace the Zapier key?"
				danger="Yes, replace"
				dangerProps={{
					type: 'submit',
					// the press's own `formaction`, which react router reads before the form's.
					formAction: SCREEN,
					'aria-busy': replacing,
					'aria-disabled': replacing || undefined,
					onClick: (event) => {
						if (replacing) event.preventDefault();
					}
				}}
				cancel="Cancel"
				cancelProps={{ as: Link, to: SCREEN, preventScrollReset: true }}
				onDismiss={() => navigate(SCREEN, { preventScrollReset: true })}
				fallbackFocus={press}
			>
				<p className="adm-prose">The key ending {held.lastFour} stops working.</p>
				{total > 0 ? (
					<p className="adm-prose">
						{zaps(total)} {total === 1 ? 'disconnects' : 'disconnect'}: {each}.
					</p>
				) : null}
				<p className="adm-prose">
					{total > 0 ? reconnect(total) : 'Paste the new key into Zapier.'}
				</p>
			</Modal>
		</Form>
	);
}

/**
 * what a replace did to the Zaps on the old key, said in the card that shows the new key: how many
 * it disconnected, and how many of those Zapier did not turn off — they still read as on there,
 * and only turning them off and on again subscribes them on the new key (`pauseZaps` in
 * $lib/server/zapier/subscriptions.ts).
 */
function Disconnected({ made }: { readonly made: ZapierPressReport }) {
	const { disconnected, notPaused: still } = made;
	const one = disconnected === 1;
	const sentence =
		still === 0
			? reconnect(disconnected)
			: still === disconnected
				? `${one ? 'It still reads' : 'They still read'} as on in Zapier. Reconnect ${one ? 'it' : 'each'} with the new key, then turn ${one ? 'it' : 'each'} off and on again.`
				: `${reconnect(disconnected)} ${still} of them still ${still === 1 ? 'reads' : 'read'} as on in Zapier: turn ${still === 1 ? 'it' : 'those'} off and on again.`;
	return (
		<p className="adm-prose">
			{zaps(disconnected)} disconnected. {sentence}
		</p>
	);
}

/**
 * the strip over a feed that stopped reaching the Zaps: red for deliveries given up in the past
 * week, amber for the oldest one still owed waiting past an hour. neither has a press here — a
 * given-up delivery is never sent again ($lib/server/zapier/report.ts) — so each links to the
 * operator's Zaps, where the cause is.
 */
function FeedStrips({
	deliveries,
	late
}: {
	readonly deliveries: ZapierReport['deliveries'];
	readonly late: boolean;
}) {
	const toZaps = (
		<Button as="a" href={YOUR_ZAPS} target="_blank" rel="noreferrer" markAfter="external-link">
			Open your Zaps
		</Button>
	);
	const { failed, waiting } = deliveries;
	return (
		<>
			{failed > 0 ? (
				<Banner tone="blocker" word="Deliveries given up" actions={toZaps}>
					{failed} {failed === 1 ? 'delivery' : 'deliveries'} to your Zaps{' '}
					{failed === 1 ? 'was' : 'were'} given up in the past week, after three days of retries. A
					Zap that is off or erroring is the usual cause.
				</Banner>
			) : null}
			{late ? (
				<Banner tone="attention" word="Your Zaps are behind" actions={toZaps}>
					{waiting} {waiting === 1 ? 'delivery is' : 'deliveries are'} waiting, the oldest for over
					an hour. A Zap that is off or erroring is the usual cause.
				</Banner>
			) : null}
		</>
	);
}
