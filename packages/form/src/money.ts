// minor units as a donor reads them, and back again.
//
// every figure this component paints comes through here: the tile amounts, the receipt rows, the
// total on the control that spends it. one module, so the button and the fee line cannot state
// the same amount two ways.
//
// there is one deliberate second way and it is stated here rather than discovered: a preset tile
// drops a fraction that is all zeroes, and every other figure keeps it in a currency the locale
// writes with decimals. a tile is an offer and a receipt row is a statement, and `formatOffer` and
// `formatBareOffer` below are the only entry points that may be used for the first. the bounds the
// amount sentence names are offers too — what the org will accept, not
// what anyone is charged. a figure a donor is charged goes through `formatMinor` or `formatBare`.
//
// `formatFigure` is a third way and is not a third precision: it is the offer's, without the
// currency, for the box that carries its currency as marks around itself. `formatBare` and
// `formatBareOffer` are the statement and the offer again for a tile or a row, which leave out a
// currency this locale writes as its code alone: `25,000,000`, with the code stated once beside the
// total and in the button.
//
// the currency and the locale are untrusted JSON. they arrive from `/api/v1` into code running on
// a stranger's page, and `Intl.NumberFormat` throws a `RangeError` on a currency that is not a
// three-letter code or a locale tag it cannot parse. a throw here would stop a donation form from
// rendering at all, so every entry point degrades instead: the org's own locale, then `en-US`,
// then a plain decimal with the code in front of it.
//
// the number of minor units is the currency's, never two. `USD` divides by 100, `JPY` by 1 and
// `KWD` by 1000. a `CurrencyUnit` that states its own `decimals` is read by them, since a payment
// service counts some currencies otherwise than `Intl` does (`FormCurrency.decimals` in ./v1.ts); for
// one that does not, the exponent is read back off the resolved formatter.
//
// imports nothing. this file is in the same directory as ./v1.ts and under the same rule: no
// framework, no DOM, no network.
//
// `../package.json` exports this module as `./money`. a deployment's screens that state these same
// figures take them from here rather than formatting them themselves, because of the deliberate
// second precision above: an offer and a statement round differently, and that distinction only
// holds while there is one module deciding it.

/**
 * a currency as a figure in it is written: its ISO 4217 code, or the code with the number of decimals
 * its minor unit stands for (`FormCurrency` in ./v1.ts).
 */
export type CurrencyUnit = string | { readonly code: string; readonly decimals?: number };

/** a unit's ISO 4217 code, in the case it was given. */
export function codeOf(currency: CurrencyUnit): string {
	return typeof currency === 'string' ? currency : currency.code;
}

/** the resolved formatters, keyed by the pair that produced them. */
const FORMATTERS = new Map<string, Intl.NumberFormat | null>();

/**
 * a currency formatter for this locale, or `null` when neither it nor the fallback can be built.
 *
 * tries the org's locale first, then `en-US` with the same currency — a locale tag this project
 * cannot parse is a formatting preference, while the currency is the unit the money is in, so the
 * locale is what gets dropped. both failing means the currency itself is unusable.
 *
 * `fraction` is how many decimals the figure is written with, the currency's own where it is absent,
 * and it is part of the key: a statement and an offer are different formatters for the same pair.
 */
function formatterFor(
	locale: string,
	currency: string,
	fraction?: number
): Intl.NumberFormat | null {
	const options = {
		style: 'currency',
		currency,
		minimumFractionDigits: fraction,
		maximumFractionDigits: fraction
	} as const;
	const key = `${locale} ${currency} ${fraction ?? ''}`;
	const cached = FORMATTERS.get(key);
	if (cached !== undefined) return cached;

	let formatter: Intl.NumberFormat | null;
	try {
		formatter = new Intl.NumberFormat(locale, options);
	} catch {
		try {
			formatter = new Intl.NumberFormat('en-US', options);
		} catch {
			formatter = null;
		}
	}
	FORMATTERS.set(key, formatter);
	return formatter;
}

/**
 * how many minor units make one major unit, as a power of ten.
 *
 * two for most currencies, zero for `JPY`, three for `KWD`: the unit's own `decimals`, else what the
 * formatter resolves, because an assumed two is what turns a ¥2,500 gift into ¥25.
 */
