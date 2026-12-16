import { sendDueEntries, nextBooksDue } from '../accounting/deliver';
import { createAccountingProvider } from '../accounting/factory';
import { pinnedOrigin, readAuthEnv, readPin } from '../auth/env';
import { sweepProviderLeftovers } from '../auth/provider-sweep';
import { sweepConnectorLeftovers } from '../connector/keys';
import { readConfigEnv } from '../config/env';
import type { Db } from '../db/client';
import { nextCryptoReadDue, readPendingCryptoGifts } from '../donations/pending-crypto-read';
import { nextRefundNoticeDue, sendOwedRefundNotices } from '../donations/refund-notice';
import { createEmailProvider } from '../email/factory';
import { giftLinkOrigin } from '../matching/links';
import { nextPackDue, sendUnsentPacks } from '../matching/pack';
import { nextReminderDue, sendDueReminders } from '../matching/reminders';
import { createPaymentProviders, isSponsored, sponsorCredentials } from '../payments/factory';
import { readSponsorFeed } from '../payments/sponsor';
import { sponsorTransport } from '../payments/sponsor-transport';
import { pullSponsorEvents } from '../payouts/pull';
import { expiredInvitationsChanged } from '../sponsor/members-changed';
import { nextMembersDue, sendOwedMembers } from '../sponsor/members-send';
import { nextNotificationDue, sendNotificationAddress } from '../sponsor/notification-address';
import { sweepSupporterLeftovers } from '../supporters/sweep';
import { nextWebhookDue, sendDueWebhooks } from '../webhooks/deliver';
import { mailPause } from '../webhooks/paused-mail';
import { nextZapierDue, sendDueZapierEvents } from '../zapier/deliver';
import type { JobGroup } from './doorbell';

// this deployment's whole background work: each job group, the work it runs and the read of when
// it is next owed. the groups are `JOB_GROUPS` (./doorbell.ts), and a run of one is ./run.ts's.
//
// each group's `nextDue` is the read the sender claims its rows by, taken over the same predicates
// and backoff, so the two cannot drift: it is what `nextSendDue` (../outbox/next-due.ts) takes the
// earliest of for the seven outboxes a hosted site runs, and the same kind of read for the two jobs
// a hosted site leaves to its platform, the crypto read-back and the refund notice.
//
// each run builds what it needs from the env and the database handle it was handed, the way a
// request's handles are built per request (../../../request-context.ts): nothing built from
// configuration is a module-scope singleton (AGENTS.md).

/** a group whose rows say when they are owed. */
export type OwedJob = {
	/** sends what is owed at `now`. */
	readonly run: (db: Db, now: Date) => Promise<void>;
	/**
	 * the earliest time the group could send: a time at or before `now` where a sender would send
	 * now, a later one where every owed row is waiting out a backoff or a lease, and null where
	 * nothing can run.
	 */
	readonly nextDue: (db: Db, now: Date) => Promise<Date | null>;
};

/** the groups whose rows say when they are owed. `sweep` is the daily run. */
export type OutboxGroup = Exclude<JobGroup, 'sweep'>;

/** every group's work. */
export type Jobs = { readonly [G in OutboxGroup]: OwedJob } & {
	/** the daily sweep's own work, run before it rings each group owed within the day. */
	readonly sweep: (db: Db, now: Date) => Promise<void>;
};

