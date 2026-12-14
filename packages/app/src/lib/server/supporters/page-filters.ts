import { type FilterDef, filterOptions, readFilter } from '../../admin/table-filters';
import { SUPPORTER_PAGE_STATUS_WORDS } from '../../supporters/page-status';
import { SUPPORTER_PAGE_STATUSES, type SupporterPageStatus } from '../db/schema';

// the column filter on /admin/campaigns?tab=supporters, read from the address by the Campaigns
// loader and by Show more pages' (routes/_app.admin.campaigns.supporter-pages.more.ts), so a later
// batch continues the first, and handed to the screen whole.
//
// it filters the lifecycle the column's word is drawn from. a hidden page draws Hidden over its
// lifecycle word, and is kept under that lifecycle all the same.

const STATUS = {
	param: 'status',
	column: 'status',
	label: 'Status',
	allLabel: 'All statuses',
	options: filterOptions(
		SUPPORTER_PAGE_STATUSES,
		SUPPORTER_PAGE_STATUS_WORDS satisfies Record<SupporterPageStatus, string>
	),
	defaultSel: []
} as const satisfies FilterDef;

/** the supporter pages list's filters, in the order its columns stand. */
export const SUPPORTER_PAGE_FILTERS = [STATUS] as const;

/** the statuses `search` narrows the supporter pages list to; empty is every page. */
export function readSupporterPageStatuses(search: URLSearchParams): SupporterPageStatus[] {
	return readFilter(search, STATUS);
}
