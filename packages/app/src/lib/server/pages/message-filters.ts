import { type FilterDef, filterOptions, readFilter } from '../../admin/table-filters';
import { LISTED_STANDING_LABELS, LISTED_STANDINGS } from '../../donate/messages';
import type { MessageStanding } from './messages';

// the column filter on /admin/donations/messages, read from the address by the screen's loader and
// by Show older messages' (routes/_app.admin.donations.messages.older.ts), so an older page
// continues the first, and handed to the screen whole.

/**
 * the filter's own words for each standing. not the cells' `LISTED_STANDING_LABELS`: the filter
 * is named after its column, On the page, and a chip reads "{name}: {value}", so the cell's
 * "On the page" there would read the column's name twice.
 */
const STANDING_FILTER_LABELS: Record<(typeof LISTED_STANDINGS)[number], string> = {
	shown: 'Shown',
	hidden: LISTED_STANDING_LABELS.hidden
};

const STANDING = {
	param: 'standing',
	column: 'standing',
	label: 'On the page',
	allLabel: 'All messages',
	options: filterOptions(LISTED_STANDINGS, STANDING_FILTER_LABELS),
	defaultSel: []
} as const satisfies FilterDef;

/** the public messages list's filters, in the order its columns stand. */
export const MESSAGE_FILTERS = [STANDING] as const;

/** the standings `search` narrows the public messages list to; empty is every listed message. */
export function readMessageStandings(search: URLSearchParams): MessageStanding[] {
	return readFilter(search, STANDING);
}
