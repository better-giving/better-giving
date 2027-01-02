import { eq } from 'drizzle-orm';
import { CLIENT_IP_HEADER } from '$lib/server/runtime/client-ip';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RESUME_FORM_PARAM } from '@better-giving/form/embed/resume';
import {
	createStaticHandler,
	type LoaderFunction,
	type MiddlewareFunction,
	type ShouldRevalidateFunctionArgs
} from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_FORM } from '$lib/donate/copy';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import { NEW_FORM } from '$lib/forms/new-form';
import { defaultCampaign } from '$lib/page/defaults';
import { createDb } from '$lib/server/db/client';
import { page, program } from '$lib/server/db/schema';
import { edgeCache } from '$lib/server/edge-cache.testing';
import { parseFormInput } from '$lib/server/forms/form-input';
import { ownedFormInsert } from '$lib/server/forms/queries';
import { createCampaign } from '$lib/server/pages/campaign';
import { expectRecordedAsAForm } from '$lib/server/pages/owned-settings-gift.testing';
import { donationPageShowing, endAsItStands } from '$lib/server/pages/page-row.testing';
import { giftFormReserve } from '$lib/server/pages/reserve';
import { gift } from '$lib/server/pages/settled-gifts.testing';
import { writeOrgRow } from '$lib/server/org/org-row.testing';
import { saveProfile } from '$lib/server/org/profile.testing';
import { setSupporterFundraisersEnabled } from '$lib/server/org/queries';
import { putLogo } from '$lib/server/org/logo.testing';
import { ORIGIN, PASSWORD, signIn } from '../program-routes.testing';
import { requestContext } from '../request-context';
import { mountRoutes, queryDocument } from '../route-request.testing';
import { finishSetup } from '../webhook-routes.testing';
import type { Route } from './+types/$slug';
import * as campaignPage from './$slug';
import * as layout from './_app';
import * as editor from './_app.admin.campaigns.$pageId';
import * as surface from './api.v1';
import * as servedConfig from './api.v1.forms.$id.config';
import * as gifts from './api.v1.forms.$id.donations';
import { client, stmt } from '$lib/server/db/database.testing';
import { createDeferredWork } from '$lib/server/runtime/deferred';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';

/** the deploy-time values a request reads, with none set and the spec limiters. */
const env = readEnv({}, specRateLimiters());

// a campaign at its own address, against a real database.
//
// a db spec for the reason ./_index.db.spec.ts gives: every answer is decided from rows,
// and the loader runs through react router's own matcher so a refusal's status is the framework's.

/** this deployment's own origin, which every request in this file is made to. */
const OWN = 'https://give.example.workers.dev';

/** a deployment whose Stripe pair is set and agrees, so the env is never what refuses. */
const STRIPE = {
	STRIPE_SECRET_KEY: 'sk_test_abc',
	STRIPE_PUBLISHABLE_KEY: 'pk_test_abc',
	STRIPE_WEBHOOK_SECRET: 'whsec_abc'
};

const SLUG = 'winter-coat-drive';

const db = createDb(client);

beforeEach(async () => {
	// children first — every FK in this schema is `NO ACTION`, and the gift below names a form.
	await client.batch([
		stmt('delete from ledger_entry'),
		stmt('delete from entry_group'),
		stmt('delete from line_item'),
		stmt('delete from payment'),
		stmt('delete from gift_match'),
		stmt('delete from donation'),
		stmt('delete from page'),
		stmt('delete from form'),
		stmt('delete from supporter_campaign_settings'),
		stmt('delete from org_profile')
	]);
	await writeOrgRow(client, { tax_id: '12-3456789' });
	// the served cadences, warmed so the loader never sends the fixture key to Stripe
	// ($lib/server/forms/cadence-cache.ts).
	await edgeCache().put(
		new Request(`${OWN}/__recurring-cadences`),
		new Response(JSON.stringify(['one_time', 'yearly']), {
			headers: { 'content-type': 'application/json', 'cache-control': 'max-age=300' }
		})
	);
});

/** the spec env with the Stripe pair set. */
const stripeEnv = { ...env, ...STRIPE } as Env;

type Campaign = {
	readonly name?: string;
	readonly slug?: string | null;
	readonly state?: 'never_published' | 'live' | 'unpublished' | 'ended';
	readonly content?: unknown;
};

/** a campaign and the live settings row it owns, in `state`; its owned form's id. */
async function campaign({
	name = 'Winter coat drive',
	slug = SLUG,
	state = 'live',
	content = defaultCampaign()
}: Campaign = {}): Promise<string> {
	const published = state === 'live' || state === 'ended';
	const settings = parseFormInput({ ...NEW_FORM, name, status: published ? 'live' : 'draft' });
	if (!settings.ok)
		throw new Error(`the fixture settings did not parse: ${JSON.stringify(settings)}`);
	const owned = ownedFormInsert(db, settings.value);
	await db.batch([
		owned.statement,
		db.insert(page).values({
			type: 'campaign',
			name,
			slug,
			formId: owned.id,
			content: JSON.stringify(
				state === 'ended' ? { ...(content as object), endsAt: 1, endsZone: 'UTC' } : content
			),
			published,
			firstPublishedAt: state === 'never_published' ? null : new Date()
		})
	]);
	return owned.id;
}

