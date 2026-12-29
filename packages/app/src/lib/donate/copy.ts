// every donor-facing word the donor pages state around the gift form, and the whole of them.
//
// one file, so a wording is changed in one place and a screen cannot come to say two things about
// the same decision. the gift form itself is the `<bg-donate-form>` element, and its words are its
// own (packages/form/src/views.ts): no sentence the form states belongs under this directory. the
// labels of the gift's amount, and its wording after refunds, are read from
// @better-giving/emails/gift-amount by ./gift-page.tsx.

import { FREQUENCY_LABELS } from '@better-giving/form/v1';
import type { RecurringInterval } from '../server/db/schema';

// ── the page ─────────────────────────────────────────────────────────────────────────────────

/**
 * what a donor gets where `/` or a campaign's address takes no gift: an address no published
 * campaign answers, or a page whose served config refuses.
 *
 * a sentence rather than a bare status, because the reader is a person holding a link that did not
 * work rather than an agent reading a body. it names no form id and no deployment: an address that
 * was turned down says nothing back about what would have been accepted.
 */
export const NO_FORM = 'This page is not taking gifts right now.';

/** what a screen reader reads where Donate in the site nav lands, over the gift form. */
export const GIFT_FORM_LANDING = 'Gift form';

/** what a screen reader reads in the gift form's box until the form arrives (./donate-form.tsx). */
export const GIFT_FORM_LOADING = 'Loading the gift form';

/** an ended campaign's heading, at its address and in the tab. */
export function campaignEnded(name: string): string {
	return `Ended: ${name}`;
}

/** an ended campaign's notice heading inside its full page, naming the closing day when known. */
export function campaignEndedOn(day: string | null): string {
	return day === null ? 'This campaign has ended' : `This campaign ended on ${day}`;
}

/** the ended screen's one line, which says what neither the heading nor the way on says. */
export const CAMPAIGN_ENDED_THANKS = 'Thank you to everyone who gave.';

/** the way on from an ended campaign to the Donation page, naming the organisation where set. */
export function donateTo(orgName: string | null): string {
	const trimmed = orgName?.trim();
	return trimmed ? `Donate to ${trimmed}` : 'Donate';
}

/** the heading over what `/` lists beside its own gift, and what its Show all counts. */
export const WAYS_TO_HELP = 'Ways to help';
export const WAYS_NOUN = 'ways to help';

// ── the program page ─────────────────────────────────────────────────────────────────────────
//
// one program's public page ($lib/donate/program-page.tsx), and the screen an archived or unknown
// program gets in its place, which names no program.

export const PROGRAM_EYEBROW = 'Program';
export function giveToProgram(name: string): string {
	return `Give to ${name}`;
}
/** over the campaigns that give to the program. */
export function programCampaigns(count: number): string {
	return count === 1 ? 'Campaign' : 'Campaigns';
}
export const CAMPAIGNS_NOUN = 'campaigns';
export const PROGRAM_CLOSED_TITLE = 'This program isn’t taking gifts';
export function programClosedBody(orgName: string): string {
	// a name often ends in a mark that already closes the sentence ("Inc.", "Hope Now!").
	const stop = /[.!?]$/.test(orgName) ? '' : '.';
	return `Gifts to it are closed, or the link isn’t right. You can still give to ${orgName}${stop}`;
}
export const PROGRAM_CLOSED_ACTION = 'Go to the donate page';

// ── the gift page ────────────────────────────────────────────────────────────────────────────
//
// /gift/{token}: one donor's page for one gift ($lib/donate/gift-page.tsx). `org` is the
// organisation's display name; the filing rows carry its legal name.

export const GIFT_HEADING = 'Your gift';
export function giftSummary(amount: string, day: string): string {
	return `${amount} on ${day}`;
}
export const GIFT_REFUNDED_BADGE = 'Refunded';
export function giftRefundedTitle(day: string): string {
	return `Refunded on ${day}`;
}
export const GIFT_REFUNDED_BODY = 'Don’t submit this gift to an employer for matching.';
/** the one thing a donor is told of a void: never the reason, which is staff's. */
export const GIFT_CLOSED_TITLE = 'This match request is closed';
export const GIFT_CLOSED_BODY = 'There is nothing more to file. Your receipt is unchanged.';

export const FILING_HEADING = 'Details to ask your employer to match';
export function filingHint(org: string): string {
	return `Your employer’s giving portal asks for these. ${org} is the nonprofit you file\u00a0for.`;
}
/**
 * the rows' labels but the amount's, which `giftAmountRows` in @better-giving/emails/gift-amount
 * gives, in the order `filingDetailsText` in $lib/server/matching/views.ts copies them.
 */
export const FILING_LABELS = {
	nonprofit: 'Nonprofit',
	ein: 'EIN',
	mailingAddress: 'Mailing address',
	date: 'Gift date',
	receipt: 'Receipt'
} as const;
export function receiptEmailed(email: string, day: string): string {
	return `Emailed to ${email} on ${day}`;
}
export function receiptSent(day: string): string {
	return `Sent on ${day}`;
}
export const COPY_DETAILS = 'Copy details';
export const DETAILS_COPIED = 'Copied';
export const DETAILS_NOT_COPIED = 'Couldn’t copy';

