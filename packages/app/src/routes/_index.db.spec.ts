import { eq } from 'drizzle-orm';
import { CLIENT_IP_HEADER } from '$lib/server/runtime/client-ip';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RESUME_FORM_PARAM } from '@better-giving/form/embed/resume';
import {
	createRoutesStub,
	createStaticHandler,
	type LoaderFunction,
	type MiddlewareFunction,
	type ShouldRevalidateFunctionArgs
} from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_FORM, RESUMING_HEADING, STEP_HEADINGS } from '$lib/donate/copy';
import { shownStep } from '$lib/donate/shown-step.testing';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import { defaultDonationPage } from '$lib/page/defaults';
import { createDb } from '$lib/server/db/client';
import { orgProfile, page, program } from '$lib/server/db/schema';
import { edgeCache } from '$lib/server/edge-cache.testing';
import { createImage } from '$lib/server/images/image.testing';
import { putBanner, putLogo } from '$lib/server/org/logo.testing';
import * as messagesRead from '$lib/server/pages/messages';
import { gift, noteGift, refund } from '$lib/server/pages/settled-gifts.testing';
import { writeOrgRow } from '$lib/server/org/org-row.testing';
import { saveProfile } from '$lib/server/org/profile.testing';
import { ensureDonationPage } from '$lib/server/pages/donation-page';
import { ORIGIN, PASSWORD, signIn } from '../program-routes.testing';
import { requestContext } from '../request-context';
import { mountRoutes, queryDocument } from '../route-request.testing';
import { finishSetup } from '../webhook-routes.testing';
import * as layout from './_app';
import * as editor from './_app.admin.donation-page';
import * as surface from './api.v1';
import * as gifts from './api.v1.forms.$id.donations';
import type { Route } from './+types/_index';
import * as donatePage from './_index';
import * as oldAddress from './donate';
import * as donateMessages from './donate_.messages';
import type { Route as PreviewRoute } from './+types/preview.$pageId';
import * as preview from './preview.$pageId';
import { client, first, run, stmt } from '$lib/server/db/database.testing';
import { createDeferredWork } from '$lib/server/runtime/deferred';
import { readEnv } from '$lib/server/runtime/env';
import { specRateLimiters } from '$lib/server/runtime/rate-limiter.testing';

/** the deploy-time values a request reads, with none set and the spec limiters. */
const env = readEnv({}, specRateLimiters());

// the donation page at /, against a real database.
//
// a db spec because every answer here is decided from rows — the page, its owned settings row,
// the organisation's profile and story, the programs — and standing in for the database would only prove the
// stand-in (CONTRIBUTING.md → Tests). the loader runs through react router's own matcher, as
// ./login.db.spec.ts argues, so the status a refusal carries is the framework's.

/** this deployment's own origin, which every request in this file is made to. */
const OWN = 'https://give.example.workers.dev';

/** a deployment whose Stripe pair is set and agrees, so the env is never what refuses. */
const STRIPE = {
	STRIPE_SECRET_KEY: 'sk_test_abc',
	STRIPE_PUBLISHABLE_KEY: 'pk_test_abc',
	STRIPE_WEBHOOK_SECRET: 'whsec_abc'
};

const MISSION = 'We keep every family on Elm Street fed through the winter.';

const db = createDb(client);

beforeEach(async () => {
	await client.batch([
		stmt('delete from page'),
		stmt('delete from form'),
		stmt('delete from program'),
		stmt('delete from org_profile')
	]);
	await writeOrgRow(client, { tax_id: '12-3456789' });
	await warmCadences();
});

/**
 * the address the served cadences are kept under, warmed before every read so the loader never
 * sends the fixture key to Stripe ($lib/server/forms/cadence-cache.ts).
 */
const CADENCE_KEY = new Request(`${OWN}/__recurring-cadences`);

async function warmCadences(): Promise<void> {
	await edgeCache().put(
		CADENCE_KEY,
		new Response(JSON.stringify(['one_time', 'yearly']), {
			headers: { 'content-type': 'application/json', 'cache-control': 'max-age=300' }
		})
	);
}

/** the spec env with the deploy-time values a case wants set. */
function envWith(values: Record<string, string>): Env {
	return { ...env, ...values } as Env;
}

const ROUTE_ID = 'index';
const handler = createStaticHandler([
	{
		id: ROUTE_ID,
		path: '/',
		middleware: donatePage.middleware as unknown as MiddlewareFunction[],
		loader: donatePage.loader as unknown as LoaderFunction
	}
]);

type LoaderData = Route.ComponentProps['loaderData'];

async function visit(
	vars: Record<string, string> = STRIPE,
	headers: Record<string, string> = {},
	search = ''
): Promise<{ status: number; data: LoaderData; headers: Headers }> {
	const answered = await queryDocument(
		handler,
		new Request(`${OWN}/${search}`, { headers }),
		requestContext({ env: envWith(vars), deferred: createDeferredWork(), client })
	);
	return {
		status: answered.statusCode,
		data: answered.loaderData[ROUTE_ID] as LoaderData,
		headers: answered.loaderHeaders[ROUTE_ID] ?? new Headers()
	};
}

/**
 * the page's own tree, from what the loader handed it, drawn as the server draws it: inside a
 * router, since its Show more messages is a fetcher. the cast is the props react router adds.
 */
function markup(loaderData: LoaderData): string {
	return inRouter('/', () =>
		createElement(donatePage.default, { loaderData } as unknown as Route.ComponentProps)
	);
}

