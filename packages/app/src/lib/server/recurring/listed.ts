import { formatMinor } from '../../donations/money';
import type { RecurringListRow } from './queries';

/**
 * a commitment as the list at /admin/recurring is handed it, by the screen's loader and by Load more
 * alike.
 *
 * an explicit projection rather than the row. the read already narrows `recurring_plan` to the
 * columns a list needs; this narrows again to what a browser is given, and turns the amount, which
 * must not be formatted in a component, into a string.
 */
export function listedRecurring(p: RecurringListRow) {
	return {
		id: p.id,
		donorName: p.donorName,
		// `null` for a donor nobody holds an address for, and the page draws the absence rather
		// than this standing something in for it.
		donorEmail: p.donorEmail,
		// formatted here rather than in the page: the currency decides where the decimal point
		// goes and the stored value is an integer number of minor units, so a component
		// rendering `amountMinor` renders a gift a hundred times its size.
		amount: formatMinor(p.amountMinor, p.currency),
		// the value, not the word. `FREQUENCY_LABELS` in `packages/form/src/v1.ts` is what the page
		// renders it with — `RecurringInterval` is a subtype of `Frequency`, so the lookup
		// type-checks and a cadence with no label there is a type error.
		interval: p.interval,
		// the value, not the word. `RECURRING_STATUS_LABELS` in `$lib/recurring/statuses.ts` is
		// what the page renders it with, and a state with no label there is a type error.
		status: p.status,
		// the instant, ISO, which `LocalTime` writes as the day in the viewer's zone
		// ($lib/admin/viewer-time.react.tsx).
		//
		// `null` travels as `null`, because it means "none expected" and covers both an ended
		// commitment and one whose rail has not yet said — two different sentences on the
		// screen, and neither is reachable from a date chosen here.
		nextChargeAt: p.nextChargeAt === null ? null : p.nextChargeAt.toISOString()
	};
}
