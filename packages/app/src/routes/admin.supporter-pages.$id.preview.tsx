import { data, href } from 'react-router';
import { StaffMarkerContext } from '$lib/donate/staff-marker-context';
import { FundraiserPage, fundraiserPreviewLinks } from '$lib/supporter/public/fundraiser-page';
import { staffGate } from '$lib/server/auth/gate';
import { SERVED_LOCALE } from '$lib/server/forms/published-config';
import { readOrgProfile, readOrgProfileLogo } from '$lib/server/org/queries';
import { donorContact } from '$lib/server/pages/view';
import { supporterShareUrl } from '$lib/server/supporters/area';
import { readFundraiserPreview } from '$lib/server/supporters/view';
import { database, platform } from '../context';
import type { DonorPolicyHandle } from '../document-policy';
import type { Route } from './+types/admin.supporter-pages.$id.preview';

// staff's look at a supporter's fundraiser the public cannot see — hidden, or not published yet —
// at /admin/supporter-pages/{id}/preview, which View on the Supporter campaigns tab
// (./_app.admin.campaigns._index.tsx) opens for such a page.
//
// **outside ./_app.tsx, mounting the session gate itself**, for ./preview.$pageId.tsx's reason: the
// dashboard's frame would be drawn around a page that has to look as a donor sees it. members may
// open it as they may hide and show. a supporter's session is no staff session and opens nothing
// here ($lib/server/supporters/session.ts).
//
// it draws the live page whatever state the fundraiser is in (`readFundraiserPreview` in
// $lib/server/supporters/view.ts) with no donation box, so nothing here can start a gift, and
// without the messages section, whose Show more reads the public list. no cache keeps it.

export const middleware: Route.MiddlewareFunction[] = [staffGate];

export async function loader({ context, params, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const { env } = context.get(platform);
	const now = new Date();
	const [preview, profile, logo] = await Promise.all([
		readFundraiserPreview(db, params.id, now),
		readOrgProfile(db),
		readOrgProfileLogo(db)
	]);
	if (preview === null) throw data(null, { status: 404 });
	return {
		fundraiser: {
			title: preview.title,
			story: preview.story,
			name: preview.name,
			namePhotoId: preview.namePhotoId,
			startedAt: preview.startedAt?.toISOString() ?? null,
			endsAt: preview.status === 'ended' ? null : (preview.endsAt?.toISOString() ?? null),
			photoId: preview.photoId,
			raisedMinor: preview.raisedMinor,
			goalMinor: preview.goalMinor,
			gifts: preview.gifts,
			goalReached: preview.goalReached,
			messages: null
		},
		org: { name: profile?.legalName ?? null, taxId: profile?.taxId ?? null, logo },
		look: { brandColour: profile?.brandColour ?? null },
		money: { locale: SERVED_LOCALE, currency: preview.currency },
		now: now.toISOString(),
		sharing: {
			message: preview.title,
			url: supporterShareUrl(env, request, href('/f/:slug', { slug: preview.slug }))
		},
		contact: donorContact(profile),
		fundraiserEntry: false,
		staffNotice: {
			hidden: preview.hidden,
			note: preview.hiddenNote,
			pending: preview.status === 'pending',
			endedOn: preview.endedOn
		}
	};
}

export function headers(): Headers {
	return new Headers({ 'cache-control': 'no-store' });
}

export const handle: DonorPolicyHandle = { documentPolicy: 'donor' };

export function meta({ loaderData }: Route.MetaArgs): Route.MetaDescriptors {
	return [{ title: `Preview: ${loaderData.fundraiser.title}` }];
}

export function links(): Route.LinkDescriptors {
	return fundraiserPreviewLinks();
}

export default function FundraiserPreviewRoute({ loaderData }: Route.ComponentProps) {
	// drawn as a visitor sees it, whose footer holds no staff link (./root.tsx provides the marker).
	return (
		<StaffMarkerContext value={false}>
			<FundraiserPage {...loaderData} donationBox={null} />
		</StaffMarkerContext>
	);
}
