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

## Behavior

`sortable_list(root, on_move)` is the script's one export. It returns a function that takes its listeners off. It reads the parts inside the root it is given and looks nothing up in the document, so it works in a shadow root.

### Plain HTML: the script moves the rows

Call it once per list with the root alone. A move puts the row's element in its new place, so a form posts the ticked values in the order shown, and every grip's name is rewritten to its new position. A tick turns the row's grip on, an untick turns it off. A form's reset puts the ticks back and the grips with them, and leaves the rows in the order shown.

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
- `set_methods` is a `useState` setter, which stays the same between renders. A callback made on each render binds the script again each time, which drops a drag in progress and loses the announcement of a move just rendered: keep it in a ref.
- Leave the status region empty in the JSX, and the rows' `translate`, `data-ds-dragging` and the list's `data-ds-sorting` alone: the script writes them.

### Moving a row

- Drag: a press on the grip (mouse, pen or finger) lifts the row, which follows the pointer inside the list. A neighbour gives way once the row's edge is past its middle. The release drops the row there. Escape, or the browser taking the pointer away, puts it back.
- A finger on a ticked row's grip never scrolls the page. Anywhere else on the row, or on an unticked row's grip, it does.
- The page does not scroll by itself when a drag reaches the edge of the screen. The arrow keys scroll the row into view.
- Keys: with the grip focused, the up and down arrows move the row one place and focus stays on its grip. On the first row up does nothing, on the last row down does nothing.
- An unticked row's grip is off, but ticked rows still move past it.
- Rows added, taken away or put in another order during a drag end the drag.

## Look

- One box with a 1px `--hairline` edge on the control corner, a hairline between rows. A row is at least 48px tall, `--surface`, 12px at the sides, 8px between its parts.
- A press anywhere from the row's start edge to the end of its label, at the row's full height, toggles the box. The label wraps; the box and the grip stay on its first line.
- A ticked row's words are `--gray-12`, an unticked row's `--gray-11`.
- Hover, only where the pointer can hover (`@media (hover: hover) and (pointer: fine)`): `--gray-4`. Pressed and dragged: `--gray-5`, the dragged row with a hairline all round.
- The neighbours slide aside over `--duration-fast`, only under `prefers-reduced-motion: no-preference`. The dragged row itself follows the pointer with no easing.

## Accessibility

- The list is a native `<ul>` with a name, the box a native checkbox, the grip a native button that Tab reaches while its row is ticked.
- Each move, by key or by drop, is said once in the status region: "Card moved to position 2 of 6". A key press that moves nothing says nothing.
- The grip's name carries its position, so it is read again with the new one.
- The grip's hit area grows to `--ds-hit-target` (24px, 44px on a coarse pointer).
- The hint, the names and the status are English.

## Theming

Reads only roles and scale steps from `variables` (`--surface`, `--hairline`, `--gray-4`, `--gray-5`, `--gray-11`, `--gray-12`, `--radius`, the speeds), so `data-theme`, `.dark` and `.light` recolor it. The spacing step, the type size and the easings Tailwind owns are declared on the root as `--ds-spacing`, `--ds-text-sm`, `--ds-text-sm-lh`, `--ds-ease-out` and `--ds-ease-in-out` with the same values. The sizes are in rem, so the list follows the reader's browser font size; each is `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset, and an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). A test holds the look to the React item in light and dark, in the default and the example themes.