/** the jobs over `env`. */
export function createJobs(env: Env): Jobs {
	const matchDeps = (db: Db) => ({
		db,
		email: createEmailProvider(env),
		giftOrigin: giftLinkOrigin(env, null)
	});
	return {
		// the three feeds below share one run each and spend its connections, outbound requests and
		// database queries per run; ../outbox/budget.ts is each one's share.
		quickbooks: {
			run: (db, now) =>
				sendDueEntries(
					{
						db,
						provider: createAccountingProvider(env, db),
						email: createEmailProvider(env),
						origin: booksOrigin(env)
					},
					now
				),
			nextDue: (db) => nextBooksDue(db, env)
		},
		zapier: {
			run: (db, now) => sendDueZapierEvents({ db, fetch }, now),
			nextDue: (db) => nextZapierDue(db)
		},
		webhooks: {
			run: (db, now) =>
				sendDueWebhooks(
					{
						db,
						fetch,
						// the pin is read when a pause is mailed, so one that names no http(s) origin costs that
						// mail and not the run: `pinnedOrigin` throws on it, and ../webhooks/deliver.ts logs a
						// throw from the hook.
						onPaused: (destination) =>
							mailPause({
								db,
								email: createEmailProvider(env),
								origin: pinnedOrigin(readAuthEnv(env))
							})(destination)
					},
					now
				),
			nextDue: (db) => nextWebhookDue(db)
		},
		match: {
			run: (db, now) => {
				const deps = matchDeps(db);
				return allRun([sendDueReminders(deps, now), sendUnsentPacks(deps, now)]);
			},
			nextDue: async (db, now) => {
				const deps = matchDeps(db);
				const [reminder, pack] = await Promise.all([nextReminderDue(deps), nextPackDue(deps, now)]);
				if (reminder === null || (pack !== null && pack < reminder)) return pack;
				return reminder;
			}
		},
		crypto: {
			run: (db, now) =>
				readPendingCryptoGifts(
					{
						db,
						processors: createPaymentProviders(env),
						email: createEmailProvider(env),
						giftOrigin: giftLinkOrigin(env, null)
					},
					now
				),
			// a deployment without NOWPayments reads nothing, so a pending row of one that lost its
			// keys is not owed.
			nextDue: async (db, now) =>
				createPaymentProviders(env).configured.includes('nowpayments')
					? nextCryptoReadDue(db, now)
					: null
		},
		refunds: {
			run: (db, now) => sendOwedRefundNotices({ db, email: createEmailProvider(env) }, now),
			nextDue: (db, now) => nextRefundNoticeDue(db, now)
		},
		// a site without a sponsor rail sends nothing, and writes no snapshot to send
		// (../sponsor/members-changed.ts), so one left after the sponsor went off is not owed.
		members: {
			run: async (db, now) => {
				const sponsor = sponsorCredentials(env);
				if (sponsor !== null) await sendOwedMembers({ db, ...sponsor }, now);
			},
			nextDue: async (db) => (isSponsored(env) ? nextMembersDue(db) : null)
		},
		notifications: {
			run: async (db, now) => {
				const sponsor = sponsorCredentials(env);
				if (sponsor !== null) await sendNotificationAddress({ db, ...sponsor }, now);
			},
			nextDue: async (db) => (isSponsored(env) ? nextNotificationDue(db) : null)
		},
		sweep: (db, now) =>
			allRun([
				sweepConnectorLeftovers(db, now),
				sweepSupporterLeftovers(db, now),
				sweepProviderLeftovers(db, now),
				pullSponsor(env, db, now),
				isSponsored(env) ? expiredInvitationsChanged(db, now) : Promise.resolve()
			])
	};
}

/**
 * the address the books' failure notice links to. a pin that names no origin costs that link and
 * not the notice, which names the page by its path instead: Books shows the deployer the pin's own
 * refusal (`readPin` in ../auth/env.ts).
 */
function booksOrigin(env: Env): string | null {
	const pin = readPin(readAuthEnv(env));
	return pin.ok ? pin.origin : null;
}

/**
 * a hosted site's pull of what its fiscal sponsor holds past the cursor it keeps, as a backstop to
 * the signed updates.
 */
function pullSponsor(env: Env, db: Db, now: Date): Promise<void> {
	const transport = sponsorTransport(env);
	const apiKey = transport === null ? readConfigEnv(env).SPONSOR_API_KEY : undefined;
	const credentials =
		transport !== null
			? {
					apiKey: null,
					fetch: transport.fetch,
					...(transport.cacheKey === undefined ? {} : { cacheKey: transport.cacheKey })
				}
			: apiKey !== undefined
				? { apiKey, fetch }
				: null;
	if (credentials === null) return Promise.resolve();
	const processors = createPaymentProviders(env);
	return pullSponsorEvents(
		{
			db,
			provider: processors.for('sponsor'),
			processors,
			email: createEmailProvider(env),
			giftOrigin: giftLinkOrigin(env, null),
			sponsorFeed: (after) => readSponsorFeed(credentials, after)
		},
		now
	);
}

/**
 * every job run to its end, a throw in one stopping none of the others, and then every throw
 * rethrown: one alone as itself, several as an `AggregateError` in the order the jobs were given.
 * the rethrow is what reaches whoever fired the run, and so the logs.
 */
export async function allRun(jobs: readonly Promise<void>[]): Promise<void> {
	const thrown = (await Promise.allSettled(jobs)).flatMap((settled) =>
		settled.status === 'rejected' ? [settled.reason as unknown] : []
	);
	if (thrown.length === 1) throw thrown[0];
	if (thrown.length > 1) throw new AggregateError(thrown, 'more than one background job threw');
}
