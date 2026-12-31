# sortable-list-css

Registry item `sortable-list-css` (files: `styles/sortable-list-css.css`, `styles/sortable-list-css.js`; depends on `variables`, `checkbox-css`, `bare-icon-button-css` and `field-css`). Plain CSS and a short script: no Tailwind, no React, no library. The look and the behavior of the `sortable-list` item: a list of ticks the reader puts in order, by dragging a row's grip or with the arrow keys. `checkbox-css` draws the box, `bare-icon-button-css` the grip, and `field-css` brings `ds-sr-only`.

## Markup contract

Import `styles/variables.css`, `styles/checkbox-css.css`, `styles/bare-icon-button-css.css`, `styles/field-css.css` and `styles/sortable-list-css.css`, and hand the script the root:

```html
<div class="ds-sortable" id="methods">
  <ul class="ds-sortable-list" aria-label="Payment methods">
    <li class="ds-sortable-row">
      <input type="checkbox" class="ds-checkbox" id="m-card" name="method" value="card" autocomplete="off" checked>
      <label class="ds-sortable-label" for="m-card">Card</label>
      <button type="button" class="ds-icon-bare ds-sortable-grip" data-ds-grip aria-label="Reorder Card, position 1 of 2" aria-describedby="m-hint">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="12" r="1"/><circle cx="9" cy="5" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="15" cy="19" r="1"/></svg>
      </button>
    </li>
    <li class="ds-sortable-row">
      <input type="checkbox" class="ds-checkbox" id="m-check" name="method" value="check" autocomplete="off">
      <label class="ds-sortable-label" for="m-check">Check</label>
      <button type="button" class="ds-icon-bare ds-sortable-grip" data-ds-grip aria-label="Reorder Check, position 2 of 2" aria-describedby="m-hint" disabled>
        …the same glyph…
      </button>
    </li>
  </ul>
  <p class="ds-sr-only" id="m-hint">Press the up and down arrow keys to move this item in the list.</p>
  <p class="ds-sr-only" role="status"></p>
</div>

<script type="module">
  import { sortable_list } from "./styles/sortable-list-css.js";

  sortable_list(document.querySelector("#methods"));
</script>
```

- `ds-sortable` is the root the script is handed. It holds one `ds-sortable-list` and, beside the list, the hint and the status region.
- `ds-sortable-row` holds, in this order: the `ds-checkbox` input, its `ds-sortable-label` and the grip. The label's text is the row's name in what the script says, so no two rows share one.
- On a page the server renders, each box has `autocomplete="off"`. Without it a browser that comes back to the page restores the ticks by their place in the list, so after a move they land on the wrong rows.
- The grip is a native button with `ds-icon-bare ds-sortable-grip` and `data-ds-grip`, named "Reorder Card, position 1 of 6" and described by the hint. An unticked row's grip has `disabled`.
- The status region (`role="status"`) is in the markup from the start, empty. The script writes it.

### Tick columns

For a row with up to three ticks, wrap the list in `ds-sortable-cols` with a heading row before it. The rest of the root stays as above:

```html
<div class="ds-sortable" id="ways">
  <div class="ds-sortable-cols">
    <div class="ds-sortable-head">
      <span class="ds-sortable-names">Method</span>
      <span id="w-once">One-time</span>
      <span id="w-monthly">Monthly</span>
      <span id="w-yearly">Yearly</span>
    </div>
    <ul class="ds-sortable-list" aria-label="Payment methods">
      <li class="ds-sortable-row">
        <div class="ds-sortable-lead">
          <img class="ds-sortable-mark" src="card.svg" alt="">
          <span id="w-card" data-ds-name>Card</span>
          <img src="wallets.svg" alt="Phone wallets" width="44" height="24">
        </div>
        <label class="ds-sortable-tick"><input type="checkbox" class="ds-checkbox" name="once" value="card" aria-labelledby="w-card w-once" autocomplete="off" checked><span class="ds-sortable-word" aria-hidden="true">One-time</span></label>
        <label class="ds-sortable-tick"><input type="checkbox" class="ds-checkbox" name="monthly" value="card" aria-labelledby="w-card w-monthly" autocomplete="off" checked><span class="ds-sortable-word" aria-hidden="true">Monthly</span></label>
        <label class="ds-sortable-tick"><input type="checkbox" class="ds-checkbox" name="yearly" value="card" aria-labelledby="w-card w-yearly" autocomplete="off" aria-disabled="true"><span class="ds-sortable-word" aria-hidden="true">Yearly</span></label>
        <button type="button" class="ds-icon-bare ds-sortable-grip" data-ds-grip aria-label="Reorder Card, position 1 of 2" aria-describedby="w-hint">…the same glyph…</button>
      </li>
      <li class="ds-sortable-row">
        <div class="ds-sortable-lead">
          <img class="ds-sortable-mark" src="check.svg" alt="">
          <span id="w-check" data-ds-name>Check</span>
        </div>
        <label class="ds-sortable-tick"><input type="checkbox" class="ds-checkbox" name="once" value="check" aria-labelledby="w-check w-once" autocomplete="off"><span class="ds-sortable-word" aria-hidden="true">One-time</span></label>
        <span class="ds-sortable-tick"></span>
        <span class="ds-sortable-tick"></span>
        <button type="button" class="ds-icon-bare ds-sortable-grip" data-ds-grip aria-label="Reorder Check, position 2 of 2" aria-describedby="w-hint" disabled>…the same glyph…</button>
      </li>
    </ul>
  </div>
  <p class="ds-sr-only" id="w-hint">Press the up and down arrow keys to move this item in the list.</p>
  <p class="ds-sr-only" role="status"></p>
</div>
```

- `ds-sortable-head` holds `ds-sortable-names`, the heading over the names, then one cell for each tick column, one to three. The words are the page's. The CSS counts the tick columns and leaves `ds-sortable-names` out of the count. Without `ds-sortable-names` that corner is empty. When it is present, its word can widen the first column only as far as the room the tick columns and the grip leave, and a longer word breaks inside the word.
- `ds-sortable-lead` is a row's first cell: an optional `ds-sortable-mark` (20px, an `<img>` or an inline `<svg>`), the name, then anything else that belongs to the row. A picture there needs its own `alt` or `aria-label`. Beside the name, what follows it leaves the row's height alone up to 24px tall. On a card (see Look), what doesn't fit beside the name goes under it, and the card grows.
- `data-ds-name` marks the name. The script reads it for the grip's name and for what it says of a move. Without it the script reads the row's first `<label>`, which here holds a tick's word, so every row would be named by its first heading.
- `ds-sortable-tick` comes once for each column, in the order of the headings: a `<label>` around the box, or an empty `<span>` where the row has no box. The whole cell presses the box; under a heading it is at least 44px wide and 44px tall. The cells touch along a row, and down a column only the 1px line stands between them. Name the box by its row and its heading with `aria-labelledby`.
- `ds-sortable-word` comes right after the box in the same `<label>`, with the heading's own words. It is what a chip says on a card; under a heading it isn't drawn. `aria-hidden` keeps it from being read twice.
- A box that can't change takes `aria-disabled="true"`; the `checkbox-css` note shows how the page answers a press on it.
- `ds-sortable-plain`, added on `ds-sortable-cols`, takes the box away. Use it when the list stands alone on its screen: an edge sets a group apart from the groups beside it, and there are none. Beside another card, leave it out. With 26rem of room or more, the heading band and the row lines then start on the root's own edge, so put the root on the page title's edge. In less room the class changes nothing.
- The root needs a width from its place: it is measured, so in a shrink-to-fit parent it collapses.
- Under 19rem (304px) the cards reach 8px past the root on each side. Leave that room, and no parent that clips.
- The names on the cards are 16px, so on a phone give the heading over the list at least 16px at weight 700, as `form-section-css` does.
- The cards may stand in a card (`card-css`): they have a fill and no edge, so they read as its items. No other card goes inside a card. With 26rem of room or more the list is drawn as a table, and a table never stands in a card.

`--ds-sortable-overlap` on `ds-sortable-cols` (default `0px`) sets how far a name may run into the empty side of the first tick's cell. It helps where the list fills its place and a name wraps.

To style the cards alone (see Look), ask the same container: `@container ds-sortable (width < 26rem)`.

## Behavior

`sortable_list(root, on_move)` is the script's one export. It returns a function that takes its listeners off. It reads the parts inside the root it is given and looks nothing up in the document, so it works in a shadow root.

