import { describe, expect, it } from 'vitest';
import { regroup, type Typed } from './typed';

const USD = { code: 'USD' };

/** a text with `|` where the caret stands. */
function typed(marked: string): Typed {
	return { text: marked.replace('|', ''), caret: marked.indexOf('|') };
}

/** `after`, an edit of `before`, as the box then reads, caret marked. */
function box(before: string, after: string, locale = 'en-US', currency = USD): string {
	const { text, caret } = regroup(before, typed(after), locale, currency);
	return `${text.slice(0, caret)}|${text.slice(caret)}`;
}

/** `keys` pressed one after another at the end of an empty box. */
function pressed(keys: string, locale = 'en-US', currency = USD): string {
	return [...keys].reduce(
		(text, key) =>
			regroup(text, { text: text + key, caret: text.length + 1 }, locale, currency).text,
		''
	);
}

describe('regroup', () => {
	it.each([
		['1234567', '1,234,567'],
		['1234.5', '1,234.5'],
		['1234,5', '1234,5'],
		['25..50', '25.50'],
		['25.50.', '25.50'],
		['1,234,567', '1,234,567'],
		['0012', '0012']
	])('types %s as %s', (keys, reads) => {
		expect(pressed(keys)).toBe(reads);
	});

	it.each([
		['de-DE', '1234567', '1.234.567'],
		['de-DE', '1234,5', '1.234,5'],
		['hi-IN', '1234567', '12,34,567']
	])('groups as %s does', (locale, keys, reads) => {
		expect(pressed(keys, locale)).toBe(reads);
	});

	it('keeps the caret beside the digit it was beside', () => {
		expect(box('1,234', '19|,234')).toBe('19|,234');
		expect(box('19,234', '195|,234')).toBe('195|,234');
		expect(box('195,234', '1958|,234')).toBe('1,958|,234');
	});

	it('takes a deleted digit out without reading its group as cents', () => {
		expect(box('1,234', '1,23|')).toBe('123|');
		expect(box('1,234,567', '|,234,567')).toBe('|234,567');
	});

	it('puts back a separator deleted alone, with the caret past the digit before it', () => {
		expect(box('1,234', '1|234')).toBe('1|,234');
	});

	it('leaves the caret after a decimal point just typed', () => {
		expect(box('1,234', '1,234.|')).toBe('1,234.|');
	});

	it('reads a pasted amount through its sign and spaces', () => {
		expect(box('', '$ 1234567.50|')).toBe('1,234,567.50|');
	});

	it('leaves a box with no digit in it as it was typed', () => {
		expect(box('', '.|')).toBe('.|');
		expect(box('5', '|')).toBe('|');
	});
});
