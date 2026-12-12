# avatar-trigger-css

Registry item `avatar-trigger-css` (files: `styles/avatar-trigger-css.css`; depends on `variables`, `text-button-css`, `avatar-css` and `payment-logos`). Plain CSS: no Tailwind, no React, no script. A link-coloured text button followed by a stack of small logo avatars and a count: "Choose other payment methods" with the marks of the methods behind it. `text-button-css` draws the button, `avatar-css` the discs, `payment-logos` the marks.

## Markup contract

Import `styles/variables.css`, `styles/text-button-css.css`, `styles/avatar-css.css` and `styles/avatar-trigger-css.css`:

```html
<button type="button" class="ds-text-btn ds-text-btn-primary ds-text-btn-sm ds-avatar-trigger" aria-haspopup="dialog" aria-expanded="false" aria-controls="pay-sheet">
  <span class="ds-avatar-trigger-text">Choose other payment methods</span>
  <span class="ds-avatar-group" aria-hidden="true">
    <span class="ds-avatar ds-avatar-xs">
      <svg viewBox="0 0 73 73" fill="currentColor">…apple.svg's path…</svg>
    </span>
    <span class="ds-avatar ds-avatar-xs"><img class="ds-avatar-img" src="./styles/payment-logos/google.svg" alt=""></span>
    <span class="ds-avatar ds-avatar-xs"><img class="ds-avatar-img" src="./styles/payment-logos/paypal.svg" alt=""></span>
    <span class="ds-avatar ds-avatar-xs ds-avatar-more">+6</span>
  </span>
</button>
```

- The button carries `ds-text-btn ds-text-btn-primary ds-text-btn-sm` from `text-button-css` (the `--link` ink, 14px with line height 1.43, weight 600, the hover and press inks, the ring, the 1px press nudge, and the off and busy states) and `ds-avatar-trigger`, which lays out the words and the stack. Everything the button says is in its words: the stack adds nothing to its name.
- `ds-avatar-trigger-text` holds the words, on one line while they fit. Where they do not (a narrow card, a large browser font size, longer copy) they wrap, balanced, inside the card rather than run under its edge; the stack keeps its size and goes to its own line.
- The stack is an `avatar-css` group, `ds-avatar-group`, with `aria-hidden="true"`: decorative, the marks repeat what the sheet behind the button lists. Each disc is `ds-avatar ds-avatar-xs` (the logo tile: `--gray-1`, no hairline, the 1.5px ring between discs), which this stylesheet grows to 20px, each 6px over the one before (the first none), on a `--gray-3` ring.
- A disc's mark is 11px tall in its middle, its width from its view box: an `<img class="ds-avatar-img" alt="">` from `payment-logos`, or an inlined `<svg>`. Inline the Apple mark (paste `apple.svg`'s markup): it fills with `currentColor`, and the disc sets `--gray-12`, so it reads on light and dark; as an `<img>` it draws black, which does not read in dark.
- `ds-avatar-more` is the last disc, the count of methods not shown ("+6"): `--gray-11` at 10px and weight 600 on `--gray-4`.
- As the trigger of a `bottom-sheet-css` sheet: `aria-haspopup="dialog"`, `aria-expanded` and `aria-controls` naming the sheet, as that note says. The page decides which marks to show and the count.

## Look

- At least 44px tall, the words and the stack centred on one row, the stack 10px after the words. Its hit area is its own box, 44px tall or more, so it needs no grown area.
- Wide (its query container's content box 400px or wider): as wide as its content, at the start of its line.
- Narrow (under 400px, `(width < 25rem)`): the full width of its container, the words and the stack centred together. The width is read from the nearest query container, never the viewport, so a narrow card on a wide screen takes the narrow layout. A container query measures that container's content box: its width less its border and padding. A 480px card is wide (430px inside a 1px border and the form's 24px padding); a 343px card, a 375 screen less its 16px sides, is narrow (309px inside a 1px border and 16px padding, 341px with no padding).
- Which container: inside a `bottom-sheet-css` card, the sheet's host (the card itself) is the nearest query container, so the trigger reads the card's width; give that card's body no `container-type` of its own, or the trigger reads the body and the sheet the card, and they switch at different card widths. A trigger in a card that is not a sheet host gets no container from this stylesheet: give the card `container-type: inline-size` (the page's own rule, or Tailwind's `@container`), or the trigger reads whatever query container is further out, and with none at all it stays wide.
- If the words and the stack do not fit on one line they wrap: the stack goes to a line of its own, 2px under the words, 10px apart inline, and each line is centred (narrow) or at the start (wide).
- Hover (a fine pointer) and press take `--link-hover`; the ring is the 2px `--ring` 2px outside its edge. The discs do not change.
- Under forced colors the discs' ring drops and `avatar-css` draws each disc's 1px `CanvasText` outline instead.

## Theming

Reads only roles and scale steps from `variables` (`--gray-1`, `--gray-3`, `--gray-4`, `--gray-11`, `--gray-12`, and through `text-button-css` `--link`, `--link-hover` and `--ring`), so `data-theme`, `.dark` and `.light` recolor it. The spacing step, the 10px type size and the weight Tailwind owns are declared on the parts as `--ds-spacing`, `--ds-text-2xs` and `--ds-font-weight-semibold` with the same values. The sizes are in rem, so the trigger follows the reader's browser font size; each is `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset, and an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). The 400px switch is `25rem` in a container query, which reads the root font size. A test holds the look in light and dark, in the default and the example themes.

The page still decides: the words, which marks the stack shows and in what order, the count, and what the press opens.
