# card-css

Registry item `card-css` (files: `styles/card-css.css`; depends on `variables`). Plain CSS: no Tailwind. The look of the `card` item.

A card separates a group from its siblings. A group alone on its page or section gets no card; two or more groups each get one. Never put a card inside a card: a group inside a carded group gets none. Data tables (the `table-css` item) and state cards (the `state-card-css` item) are already their own cards and must never be enclosed in a `ds-card`: keep the heading group (heading, description, links, actions) outside the table or state card, 12px (`0.75rem`) from its edge, with the heading and description 4px (`0.25rem`) apart and no margins of their own. In an embed that sets `--ds-rem`, write them as `calc(0.75 * var(--ds-rem, 1rem))` and `calc(0.25 * var(--ds-rem, 1rem))`. For a titled form group use `form-section` (`form-section-css`), which takes `card` and draws the card or not.

## Markup contract

Import `styles/variables.css` and `styles/card-css.css`:

```html
<section class="ds-card">
  <header class="ds-card-header"><h2>Plan</h2></header>
  <div class="ds-card-body">Seats, billing and usage.</div>
  <footer class="ds-card-footer"><button type="button">Upgrade</button></footer>
</section>
```

- `ds-card`: the container on the 12px corner, the card fill and a hairline edge, no shadow. It clips overflow so a fill or a picture flush to its edge stays inside the corner.
- `ds-card-header`: 24px in from the sides (16px on a phone, below), 20px under the card's edge, and 16px over whatever follows it. Something flush under it, such as a full-width pane or a picture, needs no spacing of its own. A heading anywhere inside it has no margin and takes the header's size and line-height, in the display face at 700, so the header is the same height with or without a CSS reset. For a heading size, give the heading a class of your own, declared after `card-css.css`; beside a `ds-card-status`, size the header instead (below).
- `ds-card-status`: the box for a status, badge, count or icon beside text that can wrap (below).
- `ds-card-body`: 24px by 20px padding. Straight after a header, or as the first child of an element that is (a `<form>` around the body and the footer), it drops its top padding, so the header's 16px is the whole gap. In a deeper wrapper, or one with a fill of its own, set the padding yourself.
- `ds-card-footer`: the actions row, a flex row with a 12px gap, 20px over the card's edge. It sits 40px under a body's last field, twice the 20px between two fields, and 16px under a header or anything flush over it. A `<form>` around the footer alone changes none of this. With nothing over it in the card, the footer has 20px over it too. No line or fill: the space sets the actions apart.
- Hidden inputs change none of these gaps while nothing comes before the header or after the footer, except one between the header and a `<form>` around the body: the body then keeps its 20px, so it starts 36px under the header's text. Put that input inside the `<form>`. A `<form>` holding nothing but hidden inputs counts as something flush.
- Under 40rem (640px) the header, body and footer are 16px in from the sides, with the same space above and below, as the React card is under Tailwind's `sm`.
- Use the slots you need. Use `<section>`, `<header>`, `<footer>` as above, or `<div>` for any of them.

### A status beside text that can wrap

A status, badge, count or icon beside text that can wrap sits on the text's first line, not in the middle of the block:

```html
<header class="ds-card-header title-lg">
  <h2>Food bank winter drive for families</h2>
  <span class="ds-card-status"><span>Ends soon</span></span>
</header>
```

- `ds-card-status` is a flex box exactly one line tall (`block-size: 1lh`), the mark centred in it, kept at its own width, several marks 8px apart. It is the `lead-css` item's box under the card's name. `1lh` is the box's own line-height, which it inherits from its row.
- A `ds-card-header` with a `ds-card-status` as a direct child is the row: a flex row aligned to the start (`align-items: flex-start`), the title first and the status at the end, 8px apart. A one-line title looks as a centred row would; a wrapped one keeps the mark on its first line. Don't centre that row's items: it centres the box against the whole title again.
- Over plain text or a list of names in gray-12, make the title 18px (`title-lg` above): at 16px over 14px only its weight sets it apart. A 16px title is enough over gray text, labelled rows, form fields or a large figure.
- Give the title's size to the header (a class of your own, `title-lg` above, setting `font-size` and `line-height`), not to the heading. The heading and the box then inherit the same size and line-height, so the box is one of the title's lines tall. A size on the heading alone gives it a taller line than the box, and the mark sits high.
- Any row of yours does the same: add the `lead-css` item and use its row and box classes (its note), the text's size set on the row.
- The mark is yours: a badge from the `badge-css` item (add it alongside), a count or an icon. The plain `<span>Ends soon</span>` above stands in for it. `card-css` draws only the box around it.

### Create card

- `ds-card-create`: the card that starts making a new one, on an `<a href>` or a `<button type="button">`, with an icon (an inline `<svg aria-hidden="true">`, drawn at 20px; a class on the icon can size it instead, wherever its stylesheet loads) before the label. The 12px corner, a 1px dashed `--input` edge and no fill; the label in the display face at 700 and 16px, centred under the icon. In a grid it stretches to the row's height; alone, or in one column, it is at least 96px.

```html
<div class="grid">
  <section class="ds-card">…</section>
  <a class="ds-card-create" href="/projects/new">
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M12 5v14"/></svg>
    New project
  </a>
</div>
```

- Its states come from the class: hover fills `--gray-4` and turns the edge `--input-hover`, inside `@media (hover: hover) and (pointer: fine)`; pressed fills `--gray-5`, with no nudge; `:focus-visible` draws a 2px `--ring` outline 2px out.
- Disabled is `aria-disabled="true"`, never the native attribute, so it stays focusable and a reason beside it (`aria-describedby`) can be read: `--gray-3` fill, `--hairline` edge, `--gray-11` ink, a not-allowed cursor. On a `<button>`, stop the click in script. On an `<a>`, the class takes the pointer off it, and the attribute alone does not stop Enter: stop it in script, or drop the `href`.

## Accessibility

Give a section card a heading, or an `aria-label`, so it is a named region. A content card is not interactive. `ds-card-create` is: its own text is its name, so the icon carries `aria-hidden="true"`, and the label says what it creates ("New project", not "Add").

## Theming

Reads roles from `variables` (`--card`, `--hairline`, `--radius-card`, and `--input`, `--input-hover`, `--ring` for `ds-card-create`), so `data-theme`, `.dark` and `.light` recolor it. The spacing step Tailwind owns is declared on each class as `--ds-spacing` with the same value; `ds-card-create` also declares the base type size and the ease-in-out curve as `--ds-*`. It and `--radius-card` are in rem, so the card's padding follows the reader's browser font size. A test holds the look equal to the React `card`, and `ds-card-create` to `CardCreate` at rest, hovered, pressed, focused and disabled, in light and dark, in the default and example themes. Each of those rem sizes is declared as `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root and gets this size back (see the `variables` note). The corner comes from `variables` and stays in rem.
