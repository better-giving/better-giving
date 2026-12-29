# file-dropzone-css

Registry item `file-dropzone-css` (files: `styles/file-dropzone-css.css`; depends on `variables`, `field-css`, `button-css`, `text-button-css`, `progress-css` and `ext-link-css`). Plain CSS: no Tailwind, no React, no Ark. The look of the `file-dropzone` item; the page brings the picker, the drop handling and the upload.

## Markup contract

Import `styles/variables.css`, `styles/field-css.css`, `styles/button-css.css`, `styles/text-button-css.css`, `styles/progress-css.css`, `styles/ext-link-css.css` and `styles/file-dropzone-css.css`.

```html
<div class="ds-field">
  <span class="ds-label" id="photo-label" data-required="false">Photo</span>
  <p class="ds-field-hint" id="photo-hint">Leave this empty to use the default image.</p>
  <div class="ds-dropzone" role="button" tabindex="0"
       aria-labelledby="photo-label" aria-describedby="photo-hint photo-facts">
    <svg aria-hidden="true"><!-- lucide image-up --></svg>
    <span class="ds-dropzone-title">Drop a photo here, or <span class="ds-dropzone-link">choose a file</span></span>
    <span class="ds-dropzone-touch ds-dropzone-link">Add photo</span>
    <div class="ds-dropzone-facts" id="photo-facts">
      <span class="ds-dropzone-types">PNG, JPEG or WebP<span class="ds-sr-only">. </span></span>
      <span class="ds-dropzone-sizes">
        <span class="ds-dropzone-limit">Up to 5 MB<span class="ds-sr-only">. </span></span>
        <span class="ds-dropzone-dimensions">At least 1200 px wide</span>
      </span>
    </div>
  </div>
  <input type="file" accept="image/png,image/jpeg,image/webp" tabindex="-1" aria-hidden="true" hidden>
  <p class="ds-field-err ds-dropzone-err" id="photo-err" role="alert"></p>
  <p class="ds-sr-only" role="status"></p>
</div>
```

- A field that takes any type outside `image/` (such as `application/pdf`) draws lucide `file-up` where the markup shows `image-up`, and `file-text` as the file row's glyph where an image field draws `file-image`.
- `ds-dropzone`: the area. It declares `--ds-dropzone-edge: 1px dashed var(--input-hover)` and draws its edge with it, on `--panel`, the control corner, at least 128px tall (112px under 640px), 20px by 16px padding (with the facts in it, 12px by 16px, or 4px over and 20px under in a circle; with or without them, 8px by 12px in a full-width shape under 640px), its rows centred 8px apart. A direct `svg` child is the 24px glyph. With the facts in it, a full-width area under 640px draws the glyph at 20px beside the prompt.
- `ds-dropzone-title`: the prompt, gray-12 at weight 500; `ds-dropzone-link` inside it the words that read as the action, `--link` at weight 600, not underlined (it is not a link).
- `ds-dropzone-touch`: use `ds-dropzone-link` on the same span for a short text prompt under 640px or on a coarse pointer. It replaces `ds-dropzone-title`. The entire area opens the picker.
- `ds-dropzone-file` holds the upload row. Put a 24px glyph first, then `ds-dropzone-name` with the name in a `<b>` and the size and upload status in a `<span>`. Add Cancel with `ds-text-btn`.
- `ds-dropzone-facts`: what the field takes, 12px on a 16px line, the last child of the empty area. `ds-dropzone-types` holds the file types in gray-12. `ds-dropzone-sizes` under it holds `ds-dropzone-limit` and `ds-dropzone-dimensions`, both gray-11 at the regular weight: 16px apart on one line, or a line each in a square or circle. Leave out the span of a fact the field does not have, and `ds-dropzone-sizes` when it would be empty. Put a hidden full stop after each fact but the last. Write “Best at” for advice and “At least” for a rule the page checks, and leave out the shape. In a circle keep to six types, or write “Any image” for `image/*`.
- A sentence of the page's own is `field-css`'s `ds-field-hint`, between the label and the area. It never repeats the facts.
- The message is `field-css`'s `ds-field-err` with `ds-dropzone-err`, directly under the area, always in the page and empty at rest (nothing between its tags); `ds-sr-only` is field-css's too. Put the words in a `<span>`. After a failed upload, a `ds-text-btn ds-text-btn-primary` Try again follows the span, 12px after it.
- `ds-dropzone-hint`: a hint under the area in place of the facts, `text-xs` gray-11, 8px below the message or the area. A page that has one can keep it.

