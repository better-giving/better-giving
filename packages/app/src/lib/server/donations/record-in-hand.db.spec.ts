import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { postableId } from '../db/accounts';
import { createDb, type Db } from '../db/client';
import { donation, entryGroup, giftMatch, ledgerEntry } from '../db/schema';
import { parseContact, type ParsedContact } from '../contacts/contact-input';
import {
	listContacts,
	parseContactCursor,
	readDonorSummary,
	type ContactBatch,
	type ContactCursor
} from '../contacts/queries';
import { findEntryGroup } from '../ledger/queries';
import { listDonations, readGiftsByMonth } from './queries';
import { createDestination } from '../webhooks/destinations';
import { recordGiftInHand, type GiftInHand } from './record-in-hand';
import { all, client, run, stmt } from '$lib/server/db/database.testing';

// the hand-entry write, against a real database and read back through the screens' own reads.
//
// every assertion goes through a read some screen already makes — the gifts list, the monthly
// figures, the donor file, the books — because the claim is that the one payment row this writes
// makes each of them correct without a change to any. per-file storage, so writes accumulate down
// the file; every case keys its reads to its own ids or to a month no other case dates a gift in.

let db: Db;

beforeAll(() => {
	db = createDb(client);
});

/** a donor, through the parser rather than around it — `ParsedContact` is branded. */
function newDonor(firstName: string, email: string | null): ParsedContact {
	const parsed = parseContact({
		kind: 'individual',
		first_name: firstName,
		last_name: 'Okafor',
		primary_email: email ?? ''
	});
	if (!parsed.ok) throw new Error(`the fixture donor did not parse: ${JSON.stringify(parsed)}`);
	return parsed.value;
}

let sequence = 0;

/** one gift in hand, with whatever this case needs replaced. */
function gift(over: Partial<GiftInHand> = {}): GiftInHand {
	sequence += 1;
	const n = String(sequence).padStart(12, '0');
	return {
		donationId: `019fb600-0000-7000-8000-${n}`,
		paymentId: `019fb601-0000-7000-8000-${n}`,
		donor: { kind: 'new', contact: newDonor('Ada', `hand${sequence}@example.org`) },
		amountMinor: 5_000,
		dated: new Date('2026-09-10T12:00:00.000Z'),
		method: 'check',
		programId: null,
		source: null,
		benefit: null,
		...over
	};
}

describe('recordGiftInHand() — what the screens read back', () => {
	it('writes the gift’s employer match row beside it', async () => {
		const input = gift();
		expect((await recordGiftInHand(db, input)).ok).toBe(true);
		const rows = await db
			.select()
			.from(giftMatch)
			.where(eq(giftMatch.donationId, input.donationId));
		expect(rows).toHaveLength(1);
	});

	it('leaves donation.donor_name null and reads contact.display_name', async () => {
		const input = gift({
			donor: { kind: 'new', contact: newDonor('Alice', 'inhand@example.org') }
		});

		const result = await recordGiftInHand(db, input);

		expect(result.ok).toBe(true);
		const [stored] = await db.select().from(donation).where(eq(donation.id, input.donationId));
		expect(stored?.donorName).toBeNull();
		const { donations } = await listDonations(db);
		expect(donations.find((row) => row.id === input.donationId)?.donorName).toBe('Alice Okafor');
	});

	it('reads as completed on the gifts list rather than pending', async () => {
		const input = gift();

		const result = await recordGiftInHand(db, input);

		expect(result.ok).toBe(true);
		const { donations } = await listDonations(db);
		expect(donations.find((row) => row.id === input.donationId)?.status).toBe('completed');
	});

	it('counts in the month the gift is dated, not the month it was entered', async () => {
		const input = gift({ dated: new Date('2019-03-15T09:00:00.000Z') });

		await recordGiftInHand(db, input);

		const months = await readGiftsByMonth(db);
		expect(months.find((row) => row.month === '2019-03')?.gifts).toBe(1);
	});
});

