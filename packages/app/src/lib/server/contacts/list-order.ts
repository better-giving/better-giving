import { CONTACT_SORTS, CONTACT_VIEWS } from '../../contacts/sorts';
import type { ContactOrder } from './queries';

/** the order the donor list loads under when the address says nothing: the biggest donors first. */
const DEFAULT_ORDER: ContactOrder = { sort: 'given', dir: 'desc', view: 'all' };

/**
 * the order `search` asks for on /admin/donors, with anything it cannot answer for defaulted.
 *
 * nothing here refuses. it is an operator's own screen rather than the public API — where a 4xx
 * naming the offending value is the contract (CLAUDE.md → Boundaries) — and a value nobody could
 * have typed by accident still has a donor file behind it. a screen that answered a mistyped
 * `?sort=` with an error would be one an operator cannot get out of by pressing anything on it.
 *
 * `all` is what an absent `view` reads as: the whole file is the screen's own address and carries no
 * `view=` at all.
 */
export function readContactOrder(search: URLSearchParams): ContactOrder {
	const sort = search.get('sort');
	const dir = search.get('dir');
	const view = search.get('view');
	return {
		sort: CONTACT_SORTS.find((known) => known === sort) ?? DEFAULT_ORDER.sort,
		dir: dir === 'asc' || dir === 'desc' ? dir : DEFAULT_ORDER.dir,
		view: CONTACT_VIEWS.find((known) => known === view) ?? DEFAULT_ORDER.view
	};
}
