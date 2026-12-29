import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POSTING_ACCOUNTS } from './accounts';
import { createDb } from './client';
import {
	all,
	client,
	first,
	MIGRATIONS,
	openUnmigrated,
	rawSql,
	run,
	stmt
} from './database.testing';
import { applyMigrations } from './migrate';
import { rejectionCode } from './rejection.testing';
import { donorAddressSetting } from './schema';

// schema and migration contract for `donor_address_setting` and the five optional postal-address
// columns appended to `donation` and `pledge` (rule 1 in ./schema.ts).

const SQLITE_CONSTRAINT_CHECK = 'SQLITE_CONSTRAINT_CHECK';

const CONTACT_ID = '019fc100-0000-7000-8000-000000000001';
const FORM_ID = 'frm_donoraddr0001';
const DONATION_ID = '019fc100-0000-7000-8000-000000000002';
const PLEDGE_ID = '019fc100-0000-7000-8000-000000000003';
const MIGRATION_0018 = '0018_donor_address.sql';

const ADDRESS_COLUMNS = [
	'donor_street',
	'donor_city',
	'donor_state',
	'donor_postal_code',
	'donor_country'
] as const;

type ColumnRow = { name: string; type: string; required: number; fallback: string | null };

async function tableColumns(table: 'donation' | 'pledge'): Promise<ColumnRow[]> {
	return all<ColumnRow>(
		stmt(
			`select name, type, \`notnull\` as required, dflt_value as fallback from pragma_table_info('${table}')`
		)
	);
}

beforeAll(async () => {
	await run(
		stmt(
			`insert into contact (id, kind, display_name, created_at, updated_at)
			 values (?, 'individual', 'Address Donor', 0, 0)`,
			CONTACT_ID
		)
	);
	await run(
		stmt(
			`insert into form (id, name, revenue_account_id, currency, created_at, updated_at)
			 values (?, 'General Fund', ?, 'USD', 0, 0)`,
			FORM_ID,
			POSTING_ACCOUNTS.donationsDeductible.id
		)
	);
});

describe('donor_address_setting', () => {
	beforeEach(async () => {
		await run(stmt(`delete from donor_address_setting`));
	});

	it('accepts id = default and defaults enabled to integer 0', async () => {
		await run(stmt(`insert into donor_address_setting (id, updated_at) values ('default', 0)`));
		const row = await first(
			stmt(
				`select id, enabled, typeof(enabled) as enabled_type, updated_at
				 from donor_address_setting where id = 'default'`
			)
		);
		expect(row).toEqual({ id: 'default', enabled: 0, enabled_type: 'integer', updated_at: 0 });
	});

	it('defaults enabled to integer 0 through drizzle as well', async () => {
		const db = createDb(client);
		await db.insert(donorAddressSetting).values({ id: 'default' });
		const row = await first(
			stmt(
				`select id, enabled, typeof(enabled) as enabled_type, typeof(updated_at) as updated_type
				 from donor_address_setting where id = 'default'`
			)
		);
		expect(row).toEqual({
			id: 'default',
			enabled: 0,
			enabled_type: 'integer',
			updated_type: 'integer'
		});
	});

	it('refuses any id other than default', async () => {
		const code = await rejectionCode(() =>
			run(
				stmt(`insert into donor_address_setting (id, enabled, updated_at) values ('other', 0, 0)`)
			)
		);
		expect(code).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(code).toContain('donor_address_setting_id_check');
	});

	it('refuses a non-boolean integer in enabled', async () => {
		const code = await rejectionCode(() =>
			run(
				stmt(`insert into donor_address_setting (id, enabled, updated_at) values ('default', 2, 0)`)
			)
		);
		expect(code).toContain(SQLITE_CONSTRAINT_CHECK);
		expect(code).toContain('donor_address_setting_enabled_bool_check');
	});
});

describe.each([
	['donation', 'tribute_notify_message'],
	['pledge', 'tribute_notify_message']
] as const)('the postal-address columns on `%s`', (table, afterColumn) => {
	it(`appends all five contiguously after \`${afterColumn}\``, async () => {
		const names = (await tableColumns(table)).map((c) => c.name);
		const start = names.indexOf(afterColumn);
		expect(start).toBeGreaterThanOrEqual(0);
		expect(names.slice(start, start + 6)).toEqual([afterColumn, ...ADDRESS_COLUMNS]);
	});

	it('declares all five nullable TEXT without a default', async () => {
		const columns = await tableColumns(table);
		for (const name of ADDRESS_COLUMNS) {
			expect(
				columns.find((c) => c.name === name),
				name
			).toMatchObject({
				type: 'TEXT',
				required: 0,
				fallback: null
			});
		}
	});
});

