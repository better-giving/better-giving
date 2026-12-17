import { IDENTITY_FOLD } from '@better-giving/operator/setup-folds';
import { adminAlert, type EmailTemplate } from '@better-giving/emails';
import { renderEmail } from '@better-giving/emails/render';
import { listJoinedMemberEmails } from '../auth/members';
import type { Db } from '../db/client';
import type { EmailProvider, SendResult } from './provider';

// the one way this app tells an operator something, and the addresses it goes to.
//
// a module of its own, beside the port, because the money path and the books both send through
// it: ../donations/ reaches ../accounting/ through ../books/writes.ts, so a sender living in either
// would make the two import each other (../accounting/no-donations-imports.spec.ts).
// ../donations/delivery.ts re-exports `alert` and `MailDeps` for the modules under it; every other
// caller imports from here.

/**
 * the part of `SettleDeps` (../donations/delivery.ts) that reads the database and sends mail — all
 * a receipt or an alert needs, so a gift no processor took (../donations/record-in-hand.ts) can be
 * receipted without a `PaymentProvider`.
 */
export type MailDeps = { readonly db: Db; readonly email: EmailProvider };

function logError(...args: unknown[]): void {
	try {
		console.error(...args);
	} catch {
		// nothing to report it to, and nothing on this path may throw.
	}
}

/**
 * one operational alert, to every joined member on this site.
 *
 * silent where no member has joined yet, because there is nobody to send it to. the sentence still
 * reaches the logs either way, which is the floor: an alert on a site with no members must not
 * become an exception on the money path.
 */
export async function alert(deps: MailDeps, input: adminAlert.AdminAlertData): Promise<void> {
	logError(`${input.headline}:`, JSON.stringify(input.facts));

	const sent = await mailOperator(deps, adminAlert.template(input));
	if (sent !== 'no_address' && !sent.ok) {
		logError('operator alert email did not send:', sent.reason, sent.detail);
	}
}

// an alert goes to every joined member, and only the deployer can open Settings (`STAFF_USER_ID`,
// AGENTS.md → Boundaries), so each action that starts there says who a member asks.

/** an alert's action where only the organisation's saved details fix what went wrong. */
export const FILL_IN_ORG_DETAILS =
	`In Settings, fill in what’s missing under ${IDENTITY_FOLD}. If you can’t open Settings, ask ` +
	'whoever set up this site to fill it in.';

/** an alert's action where an email did not send. */
export const TEST_THE_SMTP_SETTINGS =
	'In Settings, go to Mail and press Send test email. If you can’t open Settings, ask whoever ' +
	'set up this site to send the test and fix what it reports.';

/**
 * what follows {@link TEST_THE_SMTP_SETTINGS} where the send threw rather than answering: the cause
 * is in the app's log, which the person reading the alert may not be the one able to read.
 */
export const SEND_THIS_TO_WHOEVER_SET_IT_UP =
	' If the test works, send this email to whoever set up this site. The app’s log has the cause: ' +
	'`docker compose logs app`.';

/** how an action ends where an email did not go and nothing sends it again. */
export const NO_RESEND =
	' The email won’t be resent, so contact whoever it was for if they need it.';

/**
 * one message to every joined member, which every operational alert goes to. `no_address` where no
 * member has joined yet (pending invitations do not receive mail until they join). sends to every
 * member even if an earlier address fails or throws; what to do about a failure is the caller's.
 */
export async function mailOperator(
	deps: MailDeps,
	message: EmailTemplate
): Promise<SendResult | 'no_address'> {
	const recipients = await listJoinedMemberEmails(deps.db);
	if (recipients.length === 0) return 'no_address';
	const rendered = await renderEmail(message);
	let firstSuccess: SendResult | null = null;
	let firstFailure: SendResult | null = null;
	let thrown: unknown;
	let threw = false;
	for (const to of recipients) {
		try {
			const sent = await deps.email.send({ to, ...rendered });
			if (sent.ok) {
				firstSuccess ??= sent;
			} else if (firstFailure === null) {
				firstFailure = sent;
			} else {
				logError(`operator email to ${to} did not send:`, sent.reason, sent.detail);
			}
		} catch (error) {
			if (!threw) {
				threw = true;
				thrown = error;
			} else {
				logError(`operator email to ${to} failed:`, error);
			}
		}
	}
	if (firstFailure !== null) {
		if (threw) logError('operator email failed:', thrown);
		return firstFailure;
	}
	if (threw) throw thrown;
	return firstSuccess as SendResult;
}
