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
import { supporterGoalMode } from '$lib/supporters/input';
import { percentOfGoal } from '../public/raised';
import { CampaignBoxes } from '../area/campaign-boxes';
import { NoticeCard } from '../area/cards';
import {
	CAMPAIGNS_TITLE,
	EDIT_CAMPAIGN_TITLE,
	giftCount,
	longDay,
	money,
	NOT_PUBLISHED,
	NOT_SAVED,
	PUBLISH_PRESS,
	pageState,
	type Refusal,
	statusBadge
} from '../area/copy';
import { EDIT_FORM, INTENT, INTENTS } from '../area/forms';
import { useGoalMode } from '../area/goal-field';
import { answered, boxOf, type FormResult } from '../area/supporter-form';
import { useFormPost } from '../area/use-form-post';
import { CopyLink } from './copy-link';
import { EndDialog, endConsequence } from './end-dialog';
import { DashboardGoalField } from './goal-field';
import { SaveRow } from './save-row';

// Edit campaign: the one screen a supporter has for a campaign of theirs, and it is the form that
// edits it: its name, story, photo and goal. the address never changes once a page is out, so it is
// no box here, and the supporter's own name is on Edit profile (./profile.tsx).
//
// Save posts `intent=save` and the screen stays (./save-row.tsx). a page not published yet has
// Publish too, which posts the same boxes, so what was typed is what goes out, and a line over the
// presses says the page is hidden until then and when it is deleted. while staff have the page
// hidden, or the organisation has switched supporter campaigns off, Publish is held and that line
// says why.
//
// a badge by the title says how the page stands, or one notice under it does: just published,
// closed to visitors because the organisation can take no gift, or hidden by staff, with staff's
// note word for word. a draft staff have hidden shows both. View page stands only where a visitor
// is shown the page (`opens`), and opens in a new tab, since this screen may hold words not saved
// yet. End campaign is last at every width, and its dialog says what an end does.

/** the form both presses post, as the route's action parses it. */
const EDIT = defineForm({ id: EDIT_FORM.id, schema: EDIT_FORM.schema });

/** one of the supporter's pages as the screen is seeded from it (`readOwnFundraiser`). */
export type EditedCampaign = {
	readonly title: string;
	readonly goalMinor: number | null;
	readonly goalSmart: boolean;
	readonly story: string;
	readonly photoId: string | null;
	readonly status: 'pending' | 'live' | 'ended';
	readonly hidden: boolean;
	/** the note staff left when they hid the page, passed on as written; null with none. */
	readonly hiddenNote: string | null;
	readonly raisedMinor: number;
	readonly gifts: number;
	readonly currency: string;
	/** ISO 8601: a time on the day a page not published yet is kept through; null for a live one. */
	readonly deletedAt: string | null;
	/** the planned end date (`YYYY-MM-DD`) in its chosen zone, or empty string for none. */
	readonly endDate: string;
	/** the calendar day (`YYYY-MM-DD`) the campaign ended on; null while open. */
	readonly endedOn: string | null;
	/**
	 * whether a visitor at `address` is shown the page (`visitorsCanOpen` in
	 * $lib/server/supporters/area.ts).
	 */
	readonly opens: boolean;
	/** the page's public path, `/f/…`. */
	readonly address: string;
	/** the page's whole address, what Copy link carries. */
	readonly url: string;
};

export type EditCampaignProps = {
	readonly orgName: string;
	readonly page: EditedCampaign;
	/** where to write about a hidden page; null leaves that sentence out. */
	readonly orgContactEmail: string | null;
	/** this visit is the first since the page was published. */
	readonly justPublished: boolean;
	/** whether the organisation takes supporter campaigns now, so a pending page may be published. */
	readonly publishOpen: boolean;
	readonly listHref: string;
	/** this screen's own address, the trail's last. */
	readonly here: string;
	readonly uploadUrl: string;
	readonly lastResult?: FormResult;
	/** the photo posted is refused: one no stored image carries (`OwnEdit`'s `photo_missing`). */
	readonly photoRefused?: Refusal | undefined;
	/** when the last save landed (ms since the epoch, the route's clock), or null. */
	readonly savedAt: number | null;
	/** the press the last answer failed. */
	readonly refused: 'save' | 'publish' | 'end' | null;
	/** the press whose post is in flight. */
	readonly sending: 'save' | 'publish' | 'end' | null;
};

export function EditCampaign(props: EditCampaignProps) {
	if (props.page.status === 'ended') {
		return <EndedCampaignView {...props} />;
	}
	return <EditableCampaignView {...props} />;
}

