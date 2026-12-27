import type { FormInputValues } from './fields';

// what a form opens on: one made on the forms list
// (src/routes/_app.admin.forms._index.tsx) or by an integration, and the settings row the donation
// page owns, made the first time anything asks for that page ($lib/server/pages/donation-page.ts).
// one set of figures for all, so a first gift on `/` and
// a first form offer the same amounts.

/**
 * the values a form is born with.
 *
 * `draft` matches the column default. two callers make theirs `live`: the donation page's row,
 * because that page takes gifts through it before anyone has edited it, and the forms list's create.
 *
 * the amount bounds open on figures rather than blank, the way the suggestions below do: both are
 * starting figures the operator edits, not bounds this module decides. `1.00` is set low enough to
 * block nothing — the floor a save actually enforces is `MIN_AMOUNT_MINOR` in
 * `$lib/server/forms/form-input.ts`, which is a different thing and argues itself there.
 * `10000.00` is a rail against a mistyped amount and a card that is not the donor's; no rule outside
 * this repo puts it at that figure.
 *
 * how often a gift may repeat and what a donor may pay by are not here: a new form follows the site's
 * choice, and its editor is where it gets its own.
 *
 * the list of sites is empty because a new form is on its default site alone, which no form stores
 * (./sites.ts). its snippet needs a site added before it can load elsewhere.
 */
export const NEW_FORM = {
	name: '',
	status: 'draft',
	// a form asks about no cause until somebody says otherwise, which is what the column defaults
	// to as well.
	program_mode: 'none',
	program_id: '',
	min_minor: '1.00',
	max_minor: '10000.00',
	// five suggestions rather than none, which is what a new form's tray shows before anyone
	// thinks about it; the operator edits or clears them in the row editor.
	suggested_amounts: ['25', '50', '100', '250', '500'],
	amount_labels: [] as string[],
	// nothing given back, which is what most forms are.
	benefit_description: '',
	benefit_value_minor: '',
	goal_minor: '',
	// blank is the form's own thank-you screen.
	landing_url: '',
	// blank is the organisation's colour.
	brand_colour: '',
	allowed_origins: [] as string[]
} as const satisfies FormInputValues;
