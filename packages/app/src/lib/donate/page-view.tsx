import type { GiftFaq } from '@better-giving/form/terms';
import { type ReactNode, useEffect, useId } from 'react';
import type { ProgramMode } from '../forms/program-modes';
import type { Page } from '../page/catalog';
import { pageDrawsChooser } from '../page/chooser';
import { imageSrc } from '../page/image-src';
import type { PageType } from '../page/keys';
import { type ProfileShape, profileShape } from '../page/profile-shape';
import { type CampaignShape, campaignShape } from '../page/shape';
import { isEmptyDocument } from '../rich-text/document';
import { FundraiserEntryCard } from '../supporter/public/entry-card';
import { PageRoot } from './page-root';
import type { DonateProfile } from './profile';
import { AboutUs } from './sections/about-us';
import { Cover } from './sections/cover';
import { Faq } from './sections/faq';
import { HowYourGiftWorks } from './sections/gift-faq';
import { GoalBar } from './sections/goal-bar';
import { DonorMessages, type DonorMessagesWiring, MESSAGES_AREA } from './sections/messages';
import { Photos } from './sections/photos';
import { ProfileBanner, ProfileCover, ProfileMark, ProfileName } from './sections/profile';
import { ProgramChooser } from './sections/program-chooser';
import { Share } from './sections/share';
import { Story } from './sections/story';
import { Tiers } from './sections/tiers';
import { Videos } from './sections/videos';
import type { PageGoal, PageMoney, PageOrg, PageProgram, PageSharing } from './sections/types';
import { SiteFooter } from './site-footer';
import { isWordmark, MAIN_ID, SiteNav } from './site-nav';

// a donor page drawn from its stored content: the Donation page at `/`, a campaign at its
// address, and either one as the editor's preview. one renderer for all three, so the preview is
// what a donor sees.
//
// the route reads everything a section draws beyond the page's own content and hands it in, and it
// builds the donation box itself (`donationBox`), so nothing here knows the card's props.
//
// a campaign is drawn in the one whole layout $lib/page/shape.ts picks from its content — the card,
// the letter or the feature — and the Donation page in its own fixed one. no section is placed by
// the organisation: each layout has its order, and a section with nothing in it is left out. the
// sections stand in the order a phone reads them, and ./page.css moves them into columns from
// `@container page (min-width: 60rem)`:
//
// - card: the cover, the title, the goal, the donation box, the lede and the story. on a phone the
//   cover, the title, the lede and the goal stand in one plane, then the box, then the story. wide,
//   the box stands in a column of its own beside the words, under the cover.
// - letter: the cover framed, the title, then a rail of the goal, the box and the tiers, then the
//   lede, the story, the photos and the questions. wide, the rail is a column beside the reading
//   column.
// - feature: the cover, the title, the lede, the goal, then the box, then the story, the tiers as
//   cards, a strip of photos, the questions folded, and About us. wide, the cover runs the page's
//   width with the title, lede and goal over it and the box over its right side.
// - the Donation page: the title, the program chooser, then the box; About us. wide, the box stands
//   beside the title and the chooser.
// - the Donation page at `/`, and its preview, handed its profile head (`DonateProfile` in
//   ./profile.ts): in place of its own layout, the card, the letter or the feature, picked from the
//   profile's content as a campaign's is ($lib/page/profile-shape.ts).
//   - card: the banner, the logo with the name and the EIN, About us, then the box, one column at
//     every width.
//   - letter: the banner framed, the logo beside the name and the EIN, then the box, About us, the
//     videos and the messages from donors; wide, the box stands alone in a rail beside the rest.
//   - feature: the cover, the logo, the name and the EIN, then the box, the videos, the messages
//     as cards and About us as the closing band; wide, the cover runs the page's width with the
//     words over its lower left and the box over its right side.
//   a heading saved for the page heads the box there: over the program chooser where donors choose
//   a program, over the card where they don't. the name is always drawn there, so the logo beside
//   it says nothing of its own, and a logo the site nav would let stand in for the name is drawn
//   whole at its own shape rather than in the square.
//
// where the page's form has a fiscal sponsor (`giftFaq`), "How your gift works" (./sections/gift-faq.tsx)
// is drawn in every layout: in the letter and the feature as a section straight after the
// questions, whether the page has questions of its own or not, and in the card, the Donation page
// and under the profile head, which have none, in a section of its own under the layout, ahead of a
// closing About us band. a form with no sponsor draws none.
//
// while Supporter fundraisers is on (`fundraiserEntry`), the entry card that starts one stands after
// the whole layout, on a campaign, the Donation page and under the profile head alike.
//
// every page closes on its share buttons, then the site footer (./site-footer.tsx). on a phone ./page.css stands
// the letter's and the feature's box straight after the cover and the title, the goal and the lede
// after it, so all of their box is on the first screen; the card's box begins on it, under the
// plane, and ./page.css's header sums what stands ahead of it. a campaign's source order keeps the
// box ahead of the story and everything after it, which ./page-view.dom.spec.tsx holds. under the
// profile head the letter and the feature stand the box straight after the name, and the card
// draws About us ahead of it.
// the box is drawn exactly once, and no ancestor of it clips or transforms it.
//
// the site nav (./site-nav.tsx) stands over every page, the Donation page under its profile head
// included. on the Donation page it draws the home link and no Donate link, since `/` is that
// page; the check is the page's `type` below, so the Donation page's draft preview, which is not at
// `/`, draws none either. a program's photo stands on its chooser option. every image arrives by
// stored image id, drawn from the deployment's own image route and never from an address a page
// carries.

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

