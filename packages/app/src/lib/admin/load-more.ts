import type { More } from '@better-giving/operator/components/data/DataTable';
import { useCallback, useEffect, useRef, useState } from 'react';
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
	// the first batch as it stood when the next was asked for, then every row brought since, so a
	// row a later first batch no longer reaches stays listed.
	const [held, setHeld] = useState<Batch<Row> | null>(null);
	const [state, setState] = useState<More['state']>('idle');
	const [heldUnder, setHeldUnder] = useState(under);
	if (heldUnder !== under) {
		setHeldUnder(under);
		setHeld(null);
		setState('idle');
	}
	// the keys drawn under now: a batch asked for under others is dropped when it arrives.
	const drawnUnder = useRef(under);
	useEffect(() => {
		drawnUnder.current = under;
	}, [under]);

	const firstIds = new Set(first.map((row) => row.id));
	const rows =
		held === null ? first : [...first, ...held.rows.filter((row) => !firstIds.has(row.id))];
	const cursor = held === null ? next : held.next;

	const onLoad = async () => {
		if (state === 'loading' || cursor === null) return;
		setState('loading');
		const batch = await read(cursor);
		if (drawnUnder.current !== under) return;
		if (batch === null) {
			setState('failed');
			return;
		}
		setHeld((was) => {
			const kept = was?.rows ?? first;
			// a row that moved down the list since it was read comes again in a later batch.
			const keptIds = new Set(kept.map((row) => row.id));
			return { ...batch, rows: [...kept, ...batch.rows.filter((row) => !keptIds.has(row.id))] };
		});
		setState('idle');
	};

	const revise = useCallback((id: string, to: (row: Row) => Row | null) => {
		setHeld(
			(was) =>
				was && {
					...was,
					rows: was.rows.flatMap((row) => (row.id === id ? (to(row) ?? []) : [row]))
				}
		);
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
