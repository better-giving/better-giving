// every word a donor reads on a supporter's campaign and on the entry card that starts one, and
// the notices staff's preview of a hidden or unpublished campaign draws. the donor page's own
// words stay in $lib/donate/copy.ts; these are the supporter feature's.

import { NO_FORM } from '../../donate/copy';
import { dayWords } from '../../page/end-date';

/** where the entry card and the link over the footer send a supporter to start a campaign. */
export const START_HREF = '/fundraise';

export function entryHeading(orgName: string): string {
	return `Raise money for ${orgName}`;
}

export const ENTRY_BODY = 'Tell your story and share your page with friends and family.';

/** the entry card's press, and the link over the footer of a supporter's own page. */
export const CREATE_CAMPAIGN = 'Create campaign';

/** the byline's date line: "today" on the day it went live, by the UTC calendar day of `now`. */
export function startedOn(startedAt: string, now: string, locale: string): string {
	const day = (iso: string) => iso.slice(0, 10);
	if (day(new Date(startedAt).toISOString()) === day(new Date(now).toISOString())) {
		return 'Started this campaign today';
	}
	const date = new Intl.DateTimeFormat(locale, {
		month: 'short',
		day: 'numeric',
		year: 'numeric',
		timeZone: 'UTC'
	}).format(Date.parse(startedAt));
	return `Started this campaign on ${date}`;
}

/** a count of gifts: "1 gift", "41 gifts". */
export function giftCount(gifts: number, locale: string): string {
	return gifts === 1 ? '1 gift' : `${new Intl.NumberFormat(locale).format(gifts)} gifts`;
}

/** beside the figure when there is no goal: `raised`. */
export const RAISED = 'raised';

/** beside the figure: `raised of $5,000 goal`. */
export const raisedOfGoal = (goal: string): string => `raised of ${goal} goal`;

export const AMOUNT_RAISED = 'Amount raised';
export const GOAL_REACHED = 'Goal reached';
export const NO_GIFTS_YET = 'No gifts yet. Yours could be the first.';
export const STILL_OPEN = 'Thank you. Gifts are still open.';

export function ofGoal(percent: number): string {
	return `${percent}% of goal`;
}

export function giveTo(firstName: string): string {
	return `Give to ${firstName}'s campaign`;
}

/** before the organisation's name, under the donation box. */
export const SUPPORTS = 'Your gift supports';

/** before the organisation's name, under the ended notice. */
export const WENT_TO = 'Gifts went to';

/** prefix before the non-breaking date on an ended campaign's notice. */
export const ENDED_ON_PREFIX = 'This campaign ended on';

/** full ended notice heading on staff's preview. */
export function endedOn(day: string): string {
	return `${ENDED_ON_PREFIX} ${dayWords(day)}`;
}

/** staff preview body for an ended campaign. */
export const ENDED_PREVIEW_BODY = 'It no longer takes gifts and can’t be reopened.';

export function story(firstName: string): string {
	return `Story by ${firstName}`;
}

/** the notice over a hidden campaign's staff preview; a visitor gets `NO_FORM` in its place. */
export const HIDDEN_TITLE = 'Hidden from visitors';
export const HIDDEN_BODY = `Visitors see “${NO_FORM}” instead of this page.`;
export const HIDDEN_NOTE_LABEL = 'Note for the supporter:';

/** the notice over a campaign its supporter has not published yet. */
export const PENDING_TITLE = 'Not published yet';
export const PENDING_BODY = `Only the supporter can publish it. Until they do, visitors see “${NO_FORM}” instead of this page.`;
