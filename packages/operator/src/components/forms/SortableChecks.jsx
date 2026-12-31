import { sortable_list } from '@better-giving/operator/registry/styles/sortable-list-css.js';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { Mark } from '../status/Mark.jsx';

/**
 * @import { ReactNode } from 'react'
 */

/**
 * a column of boxes, under its heading.
 *
 * @typedef {object} SortableColumn
 * @property {string} value
 * @property {string} label
 */

/**
 * one box of a row.
 *
 * @typedef {object} SortableTick
 * @property {boolean} checked
 * @property {(() => void) | undefined} [held] set where the box can't change now, and told of a press
 *   on it.
 */

/**
 * one row. `value` is what it is keyed by, and `label` is its name in its boxes and in what the list
 * says when a row moves, so no two rows share one.
 *
 * @typedef {object} SortableCheck
 * @property {string} value
 * @property {string} label
 * @property {ReactNode} [mark] drawn ahead of the name, and hidden from a screen reader.
 * @property {ReactNode} [beside] what comes with the choice, after its name and no part of it.
 * @property {Readonly<Partial<Record<string, SortableTick>>>} ticks by column. a column it has none
 *   in is an empty cell, or nothing where the list is narrow.
 */

/**
 * @typedef {object} SortableChecksProps
 * @property {string} id what every element here is named from.
 * @property {string} labelledBy the id of the heading that names the list.
 * @property {string | undefined} [errorId] the id of the message under the list, which describes it.
 * @property {readonly SortableColumn[]} columns
 * @property {readonly SortableCheck[]} rows
 * @property {string | undefined} [namesHeading] the heading over the rows' names (`ds-sortable-names`), first in the heading row. without it that corner is empty.
 * @property {boolean | undefined} [plain] draws the list straight on the page with no box around it (`ds-sortable-plain`), for a screen with no other cards.
 * @property {number | undefined} [placed] a count of the times something other than a move put the rows in order:
 *   each new one slides them to their places.
 * @property {(value: string, column: string, checked: boolean) => void} onCheck
 * @property {(from: number, to: number) => void} onMove the row at one position, counted from 0,
 *   dropped at another. the caller renders the new order at once.
 */

/* a list of choices the reader puts in order, each with a box a column, drawn with sortable-list-css
   and moved by its script (packages/operator/src/registry/styles/sortable-list-css.usage.md).

   the script is bound once and reads the callback through a ref: bound again on each render, it
   drops the drag in progress and loses the announcement of the move just rendered. */
