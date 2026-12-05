import { useEffect, useId, useRef, useState } from 'react';
import { Mark } from '../status/Mark.jsx';

/**
 * @import { ReactNode } from 'react'
 */

/**
 * a column's `kind` is the reading its cells take. the registry's table
 * (packages/operator/src/registry/styles/table-css.usage.md) draws every cell one way — tabular
 * figures, never wrapping — and has one reading of its own, `ds-num`, which end-aligns a figure
 * column's head and cells. `count` and `money` are both that; `date` wears nothing and is drawn as
 * prose, on one line like every registry cell; a column with no kind is prose. `whole` is free
 * text of any length — a donor's message — and its value is drawn in a block, `.adm-cell__whole`
 * in packages/operator/src/styles/adm.css, which wraps it at the prose measure: the registry's
 * table is `max-content` wide, so a wrap set on the cell alone still leaves it the text's
 * one-line width, and wrapping such a column is the app's (table-css.usage.md, a column that
 * wraps).
 *
 * the four stay four, because the name of a reading is what a screen writes down: a column of
 * gifts keyed `money` lines its figures up correctly and tells the next reader they are amounts.
 *
 * @typedef {'count' | 'date' | 'money' | 'whole'} CellKind
 */

/**
 * what a cell may state for itself: every kind a column has, plus the two no column has. `prose` is
 * what a cell wears nothing for, and it is a reading rather than the absence of one, so a cell that
 * means it says so. `noted` is a figure with a word under it — the figure read as money and the
 * word on the line beneath, so the figures still line up down the column they are in.
 *
 * it is a type of its own and not more members of `CellKind`, because a `CellKind` is what a whole
 * column may be and neither of these is: only a cell has a note, and prose is the reading a column
 * with no kind already gives.
 *
 * @typedef {CellKind | 'prose' | 'noted'} Reading
 */

/**
 * the classes each reading is drawn with. it is a table rather than the reading's own name,
 * because a reading is what is in the cell and a class is what draws it, and the two are not one
 * to one: `noted` wears the figure's `ds-num` and its own `adm-cell--noted` for the word beneath
 * (packages/operator/src/styles/adm.css), and `date`, `whole` and `prose` wear nothing at all.
 *
 * @type {Record<Reading, readonly string[]>}
 */
const WORN = {
	count: ['ds-num'],
	date: [],
	money: ['ds-num'],
	whole: [],
	noted: ['ds-num', 'adm-cell--noted'],
	prose: []
};

/**
 * what a press on a sortable head leads to, and which way the column runs once it is the one the
 * rows are ordered by. `dir` is `null` on a head a press would sort by and the table is not sorted
 * by yet, which is a column with a destination and no state — the word is `aria-sort`'s own, so the
 * head states it as it arrives rather than translating it.
 *
 * the href is the caller's whole say over the press: only the screen knows what its other search
 * parameters are and whether pressing the sorted column again turns it over or clears it.
 *
 * @typedef {object} ColumnSort
 * @property {string} href
 * @property {'ascending' | 'descending' | null} dir
 */

/**
 * @typedef {object} Column
 * @property {string} key
 * @property {ReactNode} label
 * @property {boolean | undefined} [actions] whether the column holds a row's presses. the last
 * column being one is what pins it at the frame's end from md up, as the registry's table asks.
 * @property {CellKind | undefined} [kind]
 * @property {boolean | undefined} [neverDash] whether a missing value is left blank rather than dashed.
 * @property {ColumnSort | undefined} [sort] where a press on this head goes, and the direction the
 * column is in. a column without it is a label and nothing to press: sorting is the column's own
 * word rather than the table's, and a header row where every head led somewhere leaves the ones
 * that do standing out from nothing.
 */

/**
 * a cell that states the reading it takes, which wins over the column's. the reading belongs to
 * what is actually in the cell: a column of figures whose cell holds a sentence is still a
 * sentence, and a figure's end alignment is the wrong reading for one.
 *
 * @typedef {object} Cell
 * @property {Reading} reading
 * @property {ReactNode} value
 */

/**
 * a row is read by the columns' own keys, and a cell it has nothing for is the empty reading.
 *
 * the identity is the row's own and is what keys it. it is a field beside the cells rather than
 * one of them, so that a column may be keyed anything at all without colliding with it — and it
 * comes from the caller because only the caller knows what a row is: keyed by position instead,
 * two rows that swap places keep each other's cells.
 *
 * @typedef {object} Row
 * @property {string} id
 * @property {Record<string, ReactNode | Cell>} cells
 */

