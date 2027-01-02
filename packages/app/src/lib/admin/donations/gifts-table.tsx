import { TRIBUTE_KIND_LABELS, type TributeKind } from '@better-giving/form/v1';
import { DataTable } from '@better-giving/operator/components/data/DataTable';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { Mark } from '@better-giving/operator/components/status/Mark';
import type { ReactNode } from 'react';
import { href, Link, useSearchParams } from 'react-router';
import { batchesFrom, useLoadMore } from '$lib/admin/load-more';
import { GiftNote } from '$lib/admin/messages/gift-note';
import { byDayShown, type Received } from '$lib/admin/received-order';
import { DONATION_STATUS_TONES, MATCH_STATUS_TONES } from '$lib/admin/status-tones';
import type { Filtering } from '$lib/admin/table-filters';
import { type FilterDef, filterSearch } from '$lib/table-filters';
import { formatInstant } from '$lib/admin/viewer-time';
import { LocalTime, useViewerZone } from '$lib/admin/viewer-time.react';
import type { NoteStanding } from '$lib/donate/messages';
import { DONATION_STATUS_LABELS, type DonationStatus } from '$lib/donations/statuses';
import { MATCH_STATUS_LABELS, type MatchStatus } from '$lib/matching/status';

// the gifts list at /admin/donations: the table and its column filters, which are `GIFT_FILTERS`
// ($lib/server/donations/list-filters.ts). ../../../routes/_app.admin.donations._index.tsx reads
// the gifts and mounts this; every value arrives already projected there — the amount formatted,
// the rail as its word — and what is composed here is the arrangement and the few phrases a
// component may look up.

/** the element the table's caption is named by. */
const CAPTION_ID = 'gifts-caption';

/** where Load more asks for the gifts past the ones drawn. */
const MORE = href('/admin/donations/more');

/** the table's scrolling frame, where ./waiting-pledges.tsx lands focus after Mark received. */
export const GIFTS_FRAME_ID = 'gifts-frame';

/**
 * the columns, in order. the first is the row's own header and what the frame pins to the leading edge,
 * and the last is the row's View action, pinned at the trailing edge from md up: `DataTable`
 * decides both from position and `actions`. a `kind` is the reading a cell takes
 * (packages/operator/src/components/data/DataTable.jsx): money is end-aligned tabular figures. the
 * registry's table keeps every cell past the first on one line, the message included, and scrolls
 * sideways.
 */
const COLUMNS = [
	{ key: 'date', label: 'Date', kind: 'date' },
	{ key: 'program', label: 'Program' },
	{ key: 'origin', label: 'Origin' },
	{ key: 'method', label: 'Method' },
	{ key: 'amount', label: 'Amount', kind: 'money' },
	{ key: 'donor', label: 'Donor' },
	{ key: 'match', label: 'Match' },
	{ key: 'status', label: 'Status' },
	{ key: 'dedication', label: 'Dedication' },
	{ key: 'message', label: 'Message', kind: 'whole' },
	{ key: 'actions', label: <span className="ds-sr-only">Actions</span>, actions: true }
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
	/** the gift's own id: what keys the row and where View leads. */
	readonly id: string;
	readonly donorName: string;
	readonly donorEmail: string | null;
	/**
	 * formatted in the loader, which holds the currency that decides where the point goes: its code,
	 * the figure without a mark, a crypto gift's dollar value, and how often it is given.
	 */
	readonly amount: {
		readonly currency: string;
		readonly figure: string;
		readonly quoted: string | null;
		readonly frequency: string;
	};
	/** the kind of form or page it was made on and that one's name, or what staff typed for it. */
	readonly origin: { readonly label: string; readonly name: string | null } | null;
	/** the rail's word, or `null` on a gift that names none. */
	readonly method: string | null;
	readonly note: string | null;
	readonly noteStanding: NoteStanding;
	readonly status: DonationStatus;
	readonly tribute: { readonly kind: TributeKind; readonly honoree: string } | null;
	/** the cause it was credited to, by the name it goes by and the id its screen is at. */
	readonly program: { readonly id: string; readonly name: string } | null;
	readonly trackingId: string | null;
	readonly match: GiftMatchCell;
};

