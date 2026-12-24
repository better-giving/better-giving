import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { envLine, RECREATE_APP } from '@better-giving/operator/deploy-split';
import { ActionMenu } from '@better-giving/operator/components/controls/ActionMenu';
import { Button } from '@better-giving/operator/components/controls/Button';
import { SaveButton } from '@better-giving/operator/components/controls/SaveButton';
import { CodeSlab, InlineCode } from '@better-giving/operator/components/data/CodeSlab';
import { Field } from '@better-giving/operator/components/forms/Field';
import { FieldMessage } from '@better-giving/operator/components/forms/FieldMessage';
import { SelectWithNote } from '@better-giving/operator/components/forms/SelectWithNote';
import { StatedValue } from '@better-giving/operator/components/forms/StatedValue';
import { Stack } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { StatusLedger, StatusLine } from '@better-giving/operator/components/status/StatusLine';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { useSaveState } from '@better-giving/operator/save-state.react';
import {
	type ChangeEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useId,
	useRef,
	useState
} from 'react';
import {
	href,
	redirectDocument,
	type ShouldRevalidateFunctionArgs,
	useFetcher
} from 'react-router';
import { z } from 'zod';
import { type CrumbHandle, ScreenHeading } from '$lib/admin/crumbs';
import { screenTitle } from '$lib/admin/screen-title';
import { buttonState } from '$lib/admin/save-button-state';
import { formPress } from '$lib/admin/unreached';
import { resultFor, whichForm } from '$lib/admin/use-admin-form';
import { defineForm, type FormRejection, WHICH_FORM } from '$lib/forms/definition';
import { readAccountingDate } from '$lib/ledger/input-schema';
import { retryFailedEntries } from '$lib/server/accounting/backlog';
import { connectFlowOrigin, mintConnectLink } from '$lib/server/accounting/connect-link';
import {
	type ChosenAccount,
	disconnectQuickbooks,
	readQuickbooksConnection,
	saveQuickbooksAccounts
} from '$lib/server/accounting/connection';
import { createAccountingProvider } from '$lib/server/accounting/factory';
import { moveQuickbooksStartAt, previewQuickbooksStartAt } from '$lib/server/accounting/outbox';
import { ACCOUNT_ROLES, type AccountRole } from '$lib/server/accounting/provider';
import { fitsRole } from '$lib/server/accounting/quickbooks-accounts';
import {
	dayOf,
	readQuickbooksScreen,
	type StartDateAsk,
	startDateAsk
} from '$lib/server/accounting/quickbooks-screen';
import { readAuthEnv, STAFF_USER_ID } from '$lib/server/auth';
import { invalid, parseForm, submittedForm } from '$lib/server/conform';
import { notFound } from '$lib/server/db/load-failure';
import { auth, database, platform, staff } from '../context';
import type { Route } from './+types/_app.admin.integrations.quickbooks';

// the keys are set in .env and no box here takes one. the deployer's screen reads
// `$lib/server/accounting/quickbooks-screen.ts`, and the round trip to Intuit leaves from a press
// here and comes back through ./quickbooks.connect.tsx and ./quickbooks.callback.tsx.

/** each form's id, as the literal a body names itself with. */
const CONNECT_ID = 'quickbooks-connect';
const DISCONNECT_ID = 'quickbooks-disconnect';
const RETRY_ID = 'quickbooks-retry';
const ACCOUNTS_ID = 'quickbooks-accounts';
const START_PREVIEW_ID = 'quickbooks-start-date-preview';
const START_ID = 'quickbooks-start-date';
const SCREEN_FORMS = [
	CONNECT_ID,
	DISCONNECT_ID,
	RETRY_ID,
	ACCOUNTS_ID,
	START_PREVIEW_ID,
	START_ID
] as const;

/** the presses over QuickBooks, which state nothing a body could choose: the company is the row's. */
const CONNECT_FORM = defineForm({ id: CONNECT_ID, schema: z.object({}) });
const DISCONNECT_FORM = defineForm({ id: DISCONNECT_ID, schema: z.object({}) });
const RETRY_FORM = defineForm({ id: RETRY_ID, schema: z.object({}) });

/**
 * every role's account, by id: income and fees one each, and each holding one or none. every role
 * is in the body — a holding the screen draws no picker for rides as a hidden box holding what is
 * stored — so a save is the operator's whole answer and never clears a role by leaving it out.
 */
const pick = z.string({ error: 'required' });
const holding = z.string().optional();
const ACCOUNTS_FORM = defineForm({
	id: ACCOUNTS_ID,
	schema: z.object({
		income: pick,
		fee: pick,
		stripeBalance: holding,
		paypalBalance: holding,
		chariotBalance: holding,
		nowpaymentsBalance: holding,
		undepositedFunds: holding
	})
});

/** the earliest day a gift is sent from, read as that day's first instant in UTC. */
const startOn = z.string({ error: 'required' }).superRefine((text, ctx) => {
	const { problem } = readAccountingDate(text);
	if (problem !== null) ctx.addIssue({ code: 'custom', message: problem });
});
const START_PREVIEW_FORM = defineForm({
	id: START_PREVIEW_ID,
	schema: z.object({ start_on: startOn })
});
const START_FORM = defineForm({ id: START_ID, schema: z.object({ start_on: startOn }) });

