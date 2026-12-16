import { type SQL, sql } from 'drizzle-orm';
import {
	blob,
	check,
	foreignKey,
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
	uniqueIndex
} from 'drizzle-orm/sqlite-core';
import type { AnySQLiteColumn, SQLiteColumn } from 'drizzle-orm/sqlite-core';
import { uuidv7 } from 'uuidv7';
import { ACCOUNT_TYPES, type AccountType } from '../../accounts/types';
import { CONTACT_KINDS, type ContactKind } from '../../contacts/kinds';
// type-only, so there is no runtime edge at all — and packages/form/src/v1.ts imports nothing, by
// its own permanent rule, so no back-edge into this file is possible either. see
// `RECURRING_INTERVALS`, which is the wire's frequency vocabulary minus `one_time`.
import type { Frequency } from '@better-giving/form/v1';
// type-only, from a module that imports nothing.
import type { SocialLink } from '@better-giving/operator/console/org';
import { PROGRAM_MODES, type ProgramMode } from '../../forms/program-modes';
import { CAMPAIGN_TYPES, type CampaignType } from '../../page/campaign-types';
import { PAGE_KEYS, PAGE_STATES, PAGE_TYPES, type PageState, type PageType } from '../../page/keys';
import { FORM_STATUSES, type FormStatus } from '../../forms/statuses';
import { PROGRAM_STATUSES, type ProgramStatus } from '../../programs/statuses';
import { RECURRING_PLAN_STATUSES, type RecurringPlanStatus } from '../../recurring/statuses';
import { WEBHOOK_EVENT_TYPES, type WebhookEvent } from '../../webhooks/catalog';
import type { PostableAccountId } from './postable';

// one dialect (sqlite) and one driver behind it, and nothing here may reference D1 — see
// ./client.ts, the only module that names it, which is where the transaction ban and the
// `batch()` contract are stated once instead of at every call site. there is no second
// driver, no container path and no self-host target: the write path is D1's `batch()` and
// the absence of an interactive transaction is designed around rather than worked around,
// so adding another store is a second implementation of the ledger's write path rather than
// a driver swap.
//
// model the domain past what the UI renders. a table is shaped for what it holds, never cut
// down to the columns a first screen writes.
//
// encodings fixed project-wide:
//   money  -> integer minor units, unit in the column name (`total_minor`). never
//             numeric/real: NUMERIC affinity silently stores a non-integer as float64,
//             and a ledger whose entry groups must sum to exactly zero cannot survive
//             that.
//   ccy    -> every amount is reachable to exactly one currency — either a `currency`
//             text on its own row, or on the row that contains it. not "a currency on
//             every money-bearing row", which is a stricter claim than this schema makes:
//             `ledger_entry.amount_minor` reads its `entry_group`'s, because an
//             entry mixing currencies cannot sum to zero and so has nowhere to put a
//             second one; `line_item` reads its `donation`'s for the same reason (see
//             the carve-out on that table). where the column does exist it carries
//             `currencyCheck` below — sqlite has no CHAR(3), so unconstrained text
//             accepts anything, and 'usd' vs 'usd' is two currencies that sum apart
//             while every row reads clean.
//             `payment` is the deliberate exception to reading "one currency per amount"
//             as "one currency per gift": `payment.currency` is the settlement currency
//             and may legitimately differ from its `donation.currency`, because a rail can
//             settle in a currency other than the one pledged. that is modelling past the
//             UI on purpose — v0 assumes a single org currency and will write the same
//             three letters on both rows — and it is why there is no check, and could not
//             be one: "equals my donation's currency" is cross-row. `line_item` still gets
//             no currency column of its own; see the carve-out on that table, which is a
//             different claim.
//   time   -> integer unix milliseconds UTC on every `_at` column. `created_at` is
//             system time; ledger/settlement rows additionally carry `occurred_at`
//             (business time). never text ISO-8601.
//   ids    -> text uuidv7 generated app-side by the `id()` helper below, with these
//             exceptions: `form.id` is a prefixed random string, for the reasons on the
//             `formId` helper; `pledge.id` is the uuid the donor's form minted, which the
//             gift a received pledge becomes takes as its `donation.id`
//             (../donations/receive-pledge.ts); `org_profile`, `quickbooks_connection`,
//             `sponsor_event_cursor`, `member_list`, `member_snapshot_outbox`,
//             `notification_address_version` and `notification_address_outbox` are singletons
//             with a fixed id; `dispute`,
//             `quickbooks_sync` and `image_bytes` are keyed by their parent row's id; and
//             `webhook_delivery`, `supporter_link`, `supporter_session`, `pledge_rail` and
//             `ticker` are keyed by a value of their own (a `msg_` id, a token hash, a
//             method, a symbol).
//             sqlite has no gen_random_uuid(), so generation is ours either way; v7 is
//             time-ordered, which keeps index locality on the append-only tables.
//             text(36), not blob(16) — legibility beats index size at nonprofit scale.
//   enums  -> check constraints derived from the TS const array (see `enumCheck`),
//             never option tables and never a hand-typed second copy of the list.
//             most of those arrays are declared inline below, which is correct and
//             stays. one moves out only under this test: this file imports only from
//             leaves, and nothing it imports may import it back — so a vocabulary moves
//             to a leaf the moment a module this file itself needs to import from needs
//             it. a consumer that only reads downstream from here is not a reason.
//             `ACCOUNT_TYPES` failed the test — ./accounts.ts, which mints the
//             `PostableAccountId` this file stamps, needed it — and lives in
//             ../../accounts/types.ts. `CONTACT_KINDS` moved for a different reason
//             (client reach; see ../../contacts/kinds.ts), and `FORM_STATUSES`,
//             `PROGRAM_STATUSES` and `PROGRAM_MODES` moved for that same reason (see
//             ../../forms/statuses.ts, ../../programs/statuses.ts and
//             ../../forms/program-modes.ts): a component renders the words and cannot
//             import from `$lib/server/**` at all. the page document's key names live in
//             ../../page/keys.ts, since the page catalog reads the keys the checks here do,
//             and `PAGE_TYPES` joined them there because the catalog reads a page by its type
//             (../../page/catalog.ts), and `PAGE_STATES` because ../../page/ended.ts reads
//             whether a page has ended. `CAMPAIGN_TYPES` was born beside them
//             (../../page/campaign-types.ts), for a campaign's kind, which nothing in this
//             release writes.
//             this list is every vocabulary that has left, and a move not added to it makes
//             it read as complete while under-reporting.
//             one vocabulary is not derived into a check at all: the tribute kind, on
//             `donation.tribute_kind` and `pledge.tribute_kind`. the donation column
//             arrived by `ADD COLUMN` on a table with children, where drizzle-kit
//             generates a check as the rebuild rule 2 below describes. a hand-written
//             `ADD COLUMN ... CHECK` adds one in place, as migrations/0025 does.
//             `TRIBUTE_KINDS` is the donation form's
//             own — `@better-giving/form/v1` — and is not imported here: the parse
//             boundaries are the whole of the constraint, and the column says so at its
//             own site.
//   rates  -> integer scaled by 1e8 (`_e8`), never float. rates are not money.
//   extend -> a JSON column plus a typed registry, never a new column. D1 caps a
//             table at 100 columns and no org action may consume one: no mechanism may
//             let an org add a column, so crossing that limit takes a migration under
//             review and can never be reached by anything an operator does on a screen.
// single-tenant: no org_id, no tenancy column, no row-level security and no tenancy seam,
// anywhere in this schema or in the query layer over it.
//
// ---------------------------------------------------------------------------
// five rules for anyone editing this file. all five are about `drizzle-kit
// generate`, whose output is a draft, not a reviewed migration. read every generated
// .sql before committing it.
//
// 1. append new columns after `archived_at`. never reorder.
//    a column added at the end becomes a plain `ALTER TABLE ... ADD COLUMN`. a
//    column inserted anywhere else — including the natural-looking spot just before
//    `created_at` — makes drizzle-kit emit the create-copy-drop-rename table
//    rebuild, and its copy step is
//        INSERT into __new_account(...,"sort_key") SELECT ...,"sort_key" from account
//    where `"sort_key"` does not exist on the old table. this repo's client is built
//    with `DQS=0`, so that statement raises `no such column` and the migration rolls
//    back (CONTRIBUTING.md → Migrations). on the Cloudflare flavor it may not error:
//    if D1 keeps sqlite's double-quoted-string-literal fallback on, every row silently
//    gets the text 'sort_key'. that D1 keeps it on is unverified; no Cloudflare page
//    says either way (https://sqlite.org/quirks.html#dblquote describes the fallback).
//
// 2. if a generated migration rebuilds a table, hand-edit its pragmas.
//    drizzle-kit wraps a rebuild in `PRAGMA foreign_keys=OFF` / `=ON`. sqlite documents
//    that pragma as a no-op inside a transaction, and the whole migration runs in one:
//    `applyMigrations` in ./migrate.ts sends each file whole inside one write
//    transaction. so the rebuild's `DROP TABLE account` fails with FOREIGN KEY
//    constraint failed. two ways in: a separate child table holding rows that point at
//    the dropped table, and — the one live today — the self-reference, which fails
//    specifically because drizzle renders the new table's FK as `REFERENCES
//    account(id)`, i.e. the table it is about to drop, leaving the copied 4110/4120 rows
//    pointing at it. (a rebuild whose FK targeted `__new_account` instead would survive;
//    drizzle does not emit that.) so this is live today, not a future problem. it aborts
//    atomically, but it is `pnpm db:migrate` that fails, ahead of the server, so a fork
//    that hits it cannot bring its database forward at all. replace the emitted pair with
//        PRAGMA defer_foreign_keys=true;  ...rebuild...  PRAGMA defer_foreign_keys=false;
//    under which the `DROP` no longer fails on the rows pointing at the table, and
//    the deferral lasts to the end of the file's transaction. the closing `=false` is
//    not optional: the rename does not take back the violations the drop counted, so
//    without it the commit fails with every row resolving. the `=false` clears the
//    violations deferred so far (https://github.com/sqlite/sqlite/blob/version-3.45.1/src/pragma.c#L1134),
//    so the commit checks nothing and a rebuild that left child rows pointing at nothing
//    — a copy step skipped, a row not copied — commits with them orphaned.
//    `applyMigrations` checks foreign keys before its commit (./migrate.ts), and a
//    rebuild file after 0047 carries a foreign key guard of its own (CONTRIBUTING.md →
//    Migrations). a rebuild's rows are also read back by
//    `newest-migration.db.spec.ts`'s "leaves no foreign key pointing at nothing".
//    two caveats on the deferral. it resets at every commit, so it covers one
//    transaction and must be re-set if a rebuild is ever split across files. and
//    `ON DELETE CASCADE` is never deferrable — a cascade is an action, not a violation,
//    so it fires during the rebuild's implicit delete and empties the child table, leaving
//    no orphan for any check to find.
//    that is why exactly two FKs in this schema carry a cascade —
//    `auth_session.user_id` and `auth_account.user_id`, both onto `auth_user.id` and each
//    argued at its own declaration in ./auth-schema.ts — and no other may: a session or a
//    credential is worthless without its user and no accounting record hangs off any of the
//    three tables, so a silently fired cascade there costs a logged-out admin rather than
//    books nobody can reconcile. every domain FK is `NO ACTION`, and `strict.db.spec.ts`
//    reads `pragma_foreign_key_list` over every table and fails on a third.
//    this is why every constraint on `account` below landed in the first migration:
//    adding one afterwards is this path.
//    a self-referencing FK adds one more edit. the rebuild's `DROP TABLE payment` deletes
//    every row with foreign keys on, and each delete searches both tables whose FK names
//    `payment` — the old table and `__new_payment` — so with the FK column unindexed on
//    either one the drop is rows × rows, which at tens of thousands of payments is past D1's
//    per-query time limit. drizzle creates the indexes only after the rename, so the index
//    on that column moves up to `__new_payment` before the `DROP`. index names are global
//    to the schema, and the old table still holds the real name at that point: create it
//    under a `__new_` name, and after the rename drop that and keep drizzle's `CREATE INDEX`.
//    `payment.parent_payment_id` is the one such column today.
//
// 3. every table is `STRICT`, and the keyword is hand-patched into the SQL.
//    drizzle-kit has no `STRICT` concept — this file cannot ask for it, and the
//    snapshots in migrations/meta/ cannot record it — so the keyword lives only in the
//    generated `.sql`, appended by hand as `) STRICT;`. do that to every CREATE TABLE
//    that reaches migrations/, whatever wrote it — generated, hand-written, the
//    `IF NOT EXISTS` form, and the `CREATE TABLE __new_<table>` inside rule 2's rebuild,
//    which is the one that goes missing with nobody having typed anything. it is what
//    turns `integer` from an affinity into a constraint: without it a real that does not
//    round-trip stores as float64 in an `integer` column and every SELECT still reads
//    clean, which is exactly how an entry group sums to something other than zero with
//    no wrong-looking row in it.
//    the trap is that drizzle cannot see the keyword either, so it reports no drift
//    with or without it — and rule 2's rebuild recreates the table from the snapshot,
//    i.e. without `STRICT`, silently. `strict.db.spec.ts` reads
//    `pragma_table_list` after
//    applying every migration and fails on any table that lost it; that spec is the
//    only thing standing between a generated rebuild and a schema that quietly stopped
//    enforcing its own encodings, and it gets its chance in ci.yml —
//    the rebuild is caught before it is ever deployed, which
//    matters because putting the keyword back afterwards needs a rebuild of its own, on
//    a table D1 will not let you drop, so it is there at birth or never.
//    `STRICT` does not subsume a check (see `boolCheck` below — STRICT INTEGER takes
//    `2`, and takes numeric text), so never drop one for it.
//
// 4. a rebuild re-emits a functional index backticked, and it will not run.
//    rule 2's rebuild drops the table's indexes with it and recreates them at the end,
//    but it renders an expression index by quoting the whole expression as a name:
//        CREATE INDEX ... ON `contact` (`lower("primary_email")`)
//    backticks make that an identifier, so sqlite looks for a column called
//    `lower("primary_email")` and fails with `no such column`. the original migration
//    wrote the same index unquoted and worked; only the rebuild path re-renders it.
//    strip the outer backticks. this one is not silent — it errors — but it errors
//    inside `pnpm db:migrate` against the deployment's file, and nothing upstream of that
//    reads the emitted SQL: lint, check and the suite all ran at commit time and `build`
//    ran first without looking at migrations/ at all. so the upgrade dies at the migration
//    with no gate having had a chance. `contact_primary_email_lower_idx`
//    is the only functional index today; every future one inherits this.
//
// 5. a rebuild's CHECK constraints keep naming the table it is about to stop being.
//    every check here renders qualified — `CHECK("payment"."direction" in (...))` is what
//    `enumCheck` and its neighbours emit — so inside rule 2's rebuild each one reads
//    `"__new_payment"."direction"`, naming the table the rebuild creates. `ALTER TABLE
//    __new_payment RENAME TO payment` rewrites the table's own name in its stored SQL and
//    leaves that qualifier pointing at a table that no longer exists.
//    sqlite 3.43 refuses the rename outright — `error in table payment after rename: no such
//    column: __new_payment.direction` — and takes the whole migration down with it. workerd's
//    sqlite accepted the same file, which is the half that matters: the suite runs there, so a
//    rebuild left as generated passes every gate and is then a coin toss at `deploy`'s one-way
//    door, decided by whichever sqlite the remote database happens to be built on.
//    strip the qualifier: `CHECK("direction" in (...))`. an unqualified column reference in a
//    check resolves against whatever the table is called, so it survives the rename on both.
// ---------------------------------------------------------------------------

/** the default primary-key column: text uuidv7, generated app-side. */
const id = () =>
	text('id')
		.primaryKey()
		.$defaultFn(() => uuidv7());

/**
 * crockford's base32 minus `i`/`l`/`o`/`u` — no glyph pair a human can confuse when a
 * form id is read off a screen or dictated, and no accidental words. 32 symbols divides
 * 256 exactly, so masking a random byte to 5 bits stays uniform.
 */
const FORM_ID_ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

/**
 * `form.id` — not a uuidv7, because it is public: it sits in the org's own HTML, inside
 * the embed snippet, and is quoted back by an unauthenticated `/api/v1` request.
 *
 * a uuidv7 would leak its creation time and, worse, place every form a deployment ever
 * made in one narrow, ordered keyspace — the property that makes v7 good for index
 * locality is exactly what makes it guessable here. 16 random bytes -> 16 symbols is 80
 * bits, unenumerable by construction.
 *
 * `crypto.getRandomValues` and not `Math.random`: both workerd and node 22 have it, and
 * this id's unguessability is a security property rather than a convenience. the prefix
 * is not constrained in the database — see `form_id_length_check` below for why.
 */
const formId = () => text('id').primaryKey().$defaultFn(mintFormId);

/**
 * a fresh `form.id`, as the column's default mints it. `ownedFormInsert` in ../forms/queries.ts
 * says why a write names one itself.
 */
export function mintFormId(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	let out = 'frm_';
	for (const b of bytes) out += FORM_ID_ALPHABET[b & 31];
	return out;
}

/** ms-precision unix timestamp; drizzle surfaces it to TS as a `Date`. */
const at = (name: string) => integer(name, { mode: 'timestamp_ms' });

/** system time of insert. defaulted here so it is not a rule with N call sites. */
const createdAt = () =>
	at('created_at')
		.notNull()
		.$defaultFn(() => new Date());

/**
 * system time of last write. `$onUpdateFn` is what keeps it honest — without it
 * `db.update(x).set({ ... })` compiles fine and leaves this at the insert value
 * forever.
 */
const updatedAt = () =>
	at('updated_at')
		.notNull()
		.$defaultFn(() => new Date())
		.$onUpdateFn(() => new Date());

/**
 * a closed vocabulary as a SQL list, for a check's `in (...)`.
 *
 * `sql.raw` is safe because every input is one of the `as const` vocabularies this module
 * declares or imports from a leaf, never a value off a request.
 */
const quotedList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

/**
 * check body for a closed enum, derived from the TS const array so a new member
 * cannot update the union while leaving the constraint behind — which would compile
 * and then be rejected by the database at runtime.
 */
const enumCheck = (col: SQLiteColumn, values: readonly string[]) =>
	sql`${col} in (${quotedList(values)})`;

/**
 * `integer({ mode: 'boolean' })` is an affinity, not a constraint: `2` and `'yes'`
 * both insert, and drizzle maps them back with `Number(value) === 1`, so both surface
 * in TS as `false`. a deductible account would silently become non-deductible and
 * receipts would understate. `STRICT` would not catch this either — STRICT INTEGER
 * accepts 2 happily — so the check is the only thing that does.
 */
const boolCheck = (col: SQLiteColumn) => sql`${col} in (0, 1)`;

/**
 * check body for a text column that must carry an actual value. `notNull` alone does
 * not say that — `''` satisfies it — and `STRICT` says nothing about content, only
 * type: a blank string is a well-typed text.
 *
 * `trim(x, char(...))` rather than the one-argument `trim(x)`, which strips only
 * U+0020: a lone tab or newline would clear the one-argument form and still render as
 * an empty cell. `char()` is deterministic, so sqlite permits it in a check.
 *
 * the set is the five ASCII whitespace codepoints plus NBSP, and every one of them was
 * verified to insert past the narrower `char(32, 9, 10, 13)`:
 *   32  space   9 tab   10 LF   13 CR   — the ASCII four
 *   11  VT      12 FF                   — a lone `char(11)` satisfies that narrower set
 *   160 NBSP                            — the one that matters
 * NBSP is what a paste out of Word or a `&nbsp;` in a copied cell produces, so a form
 * named a single U+00A0 renders blank on every screen with the constraint satisfied and
 * no row looking wrong. that is the same silent-divergence class `STRICT` and the
 * uppercase half of `currencyCheck` exist for, which is why it is worth six extra bytes.
 *
 * still not as wide as JS `.trim()`, which is fully unicode-aware — U+2028/U+2029, the
 * U+2000..U+200A quad block, U+3000. those are not reachable by a paste from a word
 * processor, the parser is the layer that gets the full set right, and widening this one
 * later costs a table rebuild (rule 2 above) — which is the same reason it is not left at
 * the narrower form either. add to the tail of the list if a real value ever gets past.
 */
const notBlank = (col: SQLiteColumn) => sql`trim(${col}, char(32, 9, 10, 11, 12, 13, 160)) <> ''`;

/**
 * `notBlank` for a nullable column, where null means "not stated" and `''` means
 * "stated as nothing" — only the second is the bug.
 *
 * the `is null` disjunct is documentation, not logic: a check is satisfied by anything
 * that is not false, `trim(null, ...) <> ''` evaluates to null, and a null therefore
 * already passes `notBlank` on its own. it is written out because the constraint is
 * read far from the column definition and "may this be absent?" is the first question
 * asked of it — the same reason `account_tax_rate_e8_check` spells its own out.
 */
const optionalNotBlank = (col: SQLiteColumn) => sql`${col} is null or ${notBlank(col)}`;

/**
 * check body for a currency column: three ASCII letters, uppercase.
 *
 * one helper rather than a literal per table, because the whole value of the constraint
 * is that every currency column agrees byte for byte. a form that accepts Stripe's
 * lowercase `usd` while `entry_group` rejects it does not fail loudly — it splits the
 * books into 'usd' and 'usd', which group and sum separately with every row reading
 * clean. the full rationale sits on `entry_group_currency_check` below, the first call
 * site; widening any of these later is the table rebuild that rule 2 describes, so they
 * are stricter than the documented `length = 3` on purpose.
 *
 * the `glob` term is what makes it a currency rather than three bytes. without it,
 * `length = 3 and x = upper(x)` admits `'123'` — verified: it inserts —
 * along with `'$$$'`, `'   '` and `'ÉUR'`, because sqlite's `upper()` is ASCII-only and
 * leaves every non-ASCII codepoint alone, so an accented or Cyrillic string equals its own
 * `upper()`. an ISO-4217 code is three letters and nothing else, and a `'123'` in a
 * currency column is a books-wide split exactly like `'usd'` is.
 *
 * `glob` and not `like`: `like` is case-insensitive for ASCII by default, so
 * `like '[A-Z][A-Z][A-Z]'` would both accept 'usd' and treat the brackets as literals.
 * glob ranges are over codepoints, which is what excludes 'ÉUR' (U+00C9 sorts above 'Z').
 *
 * the glob subsumes the other two terms — three bracket atoms is a length and `A-Z` is
 * uppercase-ASCII. they stay because each names one property the column has, this check is
 * read far from the column, and dropping a term from a check is the table rebuild rule 2
 * describes rather than an edit.
 */
const currencyCheck = (col: SQLiteColumn) =>
	sql`length(${col}) = 3 and ${col} = upper(${col}) and ${col} glob '[A-Z][A-Z][A-Z]'`;

/**
 * check body for a JSON column holding a top-level array. `json_valid` first: without
 * it 'not json at all' inserts fine and the failure surfaces as a parse throw at read
 * time, far from the writer. the `json_type` half is what excludes an object, a bare
 * number, and JSON `null` — all of which are valid JSON and none of which a caller
 * expecting a list can iterate.
 */
const jsonArray = (col: SQLiteColumn) => sql`json_valid(${col}) and json_type(${col}) = 'array'`;

/**
 * check body for a JSON column holding a top-level object. same reasoning as
 * `jsonArray`; `contact_attributes_object_check` is the precedent.
 */
const jsonObject = (col: SQLiteColumn) => sql`json_valid(${col}) and json_type(${col}) = 'object'`;

// the kind vocabulary is shared with the pages that render it — see the note in
// ../../contacts/kinds.ts. the check below is still derived from that same array, so a
// value the union admits is one the database accepts by construction.

/**
 * the hub every other record points at — donors, employers, funds' counterparties,
 * households. modelled past what v0 renders: `kind` already admits organizations
 * and households so a matching-gift employer or a joint household does not need a
 * migration later.
 */
export const contact = sqliteTable(
	'contact',
	{
		id: id(),
		kind: text('kind').$type<ContactKind>().notNull(),

		// denormalized and always populated, so a list view never has to branch on kind.
		displayName: text('display_name').notNull(),

		// individuals
		firstName: text('first_name'),
		lastName: text('last_name'),
		// organizations
		legalName: text('legal_name'),

		/**
		 * denormalized primary. multi-value child tables (contact_email, contact_phone,
		 * contact_address) are a later commit; this stays the primary once they exist.
		 *
		 * look it up as `where lower(primary_email) = lower(?)`, never
		 * `eq(contact.primaryEmail, x)`. only the functional index exists, so a plain
		 * equality predicate is a full table scan — and it is the wrong semantics for
		 * dedupe anyway, since donors retype their address in any case. there is
		 * deliberately no second plain index: at nonprofit scale the scan is
		 * irrelevant and a duplicate index only costs writes.
		 */
		primaryEmail: text('primary_email'),
		primaryPhone: text('primary_phone'),

		// replaces per-org custom fields. a typed registry layers over this later;
		// the column itself is what keeps orgs from ever adding a column. the TS type
		// stays `string` on purpose — parsing belongs to the registry, not the driver.
		attributes: text('attributes').notNull().default('{}'),

		createdAt: createdAt(),
		updatedAt: updatedAt(),
		// soft delete. a donor with financial history is never hard-deleted.
		archivedAt: at('archived_at'),
		// append new columns below this line — see rule 1 at the top of this file.

		/**
		 * the donor's own answer about being written to.
		 *
		 * nullable, and the null is the whole point: never asked has to stay distinguishable from
		 * said no, because that is the distinction a consent record exists to make. an org mailing
		 * everyone it holds needs to know which of the two a row is, and a column defaulting to `0`
		 * would answer "declined" for every contact staff typed in — /admin's create form asks
		 * nothing about consent, so it writes null here and means it.
		 *
		 * it holds the most recent explicit answer rather than the first. a returning donor's gift
		 * carries a fresh one — `QuoteRequest.consentedToContact` in packages/form/src/v1.ts is required —
		 * and true -> false is a withdrawal, so an answer written only on insert would discard it.
		 * ../contacts/queries.ts is where both writes live.
		 *
		 * nullable and checked, which is not a contradiction: a sqlite CHECK fails only on a false
		 * result, and `NULL in (0, 1)` is NULL. so `contact_consented_to_contact_bool_check` below
		 * refuses a `2` without making an answer required.
		 */
		consentedToContact: integer('consented_to_contact', { mode: 'boolean' })
	},
	(t) => [
		check('contact_kind_check', enumCheck(t.kind, CONTACT_KINDS)),
		/**
		 * `notNull` does not keep the "always populated" promise the column comment above
		 * makes: `''` satisfies NOT NULL, and `STRICT` does not help either — it
		 * constrains a value's type, and a blank string is a well-typed text. without
		 * this a list view renders a nameless row and the operator has no handle on the
		 * contact at all. `contacts/contact-input.ts` derives the value and refuses a
		 * blank today, but that is an application promise on a column the schema claims
		 * unconditionally.
		 */
		check('contact_display_name_not_blank_check', notBlank(t.displayName)),
		// without this, 'not json at all' inserts fine and the failure surfaces as a
		// parse throw at read time, far from the writer. the registry assumes an
		// object, so [] / 3 / null are excluded too.
		check('contact_attributes_object_check', jsonObject(t.attributes)),
		/**
		 * what a missing bool check costs is stated at `boolCheck` above, and it costs more here
		 * than anywhere: a `2` stores and reads back as `false`, i.e. as a refusal the donor never
		 * gave, on the one column in this schema that exists to record what they said.
		 * `./consent-check.db.spec.ts` reads the constraint back off the migrated database
		 * rather than off this line.
		 *
		 * it permits NULL as well as 0 and 1, which is the column comment's third state and not
		 * an oversight — see there.
		 */
		check('contact_consented_to_contact_bool_check', boolCheck(t.consentedToContact)),
		// case-insensitive email lookup — the dedupe path. lower() is deterministic,
		// so sqlite permits it in an index.
		index('contact_primary_email_lower_idx').on(sql`lower(${t.primaryEmail})`),
		index('contact_last_name_idx').on(t.lastName),
		/**
		 * the read API's donors in its two orders: newest first by when the donor was recorded, and
		 * oldest change first (`readDonorPage` in ../integrations/donor.ts). partial on that list's own
		 * `archived_at is null`, so each holds the donors the list serves, in the order a page reads
		 * them, and a page is neither a scan nor a sort of `contact` —
		 * ../integrations/list-pages.plan.db.spec.ts holds the plan to them.
		 */
		index('contact_unarchived_created_at_idx')
			.on(t.createdAt, t.id)
			.where(sql`${t.archivedAt} is null`),
		index('contact_unarchived_updated_at_idx')
			.on(t.updatedAt, t.id)
			.where(sql`${t.archivedAt} is null`)
	]
);

