import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WHICH_FORM } from '$lib/forms/definition';
import { defaultCampaign } from '$lib/page/defaults';
import { imageSrc } from '$lib/page/image-src';
import { slugFromTitle } from '$lib/page/slug';
import { createDb, type Db } from '$lib/server/db/client';
import { page } from '$lib/server/db/schema';
import { insertPage, SETTINGS } from '$lib/server/pages/page-row.testing';
import { gift } from '$lib/server/pages/settled-gifts.testing';
import { ORIGIN, signIn } from '../program-routes.testing';
import { finishedDeployment } from '../page-routes.testing';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import * as layout from './_app';
import * as campaigns from './_app.admin.campaigns._index';
import { client, run, stmt } from '$lib/server/db/database.testing';
// a db spec because the list reads pages and New campaign writes one. the chain is mounted, for
// ../route-request.testing.ts's reason: the session gate is a `middleware` on ./_app.tsx. what a
// create writes is ../lib/server/pages/campaign.db.spec.ts's; here, what the edge takes and
// what it answers.

const LIST = '/admin/campaigns';

let db: Db;
let request: RouteRequester;
let session: string;

beforeAll(async () => {
	db = createDb(client);
	request = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/campaigns', module: campaigns }
	]);
	session = await signIn(db);
});

beforeEach(async () => {
	// children first: every foreign key here is NO ACTION.
	await client.batch(
		[
			'ledger_entry',
			'entry_group',
			'line_item',
			'payment',
			'gift_match',
			'donation',
			'recurring_plan',
			'contact',
			'page',
			'form'
		].map((table) => stmt(`delete from ${table}`))
	);
});

function post(fields: Record<string, string>) {
	const body = new FormData();
	body.set(WHICH_FORM, 'campaign-create');
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	return request(
		new Request(`${ORIGIN}${LIST}?new`, { method: 'POST', headers: { cookie: session }, body }),
		{ env: bindings }
	);
}

const CREATE = { name: 'Winter coat drive' };

type Row = {
	id: string;
	name: string;
	state: string;
	banner: string | null;
	viewHref: string | null;
	raisedMinor: number;
	goalMinor: number | null;
	ends: string | null;
};

async function load(): Promise<Row[]> {
	const response = await request(
		new Request(`${ORIGIN}${LIST}`, { headers: { cookie: session } }),
		{ env: bindings }
	);
	expect(response.status).toBe(200);
	return ((await response.json()) as { campaigns: Row[] }).campaigns;
}

/** a campaign in `state`, made `at` ms, its draft carrying `extra`. */
async function campaign(
	name: string,
	state: 'never_published' | 'live' | 'unpublished' | 'ended',
	at: number,
	extra: object = {}
) {
	const document = { ...defaultCampaign(), settings: SETTINGS, ...extra };
	const pageId = await insertPage(
		db,
		'campaign',
		document,
		state === 'never_published' ? null : document
	);
	await db
		.update(page)
		.set({ name, slug: slugFromTitle(name), state, createdAt: new Date(at) })
		.where(eq(page.id, pageId));
	return pageId;
}

/** a stored photo's id. */
const COATS = '019fb602-0000-7000-8000-000000000001';

const DAY = 86_400_000;
const NOW = Date.now();

/** the day `at` falls on in new york, as the list words it. */
const newYorkDay = (at: number) =>
	new Intl.DateTimeFormat('en-US', {
		timeZone: 'America/New_York',
		month: 'short',
		day: 'numeric',
		year: 'numeric'
	}).format(at);

/** a deployment whose set-up is finished. */
let bindings: Env;

beforeEach(async () => {
	bindings = await finishedDeployment();
});

