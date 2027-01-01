import { and, asc, desc, eq, inArray, isNotNull, isNull, notExists, or, sql } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import { FORM_CURRENCY } from '../../forms/amounts';
import { postableId } from '../db/accounts';
import type { Db } from '../db/client';
import { isNamedProgram } from '../programs/queries';
import { cutBatch, type KeysetCursor, keysetCursorText, past } from '../db/keyset-cursor';
import { form, type Form, mintFormId, page, program, supporterPage } from '../db/schema';
import type { Page as PageDocument } from '../../page/catalog';
import { hasEnded, stateAt } from '../../page/ended';
import { readContent } from '../pages/document';
import { takesGifts } from '../supporters/gifts';
import type { PageState, PageType } from '../../page/keys';
import type { EditableFormStatus } from '../../forms/statuses';
import type { GivingChoice } from '../../forms/giving-choice';
import { benefitOf } from '../../forms/benefit';
import type {
	FormRecord,
	ParsedForm,
	ParsedFormGiving,
	ParsedFormName,
	ParsedFormOrigins,
	ParsedFormProgram,
	ParsedFormSettings
} from './form-input';
import {
	decodeAllowedOrigins,
	decodeAmountLabels,
	decodeGivingChoice,
	decodeSuggestedAmounts,
	encodeAllowedOrigins,
	encodeAmountLabels,
	encodeGivingChoice,
	encodeSuggestedAmounts
} from './form-json';

export { mintFormId };

// every read and write of `form`, and every write without exception — the same boundary
// `../org/queries.ts` and `../ledger/posting.ts` draw, and it is what makes "all the writes are
// here" true rather than aspirational.
//
// other modules read the table object too, and three of those reads are worth naming
// rather than papering over. `findTarget` in `../donations/settle.ts` joins `form` for the form's
// name in the same query that already joins `contact` the same way: what it buys is a name for a
// message the settlement path sends, and routing it through here would cost a second round trip on
// the money path, per settled gift, to preserve a sentence. `readRaisedThroughForm` in
// `../ledger/queries.ts` reads `form.currency` in the query that sums the form's gifts, because the
// sum is taken in that currency and is null for a form no row carries, and `readGiftsThroughForms`
// beside it reads the same column for the same sum over several forms. a read of a column that has
// no decoding and no archived-row rule to keep is the shape that may do that. anything needing this table's JSON
// columns, its `status` filter, or a write may not — `readForm`, `readForms` and
// `readPublishedForms` below are where the decisions about those live, and a caller that
// reimplements one has reimplemented the rules with it.
//
// ---------------------------------------------------------------------------
// execute, or return statements — the rule for every write added below.
//
// a single-row write that must land on its own may execute itself, which is what `createForm`,
// the group writes and `archiveForm` below do. a write that must land atomically with a row in
// another table may not: it would split into a row-building half and a statement-building half
// and splice the statement into the one `batch()` that owns the whole write, as
// `../contacts/queries.ts` does. `Db` has no `transaction` (../db/client.ts),
// so a single `batch()` is the only atomic unit there is.
//
// the one statement half is `ownedFormInsert`: a page's settings row, which lands in the same
// `batch()` as the page naming it. every other write below is one row of `form` from a staff
// screen, with nothing it could need to be atomic with.
// ---------------------------------------------------------------------------

/**
 * a form as everything outside this module sees it.
 *
 * one of the JSON columns is decoded and the others are not selected, and the list is narrow:
 * `suggested_amounts`, its labels, the bounds and the form's own ways to give are read on the screen
 * that edits one form, which is what `FormRecord` (./form-input.ts) is for. selecting the whole row
 * instead would hand `copy` out as a raw JSON `string` — this folder owns no decode for it — and make
 * "a raw JSON string never reaches a route or a component" (./form-json.ts) false at this boundary,
 * with only the route's projection between it and a browser.
 *
 * derived from `Form` rather than written out, so a column that is renamed or retyped is a
 * compile error here rather than a key that silently stops arriving.
 */
export type FormListRow = Pick<Form, 'id' | 'name' | 'status'> & {
	allowedOrigins: string[];
};

/**
 * the columns above, as drizzle needs them named.
 *
 * spelled out beside the type it must agree with, and `satisfies` is what ties them together:
 * a column added to one and not the other stops compiling.
 */
const FORM_COLUMNS = {
	id: form.id,
	name: form.name,
	status: form.status,
	allowedOrigins: form.allowedOrigins
} satisfies Record<keyof FormListRow, SQLiteColumn>;

/**
 * a `form` row no page names, which is what makes it one of the Forms screens'. a page's own row is
 * its donation settings and is edited in the page's editor (`page` in ../db/schema.ts), so the list
 * leaves it out and every write below refuses it at its `where`. a supporter's fundraiser owns a
 * row the same way (`supporter_page` in ../db/schema.ts) and is left out alike. the readers of one
 * row by id — the served config, the charge, a gift's own form — still read it.
 */
function ownedByNoPage(db: Db) {
	return and(
		notExists(db.select({ id: page.id }).from(page).where(eq(page.formId, form.id))),
		notExists(
			db
				.select({ id: supporterPage.id })
				.from(supporterPage)
				.where(eq(supporterPage.formId, form.id))
		)
	);
}

