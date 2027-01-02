import { Modal } from '@better-giving/operator/behaviour/Dialog';
import { ActionMenu } from '@better-giving/operator/components/controls/ActionMenu';
import { Button } from '@better-giving/operator/components/controls/Button';
import { SaveButton } from '@better-giving/operator/components/controls/SaveButton';
import { CodeSlab } from '@better-giving/operator/components/data/CodeSlab';
import { Disclosure } from '@better-giving/operator/components/data/Disclosure';
import { Field } from '@better-giving/operator/components/forms/Field';
import { FieldMessage } from '@better-giving/operator/components/forms/FieldMessage';
import { SelectWithNote } from '@better-giving/operator/components/forms/SelectWithNote';
import { StatedValue } from '@better-giving/operator/components/forms/StatedValue';
import { Stack } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { Mark } from '@better-giving/operator/components/status/Mark';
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
	Link,
	redirectDocument,
	type ShouldRevalidateFunctionArgs,
	useFetcher
} from 'react-router';
import { z } from 'zod';
import { PressAnswer } from '$lib/admin/refusal';
import { PICKER_LABELS } from '$lib/accounting/picker-labels';
import { ScreenHeading } from '$lib/admin/crumbs';
import { ExtLink } from '$lib/admin/ext-link';
import { screenTitle } from '$lib/admin/screen-title';
import { buttonState } from '$lib/admin/save-button-state';
import { formPress } from '$lib/admin/unreached';
import { resultFor, whichForm } from '$lib/admin/use-admin-form';
import { configurationDocUrl } from '$lib/deployment-wording';
import { defineForm, type FormRejection, WHICH_FORM } from '$lib/forms/definition';
import { readAccountingDate } from '$lib/ledger/input-schema';
import { forgetWaitingReasons, retryFailedEntries } from '$lib/server/accounting/backlog';
import { connectFlowOrigin, mintConnectLink } from '$lib/server/accounting/connect-link';
import {
	type ChosenAccount,
	disconnectQuickbooks,
	readQuickbooksConnection,
	saveQuickbooksAccounts
} from '$lib/server/accounting/connection';
import { createAccountingProvider } from '$lib/server/accounting/factory';
import { moveQuickbooksStartAt, previewQuickbooksStartAt } from '$lib/server/accounting/outbox';
import {
	ACCOUNT_ROLES,
	type AccountRole,
	type RefusalWords
} from '$lib/server/accounting/provider';
import { fitsRole } from '$lib/server/accounting/quickbooks-accounts';
import {
	readQuickbooksScreen,
	type StartDateAsk,
	startDateAsk
} from '$lib/server/accounting/quickbooks-screen';
import { startDayOf } from '$lib/server/accounting/start-day';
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

/** the earliest day a gift is queued from, read as that day's first instant in UTC. */
const startOn = z.string({ error: 'required' }).superRefine((text, ctx) => {
	const { problem } = readAccountingDate(text);
	if (problem !== null) ctx.addIssue({ code: 'custom', message: problem });
});
const START_PREVIEW_FORM = defineForm({
	id: START_PREVIEW_ID,
	schema: z.object({ start_on: startOn })
});
const START_FORM = defineForm({ id: START_ID, schema: z.object({ start_on: startOn }) });

/** what a member's session is told on opening or pressing anything on the deployer's page. */
const NOT_HERE = 'Only whoever set up this site can manage QuickBooks.';

/** a refusal's own two sentences as one, for a form's message. */
const saysWhy = ({ problem, fix }: RefusalWords): string =>
	fix === null ? problem : `${problem} ${fix}`;

/** what a press that needs a company is told where none is connected. */
const NOT_CONNECTED = 'No QuickBooks company is connected. Connect one, then try again.';

/** what a pick the company's chart no longer holds is told. */
const NOT_IN_CHART = 'choose an account still in the company’s chart of accounts';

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
		return { disconnected: { revoked: revoked.ok } };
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
					startDayOf(connection.startAt),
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
		if (!chart.ok) {
			// a refused save leaves the page as it was loaded, so the sign-in shows only on a reload.
			const { fix } = chart.detail;
			const detail =
				chart.reason === 'reconnect_needed' && fix === null
					? { ...chart.detail, fix: 'Reload the page, then sign in again.' }
					: chart.detail;
			return invalid(500, submission.reject({ formErrors: [saysWhy(detail)] }), {
				refusalDocSection: detail.docSection ?? null
			});
		}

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
		await forgetWaitingReasons(
			db,
			ACCOUNT_ROLES.filter((role) => chosen[role] == null)
		);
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
/** a reason entries were given up on for, and one entries wait on an account for. */
type GivenUp = NonNullable<QuickbooksRead['backlog']>['reasons'][number];
type Unpicked = QuickbooksRead['unpicked'][number];

