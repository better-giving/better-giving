import { GIFTS_TITLE } from '$lib/supporter/area/copy';
import { MyGifts } from '$lib/supporter/dashboard/gifts';
import { isFiltered } from '$lib/table-filters';
import { readSupporterOrg, signedInSupporter } from '$lib/server/supporters/area';
import {
	listOwnGifts,
	ownGiftFilterDef,
	readOwnGiftStatuses,
	serializeOwnGifts
} from '$lib/server/supporters/own-gifts';
import { database } from '../context';
import type { Route } from './+types/_supporter.fundraise.gifts._index';

// My gifts: every gift tied to the signed-in person's email across all matching contacts, newest
// first, 50 at a time, with status filtering and CSV export.

export async function loader({ context, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const signedIn = await signedInSupporter(db, request);
	const org = await readSupporterOrg(db);
	const url = new URL(request.url);
	const selected = readOwnGiftStatuses(url.searchParams);
	const { gifts, next, availableStatuses } = await listOwnGifts(db, signedIn.email, org.name, {
		statuses: selected,
		includeStatuses: true
	});
	const filters = availableStatuses.length > 0 ? [ownGiftFilterDef(availableStatuses)] : [];
	return {
		email: signedIn.email,
		gifts: serializeOwnGifts(gifts),
		next,
		hasAnyGifts: availableStatuses.length > 0,
		filters,
		filtered: filters.length > 0 && isFiltered(url.searchParams, filters)
	};
}

/** one supporter's own gifts, read under their session: no copy is kept. */
export function headers() {
	return { 'cache-control': 'no-store' };
}

export function meta(): Route.MetaDescriptors {
	return [{ title: GIFTS_TITLE }];
}

export default function GiftsRoute({ loaderData }: Route.ComponentProps) {
	return (
		<MyGifts
			{...loaderData}
			moreHref="/fundraise/gifts/more"
			exportBaseHref="/fundraise/gifts/export"
		/>
	);
}
