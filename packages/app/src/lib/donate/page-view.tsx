import { type ReactNode, useEffect } from 'react';
import type { Page } from '../page/catalog';
import { imageSrc } from '../page/image-src';
import type { PageType } from '../page/keys';
import { type ProfileShape, profileShape } from '../page/profile-shape';
import { type CampaignShape, campaignShape } from '../page/shape';
import { shownVideos } from '../page/videos';
import { isEmptyDocument } from '../rich-text/document';
import { FundraiserEntryCard } from '../supporter/public/entry-card';
import * as copy from './copy';
import { GiftFormLanding } from './donate-form';
import { PageRoot } from './page-root';
import type { DonateProfile } from './profile';
import { AboutUs, ProfileStory, ShortWords } from './sections/about-us';
import { Cover } from './sections/cover';
import { Faq } from './sections/faq';
import { GoalBar } from './sections/goal-bar';
import { DonorMessages, type DonorMessagesWiring, MESSAGES_AREA } from './sections/messages';
import { Photos } from './sections/photos';
import { ProfileBanner, ProfileCover, ProfileMark, ProfileName } from './sections/profile';
import { Story } from './sections/story';
import { Tiers } from './sections/tiers';
import { Videos } from './sections/videos';
import { WAYS_AREA, WaysToHelp } from './sections/ways-to-help';
import type { PageGoal, PageMoney, PageOrg, PageSharing } from './sections/types';
import { SiteFooter, type SiteFooterInfo } from './site-footer';
import { isWordmark, MAIN_ID, SiteNav, type SiteNavAccount } from './site-nav';

// a donor page drawn from its stored content: the Donation page at `/`, a campaign at its
// address, and either one as the editor's preview. one renderer for all three, so the preview is
// what a donor sees.
//
// the route reads everything a section draws beyond the page's own content and hands it in, and it
// builds the donation box itself (`donationBox`), so nothing here knows the card's props.
//
// a campaign is drawn in the one whole layout $lib/page/shape.ts picks from its content — the card,
// the letter or the feature — and the Donation page in its own fixed one, or under its profile
// head. no section is placed by the organisation: each layout has its order, and a section with
// nothing in it is left out. the sections stand in the order a phone reads them, and ./page.css
// moves them into columns from `@container page (min-width: 60rem)`:
//
// - card: the cover, the title, the goal, the donation box, the lede and the story. on a phone the
//   cover, the title, the lede and the goal stand in one plane, then the box, then the story. wide,
//   the box stands in a column of its own beside the words, under the cover.
// - letter: the cover, the title, then a rail of the goal, the box and the tiers, then the
//   lede, the story, the videos, the photos and the questions. wide, the rail is a column beside
//   the reading column.
// - feature: the cover, the title, the lede, the goal, then the box, then the story, the videos, the
//   tiers as cards, a strip of photos, the questions folded, and About us. wide, the cover runs the
//   page's width with the title, lede and goal over it and the box over its right side.
// - the Donation page: the title, then the box; About us. wide, the box stands beside the title.
// - the Donation page at `/`, and its preview, handed its profile head (`DonateProfile` in
//   ./profile.ts): in place of its own layout, the letter or the feature, picked from the profile's
//   content ($lib/page/profile-shape.ts). either stands its parts in one grid, in the order a phone
//   reads them: the banner or the cover, the logo with the name and the EIN, the words where they
//   are short, the box, About us where they are a story, the ways to help, the videos and the
//   messages.
//   - letter: wide, the banner stands over the name, and the box beside the two of them.
//   - feature: the cover runs the page's width at every width, the saved banner or the brand's own
//     band; wide, the box stands over its right side.
//   a heading saved for the page heads the box there. the name is always drawn there beside
//   the logo, and a logo the site nav would let stand in for the name is drawn whole at its own shape
//   rather than in the square.
//
// while supporter campaigns are on (`fundraiserEntry`), the entry card that starts one stands
// after the whole layout, on a plane of its own. under the profile head it is the grid's last part,
// with no plane.
//
// the site footer (./site-footer.tsx) closes every page. on a phone ./page.css stands the letter's
// and the feature's box straight after the cover and the title, the goal and the lede after it, so
// all of their box is on the first screen; the card's box begins on it, under the plane, and
// ./page.css's header sums what stands ahead of it. a campaign's source order keeps the
// box ahead of the story and everything after it, which ./page-view.dom.spec.tsx holds. under the
// profile head the box stands straight after the name and the short words, ahead of a story.
// the box is drawn exactly once, and no ancestor of it clips or transforms it.
//
// the site nav (./site-nav.tsx) stands over every page, the Donation page under its profile head
// included, with the page's share button. on the Donation page it draws no Donate link, since `/` is
// that page; the check is the page's `type` below, so the Donation page's preview, which is not at
// `/`, draws none either. every image arrives by stored image id, drawn from the deployment's own
// image route and never from an address a page carries.

