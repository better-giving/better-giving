import type { ExpiryUnit } from '@better-giving/form/deposit';
import type { ContributionRefusal } from '@better-giving/form/machine';
import { PAYMENT_METHOD_LABELS, type PaymentMethod } from '@better-giving/form/v1';

// every donor-facing word this page states, and the whole of them.
//
// one file, so a wording is changed in one place and a screen cannot come to say two things about
// the same decision. nothing here reads the flow: a sentence that needed a predicate would be that
// predicate held twice, and `connect` in @better-giving/form/connect is where it is already held.
// what the builders below take is a figure, a name, or a decision already made, from whoever calls
// them.
//
// the same screens are drawn by packages/form/src/views.ts for the embedded element, and the words
// there are its own. that duplication is deliberate and bounded: the element's copy is a permanent
// contract on a stranger's page and this page's is not, so promoting the words to a form-package
// entry is a decision to make once, out loud, and not a refactor to slip in — and until it is made,
// a wording changed on one side is not changed on the other. what may not happen is a third copy:
// no sentence a donor reads belongs anywhere else under this directory.

/**
 * what each numbered step is called, in the order a donor is asked.
 *
 * one list for the three things that have to agree about it: the heading a step draws, what the
 * count says, and how many marks a head carries and what each is named for. the order is the
 * machine's own `NUMBERED_STEPS`, because the marks are drawn from `stepButtons` in the order that
 * list is projected in.
 */
export const STEP_HEADINGS = ['Your gift', 'Your details', 'Review'] as const;

/** how many numbered steps a donor is told there are, which is the length of the list above. */
export const STEP_COUNT = STEP_HEADINGS.length;

/** what a head's hidden count says, read only through the heading's description. */
export function stepCount(at: number): string {
	return `Step ${at} of ${STEP_COUNT}`;
}

/**
 * what a mark a donor may press is called.
 *
 * it names the screen and where that screen falls, because a mark is reached by tab from anywhere
 * on the step and a bare number tells a donor arriving on one out of context nothing.
 */
export function stepMark(heading: string, at: number): string {
	return `${heading}, step ${at} of ${STEP_COUNT}`;
}

// ── the amount step ──────────────────────────────────────────────────────────────────────────

export const HOW_OFTEN = 'How often';
export const HOW_MUCH = 'How much';
/** what the free entry is for, on the box itself and as its hidden label. */
export const AMOUNT = 'Amount';
/** the way past the presets, drawn as one of them. */
export const OTHER = 'Other';
export const PROGRAM = 'Program';
/** every step's Continue, in the word the first step's own copy holds (@better-giving/form/unit). */
export { CONTINUE } from '@better-giving/form/unit';

/** the mark the one optional decision on this card carries, so the convention is learnt once. */
export const OPTIONAL = '(optional)';

export const ADD_A_NOTE = 'Add a note ';
export const YOUR_NOTE = 'Your note';
/** what to do, never how to back out. worded as the element's (packages/form/src/views.ts, `noteMessage`). */
export const NOTE_PROBLEM = 'Enter a note';
/** the consent under the note, worded as the element's (packages/form/src/views.ts, `notePublicRow`). */
export function notePublicLabel(org: string): string {
	return `Show my note on ${org}’s page`;
}
export const NOTE_PUBLIC_HINT = 'It shows with your first name and last initial, like “Maya R.”';
/** the hint while "Show it as Anonymous" is ticked, worded as the element's (packages/form/src/views.ts, `notePublicHintAnonymous`). */
export function notePublicHintAnonymous(org: string): string {
	return `Your note shows on ${org}’s page as Anonymous.`;
}
export const NOTE_ANONYMOUS = 'Show it as Anonymous';

export const DEDICATE = 'Dedicate this gift ';
export const TRIBUTE_KIND_LABEL = 'How this gift is dedicated';
export const TRIBUTE_HONOREE_LABEL = 'Who this gift is for';
export const TRIBUTE_HONOREE_PLACEHOLDER = 'Their name';
/** worded as the element's (packages/form/src/views.ts, `tributeBox('tribute-honoree', …)`). */
export const TRIBUTE_HONOREE_PROBLEM = 'Enter their name';

/**
 * the notify press, in the two directions it goes.
 *
 * the same words either way and the sign is the whole of the difference, because what the press
 * does is add the pair or take it away. a minus sign rather than a hyphen: it is the arithmetic
 * glyph the plus is drawn to match.
 */
