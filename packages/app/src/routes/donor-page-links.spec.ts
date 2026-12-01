import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { linkedSheets } from '$lib/supporter/linked-sheets.testing';

// a stored page's goal bar wears `ds-progress` (../lib/donate/sections/goal-bar.tsx), a class only
// the registry's progress-css draws: a route whose `links` drops that sheet, or falls back to
// `SITE_CHROME_SHEETS`, paints the bar bare and errors nowhere.

const PLAIN_PAGE = join(import.meta.dirname, '../lib/donate/plain-page.tsx');

describe.each([
	['$slug', () => import('./$slug')],
	['_index', () => import('./_index')],
	['preview.$pageId', () => import('./preview.$pageId')]
])('the %s route’s links', (_name, load) => {
	it('link the registry’s progress sheet', async () => {
		const sheets = await linkedSheets([PLAIN_PAGE], async () =>
			(await load())
				.links()
				.flatMap((link) => ('href' in link && link.href ? [{ href: link.href }] : []))
		);
		expect(sheets.map((file) => file.split('/').pop())).toContain('progress-css.css');
	}, 60_000);
});
