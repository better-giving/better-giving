import { formatMinorWhole } from '../../donations/money';
import { FORM_CURRENCY } from '../../forms/amounts';
import type { ContactListRow } from './queries';
import type { SubscriberRow } from './subscribers';

/** a donor who gave no name goes by their email, which is said once. */
const named = (c: Pick<ContactListRow, 'displayName' | 'primaryEmail'>) => ({
	displayName: c.displayName,
	email: c.primaryEmail === c.displayName ? null : c.primaryEmail
});

const whole = (amountMinor: number) => formatMinorWhole(amountMinor, FORM_CURRENCY);

/** a donor as the list at /admin/donors is handed it, by the screen's loader and by Load more alike. */
export function listedDonor(c: ContactListRow) {
	return {
		id: c.id,
		...named(c),
		gifts: c.gifts,
		// written here and not in the component, where an `Intl` call would run on the Worker and
		// again in the browser, in two locales.
		given: whole(c.given)
	};
}

/** a subscriber as the list at /admin/donors/subscribers is handed it. null is a figure of nothing. */
export function listedSubscriber(c: SubscriberRow) {
	const figure = (amountMinor: number) => (amountMinor === 0 ? null : whole(amountMinor));
	return {
		id: c.id,
		...named(c),
		active: c.active,
		failed: c.failed,
		billedMonth: figure(c.billedMonth),
		pendingMonth: figure(c.pendingMonth),
		pendingYear: figure(c.pendingYear)
	};
}
