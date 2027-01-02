import { Mark } from '@better-giving/operator/components/status/Mark';
import { PageHeading } from '@better-giving/operator/components/shell/PageHeading';
import { getFormProps } from '@conform-to/react';
import { useEffect, useId, useRef, useState } from 'react';
import { Form } from 'react-router';
import { heldFor } from '$lib/admin/held-press';
import { RouterLink } from '$lib/admin/router-link';
import { useAdminForm } from '$lib/admin/use-admin-form';
import { FORM_CURRENCY, groupedEntry } from '$lib/forms/amounts';
import { defineForm } from '$lib/forms/definition';
import { dayWords } from '$lib/page/end-date';
import { imageSrc } from '$lib/page/image-src';
import type { SupporterReviewStatus } from '$lib/server/db/schema';
import { RichText } from '$lib/rich-text/render';
import { goalWords, type ReviewFields } from '$lib/supporters/preview';
import { storyDocument } from '$lib/supporters/story';
import { SEND_LIMIT, supporterGoalMode } from '$lib/supporters/input';
import { CampaignBoxes } from '../area/campaign-boxes';
import { NoticeCard } from '../area/cards';
import {
	CAMPAIGNS_TITLE,
	EDIT_CAMPAIGN_TITLE,
	giftCount,
	longDay,
	money,
	NOT_SAVED,
	REVIEW_PRESS,
	type Refusal,
	statusBadge
} from '../area/copy';
import { EDIT_FORM, INTENT, INTENTS } from '../area/forms';
import { GoalField, useGoalMode } from '../area/goal-field';
import { answered, boxOf, type FormResult } from '../area/supporter-form';
import { useFormPost } from '../area/use-form-post';
import { usePressOnce } from '../area/use-press-once';
import { CopyLink } from './copy-link';
import { CampaignDialog, WITHDRAW_FAILED } from './end-dialog';
import { SaveRow } from './save-row';

const EDIT = defineForm({ id: EDIT_FORM.id, schema: EDIT_FORM.schema });

export type EditedCampaign = ReviewFields & {
	readonly status: 'pending' | 'live';
	readonly raisedMinor: number;
	readonly gifts: number;
	readonly currency: string;
	readonly opens: boolean;
	/** staff took it off public view. */
	readonly hidden: boolean;
	readonly address: string;
	readonly url: string;
};

type Review = {
	readonly id: string;
	readonly status: SupporterReviewStatus;
	readonly message: string | null;
	readonly submittedAt: string;
	readonly version: number;
	readonly expired: boolean;
};
type Post =
	| typeof INTENTS.save
	| typeof INTENTS.submitReview
	| typeof INTENTS.withdraw
	| typeof INTENTS.end;

export type EditCampaignProps = {
	readonly orgName: string;
	readonly page: EditedCampaign;
	readonly review: Review | null;
	/** whether the organization accepts new supporter campaigns now. */
	readonly accepting: boolean;
	readonly held: string | null;
	/** the last day a draft never sent is kept, ISO 8601; null for any other. */
	readonly deletedAt: string | null;
	readonly listHref: string;
	/** this screen's own address, the trail's last. */
	readonly here: string;
	readonly uploadUrl: string;
	readonly lastResult?: FormResult;
	readonly photoRefused?: Refusal | undefined;
	/** when the last direct live save landed (ms since the epoch), or null. */
	readonly savedAt?: number | null;
	/** the press the last answer failed. */
	readonly refused: Post | null;
	/** the press whose post is in flight. */
	readonly sending: Post | null;
};

