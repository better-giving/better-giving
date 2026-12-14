import { data } from 'react-router';
import { parseKeysetCursor } from '$lib/server/db/keyset-cursor';
import { listAllFundraisers, listedRow } from '$lib/server/supporters/admin';
import { readSupporterPageStatuses } from '$lib/server/supporters/page-filters';
import { database } from '../context';
import type { Route } from './+types/_app.admin.campaigns.supporter-pages.more';

// Show more on the Supporter pages tab of /admin/campaigns: the batch of fundraisers after
// `?after=`, the `next` the screen's loader or the batch before handed out, under the first batch's
// own filter keys ($lib/server/supporters/page-filters.ts), each row mapped as the
// screen's own loader maps it (`listedRow` in $lib/server/supporters/admin.ts). a `loader` and no
// component, asked by the screen with a plain `fetch` ($lib/next-batch.ts, wired in
// $lib/admin/supporter-pages/supporter-tab.tsx).
//
// beneath ./_app.tsx, so the session gate is that layout's; staff and members read it alike, as they
// do the screen. every failure answers rather than throws, for
// ./_app.admin.donations.messages.older.ts's reason.

export async function loader({ context, url }: Route.LoaderArgs) {
	const after = parseKeysetCursor(url.searchParams.get('after') ?? '');
	if (after === null) return data({ kind: 'refused' } as const, { status: 400 });
	try {
		const batch = await listAllFundraisers(
			context.get(database),
			after,
			readSupporterPageStatuses(url.searchParams)
		);
		return {
			kind: 'pages',
			pages: batch.pages.map(listedRow),
			total: batch.total,
			next: batch.next
		} as const;
	} catch (e) {
		console.error('reading more supporter pages failed:', e);
		return data({ kind: 'refused' } as const, { status: 500 });
	}
}
