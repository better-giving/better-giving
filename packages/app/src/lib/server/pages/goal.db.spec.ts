import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { postableId } from '../db/accounts';
import { createDb, type Db } from '../db/client';
import { postCorrection } from '../books/correct';
import { contact, form, page, program } from '../db/schema';
import { recordGiftInHand } from '../donations/record-in-hand';
import { statementsOf } from '../integrations/statements.testing';
import { writeOrgRow } from '../org/org-row.testing';
import { defaultCampaign } from '../../page/defaults';
import { readCampaigns } from './campaign';
import { ensureDonationPage } from './donation-page';
import { campaignRaised, pageGoal, programGoal, raisedByCampaignForm } from './goal';
import { insertPage } from './page-row.testing';
import { dispute, gift, noteGift, refund, repeatingGift } from './settled-gifts.testing';
import { all, client, run, stmt } from '$lib/server/db/database.testing';

// what a campaign's and a program's goal bar says it has raised, against the real database. every
// gift reaches the books by the writers production posts by, most through ./settled-gifts.testing.ts,
// so what is summed is what they post rather than rows drawn for the read.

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
		'program',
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

/** a donor already on file, for a gift entered by hand. */
async function someDonor(): Promise<string> {
	const [row] = await db
		.insert(contact)
		.values({ kind: 'individual', displayName: 'Grace Lin' })
		.returning({ id: contact.id });
	if (!row) throw new Error('inserting the fixture donor returned no row');
	return row.id;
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

describe('a campaign’s smart goal', () => {
	it('doubles from $100 each time gifts reach it and follows a refund back, for donors and staff alike', async () => {
		const content = { ...defaultCampaign(), goalSmart: true as const };
		const id = await insertPage(db, 'campaign', content);
		const [listed] = await readCampaigns(db, Date.now());
		if (listed?.id !== id) throw new Error('the fixture campaign is not on the list');
		const { formId } = listed;
		/** the goal the campaign's page states, then the one the staff list does. */
		const goals = async () => [
			(await pageGoal(db, formId, content, 'en-US'))?.goalMinor,
			(await readCampaigns(db, Date.now()))[0]?.goalMinor
		];

		expect(await goals()).toEqual([10_000, 10_000]);
		const first = await gift(db, formId, 10_000);
		expect(await goals()).toEqual([20_000, 20_000]);
		await refund(db, first, 1);
		expect(await goals()).toEqual([10_000, 10_000]);
		await gift(db, formId, 30_001);
		expect(await goals()).toEqual([80_000, 80_000]);
	});
});

describe('programGoal()', () => {
	/** a program raising toward `goalMinor`, or toward nothing. */
	async function cause(name: string, goalMinor: number | null = 100_000) {
		const [row] = await db.insert(program).values({ name, goalMinor }).returning();
		if (!row) throw new Error('inserting the fixture program returned no row');
		return row;
	}

	it('counts what credits the program, through any form or none, and nothing else', async () => {
		const coats = await cause('Coats');
		const meals = await cause('Meals');
		const campaign = await campaignForm();
		const donationPage = (await ensureDonationPage(db)).formId;

		await noteGift(db, campaign, { amountMinor: 10_000, programId: coats.id });
		await noteGift(db, donationPage, { amountMinor: 5_000, programId: coats.id });
		await repeatingGift(db, donationPage, 2_500, 2, coats.id);
		const inHand = await recordGiftInHand(db, {
			donationId: '019fb602-0000-7000-8000-000000000011',
			paymentId: '019fb602-0000-7000-8000-000000000012',
			donor: { kind: 'existing', contactId: await someDonor() },
			amountMinor: 1_000,
			dated: new Date('2026-09-11T00:00:00.000Z'),
			method: 'check',
			programId: coats.id,
			source: null,
			benefit: null
		});
		expect(inHand.ok).toBe(true);

		await noteGift(db, campaign, { amountMinor: 7_000, programId: meals.id });
		await gift(db, donationPage, 9_000);

		expect(await programGoal(db, coats, 'USD')).toEqual({
			raisedMinor: 21_000,
			goalMinor: 100_000,
			endsAt: null
		});
		expect((await programGoal(db, meals, 'USD'))?.raisedMinor).toBe(7_000);
	});

	it('leaves out a pending gift, a refund, a lost dispute and another currency', async () => {
		const coats = await cause('Coats');
		const donationPage = (await ensureDonationPage(db)).formId;
		const programId = coats.id;
		const { txn } = await noteGift(db, donationPage, { amountMinor: 10_000, programId });
		await refund(db, txn, 4_000);
		const disputed = await noteGift(db, donationPage, { amountMinor: 8_000, programId });
		await dispute(db, disputed.txn, null, 'lost');
		await noteGift(db, donationPage, { amountMinor: 3_000, programId, settles: false });
		await noteGift(db, donationPage, { amountMinor: 2_000, programId, currency: 'EUR' });

		expect((await programGoal(db, coats, 'USD'))?.raisedMinor).toBe(6_000);
	});

	it('is nothing raised before the first gift, and no figures at all without a goal', async () => {
		expect(await programGoal(db, await cause('Coats'), 'USD')).toEqual({
			raisedMinor: 0,
			goalMinor: 100_000,
			endsAt: null
		});
		expect(await programGoal(db, await cause('Meals', null), 'USD')).toBeNull();
	});

	it('doubles a smart goal from $100 each time gifts reach it, and follows a refund back', async () => {
		const [coats] = await db.insert(program).values({ name: 'Coats', goalSmart: true }).returning();
		if (!coats) throw new Error('inserting the fixture program returned no row');
		const donationPage = (await ensureDonationPage(db)).formId;
		const goal = async () => (await programGoal(db, coats, 'USD'))?.goalMinor;
		const give = (amountMinor: number) =>
			noteGift(db, donationPage, { amountMinor, programId: coats.id });

		expect(await goal()).toBe(10_000);
		const { txn } = await give(10_000);
		expect(await goal()).toBe(20_000);
		await refund(db, txn, 1);
		expect(await goal()).toBe(10_000);
		await give(1_814_001);
		expect(await goal()).toBe(2_560_000);
	});

	// read on every view of the program's page. nothing in the app runs ANALYZE, so the plan read off
	// this file is the plan production gets.
	it('reaches its gifts by the program index, never by every payment group', async () => {
		const coats = await cause('Coats');
		const [read, ...rest] = await statementsOf((db) => programGoal(db, coats, 'USD'));
		expect(rest).toEqual([]);
		const steps = await all<{ detail: string }>(
			stmt(`explain query plan ${read?.sql}`, ...(read?.params ?? []))
		);
		const plan = steps.map((step) => step.detail);
		const gifts = plan.findIndex((step) => step.includes('donation_program_id_idx'));
		const groups = plan.findIndex((step) => step.startsWith('SEARCH entry_group'));
		expect(gifts).toBeGreaterThanOrEqual(0);
		expect(groups).toBeGreaterThan(gifts);
		expect(plan[groups]).toMatch(/\(source_type=\? AND source_id=\?\)$/);
	});
});
