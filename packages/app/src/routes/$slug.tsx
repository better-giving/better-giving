import { data, type ShouldRevalidateFunctionArgs } from 'react-router';
import * as copy from '$lib/donate/copy';
import { DonateNotice } from '$lib/donate/notice';
import { PageView } from '$lib/donate/page-view';
import { PageWithCard } from '$lib/donate/page-with-card';
import {
	donorPageLinks,
	EndedCampaignPage,
	FIELD_SHEETS,
	FORM_LOOK,
	PlainDonationPage,
	PlainPage,
	STORED_PAGE_SHEETS
} from '$lib/donate/plain-page';
import { EndedCampaignCard } from '$lib/donate/sections/ended-card';
import { shareImage } from '$lib/page/image-src';
import { checkSlug } from '$lib/page/slug';
import { meterDonorPage } from '$lib/server/api/meter';
import { donorPageRateLimitRefusal } from '$lib/server/api/rate-limit';
import { readServedCampaign } from '$lib/server/pages/campaign';
import {
	loadEndedCampaign,
	loadPageView,
	refusedPage,
	withFundraiserEntry
} from '$lib/server/pages/view';
import { readSiteNavAccount } from '$lib/server/supporters/area';
import { database, overDonorPageLimit, platform } from '../context';
import type { DonorPolicyHandle } from '../document-policy';
import type { Route } from './+types/$slug';

// a campaign at its own address: `/{slug}` on the deployment, one top-level segment.
//
// a donor screen, dressed and served as ./_index.tsx is — the form's sheets, the donor
// document policy, no operator component — and everything that route's header says of the reader,
// the origin and the gift holds here unchanged. the gift goes through the card to
// `/api/v1/forms/:id/donations` against the campaign's owned settings row; there is no action.
//
// `/` has no segment for `:slug` to bind, and every static top-level route outranks this one in
// react router's matcher, so `/`, `/donate`, `/admin` and the rest never arrive here
// (../routes.spec.ts holds it), and $lib/page/slug.ts refuses a campaign the address of any of
// them. what does arrive is every other single segment anyone types or scans for, so an address no
// campaign could hold is refused before the database is read. the matcher ignores case and a slug
// is lowercase, so a capital is one of those: the refusal, never a redirect to the other spelling.
//
// a published campaign draws its page, read through the rule $lib/server/pages/view.ts applies;
// where that rule refuses the document, the plain page of its donation settings is drawn instead
// and the refusal is logged. either is `no-store`, for the reason ./_index.tsx gives.
//
// a published campaign whose end has come ($lib/page/ended.ts) still opens, answering 200 with its
// stored content, goal bar without the countdown, share button, nav Donate link pointing to `/`,
// organisation identity, and site footer, while the ended notice replaces the donation box since
// its owned settings row is out of service (`readPublishedConfig` in
// $lib/server/forms/published-config.ts). unreadable stored content falls back to
// `EndedCampaignPage`. ended campaigns ignore `amount` and `frequency` query params.
// `no-store`, because a later end date puts it back at the same address.
//
// one that is not published, ended or not, one deleted and a slug nobody holds are the same 404
// with the same body, so the answer says nothing about which it was.
//
// every view is charged per address before the loader reads anything (`meterDonorPage` in
// $lib/server/api/meter.ts), and an address over it is drawn the same plain notice under a 429.

export const middleware: Route.MiddlewareFunction[] = [meterDonorPage];

export async function loader({ context, params, request }: Route.LoaderArgs) {
	if (context.get(overDonorPageLimit)) return donorPageRateLimitRefusal();
	const address = checkSlug(params.slug);
	if (!address.ok) return refusedPage();
	const db = context.get(database);
	const { env } = context.get(platform);
	const now = Date.now();
	const campaign = await readServedCampaign(db, address.slug, now);
	if (campaign === null) return refusedPage();
	if (campaign.ended) {
		const [ended, account] = await Promise.all([
			loadEndedCampaign(
				db,
				{
					id: campaign.id,
					formId: campaign.formId,
					name: campaign.name,
					content: campaign.content,
					address: `/${address.slug}`
				},
				request
			),
			readSiteNavAccount(db, request)
		]);
		return data({ ...ended, account }, { headers: { 'cache-control': 'no-store' } });
	}
	const loaded = await loadPageView(
		db,
		env,
		{
			id: campaign.id,
			type: 'campaign',
			formId: campaign.formId,
			name: campaign.name,
			content: campaign.content,
			address: `/${address.slug}`
		},
		request,
		{ now }
	);
	if (loaded.kind === 'refused') return refusedPage();
	const [drawn, account] = await Promise.all([
		withFundraiserEntry(db, loaded),
		readSiteNavAccount(db, request)
	]);
	return data({ ...drawn, account }, { headers: { 'cache-control': 'no-store' } });
}

/**
 * the loader runs again only for an address naming another campaign, which owns another settings
 * row and so serves another config. on the same address a re-read could only redraw the page around
 * a gift in progress, or end it — the argument is `shouldRevalidate` in ./_index.tsx.
 */
export function shouldRevalidate({ currentParams, nextParams }: ShouldRevalidateFunctionArgs) {
	return currentParams.slug !== nextParams.slug;
}

/** every answer's `cache-control`, carried out of the loader as ./_index.tsx carries it. */
export function headers({ loaderHeaders }: Route.HeadersArgs) {
	return loaderHeaders;
}

/** the donor page's document policy, which ../document-policy.ts lists and cites. */
export const handle: DonorPolicyHandle = { documentPolicy: 'donor' };

export function meta({ loaderData }: Route.MetaArgs): Route.MetaDescriptors {
	switch (loaderData.kind) {
		case 'page': {
			const image = shareImage(loaderData.view.page, loaderData.view.sharing.url);
			return [
				{ title: loaderData.view.pageName },
				...(image === null ? [] : [{ property: 'og:image', content: image }])
			];
		}
		case 'plain':
			return [{ title: `Donate to ${loaderData.config.orgLegalName}` }];
		case 'ended': {
			const image =
				loaderData.view === null
					? null
					: shareImage(loaderData.view.page, loaderData.view.sharing.url);
			return [
				{ title: copy.campaignEnded(loaderData.name) },
				...(image === null ? [] : [{ property: 'og:image', content: image }])
			];
		}
		case 'refused':
			return [{ title: 'Donate' }];
	}
}

export function links(): Route.LinkDescriptors {
	// a campaign's title, `.page-title`
	return donorPageLinks(STORED_PAGE_SHEETS, FIELD_SHEETS, 600);
}

export default function CampaignPage({ loaderData }: Route.ComponentProps) {
	switch (loaderData.kind) {
		case 'page':
			return <PageWithCard {...loaderData.view} account={loaderData.account} />;
		case 'plain':
			return (
				<PlainDonationPage
					config={loaderData.config}
					reserve={loaderData.reserve}
					look={loaderData.look}
					prefill={loaderData.prefill}
				/>
			);
		case 'ended':
			return loaderData.view !== null ? (
				<PageView
					type="campaign"
					{...loaderData.view}
					ended
					account={loaderData.account}
					donationBox={
						<EndedCampaignCard endedOn={loaderData.endedOn} orgName={loaderData.orgName} />
					}
				/>
			) : (
				<EndedCampaignPage
					name={loaderData.name}
					orgName={loaderData.orgName}
					look={loaderData.look}
					logo={loaderData.logo}
					footer={loaderData.footer}
					account={loaderData.account}
				/>
			);
		case 'refused':
			return (
				<PlainPage look={FORM_LOOK}>
					<DonateNotice />
				</PlainPage>
			);
	}
}
