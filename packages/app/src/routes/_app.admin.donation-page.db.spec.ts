import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import { createDb, type Db } from '$lib/server/db/client';
import { form, page } from '$lib/server/db/schema';
import { edgeCache } from '$lib/server/edge-cache.testing';
import { saveGivingChoice } from '$lib/server/payments/giving-choice';
import { ORIGIN, signIn } from '../program-routes.testing';
import { finishedDeployment } from '../page-routes.testing';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import * as layout from './_app';
import * as editor from './_app.admin.donation-page';
import { client, stmt } from '$lib/server/db/database.testing';

// a db spec because the edit page makes the Donation page on first need. what each card's save
// checks is $lib/server/pages/section-saves.db.spec.ts's; this holds the route's wiring. the chain is mounted,
// for ../route-request.testing.ts's reason: the session gate is a `middleware` on ./_app.tsx.

const EDITOR = '/admin/donation-page';

const messagesRead = vi.hoisted(() => ({ calls: 0 }));

vi.mock('$lib/server/pages/messages', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/pages/messages')>();
	return {
		...actual,
		readShownMessages: (...args: Parameters<typeof actual.readShownMessages>) => {
			messagesRead.calls += 1;
			return actual.readShownMessages(...args);
		}
	};
});

let db: Db;
let request: RouteRequester;
let session: string;

beforeAll(async () => {
	db = createDb(client);
	request = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/donation-page', module: editor }
	]);
	session = await signIn(db);
});

beforeEach(async () => {
	await client.batch([stmt('delete from page'), stmt('delete from form')]);
});

type Drawn = {
	copyUrl: string;
	version: number;
	takingGifts: boolean;
	unreadable: boolean;
	hasEdits: boolean;
	seeds: {
		general: { boxes: { heading: string } };
		giving: { boxes: Record<string, unknown>; currency: string };
		settings: { boxes: Record<string, unknown>; monthlyOff: string | null };
	};
};

async function open(): Promise<Drawn> {
	const response = await request(
		new Request(`${ORIGIN}${EDITOR}`, { headers: { cookie: session } }),
		{
			env: bindings
		}
	);
	expect(response.status).toBe(200);
	return response.json();
}

async function donationPage() {
	const [row] = await db.select().from(page).where(eq(page.type, 'donation_page'));
	return row ?? null;
}

/** a deployment whose set-up is finished. */
let bindings: Env;

/** the rails the served config reads, so the editor's page view does not ask Stripe. */
async function rails(methods: readonly string[]) {
	await edgeCache().put(
		new Request(`${ORIGIN}/__offered-rails`),
		new Response(JSON.stringify(methods), {
			headers: { 'content-type': 'application/json', 'cache-control': 'max-age=300' }
		})
	);
}

beforeEach(async () => {
	// the webhook secret is what `servedProcessors` requires before a published page is drawn
	// (`settlementReady` in $lib/server/payments/factory.ts). finishedDeployment does not set it.
	bindings = { ...(await finishedDeployment()), STRIPE_WEBHOOK_SECRET: 'whsec_spec' };
	await rails(['card']);
});

/** a press on the edit page, posting `fields` under the form `which`, drawn at `version`. */
async function post(which: string, version: number, fields: Record<string, string> = {}) {
	const body = new FormData();
	body.set(WHICH_FORM, which);
	body.set(RECORD_VERSION, String(version));
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	return request(
		new Request(`${ORIGIN}${EDITOR}`, { method: 'POST', headers: { cookie: session }, body }),
		{ env: bindings }
	);
}

/** the sentence a refused press carries under `box`, `''` for the form's own. */
async function refusedUnder(response: Response, box: string): Promise<unknown> {
	const answer = (await response.json()) as {
		form?: { result?: { error?: Record<string, string[]> } };
	};
	return answer.form?.result?.error?.[box];
}

