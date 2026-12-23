import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { expect, it, onTestFinished } from 'vitest';
import { toasts, withToasts } from '$lib/admin/toasts.testing';
import YourPassword from './_app.admin.members_.password';

// what the screen says once a password has been changed: the marker its loader published, told in a
// toast. mounted rather than rendered to a string, since a toast goes up in an effect.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * mounts `tree` into a document that lives as long as the case, and hands back its root element.
 *
 * `appendChild` rather than `append`: worker-configuration.d.ts declares HTMLRewriter's `Element`,
 * which merges into the DOM's and brings an `append(content, options)` that wins here.
 */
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

/**
 * the screen as the member sees it when their change has just landed.
 *
 * inside a stub because the form posts to the address it stands on, which does not render without
 * a router.
 */
function screen(over: { changed: boolean }): HTMLElement {
	const Stub = createRoutesStub([
		{
			path: '/admin/members/password',
			Component: () =>
				createElement(YourPassword as never, {
					loaderData: { changed: over.changed },
					actionData: undefined,
					params: {},
					matches: []
				})
		}
	]);
	return mount(createElement(Stub, { initialEntries: ['/admin/members/password'] }));
}

it('says a password was changed in a toast', async () => {
	const root = screen({ changed: true });

	expect(await toasts()).toEqual(['Password changed']);
	expect(root.querySelector('form button')?.textContent).toBe('Change password');
});

it('says nothing on a visit no change led to', async () => {
	screen({ changed: false });

	expect(await toasts()).toEqual([]);
});
