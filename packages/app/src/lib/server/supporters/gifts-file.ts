import { DONATION_STATUS_LABELS } from '../../donations/statuses';
import { majorText } from '../../forms/amounts';
import { cell, freeText, ROW_SEPARATOR } from '../ledger/journal-file';
import type { OwnGift } from './own-gifts';

// a signed-in person's own gifts as `gifts.csv`: the columns of My gifts, no fees and no staff
// notes, opened with a UTF-8 BOM for Excel and guarded against spreadsheet formulas.

const COLUMNS: readonly {
	readonly heading: string;
	readonly read: (gift: OwnGift) => string | null;
}[] = [
	{ heading: 'Date', read: (g) => g.receivedAt.toISOString().slice(0, 10) },
	{ heading: 'Status', read: (g) => DONATION_STATUS_LABELS[g.status] },
	{ heading: 'Supports', read: (g) => freeText(g.supports.name) },
	{ heading: 'Amount', read: (g) => majorText(g.amountMinor, g.currency) },
	{
		heading: 'Refunded',
		read: (g) => (g.refundedMinor > 0 ? majorText(g.refundedMinor, g.currency) : null)
	},
	{ heading: 'Currency', read: (g) => g.currency },
	{ heading: 'How often', read: (g) => g.frequency },
	{
		heading: 'Method',
		read: (g) => (g.method === null ? null : g.coin === null ? g.method : `${g.method} (${g.coin})`)
	}
];

const line = (values: readonly (string | null)[]) =>
	values.map((value) => (value === null ? '' : cell(value))).join(',') + ROW_SEPARATOR;

export function ownGiftsFile(gifts: readonly OwnGift[]): string {
	return [
		'\uFEFF',
		line(COLUMNS.map(({ heading }) => heading)),
		...gifts.map((gift) => line(COLUMNS.map(({ read }) => read(gift))))
	].join('');
}
