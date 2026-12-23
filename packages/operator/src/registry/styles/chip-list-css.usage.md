# chip-list-css

Registry item `chip-list-css` (files: `styles/chip-list-css.css`; depends on `variables` and `bare-icon-button-css`). Each value appears in a pill below the field. A circled × removes a value. Fixed values have no ×. See "A chips input" below for a plain JavaScript example.

## Markup contract

Import `styles/variables.css`, `styles/bare-icon-button-css.css` and `styles/chip-list-css.css`, in that order.

```html
<ul class="ds-chip-list" role="list" aria-label="Sites added">
  <li class="ds-chip ds-chip-fixed">
    <span class="ds-chip-label">give.example.org</span>
  </li>
  <li class="ds-chip">
    <span class="ds-chip-label">www.example.org</span>
    <button type="button" class="ds-icon-bare ds-chip-remove" aria-label="Remove www.example.org">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg>
    </button>
  </li>
</ul>
```

- `ds-chip-list` is the `<ul role="list">`: no bullets or inset, chips 8px apart in rows that wrap, 8px under the field or its message. On a touch screen the rows sit 16px apart to leave room for the larger touch targets. With no chip in it, it takes no room and leaves the accessibility tree. `role="list"` keeps it a list in Safari, which drops an unstyled one. Name it (`aria-label` or `aria-labelledby`) when the page has more than one.
- `ds-chip` is an `<li>`: a pill at least 28px tall, 14px text at weight 500, `--gray-12` on `--gray-3`, 12px in from each end. With a remove button the end inset is 3px. It never wraps inside, and never grows past the list: at 375px a long value is cut with an ellipsis.
- `ds-chip-label` holds the value: the one part that shrinks, so the ellipsis lands there and the × stays.
- `ds-chip-remove` goes on a `ds-icon-bare` button from `bare-icon-button-css`, holding lucide's circle-x: the glyph alone at 20px in `--gray-11`, with no fill or edge of its own, a 24px hit area (44px on a touch screen) and the 2px `--ring` focus outline, which this class rounds to the glyph's circle. Name it `Remove <value>`.
- `ds-chip-fixed` beside `ds-chip` is a value the reader can't remove: no button, the same 12px at both ends, and a step quieter: `--gray-11` text on `--gray-2` inside a 1px `--gray-6` edge. A removable chip carries a clear 1px edge, so both are the same size.

## States

A chip itself is not interactive and has no hover. Its × takes `ds-icon-bare`'s states: `--gray-12` under the pointer and while pressed, 1px down while pressed, and the round `--ring` outline 2px out on keyboard focus. Under forced colors (Windows High Contrast) the fills flatten to the system canvas, so every chip draws a 1px `CanvasText` edge, and the × keeps the button's system ink.

## Accessibility

- The list and its items are read as a list with a count ("list, 3 items").
- Each × is a button named `Remove <value>`, a normal Tab stop in the order the chips are drawn. A fixed chip has no button: tell the reader why in the field's hint when it matters.
- After a removal, move focus to the next chip's ×, else the previous one's, else the field's input, so focus is never lost with the chip.
- Say each change in one polite live region (`<p class="ds-sr-only" role="status">`, `ds-sr-only` from `field-css`): `Added <value>`, `Removed <value>`.
- Don't remove a chip on Backspace in an empty input: a reader deleting a typo one key too far loses a value they never meant to touch.

## Theming

Reads roles from `variables` (the gray steps and `--ring`), so `data-theme`, `.dark` and `.light` recolor it. The spacing step, type size and weight Tailwind owns are declared on the classes as `--ds-*` with the same values. The spacing step and type size are in rem, so the chips follow the reader's browser font size. Each of those rem sizes is declared as `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root and gets this size back (see the `variables` note).

## A chips input

A field that holds a list of values typed or picked one at a time, such as the sites a form may be used on: `select-css`'s editable combobox (`ds-select-combo` on `field-css`'s `ds-field-input-container`), with the chip list under it. Import `field-css` and `select-css` too. Two modes:

- Free-typed: the reader types a value and presses Enter to add it. The suggestions show values used elsewhere.
- Pick-only: typing only filters the suggestions; a value is added only from the list, and with no match the list shows a line saying so.

In order: the label, an optional hint, the field with its chevron and listbox, the message, the chip list, the status region. The `<template>` is the chip the script draws for each value it adds, with a hidden input that sends the value with the form.