/** what a member's session is told about a QuickBooks press, which is the deployer's alone. */
const NOT_HERE = 'Only whoever set up this site can manage QuickBooks.';

/** what a press that needs a company is told where none is connected. */
const NOT_CONNECTED = 'No QuickBooks company is connected. Connect one, then try again.';

/** what a pick the company's chart no longer holds is told. */
const NOT_IN_CHART = 'isn’t in the company’s chart of accounts any more. Choose again.';

/**
 * what a pick whose type does not fit its role is told, completing the picker's label. the pickers
 * offer only what fits, so the one way here is a chart that changed at Intuit after the page drew it.
 */
const misfitSays = (role: AccountRole): string =>
	role === 'income' || role === 'fee'
		? 'pick another account from this list'
		: 'pick an Other Current Asset account, never a bank account';

/** the screen's name, in its heading and in the document title. */
const SCREEN_TITLE = 'QuickBooks';

export const handle = {
	crumbs: ({ pathname }) => [
		{ href: href('/admin/integrations'), label: 'Integrations' },
		{ href: pathname, label: SCREEN_TITLE }
	]
} satisfies CrumbHandle;

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

export async function loader({ context, request }: Route.LoaderArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);
	const db = context.get(database);
	try {
		const { env, deferred } = context.get(platform);
		return { quickbooks: await readQuickbooksScreen(env, db, deferred, request.url, new Date()) };
	} catch (e) {
		console.error('reading where the books stand at QuickBooks failed:', e);
		return { quickbooks: 'unreadable' as const };
	}
}

export async function action({ context, request }: Route.ActionArgs) {
	if (context.get(staff).id !== STAFF_USER_ID) notFound(NOT_HERE);
	const body = await request.formData();
	const pressed = submittedForm(body, SCREEN_FORMS);
	switch (pressed) {
		case CONNECT_ID:
			return startConnect(body);
		case DISCONNECT_ID:
			return disconnect(body);
		case RETRY_ID:
			return retry(body);
		case ACCOUNTS_ID:
			return saveAccounts(body);
		case START_PREVIEW_ID:
			return previewStart(body);
		case START_ID:
			return moveStart(body);
	}

	// the arms are declared inside the action because react router strips the `action` export from
	// the browser bundle and nothing else: a module-scope helper reaching `$lib/server/**` would ship
	// it (../routes.spec.ts holds that over the module graph).

	/**
	 * the trip to Intuit's consent screen, which leaves this page for good: a document redirect to
	 * the signed start address ./quickbooks.connect.tsx checks, which mints the `state` and sends the
	 * browser on. the address is minted behind this deployer's session, which is the guard that
	 * keeps a stranger from connecting their own books ($lib/server/accounting/connect-link.ts).
	 */
	async function startConnect(body: FormData) {
		const submission = parseForm(body, CONNECT_FORM);
		if (!submission.ok) return invalid(400, submission.reject());
		// the key the gate already resolved for this request, off the auth instance it built with it:
		// a second read here would be a second resolve the gate exists to make once
		// (../routes.spec.ts). an instance from the gate always holds one: $lib/server/auth/index.ts
		// refuses to build one over an empty key.
		const secret = context.get(auth).options.secret;
		if (secret === undefined) throw new Error('the gate built an auth instance with no secret');
		return redirectDocument(
			await mintConnectLink({
				secret,
				origin: connectFlowOrigin(readAuthEnv(context.get(platform).env), new URL(request.url)),
				now: new Date()
			})
		);
	}

	/**
	 * the credential revoked at Intuit and the connection forgotten here, whatever the revoke
	 * answered: a row kept over a failed revoke is a connection nothing can use. a revoke Intuit did
	 * not confirm is said, because a grant left live there is only ended from Intuit's side.
	 */
	async function disconnect(body: FormData) {
		const submission = parseForm(body, DISCONNECT_FORM);
		if (!submission.ok) return invalid(400, submission.reject());
		const db = context.get(database);
		const revoked = await createAccountingProvider(context.get(platform).env, db).revokeTokens();
		await disconnectQuickbooks(db);
		return {
			disconnected: revoked.ok
				? { revoked: true as const }
				: { revoked: false as const, detail: revoked.detail }
		};
	}

	/** every gift given up on, queued again — for a company that is there to take them. */
	async function retry(body: FormData) {
		const submission = parseForm(body, RETRY_FORM);
		if (!submission.ok) return invalid(400, submission.reject());
		const db = context.get(database);
		if ((await readQuickbooksConnection(db)) === null) {
			return invalid(409, submission.reject({ formErrors: [NOT_CONNECTED] }));
		}
		return { retried: await retryFailedEntries(db) };
	}

	/** what moving the start date would queue and drop, written nowhere, and what to ask first. */
	async function previewStart(body: FormData) {
		const submission = parseForm(body, START_PREVIEW_FORM);
		if (!submission.ok) return invalid(400, submission.reject());
		const db = context.get(database);
		const connection = await readQuickbooksConnection(db);
		if (connection === null) {
			return invalid(409, submission.reject({ formErrors: [NOT_CONNECTED] }));
		}
		// the schema's own read, taken again for the instant rather than the sentence.
		const to = readAccountingDate(submission.value.start_on).at;
		if (to === null) return invalid(400, submission.reject());
		const move = await previewQuickbooksStartAt(db, to, new Date());
		return {
			preview: {
				startOn: submission.value.start_on,
				ask: startDateAsk(
					move,
					dayOf(connection.startAt),
					submission.value.start_on,
					connection.companyName ?? connection.realmId
				)
			}
		};
	}

	async function moveStart(body: FormData) {
		const submission = parseForm(body, START_FORM);
		if (!submission.ok) return invalid(400, submission.reject());
		const db = context.get(database);
		if ((await readQuickbooksConnection(db)) === null) {
			return invalid(409, submission.reject({ formErrors: [NOT_CONNECTED] }));
		}
		const to = readAccountingDate(submission.value.start_on).at;
		if (to === null) return invalid(400, submission.reject());
		await moveQuickbooksStartAt(db, to, new Date());
		return { moved: submission.value.start_on };
	}

	/**
	 * every role's account, each id checked against the company's own chart and the role it is
	 * picked for before anything is stored, and stored under the chart's name for it rather than one
	 * a body could send.
	 */
	async function saveAccounts(body: FormData) {
		const submission = parseForm(body, ACCOUNTS_FORM);
		if (!submission.ok) return invalid(400, submission.reject());
		const db = context.get(database);
		if ((await readQuickbooksConnection(db)) === null) {
			return invalid(409, submission.reject({ formErrors: [NOT_CONNECTED] }));
		}
		const chart = await createAccountingProvider(context.get(platform).env, db).listAccounts();
		if (!chart.ok) return invalid(500, submission.reject({ formErrors: [chart.detail] }));

		const refused: Record<string, string[]> = {};
		const chosen: Partial<Record<AccountRole, ChosenAccount | null>> = {};
		for (const role of ACCOUNT_ROLES) {
			const id = submission.value[role];
			if (id === undefined) {
				chosen[role] = null;
				continue;
			}
			const account = chart.value.find((entry) => entry.id === id);
			if (account === undefined) refused[role] = [NOT_IN_CHART];
			else if (!fitsRole(account, role)) refused[role] = [misfitSays(role)];
			else chosen[role] = { id: account.id, name: account.name };
		}
		const { income, fee } = chosen;
		if (Object.keys(refused).length > 0 || income == null || fee == null) {
			return invalid(400, submission.reject({ fieldErrors: refused }));
		}
		await saveQuickbooksAccounts(db, {
			income,
			fee,
			stripeBalance: chosen.stripeBalance ?? null,
			paypalBalance: chosen.paypalBalance ?? null,
			chariotBalance: chosen.chariotBalance ?? null,
			nowpaymentsBalance: chosen.nowpaymentsBalance ?? null,
			undepositedFunds: chosen.undepositedFunds ?? null
		});
		return { saved: true as const };
	}
}