/** a press's answer where the server refused it, or where it never reached the server. */
type Refused = { readonly form?: FormRejection };
type DisconnectAnswer = Refused & {
	readonly disconnected?: { readonly revoked: boolean };
};
type RetryAnswer = Refused & { readonly retried?: number };
type AccountsAnswer = Refused & {
	readonly saved?: true;
	readonly refusalDocSection?: 'quickbooks' | null;
};
type PreviewAnswer = Refused & {
	readonly preview?: { readonly startOn: string; readonly ask: StartDateAsk | null };
};
type MoveAnswer = Refused & { readonly moved?: string };

/** what a press's form-wide refusal says, or nothing. */
const formRefusal = (form: { readonly id: string }, answer: Refused | undefined) =>
	resultFor(form, answer)?.error?.['']?.[0];

/** where an operator finds the Intuit app’s keys for `.env` (docs/configuration.md). */
const INTUIT_DEVELOPER = 'https://developer.intuit.com/';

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
function chartSays(recourse: 'wait' | null): string {
	if (recourse === 'wait') return 'QuickBooks didn’t respond. Reload the page to try again.';
	return 'Couldn’t load the chart of accounts. Reload the page to try again.';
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

export default function QuickBooks({ loaderData: { quickbooks: screen } }: Route.ComponentProps) {
	// held here because the company menu goes as the disconnect's answer lands, and a fetcher nothing
	// holds loses its answer before `UnconfirmedDisconnect` can read it.
	useFetcher({ key: DISCONNECT_FORM.id });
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
	const turnedDown =
		chart?.state === 'unreadable' && chart.recourse === 'reconnect' ? chart.why : null;
	const lapsed = turnedDown !== null;
	// a connected company still needs Setup if the server has lost its keys.
	const showSetup = company === null || !configured;
	const canSync =
		configured &&
		company !== null &&
		!company.awaitingAccounts &&
		company.picks.income !== null &&
		company.picks.fee !== null;
	return (
		<Stack>
			{company === null ? (
				<div className="adm-actions">
					<ScreenHeading title={SCREEN_TITLE} />
					<StatusWord secondary>Not connected</StatusWord>
				</div>
			) : (
				<ScreenHeading title={SCREEN_TITLE} />
			)}
			{screen.stopped === null ? null : (
				<Banner
					tone="blocker"
					word="Nothing is being sent to QuickBooks"
					body={
						<div className="adm-reason">
							<p className="adm-reason__wrong">{screen.stopped.problem}</p>
							<ReasonFix fix={screen.stopped.fix} docSection={screen.stopped.docSection} />
							<FoldedAnswer why={screen.stopped} />
						</div>
					}
				/>
			)}
			{company === null ? (
				<UnconfirmedDisconnect />
			) : (
				<CompanyStrip company={company} connected={!lapsed && screen.appKeysSet} />
			)}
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
									{configured ? null : <SetupGuide fault={setupFault(screen)} />}
									{screen.callback === null ? null : <RedirectAddress address={screen.callback} />}
								</Stack>
							)}
						</Step>
					) : null}
					{company === null || lapsed ? (
						<Step
							name="connect"
							label="Connect"
							note={configured ? undefined : 'Finish Setup first.'}
							standing={!configured ? 'locked' : lapsed ? 'trouble' : 'current'}
						>
							{turnedDown === null ? (
								<ConnectPress label="Choose a company" />
							) : (
								<Stack tight>
									<div className="adm-reason" role="alert">
										<p className="adm-reason__wrong">{turnedDown.problem}</p>
										<ReasonFix fix={turnedDown.fix} docSection={turnedDown.docSection} />
									</div>
									<ConnectPress label="Sign in again" />
									<FoldedAnswer why={turnedDown} />
								</Stack>
							)}
						</Step>
					) : null}
					{company === null ? (
						<Step
							name="accounts"
							label="Accounts"
							note="Connect a company first."
							standing="locked"
						>
							{/* a fold with nothing beneath it draws no caret and no lock. */}
							<Stack />
						</Step>
					) : null}
				</StatusLedger>
			) : null}
			{company !== null && chart !== null ? (
				<section className="adm-named" aria-labelledby="quickbooks-accounts">
					<h2 id="quickbooks-accounts" tabIndex={-1}>
						Accounts
					</h2>
					<Accounts
						company={company}
						chart={chart}
						holdings={screen.holdings}
						keysSet={screen.appKeysSet}
					/>
				</section>
			) : null}
			{canSync ? (
				<section className="adm-named" aria-labelledby="quickbooks-sync">
					<h2 id="quickbooks-sync" tabIndex={-1}>
						Sync
					</h2>
					<div className="adm-sync">
						<HeldUp
							backlog={screen.backlog}
							unpicked={screen.unpicked}
							refused={lapsed || screen.stopped !== null}
						/>
						{screen.retried === 0 ? null : (
							<p className="adm-hint">
								{entriesSay(
									screen.retried,
									screen.backlog !== null || screen.unpicked.length > 0 ? 'more ' : ''
								)}{' '}
								will be sent again automatically within an hour.
							</p>
						)}
						<StartDate company={company} />
					</div>
				</section>
			) : null}
		</Stack>
	);
}

