import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Page as PageDocument } from '../../page/catalog';
import { defaultCampaign, defaultDonationPage } from '../../page/defaults';
import { endOfDay } from '../../page/end-date';
import { createDb, type Db } from '../db/client';
import { form, page, program } from '../db/schema';
import { readForm } from '../forms/queries';
import { createImage, stored as imageStored } from '../images/image.testing';
import { ensureDonationPage } from './donation-page';
import { endAsItStands, heroShowing, insertPage, SETTINGS } from './page-row.testing';
import { answerPublishPress, discardChanges, publishPage, undoPublish } from './publish';
import { endCampaign } from './queries';
import { saveCampaignGeneral } from './section-saves';
import { readServedCampaign } from './campaign';
import { RECORD_VERSION, WHICH_FORM } from '../../forms/definition';
import { PUBLISH_FORM_ID, UNDO_FORM_ID, UNPUBLISH_FORM_ID } from '../../page/publish-form';
import { client, stmt } from '$lib/server/db/database.testing';

// Publish, Undo and Discard changes against a real database: each is one `batch()` over
// the page and the settings row it owns, and what they leave is read back from both.

const NOW = Date.parse('2026-09-28T12:00:00Z');

let db: Db;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	await client.batch([
		stmt('delete from page'),
		stmt('delete from form'),
		stmt('delete from program')
	]);
});

async function stored(pageId: string) {
	const [row] = await db.select().from(page).where(eq(page.id, pageId));
	if (!row) throw new Error(`no page ${pageId}`);
	return row;
}

/** the owned row's settings, as a page document's `settings` holds them. */
async function ownedSettings(pageId: string) {
	const owned = await readForm(db, (await stored(pageId)).formId);
	if (owned === null) throw new Error(`page ${pageId}'s settings row is gone`);
	const { id: _id, name: _name, status: _status, updatedAt: _at, ...settings } = owned;
	return settings;
}

/** the row's settings columns written as `settings` says, and the status given. */
async function ownRow(pageId: string, settings: typeof SETTINGS, status: 'draft' | 'live') {
	await db
		.update(form)
		.set({
			minMinor: settings.minMinor,
			maxMinor: settings.maxMinor,
			suggestedAmounts: JSON.stringify(settings.suggestedAmounts),
			status
		})
		.where(eq(form.id, (await stored(pageId)).formId));
}

/** the draft replaced with `draft`, as an editor's write leaves it: a second later, so a new version. */
async function draftAs(pageId: string, draft: PageDocument) {
	const was = (await stored(pageId)).updatedAt.getTime();
	await db
		.update(page)
		.set({ draft: JSON.stringify(draft), updatedAt: new Date(was + 1_000) })
		.where(eq(page.id, pageId));
}

const LIVE_DONATION_PAGE: PageDocument = { ...defaultDonationPage(), settings: SETTINGS };

const CHANGED_SETTINGS = {
	...SETTINGS,
	minMinor: 1_000,
	maxMinor: 50_000,
	suggestedAmounts: [2_000, 4_000],
	benefitDescription: 'a signed print',
	benefitValueMinor: 1_000
};

describe('Publish on the Donation page', () => {
	it('makes the draft live and its donation settings the owned row’s, keeping the page it replaced', async () => {
		const pageId = await insertPage(db, 'donation_page', LIVE_DONATION_PAGE);
		await ownRow(pageId, SETTINGS, 'live');
		const draft = {
			...LIVE_DONATION_PAGE,
			shareMessage: 'Keep Elm Street warm.',
			settings: CHANGED_SETTINGS
		};
		await draftAs(pageId, draft);
		const drawn = await stored(pageId);

		const outcome = await publishPage(db, { type: 'donation_page' }, drawn.updatedAt, { now: NOW });

		expect(outcome).toEqual({ kind: 'published', undoable: true });
		const after = await stored(pageId);
		expect(JSON.parse(after.published ?? 'null')).toEqual(draft);
		expect(after.draft).toBe(after.published);
		expect(JSON.parse(after.lastPublished ?? 'null')).toEqual(LIVE_DONATION_PAGE);
		expect(await ownedSettings(pageId)).toEqual(CHANGED_SETTINGS);
	});
});

