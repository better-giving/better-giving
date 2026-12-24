import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Page as PageDocument } from '../../page/catalog';
import { defaultDonationPage } from '../../page/defaults';
import { createDb, type Db } from '../db/client';
import { donation, page } from '../db/schema';
import { readForm } from '../forms/queries';
import { expectRecordedAsAForm } from './owned-settings-gift.testing';
import { insertPage } from './page-row.testing';
import { resetDonationPage } from './reset';
import { client, stmt } from '$lib/server/db/database.testing';

// Reset to default against a real database: one write to the Donation page, read back
// from it and from the settings row it owns, which it leaves alone.

let db: Db;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await client.batch([
		stmt('delete from payment'),
		stmt('delete from line_item'),
		stmt('delete from gift_match'),
		stmt('delete from donation'),
		stmt('delete from page'),
		stmt('delete from form')
	]);
});

async function stored(pageId: string) {
	const [row] = await db.select().from(page).where(eq(page.id, pageId));
	if (!row) throw new Error(`no page ${pageId}`);
	return row;
}

const documentOf = (text: string): PageDocument => JSON.parse(text);

/** a Donation page edited every way Reset puts back. */
const EDITED: PageDocument = {
	...defaultDonationPage(),
	heading: 'Keep Elm Street warm',
	shareMessage: 'Keep Elm Street warm.',
	mission: 'A warm home for every family.',
	vision: 'No family goes cold.',
	bannerImageId: 'a1b2c3d4-0000-7000-8000-000000000001'
};

describe('Reset to default', () => {
	it('puts the current default in place of what the page holds', async () => {
		const pageId = await insertPage(db, 'donation_page', EDITED);

		const outcome = await resetDonationPage(db, (await stored(pageId)).updatedAt);

		expect(outcome).toEqual({ kind: 'reset' });
		expect(documentOf((await stored(pageId)).content)).toEqual(defaultDonationPage());
	});
});

describe('the donation settings through a Reset', () => {
	const SWITCHED = { openOnMonthly: true, dedicationOn: true };

	it('keeps the settings row and the switches as they were', async () => {
		const pageId = await insertPage(db, 'donation_page', { ...EDITED, switches: SWITCHED });
		const formId = (await stored(pageId)).formId;
		const row = await readForm(db, formId);

		await resetDonationPage(db, (await stored(pageId)).updatedAt);

		expect(await readForm(db, formId)).toEqual(row);
		expect(documentOf((await stored(pageId)).content).switches).toEqual(SWITCHED);
	});
});

describe('a gift made before a Reset', () => {
	it('still points at the same page and settings row', async () => {
		const pageId = await insertPage(db, 'donation_page', EDITED);
		const { formId } = await stored(pageId);
		await expectRecordedAsAForm(db, formId);

		await resetDonationPage(db, (await stored(pageId)).updatedAt);

		const after = await stored(pageId);
		expect(after.formId).toBe(formId);
		const gifts = await db.select({ formId: donation.formId }).from(donation);
		expect(gifts.filter((gift) => gift.formId === formId)).toHaveLength(1);
	});
});

describe('a Reset refused', () => {
	it('on a Donation page with no edits, and nothing moves', async () => {
		const pageId = await insertPage(db, 'donation_page', defaultDonationPage());
		const drawn = await stored(pageId);

		const outcome = await resetDonationPage(db, drawn.updatedAt);

		expect(outcome).toEqual({ kind: 'nothing' });
		expect(await stored(pageId)).toEqual(drawn);
	});

	it('when the page has been written since the editor was drawn, and nothing moves', async () => {
		const pageId = await insertPage(db, 'donation_page', EDITED);
		const drawn = await stored(pageId);
		await db
			.update(page)
			.set({
				content: JSON.stringify({ ...EDITED, shareMessage: 'Warm coats.' }),
				updatedAt: new Date(drawn.updatedAt.getTime() + 1_000)
			})
			.where(eq(page.id, pageId));
		const written = await stored(pageId);

		const outcome = await resetDonationPage(db, drawn.updatedAt);

		expect(outcome).toEqual({ kind: 'stale' });
		expect(await stored(pageId)).toEqual(written);
	});
});

describe('a Donation page’s edits', () => {
	it('include a share message a page chose, on a page that is otherwise the default', async () => {
		const pageId = await insertPage(db, 'donation_page', {
			...defaultDonationPage(),
			shareMessage: 'Join me?'
		});

		const outcome = await resetDonationPage(db, (await stored(pageId)).updatedAt);

		expect(outcome).toEqual({ kind: 'reset' });
		expect(documentOf((await stored(pageId)).content).shareMessage).toBeUndefined();
	});

	it('include a heading a page chose, on a page that is otherwise the default', async () => {
		const pageId = await insertPage(db, 'donation_page', {
			...defaultDonationPage(),
			heading: 'Give to Elm Street'
		});

		const outcome = await resetDonationPage(db, (await stored(pageId)).updatedAt);

		expect(outcome).toEqual({ kind: 'reset' });
		expect(documentOf((await stored(pageId)).content).heading).toBe('');
	});

	it.each([
		['mission', 'A warm home for every family.'],
		['vision', 'No family goes cold.'],
		['bannerImageId', 'a1b2c3d4-0000-7000-8000-000000000001']
	] as const)(
		'include a %s a page holds, on a page that is otherwise the default',
		async (key, value) => {
			const pageId = await insertPage(db, 'donation_page', {
				...defaultDonationPage(),
				[key]: value
			});

			const outcome = await resetDonationPage(db, (await stored(pageId)).updatedAt);

			expect(outcome).toEqual({ kind: 'reset' });
			expect(documentOf((await stored(pageId)).content)[key]).toBeUndefined();
		}
	);

	it('leave out a switch change alone, which Reset keeps', async () => {
		const pageId = await insertPage(db, 'donation_page', {
			...defaultDonationPage(),
			switches: { openOnMonthly: true, dedicationOn: false }
		});

		const outcome = await resetDonationPage(db, (await stored(pageId)).updatedAt);

		expect(outcome).toEqual({ kind: 'nothing' });
	});
});
