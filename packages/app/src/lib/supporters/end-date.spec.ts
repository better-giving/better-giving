import { describe, expect, it } from 'vitest';
import {
	END_DATE_INVALID,
	END_DATE_PAST,
	TIME_ZONE_INVALID,
	effectiveStatus,
	endedDayOf,
	isFundraiserEnded,
	plannedEndDayOf,
	resolveSupporterEndDate,
	timeLeftWords,
	tomorrowInZone
} from './end-date';

// pure tests of supporter campaign end-date rules: every call passes explicit timestamps, so the
// suite never depends on the wall clock.

const NOW_UTC = Date.parse('2026-12-29T18:00:00.000Z');

describe('tomorrowInZone', () => {
	it('computes tomorrow in the supporter’s own time zone, including year and leap-day rollovers', () => {
		// 2026-12-29T18:00Z is Dec 29 in New York, Dec 30 in Tokyo.
		expect(tomorrowInZone(NOW_UTC, 'America/New_York')).toBe('2026-12-30');
		expect(tomorrowInZone(NOW_UTC, 'Asia/Tokyo')).toBe('2026-12-31');
		expect(tomorrowInZone(Date.parse('2026-12-31T12:00:00.000Z'), 'UTC')).toBe('2027-01-01');
		expect(tomorrowInZone(Date.parse('2028-02-28T12:00:00.000Z'), 'UTC')).toBe('2028-02-29');
		expect(tomorrowInZone(NOW_UTC, 'Not/A_Zone')).toBeNull();
	});
});

describe('resolveSupporterEndDate', () => {
	it('clears both columns when blank', () => {
		expect(
			resolveSupporterEndDate({ day: null, timeZone: 'America/New_York', now: NOW_UTC, held: null })
		).toEqual({ ok: true, endsAt: null, endsZone: null });
		expect(
			resolveSupporterEndDate({ day: '', timeZone: 'America/New_York', now: NOW_UTC, held: null })
		).toEqual({ ok: true, endsAt: null, endsZone: null });
	});

	it('refuses today and earlier dates in the supporter’s time zone', () => {
		// 2026-12-30T02:00Z is still Dec 29 in Los Angeles, so Dec 29 is today and Dec 30 is tomorrow.
		const laEvening = Date.parse('2026-12-30T02:00:00.000Z');
		expect(
			resolveSupporterEndDate({
				day: '2026-12-29',
				timeZone: 'America/Los_Angeles',
				now: laEvening,
				held: null
			})
		).toEqual({ ok: false, error: END_DATE_PAST });
		expect(
			resolveSupporterEndDate({
				day: '2026-12-28',
				timeZone: 'America/Los_Angeles',
				now: laEvening,
				held: null
			})
		).toEqual({ ok: false, error: END_DATE_PAST });
		const tomorrow = resolveSupporterEndDate({
			day: '2026-12-30',
			timeZone: 'America/Los_Angeles',
			now: laEvening,
			held: null
		});
		expect(tomorrow).toEqual({
			ok: true,
			endsAt: new Date('2026-12-31T07:59:59.999Z'),
			endsZone: 'America/Los_Angeles'
		});
	});

	it('keeps an unchanged stored end date even on its final day, while refusing a change to today', () => {
		const held = {
			endsAt: new Date('2027-03-02T07:59:59.999Z'),
			endsZone: 'America/Los_Angeles'
		};
		const onFinalDay = Date.parse('2027-03-01T18:00:00.000Z');
		expect(
			resolveSupporterEndDate({
				day: '2027-03-01',
				timeZone: 'America/New_York',
				now: onFinalDay,
				held
			})
		).toEqual({ ok: true, endsAt: held.endsAt, endsZone: held.endsZone });

		const laterHeld = {
			endsAt: new Date('2027-03-11T07:59:59.999Z'),
			endsZone: 'America/Los_Angeles'
		};
		expect(
			resolveSupporterEndDate({
				day: '2027-03-01',
				timeZone: 'America/Los_Angeles',
				now: onFinalDay,
				held: laterHeld
			})
		).toEqual({ ok: false, error: END_DATE_PAST });
	});

	it('defaults a blank time zone to UTC and refuses unknown zones or impossible dates', () => {
		expect(
			resolveSupporterEndDate({ day: '2027-01-05', timeZone: null, now: NOW_UTC, held: null })
		).toEqual({
			ok: true,
			endsAt: new Date('2027-01-05T23:59:59.999Z'),
			endsZone: 'UTC'
		});
		expect(
			resolveSupporterEndDate({
				day: '2027-01-05',
				timeZone: 'Mars/Olympus',
				now: NOW_UTC,
				held: null
			})
		).toEqual({ ok: false, error: TIME_ZONE_INVALID });
		expect(
			resolveSupporterEndDate({ day: '2027-02-30', timeZone: 'UTC', now: NOW_UTC, held: null })
		).toEqual({ ok: false, error: END_DATE_INVALID });
	});
});

