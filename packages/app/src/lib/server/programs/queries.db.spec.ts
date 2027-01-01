import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { uuidv7 } from 'uuidv7';
import { defaultCampaign, defaultDonationPage } from '../../page/defaults';
import { createDb, type Db } from '../db/client';
import { createImage, stored } from '../images/image.testing';
import { ensureDonationPage } from '../pages/donation-page';
import { heroShowing, insertPage, SETTINGS } from '../pages/page-row.testing';
import { parseProgramInput, type ParsedProgram } from './program-input';
import {
	archiveProgram,
	createNewProgram,
	readActivePrograms,
	readProgram,
	readKeptPrograms,
	readPrograms,
	removeProgram,
	updateProgram
} from './queries';
import { client, first, run, stmt } from '$lib/server/db/database.testing';

// a real database, over the committed migrations — so the unique index on `name`, the
// not-blank check and `STRICT` are the deployed ones rather than a schema rebuilt from a
// snapshot.
//
// the `program` table object is not imported here. every read and write of it lives in
// ./queries.ts, and the two probes that reach past drizzle do it through `client` on purpose: a
// unique index is a property of the database, and a timestamp backdated for a test is a write no
// query in this module offers.

let db: Db;

/**
 * a submission that parses, which is the only thing `updateProgram` takes.
 *
 * the brand is what makes that hard to skip — a hand-built literal of the same shape does not
 * compile — so a fixture goes through the parser the action goes through.
 */
function input(
	name: string,
	description = 'What it is for.',
	goal: { goal_mode: string; goal_minor: string } = { goal_mode: 'none', goal_minor: '' }
): ParsedProgram {
	const result = parseProgramInput({ name, description, ...goal });
	if (!result.ok) throw new Error(`fixture did not parse: ${JSON.stringify(result.errors)}`);
	return result.value;
}

/** a cause called `name`, made by the one create there is and then named past drizzle. */
async function made(name: string, description: string | null = null) {
	const id = uuidv7();
	await createNewProgram(db, id);
	await run(
		stmt('update program set name = ?, description = ? where id = ?', name, description, id)
	);
	const row = await readProgram(db, id);
	if (row === null) throw new Error(`the fixture cause \`${name}\` was not made`);
	return row;
}

/**
 * how many programs the committed `migrations/` leave behind, read before any test writes one.
 *
 * a program is an organisation's own cause and no fork shares one, so the migrations seed none —
 * the same reason `migrations/` seeds no form. captured rather than assumed, because a seeded row
 * would silently change what every ordering assertion below is reading.
 */
let programsAfterMigrating: number;

beforeAll(async () => {
	// the request-path constructor, not a fixture: what these tests exercise is what `requestDb`
	// builds for every request (src/request-context.ts).
	db = createDb(client);
	const count = await first<{ n: number }>(stmt('select count(*) as n from program'));
	programsAfterMigrating = count?.n ?? -1;
});

// storage is isolated per file rather than per test, so a program written by one `it` is visible
// to the next. every case starts from an empty table.
beforeEach(async () => {
	for (const table of ['page', 'pledge', 'donation', 'form', 'program']) {
		await run(stmt(`delete from ${table}`));
	}
});

it('the migrations seed no program, so a deployment starts with none', () => {
	expect(programsAfterMigrating).toBe(0);
});

describe('createNewProgram', () => {
	it('makes an active cause called New Program under the id it is given', async () => {
		const id = uuidv7();
		await createNewProgram(db, id);
		expect(await readProgram(db, id)).toMatchObject({
			name: 'New Program',
			description: null,
			status: 'active',
			archivedAt: null
		});
	});

	it('makes one cause of two presses carrying one id', async () => {
		const id = uuidv7();
		await Promise.all([createNewProgram(db, id), createNewProgram(db, id)]);
		await createNewProgram(db, id);
		expect(await readPrograms(db)).toHaveLength(1);
	});

	it('makes a cause of each of two pages pressed at once, numbering the one that lost the name', async () => {
		await Promise.all([createNewProgram(db, uuidv7()), createNewProgram(db, uuidv7())]);
		expect((await readPrograms(db)).map((p) => p.name).sort()).toEqual([
			'New Program',
			'New Program 2'
		]);
	});

	it('numbers the name past every one taken, an archived cause’s and another case’s too', async () => {
		// the unique index compares `collate nocase` over every row, archived ones included.
		const retired = await made('new program');
		await archiveProgram(db, retired.id);
		await made('New Program 2');

		const id = uuidv7();
		await createNewProgram(db, id);
		expect((await readProgram(db, id))?.name).toBe('New Program 3');
	});

	it('gives up on a name the database keeps refusing', async () => {
		// a trigger's own `raise` carries another code, so this one breaks a unique column instead.
		await run(stmt('create table taken (name text unique)'));
		await run(stmt("insert into taken values ('x')"));
		await run(
			stmt(`create trigger refuse_name before insert on program
			      begin insert into taken values ('x'); end`)
		);
		// one that never gave up would hold the event loop, so no timeout would end the case.
		const insert = db.insert.bind(db);
		const inserts = vi.spyOn(db, 'insert').mockImplementation((table) => {
			if (inserts.mock.calls.length > 20) throw new Error('never gave up');
			return insert(table);
		});
		try {
			await expect(createNewProgram(db, uuidv7())).rejects.toThrow('insert into "program"');
		} finally {
			await run(stmt('drop trigger refuse_name'));
			await run(stmt('drop table taken'));
		}
		expect(await readPrograms(db)).toEqual([]);
	});
});

