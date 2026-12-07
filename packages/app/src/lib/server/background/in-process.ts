import type { Client } from '@libsql/client';
import { eq, and, lte, min } from 'drizzle-orm';
import { createDb } from '../db/client';
import { jobDoorbell } from '../db/schema';
import type { Deferred } from '../runtime/deferred';
import { type DoorbellTransport, type JobGroup, ringingClient } from './doorbell';
import { createJobs, type Jobs } from './jobs';
import { DAY_MS, ringOwedGroups, runJobGroup } from './run';

// the self-hosted transport: the one Node process is the queue's consumer. a ring with no delay
// starts the group's run on the deferred-work tracker (../runtime/deferred.ts) once the write
// commits, without the request waiting on it. a delayed ring is a `job_doorbell` row (`ringLater`
// in ./run.ts writes it) and one timer armed to the earliest row, so the table is the durable
// queue: on start the process arms from it, and a ring that fell due while the process was down
// runs then.
//
// one run of a group at a time. a ring during that group's run reruns it once after, however many
// rang: the rerun reads the rows the later writes left.

/** timers and the time, as the transport reads them; a spec supplies its own. */
export type Clock = {
	readonly now: () => number;
	readonly setTimeout: (run: () => void, ms: number) => unknown;
	readonly clearTimeout: (timer: unknown) => void;
};

const systemClock: Clock = {
	now: () => Date.now(),
	setTimeout: (run, ms) => setTimeout(run, ms),
	clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>)
};

export type InProcessDeps = {
	readonly env: Env;
	/** the database, unwrapped. */
	readonly client: Client;
	readonly deferred: Deferred;
	/** the jobs; `createJobs(env)` unless a spec stands in for the senders. */
	readonly jobs?: Jobs;
	readonly clock?: Clock;
};

export interface InProcessBackground {
	/** the database handle requests write through: it rings after a write that leaves work owed. */
	readonly client: Client;
	/**
	 * rings the daily sweep where its row is missing, or else runs the sweep's ringing pass
	 * (`ringOwedGroups` in ./run.ts); then arms from `job_doorbell` and runs what fell due while
	 * the process was down.
	 */
	start(): Promise<void>;
	/** arms nothing further and starts no run. a run already started keeps running on the tracker. */
	stop(): void;
}

export function startInProcess(deps: InProcessDeps): InProcessBackground {
	const { client, deferred } = deps;
	const clock = deps.clock ?? systemClock;
	const jobs = deps.jobs ?? createJobs(deps.env);
	const db = createDb(client);
	let stopped = false;
	let timer: unknown;
	let armedFor: number | null = null;
	const running = new Set<JobGroup>();
	const rerun = new Set<JobGroup>();

	const transport: DoorbellTransport = {
		async ring(group, delaySeconds) {
			if (stopped) return;
			if (delaySeconds === undefined) requestRun(group);
			else await arm();
		}
	};

	const wrapped = ringingClient(client, { transport, deferred });

	const run = (group: JobGroup) =>
		runJobGroup(group, {
			jobs,
			client,
			transport,
			deferred,
			databaseBytes: () => databaseBytes(client),
			now: () => new Date(clock.now())
		});

	/** runs `group` now on the tracker, or once more after the run it is in the middle of. */
	function requestRun(group: JobGroup): void {
		if (stopped) return;
		if (running.has(group)) {
			rerun.add(group);
			return;
		}
		running.add(group);
		deferred.waitUntil(
			(async () => {
				try {
					do {
						rerun.delete(group);
						try {
							await run(group);
						} catch (error) {
							console.error(`the ${group} doorbell could not be left`, error);
						}
					} while (rerun.has(group) && !stopped);
				} finally {
					running.delete(group);
					rerun.delete(group);
				}
			})()
		);
	}

	/** arms the timer to the earliest row, unless one already armed rings no later. */
	async function arm(): Promise<void> {
		const [earliest] = await db.select({ at: min(jobDoorbell.ringsAt) }).from(jobDoorbell);
		const at = earliest?.at;
		if (stopped || at === null || at === undefined) return;
		// the aggregate comes back as the stored integer.
		const ringsAt = Number(at);
		if (armedFor !== null && armedFor <= ringsAt) return;
		if (timer !== undefined) clock.clearTimeout(timer);
		armedFor = ringsAt;
		timer = clock.setTimeout(
			() => {
				timer = undefined;
				armedFor = null;
				deferred.waitUntil(fire());
			},
			Math.max(0, ringsAt - clock.now())
		);
	}

	/**
	 * runs every group whose row has come due, takes the rows, and arms for the next, the last
	 * even where a read or delete threw: the sweep's own doorbell is on this timer.
	 */
	async function fire(): Promise<void> {
		if (stopped) return;
		try {
			const due = await db
				.select()
				.from(jobDoorbell)
				.where(lte(jobDoorbell.ringsAt, new Date(clock.now())));
			for (const row of due) {
				// a row a run claimed again since is left: it names the later time.
				const same = and(
					eq(jobDoorbell.jobGroup, row.jobGroup),
					eq(jobDoorbell.ringsAt, row.ringsAt)
				);
				// the sweep's row is taken by moving it a day on, so a sweep run that throws before its
				// own `ringLater` (./run.ts) still leaves tomorrow's; nothing but a restart rings a
				// missing one.
				const taken =
					row.jobGroup === 'sweep'
						? await db
								.update(jobDoorbell)
								.set({ ringsAt: new Date(clock.now() + DAY_MS) })
								.where(same)
								.returning({ jobGroup: jobDoorbell.jobGroup })
						: await db
								.delete(jobDoorbell)
								.where(same)
								.returning({ jobGroup: jobDoorbell.jobGroup });
				if (taken.length > 0) requestRun(row.jobGroup as JobGroup);
			}
		} finally {
			await arm();
		}
	}

	return {
		client: wrapped,
		async start() {
			const [sweepRow] = await db
				.select({ at: jobDoorbell.ringsAt })
				.from(jobDoorbell)
				.where(eq(jobDoorbell.jobGroup, 'sweep'));
			// the sweep's pass rings what a lost ring left and what a key set since the last run made
			// owed. where the sweep's row is held, the pass runs here, before `fire` takes what is due.
			if (sweepRow === undefined) requestRun('sweep');
			else {
				try {
					await ringOwedGroups(db, { jobs, transport }, () => new Date(clock.now()));
				} catch (error) {
					console.error('the owed groups could not be rung on start', error);
				}
			}
			await fire();
		},
		stop() {
			stopped = true;
			if (timer !== undefined) clock.clearTimeout(timer);
			timer = undefined;
			armedFor = null;
		}
	};
}

/** the database file's size, from its page count and page size. */
async function databaseBytes(client: Client): Promise<number> {
	const result = await client.execute(
		'select page_count * page_size as bytes from pragma_page_count(), pragma_page_size()'
	);
	return Number(result.rows[0]?.bytes ?? 0);
}