/**
 * every form a gift can name, oldest first: a page's own row is one of them. `listForms` below is
 * the Forms screen's read, which leaves that row out.
 *
 * a list and never a lookup, and that holds from both ends: a fresh deployment has no forms at
 * all — `migrations/` seeds the chart of accounts and nothing else — while a deployment that
 * has been used has as many as staff have made. either way an id in app code would be
 * a guess.
 *
 * `created_at` then `id`, and the tiebreak is not decoration: the column is Unix ms, so two
 * forms minted in one request tie on it, and an unordered list is one that reshuffles between
 * loads. no index backs either — the table holds forms in the low tens by design (see the
 * note at the end of `form` in ../db/schema.ts).
 *
 * archived forms are excluded, the same way `../contacts/queries.ts` excludes archived
 * contacts and for a stronger reason: forms archive rather than delete (see FORM_STATUSES in
 * ../../forms/statuses.ts), so an archived row still has an id, a snippet and its
 * sites — and a caller handed one would offer a form staff have already retired, or keep its sites
 * registered.
 */
export async function readForms(db: Db): Promise<FormListRow[]> {
	const rows = await db
		.select(FORM_COLUMNS)
		.from(form)
		.where(isNull(form.archivedAt))
		// `created_at` orders the list without being selected: no reader of it asks when a form was
		// made.
		.orderBy(asc(form.createdAt), asc(form.id));
	return rows.map((row) => ({
		...row,
		allowedOrigins: decodeAllowedOrigins(row.allowedOrigins)
	}));
}

/** a live standalone form as the public listing endpoint reads it. */
export type PublishedFormRow = Pick<Form, 'id' | 'name'> & {
	allowedOrigins: string[];
};

const PUBLISHED_FORM_COLUMNS = {
	id: form.id,
	name: form.name,
	allowedOrigins: form.allowedOrigins
} satisfies Record<keyof PublishedFormRow, SQLiteColumn>;

/**
 * live standalone forms, ordered case-insensitively by `name` (SQLite `COLLATE NOCASE`, ASCII
 * folding) then `id` so pickers read in alphabetical order and two forms sharing a name stay
 * deterministic. page-owned rows (`ownedByNoPage` above), drafts and archived forms stay out;
 * callers project `id` and `name` for the wire and use `allowedOrigins` solely for CORS echoing.
 * live forms are listed regardless of processor readiness so an integration can still pick a
 * published form before keys are finished.
 */
export async function readPublishedForms(db: Db): Promise<PublishedFormRow[]> {
	const rows = await db
		.select(PUBLISHED_FORM_COLUMNS)
		.from(form)
		.where(and(isNull(form.archivedAt), eq(form.status, 'live'), ownedByNoPage(db)))
		.orderBy(asc(sql`${form.name} collate nocase`), asc(form.id));
	return rows.map((row) => ({
		...row,
		allowedOrigins: decodeAllowedOrigins(row.allowedOrigins)
	}));
}

/** how many forms the list draws at a time. */
export const FORM_LIST_LIMIT = 10;

/** a form as the Forms list draws it. */
export type FormOnList = Pick<
	Form,
	'id' | 'name' | 'status' | 'programMode' | 'goalMinor' | 'createdAt'
> & {
	/** the pinned program's name, null where the form is pinned to none. */
	programName: string | null;
};

/**
 * the forms that are not archived and that no page owns (`ownedByNoPage` above), newest first and
 * `FORM_LIST_LIMIT` at a time, past `after` where one is given and at `statuses` alone where any are
 * named.
 */
export async function listForms(
	db: Db,
	{ statuses }: { readonly statuses: readonly EditableFormStatus[] } = { statuses: [] },
	after: KeysetCursor | null = null
): Promise<{ forms: FormOnList[]; next: string | null }> {
	const rows = await db
		.select({
			id: form.id,
			name: form.name,
			status: form.status,
			programMode: form.programMode,
			programName: program.name,
			goalMinor: form.goalMinor,
			createdAt: form.createdAt
		})
		.from(form)
		.leftJoin(program, eq(program.id, form.programId))
		.where(
			and(
				isNull(form.archivedAt),
				ownedByNoPage(db),
				statuses.length === 0 ? undefined : inArray(form.status, statuses),
				past(form.createdAt, form.id, after)
			)
		)
		.orderBy(desc(form.createdAt), desc(form.id))
		.limit(FORM_LIST_LIMIT + 1);
	const { batch, next } = cutBatch(rows, FORM_LIST_LIMIT, (last) =>
		keysetCursorText({ at: last.createdAt.getTime(), id: last.id })
	);
	return { forms: batch, next };
}

/**
 * what every form is called, by id — archived forms included, unlike `readForms` above: this
 * answers what a gift's money came through, and a form archived since its gifts still took them.
 * every row and no filter, on the table-size note `readForms` cites.
 */
export async function readFormNames(db: Db): Promise<Map<string, string>> {
	const rows = await db.select({ id: form.id, name: form.name }).from(form);
	return new Map(rows.map((row) => [row.id, row.name]));
}

