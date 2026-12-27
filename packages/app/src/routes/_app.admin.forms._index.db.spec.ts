import { PRE_UPGRADE_RESERVATION } from '@better-giving/form/embed/reservation';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NEW_FORM } from '$lib/forms/new-form';
import { createDb, type Db } from '$lib/server/db/client';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { redirectWithFlash, SAVED_FLASH, takeFlash } from '$lib/server/flash';
import { parseFormInput } from '$lib/server/forms/form-input';
import {
	archiveForm,
	createForm,
	FORM_LIST_LIMIT,
	readForm,
	readForms
} from '$lib/server/forms/queries';
import { createCampaign } from '$lib/server/pages/campaign';
import { ensureDonationPage } from '$lib/server/pages/donation-page';
import { noteGift } from '$lib/server/pages/settled-gifts.testing';
import {
	deployed,
	formBody,
	freshDeployment,
	ORIGIN,
	page,
	signInAsDeployer,
	signInAsMember,
	withFlash
} from '../webhook-routes.testing';
import * as forms from './_app.admin.forms._index';
import * as more from './_app.admin.forms.more';

// /admin/forms through the protected layout against the real database: the rows it lists, a batch at
// a time, and the snippet it hands out, and the two writes its dialogs post. which gifts count as raised is
// `$lib/server/ledger/gift-net-raised.db.spec.ts`'s.

const LIST = '/admin/forms';
const NEW_ID = 'frm_0123456789abcdef';
const WATER = '019fb700-0000-7000-8000-000000000201';

/** a deployment whose processor's three values are set, so nothing keeps a live form from giving. */
const READY = { ...deployed(), STRIPE_WEBHOOK_SECRET: 'whsec_signing' } as Env;

const screenAt = page('admin/forms', forms);
const moreAt = page('admin/forms/more', more);

let db: Db;
let session: string;

beforeAll(() => {
	db = createDb(client);
});

beforeEach(async () => {
	// ahead of what they point at: nothing here carries an ON DELETE.
	for (const table of [
		'zapier_delivery',
		'quickbooks_sync',
		'ledger_entry',
		'entry_group',
		'payment',
		'line_item',
		'gift_match',
		'donation',
		'page',
		'form',
		'program'
	]) {
		await run(stmt(`delete from ${table}`));
	}
	await freshDeployment();
	session = await signInAsDeployer(db);
});

/** a form made the way the screens make one, `created` seconds into 2026 so an order is stated. */
async function made(
	over: Partial<Record<'name' | 'status' | 'program_mode' | 'program_id', string>> = {},
	created = 0
): Promise<string> {
	const parsed = parseFormInput({ ...NEW_FORM, name: 'General Fund', ...over });
	if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
	const form = await createForm(db, parsed.value);
	if (form === null) throw new Error('the fixture form was refused');
	await run(
		stmt(
			'update form set created_at = ? where id = ?',
			Date.UTC(2026, 0, 1) + created * 1000,
			form.id
		)
	);
	return form.id;
}

async function program(id: string, name = 'Clean Water', archived = false): Promise<void> {
	await run(
		stmt(
			`insert into program (id, name, status, created_at, updated_at, archived_at)
		 values (?, ?, ?, 0, 0, ?)`,
			id,
			name,
			archived ? 'archived' : 'active',
			archived ? 1 : null
		)
	);
}

type Row = {
	id: string;
	name: string;
	status: string;
	program: string | null;
	raised: string;
	goal: string | null;
	donations: number;
	createdAt: string;
};
type Loaded = {
	rows: Row[];
	next: string | null;
	filters: { param: string; column: string; options: { value: string; label: string }[] }[];
	only: string | null;
	giftsBlocked: boolean;
	embedding: { id: string; name: string; runtime: string; element: string } | null;
	creating: { newId: string; programs: { value: string; label: string }[] } | null;
	disabling: { id: string; name: string } | null;
	undisabled: { id: string; inactive: boolean; refusal: string } | null;
	landed: { id: string } | null;
};
type Refused = {
	form: {
		id: string;
		result: { error?: Record<string, string[]>; initialValue?: Record<string, unknown> };
	};
};

