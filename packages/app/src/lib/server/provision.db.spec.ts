import { pathToFileURL } from 'node:url';
import { MAX_ALLOWED_ORIGINS } from '@better-giving/operator/origins';
import { beforeAll, describe, expect, it } from 'vitest';
import { createAuth, STAFF_USER_EMAIL } from './auth';
import { readInvitation, redeemInvitation } from './auth/invitations';
import { holdsMoneyAccess } from './auth/money-access';
import { resolveAuthSecret } from './auth/signing-key';
import { findLiveKey } from './connector/keys';
import { beforeNextBatch } from './db/batch.testing';
import { createDb } from './db/client';
import { MIGRATIONS, openUnmigrated } from './db/database.testing';
import { applyMigrations } from './db/migrate';
import { sqliteResultCode } from './db/rejection';
import { parseOrgProfile } from './org/org-input';
import { saveOrgProfile } from './org/queries';
import {
	MAX_PROVISIONED_MEMBERS,
	type ProvisionRequest,
	provisionSite,
	runProvision
} from './provision';
import { replaceSites } from './sites/queries';
import { parseSites } from './sites/site-input';

// a db spec because what is asserted is which rows a real run writes and that a second run writes
// none: the command opens the file `DATABASE_URL` names, so each case is given a file of its own,
// migrated the way the migrate command migrates it.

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

const REQUEST: ProvisionRequest = {
	registeredName: 'Riverbank Trust',
	taxId: '12-3456789',
	address: '1 River Rd',
	city: 'Springfield',
	country: 'United States',
	notificationEmail: 'giving@riverbank.example',
	members: [{ email: 'nadia@riverbank.example', money: true }],
	website: 'https://give.riverbank.example'
};

/** a migrated scratch file, as the `DATABASE_URL` value naming it. */
async function scratch() {
	const client = await openUnmigrated();
	await applyMigrations(client, MIGRATIONS);
	return { client, url: await fileUrl(client) };
}

/** the `DATABASE_URL` value naming `client`'s file. */
async function fileUrl(client: Awaited<ReturnType<typeof openUnmigrated>>) {
	// the file's own path: libsql reports it as the connection's database list.
	const list = await client.execute('pragma database_list');
	return pathToFileURL(String(list.rows[0]?.file)).href;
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

const NOTHING = { profile: 0, forms: 0, sites: 0, invitations: 0, keys: 0 };

/** a migrations reader for a run that must not read one: a call is a status-1 line no case expects. */
const unread = () => Promise.reject(new Error('the migrations were read'));

/** how many tables `client`'s file holds, `d1_migrations` among them once a migration ran. */
async function tableCount(client: Awaited<ReturnType<typeof openUnmigrated>>) {
	const tables = await client.execute("select count(*) n from sqlite_master where type = 'table'");
	return Number(tables.rows[0]?.n);
}

/** every row of the five tables a run writes, whole, so a rerun that rewrote a value shows. */
async function contents(client: Awaited<ReturnType<typeof scratch>>['client']) {
	const all = async (sql: string) => (await client.execute(sql)).rows.map((row) => ({ ...row }));
	return {
		profile: await all('select * from org_profile'),
		forms: await all('select * from form'),
		sites: await all('select * from site order by position'),
		invitations: await all('select * from auth_member_invitation'),
		keys: await all('select * from connector_key')
	};
}

/** `args` without `flag` and the value after it. */
function without(args: readonly string[], flag: string): string[] {
	const at = args.indexOf(flag);
	return at < 0 ? [...args] : args.filter((_, i) => i !== at && i !== at + 1);
}

/** `args` with the value after `flag` replaced. */
function withFlag(args: readonly string[], flag: string, value: string): string[] {
	return args.map((arg, i) => (args[i - 1] === flag ? value : arg));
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

		// what was printed is what was stored: the token names the invitation, the key admits.
		const token = /token=([0-9a-f]{64})$/m.exec(printed)?.[1] ?? '';
		const db = createDb(client);
		expect(await readInvitation(db, { token, now: new Date() })).toMatchObject({
			ok: true,
			email: 'nadia@riverbank.example'
		});
		const printedKey = /^Connector key .*: (bgc_[A-Za-z0-9_-]{43})$/m.exec(printed)?.[1] ?? '';
		expect(await findLiveKey(db, printedKey)).toMatchObject({ allowedBy: 'setup' });
		expect(printed).toContain('an invitation for nadia@riverbank.example;');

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
		const giving = (
			await client.execute('select suggested_amounts, min_minor, max_minor from form')
		).rows[0];
		expect({ ...giving }).toEqual({
			suggested_amounts: '[2500,5000,10000,25000]',
			min_minor: 100,
			max_minor: 1000000
		});

		const written = await contents(client);
		const rerunArgs = withFlag(
			withFlag(ARGS, '--registered-name', 'Another Trust'),
			'--website',
			'https://other.example'
		);
		const second = await runProvision(rerunArgs, env);
		if (!second.ok) throw new Error(second.message);
		const reprinted = second.lines.join('\n');
		expect(reprinted).toContain('Already set up for Riverbank Trust. Nothing was changed');
		expect(reprinted).not.toMatch(/token=|bgc_[A-Za-z0-9_-]{43}/);
		expect(await counts(client)).toEqual(after);
		// the new arguments are ignored: every stored value, and the key's hash, is as the first run left it.
		expect(await contents(client)).toEqual(written);
		// the key is named by its prefix and last four, and only those.
		expect(reprinted).toMatch(/\(bgc_.{4}….{4}\)/);
	});

	/** so the new site has somebody who can grant money access to the next member. */
	it('makes its invited member a money-access holder once they accept', async () => {
		const own = await scratch();
		const done = await runProvision(ARGS, { ...env, DATABASE_URL: own.url });
		if (!done.ok) throw new Error(done.message);
		const token = /token=([0-9a-f]{64})$/m.exec(done.lines.join('\n'))?.[1] ?? '';
		const db = createDb(own.client);
		const signingKey = await resolveAuthSecret(db, {});
		if (!signingKey.ok) throw new Error(signingKey.cause);

		// the first accepted member holds when none does, so redeeming alone cannot tell whether
		// provision sent the access: the written invitation is what carries it.
		const written = await own.client.execute('select money_access from auth_member_invitation');
		expect(written.rows.map((row) => Number(row.money_access))).toEqual([1]);

		const redeemed = await redeemInvitation(
			db,
			createAuth(db, {}, { secret: signingKey.secret, requestOrigin: PIN }),
			{
				token,
				name: 'Nadia',
				password: 'a-long-enough-member-password',
				headers: new Headers({ origin: PIN }),
				now: new Date()
			}
		);
		if (!redeemed.ok) throw new Error(`expected a member, got ${redeemed.reason}`);

		expect(await holdsMoneyAccess(db, redeemed.user.id)).toBe(true);
	});

	it('rotates the key on request: one new key printed once, the old one revoked', async () => {
		const made = await scratch();
		const own = { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN };
		const FIRST = new Date('2026-12-04T12:00:00Z');
		const LATER = new Date('2026-12-05T12:00:00Z');
		const first = await runProvision(ARGS, own, FIRST);
		if (!first.ok) throw new Error(first.message);
		const oldKey = /bgc_[A-Za-z0-9_-]{43}/.exec(first.lines.join('\n'))?.[0] ?? '';

		const rotated = await runProvision(['--rotate-connector-key'], own, LATER);
		if (!rotated.ok) throw new Error(rotated.message);

		const newKey = /bgc_[A-Za-z0-9_-]{43}/.exec(rotated.lines.join('\n'))?.[0] ?? '';
		expect(newKey).not.toBe(oldKey);
		const keys = (
			await made.client.execute('select revoked_by from connector_key order by created_at')
		).rows;
		expect(keys.map((row) => row.revoked_by)).toEqual(['dashboard', null]);
		const db = createDb(made.client);
		expect(await findLiveKey(db, oldKey)).toBeNull();
		expect(await findLiveKey(db, newKey)).not.toBeNull();
	});

	it.each([
		['unset', undefined],
		['naming no origin', 'localhost:8787']
	])(
		'rotates with BETTER_AUTH_URL %s, which only the invitation link needs',
		async (_name, pin) => {
			const made = await scratch();
			const first = await runProvision(ARGS, { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN });
			if (!first.ok) throw new Error(first.message);

			const rotated = await runProvision(['--rotate-connector-key'], {
				DATABASE_URL: made.url,
				BETTER_AUTH_URL: pin
			});

			if (!rotated.ok) throw new Error(rotated.message);
			const newKey = /bgc_[A-Za-z0-9_-]{43}/.exec(rotated.lines.join('\n'))?.[0] ?? '';
			expect(await findLiveKey(createDb(made.client), newKey)).toMatchObject({
				allowedBy: 'setup'
			});
		}
	);
});

