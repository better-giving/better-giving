import registryAvatar from '@better-giving/operator/registry/styles/avatar-css.css?url';
import registryBadge from '@better-giving/operator/registry/styles/badge-css.css?url';
import registryNoticeCard from '@better-giving/operator/registry/styles/notice-card-css.css?url';
import registryProgress from '@better-giving/operator/registry/styles/progress-css.css?url';
import type { FormConfig } from '@better-giving/form/v1';
import { type ReactNode, useId } from 'react';
import * as donateCopy from '../../donate/copy';
import { DonateForm, GiftFormLanding } from '../../donate/donate-form';
import { DonateNotice } from '../../donate/notice';
import { PageRoot } from '../../donate/page-root';
import { initials, usePreviewStill } from '../../donate/page-view';
import {
	donorPageLinks,
	FIELD_SHEETS,
	FORM_LOOK,
	PlainPage,
	SHARE_SHEETS,
	SITE_CHROME_SHEETS
} from '../../donate/plain-page';
import { DonorMessages, type DonorMessagesWiring } from '../../donate/sections/messages';
import { SiteFooter } from '../../donate/site-footer';
import { MAIN_ID, SiteNav } from '../../donate/site-nav';
import { dayWords } from '../../page/end-date';
import { imageSrc } from '../../page/image-src';
import type { GiftFormReserve } from '../../server/pages/reserve';
import { timeLeftWords } from '../../supporters/end-date';
import areaSheet from '../area/area.css?url';
import { NoticeCard } from '../area/cards';
import * as copy from './copy';
import fundraiserSheet from './fundraiser.css?url';
import { FundraiserRaised } from './raised';
import type {
	EndedFundraiserView,
	FundraiserEndedPageProps,
	FundraiserPageProps,
	FundraiserStaffNotice,
	LiveFundraiserView
} from './types';

// a supporter's fundraiser at /f/<slug>, in the three answers `readPublicFundraiser`
// ($lib/server/supporters/view.ts) gives: live, ended, and not found.
//
// live, it is drawn on the `plain` root ($lib/donate/page-root.tsx), which arranges nothing, and in
// the layout ./fundraiser.css gives it: the title, the supporter's byline, the photo where there is
// one, what has been raised, then the donation box and who the gift supports, then the story and the
// messages from donors. on a phone they stand in that order; from 60rem the box and who it supports
// are a column beside the rest. the donation box is the page's one primary. the site nav heads it,
// naming the organisation, with its share button, and the site footer closes it, as on every donor
// page; "Create campaign", where the setting is on, stands over the footer.
//
// ended, it shows the final total and thanks any donors, with no donation box. hidden,
// pending and unknown alike are the plain notice an unknown campaign address gets, so a visitor
// learns nothing of a page that is not public.

/**
 * a donor page's sheets with the site nav's, the footer's and the share button's, then the
 * registry's avatar, badge and goal bar, then this page's own.
 */
export function fundraiserPageLinks() {
	return [
		// the fundraiser's title, `.fundraiser-title`
		...donorPageLinks([...SITE_CHROME_SHEETS, ...SHARE_SHEETS], FIELD_SHEETS, 700),
		...[registryAvatar, registryBadge, registryProgress, fundraiserSheet].map((href) => ({
			rel: 'stylesheet' as const,
			href
		}))
	];
}

/**
 * the live page's sheets, then the registry's notice card, which staff's preview draws over it, and
 * the supporter area's sheet, which sizes the card's glyph (`.sa-mark`: `Mark` in ../area/glyph.tsx
 * draws an svg with no size of its own) and spaces a notice's paragraphs. its other rules are for
 * `sa-` classes and registry parts this page does not draw, so they paint nothing here.
 */
export function fundraiserPreviewLinks() {
	return [
		...fundraiserPageLinks(),
		...[registryNoticeCard, areaSheet].map((href) => ({ rel: 'stylesheet' as const, href }))
	];
}

/** a title written ahead of a name: `Dr.`, `Mrs`. */
const HONORIFIC = /^(?:mr|mrs|ms|mx|miss|dr|prof|rev|fr|sir|dame)\.?$/i;

