import {
	and,
	asc,
	count,
	desc,
	eq,
	exists,
	gt,
	isNotNull,
	isNull,
	lt,
	or,
	type SQL,
	sql
} from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import type { Db } from '../db/client';
import { inPage } from '../db/id-set';
import { cursorText, cutBatch, parseCursor } from '../db/keyset-cursor';
import { type TimeWindow, withinWindow } from '../ledger/queries';
import { overMonths, type MonthlyRun } from '../months';
import {
	contact,
	donation,
	payment,
	recurringPlan,
	type Contact,
	type NewContact,
	type Payment
} from '../db/schema';
import type { ContactSort, ContactView, SortDir } from '../../contacts/sorts';
import { FORM_CURRENCY } from '../../forms/amounts';
import type { ParsedContact } from './contact-input';
import { standingGifts } from './settled-gifts';

// every read of `contact` and the insert that makes one, so the two non-obvious query shapes below
// have one place to be stated rather than being re-derived at each call site. a change to a
// contact once made is ./changes.ts's, beside the event it owes.
//
// `donation` and `payment` are named here too, in `countDonorsWithin` and `findPaymentDonor`, and
// through ./settled-gifts.ts in the reads that state what a donor has given. those are the places
// either table is read outside ../donations/queries.ts, whose header claims otherwise for every other
// read and points here for these. `findPaymentDonor` is here because ../accounting/ reads it, and that
// directory may import nothing under ../donations/ (../accounting/no-donations-imports.spec.ts).
// `recurring_plan` is crossed too, in `everSubscribed` below and the two reads that spend it, and
// ../recurring/queries.ts names it from the other end. ./donor-page.ts reads all three as well, for
// one donor, so its page is one batch.
//
// the crossing is forced by the question being about donors rather than about gifts. `listContacts`
// orders the donor file by how much a donor has given, across the whole file rather than across a
// batch, so the aggregate and the `order by` that reads it have to be one statement; splitting it is
// a read of every contact followed by a read of every gift, sorted in the Worker, which is the shape
// the `LIMIT` exists to prevent. which contacts are in the file is forced the same way.
//
// **`listContacts`, `readDonorSummary` and `readDonorGiving` are under ./settled-gifts.ts's rule**:
// a gift counts once its money arrived, until all of it is refunded.
//
// ---------------------------------------------------------------------------
// execute, or return statements — the rule for every write added below.
//
// a single-row write that must land on its own may execute itself, which is what
// `createContact` does and why it is correct for the /admin create form. a write that must
// land atomically with a row in another table may not: it calls `newContactRow` for the row
// and `contactInsertStatement` for the statement, and splices that statement into the one
// `batch()` that owns the whole write. the id is minted in the first half precisely so the
// second table can reference it.
//
// two functions and not one, and the split is the whole seam: `newContactRow` mints the id a
// caller has to read, `contactInsertStatement` turns that row into a statement without the
// caller ever naming the `contact` table. that second half is what makes "every read and
// write of `contact` lives here" true rather than aspirational — the alternative, a caller
// importing `contact` from ../db/schema and writing its own `db.insert(contact)`, puts a
// write of this table in a module that is not this one, which is exactly what a later reader
// looking for all of them will miss.
//
// `Db` has no `transaction` (D1 has none — see ../db/client.ts), so a single `batch()` is
// the only atomic unit there is. the predictable failure is the inline "new donor" path
// on a donation form: `await createContact(...)` and then `batch()` the donation, its
// line items, its payment and its ledger lines is two commits, so a contact can exist
// with no gift and nothing in the schema detects it. ../ledger/posting.ts is the
// precedent and this file matches it deliberately, function for function — `post()`
// resolves rows and hands them up, `postingStatements(db, posting)` turns them into
// `BatchItem<'sqlite'>[]`, and neither calls `batch()`. `entryGroup` and `ledgerEntry`
// therefore never leave that module, and `contact` does not leave this one.
//
// returning a statement costs the caller nothing it would otherwise have: `.returning()`
// works inside `batch()`, so a statement-returning insert still yields its stored row.
// ---------------------------------------------------------------------------

