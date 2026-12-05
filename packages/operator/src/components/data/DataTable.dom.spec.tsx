import { act, useState } from 'react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { ruleOf, sheet } from '../../styles/sheet-rule.testing';
import { mount, render } from '../render.testing';
import { Mark, type MarkName } from '../status/Mark.jsx';
import { type Column, DataTable, type Row } from './DataTable.jsx';

// what a table is besides the values in it: a shape that does not move between one page of results
// and the next, a name a reader arriving inside it is given, and a reading per cell that comes from
// what is in the cell rather than from the column it sits under.
//
// none of that is visible to this pool and none of it needs to be — ../../../vitest.config.ts renders
// into happy-dom, which lays nothing out. what is asserted here is the markup that decides it: the
// registry's frame and its name, the row headers it pins, the class that ends a figure column and
// the one that pins the actions, and the name on the `<table>` element. the sheet that draws them is
// ../../registry/styles/table-css.css; nothing checks the two stay in step any more.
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

/** `--admin-space-5` as tokens.css states it, in rem and in the pixels happy-dom's 16px root makes of it. */
const INSET_REM = Number(/--admin-space-5:\s*([\d.]+)rem/.exec(sheet('tokens.css'))?.[1]);
const INSET = INSET_REM * 16;

/**
 * `--admin-space-5`, the inset the pin's room is measured against, at tokens.css's own value. it is
 * stated on the frame's own selector because happy-dom inherits no custom property from an ancestor.
 */
