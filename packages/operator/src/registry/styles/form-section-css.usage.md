# form-section-css

Registry item `form-section-css` (files: `styles/form-section-css.css`; depends on `variables`, `card-css` and `field-css`, which supplies the hidden-title class). Plain CSS: no Tailwind. The look of the `form-section` item.

A titled group of form fields that wears a card only when it has siblings. A card separates a group from its siblings, so a group alone on its page or section gets no card, and two or more groups each get one.

## Markup contract

Import `styles/variables.css`, `styles/field-css.css`, `styles/card-css.css`, then `styles/form-section-css.css` (after the card, so its heading size wins).

```html
<!-- alone: no card, capped by a class of yours at 42rem -->
<section class="ds-form-section page-narrow" aria-labelledby="bank-t">
  <div class="ds-form-section-head">
    <h2 id="bank-t">Bank account details</h2>
    <p class="ds-form-section-desc">Payouts are sent to this account.</p>
  </div>
  <div class="ds-form-section-body">
    <form id="bank" class="ds-form-section-body">…fields…</form>
  </div>
  <div class="ds-form-section-actions">
    <button type="button" class="ds-btn ds-btn-secondary">Cancel</button>
    <button type="submit" form="bank" class="ds-btn ds-btn-primary">Add bank account</button>
  </div>
</section>

<!-- one of several: a card each -->
<section class="ds-card" aria-labelledby="basics-t">
  <header class="ds-card-header">
    <div class="ds-form-section-head">
      <h2 id="basics-t">Basics</h2>
      <p class="ds-form-section-desc">Shown on your public page.</p>
    </div>
  </header>
  <div class="ds-card-body ds-form-section-body">…fields…</div>
  <footer class="ds-card-footer ds-form-section-actions">…buttons…</footer>
</section>
```

- `ds-form-section`: the cardless root, a grid with 24px between the head and the body and 40px between the body and the actions, no width of its own (a lone section on a wide page gets a `max-width: 42rem` class of yours).
- `ds-form-section-head`: one grid child holding the heading and `ds-form-section-desc`, 4px apart. The heading is the display face at 700 and has no margin: h2 is 18px on a 28px line, h3 16px on 24px, in a card or not. Draw the head only when there is a visible title or a description.
- `ds-form-section-desc`: the description, 14px in `--gray-11`.
- `ds-form-section-body`: the fields, a grid with a 20px gap. In a card, put it on the `ds-card-body` as well. Your own `<form>` sits inside it, as in the React item's `children`; give the form `ds-form-section-body` too so its fields are 20px apart.
- `ds-form-section-actions`: the save row, a flex row end-aligned with 12px between buttons. In a card it goes on the `ds-card-footer`. Under 48rem (768px) the buttons share the row, the last, the primary, about twice as wide as the one beside it, a label never wrapping (a longer one takes the room it needs); a pair that cannot fit wraps and stacks full width. Draw it only when there are actions.
- A hidden title is `class="ds-sr-only"` on the heading (`field-css`). With no description, leave the head out: the heading is the section's first child, and in a card there is no `ds-card-header`.
- Never put a card inside a card: a group inside a carded group gets none.

The buttons in the examples are `button-css` ones (`ds-btn`); add that item for them.

## Accessibility

Name the section with `aria-labelledby` pointing at its heading, even when the heading is `ds-sr-only`. The submit button names a form outside its footer with `form="id"`.

## Theming

Reads roles from `variables` and `card-css`, so `data-theme`, `.dark` and `.light` recolor it. The spacing step, the type sizes and the 48rem breakpoint (Tailwind's md) are declared as `--ds-*` with the same values, and a test holds them equal; the sizes are in rem, so they follow the reader's browser font size, each as `calc(N * var(--ds-rem, 1rem))` (see the `variables` note). A test holds the look equal to the React `form-section` in light and dark, in the default and example themes, at 1440 and 375.
