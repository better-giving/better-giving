import { Button } from '@better-giving/operator/components/controls/Button';
import { Column } from '@better-giving/operator/components/shell/Layout';
import { initials } from '@better-giving/operator/components/shell/Shell';
import { Mark } from '@better-giving/operator/components/status/Mark';
import { StatusWord } from '@better-giving/operator/components/status/StatusWord';
import { useEffect, useId, useState } from 'react';
import { href, Link } from 'react-router';
import { ScreenHeading } from '$lib/admin/crumbs';
import { SCREEN_HEADING } from '$lib/admin/page-edit/confirms';
import { Refusal } from '$lib/admin/refusal';
import { LocalTime } from '$lib/admin/viewer-time.react';
import { formatMinorBrief } from '$lib/donations/money';
import type { FormReadinessLine } from '$lib/forms/readiness';
import { dayWords } from '$lib/page/end-date';
import { imageSrc } from '$lib/page/image-src';
import { goalWords, PreviewStory, type ReviewFields } from '$lib/supporters/preview';
import type { ReviewState } from '$lib/supporters/page-status';
import { PAGE_ID_FIELD } from '$lib/supporters/pages-forms';
import {
	APPROVE,
	Decision,
	DECLINE,
	END,
	refusalOf,
	type ReviewAction,
	reviewBody,
	ReviewStatus
} from './supporter-pages';

type Campaign = {
	readonly id: string;
	readonly accepting: boolean;
	readonly state: ReviewState;
	readonly published: boolean;
	readonly orgName: string;
	readonly logo: { imageId: string } | null;
	readonly content: ReviewFields;
	readonly supporterName: string;
	readonly supporterEmail: string;
	readonly supporterPhotoId: string | null;
	readonly reviewId: string | null;
	readonly version: number;
	readonly submittedAt: string;
	readonly message: string | null;
	readonly approvedAt: string | null;
	readonly approvedBy: string | null;
	readonly endedOn: string | null;
	/** off public view. */
	readonly hidden: boolean;
	/** whether the organisation can take gifts online, which an approved page needs to open. */
	readonly takesGifts: boolean;
	/** deployment readiness lines, or `null` when ready, used to point the deployer at the matching settings page. */
	readonly readiness: readonly FormReadinessLine[] | null;
	readonly publicHref: string | null;
	readonly currency: string;
	readonly raisedMinor: number;
	readonly targetMinor: number | null;
};

function SupporterPhoto({ campaign }: { campaign: Campaign }) {
	return (
		<span aria-hidden="true" className="ds-avatar">
			{campaign.supporterPhotoId ? (
				<img alt="" className="ds-avatar-img" src={imageSrc(campaign.supporterPhotoId)} />
			) : (
				initials(campaign.supporterName)
			)}
		</span>
	);
}

function Preview({ campaign }: { campaign: Campaign }) {
	const { orgName, logo, published, content, supporterName, raisedMinor, targetMinor, currency } =
		campaign;
	const percent = targetMinor ? Math.floor((100 * raisedMinor) / targetMinor) : 0;
	const filled = Math.min(100, percent);
	return (
		<section className="adm-review-preview">
			<h2 className="adm-review-heading">{published ? 'Campaign page' : 'Page preview'}</h2>
			<div className="adm-review-identity">
				{logo && <img className="adm-review-logo" src={imageSrc(logo.imageId)} alt="" />}
				<strong>{orgName}</strong>
			</div>
			<div>
				<h3 className="adm-review-title">{content.title}</h3>
				<div className="adm-review-by adm-review-note">
					<SupporterPhoto campaign={campaign} />
					<span>Started by {supporterName}</span>
				</div>
			</div>
			{content.photoId && (
				<img className="adm-review-photo" src={imageSrc(content.photoId)} alt={content.title} />
			)}
			<PreviewStory story={content.story} className="adm-review-story" />
			<div className="adm-review-goal">
				<p>
					<strong>{formatMinorBrief(raisedMinor, currency)}</strong> raised
					{targetMinor !== null && ` of ${formatMinorBrief(targetMinor, currency)} goal`}
				</p>
				{targetMinor !== null && (
					<div className="ds-progress">
						<div
							className="ds-progress-track"
							data-state={percent >= 100 ? 'met' : filled === 0 ? 'empty' : undefined}
							role="progressbar"
							aria-label="Amount raised"
							aria-valuemin={0}
							aria-valuemax={100}
							aria-valuenow={filled}
							aria-valuetext={`${percent}% of goal`}
						>
							<div className="ds-progress-fill" style={{ width: `${filled}%` }} />
						</div>
					</div>
				)}
				{content.endDate && !campaign.endedOn && (
					<p className="adm-review-note adm-review-date">
						<Mark name="calendar" />
						{campaign.state === 'expired' || campaign.state === 'declined' ? 'End date' : 'Ends'}{' '}
						{dayWords(content.endDate)}
					</p>
				)}
			</div>
		</section>
	);
}

