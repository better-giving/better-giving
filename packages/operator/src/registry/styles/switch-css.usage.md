# switch-css

Registry item `switch-css` (files: `styles/switch-css.css`; depends on `variables`). Plain CSS: no Tailwind. The look of the `switch` item.

## Markup contract

Import `styles/variables.css` and `styles/switch-css.css`. The class goes on an `<input type="checkbox" role="switch">`; add `ds-switch-sm` or `ds-switch-xs` on a switch with no visible words beside it, as in a table cell:

```html
<label class="ds-switch-field">
  <span class="ds-switch-text">
    <span class="ds-switch-label" id="list-label">Show the supporter list</span>
    <span class="ds-switch-hint" id="list-hint">First names appear under the campaign.</span>
  </span>
  <input type="checkbox" role="switch" class="ds-switch" name="public_list"
    aria-labelledby="list-label" aria-describedby="list-hint" checked>
</label>

<label class="ds-switch-field">
  <span class="ds-switch-label" id="alerts-label">Gift alerts</span>
  <input type="checkbox" role="switch" class="ds-switch" name="alerts"
    aria-labelledby="alerts-label">
</label>

<label class="ds-switch-field ds-switch-field-inline">
  <span class="ds-switch-label" id="money-label">Money access</span>
  <input type="checkbox" role="switch" class="ds-switch" name="money_access"
    aria-labelledby="money-label" aria-describedby="money-hint">
  <span class="ds-switch-hint" id="money-hint">Payouts, banking and savings.</span>
</label>
```

A switch with words beside it is the extra-small size; medium and small are for a switch with no visible words beside it. A switch inside `ds-switch-field` or `ds-switch-field-inline` is drawn extra small whatever size class it carries, and a bare `ds-switch` or `ds-switch ds-switch-sm` outside a field keeps its size. From 2.0.0 a switch with words beside it is always the extra-small size: drop `ds-switch-sm` from a switch inside a `ds-switch-field` (it is drawn extra small either way); keep the size classes only on a switch labelled by `aria-label` or `aria-labelledby`.

- `ds-switch-field` is the row: the words, then the switch at the end, in a two-column grid with a 16px gap. The row is at least 24px tall with 6px above and below, and the switch sits on the words' first line.
- `ds-switch-xs` is for a switch beside 14px text, as in a table row: a 26x14 track with a 10px thumb that slides 12px, never taller than that text. The drawn track is below the 24px minimum target, so an invisible `::after` box centred on it is the hit area: `--ds-hit-target` tall (24px, 44px under a coarse pointer, from `variables`) and at least that wide; a `variables` older than 1.3.0 declares none, and the box falls back to the same 24px and 44px. Under a coarse pointer a field row is at least 44px tall in either layout, under a `variables` older than 1.3.0 too, so the box stays inside its row's height. It is 44px wide on the 26px track, so it reaches 9px past the track's sides: in the end layout that is 9px past the row's end, so give the container at least 9px of padding at the sides. A press on the words still toggles it, since the words sit in the same `<label>`.
- `ds-switch-field-inline` (a modifier on `ds-switch-field`) is the form row: the words, an 8px gap and the switch on one line, the switch centred on the words' first line, then the hint on its own line under both. Its three children are the label, the input and the hint, in that order, with no `ds-switch-text` between them. There is no minimum height on a fine pointer, only 12px of padding above and 2px below, which holds the track and hit area; under a coarse pointer an inline row is at least 44px tall, so the row is a 44px target and the switch's 44px hit area stays inside its height. Across, the box reaches 9px past the track and the row's 8px gap after the switch holds 8px of it, so where the switch ends the row the box is 1px past it; the 9px of side padding asked for above covers this layout too. Inline rows are for a form column, not a list with lines between rows: the row is only as wide as its content, so a divider drawn on it is only that wide. The row is one `<label>`, and a press anywhere inside it toggles the switch, the 8px gap included. It is as wide as its content (`inline-size: fit-content`): the words, the switch and an 8px gap after it, or the hint where that is wider. With a short hint, a press on the line more than 8px past the switch misses the label and does nothing. A hint longer than the words and switch widens the label up to its container, and the empty line past the switch is then inside it, so a press there toggles the switch too.
- `ds-switch-text` stacks `ds-switch-label` (14px medium) over `ds-switch-hint` (12px, gray-11). A row with no hint can hold `ds-switch-label` alone.
- Point `aria-labelledby` at the label and `aria-describedby` at the hint: the hint is inside the same `<label>`, and without them it becomes part of the name.
- The row carries no margin and no divider; a list of end-layout rows draws its own lines between them. Inline rows go in a form column, not such a list.

