import { describe, expect, it } from 'vitest';
import {
	type FilterDef,
	filterOptions,
	filterSearch,
	isFiltered,
	readFilter
} from '$lib/table-filters';
import { tableFiltering } from './table-filters';

const STATUS: FilterDef<'pending' | 'paid' | 'failed'> = {
	param: 'status',
	column: 'status',
	label: 'Status',
	allLabel: 'All statuses',
	options: [
		{ value: 'pending', label: 'Pending' },
		{ value: 'paid', label: 'Paid' },
		{ value: 'failed', label: 'Failed' }
	],
	defaultSel: []
};

const METHOD: FilterDef<'card' | 'cash'> = {
	param: 'method',
	column: 'paidWith',
	label: 'Paid with',
	allLabel: 'All payment methods',
	options: [
		{ value: 'card', label: 'Card' },
		{ value: 'cash', label: 'Cash' }
	],
	defaultSel: []
};

/** the table's filtering over `search`, and the searches its callbacks navigate to, in order. */
function over(search: string) {
	const went: string[] = [];
	const filtering = tableFiltering([STATUS, METHOD], new URLSearchParams(search), (next) =>
		went.push(next.toString())
	);
	return { filtering, went };
}

describe('readFilter', () => {
	it('reads a hand-typed value: trimmed, lowercased, unknown dropped, each once, in option order', () => {
		const search = new URLSearchParams('status= FAILED,bogus,pending,failed');
		expect(readFilter(search, STATUS)).toEqual(['pending', 'failed']);
	});

	it('reads `all` and every value as no filter, since the default is every row', () => {
		expect(readFilter(new URLSearchParams('status=all'), STATUS)).toEqual([]);
		expect(readFilter(new URLSearchParams('status=paid,pending,failed'), STATUS)).toEqual([]);
		expect(readFilter(new URLSearchParams(''), STATUS)).toEqual([]);
	});
});

describe('isFiltered', () => {
	it('is true while any filter is off its default, whatever else the search holds', () => {
		expect(isFiltered(new URLSearchParams('status=failed'), [STATUS, METHOD])).toBe(true);
		expect(isFiltered(new URLSearchParams('status=all&method=bogus&tab=x'), [STATUS, METHOD])).toBe(
			false
		);
	});
});

describe('filterSearch', () => {
	it('keeps only the filter keys, each as its value reads, a default left out', () => {
		const search = new URLSearchParams('status=FAILED,bogus,failed&method=all&cursor=c&tab=x');
		expect(filterSearch(search, [STATUS, METHOD]).toString()).toBe('status=failed');
	});
});

describe('filterOptions', () => {
	it('pairs each value with its word, in the values’ order', () => {
		expect(filterOptions(['b', 'a'] as const, { a: 'A', b: 'B' })).toEqual([
			{ value: 'b', label: 'B' },
			{ value: 'a', label: 'A' }
		]);
	});
});

describe('tableFiltering', () => {
	it('states a filter on its default as inactive, its All row ticked, with no chip', () => {
		const { filtering } = over('');
		expect(filtering.chips).toEqual([]);
		expect(filtering.filters[0]).toMatchObject({
			param: 'status',
			column: 'status',
			label: 'Status',
			allLabel: 'All statuses',
			selected: [],
			active: false,
			all: true,
			name: 'Status filter: All statuses'
		});
	});

	it('states a partial selection as active, its All row mixed, with a chip per value', () => {
		const { filtering } = over('status=pending,failed');
		expect(filtering.filters[0]).toMatchObject({
			selected: ['pending', 'failed'],
			active: true,
			all: 'mixed',
			name: 'Status filter: Pending, Failed'
		});
		expect(filtering.chips.map((c) => [c.group, c.value, c.prefix])).toEqual([
			['status', 'pending', 'Status:'],
			['status', 'failed', undefined]
		]);
	});

	it('writes a tick into the search, dropping the page and keeping the other filters', () => {
		const { filtering, went } = over('method=cash&cursor=abc&page=3&tab=x');
		filtering.filters[0]?.onToggle('failed', true);
		expect(went).toEqual(['method=cash&tab=x&status=failed']);
	});

	it('leaves a filter back on its default out of the search', () => {
		const { filtering, went } = over('status=failed');
		filtering.filters[0]?.onToggle('failed', false);
		filtering.filters[0]?.onAll();
		expect(went).toEqual(['', '']);
	});

	it('removes one value at its chip, and the whole group at a null chip', () => {
		const { filtering, went } = over('status=pending,failed&method=card');
		filtering.filters[0]?.onRemove('pending');
		filtering.filters[0]?.onRemove(null);
		expect(went).toEqual(['status=failed&method=card', 'method=card']);
	});

	it('clears every filter and leaves other keys alone', () => {
		const { filtering, went } = over('status=pending&method=card&tab=x&cursor=c');
		filtering.onClear();
		expect(went).toEqual(['tab=x']);
	});
});
