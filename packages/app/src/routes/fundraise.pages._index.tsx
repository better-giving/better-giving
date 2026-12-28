import { href } from 'react-router';
import { YourFundraisers } from '$lib/supporter/area/fundraisers';
import { supporterAreaLinks } from '$lib/supporter/area/links';
import { supporterFundraisersEnabled } from '$lib/server/org/queries';
import {
	readSupporterOrg,
	signedInSupporter,
	supporterAccount,
	visitorsCanOpen
} from '$lib/server/supporters/area';
import { listOwnFundraisers } from '$lib/server/supporters/pages';
import { database, platform } from '../context';
import type { Route } from './+types/fundraise.pages._index';

// My campaigns: the signed-in supporter's own pages ($lib/server/supporters/pages.ts reads only
// theirs), which the screen puts in its own order. Start a campaign is offered while the
// organisation takes new pages. a caller with no supporter session goes to the sign-in; a staff
// session is not one ($lib/server/supporters/session.ts).

export async function loader({ context, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const { env } = context.get(platform);
	const signedIn = await signedInSupporter(db, request);
	const [org, open, pages] = await Promise.all([
		readSupporterOrg(db),
		supporterFundraisersEnabled(db),
		listOwnFundraisers(db, signedIn.supporterId)
	]);
	// one live page is asked first: that keeps the processors' answers
	// ($lib/server/forms/rail-cache.ts) for the rest, asked together below, which would otherwise
	// each ask the processors again.
	const live = pages.find((page) => page.status === 'live' && !page.hidden);
	if (live) await visitorsCanOpen(db, env, request, live);
	return {
		org,
		account: supporterAccount(signedIn),
		startHref: open ? href('/fundraise') : null,
		pages: await Promise.all(
			pages.map(async (page) => ({
				id: page.id,
				title: page.title,
				photoId: page.photoId,
				status: page.status,
				hidden: page.hidden,
				address: href('/f/:slug', { slug: page.slug }),
				opens: await visitorsCanOpen(db, env, request, page),
				endedAt: page.endedAt?.toISOString() ?? null,
				editHref: page.status === 'ended' ? null : href('/fundraise/pages/:id', { id: page.id }),
				raisedMinor: page.raisedMinor,
				goalMinor: page.goalMinor,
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
	return [{ title: 'My campaigns' }];
}

export function links(): Route.LinkDescriptors {
	return supporterAreaLinks();
}

export default function FundraisersRoute({ loaderData }: Route.ComponentProps) {
	return <YourFundraisers {...loaderData} />;
}
