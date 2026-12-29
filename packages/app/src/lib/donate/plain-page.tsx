import registryButton from '@better-giving/form/registry/styles/button-css.css?url';
import registryField from '@better-giving/form/registry/styles/field-css.css?url';
import formLayout from '@better-giving/form/styles/layout.css?url';
import formMotion from '@better-giving/form/styles/motion.css?url';
import formParts from '@better-giving/form/styles/parts.css?url';
import formTokens from '@better-giving/form/styles/tokens.css?url';
import registryAvatar from '@better-giving/operator/registry/styles/avatar-css.css?url';
import registryIconButton from '@better-giving/operator/registry/styles/bare-icon-button-css.css?url';
import registryCard from '@better-giving/operator/registry/styles/card-css.css?url';
import registryDialog from '@better-giving/operator/registry/styles/dialog-css.css?url';
import registryImage from '@better-giving/operator/registry/styles/image-css.css?url';
import registryLead from '@better-giving/operator/registry/styles/lead-css.css?url';
import registryLinkCard from '@better-giving/operator/registry/styles/link-card-css.css?url';
import registryPhotoLink from '@better-giving/operator/registry/styles/photo-link-css.css?url';
import registryProgress from '@better-giving/operator/registry/styles/progress-css.css?url';
import registrySiteFooter from '@better-giving/operator/registry/styles/site-footer-css.css?url';
import registrySiteNav from '@better-giving/operator/registry/styles/site-nav-css.css?url';
import registrySpinner from '@better-giving/operator/registry/styles/spinner-css.css?url';
import registryTextButton from '@better-giving/operator/registry/styles/text-button-css.css?url';
import registryTooltip from '@better-giving/operator/registry/styles/tooltip-css.css?url';
import hostedFaces from '@better-giving/operator/styles/fonts.css?url';
import titleBold from '@better-giving/operator/styles/fonts/RedHatDisplay-Bold.woff2?url';
import titleSemiBold from '@better-giving/operator/styles/fonts/RedHatDisplay-SemiBold.woff2?url';
import { part } from '@better-giving/form/parts';
import type { FormConfig } from '@better-giving/form/v1';
import type { ReactNode } from 'react';
import type { GiftFormReserve } from '../server/pages/reserve';
import * as copy from './copy';
import { DonateForm } from './donate-form';
import pageChrome from './page.css?url';
import { PageRoot } from './page-root';
import type { PageLogo, PageLook } from './page-view';
import type { FormPrefill } from './prefill';
import { SiteFooter, type SiteFooterInfo } from './site-footer';
import { MAIN_ID, SiteNav, type SiteNavAccount } from './site-nav';

// what every donor page route shares beyond the renderer: its stylesheets, and the plain page drawn
// where the stored page cannot be — the donation box alone, the notice where there is no box, and
// an ended campaign's screen.

/**
 * the weight of red hat display a donor page's title is set at: a campaign's `.page-title` at the
 * form's `--_w-bold`, every other title at ./page.css's `--page-w-display`.
 * ../../routes/donor-page-links.spec.ts holds each route's to its title's rule.
 */
export type TitleWeight = 600 | 700;

const TITLE_FACES: Readonly<Record<TitleWeight, string>> = { 600: titleSemiBold, 700: titleBold };

