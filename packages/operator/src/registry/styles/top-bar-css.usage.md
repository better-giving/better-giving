# top-bar-css

Registry item `top-bar-css` (files: `styles/top-bar-css.css`; depends on `variables`, `button-css`, `avatar-css`, `menu-css` and `field-css`). Plain CSS: no Tailwind, no React. The look of the `top-bar` item, its `Crumbs` and its `RouteProgress`, for a page that has only `variables`.

## Markup contract

Import `styles/variables.css`, `styles/button-css.css` (the bar pads its labelled `ds-btn` buttons under 48rem), `styles/avatar-css.css` and `styles/menu-css.css` (the account and its menu), `styles/field-css.css` (its `ds-sr-only` names a title control beside a short name) and `styles/top-bar-css.css`, with `styles/bare-icon-button-css.css` for what else sits in the bar.

```html
<header class="ds-topbar">
  <div class="ds-route-progress" role="progressbar" aria-label="Loading page"
       aria-valuemin="0" aria-valuemax="100" aria-valuenow="45" style="--ds-route-progress: 45%">
    <div class="ds-route-progress-bar"></div>
  </div>
  <div class="ds-topbar-lead">
    <nav class="ds-crumbs" aria-label="Breadcrumb">
      <ol>
        <li><a href="/campaigns">Campaigns</a><svg aria-hidden="true">…</svg></li>
        <li><span aria-current="page">Spring clean-up fund</span></li>
      </ol>
    </nav>
    <div class="ds-topbar-narrow">
      <a class="ds-btn ds-btn-ghost ds-btn-icon" href="/campaigns" aria-label="Back to Campaigns"><svg aria-hidden="true">…</svg></a>
      <p class="ds-topbar-name">Spring clean-up fund</p>
    </div>
  </div>
  <div class="ds-topbar-actions">
    <div class="ds-topbar-secondary">
      <button type="button" class="ds-icon-bare" aria-label="Notifications">…</button>
    </div>
    <button type="button" class="ds-btn ds-btn-primary">New campaign</button>
    <button type="button" class="ds-avatar" aria-label="Amara Lindqvist"
            aria-haspopup="menu" aria-expanded="false" aria-controls="account-menu">
      <span aria-hidden="true">AL</span>
    </button>
  </div>
</header>

<!-- the title as the organization switcher, before the trail -->
<div class="ds-topbar-lead">
  <button type="button" class="ds-topbar-ctl" aria-haspopup="menu" aria-expanded="false"
          aria-controls="org-menu">
    <span class="ds-topbar-title" aria-hidden="true">Greenfield Food Bank</span>
    <span class="ds-sr-only">Greenfield Food Bank, switch organization</span>
    <span class="ds-topbar-name" aria-hidden="true">Greenfield</span>
    <span class="ds-sr-only">Greenfield, switch organization</span>
    <svg aria-hidden="true">…</svg>
  </button>
  <div class="ds-topbar-trail">
    <svg aria-hidden="true">…</svg>
    <nav class="ds-crumbs" aria-label="Breadcrumb">…</nav>
  </div>
  <div class="ds-topbar-narrow">…</div>
</div>

<!-- the title as a link back -->
<div class="ds-topbar-lead">
  <a class="ds-topbar-ctl" href="/applications" aria-label="Back to Applications">
    <svg aria-hidden="true">…</svg>
    <span class="ds-topbar-title">Applications</span>
  </a>
</div>
```

