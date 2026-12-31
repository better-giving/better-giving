import { useEffect, useId, useRef, useState } from 'react';
import { Mark } from '../status/Mark.jsx';
import { ColumnFilter } from './ColumnFilter.jsx';
import { FilterChips } from './FilterChips.jsx';

/**
 * @import { ReactNode } from 'react'
 * @import { TableFilter } from './ColumnFilter.jsx'
 * @import { FilterChip } from './FilterChips.jsx'
 */

/**
 * a column's `kind` is the reading its cells take. the registry's table
 * (packages/operator/src/registry/styles/table-css.usage.md) draws every cell one way — tabular
 * figures, never wrapping except in the first column, which the registry caps and wraps past its
 * cap — and has one reading of its own, `ds-num`, which end-aligns a figure column's head and cells.
 * `count` and `money` are both that; `date` and `whole` wear nothing and are drawn as prose, on one
 * line like every registry cell outside the first column; a column with no kind is prose.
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
 * @property {string | undefined} [info] what the column's figures are, in a tip on an info mark beside
 * the label. the screen drawing one loads the registry's tooltip-css.js.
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
 * @property {boolean | undefined} [captionHidden] the caption still names the table, and is not
 *   drawn.
 * @property {ReactNode} [capNote] how many of the rows the caption counts are drawn, while `more` has
 *   rows still to bring.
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
 * @property {Filtering | undefined} [filtering] the table's column filters and the chips of the ones
 *   off their default. a table stating it keeps its header, its triggers and its chips with no rows
 *   (table-css's rule 7), so `empty` is then the sentence for nothing matching.
 * @property {More | null | undefined} [more] the rows past the ones drawn, behind Load more in the
 *   table's foot. `null` is a list that comes a batch at a time and is all here; a list read whole
 *   leaves it out.
 * @property {{ idle: string, loading: string } | undefined} [moreWords] what Load more reads where the
 *   screen's design words it otherwise.
 * @property {{ wrong: string, fix?: string | undefined } | undefined} [moreFailed] two-part refusal shown over
 *   the Load more button when loading fails, keeping the button's own label.
 * @property {Record<string, ReactNode> | undefined} [totals] a row under the last one, by the columns'
 *   keys: the first column's cell is the row's name, and a figure is over the whole list rather than
 *   the rows drawn.
 */

/**
 * `failed` keeps the press, which then asks again.
 *
 * @typedef {object} More
 * @property {'idle' | 'loading' | 'failed'} state
 * @property {() => void} onLoad asks for the next rows, which arrive after the ones already drawn.
 */

/**
 * @typedef {object} Filtering
 * @property {readonly TableFilter[]} filters matched to the column each one controls.
 * @property {readonly FilterChip[]} chips
 * @property {() => void} onClear Clear filters: every filter back to its default.
 */

/**
 * what a cell holds, and the classes its reading is drawn with: its own reading where it states
 * one, its column's kind where it does not, and nothing where the column has no kind either.
 *
 * @param {ReactNode | Cell} held
 * @param {CellKind | undefined} column
 * @returns {{ value: ReactNode, worn: readonly string[] }}
 */
function read(held, column) {
	if (held !== null && typeof held === 'object' && 'reading' in held) {
		return { value: held.value, worn: WORN[held.reading] };
	}
	return { value: /** @type {ReactNode} */ (held), worn: WORN[column ?? 'prose'] };
}

/** give a scrolling table a keyboard stop and keep focus clear of pinned columns. */
export function useTableFrame() {
	const [wide, setWide] = useState(true);
	/** @type {import('react').RefObject<HTMLDivElement | null>} */
	const frame = useRef(null);
	useEffect(() => {
		const el = frame.current;
		if (el === null || typeof ResizeObserver === 'undefined') return;
		const measure = () => {
			// an unlaid-out frame (no width at all) says nothing about the table, so it keeps its stop.
			if (el.clientWidth === 0) return;
			setWide(el.scrollWidth > el.clientWidth);
			// Clear filters focuses the header before the new rows arrive. wider columns can
			// then push that same button out of view without another focus event.
			const focused = document.activeElement;
			if (
				focused instanceof HTMLElement &&
				focused.hasAttribute('data-filter-trigger') &&
				el.contains(focused)
			) {
				revealControl(el, focused);
			}
		};
		const sizes = new ResizeObserver(measure);
		sizes.observe(el);
		for (const child of el.children) sizes.observe(child);
		measure();
		return () => sizes.disconnect();
	}, []);
	// a listener on the frame rather than `onFocus`: the frame draws no role when it has no name, and
	// a focus handler on a roleless `div` reads to the linter as a control made of a static element.
	useEffect(() => {
		const el = frame.current;
		if (el === null) return;
		el.addEventListener('focusin', revealFocused);
		return () => el.removeEventListener('focusin', revealFocused);
	}, []);
	return { frame, wide };
}

