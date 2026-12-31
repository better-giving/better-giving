import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, type Db } from '$lib/server/db/client';
import { client } from '$lib/server/db/database.testing';
import { supporterPage, supporterReview } from '$lib/server/db/schema';
import { SUPPORTER_PAGE_LIST_LIMIT } from '$lib/server/supporters/admin';
import {
	emptySupporterTables,
	STARTED_AT,
	approveLink,
	fromCaller,
	pendingPage
} from '$lib/server/supporters/fundraiser.testing';
import { signInWithLink } from '$lib/server/supporters/links';
import { decideReviews, submitReview } from '$lib/server/supporters/review';
import { SUPPORTER_EDIT_INPUT } from '$lib/supporters/input';
import { freshDeployment, page, signInAsDeployer, signInAsMember } from '../webhook-routes.testing';
import * as screen from './_app.admin.campaigns._index';
import * as more from './_app.admin.campaigns.supporter-pages.more';

// Load more on the Supporter campaigns tab of /admin/campaigns, through the protected layout against
// the real database: the batch after the cursor the screen's last batch ended on, each row as the
// screen's own loader maps it.

const SCREEN = '/admin/campaigns';
const TAB = `${SCREEN}?tab=supporters`;
const MORE = `${SCREEN}/supporter-pages/more`;
const screenAt = page('admin/campaigns', screen);
const moreAt = page('admin/campaigns/supporter-pages/more', more);

let db: Db;
let staff: string;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await emptySupporterTables();
	await freshDeployment();
	staff = await signInAsDeployer(db);
});

/** approved campaigns, newest last. unconfirmed drafts are private. */
async function pagesStarted(count: number) {
	for (let i = 0; i < count; i++) {
		const now = new Date(STARTED_AT.getTime() + i * 60000);
		const { token } = await pendingPage(
			db,
			{ email: `runner${i}@example.org`, title: `Run number ${i}` },
			now
		);
		await approveLink(db, token, now);
	}
}
type Row = { id: string; title: string; status: string };
type Listed = { pages: Row[]; total: number; next: string | null };
type Batch = { kind: string; rows: Row[]; total: number; next: string | null };

/** the tab's first batch, as the Campaigns screen's loader hands it to `session`. */
async function firstBatch(session: string): Promise<Listed> {
	const loaded = (await (await screenAt.get(TAB, session)).json()) as { supporters: Listed };
	return loaded.supporters;
}

const morePath = (after: string) => `${MORE}?${new URLSearchParams({ after })}`;

