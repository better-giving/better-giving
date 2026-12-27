// an amount as a donor types it, grouped on every keystroke: `1234567` reads `1,234,567`, and the
// caret stays beside the digit it was beside.
//
// pure: the box and its caret are ./views.ts's, which hands both here and writes back what comes out.

import { type CurrencyUnit, decimalSymbol, readFigure } from './money';

/** a box's text and where the caret stands in it. */
export type Typed = { readonly text: string; readonly caret: number };

/** the digits before the decimal point as this locale groups them, latin as `parseMinor` reads them. */
function grouped(whole: string, locale: string): string {
	// past what a number holds exactly, and past any gift. a leading zero is one the donor typed.
	if (whole.length > 15 || /^0\d/.test(whole) || whole === '') return whole;
	try {
		return new Intl.NumberFormat(locale, { numberingSystem: 'latn' }).format(Number(whole));
	} catch {
		return whole;
	}
}

/** where in `text` the separators grouping put there stand, for a text this file wrote. */
function groupsIn(text: string, locale: string, currency: CurrencyUnit): ReadonlySet<number> {
	const { point } = readFigure(text, locale, currency);
	const decimal = point === '' ? -1 : text.lastIndexOf(point);
	return new Set(
		[...text].flatMap((char, at) => (/[.,]/.test(char) && at !== decimal ? [at] : []))
	);
}

/**
 * `next`, the box's text after an edit of `before`, grouped.
 *
 * the separators grouping put into `before` are taken out first, so `1,234` with its last digit
 * deleted is `123` and not the `1.23` its comma would be read as. one the donor typed stays as they
 * wrote it until the digits after it say what it is: `1,` is a decimal comma or the start of `1,000`.
 */
export function regroup(
	before: string,
	next: Typed,
	locale: string,
	currency: CurrencyUnit
): Typed {
	const { text, caret } = next;
	if (!/\d/.test(text)) return next;
	const ours = groupsIn(before, locale, currency);
	// what stands after the caret is what the edit left alone, and so is what the two texts start with.
	const kept = before.endsWith(text.slice(caret)) ? text.length - caret : 0;
	const room = Math.min(before.length, text.length) - kept;
	let same = 0;
	while (same < room && before[same] === text[same]) same += 1;
	const isOurs = (at: number) =>
		(at < same && ours.has(at)) ||
		(at >= text.length - kept && ours.has(at - text.length + before.length));

	const chars = [...text]
		.map((char, at) => ({ char, at }))
		.filter(({ char, at }) => /[\d.,]/.test(char) && !isOurs(at));
	const { whole, point, fraction } = readFigure(
		chars.map(({ char }) => char).join(''),
		locale,
		currency
	);
	// a decimal point typed as the character this locale groups with leaves the rest ungrouped, or the
	// box would read `1,234,5`.
	const plain = point !== '' && point !== decimalSymbol(locale);
	const written = `${plain ? whole : grouped(whole, locale)}${point}${fraction}`;

	// the caret goes after as many digits as it had before it, and after the decimal point if it was.
	const left = chars.filter(({ at }) => at < caret).map(({ char }) => char);
	const digits = left.filter((char) => /\d/.test(char)).length;
	const pastPoint = point !== '' && digits === whole.length && /[.,]/.test(left.at(-1) ?? '');
	let at = 0;
	for (let seen = 0; at < written.length && seen < digits; at += 1) {
		if (/\d/.test(written[at] ?? '')) seen += 1;
	}
	return { text: written, caret: pastPoint ? at + 1 : at };
}