/** a lone letter, with or without its point: `J.`. */
const INITIAL = /^\p{L}\.?$/u;

/**
 * what the story's heading and the box's name call the supporter: the first word of the name they
 * gave, or the whole name where that word is a title or an initial ("Dr. Maya Reyes", "J. Reyes").
 * the start form has one name box, so nothing makes its first word a given name.
 */
export function firstName(name: string): string {
	const whole = name.trim();
	const first = whole.split(/\s+/)[0] ?? whole;
	return HONORIFIC.test(first) || INITIAL.test(first) ? whole : first;
}

export type FundraiserPageViewProps = FundraiserPageProps & {
	/** the donation box, built by the caller: `FundraiserPageWithCard` builds the gift form. */
	readonly donationBox: ReactNode;
	/**
	 * what "Messages from donors" asks for six more with; absent, the section is not drawn whatever
	 * the fundraiser holds.
	 */
	readonly donorMessages?: DonorMessagesWiring | undefined;
	/**
	 * staff's preview only: a page handed one is that preview, and no press on it acts
	 * (`usePreviewStill`). hidden, a warning notice over the title says visitors do not see the page,
	 * with staff's note; not yet published, an info notice says so. its card is drawn by the sheet
	 * `fundraiserPreviewLinks` adds.
	 */
	readonly staffNotice?: FundraiserStaffNotice | undefined;
};

export function FundraiserPage(props: FundraiserPageViewProps) {
	const { fundraiser, org, money, look, className } = props;
	usePreviewStill(props.staffNotice !== undefined);
	const storyHeading = useId();
	const first = firstName(fundraiser.name);
	const messages =
		fundraiser.messages !== null && fundraiser.messages.total > 0 ? props.donorMessages : undefined;
	const countdown =
		fundraiser.endsAt === null || fundraiser.endsAt === undefined
			? null
			: timeLeftWords(Date.parse(fundraiser.endsAt), Date.parse(props.now));
	const endedPreview =
		props.staffNotice?.endedOn !== undefined && props.staffNotice.endedOn !== null;
	return (
		<PageRoot
			brandColour={look.brandColour}
			layout="plain"
			className={className === undefined ? 'fundraiser-page' : `fundraiser-page ${className}`}
			header={
				<SiteNav
					name={org.name}
					logo={org.logo ?? null}
					current={false}
					ownForm={props.donationBox !== null}
					share={{ sharing: props.sharing, subject: 'campaign' }}
					account={props.account}
				/>
			}
			footer={<SiteFooter info={{ ...props.contact, legalName: org.name, ein: org.taxId }} />}
		>
			<main className="page-body" id={MAIN_ID} tabIndex={-1}>
				<div className="page-in page-layout fundraiser-layout">
					<div className="fundraiser-who" data-area="who">
						{props.staffNotice?.hidden ? <HiddenNotice note={props.staffNotice.note} /> : null}
						{props.staffNotice?.pending && !endedPreview ? (
							<NoticeCard tone="info" title={copy.PENDING_TITLE}>
								<p>{copy.PENDING_BODY}</p>
							</NoticeCard>
						) : null}
						{endedPreview && props.staffNotice?.endedOn ? (
							<NoticeCard tone="info" title={copy.endedOn(props.staffNotice.endedOn)}>
								<p>{copy.ENDED_PREVIEW_BODY}</p>
							</NoticeCard>
						) : null}
						<h1 className="fundraiser-title" data-area="title">
							{fundraiser.title}
						</h1>
						<Byline fundraiser={fundraiser} locale={money.locale} now={props.now} />
						{fundraiser.photoId === null ? null : (
							<div className="fundraiser-photo" data-area="photo">
								<img className="page-photo" src={imageSrc(fundraiser.photoId)} alt="" />
							</div>
						)}
						<FundraiserRaised
							totals={fundraiser}
							goalReached={fundraiser.goalReached}
							money={money}
							countdown={endedPreview ? null : countdown}
							ended={endedPreview}
						/>
					</div>
					<div className="fundraiser-side" data-area="side">
						{props.donationBox === null ? null : (
							<section className="page-box" data-area="box" aria-label={copy.giveTo(first)}>
								<GiftFormLanding />
								<div>{props.donationBox}</div>
							</section>
						)}
						{org.name === null || (endedPreview && fundraiser.gifts === 0) ? null : (
							<p className="fundraiser-recipient">
								{endedPreview ? copy.WENT_TO : copy.SUPPORTS}{' '}
								<a className="fundraiser-recipient-name" href="/">
									{org.name}
								</a>
							</p>
						)}
					</div>
					<div className="fundraiser-more" data-area="more">
						<section aria-labelledby={storyHeading} data-area="story">
							<h2 className="fundraiser-heading" id={storyHeading}>
								{copy.story(first)}
							</h2>
							<div className="fundraiser-story">
								{paragraphs(fundraiser.story).map((text, at) => (
									<p key={at}>{text}</p>
								))}
							</div>
						</section>
						{messages === undefined || fundraiser.messages === null ? null : (
							<DonorMessages
								{...messages}
								initial={fundraiser.messages}
								locale={money.locale}
								shape="list"
							/>
						)}
					</div>
				</div>
			</main>
			{props.fundraiserEntry ? (
				<aside className="page-end">
					<div className="page-in">
						<p>
							<a href={copy.START_HREF}>{copy.CREATE_CAMPAIGN}</a>
						</p>
					</div>
				</aside>
			) : null}
		</PageRoot>
	);
}

