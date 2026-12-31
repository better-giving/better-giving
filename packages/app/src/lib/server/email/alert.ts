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

function logError(line: string): void {
	try {
		console.error(line);
	} catch {
		// nothing to report it to, and nothing on this path may throw.
	}
}

function logNews(line: string): void {
	try {
		console.info(line);
	} catch {
		// as above.
	}
}

/** an alert as a member reads it, and what the log says of it. */
export type StaffAlert = adminAlert.AdminAlertData & {
	/** the gift it is about, absent where the caller names none. */
	readonly giftId?: string;
	/** what threw, where the alert reports an unexpected error. the log names it by `faultOf`. */
	readonly thrown?: unknown;
	/** present where nothing went wrong, so the log does not hold it as an error. */
	readonly news?: true;
};

/**
 * one operational alert, to every joined member on this site.
 *
 * silent where no member has joined yet, because there is nobody to send it to. the headline
 * reaches the logs either way, which is the floor: an alert on a site with no members must not
 * become an exception on the money path.
 *
 * the log gets the headline, the gift's id and what threw. never the facts, the body or the action,
 * which may hold a donor's name, email, address or message, so a headline never holds one either.
 */
export async function alert(deps: MailDeps, input: StaffAlert): Promise<void> {
	const line = [
		input.headline,
		...(input.giftId === undefined ? [] : [`gift ${input.giftId}`]),
		...(input.thrown === undefined ? [] : [faultOf(input.thrown)])
	].join(': ');
	if (input.news) logNews(line);
	else logError(line);

	await mailOperator(deps, adminAlert.template(input));
}

/**
 * what threw, for the log: each error's name and code down its causes, then where the first was
 * thrown. never a message, which can repeat what the step was handling: a mail host's quotes the
 * recipient.
 */
function faultOf(error: unknown): string {
	if (!(error instanceof Error)) return 'something that is not an error was thrown';
	const names: string[] = [];
	for (let at: unknown = error; at instanceof Error; at = at.cause) {
		const { code } = at as { code?: unknown };
		names.push(typeof code === 'string' ? `${at.name} ${code}` : at.name);
	}
	return `${names.join(', caused by ')}${framesOf(error)}`;
}

/** an error's stack from the end of its message, or nothing where the stack does not repeat it. */
function framesOf({ stack = '', message }: Error): string {
	const at = stack.indexOf(`${message}\n`);
	return at === -1 ? '' : stack.slice(at + message.length);
}

/**
 * why a send failed, for the log. a `detail` that can repeat an address is left out for the host's
 * reply code: a host refusing the message or the sign-in may quote one, and this app's refusal of a
 * malformed recipient does. the rest are about the settings, the connection or a bug in this app.
 */
export function unsentBecause({ reason, detail }: Extract<SendResult, { ok: false }>): string {
	switch (reason) {
		case 'rejected':
		case 'auth_failed':
		case 'invalid_message': {
			const code = REPLY_CODE.exec(detail)?.[0];
			return code === undefined ? reason : `${reason}: ${code}`;
		}
		case 'not_configured':
		case 'connect_failed':
		case 'internal_error':
			return `${reason}: ${detail}`;
	}
}

/** the first reply code quoted in a `detail` (./smtp-failure.ts): `550`, or `550 5.1.1`. */
const REPLY_CODE = /(?<=[:>] )[45]\d\d(?:[ -][45]\.\d{1,3}\.\d{1,3})?(?=[ -])/;

// an alert goes to every joined member, and only the deployer can open Settings and Organization
// (`STAFF_USER_ID`, AGENTS.md → Boundaries), so each action that starts there says who a member asks.

/** an alert's action where only the organization's saved details fix what went wrong. */
export const FILL_IN_ORG_DETAILS =
	`On the ${IDENTITY_FOLD} page, fill in what’s missing. If you can’t open it, ask whoever set up ` +
	'this site to fill it in.';

/** an alert's action where an email did not send. */
export const TEST_THE_SMTP_SETTINGS =
	'In Settings, go to Mail and press Send test email. If you can’t open Settings, ask whoever ' +
	'set up this site to send the test and fix what it reports.';

/**
 * what follows {@link TEST_THE_SMTP_SETTINGS} where the send threw rather than answering: the alert's
 * Reason is the error, and the app's log holds where it was thrown (`faultOf` above), which the
 * person reading the alert may not be the one able to read.
 */
export const SEND_THIS_TO_WHOEVER_SET_IT_UP =
	' If the test works, send this email to whoever set up this site. The Reason is the error, and ' +
	'`docker compose logs app` shows where it happened.';

/** how an action ends where an email did not go and nothing sends it again. */
export const NO_RESEND =
	' The email won’t be resent, so contact whoever it was for if they need it.';

/**
 * one message to every joined member, the way every operational alert goes. `no_address` where no
 * member has joined yet (pending invitations do not receive mail until they join). one address
 * failing stops none of the others, and each failure is logged by its cause, never its address. a
 * message that reached anyone was sent; the first failure is answered, or thrown, only where it
 * reached nobody.
 */
export async function mailOperator(
	deps: MailDeps,
	message: EmailTemplate
): Promise<SendResult | 'no_address'> {
	const recipients = await listJoinedMemberEmails(deps.db);
	if (recipients.length === 0) return 'no_address';
	const rendered = await renderEmail(message);
	let reached: SendResult | null = null;
	let failure: (() => SendResult) | null = null;
	for (const to of recipients) {
		try {
			const sent = await deps.email.send({ to, ...rendered });
			if (sent.ok) {
				reached ??= sent;
				continue;
			}
			logError(`an operator email did not send: ${unsentBecause(sent)}`);
			failure ??= () => sent;
		} catch (error) {
			logError(`an operator email failed: ${faultOf(error)}`);
			failure ??= () => {
				throw error;
			};
		}
	}
	return reached ?? (failure as () => SendResult)();
}
