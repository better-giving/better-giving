import { Menu as ArkMenu } from '@ark-ui/react/menu';
import { Portal } from '@ark-ui/react/portal';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Mark } from '../status/Mark.jsx';
import { heldAnchor, readAnchor } from './held-anchor.js';

/**
 * one value a filter can take: `value` is what the address carries, `label` what the list, the chip
 * and the name read.
 *
 * @typedef {object} FilterChoice
 * @property {string} value
 * @property {string} label
 */

/**
 * one column filter as the screen has already worked it out: every name, every tick and the All
 * row's state arrive computed (the registry's `filter-params` helper is what a screen computes them
 * with, packages/operator/src/registry/helpers/filter-params.usage.md), so the part holds no rule
 * of its own about defaults and draws exactly what it is handed.
 *
 * the callbacks are the screen's: it rewrites its own address (dropping the page cursor, replacing
 * history) and this package declares no router.
 *
 * @typedef {object} TableFilter
 * @property {string} param the address key, "status". it also marks both triggers
 *   (`data-filter-trigger`), which is how focus finds this filter's control after its last chip goes.
 * @property {string} column the key of the column whose head holds the funnel.
 * @property {string} label the column's name, "Status": the toolbar trigger's word.
 * @property {string} allLabel the All row's words, "All statuses".
 * @property {readonly FilterChoice[]} options
 * @property {readonly string[]} selected
 * @property {boolean} active whether the filter is off its default: the funnel is filled.
 * @property {string} name the triggers' accessible name, "Status filter: Awaiting payment, Failed".
 * @property {boolean | 'mixed'} all the All row's tick.
 * @property {(value: string, next: boolean) => void} onToggle a row ticked (`next`) or unticked.
 * @property {() => void} onAll the All row pressed.
 * @property {(value: string | null) => void} onRemove a chip's ×: the value it drops, or `null` for
 *   a chip that stands for the whole group.
 */

/**
 * @typedef {object} ColumnFilterProps
 * @property {TableFilter} filter
 * @property {'head' | 'toolbar'} placement the funnel in the column's head, or the button above the
 *   table. column-filter-css shows the first from 48rem and the second under it, so a table mounts
 *   both and only one is ever in the tab order.
 * @property {string | undefined} [toolbarLabel] action label for a list without column headings.
 * @property {boolean | undefined} [open] the list held open: a specimen's prop.
 */

/* a column filter, drawn with column-filter-css: its trigger in one of two placements and a
   menu-css list of check rows (packages/operator/src/registry/styles/column-filter-css.usage.md).
   the machine is ark's menu, which answers for the menu button's roles, the keys, the tick state on
   each row and focus going back to the trigger; `closeOnSelect` off is what keeps the list open
   while ticks apply, as the registry asks.

   ark states `aria-checked` as a boolean, so the All row writes `mixed` over it, and its box's
   `indeterminate` is set from the same state, which menu-css leaves to script.

   the list is portalled. the funnel stands in a header cell, and a list drawn inside one inherits
   the cell's no-wrap, end alignment and ink. it goes to the nearest `<dialog>` where there is one,
   as ../forms/DateField.jsx sends its calendar: a modal leaves everything outside it inert.

   it stays where it opened while ticks move the table under it (./held-anchor.js). */
/** @param {ColumnFilterProps} props */
export function ColumnFilter({ filter, placement, open, toolbarLabel }) {
	const tip = useId();
	const [expanded, setExpanded] = useState(false);
	const visible = open ?? expanded;
	const trigger = useRef(/** @type {HTMLButtonElement | null} */ (null));
	const layer = useRef(/** @type {HTMLElement | null} */ (null));
	const hold = useRef(heldAnchor());
	// read in a layout effect because the portal reads it in a passive one, which runs after.
	useLayoutEffect(() => {
		layer.current = trigger.current?.closest('dialog') ?? null;
	}, []);
	return (
		<ArkMenu.Root
			open={visible}
			onOpenChange={({ open: next }) => {
				if (next) hold.current = heldAnchor();
				setExpanded(next);
			}}
			closeOnSelect={false}
			positioning={{
				// column-filter-css: 4px under the trigger, its start on the trigger's start.
				placement: 'bottom-start',
				gutter: 4,
				strategy: 'fixed',
				getAnchorRect: () => trigger.current && hold.current(readAnchor(trigger.current))
			}}
		>
			<ArkMenu.Trigger asChild ref={trigger}>
				{placement === 'head' ? (
					<button
						type="button"
						className="ds-col-filter ds-icon-bare ds-icon-bare-xs adm-filterpress"
						data-ds-tip={tip}
						data-filter-trigger={filter.param}
						data-active={filter.active ? 'true' : undefined}
						aria-label={filter.name}
					>
						<Mark name="funnel" />
					</button>
				) : (
					<button
						type="button"
						className="ds-col-filter ds-btn ds-btn-secondary adm-btn"
						data-filter-trigger={filter.param}
						aria-label={toolbarLabel ?? filter.name}
						aria-description={toolbarLabel ? filter.name : undefined}
					>
						{toolbarLabel ?? filter.label}
						<Mark name="chevron-down" className="ds-btn-chevron" />
					</button>
				)}
			</ArkMenu.Trigger>
			<Portal container={layer}>
				{/* keep the registry's anchor, but unlink the tip while the menu is open. */}
				{placement === 'head' ? (
					<span
						className="ds-tip"
						id={visible ? undefined : tip}
						hidden={visible}
						popover="manual"
						role="tooltip"
						aria-hidden="true"
					>
						{filter.name}
					</span>
				) : null}
				<ArkMenu.Positioner>
					<ArkMenu.Content
						className="ds-menu"
						// the machine swallows Tab, and column-filter-css has it close the list.
						onKeyDown={(event) => {
							if (event.key === 'Tab') setExpanded(false);
						}}
					>
						<ArkMenu.CheckboxItem
							value="all"
							checked={filter.all === true}
							onCheckedChange={() => filter.onAll()}
							aria-checked={filter.all === 'mixed' ? 'mixed' : undefined}
							className="ds-menu-item ds-menu-check"
						>
							<Box checked={filter.all === true} mixed={filter.all === 'mixed'} />
							<span>{filter.allLabel}</span>
						</ArkMenu.CheckboxItem>
						<ArkMenu.Separator className="ds-menu-separator" />
						<div className="ds-menu-scroller" role="presentation">
							{filter.options.map((o) => {
								const checked = filter.selected.includes(o.value);
								return (
									<ArkMenu.CheckboxItem
										key={o.value}
										value={o.value}
										checked={checked}
										onCheckedChange={(next) => filter.onToggle(o.value, next)}
										className="ds-menu-item ds-menu-check"
									>
										<Box checked={checked} mixed={false} />
										<span>{o.label}</span>
									</ArkMenu.CheckboxItem>
								);
							})}
						</div>
					</ArkMenu.Content>
				</ArkMenu.Positioner>
			</Portal>
		</ArkMenu.Root>
	);
}

/**
 * a row's box: checkbox-css's, out of the tree and out of the tab order, since the row is the
 * control (menu-css turns its pointer events off).
 *
 * @param {{ checked: boolean; mixed: boolean }} props
 */
function Box({ checked, mixed }) {
	return (
		<span className="ds-lead-1lh">
			<input
				type="checkbox"
				className="ds-checkbox"
				tabIndex={-1}
				aria-hidden="true"
				readOnly
				checked={checked}
				ref={(box) => {
					if (box) box.indeterminate = mixed;
				}}
			/>
		</span>
	);
}