export type PageViewProps = {
	readonly type: PageType;
	readonly page: Page;
	/** a campaign's name, which an empty heading draws; null on the Donation page. */
	readonly pageName: string | null;
	readonly org: PageOrg;
	/** the organisation's logo, atop the page and in place of a missing cover; null or absent where it has none. */
	readonly logo?: PageLogo | null | undefined;
	/** the colour the page is drawn in: the organisation's brand colour. */
	readonly look: PageLook;
	readonly sharing: PageSharing;
	/** a campaign's goal; null where it has none, and on the Donation page. */
	readonly goal: PageGoal | null;
	readonly money: PageMoney;
	/** the active programs the box would offer, in their order. */
	readonly programs: readonly PageProgram[];
	readonly programMode: ProgramMode;
	/** a program's photo on the chooser, as its stored image id, by the program's id. */
	readonly programPhotos?: Readonly<Record<string, string>> | undefined;
	/** the donation box, built by the route; `hideProgramSelect` is set where the chooser is drawn. */
	readonly donationBox: (options: { readonly hideProgramSelect: boolean }) => ReactNode;
	/**
	 * the "How your gift works" questions where the box's form has a fiscal sponsor (`giftFaq` in
	 * packages/form/src/terms.ts); null or absent where it has none, and nothing is drawn for them.
	 */
	readonly giftFaq?: GiftFaq | null | undefined;
	/** a pick on the program chooser: a program's id, or null for where it's needed most. */
	readonly onProgramPick?: (id: string | null) => void;
	readonly chosenProgramId?: string | null;
	/** the chooser takes no pick: the gift it would change has already been asked for. */
	readonly chooserLocked?: boolean;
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
	 * whether Supporter fundraisers is on (`supporterFundraisersEnabled`): draws the entry card after
	 * the whole layout, messages included. off or absent, nothing stands in its place.
	 */
	readonly fundraiserEntry?: boolean | undefined;
	/** drawn as the preview of a draft: a press reaches nothing outside `PREVIEW_LIVE`. */
	readonly preview?: boolean;
	/** the caller's placement of the page root. */
	readonly className?: string;
};

/** the prop every section wrapper carries: its area. */
const area = (name: string) => ({ 'data-area': name });

/**
 * "How your gift works" in a section of its own, a section's step under the layout before it, for
 * the layouts that never draw the page's questions: the card, the profile layouts and the Donation
 * page.
 */
function GiftFaqArea({ faq }: { readonly faq: GiftFaq | null | undefined }) {
	return faq === null || faq === undefined ? null : (
		<section className="page-in page-gift-area" {...area('gift-faq')}>
			<HowYourGiftWorks faq={faq} folded={false} />
		</section>
	);
}

