import type { Db } from '../db/client';
import { nextBooksDue } from '../accounting/deliver';
import { giftLinkOrigin } from '../matching/links';
import { nextPackDue } from '../matching/pack';
import { sponsorApiKey } from '../payments/factory';
import { nextNotificationDue } from '../sponsor/notification-address';
import { nextMembersDue } from '../sponsor/members-send';
import { nextReminderDue } from '../matching/reminders';
import { nextWebhookDue } from '../webhooks/deliver';
import { nextZapierDue } from '../zapier/deliver';

// when the earliest owed send could run: for a host that wakes this deployment when work is due
// rather than on a clock. a self-hosted deployment runs the same reads through its own doorbells
// (../background/jobs.ts, and `createJobs` there adds the two a hosted site leaves to its platform).
//
// each sender checks the same conditions and backoff it uses to claim rows. the two sponsor
// outboxes hold at most one row each. the pack read scans `gift_match`. ./next-due.db.spec.ts
// checks index use for the larger outboxes, including both webhook times (drop and post).

/**
 * the earliest time any owed send could run: a time at or before `now` where a sender would send
 * now, a later one where every owed row is waiting out a backoff or a lease, and null where
 * nothing can run: no company connected, its income account not picked, a reversal awaiting
 * its gift, a paused destination, a deleted one whose rows are dropped, no pinned gift origin, a
 * profile missing the filer's fields, or a row held at the far-future time.
 */
export async function nextSendDue(
	deps: { readonly db: Db; readonly env: unknown },
	now: Date
): Promise<Date | null> {
	const { db, env } = deps;
	const matching = { db, giftOrigin: giftLinkOrigin(env, null) };
	// match the jobs enabled by the sponsor key in ../background/jobs.ts.
	const sponsored = sponsorApiKey(env) !== null;
	const times = await Promise.all([
		sponsored ? nextMembersDue(db) : null,
		sponsored ? nextNotificationDue(db) : null,
		nextBooksDue(db, env),
		nextZapierDue(db),
		nextWebhookDue(db),
		nextReminderDue({ ...matching, email: NO_MAIL }),
		nextPackDue({ ...matching, email: NO_MAIL }, now)
	]);
	return times.reduce<Date | null>(
		(earliest, at) => (at === null || (earliest !== null && earliest <= at) ? earliest : at),
		null
	);
}

/** a read sends no mail; `PackDeps` names a transport the reads never touch. */
const NO_MAIL = {
	async send() {
		throw new Error('a next-due read sends no mail');
	}
};