/**
 * how many donors `listContacts` hands over at a time. the list is the whole donor file, and a fork
 * that has taken three thousand gifts would otherwise serialize three thousand rows into the page.
 */
export const CONTACT_LIST_LIMIT = 20;

/**
 * which donors to read, and in what order.
 *
 * every field is required and none is defaulted here. what an absent or malformed `?sort=` means
 * is a question about an address, which `readContactOrder` in ./list-order.ts answers.
 */
export type ContactOrder = {
	sort: ContactSort;
	dir: SortDir;
	/** which donors are in the file at all. */
	view: ContactView;
};

/**
 * a donor's place in the file under one order: what the order sorts them by, a name under `name` and
 * a figure under the other two, and their id.
 */
export type ContactCursor = readonly [key: string | number, id: string];

const ID = z.string().min(1);
const NAME_CURSOR = z.tuple([z.string(), ID]);
const FIGURE_CURSOR = z.tuple([z.int(), ID]);

/** the cursor `text` holds under `sort`, or null where `listContacts` hands out no such text. */
export function parseContactCursor(text: string, sort: ContactSort): ContactCursor | null {
	return sort === 'name' ? parseCursor(text, NAME_CURSOR) : parseCursor(text, FIGURE_CURSOR);
}

/**
 * whether this contact ever signed up to give on a schedule, whatever became of the plan: the whole of
 * what puts a contact in the subscribers view.
 *
 * an `EXISTS` rather than a join: a contact with three plans joins to three rows, which would list and
 * count them three times. it correlates on `contact.id`, so every caller has to be a statement whose
 * driving table is `contact`.
 */
function everSubscribed(db: Db) {
	return exists(
		db.select({ one: sql`1` }).from(recurringPlan).where(eq(recurringPlan.contactId, contact.id))
	);
}

/** how many contacts the subscribers view holds. */
export async function readSubscriberCount(db: Db): Promise<number> {
	const [row] = await db
		.select({ total: count() })
		.from(contact)
		.where(and(isNull(contact.archivedAt), everSubscribed(db)));
	return row?.total ?? 0;
}

/**
 * a donor row with what they have actually given.
 *
 * both figures are computed on the request and neither is stored — no column on `contact` holds
 * them and none may, for the reason ../ledger/posting.ts states about every other total in this
 * app: a stored figure is one that can disagree with the rows it was taken from.
 */
export type ContactListRow = Pick<Contact, 'id' | 'displayName' | 'primaryEmail'> & {
	/** the gifts standing (./settled-gifts.ts). */
	gifts: number;
	/** minor units of the site's currency: what those gifts collected, less what refunds took back. */
	given: number;
};

/** one batch of the donor file: at most `CONTACT_LIST_LIMIT` donors. */
export type ContactBatch = {
	contacts: ContactListRow[];
	/** the cursor past them, which `parseContactCursor` reads back: null where they end the file. */
	next: string | null;
};

/**
 * what each donor has given, as `listContacts` states it beside their name: `standing`, one row per
 * gift that counts, to be joined on `contact.id`; and over its rows grouped by contact, `gifts` and
 * `given`.
 */
function givingFigures(db: Db) {
	const standing = standingGifts(db);
	const gifts = count(standing.contactId);
	// `coalesce` because the join is outer, and `sum` over no rows is null. one currency, as the donor's
	// own page totals them: a sum over two is no amount of either.
	const given = sql<number>`coalesce(sum(case when ${standing.currency} = ${FORM_CURRENCY} then ${standing.kept} end), 0)`;

	return { standing, gifts, given };
}