describe('effective ended state and displayed end days', () => {
	const LA_END = new Date('2027-03-02T07:59:59.999Z');

	it('treats endsAt <= now as ended without changing the stored row', () => {
		const live = { status: 'live' as const, endsAt: LA_END };
		expect(isFundraiserEnded(live, LA_END.getTime() - 1)).toBe(false);
		expect(effectiveStatus(live, LA_END.getTime() - 1)).toBe('live');
		expect(isFundraiserEnded(live, LA_END.getTime())).toBe(true);
		expect(effectiveStatus(live, LA_END.getTime())).toBe('ended');
		expect(effectiveStatus({ status: 'pending', endsAt: LA_END }, LA_END.getTime())).toBe('ended');
	});

	it('formats the planned end day in its own IANA zone rather than UTC', () => {
		const page = {
			status: 'live' as const,
			endedAt: null,
			endsAt: LA_END,
			endsZone: 'America/Los_Angeles'
		};
		expect(plannedEndDayOf(page)).toBe('2027-03-01');
		expect(plannedEndDayOf({ endsAt: null, endsZone: null })).toBeNull();
		expect(endedDayOf(page, LA_END.getTime() - 1)).toBeNull();
		expect(endedDayOf(page, LA_END.getTime())).toBe('2027-03-01');
	});

	it('keeps the planned end day if a manual endedAt was recorded at or after endsAt', () => {
		expect(
			endedDayOf(
				{
					status: 'ended',
					endedAt: new Date(LA_END.getTime() + 60_000),
					endsAt: LA_END,
					endsZone: 'America/Los_Angeles'
				},
				Date.parse('2027-03-10T00:00:00.000Z')
			)
		).toBe('2027-03-01');
	});

	it('uses the manual end day when ended early before the planned end date', () => {
		const early = new Date('2027-02-15T20:00:00.000Z');
		expect(
			endedDayOf(
				{
					status: 'ended',
					endedAt: early,
					endsAt: LA_END,
					endsZone: 'America/Los_Angeles'
				},
				Date.parse('2027-03-10T00:00:00.000Z')
			)
		).toBe('2027-02-15');
	});
});

describe('timeLeftWords', () => {
	const END = Date.parse('2027-03-02T07:59:59.999Z');
	const HOUR = 60 * 60 * 1_000;
	const DAY = 24 * HOUR;

	it('formats days, hours, less than an hour, and null once ended', () => {
		expect(timeLeftWords(END, END - 12 * DAY - 5 * HOUR)).toBe('12 days left');
		expect(timeLeftWords(END, END - DAY)).toBe('1 day left');
		expect(timeLeftWords(END, END - 3 * HOUR - 30 * 60_000)).toBe('3 hours left');
		expect(timeLeftWords(END, END - HOUR)).toBe('1 hour left');
		expect(timeLeftWords(END, END - 59 * 60_000)).toBe('Less than an hour left');
		expect(timeLeftWords(END, END - 1)).toBe('Less than an hour left');
		expect(timeLeftWords(END, END)).toBeNull();
		expect(timeLeftWords(END, END + 1000)).toBeNull();
	});
});
