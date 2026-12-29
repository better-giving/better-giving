# Embed a form

Every deployment serves a donation page at its own address, `/` (`/donate` forwards there). To put the form on your own site as well:

```html
<script src="https://donate.your-org.org/embed.js" async></script>
<style>
	bg-donate-form:not(:defined) {
		display: block;
		min-height: var(--donate-reserve, 528px);
	}
</style>
<bg-donate-form form="frm_…"></bg-donate-form>
```

The script is `async`: the page lays out before the element exists, and an unknown element is an inline box of no size. Without the style block the page jumps by the height of the card. The rule stops applying once the element is defined. The height is the first step of a default form on a desktop card 480px wide; a form with more suggested amounts, labels under its amounts, a goal or a program to pick stands taller and moves the page down by the difference once, and a narrower card, on a phone, stands a little shorter.

If you know how tall your form's first step stands on your page, set it as `--donate-reserve` on the element or anything above it, in `px` (`bg-donate-form { --donate-reserve: 612px; }`). The box before the script lands and the card the form shows while it reads its configuration both hold that height instead of 528px, so nothing moves as the form mounts. Loading content of your own taller than that height is cut at it. Whether you set it or not, the loading card cuts what your loading content paints outside the card, such as a shadow or a tooltip, and anything `position: fixed` in it is placed against the card rather than the window. It covers the wait only: every step after it stands at its own height.

Pasting into a CMS content block: put the rule in the theme stylesheet and paste only the script tag and the element. `<style>` is not valid inside `<body>`, and a CMS sanitizer strips it, leaving the jump with nothing on screen to say why.

`/admin` → Donation forms generates that snippet with the real form id and the deployment's own address: `BETTER_AUTH_URL` where it is set, or else the address you are reading it at. Open the form and find **Sites**. Pick a site from the suggestions, or, as the deployer, type a new address and press Enter. Each site appears below the field. Remove a site with its × to take this form off that site alone. **Home page**, the deployment's own address, is always included. Save the form before pasting its snippet on a new site. Check which deployment a snippet came from before pasting it anywhere real: it points at that deployment's address ([a rehearsal deployment](../DEPLOY.md#a-rehearsal-deployment)).

**Wallets** (Stripe only; PayPal and Venmo need no hostname registered): Stripe shows Apple Pay and Google Pay only on hostnames registered in Stripe's dashboard, under Settings → Payments → Payment method domains. Saving a form's sites registers the deployment's own hostname and every site listed on a form. Payments → Stripe → Register all sites repairs a gap (a domain Stripe switched off, a save made while Stripe was unreachable). `www.example.org` is its own hostname: add it as its own site if donors reach the form there. Turning Link on in Stripe's dashboard does not add it to the form (`wallets.link` in `packages/form/src/embed/stripe.ts`).

