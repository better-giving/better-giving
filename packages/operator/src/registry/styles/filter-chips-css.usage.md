# filter-chips-css

Registry item `filter-chips-css` (files: `styles/filter-chips-css.css`; depends on `variables`, `bare-icon-button-css` and `text-button-css`). Plain CSS: no Tailwind. The look of the React `filter-chips` item.

## Markup contract

Import `styles/variables.css`, `styles/bare-icon-button-css.css`, `styles/text-button-css.css` and `styles/filter-chips-css.css`.

```html
<div class="ds-filter-chips" role="group" aria-label="Active filters">
  <span class="ds-filter-chip">
    <span><span class="ds-filter-chip-pre">Status: </span>Awaiting payment</span>
    <button type="button" class="ds-icon-bare ds-icon-bare-xs" data-chip-remove aria-label="Remove filter: Awaiting payment"><svg aria-hidden="true">…x…</svg></button>
  </span>
  <span class="ds-filter-chip">
    <span>Failed</span>
    <button type="button" class="ds-icon-bare ds-icon-bare-xs" data-chip-remove aria-label="Remove filter: Failed"><svg aria-hidden="true">…x…</svg></button>
  </span>
  <button type="button" class="ds-text-btn ds-text-btn-primary ds-text-btn-sm" data-clear>Clear filters</button>
</div>
```

- `ds-filter-chips`: the row, `role="group"` with an `aria-label`. It wraps, 8px apart, its items centred on the line. The root carries no margin. Leave the whole row out while every filter is on its default.
- `ds-filter-chip`: a chip, at least 28px tall, a 1px `--hairline` edge on `--gray-3`, the 6px control corner, 12px of padding at the start and 8px at the end, its text and × 8px apart, 14px at weight 500 in gray-12. A value wider than the row wraps inside the chip, the × beside its first line, so the whole value stays readable and the × on screen. Its first child holds the text, so the prefix and the label stay together.
- `ds-filter-chip-pre`: `"Status: "`, on the first chip of each group, at weight 400 in gray-11. Keep the space inside it.
- The ×: `ds-icon-bare ds-icon-bare-xs` from `bare-icon-button-css`, a 12px `x` glyph in a `--ds-hit-target` hit area, named `"Remove filter: {name}"`. It gets no tooltip.
- Clear filters, last: `ds-text-btn ds-text-btn-primary ds-text-btn-sm` from `text-button-css`.

The chip rules (which values get a chip, the All chip, 4 values or more as one `"{n} selected"` chip) are the `filter-params` helper's; see the `filter-chips` note.

## Focus

The page moves focus, as the React item does. After a ×, once the new chips are in the page, focus the `[data-chip-remove]` at the removed chip's index, else `[data-clear]`, else the filter control on screen. Clear filters focuses the filter control before it clears.

## Accessibility

The row is a named group, so a screen reader announces "Active filters" on entering it. Each × names its value.

## Theming

Reads roles from `variables` (`--gray-3`, `--gray-11`, `--gray-12`, `--hairline`, `--radius`), so `data-theme`, `.dark` and `.light` recolor it. The spacing step, type size and weights Tailwind owns are declared on `ds-filter-chips` and `ds-filter-chip` as `--ds-*` with the same values. The spacing step and type size are in rem, so the chips follow the reader's browser font size. Each of those rem sizes is declared as `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root and gets this size back (see the `variables` note).