const ROUTE_ID = 'campaign';
const handler = createStaticHandler([
	{
		id: ROUTE_ID,
		path: ':slug',
		middleware: campaignPage.middleware as unknown as MiddlewareFunction[],
		loader: campaignPage.loader as unknown as LoaderFunction
	}
]);

type LoaderData = Route.ComponentProps['loaderData'];

async function visit(
	address = `/${SLUG}`,
	on: Env = stripeEnv,
	headers: Record<string, string> = {}
): Promise<{ status: number; data: LoaderData; headers: Headers }> {
	const answered = await queryDocument(
		handler,
		new Request(`${OWN}${address}`, { headers }),
		requestContext({ env: on, deferred: createDeferredWork(), client })
	);
	return {
		status: answered.statusCode,
		data: answered.loaderData[ROUTE_ID] as LoaderData,
		headers: answered.loaderHeaders[ROUTE_ID] ?? new Headers()
	};
}

/** the page's own tree, from what the loader handed it; the cast is the props react router adds. */
function markup(loaderData: LoaderData): string {
	return renderToStaticMarkup(
		createElement(campaignPage.default, { loaderData } as unknown as Route.ComponentProps)
	);
}

/** one area of the page, from its opening tag to the next area's, by the name the renderer stamps on it. */
function area(html: string, name: string): string {
	const start = html.indexOf(`data-area="${name}"`);
	if (start === -1) return '';
	const next = html.indexOf('data-area=', start + 1);
	return html.slice(start, next === -1 ? undefined : next);
}

describe('a published campaign at its address', () => {
	it('draws its title around one donation box, against its own settings row', async () => {
		const formId = await campaign();

		const answered = await visit();
		expect(answered.status).toBe(200);
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view.config.formId).toBe(formId);
		const html = markup(answered.data);
		expect(area(html, 'title')).toContain('Winter coat drive');
		expect(html.match(/data-area="box"/g)).toHaveLength(1);
		expect(answered.data.view.sharing.url).toBe(`${OWN}/${SLUG}`);
	});

	it('reserves the box for the first step its served config draws, at every card width', async () => {
		await campaign();

		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		const { config, reserve } = answered.data.view;
		expect(reserve).toEqual(giftFormReserve(config));
		expect(reserve.steps.length).toBeGreaterThan(1);
		const box = area(markup(answered.data), 'box');
		for (const { from } of reserve.steps.slice(1))
			expect(box).toContain(`@container gift-form (min-width: ${from}px) { [data-gift-form="`);
		for (const { height } of reserve.steps) expect(box).toContain(`--donate-reserve: ${height}px;`);
	});

	it('is handed no profile head: that is the Donation page’s', async () => {
		await campaign();

		const answered = await visit();

		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.profile).toBeNull();
	});

	it('draws the card that starts a fundraiser while the setting is on, and none once it is off', async () => {
		await campaign();
		await saveProfile(db);
		const entryCard = async () => {
			const answered = await visit();
			if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
			return answered.data.view.fundraiserEntry;
		};

		expect(await entryCard()).toBe(true);
		expect(await setSupporterFundraisersEnabled(db, false)).toBe('saved');
		expect(await entryCard()).toBe(false);
	});

	it('names the campaign in the tab', async () => {
		await campaign();
		const answered = await visit();
		expect(campaignPage.meta({ loaderData: answered.data } as unknown as Route.MetaArgs)).toEqual([
			{ title: 'Winter coat drive' }
		]);
	});

	it('names its cover photo, by id, as its share image', async () => {
		const photo = '0192a4c1-0000-7000-8000-000000000001';
		await campaign({ content: { ...defaultCampaign(), hero: { imageId: photo, alt: null } } });
		const answered = await visit();
		expect(campaignPage.meta({ loaderData: answered.data } as unknown as Route.MetaArgs)).toEqual([
			{ title: 'Winter coat drive' },
			{ property: 'og:image', content: `${OWN}/image/${photo}` }
		]);
	});

	it('names no share image without a cover photo, a photo beside the story included', async () => {
		const photo = '0192a4c1-0000-7000-8000-000000000001';
		await campaign({
			content: { ...defaultCampaign(), photos: [{ imageId: photo, alt: null }] }
		});
		const answered = await visit();
		expect(campaignPage.meta({ loaderData: answered.data } as unknown as Route.MetaArgs)).toEqual([
			{ title: 'Winter coat drive' }
		]);
	});

	it('takes a gift that records against its owned row, as a gift through a form', async () => {
		await campaign();
		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		await expectRecordedAsAForm(db, answered.data.view.config.formId);
	});
});

