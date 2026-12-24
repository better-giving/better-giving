import { and, eq, exists, type SQL } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { type Page as PageDocument, parsePage } from '../../page/catalog';
import { hasEnded } from '../../page/ended';
import { placedImageIds } from '../../page/image-src';
import { freeSlug } from '../../page/slug';
import type { Db } from '../db/client';
import { form, page, type Page as PageRow } from '../db/schema';
import { freeLetGoStatements } from '../images/free';
import { placedPhotos, readableContent } from './document';
import {
	addressTaken,
	heldAddresses,
	type OwnedSettings,
	type SettingsTarget,
	SLUG_ATTEMPTS
} from './queries';

// the one writer of an edit to a page. every edit — a section's content, its photos, the share
// message, the goal and the end, a campaign's name and link, the donation settings — reaches the
// `page` row and the settings row it owns through `editPage`, and a Reset (./reset.ts) through
// `replaceContent`; ./section-saves.ts is the
// dashboard's form adapter over it, and ../connector/ is the connector's. a published page's edit
// is what donors read next. what it holds once, so no caller restates it:
//
//   - the write lands only while the page is still the version the edit was made against, and the
//     content the edit read: a save landing between the read and the write writes nothing.
//   - the document that results passes the page rule (`parsePage`) before it is written; a refusal
//     names the path the rule refused, for an adapter to put under a box or a chat to act on.
//   - every photo the old document placed and the new one does not is freed in the same `batch()`,
//     unless something else still names it (../images/free.ts).
//   - an edit that moves more than the document — a name, a link, the donation settings — hands it
//     over as `alongside`, and it lands in that same `batch()` under the same guard or not at all.
//   - a campaign whose end moves back out of the past, and whose link another campaign took
//     meanwhile, is given the first link free from its name (`page_slug_check`).

/** what a press on a page saved since its editor was drawn is told. */
export const STALE =
	'Nothing was changed: this page has been saved since the editor was opened. Reload it, then try again.';

/** what lands beside the document in its write, under the guard its update is under. */
export type PageAlongside = {
	/** the page row's columns the update sets too. */
	readonly columns?: {
		readonly name?: string;
		readonly slug?: string;
		readonly followsPrograms?: false;
	};
	/** the owned settings row's columns: the donation settings, and its staff-facing name. */
	readonly owned?: Partial<OwnedSettings> & { readonly name?: string };
	/**
	 * statements that run ahead of the page's update in its `batch()`, each made under `drawn`, the
	 * guard over the page row as the edit read it, since the update moves what that guard reads.
	 */
	readonly before?: (drawn: SQL) => readonly BatchItem<'sqlite'>[];
};

type CommandResult =
	| { readonly ok: true; readonly content: unknown; readonly alongside?: PageAlongside }
	| { readonly ok: false; readonly path: readonly (string | number)[]; readonly message: string };

/** what an edit makes of the page: its next document, or a refusal of its own at a path. */
export type PageCommand = (
	content: PageDocument,
	row: PageRow
) => CommandResult | Promise<CommandResult>;

/** what `editPage` did. `refused` carries the path and sentence the rule or the edit gave. */
export type PageWritten =
	| { readonly kind: 'written'; readonly page: PageDocument; readonly version: Date }
	| { readonly kind: 'stale' }
	| { readonly kind: 'gone' }
	| {
			readonly kind: 'refused';
			readonly path: readonly (string | number)[];
			readonly message: string;
	  };

/**
 * the version an edit is made against: the `updated_at` the editor drew, or `current` for a caller
 * holding no drawn version (the connector), which takes the row as read and is still guarded on it.
 */
export type PageVersion = Date | 'current';

/**
 * the page `target` names, its document replaced by what `command` makes of it while the page is
 * still `version` and still holds the content the command read.
 */
export async function editPage(
	db: Db,
	target: SettingsTarget,
	version: PageVersion,
	command: PageCommand
): Promise<PageWritten> {
	const [row] = await db
		.select()
		.from(page)
		.where(
			target.type === 'campaign'
				? and(eq(page.id, target.id), eq(page.type, 'campaign'))
				: eq(page.type, 'donation_page')
		);
	if (!row) return { kind: 'gone' };
	const at = version === 'current' ? row.updatedAt : version;
	if (row.updatedAt.getTime() !== at.getTime()) return { kind: 'stale' };
	const edited = await command(readableContent(row), row);
	if (!edited.ok) return { kind: 'refused', path: edited.path, message: edited.message };
	const checked = parsePage(row.type, edited.content);
	if (!checked.ok) return { kind: 'refused', path: checked.path, message: checked.message };
	const content = JSON.stringify(checked.page);
	const { columns, owned, before } = edited.alongside ?? {};
	const reopening =
		row.type === 'campaign' &&
		(columns?.slug ?? row.slug) === null &&
		!hasEnded({ content }, Date.now());

	const drawn = and(eq(page.id, row.id), eq(page.updatedAt, at), eq(page.content, row.content));
	if (drawn === undefined) throw new Error('a guard of three conditions came back empty');
	const write = async (reopened: { slug: string } | null) => {
		const ahead: BatchItem<'sqlite'>[] = [...(before?.(drawn) ?? [])];
		if (owned !== undefined) {
			ahead.push(
				db
					.update(form)
					.set(owned)
					.where(
						and(eq(form.id, row.formId), exists(db.select({ id: page.id }).from(page).where(drawn)))
					)
			);
		}
		const update = db
			.update(page)
			.set({ ...columns, ...reopened, content })
			.where(drawn)
			.returning({ id: page.id, updatedAt: page.updatedAt });
		const results = await db.batch([
			...ahead,
			update,
			...freeLetGoStatements(db, placedPhotos(row), placedImageIds(checked.page))
		] as unknown as [typeof update, ...BatchItem<'sqlite'>[]]);
		const [landed] = results[ahead.length] as Awaited<typeof update>;
		return landed;
	};

	for (let attempt = 1; ; attempt += 1) {
		try {
			const landed = await write(
				reopening
					? { slug: freeSlug(columns?.name ?? campaignName(row), await heldAddresses(db)) }
					: null
			);
			return landed === undefined
				? { kind: 'stale' }
				: { kind: 'written', page: checked.page, version: landed.updatedAt };
		} catch (error) {
			if (!reopening || attempt === SLUG_ATTEMPTS || !addressTaken(error)) throw error;
		}
	}
}

/**
 * `row`'s content replaced whole while the page is still `version` and still holds what was read,
 * for a Reset, which reads nothing out of what it replaces. null where it is not.
 */
export async function replaceContent(
	db: Db,
	row: PageRow,
	version: Date,
	next: PageDocument
): Promise<Date | null> {
	const [[landed]] = await db.batch([
		db
			.update(page)
			.set({ content: JSON.stringify(next) })
			.where(and(eq(page.id, row.id), eq(page.updatedAt, version), eq(page.content, row.content)))
			.returning({ updatedAt: page.updatedAt }),
		...freeLetGoStatements(db, placedPhotos(row), placedImageIds(next))
	]);
	return landed?.updatedAt ?? null;
}

/** a campaign's name, which `page_name_check` holds every one to. */
export function campaignName(row: Pick<PageRow, 'id' | 'name'>): string {
	if (row.name === null) throw new Error(`campaign ${row.id} has no name`);
	return row.name;
}