function insetStated() {
	const tokens = document.createElement('style');
	tokens.textContent = `.ds-table-scroll { --admin-space-5: ${INSET_REM}rem; }`;
	document.head.append(tokens);
	onTestFinished(() => tokens.remove());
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

	it('shows a capped list’s note after its caption, and nowhere when nothing is counted', () => {
		const capped = render(DataTable, {
			caption: '2 gifts, newest first.',
			capNote: 'Showing the first 2.',
			columns: COLUMNS,
			rows: GIFTS
		});
		const empty = render(DataTable, {
			caption: 'Gifts',
			capNote: 'Showing the first 2.',
			columns: COLUMNS,
			rows: [],
			empty: 'No gifts yet.'
		});

		expect(capped.querySelector('.adm-tablecaption')?.textContent).toBe(
			'2 gifts, newest first. Showing the first 2.'
		);
		expect(empty.querySelector('.adm-tablecaption')).toBeNull();
		expect(empty.textContent).not.toContain('Showing the first 2.');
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
		expect(link?.getAttribute('class')).toBe('adm-sort');
		expect(link?.textContent).toBe('Name');
	});

	it('says nothing about a direction while the table is not sorted by it', () => {
		// a mark is reserved for the state a column is in, and "could be sorted" is not one: drawn
		// on every sortable head, the mark on the one that is sorted stops being the answer to
		// which column the rows are in the order of.
		const root = render(DataTable, {
			caption: '2 donors, newest first.',
			columns: SORTABLE,
			rows: DONORS
		});
		const head = heads(root)[1];

		expect(head?.getAttribute('aria-sort')).toBeNull();
		expect(head?.querySelector('a svg')).toBeNull();
	});

	it('states the direction on the head and draws it once inside the link', () => {
		// the head carries the direction and the mark carries no name of its own, so a reader
		// meeting the column is told which way it runs once rather than twice.
		const root = render(DataTable, {
			caption: '2 donors, newest first.',
			columns: SORTABLE,
			rows: DONORS
		});
		const head = heads(root)[2];

		expect(head?.getAttribute('aria-sort')).toBe('descending');
		expect(head?.querySelectorAll('a svg').length).toBe(1);
		expect(head?.querySelector('a svg')?.innerHTML).toBe(glyph('chevron-down'));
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
		expect(head?.querySelector('a svg')?.innerHTML).toBe(glyph('chevron-up'));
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

describe('a first column as wide as its frame', () => {
	const WITH_ACTIONS: readonly Column[] = [
		{ key: 'donor', label: 'Donor' },
		{ key: 'amount', label: 'Amount', kind: 'money' },
		{ key: 'press', label: 'Actions', actions: true }
	];
	const LONG = 'grace.hopper.navy.retired.admiral@very-long-subdomain.example.org';
	const ROWS: readonly Row[] = [
		{
			id: 'gift-grace',
			cells: { donor: LONG, amount: '£5.00', press: <button type="button">Refund</button> }
		}
	];

	/**
	 * the first column's width, which this pool cannot measure: a head or a cell that is first in its
	 * row reports `first`, a span row's one cell the whole table, and every other cell nothing.
	 */
	function firstColumn(first: number) {
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
			this: Element
		) {
			return { width: this.matches('tr > :first-child') ? first : 0 } as DOMRect;
		});
	}

	/**
	 * what the sheet does to the cell, read off the class the table wrote. happy-dom has no cascade,
	 * so the `static` the sheet gives an unpinned frame's first column is restated here, and the
	 * sheet's own rule is pinned in ../../styles/plane-contains.spec.ts.
	 */
	function stickyWhere() {
		const real = window.getComputedStyle;
		vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) =>
			el.matches('td, th')
				? ({
						position:
							el.matches('tr > :first-child') && el.closest('.adm-tableframe--unpinned') === null
								? 'sticky'
								: 'static'
					} as CSSStyleDeclaration)
				: real(el, pseudo)
		);
	}

	const render375 = () => {
		const resize = laidOut({ frame: 333, table: 1285 });
		const root = render(DataTable, { caption: 'Gifts', columns: WITH_ACTIONS, rows: ROWS });
		return { root, resize, frame: root.querySelector<HTMLElement>('.ds-table-scroll') };
	};

	it('leaves no pinned column, and keeps the value whole', () => {
		firstColumn(428);
		const { root, frame } = render375();

		expect(frame?.classList.contains('adm-tableframe--unpinned')).toBe(true);
		// whole: the value is the cell's text, with no clipping, ellipsis or break rule written on the
		// markup, and the registry's cap and wrap on the first column are untouched.
		expect(root.querySelector('tbody th')?.textContent).toBe(LONG);
		expect(root.querySelector('[style]')).toBeNull();
	});

	// each outcome beside its opposite: the pin starts drawn, so a "keeps it" case alone would pass
	// with `measure` never running.
	it.each([
		{ first: 428, unpinned: true },
		{ first: 176, unpinned: false }
	])(
		'a first column $first wide in a 333 frame leaves unpinned: $unpinned',
		({ first, unpinned }) => {
			firstColumn(first);
			const { frame } = render375();

			expect(frame?.classList.contains('adm-tableframe--unpinned')).toBe(unpinned);
		}
	);

	it('keeps the pin while the frame shows two insets beside it, and drops it a pixel past that', () => {
		// two insets is the least of the other columns the pin leaves in view.
		insetStated();
		firstColumn(333 - 2 * INSET);
		expect(render375().frame?.classList.contains('adm-tableframe--unpinned')).toBe(false);

		firstColumn(333 - 2 * INSET + 1);
		expect(render375().frame?.classList.contains('adm-tableframe--unpinned')).toBe(true);
	});

	it('follows the frame: a column that fits a desktop frame is unpinned at a phone’s', () => {
		firstColumn(428);
		const { frame, resize } = render375();
		expect(frame?.classList.contains('adm-tableframe--unpinned')).toBe(true);

		resize({ frame: 1102, table: 1286 });
		expect(frame?.classList.contains('adm-tableframe--unpinned')).toBe(false);

		resize({ frame: 333, table: 1285 });
		expect(frame?.classList.contains('adm-tableframe--unpinned')).toBe(true);
	});

	it('judges the head as well as the cells, so a wide head alone drops the pin', () => {
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
			this: Element
		) {
			return { width: this.matches('thead th:first-child') ? 428 : 100 } as DOMRect;
		});
		expect(render375().frame?.classList.contains('adm-tableframe--unpinned')).toBe(true);
	});

	it('does not read an empty list’s span row as a wide first column', () => {
		// the span row's one cell is the table wide and is never pinned, so it says nothing of the column.
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
			this: Element
		) {
			return { width: this.matches('tbody td') ? 960 : 120 } as DOMRect;
		});
		laidOut({ frame: 333, table: 960 });
		const root = render(DataTable, { caption: 'Gifts', columns: WITH_ACTIONS, empty: 'None.' });

		expect(
			root.querySelector('.ds-table-scroll')?.classList.contains('adm-tableframe--unpinned')
		).toBe(false);
	});

	it('lets a focused action scroll all the way in, with no pinned cell to pad against', () => {
		// the defect: with the pin wider than the frame the frame's scroll padding is as wide as the
		// frame, and no scroll position clears it. unpinned, only the inset pads.
		const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
		stickyWhere();
		firstColumn(428);
		const { root, frame } = render375();
		const control = root.querySelector('tbody td:last-child button') as HTMLElement;

		act(() => control.focus());

		expect(frame?.style.scrollPaddingInlineStart).toBe('var(--admin-space-5)');
		expect(scrolled).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
	});

	it('still pads against a pinned column that fits', () => {
		const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
		stickyWhere();
		firstColumn(176);
		const { root, frame } = render375();
		const control = root.querySelector('tbody td:last-child button') as HTMLElement;

		act(() => control.focus());

		expect(frame?.style.scrollPaddingInlineStart).toBe('calc(176px + var(--admin-space-5))');
		expect(scrolled).toHaveBeenCalledTimes(1);
	});
});

