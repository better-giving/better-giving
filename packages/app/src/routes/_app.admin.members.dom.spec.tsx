import { act, createElement, Fragment, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
	createRoutesStub,
	data,
	Form,
	Link,
	Outlet,
	redirect,
	ScrollRestoration
} from 'react-router';
import { expect, it, onTestFinished, vi } from 'vitest';
import Members, { shouldRevalidate } from './_app.admin.members';

// what the Send invitation press says about itself once an invitation has gone.
//
// mounted rather than rendered to a string, and that is why this file is in the dom pool: the
// press is bound through `useSaveState`, whose confirmation is held by a hook's own state, so a
// server render answers for none of it.
//
// what it covers is the pairing rather than the library: that this screen hands the button a
// marker the loader published *and* withdraws it the moment the last request had something else to
// say. `packages/operator/src/save-state.ts` owns the four seconds and the precedence between the
// rungs, and nothing here re-asserts either.
//
// it is not the browser spec CLAUDE.md bans over a dashboard screen: nothing here reads a computed
// style or a class. the invitation cases assert the words on the press and whether it can be
// pressed; the removal cases assert which element holds focus, the ids and labels of the controls,
// and whether `window.scrollTo` was called.
//
// the removal cases further down run the screen over a loader and an action of this file's own, not
// the route's: they prove which element the route names to take focus and which presses it keeps
// from scrolling, and say nothing of the server half (the confirm parameter's parse, the redirect,
// the member leaving the list). the stub loader hands rows over in the order a case gives them,
// which is the order the neighbour rule reads. happy-dom does not make everything outside a shown
// modal inert, so whether focus lands in a real browser (the card closing before focus moves, as
// packages/operator/src/behaviour/Dialog.tsx orders it) is not asserted here, and /admin takes no
// browser spec to assert it in. for the same reason, whether that focus call scrolls the page is
// not asserted: the scrollTo spies below see only the router's own scroll reset.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// a removal case chains several `until` waits of up to 3s each, so the default 5s case timeout
// would end a slow-but-passing run as "Test timed out" instead of on its assertion.
vi.setConfig({ testTimeout: 20_000 });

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

/** the colleague every case below has already invited, as the loader hands the row over. */
const INVITED = { id: 'inv-1', email: 'sam@riverbanktrust.org', name: null, invited: true };

/**
 * the screen as the deployer sees it, over one pending invitation.
 *
 * inside a stub because this screen both submits and links: the invite posts to the address it
 * stands on and every row carries a Remove link, neither of which renders without a router.
 */
function screen(over: {
	sentTo: string | null;
	actionData?: object;
	mayManage?: boolean;
	ownPassword?: boolean;
}): HTMLElement {
	const Stub = createRoutesStub([
		{
			path: '/admin/members',
			Component: () =>
				createElement(Members as never, {
					loaderData: {
						mayManage: over.mayManage ?? true,
						ownPassword: over.ownPassword ?? false,
						members: [INVITED],
						sentTo: over.sentTo,
						removing: null
					},
					actionData: over.actionData,
					params: {},
					matches: []
				})
		}
	]);
	return mount(createElement(Stub, { initialEntries: ['/admin/members'] }));
}

/** the invite's own press, which is the one submit this screen draws while nothing is being removed. */
function press(root: HTMLElement): HTMLButtonElement {
	const found = root.querySelector('form button[type="submit"], form button:not([type])');
	if (found === null) throw new Error('the screen drew no invite press');
	return found as HTMLButtonElement;
}

// an organisation's member list is short and fixed, and a short fixed table has no filters
// (packages/operator/src/registry/styles/table-css.usage.md → "The standard data table" rule 1).
it('draws no column filter, toolbar trigger or chip row', () => {
	const root = screen({ sentTo: null });
	expect(root.querySelector('.ds-table')).not.toBeNull();
	expect(root.querySelector('.ds-col-filter')).toBeNull();
	expect(root.querySelector('.ds-filter-chips')).toBeNull();
});

it('says every joined member gets the operational emails', () => {
	expect(screen({ sentTo: null }).textContent).toContain(
		'Every member who has joined gets emails about gifts, refunds and anything that goes wrong.'
	);
});

