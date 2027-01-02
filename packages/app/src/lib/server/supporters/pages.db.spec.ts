import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SUPPORTER_EDIT_INPUT } from '../../supporters/input';
import { createDb, type Db } from '$lib/server/db/client';
import { client } from '$lib/server/db/database.testing';
import { image, supporterPage } from '$lib/server/db/schema';
import { createImage } from '$lib/server/images/image.testing';
import { submitReview } from './review';
import { setSupporterFundraisersEnabled } from '$lib/server/org/queries';
import { writeOrgRow } from '$lib/server/org/org-row.testing';
import { gift } from '$lib/server/pages/settled-gifts.testing';
import { hideFundraiser } from './admin';
import { approveLink, emptySupporterTables, pendingPage, STARTED_AT } from './fundraiser.testing';
import {
	editOwnFundraiser,
	endOwnFundraiser,
	listOwnFundraisers,
	readOwnFundraiser
} from './pages';

// a signed-in supporter's own fundraisers: the list, one page whole, the submission and the end, each
// answering for the supporter's own pages and not-found for anybody else's.

let db: Db;
beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await emptySupporterTables();
	await writeOrgRow(client, { tax_id: '12-3456789' });
});

const LIVE_AT = new Date(STARTED_AT.getTime() + 60_000);
const LATER = new Date(STARTED_AT.getTime() + 3_600_000);

/** a live page started by `email`, its owner's id, and its settings row. */
async function livePage(email = 'maya@example.org', title = 'Run for the shelter') {
	const { pageId, token } = await pendingPage(db, { email, title });
	await approveLink(db, token, LIVE_AT);
	const [row] = await db
		.select({ supporterId: supporterPage.supporterId, formId: supporterPage.formId })
		.from(supporterPage)
		.where(eq(supporterPage.id, pageId));
	if (!row) throw new Error(`page ${pageId} was not written`);
	return { pageId, ...row };
}

const edit = (over: Record<string, string> = {}) =>
	SUPPORTER_EDIT_INPUT.parse({
		title: 'Run for the new shelter',
		goal_mode: 'fixed',
		goal: '750',
		story: 'Now running 21k.',
		...over
	});

describe('the list of a supporter’s own pages', () => {
	it('is theirs alone, newest first, with what each has raised against its goal', async () => {
		const first = await livePage();
		const second = await pendingPage(db, { title: 'A second run' });
		await livePage('someone@example.org', 'Somebody else’s run');
		await gift(db, first.formId, 10_000);
		const photoId = await photo();
		await db.update(supporterPage).set({ photoId }).where(eq(supporterPage.id, first.pageId));

		expect(await listOwnFundraisers(db, first.supporterId, LATER)).toEqual([
			{
				id: second.pageId,
				slug: second.slug,
				title: 'A second run',
				photoId: null,
				status: 'pending',
				hidden: false,
				goalMinor: 50_000,
				goalSmart: false,
				targetMinor: 50_000,
				currency: 'USD',
				formId: expect.any(String),
				publishedAt: null,
				endedAt: null,
				endsAt: null,
				endsZone: null,
				raisedMinor: 0,
				gifts: 0,
				donors: 0
			},
			{
				id: first.pageId,
				slug: 'run-for-the-shelter',
				title: 'Run for the shelter',
				photoId,
				status: 'live',
				hidden: false,
				goalMinor: 50_000,
				goalSmart: false,
				targetMinor: 50_000,
				currency: 'USD',
				formId: first.formId,
				publishedAt: LIVE_AT,
				endedAt: null,
				endsAt: null,
				endsZone: null,
				raisedMinor: 10_000,
				gifts: 1,
				donors: 1
			}
		]);
	});

	it('says when an ended page ended', async () => {
		const page = await livePage();
		await endOwnFundraiser(db, page.supporterId, page.pageId, LATER);
		expect(await listOwnFundraisers(db, page.supporterId)).toMatchObject([
			{ id: page.pageId, status: 'ended', endedAt: LATER }
		]);
	});
});