/**
 * `appKeysSet` includes the API address. a usable shared return address determines whose
 * credentials and API address to use even if the site label needs fixing (docs/configuration.md).
 */
type SetupFault = 'app' | 'shared' | 'api' | 'sharedApi' | 'return';

function setupFault(
	screen: Pick<QuickbooksRead, 'appKeysSet' | 'shared' | 'unsetKeys'>
): SetupFault {
	if (screen.appKeysSet) return 'return';
	const missingCredentials =
		screen.unsetKeys.includes('QUICKBOOKS_CLIENT_ID') ||
		screen.unsetKeys.includes('QUICKBOOKS_CLIENT_SECRET');
	if (missingCredentials) return screen.shared ? 'shared' : 'app';
	return screen.shared ? 'sharedApi' : 'api';
}

const SETUP_NOTE: Record<SetupFault, string> = {
	app: 'Needs an Intuit app’s keys on the server',
	shared: 'Needs the shared Intuit app’s keys on the server',
	api: 'Needs the QuickBooks API address on the server',
	sharedApi: 'Ask whoever runs the shared Intuit app for the QuickBooks API address',
	return: 'Check the shared Intuit settings on the server'
};

/**
 * plain-language setup pointer with a link to this deployment's QuickBooks configuration guide.
 * the redirect URI copy control stays beside it when this deployment registers its own Intuit app.
 */
function SetupGuide({ fault }: { readonly fault: SetupFault }) {
	const docs = configurationDocUrl('quickbooks');
	return (
		<p className="adm-prose adm-prose--full">
			{fault === 'app' ? (
				<>
					Open your existing app at <ExtLink href={INTUIT_DEVELOPER}>Intuit Developer</ExtLink>, or
					create one if you don’t have one, then follow the{' '}
					<ExtLink href={docs}>QuickBooks setup guide</ExtLink> to finish setup on the server.
				</>
			) : fault === 'shared' ? (
				<>
					Use the shared Intuit app’s keys from whoever runs it, not a new app’s. See the{' '}
					<ExtLink href={docs}>QuickBooks setup guide</ExtLink>.
				</>
			) : fault === 'api' ? (
				<>
					Follow the <ExtLink href={docs}>QuickBooks setup guide</ExtLink> to set it.
				</>
			) : fault === 'sharedApi' ? (
				<>
					Follow the <ExtLink href={docs}>QuickBooks setup guide</ExtLink> to set it on the server.
				</>
			) : (
				<>
					Follow the <ExtLink href={docs}>QuickBooks setup guide</ExtLink> to fix the shared return
					settings.
				</>
			)}
		</p>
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
			<PressAnswer
				id={`${CONNECT_FORM.id}-refusal`}
				refusal={refused === undefined ? null : <FieldMessage>{refused}</FieldMessage>}
			>
				<div className="adm-actions">
					<HeldButton
						busy={busy}
						variant="primary"
						describedBy={refused === undefined ? undefined : `${CONNECT_FORM.id}-refusal`}
					>
						{label}
					</HeldButton>
				</div>
			</PressAnswer>
			<p className="adm-hint">You’ll sign in at Intuit and choose the company there.</p>
		</fetcher.Form>
	);
}