it('pins the Remove column at the frame’s end for a deployer, and has none to pin for a member', () => {
	const frame = (root: HTMLElement) => root.querySelector('.ds-table-scroll');

	const deployer = frame(screen({ sentTo: null }));
	expect(deployer?.classList.contains('ds-table-scroll-pin-end')).toBe(true);
	expect(deployer?.querySelector('thead th:last-child')?.textContent).toBe('Remove');
	const member = screen({ sentTo: null, mayManage: false });
	expect(frame(member)?.classList.contains('ds-table-scroll-pin-end')).toBe(false);
	expect(member.querySelector('thead')?.textContent).not.toContain('Remove');
});

it('shows Change your password only when a non-deployer member holds a password credential', () => {
	const googleOnly = screen({ sentTo: null, mayManage: false, ownPassword: false });
	expect(googleOnly.querySelector('a[href="/admin/members/password"]')).toBeNull();
	expect(googleOnly.textContent).not.toContain('Change your password');

	const withPassword = screen({ sentTo: null, mayManage: false, ownPassword: true });
	expect(withPassword.querySelector('a[href="/admin/members/password"]')?.textContent).toBe(
		'Change your password'
	);
});

it('names the page Members in its heading', () => {
	expect(screen({ sentTo: null }).querySelector('h1')?.textContent).toBe('Members');
});

it('reports the invitation at the press that sent it, with nothing left to press', () => {
	const button = press(screen({ sentTo: 'sam@riverbanktrust.org' }));
	const submitted = vi.fn((event: Event) => event.preventDefault());
	button.form?.addEventListener('submit', submitted);

	act(() => button.click());

	expect(button.textContent).toBe('Invitation sent');
	// the registry's done look, which draws only on a press not stated closed; the press is turned
	// away all the same (`SaveButton` in packages/operator/src/components/controls/SaveButton.jsx).
	expect(button.getAttribute('data-done')).toBe('true');
	expect(button.hasAttribute('aria-disabled')).toBe(false);
	expect(submitted).not.toHaveBeenCalled();
});

it('tells a reader the invitation is on the list, since the page did change', async () => {
	const root = screen({ sentTo: 'sam@riverbanktrust.org' });

	// the region is written a task after the state lands, so a reader hears it as a change.
	await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

	const said = root.querySelector('[aria-live="polite"]')?.textContent ?? '';
	expect(said).toContain('Invitation sent.');
	expect(said).not.toContain('Nothing else on this page changed.');
	expect(said).toContain('list below');
});

it('names no address on the press: the row it made is on the list below', () => {
	const button = press(screen({ sentTo: 'sam@riverbanktrust.org' }));

	expect(button.textContent).not.toContain('sam@riverbanktrust.org');
});

it('withdraws the confirmation where the last request was refused instead', () => {
	// any answer at all, because that is what the screen reads: a refusal anywhere on it means the
	// marker still on the page is reporting an older request than the one the operator just made.
	const button = press(screen({ sentTo: 'sam@riverbanktrust.org', actionData: {} }));

	expect(button.textContent).toBe('Send invitation');
});

type Member = { id: string; email: string; name: string | null; invited: boolean };

const SCREEN = '/admin/members';

const ACCEPTED = { id: 'user-2', email: 'ana@riverbanktrust.org', name: 'Ana', invited: false };
const THIRD = { id: 'user-3', email: 'kim@riverbanktrust.org', name: 'Kim', invited: false };

/**
 * the page over a loader and an action standing in for the route's own, under a layout that draws
 * the router's `ScrollRestoration` as ../root.tsx does, so a press runs the whole round: the
 * removal takes the row away and redirects to the bare address, which is what the route's server
 * half does.
 */
