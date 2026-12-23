// the editor's presses on the whole page as they post: Publish (and Publish changes) from the bar
// or the banner, a campaign's first Publish from its confirm, a campaign's Unpublish, End and
// Delete, Undo, Discard changes, and the Donation page's Reset to default. named here, where both
// editors' components and `publish.ts`, `end.ts` and `reset.ts` in `$lib/server/pages/`, which read
// them, import them from.

export const PUBLISH_FORM_ID = 'page-publish';
export const FIRST_PUBLISH_FORM_ID = 'page-first-publish';
/** a campaign's alone: the Donation page is always live and names no such form. */
export const UNPUBLISH_FORM_ID = 'page-unpublish';
/** a campaign's alone, for a campaign live or unpublished. */
export const END_FORM_ID = 'page-end';
/** a campaign's alone, for a campaign never published. */
export const DELETE_FORM_ID = 'page-delete';
export const UNDO_FORM_ID = 'page-undo';
export const DISCARD_FORM_ID = 'page-discard';
/** the Donation page's alone: a campaign's editor has no Reset and names no such form. */
export const RESET_FORM_ID = 'page-reset';

/** the presses both editors carry; a campaign's carries `FIRST_PUBLISH_FORM_ID` besides. */
export const PUBLISH_FORMS = [PUBLISH_FORM_ID, UNDO_FORM_ID, DISCARD_FORM_ID] as const;

/**
 * the first Publish's one box: a program's id, which the campaign's gifts are then pinned to, or
 * the draft's own program mode — `none` or `choice` — kept as it is.
 */
export const GIFTS_GO_TO = 'gifts_go_to';
