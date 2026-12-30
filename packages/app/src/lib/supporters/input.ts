import { readStory } from './story';
import { plainText } from '../rich-text/document';
// supporter forms and staff controls share flat schemas (AGENTS.md, Forms) with
// $lib/server/conform.ts. keeping them outside `$lib/server/**` lets the browser check the
// same lengths and goal rules before submitting.
import { z } from 'zod';
import { FORM_CURRENCY, readAmount } from '../forms/amounts';
import { GOAL_MODES, type GoalMode } from '../forms/goal-modes';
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
/** the longest optional message staff send when ending or declining a campaign. */
export const SUPPORTER_END_MESSAGE_MAX = 500;
/** the smallest goal, in minor units of `FORM_CURRENCY`: 50 of the nonprofit's currency. */
export const SUPPORTER_GOAL_MIN_MINOR = 5_000;

const atMost = (max: number) => `must be at most ${max.toLocaleString('en-US')} characters`;

const text = (max: number) =>
	z.string({ error: REQUIRED }).trim().min(1, REQUIRED).max(max, atMost(max)).prefault('');

/** a box that may be left blank, read as null; CRLF normalizes before the character cap. */
const optionalText = (max: number) =>
	z
		.string()
		.overwrite((typed) => typed.replace(/\r\n?/g, '\n'))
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
	.string({ error: REQUIRED })
	.trim()
	.toLowerCase()
	.min(1, REQUIRED)
	.check((ctx) => {
		if (ctx.value === '') return;
		const parsed = z.email({ pattern: z.regexes.unicodeEmail }).safeParse(ctx.value);
		if (!parsed.success) {
			ctx.issues.push({
				code: 'custom',
				input: ctx.value,
				message: 'must be an email address',
				continue: true
			});
		}
	})
	.prefault('');

const NAME = text(SUPPORTER_NAME_MAX);

/** checks `goal` only when `goal_mode` is `'fixed'`; none and smart ignore leftover text. */
function supporterGoalRule(ctx: {
	readonly value: { readonly goal_mode: GoalMode; readonly goal?: string | undefined };
	readonly issues: z.core.$ZodRawIssue[];
}) {
	if (ctx.value.goal_mode !== 'fixed') return;
	const typed = (ctx.value.goal ?? '').trim();
	let message: string | null = null;
	if (typed === '') {
		message = REQUIRED;
	} else {
		const read = readAmount(typed, FORM_CURRENCY);
		if (read.minor === null) message = read.problem ?? REQUIRED;
		else if (read.minor < SUPPORTER_GOAL_MIN_MINOR) message = 'must be at least 50';
		else if (read.minor > GOAL_MINOR_MAX) message = 'must be a smaller amount';
	}
	if (message !== null) {
		ctx.issues.push({
			code: 'custom',
			input: ctx.value.goal,
			path: ['goal'],
			message,
			continue: true
		});
	}
}

/** turns a validated goal mode and optional amount text into the columns `supporter_page` stores. */
export function resolveSupporterGoal(input: {
	readonly goal_mode: GoalMode;
	readonly goal?: string | undefined;
}): { readonly goalMinor: number | null; readonly goalSmart: boolean } {
	if (input.goal_mode === 'none') return { goalMinor: null, goalSmart: false };
	if (input.goal_mode === 'smart') return { goalMinor: null, goalSmart: true };
	const read = readAmount((input.goal ?? '').trim(), FORM_CURRENCY);
	if (read.minor === null) throw new Error('expected a validated fixed goal amount');
	return { goalMinor: read.minor, goalSmart: false };
}

/** the goal mode a stored `supporter_page` row represents. */
export function supporterGoalMode(page: {
	readonly goalMinor: number | null;
	readonly goalSmart: boolean;
}): GoalMode {
	return page.goalSmart ? 'smart' : page.goalMinor === null ? 'none' : 'fixed';
}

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
			ctx.addIssue({ code: 'custom', message: END_DATE_INVALID, continue: true });
			return null;
		}
		return value;
	});

/** the supporter's IANA time zone, filled by the browser on submit; blank falls back to UTC. */
const TIME_ZONE = optionalText(100);

const PAGE_BOXES = {
	title: text(SUPPORTER_TITLE_MAX),
	goal_mode: z.enum(GOAL_MODES, { error: REQUIRED }),
	goal: z.string().trim().prefault(''),
	story: z
		.string()
		.trim()
		.max(100000, atMost(SUPPORTER_STORY_MAX))
		.prefault('')
		.transform((value, ctx) => {
			const doc = readStory(value);
			const content = doc ? plainText(doc).trim() : '';
			if (!doc || !content || content.length > SUPPORTER_STORY_MAX) {
				ctx.addIssue({
					code: 'custom',
					continue: true,
					message: !doc
						? value.length > SUPPORTER_STORY_MAX
							? atMost(SUPPORTER_STORY_MAX)
							: 'Use only text, lists and web links.'
						: !content
							? REQUIRED
							: atMost(SUPPORTER_STORY_MAX)
				});
				return value;
			}
			return value.startsWith('{') ? JSON.stringify(doc) : value;
		}),
	end_date: END_DATE,
	time_zone: TIME_ZONE
};

/**
 * Create campaign. no photo id: a starter has no session to upload with, so the photo is the
 * start's own file part (`PHOTO_FILE_FIELD` in $lib/supporter/area/forms.ts), and an id posted
 * beside it is dropped by the parse.
 */
export const SUPPORTER_START_INPUT = z
	.object({ name: NAME, email: EMAIL, ...PAGE_BOXES })
	.check(supporterGoalRule);
export type SupporterStart = z.output<typeof SUPPORTER_START_INPUT>;

/** a signed-in supporter's start, whose name and email are the session's and no box. */
export const SUPPORTER_NEXT_START_INPUT = z.object(PAGE_BOXES).check(supporterGoalRule);

/** a supporter's edit of their own page: the address is not a box, and their name is the profile's. */
export const SUPPORTER_EDIT_INPUT = z
	.object({ ...PAGE_BOXES, photo_id: PHOTO_ID })
	.check(supporterGoalRule);
export type SupporterEdit = z.output<typeof SUPPORTER_EDIT_INPUT>;

/** a supporter's own name and photo, which every page of theirs shows. the email is not a box. */
export const SUPPORTER_PROFILE_INPUT = z.object({ name: NAME, photo_id: PHOTO_ID });
export type SupporterProfile = z.output<typeof SUPPORTER_PROFILE_INPUT>;

/** "Email me a link". */
export const SUPPORTER_SIGN_IN_INPUT = z.object({ email: EMAIL });

/** staff hiding a page, with a note for staff. */
export const SUPPORTER_HIDE_INPUT = z.object({ note: optionalText(SUPPORTER_HIDE_NOTE_MAX) });

/** staff ending or declining a campaign, with an optional message sent to the supporter. */
export const SUPPORTER_END_INPUT = z.object({
	message: optionalText(SUPPORTER_END_MESSAGE_MAX)
});

/** the campaign switch sends `on` when checked and omits the field when unchecked. */
export const SUPPORTER_SETTING_INPUT = SUPPORTER_END_INPUT.extend({
	enabled: z.boolean().default(false),
	decline: z.boolean().default(false),
	ids: z.string().max(1000).prefault('')
});

/** the id that setting's form posts in its `whichForm` box. */
export const SUPPORTER_SETTING_FORM_ID = 'settings-supporter-campaigns';

export const SEND_LIMIT = 3;