export type PageLook = {
	/** lowercase `#rrggbb`, the page's only accent, or null for the registry's default accent. */
	readonly brandColour: string | null;
};

/** the organisation's logo: its stored image, and that image's shape. */
export type PageLogo = {
	readonly imageId: string;
	readonly width: number;
	readonly height: number;
};

/** `PageOrg` widened so an ended campaign can render when the organisation's name is unset. */
export type PageViewOrg = Omit<PageOrg, 'name' | 'info'> & {
	readonly name: string | null;
	readonly info: SiteFooterInfo;
};

export type PageViewProps = {
	readonly type: PageType;
	readonly page: Page;
	/** a campaign's name, which an empty heading draws; null on the Donation page. */
	readonly pageName: string | null;
	readonly org: PageViewOrg;
	/** the organisation's logo, atop the page and in place of a missing cover; null or absent where it has none. */
	readonly logo?: PageLogo | null | undefined;
	/** the colour the page is drawn in: the organisation's brand colour. */
	readonly look: PageLook;
	readonly sharing: PageSharing;
	/** a campaign's goal; null where it has none, and on the Donation page. */
	readonly goal: PageGoal | null;
	readonly money: PageMoney;
	/** the donation box, built by the route. */
	readonly donationBox: ReactNode;
	/**
	 * whether a campaign has ended: omits `#donate`, points the nav's Donate link to `/`, and leaves
	 * the donation box outside `inert` in preview so the ended notice stays readable.
	 */
	readonly ended?: boolean | undefined;
	/** the public header's account slot: signed-in avatar, `null` for Sign in, or omitted. */
	readonly account?: SiteNavAccount | null | undefined;
	/**
	 * the Donation page's profile head, which the route reads for the Donation page alone; null or
	 * absent draws the Donation page's own layout.
	 */
	readonly profile?: DonateProfile | null | undefined;
	/**
	 * what the profile's "Messages from donors" asks for six more with, and the clock its ages are
	 * counted from; absent, the section is not drawn whatever the profile holds.
	 */
	readonly donorMessages?: DonorMessagesWiring | undefined;
	/**
	 * whether supporter campaigns are on (`supporterFundraisersEnabled`): draws the entry card after
	 * everything else, messages included. off or absent, nothing stands in its place.
	 */
	readonly fundraiserEntry?: boolean | undefined;
	/** drawn as the staff preview: a press reaches nothing outside `PREVIEW_LIVE`. */
	readonly preview?: boolean;
	/** the caller's placement of the page root. */
	readonly className?: string;
};

/** the prop every section wrapper carries: its area. */
const area = (name: string) => ({ 'data-area': name });

export function PageView(props: PageViewProps) {
	const { page, look, org, preview = false, className } = props;
	usePreviewStill(preview);
	const shape =
		props.type === 'campaign'
			? campaignShape(page, {
					logoImageId: props.logo?.imageId ?? null,
					hasMission: org.mission !== null || org.vision !== null
				})
			: null;
	const profile = props.type === 'donation_page' ? (props.profile ?? null) : null;
	const head = profile === null ? null : { profile, shape: profileShape(profile) };
	return (
		<PageRoot
			brandColour={look.brandColour}
			layout={shape?.layout ?? head?.shape.layout ?? 'donation'}
			profile={profile !== null}
			{...(className === undefined ? {} : { className })}
			header={
				<SiteNav
					name={org.name}
					logo={props.logo ?? null}
					current={props.type === 'donation_page'}
					ownForm={props.ended !== true}
					share={{
						sharing: props.sharing,
						subject: props.type === 'campaign' ? 'campaign' : 'page'
					}}
					account={props.account}
				/>
			}
			footer={<SiteFooter info={org.info} />}
		>
			<main className="page-body" id={MAIN_ID} tabIndex={-1}>
				{shape !== null ? (
					<CampaignLayout {...props} shape={shape} />
				) : head === null ? (
					<DonationLayout {...props} />
				) : (
					<ProfileLayout {...props} profile={head.profile} shape={head.shape} />
				)}
				{props.fundraiserEntry === true && head === null && org.name !== null ? (
					<div className="page-in page-fundraise-area" {...area('fundraise')}>
						<FundraiserEntryCard orgName={org.name} boxed />
					</div>
				) : null}
			</main>
		</PageRoot>
	);
}

