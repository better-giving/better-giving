import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../db/client';
import { pngHeader } from '../images/headers.testing';
import { createImage, stored } from '../images/image.testing';
import { heroShowing, insertPage } from './page-row.testing';
import { editPage } from './page-writer';
import { readPage } from './queries';
import { client, stmt } from '$lib/server/db/database.testing';

// the one writer of an edit to a page: what it writes, what it refuses and with which path, a write
// against a version that moved, a page that is gone, and the photo a write lets go of.

let db: Db;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await client.batch([
		stmt('delete from page'),
		stmt('delete from form'),
		stmt('delete from image_bytes'),
		stmt('delete from image')
	]);
});

async function versionOf(id: string): Promise<Date> {
	const row = await readPage(db, id);
	if (row === null) throw new Error(`no page ${id}`);
	return row.updatedAt;
}

describe('editPage', () => {
	it('writes what the command makes of the page, and answers the new version', async () => {
		const id = await insertPage(db, 'campaign');
		const written = await editPage(
			db,
			{ type: 'campaign', id },
			await versionOf(id),
			(content) => ({
				ok: true,
				content: { ...content, goalMinor: 500_000 }
			})
		);

		expect(written.kind).toBe('written');
		const row = await readPage(db, id);
		expect(JSON.parse(row?.content ?? '{}').goalMinor).toBe(500_000);
		expect(row?.published).toBe(false);
	});

	it('refuses a page the page rule refuses, with the path it names, and writes nothing', async () => {
		const id = await insertPage(db, 'campaign');
		const before = (await readPage(db, id))?.content;
		const written = await editPage(db, { type: 'campaign', id }, 'current', (content) => ({
			ok: true,
			content: { ...content, goalMinor: -1 }
		}));

		expect(written).toMatchObject({ kind: 'refused', path: ['goalMinor'] });
		expect((await readPage(db, id))?.content).toBe(before);
	});

	it('passes on a refusal the command makes itself', async () => {
		const id = await insertPage(db, 'campaign');
		const written = await editPage(db, { type: 'campaign', id }, 'current', () => ({
			ok: false,
			path: ['blocks', 0],
			message: 'no'
		}));

		expect(written).toEqual({ kind: 'refused', path: ['blocks', 0], message: 'no' });
	});

	it('writes nothing against a version the page has moved past', async () => {
		const id = await insertPage(db, 'campaign');
		const written = await editPage(db, { type: 'campaign', id }, new Date(1), (content) => ({
			ok: true,
			content
		}));

		expect(written).toEqual({ kind: 'stale' });
	});

	it('answers gone for a campaign that is not there', async () => {
		const written = await editPage(
			db,
			{ type: 'campaign', id: '019fb300-0000-7000-8000-000000000999' },
			'current',
			(content) => ({ ok: true, content })
		);

		expect(written).toEqual({ kind: 'gone' });
	});

	it('frees the photo the old page placed and the new one does not', async () => {
		const imageId = await createImage(
			db,
			{ kind: 'photo', contentType: 'image/png', width: 4, height: 3, alt: null },
			pngHeader(4, 3)
		);
		const id = await insertPage(db, 'campaign', heroShowing(imageId));

		await editPage(db, { type: 'campaign', id }, 'current', (content) => ({
			ok: true,
			content: { ...content, hero: undefined }
		}));

		expect(await stored(db, imageId)).toEqual({ row: false, bytes: false });
	});
});