/** the brand colour the page root sets, read off the drawn page as the browser receives it. */
function brandColour(html: string): string | null {
	const root = /<div[^>]*data-donate-root[^>]*>/.exec(html)?.[0];
	if (root === undefined) throw new Error('the page drew no root');
	return /--donate-primary:([^;"]*)/.exec(root)?.[1] ?? null;
}

describe('the organisation’s mission and vision on a published campaign', () => {
	// About us closes the feature layout, which four impact tiers draw.
	const withAboutUs = {
		...defaultCampaign(),
		tiers: [1, 2, 3, 4].map((each) => ({ amountMinor: each * 1000, buys: `gift ${each}` }))
	};

	it('are the Home page’s, drawn in About us', async () => {
		await campaign({ content: withAboutUs });
		await donationPageShowing(db, {
			mission: 'Warm coats for every child.',
			vision: 'A warm town.'
		});

		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view.org).toMatchObject({
			mission: 'Warm coats for every child.',
			vision: 'A warm town.'
		});
		const about = area(markup(answered.data), 'about');
		expect(about).toContain('Warm coats for every child.');
		expect(about).toContain('A warm town.');
	});

	it('draw no About us where no Donation page has been made', async () => {
		await campaign({ content: withAboutUs });

		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view.org).toMatchObject({ mission: null, vision: null });
		expect(area(markup(answered.data), 'about')).toBe('');
	});
});

describe('the colour a campaign page is drawn in', () => {
	it('is the profile’s brand colour on a published campaign, none where the profile sets none', async () => {
		await campaign();
		expect(brandColour(markup((await visit()).data))).toBeNull();

		await saveProfile(db, { brand_colour: '#1d6b4f' });

		expect(brandColour(markup((await visit()).data))).toBe('#1d6b4f');
	});

	it('is the profile’s brand colour on the ended screen too', async () => {
		await endedCampaign();

		await saveProfile(db, { brand_colour: '#1d6b4f' });

		expect(brandColour(markup((await visit()).data))).toBe('#1d6b4f');
	});
});

/** the site nav the page opens with. */
function masthead(html: string): string {
	const [mast] = /<header class="ds-site-nav[ "][\s\S]*?<\/header>/.exec(html) ?? [];
	if (mast === undefined) throw new Error('the page draws no site nav');
	return mast;
}

/** the compact site footer the page closes on. */
function siteFooter(html: string): string {
	return /<footer class="ds-site-footer-compact"[\s\S]*?<\/footer>/.exec(html)?.[0] ?? '';
}

describe('the organisation’s logo atop a published campaign', () => {
	it('stands atop the page by its id, at its stored size, once one is set', async () => {
		await campaign();
		const id = await putLogo(db, { contentType: 'image/png', width: 200, height: 200 });

		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view.logo).toEqual({ imageId: id, width: 200, height: 200 });
		const mast = masthead(markup(answered.data));
		expect(mast).toContain(`src="/image/${id}"`);
		expect(mast).toContain('width="200"');
		expect(mast).toContain('Hope Foundation');
	});

	it('is not drawn where none is set', async () => {
		await campaign();
		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view.logo).toBeNull();
		expect(masthead(markup(answered.data))).not.toContain('<img');
	});
});

describe('a published campaign with a goal', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it('draws its goal bar with what has settled through it, against the goal, to the day chosen', async () => {
		clockAt(Date.parse('2026-12-01T12:00:00Z'));
		const owned = await campaign({
			content: {
				...defaultCampaign(),
				goalMinor: 500_000,
				// the end of 31 December in los angeles, on PST by then, UTC-8
				endsAt: Date.parse('2027-01-01T08:00:00Z') - 1,
				endsZone: 'America/Los_Angeles'
			}
		});
		await gift(db, owned, 12_500);
		await gift(db, owned, 40_000, false);
		clockAt(Date.parse('2026-12-01T00:00:00Z'));

		const answered = await visit();

		const bar = area(markup(answered.data), 'goal').replace(/<[^>]+>/g, '');
		expect(bar).toContain('$125 raised of $5,000');
		expect(bar).toContain('Ends December 31');
	});

	it('draws a smart goal as any other, at the step its gifts have reached', async () => {
		const owned = await campaign({ content: { ...defaultCampaign(), goalSmart: true } });
		await gift(db, owned, 12_500);

		const bar = area(markup((await visit()).data), 'goal').replace(/<[^>]+>/g, '');

		expect(bar).toContain('$125 raised of $200 goal');
	});
});

describe('a published campaign the read rule refuses', () => {
	it.each([
		{ why: 'missing its shape', content: {} },
		{
			why: 'naming a key it does not know',
			content: { ...defaultCampaign(), blocks: [] }
		}
	])('draws its own donation box alone when $why, and logs it', async ({ content }) => {
		const formId = await campaign({ content });
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});

		const answered = await visit();
		expect(answered.status).toBe(200);
		if (answered.data.kind !== 'plain') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.config.formId).toBe(formId);
		expect(answered.data.reserve).toEqual(giftFormReserve(answered.data.config));
		const html = markup(answered.data);
		expect(html).toContain('<div data-gift-form-reserve=""');
		expect(html).not.toContain('data-area="title"');
		expect(log).toHaveBeenCalledWith(
			expect.stringContaining('fails the read rule'),
			expect.any(String)
		);
	});
});

