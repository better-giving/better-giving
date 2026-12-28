import { StateCard } from './cards';
import { cardGifts, longDay, type PageState, pageState, statusBadge } from './copy';
import { Mark } from './glyph';
import { Raised, type RaisedFigures } from './raised';
import { type SupporterAccount, SupporterShell, type SupporterOrg } from './shell';

// /fundraise/pages: the signed-in supporter's own pages, newest first, one plane each: its title
// opening its edit screen, its state, its address, what it has raised, and the way on. a hidden page
// says who hid it and that visitors cannot see it, and a live one the organisation can take no gift
// through that they can't open it. an ended one has nothing left to edit, so its title is text and
// View page is its one press. View page stands where a visitor is shown the page, an ended one
// included, whose address shows its final total; an ended page no visitor is shown says so and has
// no press.

/** one of the supporter's pages, as `listOwnFundraisers` reads it, with its two addresses. */
export type FundraiserSummary = RaisedFigures & {
	readonly id: string;
	readonly title: string;
	readonly status: 'pending' | 'live' | 'ended';
	readonly hidden: boolean;
	readonly gifts: number;
	/** the page's public path, `/f/…`, shown in mono and opened by View page. */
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
	/** Start another and the empty card's press, absent while the organisation takes no new pages. */
	readonly startHref: string | null;
};

export function YourFundraisers({ org, account, pages, startHref }: YourFundraisersProps) {
	return (
		<SupporterShell org={org} account={account}>
			<div className="sa-list">
				<div className="sa-head">
					<h1 className="sa-h1">My campaigns</h1>
					{startHref === null || pages.length === 0 ? null : (
						<a className="ds-btn ds-btn-secondary" href={startHref}>
							<Mark name="plus" />
							Start another
						</a>
					)}
				</div>
				{pages.length === 0 ? (
					<StateCard
						title="You haven’t started a campaign"
						action={
							startHref === null ? undefined : (
								<a className="ds-btn ds-btn-primary" href={startHref}>
									Start a campaign
								</a>
							)
						}
					>
						{startHref === null
							? undefined
							: 'Tell your story and set a goal, then share your page with friends and family.'}
					</StateCard>
				) : (
					<ul className="sa-cards" aria-label="My campaigns">
						{pages.map((page) => (
							<FundraiserCard key={page.id} page={page} orgName={org.name} />
						))}
					</ul>
				)}
			</div>
		</SupporterShell>
	);
}

function FundraiserCard({
	page,
	orgName
}: {
	readonly page: FundraiserSummary;
	readonly orgName: string;
}) {
	const state: PageState = pageState(page.status, page.hidden);
	const badge = statusBadge(state);
	return (
		<li className="sa-plane sa-card">
			<div className="sa-card-top">
				<h2 className="sa-card-title">
					{page.editHref === null ? page.title : <a href={page.editHref}>{page.title}</a>}
				</h2>
				<span className={`ds-badge ds-badge-${badge.tone}`}>{badge.word}</span>
			</div>
			<p className="sa-address">{page.address}</p>
			<Raised figures={page} />
			{/* one row under the bar: the gift count at the start, an ended page's date at the other end. */}
			<div className="sa-card-meta sa-quiet">
				<p>{cardGifts(page.gifts, page.endedAt !== null)}</p>
				{page.endedAt === null ? null : <p>Ended {longDay(page.endedAt)}</p>}
			</div>
			{state === 'hidden' ? (
				<p className="sa-note">{orgName} has hidden this page. Visitors can’t see it or give.</p>
			) : state === 'live' && !page.opens ? (
				<p className="sa-note">Visitors can’t open this page right now.</p>
			) : state === 'ended' && !page.opens ? (
				<p className="sa-note">Visitors can’t see this page.</p>
			) : null}
			{page.editHref === null && !page.opens ? null : (
				<div className="sa-row">
					{page.editHref === null ? null : (
						<a
							className="ds-btn ds-btn-primary"
							href={page.editHref}
							aria-label={`Edit page: ${page.title}`}
						>
							Edit page
						</a>
					)}
					{page.opens ? (
						<a
							className={`ds-btn ${page.editHref === null ? 'ds-btn-secondary' : 'ds-btn-ghost'}`}
							href={page.address}
							aria-label={`View page: ${page.title}`}
						>
							View page
							<Mark name="external-link" />
						</a>
					) : null}
				</div>
			)}
		</li>
	);
}