/**
 * every site a form of this deployment may be loaded on: the distinct `allowed_origins`
 * across non-archived forms, a page's own row included, sorted.
 *
 * there is no list of sites apart from the forms. this is what a member's save is checked against
 * and the set `../payments/wallet-hosts.ts` registers for wallet buttons, so a site no form holds
 * any more drops out of both. the deployment's own address is the caller's to put first.
 */
export async function readFormSites(db: Db): Promise<string[]> {
	const forms = await readForms(db);
	const sites = new Set(forms.flatMap((row) => row.allowedOrigins));
	return [...sites].sort();
}

/** one site some form is on, and the names of the forms on it, oldest form first. */
type SiteUse = { site: string; forms: string[] };

/**
 * the sites a form screen suggests: sites on other non-archived forms, each with
 * the names of those forms, sorted by site as `readFormSites` sorts.
 *
 * `except` omits the form being edited so its own name never appears and its exclusive
 * sites stay out of its suggestions.
 */
export async function readSiteUses(db: Db, except?: string): Promise<SiteUse[]> {
	const forms = await readForms(db);
	const uses = new Map<string, string[]>();
	for (const row of forms) {
		if (row.id === except) continue;
		for (const site of new Set(row.allowedOrigins)) {
			const names = uses.get(site);
			if (names) names.push(row.name);
			else uses.set(site, [row.name]);
		}
	}
	return [...uses.keys()].sort().map((site) => ({ site, forms: uses.get(site) ?? [] }));
}

/** a form, with its own ways to give where it has them, as a change to the site's is checked against it. */
export type FormWithChoice = {
	readonly id: string;
	/** a campaign's name, where the form holds a campaign's donation settings. */
	readonly name: string;
	/** the campaign whose editor changes it, null for a form with an editor of its own. */
	readonly campaignId: string | null;
	readonly givingChoice: GivingChoice | null;
	readonly givesBack: boolean;
};

/**
 * the forms a change to the site's ways to give can stop, by name: those with a choice of their own
 * or something to give back, less the archived ones and those of a campaign that has ended, which
 * take no gift.
 */
export async function readFormChoices(db: Db): Promise<FormWithChoice[]> {
	const rows = await db
		.select({
			id: form.id,
			name: form.name,
			pageId: page.id,
			pageName: page.name,
			pageContent: page.content,
			waysToGive: form.waysToGive,
			benefitDescription: form.benefitDescription,
			benefitValueMinor: form.benefitValueMinor
		})
		.from(form)
		// of the forms pages own, only a campaign's can have a benefit or a choice of its own, so the Home
		// page's is never the one a change stops.
		.leftJoin(page, and(eq(page.formId, form.id), eq(page.type, 'campaign')))
		.where(
			and(
				isNull(form.archivedAt),
				or(isNotNull(form.waysToGive), isNotNull(form.benefitValueMinor))
			)
		)
		.orderBy(asc(form.name), asc(form.id));
	const now = Date.now();
	return rows
		.filter(({ pageContent }) => pageContent === null || !hasEnded({ content: pageContent }, now))
		.map((row) => ({
			id: row.id,
			name: row.pageName ?? row.name,
			campaignId: row.pageId,
			givingChoice: decodeGivingChoice(row.waysToGive),
			givesBack: benefitOf(row) !== null
		}));
}

// ---------------------------------------------------------------------------
// one form, whole: making it, reading it back to edit, editing it and retiring it.
//
// the writes below take a `ParsedForm`, or one group of it: decidable from the submitted text,
// decided by the parsers in ./form-input.ts and carried by the brand on that value. a form's own
// ways to give stand outside it, since whether they may be saved rests on the site's
// (`ownChoiceProblem` in ../../forms/giving-choice-input.ts).
//
// `revenue_account_id` is in neither and is not an input on any screen: every form
// holds `4110 Tax-Deductible Donations`, written by `createForm` below from `postableId` in
// ../db/accounts.ts. the value of what a donor got back posts to 4120 whatever the form holds
// (`giftParts` in ../donations/gift-parts.ts). the column stays because the domain is modelled past
// what the UI renders (CLAUDE.md -> Bans -> Schema shape), and nothing an edit does moves it.
//
// `revenue_account_is_postable` is never named. it defaults to 1 and the check pins it there,
// which is the whole mechanism — see the constraint list on `form` in ../db/schema.ts.

/**
 * a form as it is stored: the record, and the version a group write is compared against — which
 * is no column an operator configures, so it is not on `FormRecord`.
 */
export type StoredForm = FormRecord & Pick<Form, 'updatedAt'>;

/**
 * `StoredForm`, as drizzle needs its columns named — the same `satisfies` discipline
 * `FORM_COLUMNS` is under, and for the same reason: a column added to one and not the other
 * stops compiling.
 */
