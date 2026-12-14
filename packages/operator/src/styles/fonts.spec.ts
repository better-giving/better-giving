import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stripComments } from './raw-values';

// a face whose file is missing falls back to the stack ./fonts.css gives its role without a word.
// this reads ./fonts.css and the directory beside it and holds them to each other.

const SHEET = new URL('./fonts.css', import.meta.url);
const DIR = new URL('./fonts/', import.meta.url);

type Face = { family: string; file: string; weight: number; style: string };

/** every `@font-face` block's body, comments out. */
const bodiesOf = (css: string) =>
	[...stripComments(css).matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, body = '']) => body);

/** a descriptor's value in a block's body, or `''`. */
const descriptor = (body: string, name: string) =>
	new RegExp(`(?<![\\w-])${name}\\s*:\\s*([^;]+);`).exec(body)?.[1]?.trim() ?? '';

/** every `@font-face` in the sheet with a file, as the family, file, weight and style it declares. */
function facesOf(css: string): Face[] {
	return bodiesOf(css)
		.filter((body) => /url\(/.test(descriptor(body, 'src')))
		.map((body) => ({
			family: descriptor(body, 'font-family').replace(/^['"]|['"]$/g, ''),
			file: /url\(\s*['"]?\.\/fonts\/([^'")]+)['"]?\s*\)/.exec(descriptor(body, 'src'))?.[1] ?? '',
			weight: Number(descriptor(body, 'font-weight')),
			style: descriptor(body, 'font-style')
		}));
}

type Fallback = Omit<Face, 'file'> & {
	locals: string[];
	size: number;
	ascent: number;
	descent: number;
	gap: number;
};

/** every `@font-face` in the sheet that names a face the reader already has rather than a file. */
function fallbacksOf(css: string): Fallback[] {
	return bodiesOf(css)
		.filter((body) => !/url\(/.test(descriptor(body, 'src')))
		.map((body) => {
			const percent = (name: string) => Number(/^([\d.]+)%$/.exec(descriptor(body, name))?.[1]);
			return {
				family: descriptor(body, 'font-family').replace(/^['"]|['"]$/g, ''),
				weight: Number(descriptor(body, 'font-weight')),
				style: descriptor(body, 'font-style'),
				locals: [...descriptor(body, 'src').matchAll(/local\(\s*['"]([^'"]+)['"]\s*\)/g)].map(
					([, name = '']) => name
				),
				size: percent('size-adjust'),
				ascent: percent('ascent-override'),
				descent: percent('descent-override'),
				gap: percent('line-gap-override')
			};
		});
}

const NAMED_WEIGHT: Record<string, number> = {
	Regular: 400,
	Italic: 400,
	Medium: 500,
	SemiBold: 600,
	Bold: 700
};

/** what a shipped file's own name says it is: `RedHatText-SemiBold.woff2` is Red Hat Text at 600. */
function faceNamedBy(file: string): Omit<Face, 'file'> {
	const [, family = '', style = ''] = /^RedHat([A-Za-z]+)-([A-Za-z]+)\.woff2$/.exec(file) ?? [];
	return {
		family: `Red Hat ${family}`,
		weight: NAMED_WEIGHT[style] ?? Number.NaN,
		style: style === 'Italic' ? 'italic' : 'normal'
	};
}

const faces = facesOf(readFileSync(SHEET, 'utf8'));
const shipped = readdirSync(DIR).filter((name) => name.endsWith('.woff2'));

describe('the face sheet and the files beside it', () => {
	it('reads blocks from the sheet in the shape facesOf reads', () => {
		expect(
			facesOf(
				`/* @font-face { font-family: 'Gone'; } */
				@layer tokens { @font-face {
					font-family: "Red Hat Mono";
					src: url('./fonts/RedHatMono-Medium.woff2') format('woff2');
					font-weight: 500;
					font-style: normal;
				} }`
			)
		).toEqual([
			{ family: 'Red Hat Mono', file: 'RedHatMono-Medium.woff2', weight: 500, style: 'normal' }
		]);
	});

	it('declares the three Red Hat families and no other', () => {
		expect([...new Set(faces.map((face) => face.family))].sort()).toEqual([
			'Red Hat Display',
			'Red Hat Mono',
			'Red Hat Text'
		]);
	});

	it('names a file that is in fonts/ for every block', () => {
		const missing = faces.filter((face) => !existsSync(new URL(face.file, DIR)));
		expect(faces.length).toBeGreaterThan(0);
		expect(missing.map((face) => face.file || '(no ./fonts/ url)')).toEqual([]);
	});

	it('has a block for every woff2 in fonts/', () => {
		expect(shipped.length).toBeGreaterThan(0);
		expect(shipped.filter((name) => !faces.some((face) => face.file === name))).toEqual([]);
	});

	it('names each file once', () => {
		const files = faces.map((face) => face.file);
		expect(files.filter((file, at) => files.indexOf(file) !== at)).toEqual([]);
	});

	it('declares each block at the family, weight and style its file is named for', () => {
		const wrong = faces
			.filter((face) => {
				const named = faceNamedBy(face.file);
				return (
					named.family !== face.family || named.weight !== face.weight || named.style !== face.style
				);
			})
			.map((face) => `${face.file}: ${face.family} ${face.weight} ${face.style}`);
		expect(wrong).toEqual([]);
	});

	it('carries the licence beside the binaries', () => {
		expect(existsSync(new URL('OFL.txt', DIR))).toBe(true);
	});
});

// a page draws its words in a face the reader already has until the files arrive, then swaps:
// each fallback face is that local face resized to red hat's width and given red hat's vertical
// metrics, so the swap moves no line and nothing below it.
describe('the faces that stand in until the files arrive', () => {
	const fallbacks = fallbacksOf(readFileSync(SHEET, 'utf8'));
	/** the local faces each stand-in family is drawn from, regular below 600 and bold from it. */
	const LOCALS: Record<string, { regular: string[]; bold: string[] }> = {
		Liberation: {
			regular: ['Arial', 'ArialMT', 'Liberation Sans', 'LiberationSans'],
			bold: ['Arial Bold', 'Arial-BoldMT', 'Liberation Sans Bold', 'LiberationSans-Bold']
		},
		DejaVu: {
			regular: ['DejaVu Sans', 'DejaVuSans'],
			bold: ['DejaVu Sans Bold', 'DejaVuSans-Bold']
		}
	};

	it.each(
		faces
			.filter((face) => face.family !== 'Red Hat Mono' && face.style === 'normal')
			.flatMap((face) => Object.keys(LOCALS).map((local) => [face.file, local, face] as const))
	)('stands a local face in for %s on %s', (_, local, face) => {
		const found = fallbacks.filter(
			(fallback) =>
				fallback.family === `${face.family} ${local}` &&
				fallback.weight === face.weight &&
				fallback.style === 'normal'
		);
		expect(found).toHaveLength(1);
		const shape = LOCALS[local];
		expect(found[0]?.locals).toEqual(face.weight >= 600 ? shape?.bold : shape?.regular);
	});

	it('declares no stand-in for a file the sheet does not serve', () => {
		const served = new Set(faces.map((face) => `${face.family} ${face.weight} ${face.style}`));
		expect(
			fallbacks
				.map((f) => `${f.family.replace(/ (Liberation|DejaVu)$/, '')} ${f.weight} ${f.style}`)
				.filter((face) => !served.has(face))
		).toEqual([]);
	});

	// red hat text and display, every weight: 1000 units to the em, 1018 above the baseline, 305
	// below and no line gap, in hhea and in OS/2 alike, with USE_TYPO_METRICS set. an override is a
	// share of the resized face's size, so each times `size-adjust` is the face's own.
	it.each(fallbacks.map((fallback) => [`${fallback.family} ${fallback.weight}`, fallback]))(
		'gives %s red hat’s ascent, descent and line gap',
		(_, fallback) => {
			expect(fallback.size).toBeGreaterThan(50);
			expect((fallback.ascent * fallback.size) / 100).toBeCloseTo(101.8, 1);
			expect((fallback.descent * fallback.size) / 100).toBeCloseTo(30.5, 1);
			expect(fallback.gap).toBe(0);
		}
	);

	// each stand-in's width match by the method ./fonts.css's header states: red hat's average
	// advance over the local face's, weighted by english letter frequency. a title is one line of a
	// few words, which an average over running text misses by up to two hundredths either way, and a
	// title that fits one line in its stand-in and two in red hat pushes the page down when the face
	// lands. so a display face's stand-in is drawn `DISPLAY_MARGIN` wider than its match: wide enough
	// to wrap wherever red hat does, so the swap can only pull a line back up.
	const MATCHED: Record<string, number> = {
		'Red Hat Text Liberation 400': 100.06,
		'Red Hat Text Liberation 500': 104.86,
		'Red Hat Text Liberation 600': 99.82,
		'Red Hat Text Liberation 700': 102.5,
		'Red Hat Display Liberation 500': 101.84,
		'Red Hat Display Liberation 600': 96.35,
		'Red Hat Display Liberation 700': 98.34,
		'Red Hat Text DejaVu 400': 87.52,
		'Red Hat Text DejaVu 500': 91.72,
		'Red Hat Text DejaVu 600': 83.45,
		'Red Hat Text DejaVu 700': 85.69,
		'Red Hat Display DejaVu 500': 89.07,
		'Red Hat Display DejaVu 600': 80.56,
		'Red Hat Display DejaVu 700': 82.22
	};
	const DISPLAY_MARGIN = 1.025;

	it.each(fallbacks.map((fallback) => [`${fallback.family} ${fallback.weight}`, fallback]))(
		'draws %s at its width match, a display face wider by the title margin',
		(name, fallback) => {
			const matched = MATCHED[name];
			if (matched === undefined) throw new Error(`no width match for ${name}`);
			const margin = fallback.family.startsWith('Red Hat Display') ? DISPLAY_MARGIN : 1;
			expect(fallback.size).toBeCloseTo(matched * margin, 1);
		}
	);
});