export function EditCampaign(props: EditCampaignProps) {
	const { page, review, orgName, listHref, here, refused, sending } = props;
	const live = page.status === 'live';
	const waiting = !live && review?.status === 'waiting';
	const declined = !live && review?.status === 'declined';
	const [ending, setEnding] = useState(false);
	const endPress = useRef<HTMLButtonElement>(null);

	const shown = statusBadge(page.hidden ? 'hidden' : 'live');
	return (
		<div className="adm-ownedit">
			<PageHeading
				title={waiting ? page.title : EDIT_CAMPAIGN_TITLE}
				crumbs={[
					{ href: listHref, label: CAMPAIGNS_TITLE },
					{ href: here, label: waiting ? 'Submitted page' : page.title }
				]}
				status={
					live ? (
						page.opens || page.hidden ? (
							<span className={shown.className}>{shown.word}</span>
						) : undefined
					) : waiting ? (
						review.expired ? undefined : (
							<span className="ds-badge ds-badge-warning">Waiting for approval</span>
						)
					) : declined ? (
						<span className="ds-badge ds-badge-destructive">Declined</span>
					) : (
						<span className="ds-badge ds-badge-neutral">Draft</span>
					)
				}
				description={
					live && page.opens ? <span className="adm-ownaddress">{page.url}</span> : undefined
				}
				primary={
					live && page.opens ? (
						<div className="adm-ownlive-actions">
							<CopyLink url={page.url} className="ds-btn ds-btn-secondary adm-btn" />
							<a
								className="ds-btn ds-btn-secondary adm-btn"
								href={page.address}
								target="_blank"
								rel="noopener"
								aria-label="View page, opens in a new tab"
							>
								View page
								<Mark name="external-link" />
							</a>
						</div>
					) : undefined
				}
				link={RouterLink}
			/>
			{live && !page.opens && (
				<NoticeCard tone="warning" title="Visitors can’t open your page right now">
					{page.hidden
						? `${orgName} took it off public view.`
						: `It opens once ${orgName} can take gifts online.`}
				</NoticeCard>
			)}
			{declined && review.message && (
				<NoticeCard tone="destructive" title={`Message from ${orgName}`}>
					<p className="adm-review-message">{review.message}</p>
				</NoticeCard>
			)}
			{refused === INTENTS.withdraw && !sending && !waiting && (
				<p className="ds-block-note ds-block-note-error" role="alert">
					{WITHDRAW_FAILED}
				</p>
			)}
			{waiting && refused === INTENTS.submitReview && !sending && (
				<p role="alert" className="ds-block-note ds-block-note-error">
					Another version was already sent. This is the request waiting for approval.
				</p>
			)}
			{live && refused === INTENTS.submitReview && !sending && (
				<p role="alert" className="ds-block-note ds-block-note-error">
					{props.held
						? 'This campaign is already approved, so that request wasn’t sent.'
						: 'This campaign is already approved, so that request wasn’t sent. Save any edits directly below.'}
				</p>
			)}
			{waiting ? <Submitted {...props} review={review} /> : <Editor {...props} />}
			{live && (
				<div className="adm-ownend">
					<button
						ref={endPress}
						type="button"
						className="ds-btn ds-btn-destructive-outline adm-btn"
						disabled={sending !== null && sending !== INTENTS.end}
						onClick={() => setEnding(true)}
					>
						End campaign
					</button>
					{ending && (
						<CampaignDialog
							title={page.title}
							raised={`${money(page.raisedMinor, page.currency)} from ${giftCount(page.gifts)}`}
							hidden={page.hidden}
							refused={refused === INTENTS.end}
							sending={sending === INTENTS.end}
							onCancel={() => setEnding(false)}
							fallbackFocus={endPress}
						/>
					)}
				</div>
			)}
		</div>
	);
}

