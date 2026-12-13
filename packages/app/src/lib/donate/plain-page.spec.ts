import { createRequire } from 'node:module';
import { expect, it, vi } from 'vitest';
import { donorPageLinks, FIELD_SHEETS } from './plain-page';

// the sheets a donor page links, in the order `donorPageLinks()` in ./plain-page.tsx states: the
// form's the page's own chrome reads, in the order `sheetsFor` in packages/form/src/element.ts
// adopts them — its tokens, the registry's button, a page's further controls, the busy ring, then
// its parts, layout and motion — and then the faces, the registry's eyebrow and the page's own
// chrome. the gift form adopts its own sheets in its shadow root, so none is linked for it.
//
// the spec pool processes no css, so a `?url` import of a sheet reads as an empty string here and
// empty hrefs would say nothing about which sheet stands where. each import is answered with its
// own specifier instead.

vi.mock('@better-giving/form/styles/tokens.css?url', () => ({ default: 'form/tokens' }));
vi.mock('@better-giving/form/registry/styles/button-css.css?url', () => ({
	default: 'registry/button'
}));
vi.mock('@better-giving/form/registry/styles/field-css.css?url', () => ({
	default: 'registry/field'
}));
vi.mock('@better-giving/operator/registry/styles/spinner-css.css?url', () => ({
	default: 'registry/spinner'
}));
vi.mock('@better-giving/form/styles/parts.css?url', () => ({ default: 'form/parts' }));
vi.mock('@better-giving/form/styles/layout.css?url', () => ({ default: 'form/layout' }));
vi.mock('@better-giving/form/styles/motion.css?url', () => ({ default: 'form/motion' }));
vi.mock('@better-giving/operator/styles/fonts.css?url', () => ({ default: 'operator/fonts' }));
vi.mock('@better-giving/operator/registry/styles/lead-css.css?url', () => ({
	default: 'registry/lead'
}));
vi.mock('./page.css?url', () => ({ default: 'page' }));
vi.mock('@better-giving/operator/styles/fonts/RedHatDisplay-SemiBold.woff2?url', () => ({
	default: 'operator/display-600'
}));

/** the stylesheets among a page's links, by href. */
const sheets = (links: ReturnType<typeof donorPageLinks>) =>
	links.filter((link) => link.rel === 'stylesheet').map((link) => link.href);

// the page's title is red hat display at `--_w-bold`, 600 (`.page-title` in ./page.css), the face
// whose wrap moves the gift form under it most; asked for from the head, its file is fetched
// alongside the sheets rather than after the sheet that names it is read.
it('asks for the heading’s face first, as a font the sheet will use', () => {
	const [first, ...rest] = donorPageLinks();
	expect(first).toEqual({
		rel: 'preload',
		href: 'operator/display-600',
		as: 'font',
		type: 'font/woff2',
		crossOrigin: 'anonymous'
	});
	expect(rest.every((link) => link.rel === 'stylesheet')).toBe(true);
});

it('reaches the heading’s face through the operator package’s exports', () => {
	const require = createRequire(import.meta.url);
	expect(
		require.resolve('@better-giving/operator/styles/fonts/RedHatDisplay-SemiBold.woff2')
	).toMatch(/\/packages\/operator\/src\/styles\/fonts\/RedHatDisplay-SemiBold\.woff2$/);
});

it('links the form’s sheets the page reads, with no control sheet the page draws none of', () => {
	expect(sheets(donorPageLinks())).toEqual([
		'form/tokens',
		'registry/button',
		'registry/spinner',
		'form/parts',
		'form/layout',
		'form/motion',
		'operator/fonts',
		'registry/lead',
		'page'
	]);
});

it('links a page’s further controls among the registry’s, ahead of the form’s parts', () => {
	expect(sheets(donorPageLinks(['registry/extra'], FIELD_SHEETS))).toEqual([
		'form/tokens',
		'registry/button',
		'registry/field',
		'registry/spinner',
		'form/parts',
		'form/layout',
		'form/motion',
		'operator/fonts',
		'registry/lead',
		'registry/extra',
		'page'
	]);
});

// the mocks above answer the specifiers whether or not the form package exports them, so the two
// registry sheets are resolved here the way the build resolves them, through its `exports` map.
it('reaches the registry’s control sheets through the form package’s exports', () => {
	const require = createRequire(import.meta.url);
	for (const name of ['button-css', 'field-css']) {
		expect(require.resolve(`@better-giving/form/registry/styles/${name}.css`)).toMatch(
			new RegExp(`/packages/form/src/registry/styles/${name}\\.css$`)
		);
	}
});
