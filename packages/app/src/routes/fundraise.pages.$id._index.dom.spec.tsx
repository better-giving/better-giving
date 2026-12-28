import { act, createElement } from 'react';
import { useActionData } from 'react-router';
import { expect, it } from 'vitest';
import { ACCOUNT, button, mountScreen, ORG, one } from '$lib/supporter/area/area.testing';
import ManageRoute from './fundraise.pages.$id._index';

// Publish my page through the route, whose in-flight state and answer let the press go again.

const LOADED = {
	org: ORG,
	account: ACCOUNT,
	page: {
		id: 'p1',
		title: 'Keep the pantry trucks running this winter',
		status: 'pending',
		hidden: false,
		hiddenNote: null,
		goalMinor: 500_000,
		raisedMinor: 0,
		gifts: 0,
		currency: 'USD',
		endedAt: null,
		deletedAt: '2026-11-18T12:00:00.000Z',
		publishedAt: null,
		opens: false,
		address: '/f/keep-the-pantry-trucks-7k2p',
		url: 'https://give.example.org/f/keep-the-pantry-trucks-7k2p',
		giftList: [],
		giftTotal: 0,
		giftNext: null
	},
	orgContactEmail: null,
	justPublished: false,
	publishOpen: true,
	backHref: '/fundraise/pages',
	editHref: '/fundraise/pages/p1/edit'
};

it('says each time that a publish did not land, and takes the next press', async () => {
	const { root, posted } = mountScreen(
		function Route() {
			return createElement(ManageRoute as never, {
				loaderData: LOADED,
				actionData: useActionData(),
				params: {},
				matches: []
			});
		},
		() => ({ refused: 'publish' })
	);
	for (const presses of [1, 2, 3]) {
		await act(async () => button(root, 'Publish my page').click());
		expect(posted).toHaveLength(presses);
		expect(one(root, 'main > .sa-head [role="alert"]').textContent).toBe(
			'Couldn’t publish it. Try again.'
		);
	}
});