/**
 * the donation box, inert in the preview, where a click on it opens the settings it draws. an
 * ended campaign's notice stays outside `inert` so the preview reads it; `usePreviewStill` removes
 * its tab stops and cancels its clicks. a `heading` stands over the card, outside the inert part,
 * so the preview reads it.
 */
function Box({ props, heading }: { props: PageViewProps; heading?: string | undefined }) {
	return (
		<div className="page-box" {...area('box')}>
			{props.type === 'campaign' && props.ended !== true ? <GiftFormLanding /> : null}
			{heading === undefined ? null : <h2 className="page-profile-box-heading">{heading}</h2>}
			<div inert={props.preview === true && props.ended !== true}>{props.donationBox}</div>
		</div>
	);
}

/**
 * a title of more characters than this, counted as a reader sees them with its edges trimmed, is
 * drawn a step smaller (`data-long`, ./page.css), a campaign's below 60rem and the profile head's
 * name at every width: on a phone the box stands under the title, and the smaller title takes fewer
 * lines. in a campaign's letter and feature a title past about 110 characters still pushes the box's
 * foot below a 390 × 844 phone's first screen.
 */
export const TITLE_LONG = 28;

/** whether `text`, its edges trimmed, runs past `TITLE_LONG` characters as a reader counts them. */
const isLong = (text: string): boolean => [...graphemes.segment(text.trim())].length > TITLE_LONG;

function Heading({ props }: { props: PageViewProps }) {
	const title = titleHeading(props.page.heading, props);
	return (
		<h1 className="page-title" data-long={isLong(title) ? '' : undefined} {...area('title')}>
			{title}
		</h1>
	);
}

function CampaignLayout(props: PageViewProps & { readonly shape: CampaignShape }) {
	const { page, shape, goal, money } = props;
	const story = page.story !== undefined && !isEmptyDocument(page.story) ? page.story : null;
	const tiers = page.tiers ?? [];
	const photos = page.photos ?? [];
	const faq = page.faq ?? [];
	const lede =
		page.lede === undefined || page.lede === '' ? null : (
			<p className="page-lede" {...area('lede')}>
				{page.lede}
			</p>
		);
	const goalBar =
		shape.goalBar && goal !== null ? (
			<div {...area('goal')}>
				<GoalBar goal={goal} money={money} />
			</div>
		) : null;
	const cover =
		shape.cover === null ? null : (
			<div className="page-cover-area" {...area('cover')}>
				<Cover cover={shape.cover} imageSrc={imageSrc} />
			</div>
		);
	const box = <Box props={props} />;
	const storySection =
		story === null ? null : (
			<div {...area('story')}>
				<Story doc={story} />
			</div>
		);
	const videos = <Videos videos={shownVideos(page.videos)} campaign />;
	const tiersSection = (shapeOf: 'list' | 'cards') =>
		tiers.length === 0 ? null : (
			<section className="page-section" {...area('tiers')}>
				<Tiers tiers={tiers} money={money} shape={shapeOf} />
			</section>
		);
	const photosSection = (shapeOf: 'column' | 'strip') =>
		photos.length === 0 ? null : (
			<section className="page-section" aria-label="Photos" {...area('photos')}>
				<Photos photos={photos} imageSrc={imageSrc} shape={shapeOf} />
			</section>
		);
	const faqSection = (folded: boolean) =>
		faq.length === 0 ? null : (
			<section className="page-section" {...area('faq')}>
				<Faq items={faq} domId="page" folded={folded} />
			</section>
		);

	switch (shape.layout) {
		case 'card':
			return (
				<div className="page-in page-layout">
					{cover}
					<Heading props={props} />
					{goalBar}
					{box}
					{lede}
					{storySection}
				</div>
			);
		case 'letter':
			return (
				<div className="page-in page-layout">
					{cover}
					<Heading props={props} />
					<div className="page-rail" data-area="rail">
						{goalBar}
						{box}
						{tiersSection('list')}
					</div>
					{lede}
					{storySection}
					{videos}
					{photosSection('column')}
					{faqSection(false)}
				</div>
			);
		case 'feature':
			return (
				<>
					<div
						className="page-layout"
						data-cover={shape.cover === null ? 'none' : shape.cover.source}
					>
						{cover ?? <div className="page-cover-area" data-area="cover" />}
						<div className="page-hero-words" data-area="words">
							<Heading props={props} />
							{lede}
							{goalBar}
						</div>
						<div className="page-rail" data-area="rail">
							{box}
						</div>
						{storySection}
						{videos}
						{tiersSection('cards')}
						{photosSection('strip')}
						{faqSection(true)}
					</div>
					{shape.aboutUs ? (
						<section className="page-about-area" data-area="about">
							<div className="page-in">
								<AboutUs mission={props.org.mission} vision={props.org.vision} />
							</div>
						</section>
					) : null}
				</>
			);
	}
}

