import { DataTable } from '@better-giving/operator/components/data/DataTable';
import { PageHeading } from '@better-giving/operator/components/shell/PageHeading';
import { PageState } from '@better-giving/operator/components/shell/PageState';
import { RouterLink } from '$lib/admin/router-link';
import { initialsOf } from '$lib/initials';
import { dayWords } from '$lib/page/end-date';
import { imageSrc } from '$lib/page/image-src';
import { CAMPAIGNS_TITLE, CREATE_CAMPAIGN, money, pageState, statusBadge } from '../area/copy';

// My campaigns: the signed-in supporter's own campaigns in the operator's table. what waits on the
// supporter comes first, a draft or a page staff have hidden, then what is live, then what ended. an
// empty cell stays empty: a draft has raised nothing yet, and End date is drawn only once a campaign
// has one.
//
// Edit stands on a campaign that has not ended, and View where a visitor is shown the page, an ended
// one included, whose address shows its final total. the name opens the first of the two there is.

/** one of the supporter's pages, as `listOwnFundraisers` reads it, with its two addresses. */
export type CampaignSummary = {
	readonly id: string;
	readonly title: string;
	readonly photoId: string | null;
	readonly status: 'pending' | 'live' | 'ended';
	readonly hidden: boolean;
	/** a `SUM` at read time, in minor units, as the goal is. */
	readonly raisedMinor: number;
	readonly goalMinor: number | null;
	readonly currency: string;
	/** the page's public path, `/f/…`, opened by View. */
	readonly address: string;
	/**
	 * whether a visitor at `address` is shown the page (`visitorsCanOpen` in
	 * $lib/server/supporters/area.ts).
	 */
	readonly opens: boolean;
	/** the planned or actual end date (`YYYY-MM-DD`); null while open with no planned end date. */
	readonly endDay: string | null;
	/** the page's edit screen; null once it has ended. */
	readonly editHref: string | null;
};

export type MyCampaignsProps = {
	/** newest first. */
	readonly pages: readonly CampaignSummary[];
	/** Create campaign, absent while the organisation takes no new pages. */
	readonly startHref: string | null;
};

export function MyCampaigns({ pages, startHref }: MyCampaignsProps) {
	const start =
		startHref === null ? undefined : (
			<RouterLink className="ds-btn ds-btn-primary adm-btn" href={startHref}>
				{CREATE_CAMPAIGN}
			</RouterLink>
		);
	if (pages.length === 0) {
		return (
			<>
				<PageHeading title={CAMPAIGNS_TITLE} />
				<PageState
					variant="empty"
					title="No campaigns yet"
					body={
						start === undefined
							? undefined
							: 'Write your page, then publish it from the link we email you.'
					}
					action={start}
				/>
			</>
		);
	}
	const dated = pages.some((page) => page.endDay !== null);
	return (
		<div className="adm-ownlist">
			<PageHeading title={CAMPAIGNS_TITLE} primary={start} />
			<DataTable
				caption={CAMPAIGNS_TITLE}
				captionHidden
				columns={[
					{ key: 'campaign', label: 'Campaign' },
					{ key: 'status', label: 'Status' },
					...(dated ? [{ key: 'ended', label: 'End date', neverDash: true } as const] : []),
					{ key: 'raised', label: 'Raised', kind: 'money', neverDash: true },
					{
						key: 'actions',
						label: <span className="ds-sr-only">Actions</span>,
						actions: true
					}
				]}
				rows={inOrder(pages).map((page) => ({ id: page.id, cells: cellsOf(page) }))}
			/>
		</div>
	);
}

/** what waits on the supporter, then live, then ended, each in the order given. */
function inOrder(pages: readonly CampaignSummary[]): CampaignSummary[] {
	const rank = { pending: 0, hidden: 0, live: 1, ended: 2 };
	const of = (page: CampaignSummary) => rank[pageState(page.status, page.hidden)];
	return [...pages].sort((a, b) => of(a) - of(b));
}

function cellsOf(page: CampaignSummary) {
	const { title, photoId, opens, address, editHref, endDay, currency } = page;
	const state = pageState(page.status, page.hidden);
	const badge = statusBadge(state);
	return {
		campaign: (
			<div className="adm-owncampaign">
				<span className="ds-avatar ds-avatar-lg-plus ds-avatar-square" aria-hidden="true">
					<span>{initialsOf(title)}</span>
					{photoId === null ? null : (
						<img className="ds-avatar-img" src={imageSrc(photoId)} alt="" loading="lazy" />
					)}
				</span>
				{editHref !== null ? (
					<RouterLink href={editHref}>{title}</RouterLink>
				) : opens ? (
					<a href={address}>{title}</a>
				) : (
					<span>{title}</span>
				)}
			</div>
		),
		status: (
			<>
				<span className={badge.className}>{badge.word}</span>
				{opens || state === 'pending' || state === 'hidden' ? null : (
					<span className="adm-ownwhy">
						{state === 'live' ? 'Visitors can’t open it right now' : 'Visitors can’t see it'}
					</span>
				)}
			</>
		),
		ended: endDay === null ? null : <time dateTime={endDay}>{dayWords(endDay)}</time>,
		raised:
			page.status === 'pending'
				? null
				: page.goalMinor === null
					? money(page.raisedMinor, currency)
					: `${money(page.raisedMinor, currency)} of ${money(page.goalMinor, currency)}`,
		actions: (
			<div className="adm-ownactions">
				{opens ? (
					<a href={address} aria-label={`View ${title}`}>
						View
					</a>
				) : null}
				{editHref === null ? null : (
					<RouterLink href={editHref} aria-label={`Edit ${title}`}>
						Edit
					</RouterLink>
				)}
			</div>
		)
	};
}
