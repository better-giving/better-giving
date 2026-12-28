import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import { NEW_FORM } from '$lib/forms/new-form';
import type { Page } from '$lib/page/catalog';
import { defaultCampaign } from '$lib/page/defaults';
import { imageSrc } from '$lib/page/image-src';
import { createDb, type Db } from '$lib/server/db/client';
import { form as formTable, page } from '$lib/server/db/schema';
import { jpegHeader, pngHeader } from '$lib/server/images/headers.testing';
import { putLogo } from '$lib/server/org/logo.testing';
import { createCampaign, readServedCampaign } from '$lib/server/pages/campaign';
import { insertPage } from '$lib/server/pages/page-row.testing';
import { ORIGIN, PASSWORD, signIn } from '../program-routes.testing';
import { finishedDeployment } from '../page-routes.testing';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import { signInAsMember } from '../staff-session.testing';
import * as layout from './_app';
import * as editor from './_app.admin.campaigns.$pageId';
import * as list from './_app.admin.campaigns._index';
import { client, stmt } from '$lib/server/db/database.testing';

// a db spec because the edit page reads a page and its saves and presses write one. what each
// card's save checks is $lib/server/pages/section-saves.db.spec.ts's; this holds the route's wiring. the chain is mounted,
// for ../route-request.testing.ts's reason: the session gate is a `middleware` on ./_app.tsx.

let db: Db;
let request: RouteRequester;
/** the Campaigns list, which Delete lands on. */
let requestList: RouteRequester;
let session: string;

beforeAll(async () => {
	db = createDb(client);
	request = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/campaigns/:pageId', module: editor }
	]);
	requestList = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/campaigns', module: list }
	]);
	session = await signIn(db);
});

beforeEach(async () => {
	await client.batch([
		stmt('delete from page'),
		stmt('delete from form'),
		stmt('delete from program'),
		stmt('update org_profile set logo_image_id = null')
	]);
});

type State = 'never_published' | 'live' | 'unpublished' | 'ended';

const PAST_END = { endsAt: 1, endsZone: 'UTC' };

/** a campaign called `name` at `slug`, in `state`, its content holding `over`. */
async function campaign(
	name: string,
	slug: string | null,
	state: State,
	over: Partial<Page> = state === 'ended' ? PAST_END : {}
): Promise<string> {
	const published = state === 'live' || state === 'ended';
	const pageId = await insertPage(db, 'campaign', { ...defaultCampaign(), ...over }, { published });
	const firstPublishedAt = state === 'never_published' ? null : new Date();
	await db.update(page).set({ name, slug, firstPublishedAt }).where(eq(page.id, pageId));
	return pageId;
}

async function stored(pageId: string) {
	const [row] = await db.select().from(page).where(eq(page.id, pageId));
	if (!row) throw new Error(`no page ${pageId}`);
	return row;
}

/** the edit page as a load draws it. */
const open = (pageId: string, cookie = session) =>
	request(new Request(`${ORIGIN}/admin/campaigns/${pageId}`, { headers: { cookie } }), {
		env: bindings
	});

/** the version the page was drawn with: the row's `updated_at` as it stands. */
async function version(pageId: string): Promise<string> {
	return String((await stored(pageId)).updatedAt.getTime());
}

/** a press on the edit page, drawn at the version the row holds now unless `drawn` says otherwise. */
async function post(pageId: string, form: string, fields: Record<string, string>, drawn?: string) {
	const body = new FormData();
	body.set(WHICH_FORM, form);
	body.set(RECORD_VERSION, drawn ?? (await version(pageId)));
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	return request(
		new Request(`${ORIGIN}/admin/campaigns/${pageId}`, {
			method: 'POST',
			headers: { cookie: session },
			body
		}),
		{ env: bindings }
	);
}

/** a story document holding `text` as one paragraph, as the description box posts it. */
const story = (text: string) =>
	JSON.stringify({
		type: 'doc',
		content: [{ type: 'paragraph', content: [{ type: 'text', text }] }]
	});

/** General as its boxes post it, the name and link left as `pageId` holds them unless stated. */
async function general(pageId: string, fields: Record<string, string>, drawn?: string) {
	const row = await stored(pageId);
	return post(
		pageId,
		'campaign-general',
		{
			name: row.name ?? '',
			slug: row.slug ?? '',

			...fields
		},
		drawn
	);
}

