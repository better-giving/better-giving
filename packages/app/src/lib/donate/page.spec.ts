import {
	rawColourViolations,
	rawLengthViolations,
	stripComments
} from '@better-giving/operator/styles/raw-values';
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RESERVE_PROPERTY } from '@better-giving/form/embed/reservation';
import { brandScaleCss, generateBrandScale } from '@better-giving/form/styles/radix-scale';
import { afterAll, describe, expect, it } from 'vitest';
import { LAYOUTS } from '../page/shape';
import { blocks, declared, type Scope, substitute } from './page-colour.testing';
import { PageRoot } from './page-root';

// the gate over ./page.css, which is the donor page's token layer and the rules beside it.
//
// names: every `--_` name the sheet reads is one the form's token file declares, and every registry
// accent step it reads is one the brand scale ./page-root.tsx renders re-themes. the sheet declares
// no `--_` name.
// every `--page-*` name read is declared here or set inline by the page root; every `--donate-*`
// name written is a seed the form registers.
//
// values: outside a custom property's own declaration no colour and no length is written, which is
// the operator sweeps in packages/operator/src/styles/raw-values.ts handed a copy of the sheet with
// the token declarations blanked out. the container breakpoints and the one window width the header
// names are the only literals a condition may carry.
//
// the sections: ./page-view.tsx and ./sections/*.tsx write no raw colour or length into a style object,
// and every class they write is one ./page.css draws, the form's layout sheet for its `.vh`, or the
// registry's button the page links: a class nothing draws paints nothing and fails nowhere else.
//
// the rest is what a donor loses where a rule goes, read off the sheet because happy-dom does no
// layout and paints nothing: the focus ring, an ink that can be read on what it stands on, a name
// that wraps or is cut inside a phone's width, and a donation box nothing around it cuts off. how
// the page looks beyond that is a person's looking at it.

const require = createRequire(import.meta.url);
const FORM_TOKENS = require.resolve('@better-giving/form/styles/tokens.css');
const PAGE_CSS = join(import.meta.dirname, 'page.css');
const HERE = relative(process.cwd(), PAGE_CSS);
const pageText = readFileSync(PAGE_CSS, 'utf8');
const formText = readFileSync(FORM_TOKENS, 'utf8');
const page = blocks(pageText);
const form = blocks(formText);

// the container widths a section's layout may change at, as ./page.css's header states them.
const BREAKPOINTS = ['30rem', '48rem', '60rem', '80rem'];
// the one window width, the site nav's and the site footer's, as that header states it.
const CHROME_QUERY = '@media (width >= 96rem)';

// a seed the page sets nothing for computes its registered initial value, as the browser does.
const seedDefaults: Scope = Object.fromEntries(
	form.flatMap(({ at: [rule, ...inside], decls }) =>
		rule?.startsWith('@property ') && inside.length === 0 && decls['initial-value'] !== undefined
			? [[rule.slice('@property '.length), decls['initial-value']]]
			: []
	)
);
// a page with no brand colour renders no scale (./page-root.tsx), so its `--accent-*` steps are the
// registry default theme's own: the light block of the copied sheet, which declares them on `:root`
// and on the page root's `[data-theme]`.
const REGISTRY_THEME = readFileSync(
	join(dirname(FORM_TOKENS), '../registry/styles/themes/default.css'),
	'utf8'
);
const registryLight = blocks(REGISTRY_THEME).find(({ decls }) => decls['--accent-2'] !== undefined);
if (registryLight === undefined) throw new Error('the registry theme declares no light accent');
// the generator's scale for a brand colour: the declarations a branded page renders on its root.
const branded = generateBrandScale('#1f6feb');
if (branded === null) throw new Error('the generator reads no scale from #1f6feb');
const brandedScale = brandScaleCss('[data-donate-root]', branded);
// the registry's roles, which import that theme.
const REGISTRY_COLORS = readFileSync(
	join(dirname(FORM_TOKENS), '../registry/styles/colors.css'),
	'utf8'
);
// the names the page's own tokens read, down to the default theme's accent.
const formBase: Scope = {
	...declared(form, ':host, [data-donate-root]'),
	...registryLight.decls,
	...declared(form, ':host > *, [data-donate-root] > *')
};
const reads = (css: string, prefix: string) =>
	new Set(
		[...stripComments(css).matchAll(new RegExp(`var\\(\\s*(${prefix}[\\w-]*)`, 'g'))].map(
			(m) => m[1] ?? ''
		)
	);
