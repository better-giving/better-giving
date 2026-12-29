import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, type Db } from '$lib/server/db/client';
import { client } from '$lib/server/db/database.testing';
import { WHICH_FORM } from '$lib/forms/definition';
import { supporterPage } from '$lib/server/db/schema';
import { gift } from '$lib/server/pages/settled-gifts.testing';
import { endOwnFundraiser } from '$lib/server/supporters/pages';
import { supporterSessionCookieName } from '$lib/server/supporters/session';
import { createDeferredWork } from '$lib/server/runtime/deferred';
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
	visitDonorPage,
	visitFundraiser
} from '../supporter-routes.testing';
import { formBody, page, signInAsDeployer, signInAsMember } from '../webhook-routes.testing';
import * as adminLayout from './_app';
import * as admin from './_app.admin.campaigns._index';
import * as list from './_supporter.fundraise.pages._index';
import * as edit from './_supporter.fundraise.pages.$id._index';
import * as profile from './_supporter.fundraise.profile';
import * as surface from './api.v1';
import * as servedConfig from './api.v1.forms.$id.config';
import * as donate from './_index';
import * as start from './fundraise._index';
import * as open from './fundraise.open';
import * as sent from './fundraise.sent';
import * as signIn from './fundraise.sign-in';

// a supporter's fundraiser from start to end, driven through the route modules in-process against
// the real database: the start, the mailed confirm link, the edit screen, a gift on the public page,
// staff hiding and showing it again, the organisation switching supporter campaigns off, and the
// end. no /admin browser spec exists (AGENTS.md → Never), and packages/form is the one
// browser package, so this spec is the one end-to-end check of the supporter flow.
//
// the mail transport is the one thing stubbed, for ./forgot.db.spec.ts's reason: the link is
// composed by the routes, and the address in the message is the assertion worth having.

type Message = { to: string; subject: string; html: string; text: string };

const mailed = vi.hoisted(() => [] as Message[]);

vi.mock('$lib/server/email/factory', () => ({
	createEmailProvider: () => ({
		async send(message: Message) {
			mailed.push(message);
			return { ok: true as const };
		}
	})
}));

let db: Db;
beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	mailed.length = 0;
	await freshSupporterDeployment();
});

describe('starting a fundraiser and opening its confirm link', () => {
	it('goes on to Check your email with the address, and mails a link that publishes the page once', async () => {
		const browser = cookieJar();
		const started = await postStart(browser);
		expect(started.status).toBe(303);
		expect(started.location).toBe('/fundraise/sent');

		const checking = await call(
			sent.loader,
			request('/fundraise/sent', { cookie: browser.header() })
		);
		browser.take(checking);
		expect(checking.data).toMatchObject({ kind: 'start', email: 'maya@example.org' });
		// the address rides in the flash and never in the address bar, and is spent by the screen.
		expect(started.location).not.toContain('maya');
		const reloaded = await call(
			sent.loader,
			request('/fundraise/sent', { cookie: browser.header() })
		);
		expect(reloaded.location).toBe('/fundraise');

		expect(mailed).toHaveLength(1);
		expect(mailed[0]?.to).toBe('maya@example.org');
		const token = tokenIn(mailed[0]?.text ?? '');

		const shown = await call(open.loader, request(`/fundraise/open?token=${token}`));
		expect(shown.status).toBe(200);
		expect(shown.data).toMatchObject({ purpose: 'confirm' });
		expect((await visitFundraiser('run-for-the-shelter')).status).toBe(404);

		const opened = await openLink(token);
		browser.take(opened);
		expect(opened.status).toBe(303);
		expect(opened.headers.get('cache-control')).toBe('no-store');
		expect(browser.has(supporterSessionCookieName(true))).toBe(true);
		const editPath = opened.location ?? '';
		const pageId = editPath.split('/').at(-1) ?? '';
		expect(editPath).toBe(`/fundraise/pages/${pageId}`);

		const first = await call(edit.loader, request(editPath, { cookie: browser.header() }), {
			id: pageId
		});
		browser.take(first);
		expect(first.data).toMatchObject({
			justPublished: true,
			page: { title: 'Run for the shelter', status: 'live', address: '/f/run-for-the-shelter' }
		});
		const second = await call(edit.loader, request(editPath, { cookie: browser.header() }), {
			id: pageId
		});
		expect(second.data).toMatchObject({ justPublished: false });

		const visited = await visitFundraiser('run-for-the-shelter');
		expect(visited.status).toBe(200);
		expect(visited.data).toMatchObject({
			kind: 'live',
			fundraiser: { title: 'Run for the shelter', name: 'Maya Rivera', raisedMinor: 0 }
		});
	});
});

