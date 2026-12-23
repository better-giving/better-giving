import type { FormConfig } from '@better-giving/form/v1';
import type { Db } from '../db/client';
import { type GiftFormReserve, giftFormReserve } from '../pages/reserve';
import { asPublished, readServedConfig } from '../pages/view';
import { renderableConfig } from './published-config';

/** the form its editor draws, or the sentence for why there is none to draw. */
export type FormPreview =
	| { readonly kind: 'form'; readonly config: FormConfig; readonly reserve: GiftFormReserve }
	| { readonly kind: 'refused'; readonly message: string };

const UNREAD = 'The preview could not be loaded. Reload the page to try again.';

/**
 * a form's saved settings as its own served config, an inactive form's read as if it were active. a
 * read that fails takes the preview down and never the editor around it.
 */
export async function readFormPreview(
	db: Db,
	env: unknown,
	id: string,
	origin: string
): Promise<FormPreview> {
	try {
		const result = renderableConfig(
			await readServedConfig(db, env, id, origin, {
				now: Date.now(),
				drafted: (form) => asPublished(form, undefined)
			})
		);
		// the config alone: `result.form` holds the sites, which the card beside it reads for itself.
		if (result.ok) {
			const { config } = result;
			return {
				kind: 'form',
				config,
				reserve: giftFormReserve(config, { programOnPage: false, openTribute: false })
			};
		}
		const { message, fix } = result.error;
		return { kind: 'refused', message: fix === undefined ? message : `${message} ${fix}` };
	} catch (e) {
		console.error('reading a donation form’s preview failed:', e);
		return { kind: 'refused', message: UNREAD };
	}
}