/**
 * the batch of the donor file after `after`, or from the first, ordered by name or by what each
 * donor has given.
 *
 * one statement, and the grouping is two deep because the test is per gift and the figure is per
 * donor: `standingGifts` asks each gift what it collected and what came back, and the outer group
 * counts and adds the ones that count. the cursor is a `HAVING` for the same reason the order is: the
 * figure it compares is that outer group's.
 *
 * `id` breaks every tie, on every sort, and it is not decoration. names collide, and so do
 * figures — a hundred donors who each gave $25 all tie on `given` — so without it a cursor
 * inside a tie names no place in it. `id` is a uuidv7 minted app-side, so it is unique and its order
 * is creation order: the tiebreak is total, and descending it puts the newer of two tied donors
 * first.
 *
 * archived contacts are not listed: the column is a soft delete precisely because
 * a donor with financial history is never removed, so a file that showed them would be a file of
 * people staff have already decided not to see.
 *
 * `order.view` says who is in the file and changes nothing else: in `all`, everyone with a gift
 * standing; in `recurring`, everyone who ever subscribed, whose first payment may not have arrived.
 */
export async function listContacts(
	db: Db,
	order: ContactOrder,
	after: ContactCursor | null = null
): Promise<ContactBatch> {
	const { gifts, given, standing } = givingFigures(db);

	const inView = and(
		isNull(contact.archivedAt),
		order.view === 'recurring' ? everSubscribed(db) : isNotNull(standing.contactId)
	);

	// `collate nocase` so the file reads as a list of names rather than as two lists, capitals
	// then lowercase — sqlite's default `BINARY` sorts every uppercase letter before every
	// lowercase one, which puts `ashworth` under `Zamora`. the cursor compares under it too.
	const key =
		order.sort === 'name'
			? sql`${contact.displayName} collate nocase`
			: order.sort === 'gifts'
				? gifts
				: given;
	const [direction, beyond] = order.dir === 'asc' ? [asc, gt] : [desc, lt];

	const rows = await db
		.select({
			id: contact.id,
			displayName: contact.displayName,
			primaryEmail: contact.primaryEmail,
			gifts,
			given
		})
		.from(contact)
		.leftJoin(standing, eq(standing.contactId, contact.id))
		.where(inView)
		.groupBy(contact.id)
		.having(
			after === null
				? undefined
				: or(beyond(key, after[0]), and(eq(key, after[0]), lt(contact.id, after[1])))
		)
		.orderBy(direction(key), desc(contact.id))
		.limit(CONTACT_LIST_LIMIT + 1);

	const { batch, next } = cutBatch(rows, CONTACT_LIST_LIMIT, (last) =>
		cursorText([order.sort === 'name' ? last.displayName : last[order.sort], last.id])
	);
	return { contacts: batch, next };
}

/** what one donor has given, as the donor file states it: `ContactListRow`'s two figures. */
export type DonorGiving = Pick<ContactListRow, 'gifts' | 'given'>;

/**
 * what each of `ids` has given, by id, on `listContacts`'s rule. an id with no gift standing is
 * answered with zeros, and one naming no contact has no entry. the ids are bound as one JSON value
 * (`inPage` in ../db/id-set.ts), so the read binds one value however many ids a page holds.
 */
export async function readDonorGiving(
	db: Db,
	ids: readonly string[]
): Promise<Map<string, DonorGiving>> {
	if (ids.length === 0) return new Map();
	const { gifts, given, standing } = givingFigures(db);
	const rows = await db
		.select({ id: contact.id, gifts, given })
		.from(contact)
		.leftJoin(standing, eq(standing.contactId, contact.id))
		.where(inPage(contact.id, [...new Set(ids)]))
		.groupBy(contact.id);
	return new Map(rows.map(({ id, ...giving }) => [id, giving]));
}

/**
 * how many donors gave inside `window`: unarchived contacts with a gift whose money first moved in
 * it — the gift counted at its first `succeeded` inbound attempt, as `readGiftsByFormWithin` in
 * ../donations/queries.ts counts it — narrowed to gifts made through `formId` where one is named.
 * archived contacts count nowhere, as in `readDonorSummary`.
 */
