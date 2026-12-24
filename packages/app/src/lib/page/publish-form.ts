// the editor's presses on the whole page as they post: a campaign's Published switch, End and
// Delete, and the Home page's Reset to default. named here, where both editors' components and
// `published.ts`, `end.ts` and `reset.ts` in `$lib/server/pages/`, which read them, import them
// from.

/** a campaign's alone: the Home page is always published. */
export const PUBLISHED_FORM_ID = 'page-published';
/** the switch's one box, which posts the value wanted: `on` or `off`. */
export const PUBLISHED = 'published';
/** a campaign's alone, for one that has been published and has not ended. */
export const END_FORM_ID = 'page-end';
/** End's one box: the browser's time zone, which the day the campaign ended on is read in. */
export const END_ZONE = 'time_zone';
/** a campaign's alone, for a campaign never published. */
export const DELETE_FORM_ID = 'page-delete';
/** the Home page's alone: a campaign's editor has no Reset and names no such form. */
export const RESET_FORM_ID = 'page-reset';