const FORM_DETAIL_COLUMNS = {
	id: form.id,
	name: form.name,
	status: form.status,
	revenueAccountId: form.revenueAccountId,
	suggestedAmounts: form.suggestedAmounts,
	minMinor: form.minMinor,
	maxMinor: form.maxMinor,
	currency: form.currency,
	allowedOrigins: form.allowedOrigins,
	programMode: form.programMode,
	programId: form.programId,
	benefitDescription: form.benefitDescription,
	benefitValueMinor: form.benefitValueMinor,
	amountLabels: form.amountLabels,
	goalMinor: form.goalMinor,
	landingUrl: form.landingUrl,
	brandColour: form.brandColour,
	waysToGive: form.waysToGive,
	updatedAt: form.updatedAt
} satisfies Record<Exclude<keyof StoredForm, 'givingChoice'> | 'waysToGive', SQLiteColumn>;

/** the selected row with its JSON columns decoded — the one place that mapping lives. */
function toRecord({
	waysToGive,
	...row
}: {
	[K in Exclude<keyof StoredForm, 'givingChoice'>]: K extends
		| 'suggestedAmounts'
		| 'amountLabels'
		| 'allowedOrigins'
		? string
		: StoredForm[K];
} & Pick<Form, 'waysToGive'>): StoredForm {
	return {
		...row,
		givingChoice: decodeGivingChoice(waysToGive),
		suggestedAmounts: decodeSuggestedAmounts(row.suggestedAmounts),
		amountLabels: decodeAmountLabels(row.amountLabels),
		allowedOrigins: decodeAllowedOrigins(row.allowedOrigins)
	};
}

/** the columns every write sets, encoded — so create and edit cannot drift apart. */
function toColumns(input: ParsedForm) {
	return {
		name: input.name,
		status: input.status,
		suggestedAmounts: encodeSuggestedAmounts(input.suggestedAmounts),
		minMinor: input.minMinor,
		maxMinor: input.maxMinor,
		allowedOrigins: encodeAllowedOrigins(input.allowedOrigins),
		programMode: input.programMode,
		programId: input.programId,
		benefitDescription: input.benefitDescription,
		benefitValueMinor: input.benefitValueMinor,
		amountLabels: encodeAmountLabels(input.amountLabels),
		goalMinor: input.goalMinor,
		landingUrl: input.landingUrl,
		brandColour: input.brandColour
	};
}

/**
 * whether this deployment still offers the cause a form is about to be pinned to.
 *
 * a read rather than a constraint, because the constraint cannot answer it: the foreign key
 * catches an id no row carries and says nothing about a cause that has been retired (whose row
 * stays because a cause something names is never deleted — `program` in ../db/schema.ts) or one
 * still carrying the placeholder name `createNewProgram` gave it (`isNamedProgram` in
 * ../programs/queries.ts).
 *
 * `archived_at` rather than `status`, for the reason `readActivePrograms` in
 * ../programs/queries.ts gives: `archiveProgram` writes both in one statement and the timestamp is
 * the one no other write can reach.
 *
 * a read in front of a write, and `Db` has no transaction to put the pair inside — so a cause
 * retired between the two lands a form pinned to it anyway. that is the state this deployment
 * already lives with and not a hole: a form pinned before its cause was retired keeps the pin, and
 * a cause retired one millisecond either side of the write is the same form either way. what the
 * read is for is the case the operator can act on — a stale tab offering a cause that was retired
 * yesterday or an unnamed placeholder cause.
 */
async function offersProgram(db: Db, id: string): Promise<boolean> {
	const [found] = await db
		.select({ name: program.name })
		.from(program)
		.where(and(eq(program.id, id), isNull(program.archivedAt)))
		.limit(1);
	return found !== undefined && isNamedProgram(found);
}

/**
 * makes a form and hands back the row that was stored.
 *
 * `form.id` is the one public primary key in this schema, so an id is only ever one `mintFormId`
 * minted. a screen passes the one its page was drawn with, which makes a second press the same
 * form: an id already stored writes nothing and answers the row that has it.
 *
 * `currency` is written here rather than parsed, because it is not an input: v0 is USD-only
 * by decision (see `FORM_CURRENCY` in `$lib/forms/amounts.ts`), so there is no field for an
 * operator to get wrong.
 *
 * `copy` is left to the column default. nothing in this repo reads or writes it, and its
 * shape belongs to whatever first renders a form's headline.
 *
 * `revenue_account_id` is written here rather than parsed, for the reason `currency` above it is:
 * it is not an input. every form holds `4110 Tax-Deductible Donations`, and the branded id
 * comes from `postableId` — door (1) of the two ../db/postable.ts enumerates, discharged by its
 * key type rather than by a read.
 */
export async function createForm(
	db: Db,
	input: ParsedForm,
	id: string = mintFormId()
): Promise<StoredForm | null> {
	// `null` and no row, for a pin no active cause answers to. the parse cannot decide it — what
	// this deployment still offers is a table — and the foreign key answers only half of it, as a
	// constraint error and a 500.
	if (input.programId !== null && !(await offersProgram(db, input.programId))) return null;

	const [row] = await db
		.insert(form)
		.values({ id, ...newRow(input) })
		.onConflictDoNothing({ target: form.id })
		.returning(FORM_DETAIL_COLUMNS);
	return row === undefined ? await readForm(db, id) : toRecord(row);
}

