import type { EditableFormStatus } from '../../forms/statuses';
import { type FilterDef, filterOptions, readFilter } from '../../table-filters';

// the forms list's one column filter, at /admin/forms and its Load more. the address says the words
// the screen does, `?status=active`, and the read is by the stored ones.

const STORED = { active: 'live', inactive: 'draft' } as const satisfies Record<
	string,
	EditableFormStatus
>;

const STATUS = {
	param: 'status',
	column: 'status',
	label: 'Status',
	allLabel: 'All',
	options: filterOptions(['active', 'inactive'], { active: 'Active', inactive: 'Inactive' }),
	defaultSel: []
} as const satisfies FilterDef<keyof typeof STORED>;

export const FORM_FILTERS = [STATUS] as const;

/** the statuses `search` narrows the forms list to, as `form.status` stores them; none is every form. */
export function readFormFilter(search: URLSearchParams): { statuses: EditableFormStatus[] } {
	return { statuses: readFilter(search, STATUS).map((value) => STORED[value]) };
}