describe('the page a Publish replaces', () => {
	it('is kept for Undo only where it passes the page rule', async () => {
		const pageId = await insertPage(db, 'donation_page', LIVE_DONATION_PAGE);
		const failing = {
			...LIVE_DONATION_PAGE,
			lede: 'only a campaign has a lede'
		};
		await db
			.update(page)
			.set({ published: JSON.stringify(failing) })
			.where(eq(page.id, pageId));
		await draftAs(pageId, { ...LIVE_DONATION_PAGE, shareMessage: 'Warm coats.' });

		const outcome = await publishPage(
			db,
			{ type: 'donation_page' },
			(await stored(pageId)).updatedAt,
			{
				now: NOW
			}
		);

		expect(outcome).toEqual({ kind: 'published', undoable: false });
		expect((await stored(pageId)).lastPublished).toBeNull();
	});

	it('leaves the settings row’s fund, currency and sites as they are, as does its Undo', async () => {
		const pageId = await insertPage(db, 'donation_page', LIVE_DONATION_PAGE);
		const kept = await readForm(db, (await stored(pageId)).formId);
		await draftAs(pageId, {
			...LIVE_DONATION_PAGE,
			settings: {
				...CHANGED_SETTINGS,
				revenueAccountId: 'acct_elsewhere',
				currency: 'EUR',
				allowedOrigins: ['https://acme.org']
			}
		});
		const untouched = (row: typeof kept) => ({
			revenueAccountId: row?.revenueAccountId,
			currency: row?.currency,
			allowedOrigins: row?.allowedOrigins
		});

		await publishPage(db, { type: 'donation_page' }, (await stored(pageId)).updatedAt, {
			now: NOW
		});
		const published = await readForm(db, (await stored(pageId)).formId);
		await undoPublish(db, { type: 'donation_page' }, (await stored(pageId)).updatedAt, {
			now: NOW
		});
		const undone = await readForm(db, (await stored(pageId)).formId);

		expect(published).toMatchObject({ minMinor: CHANGED_SETTINGS.minMinor });
		expect(untouched(published)).toEqual(untouched(kept));
		expect(untouched(undone)).toEqual(untouched(kept));
	});
});

describe('a campaign’s name', () => {
	/** the name of the settings row `pageId` owns. */
	async function ownedName(pageId: string) {
		const owned = await readForm(db, (await stored(pageId)).formId);
		return owned?.name;
	}

	it('goes from the draft into the row and its settings row at Publish, where they differ', async () => {
		const pageId = await insertPage(db, 'campaign', CAMPAIGN, CAMPAIGN);
		await draftAs(pageId, { ...CAMPAIGN, name: 'Coats for Kids' });

		await publishPage(db, { type: 'campaign', id: pageId }, (await stored(pageId)).updatedAt, {
			now: NOW
		});

		const after = await stored(pageId);
		expect([after.name, await ownedName(pageId)]).toEqual(['Coats for Kids', 'Coats for Kids']);
	});

	it('reaches neither row before Publish, and goes back to the live page’s with Discard changes', async () => {
		const live = { ...CAMPAIGN, name: 'Winter coat drive' };
		const pageId = await insertPage(db, 'campaign', live, live);
		const body = new FormData();
		body.set(WHICH_FORM, 'campaign-general');
		body.set(RECORD_VERSION, String((await stored(pageId)).updatedAt.getTime()));
		body.set('name', 'Coats for Kids');
		body.set('slug', (await stored(pageId)).slug ?? '');
		body.set('story', JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] }));
		const owned = await ownedName(pageId);
		expect(await saveCampaignGeneral(db, { type: 'campaign', id: pageId }, body, 'gone')).toEqual({
			saved: 'campaign-general'
		});
		const saved = await stored(pageId);
		expect([saved.name, await ownedName(pageId)]).toEqual(['Winter coat drive', owned]);
		expect(JSON.parse(saved.draft).name).toBe('Coats for Kids');

		await discardChanges(db, { type: 'campaign', id: pageId }, saved.updatedAt);

		const after = await stored(pageId);
		expect([after.name, await ownedName(pageId)]).toEqual(['Winter coat drive', owned]);
		expect(JSON.parse(after.draft).name).toBe('Winter coat drive');
	});
});

