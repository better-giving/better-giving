import { TRIBUTE_KIND_LABELS, type TributeKind } from '@better-giving/form/v1';
import { DataTable } from '@better-giving/operator/components/data/DataTable';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import type { ReactNode } from 'react';
import { href, Link, useSearchParams } from 'react-router';
import { batchesFrom, useLoadMore } from '$lib/admin/load-more';
import { GiftNote } from '$lib/admin/messages/gift-note';
import { byDayShown, type Received } from '$lib/admin/received-order';
import { DONATION_STATUS_TONES, MATCH_STATUS_TONES } from '$lib/admin/status-tones';
import { useTableFilters } from '$lib/admin/table-filters';
import { type FilterDef, filterSearch } from '$lib/table-filters';
import { LocalTime, useViewerZone } from '$lib/admin/viewer-time.react';
import type { NoteStanding } from '$lib/donate/messages';
import { DONATION_STATUS_LABELS, type DonationStatus } from '$lib/donations/statuses';
import { MATCH_STATUS_LABELS, type MatchStatus } from '$lib/matching/status';

// the gifts list at /admin/donations: the table and its column filters, which are `GIFT_FILTERS`
// ($lib/server/donations/list-filters.ts). ../../../routes/_app.admin.donations._index.tsx reads
// the gifts and mounts this; every value
// arrives already projected there — the amount formatted, the rail as its word — and what is
// composed here is the arrangement and the few phrases a component may look up.

/** the element the table's caption is named by. */
const CAPTION_ID = 'gifts-caption';

/** where Load more asks for the gifts past the ones drawn. */
const MORE = href('/admin/donations/more');

/** the table's scrolling frame, where ./waiting-pledges.tsx lands focus after Mark received. */
export const GIFTS_FRAME_ID = 'gifts-frame';

/**
 * what each column is worth, in the order an operator reads a row.
 *
 * the first is the row's own header and what the plane pins to the leading edge, and it is the
 * donor: who gave is what a staff member holding an email or a match claim finds a gift by, and the
 * name is the way into the gift's own screen. Match stands second, so the column a match is worked
 * from is still on the glass beside the pinned name at 375px. `DataTable` decides the pin from
 * position — the first column is the `th` — so the order here is the arrangement and not only the
 * sequence.
 *
 * a `kind` is the reading a cell takes (packages/operator/src/components/data/DataTable.jsx): money
 * is end-aligned tabular figures, and a date, a whole message and a column with no kind are prose.
 * the registry's table keeps every cell on one line, the message included, and scrolls sideways.
 *
 * `Paid with` stands between the state and the source: the figure and its state are the money, how
 * it arrived qualifies both, and Source is where the gift came from. the header is the fundraiser's
 * phrase and never `method`, which is the column's name in the schema.
 *
 * the cause sits after Source and before the dedication, which is the order an operator reads a
 * gift in: where it came from, what it was given to, and who it was given for. `Dedication` and not
 * the schema's `tribute`: it is the fundraiser's own word, and the word the donor is asked in —
 * packages/form/src/views.ts writes `Dedicate this gift` on the tick that opens it. it is a column
 * of its own and not a line inside the message: a message is free text a donor wrote, and a
 * dedication is a structured fact the organisation reports on.
 */
const COLUMNS = [
	{ key: 'donor', label: 'Donor' },
	{ key: 'match', label: 'Match' },
	{ key: 'received', label: 'Received', kind: 'date' },
	{ key: 'amount', label: 'Amount', kind: 'money' },
	{ key: 'status', label: 'Status' },
	{ key: 'paidWith', label: 'Paid with' },
	{ key: 'source', label: 'Source' },
	{ key: 'program', label: 'Program' },
	{ key: 'dedication', label: 'Dedication' },
	{ key: 'message', label: 'Message', kind: 'whole' }
] as const;

/**
 * a gift's employer match as the list reads it: its one word and the employer the donor named.
 * `null` on a gift recorded before matching, which has no match at all.
 */
export type GiftMatchCell = {
	readonly status: MatchStatus | null;
	readonly employer: string | null;
} | null;

/** one gift as the route hands it over. */
export type GiftRow = Received & {
	/** the gift's own id: what keys the row and what the donor's name links to. */
	readonly id: string;
	readonly donorName: string;
	/** formatted in the loader, which holds the currency that decides where the point goes. */
	readonly amount: string;
	readonly source: string | null;
	readonly note: string | null;
	readonly noteStanding: NoteStanding;
	readonly status: DonationStatus;
	/** the rail's word, or `null` on a gift with nothing attempted. */
	readonly paidWith: string | null;
	/** what arrived on a crypto gift, as `0.05 ETH`; absent on every other. */
	readonly coinReceived?: string;
	readonly repeating: boolean;
	readonly tribute: { readonly kind: TributeKind; readonly honoree: string } | null;
	readonly program: string | null;
	readonly trackingId: string | null;
	readonly match: GiftMatchCell;
};

