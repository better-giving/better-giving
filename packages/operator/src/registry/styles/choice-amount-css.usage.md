# choice-amount-css

Registry item `choice-amount-css` (files: `styles/choice-amount-css.css`, `styles/choice-amount-css.js`; depends on `variables`, `field-css` and `bare-icon-button-css`). Plain CSS and a short script: no Tailwind, no React, no library. A single-select row of native radio chips where one option expands in place into a currency amount input and an option can carry a bare info button beside its radio. Add `tooltip-css` (with `styles/tooltip-css.js`) when an option carries an info tip.

## Markup contract

Import `styles/variables.css`, `styles/field-css.css`, `styles/bare-icon-button-css.css` and `styles/choice-amount-css.css` (plus `styles/tooltip-css.css` and `styles/tooltip-css.js` when using an info tip), and hand the script the fieldset root:

```html
<fieldset class="ds-choice-amount" id="target-field">
  <legend class="ds-label">Target</legend>
  <div class="ds-choice-amount-row">
    <label class="ds-choice-amount-chip">
      <input type="radio" name="target_mode" value="none" checked>
      <span>None</span>
    </label>
    <div class="ds-choice-amount-pill">
      <label class="ds-choice-amount-option">
        <input type="radio" name="target_mode" value="auto">
        <span>Auto</span>
      </label>
      <button
        type="button"
        class="ds-icon-bare ds-icon-bare-xs-plus ds-choice-amount-tip"
        aria-label="About automatic target"
        aria-describedby="tip-auto"
        data-ds-tip-press="open"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>
      </button>
    </div>
    <div class="ds-choice-amount-expand">
      <label class="ds-choice-amount-face">
        <input type="radio" name="target_mode" value="fixed" aria-controls="target-amount">
        <span>Fixed</span>
      </label>
      <div class="ds-choice-amount-editor">
        <span class="ds-choice-amount-prefix" aria-hidden="true">$</span>
        <input
          type="text"
          id="target-amount"
          name="target_amount"
          class="ds-choice-amount-input"
          inputmode="decimal"
          autocomplete="off"
          aria-label="Amount in US dollars"
          disabled
        >
      </div>
    </div>
  </div>
  <p class="ds-field-err ds-choice-amount-err" id="target-err"></p>
</fieldset>
<div id="tip-auto" class="ds-tip" popover="manual" role="tooltip">
  Starts at $100 and doubles each time the target is reached.
</div>

<script type="module" src="./styles/tooltip-css.js"></script>
<script type="module">
  import { choice_amount } from "./styles/choice-amount-css.js";

  choice_amount(document.querySelector("#target-field"));
</script>
```

- `ds-choice-amount` is the single `<fieldset>` root. Its first child is a single `<legend class="ds-label">` from `field-css` (regular field label size and weight, 4px above the chip row, or flush when a `ds-field-hint` follows). Do not add a second visible heading or amount label.
- `ds-choice-amount-row` holds the chips in one wrapping flex row with 8px gaps.
- `ds-choice-amount-chip` is a plain native radio pill: `<label>` around `<input type="radio">` and `<span>`.
- `ds-choice-amount-pill` is a radio pill with a trailing info button. It holds two siblings: `ds-choice-amount-option` (`<label>` with the radio) and `ds-choice-amount-tip` (`<button type="button">` with `ds-icon-bare ds-icon-bare-xs-plus` and `data-ds-tip-press="open"` for `tooltip-css`). Never nest the button inside the `<label>`.
- `ds-choice-amount-expand` is the expanding option and sits last in `ds-choice-amount-row`. It holds two siblings: `ds-choice-amount-face` (`<label>` with the radio, pointing at the input with `aria-controls`) and `ds-choice-amount-editor` (holding the `aria-hidden="true"` `ds-choice-amount-prefix` and the native `ds-choice-amount-input`). Never nest the editable input inside the `<label>` or a `<button>`.
- `ds-choice-amount-err` is paired with `ds-field-err` directly inside `ds-choice-amount` for an amount error. When the expanding option is checked and `ds-choice-amount-input` carries `aria-invalid="true"`, the error sits 4px below the amount pill aligned to its inline-start edge (or across the full group width when long) in `--gray-12`, because the pill carries the `--destructive` edge. Switching away from the expanding option hides `ds-choice-amount-err` automatically.
- For a group or mode error (when no amount input is invalid), use a direct `<p class="ds-field-err">` inside `ds-choice-amount` referenced by `aria-describedby` on the `<fieldset>`: it renders in `--destructive-subtle-fg` across the full group width below the row.