export function minorUnitDigits(locale: string, currency: CurrencyUnit): number {
	if (typeof currency !== 'string' && currency.decimals !== undefined) return currency.decimals;
	return localeDigits(locale, codeOf(currency));
}

/** the decimals a statement writes a whole amount with: the locale's, or the unit's where fewer. */
export function shownDigits(locale: string, currency: CurrencyUnit): number {
	return Math.min(minorUnitDigits(locale, currency), localeDigits(locale, codeOf(currency)));
}

/** the decimals this locale writes the currency with. */
function localeDigits(locale: string, code: string): number {
	const formatter = formatterFor(locale, code);
	if (formatter === null) return 2;
	const { maximumFractionDigits: digits } = formatter.resolvedOptions();
	return typeof digits === 'number' && Number.isInteger(digits) && digits >= 0 ? digits : 2;
}

/**
 * one major unit of the currency in minor units: 100 for `USD`, 1 for `JPY`, 1000 for `KWD`. in the
 * deployment's own currency it is the smallest difference in what a donor pays worth stating
 * (`worthStating` in ./methods.ts).
 */
export function oneMajorUnit(locale: string, currency: CurrencyUnit): number {
	return 10 ** minorUnitDigits(locale, currency);
}

/** which of the two precisions a figure is written with: a statement keeps a zero fraction. */
type Precision = 'statement' | 'offer';

/**
 * a figure in the pieces `Intl` writes it in, the currency's among them, or `null` where it cannot
 * be: a currency no formatter takes.
 *
 * a real fraction is written with every decimal the currency has. a zero one goes from an offer, and
 * from a statement in a currency this locale writes none for: `IDR 28,320,000`, counted in
 * hundredths by the payment service and never written with them.
 */
function pieces(
	amountMinor: number,
	locale: string,
	currency: CurrencyUnit,
	precision: Precision
): Intl.NumberFormatPart[] | null {
	const code = codeOf(currency);
	const digits = minorUnitDigits(locale, currency);
	const unit = 10 ** digits;
	const whole = precision === 'offer' ? 0 : shownDigits(locale, currency);
	const formatter = formatterFor(locale, code, amountMinor % unit === 0 ? whole : digits);
	return formatter?.formatToParts(amountMinor / unit) ?? null;
}

function written(
	amountMinor: number,
	locale: string,
	currency: CurrencyUnit,
	precision: Precision
): string {
	if (!Number.isFinite(amountMinor)) return '';
	const parts = pieces(amountMinor, locale, currency, precision);
	if (parts !== null) return parts.map((piece) => piece.value).join('');
	const digits = minorUnitDigits(locale, currency);
	const unit = 10 ** digits;
	const fraction = precision === 'offer' && amountMinor % unit === 0 ? 0 : digits;
	return `${codeOf(currency)} ${(amountMinor / unit).toFixed(fraction)}`;
}

/**
 * a minor-unit amount as the donor's own currency string.
 *
 * a non-finite input yields an empty string rather than `NaN` on a screen asking
 * for money — the caller renders nothing, which is recoverable, instead of a figure that is not
 * one.
 */
export function formatMinor(amountMinor: number, locale: string, currency: CurrencyUnit): string {
	return written(amountMinor, locale, currency, 'statement');
}

/**
 * a minor-unit amount as a preset tile offers it: `formatMinor`'s figure with a zero fraction gone.
 *
 * a tile is an offer and a receipt row is a statement, which is the whole of the split. `$25.00` on
 * a shortcut past the free entry states a precision the org never offered, and states it four
 * glyphs wide on the narrowest box on the card; `$25.00` on the line a donor is charged against is
 * the amount leaving their account. an amount that carries real cents keeps them either way, so a
 * `$27.50` tile is unchanged.
 *
 * the exponent is the currency's, as it is everywhere in this file: what comes off a `KWD` figure
 * is three digits and what comes off a `JPY` one is nothing at all.
 */
export function formatOffer(amountMinor: number, locale: string, currency: CurrencyUnit): string {
	return written(amountMinor, locale, currency, 'offer');
}

/** whether this locale writes the currency with a sign (`$`, `NT$`) rather than its code (`CHF`). */
export function hasSign(locale: string, currency: CurrencyUnit): boolean {
	return currencySymbol(locale, currency) !== codeOf(currency).toUpperCase();
}

