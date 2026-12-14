import { FREQUENCY_LABELS } from '@better-giving/form/v1';
import { type FilterDef, filterOptions, readFilter } from '../../admin/table-filters';
import { RECURRING_PLAN_STATUSES, RECURRING_STATUS_LABELS } from '../../recurring/statuses';
import { RECURRING_INTERVALS } from '../db/schema';
import type { RecurringListFilter } from './queries';

// the column filters on /admin/recurring, read from the address by its loader and handed to the
// screen whole: How often's values are `RECURRING_INTERVALS`, the schema's, which a component may
// not import.

const FREQUENCY = {
	param: 'frequency',
	column: 'often',
	label: 'How often',
	allLabel: 'All frequencies',
	options: filterOptions(RECURRING_INTERVALS, FREQUENCY_LABELS),
	defaultSel: []
} as const satisfies FilterDef;

const STATUS = {
	param: 'status',
	column: 'status',
	label: 'Status',
	allLabel: 'All statuses',
	options: filterOptions(RECURRING_PLAN_STATUSES, RECURRING_STATUS_LABELS),
	defaultSel: []
} as const satisfies FilterDef;

/** the recurring list's filters, in the order its columns stand. */
export const RECURRING_FILTERS = [FREQUENCY, STATUS] as const;

/** what `search` narrows the recurring list to. */
export function readRecurringFilter(search: URLSearchParams): Required<RecurringListFilter> {
	return { intervals: readFilter(search, FREQUENCY), statuses: readFilter(search, STATUS) };
}