describe('a draft Publish refuses', () => {
	it('when the page has been written since the editor was drawn, and nothing goes live', async () => {
		const pageId = await insertPage(db, 'donation_page', LIVE_DONATION_PAGE);
		await ownRow(pageId, SETTINGS, 'live');
		const drawn = await stored(pageId);
		await draftAs(pageId, { ...LIVE_DONATION_PAGE, settings: CHANGED_SETTINGS });
		const written = await stored(pageId);

		const outcome = await publishPage(db, { type: 'donation_page' }, drawn.updatedAt, { now: NOW });

		expect(outcome).toEqual({ kind: 'stale' });
		expect(await stored(pageId)).toEqual(written);
		expect(await ownedSettings(pageId)).toEqual(SETTINGS);
	});

	it('names what fails the page rule, and nothing goes live', async () => {
		const pageId = await insertPage(db, 'donation_page', LIVE_DONATION_PAGE);
		await ownRow(pageId, SETTINGS, 'live');
		const failing = {
			...LIVE_DONATION_PAGE,
			settings: CHANGED_SETTINGS,
			lede: 'only a campaign has a lede'
		};
		await draftAs(pageId, failing);
		const drawn = await stored(pageId);

		const outcome = await publishPage(db, { type: 'donation_page' }, drawn.updatedAt, { now: NOW });

		expect(outcome).toEqual({
			kind: 'refused',
			text: 'Nothing was published: the Home page has no lede; only a campaign does (at lede).'
		});
		expect(await stored(pageId)).toEqual(drawn);
		expect(await ownedSettings(pageId)).toEqual(SETTINGS);
	});

	it('names a donation setting the form rule refuses, and nothing goes live', async () => {
		const pageId = await insertPage(db, 'donation_page', LIVE_DONATION_PAGE);
		await ownRow(pageId, SETTINGS, 'live');
		await draftAs(pageId, {
			...LIVE_DONATION_PAGE,
			settings: { ...CHANGED_SETTINGS, minMinor: 60_000, suggestedAmounts: [] }
		});
		const drawn = await stored(pageId);

		const outcome = await publishPage(db, { type: 'donation_page' }, drawn.updatedAt, { now: NOW });

		expect(outcome).toEqual({
			kind: 'refused',
			text: 'Nothing was published: in Donation settings, Largest gift must be larger than smallest gift.'
		});
		expect(await stored(pageId)).toEqual(drawn);
		expect(await ownedSettings(pageId)).toEqual(SETTINGS);
	});
});

/** the end of `day` in New York, where the campaign's end was chosen. */
function endOf(day: string): number {
	const end = endOfDay({ day, timeZone: 'America/New_York', now: 0 });
	if (!end.ok) throw new Error(end.reason);
	return end.endsAt;
}

const CAMPAIGN: PageDocument = {
	...defaultCampaign(),
	name: 'Winter coat drive',
	settings: SETTINGS
};

describe('a campaign whose end date has passed', () => {
	const ended = { ...CAMPAIGN, endsAt: endOf('2026-09-27'), endsZone: 'America/New_York' };

	it('is refused, naming the date, and nothing goes live', async () => {
		const pageId = await insertPage(db, 'campaign', ended);
		const drawn = await stored(pageId);

		const outcome = await publishPage(db, { type: 'campaign', id: pageId }, drawn.updatedAt, {
			now: NOW
		});

		expect(outcome).toEqual({
			kind: 'refused',
			text: 'Nothing was published: the end date, Sep 27, 2026, has passed. Change or clear it in Settings, then publish.'
		});
		expect(await stored(pageId)).toEqual(drawn);
	});

	it.each([
		['changed', { ...ended, endsAt: endOf('2026-10-31') }],
		['cleared', CAMPAIGN]
	])('is published once the date is %s', async (_, draft) => {
		const pageId = await insertPage(db, 'campaign', ended);
		await draftAs(pageId, draft);
		const drawn = await stored(pageId);

		const outcome = await publishPage(db, { type: 'campaign', id: pageId }, drawn.updatedAt, {
			now: NOW,
			giftsGoTo: null
		});

		expect(outcome).toEqual({ kind: 'published', undoable: false });
		expect(JSON.parse((await stored(pageId)).published ?? 'null')).toEqual(draft);
	});
});

/** an active program called `name`, and its id. */
async function aProgram(name: string, archived = false): Promise<string> {
	const [made] = await db
		.insert(program)
		.values(archived ? { name, status: 'archived', archivedAt: new Date(NOW) } : { name })
		.returning({ id: program.id });
	if (!made) throw new Error('inserting the fixture program returned no row');
	return made.id;
}

