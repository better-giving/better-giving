import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS, openUnmigrated } from './database.testing';
import type { Client } from '@libsql/client';
import { applyMigrations, type Migration } from './migrate';
import { causeChain } from './rejection';
import { rejectionCode } from './rejection.testing';

// the foreign key guard every rebuild migration carries (CONTRIBUTING.md → Migrations, and rule 2
// in ./schema.ts). a rebuild's closing `PRAGMA defer_foreign_keys=false` can discard the
// violations deferred so far, so a host that applies the files with its own tool, and never
// runs `applyMigrations`'s check before the commit, would commit a lost parent row's children
// orphaned. the guard is plain SQL inside the file, so the file refuses an orphan wherever it runs.

const GUARD_CREATE = `CREATE TABLE \`__fk_guard\` (\`orphans\` integer NOT NULL, CONSTRAINT "foreign_keys_point_at_nothing" CHECK("orphans" = 0)) STRICT;--> statement-breakpoint
`;
const GUARD_FILL = `INSERT INTO \`__fk_guard\` (\`orphans\`) SELECT count(*) FROM pragma_foreign_key_check;--> statement-breakpoint
`;
const GUARD_DROP = `DROP TABLE \`__fk_guard\`;--> statement-breakpoint
`;

/** the guard as CONTRIBUTING.md gives it, from its `CREATE` to its `DROP`; the closing `=false` follows. */
const GUARD = GUARD_CREATE + GUARD_FILL + GUARD_DROP;

/** the last file written before the guard existed; the rule covers every file after it. */
const CUT_OFF = '0000_initial_schema.sql';

const PARENT: Migration = {
	name: '0000_parent.sql',
	sql: `CREATE TABLE parent (id TEXT PRIMARY KEY) STRICT;
		CREATE TABLE child (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES parent(id)) STRICT;
		INSERT INTO parent VALUES ('p');
		INSERT INTO child VALUES ('c', 'p');`
};

const rebuild = (name: string, copy: string, guard: string): Migration => ({
	name,
	sql: `PRAGMA defer_foreign_keys=true;--> statement-breakpoint
CREATE TABLE __new_parent (id TEXT PRIMARY KEY, label TEXT) STRICT;--> statement-breakpoint
${copy}
DROP TABLE parent;--> statement-breakpoint
ALTER TABLE __new_parent RENAME TO parent;--> statement-breakpoint
${guard}PRAGMA defer_foreign_keys=false;`
});

const COPY = 'INSERT INTO __new_parent (id) SELECT id FROM parent;--> statement-breakpoint';

/**
 * applies each file the way a host's own tool does: one write transaction per file, the file's SQL
 * run as is, a commit after it, and no `PRAGMA foreign_key_check` of `applyMigrations`'s before the
 * commit. a file that throws is rolled back.
 */
async function applyLikeAHost(client: Client, migrations: Migration[]): Promise<void> {
	for (const { sql } of migrations) {
		const tx = await client.transaction('write');
		try {
			await tx.executeMultiple(sql);
			await tx.commit();
		} catch (error) {
			await tx.rollback();
			throw error;
		} finally {
			tx.close();
		}
	}
}

/** the guard as CONTRIBUTING.md's fenced `sql` block gives it, indentation removed. */
const documentedGuard = (): string => {
	const doc = readFileSync(new URL('../../../../../../CONTRIBUTING.md', import.meta.url), 'utf8');
	// the fence whose first statement creates the guard table, up to the next fence.
	const block = /```sql\n\s*(CREATE TABLE `__fk_guard`[\s\S]*?)\n\s*```/.exec(doc);
	if (!block?.[1]) throw new Error('CONTRIBUTING.md has no fenced sql block holding the guard');
	return `${block[1]
		.split('\n')
		.map((line) => line.trim())
		.filter(Boolean)
		.join('\n')}\n`;
};

describe('the guard constant', () => {
	it('is the guard CONTRIBUTING.md tells a rebuild to paste', () => {
		expect(documentedGuard()).toBe(GUARD);
	});
});

/** the parent's column names and both tables' rows, to compare before and after a file that rolls back. */
async function schemaAndRows(client: Client) {
	const columns = await client.execute(`SELECT name FROM pragma_table_info('parent') ORDER BY cid`);
	const parents = await client.execute('SELECT id FROM parent ORDER BY id');
	const children = await client.execute('SELECT id, parent_id FROM child ORDER BY id');
	return {
		parentColumns: columns.rows.map((r) => r.name),
		parents: parents.rows.map((r) => r.id),
		children: children.rows.map((r) => ({ id: r.id, parent_id: r.parent_id }))
	};
}

/**
 * a runner that logs a failed statement and carries on: each statement of the file on its own, an
 * error swallowed, then the commit.
 */
