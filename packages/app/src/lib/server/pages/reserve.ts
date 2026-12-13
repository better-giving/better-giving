import { firstStepHeight, type PageChoices } from '@better-giving/form/embed/reservation';
import type { FormConfig } from '@better-giving/form/v1';

// the height a donor page holds for its gift form before the element mounts, reckoned here on the
// server and handed to the page as two numbers in its loader data. `firstStepHeight` reads the
// form's own sheets as text (packages/form/src/styles/lengths.ts), and only a module under
// `$lib/server/**` imports it, so those sheets ride in the server build and never in the donor
// page's script. ../../donate/donate-form.tsx draws the box from the numbers and ../../donate/page.css
// picks between them at the page's `30rem`.

/** the gift form's first step on a donor page, in px, at the card's two widths there. */
export type GiftFormReserve = {
	/** the card on a phone, below the page's `30rem`. */
	readonly phone: number;
	/** the card from the page's `30rem` on. */
	readonly wide: number;
};

/**
 * the card's width from the page's `30rem` on: `--page-box` in ../../donate/page.css at a 16px root,
 * which is wide enough for the card's wide inset (../../donate/page-box.spec.ts). the Donation
 * page's profile column is wider still, and a step there stands no taller than at this width.
 */
export const WIDE_CARD_PX = 416;

/**
 * the card on a 375px phone: the viewport less a `--page-gutter` on each side
 * (../../donate/page.css), `0.5rem + 2.5cqi` at that width.
 */
export const PHONE_CARD_PX = 340.25;

/**
 * the first step `config` draws on a donor page, at both widths. `programOnPage` is set where the
 * page holds the program rather than the form: its own chooser (`pageDrawsChooser` in
 * $lib/page/chooser.ts) or a program page's own program. `openTribute` is set where the page mounts
 * the element with `open-tribute`, which only a page whose dedication switch is on does
 * (`opening` in ./view.ts).
 */
export function giftFormReserve(config: FormConfig, choices: PageChoices): GiftFormReserve {
	return {
		phone: firstStepHeight(config, choices, PHONE_CARD_PX),
		wide: firstStepHeight(config, choices, WIDE_CARD_PX)
	};
}
