import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RECORD_VERSION, WHICH_FORM } from '../../forms/definition';
import { defaultDonationPage } from '../../page/defaults';
import { createDb, type Db } from '../db/client';
import { rejectionCode } from '../db/rejection.testing';
import { form, page, program } from '../db/schema';
import { writeOrgRow } from '../org/org-row.testing';
import { uuidv7 } from 'uuidv7';
import { createNewProgram } from '../programs/queries';
import { ensureDonationPage, followedProgram } from './donation-page';
import {
	saveDonationPageGeneral,
	saveDonationPageGiving,
	saveDonationPageSection
} from './section-saves';
import { client, stmt } from '$lib/server/db/database.testing';

// the donation page made on first need: no migration seeds it, and whichever reader asks first makes
// it, against the real database whose one-Donation-page index settles two asking at once.

let db: Db;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await client.batch([
		stmt('delete from page'),
		stmt('delete from form'),
		stmt('delete from program'),
		stmt('delete from org_profile')
	]);
	await writeOrgRow(client, { tax_id: '12-3456789' });
});

async function activePrograms(...names: string[]) {
	for (const name of names) await db.insert(program).values({ name });
}

async function donationPages() {
	return db.select().from(page).where(eq(page.type, 'donation_page'));
}

async function ownedProgram(formId: string) {
	const { programMode, programId } = await ownedForm(formId);
	return { programMode, programId };
}

async function versionNow(): Promise<Date> {
	const [row] = await donationPages();
	if (!row) throw new Error('there is no Donation page');
	return row.updatedAt;
}

async function ownedForm(id: string) {
	const [row] = await db.select().from(form).where(eq(form.id, id));
	if (!row) throw new Error(`no form row ${id}`);
	return row;
}

describe('ensureDonationPage on a deployment that has none', () => {
	it('makes one published page from the default, greeting the organisation by name', async () => {
		const made = await ensureDonationPage(db);
		const [row, ...more] = await donationPages();
		expect(more).toEqual([]);
		expect(row?.id).toBe(made.id);
		expect(row?.published).toBe(true);
		expect(JSON.parse(row?.content ?? 'null')).toEqual(defaultDonationPage());
	});
});

describe('the settings row the Donation page owns', () => {
	it('is live at once, so the page takes gifts before anyone edits it', async () => {
		const made = await ensureDonationPage(db);
		expect((await ownedForm(made.formId)).status).toBe('live');
	});

	it('lets the donor choose where two programs are active', async () => {
		await activePrograms('Food bank', 'Shelter');
		const made = await ensureDonationPage(db);
		expect((await ownedForm(made.formId)).programMode).toBe('choice');
	});

	it('pins the one program where only one is active', async () => {
		await activePrograms('Food bank');
		const made = await ensureDonationPage(db);
		const [food] = await db.select({ id: program.id }).from(program);
		expect(await ownedProgram(made.formId)).toEqual({
			programMode: 'pinned',
			programId: food?.id
		});
	});
});