describe('one page, as its supporter edits it', () => {
	it('is read whole, with what it has raised', async () => {
		const page = await livePage();
		await gift(db, page.formId, 5_000);
		await gift(db, page.formId, 2_500);
		expect(await readOwnFundraiser(db, page.supporterId, page.pageId)).toMatchObject({
			id: page.pageId,
			title: 'Run for the shelter',
			status: 'live',
			hidden: false,
			publishedAt: LIVE_AT,
			raisedMinor: 7_500,
			goalMinor: 50_000,
			goalSmart: false,
			targetMinor: 50_000,
			gifts: 2,
			donors: 1
		});
	});

	it('carries the note staff left when they hid it, word for word', async () => {
		const page = await livePage();
		expect(await readOwnFundraiser(db, page.supporterId, page.pageId)).toMatchObject({
			hidden: false,
			hiddenNote: null
		});
		await hideFundraiser(db, page.pageId, 'Please take the phone number out of the story.', LATER);
		expect(await readOwnFundraiser(db, page.supporterId, page.pageId)).toMatchObject({
			hidden: true,
			hiddenNote: 'Please take the phone number out of the story.'
		});
	});
});

describe('another supporter’s page', () => {
	it('is not found to read, to edit or to end', async () => {
		const mine = await livePage();
		const theirs = await livePage('someone@example.org', 'Somebody else’s run');

		expect(await readOwnFundraiser(db, mine.supporterId, theirs.pageId)).toBeNull();
		expect(await editOwnFundraiser(db, mine.supporterId, theirs.pageId, edit(), LATER)).toBe(
			'not_found'
		);
		expect(await endOwnFundraiser(db, mine.supporterId, theirs.pageId, LATER)).toBe('not_found');

		const [untouched] = await db
			.select({ title: supporterPage.title, status: supporterPage.status })
			.from(supporterPage)
			.where(eq(supporterPage.id, theirs.pageId));
		expect(untouched).toEqual({ title: 'Somebody else’s run', status: 'live' });
	});
});

async function directEdit(
	page: { supporterId: string; pageId: string },
	fields: Record<string, string>,
	now: Date
) {
	expect(await editOwnFundraiser(db, page.supporterId, page.pageId, edit(fields), now)).toBe(
		'saved'
	);
	return readOwnFundraiser(db, page.supporterId, page.pageId, now);
}

