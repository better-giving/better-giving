import { and, eq, exists, isNotNull, isNull, lte, notExists, type SQL, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { MAX_FORM_NAME } from '../../forms/input-schema';
import { hasEnded } from '../../page/ended';
import { PAGE_KEYS } from '../../page/keys';
import type { Db } from '../db/client';
import { sqliteResultCode } from '../db/rejection';
import { form, type Page, page, photoLink, supporterPage } from '../db/schema';
import type { ParsedFormGiving, ParsedFormProgram } from '../forms/form-input';
import { encodeSuggestedAmounts } from '../forms/form-json';
import { readForm, type StoredForm } from '../forms/queries';
import { freeLetGoStatements } from '../images/free';
import { readActivePrograms } from '../programs/queries';
import { placedPhotos } from './document';

// one page read by its id, the one module that deletes a `page`, gated by ./sole-deleter.spec.ts,
// the settings row a page owns and what a save of its donation settings writes there, and a
// campaign's address: what moving to one takes, and which are held.
//
// a page is deleted only while it is a campaign nobody has ever been shown. once a page has been
// published a gift may point at its owned settings row; the donation page is always published
// (`page_donation_page_published_check`), so it never qualifies. `page` in ../db/schema.ts argues
// the rest from the table's side.

/** the page with this id, of either type; null where there is none. */
export async function readPage(db: Db, pageId: string): Promise<Page | null> {
	const [row] = await db.select().from(page).where(eq(page.id, pageId));
	return row ?? null;
}

/**
 * deletes a never-published campaign and the donation-settings row it owns, in one
 * `batch()`, while the page is still the version it was drawn at. false when the page is missing,
 * is the donation page, has ever been published, or has been written since `version`.
 *
 * the read only finds which settings row the page owns and which photos it places; every statement
 * carries its own guard, so a campaign published between the read and the batch loses nothing. the
 * settings row goes only once no page owns it, and a gift already naming it fails the batch whole on
 * its foreign key. a photo goes only once nothing places it (../images/free.ts).
 */
export async function deleteNeverPublishedCampaign(
	db: Db,
	pageId: string,
	version: Date
): Promise<boolean> {
	const [found] = await db.select().from(page).where(eq(page.id, pageId));
	if (!found) return false;

	const deletable = and(
		eq(page.id, pageId),
		eq(page.type, 'campaign'),
		isNull(page.firstPublishedAt),
		eq(page.updatedAt, version)
	);
	// the page's photo links first, under the page's own guard: their foreign key is `NO ACTION`.
	const [, deleted] = await db.batch([
		db
			.delete(photoLink)
			.where(
				and(
					eq(photoLink.pageId, pageId),
					exists(db.select({ id: page.id }).from(page).where(deletable))
				)
			),
		db.delete(page).where(deletable).returning({ id: page.id }),
		db
			.delete(form)
			.where(
				and(
					eq(form.id, found.formId),
					notExists(db.select({ id: page.id }).from(page).where(eq(page.formId, found.formId)))
				)
			),
		...freeLetGoStatements(db, placedPhotos(found), [])
	]);
	return deleted.length === 1;
}

/** what moving a campaign's address takes, or the question it waits on. */
export type SlugMove =
	| { readonly kind: 'unchanged' }
	/** another campaign holds the address and keeps it. */
	| { readonly kind: 'taken'; readonly by: string }
	/** the campaign has been published, and its address, which donors may hold, would stop working. */
	| { readonly kind: 'ask'; readonly ask: 'move'; readonly from: string }
	/** an ended campaign holds the address, and would be left with none. */
	| { readonly kind: 'ask'; readonly ask: 'takeover'; readonly holder: string }
	/** the release of the address from an ended holder, to run ahead of the write that sets it. */
	| { readonly kind: 'move'; readonly before: (drawn: SQL) => BatchItem<'sqlite'>[] };

/** the questions a move has been answered yes to. */
export type SlugConfirmed = { readonly move: boolean; readonly takeover: boolean };

/**
 * what moving the campaign `row` to `slug` takes: nothing, where it holds it already; a refusal or
 * a question; or the statement that releases the address from a holder whose end has come,
 * published or not, to run in the move's `batch()` under `drawn`, the guard over the moving page.
 * the release runs before the move, for `page_slug_idx`.
 */
export async function planSlugMove(
	db: Db,
	row: Pick<Page, 'slug' | 'firstPublishedAt'>,
	slug: string,
	confirmed: SlugConfirmed,
	now: number
): Promise<SlugMove> {
	if (row.slug === slug) return { kind: 'unchanged' };

	if (await fundraiserHolds(db, slug)) return { kind: 'taken', by: FUNDRAISER_HOLDER };
	const holder = await slugHolder(db, slug);
	if (holder !== null && !hasEnded(holder, now)) return { kind: 'taken', by: holder.name };
	if (row.firstPublishedAt !== null && row.slug !== null && !confirmed.move) {
		return { kind: 'ask', ask: 'move', from: row.slug };
	}
	if (holder !== null && !confirmed.takeover) {
		return { kind: 'ask', ask: 'takeover', holder: holder.name };
	}
	return {
		kind: 'move',
		before: (drawn) => {
			if (holder === null) return [];
			// guarded on the holder still being past its end, and on the moving page still being the
			// version it was drawn at, so a stale save leaves the ended campaign its address.
			const endsAt = sql`json_extract(${page.content}, ${`$.${PAGE_KEYS.endsAt}`})`;
			return [
				db
					.update(page)
					.set({ slug: null })
					.where(
						and(
							eq(page.id, holder.id),
							eq(page.slug, slug),
							lte(endsAt, now),
							exists(db.select({ id: page.id }).from(page).where(drawn))
						)
					)
			];
		}
	};
}

/**
 * who took `slug` while a batch moving a campaign to it ran: a campaign or a supporter's fundraiser
 * took the address, or an ended holder's end was moved, between the read and the write, and the
 * database refused the batch whole (`addressTaken`). any other failure is thrown on.
 */
export async function slugRace(db: Db, slug: string, error: unknown): Promise<string> {
	if (!addressTaken(error)) throw error;
	if (await fundraiserHolds(db, slug)) return FUNDRAISER_HOLDER;
	const taker = await slugHolder(db, slug);
	if (taker === null) throw error;
	return taker.name;
}

/** the campaign holding `slug`, or null where none does. */
async function slugHolder(
	db: Db,
	slug: string
): Promise<{ id: string; name: string; content: string } | null> {
	const [held] = await db
		.select({ id: page.id, name: page.name, content: page.content })
		.from(page)
		.where(eq(page.slug, slug));
	if (!held) return null;
	// unreachable: `page_slug_check` gives no donation page a slug and `page_name_check` no
	// campaign a null name.
	if (held.name === null) throw new Error(`page ${held.id} holds "${slug}" and has no name`);
	return { ...held, name: held.name };
}

/** a free address is found this many times before a write taking one gives up on the race. */
export const SLUG_ATTEMPTS = 5;

/**
 * whether a write was refused for an address another row took between its read and its batch:
 * `page_slug_idx` or `supporter_page_slug_idx` for one in its own table, or a slug guard trigger
 * (`supporterPage` in ../db/schema.ts) for one in the other table. the schema holds no other
 * trigger, so `SQLITE_CONSTRAINT_TRIGGER` is always an address.
 */
export function addressTaken(error: unknown): boolean {
	const code = sqliteResultCode(error);
	return code === 'SQLITE_CONSTRAINT_UNIQUE' || code === 'SQLITE_CONSTRAINT_TRIGGER';
}

/**
 * how a refusal names a fundraiser holding an address: never its title or its supporter, which a
 * staff screen has no reason to repeat.
 */
const FUNDRAISER_HOLDER = 'a supporter campaign';

/**
 * whether a supporter's fundraiser holds `slug` at `/f/<slug>`, which a campaign's address never
 * repeats, as a fundraiser's never repeats a campaign's (`insertFundraiser` in
 * ../supporters/start.ts). this read words the refusal; the slug guard triggers are what hold the
 * rule against a start taking the address in the same instant (`addressTaken`).
 */
async function fundraiserHolds(db: Db, slug: string): Promise<boolean> {
	const [held] = await db
		.select({ id: supporterPage.id })
		.from(supporterPage)
		.where(eq(supporterPage.slug, slug))
		.limit(1);
	return held !== undefined;
}

/** every address a new campaign's `freeSlug` passes over: every campaign's, and every fundraiser's. */
export async function heldAddresses(db: Db): Promise<ReadonlySet<string | null>> {
	const [campaigns, fundraisers] = await Promise.all([
		db.select({ slug: page.slug }).from(page).where(isNotNull(page.slug)),
		db.select({ slug: supporterPage.slug }).from(supporterPage)
	]);
	return new Set([...campaigns, ...fundraisers].map((row) => row.slug));
}

/** a campaign's name as its settings row holds it, as long as a form's name may be. */
export function ownedName(name: string): string {
	return name.slice(0, MAX_FORM_NAME);
}

/** the settings row a page owns; `page_form_id_idx` and its foreign key hold that there is one. */
export async function readOwnedRow(db: Db, row: Page): Promise<StoredForm> {
	const owned = await readForm(db, row.formId);
	if (owned === null) throw new Error(`page ${row.id}'s settings row ${row.formId} is gone`);
	return owned;
}

/** the columns of an owned settings row a page's donation settings set. */
export type OwnedSettings = Pick<
	typeof form.$inferInsert,
	| 'programMode'
	| 'programId'
	| 'minMinor'
	| 'maxMinor'
	| 'suggestedAmounts'
	| 'benefitDescription'
	| 'benefitValueMinor'
	| 'waysToGive'
>;

/** the page a donation-settings save writes: a campaign by its id, or the one Donation page. */
export type SettingsTarget =
	| { readonly type: 'campaign'; readonly id: string }
	| { readonly type: 'donation_page' };

/** the page `target` names; null where there is none. */
export async function readTarget(db: Db, target: SettingsTarget): Promise<Page | null> {
	const [row] = await db
		.select()
		.from(page)
		.where(
			target.type === 'campaign'
				? and(eq(page.id, target.id), eq(page.type, 'campaign'))
				: eq(page.type, 'donation_page')
		);
	return row ?? null;
}

export async function programAvailable(
	db: Db,
	owned: Pick<StoredForm, 'programId'>,
	program: ParsedFormProgram
): Promise<boolean> {
	if (program.programId === null || program.programId === owned.programId) return true;
	const offered = await readActivePrograms(db);
	return offered.some((cause) => cause.id === program.programId);
}

/**
 * the program, the bounds, the benefit and the suggested amounts as `owned` is to hold them, each
 * already read by a form's own rules (../forms/form-input.ts). a program newly pinned must be one
 * still offered; a pin the row already holds is kept as it is, as the form screen keeps a form's.
 */
export async function ownedSettingsAfter(
	db: Db,
	owned: Pick<StoredForm, 'programId'>,
	input: { readonly program: ParsedFormProgram; readonly giving: ParsedFormGiving }
): Promise<OwnedSettings | 'unknown_program'> {
	const { programMode, programId } = input.program;
	if (!(await programAvailable(db, owned, input.program))) return 'unknown_program';
	return {
		programMode,
		programId,
		minMinor: input.giving.minMinor,
		maxMinor: input.giving.maxMinor,
		suggestedAmounts: encodeSuggestedAmounts(input.giving.suggestedAmounts),
		benefitDescription: input.giving.benefitDescription,
		benefitValueMinor: input.giving.benefitValueMinor
	};
}
