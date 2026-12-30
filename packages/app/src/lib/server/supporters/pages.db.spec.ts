import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SUPPORTER_EDIT_INPUT } from '../../supporters/input';
import { createDb, type Db } from '$lib/server/db/client';
import { client } from '$lib/server/db/database.testing';
import { supporterPage } from '$lib/server/db/schema';
import { createImage, stored } from '$lib/server/images/image.testing';
import { setSupporterFundraisersEnabled } from '$lib/server/org/queries';
import { writeOrgRow } from '$lib/server/org/org-row.testing';
import { gift } from '$lib/server/pages/settled-gifts.testing';
import { hideFundraiser } from './admin';
import { emptySupporterTables, pendingPage, STARTED_AT } from './fundraiser.testing';
import { signInWithLink } from './links';
import {
	editOwnFundraiser,
	endOwnFundraiser,
	listOwnFundraisers,
	publishOwnFundraiser,
	readOwnFundraiser
} from './pages';

// a signed-in supporter's own fundraisers: the list, one page whole, the publish, the edit and the
// end, each answering for the supporter's own pages and not-found for anybody else's.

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
	await signInWithLink(db, new Request('https://give.example/f/link'), token, LIVE_AT);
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

describe('editing one’s own page', () => {
	it('writes the title, goal and story, and keeps the address', async () => {
		const page = await livePage();
		expect(await editOwnFundraiser(db, page.supporterId, page.pageId, edit(), LATER)).toBe('saved');
		const read = await readOwnFundraiser(db, page.supporterId, page.pageId);
		expect(read).toMatchObject({
			title: 'Run for the new shelter',
			goalMinor: 75_000,
			story: 'Now running 21k.',
			slug: 'run-for-the-shelter'
		});
	});

	it('switches goal mode between fixed, none and smart and computes effective targetMinor', async () => {
		const page = await livePage();
		await gift(db, page.formId, 10_000);
		expect(
			await editOwnFundraiser(
				db,
				page.supporterId,
				page.pageId,
				edit({ goal_mode: 'smart', goal: '' }),
				LATER
			)
		).toBe('saved');
		expect(await readOwnFundraiser(db, page.supporterId, page.pageId, LATER)).toMatchObject({
			goalMinor: null,
			goalSmart: true,
			targetMinor: 20_000
		});
		expect(await listOwnFundraisers(db, page.supporterId, LATER)).toMatchObject([
			{ id: page.pageId, goalMinor: null, goalSmart: true, targetMinor: 20_000 }
		]);

		expect(
			await editOwnFundraiser(
				db,
				page.supporterId,
				page.pageId,
				edit({ goal_mode: 'none', goal: '' }),
				LATER
			)
		).toBe('saved');
		expect(await readOwnFundraiser(db, page.supporterId, page.pageId, LATER)).toMatchObject({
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

	it('changes nothing on a page that has ended', async () => {
		const page = await livePage();
		await endOwnFundraiser(db, page.supporterId, page.pageId, LATER);

		expect(await editOwnFundraiser(db, page.supporterId, page.pageId, edit(), LATER)).toBe(
			'not_found'
		);
		expect(await readOwnFundraiser(db, page.supporterId, page.pageId)).toMatchObject({
			title: 'Run for the shelter',
			goalMinor: 50_000,
			story: 'I am running 10k.'
		});
	});

	it('frees the photo a racing edit set, once the other edit replaces it', async () => {
		const page = await livePage();
		const first = await photo();
		const second = await photo();

		await Promise.all([
			editOwnFundraiser(db, page.supporterId, page.pageId, edit({ photo_id: first }), LATER),
			editOwnFundraiser(db, page.supporterId, page.pageId, edit({ photo_id: second }), LATER)
		]);

		const held = (await readOwnFundraiser(db, page.supporterId, page.pageId))?.photoId;
		const letGo = held === first ? second : first;
		expect([first, second]).toContain(held);
		expect(await stored(db, letGo)).toEqual({ row: false, bytes: false });
	});

	it('sets, preserves on the final day, clears, and blocks edits after a planned end date', async () => {
		const page = await livePage();
		// LATER is 2026-11-11T13:00:00Z -> today in America/New_York is 2026-11-11.
		expect(
			await editOwnFundraiser(
				db,
				page.supporterId,
				page.pageId,
				edit({ end_date: '2026-11-11', time_zone: 'America/New_York' }),
				LATER
			)
		).toEqual({ kind: 'end_date_invalid', error: 'pick a date after today' });

		// tomorrow succeeds and stores end-of-day in America/New_York (EST = UTC-5 -> Nov 13 04:59:59.999Z).
		expect(
			await editOwnFundraiser(
				db,
				page.supporterId,
				page.pageId,
				edit({ end_date: '2026-11-12', time_zone: 'America/New_York' }),
				LATER
			)
		).toBe('saved');
		const storedEnd = new Date('2026-11-13T04:59:59.999Z');
		expect(await readOwnFundraiser(db, page.supporterId, page.pageId, LATER)).toMatchObject({
			status: 'live',
			endsAt: storedEnd,
			endsZone: 'America/New_York'
		});

		const finalDay = new Date('2026-11-12T18:00:00.000Z');
		expect(
			await editOwnFundraiser(
				db,
				page.supporterId,
				page.pageId,
				edit({ story: 'Last day update.', end_date: '2026-11-12', time_zone: 'UTC' }),
				finalDay
			)
		).toBe('saved');
		expect(await readOwnFundraiser(db, page.supporterId, page.pageId, finalDay)).toMatchObject({
			endsAt: storedEnd,
			endsZone: 'America/New_York'
		});

		expect(
			await editOwnFundraiser(
				db,
				page.supporterId,
				page.pageId,
				edit({ end_date: '', time_zone: 'America/New_York' }),
				finalDay
			)
		).toBe('saved');
		expect(await readOwnFundraiser(db, page.supporterId, page.pageId, finalDay)).toMatchObject({
			endsAt: null,
			endsZone: null
		});

		expect(
			await editOwnFundraiser(
				db,
				page.supporterId,
				page.pageId,
				edit({ end_date: '2026-11-13', time_zone: 'America/New_York' }),
				finalDay
			)
		).toBe('saved');
		const pastEnd = new Date('2026-11-14T05:00:00.000Z');
		expect(await readOwnFundraiser(db, page.supporterId, page.pageId, pastEnd)).toMatchObject({
			status: 'ended'
		});
		expect(await listOwnFundraisers(db, page.supporterId, pastEnd)).toMatchObject([
			{ id: page.pageId, status: 'ended' }
		]);
		expect(
			await editOwnFundraiser(
				db,
				page.supporterId,
				page.pageId,
				edit({ title: 'Try reopen', end_date: '2026-12-01', time_zone: 'UTC' }),
				pastEnd
			)
		).toBe('not_found');
	});
});

const photo = () =>
	createImage(
		db,
		{ kind: 'photo', contentType: 'image/webp', width: 1200, height: 800, alt: null },
		new Uint8Array([0x52, 0x49, 0x46, 0x46])
	);

describe('publishing one’s own page', () => {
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

	it('takes it live, and a second publish keeps the first time', async () => {
		const { supporterId, pageId } = await unpublished();
		expect(await publishOwnFundraiser(db, supporterId, pageId, LATER)).toBe('published');
		expect(await publishOwnFundraiser(db, supporterId, pageId, SECOND)).toBe('published');
		expect(await stands(pageId)).toEqual({ status: 'live', publishedAt: LATER });
	});

	it('is not found for another supporter, whose press leaves it unpublished', async () => {
		const mine = await livePage();
		const { pageId } = await unpublished();
		expect(await publishOwnFundraiser(db, mine.supporterId, pageId, LATER)).toBe('not_found');
		expect(await stands(pageId)).toEqual({ status: 'pending', publishedAt: null });
	});

	it('is refused while supporter campaigns are off, and lands once they are on', async () => {
		const { supporterId, pageId } = await unpublished();
		await setSupporterFundraisersEnabled(db, false);
		expect(await publishOwnFundraiser(db, supporterId, pageId, LATER)).toBe('refused');
		expect(await stands(pageId)).toEqual({ status: 'pending', publishedAt: null });
		await setSupporterFundraisersEnabled(db, true);
		expect(await publishOwnFundraiser(db, supporterId, pageId, SECOND)).toBe('published');
	});

	it('is refused once it has ended', async () => {
		const { supporterId, pageId } = await unpublished();
		await endOwnFundraiser(db, supporterId, pageId, LATER);
		expect(await publishOwnFundraiser(db, supporterId, pageId, SECOND)).toBe('refused');
		expect(await stands(pageId)).toEqual({ status: 'ended', publishedAt: null });
	});

	it('is refused once its planned end date has passed', async () => {
		const { supporterId, pageId } = await unpublished();
		const endsAt = new Date('2026-11-12T23:59:59.999Z');
		await db
			.update(supporterPage)
			.set({ endsAt, endsZone: 'UTC' })
			.where(eq(supporterPage.id, pageId));
		expect(await publishOwnFundraiser(db, supporterId, pageId, endsAt)).toBe('refused');
		expect(await stands(pageId)).toEqual({ status: 'pending', publishedAt: null });
	});

	it('is refused while staff have hidden the pending page', async () => {
		const { supporterId, pageId } = await unpublished();
		await db.update(supporterPage).set({ hiddenAt: LATER }).where(eq(supporterPage.id, pageId));
		expect(await publishOwnFundraiser(db, supporterId, pageId, SECOND)).toBe('refused');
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

	it('ends a page that never went live', async () => {
		const { pageId } = await pendingPage(db, { email: 'quiet@example.org' });
		const [row] = await db
			.select({ supporterId: supporterPage.supporterId })
			.from(supporterPage)
			.where(eq(supporterPage.id, pageId));
		expect(await endOwnFundraiser(db, row?.supporterId ?? '', pageId, LATER)).toBe('ended');
	});
});