function Submitted({
	page,
	review,
	orgName,
	accepting,
	sending,
	refused
}: EditCampaignProps & { review: Review }) {
	const label = review.version >= SEND_LIMIT ? 'Withdraw request' : 'Withdraw to edit';
	const [confirming, setConfirming] = useState(false);
	const trigger = useRef<HTMLButtonElement>(null);
	const busy = sending === INTENTS.withdraw;
	const press = usePressOnce(busy, refused);
	const warning =
		review.version >= SEND_LIMIT
			? 'This was your last send. You won’t be able to submit this campaign again.'
			: page.hidden
				? `${orgName} took this page off public view, so you can’t send it again until it’s back.`
				: accepting
					? null
					: `${orgName} isn’t accepting new campaigns right now, so you can’t send this again until they do.`;
	const expired = review.expired;
	const canResend = review.version < SEND_LIMIT && !page.hidden && accepting;
	const actionClass =
		expired && canResend ? 'ds-btn ds-btn-primary adm-btn' : 'ds-btn ds-btn-secondary adm-btn';
	return (
		<>
			<NoticeCard
				tone={expired ? 'warning' : 'info'}
				title={expired ? 'Request expired' : `${orgName} is reviewing your page`}
				className="ds-notice-card-inline"
				actions={
					warning ? (
						<button
							ref={trigger}
							type="button"
							className={actionClass}
							onClick={() => setConfirming(true)}
						>
							{label}
						</button>
					) : (
						<Form
							method="post"
							onSubmit={(event) => {
								if (!press.claim()) event.preventDefault();
							}}
						>
							<input type="hidden" name={INTENT} value={INTENTS.withdraw} />
							<input type="hidden" name="review_id" value={review.id} />
							<button type="submit" className={actionClass} aria-busy={busy || undefined}>
								{label}
							</button>
						</Form>
					)
				}
			>
				{expired
					? canResend
						? 'The end date has passed, so this can’t be approved. Withdraw it to pick a new date.'
						: 'The end date has passed, so this can’t be approved.'
					: page.hidden
						? 'This campaign can’t be approved while it’s off public view.'
						: 'We’ll email you when they answer. Visitors can’t open it unless they approve it.'}
			</NoticeCard>
			{!confirming && refused === INTENTS.withdraw && !sending && (
				<p role="alert" className="ds-block-note ds-block-note-error">
					{WITHDRAW_FAILED}
				</p>
			)}
			{confirming && warning && (
				<CampaignDialog
					title={page.title}
					reviewId={review.id}
					warning={warning}
					refused={refused === INTENTS.withdraw}
					sending={busy}
					onCancel={() => setConfirming(false)}
					fallbackFocus={trigger}
				/>
			)}
			<dl className="adm-ownsent">
				<div>
					<dt>Sent</dt>
					<dd>
						<time dateTime={review.submittedAt}>{longDay(review.submittedAt)}</time>
					</dd>
				</div>
				{(page.goalSmart || page.goalMinor !== null) && (
					<div>
						<dt>Goal</dt>
						<dd>{goalWords(page, page.currency)}</dd>
					</div>
				)}
				{page.endDate && (
					<div>
						<dt>End date</dt>
						<dd>
							<time dateTime={page.endDate}>{dayWords(page.endDate)}</time>
						</dd>
					</div>
				)}
			</dl>
			{page.photoId && (
				<img className="adm-review-photo" src={imageSrc(page.photoId)} alt={page.title} />
			)}
			<div className="adm-review-story">
				<RichText doc={storyDocument(page.story)} />
			</div>
		</>
	);
}