describe('a first column beside actions pinned at the frame’s end', () => {
	const WITH_ACTIONS: readonly Column[] = [
		{ key: 'supporter', label: 'Supporter' },
		{ key: 'page', label: 'Page' },
		{ key: 'press', label: 'Actions', actions: true }
	];
	const ROWS: readonly Row[] = [
		{
			id: 'maya',
			cells: {
				supporter: 'maya.reyes.long.address@example.org',
				page: 'Riverside half marathon',
				press: <button type="button">Remove</button>
			}
		}
	];

	/**
	 * the first and last columns' widths, and whether the last is pinned — the registry pins it only
	 * from md up, which this pool cannot match a query against.
	 */
	function ends(widths: { first: number; last: number }, lastPinned: boolean) {
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
			this: Element
		) {
			const width = this.matches('tr > :first-child')
				? widths.first
				: this.matches('tr > :last-child')
					? widths.last
					: 0;
			return { width } as DOMRect;
		});
		const real = window.getComputedStyle;
		vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) =>
			el.matches('td, th')
				? ({
						position:
							(lastPinned && el.matches('tr > :last-child')) ||
							(el.matches('tr > :first-child') && el.closest('.adm-tableframe--unpinned') === null)
								? 'sticky'
								: 'static'
					} as CSSStyleDeclaration)
				: real(el, pseudo)
		);
	}

	const render800 = () => {
		laidOut({ frame: 800, table: 1300 });
		const root = render(DataTable, { caption: 'Supporters', columns: WITH_ACTIONS, rows: ROWS });
		return root.querySelector<HTMLElement>('.ds-table-scroll');
	};

	// 500 + 350 > 800, so the sum is what drops the pin; with the actions scrolling, the same widths
	// leave the first column alone, and only a measurement can tell the two apart.
	it.each([
		{ where: 'pinned from md up', lastPinned: true, unpinned: true },
		{ where: 'scrolling below md', lastPinned: false, unpinned: false }
	])(
		'with the actions $where, 500 and 350 in 800 leaves unpinned: $unpinned',
		({ lastPinned, unpinned }) => {
			// each fits alone; pinned together they overlap, and every middle column slides under both.
			ends({ first: 500, last: 350 }, lastPinned);
			expect(render800()?.classList.contains('adm-tableframe--unpinned')).toBe(unpinned);
		}
	);

	// no control scrolls between the pins, and two insets is the least left in view; a column 20
	// wider leaves a slit. one render per case, since `ends` spies `getComputedStyle`.
	it.each([
		{ first: 800 - 350 - 2 * INSET, unpinned: false },
		{ first: 800 - 350 - 2 * INSET + 1, unpinned: true },
		{ first: 800 - 350 - 2 * INSET + 20, unpinned: true }
	])(
		'beside 350 of actions in 800, a first column of $first leaves unpinned: $unpinned',
		({ first, unpinned }) => {
			insetStated();
			ends({ first, last: 350 }, true);
			expect(render800()?.classList.contains('adm-tableframe--unpinned')).toBe(unpinned);
		}
	);
});

