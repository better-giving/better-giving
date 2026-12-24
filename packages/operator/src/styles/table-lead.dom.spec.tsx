import { act } from 'react';
import { expect, it } from 'vitest';
import { DataTable, type Filtering } from '../components/data/DataTable.jsx';
import { mount } from '../components/render.testing';

const FILTERS: Filtering = {
	filters: [
		{
			param: 'status',
			column: 'status',
			label: 'Status',
			allLabel: 'All statuses',
			options: [{ value: 'a', label: 'A' }],
			selected: [],
			active: false,
			name: 'Status filter: All statuses',
			all: true,
			onToggle: () => {},
			onAll: () => {},
			onRemove: () => {}
		}
	],
	chips: [],
	onClear: () => {}
};

const CHIP = { group: 'status', value: 'a', label: 'A', prefix: 'Status:', name: 'A' };

it('returns focus to the column header after removing the last active filter', async () => {
	const props = {
		caption: '1 gift.',
		captionHidden: true,
		columns: [
			{ key: 'donor', label: 'Donor' },
			{ key: 'status', label: 'Status' }
		],
		rows: [{ id: 'gift-ada', cells: { donor: 'Ada Lovelace', status: 'Completed' } }]
	};
	const { root, again } = mount(DataTable, {
		...props,
		filtering: { ...FILTERS, chips: [CHIP] }
	});

	act(() => root.querySelector<HTMLButtonElement>('[data-chip-remove]')?.click());
	await act(async () => {
		again({ ...props, filtering: { ...FILTERS, chips: [] } });
	});

	expect(root.querySelector('[data-chip-remove]')).toBeNull();
	expect(document.activeElement).toBe(root.querySelector('thead [data-filter-trigger="status"]'));
});
