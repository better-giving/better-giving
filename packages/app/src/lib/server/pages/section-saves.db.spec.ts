import { beforeAll, describe, expect, it } from 'vitest';
import { RECORD_VERSION, WHICH_FORM } from '../../forms/definition';
import { type Page, parsePage } from '../../page/catalog';
import { defaultCampaign } from '../../page/defaults';
import { endDayOf } from '../../page/end-date';
import {
	type CampaignEditFormId,
	type DonationPageEditFormId,
	EDIT_FORMS,
	type EditFormId
} from '../../page/edit-forms';
import { createDb, type Db } from '../db/client';
import { eq, inArray } from 'drizzle-orm';
import { page, program } from '../db/schema';
import { readForm } from '../forms/queries';
import { createImage, stored as imageStored } from '../images/image.testing';
import { endAsItStands, heroShowing, insertPage } from './page-row.testing';
import { setPublished } from './published';
import { readPage } from './queries';
import { saveCampaignSection, saveDonationPageSection } from './section-saves';
import { client } from '$lib/server/db/database.testing';

// a db spec because every card's Save reads the page and writes it back against the version
// the editor was drawn at. the campaign's cards unless a test says the Donation page.

let db: Db;

beforeAll(() => {
	db = createDb(client);
});

const GONE = 'no campaign has that id';

/** the page as stored: its row, what donors read, and the settings row gifts are charged against. */
async function stored(pageId: string) {
	const row = await readPage(db, pageId);
	if (row === null) throw new Error('the page is gone');
	const content = parsePage(row.type, JSON.parse(row.content));
	if (!content.ok) throw new Error(content.message);
	const owned = await readForm(db, row.formId);
	if (owned === null) throw new Error('the settings row is gone');
	return { row, content: content.page, owned };
}

async function press(
	pageId: string,
	form: EditFormId,
	fields: [string, string][],
	version?: number
) {
	const { row } = await stored(pageId);
	const body = new FormData();
	body.set(WHICH_FORM, form);
	body.set(RECORD_VERSION, String(version ?? row.updatedAt.getTime()));
	for (const [name, value] of fields) body.append(name, value);
	return row.type === 'campaign'
		? saveCampaignSection(
				db,
				{ type: 'campaign', id: pageId },
				form as CampaignEditFormId,
				body,
				GONE
			)
		: saveDonationPageSection(
				db,
				{ type: 'donation_page' },
				form as DonationPageEditFormId,
				body,
				GONE
			);
}

function withPage(extra: Partial<Page>): Page {
	return { ...defaultCampaign(), ...extra };
}

/** a rejection as the editor reads it: the status, the messages by box, and the boxes sent back. */
function refusal(answer: unknown) {
	const { data, init } = answer as {
		data: { form: { id: string; result: { error: unknown; initialValue: unknown } } };
		init: { status: number };
	};
	return {
		status: init.status,
		form: data.form.id,
		error: data.form.result.error,
		typed: data.form.result.initialValue
	};
}

const GOAL_BOXES = (
	amounts: [string, string][],
	goal: [string, string] = ['none', '']
): [string, string][] => [
	['goal_mode', goal[0]],
	['goal_amount', goal[1]],
	...amounts.flatMap(([amount, label], at): [string, string][] => [
		[`amount[${at}]`, amount],
		[`amount_label[${at}]`, label]
	])
];

