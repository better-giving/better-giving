import { giftCurrency } from '@better-giving/form/currency';
import type { FormConfig } from '@better-giving/form/v1';
import { data, href } from 'react-router';
import type {
	OrgInfo,
	PageGoal,
	PageMoney,
	PageOrg,
	PageSharing,
	WayToHelp
} from '../../donate/sections/types';
import { FORM_CURRENCY } from '../../forms/amounts';
import type { DonorMessages } from '../../donate/messages';
import { type FormPrefill, readFormPrefill } from '../../donate/prefill';
import type { SiteFooterInfo } from '../../donate/site-footer';
import { type DonateProfile, donateProfile } from '../../donate/profile';
import { type PageLogo, type PageLook, titleHeading } from '../../donate/page-view';
import type { ProgramPageOrg } from '../../donate/program-page';
import type { Page } from '../../page/catalog';
import { dayWords, endDayOf } from '../../page/end-date';
import { imageSrc } from '../../page/image-src';
import type { PageType } from '../../page/keys';
import type { FundraiserOrg } from '../../supporter/public/types';
import type { Db } from '../db/client';
import type { OrgProfile, Page as PageRow } from '../db/schema';
import { cachedCadences } from '../forms/cadence-cache';
import { cachedCoins } from '../forms/coin-cache';
import { readPublishedConfig, renderableConfig, SERVED_LOCALE } from '../forms/published-config';
import { readFormCurrency } from '../forms/queries';
import { cachedRails } from '../forms/rail-cache';
import { readOrgProfile, readOrgProfileLogo, supporterFundraisersEnabled } from '../org/queries';
import { present } from '../org/receipt-fields';
import { createPaymentProviders } from '../payments/factory';
import { readListedPrograms } from '../programs/queries';
import { readRunningCampaigns } from './campaign';
import { readContent } from './document';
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
// preview reads a row not live yet as if it were. the gift itself goes through
// `/api/v1/forms/:id/donations` like any form's, same-origin, and this deployment's own origin is
// accepted off that request (`corsHeaders` in ../api/cors.ts, `acceptableHostnames` in
// ../donations/quote.ts) — a donor page is on no form's `allowed_origins`, so removing a site never
// takes one down.
//
// the stored document is read under ./document.ts's policy. one the rule now refuses draws the
// plain page — the donation box alone — so a page broken by a narrowed rule still takes gifts while
// somebody repairs it.
//
// a page draws its own share message, its title where it holds none. its only colour is the
// organisation's brand colour.
//
// the organisation's mission, vision and banner are the Donation page's document's: `/` draws the
// document it is handed, and a campaign the mission and vision of the Donation page's. the brand
// colour, website, social links and logo are the organisation profile's, read live on every draw,
// so a save in the console reaches every page at once, the preview included. so is a campaign's
// raised figure (./goal.ts), a sum over the books that is never cached. the Donation page alone is
// handed its profile head beside the view (`DonateProfile` in ../../donate/profile.ts) from those
// same reads, with its donors' newest messages (`readShownMessages` in ./messages.ts) and the ways
// to help (`readWaysToHelp` below), likewise never cached.
// the only raised figure a page is handed is its own campaign's, for its goal bar.

/** a page as its loader holds it: its row's facts, its stored document, and its public address. */
export type PageSource = {
	readonly id: string;
	readonly type: PageType;
	/** the settings row the page owns, whose served config the card takes the gift against. */
	readonly formId: string;
	/** a campaign's name; null on the donation page. */
	readonly name: string | null;
	/** the stored document's text. */
	readonly content: string;
	/** the path the page is public at, `/` or a campaign's, which its share dialog offers. */
	readonly address: string;
};

