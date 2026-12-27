# ext-link-css

Registry item `ext-link-css` (files: `styles/ext-link-css.css`; depends on `variables` and `field-css`). Plain CSS: no Tailwind, no build step. The look of the `ext-link` item for a page that has only `variables`.

## Markup contract

Import `styles/variables.css`, `styles/field-css.css` (for `ds-sr-only`) and `styles/ext-link-css.css`. An external link is an `<a>` with `ds-ext-link`, `target="_blank"` and `rel="noopener noreferrer"`. The last word, the cue and the hidden text go in one `ds-ext-link-tail` span, after a real space:

```html
<a class="ds-ext-link" href="https://example.org/privacy" target="_blank" rel="noopener noreferrer">Privacy <span class="ds-ext-link-tail">policy<svg class="ds-ext-link-cue" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6m-11 5L21 3m-3 10v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></svg><span class="ds-sr-only">, opens in a new tab</span></span></a>
```

- The space before the tail is a character in the markup, not CSS. The tail is `white-space: nowrap`, so a wrapped link keeps its cue on the last line with its word and the cue is never cut.
- A label of one word puts the whole word in the tail. A node label (an icon, a `<strong>`) ends with U+2060 then the cue and the hidden text, with no tail span.
- The cue is lucide's `external-link` as above: 1em square, `.25em` after the word, hung `.125em` below the baseline, in the link's ink through `currentColor`.
- `mailto:` and downloads are out of scope: they open no tab and take no cue. Use a plain `<a>`.

## States

- Rest: `--link` (step 11), no underline. The font is the text around it.
- Hover, only where `(hover: hover) and (pointer: fine)`, and press: `--link-hover` (step 12). Hover also underlines it, 2px off the text.
- Keyboard focus underlines it and shows a 2px `--ring` outline 2px outside, with the `--radius` corner; on a wrapped link the outline follows every line.
- No visited ink, no disabled state, one variant, no press movement and no added hit area.

## Accessibility

- The name is the link text, then the visually hidden `, opens in a new tab`: text, not `aria-label`, so voice control and page translation keep working.
- One tab stop. The cue is `aria-hidden`.
- A label that is one unbroken string wider than its box is out of scope.

## Theming

Reads `--link`, `--link-hover`, `--ring` and `--radius`, which alias scale steps, so a theme or `.dark` recolors it. The text and the 1em cue follow the reader's browser font size; the corner comes from `variables` and stays in rem.
