import { DataTable } from '@better-giving/operator/components/data/DataTable';
import { PageHeading } from '@better-giving/operator/components/shell/PageHeading';
import { PageState } from '@better-giving/operator/components/shell/PageState';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { useEffect, useId, useRef } from 'react';
import { useFetcher, useSearchParams } from 'react-router';
import { batchesFrom, useLoadMore } from '$lib/admin/load-more';
import { useTableFilters } from '$lib/admin/table-filters';
import type { DonationStatus } from '$lib/donations/statuses';
import { type FilterDef, filterSearch } from '$lib/table-filters';
import {
	fullDay,
	GIFTS_TITLE,
	giftCount,
	giftStatusBadge,
	LOAD_MORE_GIFTS_FAILED,
	RECEIPT_FAILED,
	RECEIPT_TOO_MANY,
	type Refusal,
	shortDay
} from '../area/copy';

// My gifts: every gift tied to the signed-in person's email across all matching contacts, newest
// first, 50 at a time, with status filtering, CSV export of what the filter shows, and one-press
// receipt resends in each eligible row.

/** one gift as the loader and Load more hand it over. */
export type ListedOwnGift = {
	readonly id: string;
	/** ISO timestamp of when the gift was received. */
	readonly receivedAt: string;
	/** `YYYY-MM-DD` for `<time dateTime>`. */
	readonly receivedOn: string;
	readonly status: DonationStatus;
	readonly supports: {
		readonly name: string;
		readonly href: string | null;
	};
	readonly frequency: string;
	readonly method: string | null;
	readonly coin: string | null;
	/** formatted amount with cents (`$25.00`). */
	readonly amount: string;
	/** formatted refunded amount (`$20.00`), or null unless partly refunded. */
	readonly refunded: string | null;
	readonly canEmailReceipt: boolean;
};

export type MyGiftsProps = {
	readonly email: string;
	readonly gifts: readonly ListedOwnGift[];
	readonly next: string | null;
	/** whether this person has any gifts at all, regardless of the active filter. */
	readonly hasAnyGifts: boolean;
	readonly filters: readonly FilterDef[];
	readonly filtered: boolean;
	readonly moreHref: string;
	readonly exportBaseHref: string;
};

const COLUMNS = [
	{ key: 'supports', label: 'Supports' },
	{ key: 'status', label: 'Status' },
	{ key: 'date', label: 'Date', kind: 'date' },
	{ key: 'frequency', label: 'How often' },
	{ key: 'method', label: 'Method', neverDash: true },
	{ key: 'amount', label: 'Amount', kind: 'money' },
	{
		key: 'receipt',
		label: <span className="ds-sr-only">Receipt</span>,
		actions: true,
		neverDash: true
	}
] as const;

export function MyGifts({
	email,
	gifts,
	next,
	hasAnyGifts,
	filters,
	filtered,
	moreHref,
	exportBaseHref
}: MyGiftsProps) {
	const [search] = useSearchParams();
	const filtering = useTableFilters(filters);
	const keys = filterSearch(search, filters).toString();
	const { rows, more } = useLoadMore({
		rows: gifts,
		next,
		under: keys,
		read: batchesFrom<ListedOwnGift>(moreHref, keys)
	});

	if (!hasAnyGifts) {
		return (
			<>
				<PageHeading title={GIFTS_TITLE} />
				<PageState
					variant="empty"
					title="No gifts yet"
					body={`Signed in as ${email}.`}
					action={
						<a className="ds-btn ds-btn-primary adm-btn" href="/">
							Donate
						</a>
					}
				/>
			</>
		);
	}

	const exportKeys = filterSearch(filtering.search, filters).toString();
	const exportHref = `${exportBaseHref}${exportKeys === '' ? '' : `?${exportKeys}`}`;
	const count = rows.length;
	const summary = more !== null ? `Showing ${giftCount(count)}` : giftCount(count);

	return (
		<div className="adm-ownlist adm-ownlist--gifts">
			<PageHeading
				title={GIFTS_TITLE}
				primary={
					count > 0 ? (
						<a className="ds-btn ds-btn-secondary adm-btn" href={exportHref}>
							<Mark name="arrow-down-to-line" />
							{exportKeys ? 'Export all matching gifts as CSV' : 'Export all gifts as CSV'}
						</a>
					) : undefined
				}
			/>
			<DataTable
				caption={count === 0 ? GIFTS_TITLE : filtered ? summary : GIFTS_TITLE}
				captionHidden
				filtering={filters.length > 0 ? filtering : undefined}
				more={more}
				moreWords={{ idle: 'Load more', loading: 'Loading…' }}
				moreFailed={LOAD_MORE_GIFTS_FAILED}
				columns={COLUMNS}
				rows={rows.map((gift) => ({
					id: gift.id,
					cells: cellsOf(gift, email)
				}))}
				empty="No gifts match this filter"
			/>
			<p className="ds-sr-only" role="status">
				{filtered ? (count === 0 ? 'No gifts match this filter' : summary) : ''}
			</p>
		</div>
	);
}