export const NOTIFY_SHUT = '+ Notify recipient';
export const NOTIFY_OPEN = '− Notify recipient';

export const NOTIFY_NAME_LABEL = 'Name of the person to tell';
export const NOTIFY_NAME_PLACEHOLDER = 'Name';
/**
 * short, because these two sit in half a card each. what to do, never how to back out. "a name",
 * not the honoree's "their name": both can show at once. worded as the element's
 * (packages/form/src/views.ts, `tributeBox('tribute-notify-name', …)`).
 */
export const NOTIFY_NAME_PROBLEM = 'Enter a name';
export const NOTIFY_EMAIL_LABEL = 'Email address of the person to tell';
export const NOTIFY_EMAIL_PLACEHOLDER = 'Email';
/**
 * an empty box is asked for an address; one holding something that is not an address is shown the
 * shape of one. worded as the element's (packages/form/src/views.ts,
 * `tributeBox('tribute-notify-email', …)`).
 */
export const NOTIFY_EMAIL_PROBLEM = 'Enter their email address';
export const NOTIFY_EMAIL_MALFORMED = 'Enter an email address like name@example.org';

/**
 * the bounds a gift is taken between, offered the way a tile is rather than stated the way a row is.
 *
 * `$5.00` here would claim a precision nobody set.
 */
export function amountProblem(offer: (minor: number) => string, min: number, max: number): string {
	return `Enter an amount between ${offer(min)} and ${offer(max)}`;
}

// a refusal is spoken on the card's region as the sentence the card shows, with no field name in
// front: every sentence is an imperative that names its own field, the same rule as the element's
// (the note above `PAYMENT_PROBLEM` in packages/form/src/views.ts).

// ── the details step ─────────────────────────────────────────────────────────────────────────

export const EMAIL = 'Email';
/** what the pair of name boxes is asked as, on the legend over them. */
export const YOUR_NAME = 'Your name';
export const FIRST_NAME = 'First name';
export const LAST_NAME = 'Last name';

/** one sentence per name for both rules it can break: an empty box and a box holding a space. */
export const FIRST_NAME_PROBLEM = 'Enter your first name';
export const LAST_NAME_PROBLEM = 'Enter your last name';
export const EMAIL_MISSING = 'Enter your email address';
export const EMAIL_MALFORMED = 'Enter an email address like name@example.org';

export function consentLabel(org: string): string {
	return `Allow ${org} to contact me`;
}

// ── the review step ──────────────────────────────────────────────────────────────────────────

export const PAYMENT_DETAILS = 'Payment details';

/** the header over the payment box, drawn only while the box lists a choice. */
export const PAYMENT_HEADING = 'Select payment method';

/**
 * the one thing a press on the review step can be refused for, in words.
 *
 * it names the decision rather than the box: the fields inside are the provider's, in a frame on
 * its own origin, and a donor who has not picked a rail has nothing to type into yet. stated once
 * because it travels two channels — the sentence on the card, and the live region where the caret
 * cannot land.
 */
export const PAYMENT_PROBLEM = 'Choose a payment method';

/**
 * the offer of a one-time gift, standing where the payment box was while no processor still up
 * takes the repeating gift chosen. it names that cadence so the offer reads as the change it is.
 */
export function oneTimeOffer(frequency: 'monthly' | 'yearly'): string {
	return `This gift cannot be made ${frequency} right now. You can make it a one-time gift instead.`;
}

export const MAKE_ONE_TIME = 'Make it one-time';

/** what is said once the offer is taken, as the caret moves to the payment box. */
export const MADE_ONE_TIME = 'This is now a one-time gift.';

/**
 * the words on the fee control, which are also its whole accessible name.
 *
 * the box sits inside a label holding these words, so the name is the label a donor reads rather
 * than a second string kept in step with it. it names the decision rather than the row — the row is
 * called `Processing fee` on every screen past the review step, where the decision has been made
 * and the line is an entry in the account.
 */
export const FEE_TOGGLE_LABEL = 'Cover the processing fee';
export const FEE_ROW_LABEL = 'Processing fee';

export const TOTAL_TODAY = 'Total today';

export function giftRow(frequencyLabel: string): string {
	return `${frequencyLabel} gift`;
}

export function donateLabel(total: string): string {
	return `Donate ${total}`;
}

