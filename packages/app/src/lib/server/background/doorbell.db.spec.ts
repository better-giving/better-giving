import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb } from '../db/client';
import { client, run, stmt } from '../db/database.testing';
import { rejectionCode } from '../db/rejection.testing';
import { contact, orgProfile, webhookDestination } from '../db/schema';
import { createDeferredWork } from '../runtime/deferred';
import {
	DEFAULT_TABLE_GROUPS,
	type DoorbellTransport,
	type JobGroup,
	type TableDoorbellMap,
	ringingClient,
	runHandle
} from './doorbell';

// which writes ring which groups, over a real libSQL file and the statements drizzle writes: the
// rule reads each statement's text and the rows it reports changed, so an insert, an upsert and a
// `batch()` are driven through the wrapper the way the request path drives them.

const SECRET = `whsec_${'A'.repeat(43)}=`;

let rung: JobGroup[];
let deferred: ReturnType<typeof createDeferredWork>;
const transport: DoorbellTransport = {
	ring: async (group) => {
		rung.push(group);
	}
};

beforeEach(async () => {
	rung = [];
	deferred = createDeferredWork();
	for (const table of ['webhook_destination', 'org_profile', 'payment', 'donation', 'contact']) {
		await run(stmt(`delete from ${table}`));
	}
});

/** the request path's handle: drizzle over the ringing client. */
const requestDb = () => createDb(ringingClient(client, { transport, deferred }));

const destination = { url: 'https://crm.example.org/hooks', signingSecret: SECRET };
const profile = { id: 'default', legalName: 'Org' };

describe('the statements drizzle writes', () => {
	it('rings the group of an insert', async () => {
		await requestDb().insert(webhookDestination).values(destination);
		await deferred.settled();

		expect(rung).toEqual(['webhooks']);
	});

	it('rings for an upsert that inserted and for one that updated', async () => {
		const db = requestDb();
		const upsert = (legalName: string) =>
			db
				.insert(orgProfile)
				.values({ ...profile, legalName })
				.onConflictDoUpdate({ target: orgProfile.id, set: { legalName } });

		await upsert('Org');
		await deferred.settled();
		expect(rung).toEqual(['match']);

		await upsert('Renamed');
		await deferred.settled();
		expect(rung).toEqual(['match', 'match']);
	});

	it('rings each group once for a batch that wrote its tables, whatever the count of statements', async () => {
		const db = requestDb();
		await db.batch([
			db.insert(webhookDestination).values(destination),
			db.insert(webhookDestination).values(destination),
			db.insert(orgProfile).values(profile)
		]);
		await deferred.settled();

		expect(rung.sort()).toEqual(['match', 'webhooks']);
	});

	it('rings for the statements of a batch that changed rows, and not for one that changed none', async () => {
		const db = requestDb();
		await db.insert(webhookDestination).values(destination);
		await deferred.settled();
		rung = [];

		await db.batch([
			db.update(orgProfile).set({ legalName: 'x' }).where(eq(orgProfile.id, 'nobody')),
			db.update(webhookDestination).set({ pausedAt: new Date(0) })
		]);
		await deferred.settled();

		expect(rung).toEqual(['webhooks']);
	});

	it('rings nothing for a read, or for a write that changed no row', async () => {
		const db = requestDb();

		await db.select().from(orgProfile);
		await db.update(orgProfile).set({ legalName: 'x' }).where(eq(orgProfile.id, 'nobody'));
		await db.delete(webhookDestination);
		await deferred.settled();

		expect(rung).toEqual([]);
	});

	it('rings nothing for a write the database refused', async () => {
		const refused = requestDb()
			.insert(webhookDestination)
			.values({ ...destination, url: 'http://crm.example.org/hooks' });

		expect(await rejectionCode(() => refused)).toContain('SQLITE_CONSTRAINT_CHECK');
		await deferred.settled();

		expect(rung).toEqual([]);
	});

	it('rings nothing for a table no group reads', async () => {
		await requestDb().insert(contact).values({ kind: 'individual', displayName: 'Ada' });
		await deferred.settled();

		expect(rung).toEqual([]);
	});
});

