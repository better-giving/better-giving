import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONFIGURATION_DOC_SECTIONS, configurationDocUrl } from './deployment-wording';

// every admin setup link points at an anchor in `docs/configuration.md` through `configurationDocUrl`.
// this spec verifies that every linked section actually exists as a GitHub heading slug in
// `docs/configuration.md` so renaming a heading cannot silently leave a broken admin link.

const CONFIG_DOC = readFileSync(
	resolve(import.meta.dirname, '../../../../docs/configuration.md'),
	'utf8'
);

function githubSlug(heading: string): string {
	return heading
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9\s-]/g, '')
		.replace(/\s+/g, '-');
}

describe('configurationDocUrl', () => {
	const slugs = new Set(
		[...CONFIG_DOC.matchAll(/^#{1,6}\s+(.+)$/gm)].map((match) => githubSlug(match[1] ?? ''))
	);

	it.each(CONFIGURATION_DOC_SECTIONS)(
		'resolves #%s to an existing heading in docs/configuration.md',
		(section) => {
			expect(slugs.has(section)).toBe(true);
			expect(configurationDocUrl(section)).toMatch(
				new RegExp(`^https://github\\.com/.+/blob/main/docs/configuration\\.md#${section}$`)
			);
		}
	);
});
