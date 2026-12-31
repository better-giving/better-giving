import { SUPPORTER_EDIT_INPUT } from '../../supporters/input';
import { supporterFundraisersEnabled, setSupporterFundraisersEnabled } from '../org/queries';
import { beforeEach, it, expect } from 'vitest';
import { createDb } from '../db/client';
import { client } from '../db/database.testing';
import { writeOrgRow } from '../org/org-row.testing';
import { emptySupporterTables, fromCaller, pendingPage, STARTED_AT } from './fundraiser.testing';
import { signInWithLink } from './links';
import { endOwnFundraiser, readOwnFundraiser } from './pages';
import {
	decideReviews,
	turnOffFundraisers,
	waitingCount,
	withdrawReview,
	unblockSupporter,
	submitReview
} from './review';

const db = createDb(client);
beforeEach(async () => {
	await emptySupporterTables();
	await writeOrgRow(client, { tax_id: '12-3456789' });
});
const now = new Date(STARTED_AT.getTime() + 60_000);
const later = new Date(now.getTime() + 60_000);
async function requested(email = 'maya@example.org', at = now) {
	const page = await pendingPage(db, { email }, at);
	const opened = await signInWithLink(db, fromCaller(), page.token, at);
	if (!opened.ok || !opened.review) throw new Error('No submission');
	return opened.review;
}

it('publishes and records the winning reviewer just once, even with simultaneous approval', async () => {
	const review = await requested();
	const results = await Promise.all(
		['first', 'second'].map((staff) =>
			decideReviews(db, [review.id], staff, { kind: 'approve' }, later)
		)
	);
	expect(results.flat()).toEqual([
		{
			...review,
			status: 'approved',
			decidedAt: later,
			decidedBy: results[0]?.length ? 'first' : 'second',
			decisionId: expect.any(String)
		}
	]);
	expect(await readOwnFundraiser(db, review.supporterId, review.pageId, later)).toMatchObject({
		status: 'live',
		publishedAt: later
	});
});

const edit = SUPPORTER_EDIT_INPUT.parse({
	title: 'Edited run',
	goal_mode: 'none',
	story: 'A new target.'
});
const decline = { kind: 'decline', message: 'Needs work', block: false } as const;

it('keeps all choices intact on stale bulk declines, then declines exactly the selected versions', async () => {
	const first = await requested();
	const second = await requested('sam@example.org');
	const third = await requested('jon@example.org');
	expect(await withdrawReview(db, second.supporterId, first.pageId, first.id, later)).toBe(false);
	expect(await withdrawReview(db, first.supporterId, second.pageId, first.id, later)).toBe(false);
	expect(await withdrawReview(db, first.supporterId, first.pageId, first.id, later)).toBe(true);
	expect(await decideReviews(db, [second.id, first.id], 'staff', decline, later)).toEqual([]);
	expect(await waitingCount(db, later)).toBe(2);
	const retry = await submitReview(db, first.supporterId, first.pageId, 1, edit, later);
	if (!retry.ok) throw new Error(retry.reason);
	expect(await decideReviews(db, [first.id], 'staff', { kind: 'approve' }, later)).toEqual([]);
	expect(await decideReviews(db, [second.id, third.id], 'staff', decline, later)).toMatchObject([
		{ status: 'declined', message: 'Needs work' },
		{ status: 'declined', message: 'Needs work' }
	]);
	expect(await waitingCount(db, later)).toBe(1);
	expect(
		await decideReviews(db, [retry.review.id], 'staff', { kind: 'approve' }, later)
	).toMatchObject([{ version: 2, title: edit.title }]);
});

it('blocking on decline holds further sends until unblocked and the third send is final', async () => {
	const first = await requested();
	const send = (version: number) =>
		submitReview(db, first.supporterId, first.pageId, version, edit, later);
	expect(
		await decideReviews(db, [first.id], 'staff', { ...decline, block: true }, later)
	).toHaveLength(1);
	expect(await send(1)).toMatchObject({ ok: false, reason: 'refused' });
	expect(await unblockSupporter(db, 'maya@example.org')).toBe(true);
	for (const version of [1, 2]) {
		const sent = await send(version);
		if (!sent.ok) throw new Error(sent.reason);
		expect(await decideReviews(db, [sent.review.id], 'staff', decline, later)).toHaveLength(1);
	}
	expect(await send(3)).toMatchObject({ ok: false, reason: 'refused' });
});