// the account `type` vocabulary lives in a leaf ../../accounts/types.ts, which imports
// nothing — see the note there for why. the check below is still derived from that same
// array, so a value the union admits is one the database accepts by construction.

/**
 * the chart of accounts — the substrate every ledger entry posts against.
 *
 * rows are seeded by `migrations/0000_initial_schema.sql` with fixed ids identical in every
 * deployment; `src/lib/server/db/accounts.ts` is the only place app code names one,
 * and `accounts.db.spec.ts` is what stops the two from drifting. `code` is the stable
 * business key, `id` is the foreign-key target.
 */
export const account = sqliteTable(
	'account',
	{
		id: id(),
		code: text('code').notNull(),
		name: text('name').notNull(),
		type: text('type').$type<AccountType>().notNull(),

		// receipting: which side of a quid-pro-quo gift this account carries.
		isDeductible: integer('is_deductible', { mode: 'boolean' }).notNull().default(false),
		// sales/VAT accounts, so tax is reported separately from contributed revenue.
		isTax: integer('is_tax', { mode: 'boolean' }).notNull().default(false),
		/**
		 * false only on reporting rollups. one ledger entry naming a rollup makes every
		 * report over that subtree double-count, with no error anywhere — so the flag
		 * lives in the database, and `PostableAccountId` in ./postable.ts makes the
		 * rollup unrepresentable in the posting call rather than merely discouraged.
		 */
		isPostable: integer('is_postable', { mode: 'boolean' }).notNull().default(true),
		// rate x 1e8 — 8_250_000 is 8.25%. null on every non-tax account, and null on
		// tax accounts until the org sets its jurisdiction's rate.
		taxRateE8: integer('tax_rate_e8'),

		// self-referencing chart hierarchy. no cascade: an account with ledger entries
		// under it must never disappear because a parent was removed.
		parentId: text('parent_id').references((): AnySQLiteColumn => account.id),

		createdAt: createdAt(),
		updatedAt: updatedAt(),
		// an account that has ever been posted to is archived, never deleted.
		archivedAt: at('archived_at')
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check('account_type_check', enumCheck(t.type, ACCOUNT_TYPES)),
		check('account_is_deductible_bool_check', boolCheck(t.isDeductible)),
		check('account_is_tax_bool_check', boolCheck(t.isTax)),
		check('account_is_postable_bool_check', boolCheck(t.isPostable)),
		// rates are integers scaled by 1e8, bounded at both ends: without the upper
		// bound 825000000 (825%) passes as readily as 8250000 (8.25%).
		check(
			'account_tax_rate_e8_check',
			sql`${t.taxRateE8} is null or (${t.taxRateE8} >= 0 and ${t.taxRateE8} <= 100000000)`
		),
		// self-parenting is the accident that actually happens (an admin form defaulting
		// parent to the current row), and it makes a recursive-CTE rollup never
		// terminate. longer cycles are cheap to detect app-side and not worth a trigger.
		check('account_parent_not_self_check', sql`${t.parentId} is null or ${t.parentId} <> ${t.id}`),
		uniqueIndex('account_code_idx').on(t.code),
		index('account_parent_id_idx').on(t.parentId),
		/**
		 * not a uniqueness rule — `id` is already the primary key, so this index constrains
		 * nothing new. it exists to be a FOREIGN KEY target: sqlite resolves a composite FK
		 * only against a parent UNIQUE index over exactly those columns. three tables point
		 * here — `ledger_entry(account_id, account_is_postable)`,
		 * `form(revenue_account_id, revenue_account_is_postable)` and
		 * `line_item(revenue_account_id, revenue_account_is_postable)` — which is what makes
		 * a rollup account unnameable by a posting, a form or a line; see the FK comments on
		 * those tables.
		 *
		 * it is created ahead of `ledger_entry`, the first table to point at it.
		 * that ordering is not cosmetic: sqlite resolves a composite FK against this index at
		 * DML time, not at CREATE TABLE, so an index living in a later migration file is
		 * legal on the way in and a `foreign key mismatch` on the first insert — the same
		 * "legal at create, explodes later" trap that kept `recurring_id` off `donation` until
		 * `recurring_plan` existed to point at.
		 *
		 * it also depends on `is_postable` being NOT NULL, which it is above — a nullable
		 * parent column breaks composite FK resolution — and that is the second reason this
		 * index is cheap while the shape it enables is not: `CREATE UNIQUE INDEX` is a
		 * plain statement, but changing `is_postable` would be a rebuild of `account`, and
		 * `4110`/`4120 -> 4100` already make that drop fail on D1.
		 */
		uniqueIndex('account_id_postable_idx').on(t.id, t.isPostable)
	]
);

/**
 * what a journal entry was posted *because of*. paired with `source_id` it is a polymorphic link,
 * which is what lets the ledger exist before `payment`/`donation`/`refund` do — no FK forces those
 * tables to arrive early, and the pair is what the idempotency constraint is built on.
 *
 * `adjustment` is a correction. one a human posts is caused by no record and links to nothing, so
 * its `source_id` is minted for it. the one caused by a record is a dispute's settle-up
 * at its close, keyed on its refund-direction row, or on the disputed payment where no opening was
 * recorded.
 *
 * `payout` is a hosted site's income: its fiscal sponsor is its only payment provider, and the site
 * books grant income when a payout settles, and takes it back when the payout is returned, in whole
 * or in parts. its gifts post nothing. it is keyed on the sponsor's payout or return id, not a
 * `payment.id`.
 *
 * the grain of every member is on `entry_group_source_idx` below, which is the constraint it is
 * part of.
 *
 * a dispute adds no member. what it withdraws is `'refund'` on its refund-direction row, and a won
 * dispute's money back is `'payment'` on that same row — the grain a refund that did not stand
 * already has — so widening this list, which rebuilds `entry_group` under every table pointing at
 * it, is never paid for a dispute.
 *
 * declared here rather than in a leaf, which is the default this file's `enums` rule states: no
 * module this file imports needs it. /admin/books lists journal entries and draws a word for each
 * source from ../../ledger/sources.ts, which takes only this type.
 */
export const ENTRY_SOURCE_TYPES = [
	'payment',
	'donation',
	'refund',
	'fee',
	'adjustment',
	'payout'
] as const;
export type EntrySourceType = (typeof ENTRY_SOURCE_TYPES)[number];

/**
 * one row per journal entry — the thing that must balance.
 *
 * the header exists because `source_type`, `source_id`, `occurred_at`, `currency` and
 * `memo` are facts about the *entry*, not about a line. copied onto every line, two things
 * break at once: `UNIQUE (source_type, source_id)` is unbuildable, because every line of one
 * balanced gift carries the same pair, so the constraint would reject the second line of the
 * *first* gift rather than a redelivered webhook; and nothing stops two lines of one entry
 * disagreeing about `occurred_at`, which silently corrupts the bitemporal audit query. stored
 * once, both go away.
 *
 * bitemporal: `occurred_at` is when the money moved, `created_at` is when we wrote the
 * row. both, so a backdated gift can be posted without lying about when it was recorded
 * — "what did the books say on March 31?" is then answerable and provable.
 *
 * append-only, so no `updated_at` and no `archived_at`: a mistake is a compensating
 * entry, never an overwrite.
 */
export const entryGroup = sqliteTable(
	'entry_group',
	{
		id: id(),
		sourceType: text('source_type').$type<EntrySourceType>().notNull(),
		sourceId: text('source_id').notNull(),

		/**
		 * on the entry, not on the line — an entry mixing currencies cannot meaningfully
		 * sum to zero, so there is nowhere for a second currency to go.
		 */
		currency: text('currency').notNull(),

		/** business time: the accounting date. */
		occurredAt: at('occurred_at').notNull(),
		/** system time: when the row was written. */
		createdAt: createdAt(),
		memo: text('memo')
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check('entry_group_source_type_check', enumCheck(t.sourceType, ENTRY_SOURCE_TYPES)),
		/**
		 * length 3 *and* uppercase. sqlite has no CHAR(3), so without the first half any
		 * string is a currency; without the second half 'usd' and 'usd' are two currencies
		 * that group and sum separately while every row reads clean — the same class of
		 * silent divergence `STRICT` exists to stop. it is stricter than the documented
		 * `length = 3` on purpose: Stripe reports currency lowercase, so the alternative is
		 * a books-wide mixed-case split, and adding the constraint later needs the table
		 * rebuild that rule 2 above describes. `posting.ts` rejects it first, with a message.
		 *
		 * the body lives in `currencyCheck` above rather than here: `form`, `donation` and
		 * `payment` carry three more currency columns that have to agree with this one byte for
		 * byte, and a second copy of the literal is how they would stop agreeing.
		 */
		check('entry_group_currency_check', currencyCheck(t.currency)),
		// a blank source_id would satisfy the unique index exactly once and then collide
		// with every other blank one, i.e. it fails as a mysterious duplicate later.
		check('entry_group_source_id_not_empty_check', sql`length(${t.sourceId}) > 0`),
		/**
		 * where webhook idempotency actually lives. a redelivered Stripe event posts the
		 * same (source_type, source_id) and is rejected by the database — not by a
		 * read-then-write check, which `batch()` cannot do atomically anyway.
		 *
		 * ---------------------------------------------------------------------------
		 * what `source_id` holds, per `source_type`. this index is what makes the pair an
		 * idempotency key, so the grain is part of the constraint and not a call-site detail
		 * — a writer that picks the wrong one gets a rejection that reads exactly like the
		 * redelivery this is here to refuse. decided here and now, before the webhook handler
		 * exists to settle it by accident, the same way `payment_provider_txn_idx` below pins
		 * which id a refund row stores:
		 *
		 *   'donation'   -> `donation.id`. gift recognition, and the only one keyed on the gift:
		 *                   revenue is recognised exactly once per donation, so "once per
		 *                   donation" is the rule this enforces.
		 *   'payment'    -> `payment.id`. one settlement event, one posting. a gift settling in
		 *                   instalments is several `payment` rows and therefore several entries.
		 *                   on a `direction = 'refund'` row it is that refund's reinstatement: the
		 *                   money back where the refund did not stand, or the dispute was won.
		 *   'refund'     -> `payment.id` — the refund's own row, never the donation it reverses.
		 *                   a dispute's withdrawal is one too, its fee inside the same group.
		 *   'fee'        -> `payment.id` of the settlement the fee was deducted from.
		 *   'adjustment' -> a uuidv7 minted for the correction, one per correction, borrowed
		 *                   from nothing — not the payment, donation or entry being corrected.
		 *                   a hand-posted correction answers to no external event, so it has no
		 *                   natural key to be idempotent against, and two identical corrections
		 *                   posted deliberately must both land. any borrowed id makes the
		 *                   second one collide with the first and be refused as a redelivery.
		 *                   only a dispute's settle-up at its close borrows one: the
		 *                   refund-direction row's `payment.id`, one per dispute, so a redelivered
		 *                   close collides — and, for a win whose opening was never recorded, the
		 *                   disputed payment's `payment.id`, one per charge, which holds while a
		 *                   processor opens one dispute per charge.
		 *   'payout'     -> `settled:<payout_id>` when a fiscal sponsor's payout settles, and
		 *                   `returned:<return_id>` for each return against one, the ids the sponsor
		 *                   issues. one type, two prefixes: a payout books once and each part of it
		 *                   returned books once, and a payout id and a return id cannot collide.
		 *
		 * refunds are why this is written down. keying a refund on `donation.id` looks
		 * natural — the refund is "about" that gift — and it makes the second refund on one
		 * gift collide with the first and be refused as a redelivery. a partial refund
		 * followed by the rest of the gift is an ordinary sequence, so that loses a
		 * correction: silently, on a fork we cannot reach, on precisely the path CLAUDE.md
		 * says must be settled by a compensating entry rather than a rollback. `payment.id`
		 * is unique per refund and keeps every correction postable.
		 * ---------------------------------------------------------------------------
		 */
		uniqueIndex('entry_group_source_idx').on(t.sourceType, t.sourceId),
		// the bitemporal audit query filters on business time.
		index('entry_group_occurred_at_idx').on(t.occurredAt),
		// system time, for the read API's walk of changed gifts: `payment_settled_gift_created_at_idx`
		// below says how.
		index('entry_group_created_at_idx').on(t.createdAt, t.sourceId)
	]
);

/**
 * the lines. every line of one `entry_group` sums to exactly zero.
 *
 * **signed amounts: `+` is a debit, `−` is a credit.** that convention is settled
 * project-wide; there is no `direction` column and no per-type sign flipping.
 *
 * five columns, and never more without a reason — this is the hot append table, and the
 * one whose row count drives D1's 100-bound-parameter cap on a `batch()`. the fifth is
 * not a fact about a line: it is the constant `1` the composite postable foreign key
 * below matches on, and it was worth the parameter because the alternative was leaving
 * `account_id` able to name a rollup.
 *
 * `src/lib/server/ledger/posting.ts` is the only module that may INSERT here, and
 * `sole-writer.spec.ts` is what enforces that rather than trusting this sentence.
 */
export const ledgerEntry = sqliteTable(
	'ledger_entry',
	{
		id: id(),
		entryGroupId: text('entry_group_id')
			.notNull()
			.references(() => entryGroup.id),
		/**
		 * no `.references()` here — this column is half of the composite foreign key declared
		 * in the constraint list below, and drizzle would otherwise emit a second,
		 * single-column FK to `account(id)` alongside it, which is the very constraint the
		 * composite replaces.
		 *
		 * no `ON DELETE` action anywhere on this table on purpose. an account that has been
		 * posted to is archived, never deleted, so a cascade would only ever fire on the
		 * accident it exists to survive.
		 *
		 * `$type<PostableAccountId>()` carries the brand through the row type, which is what
		 * makes `NewLedgerEntry` unbuildable from a plain `string` — see ./postable.ts. it is
		 * documentation to a statement run by hand and a real constraint to every writer that
		 * goes through drizzle, and it is the same brand `posting.ts` already takes on
		 * `PostingLine.accountId`, so that value flows in here with no cast.
		 */
		accountId: text('account_id').$type<PostableAccountId>().notNull(),
		amountMinor: integer('amount_minor').notNull(),
		/**
		 * not a fact about this line — the same constant-`1` device `line_item` carries, for
		 * the same reason, and see that column for the drizzle caveat about the default.
		 * never set it at a call site, never read it.
		 */
		accountIsPostable: integer('account_is_postable').notNull().default(1)
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		/**
		 * the postable FOREIGN KEY. identical in shape to `line_item`'s, and the one that
		 * matters most: `line_item` decides what a report says a gift was for, but a ledger
		 * entry naming a rollup makes every report over that subtree double-count, silently
		 * and permanently, because the ledger is append-only and the rollup already sums its
		 * children.
		 *
		 * `PostableAccountId` in ./postable.ts brands the argument `posting.ts` takes, so a
		 * rollup is a compile error at the call site — but that is a type-checker guard and
		 * nothing else, which is precisely the gap this closes: a statement written
		 * by hand, a CSV import or a future writer that never sees the brand
		 * reaches the table directly. paired with `ledger_entry_account_postable_check`
		 * pinning this side to 1, the only `account` rows `account_id` can name are the ones
		 * with `is_postable = 1`, at no extra read — `account_id_postable_idx` does the work.
		 *
		 * the parent unique index is created ahead of this table rather than beside the
		 * table that first needed it: sqlite resolves a composite FK against the parent
		 * index at DML time, so an index arriving in a later file is legal at create and a
		 * `foreign key mismatch` on the first insert.
		 */
		foreignKey({
			columns: [t.accountId, t.accountIsPostable],
			foreignColumns: [account.id, account.isPostable]
		}),
		// a zero line carries no information and is the shape a mis-split produces, so it
		// is a bug signal rather than a harmless no-op. rejected in posting.ts too.
		check('ledger_entry_amount_minor_not_zero_check', sql`${t.amountMinor} <> 0`),
		// the other half of the composite FK: without it, matching `(4100, 0)` against the
		// parent index would satisfy the foreign key perfectly.
		check('ledger_entry_account_postable_check', sql`${t.accountIsPostable} = 1`),
		// group reads: every line of one journal entry.
		index('ledger_entry_entry_group_id_idx').on(t.entryGroupId),
		// balances: `SUM(amount_minor) WHERE account_id = ?`, which is how every total in
		// the app is derived. never a stored running balance.
		index('ledger_entry_account_id_idx').on(t.accountId)
	]
);

// ---------------------------------------------------------------------------
// the donation record: form -> donation -> line_item / payment.
//
// ON DELETE. every foreign key below ships `ON DELETE no action`, which is what drizzle
// emits by default and what must never be edited to `cascade` — not even on a child
// nobody would miss. a cascade is an action, not a violation, so
// `PRAGMA defer_foreign_keys=true` (rule 2 above, the pragma every future table rebuild
// depends on) does not defer it: the rebuild's `DROP TABLE <parent>` performs an
// implicit delete of every parent row, the cascade fires against a table nobody was
// touching, the child is silently emptied, and the deferred check at commit then passes
// because the orphans it was watching for were tidied away. that is the one hazard in
// this family of tables that is both silent and unrecoverable, so: no action, always.
// ---------------------------------------------------------------------------

/**
 * an organisation's named cause: what a fundraiser calls the thing a gift went to — a clean-water
 * programme, a scholarship, a gala appeal. a form pins one, offers the donor the active list, or
 * asks about none at all, and the gift records which one it went to.
 *
 * not the chart of accounts and never a stand-in for it. `form.revenue_account_id` decides which
 * fund a gift posts to and this decides what the organisation calls where it went; three causes
 * posting to `4110` is the ordinary case, and a cause needing its own revenue account is a change
 * to that column rather than to this table.
 *
 * a cause is archived and never deleted, which is what lets every reference into this table —
 * `form.program_id` and `donation.program_id` — carry no `ON DELETE` action of any kind and need
 * none. the row a recorded gift points at is still there, so the pointer always resolves. there is
 * no delete query in ../programs/queries.ts either, and a hard delete would be one of two losses:
 * a gift that can no longer say where it went, or a total an organisation already reported
 * silently rewritten.
 *
 * no row is seeded. a cause is one organisation's own wording, so there is nothing a fork could
 * inherit — the same reason `form` seeds none.
 */
export const program = sqliteTable(
	'program',
	{
		id: id(),
		/** what the organisation calls this cause, on a staff screen and on a donation form alike. */
		name: text('name').notNull(),
		/** a sentence for a donor, and null where the name says it on its own. */
		description: text('description'),
		status: text('status').$type<ProgramStatus>().notNull().default('active'),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
		// causes archive, they never delete. this is the timestamp of the `status = 'archived'`
		// transition, not a soft delete.
		archivedAt: at('archived_at'),
		/**
		 * the cause's photo on a donor page's chooser and on its own program page, null for none. it
		 * rides the program's own save, so there is no `_previous` beside it.
		 */
		imageId: text('image_id').references(() => image.id)
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check('program_status_check', enumCheck(t.status, PROGRAM_STATUSES)),
		check('program_name_not_blank_check', notBlank(t.name)),
		// nullable, so "not stated" is the normal state and only `''` is the bug — the same
		// distinction `optionalNotBlank` draws for `donation.source`. it is here at birth because
		// adding it afterwards is the table rebuild rule 2 describes.
		check('program_description_not_blank_check', optionalNotBlank(t.description)),
		/**
		 * one cause per name, and it is what makes a list of them readable: two rows called
		 * "Clean Water" are two causes a donor's picker draws identically and no report can
		 * separate, told apart only by an id no screen renders.
		 *
		 * the comparison is `collate nocase`, so "Clean water" is a name "Clean Water" already
		 * carries. capitals are all a screen would have left to tell that pair apart, and a picker,
		 * the gifts table and a receipt each render the name and nothing else. sqlite's nocase
		 * folds ascii a-z alone, so two names differing only in the case of a letter outside that
		 * range are still two causes.
		 *
		 * the stored name keeps the capitals the operator typed: nothing lowercases on the way in,
		 * and ../programs/program-input.ts trims and does no more than that.
		 *
		 * archived rows are in the index too. a retired cause keeps its name because the gifts
		 * recorded against it still render it, so letting a new one take the name would make one
		 * word mean two causes inside one report.
		 */
		uniqueIndex('program_name_idx').on(sql`${t.name} collate nocase`)
	]
);

/**
 * a donation form: the only donor-facing artifact this deployment produces, served on the
 * org's own site or on the donation page this deployment serves on its own address. one
 * deployment serves many — a general fund, a gala, a memorial.
 *
 * this is where the chart of accounts gets hidden. `line_item` needs a
 * `revenue_account_id` and no fundraiser will ever pick one; they pick a form, and the
 * fund rides along. the "Fund" wording the UI shows is this table.
 *
 * modelled past what v0 renders: `/api/v1` and the embed are deferred, and the table is
 * shaped for the whole of what a form will hold rather than for the columns a first
 * screen writes.
 *
 * no row is seeded, so a deployment starts with no forms and the first one is made by a
 * human in /admin/forms. seeding one would mean committing a public id — every form id
 * that ever ships would be the same 80 bits in every fork — to save a step that a
 * fundraiser has to take anyway, since a form nobody named or pointed at a fund is not
 * one they can use. `donation.form_id` is nullable because staff-entered cash and cheques
 * have no form behind them.
 *
 * a page — the donation page or a campaign — owns one row here as its donation settings
 * (`page.form_id`), made with the page rather than in /admin/forms. `page` says what owning it means.
 */
export const form = sqliteTable(
	'form',
	{
		id: formId(),
		/** staff-facing label. never shown to a donor. */
		name: text('name').notNull(),
		status: text('status').$type<FormStatus>().notNull().default('draft'),
		/**
		 * the fund this form's gifts post to.
		 *
		 * no `.references()` here — half of the composite foreign key in the constraint list
		 * below, and drizzle would otherwise emit a second single-column FK to `account(id)`
		 * alongside it. a single-column FK is exactly what would let a form name the `4100`
		 * rollup.
		 *
		 * `$type<PostableAccountId>()` is what makes this column the start of the posting path
		 * rather than a break in it. a gift through a form posts to the fund this column names,
		 * so `form.revenueAccountId` is read straight into `PostingLine.accountId`; as a plain
		 * `string` the only way across was a cast, and a cast is how a brand whose whole
		 * purpose is that nobody can mint one stops meaning anything. see ./postable.ts.
		 */
		revenueAccountId: text('revenue_account_id').$type<PostableAccountId>().notNull(),

		// JSON columns, both arrays.
		//
		// neither how a donor may pay nor how often a gift may repeat is one of them, and neither
		// may become one: both are facts about this deployment rather than about one form. how a
		// donor may pay is `OFFERED_PAYMENT_METHODS` in ../../forms/offered-rails.ts, how often a
		// gift may repeat is what this deployment's processor account can collect (`offeredCadences`
		// in ../forms/offered-cadences.ts), and a hosted site's operator narrows both once for every
		// form, in the one `giving_choice` row (`givingChoice` below). a column for either here is a
		// second copy of one of those. withdrawing one costs a table rebuild: sqlite will not
		// `DROP COLUMN` a column named in a table CHECK, and every JSON column here is named in one.
		suggestedAmounts: text('suggested_amounts').notNull().default('[]'),
		minMinor: integer('min_minor'),
		maxMinor: integer('max_minor'),
		currency: text('currency').notNull(),
		/**
		 * the sites this form may be embedded on. `/api/v1`'s CORS allowlist is built from
		 * this column — `Origin` is an attribution signal there, never an authorization
		 * control, so this is the list and not the header.
		 */
		allowedOrigins: text('allowed_origins').notNull().default('[]'),
		/** headline, blurb, thank-you overrides. an object, unlike the two above. */
		copy: text('copy').notNull().default('{}'),

		createdAt: createdAt(),
		updatedAt: updatedAt(),
		// forms archive, they never delete — see FORM_STATUSES in ../../forms/statuses.ts.
		// this is the timestamp of
		// the `status = 'archived'` transition, not a soft delete.
		archivedAt: at('archived_at'),
		/**
		 * not a fact about this form. the constant `1` the composite postable foreign key
		 * below matches on — never set it at a call site, never read it; it defaults.
		 *
		 * it sits here, after `archived_at`, rather than beside `revenue_account_id` where it
		 * reads better, because rule 1 at the top of this file admits no exception: a column
		 * anywhere but last makes every future `drizzle-kit generate` emit a table rebuild
		 * whose copy step SELECTs a column the old table does not have. (`line_item` has this
		 * pair adjacent only because that table has no timestamps to append after.)
		 */
		revenueAccountIsPostable: integer('revenue_account_is_postable').notNull().default(1),

		/**
		 * what this form does about causes — `none`, `pinned`, or `choice`. `PROGRAM_MODES` in
		 * ../../forms/program-modes.ts says what each of the three means.
		 *
		 * a fact about the form rather than about the deployment, unlike the payment methods and the
		 * cadences the two JSON columns above were withdrawn for: two forms on one deployment
		 * legitimately differ here, because a gala page names its gala and a general page names
		 * nothing.
		 */
		programMode: text('program_mode').$type<ProgramMode>().notNull().default('none'),

		/**
		 * the cause a `pinned` form credits, and null in the other two modes.
		 *
		 * held to that by `form_program_pinned_check` below rather than by the screen that writes it,
		 * because the two columns are one decision and either half left behind is a row that reads
		 * clean: a `pinned` form naming nothing pins nothing, and an id stranded by a mode moved back
		 * to `none` credits every gift to a cause the form has stopped offering.
		 *
		 * no `ON DELETE` action, and none is needed — see `program` above.
		 */
		programId: text('program_id').references(() => program.id),

		/**
		 * whether this form shows the donor the row asking for a contribution to the fiscal sponsor.
		 * on unless staff turn it off. the sponsor's `contribution` in `sponsor_readiness` says what
		 * the row offers; this says only whether this form asks.
		 */
		askContribution: integer('ask_contribution', { mode: 'boolean' }).notNull().default(true)
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		/**
		 * the postable FOREIGN KEY, the same shape `line_item` carries — see that constraint
		 * for the mechanism.
		 *
		 * it is here rather than deferred for the reason stated there: retrofitting it is a
		 * table rebuild, and `donation.form_id` points at this table, so the rebuild's
		 * `DROP TABLE form` would fail on D1 the moment one gift exists. without it a form
		 * could name the `4100` rollup and the failure would land on the first gift — in
		 * `line_item`, on a fork we cannot reach, about a row a staff screen wrote weeks
		 * earlier.
		 */
		foreignKey({
			columns: [t.revenueAccountId, t.revenueAccountIsPostable],
			foreignColumns: [account.id, account.isPostable]
		}),
		check('form_revenue_account_postable_check', sql`${t.revenueAccountIsPostable} = 1`),
		check('form_status_check', enumCheck(t.status, FORM_STATUSES)),
		check('form_name_not_blank_check', notBlank(t.name)),
		check('form_currency_check', currencyCheck(t.currency)),
		/**
		 * `id` is generated, never typed, so these two are not input validation — they are
		 * the floor under a public identifier. a blank or 3-character id would still be a
		 * legal PRIMARY KEY, and it is the shape a hand-run `d1 execute` produces.
		 *
		 * deliberately no prefix check. `substr(id, 1, 4) = 'frm_'` would pin the public id
		 * format in the database, and the public id format is not on CLAUDE.md's
		 * permanent-contracts list — pinning it there makes changing it a table rebuild on
		 * a table `donation` references. (if a later reviewer does want one, it is
		 * `substr`, never `id like 'frm_%'`: `_` is a like wildcard, so the like form
		 * silently accepts `frmX…` and proves nothing.)
		 */
		check('form_id_not_blank_check', notBlank(t.id)),
		check('form_id_length_check', sql`length(${t.id}) >= 12`),
		// bounds are re-checked server-side on every /api/v1 request against this record;
		// these are the floor under that, for the staff screen that sets them.
		//
		// the `is null` disjuncts in all three are documentation, not logic — same as
		// `optionalNotBlank` and `payment_provider_check`: both columns are nullable, "no
		// bound set" is the normal state, and a comparison against null evaluates to null,
		// which a check already accepts. they are spelled out because these constraints are
		// read far from the column definitions and "may a bound be absent?" is the first
		// question asked of them.
		check('form_min_minor_check', sql`${t.minMinor} is null or ${t.minMinor} >= 0`),
		check('form_max_minor_check', sql`${t.maxMinor} is null or ${t.maxMinor} >= 0`),
		// an inverted pair silently rejects every amount, which reads to staff as "the
		// form is broken" with nothing naming the cause.
		check(
			'form_min_max_minor_check',
			sql`${t.minMinor} is null or ${t.maxMinor} is null or ${t.minMinor} <= ${t.maxMinor}`
		),
		check('form_suggested_amounts_array_check', jsonArray(t.suggestedAmounts)),
		check('form_allowed_origins_array_check', jsonArray(t.allowedOrigins)),
		check('form_copy_object_check', jsonObject(t.copy)),
		check('form_program_mode_check', enumCheck(t.programMode, PROGRAM_MODES)),
		/**
		 * the two program columns are one decision, and this is the whole of what keeps them from
		 * disagreeing.
		 *
		 * an equality between two truths rather than two `or`-ed cases, so neither direction can be
		 * loosened without the other: a `pinned` form always names a cause, and a form in any other
		 * mode never holds one. `program_mode` is NOT NULL, so neither side is ever null and the
		 * check cannot pass by evaluating to null the way a comparison against a nullable column
		 * would.
		 */
		check(
			'form_program_pinned_check',
			sql`(${t.programId} is not null) = (${t.programMode} = 'pinned')`
		),
		check('form_ask_contribution_bool_check', boolCheck(t.askContribution))
		// no index. a deployment has forms in the low tens and every read of this table is
		// either by primary key or a full list — and unlike a check, an index is a free
		// `CREATE INDEX` the day a read proves slow.
	]
);

