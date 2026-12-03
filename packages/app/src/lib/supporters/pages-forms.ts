import { z } from 'zod';
import { defineForm } from '$lib/forms/definition';
import { SUPPORTER_HIDE_INPUT, SUPPORTER_SETTING_INPUT } from '$lib/supporters/input';

// the wire shapes of the Supporter pages tab of the Campaigns screen, stated once: the screen
// ($lib/admin/supporter-pages/) mounts each form and the action ($lib/server/supporters/screen.ts)
// parses the same statement.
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

/** the setting's form: the deployer's save, read by the route's action. */
export const SETTING = defineForm({
	id: SUPPORTER_PAGES_FORMS.saveSetting,
	schema: SUPPORTER_SETTING_INPUT
});
/** Hide, with its optional note. */
export const HIDE = defineForm({
	id: SUPPORTER_PAGES_FORMS.hide,
	schema: SUPPORTER_HIDE_INPUT.extend({ [PAGE_ID_FIELD]: z.string() })
});
/** Show again. */
export const SHOW = defineForm({
	id: SUPPORTER_PAGES_FORMS.show,
	schema: z.object({ [PAGE_ID_FIELD]: z.string() })
});
