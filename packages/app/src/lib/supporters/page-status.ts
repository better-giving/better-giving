// what a supporter page's lifecycle status is called on /admin/campaigns?tab=supporters: the word
// its row draws ($lib/admin/supporter-pages/supporter-pages.tsx) and its Status filter's
// ($lib/server/supporters/page-filters.ts), which also holds it to `SUPPORTER_PAGE_STATUSES` in
// $lib/server/db/schema.ts. not under $lib/server, so the row may import it.

export const SUPPORTER_PAGE_STATUS_WORDS = {
	pending: 'Pending',
	live: 'Live',
	ended: 'Ended'
} as const;
