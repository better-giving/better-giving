import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { client, first, run, stmt } from '$lib/server/db/database.testing';
import { createDb, type Db } from '$lib/server/db/client';
import {
	CONNECTOR_KEY_SHAPE,
	IDLE_KEY_REVOKE_MS,
	SETUP_KEY_ALLOWED_BY,
	findLiveKey,
	issueCode,
	readSetupKey,
	redeemCode,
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

async function allowKey(at: Date) {
	const code = await issueCode(db, 'a-staff-member', at);
	const minted = await redeemCode(db, code, at);
	if (!minted) throw new Error('the fixture could not redeem its code');
	return minted;
}

describe('the setup key', () => {
	it('is stored as a hash, named for setup, and admits', async () => {
		const minted = await setupKey(NOW);

		expect(minted.key).toMatch(CONNECTOR_KEY_SHAPE);
		const row = await first<{ allowed_by: string; key_hash: string }>(
			stmt('select allowed_by, key_hash from connector_key where id = ?1', minted.id)
		);
		expect(row?.allowed_by).toBe(SETUP_KEY_ALLOWED_BY);
		expect(row?.key_hash).not.toContain(minted.key);
		expect((await findLiveKey(db, minted.key))?.id).toBe(minted.id);
		expect(await readSetupKey(db)).toMatchObject({
			id: minted.id,
			prefix: minted.key.slice(0, 8),
			lastFour: minted.key.slice(-4)
		});
	});

	it('survives the idle sweep unused for 91 days and still admits, where an Allow key of that age is revoked', async () => {
		expect(IDLE_KEY_REVOKE_MS).toBeLessThan(91 * DAY);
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
});
