import { giftCurrency } from '@better-giving/form/currency';
import type { FormConfig } from '@better-giving/form/v1';
import { data } from 'react-router';
import type {
	OrgInfo,
	PageGoal,
	PageMoney,
	PageOrg,
	PageSharing
} from '../../donate/sections/types';
import type { DonorMessages } from '../../donate/messages';
import type { SiteFooterInfo } from '../../donate/site-footer';
import { type DonateProfile, donateProfile } from '../../donate/profile';
import { type PageLogo, type PageLook, titleHeading } from '../../donate/page-view';
import type { ProgramPageOrg } from '../../donate/program-page';
import type { Page } from '../../page/catalog';
import { pageDrawsChooser } from '../../page/chooser';
import type { PageType } from '../../page/keys';
import type { FundraiserOrg } from '../../supporter/public/types';
import type { Db } from '../db/client';
import type { OrgProfile, Page as PageRow } from '../db/schema';
import { cachedCadences } from '../forms/cadence-cache';
import { cachedCoins } from '../forms/coin-cache';
import type { FormRecord } from '../forms/form-input';
import { readPublishedConfig, renderableConfig, withAmountLabels } from '../forms/published-config';
import { cachedRails } from '../forms/rail-cache';
import { readOrgProfile, readOrgProfileLogo, supporterFundraisersEnabled } from '../org/queries';
import { present } from '../org/receipt-fields';
import { createPaymentProviders } from '../payments/factory';
import { readActiveProgramPhotos } from '../programs/queries';
import { readDocument } from './document';
import { readDonationPage } from './donation-page';
import { pageGoal } from './goal';
import { type MessageCursor, readShownMessages } from './messages';
import { type GiftFormReserve, giftFormReserve } from './reserve';

// everything a donor page draws beyond its own stored document, read for one page: the donation
// page at `/`, a campaign at its address, and either one in the editor's preview. a supporter's
// fundraiser has no document, and `loadFundraiserFrame` reads what its page draws beside its row.
//
// the gift form's configuration is the owned settings row's served config, read exactly as
// ../../../routes/api.v1.forms.$id.config.ts reads it, so the page and the embed refuse on the same
// ladder: an account approved for no rail refuses here for the same reason the endpoint does. the
// preview reads that row as publishing the draft would leave it (`asPublished` below), with the
// draft's amount labels. the gift itself goes through `/api/v1/forms/:id/donations` like any
// form's, same-origin, and this deployment's own origin is accepted off that request
// (`corsHeaders` in ../api/cors.ts, `acceptableHostnames` in ../donations/quote.ts) — a donor page
// is on no form's `allowed_origins`, so removing a site never takes one down.
//
// the box opens where the drawn document's switches say — the published one for a donor, the draft
// in the preview — so a switch saved in the editor reaches donors at Publish, with the rest of the
// document. whether monthly is offered at all stays the served config's: "Open on monthly" on a
// deployment offering none opens as today.
//
// the stored document is read under ./document.ts's policy. one that is missing, or that the rule
// now refuses, draws the plain page — the donation box alone — so a page broken by a narrowed rule
// still takes gifts while somebody repairs it.
//
// a page draws its own share message, its title where it holds none, and so moves it only at
// Publish with the rest of its document. its only colour is the organisation's brand colour.
//
// the organisation's mission, vision and banner are the Donation page's document's: `/` draws the
// document it is handed, and a campaign the mission and vision of the Donation page's published one,
// its own preview included. the brand colour, social links and logo are the organisation profile's,
// read live on every draw, so a save in the console reaches every page at once, the preview included.
// so are the programs' photos, handed beside the served config for the programs its chooser offers
// and never on its `v1` options, and so is a campaign's raised figure (./goal.ts), a sum over the
// books that is never cached. the Donation page alone is handed its profile head beside the view
// (`DonateProfile` in ../../donate/profile.ts) from those same reads, with its donors' newest
// messages (`readShownMessages` in ./messages.ts), likewise never cached; its preview lists the
// messages `/` lists, gated on the published page (`readDonationPageMessages`). the only
// raised figure a page is handed is its own campaign's, for its goal bar.

