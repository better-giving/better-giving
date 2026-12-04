import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { expect, it, onTestFinished, vi } from 'vitest';
import Members from './_app.admin.members';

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
// style or a class. what is asserted is the words on the press and whether it can be pressed.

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