/**
 * a revoke Intuit did not take leaves the app among the company's connected apps, which is somewhere
 * this screen cannot show. outside the Connect step, which is locked shut while a key is missing.
 */
function UnconfirmedDisconnect() {
	const { data } = useFetcher<DisconnectAnswer>({ key: DISCONNECT_FORM.id });
	useEffect(() => {
		// disconnecting removes the company menu's button, which held focus.
		if (data?.disconnected && document.activeElement === document.body) {
			document.querySelector<HTMLElement>('main h1')?.focus();
		}
	}, [data?.disconnected]);
	if (data?.disconnected?.revoked !== false) return null;
	return (
		<Banner tone="attention" word="Intuit didn’t confirm the disconnect.">
			Intuit may still list the app as connected. In QuickBooks Online, open Integrations, then
			Manage integrations, and disconnect it there.
		</Banner>
	);
}

/**
 * the company gifts sync to, and the menu that disconnects it. it reads as connected, also while
 * nothing is being sent, unless Intuit refuses to read the chart or the server is missing the app's
 * keys.
 */
function CompanyStrip({
	company,
	connected
}: {
	readonly company: Company;
	readonly connected: boolean;
}) {
	const fetcher = useFetcher<DisconnectAnswer>({ key: DISCONNECT_FORM.id });
	const busy = fetcher.state !== 'idle';
	const refused = busy ? undefined : formRefusal(DISCONNECT_FORM, fetcher.data);
	const [asking, setAsking] = useState(false);
	const trigger = useRef<HTMLButtonElement>(null);
	const state = `${useId()}-state`;
	const dismiss = () => setAsking(false);
	return (
		<div>
			<div className={connected ? 'adm-company' : 'adm-company adm-company--lapsed'}>
				<Mark name={connected ? 'link' : 'unplug'} />
				<p id={state}>
					{busy ? 'Disconnecting…' : connected ? `Connected to ${company.name}` : company.name}
				</p>
				{/* holds the open panel, which would otherwise take a cell of the strip's grid. */}
				<div>
					<ActionMenu
						placement="below-end"
						trigger={
							<button
								ref={trigger}
								type="button"
								className="ds-icon-bare"
								aria-label="More actions"
								aria-describedby={refused === undefined ? state : `${state} ${state}-refusal`}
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
								<Mark name="ellipsis" />
							</button>
						}
						runs={[[{ label: 'Disconnect', destructive: true, onSelect: () => setAsking(true) }]]}
					/>
				</div>
			</div>
			{refused === undefined ? null : (
				<div id={`${state}-refusal`}>
					<FieldMessage>{refused}</FieldMessage>
				</div>
			)}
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
		</div>
	);
}

function missingAccounts({ income, fee }: Company['picks']): string | null {
	if (income === null && fee === null)
		return `Save accounts for ${PICKER_LABELS.income} and ${PICKER_LABELS.fee} to start syncing gifts.`;
	if (income === null) return `Save an account for ${PICKER_LABELS.income} to start syncing gifts.`;
	if (fee === null)
		return `Save an account for ${PICKER_LABELS.fee}. Gifts without fees may have already synced.`;
	return null;
}

