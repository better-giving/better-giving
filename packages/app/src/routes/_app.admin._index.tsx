import { DashboardScreen, DashboardSkeleton, SCREEN_TITLE } from '$lib/admin/dashboard';
import { screenTitle } from '$lib/admin/screen-title';
import { formatMinor } from '$lib/donations/money';
import { FORM_CURRENCY } from '$lib/forms/amounts';
import { publishedOrigin, readAuthEnv, readPin } from '$lib/server/auth';
import { readDonorSummary, readUnarchivedContactCount } from '$lib/server/contacts/queries';
import { loadFailed } from '$lib/server/db/load-failure';
import {
	readGiftCollectedTimesWithin,
	readGiftsByFormWithin,
	readGiftsByMonth,
	readRecentGifts
} from '$lib/server/donations/queries';
import { readBalance } from '$lib/server/dashboard/balance';
import {
	byFormWindow,
	judgeMonthToDate,
	noGiftInSevenDays,
	quietWindow,
	sameDaysWindows
} from '$lib/server/dashboard/comparison';
import { holdsAnyForm, readFormNames } from '$lib/server/forms/queries';
import { readRaisedByFormWithin, readRaisedByMonth } from '$lib/server/ledger/queries';
import { monthStart, overMonths, runMonths } from '$lib/server/months';
import { sponsorApiKey } from '$lib/server/payments/factory';
import { readActiveRecurringCount } from '$lib/server/recurring/queries';
import { database, platform } from '../context';
import type { Route } from './+types/_app.admin._index';

// the staff home: the state of giving in one look, and nothing an operator has to press to see.
//
// what it holds is the month — what was raised in it and how many gifts made that — beside the
// shape the month sits in: everything raised since the deployment opened, and the twelve months
// behind it. the donor summary under those is the same card the donor file states over its own
// list, with a way through to it.
//
// **the books are what every figure is derived from and never the face of the screen.** there is
// no table of accounts here and no figure carries an account's name: the ledger's accounts for what
// the processor kept and what is left after it are off this screen entirely. every figure the
// database gives is a `SUM` or a `COUNT` taken on the request — no column, no cache, no stored
// total (AGENTS.md → Ledger, gifts, and schema). a hosted site's balance is not the
// database's: it is the sponsor's answer, read through the sponsor balance cache
// ($lib/server/payments/sponsor.ts).
//
// three failure modes, which is the one thing on this screen that is not a projection. every
// database read but one is the screen: the money, the gifts, the donor summary, the donor count,
// whether any form exists, the month so far against the same days of last month, the newest
// completed gifts, the quiet-week instants and a self-hosted site's per-form split fail as one and
// land the reader on the error boundary, because a card of noughts over a deployment that has taken
// gifts is a figure an operator would act on. the commitments are a count over a table of their
// own and are guarded alone — that read failing costs one figure, and the screen says which rather
// than drawing a nought in its place. a hosted site's balance is the sponsor's answer and never the
// database's, and a failed one is a value (`{ failed: true }`), never the error boundary.
//
// the loader returns `monthToDate`, `recentGifts` and `noGiftInSevenDays` on every site, `balance`
// on a hosted site only and `byForm` on a self-hosted site only. `balance` is a promise the page
// streams: the page is drawn at once and the balance card holds a skeleton until it lands. a
// hosted site leads with the balance and a self-hosted one with what it raised in the month
// ($lib/admin/dashboard.tsx draws both).

/**
 * the month the headline names, spelled out — 'September'.
 *
 * `UTC` and never the viewer's zone, which an instant on /admin is written in
 * ($lib/admin/viewer-time.ts): the buckets are UTC calendar months summed in SQL
 * ($lib/server/months.ts), so the bucket decides the month, and a name formatted in another zone
 * would name a month the figure beneath it is not of.
 *
 * `en-US` matches `DISPLAY_LOCALE` in $lib/donations/money.ts, which is private to that module —
 * one deployment states its figures in one language, and a second spelling of that decision is
 * where the two start to disagree rather than a reason to widen the first.
 */
const MONTH_NAME = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' });

/** a short month name in UTC, for the windows and the bars: 'Dec'. */
const SHORT_MONTH = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

/** the days of the month `start` opens. */
const daysInMonth = (start: Date) =>
	new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();

