import { and, asc, desc, eq, isNotNull, isNull, like, not, type SQL, sql } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import type { Db } from '../db/client';
import { donation, form, page, pledge, program, type Program } from '../db/schema';
import { freeLetGoStatements } from '../images/free';
import { firstMissingImage } from '../images/queries';
import { sqliteResultCode } from '../db/rejection';
import type { ParsedProgram } from './program-input';

// every write of `program` without exception, and every read that has a rule in it — the same
// boundary `../forms/queries.ts` and `../org/queries.ts` draw, and it is what makes "all the writes
// are here" true rather than aspirational.
//
// the table object leaves this module in five places, every one of them a single column read off a
// query that was already being issued, and worth naming rather than papering over: `offersProgram`
// in ../forms/queries.ts, and a left join for the cause's name in `listDonations`
// (../donations/queries.ts), `findTarget` (../donations/settle.ts), and `openingGift` and
// `findAuthorizedGift` (../donations/collect.ts). what routing them through here would cost is a
// round trip apiece — three of them on the money path — to preserve a name. anything with a rule to
// keep may not do that: the archived-row filter the two readers below disagree about on purpose is
// that rule, and a write is never one of these.
//
// a cause is deleted only while nothing names it. one a gift already names has to keep resolving —
// a report that stopped being able to say where last quarter's money went is the loss, and it is
// silent — so `removeProgram` below archives that one instead. `../db/schema.ts` argues the same
// rule from the table's side, which is why nothing referencing it carries an `ON DELETE` action.
//
// no decode step, unlike `../forms/queries.ts`. that folder owns `form`'s JSON columns and
// a `toRecord` that decodes every one it selects; this table has no JSON column, so the
// projections below are the whole of the boundary. the omission is worth naming rather than noticing
// later: a JSON column added here needs the decode added with it, or a raw JSON string reaches a
// route.
//
// ---------------------------------------------------------------------------
// execute, or return statements.
//
// every write below is one press on a staff screen and executes itself, which is what
// `../forms/queries.ts` does and for the same reason: `Db` has no `transaction` (D1 has none — see
// ../db/client.ts), so what must land together goes in the one `batch()` the write sends. nothing
// outside this module splices a write of `program` into a batch of its own, so there is no
// statement half; add the split the day something needs one.
// ---------------------------------------------------------------------------

/**
 * a cause as everything outside this module sees it — the whole row.
 *
 * derived from `Program` rather than written out, so a column renamed or retyped is a compile
 * error here rather than a key that silently stops arriving.
 */
export type ProgramRecord = Program;

/**
 * the columns above, as drizzle needs them named.
 *
 * spelled out beside the type they must agree with, and `satisfies` is what ties them together: a
 * column added to one and not the other stops compiling.
 */
const PROGRAM_COLUMNS = {
	id: program.id,
	name: program.name,
	description: program.description,
	status: program.status,
	createdAt: program.createdAt,
	updatedAt: program.updatedAt,
	archivedAt: program.archivedAt,
	imageId: program.imageId,
	goalMinor: program.goalMinor,
	goalSmart: program.goalSmart
} satisfies Record<keyof ProgramRecord, SQLiteColumn>;

/** one active cause, as a donation form offers it. */
export type ProgramOption = Pick<Program, 'id' | 'name'>;

/**
 * the two columns a donor's picker renders, and deliberately not the row.
 *
 * `description` is the program page's to draw and not the picker's, and `status` says nothing to a
 * donor who is only ever shown the active list — a projection that returned the row would put
 * both in every picker's payload to save naming two columns here.
 */
const PROGRAM_OPTION_COLUMNS = {
	id: program.id,
	name: program.name
} satisfies Record<keyof ProgramOption, SQLiteColumn>;

/**
 * what a name another cause already carries is answered with, by both writes below.
 *
 * the index is the only thing that can answer it, and it answers as a rejected statement rather
 * than as a row count: D1 has no transaction, so a read in front of the insert would be two
 * commits with a race between them, and the read would also have to except the row being written
 * from itself.
 *
 * the code is read off the rejection with `sqliteResultCode` (../db/rejection.ts), which is the
 * one place a driver's sentence is turned into a result code — and the constraint is the only
 * UNIQUE this table carries, so the code names it without naming the index.
 */
