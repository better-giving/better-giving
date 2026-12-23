import { describe, expect, it } from 'vitest';
import { screenTitle } from './screen-title';

describe('a screen title', () => {
	it('is the screen’s name, then the organization’s', () => {
		const layout = { id: 'routes/_app', loaderData: { orgName: 'Riverbank Trust' } };

		expect(screenTitle('Donors', [{ id: 'root' }, layout])).toBe('Donors - Riverbank Trust');
	});

	it.each([
		['no organization is saved', { orgName: null }],
		['the layout’s reading failed', undefined]
	])('is the screen’s name alone where %s', (_, loaderData) => {
		expect(screenTitle('Donors', [{ id: 'routes/_app', loaderData }])).toBe('Donors');
	});
});