describe('db:provision refusals', () => {
	it('writes nothing for an http website, and names the flag', async () => {
		const made = await scratch();
		const args = withFlag(ARGS, '--website', 'http://give.riverbank.example');
		const run = await runProvision(args, { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN });
		expect(run).toMatchObject({ ok: false, status: 1 });
		expect(run.ok ? '' : run.message).toContain('--website: must be an https address');
		expect(await counts(made.client)).toEqual(NOTHING);
	});

	it('refuses a missing tax id with the screen’s sentence, and writes nothing', async () => {
		const made = await scratch();
		const run = await runProvision(without(ARGS, '--tax-id'), {
			DATABASE_URL: made.url,
			BETTER_AUTH_URL: PIN
		});
		expect(run.ok).toBe(false);
		expect(run.ok ? '' : run.message).toContain('--tax-id:');
		expect(await counts(made.client)).toEqual(NOTHING);
	});

	it('needs a pinned origin to build the invitation link on, and writes nothing without one', async () => {
		const made = await scratch();
		const unpinned = await runProvision(ARGS, { DATABASE_URL: made.url });
		expect(unpinned).toMatchObject({ ok: false, status: 1 });
		expect(unpinned.ok ? '' : unpinned.message).toContain('BETTER_AUTH_URL is not set');
		expect(await counts(made.client)).toEqual(NOTHING);
	});

	it('does not add a www sibling to a host that has one', async () => {
		const made = await scratch();
		const args = withFlag(ARGS, '--website', 'https://www.riverbank.example');
		const run = await runProvision(args, { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN });
		expect(run.ok).toBe(true);
		const form = (await made.client.execute('select allowed_origins from form')).rows[0];
		expect(JSON.parse(String(form?.allowed_origins))).toEqual(['https://www.riverbank.example']);
		const sites = (await made.client.execute('select origin from site order by position')).rows;
		expect(sites.map((row) => row.origin)).toEqual(['https://www.riverbank.example']);
	});

	it('answers a database it cannot open with a status-1 message rather than a throw', async () => {
		const run = await runProvision(ARGS, {
			DATABASE_URL: 'file:/nonexistent/dir/x.db',
			BETTER_AUTH_URL: PIN
		});
		expect(run).toMatchObject({ ok: false, status: 1 });
	});

	it('answers migrations it cannot read with one status-1 line, and writes nothing to the database', async () => {
		const empty = await openUnmigrated();
		const unreadable = Object.assign(
			new Error("ENOENT: no such file or directory, scandir '/app/migrations'"),
			{ code: 'ENOENT' }
		);

		const run = await runProvision(
			ARGS,
			{ DATABASE_URL: await fileUrl(empty), BETTER_AUTH_URL: PIN },
			new Date(),
			() => Promise.reject(unreadable)
		);

		expect(run).toEqual({
			ok: false,
			message:
				"The migrations could not be read: ENOENT: no such file or directory, scandir '/app/migrations'",
			status: 1
		});
		expect(await tableCount(empty)).toBe(0);
	});

	it('sends a database that has not been migrated to the migrate command, for a setup and a rotate alike', async () => {
		const url = await fileUrl(await openUnmigrated());
		const answer = {
			ok: false,
			message: 'This database is not migrated: run the migrate command first.',
			status: 1
		};
		expect(await runProvision(ARGS, { DATABASE_URL: url, BETTER_AUTH_URL: PIN })).toEqual(answer);
		expect(await runProvision(['--rotate-connector-key'], { DATABASE_URL: url })).toEqual(answer);
	});

	it('sends an empty file to the migrate command when the reader answers no migrations', async () => {
		const empty = await openUnmigrated();

		const run = await runProvision(
			ARGS,
			{ DATABASE_URL: await fileUrl(empty), BETTER_AUTH_URL: PIN },
			new Date(),
			async () => []
		);

		expect(run).toEqual({
			ok: false,
			message: 'This database is not migrated: run the migrate command first.',
			status: 1
		});
		expect(await tableCount(empty)).toBe(0);
	});

	it('names the missing table, not the migrate command, when the migrations it applied lack one', async () => {
		const empty = await openUnmigrated();

		const run = await runProvision(
			ARGS,
			{ DATABASE_URL: await fileUrl(empty), BETTER_AUTH_URL: PIN },
			new Date(),
			async () => [{ name: '0000_only.sql', sql: 'CREATE TABLE other (id INTEGER) STRICT' }]
		);

		expect(run).toMatchObject({ ok: false, status: 1 });
		expect(run.ok ? '' : run.message).toContain('\n  no such table: org_profile');
	});

	it('rotates without reading or applying migrations, so an empty file is still sent to the migrate command', async () => {
		const empty = await openUnmigrated();

		const run = await runProvision(
			['--rotate-connector-key'],
			{ DATABASE_URL: await fileUrl(empty) },
			new Date(),
			unread
		);

		expect(run).toEqual({
			ok: false,
			message: 'This database is not migrated: run the migrate command first.',
			status: 1
		});
		expect(await tableCount(empty)).toBe(0);
	});

	it('applies the migrations it is given to an empty file first, then provisions it, and a rerun changes nothing', async () => {
		const empty = await openUnmigrated();
		const own = { DATABASE_URL: await fileUrl(empty), BETTER_AUTH_URL: PIN };

		const first = await runProvision(ARGS, own, new Date(), async () => MIGRATIONS);
		expect(first).toMatchObject({ ok: true });
		expect(first.ok ? first.lines.join('\n') : '').toContain('Set up Riverbank Trust.');
		const setUp = { profile: 1, forms: 1, sites: 2, invitations: 1, keys: 1 };
		expect(await counts(empty)).toEqual(setUp);

		const second = await runProvision(ARGS, own, new Date(), async () => MIGRATIONS);
		expect(second.ok ? second.lines.join('\n') : '').toContain(
			'Already set up for Riverbank Trust.'
		);
		expect(second.ok ? second.lines[1] : '').toMatch(
			/^A connector key from setup exists \(.+\)\. It is not shown again; the provision command with `--rotate-connector-key` replaces a lost one\.$/
		);
		expect(await counts(empty)).toEqual(setUp);
	});

	it.each([
		['a syntax error', 'ALTER TABL form ADD x TEXT', 'near "TABL": syntax error'],
		['a table the file lacks', 'ALTER TABLE nope ADD x TEXT', 'no such table: nope']
	])(
		'answers a migration that fails on %s with the file and its causes, never the migrate command',
		async (_name, sql, cause) => {
			const made = await scratch();

			const run = await runProvision(
				ARGS,
				{ DATABASE_URL: made.url, BETTER_AUTH_URL: PIN },
				new Date(),
				async () => [...MIGRATIONS, { name: '9999_bad.sql', sql }]
			);

			expect(run).toEqual({
				ok: false,
				message: `The migrations could not be applied: migration 9999_bad.sql was not applied\n  SQLITE_ERROR: ${cause}\n  SQLITE_ERROR\n  ${cause}`,
				status: 1
			});
			expect(await counts(made.client)).toEqual(NOTHING);
		}
	);

	it('refuses a website that would take the sites list past its cap, and writes nothing', async () => {
		const made = await scratch();
		const full = parseSites(
			Array.from({ length: MAX_ALLOWED_ORIGINS - 1 }, (_, i) => `https://site${i}.example`)
		);
		if (!full.ok) throw new Error(full.problem);
		await replaceSites(createDb(made.client), full.value);

		const run = await runProvision(ARGS, { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN });
		expect(run).toMatchObject({ ok: false, status: 1 });
		expect(run.ok ? '' : run.message).toContain('--website: the sites list holds');
		expect(await counts(made.client)).toMatchObject({ profile: 0, sites: MAX_ALLOWED_ORIGINS - 1 });
	});

	it('leaves rotate to a database that is set up', async () => {
		const made = await scratch();
		const run = await runProvision(['--rotate-connector-key'], { DATABASE_URL: made.url });
		expect(run).toMatchObject({ ok: false, status: 1 });
		expect(run.ok ? '' : run.message).toBe(
			'Nothing is set up here yet: run the provision command with the organisation first.'
		);
		expect(await counts(made.client)).toEqual(NOTHING);
	});
});

