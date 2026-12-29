import { eq } from 'drizzle-orm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuth } from '$lib/server/auth';
import { resolveAuthSecret } from '$lib/server/auth/signing-key';
import { createDb } from '$lib/server/db/client';
import { form, page as pageTable } from '$lib/server/db/schema';
import { parseFormInput } from '$lib/server/forms/form-input';
import { ownedFormInsert, readForm } from '$lib/server/forms/queries';
import { edgeCache } from '$lib/server/edge-cache.testing';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import { createImage } from '$lib/server/images/image.testing';
import { saveCampaignMedia } from '$lib/server/pages/section-saves';
import { ensureDonationPage } from '$lib/server/pages/donation-page';
import { readPage } from '$lib/server/pages/queries';
import { giftFormReserve } from '$lib/server/pages/reserve';
import { noteGift } from '$lib/server/pages/settled-gifts.testing';
import { CLIENT_IP_HEADER } from '$lib/server/runtime/client-ip';
import { createDeferredWork } from '$lib/server/runtime/deferred';
import { writeOrgRow } from '$lib/server/org/org-row.testing';
import { putLogo } from '$lib/server/org/logo.testing';
import { NEW_FORM } from '$lib/forms/new-form';
import { defaultCampaign, defaultDonationPage } from '$lib/page/defaults';
import { requestContext } from '../request-context';
import { mountRoutes, queryDocument } from '../route-request.testing';
import type { Route } from './+types/preview.$pageId';
import * as donatePage from './_index';
import * as donateMessagesRoute from './donate_.messages';
import * as preview from './preview.$pageId';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';

/** the deploy-time values a request reads, with none set and the spec limiters. */
const env = readEnv({}, specRateLimiters());

// the editor's preview at /preview/{pageId}, against a real database.
//
// the chain is mounted rather than the loader called (../route-request.testing.ts): the session gate
// is this route's own `middleware`, so a loader called on its own is a loader with no gate above it.
// which headers the document carries is ../entry.server.db.spec.ts's, where documents are drawn.

/** the origin every request in this file arrives on. not loopback, so the cookie is `__Host-`. */
const ORIGIN = 'https://give.example';

/** the deployment's staff password, long enough for `readStaffCredential` to accept it. */
const PASSWORD = 'a-long-enough-password';

/** a deployment whose Stripe pair is set and agrees, so the env is never what refuses. */
const STRIPE = {
	STRIPE_SECRET_KEY: 'sk_test_abc',
	STRIPE_PUBLISHABLE_KEY: 'pk_test_abc',
	STRIPE_WEBHOOK_SECRET: 'whsec_abc'
};

/** the spec env with the Stripe pair set. */
const DEPLOYED = { ...env, ...STRIPE } as Env;

const db = createDb(client);
const request = mountRoutes([{ path: 'preview/:pageId', module: preview }]);
let session: string;

beforeAll(async () => {
	session = await signIn();
});

beforeEach(async () => {
	await client.batch([
		stmt('delete from page'),
		stmt('delete from form'),
		stmt('delete from org_profile')
	]);
	await writeOrgRow(client, { tax_id: '12-3456789' });
	// the served cadences, warmed so the loader never sends the fixture key to Stripe
	// ($lib/server/forms/cadence-cache.ts).
	await edgeCache().put(
		new Request(`${ORIGIN}/__recurring-cadences`),
		new Response(JSON.stringify(['one_time', 'yearly']), {
			headers: { 'content-type': 'application/json', 'cache-control': 'max-age=300' }
		})
	);
});

/** a real session, as the `Cookie` header a browser would send back. */
async function signIn(): Promise<string> {
	const signingKey = await resolveAuthSecret(db, {});
	if (!signingKey.ok) throw new Error(signingKey.cause);
	const auth = createAuth(
		db,
		{ ADMIN_PASSWORD: PASSWORD },
		{ secret: signingKey.secret, requestOrigin: ORIGIN }
	);
	const { headers } = await auth.api.signInStaff({
		body: { password: PASSWORD },
		headers: new Headers({ origin: ORIGIN }),
		returnHeaders: true
	});
	return headers
		.getSetCookie()
		.map((value) => value.split(';', 1)[0])
		.join('; ');
}

