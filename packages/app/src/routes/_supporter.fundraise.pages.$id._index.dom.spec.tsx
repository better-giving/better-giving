import { act, createElement } from 'react';
import { useActionData } from 'react-router';
import { expect, it } from 'vitest';
import { button, mountScreen, ORG, one } from '$lib/supporter/area/area.testing';
import EditRoute from './_supporter.fundraise.pages.$id._index';

// Save, Publish and End campaign through the route, whose in-flight state and answer let the press go
// again.

const LOADED = {
	orgName: ORG.name,
	page: {
		title: 'Keep the pantry trucks running this winter',
		story: 'I drive the Thursday route.',
		photoId: null,
		status: 'pending',
		hidden: false,
		hiddenNote: null,
		goalMinor: 500_000,
		goalSmart: false,
		raisedMinor: 0,
		gifts: 0,
		currency: 'USD',
		deletedAt: '2026-11-18T12:00:00.000Z',
		endDate: '',
		endedOn: null,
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
const refusing = (refused: 'save' | 'publish' | 'end') =>
	mountScreen(
		function Route() {
			return createElement(EditRoute as never, {
				loaderData: LOADED,
				actionData: useActionData(),
				params: { id: 'p1' },
				matches: []
			});
		},
		() => ({ refused })
	);

it.each([
	['save', 'Save', 'Couldn’t save your changes.', 'Try again.'],
	['publish', 'Publish', 'Couldn’t publish it.', 'Try again.']
] as const)(
	'says each time that a %s did not land, and takes the next press',
	async (refused, words, wrong, fix) => {
		const { root, posted } = refusing(refused);
		for (const presses of [1, 2, 3]) {
			await act(async () => button(root, words).click());
			expect(posted).toHaveLength(presses);
			const said = one(root, '.adm-ownsave [role="alert"]');
			expect([...said.querySelectorAll('p')].map((line) => line.textContent)).toEqual([wrong, fix]);
		}
	}
);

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
