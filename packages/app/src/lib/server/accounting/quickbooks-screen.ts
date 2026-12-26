import { PICKER_LABELS } from '../../accounting/picker-labels';
import { readAuthEnv } from '../auth/env';
import type { Db } from '../db/client';
import { servedProcessors } from '../payments/factory';
import type { Deferred } from '../runtime/deferred';
import { type FailedReason, type HeldReason, readQuickbooksBacklog } from './backlog';
import { readConnectReturn, sharedAddressSet, unusableReturnKeys } from './connect-link';
import { type ChosenAccount, readQuickbooksConnection } from './connection';
import { createAccountingProvider, type QuickbooksKeyName, unsetQuickbooksKeys } from './factory';
import type { StartAtMoveSide } from './outbox';
import {
	ACCOUNT_ROLES,
	type AccountingFailureReason,
	type AccountingResult,
	type AccountRole,
	failed,
	HOLDING_OF,
	HOLDING_ROLES,
	type HoldingRole,
	type LedgerAccount,
	type RefusalWords
} from './provider';
import { fitsRole } from './quickbooks-accounts';
import { startDayOf } from './start-day';

// where this deployment's books stand at QuickBooks, as the dashboard's
// QuickBooks screen draws it (../../../routes/_app.admin.integrations.quickbooks.tsx): the keys, the redirect address to
// register at Intuit, the company, the chart its accounts are picked from, and the entries held up,
// with why.
//
// read-only, and every fact is assembled here so the screen is handed plain values: the chart is
// Intuit's and is read through the port with the deployment's own keys, and the rest are rows.
// a chart that could not be read is a state of the screen and never a failed page, with why beside
// it.

/** the picker shows the account name. fitsRole checks the type and subtype. */
type ChartLine = {
	readonly id: string;
	readonly label: string;
	readonly roles: readonly AccountRole[];
};

/**
 * what an operator does about a chart that could not be read: connect again where the credential
 * lapsed, wait where Intuit could not be reached, and nothing named for any other reason.
 */
type ChartRecourse = 'reconnect' | 'wait' | null;

export type QuickbooksScreen = {
	/**
	 * the variables Intuit cannot be reached without that are not set, then any shared-return
	 * variable missing its other half or holding a value it cannot hold, and none once all are
	 * usable.
	 */
	readonly unsetKeys: readonly QuickbooksKeyName[];
	/** whether every key of the Intuit app is set, so any value {@link unsetKeys} names is a shared-return one. */
	readonly appKeysSet: boolean;
	/**
	 * whether a shared return address is set in a usable form, whatever state the label is in, so
	 * the app's keys are the shared app's own and a new app's would not match the address it
	 * registered (`sharedAddressSet` in ./connect-link.ts).
	 */
	readonly shared: boolean;
	/**
	 * the redirect address to register at Intuit, at the address the round trip is made against. a
	 * pin naming no address never gets this far: the dashboard's gate refuses it first
	 * (`requirePin` in ../auth/pin.ts).
	 *
	 * null where the return address is a shared one (`readConnectReturn` in ./connect-link.ts): that
	 * one is registered on an app this deployment's operator does not hold, so there is nothing here
	 * for them to register. null too while that pair is half set or malformed, since no address
	 * holds until it is fixed.
	 */
	readonly callback: string | null;
	readonly company: QuickbooksCompanyLine | null;
	/** null where no company is connected, since there is no chart to have. */
	readonly chart:
		| { readonly state: 'read'; readonly accounts: readonly ChartLine[] }
		| { readonly state: 'unreadable'; readonly recourse: ChartRecourse; readonly why: RefusalWords }
		| null;
	/**
	 * the holdings a picker is drawn for: gifts recorded by hand always, each processor this
	 * deployment takes gifts through, any holding the connection already stores — so the screen says
	 * where the books post today, and the picker is how a pick comes off — and any a waiting entry's
	 * reason asks for, whether or not its processor still has keys.
	 */
	readonly holdings: readonly HoldingRole[];
	/**
	 * why nothing is sent until somebody acts, or null where nothing waits on it. null too where the
	 * chart was refused as well: the Connect step says why there.
	 */
	readonly stopped: RefusalWords | null;
	/** the entries given up on, or null where none was or no company is connected to retry them for. */
	readonly backlog: QuickbooksBacklogLine | null;
	/**
	 * why entries are waiting on an account nobody has picked: each is sent again by itself once
	 * somebody has. empty where none is or the connection is refused.
	 */
	readonly unpicked: readonly HeldReason[];
	/**
	 * how many more entries a refusal stands on are sent again by themselves, with nothing to do about
	 * them. zero where there are none or the connection is refused.
	 */
	readonly retried: number;
};

