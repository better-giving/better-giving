# bare-icon-button-css

Registry item `bare-icon-button-css` (files: `styles/bare-icon-button-css.css`; depends on `variables`). Plain CSS: no Tailwind, no build step. The look of the `bare-icon-button` item for a page that has only `variables`.

## Markup contract

Import `styles/variables.css` and `styles/bare-icon-button-css.css`. A bare icon button is a `<button type="button">` with `ds-icon-bare`, an `aria-label`, and a lucide glyph as an `<svg aria-hidden="true">` child:

```html
<button type="button" class="ds-icon-bare" aria-label="Close">
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">…</svg>
</button>
<button type="button" class="ds-icon-bare ds-icon-bare-sm" aria-label="More actions for Spring clean-up fund"
        aria-haspopup="menu" aria-expanded="false">…</button>
<a href="/address" class="ds-icon-bare" aria-label="Edit address">…</a>
```

A control that opens a page is an `<a href>` with the same classes, as in the last line. It has no disabled, busy or done state: those are the button's.

- Sizes: the glyph size is the role `--ds-icon`, declared by `variables` on `:root` and every `[data-theme]` element: 20px, which bare `ds-icon-bare` reads. `ds-icon-bare-sm` sets `--ds-icon` to 16px on the button, `ds-icon-bare-xs-plus` to 14px, for a glyph beside 14px text, and `ds-icon-bare-xs` to 12px, for a control inside a small part such as a removable chip's x. The hit area is the same at every size. The glyph fills the button whatever size it sets. No fill, edge or padding.
- A parent reads `--ds-icon` too: a row held at the hit target less the glyph takes `calc(var(--ds-hit-target) - var(--ds-icon))`, not a hard-coded `1.25rem`; that recipe holds beside a default-size button only, since the size modifiers set their own value on the button and a parent of such a button reads its own `--ds-icon`, 20px unless set. Set `--ds-icon` on a container to resize every `ds-icon-bare` inside it that has no `-sm`, `-xs-plus` or `-xs`; the React `bare-icon-button` keeps its fixed sizes and ignores it. The value is `calc(N * var(--ds-rem, 1rem))` resolved where it is declared (the `variables` note's caveat for an embed applies).
- Copy each glyph's paths from lucide (`ellipsis`, `x`, `copy`, `pencil`, `star`, `check`, `funnel`, `loader-circle`, `panel-left`); never draw one by hand.

## States

- Rest `--gray-11`; hovered (where the pointer can hover) and pressed `--gray-12`; pressed also nudges 1px down.
- Held open, `aria-expanded="true"`: `--accent-11`, hovered too. Under forced colors, which drop the ink, a 2px `Highlight` outline 2px out marks it.
- Toggle on, `aria-pressed="true"`: `--accent-11`, and the glyph is filled with it.
- Active, `data-active="true"`: a setting off its default, such as a column filter with values applied. `--accent-11` and a filled glyph, hovered and pressed too. It is not `aria-pressed`: the button opens something rather than toggling, so say the state in `aria-label`. Held open without it stays hollow.
- `disabled`, or `aria-disabled="true"` on a button that must keep focus: opacity .6, `not-allowed`, no hover ink. Stop an `aria-disabled` button's click in script.
- In flight, `aria-busy="true"` (with `aria-disabled="true"`, so focus stays): swap the glyph for lucide's `loader-circle` as `<svg class="ds-icon-bare-spin" aria-hidden="true">`. The button takes no pointer; the glyph turns on `ds-spin` once a second, under `prefers-reduced-motion: reduce` too: no words beside it say that work is going on.
- Done, `data-done="true"`: swap the glyph for lucide's `check`; `--success-subtle-fg`, no pointer. Ignore the click in script while it shows, say the outcome in a `role="status"` region, and after 2000ms put the glyph back and `data-done="false"`.
- Focus shows a 2px `--ring` outline 2px outside, on the `--radius` corner.

## Accessibility

- The name is `aria-label`; the glyph is `aria-hidden="true"`.
- The name also shows as a tooltip on hover and on keyboard focus. This item ships none: use the `tooltip-css` item, which draws it on a `--popover` fill with a 1px `--hairline` edge, `--shadow-floating`, the `--radius-card` corner and a 16px inset, opened on `mouseenter` and keyboard focus, closed on `mouseleave`, `blur` and Escape, in the top layer so an ancestor's `overflow: hidden` does not clip it. This item does not bring `tooltip-css` in: add it, and load its `tooltip-css.js` on the page, or the tip never opens. Give the button `data-ds-tip="tip-id"` beside its `aria-label` and a `ds-tip` popover with the same words and `aria-hidden="true"` (its note carries the markup); not `aria-describedby`, which would read the name twice.
- Hit area: a `::after` `--ds-hit-target` square (24px, 44px on a coarse pointer; declared by `variables`), centred on the glyph, without changing its drawn size or the layout. The button is `position: relative` for it. Where two neighbours' areas meet, the later one takes the tap.

## Theming

Reads only roles and scale steps from `variables`, so `data-theme`, `.dark` and `.light` recolor it. The glyph sizes are in rem, so the button follows the reader's browser font size; each is `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset, and an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). The easing Tailwind owns is declared on the class as `--ds-ease-out` with the same value. A test holds the look equal to the React `BareIconButton` in light and dark, in the default and the example themes.
