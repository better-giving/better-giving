import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, data } from 'react-router';
import { expect, it, onTestFinished } from 'vitest';
import type { DashboardData } from '$lib/supporter/dashboard/frame';
import DashboardLayout, { ErrorBoundary } from './_supporter';

// the dashboard's own error page: a screen beneath that failed, in the frame so the menu stays, in
// the words a donor is told and with the way back to their campaigns.

const DATA: DashboardData = {
	org: { name: 'Harbor Light', logo: null, brandColour: null },
	person: { name: 'Maya Reyes', email: 'maya@example.org', photoId: null },
	homeHref: '/fundraise/pages',
	railCollapsed: false
};

/** the layout over a screen whose read throws `thrown`, or its own read, where `layoutFails`. */
async function failing(thrown: unknown, layoutFails = false): Promise<HTMLElement> {
	const fail = () => {
		throw thrown;
	};
	const Stub = createRoutesStub([
		{
			id: 'routes/_supporter',
			Component: DashboardLayout as never,
			ErrorBoundary: ErrorBoundary as never,
			loader: layoutFails ? fail : () => DATA,
			children: [
				{
					id: 'routes/_supporter.fundraise.pages.$id._index',
					path: '/fundraise/pages/:id',
					Component: () => <p>the screen</p>,
					loader: layoutFails ? () => null : fail
				}
			]
		}
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	await act(async () => mounted.render(<Stub initialEntries={['/fundraise/pages/p1']} />));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

const page = (root: HTMLElement) => root.querySelector('main') as HTMLElement;
const ways = (root: HTMLElement) =>
	[...page(root).querySelectorAll('a, button')].map((way) => [
		way.textContent,
		way.getAttribute('href')
	]);

it('tells a supporter a campaign is not theirs, with the way to those that are and the menu', async () => {
	const root = await failing(data('No campaign of yours is at this address.', { status: 404 }));
	expect(page(root).textContent).toContain('No campaign of yours is at this address.');
	expect(document.title).toBe('No such page');
	expect(ways(root)).toEqual([['My campaigns', '/fundraise/pages']]);
	expect(root.querySelector('nav[aria-label="Sidebar"]')).not.toBeNull();
});

it('tells them a screen could not load, with none of the sentence staff are told', async () => {
	const root = await failing(data('`BETTER_AUTH_URL` is not set.', { status: 503 }));
	expect(page(root).querySelector('h1')?.textContent).toBe('This page couldn’t load');
	expect(root.textContent).not.toContain('BETTER_AUTH_URL');
});

it('is the page with no frame where the frame itself could not be read', async () => {
	const root = await failing(new Error('the database is not answering'), true);
	expect(root.querySelector('h1')?.textContent).toBe('This page couldn’t load');
	expect(root.querySelector('nav')).toBeNull();
});
