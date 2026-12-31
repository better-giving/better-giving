# Content policy

This page is for the organisation that deploys Standalone, and for anyone who finds something on a deployment that should not be there. The organisation that runs a deployment is responsible for what its public pages show.

## What is not allowed

Not on a public page of a deployment:

- anything illegal where the deployment operates
- child sexual abuse material
- hate against people for who they are
- harassment, threats, or someone's private information
- fraud, including a campaign that asks for money for something that is not real
- pretending to be another person or organisation

## What the public can write

Two places on a deployment show words from the public:

- A **supporter campaign** is a page a member of the public starts for the organisation. It shows the person's name, a title, a story, and optionally a photo for the campaign and a photo of the person (`packages/app/src/lib/server/db/schema.ts`, `supporter` and `supporterPage`).
- A **gift note** is a note a donor leaves with a gift and chooses to show in public (`donation.note_public`). It shows on the donation page, and also on the supporter campaign if the gift was made to one.

Staff write everything else, such as the organisation's own campaigns.

## Review or end a supporter campaign

A supporter campaign is not public until staff approve it, and later changes to its title, story, goal, end date or photo wait for approval too. The supporter's name and the photo of themselves beside it don't wait: they can change either at any time, and their public pages show it at once. Open the Supporter campaigns tab of Campaigns in `/admin`, open the campaign, then approve or decline it (`packages/app/src/lib/admin/supporter-pages/staff-campaign.tsx`). A message you add when you decline is emailed to the supporter. To stop new gifts to a live campaign, open it and press End campaign. Recurring gifts started on it keep charging until they’re stopped. An ended page stays readable at its address.

No screen takes an approved page off public view. To do that, set `hidden_at` on its row in the database: `UPDATE supporter_page SET hidden_at = unixepoch() * 1000 WHERE slug = 'PAGE_SLUG';` `PAGE_SLUG` is the last part of the page’s address, after `/f/`. This takes down the page and stops new gifts. The campaign photo’s own `/image/…` address still answers. To stop that too, first copy the photo’s address from the campaign in `/admin`, because the next step removes the photo there. Then run `UPDATE supporter_page SET photo_id = NULL WHERE slug = 'PAGE_SLUG';`, then restart the app, which can otherwise keep answering from memory. After that only the supporter and your signed-in staff can open the photo, and it stays in the database. A browser that already opened it may keep a copy, and so may a caching proxy or CDN in front of the app: clear the photo’s address there too. The supporter’s photo of themselves has its own address, which this doesn’t change.

To take a gift note off every page that shows it, open Public messages under Donations in `/admin` and press Hide message (`packages/app/src/routes/_app.admin.donations.messages.tsx`). The gift itself is untouched.

## Report a page

Anyone can report a page to the organisation that runs the deployment. Use the contact address the organisation publishes. Say which page it is and what is wrong with it.

If you run a deployment, publish a contact address on your site and read it. When a report is about child sexual abuse material, take the page off public view at once, as above, and report it to your local authority.

On Better Giving's own managed service, report to support@better.giving. Better Giving responds within 2 business days.

## Who can start a supporter campaign

A supporter must be 18 or older, or have a parent's or guardian's consent. The payment processors you connect also have their own age rules.

The software does not check age. Applying this rule is your policy to keep, for example in your supporter campaign terms and in how you answer reports.
