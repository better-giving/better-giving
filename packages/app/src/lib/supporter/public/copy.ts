// every word a donor reads on a supporter's campaign and on the entry card that starts one, and
// the notices staff's preview of a hidden or unpublished campaign draws. the donor page's own
// words stay in $lib/donate/copy.ts; these are the supporter feature's.

import { NO_FORM } from '../../donate/copy';

/** where the entry card and the link over the footer send a supporter to start a campaign. */
export const START_HREF = '/fundraise';

export function entryHeading(orgName: string): string {
	return `Raise money for ${orgName}`;
}

export function entryBody(orgName: string): string {
	return `Tell your story and set a goal, then share your page with friends and family. Every gift goes straight to ${orgName}, which sends the receipt.`;
}

/** the entry card's press, and the link over the footer of a supporter's own page. */
export const START_YOUR_OWN = 'Start your own campaign';
export const ENTRY_NOTE = 'Takes about two minutes. No password.';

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

/** beside the figure: `raised of $5,000 goal`. */
export const raisedOfGoal = (goal: string): string => `raised of ${goal} goal`;

/** the ended page's line under the thanks, around its bold figure. */
export function endedTotal(name: string, goal: string, gifts: number, locale: string) {
	return { before: `${name} raised `, after: ` of ${goal} from ${giftCount(gifts, locale)}.` };
}

export const EIN = 'EIN';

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

export const GOES_TO = 'Your gift goes to';

export function goesToNotTo(orgName: string, firstName: string): string {
	return `It goes to ${orgName}, not to ${firstName}. ${orgName} sends your receipt.`;
}

export function about(orgName: string): string {
	return `About ${orgName}`;
}

export function story(firstName: string): string {
	return `${firstName}'s story`;
}

/** the notice over a hidden campaign's staff preview; a visitor gets `NO_FORM` in its place. */
export const HIDDEN_TITLE = 'Hidden from visitors';
export const HIDDEN_BODY = `Visitors see “${NO_FORM}” instead of this page.`;
export const HIDDEN_NOTE_LABEL = 'Note for the supporter:';

/** the notice over a campaign whose supporter has not opened their confirm link yet. */
export const PENDING_TITLE = 'Not published yet';
export const PENDING_BODY = `The supporter hasn’t opened the link we emailed them. Until they do, visitors see “${NO_FORM}” instead of this page.`;