### Plain HTML: the script moves the rows

Call it once per list with the root alone. A move puts the row's element in its new place, so a form posts the ticked values in the order shown, and every grip's name is rewritten to its new position. A row's grip is on while any of its boxes is ticked, an `aria-disabled` one included. A form's reset puts the ticks back and the grips with them, and leaves the rows in the order shown.

### React, or any app that renders the rows

Pass `on_move(from, to)`, two positions counted from 0. The script then moves no element and writes no name: the app changes its own list and renders it, in the same tick or later. Once the row shows up in its new place, the script says so and puts focus back on its grip, also when the app drew the row's element again. Focus the reader has since moved to another control stays there.

Render the new order at once, save behind it, and put the old order back if the save fails. A render that waits for the save works for one move only: until the new order is rendered, a second move or a tick starts from the old order, and is lost or undoes the first.

```jsx
import { useEffect, useRef } from "react";
import { sortable_list } from "./styles/sortable-list-css.js";

function Methods({ methods, set_methods }) {
  const root = useRef(null);
  useEffect(
    () =>
      sortable_list(root.current, (from, to) =>
        set_methods((now) => {
          const next = [...now];
          next.splice(to, 0, ...next.splice(from, 1));
          return next;
        })
      ),
    [set_methods]
  );

  return (
    <div ref={root} className="ds-sortable">
      <ul className="ds-sortable-list" aria-label="Payment methods">
        {methods.map((m, i) => (
          <li key={m.id} className="ds-sortable-row">
            <input
              type="checkbox"
              className="ds-checkbox"
              id={`m-${m.id}`}
              checked={m.checked}
              onChange={(e) => {
                const { checked } = e.target;
                set_methods((now) => now.map((x) => (x.id === m.id ? { ...x, checked } : x)));
              }}
            />
            <label className="ds-sortable-label" htmlFor={`m-${m.id}`}>{m.label}</label>
            <button
              type="button"
              className="ds-icon-bare ds-sortable-grip"
              data-ds-grip=""
              aria-label={`Reorder ${m.label}, position ${i + 1} of ${methods.length}`}
              aria-describedby="m-hint"
              disabled={!m.checked}
            >
              …the same glyph…
            </button>
          </li>
        ))}
      </ul>
      <p className="ds-sr-only" id="m-hint">Press the up and down arrow keys to move this item in the list.</p>
      <p className="ds-sr-only" role="status" />
    </div>
  );
}
```

- Key the rows by the item's id, never by its position.
- In tick columns, `disabled` on the grip is `true` when none of the row's boxes is ticked.
- `set_methods` is a `useState` setter, which stays the same between renders. A callback made on each render binds the script again each time, which drops a drag in progress and loses the announcement of a move just rendered: keep it in a ref.
- Leave the status region empty in the JSX, and the rows' `translate`, `data-ds-dragging` and the list's `data-ds-sorting` alone: the script writes them.

### Moving a row

- Drag: a press on the grip (mouse, pen or finger) lifts the row, which follows the pointer inside the list. A neighbour gives way once the row's edge is past its middle. The release drops the row there. Escape, or the browser taking the pointer away, puts it back.
- A finger on a ticked row's grip never scrolls the page. Anywhere else on the row, or on an unticked row's grip, it does.
- The page does not scroll by itself when a drag reaches the edge of the screen. The arrow keys scroll the row into view.
- Keys: with the grip focused, the up and down arrows move the row one place and focus stays on its grip. On the first row up does nothing, on the last row down does nothing.
- The grip of a row with no box ticked is off, but the other rows still move past it.
- Rows added, taken away or put in another order during a drag end the drag.

## Look

