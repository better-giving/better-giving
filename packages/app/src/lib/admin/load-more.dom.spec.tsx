import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Batch } from '$lib/next-batch';
import { useLoadMore } from './load-more';

// the rows a list holds as its batches arrive, across what a screen does meanwhile: a re-read of
// its first batch, a change of filter, a batch that arrives late or not at all.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Row = { readonly id: string; readonly word?: string };
type Props = Parameters<typeof useLoadMore<Row, number | undefined>>[0];

const rows = (...ids: string[]): Row[] => ids.map((id) => ({ id }));

/** the hook over `props`, which `rerender` changes, and what it last answered. */
function list(over: Partial<Props> = {}) {
	const props: Props = {
		rows: rows('a', 'b'),
		next: 'past-b',
		under: '',
		read: async () => null,
		...over
	};
	const seen: { now: ReturnType<typeof useLoadMore<Row, number | undefined>> } = {
		now: undefined as never
	};
	function Listed(given: Props) {
		seen.now = useLoadMore(given);
		return null;
	}
	const root = createRoot(document.createElement('div'));
	act(() => root.render(<Listed {...props} />));
	onTestFinished(() => act(() => root.unmount()));
	return {
		ids: () => seen.now.rows.map((r) => r.id),
		now: () => seen.now,
		load: () =>
			act(async () => {
				seen.now.more?.onLoad();
			}),
		rerender: (next: Partial<Props>) => {
			Object.assign(props, next);
			act(() => root.render(<Listed {...props} />));
		}
	};
}

/** a read that answers only when told to. */
function held() {
	let answer: (batch: Batch<Row> | null) => void = () => {};
	const read = vi.fn(
		() =>
			new Promise<Batch<Row> | null>((resolve) => {
				answer = resolve;
			})
	);
	return { read, arrive: (batch: Batch<Row> | null) => act(async () => answer(batch)) };
}

