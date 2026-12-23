import { formatMinorWhole } from '../../donations/money';
import { FORM_CURRENCY } from '../../forms/amounts';
import type { ContactListRow } from './queries';

/** a donor as the list at /admin/donors is handed it, by the screen's loader and by Load more alike. */
export function listedDonor(c: ContactListRow) {
	return {
		id: c.id,
		displayName: c.displayName,
		// a donor who gave no name goes by their email, which is said once.
		email: c.primaryEmail === c.displayName ? null : c.primaryEmail,
		gifts: c.gifts,
		// written here and not in the component, where an `Intl` call would run on the Worker and
		// again in the browser, in two locales.
		given: formatMinorWhole(c.given, FORM_CURRENCY)
	};
}
