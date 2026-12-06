# split-bar-css

Registry item `split-bar-css` (files: `styles/split-bar-css.css`; depends on `variables`). Plain CSS: no Tailwind, no build step. The look of the `split-bar` item for a page that has only `variables`.

## Markup contract

Import `styles/variables.css` and `styles/split-bar-css.css`.

```html
<div class="ds-split-bar" role="group" aria-label="Where this month's gifts came from">
  <div class="ds-split-bar-track" aria-hidden="true">
    <i class="ds-split-bar-seg" data-tone="strong" style="--ds-split: 61.24"></i>
    <i class="ds-split-bar-seg" data-tone="soft" style="--ds-split: 28.76"></i>
    <i class="ds-split-bar-seg" data-tone="quiet" style="--ds-split: 10"></i>
  </div>
  <dl class="ds-split-bar-legend">
    <div class="ds-split-bar-item">
      <dt class="ds-split-bar-name"><i class="ds-split-bar-swatch" data-tone="strong" aria-hidden="true"></i>Card</dt>
      <dd class="ds-split-bar-figure">$612.40</dd>
    </div>
    <div class="ds-split-bar-item">
      <dt class="ds-split-bar-name"><i class="ds-split-bar-swatch" data-tone="soft" aria-hidden="true"></i>Bank transfer</dt>
      <dd class="ds-split-bar-figure">$287.60</dd>
    </div>
    <div class="ds-split-bar-item">
      <dt class="ds-split-bar-name"><i class="ds-split-bar-swatch" data-tone="quiet" aria-hidden="true"></i>Crypto</dt>
      <dd class="ds-split-bar-figure">$100.00</dd>
    </div>
  </dl>
</div>
```

- `ds-split-bar`: the root, a grid with 12px between the bar and the legend. It sets no margin. Give it `role="group"` and an `aria-label` naming the whole.
- `ds-split-bar-track`: the bar, 8px high, the segments 2px apart. `aria-hidden="true"`: the legend is the text. With `data-empty` it is one fully rounded `--gray-4` track, for no positive value at all.
- `ds-split-bar-seg`: one segment per positive value, fully rounded; its width is its share, from `--ds-split` set inline to its percent of the whole: its value over the sum of the positive values, times 100 (612.4 of 1,000 is `61.24`). A raw value would leave the bar short when the values sum under 1. Write no segment for a value of 0 or less.
- `ds-split-bar-legend`: the `<dl>`, its entries side by side 32px apart, wrapping 8px under each other.
- `ds-split-bar-item`: one entry per segment, zero values included, the name over the figure 2px apart.
- `ds-split-bar-name`: the `<dt>`, the swatch then the name, `text-xs` in `--gray-11`.
- `ds-split-bar-swatch`: an 8px round swatch in the segment's tone, `aria-hidden="true"`.
- `ds-split-bar-figure`: the `<dd>`, `text-sm`, medium, tabular figures, `--gray-12`, indented 14px to line up with the name's text. A missing figure is "—", never a zero.
- `data-tone` on a segment and its swatch: `strong` (`--accent-9`, also the look with no `data-tone`), `soft` (`--accent-5`) or `quiet` (`--gray-7`). The React item goes strong, soft, then quiet by index; write the same.

### States

- A zero segment: no `ds-split-bar-seg`, its `ds-split-bar-item` stays.
- Nothing to split: no segment and `data-empty` on the track; the legend stays whole.
- A missing figure: "—".

## Accessibility

- The group is named by its `aria-label`; the bar is `aria-hidden` and the legend carries every name and figure as text, each its own element.
- Under forced colours the segments and swatches repaint in `CanvasText` (strong), `Highlight` (soft) and `GrayText` (quiet); the empty track draws a 1px `GrayText` ring.

## Theming

Reads only scale steps from `variables`, so `data-theme`, `.dark` and `.light` recolor it. The spacing step, the type sizes and the weight Tailwind owns are declared on the classes under `--ds-` names with the same values; the sizes are in rem, so they follow the reader's browser font size. They are `calc(… * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). A test holds the look equal to the React `SplitBar` in light and dark, in the default and the example themes, and under forced colours.