export function PageView(props: PageViewProps) {
	const { page, look, org, preview = false, className } = props;
	usePreviewStill(preview);
	const shareHeading = useId();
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
				{props.fundraiserEntry === true ? (
					<div className="page-in page-fundraise-area" {...area('fundraise')}>
						<FundraiserEntryCard orgName={org.name} />
					</div>
				) : null}
			</main>
			<section className="page-end" aria-labelledby={shareHeading} {...area('share')}>
				<div className="page-in">
					<Share
						headingId={shareHeading}
						sharing={props.sharing}
						heading={props.type === 'campaign' ? 'Share this campaign' : 'Share this page'}
					/>
				</div>
			</section>
		</PageRoot>
	);
}

/**
 * the donation box, inert in the preview, where a click on it opens the settings it draws. a
 * `heading` stands over the card, outside the inert part, so the preview reads it.
 */
function Box({
	props,
	hideProgramSelect,
	heading
}: {
	props: PageViewProps;
	hideProgramSelect: boolean;
	heading?: string | undefined;
}) {
	return (
		<div className="page-box" {...area('box')}>
			<BoxHeading heading={heading} />
			<div inert={props.preview ?? false}>{props.donationBox({ hideProgramSelect })}</div>
		</div>
	);
}

/** a heading saved for the Donation page, over what the donor meets first under the profile head. */
function BoxHeading({ heading }: { heading: string | undefined }) {
	return heading === undefined ? null : <h2 className="page-profile-box-heading">{heading}</h2>;
}

/**
 * a title of more characters than this, counted as a reader sees them with its edges trimmed, is
 * drawn a step smaller below 60rem (`data-long`, ./page.css): on a phone the box stands under the
 * title, and the smaller title takes fewer lines. in the letter and the feature a title past about
 * 110 characters still pushes the box's foot below a 390 × 844 phone's first screen.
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
	const box = <Box props={props} hideProgramSelect={false} />;
	const storySection =
		story === null ? null : (
			<div {...area('story')}>
				<Story doc={story} />
			</div>
		);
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
				<Faq heading="Questions" items={faq} domId="page" folded={folded} />
			</section>
		);
	// "How your gift works" straight after the page's own questions, folded as they are.
	const giftFaqSection = (folded: boolean) =>
		props.giftFaq === null || props.giftFaq === undefined ? null : (
			<section className="page-section" {...area('gift-faq')}>
				<HowYourGiftWorks faq={props.giftFaq} folded={folded} />
			</section>
		);

	switch (shape.layout) {
		case 'card':
			return (
				<>
					<div className="page-in page-layout">
						{cover}
						<Heading props={props} />
						{goalBar}
						{box}
						{lede}
						{storySection}
					</div>
					<GiftFaqArea faq={props.giftFaq} />
				</>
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
					{photosSection('column')}
					{faqSection(false)}
					{giftFaqSection(false)}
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
						{tiersSection('cards')}
						{photosSection('strip')}
						{faqSection(true)}
						{giftFaqSection(true)}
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

/** whether the page draws the program chooser: the rule the loader sizes the form's reserve by. */
const offersChoice = (props: PageViewProps): boolean =>
	pageDrawsChooser(props.type, props.programMode, props.programs.length);

/**
 * the program chooser, which stands only where `offersChoice`. a `heading` stands over it, so a
 * reader moving by heading lands ahead of the chooser's question rather than past it.
 */
function Chooser({ props, heading }: { props: PageViewProps; heading?: string | undefined }) {
	return (
		<div {...area('chooser')}>
			<BoxHeading heading={heading} />
			<ProgramChooser
				programs={props.programs}
				chosen={props.chosenProgramId ?? null}
				onPick={props.onProgramPick}
				locked={props.chooserLocked ?? false}
				domId="page"
				photos={props.programPhotos}
			/>
		</div>
	);
}

