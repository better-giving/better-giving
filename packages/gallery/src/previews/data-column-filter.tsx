import type { TableFilter } from '@better-giving/operator/components/data/ColumnFilter';
import { ColumnFilter } from '@better-giving/operator/components/data/ColumnFilter';

/*
 * a card list has a labelled status button. a table keeps the method funnel in its header at
 * every width. only the last example holds its list open to show the choices under All methods.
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
				<ColumnFilter filter={STATUS} placement="toolbar" />
			</div>
			<div className="adm-actions">
				<ColumnFilter filter={METHOD} placement="head" />
			</div>
			<div className="adm-actions">
				<ColumnFilter filter={METHOD} placement="head" open />
			</div>
		</div>
	);
}