```html
<div class="ds-field" id="sites">
  <label class="ds-label" for="sites-input">Sites</label>
  <div class="ds-field-input-container ds-select-combo">
    <input id="sites-input" type="text" role="combobox" autocomplete="off" placeholder="Pick or type a site"
      aria-autocomplete="list" aria-expanded="false" aria-controls="sites-list"
      aria-describedby="sites-err">
    <svg class="ds-select-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
    <div class="ds-listbox" id="sites-list" role="listbox" aria-label="Suggestions" hidden></div>
  </div>
  <p class="ds-field-err" id="sites-err"></p>
  <ul class="ds-chip-list" role="list" aria-label="Sites added">
    <li class="ds-chip ds-chip-fixed">
      <span class="ds-chip-label">give.example.org</span>
    </li>
  </ul>
  <p class="ds-sr-only" role="status"></p>
  <template>
    <li class="ds-chip">
      <span class="ds-chip-label"></span>
      <button type="button" class="ds-icon-bare ds-chip-remove">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg>
      </button>
      <input type="hidden" name="site">
    </li>
  </template>
</div>
```

Clicking in the field or on the chevron opens the suggestions. The script fills the listbox with `ds-option` rows (`ds-option-label` the value, `ds-option-meta` an optional second line) and marks the active one `data-highlighted`, named by the input's `aria-activedescendant`. Values already added are left out.

In pick-only mode, if no suggestions match, the list shows the message from `no_match(query)`. When the field is empty and no choices remain, the script calls `no_match("")`. With the `no_match` in the example call below, that line is "No sites available". The status region announces the message, and the list displays it in a muted `ds-option` with `aria-disabled="true"`. Arrow keys skip it, and clicking it or pressing Enter adds nothing.

Invalid: `aria-invalid="true"` on the input turns the field's edge to `--destructive`, and the message goes in the `ds-field-err` under the field, already named by `aria-describedby` (an empty one is hidden and reads as nothing). Say what to enter: "Enter a site like www.example.org."

In pick-only mode, change the placeholder to "Pick a site" and add a hint under the label, `<p class="ds-field-hint" id="sites-hint">Only an admin can add a new site.</p>`, named first in the input's `aria-describedby` (`sites-hint sites-err`). Typing highlights the first match. In free-typed mode, typing clears the highlight so Enter adds what the reader typed.

- Enter adds the highlighted row if there is one. Free-typed with none, it adds the trimmed typed value; pick-only with none, it does nothing. Enter never submits the form from this input.
- An empty value adds nothing. A value already added, fixed ones included and compared without regard to case, adds nothing either: the text stays typed and the status region says `<value> is already added`. If the check rejects a value, the list closes so the message is visible. That message replaces one the page set, and editing the text clears it. Editing leaves an error set by the page in place.
- After an add, the input empties and the list closes.
- In free-typed mode, text left in the input is added when the form submits, so a value typed without Enter is sent too. If the check rejects it, the form doesn't submit, the message shows and focus returns to the input. This needs the field inside a `<form>` that fires `submit`: `form.requestSubmit()` does, `form.submit()` doesn't. Call the script after the field is in its form. A button with `formnovalidate`, such as Cancel, submits without the typed text.
- ArrowDown and ArrowUp open the list and move the highlight, wrapping at the ends. Escape closes the list and clears the highlight; the typed text stays. A press on a row adds it, and focus stays in the input.
- Ignore Enter while an input method is composing (`event.isComposing`, or `keyCode` 229 in Safari): that Enter picks the composed text, not the value.
- A press on a chip's × removes it, says `Removed <value>`, and moves focus as Accessibility above says. There is no Backspace removal.

