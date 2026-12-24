import { act, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { sheet } from '../../styles/sheet-rule.testing';
import { mount, render } from '../render.testing';
import { Mark, type MarkName } from '../status/Mark.jsx';
import type { TableFilter } from './ColumnFilter.jsx';
import { type Column, DataTable, type Filtering, type Row } from './DataTable.jsx';

// what a table is besides the values in it: a shape that does not move between one page of results
// and the next, a name a reader arriving inside it is given, and a reading per cell that comes from
// what is in the cell rather than from the column it sits under.
//
// none of that is visible to this pool and none of it needs to be — ../../../vitest.config.ts renders
// into happy-dom, which lays nothing out. what is asserted here is the markup that decides it: the
// registry's frame and its name, the row headers it pins, the class that ends a figure column and
// the one that pins the actions, and the name on the `<table>` element. the sheet that draws them is
// ../../registry/styles/table-css.css, and ../../styles/plane-contains.spec.ts reads that sheet for the
// frame, the pin and the first column's cap; no spec checks the rest of the fit between markup and sheet.
//
// a component spec is `.tsx` and both pools collect either extension — ../forms/Field.dom.spec.tsx
// says why.

/** three columns of the gifts table, which is the one screen whose first column has a kind. */
const COLUMNS: readonly Column[] = [
	{ key: 'received', label: 'Received', kind: 'date' },
	{ key: 'donor', label: 'Donor' },
	{ key: 'amount', label: 'Amount', kind: 'money' }
];

/** two gifts, each carrying the id its screen would key it by. */
const GIFTS: readonly Row[] = [
	{
		id: 'gift-ada',
		cells: { received: '2026-07-04', donor: 'Ada Lovelace', amount: '£20.00' }
	},
	{
		id: 'gift-grace',
		cells: { received: '2026-07-03', donor: 'Grace Hopper', amount: '£5.00' }
	}
];

/** the rows the table drew, as elements a case can keep hold of across a re-render. */
function bodyRows(root: HTMLElement): Element[] {
	return [...root.querySelectorAll('tbody tr')];
}

/** one row's cells, its header cell first, in the order they are drawn. */
function cellsOf(row: Element | undefined): Element[] {
	// a row the table did not draw is the case's own claim being wrong, and reading three blanks
	// off it would pass against a table that is not there.
	if (row === undefined) throw new Error('the table drew no row there');
	return [...row.children];
}

/** the classes one row's cells wear, in column order, with `null` for a cell wearing none. */
function readings(root: HTMLElement, row: number): (string | null)[] {
	return cellsOf(bodyRows(root)[row]).map((cell) => cell.getAttribute('class'));
}

/** the gifts table with its rows in a state, so a case can put two of them in each other's place. */
function Reorderable({ rows }: { rows: readonly Row[] }) {
	const [order, setOrder] = useState(rows);
	return (
		<>
			<button type="button" onClick={() => setOrder((o) => [...o].toReversed())}>
				swap
			</button>
			<DataTable caption="2 gifts, newest first." columns={COLUMNS} rows={order} />
		</>
	);
}

type Layout = { readonly frame: number; readonly table: number };

/**
 * lays the frame out at `layout`, which this pool never does: the frame's `clientWidth` is its view
 * and its `scrollWidth` the table inside it. hands back a resize that reports, as a browser does,
 * only the observed boxes whose size it changed: the frame when `frame` moves, the table when
 * `table` moves. an observer that watches neither of those hears nothing. the spies are restored and
 * the observer unstubbed when the case ends (../../../vitest.config.ts).
 */
function laidOut(layout: Layout): (next: Layout) => void {
	let now = layout;
	const watched = new Map<ResizeObserverCallback, Set<Element>>();
	vi.stubGlobal(
		'ResizeObserver',
		class {
			readonly #callback: ResizeObserverCallback;
			constructor(callback: ResizeObserverCallback) {
				this.#callback = callback;
				watched.set(callback, new Set());
			}
			observe(target: Element) {
				watched.get(this.#callback)?.add(target);
			}
			unobserve(target: Element) {
				watched.get(this.#callback)?.delete(target);
			}
			disconnect() {
				watched.get(this.#callback)?.clear();
			}
		}
	);
	const framed = (el: Element, width: number) => (el.matches('.ds-table-scroll') ? width : 0);
	vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
		this: Element
	) {
		return framed(this, now.frame);
	});
	vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) {
		return framed(this, Math.max(now.frame, now.table));
	});
	return (next) => {
		const before = now;
		const resized = (el: Element) =>
			(el.matches('.ds-table-scroll') && next.frame !== before.frame) ||
			(el.matches('.ds-table') && next.table !== before.table);
		now = next;
		act(() => {
			for (const [callback, targets] of watched) {
				if ([...targets].some(resized)) callback([], {} as ResizeObserver);
			}
		});
	};
}

