import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { imageSrc } from '$lib/page/image-src';
import { createDb, type Db } from '$lib/server/db/client';
import { client } from '$lib/server/db/database.testing';
import { supporterPage } from '$lib/server/db/schema';
import { createImage } from '$lib/server/images/image.testing';
import { writeOrgRow } from '$lib/server/org/org-row.testing';
import { gift } from '$lib/server/pages/settled-gifts.testing';
import { parseKeysetCursor } from '$lib/server/db/keyset-cursor';
import {
	endFundraiserByStaff,
	hideFundraiser,
	listAllFundraisers,
	listedRow,
	SUPPORTER_PAGE_LIST_LIMIT,
	showFundraiser
} from './admin';
import {
	emptySupporterTables,
	pendingPage,
	STARTED_AT,
	startDeps,
	startInput
} from './fundraiser.testing';
import { startFundraiser } from './start';
import { signInWithLink } from './links';
import { readPublicFundraiser } from './view';

// staff's supporter fundraisers: every page, and hiding one or showing it again.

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

async function livePage(email = 'maya@example.org', title = 'Run for the shelter') {
	const started = await pendingPage(db, { email, title });
	await signInWithLink(db, new Request('https://give.example/f/link'), started.token, LIVE_AT);
	const [row] = await db
		.select({ formId: supporterPage.formId })
		.from(supporterPage)
		.where(eq(supporterPage.id, started.pageId));
	return { ...started, formId: row?.formId ?? '' };
}

/** a stored photo's id. */
const photo = () =>
	createImage(
		db,
		{ kind: 'photo', contentType: 'image/webp', width: 1200, height: 800, alt: null },
		new Uint8Array([0x52, 0x49, 0x46, 0x46])
	);

describe('every fundraiser, for staff', () => {
	it('lists each with its supporter, address, photo, goal, total and standing, newest first', async () => {
		const first = await livePage();
		const second = await pendingPage(db, {
			email: 'ben@example.org',
			name: 'Ben Ito',
			title: 'Bake sale'
		});
		await gift(db, first.formId, 10_000);
		await hideFundraiser(db, first.pageId, 'spam', LATER);
		const photoId = await photo();
		await db.update(supporterPage).set({ photoId }).where(eq(supporterPage.id, first.pageId));

		expect(await listAllFundraisers(db, null, [], LATER)).toEqual({
			pages: [
				{
					id: second.pageId,
					supporterName: 'Ben Ito',
					supporterEmail: 'ben@example.org',
					title: 'Bake sale',
					slug: 'bake-sale',
					photoId: null,
					goalMinor: 50_000,
					currency: 'USD',
					raisedMinor: 0,
					gifts: 0,
					donors: 0,
					status: 'pending',
					hidden: false,
					hiddenNote: null,
					published: false,
					createdAt: STARTED_AT,
					endedAt: null,
					endsAt: null,
					endsZone: null,
					endsOn: null,
					endedOn: null
				},
				{
					id: first.pageId,
					supporterName: 'Maya Rivera',
					supporterEmail: 'maya@example.org',
					title: 'Run for the shelter',
					slug: 'run-for-the-shelter',
					photoId,
					goalMinor: 50_000,
					currency: 'USD',
					raisedMinor: 10_000,
					gifts: 1,
					donors: 1,
					status: 'live',
					hidden: true,
					hiddenNote: 'spam',
					published: true,
					createdAt: STARTED_AT,
					endedAt: null,
					endsAt: null,
					endsZone: null,
					endsOn: null,
					endedOn: null
				}
			],
			total: 2,
			next: null
		});
	});

	it('resolves smart goals to their current step and leaves no-goal campaigns null', async () => {
		const smart = await livePage('maya@example.org', 'Smart run');
		const none = await livePage('ben@example.org', 'No goal run');
		await db
			.update(supporterPage)
			.set({ goalMinor: null, goalSmart: true })
			.where(eq(supporterPage.id, smart.pageId));
		await db
			.update(supporterPage)
			.set({ goalMinor: null, goalSmart: false })
			.where(eq(supporterPage.id, none.pageId));
		await gift(db, smart.formId, 10_000);

		const { pages } = await listAllFundraisers(db, null, [], LATER);
		const goals = Object.fromEntries(pages.map((p) => [p.id, p.goalMinor]));
		expect(goals).toEqual({ [smart.pageId]: 20_000, [none.pageId]: null });
	});
});