```js
// field: the .ds-field. mode: "free" or "pick". suggestions: the page's
// [{ value, meta }]. check(value): the page's message refusing a typed or picked value,
// or "" to take it. no_match(query): the pick-only line for no match
function chips_input(field, {
  mode,
  suggestions,
  check = () => "",
  no_match = (q) => q ? `No match for ${q}` : "No options available",
}) {
  const input = field.querySelector('[role="combobox"]');
  const list = field.querySelector(".ds-listbox");
  const chips = field.querySelector(".ds-chip-list");
  const error = field.querySelector(".ds-field-err");
  const status = field.querySelector('[role="status"]');
  const template = field.querySelector("template");
  const say = (text) => (status.textContent = text);
  const added = () =>
    [...chips.querySelectorAll(".ds-chip-label")].map((l) => l.textContent.trim().toLowerCase());
  const rows = () => [...list.querySelectorAll('.ds-option:not([aria-disabled="true"])')];

  const highlight = (row) => {
    for (const r of list.querySelectorAll("[data-highlighted]")) r.removeAttribute("data-highlighted");
    if (!row) return input.removeAttribute("aria-activedescendant");
    row.setAttribute("data-highlighted", "");
    row.scrollIntoView({ block: "nearest" });
    input.setAttribute("aria-activedescendant", row.id);
  };
  const close = () => {
    highlight(null);
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
  };
  const option = (id, text, meta) => {
    const row = Object.assign(document.createElement("div"), { id, className: "ds-option" });
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", "false");
    if (!text) return row;
    row.dataset.value = text;
    const lines = row.appendChild(document.createElement("span"));
    lines.append(Object.assign(document.createElement("span"), { className: "ds-option-label", textContent: text }));
    if (meta) lines.append(Object.assign(document.createElement("span"), { className: "ds-option-meta", textContent: meta }));
    return row;
  };
  const open = () => {
    highlight(null);
    const query = input.value.trim().toLowerCase();
    const taken = added();
    const matches = suggestions.filter(
      (s) => !taken.includes(s.value.toLowerCase()) && s.value.toLowerCase().includes(query),
    );
    list.replaceChildren(...matches.map((s, i) => option(`${list.id}-${i}`, s.value, s.meta)));
    if (!matches.length && mode === "pick") {
      const none = option(`${list.id}-none`);
      none.setAttribute("aria-disabled", "true");
      none.textContent = no_match(input.value.trim());
      list.append(none);
      say(none.textContent);
    }
    if (!list.children.length) return close();
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
  };
  // A page can replace the message, even with the same text.
  let refusal;
  const clear_refusal = () => {
    if (refusal && error.firstChild === refusal) {
      refusal.remove();
      input.removeAttribute("aria-invalid");
    }
    refusal = null;
  };
  const add = (value) => {
    if (!value) return;
    close();
    clear_refusal();
    if (added().includes(value.toLowerCase())) return say(`${value} is already added`);
    const problem = check(value);
    if (problem) {
      input.setAttribute("aria-invalid", "true");
      refusal = document.createTextNode(problem);
      error.replaceChildren(refusal);
      say(problem);
      return false;
    }
    const chip = template.content.firstElementChild.cloneNode(true);
    chip.querySelector(".ds-chip-label").textContent = value;
    chip.querySelector(".ds-chip-remove").setAttribute("aria-label", `Remove ${value}`);
    chip.querySelector('input[type="hidden"]').value = value;
    chips.append(chip);
    input.value = "";
    say(`Added ${value}`);
  };

  const suggest = () => {
    open();
    if (mode === "pick") highlight(rows()[0]);
  };
  input.addEventListener("click", () => {
    if (list.hidden && !input.readOnly) suggest();
  });
  input.addEventListener("input", () => {
    clear_refusal();
    suggest();
  });
  input.addEventListener("keydown", (event) => {
    if (input.readOnly || event.isComposing || event.keyCode === 229) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (list.hidden) open();
      const all = rows();
      if (!all.length) return;
      const at = all.findIndex((r) => r.hasAttribute("data-highlighted"));
      const step = event.key === "ArrowDown" ? 1 : -1;
      highlight(all[at < 0 ? (step > 0 ? 0 : all.length - 1) : (at + step + all.length) % all.length]);
    } else if (event.key === "Escape" && !list.hidden) {
      event.preventDefault();
      close();
    } else if (event.key === "Enter") {
      event.preventDefault();
      const row = list.hidden ? null : list.querySelector(".ds-option[data-highlighted]");
      if (row) add(row.dataset.value);
      else if (mode === "free") add(input.value.trim());
    }
  });
  input.addEventListener("blur", close);
  // in the capture phase, so the value is in the form before the page reads it.
  // an input since taken out of the form has no say, and Cancel (formnovalidate) goes through
  if (mode === "free") input.form?.addEventListener("submit", (event) => {
    if (!input.form || event.submitter?.formNoValidate) return;
    if (add(input.value.trim()) !== false) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    input.focus();
  }, true);
  // a press on a row keeps focus in the input
  list.addEventListener("pointerdown", (event) => event.preventDefault());
  list.addEventListener("click", (event) => {
    const row = event.target.closest('.ds-option:not([aria-disabled="true"])');
    if (row) add(row.dataset.value);
  });
  chips.addEventListener("click", (event) => {
    const button = event.target.closest(".ds-chip-remove");
    if (!button) return;
    const buttons = [...chips.querySelectorAll(".ds-chip-remove")];
    const at = buttons.indexOf(button);
    const chip = button.closest(".ds-chip");
    const value = chip.querySelector(".ds-chip-label").textContent;
    chip.remove();
    (buttons[at + 1] ?? buttons[at - 1] ?? input).focus();
    say(`Removed ${value}`);
  });
}
```

Call `chips_input` once for each field. Pass a `check` function to validate new entries. Return an empty string to accept a value or a message to refuse it.

```js
chips_input(document.getElementById("sites"), {
  mode: "free",
  suggestions: [
    { value: "shop.example.org", meta: "On your Summer gala and Year-end forms" },
    { value: "blog.example.org", meta: "On your Summer gala form" },
  ],
  no_match: (query) => query ? `No site matches ${query}` : "No sites available",
});
```