async function flow(
	at: string,
	rows: Member[],
	options: { mayManage?: boolean; ownPassword?: boolean } = {}
): Promise<HTMLElement> {
	const mayManage = options.mayManage ?? true;
	const ownPassword = options.ownPassword ?? !mayManage;
	let members = rows;
	const Stub = createRoutesStub([
		{
			Component: () =>
				createElement(
					Fragment,
					null,
					createElement(ScrollRestoration),
					// a navigation that does not ask to keep the place, for the cases that watch the window
					// not move to prove they would see it move.
					createElement(Link, { to: `${SCREEN}?top` }, 'Back to top'),
					createElement(Outlet)
				),
			children: [
				{
					path: SCREEN,
					Component: Members as never,
					loader: ({ request }) => {
						const asked = new URL(request.url).searchParams.get('confirm');
						return {
							mayManage,
							ownPassword,
							members,
							sentTo: null,
							// the route's loader hands a member no row to ask about, whatever the address says.
							removing: mayManage ? (members.find((member) => member.id === asked) ?? null) : null
						};
					},
					action: async ({ request }) => {
						const body = await request.formData();
						members = members.filter((member) => member.id !== body.get('member_id'));
						return redirect(SCREEN);
					}
				}
			]
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [at] }));
	await until(() => expect(root.querySelector(mayManage ? '#members-frame' : 'h1')).not.toBeNull());
	return root;
}

/** waits for the router to commit what `check` expects, flushing React between looks. */
async function until(check: () => void): Promise<void> {
	// the default 1s is tight for a route mount plus loader, action and revalidate rounds under load.
	await vi.waitFor(
		async () => {
			await settle();
			check();
		},
		{ timeout: 3000 }
	);
}

/** lets one macrotask pass, so a router call that trails the commit has landed before a read. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

/**
 * holds a fixed 250ms margin before a read that something did not happen, so a scroll call that
 * arrives later than one `settle` would still be seen by the spy.
 */
const quiet = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 250)));

/** the one dialog on the page, wherever the top layer put it. */
const card = () => document.querySelector('dialog');

function control(within: Element | null | undefined, words: string): HTMLElement {
	const found = [...(within?.querySelectorAll<HTMLElement>('a, button') ?? [])].find(
		(element) => element.textContent === words
	);
	if (!found) throw new Error(`nothing reading ${words} to press`);
	return found;
}

/** opens a row's card from its Remove and answers it, as a reader does. */
async function remove(
	root: HTMLElement,
	who: { email: string },
	confirm: string,
	{ focusFirst = false } = {}
): Promise<void> {
	const own = root.querySelector<HTMLElement>(`a[aria-label="Remove ${who.email}"]`);
	// a reader's press lands on a focused Remove, which happy-dom's click does not do on its own.
	if (focusFirst) {
		act(() => own?.focus());
		// without this the focused-Yes cases would silently become the unfocused ones.
		expect(document.activeElement).toBe(own);
	}
	await act(async () => own?.click());
	await until(() => expect(card()).not.toBeNull());
	await act(async () => control(card(), confirm).click());
	await until(() => expect(removeOf(root, who)).toBeNull());
	await until(() => expect(card()).toBeNull());
}

const removeOf = (root: HTMLElement, who: { email: string }) =>
	root.querySelector(`a[aria-label="Remove ${who.email}"]`);

it('lands focus on the next row’s Remove once a removed row takes its own away', async () => {
	const root = await flow(SCREEN, [INVITED, ACCEPTED, THIRD]);

	await remove(root, INVITED, 'Yes, remove this invitation');

	await until(() => expect(document.activeElement).toBe(removeOf(root, ACCEPTED)));
});

it('lands focus on the next row’s Remove when a middle row is removed, not the one before', async () => {
	const root = await flow(SCREEN, [INVITED, ACCEPTED, THIRD]);

	await remove(root, ACCEPTED, 'Yes, remove Ana');

	await until(() => expect(document.activeElement).toBe(removeOf(root, THIRD)));
});

it('lands focus on the last row’s Remove when the removed row was the last', async () => {
	const root = await flow(SCREEN, [INVITED, ACCEPTED, THIRD]);

	await remove(root, THIRD, 'Yes, remove Kim');

	await until(() => expect(document.activeElement).toBe(removeOf(root, ACCEPTED)));
});

it('lands focus on the table’s frame when the list is left empty', async () => {
	const root = await flow(SCREEN, [INVITED]);

	await remove(root, INVITED, 'Yes, remove this invitation');

	await until(() => expect(document.activeElement).toBe(root.querySelector('#members-frame')));
});

