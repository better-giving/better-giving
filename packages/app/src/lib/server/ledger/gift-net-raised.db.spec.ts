import { eq, sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseContact } from '../contacts/contact-input';
import { listContacts, readDonorGiving } from '../contacts/queries';
import { postableId } from '../db/accounts';
import { createDb, type Db } from '../db/client';
import { donation, entryGroup, ledgerEntry } from '../db/schema';
import { readGiftsByMonth } from '../donations/queries';
import { postCorrection } from '../books/correct';
import { payoutReturnedPosting, payoutSettledPosting } from './payouts';
import { postingStatements } from './posting';
import { recordGiftInHand } from '../donations/record-in-hand';
import { writeOrgRow } from '../org/org-row.testing';
import { ensureDonationPage } from '../pages/donation-page';
import {
	closeDispute,
	dispute,
	noteGift,
	refund,
	repeatingGift,
	sponsorGift
} from '../pages/settled-gifts.testing';
import {
	giftNetRaised,
	readRaisedByFormWithin,
	readRaisedByMonth,
	readRaisedThroughForm,
	readRaisedThroughFundraisers,
	type TimeWindow
} from './queries';
import { client, run, stmt } from '$lib/server/db/database.testing';

// what one gift still stands at in the books, read through the scalar subquery the donate page's
// message filter embeds, against the real database. every gift reaches the books through
// ../pages/settled-gifts.testing.ts, the writers production posts by.

let db: Db;
let formId: string;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	for (const table of [
		'dispute',
		'zapier_delivery',
		'quickbooks_sync',
		'ledger_entry',
		'entry_group',
		'payment',
		'line_item',
		'gift_match',
		'donation',
		'recurring_plan',
		'contact',
		'page',
		'form',
		'org_profile'
	]) {
		await run(stmt(`delete from ${table}`));
	}
	await writeOrgRow(client, { tax_id: '12-3456789' });
	({ formId } = await ensureDonationPage(db));
});

/** the payout entry groups posted, and what they leave credited to grant income. */
async function grantIncome(): Promise<{ groups: number; credit: number }> {
	const [row] = await db.all<{ groups: number; credit: number }>(sql`
		select
			(select count(*) from ${entryGroup} where ${entryGroup.sourceType} = 'payout') as "groups",
			coalesce(-sum(${ledgerEntry.amountMinor}), 0) as "credit"
		from ${ledgerEntry}
		join ${entryGroup} on ${entryGroup.id} = ${ledgerEntry.entryGroupId}
		where ${entryGroup.sourceType} = 'payout'
			and ${ledgerEntry.accountId} = ${postableId('grantIncome')}
	`);
	if (!row) throw new Error('the grant income read returned no row');
	return row;
}

async function netOf(donationId: string): Promise<number> {
	const [row] = await db.all<{ net: number }>(
		sql`select ${giftNetRaised()} as net from ${donation} where ${donation.id} = ${donationId}`
	);
	if (!row) throw new Error(`donation ${donationId} was not written`);
	return row.net;
}

