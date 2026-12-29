import { type Page as PageDocument, type PageRefusal, parsePage } from '../../page/catalog';
import { placedImageIds } from '../../page/image-src';
import type { Page as PageRow } from '../db/schema';

// the read policy for a page row's stored document, `content`, and the one door every reader takes
// it through, held by ./sole-reader.spec.ts.
//
// a stored document is read under the page rule (`parsePage` in ../../page/catalog.ts) as it stands
// today, not as it stood when it was written, so an upgrade that narrows the rule leaves documents
// behind that it now refuses. reading one never throws: the refusal is logged, naming the page, and
// handed back, and each reader falls back from it — a donor page to its donation box alone
// (./view.ts), the Campaigns list to a row without its goal, banner and end (./campaign.ts), a
// donor page's list to the other campaigns (./campaign.ts), and an editor to a notice with the
// presses that still work (./editor.ts, ./reset.ts).
//
// text that is not JSON reads as one the rule refuses, which `page_content_object_check` in
// ../db/schema.ts keeps from being stored: no read of a stored document is the thing that throws.

/** a stored document as the page rule reads it now. */
export type StoredDocument = { readonly ok: true; readonly page: PageDocument } | PageRefusal;

type Stored = Pick<PageRow, 'id' | 'type' | 'content'>;

/** the page `row` stores, as the page rule reads it; a refusal is logged. */
export function readContent(row: Stored): StoredDocument {
	const read = parsePage(row.type, storedJson(row.content));
	if (!read.ok) {
		console.error(
			`page ${row.id} (${row.type}): its content fails the read rule at \`${read.path.join('.')}\`:`,
			read.message
		);
	}
	return read;
}

function storedJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

/**
 * the page `row` stores, for an editor that has found it readable (`isUnreadable` in
 * ./editor.ts) and a write that builds on it. a refusal throws: the editor drawn over content the
 * rule refuses offers no press that edits it, so a write reaching one was posted from a page drawn
 * before the rule narrowed, or by hand.
 */
export function readableContent(row: Stored): PageDocument {
	const read = readContent(row);
	if (!read.ok) throw new Error(`page ${row.id}'s stored content fails its rule: ${read.message}`);
	return read.page;
}

/**
 * the id of each photo `row`'s page places: what a write hands `freeLetGoStatements`
 * (../images/free.ts) to name the photos it lets go of. content the rule refuses names none, so
 * its photos stay stored rather than being freed from under it.
 */
export function placedPhotos(row: Stored): string[] {
	const read = readContent(row);
	return read.ok ? placedImageIds(read.page) : [];
}