describe('readProgram', () => {
	it('hands back the program that was stored', async () => {
		const created = await made('Clean Water', 'wells');
		expect(await readProgram(db, created.id)).toEqual(created);
	});

	it('answers null for an id no program carries', async () => {
		expect(await readProgram(db, '019fb100-0000-7000-8000-00000000dead')).toBeNull();
	});

	it('still finds an archived program, unlike the active list', async () => {
		// the same split `readForm` and `readForms` draw: "that cause was retired" and "there is
		// no such cause" are different sentences, and a gift already recorded against an archived
		// program still has to render its name.
		const created = await made('Gala 2024');
		await archiveProgram(db, created.id);
		expect(await readProgram(db, created.id)).toMatchObject({ status: 'archived' });
	});
});

describe('readPrograms', () => {
	it('lists the newest first, with the archived ones after every active one', async () => {
		// neither the names nor the order these are written in could produce this list by accident.
		const ages = { Shelter: 2, Gala: 4, 'Clean Water': 3, Appeal: 1 };
		for (const [name, createdAt] of Object.entries(ages)) {
			const { id } = await made(name);
			await run(stmt('update program set created_at = ? where id = ?', createdAt, id));
			if (name === 'Gala' || name === 'Appeal') await archiveProgram(db, id);
		}

		expect((await readPrograms(db)).map((p) => p.name)).toEqual([
			'Clean Water',
			'Shelter',
			'Gala',
			'Appeal'
		]);
	});

	it('carries the archived ones with their status and timestamp, not merely their names', async () => {
		const gala = await made('Gala');
		await archiveProgram(db, gala.id);
		const [row] = await readPrograms(db);
		expect(row).toMatchObject({ name: 'Gala', status: 'archived' });
		expect(row?.archivedAt).toBeInstanceOf(Date);
	});
});

describe('readActivePrograms', () => {
	it('leaves an archived program out, and names only what a picker renders', async () => {
		const gala = await made('Gala', 'not for donors');
		const water = await made('Clean Water', 'wells');
		await archiveProgram(db, gala.id);

		// the whole row is not returned and that is the claim: this list is served to a donor,
		// and a description staff wrote for themselves is not a donor-facing string.
		expect(await readActivePrograms(db)).toEqual([{ id: water.id, name: 'Clean Water' }]);
	});

	it('is empty on a deployment whose causes are all retired', async () => {
		const gala = await made('Gala');
		await archiveProgram(db, gala.id);
		expect(await readActivePrograms(db)).toEqual([]);
	});

	it('leaves out unnamed causes from createNewProgram until staff name them', async () => {
		const first = uuidv7();
		const second = uuidv7();
		await createNewProgram(db, first);
		await createNewProgram(db, second);
		expect(await readActivePrograms(db)).toEqual([]);

		await run(stmt('update program set name = ? where id = ?', 'New Programs Fund', second));
		expect(await readActivePrograms(db)).toEqual([{ id: second, name: 'New Programs Fund' }]);
	});
});

/** the version a page drawn this moment would carry, read past drizzle. */
async function at(id: string): Promise<Date> {
	const row = await first<{ updated_at: number }>(
		stmt('select updated_at from program where id = ?', id)
	);
	return new Date(row?.updated_at ?? 0);
}