## Held file

Use a file field whenever the picker accepts a type outside `image/`. Even if the user selects an image, keep this layout. Replace the empty area, its facts included, with the following group, and keep the picker, error, status and sentence in place. The name uses regular text. When the file has an address, the name is an `ext-link-css` link, with its external-link cue and the hidden new-tab announcement: the link color, underlined on hover and on keyboard focus.

```html
<div class="ds-dropzone-held" role="group" aria-labelledby="attachment-label"
     aria-describedby="attachment-hint">
  <a class="ds-ext-link ds-dropzone-held-name" href="https://files.example.org/report.pdf"
     target="_blank" rel="noopener noreferrer"><span title="Annual report.pdf">Annual report.pdf</span>&#x2060;<svg class="ds-ext-link-cue" aria-hidden="true"><!-- external-link --></svg><span class="ds-sr-only">, opens in a new tab</span></a>
  <div class="ds-dropzone-actions">
    <button class="ds-btn ds-btn-secondary ds-btn-sm" type="button" aria-label="Replace Attachment">
      <svg aria-hidden="true"><!-- file-up --></svg>Replace
    </button>
    <button class="ds-btn ds-btn-ghost ds-btn-sm" type="button" aria-label="Remove Attachment">
      <svg aria-hidden="true"><!-- trash-2 --></svg>Remove
    </button>
  </div>
</div>
```

Without a stored address use `<span class="ds-dropzone-held-name"><span title="Annual report.pdf">Annual report.pdf</span></span>` in place of the anchor. The inner span truncates long names. Keep the full name in its text and title.

## Image field

For image-only inputs set `--ds-dropzone-aspect` on the field and add `ds-dropzone-shaped` to `ds-dropzone` while empty and uploading. Use `4` or `16 / 9` for a full-width image. For a square, use `1` and add `ds-dropzone-square` to both the drop area and the image frame. Add `ds-dropzone-round` to both for a circle. Squares and circles are 192px across, 112px below 640px. With facts, add `ds-dropzone-square-fixed` beside `ds-dropzone-square` on the empty area, the area in flight and the image frame, which keeps all three at 192px on a phone; the facts do not fit at 112px. Give a square or circle a short touch prompt such as `<span class="ds-dropzone-touch ds-dropzone-link">Add logo</span>`.

Replace the area with this group when the app has a picture. The frame defaults to 16:9. The image covers it. Use the image's text alternative, or an empty `alt` for a decorative picture.

```html
<div class="ds-dropzone-preview" role="group" aria-labelledby="photo-label"
     aria-describedby="photo-hint">
  <div class="ds-dropzone-img">
    <img src="/photo.jpg" alt="A van loaded with boxes">
  </div>
  <div class="ds-dropzone-actions">
    <button class="ds-btn ds-btn-secondary ds-btn-sm" type="button" aria-label="Replace Photo">
      <svg aria-hidden="true"><!-- image-up --></svg>Replace
    </button>
    <button class="ds-btn ds-btn-secondary ds-btn-sm" type="button" aria-label="Crop Photo">
      <svg aria-hidden="true"><!-- crop --></svg>Crop
    </button>
    <button class="ds-btn ds-btn-ghost ds-btn-sm" type="button" aria-label="Remove Photo">
      <svg aria-hidden="true"><!-- trash-2 --></svg>Remove
    </button>
  </div>
</div>
```

A held picture has no box to turn red, so the `ds-field-err` after a `ds-dropzone-preview` has red words. Keep the two as siblings, the picture first.

Offer Crop when the app can open a crop dialog locked to this shape. Change the picture on save and keep it on cancel. Omit Remove if the app does not allow removal.

## Moving to the facts

1. Take out the `ds-dropzone-hint` paragraph and put the `ds-dropzone-facts` block in the empty area, after the touch prompt.
2. Point the area's `aria-describedby` at the block's id in place of the hint's.
3. Move a sentence that says anything else under the label as `ds-field-hint`, and put its id before the facts' id in `aria-describedby`.
4. Add `ds-dropzone-err` to the message and wrap its words in a `<span>`.
5. In a square or circle, add `ds-dropzone-square-fixed` in all three places.

Every rule for the facts needs one of these classes, so a page without them does not change.

## States