describe('a campaign’s first Publish', () => {
	it('makes it live with the program chosen, which its settings row then carries', async () => {
		const pageId = await insertPage(db, 'campaign', CAMPAIGN);
		await ownRow(pageId, SETTINGS, 'draft');
		const coats = await aProgram('Winter coats');
		const drawn = await stored(pageId);

		const outcome = await publishPage(db, { type: 'campaign', id: pageId }, drawn.updatedAt, {
			now: NOW,
			giftsGoTo: coats
		});

		expect(outcome).toEqual({ kind: 'published', undoable: false });
		const after = await stored(pageId);
		const pinned = { ...SETTINGS, programMode: 'pinned', programId: coats };
		expect(after.state).toBe('live');
		expect(JSON.parse(after.published ?? 'null')).toEqual({ ...CAMPAIGN, settings: pinned });
		expect(after.draft).toBe(after.published);
		expect(after.lastPublished).toBeNull();
		const owned = await readForm(db, after.formId);
		expect(owned).toMatchObject({ status: 'live', programMode: 'pinned', programId: coats });
	});

	it('keeps the program the draft holds where none is chosen', async () => {
		const pageId = await insertPage(db, 'campaign', CAMPAIGN);
		const drawn = await stored(pageId);

		const outcome = await publishPage(db, { type: 'campaign', id: pageId }, drawn.updatedAt, {
			now: NOW,
			giftsGoTo: null
		});

		expect(outcome).toEqual({ kind: 'published', undoable: false });
		expect(await ownedSettings(pageId)).toMatchObject({ programMode: 'none', programId: null });
	});

	it('goes live on the draft’s own donation settings where nothing says where gifts go', async () => {
		const coats = await aProgram('Winter coats');
		const pinned = { ...SETTINGS, programMode: 'pinned' as const, programId: coats };
		const pageId = await insertPage(db, 'campaign', { ...CAMPAIGN, settings: pinned });
		await ownRow(pageId, SETTINGS, 'draft');
		const drawn = await stored(pageId);

		const outcome = await publishPage(db, { type: 'campaign', id: pageId }, drawn.updatedAt, {
			now: NOW
		});

		expect(outcome).toEqual({ kind: 'published', undoable: false });
		const after = await stored(pageId);
		expect(after.state).toBe('live');
		expect(await readForm(db, after.formId)).toMatchObject({
			status: 'live',
			programMode: 'pinned',
			programId: coats
		});
	});

	it('takes the retired program the draft already pins, as its confirm offers it', async () => {
		const retired = await aProgram('Summer camp', true);
		const pinned = { ...SETTINGS, programMode: 'pinned' as const, programId: retired };
		const pageId = await insertPage(db, 'campaign', { ...CAMPAIGN, settings: pinned });
		const drawn = await stored(pageId);

		const outcome = await publishPage(db, { type: 'campaign', id: pageId }, drawn.updatedAt, {
			now: NOW,
			giftsGoTo: retired
		});

		expect(outcome).toEqual({ kind: 'published', undoable: false });
		expect(await ownedSettings(pageId)).toMatchObject({
			programMode: 'pinned',
			programId: retired
		});
	});

	it('refuses a program no longer offered, and nothing goes live', async () => {
		const pageId = await insertPage(db, 'campaign', CAMPAIGN);
		const retired = await aProgram('Summer camp', true);
		const drawn = await stored(pageId);

		const outcome = await publishPage(db, { type: 'campaign', id: pageId }, drawn.updatedAt, {
			now: NOW,
			giftsGoTo: retired
		});

		expect(outcome).toEqual({
			kind: 'refused',
			text: 'Nothing was published: the program chosen for gifts is no longer offered. Choose another.'
		});
		expect(await stored(pageId)).toEqual(drawn);
	});
});

describe('where gifts go', () => {
	it.each([
		['a program', 'pick'],
		['the draft’s own', null]
	] as const)(
		'is refused as %s on a page already published, and nothing moves',
		async (_, pick) => {
			const pageId = await insertPage(db, 'campaign', CAMPAIGN, CAMPAIGN);
			const coats = await aProgram('Winter coats');
			const drawn = await stored(pageId);

			const outcome = await publishPage(db, { type: 'campaign', id: pageId }, drawn.updatedAt, {
				now: NOW,
				giftsGoTo: pick === null ? null : coats
			});

			expect(outcome).toEqual({
				kind: 'refused',
				text: 'Nothing was published: where gifts go is set when a campaign is first published. Change it under Settings on this page, then publish again.',
				at: 'gifts_go_to'
			});
			expect(await stored(pageId)).toEqual(drawn);
		}
	);
});

