import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stripComments } from './raw-values';
import { ruleOf, rulesIn, sheet } from './sheet-rule.testing';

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

	it('wraps its empty sentence, which sits in a cell the registry keeps on one line', () => {
		// `white-space` inherits, so the sentence (`.adm-table__note`, DataTable's span row) takes the
		// cell's `nowrap` unless it states its own, and runs past a phone's frame.
		expect(ruleOf(registry, '.ds-table-scroll :is(th, td)').get('white-space')).toBe('nowrap');
		expect(ruleOf(sheet('adm.css'), '.adm-table__note').get('white-space')).toBe('normal');
	});

	it('draws the unpinned frame’s first column as a static cell, undoing the registry’s pin', () => {
		// DataTable writes `adm-tableframe--unpinned` when the first column cannot fit beside the
		// rest; happy-dom has no cascade, so this rule is what takes the pin back.
		expect(
			ruleOf(sheet('adm.css'), '.adm-tableframe--unpinned :is(th, td):first-child').get('position')
		).toBe('static');
	});

	describe('wears one focus ring, the registry’s outline', () => {
		// `adm-tableframe` is the class DataTable writes beside the registry's on the frame. base.css
		// rings every `:focus-visible` with a shadow under a transparent outline; the frame keeps the
		// registry's outline and loses the shadow, and that holds only while the layers read in order.
		it('has the outline in the registry sheet', () => {
			const ring = ruleOf(registry, '.ds-table-scroll:focus-visible');
			expect(ring.get('outline')).toBe('2px solid var(--ring)');
		});

		it('has the shadow ring base.css draws on every focus, and no shadow on the frame', () => {
			const base = rulesIn(sheet('base.css')).find(({ selector }) =>
				selector.startsWith(':focus-visible')
			);
			expect(base?.stated.get('box-shadow')).toBe(
				'0 0 0 var(--admin-focus-width) var(--admin-focus-ring)'
			);
			expect(ruleOf(sheet('adm.css'), '.adm-tableframe').get('box-shadow')).toBe('none');
		});

		// the deployed entry and the gallery's, which draws DataTable's previews.
		it.each([
			['app', '../../../app/src/app.css'],
			['gallery', '../../../gallery/src/app.css']
		])('reads the registry sheet and adm.css after base.css in the %s entry sheet', (_, path) => {
			const entry = stripComments(readFileSync(new URL(path, import.meta.url), 'utf8'));
			const order = /@layer\s+([^;]+);/.exec(entry)?.[1]?.split(/\s*,\s*/) ?? [];
			expect(order).toEqual(['tokens', 'reset', 'base', 'registry', 'elements', 'layout']);
			expect(entry).toContain(
				"@import '@better-giving/operator/registry/styles/table-css.css' layer(registry);"
			);
			expect(sheet('base.css')).toMatch(/@layer base\s*\{/);
			expect(sheet('adm.css')).toMatch(/@layer elements\s*\{/);
		});
	});
});
