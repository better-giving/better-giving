import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import { createDb, type Db } from '$lib/server/db/client';
import { createImage } from '$lib/server/images/image.testing';
import { readProgram } from '$lib/server/programs/queries';
import { insertProgram, ORIGIN, PASSWORD, signIn } from '../program-routes.testing';
import { mountRoutes, type RouteRequester } from '../route-request.testing';
import { finishSetup } from '../webhook-routes.testing';
import * as layout from './_app';
import * as editor from './_app.admin.programs.$id';
import { client, first, run, stmt } from '$lib/server/db/database.testing';

// a db spec because every case here reads or writes a row. the chain is mounted rather than
// the loader or the action called, which is ../route-request.testing.ts's pattern: the session gate
// is a `middleware` on ./_app.tsx, so either called on its own runs with the gate above it never
// run.

/** the cause every case below is about. */
const PROGRAM_ID = 'prg_water00000001';
const SCREEN = `/admin/programs/${PROGRAM_ID}`;

const DETAILS_FORM = 'program-edit';
const ARCHIVE_FORM = 'program-archive';

let db: Db;
let request: RouteRequester;
let bindings: Env;
let session: string;

beforeAll(async () => {
	db = createDb(client);
	bindings = await finishSetup(PASSWORD);
	const mounted = mountRoutes([
		{ path: undefined, module: layout },
		{ path: 'admin/programs/:id', module: editor }
	]);
	request = (incoming, options) => mounted(incoming, { env: bindings, ...options });
	session = await signIn(db);
});

beforeEach(async () => {
	await run(stmt('delete from form'));
	await run(stmt('delete from program'));
	await insertProgram({ id: PROGRAM_ID, name: 'Clean Water', description: 'Wells in the east.' });
});

/** what the screen is handed, off one request through the chain the deployment serves it under. */
type Loaded = {
	id: string;
	name: string;
	description: string | null;
	status: string;
	archived: boolean;
	publicUrl: string;
	editor: { name: string; description: string; goal_mode: string; goal_minor: string } | null;
	imageId: string | null;
	landed: 'created' | 'details' | 'archived' | null;
	confirmArchive: boolean;
	version: number;
};

function visit(options: { id?: string; query?: string; flash?: string } = {}): Promise<Response> {
	const { id = PROGRAM_ID, query = '', flash = '' } = options;
	const cookie = [session, flash].filter((value) => value !== '').join('; ');
	return request(new Request(`${ORIGIN}/admin/programs/${id}${query}`, { headers: { cookie } }), {
		env: bindings
	});
}

async function load(options: Parameters<typeof visit>[0] = {}): Promise<Loaded> {
	const response = await visit(options);
	expect(response.status).toBe(200);
	return (await response.json()) as Loaded;
}

type Failure = {
	status: number;
	valid: boolean;
	errors: Record<string, string[]>;
	message?: string;
};
type Redirected = { status: number; location: string | null; cookie: string | null };

/**
 * the version a page drawn this moment carries: the row's own `updated_at`, read past drizzle.
 * `0` when no row answers; the fixture row is inserted at `0` too.
 */
async function drawnNow(id: string): Promise<string> {
	const row = await first<{ updated_at: number }>(
		stmt('select updated_at from program where id = ?', id)
	);
	return String(row?.updated_at ?? 0);
}

