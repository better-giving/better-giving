import { Series } from '@better-giving/operator/components/data/Series';
import { StatedValue } from '@better-giving/operator/components/forms/StatedValue';
import { Column } from '@better-giving/operator/components/shell/Layout';
import { Banner } from '@better-giving/operator/components/status/Banner';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { href, Link } from 'react-router';
import { ScreenHeading } from '$lib/admin/crumbs';
import { screenTitle } from '$lib/admin/screen-title';
import { formatMinor } from '$lib/donations/money';
import { FORM_CURRENCY } from '$lib/forms/amounts';
import { readDonorSummary, readUnarchivedContactCount } from '$lib/server/contacts/queries';
import { loadFailed } from '$lib/server/db/load-failure';
import {
	readGiftCollectedTimesWithin,
	readGiftsByFormWithin,
	readGiftsByMonth,
	readRecentGifts
} from '$lib/server/donations/queries';
import {
	judgeBalance,
	judgeMonthToDate,
	noGiftInSevenDays,
	quietWindow,
	sameDaysWindows
} from '$lib/server/dashboard/comparison';
import { holdsAnyForm, readFormNames } from '$lib/server/forms/queries';
import { readRaisedByFormWithin, readRaisedByMonth } from '$lib/server/ledger/queries';
import { overMonths } from '$lib/server/months';
import { sponsorApiKey } from '$lib/server/payments/factory';
import { readSponsorBalanceCached } from '$lib/server/payments/sponsor';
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
// no table of accounts here and no figure carries an account's name: what the processor kept and
// what is left after it are off this screen entirely, and nothing stands in their place. every
// figure the database gives is a `SUM` or a `COUNT` taken on the request — no column, no cache, no
// stored total (AGENTS.md → Ledger, gifts, and schema). a hosted site's balance is not the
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
// on a hosted site only and `byForm` on a self-hosted site only; the page reads none of the five.

/** the screen's name, in its heading and in the document title. */
const SCREEN_TITLE = 'Dashboard';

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

/** how a month is spelled under either end of the run — 'Oct 2025'. the donor screen's own. */
const MONTH_LABEL = new Intl.DateTimeFormat('en-US', {
	month: 'short',
	year: 'numeric',
	timeZone: 'UTC'
});

export function meta({ matches }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: screenTitle(SCREEN_TITLE, matches) }];
}

/** how far back the self-hosted view's per-form split reads. */
const BY_FORM_DAYS = 30;

export async function loader({ context }: Route.LoaderArgs) {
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
	const byFormWindow = {
		from: new Date(now.getTime() - BY_FORM_DAYS * 86_400_000),
		before: new Date(now.getTime() + 1)
	};

	// the balance of a hosted site, or `{ failed: true }` where it could not be had: a timeout, a
	// refusal and a body that is not the contract's all read the same, and none reaches the error
	// boundary. minor units through, in the payload's own `currency`. `null` for a self-hosted
	// site, which makes no read. it is started first so the sponsor's answer is awaited
	// beside the database's, and it never rejects.
	// declared inside the loader so the browser bundle holds no reference to the server modules.
	const readBalance = async () => {
		if (apiKey === null) return null;
		const read = await readSponsorBalanceCached({ apiKey, fetch }, now);
		if (!read.ok) {
			console.error('reading the sponsor balance failed:', read.reason, read.detail);
			return { failed: true as const };
		}
		const balance = read.value;
		return {
			failed: false as const,
			currency: balance.currency,
			availableMinor: balance.availableMinor,
			pendingMinor: balance.pendingMinor,
			savingsMinor: balance.savingsMinor,
			investmentsMinor: balance.investmentsMinor,
			nextPayout: balance.nextPayout,
			payoutMinimumMinor: balance.payoutMinimumMinor,
			asOf: balance.asOf.toISOString(),
			manageUrl: balance.manageUrl,
			...judgeBalance(balance, now)
		};
	};
	const balance = readBalance();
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
		hosted ? null : readRaisedByFormWithin(db, byFormWindow),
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
	const balanceRead = await balance;

	return {
		// minor units of `FORM_CURRENCY`, for every figure below that is not `balance`, whose own
		// `currency` is the payload's and never this one.
		currency: FORM_CURRENCY,
		// the sponsor's balance, only on a hosted site: the key is absent on a self-hosted one.
		...(balanceRead === null ? {} : { balance: balanceRead }),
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
		// raised over the last 30 days by form, on a self-hosted site only. a gift through no form
		// carries a null name; an archived form keeps its own.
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
		// the run and its two ends, crossing as words rather than as instants on the same terms as
		// every other formatted value here.
		series: {
			points: money.points,
			first: MONTH_LABEL.format(money.firstMonth),
			last: MONTH_LABEL.format(money.lastMonth)
		},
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
	const { month, raisedMonth, raisedAll, giftsMonth, recurringActive, series, donors, hasForms } =
		loaderData;

	return (
		// one column and the column is what spaces it: every block below carries no margin of its
		// own. the narrow measure, because nothing here is a table plane.
		<Column>
			<ScreenHeading title={SCREEN_TITLE} />
			{/* attention and not blocker: one figure is missing and nothing on this deployment is
			    stopped by it. the word, and nothing under it — what is said is which figure could
			    not be read, and the errand for fixing it is not on this screen. */}
			{recurringActive === null ? (
				<Banner tone="attention" word="Recurring gifts could not be read" />
			) : null}

			{hasForms ? null : (
				<p>
					No donation forms yet. <Link to={href('/admin/forms/new')}>Create a donation form</Link>
				</p>
			)}

			{/* the headline card. the cards are composed here rather than mounted: `.adm-headline`
			    is a modifier on the record card and that card's own part draws a head, which three
			    figures standing side by side have none of — packages/operator/src/styles/adm.css
			    argues it at the rule. */}
			<div className="adm-record adm-headline">
				<StatedValue display num label={`Raised in ${month}`} value={raisedMonth} />
				<StatedValue num label={`Gifts in ${month}`} value={giftsMonth} />
				{/* the word takes no tabular figures: they set the digits wider than the letters
				    around them, and there are no digits here to line up with anything. */}
				<StatedValue
					num={recurringActive === null ? undefined : true}
					label="Active recurring gifts"
					value={recurringActive ?? <StatusWord>Unavailable</StatusWord>}
				/>
			</div>

			<div className="adm-record adm-year">
				<StatedValue num label="Raised all time" value={raisedAll} />
				<Series
					label="Raised, last 12 months"
					points={series.points}
					first={series.first}
					last={series.last}
				/>
			</div>

			{/* the pair the donor card stands in, holding one card: the row is what a second card
			    arrives into. */}
			<div className="adm-cardpair">
				<div className="adm-record adm-donors">
					<StatedValue num label="Total donors" value={donors.total} />
					<StatedValue num label="New this month" value={donors.thisMonth} />
					{/* a link and not a button: it goes to an address and changes nothing. */}
					<Link className="adm-donors__through" to={href('/admin/donors')}>
						All donors
					</Link>
				</div>
			</div>
		</Column>
	);
}
