import { act, createElement } from 'react';
import { useActionData } from 'react-router';
import { expect, it } from 'vitest';
import { ACCOUNT, button, mountScreen, ORG, one } from '$lib/supporter/area/area.testing';
import EditRoute from './fundraise.pages.$id._index';

// Publish my page and End campaign through the route, whose in-flight state and answer let the press
// go again.

const LOADED = {
	org: ORG,
	account: ACCOUNT,
	page: {
		name: 'Maya Reyes',
		title: 'Keep the pantry trucks running this winter',
		story: 'I drive the Thursday route.',
		photoId: null,
		status: 'pending',
		hidden: false,
		hiddenNote: null,
		goalMinor: 500_000,
		raisedMinor: 0,
		gifts: 0,
		currency: 'USD',
		deletedAt: '2026-11-18T12:00:00.000Z',
		opens: false,
		address: '/f/keep-the-pantry-trucks-7k2p',
		url: 'https://give.example.org/f/keep-the-pantry-trucks-7k2p'
	},
	orgContactEmail: null,
	justPublished: false,
	publishOpen: true,
	listHref: '/fundraise/pages'
};

/** the route's screen, every post to it refused as `refused`. */
const refusing = (refused: 'publish' | 'end') =>
	mountScreen(
		function Route() {
			return createElement(EditRoute as never, {
				loaderData: LOADED,
				actionData: useActionData(),
				params: {},
				matches: []
			});
		},
		() => ({ refused })
	);

it('says each time that a publish did not land, and takes the next press', async () => {
	const { root, posted } = refusing('publish');
	for (const presses of [1, 2, 3]) {
		await act(async () => button(root, 'Publish my page').click());
		expect(posted).toHaveLength(presses);
		expect(one(root, '.sa-press [role="alert"]').textContent).toBe(
			'Couldn’t publish it. Try again.'
		);
	}
});

it('says in the confirm each time that an end did not land, and takes the next press', async () => {
	const { root, posted } = refusing('end');
	act(() => button(root, 'End campaign').click());
	const dialog = one(root, 'dialog');
	for (const presses of [1, 2, 3]) {
		await act(async () => button(dialog, 'End campaign').click());
		expect(posted).toHaveLength(presses);
		expect(one(dialog, '[role="alert"]').textContent).toBe('Couldn’t end it. Try again.');
	}
});
