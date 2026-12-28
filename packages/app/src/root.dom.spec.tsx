import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, data, Form, Outlet } from 'react-router';
import { describe, expect, it, onTestFinished } from 'vitest';
import { ErrorBoundary } from './root';

// the faces of the app's one error page, chosen by what reached it: a missing address, a request
// the app refused, and everything else.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** a screen under the root, by the id react router gives its module and an address it answers. */
type Screen = { id: string; path: string; at: string };

const DASHBOARD: Screen = {
	id: 'routes/_app.admin.forms',
	path: '/admin/forms',
	at: '/admin/forms'
};
/**
 * the donor pages: the organisation's donation page, a campaign at its own address, a supporter's
 * fundraiser, a program's page, and the supporter's own screens under /fundraise.
 */
const DONOR_PAGES: readonly Screen[] = [
	{ id: 'routes/_index', path: '/', at: '/' },
	{ id: 'routes/$slug', path: '/:slug', at: '/spring-appeal' },
	{ id: 'routes/f.$slug', path: '/f/:slug', at: '/f/sams-run' },
	{ id: 'routes/programs.$id', path: '/programs/:id', at: '/programs/winter-coats' },
	{ id: 'routes/gift.$token', path: '/gift/:token', at: '/gift/a-receipt-token' },
	{ id: 'routes/fundraise.pages._index', path: '/fundraise/pages', at: '/fundraise/pages' }
];

/**
 * the root's boundary over a screen whose read throws `thrown`, mounted into a document that lives
 * as long as the case.
 *
 * `appendChild` rather than `append`: worker-configuration.d.ts declares HTMLRewriter's `Element`,
 * which merges into the DOM's and brings an `append(content, options)` that wins here.
 */