- `ds-topbar`: the `<header>`, 4rem tall on `--background`, 40px in; under 48rem 12px in, its parts 8px apart, and a labelled `ds-btn` in it takes 16px of padding. A 1px `--hairline` shows under it once the box it is in has scrolled and is transparent before that, the 1px kept, so nothing moves. That box is the nearest one around it that scrolls: the page, or a wrapper of yours. A wrapper with `overflow: hidden` counts too, and the line never shows in one; use `overflow: clip` there. Over a pane that scrolls beside it, name the pane's scroll: `scroll-timeline: --pane block` on the pane, `timeline-scope: --pane` on an element around both, and `animation-timeline: auto, --pane` on the bar. A browser without scroll timelines draws the line all the time, and so do forced colors.
- `ds-topbar-lead`: where you are, taking the room: a brand, the `ds-crumbs`, or a `ds-topbar-title` (a `<p>`, the display face at 18px on the tight tracking, cut with an ellipsis). Under 48rem the crumbs leave and `ds-topbar-narrow` shows: a ghost icon back button (`ds-btn ds-btn-ghost ds-btn-icon`, lucide's `arrow-left`, mirrored under `rtl`, named "Back to <page>") and `ds-topbar-name`, the current page's name at 16px, cut with an ellipsis.
- `ds-topbar-ctl`: the title as one control, a `<button>` opening a menu (the organization switcher) or an `<a>` back to the page above, never inside a `<p>`. The text is a `ds-topbar-title` span; a `ds-topbar-name` span after it (a short name) takes its place under 48rem, at 16px. A 36px row (32px with the short name), 8px in at the sides and 4px at the top and bottom, `--radius` corners, transparent at rest, `--gray-4` hovered where the pointer can hover, `--gray-5` pressed and with `aria-expanded="true"` (under forced colors, which drop that fill, a 2px `Highlight` outline while open), the 2px `--ring` outline on focus, at most 24rem wide with the title cut by an ellipsis. Its `<svg>` is 16px in `--gray-11`: on the button lucide's `chevrons-up-down`, 4px after the text and with no padding after it, the outlines on the button's edge; on the link `arrow-left`, 8px before the text (mirrored under `rtl`), the outline 2px out. It is pulled back 8px so its text sits on the page's edge; it is not after a brand or another control in the lead, nor under 48rem after the app shell's `ds-shell-menu` button. Name the button "<title>, switch organization" (`aria-label`) with `aria-haspopup="menu"`, `aria-expanded` and `aria-controls`, and its `ds-menu` (`menu-css`) `aria-label="Switch organization"`, its rows `role="menuitemradio"` with `aria-checked`; the menu's opening, closing and focus return (Escape, Tab, a choice) are the page's script, as the `menu-css` note says. Name the link "Back to <title>" (`aria-label`). With a `ds-topbar-name` the name follows the text shown at each width, so there is no `aria-label`: mark the `ds-topbar-title` and the `ds-topbar-name` `aria-hidden="true"` and put a `ds-sr-only` span (`field-css`) after each holding that width's name ("<title>, switch organization" after the title, "<short name>, switch organization" after the short name; "Back to <title>" and "Back to <short name>" on the link); each leaves with the text before it, so one name is read at each width, with no script. A page with a back link has no switcher, and no `ds-crumbs`: under 48rem their folded back button would be a second back control.
- `ds-topbar-trail`: after a `ds-topbar-ctl`, the trail: a 14px lucide `chevron-right` `<svg>` in `--gray-11` (mirrored under `rtl`), against the control and 2px from the `ds-crumbs` in it, so the title, its glyph and the chevron look evenly spaced (a title cut with an ellipsis can leave up to a letter's width more before the glyph). It leaves under 48rem with the crumbs; the `ds-topbar-narrow` folded back button and name show beside the control.
- `ds-topbar-actions`: the actions at the end, 8px apart: the primary button and the account. `ds-topbar-secondary` inside it holds what leaves under 48rem, a notification bell (`ds-icon-bare`) or a secondary button.
- The account is a 32px `ds-avatar` button (`avatar-css`) with `aria-haspopup="menu"`, opening a `ds-menu` (`menu-css`) under it, ends aligned. While the session is unknown put an empty `<span class="ds-topbar-account" aria-hidden="true">` in its place: it holds the avatar's 32px, so nothing shifts when it lands. Signed out, the slot holds "Log in" and the sign-up button, and the lead a brand.
- `ds-crumbs`: the trail, a `<nav aria-label="Breadcrumb">` with an `<ol>`. Links (`<a>`) in `--gray-11`, `--gray-12` hovered where the pointer can hover, 14px, 2px either side of a 14px lucide `chevron-right` as an `<svg aria-hidden="true">`, mirrored under `rtl`. The chevron is an `<svg>` directly in its `<li>`, after the link (`li > a + svg`): its size, color, flip and the margin that centers it on the label's line are set on `.ds-crumbs li > svg`, so wrap it in a span and it loses them and sits about 3px high. The current page last, a `<span aria-current="page">` in `--gray-12` at 600, cut with an ellipsis while the links keep their width. The `<ol>` clips for the ellipsis and is padded 4px (a -4px margin takes it back), so a link's ring is drawn whole.
- `ds-crumbs` works outside the bar: its custom properties do not depend on `ds-topbar`, so a page-level trail (a record's "Payouts > Payout 12") uses it on its own. Import `top-bar-css` and put the trail at the page level, above the card, not inside a card: a record inside a card is page content, not a location. The bar's own rules sit inert.
- `ds-crumbs ds-crumbs-heading`: the trail that is a nested page's title, as the `page-header-css` item draws it. The `<ol>` holds only the pages above, each an `<li>` of a link (or plain text) and a chevron, and the last `<li>` holds the page's `<h1 aria-current="page">`, drawn at 14px, 600, in the body face and `--gray-12`, 2px between link, chevron and name. To put a status beside the `<h1>`, use the title row in the `page-header-css` note's markup. Without that row the status drops under the name. The trail is one line at every width and nothing folds. A long name is cut with an ellipsis first; the parents are cut, the longest first, only when they would leave it less than 8rem, or it and a status beside it less than 12rem. A short name takes only its own width. The status stays whole. Use at most two pages above: on a phone, with three long ones and a status, about one letter of each shows. The `<h1>` keeps its full text; show the full name somewhere else too, such as the tab title or the page's own name field. Links have a pressed state (the hover color, a 0.97 scale). The trail belongs to the page header: when it shows one, the top bar shows only its `ds-topbar-title`.
- `ds-route-progress`, holding a `ds-route-progress-bar`: the route-load line, 2px of `--primary` across the top of the nearest positioned ancestor (`ds-topbar` is one), `z-index: 100`. Set `--ds-route-progress` on it (0% to 100%) with `aria-valuenow`; the line grows to it over `--duration-slow`, and at `aria-valuenow="100"` it fades out over the same speed. Remove it once faded. Under `prefers-reduced-motion` the speed collapses and the line steps. Under forced colors the line is `Highlight`, where its `--primary` fill would be forced to `Canvas` and vanish.

## Behavior

No script ships with the item. The page drives the line: 5% when a navigation starts, toward 95% while it runs, 100% when it lands, removed 300ms later. The account menu's behavior and its portal are the page's, as the `menu-css` note says.

## Accessibility

- One `<header>` (the banner landmark). The crumbs are a `<nav>` named "Breadcrumb"; the current page carries `aria-current="page"` and is not a link (with `ds-crumbs-heading`, the `<h1>` carries it).
- What leaves under 48rem is `display: none`, so it is not read or tabbed to.
- The line is `role="progressbar"` named "Loading page", with `aria-valuemin`, `aria-valuemax` and `aria-valuenow`.
- Focus on a crumb link or a `ds-topbar-ctl` shows the 2px `--ring` outline, 2px out, or on the edge of a `<button>`.
- A `ds-topbar-ctl` is one tab stop: the title is the control, never a control beside a `<p>`.

## Theming

Reads only roles and scale steps from `variables`, so `data-theme`, `.dark` and `.light` recolor it. The spacing step, the type sizes, the weights, the tracking and the easing Tailwind owns are declared on `ds-topbar`, `ds-crumbs` and `ds-route-progress` as `--ds-*` with the same values; the sizes are in rem, so the bar follows the reader's browser font size. Each is `calc(N * var(--ds-rem, 1rem))`, which is the rem while `--ds-rem` is unset; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). The 48rem breakpoint stays in rem: in a media query rem is the browser's default font size. A test holds the look equal to the React `TopBar` in light and dark, in the default and the example themes, wide and at 375, the title control's hover, press, open and focus included.