function cellsOf(gift: ListedOwnGift, email: string) {
	const badge = giftStatusBadge(gift.status);
	return {
		supports: (
			<div className="adm-owngift__supports">
				{gift.supports.href === null ? (
					<span>{gift.supports.name}</span>
				) : (
					<a href={gift.supports.href}>{gift.supports.name}</a>
				)}
			</div>
		),
		status: <span className={badge.className}>{badge.word}</span>,
		date: <time dateTime={gift.receivedOn}>{shortDay(gift.receivedAt)}</time>,
		frequency: gift.frequency,
		method:
			gift.method === null ? null : (
				<>
					<span>{gift.method}</span>
					{gift.coin === null ? null : <span className="adm-owngift__sub">{gift.coin}</span>}
				</>
			),
		amount: (
			<>
				<span>{gift.amount}</span>
				{gift.refunded === null ? null : (
					<span className="adm-owngift__sub">{gift.refunded} refunded</span>
				)}
			</>
		),
		receipt: gift.canEmailReceipt ? (
			<ReceiptCell
				giftId={gift.id}
				supportsName={gift.supports.name}
				receivedAt={gift.receivedAt}
				email={email}
			/>
		) : null
	};
}

type ReceiptAnswer =
	| { readonly status: 'sent' }
	| { readonly status: 'too_many' }
	| { readonly status: 'failed' };

function ReceiptCell({
	giftId,
	supportsName,
	receivedAt,
	email
}: {
	readonly giftId: string;
	readonly supportsName: string;
	readonly receivedAt: string;
	readonly email: string;
}) {
	const fetcher = useFetcher<ReceiptAnswer>();
	const errId = useId();
	const sentRef = useRef<HTMLParagraphElement>(null);
	const sending = fetcher.state !== 'idle';
	const outcome = sending ? null : (fetcher.data?.status ?? null);
	const sent = outcome === 'sent';
	const refusal: Refusal | null =
		outcome === 'too_many' ? RECEIPT_TOO_MANY : outcome === 'failed' ? RECEIPT_FAILED : null;

	// when Email receipt is replaced by "Sent to ...", keep focus on the line that took its place.
	const wasSent = useRef(false);
	useEffect(() => {
		if (sent && !wasSent.current) sentRef.current?.focus();
		wasSent.current = sent;
	}, [sent]);

	return (
		<div className="adm-owngift__receipt">
			{sent ? (
				<p ref={sentRef} tabIndex={-1} className="adm-owngift__sent">
					Sent to {email}
				</p>
			) : (
				<>
					{refusal === null ? null : (
						<div className="adm-owngift__err" id={errId} role="alert">
							<p className="ds-block-note ds-block-note-error">{refusal.wrong}</p>
							{refusal.fix === undefined ? null : <p className="ds-field-help">{refusal.fix}</p>}
						</div>
					)}
					<button
						type="button"
						className="ds-text-btn ds-text-btn-sm adm-btn"
						aria-label={`Email receipt, ${supportsName}, ${fullDay(receivedAt)}`}
						aria-busy={sending || undefined}
						aria-disabled={sending || undefined}
						aria-describedby={refusal === null ? undefined : errId}
						onClick={() => {
							if (sending) return;
							fetcher.submit(null, {
								method: 'post',
								action: `/fundraise/gifts/${encodeURIComponent(giftId)}/receipt`
							});
						}}
					>
						{sending ? (
							<span className="adm-owngift__sending">
								<span className="ds-spinner ds-spinner-sm" aria-hidden="true" />
								Sending…
							</span>
						) : (
							'Email receipt'
						)}
					</button>
				</>
			)}
			<span className="ds-sr-only" role="status">
				{sent ? `Receipt sent to ${email}.` : ''}
			</span>
		</div>
	);
}
