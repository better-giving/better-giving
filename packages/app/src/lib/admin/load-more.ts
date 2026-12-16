import type { More } from '@better-giving/operator/components/data/DataTable';
import { useCallback, useState } from 'react';
import { type Batch, readNextBatch } from '$lib/next-batch';

// an admin list that comes a batch at a time: the screen's loader hands down the first batch and
// the cursor past it, and Load more under the table asks for the batch after the last row held.
//
// a loader that runs again while the screen stands (after a press, say) redraws the first batch
// from what it read and keeps every row held past it, each row once. a row that has moved or gone
// since it was read stays as it was read until the screen is opened again, or until the screen says
// what its own write made of it with `revise`.

type Listed<Row> = Batch<Row> & {
	/**
	 * what the list is read under: its keys (filters, order) as a search string, and the last write
	 * that may have added a row among those already read. a change starts the list over at the first
	 * batch, so that a row added there is reached by loading on.
	 */
	readonly under: string;
	/** the batch after `after`, or null where it could not be read. */
	readonly read: (after: string) => Promise<Batch<Row> | null>;
};

export function useLoadMore<Row extends { readonly id: string }, T extends number | undefined>({
	rows: first,
	next,
	total,
	under,
	read
}: Listed<Row> & { readonly total?: T }): {
	readonly rows: readonly Row[];
	readonly total: T;
	/** what `DataTable`'s `more` takes: null where every row is here. */
	readonly more: More | null;
	/** redraws a row past the first batch as `to` answers it, or drops it where that is null. */
	readonly revise: (id: string, to: (row: Row) => Row | null) => void;
} {
	const [list, setList] = useState<{
		under: string;
		held: Batch<Row> | null;
		status: 'idle' | 'failed' | Promise<Batch<Row> | null>;
	}>({ under, held: null, status: 'idle' });
	if (list.under !== under) setList({ under, held: null, status: 'idle' });
	const { held, status } = list;
	const state = typeof status === 'string' ? status : 'loading';

	const firstIds = new Set(first.map((row) => row.id));
	const rows =
		held === null ? first : [...first, ...held.rows.filter((row) => !firstIds.has(row.id))];
	const cursor = held === null ? next : held.next;

	const onLoad = async () => {
		if (state === 'loading' || cursor === null) return;
		const request = read(cursor);
		// keep the first batch from the press onward so a moderation that lands while the read
		// is pending can remove a row from it.
		setList((was) => ({ ...was, status: request, held: was.held ?? { rows: first, next } }));
		const batch = await request;
		setList((was) => {
			// the same filters can be applied again before an old read returns.
			if (was.status !== request || !was.held) return was;
			if (batch === null) return { ...was, status: 'failed' };
			// a row that moved down the list since it was read comes again in a later batch.
			const kept = was.held.rows;
			const keptIds = new Set(kept.map((row) => row.id));
			const added = batch.rows.filter((row) => !keptIds.has(row.id));
			return { under, status: 'idle', held: { ...batch, rows: [...kept, ...added] } };
		});
	};

	const revise = useCallback((id: string, to: (row: Row) => Row | null) => {
		setList((was) => {
			if (!was.held) return was;
			const rows = was.held.rows.flatMap((row) => (row.id === id ? (to(row) ?? []) : [row]));
			return { ...was, held: { ...was.held, rows } };
		});
	}, []);

	return {
		rows,
		// the first batch and the last one read each count the list, and either may be the newer.
		// neither is a floor for the rows drawn, which keep a row deleted since it was read.
		total: (total === undefined || held === null
			? total
			: Math.max(total, held.total ?? 0, rows.length)) as T,
		more: cursor === null ? null : { state, onLoad },
		revise
	};
}

/**
 * `useLoadMore`'s `read` over the route at `from`, which answers `{ kind: 'rows', … }`, sent `keys`:
 * the search string the first batch was read under.
 */
export function batchesFrom<Row>(from: string, keys: string): Listed<Row>['read'] {
	return (after) =>
		readNextBatch<Batch<Row> & { readonly kind: 'rows' }>(
			from,
			after,
			'rows',
			new URLSearchParams(keys)
		);
}
