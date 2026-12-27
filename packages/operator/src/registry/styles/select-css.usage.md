# select-css

Registry item `select-css` (files: `styles/select-css.css`; depends on `variables` and `field-css`). Plain CSS: no Tailwind. The native select and the listbox match the React `select` item. The CSS also supports an editable combobox with the same popup.

## Markup contract

Import `styles/variables.css`, `styles/field-css.css` and `styles/select-css.css`.

A native select: `ds-field-input` on the `<select>`, inside `ds-select`, with the chevron after it. It is exactly the field height (42px), as a field-height button is, so it lines up with the fields and buttons in its row. The chevron takes no pointer, so a press on it opens the select.

```html
<div class="ds-field">
  <label class="ds-label" for="freq">Gift frequency</label>
  <div class="ds-select">
    <select id="freq" name="freq" class="ds-field-input" aria-invalid="true" aria-describedby="freq-err">
      <option>Monthly</option>
    </select>
    <svg class="ds-select-chevron" aria-hidden="true"><!-- a down chevron --></svg>
  </div>
  <p class="ds-field-err" id="freq-err">required</p>
</div>
```

- `ds-select-inline` beside `ds-select` is the inline size: the md button's 36px box, edge included, a 12px side inset, semibold, and a 16px chevron. Name an inline select with a visually hidden label or `aria-label`.

A listbox: the script that opens it, moves the highlight and picks a row is yours; the classes draw it. The markup is the WAI-ARIA select-only combobox: the trigger is `role="combobox"`, named by the label, so its text is read as the value ("Organization, Harbor Food Bank"), and focus stays on it while `aria-activedescendant` names the highlighted row. The look is the React `select`'s; the focus model is not (see Accessibility).

```html
<span class="ds-label" id="org-label">Organization</span>
<button type="button" role="combobox" class="ds-field-input ds-select-trigger" aria-haspopup="listbox" aria-expanded="true" aria-labelledby="org-label" aria-controls="org-list" aria-activedescendant="org-riverside">
  <span>Harbor Food Bank</span>
  <svg class="ds-select-chevron" aria-hidden="true"><!-- a down chevron --></svg>
</button>
<div class="ds-listbox" id="org-list" role="listbox" aria-labelledby="org-label">
  <div class="ds-option" id="org-harbor" role="option" aria-selected="true">
    <span>
      <span class="ds-option-label">Harbor Food Bank</span>
      <span class="ds-option-meta">San Diego, CA</span>
    </span>
    <svg class="ds-option-check" aria-hidden="true"><!-- a check --></svg>
  </div>
  <div class="ds-option" id="org-riverside" role="option" aria-selected="false" data-highlighted>…</div>
  <div class="ds-option" id="org-mill" role="option" aria-selected="false" aria-disabled="true">…</div>
</div>
```

- `ds-select-trigger` lays the value and the chevron in a row, at exactly the field height (42px), the same as the native select; the value truncates. `data-placeholder-shown` on it mutes the placeholder text. The chevron turns over while `aria-expanded="true"`.
- `ds-listbox` is the popup: the `--popover` fill, a 1px `--hairline` edge, `--shadow-floating`, the card corner and a 4px inset. That is its look only: under a trigger, where it sits, its width and its stacking are yours; inside `ds-select-combo` the stylesheet sets them. The class sets `margin: 0` and `inset: auto`, so a page that sets `top` and `left` from the trigger's box places it there, as a `popover` too and on a `dir="rtl"` page alike. An open dialog from the `dialog-css` item is in the top layer, where no `z-index` reaches: in one, put the listbox inside the `<dialog>` element, or make it a `popover` and show it after the dialog opened (see the `dialog-css` note).
- `ds-option` is a row: `aria-selected="true"` is the checked one, `data-highlighted` the one the arrow keys are on, `aria-disabled="true"` one that cannot be picked. `ds-option-label` is the first line, `ds-option-meta` the optional second, and `ds-option-check` shows on the checked row only.

An editable combobox: a text field the reader types into, with suggestions under it. The markup is the WAI-ARIA editable combobox with list autocomplete: a text `<input role="combobox">` inside `ds-field-input-container` with `ds-select-combo`, the chevron after it, and the `ds-listbox` after that, inside the same wrapper. Focus stays in the input while `aria-activedescendant` names the highlighted row. The filtering, the keys and what a pick does are your script's; the `chip-list-css` note has one that adds each pick as a chip under the field.

