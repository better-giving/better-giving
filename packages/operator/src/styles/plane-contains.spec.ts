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

/** a declared value with the whitespace a reflow moves inside parentheses removed. */
const tight = (value: string | undefined) => value?.replace(/\(\s+/g, '(').replace(/\s+\)/g, ')');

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

	it('keeps the first column pinned and caps it at the frame less 8rem, wrapping a long value', () => {
		// the registry's rules, read from its copy: DataTable adds nothing over them.
		const firsts = rulesIn(registry).filter(
			({ selector }) =>
				selector.startsWith('.ds-table-scroll') && selector.includes(':is(th, td):first-child:not(')
		);
		const table = rulesIn(registry).find(
			({ selector, stated }) =>
				selector === '.ds-table-scroll > .ds-table' && stated.has('inline-size')
		);
		expect(table?.stated.get('inline-size')).toBe('max-content');
		expect(firsts.length).toBeGreaterThan(0);
		const stated = (property: string) => firsts.find((rule) => rule.stated.has(property));
		expect(stated('position')?.stated.get('position')).toBe('sticky');
		// `cqi` reads the nearest inline-size container, which is the frame.
		expect(ruleOf(registry, '.ds-table-scroll').get('container-type')).toBe('inline-size');
		const cap = stated('overflow-wrap');
		expect(cap?.stated.get('overflow-wrap')).toBe('anywhere');
		expect(cap?.stated.get('white-space')).toBe('normal');
		// 32 steps is 8rem, 44 is 11rem: the frame less 8rem, never under 11rem.
		expect(tight(cap?.stated.get('max-inline-size'))).toBe(
			'max(calc(var(--ds-spacing) * 44), calc(100cqi - var(--ds-spacing) * 32))'
		);
		// a table with an actions column pins its last column too, and leaves it 20rem (80 steps).
		const pinEnd = firsts.find(({ selector }) =>
			selector.startsWith('.ds-table-scroll-pin-end > .ds-table :is(th, td):first-child:not(')
		);
		expect(tight(pinEnd?.stated.get('max-inline-size'))).toBe(
			'max(calc(var(--ds-spacing) * 44), calc(100cqi - var(--ds-spacing) * 80))'
		);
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

	describe('lines its add row up with the registry rows above it', () => {
		// `.adm-table__add` sits in the frame under the table and outside it, where the registry's
		// `--ds-*` steps (declared on `.ds-table`) do not reach, so it reads the operator tokens that
		// equal them. no operator sheet sets `--ds-rem`, so the registry's steps read its 1rem fallback.
		const tokens = sheet('tokens.css');
		/** a token's value in tokens.css, each `var()` onto another token followed to its end. */
		const resolved = (value: string): string => {
			const name = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
			const next = name && tokens.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1]?.trim();
			return next ? resolved(next) : value;
		};
		/** a registry step, `calc(N * var(--ds-rem, 1rem))`, in rem. */
		const step = (name: string): number => {
			const value = ruleOf(registry, '.ds-table').get(name) ?? '';
			return Number(/^calc\(([\d.]+) \* var\(--ds-rem, 1rem\)\)$/.exec(value)?.[1]);
		};
		const add = ruleOf(sheet('adm.css'), '.adm-table__add');
		const hovered = rulesIn(sheet('adm.css')).find(({ selector }) =>
			selector.startsWith('.adm-table__add:hover')
		);

		it('starts its mark on the line the cells’ text starts on', () => {
			const cell = ruleOf(registry, '.ds-table :is(th, td)').get('padding');
			expect(cell).toBe('calc(var(--ds-spacing) * 3) calc(var(--ds-spacing) * 4)');
			const inline = add.get('padding')?.split(' ')[1] ?? '';
			expect(resolved(inline)).toBe(`${4 * step('--ds-spacing')}rem`);
		});

		it('starts the empty sentence on the line the cells’ text starts on', () => {
			const cell = ruleOf(registry, '.ds-table :is(th, td)').get('padding') ?? '';
			const inline = cell.slice(cell.lastIndexOf(' calc(') + 1);
			expect(inline).toBe('calc(var(--ds-spacing) * 4)');
			expect(
				ruleOf(sheet('adm.css'), '.adm-table__note').get('padding')?.endsWith(` ${inline}`)
			).toBe(true);
		});

		it('sets its label at the rows’ size', () => {
			expect(ruleOf(registry, '.ds-table tbody tr').get('font-size')).toBe('var(--ds-text-sm)');
			expect(resolved(add.get('font-size') ?? '')).toBe(`${step('--ds-text-sm')}rem`);
		});

		it('fills on the step a hovered row fills on', () => {
			// the inset covers the whole row. the cells carry the same fill for Safari.
			const rules = rulesIn(registry);
			const row = rules.find(
				({ selector }) =>
					selector.startsWith('.ds-table tbody > tr:hover:where(') && selector.endsWith(')')
			);
			const cells = rules.find(({ selector }) => selector === `${row?.selector} > *`);
			expect(row?.stated.get('box-shadow')).toBe('inset 0 0 0 100vmax var(--gray-4)');
			expect(cells?.stated.get('background-color')).toBe('var(--gray-4)');
			expect(resolved(hovered?.stated.get('background') ?? '')).toBe('var(--gray-4)');
		});
	});
});