/** a campaign published and then ended, as End and the end date leave it; its owned form's id. */
async function endedCampaign(fixture: Campaign = {}): Promise<string> {
	const formId = await campaign(fixture);
	const [row] = await db.select({ id: page.id }).from(page).where(eq(page.formId, formId));
	if (!row) throw new Error('the fixture campaign is not there');
	await endAsItStands(db, row.id);
	return formId;
}

/** the element whose opening tag carries `attribute`, to its closing tag. */
function element(html: string, tag: string, attribute: string): string {
	const found = new RegExp(`<${tag}[^>]*${attribute}[^>]*>[\\s\\S]*?</${tag}>`).exec(html);
	return found?.[0] ?? '';
}

describe('an ended campaign at its address', () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it('keeps the campaign page around the ended notice and sends the donor on to /, with no gift form', async () => {
		const photo = '0192a4c1-0000-7000-8000-000000000001';
		const poster = '0192a4c1-0000-7000-8000-000000000002';
		clockAt(ENDS_AT);
		const formId = await endedCampaign({
			content: {
				...defaultCampaign(),
				hero: { imageId: photo, alt: 'Coats piled on a table' },
				story: {
					type: 'doc',
					content: [
						{
							type: 'paragraph',
							content: [{ type: 'text', text: 'Every coat keeps a neighbour warm.' }]
						}
					]
				},
				videos: [
					{
						videoId: 'dQw4w9WgXcQ',
						title: 'Inside the coat drive',
						durationSeconds: 95,
						posterImageId: poster
					}
				],
				goalMinor: 500_000
			}
		});
		await gift(db, formId, 12_500);

		const answered = await visit();
		expect(answered.status).toBe(200);
		expect(answered.headers.get('cache-control')).toBe('no-store');
		expect(answered.data.kind).toBe('ended');
		const html = markup(answered.data);
		expect(html).toMatch(/<div[^>]*data-donate-root/);
		expect(area(html, 'title')).toContain('Winter coat drive');
		expect(area(html, 'cover')).toContain(`/image/${photo}`);
		expect(area(html, 'story')).toContain('Every coat keeps a neighbour warm.');
		expect(area(html, 'videos')).toContain('Inside the coat drive');
		const bar = area(html, 'goal');
		expect(bar).toContain('role="progressbar"');
		expect(bar.replace(/<[^>]+>/g, '')).toContain('$125 raised of $5,000');
		expect(bar).not.toContain('Ends ');
		const box = area(html, 'box');
		expect(box).toContain('This campaign ended on Jan 1, 2027');
		expect(box).toContain('Thank you to everyone who gave.');
		expect(box).toContain('href="/"');
		expect(box).toContain('Donate to Hope Foundation');
		expect(box).not.toContain('<bg-donate-form');
		expect(box).not.toContain('data-gift-form-reserve');
		expect(box).not.toContain('id="donate"');
		const mast = masthead(html);
		expect(mast).toContain('Share');
		expect(mast).toContain('href="/"');
		expect(mast).not.toContain('href="#donate"');
	});

	it('falls back to the plain ended screen when stored content is unreadable', async () => {
		await campaign({ state: 'ended', content: {} });
		vi.spyOn(console, 'error').mockImplementation(() => {});

		const answered = await visit();
		expect(answered.status).toBe(200);
		if (answered.data.kind !== 'ended') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view).toBeNull();
		const html = markup(answered.data);
		expect(element(html, 'h1', '')).toContain('Ended: Winter coat drive');
		expect(html).toContain('Thank you to everyone who gave.');
		const link = element(html, 'a', 'part="action"');
		expect(link).toContain('href="/"');
		expect(link).toContain('Donate to Hope Foundation');
		expect(html).not.toContain('data-area="title"');
		expect(campaignPage.meta({ loaderData: answered.data } as unknown as Route.MetaArgs)).toEqual([
			{ title: 'Ended: Winter coat drive' }
		]);
	});

	it('ignores amount and frequency query params on an ended campaign', async () => {
		await endedCampaign();

		const answered = await visit(`/${SLUG}?amount=50&frequency=monthly`);
		expect(answered.status).toBe(200);
		if (answered.data.kind !== 'ended') throw new Error(`drew ${answered.data.kind}`);
		expect('prefill' in answered.data).toBe(false);
		if (answered.data.view === null) throw new Error('expected ended campaign view');
		expect('prefill' in answered.data.view).toBe(false);
		const html = markup(answered.data);
		expect(html).not.toContain('<bg-donate-form');
		expect(html).not.toContain('data-gift-form-reserve');
	});

	it('names the organisation atop the screen, as / does', async () => {
		await endedCampaign();
		const answered = await visit();
		expect(masthead(markup(answered.data))).toContain('Hope Foundation');
	});

	it('draws the organisation’s logo atop the screen by its id, and none where none is set', async () => {
		await endedCampaign();
		expect(masthead(markup((await visit()).data))).not.toContain('<img');

		const id = await putLogo(db, { contentType: 'image/png', width: 200, height: 200 });
		const mast = masthead(markup((await visit()).data));
		expect(mast).toContain(`src="/image/${id}"`);
		expect(mast).toContain('width="200"');
		expect(mast).toContain('Hope Foundation');
	});

	it('closes on the site footer stating the organisation’s legal details, as a live campaign does', async () => {
		await endedCampaign();
		await saveProfile(db);

		const foot = siteFooter(markup((await visit()).data));
		expect([...foot.matchAll(/<p[^>]*>([^<]*)<\/p>/g)].map((m) => m[1])).toEqual([
			'Hope Foundation',
			'EIN 12-3456789',
			'12 Kigali Road, Kigali, Rwanda'
		]);
	});

	it('says in the tab that it has ended and includes its cover photo as og:image', async () => {
		const photo = '0192a4c1-0000-7000-8000-000000000001';
		await endedCampaign({ content: { ...defaultCampaign(), hero: { imageId: photo, alt: null } } });
		const answered = await visit();
		expect(campaignPage.meta({ loaderData: answered.data } as unknown as Route.MetaArgs)).toEqual([
			{ title: 'Ended: Winter coat drive' },
			{ property: 'og:image', content: `${OWN}/image/${photo}` }
		]);
	});

	it('refuses a new gift against its settings row as an unpublished form refuses one', async () => {
		const ended = await endedCampaign();
		const settings = parseFormInput({ ...NEW_FORM, name: 'embedded appeal', status: 'draft' });
		if (!settings.ok) throw new Error('the fixture draft form did not parse');
		const draft = ownedFormInsert(db, settings.value);
		await draft.statement;

		const answers = await giftAnswers(ended);
		expect(answers).toEqual({
			config: { status: 409, error: 'form_not_published' },
			gift: { status: 409, error: 'form_not_published' }
		});
		expect(answers).toEqual(await giftAnswers(draft.id));
	});
});