describe('a confirm link opened after its hour', () => {
	const STARTED_AT = new Date('2026-11-11T12:00:00.000Z');
	const LATER_THAT_DAY = new Date('2026-11-11T18:00:00.000Z');

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'], now: STARTED_AT });
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('is replaced by a sign-in link, and Publish then takes the campaign live', async () => {
		await postStart(cookieJar());
		const late = tokenIn(mailed[0]?.text ?? '');

		vi.setSystemTime(LATER_THAT_DAY);
		expect((await openLink(late)).location).toBe('/fundraise/sign-in');
		await call(
			signIn.action,
			request('/fundraise/sign-in', {
				body: form({ intent: 'request-link', email: STARTED.email })
			})
		);
		await lastWork.settled();
		const browser = cookieJar();
		browser.take(await openLink(tokenIn(mailed[1]?.text ?? '')));
		const mine = await call(list.loader, request('/fundraise/pages', { cookie: browser.header() }));
		const [waiting] = (mine.data as { pages: { id: string; status: string }[] }).pages;
		if (!waiting) throw new Error('the campaign is not on the supporter’s list');
		expect(waiting.status).toBe('pending');
		expect((await visitFundraiser('run-for-the-shelter')).status).toBe(404);

		const at = `/fundraise/pages/${waiting.id}`;
		const shown = await call(edit.loader, request(at, { cookie: browser.header() }), {
			id: waiting.id
		});
		expect(shown.data).toMatchObject({
			publishOpen: true,
			page: { deletedAt: '2026-11-18T12:00:00.000Z' }
		});
		const published = await call(
			edit.action,
			request(at, {
				cookie: browser.header(),
				body: form({ ...STARTED, photo_id: '', intent: 'publish' })
			}),
			{ id: waiting.id }
		);
		browser.take(published);
		expect(published.status).toBe(303);
		expect(published.location).toBe(at);
		const landed = await call(edit.loader, request(at, { cookie: browser.header() }), {
			id: waiting.id
		});
		expect(landed.data).toMatchObject({
			justPublished: true,
			page: {
				status: 'live',
				deletedAt: null,
				opens: true
			}
		});
		expect((await visitFundraiser('run-for-the-shelter')).data).toMatchObject({ kind: 'live' });
	});
});