export async function loader({ context, request }: Route.LoaderArgs) {
	const sumOf = (rows: readonly number[]) => rows.reduce((total, n) => total + n, 0);
	const db = context.get(database);
	const { env } = context.get(platform);
	// **the clock is read once, here.** every figure on this screen is derived against it, so two
	// of them cannot straddle a month change mid-render — a headline naming September beside a run
	// whose last bucket is October is a screen disagreeing with itself, and it happens on exactly
	// one request a month.
	const now = new Date();
	// hosted by the rule payments turns the sponsor rail on by, so the two never disagree.
	const apiKey = sponsorApiKey(env);
	const hosted = apiKey !== null;
	const { current, previous } = sameDaysWindows(now);

	// the balance of a hosted site, streamed: the page draws at once and the balance card holds its
	// skeleton until this lands. it resolves to `{ failed: true }` on a timeout, a refusal, a body
	// that is not the contract's and anything else thrown, and never rejects, so a slow or failed
	// sponsor reaches neither the error boundary nor an unhandled rejection. minor units through, in
	// the payload's own `currency`. absent for a self-hosted site, which makes no read.
	const balance = apiKey === null ? null : readBalance(apiKey, now);
	const screen = Promise.all([
		readRaisedByMonth(db),
		readGiftsByMonth(db),
		readDonorSummary(db, now),
		readUnarchivedContactCount(db),
		holdsAnyForm(db),
		Promise.all([
			readRaisedByFormWithin(db, current),
			readGiftsByFormWithin(db, current),
			readRaisedByFormWithin(db, previous),
			readGiftsByFormWithin(db, previous)
		]),
		readRecentGifts(db),
		readGiftCollectedTimesWithin(db, quietWindow(now)),
		hosted ? null : readRaisedByFormWithin(db, byFormWindow(now)),
		hosted ? null : readFormNames(db)
	]);
	// guarded on its own, and the handler is attached in the same turn the read is started so the
	// rejection is never an unhandled one when the screen's reads above throw first.
	const commitments = readActiveRecurringCount(db).then(
		(active) => active,
		(e) => {
			console.error('reading the active recurring gifts failed:', e);
			return null;
		}
	);

	let raised: Awaited<ReturnType<typeof readRaisedByMonth>>;
	let gifts: Awaited<ReturnType<typeof readGiftsByMonth>>;
	let donors: Awaited<ReturnType<typeof readDonorSummary>>;
	let donorCount: number;
	let hasForms: boolean;
	let sameDays: Awaited<typeof screen>[5];
	let recent: Awaited<typeof screen>[6];
	let collectedTimes: Awaited<typeof screen>[7];
	let byFormRaised: Awaited<typeof screen>[8];
	let formNames: Awaited<typeof screen>[9];
	try {
		[
			raised,
			gifts,
			donors,
			donorCount,
			hasForms,
			sameDays,
			recent,
			collectedTimes,
			byFormRaised,
			formNames
		] = await screen;
	} catch (e) {
		console.error('loading the dashboard failed:', e);
		loadFailed('The dashboard');
	}

	const money = overMonths(
		raised.map((row) => ({ month: row.month, total: row.raisedMinor })),
		now
	);
	const collected = overMonths(
		gifts.map((row) => ({ month: row.month, total: row.gifts })),
		now
	);

	const [raisedNow, giftsNow, raisedBefore, giftsBefore] = sameDays;
	const monthToDate = {
		raisedMinor: sumOf(raisedNow.map((row) => row.raisedMinor)),
		gifts: sumOf(giftsNow.map((row) => row.gifts))
	};
	const sameDaysLastMonth = {
		raisedMinor: sumOf(raisedBefore.map((row) => row.raisedMinor)),
		gifts: sumOf(giftsBefore.map((row) => row.gifts))
	};
	return {
		// minor units of `FORM_CURRENCY`, for every figure below that is not `balance`, whose own
		// `currency` is the payload's and never this one.
		currency: FORM_CURRENCY,
		// the sponsor's balance, a promise, only on a hosted site: the key is absent on a self-hosted
		// one. `balanceAt` is the instant this load started the read, new on every load, so a
		// revalidation reads to the page as a read of its own rather than the last one's answer.
		...(balance === null ? {} : { balance, balanceAt: now.toISOString() }),
		// this month so far against the same elapsed days of last month, and the two judgements the
		// page only draws. the days are UTC, as the months are.
		monthToDate: {
			...monthToDate,
			previous: sameDaysLastMonth,
			...judgeMonthToDate(monthToDate, sameDaysLastMonth)
		},
		// the newest five completed gifts, amounts in minor units of each gift's own currency.
		recentGifts: recent.map((gift) => ({
			id: gift.id,
			donorName: gift.donorName,
			formName: gift.formName,
			receivedAt: gift.receivedAt.toISOString(),
			amountMinor: gift.totalMinor,
			currency: gift.currency,
			repeating: gift.repeating
		})),
		noGiftInSevenDays: noGiftInSevenDays(collectedTimes, now),
		// raised over `byFormWindow` ($lib/server/dashboard/comparison.ts) by form, on a self-hosted
		// site only. a gift through no form carries a null name; an archived form keeps its own.
		...(byFormRaised === null
			? {}
			: {
					byForm: byFormRaised.map((row) => ({
						formId: row.formId,
						name: row.formId === null ? null : (formNames?.get(row.formId) ?? null),
						raisedMinor: row.raisedMinor
					}))
				}),
		// the month by name rather than the words "this month". a period nobody named is the one
		// thing a screen of figures cannot show, and naming it costs no sentence.
		month: MONTH_NAME.format(now),
		// `FORM_CURRENCY` rather than a currency read off the rows: every form this deployment
		// writes carries that one code ($lib/server/forms/queries.ts), and the figure is a sum,
		// which is a number only one currency can be added into.
		raisedMonth: formatMinor(money.thisMonth, FORM_CURRENCY),
		raisedAll: formatMinor(money.total, FORM_CURRENCY),
		// a count and not a formatted string: counts are stated unseparated.
		giftsMonth: collected.thisMonth,
		// `null` is the one read that could not be answered, and the screen draws a word in its
		// slot rather than a nought — nought is a figure and would read as "none holds one".
		recurringActive: await commitments,
		// the run, one short month name per bar, crossing as words rather than as instants on the
		// same terms as every other formatted value here. the first and the last are the two ends the
		// bars label.
		series: {
			points: money.points,
			labels: runMonths(now).map((at) => SHORT_MONTH.format(at))
		},
		// the two spans the comparison names, in words: 'Dec 1–5' is `month` and `through` of this
		// month, 'Nov 1–5' is `previousMonth` and `previousThrough`, the last clamped to a shorter
		// month's own last day as `sameDaysWindows` clamps its window.
		span: {
			year: now.getUTCFullYear(),
			month: SHORT_MONTH.format(now),
			through: now.getUTCDate(),
			previousMonth: SHORT_MONTH.format(monthStart(now, -1)),
			previousThrough: Math.min(now.getUTCDate(), daysInMonth(monthStart(now, -1)))
		},
		// the donation page's address, which the header's copy control and the empty gifts card copy:
		// `/` on the published origin, never the request's own, which is plain http behind a
		// TLS-terminating proxy (`publishedOrigin` in $lib/server/auth/env.ts).
		donateUrl: new URL('/', publishedOrigin(new URL(request.url), readPin(readAuthEnv(env)))).href,
		// total is every unarchived contact, the donors screen's All donors count
		// (`readDonorViewCounts` in $lib/server/contacts/queries.ts; `readUnarchivedContactCount`
		// is that figure without reading `recurring_plan`). the two screens never state a
		// different count of the same thing (./_app.admin.donors._index.tsx). new this month
		// is donors whose first settled gift falls in the month (`readDonorSummary`).
		donors: { total: donorCount, thisMonth: donors.thisMonth },
		// the Donation forms list's own rows: an archived form, and the one a page owns, count for
		// nothing here as they are listed nowhere there.
		hasForms
	};
}

// what this page owes is that an operator opening the deployment can see how giving stands without
// pressing anything.
export default function Dashboard({ loaderData }: Route.ComponentProps) {
	return <DashboardScreen data={loaderData} />;
}

/** the page as shapes the size of its content, while the first load is in flight. */
export function HydrateFallback() {
	return <DashboardSkeleton />;
}