/** what `Component` draws at `path`, rendered inside a router. */
function inRouter(path: string, Component: () => ReactNode): string {
	const Stub = createRoutesStub([{ path, Component }]);
	return renderToStaticMarkup(createElement(Stub, { initialEntries: [path] }));
}

/** one area of the page, from its opening tag to the next area's, by the name the renderer stamps on it. */
function area(html: string, name: string): string {
	const start = html.indexOf(`data-area="${name}"`);
	if (start === -1) return '';
	const next = html.indexOf('data-area=', start + 1);
	return html.slice(start, next === -1 ? undefined : next);
}

async function activePrograms(...names: string[]): Promise<void> {
	for (const name of names) await db.insert(program).values({ name });
}

async function donationPageRows(): Promise<number> {
	const row = await first<{ n: number }>(
		stmt(`select count(*) as n from page where type = 'donation_page'`)
	);
	return row?.n ?? 0;
}

describe('GET / on a fresh deployment', () => {
	it('draws the default page, the mission in About us and the active programs in the chooser', async () => {
		await saveProfile(db, { mission: MISSION });
		await activePrograms('Food bank', 'Winter shelter');

		const answered = await visit();
		expect(answered.status).toBe(200);
		const html = markup(answered.data);
		expect(area(html, 'title')).toContain('>Hope Foundation</h1>');
		expect(area(html, 'box')).not.toContain('page-profile-box-heading');
		expect(area(html, 'about')).toContain(MISSION);
		expect(area(html, 'chooser')).toContain('Food bank');
		expect(area(html, 'chooser')).toContain('Winter shelter');
		expect(await donationPageRows()).toBe(1);
	});

	// the page is public and reads no session: a browser holding a staff session is drawn the page a
	// donor is. the console link on a returning-staff browser is the root route's marker cookie
	// (../root.spec.ts), not anything this loader reads.
	it('draws the same page for a caller with no session and for one holding a staff cookie', async () => {
		const anonymous = await visit();
		const staff = await visit(STRIPE, { cookie: await signIn(db) });

		expect(anonymous.status).toBe(200);
		expect(staff.status).toBe(200);
		expect(markup(staff.data)).toBe(markup(anonymous.data));
		expect(staff.headers.get('cache-control')).toBe('no-store');
	});

	it('shows a donor no staff link under the published page', async () => {
		const answered = await visit();
		expect(answered.data.kind).toBe('page');
		expect(markup(answered.data)).not.toContain('href="/admin"');
		expect(markup(answered.data)).not.toContain('Staff sign in');
	});

	it('draws the chooser once two programs are active, on a page made before any was', async () => {
		expect(area(markup((await visit()).data), 'chooser')).toBe('');

		await activePrograms('Food bank', 'Winter shelter');

		const chooser = area(markup((await visit()).data), 'chooser');
		expect(chooser).toContain('Food bank');
		expect(chooser).toContain('Winter shelter');
	});
});

describe('the organisation’s mission and vision on /', () => {
	it('are the profile’s, drawn in About us', async () => {
		await saveProfile(db, { mission: MISSION, vision: 'No family on Elm Street goes hungry.' });

		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view.org).toMatchObject({
			mission: MISSION,
			vision: 'No family on Elm Street goes hungry.'
		});
		const about = area(markup(answered.data), 'about');
		expect(about).toContain(MISSION);
		expect(about).toContain('No family on Elm Street goes hungry.');
	});

	it('leave a vision the profile holds none of out', async () => {
		await saveProfile(db, { mission: MISSION });

		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view.org).toMatchObject({ mission: MISSION, vision: null });
		expect(area(markup(answered.data), 'about')).not.toContain('Our vision');
	});

	it('draw no About us where the profile holds neither', async () => {
		await saveProfile(db);

		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view.org).toMatchObject({ mission: null, vision: null });
		expect(area(markup(answered.data), 'about')).toBe('');
	});

	it('count a mission and vision of spaces alone as none, and draw no About us', async () => {
		await saveProfile(db);
		// spaces the column's check (`notBlank` in $lib/server/db/schema.ts) lets through.
		await db.update(orgProfile).set({ mission: '\u2003\u3000', vision: '\u2002' });

		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view.org).toMatchObject({ mission: null, vision: null });
		expect(area(markup(answered.data), 'about')).toBe('');
	});
});

describe('the page / draws', () => {
	// the profile head's title is the organisation's name on the day it is drawn.
	it('greets donors by the organisation’s name as it stands, after a rename', async () => {
		await visit();
		await run(stmt(`update org_profile set legal_name = 'Hope Foundation of Easton'`));
		const html = markup((await visit()).data);
		expect(area(html, 'title')).toContain('>Hope Foundation of Easton</h1>');
	});

	it('shares its own address on this deployment, with the page title as the message', async () => {
		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view.sharing).toEqual({
			message: 'Donate to Hope Foundation',
			url: `${OWN}/`
		});
	});

	it('names the organisation in the tab, and shares no image', async () => {
		const answered = await visit();
		expect(donatePage.meta({ loaderData: answered.data } as unknown as Route.MetaArgs)).toEqual([
			{ title: 'Donate to Hope Foundation' }
		]);
	});

	/**
	 * the served config and never the row it was read from: a loader's value is serialized into the
	 * document, and the row carries `allowed_origins`.
	 */
	it('hands the browser the served config and not the settings row', async () => {
		await visit();
		await run(stmt(`update form set allowed_origins = '["https://acme.org"]'`));
		const answered = await visit();
		expect(JSON.stringify(answered.data)).not.toContain('acme.org');
	});
});

