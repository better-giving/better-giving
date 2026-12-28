import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WHICH_FORM } from '$lib/forms/definition';
import { createDb, type Db } from '$lib/server/db/client';
import { client, run, stmt } from '$lib/server/db/database.testing';
import { createImage } from '$lib/server/images/image.testing';
import { insertPage, SETTINGS } from '$lib/server/pages/page-row.testing';
import { readProgram, readPrograms } from '$lib/server/programs/queries';
import { defaultCampaign } from '$lib/page/defaults';
import { insertProgram, ORIGIN, PASSWORD, signIn } from '../program-routes.testing';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import { finishSetup } from '../webhook-routes.testing';
import * as layout from './_app';
import * as editor from './_app.admin.programs.$id';
import * as list from './_app.admin.programs._index';

// a db spec because every case here reads or writes a row. the chain is mounted rather than the
// loader or the action called, which is ../route-request.testing.ts's pattern: the session gate is a
// `middleware` on ./_app.tsx, so either called on its own runs with the gate above it never run.
//
// what holds a program and what a delete leaves of it is
// $lib/server/programs/queries.db.spec.ts's; what is here is what each answer says to the screen.

const LIST = '/admin/programs';
const WATER = 'prg_water00000001';
const NEW_ID = '019fb700-0000-7000-8000-000000000401';

let db: Db;
let request: RouteRequester;
let bindings: Env;
let session: string;

beforeAll(async () => {
	db = createDb(client);
	bindings = await finishSetup(PASSWORD);
	const mounted = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/programs', module: list }
	]);
	request = (incoming, options) => mounted(incoming, { env: bindings, ...options });
	session = await signIn(db);
});

beforeEach(async () => {
	for (const table of ['page', 'form', 'program']) await run(stmt(`delete from ${table}`));
});

/** what the screen is handed, off one request through the chain the deployment serves it under. */
type Loaded = {
	programs: {
		id: string;
		name: string;
		imageId: string | null;
		status: string;
		kept: boolean;
	}[];
	newId: string;
	deleting: { id: string } | null;
	landed: { outcome: string; id: string | null } | null;
};

function visit({ flash = '', query = '' } = {}): Promise<Response> {
	const cookie = [session, flash].filter((value) => value !== '').join('; ');
	return request(new Request(`${ORIGIN}${LIST}${query}`, { headers: { cookie } }), {
		env: bindings
	});
}

async function load(options: Parameters<typeof visit>[0] = {}): Promise<Loaded> {
	const response = await visit(options);
	expect(response.status).toBe(200);
	return (await response.json()) as Loaded;
}

function post(form: string, fields: Record<string, string>): Promise<Response> {
	const body = new FormData();
	body.set(WHICH_FORM, form);
	for (const [field, value] of Object.entries(fields)) body.set(field, value);
	return request(
		new Request(`${ORIGIN}${LIST}`, { method: 'POST', headers: { cookie: session }, body }),
		{ env: bindings }
	);
}

const create = (id: string) => post('program-create', { new_id: id });
const remove = (id: string) => post('program-delete', { program_id: id });

/** the cookie pair a redirect handed the browser, ready to send back on the next request. */
const flashOf = (response: Response) => response.headers.get('Set-Cookie')?.split(';')[0] ?? '';

/** what a refused press says over the whole form. */
async function refusal(response: Response): Promise<string | undefined> {
	const answered = (await response.json()) as {
		form: { result: { error?: Record<string, string[]> } };
	};
	return answered.form.result.error?.['']?.at(-1);
}

/** `press` answered while the database refuses every `write` to a program. */
async function refusing(write: 'insert' | 'delete', press: () => Promise<Response>) {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	await run(
		stmt(`create trigger refuse_write before ${write} on program
		      begin select raise(abort, 'refused'); end`)
	);
	try {
		return await press();
	} finally {
		await run(stmt('drop trigger refuse_write'));
	}
}

/** a campaign whose donation form is pinned to `programId`. */
const campaignFor = (programId: string) =>
	insertPage(db, 'campaign', defaultCampaign(), {
		settings: { ...SETTINGS, programMode: 'pinned', programId }
	});