/** the end of Dec 31, 2026 in New York: the instant a campaign ending that day ends. */
const ENDS_AT = Date.parse('2027-01-01T04:59:59.999Z');

/** a published campaign ending at `ENDS_AT`; its owned form's id. */
function endingCampaign(fixture: Campaign = {}): Promise<string> {
	return campaign({
		...fixture,
		content: { ...defaultCampaign(), endsAt: ENDS_AT, endsZone: 'America/New_York' }
	});
}

/** the clock every read in the test takes its `now` from. */
function clockAt(now: number) {
	vi.useFakeTimers({ toFake: ['Date'], now });
}

describe('a published campaign at its end date', () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it('draws its page, and serves its donation box, up to its end instant', async () => {
		clockAt(ENDS_AT - 1);
		const formId = await endingCampaign();
		expect((await visit()).data.kind).toBe('page');
		expect((await giftAnswers(formId)).config.status).toBe(200);
	});

	it('draws its page when the request came in before its end instant, however long the reads take', async () => {
		clockAt(ENDS_AT - 1);
		await endingCampaign();
		// every read of the clock a millisecond on from the last, the first a millisecond short
		let reading = ENDS_AT - 1;
		vi.spyOn(Date, 'now').mockImplementation(() => reading++);

		expect((await visit()).data.kind).toBe('page');
	});

	it('renders full ended pages with their respective end dates for end-by-date and manual End', async () => {
		clockAt(ENDS_AT);
		await endingCampaign();
		await endedCampaign({ slug: 'ended-by-end' });

		const byDate = await visit();
		const ended = await visit('/ended-by-end');
		expect(byDate.data.kind).toBe('ended');
		expect(ended.data.kind).toBe('ended');
		expect(byDate.status).toBe(200);
		expect(ended.status).toBe(200);
		expect(byDate.headers.get('cache-control')).toBe('no-store');
		expect(ended.headers.get('cache-control')).toBe('no-store');
		const byDateHtml = markup(byDate.data);
		const endedHtml = markup(ended.data);
		expect(area(byDateHtml, 'box')).toContain('This campaign ended on Dec 31, 2026');
		expect(area(endedHtml, 'box')).toContain('This campaign ended on Jan 1, 2027');
		expect(byDateHtml).not.toContain('<bg-donate-form');
		expect(byDateHtml).not.toContain('data-gift-form-reserve');
		expect(endedHtml).not.toContain('<bg-donate-form');
		expect(endedHtml).not.toContain('data-gift-form-reserve');
	});

	it('refuses a new gift from its end instant exactly as a campaign End ended', async () => {
		clockAt(ENDS_AT);
		const byDate = await endingCampaign();
		const byEnd = await endedCampaign({ slug: 'ended-by-end' });

		const answers = await giftAnswers(byDate);
		expect(answers).toEqual({
			config: { status: 409, error: 'form_not_published' },
			gift: { status: 409, error: 'form_not_published' }
		});
		expect(answers).toEqual(await giftAnswers(byEnd));
	});

	it('never ends by itself with no end date', async () => {
		clockAt(Date.parse('2100-01-01T00:00:00Z'));
		const formId = await campaign();
		expect((await visit()).data.kind).toBe('page');
		expect((await giftAnswers(formId)).config.status).toBe(200);
	});
});

/** the served config endpoint and the gift endpoint, each under the api surface's layout. */
const configRoute = mountRoutes([
	{ path: 'api/v1', module: surface },
	{ path: 'forms/:id/config', module: servedConfig }
]);
const giftRoute = mountRoutes([
	{ path: 'api/v1', module: surface },
	{ path: 'forms/:id/donations', module: gifts }
]);