/**
 * the "order": one gift, as recorded. its lines are `line_item`, its settlement events
 * are `payment`, and its money movement is an `entry_group` in the ledger.
 *
 * there is no `status` column, and adding one is the mistake this table is shaped
 * against. status is a read-time projection over `payment` + the ledger, promoted to a SQL
 * view only if a read proves slow. a mutable status kept in sync with an append-only
 * ledger is a second source of truth for the one fact that must never disagree. the
 * asymmetry seals it: sqlite does `ADD COLUMN` natively, while dropping a column carrying
 * a check is the 12-step rebuild — so not having it is the cheap direction to reverse.
 *
 * the projection, and what produces each state. this list is a contract with `payment` and
 * `dispute`, not a wish: every member below is derivable from rows that exist. `failed` and
 * `cancelled` are the two that depend on `payment.status` and are why it exists — with `payment`
 * holding settlement facts only, a failed charge writes no row, so `failed` is indistinguishable
 * from `pending` and `cancelled` has no substrate at all.
 *
 *   pending            no `payment` row yet, or the latest inbound attempt is `pending`.
 *   completed          an inbound `succeeded` payment, and refunds do not reach the total.
 *   failed             the latest inbound attempt is `failed` and none has succeeded.
 *   cancelled          the latest inbound attempt is `cancelled` and none has succeeded.
 *   refunded           `succeeded` refunds sum to the inbound total.
 *   disputed           a `dispute` row with no outcome is keyed on one of the gift's refunds,
 *                      whatever the refunds sum to.
 *   partially_refunded `succeeded` refunds sum to less than the inbound total, and more than zero.
 *
 * two rules govern that list, and they are what make it exhaustive rather than a set of
 * cases. a gift with any `succeeded` inbound attempt is collected, and no later attempt
 * takes that back — money that moved is undone by a refund, which is a row of its own, and
 * never by a retry the rail refused. a gift with none falls through to its latest inbound
 * attempt, whatever that attempt is: `failed` and `cancelled` are the latest one rather
 * than any one, because a retried card is two rows and the first failing does not make the
 * gift failed — and a card that failed and is being retried is `pending` again, on a row
 * that is past `pending` itself. that ordering is `occurred_at`, business time, for the
 * same reason every other read is, tie-broken by `id` so one request's two attempts do not
 * project differently between loads. `../donations/queries.ts` is where this is read.
 *
 * two columns the domain model carries are deliberately absent here:
 *
 *   `net_minor` (generated, `total_minor - fee_minor`). a VIRTUAL generated column is a
 *   free `ADD COLUMN` whenever a reader wants it, and shipping it now would put an
 *   unverified interaction into every future table rebuild's `INSERT ... SELECT` — a
 *   failure that lands at `deploy`'s remote migration, past every gate that runs at
 *   commit time, at the one-way door. the subtraction costs nothing at read time until
 *   then.
 *
 * no `archived_at` either: a donation with ledger entries behind it has no meaningful
 * soft delete. a mistake is a compensating entry.
 *
 * `recurring_id`, `program_id` and `supporter_page_id` are the columns here pointing at a table
 * younger than this one, they arrived the same way, and it is the way the next such column has to
 * arrive. a `REFERENCES` to a table that does not exist yet is legal at CREATE TABLE — sqlite
 * resolves a foreign key when DML runs, not when the table is declared — so a column declared ahead
 * of its table ships green and explodes on the first non-null insert, months later. each arrives
 * instead as `ALTER TABLE donation ADD COLUMN <name> text REFERENCES <table>(id)` once that table
 * exists, legal precisely because an added column defaults null. all three are below the append
 * line.
 *
 * a charge collected under a commitment takes its cause from the gift that opened the series,
 * which is why `recurring_plan` carries no program column of its own.
 */
export const donation = sqliteTable(
	'donation',
	{
		id: id(),
		/** the payer. soft credits — crediting someone who is not the payer — are a later table. */
		contactId: text('contact_id')
			.notNull()
			.references(() => contact.id),
		totalMinor: integer('total_minor').notNull(),
		currency: text('currency').notNull(),
		/** processor fee, expensed gross so the gift is recorded at face value. */
		feeMinor: integer('fee_minor').notNull().default(0),
		// receipt compliance. the deductibility split is a form field when receipts land;
		// the columns and both revenue accounts already exist, so it is not a migration.
		taxMinor: integer('tax_minor').notNull().default(0),
		nonDeductibleMinor: integer('non_deductible_minor').notNull().default(0),
		/** business date of the gift. backdating is required — see the check note below. */
		receivedAt: at('received_at').notNull(),
		/** how it came in, staff-entered. free text on purpose; not a closed vocabulary. */
		source: text('source'),
		/** null for staff-entered cash and checks, which is every gift in v0. */
		formId: text('form_id').references(() => form.id),
		/**
		 * the validated `Origin` header, captured server-side. one form is embedded on
		 * several sites, so this — not `form_id` — is the attribution key.
		 */
		origin: text('origin'),
		receiptSentAt: at('receipt_sent_at'),
		thankyouSentAt: at('thankyou_sent_at'),
		createdAt: createdAt(),
		// append new columns below this line — see rule 1 at the top of this file. this table ends at
		// `created_at` rather than at `archived_at`, for the reason the header above gives.

		/**
		 * what the donor typed for the organisation — in memory of someone, for a particular
		 * appeal. free text, and never parsed for meaning.
		 *
		 * null where none was written. no `optionalNotBlank` next to `source` and `origin`, which is
		 * the one thing that would otherwise be here: a check is a table-level constraint drizzle
		 * can only express by rebuilding the table, and this column arrives on a table with children
		 * by plain `ADD COLUMN`. so the blank case is settled before the write instead —
		 * `parseQuoteRequest` in ../donations/quote-input.ts trims and drops an empty note, and
		 * bounds its length, which is the bound this column does not carry either.
		 */
		note: text('note'),

		/**
		 * the standing commitment this gift was charged under. null on a one-time gift, and null
		 * on a repeating one until its first charge settles: the gift is recorded when the donor
		 * authorizes the commitment and there is no plan row yet to point at, so the charge that
		 * opens the series is what writes this column — which is also what makes it the claim
		 * (`findAuthorizedGift` in ../donations/collect.ts reads it back as `is null`).
		 *
		 * every charge in a series is its own donation row pointing here — its own
		 * `line_item`s, its own `payment`, its own entry groups — so there is no sequence
		 * number and no first-charge flag on this table. both are read off this column
		 * (`order by received_at`), and neither could be kept honest against a redelivered
		 * webhook, which is the one thing the settlement path is guaranteed to see.
		 *
		 * this is the column the header above deferred, and it arrives by
		 * `ALTER TABLE donation ADD COLUMN recurring_id text REFERENCES recurring_plan(id)`
		 * for the reason stated there — legal only because the table it names now exists and
		 * because an added column defaults null. `donation_recurring_id_idx` below is the
		 * read: every screen that shows a commitment shows the charges it has made.
		 */
		recurringId: text('recurring_id').references(() => recurringPlan.id),

		/**
		 * a gift marked as given in honor of, or in memory of, a named person — `'honor'` or
		 * `'memory'`, and null on a gift carrying no tribute.
		 *
		 * this is not `note` said twice. a note is anything a donor wants to say and is never parsed;
		 * a tribute is a structured fact the organisation reports on and sends mail about, and the two
		 * coexist on one gift.
		 *
		 * no enum check, which is the one place this column departs from the `enums ->` rule at the
		 * top of this file. these five columns arrive on a table with children by plain `ADD COLUMN`,
		 * and a check is a table-level constraint drizzle can only express by rebuilding — the same
		 * argument `note` above makes, and the reason `TRIBUTE_KINDS` in `@better-giving/form/v1` is
		 * not imported here. two parse boundaries hold a stored value to the vocabulary and they are
		 * the whole of what does: `parseTribute` in ../donations/quote-input.ts for a gift a donor
		 * submitted, and `tributeOf` in ../donations/collect.ts for a collection under a commitment.
		 */
		tributeKind: text('tribute_kind'),

		/**
		 * the person the gift honors or remembers.
		 *
		 * travels with `tribute_kind` — a kind naming nobody, and a name with no kind, are both rows
		 * this table accepts and neither is a state the form can produce. the pair is held together in
		 * `Tribute` in ../donations/quote-input.ts, where the two columns become one value that cannot
		 * be half-filled; a check saying it here is the table rebuild above.
		 *
		 * no length bound and no not-blank check either, for that same reason. both are
		 * `parseTribute`'s, against `MAX_NAME` in ../../contacts/input-schema.ts — the limit every
		 * other stored name in this schema is under.
		 */
		tributeHonoree: text('tribute_honoree'),

		/**
		 * the person the donor asked us to tell, and the address to tell them at.
		 *
		 * both null where the donor asked for nobody to be told, which is every gift that carries a
		 * tribute at all and most that do. two columns rather than a JSON blob: one of them is an
		 * address mail is sent to.
		 *
		 * the pair is enforced in `Tribute` and by `parseTribute` (../donations/quote-input.ts) — an
		 * address with no name greets nobody, a name with no address reaches nobody, and the columns
		 * are independent and nullable. the address is checked against `EMAIL` in
		 * ../../contacts/input-schema.ts there and nowhere else.
		 */
		tributeNotifyName: text('tribute_notify_name'),
		tributeNotifyEmail: text('tribute_notify_email'),

		/**
		 * when the notification to `tribute_notify_email` went. null until it does.
		 *
		 * this column is what stops a family being told twice, and it works only if the send is
		 * claimed by a guarded update rather than decided in front of one. Stripe redelivers a webhook,
		 * and a redelivery that reads this column and then sends has already lost the race. the
		 * pattern to copy is `sendReceipt` in ../donations/receipt.ts: `.set({ … })` with
		 * `isNull(…)` in the `where` and `.returning()` read for whether a row was claimed — no row
		 * means somebody else claimed it, and a send that then fails releases the claim.
		 *
		 * a repeating gift names somebody to tell on exactly one row, and the guard for that is
		 * structural rather than this column. every charge in a series is its own `donation` row (see
		 * `recurring_id` above); the charge that opens the series is the gift the donor authorized,
		 * carrying all four columns as ../donations/record.ts wrote them, and ../donations/collect.ts
		 * writes both notify columns null on every later collection. so there is nobody on any other
		 * row of the series for a send to find, which is what stops a monthly gift given in someone's
		 * memory mailing the family every month for a year — the failure being designed against, and
		 * the one ../donations/settled-notice.ts already answers for the organisation's own notice.
		 *
		 * nothing about the dedication is exported to the processor to make that work. the kind and
		 * the honoree reach a later collection off the opening charge's own two columns
		 * (`openingGift` in ../donations/collect.ts), and a commitment carries pointers and
		 * figures only.
		 */
		tributeNotifiedAt: at('tribute_notified_at'),

		/**
		 * the cause this gift went to, and null where it went to none — every staff-entered gift, and
		 * every gift made on a form that asks about no cause.
		 *
		 * on the gift rather than read back through `form.program_id`, because the two columns answer
		 * different questions: a form's is what it offers now, and this is where a gift already
		 * recorded went. a form re-pinned next quarter would otherwise rewrite last quarter's report.
		 *
		 * `donation_program_id_idx` below is the read: every figure a cause reports is a `SUM` over
		 * the gifts naming it.
		 */
		programId: text('program_id').references(() => program.id),

		/**
		 * the donor asked for `note` to be shown on the donate page, and `note_anonymous` that it be
		 * shown under "Anonymous" rather than their name. both false unless the donor ticked the box,
		 * and false on every gift recorded before the form asked, so a note never turns public
		 * without its donor having said so.
		 *
		 * a gift is listed only once it has settled and while it is not reversed, and only with a
		 * note to show; neither flag says either of those, and a ticked box over an empty note is a
		 * row this table accepts.
		 */
		notePublic: integer('note_public', { mode: 'boolean' }).notNull().default(false),
		noteAnonymous: integer('note_anonymous', { mode: 'boolean' }).notNull().default(false),

		/**
		 * when staff took a public note off the donate page, and null while it is shown. a stamp
		 * rather than a flag, so the moderation screen can say when. hiding touches nothing else on
		 * the gift.
		 */
		noteHiddenAt: at('note_hidden_at'),

		/**
		 * the name the donate page prints over a public note, exactly as printed: the donor's first
		 * name and last initial, or "Anonymous" when `note_anonymous` says so. null on every private
		 * gift. written with the gift from what the donor typed, because a name derived later from
		 * `contact` is whichever donor last used that email, and two donors can share one.
		 */
		noteShownName: text('note_shown_name'),

		/**
		 * the supporter fundraiser this gift was given through, and null on every other gift. a
		 * fundraiser's total is a `SUM` over the gifts naming it, read by `donation_supporter_page_id_idx`.
		 * arrives by `ADD COLUMN ... REFERENCES` for the reason the header above gives.
		 */
		supporterPageId: text('supporter_page_id').references(() => supporterPage.id)
	},
	(t) => [
		check('donation_currency_check', currencyCheck(t.currency)),
		check('donation_note_public_bool_check', boolCheck(t.notePublic)),
		check('donation_note_anonymous_bool_check', boolCheck(t.noteAnonymous)),
		/**
		 * anonymous and hidden are both answers about a note on the page, so a private note carries
		 * neither. migrations/0034 adds these on their columns by plain `ADD COLUMN`, which sqlite
		 * tests against every gift already there: each of those reads private, anonymous 0, hidden
		 * null. a check naming two columns blocks `DROP COLUMN` on both, which is the cost of
		 * keeping the pair honest here rather than in every writer.
		 */
		check(
			'donation_note_anonymous_public_check',
			sql`${t.noteAnonymous} = 0 or ${t.notePublic} = 1`
		),
		check(
			'donation_note_hidden_public_check',
			sql`${t.noteHiddenAt} is null or ${t.notePublic} = 1`
		),
		/**
		 * a public note has a name to print and a private one keeps none, so the page never falls
		 * back to the contact's name. migrations/0035 adds these on the column by plain
		 * `ADD COLUMN`, which sqlite tests against every gift already there.
		 */
		check('donation_note_shown_name_not_blank_check', optionalNotBlank(t.noteShownName)),
		check(
			'donation_note_shown_name_public_check',
			sql`(${t.notePublic} = 1) = (${t.noteShownName} is not null)`
		),
		check(
			'donation_note_shown_name_anonymous_check',
			sql`${t.noteAnonymous} = 0 or ${t.noteShownName} = 'Anonymous'`
		),
		/**
		 * `> 0`, not `>= 0`. a zero-total donation is the shape a half-parsed form submit
		 * produces, and it posts an `entry_group` of zero-amount lines that
		 * `ledger_entry_amount_minor_not_zero_check` then rejects mid-batch — a rollback of
		 * the whole gift, reported from the ledger, about a value the donation row let
		 * through. a refund is a separate `payment` row plus a compensating entry, never a
		 * negative donation.
		 */
		check('donation_total_minor_positive_check', sql`${t.totalMinor} > 0`),
		check('donation_fee_minor_check', sql`${t.feeMinor} >= 0`),
		check('donation_tax_minor_check', sql`${t.taxMinor} >= 0`),
		check('donation_non_deductible_minor_check', sql`${t.nonDeductibleMinor} >= 0`),
		/**
		 * deliberately no cross-column amount checks. `fee_minor <= total_minor` and
		 * `non_deductible_minor <= total_minor` both look obviously true and are not: they
		 * encode receipting policy that v0 defers, and tax-inclusive vs tax-on-top
		 * pricing alone flips the second one. worse, a check naming two columns blocks
		 * `DROP COLUMN` on both of them, so an assumption written down early costs a table
		 * rebuild to withdraw.
		 */
		check('donation_source_not_blank_check', optionalNotBlank(t.source)),
		/**
		 * not-blank and nothing more. no shape check on `origin`: a valid `Origin` may be
		 * the literal string `null` (a sandboxed iframe, a `file://` page, a redirected
		 * request), or scheme+host, or scheme+host+port — a regex that admits all three
		 * admits nearly anything, and one that does not silently drops real traffic.
		 */
		check('donation_origin_not_blank_check', optionalNotBlank(t.origin)),
		/**
		 * no check on `received_at`. backdating is a requirement, not an anomaly — staff
		 * enter last month's checks — so there is no lower bound; and "not in the future"
		 * is unexpressible, because a check may only call deterministic functions and
		 * `unixepoch()` is not one.
		 */
		index('donation_contact_id_idx').on(t.contactId),
		index('donation_form_id_idx').on(t.formId),
		index('donation_recurring_id_idx').on(t.recurringId),
		index('donation_program_id_idx').on(t.programId),
		index('donation_supporter_page_id_idx').on(t.supporterPageId),
		// every gift list and every period report filters on business time, never on
		// `created_at`.
		index('donation_received_at_idx').on(t.receivedAt),
		/**
		 * the donate page's messages and the admin screen's, newest first: only the gifts whose donor
		 * made the note public, so a load reads the page it sends rather than scanning and sorting
		 * every gift. the planner takes it only for a read whose `where` says `note_public = 1`. it
		 * leaves `note_hidden_at` out of its own `where` because the admin reads list hidden notes
		 * too; the donate page's `note_hidden_at is null` is a filter on the rows it reads, and few
		 * notes are hidden. `../pages/messages.plan.db.spec.ts` pins both reads to it.
		 */
		index('donation_note_public_received_at_idx')
			.on(t.receivedAt, t.id)
			.where(sql`${t.notePublic} = 1`)
	]
);

/**
 * itemization: a gift can bundle a donation + (later) an event ticket + a membership,
 * each posting to a different revenue account.
 *
 * a line names its `revenue_account_id` directly, and the UI wraps it as a "Fund".
 */
export const lineItem = sqliteTable(
	'line_item',
	{
		id: id(),
		donationId: text('donation_id')
			.notNull()
			.references(() => donation.id),
		label: text('label').notNull(),
		quantity: integer('quantity').notNull().default(1),
		unitPriceMinor: integer('unit_price_minor').notNull(),
		lineTotalMinor: integer('line_total_minor').notNull(),
		taxMinor: integer('tax_minor').notNull().default(0),

		/**
		 * no `.references()` here — this column is half of a composite foreign key declared
		 * in the constraint list below, and drizzle would otherwise emit a second,
		 * single-column FK alongside it.
		 *
		 * `$type<PostableAccountId>()` for the same reason `form` carries it: the id a gift
		 * posts to travels `form` -> `line_item` -> `PostingLine.accountId`, and a plain
		 * `string` anywhere along that path is a cast at the far end. see ./postable.ts.
		 */
		revenueAccountId: text('revenue_account_id').$type<PostableAccountId>().notNull(),
		/**
		 * not a fact about this line. it is a constant `1` that exists only so the
		 * composite foreign key below has a second column to match on — never set it at a
		 * call site, never read it. see that constraint for what it buys.
		 *
		 * `.default(1)` here is load-bearing, and not merely a mirror of the SQL default.
		 * drizzle names every column of the table in an `insert`, and for a key absent from
		 * the values object it substitutes this schema-level default as a bound parameter —
		 * it never emits the `DEFAULT` keyword, which sqlite would not accept in a `VALUES`
		 * list anyway. so a column with a SQL default and no drizzle default binds `null` and
		 * trips NOT NULL on every insert that omits it. the two defaults have to agree, and
		 * that is what makes "never set it at a call site" safe rather than aspirational.
		 */
		revenueAccountIsPostable: integer('revenue_account_is_postable').notNull().default(1)
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		/**
		 * no `currency` column, and that is the same carve-out `entry_group.currency` carries
		 * from the other side: a line item has no meaning outside its donation, so the parent's
		 * currency governs it. a column here would be a second copy of that fact with nothing
		 * able to hold the two in agreement — "equals my donation's currency" is cross-row, so
		 * no check expresses it and an FK cannot carry it.
		 */
		/**
		 * the postable FOREIGN KEY, and the reason it had to be born with the table.
		 *
		 * `account(id, is_postable)` has a unique index (below, on `account` — free, since
		 * `CREATE UNIQUE INDEX` is not a rebuild), and sqlite resolves a composite FK only
		 * against a parent UNIQUE index, which is why the parent column being NOT NULL
		 * matters as much as the index does. paired with
		 * `line_item_revenue_account_postable_check` pinning this side to 1, the only
		 * `account` rows this column can name are the ones with `is_postable = 1`.
		 *
		 * that makes a rollup id — `4100 Donations`, `is_postable = 0` — unnameable by a
		 * line item at the database level, and it costs zero extra reads: no lookup, no
		 * round trip, the index does it. this is the runtime twin of `PostableAccountId` in
		 * ./postable.ts, and the two are not redundant — the brand stops a caller in the
		 * type checker, this stops a statement written by hand, a CSV import and
		 * any future writer that never sees the brand.
		 *
		 * the double-counting hazard belongs to `ledger_entry`, which carries the same pair
		 * (see that table): one ledger entry against a rollup makes every report over that
		 * subtree double-count, silently and permanently. a `line_item` naming one is milder —
		 * it mis-attributes what a gift was for — and the two constraints are the same shape
		 * because the same id flows from `form` to `line_item` to the posting.
		 *
		 * retrofitting this shape is a rebuild of `line_item`, which is why it is here and
		 * not deferred.
		 */
		foreignKey({
			columns: [t.revenueAccountId, t.revenueAccountIsPostable],
			foreignColumns: [account.id, account.isPostable]
		}),
		check('line_item_revenue_account_postable_check', sql`${t.revenueAccountIsPostable} = 1`),
		// a zero or negative quantity is a parse bug, and it makes the line's contribution
		// to the gift meaningless rather than merely wrong.
		check('line_item_quantity_check', sql`${t.quantity} > 0`),
		check('line_item_unit_price_minor_check', sql`${t.unitPriceMinor} >= 0`),
		check('line_item_line_total_minor_check', sql`${t.lineTotalMinor} >= 0`),
		check('line_item_tax_minor_check', sql`${t.taxMinor} >= 0`),
		/**
		 * deliberately not `line_total_minor = quantity * unit_price_minor`. any discount,
		 * proration, or largest-remainder rounding residual invalidates it — and it names
		 * three columns, so it would block `DROP COLUMN` on all three. the arithmetic
		 * belongs where the discount rules are, not here.
		 */
		check('line_item_label_not_blank_check', notBlank(t.label)),
		index('line_item_donation_id_idx').on(t.donationId)
	]
);

/** the sign lives on `direction`; `amount_minor` is always positive. */
export const PAYMENT_DIRECTIONS = ['inbound', 'refund'] as const;
export type PaymentDirection = (typeof PAYMENT_DIRECTIONS)[number];

/**
 * how the money arrived. not the list the donation form offers — `PAYMENT_METHODS` in
 * packages/form/src/v1.ts is the rails a donor may pick, whose two wallets ride the card rail
 * rather than being rails of their own; `QUOTED_RAIL_METHODS` in ../donations/record.ts is the
 * mapping between the two lists.
 *
 * `paypal` and `venmo` are members here rather than arriving as `card`, and that is the decision
 * worth writing down: PayPal's window settles a balance, a Pay Later agreement or Venmo as
 * readily as a card, so `card` would be a false claim on most of them and would leave the two
 * rails indistinguishable on the row afterwards. there is no third answer available — the column
 * is NOT NULL, and `Settlement.method`'s null in ../payments/provider.ts means "the settlement
 * named no rail", which leaves the row keeping whatever opened it rather than recording nothing.
 *
 * `daf` is how money arrives from a donor-advised fund: a grant the fund pays out, not a charge
 * on anything the donor holds.
 *
 * `crypto` is a coin the donor sent to an address, whichever coin it was. the coin itself is
 * `payment.coin`, not a member here: the list of coins is the processor's and moves weekly, and
 * every member of this list is a rebuild of `payment`.
 *
 * `stock` is shares a broker transferred, and `ira_qcd` a qualified charitable distribution an IRA
 * custodian paid. both are `PLEDGE_METHODS` below: a `payment` row on either is written only once
 * staff mark the gift received, `succeeded` and `manual`, at the value they entered.
 */
