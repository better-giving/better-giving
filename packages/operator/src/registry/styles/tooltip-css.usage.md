# tooltip-css

Registry item `tooltip-css` (files: `styles/tooltip-css.css`, `styles/tooltip-css.js`; depends on `variables`). Plain CSS and a short script: no Tailwind, no React, no Ark, no library. The look of the React `tooltip` item for a page that has only `variables`, on a native `popover`.

## Markup contract

Import `styles/variables.css` and `styles/tooltip-css.css`, and load the script once: `<script type="module" src="…/styles/tooltip-css.js"></script>`. A bundled app imports it in browser code only, such as `import("./styles/tooltip-css.js")` in an effect: it reads the document as it loads, so importing it on a server throws. If the app's `package.json` has `sideEffects`, list `**/tooltip-css.js` there, or the production build drops a plain `import` of it. A tip is a `popover="manual"` element with `ds-tip` and `role="tooltip"`, and its control names it:

```html
<!-- an icon-only control: its aria-label is its name, so the tip repeats nothing -->
<button type="button" class="ds-icon-bare" aria-label="Copy link" data-ds-tip="tip-copy">
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">…</svg>
</button>
<div id="tip-copy" class="ds-tip" popover="manual" role="tooltip" aria-hidden="true">Copy link</div>

<!-- a text control: the tip says more than the label, so it is the control's description -->
<button type="button" class="ds-btn ds-btn-secondary" aria-describedby="tip-refunds">Refunds</button>
<div id="tip-refunds" class="ds-tip" popover="manual" role="tooltip">Refunds take 3 days</div>

<script type="module" src="./styles/tooltip-css.js"></script>
```

- The control points at its tip by id: `aria-describedby="tip-id"` where the tip adds words to a visible name (the text control above), and `data-ds-tip="tip-id"` where the control's `aria-label` already is the tip's text (the icon-only control above). The tip of the second is `aria-hidden="true"`, and `aria-describedby` would still hand the browser its text as a description, which repeats the name, so that control carries `data-ds-tip` and no `aria-describedby`. Nothing is read twice.
- The tip is in the top layer (`popover`), so an ancestor that clips its overflow does not clip it and it needs no `z-index`. Put it next to its control or at the end of `<body>`; either way it is not clipped. Its text comes from where it sits in the page: at the end of `<body>` it takes the body's face and size.
- `popover="manual"` is required: the script opens and closes it, and the browser's own light dismiss would close it under the pointer. The tip holds text only, never a link, button or input: it is never focusable and takes no pointer (`pointer-events: none`), so it cannot trap the cursor or sit between two controls.
- One tip per control. Several controls may share a tip's id only if they mean the same words; the tip stands under whichever control last took the pointer or focus, and moves to another control hovered while it is open.

## Behavior

The script listens on the document, once, for every control with a tip:

- Opens on `mouseenter` and on keyboard focus of the control (`focus` while it matches `:focus-visible`), so a click does not open the tip of a control that acts. Focus a closing dialog hands back to its opener opens it once the keyboard has been used in the dialog.
- Closes on `mouseleave`, on `blur` and on Escape (anywhere on the page). Moving from one control to another closes the first tip; a tip both controls name stays open and moves to the control that opened it.
- In a dialog, Escape closes only the tip when focus or a press opened it; the next Escape closes the dialog. A tip opened only by hover leaves the key alone, so one Escape closes the tip and the dialog together. The script calls `preventDefault()` on the key it uses, so a key handler of your own on the dialog has to check `event.defaultPrevented` first. With the React `tooltip` that key does not reach your handler.
- A press closes it: a click, a tap, or Enter or Space on the control. It stays shut until the pointer or focus leaves the control and comes back. A tap on a touch screen therefore acts and shows no tip; there the control's visible text or `aria-label` has to carry its meaning alone. A control that only informs opts out of this, below.
- Closes when its control is removed from the page, disabled, or hidden (`hidden`, `display: none`) while the tip is open.
- The script writes the tip's anchor name onto the control's `anchor-name`, after any anchor name the control already has, which it keeps.
- Placed under the control, centred on it, kept 8px from the viewport's left and right edges, and flipped above it where there is no room below. An open tip follows its control through a scroll or a resize.
- A control with no `ds-tip` named by its `aria-describedby` or `data-ds-tip` is left alone.