/**
 * the form's sheets the page's chrome reads, the self-hosted faces, the registry's eyebrow and the
 * page's own sheet, in that order, for a donor page's `links`.
 *
 * the gift form is the `<bg-donate-form>` element (./donate-form.tsx), which adopts every sheet it
 * draws with into its own shadow root, so none is linked here for it. what is linked is what the
 * page around it reads: the form's tokens, which ./page.css is dressed from; the registry's button,
 * which the site nav, the sections' presses and the closed program's way on wear; its busy ring,
 * which the videos and the messages from donors wear; and the form's parts, layout and motion,
 * whose element rules the page takes too — layout.css's `box-sizing` and control resets, `.vh`,
 * `[hidden]`, `.status` and `.alert`, parts.css's `.ds-btn` alignment, and both sheets'
 * `[part~='action']`, which an ended campaign's way on wears (`EndedCampaignPage` below).
 * `controls` is a page's further registry controls, linked in the controls' place ahead of the
 * form's parts, which restyle them (`FIELD_SHEETS`).
 *
 * they stand in the order `sheetsFor` in packages/form/src/element.ts adopts them, which is cascade
 * order for the equal-specificity rules they are almost entirely made of. the busy ring is the
 * operator package's copy of spinner-css, the same file as the form's, because the form's `exports`
 * map does not name it. the faces sit after them and before the page, and their place orders
 * nothing: the sheet (packages/operator/src/styles/fonts.css) registers the files and re-points the
 * registry's three `--font-*` roles, which the form's token sheet declares unlayered, from inside a
 * layer with `!important`, which outranks them wherever it is linked. ./page.css reads those roles.
 * none of them is hoisted with a `precedence`: a donor page's whole document is these, so there is
 * nothing for a precedence to order them against. the registry's lead-css comes just before
 * ./page.css, which its usage note asks of a class worn beside `ds-eyebrow`. `registry` is a page's
 * own further registry sheets, linked after the eyebrow and before ./page.css for the same reason.
 * the embed links none of these.
 *
 * ahead of them all, where the page names its `title` weight, the red hat display file its title is
 * set in, asked for as the font it is (`crossorigin`, which a font fetch always is, so the sheet's
 * own request reuses it): left to the sheet, the file is requested only once the sheet is read and
 * the title laid out, and a title drawn meanwhile in its stand-in
 * (packages/operator/src/styles/fonts.css) can wrap where red hat does not and move everything below
 * it, the gift form included, when the face lands. only the one weight the title uses is asked for;
 * a preload of another fetches a file nothing draws. the build hashes each file once, so this and
 * the sheet's `url()` name one asset.
 */
export function donorPageLinks(
	registry: readonly string[] = [],
	controls: readonly string[] = [],
	title?: TitleWeight
) {
	const face =
		title === undefined
			? []
			: [
					{
						rel: 'preload' as const,
						href: TITLE_FACES[title],
						as: 'font' as const,
						type: 'font/woff2',
						crossOrigin: 'anonymous' as const
					}
				];
	return [
		...face,
		...[
			formTokens,
			registryButton,
			...controls,
			registrySpinner,
			formParts,
			formLayout,
			formMotion,
			hostedFaces,
			registryLead,
			...registry,
			pageChrome
		].map((href) => ({
			rel: 'stylesheet' as const,
			href
		}))
	];
}

/**
 * the registry's text box, for `donorPageLinks`' `controls` on a page that draws one: the gift
 * page's employer box, the supporter screens' fields and the share dialog's address. the form's
 * parts.css restyles `.ds-field-input`, so it is linked ahead of that sheet.
 */
export const FIELD_SHEETS: readonly string[] = [registryField];

/**
 * the registry's site nav and compact site footer, for `donorPageLinks` on a page that draws them
 * (./site-nav.tsx, ./site-footer.tsx). both read the registry's button sheet, which every donor
 * page links already, for the nav's menu button.
 */
export const SITE_CHROME_SHEETS: readonly string[] = [
	registrySiteNav,
	registrySiteFooter,
	registryAvatar,
	registryTextButton
];

/**
 * the registry's sheets behind the nav's share button and its dialog (./sections/share.tsx), for
 * `donorPageLinks` on a page that draws one, beside `FIELD_SHEETS` for the dialog's address.
 */
export const SHARE_SHEETS: readonly string[] = [
	registryIconButton,
	registryTooltip,
	registryDialog
];

/**
 * `SITE_CHROME_SHEETS`, `SHARE_SHEETS` and the registry's progress-css, for a page the stored-page
 * renderer draws and for a program's page: the goal bar both draw (./sections/goal-bar.tsx) wears
 * `ds-progress`.
 */