export const PAYMENT_METHODS = [
	'cash',
	'check',
	'card',
	'ach',
	'paypal',
	'venmo',
	'daf',
	'crypto',
	'stock',
	'ira_qcd'
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/**
 * the rails a donor pledges on and the organisation's own staff settle: no processor stands behind
 * either, so the gift is a `pledge` row until it arrives. each is also a `pledge_rail` row, the
 * deployment's own details for it.
 */
export const PLEDGE_METHODS = ['stock', 'ira_qcd'] as const satisfies readonly PaymentMethod[];
export type PledgeMethod = (typeof PLEDGE_METHODS)[number];

/**
 * which rail settled it. not the `PaymentProvider` port — that is the interface in
 * lib/server/payments, and this is the string stored on a row, so the type is
 * `PaymentProviderName` to keep the two importable into one module.
 *
 * `venmo` is deliberately not a member, though it is a member of `PAYMENT_METHODS` above: Venmo
 * is a rail PayPal settles, so a Venmo gift is `provider = 'paypal'` with `method = 'venmo'`.
 * the two columns answer different questions — who moved the money, and how it arrived — and a
 * member here would give one processor two spellings, which is what `payment_provider_txn_idx`
 * below would then be keyed on.
 *
 * `chariot` is the processor that carries a `daf` gift; the grant id it mints is the row's
 * `provider_txn_id`.
 *
 * `nowpayments` is the processor that carries a `crypto` gift; NOWPayments' `payment_id` is the
 * row's `provider_txn_id`, so a delivery naming it finds the row through
 * `payment_provider_txn_idx` like every other processor's.
 *
 * `sponsor` is a hosted site's fiscal sponsor, the only provider such a site has. it is no
 * exception to `payment_processor_needs_txn_id_check`: the sponsor's own id for the gift is the
 * row's `provider_txn_id`.
 */
export const PAYMENT_PROVIDERS = [
	'stripe',
	'paypal',
	'chariot',
	'nowpayments',
	'sponsor',
	'manual'
] as const;
export type PaymentProviderName = (typeof PAYMENT_PROVIDERS)[number];

/**
 * the providers `recurring_plan_provider_check` admits: its own frozen list, not
 * `PAYMENT_PROVIDERS`. widening that check rebuilds `recurring_plan`, a table `donation` points
 * at, so a processor that cannot carry a commitment does not join it. `nowpayments` is one —
 * a crypto gift is one-time, and `takesRepeatingGifts` in ../payments/provider.ts keeps it out of
 * every repeating read.
 *
 * a processor that does run commitments is added here and to `PAYMENT_PROVIDERS` in the same
 * change, and that migration rebuilds both tables. `satisfies` holds this list to names the
 * other one has. `sponsor` is one: a hosted site takes its repeating gifts through its sponsor too.
 */
export const RECURRING_PLAN_PROVIDERS = [
	'stripe',
	'paypal',
	'chariot',
	'sponsor',
	'manual'
] as const satisfies readonly PaymentProviderName[];

/**
 * the members of `PAYMENT_PROVIDERS` that mint no transaction id, which is the exception
 * `payment_processor_needs_txn_id_check` is predicated on. staff entry is the whole of it: no
 * processor stands behind a cash gift to have issued an id for it.
 *
 * typed against `PaymentProviderName` so a rename in the list above cannot leave this naming a
 * member that no longer exists — which would compile, and would quietly turn that check into
 * "every provider carries a txn id", refusing every gift staff type in.
 *
 * a provider added above inherits the rule rather than the exception, which is the safe
 * direction: a processor whose id this schema then demands is caught by the first row that
 * arrives without one, where a free pass would be caught by nothing.
 */
const NON_PROCESSOR_PROVIDERS = ['manual'] as const satisfies readonly PaymentProviderName[];

/**
 * how a settlement attempt ended. four states, and the vocabulary is the rail's, not
 * ours — every one of them is a terminal or near-terminal PaymentIntent state Stripe
 * reports, so the webhook handler maps rather than interprets.
 *
 * `succeeded` and `failed` are the two outcomes; `pending` covers money that is on its way
 * and not yet ours (an ACH debit, a PaymentIntent awaiting `requires_action`, a cheque
 * staff have recorded but not banked); `cancelled` is an attempt abandoned before any
 * money moved, which is a different fact from one the rail refused.
 *
 * on a `direction = 'refund'` row, `cancelled` is a refund that did not stand: it went out and
 * the money came back — a refund that failed, or a dispute the organisation won. that row is
 * the one `succeeded` payment ever walked back, and only `lib/server/donations/reverse.ts`
 * walks it; an inbound row that settled stays settled.
 *
 * deliberately not `refunded`. a refund is a separate `payment` row with
 * `direction = 'refund'`, which is what keeps this table append-shaped and keeps a
 * reconciler reading one row per real event. a `refunded` member here would make the same
 * fact expressible twice — a status on the inbound row and a row of its own — with nothing
 * able to hold the two in agreement.
 *
 * `disputed`/`chargeback` are absent for the opposite reason: they are real and they are
 * not settlement outcomes, they are later events about a settled payment. the money a dispute
 * withdraws is a `direction = 'refund'` row of its own, and its state is `dispute`'s. adding a
 * member to this list is a table rebuild — so the list is short on purpose rather than by
 * omission.
 */
export const PAYMENT_STATUSES = ['pending', 'succeeded', 'failed', 'cancelled'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/**
 * settlement attempts and their outcomes. a payment holds no balance, and nothing here is
 * ever summed to answer "how much has this donor given" — that is a `SUM` over
 * `ledger_entry`.
 *
 * a `succeeded` payment is what triggers a ledger posting, and only a `succeeded` one.
 * that qualifier is the whole of what `status` adds: without it a row here is a
 * settlement, so a failed charge could only be recorded by writing a row that lied or by
 * writing nothing at all — and `donation`'s documented `failed` state would have no
 * substrate (see that table). the pairing is not expressible as a check, because "has an
 * `entry_group`" is cross-row; `posting.ts`'s caller is where it is kept.
 *
 * the corollary, for anyone writing a read: `select ... from payment` does not mean
 * "money that moved". every aggregate over this table needs `where status = 'succeeded'`,
 * and the reason that is a tolerable cost here — where a running balance is banned
 * outright — is that the only totals derived from this table are a sponsored gift's, which the
 * books hold none of (`sponsoredNet` and the sponsored arms of `readRaisedByMonth` in
 * ../ledger/queries.ts). those reads filter on `status` themselves, as do the status projection
 * and the gift counts, which also read `payment`.
 */
export const payment = sqliteTable(
	'payment',
	{
		id: id(),
		donationId: text('donation_id')
			.notNull()
			.references(() => donation.id),
		/**
		 * on a `direction = 'refund'` row, what the refund or dispute took. one thing changes it
		 * after the row is written: a dispute lost after it opened, whose close lowers it to what the
		 * processor finally took (`closeLost` in ../donations/reverse.ts). nothing else does, and
		 * nothing raises it.
		 */
		amountMinor: integer('amount_minor').notNull(),
		currency: text('currency').notNull(),
		direction: text('direction').$type<PaymentDirection>().notNull(),
		/**
		 * which rail settled it — except on a `status = 'pending'` row, where nothing has
		 * settled and this is the rail the donor was quoted on.
		 *
		 * the column is NOT NULL, so a row opened before any money moved has to assert
		 * something, and the only fact available then is the donor's own choice.
		 * `lib/server/donations/record.ts` is what writes that, and the settlement half is
		 * what replaces it with the rail the charge actually reports. so a reader of a
		 * pending row is reading a claim, not an outcome — the vocabulary below is still
		 * the settled one, and a wallet quote arrives here as `card` because that is the
		 * rail it rides.
		 */
		method: text('method').$type<PaymentMethod>().notNull(),
		/**
		 * how the attempt ended — see `PAYMENT_STATUSES`.
		 *
		 * NOT NULL and deliberately without a default, which is the opposite call from every
		 * other column on this table and the only reason it is worth a note. a
		 * `.default('succeeded')` would be right for staff entry of cash and cheques — every
		 * gift in v0 — and silently wrong for the webhook path, where the row exists precisely
		 * because a rail reported an outcome that may not be that one. no default makes an
		 * omission a type error at every drizzle call site rather than a row that reads clean,
		 * and a NOT NULL rejection for the raw-SQL paths. it costs each writer six characters.
		 */
		status: text('status').$type<PaymentStatus>().notNull(),
		/** null on a payment recorded before the rail was known. */
		provider: text('provider').$type<PaymentProviderName>(),
		/**
		 * the rail's own id — a Stripe charge/PaymentIntent id. null for manual entry, and on
		 * a `direction = 'refund'` row it is the refund's id (`re_…`), never the charge's; see
		 * `payment_provider_txn_idx` below for why the index leaves no choice.
		 */
		providerTxnId: text('provider_txn_id'),
		/**
		 * business time: when the money actually moved — except on a `status = 'pending'`
		 * row, where it has not, and this is when the attempt was opened.
		 *
		 * the same shape `method` above carries and for the same reason: the column is NOT
		 * NULL and a row written at quote time has no better answer available.
		 * `lib/server/donations/record.ts` writes the quote instant; the settlement half
		 * replaces it with the moment the rail reports. a report over business time that
		 * included pending rows would therefore be reporting intentions — which is why no
		 * total in this app is derived from this table at all (see the note on the table).
		 */
		occurredAt: at('occurred_at').notNull(),
		/** system time: when the row was written. */
		createdAt: createdAt(),
		// append new columns below this line — see rule 1 at the top of this file.

		/**
		 * the coin a `crypto` payment is in, NOWPayments' code lowercased (`usdttrc20`) —
		 * the donor's choice on a pending row, and what the processor reports arrived once it
		 * settles, the same claim-then-outcome shape `method` carries. null on every other rail.
		 */
		coin: text('coin'),
		/**
		 * the network the coin travels on, by the name NOWPayments' coin list reads for it. beside `coin` rather than
		 * inside it because it is the fact a donor sending on the wrong chain gets wrong, and a
		 * reader should not have to decode a code to find it. null where the processor said none.
		 */
		coinNetwork: text('coin_network'),
		/**
		 * how much of `coin` arrived, as a canonical decimal string: `0.5`, `12`, `1.000000001`.
		 * null until something arrives.
		 *
		 * text, and never `real` or an integer: a coin amount has up to eighteen decimal places
		 * and no fixed minor unit, so an integer column has no scale to agree on across coins and
		 * a float column silently rounds the last digits a receipt quotes. it is never summed,
		 * compared or booked in SQL — the books hold `amount_minor`, the dollar value at arrival —
		 * so text costs nothing a query needs. canonical means one spelling per number (no
		 * leading or trailing zeros, no exponent, no sign), so two rows naming the same amount
		 * store the same bytes; `payment_coin_amount_canonical_check` below holds that.
		 */
		coinAmount: text('coin_amount'),
		/**
		 * business time: when the deposit address stops being watched. set on a pending
		 * `crypto` row from what the processor quoted; the scheduled read that closes an expired
		 * gift is keyed on it.
		 */
		validUntil: at('valid_until'),
		/**
		 * the payment this row follows from: on a repeat deposit — a second sending to an address
		 * whose first already settled — the payment row of that first sending; on a
		 * `direction = 'refund'` row, the inbound payment it reverses. this deployment's own
		 * `payment.id`, never a processor's id: theirs is the parent row's `provider_txn_id`, which is
		 * how the parent is found before this is written. null on every first inbound payment.
		 */
		parentPaymentId: text('parent_payment_id').references((): AnySQLiteColumn => payment.id),
		/**
		 * what an organisation matches this payment by on the processor's own side — on a `chariot`
		 * row, the grant's tracking ID. as the processor gave it, and null where it gave none.
		 *
		 * not a key: unindexed, held unique by nothing, and no read looks a row up by it. the
		 * processor's key for a row is `provider_txn_id`.
		 */
		providerReference: text('provider_reference'),
		/**
		 * on a `direction = 'refund'` row, since when its donor is owed a notice of it: set by
		 * ../donations/reverse.ts on a refund that tells its donor, in the batch that writes it,
		 * and cleared by ../donations/refund-notice.ts once nothing more is owed — the notice went,
		 * there is nobody to send it to, the donor's address is refused, a second run's send of it
		 * may have gone, or its week is up. while set, `sendOwedRefundNotices` there sends it again
		 * for a week after the refund, and the first run after that clears it and tells staff; a row
		 * no run reads within `GIVE_UP_READ_MS` of its week stays set.
		 *
		 * null on every other row: a dispute's withdrawal, a refund written in the delivery that
		 * settled its gift (`RefundNotice` in ../donations/reverse.ts), any refund written before
		 * the column, and every inbound payment. a writer that forgets it owes nobody an email.
		 *
		 * a record of an email and never of money: no total reads it.
		 */
		noticeOwedSince: at('notice_owed_since'),
		/**
		 * on a refund whose notice is owed, when a run's send of it last came back unsure whether it
		 * went (`indeterminate` on `SendResult` in ../email/provider.ts). the next run that comes back
		 * unsure stops owing it (../donations/refund-notice.ts); null where no run has. read only
		 * while `notice_owed_since` is set, and, like it, a record of an email and never of money.
		 */
		noticeMaybeSentAt: at('notice_maybe_sent_at'),
		/**
		 * when a background job last tried this row, so the job's next try is due a fixed wait after
		 * it rather than every run: the read-back of a pending crypto gift
		 * (`readPendingCryptoGifts` in ../donations/pending-crypto-read.ts) and the retry of an owed
		 * refund notice (`sendOwedRefundNotices` in ../donations/refund-notice.ts) stamp it, and
		 * `nextCryptoReadDue` and `nextRefundNoticeDue` read it. null on a row no job has tried. a
		 * record of a try and never of money: no total reads it.
		 */
		lastTriedAt: at('last_tried_at')
	},
	(t) => [
		check('payment_direction_check', enumCheck(t.direction, PAYMENT_DIRECTIONS)),
		check('payment_method_check', enumCheck(t.method, PAYMENT_METHODS)),
		check('payment_status_check', enumCheck(t.status, PAYMENT_STATUSES)),
		// the `is null` half is documentation — a check is satisfied by null, and
		// `null in ('stripe','paypal','manual')` evaluates to null, not false. see
		// `optionalNotBlank`.
		check(
			'payment_provider_check',
			sql`${t.provider} is null or ${enumCheck(t.provider, PAYMENT_PROVIDERS)}`
		),
		check('payment_currency_check', currencyCheck(t.currency)),
		/**
		 * the three constraints that make `payment_provider_txn_idx` below mean anything.
		 *
		 * that unique index is the documented defence against a redelivered Stripe charge,
		 * and on its own it is bypassable three ways, because NULLs are DISTINCT in a sqlite
		 * unique index and `''` is not null:
		 *
		 *   ('stripe', null) twice   -> both insert. two settlement events for one charge.
		 *   (null, 'ch_x')  twice    -> both insert. same, from the other side.
		 *   ('stripe', '')  twice    -> collide. so a boundary that normalises a missing id
		 *                               to `''` instead of null refuses the second real
		 *                               payment as a redelivery, which is the failure that
		 *                               loses a gift rather than duplicating one.
		 *
		 * so: a txn id may be absent but never blank; a row naming a processor must carry one;
		 * and a txn id must name the rail that minted it. `('manual', NULL)` and `(NULL, NULL)`
		 * stay legal, and have to — staff entry of cash and checks is every gift in v0, and
		 * `(NULL, NULL)` is the payment recorded before the rail was known.
		 *
		 * the `is null` disjuncts on the first and third are documentation, same as
		 * `payment_provider_check` above. the second one's is not: `in ('manual')` against a
		 * null `provider` evaluates to null and the row passes, which is deliberate — that is
		 * the `(NULL, NULL)` case, and it is the third constraint that keeps a null provider
		 * from being a way to smuggle a txn id in unguarded.
		 */
		check('payment_provider_txn_id_not_blank_check', optionalNotBlank(t.providerTxnId)),
		/**
		 * the rule is every processor's, not one processor's: a payment attributed to a
		 * processor carries that processor's own id for it, and the predicate names the
		 * exception — `NON_PROCESSOR_PROVIDERS` — rather than the rule, so a member added to
		 * `PAYMENT_PROVIDERS` is held to it instead of falling outside it.
		 */
		check(
			'payment_processor_needs_txn_id_check',
			sql`${enumCheck(t.provider, NON_PROCESSOR_PROVIDERS)} or ${t.providerTxnId} is not null`
		),
		check(
			'payment_txn_id_needs_provider_check',
			sql`${t.providerTxnId} is null or ${t.provider} is not null`
		),
		/**
		 * `> 0`, and `direction` carries the sign. this is the mirror of the ledger rule:
		 * signed amounts live on `ledger_entry` and nowhere else, so a business record
		 * never has to be read alongside a sign convention to be understood.
		 *
		 * deliberately no `direction = 'refund' -> amount_minor < 0`. that is a second sign
		 * convention, on the table most likely to be read by someone reconciling against a
		 * processor statement, where every figure is positive.
		 *
		 * and no refund-vs-received check of any kind: `sum(refunds) <= sum(inbound)` is
		 * cross-row, so no check expresses it, and D1 has no atomic read-then-write to
		 * enforce it with. two concurrent refunds can both post; the answer is a
		 * compensating entry a human writes, which is what double-entry books are for.
		 */
		check('payment_amount_minor_positive_check', sql`${t.amountMinor} > 0`),
		check('payment_provider_reference_not_blank_check', optionalNotBlank(t.providerReference)),
		// a reference is a processor's, so a row naming none has nobody to have issued one.
		check(
			'payment_provider_reference_needs_provider_check',
			sql`${t.providerReference} is null or ${t.provider} is not null`
		),
		check('payment_coin_not_blank_check', optionalNotBlank(t.coin)),
		// one spelling per coin, as NOWPayments' codes are compared once lowercased: `USDTTRC20`
		// and `usdttrc20` stored side by side would read as two coins.
		check('payment_coin_lowercase_check', sql`${t.coin} is null or ${t.coin} = lower(${t.coin})`),
		check('payment_coin_network_not_blank_check', optionalNotBlank(t.coinNetwork)),
		/**
		 * a coin fact is a crypto fact. a card row carrying a coin is a writer that mixed two
		 * gifts up, and nothing reading `coin` would think to check `method` first.
		 */
		check('payment_coin_needs_crypto_check', sql`${t.coin} is null or ${t.method} = 'crypto'`),
		/**
		 * an amount is reachable to its unit, the rule `ccy` states at the top of this file for
		 * money: a `coin_amount` with no `coin` is a number nobody can read, and a network with no
		 * coin names nothing.
		 */
		check(
			'payment_coin_facts_need_coin_check',
			sql`(${t.coinAmount} is null and ${t.coinNetwork} is null) or ${t.coin} is not null`
		),
		/**
		 * `^(0|[1-9][0-9]*)(\.[0-9]*[1-9])?$`, and not zero, in glob terms because D1 has no
		 * REGEXP: only digits and at most one point; the point neither first nor last; no
		 * leading zero before another digit; no trailing zero after the point. `0` itself is
		 * refused — a row records an amount that arrived, and nothing arrived is null.
		 */
		check(
			'payment_coin_amount_canonical_check',
			sql`${t.coinAmount} is null or (${t.coinAmount} <> '' and ${t.coinAmount} <> '0' and ${t.coinAmount} not glob '*[^0-9.]*' and length(${t.coinAmount}) - length(replace(${t.coinAmount}, '.', '')) <= 1 and ${t.coinAmount} not glob '.*' and ${t.coinAmount} not glob '*.' and ${t.coinAmount} not glob '0[0-9]*' and ${t.coinAmount} not glob '*.*0')`
		),
		index('payment_donation_id_idx').on(t.donationId),
		// not for a read: what it serves is the next rebuild's `DROP TABLE payment` — rule 2.
		index('payment_parent_payment_id_idx').on(t.parentPaymentId),
		/**
		 * the read-back in `lib/server/donations/pending-crypto-read.ts`, and `nextCryptoReadDue`
		 * there, which finds when it is next due. partial, so it holds only the gifts still waiting
		 * and shrinks as they settle, where `payment_provider_txn_idx` holds every crypto gift ever
		 * taken.
		 *
		 * `provider` leads because both reads name it by equality: sqlite, holding no statistics,
		 * takes the index matching the most equality terms, and on `created_at` alone it picks
		 * `payment_provider_txn_idx` instead. the index is usable only while the query's `where`
		 * names `method` and `status` with these values — `pending-crypto-read.plan.db.spec.ts`
		 * holds the plan to it.
		 */
		index('payment_pending_crypto_provider_created_at_idx')
			.on(t.provider, t.createdAt)
			.where(sql`${t.method} = 'crypto' and ${t.status} = 'pending'`),
		/**
		 * the read API's gifts, newest first by when the money moved and then by id: its first page
		 * (`readGiftPage` in ../integrations/gift.ts) and the keyset walk past it (`pastKeyset` in
		 * ../integrations/paging.ts). partial, so it holds settled inbound payments alone, in the
		 * order the walk reads them, and the page is neither a scan nor a sort of `payment`. usable
		 * only while the query's `where` names `status` and `direction` with these values —
		 * ../integrations/list-pages.plan.db.spec.ts holds the plan to it.
		 */
		index('payment_settled_gift_occurred_at_idx')
			.on(t.occurredAt, t.id)
			.where(sql`${t.status} = 'succeeded' and ${t.direction} = 'inbound'`),
		/**
		 * the read API's gifts oldest change first (`changedKeys` in ../integrations/gift.ts). a gift's
		 * `updated_at` is the latest of several writes and is stored nowhere, so the walk merges one
		 * stream per kind of write, each read in `(time, gift id)` order off an index of its own: the
		 * settled gift's own row here, partial like the one above and usable only while the query
		 * names `status` and `direction` with these values; the refund-direction rows by the gift they
		 * reverse, next; `entry_group_created_at_idx` for the postings; and `dispute_updated_at_idx`.
		 * ../integrations/list-pages.plan.db.spec.ts holds the plan to all four.
		 */
		index('payment_settled_gift_created_at_idx')
			.on(t.createdAt, t.id)
			.where(sql`${t.status} = 'succeeded' and ${t.direction} = 'inbound'`),
		index('payment_refund_created_at_idx')
			.on(t.createdAt, t.parentPaymentId)
			.where(sql`${t.direction} = 'refund'`),
		/**
		 * payment-grain idempotency, sitting underneath `entry_group_source_idx`'s
		 * posting-grain idempotency. a redelivered Stripe charge carries the same
		 * `(provider, provider_txn_id)` and is refused by the database rather than by a
		 * read-then-write check that `batch()` cannot do atomically anyway.
		 *
		 * it does not get in the way of manual entry, and that is a property of sqlite
		 * rather than a coincidence: NULLs are DISTINCT in a unique index, so every
		 * staff-entered payment (both columns null) inserts happily while two rows naming
		 * the same real transaction collide. that NULLs-are-distinct property is also what
		 * makes the index bypassable on its own, which is what the three CHECKs above are
		 * for — read them as part of this constraint, not as separate hygiene.
		 *
		 * a refund stores the refund's own ID (`re_…`), never the charge's. decided here and
		 * now, because the shape of this index decides it and the webhook handler does not
		 * exist yet to be designed around an accident: `direction` is not in the index and
		 * `payment` has exactly one txn-id column, so a refund row carrying the charge id
		 * would collide with the inbound payment it reverses and be refused as a redelivery.
		 * the index stays two columns — adding `direction` is a plain `DROP INDEX` /
		 * `CREATE INDEX` if a rail ever forces it, not a table rebuild, so this is the cheap
		 * direction to be wrong in.
		 */
		uniqueIndex('payment_provider_txn_idx').on(t.provider, t.providerTxnId)
	]
);

/**
 * how a dispute closed. an open dispute has no outcome at all. `refunded` is a dispute the
 * organisation's own full refund closed while it was open, which is not a loss.
 */
export const DISPUTE_OUTCOMES = ['won', 'lost', 'refunded'] as const;
export type DisputeOutcome = (typeof DISPUTE_OUTCOMES)[number];

/**
 * one row per dispute a processor opened against a gift: its state, never its money.
 *
 * the money the dispute withdrew is a `payment` row of its own, `direction = 'refund'` with the
 * dispute's id as its `provider_txn_id`, and this row is keyed on that one. so the dispute has no
 * id of its own and no processor-id column: `payment_provider_txn_idx` is already the one key a
 * redelivered dispute collides on, and a second copy here would have to stay in agreement with it.
 *
 * nothing references this table, so widening `DISPUTE_OUTCOMES` rebuilds a leaf and never the
 * rule-2 rebuild of a referenced table. that a gift is disputed is stored nowhere else: it is a row
 * here with no outcome.
 */
export const dispute = sqliteTable(
	'dispute',
	{
		/** the refund-direction row holding the money this dispute withdrew. */
		paymentId: text('payment_id')
			.primaryKey()
			.references(() => payment.id),
		/**
		 * null while the dispute is open. set once, together with `closed_at`, under
		 * `where outcome is null` — so a second report of the close changes no row.
		 */
		outcome: text('outcome').$type<DisputeOutcome>(),
		/** the processor's deadline for the organisation's response. null where it named none. */
		respondBy: at('respond_by'),
		/** the processor's reason code, verbatim. */
		reason: text('reason'),
		closedAt: at('closed_at'),
		createdAt: createdAt(),
		updatedAt: updatedAt()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check(
			'dispute_outcome_check',
			sql`${t.outcome} is null or ${enumCheck(t.outcome, DISPUTE_OUTCOMES)}`
		),
		// a close with no outcome reads as ended for nothing, and an outcome with no close as a
		// dispute decided at no time.
		check(
			'dispute_closed_with_outcome_check',
			sql`(${t.outcome} is null) = (${t.closedAt} is null)`
		),
		check('dispute_reason_not_blank_check', optionalNotBlank(t.reason)),
		// the read API's walk of changed gifts: `payment_settled_gift_created_at_idx` says how.
		index('dispute_updated_at_idx').on(t.updatedAt, t.paymentId)
	]
);

/**
 * when a settled gift last changed, for the gifts whose changes no posting records.
 *
 * the read API's `updated_at` on a gift is the latest of its postings, its own row and its
 * disputes (`changedAt` in ../integrations/gift.ts), and every write it counts lands in the same
 * `batch()` as a journal entry. a gift the sponsor took posts nothing (`paidOutByDonee` in
 * ../payments/provider.ts), so its settling would otherwise be a change no walk from
 * `updated_since` ever delivers. this row is that time: one per sponsored settling, written by
 * ../donations/settle.ts in the batch that makes it, and read by the walk as one more stream of
 * changes. a refund or dispute of the gift already moves the refund row's `created_at` and the
 * dispute's `updated_at`, which the walk reads.
 *
 * keyed on `payment_id`, the gift's own inbound row, so the gift's change time is the latest row
 * here for it. that row predates the batch: settle.ts updates it and does not insert it. `at` is
 * the server's clock when the write runs, never the processor's time for the change, so a change
 * applied late still lands after a cursor a client already holds; the other streams' times are that
 * clock too. no foreign key: the walk joins this row to its gift, so a row about a payment that is
 * no gift is never read.
 */
export const giftChange = sqliteTable(
	'gift_change',
	{
		paymentId: text('payment_id').notNull(),
		at: at('at').notNull()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		// one gift's latest change (`changedAt` in ../integrations/gift.ts).
		index('gift_change_payment_at_idx').on(t.paymentId, t.at),
		// the read API's walk of changed gifts: `payment_settled_gift_created_at_idx` says how.
		index('gift_change_at_idx').on(t.at, t.paymentId)
	]
);

/**
 * how often a commitment repeats.
 *
 * the wire's `FREQUENCIES` (packages/form/src/v1.ts) minus `one_time`: a gift that does not repeat
 * has no row in this table at all. `satisfies readonly Frequency[]` is what holds the two
 * lists to the same words — the wire vocabulary is add-never-rename (CLAUDE.md), so a member
 * added there is one this union may take, while a word spelled differently here is a type
 * error rather than a database happily storing a cadence nothing can charge.
 *
 * a third cadence does not arrive as a third member. widening this check is the table rebuild
 * rule 2 above describes, on a table `donation` points at — so from the first commitment
 * onward D1 will not let it be dropped. quarterly arrives instead as a nullable
 * `interval_count` column beside `interval` (a plain `ADD COLUMN`, rule 1), meaning three of
 * `monthly`, which is also the shape the rails express it in.
 */
export const RECURRING_INTERVALS = ['monthly', 'yearly'] as const satisfies readonly Frequency[];
export type RecurringInterval = (typeof RECURRING_INTERVALS)[number];

/**
 * a donor's standing commitment to give on a schedule. one row per commitment, never per
 * charge.
 *
 * every charge it makes is an ordinary `donation` pointing back at it through
 * `donation.recurring_id` — its own lines, its own `payment`, its own entry groups — so a
 * series is read from the donations rather than summarised here. nothing on this row is a
 * total, a count or a balance, and nothing ever should be: "how much has this commitment
 * given" is a `SUM` over `ledger_entry`, the same as every other number in this app.
 *
 * three things this table does not carry, each because something else already holds it:
 *
 *   the fund. `form_id` is NOT NULL here, unlike on `donation`, and that is what makes a
 *   revenue account reachable for charge two — `form.revenue_account_id` is the fund every
 *   charge in the series posts to. a commitment with no form would have nowhere to post
 *   anything after the browser that made it had gone.
 *
 *   the rail. a commitment is card-only — choosing monthly or yearly narrows the payment
 *   choice — so a `method` column would carry one value, and each charge's own `payment` row
 *   records the rail that settled it anyway.
 *
 *   an amendment history. an amount and an interval are fixed at creation and never change:
 *   to give a different amount the donor's commitment is cancelled and a new one made. so
 *   there is no per-change row, and `amount_minor` on this row is the amount of every charge
 *   under it for as long as it runs.
 *
 * when a row may be written is what the status vocabulary above decides. a commitment exists
 * here from its first successful charge, and the settlement that records that charge is what
 * writes it — in the same `batch()` as the charge's own donation. writing it when the
 * subscription is created instead would need a status meaning "no money has moved yet", there
 * is none, and a rail-side subscription that never charges would otherwise leave a row here
 * claiming a commitment the donor never completed.
 *
 * that makes the write idempotent by the same means every other write here is: the unique
 * index on the rail's subscription id below, never a read-then-write. a redelivered first
 * charge is a duplicate key rather than a second commitment, and the settlement that meets
 * one carries on to the donation it was really about.
 *
 * no `archived_at`, for the reason `donation` gives: a commitment with gifts behind it has no
 * meaningful soft delete. ending one is `status` plus `ended_at`, and both are permanent.
 */
export const recurringPlan = sqliteTable(
	'recurring_plan',
	{
		id: id(),
		/** the payer — the same fact `donation.contact_id` holds, about the whole series. */
		contactId: text('contact_id')
			.notNull()
			.references(() => contact.id),
		/** the form it was made on. NOT NULL — see the fund paragraph on the table above. */
		formId: text('form_id')
			.notNull()
			.references(() => form.id),
		/** what each charge is for. integer minor units, and fixed for the commitment's life. */
		amountMinor: integer('amount_minor').notNull(),
		currency: text('currency').notNull(),
		interval: text('interval').$type<RecurringInterval>().notNull(),
		status: text('status').$type<RecurringPlanStatus>().notNull(),

		/**
		 * which rail carries it, and its two ids there.
		 *
		 * the column names stay rail-neutral for the same reason `payment.provider_txn_id`'s
		 * does — payments go through the `PaymentProvider` port, never a vendor directly
		 * (CLAUDE.md) — and `provider` is what makes the unique index below a per-rail key
		 * rather than a global one, as well as the row's own answer to which port cancels it.
		 *
		 * both ids are stored, and that is not a copy of a third party's state: they identify
		 * objects this deployment created, exactly as `payment.provider_txn_id` does. what a
		 * copy would look like — a status, a period, a card brand read off the rail and
		 * believed afterwards — is the thing this row does not do.
		 *
		 * the subscription id is also the only handle a later charge arrives with: a rebill's
		 * PaymentIntent carries no metadata of ours, so the path from money that moved to the
		 * commitment it belongs to ends at the unique index below.
		 */
		provider: text('provider').$type<PaymentProviderName>().notNull(),
		providerSubscriptionId: text('provider_subscription_id').notNull(),
		providerCustomerId: text('provider_customer_id').notNull(),

		/** business time: when the commitment began, i.e. when its first charge settled. */
		startedAt: at('started_at').notNull(),
		/**
		 * when the next charge is expected.
		 *
		 * an expectation and never an authority: the rail holds the schedule and does the
		 * charging, nothing in this deployment sweeps this column, and no money moves because
		 * of what it says. it is refreshed as each charge settles and cleared when the
		 * commitment ends — null therefore means "none expected", which covers both an ended
		 * commitment and one whose rail has not yet said.
		 */
		nextChargeAt: at('next_charge_at'),
		/** business time: when it stopped. null while it is live — see the check below. */
		endedAt: at('ended_at'),

		createdAt: createdAt(),
		updatedAt: updatedAt()
		// append new columns below this line — see rule 1 at the top of this file. this table
		// ends at `updated_at` rather than at `archived_at`, for the reason the header gives.
	},
	(t) => [
		check('recurring_plan_interval_check', enumCheck(t.interval, RECURRING_INTERVALS)),
		check('recurring_plan_status_check', enumCheck(t.status, RECURRING_PLAN_STATUSES)),
		check('recurring_plan_provider_check', enumCheck(t.provider, RECURRING_PLAN_PROVIDERS)),
		check('recurring_plan_currency_check', currencyCheck(t.currency)),
		// `> 0` for the reason `donation_total_minor_positive_check` gives: a zero-amount
		// commitment is the shape a half-parsed submit produces, and every charge it made
		// would be a donation the ledger then refuses mid-batch.
		check('recurring_plan_amount_minor_positive_check', sql`${t.amountMinor} > 0`),
		// `notNull` does not say "carries an id" — `''` satisfies it, and a blank subscription
		// id would satisfy the unique index exactly once and then collide with the next blank
		// one, i.e. it fails as a mysterious duplicate on some later donor's commitment.
		check(
			'recurring_plan_provider_subscription_id_not_blank_check',
			notBlank(t.providerSubscriptionId)
		),
		check('recurring_plan_provider_customer_id_not_blank_check', notBlank(t.providerCustomerId)),
		/**
		 * `status` and `ended_at` are two halves of one fact and cannot disagree: a live
		 * commitment has not ended, and one that has ended says when.
		 *
		 * this is the one cross-column check on the table, and it is structural rather than
		 * policy — which is the line `donation`'s refused amount checks draw. what it stops is
		 * a cancel that writes the status and forgets the timestamp, leaving the dashboard able
		 * to say a commitment stopped and nothing about when.
		 *
		 * no ordering check against `started_at` alongside it: both are business times the
		 * rail reports, and a cancel arriving a millisecond behind a start is a clock rather
		 * than a corruption.
		 */
		check(
			'recurring_plan_ended_at_check',
			sql`(${t.status} = 'active' and ${t.endedAt} is null) or (${t.status} <> 'active' and ${t.endedAt} is not null)`
		),
		/**
		 * one rail-side subscription is one commitment.
		 *
		 * it is both defences at once. a redelivered or retried provisioning collides here
		 * rather than charging a donor under a second commitment — the same database-level
		 * idempotency `payment_provider_txn_idx` gives settlement, and for the same reason:
		 * `batch()` cannot do a read-then-write atomically. and it is the read every later
		 * charge performs, since the subscription id is all a rebill arrives with.
		 *
		 * `provider` leads it for the shape rather than for the selectivity — a unique index
		 * over both columns is what keeps two rails' id spaces from ever having to be assumed
		 * disjoint.
		 */
		uniqueIndex('recurring_plan_provider_subscription_idx').on(
			t.provider,
			t.providerSubscriptionId
		),
		// a donor's commitments, on their record. no index on `form_id` or `status`: a
		// deployment has commitments in the low thousands at most and both of those reads are
		// a full list, and unlike a check an index is a free `CREATE INDEX` the day one
		// proves slow.
		index('recurring_plan_contact_id_idx').on(t.contactId),
		// the read API's recurring gifts in its two orders (`readRecurringGiftPage` in
		// ../integrations/recurring-gift.ts), so a page is neither a scan nor a sort of the table —
		// ../integrations/list-pages.plan.db.spec.ts holds the plan to them.
		index('recurring_plan_created_at_idx').on(t.createdAt, t.id),
		index('recurring_plan_updated_at_idx').on(t.updatedAt, t.id)
	]
);

/**
 * the organization's own identity — the fundraiser's side of a receipt — and the mission, vision,
 * brand colour, social links and logo the console states beside it, which every donor page is
 * drawn from.
 *
 * this is receipt content, never a credential and never something the app is constructed from:
 * nothing fails to boot because it is unset. the deploy-time secrets rule is untouched — no Stripe
 * key, no SMTP auth, no password lives here.
 *
 * exactly one row, ever, and the check below is what makes that true rather than a habit.
 * single-tenant is a schema-wide rule, so there is no `org_id` to key a second row by and
 * nothing that would ever want one.
 *
 * no seeded row, unlike `auth_signing_key` — the singleton this table copies its shape
 * from. that row is seeded by a migration because auth cannot mint a cookie without it; a
 * blank row here would be worse than no row, because the block that reports what a donation form
 * is still missing (../forms/readiness.ts) would read a row of empty strings as filled in. absent
 * means not set. ../org/queries.ts writes it with an upsert for that reason.
 *
 * no `archived_at`: you cannot archive the organization. there is one of it, it is the
 * deployment, and a soft delete would leave receipts with nowhere to read a legal name
 * from — the same reasoning `entry_group` states for its own omission, one table over.
 */
export const orgProfile = sqliteTable(
	'org_profile',
	{
		// not a uuidv7 and deliberately not `$defaultFn`: the row is a singleton, and the
		// check below is what keeps it one — a second row cannot be inserted under any other
		// id, so "which profile is live" is never a query with an ordering in it. copied from
		// `auth_signing_key` in ./auth-schema.ts.
		id: text('id').primaryKey(),

		/**
		 * the organization's legal name — the one field a receipt is legally required to
		 * carry, and the only `notNull` column here.
		 *
		 * the row does not exist until a human saves the form and the parser refuses a blank,
		 * so the row's existence means at minimum a legal name. `notNull` alone would not say
		 * that (`''` satisfies it), which is what the check is for.
		 */
		legalName: text('legal_name').notNull(),

		/**
		 * the organization's employer identification number — nine digits, stored and printed
		 * as `XX-XXXXXXX`.
		 *
		 * this product is for US 501(c)(3) organizations, so the column holds an EIN and
		 * nothing else: `@better-giving/operator/console/org-rules` refuses anything that is not
		 * nine digits
		 * and settles the one spelling of a number an operator may paste four ways, so no
		 * reader formats it again and two deployments cannot print the same number
		 * differently. a fork serving another jurisdiction changes that rule the way it
		 * changes everything else about the deployment (CLAUDE.md).
		 *
		 * `tax_id` and not `ein`, and the column name is the only place that survives: a
		 * rename buys nothing and costs a migration, and CLAUDE.md's "schema names never reach
		 * a screen" is what keeps the two apart — every screen and every receipt says EIN.
		 */
		taxId: text('tax_id'),

		// the org's address, structured rather than one text blob. modelling past what the UI
		// renders (CLAUDE.md): joining these into a receipt block is a template's concern and
		// costs a template edit, while splitting a blob later costs a migration and a data
		// migration over rows nobody can reliably parse.
		addressLine1: text('address_line1'),
		addressLine2: text('address_line2'),
		city: text('city'),
		/** state, province, county — whatever the jurisdiction calls the level under country. */
		region: text('region'),
		postalCode: text('postal_code'),
		/**
		 * deliberately free text, and not `currencyCheck`'s shape one letter shorter.
		 *
		 * ISO alpha-2 was the obvious mirror and it is the wrong trade here. what makes
		 * `currencyCheck` worth a rebuild-to-widen is that 'usd' and 'usd' split the books
		 * while every row reads clean — a silent divergence. a country on a receipt address
		 * sums nothing and groups nothing; a wrong one is visible on the receipt itself.
		 * against that, `glob '[A-Z][A-Z]'` would not prove membership either (it takes 'ZZ'),
		 * while it would commit every consumer to codes: a 250-entry country list this repo
		 * does not have, in a `<select>` on the console, and a code -> name map in the
		 * receipt template. and the asymmetry runs the other way from the usual one — dropping
		 * this check later is the table rebuild rule 2 describes, whereas a structured
		 * `country_code` column added beside it later is a plain `ADD COLUMN` (rule 1).
		 */
		country: text('country'),

		/**
		 * where operational mail goes — a failed webhook, a daily summary. not a donor-facing
		 * address and not a credential: SMTP auth is a deploy-time var and stays one.
		 */
		notificationEmail: text('notification_email'),

		createdAt: createdAt(),
		updatedAt: updatedAt(),
		// append new columns below this line — see rule 1 at the top of this file.

		/**
		 * the sentence a donation form states about what the donor got back, where this
		 * organization words it differently from the standard one.
		 *
		 * **empty is the ordinary state and means the standard wording.** this product is for US
		 * 501(c)(3) organizations, whose sentence is the same one —
		 * `SUGGESTED_DEDUCTIBILITY_STATEMENT` in `packages/operator/src/deductibility.ts` — and
		 * `servedDeductibilityStatement` in `../org/deductibility.ts` is what puts it on every
		 * config served from a row that holds none. so nothing seeds this column, no default is
		 * declared, and nothing is refused while it is null.
		 *
		 * **no screen writes it.** `saveOrgProfile` in `../org/queries.ts` leaves it out of the
		 * columns it states, so a value survives every profile save an operator makes. an
		 * organization whose gifts carry a benefit is one fork of this repository with an engineer
		 * on it, and `DEPLOY.md` is where changing the wording is written down.
		 *
		 * an org-level fact and not a per-form one, which is why it is here and not on `form`:
		 * every form a deployment serves solicits under the same registration.
		 * `FormConfig.deductibilityStatement` in packages/form/src/v1.ts is the consumer, and that
		 * type requires the string rather than marking it optional — packages/form/src/config.ts
		 * hard-nulls a config that omits it, which is the embed refusing a config no deployment of
		 * this repository serves.
		 */
		deductibilityStatement: text('deductibility_statement'),

		/** plain text with its line breaks; null for none. */
		mission: text('mission'),
		/** plain text with its line breaks; null for none. */
		vision: text('vision'),
		/** `#rrggbb`, lowercase, so one colour has one spelling; null for none. */
		brandColour: text('brand_colour'),
		/**
		 * a JSON array of `{ platform, href }`, at most one per platform, in the order typed. the
		 * check holds it to an array; a check cannot read inside one (sqlite allows no subquery in
		 * a check), so the platform and the address are the parse's (`ParsedOrgProfile` in
		 * ../org/org-input.ts).
		 */
		socialLinks: text('social_links', { mode: 'json' })
			.$type<readonly SocialLink[]>()
			.notNull()
			.default([]),
		/**
		 * an `image`, null for none. no `_previous`: a replaced or removed logo is
		 * freed where nothing else names it, by the logo writes in ../org/queries.ts.
		 */
		logoImageId: text('logo_image_id').references(() => image.id),
		/**
		 * the donate page's banner, an `image`, null for none. no `_previous`: a replaced or removed
		 * banner is freed where nothing else names it, by the banner writes in ../org/queries.ts.
		 */
		bannerImageId: text('banner_image_id').references(() => image.id),
		/**
		 * whether supporters may start a fundraiser for this organisation; on unless the deployer turns
		 * it off. a deployment with no profile row yet has said nothing, which reads as on.
		 */
		supporterFundraisersEnabled: integer('supporter_fundraisers_enabled', { mode: 'boolean' })
			.notNull()
			.default(true)
	},
	(t) => [
		// the singleton constraint. `auth_signing_key_id_check` is the precedent.
		check('org_profile_id_check', sql`${t.id} = 'default'`),
		// `notNull` does not keep the promise the column comment makes — `''` satisfies it,
		// and `STRICT` constrains type rather than content, so a blank string is a well-typed
		// text. a receipt with a blank legal name is the one thing this row exists to prevent.
		check('org_profile_legal_name_not_blank_check', notBlank(t.legalName)),
		// null means "not stated", `''` means "stated as nothing" — only the second is a bug,
		// and it is the one an empty input submits. ../org/org-input.ts turns a blank into
		// null before it gets here; these are what hold when something else writes the row.
		check('org_profile_tax_id_not_blank_check', optionalNotBlank(t.taxId)),
		check('org_profile_address_line1_not_blank_check', optionalNotBlank(t.addressLine1)),
		check('org_profile_address_line2_not_blank_check', optionalNotBlank(t.addressLine2)),
		check('org_profile_city_not_blank_check', optionalNotBlank(t.city)),
		check('org_profile_region_not_blank_check', optionalNotBlank(t.region)),
		check('org_profile_postal_code_not_blank_check', optionalNotBlank(t.postalCode)),
		check('org_profile_country_not_blank_check', optionalNotBlank(t.country)),
		check('org_profile_notification_email_not_blank_check', optionalNotBlank(t.notificationEmail)),
		check(
			'org_profile_deductibility_statement_not_blank_check',
			optionalNotBlank(t.deductibilityStatement)
		),
		check('org_profile_mission_not_blank_check', optionalNotBlank(t.mission)),
		check('org_profile_vision_not_blank_check', optionalNotBlank(t.vision)),
		// glob is case-sensitive and matches the whole value, so an upper-case digit is refused.
		check(
			'org_profile_brand_colour_check',
			sql`${t.brandColour} is null or ${t.brandColour} glob '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'`
		),
		check('org_profile_social_links_array_check', jsonArray(t.socialLinks)),
		check(
			'org_profile_supporter_fundraisers_enabled_bool_check',
			boolCheck(t.supporterFundraisersEnabled)
		)
	]
);

/**
 * the sites this deployment's donation forms may be loaded on — one row per site, typed once
 * for the whole deployment rather than per form.
 *
 * a site is a full origin with its scheme, `https://give.example.org`, because that is what a
 * browser puts in an `Origin` header and what `../api/cors.ts` compares against literally. a bare
 * host name would be a stored value that matches nothing and refuses every donation with no message
 * attached, which is the failure `@better-giving/operator/origins` exists to catch at the parse and
 * the scheme check below is the floor under.
 *
 * `form.allowed_origins` above holds the values a form was ticked on to, not references into
 * this table, and there is deliberately no foreign key between them. `readFormOrigins` in
 * ../forms/queries.ts answers a CORS preflight from that one column on a public,
 * unauthenticated, edge-cached path, and a foreign key would put a join there to answer a
 * question the row already answers. so this table is a source of options and a rule the two
 * write points keep, never a constraint the database enforces — a form left holding a site
 * this table no longer has is a stale row a screen clears, not a broken reference.
 *
 * rows rather than a JSON column on a singleton, unlike `form.allowed_origins` one table up.
 * the two are the same list read at different scales and the difference is what each has to
 * answer: a form's column is read whole, on every `/api/v1` request, by an id the request
 * carries, and never asked anything about an individual entry. this list is edited a row at a
 * time on a screen, has to refuse a duplicate rather than tidy one away at read time, and is
 * the one a check constraint can stand under — `site_origin_scheme_check` is a property of one
 * site, and a JSON array can only be asserted to be an array (see
 * `form_allowed_origins_array_check`, which says nothing about what is in it). modelling past
 * what the UI renders points the same way: a site is a thing this deployment holds, so it gets
 * a row with a `created_at` saying when it was first listed rather than a string in a blob.
 *
 * no `archived_at`. a site is removed rather than retired, and the removal is refused while any
 * form still lists it — nothing points at this row, so there is no history to keep and no
 * reference to leave dangling.
 */
export const site = sqliteTable(
	'site',
	{
		id: id(),
		/**
		 * the address, stored exactly as it was typed and trimmed — never lower-cased and never
		 * otherwise rewritten. `new URL(...).origin` has already lower-cased the host by the time
		 * `readOriginList` accepts the line, and rewriting it further here would move the stored
		 * value away from the one a browser sends.
		 */
		origin: text('origin').notNull(),
		/**
		 * where this site sits in the operator's own list, from 0.
		 *
		 * the list is re-rendered from this table on the screen that types it and as the tick
		 * boxes on every form screen, so an order derived from anything else — the address, the
		 * write time — is a list that comes back re-sorted, which reads as the form having eaten
		 * an edit. that is the same rule `@better-giving/operator/origins` keeps about first-seen order
		 * within one parse; this is where it survives the round trip.
		 *
		 * no unique index on it, deliberately. sqlite enforces a unique index per statement, so
		 * two sites swapping places inside one `batch()` would fail on the first of the two
		 * writes — and the property worth having is an order, not a bijection.
		 */
		position: integer('position').notNull(),
		createdAt: createdAt(),
		updatedAt: updatedAt()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		/**
		 * the scheme is the whole value of the column: `../api/cors.ts` compares a browser's
		 * `Origin` header to this list literally, so an entry without one is an entry that can
		 * never match. the parse refuses it in front of the operator who typed it; this is the
		 * floor under a statement run by hand, which predates and outlives any parser.
		 *
		 * lower-case literals and not `lower(origin)`, because a stored value's scheme is already
		 * lower case by construction: `readOriginList` accepts a line only when
		 * `new URL(line).origin === line`, and `new URL` lower-cases the protocol — so
		 * `HTTPS://give.example.org` is refused at the parse rather than normalised, and a row
		 * carrying one is a row nothing in this app wrote.
		 *
		 * `substr` and never `origin like 'https://%'`: `_` is a like wildcard, so the like form
		 * accepts `httpsX//…` and proves nothing (the same trap `form_id_length_check` names).
		 */
		check(
			'site_origin_scheme_check',
			sql`substr(${t.origin}, 1, 8) = 'https://' or substr(${t.origin}, 1, 7) = 'http://'`
		),
		/**
		 * subsumed by the scheme check above — nothing blank starts with a scheme — and kept
		 * anyway, because each check here names one property the column has and this table is
		 * read far from the constraint. dropping either later is the table rebuild rule 2
		 * describes rather than an edit, so they are stricter than the minimum on purpose.
		 */
		check('site_origin_not_blank_check', notBlank(t.origin)),
		check('site_position_check', sql`${t.position} >= 0`),
		/**
		 * the list is a set. a site listed twice says nothing an allowlist can act on — the
		 * comparison is a membership test — and it renders as two identical boxes and two
		 * identical tick boxes with no way to tell which one a `Remove` was aimed at.
		 *
		 * it is also what the whole-list write conflicts on, so a save can re-position a site
		 * that was already listed instead of minting a second row for it.
		 */
		uniqueIndex('site_origin_idx').on(t.origin)
	]
);

/**
 * the one QuickBooks Online company this deployment's books are sent to.
 *
 * exactly one row, ever, and the check below is what makes that true rather than a habit —
 * `org_profile` and `auth_signing_key` are the precedents it copies. one organisation, one
 * company, so "which connection is live" is never a query with an ordering in it.
 *
 * **this is the one table that holds a credential**, and the split is which end issues it.
 * Intuit's client id and secret are fixed, stated by the operator once, and stay plain Worker
 * vars like every other processor's keys — CLAUDE.md -> Bans -> Boundaries governs those. what
 * lives here is the pair the worker refreshes for itself, which a var cannot hold: rewriting a
 * Worker var from inside the running worker takes a Cloudflare token able to edit its own
 * deployment, a far larger key than the one it would protect.
 */
export const quickbooksConnection = sqliteTable(
	'quickbooks_connection',
	{
		// not a uuidv7 and deliberately not `$defaultFn`: the row is a singleton, and the check
		// below is what keeps it one. copied from `org_profile` above.
		id: text('id').primaryKey(),

		/** Intuit's id for the company, which every Accounting API call is addressed to. */
		realmId: text('realm_id').notNull(),

		/**
		 * what Intuit calls the company, read back after the connection is made and shown so an
		 * operator can tell they connected the books they meant to.
		 *
		 * nullable because the row exists before that read lands: the OAuth callback writes the
		 * tokens, and the company name is a second request that may fail or be slow without the
		 * connection being any less made.
		 */
		companyName: text('company_name'),

		/** short-lived, and refreshed from `refresh_token` before it lapses. */
		accessToken: text('access_token').notNull(),
		accessTokenExpiresAt: at('access_token_expires_at').notNull(),

		/**
		 * the long-lived credential, and **it rotates**: Intuit returns a new refresh token on
		 * some refreshes and the old one stops renewing 24 hours later, so this column is
		 * rewritten by the running worker rather than set once at connect. a refresh that
		 * persists the new token anywhere but here loses the connection once those 24 hours
		 * are out.
		 */
		refreshToken: text('refresh_token').notNull(),
		/** nullable: Intuit does not always state one. */
		refreshTokenExpiresAt: at('refresh_token_expires_at'),

		/**
		 * the accounts in the operator's own chart of accounts that a gift is posted into —
		 * where the income lands and where the processor's fee lands, here, and where the money
		 * sits until it is paid out or banked, in the holding columns below.
		 *
		 * every one nullable, and a connected row holding none of them is an ordinary state: the
		 * accounts are picked on a console screen after the connection is made, and the adapter
		 * holds a record whose accounts are not picked yet. the name sits beside the id so a
		 * screen can label a choice without asking Intuit for a word it already had.
		 */
		incomeAccountId: text('income_account_id'),
		incomeAccountName: text('income_account_name'),
		feeAccountId: text('fee_account_id'),
		feeAccountName: text('fee_account_name'),

		/**
		 * the earliest business date a gift may be sent from — the operator's answer to "how
		 * much of our history goes over".
		 *
		 * the same encoding `entry_group.occurred_at` carries, because it is compared against
		 * that column and nothing else: a gift whose entry occurred before this instant is
		 * never sent. business time on both sides, so a backdated gift is judged by when the
		 * money moved rather than by when the row was written.
		 */
		startAt: at('start_at').notNull(),

		createdAt: createdAt(),
		updatedAt: updatedAt(),
		// append new columns below this line — see rule 1 at the top of this file.

		/**
		 * where each processor's gifts sit until it pays out, and a gift received in hand until it
		 * is banked — one pair per holding in `HOLDING_ROLES` (../accounting/provider.ts), and none
		 * of them the bank, which nothing this app sends reaches.
		 *
		 * each pair is picked on its own and may stay null: a processor this organisation never
		 * takes a gift through needs no account, and its null holds only that processor's gifts.
		 */
		stripeBalanceAccountId: text('stripe_balance_account_id'),
		stripeBalanceAccountName: text('stripe_balance_account_name'),
		paypalBalanceAccountId: text('paypal_balance_account_id'),
		paypalBalanceAccountName: text('paypal_balance_account_name'),
		chariotBalanceAccountId: text('chariot_balance_account_id'),
		chariotBalanceAccountName: text('chariot_balance_account_name'),
		nowpaymentsBalanceAccountId: text('nowpayments_balance_account_id'),
		nowpaymentsBalanceAccountName: text('nowpayments_balance_account_name'),
		undepositedFundsAccountId: text('undeposited_funds_account_id'),
		undepositedFundsAccountName: text('undeposited_funds_account_name'),

		/**
		 * when the connection was moved to a different company, while no operator has picked that
		 * company's accounts since; null otherwise.
		 *
		 * the one thing keeping the connect-time fill off a moved connection: every account column
		 * is null after a move, which reads the same as a first connect, and a fill there releases
		 * every queued gift into books nobody has said are the right ones. set by the connect that
		 * moves it, kept by a reconnect to the same company, cleared only by an operator's save
		 * (../accounting/connection.ts).
		 */
		movedAt: at('moved_at')
	},
	(t) => [
		// the singleton constraint. `org_profile_id_check` is the precedent.
		check('quickbooks_connection_id_check', sql`${t.id} = 'quickbooks'`),
		// `notNull` does not keep the promise each of these columns makes — `''` satisfies it,
		// and `STRICT` constrains type rather than content. a blank realm id addresses every
		// call to nothing, and a blank token is a connection that reads as made and refreshes
		// into an error with no bad-looking row anywhere.
		check('quickbooks_connection_realm_id_not_blank_check', notBlank(t.realmId)),
		check('quickbooks_connection_access_token_not_blank_check', notBlank(t.accessToken)),
		check('quickbooks_connection_refresh_token_not_blank_check', notBlank(t.refreshToken)),
		// null means "not read back / not chosen yet", `''` means "chosen as nothing" — only
		// the second is a bug, and it is the one an empty select submits.
		check('quickbooks_connection_company_name_not_blank_check', optionalNotBlank(t.companyName)),
		check(
			'quickbooks_connection_income_account_id_not_blank_check',
			optionalNotBlank(t.incomeAccountId)
		),
		check(
			'quickbooks_connection_income_account_name_not_blank_check',
			optionalNotBlank(t.incomeAccountName)
		),
		check('quickbooks_connection_fee_account_id_not_blank_check', optionalNotBlank(t.feeAccountId)),
		check(
			'quickbooks_connection_fee_account_name_not_blank_check',
			optionalNotBlank(t.feeAccountName)
		),
		/**
		 * a name with no id beside it labels a choice that was never made. the id is what a
		 * request is built from and the name is only what a screen prints, so the pair is
		 * written together or not at all — one check per pair rather than one for all, so a
		 * rejection names which account it was. adding one later is the table rebuild rule 2
		 * above describes.
		 */
		check(
			'quickbooks_connection_income_account_name_needs_id_check',
			sql`${t.incomeAccountName} is null or ${t.incomeAccountId} is not null`
		),
		check(
			'quickbooks_connection_fee_account_name_needs_id_check',
			sql`${t.feeAccountName} is null or ${t.feeAccountId} is not null`
		),
		...chosenAccountChecks('stripe_balance', t.stripeBalanceAccountId, t.stripeBalanceAccountName),
		...chosenAccountChecks('paypal_balance', t.paypalBalanceAccountId, t.paypalBalanceAccountName),
		...chosenAccountChecks(
			'chariot_balance',
			t.chariotBalanceAccountId,
			t.chariotBalanceAccountName
		),
		...chosenAccountChecks(
			'nowpayments_balance',
			t.nowpaymentsBalanceAccountId,
			t.nowpaymentsBalanceAccountName
		),
		...chosenAccountChecks(
			'undeposited_funds',
			t.undepositedFundsAccountId,
			t.undepositedFundsAccountName
		)
	]
);

/** the three checks the income and fee pairs above spell out, for one holding's pair. */
function chosenAccountChecks(role: string, id: SQLiteColumn, name: SQLiteColumn) {
	return [
		check(`quickbooks_connection_${role}_account_id_not_blank_check`, optionalNotBlank(id)),
		check(`quickbooks_connection_${role}_account_name_not_blank_check`, optionalNotBlank(name)),
		check(
			`quickbooks_connection_${role}_account_name_needs_id_check`,
			sql`${name} is null or ${id} is not null`
		)
	];
}

/**
 * where one journal entry stands in its journey to QuickBooks.
 *
 * declared here rather than in a leaf, which is the default this file's `enums` rule states: no
 * module this file imports needs it.
 */
export const QUICKBOOKS_SYNC_STATUSES = ['pending', 'sent', 'failed'] as const;
export type QuickbooksSyncStatus = (typeof QUICKBOOKS_SYNC_STATUSES)[number];

/**
 * one row per journal entry that is owed to QuickBooks — the outbox the delivery reads.
 *
 * **`entry_group_id` is the whole primary key**, and that is where the idempotency comes from.
 * `entry_group_source_idx` already refuses a second entry for one (source_type, source_id), so a
 * redelivered webhook reaches the same entry group and therefore the same row here: one gift is
 * sent once, with no second uniqueness rule to keep in step with that one. it is an owned detail
 * of `entry_group` and nothing references it, which is the shape that earns a key borrowed from
 * its parent instead of a surrogate.
 *
 * no column says which kind of QuickBooks record was created. `entry_group.source_type` already
 * says it, and a second copy is what would disagree.
 *
 * a row is written in the same `batch()` as the posting it belongs to, so a posting that lands
 * without its outbox row is not a state this schema has. moving the connection's start date writes
 * and removes rows too, in its own `batch()` with the date (../accounting/outbox.ts).
 */
export const quickbooksSync = sqliteTable(
	'quickbooks_sync',
	{
		entryGroupId: text('entry_group_id')
			.primaryKey()
			.references(() => entryGroup.id),

		status: text('status').$type<QuickbooksSyncStatus>().notNull().default('pending'),

		/** how many times delivery has been tried. */
		attempts: integer('attempts').notNull().default(0),

		/**
		 * what QuickBooks called the record it created.
		 *
		 * **a row holding one is finished and is never sent again**, whatever an accountant later
		 * does to that record in QuickBooks — re-sending would duplicate a hand-edit or resurrect
		 * something deliberately deleted.
		 */
		remoteId: text('remote_id'),

		/** the last failure, in Intuit's own words, so the console can show why without a log. */
		lastError: text('last_error'),

		/**
		 * when the failure notice for this row was sent.
		 *
		 * it is what makes the notice once per outage rather than once per row: a run that is
		 * about to mail reads whether the failing rows have been notified already, so a hundred
		 * gifts stuck behind one revoked connection cost one email.
		 */
		notifiedAt: at('notified_at'),

		createdAt: createdAt(),
		updatedAt: updatedAt(),
		// append new columns below this line — see rule 1 at the top of this file.

		/**
		 * while this is in the future, the row belongs to the delivery run that wrote it.
		 *
		 * a claim rather than a fourth status, so the check above is untouched and the column is a
		 * plain `ADD COLUMN`. a run takes a row with an update's own `where` and sends only what
		 * that update returns, which is what keeps two overlapping runs from both posting one gift:
		 * Intuit keeps a request id for a period it does not publish, so a second post can be a
		 * second record in the company's own books and no later run repairs it.
		 *
		 * it expires rather than being held, because a run that died mid-send writes nothing to
		 * give the row back.
		 */
		leasedUntil: at('leased_until'),

		/**
		 * the QuickBooks company (`quickbooks_connection.realm_id`) this row's record went to, or
		 * may have: null until a delivery run first takes the row, and null again on an attempt
		 * given back to untried.
		 *
		 * the connection can be moved to another company, and a later record about this gift — a
		 * refund of it — belongs in the books the gift itself reached, not in whichever company is
		 * connected by then. `remote_id` is an id inside one company and names nothing in another.
		 *
		 * null on a row that has left for Intuit (`remote_id` set, or `attempts > 0`) is a company
		 * nobody recorded — a row the backfill in migrations/0011_quickbooks_sync_realm.sql could not
		 * place. a row that migration did place names the company connected when it ran.
		 */
		realmId: text('realm_id')
	},
	(t) => [
		check('quickbooks_sync_status_check', enumCheck(t.status, QUICKBOOKS_SYNC_STATUSES)),
		check('quickbooks_sync_attempts_check', sql`${t.attempts} >= 0`),
		check('quickbooks_sync_remote_id_not_blank_check', optionalNotBlank(t.remoteId)),
		check('quickbooks_sync_last_error_not_blank_check', optionalNotBlank(t.lastError)),
		check('quickbooks_sync_realm_id_not_blank_check', optionalNotBlank(t.realmId)),
		// `status` leads because the sweep reads the rows that are not finished, the minority of a
		// table that grows with every gift the deployment ever took. the sweep's order is sorted
		// over what that narrows to (../accounting/deliver.ts's `dueRows`), because it is read off
		// the entry group, so the two columns after `status` order nothing the sweep reads.
		index('quickbooks_sync_status_due_idx').on(t.status, t.createdAt, t.entryGroupId)
	]
);

/**
 * who a key is for. `api` is a key the organisation's own system presents to read its records;
 * `zapier` is the one key Zapier presents, stored here and kept off the list of API keys.
 */
export const API_KEY_KINDS = ['api', 'zapier'] as const;
export type ApiKeyKind = (typeof API_KEY_KINDS)[number];

/**
 * one row per key a system outside this deployment presents to it, minted by
 * ../integrations/keys.ts.
 *
 * **the key is never stored**: a request is admitted by the SHA-256 of what it presents, looked up
 * on `key_hash`. `prefix` and `last_four` are what a screen shows to tell keys apart: 8 of the 43
 * random characters, which leaves over 200 bits of the key unshown.
 *
 * the organisation's, not a person's: no column names who made it, so a key outlives the member
 * who made it and is revoked by whoever holds the dashboard.
 *
 * a key is revoked, never deleted, and archived only once revoked — an archived row is off every
 * list, so one that still worked would be a key nobody can see to revoke.
 */
export const apiKey = sqliteTable(
	'api_key',
	{
		id: id(),

		/** what the organisation calls the key: the system it was made for. */
		name: text('name').notNull(),

		kind: text('kind').$type<ApiKeyKind>().notNull(),

		/** the lowercase hex SHA-256 of the whole key string. */
		keyHash: text('key_hash').notNull(),

		/** the key's first 8 characters: its kind's head, `bgk_` or `bgz_`, and four more. */
		prefix: text('prefix').notNull(),

		/** the key's last 4 characters. */
		lastFour: text('last_four').notNull(),

		createdAt: createdAt(),

		/** the last time a request presented this key; null until one has. */
		lastUsedAt: at('last_used_at'),

		/** from this moment the key admits nothing. */
		revokedAt: at('revoked_at'),

		archivedAt: at('archived_at')
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check('api_key_name_not_blank_check', notBlank(t.name)),
		check('api_key_kind_check', enumCheck(t.kind, API_KEY_KINDS)),
		/**
		 * `glob` and not `like`: glob is case-sensitive, so an uppercase digest — the same hash in
		 * the case a lowercase comparison never matches — is refused rather than stored. the length
		 * half refuses the key itself written where its hash belongs.
		 */
		check(
			'api_key_key_hash_check',
			sql`length(${t.keyHash}) = 64 and ${t.keyHash} not glob '*[^0-9a-f]*'`
		),
		/**
		 * the key's head and tail, and no longer: a `prefix` or `last_four` that held more would be
		 * the key itself stored in pieces. each is cut from its kind's own shape
		 * (../integrations/keys.ts): an `api` key is base62 past `bgk_`, and a `zapier` key base64url
		 * past `bgz_`, the shape Zapier's app presents. `glob` is case-sensitive, so a prefix cannot
		 * pass as `BGK_`, and `-` is last in its class, where glob reads it as itself.
		 */
		check(
			'api_key_prefix_check',
			sql`length(${t.prefix}) = 8 and (
				(${t.kind} = 'api' and ${t.prefix} glob 'bgk_*' and substr(${t.prefix}, 5) not glob '*[^0-9A-Za-z]*')
				or (${t.kind} = 'zapier' and ${t.prefix} glob 'bgz_*' and substr(${t.prefix}, 5) not glob '*[^A-Za-z0-9_-]*')
			)`
		),
		check(
			'api_key_last_four_check',
			sql`length(${t.lastFour}) = 4 and (
				(${t.kind} = 'api' and ${t.lastFour} not glob '*[^0-9A-Za-z]*')
				or (${t.kind} = 'zapier' and ${t.lastFour} not glob '*[^A-Za-z0-9_-]*')
			)`
		),
		check(
			'api_key_archived_revoked_check',
			sql`${t.archivedAt} is null or ${t.revokedAt} is not null`
		),
		uniqueIndex('api_key_key_hash_idx').on(t.keyHash),
		/**
		 * Zapier presents one key, so at most one un-revoked `zapier` row. revoked rows are kept, so
		 * a new Zapier key is minted only once the current one is revoked.
		 */
		uniqueIndex('api_key_one_zapier_idx')
			.on(t.kind)
			.where(sql`${t.kind} = 'zapier' and ${t.revokedAt} is null`)
	]
);

/**
 * the events a Zap can subscribe to. declared here rather than in a leaf, on this file's `enums`
 * rule: no module this file imports needs it.
 */
export const ZAPIER_TRIGGERS = ['new_gift', 'new_donor', 'gift_refunded'] as const;
export type ZapierTrigger = (typeof ZAPIER_TRIGGERS)[number];

/**
 * why a subscription stopped: Zapier unsubscribed it; `gone`, its hook answered 410 or failed every
 * post for three days (../zapier/deliver.ts); or the key it was made under was replaced.
 */
export const ZAPIER_END_REASONS = ['unsubscribed', 'gone', 'key_replaced'] as const;
export type ZapierEndReason = (typeof ZAPIER_END_REASONS)[number];

/**
 * one row per Zap subscribed to a trigger, and **a row is ended, never deleted**.
 *
 * delivery rows point at their subscription with a `NO ACTION` key — rule 2 above allows no
 * second cascade — so deleting a subscription that was ever sent to would fail on that key. an
 * ended row keeps its deliveries' history readable and stops new ones: the fan-out reads only
 * rows whose `ended_at` is null.
 */
export const zapierSubscription = sqliteTable(
	'zapier_subscription',
	{
		/** what Zapier stores as `subscribeData.id` and sends back to unsubscribe. */
		id: id(),

		trigger: text('trigger').$type<ZapierTrigger>().notNull(),

		/** where Zapier asked for this trigger's events to be posted. */
		hookUrl: text('hook_url').notNull(),

		endedAt: at('ended_at'),
		endedReason: text('ended_reason').$type<ZapierEndReason>(),

		createdAt: createdAt(),
		updatedAt: updatedAt(),
		// append new columns below this line — see rule 1 at the top of this file.

		/**
		 * when the hook's current run of failures began: the first post it failed since it last
		 * took one. null while it takes what it is posted.
		 */
		failingSince: at('failing_since')
	},
	(t) => [
		check('zapier_subscription_trigger_check', enumCheck(t.trigger, ZAPIER_TRIGGERS)),
		/**
		 * `substr` and never `like 'https://%'`: like folds ASCII case, so it admits `HTTPS://`,
		 * which no hook this app accepts carries. `site_origin_scheme_check` is the precedent.
		 */
		check('zapier_subscription_hook_url_check', sql`substr(${t.hookUrl}, 1, 8) = 'https://'`),
		check(
			'zapier_subscription_ended_reason_check',
			sql`${t.endedReason} is null or ${enumCheck(t.endedReason, ZAPIER_END_REASONS)}`
		),
		// an end with no reason reads as ended for nothing, and a reason with no end as a
		// subscription the fan-out still posts to while claiming it stopped.
		check(
			'zapier_subscription_ended_check',
			sql`(${t.endedAt} is null) = (${t.endedReason} is null)`
		),
		/**
		 * one open subscription per hook, so subscribing an open hook again finds the row it
		 * already has instead of doubling every event to it. over open rows only: ended rows are
		 * kept, and a Zap switched off and on again subscribes the same hook afresh.
		 */
		uniqueIndex('zapier_subscription_open_hook_idx').on(t.hookUrl).where(sql`${t.endedAt} is null`)
	]
);

/**
 * where one delivery stands. `dropped` is a row its subscription ended before it was sent, or a
 * `gift_refunded` row whose refund no longer stood when it came to be sent (../zapier/deliver.ts).
 * neither is a failure: nobody was listening for it, or there was nothing true left to say.
 */
export const ZAPIER_DELIVERY_STATUSES = ['pending', 'sent', 'failed', 'dropped'] as const;
export type ZapierDeliveryStatus = (typeof ZAPIER_DELIVERY_STATUSES)[number];

/**
 * one row per (event, subscription) — the outbox the Zapier delivery reads — written in the same
 * `batch()` as the posting it belongs to.
 *
 * **the row holds a pointer, not a payload**: `payment_id` names the gift, and the send renders it
 * at send time through the same read the sample endpoint uses, so a live event and a sample cannot
 * disagree on their fields. no donor field is copied here.
 *
 * **`(subscription_id, event_id)` is the whole primary key**, and it is where "once" comes from.
 * one row per subscription rather than per event, so a retry toward a Zap that is down resends to
 * that Zap alone; and `event_id` is the contact id for `new_donor`, so one donor fires that
 * trigger at most once per Zap, refused by the key rather than checked for.
 *
 * no `trigger` column. a subscription belongs to exactly one trigger, and a copy here is what
 * would disagree with it.
 */
export const zapierDelivery = sqliteTable(
	'zapier_delivery',
	{
		subscriptionId: text('subscription_id')
			.notNull()
			.references(() => zapierSubscription.id),

		/**
		 * the id sent as the payload's `id`, the same on every retry: the payment id for
		 * `new_gift`, the contact id for `new_donor`, the refund row's id for `gift_refunded`.
		 * nothing drops a redelivery on it — Zapier
		 * dedupes polling triggers only, so a repeated post runs the Zap again (../zapier/deliver.ts).
		 */
		eventId: text('event_id').notNull(),

		/** the gift to render. for `new_donor`, the donor's first gift. */
		paymentId: text('payment_id')
			.notNull()
			.references(() => payment.id),

		status: text('status').$type<ZapierDeliveryStatus>().notNull().default('pending'),

		/** how many times delivery has been tried. */
		attempts: integer('attempts').notNull().default(0),

		/** when the next try is due. */
		nextAttemptAt: at('next_attempt_at').notNull(),

		/**
		 * while this is in the future, the row belongs to the delivery run that wrote it — the claim
		 * `quickbooks_sync.leased_until` argues, taken with an update's own `where`.
		 */
		leasedUntil: at('leased_until'),

		/** the last failure: the status line and the head of the body Zapier answered with. */
		lastError: text('last_error'),

		// the fan-out writes these rows with an INSERT…SELECT, which never runs a `$defaultFn`,
		// so it binds both itself.
		createdAt: createdAt(),
		updatedAt: updatedAt()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		primaryKey({ columns: [t.subscriptionId, t.eventId] }),
		check('zapier_delivery_event_id_not_blank_check', notBlank(t.eventId)),
		check('zapier_delivery_status_check', enumCheck(t.status, ZAPIER_DELIVERY_STATUSES)),
		check('zapier_delivery_attempts_check', sql`${t.attempts} >= 0`),
		check('zapier_delivery_last_error_not_blank_check', optionalNotBlank(t.lastError)),
		// the claim reads pending rows due by `next_attempt_at`, in that order, and returns them by
		// key; `leased_until` is its last filter. every column it reads is here, so sqlite neither
		// sorts nor reads the table to choose the rows.
		index('zapier_delivery_due_idx').on(
			t.status,
			t.nextAttemptAt,
			t.subscriptionId,
			t.eventId,
			t.leasedUntil
		),
		// rule 2 above: without it a rebuild of `payment` deletes each row by scanning this table.
		index('zapier_delivery_payment_idx').on(t.paymentId)
	]
);

/**
 * one address outside this deployment that events are posted to, signed, made by the organisation
 * for its own system (../webhooks/destinations.ts).
 *
 * **the signing secret is stored retrievable**: every post is signed with it
 * (../webhooks/sign.ts), so a hash would sign nothing. it is a key the app mints for itself, the
 * carve-out CLAUDE.md's boundaries ban names, and nothing outside `$lib/server/**` reads it. one
 * per destination, so no receiver can forge a post to another.
 *
 * a destination is archived, never deleted: its deliveries point at it, and an archived row is
 * owed nothing new and sent nothing still owed.
 */
export const webhookDestination = sqliteTable(
	'webhook_destination',
	{
		id: id(),

		/** where events are posted. https only: a post carries donors' names and addresses. */
		url: text('url').notNull(),

		/** `whsec_` and the base64 of 32 random bytes, the Standard Webhooks serialization. */
		signingSecret: text('signing_secret').notNull(),

		/** while set, the destination's rows are owed and queue, and none is sent. */
		pausedAt: at('paused_at'),

		/**
		 * when the destination's current run of failures began: the first post it failed since it
		 * last took one. null while it takes what it is posted.
		 */
		failingSince: at('failing_since'),

		createdAt: createdAt(),
		updatedAt: updatedAt(),
		archivedAt: at('archived_at')
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		/** `zapier_subscription_hook_url_check`'s body, for the reasons given there. */
		check('webhook_destination_url_check', sql`substr(${t.url}, 1, 8) = 'https://'`),
		/**
		 * 32 bytes is 44 base64 characters, the last one padding. `glob` is case-sensitive, so the
		 * prefix cannot pass as `WHSEC_`.
		 */
		check(
			'webhook_destination_signing_secret_check',
			sql`length(${t.signingSecret}) = 50 and ${t.signingSecret} glob 'whsec_*' and substr(${t.signingSecret}, 7) not glob '*[^A-Za-z0-9+/=]*'`
		)
	]
);

/**
 * the events a destination takes, one row each, so the fan-out decides who is owed an event in
 * its own `where` (../webhooks/events.ts).
 */
export const webhookDestinationEvent = sqliteTable(
	'webhook_destination_event',
	{
		destinationId: text('destination_id')
			.notNull()
			.references(() => webhookDestination.id),

		event: text('event').$type<WebhookEvent>().notNull()
	},
	(t) => [
		primaryKey({ columns: [t.destinationId, t.event] }),
		check('webhook_destination_event_event_check', enumCheck(t.event, WEBHOOK_EVENT_TYPES))
	]
);

/**
 * where one delivery stands. `failed` is a row whose every post on the retry schedule failed, and
 * nothing else. `dropped` is a row sent nothing: its destination or its subject could not be read,
 * or it is a `gift.refunded` whose refund no longer stands (../webhooks/payload.ts). both are kept,
 * for the destination's recent deliveries, and a resume re-sends only `failed` ones.
 */
export const WEBHOOK_DELIVERY_STATUSES = ['pending', 'delivered', 'failed', 'dropped'] as const;
export type WebhookDeliveryStatus = (typeof WEBHOOK_DELIVERY_STATUSES)[number];

/**
 * one row per (event, destination) — the outbox ../webhooks/deliver.ts reads — written in the same
 * `batch()` as the change it reports (../webhooks/events.ts).
 *
 * **the row holds a pointer, not a payload**: `subject_id` names what the event is about, and the
 * send renders it then, the way `zapier_delivery` is rendered. the one exception is
 * `recurring_gift.charge_failed`, whose attempt no later read can recover, so it also keeps that
 * attempt in `detail`. what `subject_id` names follows `event`:
 *
 *   gift.made                    — the gift's payment id.
 *   gift.refunded,
 *   gift.dispute_opened          — the refund-direction row's id: the refund, or the withdrawal a
 *                                  dispute made.
 *   donor.added                  — the contact id.
 *   recurring_gift.started       — the `recurring_plan` id.
 *   donor.updated,
 *   recurring_gift.updated,
 *   recurring_gift.ended         — `<contact or plan id>:<epoch ms of the change>`
 *                                  (`changeSubject` in ../webhooks/events.ts), so each change is its
 *                                  own row; a join to the record takes the id before the colon
 *                                  (`changedRecordOf`).
 *   recurring_gift.charge_failed — `<plan id>:<the processor's id for the delivery reporting the
 *                                  attempt>` (`FailedCollection.attemptKey`), so each attempt is
 *                                  its own row and a redelivery meets it; read back the same way.
 *
 * no foreign key, since one column names rows of several tables and not always a bare id; the send
 * drops a row whose subject it cannot read.
 *
 * **`(destination_id, event, subject_id)` is unique**, and it is where "once" comes from: a
 * settlement delivered twice meets its own key.
 */
export const webhookDelivery = sqliteTable(
	'webhook_delivery',
	{
		/**
		 * `msg_` and a random uuid: the Standard Webhooks `webhook-id`, the same on every attempt,
		 * which a receiver dedupes on. the fan-out mints it in sql, one per destination.
		 */
		id: text('id').primaryKey(),

		destinationId: text('destination_id')
			.notNull()
			.references(() => webhookDestination.id),

		event: text('event').$type<WebhookEvent>().notNull(),

		subjectId: text('subject_id').notNull(),

		status: text('status').$type<WebhookDeliveryStatus>().notNull().default('pending'),

		/** how many posts have been made. */
		attempts: integer('attempts').notNull().default(0),

		/**
		 * when the next post is due. a row owed to a paused destination holds `HELD_UNTIL`
		 * (../webhooks/events.ts), due never until a resume lets it out.
		 */
		nextAttemptAt: at('next_attempt_at').notNull(),

		/** while this is in the future, the row belongs to the delivery run that wrote it (../outbox/lease.ts). */
		leasedUntil: at('leased_until'),

		/** the HTTP status the last post was answered with; null where none came. */
		lastStatus: integer('last_status'),

		/** the last failure: the status line and the head of the body, or the fault. */
		lastError: text('last_error'),

		deliveredAt: at('delivered_at'),

		// the fan-out writes these rows with an INSERT…SELECT, which never runs a `$defaultFn`,
		// so it binds both itself.
		createdAt: createdAt(),
		updatedAt: updatedAt(),

		/**
		 * a JSON object of the facts an event's payload needs that cannot be read again at send.
		 * only `recurring_gift.charge_failed` writes one — the failed attempt, as
		 * `ChargeFailedDetail` in ../webhooks/events.ts — and every other event writes null.
		 */
		detail: text('detail')
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check(
			'webhook_delivery_id_check',
			sql`length(${t.id}) = 40 and ${t.id} glob 'msg_*' and substr(${t.id}, 5) not glob '*[^0-9a-f-]*'`
		),
		check('webhook_delivery_event_check', enumCheck(t.event, WEBHOOK_EVENT_TYPES)),
		check('webhook_delivery_subject_id_not_blank_check', notBlank(t.subjectId)),
		check('webhook_delivery_status_check', enumCheck(t.status, WEBHOOK_DELIVERY_STATUSES)),
		check('webhook_delivery_attempts_check', sql`${t.attempts} >= 0`),
		check(
			'webhook_delivery_last_status_check',
			sql`${t.lastStatus} is null or ${t.lastStatus} between 100 and 599`
		),
		check('webhook_delivery_last_error_not_blank_check', optionalNotBlank(t.lastError)),
		check(
			'webhook_delivery_detail_object_check',
			sql`${t.detail} is null or (${jsonObject(t.detail)})`
		),
		// a delivered row says when, and no other row does.
		check(
			'webhook_delivery_delivered_check',
			sql`(${t.status} = 'delivered') = (${t.deliveredAt} is not null)`
		),
		uniqueIndex('webhook_delivery_event_idx').on(t.destinationId, t.event, t.subjectId),
		// a destination's latest deliveries in `listDeliveries`' order (../webhooks/deliver.ts), read
		// on every load of its page from a history that is never cleared.
		index('webhook_delivery_recent_idx').on(t.destinationId, t.createdAt, t.id),
		// one destination's rows in one status: what a pause holds, a resume re-queues, a delete
		// drops and a deleted destination's standing sweep reads (../webhooks/deliver.ts), each
		// reading those rows alone rather than the destination's whole history or every owed row.
		index('webhook_delivery_owed_idx').on(t.destinationId, t.status),
		// `zapier_delivery_due_idx`'s shape, for the claim ../outbox/lease.ts makes.
		index('webhook_delivery_due_idx').on(t.status, t.nextAttemptAt, t.id, t.leasedUntil)
	]
);

// ---------------------------------------------------------------------------
// the pages this deployment serves on its own address: `page`.
//
// each page is held as a JSON document whose shape is the parse boundary's, and the database reads
// two keys out of them with `json_extract`, `goalMinor` and `endsAt`. a key a check reads is pinned
// by that check: rename it in the document and the check reads null, which it accepts. so every
// such key is named once, in ../../page/keys.ts, for the checks here and the page catalog's parser
// alike.
// ---------------------------------------------------------------------------

/**
 * a quoted JSON path from the document root through `keys`, for `json_extract` in a check.
 *
 * `sql.raw` is safe for the reason `quotedList` gives: every key is a constant from
 * ../../page/keys.ts, never a value off a request.
 */
const jsonPath = (...keys: readonly string[]) => sql.raw(`'${['$', ...keys].join('.')}'`);

/** check body: a page document carries neither of a campaign's two keys, a goal and an end date. */
const noCampaignSettings = (doc: SQLiteColumn) =>
	sql`json_extract(${doc}, ${jsonPath(PAGE_KEYS.goalMinor)}) is null and json_extract(${doc}, ${jsonPath(PAGE_KEYS.endsAt)}) is null`;

/**
 * a donor page served on this deployment's own address: the donation page at `/`, or a
 * campaign at `/<slug>`. there is no third kind.
 *
 * **a page owns one `form` row** — `form_id`, unique, so no two pages share one — and that row is
 * its live donation settings, the same shape an embedded form has. the donation box, the served
 * config and the books read it unchanged, and a gift through a page names it in `donation.form_id`
 * exactly as a gift through a form does. "page-owned" is this reference and nothing else: no flag
 * on `form` says it, so a `form` row is page-owned exactly when a page names it.
 *
 * **three documents, in the page format.** `draft` is what the editor changes; `published` is what
 * donors are served, present exactly once the page has been live; `last_published` is the page
 * `published` replaced, kept for undo. the page's content, its share message, its two switches
 * ("Open on monthly", "Dedication on by default"), a campaign's goal and end date, and its
 * donation settings are keys inside those documents and never columns — so nothing is live that
 * publish did not put there, and a draft's donation settings reach the owned row, and so what
 * donors are charged, only when publish writes them in the same `batch()` as `published`. a
 * published document keeps the settings it went live with, so undo puts those back on the owned
 * row alongside the page.
 *
 * the database reads two of those keys, named in ../../page/keys.ts: `goalMinor` and `endsAt` are
 * refused on the donation page in all three documents (`page_campaign_only_settings_check`). the
 * header over this section says what reading a key pins.
 *
 * **one donation page**, held by `page_one_donation_page_idx` rather than by any read. no row is
 * seeded, for the reason `form` gives; the app makes the donation page on first need, and two
 * first needs at once are settled by that index: the losing `batch()` fails whole, its owned
 * `form` insert with it, and the loser then reads the winner's row. the donation page is always
 * `live`, and has no name (screens call it "Donation page"), no slug, no goal and no end date.
 *
 * **a campaign** is named, and holds a slug from creation, unique among the slugs held — a
 * never-published campaign's included. an ended campaign keeps its slug until another campaign
 * takes it, which sets the ended one's to null in the same write; it is the one campaign that may
 * hold none. the slug's spelling, and the routes it may not shadow, are the parse's. its
 * `campaign_type` is one of `CAMPAIGN_TYPES`, or null, which every campaign holds while nothing
 * writes one; the donation page holds none.
 *
 * **a page that has been live is never deleted**: a gift may point at its owned row. ending is
 * `state`, and there is no `archived_at`. the one delete is a never-published campaign's, with its
 * owned row, in ../pages/queries.ts, gated by ../pages/sole-deleter.spec.ts.
 */
export const page = sqliteTable(
	'page',
	{
		id: id(),
		type: text('type').$type<PageType>().notNull(),
		/** a campaign's name, which its first slug is made from; null on the donation page. */
		name: text('name'),
		/** a campaign's address under the deployment's own origin; null on the donation page. */
		slug: text('slug'),
		state: text('state').$type<PageState>().notNull(),
		/** no `ON DELETE` action — see the `ON DELETE` note over `program`. */
		formId: text('form_id')
			.notNull()
			.references(() => form.id),
		draft: text('draft').notNull(),
		published: text('published'),
		lastPublished: text('last_published'),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
		campaignType: text('campaign_type').$type<CampaignType>()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check('page_type_check', enumCheck(t.type, PAGE_TYPES)),
		check('page_state_check', enumCheck(t.state, PAGE_STATES)),
		// each rule keyed on a type is written as an implication, so an off-list type is refused by
		// `page_type_check` alone and names it.
		check(
			'page_donation_page_live_check',
			sql`${t.type} <> 'donation_page' or ${t.state} = 'live'`
		),
		check(
			'page_name_check',
			sql`(${t.type} <> 'donation_page' or ${t.name} is null) and (${t.type} <> 'campaign' or (${t.name} is not null and ${notBlank(t.name)}))`
		),
		check(
			'page_slug_check',
			sql`(${t.type} <> 'donation_page' or ${t.slug} is null) and (${t.type} <> 'campaign' or ${t.slug} is not null or ${t.state} = 'ended')`
		),
		check('page_published_check', sql`(${t.published} is null) = (${t.state} = 'never_published')`),
		check(
			'page_last_published_check',
			sql`${t.lastPublished} is null or ${t.published} is not null`
		),
		// the three object checks come before the campaign-only check, which calls `json_extract` and
		// would raise a malformed-JSON error of its own on a document these refuse.
		check('page_draft_object_check', jsonObject(t.draft)),
		check(
			'page_published_object_check',
			sql`${t.published} is null or (${jsonObject(t.published)})`
		),
		check(
			'page_last_published_object_check',
			sql`${t.lastPublished} is null or (${jsonObject(t.lastPublished)})`
		),
		check(
			'page_campaign_only_settings_check',
			sql`${t.type} <> 'donation_page' or (${noCampaignSettings(t.draft)} and ${noCampaignSettings(t.published)} and ${noCampaignSettings(t.lastPublished)})`
		),
		check(
			'page_campaign_type_check',
			sql`${t.campaignType} is null or (${t.type} = 'campaign' and ${enumCheck(t.campaignType, CAMPAIGN_TYPES)})`
		),
		uniqueIndex('page_form_id_idx').on(t.formId),
		uniqueIndex('page_slug_idx').on(t.slug).where(sql`${t.slug} is not null`),
		uniqueIndex('page_one_donation_page_idx').on(t.type).where(sql`${t.type} = 'donation_page'`)
	]
);

export const IMAGE_KINDS = ['photo'] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];

export const IMAGE_CONTENT_TYPES = ['image/webp', 'image/jpeg', 'image/png'] as const;
export type ImageContentType = (typeof IMAGE_CONTENT_TYPES)[number];

/**
 * what is known about one image, and never its bytes: those are `image_bytes`, behind the port in
 * ../images/bytes.ts, whose header argues the split. the bytes never change, so replacing a photo
 * on a page is a new image; `alt` is the one column edited after the insert.
 *
 * `alt` is the text a screen reader reads; null is a decorative image, drawn with `alt=""`, and a
 * blank string is refused so decorative has one spelling.
 */
export const image = sqliteTable(
	'image',
	{
		id: id(),
		kind: text('kind').$type<ImageKind>().notNull(),
		contentType: text('content_type').$type<ImageContentType>().notNull(),
		width: integer('width').notNull(),
		height: integer('height').notNull(),
		byteSize: integer('byte_size').notNull(),
		alt: text('alt'),
		createdAt: createdAt(),
		updatedAt: updatedAt()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check('image_kind_check', enumCheck(t.kind, IMAGE_KINDS)),
		check('image_content_type_check', enumCheck(t.contentType, IMAGE_CONTENT_TYPES)),
		check('image_size_check', sql`${t.width} > 0 and ${t.height} > 0 and ${t.byteSize} > 0`),
		check('image_alt_check', optionalNotBlank(t.alt))
	]
);

/**
 * under D1's 2,000,000-byte ceiling on one row (https://developers.cloudflare.com/d1/platform/limits/)
 * by enough for the row's id and sqlite's record header beside the blob.
 */
export const IMAGE_BYTES_MAX = 1_900_000;

/**
 * an image's bytes, one row per image, in a table of their own so that a rebuild of `image` or of
 * anything else copies none of them. read and written only by ../images/bytes.ts, gated by
 * ../images/sole-bytes-owner.spec.ts.
 *
 * `image_id` is `NO ACTION`, like every domain key here (rule 2 at the top of this file).
 */
export const imageBytes = sqliteTable(
	'image_bytes',
	{
		imageId: text('image_id')
			.primaryKey()
			.references(() => image.id),
		bytes: blob('bytes', { mode: 'buffer' }).notNull()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check(
			'image_bytes_length_check',
			sql`length(${t.bytes}) between 1 and ${sql.raw(String(IMAGE_BYTES_MAX))}`
		)
	]
);

// ---------------------------------------------------------------------------
// the connector: Better Giving's one central Claude and ChatGPT connector, reaching this deployment
// on `/connector/v1` (src/routes/connector.v1.ts) with a key it was handed by the Allow screen. its
// own tables rather than a third `api_key` kind: a connector key is refused on every other surface
// by having no row any other surface reads, and the Allow screen, the code exchange and Disconnect
// are the only writers. a deployment never needs any of it to work.
// ---------------------------------------------------------------------------

/**
 * one connection from the central connector: the key it holds for this deployment, stored as its
 * hash. minted only when `/connector/v1/exchange` redeems a code the Allow screen issued, and listed
 * on Integrations with Disconnect, which revokes it at once.
 */
export const connectorKey = sqliteTable(
	'connector_key',
	{
		id: id(),
		/** the lowercase hex SHA-256 of the whole key string. */
		keyHash: text('key_hash').notNull(),
		/** the key's first 8 characters, `bgc_` and four more. */
		prefix: text('prefix').notNull(),
		/** the key's last 4 characters. */
		lastFour: text('last_four').notNull(),
		/** the staff member who pressed Allow, as better-auth names them. */
		allowedBy: text('allowed_by').notNull(),
		createdAt: createdAt(),
		/** the last time a request presented this key; null until one has. */
		lastUsedAt: at('last_used_at'),
		/**
		 * from this moment the key admits nothing: Disconnect, the connector letting it go, or the sweep
		 * once it has gone ninety days unused (`IDLE_KEY_REVOKE_MS` in ../connector/keys.ts).
		 */
		revokedAt: at('revoked_at'),
		/**
		 * who revoked it: `dashboard` for Disconnect, `connector` for the connector's own let-go and for
		 * the sweep revoking a key the connector has stopped using.
		 */
		revokedBy: text('revoked_by').$type<'dashboard' | 'connector'>()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		uniqueIndex('connector_key_key_hash_idx').on(t.keyHash),
		check(
			'connector_key_key_hash_check',
			sql`length(${t.keyHash}) = 64 and ${t.keyHash} not glob '*[^0-9a-f]*'`
		),
		check('connector_key_prefix_check', sql`${t.prefix} glob 'bgc_*' and length(${t.prefix}) = 8`),
		check('connector_key_last_four_check', sql`length(${t.lastFour}) = 4`),
		check('connector_key_allowed_by_not_blank_check', notBlank(t.allowedBy)),
		check(
			'connector_key_revoked_by_check',
			sql`(${t.revokedAt} is null and ${t.revokedBy} is null) or (${t.revokedAt} is not null and ${t.revokedBy} in ('dashboard', 'connector'))`
		)
	]
);

/**
 * a single-use code the Allow screen hands the connector through the browser, redeemed server to
 * server for a key. holds no key: the key is minted at redemption, so an Allow nobody finishes
 * leaves nothing that admits a request.
 */
export const connectorCode = sqliteTable(
	'connector_code',
	{
		id: id(),
		/** the lowercase hex SHA-256 of the code. */
		codeHash: text('code_hash').notNull(),
		allowedBy: text('allowed_by').notNull(),
		createdAt: createdAt(),
		/** past this the code redeems nothing. */
		expiresAt: at('expires_at').notNull(),
		/** set by the one redemption that took it. */
		usedAt: at('used_at')
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		uniqueIndex('connector_code_code_hash_idx').on(t.codeHash),
		check(
			'connector_code_code_hash_check',
			sql`length(${t.codeHash}) = 64 and ${t.codeHash} not glob '*[^0-9a-f]*'`
		),
		check('connector_code_allowed_by_not_blank_check', notBlank(t.allowedBy))
	]
);

/**
 * a single-use, short-lived link the connector hands the chat, opened on the operator's phone to
 * add one photo to one page. stored as its hash; the page it names is the only one it can touch.
 */
export const photoLink = sqliteTable(
	'photo_link',
	{
		id: id(),
		tokenHash: text('token_hash').notNull(),
		/**
		 * the page the photo goes on. `NO ACTION`, as every domain foreign key is (the cascade rule at
		 * the top of this file): `deleteNeverPublishedCampaign` in ../pages/queries.ts deletes a page's
		 * links in the batch that deletes the page.
		 */
		pageId: text('page_id')
			.notNull()
			.references(() => page.id),
		/**
		 * where the photo goes: `cover`, or the place of a photo beside it to replace, as
		 * `parseSlot` in ../connector/photos.ts reads it; null adds a new photo after the rest.
		 */
		slot: text('slot'),
		/**
		 * the connection that asked for it; its Disconnect ends the link too. `NO ACTION`:
		 * `sweepConnectorLeftovers` in ../connector/keys.ts deletes a swept key's links before the key.
		 */
		connectorKeyId: text('connector_key_id')
			.notNull()
			.references(() => connectorKey.id),
		createdAt: createdAt(),
		expiresAt: at('expires_at').notNull(),
		usedAt: at('used_at')
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		uniqueIndex('photo_link_token_hash_idx').on(t.tokenHash),
		// each foreign key's own index: a page's deletion, a key's revocation and the sweep each
		// find a parent's links by it.
		index('photo_link_page_id_idx').on(t.pageId),
		index('photo_link_connector_key_id_idx').on(t.connectorKeyId),
		check(
			'photo_link_token_hash_check',
			sql`length(${t.tokenHash}) = 64 and ${t.tokenHash} not glob '*[^0-9a-f]*'`
		)
	]
);

// ---------------------------------------------------------------------------
// supporter fundraisers: a member of the public raising money for this organisation on a page of
// their own. a supporter signs in by a link mailed to them and holds a session of their own; none of
// it is better-auth's, whose tables (./auth-schema.ts) are staff's alone.
// ---------------------------------------------------------------------------

/** a member of the public who has started a fundraiser, known by the address they sign in with. */
export const supporter = sqliteTable(
	'supporter',
	{
		id: id(),
		/**
		 * lowercase, so one address has one row. sqlite's `lower()` folds ASCII alone, so the check
		 * refuses an ASCII capital and the parse lowercases the rest.
		 */
		email: text('email').notNull(),
		name: text('name').notNull(),
		createdAt: createdAt(),
		/** the last time a sign-in link or a confirm link was opened; null until one has been. */
		lastSignInAt: at('last_sign_in_at')
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		uniqueIndex('supporter_email_idx').on(t.email),
		check('supporter_email_lowercase_check', sql`${t.email} = lower(${t.email})`),
		check('supporter_email_not_blank_check', notBlank(t.email)),
		check('supporter_name_not_blank_check', notBlank(t.name))
	]
);

export const SUPPORTER_PAGE_STATUSES = ['pending', 'live', 'ended'] as const;
export type SupporterPageStatus = (typeof SUPPORTER_PAGE_STATUSES)[number];

/**
 * one supporter's fundraiser. `pending` until the supporter opens the confirm link mailed to them,
 * `live` from then, and `ended` for good; hiding is staff's, beside the status and not one of them.
 *
 * **it owns one `form` row**, exactly as a campaign `page` does (see the header on `page`): `form_id`
 * is unique, the row is its donation settings, and a gift through it names that row in
 * `donation.form_id` and this page in `donation.supporter_page_id`. a `form` row is named by a
 * `page` or by a `supporter_page`, never both, and no constraint can say so across two tables:
 * the writer that inserts the pair is what keeps it.
 *
 * a page a gift names is never deleted, for the reason `page` gives.
 *
 * **its `slug` is never a campaign's `page.slug`**, though `/f/<slug>` and `/<slug>` do not shadow
 * each other. no index spans two tables, so four triggers hold it:
 * `supporter_page_slug_insert_guard` and `supporter_page_slug_update_guard` here,
 * `page_slug_insert_guard` and `page_slug_update_guard` on `page`, each a `RAISE(ABORT)` that fails
 * the batch with `SQLITE_CONSTRAINT_TRIGGER` (`addressTaken` in pages/queries.ts). drizzle-kit
 * neither emits nor tracks a trigger, and a table is dropped with its triggers: a rebuild of either
 * table recreates its two by hand. pages/fundraiser-addresses.db.spec.ts fails where one is missing.
 */
export const supporterPage = sqliteTable(
	'supporter_page',
	{
		id: id(),
		/** no `ON DELETE` action — see the `ON DELETE` note over `program`. */
		supporterId: text('supporter_id')
			.notNull()
			.references(() => supporter.id),
		/**
		 * unique among supporter pages and never a campaign's (the triggers above); the spelling, and
		 * what it may not shadow, are the parse's.
		 */
		slug: text('slug').notNull(),
		title: text('title').notNull(),
		story: text('story').notNull(),
		goalMinor: integer('goal_minor').notNull(),
		currency: text('currency').notNull(),
		/** the page's photo, an `image`, null for none; `org_profile.banner_image_id` is the precedent. */
		photoId: text('photo_id').references(() => image.id),
		formId: text('form_id')
			.notNull()
			.references(() => form.id),
		status: text('status').$type<SupporterPageStatus>().notNull(),
		/** when the confirm link took the page live; null while `pending`. */
		publishedAt: at('published_at'),
		/** when the page ended; set exactly while `ended`. */
		endedAt: at('ended_at'),
		/** when staff took the page down, null while it is up. */
		hiddenAt: at('hidden_at'),
		/** staff's reason for hiding it, for staff; null for none. */
		hiddenNote: text('hidden_note'),
		createdAt: createdAt(),
		updatedAt: updatedAt()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check('supporter_page_status_check', enumCheck(t.status, SUPPORTER_PAGE_STATUSES)),
		check('supporter_page_title_not_blank_check', notBlank(t.title)),
		check('supporter_page_story_not_blank_check', notBlank(t.story)),
		check('supporter_page_goal_minor_positive_check', sql`${t.goalMinor} > 0`),
		check('supporter_page_currency_check', currencyCheck(t.currency)),
		// `ended` takes either: a page may end before its confirm link was ever opened.
		check(
			'supporter_page_published_check',
			sql`(${t.status} <> 'pending' or ${t.publishedAt} is null) and (${t.status} <> 'live' or ${t.publishedAt} is not null)`
		),
		check('supporter_page_ended_check', sql`(${t.status} = 'ended') = (${t.endedAt} is not null)`),
		check('supporter_page_hidden_note_not_blank_check', optionalNotBlank(t.hiddenNote)),
		check(
			'supporter_page_hidden_note_hidden_check',
			sql`${t.hiddenNote} is null or ${t.hiddenAt} is not null`
		),
		uniqueIndex('supporter_page_slug_idx').on(t.slug),
		uniqueIndex('supporter_page_form_id_idx').on(t.formId),
		// one supporter's pages, newest first; also the index `supporter_id`'s foreign key is checked by.
		index('supporter_page_supporter_created_idx').on(t.supporterId, t.createdAt, t.id),
		// every page, newest first, for the admin list.
		index('supporter_page_created_idx').on(t.createdAt, t.id),
		// whether a page holds an image, asked by images/free.ts before the image goes, and the
		// index `photo_id`'s foreign key is checked by.
		index('supporter_page_photo_id_idx').on(t.photoId)
	]
);

export const SUPPORTER_LINK_PURPOSES = ['confirm', 'sign_in'] as const;
export type SupporterLinkPurpose = (typeof SUPPORTER_LINK_PURPOSES)[number];

/**
 * a single-use link mailed to a supporter, stored as its hash. a `confirm` link names the page that
 * opening it publishes; a `sign_in` link names none.
 */
export const supporterLink = sqliteTable(
	'supporter_link',
	{
		/** the lowercase hex SHA-256 of the token. */
		tokenHash: text('token_hash').primaryKey(),
		supporterId: text('supporter_id')
			.notNull()
			.references(() => supporter.id),
		purpose: text('purpose').$type<SupporterLinkPurpose>().notNull(),
		supporterPageId: text('supporter_page_id').references(() => supporterPage.id),
		/** past this the link admits nothing. */
		expiresAt: at('expires_at').notNull(),
		/** set by the one opening that took it. */
		usedAt: at('used_at'),
		createdAt: createdAt()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check(
			'supporter_link_token_hash_check',
			sql`length(${t.tokenHash}) = 64 and ${t.tokenHash} not glob '*[^0-9a-f]*'`
		),
		check('supporter_link_purpose_check', enumCheck(t.purpose, SUPPORTER_LINK_PURPOSES)),
		check(
			'supporter_link_page_check',
			sql`(${t.purpose} = 'confirm') = (${t.supporterPageId} is not null)`
		),
		// whether a supporter has a link left, asked by the sweep (`abandonedSupporter` in
		// supporters/sweep.ts), and the index `supporter_id`'s foreign key is checked by.
		index('supporter_link_supporter_id_idx').on(t.supporterId),
		// the index `supporter_page_id`'s foreign key is checked by, and the sweep's delete of a
		// pending page's links (supporters/sweep.ts) reads.
		index('supporter_link_supporter_page_id_idx').on(t.supporterPageId)
	]
);

/** a signed-in supporter's session, stored as the hash of its cookie value. */
export const supporterSession = sqliteTable(
	'supporter_session',
	{
		/** the lowercase hex SHA-256 of the cookie value. */
		tokenHash: text('token_hash').primaryKey(),
		supporterId: text('supporter_id')
			.notNull()
			.references(() => supporter.id),
		createdAt: createdAt(),
		expiresAt: at('expires_at').notNull()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check(
			'supporter_session_token_hash_check',
			sql`length(${t.tokenHash}) = 64 and ${t.tokenHash} not glob '*[^0-9a-f]*'`
		),
		// whether a supporter has a session left, asked by the sweep (`abandonedSupporter` in
		// supporters/sweep.ts), and the index `supporter_id`'s foreign key is checked by.
		index('supporter_session_supporter_id_idx').on(t.supporterId)
	]
);

// ---------------------------------------------------------------------------
// employer matching: the paperwork a donor files with their employer for a gift, and the stamps
// that follow it. nothing here says an employer matches.
// ---------------------------------------------------------------------------

/** 32 symbols of `FORM_ID_ALPHABET` at 5 bits each: 160 bits. */
const GIFT_MATCH_TOKEN_LENGTH = 32;

/** a fresh `gift_match.token`, as the column's default mints it. */
export function mintGiftMatchToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(GIFT_MATCH_TOKEN_LENGTH));
	let out = '';
	for (const b of bytes) out += FORM_ID_ALPHABET[b & 31];
	return out;
}

