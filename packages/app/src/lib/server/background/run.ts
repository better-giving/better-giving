import type { Client } from '@libsql/client';
import { sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { jobDoorbell } from '../db/schema';
import type { Deferred } from '../runtime/deferred';
import {
	type DoorbellTransport,
	type JobGroup,
	type TableDoorbellMap,
	runHandle
} from './doorbell';
import type { Jobs, OutboxGroup } from './jobs';

// one job group's run, when a doorbell names it (./doorbell.ts), and the doorbell it leaves for the
// group's next owed send.
//
// after a run the group's earliest owed send is read again, over the same reads `nextSendDue`
// (../outbox/next-due.ts) takes the earliest of. one later than now and within a day gets a delayed
// doorbell; a later one is left to the daily sweep, which rings every group owed within the next
// day. one still owed now gets a doorbell a minute on, the pace ../outbox/budget.ts sizes each run's
// sends by, or, where the run left the same earliest row it found, after as long as that row has
// been stuck, from one minute to sixty: a blocked sender then wakes at most hourly, with nothing
// stored to count its tries.

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

const OUTBOX_GROUPS: readonly OutboxGroup[] = [
	'quickbooks',
	'zapier',
	'webhooks',
	'match',
	'crypto',
	'refunds'
];

export type RunDeps<TGroup extends string = JobGroup> = {
	readonly jobs: Jobs<TGroup>;
	/** the database, unwrapped: the run wraps it so its own group's writes ring nothing. */
	readonly client: Client;
	readonly transport: DoorbellTransport<TGroup>;
	readonly deferred: Deferred;
	/** the database's size in bytes, for the sweep's log line. */
	readonly databaseBytes: () => Promise<number>;
	/** the time a run reads as now; the clock unless a spec holds it. */
	readonly now?: () => Date;
	readonly tableGroups?: TableDoorbellMap<TGroup>;
	readonly outboxGroups?: readonly Exclude<TGroup, 'sweep'>[];
};

/**
 * runs `group`, then leaves the doorbell for its next owed send. a job that throws is logged and
 * still leaves it: that doorbell is the retry. it rejects only where the doorbell could not be
 * left, so the caller knows the group has none.
 */
export async function runJobGroup<TGroup extends string = JobGroup>(
	group: TGroup,
	deps: RunDeps<TGroup>
): Promise<void> {
	const clock = deps.now ?? (() => new Date());
	const db = runHandle(deps.client, deps, group);
	if (group === 'sweep') return sweep(db, deps, clock);

	const job = deps.jobs[group as Exclude<TGroup, 'sweep'>];
	const before = await job.nextDue(db, clock());
	await logThrow(group, job.run(db, clock()));
	const finished = clock();
	const delay = nextDelay(before, await job.nextDue(db, finished), finished);
	if (delay !== null) await ringLater(group, db, deps.transport, finished, delay);
}

async function logThrow(group: string, job: Promise<void>): Promise<void> {
	try {
		await job;
	} catch (error) {
		console.error(`the ${group} job threw`, error);
	}
}

/** how long after `finished` the next doorbell rings, or null where none is owed within a day. */
function nextDelay(before: Date | null, after: Date | null, finished: Date): number | null {
	if (after === null) return null;
	const wait = after.getTime() - finished.getTime();
	if (wait > DAY_MS) return null;
	if (wait > 0) return wait;
	if (before === null || before.getTime() !== after.getTime()) return MINUTE_MS;
	return Math.min(HOUR_MS, Math.max(MINUTE_MS, -wait));
}

/**
 * has `transport` ring `group` `delayMs` after `now`, unless a doorbell already held rings no later.
 * a held time at or before `now` has rung, so it holds nothing back. the claim is one guarded
 * statement, so two runs finishing together leave one doorbell, the earlier. a ring the transport
 * refuses gives the claim back, since it would hold back the next run's.
 */
export async function ringLater<TGroup extends string = JobGroup>(
	group: TGroup,
	db: Db,
	transport: DoorbellTransport<TGroup>,
	now: Date,
	delayMs: number
): Promise<void> {
	const ringsAt = new Date(now.getTime() + delayMs);
	const claimed = await db
		.insert(jobDoorbell)
		.values({ jobGroup: group, ringsAt })
		.onConflictDoUpdate({
			target: jobDoorbell.jobGroup,
			set: { ringsAt },
			setWhere: sql`${jobDoorbell.ringsAt} <= ${now.getTime()} or ${jobDoorbell.ringsAt} > ${ringsAt.getTime()}`
		})
		.returning({ jobGroup: jobDoorbell.jobGroup });
	if (claimed.length === 0) return;
	try {
		await transport.ring(group, Math.ceil(delayMs / 1000));
	} catch (error) {
		await db
			.delete(jobDoorbell)
			.where(
				sql`${jobDoorbell.jobGroup} = ${group} and ${jobDoorbell.ringsAt} = ${ringsAt.getTime()}`
			);
		throw error;
	}
}

/**
 * the daily sweep: its own doorbell a day on, first, so a job that throws cannot lose it; then the
 * spent links, codes and sessions, and keys unused for 90 days (`IDLE_KEY_REVOKE_MS` in
 * ../connector/keys.ts); then a doorbell for each group owed within the day. a doorbell lost between
 * a write and its ring is found here. a job that throws stops none of the rest and is logged;
 * tomorrow's sweep is its retry.
 */
async function sweep<TGroup extends string = JobGroup>(
	db: Db,
	deps: RunDeps<TGroup>,
	clock: () => Date
): Promise<void> {
	await ringLater('sweep' as TGroup, db, deps.transport, clock(), DAY_MS);
	await logThrow('sweep', deps.jobs.sweep(db, clock()));
	await ringOwedGroups(db, deps, clock);
	console.log(`database size: ${await deps.databaseBytes()} bytes`);
}

/** a doorbell for each group owed within the day, at its due time, or now where it is overdue. */
export async function ringOwedGroups<TGroup extends string = JobGroup>(
	db: Db,
	deps: Pick<RunDeps<TGroup>, 'jobs' | 'transport' | 'outboxGroups'>,
	clock: () => Date
): Promise<void> {
	const groups = deps.outboxGroups ?? (OUTBOX_GROUPS as readonly Exclude<TGroup, 'sweep'>[]);
	for (const group of groups) {
		const due = clock();
		const at = await deps.jobs[group].nextDue(db, due);
		if (at === null) continue;
		const wait = Math.max(0, at.getTime() - due.getTime());
		if (wait <= DAY_MS) await ringLater(group as TGroup, db, deps.transport, due, wait);
	}
}