describe('Goal and amounts', () => {
	it('writes the goal, the amounts and their labels to the page', async () => {
		const pageId = await insertPage(db, 'campaign', withPage({}), { published: true });

		const answer = await press(
			pageId,
			EDIT_FORMS.campaignGoal,
			GOAL_BOXES(
				[
					['25', 'A coat'],
					['100', '']
				],
				['fixed', '15,000']
			)
		);

		expect(answer).toEqual({ saved: 'campaign-goal' });
		const { content, owned } = await stored(pageId);
		expect(content.goalMinor).toBe(1_500_000);
		expect(owned.suggestedAmounts).toEqual([2500, 10_000]);
		expect(content.amountLabels).toEqual([{ amountMinor: 2500, label: 'A coat' }]);
	});

	it('refuses a fifth amount under the list, and writes nothing', async () => {
		const pageId = await insertPage(db, 'campaign');

		const answer = await press(
			pageId,
			EDIT_FORMS.campaignGoal,
			GOAL_BOXES([
				['10', ''],
				['20', ''],
				['30', ''],
				['40', ''],
				['50', '']
			])
		);

		expect(refusal(answer)).toMatchObject({ status: 400, error: { amount: ['at most 4'] } });
		expect((await stored(pageId)).owned.suggestedAmounts).toEqual([2500, 5000]);
	});

	it('refuses a label over 40 characters under its own box', async () => {
		const pageId = await insertPage(db, 'campaign');

		const answer = await press(
			pageId,
			EDIT_FORMS.campaignGoal,
			GOAL_BOXES([
				['25', 'fine'],
				['50', 'x'.repeat(41)]
			])
		);

		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { 'amount_label[1]': ['at most 40 characters'] }
		});
	});

	it('drops the label beside an amount taken out', async () => {
		const pageId = await insertPage(db, 'campaign');

		await press(
			pageId,
			EDIT_FORMS.campaignGoal,
			GOAL_BOXES([
				['25', 'A coat'],
				['', 'Two coats']
			])
		);

		const { content, owned } = await stored(pageId);
		expect(owned.suggestedAmounts).toEqual([2500]);
		expect(content.amountLabels).toEqual([{ amountMinor: 2500, label: 'A coat' }]);
	});

	it('holds each amount to the smallest and largest gift the campaign takes', async () => {
		const pageId = await insertPage(db, 'campaign');

		const answer = await press(pageId, EDIT_FORMS.campaignGoal, GOAL_BOXES([['2', '']]));

		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { 'amount[0]': [expect.stringContaining('$5')] }
		});
	});

	it('clears the goal on No goal', async () => {
		const pageId = await insertPage(db, 'campaign', withPage({ goalMinor: 500_000 }));

		await press(pageId, EDIT_FORMS.campaignGoal, GOAL_BOXES([['25', '']], ['none', '']));

		expect((await stored(pageId)).content.goalMinor).toBeUndefined();
	});

	it('refuses a fixed goal with no amount under its box', async () => {
		const pageId = await insertPage(db, 'campaign');

		const answer = await press(pageId, EDIT_FORMS.campaignGoal, GOAL_BOXES([], ['fixed', '']));

		expect(refusal(answer)).toMatchObject({ status: 400, error: { goal_amount: ['required'] } });
	});

	it.each(['0', '-500', '12.345', 'lots', '1e15'])(
		'refuses the fixed goal %j under its box, and writes nothing',
		async (goal) => {
			const pageId = await insertPage(db, 'campaign', withPage({ goalMinor: 500_000 }));

			const answer = await press(
				pageId,
				EDIT_FORMS.campaignGoal,
				GOAL_BOXES([['25', '']], ['fixed', goal])
			);

			expect(refusal(answer)).toMatchObject({
				status: 400,
				error: { goal_amount: [expect.any(String)] }
			});
			expect((await stored(pageId)).content.goalMinor).toBe(500_000);
		}
	);

	it('refuses a press drawn before another save, and writes nothing', async () => {
		const pageId = await insertPage(db, 'campaign');
		const drawn = (await stored(pageId)).row.updatedAt.getTime();
		await press(pageId, EDIT_FORMS.campaignGoal, GOAL_BOXES([['30', '']]));

		const answer = await press(pageId, EDIT_FORMS.campaignGoal, GOAL_BOXES([['40', '']]), drawn);

		expect(refusal(answer)).toMatchObject({ status: 409, form: 'campaign-goal' });
		expect((await stored(pageId)).owned.suggestedAmounts).toEqual([3000]);
	});
});

/** an active program called `name`, and its id. */
async function aProgram(name: string): Promise<string> {
	const [made] = await db.insert(program).values({ name }).returning({ id: program.id });
	if (!made) throw new Error('inserting the fixture program returned no row');
	return made.id;
}