describe('a table mounted into a document', () => {
	it('states no width on any column, so the table scrolls rather than squeezing one', () => {
		// a share is what squeezed Raised, Status and Actions into a phone's width: the registry's
		// table sizes its columns from their cells and scrolls sideways inside its frame.
		const root = render(DataTable, {
			caption: '2 gifts, newest first.',
			columns: COLUMNS,
			rows: GIFTS
		});

		expect(root.querySelector('colgroup')).toBeNull();
		expect(root.querySelector('col')).toBeNull();
		expect(root.querySelector('[style]')).toBeNull();
	});

	it('draws the registry’s frame, named, around the registry’s table', () => {
		const root = render(DataTable, {
			caption: '2 gifts, newest first.',
			captionId: 'gifts-caption',
			columns: COLUMNS,
			rows: GIFTS
		});
		const frame = root.querySelector('.ds-table-scroll');

		expect(frame?.firstElementChild?.tagName).toBe('TABLE');
		expect(frame?.firstElementChild?.getAttribute('class')).toBe('ds-table');
	});

	it('wears adm-tableframe on the frame, which is the hook that takes base.css’s second ring off', () => {
		const root = render(DataTable, { caption: 'Gifts', columns: COLUMNS, rows: GIFTS });

		expect(root.querySelector('.ds-table-scroll')?.classList.contains('adm-tableframe')).toBe(true);
	});

	it('draws no region for a table with no name to give it', () => {
		const nameless = render(DataTable, { columns: COLUMNS, rows: GIFTS });

		expect(nameless.querySelector('.ds-table-scroll')?.hasAttribute('role')).toBe(false);
		expect(nameless.querySelector('.ds-table-scroll')?.hasAttribute('aria-label')).toBe(false);
	});

	it('stands the frame in the tab order while the table may be wider than it', () => {
		// the registry writes `tabindex="0"` in the markup, so a wide table is reachable before any
		// script has measured it. this pool lays nothing out, so a frame with no width keeps it.
		const root = render(DataTable, {
			caption: '2 gifts, newest first.',
			columns: COLUMNS,
			rows: GIFTS
		});

		expect(root.querySelector('.ds-table-scroll')?.getAttribute('tabindex')).toBe('0');
	});

	it('keeps the frame’s stop when the frame reports no width, observer or not', () => {
		// the guard in `measure`, apart from the missing observer: with an observer and a table that
		// fits a zero-wide frame, only the width guard keeps the stop.
		laidOut({ frame: 0, table: 0 });
		const root = render(DataTable, {
			caption: '2 gifts, newest first.',
			columns: COLUMNS,
			rows: GIFTS
		});

		expect(root.querySelector('.ds-table-scroll')?.getAttribute('tabindex')).toBe('0');
	});

	it('shows how many rows are drawn after its caption, and nowhere when nothing is counted', () => {
		const capped = render(DataTable, {
			caption: '2 gifts, newest first.',
			capNote: 'Showing 2.',
			columns: COLUMNS,
			rows: GIFTS
		});
		const empty = render(DataTable, {
			caption: 'Gifts',
			capNote: 'Showing 2.',
			columns: COLUMNS,
			rows: [],
			empty: 'No gifts yet.'
		});

		expect(capped.querySelector('.adm-tablecaption')?.textContent).toBe(
			'2 gifts, newest first. Showing 2.'
		);
		expect(empty.querySelector('.adm-tablecaption')).toBeNull();
		expect(empty.textContent).not.toContain('Showing 2.');
	});

	it('keeps a hidden caption as the table’s name and draws no line for it', () => {
		const root = render(DataTable, {
			caption: '2 gifts, newest first.',
			captionHidden: true,
			captionId: 'gifts-caption',
			columns: COLUMNS,
			rows: GIFTS
		});

		expect(root.querySelector('table')?.getAttribute('aria-labelledby')).toBe('gifts-caption');
		expect(root.querySelector('#gifts-caption')?.textContent).toBe('2 gifts, newest first.');
		expect(root.querySelector('#gifts-caption')?.className).toBe('ds-sr-only');
		expect(root.querySelector('.adm-tablelead')).toBeNull();
	});

	it('drops the frame’s stop once the table fits, writing no tabindex at all as the registry does', () => {
		// a `-1` on every frame makes a press on any plain cell focus the frame, which then becomes
		// `document.activeElement` and the start point of the next tab.
		const resize = laidOut({ frame: 600, table: 420 });
		const root = render(DataTable, {
			caption: '2 gifts, newest first.',
			columns: COLUMNS,
			rows: GIFTS
		});
		const frame = root.querySelector<HTMLElement>('.ds-table-scroll');

		expect(frame?.hasAttribute('tabindex')).toBe(false);

		resize({ frame: 320, table: 420 });
		expect(frame?.getAttribute('tabindex')).toBe('0');

		resize({ frame: 600, table: 420 });
		expect(frame?.hasAttribute('tabindex')).toBe(false);
	});

	it('leaves a frame the screen names by frameId focusable once the table fits', () => {
		// packages/app/src/lib/admin/donations/waiting-pledges.tsx sends Mark received's focus to the
		// gifts frame by its id. happy-dom focuses any element, so the attribute is the claim.
		const resize = laidOut({ frame: 600, table: 420 });
		const root = render(DataTable, {
			caption: '2 gifts, newest first.',
			columns: COLUMNS,
			rows: GIFTS,
			frameId: 'gifts-frame'
		});
		const frame = root.querySelector<HTMLElement>('.ds-table-scroll');

		expect(frame?.id).toBe('gifts-frame');
		expect(frame?.getAttribute('tabindex')).toBe('-1');

		resize({ frame: 320, table: 420 });
		expect(frame?.getAttribute('tabindex')).toBe('0');

		resize({ frame: 600, table: 420 });
		act(() => document.getElementById('gifts-frame')?.focus());
		expect(frame?.getAttribute('tabindex')).toBe('-1');
		expect(document.activeElement).toBe(frame);
	});

	it('reads the frame again when only the table inside it changes size', () => {
		// a new page of rows widens the table in a frame that keeps its width, so no frame box resizes.
		const resize = laidOut({ frame: 320, table: 200 });
		const root = render(DataTable, {
			caption: '2 gifts, newest first.',
			columns: COLUMNS,
			rows: GIFTS
		});
		const frame = root.querySelector<HTMLElement>('.ds-table-scroll');

		expect(frame?.hasAttribute('tabindex')).toBe(false);

		resize({ frame: 320, table: 420 });
		expect(frame?.getAttribute('tabindex')).toBe('0');
	});

	it('pins the actions at the frame’s end only when the last column is the actions', () => {
		const withActions: readonly Column[] = [
			...COLUMNS,
			{ key: 'press', label: 'Actions', actions: true }
		];
		const pinned = render(DataTable, {
			caption: '2 gifts, newest first.',
			columns: withActions,
			rows: GIFTS
		});
		const plain = render(DataTable, {
			caption: '2 gifts, newest first.',
			columns: COLUMNS,
			rows: GIFTS
		});
		// an actions column that is not last is not what the registry pins.
		const inTheMiddle = render(DataTable, {
			caption: '2 gifts, newest first.',
			columns: [withActions[3] as Column, ...COLUMNS],
			rows: GIFTS
		});

		expect(
			pinned.querySelector('.ds-table-scroll')?.classList.contains('ds-table-scroll-pin-end')
		).toBe(true);
		expect(
			plain.querySelector('.ds-table-scroll')?.classList.contains('ds-table-scroll-pin-end')
		).toBe(false);
		expect(inTheMiddle.querySelector('.ds-table-scroll-pin-end')).toBeNull();
	});

	it('heads every column with a column scope and every row with a row scope', () => {
		const root = render(DataTable, {
			caption: '2 gifts, newest first.',
			columns: COLUMNS,
			rows: GIFTS
		});

		expect(heads(root).map((head) => head.getAttribute('scope'))).toEqual(['col', 'col', 'col']);
		expect(
			bodyRows(root).map((row) =>
				[...row.children].map((cell) => `${cell.tagName}:${cell.getAttribute('scope')}`)
			)
		).toEqual([
			['TH:row', 'TD:null', 'TD:null'],
			['TH:row', 'TD:null', 'TD:null']
		]);
	});

	it('names the table by the sentence that counts its rows, and not only the plane', () => {
		// the plane is a region a reader reaches by tabbing to the scroll box; the table is reached
		// by entering it, and a name on the region alone is nothing at all to a reader who arrived
		// the second way.
		const root = render(DataTable, {
			caption: '2 gifts, newest first.',
			captionId: 'gifts-caption',
			columns: COLUMNS,
			rows: GIFTS
		});

		expect(root.querySelector('table')?.getAttribute('aria-labelledby')).toBe('gifts-caption');
		expect(root.querySelector('#gifts-caption')?.textContent).toBe('2 gifts, newest first.');
	});

	it('names the table by the screen’s own noun where there is nothing to count', () => {
		// no caption is drawn with no rows, so there is no element to point at — the word the
		// screen calls its list is what the table is named, the same one the plane takes.
		const root = render(DataTable, {
			caption: 'Gifts',
			columns: COLUMNS,
			rows: [],
			empty: 'No gifts yet.'
		});

		expect(root.querySelector('table')?.getAttribute('aria-label')).toBe('Gifts');
		expect(root.querySelector('table')?.getAttribute('aria-labelledby')).toBeNull();
	});

	it('takes a name the screen already draws over it, and says the word once', () => {
		// a screen with a heading over its list has already named it: the plane and the table point
		// at that heading rather than at a word of their own, so a reader moving from the heading
		// into the region is not told the same noun twice — and the sentence that counts the rows
		// stays a sentence rather than doubling as the name.
		const empty = render(DataTable, {
			caption: 'Gifts',
			namedBy: 'gifts-heading',
			columns: COLUMNS,
			rows: [],
			empty: 'No gifts yet.'
		});

		expect(empty.querySelector('table')?.getAttribute('aria-labelledby')).toBe('gifts-heading');
		expect(empty.querySelector('table')?.getAttribute('aria-label')).toBeNull();
		expect(empty.querySelector('.ds-table-scroll')?.getAttribute('aria-labelledby')).toBe(
			'gifts-heading'
		);
		expect(empty.querySelector('.ds-table-scroll')?.getAttribute('aria-label')).toBeNull();

		const counted = render(DataTable, {
			caption: '2 gifts, newest first.',
			captionId: 'gifts-caption',
			namedBy: 'gifts-heading',
			columns: COLUMNS,
			rows: GIFTS
		});

		expect(counted.querySelector('table')?.getAttribute('aria-labelledby')).toBe('gifts-heading');
		expect(counted.querySelector('#gifts-caption')?.textContent).toBe('2 gifts, newest first.');
	});

	it('leaves the frame a named region, and says so with a role', () => {
		// the registry writes `role="region"` and `aria-label` on its frame. this pool computes no
		// accessibility tree, so what is pinned is the markup the name is made of.
		const counted = render(DataTable, {
			caption: '2 gifts, newest first.',
			captionId: 'gifts-caption',
			columns: COLUMNS,
			rows: GIFTS
		});
		const frame = counted.querySelector('.ds-table-scroll');

		expect(frame?.getAttribute('role')).toBe('region');
		expect(frame?.getAttribute('aria-labelledby')).toBe('gifts-caption');

		// the other half of the same name: with nothing to count no caption is drawn, so the frame
		// takes the screen's own noun the way the table does.
		const empty = render(DataTable, {
			caption: 'Gifts',
			columns: COLUMNS,
			rows: [],
			empty: 'No gifts yet.'
		});
		const emptyFrame = empty.querySelector('.ds-table-scroll');

		expect(emptyFrame?.getAttribute('role')).toBe('region');
		expect(emptyFrame?.getAttribute('aria-label')).toBe('Gifts');
		expect(emptyFrame?.getAttribute('aria-labelledby')).toBeNull();
	});

	it('reads the first cell of a row as its column, the way the head is read', () => {
		// the first cell is the row's header and what the plane pins, and it is still a cell of its
		// column: a date column set as a date in the head and as prose down the body is one column
		// drawn two ways.
		const root = render(DataTable, {
			caption: '2 gifts, newest first.',
			columns: COLUMNS,
			rows: GIFTS
		});

		expect(root.querySelector('thead th')?.getAttribute('class')).toBeNull();
		expect(heads(root).map((head) => head.getAttribute('class'))).toEqual([null, null, 'ds-num']);
		expect(readings(root, 0)).toEqual([null, null, 'ds-num']);
	});

	it('draws a row whose identity is missing the way it draws any absent cell', () => {
		// the pinned column is what a reader identifies a row by, so a header cell left blank beside
		// a row of real figures reads as a rendering failure rather than as a record with no name.
		const root = render(DataTable, {
			caption: '1 gift, newest first.',
			columns: COLUMNS,
			rows: [{ id: 'gift-undated', cells: { donor: 'Ada Lovelace', amount: '£20.00' } }]
		});
		const header = cellsOf(bodyRows(root)[0])[0];

		expect(header?.textContent).toBe('—');
		expect(header?.getAttribute('class')).toBe('adm-cell--empty');
	});

	it('leaves a missing identity blank where its column never dashes', () => {
		// `neverDash` is the column's word about what an absent value looks like, and the row's
		// header is a cell of that column like any other.
		const columns: readonly Column[] = [
			{ key: 'received', label: 'Received', kind: 'date', neverDash: true },
			...COLUMNS.slice(1)
		];
		const root = render(DataTable, {
			caption: '1 gift, newest first.',
			columns,
			rows: [{ id: 'gift-undated', cells: { donor: 'Ada Lovelace', amount: '£20.00' } }]
		});
		const header = cellsOf(bodyRows(root)[0])[0];

		expect(header?.textContent).toBe('');
		expect(header?.getAttribute('class')).toBe('adm-cell--empty');
	});

	it('takes a cell’s own reading over its column’s', () => {
		// the two readings a cell in this repository states for itself, in the two columns that hold
		// them: a commitment still collecting has no date to give its date column, and a repeating
		// gift's amount is a figure with a word under it rather than a figure.
		//
		// prose is the reading that wears nothing, and `noted` wears the money reading as well as
		// its own — the figure is still read as money, which is what keeps it in the column.
		const root = render(DataTable, {
			caption: '1 gift, newest first.',
			columns: COLUMNS,
			rows: [
				{
					id: 'gift-ada',
					cells: {
						received: { reading: 'prose', value: 'Not scheduled yet' },
						donor: 'Ada Lovelace',
						amount: {
							reading: 'noted',
							value: (
								<>
									£20.00 <span>Repeating</span>
								</>
							)
						}
					}
				}
			]
		});

		expect(readings(root, 0)).toEqual([null, null, 'ds-num adm-cell--noted']);
	});

	it('takes a sentence a cell states as prose over a money column', () => {
		// the case the prose reading exists for: the column's kind is money, and the date column
		// above cannot tell prose from its own kind, since neither wears a class.
		const root = render(DataTable, {
			caption: '2 gifts, newest first.',
			columns: COLUMNS,
			rows: [
				{
					id: 'gift-ada',
					cells: {
						received: '2026-07-04',
						donor: 'Ada Lovelace',
						amount: { reading: 'prose', value: 'Awaiting confirmation' }
					}
				},
				{
					id: 'gift-grace',
					cells: { received: '2026-07-03', donor: 'Grace Hopper', amount: '£5.00' }
				}
			]
		});

		expect(readings(root, 0)).toEqual([null, null, null]);
		expect(readings(root, 1)).toEqual([null, null, 'ds-num']);
	});

	it('keeps every amount reading as money, note or no note', () => {
		// the defect the noted reading exists for. read as prose instead, a repeating gift's amount
		// is start-aligned and the amounts under it are end-aligned, so the figures stop lining up
		// down the column an operator is scanning.
		const root = render(DataTable, {
			caption: '2 gifts, newest first.',
			columns: COLUMNS,
			rows: [
				{
					id: 'gift-ada',
					cells: {
						received: '2026-07-04',
						donor: 'Ada Lovelace',
						amount: {
							reading: 'noted',
							value: (
								<>
									£20.00 <span>Repeating</span>
								</>
							)
						}
					}
				},
				...GIFTS.slice(1)
			]
		});

		expect(bodyRows(root).map((row) => cellsOf(row)[2]?.classList.contains('ds-num'))).toEqual([
			true,
			true
		]);
	});

	it('moves a row rather than rewriting whatever row is in its place', () => {
		// keyed by position, react keeps the first `<tr>` where it is and writes the second row's
		// values into it — so a link, a focus or a selection in that row now belongs to a different
		// gift, and nothing about the markup says so.
		const root = render(Reorderable, { rows: GIFTS });
		const ada = bodyRows(root)[0];
		const read = ada?.textContent;
		const swap = root.querySelector('button');

		act(() => (swap as HTMLButtonElement).click());

		expect(bodyRows(root)[1]).toBe(ada);
		expect(ada?.textContent).toBe(read);
	});
});