/**
 * one gift's employer match: the donor's own page for it at `/gift/{token}`, with no sign-in, and
 * the stamps of what has happened to the claim since. at most one row per donation, written by the
 * app; a gift recorded before migrations/0039 has none, since the row is written only in the batch that records the gift.
 *
 * status is the set of stamps, not a column: each `_at` is when, and each `_by` beside it is who,
 * as `'donor'`, `'system'` (the void of a refund or a lost dispute that left nothing of the gift),
 * or the staff member as better-auth names them —
 * `connector_key.allowed_by` is the precedent. no foreign key on a `_by`, since two of its values
 * are no user. the checks pair each stamp with its `_by` and refuse nothing else: matched before
 * filed is real (an employer's money can arrive first), and void against matched is the app's
 * rule.
 */
export const giftMatch = sqliteTable(
	'gift_match',
	{
		id: id(),
		/** `NO ACTION`, as every domain foreign key is (rule 2 at the top of this file). */
		donationId: text('donation_id')
			.notNull()
			.references(() => donation.id),
		/**
		 * the gift page's address, stored as minted rather than as a hash as `supporter_link` and
		 * `photo_link` store theirs: the pack, the reminder and staff rebuild `/gift/{token}` long
		 * after it was minted, and a hash cannot give the address back. it admits one gift's page and
		 * its "I've filed it" and employer writes, never a session.
		 */
		token: text('token').notNull().$defaultFn(mintGiftMatchToken),
		/** what the donor typed, never shown on a public page, a donor message or the connector. */
		employer: text('employer'),
		packSentAt: at('pack_sent_at'),
		packFailedAt: at('pack_failed_at'),
		/** when the one reminder falls due; the sweep reads `gift_match_reminder_due_idx`. */
		reminderDueAt: at('reminder_due_at'),
		/** the reminder's send-once claim, stamped before the send and cleared if the send fails. */
		remindedAt: at('reminded_at'),
		filedAt: at('filed_at'),
		filedBy: text('filed_by'),
		matchedAt: at('matched_at'),
		matchedBy: text('matched_by'),
		voidedAt: at('voided_at'),
		voidedBy: text('voided_by'),
		/** staff's or the system's reason, for staff; a donor sees only that the claim is closed. */
		voidReason: text('void_reason'),
		createdAt: createdAt(),
		/**
		 * how many sends of the pack failed. the sweep stops trying at `PACK_TRIES` in
		 * $lib/server/matching/pack.ts, and a failure no retry can mend sets it there at once.
		 */
		packTries: integer('pack_tries').notNull().default(0)
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		// also the index `donation_id`'s foreign key is checked by.
		uniqueIndex('gift_match_donation_id_idx').on(t.donationId),
		uniqueIndex('gift_match_token_idx').on(t.token),
		check(
			'gift_match_token_check',
			sql`length(${t.token}) = ${sql.raw(String(GIFT_MATCH_TOKEN_LENGTH))} and ${t.token} not glob '*[^${sql.raw(FORM_ID_ALPHABET)}]*'`
		),
		check('gift_match_employer_not_blank_check', optionalNotBlank(t.employer)),
		check('gift_match_employer_length_check', sql`length(${t.employer}) <= 200`),
		check('gift_match_filed_by_check', sql`(${t.filedAt} is null) = (${t.filedBy} is null)`),
		check('gift_match_filed_by_not_blank_check', optionalNotBlank(t.filedBy)),
		check('gift_match_matched_by_check', sql`(${t.matchedAt} is null) = (${t.matchedBy} is null)`),
		check('gift_match_matched_by_not_blank_check', optionalNotBlank(t.matchedBy)),
		check('gift_match_voided_by_check', sql`(${t.voidedAt} is null) = (${t.voidedBy} is null)`),
		check('gift_match_voided_by_not_blank_check', optionalNotBlank(t.voidedBy)),
		check('gift_match_void_reason_check', sql`(${t.voidedAt} is null) = (${t.voidReason} is null)`),
		check('gift_match_void_reason_not_blank_check', optionalNotBlank(t.voidReason)),
		check('gift_match_pack_tries_check', sql`${t.packTries} >= 0`),
		// the reminder sweep: only the rows still owed one, by when it falls due. the sweep's
		// `reminder_due_at <= ?` implies the `is not null` term, so the planner can take it.
		index('gift_match_reminder_due_idx')
			.on(t.reminderDueAt)
			.where(
				sql`${t.reminderDueAt} is not null and ${t.remindedAt} is null and ${t.filedAt} is null and ${t.matchedAt} is null and ${t.voidedAt} is null`
			)
	]
);

