import { describe, expect, it } from 'vitest';
import { mountScreen } from '$lib/supporter/area/area.testing';
import { PreviewStory } from './preview';

describe('PreviewStory', () => {
	it('exposes link destinations beside their labels with no live anchor for staff review', () => {
		const doc = JSON.stringify({
			type: 'doc',
			content: [
				{
					type: 'paragraph',
					content: [
						{ type: 'text', text: 'See ' },
						{
							type: 'text',
							text: 'our site',
							marks: [{ type: 'link', attrs: { href: 'https://example.org/pantry' } }]
						},
						{ type: 'text', text: ' for photos.' }
					]
				}
			]
		});
		const { root } = mountScreen(() => <PreviewStory story={doc} />);
		expect(root.querySelector('a')).toBeNull();
		expect(root.textContent).toBe('See “our site” (https://example.org/pantry) for photos.');
	});
});
