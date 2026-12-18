# payment-logos

Registry item `payment-logos` (files: one `styles/payment-logos/<brand>.svg` mark per brand). No npm packages, no script, no CSS: files only, the way the font items ship their faces.

## What it is

The official mark of each payment brand a checkout lists, as the brand publishes it, one SVG per brand. Each file is the brand's own vector taken from the brand's own site: never retraced or redrawn here. Each keeps its brand's own colours, except Apple's, which is single-colour and fills with `currentColor`.

| File | Mark | Source | Alt text, standing alone |
|---|---|---|---|
| `styles/payment-logos/apple.svg` | the Apple logo, single colour | https://developer.apple.com/apple-logo.svg | `Apple Pay` |
| `styles/payment-logos/google.svg` | Google's four-colour "G" | https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg | `Google Pay` |
| `styles/payment-logos/paypal.svg` | PayPal's "P" monogram | https://www.paypalobjects.com/paypal-ui/logos/svg/paypal-mark-color.svg | `PayPal` |
| `styles/payment-logos/venmo.svg` | Venmo's "V" | https://www.paypalobjects.com/paypal-ui/logos/svg/venmo-mark-color.svg | `Venmo` |
| `styles/payment-logos/bitcoin.svg` | the Bitcoin coin | https://bitcoin.org/img/icons/logotop.svg | `Bitcoin` |
| `styles/payment-logos/chariot.svg` | Chariot's mark on its square tile | https://www.givechariot.com/favicon.svg | `Chariot` |

What was changed from the source, and nothing else: the root `width` and `height` came off every file that had them, so the file has no display size of its own; the editor's comments, title and namespaces came off the Apple and Google files, Google's two transforms that cancel each other and its unfilled bounding path came off, and its copyright line stays; PayPal's clip path, which clips nothing (its box is the mark's own), came off, so the file holds no id that could clash on a page; Apple's black fill became `currentColor`; the Bitcoin file is the coin alone, cut from the logo with its wordmark: the wordmark's paths came off and the view box was set to the coin's own box.

## Using it

- Size it from the page: set the height and let the width follow the view box (`height: 20px; width: auto`, or the `height` attribute on an `<img>`). Every file has a view box and no width or height of its own, so it fills the box the page gives it. A list row draws the marks 20px tall; a 20px avatar draws them 11px tall inside it.
- Every view box is square or close to it (the Google "G" is 118 by 120), so marks of one height line up in a column.
- As an `<img src>`, a file is one request and is cached; the brand colours draw as they are. Inline the SVG (paste the file's markup) where the mark has to follow the text colour: that is the Apple file.

### The Apple mark and the text colour

`apple.svg` fills with `currentColor`. Inlined, it takes the `color` of the element around it, so it reads on a light and a dark ground alike; set `color` on its box (`--gray-12`, the page's ink). As an `<img>` (or a CSS background) the file is drawn alone and `currentColor` falls back to black, which does not read on a dark ground: inline it on any surface that can be dark.

### Alt text and when a mark is decorative

- Beside the brand's name (a row reading "Apple Pay", "PayPal"): the mark is decorative. `alt=""` on an `<img>`, `aria-hidden="true"` on an inlined `<svg>`; the name says it once.
- Inside a part that is itself hidden from assistive tech (a stack of marks marked `aria-hidden="true"` beside a text button): decorative, as above.
- Standing alone, as the only thing that names the method (a mark on a button with no text): the alt text in the table above, as the `alt` of the `<img>`, or `role="img"` and `aria-label` on the inlined `<svg>`. A mark with no visible name beside it and no alt text leaves the control unnamed.

## Notes

- The marks are the brands' trademarks. Use them to name the payment method the page offers, at the brand's own colours and proportions; do not recolour (other than Apple's single colour), stretch, crop or rearrange them. Each brand's own guidelines rule where they differ.
- The sizes a page sets are its own, in px or in rem; a mark set in rem follows the reader's browser font size like the text beside it.
