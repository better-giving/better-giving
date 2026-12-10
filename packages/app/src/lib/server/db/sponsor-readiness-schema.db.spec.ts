import { afterEach, describe, expect, it } from 'vitest';
import { POSTING_ACCOUNTS } from './accounts';
import { first, MIGRATIONS, openUnmigrated, rawSql, run, stmt } from './database.testing';
import { applyMigrations } from './migrate';
import { rejectionCode } from './rejection.testing';

// what 0047 lets the schema hold: the one stored copy of the fiscal sponsor's readiness body, which
// has no row until the site first stores one, and the per-form switch for the contribution row.
//
// every probe runs against the committed `migrations/` applied to a real database
// (./database.testing.ts). storage is per file, not per test, and the readiness table holds one row
// at most, so a probe that writes that row has it deleted after, pass or fail.

const SPONSOR = `'{"legal_name":"Sponsor Inc","ein":"12-3456789","address":["1 Main St"],"deductibility_statement":"deductible","terms_url":"https://example.org/terms","privacy_url":"https://example.org/privacy"}'`;
const CONTRIBUTION = `'{"options":[0.1,0.15,0.2],"starts_at":null}'`;

const insertReadiness = (id: string, revision: number, contribution = CONTRIBUTION) =>
	run(
		stmt(
			`insert into sponsor_readiness (id, revision, sponsor, contribution, updated_at)
			 values ('${id}', ${revision}, ${SPONSOR}, ${contribution}, 0)`
		)
	);

const clear = () => run(stmt('delete from sponsor_readiness'));

describe('the sponsor readiness copy', () => {
	afterEach(clear);

	it('stores the body with no contribution stated', async () => {
		await insertReadiness('sponsor', 3, 'null');
		const row = await first(
			stmt(`select revision, contribution from sponsor_readiness where id = 'sponsor'`)
		);
		expect(row).toEqual({ revision: 3, contribution: null });
	});

	it('is refused under any id but sponsor, so there is never a second copy', async () => {
		const chain = await rejectionCode(() => insertReadiness('other', 1));
		expect(chain).toContain('SQLITE_CONSTRAINT_CHECK');
		expect(chain).toContain('sponsor_readiness_id_check');
	});

	it('is refused a second sponsor row', async () => {
		await insertReadiness('sponsor', 1);
		const chain = await rejectionCode(() => insertReadiness('sponsor', 2));
		expect(chain).toContain('SQLITE_CONSTRAINT_PRIMARYKEY');
	});

	it('is refused a negative revision', async () => {
		const chain = await rejectionCode(() => insertReadiness('sponsor', -1));
		expect(chain).toContain('SQLITE_CONSTRAINT_CHECK');
		expect(chain).toContain('sponsor_readiness_revision_check');
	});

	it('is refused a sponsor that is not a JSON object', async () => {
		const chain = await rejectionCode(() =>
			run(
				stmt(
					`insert into sponsor_readiness (id, revision, sponsor, updated_at) values ('sponsor', 1, '[]', 0)`
				)
			)
		);
		expect(chain).toContain('SQLITE_CONSTRAINT_CHECK');
		expect(chain).toContain('sponsor_readiness_sponsor_object_check');
	});

	it('is refused a contribution that is not a JSON object', async () => {
		const chain = await rejectionCode(() => insertReadiness('sponsor', 1, `'[0.1]'`));
		expect(chain).toContain('SQLITE_CONSTRAINT_CHECK');
		expect(chain).toContain('sponsor_readiness_contribution_object_check');
	});

	it('stores clients and rails as null, and refuses a clients that is not a list', async () => {
		await insertReadiness('sponsor', 1);
		expect(await first(stmt(`select clients, rails from sponsor_readiness`))).toEqual({
			clients: null,
			rails: null
		});
		await clear();
		const chain = await rejectionCode(() =>
			run(
				stmt(
					`insert into sponsor_readiness (id, revision, sponsor, clients, updated_at)
					 values ('sponsor', 1, ${SPONSOR}, '{}', 0)`
				)
			)
		);
		expect(chain).toContain('sponsor_readiness_clients_array_check');
	});

	it.each([
		['intervals', `'[]'`, 'sponsor_readiness_intervals_object_check'],
		['fee_rules', `'[]'`, 'sponsor_readiness_fee_rules_object_check'],
		['coins', `'{}'`, 'sponsor_readiness_coins_array_check']
	])(
		'stores %s as null, and refuses one that is the wrong kind of JSON',
		async (column, bad, check) => {
			await insertReadiness('sponsor', 1);
			expect(await first(stmt(`select ${column} as value from sponsor_readiness`))).toEqual({
				value: null
			});
			await clear();
			const chain = await rejectionCode(() =>
				run(
					stmt(
						`insert into sponsor_readiness (id, revision, sponsor, ${column}, updated_at)
					 values ('sponsor', 1, ${SPONSOR}, ${bad}, 0)`
					)
				)
			);
			expect(chain).toContain('SQLITE_CONSTRAINT_CHECK');
			expect(chain).toContain(check);
		}
	);

	it('is refused a rails that is not a JSON object', async () => {
		const chain = await rejectionCode(() =>
			run(
				stmt(
					`insert into sponsor_readiness (id, revision, sponsor, rails, updated_at)
					 values ('sponsor', 1, ${SPONSOR}, '[]', 0)`
				)
			)
		);
		expect(chain).toContain('sponsor_readiness_rails_object_check');
	});
});