describe('db:provision invocation errors', () => {
	it.each([
		['no arguments', []],
		['an unknown flag', ['--registered-nme', 'Riverbank Trust']],
		['a positional argument', [...ARGS, 'extra']]
	])(
		'answers status 2 with the usage for %s, reads no migrations, and writes nothing',
		async (_name, args) => {
			const made = await scratch();
			const run = await runProvision(
				args,
				{ DATABASE_URL: made.url, BETTER_AUTH_URL: PIN },
				new Date(),
				unread
			);
			expect(run).toMatchObject({ ok: false, status: 2 });
			expect(run.ok ? '' : run.message).toContain('usage: scripts/provision.ts --registered-name');
			expect(await counts(made.client)).toEqual(NOTHING);
		}
	);

	it('answers DATABASE_URL unset with status 1 and reads no migrations', async () => {
		const run = await runProvision(ARGS, { BETTER_AUTH_URL: PIN }, new Date(), unread);
		expect(run).toEqual({
			ok: false,
			message: 'DATABASE_URL is not set. It names the database file, as a file: URL.',
			status: 1
		});
	});

	it('answers a BETTER_AUTH_URL naming no origin with status 1, reads no migrations, and writes nothing', async () => {
		const made = await scratch();
		const run = await runProvision(
			ARGS,
			{ DATABASE_URL: made.url, BETTER_AUTH_URL: 'localhost:8787' },
			new Date(),
			unread
		);
		expect(run).toMatchObject({ ok: false, status: 1 });
		expect(run.ok ? '' : run.message).toContain('BETTER_AUTH_URL');
		expect(run.ok ? '' : run.message).not.toContain('the migrations were read');
		expect(await counts(made.client)).toEqual(NOTHING);
	});

	it('does not set an organisation up when the rotate flag comes with the organisation flags', async () => {
		const made = await scratch();
		const run = await runProvision([...ARGS, '--rotate-connector-key'], {
			DATABASE_URL: made.url,
			BETTER_AUTH_URL: PIN
		});
		expect(run).toMatchObject({ ok: false, status: 1 });
		expect(run.ok ? '' : run.message).toBe(
			'Nothing is set up here yet: run the provision command with the organisation first.'
		);
		expect(await counts(made.client)).toEqual(NOTHING);
	});
});