describe('whether the Donation page is taking gifts', () => {
	it('is taking gifts while the page would be drawn', async () => {
		expect(await open()).toMatchObject({ takingGifts: true });
	});

	it('is not taking gifts while the page would be refused', async () => {
		// an account approved for no rail is the served-config refusal `loadPageView` returns
		// (`renderableConfig` in $lib/server/forms/published-config.ts). the page row is still published.
		await rails([]);

		expect(await open()).toMatchObject({ takingGifts: false });
	});

	it('reads none of the donors’ messages the page lists', async () => {
		messagesRead.calls = 0;

		expect(await open()).toMatchObject({ takingGifts: true });
		expect(messagesRead.calls).toBe(0);
	});
});

describe('the Donation page edit page', () => {
	it('makes the Donation page on a fresh deployment, public from the start', async () => {
		const drawn = await open();

		const made = await donationPage();
		expect(made?.published).toBe(true);
		expect(drawn).toMatchObject({
			copyUrl: 'https://donations.example.workers.dev/',
			unreadable: false,
			seeds: { general: { boxes: { heading: '' } } }
		});
	});

	it('derives copyUrl from BETTER_AUTH_URL when pinned', async () => {
		const response = await request(
			new Request(`${ORIGIN}${EDITOR}`, { headers: { cookie: session } }),
			{ env: { ...bindings, BETTER_AUTH_URL: 'https://donate.pinned.org' } as Env }
		);

		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			copyUrl: 'https://donate.pinned.org/'
		});
	});
});

describe('a section’s Save', () => {
	it('writes a title to the page itself', async () => {
		const { version } = await open();

		const saved = await post('donation-page-general', version, {
			banner_image_id: '',
			share_message: '',
			heading: 'Give to Elm Street'
		});

		expect(saved.status).toBe(200);
		expect(await saved.json()).toEqual({ saved: 'donation-page-general' });
		expect(JSON.parse((await donationPage())?.content ?? '')).toMatchObject({
			heading: 'Give to Elm Street'
		});
		expect(await open()).toMatchObject({
			seeds: { general: { boxes: { heading: 'Give to Elm Street' } } }
		});
	});

	it('writes the donation settings to the settings row a gift is charged against', async () => {
		const { version } = await open();

		const saved = await post('donation-page-giving', version, {
			min_minor: '5',
			max_minor: '5,000',
			'suggested_amounts[0]': '1,000'
		});

		expect(saved.status).toBe(200);
		const [row] = await db
			.select()
			.from(form)
			.where(eq(form.id, (await donationPage())?.formId ?? ''));
		expect(row).toMatchObject({ minMinor: 500, maxMinor: 500_000 });
		expect(await open()).toMatchObject({
			seeds: { giving: { boxes: { suggested_amounts: ['1,000'] } } }
		});
	});

	it('ticks and unticks the switches, keeping the share message saved with the title', async () => {
		const { version } = await open();
		await post('donation-page-general', version, {
			heading: '',
			banner_image_id: '',
			share_message: 'I gave to Elm Street.'
		});
		await post('donation-page-settings', (await open()).version, {
			program_mode: 'none',
			program_id: '',
			open_on_monthly: 'on'
		});
		const ticked = await open();
		expect(ticked.seeds.settings.boxes).toMatchObject({
			open_on_monthly: true,
			dedication_on: false
		});
		await post('donation-page-settings', ticked.version, { program_mode: 'none', program_id: '' });
		expect(await open()).toMatchObject({
			seeds: {
				general: { boxes: { share_message: 'I gave to Elm Street.' } },
				settings: { boxes: { open_on_monthly: false } }
			}
		});
	});

	it('says why no donor is offered monthly: no account takes one, or staff turned it off', async () => {
		const cadences = new Request(`${ORIGIN}/__recurring-cadences`);
		onTestFinished(async () => {
			await edgeCache().delete(cadences);
			await client.batch([stmt('delete from giving_choice')]);
		});
		const reason = async () => (await open()).seeds.settings.monthlyOff;
		expect(await reason()).toBe('no_account');

		await edgeCache().put(
			cadences,
			new Response('["one_time","monthly","yearly"]', {
				headers: { 'cache-control': 'max-age=60' }
			})
		);
		expect(await reason()).toBeNull();

		await saveGivingChoice(db, { paymentMethods: ['card'], frequencies: ['one_time'] });
		expect(await reason()).toBe('not_chosen');

		// PayPal kept from a screen that did not draw it, on a site holding no PayPal account.
		await saveGivingChoice(db, {
			paymentMethods: ['paypal', 'daf'],
			frequencies: ['one_time', 'monthly']
		});
		expect(await reason()).toBe('not_chosen');
	});

	it('refuses a campaign’s card, which the Donation page does not carry, writing nothing', async () => {
		const { version } = await open();
		const before = await donationPage();

		const refused = await post('campaign-goal', version, { goal_mode: 'none' });

		expect(refused.status).toBe(400);
		expect(await donationPage()).toEqual(before);
	});

	it('refuses a save drawn before the page last moved, at 409, writing nothing', async () => {
		const { version } = await open();
		await post('donation-page-general', version, {
			banner_image_id: '',
			share_message: '',
			heading: 'First'
		});
		const between = await donationPage();

		const refused = await post('donation-page-general', version, {
			banner_image_id: '',
			share_message: '',
			heading: 'Second'
		});

		expect(refused.status).toBe(409);
		expect(await donationPage()).toEqual(between);
	});
});