/** a new row's columns: the parsed values, and the two `createForm` above writes rather than parses. */
function newRow(input: ParsedForm) {
	return {
		...toColumns(input),
		currency: FORM_CURRENCY,
		revenueAccountId: postableId('donationsDeductible')
	};
}

/**
 * the insert for a form row, and the id it will have, for a caller's `batch()`: a page's settings
 * row, or the starter form `provisionSite` in ../provision.ts lands beside the rows it needs.
 *
 * the id is minted here rather than by the column's default because the page's own insert in the
 * same batch names it, and nothing inside a batch can read one statement's `returning()` into the
 * next. no pinned-cause read, unlike `createForm`: the caller states the mode, and a page's row is
 * never made pinned.
 */
export function ownedFormInsert(db: Db, input: ParsedForm) {
	const id = mintFormId();
	return { id, statement: db.insert(form).values({ id, ...newRow(input) }) };
}

/**
 * one form by id, or `null` when there is none.
 *
 * unlike `readForms` this does not filter archived rows, and the difference is the question
 * each answers. the list is what an operator may act on; this is a lookup of a specific id,
 * where "that form was retired" and "there is no such form" are different sentences on a
 * screen and hiding the first would collapse them into a 404.
 */
export async function readForm(db: Db, id: string): Promise<StoredForm | null> {
	const [row] = await formStatement(db, id);
	return row ? toRecord(row) : null;
}

/** `readForm`'s select, which `formFillStatements` below batches too. */
function formStatement(db: Db, id: string) {
	return db.select(FORM_DETAIL_COLUMNS).from(form).where(eq(form.id, id)).limit(1);
}

/**
 * the page whose donation settings a `form` row is, as a refusal names it: the Donation page has no
 * name (`page_name_check` in ../db/schema.ts), a campaign always has one. a campaign's `state` is
 * what says why its row may not be live — never published, or ended.
 */
export type OwningPage =
	| { readonly type: 'donation_page' }
	| {
			readonly type: 'campaign';
			readonly name: string;
			readonly state: PageState;
			/** the captions its page draws under its suggested amounts; absent where none. */
			readonly amountLabels?: PageDocument['amountLabels'];
	  }
	/** a supporter's fundraiser (`supporter_page`), named by its title. */
	| { readonly type: 'fundraiser'; readonly title: string };

/** the `page` columns an owning page is read off, null where no page was joined. */
type JoinedPage = {
	readonly pageType: PageType | null;
	readonly pageName: string | null;
	readonly pageContent: string | null;
	readonly pagePublished: boolean | null;
	readonly pageFirstPublishedAt: Date | null;
};

/** the owning page off a row joined to `page`, or `null` for a row none names, as of `now`. */
function owningPage(row: JoinedPage, now: number): OwningPage | null {
	if (row.pageType === null) return null;
	if (row.pageType === 'donation_page') return { type: 'donation_page' };
	if (row.pageName === null || row.pageContent === null || row.pagePublished === null) {
		// unreachable: `page_name_check` refuses a campaign without a name, and the rest is not null.
		throw new Error('a campaign page has no name or no content');
	}
	const state = stateAt(
		{
			content: row.pageContent,
			published: row.pagePublished,
			firstPublishedAt: row.pageFirstPublishedAt
		},
		now
	);
	return { type: 'campaign', name: row.pageName, state };
}

/**
 * the page that owns the `form` row `id`, or `null` when no page names it or no row has that id. a
 * campaign's `state` is as of `now` (`stateAt` in ../../page/ended.ts). its amount labels are its
 * page's, read under ../pages/document.ts's policy, so content the page rule refuses labels
 * nothing.
 */
export async function readOwningPage(db: Db, id: string, now: number): Promise<OwningPage | null> {
	const [fundraisers, pages] = await db.batch([
		owningFundraiserStatement(db, id),
		owningPageStatement(db, id)
	]);
	return owningPageOf(fundraisers, pages, now);
}

/**
 * the supporter fundraiser owning the `form` row `id`: its title names it as an owner, and its
 * status, hidden stamp and planned end say whether it takes a gift (`takesGifts` in
 * ../supporters/gifts.ts).
 */
function owningFundraiserStatement(db: Db, id: string) {
	return db
		.select({
			title: supporterPage.title,
			status: supporterPage.status,
			hiddenAt: supporterPage.hiddenAt,
			endsAt: supporterPage.endsAt
		})
		.from(supporterPage)
		.where(eq(supporterPage.formId, id))
		.limit(1);
}

/** the page owning the `form` row `id`, as `owningPageOf` reads it. */
function owningPageStatement(db: Db, id: string) {
	return db
		.select({
			pageId: page.id,
			pageType: page.type,
			pageName: page.name,
			pageContent: page.content,
			pagePublished: page.published,
			pageFirstPublishedAt: page.firstPublishedAt
		})
		.from(page)
		.where(eq(page.formId, id))
		.limit(1);
}

/**
 * `readOwningPage`'s answer off the rows its two statements returned; a fundraiser's row is asked
 * first.
 */