describe('db:provision member refusals', () => {
	it.each([
		[
			'the deployer’s own sign-in',
			STAFF_USER_EMAIL,
			`--member-email: ${STAFF_USER_EMAIL} already signs in here`
		],
		['an address that is not one', 'nadia', '--member-email: nadia is not an email address']
	])('refuses %s and writes nothing', async (_name, email, sentence) => {
		const made = await scratch();
		const args = withFlag(ARGS, '--member-email', email);
		const run = await runProvision(args, { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN });
		expect(run).toMatchObject({ ok: false, status: 1 });
		expect(run.ok ? '' : run.message).toContain(sentence);
		expect(await counts(made.client)).toEqual(NOTHING);
	});
});

describe('db:provision website origins', () => {
	it.each([
		['an address by number', 'https://203.0.113.5', ['https://203.0.113.5']],
		['a bracketed v6 address', 'https://[2001:db8::1]', ['https://[2001:db8::1]']],
		['a single-label host', 'https://localhost', ['https://localhost']],
		[
			'a host with a port, the port kept on the sibling',
			'https://give.riverbank.example:8443',
			['https://give.riverbank.example:8443', 'https://www.give.riverbank.example:8443']
		],
		[
			'a trailing slash',
			'https://give.riverbank.example/',
			['https://give.riverbank.example', 'https://www.give.riverbank.example']
		],
		[
			'a path, query and fragment',
			'https://give.riverbank.example/donate?ref=mail#top',
			['https://give.riverbank.example', 'https://www.give.riverbank.example']
		],
		[
			'an uppercase host with spaces around it',
			'  https://Give.RiverBank.Example  ',
			['https://give.riverbank.example', 'https://www.give.riverbank.example']
		],
		[
			'userinfo, dropped from the origin',
			'https://nadia:secret@give.riverbank.example/',
			['https://give.riverbank.example', 'https://www.give.riverbank.example']
		]
	])('reads %s', async (_name, website, origins) => {
		const made = await scratch();
		const outcome = await provisionSite(createDb(made.client), { ...REQUEST, website }, PIN);
		expect(outcome).toMatchObject({ kind: 'created', origins });
		const sites = (await made.client.execute('select origin from site order by position')).rows;
		expect(sites.map((row) => row.origin)).toEqual(origins);
	});

	const GIVE = 'https://give.riverbank.example';
	const WWW = 'https://www.give.riverbank.example';
	it.each([
		['neither origin is listed and the two reach the cap', MAX_ALLOWED_ORIGINS - 2, []],
		['one origin is listed and the other reaches the cap', MAX_ALLOWED_ORIGINS - 1, [GIVE]],
		['both origins are listed and the list is at the cap', MAX_ALLOWED_ORIGINS, [GIVE, WWW]]
	])('writes where %s', async (_name, stored, listed) => {
		const made = await scratch();
		const others = Array.from(
			{ length: stored - listed.length },
			(_, i) => `https://site${i}.example`
		);
		const full = parseSites([...listed, ...others]);
		if (!full.ok) throw new Error(full.problem);
		await replaceSites(createDb(made.client), full.value);

		const outcome = await provisionSite(createDb(made.client), REQUEST, PIN);

		expect(outcome.kind).toBe('created');
		const sites = (await made.client.execute('select origin from site')).rows.map((r) => r.origin);
		expect(sites).toHaveLength(MAX_ALLOWED_ORIGINS);
		expect(sites).toEqual(expect.arrayContaining([GIVE, WWW]));
	});

	it('adds only the origins the sites list lacks, after those it holds', async () => {
		const made = await scratch();
		const db = createDb(made.client);
		const listed = parseSites(['https://give.riverbank.example', 'https://kept.example']);
		if (!listed.ok) throw new Error(listed.problem);
		await replaceSites(db, listed.value);

		expect((await provisionSite(db, REQUEST, PIN)).kind).toBe('created');

		const sites = (await made.client.execute('select origin, position from site order by position'))
			.rows;
		expect(sites.map((row) => [row.origin, row.position])).toEqual([
			['https://give.riverbank.example', 0],
			['https://kept.example', 1],
			['https://www.give.riverbank.example', 2]
		]);
		const form = (await made.client.execute('select allowed_origins from form')).rows[0];
		expect(JSON.parse(String(form?.allowed_origins))).toEqual([
			'https://give.riverbank.example',
			'https://www.give.riverbank.example'
		]);
	});
});