/** the sentence a refused press carries under `box`, `''` for the form's own. */
async function refusedUnder(response: Response, box: string): Promise<unknown> {
	const answer = (await response.json()) as {
		form?: { result?: { error?: Record<string, string[]> } };
	};
	return answer.form?.result?.error?.[box];
}

/** a deployment whose set-up is finished. */
let bindings: Env;

beforeEach(async () => {
	bindings = await finishedDeployment();
});

describe('the edit page', () => {
	it('draws a campaign never published as not public, with its cards seeded from what it holds', async () => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'never_published');

		const response = await open(pageId);

		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			unreadable: false,
			name: 'Winter coat drive',
			host: 'donations.example.workers.dev/',
			origin: ORIGIN,
			version: (await stored(pageId)).updatedAt.getTime(),
			status: {
				state: 'never_published',
				published: false,
				address: '/winter-coat-drive',
				preview: `/preview/${pageId}`,
				endable: false,
				deletable: true
			},
			seeds: { general: { boxes: { name: 'Winter coat drive', slug: 'winter-coat-drive' } } }
		});
	});

	it('draws a live campaign as published, offering End and no Delete', async () => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'live');

		expect(await (await open(pageId)).json()).toMatchObject({
			status: { state: 'live', published: true, endable: true, deletable: false }
		});
	});

	it('draws an ended campaign as published and ended, offering no End', async () => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'ended');

		expect(await (await open(pageId)).json()).toMatchObject({
			status: { state: 'ended', published: true, endable: false, deletable: false }
		});
	});

	it('says whether the viewer is the deployer, the only one who can open Payments', async () => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'live');
		const member = await signInAsMember(db, { env: bindings, password: PASSWORD, origin: ORIGIN });

		expect(await (await open(pageId)).json()).toMatchObject({ deployer: true });
		expect(await (await open(pageId, member)).json()).toMatchObject({ deployer: false });
	});

	it('answers 404 for the Donation page and for an id no page has', async () => {
		const donationPage = await insertPage(db, 'donation_page');

		expect((await open(donationPage)).status).toBe(404);
		expect((await open('no-such-page')).status).toBe(404);
	});
});

describe('a section’s Save', () => {
	it('is what donors of a published campaign see at once', async () => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'live');

		const saved = await post(pageId, 'campaign-media', {
			hero_image_id: '',
			share_message: '',
			story: story('Every child warm this winter.')
		});

		expect(saved.status).toBe(200);
		expect(await saved.json()).toEqual({ saved: 'campaign-media' });
		const served = await readServedCampaign(db, 'winter-coat-drive', Date.now());
		expect(served?.content).toContain('Every child warm this winter.');
	});

	it('keeps edits private while off and shows the latest save at the same link when switched back on', async () => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'live');
		expect((await post(pageId, 'page-published', { published: 'off' })).status).toBe(200);

		const saved = await post(pageId, 'campaign-media', {
			hero_image_id: '',
			share_message: '',
			story: story('Coats are available on Friday.')
		});
		expect(saved.status).toBe(200);
		const { content } = await stored(pageId);
		expect(content).toContain('Coats are available on Friday.');
		expect(await readServedCampaign(db, 'winter-coat-drive', Date.now())).toBeNull();

		expect((await post(pageId, 'page-published', { published: 'on' })).status).toBe(200);
		const served = await readServedCampaign(db, 'winter-coat-drive', Date.now());
		expect(served?.content).toBe(content);
	});

	it('saves a new campaign’s gift amounts as the edit page opens them, none removed', async () => {
		const { pageId } = await createCampaign(db, { name: 'Winter coat drive' });
		const drawn = (await (await open(pageId)).json()) as {
			seeds: { giving: { boxes: { min_minor: string; max_minor: string; amount: string[] } } };
		};
		const { min_minor, max_minor, amount } = drawn.seeds.giving.boxes;
		expect(amount).toEqual(NEW_FORM.suggested_amounts);

		const saved = await post(pageId, 'campaign-giving', {
			min_minor,
			max_minor,
			...Object.fromEntries(amount.map((each, at) => [`amount[${at}]`, each])),
			'amount_label[0]': 'A scarf'
		});

		expect(await saved.json()).toEqual({ saved: 'campaign-giving' });
		expect(await (await open(pageId)).json()).toMatchObject({
			seeds: { giving: { boxes: { amount, amount_label: ['A scarf', '', '', '', ''] } } }
		});
	});

	it('loads the saved benefit with the monthly choice hidden but preserved', async () => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'live');
		await post(pageId, 'campaign-settings', {
			program_mode: 'none',
			program_id: '',
			giving_choice: 'site',
			open_on_monthly: 'on'
		});
		const saved = await post(pageId, 'campaign-benefit', {
			benefit_description: 'A scarf',
			benefit_value_minor: '1'
		});
		expect(saved.status).toBe(200);
		expect(await (await open(pageId)).json()).toMatchObject({
			seeds: {
				benefit: { boxes: { benefit_description: 'A scarf', benefit_value_minor: '1' } },
				settings: { hasBenefit: true, boxes: { open_on_monthly: true } }
			}
		});
	});

	it('refuses a save drawn before another save landed, writing nothing', async () => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'live');
		const drawn = await version(pageId);
		await post(pageId, 'campaign-media', {
			hero_image_id: '',
			share_message: '',
			story: story('First.')
		});
		const between = (await stored(pageId)).content;

		const refused = await post(
			pageId,
			'campaign-media',
			{ hero_image_id: '', share_message: '', story: story('Second.') },
			drawn
		);

		expect(refused.status).toBe(409);
		expect((await stored(pageId)).content).toBe(between);
	});

	it('asks before moving a published campaign’s link, and moves it once confirmed', async () => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'live');

		const asked = await general(pageId, { slug: 'warm-hands' });

		expect(await asked.json()).toEqual({
			ask: { kind: 'move', from: '/winter-coat-drive', to: '/warm-hands' }
		});
		expect((await stored(pageId)).slug).toBe('winter-coat-drive');

		const moved = await general(pageId, { slug: 'warm-hands', move: 'on' });

		expect(moved.status).toBe(200);
		expect((await stored(pageId)).slug).toBe('warm-hands');
		expect(await readServedCampaign(db, 'winter-coat-drive', Date.now())).toBeNull();
		expect(await readServedCampaign(db, 'warm-hands', Date.now())).not.toBeNull();
	});
});

