import { describe, expect, it } from 'vitest';
import { ruleOf, sheet } from './sheet-rule.testing';

// the organization's logo in the shell's head (../components/shell/Shell.jsx). ./base.css gives
// every image `height: auto`, which beats the `height` the markup states, so a 72px file draws
// 72px tall. the logo is a 20px square, five of app-shell-css's spacing steps, whatever its file's
// shape.

const css = sheet('adm.css');

describe('the logo in the shell’s head', () => {
	const logo = ruleOf(css, '.adm-logo');

	it('is a square of its own size, which a long name beside it cannot squeeze', () => {
		expect(logo.get('block-size')).toBe('calc(var(--ds-spacing) * 5)');
		expect(logo.get('inline-size')).toBe('calc(var(--ds-spacing) * 5)');
		expect(logo.get('flex-shrink')).toBe('0');
	});

	it('crops a file that is not square', () => {
		expect(logo.get('object-fit')).toBe('cover');
	});
});