describe("a form's contribution switch", () => {
	const insertForm = (id: string, askContribution?: number) =>
		run(
			askContribution === undefined
				? stmt(
						`insert into form (id, name, revenue_account_id, currency, created_at, updated_at)
						 values (?, 'probe', ?, 'USD', 0, 0)`,
						id,
						POSTING_ACCOUNTS.donationsDeductible.id
					)
				: stmt(
						`insert into form (id, name, revenue_account_id, currency, ask_contribution, created_at, updated_at)
						 values (?, 'probe', ?, 'USD', ?, 0, 0)`,
						id,
						POSTING_ACCOUNTS.donationsDeductible.id,
						askContribution
					)
		);
	const askContributionOf = (id: string) =>
		first(stmt('select ask_contribution from form where id = ?', id));

	it('is on for a form written without it', async () => {
		await insertForm('frm_askdefault0001');
		expect(await askContributionOf('frm_askdefault0001')).toEqual({ ask_contribution: 1 });
	});

	it('stores off', async () => {
		await insertForm('frm_askoff00000001', 0);
		expect(await askContributionOf('frm_askoff00000001')).toEqual({ ask_contribution: 0 });
	});

	it('is refused anything but 0 or 1', async () => {
		const chain = await rejectionCode(() => insertForm('frm_asktwo00000001', 2));
		expect(chain).toContain('SQLITE_CONSTRAINT_CHECK');
		expect(chain).toContain('form_ask_contribution_bool_check');
	});
});

describe('0047 over forms that already exist', () => {
	const MIGRATION = '0047_sponsor_readiness_and_form_contribution.sql';
	const AT = MIGRATIONS.findIndex((m) => m.name === MIGRATION);

	it('gives every form already there the switch on, keeping the rest of its row', async () => {
		expect(AT).toBeGreaterThan(0);
		const old = await openUnmigrated();
		const on = rawSql(old);
		await applyMigrations(old, MIGRATIONS.slice(0, AT));
		for (const id of ['frm_before000000001', 'frm_before000000002']) {
			await on.run(
				stmt(
					`insert into form (id, name, revenue_account_id, currency, created_at, updated_at)
					 values (?, 'old form', ?, 'USD', 5, 6)`,
					id,
					POSTING_ACCOUNTS.donationsDeductible.id
				)
			);
		}
		const before = await on.all(stmt('select * from form order by id'));
		expect(before).toHaveLength(2);

		await applyMigrations(old, MIGRATIONS.slice(AT));

		const after = await on.all(stmt('select * from form order by id'));
		expect(after).toEqual(before.map((row) => ({ ...row, ask_contribution: 1 })));
	});
});
