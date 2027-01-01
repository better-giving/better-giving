import { afterEach, beforeEach, it, expect, onTestFinished, vi } from 'vitest';
import { WHICH_FORM } from '$lib/forms/definition';
import { createDb } from '$lib/server/db/client';
import { client } from '$lib/server/db/database.testing';
import { supporterPage } from '$lib/server/db/schema';
import { createDeferredWork } from '$lib/server/runtime/deferred';
import { fromCaller, pendingPage } from '$lib/server/supporters/fundraiser.testing';
import { signInWithLink } from '$lib/server/supporters/links';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import {
	call,
	cookieJar,
	form,
	freshSupporterDeployment,
	lastWork,
	openLink,
	ORIGIN,
	postStart,
	request,
	STARTED,
	supporterEnv,
	tokenIn,
	visitFundraiser
} from '../supporter-routes.testing';
import { formBody, signInAsDeployer, signInAsMember } from '../webhook-routes.testing';
import type { SendResult } from '$lib/server/email/provider';
import * as layout from './_app';
import * as campaigns from './_app.admin.campaigns._index';
import * as preview from './_app.admin.supporter-pages.$id.review';
import * as edit from './_supporter.fundraise.pages.$id._index';
import * as startForm from './fundraise._index';

type Letter = { to: string; subject: string; html: string; text: string };
const mailed = vi.hoisted(() => [] as Letter[]);
const transport = vi.hoisted(() => ({ refusal: null as SendResult | null }));
vi.mock('$lib/server/email/factory', () => ({
	createEmailProvider: () => ({
		async send(message: Letter) {
			mailed.push(message);
			return transport.refusal ?? { ok: true as const };
		}
	})
}));
const db = createDb(client);
const staffAddress = 'nadia@riverbanktrust.org';
const queue = '/admin/campaigns?tab=supporters';
const reviewRoute = mountRoutes([
	{ path: undefined, module: layout },
	{ path: 'admin/supporter-pages/:id/review', module: preview }
]);
const listRoute = mountRoutes([
	{ path: undefined, module: layout },
	{ path: 'admin/campaigns', module: campaigns }
]);
type Fields = Record<string, string>;

beforeEach(async () => {
	mailed.length = 0;
	await freshSupporterDeployment();
});
afterEach(() => {
	vi.useRealTimers();
});

async function staffRequest(
	route: RouteRequester,
	at: string,
	cookie: string,
	fields?: Fields,
	env = supporterEnv()
) {
	const deferred = createDeferredWork();
	const response = await route(
		request(at, fields ? { cookie, body: formBody(fields) } : { cookie }),
		{ env, deferred }
	);
	await deferred.settled();
	return response;
}

async function start(email = 'maya@example.org') {
	const browser = cookieJar();
	await postStart(browser, { ...STARTED, email });
	const opened = await openLink(tokenIn(mailed.at(-1)?.text ?? ''));
	await lastWork.settled();
	browser.take(opened);
	const path = opened.location ?? '';
	const id = path.split('/').at(-1);
	if (!id) throw new Error('Missing campaign link');
	const reviewPath = `/admin/supporter-pages/${id}/review`;
	const read = async () =>
		(await call(edit.loader, request(path, { cookie: browser.header() }), { id })).data;
	const current = async () => {
		const { review } = (await read()) as { review: { id: string } };
		return review.id;
	};
	const post = async (fields: Fields) => {
		const answer = await call(
			edit.action,
			request(path, { cookie: browser.header(), body: form(fields) }),
			{ id }
		);
		await lastWork.settled();
		return answer.status;
	};
	return {
		reviewPath,
		path,
		read,
		current,
		send: (version: number, changes: Fields = {}) =>
			post({
				...STARTED,
				photo_id: '',
				intent: 'submit-review',
				version: String(version),
				...changes
			}),
		withdraw: (review_id: string) => post({ intent: 'withdraw', review_id }),
		inspect: (cookie: string, env?: Env) =>
			staffRequest(reviewRoute, reviewPath, cookie, undefined, env),
		decide: (cookie: string, review_id: string, decline?: Fields, env?: Env) =>
			staffRequest(
				reviewRoute,
				reviewPath,
				cookie,
				decline
					? { [WHICH_FORM]: 'supporter-page-decline', review_id, message: '', ...decline }
					: { [WHICH_FORM]: 'supporter-page-approve', review_id },
				env
			)
	};
}