The form is refused until the Organization page has a registered name and an EIN ([Configuration](configuration.md#your-organisations-profile)).

If the deployment uses Turnstile, the widget's hostname list has to include this site. A host the widget does not list renders the form and then refuses every gift ([the spam check](configuration.md#the-spam-check)).

A child carrying `slot="loading"` (`<p slot="loading">Loading…</p>`, or a block of your own) shows until the form's configuration is read. It renders before the element upgrades and is kept afterwards, over the form's own skeleton. Write the attribute on your own element, not a literal `<slot>` tag: a pasted `<slot>` shows its contents before the upgrade and disappears at it.

## Listen to the form

The element dispatches four events. Each bubbles, so a listener on the element, on any ancestor, or on `document` hears it:

- `bg-donate:ready` when the form has rendered. `detail` is `{ formId }`.
- `bg-donate:program`, on a form that lets the donor choose a program, after `ready` and whenever the program the gift holds changes: the donor picking in the form's own Program select, your page moving the `program` attribute, or the donor pressing Donate and coming back to a step they edit. `detail` is `{ programId, locked }`: one of the form's program ids, or `null` for where it's needed most, and whether the gift takes a pick right now (`locked` is `true` from the press on Donate until the donor is back on a step they edit). Use it to keep your own program chooser showing what the gift holds.
- `bg-donate:unavailable` when the element shows the card saying the form cannot be rendered. `detail` is `{ message, fix }`, the two sentences on that card. `fix` is `null` where the card shows none.
- `bg-donate:success` when a gift went through. `detail` is `{ formId, amountMinor, currency, decimals, frequency }`: what the donor was charged in minor units of an uppercase ISO 4217 currency, any fee they chose to cover included. `decimals` is how many decimals those units stand for, so `2606` with `USD` and `2` is $26.06, and `2606` with `JPY` and `0` is ¥2,606. Read it from the event rather than from `Intl`, which counts some currencies differently. On a monthly or yearly gift it is one charge, not the gift's value over time.

```html
<script>
	document.addEventListener('bg-donate:success', (event) => {
		const { amountMinor, currency, decimals } = event.detail;
		// fire your own conversion pixel here
	});
</script>
```

`success` fires once per gift, on arrival at the thank-you screen. It never fires for a gift that was declined or is still waiting: PayPal or Venmo, where approval leaves the gift processing and the server captures it; a bank debit settling or waiting for the donor to confirm their bank account; a gift from a donor-advised fund, which stays pending until it is marked received; a crypto deposit not yet arrived; or a bank redirect still away from the page. It fires once even on a page that shows the same form twice.

`amountMinor` is `null` where the form does not know the amount. A donor who left for their bank to approve a card comes back to a page that remembers only the gift's payment, so on that return `frequency` is `null` too, and `currency` may not be the one the gift was in. A crypto gift is valued at what arrives, so it carries no amount either. No event carries the donor's name or email.

A form can also send the donor to a page of yours once they have given: open the form under Donation forms in `/admin` and fill in **Page after giving**. The donor leaves for it right after `success` fires, so start anything you count a gift with inside the listener, and send it with `navigator.sendBeacon` or `fetch` with `keepalive`. A gift that is still processing after the donor's part is over lands there too, with no `success` event: PayPal, Venmo, a bank debit, a gift from a donor-advised fund, and a stock or IRA gift the donor has said they sent. A crypto donor stays with the deposit address until the coin arrives, and a declined gift stays on the form. The address is opened as you wrote it, with nothing about the donor or the gift added.

Events and their details grow: ignore a `bg-donate:*` event you do not know, a `frequency` other than `one_time`, `monthly`, and `yearly`, and a `detail` field you do not know.

## If your site sends a Content-Security-Policy

The form needs these directives. The one most often missing is your own deployment.

Which vendor lines you need follows the processors your deployment holds: the Stripe lines for cards, the PayPal lines for PayPal or Venmo, the Chariot lines for a donor-advised fund, the NOWPayments line for crypto, the `challenges.cloudflare.com` lines when both Turnstile keys are set. A deployment holding more than one needs each. Naming all of them is harmless on a deployment that uses one.

Write `<your deployment origin>` as the origin the snippet's `src` points at, scheme and host, no path.

The two PayPal entries `https://www.paypal.com` and `https://api-m.paypal.com` follow the deployment's `PAYPAL_API_URL`. Where it names another address, list that address in place of `api-m.paypal.com`, and its host with the leading `api-m.` turned to `www.` in place of `www.paypal.com`.

```
script-src   <your deployment origin>
             https://js.stripe.com https://*.js.stripe.com
             https://www.paypal.com https://c.paypal.com
             https://cdn.givechariot.com
             https://challenges.cloudflare.com

connect-src  <your deployment origin>
             https://api.stripe.com
             https://link.com https://*.link.com
             https://www.paypal.com https://api-m.paypal.com https://c.paypal.com

frame-src    https://js.stripe.com https://*.js.stripe.com
             https://hooks.stripe.com
             https://link.com https://*.link.com
             https://www.paypal.com
             https://history.paypal.com https://account.venmo.com
             https://secure.dafpay.com
             https://challenges.cloudflare.com

img-src      'self' data:
             https://*.link.com
             https://cdn.givechariot.com
             https://nowpayments.io

font-src     https://cdn.givechariot.com

style-src    'unsafe-inline'
```

`connect-src` for your deployment origin is the one that catches people. The form fetches its configuration and mints its payment intent from the donor's browser. `connect-src 'self'`, the starter policy, blocks both, and every visitor sees the card saying the form could not be reached. `script-src` needs the same origin: the snippet loads `/embed.js` from it.

`frame-src https://hooks.stripe.com` is the second. Stripe requires it for redirecting payment methods, including every card a bank challenges with 3-D Secure. Leave it out and the card path works until a bank asks a question, and that donor's gift dies with nothing on screen.

`frame-src https://www.paypal.com` is PayPal's equivalent. PayPal opens its approval window as a browser popup, which no policy of yours governs, but when a donor's browser blocks that popup, PayPal falls back to an overlay inside your page, and that overlay is a frame. Leave this out and the form works until a donor has popups blocked. `https://history.paypal.com` and `https://account.venmo.com` are the same line for Venmo, and only a deployment offering Venmo needs them.

`'self' data:` is on `img-src` because naming `img-src` at all stops images falling back to `default-src`, which would take the form's own art down. The PayPal and Venmo marks ship inside the bundle and are drawn as `data:` images (`packages/form/src/method-marks.ts`), so dropping `data:` from `img-src` takes them down too; the PayPal button is drawn as inline SVG (`packages/form/src/element.ts`). The element does not request `www.paypalobjects.com`.

`https://link.com` and `https://*.link.com` on `frame-src` and `connect-src`, and `https://*.link.com` on `img-src`, are for Stripe's Link, which the form leaves off. The card fields work without them.

`img-src https://nowpayments.io` is the crypto option's. Each coin in the list draws its logo from the crypto processor's own site, loaded when a donor opens the list. The button that opens the list draws the picked coin's, from the first paint on a form that opens on crypto. Left out, every row draws the round lettered mark it already draws for a coin the processor lists no logo for, and the button shows the coin's code alone. Only a deployment offering crypto loads them at all.

`connect-src https://api-m.paypal.com` is the one with the widest blast radius. The form asks PayPal which methods this donor is eligible for before it draws anything, so a blocked read is no PayPal buttons at all, on every page load.

The spam check uses the deployment origin already in `connect-src` when the deployment has no Turnstile key pair: the form reads a puzzle from your deployment and solves it in the donor's browser. A deployment holding a Turnstile pair needs the two `https://challenges.cloudflare.com` lines.

Chariot's lines are the fund option's alone. Chariot's button loads from `https://cdn.givechariot.com`, writes its fonts and inline `<style>` into your page, and draws the fund's window in a frame on `https://secure.dafpay.com` or in a popup. Leave one out and the donor-advised fund option fails on that page while every other way to give keeps working.

`style-src 'unsafe-inline'`: the form writes inline styles while it measures your page's colors and builds its card.

Two more, if either applies:

- A nonce-based policy works if the nonce is on the snippet's own tag: `<script src="…/embed.js" nonce="…" async>`. It propagates to the injected runtime and to every vendor script after it, PayPal's included, and PayPal carries the nonce on to the pieces it loads in turn. With no nonce on the pasted tag, nothing propagates and the runtime never loads.
- A cross-origin-isolated page cannot run this form. Stripe does not support cross-origin isolated sites: with `Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy` together, the form mounts and never becomes usable. `Cross-Origin-Opener-Policy: same-origin` on its own is enough to break the PayPal rail. PayPal drives its approval window through the handle the popup keeps on your page, that header cuts the handle, and the form reads the window as gone. The donor is looking at PayPal's real login screen while the form has already decided they walked away.

Vendor lists: Stripe's [integration security guide](https://docs.stripe.com/security/guide) and Cloudflare's [Turnstile CSP reference](https://developers.cloudflare.com/turnstile/reference/content-security-policy/).

## Theme the form

Two custom properties, set on the element or anything above it:

```html
<bg-donate-form
  form="frm_…"
  style="--donate-primary: #0f766e; --donate-corner: round"
></bg-donate-form>
```

The card is drawn in the Better Giving design registry's look: its greys, its buttons, text boxes and tick boxes. The card's words are set in your page's font, and the values a donor checks character by character, such as currency and coin codes, the coin amount to send, wallet addresses, memos, references and account numbers, use the system monospace. `--donate-primary` is the brand colour, and it re-themes the registry's accent around it: every solid block a donor acts on, the focus ring, the quiet action's words and the edge of the open payment rail. A colour too light to read on the card, or too light for the white words on its buttons, is drawn in a deeper shade of itself, unless it is written in a notation the form only approximates, such as `lab()` or `lch()`: that one is drawn as written. Unset, the card takes the colour saved for the form in `/admin`, or the organisation's brand colour where the form has none, and the registry's own blue where neither is saved. A colour your page sets wins over both, except the default itself written as `oklch(0.5198 0.1225 247.31)`, which counts as unset. `--donate-corner` picks its corners: `square`, `soft` (the default, the registry's corners), or `round`. Anything else in either falls back to what the element inherits. Where nothing above sets one, `--donate-primary` counts as unset and `--donate-corner` is `soft`. A browser without container style queries on custom properties draws the soft card whatever the corner is set to. `--donate-shade` is still accepted for pages that set it, and has no effect: every value draws the registry's grey. The card is light only: a dark host page gets a light card.

## Attributes

Every attribute is read as an attribute. Setting a property of the same name does nothing: use `setAttribute` or write it in the markup.

- `form`, required: the form's id. Without it the element shows a card naming the attribute.
- `variant` renders only `inline`. Any other value renders that way too.
- `program`, for a form that lets the donor choose a program and a page with its own program chooser: one of the form's program ids, or `""` for where it's needed most. While it names one, the form hides its own Program select and the gift carries that program. Change it and the form follows without starting over; a change made after Donate is pressed is taken when the donor is back on a step they edit. An id the form does not offer is ignored, and the form draws its own select. Pair it with `bg-donate:program`.
- `program-id`, set by the deployment's own program pages: the program every gift is credited to, whatever the form's program setting says. The form draws no Program select and no Program row on the review step. Where a gift is refused because that program stopped taking gifts, the failure screen says so and links to `/` in place of Try again. A change starts the form over.
- `open-monthly`: present, the form opens on a monthly gift where it offers monthly. A change starts the form over.
- `open-tribute`: present, the form opens with the dedication (in honor or in memory of someone) open and empty. A change starts the form over.
- `open-amount`: a positive amount in major units of the form's opening currency, written as plain digits with an optional decimal fraction up to the currency's precision (such as `50` or `25.50`; surrounding whitespace is ignored). Accepts both preset and custom amounts. Values that are malformed, outside the opening currency's bounds, rejected by the opening money rail's limit or rounding step, or supplied when the form opens on crypto or stock are silently ignored. A change starts the form over.
- `open-frequency`: the cadence to open on when the form offers it (`one_time`, `one-time`, `once`, `monthly`, `yearly`, or `annual`, case-insensitive; surrounding whitespace is ignored). Takes precedence over `open-monthly` when valid and offered; invalid or unoffered values are silently ignored. A change starts the form over.

`open-monthly`, `open-tribute`, `open-amount`, and `open-frequency` are where the form starts; the donor can change any of them. [`custom-elements.json`](../packages/form/custom-elements.json) is the list of attributes, part names, and tokens.
