import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { mount, render } from '../render.testing';
import { Mark } from '../status/Mark.jsx';
import { type FilterChip, FilterChips, type FilterChipsProps } from './FilterChips.jsx';

// the active filters as filter-chips-css chips (packages/operator/src/registry/styles/
// filter-chips-css.usage.md): a named group, a chip per value with the group's name on its first,
// Clear filters last, no row at all on the defaults, and the focus the item's Focus section owes
// after a × and after Clear filters.

/** status off its default with two values, and method collapsed to one chip for the whole group. */
const CHIPS: readonly FilterChip[] = [
	{
		group: 'status',
		value: 'pending',
		label: 'Awaiting payment',
		prefix: 'Status:',
		name: 'Awaiting payment'
	},
	{ group: 'status', value: 'failed', label: 'Failed', name: 'Failed' },
	{
		group: 'method',
		value: null,
		label: '4 selected',
		prefix: 'Method:',
		name: 'Method: 4 selected'
	}
];

const quiet: Pick<FilterChipsProps, 'onRemove' | 'onClear'> = {
	onRemove: () => {},
	onClear: () => {}
};

/** a filter's toolbar trigger standing in the page, as a table draws it, for focus to land on. */
function trigger(group: string): HTMLButtonElement {
	const button = document.createElement('button');
	button.type = 'button';
	button.dataset.filterTrigger = group;
	document.body.append(button);
	return button;
}

describe('the chips row', () => {
	it('is a named group of chips, Clear filters last', () => {
		const root = render(FilterChips, { chips: CHIPS, ...quiet });
		const row = root.firstElementChild;

		expect(row?.getAttribute('class')).toBe('ds-filter-chips');
		expect(row?.getAttribute('role')).toBe('group');
		expect(row?.getAttribute('aria-label')).toBe('Active filters');
		expect([...(row?.children ?? [])].map((child) => child.getAttribute('class'))).toEqual([
			'ds-filter-chip',
			'ds-filter-chip',
			'ds-filter-chip',
			'ds-text-btn ds-text-btn-primary ds-text-btn-sm adm-filterpress'
		]);
		expect(row?.lastElementChild?.textContent).toBe('Clear filters');
		expect(row?.lastElementChild?.hasAttribute('data-clear')).toBe(true);
	});

	it('takes the caller’s placement class beside its own', () => {
		const root = render(FilterChips, { chips: CHIPS, className: 'adm-tablechips', ...quiet });

		expect(root.firstElementChild?.getAttribute('class')).toBe('ds-filter-chips adm-tablechips');
	});

	it('keeps the group’s name and its space inside the prefix, on the first chip of each group', () => {
		const root = render(FilterChips, { chips: CHIPS, ...quiet });
		const texts = [...root.querySelectorAll('.ds-filter-chip')].map(
			(chip) => chip.firstElementChild
		);

		expect(texts.map((text) => text?.textContent)).toEqual([
			'Status: Awaiting payment',
			'Failed',
			'Method: 4 selected'
		]);
		expect(
			texts.map((text) => text?.querySelector('.ds-filter-chip-pre')?.textContent ?? null)
		).toEqual(['Status: ', null, 'Method: ']);
	});

	it('names each × for its value, with the x glyph out of the tree', () => {
		const root = render(FilterChips, { chips: CHIPS, ...quiet });
		const removes = [...root.querySelectorAll('[data-chip-remove]')];

		expect(removes.map((remove) => remove.getAttribute('aria-label'))).toEqual([
			'Remove filter: Awaiting payment',
			'Remove filter: Failed',
			'Remove filter: Method: 4 selected'
		]);
		expect(removes[0]?.getAttribute('class')).toBe('ds-icon-bare ds-icon-bare-xs adm-filterpress');
		expect(removes[0]?.querySelector('svg')?.innerHTML).toBe(
			render(Mark, { name: 'x' }).querySelector('svg')?.innerHTML
		);
		expect(removes[0]?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
	});

	it('is left out while every filter is on its default', () => {
		const root = render(FilterChips, { chips: [], ...quiet });

		expect(root.innerHTML).toBe('');
	});

	it('hands the screen the chip a × removes, and Clear filters', () => {
		const onRemove = vi.fn();
		const onClear = vi.fn();
		const root = render(FilterChips, { chips: CHIPS, onRemove, onClear });

		act(() => (root.querySelectorAll('[data-chip-remove]')[2] as HTMLElement).click());
		act(() => (root.querySelector('[data-clear]') as HTMLElement).click());

		expect(onRemove.mock.calls).toEqual([[CHIPS[2]]]);
		expect(onClear).toHaveBeenCalledTimes(1);
	});
});

describe('focus after a ×', () => {
	it('waits for the chips to change, then takes the × at the removed chip’s index', () => {
		const { root, again } = mount(FilterChips, { chips: CHIPS, ...quiet });
		const first = root.querySelectorAll('[data-chip-remove]')[0] as HTMLElement;
		act(() => first.focus());

		act(() => first.click());
		// a redraw with the same chips is not the answer arriving: focus stays where the press left it.
		again({ chips: [...CHIPS], ...quiet });
		expect(document.activeElement).toBe(first);

		again({ chips: CHIPS.slice(1), ...quiet });
		expect(document.activeElement).toBe(root.querySelectorAll('[data-chip-remove]')[0]);
		expect(document.activeElement?.getAttribute('aria-label')).toBe('Remove filter: Failed');
	});

	it('takes Clear filters where no × stands at that index any more', () => {
		const { root, again } = mount(FilterChips, { chips: CHIPS, ...quiet });

		act(() => (root.querySelectorAll('[data-chip-remove]')[2] as HTMLElement).click());
		again({ chips: CHIPS.slice(0, 2), ...quiet });

		expect(document.activeElement).toBe(root.querySelector('[data-clear]'));
	});

	it('takes the filter’s own control once the last chip goes and the row with it', () => {
		const control = trigger('method');
		const { root, again } = mount(FilterChips, { chips: CHIPS.slice(2), ...quiet });

		act(() => (root.querySelector('[data-chip-remove]') as HTMLElement).click());
		again({ chips: [], ...quiet });

		expect(root.innerHTML).toBe('');
		expect(document.activeElement).toBe(control);
		control.remove();
	});
});

describe('focus after Clear filters', () => {
	it('lands on a filter control before the screen clears', () => {
		const control = trigger('status');
		let focusedWhenCleared: Element | null = null;
		const root = render(FilterChips, {
			chips: CHIPS,
			onRemove: () => {},
			onClear: () => {
				focusedWhenCleared = document.activeElement;
			}
		});

		act(() => (root.querySelector('[data-clear]') as HTMLElement).click());

		expect(focusedWhenCleared).toBe(control);
		control.remove();
	});
});
