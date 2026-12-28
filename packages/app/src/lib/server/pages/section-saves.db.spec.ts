import { FREQUENCIES } from '@better-giving/form/v1';
import { beforeAll, describe, expect, it, onTestFinished } from 'vitest';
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
import { encodeGivingChoice } from '../forms/form-json';
import { readForm } from '../forms/queries';
import { createImage, stored as imageStored } from '../images/image.testing';
import { saveGivingChoice } from '../payments/giving-choice';
import { endAsItStands, heroShowing, insertPage } from './page-row.testing';
import { setPublished } from './published';
import { readPage } from './queries';
import { saveCampaignSection, saveDonationPageSection } from './section-saves';
import { readCampaignEditSeeds } from './section-seeds';
import { client } from '$lib/server/db/database.testing';
import type { GivingChoice } from '../../forms/giving-choice';
import { chosen } from '../../forms/giving-choice.testing';
import { boxesOf } from '../../forms/giving-choice-input';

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

const GOAL_BOXES = (mode: string, value: string): [string, string][] => [
	['goal_mode', mode],
	['goal_amount', value]
];
const GIVING_BOXES = (
	amounts: [string, string][],
	min = '5',
	max = '1,000'
): [string, string][] => [
	['min_minor', min],
	['max_minor', max],
	...amounts.flatMap(([amount, label], at): [string, string][] => [
		[`amount[${at}]`, amount],
		[`amount_label[${at}]`, label]
	])
];