async function load(
	search = '',
	cookie = session,
	bindings: Record<string, string | undefined> = {}
): Promise<Loaded> {
	const answer = await screenAt.get(`${LIST}${search}`, cookie, { ...READY, ...bindings });
	expect(answer.status).toBe(200);
	return (await answer.json()) as Loaded;
}

const create = (over: Record<string, string> = {}, cookie = session) =>
	screenAt.post(
		`${LIST}?new`,
		cookie,
		formBody({
			__form_id__: 'form-create',
			new_id: NEW_ID,
			program_id: '',
			name: 'in example.org',
			...over
		})
	);

const disable = (id: string, search = `?disable=${id}`, cookie = session) =>
	screenAt.post(`${LIST}${search}`, cookie, formBody({ __form_id__: 'form-disable', form_id: id }));

/** `during` with the `form` table out of reach, so every read and write of it fails. */
async function withoutForms<T>(during: () => Promise<T>): Promise<T> {
	await run(stmt('alter table form rename to form_hidden'));
	try {
		return await during();
	} finally {
		await run(stmt('alter table form_hidden rename to form'));
	}
}

async function refusal(answer: Response, status: number): Promise<Refused['form']['result']> {
	expect(answer.status).toBe(status);
	return ((await answer.json()) as Refused).form.result;
}

describe('the rows', () => {
	it('are every form no page owns, newest first, with what each raised and its goal', async () => {
		await program(WATER);
		const oldest = await made({ name: 'General Fund' }, 1);
		const middle = await made({ program_mode: 'choice', status: 'live' }, 2);
		const newest = await made({ program_mode: 'pinned', program_id: WATER }, 3);
		await archiveForm(db, await made({ name: 'Retired' }, 4));
		await ensureDonationPage(db);
		await createCampaign(db, { name: 'Winter coats' });
		await noteGift(db, oldest, { amountMinor: 100_000 });
		await noteGift(db, oldest, { amountMinor: 25_000 });
		await run(stmt('update form set goal_minor = 500000 where id = ?', oldest));

		const { rows, next } = await load();

		expect(next).toBeNull();
		expect(rows).toEqual([
			{
				id: newest,
				name: 'General Fund',
				status: 'draft',
				program: 'Clean Water',
				raised: '$0.00',
				goal: null,
				donations: 0,
				createdAt: '2026-01-01T00:00:03.000Z'
			},
			{
				id: middle,
				name: 'General Fund',
				status: 'live',
				program: 'Donor chooses',
				raised: '$0.00',
				goal: null,
				donations: 0,
				createdAt: '2026-01-01T00:00:02.000Z'
			},
			{
				id: oldest,
				name: 'General Fund',
				status: 'draft',
				program: null,
				raised: '$1,250.00',
				goal: '$5,000.00',
				donations: 2,
				createdAt: '2026-01-01T00:00:01.000Z'
			}
		]);
	});

	it('narrow to the one status the address names, and to neither when it names both', async () => {
		const active = await made({ status: 'live' });
		const inactive = await made({}, 1);

		const read = async (search: string) => {
			const { rows, only } = await load(search);
			return [rows.map((row) => row.id), only];
		};
		expect(await read('?status=active')).toEqual([[active], 'live']);
		expect(await read('?status=inactive')).toEqual([[inactive], 'draft']);
		expect(await read('?status=active,inactive')).toEqual([[inactive, active], null]);
		expect(await read('?status=draft')).toEqual([[inactive, active], null]);
		expect((await load()).filters).toMatchObject([
			{
				param: 'status',
				column: 'status',
				options: [
					{ value: 'active', label: 'Active' },
					{ value: 'inactive', label: 'Inactive' }
				]
			}
		]);
	});

	it('come ten at a time, the rest under the same filter', async () => {
		const oldest = await made({ status: 'live', name: 'Oldest' });
		await made({ name: 'Inactive' }, 1);
		for (let n = 0; n < FORM_LIST_LIMIT; n++) await made({ status: 'live' }, n + 2);

		const first = await load('?status=active');
		expect(first.rows).toHaveLength(10);

		const answer = await moreAt.get(
			`${LIST}/more?${new URLSearchParams({ status: 'active', after: first.next ?? '' })}`,
			session
		);
		const batch = (await answer.json()) as { kind: string; rows: Row[]; next: string | null };
		expect(batch).toMatchObject({ kind: 'rows', next: null });
		expect(batch.rows.map((row) => row.id)).toEqual([oldest]);
		expect(Object.keys(batch.rows[0] ?? {})).toEqual(Object.keys(first.rows[0] ?? {}));
	});

	it('refuse a next batch whose place in the list is missing or can’t be read', async () => {
		for (const search of ['', '?after=zz']) {
			const answer = await moreAt.get(`${LIST}/more${search}`, session);
			expect(answer.status, search).toBe(400);
			expect(await answer.json(), search).toMatchObject({ kind: 'refused' });
		}
	});
});

