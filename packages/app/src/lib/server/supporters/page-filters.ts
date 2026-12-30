import { type FilterDef, filterOptions, readFilter } from '../../table-filters';
import { SUPPORTER_PAGE_STATUS_WORDS } from '../../supporters/page-status';
import { REVIEW_STATES, type ReviewState } from '../../supporters/page-status';

// the filter on /admin/campaigns?tab=supporters, read from the address by the Campaigns
// loader and by Load more's (routes/_app.admin.campaigns.supporter-pages.more.ts), so a later
// batch continues the first, and handed to the screen whole.
//

const STATUS = {
	param: 'status',
	column: 'status',
	label: 'Status',
	allLabel: 'All statuses',
	options: filterOptions(
		REVIEW_STATES,
		SUPPORTER_PAGE_STATUS_WORDS satisfies Record<ReviewState, string>
	),
	defaultSel: []
} as const satisfies FilterDef;

/** the supporter campaigns list's filters. */
export const SUPPORTER_PAGE_FILTERS = [STATUS] as const;

/** the statuses `search` narrows the supporter campaigns list to; empty is every page. */
export function readSupporterPageStatuses(search: URLSearchParams): ReviewState[] {
	return readFilter(search, STATUS);
}