describe('the Published switch', () => {
	it('opens a campaign to donors and closes it again', async () => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'never_published');
		expect(await readServedCampaign(db, 'winter-coat-drive', Date.now())).toBeNull();

		const on = await post(pageId, 'page-published', { published: 'on' });

		expect(on.status).toBe(200);
		expect(await on.json()).toEqual({ published: true });
		expect(await readServedCampaign(db, 'winter-coat-drive', Date.now())).not.toBeNull();
		expect(await (await open(pageId)).json()).toMatchObject({
			status: { state: 'live', published: true, deletable: false }
		});

		const off = await post(pageId, 'page-published', { published: 'off' });

		expect(off.status).toBe(200);
		expect(await off.json()).toEqual({ published: false });
		expect(await readServedCampaign(db, 'winter-coat-drive', Date.now())).toBeNull();
		expect(await (await open(pageId)).json()).toMatchObject({
			status: { state: 'unpublished', published: false, endable: true, deletable: false }
		});
	});

	it('refuses a press drawn before the campaign was last saved, moving nothing', async () => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'live');
		const drawn = await version(pageId);
		await post(pageId, 'campaign-media', {
			hero_image_id: '',
			share_message: '',
			story: story('Saved since.')
		});

		const refused = await post(pageId, 'page-published', { published: 'off' }, drawn);

		expect(refused.status).toBe(409);
		expect((await stored(pageId)).published).toBe(true);
	});

	it('takes the Donation page for no campaign, and leaves it public', async () => {
		const pageId = await insertPage(db, 'donation_page');

		expect((await post(pageId, 'page-published', { published: 'off' })).status).toBe(404);
		expect((await stored(pageId)).published).toBe(true);
	});
});

