import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { mount, render } from '../render.testing';
import { Mark } from '../status/Mark.jsx';
import { ColumnFilter, type TableFilter } from './ColumnFilter.jsx';

// a column filter on column-filter-css: the funnel and the toolbar trigger are one filter in two
// placements, the list is a menu-css panel of check rows under an All row, and a tick hands the
// screen its callback without closing the list (packages/operator/src/registry/styles/
// column-filter-css.usage.md). the list is portalled to the body, so it is read off `document`.

async function press(key: string): Promise<void> {
	await act(async () => {
		document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
	});
}

/** the gifts screen's status filter with two of three values ticked, off its default. */
function status(over: Partial<TableFilter> = {}): TableFilter {
	return {
		param: 'status',
		column: 'status',
		label: 'Status',
		allLabel: 'All statuses',
		options: [
			{ value: 'paid', label: 'Paid' },
			{ value: 'pending', label: 'Awaiting payment' },
			{ value: 'failed', label: 'Failed' }
		],
		selected: ['pending', 'failed'],
		active: true,
		name: 'Status filter: Awaiting payment, Failed',
		all: 'mixed',
		onToggle: () => {},
		onAll: () => {},
		onRemove: () => {},
		...over
	};
}

/** the list a trigger controls. */
function listOf(trigger: Element | null): HTMLElement {
	const id = trigger?.getAttribute('aria-controls') ?? '';
	const list = document.getElementById(id);
	if (list === null) throw new Error('the trigger controls no list in the document');
	return list;
}

/** the svg one mark draws. */
function glyph(name: 'funnel' | 'chevron-down'): string | undefined {
	return render(Mark, { name }).querySelector('svg')?.innerHTML;
}

