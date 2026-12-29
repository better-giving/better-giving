// what a supporter's forms and staff's supporter controls post, as flat schemas (AGENTS.md → Forms):
// start a campaign, edit one, edit one's profile, ask for a sign-in link, and staff's hide and the organisation
// setting. a route parses each through $lib/server/conform.ts and hands the value to
// $lib/server/supporters/; the shape, length and goal rules are said here so a browser says them
// before a round trip.
//
// pure and not under `$lib/server/**`: a component imports every name here.
import { z } from 'zod';
import { FORM_CURRENCY, readAmount } from '../forms/amounts';
import { REQUIRED } from '../forms/input-schema';
import { GOAL_MINOR_MAX } from '../page/catalog';
import { END_DATE_INVALID } from './end-date';

/** the longest page title. */
export const SUPPORTER_TITLE_MAX = 80;
/** the longest story, in characters. */
export const SUPPORTER_STORY_MAX = 1_500;
/** the longest name a supporter goes by. */
export const SUPPORTER_NAME_MAX = 100;
/** the longest note staff leave on a page they hide. */
export const SUPPORTER_HIDE_NOTE_MAX = 300;
/** the smallest goal, in minor units of `FORM_CURRENCY`: 50 of the nonprofit's currency. */
export const SUPPORTER_GOAL_MIN_MINOR = 5_000;

const atMost = (max: number) => `must be at most ${max.toLocaleString('en-US')} characters`;

const text = (max: number) => z.string().trim().min(1, REQUIRED).max(max, atMost(max));

/** a box that may be left blank, read as null. */
const optionalText = (max: number) =>
	z
		.string()
		.trim()
		.max(max, atMost(max))
		.optional()
		.transform((value) => (value === undefined || value === '' ? null : value));

/**
 * lowercased with `toLowerCase`, which folds every script: sqlite's `lower()` folds ASCII alone, so
 * the database cannot be the one to do it (`supporter.email` in ../server/db/schema.ts). the unicode
 * pattern, so an address with an accent in it is taken rather than refused.
 */
const EMAIL = z
	.string()
	.trim()
	.toLowerCase()
	.pipe(z.email({ pattern: z.regexes.unicodeEmail, error: 'must be an email address' }));

const NAME = text(SUPPORTER_NAME_MAX);

/** a goal as typed in the nonprofit's currency, read as minor units between the floor and the cap. */
const GOAL = z.string().transform((typed, ctx) => {
	const read = readAmount(typed.trim(), FORM_CURRENCY);
	if (read.minor === null) {
		ctx.addIssue({ code: 'custom', message: read.problem ?? REQUIRED });
		return z.NEVER;
	}
	if (read.minor < SUPPORTER_GOAL_MIN_MINOR) {
		ctx.addIssue({ code: 'custom', message: 'must be at least 50' });
		return z.NEVER;
	}
	if (read.minor > GOAL_MINOR_MAX) {
		ctx.addIssue({ code: 'custom', message: 'must be a smaller amount' });
		return z.NEVER;
	}
	return read.minor;
});

/** a stored photo by its upload's id; blank is none. whether it was stored is the write's. */
const PHOTO_ID = optionalText(200);

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** an optional planned end date (`YYYY-MM-DD`); blank is none. after-today is checked against `now`. */
const END_DATE = z
	.string()
	.trim()
	.optional()
	.transform((value, ctx) => {
		if (value === undefined || value === '') return null;
		const [, year, month, date] = DAY.exec(value) ?? [];
		const midnight = Date.UTC(Number(year), Number(month) - 1, Number(date));
		if (year === undefined || new Date(midnight).toISOString().slice(0, 10) !== value) {
			ctx.addIssue({ code: 'custom', message: END_DATE_INVALID });
			return z.NEVER;
		}
		return value;
	});

/** the supporter's IANA time zone, filled by the browser on submit; blank falls back to UTC. */
const TIME_ZONE = optionalText(100);

const PAGE_BOXES = {
	title: text(SUPPORTER_TITLE_MAX),
	goal: GOAL,
	story: text(SUPPORTER_STORY_MAX),
	end_date: END_DATE,
	time_zone: TIME_ZONE
};

/**
 * Create campaign. no photo id: a starter has no session to upload with, so the photo is the
 * start's own file part (`PHOTO_FILE_FIELD` in $lib/supporter/area/forms.ts), and an id posted
 * beside it is dropped by the parse.
 */
export const SUPPORTER_START_INPUT = z.object({ name: NAME, email: EMAIL, ...PAGE_BOXES });
export type SupporterStart = z.output<typeof SUPPORTER_START_INPUT>;

/** a signed-in supporter's start, whose name and email are the session's and no box. */
export const SUPPORTER_NEXT_START_INPUT = z.object(PAGE_BOXES);

/** a supporter's edit of their own page: the address is not a box, and their name is the profile's. */
export const SUPPORTER_EDIT_INPUT = z.object({ ...PAGE_BOXES, photo_id: PHOTO_ID });
export type SupporterEdit = z.output<typeof SUPPORTER_EDIT_INPUT>;

/** a supporter's own name and photo, which every page of theirs shows. the email is not a box. */
export const SUPPORTER_PROFILE_INPUT = z.object({ name: NAME, photo_id: PHOTO_ID });
export type SupporterProfile = z.output<typeof SUPPORTER_PROFILE_INPUT>;

/** "Email me a link". */
export const SUPPORTER_SIGN_IN_INPUT = z.object({ email: EMAIL });

/** staff hiding a page, with a note for staff. */
export const SUPPORTER_HIDE_INPUT = z.object({ note: optionalText(SUPPORTER_HIDE_NOTE_MAX) });

/** The campaign switch sends `on` when checked and omits the field when unchecked. */
export const SUPPORTER_SETTING_INPUT = z.object({ enabled: z.boolean().default(false) });

/** the id that setting's form posts in its `whichForm` box. */
export const SUPPORTER_SETTING_FORM_ID = 'settings-supporter-campaigns';