describe('the organisation’s logo on /', () => {
	it('stands in the profile head by its id, at its stored size, once one is set', async () => {
		const id = await putLogo(db, { contentType: 'image/png', width: 640, height: 160 });

		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view.logo).toEqual({ imageId: id, width: 640, height: 160 });
		const html = markup(answered.data);
		const who = area(html, 'who');
		expect(who).toContain(`src="/image/${id}"`);
		expect(who).toContain('alt="Hope Foundation logo"');
		expect(who).toContain('width="640"');
		expect(who).toContain('height="160"');
	});

	it('is not drawn where none is set, and the head draws the name’s initials beside the name', async () => {
		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view.logo).toBeNull();
		const html = markup(answered.data);
		const who = area(html, 'who');
		expect(who).not.toContain('<img');
		expect(who).toContain('>HF</span>');
		expect(area(html, 'title')).toContain('Hope Foundation');
	});
});

describe('the profile head / is handed', () => {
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

	it('names the organisation, its EIN, photos and story, and nothing it has raised', async () => {
		await saveProfile(db, { mission: MISSION, vision: 'No family on Elm Street goes hungry.' });
		const logo = await putLogo(db, { contentType: 'image/png', width: 640, height: 160 });
		const banner = await putBanner(db, { contentType: 'image/png', width: 1600, height: 400 });
		const { formId } = await ensureDonationPage(db);
		await gift(db, formId, 10_000);
		await refund(db, await gift(db, formId, 2_500), 500);

		const answered = await visit();

		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.profile).toEqual({
			name: 'Hope Foundation',
			taxId: '12-3456789',
			banner: { src: `/image/${banner}` },
			logo: { src: `/image/${logo}`, width: 640, height: 160 },
			mission: MISSION,
			vision: 'No family on Elm Street goes hungry.',
			messages: { messages: [], total: 0, next: null },
			videos: []
		});
	});

	it('hands no banner and no logo on a fresh deployment', async () => {
		const answered = await visit();

		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.profile).toMatchObject({ banner: null, logo: null });
	});
});

describe('messages from donors on /', () => {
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

	/** `count` settled public notes, `day n` received on September n, newest last; their gift ids. */
	async function notes(count: number): Promise<string[]> {
		const { formId } = await ensureDonationPage(db);
		const ids: string[] = [];
		for (let day = 1; day <= count; day += 1) {
			const { donationId } = await noteGift(db, formId, {
				note: `day ${day}`,
				noteOnPage: 'named',
				firstName: 'Maya',
				lastName: 'Rivera',
				receivedAt: new Date(Date.UTC(2026, 8, day))
			});
			ids.push(donationId);
		}
		return ids;
	}

	/** the show-more read, mounting the donor page's own meter, so a press spends a view's bucket. */
	const showMore = mountRoutes([{ path: 'donate/messages', module: donateMessages }]);
	let showMoreCallers = 0;
	function more(search: string, ip?: string): Promise<Response> {
		showMoreCallers += 1;
		return showMore(
			new Request(`${OWN}/donate/messages${search}`, {
				headers: { [CLIENT_IP_HEADER]: ip ?? `2001:db8:${3000 + showMoreCallers}::1` }
			}),
			{ env: envWith(STRIPE) }
		);
	}

	async function handed() {
		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		if (answered.data.profile === null) throw new Error('the Donation page drew no profile');
		return answered.data.profile.messages;
	}

	it('hands the newest six, how many there are, and where the next six start', async () => {
		await notes(8);

		const messages = await handed();

		expect(messages.messages.map((m) => m.note)).toEqual([
			'day 8',
			'day 7',
			'day 6',
			'day 5',
			'day 4',
			'day 3'
		]);
		expect(messages.messages[0]).toEqual({
			name: 'Maya R.',
			note: 'day 8',
			receivedAt: '2026-09-08T00:00:00.000Z'
		});
		expect(messages.total).toBe(8);
		expect(messages.next).toEqual(expect.any(String));
	});

	it('sends no byte of a hidden note to the browser', async () => {
		const [hidden] = await notes(3);
		await messagesRead.setNoteHidden(db, hidden ?? '', true, new Date());

		const answered = await visit();

		const sent = JSON.stringify(answered.data);
		expect(sent).not.toContain('day 1');
		expect(sent).toContain('day 2');
		if (answered.data.kind === 'page') expect(answered.data.profile?.messages.total).toBe(2);
	});

	it('answers Show more messages with the next six, kept by no one', async () => {
		await notes(8);
		const { next } = await handed();

		const response = await more(`?after=${encodeURIComponent(next ?? '')}`);

		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('no-store');
		const body = (await response.json()) as { kind: string; messages: { note: string }[] };
		expect(body).toMatchObject({ kind: 'messages', total: 8, next: null });
		expect(body.messages.map((m) => m.note)).toEqual(['day 2', 'day 1']);
	});

	it('sends no hidden note on Show more messages either', async () => {
		const ids = await notes(8);
		await messagesRead.setNoteHidden(db, ids[0] ?? '', true, new Date());
		const { next } = await handed();

		const response = await more(`?after=${encodeURIComponent(next ?? '')}`);

		const sent = await response.text();
		expect(sent).toContain('day 2');
		expect(sent).not.toContain('day 1');
	});

	it.each([
		{ why: 'the stored page fails the read rule', breakPage: publishUnreadable },
		{
			why: 'the served config refuses',
			breakPage: () => run(stmt('delete from org_profile')).then(() => undefined)
		}
	])('lists nothing where / draws no messages because $why', async ({ breakPage }) => {
		await notes(8);
		const { next } = await handed();
		await breakPage();

		for (const search of ['', `?after=${encodeURIComponent(next ?? '')}`]) {
			const response = await more(search);

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({
				kind: 'messages',
				messages: [],
				total: 0,
				next: null
			});
		}
	});

	it('lists nothing, and makes no page, where the Donation page has never been made', async () => {
		const response = await more('');

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			kind: 'messages',
			messages: [],
			total: 0,
			next: null
		});
		expect(await donationPageRows()).toBe(0);
	});

	it('answers 400 for a place in the list it never handed out', async () => {
		const response = await more('?after=not-a-cursor');

		expect(response.status).toBe(400);
		expect(response.headers.get('cache-control')).toBe('no-store');
	});

	it('answers 400 for a place in the list dated past any date', async () => {
		const pastAnyDate = Buffer.from('9000000000000000.1').toString('base64url');

		const response = await more(`?after=${pastAnyDate}`);

		expect(response.status).toBe(400);
	});

	it('answers a failed read as a refusal, which the section says, rather than an error the page is swapped for', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const failure = new Error('the read failed');
		vi.spyOn(messagesRead, 'readShownMessages').mockRejectedValueOnce(failure);
		await ensureDonationPage(db);

		const response = await more('');

		expect(response.status).toBe(500);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(await response.json()).toEqual({ kind: 'refused' });
		expect(logged).toHaveBeenCalledWith(expect.stringContaining('show more'), failure);
	});

	// the section's budget is the page's: a press that had a meter of its own would leave a caller
	// the page's whole budget on top of the press's.
	describe('the meter', () => {
		/** asks `ask` until it is refused, and how many it answered first. */
		async function answeredBeforeRefused(ask: (turn: number) => Promise<number>) {
			for (let answered = 0; answered < 200; answered += 1) {
				if ((await ask(answered)) === 429) return answered;
			}
			throw new Error('200 asks and the limiter refused none of them');
		}

		it('is the donor page’s: presses and views from one address spend one budget', async () => {
			const alone = await answeredBeforeRefused(
				async () => (await more('', '203.0.113.92')).status
			);

			const together = await answeredBeforeRefused(async (turn) =>
				turn % 2 === 0
					? (await more('', '203.0.113.93')).status
					: (await visit(STRIPE, { [CLIENT_IP_HEADER]: '203.0.113.93' })).status
			);

			expect(alone).toBeGreaterThan(1);
			expect(together).toBe(alone);
		});

		it('refuses a press once views have spent the budget', async () => {
			await answeredBeforeRefused(
				async () => (await visit(STRIPE, { [CLIENT_IP_HEADER]: '203.0.113.94' })).status
			);

			expect((await more('', '203.0.113.94')).status).toBe(429);
		});
	});
});

