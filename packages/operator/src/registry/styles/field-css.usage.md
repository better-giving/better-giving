# field-css

Registry item `field-css` (files: `styles/field-css.css`; depends on `variables` and `button-css`). Plain CSS: no Tailwind. The look of the `input` item's field: container, label, hints, input, error and warning, the mono box and the row of buttons.

## Markup contract

Import `styles/variables.css` and `styles/field-css.css`:

```html
<div class="ds-field">
  <label class="ds-label" data-required="true" for="email">Email</label>
  <p class="ds-field-hint" id="email-hint">We only use it to sign you in.</p>
  <input class="ds-field-input" id="email" name="email" type="email"
         aria-describedby="email-hint email-err" aria-invalid="true">
  <p class="ds-field-err" id="email-err">Enter a valid address.</p>
</div>
```

- `ds-field`: the container; lets the field shrink inside a flex or grid row.
- `ds-field-grid`: side-by-side fields (one column under 40rem, two columns from 40rem, with a 16px column gap and a 20px row gap). Each `ds-field` child aligns its label and control across columns on a two-row subgrid (see below).
- `ds-field-head` and `ds-field-body`: optional head (label and `ds-field-hint`) and body (control and messages) wrappers inside `ds-field`, used inside `ds-field-grid` whenever a field has a hint or messages.
- `ds-label`: the label. `data-required="true"` adds a star; `data-required="false"` adds "(optional)". The label sits 4px above the control, or flush against a `ds-field-hint` that follows it.
- `ds-field-hint`: help text under the label.
- `ds-field-input`: the control, on an `<input>` or a `<textarea>`. Full width, at least 42px tall with 10px of padding on every side, the control corner. On a `<textarea>` it is a block, so the field ends at the textarea's bottom edge with no line gap under it.
- `ds-field-input-container`: a wrapper that carries the control's look around an input of its own (the ring and states follow the input inside it). Put a bare input in it: the class takes away the input's own edge, fill and focus outline and gives it the field's padding, so the container draws one edge and one ring.
- `ds-field-affix` with `ds-field-prefix` or `ds-field-suffix`: a sign or unit inside a `ds-field-input-container`, before or after its input (see below).
- `ds-field-meta` and `ds-field-counter`: the message slot of a field with a character limit, the message at the start and the counter at the end (see below).
- `ds-field-err`: what is wrong, 4px below the control, starting at its start edge (`text-align: start`), in `--gray-12` at 14px. The control's destructive edge is the only color. When it is empty it takes no room. What to do about it goes under it in a `ds-field-help` (see below).
- Every message line (`ds-field-err`, `ds-field-error`, `ds-field-warn`, `ds-field-help`, `ds-block-note` and `ds-field-counter`) sets its own weight, 400 (the counter's over state stays 600, on purpose), so one placed inside bold text (a label, a heading, a bold cell) is not bold; the `field-err`, `field-error`, `field-warn` and `field-help` classes of the `tokens` item do the same.
- `ds-field-warn`: a message that does not block, in the same slot as the error: warning ink and a 12px mark on its first line, the lines under that starting at the mark's edge; the control's edge unchanged, never `aria-invalid`. Show one message at a time; when there is an error, leave the warning out. When it is empty it takes no room but stays rendered, so it stays a live region.
- `ds-field-help`: a line in `--gray-11` at 12px, 4px below the error it follows: what to do about it. A hint that is always there is a `ds-field-hint` above the control. When it is empty it takes no room.
- `ds-block-note`, with `ds-block-note-error` for an error: a line for a whole block or card (see below).
- `ds-field-input-mono`: with `ds-field-input`, for a key, secret or id: the mono face, no ligatures, an ellipsis when it overflows, the same size. Read-only keeps the muted fill and takes full ink.
- `ds-sr-only`: text for assistive technology only, such as the "Warning: " before a warning.
- The label, the hint and both error classes set their own margins, so a `<p>` or `<label>` renders the same with or without a CSS reset.
- `ds-field-error`: the error taken out of the flow, 4px below the container on its start edge. A long one grows down, over what follows. The container needs `position: relative`; one line needs 24px clear under it.

## A prefix or a suffix

```html
<div class="ds-field">
  <label class="ds-label" for="goal">Goal (US dollars)</label>
  <div class="ds-field-input-container">
    <span class="ds-field-affix ds-field-prefix" aria-hidden="true">$</span>
    <input id="goal" name="goal" inputmode="decimal">
  </div>
</div>
```

A `ds-field-input-container` holding a `ds-field-affix` becomes a flex row, centred, at least the control's height; its input takes the free width. The prefix (`ds-field-affix ds-field-prefix`, before the input) sits 10px in from the start edge, the suffix (`ds-field-affix ds-field-suffix`, after it) 10px in from the end, both gray-11, unselectable and unwrapped, and the input's inset on that side drops to 4px. Give the affix both classes: the side class reads the spacing the affix class declares. Hover, the ring, invalid, read-only and disabled stay the container's, keyed off the input as before. Keep the affix `aria-hidden` and say the unit in the label or the hint ("End in (days)"). A press on the affix should focus the input, as a press on the label does: on its `mousedown`, call `preventDefault()` (so the press blurs nothing) and `focus()` the input.

## A character counter

```html
<div class="ds-field">
  <label class="ds-label" for="story">Your story</label>
  <textarea class="ds-field-input" id="story" rows="4"
            aria-describedby="story-err" aria-invalid="true"></textarea>
  <div class="ds-field-meta">
    <p class="ds-field-err" id="story-err">12 characters over the limit.</p>
    <span class="ds-field-counter" data-state="over" aria-hidden="true">1,512 of 1,500</span>
  </div>
  <p class="ds-sr-only" role="status"></p>
</div>
```

- `ds-field-meta` is the slot under the control as one row, 4px below it: a `ds-field-err` inside takes the free width at the start with no margin of its own, and stays hidden while empty, so the counter keeps the end.
- `ds-field-counter` is the count, `text-xs` gray-11 in tabular figures, at the end. `data-state="near"` (from 90% of the limit) takes `--warning-subtle-fg`; `data-state="over"` takes `--destructive-subtle-fg` at weight 600. Write "612 of 1,500", and over it "1,512 of 1,500": the message beside it says by how much. Recount on the form's `reset` event too, in a task after it (`setTimeout`): the browser puts the value back after the event.
- Over the limit, set `aria-invalid="true"` on the control and write the message naming the overage into the `ds-field-err`. Leave `maxlength` off unless the store cannot take more: truncating a paste loses text without a word.
- Keep the counter `aria-hidden` and keep one `role="status"` region mounted, empty, beside the field. Write into it only when the count crosses a threshold, about a second after the typing stops ("88 characters left", "12 characters over the limit", "Within the limit"), never on every keystroke.

## A message and a hint

```html
<div class="ds-field">
  <label class="ds-label" for="slug">Campaign link</label>
  <p class="ds-field-hint" id="slug-hint">Letters, numbers and dashes. It ends your public link.</p>
  <input class="ds-field-input" id="slug" name="slug"
         aria-describedby="slug-hint slug-err slug-warn">
  <p class="ds-field-err" id="slug-err"></p>
  <p class="ds-field-warn" id="slug-warn" aria-live="polite"><svg aria-hidden="true"><!-- a warning triangle --></svg><span><span class="ds-sr-only">Warning: </span>A campaign with this link ended in 2025.</span></p>
</div>
```

The hint sits between the label and the control and the message under the control, in the markup, on screen and in `aria-describedby`, so the space under the control is the message's alone. Keep the warning's paragraph in the page while it is empty and fill it when the warning applies, so the polite live region reads it out.

## An error and what to do about it

```html
<div class="ds-field">
  <label class="ds-label" for="tax-id">Tax ID</label>
  <input class="ds-field-input" id="tax-id" name="tax_id" inputmode="numeric"
         aria-describedby="tax-id-err tax-id-fix" aria-errormessage="tax-id-err" aria-invalid="true">
  <p class="ds-field-err" id="tax-id-err">A digit is missing.</p>
  <p class="ds-field-help" id="tax-id-fix">Enter nine digits, like 12-3456789.</p>
</div>
```

Fill the second line only while the error shows, and leave it out when the error already says what to do.

An error takes no icon. Where no edge turns red, its words are red instead, in `--destructive-subtle-fg` at the same size: a `ds-field-err` straight inside a `ds-check-group`, a `ds-block-note-error`, the error after a held picture or during an upload in `file-dropzone-css`, and the error in a `spam-check-css` slot with no box of its own. The `checkbox-css` note has the whole group.

## A note for a whole block

`ds-block-note` is one plain line of help for a whole block or card rather than one field ("3 more settings can be changed in the chat"); `ds-block-note ds-block-note-error` is an error about the whole section. It is the styling of a field's error, and of the help line under one, used above field level, so it ships here beside `ds-field-help`, sharing its rule (size, ink, line height and wrapping); it sits in a card as well as in any other block. It carries no outer spacing; place it with your own class. The error takes the field error's size, in red words, since a block has no red edge. What to do about it goes under it in a `ds-field-help`, and both lines go in one live region, so both are read out. An empty `ds-block-note` stays in the page with no height and no margin, so an error note works as a live region; it takes no room in a block of its own, but inside a flex or grid container with a `gap` it is still an item, so its container draws a gap beside it: leave the gap off that container, or place the note where there is none. The React twin is `BlockNote` in the `input` item.

```html
<form id="alerts" aria-labelledby="alerts-title" aria-describedby="alerts-note">
  <h2 id="alerts-title">Alerts</h2>
  <!-- the block's fields -->
  <p class="ds-block-note" id="alerts-note">3 more settings can be changed in the chat.</p>
</form>
<button type="submit" class="ds-btn ds-btn-primary" form="alerts" aria-describedby="alerts-error">Save changes</button>
<div id="alerts-error" role="status" aria-live="polite" aria-atomic="true"></div>
```

When the save fails, write both lines into that region:

```html
<p class="ds-block-note ds-block-note-error">These settings could not be saved.</p>
<p class="ds-field-help">Check your connection, then save again.</p>
```

An error of one line can be its own region: put the `id`, `role="status"` and the two `aria-` attributes on an empty `ds-block-note ds-block-note-error`, and write the words into it.

- Help is plain text: give it an `id` and name it from the block's root with `aria-describedby`.
- An error is a polite live region kept in the page from the start, empty: `role="status"`, with `aria-live="polite"` and `aria-atomic="true"` beside it, which `role="status"` implies but older screen readers need written out. Write its text when the error happens (for an error known at load, write it after the page has loaded, a frame after the region is in the page), so it is announced; to say the same error again, empty it, then write it again. An error that is in the markup at load is not announced.
- `aria-describedby` on the Save button names the error note, so the button carries the error with it.

## Errors stay with their input

An error sits directly under the input it belongs to, inside that input's column, aligned to the input's start edge. When a field shares a row with buttons, the row holds only the input and the buttons; the error goes under the input, never under the row. The hint stays above the row, under the label.

For a control with buttons beside it, put the row inside the field and the control in its own column; the error goes in that column, under the input:

```html
<div class="ds-field">
  <label class="ds-label" for="link">Paste a link</label>
  <div class="ds-field-row">
    <div class="ds-field-control">
      <input class="ds-field-input" id="link" name="link" type="url"
             aria-describedby="link-err" aria-errormessage="link-err" aria-invalid="true">
      <p class="ds-field-err" id="link-err">Enter a full address.</p>
    </div>
    <div class="ds-field-action">
      <button type="button" class="ds-btn ds-btn-primary ds-btn-field">Add</button>
    </div>
  </div>
</div>
```

- `ds-field-row`: the row, `[control][action]`, wrapping.
- `ds-field-control`: the control's column. It takes the free width, and the input, the message and the `ds-field-help` under an error all go inside it.
- `ds-field-action`: the button or buttons. Give each `ds-btn-field` (needs `button-css`) so it keeps the control's height. When `ds-field-row` is under 384px wide (its own width, not the viewport's, so a field in any container that narrow wraps too, and a dialog or a form column wider than that does not) the column takes the whole row, so the action wraps under the control. With two or more `ds-btn` buttons the row wraps under 576px (36rem), the buttons start-aligned under the input in DOM order; narrower than the buttons themselves, they wrap among themselves. The row takes its width from its parent, never its content: inside a shrink-to-fit parent such as an auto-width flex item, give the field a width.
- Anything else in `ds-field-action` (a status region) goes after the buttons and is not a `ds-btn`.
- The label stays above the row. A hint under the label goes between the label and the row.

