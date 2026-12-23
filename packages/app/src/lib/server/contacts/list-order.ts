import {
	CONTACT_SORTS,
	type ContactSort,
	type SortDir,
	SUBSCRIBER_SORTS,
	type SubscriberSort
} from '../../contacts/sorts';

/** which column a list is read by, and which way. */
export type ListOrder<Sort extends string> = { sort: Sort; dir: SortDir };

const OVER = { asc: 'desc', desc: 'asc' } as const;

/**
 * the order `search` asks for on /admin/donors, with anything it cannot answer for defaulted: the
 * biggest donors first.
 *
 * nothing here refuses. it is an operator's own screen rather than the public API — where a 4xx
 * naming the offending value is the contract (CLAUDE.md → Boundaries) — and a value nobody could
 * have typed by accident still has a donor file behind it. a screen that answered a mistyped
 * `?sort=` with an error would be one an operator cannot get out of by pressing anything on it.
 */
export function readContactOrder(search: URLSearchParams): ListOrder<ContactSort> {
	return readOrder(search, CONTACT_SORTS, 'given');
}

/** the same for /admin/donors/subscribers, which starts at the most billed this month. */
export function readSubscriberOrder(search: URLSearchParams): ListOrder<SubscriberSort> {
	return readOrder(search, SUBSCRIBER_SORTS, 'billedMonth');
}

function readOrder<Sort extends string>(
	search: URLSearchParams,
	sorts: readonly Sort[],
	first: Sort
): ListOrder<Sort> {
	const sort = search.get('sort');
	const dir = search.get('dir');
	return {
		sort: sorts.find((known) => known === sort) ?? first,
		dir: dir === 'asc' || dir === 'desc' ? dir : 'desc'
	};
}

/**
 * where a press on each head of the list at `screen` goes: the sorted column turns over, and any
 * other starts at its highest.
 */
export function sortLinks<Sort extends string>(
	screen: string,
	sorts: readonly Sort[],
	order: ListOrder<Sort>
): Record<Sort, string> {
	return Object.fromEntries(
		sorts.map((key) => [
			key,
			`${screen}?sort=${key}&dir=${key === order.sort ? OVER[order.dir] : 'desc'}`
		])
	) as Record<Sort, string>;
}