export const STORED_PAGE_SHEETS: readonly string[] = [
	...SITE_CHROME_SHEETS,
	...SHARE_SHEETS,
	registryProgress
];

/**
 * the registry's sheets behind the ways to help (./sections/ways-to-help.tsx), for `donorPageLinks`
 * on a page that draws them: its photo links and the frame each photo stands in, and its link cards
 * and the card they are.
 */
export const WAYS_SHEETS: readonly string[] = [
	registryImage,
	registryPhotoLink,
	registryCard,
	registryLinkCard
];

/** the registry's default accent, for a page with no brand colour to read. */
export const FORM_LOOK: PageLook = { brandColour: null };

/** a page root in one plain column holding `children`, with the site footer under it where given. */
export function PlainPage({
	look,
	footer,
	children
}: {
	readonly look: PageLook;
	/** the site footer under the column, for a page that draws one; none leaves the page bare. */
	readonly footer?: ReactNode;
	readonly children: ReactNode;
}) {
	return (
		<PageRoot brandColour={look.brandColour} layout="plain" footer={footer}>
			<main className="stage">{children}</main>
		</PageRoot>
	);
}

/**
 * a page whose stored document is missing or fails the read rule: its gift form with none of the
 * page's content, in the organisation's brand colour, so a gift can still be made while the page is
 * repaired, and the site footer under it where given.
 */
export function PlainDonationPage({
	config,
	reserve,
	look,
	footer,
	prefill,
	preview = false
}: {
	readonly config: FormConfig;
	/** the height the page holds for the form until it mounts, reckoned by the loader. */
	readonly reserve: GiftFormReserve;
	readonly look: PageLook;
	/** the site footer under the box, as `PlainPage` draws it; none leaves the page bare. */
	readonly footer?: ReactNode;
	/** validated query-param prefill handed to the gift form. */
	readonly prefill?: FormPrefill | undefined;
	/** the staff preview: the form is handed `config` in place of its own read. */
	readonly preview?: boolean;
}) {
	return (
		<PlainPage look={look} footer={footer}>
			<DonateForm config={config} reserve={reserve} prefill={prefill} preview={preview} />
		</PlainPage>
	);
}

/**
 * an ended campaign's address, and an ended supporter fundraiser's: the site nav, its Donate
 * leading to `/`, then the campaign's name, that it has ended, what the caller
 * states under that, and the way on to `/` — at the page's reading measure, in the campaign's own
 * published look (`donorLook` in $lib/server/pages/view.ts), with no donation box — and the
 * compact site footer under it. a deployment with no organisation name yet draws no home link in
 * the nav, logo or not.
 */
export function EndedCampaignPage({
	name,
	orgName,
	logo,
	look,
	footer,
	account,
	children
}: {
	readonly name: string;
	readonly orgName: string | null;
	/** the organisation's logo, in the site nav; null or absent where it has none. */
	readonly logo?: PageLogo | null | undefined;
	readonly look: PageLook;
	/** what the site footer states. */
	readonly footer: SiteFooterInfo;
	readonly account?: SiteNavAccount | null | undefined;
	/** what the page states under the thanks and over the way on: an ended fundraiser's total. */
	readonly children?: ReactNode;
}) {
	return (
		<PageRoot
			brandColour={look.brandColour}
			layout="plain"
			header={<SiteNav name={orgName} logo={logo ?? null} current={false} account={account} />}
			footer={<SiteFooter info={footer} />}
		>
			<main className="stage ended" id={MAIN_ID} tabIndex={-1}>
				<h1>{copy.campaignEnded(name)}</h1>
				<p>{copy.CAMPAIGN_ENDED_THANKS}</p>
				{children}
				<a part={part('action')} href="/">
					{copy.donateTo(orgName)}
				</a>
			</main>
		</PageRoot>
	);
}
