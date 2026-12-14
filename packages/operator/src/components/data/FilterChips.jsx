import { useEffect, useRef } from 'react';
import { Mark } from '../status/Mark.jsx';

/**
 * a removable chip of an active filter, the shape the registry's `filter_chips` hands back
 * (packages/operator/src/registry/helpers/filter-params.usage.md).
 *
 * @typedef {object} FilterChip
 * @property {string} group the filter's address key, "status".
 * @property {string | null} value the value its × drops; `null` on a chip standing for the whole
 *   group (every value, or a group collapsed to "{n} selected").
 * @property {string} label
 * @property {string | undefined} [prefix] "Status:", on the first chip of each group.
 * @property {string} name what the × is named for: "Remove filter: {name}".
 */

/**
 * @typedef {object} FilterChipsProps
 * @property {readonly FilterChip[]} chips
 * @property {(chip: FilterChip) => void} onRemove
 * @property {() => void} onClear
 * @property {string | undefined} [className] where the caller places the row.
 */

/* the active filters of a table as removable chips and Clear filters last, drawn with
   filter-chips-css (packages/operator/src/registry/styles/filter-chips-css.usage.md). with no chip
   the row is left out, as the registry asks, but the part stays mounted: the focus a × owes lands
   after the new chips arrive, and the last × is the press that empties the row.

   the focus rules are the item's: after a ×, once the chips it changed are in the page, the × at
   the removed chip's index, else Clear filters, else the filter's own control on screen. Clear
   filters hands focus to a filter control before the screen clears, since the row goes with it.
   the screen's address is what changes, so the wait is keyed on the chips that arrive and not on
   the press. */
/** @param {FilterChipsProps} props */
export function FilterChips({ chips, onRemove, onClear, className }) {
	const row = useRef(/** @type {HTMLDivElement | null} */ (null));
	const owed = useRef(
		/** @type {{ index: number; group: string; before: string } | null} */ (null)
	);
	const drawn = chips.map((c) => `${c.group}:${c.value ?? ''}`).join(',');
	useEffect(() => {
		const press = owed.current;
		if (press === null || press.before === drawn) return;
		owed.current = null;
		const removes = row.current?.querySelectorAll('[data-chip-remove]') ?? [];
		const next =
			/** @type {HTMLElement | undefined} */ (removes[press.index]) ??
			row.current?.querySelector('[data-clear]') ??
			filterControl(press.group);
		if (next instanceof HTMLElement) next.focus();
	}, [drawn]);

	if (chips.length === 0) return null;
	return (
		/* biome-ignore lint/a11y/useSemanticElements: a `<fieldset>` groups a form's controls, and
		   these are presses on a filter; filter-chips-css names the row with `role="group"`. */
		<div
			ref={row}
			className={['ds-filter-chips', className].filter(Boolean).join(' ')}
			role="group"
			aria-label="Active filters"
		>
			{chips.map((chip, index) => (
				<span key={`${chip.group}:${chip.value ?? ''}`} className="ds-filter-chip">
					<span>
						{chip.prefix ? <span className="ds-filter-chip-pre">{`${chip.prefix} `}</span> : null}
						{chip.label}
					</span>
					<button
						type="button"
						className="ds-icon-bare ds-icon-bare-xs adm-filterpress"
						data-chip-remove
						aria-label={`Remove filter: ${chip.name}`}
						onClick={() => {
							owed.current = { index, group: chip.group, before: drawn };
							onRemove(chip);
						}}
					>
						<Mark name="x" />
					</button>
				</span>
			))}
			<button
				type="button"
				className="ds-text-btn ds-text-btn-primary ds-text-btn-sm adm-filterpress"
				data-clear
				onClick={() => {
					filterControl(chips[0]?.group)?.focus();
					onClear();
				}}
			>
				Clear filters
			</button>
		</div>
	);
}

/**
 * the trigger of a filter that is on screen: a table mounts two per filter and column-filter-css
 * hides one by width, so the one drawn is the one not `display: none`.
 *
 * @param {string | undefined} group
 * @returns {HTMLElement | undefined}
 */
function filterControl(group) {
	if (group === undefined) return undefined;
	const triggers = /** @type {HTMLElement[]} */ ([
		...document.querySelectorAll(`[data-filter-trigger="${CSS.escape(group)}"]`)
	]);
	return triggers.find((el) => getComputedStyle(el).display !== 'none') ?? triggers[0];
}
