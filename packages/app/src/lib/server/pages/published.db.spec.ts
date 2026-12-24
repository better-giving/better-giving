import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { client, stmt } from '$lib/server/db/database.testing';
import { RECORD_VERSION, WHICH_FORM } from '../../forms/definition';
import type { Page as PageDocument } from '../../page/catalog';
import { defaultCampaign } from '../../page/defaults';
import { PUBLISHED, PUBLISHED_FORM_ID } from '../../page/publish-form';
import { createDb, type Db } from '../db/client';
import { page } from '../db/schema';
import { readForm } from '../forms/queries';
import { readServedCampaign } from './campaign';
import { endCampaign } from './end';
import { insertPage } from './page-row.testing';
import { editPage } from './page-writer';
import { answerPublishedPress, setPublished } from './published';

// the Published switch and End campaign against a real database: what each leaves on the page, on
// the settings row it owns, and at the campaign's address.

const DAY = 24 * 60 * 60 * 1_000;

let db: Db;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await client.batch([stmt('delete from page'), stmt('delete from form')]);
});

async function stored(pageId: string) {
	const [row] = await db.select().from(page).where(eq(page.id, pageId));
	if (!row) throw new Error(`no page ${pageId}`);
	return row;
}

const contentOf = async (pageId: string): Promise<PageDocument> =>
	JSON.parse((await stored(pageId)).content);

const settingsStatus = async (pageId: string) =>
	(await readForm(db, (await stored(pageId)).formId))?.status;

/** what a donor gets at `slug`: null for nothing there, else whether it has ended. */
async function served(slug: string) {
	const campaign = await readServedCampaign(db, slug, Date.now());
	return campaign === null ? null : { ended: campaign.ended };
}

async function campaignAt(
	slug: string,
	content: Partial<PageDocument> = {},
	published = false
): Promise<string> {
	const pageId = await insertPage(
		db,
		'campaign',
		{ ...defaultCampaign(), ...content },
		{
			published
		}
	);
	await db.update(page).set({ slug }).where(eq(page.id, pageId));
	return pageId;
}

async function press(pageId: string, wanted: string, version?: Date) {
	const body = new FormData();
	body.set(WHICH_FORM, PUBLISHED_FORM_ID);
	body.set(RECORD_VERSION, String((version ?? (await stored(pageId)).updatedAt).getTime()));
	body.set(PUBLISHED, wanted);
	return answerPublishedPress(db, pageId, body, 'gone');
}

describe('the Published switch', () => {
	it('opens the page to donors and its settings row to gifts, and closes both together', async () => {
		const pageId = await campaignAt('winter-coat-drive');
		expect(await served('winter-coat-drive')).toBeNull();

		expect(await press(pageId, 'on')).toEqual({ published: true });
		expect(await served('winter-coat-drive')).toEqual({ ended: false });
		expect(await settingsStatus(pageId)).toBe('live');

		expect(await press(pageId, 'off')).toEqual({ published: false });
		expect(await served('winter-coat-drive')).toBeNull();
		expect(await settingsStatus(pageId)).toBe('draft');
	});

	it('publishes an ended campaign at the next free address after its address was taken', async () => {
		const pageId = await campaignAt('winter-coat-drive', { endsAt: 1, endsZone: 'UTC' }, true);
		await press(pageId, 'off');
		await db.update(page).set({ slug: null }).where(eq(page.id, pageId));
		const taker = await campaignAt('winter-coat-drive', {}, true);
		expect(await press(pageId, 'on')).toEqual({ published: true });
		expect((await stored(pageId)).slug).toBe('winter-coat-drive-2');
		expect(await served('winter-coat-drive-2')).toEqual({ ended: true });
		expect((await stored(taker)).slug).toBe('winter-coat-drive');
	});
	it('changes nothing the page says, and keeps its address', async () => {
		const pageId = await campaignAt('winter-coat-drive', { heading: 'Warm coats' }, true);
		const before = await stored(pageId);

		await press(pageId, 'off');

		const after = await stored(pageId);
		expect([after.content, after.slug]).toEqual([before.content, 'winter-coat-drive']);
	});

	it('records when a campaign was first published, and keeps it through an unpublish and a publish', async () => {
		const pageId = await campaignAt('winter-coat-drive');
		await press(pageId, 'on');
		const first = new Date(1_000);
		await db.update(page).set({ firstPublishedAt: first }).where(eq(page.id, pageId));

		await press(pageId, 'off');
		await press(pageId, 'on');

		const after = await stored(pageId);
		expect(after.published).toBe(true);
		expect(after.firstPublishedAt).toEqual(first);
	});

	it('moves nothing from an editor drawn before another save', async () => {
		const pageId = await campaignAt('winter-coat-drive');
		const drawn = (await stored(pageId)).updatedAt;

		const answer = await press(pageId, 'on', new Date(drawn.getTime() - 1_000));

		expect(answer).toMatchObject({ init: { status: 409 } });
		expect((await stored(pageId)).published).toBe(false);
		expect(await settingsStatus(pageId)).toBe('draft');
	});

	it('answers as done where the page holds the wanted value, whatever version was drawn', async () => {
		const pageId = await campaignAt('winter-coat-drive', {}, true);
		const before = await stored(pageId);

		expect(await press(pageId, 'on', new Date(1))).toEqual({ published: true });
		expect(await stored(pageId)).toEqual(before);
	});

	it('refuses a value that is neither on nor off', async () => {
		const pageId = await campaignAt('winter-coat-drive');

		expect(await press(pageId, 'maybe')).toMatchObject({ init: { status: 400 } });
		expect((await stored(pageId)).published).toBe(false);
	});

	it('has nothing to say about the Home page, which is always published', async () => {
		const home = await insertPage(db, 'donation_page');

		expect(await press(home, 'off')).toMatchObject({ init: { status: 404 } });
		expect((await stored(home)).published).toBe(true);
	});
});

