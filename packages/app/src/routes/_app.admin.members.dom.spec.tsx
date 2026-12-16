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
}): HTMLElement {
	const Stub = createRoutesStub([
		{
			path: '/admin/members',
			Component: () =>
				createElement(Members as never, {
					loaderData: {
						mayManage: over.mayManage ?? true,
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

// a hosted charity's member list is short and fixed, and a short fixed table has no filters
// (packages/operator/src/registry/styles/table-css.usage.md → "The standard data table" rule 1).
it('draws no column filter, toolbar trigger or chip row', () => {
	const root = screen({ sentTo: null });
	expect(root.querySelector('.ds-table')).not.toBeNull();
	expect(root.querySelector('.ds-col-filter')).toBeNull();
	expect(root.querySelector('.ds-filter-chips')).toBeNull();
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
	options: { mayManage?: boolean } = {}
): Promise<HTMLElement> {
	const mayManage = options.mayManage ?? true;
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

// the hosted screen, where each viewer's role decides what they are offered. the stub loader hands
// over the route's hosted answer as a case states it; the action stands in for the route's own and
// says nothing of its rules, which ./_app.admin.members.db.spec.ts asserts against the database.

type HostedMember = Member & { role: 'admin' | 'member'; elevated: boolean };

const MARIA: HostedMember = {
	id: 'user-maria',
	email: 'maria@riverside.org',
	name: 'Maria Okafor',
	invited: false,
	role: 'admin',
	elevated: true
};
const THABO: HostedMember = {
	id: 'user-thabo',
	email: 'thabo@riverside.org',
	name: 'Thabo Mensah',
	invited: false,
	role: 'member',
	elevated: false
};
const DANA: HostedMember = {
	id: 'inv-dana',
	email: 'dana@riverside.org',
	name: null,
	invited: true,
	role: 'member',
	elevated: false
};
const PRIYA: HostedMember = {
	id: 'inv-priya',
	email: 'priya@riverside.org',
	name: null,
	invited: true,
	role: 'admin',
	elevated: true
};

type HostedView = {
	canChangeRoles: boolean;
	members: HostedMember[];
	lastAdminId?: string | null;
	removing?: (HostedMember & { removable: boolean }) | null;
	/** the address the last landed invitation went to, as the loader finds it on the list. */
	sentTo?: string | null;
};

/**
 * the hosted page over the route's own `shouldRevalidate`. `view` is either the one answer every
 * read gets, or a function of how many reads came before, so a case can change the list under a
 * press and see whether the page reads it again, or hold a read back to look at the page during it.
 */
async function hosted(
	view: HostedView | ((reads: number) => HostedView | Promise<HostedView>),
	action: (body: FormData) => unknown = () => ({}),
	at = SCREEN
): Promise<HTMLElement> {
	let reads = 0;
	const Stub = createRoutesStub([
		{
			path: SCREEN,
			Component: Members as never,
			shouldRevalidate,
			loader: async () => {
				const read = typeof view === 'function' ? view(reads) : view;
				reads += 1;
				const now = await read;
				return {
					hosted: true,
					members: now.members,
					canChangeRoles: now.canChangeRoles,
					lastAdminId: now.lastAdminId ?? null,
					ownPassword: true,
					sentTo: now.sentTo ?? null,
					removing: now.removing ?? null
				};
			},
			action: async ({ request }) => action(await request.formData())
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [at] }));
	await until(() => expect(root.querySelector('table')).not.toBeNull());
	return root;
}

/** a row's role switch, found by the name it is announced with. */
function switchOf(root: HTMLElement, who: { email: string }): HTMLInputElement {
	const found = root.querySelector<HTMLInputElement>(
		`table input[role="switch"][aria-label="Admin ${who.email}"]`
	);
	if (!found) throw new Error(`no role switch named for ${who.email}`);
	return found;
}

const rowOf = (root: HTMLElement, who: { email: string }) =>
	[...root.querySelectorAll('tbody tr')].find(
		(row) => row.querySelector('th')?.textContent === who.email
	);

it('gives an admin a switch on every joined row and a Remove on every row, invitations included', async () => {
	const root = await hosted({ canChangeRoles: true, members: [MARIA, THABO, DANA, PRIYA] });

	for (const who of [MARIA, THABO]) {
		expect(switchOf(root, who).checked).toBe(who.role === 'admin');
		expect(switchOf(root, who).disabled).toBe(false);
	}
	expect(rowOf(root, MARIA)?.textContent).toContain('Admin');
	expect(rowOf(root, THABO)?.textContent).toContain('Member');
	expect(root.querySelector('a[aria-label="Remove maria@riverside.org"]')).not.toBeNull();
	expect(
		root.querySelector('a[aria-label="Remove the invitation to priya@riverside.org"]')
	).not.toBeNull();
	expect(root.querySelector('table')?.getAttribute('aria-label')).toBe('4 members.');
	const frame = root.querySelector('#members-frame.ds-table-scroll.ds-table-scroll-pin-end');
	expect(frame?.tagName).toBe('SECTION');
	expect(frame?.getAttribute('aria-label')).toBe('4 members.');
	expect(frame?.getAttribute('tabindex')).toBe('0');
	expect(
		[...root.querySelectorAll('#members-frame > .ds-table > thead th')].map((th) => th.textContent)
	).toEqual(['Email', 'Role', 'Name', 'Status', 'Remove']);
	expect(root.textContent).not.toContain('Only admins can change roles or remove an admin.');
});

it('draws an invited row’s switch disabled at the role it was sent with, with no hint and no press', async () => {
	const submitted = vi.fn(() => ({}));
	const root = await hosted({ canChangeRoles: true, members: [MARIA, DANA, PRIYA] }, submitted);

	for (const who of [DANA, PRIYA]) {
		const sw = switchOf(root, who);
		const row = rowOf(root, who);
		expect(sw.disabled).toBe(true);
		expect(sw.checked).toBe(who.role === 'admin');
		expect(sw.hasAttribute('aria-describedby')).toBe(false);
		expect(row?.textContent).toContain('Invited');
		expect(row?.textContent).toContain(who.role === 'admin' ? 'Admin' : 'Member');
		expect(row?.querySelector('[role="alert"]')).toBeNull();

		await act(async () => sw.click());
	}
	expect(submitted).not.toHaveBeenCalled();
});

/**
 * a press in the order a pointer makes it: focus lands on the control, then pointerdown, mousedown,
 * mouseup and click. happy-dom has no pointer, so this is the nearest a dom spec gets, and the real
 * thing is for the preview.
 */
async function pressAsAPerson(target: HTMLElement): Promise<void> {
	await act(async () => {
		target.focus();
		for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
			target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
		}
		target.click();
	});
}

const ONLY_ADMIN =
	"You're the only admin. Promote someone who has joined to admin before you turn this off.";
const ONLY_ADMIN_REMOVE =
	"You're the only admin. Promote someone who has joined to admin before you remove yourself.";
const alertOf = (root: HTMLElement, who: { email: string }) =>
	rowOf(root, who)?.querySelector('[role="alert"]');

const removeAlertOf = (control: HTMLElement | null) =>
	control?.closest('td')?.querySelector('[role="alert"]');

/** a row's Remove as the last admin's row draws it, found by the name it is announced with. */
function removeControlOf(root: HTMLElement, who: { email: string }): HTMLElement {
	const found = root.querySelector<HTMLElement>(`[aria-label="Remove ${who.email}"]`);
	if (!found) throw new Error(`no Remove named for ${who.email}`);
	return found;
}

it.each(['hosted', 'self-hosted'])(
	'offers breaks without changing the %s address',
	async (mode) => {
		const email = 'maria.okafor@riverside.example.org';
		const root =
			mode === 'hosted'
				? await hosted({ canChangeRoles: true, members: [{ ...MARIA, email }, THABO] })
				: await flow(SCREEN, [{ ...ACCEPTED, email }, THIRD]);
		const cell = rowOf(root, { email })?.querySelector('th');
		expect(cell?.textContent).toBe(email);
		expect(
			[...(cell?.querySelectorAll('wbr') ?? [])].map((br) => br.previousSibling?.textContent)
		).toEqual(['maria.', 'okafor@', 'riverside.', 'example.']);
	}
);

it('draws the last admin’s switch and Remove like any other joined row, with no hint', async () => {
	const root = await hosted({
		canChangeRoles: true,
		members: [MARIA, THABO],
		lastAdminId: MARIA.id
	});
	const sw = switchOf(root, MARIA);
	const remove = root.querySelector<HTMLElement>(
		'a[aria-label="Remove maria@riverside.org"], button[aria-label="Remove maria@riverside.org"]'
	);

	expect(sw.checked).toBe(true);
	expect(sw.disabled).toBe(false);
	expect(sw.hasAttribute('aria-describedby')).toBe(false);
	expect(remove?.hasAttribute('aria-disabled')).toBe(false);
	expect(remove?.hasAttribute('aria-describedby')).toBe(false);
	expect(alertOf(root, MARIA)?.textContent).toBe('');
	expect(rowOf(root, MARIA)?.textContent).not.toContain('only admin');
});

it('says they are the only admin when the last admin presses their switch, which stays on', async () => {
	const posted = vi.fn();
	const root = await hosted(
		{ canChangeRoles: true, members: [MARIA, THABO], lastAdminId: MARIA.id },
		(body) => {
			posted(body);
			return refused('members-role', ONLY_ADMIN, 409, { memberId: body.get('member_id') });
		}
	);
	const sw = switchOf(root, MARIA);

	await pressAsAPerson(sw);

	await until(() => expect(alertOf(root, MARIA)?.textContent).toBe(ONLY_ADMIN));
	await quiet();
	expect(posted).not.toHaveBeenCalled();
	expect(sw.checked).toBe(true);
	expect(sw.disabled).toBe(false);
	expect(sw.getAttribute('aria-describedby')).toBe(alertOf(root, MARIA)?.id);

	// the next press anywhere in the table takes the sentence off.
	await pressAsAPerson(switchOf(root, THABO));
	await until(() => expect(alertOf(root, MARIA)?.textContent).toBe(''));
});

it('leaves the last admin’s switch on, idle and focused after a person’s whole press', async () => {
	const root = await hosted({
		canChangeRoles: true,
		members: [MARIA, THABO],
		lastAdminId: MARIA.id
	});
	const sw = switchOf(root, MARIA);

	await pressAsAPerson(sw);
	await quiet();

	expect(alertOf(root, MARIA)?.textContent).toBe(ONLY_ADMIN);
	expect(sw.checked).toBe(true);
	expect(sw.getAttribute('aria-busy')).toBeNull();
	expect(document.activeElement).toBe(sw);
});

it('answers the control last pressed, and describes only that control, when the last admin presses both', async () => {
	const root = await hosted(
		{ canChangeRoles: true, members: [MARIA, THABO], lastAdminId: MARIA.id },
		vi.fn(() => ({}))
	);
	const remove = removeControlOf(root, MARIA);
	const sw = switchOf(root, MARIA);

	await pressAsAPerson(sw);
	expect(alertOf(root, MARIA)?.textContent).toBe(ONLY_ADMIN);
	expect(sw.getAttribute('aria-describedby')).toBe(alertOf(root, MARIA)?.id);
	expect(remove.hasAttribute('aria-describedby')).toBe(false);

	await pressAsAPerson(remove);
	expect(removeAlertOf(remove)?.textContent).toBe(ONLY_ADMIN_REMOVE);
	expect(remove.getAttribute('aria-describedby')).toBe(removeAlertOf(remove)?.id);
	expect(sw.closest('td')?.querySelector('[role="alert"]')?.textContent).toBe('');
	expect(sw.hasAttribute('aria-describedby')).toBe(false);

	await pressAsAPerson(sw);
	expect(alertOf(root, MARIA)?.textContent).toBe(ONLY_ADMIN);
	expect(sw.getAttribute('aria-describedby')).toBe(alertOf(root, MARIA)?.id);
	expect(remove.hasAttribute('aria-describedby')).toBe(false);
	expect(removeAlertOf(remove)?.textContent).toBe('');
});

it('explains a last admin’s refused removal under the button without submitting', async () => {
	const submitted = vi.fn(() => ({}));
	const root = await hosted(
		{ canChangeRoles: true, members: [MARIA, THABO], lastAdminId: MARIA.id },
		submitted
	);
	const remove = root.querySelector<HTMLElement>('[aria-label="Remove maria@riverside.org"]');

	expect(remove?.hasAttribute('aria-describedby')).toBe(false);

	if (remove) await pressAsAPerson(remove);
	expect(remove?.getAttribute('aria-describedby')).toBe(removeAlertOf(remove)?.id);

	expect(removeAlertOf(remove)?.textContent).toBe(ONLY_ADMIN_REMOVE);
	expect(switchOf(root, MARIA).checked).toBe(true);
	expect(rowOf(root, MARIA)).not.toBeUndefined();
	expect(root.querySelector('dialog[open]')).toBeNull();
	expect(submitted).not.toHaveBeenCalled();

	// reading the sentence is not a press.
	await act(async () =>
		removeAlertOf(remove)?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
	);
	expect(removeAlertOf(remove)?.textContent).toBe(ONLY_ADMIN_REMOVE);

	await pressAsAPerson(switchOf(root, THABO));
	expect(removeAlertOf(remove)?.textContent).toBe('');
});

it('shows a viewer who is not an admin the words alone, and no Remove on an elevated row', async () => {
	const root = await hosted({ canChangeRoles: false, members: [MARIA, THABO, DANA, PRIYA] });

	expect(root.querySelector('input[role="switch"]')).toBeNull();
	const note = root.querySelector('table')?.getAttribute('aria-describedby');
	expect(document.getElementById(note ?? '')?.textContent).toBe(
		'Only admins can change roles or remove an admin.'
	);
	for (const who of [MARIA, PRIYA]) {
		expect(rowOf(root, who)?.textContent).toContain('Admin');
		expect(rowOf(root, who)?.querySelector('td:last-child')?.childElementCount).toBe(0);
	}
	expect(rowOf(root, THABO)?.textContent).toContain('Member');
	expect(root.querySelector('a[aria-label="Remove thabo@riverside.org"]')).not.toBeNull();
	expect(
		root.querySelector('a[aria-label="Remove the invitation to dana@riverside.org"]')
	).not.toBeNull();
});

/** the card's own admin switch, where it draws one. */
const cardSwitch = () => card()?.querySelector<HTMLInputElement>('input[role="switch"]') ?? null;

async function openInvite(root: HTMLElement): Promise<void> {
	await act(async () => control(root, 'Add').click());
	await until(() => expect(card()).not.toBeNull());
}

/** types an address into the card's box, which the card checks is there before it sends. */
function typeAddress(address: string): void {
	const box = card()?.querySelector<HTMLInputElement>('input[type="email"]');
	if (!box) throw new Error('the card drew no address box');
	act(() => {
		box.value = address;
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

it('opens the invite card on Add with the address box focused and the admin switch off', async () => {
	const root = await hosted({ canChangeRoles: true, members: [MARIA, THABO] });
	expect(control(root, 'Add').getAttribute('aria-haspopup')).toBe('dialog');

	await openInvite(root);
	expect(document.activeElement).toBe(card()?.querySelector('input[type="email"]'));
	expect(cardSwitch()?.checked).toBe(false);
	expect(cardSwitch()?.name).toBe('admin');
	expect(cardSwitch()?.closest('label')?.classList.contains('ds-switch-field-inline')).toBe(true);

	act(() => cardSwitch()?.click());
	expect(cardSwitch()?.checked).toBe(true);
	await act(async () => control(card(), 'Cancel').click());
	await until(() => expect(card()).toBeNull());

	// off again at the next opening, whatever the last one was left at.
	await openInvite(root);
	expect(cardSwitch()?.checked).toBe(false);
});

it('draws the invite card with no admin switch for a viewer who is not an admin', async () => {
	const root = await hosted({ canChangeRoles: false, members: [MARIA, THABO] });

	await openInvite(root);

	expect(card()?.querySelector('input[type="email"]')).not.toBeNull();
	expect(cardSwitch()).toBeNull();
	expect(card()?.textContent).not.toContain('Admin');
});

it('holds the asked position while saving and turns a second press away', async () => {
	let answer: (value: unknown) => void = () => {};
	const submitted = vi.fn(() => new Promise((resolve) => (answer = resolve)));
	const root = await hosted({ canChangeRoles: true, members: [MARIA, THABO] }, submitted);
	const press = switchOf(root, THABO);

	await act(async () => press.click());
	await until(() => expect(press.getAttribute('aria-busy')).toBe('true'));
	expect(press.checked).toBe(true);
	expect(rowOf(root, THABO)?.querySelector('[role="status"]')?.textContent).toBe('Saving…');

	await act(async () => press.click());
	expect(press.checked).toBe(true);
	expect(submitted).toHaveBeenCalledTimes(1);

	await act(async () => answer({ roleSet: { memberId: THABO.id, role: 'admin' } }));
	await until(() => expect(press.hasAttribute('aria-busy')).toBe(false));
});

it('snaps a refused press back, says it was not saved, and leaves the switch to try again', async () => {
	const submitted = vi.fn((body: FormData) =>
		data(
			{
				memberId: body.get('member_id'),
				form: { id: 'members-role', result: { status: 'error' as const, error: {} } }
			},
			{ status: 404 }
		)
	);
	const root = await hosted({ canChangeRoles: true, members: [MARIA, THABO] }, submitted);
	const press = switchOf(root, THABO);

	await act(async () => press.click());
	const said = () => rowOf(root, THABO)?.querySelector('[role="alert"]');
	await until(() => expect(said()?.textContent).toBe('Not saved. Try again.'));
	expect(press.checked).toBe(false);
	expect(press.disabled).toBe(false);
	expect(press.getAttribute('aria-describedby')).toBe(said()?.id);
	expect(submitted.mock.calls[0]?.[0].get('admin')).toBe('on');

	await act(async () => press.click());
	await until(() => expect(submitted).toHaveBeenCalledTimes(2));
});

it('keeps the state word beside the switch while a refusal stands, and hides it while saving', async () => {
	let answer: (value: unknown) => void = () => {};
	const root = await hosted(
		{ canChangeRoles: true, members: [MARIA, THABO] },
		() => new Promise((resolve) => (answer = resolve))
	);
	const line = () => rowOf(root, THABO)?.querySelector('.adm-members__switchline');
	expect(line()?.textContent).toBe('Member');

	await act(async () => switchOf(root, THABO).click());
	await until(() => expect(line()?.textContent).toBe('Saving…'));

	await act(async () =>
		answer(
			data(
				{
					memberId: THABO.id,
					form: { id: 'members-role', result: { status: 'error' as const, error: {} } }
				},
				{ status: 404 }
			)
		)
	);
	await until(() =>
		expect(rowOf(root, THABO)?.querySelector('[role="alert"]')?.textContent).toBe(
			'Not saved. Try again.'
		)
	);
	expect(line()?.textContent).toBe('Member');
});

it('shows a refusal at the stored position while the list is read again, not Saving…', async () => {
	const lastAdmin = ONLY_ADMIN;
	let release: () => void = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	const view = { canChangeRoles: true, members: [MARIA, THABO] };
	const root = await hosted(
		(reads) => (reads === 0 ? view : held.then(() => view)),
		(body) => refused('members-role', lastAdmin, 409, { memberId: body.get('member_id') })
	);
	const press = switchOf(root, MARIA);

	await act(async () => press.click());

	const row = () => rowOf(root, MARIA);
	await until(() => expect(row()?.querySelector('[role="alert"]')?.textContent).toBe(lastAdmin));
	expect(row()?.querySelector('[role="status"]')?.textContent).toBe('');
	expect(press.checked).toBe(true);
	// the read is still out, so the switch still turns a press away.
	expect(press.getAttribute('aria-busy')).toBe('true');

	await act(async () => release());
	await until(() => expect(press.hasAttribute('aria-busy')).toBe(false));
	expect(row()?.querySelector('[role="alert"]')?.textContent).toBe(lastAdmin);
});

it('shows the server’s refusal on a screen drawn before the row became the last admin, and drops it on the next press', async () => {
	// drawn with two admins; the action finds one, so it answers for the screen, which reads again.
	const reads = [
		{ canChangeRoles: true, members: [MARIA, { ...THABO, role: 'admin', elevated: true }] },
		{ canChangeRoles: true, members: [MARIA, THABO], lastAdminId: MARIA.id }
	];
	const root = await hosted(
		(read) => reads[Math.min(read, reads.length - 1)] as HostedView,
		(body) =>
			body.get('member_id') === MARIA.id
				? refused('members-role', ONLY_ADMIN, 409, { memberId: MARIA.id })
				: { roleSet: { memberId: THABO.id, role: 'admin' } }
	);
	const row = () => rowOf(root, MARIA);

	await pressAsAPerson(switchOf(root, MARIA));
	await until(() => expect(row()?.querySelector('[role="alert"]')?.textContent).toBe(ONLY_ADMIN));
	expect(switchOf(root, MARIA).checked).toBe(true);
	// the server's refusal describes the switch, as the client's own sentence does.
	expect(switchOf(root, MARIA).getAttribute('aria-describedby')).toBe(alertOf(root, MARIA)?.id);

	// once the re-read has drawn the row as the last admin, Remove answers with its own sentence
	// and takes the description off the switch.
	await until(() => expect(switchOf(root, MARIA).hasAttribute('aria-busy')).toBe(false));
	const removeLink = removeControlOf(root, MARIA);
	await pressAsAPerson(removeLink);
	await until(() => expect(removeAlertOf(removeLink)?.textContent).toBe(ONLY_ADMIN_REMOVE));
	expect(removeLink.getAttribute('aria-describedby')).toBe(removeAlertOf(removeLink)?.id);
	expect(switchOf(root, MARIA).hasAttribute('aria-describedby')).toBe(false);

	await pressAsAPerson(switchOf(root, THABO));
	await until(() => expect(removeAlertOf(removeLink)?.textContent).toBe(''));
});

it('reads the list again after a press on a row that has gone, so the row leaves', async () => {
	const root = await hosted(
		(reads) => ({ canChangeRoles: true, members: reads === 0 ? [MARIA, THABO] : [MARIA] }),
		(body) =>
			data(
				{
					memberId: body.get('member_id'),
					form: { id: 'members-role', result: { status: 'error' as const, error: {} } }
				},
				{ status: 404 }
			)
	);

	await act(async () => switchOf(root, THABO).click());

	await until(() => expect(rowOf(root, THABO)).toBeUndefined());
	expect(rowOf(root, MARIA)).toBeDefined();
});

it('lands focus on the next row’s switch when a pressed row has gone and leaves the list', async () => {
	// an invited row's switch is disabled, so focus passes the invited row after the pressed one
	// over, to the nearest joined row's.
	const root = await hosted(
		(reads) => ({
			canChangeRoles: true,
			members: reads === 0 ? [MARIA, THABO, DANA] : [MARIA, DANA]
		}),
		() =>
			data(
				{ form: { id: 'members-role', result: { status: 'error' as const, error: {} } } },
				{ status: 404 }
			)
	);
	const pressed = switchOf(root, THABO);
	act(() => pressed.focus());

	await act(async () => pressed.click());

	await until(() => expect(rowOf(root, THABO)).toBeUndefined());
	await until(() => expect(document.activeElement).toBe(switchOf(root, MARIA)));
});

it('lands focus on the table’s frame when a pressed row was the only one and leaves the list', async () => {
	const root = await hosted(
		(reads) => ({ canChangeRoles: true, members: reads === 0 ? [THABO] : [] }),
		() =>
			data(
				{ form: { id: 'members-role', result: { status: 'error' as const, error: {} } } },
				{ status: 404 }
			)
	);
	const pressed = switchOf(root, THABO);
	act(() => pressed.focus());

	await act(async () => pressed.click());

	await until(() => expect(rowOf(root, THABO)).toBeUndefined());
	await until(() => expect(document.activeElement).toBe(root.querySelector('#members-frame')));
});

it('draws the invite card at the registry’s form size, busy while the invitation is sending', async () => {
	let answer: (value: unknown) => void = () => {};
	const root = await hosted(
		{ canChangeRoles: true, members: [MARIA] },
		() => new Promise((resolve) => (answer = resolve))
	);
	await openInvite(root);
	expect(card()?.className).toBe('ds-dialog');
	// the registry's footer for a form card: Cancel, then Send invitation last, in the row that
	// stacks under 40rem with the last at the bottom.
	const row = card()?.querySelector('.ds-dialog-foot > .ds-dialog-actions');
	expect([...(row?.children ?? [])].map((n) => n.textContent)).toEqual([
		'Cancel',
		'Send invitation'
	]);
	expect(card()?.hasAttribute('data-busy')).toBe(false);
	typeAddress('dana@riverside.org');

	await act(async () => control(card(), 'Send invitation').click());

	await until(() => expect(card()?.hasAttribute('data-busy')).toBe(true));
	const cancel = new Event('cancel', { bubbles: false, cancelable: true });
	act(() => card()?.dispatchEvent(cancel));
	expect(cancel.defaultPrevented).toBe(true);
	expect(card()).not.toBeNull();

	await act(async () =>
		answer(
			data(
				{
					form: {
						id: 'members-invite',
						result: {
							status: 'error' as const,
							initialValue: { email: 'dana@riverside.org' },
							error: { email: ['This address can already sign in here.'] }
						}
					}
				},
				{ status: 409 }
			)
		)
	);
	await until(() => expect(card()?.hasAttribute('data-busy')).toBe(false));
});

it('keeps the invite card open on a refusal, with the sentence under the box, and reads the list again', async () => {
	const signedIn: HostedMember = { ...DANA, id: 'user-dana', name: 'Dana Ruiz', invited: false };
	const root = await hosted(
		(reads) => ({ canChangeRoles: true, members: reads === 0 ? [MARIA, DANA] : [MARIA, signedIn] }),
		() => inviteRefused(DANA.email, 'This address can already sign in here.', 409)
	);
	expect(rowOf(root, DANA)?.textContent).toContain('Invited');
	await openInvite(root);
	typeAddress(DANA.email);

	await act(async () => control(card(), 'Send invitation').click());

	await until(() =>
		expect(card()?.textContent).toContain('This address can already sign in here.')
	);
	expect(document.activeElement).toBe(card()?.querySelector('input[type="email"]'));
	await until(() => expect(rowOf(root, DANA)?.textContent).not.toContain('Invited'));
});

it('reads the list again when an invitation’s mail did not go, so its pending row shows', async () => {
	const unsent = 'The invitation could not be sent.';
	const root = await hosted(
		(reads) => ({ canChangeRoles: true, members: reads === 0 ? [MARIA] : [MARIA, DANA] }),
		() =>
			data(
				{
					form: {
						id: 'members-invite',
						result: {
							status: 'error' as const,
							initialValue: { email: DANA.email },
							error: { email: [unsent] }
						}
					}
				},
				{ status: 500 }
			)
	);
	await openInvite(root);
	typeAddress(DANA.email);

	await act(async () => control(card(), 'Send invitation').click());

	await until(() => expect(rowOf(root, DANA)).toBeDefined());
	expect(card()?.textContent).toContain(unsent);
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

it('keeps the invite card up when Cancel is pressed while the invitation is sending', async () => {
	let answer: (value: unknown) => void = () => {};
	const root = await hosted(
		{ canChangeRoles: true, members: [MARIA] },
		() => new Promise((resolve) => (answer = resolve))
	);
	await openInvite(root);
	typeAddress(DANA.email);

	await act(async () => control(card(), 'Send invitation').click());
	await until(() => expect(card()?.hasAttribute('data-busy')).toBe(true));
	const cancel = control(card(), 'Cancel');
	expect(cancel.getAttribute('aria-disabled')).toBe('true');
	await act(async () => cancel.click());
	await quiet();
	expect(card()).not.toBeNull();

	await act(async () => answer(redirect(SCREEN)));
	await until(() => expect(card()).toBeNull());
});

it('posts one invitation when Send invitation is pressed twice in the same tick', async () => {
	let posts = 0;
	let answer: (value: unknown) => void = () => {};
	const root = await hosted({ canChangeRoles: true, members: [MARIA] }, () => {
		posts += 1;
		return new Promise((resolve) => (answer = resolve));
	});
	await openInvite(root);
	typeAddress(DANA.email);
	const send = control(card(), 'Send invitation');

	// no render between the two: the router's navigation state has not reached the card yet.
	await act(async () => {
		send.click();
		send.click();
	});
	await until(() => expect(card()?.hasAttribute('data-busy')).toBe(true));
	await quiet();
	expect(posts).toBe(1);

	await act(async () => answer(redirect(SCREEN)));
	await until(() => expect(card()).toBeNull());
});

it('sends from the invite card once an address is typed after a press with the box empty', async () => {
	let posts = 0;
	const root = await hosted({ canChangeRoles: true, members: [MARIA] }, () => {
		posts += 1;
		return redirect(SCREEN);
	});
	await openInvite(root);
	const box = card()?.querySelector<HTMLInputElement>('input[type="email"]');

	await act(async () => control(card(), 'Send invitation').click());
	await quiet();
	expect(posts).toBe(0);
	expect(box?.getAttribute('aria-invalid')).toBe('true');
	expect(document.getElementById(`${box?.id}-err`)?.textContent).not.toBe('');

	typeAddress(DANA.email);
	await act(async () => control(card(), 'Send invitation').click());
	await until(() => expect(posts).toBe(1));
	await until(() => expect(card()).toBeNull());
});

it('lets go of the invite card once a refusal arrives, though the list read after it is still out', async () => {
	const lost = 'Not saved. You are no longer an admin.';
	let release: () => void = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	const view = { canChangeRoles: true, members: [MARIA] };
	const root = await hosted(
		(reads) => (reads === 0 ? view : held.then(() => view)),
		() => inviteRefused(DANA.email, lost, 403)
	);
	await openInvite(root);
	typeAddress(DANA.email);

	await act(async () => control(card(), 'Send invitation').click());

	await until(() => expect(card()?.textContent).toContain(lost));
	expect(card()?.hasAttribute('data-busy')).toBe(false);
	expect(control(card(), 'Send invitation').hasAttribute('aria-disabled')).toBe(false);
	expect(control(card(), 'Cancel').hasAttribute('aria-disabled')).toBe(false);
	// Escape, while the read is still held back.
	act(() => card()?.dispatchEvent(new Event('cancel', { bubbles: false, cancelable: true })));
	await until(() => expect(card()).toBeNull());
	await act(async () => release());
});

it('holds a send that lands until the page is read again, after an earlier send was refused', async () => {
	let release: () => void = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	const view = { canChangeRoles: true, members: [MARIA] };
	const answers = [
		() => inviteRefused(MARIA.email, 'This address can already sign in here.', 409),
		() => redirect(SCREEN)
	];
	let lastRead = -1;
	// the refusal's own re-read lands; the one after the landing is held.
	const root = await hosted(
		(reads) => {
			lastRead = reads;
			return reads < 2 ? view : held.then(() => view);
		},
		() => answers.shift()?.()
	);
	await openInvite(root);
	typeAddress(MARIA.email);
	await act(async () => control(card(), 'Send invitation').click());
	await until(() =>
		expect(card()?.textContent).toContain('This address can already sign in here.')
	);
	await until(() => expect(lastRead).toBe(1));
	typeAddress(DANA.email);
	await until(() => expect(card()?.hasAttribute('data-busy')).toBe(false));

	await act(async () => control(card(), 'Send invitation').click());

	await until(() => expect(answers).toHaveLength(0));
	await quiet();
	expect(card()?.hasAttribute('data-busy')).toBe(true);
	await act(async () => release());
	await until(() => expect(card()).toBeNull());
});

it('stops showing the press as sending once a refusal arrives on a self-hosted site, though the list read after it is still out', async () => {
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
				return { mayManage: true, members: [INVITED], sentTo: null, removing: null };
			},
			action: () => inviteRefused(DANA.email, unsent, 500)
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [SCREEN] }));
	await until(() => expect(root.querySelector('input[type="email"]')).not.toBeNull());
	const box = root.querySelector<HTMLInputElement>('input[type="email"]');
	act(() => {
		if (!box) return;
		box.value = DANA.email;
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});

	await act(async () => press(root).click());

	await until(() => expect(root.textContent).toContain(unsent));
	expect(reads).toBe(2);
	expect(press(root).hasAttribute('aria-busy')).toBe(false);
	await act(async () => release());
});

it('posts one invitation on a self-hosted site when Send invitation is pressed twice in the same tick', async () => {
	let posts = 0;
	let answer: (value: unknown) => void = () => {};
	const Stub = createRoutesStub([
		{
			path: SCREEN,
			Component: Members as never,
			shouldRevalidate,
			loader: () => ({ mayManage: true, members: [INVITED], sentTo: null, removing: null }),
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
		box.value = DANA.email;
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

it('closes the invite card when the invitation lands, back on the press that opened it', async () => {
	const root = await hosted({ canChangeRoles: true, members: [MARIA] }, () => redirect(SCREEN));
	const add = control(root, 'Add');
	act(() => add.focus());
	await openInvite(root);
	typeAddress('maria@riverside.org');

	await act(async () => control(card(), 'Send invitation').click());

	await until(() => expect(card()).toBeNull());
	await until(() => expect(document.activeElement).toBe(add));
});

it('tells a reader again when a second invitation lands straight after the first', async () => {
	const landed: string[] = [];
	const root = await hosted(
		(reads) => ({ canChangeRoles: true, members: [MARIA], sentTo: landed[reads - 1] ?? null }),
		(body) => {
			landed.push(String(body.get('email')));
			return redirect(SCREEN);
		}
	);
	const said = () => root.querySelector('.adm-actions [role="status"]')?.textContent;
	const sent = 'Invitation sent. It is on the list, marked Invited.';
	await openInvite(root);
	typeAddress(DANA.email);
	await act(async () => control(card(), 'Send invitation').click());
	await until(() => expect(card()).toBeNull());
	expect(said()).toBe(sent);

	await openInvite(root);
	// the region empties while the card is up, so the same sentence arriving again is a change.
	expect(said()).toBe('');
	typeAddress(PRIYA.email);
	await act(async () => control(card(), 'Send invitation').click());
	await until(() => expect(card()).toBeNull());
	expect(said()).toBe(sent);
});

/** what the rules answer a press they refuse with, as the route's action words it. */
function refused(form: string, sentence: string, status: number, extra: object = {}) {
	return data(
		{
			...extra,
			form: { id: form, result: { status: 'error' as const, error: { '': [sentence] } } }
		},
		{ status }
	);
}

it('keeps a refused removal’s card up with the refusal and Close alone, though the list read after it says no', async () => {
	const lastAdmin = ONLY_ADMIN_REMOVE;
	const root = await hosted(
		(reads) =>
			reads === 0
				? { canChangeRoles: true, members: [MARIA, THABO], removing: { ...MARIA, removable: true } }
				: {
						canChangeRoles: true,
						members: [MARIA, THABO],
						lastAdminId: MARIA.id,
						removing: { ...MARIA, removable: false }
					},
		() => refused('members-remove', lastAdmin, 409),
		`${SCREEN}?confirm=${MARIA.id}`
	);
	await until(() => expect(card()).not.toBeNull());

	// a reader's press focuses it, which happy-dom's click does not do on its own.
	const yes = control(card(), 'Yes, remove Maria Okafor');
	act(() => yes.focus());
	await act(async () => yes.click());

	// the list is read again after the refusal: Maria's is the last admin's Remove now.
	await until(() =>
		expect(root.querySelector('button[aria-label="Remove maria@riverside.org"]')).not.toBeNull()
	);
	expect(card()?.querySelector('[role="alert"]')?.textContent).toBe(lastAdmin);
	// pressing Yes again is refused again, so the card offers only the way out, with the focus on it.
	expect(() => control(card(), 'Yes, remove Maria Okafor')).toThrow();
	expect(() => control(card(), 'Cancel')).toThrow();
	await until(() => expect(document.activeElement).toBe(control(card(), 'Close')));

	await act(async () => control(card(), 'Close').click());
	await until(() => expect(card()).toBeNull());
});

it('draws no card for a row the viewer may not remove, whatever the address says', async () => {
	await hosted(
		{ canChangeRoles: false, members: [MARIA, THABO], removing: { ...MARIA, removable: false } },
		undefined,
		`${SCREEN}?confirm=${MARIA.id}`
	);

	await quiet();
	expect(card()).toBeNull();
});

it('reads the list again after a refusal that took the viewer’s admin role, so no switch is left live', async () => {
	const root = await hosted(
		(reads) => ({ canChangeRoles: reads === 0, members: [MARIA, THABO] }),
		(body) =>
			refused('members-role', 'Not saved. You are no longer an admin.', 403, {
				memberId: body.get('member_id')
			})
	);

	const pressed = switchOf(root, THABO);
	act(() => pressed.focus());
	await act(async () => pressed.click());

	await until(() => expect(root.querySelector('input[role="switch"]')).toBeNull());
	expect(rowOf(root, THABO)?.textContent).toContain('Member');
	// the switch took the focus and its sentence with it, so both land on the sentence in its row.
	const said = [...(rowOf(root, THABO)?.querySelectorAll('p') ?? [])].find(
		(p) => p.textContent === 'Not saved. You are no longer an admin.'
	);
	expect(said).toBeDefined();
	await until(() => expect(document.activeElement).toBe(said));
});

it('lands focus on the nearest row that still offers a Remove when the next one offers none', async () => {
	// a viewer who is not an admin is offered no Remove on Maria's row, which follows Thabo's.
	const root = await hosted(
		(reads) =>
			reads === 0
				? {
						canChangeRoles: false,
						members: [THABO, MARIA, DANA],
						removing: { ...THABO, removable: true }
					}
				: { canChangeRoles: false, members: [MARIA, DANA] },
		() => redirect(SCREEN),
		`${SCREEN}?confirm=${THABO.id}`
	);
	await until(() => expect(card()).not.toBeNull());

	await act(async () => control(card(), 'Yes, remove Thabo Mensah').click());
	await until(() => expect(card()).toBeNull());

	await until(() =>
		expect(document.activeElement).toBe(
			root.querySelector('a[aria-label="Remove the invitation to dana@riverside.org"]')
		)
	);
});