function owningPageOf(
	fundraisers: Awaited<ReturnType<typeof owningFundraiserStatement>>,
	pages: Awaited<ReturnType<typeof owningPageStatement>>,
	now: number
): OwningPage | null {
	const [fundraiser] = fundraisers;
	if (fundraiser) return { type: 'fundraiser', title: fundraiser.title };
	const [row] = pages;
	if (!row) return null;
	const owner = owningPage(row, now);
	if (owner?.type !== 'campaign') return owner;
	const read = readContent({ id: row.pageId, type: 'campaign', content: row.pageContent });
	const labels = read.ok ? read.page.amountLabels : undefined;
	return { ...owner, ...(labels === undefined ? {} : { amountLabels: labels }) };
}

/**
 * what a donation form's config reads off the form's own id: the row (`readForm`), the page owning it
 * (`readOwningPage`), and whether a fundraiser owning it takes gifts (`takesGifts` in
 * ../supporters/gifts.ts) — null for each where there is none.
 */
export type FormFill = {
	readonly form: StoredForm | null;
	readonly owner: OwningPage | null;
	readonly fundraiser: boolean | null;
};

/**
 * `FormFill`'s three selects as statements, each keyed on `id` alone, so the config read puts them in
 * the one `batch()` that reads the rest of its rows (./published-config.ts). `formFillOf` turns
 * what they return into the answers the three reads above give.
 */
export function formFillStatements(db: Db, id: string) {
	return [
		formStatement(db, id),
		owningFundraiserStatement(db, id),
		owningPageStatement(db, id)
	] as const;
}

/** the rows `formFillStatements` returned, in its order. */
type FormFillRows = RowsOf<ReturnType<typeof formFillStatements>>;

/** a tuple of statements' rows; generic, so the mapping keeps the tuple's shape. */
type RowsOf<T extends readonly unknown[]> = { readonly [K in keyof T]: Awaited<T[K]> };

/** `FormFill` off the rows `formFillStatements` returned; the owner's state is as of `now`. */
export function formFillOf([forms, fundraisers, pages]: FormFillRows, now: number): FormFill {
	const [row] = forms;
	const [fundraiser] = fundraisers;
	return {
		form: row ? toRecord(row) : null,
		owner: owningPageOf(fundraisers, pages, now),
		fundraiser: fundraiser ? takesGifts(fundraiser, now) : null
	};
}

/**
 * one form's `allowed_origins`, and the whole of what the public api may know about a form
 * before a browser has been allowed to ask it anything.
 *
 * a query of its own rather than a `readForm` at the call site, and the narrowness is the point: a
 * CORS preflight is answered from this column alone, so reading every column a form record holds
 * and decoding its JSON ones to reach it would hand an unauthenticated path a whole form record —
 * the amounts, the revenue account — that it has nothing to do with. `/api/v1` gets one door here,
 * not two.
 *
 * an empty list for an id no form carries, which is the same answer a form naming no site gets.
 * they are one answer on purpose: the preflight grants nothing either way, and a caller able to
 * tell them apart would have a form-id oracle it could read from any page on the internet.
 *
 * an archived row is read, like `readForm` and unlike `readForms`. what tells an integrator a
 * form was retired is the 410 on the request itself; the preflight in front of it is not the
 * place to say so, because it carries no status a page can read.
 */
export async function readFormOrigins(db: Db, id: string): Promise<readonly string[]> {
	const [row] = await db
		.select({ allowedOrigins: form.allowedOrigins })
		.from(form)
		.where(eq(form.id, id))
		.limit(1);
	return row ? decodeAllowedOrigins(row.allowedOrigins) : [];
}

/** one form's currency code, or `null` when no row has that id. */
export async function readFormCurrency(db: Db, id: string): Promise<string | null> {
	const [row] = await db
		.select({ currency: form.currency })
		.from(form)
		.where(eq(form.id, id))
		.limit(1);
	return row?.currency ?? null;
}

// ---------------------------------------------------------------------------
// the writes a form's settings are saved by: `updateFormSettings` and `updateFormOrigins` for the
// editor's two cards, and the name, giving and program writes the connector saves one at a time.
//
// one function per group of columns rather than one taking a partial, and the difference is what a
// caller can get wrong: a `Partial<>` argument makes "this save must not write a column it does not
// own" a rule every action has to keep on its own, and one spread of the wrong object turns a save
// of the name into a save that clears the amount bounds. `set` clauses spelled out make it
// unrepresentable instead: there is no argument to any of these that could reach another column.
//
// each one answers rather than throwing for a row that is missing or archived: both are a
// tab that was open when somebody else changed the form, which is an ordinary thing for a staff
// screen to meet and a sentence an operator can act on, where a 500 would be this module claiming
// the deployment is broken because two people had the same page open. `readForm` returns an
// archived row, so the screen that asked can tell the two apart and say which happened.
//
// retirement is out of reach from all of them, and the `where` is what puts it there. `status` is the
// only retirement signal `FormRecord` carries and none of these clears `archived_at`, so an update
// that landed on an archived row would leave a form `readForms` hides forever, `archiveForm`
// answers `false` about, and no screen can retire again. restoring one is a write this module does
// not have.
//
// the answer comes off the update's own `returning()` rather than a select in front of it, because
// `Db` has no transaction and a check-then-write would be two commits with a race between them.
//
// each is also a compare-and-set on `updated_at`: a save lands only on the version the caller's
// page was drawn from, so a tab drawn before a colleague's save is answered `stale` rather than
// putting back whatever that save moved — the draft status over a publish is the sharp one. the
// version is the row's, not the group's, so a save in one group refuses a stale tab's save in any
// other; a revalidation after a save hands the saving screen the new one.
//
// the id is a separate argument rather than a field on the parsed value, so it comes from the
// route that loaded the form rather than from a body the browser posted back.
//
// `updated_at` is named in no `set` — it carries `$onUpdateFn`, so drizzle adds it to every one,
// and that is what moves the version every write here is compared against.
// ---------------------------------------------------------------------------