const NAME_TAKEN = 'SQLITE_CONSTRAINT_UNIQUE';

/**
 * every cause, active ones first and each set newest first.
 *
 * a list and never a lookup, from both ends: a fresh deployment has none — `migrations/` seeds
 * the chart of accounts and nothing else — so an id in app code would be a guess.
 *
 * archived rows are included, unlike `readActivePrograms`, because this is the screen an operator
 * retires a cause from and a retired one has to still be visible to have been retired. they sort
 * after rather than into the list: an operator reading the causes they can still pin should not
 * have to skip past the ones they cannot.
 *
 * the id breaks a tie between two made in the same millisecond, so no pair reshuffles between loads.
 */
export async function readPrograms(db: Db): Promise<ProgramRecord[]> {
	// the first order term is 0 for an active cause and 1 for a retired one, ascending. spelled as
	// the comparison rather than left to `status` sorting alphabetically, which happens to give the
	// same answer today and would stop the moment a third status is added.
	return db
		.select(PROGRAM_COLUMNS)
		.from(program)
		.orderBy(sql`${program.status} = 'archived'`, desc(program.createdAt), desc(program.id));
}

/**
 * the causes a form may pin to or offer a donor, by name.
 *
 * archived rows and causes still under the placeholder name `createNewProgram` gave them are out,
 * and that is the difference from `readPrograms`: what this answers is what may be chosen now, so
 * neither a retired cause nor a press of Create program reaches donors before staff name it. the
 * archive filter is `archived_at` rather than `status` because `archiveProgram` writes both in one
 * statement and the timestamp is the one that cannot be reached by any other write.
 */
export async function readActivePrograms(db: Db): Promise<ProgramOption[]> {
	const rows = await db
		.select(PROGRAM_OPTION_COLUMNS)
		.from(program)
		.where(isNull(program.archivedAt))
		.orderBy(asc(program.name));
	return rows.filter(isNamedProgram);
}

/**
 * the active causes as the list on `/` draws them, newest first. one still under the name
 * `createNewProgram` gave it is out, so a press of Create program puts nothing in front of donors
 * until staff name the cause.
 */
export async function readListedPrograms(
	db: Db
): Promise<Pick<Program, 'id' | 'name' | 'imageId'>[]> {
	const rows = await db
		.select({ id: program.id, name: program.name, imageId: program.imageId })
		.from(program)
		.where(isNull(program.archivedAt))
		.orderBy(desc(program.createdAt), desc(program.id));
	return rows.filter(isNamedProgram);
}

/**
 * one cause by id, or `null` when there is none.
 *
 * unlike `readActivePrograms` this does not filter archived rows, and the difference is the
 * question each answers. that list is what may be chosen; this is a lookup of a specific id,
 * where "that cause was retired" and "there is no such cause" are different sentences on a screen
 * and hiding the first would collapse them into a 404 — and a gift recorded against a retired
 * cause still has to render its name.
 */
export async function readProgram(db: Db, id: string): Promise<ProgramRecord | null> {
	const [row] = await db.select(PROGRAM_COLUMNS).from(program).where(eq(program.id, id)).limit(1);
	return row ?? null;
}

/** what a cause made by one press is called until staff name it. */
const NEW_NAME = 'New Program';

/** that name, numbered or not. */
const UNNAMED = new RegExp(`^${NEW_NAME}( \\d+)?$`);

/**
 * whether staff have given `row` a name of its own, rather than the placeholder name
 * `createNewProgram` gave it. shared by `readListedPrograms`, `readActivePrograms`,
 * `followedProgram` (../pages/donation-page.ts), and `offersProgram` (../forms/queries.ts).
 */
export function isNamedProgram(row: Pick<Program, 'name'>): boolean {
	return !UNNAMED.test(row.name);
}

/** how many times a create picks its name again after losing it to another create. */
const NAME_ATTEMPTS = 5;

/**
 * makes a cause called New Program under `id`, which the pressed page was drawn with, so a second
 * press of that page meets the first one's row and makes no second cause.
 *
 * the name is numbered past the ones already taken, archived causes' among them. the read only
 * picks it: `program_name_idx` is what refuses a name taken since, and the next pass picks again.
 */