describe('db:provision on a database that is already set up', () => {
	it('says no setup key is live once it is revoked, and changes nothing', async () => {
		const made = await scratch();
		const own = { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN };
		const first = await runProvision(ARGS, own);
		if (!first.ok) throw new Error(first.message);
		await made.client.execute("update connector_key set revoked_at = 1, revoked_by = 'dashboard'");
		const written = await contents(made.client);

		const rerun = await runProvision(ARGS, own);

		if (!rerun.ok) throw new Error(rerun.message);
		expect(rerun.lines).toEqual([
			'Already set up for Riverbank Trust. Nothing was changed.',
			'No connector key from setup is live. The provision command with `--rotate-connector-key` mints one.'
		]);
		expect(await contents(made.client)).toEqual(written);
	});

	it('answers already set up, and makes no form, from a profile the Organisation screen saved', async () => {
		const made = await scratch();
		const org = parseOrgProfile(
			{
				legal_name: 'Hand Made Trust',
				tax_id: '98-7654321',
				address_line1: '2 Lake St',
				city: 'Shelbyville',
				country: 'United States',
				notification_email: 'hello@handmade.example'
			},
			[]
		);
		if (!org.ok) throw new Error('fixture org profile refused');
		await saveOrgProfile(createDb(made.client), org.value);

		const run = await runProvision(ARGS, { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN });

		if (!run.ok) throw new Error(run.message);
		expect(run.lines).toEqual([
			'Already set up for Hand Made Trust. Nothing was changed.',
			'No connector key from setup is live. The provision command with `--rotate-connector-key` mints one.'
		]);
		expect(await counts(made.client)).toEqual({ ...NOTHING, profile: 1 });
	});
});

describe('db:provision atomicity', () => {
	it('leaves no row behind when the last statement of the batch fails', async () => {
		const made = await scratch();
		// the key is the batch's last statement, so by then the profile, form, sites and
		// invitation have all been written inside it.
		await made.client.execute(
			"create trigger refuse_key before insert on connector_key begin select raise(abort, 'refused'); end"
		);

		const failure = await provisionSite(createDb(made.client), REQUEST, PIN).then(
			() => undefined,
			(error: unknown) => error
		);

		expect(sqliteResultCode(failure)).toBe('SQLITE_CONSTRAINT_TRIGGER');
		expect(await counts(made.client)).toEqual(NOTHING);
	});
});

describe('db:provision overlapping runs', () => {
	it('lets one of two runs that both read an empty database write, and answers the other already set up', async () => {
		const made = await scratch();
		const db = createDb(made.client);
		let inner: Awaited<ReturnType<typeof provisionSite>> | undefined;
		beforeNextBatch(db, async () => {
			inner = await provisionSite(db, REQUEST, PIN);
		});
		const outer = await provisionSite(db, REQUEST, PIN);

		expect(inner?.kind).toBe('created');
		expect(outer.kind).toBe('present');
		expect(await counts(made.client)).toEqual({
			profile: 1,
			forms: 1,
			sites: 2,
			invitations: 1,
			keys: 1
		});
	});
});

describe('db:provision and the sites list', () => {
	it('appends the website after the stored sites and brings back none removed while it ran', async () => {
		const made = await scratch();
		const db = createDb(made.client);
		const listed = parseSites(['https://kept.example', 'https://removed.example']);
		if (!listed.ok) throw new Error(listed.problem);
		await replaceSites(db, listed.value);
		const kept = parseSites(['https://kept.example']);
		if (!kept.ok) throw new Error(kept.problem);
		beforeNextBatch(db, () => replaceSites(db, kept.value));

		expect((await provisionSite(db, REQUEST, PIN)).kind).toBe('created');
		const sites = (await made.client.execute('select origin, position from site order by position'))
			.rows;
		expect(sites.map((row) => [row.origin, row.position])).toEqual([
			['https://kept.example', 0],
			['https://give.riverbank.example', 2],
			['https://www.give.riverbank.example', 3]
		]);
	});
});

/** the hosted setup's arguments: the team as Better Giving sends it, in place of one address. */
const TEAM = [
	{ email: 'Nadia@Riverbank.example', money: true },
	{ email: 'omar@riverbank.example', money: false }
];
const HOSTED_ARGS = [...without(ARGS, '--member-email'), '--members', JSON.stringify(TEAM)];