describe('an ended campaign published again', () => {
	/** a campaign published live at its own address, then ended. */
	async function endedCampaign(): Promise<string> {
		const pageId = await insertPage(db, 'campaign', CAMPAIGN, CAMPAIGN);
		await db.update(page).set({ slug: 'winter-coat-drive' }).where(eq(page.id, pageId));
		await ownRow(pageId, SETTINGS, 'live');
		await endAsItStands(db, pageId);
		return pageId;
	}

	it('is live again at its address, taking gifts through its settings row, with nothing to undo', async () => {
		const pageId = await endedCampaign();
		const drawn = await stored(pageId);

		const outcome = await publishPage(db, { type: 'campaign', id: pageId }, drawn.updatedAt, {
			now: NOW
		});

		expect(outcome).toEqual({ kind: 'published', undoable: false });
		const after = await stored(pageId);
		expect(after).toMatchObject({ state: 'live', slug: 'winter-coat-drive', lastPublished: null });
		expect(await readForm(db, after.formId)).toMatchObject({ status: 'live' });
	});

	it('is live again with nothing to undo where it ended by its end date, as where End ended it', async () => {
		const endedOn = { ...CAMPAIGN, endsAt: endOf('2026-09-27'), endsZone: 'America/New_York' };
		const later = { ...endedOn, endsAt: endOf('2026-10-31') };
		const pageId = await insertPage(db, 'campaign', later, endedOn);
		await ownRow(pageId, SETTINGS, 'live');
		const drawn = await stored(pageId);

		const outcome = await publishPage(db, { type: 'campaign', id: pageId }, drawn.updatedAt, {
			now: NOW
		});

		expect(outcome).toEqual({ kind: 'published', undoable: false });
		expect(await stored(pageId)).toMatchObject({ state: 'live', lastPublished: null });
	});

	it('takes the next free address where its own was taken meanwhile', async () => {
		const pageId = await endedCampaign();
		const taker = await insertPage(db, 'campaign');
		await db.batch([
			db.update(page).set({ slug: null }).where(eq(page.id, pageId)),
			db.update(page).set({ slug: 'winter-coat-drive' }).where(eq(page.id, taker))
		]);
		const drawn = await stored(pageId);

		const outcome = await publishPage(db, { type: 'campaign', id: pageId }, drawn.updatedAt, {
			now: NOW
		});

		expect(outcome).toEqual({ kind: 'published', undoable: false });
		expect(await stored(pageId)).toMatchObject({ state: 'live', slug: 'winter-coat-drive-2' });
		expect((await stored(taker)).slug).toBe('winter-coat-drive');
	});
});

