import { formatMinor } from '../../donations/money';
import { pickableAccounts } from '../db/accounts';
import type { EntryGroupListRow } from './queries';

/**
 * every account a line may name, keyed by id, each with what it is called on /admin/books: in the
 * picker that chose it, in the dialog that states the press, and on every line it names.
 *
 * one spelling for all three, so an account reads identically in the box that chose it and in the
 * entry it produced. the code leads because it is what an accountant reconciles by.
 */
export const ACCOUNT_LABELS: ReadonlyMap<string, string> = new Map(
	pickableAccounts().map(({ id, code, name }) => [id, `${code} — ${name}`])
);

/**
 * one line of an entry, as a reader sees it: the account, and the figure with the side it is on.
 *
 * the sign is written rather than left to the formatter. `formatMinor` renders a credit as
 * `-$4.75` and a debit as `$4.75`, so a column of them shows a mark on half the lines and nothing
 * on the other half — which reads as an amount being negative rather than as the two sides of one
 * entry. `+` is a debit and `−` is a credit, project-wide (./posting.ts).
 */
function line(label: string, amountMinor: number, currency: string): string {
	const side = amountMinor < 0 ? '−' : '+';
	return `${label} ${side}${formatMinor(Math.abs(amountMinor), currency)}`;
}

/**
 * every line of an entry, in posting order, each account named.
 *
 * every account a line can name is in `ACCOUNT_LABELS`: `ledger_entry.account_id` carries a composite
 * `(id, is_postable)` foreign key and the map is every postable account. the fallback is therefore
 * unreachable and is the id rather than a word — a name invented for an account that is not there
 * would be the one thing on this screen nobody could check.
 */
export function movementOf(group: EntryGroupListRow): string[] {
	return group.lines.map((l) =>
		line(ACCOUNT_LABELS.get(l.accountId) ?? l.accountId, l.amountMinor, group.currency)
	);
}

/**
 * an entry as the list at /admin/books is handed it, by the screen's loader and by Load more alike.
 */
export function listedEntry(g: EntryGroupListRow) {
	return {
		id: g.id,
		// the date only, ISO, formatted here rather than in the page: an `Intl.DateTimeFormat` in a
		// component would run once on the server during ssr and again in the browser, in two different
		// locales and time zones.
		datedOn: g.occurredAt.toISOString().slice(0, 10),
		// the value, not the word. `ENTRY_SOURCE_LABELS` in `$lib/ledger/sources.ts` is what the page
		// renders it with, and a source with no label there is a type error.
		source: g.sourceType,
		// formatted here for the reason the date is.
		movement: movementOf(g),
		memo: g.memo
	};
}