- One box with a 1px `--hairline` edge on the control corner, its rows touching with no line between them. A row is at least 44px tall, `--surface`, 12px at the sides, 8px between its parts.
- A press anywhere from the row's start edge to the end of its label, at the row's full height, toggles the box. The label wraps; the box and the grip stay on its first line.
- A ticked row's words are `--gray-12`, an unticked row's `--gray-11`.
- Hover, only where the pointer can hover (`@media (hover: hover) and (pointer: fine)`): `--gray-4`. Pressed and dragged: `--gray-5`, the dragged row with a hairline all round.
- Tick columns, wide: the list is drawn as a table, with `table-css`'s look. The headings stand in a `--panel` band that is 44px tall while they stay on one line, 14px at weight 500 in `--gray-11`: the one over the names starts where the marks start, 16px in, and each tick heading is centered over its boxes. Every row has a 1px `--hairline` line over it, the first one's under the band. The box is as wide as its content and never wider than its place. The first column is as wide as its widest cell: the heading over the names, or a mark, name and what follows it less the overlap. With 30rem (480px) of room or more a tick column is as wide as its heading plus 32px, and the grip's column is 52px; between 26rem and 30rem, the heading plus 16px and 44px. A tick column is never under 44px. A name wraps when the place is too narrow for it. A heading of more than one word, or with a hyphen, wraps when its column would pass its share of two thirds of the root's width (22% each for three), or sooner when the names leave it less. The tick columns together take at most 80% of the root's width. Keep headings short: even one long heading can leave the names little room under about 35rem, though it wraps. A name can then break inside a word, and a name with marks after it breaks first, down to a letter a line near 26rem, where the marks can cover part of it.
- Tick columns with `ds-sortable-plain`, wide: the same table with no edge round it and no fill on a row at rest. The band keeps the control corner on its top two corners, and nothing closes the last row. A dragged row keeps its `--gray-5` fill, with a 1px hairline all round inside the list's sides.
- Tick columns, narrow (the root under 26rem, 416px): no box and no headings on screen. Each row is a card, 12px apart, `--gray-4` on the card corner, with the grip halfway down it. The name is 16px at weight 500. The ticks are chips on a line of their own 8px under it, one as well as three, and an empty `<span>` takes no room. A larger browser font size switches to cards sooner. Under 8rem, as on a 375px phone with its text at 300%, the grip stands at the end of the mark's line. The name and what follows it go under that line, and they and the chips can use the card's full content width. Without a mark, the grip stands at the end of the name's first line, and what follows the name goes under it. With no mark and nothing after the name, the chips stand 18px under it, clear of the grip's touch area.
- A chip is 24px tall in a press area at least 44px tall, and keeps one width in every state. Ticked: `--secondary` with an `--accent-7` edge and a check. Unticked: `--surface` with a `--gray-7` edge. One that can't change: `--gray-5` with no edge (`--gray-4` while its card is held), and a lock where it isn't ticked.
- In tick columns a row takes no hover or press fill, since its name presses nothing; a dragged row does, and a dragged card has `--shadow-floating` in place of the hairline. A row that has boxes and none ticked is off: its words turn `--gray-11`, its mark and what follows the name draw in grayscale at 60%, and its grip is off. Its boxes still take a press, and a tick turns it on again.
- The neighbours slide aside over `--duration-fast`, only under `prefers-reduced-motion: no-preference`. The dragged row itself follows the pointer with no easing.

## Accessibility

- The list is a native `<ul>` with a name, the box a native checkbox, the grip a native button that Tab reaches while its row is ticked.
- Each move, by key or by drop, is said once in the status region: "Card moved to position 2 of 6". A key press that moves nothing says nothing.
- The grip's name carries its position, so it is read again with the new one.
- The grip's hit area grows to `--ds-hit-target` (24px, 44px on a coarse pointer).
- The hint, the names and the status are English.

## Theming

Reads only roles and scale steps from `variables` (`--surface`, `--panel`, `--hairline`, `--gray-2`, `--gray-4`, `--gray-5`, `--gray-7`, `--gray-8`, `--gray-11`, `--gray-12`, `--secondary` with its hover and active, `--accent-7`, `--accent-8`, `--accent-12`, `--ring`, `--radius`, `--radius-card`, `--shadow-floating`, the speeds), so `data-theme`, `.dark` and `.light` recolor it. The spacing step, the type size and the easings Tailwind owns are declared on the root as `--ds-spacing`, `--ds-text-sm`, `--ds-text-sm-lh`, `--ds-ease-out` and `--ds-ease-in-out` with the same values. The sizes are in rem, so the list follows the reader's browser font size; each is `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset, and an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). With tick columns, the widths that switch the look stay in rem: under a host root of 62.5% the table starts at 260px, and with three tick columns names break inside words up to about 435px. Give the list more room than that there. A test holds the look to the React item in light and dark, in the default and the example themes, except for the tick columns, which the React item doesn't have.