describe('recordGiftInHand() — the books', () => {
	it('debits Bank / Cash and credits deductible revenue by the one figure, dated as the gift', async () => {
		const input = gift({ amountMinor: 7_500, dated: new Date('2020-06-01T00:00:00.000Z') });

		await recordGiftInHand(db, input);

		const group = await findEntryGroup(db, 'payment', input.paymentId);
		expect(group?.occurredAt).toEqual(input.dated);
		const lines = await db
			.select({ accountId: ledgerEntry.accountId, amountMinor: ledgerEntry.amountMinor })
			.from(ledgerEntry)
			.where(eq(ledgerEntry.entryGroupId, group?.id ?? ''));
		expect(lines).toHaveLength(2);
		expect(lines).toEqual(
			expect.arrayContaining([
				{ accountId: postableId('bankCash'), amountMinor: 7_500 },
				{ accountId: postableId('donationsDeductible'), amountMinor: -7_500 }
			])
		);
	});

	it('credits what was given back to non-deductible revenue, and stamps it on the gift', async () => {
		const input = gift({
			amountMinor: 7_500,
			benefit: { description: 'two gala tickets', valueMinor: 5_000 }
		});

		await recordGiftInHand(db, input);

		const group = await findEntryGroup(db, 'payment', input.paymentId);
		const lines = await db
			.select({ accountId: ledgerEntry.accountId, amountMinor: ledgerEntry.amountMinor })
			.from(ledgerEntry)
			.where(eq(ledgerEntry.entryGroupId, group?.id ?? ''));
		expect(lines).toHaveLength(3);
		expect(lines).toEqual(
			expect.arrayContaining([
				{ accountId: postableId('bankCash'), amountMinor: 7_500 },
				{ accountId: postableId('donationsDeductible'), amountMinor: -2_500 },
				{ accountId: postableId('donationsNonDeductible'), amountMinor: -5_000 }
			])
		);
		const [stored] = await db.select().from(donation).where(eq(donation.id, input.donationId));
		expect(stored).toMatchObject({
			nonDeductibleMinor: 5_000,
			benefitDescription: 'two gala tickets'
		});
	});

	it('records no fee, on the gift or in the books', async () => {
		const input = gift();

		await recordGiftInHand(db, input);

		expect(await findEntryGroup(db, 'fee', input.paymentId)).toBeNull();
		const [stored] = await db.select().from(donation).where(eq(donation.id, input.donationId));
		expect(stored?.feeMinor).toBe(0);
	});
});

describe('recordGiftInHand() — one press is one gift', () => {
	it('records the same ids once, and says the second was already recorded', async () => {
		const input = gift();

		await recordGiftInHand(db, input);
		const again = await recordGiftInHand(db, input);

		expect(again).toEqual({ ok: false, reason: 'already_recorded' });
		const rows = await db.select().from(donation).where(eq(donation.id, input.donationId));
		expect(rows).toHaveLength(1);
		const groups = await db
			.select()
			.from(entryGroup)
			.where(eq(entryGroup.sourceId, input.paymentId));
		expect(groups).toHaveLength(1);
	});
});

describe('recordGiftInHand() — the donor', () => {
	it('creates a new donor, who then counts in the donor file and its monthly figures', async () => {
		const input = gift({
			amountMinor: 12_300,
			dated: new Date('2021-02-14T12:00:00.000Z'),
			donor: { kind: 'new', contact: newDonor('Grace', 'grace.hand@example.org') }
		});

		const result = await recordGiftInHand(db, input);

		if (!result.ok) throw new Error(`expected the gift to be recorded: ${JSON.stringify(result)}`);
		expect(result.donorWasCreated).toBe(true);
		const row = await donorRow(result.contactId);
		expect(row).toMatchObject({ displayName: 'Grace Okafor', gifts: 1, given: 12_300 });
		const summary = await readDonorSummary(db, new Date('2021-02-20T00:00:00.000Z'));
		expect(summary.thisMonth).toBe(1);
	});

	it('files the gift under a donor the operator picked', async () => {
		const first = await recordGiftInHand(
			db,
			gift({ donor: { kind: 'new', contact: newDonor('Lin', 'lin.hand@example.org') } })
		);
		if (!first.ok) throw new Error('expected the first gift to be recorded');

		const second = await recordGiftInHand(
			db,
			gift({ amountMinor: 1_000, donor: { kind: 'existing', contactId: first.contactId } })
		);

		expect(second).toEqual({ ok: true, contactId: first.contactId, donorWasCreated: false });
		expect(await donorRow(first.contactId)).toMatchObject({ gifts: 2, given: 6_000 });
	});

	it('writes the operator’s words to the source, never to the donor’s note', async () => {
		const input = gift({ source: 'gala envelope', programId: null });

		await recordGiftInHand(db, input);

		const [stored] = await db.select().from(donation).where(eq(donation.id, input.donationId));
		expect(stored).toMatchObject({ source: 'gala envelope', note: null, formId: null });
	});
});

/** one donor's row in the donor file, read the way the donor screen reads it. */
async function donorRow(contactId: string) {
	let after: ContactCursor | null = null;
	for (;;) {
		const read: ContactBatch = await listContacts(db, { sort: 'name', dir: 'asc' }, after);
		const found = read.contacts.find((row) => row.id === contactId);
		if (found || read.next === null) return found;
		after = parseContactCursor(read.next, 'name');
	}
}