it('mails staff a private review link, then one summary counting new pages and edits on the next arrival after 24 hours', async () => {
	const clock = Date.parse('2026-11-11T12:00:00Z');
	vi.useFakeTimers({ toFake: ['Date'], now: clock });
	const staff = await signInAsMember(db);
	const campaign = await start();
	const notices = () => mailed.filter((message) => message.to === staffAddress);
	expect(notices()).toHaveLength(1);
	expect(notices()[0]?.text).toContain(ORIGIN + campaign.reviewPath);
	expect((await campaign.inspect('')).headers.get('location')).toMatch(/^\/login/);
	const id = await campaign.current();
	expect(await (await campaign.inspect(staff)).json()).toMatchObject({
		reviewId: id,
		state: 'waiting',
		content: { title: STARTED.title }
	});
	expect(await (await campaign.decide(staff, id)).json()).toMatchObject({ landed: 'approved' });
	expect(mailed.at(-1)?.subject).toContain('Your campaign is live: Run for the shelter');
	expect(mailed.at(-1)?.text).toContain(`${ORIGIN}/f/run-for-the-shelter`);
	expect(await campaign.send(1, { title: 'Longer run' })).toBe(303);
	expect(notices()).toHaveLength(2);
	expect(notices()[1]?.subject).toContain('changes to review');
	const nextDay = clock + 24 * 60 * 60 * 1000;
	vi.setSystemTime(nextDay - 1);
	await start('sam@example.org');
	expect(notices()).toHaveLength(2);
	vi.setSystemTime(nextDay);
	await start('jo@example.org');
	expect(notices()).toHaveLength(3);
	expect(notices()[2]?.subject).toContain('3 supporter campaigns');
	expect(notices()[2]?.text).toContain('2 new campaigns and 1 set of changes');
	expect(notices()[2]?.text).toContain(ORIGIN + queue);
	await start('ben@example.org');
	expect(notices()).toHaveLength(3);
});

it('promises no open page to staff or the supporter while the organisation can take no gift', async () => {
	const staff = await signInAsMember(db);
	const deployer = await signInAsDeployer(db);
	const { STRIPE_SECRET_KEY: _removed, ...noPayments } = supporterEnv();
	const closed = noPayments as Env;
	const campaign = await start();
	expect(await (await campaign.inspect(staff)).json()).toMatchObject({
		takesGifts: true,
		deployer: false,
		readiness: null
	});
	expect(await (await campaign.inspect(deployer, closed)).json()).toMatchObject({
		takesGifts: false,
		deployer: true,
		readiness: expect.arrayContaining([
			{ job: 'organisation', severity: 'resolved' },
			{ job: 'processor', severity: 'blocker' }
		])
	});
	const approve = async () =>
		(await campaign.decide(staff, await campaign.current(), undefined, closed)).status;
	expect(await approve()).toBe(200);
	expect(mailed.at(-1)?.subject).toContain('Your campaign was approved');
	expect(await (await campaign.inspect(staff, closed)).json()).toMatchObject({ publicHref: null });
	expect(await (await campaign.inspect(staff)).json()).toMatchObject({
		publicHref: '/f/run-for-the-shelter'
	});
	expect(await campaign.send(1, { title: 'Longer run' })).toBe(303);
	expect(await approve()).toBe(200);
	expect(mailed.at(-1)?.subject).toContain('Your campaign changes were approved');
	for (const letter of mailed.filter(({ subject }) => subject.includes('approved'))) {
		expect(letter.text).toMatch(/Your page opens once .+ can take gifts online\./);
		expect(letter.text).not.toContain('/f/run-for-the-shelter');
	}
	// an ended page stays readable without gifts, so staff keep its link.
	await db.update(supporterPage).set({ status: 'ended', endedAt: new Date() });
	expect(await (await campaign.inspect(staff, closed)).json()).toMatchObject({
		state: 'ended',
		publicHref: '/f/run-for-the-shelter'
	});
});