/**
 * a press whose request never reached the server, answered in the browser as the refusal of the
 * form that was pressed rather than with the error boundary ($lib/admin/unreached.ts).
 */
export function clientAction({ request, serverAction }: Route.ClientActionArgs) {
	return formPress(request, serverAction);
}

/**
 * the start-date preview writes nothing. reloading would spend a metered call to Intuit for the
 * same chart.
 */
export function shouldRevalidate({
	formData,
	defaultShouldRevalidate
}: ShouldRevalidateFunctionArgs) {
	const pressed = formData?.get(WHICH_FORM);
	if (pressed === START_PREVIEW_ID) return false;
	return defaultShouldRevalidate;
}

type LoaderData = Route.ComponentProps['loaderData'];
type QuickbooksRead = Exclude<LoaderData['quickbooks'], 'unreadable'>;
type Company = NonNullable<QuickbooksRead['company']>;
type Role = keyof Company['picks'];
type Holding = QuickbooksRead['holdings'][number];

/** a press's answer where the server refused it, or where it never reached the server. */
type Refused = { readonly form?: FormRejection };
type DisconnectAnswer = Refused & {
	readonly disconnected?:
		| { readonly revoked: true }
		| { readonly revoked: false; readonly detail: string };
};
type RetryAnswer = Refused & { readonly retried?: number };
type AccountsAnswer = Refused & { readonly saved?: true };
type PreviewAnswer = Refused & {
	readonly preview?: { readonly startOn: string; readonly ask: StartDateAsk | null };
};
type MoveAnswer = Refused & { readonly moved?: string };

/** what a press's form-wide refusal says, or nothing. */
const formRefusal = (form: { readonly id: string }, answer: Refused | undefined) =>
	resultFor(form, answer)?.error?.['']?.[0];