describe('the funnel in a head', () => {
	it('is a small bare icon button named by the filter, filled while off its default', () => {
		const root = render(ColumnFilter, { filter: status(), placement: 'head' });
		const funnel = root.querySelector('button');

		expect(funnel?.getAttribute('class')).toBe(
			'ds-col-filter ds-icon-bare ds-icon-bare-xs adm-filterpress'
		);
		expect(funnel?.getAttribute('type')).toBe('button');
		expect(funnel?.getAttribute('data-filter-trigger')).toBe('status');
		expect(funnel?.getAttribute('data-active')).toBe('true');
		expect(funnel?.getAttribute('aria-label')).toBe('Status filter: Awaiting payment, Failed');
		expect(funnel?.getAttribute('aria-haspopup')).toBe('menu');
		expect(funnel?.getAttribute('aria-expanded')).toBe('false');
		expect(funnel?.querySelector('svg')?.innerHTML).toBe(glyph('funnel'));
		expect(funnel?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
	});

	it('draws no active state on its default', () => {
		const root = render(ColumnFilter, {
			filter: status({ active: false, selected: ['paid'], name: 'Status filter: Paid' }),
			placement: 'head'
		});

		expect(root.querySelector('button')?.hasAttribute('data-active')).toBe(false);
	});

	it('offers the filter name as a tip only while the menu is closed', async () => {
		const root = render(ColumnFilter, { filter: status(), placement: 'head' });
		const button = root.querySelector('button');
		const id = button?.getAttribute('data-ds-tip') ?? '';
		const tip = () => document.getElementById(id);
		const original = tip();
		expect(original?.matches('.ds-tip[popover="manual"][role="tooltip"]')).toBe(true);
		expect(tip()?.textContent).toBe('Status filter: Awaiting payment, Failed');
		expect(tip()?.getAttribute('aria-hidden')).toBe('true');
		await act(async () => button?.click());
		expect(button?.getAttribute('aria-expanded')).toBe('true');
		expect(tip()).toBeNull();
		expect(button?.getAttribute('aria-label')).toBe('Status filter: Awaiting payment, Failed');
		await act(async () => button?.click());
		expect(button?.getAttribute('aria-expanded')).toBe('false');
		expect(tip()).toBe(original);
	});

	it.each(['head', 'toolbar'] as const)(
		'keeps the %s trigger focusable but closed during a load',
		async (placement) => {
			const root = render(ColumnFilter, { filter: status({ disabled: true }), placement });
			const button = root.querySelector('button');
			expect(button?.getAttribute('aria-disabled')).toBe('true');
			expect(button?.disabled).toBe(false);
			await act(async () => button?.click());
			expect(button?.getAttribute('aria-expanded')).toBe('false');
			act(() => button?.focus());
			expect(document.activeElement).toBe(button);
			await press('ArrowDown');
			expect(button?.getAttribute('aria-expanded')).toBe('false');
		}
	);
});

describe('the toolbar trigger', () => {
	it('is a secondary button with the filter’s word and a chevron, and draws no active state', () => {
		const root = render(ColumnFilter, { filter: status(), placement: 'toolbar' });
		const trigger = root.querySelector('button');

		expect(trigger?.getAttribute('class')).toBe('ds-col-filter ds-btn ds-btn-secondary adm-btn');
		expect(trigger?.getAttribute('data-filter-trigger')).toBe('status');
		expect(trigger?.hasAttribute('data-active')).toBe(false);
		// the visible word is the start of the accessible name, as the item asks.
		expect(trigger?.textContent).toBe('Status');
		expect(trigger?.getAttribute('aria-label')).toBe('Status filter: Awaiting payment, Failed');
		const chevron = trigger?.querySelector('svg');
		expect(chevron?.getAttribute('class')).toContain('ds-btn-chevron');
		expect(chevron?.innerHTML).toBe(glyph('chevron-down'));
	});
});

describe('the list', () => {
	it('is a menu-css panel: the All row, a separator, then the values in a scroller', () => {
		const root = render(ColumnFilter, { filter: status(), placement: 'head', open: true });
		const list = listOf(root.querySelector('button'));

		expect(list.getAttribute('class')).toBe('ds-menu');
		expect(list.getAttribute('role')).toBe('menu');
		expect([...list.children].map((child) => child.getAttribute('class'))).toEqual([
			'ds-menu-item ds-menu-check',
			'ds-menu-separator',
			'ds-menu-scroller'
		]);
		const scroller = list.querySelector('.ds-menu-scroller');
		expect(scroller?.getAttribute('role')).toBe('presentation');
		expect([...(scroller?.children ?? [])].map((row) => row.textContent)).toEqual([
			'Paid',
			'Awaiting payment',
			'Failed'
		]);
	});

	it('ticks each row from the selection, with an out-of-tree box the row stands in for', () => {
		const root = render(ColumnFilter, { filter: status(), placement: 'head', open: true });
		const rows = [
			...listOf(root.querySelector('button')).querySelectorAll('.ds-menu-scroller > *')
		];

		expect(rows.map((row) => row.getAttribute('role'))).toEqual([
			'menuitemcheckbox',
			'menuitemcheckbox',
			'menuitemcheckbox'
		]);
		expect(rows.map((row) => row.getAttribute('aria-checked'))).toEqual(['false', 'true', 'true']);
		const boxes = rows.map((row) => row.querySelector('.ds-lead-1lh > input.ds-checkbox'));
		expect(boxes.map((box) => (box as HTMLInputElement | null)?.checked)).toEqual([
			false,
			true,
			true
		]);
		expect(
			boxes.map((box) => [box?.getAttribute('aria-hidden'), box?.getAttribute('tabindex')])
		).toEqual([
			['true', '-1'],
			['true', '-1'],
			['true', '-1']
		]);
	});

	it('states a partly ticked All row as mixed, with its box indeterminate', () => {
		const root = render(ColumnFilter, { filter: status(), placement: 'head', open: true });
		const all = listOf(root.querySelector('button')).firstElementChild;
		const box = all?.querySelector('input') as HTMLInputElement | null;

		expect(all?.getAttribute('role')).toBe('menuitemcheckbox');
		expect(all?.getAttribute('aria-checked')).toBe('mixed');
		expect(all?.textContent).toBe('All statuses');
		expect(box?.indeterminate).toBe(true);
		expect(box?.checked).toBe(false);
	});

	it('states a ticked All row as checked and an unticked one as not, neither indeterminate', () => {
		const ticked = render(ColumnFilter, {
			filter: status({ all: true }),
			placement: 'head',
			open: true
		});
		const tickedRow = listOf(ticked.querySelector('button')).firstElementChild;
		const clear = render(ColumnFilter, {
			filter: status({ all: false }),
			placement: 'toolbar',
			open: true
		});
		const clearRow = listOf(clear.querySelector('button')).firstElementChild;

		expect(tickedRow?.getAttribute('aria-checked')).toBe('true');
		expect((tickedRow?.querySelector('input') as HTMLInputElement | null)?.indeterminate).toBe(
			false
		);
		expect(clearRow?.getAttribute('aria-checked')).toBe('false');
		expect((clearRow?.querySelector('input') as HTMLInputElement | null)?.indeterminate).toBe(
			false
		);
	});

	it('accepts a second tick while the first loads and stays open', async () => {
		const onToggle = vi.fn();
		const { root, again } = mount(ColumnFilter, {
			filter: status({ onToggle }),
			placement: 'head'
		});
		const funnel = root.querySelector('button');
		act(() => funnel?.focus());
		await press('ArrowDown');
		const rows = listOf(funnel).querySelectorAll('.ds-menu-scroller > *');

		await act(async () => (rows[0] as HTMLElement).click());
		again({ filter: status({ onToggle, disabled: true }), placement: 'head' });
		expect(funnel?.getAttribute('aria-disabled')).toBe('true');
		expect(funnel?.getAttribute('aria-expanded')).toBe('true');
		const pending = listOf(funnel).querySelectorAll<HTMLElement>('.ds-menu-scroller > *')[1];
		await act(async () => pending?.click());

		expect(onToggle.mock.calls).toEqual([
			['paid', true],
			['pending', false]
		]);
		expect(funnel?.getAttribute('aria-expanded')).toBe('true');
	});

	it('hands the All row to the screen and stays open', async () => {
		const onAll = vi.fn();
		const root = render(ColumnFilter, { filter: status({ onAll }), placement: 'toolbar' });
		const trigger = root.querySelector('button');
		act(() => trigger?.focus());
		await press('ArrowDown');

		await act(async () => (listOf(trigger).firstElementChild as HTMLElement).click());

		expect(onAll).toHaveBeenCalledTimes(1);
		expect(trigger?.getAttribute('aria-expanded')).toBe('true');
	});
});
