import { pathToFileURL } from 'node:url';
import { MAX_ALLOWED_ORIGINS } from '@better-giving/operator/origins';
import { beforeAll, describe, expect, it } from 'vitest';
import { readInvitation } from './auth/invitations';
import { STAFF_USER_EMAIL } from './auth';
import { findLiveKey } from './connector/keys';
import { beforeNextBatch } from './db/batch.testing';
import { createDb } from './db/client';
import { MIGRATIONS, openUnmigrated } from './db/database.testing';
import { applyMigrations } from './db/migrate';
import { sqliteResultCode } from './db/rejection';
import { type ProvisionRequest, provisionSite, runProvision } from './provision';
import { replaceSites } from './sites/queries';
import { parseSites } from './sites/site-input';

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

const REQUEST: ProvisionRequest = {
	registeredName: 'Riverbank Trust',
	taxId: '12-3456789',
	address: '1 River Rd',
	city: 'Springfield',
	country: 'United States',
	notificationEmail: 'giving@riverbank.example',
	memberEmail: 'nadia@riverbank.example',
	website: 'https://give.riverbank.example'
};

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

const NOTHING = { profile: 0, forms: 0, sites: 0, invitations: 0, keys: 0 };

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
	});
});

describe('db:provision member refusals', () => {
	it.each([
		['the deployer’s own sign-in', STAFF_USER_EMAIL, '--member-email: already signs in here'],
		['an address that is not one', 'nadia', '--member-email: must be an email address']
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
		]
	])('reads %s', async (_name, website, origins) => {
		const made = await scratch();
		const outcome = await provisionSite(createDb(made.client), { ...REQUEST, website }, PIN);
		expect(outcome).toMatchObject({ kind: 'created', origins });
		const sites = (await made.client.execute('select origin from site order by position')).rows;
		expect(sites.map((row) => row.origin)).toEqual(origins);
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