const declares = (css: string, prefix: string) =>
	new Set(
		[...stripComments(css).matchAll(new RegExp(`(?:^|[;{\\s])(${prefix}[\\w-]*)\\s*:`, 'gm'))].map(
			(m) => m[1] ?? ''
		)
	);

function root(props: Partial<Parameters<typeof PageRoot>[0]> = {}): {
	attributes: Record<string, string>;
	inline: Scope;
} {
	const html = renderToStaticMarkup(
		createElement(PageRoot, {
			brandColour: '#1f6feb',
			layout: 'card',
			...props,
			children: null
		})
	);
	const open = /^<div([^>]*)>/.exec(html)?.[1] ?? '';
	const attributes = Object.fromEntries(
		[...open.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1] ?? '', m[2] ?? ''])
	);
	const inline = Object.fromEntries(
		(attributes.style ?? '')
			.split(';')
			.filter(Boolean)
			.map((d) => {
				const colon = d.indexOf(':');
				return [d.slice(0, colon).trim(), d.slice(colon + 1).trim()];
			})
	);
	return { attributes, inline };
}

describe('a page with no brand colour', () => {
	const literal = (name: string) =>
		new RegExp(`^\\s*${name}:\\s*([^;]+?);`, 'm').exec(stripComments(REGISTRY_THEME))?.[1];

	it('reaches the registry theme’s `:root` block from the form’s token file, with no scale of its own', () => {
		const variables = readFileSync(
			join(dirname(FORM_TOKENS), '../registry/styles/variables.css'),
			'utf8'
		);
		expect(formText).toContain("@import '../registry/styles/variables.css'");
		expect(variables).toContain('@import "./colors.css"');
		expect(REGISTRY_COLORS).toContain('@import "./themes/default.css"');
		expect(registryLight.at[0]?.split(',').map((one) => one.trim())).toContain(':root');
		expect(root({ brandColour: null }).inline).toEqual({});
	});

	it('draws the focus ring in the registry theme’s accent 8', () => {
		const scope: Scope = { ...formBase, ...declared(page, '.page > .page-ground') };
		expect(substitute(scope, 'var(--page-ring)')).toBe(literal('--accent-8'));
		expect(literal('--accent-8')).toMatch(/^oklch\(/);
	});
});

describe('the names ./page.css reads and writes', () => {
	it('reads every `--_` name from the form token file or the generated scale, and finds names to read', () => {
		const formNames = new Set([...declares(formText, '--_')]);
		const read = [...reads(pageText, '--_')];
		expect(read.length).toBeGreaterThan(0);
		expect(read.filter((name) => !formNames.has(name))).toEqual([]);
	});

	// the wash reads the registry's accent by name rather than through an alias the card does not
	// spend, so each step it reads has to be one the page root's scale re-themes for the brand.
	it('reads every `--accent-*` step from the scale the page root renders', () => {
		const read = [...reads(pageText, '--accent-')];
		expect(read.length).toBeGreaterThan(0);
		expect(read.filter((name) => !declares(brandedScale, '--accent-').has(name))).toEqual([]);
	});

	// no seed moves the status scales, so a `--destructive-*` step is the registry theme's on every page.
	it('reads every `--destructive-*` step from the registry theme', () => {
		const read = [...reads(pageText, '--destructive-')];
		expect(read.length).toBeGreaterThan(0);
		expect(read.filter((name) => registryLight.decls[name] === undefined)).toEqual([]);
	});

	// the gift form declares its own from the same file inside its shadow root, which no `--_` name
	// declared here would reach.
	it('declares none of the form’s names', () => {
		expect([...declares(pageText, '--_')]).toEqual([]);
	});

	it('reads every `--page-*` name from itself or the page root', () => {
		const inline = Object.keys(root().inline);
		const own = declares(pageText, '--page-');
		expect(
			[...reads(pageText, '--page-')].filter((n) => !own.has(n) && !inline.includes(n))
		).toEqual([]);
	});

	it('writes no `--donate-*` name the form does not register or publish, here or on the root', () => {
		const registered = new Set([...Object.keys(seedDefaults), RESERVE_PROPERTY]);
		const written = [...declares(pageText, '--donate-'), ...Object.keys(root().inline)].filter(
			(name) => name.startsWith('--donate-')
		);
		expect(written.length).toBeGreaterThan(0);
		expect(written.filter((name) => !registered.has(name))).toEqual([]);
	});
});

describe('the values ./page.css writes', () => {
	// the token declarations blanked, a line's newlines kept, so a finding names the real line.
	const rules = (() => {
		const stripped = stripComments(pageText);
		const chars = [...pageText];
		for (const m of stripped.matchAll(/--[\w-]+\s*:[^;{}]*;/g)) {
			for (let i = m.index; i < m.index + m[0].length; i++) if (chars[i] !== '\n') chars[i] = ' ';
		}
		for (const m of stripped.matchAll(/@container page \([^)]*\)/g)) {
			for (const bp of BREAKPOINTS) {
				const at = m[0].indexOf(bp);
				if (at !== -1) for (let i = 0; i < bp.length; i++) chars[m.index + at + i] = ' ';
			}
		}
		// once: the profile head's width is the one rule that may read the window.
		const chrome = stripped.indexOf(CHROME_QUERY);
		if (chrome !== -1) chars.fill(' ', chrome, chrome + CHROME_QUERY.length);
		const dir = mkdtempSync(join(tmpdir(), 'page-css-'));
		afterAll(() => rmSync(dir, { recursive: true }));
		const file = join(dir, 'page.css');
		writeFileSync(file, chars.join(''));
		return file;
	})();
	const named = (findings: string[]) => findings.map((f) => f.replace(rules, HERE));

	it('writes no colour outside a token declaration', () => {
		expect(named(rawColourViolations([rules]))).toEqual([]);
	});

	it('writes no length outside a token declaration', () => {
		expect(named(rawLengthViolations([rules]))).toEqual([]);
	});

	it('makes no colour with alpha but where the declaration says why', () => {
		const raw = pageText.split('\n');
		const note = /(?:^|\/\*+|\/\/)[\s*]*raw-colour-ok:/;
		const stripped = stripComments(pageText);
		const found = [...stripped.matchAll(/[\w-]+\s*:[^;{}]*;/g)].flatMap((m) => {
			if (!/oklch\([^)]*\/\s*[\d.]/.test(m[0])) return [];
			const line = stripped.slice(0, m.index).split('\n').length;
			return note.test(raw[line - 1] ?? '') || note.test(raw[line - 2] ?? '')
				? []
				: [`${HERE}:${line} ${m[0].replace(/\s+/g, ' ')}`];
		});
		expect(found).toEqual([]);
	});
});