function HiddenNotice({ note }: { readonly note: string | null }) {
	return (
		<NoticeCard tone="warning" title={copy.HIDDEN_TITLE}>
			<p>{copy.HIDDEN_BODY}</p>
			{note === null ? null : (
				<p>
					{copy.HIDDEN_NOTE_LABEL} {note}
				</p>
			)}
		</NoticeCard>
	);
}

/** the story's paragraphs: plain text, a blank line between two, a single break kept inside one. */
function paragraphs(story: string): string[] {
	return story
		.split(/\n\s*\n/)
		.map((text) => text.trim())
		.filter((text) => text !== '');
}

function Byline({
	fundraiser,
	locale,
	now
}: {
	readonly fundraiser: Pick<
		LiveFundraiserView | EndedFundraiserView,
		'name' | 'namePhotoId' | 'startedAt'
	>;
	readonly locale: string;
	readonly now: string;
}) {
	const letters = initials(fundraiser.name);
	return (
		<div className="fundraiser-byline">
			{/* beside the name it stands for, so out of the accessibility tree (avatar-css.usage.md). */}
			{letters === '' && fundraiser.namePhotoId === null ? null : (
				<span className="ds-avatar ds-avatar-lg" aria-hidden="true">
					<span>{letters}</span>
					{fundraiser.namePhotoId === null ? null : (
						<img className="ds-avatar-img" src={imageSrc(fundraiser.namePhotoId)} alt="" />
					)}
				</span>
			)}
			<p className="fundraiser-by">
				<span className="fundraiser-by-name">{fundraiser.name}</span>
				{fundraiser.startedAt === null ? null : (
					<span className="fundraiser-by-when">
						{copy.startedOn(fundraiser.startedAt, now, locale)}
					</span>
				)}
			</p>
		</div>
	);
}

/** the live page with the gift form in its box, as the Donation page mounts it. */
export function FundraiserPageWithCard({
	config,
	reserve,
	...page
}: FundraiserPageProps & {
	/** the served configuration of the fundraiser's own form. */
	readonly config: FormConfig;
	/** the height the page holds for the form until it mounts, reckoned by the loader. */
	readonly reserve: GiftFormReserve;
	readonly donorMessages?: DonorMessagesWiring | undefined;
}) {
	return (
		<FundraiserPage
			{...page}
			donationBox={
				<DonateForm
					config={config}
					reserve={reserve}
					share={{ sharing: page.sharing, subject: 'campaign' }}
				/>
			}
		/>
	);
}