type QuickbooksCompanyLine = {
	/** the company's name, or the id Intuit addresses it by until its name has been read. */
	readonly name: string;
	/** whether the connection moved to this company and nobody has saved its accounts since. */
	readonly awaitingAccounts: boolean;
	/** the day the start date stands for (./start-day.ts), as the box holds it: `YYYY-MM-DD`. */
	readonly startOn: string;
	readonly picks: Readonly<Record<AccountRole, ChosenAccount | null>>;
};

type QuickbooksBacklogLine = {
	readonly failed: number;
	readonly reasons: readonly FailedReason[];
};

/**
 * how long the screen waits on Intuit for the chart before it draws the "didn’t respond" state.
 * the adapter gives each call 20 seconds (`TIMEOUT_MS` in ./quickbooks.ts), and a read that renews
 * the credential first is two calls.
 */
const CHART_WAIT_MS = 5_000;

/**
 * the chart, or `unreachable` once {@link CHART_WAIT_MS} has passed without it. the read is not
 * abandoned: a renewal inside it rotates the stored credential, so it runs to its end on
 * `deferred`, which shutdown waits for.
 */
async function chartWithin(
	read: Promise<AccountingResult<readonly LedgerAccount[]>>,
	deferred: Deferred
): Promise<AccountingResult<readonly LedgerAccount[]>> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<null>((resolve) => {
		timer = setTimeout(() => resolve(null), CHART_WAIT_MS);
	});
	try {
		const chart = await Promise.race([read, late]);
		if (chart !== null) return chart;
		deferred.waitUntil(read);
		return failed('unreachable', 'QuickBooks didn’t respond.');
	} finally {
		clearTimeout(timer);
	}
}

export async function readQuickbooksScreen(
	env: unknown,
	db: Db,
	deferred: Deferred,
	requestUrl: string,
	now: Date
): Promise<QuickbooksScreen> {
	const [connection, backlog] = await Promise.all([
		readQuickbooksConnection(db),
		readQuickbooksBacklog(db, now)
	]);
	const back = readConnectReturn(env, readAuthEnv(env), new URL(requestUrl));
	const callback = back === null || back.label !== null ? null : back.redirectUri;
	const unsetAppKeys = unsetQuickbooksKeys(env);
	const unsetKeys = [...unsetAppKeys, ...unusableReturnKeys(env)];
	const appKeysSet = unsetAppKeys.length === 0;
	const shared = sharedAddressSet(env);

	if (connection === null) {
		return {
			unsetKeys,
			appKeysSet,
			shared,
			callback,
			company: null,
			chart: null,
			holdings: ['undepositedFunds'],
			stopped: null,
			// a gift given up on and a company gone is a press nothing can answer, so it is not drawn.
			backlog: null,
			unpicked: [],
			retried: 0
		};
	}

	const chart = await chartWithin(createAccountingProvider(env, db).listAccounts(), deferred);
	const lapsed = !chart.ok && chart.reason === 'reconnect_needed';
	const stopped = backlog.owed && !lapsed ? connection.stoppedReason : null;
	// nothing is sent again by itself while the connection is refused.
	const retried = lapsed || stopped !== null ? [] : backlog.retriedReasons;
	// an unpicked account is the one reason an entry waits on that has a fix (`LANDING_OF` in
	// ./deliver.ts): what QuickBooks faults on by itself has none.
	const unpicked = retried.filter((line) => line.reason.fix !== null);
	const taken = new Set(servedProcessors(env).configured.map((name) => HOLDING_OF[name]));
	return {
		unsetKeys,
		appKeysSet,
		shared,
		callback,
		company: {
			name: connection.companyName ?? connection.realmId,
			awaitingAccounts: connection.movedAt !== null,
			startOn: startDayOf(connection.startAt),
			picks: connection.accounts
		},
		chart: chart.ok
			? {
					state: 'read',
					accounts: chart.value.map((account) => ({
						id: account.id,
						label: account.name,
						roles: ACCOUNT_ROLES.filter((role) => fitsRole(account, role))
					}))
				}
			: { state: 'unreadable', recourse: recourseFor(chart.reason), why: chart.detail },
		holdings: HOLDING_ROLES.filter(
			(role) =>
				role === 'undepositedFunds' ||
				taken.has(role) ||
				connection.accounts[role] !== null ||
				// a reason names an account by its picker's label (`chosenAccounts` in ./quickbooks.ts).
				backlog.retriedReasons.some(({ reason }) => reason.problem.includes(PICKER_LABELS[role]))
		),
		stopped,
		backlog: backlog.failed < 1 ? null : { failed: backlog.failed, reasons: backlog.failedReasons },
		unpicked,
		retried: retried
			.filter((line) => line.reason.fix === null)
			.reduce((sum, line) => sum + line.entries, 0)
	};
}