describe('End campaign', () => {
	it('ends a published campaign now, which still answers at its address saying so', async () => {
		const pageId = await campaignAt(
			'winter-coat-drive',
			{ endsAt: Date.now() + DAY, endsZone: 'Asia/Tokyo' },
			true
		);
		const before = Date.now();

		expect(await endCampaign(db, pageId, 'current', Date.now())).toBe('ended');

		const { endsAt, endsZone } = await contentOf(pageId);
		expect(endsAt).toBeGreaterThanOrEqual(before);
		expect(endsAt).toBeLessThanOrEqual(Date.now());
		expect(endsZone).toBe('Asia/Tokyo');
		expect(await served('winter-coat-drive')).toEqual({ ended: true });
	});

	it('leaves an unpublished campaign’s address answering nothing', async () => {
		const pageId = await campaignAt('winter-coat-drive', {}, true);
		await setPublished(db, pageId, 'current', false);

		expect(await endCampaign(db, pageId, 'current', Date.now())).toBe('ended');
		expect(await served('winter-coat-drive')).toBeNull();
	});

	it.each([
		['never published', {}, false],
		['ended already', { endsAt: 1, endsZone: 'UTC' }, true]
	] as const)('refuses a campaign %s, and nothing moves', async (_, content, published) => {
		const pageId = await campaignAt('winter-coat-drive', content, published);
		const before = await stored(pageId);

		expect(await endCampaign(db, pageId, 'current', Date.now())).toBe('not_endable');
		expect(await stored(pageId)).toEqual(before);
	});

	it('moves nothing from an editor drawn before another save', async () => {
		const pageId = await campaignAt('winter-coat-drive', {}, true);

		expect(await endCampaign(db, pageId, new Date(1), Date.now())).toBe('stale');
		expect(await served('winter-coat-drive')).toEqual({ ended: false });
	});
});

describe('an ended campaign', () => {
	const endMovedTo = (pageId: string, endsAt: number | undefined) =>
		editPage(db, { type: 'campaign', id: pageId }, 'current', (content) => ({
			ok: true,
			content: { ...content, endsAt, endsZone: endsAt === undefined ? undefined : 'UTC' }
		}));

	it.each([
		['a later end', () => Date.now() + DAY],
		['no end', () => undefined]
	])('opens again at its address with %s', async (_, end) => {
		const pageId = await campaignAt('winter-coat-drive', {}, true);
		await endCampaign(db, pageId, 'current', Date.now());

		expect((await endMovedTo(pageId, end())).kind).toBe('written');

		expect(await served('winter-coat-drive')).toEqual({ ended: false });
	});

	it('opens again at the next free address where another campaign took its own', async () => {
		const pageId = await campaignAt('winter-coat-drive', {}, true);
		await endCampaign(db, pageId, 'current', Date.now());
		await db.update(page).set({ slug: null }).where(eq(page.id, pageId));
		const taker = await campaignAt('winter-coat-drive', {}, true);

		expect((await endMovedTo(pageId, undefined)).kind).toBe('written');

		expect((await stored(pageId)).slug).toBe('winter-coat-drive-2');
		expect((await stored(taker)).slug).toBe('winter-coat-drive');
	});
});