describe('Send it again on Check your email', () => {
	/** the start's Check your email drawn in `browser`, then Send it again pressed there. */
	async function resendAfterStart(browser: ReturnType<typeof cookieJar>, email = STARTED.email) {
		browser.take(await call(sent.loader, request('/fundraise/sent', { cookie: browser.header() })));
		const pressed = await call(
			sent.action,
			request('/fundraise/sent', {
				cookie: browser.header(),
				body: form({ intent: 'resend', email })
			})
		);
		await lastWork.settled();
		return pressed;
	}

	it('after a start, mails a fresh confirm link that publishes the page, and the first still opens once', async () => {
		const browser = cookieJar();
		await postStart(browser);
		const first = tokenIn(mailed[0]?.text ?? '');
		const pressed = await resendAfterStart(browser);
		expect(pressed.status).toBe(200);
		expect(mailed).toHaveLength(2);
		expect(mailed[1]?.to).toBe('maya@example.org');
		const fresh = tokenIn(mailed[1]?.text ?? '');

		const opened = await openLink(fresh);
		expect(opened.location).toMatch(/^\/fundraise\/pages\//);
		const visited = await visitFundraiser('run-for-the-shelter');
		expect(visited.data).toMatchObject({ kind: 'live' });
		expect((await openLink(first)).location).toMatch(/^\/fundraise\/pages\//);
		expect((await openLink(first)).location).toBe('/fundraise/sign-in');
	});

	it('after a sign-in request that follows a start, mails a sign-in link and publishes nothing', async () => {
		const browser = cookieJar();
		await postStart(browser);
		browser.take(await call(sent.loader, request('/fundraise/sent', { cookie: browser.header() })));
		browser.take(
			await call(
				signIn.action,
				request('/fundraise/sign-in', {
					cookie: browser.header(),
					body: form({ intent: 'request-link', email: STARTED.email })
				})
			)
		);
		await lastWork.settled();
		await resendAfterStart(browser);
		expect(mailed).toHaveLength(3);
		const opened = await openLink(tokenIn(mailed[2]?.text ?? ''));
		expect(opened.location).toBe('/fundraise/pages');
		expect((await visitFundraiser('run-for-the-shelter')).data).not.toMatchObject({ kind: 'live' });
	});

	it('after a start, answers another address as it answers the started one, and mails nobody', async () => {
		const browser = cookieJar();
		await postStart(browser);
		const pressed = await resendAfterStart(browser, 'nobody@example.org');
		expect(pressed.status).toBe(200);
		expect(mailed).toHaveLength(1);
	});
});

const adminScreen = page('admin/campaigns', admin);
const adminEndpoint = mountRoutes([
	{ path: undefined, module: adminLayout },
	{ path: 'admin/campaigns', module: admin }
]);

/** a press on the Supporter campaigns tab with pinned origin and awaited deferred work. */
async function pressWithMail(staff: string, fields: Record<string, string>) {
	const deferred = createDeferredWork();
	const answer = await adminEndpoint(
		new Request(`${ORIGIN}/admin/campaigns`, {
			method: 'POST',
			headers: { cookie: staff, origin: ORIGIN },
			body: formBody(fields)
		}),
		{ env: supporterEnv(), deferred }
	);
	await deferred.settled();
	return answer;
}

/** a press on the Supporter campaigns tab, by `staff`'s session. */
function press(staff: string, fields: Record<string, string>) {
	return adminScreen.post('/admin/campaigns', staff, formBody(fields));
}

/** Switch supporter campaigns on or off from their tab, by `staff`'s session. */
function saveSetting(staff: string, ticked: Record<string, string>) {
	return adminScreen.post(
		'/admin/campaigns?tab=supporters&index',
		staff,
		formBody({ [WHICH_FORM]: 'settings-supporter-campaigns', ...ticked })
	);
}

const configEndpoint = mountRoutes([
	{ path: 'api/v1', module: surface },
	{ path: 'forms/:id/config', module: servedConfig }
]);

/** whether the donation form on the page could take a gift: the config it boots on, served. */
async function takesGifts(formId: string): Promise<boolean> {
	const answer = await configEndpoint(request(`/api/v1/forms/${formId}/config`), {
		env: supporterEnv()
	});
	return answer.ok;
}

/** the supporter's list as My campaigns receives it. */
async function ownPagesList(browser: ReturnType<typeof cookieJar>) {
	const answer = await call(list.loader, request('/fundraise/pages', { cookie: browser.header() }));
	return answer.data as { pages: Record<string, unknown>[] };
}

/** the page as its edit screen is handed it, in the supporter's browser. */
async function edited(browser: ReturnType<typeof cookieJar>, pageId: string) {
	const answer = await call(
		edit.loader,
		request(`/fundraise/pages/${pageId}`, { cookie: browser.header() }),
		{ id: pageId }
	);
	return (answer.data as { page: Record<string, unknown> }).page;
}

describe('a fundraiser’s life, from its first edit to its end', () => {
	it('edits, raises, is hidden and shown, outlives the setting, and ends', async () => {
		const { browser, pageId, formId, slug } = await liveFundraiser(db, mailed);

		// the edit, and the screen staying with Saved.
		const saved = await call(
			edit.action,
			request(`/fundraise/pages/${pageId}`, {
				cookie: browser.header(),
				body: form({
					intent: 'save',
					title: 'Run for the new shelter',
					goal_mode: 'fixed',
					goal: '750',
					story: 'Now running 21k.',
					photo_id: '',
					end_date: '',
					time_zone: ''
				})
			}),
			{ id: pageId }
		);
		expect(saved.status).toBe(200);
		expect(saved.data).toMatchObject({ savedAt: expect.any(Number) });
		expect(await edited(browser, pageId)).toMatchObject({
			title: 'Run for the new shelter',
			goalMinor: 75_000
		});

		// their name, edited on their profile, signs the page.
		const renamed = await call(
			profile.action,
			request('/fundraise/profile', {
				cookie: browser.header(),
				body: form({ intent: 'save', name: 'Maya R.', photo_id: '' })
			})
		);
		expect(renamed.data).toEqual({ savedAt: expect.any(Number) });

		// a gift through the page's own form moves both totals.
		expect(await takesGifts(formId)).toBe(true);
		await gift(db, formId, 10_000);
		expect(await edited(browser, pageId)).toMatchObject({ raisedMinor: 10_000, gifts: 1 });
		expect((await visitFundraiser(slug)).data).toMatchObject({
			kind: 'live',
			fundraiser: { title: 'Run for the new shelter', name: 'Maya R.', raisedMinor: 10_000 }
		});

		// staff hide it: not found to the public, no gift taken, and the supporter told why.
		const staff = await signInAsDeployer(db);
		const hidden = await press(staff, {
			[WHICH_FORM]: 'supporter-page-hide',
			page_id: pageId,
			note: 'Please take the phone number out of the story.'
		});
		expect(await hidden.json()).toMatchObject({ landed: 'hidden', pageId });
		const notFound = await visitFundraiser(slug);
		expect(notFound.status).toBe(404);
		expect(notFound.data).toEqual({ kind: 'refused' });
		expect((await visitFundraiser('nobody-holds-this')).data).toEqual(notFound.data);
		expect(await takesGifts(formId)).toBe(false);
		expect(await edited(browser, pageId)).toMatchObject({
			hidden: true,
			hiddenNote: 'Please take the phone number out of the story.'
		});

		// and show it again: back as it stood.
		const shown = await press(staff, { [WHICH_FORM]: 'supporter-page-show', page_id: pageId });
		expect(await shown.json()).toMatchObject({ landed: 'shown', pageId });
		expect((await visitFundraiser(slug)).status).toBe(200);
		expect(await takesGifts(formId)).toBe(true);

		// the organisation switches supporter campaigns off: no new start, no entry card, the live
		// page live.
		expect((await saveSetting(staff, {})).status).toBe(200);
		const listed = await adminScreen.get('/admin/campaigns?tab=supporters', staff);
		expect(await listed.json()).toMatchObject({
			supporters: { enabled: false, pages: [{ id: pageId }] }
		});
		expect((await call(start.loader, request('/fundraise'))).data).toMatchObject({ open: false });
		const refused = await call(
			start.action,
			request('/fundraise', { body: form({ ...STARTED, email: 'ben@example.org' }) })
		);
		expect(refused.status).toBe(303);
		expect(refused.location).toBe('/fundraise');
		expect(await entryCardOnDonate()).toBe(false);
		expect((await visitFundraiser(slug)).data).toMatchObject({
			kind: 'live',
			fundraiserEntry: false
		});
		await saveSetting(staff, { enabled: 'on' });
		expect(await entryCardOnDonate()).toBe(true);

		// the supporter ends it: the address answers 200 with the final total, and takes no gift.
		const ended = await call(
			edit.action,
			request(`/fundraise/pages/${pageId}`, {
				cookie: browser.header(),
				body: form({ intent: 'end' })
			}),
			{ id: pageId }
		);
		expect(ended.status).toBe(303);
		expect(ended.location).toBe('/fundraise/pages');
		const after = await visitFundraiser(slug);
		expect(after.status).toBe(200);
		expect(after.data).toMatchObject({
			kind: 'ended',
			fundraiser: { title: 'Run for the new shelter', raisedMinor: 10_000, goalMinor: 75_000 }
		});
		expect(await takesGifts(formId)).toBe(false);
		const left = await call(list.loader, request('/fundraise/pages', { cookie: browser.header() }));
		expect(left.data).toMatchObject({
			pages: [{ id: pageId, status: 'ended', opens: true, editHref: null }],
			startHref: '/fundraise/pages/new'
		});
	});

	it('lets a member hide and show, and gives them no way to the setting', async () => {
		const { pageId } = await liveFundraiser(db, mailed);
		const member = await signInAsMember(db);
		const listed = await adminScreen.get('/admin/campaigns?tab=supporters', member);
		expect(await listed.json()).toMatchObject({
			supporters: {
				enabled: true,
				mayManage: false,
				pages: [{ id: pageId, viewHref: '/f/run-for-the-shelter' }]
			}
		});
		expect(
			await (
				await press(member, { [WHICH_FORM]: 'supporter-page-hide', page_id: pageId, note: '' })
			).json()
		).toMatchObject({ landed: 'hidden' });
		const relisted = await adminScreen.get('/admin/campaigns?tab=supporters', member);
		expect(await relisted.json()).toMatchObject({
			supporters: {
				pages: [{ id: pageId, viewHref: `/admin/supporter-pages/${pageId}/preview` }]
			}
		});
		expect((await saveSetting(member, {})).status).toBe(404);
		expect((await call(start.loader, request('/fundraise'))).data).toMatchObject({ open: true });
	});

	it('refuses a press naming no form on the screen, and writes nothing', async () => {
		const { pageId, slug } = await liveFundraiser(db, mailed);
		const staff = await signInAsDeployer(db);
		const unnamed = await press(staff, { intent: 'hide', page_id: pageId, note: '' });
		expect(unnamed.status).toBe(400);
		expect(await unnamed.text()).toContain(WHICH_FORM);
		expect((await visitFundraiser(slug)).status).toBe(200);
	});

	it('ends a live campaign from admin with an optional message and sends one email (none on repeat)', async () => {
		const { pageId, formId, slug } = await liveFundraiser(db, mailed);
		mailed.length = 0;
		await gift(db, formId, 10_000);
		await gift(db, formId, 5_000);
		const staff = await signInAsMember(db);

		const ended = await pressWithMail(staff, {
			[WHICH_FORM]: 'supporter-page-end',
			page_id: pageId,
			message: 'Thank you for leading this drive.'
		});
		expect(ended.status).toBe(200);
		expect(await ended.json()).toMatchObject({ landed: 'ended', pageId });
		expect(mailed).toHaveLength(1);
		expect(mailed[0]?.to).toBe('maya@example.org');
		expect(mailed[0]?.subject).toBe('Your campaign has ended: Run for the shelter');
		expect(mailed[0]?.text).toContain('Thank you for leading this drive.');
		expect(mailed[0]?.text).toContain('USD 150.00 from 1 donor');
		expect(mailed[0]?.text).toContain(`${ORIGIN}/f/${slug}`);

		const repeated = await pressWithMail(staff, {
			[WHICH_FORM]: 'supporter-page-end',
			page_id: pageId,
			message: 'Second attempt.'
		});
		expect(repeated.status).toBe(200);
		expect(await repeated.json()).toMatchObject({ landed: 'ended', pageId });
		expect(mailed).toHaveLength(1);
		expect((await visitFundraiser(slug)).data).toMatchObject({ kind: 'ended' });
	});

	it('sends only the winning message when two staff requests end the same campaign together', async () => {
		const { pageId } = await liveFundraiser(db, mailed);
		const staff = await signInAsMember(db);
		mailed.length = 0;
		const messages = ['Thank you for running.', 'You made a difference.'];
		const answers = await Promise.all(
			messages.map((message) =>
				pressWithMail(staff, { [WHICH_FORM]: 'supporter-page-end', page_id: pageId, message })
			)
		);
		const [first, second] = await Promise.all(answers.map((answer) => answer.json()));
		expect(first).toMatchObject({ landed: 'ended', pageId });
		expect(second).toEqual(first);
		expect(mailed).toHaveLength(1);
		expect(messages.filter((message) => mailed[0]?.text.includes(message))).toHaveLength(1);
	});

	it('confirms the end even if the email’s ledger read fails', async () => {
		const { pageId, slug } = await liveFundraiser(db, mailed);
		const staff = await signInAsMember(db);
		mailed.length = 0;
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		// shadow the ledger on this connection only, leaving the campaign write available.
		await client.execute('create temp view ledger_entry as select 1');
		try {
			const answer = await pressWithMail(staff, {
				[WHICH_FORM]: 'supporter-page-end',
				page_id: pageId,
				message: ''
			});
			expect(answer.status).toBe(200);
			expect(await answer.json()).toMatchObject({ landed: 'ended', pageId });
			expect(mailed).toHaveLength(0);
			expect(logged).toHaveBeenCalledWith(expect.stringContaining(pageId), expect.any(Error));
		} finally {
			await client.execute('drop view temp.ledger_entry');
		}
		expect((await visitFundraiser(slug)).data).toMatchObject({ kind: 'ended' });
	});

	it('omits the page link in the ended email when staff end a hidden campaign', async () => {
		const { pageId, slug } = await liveFundraiser(db, mailed);
		mailed.length = 0;
		const staff = await signInAsMember(db);
		await press(staff, { [WHICH_FORM]: 'supporter-page-hide', page_id: pageId, note: 'review' });

		const ended = await pressWithMail(staff, {
			[WHICH_FORM]: 'supporter-page-end',
			page_id: pageId,
			message: ''
		});
		expect(ended.status).toBe(200);
		expect(await ended.json()).toMatchObject({ landed: 'ended', pageId });
		expect(mailed).toHaveLength(1);
		expect(mailed[0]?.text).not.toContain(`/f/${slug}`);
		expect(mailed[0]?.text).not.toContain('View your page');
		expect(mailed[0]?.text).not.toContain('Anyone with the link');
	});

	it('supports none and smart goal modes across list, edit and public views', async () => {
		const { browser, pageId, formId, slug } = await liveFundraiser(db, mailed, {
			...STARTED,
			goal_mode: 'none',
			goal: ''
		});
		await gift(db, formId, 10_000);
		expect((await ownPagesList(browser)).pages).toMatchObject([
			{ id: pageId, goalMinor: null, raisedMinor: 10_000 }
		]);
		expect(await edited(browser, pageId)).toMatchObject({ goalMinor: null, goalSmart: false });
		expect((await visitFundraiser(slug)).data).toMatchObject({
			kind: 'live',
			fundraiser: { goalMinor: null, goalReached: false, raisedMinor: 10_000 }
		});

		const saved = await call(
			edit.action,
			request(`/fundraise/pages/${pageId}`, {
				cookie: browser.header(),
				body: form({
					intent: 'save',
					title: STARTED.title,
					goal_mode: 'smart',
					goal: '',
					story: STARTED.story,
					photo_id: '',
					end_date: '',
					time_zone: ''
				})
			}),
			{ id: pageId }
		);
		expect(saved.status).toBe(200);
		expect((await ownPagesList(browser)).pages).toMatchObject([{ id: pageId, goalMinor: 20_000 }]);
		expect(await edited(browser, pageId)).toMatchObject({
			goalMinor: null,
			goalSmart: true
		});
		expect((await visitFundraiser(slug)).data).toMatchObject({
			kind: 'live',
			fundraiser: { goalMinor: 20_000, goalReached: false }
		});

		await call(
			edit.action,
			request(`/fundraise/pages/${pageId}`, {
				cookie: browser.header(),
				body: form({ intent: 'end' })
			}),
			{ id: pageId }
		);
		expect(await edited(browser, pageId)).toMatchObject({
			status: 'ended',
			goalMinor: 20_000,
			goalSmart: true
		});
	});

	it('opens a page ended before its confirm link through the preview, as the public cannot see it', async () => {
		await postStart(cookieJar());
		const [started] = await db
			.select({ id: supporterPage.id, supporterId: supporterPage.supporterId })
			.from(supporterPage);
		if (!started) throw new Error('the start wrote no page');
		await endOwnFundraiser(db, started.supporterId, started.id, new Date());
		const listed = await adminScreen.get(
			'/admin/campaigns?tab=supporters',
			await signInAsMember(db)
		);
		expect(await listed.json()).toMatchObject({
			supporters: {
				pages: [{ id: started.id, viewHref: `/admin/supporter-pages/${started.id}/preview` }]
			}
		});
	});
});

describe('a supporter campaign with a planned end date', () => {
	const START_NOW = new Date('2026-12-29T18:00:00.000Z');
	const AFTER_END = new Date('2027-01-01T08:00:00.000Z');

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'], now: START_NOW });
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('ends early on the same local day in the admin response, the public page and the email', async () => {
		const { pageId, slug } = await liveFundraiser(db, mailed, {
			...STARTED,
			end_date: '2026-12-31',
			time_zone: 'America/New_York'
		});
		mailed.length = 0;
		vi.setSystemTime(new Date('2026-12-31T03:00:00.000Z'));
		const staff = await signInAsMember(db);
		const fields = { [WHICH_FORM]: 'supporter-page-end', page_id: pageId, message: '' };
		const result = {
			landed: 'ended',
			pageId,
			endedAt: '2026-12-31T03:00:00.000Z',
			endedOn: '2026-12-30'
		};
		expect(await (await pressWithMail(staff, fields)).json()).toEqual(result);
		expect((await visitFundraiser(slug)).data).toMatchObject({
			kind: 'ended',
			fundraiser: { endedOn: '2026-12-30' }
		});
		expect(mailed[0]?.text).toContain('On December 30, 2026, Riverbank Trust ended your campaign.');
		vi.setSystemTime(new Date('2026-12-31T06:00:00.000Z'));
		expect(await (await pressWithMail(staff, fields)).json()).toEqual(result);
		expect(mailed).toHaveLength(1);
	});

	it('refuses today on start, stores tomorrow, and turns ended across public, supporter and admin once passed', async () => {
		const refusedToday = await call(
			start.action,
			request('/fundraise', {
				body: form({ ...STARTED, end_date: '2026-12-29', time_zone: 'America/Los_Angeles' })
			})
		);
		expect(refusedToday.status).toBe(400);
		expect(JSON.stringify(refusedToday.data)).toContain('pick a date after today');

		const { browser, pageId, formId, slug } = await liveFundraiser(db, mailed, {
			...STARTED,
			end_date: '2026-12-31',
			time_zone: 'America/Los_Angeles'
		});
		const liveVisit = await visitFundraiser(slug);
		expect(liveVisit.status).toBe(200);
		expect(liveVisit.data).toMatchObject({
			kind: 'live',
			fundraiser: { endsAt: '2027-01-01T07:59:59.999Z' }
		});
		expect(await takesGifts(formId)).toBe(true);

		// past endsAt with no background job.
		vi.setSystemTime(AFTER_END);

		expect(await takesGifts(formId)).toBe(false);
		const endedVisit = await visitFundraiser(slug);
		expect(endedVisit.status).toBe(200);
		expect(endedVisit.data).toMatchObject({
			kind: 'ended',
			fundraiser: { title: STARTED.title, endedOn: '2026-12-31' }
		});

		const detail = await call(
			edit.loader,
			request(`/fundraise/pages/${pageId}`, { cookie: browser.header() }),
			{ id: pageId }
		);
		expect(detail.status).toBe(200);
		expect(detail.data).toMatchObject({
			page: { status: 'ended', endedOn: '2026-12-31' }
		});

		const triedEdit = await call(
			edit.action,
			request(`/fundraise/pages/${pageId}`, {
				cookie: browser.header(),
				body: form({
					intent: 'save',
					title: 'Try reopen',
					goal_mode: 'fixed',
					goal: '500',
					story: 'Nope',
					photo_id: '',
					end_date: '2027-02-01',
					time_zone: 'UTC'
				})
			}),
			{ id: pageId }
		);
		expect(triedEdit.status).toBe(303);
		expect(triedEdit.location).toBe(`/fundraise/pages/${pageId}`);

		const mine = await call(list.loader, request('/fundraise/pages', { cookie: browser.header() }));
		expect(mine.data).toMatchObject({
			pages: [{ id: pageId, status: 'ended', endDay: '2026-12-31', editHref: null }]
		});

		const staff = await signInAsMember(db);
		const endedFilter = await adminScreen.get(
			'/admin/campaigns?tab=supporters&status=ended',
			staff
		);
		expect(await endedFilter.json()).toMatchObject({
			supporters: {
				total: 1,
				pages: [{ id: pageId, status: 'ended', endedOn: '2026-12-31' }]
			}
		});
		const liveFilter = await adminScreen.get('/admin/campaigns?tab=supporters&status=live', staff);
		expect(await liveFilter.json()).toMatchObject({
			supporters: { total: 0, pages: [] }
		});
	});
});

/** whether / draws the card that starts a fundraiser. */
async function entryCardOnDonate(): Promise<boolean> {
	const drawn = await visitDonorPage(donate, '/', '/');
	return (drawn.data as { view?: { fundraiserEntry?: boolean } }).view?.fundraiserEntry === true;
}
