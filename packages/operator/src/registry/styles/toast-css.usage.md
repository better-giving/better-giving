# toast-css

Registry item `toast-css` (files: `styles/toast-css.css`; depends on `variables` and `bare-icon-button-css`). Plain CSS: no Tailwind. A short message in the corner that says how an action went and leaves by itself.

## Markup contract

Import `styles/variables.css`, `styles/bare-icon-button-css.css` and `styles/toast-css.css`.

```html
<section class="ds-toasts" aria-label="Notifications" aria-live="polite">
  <div class="ds-toast ds-toast-success">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>
    <p class="ds-toast-text">Changes saved</p>
    <button type="button" class="ds-icon-bare ds-icon-bare-sm" aria-label="Dismiss notification"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
  </div>
</section>
```

- `ds-toasts`: the region, one per page, a direct child of `<body>` and last in it, there from the start and empty until a toast is added. It is fixed 16px from the bottom and the inline end, 356px wide, or the screen less 16px a side. Empty, it draws nothing and lets presses through.
- `ds-toast`: one toast, as wide as its words up to the region, with a 1px `--hairline` edge that sets it off a dark page, where a shadow barely shows. The text wraps, and a long word breaks; the icon and the close stay on its first line, and the lines under it start at the icon's edge. `hidden` closes it with its exit.
- `ds-toast-success`, `ds-toast-error`, `ds-toast-info`: the icon's color, `--success`, `--destructive` or `--primary`. The icons are lucide's `circle-check`, `circle-alert` and `info`.
- `ds-toast-text`: the message, 14px on 20px.
- The close is `bare-icon-button-css`'s 16px button.

## When to use it

- A result that needs nothing more from the reader: this item.
- An error the reader has to fix: `field-css`'s error line under the field, or a `notice-card-css` on the page. A toast is gone before it can be acted on.

## Behavior

No script ships with the item. This one opens and closes toasts. Build a `ds-toast` element as in the markup above and call `show(toast)`:

```js
let last = document.activeElement; // where focus was before it went to a toast
document.addEventListener("focusin", (e) => {
  if (!e.target.closest(".ds-toasts")) last = e.target;
});
document.addEventListener("click", (e) => {
  const close = e.target.closest(".ds-toast > button");
  if (!close) return;
  if (close.matches(":focus-visible")) last?.focus({ preventScroll: true });
  close.parentElement.hidden = true;
});

function show(toast, region = document.querySelector("body > .ds-toasts")) {
  region.append(toast);
  leave(toast, toast.matches(".ds-toast-success") ? 2000 : 5000);
}
function leave(toast, ms) {
  setTimeout(() => {
    if (toast.parentElement?.matches(":hover, :focus-within")) leave(toast, 1000);
    else toast.hidden = true;
  }, ms);
}

// a toast that came with the page
addEventListener("load", () => {
  const toast = document.querySelector("template.toast")?.content.firstElementChild;
  if (toast) show(toast);
});
```

- **Closing by itself.** A success after 2 seconds, an error or info after 5: the defaults of Ark UI's toast (`@zag-js/toast` 1.41). While the pointer or focus is on any toast, all of them stay.
- **Several at once.** They stack 8px apart, the newest at the bottom. When the top one leaves, the others stay put.
- **From the server.** After a save that loads a new page, render the toast in a `<template class="toast">`, not in the region: a live region reads out what is added to it, not what the page arrived with. The script moves it in once the page has loaded. Send that page with `Cache-Control: no-store`, or going back to it can show the toast again.
- **Over an open dialog.** `showModal()` makes the rest of the page inert, so a toast in the page's region is under the scrim, cannot be pressed and is not read out. If the action closes the dialog, call `close()` first, then `setTimeout(show, 100, toast)`: screen readers need a moment to see the page's region again, and a toast added sooner may go unread. If the dialog stays open, give it a region of its own, empty, as the last child of the `<dialog>`, and pass that one: `show(toast, region)`. A toast there goes when the dialog closes.

## Accessibility

- A toast is read out when it is added, after what is being read, and takes no focus. An error is read the same way, so its icon says what it is: `role="img"` and `aria-label="Error"` on its `<svg>` in place of `aria-hidden`. Then "Error" comes before the message.
- The close is named "Dismiss notification". Closed from the keyboard, it sends focus back to where it was.
- With reduced motion the toast comes and goes with no visible movement: `--duration-fast` is 0.01ms there.
- Forced colors drop the shadow; the toast's 1px edge stays.

## Theming

Reads roles from `variables` (`--popover`, `--hairline`, `--gray-12`, `--success`, `--destructive`, `--primary`, `--radius-card`, `--shadow-floating`, `--duration-fast`), so `data-theme`, `.dark` and `.light` recolor it. The spacing step, type size, easing and z-index Tailwind owns are declared on the classes as `--ds-*` with the same values. The sizes are in rem, so the toast follows the reader's browser font size, each as `calc(N * var(--ds-rem, 1rem))`; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note).