describe('program photos on the / chooser', () => {
	it('are handed by program id for the programs that have one, and drawn by the photo’s id', async () => {
		const photo = await createImage(
			db,
			{ kind: 'photo', contentType: 'image/webp', width: 1600, height: 1067, alt: null },
			new Uint8Array([1])
		);
		const [food] = await db
			.insert(program)
			.values({ name: 'Food bank', imageId: photo })
			.returning({ id: program.id });
		await activePrograms('Winter shelter');

		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view.programPhotos).toEqual({ [food?.id ?? '']: photo });
		const chooser = area(markup(answered.data), 'chooser');
		expect(chooser.match(/<img[^>]*src="\/image\/[^"]*"/g)).toEqual([
			expect.stringContaining(`src="/image/${photo}"`)
		]);
	});

	it('hand none for an archived program’s photo, beside a chooser that is drawn', async () => {
		const photo = await createImage(
			db,
			{ kind: 'photo', contentType: 'image/webp', width: 1600, height: 1067, alt: null },
			new Uint8Array([1])
		);
		await db.insert(program).values({
			name: 'Old roof fund',
			imageId: photo,
			status: 'archived',
			archivedAt: new Date()
		});
		await activePrograms('Food bank', 'Winter shelter');

		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(area(markup(answered.data), 'chooser')).toContain('Winter shelter');
		expect(answered.data.view.programPhotos).toEqual({});
		expect(markup(answered.data)).not.toContain(photo);
	});
});

describe('the organisation’s social links on /', () => {
	it('are the profile’s, in its order, in the org info block', async () => {
		await saveProfile(db, {}, [
			'https://instagram.com/hopefoundation',
			'https://facebook.com/hope'
		]);

		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view.org.info.socialLinks).toEqual([
			{ platform: 'instagram', href: 'https://instagram.com/hopefoundation' },
			{ platform: 'facebook', href: 'https://facebook.com/hope' }
		]);
		const html = markup(answered.data);
		const info = html.slice(html.indexOf('<footer'));
		expect(info.indexOf('instagram.com/hopefoundation')).toBeLessThan(
			info.indexOf('facebook.com/hope')
		);
	});

	it('are none where the profile holds none', async () => {
		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view.org.info.socialLinks).toEqual([]);
	});
});