async function applyCarryingOn(client: Client, migrations: Migration[]): Promise<string[]> {
	const swallowed: string[] = [];
	for (const { sql } of migrations) {
		const tx = await client.transaction('write');
		try {
			for (const statement of sql.split('--> statement-breakpoint')) {
				if (statement.replace(/[\s;]+/g, '') === '') continue;
				try {
					await tx.execute(statement);
				} catch (error) {
					// swallowed, the way a runner that carries on does; kept so a spec reads what failed
					swallowed.push(causeChain(error).join(' <- '));
				}
			}
			await tx.commit();
		} finally {
			tx.close();
		}
	}
	return swallowed;
}

describe('the connection a file runs on', () => {
	it('enforces foreign keys, so the orphan specs below run against a database that checks them', async () => {
		const client = await openUnmigrated();
		await applyLikeAHost(client, [PARENT]);

		// the second transaction of the client, after one has closed: the connection a later file gets.
		const tx = await client.transaction('write');
		try {
			const setting = await tx.execute('PRAGMA foreign_keys');
			expect(setting.rows.map((r) => r.foreign_keys)).toEqual([1]);
			const refusal = await rejectionCode(() =>
				tx.execute(`INSERT INTO child VALUES ('o', 'gone')`)
			);
			expect(refusal).toContain('SQLITE_CONSTRAINT_FOREIGNKEY');
		} finally {
			await tx.rollback();
			tx.close();
		}
	});
});

