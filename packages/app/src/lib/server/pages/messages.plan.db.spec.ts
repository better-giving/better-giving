import { expect, it } from 'vitest';
import { readModeratedBatch, readModeratedMessages, readShownMessages } from './messages';
import { planStepsOf, statementsOf } from '../integrations/statements.testing';

// both message lists page newest first over `donation`, a table that grows with every gift ever
// taken, so what neither read may do is scan it or sort it. the plan is read for the statements
// each read prepares, with the values it binds: a partial index is only chosen when sqlite can see
// the read's `where` imply the index's own.

const PAGE_READ = /^SCAN donation USING INDEX donation_note_public_received_at_idx\b/;

it('pages the donate page’s messages through the public notes’ index, never a sort', async () => {
	const plan = await planStepsOf(await statementsOf((db) => readShownMessages(db, null)));

	expect(plan).toContainEqual(expect.stringMatching(PAGE_READ));
	expect(plan).not.toContainEqual(expect.stringMatching(/^SCAN donation$/));
	expect(plan).not.toContainEqual(expect.stringMatching(/USE TEMP B-TREE FOR ORDER BY/));
});

it('pages the admin messages, hidden ones too, through the same index, never a sort', async () => {
	const plan = await planStepsOf(await statementsOf((db) => readModeratedMessages(db)));

	expect(plan).toContainEqual(expect.stringMatching(PAGE_READ));
	expect(plan).not.toContainEqual(expect.stringMatching(/^SCAN donation$/));
	expect(plan).not.toContainEqual(expect.stringMatching(/USE TEMP B-TREE FOR ORDER BY/));
});

const PLACE = { at: Date.parse('2026-09-10T11:00:00.000Z'), id: 'don_m' } as const;
const PAGE_SEEK =
	/^SEARCH donation USING INDEX donation_note_public_received_at_idx \(\(received_at,id\)<\(\?,\?\)\)/;

it('resumes the admin messages by seeking the index past the cursor, never a sort', async () => {
	const plan = await planStepsOf(await statementsOf((db) => readModeratedBatch(db, PLACE)));

	expect(plan).toContainEqual(expect.stringMatching(PAGE_SEEK));
	expect(plan).not.toContainEqual(expect.stringMatching(PAGE_READ));
	expect(plan).not.toContainEqual(expect.stringMatching(/^SCAN donation$/));
	expect(plan).not.toContainEqual(expect.stringMatching(/USE TEMP B-TREE FOR ORDER BY/));
});

// `giftNetRaised` (../ledger/queries.ts) runs once per public note, in the count and in the page, so
// each probe shows at least twice.
it('probes each gift’s net through the payment, entry group and ledger indexes, never a scan', async () => {
	const plan = await planStepsOf(await statementsOf((db) => readShownMessages(db, null)));
	const probes = [
		/^SEARCH payment USING INDEX payment_donation_id_idx \(donation_id=\?\)$/,
		/^SEARCH entry_group USING INDEX entry_group_source_idx \(source_type=\? AND source_id=\?\)$/,
		/^SEARCH ledger_entry USING INDEX ledger_entry_entry_group_id_idx \(entry_group_id=\?\)$/
	];

	for (const probe of probes) {
		expect(plan.filter((step) => probe.test(step)).length).toBeGreaterThanOrEqual(2);
	}
	expect(plan).not.toContainEqual(
		expect.stringMatching(/^SCAN (payment|entry_group|ledger_entry)\b/)
	);
});
