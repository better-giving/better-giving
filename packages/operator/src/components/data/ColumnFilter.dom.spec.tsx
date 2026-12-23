import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '../render.testing';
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

/** the page as a browser reports it: the funnel's `y` in the window, and the page's scroll. */
type Page = { y: number; scrollTop: number; scrollHeight: number; visible?: number };

/**
 * a funnel with its list open in a window 600 tall, on a page the case then moves. `visible` is how
 * much of the page shows, where that is more than `clientHeight` says.
 */
async function openFunnel(page: Page) {
	const root = render(ColumnFilter, { filter: status(), placement: 'head' });
	const funnel = root.querySelector('button');
	if (funnel === null) throw new Error('the head draws no funnel');
	funnel.getBoundingClientRect = () => new DOMRect(300, page.y, 24, 24);
	const html = document.documentElement;
	vi.spyOn(html, 'clientHeight', 'get').mockReturnValue(600);
	vi.spyOn(html, 'scrollHeight', 'get').mockImplementation(() => page.scrollHeight);
	vi.spyOn(html, 'scrollTop', 'get').mockImplementation(() => page.scrollTop);
	const shown = { width: 1024, height: page.visible ?? 600, offsetLeft: 0, offsetTop: 0 };
	vi.stubGlobal('visualViewport', Object.assign(new EventTarget(), shown));
	act(() => funnel.focus());
	await press('ArrowDown');
	return {
		page,
		/** has the list placed again, and reads where. */
		top: async () => {
			await act(async () => {
				window.dispatchEvent(new Event('resize'));
				await new Promise((done) => setTimeout(done, 50));
			});
			const at = listOf(funnel).parentElement?.style.getPropertyValue('--y') ?? '';
			if (at === '') throw new Error('the list was not placed');
			return Number.parseFloat(at);
		}
	};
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

	it('accepts a second tick and stays open', async () => {
		const onToggle = vi.fn();
		const root = render(ColumnFilter, { filter: status({ onToggle }), placement: 'head' });
		const funnel = root.querySelector('button');
		act(() => funnel?.focus());
		await press('ArrowDown');
		const rows = listOf(funnel).querySelectorAll('.ds-menu-scroller > *');

		await act(async () => (rows[0] as HTMLElement).click());
		await act(async () => (rows[1] as HTMLElement).click());

		expect(onToggle.mock.calls).toEqual([
			['paid', true],
			['pending', false]
		]);
		expect(funnel?.getAttribute('aria-expanded')).toBe('true');
	});

	it('stays where it opened when the table moves, follows a scroll, and opens under the funnel again', async () => {
		const { page, top } = await openFunnel({ y: 200, scrollTop: 0, scrollHeight: 3000 });
		const opened = await top();

		page.y = 240;
		expect(await top()).toBe(opened);

		page.y = 120;
		page.scrollTop = 120;
		expect(await top()).toBe(opened - 120);

		await press('Escape');
		await press('ArrowDown');
		expect(await top()).toBe(opened - 80);
	});

	it('stays when fewer rows shorten the page while a phone’s address bar is hidden', async () => {
		// android chrome leaves `clientHeight` as it is with the bar shown, so the page ends 56px
		// before the end `clientHeight` gives.
		const { page, top } = await openFunnel({
			y: 100,
			scrollTop: 250,
			scrollHeight: 3000,
			visible: 656
		});
		const opened = await top();

		page.scrollHeight = 756;
		page.scrollTop = 100;
		page.y = 250;
		expect(await top()).toBe(opened);
	});

	it('is still beside the funnel after safari’s bounce at the page’s end', async () => {
		const { page, top } = await openFunnel({ y: 100, scrollTop: 970, scrollHeight: 1600 });
		const opened = await top();

		for (const [y, scrollTop] of [
			[40, 1030],
			[25, 1045],
			[70, 1000]
		] as const) {
			page.y = y;
			page.scrollTop = scrollTop;
			await top();
		}
		expect(await top()).toBe(opened - 30);
	});

	it('closes on Tab, with focus back on the trigger', async () => {
		const root = render(ColumnFilter, { filter: status(), placement: 'head' });
		const funnel = root.querySelector('button');
		act(() => funnel?.focus());
		await press('ArrowDown');
		await vi.waitFor(() => expect(document.activeElement).toBe(listOf(funnel)));

		await press('Tab');

		expect(funnel?.getAttribute('aria-expanded')).toBe('false');
		await vi.waitFor(() => expect(document.activeElement).toBe(funnel));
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
