import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS, openUnmigrated } from './db/database.testing';
import { applyMigrations } from './db/migrate';
import { runProvision } from './provision';

// a db spec because what is asserted is which rows a real run writes and that a second run writes
// none: the command opens the file `DATABASE_URL` names, so each case is given a file of its own,
// migrated the way `pnpm db:migrate` migrates it.

const ARGS = [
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
	'Nadia@Riverbank.example',
	'--website',
	'https://give.riverbank.example'
];

const PIN = 'https://donate.example.org';

/** a migrated scratch file, as the `DATABASE_URL` value naming it. */
async function scratch() {
	const client = await openUnmigrated();
	await applyMigrations(client, MIGRATIONS);
	// the file's own path: libsql reports it as the connection's database list.
	const list = await client.execute('pragma database_list');
	const path = String(list.rows[0]?.file);
	return { client, url: pathToFileURL(path).href };
}

async function counts(client: Awaited<ReturnType<typeof scratch>>['client']) {
	const one = async (sql: string) => Number((await client.execute(sql)).rows[0]?.n);
	return {
		profile: await one('select count(*) n from org_profile'),
		forms: await one('select count(*) n from form'),
		sites: await one('select count(*) n from site'),
		invitations: await one('select count(*) n from auth_member_invitation'),
		keys: await one('select count(*) n from connector_key')
	};
}

let env: { DATABASE_URL: string; BETTER_AUTH_URL: string };
let client: Awaited<ReturnType<typeof scratch>>['client'];
beforeAll(async () => {
	const made = await scratch();
	client = made.client;
	env = { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN };
});

describe('db:provision', () => {
	it('creates the profile, the form with both origins, the invitation and the key, then a rerun changes nothing and prints no link or key', async () => {
		const first = await runProvision(ARGS, env);
		if (!first.ok) throw new Error(first.message);
		const printed = first.lines.join('\n');
		expect(printed).toMatch(
			/^Invitation link .*: https:\/\/donate\.example\.org\/join\?token=[0-9a-f]{64}$/m
		);
		expect(printed).toMatch(/^Connector key .*: bgc_[A-Za-z0-9_-]{43}$/m);

		const after = await counts(client);
		expect(after).toEqual({ profile: 1, forms: 1, sites: 2, invitations: 1, keys: 1 });
		const form = (await client.execute('select name, status, allowed_origins from form')).rows[0];
		expect(form?.name).toBe('Riverbank Trust');
		expect(form?.status).toBe('live');
		expect(JSON.parse(String(form?.allowed_origins))).toEqual([
			'https://give.riverbank.example',
			'https://www.give.riverbank.example'
		]);
		const sites = (await client.execute('select origin from site order by position')).rows;
		expect(sites.map((row) => row.origin)).toEqual([
			'https://give.riverbank.example',
			'https://www.give.riverbank.example'
		]);

		const second = await runProvision(ARGS, env);
		if (!second.ok) throw new Error(second.message);
		const reprinted = second.lines.join('\n');
		expect(reprinted).toContain('Nothing was changed');
		expect(reprinted).not.toMatch(/token=|bgc_[A-Za-z0-9_-]{43}/);
		expect(await counts(client)).toEqual(after);
		// the key is named by its prefix and last four, and only those.
		expect(reprinted).toMatch(/\(bgc_.{4}….{4}\)/);
	});

	it('rotates the key on request: one new key printed once, the old one revoked', async () => {
		const rotated = await runProvision(['--rotate-connector-key'], env);
		if (!rotated.ok) throw new Error(rotated.message);
		expect(rotated.lines.join('\n')).toMatch(/bgc_[A-Za-z0-9_-]{43}/);
		const keys = (
			await client.execute('select revoked_by from connector_key order by created_at, rowid')
		).rows;
		expect(keys.map((row) => row.revoked_by)).toEqual(['dashboard', null]);
	});
});

describe('db:provision refusals', () => {
	it('writes nothing for an http website, and names the flag', async () => {
		const made = await scratch();
		const args = ARGS.map((arg) =>
			arg === 'https://give.riverbank.example' ? 'http://give.riverbank.example' : arg
		);
		const run = await runProvision(args, { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN });
		expect(run).toMatchObject({ ok: false, status: 1 });
		expect(run.ok ? '' : run.message).toContain('--website: must be an https address');
		expect(await counts(made.client)).toEqual({
			profile: 0,
			forms: 0,
			sites: 0,
			invitations: 0,
			keys: 0
		});
	});

	it('refuses a missing tax id with the screen’s sentence, and writes nothing', async () => {
		const made = await scratch();
		const args = ARGS.filter((_, i) => i !== 2 && i !== 3);
		const run = await runProvision(args, { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN });
		expect(run.ok).toBe(false);
		expect(run.ok ? '' : run.message).toContain('--tax-id:');
		expect((await counts(made.client)).profile).toBe(0);
	});

	it('does not add a www sibling to a host that has one, and needs a pinned origin', async () => {
		const made = await scratch();
		const unpinned = await runProvision(ARGS, { DATABASE_URL: made.url });
		expect(unpinned).toMatchObject({ ok: false, status: 1 });
		const args = ARGS.map((arg) =>
			arg === 'https://give.riverbank.example' ? 'https://www.riverbank.example' : arg
		);
		const run = await runProvision(args, { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN });
		expect(run.ok).toBe(true);
		const form = (await made.client.execute('select allowed_origins from form')).rows[0];
		expect(JSON.parse(String(form?.allowed_origins))).toEqual(['https://www.riverbank.example']);
	});

	it('leaves rotate to a database that is set up', async () => {
		const made = await scratch();
		const run = await runProvision(['--rotate-connector-key'], { DATABASE_URL: made.url });
		expect(run).toMatchObject({ ok: false, status: 1 });
	});
});