/**
 * an ended fundraiser: keeps its title, byline, photo, raised total, story, messages and Share in
 * the same layout as a live page, replacing the donation box with the ended date, thanks for any gifts and a
 * direct link to give to the organisation.
 */
export function FundraiserEndedPage({
	fundraiser,
	org,
	look,
	money,
	now,
	sharing,
	contact,
	account,
	className,
	donorMessages
}: FundraiserEndedPageProps & {
	readonly className?: string | undefined;
	readonly donorMessages?: DonorMessagesWiring | undefined;
}) {
	const endedHeading = useId();
	const hasGifts = fundraiser.gifts > 0;
	const storyHeading = useId();
	const first = firstName(fundraiser.name);
	const messages =
		fundraiser.messages !== null && fundraiser.messages.total > 0 ? donorMessages : undefined;
	return (
		<PageRoot
			brandColour={look.brandColour}
			layout="plain"
			className={className === undefined ? 'fundraiser-page' : `fundraiser-page ${className}`}
			header={
				<SiteNav
					name={org.name}
					logo={org.logo ?? null}
					current={false}
					ownForm={false}
					share={{ sharing, subject: 'campaign' }}
					account={account}
				/>
			}
			footer={<SiteFooter info={{ ...contact, legalName: org.name, ein: org.taxId }} />}
		>
			<main className="page-body" id={MAIN_ID} tabIndex={-1}>
				<div className="page-in page-layout fundraiser-layout">
					<div className="fundraiser-who" data-area="who">
						<h1 className="fundraiser-title" data-area="title">
							{fundraiser.title}
						</h1>
						<Byline fundraiser={fundraiser} locale={money.locale} now={now} />
						{fundraiser.photoId === null ? null : (
							<div className="fundraiser-photo" data-area="photo">
								<img className="page-photo" src={imageSrc(fundraiser.photoId)} alt="" />
							</div>
						)}
						<FundraiserRaised
							totals={fundraiser}
							goalReached={fundraiser.goalReached}
							money={money}
							ended
						/>
					</div>
					<div className="fundraiser-side" data-area="side">
						<section className="fundraiser-ended-box" aria-labelledby={endedHeading}>
							<h2 className="fundraiser-ended-title" id={endedHeading}>
								{copy.ENDED_ON_PREFIX}{' '}
								<time className="fundraiser-ended-date" dateTime={fundraiser.endedOn}>
									{dayWords(fundraiser.endedOn)}
								</time>
							</h2>
							{hasGifts ? (
								<p className="fundraiser-ended-note">{donateCopy.CAMPAIGN_ENDED_THANKS}</p>
							) : null}
							<a
								className="ds-btn ds-btn-primary ds-btn-sentence ds-btn-full page-ended-act"
								href="/"
							>
								{donateCopy.donateTo(org.name)}
							</a>
						</section>
						{org.name === null || !hasGifts ? null : (
							<p className="fundraiser-recipient">
								{copy.WENT_TO}{' '}
								<a className="fundraiser-recipient-name" href="/">
									{org.name}
								</a>
							</p>
						)}
					</div>
					<div className="fundraiser-more" data-area="more">
						<section aria-labelledby={storyHeading} data-area="story">
							<h2 className="fundraiser-heading" id={storyHeading}>
								{copy.story(first)}
							</h2>
							<div className="fundraiser-story">
								{paragraphs(fundraiser.story).map((text, at) => (
									<p key={at}>{text}</p>
								))}
							</div>
						</section>
						{messages === undefined || fundraiser.messages === null ? null : (
							<DonorMessages
								{...messages}
								initial={fundraiser.messages}
								locale={money.locale}
								shape="list"
							/>
						)}
					</div>
				</div>
			</main>
		</PageRoot>
	);
}

/**
 * a fundraiser that is hidden, still pending, or at an address nobody holds: the same plain notice
 * an unknown campaign address gets, with no title, name or total.
 */
export function FundraiserNotFoundPage() {
	return (
		<PlainPage look={FORM_LOOK}>
			<DonateNotice />
		</PlainPage>
	);
}
