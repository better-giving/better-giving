import { expect, it } from 'vitest';
import { nextRefundNoticeDue, sendOwedRefundNotices } from './refund-notice';
import { statementsOf } from '../integrations/statements.testing';
import { all, stmt } from '$lib/server/db/database.testing';

// the refund notices still owed, and when the next is due, are read on every `refunds` ring over a
// table that grows with every gift ever taken, so what neither read may do is scan `payment`. the
// plan is read for the statement each read itself prepares, with the values it binds: the partial
// index is only chosen when sqlite can see the bound `direction` match the index's own `where`.

it('reads the notices owed through the refunds’ index by time, never a scan of payment', async () => {
	const email = { send: async () => ({ ok: true as const }) };

	const prepared = await statementsOf((db) => sendOwedRefundNotices({ db, email }, new Date()));

	const [read] = prepared;
	expect(read?.sql).toMatch(/from "payment"/);
	const results = await all<{ detail: string }>(
		stmt(`explain query plan ${read?.sql}`, ...(read?.params ?? []))
	);
	const plan = results.map((step) => step.detail);
	expect(plan).toContainEqual(
		expect.stringMatching(
			/^SEARCH payment USING INDEX payment_refund_created_at_idx \(created_at>\? AND created_at<\?\)/
		)
	);
	expect(plan).not.toContainEqual(expect.stringMatching(/^SCAN (?:payment|gift)\b/));
});

it('finds when the next notice is due through the same index, never a scan of payment', async () => {
	const [read, ...rest] = await statementsOf((db) => nextRefundNoticeDue(db, new Date()));

	expect(rest).toEqual([]);
	const results = await all<{ detail: string }>(
		stmt(`explain query plan ${read?.sql}`, ...(read?.params ?? []))
	);
	expect(results.map((step) => step.detail)).toEqual([
		'SEARCH payment USING INDEX payment_refund_created_at_idx (created_at>?)'
	]);
});
