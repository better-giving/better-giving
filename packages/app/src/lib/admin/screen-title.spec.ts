import { describe, expect, it } from 'vitest';
import { screenTitle } from './screen-title';

describe('a screen title', () => {
	it('is the screen’s own name', () => {
		expect(screenTitle('Gifts', [])).toBe('Gifts');
	});

	it('carries no joiner after the name, whatever the matches say', () => {
		const title = screenTitle('Gifts', [{ id: 'routes/_app', loaderData: { orgName: 'Hope' } }]);

		expect(title).toBe('Gifts');
		expect(title).not.toMatch(/[·•|/–—-]/);
	});
});
