# link-card-css

Registry item `link-card-css` (files: `styles/link-card-css.css`; depends on `variables`, `card-css` and `badge-css`). Plain CSS: no Tailwind, no script. A card that is one link to a page of its own, for a list of things that each have a page: services to set up, reports, sections of a settings screen.

## Markup contract

Import `styles/variables.css`, `styles/card-css.css`, `styles/badge-css.css` and `styles/link-card-css.css`:

```html
<ul class="ds-link-cards" role="list">
  <li>
    <a class="ds-card ds-link-card" href="/services/calendar">
      <img class="ds-link-card-mark ds-link-card-mark-muted" src="/marks/calendar.svg" alt="">
      <span class="ds-link-card-text">
        <span class="ds-link-card-head">
          <span class="ds-link-card-name">Calendar</span>
          <span class="ds-badge ds-badge-quiet">Not set up</span>
        </span>
        <span class="ds-link-card-note">Shifts and days off</span>
      </span>
      <svg class="ds-link-card-chevron" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
    </a>
  </li>
  <li>
    <a class="ds-card ds-link-card" href="/services/reports">
      <svg class="ds-link-card-glyph" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M16 7h6v6"/><path d="m22 7-8.5 8.5-5-5L2 17"/></svg>
      <span class="ds-link-card-text">
        <span class="ds-link-card-head">
          <span class="ds-link-card-name">Reports</span>
        </span>
        <span class="ds-link-card-note">Sent on the first of the month</span>
      </span>
      <svg class="ds-link-card-chevron" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
    </a>
  </li>
</ul>
```

- `ds-link-cards`: the list, 12px between cards, with no bullets and no margin of its own. A card standing alone needs no list. It is one column; for more, the page sets `grid-template-columns` and `gap` on it. Cards with a mark then keep their own heights.
- `ds-card ds-link-card`: the card, one `<a>`. `ds-card` draws the fill, the edge and the corner. It is 12px by 16px inside, with 12px between the mark, the text and the chevron, all centred on the card's height; without a mark, the text starts at the top instead. Put nothing else that can be pressed in it: a link can't hold a button or a second link. A card with its own actions is a `card-css` card with a link in it.
- `ds-link-card-mark`: an `<img>`, 32px square, on the control corner. A picture that isn't square is fitted inside, never cropped.
- `ds-link-card-mark-muted`, with `ds-link-card-mark`: the picture in gray, for a thing that isn't set up yet. Take it off once it is set up, also while a warning badge says something about it needs a person: the color says it is on.
- `ds-link-card-glyph`: in place of the picture, a 24px icon in gray-11, in the middle of the same 32px, so the names line up.
- `ds-link-card-text`: the two lines.
- `ds-link-card-head`: the name, then at most one badge 8px after it. The badge goes under the name, 2px down, only when the two don't fit on one line.
- `ds-link-card-name`: 14px semibold in gray-12, 16px without a mark. A long name wraps.
- The badge is a `badge-css` badge: `ds-badge-quiet` for a plain state ("Not set up"), `ds-badge-warning` for one that needs a person. When several things are wrong, show the worst one. When all is well, leave the badge out.
- `ds-link-card-note`: what the thing is or does, 14px in gray-11. It wraps. Leave it out if the name says enough.
- `ds-link-card-chevron`: 16px in gray-11, at the end. It points the other way in a right-to-left page.

### Without a mark

Leave the picture and the glyph out, so `ds-link-card-text` is the card's first child:

```html
<a class="ds-card ds-link-card" href="/reports/spring">
  <span class="ds-link-card-text">
    <span class="ds-link-card-head">
      <span class="ds-link-card-name">Spring report</span>
    </span>
    <span class="ds-link-card-note">by Maya Reyes</span>
  </span>
  <svg class="ds-link-card-chevron" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
</a>
```

- The note is 2px under the name.
- In a `ds-link-cards` list, the names across a row share a line, and the cards in it are equally tall.
- In one list, either every card has a mark or none does.

## States

- Hover, where the pointer can hover: `--gray-4`. Pressed, on touch too: `--gray-5`. The card doesn't move.
- Focus: a 2px `--ring` outline, 2px outside the edge. A parent that clips needs 4px of room around the cards.
- The badge keeps its fill in every state: quiet is a step darker than the card at rest, and a step lighter under the pointer (the other way round in dark).

## Accessibility

- The link's name is everything written in it: "Calendar Not set up Shifts and days off". Keep the note short, and put the name first.
- The mark, the glyph and the chevron are decorative: `alt=""` on an `<img>`, `aria-hidden="true"` on an `<svg>`. A muted mark always comes with a badge that says the state, such as "Not set up", because gray alone doesn't say it.
- Keep `role="list"`: Safari drops the list's meaning when the list has no bullets.
- Under forced colors (Windows High Contrast) the fills go, the glyph and the chevron take the link's color, and the edge takes the highlight color under the pointer.
- In APCA, the name measures Lc 85 or more in every state. The line under it measures at least Lc 75 at rest, 66 hovered and 62 pressed in light, and 59, 57 and 55 in dark. A quiet badge's text measures at least Lc 70 in light and 58 in dark, the same in every state.

## Theming

Reads roles and scale steps from `variables` (`--gray-4`, `--gray-5`, `--gray-11`, `--gray-12`, `--ring`, `--radius`, `--font-body`, `--duration-fast`), so `data-theme`, `.dark` and `.light` recolor it. On a page whose ground is already gray-2, set `--card: var(--gray-1)` on the list, so the cards stand out from it. The spacing step, type sizes, weights and easing Tailwind owns are declared on the card as `--ds-*` with the same values. The sizes are in rem, so the card follows the reader's browser font size, each as `calc(N * var(--ds-rem, 1rem))`; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note).