## A table row with no visible label

A switch per row in a column called "Money access" has no label of its own to repeat: the column header and the row header name it.

```html
<th scope="col" id="access-col">Money access</th>
…
<th scope="row" id="row-maria">maria@riverside.org</th>
<td>
  <div class="access">
    <input type="checkbox" role="switch" class="ds-switch ds-switch-xs"
      aria-labelledby="access-col row-maria" checked>
    <span aria-hidden="true">Has access</span>
  </div>
</td>
```

```css
.access {
  --ds-spacing: calc(0.25 * var(--ds-rem, 1rem));
  display: flex;
  align-items: safe center;
  gap: calc(var(--ds-spacing) * 2);
  min-block-size: calc(var(--ds-spacing) * 6);
}
```

The name reads "Money access maria@riverside.org". The words beside it say the state and are `aria-hidden` because the name already carries the column. On a fine pointer the 24px cell content holds the 24px hit area exactly. Under a coarse pointer the hit area is 44px tall, 10px past the cell content above and below, so the cell needs at least 10px of padding above and below to keep it inside its row's height. It is also 44px wide, 9px past each side of the 26px track, so the cell needs at least 9px of padding at the sides too.

## Saving

Put `aria-busy="true"` on the switch while the app saves its change. Every size takes the same look: the progress cursor on the track and on the row, and nothing else changes. The colour, the thumb position, the focus ring and the name stay as they were, hover does not step the track, a press does not give it the 0.95 scale, and the switch stays focusable and enabled. A disabled switch keeps its not-allowed cursor.

The app owns the rest: it ignores presses while it saves, and it writes the status text ("Saving…") into its own element beside the switch with `role="status"`. That element is in the page, empty, before the save starts: a status that mounts already holding its text is often not announced.

## States

- Off: a `--gray-9` track with an inner shadow and a `--primary-fg` thumb with a small shadow; hover steps the track to `--gray-10`.
- On: a `--primary` track, the thumb at the far end; hover takes `--primary-hover`.
- Focus-visible: a 2px `--ring` outline 2px off the track, for keyboard focus only.
- Disabled: a `--gray-3` track with a 1px `--hairline` inset edge; the thumb is `--gray-7` off and `--gray-11` on; the row's words mute to gray-11 and it takes the not-allowed cursor.
- The thumb slides at `--duration-fast`, which `variables` collapses under `prefers-reduced-motion`.
- Forced colors: the track draws a `CanvasText` outline, the thumb `CanvasText` off, `Highlight` on and `GrayText` disabled.
- Right to left: the on thumb slides left at every size through `:dir(rtl)`. Lightning CSS, Vite 8's default CSS minifier, rewrites it to a `:lang()` list when its targets include a browser without `:dir()`, such as Chrome or Edge before 120. The nearest `lang` attribute then decides the slide, not `dir`, so where `dir` and `lang` disagree the on thumb ends up past the track: when `dir` is right to left and `lang` is not, the off thumb rests at the right end and the on thumb moves further right, past the track, and in a `dir="ltr"` cell on a page with a right to left `lang` it moves further left, past the track. To keep `:dir()`, target Chrome 120 and Edge 120 or later (in Vite, `build.cssTarget` for the minifier, and `css.lightningcss.targets` too when `css.transformer` is `'lightningcss'`).

## Accessibility

- A native checkbox: one tab stop, Space toggles it, a press on the row toggles it, and it posts with its form (`name=on` when on). In a form it is a value read on submit; one the app saves at once shows its saving state (see Saving above).
- `role="switch"` makes it read as on or off; write no `aria-checked`, the checked state is native.

## Theming

Reads roles and gray steps from `variables`, so `data-theme`, `.dark` and `.light` recolor it. The spacing step, type sizes, easing and the two shadows Tailwind owns are declared on the classes as `--ds-*` with the same values. Sizes are in rem, so the switch and its row follow the reader's browser font size. A test holds the look equal to the React `switch` in light and dark, in the default and example themes. Each of those rem sizes is declared as `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root and gets this size back (see the `variables` note).
