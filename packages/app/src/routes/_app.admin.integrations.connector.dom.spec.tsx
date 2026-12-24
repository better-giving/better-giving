import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { createRoutesStub } from 'react-router';
import { expect, it, onTestFinished } from 'vitest';
import { dismissToasts, toasts, withToasts } from '$lib/admin/toasts.testing';
import { browserIn } from '$lib/admin/viewer-time.testing';
import Connector from './_app.admin.integrations.connector';

// what the Claude & ChatGPT page draws of the live connections, and what a revoke says and leaves
// the focus on. the server half is ./_app.admin.integrations.connector.db.spec.ts.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** `appendChild` for the reason ./_app.admin.members.dom.spec.tsx gives. */
function mount(tree: ReactNode): HTMLElement {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(withToasts(tree)));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

const SCREEN = '/admin/integrations/connector';

type Connection = {
	id: string;
	key: string;
	allowedBy: string;
	createdAt: string;
	lastUsedAt: string | null;
};

/** the page as the server drew it, with no router round behind it. */
function screen(connections: Connection[]): HTMLElement {
	return mount(page(connections));
}

function page(connections: Connection[]): ReactNode {
	const Stub = createRoutesStub([
		{
			path: SCREEN,
			Component: () =>
				createElement(Connector as never, { loaderData: { connections }, params: {}, matches: [] })
		}
	]);
	return createElement(Stub, { initialEntries: [SCREEN] });
}

function named(root: Element | null | undefined, name: string): HTMLElement {
	const found = [...(root?.querySelectorAll<HTMLElement>('button, a') ?? [])].find(
		(control) => control.getAttribute('aria-label') === name || control.textContent?.trim() === name
	);
	if (!found) throw new Error(`nothing named ${name} to press`);
	return found;
}

/** lets the stub's loader and action run and the router commit what they answered. */
async function settle(): Promise<void> {
	for (let i = 0; i < 5; i++) {
		await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
	}
}

const CONNECTED: Connection = {
	id: 'c1',
	key: 'bgc_7Qm2…a1b2',
	allowedBy: 'Ada Okafor',
	// late on 21 Oct UTC, which is already 22 Oct in Manila.
	createdAt: '2026-10-21T16:23:00.000Z',
	lastUsedAt: '2026-10-25T16:00:00.000Z'
};

/** each fact of the first connection on the page, by its name. */
const facts = (root: Element) =>
	Object.fromEntries(
		[...root.querySelectorAll('dl dt')].map((dt) => [
			dt.textContent,
			dt.nextElementSibling?.textContent
		])
	);

it('states who allowed a connection, and when it was made and last used in the viewer’s zone', () => {
	browserIn('Asia/Manila');

	const root = screen([CONNECTED]);

	expect(root.textContent).toContain('bgc_7Qm2…a1b2');
	expect(facts(root)).toEqual({
		'Allowed by': 'Ada Okafor',
		Created: '22 Oct 2026, 00:23',
		'Last used': '26 Oct 2026, 00:00'
	});
	expect(root.textContent).not.toContain('No connections yet.');
});

it('says Never for a connection nothing has used, and says so where there is no connection', () => {
	expect(facts(screen([{ ...CONNECTED, lastUsedAt: null }]))['Last used']).toBe('Never');
	expect(screen([]).textContent).toContain('No connections yet.');
});

it('leaves a connection’s times out of the server’s markup until the viewer’s zone is known', () => {
	// no `admin_zone` cookie, so no ViewerZoneProvider names a zone above the screen.
	const held = document.createElement('div');
	held.innerHTML = renderToString(withToasts(page([CONNECTED])));

	expect(facts(held)).toEqual({ 'Allowed by': 'Ada Okafor', Created: '', 'Last used': '' });
});

it('revokes the connection pressed, says so and leaves the focus on the page’s heading', async () => {
	let connections = [CONNECTED, { ...CONNECTED, id: 'c2', key: 'bgc_9Lr4…c3d4' }];
	const Stub = createRoutesStub([
		{
			path: SCREEN,
			Component: Connector as never,
			loader: () => ({ connections }),
			action: async ({ request }) => {
				const body = await request.formData();
				expect(body.get('__form_id__')).toBe('connection-revoke');
				connections = connections.filter(({ id }) => id !== body.get('connection_id'));
				return { revoked: true };
			}
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [SCREEN] }));
	await settle();

	const press = named(root, 'Revoke bgc_9Lr4…c3d4');
	press.focus();
	await act(async () => press.click());
	await settle();

	expect(root.textContent).not.toContain('bgc_9Lr4…c3d4');
	expect(root.textContent).toContain('bgc_7Qm2…a1b2');
	expect(await toasts()).toEqual(['Connection revoked']);
	expect(document.activeElement?.textContent).toBe('Claude & ChatGPT');
});

it('says each revoke once it has landed, and not while it is under way', async () => {
	let connections = [CONNECTED, { ...CONNECTED, id: 'c2', key: 'bgc_9Lr4…c3d4' }];
	let answer = () => {};
	const Stub = createRoutesStub([
		{
			path: SCREEN,
			Component: Connector as never,
			loader: () => ({ connections }),
			action: async ({ request }) => {
				const body = await request.formData();
				await new Promise<void>((resolve) => {
					answer = resolve;
				});
				connections = connections.filter(({ id }) => id !== body.get('connection_id'));
				return { revoked: true };
			}
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [SCREEN] }));
	await settle();

	const revoke = async (key: string) => {
		const press = named(root, `Revoke ${key}`);
		press.focus();
		await act(async () => press.click());
		await settle();
		expect(await toasts()).toEqual([]);
		answer();
		await settle();
		expect(await toasts()).toEqual(['Connection revoked']);
		expect(document.activeElement?.textContent).toBe('Claude & ChatGPT');
		await dismissToasts();
	};
	await revoke('bgc_9Lr4…c3d4');
	await revoke('bgc_7Qm2…a1b2');
});