/** where an operator creates the Intuit app whose keys go in `.env`. */
const INTUIT_DEVELOPER = 'https://developer.intuit.com/';

/** what each picker is called. */
const PICK_LABEL: Record<Role, string> = {
	income: 'Income',
	fee: 'Processing fees',
	stripeBalance: 'Stripe balance',
	paypalBalance: 'PayPal balance',
	chariotBalance: 'Chariot balance',
	nowpaymentsBalance: 'NOWPayments balance',
	undepositedFunds: 'Gifts recorded by hand'
};

/**
 * the line over each holding's picker: what the bookkeeper does when the money moves on. this
 * deployment hears no payout, so the money leaving a holding is recorded off the bank feed.
 */
const HOLDING_HINT: Record<Holding, string> = {
	stripeBalance: payoutHint('Stripe'),
	paypalBalance: payoutHint('PayPal'),
	chariotBalance: payoutHint('Chariot'),
	nowpaymentsBalance: payoutHint('NOWPayments'),
	undepositedFunds: 'Record each deposit from your bank feed as a transfer out of this account.'
};

function payoutHint(processor: string): string {
	return `Record each ${processor} payout from your bank feed as a transfer out of this account.`;
}

const PICK_ROLES = [
	'income',
	'fee',
	'stripeBalance',
	'paypalBalance',
	'chariotBalance',
	'nowpaymentsBalance',
	'undepositedFunds'
] as const satisfies readonly Role[];

/** what a chart that could not be read says, by what the operator does about it. */
function chartSays(recourse: 'reconnect' | 'wait' | null): string {
	if (recourse === 'reconnect') return 'QuickBooks turned this connection down.';
	if (recourse === 'wait')
		return 'QuickBooks can’t be reached right now. This deployment keeps trying.';
	return 'This deployment couldn’t read your chart of accounts.';
}

/** one step: its word, its line, its mark, and what it opens onto. */
function Step({
	name,
	label,
	note,
	standing,
	children
}: {
	readonly name: 'setup' | 'connect' | 'accounts';
	readonly label: string;
	readonly note?: string | undefined;
	readonly standing: 'done' | 'current' | 'trouble' | 'locked';
	readonly children: ReactNode;
}) {
	const trouble = standing === 'trouble';
	const done = standing === 'done';
	const open = standing === 'current' || trouble;
	return (
		<StatusLine
			id={`quickbooks-${name}`}
			label={label}
			note={note}
			word={trouble ? 'Needs attention' : done ? 'Done' : 'To do'}
			wordOnMark
			labelAs="h2"
			tone={trouble ? 'blocker' : done ? 'done' : 'note'}
			// a step not yet done is the unfilled outline, which the note tone would draw as `info`.
			mark={trouble || done ? undefined : 'circle-dashed'}
			locked={standing === 'locked'}
			open={open}
			openFor={open ? ['current'] : []}
			beneath={children}
		/>
	);
}

/** a connected company still needs Setup if the server has lost its keys. */
export default function QuickBooks({ loaderData: { quickbooks: screen } }: Route.ComponentProps) {
	if (screen === 'unreadable') {
		return (
			<Stack>
				<ScreenHeading title={SCREEN_TITLE} />
				<Banner tone="attention" word="Couldn’t load QuickBooks settings. Reload the page." />
			</Stack>
		);
	}
	const { company, chart } = screen;
	const configured = screen.unsetKeys.length === 0;
	const lapsed = chart?.state === 'unreadable' && chart.recourse === 'reconnect';
	const showSetup = company === null || !configured;
	const canSync =
		configured &&
		company !== null &&
		!company.awaitingAccounts &&
		company.picks.income !== null &&
		company.picks.fee !== null;
	return (
		<Stack>
			<div className="adm-actions adm-company-head">
				<ScreenHeading title={SCREEN_TITLE} />
				{company === null ? (
					<StatusWord secondary>Not connected</StatusWord>
				) : (
					<CompanyMenu company={company} lapsed={lapsed} />
				)}
			</div>
			{showSetup || lapsed ? (
				<StatusLedger sections>
					{showSetup ? (
						<Step
							name="setup"
							label="Setup"
							note={
								configured
									? screen.shared
										? 'The shared Intuit app’s keys are on the server.'
										: 'Your Intuit app’s keys are on the server.'
									: SETUP_NOTE[setupFault(screen)]
							}
							standing={configured ? 'done' : 'current'}
						>
							{/* done behind a shared return address leaves nothing to show, and any element
							    here would draw a caret that opens onto nothing. */}
							{configured && screen.callback === null ? null : (
								<Stack>
									{configured ? null : (
										<ServerSteps
											unset={screen.unsetKeys}
											fault={setupFault(screen)}
											register={screen.callback !== null}
										/>
									)}
									{screen.callback === null ? null : <RedirectAddress address={screen.callback} />}
								</Stack>
							)}
						</Step>
					) : null}
					{company === null || lapsed ? (
						<Step
							name="connect"
							label="Connect"
							standing={!configured ? 'locked' : lapsed ? 'trouble' : 'current'}
						>
							{company === null ? (
								<NotConnected />
							) : (
								<Stack tight>
									<FieldMessage>{chartSays('reconnect')}</FieldMessage>
									<ConnectPress label="Sign in again" />
								</Stack>
							)}
						</Step>
					) : null}
					{company === null ? (
						<Step name="accounts" label="Accounts" standing="locked">
							{/* a fold with nothing beneath it draws no caret and no lock. */}
							<Stack />
						</Step>
					) : null}
				</StatusLedger>
			) : null}
			{company !== null && chart !== null ? (
				<section className="adm-named" aria-labelledby="quickbooks-accounts">
					<h2 id="quickbooks-accounts">Accounts</h2>
					<Accounts company={company} chart={chart} holdings={screen.holdings} />
				</section>
			) : null}
			{canSync ? (
				<section className="adm-named" aria-labelledby="quickbooks-sync">
					<h2 id="quickbooks-sync">Sync</h2>
					<Stack>
						<Backlog backlog={screen.backlog} />
						<StartDate company={company} />
					</Stack>
				</section>
			) : null}
		</Stack>
	);
}