// the press a reader makes: the opener is the removed row's own Remove, which leaves the document
// with the row, so the neighbour only gets focus if Dialog.tsx skips an opener no longer connected.
it.each([
	['the first row', INVITED, 'Yes, remove this invitation', ACCEPTED],
	['a middle row', ACCEPTED, 'Yes, remove Ana', THIRD],
	['the last row', THIRD, 'Yes, remove Kim', ACCEPTED]
])(
	'lands focus on the neighbour when Remove had focus and %s is answered Yes',
	async (_, who, confirm, expected) => {
		const root = await flow(SCREEN, [INVITED, ACCEPTED, THIRD]);

		await remove(root, who, confirm, { focusFirst: true });

		await until(() => expect(document.activeElement).toBe(removeOf(root, expected)));
	}
);

it('draws no frame and no Remove for a member', async () => {
	const root = await flow(SCREEN, [INVITED, ACCEPTED], { mayManage: false });
	// the rows are what a Remove would sit on, so wait for them before reading the absence.
	await until(() => expect(root.textContent).toContain(ACCEPTED.email));
	await settle();

	expect(root.querySelector('#members-frame')).toBeNull();
	expect(root.querySelector('a[aria-label^="Remove "]')).toBeNull();
});

it('offers Change your password without Invite someone for a member, and the reverse for a manager', async () => {
	const member = await flow(SCREEN, [ACCEPTED], { mayManage: false });
	await until(() => expect(member.textContent).toContain(ACCEPTED.email));
	await settle();

	const passwordLink = member.querySelector('a[href="/admin/members/password"]');
	expect(passwordLink?.textContent).toBe('Change your password');
	expect([...member.querySelectorAll('h2')].map((h) => h.textContent)).not.toContain(
		'Invite someone'
	);
	expect(member.querySelector('form input[name="email"]')).toBeNull();

	const manager = await flow(SCREEN, [ACCEPTED], { mayManage: true });
	await until(() => expect(manager.textContent).toContain(ACCEPTED.email));
	await settle();

	expect([...manager.querySelectorAll('h2')].map((h) => h.textContent)).toContain('Invite someone');
	expect(manager.querySelector('form input[name="email"]')).not.toBeNull();
	expect(manager.querySelector('a[href="/admin/members/password"]')).toBeNull();
});

/** a press that goes down and comes up on the ground outside the card's box. */
async function pressGround(): Promise<void> {
	const node = card();
	if (node === null) throw new Error('no card to press around');
	const outside = { bubbles: true, cancelable: true, clientX: -1, clientY: -1 };
	await act(async () => node.dispatchEvent(new PointerEvent('pointerdown', outside)));
	await act(async () => node.dispatchEvent(new MouseEvent('click', outside)));
}

// a card from a pasted address, or from a press Safari does not focus, has no opener to go back
// to; the row it asked about still has its Remove, and a neighbour's would aim the next press at
// a different colleague.
it.each([
	['Cancel', () => act(async () => control(card(), 'Cancel').click())],
	[
		'Escape',
		() => act(async () => card()?.dispatchEvent(new Event('cancel', { cancelable: true })))
	],
	['a press on the ground', pressGround]
])('lands focus back on the asked-about row’s Remove when %s leaves the card', async (_, leave) => {
	const root = await flow(`${SCREEN}?confirm=${ACCEPTED.id}`, [INVITED, ACCEPTED, THIRD]);
	await until(() => expect(card()).not.toBeNull());
	expect(document.activeElement).not.toBe(removeOf(root, ACCEPTED));

	await leave();

	await until(() => expect(card()).toBeNull());
	await until(() => expect(document.activeElement).toBe(removeOf(root, ACCEPTED)));
});

const answers = [
	['Cancel', () => act(async () => control(card(), 'Cancel').click())],
	[
		'Escape',
		() => act(async () => card()?.dispatchEvent(new Event('cancel', { cancelable: true })))
	]
] as const;

// the press a reader makes: Remove has focus first, so the card's opener is that control and not
// nothing. the opener and the row's Remove are the same element here, so this proves the round trip
// a reader takes and not which of the two Dialog.tsx picks; the case below separates them.
it.each(answers)(
	'lands focus back on the Remove that was pressed when %s leaves the card',
	async (_, leave) => {
		const root = await flow(SCREEN, [INVITED, ACCEPTED, THIRD]);
		const own = removeOf(root, ACCEPTED) as HTMLElement;
		act(() => own.focus());
		expect(document.activeElement).toBe(own);

		await act(async () => own.click());
		await until(() => expect(card()).not.toBeNull());
		expect(document.activeElement).toBe(card());
		await leave();

		await until(() => expect(card()).toBeNull());
		await until(() => expect(document.activeElement).toBe(removeOf(root, ACCEPTED)));
	}
);

