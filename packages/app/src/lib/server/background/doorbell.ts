import type { Client, InArgs, InStatement, ResultSet } from '@libsql/client';
import { createDb } from '../db/client';
import type { Deferred } from '../runtime/deferred';

// a deployment has no schedule of its own. a write that leaves work owed rings a doorbell: it names
// the job group the written rows feed, and the flavor's transport (`DoorbellTransport`) has the
// group run (./run.ts). a ring is a hint and the database is the truth: every sender claims its
// rows by lease, so a doorbell rung twice, or two runs at once, sends a row once.
//
// the transport is the one seam a flavor fills. a self-hosted deployment is its own consumer
// (./in-process.ts); a host that serves many sites puts a queue under the same interface.

/**
 * the job groups a ring can name. a group is the jobs one kind of owed row feeds, and `sweep` is the
 * daily run that finds whatever a lost ring left behind.
 */
export const JOB_GROUPS = [
	'quickbooks',
	'zapier',
	'webhooks',
	'match',
	'crypto',
	'refunds',
	'sweep'
] as const;
export type JobGroup = (typeof JOB_GROUPS)[number];

/**
 * what a flavor supplies. `ring(group)` has the group run now; `ring(group, delaySeconds)` has it
 * run that long on, after the caller has claimed the group's `job_doorbell` row at that time
 * (`ringLater` in ./run.ts), so a transport that keeps its own queue still holds one doorbell per
 * group. a rejection means the ring was not left and the caller owes a retry.
 */
export interface DoorbellTransport<TGroup extends string = JobGroup> {
	ring(group: TGroup, delaySeconds?: number): Promise<void>;
}

/** which job groups a table write feeds, and whether updates beside inserts ring them. */
export type TableDoorbell<TGroup extends string = JobGroup> = {
	readonly groups: readonly TGroup[];
	readonly insertOnly: boolean;
};

/** table name to doorbell rule, injected where a deployment extends the default set. */
export type TableDoorbellMap<TGroup extends string = JobGroup> = Readonly<
	Record<string, TableDoorbell<TGroup>>
>;

/**
 * the tables whose changed rows leave a group owed: each sender's outbox, and the rows that let a
 * held outbox send again (an income account picked, a destination resumed or deleted, the
 * profile's filer fields saved). a new `payment` row may be a crypto gift to read back later or a
 * refund owing its donor a notice: only an insert counts, since a job's own stamp and a settlement
 * update leave nothing new owed.
 */
export const DEFAULT_TABLE_GROUPS: TableDoorbellMap = {
	quickbooks_sync: { groups: ['quickbooks'], insertOnly: false },
	quickbooks_connection: { groups: ['quickbooks'], insertOnly: false },
	zapier_delivery: { groups: ['zapier'], insertOnly: false },
	webhook_delivery: { groups: ['webhooks'], insertOnly: false },
	webhook_destination: { groups: ['webhooks'], insertOnly: false },
	gift_match: { groups: ['match'], insertOnly: false },
	org_profile: { groups: ['match'], insertOnly: false },
	payment: { groups: ['crypto', 'refunds'], insertOnly: true }
};

export type DoorbellDeps<TGroup extends string = JobGroup> = {
	readonly transport: DoorbellTransport<TGroup>;
	/** the ring runs here once the write commits, so a write never waits on the transport. */
	readonly deferred: Deferred;
	/** the group a run is running: its own writes ring nothing. */
	readonly running?: TGroup;
	/** table rules to ring against; defaults to `DEFAULT_TABLE_GROUPS`. */
	readonly tableGroups?: TableDoorbellMap<TGroup>;
};

/**
 * `client`, ringing once per group after each `execute` or `batch` that committed and changed rows
 * in a table that group reads. a read, a write that changed nothing and a write that threw ring
 * nothing.
 */
export function ringingClient<TGroup extends string = JobGroup>(
	client: Client,
	deps: DoorbellDeps<TGroup>
): Client {
	const tableGroups = deps.tableGroups ?? (DEFAULT_TABLE_GROUPS as TableDoorbellMap<TGroup>);
	const ring = (written: readonly { sql: string; rowsAffected: number }[]) => {
		const groups = new Set<TGroup>();
		for (const { sql, rowsAffected } of written) {
			if (rowsAffected === 0) continue;
			const write = writeOf(sql);
			const owed = write === null ? undefined : tableGroups[write.table];
			if (owed === undefined || (owed.insertOnly && !write?.inserts)) continue;
			for (const group of owed.groups) if (group !== deps.running) groups.add(group);
		}
		if (groups.size === 0) return;
		deps.deferred.waitUntil(Promise.all([...groups].map((group) => deps.transport.ring(group))));
	};
	return {
		get closed() {
			return client.closed;
		},
		get protocol() {
			return client.protocol;
		},
		close: () => client.close(),
		reconnect: () => client.reconnect(),
		async execute(statement: InStatement | string, args?: InArgs): Promise<ResultSet> {
			const result =
				typeof statement === 'string'
					? await client.execute(statement, args)
					: await client.execute(statement);
			ring([{ sql: sqlOf(statement), rowsAffected: result.rowsAffected }]);
			return result;
		},
		async batch(statements, mode) {
			const results = await client.batch(statements, mode);
			ring(
				results.map((result, i) => ({
					sql: sqlOf(statements[i] ?? ''),
					rowsAffected: result.rowsAffected
				}))
			);
			return results;
		},
		migrate: (statements) => client.migrate(statements),
		transaction: (mode) => client.transaction(mode),
		executeMultiple: (sql) => client.executeMultiple(sql),
		sync: () => client.sync()
	} as Client;
}

/** the database `client` is over, as a run's own handle: its writes ring nothing for `group`. */
export function runHandle<TGroup extends string = JobGroup>(
	client: Client,
	deps: DoorbellDeps<TGroup>,
	group: TGroup
) {
	return createDb(ringingClient(client, { ...deps, running: group }));
}

function sqlOf(statement: InStatement | [string, InArgs?]): string {
	if (typeof statement === 'string') return statement;
	if (Array.isArray(statement)) return statement[0];
	return statement.sql;
}

/** the table an `insert`, `replace`, `update` or `delete` names, as drizzle and hand SQL spell it. */
function writeOf(sql: string): { table: string; inserts: boolean } | null {
	const match =
		/^\s*(insert(?:\s+or\s+\w+)?\s+into|replace\s+into|update(?:\s+or\s+\w+)?|delete\s+from)\s+[`"[]?(\w+)/i.exec(
			sql
		);
	if (match === null || match[2] === undefined) return null;
	return { table: match[2], inserts: /^(insert|replace)/i.test(match[1] ?? '') };
}