/** the two counted planes a screen draws when it reports on two lists at once. */
function TwoPlanes() {
	return (
		<>
			<DataTable caption="2 gifts, newest first." columns={COLUMNS} rows={GIFTS} />
			<DataTable caption="1 commitment, newest first." columns={COLUMNS} rows={GIFTS.slice(0, 1)} />
		</>
	);
}

describe('two counted tables on one page', () => {
	it('names each one by its own caption', () => {
		// the caption paragraph is what a counted table is named by, so two tables sharing one id
		// emit it twice and the second table's name resolves to the first table's sentence — a
		// reader entering the commitments is told they are in the gifts.
		const root = render(TwoPlanes, {});
		const tables = [...root.querySelectorAll('table')];
		const named = tables.map((table) => {
			const id = table.getAttribute('aria-labelledby');
			return id === null ? null : root.querySelector(`#${id}`)?.textContent;
		});

		expect(new Set(tables.map((table) => table.getAttribute('aria-labelledby'))).size).toBe(2);
		expect(named).toEqual(['2 gifts, newest first.', '1 commitment, newest first.']);
	});
});

/** the donor screen's heads: three a press sorts by, one that does not sort at all. */
const SORTABLE: readonly Column[] = [
	{ key: 'name', label: 'Name', sort: { href: '?sort=name', dir: null } },
	{
		key: 'gifts',
		label: 'Gifts',
		kind: 'count',
		sort: { href: '?sort=gifts', dir: null }
	},
	{
		key: 'given',
		label: 'Given',
		kind: 'money',
		sort: { href: '?sort=given&dir=asc', dir: 'descending' }
	},
	{ key: 'added', label: 'Added', kind: 'date' }
];

/** two donors, so the count column has figures under its head as well as a head. */
const DONORS: readonly Row[] = [
	{
		id: 'dr_ada',
		cells: { name: 'Ada Lovelace', gifts: '11', given: '£240.00', added: '4 Feb 2026' }
	},
	{
		id: 'dr_grace',
		cells: { name: 'Grace Hopper', gifts: '2', given: '£35.00', added: '3 Feb 2026' }
	}
];

