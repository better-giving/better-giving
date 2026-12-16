# sort-header-css

Registry item `sort-header-css` (files: `styles/sort-header-css.css`; depends on `variables` and `field-css`). Plain CSS: no Tailwind, no build step. The look of the `sort-header` item for a page that has only `variables`; `field-css` brings the status region's `ds-sr-only`. It sits in a `table-css` header cell, beside a `column-filter-css` funnel where the column has one.

## Markup contract

Import `styles/variables.css`, `styles/field-css.css` and `styles/sort-header-css.css`.

```html
<th scope="col" aria-labelledby="sort-name">
  <button type="button" class="ds-sort">
    <span id="sort-name">Legal organization name</span>
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/></svg>
  </button>
  <span class="ds-sr-only" role="status"></span>
</th>

<th scope="col" aria-sort="descending" aria-labelledby="sort-submitted">
  <button type="button" class="ds-sort" data-direction="desc">
    <span id="sort-submitted">Submitted</span>
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg>
  </button>
  <span class="ds-sr-only" role="status"></span>
</th>

<th scope="col" class="ds-num" aria-labelledby="sort-amount">
  <button type="button" class="ds-sort" data-align="end">
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/></svg>
    <span id="sort-amount">Amount requested</span>
  </button>
  <span class="ds-sr-only" role="status"></span>
</th>

<th scope="col" aria-labelledby="sort-status">
  <span class="ds-sort-head">
    <button type="button" class="ds-sort">
      <span id="sort-status">Status</span>
      <svg aria-hidden="true" …>…chevrons-up-down…</svg>
    </button>
    <span class="ds-sr-only" role="status"></span>
    <button type="button" class="ds-col-filter ds-icon-bare ds-icon-bare-xs" …>…funnel…</button>
  </span>
</th>

<th scope="col">Reviewer</th>
```

- `ds-sort`: the native `<button type="button">`: no fill, edge or padding, `text-sm` at 500 in every state, `--gray-11`. It sets no margin. Inside it, the label in a `<span>` and one mark, lucide's `chevrons-up-down` while unsorted, `arrow-up` sorted ascending, `arrow-down` descending, `aria-hidden="true"`: after the label, or before it with `data-align="end"`.
- The mark is 12px wide and its box one line tall, the glyph centred in it, so a label that wraps (a long label in the pinned first column) keeps the mark on its first line. Label and mark are 4px apart.
- `data-direction` on the button: `asc` or `desc` while the column is sorted, left out while it is not. The ink does not read it: it reads the cell.
- `data-align="end"` on the button: a figure column (`ds-num`), the mark before the label, so the label's end lines up with the figures under it.
- Sorted: the cell carries `aria-sort="ascending"` or `aria-sort="descending"`, and the button inside takes `--accent-11`. Only the sorted cell carries `aria-sort`; a sorted button in a cell without it stays gray.
- Hover, only where the pointer can hover (`@media (hover: hover) and (pointer: fine)`): `--gray-12`, or `--accent-12` sorted. Pressed: the same ink, 1px down. Focus: a 2px `--ring` outline 2px out.
- `aria-disabled="true"` while a load runs: opacity .6, a not-allowed cursor, no hover or press look. The button keeps focus; the page's script ignores the press.
- The hit area runs 12px above and below the button, over the table's cell padding, and 4px at each side.
- `ds-sort-head`: a header cell's sort button and its column filter funnel in one row, centred, the sort button first. The gap grows from 8px to 20px on a coarse pointer so a tap on the arrow still sorts. Under 48rem the funnel is hidden (`column-filter-css`) and the cell holds the sort button alone.
- `ds-sr-only` (from `field-css`) on the status region, right after the button and outside it, empty in the markup.
- A column that cannot be sorted keeps its plain text header: no button, no mark.

## Behaviour

The page's script owns it:

- A press moves the column through none, its first direction, the opposite, none again. A date column read newest first starts at descending; the others start at ascending.
- A page whose table is always sorted runs a two-step cycle instead: the first press goes to the column's first direction, every press after it to the opposite of the column's current one, and no press clears the sort. The status region then only ever says "Sorted by …", never "Sort cleared". The `sort-header` item calls this `cycle="two"`.
- One sort at a time: when a column takes the sort, every other cell loses `aria-sort`, its button `data-direction`, and its mark goes back to `chevrons-up-down`.
- Once the rows are sorted, write "Sorted by Submitted, descending", "Sorted by Submitted, ascending" or "Sort cleared" into the pressed column's status region, and empty the other columns' regions.
- While `aria-disabled="true"`, a press (pointer, Enter or Space) does nothing.

## Accessibility

- A native button, so Enter and Space press it; its name is the label alone. No hidden direction text goes in the button: the cell's `aria-sort` says the direction, and the mark is `aria-hidden`.
- The status region is in the page from the start, empty, so the first announcement is heard.
- The sortable cell carries `aria-labelledby` pointing at the label's `<span>`, whose `id` is unique on the page. A header cell is named from its whole content, so without it a screen reader names the column with the label and the status region's "Sorted by …" together. A cell that needs a name other than its label uses `aria-label` in place of `aria-labelledby`, not both: `aria-labelledby` overrides `aria-label`.

## Theming

Reads only scale steps, `--ring` and `--radius` from `variables`, so `data-theme`, `.dark` and `.light` recolor it. The spacing step, the type size, the weight and the easing Tailwind owns are declared on the classes under `--ds-` names with the same values; the sizes are in rem, so they follow the reader's browser font size. They are `calc(… * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). A test holds the look equal to the React `SortHeader` in light and dark, in the default and the example themes.
