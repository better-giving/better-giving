import { beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '$lib/server/db/client';
import { all, client, run, stmt } from '$lib/server/db/database.testing';
import { sweepProviderLeftovers } from './provider-sweep';

// a db spec because what is asserted is which rows a sweep deletes from the real tables.

const NOW = new Date('2026-12-07T12:15:00Z');
const PAST = NOW.getTime() - 60_000;
const LATER = NOW.getTime() + 60_000;

const db = createDb(client);

beforeEach(async () => {
	await run(stmt('delete from auth_oauth_access_token'));
	await run(stmt('delete from auth_verification'));
});

async function token(id: string, expiresAt: number): Promise<void> {
	await run(
		stmt(
			`insert into auth_oauth_access_token (id, access_token, refresh_token, access_token_expires_at,
			 refresh_token_expires_at, client_id, user_id, scopes, created_at, updated_at)
			 values (?, ?, ?, ?, ?, 'bg-platform-client', null, 'openid', 0, 0)`,
			id,
			`access-${id}`,
			`refresh-${id}`,
			expiresAt,
			LATER
		)
	);
}

async function verification(identifier: string, expiresAt: number): Promise<void> {
	await run(
		stmt(
			`insert into auth_verification (id, identifier, value, expires_at, created_at, updated_at)
			 values (?, ?, '{}', ?, 0, 0)`,
			identifier,
			identifier,
			expiresAt
		)
	);
}

describe('sweepProviderLeftovers', () => {
	it('deletes access tokens past their expiry and keeps the rest', async () => {
		await token('spent', PAST);
		await token('live', LATER);
		await sweepProviderLeftovers(db, NOW);
		expect((await all(stmt('select id from auth_oauth_access_token'))).map((r) => r.id)).toEqual([
			'live'
		]);
	});

	it('deletes authorization codes past their expiry, and leaves reset links to their own deletes', async () => {
		await verification('expired-code', PAST);
		await verification('live-code', LATER);
		await verification('reset-password:expired-link', PAST);
		await sweepProviderLeftovers(db, NOW);
		expect(
			(await all(stmt('select identifier from auth_verification order by identifier'))).map(
				(r) => r.identifier
			)
		).toEqual(['live-code', 'reset-password:expired-link']);
	});
});