describe('GET /admin/campaigns/supporter-pages/more', () => {
	it('answers the batch after the screen’s first, mapped as the screen maps its rows', async () => {
		await pagesStarted(SUPPORTER_PAGE_LIST_LIMIT + 2);
		const first = await firstBatch(staff);
		expect(first.pages).toHaveLength(SUPPORTER_PAGE_LIST_LIMIT);
		expect(first.total).toBe(SUPPORTER_PAGE_LIST_LIMIT + 2);
		expect(first.next).toEqual(expect.any(String));

		const answer = await moreAt.get(morePath(first.next ?? ''), staff);
		expect(answer.status).toBe(200);
		const batch = (await answer.json()) as Batch;
		expect(batch).toMatchObject({
			kind: 'rows',
			total: SUPPORTER_PAGE_LIST_LIMIT + 2,
			next: null
		});
		expect(batch.rows).toMatchObject([
			{ title: 'Run number 1', status: 'live' },
			{ title: 'Run number 0', status: 'live' }
		]);
		const [, oldest] = batch.rows;
		expect(Object.keys(oldest ?? {}).toSorted()).toEqual(
			Object.keys(first.pages[0] ?? {}).toSorted()
		);
	});

	it('reads the batch after under the status its address names, continuing that first one', async () => {
		await pagesStarted(SUPPORTER_PAGE_LIST_LIMIT + 3);
		// the oldest page ended, so a later batch read without the filter would list it.
		await db
			.update(supporterPage)
			.set({ status: 'ended', endedAt: new Date() })
			.where(eq(supporterPage.slug, 'run-number-0'));

		const loaded = (await (await screenAt.get(`${TAB}&status=LIVE,bogus,live`, staff)).json()) as {
			supporters: Listed & { filters: { param: string }[]; filtered: boolean };
		};
		const first = loaded.supporters;
		expect(first).toMatchObject({ total: SUPPORTER_PAGE_LIST_LIMIT + 2, filtered: true });
		expect(first.filters.map((f) => f.param)).toEqual(['status']);

		const answer = await moreAt.get(
			`${MORE}?${new URLSearchParams({ after: first.next ?? '', status: 'live' })}`,
			staff
		);
		const batch = (await answer.json()) as Batch;
		expect(batch.rows.map((row) => row.title)).toEqual(['Run number 2', 'Run number 1']);
		expect(batch).toMatchObject({ total: SUPPORTER_PAGE_LIST_LIMIT + 2, next: null });
	});

	it('keeps a waiting request above newer live campaigns, each listed once across batches', async () => {
		const early = new Date(STARTED_AT.getTime() - 60_000);
		const waiting = await pendingPage(
			db,
			{ email: 'maya@example.org', title: 'Waiting run' },
			early
		);
		await signInWithLink(db, fromCaller(), waiting.token, early);
		await pagesStarted(SUPPORTER_PAGE_LIST_LIMIT);

		const first = await firstBatch(staff);
		expect(first.pages[0]).toMatchObject({ id: waiting.pageId, status: 'waiting' });
		const answer = await moreAt.get(morePath(first.next ?? ''), staff);
		const { rows } = (await answer.json()) as Batch;
		expect(new Set([...first.pages, ...rows].map((row) => row.id)).size).toBe(
			SUPPORTER_PAGE_LIST_LIMIT + 1
		);
		expect(rows).toHaveLength(1);
	});

	it('lists changes, expired requests and declined campaigns under their own filters', async () => {
		const now = new Date();
		const sent = async (email: string, title: string) => {
			const { token } = await pendingPage(db, { email, title }, now);
			const opened = await signInWithLink(db, fromCaller(), token, now);
			if (!opened.ok || !opened.review) throw new Error('No submission');
			return opened.review;
		};
		const edited = await sent('maya@example.org', 'Edited run');
		await decideReviews(db, [edited.id], 'staff', { kind: 'approve' }, now);
		const change = SUPPORTER_EDIT_INPUT.parse({
			title: 'New name',
			goal_mode: 'none',
			story: 'New.'
		});
		await submitReview(db, edited.supporterId, edited.pageId, 1, change, now);
		const expired = await sent('sam@example.org', 'Expired run');
		await db
			.update(supporterReview)
			.set({ endsAt: new Date(now.getTime() - 1), endsZone: 'UTC' })
			.where(eq(supporterReview.id, expired.id));
		const declined = await sent('jon@example.org', 'Declined run');
		await decideReviews(
			db,
			[declined.id],
			'staff',
			{ kind: 'decline', message: null, block: false },
			now
		);

		const under = async (status: string) => {
			const loaded = await (await screenAt.get(`${TAB}&status=${status}`, staff)).json();
			return (loaded as { supporters: Listed }).supporters.pages.map((row) => [row.id, row.status]);
		};
		expect(await under('changes')).toEqual([[edited.pageId, 'changes']]);
		expect(await under('expired')).toEqual([[expired.pageId, 'expired']]);
		expect(await under('declined')).toEqual([[declined.pageId, 'declined']]);
	});

	it('answers a member as it answers staff, as the screen does', async () => {
		await pagesStarted(SUPPORTER_PAGE_LIST_LIMIT + 1);
		const member = await signInAsMember(db);
		const first = await firstBatch(member);
		const answer = await moreAt.get(morePath(first.next ?? ''), member);
		expect(answer.status).toBe(200);
		expect(((await answer.json()) as Batch).rows).toHaveLength(1);
	});

	it('refuses a cursor it never handed out, or none, with a 400', async () => {
		const forged = await moreAt.get(morePath('not-a-cursor'), staff);
		expect(forged.status).toBe(400);
		expect(await forged.json()).toEqual({ kind: 'refused' });
		expect((await moreAt.get(MORE, staff)).status).toBe(400);
	});

	it('reads nothing for a caller with no session', async () => {
		const after = Buffer.from(`${Date.UTC(2027, 0, 1)}.z`).toString('base64url');
		const answer = await moreAt.get(morePath(after), '');
		expect(answer.status).toBeGreaterThanOrEqual(300);
		expect(answer.status).toBeLessThan(400);
	});

	it('answers a failing read as a 500 refusal, not a thrown load', async () => {
		const after = Buffer.from(`${Date.UTC(2027, 0, 1)}.z`).toString('base64url');
		// the read selects title, so a column that is not there fails it in sqlite itself.
		await client.execute('alter table supporter_page rename column title to title_x');
		const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const answer = await moreAt.get(morePath(after), staff);
			expect(answer.status).toBe(500);
			expect(await answer.json()).toEqual({ kind: 'refused' });
		} finally {
			quiet.mockRestore();
			await client.execute('alter table supporter_page rename column title_x to title');
		}
	});
});
