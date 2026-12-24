import { act, createElement, Fragment, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, data, Link, Outlet, redirect, ScrollRestoration } from 'react-router';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { popoverLayer } from '$lib/admin/popover.testing';
import { dismissToasts, toasts, withToasts } from '$lib/admin/toasts.testing';
import Members, { shouldRevalidate } from './_app.admin.members';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

const SCREEN = '/admin/members';
const NOT_THE_DEPLOYER = 'Only whoever set up this site can invite or remove members.';

type Member = {
	id: string;
	email: string;
	name: string | null;
	invited: boolean;
};

const MARIA: Member = {
	id: 'user-maria',
	email: 'maria@riverside.org',
	name: 'Maria Okafor',
	invited: false
};
const THABO: Member = {
	id: 'user-thabo',
	email: 'thabo@riverside.org',
	name: 'Thabo Mensah',
	invited: false
};
const THIRD: Member = {
	id: 'user-kim',
	email: 'kim@riverbanktrust.org',
	name: 'Kim',
	invited: false
};
const DANA: Member = {
	id: 'inv-dana',
	email: 'dana@riverside.org',
	name: null,
	invited: true
};
const PRIYA: Member = {
	id: 'inv-priya',
	email: 'priya@riverside.org',
	name: null,
	invited: true
};

type View = {
	members: Member[];
	mayManage?: boolean;
	ownPassword?: boolean;
	removing?: Member | null;
	landed?: 'invited' | 'removed' | null;
};

async function settle() {
	await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

const quiet = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 250)));

async function until(check: () => void): Promise<void> {
	await vi.waitFor(
		async () => {
			await settle();
			check();
		},
		{ timeout: 3000 }
	);
}

const card = () => document.querySelector('dialog');

function control(within: Element | null | undefined, words: string): HTMLElement {
	const found = [...(within?.querySelectorAll<HTMLElement>('a, button') ?? [])].find(
		(element) => element.textContent === words
	);
	if (!found) throw new Error(`nothing reading ${words} to press`);
	return found;
}

const rowOf = (root: HTMLElement, who: { email: string }) =>
	[...root.querySelectorAll('tbody tr')].find(
		(row) => row.querySelector('th')?.textContent?.split(' ')[0] === who.email
	);

const removeOf = (root: HTMLElement, who: { email: string }) =>
	root.querySelector<HTMLElement>(`a[aria-label="Remove ${who.email}"]`);

async function screen(
	view: View | ((reads: number) => View | Promise<View>),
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
					members: now.members,
					mayManage: now.mayManage ?? true,
					ownPassword: now.ownPassword ?? false,
					landed: now.landed ?? null,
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

async function flow(at: string, rows: Member[]): Promise<HTMLElement> {
	let members = rows;
	let landed: 'removed' | null = null;
	const Stub = createRoutesStub([
		{
			Component: () =>
				createElement(
					Fragment,
					null,
					createElement(ScrollRestoration),
					createElement(Link, { to: `${SCREEN}?top` }, 'Back to top'),
					createElement(Outlet)
				),
			children: [
				{
					path: SCREEN,
					Component: Members as never,
					loader: ({ request }) => {
						const asked = new URL(request.url).searchParams.get('confirm');
						const reported = landed;
						landed = null;
						return {
							mayManage: true,
							ownPassword: false,
							members,
							landed: reported,
							removing: members.find((member) => member.id === asked) ?? null
						};
					},
					action: async ({ request }) => {
						const body = await request.formData();
						members = members.filter((member) => member.id !== body.get('member_id'));
						landed = 'removed';
						return redirect(SCREEN);
					}
				}
			]
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [at] }));
	await until(() => expect(root.querySelector('table')).not.toBeNull());
	return root;
}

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

function refused(form: string, sentence: string, status: number) {
	return data(
		{
			form: { id: form, result: { status: 'error' as const, error: { '': [sentence] } } }
		},
		{ status }
	);
}

async function openInvite(root: HTMLElement): Promise<void> {
	await act(async () => control(root, 'Invite user').click());
	await until(() => expect(card()).not.toBeNull());
}

function typeAddress(address: string): void {
	const box = card()?.querySelector<HTMLInputElement>('input[type="email"]');
	if (!box) throw new Error('the card drew no address box');
	act(() => {
		box.value = address;
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

function watchScroll() {
	const scrolled = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
	onTestFinished(() => scrolled.mockRestore());
	return scrolled;
}

async function remove(
	root: HTMLElement,
	who: { email: string },
	confirm: string,
	{ focusFirst = false } = {}
): Promise<void> {
	const own = removeOf(root, who);
	if (focusFirst) {
		act(() => own?.focus());
		expect(document.activeElement).toBe(own);
	}
	await act(async () => own?.click());
	await until(() => expect(card()).not.toBeNull());
	await act(async () => control(card(), confirm).click());
	await until(() => expect(removeOf(root, who)).toBeNull());
	await until(() => expect(card()).toBeNull());
}

/** nothing scrolled so far, and the router would have: Back to top does. */
async function expectNoScroll(
	root: HTMLElement,
	scrolled: ReturnType<typeof watchScroll>
): Promise<void> {
	await quiet();
	expect(scrolled).not.toHaveBeenCalled();
	await act(async () => control(root, 'Back to top').click());
	await until(() => expect(scrolled).toHaveBeenCalled());
}

/** lays the list out `table` wide in a 600 frame, which this pool never does. */
function laidOut(table: number): void {
	const framed = (el: Element, width: number) => (el.matches('.ds-table-scroll') ? width : 0);
	vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
		this: Element
	) {
		return framed(this, 600);
	});
	vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) {
		return framed(this, table);
	});
}

