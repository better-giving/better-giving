# bottom-sheet-css

Registry item `bottom-sheet-css` (files: `styles/bottom-sheet-css.css`, `styles/bottom-sheet-css.js`; depends on `variables` and `bare-icon-button-css`). Plain CSS and a short script: no Tailwind, no React, no Ark, no library. A sheet that rises from the bottom edge of its container (a form's card), over a scrim that covers that container and nothing else on the page; `bare-icon-button-css` draws its close.

## Markup contract

Import `styles/variables.css`, `styles/bare-icon-button-css.css` and `styles/bottom-sheet-css.css`, and hand the script the host:

```html
<div class="form-card ds-bottom-sheet-host" id="pay">
  <div class="form-card-body">
    …
    <button type="button" class="pay-more" aria-haspopup="dialog" aria-expanded="false" aria-controls="pay-sheet">
      Choose other payment methods
    </button>
  </div>

  <div class="ds-bottom-sheet-layer" hidden>
    <div class="ds-bottom-sheet-scrim"></div>
    <div class="ds-bottom-sheet" id="pay-sheet" role="dialog" aria-modal="true" aria-labelledby="pay-sheet-title" tabindex="-1">
      <div class="ds-bottom-sheet-grabber" aria-hidden="true"></div>
      <div class="ds-bottom-sheet-head">
        <h2 class="ds-bottom-sheet-title" id="pay-sheet-title">Choose payment methods</h2>
        <button type="button" class="ds-icon-bare" aria-label="Close" data-ds-bottom-sheet-close>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <ul>…the sheet's body…</ul>
    </div>
  </div>
</div>

<script type="module">
  import { bottom_sheet } from "./styles/bottom-sheet-css.js";

  const host = document.querySelector("#pay");
  const sheet = bottom_sheet(host);
  const trigger = host.querySelector(".pay-more");
  trigger.addEventListener("click", () => sheet.open(trigger));
</script>
```

- `ds-bottom-sheet-host` goes on the container the sheet belongs to: the card. It has exactly two children: one element holding all its content, and the `ds-bottom-sheet-layer`. The host stacks the two in one grid cell, so its own layout (a card's body, header and footer) sits inside that one content element. Padding belongs on the content element (a card's body), not on the host, or the scrim stops short of the host's edge.
- The host clips the layer to its own corners: give the host its corner (`border-radius`) and the sheet's bottom corners take it. It is an inline-size query container (named `ds-bottom-sheet`), the nearest one for every part inside it (an `avatar-trigger-css` trigger in the card's body reads the host's width), so it needs a width from its parent (a column, a grid track, `inline-size: 100%`); a host in a box that shrinks to fit its content collapses to nothing.
- `ds-bottom-sheet-layer` ships with `hidden`: that is the closed state, and without the script or the stylesheet the sheet stays out of sight. The script removes it to open and sets it to close.
- `ds-bottom-sheet-scrim` and `ds-bottom-sheet` are the layer's two children, in that order. The sheet is `role="dialog"` with `aria-modal="true"`, named by its title through `aria-labelledby`. `tabindex="-1"` lets it hold focus when nothing inside it can; the script adds it if it is missing.
- `ds-bottom-sheet-grabber` is decorative (`aria-hidden="true"`): it marks the sheet and does not drag. Leave it out if the sheet should not show one.
- `ds-bottom-sheet-head` holds the `ds-bottom-sheet-title` heading (any level that fits the page's outline) and the close: a `ds-icon-bare` bare icon button, 20px, named by `aria-label`, carrying `data-ds-bottom-sheet-close`. Any other control that closes the sheet (a Done button, a row that picks and closes) carries `data-ds-bottom-sheet-close` too, or the page calls `close()`.
- Everything after the head is the sheet's body, as the page writes it: a list of rows, a short form. It sits in the sheet's own padding.
- The trigger: `aria-haspopup="dialog"`, `aria-expanded` (the script keeps it true while the sheet is open) and `aria-controls` naming the sheet. It may sit inside the host (it goes inert with the rest of the host's content while the sheet is open) or outside it.

## Behavior

`bottom_sheet(host)` (the script's one export) reads the layer and the sheet inside the host it is given, and returns `{ open, close }`. It looks nothing up in the document, so it works the same inside a custom element's shadow root: hand it the host element from the shadow root (`this.shadowRoot.querySelector(…)`). A second call on the same sheet markup (a remount, an effect React runs twice) returns the first call's `{ open, close }` and binds nothing more, so the layer never carries two sets of listeners. If the page replaces the layer inside the host, the next call binds the new one.

- `open(trigger)` shows the layer, makes every other child of the host `inert`, sets the trigger's `aria-expanded` to `true`, and moves focus into the sheet: to the element with `autofocus` in the sheet if there is one (put it on the chosen row to land there), else to the first control Tab can reach (the close), else to the sheet itself. If the host's bottom edge, where the sheet comes to rest, is below the viewport, the page scrolls to bring it into view; when the sheet is taller than the viewport, it scrolls instead so the control that took focus sits at the top of the view.
- While open, Tab and Shift+Tab go round the sheet's controls and do not leave it. The rest of the host is inert, so a pointer cannot reach it either; the page outside the host is not covered and stays usable.
- It closes on Escape (from anywhere in the sheet, unless a control inside handled the key and called `preventDefault()`, or an input method is composing text), on a press on the scrim, on a press on any `[data-ds-bottom-sheet-close]` control in the sheet that is not `aria-disabled="true"` or inside such an element (an off option row stays pressable, picks nothing and keeps the sheet open), and when the page calls `close()`.
- `close()` hides the layer, lifts the `inert` it set (a child the page made inert itself stays so), sets the trigger's `aria-expanded` to `false`, and returns focus to the trigger if it is still on the page. Opened with no trigger, or with one gone from the page by then, focus goes back to what had it when the sheet opened, if that is still on the page.
- `open` while open and `close` while closed do nothing.
- Not a native `<dialog>` with `showModal()`: the top layer would lift the sheet out of the host and dim the whole page, which is not this part's job. Use `sheet-css` or `dialog-css` for a sheet or dialog over the whole page.

## Look

- The scrim is `--overlay`, the scrim every dialog in the registry lays down, over the host and clipped to its corners.
- The sheet is the floating fill, `--popover`, with `--gray-12` text, `--shadow-floating`, and its top corners on the card corner (`--radius-card`, 12px); its bottom corners are the host's. It spans the host's full width and sits on the host's bottom edge. In light its top edge has no line: the dimmed host marks it. In dark the dimmed host and the sheet are too close to tell apart, so a 1px `--hairline` draws the edge. The sheet tells dark by the hairline itself, one under 60% in lightness, so it needs no class of its own and a nested theme or a shadow root gets it right. A browser without relative colors draws the line in light too.
- Inside: 8px above the grabber, 12px under the body, 24px at the sides; 16px at the sides when the host is narrower than 400px. That switch is a container query on the host, `(width < 25rem)`, never a viewport query, so a narrow card on a wide screen takes the narrow padding. A container query measures the host's content box: its width less its border and padding. A 480px card (the form's desktop column) is wide whether or not it has a border; a 343px card (a 375 screen less its 16px sides) is narrow.
- The grabber is a 36 by 4 pill in `--gray-7`, centred, 4px over the head.
- The head is a row: the title at 20px, line height 1.25, weight 600 in the display face, then the close at its end, 12px apart, the close's glyph centred on the title's first line; 8px above the head and 12px under it. A long title wraps and the close stays on its first line.
- The sheet's own focus ring (when it holds focus itself) is the 2px `--ring` drawn inside its edge; the close's ring is `bare-icon-button-css`'s.
- Height: the sheet is as tall as its content. In a host taller than the sheet (a form card with its steps and fields), the sheet sits on the host's bottom edge and the scrim fills the whole host, so the content above the sheet shows, dimmed. When the sheet is taller than the host's own content, the host grows to hold it; it never spills out of the host and never scrolls a box of its own. A host in a box of fixed height is the page's to let grow.
- Motion is the popup motion: the sheet rises from below the host's bottom edge and the scrim fades in, over `--duration-fast` easing out, and both leave the same way. Under `prefers-reduced-motion` the speed ladder in `variables` makes them instant.

## Accessibility

- The sheet is a modal dialog to assistive tech (`role="dialog"`, `aria-modal="true"`), named by its visible title. The rest of the host is `inert` while it is open, which takes it out of the accessibility tree and the tab order.
- Focus moves into the sheet on open, stays in it on Tab, and returns to the trigger on close.
- Escape, the scrim and the close all close it. The close is a bare icon button with a visible ring and a hit area grown to `--ds-hit-target` (24px, 44px on a coarse pointer).
- Under forced colors the sheet's top edge draws in the system's text colour, so it stays told from the host under it.

## Theming

Reads only roles and scale steps from `variables` (`--overlay`, `--popover`, `--gray-12`, `--gray-7`, `--hairline`, `--ring`, `--shadow-floating`, `--radius-card`, `--font-display`, the speeds), so `data-theme`, `.dark` and `.light` recolor it, and it takes the theme of the host it sits in. The spacing step, the type size, the line height, the weight, the easing and the modal layer's z-index Tailwind owns are declared on the parts as `--ds-spacing`, `--ds-text-xl`, `--ds-leading-tight`, `--ds-font-weight-semibold`, `--ds-ease-out` and `--ds-z-index-modal` with the same values. The sizes are in rem, so the sheet follows the reader's browser font size; each is `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset, and an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). The 400px switch is `25rem` in a container query, which reads the root font size. A test holds the look in light and dark, in the default and the example themes.

The page still decides: the sheet's body, the trigger and its words, which control has `autofocus`, and what a pick does before it closes the sheet.
