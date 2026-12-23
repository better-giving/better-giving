import { describe, expect, it } from 'vitest';
import { ruleOf, sheet } from './sheet-rule.testing';

// the donor list (packages/app/src/routes/_app.admin.donors._index.tsx), where it takes something
// other than the shared table's own look.

const css = sheet('adm.css');

describe('the donor list on a phone', () => {
	// table-css draws a table as wide as its content, its first column 11rem or more and its heads on
	// one line, which puts the last column past the frame's edge at 375px.
	it('holds its three columns to the frame', () => {
		const table = '.adm-donors--fit .adm-tableframe';
		expect(ruleOf(css, `${table} > table`).get('inline-size')).toBe('100%');
		expect(ruleOf(css, `${table} :is(th, td):not([colspan])`).get('min-inline-size')).toBe('0');
		expect(ruleOf(css, `${table} thead th`).get('white-space')).toBe('normal');
	});
});
