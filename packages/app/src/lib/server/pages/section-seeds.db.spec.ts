import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { chosen } from '../../forms/giving-choice.testing';
import type { Page } from '../../page/catalog';
import { defaultCampaign } from '../../page/defaults';
import { endOfDay } from '../../page/end-date';
import { createDb, type Db } from '../db/client';
import { page, program } from '../db/schema';
import { encodeGivingChoice } from '../forms/form-json';
import { insertPage } from './page-row.testing';
import { readPage } from './queries';
import { pageStatus, readCampaignEditSeeds, readDonationPageEditSeeds } from './section-seeds';
import { client } from '$lib/server/db/database.testing';

// a db spec because the seeds read the page, the programs and the owned row.

let db: Db;

beforeAll(() => {
	db = createDb(client);
});

const ORIGIN = 'https://give.test';
const IMAGE = '0b8a2f9e-2c4f-4f7a-9f55-0f2d6c3a9e11';
const NOW = Date.parse('2026-10-28T12:00:00Z');

async function row(pageId: string) {
	const found = await readPage(db, pageId);
	if (found === null) throw new Error('the page is gone');
	return found;
}

const story = {
	type: 'doc',
	content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Warm' }] }]
};

describe('a campaign’s card seeds', () => {
	it('seeds each card from the page, an amount’s label beside it and a goal in major units', async () => {
		const ends = endOfDay({ day: '2099-12-31', timeZone: 'America/New_York', now: NOW });
		if (!ends.ok) throw new Error(ends.reason);
		const content: Page = {
			...defaultCampaign(),
			story: story as Page['story'],
			hero: { imageId: IMAGE, alt: null },
			goalMinor: 1_500_000,
			amountLabels: [
				{ amountMinor: 5000, label: 'Two coats' },
				{ amountMinor: 9900, label: 'gone with its amount' }
			],
			shareMessage: 'Keep a child warm',
			endsAt: ends.endsAt,
			endsZone: 'America/New_York'
		};
		const pageId = await insertPage(db, 'campaign', content, {
			settings: {
				benefitDescription: 'two gala tickets',
				benefitValueMinor: 400,
				waysToGive: encodeGivingChoice(chosen(['paypal', 'card']))
			}
		});

		const seeds = await readCampaignEditSeeds(db, {}, await row(pageId), ORIGIN);

		expect(seeds.general).toEqual({
			boxes: { name: 'Winter coat drive', slug: (await row(pageId)).slug }
		});
		expect(seeds.media).toEqual({
			story,
			boxes: { hero_image_id: IMAGE, share_message: 'Keep a child warm' },
			hero: { imageId: IMAGE, src: `/image/${IMAGE}` }
		});
		expect(seeds.goal).toEqual({
			boxes: {
				goal_mode: 'fixed',
				goal_amount: '15,000'
			},
			currency: 'USD'
		});
		expect(seeds.giving).toEqual({
			boxes: {
				min_minor: '5',
				max_minor: '1,000',
				amount: ['25', '50'],
				amount_label: ['', 'Two coats']
			},
			currency: 'USD'
		});
		expect(seeds.settings).toMatchObject({
			boxes: {
				program_mode: 'none',
				program_id: ''
			},
			giving: { own: chosen(['paypal', 'card']) },
			hasBenefit: true,
			retired: null
		});
		expect(seeds.benefit).toEqual({
			boxes: { benefit_description: 'two gala tickets', benefit_value_minor: '4' },
			currency: 'USD'
		});
		expect(seeds.end).toEqual({ boxes: { end_date: '2099-12-31' } });
	});

	it('seeds No goal and no amounts as blank boxes', async () => {
		const pageId = await insertPage(db, 'campaign', defaultCampaign(), {
			settings: { suggestedAmounts: '[]' }
		});

		const { goal, giving } = await readCampaignEditSeeds(db, {}, await row(pageId), ORIGIN);

		expect(goal.boxes).toEqual({
			goal_mode: 'none',
			goal_amount: ''
		});
		expect(giving.boxes).toMatchObject({
			amount: [],
			amount_label: []
		});
	});
});