function recourseFor(reason: AccountingFailureReason): ChartRecourse {
	if (reason === 'reconnect_needed') return 'reconnect';
	if (reason === 'unreachable') return 'wait';
	return null;
}

/** the confirm a move of the start date puts up, or null where the move touches nothing to agree to. */
export type StartDateAsk = {
	readonly title: string;
	readonly press: string;
	/** sending is the job asked for; skipping loses gifts and is danger. */
	readonly rank: 'exit' | 'danger';
	readonly lines: readonly string[];
};

/**
 * what moving the start date from `from` to `to` asks before it goes, off the preview's count.
 *
 * the direction decides which side is read: a move earlier queues and a move later drops. a refund
 * or dispute moves with the gift it reverses, so a side of those alone names no dates.
 */
export function startDateAsk(
	move: { readonly queues: StartAtMoveSide; readonly drops: StartAtMoveSide },
	from: string,
	to: string,
	company: string
): StartDateAsk | null {
	const earlier = to < from;
	const side = earlier ? move.queues : move.drops;
	if (side.gifts + side.corrections + side.reversals === 0) return null;
	return earlier
		? {
				title: 'Send past gifts?',
				press: 'Send gifts',
				rank: 'exit',
				lines: [
					...counted(side),
					`Company: ${company}`,
					'Any of these already entered in QuickBooks by hand will appear there twice.'
				]
			}
		: {
				title: 'Skip unsent gifts?',
				press: 'Skip gifts',
				rank: 'danger',
				lines: [...counted(side), stopped(`These won’t be sent to ${company}`)]
			};
}

/** a sentence ending on a name that already ends in a stop takes no second one. */
const stopped = (text: string): string => (text.endsWith('.') ? text : `${text}.`);

/** a side's counts, a line each and none for a zero, then the dates its gifts and corrections span. */
function counted(side: StartAtMoveSide): string[] {
	return [
		side.gifts > 0 ? `Gifts: ${side.gifts}` : null,
		side.corrections > 0 ? `Corrections: ${side.corrections}` : null,
		side.reversals > 0 ? `Refunds and disputes: ${side.reversals}` : null,
		side.earliest !== null && side.latest !== null
			? `Dated: ${datedSays(side.earliest, side.latest)}`
			: null
	].filter((line): line is string => line !== null);
}

const DAY_WORDS = new Intl.DateTimeFormat('en-GB', {
	day: 'numeric',
	month: 'long',
	year: 'numeric',
	timeZone: 'UTC'
});

/**
 * the business dates a side spans, each part said once: `2 to 12 September 2026`,
 * `3 June to 31 August 2026`, `30 December 2025 to 2 January 2026`, or the one day.
 */
function datedSays(earliest: Date, latest: Date): string {
	const part = (at: Date, type: Intl.DateTimeFormatPartTypes): string =>
		DAY_WORDS.formatToParts(at).find((one) => one.type === type)?.value ?? '';
	const whole = DAY_WORDS.format(latest);
	if (DAY_WORDS.format(earliest) === whole) return whole;
	const sameYear = part(earliest, 'year') === part(latest, 'year');
	const sameMonth = sameYear && part(earliest, 'month') === part(latest, 'month');
	const start = sameMonth
		? part(earliest, 'day')
		: sameYear
			? `${part(earliest, 'day')} ${part(earliest, 'month')}`
			: DAY_WORDS.format(earliest);
	return `${start} to ${whole}`;
}