## Copy and a done hold

A copy button is a secondary `ds-btn-field` with `data-done="false"`: the row reserves the width of its done label, so "Copied" does not shift the row. A `role="status"` region after the buttons reads the outcome out. On a successful copy set `data-done="true"`, swap the mark and the label, and fill the status; after 2000ms put all three back. The done look of `[data-done="true"]` comes from `button-css`.

```html
<div class="ds-field-action">
  <button type="button" class="ds-btn ds-btn-secondary ds-btn-field" data-done="false">Copy</button>
  <button type="button" class="ds-btn ds-btn-destructive-outline ds-btn-field">Regenerate</button>
  <span class="ds-sr-only" role="status"></span>
</div>
```

```js
button.addEventListener("click", async () => {
  await navigator.clipboard.writeText(input.value);
  button.dataset.done = "true";
  label.textContent = "Copied";
  status.textContent = "Copied to clipboard";
  setTimeout(() => {
    button.dataset.done = "false";
    label.textContent = "Copy";
    status.textContent = "";
  }, 2000);
});
```

Not included: the floating label and the select and table classes of `tokens`.

## Side-by-side fields

Put side-by-side `ds-field` blocks in a `ds-field-grid` container: one column under 40rem, two columns from 40rem, with a 16px column gap and a 20px row gap. Each `ds-field` child spans two subgridded rows (`grid-template-rows: subgrid; row-gap: 0; align-items: start`), so a wrapping or omitted `ds-field-hint` in one column keeps sibling controls horizontally aligned, while the grid's row gap still separates stacked rows of fields.