/** a write refused because the row is a page's donation settings, naming that page. */
export type PageOwned = { readonly ownedBy: OwningPage };

/**
 * what a group write did.
 *
 * `gone` is a row that is missing or archived. `stale` is a row that has been written since the
 * version the caller was drawn from, and is refused rather than overwritten: a save replaces every
 * column its group owns, so a tab drawn before a publish would put the draft status back and take
 * the form off every donor page with nobody told. `PageOwned` is a row a page owns, whose settings
 * are edited in that page's editor.
 */
export type FormSave = 'saved' | 'gone' | 'stale' | PageOwned;

/** the one row a group write may land on: this id, not archived, no page's, and still at `version`. */
function writable(db: Db, id: string, version: Date) {
	return and(
		eq(form.id, id),
		isNull(form.archivedAt),
		ownedByNoPage(db),
		eq(form.updatedAt, version)
	);
}

/**
 * which refusal a write that matched no row met, read after the write rather than in front of it.
 * it picks the sentence and guards nothing: the refusal already happened at the `where`. a page's
 * row is named whether or not it is archived: the page's editor is the one place it can be changed.
 */
async function missed(db: Db, id: string): Promise<'gone' | 'stale' | PageOwned> {
	const [row] = await db
		.select({
			archivedAt: form.archivedAt,
			pageType: page.type,
			pageName: page.name,
			pageContent: page.content,
			pagePublished: page.published,
			pageFirstPublishedAt: page.firstPublishedAt,
			fundraiserTitle: supporterPage.title
		})
		.from(form)
		.leftJoin(page, eq(page.formId, form.id))
		.leftJoin(supporterPage, eq(supporterPage.formId, form.id))
		.where(eq(form.id, id))
		.limit(1);
	if (row === undefined) return 'gone';
	const ownedBy: OwningPage | null =
		row.fundraiserTitle !== null
			? { type: 'fundraiser', title: row.fundraiserTitle }
			: owningPage(row, Date.now());
	if (ownedBy !== null) return { ownedBy };
	return row.archivedAt !== null ? 'gone' : 'stale';
}

/**
 * the name and the status.
 *
 * `revenue_account_id` is in no `set` here and in none of the other writes: the account a
 * form records against is `createForm`'s decision and is not an input, so an edit has nothing to
 * move it with.
 */
export async function updateFormName(
	db: Db,
	id: string,
	version: Date,
	input: ParsedFormName
): Promise<FormSave> {
	const updated = await db
		.update(form)
		.set({ name: input.name, status: input.status })
		.where(writable(db, id, version))
		.returning({ id: form.id });

	return updated.length > 0 ? 'saved' : await missed(db, id);
}

/**
 * takes a form off the sites its snippet is on: the list's Disable. it is no compare-and-set, since
 * the press names the one column it moves and an inactive form stays one.
 */
export async function disableForm(db: Db, id: string): Promise<'disabled' | 'gone' | PageOwned> {
	const updated = await db
		.update(form)
		.set({ status: 'draft' })
		.where(and(eq(form.id, id), isNull(form.archivedAt), ownedByNoPage(db)))
		.returning({ id: form.id });
	if (updated.length > 0) return 'disabled';
	const why = await missed(db, id);
	// the `where` reads no version, so a row that is there and no page's was archived since.
	return why === 'stale' ? 'gone' : why;
}

/** the two bounds, the suggested tiles and the benefit, which are one decision and so one write. */
export async function updateFormGiving(
	db: Db,
	id: string,
	version: Date,
	input: ParsedFormGiving
): Promise<FormSave> {
	const updated = await db
		.update(form)
		.set({
			minMinor: input.minMinor,
			maxMinor: input.maxMinor,
			suggestedAmounts: encodeSuggestedAmounts(input.suggestedAmounts),
			benefitDescription: input.benefitDescription,
			benefitValueMinor: input.benefitValueMinor
		})
		.where(writable(db, id, version))
		.returning({ id: form.id });

	return updated.length > 0 ? 'saved' : await missed(db, id);
}

/**
 * the sites this form may be loaded from, which is `/api/v1`'s CORS allowlist.
 *
 * the whole list every time, because the group is the whole list: a save replaces the column with
 * the selected sites and any address still in the input.
 */
