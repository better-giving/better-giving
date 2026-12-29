import { data } from 'react-router';
import { parseKeysetCursor } from '$lib/server/db/keyset-cursor';
import { moreRows } from '$lib/server/more-rows';
import { readSupporterOrg, signedInSupporter } from '$lib/server/supporters/area';
import {
	listOwnGifts,
	readOwnGiftStatuses,
	serializeOwnGifts
} from '$lib/server/supporters/own-gifts';
import { database } from '../context';
import type { Route } from './+types/_supporter.fundraise.gifts.more';

// Load more on My gifts, under the active status filter.

const NO_STORE = { 'cache-control': 'no-store' } as const;

export async function loader({ context, request }: Route.LoaderArgs) {
	const db = context.get(database);
	const signedIn = await signedInSupporter(db, request);
	const org = await readSupporterOrg(db);
	const url = new URL(request.url);
	const statuses = readOwnGiftStatuses(url.searchParams);
	const result = await moreRows(url.searchParams, 'gifts', parseKeysetCursor, async (after) => {
		const { gifts, next } = await listOwnGifts(db, signedIn.email, org.name, {
			statuses,
			after
		});
		return { rows: serializeOwnGifts(gifts), next };
	});
	// resource routes ignore `headers()`, so `no-store` is set on the response itself.
	return 'kind' in result
		? data(result, { headers: NO_STORE })
		: data(result.data, { ...result.init, headers: NO_STORE });
}