describe('End campaign and Delete campaign', () => {
	it('ends a live campaign now, keeping its address and what it says', async () => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'live');
		const before = await stored(pageId);
		const pressed = Date.now();

		const ended = await post(pageId, 'page-end', { time_zone: 'America/New_York' });

		expect(ended.status).toBe(200);
		expect(await ended.json()).toEqual({ finished: 'page-end' });
		const after = await stored(pageId);
		expect(after).toMatchObject({ published: true, slug: 'winter-coat-drive' });
		const { endsAt, endsZone, ...kept } = JSON.parse(after.content);
		expect(kept).toEqual(JSON.parse(before.content));
		expect(endsAt).toBeGreaterThanOrEqual(pressed);
		expect(endsAt).toBeLessThanOrEqual(Date.now());
		expect(endsZone).toBe('America/New_York');
		expect(await (await open(pageId)).json()).toMatchObject({
			status: { state: 'ended', endable: false }
		});
	});

	it('is undone by clearing the end date in Settings', async () => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'live');
		await post(pageId, 'page-end', {});

		const cleared = await post(pageId, 'campaign-end', { end_date: '', time_zone: '' });

		expect(cleared.status).toBe(200);
		expect(await (await open(pageId)).json()).toMatchObject({
			status: { state: 'live', endable: true }
		});
	});

	it('deletes a campaign never published with the settings row it owns, and goes to the list', async () => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'never_published');
		const { formId } = await stored(pageId);

		const deleted = await post(pageId, 'page-delete', {});

		expect(deleted.status).toBe(303);
		expect(deleted.headers.get('Location')).toBe('/admin/campaigns');
		expect(await db.select().from(page).where(eq(page.id, pageId))).toEqual([]);
		expect(await db.select().from(formTable).where(eq(formTable.id, formId))).toEqual([]);
	});

	it('has the list Delete lands on say so, once', async () => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'never_published');
		const deleted = await post(pageId, 'page-delete', {});
		const carried = deleted.headers.getSetCookie().map((cookie) => cookie.split(';', 1)[0]);

		const landed = await requestList(
			new Request(`${ORIGIN}${deleted.headers.get('Location')}`, {
				headers: { cookie: [session, ...carried].join('; ') }
			}),
			{ env: bindings }
		);

		expect(await landed.json()).toMatchObject({ landed: { deleted: true } });
		expect(landed.headers.getSetCookie().join()).toMatch(/admin_saved=;.*Max-Age=0/);
	});

	it.each([
		['page-delete', 'live', 'has been published'],
		['page-delete', 'unpublished', 'has been published'],
		['page-delete', 'ended', 'has been published'],
		['page-end', 'never_published', 'was never published'],
		['page-end', 'ended', 'has ended already']
	] as const)('refuses %s on a campaign that is %s, keeping it', async (press, state, why) => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', state);
		const before = await stored(pageId);

		const refused = await post(pageId, press, { time_zone: 'UTC' });

		expect(refused.status).toBe(409);
		expect(await refusedUnder(refused, '')).toEqual([expect.stringContaining(why)]);
		expect(await stored(pageId)).toEqual(before);
	});

	it.each([
		['page-end', 'live'],
		['page-delete', 'never_published']
	] as const)('refuses %s drawn before the campaign was last saved', async (press, state) => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', state);
		const drawn = await version(pageId);
		await post(pageId, 'campaign-media', {
			hero_image_id: '',
			share_message: '',
			story: story('Saved since.')
		});

		const refused = await post(pageId, press, { time_zone: 'UTC' }, drawn);

		expect(refused.status).toBe(409);
		expect(await refusedUnder(refused, '')).toEqual([expect.stringContaining('Reload')]);
		expect(await (await open(pageId)).json()).toMatchObject({ status: { state } });
	});

	it.each([['page-end'], ['page-delete']])(
		'takes the Donation page for no campaign at %s, and leaves it as it was',
		async (press) => {
			const pageId = await insertPage(db, 'donation_page');
			const before = await stored(pageId);

			expect((await post(pageId, press, { time_zone: 'UTC' })).status).toBe(404);
			expect(await stored(pageId)).toEqual(before);
		}
	);
});

describe('the QR code', () => {
	const qrOf = async (pageId: string) =>
		((await (await open(pageId)).json()) as { qr: unknown }).qr;

	it.each(['live', 'ended'] as const)(
		'is for the campaign’s own address, its file named for it, while it is %s',
		async (state) => {
			const pageId = await campaign('Winter Coat Drive 2026!', 'coats', state);

			expect(await qrOf(pageId)).toEqual({
				address: `${ORIGIN}/coats`,
				fileId: 'winter-coat-drive-2026',
				logo: null
			});
		}
	);

	it('carries the organization’s logo', async () => {
		const id = await putLogo(
			db,
			{ contentType: 'image/png', width: 100, height: 100 },
			pngHeader(100, 100)
		);
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'live');

		expect(await qrOf(pageId)).toMatchObject({ logo: imageSrc(id) });
	});

	it.each(['never_published', 'unpublished'] as const)(
		'is not offered while the campaign is %s, whose address answers nobody',
		async (state) => {
			expect(
				await qrOf(await campaign('Winter coat drive', 'winter-coat-drive', state))
			).toBeNull();
		}
	);

	it('names the file for the address where the name has no Latin letter', async () => {
		const pageId = await campaign('冬のコート', 'fuyu', 'live');

		expect(await qrOf(pageId)).toMatchObject({ fileId: 'fuyu' });
	});

	it('is for the pinned address over the one the page was opened on, as the page’s link is', async () => {
		bindings = { ...bindings, BETTER_AUTH_URL: 'https://donate.example.org' };
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'live');

		expect(await (await open(pageId)).json()).toMatchObject({
			host: 'donate.example.org/',
			origin: 'https://donate.example.org',
			qr: { address: 'https://donate.example.org/winter-coat-drive' }
		});
	});
});

