import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '../render.testing';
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

/**
 * the page as a browser reports it: where the funnel is in the window, how tall the page is and how
 * far it is scrolled, and how far its table is scrolled sideways.
 */
type Page = {
	x: number;
	y: number;
	scrollTop: number;
	scrollHeight: number;
	scrollLeft: number;
};

/**
 * a funnel with its list open, on a page the case then moves. the window shows 600 of the page, or
 * `visible` where that is more than `clientHeight` says. its table is 1200 wide with 800 showing.
 */
async function openFunnel(over: Partial<Page>, visible = 600) {
	const page = { x: 300, y: 100, scrollTop: 0, scrollHeight: 3000, scrollLeft: 0, ...over };
	const root = render(ColumnFilter, { filter: status(), placement: 'head' });
	const funnel = root.querySelector('button');
	if (funnel === null) throw new Error('the head draws no funnel');
	funnel.getBoundingClientRect = () => new DOMRect(page.x, page.y, 24, 24);
	const table = funnel.parentElement;
	if (table === null) throw new Error('the funnel has nothing around it');
	vi.spyOn(table, 'clientWidth', 'get').mockReturnValue(800);
	vi.spyOn(table, 'scrollWidth', 'get').mockReturnValue(1200);
	vi.spyOn(table, 'scrollLeft', 'get').mockImplementation(() => page.scrollLeft);
	const html = document.documentElement;
	vi.spyOn(html, 'clientHeight', 'get').mockReturnValue(600);
	vi.spyOn(html, 'scrollHeight', 'get').mockImplementation(() => page.scrollHeight);
	vi.spyOn(html, 'scrollTop', 'get').mockImplementation(() => page.scrollTop);
	const shown = { width: 1024, height: visible, offsetLeft: 0, offsetTop: 0 };
	vi.stubGlobal('visualViewport', Object.assign(new EventTarget(), shown));
	vi.stubGlobal('innerHeight', visible);
	act(() => funnel.focus());
	await press('ArrowDown');
	/** has the list placed again, and reads where. */
	const placed = async (axis: '--x' | '--y') => {
		await act(async () => {
			window.dispatchEvent(new Event('resize'));
			await new Promise((done) => setTimeout(done, 50));
		});
		const at = listOf(funnel).parentElement?.style.getPropertyValue(axis) ?? '';
		if (at === '') throw new Error('the list was not placed');
		return Number.parseFloat(at);
	};
	return { page, left: () => placed('--x'), top: () => placed('--y') };
}