describe('the page root', () => {
	it('carries the layout and the declaring selector the form token file reads', () => {
		for (const layout of [...LAYOUTS, 'donation', 'plain'] as const)
			expect(root({ layout }).attributes).toMatchObject({
				'data-donate-root': '',
				'data-layout': layout
			});
	});

	it('seeds the brand colour and nothing else', () => {
		expect(root().inline).toEqual({ '--donate-primary': '#1f6feb' });
		expect(Object.keys(root().attributes).sort()).toEqual([
			'class',
			'data-brand-scope',
			'data-donate-root',
			'data-layout',
			'data-theme',
			'style'
		]);
	});

	it('seeds nothing for a page with no brand colour', () => {
		expect(root({ brandColour: null }).attributes.style).toBeUndefined();
	});
});

describe('the focus ring', () => {
	it.each([
		[
			'a link and a question',
			'.page-ground a:not(.ds-btn):focus-visible, .page-faq-question:focus-visible',
			'box-shadow'
		],
		['a message', '.page-messages-row:focus-visible', 'outline'],
		['a video’s box', '.page-video-box:focus-visible', 'outline']
	])('is drawn round %s', (_, selector, property) => {
		expect(declared(page, selector)[property]).toContain('var(--page-ring)');
	});
});

describe('the ink on the brand’s band and under it', () => {
	// near-white words on the light ground can't be read, nor dark ones on a dark brand.
	const BAND = ".page-profile[data-head='band']";

	it('draws the name and the words on the band in the fill’s own ink', () => {
		expect(declared(page, `${BAND} > :is(.page-profile-who, .page-profile-words)`)).toMatchObject({
			color: 'var(--_on-p)',
			'--page-quiet': 'var(--_on-p)'
		});
	});

	it('draws the words that stand under the band, beside the box, in the ground’s ink', () => {
		expect(
			declared(
				page,
				'@container page (min-width: 60rem)',
				`${BAND}[data-words='short'] > .page-profile-words`
			)
		).toMatchObject({ color: 'var(--_n12)', '--page-quiet': 'var(--_n11)' });
	});
});

