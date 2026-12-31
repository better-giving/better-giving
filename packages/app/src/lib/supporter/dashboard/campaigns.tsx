import { DataTable } from '@better-giving/operator/components/data/DataTable';
import { PageHeading } from '@better-giving/operator/components/shell/PageHeading';
import { PageState } from '@better-giving/operator/components/shell/PageState';
import { useId } from 'react';
import { heldFor } from '$lib/admin/held-press';
import { RouterLink } from '$lib/admin/router-link';
import type { SupporterReviewStatus } from '$lib/server/db/schema';
import { CAMPAIGNS_TITLE, CREATE_CAMPAIGN, money, pageState, statusBadge } from '../area/copy';

/** one of the supporter's pages, as `listOwnFundraisers` reads it, with its two addresses. */
export type CampaignSummary = {
	readonly id: string;
	readonly title: string;
	readonly status: 'pending' | 'live' | 'ended';
	readonly reviewStatus: SupporterReviewStatus | null;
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
	/** the page's edit screen; null once it has ended. */
	readonly editHref: string | null;
};

export type MyCampaignsProps = {
	/** newest first. */
	readonly pages: readonly CampaignSummary[];
	/** Create campaign's address; null while `held` says why it can't be used. */
	readonly startHref: string | null;
	readonly held: string | null;
};

export function MyCampaigns({ pages, startHref, held }: MyCampaignsProps) {
	const why = useId();
	const start =
		startHref === null ? (
			<div className="adm-owncreate">
				<button type="button" className="ds-btn ds-btn-primary adm-btn" {...heldFor(why)}>
					{CREATE_CAMPAIGN}
				</button>
				<span id={why} className="adm-ownsave__note">
					{held}
				</span>
			</div>
		) : (
			<RouterLink className="ds-btn ds-btn-primary adm-btn" href={startHref}>
				{CREATE_CAMPAIGN}
			</RouterLink>
		);
	if (pages.length === 0)
		return (
			<>
				<PageHeading title={CAMPAIGNS_TITLE} />
				<PageState
					variant="empty"
					title="No campaigns yet"
					body={held === null ? 'Write your page, then send it for approval.' : undefined}
					action={start}
				/>
			</>
		);
	return (
		<div className="adm-ownlist adm-ownlist--campaigns">
			<PageHeading title={CAMPAIGNS_TITLE} primary={start} />
			<DataTable
				caption={CAMPAIGNS_TITLE}
				captionHidden
				columns={[
					{ key: 'campaign', label: 'Campaign' },
					{ key: 'status', label: 'Status' },
					{ key: 'raised', label: 'Raised', kind: 'money', neverDash: true },
					{ key: 'actions', label: <span className="ds-sr-only">Actions</span>, actions: true }
				]}
				rows={inOrder(pages).map((page) => ({ id: page.id, cells: cellsOf(page) }))}
			/>
		</div>
	);
}

/** pending and hidden pages, then live, then ended, each in the order given. */
function inOrder(pages: readonly CampaignSummary[]): CampaignSummary[] {
	const rank = { pending: 0, hidden: 0, live: 1, ended: 2 };
	const of = (page: CampaignSummary) => rank[pageState(page.status, page.hidden)];
	return [...pages].sort((a, b) => of(a) - of(b));
}

function cellsOf(page: CampaignSummary) {
	const { title, opens, address, editHref, currency, reviewStatus } = page;
	const state = pageState(page.status, page.hidden);
	const pending = state === 'pending';
	const badge = statusBadge(state);
	const action = reviewStatus === 'waiting' ? 'View' : 'Edit';
	const raised = pending ? null : money(page.raisedMinor, currency);
	return {
		campaign: (
			<>
				{title}
				{raised !== null && <span className="adm-ownraised">{raised} raised</span>}
			</>
		),
		status: (
			<div className="adm-ownstatus">
				{pending && reviewStatus === 'waiting' ? (
					<span className="ds-badge ds-badge-warning">Waiting</span>
				) : pending && reviewStatus === 'declined' ? (
					<span className="ds-badge ds-badge-destructive">Declined</span>
				) : state === 'live' && !opens ? null : (
					<span className={badge.className}>{badge.word}</span>
				)}
				{state === 'live' && reviewStatus === 'waiting' && (
					<span className="adm-ownsave__note">Edits waiting</span>
				)}
				{state === 'live' && reviewStatus === 'declined' && (
					<span className="adm-ownsave__note">Edits declined</span>
				)}
				{!opens && (state === 'live' || state === 'ended') && (
					<span className="adm-ownsave__note">Visitors can’t open it right now</span>
				)}
			</div>
		),
		raised:
			raised === null || page.goalMinor === null ? (
				raised
			) : (
				<>
					{raised} <span className="adm-owngoal">of {money(page.goalMinor, currency)}</span>
				</>
			),
		actions:
			editHref !== null ? (
				<RouterLink href={editHref} aria-label={`${action} ${title}`}>
					{action}
				</RouterLink>
			) : opens ? (
				<a href={address} aria-label={`View ${title}`}>
					View
				</a>
			) : null
	};
}