export type GiftMatch = typeof giftMatch.$inferSelect;
export type NewGiftMatch = typeof giftMatch.$inferInsert;

/**
 * where a donor sends a stock or IRA (QCD) gift: the organisation's own transfer details, one row
 * per `PLEDGE_METHODS` member. configuration held as rows rather than environment variables — the
 * deployer saves these on /admin/payments — and not one of AGENTS.md -> Secrets' carve-outs, which
 * are secrets: none of these is one, since every one is printed to any donor who picks the rail.
 *
 * a rail turned off keeps its details, so turning it back on asks for nothing again. what the row
 * refuses is a rail turned on with a detail missing, and a detail stated on the other rail's row.
 * no row is the same answer as a row turned off. ../payments/pledge-rails.ts is every read and write.
 */
export const pledgeRail = sqliteTable(
	'pledge_rail',
	{
		/** the rail, not a uuidv7: at most one row per member, and the check below keeps it so. */
		id: text('id').$type<PledgeMethod>().primaryKey(),
		enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
		/** stock: the brokerage holding the organisation's account. */
		brokerageName: text('brokerage_name'),
		/** stock: the brokerage's DTC participant number, as the deployer typed it. */
		dtcNumber: text('dtc_number'),
		/** stock: the organisation's account at that brokerage. */
		accountNumber: text('account_number'),
		/** stock: the name that account is held in. */
		accountName: text('account_name'),
		/** IRA (QCD): who the custodian's check is made out to. */
		payeeName: text('payee_name'),
		/** IRA (QCD): where the custodian mails it, lines as typed. */
		mailingAddress: text('mailing_address'),
		createdAt: createdAt(),
		updatedAt: updatedAt()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check('pledge_rail_id_check', enumCheck(t.id, PLEDGE_METHODS)),
		check('pledge_rail_enabled_bool_check', boolCheck(t.enabled)),
		check('pledge_rail_brokerage_name_not_blank_check', optionalNotBlank(t.brokerageName)),
		check('pledge_rail_dtc_number_not_blank_check', optionalNotBlank(t.dtcNumber)),
		check('pledge_rail_account_number_not_blank_check', optionalNotBlank(t.accountNumber)),
		check('pledge_rail_account_name_not_blank_check', optionalNotBlank(t.accountName)),
		check('pledge_rail_payee_name_not_blank_check', optionalNotBlank(t.payeeName)),
		check('pledge_rail_mailing_address_not_blank_check', optionalNotBlank(t.mailingAddress)),
		// a detail is its own rail's: the IRA row printing a DTC number sends shares nowhere.
		check(
			'pledge_rail_stock_details_check',
			sql`${t.id} = 'stock' or (${t.brokerageName} is null and ${t.dtcNumber} is null and ${t.accountNumber} is null and ${t.accountName} is null)`
		),
		check(
			'pledge_rail_ira_qcd_details_check',
			sql`${t.id} = 'ira_qcd' or (${t.payeeName} is null and ${t.mailingAddress} is null)`
		),
		/**
		 * on means every detail a donor is shown is there. not-blank is the checks above, so non-null
		 * is all this has to say; a rail off may hold any of them, which is what Disable keeping them
		 * needs.
		 */
		check(
			'pledge_rail_enabled_complete_check',
			sql`${t.enabled} = 0 or (${t.id} = 'stock' and ${t.brokerageName} is not null and ${t.dtcNumber} is not null and ${t.accountNumber} is not null and ${t.accountName} is not null) or (${t.id} = 'ira_qcd' and ${t.payeeName} is not null and ${t.mailingAddress} is not null)`
		)
	]
);

