import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '$lib/server/db/client';
import { client } from '$lib/server/db/database.testing';
import { supporter, supporterPage } from '$lib/server/db/schema';
import { createImage, stored } from '$lib/server/images/image.testing';
import { writeOrgRow } from '$lib/server/org/org-row.testing';
import { emptySupporterTables, pendingPage } from './fundraiser.testing';
import { editOwnProfile } from './profile';

// a supporter's own name and photo as saved, and what becomes of the photo a save lets go of.

let db: Db;
beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await emptySupporterTables();
	await writeOrgRow(client, { tax_id: '12-3456789' });
});

async function someone(email = 'maya@example.org') {
	const { pageId } = await pendingPage(db, { email });
	const [row] = await db
		.select({ id: supporterPage.supporterId })
		.from(supporterPage)
		.where(eq(supporterPage.id, pageId));
	if (!row) throw new Error('the page was not written');
	return { pageId, id: row.id };
}

const photo = () =>
	createImage(
		db,
		{ kind: 'photo', contentType: 'image/webp', width: 384, height: 384, alt: null },
		new Uint8Array([0x52, 0x49, 0x46, 0x46])
	);

const standing = async (id: string) =>
	(
		await db
			.select({ name: supporter.name, photo_id: supporter.photoId })
			.from(supporter)
			.where(eq(supporter.id, id))
	)[0];

describe('saving one’s own profile', () => {
	it('writes the name and the photo, and frees the photo another replaces', async () => {
		const maya = await someone();
		const first = await photo();
		const second = await photo();
		expect(await editOwnProfile(db, maya.id, { name: 'Maya R.', photo_id: first })).toBe('saved');
		expect(await editOwnProfile(db, maya.id, { name: 'Maya', photo_id: second })).toBe('saved');
		expect(await standing(maya.id)).toEqual({ name: 'Maya', photo_id: second });
		expect(await stored(db, first)).toEqual({ row: false, bytes: false });
		expect(await stored(db, second)).toEqual({ row: true, bytes: true });
	});

	it('frees the photo once it is removed, and keeps it through a save of the name alone', async () => {
		const maya = await someone();
		const own = await photo();
		await editOwnProfile(db, maya.id, { name: 'Maya', photo_id: own });
		await editOwnProfile(db, maya.id, { name: 'Maya R.', photo_id: own });
		expect(await stored(db, own)).toEqual({ row: true, bytes: true });
		await editOwnProfile(db, maya.id, { name: 'Maya R.', photo_id: null });
		expect(await standing(maya.id)).toEqual({ name: 'Maya R.', photo_id: null });
		expect(await stored(db, own)).toEqual({ row: false, bytes: false });
	});

	it('writes nothing for a photo never stored, or one a campaign holds', async () => {
		const maya = await someone();
		const ben = await someone('ben@example.org');
		const bens = await photo();
		await db.update(supporterPage).set({ photoId: bens }).where(eq(supporterPage.id, ben.pageId));
		const before = await standing(maya.id);
		for (const photo_id of ['no-such-image', bens]) {
			expect(await editOwnProfile(db, maya.id, { name: 'Changed', photo_id })).toBe(
				'photo_missing'
			);
		}
		expect(await standing(maya.id)).toEqual(before);
		expect(await stored(db, bens)).toEqual({ row: true, bytes: true });
	});

	it('frees the photo a racing save set, once the other save replaces it', async () => {
		const maya = await someone();
		const first = await photo();
		const second = await photo();
		await Promise.all([
			editOwnProfile(db, maya.id, { name: 'Maya', photo_id: first }),
			editOwnProfile(db, maya.id, { name: 'Maya', photo_id: second })
		]);
		const held = (await standing(maya.id))?.photo_id;
		expect([first, second]).toContain(held);
		expect(await stored(db, held === first ? second : first)).toEqual({ row: false, bytes: false });
	});
});