describe('giftNetRaised()', () => {
	it('is a settled USD gift at its face amount, not net of the processor fee', async () => {
		const { donationId } = await noteGift(db, formId, { amountMinor: 10_000 });

		expect(await netOf(donationId)).toBe(10_000);
	});

	it('is a settled gift in another currency at its face amount in that currency', async () => {
		const { donationId } = await noteGift(db, formId, { amountMinor: 7_000, currency: 'EUR' });

		expect(await netOf(donationId)).toBe(7_000);
	});

	// a guard with no producer: every writer posts in the gift's currency, so only a hand-edited row
	// reaches it. the live other-currency path is the case above.
	it('guard: leaves out a payment whose entries are in a currency other than the gift’s', async () => {
		const { donationId } = await noteGift(db, formId, { amountMinor: 10_000 });
		expect(await netOf(donationId)).toBe(10_000);
		await run(stmt(`update entry_group set currency = 'EUR'`));

		expect(await netOf(donationId)).toBe(0);
	});

	it('is nothing for a gift still pending', async () => {
		const { donationId } = await noteGift(db, formId, { settles: false });

		expect(await netOf(donationId)).toBe(0);
	});

	it('is nothing for a gift refunded in full', async () => {
		const { txn, donationId } = await noteGift(db, formId, { amountMinor: 5_000 });
		await refund(db, txn, 5_000);

		expect(await netOf(donationId)).toBe(0);
	});

	it('is what remains of a gift refunded in part', async () => {
		const { txn, donationId } = await noteGift(db, formId, { amountMinor: 5_000 });
		await refund(db, txn, 1_000);

		expect(await netOf(donationId)).toBe(4_000);
	});

	it('is nothing for a gift withdrawn by a dispute not yet won', async () => {
		const { txn, donationId } = await noteGift(db, formId);
		await dispute(db, txn);

		expect(await netOf(donationId)).toBe(0);
	});

	it('is nothing for a gift withdrawn by a dispute lost', async () => {
		const { txn, donationId } = await noteGift(db, formId);
		await dispute(db, txn, null, 'lost');

		expect(await netOf(donationId)).toBe(0);
	});

	it('is the whole gift again once the dispute over it is won', async () => {
		const { txn, donationId } = await noteGift(db, formId, { amountMinor: 5_000 });
		await dispute(db, txn, null, 'won');

		expect(await netOf(donationId)).toBe(5_000);
	});

	it('is unchanged by a staff correction into the donation accounts', async () => {
		const { donationId } = await noteGift(db, formId, { amountMinor: 10_000 });
		const posted = await postCorrection(db, {
			sourceId: '019fb602-0000-7000-8000-000000000001',
			occurredAt: new Date('2026-09-11T12:00:00.000Z'),
			amountMinor: 2_500,
			outOf: postableId('undepositedFunds'),
			into: postableId('donationsDeductible'),
			note: 'a gift taken in person, never entered.'
		});
		expect(posted).toEqual({ ok: true });
		const [moved] = await db.all<{ total: number }>(
			sql`select sum(amount_minor) as total from ledger_entry where account_id = ${postableId('donationsDeductible')}`
		);
		expect(moved?.total).toBe(-7_500);

		expect(await netOf(donationId)).toBe(10_000);
	});

	it('leaves out the processor fee entry beside the gift in the same entry group', async () => {
		const { donationId } = await noteGift(db, formId, { amountMinor: 10_000 });
		const [fee] = await db.all<{ n: number; total: number }>(
			sql`select count(*) as n, sum(amount_minor) as total from ledger_entry where account_id = ${postableId('processorFees')}`
		);

		expect(fee).toEqual({ n: 1, total: 150 });
		expect(await netOf(donationId)).toBe(10_000);
	});

	it('is each collected charge of a repeating gift at its own amount, none carrying another’s', async () => {
		await repeatingGift(db, formId, 2_000, 3);
		const gifts = await db.all<{ id: string }>(sql`select id from donation`);
		const nets = await Promise.all(gifts.map((gift) => netOf(gift.id)));

		expect(nets).toEqual([2_000, 2_000, 2_000]);
	});

	it('takes only the part disputed while the dispute is open or lost, and all of it back once won', async () => {
		const open = await noteGift(db, formId, { amountMinor: 5_000 });
		await dispute(db, open.txn, 2_000);
		const lost = await noteGift(db, formId, { amountMinor: 5_000 });
		await dispute(db, lost.txn, 2_000, 'lost');
		const won = await noteGift(db, formId, { amountMinor: 5_000 });
		await dispute(db, won.txn, 2_000, 'won');

		expect(await netOf(open.donationId)).toBe(3_000);
		expect(await netOf(lost.donationId)).toBe(3_000);
		expect(await netOf(won.donationId)).toBe(5_000);
	});

	it('is what a refund leaves of a gift whose dispute was won', async () => {
		const { txn, donationId } = await noteGift(db, formId, { amountMinor: 5_000 });
		await dispute(db, txn, null, 'won');
		await refund(db, txn, 1_000);

		expect(await netOf(donationId)).toBe(4_000);
	});

	it('is what two refunds leave of one gift', async () => {
		const { txn, donationId } = await noteGift(db, formId, { amountMinor: 5_000 });
		await refund(db, txn, 1_000);
		await refund(db, txn, 1_500);

		expect(await netOf(donationId)).toBe(2_500);
	});

	it('counts a gift entered in hand at its own amount', async () => {
		const donor = parseContact({
			kind: 'individual',
			first_name: 'Bo',
			last_name: 'Hand',
			primary_email: 'bo@example.org'
		});
		if (!donor.ok) throw new Error('the fixture donor did not parse');
		const handId = '019fb600-0000-7000-8000-000000000001';
		const recorded = await recordGiftInHand(db, {
			donationId: handId,
			paymentId: '019fb601-0000-7000-8000-000000000001',
			donor: { kind: 'new', contact: donor.value },
			amountMinor: 3_000,
			dated: new Date('2026-09-12T12:00:00.000Z'),
			method: 'check',
			programId: null,
			source: null
		});
		expect(recorded.ok).toBe(true);
		expect(await netOf(handId)).toBe(3_000);
	});
});