export async function countDonorsWithin(
	db: Db,
	window: TimeWindow,
	formId: string | null
): Promise<number> {
	const collected = db
		.select({
			donationId: payment.donationId,
			firstAt: sql<number>`min(${payment.occurredAt})`.as('first_at')
		})
		.from(payment)
		.where(and(eq(payment.direction, 'inbound'), eq(payment.status, 'succeeded')))
		.groupBy(payment.donationId)
		.as('collected');
	const [row] = await db
		.select({ donors: sql<number>`count(distinct ${donation.contactId})` })
		.from(collected)
		.innerJoin(donation, eq(donation.id, collected.donationId))
		.innerJoin(contact, eq(contact.id, donation.contactId))
		.where(
			and(
				isNull(contact.archivedAt),
				withinWindow(collected.firstAt, window),
				formId === null ? undefined : eq(donation.formId, formId)
			)
		);
	return row?.donors ?? 0;
}

/**
 * the figures the donor screen states over the list: how many donors there are, how many are new this
 * month, and how many were in each of the last twelve.
 *
 * `total` is over the whole history rather than over the run — ../months.ts is the shape and the run
 * it is cut into, shared with every other monthly figure this app states.
 */
export type DonorSummary = MonthlyRun;

/**
 * the figures over the donor list, in one statement, counting exactly the donors `listContacts` lists
 * in its `all` view.
 *
 * **a donor is new in the month their first standing gift's `occurred_at` falls in**, which is
 * business time — when the money moved (../db/schema.ts, on that column). never `contact.created_at`:
 * a row written by an import months before the gift would put a donor in a month they gave nothing in.
 * never `donation.received_at` either, which is the gift's time rather than the settlement's.
 *
 * it comes back as one row per month there has ever been a first gift in, not twelve — the total
 * is every donor rather than the ones inside the run, and a screen that summed the twelve would
 * state a total that shrinks as the year turns. the Worker is what cuts the run out of it.
 *
 * `now` is a parameter rather than a `Date.now()` inside, so a caller states which month is the
 * current one and a spec can pin a boundary to the millisecond.
 */
export async function readDonorSummary(db: Db, now: Date): Promise<DonorSummary> {
	const standing = standingGifts(db);
	const arrived = db
		.select({
			contactId: standing.contactId,
			firstAt: sql<number>`min(${standing.firstAt})`.as('arrived_at')
		})
		.from(standing)
		.innerJoin(contact, eq(contact.id, standing.contactId))
		.where(isNull(contact.archivedAt))
		.groupBy(standing.contactId)
		.as('arrived');

	const month = sql<string>`strftime('%Y-%m', ${arrived.firstAt} / 1000, 'unixepoch')`;
	const rows = await db
		.select({ month: month.as('month'), donors: count() })
		.from(arrived)
		.groupBy(month);

	return overMonths(
		rows.map((row) => ({ month: row.month, total: row.donors })),
		now
	);
}

/**
 * a `contact` row with its `id` already minted — the shape `newContactRow` returns.
 *
 * `NewContact['id']` is optional, because the column carries a `$defaultFn`. that is
 * exactly what this type exists to remove: the whole point of minting the id up here is
 * that a caller can read it before the row is written, and an optional `id` puts a `!` or a
 * null check at every one of those call sites.
 */
export type NewContactRow = NewContact & { readonly id: string };