describe('useLoadMore', () => {
	it('appends each batch, asking for the next after the last one’s cursor, until none is left', async () => {
		const read = vi
			.fn<Props['read']>()
			.mockResolvedValueOnce({ rows: rows('c', 'd'), next: 'past-d' })
			.mockResolvedValueOnce({ rows: rows('e'), next: null });
		const { ids, now, load } = list({ read });

		await load();
		expect(ids()).toEqual(['a', 'b', 'c', 'd']);
		await load();

		expect(read.mock.calls).toEqual([['past-b'], ['past-d']]);
		expect(ids()).toEqual(['a', 'b', 'c', 'd', 'e']);
		expect(now().more).toBeNull();
	});

	it('offers nothing to load where the first batch is the whole list', () => {
		expect(list({ next: null }).now().more).toBeNull();
	});

	it('asks once while a batch is on its way', async () => {
		const { read, arrive } = held();
		const { now, load } = list({ read });

		await load();
		expect(now().more?.state).toBe('loading');
		await load();
		expect(read).toHaveBeenCalledOnce();

		await arrive({ rows: rows('c'), next: 'past-c' });
		expect(now().more?.state).toBe('idle');
	});

	it('keeps its rows and its place when a batch could not be read, and asks for it again', async () => {
		const read = vi
			.fn<Props['read']>()
			.mockResolvedValueOnce(null)
			.mockResolvedValueOnce({ rows: rows('c'), next: null });
		const { ids, now, load } = list({ read });

		await load();
		expect(now().more?.state).toBe('failed');
		expect(ids()).toEqual(['a', 'b']);
		await load();

		expect(read).toHaveBeenLastCalledWith('past-b');
		expect(ids()).toEqual(['a', 'b', 'c']);
	});

	it('redraws the first batch from a re-read and keeps every row past it once', async () => {
		const { ids, now, load, rerender } = list({
			read: async () => ({ rows: rows('c'), next: 'past-c' })
		});
		await load();

		// a row added since pushes `b` out of the first batch, and `a` has changed.
		rerender({ rows: [{ id: 'new' }, { id: 'a', word: 'changed' }], next: 'past-a' });

		expect(ids()).toEqual(['new', 'a', 'b', 'c']);
		expect(now().rows[1]?.word).toBe('changed');
	});

	it('keeps a row once where a later batch brings it again', async () => {
		// `b` moved down the list after it was read.
		const read = vi
			.fn<Props['read']>()
			.mockResolvedValueOnce({ rows: rows('c', 'd'), next: 'past-d' })
			.mockResolvedValueOnce({ rows: rows('b', 'c', 'e'), next: null });
		const { ids, load } = list({ read });

		await load();
		await load();

		expect(ids()).toEqual(['a', 'b', 'c', 'd', 'e']);
	});

	it('redraws a row past the first batch as it is revised, and drops one revised to nothing', async () => {
		const { ids, now, load } = list({
			read: async () => ({ rows: rows('c', 'd'), next: 'past-d' })
		});
		await load();

		act(() => now().revise('c', (row) => ({ ...row, word: 'hidden' })));
		act(() => now().revise('d', () => null));

		expect(ids()).toEqual(['a', 'b', 'c']);
		expect(now().rows[2]?.word).toBe('hidden');
		expect(now().more).not.toBeNull();
	});

	it('starts over at the first batch when the keys it was read under change', async () => {
		const read = vi.fn<Props['read']>(async () => ({ rows: rows('c'), next: 'past-c' }));
		const { ids, load, rerender } = list({ read });
		await load();

		rerender({ rows: rows('x'), next: 'past-x', under: 'status=failed' });
		expect(ids()).toEqual(['x']);

		await load();
		expect(read).toHaveBeenLastCalledWith('past-x');
	});

	it('drops a batch that arrives after the keys it was asked under changed', async () => {
		const { read, arrive } = held();
		const { ids, now, load, rerender } = list({ read });
		await load();

		rerender({ rows: rows('x'), next: 'past-x', under: 'status=failed' });
		await arrive({ rows: rows('c'), next: null });

		expect(ids()).toEqual(['x']);
		expect(now().more?.state).toBe('idle');
	});

	it('ignores a late third batch after a filter is applied and cleared', async () => {
		const { read, arrive } = held();
		const { ids, now, load, rerender } = list({ read });
		await load();
		await arrive({ rows: rows('c', 'd'), next: 'past-d' });
		await load();

		rerender({ rows: rows('x'), under: 'status=failed' });
		rerender({ rows: rows('a', 'b'), under: '' });
		await arrive({ rows: rows('e'), next: null });

		expect(ids()).toEqual(['a', 'b']);
		expect(now().more?.state).toBe('idle');
		await load();
		expect(read).toHaveBeenLastCalledWith('past-b');
		await arrive({ rows: rows('c', 'd'), next: 'past-d' });
		expect(ids()).toEqual(['a', 'b', 'c', 'd']);
	});

	it('keeps a moderated row out when the first Load more finishes after the write', async () => {
		const { read, arrive } = held();
		const { ids, now, load, rerender } = list({ read, under: 'standing=shown' });
		await load();
		rerender({ rows: rows('a', 'c'), next: 'past-c' });
		act(() => now().revise('b', () => null));
		await arrive({ rows: rows('c', 'd'), next: null });

		expect(ids()).toEqual(['a', 'c', 'd']);
		expect(now().more).toBeNull();
	});

	it('counts by the newer of two totals, and never below the rows it holds', async () => {
		const { now, load, rerender } = list({
			total: 3,
			read: async () => ({ rows: rows('c', 'd'), next: null, total: 4 })
		});
		expect(now().total).toBe(3);
		await load();
		expect(now().total).toBe(4);

		rerender({ rows: rows('new', 'a'), total: 4 });
		expect(now().total).toBe(5);
	});
});