describe('the funnel in a head', () => {
	it('names the menu button by the filter and its selection', () => {
		const root = render(ColumnFilter, { filter: status(), placement: 'head' });
		const funnel = root.querySelector('button');

		expect(funnel?.getAttribute('type')).toBe('button');
		expect(funnel?.getAttribute('data-filter-trigger')).toBe('status');
		expect(funnel?.getAttribute('aria-label')).toBe('Status filter: Awaiting payment, Failed');
		expect(funnel?.getAttribute('aria-haspopup')).toBe('menu');
		expect(funnel?.getAttribute('aria-expanded')).toBe('false');
		expect(funnel?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
	});

	it('offers the filter name as a tip only while the menu is closed', async () => {
		const root = render(ColumnFilter, { filter: status(), placement: 'head' });
		const button = root.querySelector('button');
		const id = button?.getAttribute('data-ds-tip') ?? '';
		const tip = () => document.getElementById(id);
		expect(tip()?.matches('[popover="manual"][role="tooltip"]')).toBe(true);
		expect(tip()?.textContent).toBe('Status filter: Awaiting payment, Failed');
		expect(tip()?.getAttribute('aria-hidden')).toBe('true');
		await act(async () => button?.click());
		expect(button?.getAttribute('aria-expanded')).toBe('true');
		expect(tip()).toBeNull();
		expect(button?.getAttribute('aria-label')).toBe('Status filter: Awaiting payment, Failed');
		await act(async () => button?.click());
		expect(button?.getAttribute('aria-expanded')).toBe('false');
		expect(tip()?.textContent).toBe('Status filter: Awaiting payment, Failed');
	});
});

describe('the toolbar trigger', () => {
	it('starts its accessible name with the visible filter label and includes the selection', () => {
		const root = render(ColumnFilter, { filter: status(), placement: 'toolbar' });
		const trigger = root.querySelector('button');

		expect(trigger?.getAttribute('data-filter-trigger')).toBe('status');
		// the visible word is the start of the accessible name, as the item asks.
		expect(trigger?.textContent).toBe('Status');
		expect(trigger?.getAttribute('aria-label')).toBe('Status filter: Awaiting payment, Failed');
	});
});

describe('the list', () => {
	it('separates the All row from the individual choices', () => {
		const root = render(ColumnFilter, { filter: status(), placement: 'head', open: true });
		const list = listOf(root.querySelector('button'));

		expect(list.getAttribute('role')).toBe('menu');
		expect([...list.children].map((child) => child.getAttribute('role'))).toEqual([
			'menuitemcheckbox',
			'separator',
			'presentation'
		]);
		const scroller = list.querySelector('[role="presentation"]');
		expect([...(scroller?.children ?? [])].map((row) => row.textContent)).toEqual([
			'Paid',
			'Awaiting payment',
			'Failed'
		]);
	});

	it('ticks each row from the selection, with an out-of-tree box the row stands in for', () => {
		const root = render(ColumnFilter, { filter: status(), placement: 'head', open: true });
		const rows = [
			...listOf(root.querySelector('button')).querySelectorAll('[role="presentation"] > *')
		];

		expect(rows.map((row) => row.getAttribute('role'))).toEqual([
			'menuitemcheckbox',
			'menuitemcheckbox',
			'menuitemcheckbox'
		]);
		expect(rows.map((row) => row.getAttribute('aria-checked'))).toEqual(['false', 'true', 'true']);
		const boxes = rows.map((row) => row.querySelector('input[type="checkbox"]'));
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
		const rows = listOf(funnel).querySelectorAll('[role="presentation"] > *');

		await act(async () => (rows[0] as HTMLElement).click());
		await act(async () => (rows[1] as HTMLElement).click());

		expect(onToggle.mock.calls).toEqual([
			['paid', true],
			['pending', false]
		]);
		expect(funnel?.getAttribute('aria-expanded')).toBe('true');
	});

	it('stays where it opened when the table moves, follows a scroll, and opens under the funnel again', async () => {
		const { page, top } = await openFunnel({ y: 200 });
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
		const { page, top } = await openFunnel({ scrollTop: 250 }, 656);
		const opened = await top();

		page.scrollHeight = 756;
		page.scrollTop = 100;
		page.y = 250;
		expect(await top()).toBe(opened);

		page.scrollTop = 60;
		page.y = 290;
		expect(await top()).toBe(opened + 40);
	});

	it('is still under the funnel after safari’s bounce at the page’s end', async () => {
		const { page, top } = await openFunnel({ scrollTop: 970, scrollHeight: 1600 });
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

	it('is still under the funnel after safari’s bounce at the table’s side', async () => {
		const { page, left } = await openFunnel({ scrollLeft: 370 });
		const opened = await left();

		for (const [x, scrollLeft] of [
			[240, 430],
			[225, 445],
			[270, 400]
		] as const) {
			page.x = x;
			page.scrollLeft = scrollLeft;
			await left();
		}
		expect(await left()).toBe(opened - 30);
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

	function mockScroller(list: HTMLElement, opts: { scale?: number; painted?: () => boolean } = {}) {
		const FRAME_TOP = 100;
		const CLIENT_TOP = 1;
		const VIEW_HEIGHT = 110;
		const ROW_HEIGHT = 36;
		const ROW_PITCH = 38;
		const scale = opts.scale ?? 1;
		const isPainted = opts.painted ?? (() => true);
		const scroller = list.querySelector('.ds-menu-scroller') as HTMLElement;
		const rows = [...scroller.children] as HTMLElement[];
		vi.spyOn(scroller, 'clientTop', 'get').mockReturnValue(CLIENT_TOP);
		vi.spyOn(scroller, 'clientHeight', 'get').mockImplementation(() =>
			isPainted() ? VIEW_HEIGHT : 0
		);
		vi.spyOn(scroller, 'offsetHeight', 'get').mockImplementation(() =>
			isPainted() ? VIEW_HEIGHT + CLIENT_TOP : 0
		);
		scroller.getBoundingClientRect = () =>
			isPainted()
				? new DOMRect(0, FRAME_TOP, 200 * scale, (VIEW_HEIGHT + CLIENT_TOP) * scale)
				: new DOMRect(0, 0, 0, 0);
		for (const [i, row] of rows.entries()) {
			row.getBoundingClientRect = () =>
				isPainted()
					? new DOMRect(
							0,
							FRAME_TOP + (CLIENT_TOP + i * ROW_PITCH - scroller.scrollTop) * scale,
							200 * scale,
							ROW_HEIGHT * scale
						)
					: new DOMRect(0, 0, 0, 0);
		}
		return {
			scroller,
			rows,
			topEdge: FRAME_TOP + CLIENT_TOP,
			bottomEdge: FRAME_TOP + CLIENT_TOP + VIEW_HEIGHT
		};
	}

	const tenMethods = Array.from({ length: 10 }, (_, i) => ({
		value: `m${i + 1}`,
		label: `Method ${i + 1}`
	}));

	it('scrolls a row reached by keyboard into view inside the scroller, past its 1px top edge, and resets on Home', async () => {
		const root = render(ColumnFilter, {
			filter: status({ options: tenMethods, selected: [], all: true }),
			placement: 'head'
		});
		const funnel = root.querySelector('button');
		act(() => funnel?.focus());
		await press('ArrowDown');

		const list = listOf(funnel);
		await vi.waitFor(() => expect(document.activeElement).toBe(list));
		const { scroller, rows, topEdge, bottomEdge } = mockScroller(list);

		// last row's bottom (101 + 9 * 38 + 36 = 479) minus bottomEdge (211) gives scrollTop 268.
		for (let i = 0; i < 10; i++) {
			await press('ArrowDown');
		}
		expect(rows[9]?.hasAttribute('data-highlighted')).toBe(true);
		expect(rows[9]?.getBoundingClientRect().bottom).toBe(bottomEdge);
		expect(scroller.scrollTop).toBe(268);

		for (let i = 0; i < 9; i++) {
			await press('ArrowUp');
		}
		expect(rows[0]?.hasAttribute('data-highlighted')).toBe(true);
		expect(rows[0]?.getBoundingClientRect().top).toBe(topEdge);
		expect(scroller.scrollTop).toBe(0);

		await press('End');
		expect(rows[9]?.hasAttribute('data-highlighted')).toBe(true);
		expect(scroller.scrollTop).toBe(268);
		await press('Home');
		expect(list.firstElementChild?.hasAttribute('data-highlighted')).toBe(true);
		expect(scroller.scrollTop).toBe(0);
	});

	it('scrolls the full distance when ArrowUp opens to the last row during the popup scale animation', async () => {
		const root = render(ColumnFilter, {
			filter: status({ options: tenMethods, selected: [], all: true }),
			placement: 'toolbar'
		});
		const trigger = root.querySelector('button');
		const list = listOf(trigger);
		let painted = false;
		const { scroller, rows } = mockScroller(list, { scale: 0.95, painted: () => painted });

		const frames: FrameRequestCallback[] = [];
		const raf = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
			frames.push(cb);
			return frames.length;
		});
		try {
			act(() => trigger?.focus());
			await press('ArrowUp');
			expect(rows[9]?.hasAttribute('data-highlighted')).toBe(true);
			expect(scroller.scrollTop).toBe(0);

			// on the opening commit the panel is still hidden (`clientHeight === 0`); on the next frame
			// it paints at `scale: 0.95` and scrolls the full unscaled distance.
			painted = true;
			act(() => {
				for (const cb of frames.splice(0)) cb(16);
			});

			expect(scroller.scrollTop).toBe(268);
		} finally {
			raf.mockRestore();
		}
	});

	it('does not scroll on mouse hover or click after keyboard open, then scrolls again on arrow keys', async () => {
		const root = render(ColumnFilter, {
			filter: status({ options: tenMethods, selected: [], all: true }),
			placement: 'head'
		});
		const funnel = root.querySelector('button');
		act(() => funnel?.focus());
		await press('ArrowDown');

		const list = listOf(funnel);
		await vi.waitFor(() => expect(document.activeElement).toBe(list));
		const { scroller, rows } = mockScroller(list);

		// rows[3] and rows[4] sit below the 110px viewport, so keyboard mode would scroll to them.
		await act(async () => {
			rows[3]?.dispatchEvent(
				new PointerEvent('pointerdown', { pointerType: 'mouse', bubbles: true })
			);
		});
		expect(rows[3]?.hasAttribute('data-highlighted')).toBe(true);
		expect(scroller.scrollTop).toBe(0);

		await act(async () => {
			rows[4]?.dispatchEvent(
				new PointerEvent('pointermove', { pointerType: 'mouse', bubbles: true })
			);
		});
		expect(rows[4]?.hasAttribute('data-highlighted')).toBe(true);
		expect(scroller.scrollTop).toBe(0);

		await press('End');
		expect(rows[9]?.hasAttribute('data-highlighted')).toBe(true);
		expect(scroller.scrollTop).toBe(268);
	});
});
