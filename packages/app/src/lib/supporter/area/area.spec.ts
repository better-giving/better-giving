import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { linkedSheets } from '../linked-sheets.testing';

// ./area.css writes no value of its own (its header): every colour, length, weight and duration
// is a `var()` of the donor page's, the form's or the registry's. and every `sa-*` class the
// screens wear is one it draws, and every one it draws is worn: a class nothing draws paints
// nothing and errors nowhere.

const HERE = import.meta.dirname;
const SOURCE = readFileSync(join(HERE, 'area.css'), 'utf8');
const uncommented = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const SHEET = uncommented(SOURCE);

/** the sheet as swept: a line carrying a `raw-length-ok:` note (AGENTS.md) is struck, and only it. */
const SWEPT = uncommented(
	SOURCE.split('\n')
		.filter((line) => !line.includes('raw-length-ok:'))
		.join('\n')
);

/** what a screen may write that is structure rather than a value (./area.css's header). */
const STRUCTURE = new Set(['0', '100%', '100dvh', '1', '2', '3', '-1']);

/** each `property: value` outside a custom property, with every `var(...)` taken out. */
function literalsIn(css: string): { readonly declaration: string; readonly literal: string }[] {
	const found: { declaration: string; literal: string }[] = [];
	for (const match of css.matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/g)) {
		const [declaration, property = '', value = ''] = match;
		// a custom property is a name, and a photo's shape is the photo's (`PHOTO_RATIO` in ./photo-crop.ts).
		if (property.startsWith('--') || property === 'aspect-ratio') continue;
		const bare = value.replace(/var\([^()]*\)/g, ' ');
		for (const literal of bare.match(
			/#[0-9a-f]{3,8}\b|-?\d*\.?\d+(?:px|rem|em|ms|s|ch|%|vmax|dvh)?/gi
		) ?? []) {
			if (!STRUCTURE.has(literal)) found.push({ declaration: declaration.trim(), literal });
		}
	}
	return found;
}

const screens = readdirSync(HERE)
	.filter(
		(file) => file.endsWith('.tsx') && !file.includes('.spec.') && !file.includes('.testing.')
	)
	.map((file) => readFileSync(join(HERE, file), 'utf8'))
	.join('\n');

describe('./area.css', () => {
	it('writes no value of its own', () => {
		expect(literalsIn(SWEPT.replace(/@container page \(min-width: 48rem\)/g, ''))).toEqual([]);
	});

	it('excuses only the lengths a `raw-length-ok:` note stands beside', () => {
		const unswept = literalsIn(SHEET.replace(/@container page \(min-width: 48rem\)/g, ''));
		expect(unswept.map(({ literal }) => literal)).toEqual(['100vmax']);
	});

	it('draws every sa- class the screens wear, and wears every one it draws', () => {
		const drawn = new Set(SHEET.match(/\.sa-[a-z0-9-]+/g)?.map((name) => name.slice(1)));
		const worn = new Set(screens.match(/\bsa-[a-z0-9-]+/g));
		expect([...worn].filter((name) => !drawn.has(name))).toEqual([]);
		expect([...drawn].filter((name) => !worn.has(name))).toEqual([]);
	});
});

// the sheets a supporter screen's route links, as `supporterAreaLinks` (./links.ts) emits them:
// dropping one from that list, or linking one nothing draws from, changes what is read here.
const LINKED = await linkedSheets(
	[join(HERE, 'links.ts'), join(HERE, '../../donate/plain-page.tsx')],
	async () => (await import('./links')).supporterAreaLinks()
);

describe('the registry classes the screens wear', () => {
	it('links the donor chain, the registry parts a supporter screen draws, and its own sheet', () => {
		const names = LINKED.map((file) => file.split('/').pop());
		expect(names).toEqual(
			expect.arrayContaining([
				'button-css.css',
				'field-css.css',
				'checkbox-css.css',
				'badge-css.css',
				'progress-css.css',
				'notice-card-css.css',
				'state-card-css.css',
				'table-css.css',
				'file-dropzone-css.css',
				'spam-check-css.css',
				'area.css'
			])
		);
	});

	it('are each drawn by a sheet the screens link', () => {
		// the registry sheets src/app.css imports for every route (its `dialog-css` draws the card)
		// are as read as the linked ones.
		const imported = [
			...readFileSync(join(HERE, '../../../app.css'), 'utf8').matchAll(
				/@import '@better-giving\/operator\/(registry\/styles\/[\w-]+-css\.css)'/g
			)
		].map((m) => join(HERE, '../../../../../operator/src', m[1] ?? ''));
		const drawn = new Set(
			[...LINKED, ...imported].flatMap((file) =>
				[...uncommented(readFileSync(file, 'utf8')).matchAll(/\.(ds-[\w-]+)/g)].map(
					(m) => m[1] ?? ''
				)
			)
		);
		// the start route draws the spam check's slot around the widget it mounts.
		const start = readFileSync(join(HERE, '../../../routes/fundraise._index.tsx'), 'utf8');
		const written = uncommented(`${screens}\n${start}`);
		const worn = new Set(written.match(/\bds-[a-z][\w-]*/g));
		expect(worn.has('ds-dropzone')).toBe(true);
		// a name ending in `-` is the head of a template (`ds-badge-${tone}`): some drawn class carries it.
		const [heads, spelled] = [
			[...worn].filter((name) => name.endsWith('-')),
			[...worn].filter((name) => !name.endsWith('-'))
		];
		expect(spelled.filter((name) => !drawn.has(name))).toEqual([]);
		expect(heads.filter((head) => ![...drawn].some((name) => name.startsWith(head)))).toEqual([]);
	});
});

const WIDE = /@container page \(min-width: 48rem\)\s*\{([\s\S]*?)\n\}/g;

/** what the rules whose selector is exactly `selector` state: on a phone, or from 48rem. */
function stated(selector: string, at: 'phone' | 'wide' = 'phone'): Record<string, string> {
	const source =
		at === 'wide'
			? [...SHEET.matchAll(WIDE)].map((m) => m[1] ?? '').join('\n')
			: SHEET.replace(WIDE, '');
	const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const out: Record<string, string> = {};
	for (const [, body = ''] of source.matchAll(
		new RegExp(`(?:^|\\n|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, 'g')
	)) {
		for (const [, property = '', value = ''] of body.matchAll(/([a-z-]+)\s*:\s*([^;]+);/g)) {
			out[property] = value.trim();
		}
	}
	return out;
}

// happy-dom lays nothing out, so where a box stands is read off the rule that places it.
describe('the placements the frames draw', () => {
	it('stands the signed-in address and Sign out on one row, the address breaking before Sign out', () => {
		expect(stated('.sa-account')).toMatchObject({ display: 'flex', 'min-inline-size': '0' });
		expect(stated('.sa-account-email')['overflow-wrap']).toBe('break-word');
		expect(stated('.sa-account > .ds-btn')).toMatchObject({
			flex: 'none',
			'white-space': 'nowrap'
		});
	});

	it('tops the start form’s intro beside the form, and never sticks it', () => {
		expect(stated('.sa-start')['align-items']).toBe('start');
		expect(SHEET).not.toMatch(/position:\s*sticky/);
	});
});
