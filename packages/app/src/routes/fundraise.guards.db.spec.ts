import * as imageRoute from './image.$id';
import * as review from './_app.admin.supporter-pages.$id.review';
import { supporterBlock, supporterReview } from '$lib/server/db/schema';
import { decideReviews } from '$lib/server/supporters/review';
import { eq, isNull } from 'drizzle-orm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createDb, type Db } from '$lib/server/db/client';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { WHICH_FORM } from '$lib/forms/definition';
import {
	IMAGE_BYTES_MAX,
	image,
	page as pageRow,
	supporter,
	supporterLink,
	supporterPage
} from '$lib/server/db/schema';
import { pngHeader } from '$lib/server/images/headers.testing';
import { UPLOAD_MAX } from '$lib/server/images/intake';
import { setSupporterFundraisersEnabled } from '$lib/server/org/queries';
import { gift, noteGift } from '$lib/server/pages/settled-gifts.testing';
import { createDeferredWork } from '$lib/server/runtime/deferred';
import { APP_NAME } from '$lib/app-name';
import { CLIENT_IP_HEADER } from '$lib/server/runtime/client-ip';
import { SPEC_RATE_LIMITS } from '$lib/server/runtime/rate-limiter.testing';
import { hideFundraiser } from '$lib/server/supporters/admin';
import { endOwnFundraiser } from '$lib/server/supporters/pages';
import { writeResendTicket } from '$lib/server/supporters/resend-ticket';
import { supporterSessionCookieName } from '$lib/server/supporters/session';
import { PHOTO_NOT_STORED } from '$lib/supporter/area/copy';
import { PHOTO_FILE_FIELD } from '$lib/supporter/area/forms';
import { PHOTO_WIDTH_MIN } from '$lib/supporter/area/photo-crop';
import { mountRoutes } from '../route-request.testing';
import {
	call,
	cookieJar,
	form,
	freshSupporterDeployment,
	lastWork,
	liveFundraiser,
	openLink,
	ORIGIN,
	postStart,
	request,
	STARTED,
	supporterEnv,
	tokenIn,
	visitFundraiser
} from '../supporter-routes.testing';
import { formBody, page, signInAsDeployer, signInAsMember } from '../webhook-routes.testing';
import * as adminLayout from './_app';
import * as admin from './_app.admin.campaigns._index';
import * as frame from './_supporter';
import * as edit from './_supporter.fundraise.pages.$id._index';
import * as list from './_supporter.fundraise.pages._index';
import * as next from './_supporter.fundraise.pages.new';
import * as profile from './_supporter.fundraise.profile';
import * as fundraiserPage from './f.$slug';
import * as fundraiserMessages from './f.$slug.messages';
import * as preview from './admin.supporter-pages.$id.preview';
import * as start from './fundraise._index';
import * as open from './fundraise.open';
import * as photo from './fundraise.photo';
import * as sent from './fundraise.sent';
import * as signIn from './fundraise.sign-in';
import * as signOut from './fundraise.sign-out';

// who may open what under /fundraise and on Supporter campaigns, against the real database through the
// route modules: a supporter's session opens no staff screen and a staff session no supporter's, a
// supporter opens only their own pages, a mailed link opens once and for an hour, "Email me a link"
// answers the same for every address, and no supporter screen carries a donor's details. the
// journey these guard is ./fundraise.journey.db.spec.ts.

type Message = { to: string; subject: string; html: string; text: string };

const mailed = vi.hoisted(() => [] as Message[]);
const mailResult = vi.hoisted(() => ({
	current: { ok: true as const } as
		| { ok: true }
		| { ok: false; reason: 'connect_failed'; detail: string; indeterminate: boolean }
}));

vi.mock('$lib/server/email/factory', () => ({
	createEmailProvider: () => ({
		async send(message: Message) {
			mailed.push(message);
			return mailResult.current;
		}
	})
}));

let db: Db;
beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	mailed.length = 0;
	mailResult.current = { ok: true };
	for (const table of ['auth_session', 'auth_user']) await run(stmt(`delete from ${table}`));
	await freshSupporterDeployment();
});

const adminScreen = page('admin/campaigns', admin);
const previewScreen = mountRoutes([{ path: 'admin/supporter-pages/:id/preview', module: preview }]);

/** the supporter's own pages, asked for with `cookie`. */
function ownPages(cookie: string) {
	return call(list.loader, request('/fundraise/pages', { cookie }));
}

describe('a supporter’s session at /admin', () => {
	const adminEndpoint = mountRoutes([
		{ path: undefined, module: adminLayout },
		{ path: 'admin/supporter-pages/:id/review', module: review }
	]);
	const endWith = async (cookie: string, pageId: string, env: Env, message = '') => {
		const deferred = createDeferredWork();
		const res = await adminEndpoint(
			new Request(`${ORIGIN}/admin/supporter-pages/${pageId}/review`, {
				method: 'POST',
				headers: { cookie, origin: ORIGIN },
				body: formBody({ [WHICH_FORM]: 'supporter-page-end', page_id: pageId, message })
			}),
			{ env, deferred }
		);
		await deferred.settled();
		return res;
	};

	it('opens neither Supporter campaigns nor its preview, and a press with it ends nothing', async () => {
		const { browser, pageId, slug } = await liveFundraiser(db, mailed);
		const cookie = browser.header();

		const listed = await adminScreen.get('/admin/campaigns?tab=supporters', cookie);
		expect(listed.status).toBe(303);
		expect(listed.headers.get('location')).toMatch(/^\/login/);

		const previewed = await previewScreen(
			request(`/admin/supporter-pages/${pageId}/preview`, { cookie }),
			{ env: supporterEnv() }
		);
		expect(previewed.status).toBe(303);
		expect(previewed.headers.get('location')).toMatch(/^\/login/);

		const pressed = await adminScreen.post(
			'/admin/campaigns',
			cookie,
			formBody({ [WHICH_FORM]: 'supporter-page-bulk', ids: pageId, message: '' })
		);
		expect(pressed.status).toBe(303);
		mailed.length = 0;
		const ended = await endWith(cookie, pageId, supporterEnv(), 'No');
		expect(ended.status).toBe(303);
		const publicPage = await visitFundraiser(slug);
		expect(publicPage.status).toBe(200);
		expect(publicPage.data).toMatchObject({ kind: 'live' });
		expect(mailed).toEqual([]);
	});

	it('refuses staff ending a pending campaign and mails nobody', async () => {
		await postStart(cookieJar());
		mailed.length = 0;
		const [pending] = await db.select({ id: supporterPage.id }).from(supporterPage);
		if (!pending) throw new Error('the start wrote no page');
		const member = await signInAsMember(db);
		const refused = await endWith(member, pending.id, supporterEnv(), 'Closing');
		expect(refused.status).toBe(400);
		expect(await refused.json()).toMatchObject({
			form: {
				id: 'supporter-page-end',
				result: { error: { '': ['Choose a live campaign to end.'] } }
			}
		});
		expect(
			await db.select({ id: supporterPage.id, status: supporterPage.status }).from(supporterPage)
		).toEqual([{ id: pending.id, status: 'pending' }]);
		expect(mailed).toEqual([]);
	});

	it('returns pageId on 400 validation error and 404 for unknown page_id when ending', async () => {
		const { pageId, slug } = await liveFundraiser(db, mailed);
		mailed.length = 0;
		const member = await signInAsMember(db);

		const tooLong = await endWith(member, pageId, supporterEnv(), 'x'.repeat(501));
		expect(tooLong.status).toBe(400);
		expect(await tooLong.json()).toMatchObject({
			pageId,
			form: {
				id: 'supporter-page-end',
				result: { error: { message: ['must be at most 500 characters'] } }
			}
		});

		expect((await visitFundraiser(slug)).data).toMatchObject({ kind: 'live' });
		expect(mailed).toEqual([]);

		const missing = await endWith(member, '019fb600-0000-7000-8000-00000000dead', supporterEnv());
		expect(missing.status).toBe(404);
		expect(await missing.json()).toMatchObject({
			pageId: '019fb600-0000-7000-8000-00000000dead',
			form: { id: 'supporter-page-end' }
		});
		expect(mailed).toEqual([]);
	});

	it('falls back to APP_NAME, omits pageUrl and logs when BETTER_AUTH_URL is unset, and logs mail refusals', async () => {
		const first = await liveFundraiser(db, mailed);
		mailed.length = 0;
		const member = await signInAsMember(db);
		await run(stmt('delete from org_profile'));
		const { BETTER_AUTH_URL: _removed, ...unpinned } = supporterEnv();
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		onTestFinished(() => logged.mockRestore());

		const unpinnedRes = await endWith(member, first.pageId, unpinned);
		expect(unpinnedRes.status).toBe(200);
		expect(mailed).toHaveLength(1);
		expect(mailed[0]?.text).toContain(`Your campaign was ended by ${APP_NAME}.`);
		expect(mailed[0]?.text).not.toContain('View your page');
		expect(logged.mock.calls.flat().join(' ')).toContain(
			'supporter campaign ended email link omitted:'
		);

		const second = await liveFundraiser(db, mailed, {
			...STARTED,
			email: 'ben@example.org',
			title: 'Second run'
		});
		mailed.length = 0;
		logged.mockClear();
		mailResult.current = {
			ok: false,
			reason: 'connect_failed',
			detail: 'SMTP_HOST could not be reached.',
			indeterminate: false
		};

		const refusedMailRes = await endWith(member, second.pageId, supporterEnv());
		expect(refusedMailRes.status).toBe(200);
		expect(await refusedMailRes.json()).toMatchObject({ landed: 'ended', pageId: second.pageId });
		expect(logged.mock.calls.flat().join(' ')).toContain('connect_failed');
	});
});

