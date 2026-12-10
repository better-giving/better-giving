# nav-list-css

Registry item `nav-list-css` (files: `styles/nav-list-css.css`; depends on `variables`, `lead-css` and `badge-css`). Plain CSS: no Tailwind, no build step. The look of the `nav-list` item for a page that has only `variables`.

## Markup contract

Import `styles/variables.css`, `styles/lead-css.css`, `styles/badge-css.css` and `styles/nav-list-css.css`.

The sidebar's rows, in groups:

```html
<nav class="ds-nav-list" aria-label="Sidebar">
  <ul class="ds-nav-group">
    <li>
      <a class="ds-nav-link" href="/inbox">
        <svg aria-hidden="true">…</svg>
        <span class="ds-nav-label ds-lead-row">
          <span>Inbox</span>
          <span class="ds-lead-1lh"><span class="ds-badge">12</span></span>
        </span>
        <span class="ds-nav-dot" aria-hidden="true"></span>
      </a>
    </li>
    <li><a class="ds-nav-link" href="/campaigns" aria-current="page">…</a></li>
    <li><a class="ds-nav-link" href="/applications" aria-current="true">…</a></li>
    <li><a class="ds-nav-link" href="/banking" aria-busy="true">…</a></li>
  </ul>
  <div class="ds-nav-group" role="group" aria-labelledby="nav-manage">
    <h2 class="ds-nav-title" id="nav-manage">Manage</h2>
    <ul>…</ul>
  </div>
</nav>
```

A parent row over a section's pages (Settings over Profile, Page, …), in a group's `<ul>`:

```html
<li>
  <a class="ds-nav-link ds-nav-parent" href="/settings/profile" aria-current="true" aria-expanded="true" aria-controls="settings-sections">
    <svg aria-hidden="true">…</svg>
    <span class="ds-nav-label ds-lead-row"><span>Settings</span></span>
    <svg class="ds-nav-chev" aria-hidden="true">…chevron-right…</svg>
  </a>
  <ul class="ds-nav-sub" id="settings-sections" aria-label="Settings sections">
    <li><a class="ds-nav-link ds-nav-sublink" href="/settings/profile" aria-current="page"><svg aria-hidden="true">…</svg><span class="ds-nav-label ds-lead-row"><span>Profile</span></span></a></li>
    …
  </ul>
</li>
```

A page's own section nav:

```html
<nav class="ds-nav-list ds-nav-list-section" aria-label="Settings sections">
  <ul>
    <li><a class="ds-nav-link" href="/settings/profile" aria-current="page"><span class="ds-nav-label ds-lead-row"><span>Profile</span></span></a></li>
    …
  </ul>
</nav>
```

- `ds-nav-list`: the `<nav>`, groups 20px apart. Name it with `aria-label`.
- `ds-nav-group`: a list of rows 2px apart, as a `<ul>`, or a `role="group"` wrapper holding a `ds-nav-title` heading (an `h2` naming the group: 12px, bold, uppercase on the label tracking, `--gray-11`) and its `<ul>`.
- `ds-nav-link`: a row, 36px (2.25rem) at least: 8px by 12px, 14px medium `--gray-12`, the 6px corner. A lucide glyph as its first child, an `<svg aria-hidden="true">`, is 16px in the label's ink, centred on the label's first line, 12px before it. A glyph may be an `<img alt="">` in the same 16px box: contained, `--radius` corner, no tint. Use transparent or already-rounded colour marks; a monochrome mark stays an `svg`. The row fill shows around it.
- `ds-nav-label`: the label, taking the rest of the row. Give it `ds-lead-row` too, so a count in a `ds-lead-1lh` box (a `ds-badge`) sits on the label's first line at the row's end when the label wraps. Draw the count only when it is above 0.
- A `ds-nav-link` on a `<button type="button">` is a row for a command beside the links (the `app-shell-css` New row): the same look, hover and press, the button's own margin, fill and centring reset, and its font and letter-spacing inherited, full width. Give it an `aria-label` only if its text does not name it, and `aria-haspopup`/`aria-expanded` when it opens a menu. Outside a `ds-nav-list`, put it in a container that declares the list's `--ds-*` values (`app-shell-css`'s shell does).
- `ds-nav-parent`: on a `ds-nav-link` to the parent's first child: a parent row over its children. Give it `aria-expanded` and `aria-controls` (the list's id); the page renders `aria-expanded="true"` and `aria-current="true"` while one of its children is the page or its ancestor, and `aria-expanded="false"` with no `aria-current` otherwise, from the route alone: a press follows the link and toggles nothing. Closed, the children are out of sight, so while one of them is `aria-busy="true"` (the first, after a press on the parent, or any other) the page puts `aria-busy="true"` on the parent's link too, and it takes the pending look; open, the child shows its own and the parent takes none. Open, it is 600 with no fill, and `aria-current="true"` inks it `--accent-11`, chevron too; its last child, a 16px chevron-right glyph with `ds-nav-chev`, turns down (it is mirrored under `dir="rtl"` while closed).
- `ds-nav-sub`: the parent's children, a `<ul>` right after the parent's link, named with `aria-label` ("Settings sections": a named list, not a second landmark). Rows 2px apart, 4px under the parent, with no indent, no padding and no edge, so the children's glyphs and labels sit on the top-level rows' edges and their fills are as wide. Hidden while the parent's link says `aria-expanded="false"`; a page that leaves the list out instead drops `aria-controls` with it.
- `ds-nav-sublink`: a child, on a `ds-nav-link`: `--gray-11` glyph and label at rest, `--gray-12` hovered or current.
- `ds-nav-dot`: an 8px `--primary` dot at the row's top end that stands in for the count. It is hidden, and shows under an ancestor with `data-collapsed`: the hook an app shell's icon-only rail uses, which draws the rest of that look (the label and the count out of sight but kept in the accessible name). Draw it with the count, `aria-hidden="true"`.
- `ds-nav-list-section`: the section variant. From 768px its list is the rows above, stacked, with the same states. Under 768px it is a sideways-scrolling row on a hairline, its end under a 28px fade (the left end under `dir="rtl"`), scrollbar hidden: the `<nav>` scrolls and its list, as wide as its links, draws the hairline, so the current link's underline covers it whole and the row never scrolls up and down; 44px links, 14px semibold `--gray-11`, the current one underlined 2px in `--primary` and inked `--accent-11`, the ancestor (`aria-current="true"`) inked `--accent-11` on a 2px `--accent-7` underline, no hover, press or pending fill. Centring the current link (or the ancestor, when no link is the page) in the row is the page's script; the React item does it.