describe('a first column leaving too little room for a control beside it', () => {
	// the room a pinned first column leaves is where a focused control is scrolled to, between the
	// pinned cell and the frame's edge with `--admin-space-5` clear of each, so the pin holds only
	// while that room fits the widest control in the cells that scroll.
	const COLUMNS_WITH_PRESS: readonly Column[] = [
		{ key: 'supporter', label: 'Supporter' },
		{ key: 'page', label: 'Page' },
		{ key: 'press', label: 'Actions', actions: true }
	];
	const ROWS: readonly Row[] = [
		{
			id: 'maya',
			cells: {
				supporter: 'maya.reyes@example.org',
				page: 'Riverside half marathon',
				press: <button type="button">Hide page</button>
			}
		}
	];

	/**
	 * the first column at `first`, every control at `control`, and the end column pinned at `end`
	 * where one is given, with the inset stated.
	 */
	function measured(widths: { first: number; control: number; end?: number }) {
		const endPinned = widths.end !== undefined;
		insetStated();
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
			this: Element
		) {
			const width = this.matches('tr > :first-child')
				? widths.first
				: endPinned && this.matches('tr > :last-child')
					? (widths.end ?? 0)
					: this.matches('a, button')
						? widths.control
						: 0;
			return { width } as DOMRect;
		});
		const real = window.getComputedStyle;
		vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) =>
			el.matches('td, th')
				? ({
						position:
							(endPinned && el.matches('tr > :last-child')) ||
							(el.matches('tr > :first-child') && el.closest('.adm-tableframe--unpinned') === null)
								? 'sticky'
								: 'static'
					} as CSSStyleDeclaration)
				: real(el, pseudo)
		);
	}

	const unpinned = (rows: readonly Row[] = ROWS, frame = 340) => {
		laidOut({ frame, table: 900 });
		const root = render(DataTable, { caption: 'Supporters', columns: COLUMNS_WITH_PRESS, rows });
		return root.querySelector('.ds-table-scroll')?.classList.contains('adm-tableframe--unpinned');
	};

	it('drops the pin where the room left is narrower than a control and its two insets', () => {
		// a phone's frame, a column as wide as an address, and a press the keyboard reaches: 60px is
		// left, and the 80px press would come to rest under the pinned cell.
		measured({ first: 280, control: 80 });
		expect(unpinned()).toBe(true);
	});

	// the room holds the 80px control and both insets exactly at the first row, and not a pixel more.
	it.each([
		{ first: 340 - 80 - 2 * INSET, drops: false },
		{ first: 340 - 80 - 2 * INSET + 1, drops: true }
	])('at a first column of $first px of 340, drops the pin: $drops', ({ first, drops }) => {
		measured({ first, control: 80 });
		expect(unpinned()).toBe(drops);
	});

	// nothing focusable outside the first column: two insets is the least that keeps the pin, and 4px
	// less would show the other columns as a slit.
	it.each([
		{ first: 340 - 2 * INSET, drops: false },
		{ first: 340 - 2 * INSET + 4, drops: true }
	])(
		'with no control between the pins, a first column of $first of 340 drops the pin: $drops',
		({ first, drops }) => {
			const plain: readonly Row[] = [
				{ id: 'maya', cells: { supporter: 'maya.reyes@example.org', page: 'Riverside' } }
			];
			measured({ first, control: 80 });
			expect(unpinned(plain)).toBe(drops);
		}
	);

	it('counts no control in a pinned cell, which is always in view', () => {
		// the press sits in the end column, pinned from md up: 50px is left and nothing scrolls into it.
		// paired with the first case, which drops the pin at the same room for a press that scrolls.
		measured({ first: 400, control: 80, end: 350 });
		expect(unpinned(ROWS, 800)).toBe(false);
	});

	it('counts no control in the first column either', () => {
		// paired with the first case: the same 60px of room, with the only press inside the pin.
		measured({ first: 280, control: 80 });
		const rows: readonly Row[] = [
			{
				id: 'maya',
				cells: { supporter: <a href="/maya">maya.reyes@example.org</a>, page: 'Riverside' }
			}
		];
		expect(unpinned(rows)).toBe(false);
	});
});