/**
 * a caller of its own for each request, so no meter answers for the form: one `/48` each, since
 * that is one caller to the quote's bucket, the widest of those a request here spends
 * ($lib/server/api/rate-limit.ts).
 */
let callers = 0;
function nextCaller(): string {
	callers += 1;
	return `2001:db8:${(0x5900 + callers).toString(16)}::1`;
}

/** what the card on a donor page here is answered for `formId`: its config, then a gift. */
async function giftAnswers(formId: string, amountMinor = 5_000) {
	const headers = () =>
		new Headers({
			origin: OWN,
			accept: 'application/json',
			'content-type': 'application/json',
			[CLIENT_IP_HEADER]: nextCaller()
		});
	const config = await configRoute(
		new Request(`${OWN}/api/v1/forms/${formId}/config`, { headers: headers() }),
		{ env: stripeEnv }
	);
	const gift = await giftRoute(
		new Request(`${OWN}/api/v1/forms/${formId}/donations`, {
			method: 'POST',
			headers: headers(),
			body: JSON.stringify({
				formId,
				amountMinor,
				currency: 'USD',
				frequency: 'one_time',
				method: 'card',
				coversFee: false,
				email: 'ada@example.org',
				firstName: 'Ada',
				lastName: 'Okafor',
				consentedToContact: false
			})
		}),
		{ env: stripeEnv }
	);
	const code = async (response: Response) => ((await response.json()) as { error?: string }).error;
	return {
		config: { status: config.status, error: await code(config) },
		gift: { status: gift.status, error: await code(gift) }
	};
}

describe('an address no published campaign answers', () => {
	/** the refusal every one of these draws: a 404 nothing keeps, naming nobody. */
	function expectRefused(answered: Awaited<ReturnType<typeof visit>>): void {
		expect(answered.status).toBe(404);
		expect(answered.headers.get('cache-control')).toBe('no-store');
		expect(answered.data).toEqual({ kind: 'refused' });
		expect(markup(answered.data)).toContain(NO_FORM);
		expect(campaignPage.meta({ loaderData: answered.data } as unknown as Route.MetaArgs)).toEqual([
			{ title: 'Donate' }
		]);
	}

	it('refuses a campaign never published', async () => {
		const formId = await campaign({ state: 'never_published' });
		expectRefused(await visit());
		expect(await giftAnswers(formId)).toEqual({
			config: { status: 409, error: 'form_not_published' },
			gift: { status: 409, error: 'form_not_published' }
		});
	});

	it('refuses an unpublished campaign, and one whose end has come too', async () => {
		await campaign({ state: 'unpublished' });
		await campaign({
			slug: 'ended-and-unpublished',
			state: 'unpublished',
			content: { ...defaultCampaign(), endsAt: 1, endsZone: 'UTC' }
		});
		expectRefused(await visit());
		expectRefused(await visit('/ended-and-unpublished'));
	});

	it('refuses a slug no campaign holds', async () => {
		await campaign();
		expectRefused(await visit('/summer-fun-run'));
	});
});

describe('an address no campaign could hold', () => {
	/** the Stripe env with a database that fails the test on any use at all. */
	const unreadable = new Proxy(stripeEnv, {
		get: (target, property) =>
			property === 'DB'
				? new Proxy(client, {
						get: () => () => {
							throw new Error('the loader read the database for an address no campaign holds');
						}
					})
				: Reflect.get(target, property)
	}) as Env;

	// the router matches in any case, so the capitals arrive here; a slug is lowercase, and the
	// address is refused rather than sent on to the one spelled the other way.
	it.each(['/.env', '/wp-login.php', '/api', '/Winter-Coat-Drive', `/${'a'.repeat(61)}`])(
		'refuses %s without reading the database',
		async (address) => {
			await campaign();
			const answered = await visit(address, unreadable);
			expect(answered.status).toBe(404);
			expect(answered.headers.get('cache-control')).toBe('no-store');
			expect(answered.data).toEqual({ kind: 'refused' });
		}
	);
});

