import { type ReactNode, act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, data, redirect } from 'react-router';
import { expect, it, onTestFinished, vi } from 'vitest';
import Join, { headers as joinHeaders, meta } from './join';

// the press on the invitation screen, through the whole navigation it starts.
//
// mounted rather than rendered to a string for ./login.dom.spec.tsx's reason: `useNavigation()` is
// idle in a server render. an accept answers with a redirect to /admin, whose loader the stub below
// never settles, so the case reads the screen in the `loading` phase a second press would land in.
//
// what is asserted is the state and controls the screen exposes, never how it looks.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** the address the invitation mail links to; the form posts back to it, token and all. */
const LINK = '/join?token=an-invitation-token';

/** where an accept is sent. */
const ADMIN = '/admin';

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

/** the accept screen whose action counts each press in `posted` and redirects to /admin. */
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
				return redirect(ADMIN, 303);
			}
		},
		{ path: ADMIN, loader: () => new Promise<never>(() => {}), Component: () => null }
	]);
	return { root: mount(createElement(Stub, { initialEntries: [LINK] })), posted };
}

function submit(root: HTMLElement): HTMLButtonElement {
	const found = root.querySelector('form button:not([type]), button[type="submit"]');
	if (found === null) throw new Error('the screen drew no submit');
	return found as HTMLButtonElement;
}

async function fillAccept(root: HTMLElement): Promise<void> {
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
}

/** fills both boxes and presses the submit; the form validates on the client before it sends. */
async function accept(root: HTMLElement): Promise<void> {
	const form = root.querySelector('form');
	if (form === null) throw new Error('the screen drew no form');

	await fillAccept(root);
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

	// the token is spent: a second post is answered `link` and lands on the dead-link screen.
	expect(submit(root).getAttribute('aria-disabled')).toBe('true');
	await act(async () => submit(root).click());
	expect(posted).toEqual(['accept']);
});

it('draws Accept your invitation and Continue with Google when Google sign-in is enabled', () => {
	const loaderData = {
		shape: 'accept' as const,
		orgName: 'Riverside Food Pantry',
		email: 'maya@riversidepantry.org',
		googleEnabled: true as const
	};
	expect(meta({ loaderData } as never)).toEqual([{ title: 'Accept your invitation' }]);
	expect(
		meta({
			loaderData: { shape: 'accept', orgName: null, email: 'maya@riversidepantry.org' }
		} as never)
	).toEqual([{ title: 'Set your password' }]);

	const Stub = createRoutesStub([
		{
			path: '/join',
			Component: () =>
				createElement(Join as never, {
					loaderData,
					actionData: undefined,
					params: {},
					matches: []
				})
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [LINK] }));

	expect(root.querySelector('h1')?.textContent).toBe('Accept your invitation');
	expect(root.textContent).toContain('maya@riversidepantry.org');
	const buttons = [...root.querySelectorAll('button')];
	expect(buttons[0]?.textContent).toBe('Continue with Google');
	expect(root.querySelector('.adm-auth-or')?.textContent).toBe('or');
	expect(buttons[1]?.textContent).toBe('Set password and sign in');
});

it('locks both buttons and marks only Continue with Google busy while Google accept is in flight', async () => {
	const posted: string[] = [];
	const Stub = createRoutesStub([
		{
			path: '/join',
			Component: () =>
				createElement(Join as never, {
					loaderData: {
						shape: 'accept',
						orgName: 'Riverside Food Pantry',
						email: 'maya@riversidepantry.org',
						googleEnabled: true
					},
					actionData: undefined,
					params: {},
					matches: []
				}),
			action: async ({ request }) => {
				const fd = await request.formData();
				posted.push(String(fd.get('intent') ?? 'password'));
				return new Promise<never>(() => {});
			}
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [LINK] }));
	const googleForm = root.querySelector('form') as HTMLFormElement;
	const [googleButton, passwordButton] = [...root.querySelectorAll('button')];

	await act(async () => {
		googleForm.requestSubmit(googleButton);
	});

	expect(googleButton?.getAttribute('aria-busy')).toBe('true');
	expect(googleButton?.getAttribute('aria-disabled')).toBe('true');
	expect(passwordButton?.getAttribute('aria-disabled')).toBe('true');
	expect(passwordButton?.getAttribute('aria-busy')).toBeNull();

	await fillAccept(root);
	await act(async () => passwordButton?.click());
	await act(async () => googleButton?.click());
	expect(posted).toEqual(['google']);
});

