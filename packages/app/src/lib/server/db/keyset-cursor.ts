import { type SQL, sql } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import type { z } from 'zod';

/**
 * a row's place in a list ordered newest first by a time and then by id, which the next batch
 * resumes strictly past, so a row that joins or leaves the list between loads moves no other row
 * across a batch's edge. `at` is the time in epoch milliseconds, as `at()` columns store it
 * (./schema.ts).
 */
export type KeysetCursor = { readonly at: number; readonly id: string };

/** the text a `KeysetCursor` travels as, which `parseKeysetCursor` reads back. */
export function keysetCursorText({ at, id }: KeysetCursor): string {
	return Buffer.from(`${at}.${id}`).toString('base64url');
}

/** a cursor `keysetCursorText` wrote, or null for any other text. */
export function parseKeysetCursor(text: string): KeysetCursor | null {
	const match = /^(-?\d+)\.(\S+)$/.exec(Buffer.from(text, 'base64url').toString());
	if (match === null) return null;
	const at = Number(match[1]);
	if (!Number.isSafeInteger(at)) return null;
	return { at, id: match[2] ?? '' };
}

/** the rows strictly past `after` in a list ordered by `at` and then `id`, both descending. */
export function past(
	at: SQLiteColumn,
	id: SQLiteColumn,
	after: KeysetCursor | null
): SQL | undefined {
	return after === null ? undefined : sql`(${at}, ${id}) < (${after.at}, ${after.id})`;
}

/**
 * a batch out of rows read one past `limit`: the rows it holds, and the cursor past them, null
 * where they end the list. the row past the limit only says that more follow, since a full batch
 * alone cannot, and it is dropped here.
 */
export function cutBatch<Row>(
	rows: readonly Row[],
	limit: number,
	cursorOf: (last: Row) => string
): { batch: Row[]; next: string | null } {
	const batch = rows.slice(0, limit);
	const last = batch.at(-1);
	return { batch, next: rows.length > limit && last !== undefined ? cursorOf(last) : null };
}

/** the text a cursor travels as in a list ordered by more than a time and an id. */
export function cursorText(parts: readonly (string | number)[]): string {
	return Buffer.from(JSON.stringify(parts)).toString('base64url');
}

/** a cursor `cursorText` wrote, as `schema` holds it, or null for any other text. */
export function parseCursor<Parts>(text: string, schema: z.ZodType<Parts>): Parts | null {
	try {
		return schema.safeParse(JSON.parse(Buffer.from(text, 'base64url').toString())).data ?? null;
	} catch {
		return null;
	}
}
