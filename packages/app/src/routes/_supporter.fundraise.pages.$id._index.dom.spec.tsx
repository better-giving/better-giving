import { act, createElement, useState } from 'react';
import { useActionData } from 'react-router';
import { expect, it } from 'vitest';
import { button, mountScreen, ORG, one } from '$lib/supporter/area/area.testing';
import { INTENTS } from '$lib/supporter/area/forms';
import EditRoute from './_supporter.fundraise.pages.$id._index';

// Send for approval and End campaign through the route, whose in-flight state and answer let the
// press go again.

const FIELDS = {
	title: 'Keep the pantry trucks running this winter',
	story: 'I drive the Thursday route.',
	photoId: null,
	goalMinor: 500_000,
	goalSmart: false,
	endDate: ''
};

const LOADED = {
	orgName: ORG.name,
	accepting: true,
	held: null,
	deletedAt: null,
	review: {
		id: 'r1',
		status: 'declined',
		version: 1,
		submittedAt: '2026-11-11T12:00:00.000Z',
		message: null
	},
	live: FIELDS,
	page: {
		...FIELDS,
		status: 'live',
		raisedMinor: 0,
		gifts: 0,
		currency: 'USD',
		opens: false,
		hidden: false,
		address: '/f/keep-the-pantry-trucks-7k2p',
		url: 'https://give.example.org/f/keep-the-pantry-trucks-7k2p'
	},
	listHref: '/fundraise/pages'
};

/** the route's screen, every post to it refused as `refused`. */
const refusing = (refused: typeof INTENTS.submitReview | typeof INTENTS.end) =>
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

it('says each time that a send did not land, and takes the next press', async () => {
	const { root, posted } = refusing(INTENTS.submitReview);
	for (const presses of [1, 2, 3]) {
		await act(async () => button(root, 'Send for approval').click());
		expect(posted).toHaveLength(presses);
		expect(one(root, '.adm-ownsave [role="alert"]').textContent).toBe(
			'Couldn’t send this version. Check the latest campaign status before trying again.'
		);
	}
});

it('says in the confirm each time that an end did not land, and takes the next press', async () => {
	const { root, posted } = refusing(INTENTS.end);
	act(() => button(root, 'End campaign').click());
	const dialog = one(root, 'dialog');
	for (const presses of [1, 2, 3]) {
		await act(async () => button(dialog, 'End campaign').click());
		expect(posted).toHaveLength(presses);
		expect(one(dialog, '[role="alert"]').textContent).toBe('Couldn’t end it. Try again.');
	}
});

it.each([
	['waiting', 'Sent for approval.'],
	['withdrawn', 'Request withdrawn.']
])('says a request is %s and moves focus to the heading', (status, said) => {
	let change = () => {};
	const { root } = mountScreen(function Route() {
		const [review, setReview] = useState<object>(LOADED.review);
		change = () => setReview({ ...LOADED.review, version: 2, status });
		return createElement(EditRoute as never, {
			loaderData: { ...LOADED, review },
			params: { id: 'p1' },
			matches: []
		});
	});
	const spoken = () => one(root, 'p.ds-sr-only[role="status"]').textContent;
	expect(spoken()).toBe('');
	act(() => change());
	expect(spoken()).toBe(said);
	expect(document.activeElement).toBe(one(root, 'h1'));
});

it('claims no send when a refused one finds another version already sent', () => {
	let change = () => {};
	const { root } = mountScreen(function Route() {
		const [moved, setMoved] = useState(false);
		change = () => setMoved(true);
		return createElement(EditRoute as never, {
			loaderData: moved
				? { ...LOADED, review: { ...LOADED.review, version: 2, status: 'waiting' } }
				: LOADED,
			actionData: moved ? { refused: INTENTS.submitReview } : undefined,
			params: { id: 'p1' },
			matches: []
		});
	});
	act(() => change());
	expect(one(root, '[role="alert"]').textContent).toContain('Another version was already sent.');
	expect(one(root, 'p.ds-sr-only[role="status"]').textContent).toBe('');
});