/**
 * @typedef {object} DataTableProps
 * @property {ReactNode} [caption]
 * @property {ReactNode} [capNote]
 * @property {readonly Column[] | undefined} [columns]
 * @property {readonly Row[] | undefined} [rows]
 * @property {ReactNode} [empty]
 * @property {ReactNode} [press] what acts on the list, drawn at the trailing edge of the caption's
 *   line. the table draws no control of its own: only the screen knows what pressing it does, so
 *   what arrives here is already the element it wants pressed — one press, or a row of them the
 *   screen has already arranged. it is a press and not a name — a plane holding one is named by its
 *   caption or by the screen's noun exactly as a plane without one is.
 * @property {ReactNode} [add]
 * @property {string | undefined} [addHref]
 * @property {string | undefined} [captionId] the id the caption paragraph is drawn with and the
 *   table is named by. it is stated only where a screen needs to name that paragraph from somewhere
 *   else; left alone it is the table's own, because two counted tables on one page taking one
 *   written-down id emit it twice and the second table's name resolves to the first one's sentence.
 * @property {string | undefined} [namedBy] the id of a name the screen already draws over this
 *   plane — a heading of its own. where it is stated the plane and the table are named from it
 *   rather than from the caption, so a list standing under a heading is not named a second time in
 *   the same words; `caption` is then only ever the sentence that counts the rows.
 * @property {string | undefined} [frameId] the id the scrolling frame is drawn with, stated only
 *   where a screen sends focus to it from outside the table.
 */

/**
 * what a cell holds, and the classes its reading is drawn with: its own reading where it states
 * one, its column's kind where it does not, and nothing where the column has no kind either.
 *
 * a `whole` value comes back inside its block, which is what the cell then holds.
 *
 * @param {ReactNode | Cell} held
 * @param {CellKind | undefined} column
 * @returns {{ value: ReactNode, worn: readonly string[] }}
 */
function read(held, column) {
	const stated = held !== null && typeof held === 'object' && 'reading' in held;
	const reading = stated ? held.reading : (column ?? 'prose');
	const value = stated ? held.value : /** @type {ReactNode} */ (held);
	return {
		value: reading === 'whole' ? <div className="adm-cell__whole">{value}</div> : value,
		worn: WORN[reading]
	};
}

/* a wide data plane, drawn as the registry's table
   (packages/operator/src/registry/styles/table-css.usage.md): one table at every width, which
   scrolls sideways inside `ds-table-scroll` rather than squeezing a column, with its first column
   pinned as a row header and its last pinned too when that column is a row's actions. the frame
   is focusable, a region when it has a name, and carries the ring.
   the caption pluralises and, when the list is capped, gains a second sentence — that sentence
   is the entire affordance, because no next page exists. it stands outside the frame rather
   than inside the table as a `<caption>`: a caption is part of the table, so it travels sideways
   with everything else when the plane scrolls.

   it is drawn only where there are rows to count. with none there is no count worth stating, and
   the row inside the table says what the screen is waiting for.

   the sentence and what the screen hands as `press` share a line, and `.adm-tablelead` is what
   holds them on it. a press has nowhere else to sit that is both above the plane and tied to it: standing on
   its own row above the caption it lines up with neither the strip over the page nor the plane's
   own edge. the wrapper is drawn where there is either thing to hold, so a plane with a caption
   and no press keeps the sentence it already had, and a plane with neither draws nothing at all.

   the frame is a region and the table inside it is named too, from the same sentence. they are two
   elements a reader arrives at separately — the frame by tabbing to it, the table by entering it —
   and a table with no name of its own is one a reader meets knowing only how many columns it has.
   the registry writes the role out, so it is written out here — where there is a name to give it:
   a table with neither a heading nor a caption draws its frame with no role at all.

   the frame takes the tab stop only while the table is wider than it: a table that fits has
   nothing to scroll, and a stop on it is a place to land that does nothing. it is drawn with the
   stop, as the registry asks, so that a wide table is reachable before this has measured anything.
   a frame that fits takes no `tabindex`, as the registry draws it, unless the screen names it by
   `frameId`: a frame a screen sends focus to keeps `tabindex="-1"` so the landing can take it
   (packages/app/src/lib/admin/donations/waiting-pledges.tsx lands Mark received's there).

   the first column stays pinned only while it leaves part of the frame showing other columns —
   at least the `--admin-space-5` inset on each side that a focused control is kept clear by. a
   long unbroken value — an email, a destination address — can make that column as wide as a
   phone's frame, and a pinned column that wide hides every other column with nothing to say they
   exist, and a control in a later cell cannot be scrolled clear of it. the actions pinned at the
   frame's end take their share of the frame too, so the two are measured together: where they
   fill the frame, the first column scrolls with the rest (`adm-tableframe--unpinned` in
   packages/operator/src/styles/adm.css). pinned or not, the value is kept whole and wrapped at
   the registry's cap on the first column (`100cqi - 8rem`, `100cqi - 20rem` beside end-pinned
   actions from md up, never under 11rem, in packages/operator/src/registry/styles/table-css.css):
   never clipped, never cut short.

   a screen that draws a heading over its list hands it back as `namedBy`, and that heading is then
   the name rather than the caption. a plane under a heading is named already: taking the caption's
   word as well is the screen's noun read twice in a row, once as the heading and once as the
   region the reader has just stepped into. */