describe('a signed-out request for a preview', () => {
	it('is sent to the sign-in carrying where it was going, and reads no page', async () => {
		const page = await ensureDonationPage(db);
		const answered = await request(new Request(`${ORIGIN}/preview/${page.id}`));
		expect(answered.status).toBe(303);
		expect(answered.headers.get('location')).toBe(
			`/login?next=${encodeURIComponent(`/preview/${page.id}`)}`
		);
	});

	it('is told nothing of a campaign not published, which staff can preview', async () => {
		const campaign = await neverPublishedCampaign(defaultCampaign());
		const answered = await request(new Request(`${ORIGIN}/preview/${campaign.id}`));
		expect(answered.status).toBe(303);
		expect(await answered.text()).not.toContain('Winter coat drive');

		expect((await open(campaign.id)).pageName).toBe('Winter coat drive');
	});
});

type LoaderData = Route.ComponentProps['loaderData'];
type DrawnPage = Extract<LoaderData, { kind: 'page' }>['view'];

/** what the preview's loader answers one signed-in request with. */
async function load(pageId: string, search = ''): Promise<LoaderData> {
	const answered = await request(
		new Request(`${ORIGIN}/preview/${pageId}${search}`, { headers: { cookie: session } }),
		{ env: DEPLOYED }
	);
	expect(answered.status).toBe(200);
	return (await answered.json()) as LoaderData;
}

/** one signed-in document request through `middleware` and `loader`. */
async function loadDocument(pageId: string) {
	const handler = createStaticHandler([
		{
			id: 'preview',
			path: 'preview/:pageId',
			middleware: preview.middleware,
			loader: preview.loader
		} as never
	]);
	return queryDocument(
		handler,
		new Request(`${ORIGIN}/preview/${pageId}`, { headers: { cookie: session } }),
		requestContext({ env: DEPLOYED, deferred: createDeferredWork(), client })
	);
}

const routeHeaders: (args: Route.HeadersArgs) => HeadersInit = preview.headers;

/** the loader's own headers for one signed-in document request, forwarded through `headers()`. */
async function loadHeaders(pageId: string): Promise<Headers> {
	const drawn = await loadDocument(pageId);
	const loaderHeaders = drawn.loaderHeaders.preview ?? new Headers();
	return new Headers(
		routeHeaders({
			loaderHeaders,
			parentHeaders: new Headers(),
			actionHeaders: new Headers(),
			errorHeaders: new Headers()
		})
	);
}

/** the page the preview draws; a preview drawing anything else fails. */
async function open(pageId: string): Promise<DrawnPage> {
	const data = await load(pageId);
	if (data.kind !== 'page') throw new Error(`the preview drew ${data.kind}`);
	return data.view;
}

describe('the preview of a page', () => {
	it('draws its content, in preview', async () => {
		const page = await ensureDonationPage(db);
		const content = { ...defaultDonationPage(), heading: 'Coats before the first frost' };
		await run(stmt('update page set content = ? where id = ?', JSON.stringify(content), page.id));

		const view = await open(page.id);
		expect(view.page.heading).toBe('Coats before the first frost');
		expect(view.preview).toBe(true);
		expect((await loadHeaders(page.id)).get('cache-control')).toBe('no-store');
	});

	it('ignores amount and frequency query params in live preview', async () => {
		const page = await ensureDonationPage(db);
		const loaded = await load(page.id, '?amount=50&frequency=yearly');
		if (loaded.kind !== 'page') throw new Error(`the preview drew ${loaded.kind}`);
		expect(loaded.view.prefill).toBeUndefined();
		expect(loaded.view.reserve).toEqual(giftFormReserve(loaded.view.config));
	});

	it('sends cache-control: no-store on a 404 preview response and when loaderHeaders are empty', async () => {
		const drawn = await loadDocument('0198c1d2-0000-7000-8000-000000000999');
		expect(drawn.statusCode).toBe(404);
		expect(drawn.loaderHeaders.preview?.get('cache-control')).toBe('no-store');
		expect(
			new Headers(
				routeHeaders({
					loaderHeaders: new Headers(),
					parentHeaders: new Headers(),
					actionHeaders: new Headers(),
					errorHeaders: new Headers()
				})
			).get('cache-control')
		).toBe('no-store');
	});
});

