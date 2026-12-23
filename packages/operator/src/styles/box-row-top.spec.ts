import { describe, expect, it } from 'vitest';
import { rulesIn, sheet } from './sheet-rule.testing';

// a field's box stands at the top of its row. in a `.adm-pair--side` from 44rem the two fields
// subgrid one set of rows, so the box row is as tall as the taller box: a payee's name beside a
// three-line mailing address. a box stretched to that row is a single line drawn three lines tall,
// with its text floating in the middle of it.

const css = sheet('adm.css');

describe("a field's box row", () => {
	it('places every box at the top of the row rather than stretching it to the row', () => {
		const boxRow = rulesIn(css).filter(({ selector }) =>
			/^\.adm-field\s*> :is\(\s*\.adm-input, \.adm-field__box,/.test(selector)
		);
		expect(boxRow).toHaveLength(1);
		expect(boxRow[0]?.stated.get('grid-row')).toBe('3');
		expect(boxRow[0]?.stated.get('align-self')).toBe('start');
	});
});