- The facts are in the page only while the area is empty: at rest, held over, disabled, refused or failed. When a file goes up or is held, take the block out with the prompt and drop its id from `aria-describedby`.
- The empty area uses `--gray-4` on hover and `--gray-5` on press, except when disabled or in flight.
- `:focus-visible`: the house ring, 2px of `--ring` 2px out.
- `data-dragging` on the area while a file is held over it: a 2px dashed `--ring` edge on `--secondary`, the title in accent-12, the padding 1px in so the box does not move. Set it on `dragenter`/`dragover` and remove it on `dragleave` and `drop`; write the drop line ("Drop the photo to upload") into the title.
- `aria-busy="true"` while the file goes up: a solid `--hairline` edge on `--card`, the rows from the start edge, `cursor: progress`. Give the area `role="group"` and `tabindex="-1"` then, and put the `ds-dropzone-file` row and a `progress-css` bar in it: `ds-progress` with a `ds-progress-track` named "Uploading <name>", `aria-valuenow` and `aria-valuetext="62%"`, and the `aria-hidden` `ds-progress-label`. Without progress events the bar is indeterminate (`data-state="indeterminate"`, see `progress-css`): no `aria-valuenow`, `aria-valuetext`, fill width or `ds-progress-label`, and the status reads `Uploading <name>`. In a shaped area show only the bar and Cancel directly below it. Omit the file row and visible percentage. The edge does not turn red then, so a message in the `ds-field-err` has red words.
- `aria-invalid="true"`: the `--destructive` edge, still dashed. Write the message into the `ds-field-err` and put its id first in the area's `aria-describedby` while it has words.
- `aria-disabled="true"`: opacity .6, `--gray-3`, `not-allowed`; keep `tabindex="0"` so the facts are read, and ignore presses and drops.
- A held group still takes replacement drops. Toggle `data-dragging` on it while dragging. On rejection, keep the current file, add `data-invalid` to `ds-dropzone-held`, announce the error, and put the message's id first in the group's `aria-describedby` while it has words. Keep the group out of the tab order and leave clicks on its background alone. Replace calls the hidden input's `click()`; Remove clears the file and moves focus to the empty area once it is back. A file picked from the focused area, or through Replace, unmounts what held focus: move focus to Cancel while it goes up, then to the new preview's Replace (or to the area if the upload fails).
- Empty the input's `value` before each `click()`, or picking the same file again (the retry after Cancel, Remove or a failed upload) fires no `change`. Take one file per drop; count `dataTransfer.files` before checking any file's type or size, and refuse a drop of more, every file of it, with a message ("Drop one file at a time.").

## Accessibility

- Give the empty area `role="button"` and `tabindex="0"`. Open the picker (the hidden input's `click()`) on Enter, Space and a press. Name it with the label (`aria-labelledby`) and describe it with the message, the sentence and the facts, in that order.
- Keep the file input out of the tab order and the accessibility tree: `tabindex="-1"`, `aria-hidden="true"`.
- Keep one `role="status"` region mounted and write into it: "Uploading harbor-van.jpg, 50%" at 25% steps, then "Uploaded harbor-van.jpg". A refused file's reason goes in the `role="alert"` message; to say the same reason again, replace the alert element rather than writing the same text into it.

## Moving to version 2

Keep one upload icon directly inside `ds-dropzone`. Remove the icon and button classes from `ds-dropzone-touch` and add `ds-dropzone-link` to it. Handle presses anywhere in the empty area.

Replace the old held file row and separate View link with `ds-dropzone-held` and `ds-dropzone-held-name`. Reserve `ds-dropzone-preview` for images and `ds-dropzone-file` for uploads. Include the field name after the verb in the accessible name of each action.

## Theming

Reads roles from `variables` (`--panel`, `--gray-3`, `--gray-4`, `--gray-5`, `--gray-11`, `--gray-12`, `--input-hover`, `--ring`, `--secondary`, `--accent-12`, `--card`, `--hairline`, `--destructive`, `--destructive-subtle-fg`, `--link`, `--radius`, `--duration-fast`), so `data-theme`, `.dark` and `.light` recolor it. The spacing step, type sizes, weights, the tight line and the easing Tailwind owns are declared on the classes as `--ds-*` with the same values. Those sizes are in rem, so the area and its text follow the reader's browser font size, while its edges stay in px. Each rem size is declared as `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). The 40rem query width stays in rem, since a media condition cannot read a custom property.
