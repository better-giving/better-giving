import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, Link, Outlet } from 'react-router';
import { expect, it, onTestFinished } from 'vitest';
import { one } from '../area/area.testing';
import { type DashboardData, DashboardFrame } from './frame';

// the dashboard's frame: which row is marked, whose account it is, and where each way out leads.

const DATA: DashboardData = {
	org: { name: 'Harbor Light', logo: null, brandColour: '#0f766e' },
	person: { name: 'Maya Reyes', email: 'maya@example.org', photoId: null },
	homeHref: '/fundraise/pages',
	railCollapsed: false
};

/** the frame around a page of each address, opened at `at`, and every body posted to Sign out. */
function framed(at: string, data: DashboardData = DATA) {
	const signedOut: FormData[] = [];
	const page = (title: string) => () => (
		<>
			<h1 tabIndex={-1}>{title}</h1>
			<Link to="/fundraise/profile">Move</Link>
		</>
	);
	const Stub = createRoutesStub([
		{
			Component: () => (
				<DashboardFrame data={data}>
					<Outlet />
				</DashboardFrame>
			),
			children: [
				{ path: '/fundraise/gifts', Component: page('My gifts') },
				{ path: '/fundraise/recurring', Component: page('Recurring gifts') },
				{ path: '/fundraise/profile', Component: page('Edit profile') },
				{ path: '/fundraise/pages', Component: page('My campaigns') },
				{ path: '/fundraise/pages/:id', Component: page('Edit campaign') }
			]
		},
		{
			path: '/fundraise/sign-out',
			action: async ({ request }) => {
				signedOut.push(await request.formData());
				return null;
			}
		}
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(<Stub initialEntries={[at]} />));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return { root, signedOut };
}

/** a key where focus is, as the menu's machine hears one. */
const press = (key: string) =>
	act(async () => {
		document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
	});

const marked = (root: HTMLElement) =>
	[...root.querySelectorAll('.ds-shell-sidebar .ds-nav-link[aria-current]')].map((row) => [
		row.textContent,
		row.getAttribute('aria-current')
	]);

it.each([
	['/fundraise/gifts', 'My gifts', 'page', 'My gifts'],
	['/fundraise/recurring', 'Recurring gifts', 'page', 'Recurring gifts'],
	['/fundraise/pages', 'My campaigns', 'page', 'My campaigns'],
	['/fundraise/pages/p1', 'My campaigns', 'true', 'Harbor Light'],
	['/fundraise/profile', 'Edit profile', 'page', 'Edit profile']
])('marks the row %s is under, and names the phone’s bar', (at, row, current, bar) => {
	const { root } = framed(at);
	expect(marked(root)).toEqual([[row, current]]);
	expect(one(root, '.ds-shell-bar-title').textContent).toBe(bar);
});

it('leads the organisation’s name to the dashboard, never to the public site', () => {
	const { root } = framed('/fundraise/profile');
	const home = one(root, '.ds-shell-sidebar .ds-shell-mark a');
	expect([home.textContent, home.getAttribute('href')]).toEqual([
		'Harbor Light',
		'/fundraise/pages'
	]);
});

it('draws the person’s photo over their initials, and the organisation’s name nowhere in the account', () => {
	const account = (data?: DashboardData) =>
		one(framed('/fundraise/pages', data).root, '.ds-shell-sidebar .ds-shell-account-btn');
	expect(account().querySelector('img')).toBeNull();
	expect(account().textContent).toBe('MRMaya Reyes');
	const pictured = account({ ...DATA, person: { ...DATA.person, photoId: 'img-1' } });
	expect(one(pictured, 'img').getAttribute('src')).toBe('/image/img-1');
});

it('offers the public site and Sign out, which posts the sign-out', async () => {
	const { root, signedOut } = framed('/fundraise/pages');
	act(() => one(root, '.ds-shell-sidebar .ds-shell-account-btn').focus());
	await press('ArrowDown');
	const rows = [...root.querySelectorAll<HTMLElement>('.ds-shell-sidebar [role="menuitem"]')];
	expect(rows.map((row) => [row.textContent, row.getAttribute('href')])).toEqual([
		['View public site', '/'],
		['Sign out', null]
	]);
	await press('End');
	await press('Enter');
	await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
	expect(signedOut.map((body) => body.get('intent'))).toEqual(['sign-out']);
});

it('moves focus to the title of a page arrived at by a link', async () => {
	const { root } = framed('/fundraise/pages');
	await act(async () =>
		[...root.querySelectorAll('a')].find((a) => a.textContent === 'Move')?.click()
	);
	expect(document.activeElement?.textContent).toBe('Edit profile');
});

it('takes the organisation’s colour as the accent, and the sheet’s own where it has none', () => {
	expect(framed('/fundraise/pages').root.querySelector('style')?.textContent).toContain(
		':root:root'
	);
	const plain = framed('/fundraise/pages', { ...DATA, org: { ...DATA.org, brandColour: null } });
	expect(plain.root.querySelector('style')).toBeNull();
});