/**
 * the most characters of short words drawn at the largest of their sizes, where they stand in the
 * brand's band or are all a page without a banner holds.
 */
const LINE_MAX = 100;

/**
 * the profile head's one grid. its attributes are what ./page.css places the parts by: `data-head`
 * is what the name stands on, a banner, the open ground, the cover's photo or the brand's band;
 * `data-words` how much there is to read; `data-video` where a lone video stands, beside the box or
 * on a row of its own under a story or the ways to help; `data-ways` where the ways to help stand:
 * a lone one `beside` the box, or `under` it where the story runs on below, and more on a `row` of
 * their own; `data-alone` a page with no story, way to help, video, message or entry card.
 */
function ProfileLayout(
	props: PageViewProps & { readonly profile: DonateProfile; readonly shape: ProfileShape }
) {
	const { profile, shape, donorMessages } = props;
	const { words, storyLength } = shape;
	const heading = props.page.heading.trim() === '' ? undefined : props.page.heading;
	const long = isLong(profile.name);
	const story = words.kind === 'story';
	const fundraiserOrg = props.fundraiserEntry === true ? props.org.name : null;
	const alone = shape.extras === 0 && !story && profile.ways.length === 0 && fundraiserOrg === null;
	const ways =
		profile.ways.length === 0
			? undefined
			: profile.ways.length > 1
				? 'row'
				: story && words.rest !== null
					? 'under'
					: 'beside';
	const head =
		shape.layout === 'feature'
			? profile.banner === null
				? 'band'
				: 'photo'
			: profile.banner === null
				? 'open'
				: 'banner';
	const line =
		words.kind === 'short' &&
		storyLength <= LINE_MAX &&
		((head === 'band' && !long) || (head === 'open' && alone));
	return (
		<div
			className="page-profile"
			data-head={head}
			data-words={line ? 'line' : words.kind}
			data-video={
				profile.videos.length === 1
					? story || profile.ways.length > 0
						? 'row'
						: 'beside'
					: undefined
			}
			data-ways={ways}
			data-alone={alone ? '' : undefined}
		>
			{shape.layout === 'feature' ? (
				<ProfileCover banner={profile.banner} faded={head === 'photo' && heading !== undefined} />
			) : profile.banner === null ? null : (
				<ProfileBanner banner={profile.banner} />
			)}
			<div className="page-profile-who" {...area('who')}>
				<div className="page-profile-id">
					<ProfileMark
						name={profile.name}
						logo={profile.logo}
						wide={profile.logo !== null && isWordmark(profile.logo)}
						letters={initials(profile.name)}
					/>
					<ProfileName name={profile.name} taxId={profile.taxId} long={long} />
				</div>
			</div>
			{words.kind === 'short' ? <ShortWords lead={words.lead} beneath={words.beneath} /> : null}
			<Box props={props} heading={heading} />
			{words.kind === 'story' ? <ProfileStory beside={words.beside} rest={words.rest} /> : null}
			<WaysToHelp
				heading={copy.WAYS_TO_HELP}
				noun={copy.WAYS_NOUN}
				ways={profile.ways}
				logoSrc={profile.logo?.src ?? null}
			/>
			<Videos videos={profile.videos} />
			{profile.messages.total > 0 && donorMessages !== undefined ? (
				<DonorMessages
					{...donorMessages}
					initial={profile.messages}
					locale={props.money.locale}
					shape="cards"
				/>
			) : null}
			{fundraiserOrg === null ? null : (
				<div {...area('fundraise')}>
					<FundraiserEntryCard orgName={fundraiserOrg} boxed={false} />
				</div>
			)}
		</div>
	);
}

function DonationLayout(props: PageViewProps) {
	const { mission, vision } = props.org;
	return (
		<>
			<div className="page-in page-layout">
				<Heading props={props} />
				<Box props={props} />
			</div>
			{mission === null && vision === null ? null : (
				<section className="page-about-area" data-area="about">
					<div className="page-in">
						<AboutUs mission={mission} vision={vision} />
					</div>
				</section>
			)}
		</>
	);
}

