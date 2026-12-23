import { giftCurrency } from '@better-giving/form/currency';
import { firstStepHeight, type PageChoices } from '@better-giving/form/embed/reservation';
import type { FormConfig } from '@better-giving/form/v1';

// the height a donor page holds for its gift form before the element mounts, reckoned here on the
// server and handed to the page in its loader data. `firstStepHeight` reads the form's own sheets
// as text (packages/form/src/styles/lengths.ts), and only a module under `$lib/server/**` imports
// it, so those sheets ride in the server build and never in the donor page's script.
//
// the step's height moves with the card's width: its cadences wrap, its captions wrap, its trigger's
// words wrap, and from the form's breakpoint the card takes its wider inset. so the
// height is reckoned across the widths the card is drawn at and handed over as steps, each the
// card width from which a height holds. ../../donate/donate-form.tsx writes them as container
// queries on the card's own column (`gift-form` in ../../donate/page.css), which is as wide as the
// card on every donor page, so no page's layout is modelled here.

/** a height the box holds from a card width on, in px, until the next step's. */
export type ReserveStep = {
	/** the card's inline size this height holds from; the first step's holds below it too. */
	readonly from: number;
	readonly height: number;
};

/** the gift form's first step on a donor page, in px, at every width the card is drawn. */
export type GiftFormReserve = {
	/** narrowest first, each `from` wider than the one before and each height unlike its neighbours'. */
	readonly steps: readonly ReserveStep[];
	/**
	 * the card layout's panel from the page's `60rem`, where the card draws no edge and no inset of
	 * its own: the step reckoned for `PANEL_CARD_PX`, which ../../donate/page.css takes the edge and
	 * the wide inset off.
	 */
	readonly panel: number;
};

/**
 * the narrowest card the steps start at. the browser spec holds the reckoning to the mounted card
 * from this width up ("the first step’s height, reckoned before it mounts" in
 * packages/form/src/element.browser.spec.ts). a narrower card takes the first step's height.
 */
export const NARROWEST_CARD_PX = 240;

/**
 * the widest card the steps reach: the page's `60rem`, a column no donor page's card is wider
 * than. a wider card takes the last step's height.
 */
export const WIDEST_CARD_PX = 960;

/** `--page-box` in ../../donate/page.css at a 16px root: the panel's column. */
export const WIDE_CARD_PX = 416;

/**
 * the card whose content box is the panel's column: `WIDE_CARD_PX` with the card's hairline
 * (`--_border`) and wide inset (`--_inset-wide`, packages/form/src/styles/tokens.css) on each side,
 * at a 16px root. ../../donate/page-box.spec.ts reads all three.
 */
export const PANEL_CARD_PX = 474;

/**
 * the gap between the widths the scan reads before narrowing in on a change. a change that starts
 * and ends inside one gap, with the same height on both sides of it, goes unseen.
 */
const SCAN_PX = 4;

/** how close a step's `from` is found to the width its height starts at. */
const EDGE_PX = 1 / 64;

/**
 * the first step `config` draws on a donor page, at every card width. `programOnPage` is set where
 * the page holds the program rather than the form: its own chooser (`pageDrawsChooser` in
 * $lib/page/chooser.ts) or a program page's own program. `openTribute` is set where the page mounts
 * the element with `open-tribute`, and `openMonthly` where it mounts it with `open-monthly`, which
 * only a page whose switch for each is on does (`opening` in ./view.ts).
 */
export function giftFormReserve(config: FormConfig, choices: PageChoices): GiftFormReserve {
	const key = reserveKey(config, choices);
	const held = RESERVES.get(key);
	if (held !== undefined) return held;
	const reserve = reckonReserve(config, choices);
	const [oldest] = RESERVES.keys();
	if (RESERVES.size >= RESERVES_HELD && oldest !== undefined) RESERVES.delete(oldest);
	RESERVES.set(key, reserve);
	return reserve;
}

/** how many reserves the process holds before it drops the one it reckoned longest ago. */
export const RESERVES_HELD = 256;

// a reserve is a pure derivation of its key, the same in every process, so this holds no total, no
// donor's value and nothing a write makes stale (AGENTS.md → Storage): a changed form is a new key.
const RESERVES = new Map<string, GiftFormReserve>();

/**
 * every part of `config` and `choices` `firstStepHeight` reads
 * (packages/form/src/embed/reservation.ts), and nothing else, so a value it ignores, such as a
 * processor's key, never splits one form's reserve in two. a field the reckoning comes to read
 * joins this list, or two forms that differ in it share a reserve.
 */
function reserveKey(config: FormConfig, choices: PageChoices): string {
	const gift = giftCurrency(config);
	return JSON.stringify([
		config.frequencies,
		config.currencies.length,
		gift.code,
		gift.suggestedAmountsMinor,
		config.amountLabels ?? null,
		config.program?.mode ?? null,
		config.paymentMethods,
		(config.coins?.length ?? 0) > 0,
		config.contribution !== undefined,
		config.sponsor?.legalName ?? null,
		choices.programOnPage,
		choices.openTribute,
		choices.openMonthly
	]);
}

function reckonReserve(config: FormConfig, choices: PageChoices): GiftFormReserve {
	const at = (card: number) => firstStepHeight(config, choices, card);
	const narrowest = at(NARROWEST_CARD_PX);
	const steps: ReserveStep[] = [{ from: NARROWEST_CARD_PX, height: narrowest }];
	// every change between `narrow`, drawn at `before`, and `wide`, drawn at `after`, halving the gap
	// until each change's width is found to `EDGE_PX`.
	const changes = (narrow: number, before: number, wide: number, after: number): void => {
		if (wide - narrow <= EDGE_PX) {
			steps.push({ from: wide, height: after });
			return;
		}
		const mid = (narrow + wide) / 2;
		const height = at(mid);
		if (height !== before) changes(narrow, before, mid, height);
		if (height !== after) changes(mid, height, wide, after);
	};
	let narrow = NARROWEST_CARD_PX;
	let before = narrowest;
	for (let wide = narrow + SCAN_PX; wide <= WIDEST_CARD_PX; wide += SCAN_PX) {
		const after = at(wide);
		if (after !== before) changes(narrow, before, wide, after);
		narrow = wide;
		before = after;
	}
	return { steps, panel: at(PANEL_CARD_PX) };
}
