# photo-link-css

Registry item `photo-link-css` (files: `styles/photo-link-css.css`; depends on `variables` and `image-css`). Plain CSS: no Tailwind, no script. One link that is a photo and a name, and a list of them that picks its own columns: events, stories, projects, each with a page of its own.

## Markup contract

Import `styles/variables.css`, `styles/image-css.css` and `styles/photo-link-css.css`:

```html
<div class="ds-photo-links">
  <ul class="ds-photo-links-list" role="list">
    <li>
      <a class="ds-photo-link" href="/events/harvest-supper">
        <span class="ds-image-frame"><img class="ds-image" src="/photos/harvest-supper.webp" alt="" loading="lazy" decoding="async"></span>
        <span class="ds-photo-link-text">
          <span class="ds-photo-link-name">Harvest supper in the old orchard</span>
          <span class="ds-photo-link-note">by Maya Reyes</span>
        </span>
      </a>
    </li>
    <li>
      <a class="ds-photo-link" href="/events/river-walk">
        <span class="ds-image-frame"><span class="ds-photo-link-logo"><img src="/logo.svg" alt=""></span></span>
        <span class="ds-photo-link-text">
          <span class="ds-photo-link-name">River walk</span>
        </span>
      </a>
    </li>
  </ul>
</div>
```

- `ds-photo-links`: the box the list measures itself by. It takes the width it is given, so give it a column to fill, not a box that shrinks to its content.
- `ds-photo-links-list`: the list, with no bullets and no margin of its own. It counts the items in it, so leave out what isn't shown rather than hiding it.
- `ds-photo-link`: the item, one `<a>`, with no border, fill or padding. Put nothing else that can be pressed in it. Outside the list the photo is on top, as wide as the link.
- `ds-image-frame`: `image-css`'s 16:9 box on the card corner, `--gray-3` while the photo loads. A photo in it has no edge.
- `ds-image`: the photo, cropped to fill the box whatever its shape.
- `ds-photo-link-logo`: for an item with no photo, goes in place of the `ds-image`, with the logo's `<img>` in it. The logo sits on a `--gray-1` plate in the middle of the frame, and the frame then has a `--hairline` edge. The logo is drawn whole and no larger than its file: at most 36px tall in a frame under 192px wide, 56px under 300px, and 80px from there, with the plate at most half as wide as the frame. With no logo either, use `image-css`'s `ds-image-placeholder`.
- `ds-photo-link-text`: the name and the line under it.
- `ds-photo-link-name`: 16px semibold in gray-12. It wraps and is never cut.
- `ds-photo-link-note`: an optional line 2px under the name, 14px in gray-11: who it is by, or when it ends. It wraps.

A photo that fails to load keeps its box, so nothing moves, but the browser draws its broken-picture mark in it. The page's script puts the `ds-photo-link-logo` in its place on the photo's `error` event.

## Layout

By the list's own width, and how many items it holds:

| Items | 880px and up | 688px to 880px | Under 688px |
| --- | --- | --- | --- |
| 1 | a 208px photo beside the name | the same | the same down to 384px, then a 128px photo beside the name |
| 2 | two across, each photo beside its name and as wide as one of four columns | two across with the photo on top | one column with a 128px photo beside the name |
| 4 | four across with the photo on top | two across with the photo on top | as for 2 |
| 3, 5 and more | three across with the photo on top | two across with the photo on top | as for 2 |

- Under 256px, the photo goes on top, so the name keeps a readable line. With a larger browser font that happens in a wider list too.
- The photo and the text are 12px apart. A name beside its photo starts at the photo's top, however long it is.
- Items are 24px apart across, and 32px down (24px in one column).

## States

- Hover, where the pointer can hover, and pressed, on touch too: the name is underlined. Nothing moves.
- Focus: a 2px `--ring` outline around the photo and the text, 4px outside. A parent that clips needs 6px of room around the items.

## Accessibility

- The link's name is the text in it: "Harvest supper in the old orchard by Maya Reyes". The photo and the logo are decorative, so `alt=""`; a `ds-image-placeholder` takes `aria-hidden="true"`.
- Keep `role="list"`: Safari drops the list's meaning when the list has no bullets.
- `loading="lazy"` is for photos below the first screen. Leave it off the others.

## Theming

Reads roles and scale steps from `variables` (`--gray-1`, `--gray-11`, `--gray-12`, `--ring`, `--radius`, `--radius-card`, `--font-body`), and `image-css`'s, so `data-theme`, `.dark` and `.light` recolor it. The spacing step, type sizes and weights Tailwind owns are declared as `--ds-*` with the same values. The sizes are in rem, so the part follows the reader's browser font size, each as `calc(N * var(--ds-rem, 1rem))`; an embed under a host page that changes its root font size sets `--ds-rem: 16px` on its own root (see the `variables` note). The list widths in Layout, and the frame widths at which the logo grows, are plain rem, given at a 16px root, and `--ds-rem` doesn't change them.