describe('the staff preview of a fundraiser', () => {
	it('draws a hidden page for a member, with no donation box, and 404s an unknown id', async () => {
		const { pageId } = await liveFundraiser(db, mailed);
		await hideFundraiser(db, pageId, 'spam', new Date());
		const member = await signInAsMember(db);
		const drawn = await previewScreen(
			request(`/admin/supporter-pages/${pageId}/preview`, { cookie: member }),
			{ env: supporterEnv() }
		);
		expect(drawn.status).toBe(200);
		expect(await drawn.json()).toMatchObject({
			fundraiser: { title: 'Run for the shelter', name: 'Maya Rivera' },
			fundraiserEntry: false
		});
		const unknown = await previewScreen(
			request('/admin/supporter-pages/019fb600-0000-7000-8000-00000000dead/preview', {
				cookie: member
			}),
			{ env: supporterEnv() }
		);
		expect(unknown.status).toBe(404);
	});

	it('says over a hidden page that visitors do not see it, with staff’s note, and over a live one nothing', async () => {
		const { pageId } = await liveFundraiser(db, mailed);
		const member = await signInAsMember(db);
		const drawn = async () => {
			const loaded = await previewScreen(
				request(`/admin/supporter-pages/${pageId}/preview`, { cookie: member }),
				{ env: supporterEnv() }
			);
			const loaderData = await loaded.json();
			return {
				loaderData,
				markup: renderToStaticMarkup(createElement(preview.default, { loaderData } as never))
			};
		};

		const livePage = await drawn();
		expect(livePage.loaderData).toMatchObject({ staffNotice: { hidden: false, note: null } });
		expect(livePage.markup).not.toContain('Hidden from visitors');

		await hideFundraiser(db, pageId, 'Reported twice by donors', new Date());
		const hiddenPage = await drawn();
		expect(hiddenPage.loaderData).toMatchObject({
			staffNotice: { hidden: true, note: 'Reported twice by donors' }
		});
		expect(hiddenPage.markup).toContain('Hidden from visitors');
		expect(hiddenPage.markup).toContain('Reported twice by donors');
	});

	// Show more reads the public list, which refuses a hidden page, so the preview draws no messages.
	it('draws no messages, even where the page has one shown', async () => {
		const { pageId, formId, slug } = await liveFundraiser(db, mailed);
		await noteGift(db, formId, { note: 'Go Maya!', noteOnPage: 'named' });
		expect(JSON.stringify((await visitFundraiser(slug)).data)).toContain('Go Maya!');
		const member = await signInAsMember(db);

		const drawn = await previewScreen(
			request(`/admin/supporter-pages/${pageId}/preview`, { cookie: member }),
			{ env: supporterEnv() }
		);

		expect(await drawn.json()).toMatchObject({ fundraiser: { messages: null } });
	});

	it('keeps unconfirmed drafts out of staff preview', async () => {
		await postStart(cookieJar());
		const [started] = await db.select({ id: supporterPage.id }).from(supporterPage);
		if (!started) throw new Error('the start wrote no page');
		const member = await signInAsMember(db);
		const drawn = await previewScreen(
			request(`/admin/supporter-pages/${started.id}/preview`, { cookie: member }),
			{ env: supporterEnv() }
		);
		expect(drawn.status).toBe(404);
	});

	it('names no organisation where none is set, rather than the app’s own name', async () => {
		const { pageId, slug } = await liveFundraiser(db, mailed);
		const member = await signInAsMember(db);
		await run(stmt('delete from org_profile'));
		const drawn = await previewScreen(
			request(`/admin/supporter-pages/${pageId}/preview`, { cookie: member }),
			{ env: supporterEnv() }
		);
		expect(await drawn.json()).toMatchObject({ org: { name: null } });
		const [row] = await db
			.select({ supporterId: supporterPage.supporterId })
			.from(supporterPage)
			.where(eq(supporterPage.id, pageId));
		if (!row) throw new Error('the page was not written');
		await endOwnFundraiser(db, row.supporterId, pageId, new Date());
		expect((await visitFundraiser(slug)).data).toMatchObject({
			kind: 'ended',
			org: { name: null }
		});
	});
});

describe('Show more messages on a fundraiser', () => {
	const showMore = mountRoutes([
		{ path: 'f/:slug', module: fundraiserPage },
		{ path: 'messages', module: fundraiserMessages }
	]);
	const read = async (slug: string) =>
		(await (await showMore(request(`/f/${slug}/messages`), { env: supporterEnv() })).json()) as {
			kind: string;
			messages: { note: string }[];
			total: number;
		};

	it('lists the page’s own shown messages while live or ended, and nothing once hidden', async () => {
		const { pageId, formId, slug } = await liveFundraiser(db, mailed);
		await noteGift(db, formId, { note: 'Go Maya!', noteOnPage: 'named' });
		expect(await read(slug)).toMatchObject({
			kind: 'messages',
			messages: [{ note: 'Go Maya!' }],
			total: 1
		});
		await db
			.update(supporterPage)
			.set({ status: 'ended', endedAt: new Date() })
			.where(eq(supporterPage.id, pageId));
		expect(await read(slug)).toMatchObject({
			kind: 'messages',
			messages: [{ note: 'Go Maya!' }],
			total: 1
		});
		await hideFundraiser(db, pageId, null, new Date());
		expect(await read(slug)).toEqual({ kind: 'messages', messages: [], total: 0, next: null });
	});
});

describe('a staff session under /fundraise', () => {
	it('is no supporter’s: every guarded screen and press sends it to the supporter sign-in', async () => {
		const { pageId } = await liveFundraiser(db, mailed);
		const cookie = await signInAsDeployer(db);
		const at = `/fundraise/pages/${pageId}`;
		const body = () => form({ intent: 'save', name: 'Not Maya', photo_id: '' });

		const answers = [
			await call(frame.loader, request('/fundraise/pages', { cookie })),
			await ownPages(cookie),
			await call(edit.loader, request(at, { cookie }), { id: pageId }),
			await call(edit.action, request(at, { cookie, body: body() }), { id: pageId }),
			await call(next.loader, request('/fundraise/pages/new', { cookie })),
			await call(next.action, request('/fundraise/pages/new', { cookie, body: form(STARTED) })),
			await call(profile.loader, request('/fundraise/profile', { cookie })),
			await call(profile.action, request('/fundraise/profile', { cookie, body: body() }))
		];
		expect(answers.map(({ status, location }) => [status, location])).toEqual(
			answers.map(() => [303, '/fundraise/sign-in'])
		);
		expect(await db.$count(supporterPage)).toBe(1);
		expect(await db.select({ name: supporter.name }).from(supporter)).toEqual([
			{ name: 'Maya Rivera' }
		]);
	});
});

/** the edit form's boxes, filled in anew. */
const EDITED = {
	title: 'Run for the new shelter',
	goal_mode: 'fixed',
	goal: '750',
	story: 'Now running 21k.',
	photo_id: '',
	end_date: '',
	time_zone: ''
};

describe('another supporter’s page', () => {
	it('is not found to open, to edit or to end, and is left as it was', async () => {
		const maya = await liveFundraiser(db, mailed);
		const ben = await liveFundraiser(db, mailed, {
			...STARTED,
			email: 'ben@example.org',
			title: 'Bake sale for the shelter'
		});
		const asBen = ben.browser.header();
		const at = `/fundraise/pages/${maya.pageId}`;
		const params = { id: maya.pageId };

		expect((await call(edit.loader, request(at, { cookie: asBen }), params)).status).toBe(404);
		const edited = await call(
			edit.action,
			request(at, {
				cookie: asBen,
				body: form({
					intent: 'save',
					title: 'Taken over',
					goal_mode: 'fixed',
					goal: '500',
					story: 'Not mine.',
					photo_id: '',
					end_date: '',
					time_zone: ''
				})
			}),
			params
		);
		expect(edited.status).toBe(404);
		const ended = await call(
			edit.action,
			request(at, { cookie: asBen, body: form({ intent: 'end' }) }),
			params
		);
		expect(ended.status).toBe(404);

		expect((await visitFundraiser(maya.slug)).data).toMatchObject({
			kind: 'live',
			fundraiser: { title: 'Run for the shelter', name: 'Maya Rivera' }
		});
		expect((await ownPages(asBen)).data).toMatchObject({
			pages: [{ id: ben.pageId, title: 'Bake sale for the shelter' }]
		});
	});
});

describe('My campaigns', () => {
	it('is told which of its pages staff have hidden and which have ended', async () => {
		const { browser, pageId } = await liveFundraiser(db, mailed);
		await db
			.update(supporterPage)
			.set({ status: 'ended', endedAt: new Date(), hiddenAt: new Date() })
			.where(eq(supporterPage.id, pageId));
		expect((await ownPages(browser.header())).data).toMatchObject({
			pages: [{ id: pageId, status: 'ended', hidden: true, opens: false }]
		});
	});

	it.each([
		['live', { status: 'live' as const }, true],
		['ended', { status: 'ended' as const, endedAt: new Date() }, true],
		[
			'ended before it was published',
			{ status: 'ended' as const, endedAt: new Date(), publishedAt: null },
			false
		]
	])('offers the page of one %s only as its address answers', async (_, change, opens) => {
		const { browser, pageId, slug } = await liveFundraiser(db, mailed);
		await db.update(supporterPage).set(change).where(eq(supporterPage.id, pageId));
		const cookie = browser.header();
		expect((await visitFundraiser(slug)).status).toBe(opens ? 200 : 404);
		expect((await ownPages(cookie)).data).toMatchObject({ pages: [{ id: pageId, opens }] });
	});
});

describe('an ended campaign', () => {
	it('leads its edit screen to the public page and refuses every write post without mutating the page', async () => {
		const { browser, pageId, slug } = await liveFundraiser(db, mailed);
		const at = `/fundraise/pages/${pageId}`;
		const cookie = browser.header();
		const params = { id: pageId };
		await call(edit.action, request(at, { cookie, body: form({ intent: 'end' }) }), params);

		const viewed = await call(edit.loader, request(at, { cookie }), params);
		expect(viewed.location).toBe(`/f/${slug}`);
		const answers = [
			await call(
				edit.action,
				request(at, { cookie, body: form({ ...EDITED, intent: 'save' }) }),
				params
			),
			await call(edit.action, request(at, { cookie, body: form({ intent: 'end' }) }), params)
		];
		expect(answers.map(({ status, location }) => [status, location])).toEqual([
			[303, at],
			[303, at]
		]);
		expect((await visitFundraiser(slug)).data).toMatchObject({
			kind: 'ended',
			fundraiser: { title: STARTED.title }
		});
		expect(await db.$count(supporterReview)).toBe(1);
	});
});