describe('storing donor postal addresses', () => {
	it('writes and reads all five columns on donation and pledge', async () => {
		await run(
			stmt(
				`insert into donation (id, contact_id, total_minor, currency, received_at, created_at,
				                       donor_street, donor_city, donor_state, donor_postal_code, donor_country)
				 values (?, ?, 2500, 'USD', 0, 0, '123 Main St', 'Austin', 'TX', '78701', 'United States')`,
				DONATION_ID,
				CONTACT_ID
			)
		);
		await run(
			stmt(
				`insert into pledge (id, method, contact_id, currency, reference, ticker, shares_millionths,
				                     form_id, created_at,
				                     donor_street, donor_city, donor_state, donor_postal_code, donor_country)
				 values (?, 'stock', ?, 'USD', 'CFCP-AAPL-2B3C', 'AAPL', 1000000, ?, 0,
				         '456 Oak Ave', 'Toronto', 'ON', 'M5V 2T6', 'Canada')`,
				PLEDGE_ID,
				CONTACT_ID,
				FORM_ID
			)
		);

		expect(
			await first(
				stmt(`select ${ADDRESS_COLUMNS.join(', ')} from donation where id = ?`, DONATION_ID)
			)
		).toEqual({
			donor_street: '123 Main St',
			donor_city: 'Austin',
			donor_state: 'TX',
			donor_postal_code: '78701',
			donor_country: 'United States'
		});
		expect(
			await first(stmt(`select ${ADDRESS_COLUMNS.join(', ')} from pledge where id = ?`, PLEDGE_ID))
		).toEqual({
			donor_street: '456 Oak Ave',
			donor_city: 'Toronto',
			donor_state: 'ON',
			donor_postal_code: 'M5V 2T6',
			donor_country: 'Canada'
		});
	});
});

describe('0018_donor_address migration', () => {
	it('preserves seeded donation and pledge rows with null address columns', async () => {
		const idx = MIGRATIONS.findIndex((m) => m.name === MIGRATION_0018);
		expect(idx).toBeGreaterThan(0);

		const dbClient = await openUnmigrated();
		const target = rawSql(dbClient);
		await applyMigrations(dbClient, MIGRATIONS.slice(0, idx));

		await target.run(
			stmt(
				`insert into contact (id, kind, display_name, created_at, updated_at)
				 values (?, 'individual', 'Seeded Donor', 0, 0)`,
				CONTACT_ID
			)
		);
		await target.run(
			stmt(
				`insert into form (id, name, revenue_account_id, currency, created_at, updated_at)
				 values (?, 'General Fund', ?, 'USD', 0, 0)`,
				FORM_ID,
				POSTING_ACCOUNTS.donationsDeductible.id
			)
		);
		await target.run(
			stmt(
				`insert into donation (id, contact_id, total_minor, currency, received_at, created_at)
				 values (?, ?, 5000, 'USD', 0, 0)`,
				DONATION_ID,
				CONTACT_ID
			)
		);
		await target.run(
			stmt(
				`insert into pledge (id, method, contact_id, currency, reference, ticker, shares_millionths,
				                     form_id, created_at)
				 values (?, 'stock', ?, 'USD', 'CFCP-MSFT-4D5E', 'MSFT', 2000000, ?, 0)`,
				PLEDGE_ID,
				CONTACT_ID,
				FORM_ID
			)
		);

		const applied = await applyMigrations(dbClient, MIGRATIONS.slice(0, idx + 1));
		expect(applied).toEqual([MIGRATION_0018]);

		expect(
			await target.first(
				stmt(
					`select id, total_minor, ${ADDRESS_COLUMNS.join(', ')} from donation where id = ?`,
					DONATION_ID
				)
			)
		).toEqual({
			id: DONATION_ID,
			total_minor: 5000,
			donor_street: null,
			donor_city: null,
			donor_state: null,
			donor_postal_code: null,
			donor_country: null
		});
		expect(
			await target.first(
				stmt(
					`select id, reference, ${ADDRESS_COLUMNS.join(', ')} from pledge where id = ?`,
					PLEDGE_ID
				)
			)
		).toEqual({
			id: PLEDGE_ID,
			reference: 'CFCP-MSFT-4D5E',
			donor_street: null,
			donor_city: null,
			donor_state: null,
			donor_postal_code: null,
			donor_country: null
		});
	});
});
