import { data } from 'react-router';
import type { Batch } from '$lib/next-batch';

// what a Load more route answers: the batch after `?after=`, the `next` a screen's loader or the
// batch before handed out, or a refusal under its own status. asked with a plain `fetch`
// ($lib/admin/load-more.ts), so every failure answers rather than throws: a thrown one would hand
// the screen an error document in place of the JSON it reads.

/**
 * the batch `read` finds past the cursor in `search`. `parse` answers null for text that is no
 * cursor of this list. `what` names the list in the log line a failed read leaves. `read` maps each row as the screen's own
 * loader does.
 */
export async function moreRows<Cursor, Row>(
	search: URLSearchParams,
	what: string,
	parse: (text: string) => Cursor | null,
	read: (after: Cursor) => Promise<Batch<Row>>
) {
	const after = parse(search.get('after') ?? '');
	if (after === null) return data({ kind: 'refused' } as const, { status: 400 });
	try {
		return { kind: 'rows', ...(await read(after)) } as const;
	} catch (e) {
		console.error(`reading more ${what} failed:`, e);
		return data({ kind: 'refused' } as const, { status: 500 });
	}
}
