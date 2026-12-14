import type { TableFilter } from '@better-giving/operator/components/data/ColumnFilter';
import type { FilterChip } from '@better-giving/operator/components/data/FilterChips';
import {
	type FilterOption,
	filter_chips,
	filter_name,
	filter_param,
	parse_filter,
	select_all,
	toggle_value,
	without_value
} from '@better-giving/operator/registry/helpers/filter-params';
import { useLocation, useNavigation, useSearchParams } from 'react-router';

// an /admin table's column filters in the address, by the registry's rules
// (packages/operator/src/registry/helpers/filter-params.usage.md): one key per filter holding a
// comma list, a filter on its default left out. the loader reads a key with `readFilter` and the
// screen with `useTableFilters`, both through `parse_filter`, so the two never disagree on what a
// hand-typed value means and an unknown one never reaches a query.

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

/** what `DataTable`'s `filtering` prop takes. */
export type Filtering = {
	readonly filters: readonly TableFilter[];
	readonly chips: readonly FilterChip[];
	readonly onClear: () => void;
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

function withFilter<K extends string>(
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

/**
 * the table's filters over `search`, each change handed to `go` as the next search. the All row is
 * ticked while every value shows, and mixed over a partial selection.
 */
export function tableFiltering(
	defs: readonly FilterDef[],
	search: URLSearchParams,
	go: (next: URLSearchParams) => void
): Filtering {
	const groups = defs.map((def) => ({ def, selected: readFilter(search, def) }));
	const filters = groups.map(({ def, selected }): TableFilter => {
		const { options, defaultSel } = def;
		const shown = selected.length === 0 ? defaultSel : selected;
		const every = shown.length === 0 || shown.length === options.length;
		return {
			param: def.param,
			column: def.column,
			label: def.label,
			allLabel: def.allLabel,
			options,
			selected,
			active: filter_param(selected, options, defaultSel) !== null,
			name: filter_name(def.label, selected, options, def.allLabel),
			all: every ? true : 'mixed',
			onToggle: (value, next) =>
				go(withFilter(search, def, toggle_value(selected, value, next, options, defaultSel))),
			onAll: () => go(withFilter(search, def, select_all(selected, options, defaultSel))),
			onRemove: (value) => go(withFilter(search, def, without_value(selected, value, defaultSel)))
		};
	});
	const chips = filter_chips(
		groups.map(({ def, selected }) => ({
			group: def.param,
			label: def.label,
			options: def.options,
			selected,
			default_sel: def.defaultSel,
			all_label: def.allLabel
		}))
	);
	return {
		filters,
		chips,
		onClear: () => go(defs.reduce((next, def) => withFilter(next, def, def.defaultSel), search))
	};
}

/**
 * `tableFiltering` over the current address. a change replaces the history entry and keeps the
 * scroll, so the table stays mounted under the chips whose focus rules need it.
 *
 * while a navigation to this same screen is loading (a tick whose loader has not answered), the
 * filters read that navigation's address instead: the list stays open as ticks apply, so a second
 * tick builds on the first rather than on the address before it, and the box shows the tick at
 * once. a submission is not a filter change and is read past.
 */
export function useTableFilters(defs: readonly FilterDef[]): Filtering {
	const [search, setSearch] = useSearchParams();
	const { pathname } = useLocation();
	const navigation = useNavigation();
	const pending =
		navigation.state === 'loading' &&
		navigation.formMethod === undefined &&
		navigation.location.pathname === pathname
			? new URLSearchParams(navigation.location.search)
			: null;
	return tableFiltering(defs, pending ?? search, (next) =>
		setSearch(next, { replace: true, preventScrollReset: true })
	);
}