/**
 * the line over the press that spends the money.
 *
 * an empty address keeps the line blank. when a receipt was promised the line is
 * `Receipt to ${email}`. otherwise it is `No email will be sent.` promised is
 * `config.receipts === true`, and absent is none (`receipts` on `FormConfig` in
 * @better-giving/form/v1).
 */
export function receiptTo(email: string, sendsReceipt: boolean): string {
	if (email === '') return '';
	return sendsReceipt ? `Receipt to ${email}` : 'No email will be sent.';
}

/**
 * what the fee decision does to the money, priced both ways round.
 *
 * neither sentence calls its figure "the fee", and that is the constraint on any rewording: the two
 * figures are different quantities — what covering costs the donor is the gross-up, what declining
 * costs the organisation is the deduction — so one noun over both reads as one price changing when
 * the switch moves, which is the one thing the switch does not do.
 */
export function feeCovered(org: string, added: string, gift: string): string {
	return `You add ${added} so ${org} receives the full ${gift}.`;
}

export function feeDeclinedUnpriced(org: string, gift: string): string {
	return `${org} pays the processing fee out of your ${gift}.`;
}

/** the unpriced reading where a contribution stands beside the gift, which pays its own share. */
export function feeDeclinedUnpricedWithContribution(
	org: string,
	gift: string,
	sponsor: string,
	contribution: string
): string {
	return `${org} pays the processing fee out of your ${gift}, and ${sponsor} its share out of your ${contribution} contribution.`;
}

export function feeDeclined(org: string, fee: string, net: string): string {
	return `${org} pays ${fee} out of your gift and receives ${net}.`;
}

/**
 * the covered reading where a contribution stands beside the gift: one switch covers the fee on
 * both, so the one figure added makes both whole.
 */
export function feeCoveredWithContribution(
	org: string,
	added: string,
	gift: string,
	sponsor: string,
	contribution: string
): string {
	return `You add ${added} so ${org} receives the full ${gift} and ${sponsor} the full ${contribution}.`;
}

/** what the declined fee leaves the sponsor of a contribution, said after the gift's own sentence. */
export function sponsorReceives(sponsor: string, net: string): string {
	return `${sponsor} receives ${net} of your contribution.`;
}

// ── the contribution to the sponsor ──────────────────────────────────────────────────────────
//
// the element's words for the same row (`contributionRow` in packages/form/src/views.ts), word for
// word. the sponsor's names are the served config's (`sponsor.legalName`, and `sponsorShortName` in
// @better-giving/form/connect), never written here.

/** the switch's words, which are its whole accessible name, as `FEE_TOGGLE_LABEL` is the fee's. */
export function contributeLabel(sponsor: string): string {
	return `Contribute to ${sponsor}`;
}

/** the row read as an entry in the account, past the review step. */
export function contributionEntry(sponsor: string): string {
	return `Contribution to ${sponsor}`;
}

/** the amount box's name, visually hidden: the switch's words beside it already say what it is. */
export const CONTRIBUTION_AMOUNT = 'Contribution amount';

export function contributionRecipient(sponsorLegalName: string, org: string): string {
	return `Goes to ${sponsorLegalName}, a 501(c)(3), which sends its receipt. Tax-deductible to the extent allowed by law. Your gift stays with ${org}.`;
}

/** the sentence under a refused box, which the region says too: the bound it is past, as a figure. */
export function contributionRefusal(refusal: ContributionRefusal, bound: string): string {
	return refusal === 'too_small'
		? `Contributions start at ${bound}.`
		: `Contributions can be up to ${bound}.`;
}

/** said before the total when the switch takes the row off, or leaving an empty box does. */
export const CONTRIBUTION_REMOVED = 'Contribution removed.';

/** said before the total when the switch puts the row back over an amount. */
export function contributionAdded(amount: string): string {
	return `Contribution of ${amount} added.`;
}

/**
 * the sentence a repeating gift owes the donor, or nothing at all for a one-off.
 *
 * stated on every screen that states a total, which is what the review step needs it for: a monthly
 * donor whose only sight of the figure is the Donate button has been told the amount and not the
 * commitment.
 */
export function recurringNote(figure: string, frequency: string): string {
	if (frequency === 'one_time') return '';
	return `Then ${figure} ${frequency === 'monthly' ? 'monthly' : 'yearly'} until you cancel.`;
}