export type GiftsTableProps = {
	readonly donations: readonly GiftRow[];
	/** the cursor past them, null where they are the whole list. */
	readonly next: string | null;
	/** the column filters, whose selections are read off the address. */
	readonly filters: readonly FilterDef[];
	readonly filtering: Filtering;
	/** whether any filter narrowed the rows. */
	readonly filtered: boolean;
	/** whether a pledge stands over the table, waiting to become a row here. */
	readonly waiting: boolean;
	/** the last pledge marked received, as `useLastReceived` has it (./waiting-pledges.tsx). */
	readonly received: string;
};

export function GiftsTable({
	donations,
	next,
	filters,
	filtering,
	filtered,
	waiting,
	received
}: GiftsTableProps) {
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

	return (
		<DataTable
			captionId={CAPTION_ID}
			frameId={GIFTS_FRAME_ID}
			filtering={filtering}
			// the screen's heading and the rows say what the table holds, so the sentence is not drawn.
			captionHidden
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
					date: (
						<span className="adm-gift__date">
							{'receivedOn' in d ? (
								<time dateTime={d.receivedOn}>{formatInstant(d.receivedOn, 'UTC', 'us-day')}</time>
							) : (
								<LocalTime at={d.receivedAt} style="us-day" />
							)}
						</span>
					),
					// a cell with nothing in it is dashed and set in the muted ink by the table itself,
					// which is why no column here reaches for a fallback.
					program:
						d.program === null ? null : (
							<Link to={href('/admin/programs/:id', { id: d.program.id })}>{d.program.name}</Link>
						),
					origin: originCell(d.origin),
					method: d.method,
					amount: <GiftAmount {...d.amount} />,
					donor: (
						<>
							{d.donorName}
							{d.donorEmail === null ? null : (
								<span className="adm-cell__under adm-caption">{d.donorEmail}</span>
							)}
						</>
					),
					match: matchCell(d.match),
					// a grant carries the id the organisation marks it received by in Chariot's
					// dashboard, under its state. code, because an operator retypes it.
					status: (
						<>
							<StatusWord tone={DONATION_STATUS_TONES[d.status]}>
								{DONATION_STATUS_LABELS[d.status]}
							</StatusWord>
							{d.trackingId === null ? null : (
								<span className="adm-cell__under adm-caption">
									{' '}
									Tracking ID <code className="adm-code adm-code--unbroken">{d.trackingId}</code>
								</span>
							)}
						</>
					),
					dedication: d.tribute
						? `${TRIBUTE_KIND_LABELS[d.tribute.kind]} ${d.tribute.honoree}`
						: null,
					message: d.note === null ? null : <GiftNote note={d.note} standing={d.noteStanding} />,
					actions: (
						<Link
							to={href('/admin/donations/:id', { id: d.id })}
							aria-label={`View ${d.amount.currency} ${d.amount.figure} gift from ${d.donorName} on ${'receivedOn' in d ? formatInstant(d.receivedOn, 'UTC', 'us-day') : zone ? formatInstant(d.receivedAt, zone, 'us-day') : `${formatInstant(d.receivedAt, 'UTC', 'us-day')} UTC`}`}
						>
							View
						</Link>
					)
				}
			}))}
			// a filter that matched nothing is not a deployment with no gifts, and says which it is. a
			// pledge is a gift to come, so while one waits it says none is received yet.
			empty={
				filtered
					? 'No gifts match these filters.'
					: waiting
						? 'No gifts received yet'
						: 'No gifts yet'
			}
		/>
	);
}

/** where a gift came from, with the form's or page's own name on the line under it. */
function originCell(origin: GiftRow['origin']): ReactNode {
	if (origin === null) return null;
	return (
		<>
			{origin.label}
			{origin.name === null ? null : (
				<span className="adm-cell__under adm-caption">
					<Mark name="tag" className="adm-gift__tag" />
					{origin.name}
				</span>
			)}
		</>
	);
}

/** a gift's currency code, its figure and a coin's dollar value, over how often it is given. */
function GiftAmount({ currency, figure, quoted, frequency }: GiftRow['amount']) {
	return (
		<>
			<span className="adm-gift__sum">
				<span className="adm-gift__code">{currency}</span>
				{figure}
				{quoted === null ? null : <span className="adm-caption">{quoted}</span>}
			</span>
			<span className="adm-cell__under adm-caption">{frequency}</span>
		</>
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