export type GiftsTableProps = {
	readonly donations: readonly GiftRow[];
	/** the cursor past them, null where they are the whole list. */
	readonly next: string | null;
	/** the column filters, whose selections are read off the address. */
	readonly filters: readonly FilterDef[];
	/** whether any filter narrowed the rows. */
	readonly filtered: boolean;
	/** the last pledge marked received, as `useLastReceived` has it (./waiting-pledges.tsx). */
	readonly received: string;
};

export function GiftsTable({ donations, next, filters, filtered, received }: GiftsTableProps) {
	const [search] = useSearchParams();
	const keys = filterSearch(search, filters).toString();
	const { rows, more } = useLoadMore({
		rows: donations,
		next,
		under: `${keys} ${received}`,
		read: batchesFrom(MORE, keys)
	});
	const count = rows.length;
	// the zone each row's day is shown in, which is the zone the rows are ordered by.
	const zone = useViewerZone();
	const filtering = useTableFilters(filters);

	return (
		<DataTable
			captionId={CAPTION_ID}
			frameId={GIFTS_FRAME_ID}
			filtering={filtering}
			// with rows, the sentence that says what the table holds and is what names it. with none
			// the word is the screen's own noun, which `DataTable` gives the plane as its name.
			// under a filter the count is of the gifts that match it, and the sentence says so, so it
			// is not read as every gift the organisation holds. while older gifts are still to load it
			// is of the rows drawn, which `Showing` says.
			caption={
				count === 0
					? 'Gifts'
					: more !== null
						? `Showing ${count} gifts${filtered ? ' that match these filters' : ''}, newest first.`
						: filtered
							? `${count} ${count === 1 ? 'gift matches' : 'gifts match'} these filters, newest first.`
							: `${count} ${count === 1 ? 'gift' : 'gifts'}, newest first.`
			}
			more={more}
			columns={COLUMNS}
			// newest first by the day each row shows, which the stored order alone is not west of UTC
			// ($lib/admin/received-order.ts).
			rows={byDayShown(rows, zone).map((d) => ({
				id: d.id,
				cells: {
					// a string rather than `href()`: the detail route is the gift's own screen, and the
					// list is drawn before that route module exists to type one.
					donor: <Link to={`/admin/donations/${d.id}`}>{d.donorName}</Link>,
					match: matchCell(d.match),
					received:
						'receivedOn' in d ? (
							<time dateTime={d.receivedOn}>{d.receivedOn}</time>
						) : (
							<LocalTime at={d.receivedAt} style="iso-day" />
						),
					// the word sits inside the money cell, because it is a fact about the money; the
					// cell states `noted` so the figure still lines up and the word takes the line under it.
					amount: d.repeating
						? {
								reading: 'noted' as const,
								value: (
									<>
										{d.amount} <StatusWord secondary>Repeating</StatusWord>
									</>
								)
							}
						: d.amount,
					// a grant carries the id the organisation marks it received by in Chariot's
					// dashboard, beside its state. code, because an operator retypes it.
					status: d.trackingId ? (
						<>
							<StatusWord tone={DONATION_STATUS_TONES[d.status]}>
								{DONATION_STATUS_LABELS[d.status]}
							</StatusWord>{' '}
							Tracking ID <code className="adm-code adm-code--unbroken">{d.trackingId}</code>
						</>
					) : (
						<StatusWord tone={DONATION_STATUS_TONES[d.status]}>
							{DONATION_STATUS_LABELS[d.status]}
						</StatusWord>
					),
					// a crypto gift something arrived in carries the coin beside the rail, in the quiet
					// tone `Repeating` takes beside a figure.
					paidWith: d.coinReceived ? (
						<>
							{d.paidWith} <StatusWord secondary>{d.coinReceived}</StatusWord>
						</>
					) : (
						d.paidWith
					),
					// a cell with nothing in it is dashed and set in the muted ink by the table itself,
					// which is why no column below reaches for a fallback.
					source: d.source,
					program: d.program,
					dedication: d.tribute
						? `${TRIBUTE_KIND_LABELS[d.tribute.kind]} ${d.tribute.honoree}`
						: null,
					message: d.note === null ? null : <GiftNote note={d.note} standing={d.noteStanding} />
				}
			}))}
			// a filter that matched nothing is not a deployment with no gifts, and says which it is.
			empty={filtered ? 'No gifts match these filters.' : 'No gifts yet.'}
		/>
	);
}

/**
 * a gift's match in the list's Match cell: the status word, with the employer the donor named in the
 * caption ink on the line under it. a gift predating matching, and a match with no word and nobody
 * named, have nothing to say: `null`, which the table dashes in the muted ink like any empty cell.
 * a value rather than a component for that reason — an element is never `null` to the table.
 */
export function matchCell(match: GiftMatchCell): ReactNode {
	if (match === null || (match.status === null && match.employer === null)) return null;
	const { status, employer } = match;
	const word =
		status === null ? null : (
			<StatusWord tone={MATCH_STATUS_TONES[status]}>{MATCH_STATUS_LABELS[status]}</StatusWord>
		);
	if (employer === null) return word;
	return (
		<>
			{word}
			<span className={word === null ? 'adm-caption' : 'adm-cell__under adm-caption'}>
				{employer}
			</span>
		</>
	);
}