/* a wide data plane, drawn as the registry's table
   (packages/operator/src/registry/styles/table-css.usage.md): one table at every width, which
   scrolls sideways inside `ds-table-scroll` rather than squeezing a column, with its first column
   pinned as a row header and its last pinned too when that column is a row's actions. the frame
   is focusable, a region when it has a name, and carries the ring.
   the caption pluralises and, while rows are still to come, gains a second sentence saying how
   many are drawn. it stands outside the frame rather than inside the table as a `<caption>`: a
   caption is part of the table, so it travels sideways with everything else when the plane
   scrolls.

   a list that comes a batch at a time ends on Load more, in the registry's one spanning cell of a
   `<tfoot>`: the registry pins that cell's one child at the frame's width, so the press stays in
   view however far the rows are scrolled. it is gone once every row is drawn. `totals` stand above it
   in the same foot.

   it is drawn only where there are rows to count. with none there is no count worth stating, and
   the row inside the table says what the screen is waiting for.

   the sentence and what the screen hands as `press` share a line, and `.adm-tablelead` is what
   holds them on it. a press has nowhere else to sit that is both above the plane and tied to it: standing on
   its own row above the caption it lines up with neither the strip over the page nor the plane's
   own edge. the wrapper is drawn where there is either thing to hold, so a plane with a caption
   and no press keeps the sentence it already had, and a plane with neither draws nothing at all.

   each filter stays in its column header as the table scrolls. keep FilterChips mounted
   when its last chip goes so it can return focus to the header. an empty lead takes no space.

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

   the first column is always pinned, and the registry caps it and wraps a long value inside it
   (packages/operator/src/registry/styles/table-css.usage.md), so a long email or address never
   widens it past the frame and every other column stays reachable by scrolling sideways, down to
   the registry's 11rem floor for that column in a frame narrower than about 19rem.

   a screen that draws a heading over its list hands it back as `namedBy`, and that heading is then
   the name rather than the caption. a plane under a heading is named already: taking the caption's
   word as well is the screen's noun read twice in a row, once as the heading and once as the
   region the reader has just stepped into. */