describe('editing one’s own live page', () => {
	it('writes title, story, photo and goal straight to the live page and frees a replaced photo', async () => {
		const page = await livePage();
		const first = await photo();
		const second = await photo();
		expect(await directEdit(page, { photo_id: first }, LATER)).toMatchObject({
			title: 'Run for the new shelter',
			goalMinor: 75_000,
			story: 'Now running 21k.',
			slug: 'run-for-the-shelter',
			photoId: first,
			publishedAt: LIVE_AT
		});
		expect(await directEdit(page, { photo_id: second }, LATER)).toMatchObject({ photoId: second });
		expect(await db.$count(image, eq(image.id, first))).toBe(0);
		expect(await db.$count(image, eq(image.id, second))).toBe(1);
		expect(await directEdit(page, { photo_id: '' }, LATER)).toMatchObject({ photoId: null });
		expect(await db.$count(image, eq(image.id, second))).toBe(0);
	});

	it('refuses direct edits while a live page is hidden', async () => {
		const page = await livePage();
		const kept = await photo();
		await directEdit(page, { photo_id: kept }, LATER);
		await hideFundraiser(db, page.pageId, 'Under review.', LATER);
		expect(
			await editOwnFundraiser(
				db,
				page.supporterId,
				page.pageId,
				edit({ title: 'Overwritten while hidden', photo_id: '' }),
				LATER
			)
		).toBe('not_found');
		expect(await readOwnFundraiser(db, page.supporterId, page.pageId, LATER)).toMatchObject({
			title: 'Run for the new shelter',
			photoId: kept,
			hidden: true,
			hiddenNote: 'Under review.'
		});
		expect(await db.$count(image, eq(image.id, kept))).toBe(1);
	});

	it('switches goal mode between fixed, none and smart and computes the effective target', async () => {
		const page = await livePage();
		await gift(db, page.formId, 10_000);
		expect(await directEdit(page, { goal_mode: 'smart', goal: '' }, LATER)).toMatchObject({
			goalMinor: null,
			goalSmart: true,
			targetMinor: 20_000
		});
		expect(await listOwnFundraisers(db, page.supporterId, LATER)).toMatchObject([
			{ id: page.pageId, goalMinor: null, goalSmart: true, targetMinor: 20_000 }
		]);
		expect(await directEdit(page, { goal_mode: 'none', goal: '' }, LATER)).toMatchObject({
			goalMinor: null,
			goalSmart: false,
			targetMinor: null
		});
	});

	it('refuses a photo that was never stored', async () => {
		const page = await livePage();
		expect(
			await editOwnFundraiser(
				db,
				page.supporterId,
				page.pageId,
				edit({ photo_id: 'no-such-image' }),
				LATER
			)
		).toBe('photo_missing');
	});

	it('refuses direct saves on a pending draft', async () => {
		const { pageId } = await pendingPage(db, { email: 'draft@example.org' });
		const [row] = await db
			.select({ supporterId: supporterPage.supporterId })
			.from(supporterPage)
			.where(eq(supporterPage.id, pageId));
		expect(await editOwnFundraiser(db, row?.supporterId ?? '', pageId, edit(), LATER)).toBe(
			'not_found'
		);
	});

	it('changes nothing on a page that has ended', async () => {
		const page = await livePage();
		await endOwnFundraiser(db, page.supporterId, page.pageId, LATER);
		expect(await editOwnFundraiser(db, page.supporterId, page.pageId, edit(), LATER)).toBe(
			'not_found'
		);
		expect(await readOwnFundraiser(db, page.supporterId, page.pageId, LATER)).toMatchObject({
			title: 'Run for the shelter',
			goalMinor: 50_000,
			story: 'I am running 10k.'
		});
	});

	it('preserves the stored zone on the last day', async () => {
		const page = await livePage();
		expect(
			await editOwnFundraiser(
				db,
				page.supporterId,
				page.pageId,
				edit({ end_date: '2026-11-11', time_zone: 'America/New_York' }),
				LATER
			)
		).toEqual({ kind: 'end_date_invalid', error: 'pick a date after today' });
		const storedEnd = new Date('2026-11-13T04:59:59.999Z');
		expect(
			await directEdit(page, { end_date: '2026-11-12', time_zone: 'America/New_York' }, LATER)
		).toMatchObject({ status: 'live', endsAt: storedEnd, endsZone: 'America/New_York' });
		const finalDay = new Date('2026-11-12T18:00:00.000Z');
		expect(
			await directEdit(
				page,
				{ story: 'Last day update.', end_date: '2026-11-12', time_zone: 'UTC' },
				finalDay
			)
		).toMatchObject({ endsAt: storedEnd, endsZone: 'America/New_York' });
		expect(await readOwnFundraiser(db, page.supporterId, page.pageId, storedEnd)).toMatchObject({
			status: 'ended'
		});
		expect(await listOwnFundraisers(db, page.supporterId, storedEnd)).toMatchObject([
			{ id: page.pageId, status: 'ended' }
		]);
	});

	it('refuses to reopen a page its planned end date has closed', async () => {
		const page = await livePage();
		await directEdit(page, { end_date: '2026-11-12', time_zone: 'America/New_York' }, LATER);
		expect(
			await editOwnFundraiser(
				db,
				page.supporterId,
				page.pageId,
				edit({ end_date: '2026-12-01', time_zone: 'UTC' }),
				new Date('2026-11-13T04:59:59.999Z')
			)
		).toBe('not_found');
	});

	it('can clear the end date before the campaign ends', async () => {
		const page = await livePage();
		await directEdit(page, { end_date: '2026-11-12', time_zone: 'America/New_York' }, LATER);
		expect(await directEdit(page, { end_date: '' }, LATER)).toMatchObject({
			endsAt: null,
			endsZone: null
		});
	});
});

const photo = () =>
	createImage(
		db,
		{ kind: 'photo', contentType: 'image/webp', width: 1200, height: 800, alt: null },
		new Uint8Array([0x52, 0x49, 0x46, 0x46])
	);

