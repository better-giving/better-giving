import { dayOf, endOfDay, isTimeZone } from '../page/end-date';

// a supporter campaign's optional planned end date: validation against the supporter's IANA time
// zone (first selectable day is tomorrow), eventless effective ended state (`endsAt <= now`),
// calendar day formatting, and live countdown wording.
//
// pure and not under `$lib/server/**`: both server queries and browser components import here.

const HOUR_MS = 60 * 60 * 1_000;
const DAY_MS = 24 * HOUR_MS;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export const END_DATE_PAST = 'pick a date after today';
export const END_DATE_INVALID = 'enter a valid date';
export const TIME_ZONE_INVALID = 'copy your edits, then check your device’s time zone and reload';

export type FundraiserLifecycle = 'pending' | 'live' | 'ended';

/** the next calendar day (`YYYY-MM-DD`) after today in `timeZone`, or null for an unknown zone. */
export function tomorrowInZone(now: number, timeZone: string): string | null {
	const today = dayOf(now, timeZone);
	if (today === null) return null;
	const [, year, month, date] = DAY.exec(today) ?? [];
	if (year === undefined) return null;
	return new Date(Date.UTC(Number(year), Number(month) - 1, Number(date) + 1))
		.toISOString()
		.slice(0, 10);
}

/**
 * resolves a submitted planned end date and IANA time zone as of `now`.
 *
 * blank clears both columns. an edit whose submitted day matches the already stored day keeps the
 * stored instant and zone unchanged so a supporter can still edit their page on its final day.
 * any other day must fall strictly after today in the supporter's time zone.
 */
export function resolveSupporterEndDate({
	day,
	timeZone,
	now,
	held
}: {
	readonly day: string | null;
	readonly timeZone: string | null;
	readonly now: number;
	readonly held: { readonly endsAt: Date | null; readonly endsZone: string | null } | null;
}):
	| { readonly ok: true; readonly endsAt: Date | null; readonly endsZone: string | null }
	| { readonly ok: false; readonly error: string } {
	if (day === null || day === '') return { ok: true, endsAt: null, endsZone: null };
	if (held !== null && held.endsAt !== null && held.endsZone !== null) {
		const storedDay = dayOf(held.endsAt.getTime(), held.endsZone);
		if (day === storedDay) {
			return { ok: true, endsAt: held.endsAt, endsZone: held.endsZone };
		}
	}
	const zone = timeZone === null || timeZone === '' ? 'UTC' : timeZone;
	if (!isTimeZone(zone)) return { ok: false, error: TIME_ZONE_INVALID };

	const end = endOfDay({ day, timeZone: zone, now: Number.NEGATIVE_INFINITY });
	if (!end.ok) return { ok: false, error: END_DATE_INVALID };

	const today = dayOf(now, zone);
	if (today === null || day <= today || end.endsAt <= now) {
		return { ok: false, error: END_DATE_PAST };
	}
	return { ok: true, endsAt: new Date(end.endsAt), endsZone: zone };
}

/** whether a supporter campaign has ended as of `now`, either by hand or by its planned end date. */
export function isFundraiserEnded(
	page: { readonly status: FundraiserLifecycle; readonly endsAt: Date | null },
	now: number
): boolean {
	return page.status === 'ended' || (page.endsAt !== null && page.endsAt.getTime() <= now);
}

/** the effective lifecycle of a supporter campaign as of `now`, without mutating stored rows. */
export function effectiveStatus(
	page: { readonly status: FundraiserLifecycle; readonly endsAt: Date | null },
	now: number
): FundraiserLifecycle {
	return isFundraiserEnded(page, now) ? 'ended' : page.status;
}

/** the planned end date (`YYYY-MM-DD`) in the zone it was chosen in, or null for none. */
export function plannedEndDayOf(page: {
	readonly endsAt: Date | null;
	readonly endsZone: string | null;
}): string | null {
	if (page.endsAt === null || page.endsZone === null) return null;
	return dayOf(page.endsAt.getTime(), page.endsZone);
}

/**
 * the calendar day (`YYYY-MM-DD`) an ended supporter campaign ended on, or null while not ended.
 *
 * uses the planned end's zone for a campaign that reached its planned end date, or the manual end
 * date in the planned zone (or UTC when no planned zone was set) when ended early by hand.
 */
export function endedDayOf(
	page: {
		readonly status: FundraiserLifecycle;
		readonly endedAt: Date | null;
		readonly endsAt: Date | null;
		readonly endsZone: string | null;
	},
	now: number
): string | null {
	if (!isFundraiserEnded(page, now)) return null;
	if (page.status === 'ended' && page.endedAt !== null) {
		if (
			page.endsAt !== null &&
			page.endsZone !== null &&
			page.endsAt.getTime() <= page.endedAt.getTime()
		) {
			return dayOf(page.endsAt.getTime(), page.endsZone);
		}
		return dayOf(page.endedAt.getTime(), page.endsZone ?? 'UTC');
	}
	if (page.endsAt !== null && page.endsZone !== null) {
		return dayOf(page.endsAt.getTime(), page.endsZone);
	}
	return null;
}

/**
 * the live countdown shown on a public supporter campaign page, or null once the end has passed.
 *
 * `"12 days left"`, `"1 day left"`, `"3 hours left"`, `"1 hour left"`, `"Less than an hour left"`.
 */
export function timeLeftWords(endsAtMs: number, nowMs: number): string | null {
	const remaining = endsAtMs - nowMs;
	if (remaining <= 0) return null;
	if (remaining < HOUR_MS) return 'Less than an hour left';
	if (remaining < DAY_MS) {
		const hours = Math.floor(remaining / HOUR_MS);
		return hours === 1 ? '1 hour left' : `${hours} hours left`;
	}
	const days = Math.floor(remaining / DAY_MS);
	return days === 1 ? '1 day left' : `${days.toLocaleString('en-US')} days left`;
}