describe('the Campaigns list', () => {
	it('lists every campaign newest first whatever its state, never the Donation page', async () => {
		await insertPage(db, 'donation_page');
		await campaign('Spring gala appeal', 'never_published', NOW - 2 * DAY);
		await campaign('Winter coat drive', 'live', NOW - 4 * DAY);
		await campaign('Summer camp fund', 'ended', NOW - DAY);
		await campaign('Flood relief', 'unpublished', NOW - 3 * DAY);

		// only a live or an ended one has a page a visitor can open.
		expect((await load()).map((row) => [row.name, row.state, row.viewHref])).toEqual([
			['Summer camp fund', 'ended', '/summer-camp-fund'],
			['Spring gala appeal', 'never_published', null],
			['Flood relief', 'unpublished', null],
			['Winter coat drive', 'live', '/winter-coat-drive']
		]);
	});

	it('offers no View on an ended campaign whose address was given up', async () => {
		const pageId = await campaign('Summer camp fund', 'ended', NOW);
		await db.update(page).set({ slug: null }).where(eq(page.id, pageId));

		expect((await load()).map((row) => row.viewHref)).toEqual([null]);
	});

	it('shows what each campaign has raised beside its own goal', async () => {
		const coats = await campaign('Winter coat drive', 'live', NOW, { goalMinor: 1_500_000 });
		await campaign('Spring gala appeal', 'live', NOW - DAY);
		const [row] = await db.select().from(page).where(eq(page.id, coats));
		await gift(db, row?.formId ?? '', 10_000);
		await gift(db, row?.formId ?? '', 2_500);

		expect((await load()).map(({ raisedMinor, goalMinor }) => [raisedMinor, goalMinor])).toEqual([
			[12_500, 1_500_000],
			[0, null]
		]);
	});

	it('shows the banner the editor holds, or none', async () => {
		await campaign('Winter coat drive', 'live', NOW, { hero: { imageId: COATS, alt: null } });
		await campaign('Spring gala appeal', 'live', NOW - DAY);

		expect((await load()).map((row) => row.banner)).toEqual([imageSrc(COATS), null]);
	});

	it('says the day a campaign ends or ended, in the zone it was chosen in, or that none is set', async () => {
		// the end of 31 December 2099 in los angeles, already 1 January in new york and in UTC
		await campaign('Winter coat drive', 'live', NOW, {
			endsAt: Date.parse('2100-01-01T08:00:00Z') - 1,
			endsZone: 'America/Los_Angeles'
		});
		await campaign('Spring gala appeal', 'never_published', NOW - DAY);
		const past = {
			endsAt: Date.parse('2026-01-01T05:00:00Z') - 1,
			endsZone: 'America/New_York'
		};
		await campaign('Food bank week', 'unpublished', NOW - 3 * DAY, past);
		// both are stored as ended, on a day not stored, one's end date since come.
		await campaign('Summer camp fund', 'ended', NOW - 4 * DAY, past);
		await campaign('Flood relief', 'ended', NOW - 5 * DAY, {
			endsAt: NOW + DAY,
			endsZone: 'America/New_York'
		});

		expect((await load()).map(({ name, ends }) => [name, ends])).toEqual([
			['Winter coat drive', 'Ends Dec 31, 2099'],
			['Spring gala appeal', 'No end date'],
			['Food bank week', 'Ended Dec 31, 2025'],
			['Summer camp fund', null],
			['Flood relief', null]
		]);
	});

	it('says no end date is set in every state but ended, which says nothing', async () => {
		await campaign('Winter coat drive', 'live', NOW);
		await campaign('Spring gala appeal', 'never_published', NOW - DAY);
		await campaign('Food bank week', 'unpublished', NOW - 2 * DAY);
		await campaign('Summer camp fund', 'ended', NOW - 3 * DAY);

		expect((await load()).map(({ state, ends }) => [state, ends])).toEqual([
			['live', 'No end date'],
			['never_published', 'No end date'],
			['unpublished', 'No end date'],
			['ended', null]
		]);
	});

	it('lists a campaign whose draft its rule refuses by name, state and published end alone', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		const broken = await campaign('Winter coat drive', 'live', NOW, {
			goalMinor: 1_500_000,
			endsAt: NOW + DAY,
			endsZone: 'America/New_York'
		});
		await run(stmt(`update page set draft = '{}' where id = ?`, broken));
		await campaign('Spring gala appeal', 'live', NOW - DAY, { goalMinor: 500_000 });

		expect(await load()).toEqual([
			{
				id: broken,
				name: 'Winter coat drive',
				state: 'live',
				banner: null,
				viewHref: '/winter-coat-drive',
				raisedMinor: 0,
				goalMinor: null,
				ends: `Ends ${newYorkDay(NOW + DAY)}`
			},
			expect.objectContaining({ name: 'Spring gala appeal', goalMinor: 500_000 })
		]);
		expect(errors).toHaveBeenCalledWith(
			expect.stringContaining(`page ${broken}`),
			expect.anything()
		);
	});

	it('says nothing of when a campaign ends where its draft is refused and no published end tells', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const ending = { endsAt: NOW + DAY, endsZone: 'America/New_York' };
		for (const pageId of [
			await campaign('Spring gala appeal', 'never_published', NOW, ending),
			await campaign('Winter coat drive', 'live', NOW - DAY),
			// its published end is not the day End was pressed, which is not stored.
			await campaign('Flood relief', 'ended', NOW - 2 * DAY, ending)
		]) {
			await run(stmt(`update page set draft = '{}' where id = ?`, pageId));
		}

		expect((await load()).map(({ name, ends }) => [name, ends])).toEqual([
			['Spring gala appeal', null],
			['Winter coat drive', null],
			['Flood relief', null]
		]);
	});
});