describe('Goal and amounts', () => {
	it('saves gift amounts with their labels without clearing the saved goal', async () => {
		const pageId = await insertPage(db, 'campaign', withPage({}), { published: true });
		expect(await press(pageId, EDIT_FORMS.campaignGoal, GOAL_BOXES('fixed', '15,000'))).toEqual({
			saved: 'campaign-goal'
		});
		expect((await stored(pageId)).owned.suggestedAmounts).toEqual([2500, 5000]);
		const answer = await press(
			pageId,
			EDIT_FORMS.campaignGiving,
			GIVING_BOXES([
				['25', 'A coat'],
				['100', '']
			])
		);
		expect(answer).toEqual({ saved: 'campaign-giving' });
		const { content, owned } = await stored(pageId);
		expect(content.goalMinor).toBe(1_500_000);
		expect(owned.suggestedAmounts).toEqual([2500, 10_000]);
		expect(content.amountLabels).toEqual([{ amountMinor: 2500, label: 'A coat' }]);
	});

	it('refuses a sixth amount under the list, and writes nothing', async () => {
		const pageId = await insertPage(db, 'campaign');

		const answer = await press(
			pageId,
			EDIT_FORMS.campaignGiving,
			GIVING_BOXES([
				['10', ''],
				['20', ''],
				['30', ''],
				['40', ''],
				['50', ''],
				['60', '']
			])
		);

		expect(refusal(answer)).toMatchObject({ status: 400, error: { amount: ['at most 5'] } });
		expect((await stored(pageId)).owned.suggestedAmounts).toEqual([2500, 5000]);
	});

	it('refuses a label over 40 characters under its own box', async () => {
		const pageId = await insertPage(db, 'campaign');

		const answer = await press(
			pageId,
			EDIT_FORMS.campaignGiving,
			GIVING_BOXES([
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
			EDIT_FORMS.campaignGiving,
			GIVING_BOXES([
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

		const answer = await press(pageId, EDIT_FORMS.campaignGiving, GIVING_BOXES([['2', '']]));

		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { 'amount[0]': [expect.stringContaining('$5')] }
		});
	});

	it('clears the goal on No goal', async () => {
		const pageId = await insertPage(db, 'campaign', withPage({ goalMinor: 500_000 }));

		await press(pageId, EDIT_FORMS.campaignGoal, GOAL_BOXES('none', ''));

		expect((await stored(pageId)).content.goalMinor).toBeUndefined();
	});

	it('holds one goal at a time, and gives the card back the one last saved', async () => {
		const pageId = await insertPage(db, 'campaign');
		const card = async () => {
			const { row } = await stored(pageId);
			return (await readCampaignEditSeeds(db, {}, row, 'https://give.example')).goal.boxes;
		};
		expect(await card()).toEqual({ goal_mode: 'none', goal_amount: '' });

		for (const [mode, amount] of [
			['smart', ''],
			['fixed', '5,000'],
			['smart', ''],
			['none', '']
		] as const) {
			expect(await press(pageId, EDIT_FORMS.campaignGoal, GOAL_BOXES(mode, amount))).toEqual({
				saved: 'campaign-goal'
			});
			expect(await card()).toEqual({ goal_mode: mode, goal_amount: amount });
		}
	});

	it('refuses a fixed goal with no amount under its box', async () => {
		const pageId = await insertPage(db, 'campaign');

		const answer = await press(pageId, EDIT_FORMS.campaignGoal, GOAL_BOXES('fixed', ''));

		expect(refusal(answer)).toMatchObject({ status: 400, error: { goal_amount: ['required'] } });
	});

	it.each([
		['0', 'must be more than $0'],
		['-500', expect.any(String)],
		['12.345', expect.any(String)],
		['lots', expect.any(String)],
		['1e15', expect.any(String)]
	])('refuses the fixed goal %j under its box, and writes nothing', async (goal, said) => {
		const pageId = await insertPage(db, 'campaign', withPage({ goalMinor: 500_000 }));

		const answer = await press(pageId, EDIT_FORMS.campaignGoal, GOAL_BOXES('fixed', goal));

		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { goal_amount: [said] }
		});
		expect((await stored(pageId)).content.goalMinor).toBe(500_000);
	});

	it('refuses a press drawn before another save, and writes nothing', async () => {
		const pageId = await insertPage(db, 'campaign');
		const drawn = (await stored(pageId)).row.updatedAt.getTime();
		await press(pageId, EDIT_FORMS.campaignGiving, GIVING_BOXES([['30', '']]));

		const answer = await press(
			pageId,
			EDIT_FORMS.campaignGiving,
			GIVING_BOXES([['40', '']]),
			drawn
		);

		expect(refusal(answer)).toMatchObject({ status: 409, form: 'campaign-giving' });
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
		giving_choice: 'site',
		...over
	});

/** what the donation box posts where staff gave the campaign ways of its own, of `offered`. */
const OWN_WAYS = (ticked: GivingChoice, offered: GivingChoice): [string, string][] => [
	...SETTINGS_BOXES({ giving_choice: 'own' }),
	...boxesOf(ticked).map((way): [string, string] => ['ways_to_give', way]),
	...boxesOf(offered).map((way): [string, string] => ['ways_to_give_shown', way]),
	...ticked.map(({ method }): [string, string] => ['ways_to_give_order', method])
];

describe('Settings', () => {
	it('keeps monthly hidden by a benefit when the program changes, leaving amounts and end intact', async () => {
		const pageId = await insertPage(
			db,
			'campaign',
			withPage({ switches: { openOnMonthly: true, dedicationOn: false } }),
			{ published: true }
		);
		const coats = await aProgram('Winter coats');
		expect(
			await press(
				pageId,
				EDIT_FORMS.campaignGiving,
				GIVING_BOXES(
					[
						['25', ''],
						['50', '']
					],
					'10',
					'2,000'
				)
			)
		).toEqual({ saved: 'campaign-giving' });
		expect(
			await press(pageId, EDIT_FORMS.campaignBenefit, [
				['benefit_description', 'two gala tickets'],
				['benefit_value_minor', '10']
			])
		).toEqual({ saved: 'campaign-benefit' });
		expect(
			await press(pageId, EDIT_FORMS.campaignEnd, [
				['end_date', '2099-12-31'],
				['time_zone', 'America/New_York']
			])
		).toEqual({ saved: 'campaign-end' });
		const answer = await press(
			pageId,
			EDIT_FORMS.campaignSettings,
			SETTINGS_BOXES({ program_mode: 'pinned', program_id: coats, dedication_on: 'on' })
		);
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
		expect(content.switches).toEqual({ openOnMonthly: true, dedicationOn: true });
		expect(content.endsZone).toBe('America/New_York');
		expect(content.endsAt).toBeGreaterThan(Date.parse('2099-12-31T00:00:00Z'));
		await press(pageId, EDIT_FORMS.campaignBenefit, [
			['benefit_description', ''],
			['benefit_value_minor', '']
		]);
		const after = await stored(pageId);
		expect(after.owned).toMatchObject({ benefitDescription: null, benefitValueMinor: null });
		expect(after.content.switches.openOnMonthly).toBe(true);
	});

	it('clears the end date without changing the share message', async () => {
		const pageId = await insertPage(
			db,
			'campaign',
			withPage({ shareMessage: 'Old', endsAt: Date.parse('2099-01-01'), endsZone: 'UTC' })
		);
		await press(pageId, EDIT_FORMS.campaignEnd, [
			['end_date', ''],
			['time_zone', '']
		]);
		const { content } = await stored(pageId);
		expect([content.shareMessage, content.endsAt, content.endsZone]).toEqual([
			'Old',
			undefined,
			undefined
		]);
	});

	it('refuses a smallest gift above a suggestion under its amount', async () => {
		const pageId = await insertPage(db, 'campaign');
		const answer = await press(pageId, EDIT_FORMS.campaignGiving, GIVING_BOXES([['25', '']], '30'));
		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { 'amount[0]': [expect.stringContaining('$30')] }
		});
		expect((await stored(pageId)).owned.minMinor).toBe(500);
	});

	it('refuses a smallest gift below the saved benefit under the smallest gift', async () => {
		const pageId = await insertPage(db, 'campaign', withPage({}), {
			settings: {
				minMinor: 8000,
				benefitDescription: 'gala tickets',
				benefitValueMinor: 8000,
				suggestedAmounts: '[]'
			}
		});
		const answer = await press(pageId, EDIT_FORMS.campaignGiving, GIVING_BOXES([], '25'));
		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { min_minor: ['at least $80 to cover the benefit’s fair market value'] }
		});
		expect((await stored(pageId)).owned.minMinor).toBe(8000);
	});

	it('refuses a benefit over the saved smallest gift under fair market value', async () => {
		const pageId = await insertPage(db, 'campaign');
		const answer = await press(pageId, EDIT_FORMS.campaignBenefit, [
			['benefit_description', 'tickets'],
			['benefit_value_minor', '10']
		]);
		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: {
				benefit_value_minor: [
					'no more than $5 unless you raise the smallest gift in Goal and amounts first'
				]
			}
		});
		expect((await stored(pageId)).owned.benefitDescription).toBeNull();
	});

	it('gives a campaign ways to give of its own, keeps them, and puts it back on the site’s', async () => {
		onTestFinished(async () => void (await client.execute('delete from giving_choice')));
		const pageId = await insertPage(db, 'campaign');
		const settings = (fields: [string, string][]) =>
			press(pageId, EDIT_FORMS.campaignSettings, fields);
		const own = chosen(['paypal', 'card'], ['one_time', 'monthly']);
		const offered = chosen(['card', 'paypal', 'crypto'], FREQUENCIES);

		expect(await settings(OWN_WAYS(own, offered))).toEqual({ saved: 'campaign-settings' });
		expect((await stored(pageId)).owned.givingChoice).toEqual(own);
		// Payments has since turned all of them off, and a save that keeps the choice still goes through.
		await saveGivingChoice(db, chosen(['daf']));
		expect(await settings(SETTINGS_BOXES({ giving_choice: 'kept', dedication_on: 'on' }))).toEqual({
			saved: 'campaign-settings'
		});
		expect((await stored(pageId)).owned.givingChoice).toEqual(own);
		await settings(SETTINGS_BOXES());
		expect((await stored(pageId)).owned.givingChoice).toBeNull();
	});

	it('refuses ways to give that leave the campaign’s benefit no gift, or that the site took back', async () => {
		onTestFinished(async () => void (await client.execute('delete from giving_choice')));
		const pageId = await insertPage(db, 'campaign', withPage({}), {
			settings: { benefitDescription: 'gala tickets', benefitValueMinor: 100 }
		});
		const own = OWN_WAYS(chosen(['crypto']), chosen(['card', 'crypto']));

		expect(refusal(await press(pageId, EDIT_FORMS.campaignSettings, own))).toMatchObject({
			status: 400,
			error: {
				ways_to_give: ['A campaign with a benefit needs one-time gifts by Card']
			}
		});
		await saveGivingChoice(db, chosen(['card']));
		expect(refusal(await press(pageId, EDIT_FORMS.campaignSettings, own))).toMatchObject({
			error: { '': [expect.stringContaining('no way to give on this campaign')] }
		});
		expect((await stored(pageId)).owned.givingChoice).toBeNull();
	});

	it('refuses a new benefit where the campaign’s own ways to give leave it no gift', async () => {
		const pageId = await insertPage(db, 'campaign', withPage({}), {
			settings: { waysToGive: encodeGivingChoice(chosen(['crypto'])) }
		});
		const answer = await press(pageId, EDIT_FORMS.campaignBenefit, [
			['benefit_description', 'tickets'],
			['benefit_value_minor', '1']
		]);
		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { benefit_description: [expect.stringContaining('under Ways to give')] }
		});
		expect((await stored(pageId)).owned.benefitDescription).toBeNull();
	});

	it.each([
		['no method a benefit takes', chosen(['daf', 'crypto'])],
		['no one-time gift', chosen(['card'], ['monthly'])]
	] as const)('refuses a new benefit where the site leaves %s', async (_, choice) => {
		onTestFinished(async () => void (await client.execute('delete from giving_choice')));
		await saveGivingChoice(db, choice);
		const pageId = await insertPage(db, 'campaign');
		const answer = await press(pageId, EDIT_FORMS.campaignBenefit, [
			['benefit_description', 'tickets'],
			['benefit_value_minor', '1']
		]);
		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { benefit_description: [expect.stringContaining('under Payments')] }
		});
		expect((await stored(pageId)).owned.benefitDescription).toBeNull();
	});

	it('refuses a benefit with no value', async () => {
		const pageId = await insertPage(db, 'campaign');
		const answer = await press(pageId, EDIT_FORMS.campaignBenefit, [
			['benefit_description', 'tickets'],
			['benefit_value_minor', '']
		]);
		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { benefit_value_minor: ['required'] }
		});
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

		const answer = await press(pageId, EDIT_FORMS.campaignEnd, [
			['end_date', endDayOf(ended) ?? ''],
			['time_zone', 'Asia/Tokyo']
		]);
		expect(answer).toEqual({ saved: 'campaign-end' });
		const { content } = await stored(pageId);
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

		const answer = await press(pageId, EDIT_FORMS.campaignEnd, [
			['end_date', '2001-01-01'],
			['time_zone', 'UTC']
		]);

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