/** a page as its loader holds it: its row's facts, the document to draw, and its public address. */
export type PageSource = {
	readonly id: string;
	readonly type: PageType;
	/** the settings row the page owns, whose served config the card takes the gift against. */
	readonly formId: string;
	/** a campaign's name on the dashboard, drawn where the document holds none; null on the donation page. */
	readonly name: string | null;
	/** the stored document's text — `published` for a donor, the draft for the preview. */
	readonly document: string | null;
	/** the path the page is public at, `/` or a campaign's, which the share buttons send. */
	readonly address: string;
};

/** where a page opens its gift: only the flags its switches turn on. */
export type PageOpening = { readonly monthly?: true; readonly dedication?: true };

/** what a donor page's chrome and the gift form it mounts are handed, every field serializable. */
export type PageViewData = {
	readonly type: PageType;
	/** the drawn document: the published one for a donor, the draft in the preview. */
	readonly page: Page;
	/** a campaign's name, which an empty heading draws; null on the Donation page. */
	readonly pageName: string | null;
	readonly org: PageOrg;
	readonly logo: PageLogo | null;
	readonly look: PageLook;
	readonly sharing: PageSharing;
	/** a campaign's goal; null where it has none, and on the Donation page. */
	readonly goal: PageGoal | null;
	readonly money: PageMoney;
	/** a chooser program's photo, as its stored image id, by the program's id. */
	readonly programPhotos: Readonly<Record<string, string>>;
	/**
	 * the owned row's served config: its `formId` is the form the page mounts, its `program` what the
	 * chooser offers, and in the preview it is the config the form is handed in place of its own read.
	 */
	readonly config: FormConfig;
	/** the height the page holds for the gift form until it mounts (./reserve.ts). */
	readonly reserve: GiftFormReserve;
	/** absent where neither switch is on. */
	readonly opening?: PageOpening;
	readonly preview: boolean;
	/** set by `withFundraiserEntry`: whether the entry card that starts a fundraiser is drawn. */
	readonly fundraiserEntry?: boolean;
};

export type LoadedPage =
	| {
			readonly kind: 'page';
			readonly view: PageViewData;
			/** the Donation page's profile head; null for a campaign. */
			readonly profile: DonateProfile | null;
	  }
	/** the stored document is missing or fails the rule: the card alone, in the page's look. */
	| {
			readonly kind: 'plain';
			readonly config: FormConfig;
			readonly reserve: GiftFormReserve;
			readonly look: PageLook;
	  }
	/** the served config refuses the owned row: no card can be drawn. */
	| { readonly kind: 'refused' };