// what it says after a Delete is ./_app.admin.campaigns.$pageId.db.spec.ts's, beside the press.
it('says nothing was deleted on a list opened without a Delete behind it', async () => {
	const response = await request(
		new Request(`${ORIGIN}${LIST}`, { headers: { cookie: session } }),
		{ env: bindings }
	);

	expect(await response.json()).toMatchObject({ landed: null });
});

describe('the Supporter campaigns tab', () => {
	const at = (search: string) =>
		request(new Request(`${ORIGIN}${LIST}${search}`, { headers: { cookie: session } }), {
			env: bindings
		});

	it('reads the tab the address asks for, and not the other', async () => {
		await campaign('Winter coat drive', 'live', NOW);

		const bare = (await (await at('')).json()) as {
			tab: string;
			supporters: unknown;
			campaigns: { name: string }[];
		};
		expect(bare).toMatchObject({ tab: 'campaigns', supporters: null });
		expect(bare.campaigns.map((row) => row.name)).toEqual(['Winter coat drive']);

		const other = (await (await at('?tab=nonsense')).json()) as { tab: string };
		expect(other.tab).toBe('campaigns');

		const asked = (await (await at('?tab=supporters')).json()) as {
			tab: string;
			supporters: { setting: { mayChange: boolean }; pages: unknown[]; total: number };
			campaigns: unknown;
		};
		expect(asked.tab).toBe('supporters');
		expect(asked.supporters).toMatchObject({ setting: { mayChange: true }, pages: [], total: 0 });
		expect(asked.campaigns).toBeNull();
	});

	it('takes the setting’s save on this screen’s action', async () => {
		const body = new FormData();
		body.set(WHICH_FORM, 'supporter-setting');
		const answered = await request(
			new Request(`${ORIGIN}${LIST}`, { method: 'POST', headers: { cookie: session }, body }),
			{ env: bindings }
		);

		expect(answered.status).not.toBe(400);
		expect(await answered.json()).not.toHaveProperty('error', expect.stringContaining(WHICH_FORM));
	});

	it('refuses the setting’s save while there are no organisation details to hold it', async () => {
		await run('delete from org_profile');
		const body = new FormData();
		body.set(WHICH_FORM, 'supporter-setting');
		const answered = await request(
			new Request(`${ORIGIN}${LIST}`, { method: 'POST', headers: { cookie: session }, body }),
			{ env: bindings }
		);

		expect(answered.status).toBe(409);
		expect(JSON.stringify(await answered.json())).toContain(
			'Save the organisation details first, then turn supporter campaigns off.'
		);
	});
});

