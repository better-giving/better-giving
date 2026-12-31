import { expect, it } from 'vitest';
import { renderEmail } from '../render';
import { decision, request } from './supporter-review';

it('keeps a web address in a decline message whole in the text arm, so a copied one opens', async () => {
	const { text } = await renderEmail(
		decision({
			orgName: 'Harbor Light',
			url: 'https://give.example/fundraise/pages/p1',
			title: 'Pantry trucks',
			name: 'Maya Rivera',
			edit: false,
			approved: false,
			opens: true,
			message: 'Use a photo from https://photos.example.org/ours first.',
			remaining: 2
		})
	);
	expect(text).toContain('Use a photo from https://photos.example.org/ours first.');
	expect(text).toContain('https://give.example/fundraise/pages/p1');
});

it('gives a mail client no address to link in the name and title a stranger typed', async () => {
	const { html, text } = await renderEmail(
		request({
			orgName: 'Harbor Light',
			url: 'https://give.example/admin/supporter-pages/p1/review',
			title: 'Free prizes at https://prizes.example/win',
			name: 'prizes.example',
			edit: false,
			goalMinor: null,
			smart: false,
			currency: 'USD',
			endsAt: null,
			endsZone: null
		})
	);
	expect(html.slice(html.indexOf('<body'))).not.toContain('prizes.example');
	expect(text).toContain('Free prizes at https://prizes.example/win');
});
