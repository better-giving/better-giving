import { expect, it } from 'vitest';
import { renderEmail } from '../render';
import { decision } from './supporter-review';

it('keeps a web address in a decline message whole in the text arm, so a copied one opens', async () => {
	const { text } = await renderEmail(
		decision({
			orgName: 'Harbor Light',
			url: 'https://give.example/fundraise/pages/p1',
			title: 'Pantry trucks',
			name: 'Maya Rivera',
			edit: false,
			approved: false,
			message: 'Use a photo from https://photos.example.org/ours first.',
			remaining: 2
		})
	);
	expect(text).toContain('Use a photo from https://photos.example.org/ours first.');
	expect(text).toContain('https://give.example/fundraise/pages/p1');
});