describe('every fundraiser, narrowed by status', () => {
	it('lists and counts the statuses asked for, and every page where none is', async () => {
		const pending = await pendingPage(db, { email: 'ana@example.org', title: 'Swim' });
		const live = await livePage('maya@example.org', 'Run');
		const ended = await livePage('dev@example.org', 'Cycle');
		await db
			.update(supporterPage)
			.set({ status: 'ended', endedAt: LATER })
			.where(eq(supporterPage.id, ended.pageId));

		const kept = await listAllFundraisers(db, null, ['live', 'ended'], LATER);
		expect(kept.pages.map((p) => p.id).sort()).toEqual([live.pageId, ended.pageId].sort());
		expect(kept.total).toBe(2);
		const pendingOnly = await listAllFundraisers(db, null, ['pending'], LATER);
		expect(pendingOnly.pages.map((p) => p.id)).toEqual([pending.pageId]);
		expect((await listAllFundraisers(db, null, [], LATER)).total).toBe(3);
	});

	it('treats expired campaigns as Ended in status badges, dates and filters without mutating rows', async () => {
		const futureEnd = new Date('2026-11-21T07:59:59.999Z');
		const pastEnd = new Date('2026-11-11T12:30:00.000Z');
		const open = await livePage('maya@example.org', 'Open run');
		const expired = await livePage('dev@example.org', 'Expired run');
		await db
			.update(supporterPage)
			.set({ endsAt: futureEnd, endsZone: 'America/Los_Angeles' })
			.where(eq(supporterPage.id, open.pageId));
		await db
			.update(supporterPage)
			.set({ endsAt: pastEnd, endsZone: 'America/Los_Angeles' })
			.where(eq(supporterPage.id, expired.pageId));

		const endedOnly = await listAllFundraisers(db, null, ['ended'], LATER);
		expect(endedOnly.total).toBe(1);
		expect(endedOnly.pages).toMatchObject([
			{ id: expired.pageId, status: 'ended', endsOn: null, endedOn: '2026-11-11' }
		]);
		const liveOnly = await listAllFundraisers(db, null, ['live'], LATER);
		expect(liveOnly.total).toBe(1);
		expect(liveOnly.pages).toMatchObject([
			{ id: open.pageId, status: 'live', endsOn: '2026-11-20', endedOn: null }
		]);
		const [stored] = await db
			.select({ status: supporterPage.status, endedAt: supporterPage.endedAt })
			.from(supporterPage)
			.where(eq(supporterPage.id, expired.pageId));
		expect(stored).toEqual({ status: 'live', endedAt: null });
	});
});

describe('a fundraiser as its row is drawn', () => {
	it('shows its own photo and the time it ended, or neither', async () => {
		const live = await livePage('maya@example.org', 'Run');
		const ended = await livePage('dev@example.org', 'Cycle');
		const photoId = await photo();
		await db.update(supporterPage).set({ photoId }).where(eq(supporterPage.id, live.pageId));
		await db
			.update(supporterPage)
			.set({ status: 'ended', endedAt: LATER })
			.where(eq(supporterPage.id, ended.pageId));

		const { pages } = await listAllFundraisers(db, null);
		const drawn = Object.fromEntries(
			pages.map(listedRow).map(({ id, photo, endedAt }) => [id, { photo, endedAt }])
		);

		expect(drawn).toEqual({
			[live.pageId]: { photo: imageSrc(photoId), endedAt: null },
			[ended.pageId]: { photo: null, endedAt: LATER.toISOString() }
		});
	});
});

