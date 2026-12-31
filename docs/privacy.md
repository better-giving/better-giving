# Privacy

This page is for the organisation that deploys Standalone. It says what personal data a deployment holds, where it lives, and what you do about a donor's request to see or erase it. It describes what the code does today. It is not legal advice, and it is not a privacy statement for your donors. Write that yourself from what is here.

## Who is responsible

You are. The organisation that runs a deployment is the data controller for everything in it. Better Giving maintains the software and receives none of the data, unless you connect Claude or ChatGPT ([below](#what-goes-to-other-services)).

## What a deployment stores

Every table below is in the deployment's own database (`packages/app/src/lib/server/db/schema.ts`, `auth-schema.ts`).

**Donors** (`contact`). A donor's display name, first and last name, email address and phone number. Whether they said yes to being written to, kept as a yes, a no, or nothing recorded. The last answer wins, so a later gift can withdraw an earlier yes.

**Gifts** (`donation`). The amount, currency, fee and date of each gift, and the donor it belongs to. Also what the donor typed: their name, a postal address (street, city, state, postal code and country) when collected, a note, and if they chose one, a dedication ("in honor of" or "in memory of") with the person's name. A dedication can name someone to tell, with that person's name, email address and an optional message to them. The page the gift was made on is kept as the browser's `Origin` value. A note the donor made public is stored with the name printed over it.

**Stock and IRA pledges** (`pledge`). A gift of shares or from an IRA that a donor has said they will send: the ticker and number of shares, or the amount and the custodian they named, and a reference to quote. Also the same typed name, postal address, note, dedication, person to tell and optional message to them as a gift holds, which staff marking the pledge received copy onto the gift. The pledge row stays after that, linked to its gift.

**Employer matching** (`gift_match`). The employer name a donor gives for a matching-gift claim, and a private link token for the donor's page about that gift.

**Supporter campaigns** (`supporter`, `supporter_page`, `supporter_review`, `supporter_block`, `supporter_link`, `supporter_session`). A member of the public who starts a campaign gives a name and an email address, and can add a photo of themselves. A donor who asks for a sign-in link to see their gifts gets a `supporter` row too, with their name and email address. A campaign's page holds a title and a story. The supporter can also add a goal, an end date and a campaign photo. An end date is stored with the time zone it was chosen in. The title, story, goal, end date and campaign photo, the supporter's name and their own photo are public once the page is live. Their email address is not. Sign-in links and sessions are stored as hashes, and expired ones are swept out. Each version sent for approval is kept, with its title, story, goal, end date, time zone and photo, when it was sent, the decision, who made it and when, and any message from staff. If staff block a supporter, their email address is kept with the date and who blocked them.

**Staff accounts** (`auth_user`, `auth_account`, `auth_session`, `auth_verification`). A name and email address for each colleague you invite. A colleague's password is stored as a hash. The deployer's own password is a setting of the deployment and is not stored in the database. Each staff session keeps the IP address and browser user agent it was opened from.

**Payments** (`payment`, `recurring_plan`). Which processor took a gift, its reference ids and its state. The app never sees a card number. The donor's browser sends card details to the processor.

**Logs.** The server writes ordinary output, and where it goes depends on your host.

## What goes to other services

- **Payment processors.** Each gift's amount and currency, and a reference to the gift (`packages/app/src/lib/server/donations/quote.ts`). The app's server sends no name a donor typed. When a donor pays by card or bank debit through Stripe, or from a donor-advised fund through Chariot, the form sends that processor the name and email address they typed, from their browser (`packages/form/src/embed/stripe.ts`, `packages/form/src/embed/chariot.ts`). With Apple Pay or Google Pay, the form doesn't send Stripe the name or email address they typed. The processor collects what the donor enters on its own fields, under its own privacy policy.
- **Your mail provider.** The app sends mail over SMTP. Receipts, thank-you notes, dedication notices, matching-gift packs, supporter sign-in links and campaign review emails go through your provider, so it sees the recipient's address and the message.
- **The SEC.** While the Stocks rail is on, the deployment fetches the SEC's public ticker files from time to time ([Stock tickers](configuration.md#stock-tickers) says when) and names `MAIL_FROM` as its contact, as sec.gov requires. No donor data is sent. A donor's ticker search is answered from the stored list.
- **Zapier and webhooks.** If you connect them, gift events carry the donor's name and email address to the hook address you set.
- **QuickBooks.** If you connect it, each donor's name and email address go to your QuickBooks company with their gifts.
- **Claude and ChatGPT.** If you connect one, what it asks for goes through Better Giving's connector to the assistant. That can include donors' names, email addresses and gifts.
- **Cloudflare Turnstile.** If you set its keys, the browser of a donor, or of someone starting a supporter campaign, loads it, and the server sends Cloudflare that person's IP address with each check.
- **YouTube.** If a page shows a video, a donor's browser contacts YouTube when they press play. The server asks YouTube for a video's details when you add it, and sends no donor data.

## Where it lives, and backups

All of it is in the deployment's one database. Photos are in the same database.

A backup is a copy of that database, so it holds every table above. Treat a backup like the database. [Deployment](../DEPLOY.md#backups) shows how to take one and how to restore it.

## Consent

The donation form asks whether the donor wants to hear from the organisation. The box is unticked until the donor ticks it (`packages/form/src/connect.ts`). A donor you enter by hand in `/admin` has no answer recorded, which is different from a no.

Notes show on a public page only if the donor ticked the box for that. Staff can take a public note down.

## Access and erasure requests

There is no screen for either. You do them in the database.

**Access.** Look the donor up by email address in `contact`, then read their rows in `donation`, `pledge`, `gift_match`, `supporter`, `supporter_page`, `supporter_review` and `supporter_block`. Give the donor a copy.

**Erasure.** The app never hard-deletes a donor who has gifts. Gift rows point at the donor, and the database refuses a delete that leaves them pointing at nothing. The schema has an `archived_at` column on `contact` for this, but no screen or job in the app sets it today. You set it yourself. To erase a donor by hand:

1. Take a backup first.
2. On the donor's `contact` row, clear the first name, last name, legal name, email address and phone number. Reset `attributes` to `{}`, set the display name to a placeholder such as `Erased donor`, and set `archived_at`.
3. On each of their `donation` rows, clear `donor_name`, the donor postal address (`donor_street`, `donor_city`, `donor_state`, `donor_postal_code`, `donor_country`), the note, the dedication kind and name, and the notified name, email address and message (`tribute_notify_message`). Set `note_public` and `note_anonymous` to 0, and clear `note_hidden_at` and `note_shown_name`. The database refuses a shown name on a note that is not public.
4. Clear the same on each of their `pledge` rows, received or not, so a pledge marked received later copies none of it onto a gift. Run this one statement, with the donor's `contact` id in place of `CONTACT_ID`. It sets every column at once because the database checks the note and dedication columns in pairs, and refuses an update that clears one of a pair and leaves the other. The ticker, shares, custodian and reference stay: they say what the gift was.

   ```sql
   UPDATE pledge
   SET donor_name = NULL, note = NULL, note_public = 0, note_anonymous = 0, note_shown_name = NULL,
       tribute_kind = NULL, tribute_honoree = NULL,
       tribute_notify_name = NULL, tribute_notify_email = NULL,
       tribute_notify_message = NULL,
       donor_street = NULL, donor_city = NULL, donor_state = NULL,
       donor_postal_code = NULL, donor_country = NULL
   WHERE contact_id = 'CONTACT_ID';
   ```

5. Clear the employer on their `gift_match` rows.
6. If they ran a supporter campaign, set `hidden_at`, replace the title and story, and clear the photo and `hidden_note` on their `supporter_page` rows. The page's address and its settings carry the title too: replace the `slug` on those rows with an unused placeholder, and the `name` on the `form` row each one's `form_id` points to. Replace the title and story and clear the photo and message on their `supporter_review` rows. A page that has gifts is never deleted, so the page stays.
7. If they have a `supporter` row, with or without a campaign (a donor who asked for a sign-in link to see their gifts has one), delete their `supporter_block`, `supporter_link` and `supporter_session` rows. On the `supporter` row, clear the photo and replace the name and email address with placeholders. Both are required, and the address must be lowercase and unique.
8. Stop any repeating gift at the processor. Ask the processor and your mail provider to erase what they hold, and do the same in QuickBooks and any service your webhooks or Zapier send gifts to.
9. Remember the older backups. They still hold the erased data until they are replaced.

**What must stay.** The amount, currency and date of each gift, and its receipt record. Tax and accounting records need them, and the ledger is never edited. Keep these rows and let them point at the archived donor.

Check your local rules for how long you must keep records, and for how fast you must answer a request.