describe('Undo', () => {
	it('puts back the page a republish replaced, and its donation settings', async () => {
		const pageId = await insertPage(db, 'donation_page', LIVE_DONATION_PAGE);
		await ownRow(pageId, SETTINGS, 'live');
		const republished = {
			...LIVE_DONATION_PAGE,
			shareMessage: 'Warm coats.',
			settings: CHANGED_SETTINGS
		};
		await draftAs(pageId, republished);
		await publishPage(db, { type: 'donation_page' }, (await stored(pageId)).updatedAt, {
			now: NOW
		});
		const drawn = await stored(pageId);

		const outcome = await undoPublish(db, { type: 'donation_page' }, drawn.updatedAt, { now: NOW });

		expect(outcome).toEqual({ kind: 'undone' });
		const after = await stored(pageId);
		expect(JSON.parse(after.published ?? 'null')).toEqual(LIVE_DONATION_PAGE);
		expect(JSON.parse(after.lastPublished ?? 'null')).toEqual(republished);
		expect(await ownedSettings(pageId)).toEqual(SETTINGS);
	});

	it('puts back the Donation page as it was before the operator chose, its program following the active ones', async () => {
		const made = await ensureDonationPage(db);
		const opening = await ownedSettings(made.id);
		await draftAs(made.id, { ...defaultDonationPage(), settings: CHANGED_SETTINGS });
		await publishPage(db, { type: 'donation_page' }, (await stored(made.id)).updatedAt, {
			now: NOW
		});
		await aProgram('Food bank');
		await aProgram('Winter coats');

		const outcome = await undoPublish(
			db,
			{ type: 'donation_page' },
			(await stored(made.id)).updatedAt,
			{
				now: NOW
			}
		);

		expect(outcome).toEqual({ kind: 'undone' });
		expect(JSON.parse((await stored(made.id)).published ?? 'null')).toEqual(defaultDonationPage());
		expect(await ownedSettings(made.id)).toEqual({ ...opening, programMode: 'choice' });
	});

	it('is refused when the page has been written since the editor was drawn, and nothing moves', async () => {
		const pageId = await insertPage(db, 'donation_page', LIVE_DONATION_PAGE);
		await ownRow(pageId, SETTINGS, 'live');
		await draftAs(pageId, { ...LIVE_DONATION_PAGE, settings: CHANGED_SETTINGS });
		await publishPage(db, { type: 'donation_page' }, (await stored(pageId)).updatedAt, {
			now: NOW
		});
		const drawn = await stored(pageId);
		await draftAs(pageId, { ...LIVE_DONATION_PAGE, shareMessage: 'Warm coats.' });
		const written = await stored(pageId);

		const outcome = await undoPublish(db, { type: 'donation_page' }, drawn.updatedAt, { now: NOW });

		expect(outcome).toEqual({ kind: 'stale' });
		expect(await stored(pageId)).toEqual(written);
		expect(await ownedSettings(pageId)).toEqual(CHANGED_SETTINGS);
	});

	it('is refused where it would pin gifts to a program since retired, naming it', async () => {
		const pageId = await insertPage(db, 'donation_page', LIVE_DONATION_PAGE);
		const coats = await aProgram('Winter coats');
		const pinned = { ...SETTINGS, programMode: 'pinned' as const, programId: coats };
		for (const settings of [pinned, SETTINGS]) {
			await draftAs(pageId, { ...LIVE_DONATION_PAGE, settings });
			await publishPage(db, { type: 'donation_page' }, (await stored(pageId)).updatedAt, {
				now: NOW
			});
		}
		await db
			.update(program)
			.set({ status: 'archived', archivedAt: new Date(NOW) })
			.where(eq(program.id, coats));
		const drawn = await stored(pageId);

		const outcome = await undoPublish(db, { type: 'donation_page' }, drawn.updatedAt, { now: NOW });

		expect(outcome).toEqual({
			kind: 'refused',
			text: 'Nothing was restored: the previous version gave its gifts to Winter coats, which is no longer offered.'
		});
		expect(await stored(pageId)).toEqual(drawn);
		expect(await ownedSettings(pageId)).toEqual(SETTINGS);
	});

	it('is refused where the page it would put back has ended since, naming the date', async () => {
		const endingFirst = {
			...CAMPAIGN,
			endsAt: endOf('2026-10-01'),
			endsZone: 'America/New_York'
		};
		const pageId = await insertPage(db, 'campaign', endingFirst, endingFirst);
		await draftAs(pageId, { ...endingFirst, endsAt: endOf('2026-12-31') });
		await publishPage(db, { type: 'campaign', id: pageId }, (await stored(pageId)).updatedAt, {
			now: NOW
		});
		const drawn = await stored(pageId);

		const outcome = await undoPublish(db, { type: 'campaign', id: pageId }, drawn.updatedAt, {
			now: Date.parse('2026-10-02T12:00:00Z')
		});

		expect(outcome).toEqual({
			kind: 'refused',
			text: 'Nothing was restored: the previous version ended on Oct 1, 2026, which has passed.'
		});
		expect(await stored(pageId)).toEqual(drawn);
	});

	it('is refused where nothing was replaced, and nothing moves', async () => {
		const pageId = await insertPage(db, 'campaign', CAMPAIGN);
		await publishPage(db, { type: 'campaign', id: pageId }, (await stored(pageId)).updatedAt, {
			now: NOW,
			giftsGoTo: null
		});
		const drawn = await stored(pageId);

		const outcome = await undoPublish(db, { type: 'campaign', id: pageId }, drawn.updatedAt, {
			now: NOW
		});

		expect(outcome).toEqual({ kind: 'nothing' });
		expect(await stored(pageId)).toEqual(drawn);
	});

	it('answers a press on a page published once by saying there is no earlier version', async () => {
		const pageId = await insertPage(db, 'campaign', CAMPAIGN, CAMPAIGN);
		const body = new FormData();
		body.set(WHICH_FORM, UNDO_FORM_ID);
		body.set(RECORD_VERSION, String((await stored(pageId)).updatedAt.getTime()));

		const answer = await answerPublishPress(db, { type: 'campaign', id: pageId }, body, 'gone');

		expect(JSON.stringify(answer)).toContain(
			'Nothing was restored: no earlier version of this page was published.'
		);
	});
});

