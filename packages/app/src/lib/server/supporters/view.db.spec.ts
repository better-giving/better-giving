import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '$lib/server/db/client';
import { client } from '$lib/server/db/database.testing';
import { supporter, supporterPage } from '$lib/server/db/schema';
import { createImage } from '$lib/server/images/image.testing';
import { writeOrgRow } from '$lib/server/org/org-row.testing';
import { gift, noteGift } from '$lib/server/pages/settled-gifts.testing';
import { emptySupporterTables, pendingPage, STARTED_AT } from './fundraiser.testing';
import { signInWithLink } from './links';
import { endOwnFundraiser } from './pages';
import { readFundraiserPreview, readPublicFundraiser } from './view';

// the public page at /f/<slug>: live, ended, or one indistinguishable not-found for a page that is
// hidden, pending or not there.

let db: Db;
beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await emptySupporterTables();
	await writeOrgRow(client, { tax_id: '12-3456789' });
});

const LIVE_AT = new Date(STARTED_AT.getTime() + 60_000);

async function livePage() {
	const started = await pendingPage(db);
	await signInWithLink(db, new Request('https://give.example/f/link'), started.token, LIVE_AT);
	const [row] = await db
		.select({ formId: supporterPage.formId, supporterId: supporterPage.supporterId })
		.from(supporterPage)
		.where(eq(supporterPage.id, started.pageId));
	if (!row) throw new Error('the page was not written');
	return { ...started, ...row };
}

describe('a live fundraiser’s public page', () => {
	it('shows the page, its total against its goal, and the form gifts are given through', async () => {
		const page = await livePage();
		await gift(db, page.formId, 10_000);
		expect(await readPublicFundraiser(db, page.slug, LIVE_AT)).toEqual({
			kind: 'live',
			id: page.pageId,
			title: 'Run for the shelter',
			story: 'I am running 10k.',
			name: 'Maya Rivera',
			namePhotoId: null,
			startedAt: LIVE_AT,
			photoId: null,
			raisedMinor: 10_000,
			goalMinor: 50_000,
			currency: 'USD',
			gifts: 1,
			goalReached: false,
			messages: null,
			endsAt: null,
			endsZone: null,
			formId: page.formId
		});
	});

	it('shows its supporter’s own photo beside their name', async () => {
		const page = await livePage();
		const photoId = await createImage(
			db,
			{ kind: 'photo', contentType: 'image/webp', width: 384, height: 384, alt: null },
			new Uint8Array([0x52, 0x49, 0x46, 0x46])
		);
		await db.update(supporter).set({ photoId }).where(eq(supporter.id, page.supporterId));
		expect(await readPublicFundraiser(db, page.slug)).toMatchObject({
			namePhotoId: photoId,
			photoId: null
		});
	});

	it('says the goal is reached once the total meets it', async () => {
		const page = await livePage();
		await gift(db, page.formId, 50_000);
		expect(await readPublicFundraiser(db, page.slug)).toMatchObject({ goalReached: true });
	});

	it('returns null goalMinor for no goal and the stepped target for smart goal, neither marked reached', async () => {
		const page = await livePage();
		await db
			.update(supporterPage)
			.set({ goalMinor: null, goalSmart: false })
			.where(eq(supporterPage.id, page.pageId));
		await gift(db, page.formId, 10_000);
		expect(await readPublicFundraiser(db, page.slug, LIVE_AT)).toMatchObject({
			goalMinor: null,
			goalReached: false
		});

		await db
			.update(supporterPage)
			.set({ goalMinor: null, goalSmart: true })
			.where(eq(supporterPage.id, page.pageId));
		expect(await readPublicFundraiser(db, page.slug, LIVE_AT)).toMatchObject({
			goalMinor: 20_000,
			goalReached: false
		});
		expect(await readFundraiserPreview(db, page.pageId, LIVE_AT)).toMatchObject({
			goalMinor: 20_000,
			goalReached: false
		});
	});

	it('lists the messages of its own gifts whose donors chose to show them', async () => {
		const page = await livePage();
		await noteGift(db, page.formId, { note: 'Go Maya!', noteOnPage: 'named' });
		await noteGift(db, page.formId, { note: 'Private', firstName: 'Ben' });
		const read = await readPublicFundraiser(db, page.slug);
		expect(read.kind === 'live' ? read.messages : 'not live').toMatchObject({
			messages: [{ name: 'Ada O.', note: 'Go Maya!' }],
			total: 1
		});
	});

	it('carries no donor email, address or payment method', async () => {
		const page = await livePage();
		await noteGift(db, page.formId, { note: 'Go!', noteOnPage: 'named', email: 'ada@example.org' });
		const text = JSON.stringify(await readPublicFundraiser(db, page.slug));
		expect(text).not.toContain('ada@example.org');
		expect(text).not.toMatch(/card|address|method|email|contact/i);
	});
});

