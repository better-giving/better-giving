import { sortable_list } from '@better-giving/operator/registry/styles/sortable-list-css.js';
import { useEffect, useRef } from 'react';
import { Mark } from '../status/Mark.jsx';

/**
 * @import { ReactNode } from 'react'
 */

/**
 * one row. `value` is what it is keyed and submitted by, and `label` is its name in what the list
 * says when a row moves, so no two rows share one.
 *
 * @typedef {object} SortableCheck
 * @property {string} value
 * @property {string} label
 * @property {ReactNode} [note] a fact about the choice, beside its name and no part of it.
 * @property {boolean} checked
 * @property {boolean | undefined} [invalid] whether this is one of the boxes a refusal names.
 */

/**
 * @typedef {object} SortableChecksProps
 * @property {string} id what every element here is named from.
 * @property {string} labelledBy the id of the heading that names the list.
 * @property {string | undefined} [name] the name the ticked rows submit under, in the order shown.
 * @property {string | undefined} [errorId] the id of a refusal of this list, which describes the
 *   invalid rows, or every row where it names none.
 * @property {readonly SortableCheck[]} rows
 * @property {(value: string, checked: boolean) => void} onCheck
 * @property {(from: number, to: number) => void} onMove the row at one position, counted from 0,
 *   dropped at another. the caller renders the new order at once.
 */

/* a list of boxes the reader ticks and puts in order, drawn with sortable-list-css and moved by its
   script (packages/operator/src/registry/styles/sortable-list-css.usage.md).

   the script is bound once and reads the callback through a ref: bound again on each render, it
   drops the drag in progress and loses the announcement of the move just rendered. */
/** @param {SortableChecksProps} props */
export function SortableChecks({ id, labelledBy, name, errorId, rows, onCheck, onMove }) {
	const root = useRef(/** @type {HTMLDivElement | null} */ (null));
	const move = useRef(onMove);
	useEffect(() => {
		move.current = onMove;
	});
	useEffect(() => {
		if (root.current === null) return;
		return sortable_list(root.current, (from, to) => move.current(from, to));
	}, []);

	const named = rows.some((row) => row.invalid);

	return (
		<div ref={root} className="ds-sortable">
			<ul className="ds-sortable-list" aria-labelledby={labelledBy}>
				{rows.map(({ value, label, note, checked, invalid }, at) => {
					const box = `${id}-${value}`;
					const describedBy =
						[note ? `${box}-note` : null, invalid || !named ? errorId : null]
							.filter(Boolean)
							.join(' ') || undefined;
					return (
						<li key={value} className="ds-sortable-row">
							{/* named by the first label alone: the note is a second one, so a press on it ticks
							    the box without joining the name. */}
							<input
								type="checkbox"
								className="ds-checkbox"
								id={box}
								name={name}
								value={value}
								autoComplete="off"
								checked={checked}
								onChange={(event) => onCheck(value, event.currentTarget.checked)}
								aria-labelledby={note ? `${box}-label` : undefined}
								aria-describedby={describedBy}
								aria-invalid={invalid ? 'true' : undefined}
							/>
							{note ? (
								<div className="adm-sortnoted">
									<label
										className="ds-sortable-label adm-sortnoted__name"
										id={`${box}-label`}
										htmlFor={box}
									>
										{label}
									</label>
									<label className="adm-sortnoted__note" id={`${box}-note`} htmlFor={box}>
										{note}
									</label>
								</div>
							) : (
								<label className="ds-sortable-label" htmlFor={box}>
									{label}
								</label>
							)}
							<button
								type="button"
								className="ds-icon-bare ds-sortable-grip"
								data-ds-grip=""
								aria-label={`Reorder ${label}, position ${at + 1} of ${rows.length}`}
								aria-describedby={`${id}-hint`}
								disabled={!checked || rows.length < 2}
							>
								<Mark name="grip-vertical" />
							</button>
						</li>
					);
				})}
			</ul>
			<p className="ds-sr-only" id={`${id}-hint`}>
				Press the up and down arrow keys to move this item in the list.
			</p>
			{/* written by the script, and empty from here. */}
			<p className="ds-sr-only" role="status" />
		</div>
	);
}
