import { formatMinorBrief } from '$lib/donations/money';
import { DONATION_STATUS_LABELS, type DonationStatus } from '$lib/donations/statuses';
import type { RecurringPlanStatus } from '$lib/recurring/statuses';
import { SUPPORTER_GOAL_MIN_MINOR } from '$lib/supporters/input';

// every sentence the supporter's own screens say, in a fundraiser's words.

/** a figure as the screens show a total or a goal: `$3,240`, and cents only where there are some. */
export const money = (amountMinor: number, currency: string): string =>
	formatMinorBrief(amountMinor, currency);

/** `$50`, the smallest goal, in the currency every page is raised in. */
const GOAL_FLOOR = (currency: string) => money(SUPPORTER_GOAL_MIN_MINOR, currency);

/**
 * the sentence under a refused box. the schema's own messages are rules for a parser
 * ($lib/supporters/input.ts); a supporter is told what to type instead, so each box says one thing
 * whichever rule it broke, bar a cap.
 */
export function boxSentence(box: string, message: string, currency: string): string {
	const longest = /^must be at most ([\d,]+) characters$/.exec(message)?.[1];
	if (longest !== undefined) return `Use ${longest} characters or fewer.`;
	switch (box) {
		case 'name':
			return 'Enter your name.';
		case 'email':
			return 'Enter an email address like maya@example.org.';
		case 'title':
			return 'Enter a name for your campaign.';
		case 'goal':
			return message === 'must be a smaller amount'
				? 'Enter a smaller amount.'
				: `Enter an amount of at least ${GOAL_FLOOR(currency)}.`;
		case 'story':
			return 'Write your story.';
		default:
			return message;
	}
}

/** the page's counter under the story: `262 of 1,500`. */
export const counted = (used: number, max: number): string =>
	`${used.toLocaleString('en-US')} of ${max.toLocaleString('en-US')}`;

/** what the story's status says near its cap: `88 characters left`. */
export const charactersLeft = (left: number): string =>
	`${left.toLocaleString('en-US')} ${left === 1 ? 'character' : 'characters'} left`;

/** why a start or a save did not go through, said above the press. */
export const START_REFUSED = {
	too_many: 'Too many tries. Wait a few minutes, then try again.',
	challenge_failed: 'We couldn’t check that a person sent this. Try again.',
	challenge_unavailable:
		'We couldn’t check that a person sent this just now. Try again in a few minutes.'
} as const;

export type StartRefusal = keyof typeof START_REFUSED | 'photo_missing';

/** the sentence over the press of a start refused as a whole; a refused photo is said at the photo. */
export const startRefusal = (
	refused: StartRefusal | null | undefined,
	formErrors: readonly string[] | undefined
): string | undefined =>
	refused === undefined || refused === null || refused === 'photo_missing'
		? formErrors?.[0]
		: START_REFUSED[refused];

/** what stands in a story not written yet. */
export const STORY_PLACEHOLDER = 'The story of this campaign';

/** beside the press of a start, on the organisation the campaign raises for. */
export const startNote = (orgName: string): string =>
	`Your page stays hidden until you publish it from the link we email you. ${orgName} can see your email. Donors can’t.`;

/** while a start is out, which takes long enough to wonder at. */
export const START_SENDING = {
	press: 'Creating your campaign…',
	note: 'Keep this tab open. It takes a few seconds.'
} as const;

/** the press that takes a page public, on the confirm link's screen and on the page's own. */
export const PUBLISH_PRESS = 'Publish';

/** a refusal as a supporter reads it: what went wrong and, on a line of its own, what to do. */
export type Refusal = { readonly wrong: string; readonly fix?: string | undefined };

/** a refusal on one line, for an answer that carries no second one. */
export const sentence = ({ wrong, fix }: Refusal): string =>
	fix === undefined ? wrong : `${wrong} ${fix}`;

/** a photo that did not arrive or was not stored, under the photo's press. */
export const PHOTO_NOT_STORED: Refusal = {
	wrong: 'That photo didn’t upload.',
	fix: 'Add it again.'
};

export const PHOTO_WRONG_TYPE: Refusal = {
	wrong: 'That file isn’t a PNG, JPEG or WebP.',
	fix: 'Save it as one of those and choose it again.'
};

export const PHOTO_UNREADABLE: Refusal = {
	wrong: 'That image couldn’t be opened here.',
	fix: 'Save it as a PNG, JPEG or WebP and choose it again.'
};

export const PHOTO_TOO_LARGE: Refusal = {
	wrong: 'That image is too large even after resizing.',
	fix: 'Choose a smaller one.'
};

export const ONE_PHOTO_AT_A_TIME: Refusal = { wrong: 'Drop one file at a time.' };

/** the photo's source refused before a crop. */
export const photoTooNarrow = (width: number, min: number): Refusal => ({
	wrong: `That image is only ${width} pixels wide. A photo needs at least ${min}.`,
	fix: 'Choose a larger one.'
});

export const photoTooShort = (height: number, min: number): Refusal => ({
	wrong: `That image is only ${height} pixels tall. A photo needs at least ${min}.`,
	fix: 'Choose a taller one.'
});

/** a save or a publish that failed, over the presses. */
export const NOT_SAVED: Refusal = { wrong: 'Couldn’t save your changes.', fix: 'Try again.' };

export const NOT_PUBLISHED: Refusal = { wrong: 'Couldn’t publish it.', fix: 'Try again.' };

/** Email receipt failures on My gifts, over the row's button. */
export const RECEIPT_FAILED: Refusal = { wrong: 'Couldn’t send it.', fix: 'Try again.' };