/** the heads the table drew, in column order. */
function heads(root: HTMLElement): Element[] {
	return [...root.querySelectorAll('thead th')];
}

/** the svg one mark draws, so a case names the direction it expects rather than lucide's markup. */
function glyph(name: MarkName): string | undefined {
	return render(Mark, { name }).querySelector('svg')?.innerHTML;
}

/** the same heads with the sorted one turned the other way, which is what the press leads to. */
function turned(): readonly Column[] {
	return SORTABLE.map((column) =>
		column.key === 'given'
			? { ...column, sort: { href: '?sort=given&dir=desc', dir: 'ascending' as const } }
			: column
	);
}

describe('a column head a press sorts by', () => {
	it('is a label and nothing to press where the column does not sort', () => {
		// sorting is the column's own word and not the table's: a screen that offers it on three of
		// its columns has to leave the other heads alone, or every head is a destination and the
		// three that lead somewhere stop standing out.
		const root = render(DataTable, {
			caption: '2 donors, newest first.',
			columns: SORTABLE,
			rows: DONORS
		});
		const head = heads(root)[3];

		expect(head?.querySelector('a')).toBeNull();
		expect(head?.textContent).toBe('Added');
	});

	it('is a link, because a sort is an address rather than a thing that happens here', () => {
		// the screen is drawn from its loader, so the press is a navigation and the head is the
		// same element the last row of a table already draws to add a record.
		const root = render(DataTable, {
			caption: '2 donors, newest first.',
			columns: SORTABLE,
			rows: DONORS
		});
		const head = heads(root)[0];
		const link = head?.querySelector('a');

		expect(link?.getAttribute('href')).toBe('?sort=name');
		// sort-header-css's button look on the link, and the hook taking ./base.css's link look back.
		expect(link?.getAttribute('class')).toBe('ds-sort adm-sortlink');
		expect(link?.textContent).toBe('Name');
	});

	it('names the head by the label alone, so the status region and the mark are not read into it', () => {
		// a header cell is named from its whole content without `aria-labelledby`, and the item
		// names it from the label's span (sort-header-css.usage.md → Accessibility).
		const root = render(DataTable, {
			caption: '2 donors, newest first.',
			columns: SORTABLE,
			rows: DONORS
		});

		const named = heads(root)
			.slice(0, 3)
			.map((head) => {
				const id = head.getAttribute('aria-labelledby') ?? '';
				const label = document.getElementById(id);
				return label !== null && head.querySelector('a.ds-sort')?.contains(label)
					? label.textContent
					: null;
			});

		expect(named).toEqual(['Name', 'Gifts', 'Given']);
		// a head that does not sort keeps its plain text and is named from it.
		expect(heads(root)[3]?.getAttribute('aria-labelledby')).toBeNull();
	});

	it('takes an id for the label no other table on the page takes', () => {
		const first = render(DataTable, { caption: '2 donors.', columns: SORTABLE, rows: DONORS });
		const second = render(DataTable, { caption: '2 donors.', columns: SORTABLE, rows: DONORS });

		const ids = [first, second].map((root) => heads(root)[0]?.getAttribute('aria-labelledby'));

		expect(ids[0]).toBeTruthy();
		expect(ids[0]).not.toBe(ids[1]);
	});

	it('draws the unsorted mark after the label while the table is not sorted by it', () => {
		// the item marks every sortable head: `chevrons-up-down` says the head can be pressed, and
		// the arrow on the sorted one says which way the rows run.
		const root = render(DataTable, {
			caption: '2 donors, newest first.',
			columns: SORTABLE,
			rows: DONORS
		});
		const link = heads(root)[0]?.querySelector('a');

		expect(heads(root)[0]?.getAttribute('aria-sort')).toBeNull();
		expect(link?.hasAttribute('data-direction')).toBe(false);
		expect(link?.hasAttribute('data-align')).toBe(false);
		expect([...(link?.children ?? [])].map((child) => child.tagName.toLowerCase())).toEqual([
			'span',
			'svg'
		]);
		expect(link?.querySelector('svg')?.innerHTML).toBe(glyph('chevrons-up-down'));
		expect(link?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
	});

	it('draws a figure column’s mark before its label, so the label ends over the figures', () => {
		const root = render(DataTable, {
			caption: '2 donors, newest first.',
			columns: SORTABLE,
			rows: DONORS
		});
		const link = heads(root)[1]?.querySelector('a');

		expect(link?.getAttribute('data-align')).toBe('end');
		expect([...(link?.children ?? [])].map((child) => child.tagName.toLowerCase())).toEqual([
			'svg',
			'span'
		]);
		expect(link?.querySelector('svg')?.innerHTML).toBe(glyph('chevrons-up-down'));
	});

	it('states the direction on the head and on the link, and draws it once', () => {
		// the head carries the direction for a reader and the ink; `data-direction` is the item's
		// attribute on the button, and the mark carries no name of its own.
		const root = render(DataTable, {
			caption: '2 donors, newest first.',
			columns: SORTABLE,
			rows: DONORS
		});
		const head = heads(root)[2];

		expect(head?.getAttribute('aria-sort')).toBe('descending');
		expect(head?.querySelector('a')?.getAttribute('data-direction')).toBe('desc');
		expect(head?.querySelectorAll('a svg').length).toBe(1);
		expect(head?.querySelector('a svg')?.innerHTML).toBe(glyph('arrow-down'));
	});

	it('turns the mark over with the direction', () => {
		// the two directions are one column in two states, and a mark that does not turn is a
		// column reporting the order it was in before the press.
		const root = render(DataTable, {
			caption: '2 donors, newest first.',
			columns: turned(),
			rows: DONORS
		});
		const head = heads(root)[2];

		expect(head?.getAttribute('aria-sort')).toBe('ascending');
		expect(head?.querySelector('a')?.getAttribute('data-direction')).toBe('asc');
		expect(head?.querySelector('a svg')?.innerHTML).toBe(glyph('arrow-up'));
	});

	it('stands an empty status region right after each link, outside it', () => {
		const root = render(DataTable, {
			caption: '2 donors, newest first.',
			columns: SORTABLE,
			rows: DONORS
		});

		const regions = heads(root).map((head) => {
			const region = head.querySelector('a.ds-sort')?.nextElementSibling;
			return region
				? [region.getAttribute('class'), region.getAttribute('role'), region.textContent]
				: null;
		});

		expect(regions).toEqual([
			['ds-sr-only', 'status', ''],
			['ds-sr-only', 'status', ''],
			['ds-sr-only', 'status', ''],
			null
		]);
	});

	it('reads a column of counts as counts and never as money', () => {
		// the two are drawn alike and are two readings all the same: a column of gifts keyed
		// `money` lines up correctly and tells the next reader those figures are amounts.
		const root = render(DataTable, {
			caption: '2 donors, newest first.',
			columns: SORTABLE,
			rows: DONORS
		});

		expect(heads(root).map((head) => head.getAttribute('class'))).toEqual([
			null,
			'ds-num',
			'ds-num',
			null
		]);
		expect(readings(root, 0)).toEqual([null, 'ds-num', 'ds-num', null]);
	});
});

/** what a screen hands in to be pressed: its own element, and nothing the table drew. */
function addGift() {
	return <button type="button">Add a donation</button>;
}

/** what names the plane and the table inside it, each resolved the way a reader would meet it. */
function namedBy(root: HTMLElement): (string | null | undefined)[] {
	return ['.ds-table-scroll', 'table'].map((selector) => {
		const element = root.querySelector(selector);
		const id = element?.getAttribute('aria-labelledby');
		return id == null
			? element?.getAttribute('aria-label')
			: root.querySelector(`#${id}`)?.textContent;
	});
}

describe('the line above a plane', () => {
	it('stands the screen’s press at the end of the sentence counting the rows', () => {
		// the press has nowhere else to sit that is both above the plane and tied to it: on a row
		// of its own above the sentence it lines up with neither the strip over the page nor the
		// plane's own edge, which is where an operator reported it twice.
		const root = render(DataTable, {
			caption: '2 gifts, newest first.',
			captionId: 'gifts-caption',
			columns: COLUMNS,
			rows: GIFTS,
			press: addGift()
		});
		const lead = root.querySelector('.adm-tablelead');

		expect([...(lead?.children ?? [])].map((child) => child.tagName)).toEqual(['P', 'BUTTON']);
		expect(lead?.querySelector('.adm-tablecaption')?.getAttribute('id')).toBe('gifts-caption');
		// nothing stands between the line and the table it leads.
		expect(lead?.nextElementSibling?.classList.contains('ds-table-scroll')).toBe(true);
	});

	it('stands the press alone where there is nothing to count', () => {
		// a screen keeps its press while its list is empty — that is the screen an operator is most
		// likely to be pressing it on — and no count is stated, because there is nothing to count
		// and ./DataTable.jsx draws no sentence saying so.
		const root = render(DataTable, {
			caption: 'Gifts',
			columns: COLUMNS,
			rows: [],
			empty: 'No gifts yet.',
			press: addGift()
		});
		const lead = root.querySelector('.adm-tablelead');

		expect([...(lead?.children ?? [])].map((child) => child.tagName)).toEqual(['BUTTON']);
		expect(root.querySelector('.adm-tablecaption')).toBeNull();
	});

	it('draws nothing at all with no press and nothing to count', () => {
		// the markup a plane has always had. an empty line is a step above the plane with nothing
		// on it, which reads as a sentence that failed to render.
		const root = render(DataTable, {
			caption: 'Gifts',
			columns: COLUMNS,
			rows: [],
			empty: 'No gifts yet.'
		});

		expect(root.querySelector('.adm-tablelead')).toBeNull();
		expect(root.querySelector('.adm-tablecaption')).toBeNull();
	});

	it('draws nothing for a press the screen decided against', () => {
		// a screen offering the press to some operators writes `press={mayAdd && <Button …/>}`, and
		// the falsy half of that is `false` rather than nothing — held only against null it draws
		// the line, and every operator who may not press it gets the step and no control.
		const root = render(DataTable, {
			caption: 'Gifts',
			columns: COLUMNS,
			rows: [],
			empty: 'No gifts yet.',
			press: false
		});

		expect(root.querySelector('.adm-tablelead')).toBeNull();
	});

	it('leaves the plane and the table named by what they were named by before', () => {
		// a press is not a name. the sentence names a counted plane and the screen's own noun names
		// an empty one, and standing a control on that line changes neither — a plane named by
		// whatever was pressable on it is one a reader meets as "add a donation".
		const counted = { caption: '2 gifts, newest first.', columns: COLUMNS, rows: GIFTS };
		const waiting = {
			caption: 'Gifts',
			columns: COLUMNS,
			rows: [],
			empty: 'No gifts yet.'
		};

		expect(namedBy(render(DataTable, { ...counted, press: addGift() }))).toEqual(
			namedBy(render(DataTable, counted))
		);
		expect(namedBy(render(DataTable, { ...waiting, press: addGift() }))).toEqual(
			namedBy(render(DataTable, waiting))
		);
		expect(namedBy(render(DataTable, { ...waiting, press: addGift() }))).toEqual([
			'Gifts',
			'Gifts'
		]);
	});
});

describe('the way to add one more record', () => {
	it('stands under the rows and outside the table, so the table holds records alone', () => {
		// a row in the body would be one more record to a reader moving by rows, and one more than the
		// caption counts.
		const root = render(DataTable, {
			caption: '2 gifts.',
			columns: COLUMNS,
			rows: GIFTS,
			add: 'Add destination',
			addHref: '/admin/integrations/webhooks/new'
		});
		const add = [...root.querySelectorAll('a')].find((a) => a.textContent === 'Add destination');

		expect(add?.getAttribute('href')).toBe('/admin/integrations/webhooks/new');
		expect(add?.closest('table')).toBeNull();
		expect(add?.closest('.ds-table-scroll')).not.toBeNull();
		expect(root.querySelectorAll('tbody tr')).toHaveLength(GIFTS.length);
	});

	it('stands under the sentence an empty list draws, and the body holds that sentence alone', () => {
		const root = render(DataTable, {
			caption: 'Webhooks',
			columns: COLUMNS,
			empty: 'No destinations yet',
			add: 'Add destination'
		});

		expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
		expect(root.querySelector('tbody')?.textContent).toBe('No destinations yet');
		expect(root.querySelector('.ds-table-scroll > table + a')?.textContent).toBe('Add destination');
	});

	it('tints on hover only where a pointer can hover, as the registry’s row does', () => {
		// a tap leaves `:hover` on what it hit, so ungated the row stays tinted after a tap and a
		// back navigation. the `.is-hover` twin rides in the same list, as
		// packages/app/src/lib/admin/styles/conformance.spec.ts asks of every `:hover`.
		const adm = sheet('adm.css');
		const gated =
			/@media \(hover: hover\) and \(pointer: fine\)\s*\{\s*\.adm-table__add:hover,\s*\.adm-table__add\.is-hover\s*\{/;

		expect(adm).toMatch(gated);
		expect(adm.match(/\.adm-table__add:hover/g)).toHaveLength(1);
	});

	it('draws the empty row as the registry’s span row, its one child holding the sentence', () => {
		// a `td` spanning every column with a single element in it is what the registry pins at the
		// frame's width and leaves to pad itself, so the sentence stays in view at any scroll.
		const root = render(DataTable, {
			caption: 'Gifts',
			columns: COLUMNS,
			rows: [],
			empty: 'No gifts yet.'
		});
		const cell = root.querySelector('tbody td');

		expect(cell?.getAttribute('colspan')).toBe(String(COLUMNS.length));
		expect(cell?.children).toHaveLength(1);
		expect(cell?.firstElementChild?.getAttribute('class')).toBe('adm-table__note');
		expect(cell?.getAttribute('class')).toBeNull();
	});
});

describe('a control inside the frame taking the keyboard', () => {
	const WITH_ACTIONS: readonly Column[] = [
		...COLUMNS,
		{ key: 'press', label: 'Actions', actions: true }
	];
	const PRESSES: readonly Row[] = GIFTS.map((gift) => ({
		...gift,
		cells: { ...gift.cells, press: <button type="button">Refund</button> }
	}));

	/**
	 * the pinned cells' widths and the scroll the control asks for, stated here because this pool
	 * lays nothing out: the first and last cell of every row are sticky at the widths given.
	 */
	function pinned(widths: { start: number; end: number }) {
		const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
		const edge = (cell: Element) =>
			cell.matches('tr > :first-child')
				? widths.start
				: cell.matches('tr > :last-child')
					? widths.end
					: 0;
		const real = window.getComputedStyle;
		vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) =>
			el.matches('td, th')
				? ({ position: edge(el) > 0 ? 'sticky' : 'static' } as CSSStyleDeclaration)
				: real(el, pseudo)
		);
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
			this: Element
		) {
			return { width: edge(this) } as DOMRect;
		});
		return scrolled;
	}

	function focusRefund(root: HTMLElement) {
		const frame = root.querySelector<HTMLElement>('.ds-table-scroll');
		const control = root.querySelector('tbody tr:first-child td:last-child button');
		if (!(frame instanceof HTMLElement) || !(control instanceof HTMLElement)) {
			throw new Error('the table drew no frame or no control');
		}
		return { frame, control };
	}

	it('pads the frame’s scroll by the pinned cells on its row and scrolls the nearest edge', () => {
		const scrolled = pinned({ start: 120, end: 90 });
		const root = render(DataTable, { caption: 'Gifts', columns: WITH_ACTIONS, rows: PRESSES });
		const { frame } = focusRefund(root);
		const first = root.querySelector<HTMLElement>('tbody tr:first-child td:nth-child(2)');
		const control = document.createElement('button');
		first?.append(control);

		act(() => control.focus());

		// the inset past the pinned cell keeps the control's ring clear of the cell painted over it.
		expect(frame.style.scrollPaddingInlineStart).toBe('calc(120px + var(--admin-space-5))');
		expect(frame.style.scrollPaddingInlineEnd).toBe('calc(90px + var(--admin-space-5))');
		expect(scrolled).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
	});

	it('pads only the inset against a pinned cell’s own control and against cells that are not pinned', () => {
		const scrolled = pinned({ start: 0, end: 90 });
		const root = render(DataTable, { caption: 'Gifts', columns: WITH_ACTIONS, rows: PRESSES });
		const { frame, control } = focusRefund(root);

		act(() => control.focus());

		// the inset alone: flush with the frame's edge, the frame's overflow clips the control's ring.
		expect(frame.style.scrollPaddingInlineStart).toBe('var(--admin-space-5)');
		expect(frame.style.scrollPaddingInlineEnd).toBe('var(--admin-space-5)');
		expect(scrolled).toHaveBeenCalledTimes(1);
	});

	it('pads only the inset for a control outside any row, such as the add link', () => {
		// the link stands in the frame under the table, so it has no row and no pinned cell to clear.
		const scrolled = pinned({ start: 120, end: 90 });
		const root = render(DataTable, {
			caption: 'Gifts',
			columns: WITH_ACTIONS,
			rows: PRESSES,
			add: 'Add gift',
			addHref: '/admin/gifts/new'
		});
		const { frame } = focusRefund(root);
		const add = root.querySelector<HTMLElement>('.adm-table__add');
		expect(add?.closest('tr')).toBeNull();

		act(() => add?.focus());

		expect(frame.style.scrollPaddingInlineStart).toBe('var(--admin-space-5)');
		expect(frame.style.scrollPaddingInlineEnd).toBe('var(--admin-space-5)');
		expect(scrolled).toHaveBeenCalledTimes(1);
	});

	it('does nothing when the frame itself is what takes focus', () => {
		const scrolled = pinned({ start: 120, end: 90 });
		const root = render(DataTable, { caption: 'Gifts', columns: WITH_ACTIONS, rows: PRESSES });
		const { frame } = focusRefund(root);

		act(() => frame.focus());

		expect(frame.style.scrollPaddingInlineStart).toBe('');
		expect(scrolled).not.toHaveBeenCalled();
	});

	it('leaves a pointer press alone, which focuses on the way down and must not move the frame', () => {
		const scrolled = pinned({ start: 120, end: 90 });
		// a press focuses without `:focus-visible`; happy-dom has no input modality to tell it apart.
		const matches = Element.prototype.matches;
		vi.spyOn(Element.prototype, 'matches').mockImplementation(function (
			this: Element,
			selector: string
		) {
			return selector === ':focus-visible' ? false : matches.call(this, selector);
		});
		const root = render(DataTable, { caption: 'Gifts', columns: WITH_ACTIONS, rows: PRESSES });
		const { frame, control } = focusRefund(root);

		act(() => control.focus());

		expect(frame.style.scrollPaddingInlineEnd).toBe('');
		expect(scrolled).not.toHaveBeenCalled();
	});

	it('still reveals a control in a table with no name, which draws no region', () => {
		const scrolled = pinned({ start: 120, end: 90 });
		const root = render(DataTable, { columns: WITH_ACTIONS, rows: PRESSES });
		const frame = root.querySelector<HTMLElement>('.ds-table-scroll');
		const first = root.querySelector('tbody tr:first-child td:nth-child(2)');
		const control = document.createElement('button');
		first?.append(control);

		act(() => control.focus());

		expect(frame?.hasAttribute('role')).toBe(false);
		expect(frame?.style.scrollPaddingInlineStart).toBe('calc(120px + var(--admin-space-5))');
		expect(scrolled).toHaveBeenCalledTimes(1);
	});
});

