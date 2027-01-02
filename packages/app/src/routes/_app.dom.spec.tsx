import { Mark } from '@better-giving/operator/components/status/Mark';
import { useToast } from '@better-giving/operator/components/status/Toasts';
import { act, type ComponentProps, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, data, Link, useLoaderData } from 'react-router';
import { expect, it, onTestFinished } from 'vitest';
import { toasts } from '$lib/admin/toasts.testing';
import ProtectedLayout, { ErrorBoundary } from './_app';

// what the layout frames: the shell each viewer gets, the line over a move, the way out, and the
// state a failed screen is drawn as inside the frame. a screen's own heading and trail are the
// screen's (each route's `PageHeading`), so the layout draws neither.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * mounts `tree` into a document that lives as long as the case, and hands back its root element.
 */
async function mount(tree: ReactNode): Promise<HTMLElement> {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	// async, because the stub runs the loaders before it renders the screen.
	await act(async () => mounted.render(tree));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

/** the inner markup of the svg `Mark` draws for `name`. */
function glyphDrawing(name: ComponentProps<typeof Mark>['name']): string {
	const holder = document.createElement('div');
	const mounted = createRoot(holder);
	act(() => mounted.render(<Mark name={name} />));
	const drawing = holder.querySelector('svg')?.innerHTML ?? '';
	act(() => mounted.unmount());
	return drawing;
}

type Drawn = Parameters<typeof ProtectedLayout>[0]['loaderData'];

const drawnFor = (
	deployer: boolean,
	railCollapsed = false,
	orgLogo: string | null = null,
	orgName: string | null = 'Riverbank Trust'
): Drawn => ({
	waiting: 0,
	orgName,
	orgLogo,
	staff: { name: 'Nadia Hart', email: 'nadia@riverbanktrust.org' },
	deployer,
	ownPassword: false,
	viewerZone: null,
	railCollapsed
});

/** the layout as the app routes it, its loader answering `drawn`, over `children`. */
function layoutRoute(drawn: ReturnType<typeof drawnFor>, children: object[]) {
	return {
		id: 'routes/_app',
		loader: () => drawn,
		HydrateFallback: () => null,
		Component: () =>
			createElement(ProtectedLayout as never, {
				loaderData: useLoaderData(),
				params: {},
				matches: []
			}),
		ErrorBoundary,
		children
	};
}

/** the layout, set up and named, over a list screen and a screen under it. */
function frameAt(
	at: string,
	deployer = true,
	drawn: ReturnType<typeof drawnFor> = drawnFor(deployer)
): Promise<HTMLElement> {
	const Stub = createRoutesStub([
		layoutRoute(drawn, [
			{ path: '/admin/forms', Component: () => <p>the list</p> },
			{ path: '/admin/members/password', Component: () => <h1>Your password</h1> },
			{ path: '/admin/donation-page', Component: () => <p>the Donation page</p> },
			{
				path: '/admin/forms/:id',
				loader: ({ params }: { params: { id?: string } }) => {
					if (params.id === 'gone') throw data('No form here.', { status: 404 });
					if (params.id === 'broken') throw new Error('the read did not land');
					if (params.id === 'refused') throw data('Not yours to open.', { status: 403 });
					return null;
				},
				Component: () => <p>the form</p>
			}
		]) as never
	]);
	return mount(<Stub initialEntries={[at]} />);
}

it('adds no heading and no trail of its own over a screen', async () => {
	const root = await frameAt('/admin/members/password');

	expect([...root.querySelectorAll('h1')].map((h1) => h1.textContent)).toEqual(['Your password']);
	expect(root.querySelector('nav[aria-label="Breadcrumb"]')).toBeNull();
});

it('draws the screen inside the shell’s main region, under its section’s name', async () => {
	const root = await frameAt('/admin/donation-page');

	expect(root.querySelector('main')?.textContent).toBe('the Donation page');
	expect(root.querySelector('.ds-shell-bar-title')?.textContent).toBe('Home page');
});

it('says how many supporter campaigns wait on the rail’s Campaigns row, and nothing once none do', async () => {
	const badges = async (waiting: number) =>
		[
			...(await frameAt('/admin/forms', true, { ...drawnFor(true), waiting })).querySelectorAll(
				'.ds-shell-sidebar a'
			)
		].flatMap((row) => {
			const badge = row.querySelector('[role="img"]');
			return badge ? [[row.getAttribute('href'), badge.getAttribute('aria-label')]] : [];
		});

	expect(await badges(2)).toEqual([['/admin/campaigns', '2 waiting for approval']]);
	expect(await badges(0)).toEqual([]);
});

it('names who is signed in at the foot of the rail', async () => {
	const root = await frameAt('/admin/forms');

	expect(root.querySelector('.ds-shell-sidebar .ds-shell-account-name')?.textContent).toBe(
		'Nadia Hart'
	);
});

// the rail as the loader read it from the `bg_operator_rail` cookie, on the shell's first render.
it.each([
	['collapsed', true, ''],
	['open', false, null]
])('draws the rail %s on the first render as the loader read it', async (_, collapsed, marked) => {
	const Stub = createRoutesStub([
		layoutRoute(drawnFor(true, collapsed), [
			{ path: '/admin/forms', Component: () => <p>the list</p> }
		]) as never
	]);
	const root = await mount(<Stub initialEntries={['/admin/forms']} />);

	expect(root.querySelector('.ds-shell')?.getAttribute('data-collapsed')).toBe(marked);
});

it('names the organization at the sidebar’s head, beside its logo, as no link', async () => {
	const root = await frameAt('/admin/forms', true, drawnFor(true, false, '/logo.png'));

	for (const selector of ['.ds-shell-sidebar .ds-shell-mark', '.ds-shell-drawer .ds-shell-mark']) {
		const head = root.querySelector(selector);
		expect(head?.textContent, selector).toContain('Riverbank Trust');
		expect(head?.querySelector('img.adm-logo')?.getAttribute('src')).toBe('/logo.png');
		expect(head?.querySelector('a')).toBeNull();
	}
});

it.each([
	['the deployer', true],
	['a member', false]
])('draws Home page directly under Assets for %s, current on the editor', async (_, deployer) => {
	const atEditor = await frameAt('/admin/donation-page', deployer);
	const rows = [...atEditor.querySelectorAll('.ds-shell-sidebar .ds-nav-link')];
	const labels = rows.map((row) => row.textContent);
	const home = rows.find((row) => row.textContent === 'Home page');

	expect(labels.indexOf('Home page')).toBe(labels.indexOf('Assets') + 1);
	expect(home?.getAttribute('href')).toBe('/admin/donation-page');
	expect(home?.getAttribute('aria-current')).toBe('page');
	// the house glyph by its drawing, which another glyph's would not match.
	expect(home?.querySelector('svg')?.innerHTML).toBe(glyphDrawing('house'));

	const elsewhere = await frameAt('/admin/forms', deployer);
	const homeElsewhere = [...elsewhere.querySelectorAll('.ds-shell-sidebar .ds-nav-link')].find(
		(row) => row.textContent === 'Home page'
	);
	expect(homeElsewhere?.hasAttribute('aria-current')).toBe(false);
});

/** the sidebar's group titles and top-level rows, in the order it draws them. */
function rail(root: HTMLElement): string[] {
	return [
		...root.querySelectorAll(
			'.ds-shell-sidebar .ds-nav-title, .ds-shell-sidebar a.ds-nav-link .ds-nav-label'
		)
	].map((node) => node.textContent ?? '');
}

it('draws the deployer’s rows in order, under two headings', async () => {
	const root = await frameAt('/admin/forms');

	expect(rail(root)).toEqual([
		'Dashboard',
		'Donations',
		'Campaigns',
		'Donation forms',
		'Donors',
		'Assets',
		'Home page',
		'Manage',
		'Organization',
		'Programs',
		'Settings',
		'Members',
		'Payments',
		'Books',
		'Integrations',
		'API',
		'Webhooks',
		'QuickBooks',
		'Zapier',
		'AI'
	]);
});

it('draws a member none of the rows the deployer alone may open', async () => {
	const root = await frameAt('/admin/forms', false);
	const drawn = rail(root);

	expect(drawn.slice(drawn.indexOf('Manage'))).toEqual(['Manage', 'Programs', 'Members', 'Books']);
});

// a screen that fails is drawn inside the frame, so the rail stays.

it('draws a record that is not there as the 404 inside the shell, with the way to the dashboard', async () => {
	const root = await frameAt('/admin/forms/gone');
	const state = root.querySelector('main .ds-page-state');

	expect(root.querySelector('.ds-shell-sidebar')).not.toBeNull();
	expect(state?.querySelector('.ds-page-state-code')?.textContent).toBe('404');
	expect(state?.querySelector('h1')?.textContent).toBe('Page not found');
	// the answer's own sentence, which says more than the stock one.
	expect(state?.textContent).toContain('No form here.');
	const way = state?.querySelector('.ds-page-state-actions a');
	expect([way?.getAttribute('href'), way?.textContent]).toEqual(['/admin', 'Go to dashboard']);
});

it('names the failure in the tab, with the organization’s name where one is saved', async () => {
	await frameAt('/admin/forms/gone');
	expect(document.title).toBe('Page not found - Riverbank Trust');
});

it('names the project in the sidebar, and the tab by the failure alone, where no name is saved', async () => {
	const root = await frameAt('/admin/forms/gone', true, drawnFor(true, false, null, null));

	expect(document.title).toBe('Page not found');
	expect(root.querySelector('.ds-shell-sidebar')?.textContent).toContain('Better Giving');
});

it('draws the screen again inside the same shell once a retry lands', async () => {
	let reads = 0;
	const Stub = createRoutesStub([
		layoutRoute(drawnFor(true), [
			{
				path: '/admin/forms',
				loader: () => {
					reads += 1;
					if (reads === 1) throw new Error('the read did not land');
					return null;
				},
				Component: () => <p>the list</p>
			}
		]) as never
	]);
	const root = await mount(<Stub initialEntries={['/admin/forms']} />);
	await act(async () => root.querySelector<HTMLElement>('.ds-page-state-actions button')?.click());

	expect(root.querySelector('main')?.textContent).toContain('the list');
	expect(root.querySelector('.ds-page-state')).toBeNull();
	expect(root.querySelector('.ds-shell-sidebar')).not.toBeNull();
});

it('draws a read that did not land as the 500 inside the shell, with its retry', async () => {
	const root = await frameAt('/admin/forms/broken');
	const state = root.querySelector('main .ds-page-state-error');

	expect(root.querySelector('.ds-shell-sidebar')).not.toBeNull();
	expect(state?.querySelector('.ds-page-state-code')?.textContent).toBe('500');
	expect(state?.querySelector('h1')?.textContent).toBe('This page couldn’t load');
	expect(state?.textContent).toContain('Check the server logs for the cause.');
	expect(state?.querySelector('button')?.textContent).toBe('Try again');
});

it('draws a 403 as access denied, with the answer’s sentence and the way to the dashboard', async () => {
	const root = await frameAt('/admin/forms/refused');
	const state = root.querySelector('main .ds-page-state-error');

	expect(state?.querySelector('.ds-page-state-code')?.textContent).toBe('403');
	expect(state?.querySelector('h1')?.textContent).toBe('Access denied');
	expect(state?.querySelector('[role="alert"]')?.textContent).toContain('Not yours to open.');
	expect(state?.querySelector('.ds-page-state-actions a')?.getAttribute('href')).toBe('/admin');
});

// the line over a move, drawn by the layout while the router reads the next page. the stub's loaders
// never settle for `?wait`, so the navigation a press starts stays pending for the whole case.

/** the layout at the list, with a link on it to `to` whose reading never lands. */
function frameWithLinkTo(to: string): Promise<HTMLElement> {
	const waits = ({ request }: { request: Request }) =>
		new URL(request.url).searchParams.has('wait') ? new Promise<never>(() => {}) : null;
	const Stub = createRoutesStub([
		layoutRoute(drawnFor(true), [
			{ path: '/admin/forms', loader: waits, Component: () => <Link to={to}>go</Link> },
			{ path: '/admin/donors', loader: waits, Component: () => <p>donors</p> }
		]) as never
	]);
	return mount(<Stub initialEntries={['/admin/forms']} />);
}

async function follow(root: HTMLElement, text: string): Promise<void> {
	const link = [...root.querySelectorAll('a')].find((a) => a.textContent === text);
	if (!link) throw new Error(`no link reading ${text}`);
	await act(async () => {
		link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
	});
}

const line = (root: HTMLElement) => root.querySelector('.ds-route-progress');

it('draws no line at rest', async () => {
	const root = await frameWithLinkTo('/admin/donors?wait');

	expect(line(root)).toBeNull();
});

it('draws the line while a move to another page is read', async () => {
	const root = await frameWithLinkTo('/admin/donors?wait');
	await follow(root, 'go');

	expect(line(root)).not.toBeNull();
});

it('draws no line over a reading of the page already drawn', async () => {
	const root = await frameWithLinkTo('/admin/forms?wait');
	await follow(root, 'go');

	expect(line(root)).toBeNull();
});

it('keeps a toast up over the move that follows its press', async () => {
	const Saver = () => {
		const show = useToast();
		return (
			<Link to="/admin/forms" onClick={() => show('Program created')}>
				Save
			</Link>
		);
	};
	const Stub = createRoutesStub([
		layoutRoute(drawnFor(true), [
			{ path: '/admin/programs/new', Component: Saver },
			{ path: '/admin/forms', Component: () => <p>the list</p> }
		]) as never
	]);
	const root = await mount(<Stub initialEntries={['/admin/programs/new']} />);

	await act(async () => root.querySelector<HTMLElement>('main a')?.click());

	expect(root.querySelector('main')?.textContent).toBe('the list');
	expect(await toasts()).toEqual(['Program created']);
});

it('offers only Log out to a member who signs in with Google alone', async () => {
	const root = await frameAt('/admin/forms', false);
	const sidebar = root.querySelector('.ds-shell-sidebar');
	const account = sidebar?.querySelector<HTMLButtonElement>('.ds-shell-account-btn');
	await act(async () => account?.click());
	const items = sidebar?.querySelectorAll('[role="menuitem"]') ?? [];
	expect(Array.from(items, (item) => item.textContent)).toEqual(['Log out']);
});

it('opens the password screen from a member’s account menu', async () => {
	const root = await frameAt('/admin/forms', false, { ...drawnFor(false), ownPassword: true });
	const account = root.querySelector<HTMLButtonElement>('.ds-shell-sidebar .ds-shell-account-btn');
	await act(async () => account?.click());
	const password = root.querySelector<HTMLAnchorElement>(
		'[role="menuitem"][href="/admin/members/password"]'
	);
	await act(async () => password?.click());
	expect(root.querySelector('main h1')?.textContent).toBe('Your password');
});

// the way out, which is a form post to its own route (./_app.admin.sign-out.ts).

it('signs out through a post to the sign-out route', async () => {
	const posts: string[] = [];
	const Stub = createRoutesStub([
		layoutRoute(drawnFor(true), [
			{ path: '/admin/forms', Component: () => <p>the list</p> },
			{
				path: '/admin/sign-out',
				action: ({ request }: { request: Request }) => {
					posts.push(request.method);
					return null;
				}
			}
		]) as never
	]);
	const root = await mount(<Stub initialEntries={['/admin/forms']} />);
	const account = root.querySelector<HTMLButtonElement>('.ds-shell-sidebar .ds-shell-account-btn');
	// the keyboard's way through the menu, as packages/operator's Shell.dom.spec.tsx presses it:
	// open on the first row, to the last, which is Log out, and choose it.
	act(() => account?.focus());
	for (const key of ['ArrowDown', 'End', 'Enter']) {
		await act(async () => {
			document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
		});
	}
	await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

	expect(posts).toEqual(['POST']);
});