/**
 * one initial for each of the name's first two words, a leading "The" passed over where a word
 * follows it: "The Hope Fund" is `HF`, "Kiva" is `K`. a word's initial is the grapheme its first
 * letter starts, upper-cased with no locale and cut back to one grapheme, so `ß` is `S`, `ﬁ` is `F`,
 * a decomposed accent keeps its mark, and the server's render and a Turkish-locale browser's
 * hydration read the same `I`. a word's leading Arabic article `ال` is passed over where the word
 * runs past it, and two Arabic-script initials stand apart with a zero-width non-joiner between, so
 * they read as two letters rather than one joined word. a word holding no letter, an `&`, a dash or
 * a `1%`, is not counted; with no word counted the first letter anywhere in the name stands alone,
 * so "The 1%" is `T`, and a name with no letter is `''`, which draws no badge.
 */
export function initials(name: string): string {
	const words = name.split(/\s+/).filter((word) => word !== '');
	const named = words.length > 1 && words[0]?.toLowerCase() === 'the' ? words.slice(1) : words;
	const [first, second] = named
		.flatMap((word) => firstLetter(withoutArticle(word)) ?? [])
		.slice(0, 2)
		.map(upperInitial);
	if (first === undefined) {
		const anywhere = firstLetter(name);
		return anywhere === null ? '' : upperInitial(anywhere);
	}
	if (second === undefined) return first;
	return ARABIC_SCRIPT.test(first) && ARABIC_SCRIPT.test(second)
		? `${first}${ZERO_WIDTH_NON_JOINER}${second}`
		: `${first}${second}`;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const ARABIC_ARTICLE = '\u0627\u0644';
const ARABIC_SCRIPT = /^\p{Script=Arabic}/u;
const ZERO_WIDTH_NON_JOINER = '\u200C';

function withoutArticle(word: string): string {
	return word.startsWith(ARABIC_ARTICLE) && word.length > ARABIC_ARTICLE.length
		? word.slice(ARABIC_ARTICLE.length)
		: word;
}

function firstLetter(text: string): string | null {
	for (const { segment } of graphemes.segment(text)) {
		if (/^\p{L}/u.test(segment)) return segment;
	}
	return null;
}

function upperInitial(grapheme: string): string {
	const [upper] = graphemes.segment(grapheme.toUpperCase());
	return upper?.segment ?? '';
}

/** an empty heading draws a campaign's name, and on the Donation page "Donate to" the organisation. */
export function titleHeading(
	heading: string,
	{
		type,
		pageName,
		org
	}: Pick<PageViewProps, 'type' | 'pageName'> & { readonly org: { readonly name: string | null } }
) {
	if (heading.trim() !== '') return heading;
	if (type === 'campaign' && pageName !== null) return pageName;
	return org.name ? `Donate to ${org.name}` : 'Donate';
}

/** every element a keyboard can stop on, the ones inside the inert donation box aside. */
const TAB_STOPS =
	'a[href], area[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable]';

/**
 * the parts of the preview a press still reaches: messages from donors, whose Show more is a read
 * of what `/` shows (../../routes/preview.$pageId.tsx), not an act on the page, and Show all under
 * the ways to help, which draws what the page already holds. a link in that list goes nowhere.
 */
const PREVIEW_LIVE = `[data-area='${MESSAGES_AREA}'], [data-area='${WAYS_AREA}'] button`;

/**
 * in the preview a press reaches nothing outside `PREVIEW_LIVE`: the preview is a picture of the
 * page, so a link, a share or a pick in it is not followed, and no handler of a section's hears it.
 * nothing else in it takes a tab stop either — the donation box is inert, and every other stop is
 * taken out of the order, a stop a later render adds as well.
 *
 * the stops are taken out by `tabindex` rather than by `inert` on everything outside `PREVIEW_LIVE`,
 * which would also take the preview out of the accessibility tree, and the preview is there to be
 * read.
 */
export function usePreviewStill(preview: boolean) {
	useEffect(() => {
		if (!preview) return;
		const unstop = () => {
			for (const stop of document.querySelectorAll<HTMLElement>(TAB_STOPS)) {
				if (stop.closest(PREVIEW_LIVE) === null) stop.tabIndex = -1;
			}
		};
		unstop();
		const added = new MutationObserver(unstop);
		added.observe(document.body, { childList: true, subtree: true });
		const still = (event: MouseEvent) => {
			if (event.target instanceof Element && event.target.closest(PREVIEW_LIVE) !== null) return;
			event.preventDefault();
			event.stopPropagation();
		};
		document.addEventListener('click', still, true);
		return () => {
			added.disconnect();
			document.removeEventListener('click', still, true);
		};
	}, [preview]);
}
