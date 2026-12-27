import type { FormConfig } from '@better-giving/form/v1';
import type { Db } from '../db/client';
import { type GiftFormReserve, giftFormReserve } from '../pages/reserve';
import { readServedConfig } from '../pages/view';
import { withGoal } from './form-goal';
import {
	type PublishedConfigResult,
	processorsForForm,
	renderableConfig
} from './published-config';

/**
 * why no payment method can be drawn: the form's benefit fits no processor set up here, NOWPayments
 * is alone and has no coin, what staff chose leaves out every method ready here, or no method is
 * ready.
 */
export type NoMethod = 'benefit' | 'choice' | 'coins' | 'methods';

/** the form its editor draws, or the sentence for why there is none to draw. */
export type FormPreview =
	| { readonly kind: 'form'; readonly config: FormConfig; readonly reserve: GiftFormReserve }
	| {
			readonly kind: 'refused';
			readonly message: string;
			/** set where no payment method can be drawn. the editor words each of these itself. */
			readonly noMethod: NoMethod | null;
	  };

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
		const served = await readServedConfig(db, env, id, origin, {
			now: Date.now(),
			preview: true
		});
		const result = renderableConfig(served);
		// the config alone goes out: `result.form` holds the sites, which the card beside it reads for
		// itself.
		if (result.ok) {
			const config = await withGoal(db, result.form, result.config);
			return {
				kind: 'form',
				config,
				reserve: giftFormReserve(config, {
					programOnPage: false,
					openTribute: false,
					openMonthly: false
				})
			};
		}
		const { message, fix } = result.error;
		return {
			kind: 'refused',
			message: fix === undefined ? message : `${message} ${fix}`,
			noMethod: result.reason === 'payments_not_configured' ? noMethod(served) : null
		};
	} catch (e) {
		console.error('reading a donation form’s preview failed:', e);
		return { kind: 'refused', message: UNREAD, noMethod: null };
	}
}

function noMethod(served: PublishedConfigResult): NoMethod {
	if (!served.ok) return 'methods';
	if (served.served.choiceLeavesNone) return 'choice';
	const processors = processorsForForm(served);
	if (processors.length === 0) return 'benefit';
	return processors.every((name) => name === 'nowpayments') ? 'coins' : 'methods';
}
