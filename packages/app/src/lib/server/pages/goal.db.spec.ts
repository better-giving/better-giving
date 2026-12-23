import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { postableId } from '../db/accounts';
import { createDb, type Db } from '../db/client';
import { postCorrection } from '../books/correct';
import { form, page } from '../db/schema';
import { writeOrgRow } from '../org/org-row.testing';
import { ensureDonationPage } from './donation-page';
import { campaignRaised, raisedByCampaignForm } from './goal';
import { insertPage } from './page-row.testing';
import { gift, refund, repeatingGift } from './settled-gifts.testing';
import { client, run, stmt } from '$lib/server/db/database.testing';

// what a campaign's goal bar says it has raised, against the real database. every gift reaches the books
// through ./settled-gifts.testing.ts, the writers production posts by, so what is summed is what
// they post rather than rows drawn for the read.

let db: Db;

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
});

/** a campaign's owned settings row, as `insertPage` makes it. */
async function campaignForm(): Promise<string> {
	const id = await insertPage(db, 'campaign');
	const [row] = await db.select({ formId: page.formId }).from(page).where(eq(page.id, id));
	if (!row) throw new Error(`page ${id} was not written`);
	return row.formId;
}

describe('campaignRaised()', () => {
	it('is a settled gift through the campaign, at its face value', async () => {
		const campaign = await campaignForm();
		await gift(db, campaign, 10_000);

		expect(await campaignRaised(db, campaign)).toEqual({ raisedMinor: 10_000 });
	});

	it('is nothing for a campaign no gift went through', async () => {
		const campaign = await campaignForm();

		expect(await campaignRaised(db, campaign)).toEqual({ raisedMinor: 0 });
	});

	it('adds nothing for a gift still pending', async () => {
		const campaign = await campaignForm();
		await gift(db, campaign, 10_000);
		await gift(db, campaign, 5_000, false);

		expect((await campaignRaised(db, campaign)).raisedMinor).toBe(10_000);
	});

	it('takes a refund back off it', async () => {
		const campaign = await campaignForm();
		const refunded = await gift(db, campaign, 10_000);
		await gift(db, campaign, 2_500);
		await refund(db, refunded, 4_000);

		expect((await campaignRaised(db, campaign)).raisedMinor).toBe(8_500);
	});

	it('reads fresh after a gift settles or a refund posts between reads', async () => {
		const campaign = await campaignForm();
		const first = await gift(db, campaign, 10_000);
		expect(await campaignRaised(db, campaign)).toEqual({ raisedMinor: 10_000 });

		await gift(db, campaign, 2_500);
		expect(await campaignRaised(db, campaign)).toEqual({ raisedMinor: 12_500 });

		await refund(db, first, 4_000);
		expect(await campaignRaised(db, campaign)).toEqual({ raisedMinor: 8_500 });
	});

	it('counts every charge of a repeating gift made through the campaign', async () => {
		const campaign = await campaignForm();
		await repeatingGift(db, campaign, 2_500, 2);

		expect((await campaignRaised(db, campaign)).raisedMinor).toBe(5_000);
	});

	it('is moved by no staff correction into the donation accounts', async () => {
		const campaign = await campaignForm();
		await gift(db, campaign, 10_000);
		const posted = await postCorrection(db, {
			sourceId: '019fb602-0000-7000-8000-000000000002',
			occurredAt: new Date('2026-09-11T12:00:00.000Z'),
			amountMinor: 2_500,
			outOf: postableId('undepositedFunds'),
			into: postableId('donationsDeductible'),
			note: 'a gift taken in person, never entered.'
		});
		expect(posted).toEqual({ ok: true });

		expect((await campaignRaised(db, campaign)).raisedMinor).toBe(10_000);
	});

	it('is moved by no gift through a form, the Donation page or another campaign', async () => {
		const campaign = await campaignForm();
		const another = await campaignForm();
		const donationPage = (await ensureDonationPage(db)).formId;
		const [embedded] = await db
			.insert(form)
			.values({
				name: 'embedded appeal',
				revenueAccountId: postableId('donationsDeductible'),
				currency: 'USD'
			})
			.returning({ id: form.id });
		if (!embedded) throw new Error('inserting the fixture form returned no row');

		await gift(db, campaign, 1_000);
		for (const elsewhere of [another, donationPage, embedded.id]) {
			await gift(db, elsewhere, 7_000);
			await refund(db, await gift(db, elsewhere, 3_000), 3_000);
			await repeatingGift(db, elsewhere, 2_500, 1);
		}

		expect((await campaignRaised(db, campaign)).raisedMinor).toBe(1_000);
		expect((await campaignRaised(db, another)).raisedMinor).toBe(9_500);
	});
});

describe('raisedByCampaignForm()', () => {
	it('is every campaign’s own figure in one statement, and nothing raised elsewhere', async () => {
		const coats = await campaignForm();
		const gala = await campaignForm();
		const empty = await campaignForm();
		await gift(db, coats, 10_000);
		await refund(db, await gift(db, coats, 5_000), 5_000);
		await repeatingGift(db, gala, 2_500, 2);
		await gift(db, gala, 9_000, false);
		await gift(db, (await ensureDonationPage(db)).formId, 7_000);

		const all = vi.spyOn(db, 'all');
		onTestFinished(() => all.mockRestore());
		const raised = await raisedByCampaignForm(db);

		expect(Object.fromEntries(raised)).toEqual({ [coats]: 10_000, [gala]: 5_000, [empty]: 0 });
		expect(all).toHaveBeenCalledOnce();
	});
});