describe('the snippet', () => {
	it('is two blocks naming the form and the address it is read at, or the pinned one', async () => {
		const id = await made();

		expect((await load()).embedding).toBeNull();
		expect((await load(`?embed=${id}`)).embedding).toEqual({
			id,
			name: 'General Fund',
			runtime: `<script src="${ORIGIN}/embed.js" async></script>\n${PRE_UPGRADE_RESERVATION}`,
			element: `<bg-donate-form form="${id}"></bg-donate-form>`
		});
		const pinned = await load(`?embed=${id}`, session, {
			BETTER_AUTH_URL: 'https://donate.example.org'
		});
		expect(pinned.embedding?.runtime).toContain('src="https://donate.example.org/embed.js"');
	});

	it.each([
		['no key is set', { STRIPE_PUBLISHABLE_KEY: undefined, STRIPE_SECRET_KEY: undefined }],
		['a secret key is in the publishable slot', { STRIPE_PUBLISHABLE_KEY: 'sk_test_wrongslot' }],
		['a signing secret is in the key slot', { STRIPE_SECRET_KEY: 'whsec_wrongslot' }]
	])('is handed over while %s', async (_, slots) => {
		const id = await made();
		expect((await load(`?embed=${id}`, session, slots)).embedding?.id).toBe(id);
	});

	it('is of a form on this list alone: none for one that is archived, a page’s or unknown', async () => {
		const archived = await made({ status: 'live' });
		await archiveForm(db, archived);
		const { formId } = await ensureDonationPage(db);
		for (const id of ['', 'frm_nosuchform', archived, formId]) {
			expect((await load(`?embed=${id}`)).embedding, id || '(empty)').toBeNull();
		}
	});
});

describe('whether forms take gifts', () => {
	it('is read off the processor, and one that works is enough', async () => {
		expect((await load()).giftsBlocked).toBe(false);
		const paypalHalfSet = { PAYPAL_CLIENT_ID: 'client', PAYPAL_CLIENT_SECRET: 'secret' };
		expect((await load('', session, paypalHalfSet)).giftsBlocked).toBe(false);
		const none = {
			STRIPE_PUBLISHABLE_KEY: undefined,
			STRIPE_SECRET_KEY: undefined,
			STRIPE_WEBHOOK_SECRET: undefined
		};
		expect((await load('', session, none)).giftsBlocked).toBe(true);
	});

	it('is no with no organization details saved, and the list and Create form still work', async () => {
		await run(stmt('delete from org_profile'));
		expect((await create()).status).toBe(303);
		const { rows, giftsBlocked } = await load();
		expect(rows).toMatchObject([{ id: NEW_ID, status: 'live' }]);
		expect(giftsBlocked).toBe(true);
	});
});

