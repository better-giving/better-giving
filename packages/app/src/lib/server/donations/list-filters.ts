import { type FilterDef, filterOptions, readFilter } from '../../table-filters';
import { DONATION_STATUS_LABELS, DONATION_STATUSES } from '../../donations/statuses';
import { MATCH_FILTER_LABELS, MATCH_FILTERS } from '../../matching/status';
import { PAYMENT_METHODS } from '../db/schema';
import type { DonationListFilter } from './queries';
import { RAIL_LABELS } from './rails';

// the column filters on /admin/donations, read from the address by its loader and handed to the
// screen whole: Method's words are `RAIL_LABELS`, which a component may not import.

const STATUS = {
	param: 'status',
	column: 'status',
	label: 'Status',
	allLabel: 'All statuses',
	options: filterOptions(DONATION_STATUSES, DONATION_STATUS_LABELS),
	defaultSel: []
} as const satisfies FilterDef;

const MATCH = {
	param: 'match',
	column: 'match',
	label: 'Match',
	allLabel: 'All match statuses',
	options: filterOptions(MATCH_FILTERS, MATCH_FILTER_LABELS),
	defaultSel: []
} as const satisfies FilterDef;

/** a gift with neither an attempt nor a chosen rail has none, so any selection here leaves it out. */
const METHOD = {
	param: 'method',
	column: 'method',
	label: 'Method',
	allLabel: 'All payment methods',
	options: filterOptions(PAYMENT_METHODS, RAIL_LABELS),
	defaultSel: []
} as const satisfies FilterDef;

/** the gifts list's filters, in the order its columns stand. */
export const GIFT_FILTERS = [METHOD, MATCH, STATUS] as const;

/** what `search` narrows the gifts list to. */
export function readGiftFilter(search: URLSearchParams): Required<DonationListFilter> {
	return {
		statuses: readFilter(search, STATUS),
		matches: readFilter(search, MATCH),
		methods: readFilter(search, METHOD)
	};
}
