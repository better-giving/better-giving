import { describe, expect, it } from 'vitest';
import { first, run, stmt } from './database.testing';
import { rejectionCode } from './rejection.testing';

// what 0052 lets the schema hold: the one counter of changes to a hosted site's member list, and
// the one snapshot owed the sponsor. each holds one row at most, none until the first change.

const clear = async () => {
	await run(stmt('delete from member_snapshot_outbox'));
	await run(stmt('delete from member_list'));
};

const insertList = (id: string, version: number) =>
	run(stmt(`insert into member_list (id, version, updated_at) values (?, ?, 0)`, id, version));
const insertOutbox = (columns: string, values: string) =>
	run(stmt(`insert into member_snapshot_outbox (${columns}) values (${values})`));
const OUTBOX = `id, version, next_attempt_at, updated_at`;

describe('the member list counter', () => {
	it('is refused under any id but members, and a version below 1', async () => {
		const id = await rejectionCode(() => insertList('other', 1));
		expect(id).toContain('SQLITE_CONSTRAINT_CHECK');
		expect(id).toContain('member_list_id_check');

		const version = await rejectionCode(() => insertList('members', 0));
		expect(version).toContain('SQLITE_CONSTRAINT_CHECK');
		expect(version).toContain('member_list_version_check');
	});

	it('is refused a second row', async () => {
		await insertList('members', 1);
		const chain = await rejectionCode(() => insertList('members', 2));
		expect(chain).toContain('SQLITE_CONSTRAINT_PRIMARYKEY');
		await clear();
	});
});

describe('the owed member snapshot', () => {
	it('defaults to pending with no attempts', async () => {
		await insertOutbox(OUTBOX, `'members', 1, 0, 0`);
		expect(
			await first(stmt(`select status, attempts from member_snapshot_outbox where id = 'members'`))
		).toEqual({ status: 'pending', attempts: 0 });
		await clear();
	});

	it.each([
		['id', `'other', 1, 0, 0`, 'member_snapshot_outbox_id_check', OUTBOX],
		['version', `'members', 0, 0, 0`, 'member_snapshot_outbox_version_check', OUTBOX],
		[
			'status',
			`'members', 1, 0, 0, 'sent'`,
			'member_snapshot_outbox_status_check',
			`${OUTBOX}, status`
		],
		[
			'attempts',
			`'members', 1, 0, 0, -1`,
			'member_snapshot_outbox_attempts_check',
			`${OUTBOX}, attempts`
		],
		[
			'last error',
			`'members', 1, 0, 0, ' '`,
			'member_snapshot_outbox_last_error_not_blank_check',
			`${OUTBOX}, last_error`
		]
	])('is refused a bad %s', async (_name, values, check, columns) => {
		const chain = await rejectionCode(() => insertOutbox(columns, values));
		expect(chain).toContain('SQLITE_CONSTRAINT_CHECK');
		expect(chain).toContain(check);
	});
});
