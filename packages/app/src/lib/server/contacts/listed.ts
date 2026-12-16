import { formatMinor } from '../../donations/money';
import { FORM_CURRENCY } from '../../forms/amounts';
import type { ContactListRow } from './queries';

/**
 * a donor as the list at /admin/donors is handed it, by the screen's loader and by Load more alike.
 *
 * an explicit projection rather than the row: `attributes` is the extension column and nothing
 * renders it yet, and shipping columns to the browser because they happened to be selected is how a
 * later column leaks by default.
 */
export function listedDonor(c: ContactListRow) {
	return {
		id: c.id,
		kind: c.kind,
		displayName: c.displayName,
		primaryEmail: c.primaryEmail,
		primaryPhone: c.primaryPhone,
		// the answer as stored, all three states of it. `null` is not "no" and must never be
		// projected as one: it is a donor nobody put the question to, which the donation
		// path accepts deliberately (`consentedToContact` in
		// `$lib/server/donations/quote-input.ts`). the word a screen shows is
		// `CONSENT_LABELS` in `$lib/contacts/consent.ts`, which a component may import.
		consentedToContact: c.consentedToContact,
		// how many gifts settled, as the integer it is counted as.
		gifts: c.gifts,
		// and what those gifts left the organisation, as the string a screen shows. the
		// division into major units is the last step before a page and its result is never
		// read back as a number (`$lib/donations/money.ts`), so it is taken here rather than
		// in the component: an `Intl` call in the page runs once on the Worker and again in
		// the browser, in two different locales, which is a hydration mismatch as well as a
		// lie about whose thousands separator it is.
		//
		// `FORM_CURRENCY` rather than a currency read off the rows. every form this
		// deployment writes carries that one code (`$lib/server/forms/queries.ts`), so a
		// donor's gifts are all in it — and the figure is a sum, which is a number only one
		// currency can be added into.
		given: formatMinor(c.given, FORM_CURRENCY),
		// the instant, ISO, which `LocalTime` writes as the day in the viewer's zone
		// ($lib/admin/viewer-time.react.tsx).
		createdAt: c.createdAt.toISOString()
	};
}