describe('a first column holding a long value', () => {
	const LONG = 'grace.hopper.navy.retired.admiral@very-long-subdomain.example.org';
	const WITH_ACTIONS: readonly Column[] = [
		{ key: 'donor', label: 'Donor' },
		{ key: 'amount', label: 'Amount', kind: 'money' },
		{ key: 'press', label: 'Actions', actions: true }
	];
	const ROWS: readonly Row[] = [
		{
			id: 'gift-grace',
			cells: { donor: LONG, amount: '£5.00', press: <button type="button">Refund</button> }
		}
	];

	it('keeps a long value whole in a cell of the table directly inside the frame', () => {
		const root = render(DataTable, { caption: 'Gifts', columns: WITH_ACTIONS, rows: ROWS });

		// the registry's cap and wrap (../../styles/plane-contains.spec.ts) select a `ds-table` directly
		// inside the frame; happy-dom has no cascade, so the markup is what is asserted here.
		expect(root.querySelector('.ds-table-scroll > table.ds-table')).not.toBeNull();
		expect(root.querySelector('tbody th')?.textContent).toBe(LONG);
	});

	it('pads a focused action against the pinned first column’s width', () => {
		const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
		const real = window.getComputedStyle;
		vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) =>
			el.matches('td, th')
				? ({
						position: el.matches('tr > :first-child') ? 'sticky' : 'static'
					} as CSSStyleDeclaration)
				: real(el, pseudo)
		);
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
			this: Element
		) {
			return { width: this.matches('tr > :first-child') ? 176 : 0 } as DOMRect;
		});
		const root = render(DataTable, { caption: 'Gifts', columns: WITH_ACTIONS, rows: ROWS });
		const frame = root.querySelector<HTMLElement>('.ds-table-scroll');
		const control = root.querySelector('tbody td:last-child button') as HTMLElement;

		act(() => control.focus());

		expect(frame?.style.scrollPaddingInlineStart).toBe('calc(176px + var(--admin-space-5))');
		expect(scrolled).toHaveBeenCalledTimes(1);
	});
});

