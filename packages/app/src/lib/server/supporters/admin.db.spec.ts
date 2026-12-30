import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '$lib/server/db/client';
import { client } from '$lib/server/db/database.testing';
import { supporterPage } from '$lib/server/db/schema';
import { writeOrgRow } from '$lib/server/org/org-row.testing';
import { endFundraiserByStaff, hideFundraiser, showFundraiser } from './admin';
import { approveLink, emptySupporterTables, pendingPage, STARTED_AT } from './fundraiser.testing';
import { readPublicFundraiser } from './view';

// staff's writes on supporter fundraisers: hiding one or showing it again, and ending one.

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
	await approveLink(db, started.token, LIVE_AT);
	const [row] = await db
		.select({ formId: supporterPage.formId })
		.from(supporterPage)
		.where(eq(supporterPage.id, started.pageId));
	return { ...started, formId: row?.formId ?? '' };
}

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
	it('preserves the original end time on repeat', async () => {
		const page = await livePage();
		expect(await endFundraiserByStaff(db, page.pageId, LATER)).toMatchObject({
			kind: 'ended',
			endedAt: LATER,
			endedOn: '2026-11-11'
		});
		expect(await endFundraiserByStaff(db, page.pageId, new Date(LATER.getTime() + 1_000))).toEqual({
			kind: 'already_ended',
			endedAt: LATER,
			endedOn: '2026-11-11'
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
			kind: 'already_ended',
			endedAt: LATER,
			endedOn: '2026-11-11'
		});

		expect(await endFundraiserByStaff(db, 'no-such-page', LATER)).toEqual({ kind: 'not_found' });
	});
});
