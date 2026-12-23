import { eq } from 'drizzle-orm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { firstStepHeight } from '@better-giving/form/embed/reservation';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuth } from '$lib/server/auth';
import { resolveAuthSecret } from '$lib/server/auth/signing-key';
import { createDb } from '$lib/server/db/client';
import { form, page as pageTable, program } from '$lib/server/db/schema';
import { parseFormInput } from '$lib/server/forms/form-input';
import { ownedFormInsert, readForm } from '$lib/server/forms/queries';
import { edgeCache } from '$lib/server/edge-cache.testing';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import { createImage } from '$lib/server/images/image.testing';
import { saveCampaignMedia } from '$lib/server/pages/section-saves';
import { ensureDonationPage } from '$lib/server/pages/donation-page';
import { readPage } from '$lib/server/pages/queries';
import { PANEL_CARD_PX } from '$lib/server/pages/reserve';
import { noteGift } from '$lib/server/pages/settled-gifts.testing';
import { CLIENT_IP_HEADER } from '$lib/server/runtime/client-ip';
import { writeOrgRow } from '$lib/server/org/org-row.testing';
import { putLogo } from '$lib/server/org/logo.testing';
import { NEW_FORM } from '$lib/forms/new-form';
import { defaultCampaign, defaultDonationPage } from '$lib/page/defaults';
import { mountRoutes } from '../route-request.testing';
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
		stmt('delete from program'),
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
});

type LoaderData = Route.ComponentProps['loaderData'];
type DrawnPage = Extract<LoaderData, { kind: 'page' }>['view'];

/** what the preview's loader answers one signed-in request with. */
async function load(pageId: string): Promise<LoaderData> {
	const answered = await request(
		new Request(`${ORIGIN}/preview/${pageId}`, { headers: { cookie: session } }),
		{ env: DEPLOYED }
	);
	expect(answered.status).toBe(200);
	return (await answered.json()) as LoaderData;
}

/** the page the preview draws; a preview drawing anything else fails. */
async function open(pageId: string): Promise<DrawnPage> {
	const data = await load(pageId);
	if (data.kind !== 'page') throw new Error(`the preview drew ${data.kind}`);
	return data.view;
}

describe('the preview of a page whose draft is not what is published', () => {
	it('draws the draft, in preview', async () => {
		const page = await ensureDonationPage(db);
		const draft = { ...defaultDonationPage(), heading: 'Coats before the first frost' };
		await run(stmt('update page set draft = ? where id = ?', JSON.stringify(draft), page.id));

		const view = await open(page.id);
		expect(view.page.heading).toBe('Coats before the first frost');
		expect(view.preview).toBe(true);
	});

	it('opens the box as the draft’s switches say, where the published page’s are off', async () => {
		const page = await ensureDonationPage(db);
		const draft = {
			...defaultDonationPage(),
			switches: { openOnMonthly: true, dedicationOn: true }
		};
		await run(stmt('update page set draft = ? where id = ?', JSON.stringify(draft), page.id));

		const view = await open(page.id);
		expect(view.opening).toEqual({ monthly: true, dedication: true });
		// the draft's dedication stands open, so the box holds its opened body too
		expect(view.reserve.panel).toBe(
			firstStepHeight(view.config, { programOnPage: false, openTribute: true }, PANEL_CARD_PX)
		);
	});
});

