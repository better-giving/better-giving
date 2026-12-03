import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stripComments } from './raw-values';
import { ruleOf, sheet } from './sheet-rule.testing';

// a table plane scrolls sideways inside the registry's frame (../components/data/DataTable.jsx,
// `ds-table-scroll` in ../registry/styles/table-css.css). a column head named only for a reader is
// an `.adm-vh` box, absolutely positioned (./base.css): unless the frame is its containing block,
// below the rail's width that block is the viewport, the frame's overflow clips nothing of it, and
// a head standing past the frame's edge widens the page itself.

const registry = stripComments(
	readFileSync(new URL('../registry/styles/table-css.css', import.meta.url), 'utf8')
);

describe('a table plane', () => {
	it('scrolls sideways in its own box', () => {
		expect(ruleOf(registry, '.ds-table-scroll').get('overflow-x')).toBe('auto');
	});

	it('is the containing block of the reader-only boxes inside it', () => {
		expect(ruleOf(registry, '.ds-table-scroll').get('position')).toBe('relative');
		expect(ruleOf(sheet('base.css'), '.adm-vh').get('position')).toBe('absolute');
	});
});