describe('an ended fundraiser’s public page', () => {
	it('shows its full story, final figures and ended day, and no form', async () => {
		const page = await livePage();
		await gift(db, page.formId, 10_000);
		await endOwnFundraiser(db, page.supporterId, page.pageId, LIVE_AT);
		expect(await readPublicFundraiser(db, page.slug, LIVE_AT)).toEqual({
			kind: 'ended',
			id: page.pageId,
			title: 'Run for the shelter',
			story: 'I am running 10k.',
			name: 'Maya Rivera',
			namePhotoId: null,
			startedAt: LIVE_AT,
			photoId: null,
			raisedMinor: 10_000,
			goalMinor: 50_000,
			currency: 'USD',
			gifts: 1,
			goalReached: false,
			messages: null,
			endedOn: '2026-11-11'
		});
	});

	it('turns ended automatically when its planned end date passes, formatting the day in ends_zone', async () => {
		const page = await livePage();
		const endsAt = new Date('2026-11-16T07:59:59.999Z');
		await db
			.update(supporterPage)
			.set({ endsAt, endsZone: 'America/Los_Angeles' })
			.where(eq(supporterPage.id, page.pageId));

		expect(await readPublicFundraiser(db, page.slug, new Date(endsAt.getTime() - 1))).toMatchObject(
			{
				kind: 'live',
				endsAt,
				endsZone: 'America/Los_Angeles'
			}
		);
		expect(await readPublicFundraiser(db, page.slug, endsAt)).toMatchObject({
			kind: 'ended',
			endedOn: '2026-11-15'
		});
	});

	it('returns not_found for a pending campaign whose planned end date has already passed', async () => {
		const pending = await pendingPage(db, { title: 'Expired draft' });
		const endsAt = new Date('2026-11-12T23:59:59.999Z');
		await db
			.update(supporterPage)
			.set({ endsAt, endsZone: 'UTC' })
			.where(eq(supporterPage.id, pending.pageId));
		expect(await readPublicFundraiser(db, pending.slug, endsAt)).toEqual({ kind: 'not_found' });
	});
});

describe('a page the public may not see', () => {
	it('reads exactly as an address nobody holds, whether hidden, pending or unknown', async () => {
		const hidden = await livePage();
		await db
			.update(supporterPage)
			.set({ hiddenAt: LIVE_AT })
			.where(eq(supporterPage.id, hidden.pageId));
		const pending = await pendingPage(db, { title: 'Quiet run' });

		const unknown = await readPublicFundraiser(db, 'nobody-holds-this');
		expect(unknown).toEqual({ kind: 'not_found' });
		expect(await readPublicFundraiser(db, hidden.slug)).toEqual(unknown);
		expect(await readPublicFundraiser(db, pending.slug)).toEqual(unknown);
	});

	it('stays unknown once a hidden page is ended', async () => {
		const hidden = await livePage();
		await db
			.update(supporterPage)
			.set({ hiddenAt: LIVE_AT })
			.where(eq(supporterPage.id, hidden.pageId));
		await endOwnFundraiser(db, hidden.supporterId, hidden.pageId, LIVE_AT);
		expect(await readPublicFundraiser(db, hidden.slug)).toEqual({ kind: 'not_found' });
	});

	it('stays unknown once a page nobody confirmed is ended', async () => {
		const pending = await pendingPage(db, { title: 'Words a stranger typed' });
		const [row] = await db
			.select({ supporterId: supporterPage.supporterId })
			.from(supporterPage)
			.where(eq(supporterPage.id, pending.pageId));
		if (!row) throw new Error('the page was not written');
		await endOwnFundraiser(db, row.supporterId, pending.pageId, LIVE_AT);
		expect(await readPublicFundraiser(db, pending.slug)).toEqual({ kind: 'not_found' });
	});

	it('is still drawn for staff’s preview, saying why the public cannot see it', async () => {
		const hidden = await livePage();
		await db
			.update(supporterPage)
			.set({ hiddenAt: LIVE_AT, hiddenNote: 'spam' })
			.where(eq(supporterPage.id, hidden.pageId));
		expect(await readFundraiserPreview(db, hidden.pageId)).toMatchObject({
			title: 'Run for the shelter',
			slug: hidden.slug,
			status: 'live',
			hidden: true,
			hiddenNote: 'spam'
		});
		expect(await readFundraiserPreview(db, 'no-such-page')).toBeNull();
	});

	it('marks expired and hand-ended pages as ended with endedOn in staff preview', async () => {
		const expired = await livePage();
		const endsAt = new Date('2026-11-16T07:59:59.999Z');
		await db
			.update(supporterPage)
			.set({ endsAt, endsZone: 'America/Los_Angeles' })
			.where(eq(supporterPage.id, expired.pageId));
		expect(
			await readFundraiserPreview(db, expired.pageId, new Date('2026-11-16T08:00:00.000Z'))
		).toMatchObject({
			status: 'ended',
			endedOn: '2026-11-15'
		});

		const manual = await livePage();
		await endOwnFundraiser(db, manual.supporterId, manual.pageId, LIVE_AT);
		expect(await readFundraiserPreview(db, manual.pageId, LIVE_AT)).toMatchObject({
			status: 'ended',
			endedOn: '2026-11-11'
		});
	});
});