function Editor({
	page,
	orgName,
	review,
	held,
	deletedAt,
	savedAt = null,
	sending,
	refused,
	lastResult,
	photoRefused,
	uploadUrl
}: EditCampaignProps) {
	const live = page.status === 'live';
	const defaultMode = supporterGoalMode(page);
	const [form, fields] = useAdminForm(EDIT, answered(EDIT, lastResult), {
		defaultValue: {
			title: page.title,
			goal_mode: defaultMode,
			goal:
				defaultMode === 'fixed' && page.goalMinor !== null
					? groupedEntry(page.goalMinor, FORM_CURRENCY)
					: '',
			story: JSON.stringify(storyDocument(page.story)),
			photo_id: page.photoId ?? '',
			end_date: page.endDate,
			time_zone: ''
		},
		ignoreDirty: ['time_zone']
	});
	const dirty = form.dirty;
	const [goalMode, setGoalMode] = useGoalMode(form.id, fields.goal_mode, defaultMode);
	const intent = live ? INTENTS.save : INTENTS.submitReview;
	const post = useFormPost(sending === intent, lastResult ?? savedAt ?? refused);
	const busy = sending === intent || post.waiting !== null;
	const version = review?.version ?? 0;
	const why = useId();
	const failed = refused === intent && !busy;
	const sendPress = useRef<HTMLButtonElement>(null);
	const lastDraftFocus = useRef<'reset' | 'send' | null>(null);
	useEffect(() => {
		if (live || dirty) return;
		const lost = document.activeElement === null || document.activeElement === document.body;
		if (lost && lastDraftFocus.current === 'reset') {
			lastDraftFocus.current = 'send';
			sendPress.current?.focus();
		}
	}, [live, dirty]);
	const formProps = getFormProps(form);
	return (
		<Form
			method="post"
			{...formProps}
			onSubmit={held ? (event) => event.preventDefault() : post.guarded(formProps.onSubmit)}
			aria-label={EDIT_CAMPAIGN_TITLE}
			className="ds-form-section"
		>
			{!live && (
				<>
					<input type="hidden" name={INTENT} value={INTENTS.submitReview} />
					<input type="hidden" name="version" value={version} />
				</>
			)}
			<div className="ds-form-section-body">
				<CampaignBoxes
					title={boxOf(fields.title)}
					story={boxOf(fields.story)}
					photo={{
						id: fields.photo_id.id,
						name: fields.photo_id.name,
						photoId: page.photoId,
						uploadUrl,
						error: photoRefused,
						onProgress: post.onProgress
					}}
					goalField={
						<GoalField
							id={fields.goal_mode.id}
							name={fields.goal_mode.name}
							mode={goalMode}
							onModeChange={setGoalMode}
							goal={boxOf(fields.goal)}
							error={boxOf(fields.goal_mode).error}
						/>
					}
					endDate={boxOf(fields.end_date)}
					timeZoneName={fields.time_zone.name}
				/>
			</div>
			{live ? (
				<SaveRow
					dirty={dirty}
					savedAt={savedAt}
					saving={busy}
					held={held}
					refused={
						failed ? (held ? { wrong: 'Your changes weren’t saved.' } : NOT_SAVED) : undefined
					}
					refusedId={why}
				/>
			) : (
				<div className="adm-ownsave">
					<div className="adm-ownsave__note" id={why}>
						{held ? (
							<p>{held}</p>
						) : (
							<>
								<p>
									{version} of {SEND_LIMIT} submissions used.
								</p>
								<p>Visitors can’t open your page unless {orgName} approves it.</p>
							</>
						)}
						{deletedAt && (
							<p>We’ll delete this draft after {longDay(deletedAt)} if you don’t send it.</p>
						)}
					</div>
					{failed && (
						<p
							role="alert"
							id={`${why}-error`}
							className="ds-block-note ds-block-note-error adm-ownsave__refused"
						>
							{held
								? 'This version wasn’t sent.'
								: 'Couldn’t send this version. Check the latest campaign status before trying again.'}
						</p>
					)}
					<div className="ds-form-section-actions">
						<button
							ref={sendPress}
							type={held ? 'button' : 'submit'}
							className="ds-btn ds-btn-primary adm-btn"
							aria-busy={busy || undefined}
							{...(held ? heldFor(why) : {})}
							aria-describedby={failed ? `${why} ${why}-error` : why}
							onFocus={() => {
								lastDraftFocus.current = 'send';
							}}
						>
							{REVIEW_PRESS}
						</button>
						{dirty ? (
							<button
								type="reset"
								className="ds-btn ds-btn-secondary adm-btn"
								disabled={busy}
								onFocus={() => {
									lastDraftFocus.current = 'reset';
								}}
								onBlur={(event) => {
									if (event.relatedTarget !== null) lastDraftFocus.current = null;
								}}
							>
								Reset changes
							</button>
						) : null}
					</div>
					<p className="ds-sr-only" role="status">
						{busy ? 'Sending for approval…' : null}
					</p>
				</div>
			)}
		</Form>
	);
}
