# description-list-css

Registry item `description-list-css` (files: `styles/description-list-css.css`; depends on `variables` and `field-css`). Plain CSS: no Tailwind. `field-css` is there for its hidden-text class. The look of the React `description-list` item.

## Markup contract

Import `styles/variables.css`, `styles/field-css.css` (for `ds-sr-only`) and `styles/description-list-css.css`. For the actions, use the `bare-icon-button-css` item (an icon action) or the `text-button-css` item (a text action) and import its stylesheet.

```html
<dl class="ds-dl">
  <div class="ds-dl-row">
    <dt class="ds-dl-term">Expected payout</dt>
    <dd class="ds-dl-value"><span class="ds-dl-text">Friday 22 Nov 2026</span></dd>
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

- `ds-dl`: the list: 14px on 20px, no margin.
- `ds-dl-row`: a row. From 40rem a 160px term column and the value, 24px apart; under it the term over the value, 4px apart. 12px of padding above and below each row and a `--hairline` rule between rows; the first has no rule or padding above, the last no padding below. `align-content: start`, so a row beside a taller neighbour keeps its term and value at the top. Rules separate the rows because values wrap and carry actions, so spacing alone cannot.
- `ds-dl-term`: the term, gray-11 at weight 500.
- `ds-dl-value`: the `dd`, gray-12: its text, then its action, 12px apart.
- `ds-dl-text`: the value's text, taking the rest of the row. A value that wraps wraps inside its column, and a long unbroken string breaks. Add `ds-dl-mono` for the mono face (an id, a key) or `ds-dl-empty` for an empty value, which reads `Not set` in gray-11, never blank.
- `ds-dl-action`: a trailing action (copy, Edit, Add), one line tall so it stays on the value's first line when the value wraps. An icon-only action is `ds-icon-bare ds-icon-bare-sm` named for its row with `aria-label`; a text action is `ds-text-btn ds-text-btn-primary` with a visually hidden suffix (`ds-sr-only`, from `field-css`) so a screen reader hears which row it edits. `Add` takes the place of `Edit` on an empty value.
- `ds-dl-cols`: on the `<dl>` beside `ds-dl`: two columns from 48rem and one below, the term over the value, no rules and no padding, 20px between rows and 40px between columns. Use it in a wide card, and the default layout in a sheet.

## Accessibility

A real description list: `dt` and `dd` pairs are exposed as terms and definitions. Name the actions for their rows.

## Theming

Reads roles from `variables` (`--gray-11`, `--gray-12`, `--hairline`, `--font-mono`), so `data-theme`, `.dark` and `.light` recolor it. The spacing step, type size and weight Tailwind owns are declared on `ds-dl` as `--ds-*` with the same values. The spacing step and type size are in rem, so the list follows the reader's browser font size. Each of those rem sizes is declared as `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root and gets this size back (see the `variables` note). The breakpoints stay in rem: in a media query rem is the browser's default font size, so a host's root size does not move them.