function EndedCampaignView({ orgName, page, orgContactEmail, listHref, here }: EditCampaignProps) {
	const endedTitle =
		page.endedOn === null
			? 'This campaign has ended'
			: `This campaign ended on ${dayWords(page.endedOn)}`;
	const goalMinor = page.goalMinor;
	const percent =
		goalMinor === null ? null : percentOfGoal({ raisedMinor: page.raisedMinor, goalMinor });
	const shown = percent === null ? 0 : Math.min(100, percent);
	const reached = percent !== null && !page.goalSmart && percent >= 100;
	return (
		<div className="adm-ownedit">
			<PageHeading
				title={page.title}
				crumbs={[
					{ href: listHref, label: CAMPAIGNS_TITLE },
					{ href: here, label: page.title }
				]}
				primary={
					page.opens ? (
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
					) : undefined
				}
				link={RouterLink}
			/>
			<NoticeCard tone="info" title={endedTitle}>
				<p>It no longer takes gifts and can’t be reopened.</p>
			</NoticeCard>
			{page.hidden ? (
				<NoticeCard tone="warning" title={`Hidden by ${orgName}`}>
					<p>Visitors can’t see it while it is hidden.</p>
					{page.hiddenNote === null ? null : <p>Note from staff: “{page.hiddenNote}”</p>}
					{orgContactEmail === null ? null : (
						<p>
							To ask about it, write to <a href={`mailto:${orgContactEmail}`}>{orgContactEmail}</a>.
						</p>
					)}
				</NoticeCard>
			) : null}
			<div className="adm-ownended">
				{goalMinor === null ? (
					<p className="adm-ownended__figure">
						<b>{money(page.raisedMinor, page.currency)}</b> raised
					</p>
				) : (
					<>
						{reached ? (
							<p className="adm-ownended__badge">
								<span className="ds-badge ds-badge-success">Goal reached</span>
							</p>
						) : null}
						<p className="adm-ownended__figure">
							<b>{money(page.raisedMinor, page.currency)}</b> raised of{' '}
							{money(goalMinor, page.currency)} goal
						</p>
						<div className="ds-progress">
							<div
								className="ds-progress-track"
								data-state={reached ? 'met' : shown === 0 ? 'empty' : undefined}
								role="progressbar"
								aria-label="Amount raised"
								aria-valuemin={0}
								aria-valuemax={100}
								aria-valuenow={shown}
								aria-valuetext={`${percent}% of goal`}
							>
								<div className="ds-progress-fill" style={{ width: `${shown}%` }} />
							</div>
							<span className="ds-progress-label" aria-hidden="true">
								{percent}%
							</span>
						</div>
					</>
				)}
				<p className="adm-ownended__gifts">{giftCount(page.gifts)}</p>
			</div>
		</div>
	);
}

