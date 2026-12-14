import { data } from 'react-router';
import { DonateNotice } from '$lib/donate/notice';
import { PageWithCard, type PageWithCardProps } from '$lib/donate/page-with-card';
import {
	donorPageLinks,
	FORM_LOOK,
	PlainDonationPage,
	PlainPage,
	STORED_PAGE_SHEETS
} from '$lib/donate/plain-page';
import { useShowMoreMessages } from '$lib/donate/show-more';
import { StaffMarkerContext } from '$lib/donate/staff-marker-context';
import { staffGate } from '$lib/server/auth/gate';
import { readPage } from '$lib/server/pages/queries';
import { loadPageView, refusedPage, withFundraiserEntry } from '$lib/server/pages/view';
import { database, platform } from '../context';
import type { DonorPolicyHandle } from '../document-policy';
import type { Route } from './+types/preview.$pageId';

// the preview of a page's draft: drawn by the renderer `/` draws with, at /preview/{pageId},
// which the edit page's Preview page opens in a tab of its own.
//
// **it is outside ./_app.tsx and mounts the session gate itself.** the layout draws the dashboard's
// frame around every screen beneath it, and a donor page drawn inside that frame is not what a
// donor sees; so the gate that layout mounts is mounted here too, the same `staffGate`, and
// ../routes.spec.ts holds this file to it. a signed-out request is sent to the sign-in like any
// other.
//
// **what it draws is the draft, whole**: the blocks, layout and look of the stored draft, and the
// donation settings it holds laid over the page's owned settings row as publishing would lay them
// ($lib/server/pages/view.ts). a campaign nobody has published draws its box too, though its row
// takes no gift yet.
//
// **nothing in it acts.** the renderer's preview mode lets no press through outside the messages
// from donors and draws the donation box inert, so no gift can start here
// ($lib/donate/page-view.tsx). a draft the read rule refuses draws the box alone, inert here too.
// Show more messages is a read, and asks the donation page's own (./donate_.messages.ts); the first six are
// read as that one reads, against the published page rather than the draft
// (`readDonationPageMessages` in $lib/server/pages/view.ts), so the preview lists only the
// messages `/` shows. the layout counts those same messages, the ones `/` lists today
// ($lib/page/profile-shape.ts), so where `/` lists none until Publish the preview counts none
// and can draw another layout than `/` draws after it (./preview.$pageId.db.spec.ts).
//
// nobody may frame it (../document-policy.ts), and no cache keeps it: a draft read under a session.

export const middleware: Route.MiddlewareFunction[] = [staffGate];

export async function loader({ context, params, request }: Route.LoaderArgs) {
	const db = context.get(database);
	// off the context rather than returned: a loader's value is serialized into the document.
	const { env } = context.get(platform);
	const page = await readPage(db, params.pageId);
	if (page === null) throw data(null, { status: 404 });
	const now = Date.now();
	const loaded = await loadPageView(
		db,
		env,
		{
			id: page.id,
			type: page.type,
			formId: page.formId,
			name: page.name,
			document: page.draft,
			// an ended campaign that gave its address up has none, so its share buttons send the
			// Donation page's.
			address: page.type === 'donation_page' || page.slug === null ? '/' : `/${page.slug}`
		},
		request,
		{ now, preview: { published: page.published } }
	);
	if (loaded.kind === 'refused') return refusedPage();
	// the instant donor messages' ages are counted from, as the donation page's loader hands it.
	return { ...(await withFundraiserEntry(db, loaded)), now: new Date(now).toISOString() };
}

export function headers(): Headers {
	return new Headers({ 'cache-control': 'no-store' });
}

export const handle: DonorPolicyHandle = { documentPolicy: 'donor' };

export function links(): Route.LinkDescriptors {
	return donorPageLinks(STORED_PAGE_SHEETS);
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
	switch (loaderData.kind) {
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