describe('the site nav', () => {
	// site-nav-css shrinks a home link only where it holds that sheet's own `.ds-site-nav-name`, and a
	// long name would push Donate and the share button off a 375px screen; the name is cut to an
	// ellipsis instead.
	it('lets the home link shrink and cuts a long name to one line', () => {
		expect(declared(page, '.ds-site-nav-brand')).toEqual({ 'min-inline-size': '0' });
		expect(declared(page, '.page-site-name')).toEqual({
			'min-inline-size': '0',
			overflow: 'hidden',
			'text-overflow': 'ellipsis'
		});
		expect(declared(page, '.page-site-logo')['max-inline-size']).toBe('100%');
	});
});

describe('the scrim over the feature’s cover', () => {
	const scrim = declared(page, '.page > .page-ground')['--page-scrim'] ?? '';
	const stops = [...scrim.matchAll(/oklch\(([^/]+)\/\s*([\d.]+)\)\s*([\d.]+%)?/g)];

	it('darkens the cover from its left edge across the 58% the words stand in', () => {
		const [darkest] = stops;
		if (darkest === undefined) throw new Error(`no translucent stop in ${scrim}`);
		expect(scrim).toMatch(/^linear-gradient\(\s*to right,/);
		expect(Number.parseFloat(darkest[3] ?? '0')).toBeGreaterThanOrEqual(58);
	});

	it('draws the words in slate 1, and the ring with it', () => {
		const words = page.find(
			({ at }) =>
				at[0] === '@container page (min-width: 60rem)' &&
				at.at(-1) === ".page[data-layout='feature'] .page-hero-words"
		)?.decls;
		expect(words?.color).toBe('var(--_n1)');
		expect(words?.['--page-ring']).toBe('var(--_n1)');
	});
});

/** a selector's specificity as one number, ids over classes over types; `:where()` counts nothing. */
function specificity(selector: string): number {
	const bare = selector.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, '');
	const ids = (bare.match(/#[\w-]+/g) ?? []).length;
	const classes = (bare.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g) ?? []).length;
	const types = (bare.match(/(?:^|[\s>+~])[a-z][\w-]*/gi) ?? []).length;
	return ids * 10000 + classes * 100 + types;
}

describe('an ended page’s way on to /donate', () => {
	// the link is the form's action drawn without the registry's class, so the label's ink is
	// whichever `color` outranks the rest: the page's link rule, or the ended page's own.
	it('draws its label in the fill’s ink, over the ink the page draws a link in', () => {
		const own = ".ended [part~='action']";
		expect(declared(page, own).color).toBe('var(--_on-p)');
		expect(declared(page, '.page-ground a').color).toBe('var(--page-accent)');
		expect(specificity(own)).toBeGreaterThan(specificity('.page-ground a'));
	});
});

// the entry card's press is a link drawn as the registry's secondary press, and it takes the
// variant's ink back from the page's link rule, `.page-ground a`, which outranks it.
describe('a link drawn as the registry’s secondary press', () => {
	const buttonText = readFileSync(
		require.resolve('@better-giving/form/registry/styles/button-css.css'),
		'utf8'
	);
	const button = blocks(buttonText);
	const own = '.page-ground a:where(.ds-btn-secondary)';

	// under the pointer and pressed the variant moves its ground and edge and keeps its ink; disabled
	// and busy it draws gray 11, on selectors this rule must not outrank.
	it('leaves every state the registry draws to the registry', () => {
		const states = button.filter(({ at }) =>
			/\.ds-btn-secondary:(?:hover|active)/.test(at.at(-1) ?? '')
		);
		expect(states.length).toBeGreaterThan(0);
		expect(states.every(({ decls }) => decls.color === undefined)).toBe(true);
		for (const state of [
			'a.ds-btn-secondary[aria-disabled="true"]',
			'.ds-btn-secondary[aria-busy="true"]'
		]) {
			expect(buttonText).toContain(state);
			expect(specificity(state)).toBeGreaterThan(specificity(own));
		}
	});

	// the press is an `a`, so a page ring on every focused link would outrank `.ds-btn:focus-visible`.
	it('leaves its ring to the registry: no page rule rings a focused link that is a press', () => {
		const rings = page.filter(
			({ decls }) => decls.outline !== undefined || decls['box-shadow'] !== undefined
		);
		const linkRings = rings
			.flatMap(({ at }) => (at.at(-1) ?? '').split(','))
			.map((selector) => selector.trim())
			.filter((selector) => /(?:^|[\s>+~])a(?::not\([^)]*\))*:focus/.test(selector));
		expect(linkRings).toEqual(['.page-ground a:not(.ds-btn):focus-visible']);
		expect(declared(button, '.ds-btn:focus-visible').outline).toBe('2px solid var(--ring)');
	});
});

