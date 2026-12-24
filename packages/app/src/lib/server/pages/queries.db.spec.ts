import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { defaultCampaign } from '../../page/defaults';
import { createDb, type Db } from '../db/client';
import { form, page } from '../db/schema';
import { createImage, stored as imageStored } from '../images/image.testing';
import { heroShowing, insertPage } from './page-row.testing';
import { deleteNeverPublishedCampaign, readPage } from './queries';
import { client } from '$lib/server/db/database.testing';

// the one delete of a page: a campaign never published, with its owned settings row, in
// one `batch()`. one published at any time is refused, and so is the Donation page.

let db: Db;

beforeAll(() => {
	db = createDb(client);
});

async function owning(pageId: string) {
	const row = await readPage(db, pageId);
	if (row === null) throw new Error(`the fixture page ${pageId} is not there`);
	return { pageId, formId: row.formId };
}

/** the version the page `pageId` stands at, as a list drawn now would carry it. */
async function versionOf(pageId: string): Promise<Date> {
	const row = await readPage(db, pageId);
	if (row === null) throw new Error(`the fixture page ${pageId} is not there`);
	return row.updatedAt;
}

/** a version earlier than any the page has stood at, as a list drawn before its last write carries. */
const EARLIER = new Date(0);

async function remaining({ pageId, formId }: { pageId: string; formId: string }) {
	const pages = await db.select({ id: page.id }).from(page).where(eq(page.id, pageId));
	const forms = await db.select({ id: form.id }).from(form).where(eq(form.id, formId));
	return { pages: pages.length, forms: forms.length };
}

describe('deleteNeverPublishedCampaign()', () => {
	it('removes a never-published campaign with its owned settings row', async () => {
		const made = await owning(await insertPage(db, 'campaign'));
		expect(await deleteNeverPublishedCampaign(db, made.pageId, await versionOf(made.pageId))).toBe(
			true
		);
		expect(await remaining(made)).toEqual({ pages: 0, forms: 0 });
	});

	it('frees the photo only it placed, and keeps one a page left standing places', async () => {
		const upload = () =>
			createImage(
				db,
				{ kind: 'photo', contentType: 'image/webp', width: 4, height: 3, alt: null },
				new Uint8Array([1, 2, 3])
			);
		const [alone, shared] = [await upload(), await upload()];
		const pageId = await insertPage(db, 'campaign', heroShowing(alone));
		await insertPage(db, 'campaign', heroShowing(shared));
		const both = await insertPage(db, 'campaign', heroShowing(shared));

		expect(await deleteNeverPublishedCampaign(db, pageId, await versionOf(pageId))).toBe(true);
		expect(await deleteNeverPublishedCampaign(db, both, await versionOf(both))).toBe(true);
		expect(await imageStored(db, alone)).toEqual({ row: false, bytes: false });
		expect(await imageStored(db, shared)).toEqual({ row: true, bytes: true });
	});

	it('refuses a campaign written since the version it was drawn at', async () => {
		const made = await owning(await insertPage(db, 'campaign'));
		expect(await deleteNeverPublishedCampaign(db, made.pageId, EARLIER)).toBe(false);
		expect(await remaining(made)).toEqual({ pages: 1, forms: 1 });
	});

	it.each([
		['is published', true],
		['has been published, and is not now', false]
	])('refuses a campaign that %s', async (_, published) => {
		const made = await owning(
			await insertPage(db, 'campaign', defaultCampaign(), { published: true })
		);
		await db.update(page).set({ published }).where(eq(page.id, made.pageId));
		expect(await deleteNeverPublishedCampaign(db, made.pageId, await versionOf(made.pageId))).toBe(
			false
		);
		expect(await remaining(made)).toEqual({ pages: 1, forms: 1 });
	});

	it('refuses the Donation page', async () => {
		const made = await owning(await insertPage(db, 'donation_page'));
		expect(await deleteNeverPublishedCampaign(db, made.pageId, await versionOf(made.pageId))).toBe(
			false
		);
		expect(await remaining(made)).toEqual({ pages: 1, forms: 1 });
	});

	it('refuses a page that does not exist', async () => {
		expect(
			await deleteNeverPublishedCampaign(db, '019fc800-0000-7000-8000-000000000000', EARLIER)
		).toBe(false);
	});
});
