import {
	type FilterOption,
	filter_param,
	parse_filter
} from '@better-giving/operator/registry/helpers/filter-params';

// an /admin table's column filters in the address, by the registry's rules
// (packages/operator/src/registry/helpers/filter-params.usage.md): one key per filter holding a
// comma list, a filter on its default left out. the loader reads a key with `readFilter` and the
// screen with `useTableFilters` ($lib/admin/table-filters.ts), both through `parse_filter`, so the
// two never disagree on what a hand-typed value means and an unknown one never reaches a query.
//
// a leaf both halves read: $lib/server's loaders and $lib/admin's screens import it, and it imports
// neither (./server/no-screen-imports.spec.ts).

/** one column filter: its address key, the column whose head holds it, its words and its values. */
export type FilterDef<K extends string = string> = {
	readonly param: string;
	readonly column: string;
	readonly label: string;
	readonly allLabel: string;
	readonly options: readonly FilterOption<K>[];
	/** the selection with no filter applied; `[]` is every row. */
	readonly defaultSel: readonly K[];
};

/** the keys a filter change drops: a new filter starts the list again. */
const PAGE_KEYS = ['cursor', 'page'] as const;

/** a filter's options: each of `values`, in its order, with the word `labels` gives it. */
export function filterOptions<K extends string>(
	values: readonly K[],
	labels: Readonly<Record<K, string>>
): FilterOption<K>[] {
	return values.map((value) => ({ value, label: labels[value] }));
}

/** `def`'s selection as `search` names it. */
export function readFilter<K extends string>(search: URLSearchParams, def: FilterDef<K>): K[] {
	return parse_filter(search.get(def.param), def.options, def.defaultSel);
}

/** whether any of `defs` is off its default in `search`. */
export function isFiltered(search: URLSearchParams, defs: readonly FilterDef[]): boolean {
	return defs.some(
		(def) => filter_param(readFilter(search, def), def.options, def.defaultSel) !== null
	);
}

/** `search` with `def` set to `next`, and the page keys dropped. */
export function withFilter<K extends string>(
	search: URLSearchParams,
	def: FilterDef<K>,
	next: readonly K[]
): URLSearchParams {
	const out = new URLSearchParams(search);
	const value = filter_param(next, def.options, def.defaultSel);
	if (value === null) out.delete(def.param);
	else out.set(def.param, value);
	for (const key of PAGE_KEYS) out.delete(key);
	return out;
}

/**
 * `defs`' keys in `search` and nothing else, each as `readFilter` reads it: what a read of the
 * list's next page sends, so it is narrowed as the first page was.
 */
export function filterSearch(search: URLSearchParams, defs: readonly FilterDef[]): URLSearchParams {
	return defs.reduce(
		(out, def) => withFilter(out, def, readFilter(search, def)),
		new URLSearchParams()
	);
}