/** @param {DataTableProps} props */
export function DataTable({
	caption,
	capNote,
	columns = [],
	rows = [],
	empty,
	press,
	add,
	addHref = '#',
	captionId,
	namedBy,
	frameId
}) {
	// the caption's own id, stated from `useId` where the screen did not write one down —
	// ./RecordCard.jsx does the same for the same reason. two counted tables on one page
	// taking one written-down id emit it twice, and the second table's name then resolves to the
	// first table's sentence.
	const own = useId();
	const captionedBy = captionId ?? own;
	const counted = caption != null && rows.length > 0;
	// the name the plane and the table take, and it is one of three things: a heading the screen
	// already draws over them, the sentence counting the rows, or the screen's own noun where
	// neither is there. a heading outranks the caption because a plane standing under one is named
	// already — the caption saying the same word again is the noun read twice in a row.
	const namedFrom = namedBy ?? (counted ? captionedBy : undefined);
	const named = namedFrom === undefined && typeof caption === 'string' ? caption : undefined;
	// `false` as well as nothing, because a screen offering the press conditionally writes
	// `press={mayAdd && <Button …/>}` and the falsy half of that is a boolean rather than nothing —
	// held only against null, it draws an empty line and a step above the plane with no control on it.
	const pressed = press != null && press !== false;
	const [wide, setWide] = useState(true);
	// whether the first column is pinned. it is drawn pinned, as the registry asks, until it and the
	// end-pinned actions are measured to leave too little of the frame between them: pins that wide
	// cover every other column, overlap each other, and leave a control in a later cell nowhere to be
	// scrolled to. the room has to hold the widest control in the cells that scroll, with the inset
	// `revealFocused` keeps clear on each side, or a keyboard arrival comes to rest under a pin; with
	// no control there it still holds the two insets, so the columns between the pins show as more
	// than a slit. the value is never cut to fit — it stays whole, wrapped at the registry's cap on
	// the first column, and the row scrolls sideways, every column reachable.
	const [pinned, setPinned] = useState(true);
	/** @type {import('react').RefObject<HTMLDivElement | null>} */
	const frame = useRef(null);
	useEffect(() => {
		const el = frame.current;
		if (el === null || typeof ResizeObserver === 'undefined') return;
		const measure = () => {
			// an unlaid-out frame (no width at all) says nothing about the table, so it keeps its stop.
			if (el.clientWidth === 0) return;
			setWide(el.scrollWidth > el.clientWidth);
			// the head and the first row of cells that is not a span: a span row's one cell is the whole
			// table wide and is never pinned. a column is one width, so these agree unless the table has
			// no row to read, and then the head alone says.
			const row = [...el.querySelectorAll('tbody tr')].find((r) => r.children.length > 1);
			const first = widest([el.querySelector('thead th'), row?.firstElementChild]);
			// the last column counts only where the sheet pins it, which it does from md up alone.
			const end = widest(
				[el.querySelector('thead th:last-child:not(:first-child)'), row?.lastElementChild].filter(
					(cell) => cell != null && getComputedStyle(cell).position === 'sticky'
				)
			);
			const room = el.clientWidth - first - end;
			const control = widest(
				[...el.querySelectorAll(FOCUSABLE)].filter((node) => {
					const cell = node.closest('th, td');
					return (
						cell !== null &&
						cell !== cell.parentElement?.firstElementChild &&
						!(end > 0 && cell === cell.parentElement?.lastElementChild)
					);
				})
			);
			setPinned(room >= control + 2 * insetWidth(el));
		};
		const sizes = new ResizeObserver(measure);
		sizes.observe(el);
		for (const child of el.children) sizes.observe(child);
		// a table narrower than its frame is drawn at the frame's width (`min-inline-size: 100%` in
		// packages/operator/src/registry/styles/table-css.css), so new rows can widen the first column
		// with no observed box changing size. the drawn cells changing is what earns a measure, not a
		// render: screens build `rows` inline, and react writes the DOM only where the output differs.
		const drawn = new MutationObserver(measure);
		drawn.observe(el, { childList: true, subtree: true, characterData: true });
		measure();
		return () => {
			sizes.disconnect();
			drawn.disconnect();
		};
	}, []);
	// a listener on the frame rather than `onFocus`: the frame draws no role when it has no name, and
	// a focus handler on a roleless `div` reads to the linter as a control made of a static element.
	useEffect(() => {
		const el = frame.current;
		if (el === null) return;
		el.addEventListener('focusin', revealFocused);
		return () => el.removeEventListener('focusin', revealFocused);
	}, []);
	const pinEnd = columns.at(-1)?.actions === true;
	// the registry's contract is a `div` written with `role="region"` and a name
	// (packages/operator/src/registry/styles/table-css.usage.md). a frame with no name to give takes
	// neither, because a region with no name is one ARIA does not allow.
	const region =
		namedFrom !== undefined || named !== undefined
			? { role: 'region', 'aria-labelledby': namedFrom, 'aria-label': named }
			: {};
	return (
		<>
			{counted || pressed ? (
				<div className="adm-tablelead">
					{counted ? (
						<p className="adm-tablecaption" id={captionedBy}>
							{caption}
							{capNote ? <> {capNote}</> : null}
						</p>
					) : null}
					{press}
				</div>
			) : null}
			<div
				ref={frame}
				id={frameId}
				className={[
					'adm-tableframe ds-table-scroll',
					pinEnd ? 'ds-table-scroll-pin-end' : '',
					pinned ? '' : 'adm-tableframe--unpinned'
				]
					.filter(Boolean)
					.join(' ')}
				tabIndex={wide ? 0 : frameId !== undefined ? -1 : undefined}
				{...region}
			>
				<table className="ds-table" aria-labelledby={namedFrom} aria-label={named}>
					<thead>
						<tr>
							{/* a head a press sorts by is a link and not a button: the screen is drawn from its
							    loader, so a sort is another address rather than something that happens here — the
							    same element the plane already draws under its rows to add a record. the head
							    keeps its column's reading either way and the link sits inside it, so a money
							    column's head is still end-aligned once it can be pressed.

							    the direction is stated once, by `aria-sort` on the head, and the mark inside the
							    link carries no name of its own — it is that same fact drawn for a reader looking
							    at the column rather than being told about it.

							    a sortable head the table is not sorted by wears no mark at all. a mark is
							    reserved for the state a column is in, and "could be sorted" is not one: drawn on
							    every sortable head, the mark on the sorted one stops being the answer to which
							    column the rows are in the order of. */}
							{columns.map((c) => (
								<th
									key={c.key}
									scope="col"
									aria-sort={c.sort?.dir ?? undefined}
									className={WORN[c.kind ?? 'prose'].join(' ') || undefined}
								>
									{c.sort ? (
										<a className="adm-sort" href={c.sort.href}>
											{c.label}
											{c.sort.dir ? (
												<Mark name={c.sort.dir === 'ascending' ? 'chevron-up' : 'chevron-down'} />
											) : null}
										</a>
									) : (
										c.label
									)}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{rows.map((r) => (
							<tr key={r.id}>
								{columns.map((c, i) => {
									const held = r.cells[c.key];
									const { value, worn } = read(held, c.kind);
									// the first cell of a row is the row's header and what the frame
									// pins, and it takes its column's reading like any other cell: a
									// date column whose head is set as a date and whose body is set
									// as prose is one column drawn two ways. it takes the absent value
									// the same way: the pinned column is what a reader identifies a row
									// by, so a row with no name of its own wears its column's dash and
									// the muted ink rather than standing blank beside a row of real
									// figures, which reads as a rendering failure.
									//
									// each class is composed at the cell rather than in a function of
									// its own, so that `adm-cell--empty` stands inside a
									// `className={…}` — which is where
									// packages/app/src/lib/admin/styles/conformance.spec.ts reads
									// what markup carries, and a class it cannot see there reads as a
									// dead rule in the sheet.
									return i === 0 ? (
										<th
											key={c.key}
											scope="row"
											className={
												[...worn, held == null ? 'adm-cell--empty' : '']
													.filter(Boolean)
													.join(' ') || undefined
											}
										>
											{held == null ? (c.neverDash ? '' : '—') : value}
										</th>
									) : (
										<td
											key={c.key}
											className={
												[...worn, held == null ? 'adm-cell--empty' : '']
													.filter(Boolean)
													.join(' ') || undefined
											}
										>
											{held == null ? (c.neverDash ? '' : '—') : value}
										</td>
									);
								})}
							</tr>
						))}
						{!rows.length && empty ? (
							<tr>
								{/* a fresh deployment and not an error, which is why the mark is an info one. */}
								{/* a span row, whose one child the registry pins at the frame's width and leaves
								    to pad itself. */}
								<td colSpan={columns.length}>
									<p className="adm-table__note">
										<Mark name="info" />
										{empty}
									</p>
								</td>
							</tr>
						) : null}
					</tbody>
				</table>
				{/* under the rows and outside the table: a row in the body would be one more record to
				    a reader moving by rows, and one more than the caption counts. */}
				{add ? (
					<a className="adm-table__add" href={addHref}>
						<Mark name="plus" />
						{add}
					</a>
				) : null}
			</div>
		</>
	);
}

/* the browser scrolls a focused element into a scroll box only when none of it is showing, so a
   control at a row's end with a sliver inside the frame's edge takes the keyboard and stays cut
   off. `nearest` moves the frame exactly as far as the whole control needs. a keyboard
   arrival only: a pointer press focuses on the way down, and a frame moving under the pointer
   before the release lands the release somewhere else.

   `nearest` brings the control to the frame's own edge, and the registry pins its first column
   there, and its last from md up (packages/operator/src/registry/styles/table-css.css), so a
   control scrolled to the edge comes to rest under a pinned cell. the frame's scroll padding is
   set to the pinned cells' widths on the control's own row first, which is where the scroll stops
   instead. a cell is pinned when it is drawn sticky, read off the cell rather than restated, since
   the end column pins only from md up; and a cell holding the control is not padded against, since
   a pinned control is always in view.

   every side keeps `--admin-space-5` past that as well: the ring ./base.css draws outside a focused
   control is clipped by the frame's overflow where the control rests flush with the frame's edge,
   and painted over where it rests flush with a pinned cell. */
/** @param {FocusEvent} event */
function revealFocused(event) {
	const { target, currentTarget } = event;
	if (!(target instanceof HTMLElement) || !(currentTarget instanceof HTMLElement)) return;
	if (target === currentTarget || !target.matches(':focus-visible')) return;
	const row = target.closest('tr');
	const cells = row === null ? [] : row.cells;
	currentTarget.style.scrollPaddingInlineStart = pinnedWidth(cells[0], target);
	currentTarget.style.scrollPaddingInlineEnd = pinnedWidth(cells[cells.length - 1], target);
	target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/** the gap kept clear past a pinned cell and the frame's edge around a focused control. */
const INSET = '--admin-space-5';

/** what the keyboard can land on inside a cell. */
const FOCUSABLE =
	'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * `INSET` in pixels, read off the token as tokens.css states it: in `rem`, or in `px`.
 *
 * @param {Element} el
 */
function insetWidth(el) {
	const value = getComputedStyle(el).getPropertyValue(INSET).trim();
	const length = Number.parseFloat(value);
	if (Number.isNaN(length)) return 0;
	if (!value.endsWith('rem')) return length;
	return length * Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
}

/**
 * how far a pinned cell reaches into the frame plus the ring's inset, as a scroll padding; the
 * inset alone where the cell is not pinned or holds the focused control itself.
 *
 * @param {HTMLTableCellElement | undefined} cell
 * @param {Element} focused
 */
function pinnedWidth(cell, focused) {
	const inset = `var(${INSET})`;
	if (cell === undefined || cell.contains(focused)) return inset;
	if (getComputedStyle(cell).position !== 'sticky') return inset;
	return `calc(${cell.getBoundingClientRect().width}px + ${inset})`;
}

/**
 * the widest of the cells given, which are one column's head and cell; nothing where there are none.
 *
 * @param {readonly (Element | null | undefined)[]} cells
 */
function widest(cells) {
	return Math.max(0, ...cells.map((cell) => cell?.getBoundingClientRect().width ?? 0));
}