describe('the profile head’s box and logo', () => {
	// happy-dom does no layout, so both are read off the sheet.

	it('stands no box sticky', () => {
		expect(page.filter(({ decls }) => decls.position === 'sticky')).toEqual([]);
	});

	// a step of the form grows past the box it opened at, so nothing around it may cut it off or
	// hold it to the screen.
	it('gives nothing around the profile head’s box a clip, a position or a transform', () => {
		const HOLDERS = ['page', 'page-ground', 'page-body', 'page-profile', 'page-box'];
		const holder = new RegExp(
			`(?:^|[\\s>+~])\\.(${HOLDERS.join('|')})(?:\\[[^\\]]*\\]|:[\\w-]+)*$`
		);
		// a comma inside `:is()` and the like separates no selectors, so each group is folded to a word
		// before the list is split.
		const held = (list: string) =>
			list
				.replace(/:(?:is|not|has|where)\((?:[^()]|\([^()]*\))*\)/g, ':_')
				.split(',')
				.flatMap((one) => holder.exec(one.trim())?.[1] ?? []);
		const around = page.filter(({ at }) => held(at.at(-1) ?? '').length > 0);
		expect(new Set(around.flatMap(({ at }) => held(at.at(-1) ?? '')))).toEqual(new Set(HOLDERS));
		const traps = [
			'overflow',
			'position',
			'transform',
			'filter',
			'clip-path',
			'contain',
			'z-index'
		];
		for (const { at, decls } of around)
			expect(
				Object.keys(decls).filter((name) => traps.includes(name)),
				at.join(' » ')
			).toEqual([]);
	});

	it('orders the questions with the letter’s story on a phone, after its goal and lede', () => {
		const later = page.find(({ at, decls }) => decls.order === '2' && /'story'/.test(at.join(' ')));
		expect(later?.at.join(' ')).toContain("[data-area='faq']");
	});

	it('draws a logo at least twice as wide as it is tall whole at its own shape, and never beside the name', () => {
		expect(declared(page, '.page-profile-logo')).toMatchObject({
			'object-fit': 'contain',
			'max-inline-size': '100%'
		});
		expect(declared(page, '.page-profile-logo[data-wide]')).toEqual({ 'inline-size': 'auto' });
		const beside = page
			.filter(({ decls }) => decls['flex-direction'] === 'row')
			.map(({ at }) => at.at(-1) ?? '')
			.filter((selector) => /\.page-profile-id(?![\w-])/.test(selector));
		expect(beside.length).toBeGreaterThan(0);
		expect(
			beside.filter((selector) => !selector.includes('.page-profile-id:not(:has(> [data-wide]))'))
		).toEqual([]);
	});
});