const SETTINGS_BOXES = (over: Record<string, string> = {}): [string, string][] =>
	Object.entries({
		program_mode: 'none',
		program_id: '',
		min_minor: '5',
		max_minor: '1,000',
		benefit_description: '',
		benefit_value_minor: '',
		share_message: '',
		end_date: '',
		time_zone: '',
		...over
	});

describe('Settings', () => {
	it('writes the program, the bounds, the switches, the share message and the end date to the page', async () => {
		const pageId = await insertPage(db, 'campaign', withPage({}), { published: true });
		const coats = await aProgram('Winter coats');

		const answer = await press(pageId, EDIT_FORMS.campaignSettings, [
			...SETTINGS_BOXES({
				program_mode: 'pinned',
				program_id: coats,
				min_minor: '10',
				max_minor: '2,000',
				benefit_description: 'two gala tickets',
				benefit_value_minor: '10',
				share_message: 'Keep a child warm',
				end_date: '2099-12-31',
				time_zone: 'America/New_York'
			}),
			['open_on_monthly', 'on']
		]);

		expect(answer).toEqual({ saved: 'campaign-settings' });
		const { content, owned } = await stored(pageId);
		expect(owned).toMatchObject({
			programMode: 'pinned',
			programId: coats,
			minMinor: 1000,
			maxMinor: 200_000,
			suggestedAmounts: [2500, 5000],
			benefitDescription: 'two gala tickets',
			benefitValueMinor: 1000
		});
		expect(content.switches).toEqual({ openOnMonthly: true, dedicationOn: false });
		expect(content.shareMessage).toBe('Keep a child warm');
		expect(content.endsZone).toBe('America/New_York');
		expect(content.endsAt).toBeGreaterThan(Date.parse('2099-12-31T00:00:00Z'));
	});

	it('clears the end date and the share message when their boxes are blank', async () => {
		const pageId = await insertPage(
			db,
			'campaign',
			withPage({ shareMessage: 'Old', endsAt: Date.parse('2099-01-01'), endsZone: 'UTC' })
		);

		await press(pageId, EDIT_FORMS.campaignSettings, SETTINGS_BOXES());

		const { content } = await stored(pageId);
		expect([content.shareMessage, content.endsAt, content.endsZone]).toEqual([
			undefined,
			undefined,
			undefined
		]);
	});

	it('refuses a smallest gift above an amount the campaign suggests, naming where those are', async () => {
		const pageId = await insertPage(db, 'campaign');

		const answer = await press(
			pageId,
			EDIT_FORMS.campaignSettings,
			SETTINGS_BOXES({ min_minor: '30' })
		);

		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { '': [expect.stringContaining('Goal and amounts')] }
		});
		expect((await stored(pageId)).owned.minMinor).toBe(500);
	});

	it('refuses a smallest gift below what the donor gets back, under the smallest gift', async () => {
		const pageId = await insertPage(db, 'campaign');

		const answer = await press(
			pageId,
			EDIT_FORMS.campaignSettings,
			SETTINGS_BOXES({ benefit_description: 'two gala tickets', benefit_value_minor: '50' })
		);

		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { min_minor: ['must be at least fair market value of $50'] }
		});
		expect((await stored(pageId)).owned.benefitDescription).toBeNull();
	});

	it('refuses a program no longer offered under the program box', async () => {
		const pageId = await insertPage(db, 'campaign');

		const answer = await press(
			pageId,
			EDIT_FORMS.campaignSettings,
			SETTINGS_BOXES({ program_mode: 'pinned', program_id: crypto.randomUUID() })
		);

		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { program_id: ['Choose an active program.'] }
		});
	});

	it('keeps the end a campaign has come to, where its day is sent back unchanged', async () => {
		const pageId = await insertPage(db, 'campaign', withPage({}), { published: true });
		await endAsItStands(db, pageId);
		const ended = (await stored(pageId)).content;

		const answer = await press(
			pageId,
			EDIT_FORMS.campaignSettings,
			SETTINGS_BOXES({
				end_date: endDayOf(ended) ?? '',
				time_zone: 'Asia/Tokyo',
				share_message: 'Thank you'
			})
		);

		expect(answer).toEqual({ saved: 'campaign-settings' });
		const { content } = await stored(pageId);
		expect(content.shareMessage).toBe('Thank you');
		expect([content.endsAt, content.endsZone]).toEqual([ended.endsAt, ended.endsZone]);
	});

	it('keeps a program retired since it was chosen, and takes no other retired one', async () => {
		const [held, other] = [await aProgram('Summer camp'), await aProgram('Ski trip')];
		const pageId = await insertPage(db, 'campaign', withPage({}), {
			settings: { programMode: 'pinned', programId: held }
		});
		await db
			.update(program)
			.set({ status: 'archived', archivedAt: new Date() })
			.where(inArray(program.id, [held, other]));
		const pin = (programId: string) =>
			press(
				pageId,
				EDIT_FORMS.campaignSettings,
				SETTINGS_BOXES({ program_mode: 'pinned', program_id: programId })
			);

		expect(refusal(await pin(other))).toMatchObject({
			status: 400,
			error: { program_id: ['Choose an active program.'] }
		});
		expect(await pin(held)).toEqual({ saved: 'campaign-settings' });
		expect((await stored(pageId)).owned.programId).toBe(held);
	});

	it('refuses an end date already over under its box', async () => {
		const pageId = await insertPage(db, 'campaign');

		const answer = await press(
			pageId,
			EDIT_FORMS.campaignSettings,
			SETTINGS_BOXES({ end_date: '2001-01-01', time_zone: 'UTC' })
		);

		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { end_date: ['today or later; Jan 1, 2001 is already over'] }
		});
	});
});

