# column-filter-css

Registry item `column-filter-css` (files: `styles/column-filter-css.css`; depends on `variables`, `bare-icon-button-css`, `button-css` and `menu-css`). Plain CSS: no Tailwind, no React. The look of the React `column-filter` item.

## Markup contract

Import `styles/variables.css`, `styles/bare-icon-button-css.css`, `styles/lead-css.css`, `styles/checkbox-css.css`, `styles/menu-css.css` and `styles/column-filter-css.css`.

```html
<!-- the funnel, in the column's header cell, at every width -->
<th scope="col" abbr="Status" aria-label="Status">
  <span class="ds-col-filter-head">Status
    <button type="button" class="ds-col-filter ds-icon-bare ds-icon-bare-xs" data-filter-trigger="status"
            data-active="true" aria-label="Status filter: Awaiting payment, Failed"
            aria-haspopup="menu" aria-expanded="false" aria-controls="status-list"><svg aria-hidden="true">…funnel…</svg></button>
  </span>
</th>

<div class="ds-menu" id="status-list" role="menu" tabindex="-1" popover>
  <div class="ds-menu-item ds-menu-check" role="menuitemcheckbox" aria-checked="mixed" tabindex="-1">
    <span class="ds-lead-1lh"><input type="checkbox" class="ds-checkbox" tabindex="-1" aria-hidden="true" readonly></span>
    <span>All statuses</span>
  </div>
  <hr class="ds-menu-separator">
  <div class="ds-menu-scroller" role="presentation">
    <div class="ds-menu-item ds-menu-check" role="menuitemcheckbox" aria-checked="true" tabindex="-1">
      <span class="ds-lead-1lh"><input type="checkbox" class="ds-checkbox" tabindex="-1" aria-hidden="true" readonly checked></span>
      <span>Awaiting payment</span>
    </div>
    …
  </div>
</div>
```

- `ds-col-filter`, with `ds-icon-bare ds-icon-bare-xs`: the funnel, a 12px glyph, no larger than the 14px header label beside it, its hit area `--ds-hit-target` as every bare icon button's. Mount one per filter, in its column's header cell, at every width. On a phone the same table scrolls sideways inside its frame (`ds-table-scroll`, from `table-css`) and the funnels scroll with their columns, so there is no second set of filters above it.
- Existing funnels with `ds-icon-bare-sm` also render at 12px after the stylesheet updates. Other small icon buttons keep their size.
- `ds-col-filter` on a `ds-btn` button: hidden at every width. It is the second trigger 1.x had above the table; delete it, as *Migrating from 1.x* says.
- `ds-col-filter-head`: the header cell's label and funnel on one line, 4px apart, centred.
- `data-active="true"` on the funnel: the filter is off its default, accent-11 ink and a filled glyph.
- The list is a `menu-css` panel (`ds-menu`): an All row (`ds-menu-item ds-menu-check`), a `ds-menu-separator`, then a `ds-menu-scroller` of one `ds-menu-check` row per value, which scrolls past 24rem while the All row stays put.

## States

- Open: `aria-expanded="true"` on the funnel holds it open, in accent-11 and hollow. Show the panel 4px under the trigger, its start on the trigger's start. Hold it there while it is open, as Behavior says.
- Partly ticked: the All row's `aria-checked="mixed"`; set its box's `indeterminate` from script, as `menu-css` says.
- Loading: leave the trigger enabled, so the list opens during a load, on a screen where two things hold: every tick builds on the newest selection, across every filter on the table, and a load that fails puts back the selection the rows show.
- Disabled: a screen that cannot do both sets `aria-disabled="true"` on the trigger during a load, not `disabled`, so it keeps focus and its `aria-label`. Open no list from it while it is set; a list already open stays live.

## Migrating from 1.x

2.0.0 has one trigger per filter, the header funnel, shown at every width. 1.x also had a button above the table for narrow screens.

- Delete that button and the row that held it. A `ds-col-filter` button left over from 1.x is hidden at every width, so an updated page shows one set of filters before its markup changes, but the empty row still takes a gap.
- A list with no column headers, such as a list of cards, keeps its filter buttons above it. Take `ds-col-filter` off those buttons, or they are hidden too.
- Delete script that hides or shows either trigger by width, and any focus handoff that looks for the one on screen: there is one funnel.
- Keep the table in `ds-table-scroll`, so it scrolls sideways in its frame on a phone and every funnel can be reached.

## Behavior

No script ships with the item. The page runs the menu button as `menu-css` describes, and the filter rules on top: every tick applies at once and the list stays open; Space and Enter toggle the highlighted row; Escape and Tab close it and focus returns to the trigger. Unticking the last value returns the group to its default, and the All row selects every value or, when all are ticked, returns to the default; with an "all" default (no values) the All row is ticked only when nothing else is. The URL recipe and the accessible name (`{Name} filter: {values}`) are in the `column-filter` note.

An open list stays where it opened. The first tick brings the chips row in above the table and moves the trigger down; a list that followed it would put another row under the pointer.

- A change in the page's layout does not move the list on screen, even where it then covers the trigger.
- Neither does a scroll the reader did not make: a page left with fewer rows is pulled back to its new end, and a browser scrolls to keep the rows in view (scroll anchoring).
- The list moves with the reader's own scroll, and is placed afresh when the window resizes and each time it opens.

If the page runs the menu on Ark, close it on Tab from the page's own script: Ark can leave it open.

## Accessibility

- The trigger is a menu button named by `aria-label`, which carries the value.
- The header cell takes the column's label alone in `aria-label`, and the same text in `abbr`, the short name a screen reader can read with each cell under it. Without `aria-label` the cell is named from all it holds, the funnel included: "Status Status filter: Awaiting payment, Failed". A `sort-header-css` cell is named by its `aria-labelledby`, so it takes `abbr` alone.
- The rows are `menuitemcheckbox`es; the boxes are `aria-hidden`.
- Do not attach a hover or focus tooltip (`tooltip-css`) to the funnel trigger: a tooltip on a dropdown trigger can look like the menu already opened. Keep `aria-label` on the button for screen readers, `data-active="true"` for the filled active funnel, and `filter-chips-css` for the active values.

## Theming

Reads `variables` through the parts it is built from, so `data-theme`, `.dark` and `.light` recolor it. The spacing step Tailwind owns is declared on `ds-col-filter-head` as `--ds-spacing` with the same value, in rem, so the gap follows the reader's browser font size. It is `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). A test holds the look equal to the React `ColumnFilter` in light and dark, in the default and the example themes.