export const RECEIPT_TOO_MANY: Refusal = {
	wrong: 'Too many tries.',
	fix: 'Wait a few minutes, then try again.'
};

/** Load more failure on My gifts, over the button. */
export const LOAD_MORE_GIFTS_FAILED: Refusal = {
	wrong: 'Couldn’t load more gifts.',
	fix: 'Try again.'
};

/** the dashboard's screens, as the menu and the browser's tab name them. */
export const GIFTS_TITLE = 'My gifts';
export const RECURRING_TITLE = 'Recurring gifts';

export const PROFILE_TITLE = 'Edit profile';

export const CAMPAIGNS_TITLE = 'My campaigns';

export const EDIT_CAMPAIGN_TITLE = 'Edit campaign';

export const SIGN_IN_TITLE = 'See your gifts and campaigns';

/** the press that starts a campaign, and the name of the screen it opens. */
export const CREATE_CAMPAIGN = 'Create campaign';

/**
 * what a supporter's page is to them: not published yet, taking gifts, taken down by staff, or
 * ended for good. an ended page reads as ended whoever else has hidden it.
 */
export type PageState = 'pending' | 'live' | 'hidden' | 'ended';

/** a page's state from the columns the server reads (`OwnFundraiserListing`). */
export function pageState(status: 'pending' | 'live' | 'ended', hidden: boolean): PageState {
	if (status === 'ended') return 'ended';
	return hidden ? 'hidden' : status;
}

/** the status badge's words, and the badge-css classes of its tone. */
export function statusBadge(state: PageState): {
	readonly word: string;
	readonly className: string;
} {
	switch (state) {
		case 'live':
			return { word: 'Live', className: 'ds-badge ds-badge-success' };
		case 'hidden':
			return { word: 'Hidden', className: 'ds-badge ds-badge-warning' };
		case 'ended':
			return { word: 'Ended', className: 'ds-badge ds-badge-outline' };
		case 'pending':
			return { word: 'Draft', className: 'ds-badge ds-badge-neutral' };
	}
}

/** the status badge's words and tone on My gifts: colour only when waiting or wrong. */
export function giftStatusBadge(status: DonationStatus): {
	readonly word: string;
	readonly className: string;
} {
	const word = DONATION_STATUS_LABELS[status];
	switch (status) {
		case 'pending':
		case 'disputed':
			return { word, className: 'ds-badge ds-badge-warning' };
		case 'completed':
			return { word, className: 'ds-badge ds-badge-neutral' };
		case 'failed':
			return { word, className: 'ds-badge ds-badge-destructive' };
		case 'cancelled':
		case 'refunded':
		case 'partially_refunded':
			return { word, className: 'ds-badge ds-badge-outline' };
	}
}

const DAY = new Intl.DateTimeFormat('en-US', {
	month: 'short',
	day: 'numeric',
	year: 'numeric',
	timeZone: 'UTC'
});

const FULL_DAY = new Intl.DateTimeFormat('en-US', {
	month: 'long',
	day: 'numeric',
	year: 'numeric',
	timeZone: 'UTC'
});

/**
 * `Jan 6, 2026`: the day a page ended and the day one left unpublished is deleted, in UTC so the
 * server's render and the browser's agree.
 */
export const longDay = (iso: string): string => DAY.format(new Date(iso));

/** `Dec\u00A028,\u00A02026`: a date in a table cell, kept whole with no-break spaces. */
export const shortDay = (iso: string): string => longDay(iso).replaceAll(' ', '\u00A0');

/** `December 15, 2026`: a date as spoken in an `aria-label`. */
export const fullDay = (iso: string): string => FULL_DAY.format(new Date(iso));

export const RECURRING_NO_DATE = 'No date yet';
export const RECURRING_FAILED_LINE = 'Charges can start again if your payment method works.';
export const RECURRING_FAILED_HINT = 'Cancel to make sure they don’t.';

/** the status badge's words and tone on Recurring gifts: colour only when payments failed. */
export function recurringStatusBadge(status: RecurringPlanStatus): {
	readonly word: string;
	readonly className: string;
} {
	switch (status) {
		case 'active':
			return { word: 'Active', className: 'ds-badge ds-badge-neutral' };
		case 'lapsed':
			return { word: 'Payments failed', className: 'ds-badge ds-badge-destructive' };
		case 'cancelled':
			return { word: 'Cancelled', className: 'ds-badge ds-badge-outline' };
	}
}

const RECURRING_PERIOD = { monthly: 'month', yearly: 'year' } as const;

/** what a cancel stops on Recurring gifts, always naming what the gift supports. */
export function recurringCancelStops(
	amount: string,
	interval: 'monthly' | 'yearly',
	supportsName: string,
	nextDay: string | null
): string {
	return nextDay === null
		? `You won’t be charged ${amount} for ${supportsName} again.`
		: `You won’t be charged ${amount} for ${supportsName} on ${nextDay}, or any ${RECURRING_PERIOD[interval]} after.`;
}

/** the same, where payments failed and nothing is being charged right now. */
export function recurringCancelStopsLapsed(
	amount: string,
	interval: 'monthly' | 'yearly',
	supportsName: string
): string {
	return `Your ${amount} ${interval} charges for ${supportsName} won’t start again.`;
}

/** `41 gifts`, `1 gift`. */
export const giftCount = (gifts: number): string =>
	gifts === 1 ? '1 gift' : `${gifts.toLocaleString('en-US')} gifts`;