describe('the share message / sends', () => {
	it('is the page’s own where it holds one', async () => {
		await visit();
		const row = await first<{ published: string }>(
			stmt(`select published from page where type = 'donation_page'`)
		);
		if (!row) throw new Error('the Donation page was not made');
		await run(
			stmt(
				`update page set published = ? where type = 'donation_page'`,
				JSON.stringify({ ...JSON.parse(row.published), shareMessage: 'Warm a family tonight.' })
			)
		);
		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.view.sharing.message).toBe('Warm a family tonight.');
	});
});

/** the brand colour the page root sets, read off the drawn page as the browser receives it. */
function brandColour(html: string): string | null {
	const root = /<div[^>]*data-donate-root[^>]*>/.exec(html)?.[0];
	if (root === undefined) throw new Error('the page drew no root');
	return /--donate-primary:([^;"]*)/.exec(root)?.[1] ?? null;
}

describe('the colour / is drawn in', () => {
	it('is the form’s own where the profile holds none', async () => {
		expect(brandColour(markup((await visit()).data))).toBeNull();
	});

	it('is the profile’s brand colour', async () => {
		await saveProfile(db, { brand_colour: '#1d6b4f' });
		expect(brandColour(markup((await visit()).data))).toBe('#1d6b4f');
	});
});

describe('a published Donation page the read rule refuses', () => {
	async function publish(document: unknown): Promise<string> {
		await visit();
		await run(
			stmt(`update page set published = ? where type = 'donation_page'`, JSON.stringify(document))
		);
		const row = await first<{
			form_id: string;
		}>(stmt(`select form_id from page where type = 'donation_page'`));
		if (!row) throw new Error('no Donation page was made');
		return row.form_id;
	}

	/** a spy on the log the refusal is written to, holding back what it prints. */
	function logged() {
		return vi.spyOn(console, 'error').mockImplementation(() => {});
	}

	it.each([
		{ why: 'missing its shape', document: {} },
		{
			why: 'holding a lede its type forbids',
			document: { ...defaultDonationPage(), lede: 'only a campaign has a lede' }
		}
	])('draws the donation box alone when $why, and logs it', async ({ document }) => {
		const formId = await publish(document);
		const log = logged();

		const answered = await visit();
		expect(answered.status).toBe(200);
		if (answered.data.kind !== 'plain') throw new Error(`drew ${answered.data.kind}`);
		expect(answered.data.config.formId).toBe(formId);
		const html = markup(answered.data);
		expect(html).toContain('$25');
		expect(html).not.toContain('data-area="title"');
		expect(log).toHaveBeenCalledWith(
			expect.stringContaining('fails the read rule'),
			expect.any(String)
		);
	});

	it('shows a donor no staff link under the donation box drawn alone', async () => {
		await publish({});
		logged();
		const answered = await visit();
		expect(answered.data.kind).toBe('plain');
		expect(markup(answered.data)).not.toContain('href="/admin"');
	});
});

/** the loader's own response where it answers with one (a redirect), and its status and location. */
async function redirected(vars: Record<string, string> = STRIPE) {
	const request = new Request(`${OWN}/`);
	const answered = (await handler.query(request, {
		requestContext: requestContext({ env: envWith(vars), deferred: createDeferredWork(), client }),
		generateMiddlewareResponse: async (query) => {
			const result = await query(request);
			if (result instanceof Response) return result;
			return new Response(null, { status: result.statusCode });
		}
	})) as Response;
	return { status: answered.status, location: answered.headers.get('location') };
}

describe('/ where the served config refuses', () => {
	/** the page's settings row taken off, which is a set-up organisation whose page is off. */
	async function takeThePageOff() {
		await donationFormId();
		await run(stmt(`update form set status = 'draft'`));
	}

	// a set-up organisation whose page is off or failed is the deployment being unfinished rather
	// than the link wrong, and the donor is told the same thing either way: there is nothing they can
	// do about which of the two it is. it is not forwarded to the dashboard.
	it('draws the notice with a 404 nothing keeps, and names nobody in the tab', async () => {
		await takeThePageOff();
		const answered = await visit();
		expect(answered.status).toBe(404);
		expect(answered.headers.get('cache-control')).toBe('no-store');
		expect(markup(answered.data)).toContain(NO_FORM);
		expect(markup(answered.data)).not.toContain('/admin');
		expect(donatePage.meta({ loaderData: answered.data } as unknown as Route.MetaArgs)).toEqual([
			{ title: 'Donate' }
		]);
	});

	it('does not forward a set-up organisation’s refusal to the dashboard', async () => {
		await takeThePageOff();
		const answered = await redirected();
		expect(answered.status).toBe(404);
		expect(answered.location).toBeNull();
	});

	// the first visitor to a fresh install has nothing to be shown and is sent to set it up. the
	// check is `identityMissing` ($lib/server/org/identity.ts), the registered name and EIN a page
	// cannot go live without.
	it.each([
		['no organisation row', 'delete from org_profile'],
		['no EIN', 'update org_profile set tax_id = NULL']
	])('forwards to the dashboard with a temporary redirect with %s', async (_why, sql) => {
		await donationFormId();
		await run(stmt(sql));
		const answered = await redirected();
		expect(answered.status).toBe(302);
		expect(answered.location).toBe('/admin');
	});
});

describe('a deployment with no website', () => {
	it('answers / with no site row', async () => {
		await run(stmt('delete from site'));

		expect((await visit()).status).toBe(200);
	});
});

describe('/ after the editor’s presses', () => {
	const editorRoute = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/donation-page', module: editor }
	]);
	const previewRoute = mountRoutes([{ path: 'preview/:pageId', module: preview }]);
	const giftRoute = mountRoutes([
		{ path: 'api/v1', module: surface },
		{ path: 'forms/:id/donations', module: gifts }
	]);
	let session: string;
	/** the deployment the editor is pressed on: the organisation's row, processor keys and mail. */
	let finished: Env;

	beforeAll(async () => {
		session = await signIn(db);
	});

	beforeEach(async () => {
		finished = await finishSetup(PASSWORD);
	});

	/** a press on the Donation page's edit page, drawn at the version the page holds now. */
	async function press(which: string, fields: Record<string, string> = {}) {
		const [row] = await db.select().from(page);
		if (!row) throw new Error('there is no Donation page to press on');
		const body = new FormData();
		body.set(WHICH_FORM, which);
		body.set(RECORD_VERSION, String(row.updatedAt.getTime()));
		for (const [name, value] of Object.entries(fields)) body.set(name, value);
		const response = await editorRoute(
			new Request(`${ORIGIN}/admin/donation-page`, {
				method: 'POST',
				headers: { cookie: session },
				body
			}),
			{ env: finished }
		);
		expect(response.status).toBe(200);
	}

	/** the draft's donation settings saved from the edit page's Donation settings card: $200 to $20,000. */
	const saveSettings = () =>
		press('donation-page-giving', {
			program_mode: 'none',
			program_id: '',
			min_minor: '200',
			max_minor: '20000',
			'suggested_amounts[0]': '250'
		});

	async function documents() {
		const [row] = await db.select().from(page);
		if (!row) throw new Error('there is no Donation page to read');
		return { draft: JSON.parse(row.draft), published: JSON.parse(row.published ?? 'null') };
	}

	/** the draft's share message, as the editor's share message sheet leaves it. */
	async function draftMessage(message: string) {
		const [row] = await db.select().from(page);
		if (!row) throw new Error('there is no Donation page to write');
		await db
			.update(page)
			.set({
				draft: JSON.stringify({ ...JSON.parse(row.draft), shareMessage: message }),
				updatedAt: new Date(row.updatedAt.getTime() + 1_000)
			})
			.where(eq(page.id, row.id));
	}

	async function drawn() {
		const answered = await visit();
		if (answered.data.kind !== 'page') throw new Error(`drew ${answered.data.kind}`);
		return answered.data.view;
	}

	/** a network of its own for each gift, so the endpoint's meter never answers for the amount. */
	let callers = 0;
	/** what the gift endpoint answers a card gift of `amountMinor` on the Donation page's row. */
	async function giftOf(amountMinor: number): Promise<{ status: number; message: string }> {
		const { config } = await drawn();
		callers += 1;
		const response = await giftRoute(
			new Request(`${OWN}/api/v1/forms/${config.formId}/donations`, {
				method: 'POST',
				headers: {
					origin: OWN,
					accept: 'application/json',
					'content-type': 'application/json',
					[CLIENT_IP_HEADER]: `2001:db8:${1000 + callers}::1`
				},
				body: JSON.stringify({
					formId: config.formId,
					amountMinor,
					currency: 'USD',
					frequency: 'one_time',
					method: 'card',
					coversFee: false,
					email: 'ada@example.org',
					firstName: 'Ada',
					lastName: 'Okafor',
					consentedToContact: false,
					turnstileToken: 'tok'
				})
			}),
			{ env: envWith(STRIPE) }
		);
		const { message } = (await response.json()) as { message: string };
		return { status: response.status, message };
	}

	it('draws the draft only once it is published', async () => {
		await visit();
		await draftMessage('Keep Elm Street warm this winter.');
		expect((await drawn()).sharing.message).toBe('Donate to Hope Foundation');

		await press('page-publish');
		expect((await drawn()).sharing.message).toBe('Keep Elm Street warm this winter.');
	});

	/** the page the editor's preview draws, as its document hands it to the browser. */
	async function previewed(): Promise<string> {
		const [row] = await db.select().from(page);
		if (!row) throw new Error('there is no Donation page to preview');
		await edgeCache().put(
			new Request(`${ORIGIN}/__recurring-cadences`),
			new Response(JSON.stringify(['one_time', 'yearly']), {
				headers: { 'content-type': 'application/json', 'cache-control': 'max-age=300' }
			})
		);
		const response = await previewRoute(
			new Request(`${ORIGIN}/preview/${row.id}`, { headers: { cookie: session } }),
			{ env: envWith(STRIPE) }
		);
		expect(response.status).toBe(200);
		const loaderData = (await response.json()) as PreviewRoute.ComponentProps['loaderData'];
		return inRouter(`/preview/${row.id}`, () =>
			createElement(preview.default, { loaderData } as unknown as PreviewRoute.ComponentProps)
		);
	}

	it('shows the draft’s heading in the preview, and on / only once published', async () => {
		await visit();
		const [row] = await db.select().from(page);
		if (!row) throw new Error('there is no Donation page to write');
		await db
			.update(page)
			.set({
				draft: JSON.stringify({ ...JSON.parse(row.draft), heading: 'Give to Elm Street' }),
				updatedAt: new Date(row.updatedAt.getTime() + 1_000)
			})
			.where(eq(page.id, row.id));
		// the heading is the donation box's own under the profile head, the name the page's title.
		expect(area(await previewed(), 'box')).toContain('>Give to Elm Street</h2>');
		expect(area(await previewed(), 'title')).toContain('>Hope Foundation</h1>');
		expect(area(markup((await visit()).data), 'box')).not.toContain('Give to Elm Street');

		await press('page-publish');
		expect(area(markup((await visit()).data), 'box')).toContain('>Give to Elm Street</h2>');
	});

	it('keeps drawing the published page through Discard changes', async () => {
		await visit();
		await draftMessage('Keep Elm Street warm this winter.');

		await press('page-discard');

		expect((await drawn()).sharing.message).toBe('Donate to Hope Foundation');
	});

	it('serves the draft’s donation settings only once published', async () => {
		const opened = (await drawn()).config;
		await saveSettings();
		expect((await drawn()).config).toEqual(opened);

		await press('page-publish');
		expect((await drawn()).config).toMatchObject({
			minAmountMinor: 20_000,
			maxAmountMinor: 2_000_000,
			currencies: [{ suggestedAmountsMinor: [25_000] }]
		});
	});

	it('draws the current default, with no heading of its own and sharing its title, after Reset', async () => {
		await saveProfile(db, { brand_colour: '#225588' });
		await visit();
		const [row] = await db.select().from(page);
		if (!row) throw new Error('there is no Donation page to write');
		await db
			.update(page)
			.set({
				draft: JSON.stringify({
					...JSON.parse(row.draft),
					heading: 'Give to Elm Street',
					shareMessage: 'Keep Elm Street warm this winter.'
				}),
				updatedAt: new Date(row.updatedAt.getTime() + 1_000)
			})
			.where(eq(page.id, row.id));
		await press('page-publish');
		expect((await drawn()).page.heading).toBe('Give to Elm Street');
		expect((await drawn()).sharing.message).toBe('Keep Elm Street warm this winter.');

		await press('page-reset');

		const view = await drawn();
		expect(view.page.heading).toBe(defaultDonationPage().heading);
		expect(view.look).toEqual({ brandColour: '#225588' });
		expect(view.sharing.message).toBe('Donate to Hope Foundation');
	});

	it.each([
		[
			'Open on monthly',
			'open_on_monthly',
			{ openOnMonthly: true, dedicationOn: false },
			{ monthly: true }
		],
		[
			'Dedication on by default',
			'dedication_on',
			{ openOnMonthly: false, dedicationOn: true },
			{ dedication: true }
		]
	])(
		'opens the box with “%s” only once a save ticking it is published',
		async (_, box, switches, opening) => {
			await visit();
			await press('donation-page-settings', { share_message: '', [box]: 'on' });

			const saved = await documents();
			expect(saved.draft.switches).toEqual(switches);
			expect(saved.published.switches).toEqual({ openOnMonthly: false, dedicationOn: false });
			expect((await drawn()).opening).toBeUndefined();

			await press('page-publish');
			expect((await drawn()).opening).toEqual(opening);
		}
	);

	it('checks a gift against the published donation settings, never the draft’s', async () => {
		await visit();
		await saveSettings();
		// $50 is inside the live $1–$10,000 and under the draft's $200; $15,000 the other way round.
		// a gift inside the bounds goes on to the spam check, which refuses it: this env sets no
		// turnstile keys, so the check is ALTCHA, and the gift carries no solution.
		const passedBounds = { status: 403, message: expect.stringContaining('`altchaPayload`') };
		const outside = (amount: number, range: string) => ({
			status: 400,
			message: `\`amountMinor\` is ${amount}, outside this form's range of ${range} minor units.`
		});
		expect(await giftOf(5_000)).toEqual(passedBounds);
		expect(await giftOf(1_500_000)).toEqual(outside(1_500_000, '100 to 1000000'));

		await press('page-publish');

		expect(await giftOf(5_000)).toEqual(outside(5_000, '20000 to 2000000'));
		expect(await giftOf(1_500_000)).toEqual(passedBounds);
	});
});

