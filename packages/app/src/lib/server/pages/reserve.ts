import { giftCurrency, methodInCurrency, openingCurrency } from '@better-giving/form/currency';
import { firstStepHeight } from '@better-giving/form/embed/reservation';
import {
	FREQUENCIES,
	type FormConfig,
	type FormCurrency,
	type Frequency,
	type PaymentMethod
} from '@better-giving/form/v1';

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

/**
 * the gap between the widths the scan reads before narrowing in on a change. a change that starts
 * and ends inside one gap, with the same height on both sides of it, goes unseen.
 */
const SCAN_PX = 4;

/** how close a step's `from` is found to the width its height starts at. */
const EDGE_PX = 1 / 64;

/**
 * a donor page mounts the element with neither `open-tribute` nor `open-monthly`;
 * `open-frequency` and `open-amount` are merged in `reckonReserve`.
 */
const AS_MOUNTED = { openTribute: false, openMonthly: false };

/** rails that take no repeating gift (`ONE_TIME_RAILS` in packages/form/src/value.ts). */
const ONE_TIME_RAILS: readonly PaymentMethod[] = ['venmo', 'daf', 'crypto', 'stock', 'ira_qcd'];

type ReserveOpening = {
	readonly frequency?: Frequency | undefined;
	readonly amountMinor?: number | undefined;
};

/** the first step `config` draws on a donor page, at every card width. */
export function giftFormReserve(config: FormConfig, opening?: ReserveOpening): GiftFormReserve {
	const key = reserveKey(config, opening);
	const held = RESERVES.get(key);
	if (held !== undefined) {
		// refresh insertion order so hot entries survive eviction when the cache fills.
		RESERVES.delete(key);
		RESERVES.set(key, held);
		return held;
	}
	const reserve = reckonReserve(config, opening);
	const [oldest] = RESERVES.keys();
	if (RESERVES.size >= RESERVES_HELD && oldest !== undefined) RESERVES.delete(oldest);
	RESERVES.set(key, reserve);
	return reserve;
}

/** how many reserves the process holds before it drops the least recently used entry. */
export const RESERVES_HELD = 256;

// a reserve is a pure derivation of its normalized key, the same in every process, so this holds
// no total, no raw donor value and nothing a write makes stale (AGENTS.md → Storage): a changed
// form is a new key.
const RESERVES = new Map<string, GiftFormReserve>();

function frequenciesOn(
	config: Pick<FormConfig, 'frequencies' | 'methodFrequencies'>,
	method: PaymentMethod
): readonly Frequency[] {
	const own = config.methodFrequencies?.[method] ?? config.frequencies;
	return own.filter(
		(frequency) =>
			config.frequencies.includes(frequency) &&
			(frequency === 'one_time' || !ONE_TIME_RAILS.includes(method))
	);
}

/** effective opening cadence matching `openingRail` in packages/form/src/embed/reservation.ts. */
function effectiveOpeningFrequency(
	config: FormConfig,
	opening: ReserveOpening | undefined
): Frequency | undefined {
	if (opening?.frequency !== undefined && config.frequencies.includes(opening.frequency)) {
		return opening.frequency;
	}
	return FREQUENCIES.find((offered) => config.frequencies.includes(offered));
}

/** whether the opening rail is `crypto` or `stock` (`openingRail` in packages/form/src/embed/reservation.ts and `restingRail` in packages/form/src/value.ts). */
function openingRailIsInKind(
	config: FormConfig,
	frequency: Frequency | undefined,
	currency: FormCurrency
): boolean {
	const oneTime = frequency === 'one_time';
	const hasCoin = oneTime && (config.coins?.length ?? 0) > 0;
	const atCadence = config.paymentMethods.filter((method) => {
		if (!frequenciesOn(config, method).includes(frequency ?? 'one_time')) return false;
		if (method === 'crypto') return hasCoin;
		return method === 'stock' ? oneTime : true;
	});
	const inCurrency = atCadence.filter((method) => methodInCurrency(method, currency).ok);
	const takes = inCurrency.length > 0 ? inCurrency : atCadence;
	const picked =
		takes.find((method) => method !== 'apple_pay' && method !== 'google_pay') ?? takes[0];
	return picked === 'crypto' || picked === 'stock';
}

/**
 * height equivalence class for `opening.amountMinor` matching `amountHeight` in
 * packages/form/src/embed/reservation.ts, so raw donor amounts cannot thrash `RESERVES`.
 */
function openingAmountKey(
	config: FormConfig,
	currency: FormCurrency,
	frequency: Frequency | undefined,
	amountMinor: number | undefined
): number | 'other' | null {
	if (amountMinor === undefined) return null;
	if (openingRailIsInKind(config, frequency, currency)) return null;
	const presets = currency.suggestedAmountsMinor;
	if (presets.length < 2) return null;
	if (!presets.includes(amountMinor)) return 'other';
	return amountMinor === Math.min(...presets) ? null : amountMinor;
}

/**
 * every part of `config` `firstStepHeight` reads
 * (packages/form/src/embed/reservation.ts), and nothing else, so a value it ignores, such as a
 * processor's key, never splits one form's reserve in two. a field the reckoning comes to read
 * joins this list, or two forms that differ in it share a reserve.
 */
function reserveKey(config: FormConfig, opening?: ReserveOpening): string {
	const openingCurrencyConfig = openingCurrency(config);
	const frequency = effectiveOpeningFrequency(config, opening);
	const amount = openingAmountKey(config, openingCurrencyConfig, frequency, opening?.amountMinor);
	return JSON.stringify([
		config.frequencies,
		config.currencies.length,
		giftCurrency(config).code,
		openingCurrencyConfig.code,
		openingCurrencyConfig.suggestedAmountsMinor,
		openingCurrencyConfig.amountLabels ?? null,
		openingCurrencyConfig.methods === undefined ? null : Object.keys(openingCurrencyConfig.methods),
		config.amountLabels ?? null,
		config.goal ?? null,
		config.program?.mode ?? null,
		config.paymentMethods,
		config.methodFrequencies ?? null,
		(config.coins?.length ?? 0) > 0,
		frequency ?? null,
		amount
	]);
}

function reckonReserve(config: FormConfig, opening?: ReserveOpening): GiftFormReserve {
	const choices = {
		...AS_MOUNTED,
		...(opening?.frequency === undefined ? {} : { openFrequency: opening.frequency }),
		...(opening?.amountMinor === undefined ? {} : { openAmountMinor: opening.amountMinor })
	};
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
	return { steps };
}