const upload = () =>
	createImage(
		db,
		{ kind: 'photo', contentType: 'image/webp', width: 4, height: 3, alt: null },
		new Uint8Array([1, 2, 3])
	);

describe('Media', () => {
	it('places the banner by its upload’s id', async () => {
		const pageId = await insertPage(db, 'campaign', withPage({}), { published: true });
		const banner = await upload();

		const answer = await press(pageId, EDIT_FORMS.campaignMedia, [['hero_image_id', banner]]);

		expect(answer).toEqual({ saved: 'campaign-media' });
		expect((await stored(pageId)).content.hero).toEqual({ imageId: banner, alt: null });
	});

	it('keeps a kept banner’s description, and a blank box takes the banner off and frees it', async () => {
		const banner = await upload();
		const pageId = await insertPage(
			db,
			'campaign',
			withPage({ hero: { imageId: banner, alt: 'Coats on a rail' } })
		);

		await press(pageId, EDIT_FORMS.campaignMedia, [['hero_image_id', banner]]);
		expect((await stored(pageId)).content.hero).toEqual({
			imageId: banner,
			alt: 'Coats on a rail'
		});

		await press(pageId, EDIT_FORMS.campaignMedia, [['hero_image_id', '']]);
		expect((await stored(pageId)).content.hero).toBeUndefined();
		expect(await imageStored(db, banner)).toEqual({ row: false, bytes: false });
	});

	it('frees the banner it replaces, and keeps one another page still places', async () => {
		const [alone, shared] = [await upload(), await upload()];
		await insertPage(db, 'campaign', heroShowing(shared), { published: true });
		const [first, second] = [
			await insertPage(db, 'campaign', heroShowing(alone), { published: true }),
			await insertPage(db, 'campaign', heroShowing(shared), { published: true })
		];

		await press(first, EDIT_FORMS.campaignMedia, [['hero_image_id', await upload()]]);
		await press(second, EDIT_FORMS.campaignMedia, [['hero_image_id', await upload()]]);

		expect(await imageStored(db, alone)).toEqual({ row: false, bytes: false });
		expect(await imageStored(db, shared)).toEqual({ row: true, bytes: true });
	});

	it('refuses an id no stored photo has, under its box', async () => {
		const pageId = await insertPage(db, 'campaign');
		const missing = crypto.randomUUID();

		const answer = await press(pageId, EDIT_FORMS.campaignMedia, [['hero_image_id', missing]]);

		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { hero_image_id: ['That banner is no longer stored. Choose it again.'] }
		});
	});
});