/** @param {SortableChecksProps} props */
export function SortableChecks({
	id,
	labelledBy,
	errorId,
	columns,
	rows,
	namesHeading,
	plain = false,
	placed = 0,
	onCheck,
	onMove
}) {
	const root = useRef(/** @type {HTMLDivElement | null} */ (null));
	const list = useRef(/** @type {HTMLUListElement | null} */ (null));
	const move = useRef(onMove);
	useEffect(() => {
		move.current = onMove;
	});
	useEffect(() => {
		if (root.current === null) return;
		return sortable_list(root.current, (from, to) => move.current(from, to));
	}, []);
	useSlide(list, placed);

	return (
		<div ref={root} className="ds-sortable">
			<div
				className={
					columns.length === 1
						? plain
							? 'ds-sortable-cols ds-sortable-plain adm-sortchecks adm-sortchecks--one'
							: 'ds-sortable-cols adm-sortchecks adm-sortchecks--one'
						: plain
							? 'ds-sortable-cols ds-sortable-plain adm-sortchecks'
							: 'ds-sortable-cols adm-sortchecks'
				}
			>
				<div className="ds-sortable-head">
					{namesHeading === undefined ? null : (
						<span className="ds-sortable-names">{namesHeading}</span>
					)}
					{columns.map(({ value, label }) => (
						<span key={value} id={`${id}-${value}`}>
							{label}
						</span>
					))}
				</div>
				<ul
					ref={list}
					className="ds-sortable-list"
					aria-labelledby={labelledBy}
					aria-describedby={errorId}
				>
					{rows.map(({ value, label, mark, beside, ticks }, at) => {
						const name = `${id}-${value}-name`;
						const on = columns.some((column) => ticks[column.value]?.checked);
						return (
							<li key={value} className="ds-sortable-row">
								<div className="ds-sortable-lead">
									{mark}
									<span id={name} data-ds-name="">
										{label}
									</span>
									{beside}
								</div>
								{columns.map((column) => {
									const tick = ticks[column.value];
									if (tick === undefined) {
										return <span key={column.value} className="ds-sortable-tick" />;
									}
									const { checked, held } = tick;
									return (
										<label key={column.value} className="ds-sortable-tick">
											<input
												id={`${id}-${value}-${column.value}`}
												type="checkbox"
												className="ds-checkbox"
												autoComplete="off"
												checked={checked}
												aria-labelledby={`${name} ${id}-${column.value}`}
												aria-disabled={held === undefined ? undefined : 'true'}
												onClick={(event) => {
													if (held === undefined) return;
													event.preventDefault();
													ringed(event.currentTarget);
													held();
												}}
												onChange={(event) => {
													// react tells of the change though the press was stopped.
													if (held !== undefined) return;
													onCheck(value, column.value, event.currentTarget.checked);
												}}
											/>
											<span className="ds-sortable-word" aria-hidden="true">
												{column.label}
											</span>
										</label>
									);
								})}
								<button
									type="button"
									className="ds-icon-bare ds-sortable-grip"
									data-ds-grip=""
									aria-label={`Reorder ${label}, position ${at + 1} of ${rows.length}`}
									aria-describedby={`${id}-hint`}
									disabled={!on || rows.length < 2}
								>
									<Mark name="grip-vertical" />
								</button>
							</li>
						);
					})}
				</ul>
			</div>
			<p className="ds-sr-only" id={`${id}-hint`}>
				Press the up and down arrow keys to move this item in the list.
			</p>
			{/* written by the script, and empty from here. */}
			<p className="ds-sr-only" role="status" />
		</div>
	);
}

/**
 * draws the focus ring on `box`, which a mouse press leaves off: what the press is told stands under
 * the list, and the ring is what says which box it is about. a second `focus()` on a box that has the
 * focus draws nothing, so it is let go of first.
 *
 * @param {HTMLInputElement} box
 */
function ringed(box) {
	if (box.matches(':focus-visible')) return;
	box.blur();
	box.focus({ preventScroll: true, focusVisible: true });
}

/**
 * slides the rows from where they stood to where they now stand each time `placed` goes up, so a
 * reader sees what changed. a row moved by hand is under the pointer already, and one moved by a key
 * lands at once.
 *
 * @param {{ readonly current: HTMLUListElement | null }} list
 * @param {number} placed
 */
function useSlide(list, placed) {
	const stood = useRef(/** @type {Map<Element, number>} */ (new Map()));
	const last = useRef(placed);
	useLayoutEffect(() => {
		// a list drawn in a closed tab stands nowhere yet, so its rows have no place to slide from.
		if (list.current === null || list.current.offsetParent === null) return;
		const rows = /** @type {HTMLElement[]} */ ([...list.current.children]);
		const before = stood.current;
		stood.current = new Map(rows.map((row) => [row, row.offsetTop]));
		if (last.current === placed) return;
		last.current = placed;
		const moved = rows.filter((row) => (before.get(row) ?? row.offsetTop) !== row.offsetTop);
		if (moved.length === 0 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
		const drawn = list.current;
		for (const row of moved) {
			row.style.translate = `0 ${(before.get(row) ?? 0) - row.offsetTop}px`;
		}
		// read, so the rows are drawn where they stood before they are let go.
		void drawn.offsetHeight;
		// the sheet's own motion for a row that makes room for a dragged one.
		drawn.setAttribute('data-ds-sorting', '');
		for (const row of moved) row.style.translate = '';
		drawn.addEventListener('transitionend', () => drawn.removeAttribute('data-ds-sorting'), {
			once: true
		});
	});
}