describe('Send for approval', () => {
	/** a started campaign not yet sent for approval, and the browser of its supporter, signed in. */
	async function unpublished() {
		const browser = cookieJar();
		await postStart(browser);
		await call(
			signIn.action,
			request('/fundraise/sign-in', {
				body: form({ intent: 'request-link', email: 'maya@example.org' })
			})
		);
		await lastWork.settled();
		browser.take(await openLink(tokenIn(mailed.at(-1)?.text ?? '')));
		const [page] = await db.select().from(supporterPage);
		if (!page) throw new Error('Missing draft');
		const { id: pageId, slug } = page;
		return { browser, pageId, slug };
	}
	const send = (pageId: string, cookie = '') =>
		call(
			edit.action,
			request(`/fundraise/pages/${pageId}`, {
				cookie,
				body: form({ ...EDITED, intent: 'submit-review', version: '0' })
			}),
			{ id: pageId }
		);
	const drawn = (pageId: string, cookie: string) =>
		call(edit.loader, request(`/fundraise/pages/${pageId}`, { cookie }), { id: pageId });

	/** has the database refuse writes to a page for the rest of the case. */
	const refuseWrites = async (when: string) => {
		await run(
			stmt(`create trigger refuse_write ${when} on supporter_review
			 begin select raise(abort, 'refused by the test'); end`)
		);
		onTestFinished(async () => {
			await run(stmt('drop trigger refuse_write'));
		});
	};

	it('sends nothing for another supporter or a signed-out visitor', async () => {
		const { pageId } = await unpublished();
		const ben = await liveFundraiser(db, mailed, { ...STARTED, email: 'ben@example.org' });

		expect((await send(pageId, ben.browser.header())).status).toBe(404);
		const signedOut = await send(pageId);
		expect(signedOut.status).toBe(303);
		expect(signedOut.location).toBe('/fundraise/sign-in');

		expect(await db.$count(supporterReview, eq(supporterReview.pageId, pageId))).toBe(0);
	});

	it('is held while supporter campaigns are off, and a press that got through sends nothing', async () => {
		const { browser, pageId } = await unpublished();
		await setSupporterFundraisersEnabled(db, false);

		const pressed = await send(pageId, browser.header());
		expect(pressed.status).toBe(409);
		browser.take(pressed);
		expect((await drawn(pageId, browser.header())).data).toMatchObject({
			held: expect.any(String),
			page: { status: 'pending' }
		});
		expect(await db.$count(supporterReview, eq(supporterReview.pageId, pageId))).toBe(0);
	});

	it('sends the exact version privately for review', async () => {
		const { browser, pageId, slug } = await unpublished();
		expect((await send(pageId, browser.header())).status).toBe(303);
		await lastWork.settled();
		expect((await visitFundraiser(slug)).status).toBe(404);
		expect(await db.select().from(supporterReview)).toMatchObject([
			{ status: 'waiting', title: EDITED.title, story: EDITED.story, goalMinor: 75000 }
		]);
	});

	it('sends nothing while a box is refused', async () => {
		const { browser, pageId } = await unpublished();
		const refused = await call(
			edit.action,
			request(`/fundraise/pages/${pageId}`, {
				cookie: browser.header(),
				body: form({ ...EDITED, title: '', intent: 'submit-review', version: '0' })
			}),
			{ id: pageId }
		);
		expect(refused.status).toBe(400);
		expect(await db.$count(supporterReview, eq(supporterReview.pageId, pageId))).toBe(0);
	});

	it('sends nothing while the photo is one no stored image carries', async () => {
		const { browser, pageId } = await unpublished();
		const refused = await call(
			edit.action,
			request(`/fundraise/pages/${pageId}`, {
				cookie: browser.header(),
				body: form({ ...EDITED, photo_id: 'no-such-image', intent: 'submit-review', version: '0' })
			}),
			{ id: pageId }
		);
		expect([refused.status, refused.data]).toMatchObject([400, { photoRefused: PHOTO_NOT_STORED }]);
		expect(await db.$count(supporterReview, eq(supporterReview.pageId, pageId))).toBe(0);
	});

	it('refuses a past end date on edit with the end_date field error', async () => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-29T18:00:00.000Z') });
		try {
			const { browser, pageId } = await unpublished();
			const refused = await call(
				edit.action,
				request(`/fundraise/pages/${pageId}`, {
					cookie: browser.header(),
					body: form({
						...EDITED,
						end_date: '2026-12-29',
						time_zone: 'UTC',
						intent: 'submit-review',
						version: '0'
					})
				}),
				{ id: pageId }
			);
			expect(refused.status).toBe(400);
			expect(refused.data).toMatchObject({
				form: { result: { error: { end_date: ['pick a date after today'] } } }
			});
		} finally {
			vi.useRealTimers();
		}
	});

	it('reports a failed submission and leaves the campaign private', async () => {
		const { browser, pageId, slug } = await unpublished();
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		onTestFinished(() => logged.mockRestore());
		await refuseWrites('before insert');
		const failed = await send(pageId, browser.header());
		expect([failed.status, failed.data]).toEqual([500, { refused: 'submit-review' }]);
		expect((await visitFundraiser(slug)).status).toBe(404);
	});
	it('refuses a press posted from another site', async () => {
		const { browser, pageId } = await unpublished();
		const forged = request(`/fundraise/pages/${pageId}`, {
			cookie: browser.header(),
			body: form({ ...EDITED, intent: 'submit-review', version: '0' })
		});
		forged.headers.set('origin', 'https://attacker.example');
		forged.headers.set('sec-fetch-site', 'cross-site');
		expect((await call(edit.action, forged, { id: pageId })).status).toBe(403);
		expect(await db.$count(supporterReview, eq(supporterReview.pageId, pageId))).toBe(0);
	});
});

describe('Save live campaign', () => {
	const save = (pageId: string, cookie: string, fields: Record<string, string> = {}) =>
		call(
			edit.action,
			request(`/fundraise/pages/${pageId}`, {
				cookie,
				body: form({ ...EDITED, ...fields, intent: 'save' })
			}),
			{ id: pageId }
		);

	it('refuses direct save on a pending draft with 409', async () => {
		const browser = cookieJar();
		await postStart(browser);
		await call(
			signIn.action,
			request('/fundraise/sign-in', {
				body: form({ intent: 'request-link', email: 'maya@example.org' })
			})
		);
		await lastWork.settled();
		browser.take(await openLink(tokenIn(mailed.at(-1)?.text ?? '')));
		const [page] = await db.select().from(supporterPage);
		if (!page) throw new Error('Missing draft');
		const refused = await save(page.id, browser.header());
		expect([refused.status, refused.data]).toEqual([409, { refused: 'save' }]);
	});

	it('returns 400 on invalid live save fields and past end date', async () => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-29T18:00:00.000Z') });
		try {
			const { browser, pageId } = await liveFundraiser(db, mailed);
			const blank = await save(pageId, browser.header(), { title: '' });
			expect(blank.status).toBe(400);

			const pastEnd = await save(pageId, browser.header(), {
				end_date: '2026-12-29',
				time_zone: 'UTC'
			});
			expect(pastEnd.status).toBe(400);
			expect(pastEnd.data).toMatchObject({
				form: { result: { error: { end_date: ['pick a date after today'] } } }
			});
		} finally {
			vi.useRealTimers();
		}
	});

	it('reports 500 when a live save fails in the database', async () => {
		const { browser, pageId } = await liveFundraiser(db, mailed);
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		onTestFinished(() => logged.mockRestore());
		await run(
			stmt(`create trigger refuse_page_update before update on supporter_page
			 begin select raise(abort, 'refused by the test'); end`)
		);
		onTestFinished(async () => {
			await run(stmt('drop trigger refuse_page_update'));
		});
		const failed = await save(pageId, browser.header());
		expect([failed.status, failed.data]).toEqual([500, { refused: 'save' }]);
	});
});

describe('a live campaign once the organisation can take no gift', () => {
	it('is told to its supporter as one visitors can’t open, as the public page answers', async () => {
		const { browser, pageId, slug } = await liveFundraiser(db, mailed);
		const { STRIPE_SECRET_KEY: _removed, ...noPayments } = supporterEnv();
		expect((await visitFundraiser(slug)).data).toMatchObject({ kind: 'live' });
		expect((await visitFundraiser(slug, noPayments as Env)).data).toEqual({ kind: 'refused' });
		const read = await call(
			edit.loader,
			request(`/fundraise/pages/${pageId}`, { cookie: browser.header() }),
			{ id: pageId },
			noPayments as Env
		);
		expect(read.data).toMatchObject({ page: { status: 'live', opens: false } });
		const listed = await call(
			list.loader,
			request('/fundraise/pages', { cookie: browser.header() }),
			{},
			noPayments as Env
		);
		expect(listed.data).toMatchObject({ pages: [{ id: pageId, status: 'live', opens: false }] });
	});
});

