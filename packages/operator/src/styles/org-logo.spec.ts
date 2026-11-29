import { describe, expect, it } from 'vitest';
import { ruleOf, rulesIn, sheet } from './sheet-rule.testing';

// the organisation's logo in the shell's head (../components/shell/Shell.jsx). ./base.css gives
// every image `height: auto`, which beats the `height` the markup states, so a 72px file draws
// 72px tall and a 480x320 one spills over the nav. the logo takes the block size of the box
// app-shell-css draws for it — nine of its spacing steps in the head, the same `calc` that sheet
// states — its width follows from the file's own ratio, and a file wider than the head is fitted
// inside it rather than cropped or stretched. app-shell-css 3.0.0 draws no mark on the rail, so
// there is one box to size, in the sidebar and the drawer alike.

const css = sheet('adm.css');

describe('the logo in the shell’s head', () => {
	const logo = ruleOf(css, '.adm-logo');

	it('takes the head’s block size, not its file’s', () => {
		expect(logo.get('block-size')).toBe('calc(var(--ds-spacing) * 9)');
	});

	it('takes its width from the file’s ratio, and never more than the head', () => {
		expect(logo.get('inline-size')).toBe('auto');
		expect(logo.get('max-inline-size')).toBe('100%');
	});

	it('fits a file the head cannot hold whole, rather than cropping or stretching it', () => {
		expect(logo.get('object-fit')).toBe('contain');
	});

	it('has no rail variant to size, the rail drawing no mark', () => {
		const railRules = rulesIn(css).filter(({ selector }) => selector.includes('adm-logo--rail'));

		expect(railRules).toEqual([]);
	});
});