describe('the in-file foreign key guard', () => {
	it('refuses a rebuild that loses a parent row by its own check, and rolls the file back', async () => {
		const client = await openUnmigrated();
		const lossy = rebuild('0001_lossy.sql', '', GUARD);
		await applyLikeAHost(client, [PARENT]);
		const before = await schemaAndRows(client);

		const refusal = await rejectionCode(() => applyLikeAHost(client, [lossy]));

		expect(refusal).toContain('SQLITE_CONSTRAINT_CHECK');
		expect(refusal).toContain('foreign_keys_point_at_nothing');
		expect(await schemaAndRows(client)).toEqual(before);
		expect(before.parentColumns).toEqual(['id']);
		const objects = await client.execute(
			`SELECT name FROM sqlite_schema WHERE name IN ('__new_parent', '__fk_guard')`
		);
		expect(objects.rows).toEqual([]);
	});

	it('is what refuses: the same file without it commits the orphan when the host never checks', async () => {
		const client = await openUnmigrated();
		const unguarded = rebuild('0001_lossy.sql', '', '');

		await applyLikeAHost(client, [PARENT, unguarded]);

		const orphans = await client.execute('PRAGMA foreign_key_check');
		expect(orphans.rows.map((r) => ({ table: r.table, parent: r.parent }))).toEqual([
			{ table: 'child', parent: 'parent' }
		]);
	});

	it('refuses through applyMigrations before its own foreign key check, leaving the file unrecorded', async () => {
		const client = await openUnmigrated();
		const lossy = rebuild('0001_lossy.sql', '', GUARD);

		const failure = await applyMigrations(client, [PARENT, lossy]).catch((error: unknown) => error);

		expect(failure).toBeInstanceOf(Error);
		expect((failure as Error).message).toBe('migration 0001_lossy.sql was not applied');
		const cause = await rejectionCode(() => Promise.reject((failure as Error).cause));
		expect(cause).toContain('SQLITE_CONSTRAINT_CHECK');
		expect(cause).toContain('foreign_keys_point_at_nothing');
		const recorded = await client.execute('SELECT name FROM d1_migrations');
		expect(recorded.rows.map((r) => r.name)).toEqual(['0000_parent.sql']);
	});

	it('lets a rebuild that copies every row pass, leaving no guard object behind', async () => {
		const client = await openUnmigrated();
		const keeping = rebuild('0001_keeping.sql', COPY, GUARD);

		await applyLikeAHost(client, [PARENT, keeping]);

		const objects = await client.execute(
			String.raw`SELECT name FROM sqlite_schema WHERE name LIKE '%fk\_guard%' ESCAPE '\' OR name LIKE '\_\_new\_%' ESCAPE '\'`
		);
		expect(objects.rows).toEqual([]);
		const children = await client.execute('SELECT parent_id FROM child');
		expect(children.rows.map((r) => r.parent_id)).toEqual(['p']);
		const parents = await client.execute('SELECT id, label FROM parent');
		expect(parents.rows.map((r) => ({ id: r.id, label: r.label }))).toEqual([
			{ id: 'p', label: null }
		]);
		expect((await schemaAndRows(client)).parentColumns).toEqual(['id', 'label']);
	});

	it('lets a guard filled with INSERT OR IGNORE commit the orphan: the ignore swallows the refusal', async () => {
		const client = await openUnmigrated();
		// no DROP, so the table the fill wrote to survives the commit for the spec to read.
		const ignoringFill = GUARD_FILL.replace('INSERT INTO', 'INSERT OR IGNORE INTO');
		expect(ignoringFill).not.toBe(GUARD_FILL);
		const ignoring = GUARD_CREATE + ignoringFill;

		await applyLikeAHost(client, [PARENT, rebuild('0001_lossy.sql', '', ignoring)]);

		// the fill ran and its row was refused silently: a plain INSERT would have rolled the file back.
		const filled = await client.execute('SELECT count(*) AS n FROM __fk_guard');
		expect(filled.rows.map((r) => r.n)).toEqual([0]);
		const orphans = await client.execute('PRAGMA foreign_key_check');
		expect(orphans.rows.map((r) => ({ table: r.table, parent: r.parent }))).toEqual([
			{ table: 'child', parent: 'parent' }
		]);
	});

	it('refuses the same DROP-less guard when its fill is a plain INSERT: the control for the ignore', async () => {
		const client = await openUnmigrated();
		await applyLikeAHost(client, [PARENT]);

		const refusal = await rejectionCode(() =>
			applyLikeAHost(client, [rebuild('0001_lossy.sql', '', GUARD_CREATE + GUARD_FILL)])
		);

		expect(refusal).toContain('SQLITE_CONSTRAINT_CHECK');
		expect(refusal).toContain('foreign_keys_point_at_nothing');
		const objects = await client.execute(
			`SELECT name FROM sqlite_schema WHERE name = '__fk_guard'`
		);
		expect(objects.rows).toEqual([]);
	});

	it('is defeated by ignore_check_constraints=ON: the CHECK stops refusing and the orphan commits', async () => {
		const client = await openUnmigrated();
		// no DROP, so the row the fill wrote survives the commit for the spec to read.
		const lossy = rebuild('0001_lossy.sql', '', GUARD_CREATE + GUARD_FILL);
		const ignoring = {
			...lossy,
			sql: `PRAGMA ignore_check_constraints=ON;--> statement-breakpoint\n${lossy.sql}`
		};

		await applyLikeAHost(client, [PARENT, ignoring]);

		// the fill counted the orphan and the CHECK let the nonzero count in.
		const filled = await client.execute('SELECT orphans FROM __fk_guard');
		expect(filled.rows.map((r) => r.orphans)).toEqual([1]);
		const orphans = await client.execute('PRAGMA foreign_key_check');
		expect(orphans.rows.map((r) => ({ table: r.table, parent: r.parent }))).toEqual([
			{ table: 'child', parent: 'parent' }
		]);
	});

	it('is defeated by a runner that carries on past the failed CHECK: the file commits its orphan', async () => {
		const client = await openUnmigrated();
		await applyLikeAHost(client, [PARENT]);

		const swallowed = await applyCarryingOn(client, [rebuild('0001_lossy.sql', '', GUARD)]);

		// the guard's fill is the one failure, and it was the CHECK that refused.
		expect(swallowed).toHaveLength(1);
		expect(swallowed[0]).toContain('SQLITE_CONSTRAINT_CHECK');
		expect(swallowed[0]).toContain('foreign_keys_point_at_nothing');
		const orphans = await client.execute('PRAGMA foreign_key_check');
		expect(orphans.rows.map((r) => ({ table: r.table, parent: r.parent }))).toEqual([
			{ table: 'child', parent: 'parent' }
		]);
	});

	it('refuses a rebuild that copies every row when an orphan was already there, and rolls it back', async () => {
		const client = await openUnmigrated();
		await applyLikeAHost(client, [PARENT]);
		await client.executeMultiple(
			`PRAGMA foreign_keys=OFF; INSERT INTO child VALUES ('o', 'gone'); PRAGMA foreign_keys=ON;`
		);
		expect((await client.execute('PRAGMA foreign_key_check')).rows).toHaveLength(1);
		const before = await schemaAndRows(client);

		const refusal = await rejectionCode(() =>
			applyLikeAHost(client, [rebuild('0001_keeping.sql', COPY, GUARD)])
		);

		expect(refusal).toContain('SQLITE_CONSTRAINT_CHECK');
		expect(refusal).toContain('foreign_keys_point_at_nothing');
		expect(await schemaAndRows(client)).toEqual(before);
	});

	it('is what refuses a pre-existing orphan: the same file without it commits and leaves the orphan', async () => {
		const client = await openUnmigrated();
		await applyLikeAHost(client, [PARENT]);
		await client.executeMultiple(
			`PRAGMA foreign_keys=OFF; INSERT INTO child VALUES ('o', 'gone'); PRAGMA foreign_keys=ON;`
		);

		await applyLikeAHost(client, [rebuild('0001_keeping.sql', COPY, '')]);

		const orphans = await client.execute('PRAGMA foreign_key_check');
		expect(orphans.rows.map((r) => ({ table: r.table, parent: r.parent }))).toEqual([
			{ table: 'child', parent: 'parent' }
		]);
		expect((await schemaAndRows(client)).parentColumns).toEqual(['id', 'label']);
	});
});