describe('updateProgram', () => {
	it('writes both values and moves `updated_at`', async () => {
		// `updated_at` is unix ms, so a create and an update inside one millisecond carry one
		// value and a plain `>` would be flaky. the row is backdated first, which makes the
		// assertion about `$onUpdateFn` firing rather than about how fast the test ran.
		const created = await made('Clean Water');
		await run(stmt('update program set updated_at = 0 where id = ?', created.id));

		expect(
			await updateProgram(db, created.id, await at(created.id), input('Water', 'wells'), null)
		).toBe('saved');

		const after = await readProgram(db, created.id);
		expect(after).toMatchObject({ name: 'Water', description: 'wells' });
		expect(after?.updatedAt.getTime()).toBeGreaterThan(0);
	});

	it('sets a fixed goal, then a smart one in its place, then none', async () => {
		const { id } = await made('Clean Water');
		const save = async (goal_mode: string, goal_minor: string) => {
			const goal = { goal_mode, goal_minor };
			await updateProgram(db, id, await at(id), input('Clean Water', 'wells', goal), null);
			return readProgram(db, id);
		};

		expect(await save('fixed', '25,000')).toMatchObject({ goalMinor: 2_500_000, goalSmart: false });
		expect(await save('smart', '25,000')).toMatchObject({ goalMinor: null, goalSmart: true });
		expect(await save('none', '')).toMatchObject({ goalMinor: null, goalSmart: false });
	});

	it('refuses a name another cause already carries, and writes nothing', async () => {
		// two rows called "Clean Water" are two funds nobody can tell apart on a form's picker or in
		// a report.
		await made('Clean Water');
		const gala = await made('Gala');

		expect(await updateProgram(db, gala.id, await at(gala.id), input('Clean Water'), null)).toBe(
			'duplicate_name'
		);
		expect(await readProgram(db, gala.id)).toMatchObject({ name: 'Gala' });
	});

	it('refuses a rename that differs from another cause only in its capitals', async () => {
		await made('Clean water');
		const gala = await made('Gala');

		expect(await updateProgram(db, gala.id, await at(gala.id), input('Clean Water'), null)).toBe(
			'duplicate_name'
		);
		expect(await readProgram(db, gala.id)).toMatchObject({ name: 'Gala' });
	});

	it('lets a cause keep its own name while its description changes', async () => {
		// the index is over one column, so a row rewriting its own name is not a repeat of itself —
		// worth pinning, because a guard written as a read in front of the write would say it is.
		const water = await made('Clean Water', 'wells');
		expect(
			await updateProgram(
				db,
				water.id,
				await at(water.id),
				input('Clean Water', 'wells in the east'),
				null
			)
		).toBe('saved');
	});

	it('refuses a write drawn at a version the row has moved past, and writes nothing', async () => {
		// backdated for the reason the first case gives: the first save's own stamp must not be able
		// to land on the version both tabs were drawn at.
		const water = await made('Clean Water', 'wells');
		await run(stmt('update program set updated_at = 0 where id = ?', water.id));
		const drawn = new Date(0);

		expect(await updateProgram(db, water.id, drawn, input('Water', 'wells'), null)).toBe('saved');
		expect(await updateProgram(db, water.id, drawn, input('Clean Water', 'wells'), null)).toBe(
			'stale'
		);
		expect(await readProgram(db, water.id)).toMatchObject({ name: 'Water' });
	});

	it('reports an unknown id instead of writing anything', async () => {
		expect(
			await updateProgram(
				db,
				'019fb100-0000-7000-8000-00000000dead',
				new Date(0),
				input('Water'),
				null
			)
		).toBe('gone');
	});

	it('refuses an archived program, which no write here can bring back', async () => {
		// `archived_at` is cleared by nothing in this module, so an update that landed on a
		// retired row would leave a program `readActivePrograms` hides and `archiveProgram`
		// answers `false` about, renamed by somebody who thought they had restored it.
		const created = await made('Gala');
		await archiveProgram(db, created.id);

		expect(
			await updateProgram(db, created.id, await at(created.id), input('Gala 2025'), null)
		).toBe('gone');
		expect(await readProgram(db, created.id)).toMatchObject({ name: 'Gala' });
	});
});