async function post(
	form: string,
	fields: Record<string, string> = {},
	id = PROGRAM_ID,
	version?: string
): Promise<{ redirect?: Redirected; failure?: Failure }> {
	const body = new FormData();
	body.set(WHICH_FORM, form);
	body.set(RECORD_VERSION, version ?? (await drawnNow(id)));
	// the photo's and the goal's boxes are in the details form on every save: no photo and no goal
	// unless a case sets one.
	if (form === DETAILS_FORM) {
		body.set('image_id', '');
		body.set('goal_mode', 'none');
		body.set('goal_minor', '');
	}
	for (const [field, value] of Object.entries(fields)) body.set(field, value);

	const response = await request(
		new Request(`${ORIGIN}/admin/programs/${id}`, {
			method: 'POST',
			headers: { cookie: session },
			body
		}),
		{ env: bindings }
	);

	if (response.status === 303) {
		return {
			redirect: {
				status: response.status,
				location: response.headers.get('Location'),
				cookie: response.headers.get('Set-Cookie')
			}
		};
	}

	const answered = (await response.json()) as {
		form: { result: { status?: string; error?: Record<string, string[]> } };
	};
	const keyed = answered.form.result.error ?? {};
	const banner = keyed['']?.at(-1);
	return {
		failure: {
			status: response.status,
			valid: answered.form.result.status !== 'error',
			errors: Object.fromEntries(Object.entries(keyed).filter(([field]) => field !== '')),
			...(banner === undefined ? {} : { message: banner })
		}
	};
}

/** the cookie pair a redirect handed the browser, ready to send back on the next request. */
function held(cookie: string | null | undefined): string {
	return cookie?.split(';')[0] ?? '';
}

/** retires the cause past the queries, so the thing under test is not what set it up. */
async function archiveInPlace(): Promise<void> {
	await run(
		stmt(`update program set archived_at = 1, status = 'archived' where id = ?`, PROGRAM_ID)
	);
}

/** an image stored the way the images route stores one. */
function stored(): Promise<string> {
	return createImage(
		db,
		{ kind: 'photo', contentType: 'image/webp', width: 800, height: 800, alt: null },
		new Uint8Array([1])
	);
}

describe('/admin/programs/[id] load', () => {
	it('seeds the boxes from the row, with the description as text rather than null', async () => {
		// `null` is the column and `''` is the box: a box seeded from `null` would show the word.
		await run(stmt('update program set description = null where id = ?', PROGRAM_ID));
		const loaded = await load();
		expect(loaded.editor).toEqual({
			name: 'Clean Water',
			description: '',
			goal_mode: 'none',
			goal_minor: ''
		});
	});

	it('opens with no message under any box, on a cause nobody has typed into', async () => {
		// a form seeded from a record reports no error until it is submitted: messages reach a form
		// only through the result an action returned (`$lib/admin/use-admin-form.ts`).
		const loaded = await load();
		expect(loaded.landed).toBeNull();
	});

	it('draws a record rather than an editor once the cause is archived', async () => {
		// `updateProgram` refuses an archived row at its `where`, so a box here would be one whose
		// button never works — and there is no un-archive.
		await archiveInPlace();
		const loaded = await load();
		expect(loaded.archived).toBe(true);
		expect(loaded.editor).toBeNull();
		expect(loaded.status).toBe('archived');
	});

	it('names the public page on the origin it was asked on, archived or not', async () => {
		const address = `${ORIGIN}/programs/${PROGRAM_ID}`;
		expect((await load()).publicUrl).toBe(address);
		// an archived program's page is still there to open: it tells donors it is closed.
		await archiveInPlace();
		expect((await load()).publicUrl).toBe(address);
	});

	it('answers a 404 naming the id for a cause that is not there', async () => {
		// a wrong id in the address bar is a typo or a stale bookmark rather than a broken
		// deployment, so the sentence names it and points at the list.
		const response = await visit({ id: 'prg_nosuchcause01' });
		expect(response.status).toBe(404);
		expect(await response.text()).toContain('/admin/programs');
	});

	it('hands over the photo’s id, and null for a cause with none', async () => {
		expect((await load()).imageId).toBeNull();
		const photo = await stored();
		await run(stmt('update program set image_id = ? where id = ?', photo, PROGRAM_ID));
		expect((await load()).imageId).toBe(photo);
	});

	it('offers the archive confirmation only from the address that asks for it', async () => {
		expect((await load()).confirmArchive).toBe(false);
		expect((await load({ query: '?confirm=archive' })).confirmArchive).toBe(true);
	});

	it('never offers it for a cause that is already archived', async () => {
		// the action would refuse it, so a panel asking about it is a question with one wrong answer.
		await archiveInPlace();
		expect((await load({ query: '?confirm=archive' })).confirmArchive).toBe(false);
	});
});