describe('a table re-rendered with fresh arrays of the same rows', () => {
	const NARROW = 'Ada';
	const rowsNamed = (name: string): readonly Row[] => [
		{ id: 'one', cells: { received: '2026-07-04', donor: name, amount: '£5.00' } }
	];
	const BY_DONOR: readonly Column[] = [
		{ key: 'donor', label: 'Donor' },
		{ key: 'received', label: 'Received', kind: 'date' },
		{ key: 'amount', label: 'Amount', kind: 'money' }
	];

	it('keeps its observer when a re-render hands it fresh arrays of the same rows', () => {
		// a screen builds `rows` inline, so every render of the screen hands the table new arrays.
		laidOut({ frame: 340, table: 340 });
		const built = vi.fn();
		const Observer = globalThis.ResizeObserver;
		vi.stubGlobal(
			'ResizeObserver',
			class extends Observer {
				constructor(callback: ResizeObserverCallback) {
					super(callback);
					built();
				}
			}
		);
		const { again } = mount(DataTable, {
			caption: 'Gifts',
			columns: [...BY_DONOR],
			rows: rowsNamed(NARROW)
		});

		again({ caption: 'Gifts', columns: [...BY_DONOR], rows: rowsNamed(NARROW) });
		again({ caption: 'Gifts', columns: [...BY_DONOR], rows: rowsNamed(NARROW) });

		expect(built).toHaveBeenCalledTimes(1);
	});
});

/** the gifts table with a status column, filtered from its head, and the donor column sortable. */
const FILTERED_COLUMNS: readonly Column[] = [
	{ key: 'donor', label: 'Donor', sort: { href: '?sort=donor', dir: null } },
	{ key: 'status', label: 'Status' },
	{ key: 'method', label: 'Method', sort: { href: '?sort=method', dir: null } },
	{ key: 'amount', label: 'Amount', kind: 'money' }
];

const FILTERED_ROWS: readonly Row[] = [
	{
		id: 'gift-ada',
		cells: { donor: 'Ada Lovelace', status: 'Awaiting payment', method: 'Card', amount: '£20.00' }
	}
];