export async function loadPageView(
	db: Db,
	env: unknown,
	source: PageSource,
	request: Request,
	{
		now,
		preview
	}: {
		/** the request's one clock, which the loader read the page's state against too. */
		readonly now: number;
		/**
		 * set for the editor's preview of `source.document`, the draft: the page's published
		 * document, which the Donation page's donors' messages are listed against as `/` lists
		 * them.
		 */
		readonly preview?: { readonly published: string | null };
	}
): Promise<LoadedPage> {
	const origin = new URL(request.url).origin;
	const parsed = readDocument(source, preview ? 'draft' : 'published', source.document);
	const [served, profile, logo, photos] = await Promise.all([
		readServedConfig(
			db,
			env,
			source.formId,
			origin,
			preview
				? {
						now,
						drafted: (form) => asPublished(form, parsed.ok ? parsed.page.settings : undefined)
					}
				: { now }
		),
		readOrgProfile(db),
		readOrgProfileLogo(db),
		readActiveProgramPhotos(db)
	]);
	const result = renderableConfig(served);
	// the served config alone reaches the page: `result.form` carries `allowed_origins`, the sites
	// this organisation's forms may be used on, which a document served to anyone is no place for.
	if (!result.ok) return { kind: 'refused' };
	// the served config carries the published page's captions; the preview's are the draft's.
	const config = preview
		? withAmountLabels(result.config, parsed.ok ? parsed.page.amountLabels : undefined)
		: result.config;

	const brandColour = profile?.brandColour ?? null;
	if (!parsed.ok) {
		return {
			kind: 'plain',
			config,
			// the plain page opens nothing (../../donate/plain-page.tsx)
			reserve: giftFormReserve(config, { programOnPage: false, openTribute: false }),
			look: { brandColour }
		};
	}
	const { page } = parsed;
	const isDonationPage = source.type === 'donation_page';
	// the name the document was drafted with, so a rename reaches donors at Publish.
	const pageName = page.name ?? source.name;
	const orgName = config.orgLegalName;
	const money = { locale: config.locale, currency: giftCurrency(config).code };
	// handed to the page, which mounts `open-tribute` off it (../../donate/page-with-card.tsx), and
	// read for the reserve below, so the box holds the dedication open exactly where it opens.
	const opens = openingOf(page.switches);
	const [goal, statements, messages] = await Promise.all([
		pageGoal(db, source.formId, page, config.locale),
		isDonationPage ? page : readPublishedStatements(db),
		!isDonationPage
			? null
			: preview === undefined
				? // the donation page's own read (routes/_index.tsx), past both of its gates on its messages.
					readShownMessages(db, null)
				: readDonationPageMessages(
						db,
						env,
						{ ...source, published: preview.published },
						request,
						{ now },
						null
					)
	]);
	const org = {
		name: orgName,
		mission: statements.mission ?? null,
		vision: statements.vision ?? null,
		info: orgInfo(config, profile)
	};

	return {
		kind: 'page',
		view: {
			type: source.type,
			page,
			pageName,
			org,
			logo,
			programPhotos: chooserPhotos(config, photos),
			look: { brandColour },
			sharing: {
				message:
					page.shareMessage ??
					titleHeading(page.heading, {
						type: source.type,
						pageName,
						org: { name: orgName }
					}),
				url: `${origin}${source.address}`
			},
			goal,
			money,
			config,
			reserve: giftFormReserve(config, {
				programOnPage: pageDrawsChooser(
					source.type,
					config.program?.mode ?? 'none',
					config.program?.mode === 'choice' ? config.program.options.length : 0
				),
				openTribute: opens.opening?.dedication === true
			}),
			preview: preview !== undefined,
			...opens
		},
		profile:
			messages === null
				? null
				: donateProfile({
						org,
						logo,
						bannerImageId: page.bannerImageId ?? null,
						messages,
						videos: page.videos
					})
	};
}

/**
 * the mission and vision `/` draws, for a campaign's About us: none where no Donation page has been
 * made, or where its published document fails the read rule.
 */
async function readPublishedStatements(db: Db): Promise<Pick<Page, 'mission' | 'vision'>> {
	const row = await readDonationPage(db);
	if (row === null) return {};
	const live = readDocument(row, 'published', row.published);
	return live.ok ? live.page : {};
}

const NOTHING_LISTED: DonorMessages = { messages: [], total: 0, next: null };

/**
 * the Donation page's donors' messages after `after`, or its newest six, as `/` lists them: none
 * where `/` draws none. Show more (routes/donate_.messages.ts) and the preview's first six read
 * here, so the preview lists, and pages through, only what `/` does.
 */
export async function readDonationPageMessages(
	db: Db,
	env: unknown,
	row: Pick<PageRow, 'id' | 'type' | 'formId' | 'published'>,
	request: Request,
	{ now }: { readonly now: number },
	after: MessageCursor | null
): Promise<DonorMessages> {
	return (await donationPageDrawsMessages(db, env, row, request, { now }))
		? readShownMessages(db, after)
		: NOTHING_LISTED;
}

/**
 * a drawn page with the card that starts a supporter's fundraiser while the organisation takes them
 * (`supporterFundraisersEnabled` in ../org/queries.ts): the Donation page, a campaign and the
 * preview of either. the plain page draws the donation box alone, and no card.
 */
export async function withFundraiserEntry(
	db: Db,
	loaded: Exclude<LoadedPage, { kind: 'refused' }>
): Promise<Exclude<LoadedPage, { kind: 'refused' }>> {
	if (loaded.kind !== 'page') return loaded;
	return {
		...loaded,
		view: { ...loaded.view, fundraiserEntry: await supporterFundraisersEnabled(db) }
	};
}

/**
 * whether the Donation page as a donor sees it draws its donors' messages: `loadPageView`'s two
 * gates before it reads them, a served config the card can draw and a published document the rule
 * reads, both off the row as it stands and never off a draft.
 */
