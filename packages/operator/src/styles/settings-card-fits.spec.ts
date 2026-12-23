import { describe, expect, it } from 'vitest';
import { ruleOf, sheet } from './sheet-rule.testing';

// a settings section's card holds to the 375px floor. the section's column is a grid track sized by
// its cards, so a card with a floor of its content's would widen the page.

const css = sheet('adm.css');

describe('a card in a settings section', () => {
	it('may shrink to the column rather than widen it', () => {
		expect(ruleOf(css, '.adm-settings > *').get('min-inline-size')).toBe('0');
	});
});
