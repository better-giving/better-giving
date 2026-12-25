import { dayOf, endOfDay } from '../../page/end-date';

// the day a connection starts queueing from, between the calendar day a person means and the
// instant `quickbooks_connection.start_at` holds.
//
// two kinds of entry are judged against that one instant. a correction and a gift recorded by hand
// are dated midnight UTC of their day, and an online gift is dated the moment it was paid. so a day
// begins at whichever comes first, its midnight UTC or its midnight where the operator is: west of
// UTC that is midnight UTC, and east of it the operator's own midnight, which falls on the UTC day
// before.

const DAY_MS = 86_400_000;

const isoDay = (at: number): string => new Date(at).toISOString().slice(0, 10);

/**
 * the instant that takes in everything dated the day `at` falls on in `zone`, or in UTC where `zone`
 * is null.
 */
export function startOfDayAt(at: Date, zone: string | null): Date {
	const timeZone = zone ?? 'UTC';
	const midnightUtc = Date.parse(dayOf(at.getTime(), timeZone) ?? isoDay(at.getTime()));
	const dayBefore = endOfDay({
		day: isoDay(midnightUtc - DAY_MS),
		timeZone,
		now: Number.NEGATIVE_INFINITY
	});
	return new Date(dayBefore.ok ? Math.min(midnightUtc, dayBefore.endsAt + 1) : midnightUtc);
}

/**
 * the day, `YYYY-MM-DD`, a stored start stands for: the first whose midnight UTC it takes in, which
 * is the day {@link startOfDayAt} was asked for whatever the zone, and the day itself for a date
 * picked on the QuickBooks page.
 */
export function startDayOf(startAt: Date): string {
	return isoDay(Math.ceil(startAt.getTime() / DAY_MS) * DAY_MS);
}