it('marks a waiting request expired in the supporter’s edit loader once its end date passes', async () => {
	const startClock = Date.parse('2026-11-11T12:00:00Z');
	vi.useFakeTimers({ toFake: ['Date'], now: startClock });
	const campaign = await start();
	expect(await campaign.withdraw(await campaign.current())).toBe(303);
	expect(await campaign.send(1, { end_date: '2026-11-12', time_zone: 'UTC' })).toBe(303);
	expect(await campaign.read()).toMatchObject({
		review: { status: 'waiting', expired: false }
	});
	vi.setSystemTime(Date.parse('2026-11-14T00:00:00Z'));
	expect(await campaign.read()).toMatchObject({
		review: { status: 'waiting', expired: true }
	});
});

it('logs why a supporter’s email was refused, and never their address', async () => {
	const staff = await signInAsMember(db);
	const campaign = await start();
	const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
	onTestFinished(() => {
		transport.refusal = null;
		logged.mockRestore();
	});
	const detail = 'Invalid RCPT TO: <maya@example.org> 550 5.1.1 no such user';
	transport.refusal = { ok: false, reason: 'rejected', detail, indeterminate: false };

	expect((await campaign.decide(staff, await campaign.current())).status).toBe(200);
	const page_id = campaign.path.split('/').at(-1) ?? '';
	const end = { [WHICH_FORM]: 'supporter-page-end', page_id, message: '' };
	expect((await staffRequest(reviewRoute, campaign.reviewPath, staff, end)).status).toBe(200);

	expect(logged.mock.calls).toEqual([
		['Campaign decision email failed:', 'rejected: 550 5.1.1'],
		['supporter campaign end email error:', 'rejected: 550 5.1.1']
	]);
});

it('offers no send again when changes to a page off public view are declined', async () => {
	const staff = await signInAsMember(db);
	const campaign = await start();
	expect((await campaign.decide(staff, await campaign.current())).status).toBe(200);
	expect(await campaign.send(1, { title: 'Longer run' })).toBe(303);
	await db.update(supporterPage).set({ hiddenAt: new Date() });
	expect(await (await campaign.inspect(staff)).json()).toMatchObject({
		hidden: true,
		publicHref: null
	});
	const id = await campaign.current();
	expect((await campaign.decide(staff, id)).status).toBe(409);
	expect((await campaign.decide(staff, id, {})).status).toBe(200);
	const letter = mailed.at(-1);
	expect(letter?.subject).toContain('Your campaign changes were declined');
	expect(letter?.text).not.toContain('send it again');
	expect(letter?.text).not.toContain(campaign.path);
});