/** a filter as a screen computes it, off its default unless told otherwise. */
function filterOf(
	over: Partial<TableFilter> & Pick<TableFilter, 'param' | 'column' | 'label'>
): TableFilter {
	return {
		allLabel: `All ${over.label.toLowerCase()}`,
		options: [
			{ value: 'a', label: 'A' },
			{ value: 'b', label: 'B' }
		],
		selected: ['a'],
		active: true,
		name: `${over.label} filter: A`,
		all: 'mixed',
		onToggle: () => {},
		onAll: () => {},
		onRemove: () => {},
		...over
	};
}

/** status filtered from a plain head and method from a sortable one, with status off its default. */
function filtering(over: Partial<Filtering> = {}): Filtering {
	return {
		filters: [
			filterOf({ param: 'status', column: 'status', label: 'Status' }),
			filterOf({ param: 'method', column: 'method', label: 'Method', active: false })
		],
		chips: [{ group: 'status', value: 'a', label: 'A', prefix: 'Status:', name: 'A' }],
		onClear: () => {},
		...over
	};
}

describe('a table filtered from its column heads', () => {
	it('offers each filter once, in its column header', () => {
		const root = render(DataTable, {
			caption: '1 gift.',
			columns: FILTERED_COLUMNS,
			rows: FILTERED_ROWS,
			filtering: filtering()
		});

		const filters = [...root.querySelectorAll('[data-filter-trigger]')];
		expect(filters.map((button) => button.closest('th')?.textContent)).toEqual([
			'Status',
			'Method'
		]);
	});

	it.each([true, false])(
		'reveals the cleared filter after wider rows arrive (keyboard=%s)',
		async (keyboard) => {
			const resize = laidOut({ frame: 320, table: 600 });
			const root = render(DataTable, {
				caption: 'Gifts',
				columns: FILTERED_COLUMNS,
				rows: [],
				filtering: filtering()
			});
			const trigger = root.querySelector<HTMLButtonElement>('thead [data-filter-trigger="status"]');
			if (!trigger) throw new Error('No Status filter');
			const matches = trigger.matches.bind(trigger);
			vi.spyOn(trigger, 'matches').mockImplementation((selector) =>
				selector === ':focus-visible' ? keyboard : matches(selector)
			);
			const reveal = vi.spyOn(trigger, 'scrollIntoView').mockImplementation(() => {});

			await act(async () => root.querySelector<HTMLButtonElement>('[data-clear]')?.click());
			expect(document.activeElement).toBe(trigger);
			reveal.mockClear();
			resize({ frame: 320, table: 1200 });

			expect(reveal).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
		}
	);

	it('sets a filtered head that does not sort as the label and its funnel, named by the label', () => {
		const root = render(DataTable, {
			caption: '1 gift.',
			columns: FILTERED_COLUMNS,
			rows: FILTERED_ROWS,
			filtering: filtering()
		});
		const head = heads(root)[1];
		const row = head?.firstElementChild;

		expect(row?.getAttribute('class')).toBe('ds-col-filter-head');
		expect([...(row?.children ?? [])].map((child) => child.tagName.toLowerCase())).toEqual([
			'span',
			'button'
		]);
		expect(document.getElementById(head?.getAttribute('aria-labelledby') ?? '')).toBe(
			row?.firstElementChild
		);
		expect(row?.firstElementChild?.textContent).toBe('Status');
		expect(row?.lastElementChild?.getAttribute('data-active')).toBe('true');
	});

	it('sets a filtered head that sorts as the link, its status region, then the funnel', () => {
		const root = render(DataTable, {
			caption: '1 gift.',
			columns: FILTERED_COLUMNS,
			rows: FILTERED_ROWS,
			filtering: filtering()
		});
		const row = heads(root)[2]?.firstElementChild;

		expect(row?.getAttribute('class')).toBe('ds-sort-head');
		expect([...(row?.children ?? [])].map((child) => child.getAttribute('class'))).toEqual([
			'ds-sort adm-sortlink',
			'ds-sr-only',
			'ds-col-filter ds-icon-bare ds-icon-bare-xs adm-filterpress'
		]);
		// method is on its default, so its funnel is hollow.
		expect(row?.lastElementChild?.hasAttribute('data-active')).toBe(false);
	});

	it('keeps the count, add action and removable filter available together', () => {
		const root = render(DataTable, {
			caption: '1 gift.',
			columns: FILTERED_COLUMNS,
			rows: FILTERED_ROWS,
			press: addGift(),
			filtering: filtering()
		});

		expect(namedBy(root)).toEqual(['1 gift.', '1 gift.']);
		expect(
			[...root.querySelectorAll('button')].some((b) => b.textContent === 'Add a donation')
		).toBe(true);
		expect(root.querySelector('button[aria-label="Remove filter: A"]')).not.toBeNull();
	});

	it('hands a chip’s × to the filter it belongs to, and Clear filters to the screen', () => {
		const onRemove = vi.fn();
		const onClear = vi.fn();
		const root = render(DataTable, {
			caption: '1 gift.',
			columns: FILTERED_COLUMNS,
			rows: FILTERED_ROWS,
			filtering: filtering({
				filters: [filterOf({ param: 'status', column: 'status', label: 'Status', onRemove })],
				onClear
			})
		});

		act(() => (root.querySelector('[data-chip-remove]') as HTMLElement).click());
		act(() => (root.querySelector('[data-clear]') as HTMLElement).click());

		expect(onRemove.mock.calls).toEqual([['a']]);
		expect(onClear).toHaveBeenCalledTimes(1);
	});

	it('draws no chips row while every filter is on its default, and keeps the triggers', () => {
		const root = render(DataTable, {
			caption: '1 gift.',
			columns: FILTERED_COLUMNS,
			rows: FILTERED_ROWS,
			filtering: filtering({ chips: [] })
		});

		expect(root.querySelector('.ds-filter-chips')).toBeNull();
		expect(root.querySelectorAll('thead [data-filter-trigger]').length).toBe(2);
	});

	it('keeps its header, triggers and chips when nothing matches, with the one span row', () => {
		// table-css's rule 7: a filtered table never swaps to a state card, so the filters that
		// emptied it stay in reach.
		const root = render(DataTable, {
			caption: 'Gifts',
			columns: FILTERED_COLUMNS,
			rows: [],
			empty: 'No gifts match these filters.',
			filtering: filtering()
		});

		expect(heads(root).map((head) => head.textContent)).toEqual([
			'Donor',
			'Status',
			'Method',
			'Amount'
		]);
		expect(root.querySelectorAll('thead [data-filter-trigger]').length).toBe(2);
		expect(root.querySelector('.ds-filter-chips')?.textContent).toContain('Status: A');
		// nothing is counted, so no sentence is drawn.
		expect(root.querySelector('.adm-tablecaption')).toBeNull();
		const body = bodyRows(root);
		expect(body.length).toBe(1);
		const cell = body[0]?.firstElementChild;
		expect(cell?.getAttribute('colspan')).toBe('4');
		expect(cell?.textContent).toBe('No gifts match these filters.');
	});

	it('leaves a table without filters as it was: nothing above an empty plane with no press', () => {
		const root = render(DataTable, {
			caption: 'Gifts',
			columns: FILTERED_COLUMNS,
			rows: [],
			empty: 'No gifts yet.'
		});

		expect(root.querySelector('.adm-tablelead')).toBeNull();
		expect(root.querySelector('[data-filter-trigger]')).toBeNull();
	});
});