it('keeps the queue when switching off unless every current version is confirmed for decline', async () => {
	const first = await requested();
	const second = await requested('sam@example.org');
	const off = (ids: string[]) =>
		turnOffFundraisers(db, 'admin', { ids, message: 'On pause' }, later);
	expect(await off([first.id])).toBeNull();
	expect(await supporterFundraisersEnabled(db)).toBe(true);
	expect(await turnOffFundraisers(db, 'admin', null, later)).toEqual([]);
	expect(await supporterFundraisersEnabled(db)).toBe(false);
	expect(await waitingCount(db, later)).toBe(2);
	await setSupporterFundraisersEnabled(db, true);
	expect(await off([first.id, second.id])).toMatchObject([
		{ message: 'On pause' },
		{ message: 'On pause' }
	]);
	expect(await waitingCount(db, later)).toBe(0);
	expect(await supporterFundraisersEnabled(db)).toBe(false);
});

it('admits only one of two confirmations for the last place and keeps the other link usable', async () => {
	const first = await requested();
	for (let i = 1; i < 24; i++) await requested(`runner${i}@example.org`);
	const pages = [
		await pendingPage(db, { email: 'alice@example.org' }),
		await pendingPage(db, { email: 'bob@example.org' })
	];
	const results = await Promise.all(
		pages.map((page) => signInWithLink(db, fromCaller(), page.token, now))
	);
	expect(results.filter((result) => result.ok)).toHaveLength(1);
	const held = pages[results.findIndex((result) => !result.ok && result.reason === 'closed')];
	if (!held) throw new Error('Missing held confirmation');
	expect(await waitingCount(db, now)).toBe(25);
	await withdrawReview(db, first.supporterId, first.pageId, first.id, later);
	expect(await signInWithLink(db, fromCaller(), held.token, later)).toMatchObject({
		ok: true,
		review: { status: 'waiting' }
	});
});

it('marks the first arrival and a single summary on the first later arrival at 24 hours', async () => {
	const tomorrow = now.getTime() + 24 * 60 * 60 * 1000;
	expect((await requested()).notification).toBe('first');
	expect((await requested('early@example.org', new Date(tomorrow - 1))).notification).toBeNull();
	expect((await requested('later@example.org', new Date(tomorrow))).notification).toBe('summary');
	expect((await requested('next@example.org', new Date(tomorrow + 1))).notification).toBeNull();
});

it('never changes a public page on decline or after end even if staff left the review open', async () => {
	const first = await requested();
	const approve = (id: string) => decideReviews(db, [id], 'staff', { kind: 'approve' }, later);
	await approve(first.id);
	const proposal = await submitReview(db, first.supporterId, first.pageId, 1, edit, later);
	if (!proposal.ok) throw new Error(proposal.reason);
	expect(await decideReviews(db, [proposal.review.id], 'staff', decline, later)).toHaveLength(1);
	expect(await readOwnFundraiser(db, first.supporterId, first.pageId, later)).toMatchObject({
		title: first.title,
		status: 'live'
	});
	const last = await submitReview(db, first.supporterId, first.pageId, 2, edit, later);
	if (!last.ok) throw new Error(last.reason);
	await endOwnFundraiser(db, first.supporterId, first.pageId, later);
	expect(await waitingCount(db, later)).toBe(0);
	expect(await approve(last.review.id)).toEqual([]);
	expect(await readOwnFundraiser(db, first.supporterId, first.pageId, later)).toMatchObject({
		title: first.title,
		status: 'ended'
	});
});

it('restores the approved end instant and zone after withdrawing a date change', async () => {
	const page = await pendingPage(db, {
		end_date: '2027-01-07',
		time_zone: 'America/Los_Angeles'
	});
	const opened = await signInWithLink(db, fromCaller(), page.token, now);
	if (!opened.ok || !opened.review?.endsAt) throw new Error('Missing dated submission');
	const { supporterId, pageId, id, endsAt, endsZone, version } = opened.review;
	await decideReviews(db, [id], 'staff', { kind: 'approve' }, later);
	const proposal = await submitReview(
		db,
		supporterId,
		pageId,
		version,
		SUPPORTER_EDIT_INPUT.parse({
			...edit,
			photo_id: '',
			end_date: '2027-01-08',
			time_zone: 'America/Los_Angeles'
		}),
		later
	);
	if (!proposal.ok) throw new Error(proposal.reason);
	expect(await withdrawReview(db, supporterId, pageId, proposal.review.id, later)).toBe(true);
	const restored = await submitReview(
		db,
		supporterId,
		pageId,
		proposal.review.version,
		SUPPORTER_EDIT_INPUT.parse({
			...edit,
			photo_id: '',
			end_date: '2027-01-07',
			time_zone: 'America/New_York'
		}),
		later
	);
	if (!restored.ok) throw new Error(restored.reason);
	expect(restored.review).toMatchObject({ endsAt, endsZone });
});