describe('db:provision with the team as a list', () => {
	it('invites every member and prints a link for each', async () => {
		const made = await scratch();
		const db = createDb(made.client);
		const run = await runProvision(HOSTED_ARGS, { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN });
		if (!run.ok) throw new Error(run.message);
		const printed = run.lines.join('\n');
		const links = [...printed.matchAll(/^Invitation link for (\S+) .*token=([0-9a-f]{64})$/gm)];
		expect(links.map((link) => link[1])).toEqual([
			'nadia@riverbank.example',
			'omar@riverbank.example'
		]);
		for (const [, email, token] of links) {
			expect(await readInvitation(db, { token: token ?? '', now: new Date() })).toMatchObject({
				ok: true,
				email
			});
		}
	});

	it('stores each member’s own money access on their invitation', async () => {
		const made = await scratch();
		const run = await runProvision(HOSTED_ARGS, { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN });
		if (!run.ok) throw new Error(run.message);
		const stored = await made.client.execute(
			'select email, money_access from auth_member_invitation order by email'
		);
		expect(stored.rows.map((row) => [row.email, Number(row.money_access)])).toEqual([
			['nadia@riverbank.example', 1],
			['omar@riverbank.example', 0]
		]);
	});

	it('reports each member’s lowercased address and money flag in its outcome', async () => {
		const outcome = await provisionSite(
			createDb((await scratch()).client),
			{ ...REQUEST, members: TEAM },
			PIN
		);
		expect(outcome.kind === 'created' && outcome.members).toEqual([
			{ email: 'nadia@riverbank.example', money: true },
			{ email: 'omar@riverbank.example', money: false }
		]);
	});

	it.each([
		['a list that is not JSON', 'nadia@riverbank.example'],
		['an entry with no money flag', JSON.stringify([{ email: 'nadia@riverbank.example' }])],
		['an empty list', '[]'],
		[
			'one address twice',
			JSON.stringify([
				{ email: 'nadia@riverbank.example', money: true },
				{ email: 'NADIA@riverbank.example', money: false }
			])
		],
		['an address that is not one', JSON.stringify([{ email: 'nadia', money: true }])]
	])('refuses %s, naming --members, and writes nothing', async (_name, value) => {
		const made = await scratch();
		const args = withFlag(HOSTED_ARGS, '--members', value);
		const run = await runProvision(args, { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN });
		expect(run).toMatchObject({ ok: false, status: 1 });
		expect(run.ok ? '' : run.message).toContain('--members:');
		expect(await counts(made.client)).toEqual(NOTHING);
	});

	it('names each address of the list it refuses, one line apiece', async () => {
		const made = await scratch();
		const team = [
			{ email: 'nadia', money: true },
			{ email: 'omar', money: false },
			{ email: STAFF_USER_EMAIL, money: false }
		];
		const args = withFlag(HOSTED_ARGS, '--members', JSON.stringify(team));
		const run = await runProvision(args, { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN });
		const lines = (run.ok ? '' : run.message).split('\n');
		expect(lines).toEqual(
			expect.arrayContaining([
				'  --members: nadia is not an email address',
				'  --members: omar is not an email address',
				`  --members: ${STAFF_USER_EMAIL} already signs in here`
			])
		);
	});

	it('refuses a list past its ceiling before reading any entry of it', async () => {
		const made = await scratch();
		const team = Array.from({ length: MAX_PROVISIONED_MEMBERS + 1 }, (_, i) => ({
			email: `entry-${i}`,
			money: false
		}));
		const args = withFlag(HOSTED_ARGS, '--members', JSON.stringify(team));
		const run = await runProvision(args, { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN });
		const members = (run.ok ? '' : run.message)
			.split('\n')
			.filter((line) => line.startsWith('  --members:'));
		expect(members).toEqual([`  --members: can name at most ${MAX_PROVISIONED_MEMBERS}`]);
		expect(await counts(made.client)).toEqual(NOTHING);
	});

	it('refuses --members beside --member-email', async () => {
		const made = await scratch();
		const run = await runProvision([...ARGS, '--members', JSON.stringify(TEAM)], {
			DATABASE_URL: made.url,
			BETTER_AUTH_URL: PIN
		});
		expect(run).toMatchObject({ ok: false, status: 1 });
		expect(run.ok ? '' : run.message).toContain('--members:');
		expect(await counts(made.client)).toEqual(NOTHING);
	});
});

const PLATFORM_SECRET = 'platform-client-secret-of-real-length-0123456789';
// sha-256 of PLATFORM_SECRET, from `sha256sum`, so the stored hash is checked against no code of ours.
const PLATFORM_SECRET_SHA256 = 'affab46c2b6b8f38a97d627e95d6113f6fcbc3af43a02878a275a2c66d95717c';
const REPLACEMENT_SECRET_SHA256 =
	'4fd9dc085be513fced298776bed0108e559fda3eb5a779f8de39838d9975930a';
const PLATFORM_FLAGS = [
	'--platform-url',
	'https://better.giving',
	'--platform-client-id',
	'bg-platform-client',
	'--platform-client-secret',
	PLATFORM_SECRET
];
const PLATFORM_CLIENT = {
	platformUrl: 'https://better.giving',
	clientId: 'bg-platform-client',
	clientSecret: PLATFORM_SECRET
};
const REPLACEMENT_CLIENT = {
	...PLATFORM_CLIENT,
	clientId: 'bg-platform-client-2',
	clientSecret: 'the-replacement-secret'
};

async function storedClient(client: Awaited<ReturnType<typeof scratch>>['client']) {
	return (await client.execute('select * from auth_oauth_client')).rows.map((row) => ({
		...row
	}));
}