it('reviews a linked story beside the live page and publishes only the replacement after a withdrawal', async () => {
	const staff = await signInAsMember(db);
	const campaign = await start();
	const first = await campaign.current();
	expect((await campaign.decide(staff, first)).status).toBe(200);
	const slug = 'run-for-the-shelter';
	const story = JSON.stringify({
		type: 'doc',
		content: [
			{
				type: 'paragraph',
				content: [
					{
						type: 'text',
						text: 'Race map',
						marks: [{ type: 'link', attrs: { href: 'https://example.org/map' } }]
					}
				]
			}
		]
	});
	expect(await campaign.send(1, { story, title: 'Half marathon' })).toBe(303);
	const withdrawn = await campaign.current();
	expect(await (await campaign.inspect(staff)).json()).toMatchObject({
		state: 'changes',
		live: { story: STARTED.story },
		proposed: { title: 'Half marathon', story },
		approvedVersion: 1,
		approvedBy: 'Nadia Hart'
	});
	expect((await visitFundraiser(slug)).data).toMatchObject({
		fundraiser: { title: STARTED.title, story: STARTED.story }
	});
	expect(await campaign.withdraw(withdrawn)).toBe(303);
	expect(await campaign.read()).toMatchObject({
		review: { status: 'withdrawn' },
		page: { title: 'Half marathon', story }
	});
	expect(await (await campaign.inspect(staff)).json()).toMatchObject({
		state: 'live',
		reviewId: null,
		content: { title: STARTED.title, story: STARTED.story }
	});
	expect(await campaign.send(2, { story, title: 'Marathon' })).toBe(303);
	const replacement = await campaign.current();
	const before = mailed.length;
	expect(await campaign.withdraw(withdrawn)).toBe(409);
	expect((await campaign.decide(staff, withdrawn)).status).toBe(409);
	expect(mailed).toHaveLength(before);
	expect((await visitFundraiser(slug)).data).toMatchObject({
		fundraiser: { title: STARTED.title }
	});
	expect((await campaign.decide(staff, replacement)).status).toBe(200);
	expect((await visitFundraiser(slug)).data).toMatchObject({
		fundraiser: { title: 'Marathon', story }
	});
	const reply = mailed.at(-1);
	expect(reply?.subject).toContain('Your campaign changes are live: Marathon');
	expect(reply?.text).toContain(`${ORIGIN}/f/${slug}`);
	expect(reply?.text).not.toContain('You can still edit');
});

it('blocks an address on decline, then allows editing after unblock and stops after the final decline', async () => {
	const staff = await signInAsMember(db);
	const campaign = await start();
	const message = 'Please describe the route.';
	expect(
		(await campaign.decide(staff, await campaign.current(), { block: 'on', message })).status
	).toBe(200);
	const blocked = mailed.at(-1);
	expect(blocked?.to).toBe('maya@example.org');
	expect(blocked?.text).toContain(message);
	expect(blocked?.text).toContain('Your page is still hidden');
	expect(blocked?.text).not.toContain('send it again');
	expect(blocked?.html).not.toContain(campaign.path);
	expect(await campaign.read()).toMatchObject({
		review: { message, status: 'declined' },
		held: 'This email address can’t send campaign requests.'
	});
	expect(await campaign.send(1)).toBe(409);
	expect(
		(
			await staffRequest(listRoute, queue, staff, {
				[WHICH_FORM]: 'supporter-page-unblock',
				email: 'maya@example.org'
			})
		).status
	).toBe(200);
	expect(
		(
			await staffRequest(listRoute, queue, staff, {
				[WHICH_FORM]: 'supporter-page-unblock',
				email: 'maya@example.org'
			})
		).status
	).toBe(409);
	expect(await campaign.send(1)).toBe(303);
	expect((await campaign.decide(staff, await campaign.current(), {})).status).toBe(200);
	expect(mailed.at(-1)?.text).toContain('1 submission left');
	expect(mailed.at(-1)?.text).toContain(ORIGIN + campaign.path);
	expect(mailed.at(-1)?.text).not.toContain(message);
	expect(mailed.at(-1)?.text).not.toContain('sent you this message');
	expect(await campaign.send(2)).toBe(303);
	expect((await campaign.decide(staff, await campaign.current(), {})).status).toBe(200);
	expect(mailed.at(-1)?.subject).toContain('Your campaign was declined');
	expect(mailed.at(-1)?.html).not.toContain(campaign.path);
	expect(mailed.at(-1)?.text).not.toContain('send it again');
	expect(await campaign.send(3)).toBe(409);
});

