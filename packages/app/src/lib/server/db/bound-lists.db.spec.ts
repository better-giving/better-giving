import type { Client, InStatement } from '@libsql/client';
import { inArray } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { campaignsOwning } from '../connector/reads';
import { readContactSummaries, readDonorGiving } from '../contacts/queries';
import { listDonations } from '../donations/queries';
import { readGiftsThroughForms } from '../ledger/queries';
import { emptySupporterTables, pendingPage, STARTED_AT } from '../supporters/fundraiser.testing';
import { PENDING_PAGE_KEEP_MS, sweepSupporterLeftovers } from '../supporters/sweep';
import { insertPage } from '../pages/page-row.testing';
import { createDb, type Db } from './client';
import { all, client, run, stmt } from './database.testing';
import { contact, donation, payment } from './schema';

// each read or sweep that takes a list of ids of any length binds it as one JSON value (`inPage` in
// ./id-set.ts), so a statement binds one value however long the list. each case hands one
// such site 150 ids, or 120 rows, through a client that records the values every statement binds.

/** the most values any one statement bound, through `execute` or `batch`. */
function bindingCounter(): { readonly client: Client; readonly mostBound: () => number } {
	let most = 0;
	const bound = (statement: InStatement) => {
		if (typeof statement === 'string') return;
		const args = statement.args ?? [];
		most = Math.max(most, Array.isArray(args) ? args.length : Object.keys(args).length);
	};
	const watching = new Proxy(client, {
		get(target, key) {
			if (key === 'execute') {
				return (statement: InStatement) => {
					bound(statement);
					return target.execute(statement);
				};
			}
			if (key === 'batch') {
				return (list: InStatement[], mode?: Parameters<Client['batch']>[1]) => {
					list.forEach(bound);
					return target.batch(list, mode);
				};
			}
			const value: unknown = Reflect.get(target, key, target);
			return typeof value === 'function' ? value.bind(target) : value;
		}
	});
	return { client: watching, mostBound: () => most };
}

const WANTED = 150;
const UNWANTED = 20;

const nameOf = (n: number) => `Donor ${n}`;

/** `WANTED` contacts a read asks for and `UNWANTED` it does not, ids returned for the first group. */
async function seedContacts(): Promise<string[]> {
	for (const table of ['payment', 'donation', 'contact']) await run(stmt(`delete from ${table}`));
	const rows = Array.from({ length: WANTED + UNWANTED }, (_, n) => ({
		id: `id-${n}`,
		kind: 'individual' as const,
		displayName: nameOf(n)
	}));
	await db.insert(contact).values(rows);
	return rows.slice(0, WANTED).map((row) => row.id);
}

let db: Db;
beforeAll(() => {
	db = createDb(client);
});

describe('the counter', () => {
	it('sees every value an ordinary IN list binds, so a bound of 1 or 0 is a finding', async () => {
		const ids = await seedContacts();
		const watching = bindingCounter();
		await createDb(watching.client).select().from(contact).where(inArray(contact.id, ids));
		expect(watching.mostBound()).toBe(WANTED);
	});
});

describe('the counter through batch', () => {
	it('sees every value a statement in a batch binds, so the sweep’s delete is counted', async () => {
		const ids = await seedContacts();
		const watching = bindingCounter();
		await createDb(watching.client).batch([
			createDb(watching.client).delete(contact).where(inArray(contact.id, ids))
		]);
		expect(watching.mostBound()).toBe(WANTED);
	});
});