export async function createNewProgram(db: Db, id: string): Promise<void> {
	for (let attempt = 1; ; attempt += 1) {
		const rows = await db
			.select({ name: program.name })
			.from(program)
			.where(like(program.name, `${NEW_NAME}%`));
		const taken = new Set(rows.map((row) => row.name.toLowerCase()));
		let name = NEW_NAME;
		for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${NEW_NAME} ${n}`;
		try {
			await db.insert(program).values({ id, name }).onConflictDoNothing({ target: program.id });
			return;
		} catch (error) {
			if (sqliteResultCode(error) !== NAME_TAKEN || attempt === NAME_ATTEMPTS) throw error;
		}
	}
}

/**
 * what a save of a cause did, which is more answers than saved or not.
 *
 * `duplicate_name` is its own word because it is its own sentence, keyed to the box the operator
 * has to retype: `gone` says this cause is not there to write to, and saying that to somebody who
 * picked a name a colleague used yesterday would send them looking for a cause that is fine.
 * `stale` is a cause written since the version the caller was drawn from, refused rather than
 * overwritten: a save replaces every column, so a tab drawn before a colleague's rename would put
 * the old name back. `no_image` is a photo id no stored image has, its own sentence at the photo's
 * box, and nothing is written for it.
 */
export type ProgramSave = 'saved' | 'gone' | 'stale' | 'duplicate_name' | 'no_image';

/**
 * writes a cause's name, description, goal and photo, and answers whether there was one to write at
 * the version the caller was drawn from.
 *
 * `gone` rather than a throw for a row that is missing or archived: both are a tab that was open
 * when somebody else retired the cause, which is an ordinary thing for a staff screen to meet and
 * a sentence an operator can act on, where a 500 would be this module claiming the deployment is
 * broken because two people had the same page open.
 *
 * an archived row is out of reach, and the `where` is what puts it there. nothing in this module
 * clears `archived_at`, so an update that landed on a retired cause would leave one
 * `readActivePrograms` hides forever and `archiveProgram` answers `false` about — renamed by
 * somebody who believed they had brought it back.
 *
 * a name another cause already carries is refused by `program_name_idx` rather than by a read in
 * front of the update, since `Db` has no `transaction` to hold the two together. a read would also
 * have to leave this row out, or a cause rewriting its description without touching its name would
 * be refused as a repeat of itself.
 *
 * `updated_at` is in no `set`: the column carries `$onUpdateFn`, so drizzle adds it to every
 * update it emits.
 *
 * the photo must be a stored `image`, read ahead of the write so a missing one is answered at its
 * box rather than by the column's foreign key. the photo the save replaces or takes off is freed in
 * the write's own `batch()`, where nothing else places it (../images/free.ts); the read of which
 * photo that is only names it, and a stale save keeps it because the row still does.
 */
export async function updateProgram(
	db: Db,
	id: string,
	version: Date,
	input: ParsedProgram,
	imageId: string | null
): Promise<ProgramSave> {
	if (imageId !== null && (await firstMissingImage(db, [imageId])) !== null) return 'no_image';
	const [held] = await db
		.select({ imageId: program.imageId })
		.from(program)
		.where(eq(program.id, id));

	let updated: { id: string }[];
	try {
		[updated] = await db.batch([
			db
				.update(program)
				.set({
					name: input.name,
					description: input.description,
					goalMinor: input.goalMinor,
					goalSmart: input.goalSmart,
					imageId
				})
				.where(and(eq(program.id, id), isNull(program.archivedAt), eq(program.updatedAt, version)))
				.returning({ id: program.id }),
			...freeLetGoStatements(db, [held?.imageId ?? null], [imageId])
		]);
	} catch (error) {
		if (sqliteResultCode(error) === NAME_TAKEN) return 'duplicate_name';
		throw error;
	}
	if (updated.length > 0) return 'saved';

	// which refusal the `where` met, read after it: this picks the sentence and guards nothing.
	const [row] = await db
		.select({ archivedAt: program.archivedAt })
		.from(program)
		.where(eq(program.id, id))
		.limit(1);
	return row === undefined || row.archivedAt !== null ? 'gone' : 'stale';
}

/**
 * retires a cause: the status and the timestamp move together, in one statement.
 *
 * they have to. `PROGRAM_STATUSES` and `archived_at` are two representations of one fact, D1 has
 * no interactive transaction to put two statements inside, and a cause left holding one without
 * the other reads retired on a screen and active to `readActivePrograms`. one `set` makes that
 * unrepresentable rather than merely unlikely — no `batch()` is needed, because this is one row.
 *
 * `false` means there was nothing to retire — no such cause, or one that already is. the two are
 * the same answer to the screen that asked, and refusing the second is what keeps a double press
 * from overwriting the timestamp that records when it happened.
 */
export async function archiveProgram(db: Db, id: string): Promise<boolean> {
	const archived = await db
		.update(program)
		.set({ status: 'archived', archivedAt: new Date() })
		.where(and(eq(program.id, id), isNull(program.archivedAt)))
		.returning({ id: program.id });

	return archived.length > 0;
}

/**
 * the archived causes something still names, which {@link removeProgram} would answer `kept` for: a
 * screen holds their Delete rather than offering a press that changes nothing.
 */
export async function readKeptPrograms(db: Db): Promise<ReadonlySet<string>> {
	const kept = await db
		.select({ id: program.id })
		.from(program)
		.where(and(isNotNull(program.archivedAt), inUse(program.id)));
	return new Set(kept.map(({ id }) => id));
}

/**
 * something names the cause `id`: a form, a gift or a pledge through its foreign key, or a page's
 * donation form through its document, which is matched on its text as ../images/free.ts matches an
 * image's id. the Donation page's automatic pin is no use of it ({@link followsActivePrograms}). a
 * holder added to the schema is added here; a key column left out refuses the delete and fails the
 * press, and a document left out loses the cause it names.
 */
function inUse(id: string | typeof program.id): SQL {
	return sql`(exists (select 1 from ${form} where ${form.programId} = ${id} and not ${followsActivePrograms()})
		or exists (select 1 from ${donation} where ${donation.programId} = ${id})
		or exists (select 1 from ${pledge} where ${pledge.programId} = ${id})
		or exists (select 1 from ${page} where instr(${page.content}, ${id}) > 0))`;
}

/**
 * a settings row's program is the automatic one: the row is the Donation page's, and the page
 * is marked as following the active programs, no staff member having chosen one
 * (`followActivePrograms` in ../pages/donation-page.ts). for a statement over `form`.
 */
export function followsActivePrograms(): SQL {
	return sql`exists (select 1 from ${page} where ${page.formId} = ${form.id} and ${page.followsPrograms} = 1)`;
}

/** what Delete did. `kept` is a cause in use that was archived already, so nothing moved. */
export type ProgramRemoval = 'deleted' | 'archived' | 'kept' | 'gone';

/**
 * deletes a cause nothing names, or archives one something does.
 *
 * one `batch()`, each statement deciding for itself: the delete runs only where nothing names the
 * row, and the archive meets only the row that delete left. a gift recorded since the list was
 * drawn therefore archives the cause rather than racing the delete. a deleted cause's photo is freed
 * after it; the read of which photo that is only names it.
 *
 * the Donation page's automatic pin is no use of the cause, so it is let go of first. the cause
 * leaves the active list deleted or archived, so the pin is owed to neither, and a batch that fails
 * keeps it.
 */
export async function removeProgram(db: Db, id: string): Promise<ProgramRemoval> {
	const [held] = await db
		.select({ imageId: program.imageId })
		.from(program)
		.where(eq(program.id, id));
	if (held === undefined) return 'gone';

	const [, deleted, archived] = await db.batch([
		db
			.update(form)
			.set({ programMode: 'none', programId: null })
			.where(and(eq(form.programId, id), followsActivePrograms())),
		db
			.delete(program)
			.where(and(eq(program.id, id), not(inUse(id))))
			.returning({ id: program.id }),
		db
			.update(program)
			.set({ status: 'archived', archivedAt: new Date() })
			.where(and(eq(program.id, id), isNull(program.archivedAt)))
			.returning({ id: program.id }),
		...freeLetGoStatements(db, [held.imageId], [])
	]);
	if (deleted.length > 0) return 'deleted';
	return archived.length > 0 ? 'archived' : 'kept';
}