describe('recordGiftInHand() — what the gift owes QuickBooks', () => {
	// this file stores per-file, so the connection is put up and taken down around these cases
	// alone — a row left standing would queue every gift the cases above enter.
	beforeEach(async () => {
		await run(
			stmt(`insert into quickbooks_connection (id, realm_id, access_token, access_token_expires_at,
			                                    refresh_token, start_at, created_at, updated_at)
			 values ('quickbooks', '4620816365', 'access', 0, 'refresh', 0, 0, 0)`)
		);
	});

	afterEach(async () => {
		await run(stmt('delete from quickbooks_sync'));
		await run(stmt('delete from quickbooks_connection'));
	});

	it('queues the cheque in the commit that recorded it', async () => {
		const input = gift();

		await recordGiftInHand(db, input);

		// no fee entry goes beside a gift in hand — nothing was withheld — so the one entry it makes
		// is the one it owes.
		const group = await findEntryGroup(db, 'payment', input.paymentId);
		const results = await all<{ entry_group_id: string; status: string; attempts: number }>(
			stmt('select entry_group_id, status, attempts from quickbooks_sync')
		);
		expect(results).toEqual([{ entry_group_id: group?.id, status: 'pending', attempts: 0 }]);
	});

	it('queues nothing a second time when the same ids are presented again', async () => {
		const input = gift();
		await recordGiftInHand(db, input);

		const again = await recordGiftInHand(db, input);

		expect(again).toEqual({ ok: false, reason: 'already_recorded' });
		const results = await all(stmt('select entry_group_id from quickbooks_sync'));
		expect(results).toHaveLength(1);
	});
});

describe('recordGiftInHand() — what the gift owes a listening Zap', () => {
	// per-file storage, as above: the subscription is put up and taken down around this case alone.
	beforeEach(async () => {
		await run(
			stmt(`insert into zapier_subscription (id, trigger, hook_url, created_at, updated_at)
			 values ('019fb6ff-0000-7000-8000-000000000001', 'new_gift',
			         'https://hooks.zapier.com/hooks/standard/1/hand/', 0, 0)`)
		);
	});

	afterEach(async () => {
		await run(stmt('delete from zapier_delivery'));
		await run(stmt('delete from zapier_subscription'));
	});

	it('owes the subscribed Zap the gift in the commit that recorded it', async () => {
		const input = gift();

		await recordGiftInHand(db, input);

		const results = await all(stmt('select event_id, payment_id, status from zapier_delivery'));
		expect(results).toEqual([
			{ event_id: input.paymentId, payment_id: input.paymentId, status: 'pending' }
		]);
	});
});

describe('recordGiftInHand() — what the gift owes a listening destination', () => {
	// per-file storage, as above: the destination is put up and taken down around this case alone.
	beforeEach(async () => {
		await createDestination(db, { url: 'https://crm.example.org/a', events: ['gift.made'] });
	});

	afterEach(async () => {
		for (const table of ['webhook_delivery', 'webhook_destination_event', 'webhook_destination']) {
			await run(stmt(`delete from ${table}`));
		}
	});

	it('owes the destination a gift made in the commit that recorded it', async () => {
		const input = gift();

		await recordGiftInHand(db, input);

		const results = await all(stmt('select event, subject_id, status from webhook_delivery'));
		expect(results).toEqual([
			{ event: 'gift.made', subject_id: input.paymentId, status: 'pending' }
		]);
	});
});

describe('recordGiftInHand() — what a new donor owes a listening destination', () => {
	// per-file storage, as above: the destination is put up and taken down around these cases alone.
	beforeEach(async () => {
		await createDestination(db, { url: 'https://crm.example.org/a', events: ['donor.added'] });
		await createDestination(db, { url: 'https://crm.example.org/b', events: ['donor.added'] });
	});

	afterEach(async () => {
		for (const table of ['webhook_delivery', 'webhook_destination_event', 'webhook_destination']) {
			await run(stmt(`delete from ${table}`));
		}
	});

	async function owed() {
		const results = await all(
			stmt(`select d.url, w.event, w.subject_id from webhook_delivery w
			 join webhook_destination d on d.id = w.destination_id order by d.url`)
		);
		return results;
	}

	it('owes each destination the donor added, in the commit that recorded their first gift', async () => {
		const recorded = await recordGiftInHand(db, gift());

		const contactId = recorded.ok ? recorded.contactId : 'not recorded';
		expect(await owed()).toEqual(
			['https://crm.example.org/a', 'https://crm.example.org/b'].map((url) => ({
				url,
				event: 'donor.added',
				subject_id: contactId
			}))
		);
	});

	it('owes nothing on the same donor’s second gift', async () => {
		const first = await recordGiftInHand(db, gift());
		if (!first.ok) throw new Error('the first gift was not recorded');
		await run(stmt('delete from webhook_delivery'));

		await recordGiftInHand(db, gift({ donor: { kind: 'existing', contactId: first.contactId } }));

		expect(await owed()).toEqual([]);
	});
});