export type PledgeRail = typeof pledgeRail.$inferSelect;
export type NewPledgeRail = typeof pledgeRail.$inferInsert;

/**
 * a stock or IRA (QCD) gift a donor has pledged, from the moment the pending screen shows them where
 * to send it.
 *
 * **a pledge is not a `donation` until staff mark it received.** a stock pledge has no dollar value
 * before then — the donor states shares, and no price is fetched — and `donation.total_minor` is
 * NOT NULL and `> 0`, which only a rebuild of `donation` could loosen. so nothing is written to
 * `donation`, `line_item`, `payment` or the books at pledge time, and no read of any of them can
 * count, list or total a pledge by mistake. Mark received is the one write of the gift, whole, in
 * one `batch()` — donation, line, a `succeeded` `manual` payment at the value and date staff
 * entered, its entry through the in-hand path (`receivedInHandEntry` in ../donations/entries.ts) —
 * and stamps `donation_id` here in the same batch. a pledge with `donation_id` set has been
 * received; one without is waiting.
 *
 * what the donor said on the form about the gift — the cause, the note and whether it is public, the
 * dedication, where it came from — waits here in the columns `donation` names the same way, and
 * Mark received copies them across, all but `supporter_page_id`: the gift's page is read again as
 * of the day staff entered (../donations/receive-pledge.ts). the checks that hold those columns
 * together on `donation` are repeated here, so a pledge cannot hold a pair `donation` would refuse
 * at the moment it arrives.
 *
 * one-time only: no `recurring_id`, since no commitment is ever opened on either rail.
 */
