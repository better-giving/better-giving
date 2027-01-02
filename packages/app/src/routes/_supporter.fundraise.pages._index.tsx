import { href } from 'react-router';
import { CAMPAIGNS_TITLE } from '$lib/supporter/area/copy';
import { MyCampaigns } from '$lib/supporter/dashboard/campaigns';
import { endedDayOf, plannedEndDayOf } from '$lib/supporters/end-date';
import { startHeld, latestReviews } from '$lib/server/supporters/review-views';
import { signedInSupporter, visitorsCanOpen } from '$lib/server/supporters/area';
import { listOwnFundraisers } from '$lib/server/supporters/pages';
import { database, platform } from '../context';
import type { Route } from './+types/_supporter.fundraise.pages._index';

// My campaigns: the signed-in supporter's own pages ($lib/server/supporters/pages.ts reads only
// theirs), which the screen puts in its own order. Create campaign is held, with the reason beside
// it, while `startHeld` ($lib/server/supporters/review-views.ts) gives one. a caller with no
// supporter session goes to the sign-in; a staff session is not one
// ($lib/server/supporters/session.ts).

export async function loader({ context, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const { env } = context.get(platform);
	const signedIn = await signedInSupporter(db, request);
	const now = new Date();
	const nowMs = now.getTime();
	const [held, reviews, pages] = await Promise.all([
		startHeld(db, signedIn.supporterId),
		latestReviews(db, signedIn.supporterId),
		listOwnFundraisers(db, signedIn.supporterId, now)
	]);
	// one live page is asked first: that keeps the processors' answers
	// ($lib/server/forms/rail-cache.ts) for the rest, asked together below, which would otherwise
	// each ask the processors again.
	const live = pages.find((page) => page.status === 'live' && !page.hidden);
	if (live) await visitorsCanOpen(db, env, request, live, nowMs);
	return {
		held,
		startHref: !held ? href('/fundraise/pages/new') : null,
		pages: await Promise.all(
			pages.map(async (page) => ({
				id: page.id,
				title: page.status === 'pending' ? (reviews.get(page.id)?.title ?? page.title) : page.title,
				reviewStatus: page.status === 'pending' ? (reviews.get(page.id)?.status ?? null) : null,
				photoId: page.photoId,
				status: page.status,
				hidden: page.hidden,
				address: href('/f/:slug', { slug: page.slug }),
				opens: await visitorsCanOpen(db, env, request, page, nowMs),
				endDay: page.status === 'ended' ? endedDayOf(page, nowMs) : plannedEndDayOf(page),
				editHref: page.status === 'ended' ? null : href('/fundraise/pages/:id', { id: page.id }),
				raisedMinor: page.raisedMinor,
				goalMinor: page.targetMinor,
				currency: page.currency
			}))
		)
	};
}

/** one supporter's own pages, read under their session: no copy is kept. */
export function headers() {
	return { 'cache-control': 'no-store' };
}

export function meta(): Route.MetaDescriptors {
	return [{ title: CAMPAIGNS_TITLE }];
}

export default function CampaignsRoute({ loaderData }: Route.ComponentProps) {
	return <MyCampaigns {...loaderData} />;
}