// ── the takeovers ────────────────────────────────────────────────────────────────────────────

export const CHARGED_TODAY = 'Charged today';
export const TO_BE_CHARGED = 'To be charged';

export function payingBy(method: string): string {
	return `Paying by ${method}`;
}

export const MANDATE_LABEL = 'Payment authorization';

/** the correction screen. */
export const CORRECTION_HEADING = 'The total changed';
export function correctionAside(label: string, now: string, shown: string): string {
	return `${label} It is now ${now}, not ${shown}.`;
}
/** said before the correction's figures where the quote left the contribution out. */
export function contributionDropped(sponsor: string): string {
	return `The contribution to ${sponsor} can’t be taken right now.`;
}
export function giveLabel(total: string): string {
	return `Give ${total}`;
}
export const CHANGE_METHOD = 'Change payment method';

/** the mandate screen. */
export const MANDATE_HEADING = 'Authorize this payment';
export function authorizeLabel(total: string): string {
	return `Authorize ${total}`;
}
export function mandateNote(org: string, total: string): string {
	return `Pressing this authorizes ${org} to take ${total} from the account you entered.`;
}
export const USE_DIFFERENT_METHOD = 'Use a different payment method';

/**
 * who a donor on a given rail is waiting on, which is five answers rather than one per rail.
 *
 * the wallets are a card presented differently and wait on the same issuer; the two hosted-window
 * rails wait on the processor whose window opened, and there the word a donor read on the button is
 * the honest noun, so it is taken from `PAYMENT_METHOD_LABELS` rather than spelled a second time
 * here. a donor-advised fund's gift waits on the donor's own fund, which grants rather than charges
 * and which no label names — the fund is the donor's, not the processor's. a rail that is absent is
 * a cold return — this page was handed a payment token and nothing else — and it is a reading of its
 * own rather than a missing one: a sentence naming a rail the
 * flow never committed would be naming the wrong one on some of them. it arrives absent rather than
 * null because that is how `State` (@better-giving/form/connect) carries it, which is the one place
 * this page reads a rail from.
 *
 * total over `PaymentMethod`, so a rail added to the vocabulary is a compile error here rather than
 * a donor reading about a bank they never chose.
 */
type Waiting =
	| { readonly kind: 'bank' }
	| { readonly kind: 'issuer' }
	| { readonly kind: 'window'; readonly name: string }
	| { readonly kind: 'fund' }
	| { readonly kind: 'unknown' };

function waitingOn(method: PaymentMethod | undefined): Waiting {
	if (method === undefined) return { kind: 'unknown' };
	switch (method) {
		case 'ach':
			return { kind: 'bank' };
		case 'card':
		case 'apple_pay':
		case 'google_pay':
			return { kind: 'issuer' };
		case 'paypal':
		case 'venmo':
			return { kind: 'window', name: PAYMENT_METHOD_LABELS[method] };
		case 'daf':
			return { kind: 'fund' };
		// sent from the donor's own wallet, so no window or bank is waited on and none is named.
		case 'crypto':
			return { kind: 'unknown' };
		// sent later by the donor's broker or custodian, and nothing on this page waits on either.
		case 'stock':
		case 'ira_qcd':
			return { kind: 'unknown' };
	}
}

/**
 * the redirect screen.
 *
 * the body is the same promise on every rail — keep this window open — because it is true wherever
 * the donor was sent, and the heading is not: a donor who pressed PayPal is in a window PayPal
 * opened rather than at a bank, and telling them to continue at one names a place they are not.
 */
export function redirectingHeading(method: PaymentMethod | undefined): string {
	const waiting = waitingOn(method);
	switch (waiting.kind) {
		case 'bank':
			return 'Continue at your bank';
		case 'issuer':
			return 'Continue with your card issuer';
		case 'window':
			return `Continue in ${waiting.name}`;
		case 'fund':
			return 'Continue in your fund’s window';
		case 'unknown':
			return 'Continue with this payment';
	}
}

export function redirectingBody(method: PaymentMethod | undefined): string {
	const keepOpen = 'Keep this window open until you are sent back.';
	const waiting = waitingOn(method);
	switch (waiting.kind) {
		case 'bank':
			return `Your bank is checking this payment. ${keepOpen}`;
		case 'issuer':
			return `Your card issuer is checking this payment. ${keepOpen}`;
		case 'window':
			return `${waiting.name} is checking this payment. ${keepOpen}`;
		case 'fund':
			return `Your fund is checking this gift. ${keepOpen}`;
		case 'unknown':
			return `This payment is being checked. ${keepOpen}`;
	}
}

