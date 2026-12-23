// the orders the donor file can be read in, in the one place both the read and the screen's
// address may import from.
//
// not under `$lib/server/**`, deliberately, and for the reason ./kinds.ts states: the array is
// what `listContacts` in `$lib/server/contacts/queries.ts` accepts *and* what
// the screen's address is read against (`$lib/server/contacts/list-order.ts`), and those are the two
// halves of one rule — what the read can order by, and what an operator may put in the address. under
// `$lib/server/**` the screen could not import it at all, and the list would be re-declared in the
// route with nothing tying the two together.
//
// the dependency runs server -> shared and never back: the query module imports this, this imports
// nothing. `packages/app/src/routes.spec.ts` is what would catch the other direction — a route
// naming a `$lib/server/**` identifier from an export react router ships to the browser puts D1 and
// this deployment's secrets in the bundle a visitor downloads.

export const CONTACT_SORTS = ['name', 'gifts', 'given'] as const;
export type ContactSort = (typeof CONTACT_SORTS)[number];

/** the orders the subscribers list can be read in: each names the figure it sorts by. */
export const SUBSCRIBER_SORTS = ['name', 'billedMonth', 'pendingMonth', 'pendingYear'] as const;
export type SubscriberSort = (typeof SUBSCRIBER_SORTS)[number];

/**
 * which way a sorted column runs.
 *
 * these two words rather than `ascending`/`descending`, which is `aria-sort`'s vocabulary and the
 * head's own: this pair is what stands in an address, and an address is read and typed by a person.
 */
export type SortDir = 'asc' | 'desc';
