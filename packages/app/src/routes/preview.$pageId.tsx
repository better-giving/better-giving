import { data } from 'react-router';
import { DonateNotice } from '$lib/donate/notice';
import { PageView, usePreviewStill } from '$lib/donate/page-view';
import { PageWithCard, type PageWithCardProps } from '$lib/donate/page-with-card';
import {
	donorPageLinks,
	EndedCampaignPage,
	FIELD_SHEETS,
	FORM_LOOK,
	PlainDonationPage,
	PlainPage,
	STORED_PAGE_SHEETS,
	WAYS_SHEETS
} from '$lib/donate/plain-page';
import { EndedCampaignCard } from '$lib/donate/sections/ended-card';
import { useShowMoreMessages } from '$lib/donate/show-more';
import { StaffMarkerContext } from '$lib/donate/staff-marker-context';
import { staffGate } from '$lib/server/auth/gate';
import { hasEnded } from '$lib/page/ended';
import { campaignName } from '$lib/server/pages/page-writer';
import { readPage } from '$lib/server/pages/queries';
import {
	loadEndedCampaign,
	loadPageView,
	refusedPage,
	withFundraiserEntry
} from '$lib/server/pages/view';
import { database, platform } from '../context';
import type { DonorPolicyHandle } from '../document-policy';
import type { Route } from './+types/preview.$pageId';

// the preview of a page: drawn by the renderer `/` draws with, at /preview/{pageId},
// which the edit page's Preview page opens in a tab of its own.
//
// **it is outside ./_app.tsx and mounts the session gate itself.** the layout draws the dashboard's
// frame around every screen beneath it, and a donor page drawn inside that frame is not what a
// donor sees; so the gate that layout mounts is mounted here too, the same `staffGate`, and
// ../routes.spec.ts holds this file to it. a signed-out request is sent to the sign-in like any
// other.
//
// **what it draws is the page as it is stored, published or not**: a campaign that is not published
// opens for staff here and for nobody at its address, and draws its box unless the campaign
// has ended ($lib/server/pages/view.ts).
//
// **nothing in it acts.** the renderer's preview mode lets no press through outside the messages
// from donors and Show all under the ways to help, and draws a live donation box inert so no gift
// can start here ($lib/donate/page-view.tsx). an ended campaign preview leaves its ended notice
// outside `inert` so screen readers read it while `usePreviewStill` removes its tab stops and
// cancels its clicks. a page the read rule refuses draws the box alone, inert here too. Show more
// messages is a read, and asks the donation page's own (./donate_.messages.ts).
//
// nobody may frame it (../document-policy.ts), and no cache keeps it: it is read under a session.

export const middleware: Route.MiddlewareFunction[] = [staffGate];

export async function loader({ context, params, request }: Route.LoaderArgs) {
	const db = context.get(database);
	// off the context rather than returned: a loader's value is serialized into the document.
	const { env } = context.get(platform);
	const page = await readPage(db, params.pageId);
	if (page === null) throw data(null, { status: 404, headers: { 'cache-control': 'no-store' } });
	const now = Date.now();
	if (page.type === 'campaign' && hasEnded(page, now)) {
		return data(
			await loadEndedCampaign(
				db,
				{
					id: page.id,
					formId: page.formId,
					name: campaignName(page),
					content: page.content,
					address: page.slug === null ? '/' : `/${page.slug}`
				},
				request,
				{ preview: true }
			),
			{ headers: { 'cache-control': 'no-store' } }
		);
	}
	const loaded = await loadPageView(
		db,
		env,
		{
			id: page.id,
			type: page.type,
			formId: page.formId,
			name: page.name,
			content: page.content,
			// a campaign another took the address of has none, so it is given the Donation page's.
			address: page.type === 'donation_page' || page.slug === null ? '/' : `/${page.slug}`
		},
		request,
		{ now, preview: true }
	);
	if (loaded.kind === 'refused') return refusedPage();
	// the instant donor messages' ages are counted from, as the donation page's loader hands it.
	return data(
		{ ...(await withFundraiserEntry(db, loaded)), now: new Date(now).toISOString() },
		{ headers: { 'cache-control': 'no-store' } }
	);
}

export function headers(): Headers {
	return new Headers({ 'cache-control': 'no-store' });
}

export const handle: DonorPolicyHandle = { documentPolicy: 'donor' };

export function links(): Route.LinkDescriptors {
	return donorPageLinks([...STORED_PAGE_SHEETS, ...WAYS_SHEETS], FIELD_SHEETS);
}

// the preview is what a donor sees, and a donor carries no returning-staff marker: the footer is
// drawn as it is without one, though the staff previewing it do carry it (./root.tsx).
export default function PagePreview(props: Route.ComponentProps) {
	return (
		<StaffMarkerContext value={false}>
			<PreviewBody {...props} />
		</StaffMarkerContext>
	);
}

function PreviewBody({ loaderData }: Route.ComponentProps) {
	usePreviewStill(loaderData.kind === 'ended' && loaderData.view === null);
	switch (loaderData.kind) {
		case 'ended':
			return loaderData.view !== null ? (
				<PageView
					type="campaign"
					{...loaderData.view}
					ended
					donationBox={
						<EndedCampaignCard endedOn={loaderData.endedOn} orgName={loaderData.orgName} />
					}
				/>
			) : (
				<EndedCampaignPage {...loaderData} />
			);
		case 'page':
			return <CardPage {...loaderData.view} profile={loaderData.profile} now={loaderData.now} />;
		case 'plain':
			return (
				<div inert>
					<PlainDonationPage
						config={loaderData.config}
						reserve={loaderData.reserve}
						look={loaderData.look}
						preview
					/>
				</div>
			);
		case 'refused':
			return (
				<PlainPage look={FORM_LOOK}>
					<DonateNotice />
				</PlainPage>
			);
	}
}

/** drawn as `/` draws it, and Show more asks its own read for the next six. */
function CardPage({ now, ...page }: PageWithCardProps & { readonly now: string }) {
	const donorMessages = useShowMoreMessages(now);
	return <PageWithCard {...page} donorMessages={donorMessages} />;
}