function Details({ campaign }: { campaign: Campaign }) {
	const { published, submittedAt, version, approvedAt, approvedBy, endedOn, content, currency } =
		campaign;
	return (
		<dl className="adm-review-details">
			{!published && (
				<div>
					<dt>Sent</dt>
					<dd>
						<LocalTime style="us-day" at={submittedAt} />
					</dd>
				</div>
			)}
			{published && approvedAt ? (
				<>
					<div>
						<dt>Approved</dt>
						<dd>
							<LocalTime style="us-day" at={approvedAt} />
						</dd>
					</div>
					<div>
						<dt>Approved by</dt>
						<dd>{approvedBy ?? 'Former staff member'}</dd>
					</div>
				</>
			) : published ? null : (
				<>
					<div>
						<dt>Submissions</dt>
						<dd>{version} of 3</dd>
					</div>
					{(content.goalSmart || content.goalMinor === null) && (
						<div>
							<dt>Goal</dt>
							<dd>{goalWords(content, currency)}</dd>
						</div>
					)}
				</>
			)}
			{endedOn ? (
				<div>
					<dt>Ended</dt>
					<dd>{dayWords(endedOn)}</dd>
				</div>
			) : content.endDate ? null : (
				<div>
					<dt>End date</dt>
					<dd>None</dd>
				</div>
			)}
		</dl>
	);
}

function decisionWords({
	state,
	content,
	supporterName,
	version,
	accepting,
	hidden,
	takesGifts
}: Campaign) {
	if (hidden) return 'You can’t approve this campaign while it’s hidden.';
	if (state === 'expired')
		return (
			<>
				The end date passed<span className="ds-sr-only"> on {dayWords(content.endDate)}</span>.{' '}
				{version === 3
					? 'This campaign has reached its limit of 3 submissions.'
					: accepting
						? `Decline so ${supporterName} can pick a new date.`
						: 'New campaigns are paused.'}
			</>
		);
	return `Approval makes the page public${takesGifts ? '' : ' once you can take gifts online'}. You can end it any time.`;
}

function closedNextStep(readiness: readonly FormReadinessLine[] | null, deployer: boolean) {
	if (!deployer) return 'Ask whoever set up this site.';
	const orgBlocked =
		readiness?.some((line) => line.job === 'organisation' && line.severity === 'blocker') ?? false;
	const processorBlocked =
		readiness?.some((line) => line.job === 'processor' && line.severity === 'blocker') ?? false;
	const noticesBlocked =
		readiness?.some((line) => line.job === 'notices' && line.severity === 'blocker') ?? false;
	const paymentsBlocked = processorBlocked || noticesBlocked;
	const paymentsStep = noticesBlocked ? 'set up payment notices' : 'set up payments';
	if (orgBlocked && paymentsBlocked) {
		return (
			<>
				Add the organization’s EIN and registered name in{' '}
				<Link to={href('/admin/settings/organisation')}>Organization</Link> and {paymentsStep} in{' '}
				<Link to={href('/admin/payments')}>Payments</Link>.
			</>
		);
	}
	if (orgBlocked) {
		return (
			<>
				Add the organization’s EIN and registered name in{' '}
				<Link to={href('/admin/settings/organisation')}>Organization</Link>.
			</>
		);
	}
	if (paymentsBlocked) {
		return (
			<>
				{noticesBlocked ? 'Set up payment notices in ' : 'Set up payments in '}
				<Link to={href('/admin/payments')}>Payments</Link>.
			</>
		);
	}
	return (
		<>
			Check <Link to={href('/admin/payments')}>Payments</Link>.
		</>
	);
}

