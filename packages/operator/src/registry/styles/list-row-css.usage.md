# list-row-css

Registry item `list-row-css` (files: `styles/list-row-css.css`; depends on `variables`). Plain CSS: no Tailwind, no build step. The look of the `list-row` item for a page that has only `variables`. The glyph's tip is a `tooltip-css` tip: add the `tooltip-css` item too, which a page opts into, so this item does not bring it. The avatar is the `avatar-css` item's if you use one (not a dependency).

## Markup contract

Import `styles/variables.css`, `styles/tooltip-css.css` and `styles/list-row-css.css`, and load `styles/tooltip-css.js` once (see the `tooltip-css` note).

```html
<ul class="ds-list-rows" aria-label="Latest gifts">
  <li class="ds-list-row">
    <span class="ds-list-row-avatar">
      <span class="ds-avatar" aria-hidden="true"><span>MR</span></span>
    </span>
    <span class="ds-list-row-main">
      <span class="ds-list-row-title">
        <span class="ds-list-row-text">Maya Reyes</span>
        <button type="button" class="ds-list-row-glyph" aria-label="Monthly" data-ds-tip="tip-monthly-1" data-ds-tip-press="open">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">…</svg>
        </button>
        <span id="tip-monthly-1" class="ds-tip" popover="manual" role="tooltip" aria-hidden="true">Monthly</span>
      </span>
      <span class="ds-list-row-note">Card</span>
    </span>
    <span class="ds-list-row-date">Dec 4</span>
    <span class="ds-list-row-amount">$1,250.00</span>
  </li>
  <li class="ds-list-row">
    <span class="ds-list-row-avatar">…</span>
    <span class="ds-list-row-main">
      <span class="ds-list-row-title"><span class="ds-list-row-text">Anonymous</span></span>
    </span>
    <span class="ds-list-row-date">—</span>
    <span class="ds-list-row-amount">—</span>
  </li>
</ul>
```

- `ds-list-rows`: the `<ul>`, named by its `aria-label`; a four-column grid (avatar, the title's column as wide as the longest title or note, date, amount), 16px between columns, starting at the start edge, so an amount stays near its title on a wide page. It sets no margin. Make a heading over the rows 18px, so it leads the names under it.
- `ds-list-row`: one `<li>`, a subgrid across all four columns, so every row's avatar, date and amount line up with every other's; at least 48px high, 8px above and below, its content centred on the block axis; the date and the amount are centred on the title and note together. Write all four parts in every row, the avatar's span empty when there is none.
- `ds-list-row-avatar`: the avatar's cell (a `ds-avatar`, `aria-hidden="true"` beside the visible title), centred in the row.
- `ds-list-row-main`: the title over the note.
- `ds-list-row-title`: the title, then the glyph, 6px apart, the glyph centred on the title's first line.
- `ds-list-row-text`: the title's text, `text-sm`, medium, always in its own element inside `ds-list-row-title`. It can shrink, and a word longer than the column breaks onto the next line rather than painting over the date and the amount.
- `ds-list-row-glyph`: an optional `<button type="button">` after the title, drawn at the size of the title's text in `--gray-11`, its lucide `<svg aria-hidden="true">` filling it. Its `aria-label` says what it means ("Monthly") and its `data-ds-tip` names its `ds-tip`, which repeats the label and is therefore `aria-hidden="true"`, with no `aria-describedby` on the button, as the `tooltip-css` note asks. Focus draws a 2px `--ring` outline 2px out; the target is `--ds-hit-target` square (24px, 44px on a coarse pointer), centred, without changing the drawn size. It only informs, so it carries `data-ds-tip-press="open"`: a press opens the tip, which is how a touch reader gets it.
- `ds-tip`: the glyph's `tooltip-css` tip, beside its button: a `<span>`, since a `<div>` is not allowed inside the title's `<span>`.
- `ds-list-row-note`: an optional second line, `text-xs` in `--gray-11`.
- `ds-list-row-date`: `text-xs` in `--gray-11`; `ds-list-row-amount`: `text-sm`, medium, like the title. Both right-aligned, tabular, never wrapping. A missing date or amount is "—", never a zero.
- Each fact is its own element; join nothing with "·" or any other character.

### Narrow

Under 44rem of viewport width the list is two columns: the avatar is not drawn, the title and note take the first, and the amount sits over the date in the second, both right-aligned.

## Accessibility

- A list named by its label, one item per row, read in order: title, note, date, amount.
- The glyph is a named button that only informs; its tip shows the name on hover, keyboard focus and a press.

## Theming

Reads only scale steps, `--ring`, `--radius` and `--ds-hit-target` from `variables`, so `data-theme`, `.dark` and `.light` recolor it. The spacing step, the type sizes and the weight Tailwind owns are declared on the list under `--ds-` names with the same values; the sizes are in rem, so the rows follow the reader's browser font size. They are `calc(… * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). A test holds the look equal to the React `ListRows` in light and dark, in the default and the example themes, at 1440px and 375px.