describe('the limit on GET /', () => {
	/** views the page from `ip` until refused, or fails loudly rather than asserting nothing. */
	async function untilRefused(ip: string) {
		for (let i = 0; i < 50; i++) {
			const answered = await visit(STRIPE, { [CLIENT_IP_HEADER]: ip });
			if (answered.status === 429) return answered;
		}
		throw new Error(`50 views from ${ip} and the limiter refused none of them`);
	}

	it('refuses a caller who has viewed too often with the plain notice', async () => {
		const refused = await untilRefused('203.0.113.90');

		expect(refused.data.kind).toBe('refused');
		expect(markup(refused.data)).toContain(NO_FORM);
		// a limited caller is never sent on to the dashboard, and is shown no staff link.
		expect(markup(refused.data)).not.toContain('href="/admin"');
		expect(refused.headers.get('retry-after')).toBe('60');
		expect(refused.headers.get('cache-control')).toBe('no-store');
	});

	// the page is made on first need, so a refused view that reached the loader would write one.
	it('refuses before the page is read or made', async () => {
		await untilRefused('203.0.113.91');
		await run(stmt(`delete from page where type = 'donation_page'`));

		const refused = await visit(STRIPE, { [CLIENT_IP_HEADER]: '203.0.113.91' });

		expect(refused.status).toBe(429);
		expect(await donationPageRows()).toBe(0);
	});
});

