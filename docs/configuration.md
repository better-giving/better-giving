# Configuration

Every configuration value is an environment variable. Compose reads the root `.env`, which is gitignored. `.env.example` names each one. A checkout command such as `pnpm db:migrate` reads `packages/app/.env` instead ([Contributing](../CONTRIBUTING.md)). On Fly.io the same names are secrets ([Deployment](../DEPLOY.md#flyio)).

`DATABASE_URL`, `PORT`, and `HOST` are not in `.env.example`. The container gets them from `compose.yaml` or `fly.toml`, and those files win over anything `.env` says.

A changed `.env` is read when the container is recreated ([Deployment](../DEPLOY.md#1-start-it)).

One install serves one organisation. The profile below is that organisation's. A second organisation is another install ([Architecture](architecture.md)).

## Every value

| Name | Where |
| --- | --- |
| `ADMIN_PASSWORD`, `BETTER_AUTH_SECRET` | [Sign-in](#sign-in) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional. [Sign-in](#sign-in) |
| `BETTER_GIVING_PORT` | Optional. The host port Compose publishes, 3000 when unset (`compose.yaml`) |
| `BETTER_AUTH_URL`, `TRUSTED_PROXY_HEADER` | [Your address](#your-address) |
| `NONPROFITS_API_KEY` | Optional. [Your organisation's profile](#your-organisations-profile) |
| `YOUTUBE_API_KEY` | Optional. [Videos](#videos) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `MAIL_FROM` | [Mail](#mail) |
| `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` | [Stripe](#stripe). All three or none |
| `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_API_URL`, `PAYPAL_WEBHOOK_ID`, `PAYPAL_CHARITY_RATE_APPROVED` | [PayPal](#paypal) |
| `CHARIOT_API_KEY`, `CHARIOT_CONNECT_ID`, `CHARIOT_API_URL`, `CHARIOT_WEBHOOK_SECRET` | [Chariot](#chariot) |
| `NOWPAYMENTS_API_KEY`, `NOWPAYMENTS_IPN_SECRET`, `NOWPAYMENTS_OUTCOME_CURRENCY` | [NOWPayments](#nowpayments) |
| `QUICKBOOKS_CLIENT_ID`, `QUICKBOOKS_CLIENT_SECRET`, `QUICKBOOKS_API_URL` | Optional. [QuickBooks](#quickbooks) |
| `QUICKBOOKS_REDIRECT_URI`, `QUICKBOOKS_SITE_LABEL` | Optional, set together. A shared return address ([QuickBooks](#quickbooks)) |

## Sign-in

| Name | What it is |
| --- | --- |
| `ADMIN_PASSWORD` | The deployer's sign-in at `/login`, username `admin`. At least 12 characters (`packages/operator/src/admin-password.ts`): `openssl rand -base64 24` |
| `BETTER_AUTH_SECRET` | The key that signs sign-in sessions: `openssl rand -base64 32`. Changing it signs everyone out |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional. OAuth 2.0 Web client credentials from Google Cloud for member sign-in with Google on `/login` and `/join` |

The server refuses to start without `ADMIN_PASSWORD` or `BETTER_AUTH_SECRET`, or on a password under 12 characters, and says why. `ADMIN_PASSWORD` is the deployer's credential. Keep it in a password manager: recovery is whoever holds `.env`. Colleagues are invited from `/admin/members`, set their own, and reset a forgotten one from the sign-in page. That reset never reaches this credential. A colleague sees forms, gifts, donors, and the books. Organization, Settings, Integrations, Payments, and QuickBooks are the deployer's alone (`packages/app/src/lib/admin/destinations.ts`), and so is adding a new site to a form: a colleague can select sites already used by a form.

To let invited members sign in with Google, create a Web application OAuth 2.0 client in Google Cloud, add `<your-origin>/auth/google/callback` (using `BETTER_AUTH_URL` when set) as an authorized redirect URI, and set both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env`, then recreate the app. Behind an `https` proxy, set `BETTER_AUTH_URL` too, or Google sign-in may not finish. Google sign-in stays invite-only: only existing members and addresses with a live invitation can sign in, and the deployer's `admin` account remains password-only. While either variable is unset, the button stays hidden and `/auth/google/callback` answers 404.

## Your address

`BETTER_AUTH_URL` is the public origin, such as `https://give.example.org`. The `setup-webhook` command registers Stripe, PayPal and Chariot payment notices at the one in `.env`, and stops without it. NOWPayments' notices go to the address the gift was made through, whether or not this is set. QuickBooks is connected at it, every donation form's snippet points at it, and it is every form's default site. Unset, those three use the origin of the request in front of them. Supporter campaigns' sign-in and confirm links are built on it alone: unset, none is mailed, and the server log says so. Employer match reminders need it too: unset, none is sent. It does not decide which origin may carry a session cookie.

With `TRUSTED_PROXY_HEADER` unset, the client address is the TCP peer (`packages/app/src/lib/server/runtime/client-ip.ts`). Behind a proxy that peer is the proxy, and every donor shares one rate-limit bucket. Set the variable to the header your proxy writes the client address into, such as `x-forwarded-for` (its right-most entry is read). The app also reads `x-forwarded-proto` for the scheme once a proxy header is set. Set it only when every request passes through that proxy.

The proxy must pass the original `Host` header. The app's own pages take a form only from the host the request names, so behind a proxy that sends its own `Host`, as nginx does by default, sign-in, dashboard saves and supporter forms are refused.

The session cookie is `Secure` unless `NODE_ENV` is not `production` and the origin is loopback (`isLoopbackHost` in `packages/app/src/lib/server/auth/env.ts`: `localhost`, a host ending in `.localhost`, `127.x` or `[::1]`). The image sets `NODE_ENV=production`, so a deployment's cookie is always `Secure`: a browser served the page over plain `http` may drop it, and sign-in returns to the form with no error. Serve the deployment over `https`.

With `NODE_ENV=production`, the server refuses to start on a `BETTER_AUTH_URL` naming a loopback host, because every link it builds, mailed sign-in links included, would name the server's own machine (`loopbackPinRefusal` in the same file). `pnpm dev` and any other `NODE_ENV` take it.

## Your organisation's profile

In `/admin`, Organization: find the organisation by name or EIN, which fills the registered name, EIN, and address from the IRS files, then Save. No donation form takes gifts until the registered name and EIN are in (`packages/app/src/lib/server/org/identity.ts`). A donation form can be created without them, and its page says what is missing. Alerts about gifts, refunds, and dispute deadlines go to every member who has joined (under Members). While no member has joined, nobody receives them: the app's log holds an alert's headline, and the gift's ID where the alert has one, but not details such as the date a dispute must be answered by.

The lookup calls Better Giving's nonprofit service at `nonprofits.better.giving`. Without a key it allows a request a minute and 25 a day. `NONPROFITS_API_KEY` raises that. When it can't answer, Organization says so and the boxes save as typed.

Registered name, EIN, address, brand colour, receipt message, website, social links, and logo are rows in the database. Mission, vision, and banner are edited on Home page and go live when you save them. US 501(c)(3) only: the EIN is checked to the digit and stored `12-3456789`. Another jurisdiction forks and changes that rule.

If donors get something back for a gift (a gala ticket, member perks), fill in Benefit and Fair market value on the donation form, or in the campaign's settings. The receipt then names the benefit and its value, and the deductible part of the gift is what the donor gave above that value. Such a form takes one-time gifts only, none from stock, crypto, an IRA or a donor-advised fund, and its smallest gift can't be below the value. Every other receipt says that nothing was given in exchange, so fill the boxes in before the form takes its first gift. Your organisation makes the claim. A tax professional reviews it.

## Mail

Set `SMTP_HOST`, `SMTP_USERNAME`, `SMTP_PASSWORD` and `MAIL_FROM`, then recreate the container. In **Settings**, open **Mail** and select **Send test email**. You can omit `SMTP_PORT`.

Until you configure mail, donors won’t receive receipts. Send your own written acknowledgment in the meantime. A donor needs one to deduct a gift of $250 or more.

### Mail port

This app dials port 465 and nothing else. Leave `SMTP_PORT` unset or set it to `465`. Port 465 is encrypted from the first byte (implicit TLS). Port 25 (server-to-server relay) and port 587 are refused: 587 opens in the clear and upgrades only if the server offers `STARTTLS` in a plaintext reply, so anything on the network path can strip that offer and receive credentials in the clear. Almost every provider offers 465 alongside 587 (Resend, Amazon SES, Mailgun, SendGrid, and ZeptoMail all do); Postmark documents no 465 and cannot be used here.

### Mail host

Set `SMTP_HOST` to a bare submission hostname (for example `smtp.resend.com`), never a full `smtp://…` URL or a `host:port` pair. A local mail catcher or address on `localhost`, a private network, or link-local range is refused by name. The host must present a valid TLS certificate that is in date, issued for that hostname, and signed by a public certificate authority; self-signed certificates are refused.

### Mail credentials

Set `SMTP_USERNAME` and `SMTP_PASSWORD` separately and paste each key or password verbatim as the provider shows it without escaping. For providers whose credential is an API key, paste the API key as `SMTP_PASSWORD`.

| Provider | `SMTP_HOST` | `SMTP_USERNAME` | `SMTP_PASSWORD` |
| --- | --- | --- | --- |
| Resend | `smtp.resend.com` | `resend` | `re_xxxxxxxx` |
| Amazon SES | `email-smtp.<region>.amazonaws.com` | your SES SMTP user | its SMTP password |
| Mailgun | `smtp.mailgun.org` | `postmaster@<your-domain>` | its password |
| SendGrid | `smtp.sendgrid.net` | `apikey` | `SG.xxxxxxxx` |
| ZeptoMail | `smtp.zeptomail.com` | `emailapikey` | the Mail Agent's send-mail token |
| your own MTA | `mail.example.org` | `user` | `password` |

### Mail sender address

Set `MAIL_FROM` to a bare email address such as `donate@example.org` (never `Name <donate@example.org>`) because it also serves as the SMTP envelope sender. The address must be authorized for the configured SMTP login. If the mail host refuses messages over SPF, DKIM, or DMARC, update the DNS records for your sending domain. A `5.7.x` relay or policy refusal can also mean the [mail credentials](#mail-credentials) are wrong or missing relay permission for this sender address.

## Payments

Add the processor’s keys to `.env`. For Stripe, PayPal and Chariot, set [your public address](#your-address), register payment notifications and save the output in `.env` before recreating the container. [NOWPayments](#nowpayments) registers each payment separately.

The form omits processors without a notification value. If you set a key but notifications fail to arrive, a donor can be charged without the gift appearing in your books. Check the processor’s delivery history if a gift is missing.

```sh
docker compose run --rm app node scripts/setup-webhook.ts stripe     # or paypal, chariot
docker compose up -d --force-recreate app                            # after adding the printed line
```

The command reads `.env` and `BETTER_AUTH_URL`, registers this deployment's notice address on that processor's account, and prints the line `.env` takes (two on Chariot's first run). Everything else it says goes to stderr. It exits 1 on a missing value or a refusal, and 2 on a name it does not know (`packages/app/scripts/setup-webhook.ts`). `run --rm` reads `.env` as it is now. `docker compose exec app …` reads what the running container started with, so it needs a recreate first. From a checkout, `pnpm -s setup-webhook:<name>` does the same against `packages/app/.env`.

Then, under Payments, open each processor marked Recurring not set up and press Set up recurring gifts. A form can take gifts once one processor can settle a gift: its keys and its payment-notice value. Keys alone leave the form offline (`packages/app/src/lib/server/forms/readiness.ts`). Every payment method starts ticked under Payments, and a form left with only methods this deployment can't take is offline too (`packages/app/src/lib/server/forms/published-config.ts`).

On Fly.io the same command runs over SSH and the printed line is imported as a secret ([Deployment](../DEPLOY.md#flyio)).

### Stripe

#### Stripe keys

Use `STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY` from the same Stripe account and mode. In Stripe, open **API keys** under **Developers**. Check that the publishable key starts with `pk_`. The form sends this key to the browser. Stripe rejects mismatched keys on the first charge. If you use a restricted key (`rk_`) instead of a standard secret key (`sk_`), grant read and write permissions for payment intents, customers, products, prices, subscriptions, payment method domains, and webhook endpoints, plus read permissions for account settings, payment method configurations, charges, invoices, refunds, disputes, and balance transactions.

#### Stripe payment notices

**Before you repeat the [registration command](#payments) for Stripe**, check whether you can fix the endpoint in Stripe instead. Under **Workbench**, open **Webhooks** and select your endpoint to re-enable it or reveal its signing secret. Test and live endpoints use different secrets.

If an upgrade adds an event, rerun the command when nobody is giving. It deletes the old endpoint and creates a new one. Save the new `STRIPE_WEBHOOK_SECRET` immediately. Stripe won’t retry deliveries to a deleted destination.

To forward failed recurring payments, open **Webhooks** under **Integrations** and select **Charge failed** under **Recurring gifts**. Each failed renewal attempt Stripe reports triggers an event. A failed first payment on the donation form does not.

Bank debits: a donor whose bank could not be verified instantly confirms a deposit Stripe sends. The usual one is $0.01 with a bank descriptor starting `SM`. Two small deposits are the fallback. Stripe emails the confirmation link when it has the donor's email, which this form sends. This deployment sends nothing for that step, so leave Stripe's customer emails switched on under **Emails** in Stripe’s settings. Switched off, nobody tells the donor, and the gift expires unverified after ten days.

### PayPal

#### PayPal credentials and API URL

Set `PAYPAL_CLIENT_ID` and `PAYPAL_CLIENT_SECRET`, one pair from one app in PayPal's developer dashboard. `PAYPAL_API_URL` is optional: unset is `https://api-m.paypal.com`, and a sandbox app takes `https://api-m.sandbox.paypal.com` (an `https` origin with no path, query, or fragment). Make sure the credentials and API URL match the same environment (live or sandbox). If PayPal returns `403` (`NOT_AUTHORIZED` or `PERMISSION_DENIED`), check that required features such as Subscriptions and Webhooks are enabled on the PayPal app and that the record belongs to the same PayPal account.

#### PayPal payment notices

The [registration command](#payments) with `paypal` as the last argument registers the listener on that app, subscribed to every event this deployment reads, and prints `PAYPAL_WEBHOOK_ID`. A listener already at this address is kept and its subscription brought level, so a re-run is the repair after an upgrade adds an event. Without a listener, a one-off PayPal gift stays approved and is not captured. The capture is made from `CHECKOUT.ORDER.APPROVED` (`packages/app/src/lib/server/payments/paypal.ts`). A repeating gift is still collected by PayPal on its own schedule, and this deployment does not hear about it. Two refusals need something from you: a `BETTER_AUTH_URL` that is not `https://`, and an app already holding PayPal's cap of ten listeners. Delete one you no longer use, or use another app's credentials. Switch Customer disputes on for the app in PayPal's developer dashboard. A new app often already has it selected ([Refunds and disputes](../DEPLOY.md#refunds-and-disputes)).

PayPal retries a failed payment under a repeating gift on its own, up to twice in a billing cycle, and counts one failure when the second retry fails. After one cycle fails (`PAYMENT_FAILURE_THRESHOLD` in `packages/app/src/lib/server/payments/paypal.ts`), PayPal suspends the gift, it reads Payment failed here, and PayPal stops trying until the gift is restarted in PayPal. Each failed payment under a repeating gift that has already collected is sent to the webhook destinations subscribed to Recurring charge failed.

#### PayPal charity rate

PayPal reports on no call which rate an account is on, so set `PAYPAL_CHARITY_RATE_APPROVED=true` only if PayPal has approved this organisation for it. Set wrongly, a donor covering fees is quoted less than the gift costs and the org nets less than the donor gave. Left unset on an approved account, the surplus reaches the org. PayPal's page under Payments shows which rate is quoted.

### Chariot

Gifts from a donor-advised fund, one-time only.

#### Chariot credentials and API URL

Chariot issues keys by email: sandbox keys from support@givechariot.com, and live keys from integrations@givechariot.com after Chariot reviews a test form's address, a recording of a gift made on it, a fund that is not yet integrated, and a go-live date. Set `CHARIOT_API_KEY` and `MAIL_FROM`. `CHARIOT_API_URL` is optional: unset is `https://api.givechariot.com`, and sandbox keys take `https://sandboxapi.givechariot.com`. Make sure the key and API URL match the same environment (live or sandbox).

#### Chariot payment notices

Save the organisation's EIN in Organization, then run the [registration command](#payments) with `chariot`. It finds the organisation in Chariot's directory by that EIN, connects it with `MAIL_FROM` as Chariot's contact, and prints `CHARIOT_CONNECT_ID` and `CHARIOT_WEBHOOK_SECRET`, one line each. An ID alone does not mean the connection is active. Donors can give only after Chariot activates it. A re-run with `CHARIOT_CONNECT_ID` in `.env` reads neither Organization nor Chariot's directory: it replaces the notice subscription and prints only the new `CHARIOT_WEBHOOK_SECRET`. Without it, a re-run gets back the Connect Chariot already holds, so the printed `CHARIOT_CONNECT_ID` is the same one. Take a sandbox id out of `.env` before using live keys. Sandbox and live are different servers, and a set id skips creating the Connect (`packages/app/src/lib/server/payments/webhook-setup.ts`). Without the notice address registered, a grant never reads received, so a re-run is the repair.

A gift reads pending until you mark it received. The organisation matches the arriving payment by the tracking id `/admin` Donations shows beside it and marks the grant received in Chariot's dashboard, and only then does it reach the books, with Chariot's fee. The donor gets an email when the grant request is sent and a thank-you when it is received. Neither is a tax receipt, because the fund's provider receipted the donor's contribution to the fund. A grant cancelled before it was received reads cancelled and emails nobody. One cancelled after it was marked received, through Chariot's support, reads Refunded: the whole gift comes out of the donor's total and the books as any refund does ([Refunds and disputes](../DEPLOY.md#refunds-and-disputes)), and the donor, thanked at receipt, is sent the refund notice. A grant received and cancelled before this deployment recorded the receipt is booked and refunded in one delivery, and nobody is emailed.

### NOWPayments

One-time crypto gifts.

#### NOWPayments credentials and payout currency

Set `NOWPAYMENTS_API_KEY`, `NOWPAYMENTS_IPN_SECRET`, and `NOWPAYMENTS_OUTCOME_CURRENCY`. NOWPayments notifies the address each payment names, so a gift is registered when it is created, not by `setup-webhook`. The payout currency is the lowercase code of the outcome wallet set in NOWPayments' dashboard, such as `usdttrc20`. A gift's minimum is priced against it, so a code that disagrees with the wallet quotes minimums for the wrong coin. A gift is valued at what arrived, not at what was quoted. NOWPayments runs against the live API only (a sandbox key is rejected), and rehearsing is [a second deployment](../DEPLOY.md#a-rehearsal-deployment).

#### NOWPayments IPN secret

Set these in NOWPayments' dashboard before the first gift. Its help pages call the settings area Payment Settings in some places and Store Settings in others.

- The IPN secret is generated there and shown once. `NOWPAYMENTS_IPN_SECRET` is that value. A different secret refuses every notification, so a crypto gift settles only when the thirty-minute read below reaches it.
- Instant Payment Notifications: Timeout and Number of recurrent notifications. Set both as high as the dashboard allows. A notification this deployment could not take is sent again only that many times. A repeat is harmless. A gift still pending here whose notification's retries ran out is caught by the thirty-minute read below, one NOWPayments has since refunded included. A refund of a gift that already settled here is not: its own notification is the only thing that records it, and one whose retries ran out shows in NOWPayments' dashboard and never in `/admin`.
- One outcome wallet, in the coin `NOWPAYMENTS_OUTCOME_CURRENCY` names. This deployment does not name an outcome currency on the payment it creates (`createIntent` in `packages/app/src/lib/server/payments/nowpayments.ts`). Minimums are quoted against `NOWPAYMENTS_OUTCOME_CURRENCY`. A second wallet in the dashboard does not by itself send one coin there while those minimums stay on the first.
- Coins settings: at least one coin switched on. The donor's list is the coins switched on that NOWPayments also marks enabled and available for payment (`acceptedCoinOf` in `packages/app/src/lib/server/payments/nowpayments.ts`). A coin switched off later is refused when a donor picks it.
- The payout arrives net of NOWPayments' fee. A donor sends the amount quoted and the account is charged, so a gift a donor did not choose to cover the fee on lands short by it. The rate quoted to a donor is 1% (`NOWPAYMENTS_FEE_RULE` in `packages/app/src/lib/server/payments/fees.ts`). The fee read off a payment is the sum of its deposit, service, and withdrawal parts when that sum is in US dollars or in the coin the donor paid. A non-zero fee in any other coin, often the payout coin, is left for an operator to enter (`feeInCents` in `packages/app/src/lib/server/payments/nowpayments.ts`). A payment markup set in NOWPayments' dashboard is not cleared when the gift is created, so it stacks on that 1%.
- A second deposit to a gift's address is its own payment when NOWPayments reports it, recorded at what arrived. A deposit in the wrong coin or on the wrong network stays with NOWPayments until the account processes it. Neither becomes a gift here at every dashboard setting.

Let NOWPayments through the firewall. Its notifications arrive at the deployment's own address, and a bot or firewall rule in front of it drops them with no error here. An ordinary gift still pending is booked by the thirty-minute read below, so entering that gift by hand books it twice. What a dropped notification loses is a refund of a gift that already settled, and a repeat deposit that no notification names. NOWPayments gives its sending addresses to allowlist on request, at partners@nowpayments.io.

A missed notification is caught up every thirty minutes: the deployment reads each crypto gift still pending after half an hour, and again half an hour after each read, until a day after its address closes, and settles or closes it. A run reads at most 100. One payment's own fault does not stop the rest. A read NOWPayments does not answer stops the run (`packages/app/src/lib/server/donations/pending-crypto-read.ts`). A payment the read finds already refunded is settled and refunded in the same pass ([Refunds and disputes](../DEPLOY.md#refunds-and-disputes)). The one exception is a repeat deposit whose notification never arrived: nothing names that payment to read, so it appears in NOWPayments' dashboard and never in `/admin` until entered by hand.

## Videos

Videos are added in `/admin`, on the Home page or on a campaign, under Videos. The server reads the video's title and poster from YouTube once, when it is added, and stores both. Donors are shown that copy, and their browser contacts YouTube only after they press play. A video must be public or unlisted, and a page shows at most 6.

`YOUTUBE_API_KEY` is optional. It is a YouTube Data API v3 key from a Google Cloud project with that API enabled ([Google's guide](https://developers.google.com/youtube/v3/getting-started)). Set, a video's length is read when it is added and shown beside it. Unset, or when YouTube doesn't answer, the video is added without a length. A video added before the key was set keeps no length until it is removed and added again.

## Stock tickers

A donor giving stock picks it from the ticker list the deployment stores, so their search never leaves your server. The list is the SEC's public company and mutual fund ticker files ([company_tickers_exchange.json](https://www.sec.gov/files/company_tickers_exchange.json) and [company_tickers_mf.json](https://www.sec.gov/files/company_tickers_mf.json), source: U.S. Securities and Exchange Commission). It is fetched while the Stocks rail is on, whenever a donor searches and the list held has not changed in a day, and only the rows that changed are written. Enabling Stocks under Payments, or saving it there later, also fetches it straight away when no list is held or the one held has not changed in a day, so the first list does not wait for a search. sec.gov refuses a request that names no contact, so the fetch names `MAIL_FROM`. The server needs outbound access to `www.sec.gov`. A fetch that fails keeps the list from before and sends an alert to every joined member (`packages/app/src/lib/server/donations/ticker-refresh.ts`).

## The spam check

Donation forms and the form for starting a supporter campaign use ALTCHA. The browser requests a single-use challenge from your deployment and solves it locally before sending the form. ALTCHA needs no account, third-party script or extra entry in your [content security policy](embed.md).

## QuickBooks

Optional. QuickBooks posts every settled gift and every correcting entry into the organisation's own books, and every refund and dispute of a gift it received. A deployment that never connects it still takes gifts through its processors.

### QuickBooks app credentials

Register an app with Intuit first. At [developer.intuit.com](https://developer.intuit.com), create an app and take its client id and secret from Keys and credentials. Each app carries two pairs: Development, which works only against sandbox companies, and Production, which works only against real ones. The Production pair does not exist until Intuit approves the questionnaire behind it. Take both halves from the same pair: a Development client id beside a Production secret is refused at the first call.

Register the return address on that same app, under Redirect URIs: this deployment's address followed by `/quickbooks/callback`, for example `https://donate.example.org/quickbooks/callback`. Without it registered, Intuit refuses the round trip and no company can be connected: the address sent to Intuit has to match one on the app to the character. A Development pair accepts a localhost redirect, so connecting a sandbox company from `pnpm dev` needs no tunnel. A Production pair accepts only `https` and refuses localhost and an IP address. A rehearsal deployment answers at its own address, so register that one too, or use a second app for it.

Set `QUICKBOOKS_CLIENT_ID`, `QUICKBOOKS_CLIENT_SECRET` and `QUICKBOOKS_API_URL` in `.env`, then recreate the app. Use `https://sandbox-quickbooks.api.intuit.com` for a sandbox company with Development credentials and `https://quickbooks.api.intuit.com` for a real company with Production credentials.

Only the deployer can connect the company. In `/admin`, open **QuickBooks** under **Integrations**.

### QuickBooks shared return address

One Intuit app can serve many deployments through a shared return address. Intuit matches redirect URIs exactly and takes no wildcard, so an app shared by many deployments registers one address, and that address sends each browser on to its own deployment's `/quickbooks/callback`. Set `QUICKBOOKS_REDIRECT_URI` to that registered address (an `http` or `https` URL with no `#` fragment, which Intuit refuses) and `QUICKBOOKS_SITE_LABEL` to this deployment's label there (lowercase letters, digits and inner hyphens, at most 63 characters). Set both or neither: with only one set, or either in the wrong form, no company can be connected until it is fixed. Set `BETTER_AUTH_URL` to the public origin where the connection starts, for example `https://give.example.org`. The shared return address must forward the browser to that same host for this site label. Otherwise the browser won’t send the `state` cookie and the connection will fail. With both set, the consent screen and the code exchange both send the shared address, every OAuth `state` opens with the label and a `.`, and this deployment registers no address of its own. The client id, secret and API address all come from whoever runs the shared app: keys from a new app would not match the registered address. Whatever the address forwards, this deployment still checks the state's signature, label and expiry against the cookie it set before it exchanges the code.

On the QuickBooks page, choose accounts for Income, Processing fees, each processor you use and gifts recorded by hand. A gift waits until the accounts it needs are chosen. Disconnecting clears the accounts and the date.

By default, sync starts with the day you connect a company: gifts and corrections dated that day are eligible, including any recorded before you connected. The day is the one in your browser’s time zone, or in UTC if the site doesn’t know your time zone, and **Sync gifts from** shows it. The day also starts at midnight UTC where that comes first, so west of UTC, online gifts from the last hours of the day before are included. Gifts still waiting when you disconnect or change companies go to the next company you connect. If you change the start date, sync begins at midnight UTC on the date you choose. Moving it back queues newly eligible gifts and unsent corrections in date order. New gifts take priority, so a long history can take time to send. See [Background work](../DEPLOY.md#background-work).

Moving the date forward removes earlier gifts and corrections from the queue only if the site hasn’t tried to send them yet. Gifts and corrections the site has already tried to send can still sync. See [outbox.ts](../packages/app/src/lib/server/accounting/outbox.ts) for how the start date applies to gifts.

A refund or dispute goes over only after its gift, and only to the company its gift went to. A refund of a gift QuickBooks received is sent after that gift, whatever day the refund lands. One of a gift the connected company never got, because it was dated before the start date or went to another company, isn’t sent: the connected company’s books hold nothing for it to take back. A dispute goes over the same way: the money leaving, the money put back if it is won, and any fee or amount its close corrects, won or lost.

The site retries temporary sync failures automatically and emails you at most once a day while the problem lasts. If Intuit rejects the connection, the QuickBooks page says why and what to do, such as **Sign in again**. Reconnecting to the same company keeps your accounts and start date, unless you disconnected first. If you switch companies, the start date becomes the day you switch, but anything already sent to the old company isn’t sent to the new one. If you switch without disconnecting first, choose the new company’s accounts and select **Save accounts** before sync can resume.

Once the problem is fixed, use the button in the page’s **Sync** section to retry the entries the site gave up on. Reconnecting alone won’t resend those. Entries that were only waiting for the connection are sent automatically, and so are entries waiting for an account choice after you save it.

Disconnect revokes the credential at Intuit and drops the connection here. Nothing already in the books is touched, and nothing further is sent.

## Zapier

Optional. It starts a Zap on three events: a settled gift (each charge of a recurring gift included), a donor's first settled gift, and money from a gift going back to the donor, which is a refund or a dispute the organisation lost. A refund the processor reports as failed after its event was queued is dropped if that event has not gone out yet. One already sent has reached your Zaps, and no event follows to say the money came back. A gift refunded before its New Gift delivery went out is still delivered. Each reaches your Zaps within about a minute. A burst goes over at the delivery pace under [Background work](../DEPLOY.md#background-work).

In **Integrations**, open **Zapier** and select **Generate key**. Copy the full key before closing the dialog. If you lose it, you’ll need to replace it.

Open the Better Giving Zapier app using the invite link from the person who published it. Connect with your site’s HTTPS address and the key. Choose **New Gift**, **New Donor** or **Gift Refunded** as the trigger.

**Replace key** disconnects every Zap that uses the old key. Copy the new key while it’s visible. Reconnect each Zap and turn it on. If it still looks active, turn it off and back on to renew its subscription.

If deliveries fall behind, check for a paused or failing Zap. Better Giving retries failed deliveries for up to three days. Turning off or deleting a Zap removes its subscription immediately.

## Your own systems

Open **API** under **Integrations** for the read API and webhook specification. Your site serves the specification at `/integrations/openapi.json` and instructions for a coding agent at `/integrations/agent-prompt.md`. Both documents are public.