describe('db:provision and Better Giving’s sign-in client', () => {
	it('stores the client with a setup, the secret as its hash and printed nowhere', async () => {
		const made = await scratch();
		const run = await runProvision([...HOSTED_ARGS, ...PLATFORM_FLAGS], {
			DATABASE_URL: made.url,
			BETTER_AUTH_URL: PIN
		});
		if (!run.ok) throw new Error(run.message);
		expect(run.lines.join('\n')).not.toContain(PLATFORM_SECRET);
		expect(run.lines.join('\n')).toContain('bg-platform-client');
		const rows = await storedClient(made.client);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			client_id: 'bg-platform-client',
			redirect_uris: '["https://better.giving/auth/site/callback"]',
			client_secret: PLATFORM_SECRET_SHA256,
			skip_consent: 1
		});
		expect(JSON.stringify(rows)).not.toContain(PLATFORM_SECRET);
	});

	it('replaces the client on a database that is set up, and changes nothing else', async () => {
		const made = await scratch();
		const first = await runProvision([...HOSTED_ARGS, ...PLATFORM_FLAGS], {
			DATABASE_URL: made.url,
			BETTER_AUTH_URL: PIN
		});
		if (!first.ok) throw new Error(first.message);
		const written = await contents(made.client);

		const replaced = await runProvision(
			[
				...HOSTED_ARGS,
				...withFlag(
					withFlag(
						withFlag(PLATFORM_FLAGS, '--platform-client-id', 'bg-platform-client-2'),
						'--platform-client-secret',
						'the-replacement-secret'
					),
					'--platform-url',
					'https://other.example'
				)
			],
			{ DATABASE_URL: made.url, BETTER_AUTH_URL: PIN }
		);
		if (!replaced.ok) throw new Error(replaced.message);
		expect(replaced.lines.join('\n')).not.toContain('the-replacement-secret');
		expect(await storedClient(made.client)).toEqual([
			expect.objectContaining({
				client_id: 'bg-platform-client-2',
				client_secret: REPLACEMENT_SECRET_SHA256,
				redirect_uris: '["https://other.example/auth/site/callback"]',
				skip_consent: 1
			})
		]);
		expect(await contents(made.client)).toEqual(written);
	});

	it.each([
		[
			'a blank secret',
			withFlag(PLATFORM_FLAGS, '--platform-client-secret', ''),
			'--platform-client-secret:'
		],
		[
			'an http address',
			withFlag(PLATFORM_FLAGS, '--platform-url', 'http://better.giving'),
			'--platform-url:'
		]
	])(
		'refuses a client with %s on a database that is set up, and leaves the stored client as it was',
		async (_name, flags, sentence) => {
			const made = await scratch();
			const first = await runProvision([...HOSTED_ARGS, ...PLATFORM_FLAGS], {
				DATABASE_URL: made.url,
				BETTER_AUTH_URL: PIN
			});
			if (!first.ok) throw new Error(first.message);
			const stored = await storedClient(made.client);
			expect(stored).toHaveLength(1);
			const written = await contents(made.client);

			const run = await runProvision([...HOSTED_ARGS, ...flags], {
				DATABASE_URL: made.url,
				BETTER_AUTH_URL: PIN
			});
			expect(run).toMatchObject({ ok: false, status: 1 });
			expect(run.ok ? '' : run.message).toContain(sentence);
			expect(await storedClient(made.client)).toEqual(stored);
			expect(await contents(made.client)).toEqual(written);
		}
	);

	it.each([
		['no secret', without(PLATFORM_FLAGS, '--platform-client-secret'), '--platform-client-secret:'],
		['no id', without(PLATFORM_FLAGS, '--platform-client-id'), '--platform-client-id:'],
		[
			'an http address',
			withFlag(PLATFORM_FLAGS, '--platform-url', 'http://better.giving'),
			'--platform-url:'
		]
	])('refuses a client with %s and writes nothing', async (_name, flags, sentence) => {
		const made = await scratch();
		const run = await runProvision([...HOSTED_ARGS, ...flags], {
			DATABASE_URL: made.url,
			BETTER_AUTH_URL: PIN
		});
		expect(run).toMatchObject({ ok: false, status: 1 });
		expect(run.ok ? '' : run.message).toContain(sentence);
		expect(await counts(made.client)).toEqual(NOTHING);
		expect(await storedClient(made.client)).toEqual([]);
	});

	it.each([
		['no id', without(PLATFORM_FLAGS, '--platform-client-id')],
		['an http address', withFlag(PLATFORM_FLAGS, '--platform-url', 'http://better.giving')]
	])('does not echo the secret in the refusal of a client with %s', async (_name, flags) => {
		const made = await scratch();
		const run = await runProvision([...HOSTED_ARGS, ...flags], {
			DATABASE_URL: made.url,
			BETTER_AUTH_URL: PIN
		});
		expect(run.ok).toBe(false);
		expect(run.ok ? '' : run.message).not.toContain(PLATFORM_SECRET);
	});
});

describe('db:provision trims Better Giving’s client once', () => {
	it('stores the id, the secret’s hash and the origin without the whitespace a paste carries', async () => {
		const made = await scratch();
		const padded = [
			'--platform-url',
			'  https://better.giving/ \n',
			'--platform-client-id',
			' bg-platform-client\t',
			'--platform-client-secret',
			` ${PLATFORM_SECRET}\n`
		];
		const run = await runProvision([...HOSTED_ARGS, ...padded], {
			DATABASE_URL: made.url,
			BETTER_AUTH_URL: PIN
		});
		if (!run.ok) throw new Error(run.message);
		expect(await storedClient(made.client)).toEqual([
			expect.objectContaining({
				client_id: 'bg-platform-client',
				redirect_uris: '["https://better.giving/auth/site/callback"]',
				client_secret: PLATFORM_SECRET_SHA256
			})
		]);
		expect(run.lines.join('\n')).toContain('bg-platform-client.');
	});
});

/** a connector key in this site's format, as Better Giving mints one for a hosted site. */
const SENT_KEY = `bgc_${'A'.repeat(21)}${'b'.repeat(22)}`;
const RESENT_KEY = `bgc_${'C'.repeat(21)}${'d'.repeat(22)}`;
const THIRD_KEY = `bgc_${'E'.repeat(21)}${'f'.repeat(22)}`;

