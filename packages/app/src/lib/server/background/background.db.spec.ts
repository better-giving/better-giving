import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../db/client';
import { all, client, run, stmt } from '../db/database.testing';
import { createDeferredWork } from '../runtime/deferred';
import type { JobGroup } from './doorbell';
import { type Clock, startInProcess } from './in-process';
import type { Jobs, OwedJob } from './jobs';

// background work on doorbells, over a real database file and a clock the spec holds: a write rings
// and the send runs with no tick, a read and a run's own write ring nothing, a failed send's retry
// rings at its due time, a run that makes no progress backs off, a restart arms from
// `job_doorbell`, and an idle site arms nothing but the sweep. the senders are stand-ins whose due
// time the spec sets; each real sender's read is held beside its own code.

const START = Date.parse('2026-12-07T12:00:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** a clock that moves only when told: `advance` fires each timer on its way, in order. */
function manualClock(deferred: { settled(): Promise<void> }) {
	let now = START;
	let timers: { id: number; at: number; run: () => void }[] = [];
	let next = 0;
	const clock: Clock = {
		now: () => now,
		setTimeout: (run, ms) => {
			const id = next++;
			timers.push({ id, at: now + ms, run });
			return id;
		},
		clearTimeout: (id) => {
			timers = timers.filter((timer) => timer.id !== id);
		}
	};
	return {
		clock,
		armed: () => timers.length,
		async advance(ms: number) {
			const target = now + ms;
			for (;;) {
				const due = timers.filter((timer) => timer.at <= target).sort((a, b) => a.at - b.at)[0];
				if (due === undefined) break;
				timers = timers.filter((timer) => timer.id !== due.id);
				now = Math.max(now, due.at);
				due.run();
				await deferred.settled();
			}
			now = target;
			await deferred.settled();
		}
	};
}

/** a sender that owes `due` and counts its runs; its run is `onRun`. */
function sender(onRun: (job: Sender, db: Db) => void | Promise<void> = () => {}): Sender {
	const job: Sender = {
		due: null,
		runs: 0,
		run: async (db) => {
			job.runs++;
			await onRun(job, db);
		},
		nextDue: async () => (job.due === null ? null : new Date(job.due))
	};
	return job;
}
type Sender = OwedJob & { due: number | null; runs: number };

function jobsOf(senders: Partial<Record<Exclude<JobGroup, 'sweep'>, Sender>>) {
	const idle = sender();
	const sweeps = { runs: 0 };
	const jobs: Jobs = {
		quickbooks: senders.quickbooks ?? idle,
		zapier: senders.zapier ?? idle,
		webhooks: senders.webhooks ?? idle,
		match: senders.match ?? idle,
		crypto: senders.crypto ?? idle,
		refunds: senders.refunds ?? idle,
		sweep: async () => {
			sweeps.runs++;
		}
	};
	return { jobs, sweeps };
}

const doorbells = async () =>
	(await all(stmt('select job_group, rings_at from job_doorbell order by job_group'))).map(
		(row) => [row.job_group as string, Number(row.rings_at) - START] as const
	);

/** the write that rings the `match` group: a first organisation profile. */
const writeProfile = (on: { execute: typeof client.execute }) =>
	on.execute(
		`insert into org_profile (id, legal_name, created_at, updated_at) values ('default', 'Org', 0, 0)`
	);

let deferred: ReturnType<typeof createDeferredWork>;
let started: ReturnType<typeof startInProcess>[];

beforeEach(async () => {
	deferred = createDeferredWork();
	started = [];
	vi.spyOn(console, 'log').mockImplementation(() => {});
	await run(stmt('delete from job_doorbell'));
	await run(stmt('delete from org_profile'));
});

afterEach(() => {
	for (const background of started) background.stop();
	vi.restoreAllMocks();
});

function boot(senders: Parameters<typeof jobsOf>[0], clockOf = manualClock(deferred)) {
	const { jobs, sweeps } = jobsOf(senders);
	const background = startInProcess({
		env: {} as Env,
		client,
		deferred,
		jobs,
		clock: clockOf.clock
	});
	started.push(background);
	return { background, sweeps, time: clockOf };
}

describe('a write rings the group it feeds', () => {
	it('runs the send after the write with no clock tick', async () => {
		const match = sender();
		const { background } = boot({ match });
		await background.start();
		await deferred.settled();

		await writeProfile(background.client);
		await deferred.settled();

		expect(match.runs).toBe(1);
	});

	it('rings nothing for a read, a write that changed nothing, a write that threw, or the group’s own write', async () => {
		const match = sender();
		const { background } = boot({ match });
		await background.start();
		await deferred.settled();

		await background.client.execute('select * from org_profile');
		await background.client.execute(`update org_profile set legal_name = 'x' where id = 'nobody'`);
		await expect(
			background.client.execute(`insert into org_profile (id, legal_name) values ('other', 'x')`)
		).rejects.toThrow();
		await deferred.settled();

		expect(match.runs).toBe(0);
	});

	it('rings nothing for the writes of its own run', async () => {
		const match = sender(async (_job, db) => {
			await db.run(sql`update org_profile set legal_name = 'by the run' where id = 'default'`);
		});
		const { background } = boot({ match });
		await background.start();
		await deferred.settled();

		await writeProfile(background.client);
		await deferred.settled();

		expect(match.runs).toBe(1);
		const [profile] = await all(stmt('select legal_name from org_profile'));
		expect(profile?.legal_name).toBe('by the run');
	});

	it('runs once more, not once a ring, for rings that land during a run', async () => {
		let release: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const match = sender(async (job) => {
			if (job.runs === 1) await gate;
		});
		const { background } = boot({ match });
		await background.start();
		await deferred.settled();

		await writeProfile(background.client);
		await background.client.execute(`update org_profile set legal_name = 'a' where id = 'default'`);
		await background.client.execute(`update org_profile set legal_name = 'b' where id = 'default'`);
		await background.client.execute(`update org_profile set legal_name = 'c' where id = 'default'`);
		release();
		await deferred.settled();

		expect(match.runs).toBe(2);
	});
});

describe('a run leaves the doorbell for what is still owed', () => {
	it('rings a failed send’s retry at its due time', async () => {
		const match = sender(async (job) => {
			if (job.runs === 1) {
				job.due = START + 5 * MINUTE;
				throw new Error('the receiver refused');
			}
			job.due = null;
		});
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { background, time } = boot({ match });
		await background.start();
		await deferred.settled();

		await writeProfile(background.client);
		await deferred.settled();
		expect(match.runs).toBe(1);
		expect(await doorbells()).toContainEqual(['match', 5 * MINUTE]);

		await time.advance(5 * MINUTE - 1);
		expect(match.runs).toBe(1);
		await time.advance(1);
		expect(match.runs).toBe(2);
		expect((await doorbells()).map(([group]) => group)).toEqual(['sweep']);
	});

	it('leaves a reminder more than a day out to the sweep, which rings it for its day', async () => {
		const match = sender();
		match.due = START + 30 * HOUR;
		const { background, time } = boot({ match });
		await background.start();
		await deferred.settled();

		await writeProfile(background.client);
		await deferred.settled();
		expect(match.runs).toBe(1);
		expect((await doorbells()).map(([group]) => group)).toEqual(['sweep']);

		await time.advance(DAY);
		expect(await doorbells()).toContainEqual(['match', 30 * HOUR]);
		await time.advance(6 * HOUR);
		expect(match.runs).toBe(2);
	});

	it('backs off from one minute to an hour when a run makes no progress and leaves the same row', async () => {
		const match = sender();
		match.due = START - 30 * MINUTE;
		const { background, time } = boot({ match });
		await background.start();
		await deferred.settled();

		await writeProfile(background.client);
		await deferred.settled();
		// stuck 30 minutes: rung 30 minutes on.
		expect(await doorbells()).toContainEqual(['match', 30 * MINUTE]);

		await time.advance(30 * MINUTE);
		// stuck 60 minutes: rung an hour on, never later.
		expect(await doorbells()).toContainEqual(['match', 90 * MINUTE]);
		await time.advance(HOUR);
		expect(await doorbells()).toContainEqual(['match', 150 * MINUTE]);
	});

	it('rings a minute on when a run sent something and left more owed', async () => {
		const match = sender(async (job) => {
			job.due = START - (job.runs + 1) * HOUR;
		});
		match.due = START - HOUR;
		const { background } = boot({ match });
		await background.start();
		await deferred.settled();

		await writeProfile(background.client);
		await deferred.settled();

		expect(await doorbells()).toContainEqual(['match', MINUTE]);
	});

	it('leaves one doorbell, the earlier, when two runs claim it together', async () => {
		const first = sender();
		first.due = START + 10 * MINUTE;
		const { background } = boot({ match: first });
		await background.start();
		await deferred.settled();
		await writeProfile(background.client);
		await deferred.settled();
		first.due = START + 3 * MINUTE;
		await background.client.execute(`update org_profile set legal_name = 'a' where id = 'default'`);
		await deferred.settled();

		const rows = (await doorbells()).filter(([group]) => group === 'match');
		expect(rows).toEqual([['match', 3 * MINUTE]]);
	});
});

describe('the sweep', () => {
	it('is rung on start where its row is missing, and rings itself a day on', async () => {
		const { background, sweeps } = boot({});

		await background.start();
		await deferred.settled();

		expect(sweeps.runs).toBe(1);
		expect(await doorbells()).toEqual([['sweep', DAY]]);
	});

	it('arms nothing but itself on an idle site, and runs daily', async () => {
		const { background, sweeps, time } = boot({});
		await background.start();
		await deferred.settled();
		expect(time.armed()).toBe(1);

		await time.advance(DAY);
		expect(sweeps.runs).toBe(2);
		expect(await doorbells()).toEqual([['sweep', 2 * DAY]]);
	});

	it('rings each group owed within the day at its due time', async () => {
		const crypto = sender();
		crypto.due = START + 5 * HOUR;
		const { background, time } = boot({ crypto });

		await background.start();
		await deferred.settled();
		expect(await doorbells()).toContainEqual(['crypto', 5 * HOUR]);

		await time.advance(5 * HOUR);
		expect(crypto.runs).toBe(1);
	});
});

describe('a restart', () => {
	it('arms from job_doorbell and runs what fell due while the process was down', async () => {
		const before = sender();
		before.due = START + 10 * MINUTE;
		const first = boot({ match: before });
		await first.background.start();
		await deferred.settled();
		await writeProfile(first.background.client);
		await deferred.settled();
		expect(await doorbells()).toContainEqual(['match', 10 * MINUTE]);
		first.background.stop();

		// the process is down for an hour; the row stays.
		const after = sender(async (job) => {
			job.due = null;
		});
		after.due = START + 10 * MINUTE;
		const clock = manualClock(deferred);
		await clock.advance(HOUR);
		const second = boot({ match: after }, clock);
		await second.background.start();
		await deferred.settled();

		expect(after.runs).toBe(1);
		expect((await doorbells()).map(([group]) => group)).not.toContain('match');
	});

	it('arms a row not yet due, and runs it at its time', async () => {
		const before = sender();
		before.due = START + 10 * MINUTE;
		const first = boot({ match: before });
		await first.background.start();
		await deferred.settled();
		await writeProfile(first.background.client);
		await deferred.settled();
		first.background.stop();

		const after = sender(async (job) => {
			job.due = null;
		});
		after.due = START + 10 * MINUTE;
		const second = boot({ match: after });
		await second.background.start();
		await deferred.settled();
		expect(after.runs).toBe(0);

		await second.time.advance(10 * MINUTE);
		expect(after.runs).toBe(1);
	});

	it('stops arming once stopped', async () => {
		const { background, time } = boot({});
		await background.start();
		await deferred.settled();

		background.stop();

		expect(time.armed()).toBe(0);
	});
});