/** the id of the settings row the Donation page owns, made on first need by the visit. */
async function donationFormId(): Promise<string> {
	await visit();
	const row = await first<{
		form_id: string;
	}>(stmt(`select form_id from page where type = 'donation_page'`));
	if (!row) throw new Error('no Donation page was made');
	return row.form_id;
}

/** publishes a document the read rule refuses, so / draws the donation box alone. */
async function publishUnreadable(): Promise<void> {
	await visit();
	await run(stmt(`update page set published = '{}' where type = 'donation_page'`));
	vi.spyOn(console, 'error').mockImplementation(() => {});
}

describe('what / lets be kept', () => {
	// the amounts and settings drawn here are the page as it is now, and a kept copy would show a
	// donor figures the operator has since changed.
	it('lets nothing keep the drawn page', async () => {
		const answered = await visit();
		expect(answered.data.kind).toBe('page');
		expect(answered.headers.get('cache-control')).toBe('no-store');
	});

	it('lets nothing keep the donation box drawn alone', async () => {
		await publishUnreadable();
		const answered = await visit();
		expect(answered.data.kind).toBe('plain');
		expect(answered.headers.get('cache-control')).toBe('no-store');
	});
});

describe('a donor back on / from authorizing their gift', () => {
	// the stamp is all the server can see of a return — the token is the card's to claim once the
	// flow starts — and it is what keeps the first paint from showing an empty donation form to a
	// donor who may already have paid.
	it('draws the resume takeover rather than the amount step', async () => {
		const formId = await donationFormId();
		const answered = await visit(STRIPE, {}, `?${RESUME_FORM_PARAM}=${formId}`);
		expect(answered.data).toMatchObject({ resuming: true });
		const shown = shownStep(markup(answered.data));
		expect(shown).toContain(RESUMING_HEADING);
		expect(shown).not.toContain(STEP_HEADINGS[0]);
	});

	// a return address saved before the page moved to `/` still completes: /donate forwards with its
	// query string, and the page reads the stamp off the address it lands on.
	it('draws the takeover for a return through the old /donate address', async () => {
		const formId = await donationFormId();
		const forwarded = oldAddress.loader({
			request: new Request(`${OWN}/donate?${RESUME_FORM_PARAM}=${formId}&token=abc`)
		} as Parameters<typeof oldAddress.loader>[0]);
		expect(forwarded.status).toBe(308);
		const landed = new URL(forwarded.headers.get('location') ?? '', OWN);
		expect(landed.pathname).toBe('/');

		const answered = await visit(STRIPE, {}, landed.search);

		expect(answered.data).toMatchObject({ resuming: true });
		expect(shownStep(markup(answered.data))).toContain(RESUMING_HEADING);
	});

	it('draws the takeover on the donation box drawn alone', async () => {
		const formId = await donationFormId();
		await publishUnreadable();
		const answered = await visit(STRIPE, {}, `?${RESUME_FORM_PARAM}=${formId}`);
		expect(answered.data).toMatchObject({ kind: 'plain', resuming: true });
		expect(shownStep(markup(answered.data))).toContain(RESUMING_HEADING);
	});

	// a return is claimed by the settings row it names and by nothing else: the stamp may have been
	// left on a link by a form embedded on the organisation's own site.
	it('draws the amount step for a stamp naming another form', async () => {
		await donationFormId();
		const answered = await visit(STRIPE, {}, `?${RESUME_FORM_PARAM}=frm_donorpage000002`);
		expect(answered.data).toMatchObject({ resuming: false });
		const shown = shownStep(markup(answered.data));
		expect(shown).toContain(STEP_HEADINGS[0]);
		expect(shown).not.toContain(RESUMING_HEADING);
	});

	it('draws the amount step where there is no stamp', async () => {
		const shown = shownStep(markup((await visit()).data));
		expect(shown).toContain(STEP_HEADINGS[0]);
		expect(shown).not.toContain(RESUMING_HEADING);
	});
});

