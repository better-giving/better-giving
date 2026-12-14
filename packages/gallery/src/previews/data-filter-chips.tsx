import type { FilterChip } from '@better-giving/operator/components/data/FilterChips';
import { FilterChips } from '@better-giving/operator/components/data/FilterChips';

/*
 * the active filters as chips, at the three shapes a group takes (the registry's `filter_chips`):
 * a value per chip with the group's name on the first, a group with every value as one All chip,
 * and a group of four values or more collapsed to "{n} selected". the second row is a single chip,
 * the shortest the row gets. a row with no chips is not drawn at all, so it has no specimen.
 */

const MANY: readonly FilterChip[] = [
	{
		group: 'status',
		value: 'pending',
		label: 'Awaiting payment',
		prefix: 'Status:',
		name: 'Awaiting payment'
	},
	{ group: 'status', value: 'failed', label: 'Failed', name: 'Failed' },
	{
		group: 'frequency',
		value: null,
		label: 'All frequencies',
		prefix: 'Frequency:',
		name: 'Frequency: All frequencies'
	},
	{
		group: 'method',
		value: null,
		label: '5 selected',
		prefix: 'Method:',
		name: 'Method: 5 selected'
	}
];

export default function DataFilterChipsPreview() {
	return (
		<div className="adm-stack">
			<FilterChips chips={MANY} onRemove={() => {}} onClear={() => {}} />
			<FilterChips chips={MANY.slice(0, 1)} onRemove={() => {}} onClear={() => {}} />
		</div>
	);
}