async function pressEscape(): Promise<void> {
	await act(async () => card()?.dispatchEvent(new Event('cancel', { cancelable: true })));
}

async function pressGround(): Promise<void> {
	const node = card();
	if (node === null) throw new Error('no card to press around');
	const outside = { bubbles: true, cancelable: true, clientX: -1, clientY: -1 };
	await act(async () => node.dispatchEvent(new PointerEvent('pointerdown', outside)));
	await act(async () => node.dispatchEvent(new MouseEvent('click', outside)));
}

describe('Members screen basics and password link', () => {
	it('shows Change your password only when ownPassword is true', async () => {
		const googleOnly = await screen({ mayManage: false, members: [THABO] });
		expect(googleOnly.textContent).not.toContain('Change your password');

		const withPassword = await screen({ mayManage: false, members: [THABO], ownPassword: true });
		expect(withPassword.querySelector('a[href="/admin/members/password"]')?.textContent).toBe(
			'Change your password'
		);
	});

	it('opens the More tooltip on a direct phone visit and offers the member’s password link', async () => {
		popoverLayer();
		vi.stubGlobal('matchMedia', (query: string) => ({
			matches: query === '(width < 40rem)',
			addEventListener: () => {},
			removeEventListener: () => {}
		}));
		const root = await screen({ mayManage: false, members: [THABO], ownPassword: true });
		const more = root.querySelector<HTMLButtonElement>('button[aria-label="More actions"]');
		if (!more) throw new Error('Missing More actions');
		// happy-dom has no layout. the tooltip closes if its trigger has no box.
		more.getClientRects = () => [{}] as unknown as DOMRectList;
		await vi.waitFor(() => {
			more.blur();
			more.focus();
			expect(root.querySelector('[role="tooltip"][data-popover-open]')?.textContent).toBe(
				'More actions'
			);
		});

		await act(async () => more.click());
		expect(more.getAttribute('aria-expanded')).toBe('true');
		expect(root.querySelector('[role="menuitem"]')?.getAttribute('href')).toBe(
			'/admin/members/password'
		);
	});

	it('gives the deployer Invite user and a Remove on every row, and a member neither', async () => {
		const deployer = await screen({ members: [MARIA, DANA] });
		expect(deployer.querySelector('h1')?.textContent).toBe('Manage members');
		expect([...deployer.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
			'Remove',
			'Email',
			'Name'
		]);
		for (const who of [MARIA, DANA]) expect(removeOf(deployer, who)).not.toBeNull();
		expect(() => control(deployer, 'Invite user')).not.toThrow();
		expect(deployer.querySelector('table')?.getAttribute('aria-label')).toBe('2 members.');

		const member = await screen({ mayManage: false, members: [MARIA, DANA] });
		expect([...member.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
			'Email',
			'Name'
		]);
		for (const who of [MARIA, DANA]) expect(removeOf(member, who)).toBeNull();
		expect(() => control(member, 'Invite user')).toThrow();
	});

	it('says there is nobody yet, and names the list by the screen', async () => {
		const root = await screen({ members: [] });
		expect(root.querySelector('tbody')?.textContent).toBe('No members yet');
		expect(root.querySelector('table')?.getAttribute('aria-label')).toBe('Manage members');
	});

	it('reads a pending invitation beside its email and a missing name as a dash', async () => {
		const root = await screen({ members: [MARIA, DANA] });

		const invited = rowOf(root, DANA);
		expect(invited?.querySelector('th')?.textContent).toBe('dana@riverside.org Pending');
		expect(invited?.querySelector('th wbr')?.nextSibling?.textContent).toBe('@riverside.org');
		expect(invited?.querySelector('th .ds-badge-warning')?.textContent).toBe('Pending');
		expect(invited?.querySelectorAll('td')[1]?.textContent).toBe('-');
		expect(rowOf(root, MARIA)?.querySelector('th')?.textContent).toBe(MARIA.email);
	});

	it('gives the list a tab stop only while it is wider than its frame', async () => {
		laidOut(420);
		const fits = await screen({ members: [MARIA] });
		expect(fits.querySelector('.adm-tableframe')?.hasAttribute('tabindex')).toBe(false);

		laidOut(900);
		const wide = await screen({ members: [MARIA] });
		expect(wide.querySelector('.adm-tableframe')?.getAttribute('tabindex')).toBe('0');
	});
});