it('takes no Published switch: the Donation page is always public', async () => {
	const refused = await post('page-published', (await open()).version, { published: 'off' });

	expect(refused.status).toBe(400);
	expect((await donationPage())?.published).toBe(true);
});

describe('content the page rule refuses', () => {
	it('opens the page saying so, and is repaired by Reset to default', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await open();
		const made = await donationPage();
		if (made === null) throw new Error('the edit page made no Donation page');
		// a key the rule no longer knows, as a narrowed rule reads it.
		await db
			.update(page)
			.set({ content: JSON.stringify({ ...JSON.parse(made.content), blocks: [] }) })
			.where(eq(page.id, made.id));
		expect(await open()).toMatchObject({ unreadable: true, hasEdits: true });

		const reset = await post('page-reset', (await open()).version);

		expect(reset.status).toBe(200);
		expect(await open()).toMatchObject({ unreadable: false, hasEdits: false });
	});
});

describe('Reset to default', () => {
	/** the Donation page given a heading of its own. */
	async function editPage() {
		const made = await donationPage();
		if (made === null) throw new Error('the editor made no Donation page');
		await db
			.update(page)
			.set({
				content: JSON.stringify({ ...JSON.parse(made.content), heading: 'Give to Elm Street' }),
				updatedAt: new Date(made.updatedAt.getTime() + 1_000)
			})
			.where(eq(page.id, made.id));
	}

	it('is not offered on a Donation page with no edits, and is offered once it has some', async () => {
		expect(await open()).toMatchObject({ hasEdits: false });

		await editPage();

		expect(await open()).toMatchObject({ hasEdits: true });
	});

	it('brings the default back after edits', async () => {
		await open();
		await editPage();

		const response = await post('page-reset', (await open()).version);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ reset: true });
		expect(await open()).toMatchObject({ hasEdits: false });
	});

	it('is refused on a Donation page with no edits, saying so', async () => {
		const response = await post('page-reset', (await open()).version);

		expect(response.status).toBe(422);
		expect(await refusedUnder(response, '')).toEqual([
			'Nothing was reset: the Home page is already the default.'
		]);
	});

	it('answers a press carrying no version 400, naming the box, and nothing changes', async () => {
		await open();
		await editPage();
		const written = await donationPage();
		const body = new FormData();
		body.set(WHICH_FORM, 'page-reset');

		const response = await request(
			new Request(`${ORIGIN}${EDITOR}`, { method: 'POST', headers: { cookie: session }, body }),
			{ env: bindings }
		);

		expect(response.status).toBe(400);
		expect(await response.text()).toContain(`\`${RECORD_VERSION}\` carries no version`);
		expect(await donationPage()).toEqual(written);
	});

	it('is refused when pressed on a page drawn before it last moved, and nothing changes', async () => {
		const { version } = await open();
		await editPage();
		const written = await donationPage();

		const response = await post('page-reset', version);

		expect(response.status).toBe(409);
		expect(await refusedUnder(response, '')).toEqual(['Page changed. Reload and try again.']);
		expect(await donationPage()).toEqual(written);
	});
});