// the opener wins over the row the screen names: the reader was on Back to top when the card for
// Ana's row came up, so that is where they go back to, and only the opener branch of
// packages/operator/src/behaviour/Dialog.tsx can put them there (the fallback names Ana's Remove).
it.each(answers)(
	'lands focus back on the control the reader was on when %s leaves the card',
	async (_, leave) => {
		const root = await flow(SCREEN, [INVITED, ACCEPTED, THIRD]);
		const opener = control(root, 'Back to top');
		act(() => opener.focus());
		expect(document.activeElement).toBe(opener);

		await act(async () =>
			removeOf(root, ACCEPTED)?.dispatchEvent(
				new MouseEvent('click', { bubbles: true, cancelable: true })
			)
		);
		await until(() => expect(card()).not.toBeNull());
		await leave();

		await until(() => expect(card()).toBeNull());
		await until(() => expect(document.activeElement).toBe(opener));
	}
);

/** stands in for the window's scroll, which happy-dom does not draw but the router still calls. */
function watchScroll() {
	const scrolled = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
	onTestFinished(() => scrolled.mockRestore());
	return scrolled;
}

// the control the cases below lean on: without it, a spy that the router never reaches would let
// every "does not scroll" case pass whatever the route asked.
it('sends the window back to the top on a navigation that does not keep the place', async () => {
	const root = await flow(SCREEN, [INVITED, ACCEPTED]);
	const scrolled = watchScroll();

	await act(async () => control(root, 'Back to top').click());

	await until(() => expect(scrolled).toHaveBeenCalledWith(0, 0));
});

it('does not send the window back to the top when a card is opened', async () => {
	const root = await flow(SCREEN, [INVITED, ACCEPTED]);
	const scrolled = watchScroll();

	await act(async () =>
		removeOf(root, INVITED)?.dispatchEvent(
			new MouseEvent('click', { bubbles: true, cancelable: true })
		)
	);

	await until(() => expect(card()).not.toBeNull());
	await quiet();
	expect(scrolled).not.toHaveBeenCalled();
});

it('does not send the window back to the top when Cancel closes the card', async () => {
	const root = await flow(`${SCREEN}?confirm=${INVITED.id}`, [INVITED, ACCEPTED]);
	await until(() => expect(card()).not.toBeNull());
	const scrolled = watchScroll();

	await act(async () => control(card(), 'Cancel').click());

	await until(() => expect(card()).toBeNull());
	expect(removeOf(root, INVITED)).not.toBeNull();
	await quiet();
	expect(scrolled).not.toHaveBeenCalled();
});

it('does not send the window back to the top when the card is answered and the row leaves', async () => {
	const root = await flow(`${SCREEN}?confirm=${INVITED.id}`, [INVITED, ACCEPTED]);
	await until(() => expect(card()).not.toBeNull());
	const scrolled = watchScroll();

	await act(async () => control(card(), 'Yes, remove this invitation').click());

	await until(() => expect(removeOf(root, INVITED)).toBeNull());
	await until(() => expect(card()).toBeNull());
	await quiet();
	expect(scrolled).not.toHaveBeenCalled();
});

// the same press as the case above, over a form without the flag: it must reach the spy, or that
// case would pass whatever the route's Form asked.
it('sends the window back to the top when an answered form redirects without keeping the place', async () => {
	const Stub = createRoutesStub([
		{
			Component: () =>
				createElement(Fragment, null, createElement(ScrollRestoration), createElement(Outlet)),
			children: [
				{
					path: SCREEN,
					Component: () =>
						createElement(
							Form,
							{ method: 'post' },
							createElement('button', { type: 'submit' }, 'Answer')
						),
					action: () => redirect(SCREEN)
				}
			]
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [SCREEN] }));
	await until(() => expect(root.querySelector('button')).not.toBeNull());
	const scrolled = watchScroll();

	await act(async () => control(root, 'Answer').click());

	await until(() => expect(scrolled).toHaveBeenCalledWith(0, 0));
});