describe('a table whose rows change under a frame that keeps its size', () => {
	// a table narrower than its frame is drawn at the frame's width (`min-inline-size: 100%` in the
	// registry's sheet), so new rows can widen the first column with no box changing size and no
	// resize reported.
	const NARROW = 'Ada';
	const WIDE = 'grace.hopper.navy.retired.admiral@very-long-subdomain.example.org';
	const rowsNamed = (name: string): readonly Row[] => [
		{ id: 'one', cells: { received: '2026-07-04', donor: name, amount: '£5.00' } }
	];
	const BY_DONOR: readonly Column[] = [
		{ key: 'donor', label: 'Donor' },
		{ key: 'received', label: 'Received', kind: 'date' },
		{ key: 'amount', label: 'Amount', kind: 'money' }
	];

	it('keeps its observer and reads no layout when a re-render hands it fresh arrays of the same rows', () => {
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
		const read = vi.spyOn(Element.prototype, 'getBoundingClientRect');

		again({ caption: 'Gifts', columns: [...BY_DONOR], rows: rowsNamed(NARROW) });
		again({ caption: 'Gifts', columns: [...BY_DONOR], rows: rowsNamed(NARROW) });

		expect(built).toHaveBeenCalledTimes(1);
		expect(read).not.toHaveBeenCalled();
	});

	it('measures the pin again when the rows are swapped', async () => {
		insetStated();
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
			this: Element
		) {
			const first = this.matches('tbody tr > :first-child');
			return { width: first && this.textContent === WIDE ? 340 : first ? 60 : 0 } as DOMRect;
		});
		laidOut({ frame: 340, table: 340 });
		const { root, again } = mount(DataTable, {
			caption: 'Gifts',
			columns: BY_DONOR,
			rows: rowsNamed(NARROW)
		});
		const frame = root.querySelector('.ds-table-scroll');
		expect(frame?.classList.contains('adm-tableframe--unpinned')).toBe(false);

		again({ caption: 'Gifts', columns: BY_DONOR, rows: rowsNamed(WIDE) });
		// the redrawn cells are reported as a mutation, which the document delivers as a microtask.
		await act(async () => {});

		expect(frame?.classList.contains('adm-tableframe--unpinned')).toBe(true);
	});
});

describe('a column holding what a donor wrote', () => {
	const NOTE =
		'For the winter kitchen, in memory of my grandmother, who cooked there every Thursday for thirty years and never once let anyone leave hungry.';
	const WITH_NOTE: readonly Column[] = [
		...COLUMNS,
		{ key: 'note', label: 'Message', kind: 'whole' }
	];

	it('draws the value in a block of its own, inside the cell', () => {
		// the registry keeps every cell on one line and draws the table `max-content` wide, so a
		// wrap rule on the cell itself still leaves it its text's one-line width
		// (packages/operator/src/registry/styles/table-css.usage.md, a column that wraps). the block
		// is what the cap holds.
		const root = render(DataTable, {
			caption: 'Gifts',
			columns: WITH_NOTE,
			rows: [{ id: 'gift-ada', cells: { ...GIFTS[0]?.cells, note: NOTE } }]
		});
		const cell = cellsOf(bodyRows(root)[0])[3];

		expect(cell?.children).toHaveLength(1);
		expect(cell?.firstElementChild?.className).toBe('adm-cell__whole');
		expect(cell?.textContent).toBe(NOTE);
	});

	it('draws a cell stating the reading the same way, and no other reading in a block', () => {
		const root = render(DataTable, {
			caption: 'Gifts',
			columns: COLUMNS,
			rows: [
				{
					id: 'gift-ada',
					cells: { ...GIFTS[0]?.cells, amount: { reading: 'whole', value: NOTE } }
				}
			]
		});

		expect(root.querySelectorAll('.adm-cell__whole')).toHaveLength(1);
		expect(root.querySelector('tbody td:last-child > .adm-cell__whole')?.textContent).toBe(NOTE);
	});

	it('leaves a missing value as its column’s dash, with no block around it', () => {
		const root = render(DataTable, {
			caption: 'Gifts',
			columns: WITH_NOTE,
			rows: [{ id: 'gift-ada', cells: { ...GIFTS[0]?.cells, note: null } }]
		});

		expect(root.querySelector('.adm-cell__whole')).toBeNull();
		expect(cellsOf(bodyRows(root)[0])[3]?.textContent).toBe('—');
	});

	it('wraps the block at the prose measure, and an unbroken run anywhere', () => {
		const whole = ruleOf(sheet('adm.css'), '.adm-cell__whole');

		expect(whole.get('white-space')).toBe('normal');
		expect(whole.get('overflow-wrap')).toBe('anywhere');
		expect(whole.get('max-inline-size')).toBe('var(--admin-measure-prose)');
	});
});

describe('a cell holding a row’s presses', () => {
	it('keeps them on one line in every table, from one rule in the sheet', () => {
		// a cell of the registry's table never wraps (table-css.usage.md), so the presses keep their
		// column as wide as they are and the frame scrolls rather than stacking them.
		expect(ruleOf(sheet('adm.css'), '.adm-tableframe .adm-actions').get('flex-wrap')).toBe(
			'nowrap'
		);
	});
});
