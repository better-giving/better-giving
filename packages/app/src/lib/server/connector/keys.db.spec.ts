import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { beforeNextBatch } from '$lib/server/db/batch.testing';
import { client, first, run, stmt } from '$lib/server/db/database.testing';
import { createDb, type Db } from '$lib/server/db/client';
import { authUser } from '$lib/server/db/auth-schema';
import { sqliteResultCode } from '$lib/server/db/rejection';
import {
	CONNECTOR_KEY_SHAPE,
	SETUP_KEY_ALLOWED_BY,
	findLiveKey,
	issueCode,
	listConnections,
	readSetupKey,
	redeemCode,
	revokeConnectorKey,
	rotateSetupKey,
	setupKeyInsert,
	sweepConnectorLeftovers
} from './keys';

// a db spec because what is asserted is which rows a real sweep leaves live and which key a real
// lookup still admits.

const DAY = 24 * 60 * 60_000;
const NOW = new Date('2026-12-04T12:00:00Z');
const NINETY_ONE_DAYS_AGO = new Date(NOW.getTime() - 91 * DAY);

let db: Db;
beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await run(stmt('delete from photo_link'));
	await run(stmt('delete from connector_key'));
	await run(stmt('delete from connector_code'));
});

async function setupKey(at: Date) {
	const minted = setupKeyInsert(db, at);
	await minted.statement;
	return minted;
}

async function allowKey(at: Date, member = 'a-staff-member') {
	const code = await issueCode(db, member, null, at);
	const minted = await redeemCode(db, code, at);
	if (!minted) throw new Error('the fixture could not redeem its code');
	return minted;
}

it('names who allowed each live connection: setup’s own, a nameless member by email, and one whose member is gone', async () => {
	await allowKey(new Date(NOW.getTime() - 2 * DAY));
	await db.insert(authUser).values({
		id: 'nameless',
		name: ' ',
		email: 'ada@riverbanktrust.org',
		createdAt: NOW,
		updatedAt: NOW
	});
	onTestFinished(async () => {
		await db.delete(authUser).where(eq(authUser.id, 'nameless'));
	});
	await allowKey(new Date(NOW.getTime() - DAY), 'nameless');
	await setupKey(NOW);

	expect((await listConnections(db)).map((row) => row.allowedByName)).toEqual([
		'This deployment’s setup',
		'ada@riverbanktrust.org',
		'A removed member'
	]);
});