it('does not send the window back to the top when Escape dismisses the card', async () => {
	await flow(`${SCREEN}?confirm=${INVITED.id}`, [INVITED, ACCEPTED]);
	await until(() => expect(card()).not.toBeNull());
	const scrolled = watchScroll();

	await act(async () => card()?.dispatchEvent(new Event('cancel', { cancelable: true })));

	await until(() => expect(card()).toBeNull());
	await quiet();
	expect(scrolled).not.toHaveBeenCalled();
});

it('does not send the window back to the top when a press on the ground dismisses the card', async () => {
	await flow(`${SCREEN}?confirm=${INVITED.id}`, [INVITED, ACCEPTED]);
	await until(() => expect(card()).not.toBeNull());
	const scrolled = watchScroll();

	await pressGround();

	await until(() => expect(card()).toBeNull());
	await quiet();
	expect(scrolled).not.toHaveBeenCalled();
});

const rowOf = (root: HTMLElement, who: { email: string }) =>
	[...root.querySelectorAll('tbody tr')].find(
		(row) => row.querySelector('th')?.textContent === who.email
	);

it('offers breaks without changing the address', async () => {
	const email = 'maria.okafor@riverside.example.org';
	const root = await flow(SCREEN, [{ ...ACCEPTED, email }, THIRD]);
	const cell = rowOf(root, { email })?.querySelector('th');
	expect(cell?.textContent).toBe(email);
	expect(
		[...(cell?.querySelectorAll('wbr') ?? [])].map((br) => br.previousSibling?.textContent)
	).toEqual(['maria.', 'okafor@', 'riverside.', 'example.']);
});

/** the route's answer to an invitation it refused, with the sentence under the address box. */
function inviteRefused(email: string, sentence: string, status: number) {
	return data(
		{
			form: {
				id: 'members-invite',
				result: { status: 'error' as const, initialValue: { email }, error: { email: [sentence] } }
			}
		},
		{ status }
	);
}

it('stops showing the press as sending once a refusal arrives, though the list read after it is still out', async () => {
	const email = 'dana@riverside.org';
	const unsent = 'The invitation could not be sent.';
	let release: () => void = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	let reads = 0;
	const Stub = createRoutesStub([
		{
			path: SCREEN,
			Component: Members as never,
			shouldRevalidate,
			loader: async () => {
				if (reads++ > 0) await held;
				return {
					mayManage: true,
					ownPassword: false,
					members: [INVITED],
					sentTo: null,
					removing: null
				};
			},
			action: () => inviteRefused(email, unsent, 500)
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [SCREEN] }));
	await until(() => expect(root.querySelector('input[type="email"]')).not.toBeNull());
	const box = root.querySelector<HTMLInputElement>('input[type="email"]');
	act(() => {
		if (!box) return;
		box.value = email;
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});

	await act(async () => press(root).click());

	await until(() => expect(root.textContent).toContain(unsent));
	expect(reads).toBe(2);
	expect(press(root).hasAttribute('aria-busy')).toBe(false);
	await act(async () => release());
});

it('posts one invitation when Send invitation is pressed twice in the same tick', async () => {
	let posts = 0;
	let answer: (value: unknown) => void = () => {};
	const Stub = createRoutesStub([
		{
			path: SCREEN,
			Component: Members as never,
			shouldRevalidate,
			loader: () => ({
				mayManage: true,
				ownPassword: false,
				members: [INVITED],
				sentTo: null,
				removing: null
			}),
			action: () => {
				posts += 1;
				return new Promise((resolve) => (answer = resolve));
			}
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [SCREEN] }));
	await until(() => expect(root.querySelector('input[type="email"]')).not.toBeNull());
	const box = root.querySelector<HTMLInputElement>('input[type="email"]');
	act(() => {
		if (!box) return;
		box.value = 'dana@riverside.org';
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});
	const send = press(root);

	// no render between the two: the router's navigation state has not reached the press yet.
	await act(async () => {
		send.click();
		send.click();
	});
	await until(() => expect(press(root).getAttribute('aria-busy')).toBe('true'));
	await quiet();
	expect(posts).toBe(1);

	await act(async () => answer(redirect(SCREEN)));
	await until(() => expect(press(root).hasAttribute('aria-busy')).toBe(false));
});