it('declines only selected requests, including changes, and refuses staff attempts on a different campaign', async () => {
	const staff = await signInAsMember(db);
	const live = await start();
	await live.decide(staff, await live.current());
	expect(await live.send(1, { title: 'Proposed change' })).toBe(303);
	const other = await start('sam@example.org');
	const kept = await start('jo@example.org');
	const first = await live.current();
	const second = await other.current();
	const third = await kept.current();
	const before = mailed.length;
	expect((await live.decide(staff, second)).status).toBe(409);
	expect((await live.decide('', first)).headers.get('location')).toMatch(/^\/login/);
	const message = 'Please include the date.';
	const decline = (ids: string[]) =>
		staffRequest(listRoute, queue, staff, {
			[WHICH_FORM]: 'supporter-page-bulk',
			message,
			ids: ids.join(',')
		});
	expect((await decline([first, second])).status).toBe(200);
	expect((await decline([second, third])).status).toBe(409);
	expect(mailed).toHaveLength(before + 2);
	const replies = mailed.slice(before);
	expect(replies.map((m) => m.to).sort()).toEqual(['maya@example.org', 'sam@example.org']);
	for (const reply of replies) expect(reply.text).toContain(message);
	expect(replies.find((m) => m.to === 'maya@example.org')?.subject).toContain(
		'Your campaign changes were declined'
	);
	expect((await visitFundraiser('run-for-the-shelter')).data).toMatchObject({
		fundraiser: { title: STARTED.title }
	});
	expect(await kept.read()).toMatchObject({ review: { status: 'waiting' } });
});

it('closes the start form at 25 waiting requests, and takes a withdrawn first request away from staff', async () => {
	const staff = await signInAsMember(db);
	const campaign = await start();
	const now = new Date();
	const wait = async (runner: number) => {
		const { token } = await pendingPage(db, { email: `runner${runner}@example.org` }, now);
		expect(await signInWithLink(db, fromCaller(), token, now)).toMatchObject({ ok: true });
	};
	const startPage = async () => (await call(startForm.loader, request('/fundraise'))).data;
	for (let runner = 1; runner < 24; runner += 1) await wait(runner);
	expect(await startPage()).toMatchObject({ open: true, held: null });
	await wait(24);
	expect(await startPage()).toMatchObject({
		open: false,
		off: false,
		held: 'Riverbank Trust is reviewing other supporter campaigns right now.'
	});

	expect(await campaign.withdraw(await campaign.current())).toBe(303);
	expect(await startPage()).toMatchObject({ open: true });
	expect((await campaign.inspect(staff)).status).toBe(404);
	const listed = await staffRequest(listRoute, queue, staff);
	expect(await listed.json()).toMatchObject({ supporters: { total: 24 } });
});

it('restricts the switch to the deployer and only emails when the deployer chooses to decline the whole queue', async () => {
	const staff = await signInAsMember(db);
	const deployer = await signInAsDeployer(db);
	const first = await start();
	const second = await start('sam@example.org');
	const ids = [await first.current(), await second.current()];
	const change = (cookie: string, fields: Fields) =>
		staffRequest(listRoute, queue, cookie, {
			[WHICH_FORM]: 'settings-supporter-campaigns',
			message: '',
			ids: '',
			...fields
		});
	const before = mailed.length;
	expect((await change(staff, {})).status).toBe(404);
	expect((await change(deployer, {})).status).toBe(200);
	expect(await first.read()).toMatchObject({ accepting: false });
	expect(await (await staffRequest(listRoute, queue, staff)).json()).toMatchObject({
		supporters: { enabled: false, waitingIds: expect.arrayContaining(ids) }
	});
	expect((await change(deployer, { enabled: 'on' })).status).toBe(200);
	expect((await change(deployer, { decline: 'on', ids: ids[0] ?? '' })).status).toBe(409);
	expect(mailed).toHaveLength(before);
	const message = 'We are pausing campaigns for the winter.';
	expect((await change(deployer, { decline: 'on', ids: ids.join(','), message })).status).toBe(200);
	expect(await (await staffRequest(listRoute, queue, staff)).json()).toMatchObject({
		supporters: { enabled: false, waitingIds: [] }
	});
	expect(mailed).toHaveLength(before + 2);
	for (const reply of mailed.slice(before)) {
		expect(reply.text).toContain(message);
		expect(reply.text).not.toContain('send it again');
		expect(reply.html).not.toContain('/fundraise/pages/');
	}
});