describe('a cause’s photo', () => {
	const PHOTO = {
		kind: 'photo',
		contentType: 'image/webp',
		width: 400,
		height: 300,
		alt: null
	} as const;
	const photo = () => createImage(db, PHOTO, new Uint8Array([0x52, 0x49, 0x46, 0x46]));

	/** a cause made and given `imageId` as its photo, by the save the cause's screen makes. */
	async function showing(imageId: string) {
		const created = await made(`Clean Water ${imageId}`);
		const save = await updateProgram(
			db,
			created.id,
			await at(created.id),
			input(created.name),
			imageId
		);
		if (save !== 'saved') throw new Error(`the fixture photo was not put on: ${save}`);
		return created;
	}

	it('frees the photo a save replaces, row and bytes, and keeps the new one', async () => {
		const first = await photo();
		const cause = await showing(first);
		const second = await photo();

		expect(await updateProgram(db, cause.id, await at(cause.id), input(cause.name), second)).toBe(
			'saved'
		);
		expect(await stored(db, first)).toEqual({ row: false, bytes: false });
		expect(await stored(db, second)).toEqual({ row: true, bytes: true });
	});

	it('frees the photo a save takes off', async () => {
		const first = await photo();
		const cause = await showing(first);

		expect(await updateProgram(db, cause.id, await at(cause.id), input(cause.name), null)).toBe(
			'saved'
		);
		expect(await stored(db, first)).toEqual({ row: false, bytes: false });
	});

	it('keeps a photo it lets go of that a page still places', async () => {
		const first = await photo();
		const cause = await showing(first);
		await insertPage(db, 'campaign', heroShowing(first));

		expect(await updateProgram(db, cause.id, await at(cause.id), input(cause.name), null)).toBe(
			'saved'
		);
		expect(await stored(db, first)).toEqual({ row: true, bytes: true });
	});

	it('keeps the photo when the save is refused, the batch failing whole', async () => {
		await made('Gala');
		const first = await photo();
		const cause = await showing(first);

		expect(await updateProgram(db, cause.id, await at(cause.id), input('Gala'), null)).toBe(
			'duplicate_name'
		);
		expect(await readProgram(db, cause.id)).toMatchObject({ imageId: first });
		expect(await stored(db, first)).toEqual({ row: true, bytes: true });
	});
});

describe('archiveProgram', () => {
	it('sets the status and the timestamp together, in one statement', async () => {
		// two representations of one fact, and the app opens no interactive transaction to put two
		// statements inside: a program holding one without the other reads retired on a screen
		// and active to `readActivePrograms`.
		const created = await made('Gala');
		expect(await archiveProgram(db, created.id)).toBe(true);

		const row = await readProgram(db, created.id);
		expect(row?.status).toBe('archived');
		expect(row?.archivedAt).toBeInstanceOf(Date);
	});

	it('answers false for an id no program carries, and writes nothing', async () => {
		await made('Clean Water');
		expect(await archiveProgram(db, '019fb100-0000-7000-8000-00000000dead')).toBe(false);
		expect(await readActivePrograms(db)).toHaveLength(1);
	});

	it('answers false the second time, so a double press cannot move the timestamp', async () => {
		const created = await made('Gala');
		await archiveProgram(db, created.id);
		const first = (await readProgram(db, created.id))?.archivedAt;

		expect(await archiveProgram(db, created.id)).toBe(false);
		expect((await readProgram(db, created.id))?.archivedAt).toEqual(first);
	});
});

