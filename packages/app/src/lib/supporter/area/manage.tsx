import { useEffect, useId, useRef, useState } from 'react';
import { Form } from 'react-router';
import { heldFor } from '$lib/admin/held-press';
import { SHARE_CHANNEL_LABELS, shareHref } from '$lib/page/share';
import { NoticeCard } from './cards';
import {
	giftCount,
	longDay,
	money,
	type PageState,
	PUBLISH_PRESS,
	pageState,
	statusBadge
} from './copy';
import { CopyLink } from './copy-link';
import { EndDialog, endConsequence } from './end-dialog';
import { INTENT, INTENTS } from './forms';
import { type GiftBatch, Gifts, type OwnGift } from './gifts';
import { Mark } from './glyph';
import { Raised } from './raised';
import { type SupporterAccount, SupporterShell, type SupporterOrg } from './shell';
import { usePressOnce } from './use-press-once';

// /fundraise/pages/:id: one of the supporter's pages, with what it has raised, the link to share,
// its gifts and the way to end it, in that order on a phone; wide, the total and the gifts stand in
// the main column and the share and the end beside them.
//
// a page not published yet leads its presses with Publish my page, for a supporter whose confirm
// link ran out, and says when a page left unpublished is deleted. while the organisation has
// switched supporter campaigns off the press is held under the line that says so. a page just
// published leads with the notice that it is live.
//
// Share and View page stand only where a visitor who follows them is shown the page (`opens`). a
// page staff have hidden keeps the total, Edit and End, offers no Publish, and says who hid it and
// staff's note word for word. a live page the organisation can take no gift through says visitors
// can't open it. an ended page loses Edit and End.

/** one of the supporter's pages, as `readOwnFundraiser` reads it, with what the screen links to. */
export type ManagedPage = {
	readonly id: string;
	readonly title: string;
	readonly status: 'pending' | 'live' | 'ended';
	readonly hidden: boolean;
	/** the note staff left when they hid the page, passed on as written; null with none. */
	readonly hiddenNote: string | null;
	readonly goalMinor: number;
	readonly raisedMinor: number;
	readonly gifts: number;
	readonly currency: string;
	/** ISO 8601, while ended. */
	readonly endedAt: string | null;
	/** ISO 8601: a time on the day a page not published yet is kept through; null for any other. */
	readonly deletedAt: string | null;
	/** ISO 8601, once its supporter published it; null for a page the public has never seen. */
	readonly publishedAt: string | null;
	/**
	 * whether a visitor at `address` is shown the page (`visitorsCanOpen` in
	 * $lib/server/supporters/area.ts).
	 */
	readonly opens: boolean;
	/** the page's public path, `/f/…`. */
	readonly address: string;
	/** the page's whole address, what Copy link and the share links carry. */
	readonly url: string;
	/** newest first: the first batch, at most `OWN_GIFT_LIST_LIMIT`. */
	readonly giftList: readonly OwnGift[];
	/** every gift the gift list lists, across all its batches. */
	readonly giftTotal: number;
	/** the cursor past `giftList`, null where it is every gift. */
	readonly giftNext: string | null;
};

export type ManageFundraiserProps = {
	readonly org: SupporterOrg;
	readonly account: SupporterAccount;
	readonly page: ManagedPage;
	/** where to write about a hidden page; null leaves that sentence out. */
	readonly orgContactEmail: string | null;
	/** this visit is the first since the page was published. */
	readonly justPublished: boolean;
	/** whether the organisation takes supporter campaigns now, so a pending page may be published. */
	readonly publishOpen: boolean;
	readonly backHref: string;
	readonly editHref: string;
	/** the last `intent=publish` failed. */
	readonly publishRefused: boolean;
	/** an `intent=publish` post is in flight. */
	readonly publishing: boolean;
	/** the last `intent=end` was refused. */
	readonly endRefused: boolean;
	/** an `intent=end` post is in flight. */
	readonly ending: boolean;
	/** Show more gifts: the batch after `after`, or null where it could not be read. */
	readonly onShowMoreGifts: (after: string) => Promise<GiftBatch | null>;
};