/**
 * the settling screen.
 *
 * the four-to-five-business-days sentence is the bank rail's alone and may not be said on another:
 * it is true of an ACH debit and of nothing else, and a donor told it about a PayPal gift has been
 * given a date the deployment cannot keep. what every rail's version does say is that the money has
 * not landed yet, which is the whole reason this screen is not the thank-you.
 */
export const PROCESSING_HEADING = 'Your gift is on its way';

export function processingNote(method: PaymentMethod | undefined): string {
	switch (waitingOn(method).kind) {
		case 'bank':
			return 'This transfer has not settled yet.';
		case 'fund':
			return 'Your fund has not paid this grant yet.';
		default:
			return 'This payment has not settled yet.';
	}
}

/** what the settling screen's total is called: a fund grants a gift, and every other rail charges one. */
export function processingTotalLabel(method: PaymentMethod | undefined): string {
	return waitingOn(method).kind === 'fund' ? 'Grant requested' : TO_BE_CHARGED;
}

export function processingBody(org: string, method: PaymentMethod | undefined): string {
	const told = `${org} has been told your gift is coming.`;
	const waiting = waitingOn(method);
	switch (waiting.kind) {
		case 'bank':
			return `Bank transfers usually take 4 to 5 business days to settle. ${told}`;
		case 'window':
			return `${waiting.name} has your approval and the payment has not finished clearing. ${told}`;
		case 'fund':
			return `Your fund has your grant request and pays ${org} directly. ${told}`;
		case 'issuer':
		case 'unknown':
			return `This payment has not finished clearing. ${told}`;
	}
}

/**
 * the ending that claims nothing.
 *
 * weaker than the thank-you on purpose: nothing here knows the charge landed, so nothing here says
 * a receipt is on its way, and the heading is weaker for the same reason — "Thank you" over an
 * outcome nobody read is a completion the donor is entitled to believe.
 */
export const INDETERMINATE_HEADING = 'Still confirming your gift';
export function indeterminateBody(org: string, method: PaymentMethod | undefined): string {
	const rest = `${org} will email you when it goes through. Nothing here will charge you a second time.`;
	const waiting = waitingOn(method);
	switch (waiting.kind) {
		case 'bank':
			return `Your gift has been sent to your bank for confirmation. ${rest}`;
		case 'issuer':
			return `Your gift has been sent to your card issuer for confirmation. ${rest}`;
		case 'window':
			return `Your gift has been sent to ${waiting.name} for confirmation. ${rest}`;
		case 'fund':
			return `Your gift has been sent to your fund for approval. ${rest}`;
		case 'unknown':
			return `Your gift has been sent for confirmation. ${rest}`;
	}
}
export const INDETERMINATE_ANNOUNCE = 'Your gift has been sent for confirmation.';

/** the microdeposit screens. */
export const VERIFY_HEADING = 'Check your bank account';
export const VERIFY_NOTE = 'Nothing has been charged yet.';
export function verifyBody(org: string): string {
	return `Two small deposits are on their way to your account. They usually arrive in 1 to 2 business days. Enter the amounts using the link in the email from ${org} to finish your gift.`;
}
/**
 * stated as a date, never as a window, and the date is the server's.
 *
 * a donor may read this page days after it was painted, and "within 10 days" names nothing they can
 * check by then.
 */
export function verifyDeadline(date: string): string {
	return `Verify by ${date}. After that this gift is cancelled and you would need to start over.`;
}
export const EXPIRED_HEADING = 'This gift needs to be started again';
export const EXPIRED_BODY =
	'The window for verifying your bank account has closed, so your bank needs the payment details again. Nothing was charged.';
export const START_AGAIN = 'Start again';

/** the address screen, where a crypto gift is sent from the donor's own wallet. */
export const SEND_HEADING = 'Send your gift';
/**
 * both dangers of a crypto send, in the one caution the network row holds: the chain the gift goes
 * out on, and — where the payment carries a memo — the string that is the whole of how it is matched
 * to this donor.
 *
 * the memo half is keyed off the payment carrying one rather than off the coin requiring one: what
 * the donor has to include is what the quote handed over, and a coin that names no rule can still
 * come back with a memo on it.
 */