/**
 * a campaign nobody has published: its settings row is made as a new form is, in `draft`, so it
 * takes no gift until the first Publish.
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
				state: 'never_published',
				formId: owned.id,
				draft: JSON.stringify(document)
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
		expect(config.currencies[0].suggestedAmountsMinor).toEqual([2500, 5000, 10000]);
	});

	it('is drawn for a live campaign past its published end date, as for one End ended', async () => {
		const campaign = await neverPublishedCampaign(defaultCampaign());
		const published = { ...defaultCampaign(), endsAt: Date.now() - 1_000, endsZone: 'UTC' };
		await db.batch([
			db
				.update(pageTable)
				.set({ state: 'live', published: JSON.stringify(published) })
				.where(eq(pageTable.id, campaign.id)),
			db.update(form).set({ status: 'live' }).where(eq(form.id, campaign.formId))
		]);

		const { config } = await open(campaign.id);
		expect(config.formId).toBe(campaign.formId);
	});

	it('offers the donation settings the draft holds, over the row’s', async () => {
		const campaign = await neverPublishedCampaign(defaultCampaign());
		const row = await readForm(db, campaign.formId);
		if (row === null) throw new Error('the fixture campaign has no settings row');
		await run(
			stmt(
				'update page set draft = ? where id = ?',
				JSON.stringify({
					...defaultCampaign(),
					settings: {
						revenueAccountId: row.revenueAccountId,
						minMinor: 500,
						maxMinor: 50_000,
						currency: 'USD',
						programMode: 'none',
						programId: null,
						suggestedAmounts: [1500, 4000],
						allowedOrigins: []
					}
				}),
				campaign.id
			)
		);

		const { config } = await open(campaign.id);
		expect(config.currencies[0].suggestedAmountsMinor).toEqual([1500, 4000]);
		expect(config.minAmountMinor).toBe(500);
		expect(config.maxAmountMinor).toBe(50_000);
	});

	it('says what the draft gives back, and offers one-time gifts alone', async () => {
		const campaign = await neverPublishedCampaign(defaultCampaign());
		const row = await readForm(db, campaign.formId);
		if (row === null) throw new Error('the fixture campaign has no settings row');
		const plain = (await open(campaign.id)).config;
		await run(
			stmt(
				'update page set draft = ? where id = ?',
				JSON.stringify({
					...defaultCampaign(),
					settings: {
						revenueAccountId: row.revenueAccountId,
						minMinor: 500,
						maxMinor: 50_000,
						currency: 'USD',
						programMode: 'none',
						programId: null,
						suggestedAmounts: [1500],
						allowedOrigins: [],
						benefitDescription: 'two gala tickets',
						benefitValueMinor: 400
					}
				}),
				campaign.id
			)
		);

		const { config } = await open(campaign.id);
		expect(plain.frequencies).toEqual(['one_time', 'yearly']);
		expect(config.frequencies).toEqual(['one_time']);
		expect(plain.deductibilityStatement).not.toContain('gala');
		expect(config.deductibilityStatement).toContain('two gala tickets');
		expect(config.deductibilityStatement).toContain('fair market value of $4.');
	});

	// the preview's config is what the form element is handed in place of its own read, so the
	// captions it draws are the draft's, as Publish would serve them.
	it('carries the draft’s amount labels, never the published page’s', async () => {
		const campaign = await neverPublishedCampaign(defaultCampaign());
		const published = {
			...defaultCampaign(),
			amountLabels: [{ amountMinor: 2500, label: 'Published caption' }]
		};
		const draft = {
			...defaultCampaign(),
			amountLabels: [{ amountMinor: 5000, label: 'A coat for a child' }]
		};
		await db.batch([
			db
				.update(pageTable)
				.set({
					state: 'live',
					published: JSON.stringify(published),
					draft: JSON.stringify(draft)
				})
				.where(eq(pageTable.id, campaign.id)),
			db.update(form).set({ status: 'live' }).where(eq(form.id, campaign.formId))
		]);

		const { config } = await open(campaign.id);
		expect(config.amountLabels).toEqual({ '5000': 'A coat for a child' });
	});

	it('carries no amount labels where the draft labels none, whatever is published', async () => {
		const campaign = await neverPublishedCampaign(defaultCampaign());
		const published = {
			...defaultCampaign(),
			amountLabels: [{ amountMinor: 2500, label: 'Published caption' }]
		};
		await db.batch([
			db
				.update(pageTable)
				.set({ state: 'live', published: JSON.stringify(published) })
				.where(eq(pageTable.id, campaign.id)),
			db.update(form).set({ status: 'live' }).where(eq(form.id, campaign.formId))
		]);

		const { config } = await open(campaign.id);
		expect('amountLabels' in config).toBe(false);
	});
});

describe('a photo the draft places', () => {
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
		expect(
			await saveCampaignMedia(db, { type: 'campaign', id: campaign.id }, body, 'gone')
		).toEqual({ saved: 'campaign-media' });

		expect((await open(campaign.id)).page.hero).toMatchObject({ imageId: photo });
	});
});

describe('the organisation’s logo and the program photos in a preview', () => {
	it('are the live ones / draws, by id', async () => {
		const stored = (width: number, height: number) =>
			createImage(
				db,
				{ kind: 'photo', contentType: 'image/webp', width, height, alt: null },
				new Uint8Array([1])
			);
		const logo = await putLogo(db, { contentType: 'image/webp', width: 640, height: 160 });
		const photo = await stored(1600, 1067);
		const [food] = await db
			.insert(program)
			.values({ name: 'Food bank', imageId: photo })
			.returning({ id: program.id });
		await db.insert(program).values({ name: 'Winter shelter' });
		// made after the programs, so its settings row offers them on the chooser.
		const page = await ensureDonationPage(db);

		const view = await open(page.id);
		expect(view.logo).toEqual({ imageId: logo, width: 640, height: 160 });
		expect(view.programPhotos).toEqual({ [food?.id ?? '']: photo });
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
		// a settings row not yet live is /'s 404: it lists nothing
		if (answered.status === 404) return null;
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

	it.each([
		{ why: 'the page is whole', listed: 6, breakPage: async () => {} },
		{
			why: 'the published page fails the read rule while the draft passes it',
			listed: 0,
			breakPage: async () => {
				vi.spyOn(console, 'error').mockImplementation(() => {});
				await run(stmt(`update page set published = '{}' where type = 'donation_page'`));
			}
		},
		{
			why: 'the settings row takes no gift until Publish',
			listed: 0,
			breakPage: () =>
				run(
					stmt(
						`update form set status = 'draft' where id = (select form_id from page where type = 'donation_page')`
					)
				).then(() => undefined)
		}
	])(
		'lists what / lists ($listed messages), and Show more the same next six, where $why',
		async ({ breakPage, listed }) => {
			await notes();
			await breakPage();
			const page = await ensureDonationPage(db);

			const loaded = await load(page.id);
			if (loaded.kind !== 'page' || loaded.profile === null) {
				throw new Error(`the preview drew ${loaded.kind} with no profile`);
			}
			const shown = loaded.profile.messages;
			const donateShown = await donateAnswers(null);
			expect(shown.messages).toHaveLength(listed);
			expect(shown).toEqual(donateShown);
			// /'s own loader gates the page itself; Show more and the preview share one read past
			// that gate.
			const onDonate = await donateProfileMessages();
			if (listed === 0) {
				expect((onDonate as { messages: unknown[] } | null)?.messages ?? []).toEqual([]);
			} else {
				expect(onDonate).toEqual(shown);
			}
			if (listed === 0) {
				expect(shown.next).toBeNull();
				return;
			}
			expect(shown.next).not.toBeNull();
			const more = await donateAnswers(shown.next);
			expect((more as typeof shown).messages).toHaveLength(2);
			expect(more).toEqual(await donateAnswers((donateShown as typeof shown).next));
		}
	);
});

describe('a draft the read rule refuses', () => {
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