export function ManageFundraiser({
	org,
	account,
	page,
	orgContactEmail,
	justPublished,
	publishOpen,
	backHref,
	editHref,
	publishRefused,
	publishing,
	endRefused,
	ending,
	onShowMoreGifts
}: ManageFundraiserProps) {
	const state: PageState = pageState(page.status, page.hidden);
	const badge = statusBadge(state, org.name);
	const canEnd = state !== 'ended';
	const consequence = endConsequence(page.publishedAt !== null && !page.hidden);
	const hiddenNote =
		page.hiddenNote === null ? null : (
			<p>
				Note from {org.name}: “{page.hiddenNote}”
			</p>
		);
	const [asking, setAsking] = useState(false);
	// a card no control opened goes back to End campaign; an end that lands takes that press away
	// with the card, so the reader goes to the notice saying the page has ended.
	const endedNotice = useRef<HTMLElement>(null);
	const endPress = useRef<HTMLButtonElement>(null);
	// a publish that lands takes its press away, so the reader goes to the notice saying how the page
	// stands.
	const liveNotice = useRef<HTMLElement>(null);
	const publishPressed = useRef(false);
	useEffect(() => {
		if (!justPublished || !publishPressed.current) return;
		publishPressed.current = false;
		liveNotice.current?.focus();
	}, [justPublished]);
	const raisedWords = `${money(page.raisedMinor, page.currency)} from ${giftCount(page.gifts)}`;

	return (
		<SupporterShell org={org} account={account}>
			<a className="sa-back" href={backHref}>
				<Mark name="back" />
				My campaigns
			</a>
			{state === 'live' && !page.opens ? (
				<NoticeCard tone="warning" title="Visitors can’t open your page right now" ref={liveNotice}>
					It opens once {org.name} can take gifts online.
				</NoticeCard>
			) : justPublished && state === 'live' ? (
				<NoticeCard
					tone="success"
					ref={liveNotice}
					title="Your page is live"
					actions={<CopyLink url={page.url} className="ds-btn ds-btn-primary" />}
				>
					Share the link with the people who know you best.
					<br />
					<span className="sa-address">{page.url}</span>
				</NoticeCard>
			) : null}
			{state === 'hidden' ? (
				<NoticeCard tone="warning" title={`${org.name} has hidden this page`}>
					<p>Visitors can’t see it, and it isn’t taking gifts.</p>
					{hiddenNote}
					{orgContactEmail === null ? null : (
						<p>
							To ask about it, write to <a href={`mailto:${orgContactEmail}`}>{orgContactEmail}</a>.
						</p>
					)}
				</NoticeCard>
			) : null}
			{state === 'ended' && page.endedAt !== null ? (
				<NoticeCard tone="info" title="This campaign has ended" ref={endedNotice}>
					<p>
						You ended it on {longDay(page.endedAt)}.
						{page.opens
							? ' Your page still shows the final total.'
							: page.hidden
								? ` Your page was hidden by ${org.name}, so visitors can’t see it.`
								: null}
					</p>
					{hiddenNote}
				</NoticeCard>
			) : null}

			<div className="sa-head">
				<div className="sa-title-block">
					<h1 className="sa-h1">{page.title}</h1>
					<p className="sa-row">
						<span className={`ds-badge ds-badge-${badge.tone}`}>{badge.word}</span>
						<span className="sa-address">{page.address}</span>
					</p>
					{page.deletedAt === null ? null : (
						<p className="sa-quiet">
							We’ll delete this campaign on {longDay(page.deletedAt)} unless it’s published.
						</p>
					)}
				</div>
				{state === 'pending' ? (
					<PublishPresses
						orgName={org.name}
						open={publishOpen}
						refused={publishRefused}
						sending={publishing}
						onSend={() => {
							publishPressed.current = true;
						}}
						editHref={editHref}
					/>
				) : (
					<div className="sa-row">
						{page.opens ? (
							<a className="ds-btn ds-btn-secondary" href={page.address}>
								View page
								<Mark name="external-link" />
							</a>
						) : null}
						{state === 'ended' ? null : <EditPage href={editHref} />}
					</div>
				)}
			</div>

			<div className="sa-manage">
				<section className="sa-plane sa-card sa-raised" aria-labelledby="manage-raised-heading">
					<h2 className="sa-h2" id="manage-raised-heading">
						{state === 'ended' ? 'Final total' : 'Raised so far'}
					</h2>
					<Raised figures={page} />
				</section>

				{page.opens ? (
					<section className="sa-plane sa-card sa-share" aria-labelledby="manage-share-heading">
						<h2 className="sa-h2" id="manage-share-heading">
							Share your page
						</h2>
						<div className="ds-field">
							<label className="ds-label" htmlFor="manage-share-link">
								Link to your page
							</label>
							<div className="ds-field-row">
								<div className="ds-field-control">
									<input
										className="ds-field-input"
										id="manage-share-link"
										readOnly
										value={page.url}
									/>
								</div>
								<div className="ds-field-action">
									<CopyLink url={page.url} className="ds-btn ds-btn-secondary ds-btn-field" />
								</div>
							</div>
						</div>
						<div className="sa-row">
							{(['email', 'facebook', 'whatsapp'] as const).map((channel) => (
								<a
									key={channel}
									className="ds-btn ds-btn-secondary ds-btn-sm"
									href={shareHref(channel, { url: page.url, message: page.title })}
									{...(channel === 'email' ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
								>
									{SHARE_CHANNEL_LABELS[channel]}
								</a>
							))}
						</div>
					</section>
				) : null}

				<section className="sa-gifts" aria-labelledby="manage-gifts-heading">
					<h2 className="sa-h2" id="manage-gifts-heading">
						Gifts
					</h2>
					{/* keyed on the page, so a move to another of the supporter's pages starts its gifts over. */}
					<Gifts
						key={page.id}
						gifts={page.giftList}
						total={page.giftTotal}
						next={page.giftNext}
						currency={page.currency}
						ended={state === 'ended'}
						onShowMore={onShowMoreGifts}
					/>
				</section>

				{canEnd ? (
					<section className="sa-plane sa-card sa-end" aria-labelledby="manage-end-heading">
						<h2 className="sa-h2" id="manage-end-heading">
							End this campaign
						</h2>
						<p className="sa-quiet">{consequence}</p>
						<button
							ref={endPress}
							type="button"
							className="ds-btn ds-btn-destructive-outline"
							onClick={() => setAsking(true)}
						>
							End campaign
						</button>
					</section>
				) : null}
			</div>

			{asking && canEnd ? (
				<EndDialog
					title={page.title}
					raised={raisedWords}
					consequence={consequence}
					refused={endRefused}
					sending={ending}
					onCancel={() => setAsking(false)}
					fallbackFocus={[endPress, endedNotice]}
				/>
			) : null}
		</SupporterShell>
	);
}

function EditPage({ href }: { readonly href: string }) {
	return (
		<a className="ds-btn ds-btn-secondary" href={href}>
			<Mark name="pencil" />
			Edit page
		</a>
	);
}

/**
 * the presses of a page not published yet: Publish my page, under the line saying why it is held or
 * did not land, and Edit page.
 */
function PublishPresses({
	orgName,
	open,
	refused,
	sending,
	onSend,
	editHref
}: {
	readonly orgName: string;
	/** false while the organisation has supporter campaigns switched off, which holds the press. */
	readonly open: boolean;
	readonly refused: boolean;
	readonly sending: boolean;
	/** the press posted. */
	readonly onSend: () => void;
	readonly editHref: string;
}) {
	const whyId = useId();
	const press = usePressOnce(sending, refused);
	const failed = open && refused && !sending;
	return (
		<div className="sa-press">
			{open ? null : (
				<p className="sa-quiet" id={whyId}>
					{orgName} isn’t taking supporter campaigns right now.
				</p>
			)}
			{failed ? (
				<p className="sa-refused" id={whyId} role="alert">
					Couldn’t publish it. Try again.
				</p>
			) : null}
			<Form
				method="post"
				className="sa-row"
				onSubmit={(event) => {
					if (open && press.claim()) onSend();
					else event.preventDefault();
				}}
			>
				<input type="hidden" name={INTENT} value={INTENTS.publish} />
				<button
					type={open ? 'submit' : 'button'}
					className="ds-btn ds-btn-primary"
					aria-busy={sending || undefined}
					aria-describedby={failed ? whyId : undefined}
					{...(open ? {} : heldFor(whyId))}
				>
					{PUBLISH_PRESS}
				</button>
				<EditPage href={editHref} />
			</Form>
		</div>
	);
}