describe('Discard changes', () => {
	it('returns the draft to the live page', async () => {
		const pageId = await insertPage(db, 'donation_page', LIVE_DONATION_PAGE);
		await draftAs(pageId, { ...LIVE_DONATION_PAGE, shareMessage: 'Warm coats.' });
		const drawn = await stored(pageId);

		const outcome = await discardChanges(db, { type: 'donation_page' }, drawn.updatedAt);

		expect(outcome).toEqual({ kind: 'discarded' });
		const after = await stored(pageId);
		expect(after.draft).toBe(drawn.published);
		expect(after.published).toBe(drawn.published);
	});

	it('is refused when the page has been written since the editor was drawn, and nothing moves', async () => {
		const pageId = await insertPage(db, 'donation_page', LIVE_DONATION_PAGE);
		const drawn = await stored(pageId);
		await draftAs(pageId, { ...LIVE_DONATION_PAGE, shareMessage: 'Warm coats.' });
		const written = await stored(pageId);

		const outcome = await discardChanges(db, { type: 'donation_page' }, drawn.updatedAt);

		expect(outcome).toEqual({ kind: 'stale' });
		expect(await stored(pageId)).toEqual(written);
	});

	it('is refused on a campaign never published, which has no live page to return to', async () => {
		const pageId = await insertPage(db, 'campaign', CAMPAIGN);
		const drawn = await stored(pageId);

		const outcome = await discardChanges(db, { type: 'campaign', id: pageId }, drawn.updatedAt);

		expect(outcome).toEqual({ kind: 'nothing' });
		expect(await stored(pageId)).toEqual(drawn);
	});
});

describe('a photo the presses let go of', () => {
	const upload = () =>
		createImage(
			db,
			{ kind: 'photo', contentType: 'image/webp', width: 4, height: 3, alt: null },
			new Uint8Array([1, 2, 3])
		);
	const target = (pageId: string) => ({ type: 'campaign', id: pageId }) as const;
	const publish = async (pageId: string) =>
		publishPage(db, target(pageId), (await stored(pageId)).updatedAt, { now: NOW });

	it('is kept by Publish while the page kept for Undo places it, and freed by the Publish after', async () => {
		const first = await upload();
		const second = await upload();
		const pageId = await insertPage(db, 'campaign', heroShowing(second), heroShowing(first));

		expect(await publish(pageId)).toEqual({ kind: 'published', undoable: true });
		expect(await imageStored(db, first)).toEqual({ row: true, bytes: true });

		await draftAs(pageId, heroShowing(await upload()));
		expect(await publish(pageId)).toEqual({ kind: 'published', undoable: true });
		expect(await imageStored(db, first)).toEqual({ row: false, bytes: false });
		expect(await imageStored(db, second)).toEqual({ row: true, bytes: true });
	});

	it('is freed by Discard changes where only the draft placed it', async () => {
		const live = await upload();
		const drafted = await upload();
		const pageId = await insertPage(db, 'campaign', heroShowing(drafted), heroShowing(live));

		const outcome = await discardChanges(db, target(pageId), (await stored(pageId)).updatedAt);

		expect(outcome).toEqual({ kind: 'discarded' });
		expect(await imageStored(db, drafted)).toEqual({ row: false, bytes: false });
		expect(await imageStored(db, live)).toEqual({ row: true, bytes: true });
	});

	it('is never one Undo lets go of, since it swaps the two pages the row keeps', async () => {
		const first = await upload();
		const second = await upload();
		const pageId = await insertPage(db, 'campaign', heroShowing(second), heroShowing(first));
		await publish(pageId);

		const outcome = await undoPublish(db, target(pageId), (await stored(pageId)).updatedAt, {
			now: NOW
		});

		expect(outcome).toEqual({ kind: 'undone' });
		expect(await imageStored(db, first)).toEqual({ row: true, bytes: true });
		expect(await imageStored(db, second)).toEqual({ row: true, bytes: true });
	});
});