describe('every fundraiser, a batch at a time', () => {
	/**
	 * `count` pages started a minute apart, every third at its neighbour's minute, oldest first, each
	 * with the confirm token mailed for it.
	 */
	async function pagesStarted(
		count: number,
		minuteOf = (i: number) => (i % 3 === 2 ? i - 1 : i)
	): Promise<{ pageId: string; token: string }[]> {
		const made: { pageId: string; token: string }[] = [];
		for (let i = 0; i < count; i += 1) {
			const minute = minuteOf(i);
			const { deps, mailed, settled } = startDeps(db, {
				now: new Date(STARTED_AT.getTime() + minute * 60_000)
			});
			const started = await startFundraiser(
				deps,
				startInput({ email: `runner${i}@example.org`, title: `Run number ${i}` })
			);
			if (!started.ok) throw new Error(`start ${i} was refused: ${started.reason}`);
			await settled();
			made.push({ pageId: started.pageId, token: mailed.at(-1)?.token ?? '' });
		}
		return made;
	}

	/** the started page `made`, taken live by opening its confirm link; its settings row. */
	async function takenLive(made: { pageId: string; token: string } | undefined) {
		if (made === undefined) throw new Error('no page was started');
		await signInWithLink(db, new Request('https://give.example/f/link'), made.token, LATER);
		const [row] = await db
			.select({ formId: supporterPage.formId })
			.from(supporterPage)
			.where(eq(supporterPage.id, made.pageId));
		return { pageId: made.pageId, formId: row?.formId ?? '' };
	}

	/** every batch from the first to the last, as the screen's presses ask for them. */
	async function everyBatch() {
		const batches = [await listAllFundraisers(db, null)];
		let next = batches[0]?.next ?? null;
		while (next !== null) {
			const after = parseKeysetCursor(next);
			if (after === null) throw new Error(`a cursor handed out did not parse: ${next}`);
			const batch = await listAllFundraisers(db, after);
			batches.push(batch);
			next = batch.next;
		}
		return batches;
	}

	it('reaches every page down to the oldest, newest first, with its total', async () => {
		const ids = (await pagesStarted(SUPPORTER_PAGE_LIST_LIMIT * 2 + 5)).map((made) => made.pageId);
		const oldest = ids[0];

		const batches = await everyBatch();
		expect(batches.map((batch) => batch.pages.length)).toEqual([
			SUPPORTER_PAGE_LIST_LIMIT,
			SUPPORTER_PAGE_LIST_LIMIT,
			5
		]);
		expect(batches.map((batch) => batch.total)).toEqual([105, 105, 105]);
		const listed = batches.flatMap((batch) => batch.pages.map((page) => page.id));
		expect(listed.toSorted()).toEqual(ids.toSorted());
		expect(listed.at(-1)).toBe(oldest);
		const times = batches.flatMap((batch) => batch.pages.map((page) => page.createdAt.getTime()));
		expect(times).toEqual([...times].sort((a, b) => b - a));
	});

	it('keeps both pages of a start time the batch edge falls between', async () => {
		// the two oldest share a minute, so the first batch ends on one and the second opens on the other.
		const ids = (await pagesStarted(SUPPORTER_PAGE_LIST_LIMIT + 1, (i) => (i === 1 ? 0 : i))).map(
			(made) => made.pageId
		);

		const batches = await everyBatch();
		expect(batches.map((batch) => batch.pages.length)).toEqual([SUPPORTER_PAGE_LIST_LIMIT, 1]);
		const [tiedLast] = batches[0]?.pages.slice(-1) ?? [];
		expect(tiedLast?.createdAt).toEqual(batches[1]?.pages[0]?.createdAt);
		expect(batches.flatMap((batch) => batch.pages.map((page) => page.id)).toSorted()).toEqual(
			ids.toSorted()
		);
	});

	it('hands out no cursor where the first batch is every page, a full one included', async () => {
		await pagesStarted(SUPPORTER_PAGE_LIST_LIMIT);
		const first = await listAllFundraisers(db, null);
		expect(first.pages).toHaveLength(SUPPORTER_PAGE_LIST_LIMIT);
		expect(first).toMatchObject({ total: SUPPORTER_PAGE_LIST_LIMIT, next: null });
	});

	it('neither repeats nor skips a page when a new one starts between batches', async () => {
		const ids = (await pagesStarted(SUPPORTER_PAGE_LIST_LIMIT + 10)).map((made) => made.pageId);
		const first = await listAllFundraisers(db, null);
		const after = parseKeysetCursor(first.next ?? '');
		if (after === null) throw new Error('the first batch handed out no cursor');

		const late = startDeps(db, { now: LATER });
		await startFundraiser(
			late.deps,
			startInput({ email: 'late@example.org', title: 'A late start' })
		);
		await late.settled();
		const second = await listAllFundraisers(db, after);

		expect(second.next).toBeNull();
		expect(second.total).toBe(SUPPORTER_PAGE_LIST_LIMIT + 11);
		const seen = [...first.pages, ...second.pages].map((page) => page.id);
		expect(seen.toSorted()).toEqual(ids.toSorted());
	});

	it('reads what each page in a later batch has raised', async () => {
		const [oldest] = await pagesStarted(SUPPORTER_PAGE_LIST_LIMIT + 1);
		const live = await takenLive(oldest);
		await gift(db, live.formId, 7_000);

		const first = await listAllFundraisers(db, null);
		const second = await listAllFundraisers(db, parseKeysetCursor(first.next ?? ''));
		expect(second.pages).toMatchObject([{ id: live.pageId, raisedMinor: 7_000, gifts: 1 }]);
	});
});