describe('Create form', () => {
	it('is asked on its own address, with the programs still offered', async () => {
		await program(WATER);
		await program('019fb700-0000-7000-8000-000000000202', 'Legacy appeal', true);

		expect((await load()).creating).toBeNull();
		const { creating } = await load('?new');
		expect(creating?.newId).toMatch(/^frm_/);
		expect(creating?.programs).toEqual([{ value: WATER, label: 'Clean Water' }]);
	});

	it('makes an active form with the defaults under the id the page minted, and opens its editor', async () => {
		await program(WATER);
		const newId = (await load('?new')).creating?.newId ?? '';

		const answer = await create({ program_id: WATER, new_id: newId });

		expect(answer.status).toBe(303);
		expect(answer.headers.get('location')).toBe(`${LIST}/${newId}`);
		// the editor says the form was created off this marker.
		const opened = new Request(`${ORIGIN}${LIST}/${newId}`, {
			headers: { cookie: withFlash(session, answer) }
		});
		expect((await takeFlash(opened, SAVED_FLASH))?.marker).toBe('created');
		expect(await readForm(db, newId)).toMatchObject({
			name: 'in example.org',
			status: 'live',
			programMode: 'pinned',
			programId: WATER,
			allowedOrigins: [],
			minMinor: 100,
			maxMinor: 1_000_000,
			suggestedAmounts: [2500, 5000, 10_000, 25_000, 50_000]
		});
	});

	it('makes one form of two presses', async () => {
		expect((await create()).status).toBe(303);
		expect((await create()).status).toBe(303);
		expect((await readForms(db)).map((form) => form.id)).toEqual([NEW_ID]);
	});

	it('keeps the program chosen when the tag is refused, and writes nothing', async () => {
		await program(WATER);
		const result = await refusal(await create({ name: '  ', program_id: WATER }), 400);
		expect(Object.keys(result.error ?? {})).toEqual(['name']);
		expect(result.initialValue).toMatchObject({ program_id: WATER });
		expect(await readForms(db)).toEqual([]);
	});

	it('refuses a program no longer offered at its box, and keeps the tag', async () => {
		await program(WATER, 'Clean Water', true);
		const result = await refusal(await create({ program_id: WATER }), 400);
		expect(result.error).toEqual({ program_id: ['Choose an active program.'] });
		expect(result.initialValue).toMatchObject({ name: 'in example.org' });
		expect(await readForms(db)).toEqual([]);
	});

	it('refuses a press that carried no id, in words over the form', async () => {
		const result = await refusal(await create({ new_id: '' }), 400);
		expect(result.error?.['']?.[0]).toContain('Reload it');
		expect(await readForms(db)).toEqual([]);
	});

	it('keeps what was typed when the write fails, and says nothing was saved', async () => {
		const result = await refusal(await withoutForms(() => create()), 500);
		expect(result.error?.['']?.[0]).toContain('nothing was saved');
		expect(result.initialValue).toMatchObject({ name: 'in example.org', new_id: NEW_ID });
	});
});

