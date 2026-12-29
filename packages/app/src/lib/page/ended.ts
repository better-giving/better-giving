import { PAGE_KEYS, type PageState } from './keys';

// whether a campaign has ended, which every reader of it asks here: its address, the served config
// and the gift against its owned settings row, the Campaigns list and the lists on `/` and a
// program's page. a campaign has ended once its document's `endsAt` has come, whoever set it:
// Settings, for a day ahead, or End campaign, for now. nothing else is stored and there is no
// scheduled run to store it.
//
// `endsAt` from Settings is the last millisecond of the chosen day in the zone it was chosen in
// (./end-date.ts), so the instant is the same whatever zone reads it. reached, it is over, as the
// save reads it (`endOfDay` refuses a day whose end has come).
//
// pure and not under `$lib/server/**`, for the reason ./keys.ts gives.

type Row = {
	readonly content: string;
	readonly published: boolean;
	readonly firstPublishedAt: Date | null;
};

/** whether the document's end has come. a page with no end date never ends. */
export function hasEnded(page: Pick<Row, 'content'>, now: number): boolean {
	const endsAt: unknown = JSON.parse(page.content)[PAGE_KEYS.endsAt];
	return typeof endsAt === 'number' && endsAt <= now;
}

/** the page's state as donors meet it. */
export function stateAt(page: Row, now: number): PageState {
	if (page.published) return hasEnded(page, now) ? 'ended' : 'live';
	return page.firstPublishedAt === null ? 'never_published' : 'unpublished';
}
