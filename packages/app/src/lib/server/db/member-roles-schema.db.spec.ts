import { describe, expect, it } from 'vitest';
import { STAFF_USER_ID } from '../auth/staff-plugin';
import { UNMAPPED_ROLE } from '../auth/unmapped-role.testing';
import { first, MIGRATIONS, openUnmigrated, rawSql, run, stmt } from './database.testing';
import { applyMigrations } from './migrate';

// what 0051 lets the schema hold: a role on every member and on every invitation, stored as text
// the app reads. the set of roles is the app's, so the column names none of them.
//
// every probe runs against the committed `migrations/` applied to a real database
// (./database.testing.ts). storage is per file, not per test, so each probe writes rows of its own.

const MIGRATION = '0051_member_roles.sql';
const AT = MIGRATIONS.findIndex((m) => m.name === MIGRATION);

const MEMBER_A = '019fb400-0000-7000-8000-000000000001';
const MEMBER_B = '019fb400-0000-7000-8000-000000000002';

const insertUser = (id: string, email: string) =>
	stmt(
		`insert into auth_user (id, name, email, email_verified, created_at, updated_at)
		 values (?, 'someone', ?, 1, 5, 6)`,
		id,
		email
	);

const insertInvitation = (id: string, email: string, hashChar: string) =>
	stmt(
		`insert into auth_member_invitation (id, email, token_hash, expires_at, created_at)
		 values (?, ?, ?, 9, 7)`,
		id,
		email,
		hashChar.repeat(64)
	);

describe('0051 over members and invitations that already exist', () => {
	it('makes every member an admin and every invitation a member, keeping the rest of each row', async () => {
		expect(AT).toBeGreaterThan(0);
		const old = await openUnmigrated();
		const on = rawSql(old);
		await applyMigrations(old, MIGRATIONS.slice(0, AT));
		await on.run(insertUser(MEMBER_A, 'a@example.org'));
		await on.run(insertUser(MEMBER_B, 'b@example.org'));
		await on.run(insertInvitation('inv-1', 'c@example.org', 'a'));
		await on.run(insertInvitation('inv-2', 'd@example.org', 'b'));
		const users = await on.all(stmt('select * from auth_user order by id'));
		const invitations = await on.all(stmt('select * from auth_member_invitation order by id'));

		await applyMigrations(old, MIGRATIONS.slice(AT, AT + 1));

		expect(await on.all(stmt('select * from auth_user order by id'))).toEqual(
			users.map((row) => ({ ...row, role: 'admin' }))
		);
		expect(await on.all(stmt('select * from auth_member_invitation order by id'))).toEqual(
			invitations.map((row) => ({ ...row, role: 'member' }))
		);
	});

	it("leaves the deployer's row a member", async () => {
		const old = await openUnmigrated();
		const on = rawSql(old);
		await applyMigrations(old, MIGRATIONS.slice(0, AT));
		await on.run(insertUser(STAFF_USER_ID, 'staff@example.org'));

		await applyMigrations(old, MIGRATIONS.slice(AT, AT + 1));

		expect(await on.first(stmt('select role from auth_user'))).toEqual({ role: 'member' });
	});
});

describe('the role on rows written after 0051', () => {
	it('is member for a member and an invitation written without one', async () => {
		await run(insertUser('019fb400-0000-7000-8000-000000000003', 'e@example.org'));
		await run(insertInvitation('inv-3', 'f@example.org', 'c'));
		expect(
			await first(
				stmt(`select role from auth_user where id = '019fb400-0000-7000-8000-000000000003'`)
			)
		).toEqual({ role: 'member' });
		expect(await first(stmt(`select role from auth_member_invitation where id = 'inv-3'`))).toEqual(
			{ role: 'member' }
		);
	});

	it('is stored as written when the app has never heard of it', async () => {
		await run(
			stmt(
				`insert into auth_user (id, name, email, email_verified, created_at, updated_at, role)
				 values ('019fb400-0000-7000-8000-000000000004', 'x', 'g@example.org', 1, 0, 0, ?)`,
				UNMAPPED_ROLE
			)
		);
		await run(
			stmt(
				`insert into auth_member_invitation (id, email, token_hash, expires_at, created_at, role)
				 values ('inv-4', 'h@example.org', ?, 0, 0, ?)`,
				'd'.repeat(64),
				UNMAPPED_ROLE
			)
		);
		expect(
			await first(
				stmt(`select role from auth_user where id = '019fb400-0000-7000-8000-000000000004'`)
			)
		).toEqual({ role: UNMAPPED_ROLE });
		expect(await first(stmt(`select role from auth_member_invitation where id = 'inv-4'`))).toEqual(
			{ role: UNMAPPED_ROLE }
		);
	});
});