describe('Disable', () => {
	it('is asked about an active form of this list, and says why about any other', async () => {
		const active = await made({ status: 'live' });
		const inactive = await made();
		const archived = await made({ status: 'live' });
		await archiveForm(db, archived);
		const { formId } = await ensureDonationPage(db);

		expect(await load(`?disable=${active}`)).toMatchObject({
			disabling: { id: active, name: 'General Fund' },
			undisabled: null
		});
		expect((await readForm(db, active))?.status).toBe('live');
		const gone = 'this form has been archived, or it no longer exists.';
		for (const [id, why] of [
			[inactive, 'this form is already inactive.'],
			[formId, 'belongs to your Home page'],
			[archived, gone],
			['frm_nosuchform', gone]
		] as const) {
			expect(await load(`?disable=${id}`), id).toMatchObject({
				disabling: null,
				undisabled: { id, inactive: id === inactive, refusal: expect.stringContaining(why) }
			});
		}
	});

	it('answers on the list under the filter it was pressed from, and says so once', async () => {
		const id = await made({ status: 'live' });

		const answer = await disable(id, `?status=active&disable=${id}`);

		expect(answer.status).toBe(303);
		expect(answer.headers.get('location')).toBe(`${LIST}?status=active`);
		expect((await readForm(db, id))?.status).toBe('draft');

		const landed = await screenAt.get(`${LIST}?status=active`, withFlash(session, answer));
		expect(((await landed.json()) as Loaded).landed).toEqual({ id });
		expect(landed.headers.getSetCookie().join()).toMatch(/admin_saved=;.*max-age=0/i);
	});

	it('answers a second press on the same form as it did the first', async () => {
		const id = await made({ status: 'live' });
		for (const press of ['first', 'second']) {
			expect((await disable(id)).status, press).toBe(303);
			expect((await readForm(db, id))?.status, press).toBe('draft');
		}
	});

	it('refuses a form that is gone, archived or owned by a page, in words', async () => {
		const archived = await made({ status: 'live' });
		await archiveForm(db, archived);
		const { formId } = await ensureDonationPage(db);

		for (const id of ['frm_nosuchform', archived]) {
			const result = await refusal(await disable(id), 400);
			expect(result.error?.['']?.[0], id).toContain('Nothing was disabled');
		}
		const owned = await refusal(await disable(formId), 404);
		expect(owned.error?.['']?.[0]).toContain('belongs to your Home page');
		expect((await readForm(db, formId))?.status).toBe('live');
	});

	it('says so when the write fails, and leaves the form active', async () => {
		const id = await made({ status: 'live' });
		const result = await refusal(await withoutForms(() => disable(id)), 500);
		expect(result.error?.['']?.[0]).toContain('nothing was changed');
		expect((await readForm(db, id))?.status).toBe('live');
	});

	it('keeps the marker for the next load when the list can’t be read', async () => {
		const id = await made({ status: 'live' });
		const cookie = withFlash(session, await disable(id));

		const failed = await withoutForms(() => screenAt.get(LIST, cookie));

		expect(failed.status).toBe(500);
		expect(failed.headers.getSetCookie().join()).not.toContain('admin_saved');
		expect((await load('', cookie)).landed).toEqual({ id });
	});
});

it('sends a create and a disable with no session to sign in, and writes nothing', async () => {
	const id = await made({ status: 'live' });
	for (const answer of [await create({}, ''), await disable(id, undefined, '')]) {
		expect(answer.headers.get('location')).toMatch(/^\/login/);
	}
	expect((await readForms(db)).map((form) => [form.id, form.status])).toEqual([[id, 'live']]);
});

it('lets a member create a form and disable it', async () => {
	const member = await signInAsMember(db);
	expect((await load('?new', member)).creating).not.toBeNull();
	expect((await create({}, member)).status).toBe(303);
	expect((await readForm(db, NEW_ID))?.status).toBe('live');
	expect((await disable(NEW_ID, undefined, member)).status).toBe(303);
	expect((await readForm(db, NEW_ID))?.status).toBe('draft');
});

it('leaves a marker the editor is waiting on where it is', async () => {
	const sent = await redirectWithFlash(
		new Request(`${ORIGIN}${LIST}`),
		SAVED_FLASH,
		`${LIST}/${NEW_ID}`,
		'created'
	);
	const answer = await screenAt.get(LIST, withFlash(session, sent));
	expect(((await answer.json()) as Loaded).landed).toBeNull();
	expect(answer.headers.getSetCookie().join()).not.toContain('admin_saved');
});
