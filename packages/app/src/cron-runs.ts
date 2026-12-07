import { sendDueEntries } from '$lib/server/accounting/deliver';
import { createAccountingProvider } from '$lib/server/accounting/factory';
import { pinnedOrigin, readAuthEnv, readPin } from '$lib/server/auth/env';
import { sweepProviderLeftovers } from '$lib/server/auth/provider-sweep';
import { readConfigEnv } from '$lib/server/config/env';
import { sweepConnectorLeftovers } from '$lib/server/connector/keys';
import type { Db } from '$lib/server/db/client';
import { readPendingCryptoGifts } from '$lib/server/donations/pending-crypto-read';
import { sendOwedRefundNotices } from '$lib/server/donations/refund-notice';
import { refreshTickers } from '$lib/server/donations/ticker-refresh';
import { createEmailProvider } from '$lib/server/email/factory';
import { giftLinkOrigin } from '$lib/server/matching/links';
import { sendUnsentPacks } from '$lib/server/matching/pack';
import { sendDueReminders } from '$lib/server/matching/reminders';
import { createPaymentProviders } from '$lib/server/payments/factory';
import { sweepSupporterLeftovers } from '$lib/server/supporters/sweep';
import { sendDueWebhooks } from '$lib/server/webhooks/deliver';
import { mailPause } from '$lib/server/webhooks/paused-mail';
import { sendDueZapierEvents } from '$lib/server/zapier/deliver';
import { pullSponsorEvents } from '$lib/server/payouts/pull';
import { readSponsorFeed } from '$lib/server/payments/sponsor';

/**
 * this deployment's whole schedule: each expression, the work it runs, keyed by that expression.
 * $lib/server/runtime/scheduler.ts fires each key on the UTC minutes it matches, and
 * ./server/app.ts's `startCron` hands it this table.
 *
 * every thirty minutes, the crypto gifts no IPN settled are read back. at a quarter past and a
 * quarter to, in a run of their own, the donor notices of refunds that did not send are sent
 * again; at a quarter past, the connector's and the supporters' spent links, codes and sessions,
 * and the OpenID provider's expired access tokens and codes, are swept with them. at 04:20 each day, while the stock rail is on, the stock step's ticker list
 * is fetched again from the SEC and the rows that changed are written
 * ($lib/server/donations/ticker-refresh.ts). every hour, a hosted site reads back what its
 * fiscal sponsor holds past the cursor it keeps, so a delivery that never arrived is not lost
 * ($lib/server/payouts/pull.ts). every ten minutes, the employer match reminders
 * that fell due are sent ($lib/server/matching/reminders.ts), and the match packs owed and never
 * tried, or that failed an hour or more before, are sent ($lib/server/matching/pack.ts). every
 * minute, in one run, what this deployment owes is sent: the organisation's books, its Zaps and
 * its webhook destinations — a minute because a gift is meant to arrive while it is still the
 * thing somebody is looking at, and a run on a deployment owing nothing is an indexed read of each
 * outbox and no call to anybody. what a row that has already failed waits is the backoff on the
 * row rather than this interval.
 *
 * the keys are the schedule, so a schedule with no work cannot be written; ./cron-runs.spec.ts
 * holds every key to one the scheduler reads and some minute matches.
 *
 * each run builds what it needs from the env and the database handle that run was handed, the way
 * a request's handles are built per request (./request-context.ts) — nothing built from
 * configuration is a module-scope singleton (CLAUDE.md).
 */
export const CRON_RUNS: Readonly<Record<string, (env: Env, db: Db, now: Date) => Promise<void>>> = {
	'*/30 * * * *': (env, db, now) =>
		readPendingCryptoGifts(
			{
				db,
				processors: createPaymentProviders(env),
				email: createEmailProvider(env),
				giftOrigin: giftLinkOrigin(env, null)
			},
			now
		),

	'15 * * * *': (env, db, now) =>
		allRun([
			owedRefundNotices(env, db, now),
			sweepConnectorLeftovers(db, now),
			sweepSupporterLeftovers(db, now),
			sweepProviderLeftovers(db, now)
		]),
	'45 * * * *': (env, db, now) => owedRefundNotices(env, db, now),

	// a hosted site's hourly pull of what its fiscal sponsor holds past the cursor: a delivery that
	// never arrived is never sent again, so this is the one that reads it back.
	'0 * * * *': (env, db, now) => {
		const apiKey = env.SPONSOR_API_KEY;
		if (apiKey === undefined) return Promise.resolve();
		const processors = createPaymentProviders(env);
		return pullSponsorEvents(
			{
				db,
				provider: processors.for('sponsor'),
				processors,
				email: createEmailProvider(env),
				giftOrigin: giftLinkOrigin(env, null),
				sponsorFeed: (after) => readSponsorFeed({ apiKey, fetch }, after)
			},
			now
		);
	},

	'20 4 * * *': (env, db, now) =>
		refreshTickers(
			{
				db,
				fetch,
				email: createEmailProvider(env),
				mailFrom: readConfigEnv(env).MAIL_FROM ?? null
			},
			now
		),

	// a run of its own rather than a share of the minute run's: it posts nothing, and
	// ./lib/server/outbox/budget.ts sizes that run's posts.
	'*/10 * * * *': (env, db, now) => {
		const deps = { db, email: createEmailProvider(env), giftOrigin: giftLinkOrigin(env, null) };
		return allRun([sendDueReminders(deps, now), sendUnsentPacks(deps, now)]);
	},

	'* * * * *': (env, db, now) => {
		// the three jobs below share one run and spend its connections, outbound requests and
		// database queries together; ./lib/server/outbox/budget.ts is each one's share, and a job
		// added here takes a share there.
		//
		// one handle, shared by every delivery and by the connection the accounting provider reads
		// its tokens through: the store the factory builds is over this same database.
		return allRun([
			sendDueEntries(
				{
					db,
					provider: createAccountingProvider(env, db),
					email: createEmailProvider(env),
					origin: booksOrigin(env)
				},
				now
			),
			sendDueZapierEvents({ db, fetch }, now),
			sendDueWebhooks(
				{
					db,
					fetch,
					// the pin is read when a pause is mailed, so one that names no http(s) origin costs that
					// mail and not the run: `pinnedOrigin` throws on it, and ./lib/server/webhooks/deliver.ts
					// logs a throw from the hook.
					onPaused: (destination) =>
						mailPause({
							db,
							email: createEmailProvider(env),
							origin: pinnedOrigin(readAuthEnv(env))
						})(destination)
				},
				now
			)
		]);
	}
};

/**
 * the address the books' failure notice links to. a pin that names no origin costs that link and
 * not the notice, which names the page by its path instead: Books shows the deployer the pin's own
 * refusal (`readPin` in $lib/server/auth/env.ts).
 */
function booksOrigin(env: Env): string | null {
	const pin = readPin(readAuthEnv(env));
	return pin.ok ? pin.origin : null;
}

function owedRefundNotices(env: Env, db: Db, now: Date): Promise<void> {
	return sendOwedRefundNotices({ db, email: createEmailProvider(env) }, now);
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
	if (thrown.length > 1) throw new AggregateError(thrown, 'more than one scheduled job threw');
}