/**
 * what Setup is short of: `return` where every Intuit key is set and only the shared-return values
 * are wrong, `shared` where the keys are missing behind a usable shared address, whatever state the
 * label is in (so they are the shared app's own, and a new app's would not match the address it
 * registered), `app` otherwise.
 */
type SetupFault = 'app' | 'shared' | 'return';

function setupFault(screen: Pick<QuickbooksRead, 'appKeysSet' | 'shared'>): SetupFault {
	if (screen.appKeysSet) return 'return';
	return screen.shared ? 'shared' : 'app';
}

const SETUP_NOTE: Record<SetupFault, string> = {
	app: 'Needs an Intuit app’s keys on the server',
	shared: 'Needs the shared Intuit app’s keys on the server',
	return: 'Needs the Intuit return address fixed on the server'
};

/**
 * the setup a deployment short of Intuit's keys needs, in two parts for two readers: the staff
 * sentence, and under it the steps for whoever runs the server, since no box here sets a key. the
 * `.env` lines are the named values' alone, so a deployment short of one is told that one, and
 * "set" covers a value that is missing and one that is there in the wrong form. only an `app`
 * fault is told to create an app. `register` is false behind a shared return address, which is
 * registered on an app this server does not hold, and while that pair is half set or malformed,
 * so the steps name no address to add.
 */
function ServerSteps({
	unset,
	fault,
	register
}: {
	readonly unset: QuickbooksRead['unsetKeys'];
	readonly fault: SetupFault;
	readonly register: boolean;
}) {
	const lines = unset.length === 1 ? 'this line' : 'these lines';
	const setLines = (
		<>
			Set {lines} in <InlineCode>.env</InlineCode> (DEPLOY.md, QuickBooks), then recreate the app:
		</>
	);
	return (
		<>
			<p className="adm-prose">
				{fault === 'return'
					? 'To send gifts to QuickBooks, this site’s return address for Intuit needs fixing. Ask whoever set up this site to fix it.'
					: fault === 'shared'
						? 'To send gifts to QuickBooks, this site needs the keys of the Intuit app it shares. Ask whoever set up this site to add them.'
						: 'To send gifts to QuickBooks, this site needs an Intuit app. Ask whoever set up this site to add it.'}{' '}
				The steps below are for them.
			</p>
			<div className="adm-named">
				<h3>For whoever runs the server</h3>
				<p className="adm-prose">
					{fault === 'app' ? (
						<>
							Create an app at <a href={INTUIT_DEVELOPER}>Intuit Developer</a>
							{register ? ' and add the address below to its redirect URIs' : ''}.{' '}
						</>
					) : fault === 'shared' ? (
						'Use the shared Intuit app’s keys, from whoever runs it, not a new app’s. '
					) : null}
					{setLines}
				</p>
				<CodeSlab label=".env" content={unset.map(envLine).join('\n')} copyable />
				<CodeSlab oneline content={RECREATE_APP} copyable copyLabel="Copy the command" />
			</div>
		</>
	);
}

/** the address to register at Intuit, copied out from here. */
function RedirectAddress({ address }: { readonly address: string }) {
	const caption = `${useId()}-redirect`;
	return (
		<div className="adm-stated adm-break">
			<span className="adm-field__label" id={caption}>
				Add this to your Intuit app’s redirect URIs
			</span>
			<CodeSlab oneline copyable content={address} copyLabel="Copy address" labelledBy={caption} />
		</div>
	);
}

/**
 * the press that leaves for Intuit's consent screen. the answer is a whole-document redirect, so a
 * press that landed is never drawn here: Intuit's page replaces this one, and the page the trip
 * ends on leads back.
 */
