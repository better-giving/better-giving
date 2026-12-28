# option-row-css

Registry item `option-row-css` (files: `styles/option-row-css.css`; depends on `variables` and `badge-css`). Plain CSS: no Tailwind, no React, no script. A list of option rows to pick one from (a checkout's payment methods): each row a button with a logo, the option's name and a trailing slot for a cost, a saving, the chosen row's check, or a tag on a row that is off for a reason; `badge-css` draws the tag.

## Markup contract

Import `styles/variables.css`, `styles/badge-css.css` and `styles/option-row-css.css`:

```html
<ul class="ds-option-rows">
  <li>
    <button type="button" class="ds-option-row" aria-current="true" data-method="card">
      <span class="ds-option-row-logo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">…</svg></span>
      <span class="ds-option-row-name">Card</span>
      <svg class="ds-option-row-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>
    </button>
  </li>
  <li>
    <button type="button" class="ds-option-row" data-method="bank">
      <span class="ds-option-row-logo"><svg viewBox="0 0 24 24" …aria-hidden="true">…</svg></span>
      <span class="ds-option-row-name">Bank account</span>
      <span class="ds-option-row-meta ds-option-row-saving">Saves $2.40</span>
    </button>
  </li>
  <li>
    <button type="button" class="ds-option-row" data-method="apple-pay">
      <span class="ds-option-row-logo ds-option-row-logo-brand"><svg viewBox="0 0 73 73" fill="currentColor" aria-hidden="true">…apple.svg's path…</svg></span>
      <span class="ds-option-row-name">Apple Pay</span>
    </button>
  </li>
  <li>
    <button type="button" class="ds-option-row" data-method="paypal">
      <span class="ds-option-row-logo"><img src="./styles/payment-logos/paypal.svg" alt=""></span>
      <span class="ds-option-row-name">PayPal</span>
      <span class="ds-option-row-meta">$0.78 more</span>
    </button>
  </li>
  <li>
    <button type="button" class="ds-option-row" aria-disabled="true" aria-label="Venmo, available for USD gifts only" data-method="venmo">
      <span class="ds-option-row-logo"><img src="./styles/payment-logos/venmo.svg" alt=""></span>
      <span class="ds-option-row-name">Venmo</span>
      <span class="ds-badge ds-badge-quiet">USD only</span>
    </button>
  </li>
</ul>

<script type="module">
  const list = document.querySelector(".ds-option-rows");
  list.addEventListener("click", (e) => {
    const row = e.target.closest(".ds-option-row");
    if (!row || row.getAttribute("aria-disabled") === "true") return;
    for (const r of list.querySelectorAll(".ds-option-row")) r.removeAttribute("aria-current");
    row.setAttribute("aria-current", "true");
    // …the page's own pick: set the method, close the sheet
  });
</script>
```

- `ds-option-rows` is the list (`ul`): no bullets and no spacing of its own. The rows touch, with nothing drawn between them, so no strip between two of them takes a press for neither. Put a heading or a sheet's title before it; it carries no outer margin, so the page places it.
- `ds-option-row` is a `<button type="button">` filling its `li`. Its hover and press fill reach 8px past the list's sides, so the list needs 8px of room on each side (a sheet's or card's own padding); the logo, name and tag stay on the list's own edges.
- `ds-option-row-logo` is the first child: a 32px column with the mark at its start, 20px tall, its width from its view box. An `<img>` from `payment-logos` (`alt=""`: the name beside it says it), or an inlined `<svg>` with `aria-hidden="true"`: a generic glyph (a card, a bank, stocks) takes the column's `--gray-11`.
- `ds-option-row-logo-brand` goes on the logo column beside `ds-option-row-logo` when it holds a single-colour brand mark that fills with `currentColor`: the Apple mark, inlined (paste `apple.svg`'s markup rather than use an `<img>`: as an image it draws black, which does not read in dark). The mark then takes the name's ink, `--gray-12`, and on an off row the off name's `--gray-11` under the same greying. Leave it off generic glyphs, and off multi-colour marks (Google, PayPal), which keep their own colours either way.
- `ds-option-row-name` is the option's name, which takes the row's remaining width and wraps if it must.
- The trailing slot is the last child, one of:
  - `ds-option-row-meta`: a cost ("$0.78 more", "No fee") at 14px in `--gray-11`, on one line with tabular figures. Add `ds-option-row-saving` for a saving ("Saves $2.40"), in `--success-subtle-fg`.
  - `ds-option-row-check`: the chosen row's 18px check (`aria-hidden="true"`), in `--accent-11`.
  - a `badge-css` tag, `ds-badge ds-badge-quiet`, on a row that is off ("USD only"): in capitals on the badge tracking role (`--ds-tracking-badge`), so write it in sentence case and let the stylesheet set it.
  - nothing.

## States

- Chosen: `aria-current="true"` on the one chosen row, with `ds-option-row-check` in its trailing slot. `aria-current` and not `aria-pressed`: the rows are one pick in a set (the payment method), and pressing the chosen row again picks it again; it never turns off. `aria-pressed` would announce each row as an on/off toggle that a second press undoes, which these are not. Screen readers read the chosen row as "current". The row takes no fill; the check marks it.
- Off with a reason: `aria-disabled="true"` (not `disabled`, so it stays in the tab order and its reason is heard), and the reason in its accessible name through `aria-label`, starting with the visible name ("Venmo, available for USD gifts only"). Its name turns `--gray-11`, its logo grey (`grayscale(100%)` at the registry's disabled opacity, 0.6), the trailing slot holds the quiet tag, the cursor is `not-allowed`, and it takes no hover or press fill. No destructive tone: it is not an error. CSS does not stop the press: the page's click handler returns on `aria-disabled="true"`, as in the markup above, so a click, Enter or Space does nothing.
- Hover (a fine pointer only): `--gray-4`. Press: `--gray-5`, on touch too. The steps a menu row and a nav link take.
- Focus: the 2px `--ring` drawn 2px inside the row's edge, on its `--radius` corner.

## Look

- A row is at least 48px tall (6px above and below a 24px line, more if the name wraps): taller than the 44px tap minimum. 12px between the logo column, the name and the trailing slot.
- The name is 16px, line height 1.5, weight 400 in `--gray-12`, in the body face.
- Under forced colors the off row's name and tag draw in `GrayText`, the chosen row is told by its check (a shape, not a colour), and a hovered row by a 2px `CanvasText` ring inside its edge, since the fill drops.

## Theming

Reads only roles and scale steps from `variables` (`--gray-12`, `--gray-11`, `--gray-5`, `--gray-4`, `--accent-11`, `--success-subtle-fg`, `--ring`, `--radius`, `--font-body`, `--ds-tracking-badge`), so `data-theme`, `.dark` and `.light` recolor it. The spacing step, the type sizes, line heights and the weight Tailwind owns are declared on the parts as `--ds-spacing`, `--ds-text-base`, `--ds-text-base-lh`, `--ds-text-sm`, `--ds-text-sm-lh` and `--ds-font-weight-normal` with the same values. The sizes are in rem, so the rows follow the reader's browser font size; each is `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset, and an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). A test holds the look in light and dark, in the default and the example themes.

The page still decides: the options and their order, each row's mark, which row is chosen, which are off and the reason each gives, the costs, and what a pick does (set the method, close a sheet).
