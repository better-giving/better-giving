# locked-section-css

Registry item `locked-section-css` (files: `styles/locked-section-css.css`; depends on `variables` and `button-css`). Plain CSS: no Tailwind. A frosted pane over a section's fields that can't be used yet. It says what they need and gives one way out, and the fields show blurred behind it.

## Markup contract

Import `styles/variables.css`, `styles/button-css.css` and `styles/locked-section-css.css`. The first example also uses `card-css`.

In a card, `ds-locked` stands where the body does, and the body is `ds-card-body ds-locked-body`:

```html
<section class="ds-card">
  <header class="ds-card-header"><h2>Reminders</h2></header>
  <div class="ds-locked">
    <div class="ds-card-body ds-locked-body" inert>…the fields…</div>
    <div class="ds-locked-pane">
      <svg class="ds-locked-icon" aria-hidden="true">…lock…</svg>
      <p class="ds-locked-need">Reminders need at least one of these turned on</p>
      <ul class="ds-locked-list" role="list">
        <li class="ds-locked-item"><svg aria-hidden="true">…mail…</svg>Email</li>
        <li class="ds-locked-item"><img src="/chat.svg" alt="">Chat</li>
      </ul>
      <button type="button" class="ds-btn ds-btn-primary ds-btn-md ds-locked-action">Go to Channels</button>
    </div>
  </div>
</section>
```

Standing alone, the pane takes `ds-locked-pane-framed`. This one has no list, and a reader who can't act gets a note in the action's place:

```html
<h3>Reminders</h3>
<div class="ds-locked">
  <div class="ds-locked-body" inert>…the fields…</div>
  <div class="ds-locked-pane ds-locked-pane-framed">
    <svg class="ds-locked-icon" aria-hidden="true">…lock…</svg>
    <p class="ds-locked-need">Reminders need Email turned on</p>
    <p class="ds-locked-note">Ask an owner of this workspace to turn it on.</p>
  </div>
</div>
```

- `ds-locked`: the section. Its two children share one grid cell, so a pane taller than the fields makes the section taller and nothing is cut.
- `ds-locked-body`: the covered fields, with `inert`.
- `ds-locked-pane`: the frost, `--gray-3` at 60% over an 8px blur, 32px by 16px padding, its content centred both ways. It fills the section and draws no edge, so in a card the card's own edge and corner are its edge.
- `ds-locked-pane-framed`, with `ds-locked-pane`: a `--hairline` edge and the control corner, where there is no card. The space under the heading is the page's; 8px suits it.
- `ds-locked-icon`: the lock, 20px, in gray-11, 12px over the need.
- `ds-locked-need`: what the section needs, one sentence, up to 28rem wide. It leads the pane: 16px semibold in the display font, in gray-12.
- `ds-locked-list`: the things that would meet the need, 10px under it, optional. They wrap in a centred row, 20px apart. Under 40rem (640px) they are two columns, each name at its column's start. When only one thing would meet the need, name it there and leave out the list.
- `ds-locked-item`: one of them, 14px in gray-11, with a 16px mark (an `<svg>` or an `<img>`) on the first line of its name.
- `ds-locked-action`: the one way out, a `ds-btn`, 32px under what is above it, so it stands apart from the message. It is 36px tall, and 44px under 40rem. Use a `<button>` for a move on the same page and an `<a>` for another page.
- `ds-locked-note`: a sentence in the action's place, for a reader who can't act, 14px, up to 28rem wide. Under the need it is 10px down, in gray-11. Under a list it is 32px down, in gray-12, because it is the way out.

## Locking and unlocking

To unlock, take away the pane and the body's `inert`. The edge and the fill belong to the pane, so the section is left as it was.

- `inert` drops the focus. If the section can lock while the focus is in it, move the focus to the action, or to the section's heading (`tabindex="-1"`) when there is only a note.
- The action goes when the pane does. If the section can unlock while the focus is on the action, move the focus to the first field.
- Lock a section only while its fields are empty. A value under the frost can't be read or changed.
- `inert` takes nothing out of a form: the covered fields are still validated and still sent. An empty `required` one blocks the submit, and the browser can't focus it to say why. While the section is locked, take `required` off them, or set `disabled` on them, which also keeps them out of what is sent.

## Accessibility

- The covered body is `inert`, so Tab, a pointer and a screen reader skip it. The heading and the pane are not `inert`: keep both outside the body.
- Keep `role="list"`: Safari drops the list's meaning when the list has no bullets.
- The lock and the marks are decorative: `aria-hidden="true"` on an `<svg>`, `alt=""` on an `<img>`.
- The fields and their values are still in the page behind the blur, so never put a secret there.
- Under `prefers-reduced-transparency: reduce`, and in a browser without `backdrop-filter`, the pane is solid `--gray-3`. Under forced colors (Windows High Contrast) it is solid `Canvas`.
- The need, and a note under a list, are gray-12. The names, the lock, and a note right under the need are gray-11. In APCA, over the fill of a card or a field, gray-12 measures Lc 94 or more, and gray-11 Lc 70 or more in light and Lc 58 or more in dark. A field's label or text behind them lowers that by up to about 15. Keep solid buttons, pictures and other large fills out of the covered body: over a primary or destructive button gray-11 measures only Lc 33 to 54.

## Theming

Reads roles and scale steps from `variables` (`--gray-3`, `--gray-11`, `--gray-12`, `--hairline`, `--font-display`, `--radius-control`), so `data-theme`, `.dark` and `.light` recolor it. The spacing step, type sizes, weights and column width Tailwind owns are declared in the pane as `--ds-*` with the same values. The sizes are in rem, so the section follows the reader's browser font size, each as `calc(N * var(--ds-rem, 1rem))`; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note).