export const pledge = sqliteTable(
	'pledge',
	{
		id: id(),
		method: text('method').$type<PledgeMethod>().notNull(),
		/** the donor, resolved at pledge time the way the form files every gift (../donations/donor.ts). */
		contactId: text('contact_id')
			.notNull()
			.references(() => contact.id),
		/**
		 * the form's currency when the pledge was made, and `amount_minor`'s. the gift Mark received
		 * records is in `FORM_CURRENCY` (../donations/receive-pledge.ts), which never reads this.
		 */
		currency: text('currency').notNull(),
		/**
		 * what the donor quotes to their broker or custodian, and what staff match an arrival by:
		 * `CFCP-AAPL-7Q2D`. uppercase, so a reference read back over the phone is one spelling, and
		 * unique on `pledge_reference_idx`; minting it is the caller's, and a collision is its retry.
		 */
		reference: text('reference').notNull(),
		/** stock: the ticker, uppercase. null on an IRA pledge. */
		ticker: text('ticker'),
		/**
		 * stock: how many shares, in millionths — `50` shares is `50000000`. an integer, for the reason
		 * money is one (the header's `money`), at the six decimal places a fractional share is quoted
		 * to. null on an IRA pledge.
		 */
		sharesMillionths: integer('shares_millionths'),
		/** IRA (QCD): the custodian the donor named. null on a stock pledge. */
		custodian: text('custodian'),
		/**
		 * IRA (QCD): what the donor said they would give, in minor units. never money: the books hold
		 * the value staff enter at Mark received, which is what the check that arrives says. null on a
		 * stock pledge, which has no dollar value until then.
		 */
		amountMinor: integer('amount_minor'),
		/**
		 * when the donor pressed "I've contacted my broker" or "I've asked my custodian". null while
		 * the donor has only been shown the instructions. a stamp rather than a flag, set by a guarded
		 * update before the organisation's message is sent, so a second press tells nobody twice
		 * (`markPledgeTold` in ../donations/pledges.ts).
		 */
		toldAt: at('told_at'),
		/** the gift this pledge became at Mark received, and null while it is waiting. */
		donationId: text('donation_id').references(() => donation.id),
		/** required, since the told press finds a pledge under its form (../donations/pledges.ts). */
		formId: text('form_id')
			.notNull()
			.references(() => form.id),
		origin: text('origin'),
		programId: text('program_id').references(() => program.id),
		supporterPageId: text('supporter_page_id').references(() => supporterPage.id),
		note: text('note'),
		notePublic: integer('note_public', { mode: 'boolean' }).notNull().default(false),
		noteAnonymous: integer('note_anonymous', { mode: 'boolean' }).notNull().default(false),
		noteShownName: text('note_shown_name'),
		tributeKind: text('tribute_kind'),
		tributeHonoree: text('tribute_honoree'),
		tributeNotifyName: text('tribute_notify_name'),
		tributeNotifyEmail: text('tribute_notify_email'),
		createdAt: createdAt()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check('pledge_method_check', enumCheck(t.method, PLEDGE_METHODS)),
		check('pledge_currency_check', currencyCheck(t.currency)),
		check('pledge_reference_not_blank_check', notBlank(t.reference)),
		check('pledge_reference_uppercase_check', sql`${t.reference} = upper(${t.reference})`),
		check('pledge_ticker_not_blank_check', optionalNotBlank(t.ticker)),
		check('pledge_ticker_uppercase_check', sql`${t.ticker} = upper(${t.ticker})`),
		check('pledge_custodian_not_blank_check', optionalNotBlank(t.custodian)),
		check('pledge_shares_millionths_positive_check', sql`${t.sharesMillionths} > 0`),
		check('pledge_amount_minor_positive_check', sql`${t.amountMinor} > 0`),
		/**
		 * what each rail pledges, and only that: shares of a ticker, or an amount from a custodian.
		 * an equality per rail rather than `or`-ed cases, the shape `form_program_pinned_check` uses,
		 * refuses a pledge missing its own rail's figures; the two `_has_no_` checks refuse the other
		 * rail's, so a stock pledge carrying a dollar figure is refused as firmly as one missing its
		 * ticker.
		 */
		check(
			'pledge_stock_check',
			sql`(${t.method} = 'stock') = (${t.ticker} is not null and ${t.sharesMillionths} is not null)`
		),
		check(
			'pledge_stock_has_no_amount_check',
			sql`${t.method} <> 'stock' or (${t.amountMinor} is null and ${t.custodian} is null)`
		),
		check(
			'pledge_ira_qcd_check',
			sql`(${t.method} = 'ira_qcd') = (${t.custodian} is not null and ${t.amountMinor} is not null)`
		),
		check(
			'pledge_ira_qcd_has_no_shares_check',
			sql`${t.method} <> 'ira_qcd' or (${t.ticker} is null and ${t.sharesMillionths} is null)`
		),
		check('pledge_origin_not_blank_check', optionalNotBlank(t.origin)),
		check('pledge_note_not_blank_check', optionalNotBlank(t.note)),
		check('pledge_note_public_bool_check', boolCheck(t.notePublic)),
		check('pledge_note_anonymous_bool_check', boolCheck(t.noteAnonymous)),
		// `donation`'s note pairs, word for word: `donation_note_anonymous_public_check` and the two
		// shown-name checks beside it.
		check('pledge_note_anonymous_public_check', sql`${t.noteAnonymous} = 0 or ${t.notePublic} = 1`),
		check('pledge_note_shown_name_not_blank_check', optionalNotBlank(t.noteShownName)),
		check(
			'pledge_note_shown_name_public_check',
			sql`(${t.notePublic} = 1) = (${t.noteShownName} is not null)`
		),
		check(
			'pledge_note_shown_name_anonymous_check',
			sql`${t.noteAnonymous} = 0 or ${t.noteShownName} = 'Anonymous'`
		),
		// the pairs `Tribute` in ../donations/quote-input.ts holds on the way in, which `donation`
		// cannot check without a rebuild and this table can at birth. the kind's vocabulary stays the
		// parse boundary's, as it is on `donation.tribute_kind`.
		check('pledge_tribute_check', sql`(${t.tributeKind} is null) = (${t.tributeHonoree} is null)`),
		check(
			'pledge_tribute_notify_check',
			sql`(${t.tributeNotifyName} is null) = (${t.tributeNotifyEmail} is null) and (${t.tributeNotifyName} is null or ${t.tributeKind} is not null)`
		),
		uniqueIndex('pledge_reference_idx').on(t.reference),
		// a gift is at most one pledge's; also the index `donation_id`'s foreign key is checked by, and
		// the one the waiting read's `donation_id is null` walks.
		uniqueIndex('pledge_donation_id_idx').on(t.donationId)
	]
);

export type Pledge = typeof pledge.$inferSelect;
export type NewPledge = typeof pledge.$inferInsert;

export const TICKER_KINDS = ['company', 'fund'] as const;
export type TickerKind = (typeof TICKER_KINDS)[number];

/**
 * every ticker a donor can pick on the stock step, from the SEC's public lists: a company or ETF
 * from company_tickers_exchange.json, a mutual fund class from company_tickers_mf.json. fetched
 * by the process itself (../donations/ticker-refresh.ts) and never shipped in a migration or a
 * seed (the header of migrations/0043_stock_tickers.sql), never typed by anyone, and searched here
 * so a donor never reaches sec.gov.
 *
 * the list is only ever changed by `replaceTickers` in ../donations/tickers.ts, in one `batch()`;
 * that file is every read and write. it inserts new symbols, updates changed ones and deletes the
 * ones the SEC dropped, and leaves a row it finds unchanged alone. `ticker_name`, an FTS5 table the
 * migration creates beside this one and drizzle cannot declare, holds each company's name for the
 * word-prefix search and is kept in step in the same batch.
 */
export const ticker = sqliteTable(
	'ticker',
	{
		/** uppercase, class shares in the SEC's dash form: `BRK-B`. */
		symbol: text('symbol').primaryKey(),
		/** the company's name as the SEC writes it. null on a fund: the SEC's fund list has no names. */
		name: text('name'),
		/** the listing exchange, null where the SEC states none and on every fund. */
		exchange: text('exchange'),
		kind: text('kind').$type<TickerKind>().notNull(),
		/** when this row was last inserted or changed; a row `replaceTickers` finds unchanged keeps its stamp. */
		replacedAt: at('replaced_at').notNull()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check('ticker_kind_check', enumCheck(t.kind, TICKER_KINDS)),
		check('ticker_symbol_not_blank_check', notBlank(t.symbol)),
		check('ticker_symbol_uppercase_check', sql`${t.symbol} = upper(${t.symbol})`),
		check('ticker_name_not_blank_check', optionalNotBlank(t.name)),
		check('ticker_exchange_not_blank_check', optionalNotBlank(t.exchange)),
		check('ticker_fund_has_no_name_check', sql`${t.kind} <> 'fund' or ${t.name} is null`)
	]
);

export type Ticker = typeof ticker.$inferSelect;
export type NewTicker = typeof ticker.$inferInsert;

/**
 * the one delayed doorbell each background job group keeps: when the process is next to run that
 * group (../background/doorbell.ts). a row is the durable queue the in-process transport arms its
 * timer from (../background/in-process.ts), so a restart loses no ring. at most one row per group,
 * and the earlier time wins where two runs finishing together both claim it.
 *
 * the group names are `JOB_GROUPS` in ../background/doorbell.ts and are not constrained here, since
 * a row is only a hint: the owed rows themselves are the truth, and every sender claims its rows by
 * lease.
 */
export const jobDoorbell = sqliteTable('job_doorbell', {
	jobGroup: text('job_group').primaryKey(),
	ringsAt: at('rings_at').notNull()
});

/**
 * how far a hosted site's pull has applied its fiscal sponsor's event feed: the sponsor
 * numbers each site's events in commit order, and `seq` is the last one applied through.
 *
 * exactly one row, ever, and the check below is what makes that true rather than a habit —
 * `quickbooks_connection` is the precedent. one site, one sponsor, one feed.
 *
 * no seeded row: the pull writes it with an upsert the first time it applies anything, and a
 * reader takes an absent row as 0, where the sponsor's feed starts.
 */
export const sponsorEventCursor = sqliteTable(
	'sponsor_event_cursor',
	{
		// not a uuidv7 and deliberately not `$defaultFn`: the row is a singleton, and the check
		// below is what keeps it one.
		id: text('id').primaryKey(),
		seq: integer('seq').notNull().default(0),
		updatedAt: updatedAt()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check('sponsor_event_cursor_id_check', sql`${t.id} = 'sponsor'`),
		check('sponsor_event_cursor_seq_check', sql`${t.seq} >= 0`)
	]
);

export type SponsorEventCursor = typeof sponsorEventCursor.$inferSelect;
export type NewSponsorEventCursor = typeof sponsorEventCursor.$inferInsert;

/**
 * how many times this site's member list has changed: the `version` the member list is sent to the
 * fiscal sponsor under, which keeps the highest it has seen and ignores an older or equal one
 * (../sponsor/members-send.ts).
 *
 * exactly one row, ever, by the check below, as `sponsor_event_cursor`. no seeded row: the first
 * change writes it with an upsert, and the change that writes it is `1`. it rises in the same
 * `batch()` as every write to the list (../sponsor/members-changed.ts), with or without a sponsor
 * key, so a key added later still sends a version above any the sponsor holds. an invitation
 * running out is no write: the daily sweep counts it, on a site with a key.
 */
export const memberList = sqliteTable(
	'member_list',
	{
		id: text('id').primaryKey(),
		version: integer('version').notNull(),
		updatedAt: updatedAt()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check('member_list_id_check', sql`${t.id} = 'members'`),
		check('member_list_version_check', sql`${t.version} >= 1`)
	]
);

export type MemberList = typeof memberList.$inferSelect;

/** One counter per site. Acknowledging a send never resets it. */
export const notificationAddressVersion = sqliteTable(
	'notification_address_version',
	{
		id: text('id').primaryKey(),
		version: integer('version').notNull(),
		updatedAt: updatedAt()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check('notification_address_version_id_check', sql`${t.id} = 'default'`),
		check('notification_address_version_version_check', sql`${t.version} >= 1`)
	]
);

/** One pending value, including a clear (null). A claim reads the version and value together. */
export const notificationAddressOutbox = sqliteTable(
	'notification_address_outbox',
	{
		id: text('id').primaryKey(),
		version: integer('version').notNull(),
		email: text('email'),
		status: text('status').$type<'pending'>().notNull().default('pending'),
		attempts: integer('attempts').notNull().default(0),
		nextAttemptAt: at('next_attempt_at').notNull(),
		leasedUntil: at('leased_until'),
		/** Only a local reason, since a remote error can contain the address. */
		lastError: text('last_error'),
		updatedAt: updatedAt()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check('notification_address_outbox_id_check', sql`${t.id} = 'default'`),
		check('notification_address_outbox_version_check', sql`${t.version} >= 1`),
		check('notification_address_outbox_status_check', enumCheck(t.status, ['pending'])),
		check('notification_address_outbox_attempts_check', sql`${t.attempts} >= 0`),
		check('notification_address_outbox_last_error_not_blank_check', optionalNotBlank(t.lastError))
	]
);

export const MEMBER_SNAPSHOT_STATUSES = ['pending'] as const;

/**
 * the member list owed to the fiscal sponsor: at most one row, written or replaced by each change in
 * the `batch()` that makes it and deleted by the send that carried it (../sponsor/members-send.ts).
 * no row, no snapshot owed; a site with no sponsor key writes none and sends none.
 *
 * the row names no list: the send reads the members and invitations as they stand, and the
 * `version` it sends is `member_list.version` at that read. `version` here is the one the row was
 * last written at, so the send deletes the row only while it is still the one it took
 * (../outbox/lease.ts: a replacement gives the lease back, and a landing writes nothing without it).
 *
 * `status` has the one value a lease reads, and `next_attempt_at` and `leased_until` are
 * `zapier_delivery`'s. a row the sponsor refused (a bad key or a bad body) waits a day, for the next
 * change or the daily sweep, and never loops.
 */
export const memberSnapshotOutbox = sqliteTable(
	'member_snapshot_outbox',
	{
		id: text('id').primaryKey(),
		version: integer('version').notNull(),
		status: text('status').$type<'pending'>().notNull().default('pending'),
		attempts: integer('attempts').notNull().default(0),
		nextAttemptAt: at('next_attempt_at').notNull(),
		leasedUntil: at('leased_until'),
		/** the last failure: the sponsor's refusal, or what the transport said. */
		lastError: text('last_error'),
		updatedAt: updatedAt()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check('member_snapshot_outbox_id_check', sql`${t.id} = 'members'`),
		check('member_snapshot_outbox_version_check', sql`${t.version} >= 1`),
		check('member_snapshot_outbox_status_check', enumCheck(t.status, MEMBER_SNAPSHOT_STATUSES)),
		check('member_snapshot_outbox_attempts_check', sql`${t.attempts} >= 0`),
		check('member_snapshot_outbox_last_error_not_blank_check', optionalNotBlank(t.lastError))
	]
);

export type MemberSnapshotOutbox = typeof memberSnapshotOutbox.$inferSelect;

/**
 * the stored copy of a hosted site's fiscal sponsor's readiness body: forms are served from it, so a
 * page view never calls the sponsor.
 *
 * exactly one row, ever, by the check below, as `sponsor_event_cursor`. no seeded row: no row means
 * no sponsor.
 */
export const sponsorReadiness = sqliteTable(
	'sponsor_readiness',
	{
		// not a uuidv7 and deliberately not `$defaultFn`: the row is a singleton, and the check
		// below is what keeps it one.
		id: text('id').primaryKey(),
		/**
		 * the body's revision, which rises with every change the sponsor makes. a body whose revision
		 * is not above this one is not newer, and the writer's upsert, not this column, keeps it out.
		 */
		revision: integer('revision').notNull(),
		/**
		 * the body's `sponsor` object as received: `legal_name`, `ein`, `address`,
		 * `deductibility_statement`, `terms_url`, `privacy_url` — the donee forms, match paperwork and
		 * the contribution row name.
		 */
		sponsor: text('sponsor').notNull(),
		/** the body's `contribution` object, `{ options, starts_at }`; null where the body states none. */
		contribution: text('contribution'),
		updatedAt: updatedAt(),
		// append new columns below this line — see rule 1 at the top of this file.
		/**
		 * the body's `clients` list as received: `{ name, publishable_key, sdk_url? }` each, the browser
		 * halves a form starts from its config. null where the body states no list. which entries a form
		 * can start on is judged when read (`sponsorStanding` in ../sponsor/readiness.ts).
		 */
		clients: text('clients'),
		/**
		 * the body's `rails` object as received: `{ [method]: { state, offered } }`. null where the body
		 * states no object. judged when read, like `clients`.
		 */
		rails: text('rails'),
		/**
		 * the body's `intervals` object as received: `{ [method]: ('monthly' | 'yearly' | 'weekly')[] }`,
		 * the cadences each way to give takes. null where the body states no object. judged when read.
		 */
		intervals: text('intervals'),
		/**
		 * the body's `fee_rules` object as received: `{ [method]: { percent, fixed_minor, cap_minor?,
		 * round_up_minor? } }`, what the sponsor charges on each way to give. null where the body states
		 * no object. judged when read.
		 */
		feeRules: text('fee_rules'),
		/**
		 * the body's `coins` list as received: `{ coin, ticker, name, network, memo_required, logo?,
		 * popular?, stablecoin? }` each, what a crypto gift may be sent in. null where the body states no
		 * list. judged when read.
		 */
		coins: text('coins')
	},
	(t) => [
		check('sponsor_readiness_id_check', sql`${t.id} = 'sponsor'`),
		check('sponsor_readiness_revision_check', sql`${t.revision} >= 0`),
		check('sponsor_readiness_sponsor_object_check', jsonObject(t.sponsor)),
		check(
			'sponsor_readiness_contribution_object_check',
			sql`${t.contribution} is null or (${jsonObject(t.contribution)})`
		),
		check(
			'sponsor_readiness_clients_array_check',
			sql`${t.clients} is null or (${jsonArray(t.clients)})`
		),
		check(
			'sponsor_readiness_rails_object_check',
			sql`${t.rails} is null or (${jsonObject(t.rails)})`
		),
		check(
			'sponsor_readiness_intervals_object_check',
			sql`${t.intervals} is null or (${jsonObject(t.intervals)})`
		),
		check(
			'sponsor_readiness_fee_rules_object_check',
			sql`${t.feeRules} is null or (${jsonObject(t.feeRules)})`
		),
		check('sponsor_readiness_coins_array_check', sql`${t.coins} is null or (${jsonArray(t.coins)})`)
	]
);

export type SponsorReadiness = typeof sponsorReadiness.$inferSelect;
export type NewSponsorReadiness = typeof sponsorReadiness.$inferInsert;

/**
 * which payment methods and which cadences a hosted site's operator lets donors pick, for every
 * form on the deployment at once — the Save on /admin/payments.
 *
 * exactly one row, ever, by the id check below, as `sponsor_readiness`. no row narrows nothing:
 * donors get every way to give and every cadence the sponsor offers. each list holds strings from
 * `HOSTED_PAYMENT_METHODS` and `HOSTED_FREQUENCIES` in ../../payments/hosted-payments-form.ts, and
 * the database checks only that each is a non-empty JSON array: the vocabulary is judged when read,
 * so a member the code stops knowing reads as absent rather than failing the row.
 * ../payments/giving-choice.ts is every read and write.
 */
export const givingChoice = sqliteTable(
	'giving_choice',
	{
		// not a uuidv7 and deliberately not `$defaultFn`: the row is a singleton, and the check
		// below is what keeps it one.
		id: text('id').primaryKey(),
		/** the payment methods donors may pick, a JSON array of strings. */
		paymentMethods: text('payment_methods').notNull(),
		/** the cadences donors may pick, a JSON array of strings. */
		frequencies: text('frequencies').notNull(),
		updatedAt: updatedAt()
		// append new columns below this line — see rule 1 at the top of this file.
	},
	(t) => [
		check('giving_choice_id_check', sql`${t.id} = 'giving_choice'`),
		check(
			'giving_choice_payment_methods_array_check',
			sql`${jsonArray(t.paymentMethods)} and json_array_length(${t.paymentMethods}) >= 1`
		),
		check(
			'giving_choice_frequencies_array_check',
			sql`${jsonArray(t.frequencies)} and json_array_length(${t.frequencies}) >= 1`
		)
	]
);

export type Supporter = typeof supporter.$inferSelect;
export type NewSupporter = typeof supporter.$inferInsert;
export type SupporterPage = typeof supporterPage.$inferSelect;
export type NewSupporterPage = typeof supporterPage.$inferInsert;
export type SupporterLink = typeof supporterLink.$inferSelect;
export type NewSupporterLink = typeof supporterLink.$inferInsert;
export type SupporterSession = typeof supporterSession.$inferSelect;
export type NewSupporterSession = typeof supporterSession.$inferInsert;

export type ConnectorKey = typeof connectorKey.$inferSelect;
export type ConnectorCode = typeof connectorCode.$inferSelect;
export type PhotoLink = typeof photoLink.$inferSelect;

export type Contact = typeof contact.$inferSelect;
export type NewContact = typeof contact.$inferInsert;
export type Account = typeof account.$inferSelect;
export type NewAccount = typeof account.$inferInsert;
export type EntryGroup = typeof entryGroup.$inferSelect;
export type NewEntryGroup = typeof entryGroup.$inferInsert;
export type LedgerEntry = typeof ledgerEntry.$inferSelect;
export type NewLedgerEntry = typeof ledgerEntry.$inferInsert;
export type Program = typeof program.$inferSelect;
export type NewProgram = typeof program.$inferInsert;
export type Form = typeof form.$inferSelect;
export type NewForm = typeof form.$inferInsert;
export type Donation = typeof donation.$inferSelect;
export type NewDonation = typeof donation.$inferInsert;
export type LineItem = typeof lineItem.$inferSelect;
export type NewLineItem = typeof lineItem.$inferInsert;
export type Payment = typeof payment.$inferSelect;
export type NewPayment = typeof payment.$inferInsert;
export type RecurringPlan = typeof recurringPlan.$inferSelect;
export type NewRecurringPlan = typeof recurringPlan.$inferInsert;
export type OrgProfile = typeof orgProfile.$inferSelect;
export type NewOrgProfile = typeof orgProfile.$inferInsert;
export type Site = typeof site.$inferSelect;
export type NewSite = typeof site.$inferInsert;
export type QuickbooksConnection = typeof quickbooksConnection.$inferSelect;
export type NewQuickbooksConnection = typeof quickbooksConnection.$inferInsert;
export type QuickbooksSync = typeof quickbooksSync.$inferSelect;
export type NewQuickbooksSync = typeof quickbooksSync.$inferInsert;
export type ApiKey = typeof apiKey.$inferSelect;
export type NewApiKey = typeof apiKey.$inferInsert;
export type ZapierSubscription = typeof zapierSubscription.$inferSelect;
export type NewZapierSubscription = typeof zapierSubscription.$inferInsert;
export type ZapierDelivery = typeof zapierDelivery.$inferSelect;
export type NewZapierDelivery = typeof zapierDelivery.$inferInsert;
export type WebhookDestination = typeof webhookDestination.$inferSelect;
export type NewWebhookDestination = typeof webhookDestination.$inferInsert;
export type WebhookDelivery = typeof webhookDelivery.$inferSelect;
export type NewWebhookDelivery = typeof webhookDelivery.$inferInsert;
export type Page = typeof page.$inferSelect;
export type NewPage = typeof page.$inferInsert;
export type Image = typeof image.$inferSelect;
export type NewImage = typeof image.$inferInsert;

// tables better-auth owns, kept in their own file because their columns are dictated
// by better-auth's core schema rather than by the domain. re-exported here — not
// added to drizzle.config.ts — so that this module stays the single entry point both
// `drizzle-kit generate` and `./client.ts` read, and `Db` keeps covering every table.
// ./auth-schema.ts imports nothing from this file, so the re-export is not a cycle.
export * from './auth-schema';
