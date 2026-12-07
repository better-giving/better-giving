import type { Client } from '@libsql/client';
import { describe, expect, it, vi } from 'vitest';
import { createDeferredWork } from '../runtime/deferred';
import { type JobGroup, ringingClient } from './doorbell';

// which statements ring which groups, over a client that answers what it is told: the rule is read
// off the statement's text and the rows it reports changed, so no database is needed.

async function ringsFor(sql: string, rowsAffected = 1, running?: JobGroup) {
	const rung: JobGroup[] = [];
	const deferred = createDeferredWork();
	const client = {
		execute: async () => ({ rowsAffected }),
		batch: async (statements: unknown[]) => statements.map(() => ({ rowsAffected }))
	} as unknown as Client;
	const ringing = ringingClient(client, {
		transport: {
			ring: async (group) => {
				rung.push(group);
			}
		},
		deferred,
		...(running === undefined ? {} : { running })
	});
	await ringing.execute(sql);
	await deferred.settled();
	return rung;
}

describe('the statements that ring', () => {
	it('rings the books for a write to its outbox, as drizzle spells it', async () => {
		expect(await ringsFor('insert into "quickbooks_sync" ("id") values (?)')).toEqual([
			'quickbooks'
		]);
	});

	it('rings the match group for a profile saved', async () => {
		expect(await ringsFor('update `org_profile` set `legal_name` = ?')).toEqual(['match']);
	});

	it('rings the crypto read-back and the refund notice for a new payment', async () => {
		expect(await ringsFor('insert into "payment" ("id") values (?)')).toEqual([
			'crypto',
			'refunds'
		]);
	});

	it('rings nothing for an update of a payment: a settlement or a try leaves nothing new owed', async () => {
		expect(await ringsFor('update "payment" set "last_tried_at" = ?')).toEqual([]);
	});

	it('rings nothing for a table no group reads', async () => {
		expect(await ringsFor('insert into "donation" ("id") values (?)')).toEqual([]);
	});

	it('rings nothing for a read, or for a write that changed no row', async () => {
		expect(await ringsFor('select * from "zapier_delivery"')).toEqual([]);
		expect(await ringsFor('delete from "zapier_delivery"', 0)).toEqual([]);
	});

	it('rings nothing for the group whose run wrote', async () => {
		expect(await ringsFor('insert into "payment" ("id") values (?)', 1, 'crypto')).toEqual([
			'refunds'
		]);
	});

	it('rings each group once for a batch that wrote its tables several times', async () => {
		const rung: JobGroup[] = [];
		const deferred = createDeferredWork();
		const client = {
			batch: async (statements: unknown[]) => statements.map(() => ({ rowsAffected: 1 }))
		} as unknown as Client;
		const ringing = ringingClient(client, {
			transport: {
				ring: async (group) => {
					rung.push(group);
				}
			},
			deferred
		});

		await ringing.batch(
			[
				'insert into zapier_delivery (id) values (1)',
				'insert into zapier_delivery (id) values (2)',
				'insert into webhook_delivery (id) values (1)'
			],
			'write'
		);
		await deferred.settled();

		expect(rung.sort()).toEqual(['webhooks', 'zapier']);
	});

	it('reports a transport that fails to the deferred tracker, never to the writer', async () => {
		const failed = vi.fn();
		const deferred = createDeferredWork(failed);
		const client = { execute: async () => ({ rowsAffected: 1 }) } as unknown as Client;
		const ringing = ringingClient(client, {
			transport: {
				ring: async () => {
					throw new Error('no queue');
				}
			},
			deferred
		});

		await expect(ringing.execute('insert into gift_match (id) values (1)')).resolves.toBeDefined();
		await deferred.settled();

		expect(failed).toHaveBeenCalledOnce();
	});
});