/**
 * a `contact` row, id and all, without writing it — the statement-shaped half of
 * `createContact`.
 *
 * it mints the UUIDv7 app-side, and that is the whole reason it is split out. `id` has a
 * `$defaultFn`, so drizzle would supply one at insert time — but a caller that needs to
 * write `donation.contact_id` in the same `batch()` needs the id while it is still building
 * statements, and `.returning()` cannot answer that: reading it back is a second round
 * trip, and a second round trip is a second commit. `Db` has no `transaction` (D1 has
 * none), so one `batch()` is the only atomic unit there is, and the inline "new donor" path
 * on a donation form — contact, donation, its line items, its payment and its ledger lines
 * — has to fit in it or a donor can exist with no gift and nothing detects it.
 *
 * ../ledger/posting.ts is the precedent and argues it at length: `post()` resolves rows and
 * hands them up, `postingStatements()` turns them into statements, and neither calls
 * `batch()`. this is the same split one table over — `contactInsertStatement` below is this
 * file's `postingStatements`, and `createContact` is the thin caller for the single-row
 * case, which is what the /admin create form is.
 *
 * takes a `ParsedContact` rather than raw form values so that the `display_name` promise —
 * always populated, so no list view branches on kind — cannot be bypassed by a caller that
 * skipped `parseContact`. that is a type-level fact rather than a review item: the type is
 * branded, so a hand-built object literal of the same shape is a compile error here and
 * `parseContact` is the only thing that mints one.
 *
 * `created_at` and `updated_at` are still left to the column defaults — they are system
 * time, so they belong to the write rather than to this function, the same line `post()`
 * draws on `entry_group.created_at`. only `id` is hoisted, and only because a caller needs
 * to name it.
 *
 * the mapping stays singular: one field per column, spelled out. a spread of `input` would
 * be shorter and would carry the brand's phantom property into the values object, and it is
 * what makes a later field on `ParsedContact` reach a column nobody decided to store.
 *
 * `consented` is a second argument rather than a field on `ParsedContact` because it is not one:
 * the parser answers for the values a person typed into a contact, and the consent answer belongs
 * to the moment the donor was asked. it is required, and `null` is the value for a caller that
 * never asked — the /admin create form, which has no such field on it. that null is the whole
 * reason the column is nullable (../db/schema.ts): never asked and declined are different facts,
 * and defaulting one to the other is what a consent record exists to prevent.
 */
export function newContactRow(input: ParsedContact, consented: boolean | null): NewContactRow {
	return {
		id: uuidv7(),
		kind: input.kind,
		displayName: input.displayName,
		firstName: input.firstName,
		lastName: input.lastName,
		legalName: input.legalName,
		primaryEmail: input.primaryEmail,
		primaryPhone: input.primaryPhone,
		consentedToContact: consented
	};
}

/**
 * the insert for a row `newContactRow` built, unexecuted — for splicing into the caller's
 * single `batch()`:
 *
 *   const donor = newContactRow(parsed, consented);
 *   await db.batch([
 *     contactInsertStatement(db, donor), donationStmt, paymentStmt,
 *     ...settledGiftWrites(db, { charge, fee, contactId: donor.id }) // ../books/writes.ts
 *   ]);
 *
 * it is the twin of `postingStatements(db, posting)` in ../ledger/posting.ts, and it exists
 * for the reason that one does: the table object stays inside the module that owns the table.
 * a caller that built `db.insert(contact)` itself would have to import `contact` from
 * ../db/schema, which is the import this file exists to make unnecessary.
 *
 * `.returning()` is left to the caller rather than baked in. inside a `batch()` it works and
 * costs nothing, but a caller splicing five statements together usually already holds the row
 * it passed in — `newContactRow` handed it over, id and all — so reading it back is a result
 * to destructure for no new information. `createContact` is the one caller that does want it.
 *
 * the `satisfies` is the return type, deliberately not the annotation. the contract is
 * `BatchItem<'sqlite'>` — that is what `db.batch()` accepts and what `postingStatements`
 * declares — but annotating it would erase `.returning()`, forcing the single-row path below
 * into a second round trip to read back a row it just wrote. `satisfies` compiles the
 * contract without narrowing what comes out.
 */
export function contactInsertStatement(db: Db, row: NewContactRow) {
	const statement = db.insert(contact).values(row);
	statement satisfies BatchItem<'sqlite'>;
	return statement;
}

/**
 * writes one contact on its own and returns the stored row — the /admin create form's path,
 * where there is nothing to be atomic with.
 *
 * a write that must land atomically with a row in another table may not use this; it calls
 * `newContactRow` and splices `contactInsertStatement(db, row)` into the one `batch()` that
 * owns the whole write. see the header of this file, and `newContactRow` above.
 *
 * no duplicate-email check, and that is a decision rather than an omission: two people in
 * one household share an address, an organization's address is often a staff member's, and
 * there is no `UNIQUE` index on `primary_email` for exactly that reason.
 * `findContactByEmail` below exists to *offer* a match, never to enforce absence.
 */
