# skeleton-css

Registry item `skeleton-css` (files: `styles/skeleton-css.css`; depends on `variables`). Plain CSS: no Tailwind, no build step. The look of the `skeleton` item for a page that has only `variables`.

## Markup contract

Import `styles/variables.css` and `styles/skeleton-css.css`.

```html
<div class="ds-skeleton" role="status" aria-busy="true" aria-label="Loading this month's figures">
  <span class="ds-skeleton-line" aria-hidden="true" style="--ds-chars: 12"></span>
  <span class="ds-skeleton-figure" aria-hidden="true" style="--ds-chars: 7"></span>
  <span class="ds-skeleton-block" aria-hidden="true" style="--ds-skeleton-h: 10rem"></span>
  <span class="ds-skeleton-block" aria-hidden="true" data-round style="--ds-skeleton-w: 2.5rem; --ds-skeleton-h: 2.5rem"></span>
  <span class="ds-skeleton-line" aria-hidden="true" data-tone="accent"></span>
</div>
```

- `ds-skeleton`: the container, `role="status"`, `aria-busy="true"` and an `aria-label` that says what is loading. It sets no layout and no margin: lay the shapes out as the content will be, with your own grid or flex.
- `ds-skeleton-line`: one line of the text around it, `--ds-chars` characters wide (8 when unset), 70% of the line height with 15% above and below, so it takes exactly one line.
- `ds-skeleton-figure`: one line of a big figure at the 36px size, `--ds-chars` characters of that size wide (8 when unset), 80% of its line with 10% above and below.
- `ds-skeleton-block`: any box, `--ds-skeleton-w` wide (100% when unset) and `--ds-skeleton-h` high (10rem when unset). `data-round` makes it a circle.
- Every shape: a block `<span>`, `aria-hidden="true"`, `--gray-3` with the control corner (`--radius`), never wider than its container. `data-tone="accent"` makes it `--accent-5`, for a shape on an accent card. The React item writes `data-tone="neutral"` on the others, which draws as no `data-tone`.
- Nothing moves: the file has no animation and no transition.
- Two lines straight after each other collapse their margins; stack them in a grid or flex column to keep one line each.

## Accessibility

- One status, named, busy; the shapes are hidden. Replace the whole container with the content when it lands.
- Under forced colours each shape draws a 1px `GrayText` outline inside its edge.

## Theming

Reads only scale steps and `--radius` from `variables`, so `data-theme`, `.dark` and `.light` recolor it. The figure's type size Tailwind owns is declared on the class as `--ds-text-4xl` with the same value; it is in rem, so the figure follows the reader's browser font size. It is `calc(2.25 * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). A test holds the look equal to the React `Skeleton` shapes in light and dark, in the default and the example themes, and under forced colours.