const stripComments = (sql: string): string =>
	sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');

/** why `sql` fails the rule, or null: a rebuild's guard sits after its last rename, before its closing `=false`. */
function missingGuard(raw: string): string | null {
	const sql = stripComments(raw);
	if (!/__new_|RENAME\s+TO/i.test(sql)) return null;
	if (!/PRAGMA\s+defer_foreign_keys\s*=\s*true/i.test(sql)) {
		return 'rebuilds a table without PRAGMA defer_foreign_keys=true';
	}
	const closing = sql.search(
		/PRAGMA\s+defer_foreign_keys\s*=\s*false(?![\s\S]*PRAGMA\s+defer_foreign_keys\s*=\s*false)/i
	);
	if (closing < 0) return 'sets defer_foreign_keys=true and never closes it with =false';
	const create = sql.search(
		/CREATE\s+TABLE\s+`?__fk_guard`?[^;]*CONSTRAINT\s+"?foreign_keys_point_at_nothing"?\s+CHECK\s*\(\s*"?orphans"?\s*=\s*0\s*\)\s*\)\s*STRICT\b/i
	);
	// the whole statement, ending at `pragma_foreign_key_check;`: a table argument, a WHERE or a
	// LIMIT after it narrows the check to less than the database, and `OR IGNORE` swallows its refusal.
	const fill = sql.search(
		/INSERT\s+INTO\s+`?__fk_guard`?\s*\(\s*`?orphans`?\s*\)\s+SELECT\s+count\(\*\)\s+FROM\s+pragma_foreign_key_check\s*;/i
	);
	const drop = /DROP\s+TABLE\s+`?__fk_guard`?\s*;?/i.exec(sql);
	if (create < 0) return 'has no __fk_guard table that refuses a nonzero orphan count';
	if (fill < 0) return 'never fills __fk_guard from the whole of pragma_foreign_key_check';
	if (fill < create) return 'fills __fk_guard before creating it';
	if (!drop) return 'never drops __fk_guard';
	if (drop.index < fill) return 'drops __fk_guard before filling it';
	if (drop.index > closing) return 'leaves __fk_guard past its closing =false';
	// create, fill and drop are three statements and nothing else: one between them can orphan a
	// row the count already passed, or change what it counted.
	const guardStatements = sql
		.slice(create, drop.index + drop[0].length)
		.split(';')
		.filter((statement) => statement.trim() !== '');
	if (guardStatements.length !== 3) {
		return 'has a statement inside its guard, between the create and the drop of __fk_guard';
	}
	// a file with two rebuilds shares one deferral, so a second rebuild's rename can follow the closing
	// `=false`: every rename in the file, wherever it sits, must come before the guard.
	const renames = [...sql.matchAll(/RENAME\s+TO/gi)];
	const lastRename = renames.length > 0 ? (renames[renames.length - 1]?.index ?? -1) : -1;
	if (create < lastRename) return 'puts its guard before the last rename';
	// the guard follows every recreated trigger and index, and nothing after it changes data: a later
	// statement could orphan a row the guard already counted or leave an object it did not see.
	const afterGuard = sql.slice(drop.index + drop[0].length, closing);
	if (/\bCREATE\s+(?:TEMP(?:ORARY)?\s+)?(?:UNIQUE\s+)?(?:TRIGGER|INDEX)\b/i.test(afterGuard)) {
		return 'recreates a trigger or index between its guard and its closing =false';
	}
	if (afterGuard.replace(/[\s;]+/g, '') !== '') {
		return 'has a statement between its guard and its closing =false';
	}
	return null;
}

const NO_GUARD = 'has no __fk_guard table that refuses a nonzero orphan count';

const REBUILD_SYNTHETIC_NAME = '0001_entry_group_rebuild.sql';