/**
 * a gift the site's fiscal sponsor took: recorded and settled here, net of its refunds, and posted
 * nowhere — so every read that sums posted income misses it unless it counts the gift itself.
 */
describe('a gift the fiscal sponsor took', () => {
	const settledAt = new Date('2026-09-11T12:00:00.000Z');
	const window: TimeWindow = {
		from: new Date('2026-09-01T00:00:00.000Z'),
		before: new Date('2026-10-01T00:00:00.000Z')
	};

	it('is its face amount in a gift’s net raised, and nothing once refunded in full', async () => {
		const { txn, donationId } = await sponsorGift(db, formId, 10_000, undefined, settledAt);

		expect(await netOf(donationId)).toBe(10_000);

		await refund(db, txn, 10_000, 'sponsor');
		expect(await netOf(donationId)).toBe(0);
	});

	it('counts what a refund and a lost dispute took off it, once, and nothing while a dispute is open', async () => {
		const refunded = await sponsorGift(db, formId, 5_000, undefined, settledAt);
		await refund(db, refunded.txn, 1_000, 'sponsor');
		const lost = await sponsorGift(db, formId, 5_000, undefined, settledAt);
		await dispute(db, lost.txn, null, 'lost', 'sponsor');
		const open = await sponsorGift(db, formId, 5_000, undefined, settledAt);
		await dispute(db, open.txn, null, undefined, 'sponsor');
		const won = await sponsorGift(db, formId, 5_000, undefined, settledAt);
		await dispute(db, won.txn, null, 'won', 'sponsor');

		expect(await netOf(refunded.donationId)).toBe(4_000);
		expect(await netOf(lost.donationId)).toBe(0);
		expect(await netOf(open.donationId)).toBe(0);
		expect(await netOf(won.donationId)).toBe(5_000);
	});

	it('counts in the month it settled, and in raised by form, beside a self-hosted gift', async () => {
		await sponsorGift(db, formId, 10_000, undefined, settledAt);
		await noteGift(db, formId, { amountMinor: 2_500, receivedAt: settledAt });

		expect(await readRaisedByMonth(db)).toEqual([{ month: '2026-09', raisedMinor: 12_500 }]);
		expect(await readRaisedThroughForm(db, formId)).toEqual({ raisedMinor: 12_500 });
		expect(await readRaisedByFormWithin(db, { from: null, before: null })).toEqual([
			{ formId, raisedMinor: 12_500 }
		]);
		expect(await readRaisedByFormWithin(db, window)).toEqual([{ formId, raisedMinor: 12_500 }]);
		expect(await readGiftsByMonth(db)).toEqual([{ month: '2026-09', gifts: 2 }]);
	});

	it('counts a gift once after the sponsor pays it out, and the payout’s return takes nothing more off', async () => {
		await sponsorGift(db, formId, 10_000, undefined, settledAt);
		await noteGift(db, formId, { amountMinor: 2_500, receivedAt: settledAt });
		const payout = {
			payout_id: 'po_raised_once',
			amount: 10_000,
			currency: 'USD',
			settled_at: '2026-09-28T12:00:00.000Z',
			payment_ids: []
		};
		await db.batch(postingStatements(db, payoutSettledPosting(payout)));
		expect(await grantIncome()).toEqual({ groups: 1, credit: 10_000 });

		expect(await readRaisedByMonth(db)).toEqual([{ month: '2026-09', raisedMinor: 12_500 }]);
		expect(await readRaisedThroughForm(db, formId)).toEqual({ raisedMinor: 12_500 });
		expect(await readRaisedByFormWithin(db, { from: null, before: null })).toEqual([
			{ formId, raisedMinor: 12_500 }
		]);
		expect(await readRaisedByFormWithin(db, window)).toEqual([{ formId, raisedMinor: 12_500 }]);

		await db.batch(
			postingStatements(
				db,
				payoutReturnedPosting({
					return_id: 'rt_raised_once',
					payout_id: payout.payout_id,
					amount: 4_000,
					currency: 'USD',
					returned_at: '2026-09-29T12:00:00.000Z'
				})
			)
		);

		expect(await grantIncome()).toEqual({ groups: 2, credit: 6_000 });
		expect(await readRaisedByMonth(db)).toEqual([{ month: '2026-09', raisedMinor: 12_500 }]);
		expect(await readRaisedByFormWithin(db, { from: null, before: null })).toEqual([
			{ formId, raisedMinor: 12_500 }
		]);
	});

	const october = new Date('2026-10-05T12:00:00.000Z');

	it('takes an open dispute off the month it was opened in and not the month the gift settled in, and puts it back once the dispute is won', async () => {
		const { txn, donationId } = await sponsorGift(db, formId, 10_000, undefined, settledAt);
		const opened = await dispute(db, txn, null, undefined, 'sponsor', undefined, october);

		expect(await netOf(donationId)).toBe(0);
		expect(await readRaisedByMonth(db)).toEqual([
			{ month: '2026-09', raisedMinor: 10_000 },
			{ month: '2026-10', raisedMinor: -10_000 }
		]);

		await closeDispute(db, txn, opened, 'won', null, 'sponsor');

		expect(await netOf(donationId)).toBe(10_000);
		expect(await readRaisedByMonth(db)).toEqual([{ month: '2026-09', raisedMinor: 10_000 }]);
	});

	it('takes a refund off the month it was made in, as it takes one off a gift the books hold', async () => {
		await sponsorGift(db, formId, 10_000, undefined, settledAt);
		const sponsored = await sponsorGift(db, formId, 10_000, undefined, settledAt);
		await refund(db, sponsored.txn, 4_000, 'sponsor', undefined, october);
		const sponsoredMonths = await readRaisedByMonth(db);

		await run(stmt('delete from payment'));
		const posted = await noteGift(db, formId, { amountMinor: 10_000, receivedAt: settledAt });
		await refund(db, posted.txn, 4_000, 'stripe', undefined, october);

		expect(sponsoredMonths).toEqual([
			{ month: '2026-09', raisedMinor: 20_000 },
			{ month: '2026-10', raisedMinor: -4_000 }
		]);
		expect(await readRaisedByMonth(db)).toEqual([
			{ month: '2026-09', raisedMinor: 10_000 },
			{ month: '2026-10', raisedMinor: -4_000 }
		]);
	});

	it('takes a refund and a lost dispute off the window each was made in, in raised by form', async () => {
		const refunded = await sponsorGift(db, formId, 10_000, undefined, settledAt);
		await refund(db, refunded.txn, 4_000, 'sponsor', undefined, october);
		const lost = await sponsorGift(db, formId, 5_000, undefined, settledAt);
		await dispute(db, lost.txn, null, 'lost', 'sponsor', undefined, october);
		const next: TimeWindow = {
			from: new Date('2026-10-01T00:00:00.000Z'),
			before: new Date('2026-11-01T00:00:00.000Z')
		};

		expect(await readRaisedByFormWithin(db, window)).toEqual([{ formId, raisedMinor: 15_000 }]);
		expect(await readRaisedByFormWithin(db, next)).toEqual([{ formId, raisedMinor: -9_000 }]);
		expect(await readRaisedByFormWithin(db, { from: null, before: null })).toEqual([
			{ formId, raisedMinor: 6_000 }
		]);
		expect(await readRaisedThroughForm(db, formId)).toEqual({ raisedMinor: 6_000 });
	});

	it('takes a refund of what an open dispute holds as that dispute’s loss, and never below nothing', async () => {
		const { txn, donationId } = await sponsorGift(db, formId, 5_000, undefined, settledAt);
		await dispute(db, txn, null, undefined, 'sponsor');
		expect(await netOf(donationId)).toBe(0);

		await refund(db, txn, 1_000, 'sponsor');

		expect(await netOf(donationId)).toBe(4_000);
	});

	it('counts what a dispute opened after a refund can still take, and nothing past the gift', async () => {
		const { txn, donationId } = await sponsorGift(db, formId, 5_000, undefined, settledAt);
		await refund(db, txn, 4_000, 'sponsor');
		const opened = await dispute(db, txn, null, undefined, 'sponsor');
		expect(await netOf(donationId)).toBe(0);

		await closeDispute(db, txn, opened, 'lost', null, 'sponsor');

		expect(await netOf(donationId)).toBe(0);
	});

	it('gives back what a won dispute held, past a refund taken before it, and no more', async () => {
		const { txn, donationId } = await sponsorGift(db, formId, 5_000, undefined, settledAt);
		await refund(db, txn, 4_000, 'sponsor');
		const opened = await dispute(db, txn, null, undefined, 'sponsor');
		expect(await netOf(donationId)).toBe(0);

		await closeDispute(db, txn, opened, 'won', null, 'sponsor');

		expect(await netOf(donationId)).toBe(1_000);
	});

	it('is a form’s raised figure when its only gifts are sponsored, and leaves out one received outside the window', async () => {
		await sponsorGift(db, formId, 10_000, undefined, settledAt);
		await sponsorGift(db, formId, 3_000, undefined, new Date('2026-08-20T12:00:00.000Z'));

		expect(await readRaisedByFormWithin(db, { from: null, before: null })).toEqual([
			{ formId, raisedMinor: 13_000 }
		]);
		expect(await readRaisedByFormWithin(db, window)).toEqual([{ formId, raisedMinor: 10_000 }]);
		expect(
			await readRaisedByFormWithin(db, {
				from: new Date('2026-10-01T00:00:00.000Z'),
				before: new Date('2026-11-01T00:00:00.000Z')
			})
		).toEqual([]);
	});

	it('leaves a sponsored gift in another currency out of what a form raised in its own', async () => {
		await sponsorGift(db, formId, 10_000, undefined, settledAt);
		await noteGift(db, formId, {
			amountMinor: 7_000,
			currency: 'EUR',
			receivedAt: settledAt,
			processor: 'sponsor'
		});

		expect(await readRaisedThroughForm(db, formId)).toEqual({ raisedMinor: 10_000 });
	});

	it('counts in what a donor has given and in the number of gifts they gave', async () => {
		const { donationId } = await sponsorGift(db, formId, 10_000, 'sponsor@example.org', settledAt);
		const [gift] = await db.all<{ contact_id: string }>(
			sql`select contact_id from donation where id = ${donationId}`
		);
		if (!gift) throw new Error('the sponsored gift has no donor');

		expect((await readDonorGiving(db, [gift.contact_id])).get(gift.contact_id)).toEqual({
			gifts: 1,
			given: 10_000
		});
		const donor = (
			await listContacts(db, { sort: 'given', dir: 'desc', page: 1, view: 'all' })
		).contacts.find((contact) => contact.id === gift.contact_id);
		expect(donor).toMatchObject({ gifts: 1, given: 10_000 });
	});

	it('counts in what a fundraiser raised, as one gift', async () => {
		const pageId = '019fb600-0000-7000-8000-0000000000aa';
		const supporterId = '019fb600-0000-7000-8000-0000000000f1';
		await run(
			stmt(
				`insert into supporter (id, email, name, created_at)
				 values ('019fb600-0000-7000-8000-0000000000f1', 'maya@example.org', 'Maya Rivera', 0)`
			)
		);
		await run(
			stmt(
				`insert into supporter_page (id, supporter_id, slug, title, story, goal_minor, currency,
				                            form_id, status, published_at, created_at, updated_at)
				 values (?, ?, 'run-for-the-shelter', 'Run for the shelter', 'I am running.', 50000, 'USD', ?, 'live', 0, 0, 0)`,
				pageId,
				supporterId,
				formId
			)
		);
		const { donationId } = await sponsorGift(db, formId, 10_000, undefined, settledAt);
		await db.update(donation).set({ supporterPageId: pageId }).where(eq(donation.id, donationId));
		expect(await readRaisedThroughFundraisers(db, sql`true`)).toEqual([
			{ pageId, raisedMinor: 10_000, gifts: 1 }
		]);
	});
});
