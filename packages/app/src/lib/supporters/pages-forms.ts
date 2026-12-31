import { z } from 'zod';
import { SUPPORTER_END_INPUT } from '$lib/supporters/input';

// the wire shapes of the Supporter campaigns tab of the Campaigns screen, stated once: the ids and
// the schemas. the screen ($lib/admin/supporter-pages/) mounts and the action
// ($lib/server/supporters/screen.ts) parses a `defineForm` each states over them, since a form
// imported from another module reads as a form with no id (form-rules.spec.ts).
//
// pure and imports nothing from `$lib/server/**` or `$lib/admin/**`: a server module may not import
// the admin folder (no-screen-imports.spec.ts).

/** the name of the hidden box a row's form names its page in. */
export const PAGE_ID_FIELD = 'page_id';

/** the id each form on this screen posts in its `whichForm` box. */
export const SUPPORTER_PAGES_FORMS = {
	approve: 'supporter-page-approve',
	decline: 'supporter-page-decline',
	bulk: 'supporter-page-bulk',
	unblock: 'supporter-page-unblock',
	end: 'supporter-page-end'
} as const;

export const APPROVE_SCHEMA = z.object({ review_id: z.string().min(1) });
export const DECLINE_SCHEMA = SUPPORTER_END_INPUT.extend({
	...APPROVE_SCHEMA.shape,
	block: z.boolean().default(false)
});
export const BULK_SCHEMA = SUPPORTER_END_INPUT.extend({ ids: z.string().min(1).max(1000) });
export const UNBLOCK_SCHEMA = z.object({ email: z.string().min(1) });
export const END_SCHEMA = SUPPORTER_END_INPUT.extend({ [PAGE_ID_FIELD]: z.string().min(1) });