describe('a campaign its editor publishes', () => {
	const editorRoute = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/campaigns/:pageId', module: editor }
	]);
	let session: string;
	/** a deployment whose set-up is finished, which the layout above the editor serves alone. */
	let finished: Env;

	beforeAll(async () => {
		session = await signIn(db);
	});

	beforeEach(async () => {
		finished = await finishSetup(PASSWORD);
	});

	beforeEach(async () => {
		await client.batch([
			stmt('delete from page'),
			stmt('delete from form'),
			stmt('delete from program')
		]);
	});

	/** a press on the campaign's editor, drawn at the version the page holds now. */
	async function press(pageId: string, which: string, fields: Record<string, string> = {}) {
		const [row] = await db.select().from(page).where(eq(page.id, pageId));
		if (!row) throw new Error(`no page ${pageId} to press on`);
		const body = new FormData();
		body.set(WHICH_FORM, which);
		body.set(RECORD_VERSION, String(row.updatedAt.getTime()));
		for (const [name, value] of Object.entries(fields)) body.set(name, value);
		const response = await editorRoute(
			new Request(`${ORIGIN}/admin/campaigns/${pageId}`, {
				method: 'POST',
				headers: { cookie: session },
				body
			}),
			{ env: finished }
		);
		expect(response.status).toBe(200);
	}

	/** New campaign's create. */
	const create = (name: string) => createCampaign(db, { name });

	it('publishes a new campaign from “Winter coat drive” at /winter-coat-drive, gifts going to the program its Settings chose', async () => {
		const [coats] = await db
			.insert(program)
			.values({ name: 'Winter coats' })
			.returning({ id: program.id });
		const { pageId } = await create('Winter coat drive');
		expect((await visit()).status).toBe(404);

		await press(pageId, 'campaign-settings', {
			giving_choice: 'site',
			program_mode: 'pinned',
			program_id: coats?.id ?? ''
		});
		await press(pageId, 'page-published', { published: 'on' });

		const answered = await visit('/winter-coat-drive');
		expect(answered.status).toBe(200);
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view.config.program).toEqual({ mode: 'pinned', name: 'Winter coats' });
		expect(area(markup(answered.data), 'title')).toContain('Winter coat drive');
	});

	it('holds the next gift to the settings the page then draws, from the save that changes them', async () => {
		const [coats] = await db
			.insert(program)
			.values({ name: 'Winter coats' })
			.returning({ id: program.id });
		const { pageId } = await create('Winter coat drive');
		await press(pageId, 'page-published', { published: 'on' });
		const drawn = async () => {
			const answered = await visit('/winter-coat-drive');
			if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
			return answered.data.view.config;
		};
		// a $10 gift is one the page takes at first, so what stops it is the bot check.
		const before = await drawn();
		expect(before.minAmountMinor).toBeLessThanOrEqual(1_000);
		expect((await giftAnswers(before.formId, 1_000)).gift.error).toBe('challenge_failed');

		await press(pageId, 'campaign-settings', {
			giving_choice: 'site',
			program_mode: 'pinned',
			program_id: coats?.id ?? ''
		});
		await press(pageId, 'campaign-giving', {
			min_minor: '15',
			max_minor: '5000',
			'amount[0]': '25',
			'amount_label[0]': ''
		});
		const after = await drawn();
		expect(after).toMatchObject({
			formId: before.formId,
			minAmountMinor: 1_500,
			program: { mode: 'pinned', name: 'Winter coats' }
		});
		// refused for the amount itself, before the bot check.
		expect((await giftAnswers(after.formId, 1_000)).gift.status).toBe(400);
		expect((await giftAnswers(after.formId, 1_500)).gift.error).toBe('challenge_failed');
	});

	it('answers nothing at its address once unpublished, and draws it again once republished', async () => {
		const { pageId } = await create('Winter coat drive');
		await press(pageId, 'page-published', { published: 'on' });
		expect((await visit('/winter-coat-drive')).status).toBe(200);

		await press(pageId, 'page-published', { published: 'off' });
		const down = await visit('/winter-coat-drive');
		expect(down.status).toBe(404);
		expect(down.data).toEqual({ kind: 'refused' });

		await press(pageId, 'page-published', { published: 'on' });
		const back = await visit('/winter-coat-drive');
		expect(back.status).toBe(200);
		expect(back.data.kind).toBe('page');
	});

	it('brings a campaign whose end is cleared back at the next free address when its own was taken', async () => {
		const { pageId: ended } = await create('Winter coat drive');
		await press(ended, 'page-published', { published: 'on' });
		await endAsItStands(db, ended);
		const { pageId: taker } = await create('Coats for kids');
		await press(taker, 'campaign-general', {
			name: 'Coats for kids',
			slug: 'winter-coat-drive',

			takeover: 'on'
		});
		await press(taker, 'page-published', { published: 'on' });

		await press(ended, 'campaign-end', { end_date: '', time_zone: '' });

		const back = await visit('/winter-coat-drive-2');
		expect(back.status).toBe(200);
		if (back.data.kind !== 'page') throw new Error(`drew ${back.data.kind}`);
		expect(area(markup(back.data), 'title')).toContain('Winter coat drive');
		const [row] = await db.select().from(page).where(eq(page.id, ended));
		expect(back.data.view.config.formId).toBe(row?.formId);
		const held = await visit('/winter-coat-drive');
		if (held.data.kind !== 'page') throw new Error(`drew ${held.data.kind}`);
		expect(area(markup(held.data), 'title')).toContain('Coats for kids');
	});
});

describe('the limit on GET /{slug}', () => {
	/** views the campaign from `ip` until refused, or fails loudly rather than asserting nothing. */
	async function untilRefused(ip: string) {
		for (let i = 0; i < 50; i++) {
			const answered = await visit(`/${SLUG}`, stripeEnv, { [CLIENT_IP_HEADER]: ip });
			if (answered.status === 429) return answered;
		}
		throw new Error(`50 views from ${ip} and the limiter refused none of them`);
	}

	it('refuses a caller who has viewed a live campaign too often with the plain notice', async () => {
		await campaign();

		const refused = await untilRefused('203.0.113.95');

		expect(refused.data.kind).toBe('refused');
		expect(markup(refused.data)).toContain(NO_FORM);
		expect(refused.headers.get('retry-after')).toBe('60');
		expect(refused.headers.get('cache-control')).toBe('no-store');
	});
});

