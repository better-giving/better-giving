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
// each sender owns the rule for its own rows and exports the read beside it, over the same
// predicates and backoff the sender claims by, so the two cannot drift: ../accounting/deliver.ts
// (the books), ../zapier/deliver.ts, ../webhooks/deliver.ts, ../matching/reminders.ts and
// ../matching/pack.ts, and the sponsor jobs for members and the notification address. this module only takes
// the earliest of the seven. each read is one read of its outbox (the webhook read is two, the drop
// time and the post time), indexed except the pack read, which scans `gift_match`; the plans of
// the others are pinned in ./next-due.db.spec.ts.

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