Give each `ds-field` inside `ds-field-grid` two direct children:

- Head: `ds-field-head` holding `ds-label` and `ds-field-hint` (or a bare `ds-label` when there is no hint).
- Body: `ds-field-body` holding the control and any messages, or `ds-field-row` for a control with buttons, or a bare control such as `<input class="ds-field-input">` or `<output class="ds-field-input">` when there are no messages. `align-items: start` keeps a bare control at its own height beside an invalid sibling. An `<output class="ds-field-input">` is blockified as a grid item inside `ds-field-grid > .ds-field`; outside `ds-field-grid`, give `<output>` `display: block` or `display: flex` so `inline-size` and `min-block-size` apply.

Standalone `ds-field` markup outside `ds-field-grid` needs neither `ds-field-head` nor `ds-field-body`.

```html
<div class="ds-field-grid">
  <div class="ds-field">
    <div class="ds-field-head">
      <label class="ds-label" for="gross">Gross amount</label>
      <p class="ds-field-hint" id="gross-hint">Total received before bank or wire charges are deducted.</p>
    </div>
    <div class="ds-field-body">
      <input class="ds-field-input" id="gross" name="gross" aria-describedby="gross-hint">
    </div>
  </div>
  <div class="ds-field">
    <label class="ds-label" for="net">Net settled</label>
    <output class="ds-field-input" id="net">$97.00</output>
  </div>
</div>
```

