import { act } from 'react';
import { expect, it } from 'vitest';
import { DataTable, type Filtering } from '../components/data/DataTable.jsx';
import { mount } from '../components/render.testing';

function filter(param: string, label: string, active = false): Filtering['filters'][number] {
	return {
		param,
		column: param,
		label,
		allLabel: 'All',
		options: [
			{ value: 'a', label: 'A' },
			{ value: 'b', label: 'B' }
		],
		selected: active ? ['a'] : [],
		active,
		name: `${label} filter: ${active ? 'A' : 'All'}`,
		all: active ? 'mixed' : true,
		onToggle: () => {},
		onAll: () => {},
		onRemove: () => {}
	};
}

const CHIP = { group: 'status', value: 'a', label: 'A', prefix: 'Status:', name: 'A' };

it('returns focus to the matching column after removing the last active filter', async () => {
	const filtering = (active: boolean): Filtering => ({
		filters: [filter('method', 'Method'), filter('status', 'Status', active)],
		chips: active ? [CHIP] : [],
		onClear: () => {}
	});
	const props = {
		caption: '1 gift.',
		captionHidden: true,
		columns: [
			{ key: 'method', label: 'Method' },
			{ key: 'status', label: 'Status' }
		],
		rows: [{ id: 'gift-ada', cells: { method: 'Card', status: 'Completed' } }]
	};
	const { root, again } = mount(DataTable, {
		...props,
		filtering: filtering(true)
	});

	act(() => root.querySelector<HTMLButtonElement>('[data-chip-remove]')?.click());
	await act(async () => {
		again({ ...props, filtering: filtering(false) });
	});

	expect(root.querySelector('[data-chip-remove]')).toBeNull();
	expect(document.activeElement).toBe(root.querySelector('thead [data-filter-trigger="status"]'));
});