/** what a donor page's chrome and the gift form it mounts are handed, every field serializable. */
export type PageViewData = {
	readonly type: PageType;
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
	/**
	 * the owned row's served config: its `formId` is the form the page mounts, and in the preview it
	 * is the config the form is handed in place of its own read.
	 */
	readonly config: FormConfig;
	/** the height the page holds for the gift form until it mounts (./reserve.ts). */
	readonly reserve: GiftFormReserve;
	/** validated query-param prefill handed to the gift form. */
	readonly prefill?: FormPrefill | undefined;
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
	/** the stored document fails the rule: the card alone, in the page's look. */
	| {
			readonly kind: 'plain';
			readonly config: FormConfig;
			readonly reserve: GiftFormReserve;
			readonly look: PageLook;
			readonly prefill?: FormPrefill | undefined;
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
		preview = false
	}: {
		/** the request's one clock, which the loader read the page's state against too. */
		readonly now: number;
		/** the editor's preview, which draws a campaign not published yet as publishing it would. */
		readonly preview?: boolean;
	}
): Promise<LoadedPage> {
	const url = new URL(request.url);
	const { origin } = url;
	const parsed = readContent(source);
	const [served, profile, logo] = await Promise.all([
		readServedConfig(db, env, source.formId, origin, { now, preview }),
		readOrgProfile(db),
		readOrgProfileLogo(db)
	]);
	const result = renderableConfig(served);
	// the served config alone reaches the page: `result.form` carries `allowed_origins`, the sites
	// this organisation's forms may be used on, which a document served to anyone is no place for.
	if (!result.ok) return { kind: 'refused' };
	const { config } = result;
	const prefill = preview ? undefined : readFormPrefill(url, config);
	const reserve = giftFormReserve(config, prefill);

	const brandColour = profile?.brandColour ?? null;
	if (!parsed.ok) {
		return {
			kind: 'plain',
			config,
			reserve,
			look: { brandColour },
			...(prefill === undefined ? {} : { prefill })
		};
	}
	const { page } = parsed;
	const isDonationPage = source.type === 'donation_page';
	const pageName = source.name;
	const orgName = config.orgLegalName;
	const money = { locale: config.locale, currency: giftCurrency(config).code };
	const [goal, statements, messages, ways] = await Promise.all([
		pageGoal(db, source.formId, page, config.locale),
		isDonationPage ? page : readStatements(db),
		// past both of the Donation page's gates on its messages (`donationPageDrawsMessages`).
		isDonationPage ? readShownMessages(db, null) : null,
		isDonationPage ? readWaysToHelp(db, now) : []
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
			reserve,
			...(prefill === undefined ? {} : { prefill }),
			preview
		},
		profile:
			messages === null
				? null
				: donateProfile({
						org,
						logo,
						bannerImageId: page.bannerImageId ?? null,
						messages,
						videos: page.videos,
						ways
					})
	};
}

/**
 * the mission and vision `/` draws, for a campaign's About us: none where no Donation page has been
 * made, or where its document fails the read rule.
 */
async function readStatements(db: Db): Promise<Pick<Page, 'mission' | 'vision'>> {
	const row = await readDonationPage(db);
	if (row === null) return {};
	const read = readContent(row);
	return read.ok ? read.page : {};
}

/**
 * what `/` lists under "Ways to help": the organisation's campaigns, then its programs, which have
 * no end. supporters' campaigns are left out.
 */
async function readWaysToHelp(db: Db, now: number): Promise<WayToHelp[]> {
	const [campaigns, programs] = await Promise.all([
		readRunningCampaigns(db, now),
		readListedPrograms(db)
	]);
	return [
		...campaigns,
		...programs.map(({ id, name, imageId }) => ({
			href: href('/programs/:id', { id }),
			name,
			photoSrc: imageId === null ? null : imageSrc(imageId)
		}))
	];
}

const NOTHING_LISTED: DonorMessages = { messages: [], total: 0, next: null };

/**
 * the Donation page's donors' messages after `after`, or its newest six, as `/` lists them: none
 * where `/` draws none.
 */