/** where a gift is posted, picked out of the company's own chart. */
function Accounts({
	company,
	chart,
	holdings,
	keysSet
}: {
	readonly company: Company;
	readonly chart: NonNullable<QuickbooksRead['chart']>;
	readonly holdings: readonly Holding[];
	readonly keysSet: boolean;
}) {
	const moved = company.awaitingAccounts ? (
		<FieldMessage tone="needed">
			The company changed. Sync is paused until you save accounts.
		</FieldMessage>
	) : null;

	if (chart.state === 'unreadable') {
		// what is wrong is said at the step it blocks: missing keys at Setup, a lapsed credential at
		// Connect, anything else here. the picks stand as stored, and no box takes an id typed by hand.
		return (
			<Stack>
				{moved}
				{(['income', 'fee', ...holdings] as const).map((role) => (
					<StatedValue
						key={role}
						label={PICKER_LABELS[role]}
						value={
							company.picks[role]?.name ??
							(role === 'income' || role === 'fee' ? 'Not picked' : 'None')
						}
					/>
				))}
				{!keysSet || chart.recourse === 'reconnect' ? null : (
					<FieldMessage>{chartSays(chart.recourse)}</FieldMessage>
				)}
			</Stack>
		);
	}

	const missing = missingAccounts(company.picks);
	return (
		<Stack>
			{moved ?? (missing === null ? null : <FieldMessage tone="needed">{missing}</FieldMessage>)}
			<AccountsForm company={company} chart={chart.accounts} holdings={holdings} />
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
	const refusedDoc = answer?.refusalDocSection ?? null;
	const boxError = (role: Role) => resultFor(ACCOUNTS_FORM, answer)?.error?.[role]?.[0];
	const id = useId();

	/**
	 * one picker over the chart, offering only the accounts that fit it. a stored pick the chart no
	 * longer offers stays shown, retired, until another is chosen, so the screen never silently
	 * moves where gifts are posted. income and fees open on a blank while nothing is chosen; a
	 * holding offers None always, since it holds that processor's gifts and nothing else.
	 */
	const picker = (role: Role) => {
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
				label={PICKER_LABELS[role]}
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
			<fieldset className="adm-fieldset" aria-describedby={`${id}-holdings`}>
				<legend className="adm-fieldset__legend">
					Where money waits before it reaches your bank
				</legend>
				{/* this deployment hears no payout, so the bookkeeper records the money leaving. */}
				<p className="adm-hint" id={`${id}-holdings`}>
					Record each payout or deposit from your bank feed as a transfer out of the account chosen
					below.
				</p>
				{holdings.map(picker)}
			</fieldset>
			<PressAnswer
				id={`${id}-refusal`}
				refusal={
					refused === undefined ? null : (
						<FieldMessage>
							{refused}
							{refusedDoc ? <QuickBooksGuideLink section={refusedDoc} leadingSpace /> : null}
						</FieldMessage>
					)
				}
			>
				<div className="adm-actions">
					<SaveButton
						type="submit"
						state={buttonState(save)}
						label="Save accounts"
						elsewhere=""
						aria-describedby={refused === undefined ? undefined : `${id}-refusal`}
					/>
				</div>
			</PressAnswer>
		</fetcher.Form>
	);
}

/**
 * the entries that need the reader, and the press that queues the ones given up on again. an entry
 * waiting on an account goes by itself once one is picked, and an adjustment waiting on a gift once
 * the gift syncs, so the press is for neither.
 *
 * while the connection is refused, that is what the page warns of, and these are folded away.
 */
function HeldUp({
	backlog,
	unpicked,
	refused
}: {
	readonly backlog: QuickbooksRead['backlog'];
	readonly unpicked: QuickbooksRead['unpicked'];
	readonly refused: boolean;
}) {
	const fetcher = useFetcher<RetryAnswer>({ key: RETRY_FORM.id });
	const busy = fetcher.state !== 'idle';
	const answer = busy ? undefined : fetcher.data;
	const failure = formRefusal(RETRY_FORM, answer);
	const retried = answer?.retried;
	const needs = `${useId()}-needs`;
	const failed = backlog?.failed ?? 0;
	useEffect(() => {
		// a retry that leaves nothing given up on removes the button that held focus.
		if (retried !== undefined && failed === 0 && document.activeElement === document.body) {
			document.querySelector<HTMLElement>('#quickbooks-sync')?.focus();
		}
	}, [retried, failed]);

	const total = failed + unpicked.reduce((sum, line) => sum + line.entries, 0);
	if (total === 0 && answer === undefined) return null;
	const press = (
		<HeldButton busy={busy} describedBy={failure === undefined ? undefined : `${needs}-refusal`}>
			{failed === 1
				? 'Try 1 entry again'
				: failed === total
					? 'Try these again'
					: `Try ${failed} entries again`}
		</HeldButton>
	);
	const queued =
		retried === undefined
			? null
			: retried === 0
				? 'Nothing was left to send.'
				: `${retried} queued to sync again.`;

	return (
		<fetcher.Form method="post" className="adm-sync__held">
			<input {...whichForm(RETRY_FORM.id)} />
			{refused ? (
				<>
					{backlog === null ? null : (
						<Disclosure
							className="adm-sync-fold"
							summary={<span>{entriesSay(failed)} didn’t sync</span>}
						>
							<ReasonsInFull reasons={backlog.reasons} />
							<div className="adm-actions">{press}</div>
						</Disclosure>
					)}
					{/* outside the fold, which would hide it once closed. */}
					<p className="adm-hint" role="status">
						{queued}
					</p>
				</>
			) : (
				<>
					{total === 0 ? null : (
						<>
							<h3 className="adm-sync-lead adm-sync-lead--needed" id={needs}>
								<Mark name="triangle-alert" />
								<span>
									{entriesSay(total)} {total === 1 ? 'needs' : 'need'} your help to sync
								</span>
							</h3>
							<Reasons reasons={backlog?.reasons ?? []} unpicked={unpicked} labelledBy={needs} />
						</>
					)}
					{failed === 0 && retried === undefined ? null : (
						<div className="adm-actions">
							{failed === 0 ? null : press}
							{/* mounted with the press, so the sentence arriving in it is announced. */}
							<span className="adm-hint" role="status">
								{queued}
							</span>
						</div>
					)}
				</>
			)}
			{failure === undefined ? null : (
				<div id={`${needs}-refusal`}>
					<FieldMessage>{failure}</FieldMessage>
				</div>
			)}
		</fetcher.Form>
	);
}

const entriesSay = (count: number, more = ''): string =>
	count === 1 ? `1 ${more}entry` : `${count} ${more}entries`;

/** what tells one reason from the next on the page. */
const reasonKey = ({ reason }: Unpicked): string => JSON.stringify([reason.problem, reason.fix]);

/** a closed row for each reason, with the entries it holds where another row holds some too. */
function Reasons({
	reasons,
	unpicked,
	labelledBy
}: {
	readonly reasons: readonly GivenUp[];
	readonly unpicked: readonly Unpicked[];
	readonly labelledBy: string;
}) {
	const several = reasons.length + unpicked.length > 1;
	const row = (line: Unpicked, body: ReactNode) => {
		const label = (
			<>
				<span className="adm-reasons__what">{line.reason.problem}</span>
				{several ? <span className="adm-reasons__count">{entriesSay(line.entries)}</span> : null}
			</>
		);
		return (
			<li key={reasonKey(line)}>
				{body === null ? (
					<p className="adm-reasons__only">{label}</p>
				) : (
					<Disclosure summary={label}>
						<div className="adm-reason">{body}</div>
					</Disclosure>
				)}
			</li>
		);
	};
	return (
		// biome-ignore lint/a11y/noRedundantRoles: base.css takes the marker off every list, which stops a browser reporting this as one.
		<ul className="adm-reasons adm-column" role="list" aria-labelledby={labelledBy}>
			{reasons.map((line) => {
				const { fix, docSection, said } = line.reason;
				const opens =
					fix !== null || docSection !== undefined || line.held !== null || said.length > 0;
				return row(line, opens ? <Remedy line={line} /> : null);
			})}
			{unpicked.map((line) =>
				row(
					line,
					<>
						<p className="adm-reason__do">
							<AccountsLinked fix={line.reason.fix} />
						</p>
						<p className="adm-reason__more">
							{line.entries === 1 ? 'The entry is' : 'Entries are'} then sent again automatically
							within an hour.
						</p>
					</>
				)
			)}
		</ul>
	);
}

/** each reason unfolded, inside the one fold that holds them all. */
function ReasonsInFull({ reasons }: { readonly reasons: readonly GivenUp[] }) {
	return (
		// biome-ignore lint/a11y/noRedundantRoles: base.css takes the marker off every list, which stops a browser reporting this as one.
		<ul className="adm-sync-fold__reasons" role="list">
			{reasons.map((line) => (
				<li key={reasonKey(line)} className="adm-reason">
					<p className="adm-reason__wrong">
						<span className="adm-reasons__what">{line.reason.problem}</span>
						{reasons.length > 1 ? (
							<span className="adm-reasons__count">{entriesSay(line.entries)}</span>
						) : null}
					</p>
					<Remedy line={line} />
				</li>
			))}
		</ul>
	);
}

/** clickable pointer to the QuickBooks section of the configuration guide. */
function QuickBooksGuideLink({
	section,
	leadingSpace = false
}: {
	readonly section: 'quickbooks';
	readonly leadingSpace?: boolean;
}) {
	return (
		<>
			{leadingSpace ? ' ' : null}
			See the <ExtLink href={configurationDocUrl(section)}>QuickBooks setup guide</ExtLink>.
		</>
	);
}

/** a refusal's fix line, its setup-guide link, or both when only one is present. */
function ReasonFix({
	fix,
	docSection
}: {
	readonly fix: string | null;
	readonly docSection?: 'quickbooks' | undefined;
}) {
	if (fix === null && docSection === undefined) return null;
	return (
		<p className="adm-reason__do">
			{fix}
			{docSection === undefined ? null : (
				<QuickBooksGuideLink section={docSection} leadingSpace={fix !== null} />
			)}
		</p>
	);
}

/** what to do about a reason, what waits behind it, then QuickBooks' own codes and messages. */
function Remedy({ line: { reason, held } }: { readonly line: GivenUp }) {
	return (
		<>
			<ReasonFix fix={reason.fix} docSection={reason.docSection} />
			{held === null ? null : <HeldBehind held={held} />}
			{reason.said.map(({ code, message }) => (
				<div key={JSON.stringify([code, message])} className="adm-said">
					<p className="adm-said__code">
						QuickBooks error{code === null ? null : <span> {code}</span>}
					</p>
					{message === null ? null : <p className="adm-said__words">{message}</p>}
				</div>
			))}
		</>
	);
}

/**
 * a fix that names the Accounts section, linking to it. the words are stored plain. the press takes
 * focus to the heading, so Tab goes on from there, and leaves the scroll to the router.
 */
function AccountsLinked({ fix }: { readonly fix: string | null }) {
	const [before, after] = (fix ?? '').split('Accounts');
	return (
		<>
			{before}
			<Link
				to="#quickbooks-accounts"
				onClick={() =>
					document
						.querySelector<HTMLElement>('#quickbooks-accounts')
						?.focus({ preventScroll: true })
				}
			>
				Accounts
			</Link>
			{after}
		</>
	);
}

/**
 * the count named `refunds` includes dispute adjustments (accounting/backlog.ts).
 * a gift entered by hand never unblocks the adjustments waiting for it to sync.
 */
function HeldBehind({ held: { refunds, gifts } }: { readonly held: NonNullable<GivenUp['held']> }) {
	const waiting = refunds === 1 ? '1 adjustment is waiting' : `${refunds} adjustments are waiting`;
	return (
		<div className="adm-reason__held">
			<p className="adm-reason__more">
				{waiting} on {gifts === 1 ? 'a gift' : 'gifts'} that didn’t sync.
			</p>
			<p className="adm-reason__more">
				If you enter {gifts === 1 ? 'that gift' : 'one of those gifts'} in QuickBooks by hand,
				include any related refunds or dispute adjustments.
			</p>
		</div>
	);
}

/** what QuickBooks itself answered, folded away for its support to ask for, or nothing where none is kept. */
function FoldedAnswer({ why: { code, message } }: { readonly why: RefusalWords }) {
	if (code === null && message === null) return null;
	const holds = [code === null ? null : 'code', message === null ? null : 'message'];
	return (
		<Disclosure
			summary={<span>QuickBooks error {holds.filter((part) => part !== null).join(' and ')}</span>}
		>
			<div className="adm-said">
				{code === null ? null : (
					<p className="adm-said__code">
						Code <span>{code}</span>
					</p>
				)}
				{message === null ? null : <p className="adm-said__words">{message}</p>}
			</div>
		</Disclosure>
	);
}

/**
 * the box for the earliest date a gift is queued from.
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
		<preview.Form method="post" className="adm-sync__from" onSubmit={() => setAsked(day)}>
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
				<SaveButton
					type="submit"
					state={buttonState(save)}
					elsewhere=""
					aria-describedby={refused === undefined ? undefined : `${id}-refusal`}
				/>
			</div>
			{refused === undefined ? null : (
				<div id={`${id}-refusal`}>
					<FieldMessage>{refused}</FieldMessage>
				</div>
			)}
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
	describedBy,
	children
}: {
	readonly busy: boolean;
	readonly describedBy?: string | undefined;
	readonly variant?: 'primary';
	readonly children: ReactNode;
}) {
	return (
		<Button
			type="submit"
			{...(variant === undefined ? {} : { variant })}
			aria-describedby={describedBy}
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