describe('New campaign', () => {
	it('holds no campaign on an empty database until the operator presses Create, then exactly the one they named', async () => {
		const campaignRows = () => db.select().from(page).where(eq(page.type, 'campaign'));

		expect(await load()).toEqual([]);
		const asking = await request(
			new Request(`${ORIGIN}${LIST}?new`, { headers: { cookie: session } }),
			{ env: bindings }
		);
		expect(asking.status).toBe(200);
		expect(await asking.json()).toMatchObject({ asking: true });
		expect(await campaignRows()).toEqual([]);

		await post({ name: 'Spring appeal' });

		expect((await campaignRows()).map((row) => row.name)).toEqual(['Spring appeal']);
	});

	it('makes the campaign from its name alone, of no type, on the default page, and opens its editor', async () => {
		const response = await post(CREATE);

		expect(response.status).toBe(302);
		const [made] = await db.select().from(page).where(eq(page.type, 'campaign'));
		expect(made).toMatchObject({ name: 'Winter coat drive', campaignType: null });
		expect(JSON.parse(made?.draft ?? 'null')).toMatchObject({
			...defaultCampaign(),
			name: 'Winter coat drive'
		});
		expect(response.headers.get('Location')).toBe(`${LIST}/${made?.id}`);
	});

	it('ignores a type posted beside the name, as the form layer drops any box it does not state', async () => {
		const response = await post({ ...CREATE, type: 'gala' });

		expect(response.status).toBe(302);
		const [made] = await db.select().from(page).where(eq(page.type, 'campaign'));
		expect(made).toMatchObject({ name: 'Winter coat drive', campaignType: null });
	});

	it('refuses a blank name at its box, and makes nothing', async () => {
		const response = await post({ ...CREATE, name: '   ' });

		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({
			form: { id: 'campaign-create', result: { error: { name: ['required'] } } }
		});
		expect(await db.select().from(page)).toEqual([]);
	});
});

/** an hour from now, well inside the signed-in session: the instant a campaign's end comes. */
const ENDS_AT = NOW + 3_600_000;
const ENDING = { endsAt: ENDS_AT, endsZone: 'America/New_York' };

/** the clock the loader takes its `now` from. */
function clockAt(now: number) {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(now);
}

describe('a live campaign at its published end date', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it('is listed live up to its end instant, and ended from it', async () => {
		await campaign('Winter coat drive', 'live', NOW, ENDING);

		clockAt(ENDS_AT - 1);
		expect((await load()).map((row) => row.state)).toEqual(['live']);

		clockAt(ENDS_AT);
		expect((await load()).map((row) => row.state)).toEqual(['ended']);
	});

	it.each([
		['later', 7 * DAY],
		['earlier', -3 * DAY]
	])('dates it by the end it ended on, its draft’s end since moved %s', async (_, moved) => {
		const pageId = await campaign('Winter coat drive', 'live', NOW, ENDING);
		await db
			.update(page)
			.set({
				draft: JSON.stringify({
					...defaultCampaign(),
					settings: SETTINGS,
					...ENDING,
					endsAt: ENDS_AT + moved
				})
			})
			.where(eq(page.id, pageId));
		clockAt(ENDS_AT);

		expect((await load()).map(({ ends }) => ends)).toEqual([`Ended ${newYorkDay(ENDS_AT)}`]);
	});

	it('stays live for an end date only its draft holds, however long past', async () => {
		const pageId = await campaign('Winter coat drive', 'live', NOW);
		await db
			.update(page)
			.set({ draft: JSON.stringify({ ...defaultCampaign(), settings: SETTINGS, ...ENDING }) })
			.where(eq(page.id, pageId));
		clockAt(ENDS_AT + 2 * 3_600_000);

		expect((await load()).map((row) => row.state)).toEqual(['live']);
	});
});