describe('removeProgram', () => {
	const statusOf = async (id: string) => (await readProgram(db, id))?.status ?? null;

	async function contact(): Promise<string> {
		const id = uuidv7();
		await run(
			stmt(
				`insert into contact (id, kind, display_name, created_at, updated_at)
				 values (?, 'individual', 'Maya Okafor', 0, 0)`,
				id
			)
		);
		return id;
	}

	/** a gift recorded against `programId`. */
	async function gift(programId: string): Promise<void> {
		await run(
			stmt(
				`insert into donation (id, contact_id, total_minor, currency, program_id, received_at, created_at)
				 values (?, ?, 5000, 'USD', ?, 0, 0)`,
				uuidv7(),
				await contact(),
				programId
			)
		);
	}

	/** a settings row, pinned to `programId` where one is given, and its id. */
	async function settings(programId: string | null): Promise<string> {
		const id = uuidv7();
		await run(
			stmt(
				`insert into form (id, name, revenue_account_id, currency, program_mode, program_id, created_at, updated_at)
				 values (?, 'General Fund', ?, 'USD', ?, ?, 0, 0)`,
				id,
				SETTINGS.revenueAccountId,
				programId === null ? 'none' : 'pinned',
				programId
			)
		);
		return id;
	}

	it('deletes a cause nothing names, and frees its photo', async () => {
		const other = await made('Gala');
		const cause = await made('Clean Water');
		const photo = await createImage(
			db,
			{ kind: 'photo', contentType: 'image/webp', width: 1200, height: 300, alt: null },
			new Uint8Array([1])
		);
		await run(stmt('update program set image_id = ? where id = ?', photo, cause.id));
		// a gift to another cause is not this one's.
		await gift(other.id);

		expect(await removeProgram(db, cause.id)).toBe('deleted');
		expect(await readProgram(db, cause.id)).toBeNull();
		expect(await stored(db, photo)).toEqual({ row: false, bytes: false });
		expect(await statusOf(other.id)).toBe('active');
	});

	it('deletes an archived cause nothing names', async () => {
		const cause = await made('Gala');
		await archiveProgram(db, cause.id);
		expect(await removeProgram(db, cause.id)).toBe('deleted');
		expect(await readProgram(db, cause.id)).toBeNull();
	});

	const HOLDERS: Record<string, (programId: string) => Promise<unknown>> = {
		'a gift': gift,
		'a form': settings,
		'a pledged gift': async (programId) => {
			const formId = await settings(null);
			await run(
				stmt(
					`insert into pledge (id, method, contact_id, currency, reference, ticker,
					                     shares_millionths, form_id, program_id, created_at)
					 values (?, 'stock', ?, 'USD', 'CFCP-AAPL-7Q2D', 'AAPL', 50000000, ?, ?, 0)`,
					uuidv7(),
					await contact(),
					formId,
					programId
				)
			);
		},
		'a campaign not published': (programId) =>
			insertPage(db, 'campaign', defaultCampaign(), {
				settings: { programMode: 'pinned', programId }
			})
	};

	it.each(Object.keys(HOLDERS))(
		'archives a cause %s names, and keeps its photo',
		async (holder) => {
			const cause = await made('Clean Water');
			const photo = await createImage(
				db,
				{ kind: 'photo', contentType: 'image/webp', width: 1200, height: 300, alt: null },
				new Uint8Array([1])
			);
			await run(stmt('update program set image_id = ? where id = ?', photo, cause.id));
			await HOLDERS[holder]?.(cause.id);

			expect(await removeProgram(db, cause.id)).toBe('archived');
			expect(await readProgram(db, cause.id)).toMatchObject({ status: 'archived', imageId: photo });
			expect((await readProgram(db, cause.id))?.archivedAt).toBeInstanceOf(Date);
			expect(await stored(db, photo)).toEqual({ row: true, bytes: true });
		}
	);

	/** what the Donation page's own settings row asks donors about a program. */
	const donationPagePin = () =>
		first(
			stmt(
				`select program_mode, program_id from form
				 where id = (select form_id from page where type = 'donation_page')`
			)
		);

	it('deletes the only cause, which the Donation page pinned by itself', async () => {
		const cause = await made('Clean Water');
		await ensureDonationPage(db);
		expect(await donationPagePin()).toEqual({ program_mode: 'pinned', program_id: cause.id });

		expect(await removeProgram(db, cause.id)).toBe('deleted');
		expect(await donationPagePin()).toEqual({ program_mode: 'none', program_id: null });
	});

	it('counts the Donation page’s pin on an archived cause as a use only where staff chose it', async () => {
		const cause = await made('Clean Water');
		await ensureDonationPage(db);
		await archiveProgram(db, cause.id);
		expect(await donationPagePin()).toEqual({ program_mode: 'pinned', program_id: cause.id });
		expect(await readKeptPrograms(db)).toEqual(new Set());

		await run(stmt('update page set follows_programs = 0'));
		expect(await readKeptPrograms(db)).toEqual(new Set([cause.id]));
		expect(await removeProgram(db, cause.id)).toBe('kept');
	});

	it('archives a cause staff pinned the Donation page to, and keeps their pin', async () => {
		const cause = await made('Clean Water');
		await insertPage(db, 'donation_page', defaultDonationPage(), {
			settings: { programMode: 'pinned', programId: cause.id }
		});

		expect(await removeProgram(db, cause.id)).toBe('archived');
		expect(await donationPagePin()).toEqual({ program_mode: 'pinned', program_id: cause.id });
	});

	it('keeps the Donation page’s automatic pin when the delete fails', async () => {
		const cause = await made('Clean Water');
		await ensureDonationPage(db);
		await run(
			stmt(`create trigger refuse_delete before delete on program
			      begin select raise(abort, 'refused'); end`)
		);
		try {
			await expect(removeProgram(db, cause.id)).rejects.toThrow();
		} finally {
			await run(stmt('drop trigger refuse_delete'));
		}
		expect(await donationPagePin()).toEqual({ program_mode: 'pinned', program_id: cause.id });
		expect(await statusOf(cause.id)).toBe('active');
	});

	it('leaves one archived already and still named exactly as it was', async () => {
		const cause = await made('Clean Water');
		await gift(cause.id);
		await archiveProgram(db, cause.id);
		await run(stmt('update program set archived_at = 1 where id = ?', cause.id));

		expect(await removeProgram(db, cause.id)).toBe('kept');
		expect((await readProgram(db, cause.id))?.archivedAt).toEqual(new Date(1));
	});

	it('answers gone for an id no cause carries', async () => {
		expect(await removeProgram(db, uuidv7())).toBe('gone');
	});
});