export async function createContact(db: Db, input: ParsedContact): Promise<Contact> {
	// the pair, used as the header describes: build the row, then the statement. it executes
	// that statement directly rather than through `batch()` because there is nothing here to
	// be atomic with — one statement in a `batch()` is one commit either way.
	//
	// `null` for the consent answer, and it is stated rather than defaulted: this form does not ask
	// the question, so the row it writes must not answer it.
	const [row] = await contactInsertStatement(db, newContactRow(input, null)).returning();

	if (!row) {
		// unreachable: an insert that affected no rows would have thrown. it is here because
		// `noUncheckedIndexedAccess` makes the possibility explicit, and a thrown message
		// naming the table beats a `TypeError` on a destructured undefined.
		throw new Error('inserting into `contact` returned no row');
	}
	return row;
}

/**
 * the one contact whose primary email matches, case-insensitively, or `null`.
 *
 * `lower(primary_email) = lower(?)` is the required shape, not a nicety — see the note on
 * the column in schema.ts. the only index on this column is the functional
 * `lower(primary_email)` one, so `eq(contact.primaryEmail, x)` cannot use it and is a full
 * scan; it is also the wrong semantics, because donors retype their address in whatever
 * case they please.
 *
 * `limit(1)` with no ordering because there is no uniqueness to rely on (see
 * `createContact`): this answers "is there a contact with this address", which is what a
 * donation-entry form asks before offering to reuse one. a caller that needs *all* matches
 * should add a function rather than widen this one.
 */
export async function findContactByEmail(db: Db, email: string): Promise<Contact | null> {
	const normalized = email.trim();
	if (normalized.length === 0) return null;

	const [row] = await db
		.select()
		.from(contact)
		.where(
			and(sql`lower(${contact.primaryEmail}) = lower(${normalized})`, isNull(contact.archivedAt))
		)
		.limit(1);

	return row ?? null;
}

/** how many donors one search answers with — enough to pick from, and never the file. */
export const DONOR_SEARCH_LIMIT = 10;

/** a donor as a picker offers them: the address beneath the name is what tells two Ada Okafors apart. */
export type DonorMatch = Pick<Contact, 'id' | 'displayName' | 'primaryEmail'>;

/**
 * a contact whose name or primary email contains `typed`, folded as `searchDonors` folds it — the
 * whole of that search's match, for a list that pages its matches rather than stopping at ten.
 * `typed` is already trimmed and not blank.
 */
export function matchesDonorText(typed: string): SQL | undefined {
	return or(
		sql`instr(lower(${contact.displayName}), lower(${typed})) > 0`,
		sql`instr(lower(${contact.primaryEmail}), lower(${typed})) > 0`
	);
}

/**
 * the donors whose name or primary email contains what was typed, for choosing who a gift is filed
 * under.
 *
 * `instr` over both sides lowered, never `like`: D1 refuses a `like` pattern past 50 bytes, far
 * short of what the search box allows, and `instr` has no wildcards, so a typed `%` or `_` is itself.
 * both sides go through sqlite's `lower`, which folds ASCII only, so the two cannot fold differently.
 * it reads every unarchived contact, which no index can serve; the limit bounds the answer, not the
 * scan.
 *
 * blank text answers with nobody and no query, and archived contacts are never offered: a gift filed
 * under a donor staff have hidden is a gift that disappears from the donor file.
 */
export async function searchDonors(db: Db, text: string): Promise<DonorMatch[]> {
	const typed = text.trim();
	if (typed.length === 0) return [];

	return db
		.select({
			id: contact.id,
			displayName: contact.displayName,
			primaryEmail: contact.primaryEmail
		})
		.from(contact)
		.where(and(isNull(contact.archivedAt), matchesDonorText(typed)))
		.orderBy(sql`${contact.displayName} collate nocase`, desc(contact.id))
		.limit(DONOR_SEARCH_LIMIT);
}