export const EMPLOYER_HEADING = 'Your employer';
/** the employer box's label, the one the element's thank-you draws (packages/form/src/views.ts). */
export const EMPLOYER_LABEL = 'Employer';
export const EMPLOYER_HINT =
	'Optional. Name them and we’ll email these details to you, and remind you once.';
export const SAVE_EMPLOYER = 'Save employer';
/**
 * under the box over a blank Save here, the sentence the gift page's action refuses a blank box
 * with (`EMPLOYER_BLANK` in src/routes/gift.$token.tsx) and the element says (`EMPLOYER_REFUSAL`
 * in packages/form/src/views.ts).
 */
export const EMPLOYER_BLANK = 'Enter your employer’s name.';
export const CHANGE_EMPLOYER = 'Change';
/** its accessible name, the visible word first. */
export const CHANGE_EMPLOYER_NAME = 'Change your employer';
export const CANCEL_EMPLOYER = 'Cancel';
/** said with the employer's row when a save lands on it, the same name or a new one. */
export const EMPLOYER_SAVED = 'Saved.';
/** `remindOn` is null once the reminder is no longer coming: it went, or the gift was marked filed. */
export function employerEmailed(sentOn: string, remindOn: string | null): string {
	const emailed = `We emailed the details on ${sentOn}.`;
	return remindOn === null
		? emailed
		: `${emailed} We’ll remind you once, on ${remindOn}, if you haven’t marked it filed.`;
}

export const FILED_HEADING = 'Filed it?';
export function filedHint(org: string): string {
	return `Tell ${org} once you’ve submitted the details to your employer.`;
}
export const MARK_FILED = 'I’ve filed it';
export function markedFiled(day: string): string {
	return `You marked this filed on ${day}.`;
}
export function orgCanSee(org: string): string {
	return `${org} can see it.`;
}
/** the matched row; a match staff recorded with no employer named reads as the donor's employer. */
export function matchArrived(employer: string | null, day: string): string {
	return `${employer ?? 'Your employer'}’s match arrived on ${day}. Thank you.`;
}

// a repeating gift, on the page of any of its charges: `interval` is the word a sentence says, and
// `amount` what each charge takes.

const PERIOD = { monthly: 'month', yearly: 'year' } as const satisfies Record<
	RecurringInterval,
	string
>;
export function commitmentHeading(interval: RecurringInterval): string {
	return `${FREQUENCY_LABELS[interval]} gift`;
}
export const COMMITMENT_AMOUNT = 'Amount';
export const COMMITMENT_NEXT_CHARGE = 'Next charge';

/** the page's button and the one in the question it asks. */
export function cancelCommitment(interval: RecurringInterval): string {
	return `Cancel ${interval} gift`;
}
export function keepCommitment(interval: RecurringInterval): string {
	return `Keep ${interval} gift`;
}
export function cancelQuestion(interval: RecurringInterval): string {
	return `Cancel your ${interval} gift?`;
}
/** what a cancel stops; `nextDay` is `null` where no charge day still to come is known. */
export function cancelStops(
	amount: string,
	interval: RecurringInterval,
	nextDay: string | null
): string {
	return nextDay === null
		? `You won’t be charged ${amount} again.`
		: `You won’t be charged ${amount} on ${nextDay}, or any ${PERIOD[interval]}\u00a0after.`;
}
/** the same, where payments failed and nothing is being charged now. */
export function cancelStopsLapsed(amount: string, interval: RecurringInterval): string {
	return `Your ${amount} ${interval} charges won’t start again.`;
}
export const CANCEL_KEEPS_PAST = 'Charges already made stay as they are.';
export const CANCEL_IS_FINAL = 'You can’t restart it, only give again.';

export const CANCEL_UNREACHED = 'Couldn’t reach the payment company.';
export function cancelFailed(interval: RecurringInterval): string {
	return `Couldn’t cancel your ${interval} gift.`;
}
/** never that it is still running: a cancel whose answer was lost may have landed. */
export function cancelAgain(interval: RecurringInterval): string {
	return `Your ${interval} gift may not be cancelled yet. Try\u00a0again.`;
}
export function cancelAskOrg(org: string): string {
	return `Ask ${org} to cancel it.`;
}

export function commitmentCancelledTitle(interval: RecurringInterval): string {
	return `${FREQUENCY_LABELS[interval]} gift cancelled`;
}
export const COMMITMENT_CANCELLED_BODY = 'Nothing more will be charged.';
export function commitmentLapsedTitle(interval: RecurringInterval): string {
	return `Your ${interval} gift stopped because payments failed`;
}
export function commitmentLapsedBody(amount: string): readonly string[] {
	return [
		`The ${amount} charges can start again if your payment method works.`,
		'Cancel to make sure they don’t.'
	];
}