## States

- Hover darkens the edge, except on a disabled, read-only or invalid control.
- `disabled`, `readonly` and `aria-disabled="true"` show the disabled fill. `disabled` and `aria-disabled="true"` also stop pointer events; `readonly` stays selectable and copyable, with a text cursor and focus, and only its hover edge is withheld.
- `aria-invalid="true"` and `:user-invalid` draw the destructive edge. `:user-invalid` is the browser's own check of the native constraints (`required`, `step`, `min`, `max`, `pattern`), and it waits until the user has changed the value and left the field, so a required empty field is not red on first paint.
- `data-manual-invalid` on the input opts the field out of `:user-invalid`: it never takes the invalid look from the browser's check, and hover still darkens its edge. `aria-invalid="true"` still wins and draws the destructive edge. It works on `ds-field-input` and on the input inside `ds-field-input-container`. Use it when the constraint is not the field's rule, as on a money field that rounds a third decimal, which `step="0.01"` marks invalid; the field sets `aria-invalid="true"` itself when its own check fails:

```html
<input class="ds-field-input" id="amount" name="amount" type="number" step="0.01"
       data-manual-invalid aria-describedby="amount-err">
```
- Focus draws the house ring: a 2px `--ring` outline, 2px out from the edge, on `:focus-visible`, which a text field matches on a click as well as on Tab. In `ds-field-input-container` the container draws it when its input is focused. The `select-css` controls carry `ds-field-input`, so they draw the same ring.

## Accessibility

- Every control needs a `<label for>` or `aria-label`.
- Link the hint, the message and what to do about it with `aria-describedby`, in that order, and set `aria-invalid="true"` when the error shows, never for a warning.
- Give a mono input `spellcheck="false"`, `autocomplete="off"` and `autocapitalize="off"`.
- The star and "(optional)" are drawn by CSS with empty alt text (`content: " *" / ""`), so they stay out of the label's accessible name: a screen reader says "Email", not "Email star". Say that a field is required with `required` or `aria-required="true"` on the input, or in the label text.

## Theming

Reads roles and scale steps from `variables` (`--surface`, `--input`, `--input-hover`, `--destructive`, `--destructive-subtle-fg`, `--warning-subtle-fg`, `--gray-11`, `--gray-12`, `--font-mono`), so `data-theme`, `.dark` and `.light` recolor it. The spacing, type sizes and control height Tailwind owns are declared on the classes as `--ds-*` with the same values. They are in rem, so the field follows the reader's browser font size, while its edge and ring stay in px. A test holds the look equal to the Tailwind field in light and dark, in the default and example themes. Each of those rem sizes is declared as `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root and gets this size back (see the `variables` note). The 24rem and 36rem container-query widths at which the row wraps, and the 40rem width at which `ds-field-grid` splits into two columns, stay in rem, since a `@container` or `@media` condition cannot read a custom property; under a host root of another size they move with it. The corner comes from `variables` and stays in rem.
