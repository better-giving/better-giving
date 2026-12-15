// the Save press on a hosted site's /admin/payments: which payment methods and which cadences a
// donor may pick, stated once for the route's action and for the browser's pass before a submit.
//
// pure and not under `$lib/server/**`, so a component may import every name here and the browser
// runs the same schema the action parses with. each switch is a checkbox, and an unticked one
// submits no key (AGENTS.md, Forms), which conform reads as an empty list: so "at least one stays
// on" is a `min(1)` on each list, refused on save and never announced up front.
import { FREQUENCIES } from '@better-giving/form/v1';
import { z } from 'zod';

/** the press's form id. */
export const HOSTED_PAYMENTS_FORM_ID = 'payments-hosted';

/**
 * the payment methods a hosted site's operator switches, in the order `PAYMENT_METHODS` in
 * packages/form/src/v1.ts lists them. `card` stands for the card and both wallets, which ride the
 * card rail on the donor's page and are switched with it. `stock` and `ira_qcd` are pledge rails,
 * which a hosted site does not offer: its served config carries neither and its pledge presses
 * answer not-found (`publishedConfig` in $lib/server/forms/published-config.ts).
 */
export const HOSTED_PAYMENT_METHODS = ['card', 'ach', 'paypal', 'venmo', 'daf', 'crypto'] as const;
export type HostedPaymentMethod = (typeof HOSTED_PAYMENT_METHODS)[number];

/** the cadences a hosted site's operator switches: every one the element knows. */
export const HOSTED_FREQUENCIES = FREQUENCIES;
export type HostedFrequency = (typeof HOSTED_FREQUENCIES)[number];

/** what a save with every payment method off is told, under that list. */
export const NO_PAYMENT_METHOD = 'At least one payment method must stay on. Nothing was saved.';

/** what a save with every cadence off is told, under that list. */
export const NO_FREQUENCY = 'At least one choice for how often must stay on. Nothing was saved.';

export const HOSTED_PAYMENTS_INPUT = z.object({
	payment_methods: z.array(z.enum(HOSTED_PAYMENT_METHODS)).min(1, { error: NO_PAYMENT_METHOD }),
	frequencies: z.array(z.enum(HOSTED_FREQUENCIES)).min(1, { error: NO_FREQUENCY })
});