describe('the Donation page’s card seeds', () => {
	const BANNER = 'a1b2c3d4-0000-7000-8000-000000000001';

	it('seeds its title, its About us and its giving settings from the page', async () => {
		const pageId = await insertPage(db, 'donation_page', {
			heading: 'Give today',
			mission: 'Clean water.',
			bannerImageId: BANNER,
			shareMessage: 'Join me'
		});

		const seeds = await readDonationPageEditSeeds(db, {}, await row(pageId), ORIGIN);

		expect(seeds.general).toEqual({
			boxes: { heading: 'Give today', share_message: 'Join me', banner_image_id: BANNER },
			banner: { imageId: BANNER, src: `/image/${BANNER}` }
		});
		expect(seeds.about).toEqual({ boxes: { mission: 'Clean water.', vision: '' } });
		expect(seeds.giving).toMatchObject({
			boxes: { min_minor: '5', max_minor: '1,000', suggested_amounts: ['25', '50'] },
			currency: 'USD'
		});
		expect(seeds.settings).toMatchObject({
			boxes: { program_mode: 'none', program_id: '' }
		});
	});
});

describe('the program a page gives to, on its settings card', () => {
	const pinned = async (type: 'campaign' | 'donation_page', programId: string) =>
		row(
			await insertPage(db, type, defaultCampaign(), {
				settings: { programMode: 'pinned', programId }
			})
		);

	it('comes back on the Home page’s, offered among the programs', async () => {
		const [coats] = await db.insert(program).values({ name: 'Winter coats' }).returning();
		if (!coats) throw new Error('no program was written');

		const { settings } = await readDonationPageEditSeeds(
			db,
			{},
			await pinned('donation_page', coats.id),
			ORIGIN
		);

		expect(settings.boxes).toEqual({ program_mode: 'pinned', program_id: coats.id });
		expect(settings.programs).toContainEqual({ value: coats.id, label: 'Winter coats' });
		expect(settings.retired).toBeNull();
	});

	it('comes back on a campaign’s once archived, held apart from the programs offered', async () => {
		const [shelter] = await db
			.insert(program)
			.values({ name: 'Shelter', status: 'archived', archivedAt: new Date() })
			.returning();
		if (!shelter) throw new Error('no program was written');

		const { settings } = await readCampaignEditSeeds(
			db,
			{},
			await pinned('campaign', shelter.id),
			ORIGIN
		);

		expect(settings.boxes).toEqual({ program_mode: 'pinned', program_id: shelter.id });
		expect(settings.programs.map(({ value }) => value)).not.toContain(shelter.id);
		expect(settings.retired).toMatchObject({ value: shelter.id });
	});
});

describe('where a page stands', () => {
	const past: Page = { ...defaultCampaign(), endsAt: NOW - 1, endsZone: 'UTC' };

	it('gives a campaign never published its address and preview, to delete and not to end', async () => {
		const pageId = await insertPage(db, 'campaign');

		expect(pageStatus(await row(pageId), NOW)).toEqual({
			state: 'never_published',
			published: false,
			ended: false,
			address: `/${(await row(pageId)).slug}`,
			preview: `/preview/${pageId}`,
			endable: false,
			deletable: true
		});
	});

	it('offers End and never Delete once a campaign has been published, published now or not', async () => {
		const pageId = await insertPage(db, 'campaign', defaultCampaign(), { published: true });
		expect(pageStatus(await row(pageId), NOW)).toMatchObject({
			state: 'live',
			published: true,
			endable: true,
			deletable: false
		});

		await db.update(page).set({ published: false }).where(eq(page.id, pageId));
		expect(pageStatus(await row(pageId), NOW)).toMatchObject({
			state: 'unpublished',
			published: false,
			endable: true,
			deletable: false
		});
	});

	it('reads a published campaign past its end as ended, and offers neither', async () => {
		const pageId = await insertPage(db, 'campaign', past, { published: true });

		expect(pageStatus(await row(pageId), NOW)).toMatchObject({
			state: 'ended',
			ended: true,
			published: true,
			endable: false,
			deletable: false
		});
	});

	it('retains the ended tag after unpublishing', async () => {
		const pageId = await insertPage(db, 'campaign', past, { published: true });
		await db.update(page).set({ published: false }).where(eq(page.id, pageId));
		expect(pageStatus(await row(pageId), NOW)).toMatchObject({
			state: 'unpublished',
			published: false,
			ended: true,
			endable: false
		});
	});
	it('gives the Home page its address, always published', async () => {
		const pageId = await insertPage(db, 'donation_page');

		expect(pageStatus(await row(pageId), NOW)).toEqual({
			state: 'live',
			published: true,
			ended: false,
			address: '/',
			preview: `/preview/${pageId}`,
			endable: false,
			deletable: false
		});
	});
});
