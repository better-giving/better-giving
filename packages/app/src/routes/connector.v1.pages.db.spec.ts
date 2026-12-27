import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { page } from '$lib/server/db/schema';
import { readServedCampaign } from '$lib/server/pages/campaign';
import { ensureDonationPage } from '$lib/server/pages/donation-page';
import { connectorHarness, ORIGIN, under } from '../connector-routes.testing';
import * as unserved from './connector.v1.$';
import * as blocksCatalog from './connector.v1.blocks.catalog';
import * as campaignBlocks from './connector.v1.campaigns.$id.blocks';
import * as donationBlocks from './connector.v1.donation-page.blocks';
import * as catalog from './connector.v1.content.catalog';
import * as campaign from './connector.v1.campaigns.$id._index';
import * as campaignContent from './connector.v1.campaigns.$id.content';
import * as end from './connector.v1.campaigns.$id.end';
import * as publish from './connector.v1.campaigns.$id.publish';
import * as campaigns from './connector.v1.campaigns._index';
import * as donationPage from './connector.v1.donation-page._index';
import * as donationContent from './connector.v1.donation-page.content';
import * as donationReset from './connector.v1.donation-page.reset';
import * as hello from './connector.v1.hello';

// the page actions of `/connector/v1`: Publish and End on a campaign, an edit to a published one, the donation page's read,
// content and Reset, and the content catalog a chat writes content from.

const h = connectorHarness(() => ({
	campaigns: under('campaigns', campaigns),
	campaign: under('campaigns/:id', campaign),
	campaignContent: under('campaigns/:id/content', campaignContent),
	publish: under('campaigns/:id/publish', publish),
	end: under('campaigns/:id/end', end),
	donationPage: under('donation-page', donationPage),
	donationContent: under('donation-page/content', donationContent),
	donationReset: under('donation-page/reset', donationReset),
	catalog: under('content/catalog', catalog),
	hello: under('hello', hello),
	campaignBlocks: under('campaigns/:id/blocks', campaignBlocks),
	donationBlocks: under('donation-page/blocks', donationBlocks),
	blocksCatalog: under('blocks/catalog', blocksCatalog),
	unserved: under('*', unserved)
}));
const { call, connect } = h;

const MISSING = '019fb300-0000-7000-8000-000000000999';

async function made(key: string, title = 'Winter coats'): Promise<string> {
	const response = await call('campaigns', '/campaigns', { method: 'POST', key, body: { title } });
	return ((await response.json()) as { id: string }).id;
}

/** the Published switch put on or off, as a chat puts it. */
const publishAs = (key: string, id: string, body: unknown) =>
	call('publish', `/campaigns/${id}/publish`, { method: 'POST', key, body });

const served = (slug: string) => readServedCampaign(h.db, slug, Date.now());

describe('campaigns.publish', () => {
	it('opens a campaign to donors at its address, and closes it again', async () => {
		const key = await connect();
		const id = await made(key);
		expect(await served('winter-coats')).toBeNull();

		const on = await publishAs(key, id, { published: true });

		expect(on.status).toBe(200);
		expect(await on.json()).toMatchObject({
			id,
			status: 'published',
			public_url: `${ORIGIN}/winter-coats`
		});
		expect(await served('winter-coats')).not.toBeNull();

		const off = await publishAs(key, id, { published: false });

		expect(off.status).toBe(200);
		expect(await off.json()).toMatchObject({
			id,
			status: 'draft',
			slug: 'winter-coats',
			public_url: null
		});
		expect(await served('winter-coats')).toBeNull();
	});

	it('answers a campaign already so as it stands', async () => {
		const key = await connect();
		const id = await made(key);
		await publishAs(key, id, { published: true });

		const again = await publishAs(key, id, { published: true });

		expect(again.status).toBe(200);
		expect(await again.json()).toMatchObject({ status: 'published' });
	});

	it.each([
		['no body', undefined, 'published'],
		['an empty body', {}, 'published'],
		['published as a string', { published: 'true' }, 'published'],
		['a second key', { published: true, gifts_go_to: null }, 'gifts_go_to']
	])('refuses %s, naming what it takes, and publishes nothing', async (_, body, path) => {
		const key = await connect();
		const id = await made(key);

		const response = await publishAs(key, id, body);

		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({ code: 'invalid', errors: [{ path }] });
		expect(await served('winter-coats')).toBeNull();
	});

	it('answers a campaign that is not there as not_found', async () => {
		const key = await connect();

		const response = await publishAs(key, MISSING, { published: true });

		expect(response.status).toBe(404);
		expect(await response.json()).toMatchObject({ code: 'not_found' });
	});
});

describe('an edit to a published campaign', () => {
	it('is what donors see at once', async () => {
		const key = await connect();
		const id = await made(key);
		await publishAs(key, id, { published: true });

		const edited = await call('campaignContent', `/campaigns/${id}/content`, {
			method: 'PATCH',
			key,
			body: { heading: 'A coat for every child' }
		});

		expect(edited.status).toBe(200);
		expect((await served('winter-coats'))?.content).toContain('A coat for every child');
	});
});

