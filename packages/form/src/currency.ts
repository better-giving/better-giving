// the currencies a form takes gifts in: which one it opens on, what a donor may give in each, and
// which rail takes which. one table for both ends: the donation form's list of rails, and
// `parseQuoteRequest` in the app's `$lib/server/donations/quote-input.ts`, which refuses a quote
// pairing a rail with a currency it does not take.
//
// pure: imports the contract vocabulary and nothing else.

import {
	type FormConfig,
	type FormCurrency,
	type Frequency,
	MAX_CONTRIBUTION_MINOR,
	type PaymentMethod
} from './v1';

/**
 * the deployment's own currency, the first the config lists: what its goal, its tile captions and a
 * coin's estimate are in, whichever currency the donor gives in.
 */
export function giftCurrency(config: Pick<FormConfig, 'currencies'>): FormCurrency {
	return config.currencies[0];
}

/** the currency the form opens on: the one `openingCurrency` names, else the deployment's own. */
export function openingCurrency(
	config: Pick<FormConfig, 'currencies' | 'openingCurrency'>
): FormCurrency {
	return (
		config.currencies.find((offered) => offered.code === config.openingCurrency) ??
		giftCurrency(config)
	);
}

/**
 * the currency a draft gives money in: the pill's pick, or the one the form opens on. a coin gift is
 * valued in the deployment's own whatever the pill held, since that is the currency the estimate of
 * its quantity is made in (`EstimateAnswer` in ./v1.ts), so its quote and fee are priced there too.
 */
export function currencyGivenIn(
	config: Pick<FormConfig, 'currencies' | 'openingCurrency'>,
	draft: {
		readonly currency?: string | undefined;
		readonly unit?: { readonly kind: string } | undefined;
	}
): FormCurrency {
	if (draft.unit?.kind === 'coin') return giftCurrency(config);
	return (
		config.currencies.find((offered) => offered.code === draft.currency) ?? openingCurrency(config)
	);
}

/** `config` with its own currency, as a figure is written (`Priced` in ./unit.ts). */
export function asPriced<C extends Pick<FormConfig, 'currencies'>>(
	config: C
): C & { readonly currency: FormCurrency } {
	return { ...config, currency: giftCurrency(config) };
}

/** the smallest and the largest gift a form takes, in one currency's minor units. */
export type AmountBounds = Pick<FormConfig, 'minAmountMinor' | 'maxAmountMinor'>;

/** the bounds on a gift in `currency`: its own, or the form's where it states none. */
export function boundsIn(config: AmountBounds, currency: FormCurrency): AmountBounds {
	return {
		minAmountMinor: currency.minAmountMinor ?? config.minAmountMinor,
		maxAmountMinor: currency.maxAmountMinor ?? config.maxAmountMinor
	};
}

/** the largest contribution a quote takes in `currency`. */
export function maxContributionIn(currency: FormCurrency): number {
	return currency.maxContributionMinor ?? MAX_CONTRIBUTION_MINOR;
}

/** the caption under a suggested amount of `currency`, where it has one. */
export function amountLabelIn(
	config: Pick<FormConfig, 'currencies' | 'amountLabels'>,
	currency: FormCurrency,
	amountMinor: number
): string | undefined {
	const labels =
		currency.amountLabels ??
		(currency.code === giftCurrency(config).code ? config.amountLabels : undefined);
	return labels?.[String(amountMinor)];
}

/**
 * the rails that settle in US dollars alone: a US bank debit, Venmo, a donor-advised fund's grant
 * and an IRA custodian's distribution. every other rail takes whichever currency the form offers,
 * unless that currency's own `methods` leaves it out.
 */
export const USD_ONLY_METHODS = [
	'ach',
	'venmo',
	'daf',
	'ira_qcd'
] as const satisfies readonly PaymentMethod[];

/** the rails counted in a unit of their own, which no currency picked on the pill takes away. */
const IN_KIND_METHODS: readonly PaymentMethod[] = ['crypto', 'stock'];

/** why a rail cannot take a gift in a currency, as the drawer's disabled row states it. */
export type MethodCurrencyRefusal = 'usd_only' | 'not_in_currency';

export type MethodInCurrency =
	| { readonly ok: true }
	| { readonly ok: false; readonly reason: MethodCurrencyRefusal };

/** whether `method` takes a gift in `currency`. */
export function methodInCurrency(
	method: PaymentMethod,
	currency: Pick<FormCurrency, 'code' | 'methods'>
): MethodInCurrency {
	const usdOnly = (USD_ONLY_METHODS as readonly PaymentMethod[]).includes(method);
	if (usdOnly && currency.code.toUpperCase() !== 'USD') return { ok: false, reason: 'usd_only' };
	const { methods } = currency;
	return methods === undefined || method in methods || IN_KIND_METHODS.includes(method)
		? { ok: true }
		: { ok: false, reason: 'not_in_currency' };
}

/**
 * the most `method` takes in one payment of a gift made at `frequency`, any fee and contribution in
 * it, or `Infinity` where the currency states no limit.
 */
export function mostOn(
	currency: Pick<FormCurrency, 'methods'>,
	method: PaymentMethod,
	frequency: Frequency | undefined
): number {
	const limits = currency.methods?.[method];
	const most =
		frequency === undefined || frequency === 'one_time'
			? limits?.maxTotalMinor
			: Math.min(
					limits?.maxTotalMinor ?? Number.POSITIVE_INFINITY,
					limits?.maxRecurringTotalMinor ?? Number.POSITIVE_INFINITY
				);
	return most ?? Number.POSITIVE_INFINITY;
}

/**
 * the amount on the draft once the donor gives in `after` rather than `before`: a suggested amount
 * becomes the one in the same place among `after`'s own, or their last where it lists fewer, and a
 * typed one keeps its number, so 30 dollars becomes 30 yen. the digits `after` has no place for are
 * rounded half up.
 */
export function amountIn(
	amountMinor: number,
	before: { readonly currency: FormCurrency; readonly digits: number },
	after: { readonly currency: FormCurrency; readonly digits: number }
): number {
	const place = before.currency.suggestedAmountsMinor.indexOf(amountMinor);
	const suggested = after.currency.suggestedAmountsMinor;
	const same = place === -1 ? undefined : (suggested[place] ?? suggested.at(-1));
	return same ?? Math.round((amountMinor / 10 ** before.digits) * 10 ** after.digits);
}

/**
 * a currency's name in the plural, as the locale writes it inside a sentence: "US dollars", "euros".
 * the code where it has no name for it.
 */
export function currencyName(code: string, locale: string): string {
	try {
		const parts = new Intl.NumberFormat(locale, {
			style: 'currency',
			currency: code,
			currencyDisplay: 'name'
		}).formatToParts(0);
		return parts.find((piece) => piece.type === 'currency')?.value ?? code;
	} catch {
		return code;
	}
}
