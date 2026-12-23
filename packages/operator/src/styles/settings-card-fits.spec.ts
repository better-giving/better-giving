import { describe, expect, it } from 'vitest';
import { ruleOf, rulesIn, sheet } from './sheet-rule.testing';

// a settings section's card holds to the 375px floor. the section's column is a grid track sized by
// its cards, so a card with a floor of its content's would widen the page.

const css = sheet('adm.css');

describe('a card in a settings section', () => {
	it('may shrink to the column rather than widen it', () => {
		expect(ruleOf(css, '.adm-settings > *').get('min-inline-size')).toBe('0');
	});
});

// a row of tabs scrolls inside its own box only if everything above it may be narrower than it.
describe('the blocks around a row of tabs', () => {
	it.each([
		".adm-stack:has(> [data-scope='tabs'][data-part='root'])",
		"[data-scope='tabs'][data-part='root']"
	])('may shrink to the column: %s', (selector) => {
		const rule = rulesIn(css).find((it) => it.selector.split(', ').includes(selector));
		expect(rule?.stated.get('min-inline-size')).toBe('0');
	});
});

// a chosen name does not wrap, so a field sized by its content would be as wide as the longest one.
describe('the field around a select', () => {
	it('may shrink to its place, and cuts the chosen name instead', () => {
		expect(ruleOf(css, '.adm-field:has(> .adm-selectwrap)').get('grid-template-columns')).toBe(
			'minmax(0, 1fr)'
		);
	});
});