async function donationPageDrawsMessages(
	db: Db,
	env: unknown,
	row: Pick<PageRow, 'id' | 'type' | 'formId' | 'published'>,
	request: Request,
	{ now }: { readonly now: number }
): Promise<boolean> {
	if (!readDocument(row, 'published', row.published).ok) return false;
	return pageTakesGifts(db, env, row.formId, request, { now });
}

/**
 * whether the published page on the settings row `formId` is drawn rather than refused: the served
 * config gate `loadPageView` applies off the row as it stands, with none of the page's other reads.
 */
export async function pageTakesGifts(
	db: Db,
	env: unknown,
	formId: string,
	request: Request,
	{ now }: { readonly now: number }
): Promise<boolean> {
	const origin = new URL(request.url).origin;
	return renderableConfig(await readServedConfig(db, env, formId, origin, { now })).ok;
}

/** what a supporter's live fundraiser draws beyond its own row: the card's config and who it is for. */
export type FundraiserFrame = {
	readonly config: FormConfig;
	/** the height the page holds for the gift form until it mounts (./reserve.ts). */
	readonly reserve: GiftFormReserve;
	readonly org: FundraiserOrg;
	readonly look: PageLook;
	readonly money: PageMoney;
	readonly contact: Pick<OrgInfo, 'addressLines' | 'email' | 'socialLinks'>;
};

/**
 * the frame of the fundraiser whose settings row is `formId`, read as `loadPageView` reads a page's:
 * the served config by the same ladder, and the organisation's profile live. null where the served
 * config refuses the row, which draws the same notice a refused page does.
 */
export async function loadFundraiserFrame(
	db: Db,
	env: unknown,
	formId: string,
	request: Request,
	{ now }: { readonly now: number }
): Promise<FundraiserFrame | null> {
	const origin = new URL(request.url).origin;
	const [served, profile, logo] = await Promise.all([
		readServedConfig(db, env, formId, origin, { now }),
		readOrgProfile(db),
		readOrgProfileLogo(db)
	]);
	const result = renderableConfig(served);
	if (!result.ok) return null;
	const { config } = result;
	return {
		config,
		// a fundraiser has no switches, and its page opens nothing
		reserve: giftFormReserve(config, { programOnPage: false, openTribute: false }),
		org: { name: config.orgLegalName, taxId: config.ein, logo },
		look: { brandColour: profile?.brandColour ?? null },
		money: { locale: config.locale, currency: giftCurrency(config).code },
		contact: donorContact(profile)
	};
}

/** what a program's page draws beyond the program: the card's config and who runs the program. */
export type ProgramFrame = {
	/** the Donation page's served config with no `program`, so the card draws no Program row. */
	readonly config: FormConfig;
	/** the height the page holds for the gift form until it mounts (./reserve.ts). */
	readonly reserve: GiftFormReserve;
	readonly org: ProgramPageOrg;
	readonly logo: PageLogo | null;
	readonly look: PageLook;
};

/**
 * the frame of a program's page, whose card takes the gift against the Donation page's settings row
 * `formId`: the served config by `loadPageView`'s ladder, less the row's own program, since the page
 * credits its program through `pageProgramId` (`mintQuote` in ../donations/quote.ts) and the row is
 * left as it is. null where the served config refuses the row, which draws the refused page's notice.
 */
export async function loadProgramFrame(
	db: Db,
	env: unknown,
	formId: string,
	request: Request,
	{ now }: { readonly now: number }
): Promise<ProgramFrame | null> {
	const origin = new URL(request.url).origin;
	const [served, profile, logo] = await Promise.all([
		readServedConfig(db, env, formId, origin, { now }),
		readOrgProfile(db),
		readOrgProfileLogo(db)
	]);
	const result = renderableConfig(served);
	if (!result.ok) return null;
	const { program: _ownProgram, ...config } = result.config;
	return {
		config,
		// the page credits its own program, so the form draws no select, and opens nothing
		reserve: giftFormReserve(config, { programOnPage: true, openTribute: false }),
		org: { name: config.orgLegalName, info: orgInfo(config, profile) },
		logo,
		look: { brandColour: profile?.brandColour ?? null }
	};
}