## States

- Hovered (where the pointer can hover): `--gray-4`, except the current row and a pending one. Pressed: `--gray-5`, except the current row.
- Current, `aria-current="page"`: `--secondary-active`, hovered and pressed too (the section's narrow row: the underline above).
- Ancestor, `aria-current="true"`: the link whose page holds the page shown, an open `ds-nav-parent`, and an icon-only rail's link to a parent whose child is current (`app-shell-css`, under `data-collapsed`): glyph and label `--accent-11` at 600, no fill, `--gray-4` hovered with the ink kept.
- Pending, `aria-busy="true"`: the link's page is loading after a press. Unless it is the page: `--gray-5` (hovered too), glyph and label `--gray-11` over the ancestor's ink (an ancestor keeps its 600), `cursor: progress`; no opacity, no spinner, the name, the count and the focus ring kept. On `aria-current="page"` it changes nothing. The page sets it from its router's navigation and drops it when the page lands; nothing is announced.
- Inks: a top-level row and a parent, glyph and label `--gray-12` at rest, hovered or current; a `ds-nav-sublink`, `--gray-11` at rest and `--gray-12` hovered or current (the ancestor's and pending inks hold through a hover); the section variant's glyphs `--gray-11`, `--gray-12` on the current row and `--accent-11` on the ancestor from 768px. In the example theme's dark look a child's resting `--gray-11` on the sidebar's `--card` measures Lc 59.8, a miss pinned by name in the APCA ledger; pinned there too are the ancestor's `--accent-11` on `--card` in example dark and on `--gray-4` in both darks and on `--gray-5` pressed in both darks and default light (the sidebar's and, from 768px, the section variant's), pending's `--gray-11` on `--gray-5` in both darks, and the narrow ancestor's `--accent-7` underline on the page in both darks.
- Focus: a 2px `--ring` outline 2px inside the row, on every state.

## Accessibility

- Links, not tabs: the current page is `aria-current="page"`, a link whose page holds it `aria-current="true"`, a link whose page is loading `aria-busy="true"` with its name unchanged and no live region. Tab moves through them.
- A link's name is its label and its count; the glyph and the dot are `aria-hidden`.
- A parent is a link with `aria-expanded`, and `aria-current="true"` while open; its list is named, so it needs no landmark of its own.
- Under forced colors the fills and inks are gone, so a ring 2px inside marks each state by its shape, giving way to the focus ring while the row has focus: `aria-current="page"` a 2px solid `Highlight` ring, `aria-current="true"` a 2px dashed `Highlight` ring, `aria-busy="true"` (not on the page) a 2px dotted `CanvasText` ring, over the ancestor's. The narrow section row draws no ring: its underline is `Highlight` on the current link, dashed `Highlight` on the ancestor and `Canvas` on the others.

## Upgrading from 1.3

A rail parent already at `aria-current="true"` (the one `app-shell-css` draws) no longer carries the `--secondary-active` fill: it is inked as the ancestor, `--accent-11` at 600 with no fill, and needs no markup change. An open `ds-nav-parent` should carry `aria-current="true"` beside `aria-expanded="true"` to take the ancestor's ink; with `aria-expanded` alone it keeps its 600 and its `--gray-12` ink.

## Theming

Reads only roles and scale steps from `variables`, so `data-theme`, `.dark` and `.light` recolor it. The label tracking is `--ds-tracking-label` from `variables`, so an override of that role reaches the group titles too. The spacing step, the type sizes, the weights and the easing Tailwind owns are declared on `ds-nav-list` as `--ds-*` with the same values; the sizes are in rem, so the list follows the reader's browser font size. Each is `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). A test holds the look equal to the React `NavList` in light and dark, in the default and the example themes, at a desktop and a phone width.
