import type { InStatement } from '@libsql/client';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../db/client';
import { all, client, run, stmt } from '../db/database.testing';
import { rejectionCode } from '../db/rejection.testing';
import { createDb } from '../db/client';
import { createDeferredWork } from '../runtime/deferred';
import type { JobGroup } from './doorbell';
import { type Clock, startInProcess } from './in-process';
import type { Jobs, OwedJob } from './jobs';
import { ringLater, ringOwedGroups, runJobGroup } from './run';

// background work on doorbells, over a real database file and a clock the spec holds: a write rings
// and the send runs with no tick, a read and a run's own write ring nothing, a failed send's retry
// rings at its due time, a run that makes no progress backs off, a restart arms from
// `job_doorbell` and rings what is owed, and an idle site arms nothing but the sweep. the senders
// are stand-ins whose due time the spec sets; each real sender's read is held beside its own code.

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

/**
 * the spec's client, with `beforeDueRead` awaited before each read of the doorbells that have come
 * due, so a spec can fail that read or hold it.
 */
function clientWith(beforeDueRead: () => Promise<void>): typeof client {
	return new Proxy(client, {
		get(target, key) {
			if (key !== 'execute') return Reflect.get(target, key, target);
			return async (statement: InStatement) => {
				const text = typeof statement === 'string' ? statement : statement.sql;
				if (/^select .* from "job_doorbell" where/.test(text)) await beforeDueRead();
				return target.execute(statement);
			};
		}
	});
}

