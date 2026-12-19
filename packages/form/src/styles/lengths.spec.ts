import { describe, expect, it } from 'vitest';
import { conditionsOf, declarations, declared, firstOf, lastOf, px } from './lengths';

const SHEET = `
/* a comment holding a rule { gap: 99px; } */
:host,
[data-root] {
	--a: 0.5em;
	--b: calc(var(--a) * 3);
}

.one, .two > .three {
	gap: var(--a);
	padding: var(--b) 0;
}

@container donate (min-width: calc(26em - 2px)) {
	.one {
		gap: 2px;
	}
}
`;

describe('declarations', () => {
	it('reads the first rule whose selector list holds the selector', () => {
		expect(declarations(SHEET, ':host')).toEqual({ '--a': '0.5em', '--b': 'calc(var(--a) * 3)' });
		expect(declarations(SHEET, '.two > .three')).toEqual({
			gap: 'var(--a)',
			padding: 'var(--b) 0'
		});
	});

	it('reads the rule inside the block a condition opens', () => {
		expect(declarations(SHEET, '.one', '@container donate (min-width: calc(26em - 2px))')).toEqual({
			gap: '2px'
		});
	});

	it('names the rule it could not find', () => {
		expect(() => declarations(SHEET, '.four')).toThrow(/\.four/);
	});
});

describe('declared', () => {
	it('reads a property off the first rule for the selector that declares it', () => {
		const sheet = '.a, .b { color: red; } .b { gap: 4px; } .b { gap: 8px; }';

		expect(declared(sheet, '.b', 'gap')).toBe('4px');
		expect(declared(sheet, '.b', 'color')).toBe('red');
		expect(() => declared(sheet, '.b', 'margin')).toThrow(/\.b declares margin/);
	});
});

describe('conditionsOf', () => {
	it('reads every container condition, its own parentheses inside', () => {
		const sheet = `${SHEET}\n@container donate (min-width: 24em) { .one { gap: 1px; } }`;

		expect(conditionsOf(sheet, '@container donate (min-width: ')).toEqual([
			'calc(26em - 2px)',
			'24em'
		]);
	});
});

describe('firstOf', () => {
	it('reads a shorthand’s first value, parentheses and all', () => {
		expect(firstOf('var(--_border) solid var(--_n6)')).toBe('var(--_border)');
		expect(firstOf('calc(var(--a) * 2) 0')).toBe('calc(var(--a) * 2)');
		expect(firstOf('1px')).toBe('1px');
	});
});

describe('lastOf', () => {
	it('reads a shorthand’s last value, which is a single value’s own', () => {
		expect(lastOf('calc(var(--a) * 0.5) calc(var(--a) * 2.5)')).toBe('calc(var(--a) * 2.5)');
		expect(lastOf('var(--_sp1)')).toBe('var(--_sp1)');
	});
});

describe('px', () => {
	const scope = declarations(SHEET, ':host');

	it('resolves var(), calc() and the font-relative units', () => {
		expect(px('var(--b)', scope, { em: 16, rem: 16 })).toBe(24);
		expect(px('calc(26em - 2px)', scope, { em: 16, rem: 16 })).toBe(414);
		expect(px('1.5rem', scope, { em: 10, rem: 16 })).toBe(24);
	});

	it('takes a fallback where the custom property is unset', () => {
		expect(px('calc(0.25 * var(--unset, 1rem))', scope, { em: 16, rem: 16 })).toBe(4);
	});

	it('resolves max(), min() and clamp()', () => {
		expect(px('max(16px, 0.75em)', scope, { em: 16, rem: 16 })).toBe(16);
		expect(px('min(16px, 0.75em)', scope, { em: 16, rem: 16 })).toBe(12);
		expect(px('clamp(15px, 1rem, 16px)', scope, { em: 16, rem: 12 })).toBe(15);
		// the card's own clamp (`--_root-size` in ./tokens.css) at a host root over its ceiling:
		// the reckoning in ../embed/reservation.ts reads the ceiling, not the root.
		expect(px('clamp(15px, 1rem, 16px)', scope, { em: 16, rem: 40 })).toBe(16);
	});

	it('keeps a unitless number a number', () => {
		expect(px('calc(1.25 / 0.875)', scope, { em: 16, rem: 16 })).toBeCloseTo(1.4286, 4);
	});
});