export async function updateFormOrigins(
	db: Db,
	id: string,
	version: Date,
	input: ParsedFormOrigins
): Promise<FormSave> {
	const updated = await db
		.update(form)
		.set({ allowedOrigins: encodeAllowedOrigins(input.allowedOrigins) })
		.where(writable(db, id, version))
		.returning({ id: form.id });

	return updated.length > 0 ? 'saved' : await missed(db, id);
}

/**
 * what a save of the program group did, which is five answers: the four every group write has
 * (`FormSave`), and one of its own.
 *
 * `unknown_program` is its own word because it is its own sentence on the screen, and it is the
 * one of the five an operator can fix without leaving the page: `gone` says this form is not there
 * to write to and `stale` that the page is behind it, where this says the cause it was pointed at
 * is not one this deployment still offers. it is decided before the write, so a stale tab pinning
 * a retired cause hears about the cause first.
 */
export type ProgramSave = FormSave | 'unknown_program';

/**
 * the cause this form's gifts are recorded against, which is the mode and the one id together.
 *
 * one write for two columns because they are one decision, and `form_program_pinned_check` in
 * ../db/schema.ts is what makes that structural: a `set` moving either half on its own would be
 * refused by the database rather than by this module. the pair arrives already agreed —
 * `parseFormProgram` in ./form-input.ts drops the id in every mode but `pinned` — so there is
 * nothing here to reconcile.
 */
export async function updateFormProgram(
	db: Db,
	id: string,
	version: Date,
	input: ParsedFormProgram
): Promise<ProgramSave> {
	if (input.programId !== null && !(await offersProgram(db, input.programId))) {
		return 'unknown_program';
	}

	const updated = await db
		.update(form)
		.set({ programMode: input.programMode, programId: input.programId })
		.where(writable(db, id, version))
		.returning({ id: form.id });

	return updated.length > 0 ? 'saved' : await missed(db, id);
}

/**
 * everything the editor's first card holds, in one write: all of it lands or none of it does. a null
 * `givingChoice` puts the form back on the site's own (`giving_choice` in ../db/schema.ts).
 *
 * the cause is answered for before the write, as `updateFormProgram` above answers for it, but a
 * retired one this form is already pinned to is let through: the card posts the pin with every save.
 */
export async function updateFormSettings(
	db: Db,
	id: string,
	version: Date,
	input: ParsedFormSettings,
	givingChoice: GivingChoice | null
): Promise<ProgramSave> {
	if (
		input.programId !== null &&
		!(await offersProgram(db, input.programId)) &&
		!(await isPinnedTo(db, id, input.programId))
	) {
		return 'unknown_program';
	}

	const updated = await db
		.update(form)
		.set({
			name: input.name,
			status: input.status,
			programMode: input.programMode,
			programId: input.programId,
			minMinor: input.minMinor,
			maxMinor: input.maxMinor,
			suggestedAmounts: encodeSuggestedAmounts(input.suggestedAmounts),
			benefitDescription: input.benefitDescription,
			benefitValueMinor: input.benefitValueMinor,
			amountLabels: encodeAmountLabels(input.amountLabels),
			goalMinor: input.goalMinor,
			landingUrl: input.landingUrl,
			brandColour: input.brandColour,
			waysToGive: givingChoice === null ? null : encodeGivingChoice(givingChoice)
		})
		.where(writable(db, id, version))
		.returning({ id: form.id });

	return updated.length > 0 ? 'saved' : await missed(db, id);
}

async function isPinnedTo(db: Db, id: string, programId: string): Promise<boolean> {
	const [row] = await db
		.select({ id: form.id })
		.from(form)
		.where(and(eq(form.id, id), eq(form.programId, programId)))
		.limit(1);
	return row !== undefined;
}

/**
 * retires a form: the status and the timestamp move together, in one statement.
 *
 * they have to. `FORM_STATUSES` and `archived_at` are two representations of one fact, `Db` has
 * no interactive transaction to put two statements inside, and a form left holding one
 * without the other reads archived on a screen and live to `readForms`. one `set` is what
 * makes that unrepresentable rather than merely unlikely — no `batch()` is needed, because
 * this is one row.
 *
 * the form is not deleted and never is: a pasted snippet outlives it, sitting in someone
 * else's HTML on a site we cannot reach, so a hard delete breaks a live donation page with no
 * way to find out.
 *
 * `false` means there was nothing to archive — no such form, or one that already is. the two
 * are the same answer to the screen that asked, and refusing the second is what keeps a
 * double-click from overwriting the timestamp that records when it happened. a page's row is
 * refused as `PageOwned`, as every group write refuses it.
 */
export async function archiveForm(db: Db, id: string): Promise<boolean | PageOwned> {
	const archived = await db
		.update(form)
		.set({ status: 'archived', archivedAt: new Date() })
		.where(and(eq(form.id, id), isNull(form.archivedAt), ownedByNoPage(db)))
		.returning({ id: form.id });

	if (archived.length > 0) return true;
	const miss = await missed(db, id);
	return typeof miss === 'object' ? miss : false;
}
