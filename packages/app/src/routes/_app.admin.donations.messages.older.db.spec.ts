import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, type Db } from '$lib/server/db/client';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { ensureDonationPage } from '$lib/server/pages/donation-page';
import * as messages from '$lib/server/pages/messages';
import { noteGift, refund } from '$lib/server/pages/settled-gifts.testing';
import { freshDeployment, page, signInAsDeployer, signInAsMember } from '../webhook-routes.testing';
import * as screen from './_app.admin.donations.messages';
import * as older from './_app.admin.donations.messages.older';

// Load more on /admin/donations/messages, through the protected layout against the real
// database: the batch after the cursor the screen's first one ends on. how many a batch holds and
// how the cursor resumes are `$lib/server/pages/messages.db.spec.ts`'s.

const SCREEN = '/admin/donations/messages';
const OLDER = '/admin/donations/messages/older';
const screenAt = page('admin/donations/messages', screen);
const olderAt = page('admin/donations/messages/older', older);

let db: Db;
let formId: string;
let staff: string;
let member: string;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	for (const table of [
		'dispute',
		'zapier_delivery',
		'quickbooks_sync',
		'ledger_entry',
		'entry_group',
		'line_item',
		'recurring_plan',
		'page'
	]) {
		await run(stmt(`delete from ${table}`));
	}
	await freshDeployment();
	await run(stmt('delete from form'));
	({ formId } = await ensureDonationPage(db));
	staff = await signInAsDeployer(db);
	member = await signInAsMember(db);
});

/** `count` shown messages a day apart, the newest first in the order they were made. */
async function shownGifts(count: number) {
	const made: string[] = [];
	for (let i = 0; i < count; i += 1) {
		const { donationId } = await noteGift(db, formId, {
			note: `message ${i}`,
			noteOnPage: 'named',
			receivedAt: new Date(Date.UTC(2026, 8, 30) - i * 86_400_000)
		});
		made.push(donationId);
	}
	return made;
}

type Older = {
	kind: 'rows';
	rows: { id: string; name: string; note: string; receivedAt: string; hidden: boolean }[];
	next: string | null;
};

/** the screen's first batch, with the cursor it ends on. */
async function firstBatch(cookie: string, search = '') {
	const first = (await (await screenAt.get(`${SCREEN}${search}`, cookie)).json()) as {
		next: string | null;
		messages: { id: string }[];
	};
	if (first.next === null) throw new Error('the first batch ends on no cursor');
	return { ids: first.messages.map((m) => m.id), next: first.next };
}

const olderThan = (cookie: string, after: string, under: Record<string, string> = {}) =>
	olderAt.get(`${OLDER}?${new URLSearchParams({ ...under, after })}`, cookie);

describe('GET /admin/donations/messages/older', () => {
	it('lets a member read the messages past the first batch', async () => {
		const made = await shownGifts(51);
		const { next } = await firstBatch(member);

		const response = await olderThan(member, next);

		expect(response.status).toBe(200);
		expect((await response.json()) as Older).toEqual({
			kind: 'rows',
			rows: [
				{
					id: made[50],
					name: 'Ada O.',
					note: 'message 50',
					receivedAt: '2026-08-11T00:00:00.000Z',
					hidden: false
				}
			],
			next: null
		});
	});

	it('reads under the standing the address names, continuing that first batch', async () => {
		const made = await shownGifts(54);
		await messages.setNoteHidden(db, made[52] ?? '', true, new Date());
		await messages.setNoteHidden(db, made[0] ?? '', true, new Date());
		const first = await firstBatch(staff, '?standing=shown');
		expect(first.ids).toEqual(made.slice(1, 51));

		const read = (await (
			await olderThan(staff, first.next, { standing: 'shown' })
		).json()) as Older;

		expect(read.rows.map((m) => m.id)).toEqual([made[51], made[53]]);
		expect(read.next).toBeNull();
	});

	it('reads one batch at a time, each from the last one’s cursor', async () => {
		const made = await shownGifts(103);
		const { next } = await firstBatch(staff);

		const second = (await (await olderThan(staff, next)).json()) as Older;
		expect(second.rows.map((m) => m.id)).toEqual(made.slice(50, 100));

		const third = (await (await olderThan(staff, second.next ?? '')).json()) as Older;
		expect(third.rows.map((m) => m.id)).toEqual(made.slice(100));
		expect(third.next).toBeNull();
	});

	it('reads the same batch from a cursor after a newer message arrives and another leaves', async () => {
		const leaving = await noteGift(db, formId, {
			note: 'refunded since',
			noteOnPage: 'named',
			receivedAt: new Date(Date.UTC(2026, 9, 1))
		});
		const made = await shownGifts(51);
		const { next } = await firstBatch(staff);

		await noteGift(db, formId, {
			note: 'just in',
			noteOnPage: 'named',
			receivedAt: new Date(Date.UTC(2026, 9, 2))
		});
		await refund(db, leaving.txn, 10_000);

		const read = (await (await olderThan(staff, next)).json()) as Older;
		expect(read.rows.map((m) => m.id)).toEqual(made.slice(49));
	});

	it('answers a failed read at 500 as a refusal, and logs it', async () => {
		await shownGifts(51);
		const { next } = await firstBatch(staff);
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const failure = new Error('the read failed');
		vi.spyOn(messages, 'readModeratedBatch').mockRejectedValueOnce(failure);

		const response = await olderThan(staff, next);

		expect(response.status).toBe(500);
		expect(await response.json()).toEqual({ kind: 'refused' });
		expect(logged).toHaveBeenCalledWith(expect.stringContaining('public messages'), failure);
	});

	it.each([
		['a cursor nobody handed out', 'bm90IGEgY3Vyc29y'],
		['no cursor', '']
	])('refuses %s at 400', async (_case, after) => {
		await shownGifts(51);

		const response = await olderThan(member, after);

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ kind: 'refused' });
	});

	it('sends a signed-out caller to sign in', async () => {
		await shownGifts(51);
		const { next } = await firstBatch(member);

		expect((await olderThan('', next)).status).toBe(303);
	});
});
