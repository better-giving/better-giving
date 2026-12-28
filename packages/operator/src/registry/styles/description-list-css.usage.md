# description-list-css

Registry item `description-list-css` (files: `styles/description-list-css.css`; depends on `variables` and `field-css`). Plain CSS: no Tailwind. `field-css` is there for its hidden-text class. The look of the React `description-list` item.

## Markup contract

Import `styles/variables.css`, `styles/field-css.css` (for `ds-sr-only`) and `styles/description-list-css.css`. For the actions, use the `bare-icon-button-css` item (an icon action) or the `text-button-css` item (a text action) and import its stylesheet.

```html
<dl class="ds-dl">
  <div class="ds-dl-row">
    <dt class="ds-dl-term">Expected payout</dt>
    <dd class="ds-dl-value"><span class="ds-dl-text">Friday 20 Nov 2026</span></dd>
  </div>
  <div class="ds-dl-row">
    <dt class="ds-dl-term">Reference</dt>
    <dd class="ds-dl-value">
      <span class="ds-dl-text ds-dl-mono">po_01JD4N7Q2XK8M5T3VWB9ERZGHC</span>
      <span class="ds-dl-action">
        <button type="button" class="ds-icon-bare ds-icon-bare-sm" aria-label="Copy payout reference"><svg aria-hidden="true">…copy…</svg></button>
      </span>
    </dd>
  </div>
  <div class="ds-dl-row">
    <dt class="ds-dl-term">Payout account</dt>
    <dd class="ds-dl-value">
      <span class="ds-dl-text">Chase Business Checking ending 0421</span>
      <span class="ds-dl-action">
        <button type="button" class="ds-text-btn ds-text-btn-primary">Edit<span class="ds-sr-only"> payout account</span></button>
      </span>
    </dd>
  </div>
  <div class="ds-dl-row">
    <dt class="ds-dl-term">Tax receipt number</dt>
    <dd class="ds-dl-value"><span class="ds-dl-text ds-dl-empty">Not set</span></dd>
  </div>
</dl>
```

Use a real `<dl>`; each row is a `div` holding one `dt` and one `dd`.

- `ds-dl`: the list: 14px on 20px, no margin. From 40rem it owns two columns, 16px apart, and its rows sit 8px apart. The terms' column is as wide as the longest term and at most half the list, where a longer term wraps, so every value starts on one line. Under 40rem the pairs stack, 16px apart. Two lists on a page each fit their own longest term, so rows that must line up belong in one `dl`.
- `ds-dl-row`: a direct child of `ds-dl`, holding one pair and no line or padding of its own. From 40rem the term is beside its value; under it the term is over the value, 4px apart. Stacked, a term is closer to its value than to the next pair; side by side, the two columns line up and each term starts its row. `align-content: start`, so a row beside a taller neighbour keeps its term and value at the top.
- `ds-dl-term`: the term, gray-11 at weight 500.
- `ds-dl-value`: the `dd`, gray-12: its text, then its action, 12px apart.
- `ds-dl-text`: the value's text, as wide as it needs, so its action follows it. A value that wraps wraps inside its column, and a long unbroken string breaks. Add `ds-dl-mono` for the mono face (an id, a key) or `ds-dl-empty` for an empty value, which reads `Not set` in gray-11, never blank.
- `ds-dl-action`: a trailing action (copy, Edit, Add) 12px after the value, one line tall so it adds no height and stays on the value's first line when the value wraps. Its press area reaches past the row. On a touch screen from 40rem, a `ds-dl` without `ds-dl-cols` sets `--ds-hit-target` to 28px, the distance between two one-line rows, so the areas of two actions in neighboring rows meet and never overlap. Every other touch layout keeps the 44px, and a mouse gets 24px everywhere. An icon-only action is `ds-icon-bare ds-icon-bare-sm` named for its row with `aria-label`; a text action is `ds-text-btn ds-text-btn-primary` with a visually hidden suffix (`ds-sr-only`, from `field-css`) so a screen reader hears which row it edits. `Add` takes the place of `Edit` on an empty value.
- `ds-dl-cols`: on the `<dl>` beside `ds-dl`: two columns from 48rem and one below, the term over the value, 16px between rows and 40px between columns. Use it in a wide card, and the default layout in a sheet.

## Accessibility

A real description list: `dt` and `dd` pairs are exposed as terms and definitions. Name the actions for their rows.

## Theming

Reads roles from `variables` (`--gray-11`, `--gray-12`, `--font-mono`), so `data-theme`, `.dark` and `.light` recolor it. The spacing step, type size and weight Tailwind owns are declared on `ds-dl` as `--ds-*` with the same values. The spacing step and type size are in rem, so the list follows the reader's browser font size. Each of those rem sizes is declared as `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root and gets this size back (see the `variables` note). The breakpoints stay in rem: in a media query rem is the browser's default font size, so a host's root size does not move them.
