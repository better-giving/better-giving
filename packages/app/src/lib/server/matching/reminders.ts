import { and, asc, eq, isNotNull, isNull, lte, min, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client';
import { giftMatch } from '../db/schema';
import { readMatchGift } from '../donations/queries';
import { renderMatchReminder } from '../email/match';
import { readOrgProfile } from '../org/queries';
import { type GiftOrigin, giftPageUrl } from './links';
import { inBooks } from './match';
import type { PackDeps } from './pack';
import { readMatchSponsor } from './sponsor';

// the one reminder, three days after the pack was sent, while the gift is not filed, matched or
// voided. the `match` job group (src/lib/server/background/jobs.ts) runs the sweep, woken at the
// earliest reminder due.
//
// it survives a restart because the due time is the row's (`reminder_due_at`, armed by the pack's
// claim, `sendOwedPack` in ./pack.ts), never a timer, and it sends once because the claim decides:
// the claim pattern ../donations/receipt.ts states for the receipt. a row is selected by the
// predicate `gift_match_reminder_due_idx` is built on ($lib/server/db/schema.ts; the plan is pinned by
// ../db/gift-match-schema.db.spec.ts and ./reminders.db.spec.ts), then claimed by one UPDATE that
// stamps `reminded_at` only where the row is still due and still owed (`reminderOwed`, the terms
// the selection reads), and only a claim that returned its row sends. a send that did
// not go hands the claim back and moves the due time on by `REMINDER_RETRY_AFTER_MS`, so a reminder
// that cannot go is retried and never hammered, and never keeps a due one behind it out of the run.
// one that can never go — no donor address, no gift, nothing to sign it with — is handed back
// disarmed instead, its due time cleared, so it leaves the sweep and is logged once.
//
// a run with no pinned origin sends nothing: the pack arms a reminder only under a pin, so a row
// armed then waits for one to be set again, and a run that finds one due says so, once.
//
// no log line carries the employer.

/** how long a reminder that did not go waits before the sweep tries it again. */
export const REMINDER_RETRY_AFTER_MS = 60 * 60_000;

/** the most reminders one run claims. a run sends them one after another over one SMTP transport. */
export const REMINDERS_PER_RUN = 50;

const UNPINNED =
	'employer match reminders are due and none was sent: a background run has no request to name the ' +
	"gift page on, so BETTER_AUTH_URL in .env has to pin this deployment's address (.env.example).";

/**
 * a row the sweep will remind once its due time comes, under a pinned origin: armed, not yet
 * reminded, the gift unfiled, unmatched, unvoided and in the books. the gift page's promise
 * (`reminderPromised` in ./views.ts) reads the same terms.
 */
export function reminderOwed(db: Db): SQL[] {
	return [
		isNotNull(giftMatch.reminderDueAt),
		isNull(giftMatch.remindedAt),
		isNull(giftMatch.filedAt),
		isNull(giftMatch.matchedAt),
		isNull(giftMatch.voidedAt),
		inBooks(db)
	];
}

/** the rows owed a reminder by `now`, oldest due first, through `gift_match_reminder_due_idx`. */
export function dueReminders(db: Db, now: Date) {
	return db
		.select({ donationId: giftMatch.donationId })
		.from(giftMatch)
		.where(and(lte(giftMatch.reminderDueAt, now), ...reminderOwed(db)))
		.orderBy(asc(giftMatch.reminderDueAt))
		.limit(REMINDERS_PER_RUN);
}

/**
 * when the sweep could next send a reminder, or null where it can send none: the earliest due time
 * of the rows `reminderOwed` admits, through `gift_match_reminder_due_idx`. a run with no pinned
 * origin sends nothing (`sendDueReminders`), so none is due without one.
 */
export async function nextReminderDue(deps: PackDeps): Promise<Date | null> {
	if (deps.giftOrigin === null) return null;
	const [row] = await deps.db
		.select({ at: min(giftMatch.reminderDueAt) })
		.from(giftMatch)
		.where(and(...reminderOwed(deps.db)));
	return row?.at ?? null;
}

/**
 * every reminder due by `now`, claimed and sent. one that faults is logged and stops none of the
 * others; only the read itself throwing reaches the run, whose log the background run writes.
 */
export async function sendDueReminders(deps: PackDeps, now: Date): Promise<void> {
	const origin = deps.giftOrigin;
	const due = await dueReminders(deps.db, now);
	if (origin === null) {
		if (due.length > 0) console.warn(UNPINNED);
		return;
	}
	for (const { donationId } of due) {
		await remind(deps, origin, donationId, now);
	}
}

async function remind(
	deps: PackDeps,
	origin: GiftOrigin,
	donationId: string,
	now: Date
): Promise<void> {
	let held = false;
	try {
		const [claimed] = await deps.db
			.update(giftMatch)
			.set({ remindedAt: now })
			.where(
				and(
					eq(giftMatch.donationId, donationId),
					// still due: a run overlapping this one may have handed the row back for later.
					lte(giftMatch.reminderDueAt, now),
					...reminderOwed(deps.db)
				)
			)
			.returning({ token: giftMatch.token, employer: giftMatch.employer });
		if (claimed === undefined) return;
		held = true;

		const unsent = await send(deps, origin, donationId, claimed.token, claimed.employer ?? '');
		if (unsent === null) return;
		await handBack(deps, donationId, unsent.permanent ? null : retryAt(now));
		console.error(
			`the employer match reminder for gift ${donationId} was not sent${unsent.permanent ? ', and will not be retried' : ''}: ${unsent.why}`
		);
	} catch (error) {
		try {
			if (held) await handBack(deps, donationId, retryAt(now));
		} catch {
			// the row keeps a claim for a reminder that did not go, and the log below is its only record.
		}
		console.error(`the employer match reminder for gift ${donationId} faulted:`, error);
	}
}

/** why a reminder did not go, and whether a later sweep could send it. */
type Unsent = { readonly why: string; readonly permanent: boolean };

const never = (why: string): Unsent => ({ why, permanent: true });

/** the reminder rendered and sent, or why it was not. */
async function send(
	deps: PackDeps,
	origin: GiftOrigin,
	donationId: string,
	token: string,
	employer: string
): Promise<Unsent | null> {
	const [gift, org, sponsor] = await Promise.all([
		readMatchGift(deps.db, donationId),
		readOrgProfile(deps.db),
		readMatchSponsor(deps.db, donationId)
	]);
	if (gift === null) return never('the gift is gone');
	if (gift.donorEmail === null) return never('the donor has no email address');
	const rendered = await renderMatchReminder({
		// the profile holds a legal name and no display name, so the prose names the organisation
		// by its legal name.
		displayName: org?.legalName ?? '',
		sponsor,
		donorName: gift.donorName,
		employer,
		amountMinor: gift.remainingMinor,
		givenMinor: gift.totalMinor,
		currency: gift.currency,
		givenAt: gift.receivedAt,
		giftPageUrl: giftPageUrl(origin, token)
	});
	if (!rendered.ok) return never(rendered.detail);
	const sent = await deps.email.send({ to: gift.donorEmail, ...rendered.message });
	return sent.ok ? null : { why: `${sent.reason}: ${sent.detail}`, permanent: false };
}

const retryAt = (now: Date) => new Date(now.getTime() + REMINDER_RETRY_AFTER_MS);

/** the claim handed back, due again at `dueAgain`, or disarmed where that is `null`. */
async function handBack(deps: PackDeps, donationId: string, dueAgain: Date | null): Promise<void> {
	await deps.db
		.update(giftMatch)
		.set({ remindedAt: null, reminderDueAt: dueAgain })
		.where(eq(giftMatch.donationId, donationId));
}
