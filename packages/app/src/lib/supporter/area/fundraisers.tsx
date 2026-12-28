import { initialsOf } from '$lib/initials';
import { imageSrc } from '$lib/page/image-src';
import { StateCard } from './cards';
import { longDay, money, pageState, statusBadge } from './copy';
import { type SupporterAccount, SupporterShell, type SupporterOrg } from './shell';

// /fundraise/pages: the signed-in supporter's own campaigns, a table where its columns have room and
// a list with labelled facts where they have not. what waits on the supporter comes first, a draft
// or a page staff have hidden, then what is live, then what ended. an empty cell stays empty: a
// draft has raised nothing yet, and End date is drawn only once a campaign has one.
//
// Edit stands on a campaign that has not ended, and View where a visitor is shown the page, an ended
// one included, whose address shows its final total. the name opens the first of the two there is.

/** one of the supporter's pages, as `listOwnFundraisers` reads it, with its two addresses. */
export type FundraiserSummary = {
	readonly id: string;
	readonly title: string;
	readonly photoId: string | null;
	readonly status: 'pending' | 'live' | 'ended';
	readonly hidden: boolean;
	/** a `SUM` at read time, in minor units, as the goal is. */
	readonly raisedMinor: number;
	readonly goalMinor: number;
	readonly currency: string;
	/** the page's public path, `/f/…`, opened by View. */
	readonly address: string;
	/**
	 * whether a visitor at `address` is shown the page (`visitorsCanOpen` in
	 * $lib/server/supporters/area.ts).
	 */
	readonly opens: boolean;
	/** when the page ended, ISO 8601; null while it has not. */
	readonly endedAt: string | null;
	/** the page's edit screen; null once it has ended. */
	readonly editHref: string | null;
};

export type YourFundraisersProps = {
	readonly org: SupporterOrg;
	readonly account: SupporterAccount;
	/** newest first. */
	readonly pages: readonly FundraiserSummary[];
	/** Start a campaign, absent while the organisation takes no new pages. */
	readonly startHref: string | null;
};

export function YourFundraisers({ org, account, pages, startHref }: YourFundraisersProps) {
	const start =
		startHref === null ? undefined : (
			<a className="ds-btn ds-btn-primary" href={startHref}>
				Start a campaign
			</a>
		);
	const dated = pages.some((page) => page.endedAt !== null);
	return (
		<SupporterShell org={org} account={account}>
			<div className="sa-head">
				<h1 className="sa-h1">My campaigns</h1>
				{pages.length === 0 ? null : start}
			</div>
			{pages.length === 0 ? (
				<StateCard title="No campaigns yet" action={start}>
					{start === undefined
						? undefined
						: 'Write your page, then publish it from the link we email you.'}
				</StateCard>
			) : (
				<table className="sa-table">
					<thead>
						<tr>
							<th scope="col">Campaign</th>
							<th scope="col">Status</th>
							{dated ? <th scope="col">End date</th> : null}
							<th scope="col" className="sa-num">
								Raised
							</th>
							<th scope="col">
								<span className="ds-sr-only">Actions</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{inOrder(pages).map((page) => (
							<Row key={page.id} page={page} dated={dated} />
						))}
					</tbody>
				</table>
			)}
		</SupporterShell>
	);
}

/** what waits on the supporter, then live, then ended, each in the order given. */
function inOrder(pages: readonly FundraiserSummary[]): FundraiserSummary[] {
	const rank = { pending: 0, hidden: 0, live: 1, ended: 2 };
	const of = (page: FundraiserSummary) => rank[pageState(page.status, page.hidden)];
	return [...pages].sort((a, b) => of(a) - of(b));
}

function Row({ page, dated }: { readonly page: FundraiserSummary; readonly dated: boolean }) {
	const { title, photoId, opens, address, editHref, endedAt, currency } = page;
	const state = pageState(page.status, page.hidden);
	const badge = statusBadge(state);
	const to = editHref ?? (opens ? address : null);
	return (
		<tr>
			<th scope="row">
				<div className="sa-campaign">
					<span className="ds-avatar ds-avatar-lg-plus ds-avatar-square" aria-hidden="true">
						<span>{initialsOf(title)}</span>
						{photoId === null ? null : (
							<img className="ds-avatar-img" src={imageSrc(photoId)} alt="" loading="lazy" />
						)}
					</span>
					{to === null ? <span>{title}</span> : <a href={to}>{title}</a>}
				</div>
			</th>
			<td className="sa-status">
				<span className={`ds-badge ds-badge-${badge.tone}`}>{badge.word}</span>
				{opens || state === 'pending' || state === 'hidden' ? null : (
					<span className="sa-quiet">
						{state === 'live' ? 'Visitors can’t open it right now' : 'Visitors can’t see it'}
					</span>
				)}
			</td>
			{dated ? (
				<td className="sa-fact">
					{endedAt === null ? null : (
						<>
							<span className="sa-fact-label">End date</span>
							{longDay(endedAt)}
						</>
					)}
				</td>
			) : null}
			<td className="sa-fact sa-num">
				{page.status === 'pending' ? null : (
					<>
						<span className="sa-fact-label">Raised</span>
						{money(page.raisedMinor, currency)}{' '}
						<span className="sa-goal">of {money(page.goalMinor, currency)}</span>
					</>
				)}
			</td>
			<td className="sa-actions">
				<div className="sa-row">
					{opens ? (
						<a
							className="ds-text-btn ds-text-btn-primary"
							href={address}
							aria-label={`View ${title}`}
						>
							View
						</a>
					) : null}
					{editHref === null ? null : (
						<a className="ds-btn ds-btn-secondary" href={editHref} aria-label={`Edit ${title}`}>
							Edit
						</a>
					)}
				</div>
			</td>
		</tr>
	);
}