describe('the Videos card', () => {
	const RENT = 'dQw4w9WgXcQ';
	const FOOD = '9bZkp7q19f0';

	// the card's refusals and races are ./_app.admin.donation-page.videos.db.spec.ts's. no case here
	// reaches YouTube.
	beforeEach(() => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: string | URL | Request) =>
				new URL(String(input)).pathname === '/oembed'
					? Response.json({ title: 'A video' })
					: new Response(new Uint8Array(jpegHeader(1280, 720)))
			)
		);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	const add = (pageId: string, videoId: string) =>
		post(pageId, 'page-video-add', { video_link: `https://youtu.be/${videoId}` });

	/** the videos donors are served with the campaign at `slug`. */
	const served = async (slug: string) => {
		const row = await readServedCampaign(db, slug, Date.now());
		const { videos = [] } = JSON.parse(row?.content ?? '{}') as Pick<Page, 'videos'>;
		return videos;
	};

	it('adds, moves and removes the campaign’s own videos, on its page at once', async () => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'live');
		const homePage = await insertPage(db, 'donation_page');
		const before = await stored(homePage);

		expect((await add(pageId, RENT)).status).toBe(200);
		expect((await add(pageId, FOOD)).status).toBe(200);
		expect(await served('winter-coat-drive')).toMatchObject([{ videoId: RENT }, { videoId: FOOD }]);

		await post(pageId, 'page-video-move', { video_id: FOOD, direction: 'up' });
		expect(await served('winter-coat-drive')).toMatchObject([{ videoId: FOOD }, { videoId: RENT }]);
		expect(await (await open(pageId)).json()).toMatchObject({
			seeds: { videos: { videos: [{ videoId: FOOD }, { videoId: RENT }], count: 2, cap: 6 } }
		});

		await post(pageId, 'page-video-remove', { video_id: FOOD });
		expect(await served('winter-coat-drive')).toMatchObject([{ videoId: RENT }]);
		expect(await stored(homePage)).toEqual(before);
	});

	it('keeps them through the campaign’s end', async () => {
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'live');
		await add(pageId, RENT);

		await post(pageId, 'page-end', { time_zone: 'UTC' });

		expect(await (await open(pageId)).json()).toMatchObject({
			status: { state: 'ended' },
			seeds: { videos: { videos: [{ videoId: RENT }] } }
		});
	});
});

describe('content the page rule refuses', () => {
	/** `pageId`'s content holding a key the rule no longer knows, as a narrowed rule reads it. */
	async function unreadable(pageId: string) {
		const content = JSON.parse((await stored(pageId)).content);
		await db
			.update(page)
			.set({ content: JSON.stringify({ ...content, blocks: [] }) })
			.where(eq(page.id, pageId));
	}

	it('opens the page saying so, and still closes it to donors', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'live');
		await unreadable(pageId);

		const response = await open(pageId);

		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			unreadable: true,
			name: 'Winter coat drive',
			status: { state: 'live', address: '/winter-coat-drive' }
		});

		expect((await post(pageId, 'page-published', { published: 'off' })).status).toBe(200);
		expect(await readServedCampaign(db, 'winter-coat-drive', Date.now())).toBeNull();
	});

	it('is still deleted where the campaign was never published', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const pageId = await campaign('Winter coat drive', 'winter-coat-drive', 'never_published');
		await unreadable(pageId);
		expect(await (await open(pageId)).json()).toMatchObject({
			unreadable: true,
			status: { deletable: true }
		});

		const deleted = await post(pageId, 'page-delete', {});

		expect(deleted.status).toBe(303);
		expect(await db.select().from(page).where(eq(page.id, pageId))).toEqual([]);
	});
});