export function networkWarning(org: string, carriesMemo: boolean): string {
	const network = `Send on this network only, or your gift may not reach ${org}.`;
	return carriesMemo ? `${network} Include the memo, or it cannot be matched to you.` : network;
}
/**
 * the one sentence the address screen is for, as the runs of words between the values set into it.
 *
 * the spaces are the sentence's own: each run is read straight up against the figure, the address or
 * the memo beside it, and the block sets no space of its own between them (`instruction` in
 * @better-giving/form/deposit).
 */
export const SEND_INSTRUCTION = {
	lead: 'Send ',
	toAddress: ' to this address ',
	andMemo: ' and include memo '
} as const;
/**
 * how long the address has left, which is the one thing on this screen stated as a duration.
 *
 * unlike `verifyDeadline` above, and the difference is what a donor does with it: a verification is
 * a date they plan against, and a send is a thing they do now, so an hour they would have to convert
 * out of the card's zone is an hour they cannot act on. which figure and which unit is the block's
 * (`expiry` in @better-giving/form/deposit), which also keeps the moment itself on the line.
 *
 * short units, because the line stands over the code at the card's small step and a spelled-out
 * `minutes` is the longest thing on it. the two abbreviations take no plural, which is what makes
 * them read as units rather than as clipped words; `day` is spelled, so it takes one.
 */
export function expiresIn(left: number, unit: ExpiryUnit): string {
	if (unit === 'day') return `Expires in ${left} day${left === 1 ? '' : 's'}`;
	return `Expires in ${left} ${unit === 'hour' ? 'hr' : 'min'}`;
}
export function detailsSentTo(email: string): string {
	return `Also sent to ${email}.`;
}
export const WAITING_FOR_GIFT = 'Waiting for your gift';

/** the address screen once its send-by has passed on this device, with the reading still going. */
export const CHECKING_HEADING = 'Checking for your gift';
export function checkingBody(closedAt: string): string {
	return `The address for this gift closed on ${closedAt}. If you sent your gift before then, this page changes when it arrives.`;
}

/** no email is sent when an address closes, so this sentence is the donor's only notice of it. */
export const DEPOSIT_EXPIRED_BODY =
	'The address for this gift closed before anything arrived. Do not send to it now.';

/** the thank-you. */
export const SUCCESS_HEADING = 'Thank you';
export function successBody(org: string, sendsReceipt: boolean): string {
	const held = `${org} has your gift.`;
	return sendsReceipt ? `A receipt is on its way to your email. ${held}` : held;
}
export const SUCCESS_ANNOUNCE = 'Your gift went through.';
/** the thank-you on a crypto gift, which names no figure: the card does not hold what arrived. */
export function arrivedBody(org: string, sendsReceipt: boolean): string {
	const held = `${org} has your gift.`;
	return sendsReceipt
		? `Your gift arrived. A receipt is on its way to your email. ${held}`
		: `Your gift arrived. ${held}`;
}
export const ARRIVED_ANNOUNCE = 'Your gift arrived.';
/** the label names its destination, because a bare "back" beside a charged figure reads as undoing it. */
export const BACK_TO_START = 'Back to start';

/** the thank-you's employer ask, as packages/form/src/views.ts words it for the element. */
export const EMPLOYER_ASK_HEADING = 'Does your employer match gifts?';
export const EMPLOYER_ASK_HINT =
	'Many do. Tell us where you work and we’ll email you what their form asks for.';
export const EMPLOYER_LABEL = 'Employer (if they match gifts)';
export const EMPLOYER_SEND = 'Send me the details';
export const EMPLOYER_SKIP = 'Skip';
/** said over the open ask, and in the region, while a refused write stands. */
export const EMPLOYER_REFUSAL = 'Your employer was not saved. Try again, or skip this.';
/** in its place where the write was called off unanswered, so may have been saved after all. */
export const EMPLOYER_UNCONFIRMED =
	'We couldn’t confirm your employer was saved. Try again, or skip this.';
export const EMPLOYER_SENT_HEADING = 'Details sent';
/** names the address the details went to and never the employer, which the donor typed for the deployment alone. */
export function employerSentBody(email: string): string {
	return `We’ve emailed what you need to ask your employer to match your gift to ${email}. They are also on your gift page.`;
}
export const EMPLOYER_SKIPPED_HEADING = 'Employer matching';
export const EMPLOYER_SKIPPED_BODY =
	'If your employer matches gifts, what you need to ask for it is on your gift page. The link is in your receipt.';
