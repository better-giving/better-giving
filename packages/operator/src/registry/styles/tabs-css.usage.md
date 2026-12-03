# tabs-css

Registry item `tabs-css` (files: `styles/tabs-css.css`; depends on `variables`). Plain CSS: no Tailwind, no React. The look of the `tabs` item for a page that has only `variables`: a row of tabs under a hairline, the selected one underlined, in two sizes, optionally sharing the row's width or scrolling sideways.

It draws the tab row only. The page owns the behavior (which tab is selected, which panel shows, the arrow keys): the markup is the WAI-ARIA tabs pattern, and the selected tab is `aria-selected="true"`.

## Markup contract

Import `styles/variables.css` and `styles/tabs-css.css`.

```html
<div class="ds-tablist" role="tablist" aria-label="Billing">
  <button type="button" role="tab" class="ds-tab" aria-selected="true" id="t-monthly" aria-controls="p-monthly">Monthly</button>
  <button type="button" role="tab" class="ds-tab" aria-selected="false" id="t-yearly" aria-controls="p-yearly" tabindex="-1">Yearly</button>
  <button type="button" role="tab" class="ds-tab" aria-selected="false" disabled>Custom</button>
</div>
<div role="tabpanel" id="p-monthly" aria-labelledby="t-monthly" tabindex="0">...</div>
```

- `ds-tablist`: the row, tabs 4px apart over a 1px `--hairline`. Name it with `aria-label` or `aria-labelledby`.
- `ds-tab`: a tab, 38px tall at 14px / 600, padded 8px 16px. A `button` or an `a`. The selected one (`aria-selected="true"`) is underlined 2px in `--primary` and inked `--accent-11`; the others are `--gray-11`, `--gray-12` hovered where the pointer can hover, and `--gray-3` filled while pressed. A disabled one is at opacity .6.
- `ds-tablist-sm` on the list: every tab 30px tall at 12px / 600, padded 6px 12px.
- `ds-tablist-stretch` on the list: the tabs share its width in equal columns, 8px inline padding, labels centered; a long label wraps and balances, never truncates, and the underline spans its column. Works with `ds-tablist-sm`.
- `ds-tabs-scroll`: a wrapper around the list, for a row that may be wider than its box. It scrolls sideways, with the `scroll-behavior` smooth only where the reader has not asked for reduced motion.

```html
<div class="ds-tabs-scroll">
  <div class="ds-tablist ds-tablist-sm" role="tablist" aria-label="Print">...</div>
</div>
```

`ds-tabs-scroll` and `ds-tablist-stretch` exclude each other; if both are on, scroll wins: the tabs hug their labels and the row scrolls.

## Scroll behavior

CSS keeps the row scrolling and fading; one small script keeps the selected tab in view. Define `show_tab` once, run the load block once, and call `on_select` each time the page selects a tab (after it sets `aria-selected`):

```js
// scrolls a tab into view inside its own row and nowhere else (scrollIntoView
// would also scroll the page and every scrolling ancestor). a row that fits is
// left alone. rects are physical and scrollLeft is signed under rtl, so one
// delta serves both directions
function show_tab(tab, how) {
  const row = tab.closest(".ds-tabs-scroll");
  if (!row || row.scrollWidth <= row.clientWidth) return;
  const r = row.getBoundingClientRect();
  const t = tab.getBoundingClientRect();
  const cs = getComputedStyle(row);
  const left = r.left + row.clientLeft;
  let delta = 0;
  if (how === "center") {
    delta = (t.left + t.right) / 2 - (left + row.clientWidth / 2);
  } else {
    // the fade's 28px, the row's scroll padding, is kept clear
    const lo = left + (parseFloat(cs.scrollPaddingLeft) || 0);
    const hi = left + row.clientWidth - (parseFloat(cs.scrollPaddingRight) || 0);
    if (t.left < lo) delta = t.left - lo;
    else if (t.right > hi) delta = t.right - hi;
  }
  if (delta) row.scrollTo({ left: row.scrollLeft + delta, behavior: how === "center" ? "instant" : "auto" });
}

// on load, once the fonts are in (the tabs widen as they land): the selected
// tab in the middle of its row, no animation
document.fonts.ready.then(() => {
  for (const tab of document.querySelectorAll('.ds-tabs-scroll [aria-selected="true"]'))
    show_tab(tab, "center");
});

// when the page selects a tab, after it sets aria-selected: the nearest edge,
// smooth where the reader allows
function on_select(tab) {
  show_tab(tab, "nearest");
}
```

- The fade is 28px wide on the side that has more tabs: at the start of the row only the end fades, in the middle both, at the end only the start (mirrored under `dir="rtl"`, where the start is the right). A row that fits has no fade. It is driven by the scroll position (a scroll-driven animation on two registered lengths), so it costs no script; where the browser has no `animation-timeline` there is no fade and the row still scrolls.
- `scroll-padding-inline` is the fade's 28px, so a tab that takes focus (End on the last one) stops clear of the faded edge instead of under it.
- A scroller shrinks to its box only if every grid or flex item above it can: give those items `min-inline-size: 0`, or the row widens them to its tabs and nothing scrolls.
- A thin scrollbar (`--ring` thumb on a `--gray-6` track) sits under the row where the pointer is fine; a coarse pointer has none.
- The wrapper is padded 4px and takes it back with negative margins, so a tab's ring is drawn whole and the row sits where an unscrolled one would. On a coarse pointer the padding grows to hold the larger hit area.

## Accessibility

- Roles, `aria-selected`, `aria-controls` and the roving tab stop are the page's: the selected tab is the one tab stop (`tabindex="-1"` on the others), the arrow keys move between tabs and skip a disabled one, Home and End jump, and each `tabpanel` is named by its tab.
- Every tab's hit area is `--ds-hit-target` tall and at least that wide, centered on the tab: 44px on a coarse pointer. The drawn size does not change.
- Focus on a tab shows the 2px `--ring` outline 2px out.
- Under forced colors the selected tab's underline is `Highlight` and the others' take `Canvas`, so the selection survives with the colors gone; the scroll fade is off, since there the mask would only cut the tabs out, with no fade to show.

## Theming

Reads only roles and scale steps from `variables`, so `data-theme`, `.dark` and `.light` recolor it: `--primary`, `--accent-11`, `--gray-3`, `--gray-11`, `--gray-12`, `--hairline`, `--ring`, `--gray-6` (the scrollbar track), `--radius` and `--border`, and `--ds-hit-target` for the hit area. The sizes are in rem, so the tabs follow the reader's browser font size. Each is `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). A test holds the look equal to the React `Tabs` in light and dark, in the default and the example themes, wide and at 375.