const MEDIA = (id: string, text = 'Warm by May.', share = 'Join us'): [string, string][] => [
	['hero_image_id', id],
	['story', story(text)],
	['share_message', share]
];
describe('Media', () => {
	it('refuses a description over 3,000 characters under its box, and leaves the share message alone', async () => {
		const pageId = await insertPage(db, 'campaign');

		const answer = await press(pageId, EDIT_FORMS.campaignMedia, MEDIA('', 'x'.repeat(3001)));

		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { story: ['at most 3,000 characters'] }
		});
		expect((await stored(pageId)).content.shareMessage).toBeUndefined();
	});

	it('places the banner by its upload’s id', async () => {
		const pageId = await insertPage(db, 'campaign', withPage({}), { published: true });
		const banner = await upload();

		const answer = await press(pageId, EDIT_FORMS.campaignMedia, MEDIA(banner));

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

		await press(pageId, EDIT_FORMS.campaignMedia, MEDIA(banner));
		expect((await stored(pageId)).content.hero).toEqual({
			imageId: banner,
			alt: 'Coats on a rail'
		});

		await press(pageId, EDIT_FORMS.campaignMedia, MEDIA(''));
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

		await press(first, EDIT_FORMS.campaignMedia, MEDIA(await upload()));
		await press(second, EDIT_FORMS.campaignMedia, MEDIA(await upload()));

		expect(await imageStored(db, alone)).toEqual({ row: false, bytes: false });
		expect(await imageStored(db, shared)).toEqual({ row: true, bytes: true });
	});

	it('refuses an id no stored photo has, under its box', async () => {
		const pageId = await insertPage(db, 'campaign');
		const missing = crypto.randomUUID();

		const answer = await press(pageId, EDIT_FORMS.campaignMedia, MEDIA(missing));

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

const GENERAL = (over: { name?: string; slug?: string } = {}): [string, string][] => [
	['name', over.name ?? 'Winter coat drive'],
	['slug', over.slug ?? '']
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
	it('renames the campaign and its settings row and changes the link without losing its description', async () => {
		const pageId = await insertPage(db, 'campaign');
		const [from, to] = [fresh('coats'), fresh('spring-coats')];
		await slugged(pageId, from);
		expect(await press(pageId, EDIT_FORMS.campaignMedia, MEDIA(''))).toEqual({
			saved: 'campaign-media'
		});
		const answer = await press(
			pageId,
			EDIT_FORMS.campaignGeneral,
			await general(pageId, {
				name: 'Spring coat drive',
				slug: to
			})
		);

		expect(answer).toEqual({ saved: 'campaign-general' });
		const { row, content, owned } = await stored(pageId);
		expect(row).toMatchObject({ name: 'Spring coat drive', slug: to });
		expect(owned.name).toBe('Spring coat drive');
		expect(content.story).toEqual(JSON.parse(story('Warm by May.')));
		expect(content.shareMessage).toBe('Join us');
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

	it('refuses a press drawn before another save, and renames nothing', async () => {
		const pageId = await insertPage(db, 'campaign');
		const drawn = (await stored(pageId)).row.updatedAt.getTime();
		await press(pageId, EDIT_FORMS.campaignGiving, GIVING_BOXES([['30', '']]));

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

	const HOME = (banner: string): [string, string][] => [
		['heading', 'Give today'],
		['banner_image_id', banner],
		['share_message', 'Join me']
	];
	it('writes the title to the page', async () => {
		const pageId = await insertPage(db, 'donation_page', donationPage());

		const answer = await press(pageId, EDIT_FORMS.donationPageGeneral, HOME(''));

		expect(answer).toEqual({ saved: 'donation-page-general' });
		expect((await stored(pageId)).content.heading).toBe('Give today');
	});

	it('writes the bounds and up to twelve suggested amounts to the settings row, switches kept', async () => {
		const pageId = await insertPage(
			db,
			'donation_page',
			donationPage({ switches: { openOnMonthly: true, dedicationOn: false } })
		);
		const amounts = Array.from({ length: 12 }, (_, at) => String((at + 1) * 10));

		const answer = await press(pageId, EDIT_FORMS.donationPageGiving, [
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
			['min_minor', '5'],
			['max_minor', '1,000'],
			...amounts.map((amount, at): [string, string] => [`suggested_amounts[${at}]`, amount])
		]);

		expect(refusal(answer)).toMatchObject({
			status: 400,
			error: { suggested_amounts: ['at most 12'] }
		});
	});

	it('saves the program and switches while keeping the share message', async () => {
		const pageId = await insertPage(db, 'donation_page', donationPage());

		await press(pageId, EDIT_FORMS.donationPageGeneral, HOME(''));
		const id = await aProgram('School books');
		const answer = await press(pageId, EDIT_FORMS.donationPageSettings, [
			['program_mode', 'pinned'],
			['program_id', id],
			['dedication_on', 'on']
		]);
		expect((await stored(pageId)).owned.programId).toBe(id);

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
	const ABOUT = (over: { mission?: string; vision?: string } = {}): [string, string][] => [
		['mission', over.mission ?? ''],
		['vision', over.vision ?? '']
	];

	it('writes and clears the mission and vision without changing the banner', async () => {
		const pageId = await insertPage(db, 'donation_page', donationPage());
		const id = await banner();
		await press(pageId, EDIT_FORMS.donationPageGeneral, HOME(id));

		const answer = await press(
			pageId,
			EDIT_FORMS.donationPageAbout,
			ABOUT({ mission: ' Clean water.\r\nFor everyone. ', vision: 'No one thirsty.' })
		);

		expect(answer).toEqual({ saved: 'donation-page-about' });
		expect((await stored(pageId)).content).toEqual(
			donationPage({
				mission: 'Clean water.\nFor everyone.',
				vision: 'No one thirsty.',
				bannerImageId: id,
				heading: 'Give today',
				shareMessage: 'Join me'
			})
		);

		await press(pageId, EDIT_FORMS.donationPageAbout, ABOUT());
		expect((await stored(pageId)).content).toEqual(
			donationPage({ bannerImageId: id, heading: 'Give today', shareMessage: 'Join me' })
		);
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

		const unknown = await press(pageId, EDIT_FORMS.donationPageGeneral, HOME(missing));
		const square = await press(
			pageId,
			EDIT_FORMS.donationPageGeneral,
			HOME(await banner(1600, 1600))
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
		const place = (id: string) => press(pageId, EDIT_FORMS.donationPageGeneral, HOME(id));
		const [first, second] = [await banner(), await banner()];
		await place(first);

		await place(second);

		expect(await imageStored(db, first)).toEqual({ row: false, bytes: false });
		expect(await imageStored(db, second)).toEqual({ row: true, bytes: true });
	});
});