it('locks both buttons and marks only Set password and sign in busy while password accept is in flight', async () => {
	const posted: string[] = [];
	const Stub = createRoutesStub([
		{
			path: '/join',
			Component: () =>
				createElement(Join as never, {
					loaderData: {
						shape: 'accept',
						orgName: 'Riverside Food Pantry',
						email: 'maya@riversidepantry.org',
						googleEnabled: true
					},
					actionData: undefined,
					params: {},
					matches: []
				}),
			action: async ({ request }) => {
				const fd = await request.formData();
				posted.push(String(fd.get('intent') ?? 'password'));
				return new Promise<never>(() => {});
			}
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [LINK] }));
	const forms = [...root.querySelectorAll('form')];
	const passwordForm = forms[1] as HTMLFormElement;
	const [googleButton, passwordButton] = [...root.querySelectorAll('button')];

	await fillAccept(root);
	await act(async () => {
		passwordForm.requestSubmit(passwordButton);
	});

	expect(passwordButton?.getAttribute('aria-busy')).toBe('true');
	expect(passwordButton?.getAttribute('aria-disabled')).toBe('true');
	expect(googleButton?.getAttribute('aria-disabled')).toBe('true');
	expect(googleButton?.getAttribute('aria-busy')).toBeNull();

	await act(async () => googleButton?.click());
	await act(async () => passwordButton?.click());
	expect(posted).toEqual(['password']);
});

it('sets cache-control no-store and reloads on a persisted pageshow while submitting', async () => {
	expect(joinHeaders().get('cache-control')).toBe('no-store');

	const Stub = createRoutesStub([
		{
			path: '/join',
			Component: () =>
				createElement(Join as never, {
					loaderData: {
						shape: 'accept',
						orgName: 'Riverside Food Pantry',
						email: 'maya@riversidepantry.org',
						googleEnabled: true
					},
					actionData: undefined,
					params: {},
					matches: []
				}),
			action: () => new Promise<never>(() => {})
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [LINK] }));
	const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
	onTestFinished(() => reload.mockRestore());

	const googleForm = root.querySelector('form') as HTMLFormElement;
	const googleButton = root.querySelector('button') as HTMLButtonElement;
	await act(async () => {
		googleForm.requestSubmit(googleButton);
	});

	const nonPersisted = new Event('pageshow');
	Object.defineProperty(nonPersisted, 'persisted', { value: false });
	window.dispatchEvent(nonPersisted);
	expect(reload).not.toHaveBeenCalled();

	const persisted = new Event('pageshow');
	Object.defineProperty(persisted, 'persisted', { value: true });
	window.dispatchEvent(persisted);
	expect(reload).toHaveBeenCalledTimes(1);
});

it.each([
	['Continue with Google', 0],
	['Set password and sign in', 1]
])('says why %s was refused beside it alone, until the next press goes out', async (_, at) => {
	let presses = 0;
	const Stub = createRoutesStub([
		{
			path: '/join',
			Component: ({ actionData }) =>
				createElement(Join as never, {
					loaderData: {
						shape: 'accept',
						orgName: null,
						email: 'maya@riversidepantry.org',
						googleEnabled: true
					},
					actionData,
					params: {},
					matches: []
				}),
			action: () => {
				presses += 1;
				if (presses > 1) return new Promise<never>(() => {});
				return data(
					{
						form: { id: 'join-accept', result: { status: 'error', error: { '': ['No way in.'] } } }
					},
					{ status: 500 }
				);
			}
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [LINK] }));
	await fillAccept(root);
	const press = async (index: number) => {
		await act(async () => root.querySelectorAll('button')[index]?.click());
		await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
	};
	const said = () =>
		[...root.querySelectorAll('button')].map(
			(button) =>
				document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent
		);

	await press(at);
	expect(said()[at]).toContain('No way in.');
	expect(said()[1 - at]).toBeUndefined();

	await press(1 - at);
	expect(root.textContent).not.toContain('No way in.');
});