function EditableCampaignView({
	orgName,
	page,
	orgContactEmail,
	justPublished,
	publishOpen,
	listHref,
	here,
	uploadUrl,
	lastResult,
	photoRefused,
	savedAt,
	refused,
	sending
}: EditCampaignProps) {
	const defaultMode = supporterGoalMode(page);
	const [form, fields] = useAdminForm(EDIT, answered(EDIT, lastResult), {
		defaultValue: {
			title: page.title,
			goal_mode: defaultMode,
			goal:
				defaultMode === 'fixed' && page.goalMinor !== null
					? groupedEntry(page.goalMinor, FORM_CURRENCY)
					: '',
			story: page.story,
			photo_id: page.photoId ?? '',
			end_date: page.endDate,
			time_zone: ''
		}
	});
	const [goalMode, setGoalMode] = useGoalMode(form.id, fields.goal_mode, defaultMode, lastResult);
	const post = useFormPost(
		sending === INTENTS.save || sending === INTENTS.publish,
		lastResult ?? savedAt
	);
	const out = sending ?? post.waiting;
	const state = pageState(page.status, page.hidden);
	const pending = page.status === 'pending';
	const held = !pending
		? null
		: page.hidden
			? `This page is hidden by ${orgName}.`
			: publishOpen
				? null
				: `New supporter campaigns are turned off by ${orgName} right now.`;
	const publishable = pending && held === null;
	const failed =
		sending !== null
			? undefined
			: refused === INTENTS.save
				? NOT_SAVED
				: refused === INTENTS.publish && publishable
					? NOT_PUBLISHED
					: undefined;
	// a save reads the page again without the flash, and the link to share stays for the visit.
	const [published, setPublished] = useState(justPublished);
	if (justPublished && !published) setPublished(true);
	const live = published && state === 'live' && page.opens;
	// a draft keeps its badge, since no notice says it is one.
	const noticed = !pending && (page.hidden || live || !page.opens);
	const badge = statusBadge(page.status);
	const whyId = useId();
	const failedId = useId();
	const formProps = getFormProps(form);

	// a publish that lands while the screen is up takes its press away, so the reader goes to the
	// notice saying how the page stands.
	const liveNotice = useRef<HTMLElement>(null);
	const wasPublished = useRef(justPublished);
	useEffect(() => {
		if (justPublished && !wasPublished.current) liveNotice.current?.focus();
		wasPublished.current = justPublished;
	}, [justPublished]);

	const [asking, setAsking] = useState(false);
	const endPress = useRef<HTMLButtonElement>(null);

	return (
		<div className="adm-ownedit">
			<PageHeading
				title={EDIT_CAMPAIGN_TITLE}
				crumbs={[
					{ href: listHref, label: CAMPAIGNS_TITLE },
					{ href: here, label: EDIT_CAMPAIGN_TITLE }
				]}
				status={noticed ? undefined : <span className={badge.className}>{badge.word}</span>}
				primary={
					page.opens ? (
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
					) : undefined
				}
				link={RouterLink}
			/>

			{state === 'live' && !page.opens ? (
				<NoticeCard tone="warning" title="Visitors can’t open your page right now" ref={liveNotice}>
					It opens once {orgName} can take gifts online.
				</NoticeCard>
			) : live ? (
				<NoticeCard
					tone="success"
					ref={liveNotice}
					title="Your page is live"
					className="ds-notice-card-inline"
					actions={<CopyLink url={page.url} className="ds-btn ds-btn-primary adm-btn" />}
				>
					<span className="adm-ownaddress">{page.url}</span>
				</NoticeCard>
			) : null}
			{state === 'hidden' ? (
				<NoticeCard tone="warning" title={`Hidden by ${orgName}`}>
					<p>
						{pending
							? 'You can publish it once they show it again.'
							: 'It stays hidden until they show it again.'}
					</p>
					{page.hiddenNote === null ? null : <p>Note from staff: “{page.hiddenNote}”</p>}
					{orgContactEmail === null ? null : (
						<p>
							To ask about it, write to <a href={`mailto:${orgContactEmail}`}>{orgContactEmail}</a>.
						</p>
					)}
				</NoticeCard>
			) : null}

			<Form
				method="post"
				{...formProps}
				onSubmit={post.guarded(formProps.onSubmit)}
				aria-label={EDIT_CAMPAIGN_TITLE}
				className="ds-form-section"
			>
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
							<DashboardGoalField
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
				<SaveRow
					savedAt={savedAt}
					saving={out === INTENTS.save}
					refused={failed}
					refusedId={failedId}
					label={pending ? 'Save' : undefined}
					main={!pending && !live}
					note={
						page.deletedAt === null ? undefined : held === null ? (
							<>
								Your page stays hidden until you publish it. We’ll delete it on{' '}
								<span className="adm-owndate">{longDay(page.deletedAt)}</span> if you don’t.
							</>
						) : (
							<>
								<span id={whyId}>{held}</span> We’ll delete your page on{' '}
								<span className="adm-owndate">{longDay(page.deletedAt)}</span> unless it’s
								published.
							</>
						)
					}
				>
					{pending ? (
						<button
							type={publishable ? 'submit' : 'button'}
							name={INTENT}
							value={INTENTS.publish}
							className="ds-btn ds-btn-primary adm-btn"
							aria-busy={out === INTENTS.publish || undefined}
							aria-describedby={failed === undefined ? undefined : failedId}
							{...(publishable ? {} : heldFor(whyId))}
						>
							{PUBLISH_PRESS}
						</button>
					) : null}
				</SaveRow>
			</Form>

			<button
				ref={endPress}
				type="button"
				className="ds-btn ds-btn-destructive-outline adm-btn adm-ownend"
				onClick={() => setAsking(true)}
			>
				End campaign
			</button>
			{asking ? (
				<EndDialog
					title={page.title}
					raised={`${money(page.raisedMinor, page.currency)} from ${giftCount(page.gifts)}`}
					consequence={endConsequence(page.status === 'live' && !page.hidden)}
					refused={refused === INTENTS.end}
					sending={sending === INTENTS.end}
					onCancel={() => setAsking(false)}
					fallbackFocus={endPress}
				/>
			) : null}
		</div>
	);
}