describe('Unpublish', () => {
	/** a campaign live at its own address, taking gifts through its settings row. */
	async function liveCampaign(extra: Partial<PageDocument> = {}): Promise<string> {
		const pageId = await insertPage(
			db,
			'campaign',
			{ ...CAMPAIGN, ...extra },
			{ ...CAMPAIGN, ...extra }
		);
		await db.update(page).set({ slug: 'winter-coat-drive' }).where(eq(page.id, pageId));
		await ownRow(pageId, SETTINGS, 'live');
		return pageId;
	}

	async function pressed(
		pageId: string,
		form: string,
		target: 'campaign' | 'donation_page' = 'campaign'
	) {
		const body = new FormData();
		body.set(WHICH_FORM, form);
		body.set(RECORD_VERSION, String((await stored(pageId)).updatedAt.getTime()));
		return answerPublishPress(
			db,
			target === 'campaign' ? { type: 'campaign', id: pageId } : { type: 'donation_page' },
			body,
			'gone'
		);
	}

	it('takes the address down and the settings row out of service, and Publish puts both back', async () => {
		const pageId = await liveCampaign();

		expect(await pressed(pageId, UNPUBLISH_FORM_ID)).toEqual({ unpublished: true });
		const down = await stored(pageId);
		expect(down).toMatchObject({ state: 'unpublished', slug: 'winter-coat-drive' });
		expect(down.published).not.toBeNull();
		expect(await readServedCampaign(db, 'winter-coat-drive', NOW)).toBeNull();
		expect((await readForm(db, down.formId))?.status).toBe('draft');

		expect(await pressed(pageId, PUBLISH_FORM_ID)).toMatchObject({ published: true });
		expect((await stored(pageId)).state).toBe('live');
		expect((await readServedCampaign(db, 'winter-coat-drive', Date.now()))?.state).toBe('live');
		expect((await readForm(db, down.formId))?.status).toBe('live');
	});

	it('is refused on a campaign past its published end, which has ended rather than gone down', async () => {
		const ended = endOfDay({ day: '2026-09-01', timeZone: 'UTC', now: Number.NEGATIVE_INFINITY });
		if (!ended.ok) throw new Error(ended.reason);
		const pageId = await liveCampaign({ endsAt: ended.endsAt, endsZone: 'UTC' });

		const answer = (await pressed(pageId, UNPUBLISH_FORM_ID)) as { init: { status: number } };

		expect(answer.init.status).toBe(409);
		expect((await stored(pageId)).state).toBe('live');
	});

	it('is refused on a campaign never published, and on the Donation page', async () => {
		const draftOnly = await insertPage(db, 'campaign', CAMPAIGN);
		const donationPage = await insertPage(db, 'donation_page', LIVE_DONATION_PAGE);

		const never = (await pressed(draftOnly, UNPUBLISH_FORM_ID)) as { init: { status: number } };
		const donation = (await pressed(donationPage, UNPUBLISH_FORM_ID, 'donation_page')) as {
			init: { status: number };
		};

		expect([never.init.status, donation.init.status]).toEqual([409, 400]);
		expect((await stored(draftOnly)).state).toBe('never_published');
		expect((await stored(donationPage)).state).toBe('live');
	});

	it('lets End end an unpublished campaign, which gives its address up rather than answering there', async () => {
		const pageId = await liveCampaign();
		await pressed(pageId, UNPUBLISH_FORM_ID);

		expect(await endCampaign(db, pageId, (await stored(pageId)).updatedAt)).toBe(true);
		const ended = await stored(pageId);
		expect([ended.state, ended.slug]).toEqual(['ended', null]);
		expect(await readServedCampaign(db, 'winter-coat-drive', NOW)).toBeNull();
	});

	it('keeps a live campaign’s address when End ends it', async () => {
		const pageId = await liveCampaign();

		expect(await endCampaign(db, pageId, (await stored(pageId)).updatedAt)).toBe(true);
		expect((await readServedCampaign(db, 'winter-coat-drive', NOW))?.state).toBe('ended');
	});
});