/**
 * a campaign nobody has published: its settings row is made as a new form is, in `draft`, so it
 * takes no gift until it is published.
 */
async function neverPublishedCampaign(document: unknown): Promise<{ id: string; formId: string }> {
	const settings = parseFormInput({ ...NEW_FORM, name: 'Winter coat drive' });
	if (!settings.ok)
		throw new Error(`the fixture settings did not parse: ${JSON.stringify(settings)}`);
	const owned = ownedFormInsert(db, settings.value);
	const [, [made]] = await db.batch([
		owned.statement,
		db
			.insert(pageTable)
			.values({
				type: 'campaign',
				name: 'Winter coat drive',
				slug: 'winter-coat-drive',
				formId: owned.id,
				content: JSON.stringify(document),
				published: false
			})
			.returning({ id: pageTable.id })
	]);
	if (!made) throw new Error('inserting the fixture campaign returned no row');
	return { id: made.id, formId: owned.id };
}

describe('the donation box in a preview', () => {
	it('is drawn for a campaign whose settings row takes no gifts yet', async () => {
		const campaign = await neverPublishedCampaign(defaultCampaign());
		expect((await readForm(db, campaign.formId))?.status).toBe('draft');

		const { config } = await open(campaign.id);
		expect(config.formId).toBe(campaign.formId);
	});

	it.each([false, true])(
		'shows the ended page past the end date (published %s)',
		async (published) => {
			const campaign = await neverPublishedCampaign(defaultCampaign());
			const endsAt = Date.parse('2027-01-01T04:59:59.999Z');
			vi.useFakeTimers({ toFake: ['Date'] });
			vi.setSystemTime(endsAt);
			try {
				const content = {
					...defaultCampaign(),
					goalMinor: 100_000,
					endsAt,
					endsZone: 'America/New_York'
				};
				await db.batch([
					db
						.update(pageTable)
						.set({
							published,
							firstPublishedAt: new Date(),
							content: JSON.stringify(content)
						})
						.where(eq(pageTable.id, campaign.id)),
					db
						.update(form)
						.set({ status: published ? 'live' : 'draft' })
						.where(eq(form.id, campaign.formId))
				]);

				const loaded = await load(campaign.id, '?amount=50&frequency=yearly');
				expect(loaded).toMatchObject({
					kind: 'ended',
					name: 'Winter coat drive',
					endedOn: 'Dec 31, 2026',
					view: {
						pageName: 'Winter coat drive',
						preview: true,
						goal: { endsAt: null },
						sharing: { url: `${ORIGIN}/winter-coat-drive` }
					}
				});
				expect('prefill' in loaded).toBe(false);
				if (loaded.kind !== 'ended' || loaded.view === null) {
					throw new Error('expected ended preview view');
				}
				expect('prefill' in loaded.view).toBe(false);
				expect((await loadHeaders(campaign.id)).get('cache-control')).toBe('no-store');
			} finally {
				vi.useRealTimers();
			}
		}
	);

	it('carries the campaign’s amount labels', async () => {
		const campaign = await neverPublishedCampaign({
			...defaultCampaign(),
			amountLabels: [{ amountMinor: 5000, label: 'A coat for a child' }]
		});
		const { config } = await open(campaign.id);
		expect(config.amountLabels).toEqual({ '5000': 'A coat for a child' });
	});
});

describe('a photo the page places', () => {
	it('is drawn as the cover by its id', async () => {
		const campaign = await neverPublishedCampaign(defaultCampaign());
		const row = await readPage(db, campaign.id);
		if (row === null) throw new Error('the fixture campaign is gone');
		const photo = await createImage(
			db,
			{ kind: 'photo', contentType: 'image/webp', width: 4, height: 3, alt: null },
			new Uint8Array([1, 2, 3])
		);
		const body = new FormData();
		body.set(WHICH_FORM, 'campaign-media');
		body.set(RECORD_VERSION, String(row.updatedAt.getTime()));
		body.set('hero_image_id', photo);
		body.set('share_message', '');
		body.set('story', JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] }));
		expect(
			await saveCampaignMedia(db, { type: 'campaign', id: campaign.id }, body, 'gone')
		).toEqual({ saved: 'campaign-media' });

		expect((await open(campaign.id)).page.hero).toMatchObject({ imageId: photo });
	});
});

