# input-group-css

Registry item `input-group-css` (files: `styles/input-group-css.css`; depends on `variables` and `field-css`, which supplies `.ds-field-err`). Plain CSS: no Tailwind. The look of the `input-group` item.

A named group of separate 56px inset-floating-label boxes in an 8px grid, for both `<input>` and `<select>`, with per-box errors underneath each invalid box.

## Markup contract

Import `styles/variables.css`, `styles/field-css.css`, then `styles/input-group-css.css`.

```html
<fieldset class="ds-input-group-fieldset">
  <legend class="ds-input-group-legend">Address on receipts</legend>
  <div class="ds-input-group">
    <div class="ds-group-item ds-group-span-2">
      <div class="ds-float-box">
        <input id="street" class="ds-float-input" placeholder=" " autocomplete="address-line1" />
        <label for="street" class="ds-float-label">Street</label>
      </div>
      <p class="ds-field-err"></p>
    </div>
    <div class="ds-group-item ds-group-span-2">
      <div class="ds-float-box">
        <input id="line2" class="ds-float-input" placeholder=" " autocomplete="address-line2" />
        <label for="line2" data-required="false" class="ds-float-label">Suite, floor or unit</label>
      </div>
      <p class="ds-field-err"></p>
    </div>
    <div class="ds-group-item">
      <div class="ds-float-box">
        <input
          id="city"
          class="ds-float-input"
          placeholder=" "
          aria-invalid="true"
          aria-describedby="city-err"
          aria-errormessage="city-err"
        />
        <label for="city" class="ds-float-label">City</label>
      </div>
      <p id="city-err" class="ds-field-err">required</p>
    </div>
    <div class="ds-group-item">
      <div class="ds-float-box">
        <select id="country" class="ds-float-select">
          <option value=""></option>
          <option value="US" selected>United States</option>
          <option value="GB">United Kingdom</option>
        </select>
        <label for="country" class="ds-float-label">Country</label>
        <svg class="ds-float-chevron" aria-hidden="true"><!-- 20px chevron-down --></svg>
      </div>
      <p class="ds-field-err"></p>
    </div>
  </div>
</fieldset>

<!-- 2-column pair: stays 2 columns at 375px, stacks only below 20rem (320px) -->
<fieldset class="ds-input-group-fieldset">
  <legend class="ds-input-group-legend">Your name</legend>
  <div class="ds-input-group ds-input-group-pair">
    <div class="ds-group-item">
      <div class="ds-float-box">
        <input id="first" class="ds-float-input" placeholder=" " />
        <label for="first" class="ds-float-label">First name</label>
      </div>
      <p class="ds-field-err"></p>
    </div>
    <div class="ds-group-item">
      <div class="ds-float-box">
        <input id="last" class="ds-float-input" placeholder=" " />
        <label for="last" class="ds-float-label">Last name</label>
      </div>
      <p class="ds-field-err"></p>
    </div>
  </div>
</fieldset>
```

- `ds-input-group-fieldset`: the `<fieldset>` root; keeps `display: block` and `container-type: inline-size` so the `<legend>` margin holds (browsers ignore flex `gap` after `<legend>`).
- `ds-input-group-legend`: the `<legend>`, 14px/20px at 500 in `--gray-12`, 4px above the grid.
- `ds-input-group`: the 8px grid with `align-items: start`; 1 column below `36rem` (576px), 2 columns from `36rem` up.
- `ds-input-group-pair`: 2-column pair grid; stays 2 columns from `20rem` (320px) up, stacking only below `20rem`.
- `ds-group-item`: flex column (`gap: 4px; min-inline-size: 0`) holding one `ds-float-box` and its per-box `ds-field-err` (whose top margin is reset to 0 here). Works inside a group or standalone.
- `ds-group-span-2`: spans both columns from `36rem` up inside `ds-input-group`.
- `ds-float-box`: the 56px rounded control wrapper on `--surface` with a 1px `--input` edge. Handles hover (`--input-hover` under `(hover: hover) and (pointer: fine)`), focus ring (2px `--ring`, 2px offset on `:focus-visible`), invalid (`--destructive` edge on `[aria-invalid="true"]` or `:user-invalid:not([data-manual-invalid])`), disabled (`--gray-3` fill, inert) and read-only (`--gray-3` fill, focusable and selectable).
- `ds-float-input`: the full-box `<input>` inside `ds-float-box`. Always give it `placeholder=" "` so the CSS `:placeholder-shown` selector can detect empty vs filled without visible placeholder text.
- `ds-float-select`: the full-box native `<select>` inside `ds-float-box`, with `appearance: none` and 40px trailing inset for the chevron. Include an empty `<option value=""></option>` when an unselected resting label is needed.
- `ds-float-label`: the inset `<label for>`, resting at 14px/20px (17px from top) and floating to 12px/16px (7px from top) when filled, focused or autofilled, at weight 400 in both states. Set `data-required="true"` for `*` or `data-required="false"` for `(optional)` at `1em` (never below 12px).
- `ds-float-chevron`: the trailing 20px chevron icon on a `<select>` box (`pointer-events: none`, 12px from the inline end, vertically centered).
- On a coarse pointer (`@media (pointer: coarse)`), `ds-float-input` and `ds-float-select` step up to `max(16px, var(--ds-rem, 1rem))` on a 20px line so touch browsers do not zoom on focus while keeping the 56px height.

## Accessibility

- Pair every `ds-float-label` with its control via `for`/`id`, and mark the `ds-float-chevron` icon `aria-hidden="true"`.
- Link per-box `ds-field-err` messages with `aria-describedby` and `aria-errormessage` only when an error is shown, and set `aria-invalid="true"` on the invalid control.
- Use `aria-required="true"` rather than native `required` when running custom form validation; the `::after` markers carry empty alt text (`" *" / ""`, `" (optional)" / ""`) so they stay out of the accessible name.

## Theming

Reads roles from `variables` and `field-css`, so `data-theme`, `.dark` and `.light` recolor it. The spacing step, the type ladder, the font weights and the easing curve are declared as `--ds-*` with the same values Tailwind holds, and a test verifies them equal; every size is in rem, so it follows the reader's browser font size, each as `calc(N * var(--ds-rem, 1rem))` (see the `variables` note). A test holds the computed look and layout equal to the React `input-group` in light and dark, in the default and example themes, at 1440 and 375.
