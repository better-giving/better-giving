# app-shell-css

Registry item `app-shell-css` (files: `styles/app-shell-css.css`; depends on `variables`, `nav-list-css`, `site-nav-css`, `avatar-css`, `menu-css`, `bare-icon-button-css` and `button-css`). Plain CSS: no Tailwind, no React. The look of the `app-shell` item for a page that has only `variables`.

## Markup contract

Import `styles/variables.css`, `styles/lead-css.css`, `styles/badge-css.css`, `styles/nav-list-css.css` (the links and New's row), `styles/button-css.css` (the menu button), `styles/site-nav-css.css` (the skip link's chip), `styles/bare-icon-button-css.css`, `styles/avatar-css.css` and `styles/menu-css.css` (the toggle, the rail's search and New, the drawer's close, the account and its menu, New's menu), `styles/app-shell-css.css` and (when showing a route-load line) `styles/top-bar-css.css`.

```html
<div class="ds-shell">                       <!-- data-collapsed: the rail -->
  <a class="ds-site-nav-skip" href="#main">Skip to content</a>
  <aside class="ds-shell-sidebar" id="sidebar">
    <div class="ds-shell-head">
      <div class="ds-shell-mark"><a href="/" aria-label="Home"><img src="…" alt="" height="36"></a></div>
      <button type="button" class="ds-icon-bare ds-shell-toggle" aria-label="Collapse sidebar"
              aria-expanded="true" aria-controls="sidebar"><svg aria-hidden="true">…</svg></button>
    </div>
    <div class="ds-shell-tools">                <!-- optional: search, New, or both -->
      <button type="button" class="ds-shell-search"><svg aria-hidden="true">…</svg><span>Search supporters, gifts</span></button>
      <span class="ds-shell-rail-tool">
        <button type="button" class="ds-icon-bare ds-icon-bare-sm" aria-label="Search supporters, gifts"><svg aria-hidden="true">…</svg></button>
      </span>
      <button type="button" class="ds-nav-link ds-shell-create" aria-haspopup="menu" aria-expanded="false">
        <svg aria-hidden="true">…</svg><span class="ds-nav-label">New</span>
      </button>
      <span class="ds-shell-rail-tool">
        <button type="button" class="ds-icon-bare ds-icon-bare-sm" aria-label="New" aria-haspopup="menu" aria-expanded="false"><svg aria-hidden="true">…</svg></button>
      </span>
    </div>
    <nav class="ds-nav-list ds-shell-nav" aria-label="Sidebar">…</nav>
    <div class="ds-shell-account">
      <button type="button" class="ds-shell-account-btn" aria-haspopup="menu" aria-expanded="false">
        <span class="ds-avatar" aria-hidden="true"><span aria-hidden="true">AL</span></span>
        <span class="ds-shell-account-text">
          <span class="ds-shell-account-name">Amara Lindqvist</span>
          <span class="ds-shell-account-org">Greenfield Food Bank</span>
        </span>
        <svg aria-hidden="true">…</svg>
      </button>
    </div>
  </aside>
  <header class="ds-shell-bar">
    <button type="button" class="ds-btn ds-btn-ghost ds-btn-icon" aria-label="Menu"
            aria-expanded="false" aria-controls="drawer"><svg aria-hidden="true">…</svg></button>
    <p class="ds-shell-bar-title">Campaigns</p> <!-- optional -->
  </header>
  <main class="ds-shell-main" id="main" tabindex="-1">
    <div class="ds-route-progress" role="progressbar" aria-label="Loading page"
         aria-valuemin="0" aria-valuemax="100" aria-valuenow="45" style="--ds-route-progress: 45%">…</div> <!-- optional (top-bar-css) -->
    …
  </main>
  <footer class="ds-shell-footer">           <!-- optional: the app's footer line -->
    <span>© 2026 Greenfield Food Bank</span>
    <a href="/terms">Terms</a>
    <a href="/privacy">Privacy</a>
    <a href="/help">Help centre</a>
  </footer>
  <dialog class="ds-shell-drawer" id="drawer" aria-label="Menu">
    <div class="ds-shell-head">
      <div class="ds-shell-mark">…</div>
      <button type="button" class="ds-icon-bare" aria-label="Close menu" autofocus>…</button>
    </div>
    <div class="ds-shell-tools">…</div>       <!-- search and New in full: no ds-shell-rail-tool -->
    <nav class="ds-nav-list ds-shell-nav" aria-label="Sidebar">…</nav>
    <div class="ds-shell-account">…</div>
  </dialog>
</div>
```

- `ds-shell`: the root, a grid at least the viewport tall on `--background`: from 48rem its rows are `<main>` (`minmax(0, 1fr)`) and the footer (`auto`, empty without one); under 48rem its rows are the mobile bar (`--ds-bar-h`), `<main>` (`minmax(0, 1fr)`) and the footer (`auto`). It declares `--ds-sidebar-w` (16rem), `--ds-sidebar-w-collapsed` (3.5rem), `--ds-bar-h` (4rem) and `--ds-footer-h`, the footer's height: 0 without a `ds-shell-footer` child, one 44px line with one, and what the footer measures once the script under Behavior sets it. `data-collapsed` on it is the icon-only rail; the sidebar's column eases between the two widths over `--duration-slow` on `--ds-ease-in-out` (the theme's `--ease-in-out`). Under 48rem it is one column.
- `ds-site-nav-skip` (`site-nav-css`): the skip link, first, hidden until focused, then a chip at the top start; it moves focus to `<main>`.
- `ds-shell-sidebar`: the sidebar, the first column across all rows (`grid-row: 1 / -1`), the viewport's height and pinned, on `--card`, with no line on its end edge: its fill marks it, and forced colors, which drop the fill, draw a 1px line there. Not drawn under 48rem.
- `ds-shell-head`: the bar's height, in the sidebar and in the drawer alike (the drawer declares `--ds-bar-h` too). `ds-shell-mark` at the start, 16px in (the app's mark, linking home; the registry ships no logo), then the `ds-icon-bare` at the end (`margin-inline-start: auto`): in the sidebar the collapse toggle, 18px in and at least 12px past the mark; in the drawer the close button, 16px in and at least 8px past the mark.
- `ds-shell-mark`: as wide as the mark (`flex: 0 1 auto`, `min-inline-size: 0`), and narrower when the head has less room (about 190px in the sidebar, 227px in the drawer), so the button never leaves the end or covers it: an `img` in it scales down, whole, on its start edge (`max-inline-size: 100%`, `object-fit: contain`), and a word ends in an ellipsis. The box clips, yet holds 6px of room around the link (padding, taken back by a negative margin), so the link's keyboard focus ring (2px, 2px off) shows whole. In the sidebar it fades out over `--duration-fast` from the collapse and back in after `--duration-slow` on expand, once the head is done growing.
- `ds-shell-toggle` on a 20px `ds-icon-bare` (`bare-icon-button-css`, lucide's `panel-left`) last in the sidebar's head: the collapse toggle, its centre 28px from the sidebar's end while open and on the rail's 28px line as a rail (the same button, anchored to the same end), keeping the resting and hover inks (`--gray-11`, `--gray-12` hovered) whether the sidebar is open or a rail: `app-shell-css` outranks `bare-icon-button-css`'s held-open accent and forced-colors ring on `.ds-shell .ds-shell-toggle` alone, so every other `ds-icon-bare` keeps them. It leaves with the sidebar under 48rem, where the menu button takes the mobile bar's start.
- `ds-shell-tools` (optional): under the head, 8px in and over and 12px under, its controls 4px apart. Leave it out when the app has neither search nor New: no block, no room for one. Each control may come alone.
  - `ds-shell-search` on a `<button>`: 36px, on `--surface` with a 1px `--input` edge and the control corner, lucide's `search` at 16px and its text at 14px in `--gray-11` cut with an ellipsis, its glyph 20px in, on the links' glyph line; the edge `--input-hover` hovered where the pointer can hover, the fill `--gray-3` pressed, the 2px ring 2px out on focus. It opens the app's own search.
  - `ds-shell-create` on a `nav-list-css` `ds-nav-link` `<button>` (lucide's `plus` and a `ds-nav-label`): New, the row's look; its label and `ds-shell-search`'s have no "…", even though they open a menu or a dialog; with a menu it announces `aria-haspopup="menu"` and keeps `aria-expanded`, `--gray-5` while that is `true` (a `Highlight` ring 2px inside under forced colors).
  - `ds-shell-rail-tool`, after each one in the sidebar (not in the drawer): its glyph alone on a 16px `ds-icon-bare ds-icon-bare-sm`, named like it, shown only in the rail.
- `ds-shell-nav`, on the `ds-nav-list` (`nav-list-css`): the links, scrolling their own height, 8px over and in, 16px under.
- `ds-shell-account`: the foot, 12px over and under and 8px in, with a 1px `--hairline` over it while more links are below it. At the links' end, or when they all fit, the line is transparent and the 1px stays, so nothing moves. It follows `ds-shell-nav`, in the sidebar and in the drawer each its own, so both stay direct children of the panel. A browser without scroll timelines draws the line all the time, and so do forced colors. `ds-shell-account-btn`, 8px by 4px inside, holds a 32px `ds-avatar`, `ds-shell-account-text` (`ds-shell-account-name` 14px semibold, `ds-shell-account-org` 12px `--gray-11`, each on one line) and lucide's `chevrons-up-down`; `--gray-4` hovered where the pointer can hover, `--gray-5` with `aria-expanded="true"`, the ring 2px inside. It opens a `ds-menu` (`menu-css`) above it, starts aligned.
- `ds-shell-mark-rail`: not drawn since 3.0 (`display: none`), so a 2.x page that still has one shows nothing there; delete it.
- `ds-shell-bar`: `<header>` shown under 48rem only (`display: none` from 48rem), sticky at the top above the page (`z-sticky`), `--ds-bar-h` (4rem) tall on `--background`, 12px inline padding and an 8px gap. A 1px `--hairline` shows under it while content is scrolled under it and is transparent at the top, the 1px kept, so nothing moves. It follows the box the bar is pinned in: the page, or a wrapper that scrolls. A browser without scroll timelines draws the line all the time, and so do forced colors. It holds a 36px `ds-btn ds-btn-ghost ds-btn-icon` menu button (lucide's `menu`) opening the drawer, and an optional `ds-shell-bar-title` (`<p>` in `--font-display`, 16px bold `--gray-12`, truncated on one line).
  - While the bar shows, the page keeps 7rem of `scroll-padding-block-start` on the root, so a field focused by code stops clear of the bar, its label too, and a linked heading stops 3rem below it. The app needs none of its own: drop a `scroll-padding-top` on `html`, or a `scroll-margin` on fields and rows, that made room for the bar under 48rem (a margin adds to the padding). With something of the app's own pinned under the bar, what scrolls below it needs `scroll-margin-block-start: calc(var(--ds-bar-h) + <its height> + 3rem - var(--ds-scroll-pad, 0px))`: 3rem is the label's room, and the root already keeps the last part. The pinned part also needs `:root:has(<its selector> :focus) { --ds-scroll-pad: 0px; }`, or focus and typing inside it move the page. With a checklist in the shell, update `checklist-css` to 1.1.3 or later in the same step.
- `ds-shell-main`: `<main>`, 24px by 20px, 32px by 40px from 48rem, its blocks 20px apart. It sets `--ds-page-min: 0px` and `--ds-view-h` (`100dvh` less `--ds-bar-h` and `--ds-footer-h`), and from 48rem sets `--ds-bar-h` to `0px`, so `--ds-view-h` is `100dvh` less `--ds-footer-h` and a page state in it fills and centres in the view from the top edge to the footer; under 48rem `--ds-view-h` subtracts both the mobile bar and `--ds-footer-h`. A direct-child `ds-route-progress` (optional, from `top-bar-css`) stays `position: fixed` across the top of the view, starting at `--ds-sidebar-w` from 48rem.
- `ds-shell-footer` (optional): a `<footer>` after `<main>`, the content column's last row: at the foot of the view on a short page, as `<main>` takes the rest, and after the content on a long one. A wrapping row of the app's items (a copyright, its links), 20px apart and 4px between lines, 14px on a 20px line in `--gray-11`, inset like `<main>` (20px, 40px from 48rem), 24px under, nothing over; no hairline, no fill. Its links lead the text beside them in `--gray-12`, with no underline until hovered (where the pointer can hover and is fine); the 2px `--ring` outline 2px out on the control corner when focused. The app decides what it holds; each child is one item.
- `ds-shell-drawer`: a native `<dialog>` holding a second copy of the head (with a close button, lucide's `x`), the tools, the links and the account: 18rem or 85% of the viewport, the full height at the inline start, on `--card` with `--shadow-floating`, over the `--overlay` scrim, which marks its edge (forced colors, which drop the dimming, draw a 1px line there). It slides in from its own edge over `--duration-base` and back; closed, the browser keeps it off the page. Open, it carries no translate, so a `position: fixed` panel inside, such as a `menu-css` panel without `popover`, is placed against the viewport and not moved with the drawer.
- A parent row (`nav-list-css`'s `ds-nav-parent` over its `ds-nav-sub`) is a link over its list in the open sidebar and in the drawer. For the rail, its `<li>` also holds, after the list, the two parts the rail draws in its place, both hidden everywhere else:

  ```html
  <li>
    <a class="ds-nav-link ds-nav-parent" href="/settings/profile" aria-current="true" aria-expanded="true" aria-controls="settings-sections">…</a>
    <ul class="ds-nav-sub" id="settings-sections" aria-label="Settings sections">…</ul>
    <a class="ds-nav-link ds-shell-rail-parent" href="/settings/profile" aria-current="true"
       aria-expanded="false" aria-controls="settings-flyout">
      <svg aria-hidden="true">…</svg>
      <span class="ds-nav-label">Settings</span>
    </a>
    <nav class="ds-shell-flyout" id="settings-flyout" aria-label="Settings sections">
      <p class="ds-shell-flyout-title" aria-hidden="true">Settings</p>
      <ul>
        <li><a class="ds-nav-link ds-nav-sublink" href="/settings/profile">…</a></li>
        <li><a class="ds-nav-link ds-nav-sublink" href="/settings/notifications" aria-current="page">…</a></li>
        …
      </ul>
    </nav>
  </li>
  ```

  `ds-shell-rail-parent`: a link to the first child, `aria-current="true"` (inked as the ancestor, `--accent-11`, no fill) while one of the children is the page, `aria-busy="true"` (`nav-list-css`'s pending look, over the ancestor's ink) while one of them is `aria-busy="true"` and not the page, since the flyout's rows are out of sight, a disclosure of the flyout: `aria-controls` naming it and `aria-expanded` that the page keeps equal to it being shown, and no `aria-haspopup`, whose values name a menu, listbox, tree, grid or dialog and never a `nav`. `ds-shell-flyout`: the children as a `nav` named like the list, the floating shell (`--popover`, a hairline edge, `--shadow-floating`, the card corner) 8px in and at least 12rem wide, `position: fixed`; `ds-shell-flyout-title`, the parent's label at 14px 600 on the rows' 8px by 12px, so its text starts on their glyphs' edge. The rail's rules for its labels and rows stop at the flyout, so its labels and counts show; a row with a count carries its `ds-nav-dot` as on the open sidebar, hidden there too. It shows while its `<li>` is hovered (where the pointer can hover and is fine) or holds keyboard focus, on its link or in the flyout, but not for the focus a tap or a click leaves on either (not `:focus-visible`): that press only follows the link it was on. Tab from the link moves into its links, and a strip back over the gap keeps the pointer in the `<li>` on its way across.
- `ds-shell-tip`: the rail's tooltip, the floating shell (`--popover`, a hairline edge, `--shadow-floating`, the card corner, 16px in, 14px text) for a script to place, 8px past the rail's edge and centred on the hovered or focused link, search or New glyph, or the toggle. Its text is the control's name, a link's count after it in a `<span class="ds-shell-tip-count">` (`--gray-11`): a space and its 4px margin set it apart, no joining character. Render the tip where no ancestor's `overflow: hidden` can clip it: in the top layer as a `popover` (shown with `showPopover()`, so it also clears a `z-index` stack), or at the end of `<body>`.

## Migrating from 3.x

4.0 removes the desktop bar so `<main>` starts at the top edge from 48rem and the bar renders only under 48rem.

- Replace `<header class="ds-topbar">…</header>` with `<header class="ds-shell-bar">` holding the 36px `ds-btn ds-btn-ghost ds-btn-icon` menu button (drop `ds-shell-menu`) and an optional `<p class="ds-shell-bar-title">…</p>`.
- Move desktop titles, breadcrumbs and bar actions into the page header inside `<main>`.
- Place `ds-route-progress` (optional, from `top-bar-css`) directly under `ds-shell-main`.

## Upgrading from 3.0

A `ds-shell-rail-parent` already at `aria-current="true"` no longer carries the `--secondary-active` fill: `nav-list-css` inks it as the ancestor, `--accent-11` at 600 with no fill, with no markup change.

## Migrating from 2.x

3.0 moved the collapse toggle back from the top bar into the sidebar's head, at its end, and drew no mark in the rail. On 4.0, `.ds-topbar` and `.ds-shell-menu` are no longer styled by `app-shell-css`, so apply Migrating from 3.x above too.

- The toggle: move the `ds-shell-toggle` button from the bar's `ds-topbar-lead` into the sidebar's `ds-shell-head`, after `ds-shell-mark`. Keep its classes, `aria-controls`, `aria-expanded` and label, so a toggle script that finds it by class keeps working.
- The rail's mark: delete each `ds-shell-mark-rail` (the sidebar's and the drawer's). It is hidden now and the rail's head holds the toggle alone.
- Optional: add a `ds-shell-tools` block after each `ds-shell-head` for search and New, as above, with a `ds-shell-rail-tool` after each control in the sidebar's copy; wire the presses as under Behavior.
- The open sidebar's links and the account sit 8px in now (12px before), with no markup change: a link's glyph sits 20px from the edge (24px before) and the account's avatar 12px (20px before).

## Migrating from 1.x

2.0 moves the collapse toggle into the top bar and the section links into the sidebar.

- The toggle: delete the `ds-icon-bare` collapse toggle from each `ds-shell-head` (the sidebar's; the drawer's close button stays). Put one `<button class="ds-icon-bare ds-shell-toggle" aria-controls="sidebar" aria-expanded aria-label>` in the bar's `ds-topbar-lead`, after the menu button and before the title; your script flips it as before.
- The rail's head: `ds-shell-mark-rail` is a 1.75rem by 2.25rem box now (it was 2.25rem square): give the rail a symbol no wider than 1.75rem.
- A section's links (Settings over Profile, Page, …): move them from `settings-layout-css`'s section nav into the sidebar, as a `nav-list-css` `ds-nav-parent` link over a `ds-nav-sub`, and add the rail's `ds-shell-rail-parent` link and `ds-shell-flyout` beside them in the same `<li>`, with the flyout script under Behavior.

## The rail

With `data-collapsed` on `ds-shell` the sidebar is 3.5rem: each link's `ds-nav-label` (and the count in it), each `ds-nav-title` and `ds-shell-account-text` leave sight but stay in the accessible names; each `ds-nav-link` in the nav holds its glyph at its start, 6px in, the links 14px in from each side, so every glyph shares the rail's centre line; `nav-list-css` shows each `ds-nav-dot`; groups part on 24px of room, with nothing drawn (a line between them under forced colors); the head stays the bar's height and holds the toggle alone: `ds-shell-mark` leaves sight and the accessible names (`visibility: hidden`) and the gap goes with it, so the same end-anchored toggle lands on the rail's 28px line; `ds-shell-search` and `ds-shell-create` leave (`display: none`) and each `ds-shell-rail-tool` shows its glyph on a 36px row, 14px in, 8px over the block and 12px under it, the links 16px under that (8px under the head without tools); the account shows its avatar. The toggle's label becomes "Expand sidebar" and its `aria-expanded` `false`. A parent row shows as its `ds-shell-rail-parent` link with its flyout. The rail's rules reach only `ds-shell-sidebar`, and stop at a `ds-shell-flyout`: a drawer opened while `data-collapsed` is set keeps the full head, tools, labels and counts, and draws no `ds-nav-dot`.

The collapse eases one length: the sidebar's column, over `--duration-slow`, and the toggle, at the head's end, rides its edge. The rail's layout lands at the press and the column narrows around it. Its glyphs (the links', the tools' and the avatar) sit at the start of their rows, so they stay on the rail's line instead of travelling with the shrinking width, and the nav holds `white-space: nowrap` for `--duration-slow` after an expand, so a label never wraps in a column still growing. The links land on their rail rows at the press and stay there: each `ds-shell-rail-tool` takes its row (transparent until its fade) the moment `ds-shell-search` and `ds-shell-create` leave. The mark fades out over `--duration-fast` from the press as the edge passes it; the `ds-shell-rail-tool` glyphs and the `ds-nav-dot`s fade in over `--duration-fast` after one `--duration-fast` (from `@starting-style`, so also when a page loads as a rail). Expanding is the same way back, the mark fading in last, after `--duration-slow`, so a mark that fits the open head is never seen cut; the glyphs and dots leave at once, so they never show beside the full rows. The `variables` item's reduced-motion guard drops `--duration-fast` and `--duration-slow` to 0.01ms, so under `prefers-reduced-motion` everything lands at once.

## Behavior

No script ships with the item. The page wires:

- The footer's height: a footer wraps on a narrow page, so `--ds-view-h` counts what it measures. Set it on the root, and follow it as the footer resizes (a `ResizeObserver` reports before the first paint after it starts observing):

  ```js
  for (const shell of document.querySelectorAll(".ds-shell")) {
    const footer = shell.querySelector(":scope > .ds-shell-footer");
    if (!footer) continue;
    new ResizeObserver(() =>
      shell.style.setProperty("--ds-footer-h", `${footer.offsetHeight}px`)
    ).observe(footer);
  }
  ```

- The toggle: flip `data-collapsed`, its label and `aria-expanded`, and keep the choice in the app's own storage. Focus stays on it: it is the same button open and as a rail.
- Search: open the app's own search from `ds-shell-search` and its rail glyph. In the drawer, `close()` the drawer first and open the search once it has closed and focus is back on the menu button, so the search keeps the focus it takes.
- New: open a `menu-css` menu from `ds-shell-create` and its rail glyph (keeping each one's `aria-expanded`), or run the app's one action. In the drawer, the one action and a menu row that is no link `close()` the drawer first and run on its `close` event, when focus is back on the menu button, as search does.
- The drawer: `showModal()` from the menu button (set its `aria-expanded`), which moves focus to the close button (`autofocus`); give that button no tooltip, as focus lands on it while the drawer opens; Escape is the browser's. Close it (`close()`) from the close button, a press on the scrim (a click whose target is the dialog itself) and a press on any of its links; the browser returns focus to the menu button. Close it when the window widens past 48rem.
- The account button's menu, as the `menu-css` note says; inside the drawer, render the menu inside the `<dialog>`, which keeps the rest of the page inert.
- The tooltip on the rail's links, its search and New glyphs and the toggle, as above.
- A parent's link: `aria-expanded="true"` while one of its children is the page, `"false"` otherwise, from the route alone.
- A parent's flyout in the rail: place it, keep its link's `aria-expanded` equal to it being shown, and close it on Escape, whether the pointer or focus opened it, unless something else already handled that Escape, and on Enter on one of its links, focus back on the link where the page stays. Focus moves back to the link only from inside the flyout; with focus elsewhere (the pointer opened it) it stays where it is. The `<li>` takes `data-dismissed` to keep it shut until focus arrives from outside it, focus leaves it, or the pointer comes back:

  ```js
  for (const li of document.querySelectorAll(".ds-shell-sidebar li:has(> .ds-shell-flyout)")) {
    const link = li.querySelector(".ds-shell-rail-parent");
    const flyout = li.querySelector(".ds-shell-flyout");
    // aria-expanded follows what the stylesheet shows, a frame later
    const sync = () => requestAnimationFrame(() =>
      link.setAttribute("aria-expanded", String(getComputedStyle(flyout).display !== "none")));
    for (const type of ["pointerenter", "pointerleave", "focusin", "focusout"]) li.addEventListener(type, sync);
    const place = () => {
      const row = link.getBoundingClientRect();
      const rail = li.closest(".ds-shell-sidebar").getBoundingClientRect();
      const rtl = getComputedStyle(li).direction === "rtl";
      // the flyout's top 8px above the row's, its title 1px under it
      flyout.style.insetBlockStart = `${row.top - 8}px`;
      flyout.style.insetInlineStart = `${rtl ? innerWidth - rail.left + 8 : rail.right + 8}px`;
    };
    li.addEventListener("pointerenter", () => { delete li.dataset.dismissed; place(); });
    // focus arriving from outside clears the hold, so it cannot stick when an
    // Escape left focus elsewhere and focus never entered the <li>
    li.addEventListener("focusin", (e) => { if (!li.contains(e.relatedTarget)) delete li.dataset.dismissed; place(); });
    li.addEventListener("focusout", (e) => { if (!li.contains(e.relatedTarget)) delete li.dataset.dismissed; });
    // Escape closes it however it opened, hovered or holding focus: heard on
    // the document, as focus may be anywhere. only focus inside the flyout
    // moves to the link; focus elsewhere (in a field, say) stays put
    li.ownerDocument.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || e.defaultPrevented || !li.isConnected || "dismissed" in li.dataset) return;
      if (getComputedStyle(flyout).display === "none") return;
      li.dataset.dismissed = "";
      if (flyout.contains(li.ownerDocument.activeElement)) link.focus();
      sync();
    });
    // Enter on one of its links follows it and closes it as Escape does,
    // focus back on the link where the page stays (a click from the
    // keyboard has no pointer detail; a pointer's click closes it as the
    // pointer leaves)
    flyout.addEventListener("click", (e) => {
      if (e.detail !== 0 || !e.target.closest("a[href]")) return;
      li.dataset.dismissed = "";
      link.focus();
      sync();
    });
  }
  ```

## Accessibility

- Landmarks: the `<nav aria-label="Sidebar">`, the mobile bar's `<header>` (under 48rem only; `display: none` from 48rem), `<main>`, the `<footer>` (`contentinfo`); in the rail a parent's flyout is a `nav` of its own, its list in the open sidebar a named list. The drawer is a modal `<dialog>` named "Menu"; the page under it is inert and does not scroll.
- The toggle and the menu button carry `aria-expanded` and `aria-controls`. The toggle sits in the sidebar, so from 48rem the keyboard reaches the mark, the toggle, search, New, the links and the account, then `<main>` (skipping the hidden mobile bar) and the footer; in the rail the mark is hidden and out of the order.
- Search, New and their rail glyphs are buttons named by their text or `aria-label`; New with a menu carries `aria-haspopup="menu"` and `aria-expanded`. Only one of each pair is shown at a time; the other is `display: none`.
- What leaves under 48rem is `display: none`, and the rail's mark `visibility: hidden`, so neither is read or tabbed to.
- Under forced colors `ds-shell-account-btn` with `aria-expanded="true"` draws a 2px `Highlight` ring 2px inside in place of its fill.

## Theming

Reads only roles and scale steps from `variables`, so `data-theme`, `.dark` and `.light` recolor it. The spacing step, the type sizes, the weight, the line-height, the z rungs and the easings Tailwind owns are declared on `ds-shell`, `ds-shell-drawer`, `ds-shell-tip` and `ds-shell-flyout` as `--ds-*` with the same values; the sizes are in rem, so the shell follows the reader's browser font size. Each is `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). The 48rem breakpoint stays in rem: in a media query rem is the browser's default font size. `--ds-ease-out` and `--ds-ease-in-out` are the theme's `--ease-out` and `--ease-in-out`. A test holds the look equal to the React `AppShell` in light and dark, in the default and the example themes, wide, as a rail, with and without search and New, with a wide mark, with a footer, at 375 and with the drawer open, and the motion of the width, the mark and the rail's parts equal too.