export const OPEN_GIFT_PAGE = 'Open your gift page';

/** the failure. */
export const FAILED_HEADING = 'This gift was not completed';
export const TRY_AGAIN = 'Try again';

/** the resume: a donor back from wherever they authorized, on a page that does not yet know the outcome. */
export const RESUMING_HEADING = 'Finishing your gift';
export const RESUMING_BODY =
	'We are checking what happened with your payment. This takes a moment.';

/** the wait after Give on the correction or Authorize on the mandate, which the caret lands on. */
export const CONFIRMING_HEADING = 'Confirming your gift…';
export const CONFIRMING_BODY = 'We are confirming your payment. Please do not close this page.';

/**
 * what a busy flow says out loud, and it is not one sentence.
 *
 * the press on the review step spans a mint and a charge, and the two are different news to a donor
 * who cannot see the spinner: one is a form being submitted and the other is money moving.
 */
export const WORKING = 'Working on your gift.';
export function confirming(method: PaymentMethod | undefined): string {
	const waiting = waitingOn(method);
	switch (waiting.kind) {
		case 'bank':
			return 'Confirming your gift with your bank.';
		case 'issuer':
			return 'Confirming your gift with your card issuer.';
		case 'window':
			return `Confirming your gift with ${waiting.name}.`;
		case 'fund':
			return 'Confirming your gift with your fund.';
		case 'unknown':
			return 'Confirming your gift.';
	}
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
	// a name often ends in a mark that already closes the sentence ("Inc.", "Hope Now!").
	const stop = /[.!?]$/.test(orgName) ? '' : '.';
	return `Gifts to it are closed, or the link isn’t right. You can still give to ${orgName}${stop}`;
}
export const PROGRAM_CLOSED_ACTION = 'Go to the donate page';
/**
 * the card's word on a program page whose program closed after the page was drawn, the sentence
 * read as `before`, `link`, `after` with `link` drawn as a link to the donate page.
 */
export const PROGRAM_STOPPED = {
	before: 'This program stopped taking gifts. You can still give on the ',
	link: 'donate page',
	after: '.'
} as const;

// ── the gift page ────────────────────────────────────────────────────────────────────────────
//
// /gift/{token}: one donor's page for one gift ($lib/donate/gift-page.tsx). `org` is the
// organisation's display name; the filing rows carry its legal name.

export const GIFT_HEADING = 'Your gift';
export function giftSummary(amount: string, day: string): string {
	return `${amount} on ${day}`;
}
export const GIFT_REFUNDED_BADGE = 'Refunded';
export const GIFT_REFUNDED_TITLE = 'This gift was refunded';
export function giftRefundedBody(org: string, day: string): string {
	return `${org} refunded this gift on ${day}. Don’t submit it to an employer for matching.`;
}
/** the one thing a donor is told of a void: never the reason, which is staff's. */
export const GIFT_CLOSED_TITLE = 'This match request is closed';
export function giftClosedBody(org: string): string {
	return `${org} closed it, so there is nothing more to file. Your receipt is unchanged.`;
}