const SYNTHETIC_ENTRY_GROUP_REBUILD = `PRAGMA defer_foreign_keys=true;--> statement-breakpoint
CREATE TABLE \`__new_entry_group\` (
	\`id\` text PRIMARY KEY NOT NULL,
	\`source_type\` text NOT NULL,
	\`source_id\` text NOT NULL,
	\`currency\` text NOT NULL,
	\`occurred_at\` integer NOT NULL,
	\`created_at\` integer NOT NULL,
	\`memo\` text,
	CONSTRAINT "entry_group_source_type_check" CHECK("source_type" in ('payment', 'donation', 'refund', 'fee', 'adjustment')),
	CONSTRAINT "entry_group_currency_check" CHECK(length("currency") = 3 and "currency" = upper("currency") and "currency" glob '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "entry_group_source_id_not_empty_check" CHECK(length("source_id") > 0)
) STRICT;--> statement-breakpoint
INSERT INTO \`__new_entry_group\`("id", "source_type", "source_id", "currency", "occurred_at", "created_at", "memo") SELECT "id", "source_type", "source_id", "currency", "occurred_at", "created_at", "memo" FROM \`entry_group\`;--> statement-breakpoint
DROP TABLE \`entry_group\`;--> statement-breakpoint
ALTER TABLE \`__new_entry_group\` RENAME TO \`entry_group\`;--> statement-breakpoint
CREATE UNIQUE INDEX \`entry_group_source_idx\` ON \`entry_group\` (\`source_type\`,\`source_id\`);--> statement-breakpoint
CREATE INDEX \`entry_group_occurred_at_idx\` ON \`entry_group\` (\`occurred_at\`);--> statement-breakpoint
CREATE INDEX \`entry_group_created_at_idx\` ON \`entry_group\` (\`created_at\`,\`source_id\`);--> statement-breakpoint
PRAGMA defer_foreign_keys=false;`;

const real = (name: string): string => {
	const found = MIGRATIONS.find((m) => m.name === name);
	if (!found) throw new Error(`no migration named ${name} on disk`);
	return found.sql;
};

/** `file` with `guard` pasted before its last closing `PRAGMA defer_foreign_keys=false`. */
const withGuard = (file: string, guard: string): string => {
	const closing = file.lastIndexOf('PRAGMA defer_foreign_keys=false');
	expect(closing).toBeGreaterThan(0);
	return `${file.slice(0, closing)}${guard}${file.slice(closing)}`;
};

/** the numeric prefix, so `0000_a` and `0000_z` are the same number whatever their letters sort to. */
const number = (name: string): number => Number.parseInt(name.slice(0, 4), 10);

const isAfterCutOff = (name: string): boolean => number(name) > number(CUT_OFF);

/** one `<name> <why>` line per rebuild file after the cut-off that lacks the guard. */
const unguardedAfterCutOff = (migrations: Migration[]): string[] =>
	migrations
		.filter((m) => isAfterCutOff(m.name))
		.flatMap((m) => {
			const why = missingGuard(m.sql);
			return why ? [`${m.name} ${why}`] : [];
		});

describe('a synthetic entry_group rebuild with the documented guard pasted last', () => {
	/** the squashed schema applied and seeded with a ledger line whose group the rebuild recreates. */
	async function seededBase(): Promise<{ client: Client; before: Migration[] }> {
		const client = await openUnmigrated();
		const before = MIGRATIONS;
		await applyMigrations(client, before);
		const account = await client.execute('SELECT id FROM account WHERE is_postable = 1 LIMIT 1');
		await client.execute({
			sql: `INSERT INTO entry_group (id, source_type, source_id, currency, occurred_at, created_at)
				VALUES ('g', 'adjustment', 's', 'USD', 1, 1)`,
			args: []
		});
		await client.execute({
			sql: `INSERT INTO ledger_entry (id, entry_group_id, account_id, amount_minor) VALUES ('l', 'g', ?, 100)`,
			args: [account.rows[0]?.id as string]
		});
		return { client, before };
	}

	const guarded = (copyStripped: boolean): Migration => {
		const file = withGuard(SYNTHETIC_ENTRY_GROUP_REBUILD, GUARD);
		const copy = /INSERT INTO `__new_entry_group`[^\n]*?--> statement-breakpoint\n/;
		const sql = copyStripped ? file.replace(copy, '') : file;
		expect(sql === file).toBe(!copyStripped);
		return { name: REBUILD_SYNTHETIC_NAME, sql };
	};

	it('commits through applyMigrations on a seeded chain, leaving no guard object and the ledger line', async () => {
		const { client, before } = await seededBase();

		const applied = await applyMigrations(client, [...before, guarded(false)]);

		expect(applied).toEqual([REBUILD_SYNTHETIC_NAME]);
		const guardObjects = await client.execute(
			`SELECT name FROM sqlite_schema WHERE name = '__fk_guard'`
		);
		expect(guardObjects.rows).toEqual([]);
		const lines = await client.execute('SELECT entry_group_id FROM ledger_entry');
		expect(lines.rows.map((r) => r.entry_group_id)).toEqual(['g']);
		const groups = await client.execute('SELECT id FROM entry_group');
		expect(groups.rows.map((r) => r.id)).toEqual(['g']);
	});

	it('refuses by its own CHECK when a copy loses the group a ledger line names, and records nothing', async () => {
		const { client, before } = await seededBase();

		const failure = await applyMigrations(client, [...before, guarded(true)]).catch(
			(error: unknown) => error
		);

		expect((failure as Error).message).toBe(`migration ${REBUILD_SYNTHETIC_NAME} was not applied`);
		const cause = await rejectionCode(() => Promise.reject((failure as Error).cause));
		expect(cause).toContain('SQLITE_CONSTRAINT_CHECK');
		expect(cause).toContain('foreign_keys_point_at_nothing');
		const recorded = await client.execute({
			sql: 'SELECT name FROM d1_migrations WHERE name = ?',
			args: [REBUILD_SYNTHETIC_NAME]
		});
		expect(recorded.rows).toEqual([]);
		const groups = await client.execute('SELECT id FROM entry_group');
		expect(groups.rows.map((r) => r.id)).toEqual(['g']);
	});
});

