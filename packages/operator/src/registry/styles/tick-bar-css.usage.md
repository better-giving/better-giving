# tick-bar-css

Registry item `tick-bar-css` (files: `styles/tick-bar-css.css`; depends on `variables`). Plain CSS: no Tailwind, no build step. The look of the `tick-bar` item for a page that has only `variables`.

## Markup contract

Import `styles/variables.css` and `styles/tick-bar-css.css`.

```html
<div class="ds-tick-bar">
  <p class="ds-tick-bar-text" aria-hidden="true">$18.80 of $50.00</p>
  <div class="ds-tick-bar-row">
    <div class="ds-tick-bar-ticks" role="progressbar" aria-label="Progress to the payout minimum"
         aria-valuemin="0" aria-valuemax="50" aria-valuenow="18.8" aria-valuetext="$18.80 of $50.00">
      <i class="ds-tick-bar-tick" data-on></i>
      <!-- … 19 ticks with data-on, then 31 without … -->
      <i class="ds-tick-bar-tick"></i>
    </div>
    <span class="ds-tick-bar-percent" aria-hidden="true">38%</span>
  </div>
</div>
```

- `ds-tick-bar`: the root, a grid with 6px between the figure and the row. It sets no margin.
- `ds-tick-bar-text`: the figure, `text-sm`, medium, tabular figures, in the inherited colour. The same words as `aria-valuetext`, and `aria-hidden="true"`, so the figure is read once, by the progressbar.
- `ds-tick-bar-row`: the ticks and the percent, 12px apart, centred on each other.
- `ds-tick-bar-ticks`: the `role="progressbar"`, taking the row's width, 20px high, its ticks 2px apart.
- `ds-tick-bar-tick`: one `<i>` per tick (50 in the React item's default), equal widths, 1px corners, `--gray-6`; with `data-on`, reached, `--accent-9`.
- `ds-tick-bar-percent`: the whole percent, `text-xs`, tabular, `--gray-11`, end-aligned in a box at least `4ch` wide. `aria-hidden="true"`. Leave it out for no percent.

The page computes what the React item computes (the `tick-bar` note has the rules): the ticks on are the value over the max times the tick count, rounded, and the percent the same over 100, but neither is full until the value reaches the max (49.99 of 50 is 49 ticks and 99%); a value of 0 or less, or a max of 0, is none. 18.80 of 50 over 50 ticks is 19 ticks on and "38%".

### States

- Not known: no `data-on`, no `aria-valuenow`, the percent "—".
- Reached or past: every tick `data-on`, "100%", `aria-valuenow` held at the max.

## Accessibility

- The ticks are one progressbar, named by `aria-label`, with `aria-valuemin="0"`, `aria-valuemax`, `aria-valuenow` (between 0 and the max; absent when not known) and `aria-valuetext` set to the figure the page shows.
- The drawn figure and the percent are `aria-hidden`: the valuetext already says them, so the figure is read once.
- Under forced colours the ticks reached repaint in `Highlight` and the rest in `GrayText`.
- No warning or success tone, short of the target or past it.

## Theming

Reads only scale steps from `variables`, so `data-theme`, `.dark` and `.light` recolor it. The spacing step, the type sizes and the weight Tailwind owns are declared on the classes under `--ds-` names with the same values; the sizes are in rem, so they follow the reader's browser font size. They are `calc(… * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). A test holds the look equal to the React `TickBar` in light and dark, in the default and the example themes, and under forced colours.
