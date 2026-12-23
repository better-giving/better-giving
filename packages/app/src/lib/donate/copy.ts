// every donor-facing word the donor pages state around the gift form, and the whole of them.
//
// one file, so a wording is changed in one place and a screen cannot come to say two things about
// the same decision. the gift form itself is the `<bg-donate-form>` element, and its words are its
// own (packages/form/src/views.ts): no sentence the form states belongs under this directory. two
// more are the match email's too, and ./gift-page.tsx reads them from @better-giving/emails: an
// amount after refunds, and the card for an employer mailing a check.

/**
 * a name closing a sentence, whose own last mark may already close it ("Inc.", "Hope Now!"). the
 * match emails keep their own (packages/emails/src/templates/match-sponsor.ts): read from there,
 * every donor page would load the emails.
 */
function closing(name: string): string {
	return /[.!?]$/.test(name) ? name : `${name}.`;
}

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

/** what a screen reader reads in the gift form's box until the form arrives (./donate-form.tsx). */
export const GIFT_FORM_LOADING = 'Loading the gift form';

/** an ended campaign's heading, at its address and in the tab. */
export function campaignEnded(name: string): string {
	return `Ended: ${name}`;
}

/** the ended screen's one line, which says what neither the heading nor the way on says. */
export const CAMPAIGN_ENDED_THANKS = 'Thank you to everyone who gave.';

/** the way on from an ended campaign to the Donation page, naming the organisation where set. */
export function donateTo(orgName: string | null): string {
	return orgName === null ? 'Donate' : `Donate to ${orgName}`;
}

// ── the program page ─────────────────────────────────────────────────────────────────────────
//
// one program's public page ($lib/donate/program-page.tsx), and the screen an archived or unknown
// program gets in its place, which names no program.

export const PROGRAM_EYEBROW = 'Program';
export const PROGRAM_OF = 'A program of';
export const PROGRAM_EIN = 'EIN';
export function giveToProgram(name: string): string {
	return `Give to ${name}`;
}
export const PROGRAM_SHARE_HEADING = 'Share this program';
export const PROGRAM_CLOSED_TITLE = 'This program isn’t taking gifts';
export function programClosedBody(orgName: string): string {
	return `Gifts to it are closed, or the link isn’t right. You can still give to ${closing(orgName)}`;
}
export const PROGRAM_CLOSED_ACTION = 'Go to the donate page';

// ── the gift page ────────────────────────────────────────────────────────────────────────────
//
// /gift/{token}: one donor's page for one gift ($lib/donate/gift-page.tsx). `org` is the
// organisation's display name; the filing rows carry the legal name of whoever received the gift.

export const GIFT_HEADING = 'Your gift';
export function giftSummary(amount: string, day: string): string {
	return `${amount} on ${day}`;
}
export const GIFT_REFUNDED_BADGE = 'Refunded';
/**
 * names no actor: where gifts are made to a fiscal sponsor (`Sponsor` in
 * packages/form/src/v1.ts), the sponsor holds the money and refunds it, not the organisation.
 */
export function giftRefundedTitle(day: string): string {
	return `Refunded on ${day}`;
}
export const GIFT_REFUNDED_BODY = 'Don’t submit this gift to an employer for matching.';
/** the one thing a donor is told of a void: never the reason, which is staff's. */
export const GIFT_CLOSED_TITLE = 'This match request is closed';
/** says nothing of where the gift went, only that nothing is left to file and the receipt stands. */
export const GIFT_CLOSED_BODY = 'There is nothing more to file. Your receipt is unchanged.';

export const FILING_HEADING = 'Details to ask your employer to match';
export function filingHint(org: string): string {
	return `Your employer’s giving portal asks for these. ${org} is the nonprofit you file for.`;
}
/** the same on a gift a fiscal sponsor received, by its short name. */
export function sponsoredFilingHint(sponsor: string): string {
	return `Your employer’s giving portal asks for these. ${sponsor} is the 501(c)(3) that received your gift.`;
}
/** under the rows on a sponsored gift: where the gift went, and where a match goes. */
export function sponsoredFilingNote(sponsor: string, org: string): string {
	return `${sponsor} granted your gift on to ${org}, and a match works the same way: your employer pays ${sponsor}, which forwards it on to ${closing(org)}`;
}
/** the rows' labels, in the order `filingDetailsText` in $lib/server/matching/views.ts copies them. */
export const FILING_LABELS = {
	nonprofit: 'Nonprofit',
	/** in the nonprofit's place on a sponsored gift. */
	recipient: 'Recipient legal name',
	ein: 'EIN',
	mailingAddress: 'Mailing address',
	amount: 'Gift amount',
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
/** the employer box's label, as packages/form/src/views.ts words it on the element's thank-you. */
export const EMPLOYER_LABEL = 'Employer (if they match gifts)';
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