describe('a row of totals', () => {
	it('names itself in the first column and lines its figures up under their own, above Load more', () => {
		const root = render(DataTable, {
			caption: 'Gifts',
			columns: COLUMNS,
			rows: GIFTS,
			totals: { received: 'Total', amount: '£30.00' },
			more: { state: 'idle', onLoad: () => {} }
		});
		const [totals, more] = root.querySelectorAll('tfoot > tr');

		expect(totals?.querySelector('th[scope="row"]')?.textContent).toBe('Total');
		expect([...(totals?.children ?? [])].map((cell) => cell.textContent)).toEqual([
			'Total',
			'',
			'£30.00'
		]);
		expect(totals?.lastElementChild?.classList.contains('ds-num')).toBe(true);
		expect(more?.querySelector('button')?.textContent).toBe('Load more');
	});

	it('stands with no Load more under it', () => {
		const root = render(DataTable, {
			caption: 'Gifts',
			columns: COLUMNS,
			rows: GIFTS,
			totals: { received: 'Total' }
		});
		expect(root.querySelectorAll('tfoot > tr')).toHaveLength(1);
	});
});

describe('a head’s info tip', () => {
	it('hangs off a button of its own beside the sort, which leaves the head its label for a name', () => {
		const words = 'What each gift came to.';
		const root = render(DataTable, {
			caption: 'Gifts',
			columns: [
				{ key: 'amount', label: 'Amount', sort: { href: '?sort=amount', dir: null }, info: words }
			],
			rows: GIFTS
		});
		const head = root.querySelector('thead th');
		const press = head?.querySelector('button');

		expect(press?.getAttribute('aria-label')).toBe(words);
		expect(press?.closest('a')).toBeNull();
		// a press opens the tip, which is the only way to it on a touch screen.
		expect(press?.getAttribute('data-ds-tip-press')).toBe('open');
		const tip = head?.querySelector(`#${CSS.escape(press?.getAttribute('data-ds-tip') ?? '')}`);
		expect(tip?.textContent).toBe(words);
		const name = head?.getAttribute('aria-labelledby') ?? '';
		expect(document.getElementById(name)?.textContent).toBe('Amount');
	});
});

describe('Load more', () => {
	const OLDER: Row = {
		id: 'gift-joan',
		cells: { received: '2026-07-02', donor: 'Joan Clarke', amount: '£8.00' }
	};
	const table = (over: object) => ({
		caption: 'Gifts, newest first.',
		columns: COLUMNS,
		rows: GIFTS,
		...over
	});
	const press = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('tfoot button');
	const status = (root: HTMLElement) => root.querySelector('[role="status"]')?.textContent;

	it('ends the table on the press, in one cell across every column', () => {
		const onLoad = vi.fn();
		const root = render(DataTable, table({ more: { state: 'idle', onLoad } }));
		const cells = root.querySelectorAll('table > tfoot > tr > td');

		expect(cells).toHaveLength(1);
		expect(cells[0]?.getAttribute('colspan')).toBe('3');
		expect(press(root)?.textContent).toBe('Load more');
		act(() => press(root)?.click());
		expect(onLoad).toHaveBeenCalledOnce();
	});

	it('reads the words a screen gives it, and its own once a load fails', () => {
		const moreWords = { idle: 'View More', loading: 'Loading...' };
		const onLoad = () => {};
		const { root, again } = mount(DataTable, table({ moreWords, more: { state: 'idle', onLoad } }));
		expect(press(root)?.textContent).toBe('View More');
		again(table({ moreWords, more: { state: 'loading', onLoad } }));
		expect(press(root)?.textContent).toBe('Loading...');
		again(table({ moreWords, more: { state: 'failed', onLoad } }));
		expect(press(root)?.textContent).toBe('Couldn’t load more. Try again.');
	});

	it('draws no foot once every row is here, and no announcements on a list read whole', () => {
		const here = render(DataTable, table({ more: null }));
		const whole = render(DataTable, table({}));

		expect(here.querySelector('tfoot')).toBeNull();
		expect(whole.querySelector('tfoot')).toBeNull();
		expect(whole.querySelector('[role="status"], [role="alert"]')).toBeNull();
	});

	it('holds the press busy and focusable while the rows are on their way', () => {
		const onLoad = vi.fn();
		const root = render(DataTable, table({ more: { state: 'loading', onLoad } }));

		expect(press(root)?.textContent).toBe('Loading');
		expect(press(root)?.getAttribute('aria-busy')).toBe('true');
		expect(press(root)?.getAttribute('aria-disabled')).toBe('true');
		expect(press(root)?.disabled).toBe(false);
		act(() => press(root)?.click());
		expect(onLoad).not.toHaveBeenCalled();
	});

	it('says a failed load on the press and aloud, and the press asks again', () => {
		const onLoad = vi.fn();
		const { root, again } = mount(DataTable, table({ more: { state: 'loading', onLoad } }));
		const alert = root.querySelector('[role="alert"]');
		expect(alert?.textContent).toBe('');

		again(table({ more: { state: 'failed', onLoad } }));

		expect(press(root)?.textContent).toBe('Couldn’t load more. Try again.');
		expect(alert?.textContent).toBe('Couldn’t load more. Try again.');
		act(() => press(root)?.click());
		expect(onLoad).toHaveBeenCalledOnce();
	});

	it('says how many rows stand once more arrive, and keeps focus on the press while any remain', () => {
		const more = { state: 'idle', onLoad: () => {} };
		const { root, again } = mount(DataTable, table({ more }));
		expect(status(root)).toBe('');
		press(root)?.focus();
		act(() => press(root)?.click());

		again(table({ rows: [...GIFTS, OLDER], more }));

		expect(status(root)).toBe('3 rows shown');
		expect(document.activeElement).toBe(press(root));
	});

	it('says no count once a filter replaces the rows it counted', () => {
		const more = { state: 'idle', onLoad: () => {} };
		const { root, again } = mount(DataTable, table({ more }));
		act(() => press(root)?.click());
		again(table({ rows: [...GIFTS, OLDER], more }));

		again(table({ rows: [OLDER], more }));

		expect(status(root)).toBe('');
	});

	it('says no count when the rows are put in a new order after a press that failed', () => {
		const more = { state: 'idle', onLoad: () => {} };
		const { root, again } = mount(DataTable, table({ more }));
		act(() => press(root)?.click());
		again(table({ more: { ...more, state: 'failed' } }));

		again(table({ rows: [...GIFTS].reverse(), more }));

		expect(status(root)).toBe('');
	});

	it('says nothing when a row is added at the top with no press', () => {
		const more = { state: 'idle', onLoad: () => {} };
		const { root, again } = mount(DataTable, table({ more }));

		again(table({ rows: [OLDER, ...GIFTS], more }));

		expect(status(root)).toBe('');
	});

	it('puts focus on the first row the last batch brought, past a row added at the top meanwhile', () => {
		const more = { state: 'idle', onLoad: () => {} };
		const { root, again } = mount(DataTable, table({ more }));
		press(root)?.focus();
		act(() => press(root)?.click());
		again(table({ more: { ...more, state: 'loading' } }));
		const NEW: Row = { id: 'gift-new', cells: { received: '2026-07-05', donor: 'Alan Turing' } };

		again(table({ rows: [NEW, ...GIFTS, OLDER], more: null }));

		// this row has no control, so its header cell takes the focus.
		expect(document.activeElement).toBe(bodyRows(root)[3]?.firstElementChild);
		expect(status(root)).toBe('4 rows shown');
	});

	it('puts focus on that row’s first control where it has one', () => {
		const more = { state: 'idle', onLoad: () => {} };
		const { root, again } = mount(DataTable, table({ more }));
		press(root)?.focus();
		act(() => press(root)?.click());
		const linked = { ...OLDER, cells: { ...OLDER.cells, donor: <a href="/joan">Joan Clarke</a> } };

		again(table({ rows: [...GIFTS, linked], more: null }));

		expect(document.activeElement).toBe(root.querySelector('a[href="/joan"]'));
	});

	it('leaves focus where the reader moved it while the last rows were on their way', () => {
		const more = { state: 'idle', onLoad: () => {} };
		const { root, again } = mount(DataTable, table({ more }));
		act(() => press(root)?.click());
		const frame = root.querySelector<HTMLElement>('.ds-table-scroll');
		frame?.setAttribute('tabindex', '0');
		frame?.focus();

		again(table({ rows: [...GIFTS, OLDER], more: null }));

		expect(document.activeElement).toBe(frame);
	});
});
