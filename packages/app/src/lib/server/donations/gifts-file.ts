import { TRIBUTE_KIND_LABELS } from '@better-giving/form/v1';
import { DONATION_STATUS_LABELS } from '../../donations/statuses';
import { FORM_CURRENCY, majorText } from '../../forms/amounts';
import { MATCH_STATUS_LABELS } from '../../matching/status';
import { cell, freeText, ROW_SEPARATOR } from '../ledger/journal-file';
import { giftCoin, giftMinor } from './gift-amount';
import { frequencyOf, originOf } from './listed';
import type { DonationListRow } from './queries';
import { isDatedByDay, RAIL_LABELS } from './rails';

/** words a person typed, which a spreadsheet must not run as a formula. */
const typed = (text: string | null) => (text === null ? null : freeText(text));

// the gifts list as a file: a value to a column, in the words the list on /admin/donations uses. it
// leaves out a page's own name, the employer a match names and a grant's tracking id.
const COLUMNS: readonly {
	readonly heading: string;
	readonly read: (gift: DonationListRow) => string | null;
}[] = [
	{ heading: 'id', read: (d) => d.id },
	{
		heading: 'date',
		read: (d) => {
			const at = d.receivedAt.toISOString();
			return isDatedByDay(d.rail?.method) ? at.slice(0, 10) : at;
		}
	},
	{ heading: 'currency', read: (d) => d.coinReceived?.coin.toUpperCase() ?? d.currency },
	{
		heading: 'amount',
		read: (d) =>
			d.coinReceived === null
				? majorText(giftMinor(d), d.currency)
				: giftCoin(d.coinReceived.amount, d)
	},
	{
		heading: 'usd_value',
		read: (d) => (d.currency === FORM_CURRENCY ? majorText(giftMinor(d), d.currency) : null)
	},
	{ heading: 'program', read: (d) => typed(d.programName) },
	{ heading: 'payment method', read: (d) => (d.rail === null ? null : RAIL_LABELS[d.rail.method]) },
	{ heading: 'frequency', read: frequencyOf },
	{ heading: 'donation origin', read: (d) => typed(originOf(d)?.label ?? null) },
	{ heading: 'form id', read: (d) => d.formId },
	{ heading: 'form tag', read: (d) => typed(d.formName) },
	{ heading: 'donor name', read: (d) => typed(d.donorName) },
	{ heading: 'donor email', read: (d) => typed(d.donorEmail) },
	{ heading: 'donor street', read: (d) => typed(d.donorAddress?.street ?? null) },
	{ heading: 'donor city', read: (d) => typed(d.donorAddress?.city ?? null) },
	{ heading: 'donor state', read: (d) => typed(d.donorAddress?.state ?? null) },
	{ heading: 'donor postal code', read: (d) => typed(d.donorAddress?.postalCode ?? null) },
	{ heading: 'donor country', read: (d) => typed(d.donorAddress?.country ?? null) },
	{ heading: 'match', read: (d) => (d.match?.status ? MATCH_STATUS_LABELS[d.match.status] : null) },
	{ heading: 'status', read: (d) => DONATION_STATUS_LABELS[d.status] },
	{
		heading: 'dedication',
		read: (d) => d.tribute && `${TRIBUTE_KIND_LABELS[d.tribute.kind]} ${d.tribute.honoree}`
	},
	{ heading: 'message', read: (d) => typed(d.note) }
];

const row = (values: readonly (string | null)[]) =>
	values.map((value) => (value === null ? '' : cell(value))).join(',') + ROW_SEPARATOR;

/**
 * `gifts` as a csv: the headings, then a row each in the order they are given. it opens with a byte
 * order mark, without which Excel reads the file in the machine's own code page and garbles an
 * accented name.
 */
export function giftsFile(gifts: readonly DonationListRow[]): string {
	return [
		'\uFEFF',
		row(COLUMNS.map(({ heading }) => heading)),
		...gifts.map((gift) => row(COLUMNS.map(({ read }) => read(gift))))
	].join('');
}