function ProfileLayout(
	props: PageViewProps & { readonly profile: DonateProfile; readonly shape: ProfileShape }
) {
	const { profile, donorMessages } = props;
	const { layout, aboutUs } = props.shape;
	const choosing = offersChoice(props);
	const heading = props.page.heading.trim() === '' ? undefined : props.page.heading;
	const who = (
		<div className="page-profile-who" {...area('who')}>
			<div className="page-profile-id">
				<ProfileMark
					name={profile.name}
					logo={profile.logo}
					wide={profile.logo !== null && isWordmark(profile.logo)}
					letters={initials(profile.name)}
				/>
				<ProfileName name={profile.name} taxId={profile.taxId} long={isLong(profile.name)} />
			</div>
		</div>
	);
	const box = (
		<>
			{choosing ? <Chooser props={props} heading={heading} /> : null}
			<Box props={props} hideProgramSelect={choosing} heading={choosing ? undefined : heading} />
		</>
	);
	const rail = (
		<div className="page-profile-rail" {...area('rail')}>
			{box}
		</div>
	);
	const about = (
		<section {...area('about')}>
			<AboutUs mission={profile.mission} vision={profile.vision} />
		</section>
	);
	const messages = (shape: 'list' | 'cards') =>
		profile.messages.total > 0 && donorMessages !== undefined ? (
			<DonorMessages
				{...donorMessages}
				initial={profile.messages}
				locale={props.money.locale}
				shape={shape}
			/>
		) : null;
	const banner = profile.banner === null ? null : <ProfileBanner banner={profile.banner} />;

	switch (layout) {
		case 'card':
			return (
				<>
					<div className="page-in page-profile">
						{banner}
						{who}
						{aboutUs ? about : null}
						{box}
					</div>
					<GiftFaqArea faq={props.giftFaq} />
				</>
			);
		case 'letter':
			return (
				<>
					<div className="page-in page-profile">
						{banner}
						{who}
						{rail}
						{aboutUs ? about : null}
						<Videos videos={profile.videos} />
						{messages('list')}
					</div>
					<GiftFaqArea faq={props.giftFaq} />
				</>
			);
		case 'feature':
			return (
				<>
					<div className="page-profile">
						<ProfileCover banner={profile.banner} />
						{who}
						{rail}
						<Videos videos={profile.videos} />
						{messages('cards')}
					</div>
					<GiftFaqArea faq={props.giftFaq} />
					{aboutUs ? (
						<section className="page-about-area" {...area('about')}>
							<div className="page-in">
								<AboutUs mission={profile.mission} vision={profile.vision} />
							</div>
						</section>
					) : null}
				</>
			);
	}
}

function DonationLayout(props: PageViewProps) {
	const choosing = offersChoice(props);
	const { mission, vision } = props.org;
	return (
		<>
			<div className="page-in page-layout">
				<Heading props={props} />
				{choosing ? <Chooser props={props} /> : null}
				<Box props={props} hideProgramSelect={choosing} />
			</div>
			<GiftFaqArea faq={props.giftFaq} />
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
	}: Pick<PageViewProps, 'type' | 'pageName'> & { readonly org: Pick<PageOrg, 'name'> }
) {
	if (heading.trim() !== '') return heading;
	if (type === 'campaign' && pageName !== null) return pageName;
	return `Donate to ${org.name}`;
}

/** every element a keyboard can stop on, the ones inside the inert donation box aside. */
const TAB_STOPS =
	'a[href], area[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable]';

/**
 * the one part of the preview a press still reaches: messages from donors, whose Show more is a read
 * of what `/` shows (../../routes/preview.$pageId.tsx), not an act on the draft.
 */
const PREVIEW_LIVE = `[data-area='${MESSAGES_AREA}']`;

/**
 * in the preview a press reaches nothing outside `PREVIEW_LIVE`: the preview is a picture of the
 * draft, so a link, a share or a pick in it is not followed, and no handler of a section's hears it.
 * nothing else in it takes a tab stop either — the donation box is inert, and every other stop is
 * taken out of the order, a stop a later render adds as well.
 *
 * the stops are taken out by `tabindex` rather than by `inert` on everything but the messages, which
 * would also take the preview out of the accessibility tree, and the preview is there to be read.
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