describe('the sections ./page.css draws', () => {
	const here = relative(process.cwd(), import.meta.dirname);
	const components = [
		join(here, 'page-view.tsx'),
		join(here, 'donate-form.tsx'),
		join(here, 'gift-page.tsx'),
		join(here, 'program-page.tsx'),
		join(here, 'site-nav.tsx'),
		join(here, 'site-footer.tsx'),
		...globSync(join(here, 'sections/*.tsx')).filter((file) => !file.includes('.spec.'))
	];
	const FORM_LAYOUT = require.resolve('@better-giving/form/styles/layout.css');
	// the registry's button, busy ring and eyebrow, which the page links beside its own sheet
	// (./plain-page.tsx).
	const FORM_BUTTON = require.resolve('@better-giving/form/registry/styles/button-css.css');
	const SPINNER = require.resolve('@better-giving/operator/registry/styles/spinner-css.css');
	const LEAD = require.resolve('@better-giving/operator/registry/styles/lead-css.css');
	// the registry's text box, and the notice card, badge and text button the gift page links
	// (`giftPageLinks` in ./gift-page.tsx).
	const FIELD = require.resolve('@better-giving/form/registry/styles/field-css.css');
	const GIFT = ['notice-card-css', 'badge-css', 'text-button-css'].map((item) =>
		require.resolve(`@better-giving/operator/registry/styles/${item}.css`)
	);
	// the registry's site nav and compact footer (`SITE_CHROME_SHEETS` in ./plain-page.tsx).
	const CHROME = ['site-nav-css', 'site-footer-css'].map((item) =>
		require.resolve(`@better-giving/operator/registry/styles/${item}.css`)
	);
	// the registry's avatar and page state the program page links (`programPageLinks` in
	// ./program-page.tsx).
	const PROGRAM = ['avatar-css', 'page-state-css'].map((item) =>
		require.resolve(`@better-giving/operator/registry/styles/${item}.css`)
	);
	// the registry's progress bar, which a stored page's goal bar wears (`STORED_PAGE_SHEETS` in
	// ./plain-page.tsx).
	const PROGRESS = require.resolve('@better-giving/operator/registry/styles/progress-css.css');
	// the registry's sheets behind the share button and its dialog (`SHARE_SHEETS` in
	// ./plain-page.tsx).
	const SHARE = ['bare-icon-button-css', 'tooltip-css', 'dialog-css'].map((item) =>
		require.resolve(`@better-giving/operator/registry/styles/${item}.css`)
	);
	const drawn = new Set(
		[
			pageText,
			...[
				FORM_LAYOUT,
				FORM_BUTTON,
				SPINNER,
				LEAD,
				FIELD,
				PROGRESS,
				...GIFT,
				...CHROME,
				...PROGRAM,
				...SHARE
			].map((file) => readFileSync(file, 'utf8'))
		].flatMap((css) =>
			[...stripComments(css).matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1] ?? '')
		)
	);

	it('finds the components it is meant to be guarding', () => {
		expect(components.length).toBeGreaterThan(8);
	});

	it('writes no colour and no length into a style object', () => {
		expect([...rawColourViolations(components), ...rawLengthViolations(components)]).toEqual([]);
	});

	it('writes only classes a sheet draws', () => {
		// a registry class is read from any string, since an expression may choose it (./site-nav.tsx).
		// of the strings inside `className={…}`, one compared with is a condition and no class.
		const named = (file: string, names: string) =>
			names.split(/\s+/).map((name) => `${relative(here, file)} .${name}`);
		const stated = components.flatMap((file) =>
			[...readFileSync(file, 'utf8').matchAll(/className="([^"]+)"|'(ds-[\w -]+)'/g)].flatMap((m) =>
				named(file, m[1] ?? m[2] ?? '')
			)
		);
		const chosen = components.flatMap((file) =>
			[...readFileSync(file, 'utf8').matchAll(/className=\{((?:[^{}]|\{[^{}]*\})*)\}/g)].flatMap(
				([, expression = '']) =>
					[...expression.matchAll(/([=!]==\s*)?'([^']+)'/g)].flatMap((m) =>
						m[1] === undefined ? named(file, m[2] ?? '') : []
					)
			)
		);
		expect(stated.length).toBeGreaterThan(0);
		expect(chosen.length).toBeGreaterThan(0);
		const written = [...stated, ...chosen];
		expect(written.filter((entry) => !drawn.has(entry.slice(entry.indexOf(' .') + 2)))).toEqual([]);
	});
});

describe('the entry card', () => {
	it('wraps the organisation’s name in its heading, never past the card’s edge', () => {
		expect(declared(page, '.page-fundraise-heading')['overflow-wrap']).toBe('anywhere');
	});
});

describe('a program’s page', () => {
	it('wraps the description and the heading over the card as it wraps the program’s name, never past the column', () => {
		const wrap = declared(page, '.page-program-name')['overflow-wrap'];
		expect(wrap).toBe('anywhere');
		for (const selector of ['.page-program-description', '.page-program .page-profile-box-heading'])
			expect(declared(page, selector)['overflow-wrap'], selector).toBe(wrap);
	});
});
