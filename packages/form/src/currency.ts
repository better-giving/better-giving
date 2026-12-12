// which rail takes a gift in which currency, as one table for both ends: the donation form's list
// of rails, and `parseQuoteRequest` in the app's `$lib/server/donations/quote-input.ts`, which
// refuses a quote pairing a rail with a currency it does not take.
//
// pure: imports the contract vocabulary and nothing else.

import type { FormConfig, FormCurrency, PaymentMethod } from './v1';

/** the currency a gift is given in: the first the config lists, which the form opens on. */
export function giftCurrency(config: Pick<FormConfig, 'currencies'>): FormCurrency {
	return config.currencies[0];
}

/** `config` with the code of its gift currency, as a figure is written (`Priced` in ./unit.ts). */
export function asPriced<C extends Pick<FormConfig, 'currencies'>>(
	config: C
): C & { readonly currency: string } {
	return { ...config, currency: giftCurrency(config).code };
}

/**
 * the rails that settle in US dollars alone: a US bank debit, Venmo, a donor-advised fund's grant
 * and an IRA custodian's distribution. every other rail takes whichever currency the form offers.
 */
export const USD_ONLY_METHODS = [
	'ach',
	'venmo',
	'daf',
	'ira_qcd'
] as const satisfies readonly PaymentMethod[];

/** why a rail cannot take a gift in a currency, as the drawer's disabled row states it. */
export type MethodCurrencyRefusal = 'usd_only';

export type MethodInCurrency =
	| { readonly ok: true }
	| { readonly ok: false; readonly reason: MethodCurrencyRefusal };

/** whether `method` takes a gift in `currency`, an ISO 4217 code in either case. */
export function methodInCurrency(method: PaymentMethod, currency: string): MethodInCurrency {
	const usdOnly = (USD_ONLY_METHODS as readonly PaymentMethod[]).includes(method);
	return usdOnly && currency.toUpperCase() !== 'USD'
		? { ok: false, reason: 'usd_only' }
		: { ok: true };
}