/**
 * `formatMinor`'s figure for a row or a tile that stands among others in one currency: with its sign
 * where it has one, and the number alone where all there is to write is the code.
 */
export function formatBare(amountMinor: number, locale: string, currency: CurrencyUnit): string {
	return bare(amountMinor, locale, currency, 'statement');
}

/** `formatOffer`'s figure the way `formatBare` writes one. */
export function formatBareOffer(
	amountMinor: number,
	locale: string,
	currency: CurrencyUnit
): string {
	return bare(amountMinor, locale, currency, 'offer');
}

function bare(
	amountMinor: number,
	locale: string,
	currency: CurrencyUnit,
	precision: Precision
): string {
	const parts = Number.isFinite(amountMinor)
		? pieces(amountMinor, locale, currency, precision)
		: null;
	if (parts === null || hasSign(locale, currency)) {
		return written(amountMinor, locale, currency, precision);
	}
	return parts
		.filter((piece) => piece.type !== 'currency')
		.map((piece) => piece.value)
		.join('')
		.trim();
}

/**
 * a minor-unit amount as the figure alone, for the one box that carries its currency elsewhere.
 *
 * the amount entry draws the symbol and the code as marks at either end of itself (../views.ts), so
 * a figure written into it through `formatMinor` or `formatOffer` above would state the currency
 * twice — and would state it in the middle of a value a donor is about to edit.
 *
 * an offer's precision rather than a statement's, for the same reason a tile has it: what a press on
 * a `$25` tile writes here is `25`, which is what a donor typing that amount would have written. it
 * is `Intl` rather than a `toFixed`, so the decimal character is the locale's — `parseMinor` below
 * reads back exactly what this writes, in every locale it writes it for, and "writes a figure the
 * box itself would read back" in ../element.dom.spec.ts is the round trip.
 *
 * grouped as a tile is, which is also how the box groups what a donor types into it (./typed.ts).
 *
 * degrades the way every entry point in this file does: a locale `Intl` cannot parse falls to
 * `en-US`, and a currency it cannot parse falls to a plain decimal — with no code in front of it
 * here, because a code inside this box is the thing the split exists to avoid.
 */
export function formatFigure(amountMinor: number, locale: string, currency: CurrencyUnit): string {
	if (!Number.isFinite(amountMinor)) return '';
	const digits = minorUnitDigits(locale, currency);
	const unit = 10 ** digits;
	const major = amountMinor / unit;
	const fraction = amountMinor % unit === 0 ? 0 : digits;
	const options = {
		// latin digits, whatever the locale's own numbering system is, because `parseMinor` below
		// reads `\d` and `\d` is `[0-9]` — a figure written into the box in Arabic-Indic digits is
		// one the box cannot read back, and the amount would be taken as `null` on the keystroke
		// after. this is the one entry point in this file whose output is read again rather than
		// only shown, so it is the only one that asks.
		numberingSystem: 'latn',
		minimumFractionDigits: fraction,
		maximumFractionDigits: digits
	} as const;
	try {
		return new Intl.NumberFormat(locale, options).format(major);
	} catch {
		try {
			return new Intl.NumberFormat('en-US', options).format(major);
		} catch {
			return major.toFixed(fraction);
		}
	}
}

/**
 * the symbol this locale writes the currency with, or the code itself where it writes no symbol.
 *
 * the free entry's leading mark, and the reason it is conditional: `en-US` writes `USD` as `$` and
 * `CHF` as `CHF`, so a card that drew this at the start of the box and the code at the end of it
 * would state the currency twice on the currencies with no symbol of their own. ../views.ts draws
 * the mark only where the two differ.
 */
export function currencySymbol(locale: string, currency: CurrencyUnit): string {
	const code = codeOf(currency).toUpperCase();
	const formatter = formatterFor(locale, codeOf(currency));
	if (formatter === null) return code;
	return formatter.formatToParts(0).find((piece) => piece.type === 'currency')?.value ?? code;
}

/**
 * the character this locale writes a decimal point with, in the digits the box is read in.
 *
 * `latn` for the reason `formatFigure` above states it: this answer is compared against what came
 * out of a text box, and `parseMinor` below has already stripped everything but `[\d.,]` from that.
 * a locale whose own numbering system is not latin writes a decimal separator this comparison can
 * never see — `ar-KW` writes `٫` — so asked without it, the tie-break below reads every `KWD` amount
 * carrying thousandths as a thousands group, which is a gift a thousand times the one that was
 * written.
 *
 * `.` when the locale cannot be parsed, which is the same direction `formatMinor` degrades in.
 */
