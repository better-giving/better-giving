# payment-logos

Registry item `payment-logos` (files: one mark per brand in `styles/payment-logos/`, an SVG for every brand but NOWPayments, whose mark is a PNG). No npm packages, no script, no CSS: files only, the way the font items ship their faces.

## What it is

The official mark of each payment brand a checkout lists, as the brand publishes it, one file per brand. Each is the brand's own file taken from the brand's own site: never retraced or redrawn here. Each keeps its brand's own colours, except Apple's, which is single-colour and fills with `currentColor`.

| File | Mark | Source | Alt text, standing alone |
|---|---|---|---|
| `styles/payment-logos/apple.svg` | the Apple logo, single colour | https://developer.apple.com/apple-logo.svg | `Apple Pay` |
| `styles/payment-logos/google.svg` | Google's four-colour "G" | https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg | `Google Pay` |
| `styles/payment-logos/paypal.svg` | PayPal's "P" monogram | https://www.paypalobjects.com/paypal-ui/logos/svg/paypal-mark-color.svg | `PayPal` |
| `styles/payment-logos/venmo.svg` | Venmo's "V" | https://www.paypalobjects.com/paypal-ui/logos/svg/venmo-mark-color.svg | `Venmo` |
| `styles/payment-logos/bitcoin.svg` | the Bitcoin coin | https://bitcoin.org/img/icons/logotop.svg | `Bitcoin` |
| `styles/payment-logos/chariot.svg` | Chariot's mark on its square tile | https://www.givechariot.com/favicon.svg | `Chariot` |
| `styles/payment-logos/stripe.svg` | Stripe's mark on its square tile | https://images.stripeassets.com/fzn2n1nzq965/1hgcBNd12BfT9VLgbId7By/01d91920114b124fb4cf6d448f9f06eb/favicon.svg | `Stripe` |
| `styles/payment-logos/nowpayments.png` | NOWPayments' mark on its square tile, 512px | https://nowpayments.io/blog/nowpayments-content/uploads/2019/04/cropped-NP_logo.png | `NOWPayments` |

What was changed from the source, and nothing else: the root `width` and `height` came off every file that had them, so the file has no display size of its own; the editor's comments, title and namespaces came off the Apple and Google files, Google's two transforms that cancel each other and its unfilled bounding path came off, and its copyright line stays; PayPal's clip path, which clips nothing (its box is the mark's own), came off, so the file holds no id that could clash on a page, and its view box moved, at the same size, to put the mark in its middle (the source draws it 1.73 right of centre and 1.5 below, of 48); Stripe's clip path came off too, and the corner radius it cut, 64 of 512, sits on the tile itself, which draws the same; Apple's black fill became `currentColor`; the Bitcoin file is the coin alone, cut from the logo with its wordmark: the wordmark's paths came off and the view box was set to the coin's own box. The NOWPayments file is untouched, byte for byte.

## Using it

- Size it from the page: set the height and let the width follow the view box (`height: 20px; width: auto`, or the `height` attribute on an `<img>`). Every SVG has a view box and no width or height of its own, so it fills the box the page gives it. The PNG is 512px square, so without a size from the page it draws that large. A list row draws the marks 20px tall; a 20px avatar draws them 11px tall inside it.
- NOWPayments publishes its square mark only as a PNG. At 512px it is sharp up to 256px tall on a 2x screen.
- Every file is square or close to it (the Google "G" is 118 by 120), so marks of one height line up in a column.
- As an `<img src>`, a file is one request and is cached; the brand colours draw as they are. Inline the SVG (paste the file's markup) where the mark has to follow the text colour: that is the Apple file.

### The Apple mark and the text colour

`apple.svg` fills with `currentColor`. Inlined, it takes the `color` of the element around it, so it reads on a light and a dark ground alike; set `color` on its box (`--gray-12`, the page's ink). As an `<img>` (or a CSS background) the file is drawn alone and `currentColor` falls back to black, which does not read on a dark ground: inline it on any surface that can be dark.

### Tiles and their corners

Chariot, Stripe and NOWPayments draw their mark on a filled square tile. The corners each file brings differ: at 32px tall, Stripe's are 4px, Chariot's 3.2px and NOWPayments' are square. Where tiles sit together at one size, from 20px to 48px tall, a page may round them all alike with `border-radius: var(--radius)` (6px) on the `<img>`. That trims only the tile's own corners, never the mark inside it. At 11px it would make a disc of the tile, and above 48px Stripe's own corners are rounder than 6px. The other marks have no tile, so they take no radius.

### A method that isn't set up

On a screen where someone sets payment methods up, a method that isn't set up yet may show its mark in gray: `filter: grayscale(1)` on the `<img>` alone, at full opacity, beside words that say so ("Not set up"). The mark goes back to its own colours once the method is set up, also when something about it needs attention.

### Alt text and when a mark is decorative

- Beside the brand's name (a row reading "Apple Pay", "PayPal"): the mark is decorative. `alt=""` on an `<img>`, `aria-hidden="true"` on an inlined `<svg>`; the name says it once.
- Inside a part that is itself hidden from assistive tech (a stack of marks marked `aria-hidden="true"` beside a text button): decorative, as above.
- Standing alone, as the only thing that names the method (a mark on a button with no text): the alt text in the table above, as the `alt` of the `<img>`, or `role="img"` and `aria-label` on the inlined `<svg>`. A mark with no visible name beside it and no alt text leaves the control unnamed.

## Notes

- The marks are the brands' trademarks. Use them to name the payment method the page offers, at the brand's own colours and proportions; do not recolour (other than Apple's single colour, and grayscale as above), stretch, crop (other than a tile's corners, as above) or rearrange them. Each brand's own guidelines rule where they differ.
- The sizes a page sets are its own, in px or in rem; a mark set in rem follows the reader's browser font size like the text beside it.