```html
<div class="ds-field">
  <label class="ds-label" for="site">Sites</label>
  <div class="ds-field-input-container ds-select-combo">
    <input id="site" type="text" role="combobox" autocomplete="off" aria-autocomplete="list" aria-expanded="true" aria-controls="site-list" aria-activedescendant="site-blog" value="bl" aria-describedby="site-err">
    <svg class="ds-select-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
    <div class="ds-listbox" id="site-list" role="listbox" aria-label="Sites">
      <div class="ds-option" id="site-blog" role="option" aria-selected="false" data-highlighted>
        <span>
          <span class="ds-option-label">blog.example.org</span>
          <span class="ds-option-meta">On your Summer gala form</span>
        </span>
      </div>
    </div>
  </div>
  <p class="ds-field-err" id="site-err"></p>
</div>
```

- `ds-select-combo` on field-css's `ds-field-input-container` is the box: exactly the field height (42px), the same as the native select and the trigger. The container draws its one edge, hover, focus ring, `aria-invalid="true"` edge, read-only and disabled looks, all as field-css's text field draws them. The typed text stops short of the chevron and truncates.
- The chevron sits where the native select's does, takes no pointer (a press on it lands in the input), and turns over while the input has `aria-expanded="true"`.
- The `ds-listbox` inside it sits 4px under the field at the field's full width, over what follows (`z-index: 60`). Close it with the `hidden` attribute, and set `aria-expanded="false"` and clear `aria-activedescendant` with it. Rows are `ds-option`, as in the listbox above. A line for no match is a `ds-option` with `aria-disabled="true"`: muted, it takes no pointer, and the listbox still holds only options.
- Close the list before showing an error so the popup leaves the message visible. Put the message after the wrapper, under the field, and link it with `aria-describedby`.

## States

Hover darkens the control's edge; focus-visible draws a 2px `--ring` outline on the select and the trigger, and on the combobox's box while its input has focus; read-only on the combobox's input takes the muted fill but stays selectable; disabled controls take the disabled fill and ink. All three ignore pointer events while disabled, so none shows a cursor of its own. `aria-invalid="true"` takes the `--destructive` edge. The checked row is `--secondary-active`, the highlighted or hovered row `--secondary-hover`, and the second line steps up from gray-11 to gray-12 on both. A disabled row is muted and takes no pointer. Under forced colors (Windows High Contrast) the tints flatten to the system canvas and the highlighted row takes a 2px `CanvasText` outline inside its edge. The chevron turns at `--duration-fast`, which collapses under reduced motion. The popup has no open or close motion here.

## Accessibility

- The native select keeps its own keyboard, type-ahead and OS picker.
- Keep `role="combobox"` on the trigger: with a plain button, `aria-labelledby` replaces the button's text, and the value is never read.
- The listbox's keyboard is your script's: arrow keys move the highlight and `aria-activedescendant` with it, Enter picks, Escape closes, typing jumps to a match. Focus stays on the trigger throughout; clear `aria-activedescendant` on close.
- This differs from the React `select`, which moves focus into the open listbox (`tabindex="0"`, carrying `aria-activedescendant` itself) and returns it to the trigger on close. Both are valid WAI-ARIA, but styling keyed to focus or to `aria-activedescendant` lands on the trigger here and on the listbox there.
- The editable combobox keeps focus in its input: arrow keys open the list and move the highlight and `aria-activedescendant`, Enter picks the highlighted row, Escape closes the list and clears the highlight without clearing the text, and a press on a row picks it. Keep the input's own label: the listbox's `aria-label` names the suggestions.
- Link an error with `aria-describedby` and mark the control `aria-invalid="true"`.

## Theming

Reads roles from `variables` (`--popover`, `--hairline`, `--shadow-floating`, `--secondary-hover`, `--secondary-active`, the gray steps), so `data-theme`, `.dark` and `.light` recolor it. The spacing step, type sizes, weight, easing and floating z-index Tailwind owns are declared on the classes as `--ds-*` with the same values. The spacing step and type sizes are in rem, so the trigger and its list follow the reader's browser font size. Each of those rem sizes is declared as `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root and gets this size back (see the `variables` note). The corner comes from `variables` and stays in rem.