const story = (text: string) =>
	JSON.stringify({
		type: 'doc',
		content: [{ type: 'paragraph', content: [{ type: 'text', text }] }]
	});

const GENERAL = (
	over: { name?: string; slug?: string; story?: string } = {}
): [string, string][] => [
	['name', over.name ?? 'Winter coat drive'],
	['slug', over.slug ?? ''],
	['story', over.story ?? story('Every child warm by December.')]
];

/** General's boxes as the card draws them over `pageId`, with `over` typed in. */
async function general(pageId: string, over: Parameters<typeof GENERAL>[0] = {}) {
	const { row } = await stored(pageId);
	return GENERAL({ slug: row.slug ?? '', ...over });
}

let slugs = 0;
/** a link no other test's campaign holds, since the file shares one database. */
const fresh = (base: string) => `${base}-${(slugs += 1)}`;

async function slugged(pageId: string, slug: string) {
	await db.update(page).set({ slug }).where(eq(page.id, pageId));
}

describe('General', () => {
	it('writes the name, the link and the description at once, the name reaching its settings row', async () => {
		const pageId = await insertPage(db, 'campaign');
		const [from, to] = [fresh('coats'), fresh('spring-coats')];
		await slugged(pageId, from);

		const answer = await press(
			pageId,
			EDIT_FORMS.campaignGeneral,
			await general(pageId, {
				name: 'Spring coat drive',
				slug: to,
				story: story('Warm by May.')
			})
		);

		expect(answer).toEqual({ saved: 'campaign-general' });
		const { row, content, owned } = await stored(pageId);
		expect(row).toMatchObject({ name: 'Spring coat drive', slug: to });
		expect(owned.name).toBe('Spring coat drive');
		expect(content.story).toEqual(JSON.parse(story('Warm by May.')));
	});

	it.each([
		['a published campaign’s', true],
		['an unpublished campaign’s that donors have had', false]
	])('asks before moving %s link, and writes nothing until answered yes', async (_, published) => {
		const pageId = await insertPage(db, 'campaign', withPage({}), { published: true });
		const [from, to] = [fresh('coats'), fresh('warm-coats')];
		await slugged(pageId, from);
		await setPublished(db, pageId, 'current', published);
		const fields = await general(pageId, { name: 'Renamed', slug: to });
		const before = await stored(pageId);

		const asked = await press(pageId, EDIT_FORMS.campaignGeneral, fields);

		expect(asked).toEqual({ ask: { kind: 'move', from: `/${from}`, to: `/${to}` } });
		expect(await stored(pageId)).toEqual(before);

		const answered = await press(pageId, EDIT_FORMS.campaignGeneral, [...fields, ['move', 'on']]);

		expect(answered).toEqual({ saved: 'campaign-general' });
		expect((await stored(pageId)).row).toMatchObject({ slug: to, name: 'Renamed' });
	});

	it.each([
		['published', true],
		['unpublished', false]
	])(
		'asks before taking an ended, %s campaign’s link, which that one then gives up',
		async (_, published) => {
			const holder = await insertPage(db, 'campaign', withPage({}), { published: true });
			const held = fresh('coats');
			await slugged(holder, held);
			await setPublished(db, holder, 'current', published);
			await endAsItStands(db, holder);
			const pageId = await insertPage(db, 'campaign');
			const fields = await general(pageId, { slug: held });

			expect(await press(pageId, EDIT_FORMS.campaignGeneral, fields)).toEqual({
				ask: { kind: 'takeover', holder: 'Winter coat drive', to: `/${held}` }
			});
			expect((await stored(holder)).row.slug).toBe(held);

			expect(
				await press(pageId, EDIT_FORMS.campaignGeneral, [...fields, ['takeover', 'on']])
			).toEqual({ saved: 'campaign-general' });
			expect((await stored(pageId)).row.slug).toBe(held);
			expect((await stored(holder)).row).toMatchObject({ slug: null, published });
		}
	);

	it('refuses a link another campaign holds, an unpublished one included, naming it', async () => {
		const holder = await insertPage(db, 'campaign', withPage({}), { published: true });
		const held = fresh('coats');
		await slugged(holder, held);
		await db.update(page).set({ published: false, name: 'Coats' }).where(eq(page.id, holder));
		const pageId = await insertPage(db, 'campaign');

		const answer = await press(
			pageId,
			EDIT_FORMS.campaignGeneral,
			await general(pageId, { slug: held })
		);

		expect(refusal(answer)).toMatchObject({ status: 409, error: { slug: ['taken by Coats'] } });
	});

	it.each([
		['donate', 'taken by the Home page'],
		['Coats!', 'lowercase letters, numbers and single hyphens between words, not “!”'],
		['', 'required']
	])('refuses the link %j under its box', async (slug, said) => {
		const pageId = await insertPage(db, 'campaign');

		const answer = await press(pageId, EDIT_FORMS.campaignGeneral, await general(pageId, { slug }));

		expect(refusal(answer)).toMatchObject({ status: 400, error: { slug: [said] } });
	});

	it('refuses a description over 3,000 characters under its box, and renames nothing', async () => {
		const pageId = await insertPage(db, 'campaign');

		const answer = await press(
			pageId,
			EDIT_FORMS.campaignGeneral,
			await general(pageId, { name: 'Renamed', story: story('x'.repeat(3001)) })
		);

		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { story: ['at most 3,000 characters'] }
		});
		expect((await stored(pageId)).row.name).toBe('Winter coat drive');
	});

	it('refuses a press drawn before another save, and renames nothing', async () => {
		const pageId = await insertPage(db, 'campaign');
		const drawn = (await stored(pageId)).row.updatedAt.getTime();
		await press(pageId, EDIT_FORMS.campaignGoal, GOAL_BOXES([['30', '']]));

		const answer = await press(
			pageId,
			EDIT_FORMS.campaignGeneral,
			await general(pageId, { name: 'Renamed' }),
			drawn
		);

		expect(refusal(answer)).toMatchObject({ status: 409 });
		const { row, owned } = await stored(pageId);
		expect(row.name).toBe('Winter coat drive');
		expect(owned.name).not.toBe('Renamed');
	});
});