describe('the organisation’s logo in a preview', () => {
	it('is the live one / draws, by id', async () => {
		const logo = await putLogo(db, { contentType: 'image/webp', width: 640, height: 160 });
		const page = await ensureDonationPage(db);

		expect((await open(page.id)).logo).toEqual({ imageId: logo, width: 640, height: 160 });
	});
});

describe('donors’ messages in the preview of the Donation page', () => {
	afterEach(async () => {
		for (const table of [
			'dispute',
			'zapier_delivery',
			'quickbooks_sync',
			'ledger_entry',
			'entry_group',
			'payment',
			'line_item',
			'gift_match',
			'donation',
			'recurring_plan',
			'contact'
		]) {
			await run(stmt(`delete from ${table}`));
		}
	});

	/** the donation page's Show more read, mounting the meter that charges the page's views. */
	const donateMessages = mountRoutes([{ path: 'donate/messages', module: donateMessagesRoute }]);
	const donateDocument = mountRoutes([{ path: '/', module: donatePage }]);
	let askers = 0;

	/** the messages the profile head / itself is handed, or null where it draws no profile. */
	async function donateProfileMessages(): Promise<unknown> {
		askers += 1;
		const answered = await donateDocument(
			new Request(`${ORIGIN}/`, {
				headers: { [CLIENT_IP_HEADER]: `2001:db8:${4000 + askers}::1` }
			}),
			{ env: DEPLOYED }
		);
		expect(answered.status).toBe(200);
		const data = (await answered.json()) as {
			kind: string;
			profile?: { messages: unknown } | null;
		};
		return data.kind === 'page' ? (data.profile?.messages ?? null) : null;
	}

	/** what /'s Show more answers for `after`, or for the newest six where it is null. */
	async function donateAnswers(after: string | null): Promise<unknown> {
		askers += 1;
		const search = after === null ? '' : `?${new URLSearchParams({ after })}`;
		const answered = await donateMessages(
			new Request(`${ORIGIN}/donate/messages${search}`, {
				headers: { [CLIENT_IP_HEADER]: `2001:db8:${4000 + askers}::1` }
			}),
			{ env: DEPLOYED }
		);
		expect(answered.status).toBe(200);
		const { kind, ...messages } = (await answered.json()) as { kind: string };
		expect(kind).toBe('messages');
		return messages;
	}

	/** eight settled public notes on the Donation page's gifts, `day n` received on September n. */
	async function notes(): Promise<void> {
		const { formId } = await ensureDonationPage(db);
		for (let day = 1; day <= 8; day += 1) {
			await noteGift(db, formId, {
				note: `day ${day}`,
				noteOnPage: 'named',
				receivedAt: new Date(Date.UTC(2026, 8, day))
			});
		}
	}

	it('are the ones / lists, and Show more the same next ones', async () => {
		await notes();
		const page = await ensureDonationPage(db);

		const loaded = await load(page.id);
		if (loaded.kind !== 'page' || loaded.profile === null) {
			throw new Error(`the preview drew ${loaded.kind} with no profile`);
		}
		const shown = loaded.profile.messages;
		expect(shown.messages).toHaveLength(6);
		expect(shown).toEqual(await donateProfileMessages());
		expect(shown).toEqual(await donateAnswers(null));
		expect(shown.next).not.toBeNull();
		const more = await donateAnswers(shown.next);
		expect((more as typeof shown).messages).toHaveLength(2);
	});
});

describe('content the read rule refuses', () => {
	it('draws its donation box alone, and inert', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const campaign = await neverPublishedCampaign({});
		const data = await load(campaign.id);
		if (data.kind !== 'plain') throw new Error(`drew ${data.kind}`);
		const html = renderToStaticMarkup(
			createElement(preview.default, { loaderData: data } as unknown as Route.ComponentProps)
		);
		expect(html).toMatch(/^<div inert="">/);
		expect(html).toContain('<div data-gift-form-reserve=""');
	});
});