describe('the rule over migrations/', () => {
	it.each([
		['0001_next.sql', true],
		['0100_later.sql', true],
		['0000_a_collision.sql', false],
		['0000_z_collision.sql', false]
	])('counts %s after the cut-off: %s', (name, expected) => {
		expect(isAfterCutOff(name)).toBe(expected);
	});

	it('names every migration NNNN_, so none escapes the cut-off as NaN', () => {
		const misnamed = MIGRATIONS.map((m) => m.name).filter((name) => !/^\d{4}_/.test(name));
		expect(misnamed).toEqual([]);
	});

	it('names a cut-off that is a file on main', () => {
		expect(
			MIGRATIONS.map((m) => m.name),
			`${CUT_OFF} is gone (a squash?): re-point CUT_OFF at the newest file the guard does not cover`
		).toContain(CUT_OFF);
	});

	it('holds for every rebuild file after the cut-off (vacuous until one exists)', () => {
		expect(unguardedAfterCutOff(MIGRATIONS)).toEqual([]);
	});

	it('reports an unguarded rebuild appended to the real migrations, through the same filter', () => {
		const withLossy = [...MIGRATIONS, rebuild('9999_unguarded.sql', COPY, '')];
		expect(unguardedAfterCutOff(withLossy)).toEqual([`9999_unguarded.sql ${NO_GUARD}`]);
		expect(unguardedAfterCutOff([...MIGRATIONS, rebuild('9999_guarded.sql', COPY, GUARD)])).toEqual(
			[]
		);
	});

	it('reports an unguarded rebuild after the cut-off by name, and skips guarded ones and those at or before it', () => {
		const files = [
			rebuild('0000_initial_schema.sql', COPY, ''),
			rebuild('0000_z_collision.sql', COPY, ''),
			rebuild('0001_unguarded.sql', COPY, ''),
			rebuild('0002_guarded.sql', COPY, GUARD),
			{ name: '0003_no_rebuild.sql', sql: 'CREATE TABLE t (id TEXT) STRICT;' }
		];
		expect(unguardedAfterCutOff(files)).toEqual([`0001_unguarded.sql ${NO_GUARD}`]);
	});

	it('reports an unguarded synthetic entry_group rebuild fixture', () => {
		expect(missingGuard(SYNTHETIC_ENTRY_GROUP_REBUILD)).toBe(NO_GUARD);
	});

	it('passes the synthetic entry_group rebuild once the guard is pasted before its closing =false', () => {
		expect(missingGuard(withGuard(SYNTHETIC_ENTRY_GROUP_REBUILD, GUARD))).toBeNull();
	});

	it('leaves a real file that rebuilds nothing alone', () => {
		expect(missingGuard(real(CUT_OFF))).toBeNull();
	});

	it('passes a rebuild fixture with the guard', () => {
		expect(missingGuard(rebuild('x.sql', COPY, GUARD).sql)).toBeNull();
	});

	it('fails a rebuild fixture without it', () => {
		expect(missingGuard(rebuild('x.sql', COPY, '').sql)).toBe(NO_GUARD);
	});

	it('fails a fixture whose guard sits before the last rename', () => {
		const early = `PRAGMA defer_foreign_keys=true;
			${GUARD}ALTER TABLE a RENAME TO b;
			PRAGMA defer_foreign_keys=false;`;
		expect(missingGuard(early)).toMatch(/before the last rename/);
	});

	// drizzle wraps only a file's first rebuild, so a second one shares the one deferral.
	const secondRebuild = `CREATE TABLE __new_child (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES parent(id)) STRICT;--> statement-breakpoint
INSERT INTO __new_child SELECT id, parent_id FROM child;--> statement-breakpoint
DROP TABLE child;--> statement-breakpoint
ALTER TABLE __new_child RENAME TO child;--> statement-breakpoint
`;
	/** the first rebuild, then the second, each followed by the guard where `guardAfter` says. */
	const twoRebuilds = (guardAfter: 'first' | 'second'): string => {
		const first = rebuild('x.sql', COPY, guardAfter === 'first' ? GUARD : '').sql;
		return first.replace(
			'PRAGMA defer_foreign_keys=false;',
			`${secondRebuild}${guardAfter === 'second' ? GUARD : ''}PRAGMA defer_foreign_keys=false;`
		);
	};

	it('passes two rebuilds with the guard last', () => {
		expect(missingGuard(twoRebuilds('second'))).toBeNull();
	});

	it('fails two rebuilds with the guard between them', () => {
		expect(missingGuard(twoRebuilds('first'))).toMatch(/before the last rename/);
	});

	it("fails a second rebuild that follows the first one's guard and closing =false", () => {
		const closedEarly = `${rebuild('x.sql', COPY, GUARD).sql}\n${secondRebuild}`;
		expect(missingGuard(closedEarly)).toMatch(/before the last rename/);
	});

	it('fails a guard placed after the closing =false', () => {
		const late = `${rebuild('x.sql', COPY, '').sql}\n${GUARD}`;
		expect(missingGuard(late)).toMatch(/past its closing/);
	});

	it('passes a rebuild that recreates triggers before its guard', () => {
		const trigger = `CREATE TRIGGER t_guard BEFORE INSERT ON parent
BEGIN
	SELECT RAISE(ABORT, 'no');
END;--> statement-breakpoint
`;
		expect(missingGuard(rebuild('x.sql', COPY, `${trigger}${GUARD}`).sql)).toBeNull();
	});

	it('fails a rebuild that recreates a trigger after its guard', () => {
		const trigger = `CREATE TRIGGER t_guard BEFORE INSERT ON parent
BEGIN
	SELECT RAISE(ABORT, 'no');
END;--> statement-breakpoint
`;
		expect(missingGuard(rebuild('x.sql', COPY, `${GUARD}${trigger}`).sql)).toMatch(
			/recreates a trigger or index/
		);
	});

	it.each([
		'CREATE INDEX parent_label_idx ON parent (label);',
		'CREATE UNIQUE INDEX parent_label_uniq ON parent (label);'
	])('fails a fixture with %s after the guard', (statement) => {
		const guard = `${GUARD}${statement}--> statement-breakpoint\n`;
		expect(missingGuard(rebuild('x.sql', COPY, guard).sql)).toMatch(/recreates a trigger or index/);
	});

	it('passes a rebuild that recreates an index before its guard', () => {
		const index = 'CREATE INDEX parent_label_idx ON parent (label);--> statement-breakpoint\n';
		expect(missingGuard(rebuild('x.sql', COPY, `${index}${GUARD}`).sql)).toBeNull();
	});

	it('passes a rebuild whose reference data follows the closing =false', () => {
		const seeded = `${rebuild('x.sql', COPY, GUARD).sql}\n--> statement-breakpoint\nINSERT INTO parent (id) VALUES ('seed');`;
		expect(missingGuard(seeded)).toBeNull();
	});

	it('fails a fixture that never closes the deferral with =false', () => {
		const open = rebuild('x.sql', COPY, GUARD).sql.replace('PRAGMA defer_foreign_keys=false;', '');
		expect(missingGuard(open)).toMatch(/never closes it/);
	});

	it('fails a fixture that fills the guard before creating it', () => {
		const guard = GUARD_FILL + GUARD_CREATE + GUARD_DROP;
		expect(missingGuard(rebuild('x.sql', COPY, guard).sql)).toMatch(
			/fills __fk_guard before creating/
		);
	});

	it('fails a fixture that drops the guard before filling it', () => {
		const guard = GUARD_CREATE + GUARD_DROP + GUARD_FILL;
		expect(missingGuard(rebuild('x.sql', COPY, guard).sql)).toMatch(
			/drops __fk_guard before filling/
		);
	});

	it('fails a fixture that never drops the guard', () => {
		const guard = GUARD_CREATE + GUARD_FILL;
		expect(missingGuard(rebuild('x.sql', COPY, guard).sql)).toMatch(/never drops/);
	});

	it('fails a fixture whose check does not demand zero orphans', () => {
		const guard = GUARD.replace('"orphans" = 0', '"orphans" <> 0');
		expect(guard).not.toBe(GUARD);
		expect(missingGuard(rebuild('x.sql', COPY, GUARD).sql)).toBeNull();
		expect(missingGuard(rebuild('x.sql', COPY, guard).sql)).toBe(NO_GUARD);
	});

	it.each([
		['renames its constraint', GUARD.replace('foreign_keys_point_at_nothing', 'orphans_are_fine')],
		['drops the STRICT suffix', GUARD.replace(') STRICT;', ');')]
	])('fails a fixture whose guard table %s', (_label, guard) => {
		expect(guard).not.toBe(GUARD);
		expect(missingGuard(rebuild('x.sql', COPY, GUARD).sql)).toBeNull();
		expect(missingGuard(rebuild('x.sql', COPY, guard).sql)).toBe(NO_GUARD);
	});

	it.each([
		['one table only', "pragma_foreign_key_check('t');", 'pragma_foreign_key_check'],
		['a WHERE 0', 'pragma_foreign_key_check WHERE 0;', 'pragma_foreign_key_check'],
		['a LIMIT 0', 'pragma_foreign_key_check LIMIT 0;', 'pragma_foreign_key_check']
	])('fails a fixture whose guard counts %s', (_label, from) => {
		const guard = GUARD_CREATE + GUARD_FILL.replace(/pragma_foreign_key_check;/, from) + GUARD_DROP;
		expect(missingGuard(rebuild('x.sql', COPY, guard).sql)).toMatch(/never fills/);
	});

	it('fails a fixture whose guard fills with INSERT OR IGNORE', () => {
		const guard =
			GUARD_CREATE + GUARD_FILL.replace('INSERT INTO', 'INSERT OR IGNORE INTO') + GUARD_DROP;
		expect(missingGuard(rebuild('x.sql', COPY, guard).sql)).toMatch(/never fills/);
	});

	it.each([
		'INSERT INTO parent (id) VALUES ("x");',
		'UPDATE parent SET id = "x";',
		'DELETE FROM parent;',
		'DROP TABLE child;',
		'REPLACE INTO parent (id) VALUES ("x");',
		'CREATE TABLE extra (id TEXT) STRICT;',
		'CREATE VIEW parent_ids AS SELECT id FROM parent;',
		'ALTER TABLE parent ADD COLUMN note TEXT;'
	])('fails a fixture with %s between the guard and the closing =false', (statement) => {
		const guard = `${GUARD}${statement}--> statement-breakpoint\n`;
		expect(missingGuard(rebuild('x.sql', COPY, guard).sql)).toMatch(/between its guard/);
	});

	it.each([
		['between its create and fill', (s: string) => GUARD_CREATE + s + GUARD_FILL + GUARD_DROP],
		['between its fill and drop', (s: string) => GUARD_CREATE + GUARD_FILL + s + GUARD_DROP]
	])(
		'fails a fixture with a statement %s: it can orphan a row the count already passed',
		(_label, place) => {
			const guard = place('DELETE FROM parent;--> statement-breakpoint\n');
			expect(missingGuard(rebuild('x.sql', COPY, guard).sql)).toMatch(/inside its guard/);
		}
	);

	it('fails a rename after the guard, as a guard before the last rename', () => {
		const guard = `${GUARD}ALTER TABLE parent RENAME TO parent2;--> statement-breakpoint\n`;
		expect(missingGuard(rebuild('x.sql', COPY, guard).sql)).toMatch(/before the last rename/);
	});

	it('fails a fixture whose guard is commented out with --', () => {
		const commented = GUARD.trimEnd()
			.split('\n')
			.map((line) => `-- ${line}`)
			.join('\n');
		const guard = `${commented}\n`;
		expect(missingGuard(rebuild('x.sql', COPY, GUARD).sql)).toBeNull();
		expect(missingGuard(rebuild('x.sql', COPY, guard).sql)).toBe(NO_GUARD);
	});

	it('fails a fixture whose guard sits in a block comment', () => {
		const guard = `/*\n${GUARD}*/\n`;
		expect(missingGuard(rebuild('x.sql', COPY, GUARD).sql)).toBeNull();
		expect(missingGuard(rebuild('x.sql', COPY, guard).sql)).toBe(NO_GUARD);
	});

	it('fails a rebuild that keeps the emitted foreign_keys=OFF instead of deferring', () => {
		const emitted = rebuild('x.sql', COPY, GUARD).sql.replace(
			'PRAGMA defer_foreign_keys=true;',
			'PRAGMA foreign_keys=OFF;'
		);
		expect(missingGuard(emitted)).toMatch(/without PRAGMA defer_foreign_keys=true/);
	});

	it('fails a rebuild with no pragma at all', () => {
		const bare = `CREATE TABLE __new_t (id TEXT) STRICT;
			DROP TABLE t;
			ALTER TABLE __new_t RENAME TO t;`;
		expect(missingGuard(bare)).toMatch(/without PRAGMA defer_foreign_keys=true/);
	});

	it('skips a file that rebuilds nothing', () => {
		expect(missingGuard('CREATE TABLE t (id TEXT) STRICT;')).toBeNull();
	});
});