describe('what re-reads / under a gift in progress', () => {
	/** react router's question about this route, for a move from / to `next`. */
	function asked(
		next: string,
		extra: Partial<ShouldRevalidateFunctionArgs> = {}
	): ShouldRevalidateFunctionArgs {
		return {
			currentUrl: new URL('/', OWN),
			currentParams: {},
			nextUrl: new URL(next, OWN),
			nextParams: {},
			defaultShouldRevalidate: true,
			...extra
		};
	}

	// the card builds its checkout from the config the loader returns and stops it when a new one
	// arrives, and this route draws one page whose settings row never changes under it.
	it('keeps the config for a navigation that stays on the page', () => {
		expect(donatePage.shouldRevalidate(asked('/?utm_source=mail'))).toBe(false);
	});

	it('keeps the config for a submission on the page', () => {
		const posted = asked('/', {
			formMethod: 'POST',
			formAction: '/',
			formData: new FormData(),
			actionStatus: 200
		});
		expect(donatePage.shouldRevalidate(posted)).toBe(false);
	});

	// a navigation after the card claimed a return leaves a stamped address behind, and a re-read
	// there would answer `resuming: false` under the takeover the flow is showing.
	it('keeps the config when the resume stamp leaves the address', () => {
		const stamped = asked('/', {
			currentUrl: new URL(`/?${RESUME_FORM_PARAM}=frm_donorpage000001`, OWN)
		});
		expect(donatePage.shouldRevalidate(stamped)).toBe(false);
	});

	it('keeps the config for a revalidate on the same address', () => {
		expect(donatePage.shouldRevalidate(asked('/'))).toBe(false);
	});
});