## Behavior

`choice_amount(root)` returns a cleanup function that removes its listeners and observers, queries only inside `root`, and works in shadow roots and with multiple instances on one page (opt-in `tooltip-css.js` resolves tips on `document`, so info tooltips require light DOM). `sync_choice_amount(root)` re-syncs width, blur-wrap state, and error offset after controlled framework property updates (`value` or `checked`) that do not fire a radio `change` or toggle `disabled`.

- Call `choice_amount(root)` once per fieldset. In React, return it from `useEffect(() => { if (ref.current) return choice_amount(ref.current); }, [])`, and call `sync_choice_amount(ref.current)` in a post-render `useEffect(() => { if (ref.current) sync_choice_amount(ref.current); })` when controlled `value`, `checked`, or error props can change programmatically.
- Clicking or tapping the collapsed expanding chip selects it, enables the amount input, and moves focus into the input synchronously within the user action so typing starts immediately even during the 200ms expand animation.
- Clicking or tapping anywhere on the expanded pill (including `ds-choice-amount-prefix` and the 44px vertical hit area) focuses `ds-choice-amount-input` without disturbing caret placement inside the input.
- Clicking or tapping `ds-choice-amount-tip` opens the `tooltip-css` popover (`ds-tip`) without selecting its radio or clearing a typed amount draft.
- Switching away from the expanding option disables `ds-choice-amount-input` (excluding it from Tab order and form submission) while keeping its text intact so returning restores the unsaved draft.
- Typing early during the expand animation cancels the fade delay immediately so entered digits appear at full opacity.
- Native input selection, cursor arrows, and IME composition (`isComposing`) are left untouched.
- For long amounts that exceed the expanded pill width on a narrow row, the input scrolls horizontally while typing so the caret stays reachable. On blur (and on initial render, form `reset`, `pageshow` restore, or on resize and font load while blurred), if the value still overflows the pill, only the oversized editor wraps onto its own full-width row so all digits can be read without clipping. Currency formatting or masking belongs to the caller; in RTL layouts, set `dir="ltr"` on `ds-choice-amount-input` so decimal punctuation does not reorder while typing.
- Before `choice_amount(root)` runs during SSR, `--ds-choice-amount-expanded` defaults to `min(11rem, 100%)` until measured on hydration.
- Arrow-key navigation, initial render, hydration, form `reset`, and browser `pageshow` restore settle at once without animating or moving focus. Space and Enter on the expanding radio also settle without animating; `prefers-reduced-motion: reduce` skips the pointer animation too, while still moving focus into `ds-choice-amount-input`.

## Look

