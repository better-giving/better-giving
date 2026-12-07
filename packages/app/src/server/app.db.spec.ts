import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '$lib/server/db/client';
import { all, client, run, stmt } from '$lib/server/db/database.testing';
import { webhookDelivery, webhookDestination } from '$lib/server/db/schema';
import { createDeferredWork } from '$lib/server/runtime/deferred';
import { createBackground } from './app';

// the half of ./app.spec.ts that needs a database: the client `createBackground` hands the app
// rings the doorbell on a write, so the group's run follows it. the raw client would write the same
// rows and ring nothing, which is the one thing the router's handle must not be.

let stop: (() => void) | undefined;

beforeEach(async () => {
	for (const table of ['webhook_delivery', 'webhook_destination', 'job_doorbell']) {
		await run(stmt(`delete from ${table}`));
	}
});

afterEach(() => {
	stop?.();
	stop = undefined;
});

const SECRET = `whsec_${'A'.repeat(43)}=`;
const HOUR_MS = 3_600_000;

/** a destination and one delivery owed an hour on, written in one batch through `handle`. */
async function writeOwedDelivery(handle: Parameters<typeof createDb>[0]) {
	const db = createDb(handle);
	const destinationId = '019fb400-0000-7000-8000-000000000001';
	await db.batch([
		db.insert(webhookDestination).values({
			id: destinationId,
			url: 'https://crm.example.org/hooks',
			signingSecret: SECRET
		}),
		db.insert(webhookDelivery).values({
			id: `msg_${crypto.randomUUID()}`,
			destinationId,
			event: 'gift.made',
			subjectId: 'pay_1',
			nextAttemptAt: new Date(Date.now() + HOUR_MS)
		})
	]);
}

const doorbellGroups = async () =>
	(await all(stmt('select job_group from job_doorbell'))).map((row) => row.job_group);

describe('the client the bundle hands the app', () => {
	it('rings the group a write feeds, so its run leaves the doorbell for what is owed', async () => {
		const deferred = createDeferredWork();
		const { runtime, background } = createBackground({ env: {} as Env, deferred, client });
		stop = () => background.stop();

		await writeOwedDelivery(runtime.client);
		await deferred.settled();

		expect(await doorbellGroups()).toEqual(['webhooks']);
	});

	it('is the only thing that rings: the raw client leaves the same rows and no doorbell', async () => {
		const deferred = createDeferredWork();
		const { background } = createBackground({ env: {} as Env, deferred, client });
		stop = () => background.stop();

		await writeOwedDelivery(client);
		await deferred.settled();

		expect(await doorbellGroups()).toEqual([]);
	});
});