function ConnectPress({ label }: { readonly label: string }) {
	const fetcher = useFetcher<Refused>({ key: CONNECT_FORM.id });
	const busy = fetcher.state !== 'idle';
	const refused = busy ? undefined : formRefusal(CONNECT_FORM, fetcher.data);
	return (
		<fetcher.Form method="post" className="adm-stack">
			<input {...whichForm(CONNECT_FORM.id)} />
			<div className="adm-actions">
				<HeldButton busy={busy} variant="primary">
					{label}
				</HeldButton>
			</div>
			<p className="adm-hint">You’ll sign in at Intuit and choose the company there.</p>
			{refused === undefined ? null : <FieldMessage>{refused}</FieldMessage>}
		</fetcher.Form>
	);
}

/**
 * the way in, under what the last disconnect could not confirm: a revoke Intuit did not take leaves
 * the app among the company's connected apps, which is somewhere this screen cannot show.
 */
function NotConnected() {
	const { data } = useFetcher<DisconnectAnswer>({ key: DISCONNECT_FORM.id });
	useEffect(() => {
		// disconnecting removes the company button that held focus.
		if (data?.disconnected && document.activeElement === document.body) {
			document.querySelector<HTMLElement>('main h1')?.focus();
		}
	}, [data?.disconnected]);
	const unrevoked = data?.disconnected?.revoked === false ? data.disconnected : null;
	return (
		<Stack tight>
			{unrevoked === null ? null : (
				<>
					<FieldMessage>Intuit didn’t confirm the disconnect.</FieldMessage>
					<p className="adm-prose">{unrevoked.detail}</p>
					<p className="adm-prose">
						This deployment no longer holds the connection, but Intuit may still list the app as
						connected. In QuickBooks Online, open Apps, then My Apps, and disconnect it there.
					</p>
				</>
			)}
			<ConnectPress label="Choose a company" />
		</Stack>
	);
}