export const FILING_HEADING = 'Details to ask your employer to match';
export function filingHint(org: string): string {
	return `Your employer’s giving portal asks for these. ${org} is the nonprofit you file for.`;
}
/** the rows' labels, in the order `filingDetailsText` in $lib/server/matching/views.ts copies them. */
export const FILING_LABELS = {
	nonprofit: 'Nonprofit',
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
export const EMPLOYER_HINT =
	'Optional. Name them and we’ll email these details to you, and remind you once.';
export const SAVE_EMPLOYER = 'Save employer';
/**
 * under the box over a blank Save here and a blank Send on the thank-you, the sentence the gift
 * page's action refuses a blank box with (`EMPLOYER_BLANK` in src/routes/gift.$token.tsx) and the
 * element says (`EMPLOYER_REFUSAL` in packages/form/src/views.ts).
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

// a stock or IRA (QCD) pledge, as packages/form/src/views.ts and pledge-screen.ts word it for the
// element: the IRA (QCD) option on the review step, and the pending screen and the thank-you a saved
// pledge is shown on.

export const CUSTODIAN_LABEL = 'Custodian';
/** under the box over a Continue with no custodian, and over a custodian the endpoint refused. */
export const CUSTODIAN_PROBLEM = 'Enter your IRA custodian’s name';

/**
 * a benefits panel's words, word for word as the PM and legal approved them and as `BENEFITS` in
 * packages/form/src/pledge-screen.ts states them: a claim changes only with their approval, and
 * neither panel states a figure.
 */
export type Benefits = { readonly title: string; readonly body: string; readonly fine: string };
export const STOCK_BENEFITS: Benefits = {
	title: 'Benefits of donating appreciated stock',
	body: 'If you itemize and give shares you have held for more than a year, you may be able to deduct their market value on the day of the gift, and you generally avoid the capital gains tax you would owe if you sold them. Deduction limits apply.',
	fine: 'This is general information, not tax advice. Talk to your tax adviser about your own situation.'
};
export const IRA_BENEFITS: Benefits = {
	title: 'Benefits of giving from an IRA',
	body: 'If you are 70½ or older, you can give up to the IRS yearly limit from your traditional IRA. Your IRA custodian must pay us directly, not you and not a donor-advised fund. It can count toward any required minimum distribution and isn’t added to your taxable income (you can’t also deduct it).',
	fine: 'This is general information, not tax advice. Talk to your tax adviser or IRA custodian about your own situation.'
};

export const STOCK_PENDING_HEADING = 'Your stock gift is pending';
export const STOCK_PENDING_BODY =
	'Ask your broker to transfer these shares using the details below. Your gift counts when they arrive.';
export const STOCK_TOLD = 'I’ve contacted my broker';
export const IRA_PENDING_HEADING = 'Your IRA (QCD) gift is pending';
export const IRA_PENDING_BODY =
	'Ask your custodian to send this gift using the details below. Your gift counts when it arrives.';
export const IRA_TOLD = 'I’ve asked my custodian';
export const EMAIL_INSTRUCTIONS = 'Email these instructions';
export const TOLD_REFUSED_TITLE = 'We couldn’t tell the organization';
export const TOLD_REFUSED_BODY = 'Your gift is saved. Check your connection and try again.';
/** the refusal's body where the endpoint held no pledge under its id, so the gift is not saved. */
export const TOLD_LOST_BODY =
	'We couldn’t find your gift. Press Try again to save it again under a new reference.';
export const RESAVED_TITLE = 'We saved your gift again';
export function resavedBody(reference: string): string {
	return `Your new reference is ${reference}. Use it for your transfer.`;
}
export const TOLD_TITLE = 'We’ve told the organization';
/**
 * the receipt goes to the pledge's own address once staff mark the gift received. a blank address
 * promises no receipt, and the body is the arrival sentence alone (`pledgedScreen` in
 * packages/form/src/views.ts).
 */
export function toldBody(stock: boolean, receiptTo: string): string {
	const counts = `Your gift counts when ${stock ? 'the shares arrive' : 'it arrives'}.`;
	const address = receiptTo.trim();
	return address === '' ? counts : `${counts} We’ll email a receipt to ${address} then.`;
}
export const DONE = 'Done';

/** each row's label on a pledge's lists (./pledge.ts). */
export const PLEDGE_LABELS = {
	shares: 'Shares',
	ticker: 'Ticker',
	amount: 'Amount',
	custodian: 'Custodian',
	deliverTo: 'Deliver to',
	dtcNumber: 'DTC number',
	accountNumber: 'Account number',
	accountName: 'Account name',
	payeeName: 'Payee name',
	ein: 'EIN',
	mailingAddress: 'Mailing address',
	reference: 'Reference'
} as const;
/** what a row's Copy is named for (`Copy {noun}`), on a value a donor hands on. */
export function copyNamed(noun: string): string {
	return `Copy ${noun}`;
}
/** said on the card's region as a Copy reports, in the address screen's two sentences. */
export function pledgeCopied(noun: string): string {
	return `${capitalised(noun)} copied.`;
}
export function pledgeNotCopied(noun: string): string {
	return `${capitalised(noun)} not copied. It is selected so you can copy it.`;
}
function capitalised(noun: string): string {
	return `${noun.charAt(0).toUpperCase()}${noun.slice(1)}`;
}
/** the emailed instructions' subject. */
export function instructionsSubject(stock: boolean, org: string, reference: string): string {
	return `${stock ? 'Stock' : 'IRA (QCD)'} gift to ${org}, reference ${reference}`;
}
