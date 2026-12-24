import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// the donation box's column on the donor page, ./page.css's `--page-box`, against the card
// breakpoint in packages/form/src/styles/layout.css: below it the card draws its narrow shape, so a
// column narrower than the breakpoint draws the box cramped on a page that has the room. the two
// sheets are read as text; the form's is not in its `exports` map, so nothing imports it.

const read = (url: string) => readFileSync(new URL(url, import.meta.url), 'utf8');
const pageCss = read('./page.css');
const layoutCss = read('../../../../form/src/styles/layout.css');

describe('--page-box', () => {
	it('fits the wide card including both hairlines at a 16px root', () => {
		const breakpoint = /@container donate \(min-width: calc\((\d+(?:\.\d+)?)em - 2px\)\)/.exec(
			layoutCss
		);
		const box = /--page-box:\s*(\d+(?:\.\d+)?)rem;/.exec(pageCss);
		if (!breakpoint?.[1] || !box?.[1]) throw new Error('the breakpoint or --page-box moved');

		// the query subtracts the two hairlines to measure the content. the column holds the whole
		// card, and at a 16px root the card's em matches the page's rem.
		expect(Number(box[1])).toBeGreaterThanOrEqual(Number(breakpoint[1]));
	});
});