describe('a list of ids of any length', () => {
	let ids: string[];
	beforeEach(async () => {
		ids = await seedContacts();
	});

	it('is one bound value in the donor file’s giving figures, and returns exactly the donors asked for', async () => {
		const watching = bindingCounter();
		const giving = await readDonorGiving(createDb(watching.client), ids);
		expect(watching.mostBound()).toBeGreaterThan(0);
		expect(watching.mostBound()).toBeLessThanOrEqual(100);
		expect([...giving.keys()].sort()).toEqual([...ids].sort());
	});

	it('is one bound value in a list of donors’ names, and returns exactly the donors asked for', async () => {
		const watching = bindingCounter();
		const names = await readContactSummaries(createDb(watching.client), ids);
		expect(watching.mostBound()).toBeGreaterThan(0);
		expect(watching.mostBound()).toBeLessThanOrEqual(100);
		expect(names.size).toBe(WANTED);
		expect(names.get('id-0')?.displayName).toBe(nameOf(0));
		expect(names.get('id-149')?.displayName).toBe(nameOf(149));
		expect(names.has(`id-${WANTED}`)).toBe(false);
	});

	it('is one bound value in what a list of forms has raised', async () => {
		const watching = bindingCounter();
		await readGiftsThroughForms(createDb(watching.client), ids);
		expect(watching.mostBound()).toBeGreaterThan(0);
		expect(watching.mostBound()).toBeLessThanOrEqual(100);
	});

	it('is one bound value in the attempts on a batch of gifts', async () => {
		const receivedAt = new Date('2026-10-01T09:00:00Z');
		const paid = { currency: 'USD', provider: 'stripe', direction: 'inbound' } as const;
		await db
			.insert(donation)
			.values(
				ids.map((id) => ({ id, contactId: id, totalMinor: 1_000, currency: 'USD', receivedAt }))
			);
		await db.insert(payment).values(
			ids.map((id) => ({
				...paid,
				id: `pay-${id}`,
				donationId: id,
				providerTxnId: `txn-${id}`,
				amountMinor: 1_000,
				method: 'card' as const,
				status: 'succeeded' as const,
				occurredAt: receivedAt
			}))
		);
		const watching = bindingCounter();

		const { donations } = await listDonations(createDb(watching.client), {}, null, WANTED);

		expect(watching.mostBound()).toBeGreaterThan(0);
		expect(watching.mostBound()).toBeLessThanOrEqual(100);
		expect(donations.map((gift) => gift.rail?.method)).toEqual(Array(WANTED).fill('card'));
	});

	it('is one bound value in a connector page’s campaigns, and names each campaign its own', async () => {
		await run(stmt('delete from page'));
		await run(stmt('delete from form'));
		const pageIds: string[] = [];
		for (let n = 0; n < 130; n += 1) pageIds.push(await insertPage(db, 'campaign'));
		const owned = await all<{ id: string; form_id: string }>(
			stmt('select id, form_id from page order by form_id')
		);
		const formIds = owned.map((row) => row.form_id);

		const watching = bindingCounter();
		const owning = await campaignsOwning(createDb(watching.client), formIds.slice(0, 125));

		expect(watching.mostBound()).toBeGreaterThan(0);
		expect(watching.mostBound()).toBeLessThanOrEqual(100);
		expect(owning.size).toBe(125);
		for (const row of owned.slice(0, 125)) expect(owning.get(row.form_id)).toBe(row.id);
		expect(owning.has(formIds[129] ?? '')).toBe(false);
	});

	it('is one bound value in the sweep of pages never confirmed, which deletes them all', async () => {
		await emptySupporterTables();
		for (let n = 0; n < 120; n += 1) await pendingPage(db, { email: `owner${n}@example.org` });
		const count = async (table: string) =>
			(await all<{ n: number }>(stmt(`select count(*) as n from ${table}`)))[0]?.n;
		// the 120 fundraisers' settings rows, and the Donation page's they were copied from
		const formsBefore = await count('form');
		expect(formsBefore).toBe(121);
		const watching = bindingCounter();

		await sweepSupporterLeftovers(
			createDb(watching.client),
			new Date(STARTED_AT.getTime() + PENDING_PAGE_KEEP_MS + 24 * 60 * 60_000)
		);

		expect(watching.mostBound()).toBeGreaterThan(0);
		expect(watching.mostBound()).toBeLessThanOrEqual(100);
		expect(await count('supporter_page')).toBe(0);
		expect(await count('form')).toBe(1);
	});
});