export function decimalSymbol(locale: string): string {
	try {
		const parts = new Intl.NumberFormat(locale, { numberingSystem: 'latn' }).formatToParts(1000.5);
		return parts.find((piece) => piece.type === 'decimal')?.value ?? '.';
	} catch {
		return '.';
	}
}

/**
 * the digits and separators in `text` as the amount `parseMinor` below reads: the digits before the
 * decimal point, the ones after it, and the character it was written with, `''` where there is none.
 */
export function readFigure(
	text: string,
	locale: string,
	currency: CurrencyUnit
): { readonly whole: string; readonly point: string; readonly fraction: string } {
	const cleaned = text.replace(/[^\d.,]/g, '');
	const last = Math.max(cleaned.lastIndexOf('.'), cleaned.lastIndexOf(','));
	const tail = last === -1 ? '' : cleaned.slice(last + 1);
	const point = cleaned[last] ?? '';
	const decimal = decimalSymbol(locale);
	// a separator written more than once groups where at most three digits follow the last of them
	// and each run between two is a group long: three, or the two some locales group by where it is
	// not this locale's decimal point. otherwise it is a decimal point pressed again, and the first
	// of them is the one meant: `25..50` is 25.50.
	const between = last === -1 ? [] : cleaned.split(point).slice(1, -1);
	const grouping =
		between.length > 0 &&
		tail.length <= 3 &&
		between.every((group) => group.length === 3 || (group.length === 2 && point !== decimal));
	// a currency written with no decimals has none to point at.
	const pointless = shownDigits(locale, currency) === 0;
	const groups =
		last === -1 ||
		grouping ||
		(between.length === 0 && /^\d{3}$/.test(tail) && (pointless || point !== decimal));
	const digits = (part: string) => part.replace(/[.,]/g, '');
	if (groups) return { whole: digits(cleaned), point: '', fraction: '' };
	const at = cleaned.indexOf(point);
	return { whole: digits(cleaned.slice(0, at)), point, fraction: digits(cleaned.slice(at + 1)) };
}

/**
 * what a donor typed, as minor units, or `null` when it is not an amount.
 *
 * what follows the separator decides, and the locale breaks the one tie. the field takes
 * `inputmode="decimal"`, so what arrives is whatever the donor's own keyboard offers on a page
 * that may be in a different language from their phone: `1,234.56` and `1.234,56` both turn up,
 * and so does `25,79` from a German donor on an English page. so a separator with one, two or
 * four-plus digits behind it is a decimal point whatever character it is — no thousands group is
 * ever that long — unless the same one stands earlier too, where `readFigure` above tells a group
 * from a point pressed twice. of those that stand once, only a separator with exactly three digits
 * behind it is ambiguous. in a currency written with no decimals it groups, and otherwise that one
 * case asks the locale which character it
 * writes a decimal point with, which is what tells `25.005` and `1,000` apart in `en-US` and `25,005`
 * and `1.000` apart in `de-DE`.
 *
 * the tie-break matters in the expensive direction: read as thousands, `25.005` would send
 * `SET_AMOUNT` a gift a thousand times the one the donor typed.
 *
 * rounds the halfway case up, exactly as the fee gross-up in ./fee.ts does, so that a donor who
 * types more precision than the currency has is never charged less than they wrote.
 *
 * returns `null` rather than throwing or coercing. this feeds `SET_AMOUNT`, and a `NaN` reaching
 * the flow is an amount the bounds check in ./value.ts would let through as a comparison that is
 * false in both directions.
 */
export function parseMinor(text: string, locale: string, currency: CurrencyUnit): number | null {
	const { whole, fraction } = readFigure(text, locale, currency);
	if (whole.length === 0 && fraction.length === 0) return null;

	const digits = minorUnitDigits(locale, currency);
	const padded = fraction.padEnd(digits, '0');
	const minor = Number(`${whole.length === 0 ? '0' : whole}${padded.slice(0, digits)}`);
	if (!Number.isSafeInteger(minor)) return null;

	const dropped = padded[digits];
	return dropped !== undefined && Number(dropped) >= 5 ? minor + 1 : minor;
}
