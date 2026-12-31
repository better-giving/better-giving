# radio-css

Registry item `radio-css` (files: `styles/radio-css.css`; depends on `variables`). Plain CSS: no Tailwind. The look of the `radio` utility of `tokens`.

## Markup contract

Import `styles/variables.css` and `styles/radio-css.css`. The class goes on the wrapper, a `<label>` or a `<div>`, around the `<input type="radio">`:

```html
<fieldset>
  <legend>Plan</legend>
  <label class="ds-radio"><input type="radio" name="plan" value="free" checked> Free</label>
  <label class="ds-radio"><input type="radio" name="plan" value="team"> Team</label>
</fieldset>
```

- `ds-radio` is a flex row with an 8px gap. The input inside it is drawn as a 16px ring with a 10px dot; checked, the dot fills with `--primary`.
- `data-required="true"` on the wrapper adds a star after the text. The star has empty alt text, so it stays out of the radio's accessible name; mark the group required with `required` on its inputs.

## A group refused as a whole

No single radio is wrong, so set `aria-invalid="true"` on every radio and put `ds-check-group` on the `<fieldset>`: each radio keeps its own edge. Say the error once, straight inside the `<fieldset>` under the last radio, and describe the `<fieldset>` by it. There its words turn red, since no radio is. The legend and the message are `field-css`'s (1.8.0 or later, for the red words), so add that item too:

```html
<fieldset class="ds-check-group" aria-describedby="plan-err">
  <legend class="ds-label">Plan</legend>
  <label class="ds-radio"><input type="radio" name="plan" value="free" aria-invalid="true"> Free</label>
  <label class="ds-radio"><input type="radio" name="plan" value="team" aria-invalid="true"> Team</label>
  <p class="ds-field-err" id="plan-err">required</p>
</fieldset>
```

Leave 8px between the legend and the first choice. If picking a choice clears the error, take `aria-invalid` and the message's id off, but keep the line's height with `visibility: hidden` until the form is sent. Otherwise what follows jumps up under the pointer, and a press on the send button can miss it.

## States

Hover darkens the edge, except on a disabled radio or one with the invalid edge. Disabled takes the `--gray-3` fill and a `--hairline` edge, and a checked dot mutes to gray-11, as the checkbox does. `aria-invalid="true"` on the input takes the `--destructive` edge, except inside `ds-check-group`. Under forced colors (Windows High Contrast) the dot is drawn in the system ink, `CanvasText`. Focus-visible shows a 2px outline in `--ring`, for keyboard focus only.

## Accessibility

- The input is native, so arrow keys move within a group that shares `name`.
- Group radios in a `<fieldset>` with a `<legend>`.
- The wrapper label names each input.

## Theming

Reads roles from `variables`, so `data-theme`, `.dark` and `.light` recolor it. The spacing step Tailwind owns is declared on the class as `--ds-spacing` with the same value. It is in rem, so the radio and its dot follow the reader's browser font size. Each of those rem sizes is declared as `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root and gets this size back (see the `variables` note).
