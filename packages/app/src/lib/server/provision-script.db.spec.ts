import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS, openUnmigrated } from './db/database.testing';
import { applyMigrations } from './db/migrate';

// the real entry, `scripts/provision.ts`, run as the `db:provision` script runs it (`node
// scripts/provision.ts`, from this package) against a libSQL file: what `runProvision`'s
// specs cannot see is the script's own wiring: `process.argv`, `process.env`, stdout against stderr,
// and the exit status. `provision.db.spec.ts` holds the command's behaviour; this holds only that.

const PACKAGE_ROOT = resolve(import.meta.dirname, '../../..');
const PIN = 'https://donate.example.org';
// a case runs the script up to twice inside the describe's 60s limit, so a hung child dies before the limit does.
const CHILD_TIMEOUT = 25_000;
const ORG_FLAGS = [
	'--registered-name',
	'Riverbank Trust',
	'--tax-id',
	'12-3456789',
	'--address',
	'1 River Rd',
	'--city',
	'Springfield',
	'--country',
	'United States',
	'--notification-email',
	'giving@riverbank.example',
	'--member-email',
	'nadia@riverbank.example'
];

/** a migrated scratch file: the `DATABASE_URL` naming it, and a handle to read it back. */
async function scratch() {
	const client = await openUnmigrated();
	await applyMigrations(client, MIGRATIONS);
	const list = await client.execute('pragma database_list');
	return { client, url: pathToFileURL(String(list.rows[0]?.file)).href };
}

/** the script as a child process with only `env`, so nothing of the test runner's own `DATABASE_URL` leaks in. */
function script(args: readonly string[], env: Record<string, string>) {
	return new Promise<{ code: number | null; stdout: string; stderr: string }>((done) => {
		execFile(
			process.execPath,
			['scripts/provision.ts', ...args],
			{
				cwd: PACKAGE_ROOT,
				// NODE_NO_WARNINGS keeps a node or vite warning off stderr, so "nothing on stderr" is the script's own silence.
				env: { PATH: process.env.PATH ?? '', NODE_NO_WARNINGS: '1', ...env },
				timeout: CHILD_TIMEOUT,
				killSignal: 'SIGKILL'
			},
			(error, stdout, stderr) => {
				const code = error === null ? 0 : typeof error.code === 'number' ? error.code : null;
				done({ code, stdout, stderr });
			}
		);
	});
}

// each case starts vite in a child process, 2 to 5 seconds alone and longer beside the rest of the
// suite, so the default five-second limit is not enough.
describe('scripts/provision.ts', { timeout: 60_000 }, () => {
	it('prints the link and the key on stdout and nothing on stderr, exits 0, and a rerun says already set up', async () => {
		const made = await scratch();
		const env = { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN };
		const args = [...ORG_FLAGS, '--website', 'https://give.riverbank.example'];

		const first = await script(args, env);

		expect(first.code).toBe(0);
		expect(first.stderr).toBe('');
		expect(first.stdout).toMatch(
			/^Invitation link .*: https:\/\/donate\.example\.org\/join\?token=[0-9a-f]{64}$/m
		);
		expect(first.stdout).toMatch(/^Connector key .*: bgc_[A-Za-z0-9_-]{43}$/m);
		const rows = await made.client.execute('select count(*) n from org_profile');
		expect(Number(rows.rows[0]?.n)).toBe(1);

		const second = await script(args, env);

		expect(second.code).toBe(0);
		expect(second.stderr).toBe('');
		expect(second.stdout).toContain('Already set up for Riverbank Trust. Nothing was changed.');
		expect(second.stdout).not.toMatch(/token=|bgc_[A-Za-z0-9_-]{43}/);
	});

	it('migrates an empty database file itself, then provisions it', async () => {
		const empty = await openUnmigrated();
		const list = await empty.execute('pragma database_list');

		const run = await script([...ORG_FLAGS, '--website', 'https://give.riverbank.example'], {
			DATABASE_URL: pathToFileURL(String(list.rows[0]?.file)).href,
			BETTER_AUTH_URL: PIN
		});

		expect(run.code).toBe(0);
		expect(run.stderr).toBe('');
		expect(run.stdout).toMatch(/^Connector key .*: bgc_[A-Za-z0-9_-]{43}$/m);
		const rows = await empty.execute('select count(*) n from org_profile');
		expect(Number(rows.rows[0]?.n)).toBe(1);
	});

	it('prints a refusal on stderr with exit 1, and nothing on stdout', async () => {
		const made = await scratch();

		const run = await script([...ORG_FLAGS, '--website', 'http://give.riverbank.example'], {
			DATABASE_URL: made.url,
			BETTER_AUTH_URL: PIN
		});

		expect(run.code).toBe(1);
		expect(run.stdout).toBe('');
		expect(run.stderr).toContain('Nothing was written.');
		expect(run.stderr).toContain('--website: must be an https address');
		const rows = await made.client.execute('select count(*) n from org_profile');
		expect(Number(rows.rows[0]?.n)).toBe(0);
	});

	it('reads DATABASE_URL from the environment: unset is a status-1 message on stderr', async () => {
		const run = await script([...ORG_FLAGS, '--website', 'https://give.riverbank.example'], {
			BETTER_AUTH_URL: PIN
		});

		expect(run.code).toBe(1);
		expect(run.stdout).toBe('');
		expect(run.stderr).toContain('DATABASE_URL is not set');
	});

	it('exits 2 with the usage on stderr for no arguments', async () => {
		const made = await scratch();

		const run = await script([], { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN });

		expect(run.code).toBe(2);
		expect(run.stdout).toBe('');
		expect(run.stderr).toContain('usage: scripts/provision.ts --registered-name');
	});

	it('rotates through its argv: the new key is on stdout and exit is 0', async () => {
		const made = await scratch();
		const env = { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN };
		await script([...ORG_FLAGS, '--website', 'https://give.riverbank.example'], env);

		const run = await script(['--rotate-connector-key'], { DATABASE_URL: made.url });

		expect(run.code).toBe(0);
		expect(run.stderr).toBe('');
		expect(run.stdout).toMatch(/^Connector key .*: bgc_[A-Za-z0-9_-]{43}$/m);
	});

	it('rotates without migrating: an empty file exits 1 and is left empty', async () => {
		const empty = await openUnmigrated();
		const list = await empty.execute('pragma database_list');

		const run = await script(['--rotate-connector-key'], {
			DATABASE_URL: pathToFileURL(String(list.rows[0]?.file)).href
		});

		expect(run.code).toBe(1);
		expect(run.stdout).toBe('');
		expect(run.stderr).toBe('This database is not migrated: run the migrate command first.\n');
		const tables = await empty.execute("select count(*) n from sqlite_master where type = 'table'");
		expect(Number(tables.rows[0]?.n)).toBe(0);
	});
});
