// parsers for the `open-frequency` and `open-amount` attributes on `<bg-donate-form>`.
//
// pure: no DOM, no framework, no network. every invalid or unoffered value returns `undefined` so
// the element falls back to its own defaults without raising an error.

import { boundsIn, mostOn, openingCurrency } from './currency';
import { feeRuleIn } from './fee';
import { minorUnitDigits } from './money';
import { FREQUENCIES, type FormConfig, type Frequency } from './v1';
import { isWithinBounds, restingRail } from './value';

const FREQUENCY_ALIASES: Readonly<Record<string, Frequency>> = {
	one_time: 'one_time',
	'one-time': 'one_time',
	once: 'one_time',
	monthly: 'monthly',
	yearly: 'yearly',
	annual: 'yearly'
};

const STRICT_AMOUNT = /^\d+(?:\.\d+)?$/;

/**
 * maps an `open-frequency` attribute value to an offered `Frequency`, or `undefined` when absent,
 * unrecognised, or not offered by the form.
 */
export function parseOpeningFrequency(
	raw: string | null | undefined,
	offered: readonly Frequency[]
): Frequency | undefined {
	if (raw == null) return undefined;
	const key = raw.trim().toLowerCase();
	const mapped = Object.hasOwn(FREQUENCY_ALIASES, key) ? FREQUENCY_ALIASES[key] : undefined;
	return mapped !== undefined && offered.includes(mapped) ? mapped : undefined;
}

/**
 * parses an `open-amount` attribute value into exact minor units of the opening currency, or
 * `undefined` when malformed, more precise than the currency allows, outside the opening
 * currency's bounds, when the opening rail is crypto or stock, or when rejected by the opening
 * money rail's limit or rounding step.
 */
export function parseOpeningAmountMinor(
	raw: string | null | undefined,
	config: FormConfig,
	frequency?: Frequency,
	inKind?: { readonly coin: boolean; readonly stock: boolean }
): number | undefined {
	if (raw == null) return undefined;
	const trimmed = raw.trim();
	if (!STRICT_AMOUNT.test(trimmed)) return undefined;
	const currency = openingCurrency(config);
	const digits = minorUnitDigits(config.locale, currency);
	const [whole = '', fraction = ''] = trimmed.split('.');
	const significantWhole = whole.replace(/^0+/, '');
	if (significantWhole.length > 15 || fraction.length > digits) return undefined;
	const minor = Number(`${whole}${fraction.padEnd(digits, '0')}`);
	if (!Number.isSafeInteger(minor) || minor <= 0) return undefined;
	if (!isWithinBounds(minor, boundsIn(config, currency))) return undefined;
	const effectiveFrequency =
		frequency ?? FREQUENCIES.find((offered) => config.frequencies.includes(offered));
	const oneTime = config.frequencies.includes('one_time');
	const effectiveInKind = inKind ?? {
		coin: oneTime && config.paymentMethods.includes('crypto') && (config.coins?.length ?? 0) > 0,
		stock: oneTime && config.paymentMethods.includes('stock')
	};
	const rail = restingRail(config, effectiveFrequency, effectiveInKind, currency);
	if (rail === 'crypto' || rail === 'stock') return undefined;
	if (rail !== undefined) {
		if (minor > mostOn(currency, rail, effectiveFrequency)) return undefined;
		const rawStep = feeRuleIn(config.currencies, currency.code, rail)?.roundUpMinor;
		const step = rawStep !== undefined && rawStep > 1 ? rawStep : 1;
		if (minor % step !== 0) return undefined;
	}
	return minor;
}