- Plain chips and the info chip match the 36px minimum pill face (14px bold on a 20px line, 16px horizontal padding on plain chips, 1px `--gray-7` edge on `--surface`, `--gray-12` ink), with 44px vertical hit targets that never overlap siblings. Hover (`--gray-3` fill, `--gray-8` edge) is gated to `@media (hover: hover) and (pointer: fine)`; press takes `--gray-4`. Checked takes `--primary` fill and edge with `--primary-fg` ink (`--primary-hover` on hover).
- Inside `ds-choice-amount-pill`, the 14px glyph sits 6px after the label and 12px from the pill's inner end edge inside a 26px × 44px anchor box centered on the pill so `ds-tip` clears the chip cleanly and its arrow aims at the glyph center. The button's hit area is 36px × 44px, extending only toward the trailing gap so it never overlaps the radio label or the next chip. Checked, the glyph switches to `--primary-fg` and its focus ring to `--primary-ring`.
- Pressing the collapsed expanding chip paints the filled `--primary` / `--primary-fg` active face immediately inside the same pill that will grow.
- Expanded, the pill stays anchored on its inline-start edge (preceding chips never shift) and grows into remaining row space up to `11rem` (176px at a 16px root) for normal amounts, or wider within the row when a long value needs room. It uses `--secondary` (`--accent-3`) fill, `--primary` (`--accent-9`) edge, 12px horizontal insets, 4px between prefix (`--gray-11`) and digits (`--gray-12`, 16px regular on a 24px line, `tabular-nums`), and a 2px `--ring` outline (2px offset) while the checked radio or input is focused.
- An invalid amount (`aria-invalid="true"`, or native `:user-invalid` unless `data-manual-invalid` opts out) switches the expanded pill to `--surface` fill and `--destructive` edge, colors `ds-choice-amount-err` in `--gray-12`, and aligns the error under the pill while keeping the 2px `--ring` focus outline. Mirror native constraint failures into `aria-invalid="true"` so assistive technology announces them.
- Pointer-triggered expand eases `inline-size` over `--duration-base` (200ms) with `--ds-ease-in-out` (label out in 75ms, editor in over 100ms); collapse eases over `--duration-fast` (150ms) with the same curve (editor out in 60ms, label back in 90ms), except when collapsing from a wrapped full-width row, which settles at once. Rapid switching retargets from the current state.

## Accessibility

- All choices are native `<input type="radio">` elements grouped by one `<fieldset>` and `<legend>`.
- Tab enters the fieldset in DOM order (visiting a checked radio or any preceding info button before a checked expanding radio). Arrow keys move and select across all radios with wrapping without trapping focus inside the amount input (arrowing onto the expanding option expands it while keeping focus on its visually hidden checked radio, whose `:focus-visible` draws the 2px `--ring` outline on the pill shell).
- Pressing Enter on any radio selects it without submitting the form; pressing Space or Enter on the expanding radio also moves focus into `ds-choice-amount-input`.
- Shift+Tab from `ds-choice-amount-input` returns to the checked expanding radio so Arrow keys can switch choices; forward Tab leaves the fieldset.
- `ds-choice-amount-input` carries its own accessible name (`aria-label`), `inputmode="decimal"`, and `aria-invalid="true"` with `aria-describedby` pointing to `ds-choice-amount-err` when invalid. `ds-choice-amount-prefix` is `aria-hidden="true"`.
- Under `@media (forced-colors: active)`, checked plain and info chips opt out and take `Highlight` and `HighlightText`; the expanded editor, prefix, input, focus ring, invalid border and info glyph remain legible in system colors.

## Theming

Reads only roles and scale steps from `variables` (`--surface`, `--gray-3`, `--gray-4`, `--gray-7`, `--gray-8`, `--gray-11`, `--gray-12`, `--hairline`, `--primary`, `--primary-hover`, `--primary-fg`, `--primary-ring`, `--secondary`, `--ring`, `--destructive`, `--destructive-subtle-fg`, `--ds-icon`, `--duration-fast`, `--duration-base`), so `data-theme`, `.dark` and `.light` recolor it. The spacing step, type sizes, weights and easings Tailwind owns are declared on `.ds-choice-amount` as `--ds-spacing`, `--ds-text-sm`, `--ds-text-sm-lh`, `--ds-text-base`, `--ds-text-base-lh`, `--ds-font-weight-normal`, `--ds-font-weight-bold`, `--ds-ease-out` and `--ds-ease-in-out` with the same values. The sizes are in rem, so the chips follow the reader's browser font size; each is `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset, and an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note).
