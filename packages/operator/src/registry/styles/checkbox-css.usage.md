# checkbox-css

Registry item `checkbox-css` (files: `styles/checkbox-css.css`; depends on `variables`). Plain CSS: no Tailwind. The look of the `checkbox` and `check-field` utilities of `tokens`.

## Markup contract

Import `styles/variables.css` and `styles/checkbox-css.css`. The class goes on the `<input type="checkbox">`:

```html
<input type="checkbox" class="ds-checkbox" id="news" name="news">
<label for="news">Send me updates</label>
```

`ds-check-field` lays a box, its label and an error line in a grid. The box inside it is styled without a class of its own:

```html
<div class="ds-check-field">
  <input type="checkbox" id="terms" name="terms" aria-invalid="true" aria-describedby="terms-err">
  <label for="terms" data-required="true">I accept the terms</label>
  <p data-error id="terms-err">You need to accept to continue.</p>
</div>
```

- The input comes first, the label second; `data-required="true"` on the label adds a star, with empty alt text so it stays out of the box's accessible name. An element with `data-error` spans both columns and sets its own margin, so a `<p>` needs no reset. Its words are `--gray-12` at 14px.
- `ds-check-group` on a `<fieldset>`: a question its boxes answer together (see below).
- The box is 16px on the control corner, with an edge in `--input`. Checked, it fills with `--primary` and draws the check in `--primary-fg`.

## A group refused as a whole

"Choose at least one" is failed by every box together, so no single box is wrong. Set `aria-invalid="true"` on every box, and put `ds-check-group` on the `<fieldset>` so each keeps its own edge. Say the error once, straight inside the `<fieldset>` under the legend, and name it from every box. There its words turn red, since no box is. The legend and the message are `field-css`'s (1.8.0 or later, for the red words), so add that item too:

```html
<fieldset class="ds-check-group">
  <legend class="ds-label">Events</legend>
  <p class="ds-field-err" id="events-err">Choose at least one.</p>
  <label><input type="checkbox" class="ds-checkbox" name="events" value="made" aria-invalid="true" aria-describedby="events-err"> Gift made</label>
  <label><input type="checkbox" class="ds-checkbox" name="events" value="refunded" aria-invalid="true" aria-describedby="events-err"> Gift refunded</label>
</fieldset>
```

A line for what to do goes under the error in a `ds-field-help`, named from the boxes after it. Leave 8px between the message, or the line under it, and the first choice. If picking a choice clears the error, take `aria-invalid` and the message's id off, but keep the height of the message, and of any line under it, with `visibility: hidden` until the form is sent. Otherwise the choices jump up under the pointer, and a press on the send button can miss it.

## States

Hover darkens the edge (or the checked fill); disabled shows the disabled fill and a muted check; focus-visible shows a 2px outline in `--ring`. Keyboard focus only: a pointer press does not ring the box.

- Indeterminate: set the input's `indeterminate` property from script (there is no attribute for it), which the browser announces as mixed, so the input takes no `aria-checked`; the box takes the checked fill with a flat bar, and hover steps it as it does a checked box.
- `aria-invalid="true"` on the input takes the `--destructive` edge, except inside `ds-check-group`. On an unchecked box hover leaves it alone; a checked or indeterminate box shows it at rest, and under the pointer takes the `--primary-hover` fill and edge as any filled box does.
- `aria-disabled="true"` on the input takes the disabled look, checked, unchecked and indeterminate, with no hover or press change. Unlike `disabled`, the box keeps its place in the tab order and its focus ring, takes a press, and posts its value with the form. Use it when a press should say why the box can't change.

### A press that says why

CSS doesn't stop the change. The page cancels the box's click, then says why, in a toast or a status line. A mouse click, a tap, Space and a press on the label each make one click on the box, so listen for `click` on the box and say it there. In these samples `say` is the page's own function:

```html
<input type="checkbox" class="ds-checkbox" id="news" name="news" aria-disabled="true" checked>
<label for="news">Email me updates</label>

<script>
  document.addEventListener("click", (e) => {
    if (!e.target.matches('input[type="checkbox"][aria-disabled="true"]')) return;
    e.preventDefault();
    say("Keep at least one way to reach you");
  });
</script>
```

React calls `onChange` for a cancelled click too, so both handlers check. Keep the box controlled (`checked`): an uncontrolled one can miss an `onChange` after a cancelled click.

```jsx
<input
  type="checkbox"
  className="ds-checkbox"
  id="news"
  checked={news}
  aria-disabled={is_last}
  onClick={(e) => {
    if (!is_last) return;
    e.preventDefault();
    say("Keep at least one way to reach you");
  }}
  onChange={(e) => {
    if (!is_last) set_news(e.target.checked);
  }}
/>
```

## Accessibility

- The box is a native input, so it keeps its role, keyboard use and form value.
- Every box needs a label.
- Link an error with `aria-describedby` on the input.

## Theming

Reads roles from `variables`, so `data-theme`, `.dark` and `.light` recolor it. The spacing step and type size Tailwind owns are declared on the classes as `--ds-*` with the same values. Both are in rem, so the box and its label follow the reader's browser font size. A test holds the look equal to the Tailwind `checkbox` and `check-field` in light and dark, in the default and example themes. Each of those rem sizes is declared as `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root and gets this size back (see the `variables` note). The corner comes from `variables` and stays in rem.