export async function readDonationPageMessages(
	db: Db,
	env: unknown,
	row: Pick<PageRow, 'id' | 'type' | 'formId' | 'content'>,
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
 * gates before it reads them, a served config the card can draw and a document the rule reads.
 */
async function donationPageDrawsMessages(
	db: Db,
	env: unknown,
	row: Pick<PageRow, 'id' | 'type' | 'formId' | 'content'>,
	request: Request,
	{ now }: { readonly now: number }
): Promise<boolean> {
	if (!readContent(row).ok) return false;
	return pageTakesGifts(db, env, row.formId, request, { now });
}

/**
 * whether the published page on the settings row `formId` is drawn rather than refused: the served
 * config gate `loadPageView` applies off the row as it stands, with none of the page's other reads.
 * `preview` asks it of a page not published yet, as it would be drawn once it is.
 */
export async function pageTakesGifts(
	db: Db,
	env: unknown,
	formId: string,
	request: Request,
	options: { readonly now: number; readonly preview?: boolean }
): Promise<boolean> {
	const origin = new URL(request.url).origin;
	return renderableConfig(await readServedConfig(db, env, formId, origin, options)).ok;
}

/** what a supporter's live fundraiser draws beyond its own row: the card's config and who it is for. */
export type FundraiserFrame = {
	readonly config: FormConfig;
	/** the height the page holds for the gift form until it mounts (./reserve.ts). */
	readonly reserve: GiftFormReserve;
	readonly org: FundraiserOrg;
	readonly look: PageLook;
	readonly money: PageMoney;
	readonly contact: Pick<OrgInfo, 'addressLines' | 'website' | 'email' | 'socialLinks'>;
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
		reserve: giftFormReserve(config),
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
	/** how the page states its goal's figures: the config's locale and the currency its card takes. */
	readonly money: PageMoney;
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
		// the page credits its own program, so its config offers no choice of one
		reserve: giftFormReserve(config),
		money: { locale: config.locale, currency: giftCurrency(config).code },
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

/**
 * the identity, the website and the social links the site footer states. the EIN is the served
 * config's, which the ladder has already refused without. `org_profile` holds no email, so none is
 * drawn.
 */
function orgInfo(config: FormConfig, profile: OrgProfile | null): OrgInfo {
	return { legalName: config.orgLegalName, ein: config.ein, ...donorContact(profile) };
}

export async function loadEndedCampaign(
	db: Db,
	source: {
		readonly id: string;
		readonly formId: string;
		readonly name: string;
		readonly content: string;
		readonly address: string;
	},
	request: Request,
	{ preview = false }: { readonly preview?: boolean } = {}
) {
	const parsed = readContent({ id: source.id, type: 'campaign', content: source.content });
	if (!parsed.ok) {
		const [profile, logo] = await Promise.all([readOrgProfile(db), readOrgProfileLogo(db)]);
		return {
			kind: 'ended',
			name: source.name,
			orgName: profile?.legalName ?? null,
			look: { brandColour: profile?.brandColour ?? null },
			logo,
			footer: endedFooter(profile),
			endedOn: null,
			view: null
		} as const;
	}
	const [profile, logo, statements, currency, rawGoal] = await Promise.all([
		readOrgProfile(db),
		readOrgProfileLogo(db),
		readStatements(db),
		readFormCurrency(db, source.formId),
		pageGoal(db, source.formId, parsed.page, SERVED_LOCALE)
	]);
	const money = { locale: SERVED_LOCALE, currency: currency ?? FORM_CURRENCY };
	const goal = rawGoal === null ? null : { ...rawGoal, endsAt: null };
	const endDay = endDayOf(parsed.page);
	const endedOn = endDay === null ? null : dayWords(endDay);
	const orgName = profile?.legalName ?? null;
	const footer = endedFooter(profile);
	const origin = new URL(request.url).origin;
	const sharing = {
		message:
			parsed.page.shareMessage ??
			titleHeading(parsed.page.heading, {
				type: 'campaign',
				pageName: source.name,
				org: { name: orgName }
			}),
		url: `${origin}${source.address}`
	};
	return {
		kind: 'ended',
		name: source.name,
		orgName,
		look: { brandColour: profile?.brandColour ?? null },
		logo,
		footer,
		endedOn,
		view: {
			page: parsed.page,
			pageName: source.name,
			org: {
				name: orgName,
				mission: statements.mission ?? null,
				vision: statements.vision ?? null,
				info: footer
			},
			logo,
			look: { brandColour: profile?.brandColour ?? null },
			sharing,
			goal,
			money,
			preview
		}
	} as const;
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
): Pick<OrgInfo, 'addressLines' | 'website' | 'email' | 'socialLinks'> {
	return {
		addressLines: profile === null ? [] : addressLines(profile),
		website: profile?.website ?? null,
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
