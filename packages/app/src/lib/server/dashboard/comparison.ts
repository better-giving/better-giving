import type { SponsorBalance } from '../payments/sponsor';
import { monthStart } from '../months';
import type { TimeWindow } from '../ledger/queries';

// the rules the dashboard's figures are judged by, as functions of a clock and of figures, so the
// route only reads and the page only draws.
//
// every month here is a UTC calendar month, the bucket `readRaisedByMonth` and `readGiftsByMonth`
// sum in ($lib/server/months.ts), so "the same days" are the same UTC days.

const DAY_MS = 86_400_000;

/** a month-to-date base under this many minor units is too small to state a percentage against. */
export const TINY_BASE_MINOR = 100_00;

/** a month-to-date base of fewer gifts than this is too small to state a percentage against. */
export const TINY_BASE_GIFTS = 5;

/** a raised figure below this share of last month's same days is a problem, given `PROBLEM_BASE_MINOR`. */
const PROBLEM_SHARE = { numerator: 6, denominator: 10 };

/** the smallest last-month base the 60% rule judges. */
export const PROBLEM_BASE_MINOR = 200_00;

/** a balance read older than this is stale. */
const AS_OF_STALE_MS = 24 * 60 * 60_000;

/**
 * the days of this month so far and the same count of days of the last: through the end of `now`'s
 * UTC day, and from the first of last month through that day number, clamped to the last day of a
 * shorter month (the 31st against a 30-day month reads all of it).
 */
export function sameDaysWindows(now: Date): { current: TimeWindow; previous: TimeWindow } {
	const day = now.getUTCDate();
	const thisStart = monthStart(now, 0);
	const previousStart = monthStart(now, -1);
	const through = (start: Date, nextStart: Date): Date =>
		new Date(Math.min(start.getTime() + day * DAY_MS, nextStart.getTime()));
	return {
		current: { from: thisStart, before: through(thisStart, monthStart(now, 1)) },
		previous: { from: previousStart, before: through(previousStart, thisStart) }
	};
}

/** one side of the comparison. */
export type MonthToDate = { readonly raisedMinor: number; readonly gifts: number };

/**
 * what the same-days comparison means. `tinyBase` is one test for both figures: last month's same
 * days raised under `TINY_BASE_MINOR` or held fewer than `TINY_BASE_GIFTS` gifts. `problem` is the
 * raised figure under 60% of last month's, where that base is at least `PROBLEM_BASE_MINOR`.
 */
export function judgeMonthToDate(
	current: MonthToDate,
	previous: MonthToDate
): { tinyBase: boolean; problem: boolean } {
	return {
		tinyBase: previous.raisedMinor < TINY_BASE_MINOR || previous.gifts < TINY_BASE_GIFTS,
		problem:
			previous.raisedMinor >= PROBLEM_BASE_MINOR &&
			current.raisedMinor * PROBLEM_SHARE.denominator <
				previous.raisedMinor * PROBLEM_SHARE.numerator
	};
}

/** the two balance problems the contract's body decides on its own. */
export function judgeBalance(
	balance: SponsorBalance,
	now: Date
): { stale: boolean; noNextPayout: boolean } {
	return {
		// a clock behind the sponsor's reads as fresh, never as stale.
		stale: now.getTime() - balance.asOf.getTime() > AS_OF_STALE_MS,
		noNextPayout:
			balance.availableMinor >= balance.payoutMinimumMinor && balance.nextPayout === null
	};
}

/** the five weeks the quiet check reads: the last seven days and the four before them. */
const QUIET_WEEKS = 5;

/** the span `noGiftInSevenDays` reads, which the caller reads the collection instants of. */
export function quietWindow(now: Date): TimeWindow {
	return {
		from: new Date(now.getTime() - QUIET_WEEKS * 7 * DAY_MS),
		before: new Date(now.getTime() + 1)
	};
}

/**
 * no gift in the last 7 days after at least one in each of the four weeks before, given the
 * instants (epoch ms) gifts were collected at across `quietWindow`. a week runs back from `now`
 * in whole 7-day spans, and holds the instants from its start up to, never including, its end.
 */
export function noGiftInSevenDays(collectedAt: readonly number[], now: Date): boolean {
	const weeks = Array.from({ length: QUIET_WEEKS }, () => 0);
	for (const at of collectedAt) {
		const ago = now.getTime() - at;
		if (ago < 0) continue;
		const week = Math.floor(ago / (7 * DAY_MS));
		if (week < QUIET_WEEKS) weeks[week] = (weeks[week] ?? 0) + 1;
	}
	const [latest, ...earlier] = weeks;
	return latest === 0 && earlier.every((count) => count > 0);
}
