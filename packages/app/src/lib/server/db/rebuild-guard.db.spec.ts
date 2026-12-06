import { describe, expect, it } from 'vitest';
import { MIGRATIONS, openUnmigrated } from './database.testing';
import { applyMigrations, type Migration } from './migrate';

// the foreign key guard every rebuild migration carries (CONTRIBUTING.md -> Migrations, and rule 2
// in ./schema.ts). a rebuild's closing `PRAGMA defer_foreign_keys=false` can discard the
// violations deferred so far, so a host that applies the files with its own tool, and never
// runs `applyMigrations`'s check before the commit, would commit a lost parent row's children
// orphaned. the guard is plain SQL inside the file, so the file refuses an orphan wherever it runs.

/** the guard as CONTRIBUTING.md gives it, ending at the closing `=false` that follows it. */
const GUARD = `CREATE TABLE \`__fk_guard\` (\`orphans\` integer NOT NULL, CONSTRAINT "foreign_keys_point_at_nothing" CHECK("orphans" = 0)) STRICT;--> statement-breakpoint
INSERT INTO \`__fk_guard\` (\`orphans\`) SELECT count(*) FROM pragma_foreign_key_check;--> statement-breakpoint
DROP TABLE \`__fk_guard\`;--> statement-breakpoint
`;

/** the newest file on main when the guard landed; the rule covers every file after it. */
const CUT_OFF = '0047_sponsor_readiness_and_form_contribution.sql';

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
 * a client whose write transactions answer `PRAGMA foreign_key_check` with no rows, so
 * `applyMigrations` commits exactly what the file allows: the way a host applying the files with its
 * own tool does.
 */
function withoutHostCheck<T extends object>(client: T): T {
	return new Proxy(client, {
		get(target, key) {
			if (key !== 'transaction') {
				const value = Reflect.get(target, key, target);
				return typeof value === 'function' ? value.bind(target) : value;
			}
			return async (...args: unknown[]) => {
				const tx = await (
					target as { transaction: (...a: unknown[]) => Promise<Record<string, unknown>> }
				).transaction(...args);
				return new Proxy(tx, {
					get(inner, name) {
						const value = Reflect.get(inner, name, inner);
						if (name === 'execute') {
							return async (stmt: unknown) =>
								stmt === 'PRAGMA foreign_key_check'
									? { rows: [] }
									: (value as (s: unknown) => unknown).call(inner, stmt);
						}
						return typeof value === 'function' ? value.bind(inner) : value;
					}
				});
			};
		}
	});
}

describe('the in-file foreign key guard', () => {
	it('refuses a rebuild that loses a parent row, rolls the file back and does not record it', async () => {
		const client = await openUnmigrated();
		const lossy = rebuild('0001_lossy.sql', '', GUARD);

		await expect(applyMigrations(withoutHostCheck(client), [PARENT, lossy])).rejects.toThrow(
			/0001_lossy\.sql/
		);

		const parents = await client.execute('SELECT id FROM parent');
		expect(parents.rows.map((r) => r.id)).toEqual(['p']);
		const objects = await client.execute(
			`SELECT name FROM sqlite_schema WHERE name IN ('__new_parent', '__fk_guard')`
		);
		expect(objects.rows).toEqual([]);
		const recorded = await client.execute('SELECT name FROM d1_migrations');
		expect(recorded.rows.map((r) => r.name)).toEqual(['0000_parent.sql']);
	});

	it('names the check that refused', async () => {
		const client = await openUnmigrated();
		const lossy = rebuild('0001_lossy.sql', '', GUARD);

		const failure = await applyMigrations(withoutHostCheck(client), [PARENT, lossy]).catch(
			(e: Error) => e
		);

		expect(String((failure as Error).cause)).toContain('foreign_keys_point_at_nothing');
	});

	it('is what refuses: the same file without it commits the orphan when the host never checks', async () => {
		const client = await openUnmigrated();
		const unguarded = rebuild('0001_lossy.sql', '', '');

		await applyMigrations(withoutHostCheck(client), [PARENT, unguarded]);

		const orphans = await client.execute('PRAGMA foreign_key_check');
		expect(orphans.rows).toHaveLength(1);
	});

	it('lets a rebuild that copies every row pass, leaving no guard object behind', async () => {
		const client = await openUnmigrated();
		const keeping = rebuild('0001_keeping.sql', COPY, GUARD);

		expect(await applyMigrations(withoutHostCheck(client), [PARENT, keeping])).toEqual([
			'0000_parent.sql',
			'0001_keeping.sql'
		]);

		const objects = await client.execute(
			`SELECT name FROM sqlite_schema WHERE name LIKE '%fk_guard%' OR name LIKE '__new_%'`
		);
		expect(objects.rows).toEqual([]);
		const children = await client.execute('SELECT parent_id FROM child');
		expect(children.rows.map((r) => r.parent_id)).toEqual(['p']);
	});
});

/** why `file` fails the rule, or null: a rebuild file's guard sits after its last rename, before its closing `=false`. */
function missingGuard(sql: string): string | null {
	if (!/PRAGMA\s+defer_foreign_keys\s*=\s*true/i.test(sql)) return null;
	const closing = sql.search(
		/PRAGMA\s+defer_foreign_keys\s*=\s*false(?![\s\S]*PRAGMA\s+defer_foreign_keys\s*=\s*false)/i
	);
	if (closing < 0) return 'sets defer_foreign_keys=true and never closes it with =false';
	const before = sql.slice(0, closing);
	const create = before.search(
		/CREATE\s+TABLE\s+`?__fk_guard`?[^;]*CHECK\s*\(\s*"?orphans"?\s*=\s*0\s*\)/i
	);
	const fill = before.search(
		/INSERT\s+INTO\s+`?__fk_guard`?[^;]*SELECT\s+count\(\*\)\s+FROM\s+pragma_foreign_key_check/i
	);
	const drop = before.search(/DROP\s+TABLE\s+`?__fk_guard`?/i);
	if (create < 0 || fill < create || drop < fill) {
		return 'has no guard (create, fill from pragma_foreign_key_check, drop) before its closing =false';
	}
	const renames = [...before.matchAll(/RENAME\s+TO/gi)];
	const lastRename = renames.length > 0 ? (renames[renames.length - 1]?.index ?? -1) : -1;
	return create > lastRename ? null : 'puts its guard before the last rename';
}

describe('the rule over migrations/', () => {
	const after = MIGRATIONS.filter((m) => m.name > CUT_OFF);

	it('names a cut-off that is a file on main', () => {
		expect(MIGRATIONS.map((m) => m.name)).toContain(CUT_OFF);
	});

	it('holds for every rebuild file after the cut-off', () => {
		const failures = after.flatMap((m) => {
			const why = missingGuard(m.sql);
			return why ? [`${m.name} ${why}`] : [];
		});
		expect(failures).toEqual([]);
	});

	it('passes a rebuild fixture with the guard', () => {
		expect(missingGuard(rebuild('x.sql', COPY, GUARD).sql)).toBeNull();
	});

	it('fails a rebuild fixture without it', () => {
		expect(missingGuard(rebuild('x.sql', COPY, '').sql)).toMatch(/no guard/);
	});

	it('fails a fixture whose guard sits before the last rename', () => {
		const early = `PRAGMA defer_foreign_keys=true;
			${GUARD}ALTER TABLE a RENAME TO b;
			PRAGMA defer_foreign_keys=false;`;
		expect(missingGuard(early)).toMatch(/before the last rename/);
	});

	it('skips a file that defers nothing', () => {
		expect(missingGuard('CREATE TABLE t (id TEXT) STRICT;')).toBeNull();
	});
});
