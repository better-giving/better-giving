import type { Client, InStatement } from '@libsql/client';
import { beforeAll, describe, expect, it } from 'vitest';
import { campaignsOwning } from '../connector/reads';
import { readContactNames, readDonorGiving } from '../contacts/queries';
import { emptySupporterTables, pendingPage, STARTED_AT } from '../supporters/fundraiser.testing';
import { PENDING_PAGE_KEEP_MS, sweepSupporterLeftovers } from '../supporters/sweep';
import { createDb, type Db } from './client';
import { all, client, stmt } from './database.testing';

// the hosted database refuses a statement binding more than 100 values
// (https://developers.cloudflare.com/d1/platform/limits/), so each read or sweep that takes a list
// of ids of any length binds it as one JSON value (`inPage` in ./id-set.ts). each case hands one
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

const ids = Array.from({ length: 150 }, (_, n) => `id-${n}`);

let db: Db;
beforeAll(() => {
	db = createDb(client);
});

describe('a list of ids of any length', () => {
	it('is one bound value in the donor file’s giving figures', async () => {
		const watching = bindingCounter();
		await readDonorGiving(createDb(watching.client), ids);
		expect(watching.mostBound()).toBeLessThanOrEqual(100);
	});

	it('is one bound value in a gifts list’s donor names', async () => {
		const watching = bindingCounter();
		await readContactNames(createDb(watching.client), ids);
		expect(watching.mostBound()).toBeLessThanOrEqual(100);
	});

	it('is one bound value in a connector page’s campaigns', async () => {
		const watching = bindingCounter();
		await campaignsOwning(createDb(watching.client), ids);
		expect(watching.mostBound()).toBeLessThanOrEqual(100);
	});

	it('is one bound value in the sweep of pages never confirmed, which deletes them all', async () => {
		await emptySupporterTables();
		for (let n = 0; n < 120; n += 1) await pendingPage(db);
		const watching = bindingCounter();

		await sweepSupporterLeftovers(
			createDb(watching.client),
			new Date(STARTED_AT.getTime() + PENDING_PAGE_KEEP_MS + 60_000)
		);

		expect(watching.mostBound()).toBeLessThanOrEqual(100);
		const [left] = await all<{ n: number }>(stmt('select count(*) as n from supporter_page'));
		expect(left?.n).toBe(0);
	});
});