/**
 * the display name of each of these contacts, keyed by id — for a list of rows that name a donor
 * without being about donors.
 *
 * it exists so that a gifts list can say who gave, without the `contact` table object leaving this
 * module. a join written in `../donations/queries.ts` would read the same rows and be the same
 * mistake `contactInsertStatement` exists to prevent one table over: the next reader looking for
 * every place `contact` is touched would have to already know to look there. the cost is one more
 * read.
 *
 * `ids` is bound as one JSON value (`inPage` in ../db/id-set.ts), so the read binds one value
 * however many ids a caller passes. the batch it passes is `DONATION_LIST_LIMIT` in
 * ../donations/queries.ts.
 *
 * an empty list is answered without a query: it would match nothing, so the round trip buys nothing.
 *
 * archived contacts are included, unlike `listContacts`. a soft delete hides a donor from the donor
 * file; it does not unmake the gifts they gave, and a gift row whose donor column read `—` would be
 * one nobody can attribute.
 */
export async function readContactNames(
	db: Db,
	ids: readonly string[]
): Promise<Map<string, string>> {
	if (ids.length === 0) return new Map();

	const rows = await db
		.select({ id: contact.id, displayName: contact.displayName })
		.from(contact)
		.where(inPage(contact.id, [...ids]));

	return new Map(rows.map((row) => [row.id, row.displayName]));
}

/**
 * the two things another module's rows need about the donor they name: what to call them, and how
 * to reach them.
 *
 * beside `readContactNames` rather than replacing it, and the difference is a column reaching a
 * browser. the gifts list names a donor and nothing more, so widening the read above would put
 * `primary_email` into a page that renders no email — and a column reaches a browser by being
 * selected, which is the rule the projection in ../donations/queries.ts exists to keep. two reads
 * that each say what their caller needs is the shape that keeps that true as a third caller
 * arrives.
 *
 * two rules the names read is under hold here too, for the same reasons stated there: an empty list
 * is answered without a query, and archived contacts are included — a soft delete hides a donor from
 * the donor file and does not unmake the commitment they made. `ids` is bound as one parameter
 * (`inPage` in ../db/id-set.ts), so a caller may pass any number: the waiting pledges on Gifts are
 * every one there is (`listWaitingPledges` in ../donations/pledges.ts).
 *
 * `primaryEmail` is `null` for a donor nobody has an address for, and that is a state /admin draws
 * rather than one it filters: a recurring gift is reachable through the deployment's own records
 * whether or not anybody can email the person who made it.
 */
export type ContactSummary = Pick<Contact, 'displayName' | 'primaryEmail'>;

export async function readContactSummaries(
	db: Db,
	ids: readonly string[]
): Promise<Map<string, ContactSummary>> {
	if (ids.length === 0) return new Map();

	const rows = await db
		.select({
			id: contact.id,
			displayName: contact.displayName,
			primaryEmail: contact.primaryEmail
		})
		.from(contact)
		.where(inPage(contact.id, ids));

	return new Map(rows.map(({ id, ...summary }) => [id, summary]));
}

/**
 * the donor behind one settlement attempt, as an outside ledger names a payer, and the rail holding
 * the money.
 */
export type PaymentDonor = {
	readonly displayName: string;
	readonly email: string | null;
	/** the rail that settled it — `payment.provider`, null on a row recorded before the rail was known. */
	readonly provider: Payment['provider'];
};

/**
 * who gave the gift one payment settled and which rail settled it, or `null` where no payment
 * carries the id.
 *
 * `payment.donation_id` and `donation.contact_id` are both NOT NULL, so the join cannot lose a
 * donor a payment has; `null` is a payment row that is not there at all.
 */
export async function findPaymentDonor(db: Db, paymentId: string): Promise<PaymentDonor | null> {
	const [row] = await db
		.select({ contactId: donation.contactId, provider: payment.provider })
		.from(payment)
		.innerJoin(donation, eq(donation.id, payment.donationId))
		.where(eq(payment.id, paymentId));
	if (row === undefined) return null;

	const summary = (await readContactSummaries(db, [row.contactId])).get(row.contactId);
	return summary === undefined
		? null
		: { displayName: summary.displayName, email: summary.primaryEmail, provider: row.provider };
}

/** one contact by id, or `null` — the donor-profile lookup. archived rows included. */
export async function findContactById(db: Db, id: string): Promise<Contact | null> {
	const [row] = await db.select().from(contact).where(eq(contact.id, id)).limit(1);
	return row ?? null;
}