describe('/admin/programs load', () => {
	it('lists the newest first and the archived last, each with its photo’s id and status', async () => {
		const photo = await createImage(
			db,
			{ kind: 'photo', contentType: 'image/webp', width: 1200, height: 300, alt: null },
			new Uint8Array([1])
		);
		await insertProgram({ id: 'prg_gala0000000001', name: 'Gala', archived: true, createdAt: 3 });
		await insertProgram({ id: 'prg_appeal00000001', name: 'Appeal', createdAt: 1 });
		await insertProgram({ id: WATER, name: 'Clean Water', createdAt: 2 });
		await run(stmt('update program set image_id = ? where id = ?', photo, WATER));

		expect((await load()).programs).toEqual([
			{ id: WATER, name: 'Clean Water', imageId: photo, status: 'active', kept: false },
			{ id: 'prg_appeal00000001', name: 'Appeal', imageId: null, status: 'active', kept: false },
			{ id: 'prg_gala0000000001', name: 'Gala', imageId: null, status: 'archived', kept: false }
		]);
	});

	it('asks about a delete only at the address naming a program on the list', async () => {
		await insertProgram({ id: WATER, name: 'Clean Water' });
		expect((await load()).deleting).toBeNull();
		expect((await load({ query: `?delete=${WATER}` })).deleting).toMatchObject({ id: WATER });
		expect((await load({ query: '?delete=prg_nosuchcause01' })).deleting).toBeNull();
	});

	it('marks an archived one still in use, and asks about no delete of it', async () => {
		await insertProgram({ id: WATER, name: 'Clean Water', archived: true });
		await insertProgram({ id: 'prg_appeal00000001', name: 'Appeal' });
		await campaignFor(WATER);
		await campaignFor('prg_appeal00000001');

		const loaded = await load({ query: `?delete=${WATER}` });

		// an active one in use can still be deleted, which archives it.
		expect(loaded.programs.map(({ id, kept }) => [id, kept])).toEqual([
			['prg_appeal00000001', false],
			[WATER, true]
		]);
		expect(loaded.deleting).toBeNull();
	});
});

describe('/admin/programs create', () => {
	it('makes New Program from one press and opens its editor', async () => {
		const response = await create((await load()).newId);
		const [made] = await readPrograms(db);
		expect(made?.name).toBe('New Program');
		expect(response.status).toBe(303);
		expect(response.headers.get('Location')).toBe(`${LIST}/${made?.id}`);

		// the editor is told what led to it, for its toast
		const programs = mountRoutes([
			{ path: undefined, module: layout },
			{ path: 'admin/programs/:id', module: editor }
		]);
		const opened = await programs(
			new Request(`${ORIGIN}${LIST}/${made?.id}`, {
				headers: { cookie: `${session}; ${flashOf(response)}` }
			}),
			{ env: bindings }
		);
		expect(await opened.json()).toMatchObject({ landed: 'created' });
	});

	it('makes one program of two presses of one page, both landing in its editor', async () => {
		const pressed = await Promise.all([create(NEW_ID), create(NEW_ID)]);
		expect(pressed.map((response) => response.headers.get('Location'))).toEqual([
			`${LIST}/${NEW_ID}`,
			`${LIST}/${NEW_ID}`
		]);
		expect(await readPrograms(db)).toHaveLength(1);
	});

	it('refuses a body with no readable id, and makes nothing', async () => {
		const response = await create('');
		expect(response.status).toBe(400);
		expect(await refusal(response)).toContain('Nothing was created');
		expect(await readPrograms(db)).toEqual([]);
	});

	it('says a failed create saved nothing', async () => {
		const response = await refusing('insert', () => create(NEW_ID));
		expect(response.status).toBe(500);
		expect(await refusal(response)).toBe(
			'Creating a program failed and nothing was saved. Try again.'
		);
	});
});

describe('/admin/programs delete', () => {
	it('deletes a program nothing uses, and says so once back on the list', async () => {
		await insertProgram({ id: WATER, name: 'Clean Water' });
		const response = await remove(WATER);
		expect(response.status).toBe(303);
		expect(response.headers.get('Location')).toBe(LIST);
		expect(await readProgram(db, WATER)).toBeNull();

		// the marker is what the screen's toast is told from, and it is read once.
		const landed = await visit({ flash: flashOf(response) });
		expect(await landed.json()).toMatchObject({ landed: { outcome: 'deleted', id: null } });
		expect(landed.headers.getSetCookie().join()).toMatch(/admin_saved=;.*Max-Age=0/);
	});

	it('archives one put to use after the list was drawn, and names its row', async () => {
		await insertProgram({ id: WATER, name: 'Clean Water' });
		await load({ query: `?delete=${WATER}` });
		await campaignFor(WATER);

		const response = await remove(WATER);
		expect(response.status).toBe(303);
		expect(await readProgram(db, WATER)).toMatchObject({ status: 'archived' });
		expect((await load({ flash: flashOf(response) })).landed).toEqual({
			outcome: 'archived',
			id: WATER
		});
	});

	it('refuses one archived already and still in use, saying why it stays', async () => {
		await insertProgram({ id: WATER, name: 'Clean Water', archived: true });
		await campaignFor(WATER);
		const response = await remove(WATER);
		expect(response.status).toBe(409);
		expect(await refusal(response)).toBe(
			'A gift, form or campaign uses this program, so it stays archived.'
		);
	});

	it('says a failed delete changed nothing', async () => {
		await insertProgram({ id: WATER, name: 'Clean Water' });
		const response = await refusing('delete', () => remove(WATER));
		expect(response.status).toBe(500);
		expect(await refusal(response)).toBe(
			'Deleting this program failed and nothing was changed. Try again.'
		);
		expect(await readProgram(db, WATER)).toMatchObject({ status: 'active' });
	});

	it('answers a second press as deleted, which is what it asked for', async () => {
		await insertProgram({ id: WATER, name: 'Clean Water' });
		await remove(WATER);
		expect((await load({ flash: flashOf(await remove(WATER)) })).landed?.outcome).toBe('deleted');
	});
});