it('keeps a proposed end date and zone when sent again unchanged from another zone', async () => {
	const page = await pendingPage(db, {
		end_date: '2027-01-07',
		time_zone: 'America/Los_Angeles'
	});
	const opened = await signInWithLink(db, fromCaller(), page.token, now);
	if (!opened.ok || !opened.review?.endsAt) throw new Error('Missing dated submission');
	const { supporterId, pageId, id, version } = opened.review;
	await decideReviews(db, [id], 'staff', { kind: 'approve' }, later);
	const proposal = await submitReview(
		db,
		supporterId,
		pageId,
		version,
		SUPPORTER_EDIT_INPUT.parse({
			...edit,
			photo_id: '',
			end_date: '2027-01-08',
			time_zone: 'America/Los_Angeles'
		}),
		later
	);
	if (!proposal.ok) throw new Error(proposal.reason);
	expect(await withdrawReview(db, supporterId, pageId, proposal.review.id, later)).toBe(true);
	const sentAgain = await submitReview(
		db,
		supporterId,
		pageId,
		proposal.review.version,
		SUPPORTER_EDIT_INPUT.parse({
			...edit,
			photo_id: '',
			end_date: '2027-01-08',
			time_zone: 'America/New_York'
		}),
		later
	);
	if (!sentAgain.ok) throw new Error(sentAgain.reason);
	expect(sentAgain.review).toMatchObject({
		endsAt: proposal.review.endsAt,
		endsZone: proposal.review.endsZone
	});
});

it('prevents approval after the proposed date but accepts a corrected date after decline', async () => {
	const page = await pendingPage(db, { end_date: '2026-11-12', time_zone: 'UTC' });
	const opened = await signInWithLink(db, fromCaller(), page.token, now);
	if (!opened.ok || !opened.review?.endsAt) throw new Error('Missing dated submission');
	const { id, supporterId, pageId } = opened.review;
	const endsAt = opened.review.endsAt;
	expect(await readOwnFundraiser(db, supporterId, pageId, endsAt)).toMatchObject({
		status: 'pending'
	});
	expect(await decideReviews(db, [id], 'staff', { kind: 'approve' }, endsAt)).toEqual([]);
	expect(await decideReviews(db, [id], 'staff', decline, endsAt)).toHaveLength(1);
	expect(await submitReview(db, supporterId, pageId, 1, edit, endsAt)).toMatchObject({
		ok: true,
		review: { version: 2, endsAt: null }
	});
});

it('frees the waiting place when a campaign with a waiting edit passes its end date', async () => {
	const open = await requested();
	await decideReviews(db, [open.id], 'staff', { kind: 'approve' }, later);
	const dated = await pendingPage(db, { end_date: '2026-11-12', time_zone: 'UTC' }, later);
	const opened = await signInWithLink(db, fromCaller(), dated.token, later);
	if (!opened.ok || !opened.review?.endsAt) throw new Error('Missing dated submission');
	const { supporterId, pageId, id, endsAt } = opened.review;
	await decideReviews(db, [id], 'staff', { kind: 'approve' }, later);
	const stuck = await submitReview(db, supporterId, pageId, 1, edit, later);
	if (!stuck.ok) throw new Error(stuck.reason);
	expect(await submitReview(db, supporterId, open.pageId, 1, edit, endsAt)).toMatchObject({
		ok: true,
		review: { status: 'waiting' }
	});
});

it('lets a confirm link send a new campaign after a dated one with a waiting edit ended', async () => {
	const first = await pendingPage(db, { end_date: '2026-11-12', time_zone: 'UTC' });
	const opened = await signInWithLink(db, fromCaller(), first.token, now);
	if (!opened.ok || !opened.review?.endsAt) throw new Error('Missing dated submission');
	const { supporterId, pageId, id, endsAt } = opened.review;
	await decideReviews(db, [id], 'staff', { kind: 'approve' }, later);
	const stuck = await submitReview(db, supporterId, pageId, 1, edit, later);
	if (!stuck.ok) throw new Error(stuck.reason);
	const next = await pendingPage(db, {}, endsAt);
	expect(await signInWithLink(db, fromCaller(), next.token, endsAt)).toMatchObject({
		ok: true,
		review: { status: 'waiting' }
	});
});