describe('/admin/programs/[id] save', () => {
	it('writes both values and redirects back naming its own section', async () => {
		const { redirect } = await post(DETAILS_FORM, { name: 'Water', description: 'wells' });
		expect(redirect?.status).toBe(303);
		expect(redirect?.location).toBe(SCREEN);
		expect(await readProgram(db, PROGRAM_ID)).toMatchObject({
			name: 'Water',
			description: 'wells'
		});

		// the marker is what the screen's toast is told from, and it is read once.
		const landed = await visit({ flash: held(redirect?.cookie) });
		expect(await landed.json()).toMatchObject({ landed: 'details' });
		expect(landed.headers.getSetCookie().join()).toMatch(/admin_saved=;.*Max-Age=0/);
	});

	it('saves a goal and seeds its boxes with it, and refuses one of nothing under the amount', async () => {
		const details = { name: 'Water', description: 'wells', goal_mode: 'fixed' };
		await post(DETAILS_FORM, { ...details, goal_minor: '25,000' });
		expect((await load()).editor).toMatchObject({ goal_mode: 'fixed', goal_minor: '25,000' });

		const { failure } = await post(DETAILS_FORM, { ...details, goal_minor: '0' });
		expect(failure?.status).toBe(400);
		expect(Object.keys(failure?.errors ?? {})).toEqual(['goal_minor']);
		expect((await load()).editor).toMatchObject({ goal_minor: '25,000' });
	});

	it('refuses a blank description under its box, and writes nothing', async () => {
		const { failure } = await post(DETAILS_FORM, { name: 'Water', description: '  ' });
		expect(failure?.status).toBe(400);
		expect(Object.keys(failure?.errors ?? {})).toEqual(['description']);
		expect(await readProgram(db, PROGRAM_ID)).toMatchObject({ name: 'Clean Water' });
	});

	it('refuses a name another cause already carries, under the box holding it', async () => {
		await insertProgram({ id: 'prg_gala0000000001', name: 'Gala' });
		const { failure } = await post(DETAILS_FORM, {
			name: 'Gala',
			description: 'Wells in the east.'
		});
		expect(failure?.status).toBe(400);
		expect(failure?.errors.name?.at(-1)).toBe('A program with this name already exists.');
		expect(await readProgram(db, PROGRAM_ID)).toMatchObject({ name: 'Clean Water' });
	});

	it('lets a cause keep its own name while its description changes', async () => {
		// the index is over one column, so a row rewriting its own name is not a repeat of itself.
		const { redirect } = await post(DETAILS_FORM, {
			name: 'Clean Water',
			description: 'wells in the east'
		});
		expect(redirect?.status).toBe(303);
		expect(await readProgram(db, PROGRAM_ID)).toMatchObject({ description: 'wells in the east' });
	});

	it('says the row has gone rather than writing an archived cause back into shape', async () => {
		// nothing in this app clears `archived_at`, so an update that landed on a retired cause
		// would leave one renamed by somebody who believed they had brought it back.
		await archiveInPlace();
		const { failure } = await post(DETAILS_FORM, {
			name: 'Water',
			description: 'Wells in the east.'
		});
		expect(failure?.status).toBe(400);
		expect(failure?.message).toContain('archived');
		expect(await readProgram(db, PROGRAM_ID)).toMatchObject({ name: 'Clean Water' });
	});
});