async function boundaryOver(thrown: unknown, screen: Screen = DASHBOARD): Promise<HTMLElement> {
	const Stub = createRoutesStub([
		{
			id: 'root',
			Component: Outlet,
			ErrorBoundary: ErrorBoundary as never,
			children: [
				{
					id: screen.id,
					path: screen.path,
					Component: () => <p>the screen</p>,
					loader: () => {
						throw thrown;
					}
				}
			]
		}
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	const tree: ReactNode = <Stub initialEntries={[screen.at]} />;
	// async, because the stub runs the loader before it renders the boundary.
	await act(async () => mounted.render(tree));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

/**
 * the root's boundary over a screen whose action throws `thrown`, after its one button is pressed —
 * the path a refusal from the form layer takes ($lib/server/conform.ts throws from an action).
 */
async function boundaryOverAction(thrown: unknown): Promise<HTMLElement> {
	const Stub = createRoutesStub([
		{
			id: 'root',
			path: '/admin/forms',
			Component: () => (
				<Form method="post">
					<button type="submit">Save</button>
				</Form>
			),
			ErrorBoundary: ErrorBoundary as never,
			action: () => {
				throw thrown;
			}
		}
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	await act(async () => mounted.render(<Stub initialEntries={['/admin/forms']} />));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	await act(async () => root.querySelector('button')?.click());
	return root;
}

function code(root: HTMLElement): string | null | undefined {
	return root.querySelector('.ds-page-state-code')?.textContent;
}

it('draws a refused request with its own status and the reason it was refused', async () => {
	const root = await boundaryOver(data('`amount` is not a number.', { status: 400 }));

	expect(code(root)).toBe('400');
	expect(root.querySelector('h1')?.textContent).toBe('This request was refused');
	expect(root.querySelector('[role="alert"]')?.textContent).toContain('amount is not a number.');
});

it('offers a refused request the way to the dashboard', async () => {
	const root = await boundaryOver(data('`amount` is not a number.', { status: 400 }));

	const ways = [...root.querySelectorAll('a, button')];
	expect(ways.map((way) => [way.textContent, way.getAttribute('href')])).toEqual([
		['Go back', '/admin']
	]);
});

/** an action's thrown `Response` is read as text, which is how the form layer's sentence arrives. */
it('draws the sentence a refused submission was thrown with', async () => {
	const sentence = '`__form` names no form on this screen.';
	const root = await boundaryOverAction(new Response(sentence, { status: 400 }));

	expect(code(root)).toBe('400');
	expect(root.querySelector('h1')?.textContent).toBe('This request was refused');
	expect(root.textContent).toContain('__form names no form on this screen.');
});

it('draws a missing address with the way to the dashboard', async () => {
	const root = await boundaryOver(data(null, { status: 404 }));

	expect(code(root)).toBe('404');
	expect(root.querySelector('h1')?.textContent).toBe('Page not found');
	expect(root.textContent).toContain('We couldn’t find what you’re looking for.');
	const way = root.querySelector('a');
	expect([way?.textContent, way?.getAttribute('href')]).toEqual(['Go back', '/admin']);
});

it('focuses the title again when a second missing address replaces the first', async () => {
	const missing = () => {
		throw data(null, { status: 404 });
	};
	const Stub = createRoutesStub([
		{
			id: 'root',
			Component: Outlet,
			ErrorBoundary: ErrorBoundary as never,
			children: [
				{ id: 'routes/_app.admin._index', path: '/admin', Component: Outlet, loader: missing },
				{ id: DASHBOARD.id, path: DASHBOARD.path, Component: Outlet, loader: missing }
			]
		}
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	await act(async () => mounted.render(<Stub initialEntries={[DASHBOARD.at]} />));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	const way = root.querySelector('a');
	way?.focus();
	expect(document.activeElement).toBe(way);

	await act(async () => way?.click());

	expect(code(root)).toBe('404');
	expect(document.activeElement).toBe(root.querySelector('h1'));
});

it('draws a thrown error that is no response as the deployment failing', async () => {
	const root = await boundaryOver(new Error('the database is not answering'));

	expect(code(root)).toBe('500');
	expect(root.querySelector('h1')?.textContent).toBe('Something went wrong');
	expect(root.textContent).not.toContain('the database is not answering');
	expect([...root.querySelectorAll('a, button')].map((way) => way.textContent)).toEqual([
		'Try again'
	]);
});

it('says a page is not the reader’s to open when a 403 carries no sentence', async () => {
	const root = await boundaryOver(data({ field: 'amount' }, { status: 403 }));

	expect(code(root)).toBe('403');
	expect(root.querySelector('h1')?.textContent).toBe('Access denied');
	expect(root.textContent).toContain('You don’t have permission to access this resource.');
});

it('says nothing more is known when another refusal carries no sentence', async () => {
	const root = await boundaryOver(data({ field: 'amount' }, { status: 400 }));

	expect(root.querySelector('h1')?.textContent).toBe('This request was refused');
	expect(root.textContent).toContain('Nothing more is known about why. Go back and try again.');
});

it('names the log and the command that reads it when a failure carries no sentence', async () => {
	const root = await boundaryOver(new Error('the database is not answering'));

	expect(root.querySelector('[role="alert"]')?.textContent).toContain(
		'Please try again. The app’s log has the cause:'
	);
	expect(root.querySelector('code')?.textContent).toBe('docker compose logs app');
});

/** the tab names the failure the panel draws. */
it.each([
	['a missing address', data(null, { status: 404 }), 'Page not found'],
	[
		'a refused request',
		data('`amount` is not a number.', { status: 400 }),
		'This request was refused'
	],
	['a failure', new Error('the database is not answering'), 'Something went wrong']
])('titles the document after %s', async (_face, thrown, title) => {
	await boundaryOver(thrown);

	expect(document.title).toBe(title);
});

/** no route answers a mistyped public address, so the router matches the root alone. */
it.each([
	['a public address', '/sprng/appeal', 'No such page', 0],
	['an address under the dashboard', '/admin/froms', 'Page not found', 1]
])('draws %s nothing answers for the reader who typed it', async (_whose, at, title, ways) => {
	const Stub = createRoutesStub([
		{ id: 'root', Component: Outlet, ErrorBoundary: ErrorBoundary as never, children: [] }
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	await act(async () => mounted.render(<Stub initialEntries={[at]} />));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});

	expect(code(root)).toBe('404');
	expect(document.title).toBe(title);
	expect(root.querySelectorAll('a, button')).toHaveLength(ways);
});

describe.each(DONOR_PAGES)('on the donor page $at', (donorPage) => {
	it.each([
		['a missing address', data(null, { status: 404 }), 'No such page'],
		['a failure', new Error('the database is not answering'), 'This page couldn’t load']
	])('titles the document after %s in a donor’s words', async (_face, thrown, title) => {
		await boundaryOver(thrown, donorPage);

		expect(document.title).toBe(title);
	});

	/** a donor holds no staff session, so a way out to the dashboard is a link they cannot use. */
	it.each([
		['a missing address', data(null, { status: 404 })],
		['a refused request', data('`amount` is not a number.', { status: 400 })]
	])('offers no way out to the dashboard after %s', async (_face, thrown) => {
		const root = await boundaryOver(thrown, donorPage);

		expect(root.querySelectorAll('a, button')).toHaveLength(0);
	});

	/** the fallback sentence names no way out the donor page does not draw. */
	it('tells a donor only to go back when a refusal carries no sentence', async () => {
		const root = await boundaryOver(data({ field: 'amount' }, { status: 403 }), donorPage);

		expect(root.textContent).toContain('Nothing more is known about why. Go back and try again.');
	});
});

/** a signed-in supporter's old or mistyped address has a way on, where a donor's has none. */
it('tells a supporter a campaign is not theirs, with the way to those that are', async () => {
	const root = await boundaryOver(
		data('No campaign of yours is at this address.', { status: 404 }),
		{
			id: 'routes/fundraise.pages.$id._index',
			path: '/fundraise/pages/:id',
			at: '/fundraise/pages/p1'
		}
	);

	expect(root.textContent).toContain('No campaign of yours is at this address.');
	const ways = [...root.querySelectorAll('a, button')];
	expect(ways.map((way) => [way.textContent, way.getAttribute('href')])).toEqual([
		['My campaigns', '/fundraise/pages']
	]);
});

/** a 5xx response is the deployment failing whatever it carries. */
it('draws a 5xx response as the deployment failing, with its sentence', async () => {
	const root = await boundaryOver(data('`BETTER_AUTH_URL` is not set.', { status: 503 }));

	expect(root.querySelector('h1')?.textContent).toBe('Something went wrong');
	expect(root.textContent).toContain('BETTER_AUTH_URL is not set.');
});

/** a donor is told the page did not load and what to do, never the deployment's words or its logs. */
it.each(DONOR_PAGES)(
	'tells a donor on $at the page could not load, with none of the sentence staff are told',
	async (donorPage) => {
		const root = await boundaryOver(
			data('`BETTER_AUTH_URL` is not set.', { status: 503 }),
			donorPage
		);

		expect(root.querySelector('h1')?.textContent).toBe('This page couldn’t load');
		expect(root.textContent).toContain('Please try again in a moment.');
		expect(root.textContent).not.toContain('BETTER_AUTH_URL');
		expect(root.textContent).not.toContain('deployment');
		expect(root.querySelectorAll('a, button')).toHaveLength(0);
	}
);