### A control that only informs

Where a press does nothing else (a help glyph, a chart's bar), a touch reader has no way to the tip but the press. Add `data-ds-tip-press="open"` to that control:

```html
<button type="button" class="ds-icon-bare" aria-label="About refunds" aria-describedby="tip-refund-days" data-ds-tip-press="open">
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">…</svg>
</button>
<div id="tip-refund-days" class="ds-tip" popover="manual" role="tooltip">Refunds take 3 days</div>
```

- A press (a tap, a click, Enter or Space) opens the tip. If hover or keyboard focus opened it already, the first press keeps it open.
- The next press closes it, and so does a press anywhere else on the page.
- Hover, focus, `mouseleave`, `blur` and Escape work as above.
- The control is a real `<button type="button">`, so the keyboard reaches it and Enter and Space press it. Never add the attribute to a control that acts (a link, or a button that opens, saves or copies something): its tip would stay open over the result.

### Placement

Placement uses CSS anchor positioning (`position-area`, `position-try-fallbacks`) where the browser has it. Where it does not, the script reads the control's box (`getBoundingClientRect`) and places the tip itself with the same gap, the same flip and the same edge; the arrow is aimed the same way in both. One more thing differs: without anchor positioning, the tip closes once a scroll takes its control out of sight, out of the viewport or out of a box that clips it (the React tip closes on any scroll).

## Look

- `ds-tip` is the React tip's shell: the `--popover` fill, `--gray-12` text, a 1px `--hairline` edge, `--shadow-floating`, the `--radius-card` corner and 16px inside. The width is the text's, up to the viewport less 8px each side; set `max-inline-size` on a tip, with the type size, for a narrower one, never a padding, fill or edge.
- The arrow: a 10px square turned 45°, centred on the tip's edge facing the control, its two outer sides drawn in the hairline over the tip's own edge, aimed at the control's middle and kept off the tip's corner. It flips to the bottom edge with the tip.
- The tip stands 9px from the control: the React tip's 4px gutter and the arrow's 5px half.
- Motion is the popup motion shared with the React tip: it fades and scales in from 0.95 over `--duration-fast`, easing out, from its own middle across (not from where the arrow points) and from the control's edge on the block axis, and leaves the same way. Under `prefers-reduced-motion` the speed ladder in `variables` makes it instant.
- A tip is never a second name: keep it a few words. A control that needs more than that wants a visible line of text.

## Accessibility

- An icon-only control keeps its `aria-label` as its name; the tip shows that name to sighted users on hover and keyboard focus and is hidden from assistive tech.
- A text control's tip is its description (`aria-describedby`), present whether or not the tip is open, as the React tip's hidden copy is.
- Escape closes the tip without moving focus. The tip never takes focus.
- Hit area, ring and target size are the control's own (`bare-icon-button-css`, `button-css`).

## Theming

Reads only roles and scale steps from `variables` (`--popover`, `--gray-12`, `--hairline`, `--shadow-floating`, `--radius-card`, the speeds), so `data-theme`, `.dark` and `.light` recolor it: the tip takes the theme of the element it sits in, and a tip at the end of `<body>` takes the page's, so put a tip inside a themed area when the control is in one. The spacing step and the easing Tailwind owns are declared on the class as `--ds-spacing` and `--ds-ease-out` with the same values. The sizes are in rem, so the tip follows the reader's browser font size; each is `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset, and an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). A test holds the look equal to the React `Tooltip` in light and dark, in the default and the example themes.