describe('/admin/programs/[id] save — the photo', () => {
	it('stores an uploaded photo’s id', async () => {
		const photo = await stored();
		const { redirect } = await post(DETAILS_FORM, {
			name: 'Clean Water',
			description: 'Wells in the east.',
			image_id: photo
		});
		expect(redirect?.status).toBe(303);
		expect((await readProgram(db, PROGRAM_ID))?.imageId).toBe(photo);
	});

	it('replaces one photo with another', async () => {
		await post(DETAILS_FORM, {
			name: 'Clean Water',
			description: 'Wells in the east.',
			image_id: await stored()
		});
		const next = await stored();
		const { redirect } = await post(DETAILS_FORM, {
			name: 'Clean Water',
			description: 'Wells in the east.',
			image_id: next
		});
		expect(redirect?.status).toBe(303);
		expect((await readProgram(db, PROGRAM_ID))?.imageId).toBe(next);
	});

	it('clears the photo on an empty box', async () => {
		await post(DETAILS_FORM, {
			name: 'Clean Water',
			description: 'Wells in the east.',
			image_id: await stored()
		});
		const { redirect } = await post(DETAILS_FORM, {
			name: 'Clean Water',
			description: 'Wells in the east.',
			image_id: ''
		});
		expect(redirect?.status).toBe(303);
		expect((await readProgram(db, PROGRAM_ID))?.imageId).toBeNull();
	});

	it('refuses an id no stored image has at the photo box, and writes nothing', async () => {
		const unknown = '019fb700-0000-7000-8000-00000000dead';
		const { failure } = await post(DETAILS_FORM, {
			name: 'Water',
			description: 'Wells in the east.',
			image_id: unknown
		});
		expect(failure?.status).toBe(400);
		expect(failure?.errors.image_id?.at(-1)).toContain(
			`No stored photo has the id "${unknown.slice(0, 32)}`
		);
		expect(await readProgram(db, PROGRAM_ID)).toMatchObject({ name: 'Clean Water', imageId: null });
	});
});

describe('/admin/programs/[id] — a save from a page drawn before another save', () => {
	it('refuses it at a 409 saying to reload, and writes nothing', async () => {
		const tab = await load();
		const first = await post(DETAILS_FORM, { name: 'Water', description: 'wells' });
		expect(first.redirect?.status).toBe(303);

		const { failure, redirect } = await post(
			DETAILS_FORM,
			{
				name: 'Clean Water',
				description: 'Wells in the east, and the north.',
				image_id: await stored()
			},
			PROGRAM_ID,
			String(tab.version)
		);
		expect(redirect).toBeUndefined();
		expect(failure?.status).toBe(409);
		expect(failure?.valid).toBe(false);
		expect(failure?.errors).toEqual({});
		expect(failure?.message).toContain(
			'Nothing was saved: this program has changed since this page was opened.'
		);
		expect(failure?.message).toContain('Reload the page');
		expect(await readProgram(db, PROGRAM_ID)).toMatchObject({
			name: 'Water',
			description: 'wells',
			imageId: null
		});
	});
});

describe('/admin/programs/[id] archive', () => {
	it('sets the status and the timestamp together, and reports where it lands', async () => {
		const { redirect } = await post(ARCHIVE_FORM);
		expect(redirect?.status).toBe(303);
		expect(redirect?.location).toBe(SCREEN);

		const row = await readProgram(db, PROGRAM_ID);
		expect(row?.status).toBe('archived');
		expect(row?.archivedAt).not.toBeNull();

		const landed = await load({ flash: held(redirect?.cookie) });
		expect(landed.landed).toBe('archived');
	});

	it('refuses a second press rather than moving the timestamp', async () => {
		await post(ARCHIVE_FORM);
		const before = (await readProgram(db, PROGRAM_ID))?.archivedAt;

		const { failure } = await post(ARCHIVE_FORM);
		expect(failure?.status).toBe(400);
		expect(failure?.message).toContain('already archived');
		expect((await readProgram(db, PROGRAM_ID))?.archivedAt).toEqual(before);
	});

	it('refuses a body naming no form on this screen', async () => {
		// the body has to say which of this screen's two submissions it is: picking one by guessing
		// is picking which columns to replace.
		const body = new FormData();
		body.set('name', 'Water');
		const response = await request(
			new Request(`${ORIGIN}${SCREEN}`, {
				method: 'POST',
				headers: { cookie: session },
				body
			}),
			{ env: bindings }
		);
		expect(response.status).toBe(400);
		expect(await response.text()).toContain(WHICH_FORM);
	});
});