describe('submitting an unpublished page', () => {
	const SECOND = new Date(LATER.getTime() + 60_000);

	/** a page nobody has published, and its owner's id. */
	async function unpublished(email = 'late@example.org') {
		const { pageId } = await pendingPage(db, { email });
		const [row] = await db
			.select({ supporterId: supporterPage.supporterId })
			.from(supporterPage)
			.where(eq(supporterPage.id, pageId));
		if (!row) throw new Error(`page ${pageId} was not written`);
		return { pageId, supporterId: row.supporterId };
	}
	const stands = async (pageId: string) =>
		(
			await db
				.select({ status: supporterPage.status, publishedAt: supporterPage.publishedAt })
				.from(supporterPage)
				.where(eq(supporterPage.id, pageId))
		)[0];

	it('requires staff review even for an already signed in owner and refuses a stale send', async () => {
		const { supporterId, pageId } = await unpublished();
		expect(await submitReview(db, supporterId, pageId, 0, edit(), LATER)).toMatchObject({
			ok: true,
			review: { version: 1 }
		});
		expect(await submitReview(db, supporterId, pageId, 0, edit(), SECOND)).toMatchObject({
			ok: false
		});
		expect(await stands(pageId)).toEqual({ status: 'pending', publishedAt: null });
	});
	it('is not found for another supporter, whose press leaves it unpublished', async () => {
		const mine = await livePage();
		const { pageId } = await unpublished();
		expect(await submitReview(db, mine.supporterId, pageId, 0, edit(), LATER)).toMatchObject({
			ok: false
		});
		expect(await stands(pageId)).toEqual({ status: 'pending', publishedAt: null });
	});

	it('is refused while supporter campaigns are off, and lands once they are on', async () => {
		const { supporterId, pageId } = await unpublished();
		await setSupporterFundraisersEnabled(db, false);
		expect(await submitReview(db, supporterId, pageId, 0, edit(), LATER)).toMatchObject({
			ok: false
		});
		expect(await stands(pageId)).toEqual({ status: 'pending', publishedAt: null });
		await setSupporterFundraisersEnabled(db, true);
		expect(await submitReview(db, supporterId, pageId, 0, edit(), SECOND)).toMatchObject({
			ok: true
		});
	});

	it('is refused once it has ended', async () => {
		const { supporterId, pageId } = await unpublished();
		await db
			.update(supporterPage)
			.set({ status: 'ended', endedAt: LATER })
			.where(eq(supporterPage.id, pageId));
		expect(await submitReview(db, supporterId, pageId, 0, edit(), SECOND)).toMatchObject({
			ok: false
		});
		expect(await stands(pageId)).toEqual({ status: 'ended', publishedAt: null });
	});

	it('is refused while it keeps a planned end date that has passed', async () => {
		const { supporterId, pageId } = await unpublished();
		const endsAt = new Date('2026-11-12T23:59:59.999Z');
		await db
			.update(supporterPage)
			.set({ endsAt, endsZone: 'UTC' })
			.where(eq(supporterPage.id, pageId));
		expect(
			await submitReview(
				db,
				supporterId,
				pageId,
				0,
				edit({ end_date: '2026-11-12', time_zone: 'UTC' }),
				endsAt
			)
		).toMatchObject({ ok: false });
		expect(await stands(pageId)).toEqual({ status: 'pending', publishedAt: null });
	});

	it('is refused while staff have hidden the pending page', async () => {
		const { supporterId, pageId } = await unpublished();
		await db.update(supporterPage).set({ hiddenAt: LATER }).where(eq(supporterPage.id, pageId));
		expect(await submitReview(db, supporterId, pageId, 0, edit(), SECOND)).toMatchObject({
			ok: false
		});
		expect(await stands(pageId)).toEqual({ status: 'pending', publishedAt: null });
	});
});

describe('ending one’s own page', () => {
	it('ends it for good, and a second end changes nothing', async () => {
		const page = await livePage();
		expect(await endOwnFundraiser(db, page.supporterId, page.pageId, LATER)).toBe('ended');
		expect(
			await endOwnFundraiser(db, page.supporterId, page.pageId, new Date(LATER.getTime() + 1))
		).toBe('ended');
		const read = await readOwnFundraiser(db, page.supporterId, page.pageId);
		expect(read).toMatchObject({ status: 'ended', endedAt: LATER });
	});

	it('refuses to end a page that never went live', async () => {
		const { pageId } = await pendingPage(db, { email: 'quiet@example.org' });
		const [row] = await db
			.select({ supporterId: supporterPage.supporterId })
			.from(supporterPage)
			.where(eq(supporterPage.id, pageId));
		expect(await endOwnFundraiser(db, row?.supporterId ?? '', pageId, LATER)).toBe('not_found');
	});
});