describe('campaigns.end', () => {
	it('ends a published campaign, which keeps its address', async () => {
		const key = await connect();
		const id = await made(key);
		await publishAs(key, id, { published: true });

		const response = await call('end', `/campaigns/${id}/end`, { method: 'POST', key });

		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			id,
			status: 'ended',
			public_url: `${ORIGIN}/winter-coats`
		});
		expect(await served('winter-coats')).toMatchObject({ ended: true });
	});

	it('ends an unpublished campaign, which stays closed to donors', async () => {
		const key = await connect();
		const id = await made(key);
		await publishAs(key, id, { published: true });
		await publishAs(key, id, { published: false });

		const response = await call('end', `/campaigns/${id}/end`, { method: 'POST', key });

		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ id, status: 'draft', public_url: null });
		const [row] = await h.db.select().from(page).where(eq(page.id, id));
		expect(JSON.parse(row?.content ?? '{}').endsAt).toBeLessThanOrEqual(Date.now());
		expect(await served('winter-coats')).toBeNull();
	});

	it('refuses a campaign that has ended already', async () => {
		const key = await connect();
		const id = await made(key);
		await publishAs(key, id, { published: true });
		await call('end', `/campaigns/${id}/end`, { method: 'POST', key });

		const again = await call('end', `/campaigns/${id}/end`, { method: 'POST', key });

		expect(again.status).toBe(422);
		expect(await again.json()).toMatchObject({ code: 'invalid' });
	});

	it('refuses a campaign never published', async () => {
		const key = await connect();
		const id = await made(key);

		const response = await call('end', `/campaigns/${id}/end`, { method: 'POST', key });

		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({ code: 'invalid' });
	});
});

describe('the donation page', () => {
	it('is not_found until the dashboard has opened it once, and the connector makes none', async () => {
		const key = await connect();

		const response = await call('donationPage', '/donation-page', { key });

		expect(response.status).toBe(404);
		const problem = (await response.json()) as { code: string; detail: string };
		expect(problem.code).toBe('not_found');
		expect(problem.detail).toContain('dashboard');
		expect(await h.db.select().from(page)).toEqual([]);
	});

	it('reads the live donation page at / as its heading, with no blocks and no share buttons', async () => {
		const key = await connect();
		await ensureDonationPage(h.db);

		const response = await call('donationPage', '/donation-page', { key });

		expect(response.status).toBe(200);
		const read = (await response.json()) as Record<string, unknown>;
		expect(read).toMatchObject({
			status: 'published',
			public_url: `${ORIGIN}/`,
			sharing: { message: null },
			content: { heading: expect.any(String) },
			updated_at: expect.any(String)
		});
		expect(Object.keys(read.content as object)).toEqual(['heading']);
		for (const gone of ['blocks', 'slug', 'goal', 'layout']) expect(read).not.toHaveProperty(gone);
	});

	it('takes a new heading at once, and Reset puts the default back', async () => {
		const key = await connect();
		await ensureDonationPage(h.db);
		type Read = { content: { heading: string } };
		const read = async () =>
			(await (await call('donationPage', '/donation-page', { key })).json()) as Read;
		const first = await read();

		const edited = await call('donationContent', '/donation-page/content', {
			method: 'PATCH',
			key,
			body: { heading: 'Give to the Riverbank' }
		});

		expect(edited.status).toBe(200);
		expect(((await edited.json()) as Read).content.heading).toBe('Give to the Riverbank');
		const [row] = await h.db.select().from(page).where(eq(page.type, 'donation_page'));
		expect(row?.content).toContain('Give to the Riverbank');

		const reset = await call('donationReset', '/donation-page/reset', {
			method: 'POST',
			key,
			body: { confirm: true }
		});

		expect(reset.status).toBe(200);
		expect(((await reset.json()) as Read).content).toEqual(first.content);
		expect(await read()).toMatchObject({ content: first.content });
	});

	it.each([
		['no body', undefined],
		['confirm false', { confirm: false }],
		['confirm as the string "true"', { confirm: 'true' }]
	] as const)(
		'refuses a Reset with %s, asking the operator first, and changes nothing',
		async (_, body) => {
			const key = await connect();
			await ensureDonationPage(h.db);
			await call('donationContent', '/donation-page/content', {
				method: 'PATCH',
				key,
				body: { heading: 'Edited' }
			});
			const [before] = await h.db.select().from(page).where(eq(page.type, 'donation_page'));

			const response = await call('donationReset', '/donation-page/reset', {
				method: 'POST',
				key,
				body
			});

			expect(response.status).toBe(422);
			const problem = (await response.json()) as {
				code: string;
				detail: string;
				errors: { path: string }[];
			};
			expect(problem).toMatchObject({ code: 'invalid', errors: [{ path: 'confirm' }] });
			expect(problem.detail).toContain('ask the operator');
			const [after] = await h.db.select().from(page).where(eq(page.type, 'donation_page'));
			expect(after?.content).toBe(before?.content);
			expect(after?.updatedAt).toEqual(before?.updatedAt);
		}
	);

	it('refuses a Reset whose body is not a JSON object', async () => {
		const key = await connect();
		await ensureDonationPage(h.db);

		const response = await call('donationReset', '/donation-page/reset', {
			method: 'POST',
			key,
			body: 'confirm'
		});

		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({ code: 'invalid', errors: [{ path: '' }] });
	});

	it.each([
		['lede', { lede: 'A sentence' }],
		['story', { story: { type: 'doc', content: [] } }],
		['layout', { layout: 'feature' }],
		['blocks', { blocks: [] }]
	] as const)(
		'refuses %s on the donation page, where only the heading is written',
		async (name, body) => {
			const key = await connect();
			await ensureDonationPage(h.db);
			const [before] = await h.db.select().from(page).where(eq(page.type, 'donation_page'));

			const response = await call('donationContent', '/donation-page/content', {
				method: 'PATCH',
				key,
				body: { heading: 'Edited', ...body }
			});

			expect(response.status).toBe(422);
			expect(await response.json()).toMatchObject({
				code: 'invalid',
				detail: expect.stringContaining('heading'),
				errors: [{ path: name }]
			});
			const [after] = await h.db.select().from(page).where(eq(page.type, 'donation_page'));
			expect(after?.content).toBe(before?.content);
		}
	);

	it.each([
		['donationContent', '/donation-page/content', 'PATCH', { heading: 'Hi' }],
		['donationReset', '/donation-page/reset', 'POST', { confirm: true }]
	] as const)(
		'answers %s not_found before the dashboard opens it',
		async (route, path, method, body) => {
			const key = await connect();

			const response = await call(route, path, { method, key, body });

			expect(response.status).toBe(404);
			expect(await response.json()).toMatchObject({ code: 'not_found' });
			expect(await h.db.select().from(page)).toEqual([]);
		}
	);
});