/** a stored form's served config, read as ../../../routes/api.v1.forms.$id.config.ts reads it. */
export function readServedConfig(
	db: Db,
	env: unknown,
	formId: string,
	origin: string,
	options: Parameters<typeof readPublishedConfig>[6]
) {
	const processors = createPaymentProviders(env);
	return readPublishedConfig(
		db,
		formId,
		env,
		() => cachedCadences(processors, origin),
		() => cachedRails(processors, origin),
		() => cachedCoins(processors, origin),
		options
	);
}

/** where the page's switches open the box: only the flags that are on, and nothing when neither is. */
function openingOf({ openOnMonthly, dedicationOn }: Page['switches']): {
	opening?: PageOpening;
} {
	if (!openOnMonthly && !dedicationOn) return {};
	return {
		opening: {
			...(openOnMonthly ? { monthly: true } : {}),
			...(dedicationOn ? { dedication: true } : {})
		}
	};
}

/**
 * the owned settings row as publishing the draft would leave it: the draft's donation settings
 * where it holds them, and live — a campaign's row stays a draft until its first Publish, and the
 * preview draws the box that Publish would put in front of donors. a retired row stays retired. the
 * fund and the sites stay the row's, since the box draws neither.
 */
export function asPublished(form: FormRecord, settings: Page['settings']): FormRecord {
	const status = form.status === 'draft' ? 'live' : form.status;
	if (settings === undefined) return { ...form, status };
	const { minMinor, maxMinor, currency, programMode, programId, suggestedAmounts } = settings;
	const { benefitDescription, benefitValueMinor } = settings;
	return {
		...form,
		status,
		minMinor,
		maxMinor,
		currency,
		programMode,
		programId,
		suggestedAmounts,
		benefitDescription,
		benefitValueMinor
	};
}

/** the photos of the programs the served config offers on its chooser, by program id. */
function chooserPhotos(
	config: FormConfig,
	photos: ReadonlyMap<string, string>
): Record<string, string> {
	const offered = config.program?.mode === 'choice' ? config.program.options : [];
	return Object.fromEntries(
		offered.flatMap(({ id }) => {
			const photo = photos.get(id);
			return photo === undefined ? [] : [[id, photo]];
		})
	);
}

/**
 * the identity and the social links the site footer states. the EIN is the served config's,
 * which the ladder has already refused without. `org_profile` holds no email, so none is drawn.
 */
function orgInfo(config: FormConfig, profile: OrgProfile | null): OrgInfo {
	return { legalName: config.orgLegalName, ein: config.ein, ...donorContact(profile) };
}

/**
 * the site footer of an ended page, which serves no config: the legal name and EIN off the profile,
 * the columns the served config copies them from (`readPublishedConfig` in
 * ../forms/published-config.ts), so it states what the page stated while live.
 */
export function endedFooter(profile: OrgProfile | null): SiteFooterInfo {
	return {
		legalName: profile?.legalName ?? null,
		ein: profile?.taxId ?? null,
		...donorContact(profile)
	};
}

/** the ways to reach the organisation a donor page's footer states, off its profile alone. */
export function donorContact(
	profile: OrgProfile | null
): Pick<OrgInfo, 'addressLines' | 'email' | 'socialLinks'> {
	return {
		addressLines: profile === null ? [] : addressLines(profile),
		email: null,
		socialLinks: profile?.socialLinks ?? []
	};
}

/** the postal address a line each — street, second line, "City, Region Postcode", country. */
function addressLines(profile: OrgProfile): string[] {
	const regionLine = [profile.region, profile.postalCode].filter(present).join(' ');
	const cityLine = [profile.city, regionLine].filter(present).join(', ');
	return [profile.addressLine1, profile.addressLine2, cityLine, profile.country].filter(present);
}

/**
 * the answer where the served config refuses: one sentence for a donor, whichever refusal it was.
 *
 * a donor cannot act on which of the six refusals `readPublishedConfig` reached, so the page states
 * none of them; the statuses belong to the endpoint an integrator reads
 * (../../../routes/api.v1.forms.$id.config.ts). `no-store` because the amounts are in a donor page's
 * document, and a cached refusal would outlive the fix.
 */
export function refusedPage() {
	return data({ kind: 'refused' } as const, {
		status: 404,
		headers: { 'cache-control': 'no-store' }
	});
}