describe('a payment', () => {
	const DONATION_ID = '019fb400-0000-7000-8000-000000000002';
	const insertPayment = (id: string) =>
		stmt(
			`insert into payment (id, donation_id, amount_minor, currency, direction, method, status,
			                      occurred_at, created_at)
			 values (?, ?, 10000, 'USD', 'inbound', 'card', 'succeeded', 0, 0)`,
			id,
			DONATION_ID
		);

	beforeEach(async () => {
		await run(
			stmt(
				`insert into contact (id, kind, display_name, created_at, updated_at)
				 values ('019fb400-0000-7000-8000-000000000001', 'individual', 'Ada', 0, 0)`
			)
		);
		await run(
			stmt(
				`insert into donation (id, contact_id, total_minor, currency, fee_minor, received_at, created_at)
				 values (?, '019fb400-0000-7000-8000-000000000001', 10000, 'USD', 0, 0, 0)`,
				DONATION_ID
			)
		);
	});

	it('rings the crypto read-back and the refund notice when inserted, and nothing when updated', async () => {
		const ringing = ringingClient(client, { transport, deferred });

		await ringing.execute(insertPayment('p1'));
		await deferred.settled();
		expect(rung).toEqual(['crypto', 'refunds']);

		rung = [];
		await ringing.execute(stmt(`update payment set last_tried_at = 1 where id = 'p1'`));
		await deferred.settled();
		expect(rung).toEqual([]);
	});

	it('does not ring the group whose run wrote it', async () => {
		const handle = runHandle(client, { transport, deferred }, 'crypto');

		await handle.run(
			sql.raw(
				`insert into payment (id, donation_id, amount_minor, currency, direction, method, status, occurred_at, created_at) values ('p2', '${DONATION_ID}', 1, 'USD', 'inbound', 'card', 'succeeded', 0, 0)`
			)
		);
		await deferred.settled();

		expect(rung).toEqual(['refunds']);
	});
});

describe('a transport that fails', () => {
	it('is reported to the deferred tracker and never to the writer', async () => {
		const failed = vi.fn();
		const tracker = createDeferredWork(failed);
		const db = createDb(
			ringingClient(client, {
				transport: {
					ring: async () => {
						throw new Error('no queue');
					}
				},
				deferred: tracker
			})
		);

		await expect(db.insert(orgProfile).values(profile)).resolves.toBeDefined();
		await tracker.settled();

		expect(failed).toHaveBeenCalledOnce();
	});
});

describe('custom tableGroups', () => {
	type CustomGroup = JobGroup | 'custom';

	it('omits rings for tables excluded from custom tableGroups and rings custom groups', async () => {
		const customRung: CustomGroup[] = [];
		const customTransport: DoorbellTransport<CustomGroup> = {
			ring: async (group) => {
				customRung.push(group);
			}
		};
		const { webhook_destination: _omitted, ...rest } = DEFAULT_TABLE_GROUPS;
		const tableGroups: TableDoorbellMap<CustomGroup> = {
			...rest,
			org_profile: { groups: ['custom'], insertOnly: false }
		};
		const db = createDb(
			ringingClient<CustomGroup>(client, { transport: customTransport, deferred, tableGroups })
		);

		await db.insert(webhookDestination).values(destination);
		await db.insert(orgProfile).values(profile);
		await deferred.settled();

		expect(customRung).toEqual(['custom']);
	});

	it('honours insertOnly: true on a custom tableGroups entry', async () => {
		const customRung: CustomGroup[] = [];
		const customTransport: DoorbellTransport<CustomGroup> = {
			ring: async (group) => {
				customRung.push(group);
			}
		};
		const tableGroups: TableDoorbellMap<CustomGroup> = {
			org_profile: { groups: ['custom'], insertOnly: true }
		};
		const db = createDb(
			ringingClient<CustomGroup>(client, { transport: customTransport, deferred, tableGroups })
		);

		await db.insert(orgProfile).values(profile);
		await deferred.settled();
		expect(customRung).toEqual(['custom']);

		customRung.length = 0;
		await db.update(orgProfile).set({ legalName: 'Renamed' }).where(eq(orgProfile.id, 'default'));
		await deferred.settled();
		expect(customRung).toEqual([]);
	});

	it('suppresses self-rings when runHandle runs a custom group with custom tableGroups', async () => {
		const customRung: CustomGroup[] = [];
		const customTransport: DoorbellTransport<CustomGroup> = {
			ring: async (group) => {
				customRung.push(group);
			}
		};
		const tableGroups: TableDoorbellMap<CustomGroup> = {
			org_profile: { groups: ['custom', 'match'], insertOnly: false }
		};
		const handle = runHandle<CustomGroup>(
			client,
			{ transport: customTransport, deferred, tableGroups },
			'custom'
		);

		await handle.insert(orgProfile).values(profile);
		await deferred.settled();

		expect(customRung).toEqual(['match']);
	});
});