describe('content.catalog', () => {
	it('describes every content key with the JSON Schema of its value, and how the layout is picked', async () => {
		const key = await connect();

		const response = await call('catalog', '/content/catalog', { key });

		expect(response.status).toBe(200);
		const body = (await response.json()) as {
			content: { key: string; description: string; schema: Record<string, unknown> }[];
			layout: { description: string; story_threshold: number; feature_extras: number };
		};
		expect(body.content.map((c) => c.key)).toEqual([
			'heading',
			'lede',
			'story',
			'hero',
			'photos',
			'tiers',
			'faq'
		]);
		for (const entry of body.content) expect(entry.description).not.toBe('');
		expect(body.content.find((c) => c.key === 'tiers')?.schema).toMatchObject({
			type: 'array',
			maxItems: 6,
			items: { properties: { amountMinor: expect.any(Object), buys: expect.any(Object) } }
		});
		expect(body.content.find((c) => c.key === 'hero')?.schema).toMatchObject({
			type: 'object',
			properties: { imageId: expect.any(Object), alt: expect.any(Object) }
		});
		expect(body.layout).toMatchObject({ story_threshold: 320, feature_extras: 4 });
		expect(body.layout.description).toContain('never set');
		expect(body).not.toHaveProperty('blocks');
	});
});

describe('what this release serves', () => {
	it('lists the page actions in hello, and no unpublish', async () => {
		const { actions } = (await (await call('hello', '/hello')).json()) as { actions: string[] };

		expect(actions).toEqual(
			expect.arrayContaining([
				'campaigns.publish',
				'campaigns.end',
				'donation_page.get',
				'donation_page.update_content',
				'donation_page.reset',
				'content.catalog'
			])
		);
		expect(actions).not.toContain('campaigns.unpublish');
		expect(actions).not.toContain('donation_page.update_blocks');
		expect(actions).not.toContain('blocks.catalog');
	});

	it('answers an unpublish as unknown_action, since Publish takes both', async () => {
		const key = await connect();
		const id = await made(key);

		const response = await call('unserved', `/campaigns/${id}/unpublish`, { method: 'POST', key });

		expect(response.status).toBe(404);
		expect(await response.json()).toMatchObject({ code: 'unknown_action' });
	});

	it.each([
		['campaignBlocks', `/campaigns/${MISSING}/blocks`, 'PATCH', 'campaigns.update_content'],
		['donationBlocks', '/donation-page/blocks', 'PATCH', 'donation_page.update_content'],
		['blocksCatalog', '/blocks/catalog', 'GET', 'content.catalog']
	] as const)(
		'answers the retired %s action as replaced, naming the action that took its place',
		async (name, path, method, replacement) => {
			const key = await connect();

			const response = await call(name, path, {
				method,
				key,
				...(method === 'PATCH' ? { body: { blocks: [] } } : {})
			});

			expect(response.status).toBe(422);
			const problem = (await response.json()) as { code: string; detail: string };
			expect(problem.code).toBe('replaced');
			expect(problem.detail).toContain(replacement);
			expect(problem.detail).toContain('picks its layout from its content');
		}
	);
});
