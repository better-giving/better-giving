import type { TableFilter } from '@better-giving/operator/components/data/ColumnFilter';
import { ColumnFilter } from '@better-giving/operator/components/data/ColumnFilter';

/*
 * one filter in both of its placements, at each state its All row takes. column-filter-css shows
 * the funnel from 48rem and the toolbar trigger under it, so at any one width only one of each
 * pair is drawn here: narrow the page past 48rem to see the other.
 *
 * the first pair is off its default with part of the list ticked, so the funnel is filled and the
 * All row is mixed; the second is a filter whose default is every value, so its All row is ticked
 * and nothing else is. the third is that list held open, a panel being the one state no press
 * reaches on a page that has to stay readable, with its values in the scroller under the All row.
 */

const STATUS: TableFilter = {
	param: 'status',
	column: 'status',
	label: 'Status',
	allLabel: 'All statuses',
	options: [
		{ value: 'paid', label: 'Paid' },
		{ value: 'pending', label: 'Awaiting payment' },
		{ value: 'failed', label: 'Failed' },
		{ value: 'refunded', label: 'Refunded' }
	],
	selected: ['pending', 'failed'],
	active: true,
	name: 'Status filter: Awaiting payment, Failed',
	all: 'mixed',
	onToggle: () => {},
	onAll: () => {},
	onRemove: () => {}
};

const METHOD: TableFilter = {
	param: 'method',
	column: 'method',
	label: 'Method',
	allLabel: 'All methods',
	options: [
		{ value: 'card', label: 'Card' },
		{ value: 'bank', label: 'Bank transfer' },
		{ value: 'paypal', label: 'PayPal' },
		{ value: 'venmo', label: 'Venmo' },
		{ value: 'daf', label: 'Donor-advised fund' },
		{ value: 'crypto', label: 'Crypto' },
		{ value: 'stock', label: 'Stock' },
		{ value: 'cheque', label: 'Cheque' },
		{ value: 'cash', label: 'Cash' }
	],
	selected: [],
	active: false,
	name: 'Method filter: All methods',
	all: true,
	onToggle: () => {},
	onAll: () => {},
	onRemove: () => {}
};

export default function DataColumnFilterPreview() {
	return (
		<div className="adm-stack">
			<div className="adm-actions">
				<ColumnFilter filter={STATUS} placement="head" />
				<ColumnFilter filter={STATUS} placement="toolbar" />
			</div>
			<div className="adm-actions">
				<ColumnFilter filter={METHOD} placement="head" />
				<ColumnFilter filter={METHOD} placement="toolbar" />
			</div>
			<div className="adm-actions">
				<ColumnFilter filter={METHOD} placement="head" open />
				<ColumnFilter filter={METHOD} placement="toolbar" open />
			</div>
		</div>
	);
}
