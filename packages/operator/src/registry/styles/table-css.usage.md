# table-css

Registry item `table-css` (files: `styles/table-css.css`; depends on `variables` and `badge-css`). Plain CSS: no Tailwind. The look of the `tokens` item's `table` classes and the React `table` item.

## Markup contract

Import `styles/variables.css`, `styles/table-css.css` and, for the status badge, `styles/badge-css.css`.

```html
<div class="ds-table-scroll" role="region" aria-label="Campaigns" tabindex="0">
  <table class="ds-table">
    <thead>
      <tr>
        <th scope="col">Campaign</th>
        <th scope="col">Status</th>
        <th scope="col" class="ds-num">Raised</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <th scope="row">Spring clean-up fund</th>
        <td><span class="ds-badge ds-badge-primary">Active</span></td>
        <td class="ds-num">$6,580</td>
      </tr>
    </tbody>
    <tfoot>
      <tr><td colspan="3"><button type="button">Load more</button></td></tr>
    </tfoot>
  </table>
</div>
```

- `ds-table` is the table and its own card shell: the `--card` fill, a `--hairline` edge, the control corner. Never enclose a table in an outer card (the `card-css` item): place surrounding headings, actions and explanatory text directly outside the table instead, 12px (`0.75rem`) from its edge. Header labels sit on `--panel` at 14px medium in gray-11; body rows are 14px, split by `--hairline`; every cell is 12px by 16px. A `<th scope="row">` in the body is gray-12 at 600. A body row tints to gray-4 on hover as one band across the whole row, over `--duration-fast`, even where its cells do not fill it (a row with fewer cells than columns): an inset shadow on the `<tr>`, its cells tinted the same, the first and last rows rounded to the shell's corner. Only where the pointer can hover; a span row (below) does not. A `box-shadow` of your own on a body `<tr>` replaces the band. Tabular figures throughout (`tnum`), with the face's plain zero (`zero` off).
- `ds-num` on a figure column's header and cells right-aligns them.
- A `<button>` in the `<tfoot>` is the load-more row: full width, 8px, 12px semibold, transparent, gray-4 hovered, gray-5 pressed, the disabled fill when disabled; keyboard focus keeps the browser's ring, in `--ring`.
- `ds-table-scroll` is the frame a wide table scrolls in: it takes the shell from a `ds-table` directly inside, scrolls sideways with a thin scrollbar, keeps cells from wrapping (the pinned first column excepted, below) and pins the first column on the nearest surface's fill (`--card` unless a dialog or sheet says otherwise, below; the header's on `--panel`, a hovered row's on gray-4), with a 1px `--hairline` on its trailing edge so its boundary stays clear against the next column (omitted on a single-column table or a spanning row). Under 640px the pinned column is at least 11rem. Focus is a 2px `--ring` outline 2px outside it.
- The pinned first column's cap: at every width the column is as wide as its widest value up to the frame's visible width less 8rem (`100cqi - 8rem`; the frame is an inline-size container). A value wider than that wraps inside the column, the header's label included: at its spaces, and an unbroken run (an email or a webhook address) anywhere (`overflow-wrap: anywhere`). No CSS property makes an `@` or a dot a break, so on its own an email fills each line and can leave one letter alone (`priya.raman@example.or` over `g`): write a `<wbr>` after each `@` and `.` in it (`priya.<wbr>raman@<wbr>example.<wbr>org`), as the React item's `Breakable` does, and it wraps after an `@` or a `.`, breaking anywhere only inside a part still wider than the cap. `<wbr>` adds no text, so the value copies as written. So the whole value stays readable and the next column starts inside the frame with a control in it in reach. A first column narrower than its cap is unchanged: one line, as wide as before. On a 375px phone the column is capped at about 13rem inside 1rem page margins (about 15rem when the frame spans the screen), so a long campaign name there wraps at a space too. A `ds-table` directly inside the frame is `max-content` wide (and still at least the frame's width), which is what keeps every column on its one-line width; the cap applies to that table only. The cap never goes under 11rem, at any width (the floor under 640px too): a frame narrower than 19rem keeps the column at 11rem, over `100cqi - 8rem`. With `ds-table-scroll-pin-end`, from md the cap is the frame's visible width less 20rem (`100cqi - 20rem`, never under 11rem), which leaves room for the pinned last column (up to about 18rem wide) and the next column's cut edge, so the two pinned columns do not meet in a frame at least about 31rem wide (11rem + 18rem + the cut edge); in a narrower one the 11rem floor holds and the room left is less. A wider action column is the app's to narrow. The React `table` item lays out the same.
- A link, button or field can take focus while it is under the pinned first column, because the browser counts it as in view. Scroll it clear from the page's script, with 4px for its focus ring:

  ```js
  frame.addEventListener("focusin", ({ target }) => {
    if (target.matches(":active")) return; // a press keeps its target still
    // the browser's own scroll comes first
    requestAnimationFrame(() => {
      const cell = target.closest("th, td");
      const pinned = cell?.parentElement.firstElementChild;
      if (!pinned || cell === pinned) return;
      const at = target.getBoundingClientRect();
      const edge = pinned.getBoundingClientRect();
      const rtl = getComputedStyle(frame).direction === "rtl";
      const under = 4 + (rtl ? at.right - edge.left : edge.right - at.left);
      if (under > 0) frame.scrollLeft -= rtl ? -under : under;
    });
  });
  ```
- A column that wraps (a Note column): a `ds-table` directly inside the frame is `max-content` wide, so a cell the app sets to `white-space: normal` (with a `min-inline-size` or not) is still as wide as its text on one line, and a 300-character note runs past the frame. Wrapping is the app's: put a block in the cell, set it to `white-space: normal` and cap it at the measure. The cell is then as wide as the text up to the cap, and a long value wraps inside it while a short one stays on one line:

  ```html
  <td><div class="note">…</div></td>
  ```
  ```css
  .note {
    white-space: normal;
    max-inline-size: min(30rem, calc(100cqi - 8rem));
  }
  ```

  `min(30rem, 100cqi - 8rem)` is 30rem, or the frame's visible width less 8rem where that is narrower (`100cqi`, as the first column's cap: the frame is an inline-size container), so on a 375px phone a line is no wider than the frame. Cap the block and not the cell: a block's `max-inline-size` sets the width its cell is as wide as in every engine, a table cell's own is undefined in the spec (the pinned first column's cap, above, does rely on it on the cell, and is proved in Chromium only; WebKit and Firefox are unchecked for it). With `ds-table-scroll-pin-end` the cap is unchanged. A cell with `white-space: normal` and no cap does not wrap. The React `table` item lays out the same.
- `ds-table-scroll-pin-end`, with `ds-table-scroll`, pins the last column too (a row's actions) from md (48rem): at the frame's end, on the same fills (the surface's, the header's `--panel`, a hovered row's gray-4), with a 1px `--hairline` on its start edge so the cut-off cell beside it does not run into it. Under md it is not pinned and draws no edge: it scrolls with the rest.
- Inside `ds-table-scroll`, a `<tbody>` or `<tfoot>` row of a single cell spanning more than one column (`<td colspan>` across every column) is a span, with no class to add. A span needs two or more columns: in a one-column table the empty row is a plain cell (`<td>` with no `colspan`), padded and pinned like any other. A span's cell is left out of the pinned columns, the first and the last (no edge either), loses its padding, and its one child (the load-more `<button>`, or the empty row's title and hint, padded itself) is pinned to the frame's start at the frame's visible width (`100cqi`; the frame is an inline-size container). The button stays whole and clickable on a phone, at the start of the scroll and at the end, and the scroll ends at the table's last column. A footer row with more than one cell (a totals row) keeps its first cell pinned like every other row. A single cell holding text alone (a note such as "Showing 20 of 140") keeps its padding and scrolls with the table; it is still left out of the pinned columns. The pinned button sits flush with the frame's edges, which clip an outer ring, so its keyboard ring is drawn inside it: 2px in `--ring`, 2px in from its edges. Outside a scroll frame, give the load-more cell `padding: 0` so the button runs to the table's edges.
- Inside a `ds-dialog-surface` (the `dialog-css` dialog), a `ds-sheet` (the `sheet-css` sheet) or a `[role="dialog"]`, the table and its scroller drop the fill, edge and corner: they are content of that overlay surface, and the pinned columns paint `--popover` via `--ds-table-pin-fill`. Outside a dialog or sheet, the table keeps its own card shell and pinned cells paint `--card`. Set `--ds-table-pin-fill` on a wrapper of your own to pin on another surface's fill.
- A status cell holds a badge-css badge.
- A link in a cell is a plain `<a>` told by its color, with no underline at rest; hover and keyboard focus underline it. The browser underlines every `<a>`, so set this once in your base styles; `:where()` keeps the rules weaker than any class, so a button or a menu row that is an `<a>`, and a link inside `prose-css`, keep their own look:

  ```css
  :where(a) {
    color: var(--link);
    text-decoration-line: none;
    text-underline-offset: 2px;
  }
  @media (hover: hover) and (pointer: fine) {
    :where(a:hover) {
      color: var(--link-hover);
      text-decoration-line: underline;
    }
  }
  :where(a:focus-visible) {
    text-decoration-line: underline;
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }
  ```

  A link to another site is an `ext-link-css` link.
- A sortable column's header holds the `sort-header-css` button, and the sorted header cell carries `aria-sort`; a column that cannot be sorted keeps its plain text header.

## States

Loading, empty and error replace the whole table at the same width with the standalone state cards of the `state-card-css` item (not a dependency of this one: add it to use them). Each state card renders its own card, so swap it directly in place of the table with no outer card wrapper. A table with column filters keeps its header when nothing matches and shows the empty row instead: a `<tbody>` row of one cell, as above (rule 7 below).

## The standard data table

1. **Which tables filter.** A table of records someone narrows (a list that grows, with a status or category) filters from its column headers. Status and category columns carry a column filter; names, dates and figures don't. Filters never sit in a side panel or a modal. A short fixed table has none.
2. **Column order.**
   - First: the row's identity, which is pinned (a `<th scope="row">` when the cell names the row).
   - Second: the status as a badge-css badge.
   - Then descriptive columns, then figures (`ds-num`, right-aligned, header too), then the action column last.
   - Cells never wrap; the exceptions are a pinned first column value wider than its cap and a block the app caps itself (a note, above).
3. **Pinned columns.** The first column is always pinned. When the last column is an action column, add `ds-table-scroll-pin-end`: it is pinned from md up and scrolls with the rest below md. Both pinned cells take the row's fill.
4. **Full width, own card.** The table stands as its own card and fills its content area with no outer card or max-width wrapper. Its heading, description, links, filters and actions form one group outside it: 12px (`0.75rem`) between that group and the table's edge, 4px (`0.25rem`) between the heading and the description, and no margins on the heading or the description. Write those gaps in rem: `--ds-spacing` is declared on the item's own classes only, so outside the table it may be unset. In an embed that sets `--ds-rem`, write them as `calc(0.75 * var(--ds-rem, 1rem))` and `calc(0.25 * var(--ds-rem, 1rem))`. At every width the table scrolls sideways inside `ds-table-scroll` rather than squeezing cells.
5. **Filters.**
   - Every filter has a default, shown with no chip.
   - Unticking the last value snaps back to the default, so the table is never empty by accident.
   - The funnels sit in the column headers at every width. On a phone the same table scrolls sideways in its frame and the funnels scroll with it; no second set of filters sits above it.
   - Chips show only filters off their default; Clear filters comes last.
   - A column with more than about 30 values is not a column filter; use a multi-select (the `multi-select-css` item) above the table.
6. **Filters live in the URL.** They are comma lists (`?status=a,b`), defaults left out, parsed and written with the `filter-params` item (not a dependency of this one: add it to use it). A change drops `cursor` and replaces history. Load more keeps the filters, so a view can be linked.
7. **Empty and load more.** A table with column filters keeps its header and chips when nothing matches and shows one pinned row ("No records match these filters"). The state-card-css swap is for tables without column filters. Load more is the `tfoot` button, with the filters kept.

## Accessibility

- The scroll frame is `role="region"` with `aria-label`, so a screen reader announces what it holds, and `tabindex="0"` while the table is wider than the frame, so a keyboard reaches it and scrolls it. A table that fits needs no tab stop: the React `TableScroll` drops it then, and these lines do the same for the plain markup (write `tabindex="0"` in the markup, so a wide table is reachable before the script runs):

```js
for (const frame of document.querySelectorAll(".ds-table-scroll")) {
  const measure = () => {
    if (frame.scrollWidth > frame.clientWidth) frame.tabIndex = 0;
    else frame.removeAttribute("tabindex");
  };
  const sizes = new ResizeObserver(measure);
  sizes.observe(frame);
  for (const child of frame.children) sizes.observe(child);
  measure();
}
```
- Column headers are `<th scope="col">`, row headers `<th scope="row">`.

## Theming

Reads roles and scale steps from `variables`, so `data-theme`, `.dark` and `.light` recolor it. The spacing step, type sizes and weights Tailwind owns are declared on the classes as `--ds-*` with the same values. The spacing step and type sizes are in rem, and so is the phone breakpoint, so the table follows the reader's browser font size. Each of those rem sizes is declared as `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root and gets this size back (see the `variables` note). The breakpoints stay in rem: in a media query rem is the browser's default font size, so a host's root size does not move them. The corner comes from `variables` and stays in rem.
