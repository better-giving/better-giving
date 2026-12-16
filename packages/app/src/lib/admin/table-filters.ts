import type { TableFilter } from '@better-giving/operator/components/data/ColumnFilter';
import type { FilterChip } from '@better-giving/operator/components/data/FilterChips';
import {
	filter_chips,
	filter_name,
	filter_param,
	select_all,
	toggle_value,
	without_value
} from '@better-giving/operator/registry/helpers/filter-params';
import { useLocation, useNavigation, useSearchParams } from 'react-router';
import { type FilterDef, readFilter, withFilter } from '$lib/table-filters';
import { useTips } from './use-tips';

// an /admin table's column filters on its screen: what `DataTable`'s `filtering` prop takes, built
// over the address. reading and writing the address is $lib/table-filters.ts, which the loaders
// read too.

/** what `DataTable`'s `filtering` prop takes. */
export type Filtering = {
	readonly filters: readonly TableFilter[];
	readonly chips: readonly FilterChip[];
	readonly onClear: () => void;
};

/**
 * the table's filters over `search`, each change handed to `go` as the next search. the All row is
 * ticked while every value shows, and mixed over a partial selection.
 */
export function tableFiltering(
	defs: readonly FilterDef[],
	search: URLSearchParams,
	go: (next: URLSearchParams) => void,
	disabled = false
): Filtering {
	const groups = defs.map((def) => ({ def, selected: readFilter(search, def) }));
	const filters = groups.map(({ def, selected }): TableFilter => {
		const { options, defaultSel } = def;
		const shown = selected.length === 0 ? defaultSel : selected;
		const every = shown.length === 0 || shown.length === options.length;
		return {
			param: def.param,
			disabled,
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
	useTips();
	const [search, setSearch] = useSearchParams();
	const { pathname } = useLocation();
	const navigation = useNavigation();
	const pending =
		navigation.state === 'loading' &&
		navigation.formMethod === undefined &&
		navigation.location.pathname === pathname
			? new URLSearchParams(navigation.location.search)
			: null;
	return tableFiltering(
		defs,
		pending ?? search,
		(next) => setSearch(next, { replace: true, preventScrollReset: true }),
		pending !== null
	);
}
