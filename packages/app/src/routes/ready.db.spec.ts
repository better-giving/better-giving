import { afterEach, describe, expect, it, vi } from 'vitest';
import { client, MIGRATIONS, openUnmigrated, run, stmt } from '$lib/server/db/database.testing';
import { createDeferredWork } from '$lib/server/runtime/deferred';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';
import { requestContext } from '../request-context';
import { loader } from './ready';

// a db spec because the migration it names is a row of the applied-migrations table a real
// `applyMigrations` wrote, in a real libSQL file.

const env = readEnv({}, specRateLimiters());

afterEach(() => {
	vi.unstubAllGlobals();
});

async function ask(on = client) {
	const context = requestContext({ env, deferred: createDeferredWork(), client: on });
	const response = await loader({ context } as unknown as Parameters<typeof loader>[0]);
	return { response, body: (await response.json()) as unknown };
}

describe('GET /ready', () => {
	it('answers the build’s version and the newest applied migration, and nothing else', async () => {
		vi.stubGlobal('__BETTER_GIVING_VERSION__', 'build-a');
		// the last file of the committed chain, which `applyMigrations` records last.
		const newest = MIGRATIONS.at(-1)?.name;
		expect(newest).toMatch(/^\d{4}_.+\.sql$/);

		const { response, body } = await ask();

		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(body).toEqual({ version: 'build-a', migration: newest });
		expect(Object.keys(body as object).sort()).toEqual(['migration', 'version']);
	});

	it('names the version the connector reports where the build named none', async () => {
		vi.stubGlobal('__BETTER_GIVING_VERSION__', null);
		expect((await ask()).body).toMatchObject({ version: '0.0.0' });
	});

	it('answers a null migration against a database that recorded none', async () => {
		vi.stubGlobal('__BETTER_GIVING_VERSION__', 'build-a');
		const empty = await openUnmigrated();
		await empty.execute(
			'create table d1_migrations(id integer primary key autoincrement, name text unique)'
		);

		const { response, body } = await ask(empty);

		expect(response.status).toBe(200);
		expect(body).toEqual({ version: 'build-a', migration: null });
	});

	it('answers 200 with a null migration where the read fails', async () => {
		vi.stubGlobal('__BETTER_GIVING_VERSION__', 'build-a');
		// a database `pnpm db:migrate` has not reached has no applied-migrations table to read.
		const unmigrated = await openUnmigrated();

		const { response, body } = await ask(unmigrated);

		expect(response.status).toBe(200);
		expect(body).toEqual({ version: 'build-a', migration: null });
	});

	it('follows the newest recorded migration by order recorded, not by name', async () => {
		vi.stubGlobal('__BETTER_GIVING_VERSION__', 'build-a');
		// sorts before every committed name and is recorded last.
		const probe = '0000_aaa_probe.sql';
		await run(stmt('insert into d1_migrations (name) values (?1)', probe));
		try {
			expect((await ask()).body).toEqual({ version: 'build-a', migration: probe });
		} finally {
			await run(stmt('delete from d1_migrations where name = ?1', probe));
		}
	});
});