describe('the Donation page’s program, while the operator has chosen none', () => {
	it('follows the active programs as they come and go, a save of another card between them included', async () => {
		const made = await ensureDonationPage(db);
		expect(await ownedProgram(made.formId)).toEqual({ programMode: 'none', programId: null });
		const general = new FormData();
		general.set(WHICH_FORM, 'donation-page-general');
		general.set(RECORD_VERSION, String((await versionNow()).getTime()));
		general.set('share_message', '');
		general.set('banner_image_id', '');
		general.set('heading', 'Give to Elm Street');
		expect(await saveDonationPageGeneral(db, { type: 'donation_page' }, general, 'gone')).toEqual({
			saved: 'donation-page-general'
		});

		await activePrograms('Food bank', 'Shelter');
		expect(await ownedProgram((await ensureDonationPage(db)).formId)).toEqual({
			programMode: 'choice',
			programId: null
		});

		await db
			.update(program)
			.set({ status: 'archived', archivedAt: new Date() })
			.where(eq(program.name, 'Shelter'));
		const [food] = await db
			.select({ id: program.id })
			.from(program)
			.where(eq(program.name, 'Food bank'));
		expect(await ownedProgram((await ensureDonationPage(db)).formId)).toEqual({
			programMode: 'pinned',
			programId: food?.id
		});
	});

	it('ignores unnamed programs from createNewProgram until staff name them', async () => {
		const first = uuidv7();
		const second = uuidv7();
		await createNewProgram(db, first);
		await createNewProgram(db, second);

		// direct calls to followedProgram apply the same unnamed-program rule.
		expect(
			followedProgram([
				{ id: first, name: 'New Program' },
				{ id: second, name: 'New Program 2' }
			])
		).toEqual({ programMode: 'none', programId: null });

		const made = await ensureDonationPage(db);
		expect(await ownedProgram(made.formId)).toEqual({ programMode: 'none', programId: null });

		await activePrograms('Food bank');
		const [food] = await db
			.select({ id: program.id })
			.from(program)
			.where(eq(program.name, 'Food bank'));
		expect(await ownedProgram((await ensureDonationPage(db)).formId)).toEqual({
			programMode: 'pinned',
			programId: food?.id
		});

		await db.update(program).set({ name: 'Shelter' }).where(eq(program.id, first));
		expect(await ownedProgram((await ensureDonationPage(db)).formId)).toEqual({
			programMode: 'choice',
			programId: null
		});
	});

	it('stops following once the operator has saved a choice', async () => {
		const made = await ensureDonationPage(db);
		const body = new FormData();
		body.set(WHICH_FORM, 'donation-page-giving');
		body.set(RECORD_VERSION, String((await versionNow()).getTime()));

		body.set('min_minor', '1');
		body.set('max_minor', '10000');
		body.set('suggested_amounts[0]', '25');
		expect(await saveDonationPageGiving(db, { type: 'donation_page' }, body, 'gone')).toEqual({
			saved: 'donation-page-giving'
		});
		expect((await ensureDonationPage(db)).followsPrograms).toBe(true);
		const settings = new FormData();
		settings.set(WHICH_FORM, 'donation-page-settings');
		settings.set(RECORD_VERSION, String((await versionNow()).getTime()));
		settings.set('program_mode', 'none');
		settings.set('program_id', '');
		expect(
			await saveDonationPageSection(
				db,
				{ type: 'donation_page' },
				'donation-page-settings',
				settings,
				'gone'
			)
		).toEqual({ saved: 'donation-page-settings' });

		await activePrograms('Food bank', 'Shelter');

		expect(await ownedProgram((await ensureDonationPage(db)).formId)).toEqual({
			programMode: 'none',
			programId: null
		});
		expect((await ownedForm(made.formId)).suggestedAmounts).toBe('[2500]');
	});
});

describe('ensureDonationPage once the page exists', () => {
	it('hands back the same row and makes no second one', async () => {
		const first = await ensureDonationPage(db);
		const again = await ensureDonationPage(db);
		expect(again.id).toBe(first.id);
		expect(await donationPages()).toHaveLength(1);
	});

	it('makes one page when two first needs arrive at once, and leaves no settings row unowned', async () => {
		const batch = vi.spyOn(db, 'batch');
		const [one, two] = await Promise.all([ensureDonationPage(db), ensureDonationPage(db)]);

		// both got past the read and wrote, so the index is what settled it rather than the order
		const rejected = batch.mock.settledResults.flatMap((settled) =>
			settled.type === 'rejected' ? [rejectionCode(() => Promise.reject(settled.value))] : []
		);
		expect(await Promise.all(rejected)).toEqual([
			expect.stringMatching(/page\.type.*\bSQLITE_CONSTRAINT_UNIQUE\b/)
		]);
		expect(batch).toHaveBeenCalledTimes(2);
		expect(one.id).toBe(two.id);
		expect(await donationPages()).toHaveLength(1);
		expect(await db.select({ id: form.id }).from(form)).toEqual([{ id: one.formId }]);
	});
});