describe('what a live campaign lets be kept', () => {
	// the amounts and settings drawn here are the campaign as it is now, and a kept copy would show
	// a donor figures the operator has since changed.
	it('lets nothing keep the drawn page', async () => {
		await campaign();
		const answered = await visit();
		expect(answered.data.kind).toBe('page');
		expect(answered.headers.get('cache-control')).toBe('no-store');
	});

	it('lets nothing keep the donation box drawn alone', async () => {
		await campaign({ content: {} });
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const answered = await visit();
		expect(answered.data.kind).toBe('plain');
		expect(answered.headers.get('cache-control')).toBe('no-store');
	});
});

// the stamp is the gift form element's to claim, as on `/` (./_index.db.spec.ts).
describe('a donor back at a campaign from authorizing their gift', () => {
	it('draws the campaign holding the form the stamp names', async () => {
		const formId = await campaign();
		const answered = await visit(`/${SLUG}?${RESUME_FORM_PARAM}=${formId}&token=abc`);
		expect(answered.data).toMatchObject({ kind: 'page', view: { config: { formId } } });
	});

	it('draws that form on the donation box drawn alone', async () => {
		const formId = await campaign({ content: {} });
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const answered = await visit(`/${SLUG}?${RESUME_FORM_PARAM}=${formId}&token=abc`);
		expect(answered.data).toMatchObject({ kind: 'plain', config: { formId } });
	});
});

describe('what re-reads a campaign under a gift in progress', () => {
	/** react router's question about this route, for a move from `/{from}` to `next`. */
	function asked(
		from: string,
		next: string,
		extra: Partial<ShouldRevalidateFunctionArgs> = {}
	): ShouldRevalidateFunctionArgs {
		const nextUrl = new URL(next, OWN);
		return {
			currentUrl: new URL(`/${from}`, OWN),
			currentParams: { slug: from },
			nextUrl,
			nextParams: { slug: nextUrl.pathname.slice(1) },
			defaultShouldRevalidate: true,
			...extra
		};
	}

	it('keeps the config for a navigation that stays on the campaign', () => {
		expect(campaignPage.shouldRevalidate(asked(SLUG, `/${SLUG}?utm_source=mail`))).toBe(false);
	});

	// each campaign owns its own settings row, so another address is another config.
	it('reads the next campaign when the address names another', () => {
		expect(campaignPage.shouldRevalidate(asked(SLUG, '/spring-fun-run'))).toBe(true);
	});

	it('keeps the config for a submission on the campaign', () => {
		const posted = asked(SLUG, `/${SLUG}`, {
			formMethod: 'POST',
			formAction: `/${SLUG}`,
			formData: new FormData(),
			actionStatus: 200
		});
		expect(campaignPage.shouldRevalidate(posted)).toBe(false);
	});

	// the element scrubs the stamp out of react router's sight, as on `/` (./_index.db.spec.ts).
	it('keeps the config when the resume stamp leaves the address', () => {
		const stamped = asked(SLUG, `/${SLUG}`, {
			currentUrl: new URL(`/${SLUG}?${RESUME_FORM_PARAM}=frm_campaign00000001`, OWN)
		});
		expect(campaignPage.shouldRevalidate(stamped)).toBe(false);
	});

	it('keeps the config for a revalidate on the same address', () => {
		expect(campaignPage.shouldRevalidate(asked(SLUG, `/${SLUG}`))).toBe(false);
	});
});

describe('query-param prefill on a live campaign', () => {
	it('passes a valid prefill into loaderData.view and bumps the reserved height for a non-preset amount', async () => {
		await campaign();
		const plain = await visit();
		const custom = await visit(`/${SLUG}?amount=35&frequency=yearly`);
		if (plain.data.kind !== 'page' || custom.data.kind !== 'page') {
			throw new Error('expected drawn campaign page');
		}
		expect(custom.data.view.prefill).toEqual({
			amount: '35',
			amountMinor: 3500,
			frequency: 'yearly'
		});
		expect(custom.data.view.reserve).toEqual(
			giftFormReserve(custom.data.view.config, custom.data.view.prefill)
		);
		expect(custom.data.view.reserve.steps[0]?.height).toBeGreaterThan(
			plain.data.view.reserve.steps[0]?.height ?? Infinity
		);
	});

	it('silently ignores an invalid or unoffered query', async () => {
		await campaign();
		const answered = await visit(`/${SLUG}?amount=0&frequency=monthly`);
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view.prefill).toBeUndefined();
	});

	it('keeps valid prefill when rendering the plain fallback page', async () => {
		await campaign({ content: {} });
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const answered = await visit(`/${SLUG}?amount=35&frequency=annual`);
		if (answered.data.kind !== 'plain') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.prefill).toEqual({ amount: '35', amountMinor: 3500, frequency: 'yearly' });
		expect(answered.data.reserve).toEqual(
			giftFormReserve(answered.data.config, answered.data.prefill)
		);
	});
});