export function StaffCampaign({
	campaign,
	deployer,
	reviewAction
}: {
	campaign: Campaign;
	deployer: boolean;
	reviewAction: ReviewAction;
}) {
	const {
		state,
		published,
		reviewId,
		content,
		publicHref,
		supporterName,
		supporterEmail,
		version
	} = campaign;
	const title = content.title;
	const [confirming, setConfirming] = useState<
		{ kind: 'decline'; id: string } | { kind: 'end' } | null
	>(null);
	const { pending, answer } = reviewAction;
	// what the last press did, in words fixed as it was made: once it lands, the campaign it was made
	// on has been read again.
	const [did, setDid] = useState<{
		words: string;
		blocked?: string;
		before?: ReviewAction['answer'];
	}>({ words: '', before: answer });
	const note = useId();
	const refusalId = useId();
	const expired = state === 'expired';
	const ended = state === 'ended';
	const left = 3 - version;
	const held = expired || campaign.hidden;
	// approved, but nobody can open it: no status word calls it live, and a line below says why.
	const closed = published && !ended && !campaign.hidden && !campaign.takesGifts;
	const landed = pending ? null : answer?.landed;
	// approve goes once it lands, so the heading takes its focus. the dialogs do the same as they close.
	useEffect(() => {
		if (landed === 'approved') SCREEN_HEADING.current?.focus({ focusVisible: false });
	}, [landed]);
	const said = landed && answer !== did.before ? did : null;
	return (
		<Column wide>
			<ScreenHeading
				title={title}
				status={
					campaign.hidden ? (
						<StatusWord tone="attention">Hidden</StatusWord>
					) : closed ? undefined : (
						<ReviewStatus detail state={state} />
					)
				}
				primary={
					publicHref ? (
						<Button
							as="a"
							href={publicHref}
							target="_blank"
							rel="noopener noreferrer"
							markAfter="external-link"
						>
							{ended ? 'View public page' : 'View live page'}
						</Button>
					) : undefined
				}
			/>
			<div className="adm-review-grid">
				<div className="ds-card adm-review-panel">
					<Preview campaign={campaign} />
				</div>
				<aside className="ds-card adm-review-panel adm-review-aside">
					<div className="adm-review-identity">
						<SupporterPhoto campaign={campaign} />
						<div>
							<strong>{supporterName}</strong>
							<p className="adm-review-note">{supporterEmail}</p>
						</div>
					</div>
					<Details campaign={campaign} />
					{/* the status beside the heading, or the decision leaving the page, shows the outcome. only a
					    blocked address is new to the eye. */}
					<div role="status" className={said?.blocked ? undefined : 'ds-sr-only'}>
						<span className="ds-sr-only">{said?.words} </span>
						{said?.blocked && `${said.blocked} is blocked.`}
					</div>
					{closed && (
						<p className="adm-review-note">
							Visitors can’t open this page until you can take gifts online.{' '}
							{closedNextStep(campaign.readiness, deployer)}
						</p>
					)}
					<div className="adm-review-options">
						{reviewId && (
							<p className="adm-review-note" id={note}>
								{decisionWords(campaign)}
							</p>
						)}
						<Refusal id={refusalId}>
							{refusalOf(APPROVE, reviewAction) ??
								(confirming?.kind === 'decline' && confirming.id !== reviewId
									? refusalOf(DECLINE, reviewAction)
									: null)}
						</Refusal>
						{reviewId && (
							<>
								<Button
									type="button"
									variant="primary"
									aria-disabled={held || pending || undefined}
									aria-busy={(pending && !confirming) || undefined}
									aria-describedby={`${note} ${refusalId}`}
									onClick={() => {
										if (pending || held) return;
										setDid({
											words: 'Campaign approved.',
											before: answer
										});
										reviewAction.submit(reviewBody(APPROVE, { review_id: reviewId }));
									}}
								>
									Approve
								</Button>
								<Button
									type="button"
									variant={held ? 'primary' : 'default'}
									aria-haspopup="dialog"
									disabled={pending}
									onClick={() => setConfirming({ kind: 'decline', id: reviewId })}
								>
									Decline
								</Button>
							</>
						)}
					</div>
					{state === 'declined' && campaign.message && (
						<div>
							<p className="adm-review-note">Message to {supporterName}</p>
							<p className="adm-review-message">{campaign.message}</p>
						</div>
					)}
					{ended && (
						<p className="adm-review-note">
							This campaign no longer takes new gifts and can’t be reopened.
						</p>
					)}
				</aside>
			</div>
			{published && !ended && (
				<div className="adm-review-end">
					<Button
						type="button"
						variant="danger-outline"
						aria-haspopup="dialog"
						disabled={pending}
						onClick={() => setConfirming({ kind: 'end' })}
					>
						End campaign
					</Button>
				</div>
			)}
			{confirming?.kind === 'decline' && confirming.id === reviewId && (
				<Decision
					key={reviewId}
					id={DECLINE.id}
					reviewAction={{
						...reviewAction,
						submit: (body) => {
							setDid({
								words: 'Request declined.',
								...(body.has('block') && { blocked: supporterEmail }),
								before: answer
							});
							reviewAction.submit(body);
						}
					}}
					title="Decline this campaign?"
					confirm="Decline"
					onCancel={() => setConfirming(null)}
					messageLabel={`Message to ${supporterName}`}
					blockEmail={supporterEmail}
					eligibility={
						left === 0
							? 'They’ve used all 3 submissions for this campaign.'
							: campaign.hidden
								? 'They can’t submit this campaign while it’s hidden.'
								: campaign.accepting
									? `They can edit the page and submit it ${left === 1 ? 'once' : 'twice'} more.`
									: 'New campaigns are paused.'
					}
				>
					<input type="hidden" name="review_id" value={reviewId} />
					<p className="adm-prose">We’ll email {supporterName}.</p>
				</Decision>
			)}
			{/* it stays up over a campaign somebody else ended meanwhile, with the text typed in it. */}
			{confirming?.kind === 'end' && (
				<Decision
					id={END.id}
					reviewAction={{
						...reviewAction,
						submit: (body) => {
							setDid({ words: 'Campaign ended.', before: answer });
							reviewAction.submit(body);
						}
					}}
					title="End this campaign?"
					confirm="End campaign"
					over={ended}
					onCancel={() => setConfirming(null)}
					messageLabel={`Message to ${supporterName}`}
				>
					<input type="hidden" name={PAGE_ID_FIELD} value={campaign.id} />
					<p className="adm-prose">
						<strong>{title}</strong>
					</p>
					<p className="adm-prose">
						This campaign won’t take new gifts and can’t be reopened. Recurring gifts started on it
						keep charging until they’re stopped.
					</p>
					{!ended && <p className="adm-prose">We’ll email {supporterName}.</p>}
				</Decision>
			)}
		</Column>
	);
}