describe('hiding a fundraiser', () => {
	it('takes it off its address, and showing it again puts it back', async () => {
		const page = await livePage();
		expect(await hideFundraiser(db, page.pageId, null, LATER)).toBe('hidden');
		expect(await readPublicFundraiser(db, page.slug)).toEqual({ kind: 'not_found' });
		expect(await showFundraiser(db, page.pageId)).toBe('shown');
		expect(await readPublicFundraiser(db, page.slug)).toMatchObject({ kind: 'live' });
	});

	it('keeps the first hide’s time on a second, and takes the newer note', async () => {
		const page = await livePage();
		await hideFundraiser(db, page.pageId, 'first look', LATER);
		await hideFundraiser(db, page.pageId, 'spam', new Date(LATER.getTime() + 1));
		const [row] = await db
			.select({ at: supporterPage.hiddenAt, note: supporterPage.hiddenNote })
			.from(supporterPage)
			.where(eq(supporterPage.id, page.pageId));
		expect(row).toEqual({ at: LATER, note: 'spam' });
	});

	it('clears the note when shown again', async () => {
		const page = await livePage();
		await hideFundraiser(db, page.pageId, 'spam', LATER);
		await showFundraiser(db, page.pageId);
		const [row] = await db
			.select({ at: supporterPage.hiddenAt, note: supporterPage.hiddenNote })
			.from(supporterPage)
			.where(eq(supporterPage.id, page.pageId));
		expect(row).toEqual({ at: null, note: null });
	});

	it('answers not found for a page that is not there', async () => {
		expect(await hideFundraiser(db, 'no-such-page', null, LATER)).toBe('not_found');
		expect(await showFundraiser(db, 'no-such-page')).toBe('not_found');
	});
});

describe('ending a fundraiser by staff', () => {
	it('ends a live page atomically with supporter details and totals, and reports already_ended on repeat', async () => {
		const page = await livePage();
		await gift(db, page.formId, 10_000);
		await gift(db, page.formId, 5_000);

		const ended = await endFundraiserByStaff(db, page.pageId, LATER);
		expect(ended).toEqual({
			kind: 'ended',
			email: 'maya@example.org',
			supporterName: 'Maya Rivera',
			title: 'Run for the shelter',
			slug: page.slug,
			currency: 'USD',
			hidden: false,
			raisedMinor: 15_000,
			donors: 1,
			endedAt: LATER,
			endsZone: null
		});
		expect(await endFundraiserByStaff(db, page.pageId, new Date(LATER.getTime() + 1_000))).toEqual({
			kind: 'already_ended'
		});
		expect(await readPublicFundraiser(db, page.slug, LATER)).toMatchObject({ kind: 'ended' });
	});

	it('refuses pending pages, treats expired live pages as already_ended, and reports missing ids', async () => {
		const pending = await pendingPage(db, { email: 'ben@example.org', title: 'Draft run' });
		expect(await endFundraiserByStaff(db, pending.pageId, LATER)).toEqual({ kind: 'not_live' });

		const expired = await livePage('dev@example.org', 'Expired run');
		await db
			.update(supporterPage)
			.set({ endsAt: LATER, endsZone: 'UTC' })
			.where(eq(supporterPage.id, expired.pageId));
		expect(await endFundraiserByStaff(db, expired.pageId, LATER)).toEqual({
			kind: 'already_ended'
		});

		expect(await endFundraiserByStaff(db, 'no-such-page', LATER)).toEqual({ kind: 'not_found' });
	});
});