describe('the Donation page’s cards', () => {
	const donationPage = (extra: Partial<Page> = {}): Page => ({
		heading: '',
		switches: { openOnMonthly: false, dedicationOn: false },
		...extra
	});

	it('writes the title to the page', async () => {
		const pageId = await insertPage(db, 'donation_page', donationPage());

		const answer = await press(pageId, EDIT_FORMS.donationPageGeneral, [['heading', 'Give today']]);

		expect(answer).toEqual({ saved: 'donation-page-general' });
		expect((await stored(pageId)).content.heading).toBe('Give today');
	});

	it('writes the program, the bounds and up to twelve suggested amounts to the settings row, switches kept', async () => {
		const pageId = await insertPage(
			db,
			'donation_page',
			donationPage({ switches: { openOnMonthly: true, dedicationOn: false } })
		);
		const amounts = Array.from({ length: 12 }, (_, at) => String((at + 1) * 10));

		const answer = await press(pageId, EDIT_FORMS.donationPageGiving, [
			['program_mode', 'none'],
			['program_id', ''],
			['min_minor', '5'],
			['max_minor', '1,000'],
			...amounts.map((amount, at): [string, string] => [`suggested_amounts[${at}]`, amount])
		]);

		expect(answer).toEqual({ saved: 'donation-page-giving' });
		const { content, owned } = await stored(pageId);
		expect(owned).toMatchObject({ minMinor: 500, maxMinor: 100_000 });
		expect(owned.suggestedAmounts).toHaveLength(12);
		expect(content.switches).toEqual({ openOnMonthly: true, dedicationOn: false });
		expect(content.amountLabels).toBeUndefined();
	});

	it('refuses a thirteenth suggested amount', async () => {
		const pageId = await insertPage(db, 'donation_page', donationPage());
		const amounts = Array.from({ length: 13 }, (_, at) => String((at + 1) * 10));

		const answer = await press(pageId, EDIT_FORMS.donationPageGiving, [
			['program_mode', 'none'],
			['program_id', ''],
			['min_minor', '5'],
			['max_minor', '1,000'],
			...amounts.map((amount, at): [string, string] => [`suggested_amounts[${at}]`, amount])
		]);

		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { suggested_amounts: ['at most 12'] }
		});
	});

	it('writes the switches and the share message to the page', async () => {
		const pageId = await insertPage(db, 'donation_page', donationPage());

		const answer = await press(pageId, EDIT_FORMS.donationPageSettings, [
			['dedication_on', 'on'],
			['share_message', 'Join me']
		]);

		expect(answer).toEqual({ saved: 'donation-page-settings' });
		const { content } = await stored(pageId);
		expect(content.switches).toEqual({ openOnMonthly: false, dedicationOn: true });
		expect(content.shareMessage).toBe('Join me');
	});

	const banner = (width = 1600, height = 400) =>
		createImage(
			db,
			{ kind: 'photo', contentType: 'image/webp', width, height, alt: null },
			new Uint8Array([1, 2, 3])
		);
	const ABOUT = (
		over: { mission?: string; vision?: string; banner?: string } = {}
	): [string, string][] => [
		['mission', over.mission ?? ''],
		['vision', over.vision ?? ''],
		['banner_image_id', over.banner ?? '']
	];

	it('writes the mission, the vision and the banner to the page, and blank boxes take them off', async () => {
		const pageId = await insertPage(db, 'donation_page', donationPage());
		const id = await banner();

		const answer = await press(
			pageId,
			EDIT_FORMS.donationPageAbout,
			ABOUT({ mission: ' Clean water.\r\nFor everyone. ', vision: 'No one thirsty.', banner: id })
		);

		expect(answer).toEqual({ saved: 'donation-page-about' });
		expect((await stored(pageId)).content).toEqual(
			donationPage({
				mission: 'Clean water.\nFor everyone.',
				vision: 'No one thirsty.',
				bannerImageId: id
			})
		);

		await press(pageId, EDIT_FORMS.donationPageAbout, ABOUT());
		expect((await stored(pageId)).content).toEqual(donationPage());
	});

	it('refuses a mission over 2,000 characters under its box, writing nothing', async () => {
		const pageId = await insertPage(db, 'donation_page', donationPage());

		const answer = await press(
			pageId,
			EDIT_FORMS.donationPageAbout,
			ABOUT({ mission: 'x'.repeat(2001) })
		);

		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { mission: ['at most 2,000 characters'] }
		});
		expect((await stored(pageId)).content).toEqual(donationPage());
	});

	it('refuses a banner no photo is stored for, and one of another shape, under its box', async () => {
		const pageId = await insertPage(db, 'donation_page', donationPage());
		const missing = crypto.randomUUID();

		const unknown = await press(
			pageId,
			EDIT_FORMS.donationPageAbout,
			ABOUT({ mission: 'Clean water.', banner: missing })
		);
		const square = await press(
			pageId,
			EDIT_FORMS.donationPageAbout,
			ABOUT({ mission: 'Clean water.', banner: await banner(1600, 1600) })
		);

		expect(refusal(unknown)).toMatchObject({
			status: 400,
			error: { banner_image_id: ['That banner is no longer stored. Choose it again.'] }
		});
		expect(refusal(square)).toMatchObject({
			status: 400,
			error: { banner_image_id: [expect.any(String)] }
		});
		expect((await stored(pageId)).content).toEqual(donationPage());
	});

	it('frees a banner the page no longer places', async () => {
		const pageId = await insertPage(db, 'donation_page', donationPage());
		const place = (id: string) =>
			press(pageId, EDIT_FORMS.donationPageAbout, ABOUT({ banner: id }));
		const [first, second] = [await banner(), await banner()];
		await place(first);

		await place(second);

		expect(await imageStored(db, first)).toEqual({ row: false, bytes: false });
		expect(await imageStored(db, second)).toEqual({ row: true, bytes: true });
	});
});