describe('db:provision with the connector key Better Giving sent', () => {
	it('stores only its hash, mints none, and prints it nowhere', async () => {
		const made = await scratch();
		const run = await runProvision([...HOSTED_ARGS, '--connector-key', SENT_KEY], {
			DATABASE_URL: made.url,
			BETTER_AUTH_URL: PIN
		});
		if (!run.ok) throw new Error(run.message);
		expect(run.lines.join('\n')).not.toContain(SENT_KEY);
		expect(run.lines.join('\n')).not.toMatch(/bgc_[A-Za-z0-9_-]{43}/);
		const keys = (await made.client.execute('select * from connector_key')).rows;
		expect(keys).toHaveLength(1);
		expect(JSON.stringify(keys)).not.toContain(SENT_KEY);
		expect(await findLiveKey(createDb(made.client), SENT_KEY)).toMatchObject({
			allowedBy: 'setup'
		});
	});

	it('puts a resent key in place of the stored one on a database that is set up', async () => {
		const made = await scratch();
		const own = { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN };
		const first = await runProvision([...HOSTED_ARGS, '--connector-key', SENT_KEY], own);
		if (!first.ok) throw new Error(first.message);

		const again = await runProvision([...HOSTED_ARGS, '--connector-key', RESENT_KEY], own);
		if (!again.ok) throw new Error(again.message);

		expect(again.lines.join('\n')).not.toContain(RESENT_KEY);
		const db = createDb(made.client);
		expect(await findLiveKey(db, SENT_KEY)).toBeNull();
		expect(await findLiveKey(db, RESENT_KEY)).toMatchObject({ allowedBy: 'setup' });
	});

	it('changes nothing when the key sent again is the one already stored', async () => {
		const made = await scratch();
		const own = { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN };
		const first = await runProvision([...HOSTED_ARGS, '--connector-key', SENT_KEY], own);
		if (!first.ok) throw new Error(first.message);

		const again = await runProvision([...HOSTED_ARGS, '--connector-key', SENT_KEY], own);
		if (!again.ok) throw new Error(again.message);

		expect(again.lines[0]).toBe('Already set up for Riverbank Trust. Nothing was changed.');
		expect((await made.client.execute('select revoked_at from connector_key')).rows).toEqual([
			expect.objectContaining({ revoked_at: null })
		]);
		expect(await findLiveKey(createDb(made.client), SENT_KEY)).toMatchObject({
			allowedBy: 'setup'
		});
	});

	it('refuses a key that was stored and revoked, naming the flag, and writes nothing', async () => {
		const made = await scratch();
		const own = { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN };
		for (const key of [SENT_KEY, RESENT_KEY]) {
			const run = await runProvision([...HOSTED_ARGS, '--connector-key', key], own);
			if (!run.ok) throw new Error(run.message);
		}

		const run = await runProvision(
			[...HOSTED_ARGS, ...PLATFORM_FLAGS, '--connector-key', SENT_KEY],
			own
		);

		expect(run).toMatchObject({ ok: false, status: 1 });
		expect(run.ok ? '' : run.message).toContain('--connector-key:');
		expect(run.ok ? '' : run.message).not.toContain(SENT_KEY);
		expect(await storedClient(made.client)).toEqual([]);
		expect(await findLiveKey(createDb(made.client), RESENT_KEY)).toMatchObject({
			allowedBy: 'setup'
		});
	});

	it('answers the run that lost a first-setup race with the same key as set up', async () => {
		const made = await scratch();
		const db = createDb(made.client);
		const request = { ...REQUEST, connectorKey: SENT_KEY };
		let inner: Awaited<ReturnType<typeof provisionSite>> | undefined;
		beforeNextBatch(db, async () => {
			inner = await provisionSite(db, request, PIN);
		});
		const outer = await provisionSite(db, request, PIN);

		expect(inner?.kind).toBe('created');
		expect(outer).toMatchObject({ kind: 'present', connectorKeyReplaced: false });
		expect(await counts(made.client)).toMatchObject({ keys: 1 });
	});

	it('answers the run that lost a race to store the same new key as already stored', async () => {
		const made = await scratch();
		const db = createDb(made.client);
		const first = await provisionSite(db, { ...REQUEST, connectorKey: SENT_KEY }, PIN);
		expect(first.kind).toBe('created');
		const request = { ...REQUEST, connectorKey: RESENT_KEY };
		let inner: Awaited<ReturnType<typeof provisionSite>> | undefined;
		beforeNextBatch(db, async () => {
			inner = await provisionSite(db, request, PIN);
		});
		const outer = await provisionSite(db, { ...request, platformClient: REPLACEMENT_CLIENT }, PIN);

		expect(inner).toMatchObject({ kind: 'present', connectorKeyReplaced: true });
		expect(outer).toMatchObject({ kind: 'present', connectorKeyReplaced: false });
		expect(await storedClient(made.client)).toEqual([
			expect.objectContaining({
				client_id: 'bg-platform-client-2',
				client_secret: REPLACEMENT_SECRET_SHA256
			})
		]);
		expect(await findLiveKey(db, RESENT_KEY)).toMatchObject({ allowedBy: 'setup' });
		expect(await findLiveKey(db, SENT_KEY)).toBeNull();
	});

	it('refuses the run that lost a race to store a key the other run has since ended, and leaves the stored client', async () => {
		const made = await scratch();
		const db = createDb(made.client);
		const first = await provisionSite(
			db,
			{ ...REQUEST, connectorKey: SENT_KEY, platformClient: PLATFORM_CLIENT },
			PIN
		);
		expect(first.kind).toBe('created');
		const stored = await storedClient(made.client);
		const request = { ...REQUEST, connectorKey: RESENT_KEY };
		beforeNextBatch(db, async () => {
			await provisionSite(db, request, PIN);
			await provisionSite(db, { ...REQUEST, connectorKey: THIRD_KEY }, PIN);
		});
		const outer = await provisionSite(db, { ...request, platformClient: REPLACEMENT_CLIENT }, PIN);

		expect(outer).toMatchObject({
			kind: 'refused',
			problems: [expect.objectContaining({ flag: '--connector-key' })]
		});
		expect(await findLiveKey(db, THIRD_KEY)).toMatchObject({ allowedBy: 'setup' });
		expect(await storedClient(made.client)).toEqual(stored);
	});

	it('prints that nothing was written for the run that lost a race to a key since ended', async () => {
		const made = await scratch();
		const own = { DATABASE_URL: made.url, BETTER_AUTH_URL: PIN };
		const first = await runProvision(
			[...HOSTED_ARGS, ...PLATFORM_FLAGS, '--connector-key', SENT_KEY],
			own
		);
		if (!first.ok) throw new Error(first.message);
		const stored = await storedClient(made.client);
		const other = createDb(made.client);
		beforeNextBatch(other, async () => {
			await provisionSite(other, { ...REQUEST, connectorKey: RESENT_KEY }, PIN);
			await provisionSite(other, { ...REQUEST, connectorKey: THIRD_KEY }, PIN);
		});

		const run = await runProvision(
			[
				...HOSTED_ARGS,
				...withFlag(PLATFORM_FLAGS, '--platform-client-id', 'bg-platform-client-2'),
				'--connector-key',
				RESENT_KEY
			],
			own
		);

		expect(run).toEqual({
			ok: false,
			message:
				'Nothing was written.\n' +
				'  --connector-key: has been stored here before and cannot be stored again: send a new one',
			status: 1
		});
		expect(await storedClient(made.client)).toEqual(stored);
	});

	it('refuses a key not in this site’s format, naming the flag, and writes nothing', async () => {
		const made = await scratch();
		const run = await runProvision([...HOSTED_ARGS, '--connector-key', 'not-a-key'], {
			DATABASE_URL: made.url,
			BETTER_AUTH_URL: PIN
		});
		expect(run).toMatchObject({ ok: false, status: 1 });
		expect(run.ok ? '' : run.message).toContain('--connector-key:');
		expect(run.ok ? '' : run.message).not.toContain('not-a-key');
		expect(await counts(made.client)).toEqual(NOTHING);
	});
});