describe('a mailed link', () => {
	it('opens once: a second opening lands on the sign-in’s expired state', async () => {
		const { token } = await liveFundraiser(db, mailed);
		const again = cookieJar();
		const reopened = await openLink(token);
		again.take(reopened);
		expect(reopened.location).toBe('/fundraise/sign-in');
		expect(reopened.headers.getSetCookie().join()).not.toContain('bg_supporter_session');
		expect(again.has(supporterSessionCookieName(true))).toBe(false);
		const landed = await call(
			signIn.loader,
			request('/fundraise/sign-in', { cookie: again.header() })
		);
		expect(landed.data).toMatchObject({ state: { kind: 'expired' } });
	});

	it('opens nothing once its row has expired', async () => {
		const browser = cookieJar();
		const started = await call(start.action, request('/fundraise', { body: form(STARTED) }));
		browser.take(started);
		await lastWork.settled();
		await run(stmt('update supporter_link set expires_at = 0'));
		const token = /token=([A-Za-z0-9_-]+)/.exec(mailed.at(-1)?.text ?? '')?.[1] ?? '';
		const shown = await call(open.loader, request(`/fundraise/open?token=${token}`));
		expect(shown.location).toBe('/fundraise/sign-in');
		const opened = await openLink(token);
		expect(opened.location).toBe('/fundraise/sign-in');
		expect(opened.headers.getSetCookie().join()).not.toContain('bg_supporter_session');
		expect((await visitFundraiser('run-for-the-shelter')).status).toBe(404);
	});

	it('answers a link nobody was sent the same way', async () => {
		for (const answer of [
			await call(open.loader, request('/fundraise/open?token=made-up')),
			await openLink('made-up')
		]) {
			expect(answer.status).toBe(303);
			expect(answer.location).toBe('/fundraise/sign-in');
			expect(answer.headers.get('cache-control')).toBe('no-store');
		}
	});

	it('is not spent by a GET, which a mail scanner’s prefetch is: the page stays unpublished', async () => {
		const browser = cookieJar();
		await postStart(browser);
		const token = tokenIn(mailed.at(-1)?.text ?? '');
		for (let fetched = 0; fetched < 2; fetched += 1) {
			const shown = await call(open.loader, request(`/fundraise/open?token=${token}`));
			expect(shown.status).toBe(200);
			expect(shown.data).toMatchObject({
				purpose: 'confirm',
				token,
				page: { title: 'Run for the shelter', photo: null }
			});
			expect(shown.headers.get('cache-control')).toBe('no-store');
			expect(shown.headers.getSetCookie()).toEqual([]);
		}
		expect((await visitFundraiser('run-for-the-shelter')).status).toBe(404);
		expect((await openLink(token)).location).toMatch(/^\/fundraise\/pages\//);
	});

	it('names a sign-in link’s press as one, and its post goes on to the supporter’s pages', async () => {
		await liveFundraiser(db, mailed);
		await call(
			signIn.action,
			request('/fundraise/sign-in', {
				body: form({ intent: 'request-link', email: 'maya@example.org' })
			})
		);
		await lastWork.settled();
		const token = tokenIn(mailed.at(-1)?.text ?? '');
		const shown = await call(open.loader, request(`/fundraise/open?token=${token}`));
		expect(shown.data).toMatchObject({ purpose: 'sign_in', page: null });
		const opened = await openLink(token);
		expect(opened.location).toBe('/fundraise/pages');
		expect(opened.headers.get('cache-control')).toBe('no-store');
	});

	it.each([
		['live', { status: 'live' as const, publishedAt: new Date() }],
		['ended', { status: 'ended' as const, endedAt: new Date() }]
	])(
		'names a confirm link’s press as a sign-in where its page is already %s',
		async (_, change) => {
			const browser = cookieJar();
			await postStart(browser);
			const token = tokenIn(mailed.at(-1)?.text ?? '');
			await db.update(supporterPage).set(change);
			const shown = await call(open.loader, request(`/fundraise/open?token=${token}`));
			expect(shown.data).toMatchObject({ purpose: 'sign_in', page: null });
			expect((await openLink(token)).location).toMatch(/^\/fundraise\/pages\//);
		}
	);

	it('sends nothing while supporter campaigns are off, spending nothing, and works once they are on', async () => {
		const browser = cookieJar();
		await postStart(browser);
		const token = tokenIn(mailed.at(-1)?.text ?? '');
		const [begun] = await db.select({ at: supporterPage.createdAt }).from(supporterPage);
		if (!begun) throw new Error('the start wrote no page');
		await setSupporterFundraisersEnabled(db, false);
		const shown = await call(open.loader, request(`/fundraise/open?token=${token}`));
		expect(shown.status).toBe(200);
		expect(shown.data).toMatchObject({
			closed: true,
			deletedAt: new Date(begun.at.getTime() + 7 * 24 * 60 * 60_000).toISOString()
		});
		expect(shown.headers.get('cache-control')).toBe('no-store');
		const refused = await openLink(token);
		expect(refused.status).toBe(303);
		expect(refused.location).toBe(`/fundraise/open?token=${token}`);
		expect(refused.headers.get('cache-control')).toBe('no-store');
		expect(refused.headers.getSetCookie().join()).not.toContain('bg_supporter_session');
		const [held] = await db
			.select({ status: supporterPage.status, slug: supporterPage.slug })
			.from(supporterPage);
		expect(held).toEqual({ status: 'pending', slug: 'run-for-the-shelter' });
		expect(await db.$count(supporterLink, isNull(supporterLink.usedAt))).toBe(1);
		expect((await visitFundraiser('run-for-the-shelter')).status).toBe(404);

		await setSupporterFundraisersEnabled(db, true);
		expect((await openLink(token)).location).toMatch(/^\/fundraise\/pages\//);
		expect(await db.$count(supporterReview)).toBe(1);
	});

	it('signs in by a sign-in link while supporter campaigns are off, the live page still manageable', async () => {
		const { pageId } = await liveFundraiser(db, mailed);
		await setSupporterFundraisersEnabled(db, false);
		await call(
			signIn.action,
			request('/fundraise/sign-in', {
				body: form({ intent: 'request-link', email: 'maya@example.org' })
			})
		);
		await lastWork.settled();
		const token = tokenIn(mailed.at(-1)?.text ?? '');
		const shown = await call(open.loader, request(`/fundraise/open?token=${token}`));
		expect(shown.data).toMatchObject({ closed: false, purpose: 'sign_in' });
		const browser = cookieJar();
		const opened = await openLink(token);
		browser.take(opened);
		expect(opened.location).toBe('/fundraise/pages');
		const drawn = await call(
			edit.loader,
			request(`/fundraise/pages/${pageId}`, { cookie: browser.header() }),
			{ id: pageId }
		);
		expect(drawn.status).toBe(200);
		expect(drawn.data).toMatchObject({ page: { status: 'live' } });
	});

	it('refuses a post from another site, spending nothing', async () => {
		const browser = cookieJar();
		await postStart(browser);
		const token = tokenIn(mailed.at(-1)?.text ?? '');
		const forged = new Request(`${ORIGIN}/fundraise/open`, {
			method: 'POST',
			headers: {
				[CLIENT_IP_HEADER]: '192.0.2.79',
				origin: 'https://attacker.example',
				'sec-fetch-site': 'cross-site'
			},
			body: form({ token, intent: 'open' })
		});
		expect((await call(open.action, forged)).status).toBe(403);
		expect((await openLink(token)).location).toMatch(/^\/fundraise\/pages\//);
	});

	it.each([
		['ended', { status: 'ended' as const, endedAt: new Date() }],
		['hidden by staff', { hiddenAt: new Date() }]
	])(
		'sends nothing where the page was %s before its confirm link was opened',
		async (_, change) => {
			const browser = cookieJar();
			await postStart(browser);
			const token = tokenIn(mailed.at(-1)?.text ?? '');
			await db.update(supporterPage).set(change);
			const opened = await openLink(token);
			browser.take(opened);
			const pageId = opened.location?.split('/').at(-1) ?? '';
			expect(opened.location).toBe(`/fundraise/pages/${pageId}`);
			expect(await db.$count(supporterReview)).toBe(0);
		}
	);

	it('does not send a pending campaign whose planned end date has already passed', async () => {
		const STARTED_AT = new Date('2026-12-29T23:30:00.000Z');
		const AFTER_END = new Date('2026-12-30T00:05:00.000Z');
		vi.useFakeTimers({ toFake: ['Date'], now: STARTED_AT });
		try {
			const browser = cookieJar();
			await postStart(browser, { ...STARTED, end_date: '2026-12-31', time_zone: 'UTC' });
			browser.take(
				await call(sent.loader, request('/fundraise/sent', { cookie: browser.header() }))
			);
			const token = tokenIn(mailed.at(-1)?.text ?? '');
			// move planned end before AFTER_END while confirm link is still within its 60-minute window.
			await db
				.update(supporterPage)
				.set({ endsAt: new Date('2026-12-30T00:00:00.000Z'), endsZone: 'UTC' });
			vi.setSystemTime(AFTER_END);

			const beforeResend = mailed.length;
			await call(
				sent.action,
				request('/fundraise/sent', {
					cookie: browser.header(),
					body: form({ intent: 'resend', email: 'maya@example.org' })
				})
			);
			await lastWork.settled();
			expect(mailed.length).toBe(beforeResend);

			const shown = await call(open.loader, request(`/fundraise/open?token=${token}`));
			expect(shown.data).toMatchObject({ purpose: 'sign_in', page: null });
			const opened = await openLink(token);
			browser.take(opened);
			const pageId = opened.location?.split('/').at(-1) ?? '';
			const [row] = await db
				.select({ status: supporterPage.status, publishedAt: supporterPage.publishedAt })
				.from(supporterPage)
				.where(eq(supporterPage.id, pageId));
			expect(row).toEqual({ status: 'pending', publishedAt: null });
			expect(await db.$count(supporterReview)).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('Email me a link', () => {
	it('answers an unknown address exactly as a known one, and mails only the known', async () => {
		await liveFundraiser(db, mailed);
		mailed.length = 0;

		const ask = async (email: string) => {
			const jar = cookieJar();
			const answer = await call(
				signIn.action,
				request('/fundraise/sign-in', { body: form({ intent: 'request-link', email }) })
			);
			jar.take(answer);
			await lastWork.settled();
			const checking = await call(
				sent.loader,
				request('/fundraise/sent', { cookie: jar.header() })
			);
			return { answer, checking: checking.data as { kind: string; email: string } };
		};
		const known = await ask('maya@example.org');
		const unknown = await ask('nobody@example.org');

		expect(known.answer.status).toBe(303);
		expect(unknown.answer.status).toBe(known.answer.status);
		expect(unknown.answer.location).toBe(known.answer.location);
		expect(known.checking).toMatchObject({ kind: 'sign-in', email: 'maya@example.org' });
		expect(unknown.checking).toMatchObject({ kind: 'sign-in', email: 'nobody@example.org' });
		expect(mailed.map((message) => message.to)).toEqual(['maya@example.org']);
	});

	/** "Email me a link" for maya, asked at `host` by a caller that sends no browser headers. */
	async function askAtHost(host: string, env = supporterEnv()) {
		await call(
			signIn.action,
			new Request(`https://${host}/fundraise/sign-in`, {
				method: 'POST',
				headers: { [CLIENT_IP_HEADER]: '192.0.2.77' },
				body: form({ intent: 'request-link', email: 'maya@example.org' })
			}),
			{},
			env
		);
		await lastWork.settled();
	}

	it('builds the mailed link on the pinned origin, whatever host the request named', async () => {
		await liveFundraiser(db, mailed);
		mailed.length = 0;
		await askAtHost('attacker.example');
		expect(mailed).toHaveLength(1);
		expect(mailed[0]?.text).toContain(`${ORIGIN}/fundraise/open?token=`);
		expect(mailed[0]?.text).not.toContain('attacker.example');
	});

	it('mails no link where no origin is pinned, and tells the operator why', async () => {
		await liveFundraiser(db, mailed);
		mailed.length = 0;
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { BETTER_AUTH_URL: _pinned, ...unpinned } = supporterEnv();
		await askAtHost('attacker.example', unpinned);
		expect(mailed).toEqual([]);
		expect(logged.mock.calls.flat().join(' ')).toContain('BETTER_AUTH_URL');
		logged.mockRestore();
	});
});

describe('the sign-in screen', () => {
	it('is no-store on the document, since its too-many state says an address back', async () => {
		const landed = await call(signIn.loader, request('/fundraise/sign-in'));
		expect(landed.headers.get('cache-control')).toBe('no-store');
		const loaderHeaders = new Headers(landed.headers);
		const document = signIn.headers({ loaderHeaders } as Parameters<typeof signIn.headers>[0]);
		expect(new Headers(document).get('cache-control')).toBe('no-store');
	});

	/** "Email me a link" for `email`, posted from `address`. */
	const askFrom = (address: string, email: string) =>
		call(
			signIn.action,
			new Request(`${ORIGIN}/fundraise/sign-in`, {
				method: 'POST',
				headers: { [CLIENT_IP_HEADER]: address, 'sec-fetch-site': 'same-origin', origin: ORIGIN },
				body: form({ intent: 'request-link', email })
			})
		);

	it('names the caller bucket’s wait when that bucket refused the ask', async () => {
		const { limit, period } = SPEC_RATE_LIMITS.SUPPORTER_SIGN_IN_CALLER_RATE_LIMITER;
		for (let n = 0; n < limit; n += 1) await askFrom('192.0.2.90', `ask${n}@example.org`);
		const refused = await askFrom('192.0.2.90', 'maya@example.org');
		expect(refused.status).toBe(429);
		expect(refused.data).toMatchObject({
			tooMany: { email: 'maya@example.org', retryAfterSeconds: period }
		});
	});

	it('answers a supporter’s own ask however often strangers asked for the address', async () => {
		const { limit } = SPEC_RATE_LIMITS.SUPPORTER_SIGN_IN_ADDRESS_RATE_LIMITER;
		for (let n = 0; n < limit; n += 1) await askFrom(`192.0.2.${100 + n}`, 'maya@example.org');
		const own = await askFrom('192.0.2.99', 'maya@example.org');
		expect(own.location).toBe('/fundraise/sent');
	});

	it('names the wait for a Send it again with no resend ticket, which asks as this screen does', async () => {
		const { limit, period } = SPEC_RATE_LIMITS.SUPPORTER_SIGN_IN_CALLER_RATE_LIMITER;
		for (let n = 0; n < limit; n += 1) await askFrom('192.0.2.97', `again${n}@example.org`);
		const browser = cookieJar();
		const resend = request('/fundraise/sent', {
			body: form({ intent: 'resend', email: 'maya@example.org' })
		});
		resend.headers.set(CLIENT_IP_HEADER, '192.0.2.97');
		const resent = await call(sent.action, resend);
		browser.take(resent);
		expect(resent.location).toBe('/fundraise/sign-in');
		const landed = await call(
			signIn.loader,
			request('/fundraise/sign-in', { cookie: browser.header() })
		);
		expect(landed.data).toMatchObject({
			state: { kind: 'too-many', email: 'maya@example.org', retryAfterSeconds: period }
		});
	});
});

describe('the supporter buckets', () => {
	/** `at` as posted from `address`, as a caller the proxy attributes to it. */
	const fromAddress = (at: Request, address: string) => {
		at.headers.set(CLIENT_IP_HEADER, address);
		return at;
	};
	const startFrom = (address: string, n: number, jar = cookieJar()) =>
		call(
			start.action,
			fromAddress(
				request('/fundraise', {
					body: form({ ...STARTED, email: `s${n}@example.org`, title: `Run number ${n}` })
				}),
				address
			)
		).then((answer) => {
			jar.take(answer);
			return answer;
		});
	const askFrom = (address: string, email: string) =>
		call(
			signIn.action,
			fromAddress(
				request('/fundraise/sign-in', { body: form({ intent: 'request-link', email }) }),
				address
			)
		);
	/** a start's Check your email drawn into `jar`, which then holds its resend ticket. */
	const landOnSent = async (jar: ReturnType<typeof cookieJar>) =>
		jar.take(await call(sent.loader, request('/fundraise/sent', { cookie: jar.header() })));
	const resendFrom = (address: string, jar: ReturnType<typeof cookieJar>, email: string) =>
		call(
			sent.action,
			fromAddress(
				request('/fundraise/sent', {
					cookie: jar.header(),
					body: form({ intent: 'resend', email })
				}),
				address
			)
		);

	it('refuses a start past the network’s count', async () => {
		const { limit } = SPEC_RATE_LIMITS.SUPPORTER_START_RATE_LIMITER;
		for (let n = 0; n < limit; n += 1) {
			expect((await startFrom('192.0.2.140', n)).status).toBe(303);
		}
		const refused = await startFrom('192.0.2.140', limit);
		expect(refused.status).toBe(429);
		expect(refused.data).toMatchObject({ refused: 'too_many' });
		expect((await startFrom('192.0.2.141', limit)).status).toBe(303);
	});

	it('charges a start before its body is read, a body that fails to parse included', async () => {
		const { limit } = SPEC_RATE_LIMITS.SUPPORTER_START_RATE_LIMITER;
		const { title: _missing, ...untitled } = STARTED;
		for (let n = 0; n < limit; n += 1) {
			const posted = fromAddress(request('/fundraise', { body: form(untitled) }), '192.0.2.143');
			expect((await call(start.action, posted)).status).toBe(400);
		}
		const past = fromAddress(request('/fundraise', { body: form(STARTED) }), '192.0.2.143');
		const refused = await call(start.action, past);
		expect(refused.status).toBe(429);
		expect(refused.data).toMatchObject({ refused: 'too_many' });
		expect(past.bodyUsed).toBe(false);
	});

	it('refuses Send it again past the page’s count, naming its wait on the sign-in screen', async () => {
		const jar = cookieJar();
		await startFrom('192.0.2.142', 0, jar);
		await landOnSent(jar);
		const { limit, period } = SPEC_RATE_LIMITS.SUPPORTER_RESEND_RATE_LIMITER;
		for (let n = 0; n < limit; n += 1) {
			const resent = await resendFrom(`192.0.2.${150 + n}`, jar, 's0@example.org');
			expect(resent.data).toEqual({ resentAt: expect.any(Number) });
		}
		const refused = await resendFrom('192.0.2.160', jar, 's0@example.org');
		expect(refused.location).toBe('/fundraise/sign-in');
		jar.take(refused);
		const landed = await call(
			signIn.loader,
			request('/fundraise/sign-in', { cookie: jar.header() })
		);
		expect(landed.data).toMatchObject({
			state: { kind: 'too-many', email: 's0@example.org', retryAfterSeconds: period }
		});
	});

	it('refuses Send it again past the network’s count, whatever page a forged ticket names', async () => {
		/** a ticket no start wrote: the cookie is unsigned, so a browser can name any page. */
		const forged = async () => {
			const jar = cookieJar();
			const written = await writeResendTicket(request('/fundraise/sent'), {
				pageId: crypto.randomUUID(),
				email: 'maya@example.org'
			});
			const headers = new Headers([['set-cookie', written]]);
			jar.take({ status: 200, headers, location: null, data: null });
			return jar;
		};
		const { limit } = SPEC_RATE_LIMITS.SUPPORTER_RESEND_CALLER_RATE_LIMITER;
		for (let n = 0; n < limit; n += 1) {
			const resent = await resendFrom('192.0.2.190', await forged(), 'maya@example.org');
			expect(resent.data).toEqual({ resentAt: expect.any(Number) });
		}
		const refused = await resendFrom('192.0.2.190', await forged(), 'maya@example.org');
		expect(refused.location).toBe('/fundraise/sign-in');
		const elsewhere = await resendFrom('192.0.2.191', await forged(), 'maya@example.org');
		expect(elsewhere.data).toEqual({ resentAt: expect.any(Number) });
	});

	it('keep a start, a resend and a sign-in from draining each other on one network', async () => {
		const address = '192.0.2.170';
		const jar = cookieJar();
		await startFrom(address, 0, jar);
		await landOnSent(jar);
		const resends = SPEC_RATE_LIMITS.SUPPORTER_RESEND_RATE_LIMITER.limit;
		for (let n = 0; n <= resends; n += 1) await resendFrom(address, jar, 's0@example.org');

		const starts = SPEC_RATE_LIMITS.SUPPORTER_START_RATE_LIMITER.limit;
		for (let n = 1; n < starts; n += 1) {
			expect((await startFrom(address, n)).status).toBe(303);
		}
		expect((await startFrom(address, starts)).status).toBe(429);

		const asks = SPEC_RATE_LIMITS.SUPPORTER_SIGN_IN_CALLER_RATE_LIMITER.limit;
		for (let n = 0; n < asks; n += 1) {
			expect((await askFrom(address, `ask${n}@example.org`)).status).toBe(303);
		}
		expect((await askFrom(address, 'one-more@example.org')).status).toBe(429);
	});

	it('keep a drained sign-in from refusing a start or a resend on the same network', async () => {
		const address = '192.0.2.180';
		const asks = SPEC_RATE_LIMITS.SUPPORTER_SIGN_IN_CALLER_RATE_LIMITER.limit;
		for (let n = 0; n <= asks; n += 1) await askFrom(address, `ask${n}@example.org`);
		expect((await askFrom(address, 'one-more@example.org')).status).toBe(429);

		const jar = cookieJar();
		expect((await startFrom(address, 0, jar)).status).toBe(303);
		await landOnSent(jar);
		expect((await resendFrom(address, jar, 's0@example.org')).data).toEqual({
			resentAt: expect.any(Number)
		});
	});
});

describe('a supporter’s share link', () => {
	it('is on the pinned origin, whatever host the request named', async () => {
		const { browser, pageId, slug } = await liveFundraiser(db, mailed);
		const drawn = await call(
			edit.loader,
			new Request(`https://attacker.example/fundraise/pages/${pageId}`, {
				headers: { cookie: browser.header(), [CLIENT_IP_HEADER]: '192.0.2.78' }
			}),
			{ id: pageId }
		);
		expect(drawn.data).toMatchObject({ page: { url: `${ORIGIN}/f/${slug}` } });
	});

	it('is the same pinned address on the public page and the staff preview', async () => {
		const { pageId, slug } = await liveFundraiser(db, mailed);
		const atHost = (path: string, cookie?: string) =>
			new Request(`https://attacker.example${path}`, {
				headers: { [CLIENT_IP_HEADER]: '192.0.2.79', ...(cookie ? { cookie } : {}) }
			});
		const shared = { sharing: { url: `${ORIGIN}/f/${slug}` } };
		const publicPage = mountRoutes([{ path: 'f/:slug', module: fundraiserPage }]);
		const drawn = await publicPage(atHost(`/f/${slug}`), { env: supporterEnv() });
		expect(await drawn.json()).toMatchObject(shared);
		const previewed = await previewScreen(
			atHost(`/admin/supporter-pages/${pageId}/preview`, await signInAsMember(db)),
			{ env: supporterEnv() }
		);
		expect(await previewed.json()).toMatchObject(shared);
	});
});

describe('signing out', () => {
	it('ends the session, so its cookie opens nothing after, and goes to the public site', async () => {
		const { browser } = await liveFundraiser(db, mailed);
		const kept = browser.header();
		const out = await call(
			signOut.action,
			request('/fundraise/sign-out', { cookie: kept, body: form({ intent: 'sign-out' }) })
		);
		expect(out.location).toBe('/');
		browser.take(out);
		expect(out.headers.getSetCookie()).toContainEqual(
			expect.stringMatching(/^__Host-bg_supporter_session=;.*Max-Age=0.*; Secure/)
		);
		expect(browser.has(supporterSessionCookieName(true))).toBe(false);
		expect((await ownPages(kept)).location).toBe('/fundraise/sign-in');
	});
});

describe('a supporter’s photo', () => {
	const post = (cookie: string, width: number, height: number) => {
		const body = new FormData();
		body.set('file', new Blob([pngHeader(width, height)], { type: 'image/png' }));
		return call(photo.action, request('/fundraise/photo', { cookie, body }));
	};

	async function signedInDraft(email = 'maya@example.org') {
		const browser = cookieJar();
		await postStart(browser, { ...STARTED, email });
		await call(
			signIn.action,
			request('/fundraise/sign-in', {
				body: form({ intent: 'request-link', email })
			})
		);
		await lastWork.settled();
		browser.take(await openLink(tokenIn(mailed.at(-1)?.text ?? '')));
		const [draft] = await db.select().from(supporterPage);
		if (!draft) throw new Error('Missing draft');
		return { browser, pageId: draft.id };
	}

	it('only serves a new photo to its owner and then the reviewing team until approval', async () => {
		const { browser, pageId } = await signedInDraft();
		const { id } = (await post(browser.header(), 1600, 900)).data as { id: string };
		const read = (cookie = '') =>
			call(imageRoute.loader, request(`/image/${id}`, { cookie }), { id });
		const staff = await signInAsMember(db);
		expect((await read()).status).toBe(404);
		expect((await read(staff)).status).toBe(404);
		expect((await read(browser.header())).headers.get('cache-control')).toBe('private, no-store');
		const other = await liveFundraiser(db, mailed, { ...STARTED, email: 'sam@example.org' });
		expect((await read(other.browser.header())).status).toBe(404);
		const answer = await call(
			edit.action,
			request(`/fundraise/pages/${pageId}`, {
				cookie: browser.header(),
				body: form({ ...EDITED, intent: 'submit-review', photo_id: id, version: '0' })
			}),
			{ id: pageId }
		);
		expect(answer.status).toBe(303);
		await lastWork.settled();
		expect((await read(staff)).headers.get('cache-control')).toBe('private, no-store');
		expect((await read()).status).toBe(404);
		const [waiting] = await db
			.select()
			.from(supporterReview)
			.where(eq(supporterReview.status, 'waiting'));
		if (!waiting) throw new Error('No review');
		await decideReviews(db, [waiting.id], 'staff', { kind: 'approve' }, new Date());
		const live = await read();
		expect(live.status).toBe(200);
		expect(live.headers.get('cache-control')).toBe('no-store');
		await lastWork.settled();
	});

	it('sent with the start is private from the start until staff approve the campaign', async () => {
		const fields = form(STARTED);
		fields.set(PHOTO_FILE_FIELD, new File([pngHeader(1600, 900)], 'p.png', { type: 'image/png' }));
		const browser = cookieJar();
		browser.take(await call(start.action, request('/fundraise', { body: fields })));
		await lastWork.settled();
		const [draft] = await db.select({ photoId: supporterPage.photoId }).from(supporterPage);
		const id = draft?.photoId;
		if (!id) throw new Error('No photo');
		const read = (cookie = '') =>
			call(imageRoute.loader, request(`/image/${id}`, { cookie }), { id });
		const staff = await signInAsMember(db);
		expect((await read()).status).toBe(404);
		expect((await read(staff)).status).toBe(404);
		browser.take(await openLink(tokenIn(mailed.at(-1)?.text ?? '')));
		await lastWork.settled();
		expect((await read()).status).toBe(404);
		expect((await read(browser.header())).headers.get('cache-control')).toBe('private, no-store');
		expect((await read(staff)).headers.get('cache-control')).toBe('private, no-store');
		const [waiting] = await db.select().from(supporterReview);
		if (!waiting) throw new Error('No review');
		await decideReviews(db, [waiting.id], 'staff', { kind: 'approve' }, new Date());
		const live = await read();
		expect(live.status).toBe(200);
		expect(live.headers.get('cache-control')).toBe('no-store');
	});

	it('refuses a hidden campaign photo to visitors at once while keeping it open to staff and the owner', async () => {
		const { browser, pageId } = await liveFundraiser(db, mailed);
		const { id } = (await post(browser.header(), 1600, 900)).data as { id: string };
		const read = (cookie = '') =>
			call(imageRoute.loader, request(`/image/${id}`, { cookie }), { id });
		const staff = await signInAsMember(db);
		const other = await liveFundraiser(db, mailed, { ...STARTED, email: 'sam@example.org' });
		const saved = await call(
			edit.action,
			request(`/fundraise/pages/${pageId}`, {
				cookie: browser.header(),
				body: form({ ...EDITED, intent: 'save', photo_id: id })
			}),
			{ id: pageId }
		);
		expect(saved.status).toBe(200);
		// a visitor reads the live photo first; no cached copy may survive once the page is hidden.
		const before = await read();
		expect(before.status).toBe(200);
		expect(before.headers.get('cache-control')).toBe('no-store');
		await lastWork.settled();

		await db
			.update(supporterPage)
			.set({ hiddenAt: new Date() })
			.where(eq(supporterPage.id, pageId));

		const visitor = await read();
		expect(visitor.status).toBe(404);
		expect(visitor.headers.get('cache-control')).toBe('no-store');
		expect((await read(other.browser.header())).status).toBe(404);
		const staffView = await read(staff);
		expect(staffView.status).toBe(200);
		expect(staffView.headers.get('cache-control')).toBe('private, no-store');
		const ownerView = await read(browser.header());
		expect(ownerView.status).toBe(200);
		expect(ownerView.headers.get('cache-control')).toBe('private, no-store');

		await db.update(supporterPage).set({ photoId: id }).where(eq(supporterPage.id, other.pageId));
		const shared = await read();
		expect(shared.status).toBe(200);
		expect(shared.headers.get('cache-control')).toBe('no-store');
	});

	it.each(['declined', 'withdrawn'] as const)(
		'stays private once the draft it came with is %s',
		async (how) => {
			const { browser, pageId } = await signedInDraft();
			const { id } = (await post(browser.header(), 1600, 900)).data as { id: string };
			const write = (fields: Record<string, string>) =>
				call(
					edit.action,
					request(`/fundraise/pages/${pageId}`, { cookie: browser.header(), body: form(fields) }),
					{ id: pageId }
				);
			await write({ ...EDITED, intent: 'submit-review', photo_id: id, version: '0' });
			const [waiting] = await db
				.select()
				.from(supporterReview)
				.where(eq(supporterReview.status, 'waiting'));
			if (!waiting) throw new Error('No review');
			if (how === 'withdrawn') await write({ intent: 'withdraw', review_id: waiting.id });
			else
				await decideReviews(
					db,
					[waiting.id],
					'staff',
					{ kind: 'decline', message: null, block: false },
					new Date()
				);
			await lastWork.settled();
			expect(await db.$count(supporterReview, eq(supporterReview.status, how))).toBe(1);
			expect((await call(imageRoute.loader, request(`/image/${id}`), { id })).status).toBe(404);
		}
	);

	it('is drawn on the confirm screen inside the answer, and left out while the campaign can’t be sent', async () => {
		const { browser } = await liveFundraiser(db, mailed);
		const { id } = (await post(browser.header(), 1600, 900)).data as { id: string };
		await postStart(cookieJar(), { ...STARTED, email: 'sam@example.org' });
		const token = tokenIn(mailed.at(-1)?.text ?? '');
		await db.update(supporterPage).set({ photoId: id }).where(eq(supporterPage.status, 'pending'));
		const shown = () => call(open.loader, request(`/fundraise/open?token=${token}`));
		expect((await shown()).data).toMatchObject({
			page: { photo: expect.stringMatching(/^data:image\/png;base64,/) }
		});
		await setSupporterFundraisersEnabled(db, false);
		expect(JSON.stringify((await shown()).data)).not.toContain('base64');
	});

	it('is stored for a signed-in supporter, answering its id', async () => {
		const { browser } = await liveFundraiser(db, mailed);
		const stored = await post(browser.header(), 1600, 900);
		expect(stored.status).toBe(200);
		expect(stored.data).toEqual({ id: expect.any(String) });
	});

	it('is refused narrower than a page photo, before anything is stored', async () => {
		const { browser } = await liveFundraiser(db, mailed);
		const before = await db.$count(image);
		const refused = await post(browser.header(), 800, 450);
		expect(refused.status).toBe(400);
		expect(await db.$count(image)).toBe(before);
	});

	it('is refused a page photo one pixel short of the minimum width, and stored at the minimum', async () => {
		const { browser } = await liveFundraiser(db, mailed);
		const before = await db.$count(image);
		expect((await post(browser.header(), PHOTO_WIDTH_MIN - 1, 900)).status).toBe(400);
		expect(await db.$count(image)).toBe(before);
		expect((await post(browser.header(), PHOTO_WIDTH_MIN, 900)).status).toBe(200);
		expect(await db.$count(image)).toBe(before + 1);
	});

	it.each([
		[
			'an svg',
			'<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"/>',
			'image/svg+xml'
		],
		['a text file called a png', 'not an image at all', 'image/png']
	])('is refused for %s, whatever the post calls it, storing nothing', async (_, text, type) => {
		const { browser } = await liveFundraiser(db, mailed);
		const before = await db.$count(image);
		const body = new FormData();
		body.set('file', new Blob([text], { type }), 'photo.png');
		const refused = await call(
			photo.action,
			request('/fundraise/photo', { cookie: browser.header(), body })
		);
		expect(refused.status).toBe(400);
		expect(await db.$count(image)).toBe(before);
	});

	it('answers 413 for a photo over the cap, storing nothing, and takes one at the cap', async () => {
		const { browser } = await liveFundraiser(db, mailed);
		const before = await db.$count(image);
		const sized = (bytes: number) => {
			const file = new Uint8Array(bytes);
			file.set(pngHeader(1600, 900));
			const body = new FormData();
			body.set('file', new Blob([file], { type: 'image/png' }));
			return call(photo.action, request('/fundraise/photo', { cookie: browser.header(), body }));
		};
		expect((await sized(IMAGE_BYTES_MAX + 1)).status).toBe(413);
		expect(await db.$count(image)).toBe(before);
		expect((await sized(IMAGE_BYTES_MAX)).status).toBe(200);
	});

	it.each([
		['the square its crop makes', 384, 384, 200],
		['a photo that is no square', 384, 300, 400],
		['a square larger than a profile keeps', 385, 385, 400]
	])('for a profile, answers %s with %i by %i as %i', async (_, width, height, status) => {
		const { browser } = await liveFundraiser(db, mailed);
		const before = await db.$count(image);
		const body = new FormData();
		body.set('file', new Blob([pngHeader(width, height)], { type: 'image/png' }));
		const at = request('/fundraise/photo?for=profile', { cookie: browser.header(), body });
		expect((await call(photo.action, at)).status).toBe(status);
		expect(await db.$count(image)).toBe(before + (status === 200 ? 1 : 0));
	});

	it('is refused past the supporter’s count for the day, from any address, in a sentence, storing nothing', async () => {
		const { browser } = await liveFundraiser(db, mailed);
		const { limit } = SPEC_RATE_LIMITS.SUPPORTER_PHOTO_RATE_LIMITER;
		for (let n = 0; n < limit; n += 1) {
			expect((await post(browser.header(), 1600, 900)).status).toBe(200);
		}
		const before = await db.$count(image);
		const refused = await post(browser.header(), 1600, 900);
		expect(refused.status).toBe(429);
		expect(refused.data).toEqual({
			error: expect.stringMatching(/^[A-Z].*\.$/),
			fix: expect.stringMatching(/^[A-Z].*\.$/)
		});
		expect(await db.$count(image)).toBe(before);
	});

	/** the photo posted from `address`, as a caller the proxy attributes to it. */
	const postFrom = (cookie: string, address: string) => {
		const body = new FormData();
		body.set('file', new Blob([pngHeader(1600, 900)], { type: 'image/png' }));
		const at = request('/fundraise/photo', { cookie, body });
		at.headers.set(CLIENT_IP_HEADER, address);
		return call(photo.action, at);
	};

	/** a second sign-in of maya, opened from "Email me a link": another session of the same supporter. */
	async function secondSession() {
		await call(
			signIn.action,
			request('/fundraise/sign-in', {
				body: form({ intent: 'request-link', email: 'maya@example.org' })
			})
		);
		await lastWork.settled();
		const jar = cookieJar();
		jar.take(await openLink(tokenIn(mailed.at(-1)?.text ?? '')));
		return jar;
	}

	it('counts one supporter across sessions and addresses, though no one address crowds', async () => {
		const { browser } = await liveFundraiser(db, mailed);
		const other = await secondSession();
		expect(other.header()).not.toBe(browser.header());
		const { limit } = SPEC_RATE_LIMITS.SUPPORTER_PHOTO_RATE_LIMITER;
		for (let n = 0; n < limit; n += 1) {
			const session = n % 2 === 0 ? browser : other;
			expect((await postFrom(session.header(), `203.0.113.${n + 1}`)).status).toBe(200);
		}
		const before = await db.$count(image);
		expect((await postFrom(other.header(), '203.0.113.200')).status).toBe(429);
		expect((await postFrom(browser.header(), '203.0.113.201')).status).toBe(429);
		expect(await db.$count(image)).toBe(before);
	});

	it('counts supporters on one network each on their own, never as a group', async () => {
		const { browser: maya } = await liveFundraiser(db, mailed);
		const { browser: sam } = await liveFundraiser(db, mailed, {
			...STARTED,
			name: 'Sam Lee',
			email: 'sam@example.org',
			title: 'Swim for the shelter'
		});
		const { limit } = SPEC_RATE_LIMITS.SUPPORTER_PHOTO_RATE_LIMITER;
		for (let n = 0; n < limit; n += 1) {
			expect((await postFrom(maya.header(), '203.0.113.50')).status).toBe(200);
		}
		expect((await postFrom(maya.header(), '203.0.113.50')).status).toBe(429);
		for (let n = 0; n < limit; n += 1) {
			expect((await postFrom(sam.header(), '203.0.113.50')).status).toBe(200);
		}
	});

	it('is refused to a caller with no supporter session, staff included', async () => {
		expect((await post('', 1600, 900)).status).toBe(401);
		expect((await post(await signInAsMember(db), 1600, 900)).status).toBe(401);
	});
});

describe('a photo id posted with an edit', () => {
	const upload = async (cookie: string) => {
		const body = new FormData();
		body.set('file', new Blob([pngHeader(1600, 900)], { type: 'image/png' }));
		const stored = await call(photo.action, request('/fundraise/photo', { cookie, body }));
		return (stored.data as { id: string }).id;
	};
	const saveWith = (who: { browser: ReturnType<typeof cookieJar>; pageId: string }, id: string) =>
		call(
			edit.action,
			request(`/fundraise/pages/${who.pageId}`, {
				cookie: who.browser.header(),
				body: form({
					intent: 'save',
					title: 'Run for the shelter',
					goal_mode: 'fixed',
					goal: '500',
					story: 'I am running 10k for the shelter.',
					photo_id: id,
					end_date: '',
					time_zone: ''
				})
			}),
			{ id: who.pageId }
		);
	const photoOf = async (pageId: string) =>
		(
			await db
				.select({ photoId: supporterPage.photoId })
				.from(supporterPage)
				.where(eq(supporterPage.id, pageId))
		)[0]?.photoId;

	it('cannot be another supporter’s photo, and the page keeps its own', async () => {
		const maya = await liveFundraiser(db, mailed);
		const ben = await liveFundraiser(db, mailed, {
			...STARTED,
			email: 'ben@example.org',
			title: 'Bake sale for the shelter'
		});
		const mayas = await upload(maya.browser.header());
		expect((await saveWith(maya, mayas)).status).toBe(200);
		const bens = await upload(ben.browser.header());
		expect((await saveWith(ben, bens)).status).toBe(200);

		const taken = await saveWith(ben, mayas);
		expect(taken.status).toBe(400);
		expect(taken.data).toMatchObject({ photoRefused: PHOTO_NOT_STORED });
		expect(await photoOf(ben.pageId)).toBe(bens);
		expect(await photoOf(maya.pageId)).toBe(mayas);
	});

	it('cannot be a photo another supporter uploaded and has not used', async () => {
		const maya = await liveFundraiser(db, mailed);
		const ben = await liveFundraiser(db, mailed, {
			...STARTED,
			email: 'ben@example.org',
			title: 'Bake sale for the shelter'
		});
		const taken = await saveWith(ben, await upload(maya.browser.header()));
		expect([taken.status, taken.data]).toMatchObject([400, { photoRefused: PHOTO_NOT_STORED }]);
	});

	it('may be the page’s own photo again, or one the supporter just stored', async () => {
		const maya = await liveFundraiser(db, mailed);
		const first = await upload(maya.browser.header());
		expect((await saveWith(maya, first)).status).toBe(200);
		const second = await upload(maya.browser.header());
		expect((await saveWith(maya, second)).status).toBe(200);
		expect(await photoOf(maya.pageId)).toBe(second);
	});

	it('cannot be the organisation’s own image', async () => {
		const maya = await liveFundraiser(db, mailed);
		const logo = await upload(maya.browser.header());
		await run(stmt('update org_profile set logo_image_id = ?', logo));
		const taken = await saveWith(maya, logo);
		expect(taken.data).toMatchObject({ photoRefused: PHOTO_NOT_STORED });
		expect(await photoOf(maya.pageId)).toBeNull();
	});
});

describe('Edit profile', () => {
	const upload = async (cookie: string) => {
		const body = new FormData();
		body.set('file', new Blob([pngHeader(384, 384)], { type: 'image/png' }));
		const stored = await call(
			photo.action,
			request('/fundraise/photo?for=profile', { cookie, body })
		);
		return (stored.data as { id: string }).id;
	};
	const save = (cookie: string, name: string, photoId: string) =>
		call(
			profile.action,
			request('/fundraise/profile', {
				cookie,
				body: form({ intent: 'save', name, photo_id: photoId })
			})
		);
	const drawn = async (cookie: string) =>
		(await call(profile.loader, request('/fundraise/profile', { cookie }))).data;

	it('shows the saved name and photo in the frame and on the public page', async () => {
		const { browser, slug } = await liveFundraiser(db, mailed);
		const cookie = browser.header();
		const photoId = await upload(cookie);
		expect((await save(cookie, 'Maya R.', photoId)).data).toEqual({ savedAt: expect.any(Number) });
		const person = { name: 'Maya R.', email: 'maya@example.org', photoId };
		expect(await drawn(cookie)).toEqual({ profile: person, campaigns: 1 });
		expect((await call(frame.loader, request('/fundraise/pages', { cookie }))).data).toMatchObject({
			person,
			homeHref: '/fundraise/pages'
		});
		expect((await visitFundraiser(slug)).data).toMatchObject({
			fundraiser: { name: 'Maya R.', namePhotoId: photoId }
		});
		const served = await call(imageRoute.loader, request(`/image/${photoId}`), { id: photoId });
		expect(served.status).toBe(200);
		expect(served.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
	});

	it('takes no photo another supporter holds, on a profile or on a page, and leaves both as they were', async () => {
		const maya = await liveFundraiser(db, mailed);
		const ben = await liveFundraiser(db, mailed, { ...STARTED, email: 'ben@example.org' });
		const mayas = await upload(maya.browser.header());
		await save(maya.browser.header(), 'Maya Rivera', mayas);

		const taken = await save(ben.browser.header(), 'Ben', mayas);
		expect([taken.status, taken.data]).toMatchObject([400, { photoRefused: PHOTO_NOT_STORED }]);
		const at = `/fundraise/pages/${ben.pageId}`;
		const body = form({ ...EDITED, intent: 'save', photo_id: mayas });
		const onPage = await call(edit.action, request(at, { cookie: ben.browser.header(), body }), {
			id: ben.pageId
		});
		expect(onPage.status).toBe(400);
		expect(await drawn(ben.browser.header())).toMatchObject({ profile: { photoId: null } });
		expect(await drawn(maya.browser.header())).toMatchObject({ profile: { photoId: mayas } });
	});

	it('never writes the email, whatever is posted', async () => {
		const { browser } = await liveFundraiser(db, mailed);
		await call(
			profile.action,
			request('/fundraise/profile', {
				cookie: browser.header(),
				body: form({ intent: 'save', name: 'Maya', email: 'ben@example.org', photo_id: '' })
			})
		);
		expect(await drawn(browser.header())).toMatchObject({
			profile: { name: 'Maya', email: 'maya@example.org' }
		});
	});

	it('refuses a post from another site', async () => {
		const { browser } = await liveFundraiser(db, mailed);
		const forged = request('/fundraise/profile', {
			cookie: browser.header(),
			body: form({ intent: 'save', name: 'Taken over', photo_id: '' })
		});
		forged.headers.set('origin', 'https://attacker.example');
		forged.headers.set('sec-fetch-site', 'cross-site');
		expect((await call(profile.action, forged)).status).toBe(403);
		expect(await drawn(browser.header())).toMatchObject({ profile: { name: 'Maya Rivera' } });
	});
});

describe('Create campaign, opened by a supporter already signed in', () => {
	const at = '/fundraise/pages/new';
	const posted = { ...STARTED, title: 'Swim for the shelter' };

	it('is the dashboard’s, where the public form leads them', async () => {
		const { browser } = await liveFundraiser(db, mailed);
		const cookie = browser.header();
		expect((await call(start.loader, request('/fundraise', { cookie }))).location).toBe(at);
		expect((await call(next.loader, request(at, { cookie }))).data).toMatchObject({
			challenge: { altchaChallengeUrl: expect.any(String) }
		});
	});

	it('starts theirs under their own name and email, whatever is posted, and mails its link', async () => {
		const { browser } = await liveFundraiser(db, mailed);
		mailed.length = 0;
		const body = form({ ...posted, name: 'Someone Else', email: 'ben@example.org' });
		const started = await call(next.action, request(at, { cookie: browser.header(), body }));
		await lastWork.settled();
		expect([started.status, started.location]).toEqual([303, '/fundraise/sent']);
		expect(mailed.map(({ to }) => to)).toEqual(['maya@example.org']);
		expect(
			await db.select({ name: supporter.name, email: supporter.email }).from(supporter)
		).toEqual([{ name: 'Maya Rivera', email: 'maya@example.org' }]);
		expect((await ownPages(browser.header())).data).toMatchObject({
			pages: [{ title: 'Swim for the shelter', status: 'pending' }, { status: 'live' }]
		});
	});

	it('goes to My campaigns while the organisation takes no new campaigns, from a post too', async () => {
		const { browser } = await liveFundraiser(db, mailed);
		const cookie = browser.header();
		await setSupporterFundraisersEnabled(db, false);
		expect((await call(next.loader, request(at, { cookie }))).location).toBe('/fundraise/pages');
		const pressed = await call(next.action, request(at, { cookie, body: form(posted) }));
		expect(pressed.location).toBe(at);
		expect((await ownPages(cookie)).data).toMatchObject({ startHref: null, pages: [{}] });
	});
});

describe('Create campaign, opened by a visitor', () => {
	it('answers a blocked address, and one with a draft, exactly as a new one, and mails only the new', async () => {
		await db
			.insert(supporterBlock)
			.values({ email: 'sam@example.org', blockedAt: new Date(), blockedBy: 'staff' });
		const begin = async (email: string) => {
			const jar = cookieJar();
			const { status, location } = await postStart(jar, { ...STARTED, email });
			const checking = await call(
				sent.loader,
				request('/fundraise/sent', { cookie: jar.header() })
			);
			return { status, location, checking: checking.data };
		};
		const fresh = await begin('maya@example.org');
		expect(fresh).toMatchObject({
			status: 303,
			location: '/fundraise/sent',
			checking: { kind: 'start', email: 'maya@example.org' }
		});
		expect(await begin('maya@example.org')).toEqual(fresh);
		expect(await begin('sam@example.org')).toEqual({
			...fresh,
			checking: { ...(fresh.checking as object), email: 'sam@example.org' }
		});
		expect(mailed.map((message) => message.to)).toEqual(['maya@example.org']);
		expect(await db.$count(supporterPage)).toBe(1);
	});

	it('writes nothing, and points the spam check at a challenge address', async () => {
		expect(await db.$count(pageRow)).toBe(0);
		expect(await db.$count(supporterPage)).toBe(0);
		const drawn = await call(start.loader, request('/fundraise'));
		expect(drawn.data).toMatchObject({
			challenge: {
				altchaChallengeUrl: expect.stringMatching(/^\/api\/v1\/forms\/[^/]+\/challenge$/)
			}
		});
		expect(await db.$count(pageRow)).toBe(0);
		expect(await db.$count(supporterPage)).toBe(0);
	});
});

describe('a photo posted with a start', () => {
	/** Create campaign posted by a visitor with no session, the photo as its `photo` file. */
	const startWith = (bytes: Uint8Array<ArrayBuffer>, fields: Record<string, string> = {}) => {
		const body = form({ ...STARTED, ...fields });
		body.set('photo', new Blob([bytes], { type: 'image/png' }), 'photo.png');
		return call(start.action, request('/fundraise', { body }));
	};

	it('is stored with the page, for a visitor with no session', async () => {
		const started = await startWith(pngHeader(1600, 900));
		expect(started.location).toBe('/fundraise/sent');
		const [row] = await db.select({ photoId: supporterPage.photoId }).from(supporterPage);
		expect(row?.photoId).toEqual(expect.any(String));
		expect(await db.$count(image, eq(image.id, row?.photoId ?? ''))).toBe(1);
	});

	it('is the only photo a start takes: a posted photo id is dropped', async () => {
		const started = await call(
			start.action,
			request('/fundraise', { body: form({ ...STARTED, photo_id: 'no-such-image' }) })
		);
		expect(started.location).toBe('/fundraise/sent');
		const [row] = await db.select({ photoId: supporterPage.photoId }).from(supporterPage);
		expect(row?.photoId).toBeNull();
	});

	it('is refused narrower than a page photo, storing neither it nor the page', async () => {
		const before = await db.$count(image);
		const refused = await startWith(pngHeader(800, 450));
		expect(refused.status).toBe(400);
		expect(refused.data).toMatchObject({ refused: 'photo_missing' });
		expect(await db.$count(image)).toBe(before);
		expect(await db.$count(supporterPage)).toBe(0);
	});

	it('is refused when it is no image, storing nothing', async () => {
		const before = await db.$count(image);
		const refused = await startWith(new TextEncoder().encode('<svg/>'));
		expect(refused.data).toMatchObject({ refused: 'photo_missing' });
		expect(await db.$count(image)).toBe(before);
	});

	it('is refused past the upload cap, with the page unwritten', async () => {
		const body = form(STARTED);
		body.set('photo', new Blob([new Uint8Array(UPLOAD_MAX + 1)]), 'photo.png');
		// the multipart bytes posted as one buffer, as a browser's upload arrives: a body streamed
		// from a `FormData` throws past the read's cancel inside undici.
		const encoded = new Response(body);
		const caller = request('/fundraise');
		const headers = new Headers(caller.headers);
		headers.set('content-type', encoded.headers.get('content-type') ?? '');
		const posted = new Request(caller.url, {
			method: 'POST',
			headers,
			body: await encoded.arrayBuffer()
		});
		const refused = await call(start.action, posted);
		expect(refused.status).toBe(400);
		expect(refused.data).toMatchObject({ refused: 'photo_missing' });
		expect(await db.$count(supporterPage)).toBe(0);
	});

	it('is not read when the spam check does not clear', async () => {
		const before = await db.$count(image);
		const refused = await startWith(pngHeader(1600, 900), { challenge: 'unsolved' });
		expect(refused.data).toMatchObject({ refused: 'challenge_failed' });
		expect(await db.$count(image)).toBe(before);
	});
});

describe('what a supporter is shown', () => {
	it('carries no donor email, address or payment method, and no secret', async () => {
		const { browser, pageId, formId } = await liveFundraiser(db, mailed);
		await gift(db, formId, 10_000);
		const screens = [
			await ownPages(browser.header()),
			await call(edit.loader, request(`/fundraise/pages/${pageId}`, { cookie: browser.header() }), {
				id: pageId
			}),
			await call(frame.loader, request('/fundraise/pages', { cookie: browser.header() })),
			await call(profile.loader, request('/fundraise/profile', { cookie: browser.header() }))
		];
		for (const screen of screens) {
			const text = JSON.stringify(screen.data);
			expect(text).not.toContain('ada@example.org');
			expect(text).not.toMatch(/sk_test|whsec_|mail-secret|card|payment/i);
		}
		const publicPage = JSON.stringify((await visitFundraiser('run-for-the-shelter')).data);
		expect(publicPage).not.toContain('maya@example.org');
		expect(publicPage).not.toContain('ada@example.org');
		expect(publicPage).not.toMatch(/sk_test|whsec_|mail-secret/);
		expect(publicPage).toContain(ORIGIN);
	});
});
