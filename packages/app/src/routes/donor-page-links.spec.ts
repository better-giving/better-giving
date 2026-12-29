import { stripComments } from '@better-giving/operator/styles/raw-values';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { linkedSheets } from '$lib/supporter/linked-sheets.testing';

// the goal bar of a stored page or a program's wears `ds-progress`
// (../lib/donate/sections/goal-bar.tsx), a class only the registry's progress-css draws: a route
// whose `links` drops that sheet, or falls back to `SITE_CHROME_SHEETS`, paints the bar bare and
// errors nowhere. where a page forgets the share button's sheets, its dialog opens as the browser's
// own bare box, the address field in it too. the preview draws the button and never opens the
// dialog. a way to help's photo is sized by registry classes alone, so without their sheets it
// stands at its own full size.

const PLAIN_PAGE = join(import.meta.dirname, '../lib/donate/plain-page.tsx');
const PROGRAM_PAGE = join(import.meta.dirname, '../lib/donate/program-page.tsx');
const FUNDRAISER_PAGE = join(import.meta.dirname, '../lib/supporter/public/fundraiser-page.tsx');

const BUTTON = ['bare-icon-button-css.css', 'tooltip-css.css'];
const SHARE = [...BUTTON, 'dialog-css.css', 'field-css.css'];
const STORED = ['progress-css.css', ...SHARE];
const WAYS = ['image-css.css', 'photo-link-css.css', 'card-css.css', 'link-card-css.css'];

describe.each([
	['$slug', STORED, () => import('./$slug')],
	['_index', [...STORED, ...WAYS], () => import('./_index')],
	['preview.$pageId', ['progress-css.css', ...BUTTON, ...WAYS], () => import('./preview.$pageId')],
	['programs.$id', [...STORED, ...WAYS], () => import('./programs.$id')],
	['f.$slug', SHARE, () => import('./f.$slug')]
])('the %s route’s links', (_name, drawn, load) => {
	it('link the registry’s sheets its page is drawn with', async () => {
		const sheets = await linkedSheets([PLAIN_PAGE, PROGRAM_PAGE, FUNDRAISER_PAGE], async () =>
			(await load())
				.links()
				.flatMap((link) => ('href' in link && link.href ? [{ href: link.href }] : []))
		);
		const files = sheets.map((file) => file.split('/').pop());
		expect(drawn.filter((file) => !files.includes(file))).toEqual([]);
	}, 60_000);
});

// the face a route preloads (`donorPageLinks`' title weight) is the red hat display file its page's
// title is drawn in: the weight that title's rule sets, its `var()` followed into the sheet that
// declares it. a preload at another weight fetches a file the title never uses, and the title still
// lands late.
const read = (path: string) => readFileSync(join(import.meta.dirname, path), 'utf8');
const SHEETS = [
	read('../lib/donate/page.css'),
	read('../lib/supporter/public/fundraiser.css'),
	read('../lib/supporter/area/area.css'),
	read('../../../form/src/styles/tokens.css')
].map(stripComments);

/** the weight the rule whose selector list ends in `selector` sets, its custom property resolved. */
function titleWeight(selector: string): number {
	for (const sheet of SHEETS) {
		const body = new RegExp(`(?:^|[},])\\s*\\${selector}\\s*\\{([^}]*)\\}`, 'm').exec(sheet)?.[1];
		const weight = body && /font-weight:\s*([^;]+);/.exec(body)?.[1]?.trim();
		if (!weight) continue;
		const name = /^var\((--[\w-]+)\)$/.exec(weight)?.[1];
		if (name === undefined) return Number(weight);
		for (const declaring of SHEETS) {
			const value = new RegExp(`(?<![\\w-])${name}:\\s*(\\d+);`).exec(declaring)?.[1];
			if (value) return Number(value);
		}
	}
	throw new Error(`no font-weight on ${selector}`);
}

const SOURCES = [
	PLAIN_PAGE,
	PROGRAM_PAGE,
	join(import.meta.dirname, '../lib/donate/gift-page.tsx'),
	FUNDRAISER_PAGE,
	join(import.meta.dirname, '../lib/supporter/area/links.ts')
];

const FILE_AT = { 600: 'RedHatDisplay-SemiBold.woff2', 700: 'RedHatDisplay-Bold.woff2' } as const;

describe.each([
	['$slug', '.page-title', () => import('./$slug')],
	['_index', '.page-profile-name', () => import('./_index')],
	['programs.$id', '.page-program-name', () => import('./programs.$id')],
	['gift.$token', '.gift-title', () => import('./gift.$token')],
	['f.$slug', '.fundraiser-title', () => import('./f.$slug')],
	['fundraise._index', '.sa-h1', () => import('./fundraise._index')]
])('the %s route’s title face', (_name, title, load) => {
	it(`is preloaded at the weight ${title} is drawn at, and no other`, async () => {
		const weight = titleWeight(title);
		expect(weight === 600 || weight === 700).toBe(true);
		const preloaded: string[] = [];
		await linkedSheets(SOURCES, async () => {
			for (const link of (await load()).links())
				if ('rel' in link && link.rel === 'preload' && 'href' in link && link.href)
					preloaded.push(link.href.split('/').pop() ?? '');
			return [];
		});
		expect(preloaded).toEqual([FILE_AT[weight as keyof typeof FILE_AT]]);
	}, 60_000);
});

it('preloads no face on the preview, which draws a campaign’s title or the Donation page’s', async () => {
	const preloaded = await linkedSheets([PLAIN_PAGE], async () =>
		(await import('./preview.$pageId'))
			.links()
			.flatMap((link) =>
				'rel' in link && link.rel === 'preload' && link.href ? [{ href: link.href }] : []
			)
	);
	expect(preloaded).toEqual([]);
}, 60_000);
