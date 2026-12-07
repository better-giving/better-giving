import { type ReactNode, act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, redirect } from 'react-router';
import { expect, it, onTestFinished } from 'vitest';
import Join from './join';

// the press on the invitation screen, through the whole navigation it starts.
//
// mounted rather than rendered to a string for ./login.dom.spec.tsx's reason: `useNavigation()` is
// idle in a server render. an accept answers with a redirect, to /admin or to the authorize resume
// ($lib/server/auth/authorize-resume.ts), whose loader the stub below never settles, so the case
// reads the screen in the `loading` phase a second press would land in.
//
// nothing here reads a sentence or a class: what is asserted is the state the screen is in.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** the address the invitation mail links to; the form posts back to it, token and all. */
const LINK = '/join?token=an-invitation-token';

/** where an accept that resumes Better Giving's sign-in is sent. */
const RESUME = '/oauth2/authorize?client_id=better-giving';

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
	act(() => mounted.render(tree));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

/** the accept screen whose action counts each press in `posted` and redirects to the resume. */
function screen(): { root: HTMLElement; posted: string[] } {
	const posted: string[] = [];
	const Stub = createRoutesStub([
		{
			path: '/join',
			Component: () =>
				createElement(Join as never, {
					loaderData: { shape: 'accept', orgName: null, email: 'colleague@example.org' },
					actionData: undefined,
					params: {},
					matches: []
				}),
			action: () => {
				posted.push('accept');
				return redirect(RESUME, 303);
			}
		},
		{ path: '/oauth2/authorize', loader: () => new Promise<never>(() => {}), Component: () => null }
	]);
	return { root: mount(createElement(Stub, { initialEntries: [LINK] })), posted };
}

function submit(root: HTMLElement): HTMLButtonElement {
	const found = root.querySelector('form button:not([type]), button[type="submit"]');
	if (found === null) throw new Error('the screen drew no submit');
	return found as HTMLButtonElement;
}

/** fills both boxes and presses the submit; the form validates on the client before it sends. */
async function accept(root: HTMLElement): Promise<void> {
	const form = root.querySelector('form');
	if (form === null) throw new Error('the screen drew no form');

	await act(async () => {
		// through the prototype setter, which is what react's own change tracking reads.
		const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
		for (const [selector, typed] of [
			['input[name="name"]', 'A Colleague'],
			['input[type="password"]', 'a-very-long-random-member-password']
		] as const) {
			const filled = root.querySelector(selector);
			if (filled === null) throw new Error(`the screen drew no ${selector}`);
			setter?.call(filled, typed);
			filled.dispatchEvent(new Event('input', { bubbles: true }));
		}
	});
	await act(async () => {
		form.requestSubmit(submit(root));
	});
}

it('says nothing about being held before anyone presses it', () => {
	expect(submit(screen().root).getAttribute('aria-disabled')).toBeNull();
});

it('ignores a second press while the accept redirect is loading', async () => {
	const { root, posted } = screen();
	await accept(root);
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
	expect(posted).toEqual(['accept']);

	// the token is spent: a second post is answered `link` and lands on the dead-link screen with
	// the resume cookie already cleared.
	expect(submit(root).getAttribute('aria-disabled')).toBe('true');
	await act(async () => submit(root).click());
	expect(posted).toEqual(['accept']);
});