function CompanyMenu({ company, lapsed }: { readonly company: Company; readonly lapsed: boolean }) {
	const fetcher = useFetcher<DisconnectAnswer>({ key: DISCONNECT_FORM.id });
	const busy = fetcher.state !== 'idle';
	const refused = busy ? undefined : formRefusal(DISCONNECT_FORM, fetcher.data);
	const [asking, setAsking] = useState(false);
	const trigger = useRef<HTMLButtonElement>(null);
	const dismiss = () => setAsking(false);
	return (
		<>
			<ActionMenu
				placement="below-end"
				trigger={
					<button
						ref={trigger}
						type="button"
						className="ds-text-btn ds-text-btn-primary ds-text-btn-sm adm-company-trigger"
						aria-busy={busy || undefined}
						aria-disabled={busy || undefined}
						// the dialog returns focus here. block activation before the menu handles it.
						onClickCapture={(event) => {
							if (busy) event.preventDefault();
						}}
						onKeyDownCapture={(event) => {
							if (busy && ['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key))
								event.preventDefault();
						}}
					>
						{busy ? 'Disconnecting…' : lapsed ? company.name : `Connected to ${company.name}`}
					</button>
				}
				runs={[[{ label: 'Disconnect', destructive: true, onSelect: () => setAsking(true) }]]}
			/>
			{refused === undefined ? null : <FieldMessage>{refused}</FieldMessage>}
			{asking ? (
				<fetcher.Form method="post" onSubmit={dismiss}>
					<input {...whichForm(DISCONNECT_FORM.id)} />
					<Modal
						title={`Disconnect ${company.name}?`}
						fallbackFocus={trigger}
						onDismiss={dismiss}
						danger="Disconnect"
						dangerProps={{ type: 'submit' as const }}
						cancel="Cancel"
						cancelProps={{ type: 'button' as const, onClick: dismiss }}
					>
						<p className="adm-prose">
							Gifts won’t sync. The sync start date and any saved account choices will be cleared.
						</p>
					</Modal>
				</fetcher.Form>
			) : null}
		</>
	);
}

/** where a gift is posted, picked out of the company's own chart. */
function Accounts({
	company,
	chart,
	holdings
}: {
	readonly company: Company;
	readonly chart: NonNullable<QuickbooksRead['chart']>;
	readonly holdings: readonly Holding[];
}) {
	const moved = company.awaitingAccounts ? (
		<FieldMessage tone="needed">
			This connection moved to {company.name}, and nothing is sent to QuickBooks until its accounts
			are saved.
		</FieldMessage>
	) : null;

	if (chart.state === 'unreadable') {
		// what is wrong is said at the step it blocks: a lapsed credential at Connect, anything else
		// here. the picks stand as stored, and no box takes an id typed by hand.
		return (
			<Stack>
				{moved}
				{(['income', 'fee', ...holdings] as const).map((role) => (
					<StatedValue
						key={role}
						label={PICK_LABEL[role]}
						value={
							company.picks[role]?.name ??
							(role === 'income' || role === 'fee' ? 'Not picked' : 'None')
						}
					/>
				))}
				{chart.recourse === 'reconnect' ? null : (
					<FieldMessage>{chartSays(chart.recourse)}</FieldMessage>
				)}
			</Stack>
		);
	}

	return (
		<Stack>
			{moved}
			{/* keyed on what is stored, so the read after a save remounts the pickers on it. */}
			<AccountsForm
				key={PICK_ROLES.map((role) => company.picks[role]?.id ?? '').join('|')}
				company={company}
				chart={chart.accounts}
				holdings={holdings}
			/>
		</Stack>
	);
}

function AccountsForm({
	company,
	chart,
	holdings
}: {
	readonly company: Company;
	readonly chart: readonly {
		readonly id: string;
		readonly label: string;
		readonly roles: readonly Role[];
	}[];
	readonly holdings: readonly Holding[];
}) {
	const fetcher = useFetcher<AccountsAnswer>();
	const busy = fetcher.state !== 'idle';
	const answer = busy ? undefined : fetcher.data;
	const stored = Object.fromEntries(
		PICK_ROLES.map((role) => [role, company.picks[role]?.id ?? ''])
	) as Record<Role, string>;
	const [picks, setPicks] = useState(stored);
	const changed =
		company.awaitingAccounts || PICK_ROLES.some((role) => picks[role] !== stored[role]);
	const save = useSaveState({ landed: answer?.saved === true, changed, pending: busy });
	const refused = formRefusal(ACCOUNTS_FORM, answer);
	const boxError = (role: Role) => resultFor(ACCOUNTS_FORM, answer)?.error?.[role]?.[0];
	const id = useId();

	/**
	 * one picker over the chart, offering only the accounts that fit it. a stored pick the chart no
	 * longer offers stays shown, retired, until another is chosen, so the screen never silently
	 * moves where gifts are posted. income and fees open on a blank while nothing is chosen; a
	 * holding offers None always, since it holds that processor's gifts and nothing else.
	 */
	const picker = (role: Role, hint?: string) => {
		const options = chart
			.filter((account) => account.roles.includes(role))
			.map((account) => ({ value: account.id, label: account.label }));
		const showing = picks[role];
		const holding = role !== 'income' && role !== 'fee';
		const empty = holding
			? [{ value: '', label: 'None' }]
			: stored[role] === '' || showing === ''
				? [{ value: '', label: 'Choose an account' }]
				: [];
		const offered = showing === '' || options.some((option) => option.value === showing);
		return (
			<SelectWithNote
				key={role}
				id={`${id}-${role}`}
				name={role}
				label={PICK_LABEL[role]}
				hint={hint}
				options={[...empty, ...options]}
				retired={
					offered
						? undefined
						: {
								value: showing,
								label:
									chart.find((account) => account.id === showing)?.label ??
									company.picks[role]?.name ??
									showing
							}
				}
				value={showing}
				onValueChange={(value) => setPicks({ ...picks, [role]: value })}
				error={boxError(role)}
			/>
		);
	};

	return (
		<fetcher.Form method="post" className="adm-stack">
			<input {...whichForm(ACCOUNTS_FORM.id)} />
			{/* every role rides every save, so a holding with no picker carries what is stored. */}
			{PICK_ROLES.filter(
				(role) => role !== 'income' && role !== 'fee' && !holdings.includes(role)
			).map((role) => (
				<input key={role} type="hidden" name={role} value={stored[role]} />
			))}
			<fieldset className="adm-fieldset">
				<legend className="adm-fieldset__legend">What a gift is recorded as</legend>
				<div className="adm-pair adm-pair--side">
					{picker('income')}
					{picker('fee')}
				</div>
			</fieldset>
			<fieldset className="adm-fieldset">
				<legend className="adm-fieldset__legend">
					Where money waits before it reaches your bank
				</legend>
				{holdings.map((role) => picker(role, HOLDING_HINT[role]))}
			</fieldset>
			{refused === undefined ? null : <FieldMessage>{refused}</FieldMessage>}
			<div className="adm-actions">
				<SaveButton type="submit" state={buttonState(save)} label="Save accounts" elsewhere="" />
			</div>
		</fetcher.Form>
	);
}

/**
 * the gifts that were given up on, the refunds waiting behind them, and the press that queues the
 * gifts again — which reports what it queued beside itself.
 */
function Backlog({ backlog }: { readonly backlog: QuickbooksRead['backlog'] }) {
	const fetcher = useFetcher<RetryAnswer>({ key: RETRY_FORM.id });
	const busy = fetcher.state !== 'idle';
	const answer = busy ? undefined : fetcher.data;
	const refused = formRefusal(RETRY_FORM, answer);
	const retried = answer?.retried;
	if (backlog === null && retried === undefined && refused === undefined) return null;
	return (
		<fetcher.Form method="post" className="adm-stack">
			<input {...whichForm(RETRY_FORM.id)} />
			{backlog === null ? null : (
				<FieldMessage tone="needed">
					{backlog.failed === 1 ? '1 gift didn’t sync' : `${backlog.failed} gifts didn’t sync`}.
					{backlog.behind === null ? null : ` QuickBooks is ${backlog.behind} behind.`}
				</FieldMessage>
			)}
			{backlog?.held == null ? null : (
				<FieldMessage tone="needed">{heldSays(backlog.held)}</FieldMessage>
			)}
			<div className="adm-actions">
				{backlog === null ? null : <HeldButton busy={busy}>Try these again</HeldButton>}
				{/* mounted in every state, so the sentence arriving in it is announced. */}
				<span className="adm-hint" role="status">
					{retried === undefined
						? null
						: retried === 0
							? 'Nothing was left to send.'
							: `${retried} queued to sync again.`}
				</span>
			</div>
			{refused === undefined ? null : <FieldMessage>{refused}</FieldMessage>}
		</fetcher.Form>
	);
}

/**
 * the refunds waiting behind a gift given up on. a held refund is tried only once its gift is sent,
 * so a gift recorded in QuickBooks by hand rather than tried again sends none of its refunds.
 */
function heldSays({
	refunds,
	gifts
}: {
	readonly refunds: number;
	readonly gifts: number;
}): string {
	const waiting = refunds === 1 ? '1 refund is waiting' : `${refunds} refunds are waiting`;
	const on = gifts === 1 ? 'a gift' : 'gifts';
	const which = gifts === 1 ? 'that gift' : 'one of those gifts';
	const its = refunds === 1 ? 'its refund' : 'its refunds';
	return `${waiting} on ${on} that didn’t sync. If you record ${which} in QuickBooks by hand, record ${its} there by hand too.`;
}

/**
 * the earliest date a gift may carry to reach the books.
 *
 * **the save asks the deployment what the move touches before it makes it.** a move earlier queues
 * every gift owed from the new day on and a move later skips the unsent ones before it, so the
 * press previews first, and moves straight away where the preview found nothing to agree to and
 * behind a confirm naming what it sends or skips where it did.
 */
function StartDate({ company }: { readonly company: Company }) {
	const preview = useFetcher<PreviewAnswer>({ key: START_PREVIEW_FORM.id });
	const move = useFetcher<MoveAnswer>({ key: START_FORM.id });
	const busy = preview.state !== 'idle' || move.state !== 'idle';
	const [day, setDay] = useState(company.startOn);
	// the preview this form is waiting on, by the day it asked about, until it is answered.
	const [asked, setAsked] = useState<string | null>(null);
	const answered =
		asked !== null && preview.state === 'idle' && preview.data?.preview?.startOn === asked
			? preview.data.preview
			: null;
	const ask = answered?.ask ?? null;

	const submitMove = useCallback(
		(to: string) => {
			setAsked(null);
			move.submit({ [WHICH_FORM]: START_FORM.id, start_on: to }, { method: 'post' });
		},
		[move.submit]
	);
	useEffect(() => {
		if (answered !== null && answered.ask === null) submitMove(answered.startOn);
	}, [answered, submitMove]);

	const landed = move.state === 'idle' && move.data?.moved === company.startOn;
	const save = useSaveState({
		landed,
		changed: day !== '' && day !== company.startOn,
		pending: busy
	});
	const refused =
		formRefusal(START_PREVIEW_FORM, preview.data) ?? formRefusal(START_FORM, move.data);
	const boxError =
		resultFor(START_PREVIEW_FORM, preview.data)?.error?.start_on?.[0] ??
		resultFor(START_FORM, move.data)?.error?.start_on?.[0];
	const id = useId();

	return (
		<preview.Form method="post" className="adm-stack adm-break" onSubmit={() => setAsked(day)}>
			<input {...whichForm(START_PREVIEW_FORM.id)} />
			<Field
				id={`${id}-start`}
				name="start_on"
				type="date"
				label="Sync gifts from"
				value={day}
				onChange={(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
					setDay(event.currentTarget.value)
				}
				error={boxError}
			/>
			<div className="adm-actions">
				<SaveButton type="submit" state={buttonState(save)} elsewhere="" />
			</div>
			{refused === undefined ? null : <FieldMessage>{refused}</FieldMessage>}
			{ask === null || answered === null ? null : (
				<Modal
					title={ask.title}
					onDismiss={() => setAsked(null)}
					{...(ask.rank === 'exit'
						? {
								exit: ask.press,
								exitProps: { type: 'button' as const, onClick: () => submitMove(answered.startOn) }
							}
						: {
								danger: ask.press,
								dangerProps: {
									type: 'button' as const,
									onClick: () => submitMove(answered.startOn)
								}
							})}
					cancel="Go back"
					cancelProps={{ type: 'button' as const, onClick: () => setAsked(null) }}
				>
					<Stack tight>
						{ask.lines.map((line) => (
							<p key={line} className="adm-prose">
								{line}
							</p>
						))}
					</Stack>
				</Modal>
			)}
		</preview.Form>
	);
}

/**
 * a press held with `aria-disabled` and turned away in its own handler while its request is out,
 * never closed by `disabled`, which would drop the focus standing on it.
 */
function HeldButton({
	busy,
	variant,
	children
}: {
	readonly busy: boolean;
	readonly variant?: 'primary';
	readonly children: ReactNode;
}) {
	return (
		<Button
			type="submit"
			{...(variant === undefined ? {} : { variant })}
			aria-busy={busy || undefined}
			aria-disabled={busy || undefined}
			onClick={(event) => {
				if (busy) event.preventDefault();
			}}
		>
			{children}
		</Button>
	);
}
