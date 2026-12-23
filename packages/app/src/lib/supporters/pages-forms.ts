import { z } from 'zod';
import { SUPPORTER_HIDE_INPUT, SUPPORTER_SETTING_INPUT } from '$lib/supporters/input';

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
	saveSetting: 'supporter-setting',
	hide: 'supporter-page-hide',
	show: 'supporter-page-show'
} as const;

/**
 * the setting's schema: the deployer's save. each module that parses or mounts it states its own
 * `defineForm` (form-rules.spec.ts).
 */
export const SETTING_SCHEMA = SUPPORTER_SETTING_INPUT;
/** Hide's schema: its optional note and the page's id. */
export const HIDE_SCHEMA = SUPPORTER_HIDE_INPUT.extend({ [PAGE_ID_FIELD]: z.string() });
/** Show again's schema: the page's id. */
export const SHOW_SCHEMA = z.object({ [PAGE_ID_FIELD]: z.string() });