describe('the invite and remove cards', () => {
	it('opens the invite card on its address box and gives focus back on Cancel', async () => {
		const root = await screen({ members: [MARIA, THABO] });
		expect(control(root, 'Invite user').getAttribute('aria-haspopup')).toBe('dialog');
		// the header stretches what it holds across a phone.
		expect(control(root, 'Invite user').matches('.ds-ph-primary > *')).toBe(false);

		await openInvite(root);
		expect(document.activeElement).toBe(card()?.querySelector('input[type="email"]'));

		await act(async () => control(card(), 'Cancel').click());
		await until(() => expect(card()).toBeNull());
		expect(document.activeElement).toBe(control(root, 'Invite user'));
	});

	it('says a refusal no box answers for inside the invite card', async () => {
		const root = await screen({ members: [MARIA] }, () =>
			refused('members-invite', NOT_THE_DEPLOYER, 403)
		);
		await openInvite(root);
		typeAddress(DANA.email);
		await act(async () => control(card(), 'Add member').click());
		await until(() =>
			expect(card()?.querySelector('[role="alert"]')?.textContent).toBe(NOT_THE_DEPLOYER)
		);
	});

	it('posts one invitation for a double press', async () => {
		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		const submitted = vi.fn(async () => {
			await held;
			return redirect(SCREEN);
		});
		const root = await screen({ members: [MARIA] }, submitted);
		await openInvite(root);
		typeAddress(DANA.email);
		const add = control(card(), 'Add member');
		await act(async () => {
			add.click();
			add.click();
		});
		await act(async () => control(card(), 'Cancel').click());
		expect(card()).not.toBeNull();
		await act(async () => release());
		await until(() => expect(card()).toBeNull());
		expect(submitted).toHaveBeenCalledTimes(1);
	});

	it('keeps invite card open on 409 and revalidates the member list', async () => {
		let reads = 0;
		const root = await screen(
			(r) => {
				reads = r;
				return r === 0
					? { members: [MARIA, DANA] }
					: {
							members: [MARIA, { ...DANA, id: 'user-dana', name: 'Dana Ruiz', invited: false }]
						};
			},
			() => inviteRefused(DANA.email, 'This address can already sign in here.', 409)
		);
		await openInvite(root);
		typeAddress(DANA.email);
		await act(async () => control(card(), 'Add member').click());

		await until(() =>
			expect(card()?.textContent).toContain('This address can already sign in here.')
		);
		expect(reads).toBeGreaterThan(0);
		expect(document.activeElement).toBe(card()?.querySelector('input[type="email"]'));
		await until(() => expect(rowOf(root, DANA)?.textContent).not.toContain('Pending'));

		await act(async () => control(card(), 'Cancel').click());
		await until(() => expect(card()).toBeNull());
		await openInvite(root);
		expect(card()?.textContent).not.toContain('This address can already sign in here.');
		expect(card()?.querySelector<HTMLInputElement>('input[type="email"]')?.value).toBe('');
	});

	it('frees Add member once a failed send is refused, and reads the row it left', async () => {
		const failed = 'The invitation could not be sent.';
		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		let reads = 0;
		const root = await screen(
			async (r) => {
				reads = r + 1;
				if (r === 0) return { members: [MARIA] };
				await held;
				return { members: [MARIA, DANA] };
			},
			() => inviteRefused(DANA.email, failed, 500)
		);
		await openInvite(root);
		typeAddress(DANA.email);
		await act(async () => control(card(), 'Add member').click());

		await until(() => expect(card()?.textContent).toContain(failed));
		expect(reads).toBe(2);
		expect(control(card(), 'Add member').hasAttribute('aria-busy')).toBe(false);
		expect(rowOf(root, DANA)).toBeUndefined();

		await act(async () => release());
		await until(() => expect(rowOf(root, DANA)?.textContent).toContain('Pending'));
	});

	it('says each sent invitation in a toast once the card closes', async () => {
		const landed: string[] = [];
		const announceRoot = await screen(
			() => ({
				members: landed.length === 0 ? [MARIA] : [MARIA, DANA],
				landed: landed.length === 0 ? null : 'invited'
			}),
			(body) => {
				landed.push(String(body.get('email')));
				return redirect(SCREEN);
			}
		);
		await openInvite(announceRoot);
		typeAddress(DANA.email);
		await act(async () => control(card(), 'Add member').click());
		await until(() => expect(card()).toBeNull());
		expect(await toasts()).toEqual(['Member invited']);
		await dismissToasts();

		// opening the card and leaving it sends nothing, and says nothing again
		await openInvite(announceRoot);
		await act(async () => control(card(), 'Cancel').click());
		await until(() => expect(card()).toBeNull());
		expect(await toasts()).toEqual([]);

		await openInvite(announceRoot);
		typeAddress(PRIYA.email);
		await act(async () => control(card(), 'Add member').click());
		await until(() => expect(card()).toBeNull());
		expect(await toasts()).toEqual(['Member invited']);
	});

	it('keeps a refused removal card up with Close alone and no Yes/Cancel', async () => {
		await screen(
			{ members: [MARIA, THABO], removing: THABO },
			() => refused('members-remove', NOT_THE_DEPLOYER, 403),
			`${SCREEN}?confirm=${THABO.id}`
		);
		await until(() => expect(card()).not.toBeNull());
		const yes = control(card(), 'Yes, remove Thabo Mensah');
		act(() => yes.focus());
		await act(async () => yes.click());

		await until(() =>
			expect(card()?.querySelector('[role="alert"]')?.textContent).toBe(NOT_THE_DEPLOYER)
		);
		expect(() => control(card(), 'Yes, remove Thabo Mensah')).toThrow();
		await until(() => expect(document.activeElement).toBe(control(card(), 'Close')));
	});

	it('moves focus to nearest Remove and avoids window scroll on removal confirm flow', async () => {
		const root = await flow(SCREEN, [DANA, THABO, THIRD]);
		const scrolled = watchScroll();

		await remove(root, DANA, 'Yes, remove this invitation', { focusFirst: true });
		await until(() => expect(document.activeElement).toBe(removeOf(root, THABO)));

		await remove(root, THIRD, 'Yes, remove Kim', { focusFirst: true });
		await until(() => expect(document.activeElement).toBe(removeOf(root, THABO)));

		await expectNoScroll(root, scrolled);
	});

	it('moves focus to the row after a removed middle row, not the one before', async () => {
		const root = await flow(SCREEN, [DANA, THABO, THIRD]);
		await remove(root, THABO, 'Yes, remove Thabo Mensah', { focusFirst: true });
		await until(() => expect(document.activeElement).toBe(removeOf(root, THIRD)));
	});

	it('lands on Invite user with nobody left to remove', async () => {
		const root = await flow(SCREEN, [THABO]);
		await remove(root, THABO, 'Yes, remove Thabo Mensah', { focusFirst: true });
		await until(() => expect(document.activeElement).toBe(control(root, 'Invite user')));
	});

	it('says one removal once, whatever is opened after it', async () => {
		const root = await flow(SCREEN, [MARIA, THABO, THIRD]);
		await remove(root, THABO, 'Yes, remove Thabo Mensah');
		expect(await toasts()).toEqual(['Member removed']);
		await dismissToasts();

		await act(async () => removeOf(root, THIRD)?.click());
		await until(() => expect(card()).not.toBeNull());
		expect(await toasts()).toEqual([]);
	});

	it('posts one removal for a double press', async () => {
		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		const submitted = vi.fn(async () => {
			await held;
			return redirect(SCREEN);
		});
		await screen(
			(reads) => ({
				members: reads === 0 ? [MARIA, THABO] : [MARIA],
				removing: reads === 0 ? THABO : null
			}),
			submitted,
			`${SCREEN}?confirm=${THABO.id}`
		);
		await until(() => expect(card()).not.toBeNull());
		const yes = control(card(), 'Yes, remove Thabo Mensah');
		await act(async () => {
			yes.click();
			yes.click();
		});
		await act(async () => yes.click());
		await act(async () => control(card(), 'Cancel').click());
		expect(card()).not.toBeNull();
		await act(async () => release());
		await until(() => expect(card()).toBeNull());
		expect(submitted).toHaveBeenCalledTimes(1);
	});

	it.each([
		['Cancel', async () => act(async () => control(card(), 'Cancel').click())],
		['Escape', pressEscape],
		['a ground press', pressGround]
	])('returns focus to the asked-about row’s Remove on %s, without a scroll', async (_, leave) => {
		const root = await flow(`${SCREEN}?confirm=${THABO.id}`, [DANA, THABO, THIRD]);
		await until(() => expect(card()).not.toBeNull());
		const scrolled = watchScroll();

		await leave();
		await until(() => expect(card()).toBeNull());
		await until(() => expect(document.activeElement).toBe(removeOf(root, THABO)));
		await expectNoScroll(root, scrolled);
	});
});