/** @param {DataTableProps} props */
export function DataTable({
	caption,
	captionHidden = false,
	capNote,
	columns = [],
	rows = [],
	empty,
	press,
	add,
	addHref = '#',
	captionId,
	namedBy,
	frameId,
	filtering,
	more,
	moreWords = LOAD_WORDS,
	moreFailed,
	totals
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
	const { frame, wide } = useTableFrame();
	const { drawn, load } = useArrivals(frame, rows, more);
	const pinEnd = columns.at(-1)?.actions === true;
	// the registry's contract is a `div` written with `role="region"` and a name
	// (packages/operator/src/registry/styles/table-css.usage.md). a frame with no name to give takes
	// neither, because a region with no name is one ARIA does not allow.
	const region =
		namedFrom !== undefined || named !== undefined
			? { role: 'region', 'aria-labelledby': namedFrom, 'aria-label': named }
			: {};
	const sentence = counted ? (
		<p className={captionHidden ? 'ds-sr-only' : 'adm-tablecaption'} id={captionedBy}>
			{caption}
			{capNote ? <> {capNote}</> : null}
		</p>
	) : null;
	return (
		<>
			{captionHidden ? sentence : null}
			{(counted && !captionHidden) || pressed || filtering ? (
				<div className="adm-tablelead">
					{captionHidden ? null : sentence}
					{press}
					{filtering ? (
						<FilterChips
							className="adm-tablechips"
							chips={filtering.chips}
							onRemove={(chip) =>
								filtering.filters.find((f) => f.param === chip.group)?.onRemove(chip.value)
							}
							onClear={filtering.onClear}
						/>
					) : null}
				</div>
			) : null}
			<div
				ref={frame}
				id={frameId}
				className={['adm-tableframe ds-table-scroll', pinEnd ? 'ds-table-scroll-pin-end' : '']
					.filter(Boolean)
					.join(' ')}
				tabIndex={wide ? 0 : frameId !== undefined ? -1 : undefined}
				{...region}
			>
				<table className="ds-table" aria-labelledby={namedFrom} aria-label={named}>
					<thead>
						<tr>
							{columns.map((c) => {
								const filter = filtering?.filters.find((f) => f.column === c.key);
								// the label's id, which names the head: a head is otherwise named from all
								// it holds, the status region's words and the funnel's name included.
								const labelId = `${own}-head-${c.key}`;
								const sort = c.sort ? (
									<>
										<SortLink sort={c.sort} kind={c.kind} labelId={labelId}>
											{c.label}
										</SortLink>
										{/* sort-header-css's status region, empty in the markup. a sort here is a
										    new address and a new document, which a reader is told of as a page;
										    `aria-sort` on the head says the direction once they reach it. */}
										<span className="ds-sr-only" role="status" />
									</>
								) : null;
								const beside =
									filter || c.info ? (
										<>
											{filter ? <ColumnFilter filter={filter} placement="head" /> : null}
											{c.info ? <HeadInfo id={`${own}-info-${c.key}`}>{c.info}</HeadInfo> : null}
										</>
									) : null;
								return (
									<th
										key={c.key}
										scope="col"
										aria-sort={c.sort?.dir ?? undefined}
										aria-labelledby={sort || beside ? labelId : undefined}
										className={WORN[c.kind ?? 'prose'].join(' ') || undefined}
									>
										{sort && beside ? (
											<span className="ds-sort-head">
												{sort}
												{beside}
											</span>
										) : beside ? (
											<span className="ds-col-filter-head">
												<span id={labelId}>{c.label}</span>
												{beside}
											</span>
										) : (
											(sort ?? c.label)
										)}
									</th>
								);
							})}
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
					{more || totals ? (
						<tfoot>
							{totals ? (
								<tr className="adm-table__totals">
									{columns.map((c, i) => {
										const worn = WORN[c.kind ?? 'prose'].join(' ') || undefined;
										return i === 0 ? (
											<th key={c.key} scope="row" className={worn}>
												{totals[c.key]}
											</th>
										) : (
											<td key={c.key} className={worn}>
												{totals[c.key]}
											</td>
										);
									})}
								</tr>
							) : null}
							{more ? (
								<tr>
									<td colSpan={columns.length}>
										{moreFailed && more.state === 'failed' ? (
											<div id={`${own}-more-err`} className="adm-table__more-err" role="alert">
												<p className="ds-block-note ds-block-note-error">{moreFailed.wrong}</p>
												{moreFailed.fix ? <p className="ds-field-help">{moreFailed.fix}</p> : null}
											</div>
										) : null}
										{/* `aria-disabled` rather than `disabled` while it is out, so it keeps the
										    keyboard. */}
										<button
											type="button"
											aria-busy={more.state === 'loading' || undefined}
											aria-disabled={more.state === 'loading' || undefined}
											aria-describedby={
												moreFailed && more.state === 'failed' ? `${own}-more-err` : undefined
											}
											onClick={load}
										>
											{more.state === 'failed' && !moreFailed
												? LOAD_FAILED
												: moreWords[more.state === 'loading' ? 'loading' : 'idle']}
										</button>
									</td>
								</tr>
							) : null}
						</tfoot>
					) : null}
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
			{/* a focused press whose own words change is announced to nobody, so the outcome is said
			    here. both stand before they speak, which is what makes them heard. */}
			{more === undefined ? null : (
				<>
					<span className="ds-sr-only" role="status">
						{drawn === rows.length ? `${drawn} rows shown` : ''}
					</span>
					<span className="ds-sr-only" role="alert">
						{more?.state === 'failed' && !moreFailed ? LOAD_FAILED : ''}
					</span>
				</>
			)}
		</>
	);
}

/** what Load more reads as where it stands. */
const LOAD_WORDS = {
	idle: 'Load more',
	loading: 'Loading'
};

const LOAD_FAILED = 'Couldn’t load more. Try again.';

/**
 * Load more's press, and how many rows are drawn once the ones it asked for arrive: null before
 * any do. the count is said only while that many stand: a filter or a new order starts the list over.
 *
 * when the last batch takes the press away, focus goes to the first row it brought: its first
 * visible link or button, or the row's header where it has none. it would otherwise fall to the
 * document. a reader who moved on while the rows were on their way keeps their place.
 *
 * @param {import('react').RefObject<HTMLDivElement | null>} frame
 * @param {readonly Row[]} rows
 * @param {More | null | undefined} more
 * @returns {{ drawn: number | null, load: () => void }}
 */
function useArrivals(frame, rows, more) {
	// the last row drawn when it was pressed, until rows stand after it. read by the row rather than
	// by a count: the list may gain a newer row at its top meanwhile.
	const [asked, setAsked] = useState(/** @type {string | null} */ (null));
	const [drawn, setDrawn] = useState(/** @type {number | null} */ (null));
	const last = rows.at(-1)?.id;
	const anchor = asked === null ? -1 : rows.findIndex((r) => r.id === asked);
	const first =
		anchor === -1 || anchor === rows.length - 1 || more?.state === 'loading' ? null : anchor + 1;
	const count = rows.length;
	const over = !more;
	// a press whose rows never came, or whose list was replaced by one without that row.
	const spent = asked !== null && (anchor === -1 || more?.state === 'failed');
	useEffect(() => {
		if (spent) setAsked(null);
	}, [spent]);
	useEffect(() => {
		if (first === null) return;
		setAsked(null);
		setDrawn(count);
		if (!over || document.activeElement !== document.body) return;
		const row = frame.current?.querySelectorAll('tbody > tr')[first];
		const controls = /** @type {NodeListOf<HTMLElement> | undefined} */ (
			row?.querySelectorAll('a[href], button')
		);
		const control = Array.from(controls ?? []).find((node) => node.checkVisibility());
		/** @type {HTMLElement | null | undefined} */
		const landing = control ?? row?.querySelector('th, td');
		if (!landing) return;
		if (landing !== control) landing.tabIndex = -1;
		landing.focus();
	}, [frame, first, count, over]);
	const load = () => {
		if (!more || more.state === 'loading' || last === undefined) return;
		setAsked(last);
		setDrawn(null);
		more.onLoad();
	};
	return { drawn, load };
}

/**
 * @typedef {object} SortLinkProps
 * @property {ColumnSort} sort
 * @property {CellKind | undefined} kind
 * @property {string} labelId
 * @property {ReactNode} children the column's label.
 */

/* a head a press sorts by, drawn with sort-header-css
   (packages/operator/src/registry/styles/sort-header-css.usage.md) on a link where the item draws a
   button: the screen is drawn from its loader, so a sort is another address rather than something
   that happens here — the same element the plane draws under its rows to add a record.
   `adm-sortlink` takes back the underline and the focused tint ./base.css gives every link, which a
   button never has.

   the mark is the item's: `chevrons-up-down` while the column is not the sorted one, the arrow
   while it is, and before the label on a figure column so the label's end lines up with the
   figures. the direction is stated once, by `aria-sort` on the head, and the mark is out of the
   tree. */
/** @param {SortLinkProps} props */
function SortLink({ sort, kind, labelId, children }) {
	const figure = kind === 'count' || kind === 'money';
	const mark = (
		<Mark
			name={
				sort.dir === 'ascending'
					? 'arrow-up'
					: sort.dir === 'descending'
						? 'arrow-down'
						: 'chevrons-up-down'
			}
		/>
	);
	return (
		<a
			className="ds-sort adm-sortlink"
			href={sort.href}
			data-direction={
				sort.dir === 'ascending' ? 'asc' : sort.dir === 'descending' ? 'desc' : undefined
			}
			data-align={figure ? 'end' : undefined}
		>
			{figure ? mark : null}
			<span id={labelId}>{children}</span>
			{figure ? null : mark}
		</a>
	);
}

/**
 * @typedef {object} HeadInfoProps
 * @property {string} id
 * @property {string} children
 */

/* tooltip-css on a bare icon button. it stands beside the sort and never inside it: html allows no
   control inside a link. the button's name is the tip's own words, so the tip is out of
   the tree, and a reader has them where the tip never opens. */
/** @param {HeadInfoProps} props */
function HeadInfo({ id, children }) {
	return (
		<>
			<button
				type="button"
				className="ds-icon-bare ds-icon-bare-xs adm-headinfo"
				data-ds-tip={id}
				data-ds-tip-press="open"
				aria-label={children}
			>
				<Mark name="info" />
			</button>
			<span
				id={id}
				className="ds-tip adm-headinfo__tip"
				popover="manual"
				role="tooltip"
				aria-hidden="true"
			>
				{children}
			</span>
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
	if (target !== currentTarget && target.matches(':focus-visible'))
		revealControl(currentTarget, target);
}

/**
 * @param {HTMLElement} currentTarget
 * @param {HTMLElement} target
 */
function revealControl(currentTarget, target) {
	const row = target.closest('tr');
	const cells = row === null ? [] : row.cells;
	currentTarget.style.scrollPaddingInlineStart = pinnedWidth(cells[0], target);
	currentTarget.style.scrollPaddingInlineEnd = pinnedWidth(cells[cells.length - 1], target);
	target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/** the gap kept clear past a pinned cell and the frame's edge around a focused control. */
const INSET = '--admin-space-5';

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
