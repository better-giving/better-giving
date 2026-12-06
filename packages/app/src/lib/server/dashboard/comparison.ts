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
 * this month so far and the same span of the last: this month through the end of `now`'s UTC day,
 * and last month from its first through the instant as far into it as `now` is into this one, so a
 * steady rate reads the same on both sides at any hour. a shorter last month is read whole (the
 * 31st against a 30-day month reads all of it). `before` is exclusive, so last month's side ends
 * one millisecond past that instant to hold a gift at it, as `now`'s own would be held.
 */
export function sameDaysWindows(now: Date): { current: TimeWindow; previous: TimeWindow } {
	const thisStart = monthStart(now, 0);
	const previousStart = monthStart(now, -1);
	const elapsed = now.getTime() - thisStart.getTime();
	const endOfToday = thisStart.getTime() + now.getUTCDate() * DAY_MS;
	return {
		current: { from: thisStart, before: new Date(endOfToday) },
		previous: {
			from: previousStart,
			before: new Date(Math.min(previousStart.getTime() + elapsed + 1, thisStart.getTime()))
		}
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

/**
 * the two balance problems the sponsor's answer shows with no other read: `stale`, an `asOf` more
 * than a day behind `now`, and `noNextPayout`, an available balance at or above the payout minimum
 * with no payout due.
 */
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

/** the `days` before `now`, through `now` itself: `before` is exclusive, so it ends 1ms past `now`. */
function trailingDays(now: Date, days: number): TimeWindow {
	return {
		from: new Date(now.getTime() - days * DAY_MS),
		before: new Date(now.getTime() + 1)
	};
}

/** the span `noGiftInSevenDays` reads, which the caller reads the collection instants of. */
export function quietWindow(now: Date): TimeWindow {
	return trailingDays(now, QUIET_WEEKS * 7);
}

/** how far back the self-hosted view's per-form split reads. */
const BY_FORM_DAYS = 30;

/** the span the self-hosted view's per-form split reads. */
export function byFormWindow(now: Date): TimeWindow {
	return trailingDays(now, BY_FORM_DAYS);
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
