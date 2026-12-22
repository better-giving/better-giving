# multi-select-css

Registry item `multi-select-css` (files: `styles/multi-select-css.css`; depends on `variables`, `field-css`, `bare-icon-button-css`, `text-button-css`, `spinner-css`, `select-css`, `combobox-css` and `tabs-css`). Plain CSS: no Tailwind, no React. The look of the React `multi-select` item: picks as removable tags in the field edge, a search input after them, and a popup of rows under a bar of Select all, Clear and Reset. The same parts make a chips input in two modes, free-typed and pick-only, which can hold fixed tags the reader can't remove.

It draws the control, the tags, the bar, the rows and the status lines. The page owns open state, the picks and the search: it filters the rows, adds and removes the tags, writes the hidden inputs and the live region, and sets `hidden` on the popup and `aria-expanded` on the input and the chevron. A portal into a dialog, Escape and the press outside need the React item.

## Markup contract

Import `styles/variables.css`, `styles/field-css.css`, `styles/bare-icon-button-css.css`, `styles/text-button-css.css`, `styles/spinner-css.css`, `styles/select-css.css`, `styles/combobox-css.css`, `styles/tabs-css.css` (the fade's keyframes) and `styles/multi-select-css.css`. The glyphs are lucide `x`, `chevron-down` and `check`.

```html
<div class="ds-field">
  <label class="ds-label" for="campaigns" id="campaigns-label">Campaigns</label>
  <p class="ds-field-hint" id="campaigns-hint">Leave empty to include every campaign.</p>
  <div class="ds-multi-anchor">
    <div class="ds-field-input-container ds-multi">
      <div class="ds-multi-body">
        <span class="ds-tag">
          <span class="ds-tag-label">Spring Harvest Drive</span>
          <button type="button" class="ds-icon-bare ds-icon-bare-sm" aria-label="Remove Spring Harvest Drive">
            <svg aria-hidden="true">…x…</svg>
          </button>
        </span>
        <input id="campaigns" class="ds-multi-input" role="combobox" aria-expanded="true"
          aria-controls="campaigns-list" aria-autocomplete="list" aria-describedby="campaigns-hint"
          aria-activedescendant="campaigns-fall" autocomplete="off" />
      </div>
      <button type="button" class="ds-icon-bare ds-multi-chevron" tabindex="-1"
        aria-label="Toggle suggestions" aria-expanded="true">
        <svg aria-hidden="true">…chevron-down…</svg>
      </button>
    </div>
    <div class="ds-listbox ds-multi-popup">
      <div class="ds-multi-bar">
        <button type="button" class="ds-text-btn ds-text-btn-primary ds-text-btn-sm">Select all</button>
        <button type="button" class="ds-text-btn ds-text-btn-primary ds-text-btn-sm">Clear</button>
        <button type="button" class="ds-text-btn ds-text-btn-primary ds-text-btn-sm ds-multi-reset" aria-disabled="true">Reset</button>
      </div>
      <div class="ds-multi-list" role="listbox" id="campaigns-list" aria-multiselectable="true" aria-labelledby="campaigns-label">
        <div class="ds-option" id="campaigns-spring" role="option" aria-selected="true">
          <span>
            <span class="ds-option-label">Spring Harvest Drive</span>
            <span class="ds-option-meta">$12,400 raised · ends Nov 30</span>
          </span>
          <svg class="ds-option-check" aria-hidden="true">…check…</svg>
        </div>
        <div class="ds-option" id="campaigns-fall" role="option" aria-selected="false" data-highlighted>…</div>
      </div>
    </div>
  </div>
  <p class="ds-field-err" id="campaigns-error"></p>
  <input type="hidden" name="campaign" value="spring" />
  <p class="ds-sr-only" role="status" aria-live="polite"></p>
</div>
```

- `ds-multi-anchor`: holds the control and the popup, which hangs 8px under the control at its width, over what is below it.
- `ds-multi`: on the `ds-field-input-container` (from `field-css`), which draws the edge, the fill, the hover, the ring while the input has focus, invalid (`aria-invalid="true"` on the input) and disabled (`disabled` on the input). 42px at its smallest, its text 10px in from the edge (the 32px tags and input sit in 4px of block padding). While the field is disabled, disable the tag remove buttons and the chevron too, and the Clear action if the popup shows, so no one can remove a pick by keyboard; the page also drops the hidden inputs from the form (`disabled` on each).
- `ds-multi-body`: the tags and the input, 8px apart, wrapping. Past 12.5rem it scrolls on its own and never chains to the page, under a 28px fade on the side with more to scroll (tabs-css's fade keyframes over `--ds-fade-start` and `--ds-fade-end`; none when nothing scrolls, and none where the browser has no `animation-timeline`). Its inline-end padding keeps the tags clear of the chevron; with no `ds-multi-chevron` in the control, the end pads 10px like the start. A thin scrollbar shows where the pointer is fine.
- `ds-tag`: a pick, 32px, the `--gray-3` fill inside a `--hairline` edge, weight 500, as wide as the control at most. `ds-tag-label` holds the name and cuts it with an ellipsis. Its remove is a `ds-icon-bare ds-icon-bare-sm` button named "Remove <name>".
- `ds-tag-fixed`: with `ds-tag`, a pick the reader can't remove: no button, 10px of padding on both sides, and a step quieter fill and text (`--gray-2` fill, `--gray-11` text). The edge, height, corner and weight are `ds-tag`'s.
- `ds-multi-tags`: a `<ul role="list">` holding the tags as `<li class="ds-tag">`, so a screen reader announces them as a list and how many there are. It draws no box (`display: contents`), so the tags and the input after it still wrap as one flow in `ds-multi-body`, the input on the last tag's row while it fits. Name it by the field's label (`aria-labelledby`). Optional with removable tags only; the chips input below uses it.
- `ds-multi-input`: the search input after the tags, 32px, flexible from 4.5rem. Give it a `placeholder` only while no removable tag is there; fixed tags (`ds-tag-fixed`) don't count, so a field holding only fixed tags shows it.
- `ds-multi-chevron`: a `ds-icon-bare` pinned to the first row, outside the body, so it never scrolls away. It turns over and takes the held-open accent while `aria-expanded="true"`.
- `ds-multi-popup`: on a `ds-listbox` (from `select-css`), a column whose bar and status stay put while the rows scroll. Set `hidden` on it while closed. It is `position: absolute` inside `ds-multi-anchor`, so an ancestor that clips (`overflow: clip` on a card, a dialog body that scrolls) cuts it off; there, make it a `popover` and place it from the control's box, as the `select-css` note describes for its listbox.
- `ds-multi-bar`: Select all, Clear and an optional Reset as `ds-text-btn ds-text-btn-primary ds-text-btn-sm` (from `text-button-css`), a hairline under them; `ds-multi-reset` puts Reset at the end. Leave Reset out when the field has nothing to reset to. Set `aria-disabled="true"` on Select all when every shown row is picked or none match, on Clear when nothing is picked, and on Reset while the picks are the starting ones. Label Select all "Select all N" only while a typed query narrows the list, N being the rows left; with no query it reads "Select all".
- `ds-multi-list`: the rows' listbox, scrolling inside the popup. Rows are `ds-option` with `ds-option-label`, an optional `ds-option-meta` and a `ds-option-check` (all from `select-css`): `aria-selected="true"` is a pick, `data-highlighted` the row the arrow keys are on. Give each row an `id` and no `tabindex`: focus stays in the input, whose `aria-activedescendant` names the highlighted row. The list holds only the rows the query matches: remove the others, or redraw the list. `hidden` on a row doesn't hide it, since `ds-option` sets its own `display`.
- `ds-multi-status`: one line in the rows' place, with the sentence in a `ds-combobox-message` (from `combobox-css`):

```html
<div class="ds-multi-status">
  <span class="ds-spinner" aria-hidden="true"></span>
  <p class="ds-combobox-message">Loading campaigns…</p>
</div>
<div class="ds-multi-status">
  <p class="ds-combobox-message">We couldn't load campaigns. Check your connection.</p>
  <button type="button" class="ds-text-btn ds-text-btn-primary ds-text-btn-sm">Try again</button>
</div>
<div class="ds-multi-status">
  <p class="ds-combobox-message">No campaign matches “zzq”.</p>
</div>
```

Loading and failed replace the bar and the rows; no match replaces the rows and keeps the bar, with Select all off. Name the thing being picked in each line.

## Behavior the page owns

- Filtering, and resolving each pick against the whole list: a pick made while a query hides others keeps them. Empty the query after each pick and leave the popup open.
- Select all adds the rows shown and never drops hidden picks; Clear removes every pick.
- The arrow keys, Home, End, Enter and Backspace on an empty query (the last tag goes), Escape and a press outside. The arrow keys move `data-highlighted` and the input's `aria-activedescendant` with it; clear `aria-activedescendant` on close.
- Focus in the input throughout. A press on a row, the bar or a status button would take it, so cancel the popup's pointerdown, as the React item does:

```js
const popup = document.querySelector(".ds-multi-popup");
popup.addEventListener("pointerdown", (event) => {
  if (event.button === 0) event.preventDefault();
});
```
- Scrolling: the input into view in the body when it takes focus, the body to its end after a pick, and focus to the input after a removal.
- The live region: "N selected", "N results", the loading and failed lines.

## Chips input, free-typed or pick-only

The same parts hold a list of values typed or picked one at a time, such as the sites a form may be used on. Two modes:

- Free-typed: the reader types a value and presses Enter or a comma to add it. Suggestions, when the page has any, show in the popup. With none, leave out the popup, the chevron, and the input's `role="combobox"`, `aria-expanded`, `aria-controls`, `aria-autocomplete` and `aria-activedescendant`.
- Pick-only: typing only filters the popup's rows; a value is added only from the list.

Both wrap the tags in `ds-multi-tags`, may start with fixed tags (`ds-tag-fixed`), and show the popup without the `ds-multi-bar`: the rows alone, or the no-match `ds-multi-status` line in their place. Keep the `ds-multi-chevron` with the popup in both modes: it tells the reader a list of suggestions exists, and the body's inline-end padding already keeps its place. Free-typed, with one suggestion highlighted (a removable tag is there, so no placeholder):

```html
<div class="ds-field">
  <label class="ds-label" for="sites" id="sites-label">Allowed sites</label>
  <p class="ds-field-hint" id="sites-hint">Press Enter or a comma after each address.</p>
  <div class="ds-multi-anchor">
    <div class="ds-field-input-container ds-multi">
      <div class="ds-multi-body">
        <ul class="ds-multi-tags" role="list" aria-labelledby="sites-label">
          <li class="ds-tag ds-tag-fixed">
            <span class="ds-tag-label">example.org</span>
          </li>
          <li class="ds-tag">
            <span class="ds-tag-label">shop.example.org</span>
            <button type="button" class="ds-icon-bare ds-icon-bare-sm" aria-label="Remove shop.example.org">
              <svg aria-hidden="true">…x…</svg>
            </button>
          </li>
        </ul>
        <input id="sites" class="ds-multi-input" role="combobox" aria-expanded="true"
          aria-controls="sites-list" aria-autocomplete="list" aria-describedby="sites-hint"
          aria-activedescendant="sites-blog" autocomplete="off" />
      </div>
      <button type="button" class="ds-icon-bare ds-multi-chevron" tabindex="-1"
        aria-label="Toggle suggestions" aria-expanded="true">
        <svg aria-hidden="true">…chevron-down…</svg>
      </button>
    </div>
    <div class="ds-listbox ds-multi-popup">
      <div class="ds-multi-list" role="listbox" id="sites-list" aria-labelledby="sites-label">
        <div class="ds-option" id="sites-blog" role="option" aria-selected="false" data-highlighted>
          <span>
            <span class="ds-option-label">blog.example.org</span>
            <span class="ds-option-meta">Used on 2 forms</span>
          </span>
        </div>
      </div>
    </div>
  </div>
  <p class="ds-field-err" id="sites-error"></p>
  <input type="hidden" name="site" value="example.org" />
  <input type="hidden" name="site" value="shop.example.org" />
  <p class="ds-sr-only" role="status" aria-live="polite"></p>
</div>
```

With only the fixed tag there, the same input carries the placeholder:

```html
<input id="sites" class="ds-multi-input" role="combobox" aria-expanded="false"
  aria-autocomplete="list" aria-describedby="sites-hint" autocomplete="off"
  placeholder="Add a site" />
```

Pick-only is the same field with the rows the page filters. Each row and each tag carries its value in `data-value` (an id, say) when that isn't its text, so two entries with the same name stay apart and the hidden inputs get the value:

```html
<ul class="ds-multi-tags" role="list" aria-labelledby="members-label">
  <li class="ds-tag" data-value="m-104">
    <span class="ds-tag-label">Sam Lee</span>
    <button type="button" class="ds-icon-bare ds-icon-bare-sm" aria-label="Remove Sam Lee">
      <svg aria-hidden="true">…x…</svg>
    </button>
  </li>
</ul>
…
<div class="ds-multi-list" role="listbox" id="members-list" aria-labelledby="members-label">
  <div class="ds-option" id="members-m-207" role="option" aria-selected="false" data-value="m-207" data-highlighted>
    <span>
      <span class="ds-option-label">Ana Ruiz</span>
      <span class="ds-option-meta">Design</span>
    </span>
  </div>
</div>
…
<input type="hidden" name="member" value="m-104" />
```

With no match, the status line takes the rows' place:

```html
<div class="ds-listbox ds-multi-popup">
  <div class="ds-multi-status">
    <p class="ds-combobox-message">No member matches “zzq”.</p>
  </div>
</div>
```

Leave out `ds-option-check` in both modes: a picked value leaves the rows and shows as a tag.

Invalid: set `aria-invalid="true"` on the `ds-multi-input`, which turns the control's edge to `--destructive` (from `field-css`), and put the message in the `ds-field-err` under the field, after `ds-multi-anchor`, named by the input's `aria-describedby` with the hint (`aria-describedby="sites-hint sites-error"`). A refused typed value shows this way, with a message that says what to enter ("Enter a site like www.example.org.").

The page owns the keys:

- Enter or a comma (free-typed) adds the trimmed typed value and empties the input. With a suggestion highlighted, Enter adds that row instead. A comma never reaches the input in this mode.
- Enter (pick-only) adds only the highlighted row in the list; it does nothing with no row highlighted. A comma is a character to filter by. The list holds only the rows the query matches (see `ds-multi-list`), so Enter can't add a row the reader filtered out.
- A row's value is its `data-value`, or its label's text without one; a tag's the same, from `ds-tag-label`. `add(value, label)` gets both: the label is the row's `ds-option-label` text when Enter adds a row, and the typed value otherwise. Draw the tag with the label as its text, and `data-value` when the value differs.
- An empty value adds nothing. A value already a tag, fixed ones included and compared without regard to case, adds nothing either: the input empties and the live region says "<label> is already added", with the tag's text as drawn.
- The page may refuse a value: `add(value, label)` returns `false`. The text stays typed, and before it returns false the page sets `aria-invalid="true"`, the `ds-field-err` message and its id in `aria-describedby` (see Invalid above); the next input clears all three. Only a refusal's error clears this way: one the page sets on its own, such as "Add at least one more site." on submit, stays while the reader types, even when it replaced a refusal's message, and the page checks it again on each add and removal.
- After an add the input empties, no row stays highlighted, and an `input` event goes out so the page's filter reruns on the empty query.
- Enter never submits the form from this input.
- Backspace in the empty input closes the popup if there is one (`hidden` on it, `aria-expanded="false"` on the input and the chevron) and moves focus to the last removable tag's remove button; fixed tags are skipped, and with none removable it does nothing. The script closes the popup itself here, so the page reads the popup's open state from its `hidden` rather than keeping its own. Backspace or Delete there removes that tag and returns focus to the input. A press on a remove button does the same.
- After each add or removal, set or drop the input's placeholder (shown only while no removable tag is there), write the hidden inputs and say "Added <label>" or "Removed <label>" in the live region, the label being the tag's text as drawn.

```js
// field: the .ds-field; mode: "free" or "pick"; placeholder shows while no
// removable tag is there. add(value, label) and remove(tag) are the page's:
// they draw or drop the tag (the label as its text, data-value when the
// value differs), the hidden input and the live region's "Added <label>" or
// "Removed <label>" line. add returns false to refuse a value: the text
// stays typed, and before it returns false the page sets aria-invalid="true",
// the .ds-field-err message and its id in aria-describedby; the next input
// clears them. A free-typed field may have no .ds-multi-popup
function chips_keys(field, mode, add, remove, placeholder) {
  const input = field.querySelector(".ds-multi-input");
  const tags = field.querySelector(".ds-multi-tags");
  const popup = field.querySelector(".ds-multi-popup");
  const chevron = field.querySelector(".ds-multi-chevron");
  const error = field.querySelector(".ds-field-err");
  const status = field.querySelector('[role="status"]');
  const label_of = (el) =>
    el.querySelector(".ds-tag-label, .ds-option-label").textContent.trim();
  const value_of = (el) => el.dataset.value ?? label_of(el);
  const sync = () => {
    if (tags.querySelector(".ds-tag:not(.ds-tag-fixed)")) input.removeAttribute("placeholder");
    else input.placeholder = placeholder;
  };
  const unhighlight = () => {
    for (const row of popup?.querySelectorAll(".ds-option[data-highlighted]") ?? []) {
      row.removeAttribute("data-highlighted");
    }
    input.removeAttribute("aria-activedescendant");
  };
  const empty = () => {
    input.value = "";
    unhighlight();
    // the page's filter reruns on the empty query
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  sync();
  // the message a refusal left: the next input clears the error only while
  // it still says that, so one the page wrote over it since stays
  let refused = null;
  input.addEventListener("input", () => {
    const ours = refused !== null && error.textContent === refused;
    refused = null;
    if (!ours) return;
    input.removeAttribute("aria-invalid");
    error.textContent = "";
    const ids = (input.getAttribute("aria-describedby") ?? "").split(" ");
    input.setAttribute("aria-describedby", ids.filter((id) => id !== error.id).join(" "));
  });
  input.addEventListener("keydown", (event) => {
    // keyCode 229: the Enter Safari sends to confirm an input method's
    // candidate, which can arrive with isComposing false
    if (event.isComposing || event.keyCode === 229) return;
    const comma = event.key === "," && mode === "free";
    if (event.key === "Enter" || comma) {
      event.preventDefault();
      // only rows in the list: the page removes the ones the query drops
      const row =
        comma || !popup || popup.hidden
          ? null
          : popup.querySelector(".ds-multi-list .ds-option[data-highlighted]");
      const value = row ? value_of(row) : mode === "free" ? input.value.trim() : "";
      if (!value) return;
      const same = [...tags.querySelectorAll(".ds-tag")].find(
        (tag) => value_of(tag).toLowerCase() === value.toLowerCase()
      );
      if (same) {
        status.textContent = `${label_of(same)} is already added`;
        empty();
        return;
      }
      if (add(value, row ? label_of(row) : value) === false) {
        refused = error.textContent;
        return;
      }
      empty();
      sync();
    } else if (event.key === "Backspace" && input.value === "") {
      const last = [...tags.querySelectorAll(".ds-tag:not(.ds-tag-fixed) button")].at(-1);
      if (!last) return;
      event.preventDefault();
      unhighlight();
      if (popup) {
        popup.hidden = true;
        input.setAttribute("aria-expanded", "false");
        chevron?.setAttribute("aria-expanded", "false");
      }
      last.focus();
    }
  });
  const drop = (button) => {
    remove(button.closest(".ds-tag"));
    sync();
    input.focus();
  };
  tags.addEventListener("keydown", (event) => {
    const button = event.target.closest("button");
    if (!button || (event.key !== "Backspace" && event.key !== "Delete")) return;
    event.preventDefault();
    drop(button);
  });
  tags.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button) drop(button);
  });
}
```

Keep focus in the input while the popup is open with the pointerdown script above.

## Accessibility

The input is a combobox named by its label, with `aria-expanded`, `aria-autocomplete="list"`, `aria-controls` naming the listbox and `aria-activedescendant` set to the highlighted row; the listbox is `aria-multiselectable="true"` and its options carry `aria-selected` (in the chips input each row adds one tag, so leave `aria-multiselectable` off). Put `aria-required="true"` on the input, never native `required`. Tab reaches every remove button, then the input. In `ds-multi-tags` the tags are a list a screen reader counts; a fixed tag is a list item with no button, so Tab and Backspace pass it by. The remove buttons and the chevron have a hit area of `--ds-hit-target`: 24px, 44px on a coarse pointer.

## Theming

Reads roles from `variables` (`--surface`, `--input`, `--input-hover`, `--ring`, `--destructive`, `--gray-2`, `--gray-3`, `--gray-6`, `--hairline`, `--gray-11`, `--gray-12`, `--popover`, `--secondary-hover`, `--secondary-active`, `--shadow-floating`, `--duration-fast`), so `data-theme`, `.dark` and `.light` recolor it. The spacing step, the type, the weight, the easing and the floating layer's z-index Tailwind owns are declared as `--ds-*` with the same values. They are in rem, so the field follows the reader's browser font size. Each rem size is declared as `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root and gets this size back (see the `variables` note). The field's 14px text is 16px on a coarse pointer.