function boot(
	senders: Parameters<typeof jobsOf>[0],
	clockOf = manualClock(deferred),
	on: typeof client = client
) {
	const { jobs, sweeps } = jobsOf(senders);
	const background = startInProcess({
		env: {} as Env,
		client: on,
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

	it('rings nothing for a read, a write that changed nothing, or a write that threw', async () => {
		const match = sender();
		const { background } = boot({ match });
		await background.start();
		await deferred.settled();

		await background.client.execute('select * from org_profile');
		await background.client.execute(`update org_profile set legal_name = 'x' where id = 'nobody'`);
		expect(
			await rejectionCode(() =>
				background.client.execute(`insert into org_profile (id, legal_name) values ('other', 'x')`)
			)
		).toContain('SQLITE_CONSTRAINT_NOTNULL');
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

	it('leaves one doorbell, the earlier, when two runs claim it together, and runs at the earlier time', async () => {
		const first = sender(async (job) => {
			if (job.runs === 3) job.due = null;
		});
		first.due = START + 10 * MINUTE;
		const { background, time } = boot({ match: first });
		await background.start();
		await deferred.settled();
		await writeProfile(background.client);
		await deferred.settled();
		first.due = START + 3 * MINUTE;
		await background.client.execute(`update org_profile set legal_name = 'a' where id = 'default'`);
		await deferred.settled();

		const rows = (await doorbells()).filter(([group]) => group === 'match');
		expect(rows).toEqual([['match', 3 * MINUTE]]);

		// the timer armed for the later row is replaced: the retry runs at three minutes, once.
		await time.advance(3 * MINUTE - 1);
		expect(first.runs).toBe(2);
		await time.advance(1);
		expect(first.runs).toBe(3);
		await time.advance(7 * MINUTE);
		expect(first.runs).toBe(3);
	});

	it('gives the claim back where the transport refuses the ring, so the next run can claim it', async () => {
		const refusal = new Error('no queue');
		const refusing = { ring: async () => Promise.reject(refusal) };
		const at = new Date(START);

		await expect(ringLater('match', createDb(client), refusing, at, 5 * MINUTE)).rejects.toBe(
			refusal
		);

		expect(await doorbells()).toEqual([]);
		const accepting = { ring: async () => {} };
		await ringLater('match', createDb(client), accepting, at, 5 * MINUTE);
		expect(await doorbells()).toEqual([['match', 5 * MINUTE]]);
	});

	it('logs that a doorbell could not be left, and rings the next write’s as usual', async () => {
		const match = sender();
		const failing = new Proxy(client, {
			get(target, key) {
				if (key !== 'execute') return Reflect.get(target, key, target);
				return async (statement: InStatement) => {
					const text = typeof statement === 'string' ? statement : statement.sql;
					if (refusing && /^select min\(/.test(text)) throw new Error('SQLITE_IOERR');
					return target.execute(statement);
				};
			}
		});
		let refusing = false;
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { background, time } = boot({ match }, manualClock(deferred), failing);
		await background.start();
		await deferred.settled();

		// owed only now, so the start's pass rang nothing for it and the write's run must.
		match.due = START + 5 * MINUTE;
		refusing = true;
		await writeProfile(background.client);
		await deferred.settled();

		expect(logged).toHaveBeenCalledWith('the match doorbell could not be left', expect.any(Error));
		expect((await doorbells()).map(([group]) => group)).toEqual(['sweep']);

		refusing = false;
		await background.client.execute(`update org_profile set legal_name = 'a' where id = 'default'`);
		await deferred.settled();
		expect(await doorbells()).toContainEqual(['match', 5 * MINUTE]);
		await time.advance(5 * MINUTE);
		expect(match.runs).toBe(3);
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

	it('is armed again when a read of the due doorbells throws', async () => {
		let failing = false;
		const flaky = clientWith(async () => {
			if (!failing) return;
			failing = false;
			throw new Error('SQLITE_IOERR');
		});
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { background, sweeps, time } = boot({}, manualClock(deferred), flaky);
		await background.start();
		await deferred.settled();

		failing = true;
		await time.advance(DAY);
		expect(sweeps.runs).toBe(2);
		expect(await doorbells()).toEqual([['sweep', 2 * DAY]]);
	});

	it('keeps its row a day on when its run throws before leaving one', async () => {
		let busy = false;
		const refusing = new Proxy(client, {
			get(target, key) {
				if (key !== 'execute') return Reflect.get(target, key, target);
				return async (statement: InStatement) => {
					const text = typeof statement === 'string' ? statement : statement.sql;
					if (busy && /^insert into "job_doorbell"/.test(text)) throw new Error('SQLITE_BUSY');
					return target.execute(statement);
				};
			}
		});
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { background, sweeps, time } = boot({}, manualClock(deferred), refusing);
		await background.start();
		await deferred.settled();

		busy = true;
		await time.advance(DAY);
		expect(logged).toHaveBeenCalledWith('the sweep doorbell could not be left', expect.any(Error));
		expect(sweeps.runs).toBe(1);
		expect(await doorbells()).toEqual([['sweep', 2 * DAY]]);

		busy = false;
		await time.advance(DAY);
		expect(sweeps.runs).toBe(2);
		expect(await doorbells()).toEqual([['sweep', 3 * DAY]]);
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

	it('rings custom groups on Jobs when outboxGroups is omitted', async () => {
		type CustomGroup = JobGroup | 'custom';
		const custom = sender();
		custom.due = START + 5 * HOUR;
		const jobs: Jobs<CustomGroup> = {
			...jobsOf({}).jobs,
			custom
		};
		const rung: Array<readonly [CustomGroup, number | undefined]> = [];
		const transport = {
			ring: async (group: CustomGroup, delaySeconds?: number) => {
				rung.push([group, delaySeconds]);
			}
		};

		await ringOwedGroups<CustomGroup>(createDb(client), { jobs, transport }, () => new Date(START));

		expect(rung).toEqual([['custom', 5 * 3600]]);
		expect(await doorbells()).toContainEqual(['custom', 5 * HOUR]);
	});

	it('rings only the groups listed in outboxGroups when provided', async () => {
		type CustomGroup = JobGroup | 'custom';
		const webhooks = sender();
		webhooks.due = START + 2 * HOUR;
		const custom = sender();
		custom.due = START + 5 * HOUR;
		const jobs: Jobs<CustomGroup> = {
			...jobsOf({ webhooks }).jobs,
			custom
		};
		const rung: Array<readonly [CustomGroup, number | undefined]> = [];
		const transport = {
			ring: async (group: CustomGroup, delaySeconds?: number) => {
				rung.push([group, delaySeconds]);
			}
		};

		await ringOwedGroups<CustomGroup>(
			createDb(client),
			{ jobs, transport, outboxGroups: ['webhooks'] },
			() => new Date(START)
		);

		expect(rung).toEqual([['webhooks', 2 * 3600]]);
		expect(await doorbells()).toEqual([['webhooks', 2 * HOUR]]);
	});

	it('runs a custom job group with custom tableGroups, suppressing self-rings and scheduling its next doorbell', async () => {
		type CustomGroup = JobGroup | 'custom';
		const custom = sender(async (_job, db) => {
			await db.run(
				sql`insert into org_profile (id, legal_name, created_at, updated_at) values ('default', 'Org', 0, 0)`
			);
			custom.due = START + 3 * HOUR;
		});
		const jobs: Jobs<CustomGroup> = {
			...jobsOf({}).jobs,
			custom
		};
		const rung: Array<readonly [CustomGroup, number | undefined]> = [];
		const transport = {
			ring: async (group: CustomGroup, delaySeconds?: number) => {
				rung.push([group, delaySeconds]);
			}
		};

		await runJobGroup<CustomGroup>('custom', {
			client,
			jobs,
			transport,
			deferred,
			databaseBytes: async () => 0,
			now: () => new Date(START),
			tableGroups: { org_profile: { groups: ['custom', 'match'], insertOnly: false } }
		});
		await deferred.settled();

		expect(custom.runs).toBe(1);
		expect(rung).toEqual([
			['match', undefined],
			['custom', 3 * 3600]
		]);
		expect(await doorbells()).toEqual([['custom', 3 * HOUR]]);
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

	it('rings each group owed within the day, though the sweep’s row is held', async () => {
		const first = boot({});
		await first.background.start();
		await deferred.settled();
		first.background.stop();
		expect(await doorbells()).toEqual([['sweep', DAY]]);

		// a key set in `.env` before the restart leaves a group owed with no ring behind it.
		const match = sender(async (job) => {
			job.due = null;
		});
		match.due = START;
		const crypto = sender();
		crypto.due = START + 5 * HOUR;
		const second = boot({ match, crypto });
		await second.background.start();
		await deferred.settled();

		expect(second.sweeps.runs).toBe(0);
		expect(match.runs).toBe(1);
		expect(await doorbells()).toContainEqual(['crypto', 5 * HOUR]);
	});

	it('starts no run once stopped, though a read of the due doorbells was in flight', async () => {
		let release: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		let holding = false;
		let reached = false;
		const held = clientWith(async () => {
			if (!holding) return;
			reached = true;
			await gate;
		});
		const { background, sweeps, time } = boot({}, manualClock(deferred), held);
		await background.start();
		await deferred.settled();

		holding = true;
		const advanced = time.advance(DAY);
		await vi.waitFor(() => expect(reached).toBe(true));
		background.stop();
		release();
		await advanced;

		expect(sweeps.runs).toBe(1);
	});

	it('starts no run when a timer already dequeued fires after stop', async () => {
		const match = sender(async (job) => {
			job.due = job.runs === 1 ? START + 5 * MINUTE : null;
		});
		const manual = manualClock(deferred);
		// a timer the clock has already handed to its callback cannot be cleared.
		const uncancellable = { ...manual.clock, clearTimeout: () => {} };
		const { background, sweeps, time } = boot({ match }, { ...manual, clock: uncancellable });
		await background.start();
		await deferred.settled();
		await writeProfile(background.client);
		await deferred.settled();
		expect(match.runs).toBe(1);

		background.stop();
		await time.advance(5 * MINUTE);

		expect(match.runs).toBe(1);
		expect(sweeps.runs).toBe(1);
	});

	it('does not rerun a group whose run was in flight when stopped', async () => {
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

		background.stop();
		release();
		await deferred.settled();

		expect(match.runs).toBe(1);
	});

	it('stops arming once stopped', async () => {
		const { background, time } = boot({});
		await background.start();
		await deferred.settled();

		background.stop();

		expect(time.armed()).toBe(0);
	});
});
