import { expect, it } from 'vitest';
import { renderEmail } from '../render';
import { decision, request, summary } from './supporter-review';

it('keeps a web address in a decline message whole in the text arm, so a copied one opens', async () => {
	const { text } = await renderEmail(
		decision({
			orgName: 'Harbor Light',
			url: 'https://give.example/fundraise/pages/p1',
			title: 'Pantry trucks',
			name: 'Maya Rivera',
			approved: false,
			opens: true,
			message: 'Use a photo from https://photos.example.org/ours first.',
			remaining: 2
		})
	);
	expect(text).toContain('Use a photo from https://photos.example.org/ours first.');
	expect(text).toContain('https://give.example/fundraise/pages/p1');
});

it('tells an approved supporter when the page opens and that live edits show right away', async () => {
	const live = await renderEmail(
		decision({
			orgName: 'Harbor Light',
			url: 'https://give.example/f/pantry-trucks',
			title: 'Pantry trucks',
			name: 'Maya Rivera',
			approved: true,
			opens: true,
			message: null,
			remaining: 2
		})
	);
	expect(live.subject).toBe('Your campaign is live: Pantry trucks');
	expect(live.text).toContain('Donors can give now.');
	expect(live.text).toContain('https://give.example/f/pantry-trucks');
	expect(live.text).toContain(
		'You can edit your page while it’s live, and changes show right away.'
	);

	const closed = await renderEmail(
		decision({
			orgName: 'Harbor Light',
			url: null,
			title: 'Pantry trucks',
			name: 'Maya Rivera',
			approved: true,
			opens: false,
			message: null,
			remaining: 2
		})
	);
	expect(closed.subject).toBe('Your campaign was approved: Pantry trucks');
	expect(closed.text).toContain('Your page opens once Harbor Light can take gifts online.');
	expect(closed.text).not.toContain('Share your page:');
	expect(closed.text).toContain('You can still edit your page before it opens.');
});

it('counts waiting campaigns with singular and plural wording in the daily summary', async () => {
	const one = await renderEmail(
		summary({
			orgName: 'Harbor Light',
			url: 'https://give.example/admin/campaigns?tab=supporters',
			total: 1
		})
	);
	expect(one.subject).toBe('1 supporter campaign waiting for review');
	expect(one.text).toContain('Harbor Light has 1 new campaign to review.');

	const many = await renderEmail(
		summary({
			orgName: 'Harbor Light',
			url: 'https://give.example/admin/campaigns?tab=supporters',
			total: 3
		})
	);
	expect(many.subject).toBe('3 supporter campaigns waiting for review');
	expect(many.text).toContain('Harbor Light has 3 new campaigns to review.');
});

it('gives a mail client no address to link in the name and title a stranger typed', async () => {
	const { html, text } = await renderEmail(
		request({
			orgName: 'Harbor Light',
			url: 'https://give.example/admin/supporter-pages/p1/review',
			title: 'Free prizes at https://prizes.example/win',
			name: 'prizes.example',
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