describe('the setup key', () => {
	it('is stored as a hash, named for setup, and admits', async () => {
		const minted = await setupKey(NOW);

		expect(minted.key).toMatch(CONNECTOR_KEY_SHAPE);
		const row = await first<{ allowed_by: string; key_hash: string }>(
			stmt('select allowed_by, key_hash from connector_key where id = ?1', minted.id)
		);
		expect(row?.allowed_by).toBe(SETUP_KEY_ALLOWED_BY);
		expect(row?.key_hash).toBe(createHash('sha256').update(minted.key).digest('hex'));
		expect((await findLiveKey(db, minted.key))?.id).toBe(minted.id);
		expect(await readSetupKey(db)).toMatchObject({
			id: minted.id,
			prefix: minted.key.slice(0, 8),
			lastFour: minted.key.slice(-4)
		});
	});

	it('survives the idle sweep unused for 91 days and still admits, where an Allow key of that age is revoked', async () => {
		const setup = await setupKey(NINETY_ONE_DAYS_AGO);
		const allowed = await allowKey(NINETY_ONE_DAYS_AGO);

		await sweepConnectorLeftovers(db, NOW);

		expect((await findLiveKey(db, setup.key))?.id).toBe(setup.id);
		expect(await findLiveKey(db, allowed.key)).toBeNull();
		const swept = await first<{ revoked_by: string }>(
			stmt('select revoked_by from connector_key where id = ?1', allowed.id)
		);
		expect(swept?.revoked_by).toBe('connector');
	});

	it('survives the idle sweep after a use 91 days ago, where an Allow key last used then is revoked', async () => {
		const setup = await setupKey(new Date(NOW.getTime() - 200 * DAY));
		const allowed = await allowKey(new Date(NOW.getTime() - 100 * DAY));
		await run(stmt('update connector_key set last_used_at = ?1', NINETY_ONE_DAYS_AGO.getTime()));

		await sweepConnectorLeftovers(db, NOW);

		expect((await findLiveKey(db, setup.key))?.id).toBe(setup.id);
		expect(await findLiveKey(db, allowed.key)).toBeNull();
	});

	it('is kept by the idle sweep for an Allow key minted 91 days ago and used since', async () => {
		const allowed = await allowKey(NINETY_ONE_DAYS_AGO);
		await run(stmt('update connector_key set last_used_at = ?1', NOW.getTime() - DAY));

		await sweepConnectorLeftovers(db, NOW);

		expect((await findLiveKey(db, allowed.key))?.id).toBe(allowed.id);
	});

	it('is replaced by a rotate: the old row revoked as the dashboard, one new key that admits', async () => {
		const old = await setupKey(NOW);

		const fresh = await rotateSetupKey(db, new Date(NOW.getTime() + DAY));

		expect(fresh.key).not.toBe(old.key);
		expect(await findLiveKey(db, old.key)).toBeNull();
		expect((await findLiveKey(db, fresh.key))?.id).toBe(fresh.id);
		const revoked = await first<{ revoked_by: string }>(
			stmt('select revoked_by from connector_key where id = ?1', old.id)
		);
		expect(revoked?.revoked_by).toBe('dashboard');
		const live = await first<{ n: number }>(
			stmt('select count(*) as n from connector_key where revoked_at is null')
		);
		expect(live?.n).toBe(1);
		expect((await readSetupKey(db))?.id).toBe(fresh.id);
	});

	it('is left alone by a rotate for an Allow key beside it', async () => {
		await setupKey(NOW);
		const allowed = await allowKey(NOW);

		await rotateSetupKey(db, NOW);

		expect((await findLiveKey(db, allowed.key))?.id).toBe(allowed.id);
	});

	it('is minted by a rotate where none is live, which revokes nothing', async () => {
		const fresh = await rotateSetupKey(db, NOW);

		expect((await findLiveKey(db, fresh.key))?.id).toBe(fresh.id);
		const all = await first<{ n: number }>(stmt('select count(*) as n from connector_key'));
		expect(all?.n).toBe(1);
	});

	it('is left live once by two overlapping rotates: the one whose batch lands last', async () => {
		const old = await setupKey(NOW);
		let inner: Awaited<ReturnType<typeof rotateSetupKey>> | undefined;
		beforeNextBatch(db, async () => {
			inner = await rotateSetupKey(db, NOW);
		});

		const outer = await rotateSetupKey(db, NOW);

		const live = (
			await client.execute(
				"select id from connector_key where allowed_by = 'setup' and revoked_at is null"
			)
		).rows;
		expect(live.map((row) => row.id)).toEqual([outer.id]);
		expect(await findLiveKey(db, old.key)).toBeNull();
		if (!inner) throw new Error('the inner rotate did not run');
		expect(await findLiveKey(db, inner.key)).toBeNull();
	});

	it('is rotated after a Revoke: the revoked row stays revoked and one new key admits', async () => {
		const old = await setupKey(NOW);
		await revokeConnectorKey(db, old.id, 'dashboard', NOW);

		const fresh = await rotateSetupKey(db, new Date(NOW.getTime() + DAY));

		expect(await findLiveKey(db, old.key)).toBeNull();
		expect((await findLiveKey(db, fresh.key))?.id).toBe(fresh.id);
	});

	it('ends the photo links the old key handed out when a rotate revokes it, and no one else’s', async () => {
		const old = await setupKey(NOW);
		const allowed = await allowKey(NOW);
		await withPhotoLinks([old.id, allowed.id], async () => {
			await rotateSetupKey(db, new Date(NOW.getTime() + DAY));

			const links = (
				await client.execute('select connector_key_id, used_at from photo_link order by id')
			).rows;
			expect(Object.fromEntries(links.map((row) => [row.connector_key_id, row.used_at]))).toEqual({
				[old.id]: NOW.getTime() + DAY,
				[allowed.id]: null
			});
		});
	});

	it('leaves the old key admitting and mints nothing when the rotate’s batch fails', async () => {
		const old = await setupKey(NOW);
		// the batch revokes the old key before it inserts the new one.
		await client.execute(
			"create trigger refuse_mint before insert on connector_key begin select raise(abort, 'refused'); end"
		);
		try {
			const failure = await rotateSetupKey(db, new Date(NOW.getTime() + DAY)).then(
				() => undefined,
				(error: unknown) => error
			);

			expect(sqliteResultCode(failure)).toBe('SQLITE_CONSTRAINT_TRIGGER');
		} finally {
			await client.execute('drop trigger refuse_mint');
		}
		expect((await findLiveKey(db, old.key))?.id).toBe(old.id);
		const all = await first<{ n: number }>(stmt('select count(*) as n from connector_key'));
		expect(all?.n).toBe(1);
	});
});

/**
 * a photo link for each key id, on a page that does not exist: the foreign key to `page` is
 * switched off for the insert, and the rows are gone when `body` returns.
 */
async function withPhotoLinks(keyIds: string[], body: () => Promise<void>) {
	await client.execute('pragma foreign_keys = off');
	try {
		for (const [i, keyId] of keyIds.entries()) {
			await run(
				stmt(
					`insert into photo_link (id, token_hash, page_id, connector_key_id, created_at, expires_at)
					 values (?1, ?2, 'no-page', ?3, ?4, ?5)`,
					`link-${i}`,
					String(i).repeat(64),
					keyId,
					NOW.getTime(),
					NOW.getTime() + 10 * DAY
				)
			);
		}
		await body();
	} finally {
		await run(stmt('delete from photo_link'));
		await client.execute('pragma foreign_keys = on');
	}
}
