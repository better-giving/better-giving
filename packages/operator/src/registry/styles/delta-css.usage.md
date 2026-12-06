# delta-css

Registry item `delta-css` (files: `styles/delta-css.css`; depends on `variables`). Plain CSS: no Tailwind, no build step. The look of the `delta` item for a page that has only `variables`.

## Markup contract

Import `styles/variables.css` and `styles/delta-css.css`.

```html
<span class="ds-delta" data-tone="neutral">
  <svg class="ds-delta-arrow" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 7-7 7 7"/><path d="M12 19V5"/></svg>
  <span class="ds-delta-hidden">Up</span>
  <span>12%</span>
  <span>vs Nov</span>
</span>

<span class="ds-delta" data-tone="flagged">
  <svg class="ds-delta-arrow" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg>
  <span class="ds-delta-hidden">Down</span>
  <span>40%</span>
  <span>vs Nov</span>
</span>

<span class="ds-delta" data-tone="was"><span>was</span><span>2</span></span>
```

- `ds-delta`: the root, an inline flex row with 4px gaps, `text-sm`, tabular figures, never wrapping, `--accent-11`. It sets no margin.
- `data-tone` on the root: `neutral` or `good` (both `--accent-11`), `flagged` (`--warning-11`, semibold, always the down arrow) or `was` (`--gray-11`, the small form with no arrow).
- `ds-delta-arrow`: lucide's `arrow-up` or `arrow-down` `<svg>`, 1em square, `aria-hidden="true"`.
- `ds-delta-hidden`: "Up" or "Down", for assistive technology only, right before the value.
- Then one `<span>` for the value and, when there is a baseline, one for it: "vs Nov", or the baseline alone ("11 new" is `<span>11</span><span>new</span>`). The base form is `<span>was</span><span>2</span>`.

Each fact is its own element. Write no joining character ("·", "/", "|") between them; the gap spaces them.

## Accessibility

- The arrow is `aria-hidden`; the hidden word says the direction, so it never rests on the arrow or the hue.
- No success hue for a rise: `good` draws as `neutral`.

## Theming

Reads only scale steps from `variables`, so `data-theme`, `.dark` and `.light` recolor it. The spacing step, the type size and the weight Tailwind owns are declared on the classes under `--ds-` names with the same values; the sizes are in rem, so they follow the reader's browser font size. They are `calc(… * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). A test holds the look equal to the React `Delta` in light and dark, in the default and the example themes.
