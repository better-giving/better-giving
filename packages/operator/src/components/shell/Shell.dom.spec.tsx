import { act } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { RAIL_COOKIE, parseRail, railCookie } from '../../rail-preference';
import { mount, render } from '../render.testing';
import { Shell, type ShellProps, initials } from './Shell.jsx';

// the operator shell on app-shell-css: which row says it is the page, the rail toggle and its stored
// choice, the phone's drawer, the account menu from the keyboard, and the footer. the classes and attributes asserted are the registry's contract, read as what
// a reader meets.

const groups: ShellProps['groups'] = [
	{ destinations: [{ href: '/admin', label: 'Dashboard', mark: 'layout-dashboard' }] },
	{
		destinations: [
			{ href: '/admin/campaigns', label: 'Campaigns', mark: 'megaphone' },
			{ href: '/admin/donations', label: 'Donations', mark: 'circle-dollar-sign' }
		]
	},
	{
		destinations: [
			{ href: '/admin/members', label: 'Members', mark: 'users-round' },
			{ href: '/admin/settings', label: 'Settings', mark: 'settings' }
		]
	},
	{
		heading: 'Integrations',
		destinations: [
			{ href: '/admin/integrations/zapier', label: 'Zapier', mark: { src: '/zapier.png' } },
			{ href: '/admin/integrations/api', label: 'API', mark: 'key-round' }
		]
	}
];

const props = (over: Partial<ShellProps> = {}): ShellProps => ({
	orgName: 'Greenfield Food Bank',
	orgLogo: '/logo.png',
	groups,
	staff: { name: 'Amara Lindqvist', email: 'amara@greenfieldfoodbank.org' },
	onSignOut: () => {},
	children: <h1>Donations</h1>,
	...over
});

const sidebar = (root: HTMLElement) => {
	const found = root.querySelector<HTMLElement>('.ds-shell-sidebar');
	if (found === null) throw new Error('the shell drew no sidebar');
	return found;
};
const drawer = (root: HTMLElement) => {
	const found = root.querySelector<HTMLDialogElement>('dialog.ds-shell-drawer');
	if (found === null) throw new Error('the shell drew no drawer');
	return found;
};
const button = (root: HTMLElement, selector: string) => {
	const found = root.querySelector<HTMLButtonElement>(selector);
	if (found === null) throw new Error(`the shell drew no ${selector}`);
	return found;
};
/** the sidebar's link whose label reads `label`. */
const row = (scope: HTMLElement, label: string, selector = '.ds-nav-link') =>
	[...scope.querySelectorAll<HTMLAnchorElement>(selector)].find(
		(link) => link.textContent === label
	);

describe('the shell’s rows', () => {
	it('mark the row the page belongs to with aria-current="page" and no other', () => {
		const root = render(Shell, props({ current: { label: 'Donations' } }));

		const marked = [...sidebar(root).querySelectorAll('[aria-current]')];
		expect(marked.map((link) => [link.textContent, link.getAttribute('aria-current')])).toEqual([
			['Donations', 'page']
		]);
	});

	it('mark a row aria-current="true" for a page under its own, and the bar then names the organization', () => {
		const root = render(Shell, props({ current: { label: 'Donations', nested: true } }));

		expect(row(sidebar(root), 'Donations')?.getAttribute('aria-current')).toBe('true');
		expect(root.querySelector('.ds-shell-bar-title')?.textContent).toBe('Greenfield Food Bank');
	});

	it('mark nothing for an address under no row', () => {
		const root = render(Shell, props());

		expect(sidebar(root).querySelector('[aria-current]')).toBeNull();
	});

	it('draw a company’s image where a row has no glyph, out of the tree', () => {
		const root = render(Shell, props());

		const image = row(sidebar(root), 'Zapier')?.querySelector('img');
		expect(image?.getAttribute('src')).toBe('/zapier.png');
		expect(image?.getAttribute('alt')).toBe('');
	});

	it('name a headed group by its heading', () => {
		const root = render(Shell, props());

		const group = sidebar(root).querySelector('[role="group"]');
		const heading = group?.querySelector('h2.ds-nav-title');
		expect(heading?.textContent).toBe('Integrations');
		expect(group?.getAttribute('aria-labelledby')).toBe(heading?.id);
	});
});

describe('the rail toggle', () => {
	// scoped to the sidebar, so a second toggle drawn in the drawer can't stand in for it.
	const toggle = (root: HTMLElement) => button(sidebar(root), '.ds-shell-toggle');
	const head = (root: HTMLElement) => sidebar(root).querySelector('.ds-shell-head');

	it('stands at the end of the sidebar’s head, after the mark', () => {
		const root = render(Shell, props());

		expect(head(root)?.querySelector('.ds-shell-toggle')).toBe(toggle(root));
		expect(head(root)?.lastElementChild).toBe(toggle(root));
		expect(toggle(root).previousElementSibling?.className).toBe('ds-shell-mark');
	});

	// the registry's CSS hides the head's mark on the rail and draws no second copy of it; happy-dom
	// applies no stylesheet, so this holds the order the CSS relies on: the mark first, the toggle last.
	it('keeps the mark first and the toggle last in the sidebar’s head as the rail', () => {
		const root = render(Shell, props({ initialCollapsed: true }));

		expect(root.querySelector('.ds-shell')?.hasAttribute('data-collapsed')).toBe(true);
		expect(head(root)?.firstElementChild?.className).toBe('ds-shell-mark');
		expect(head(root)?.lastElementChild).toBe(toggle(root));
		expect(toggle(root).getAttribute('aria-label')).toBe('Expand sidebar');
		expect(toggle(root).getAttribute('aria-expanded')).toBe('false');
	});

	it('keeps the organization’s name as the head’s mark on the rail when there is no logo, the toggle still last', () => {
		const root = render(Shell, props({ initialCollapsed: true, orgLogo: undefined }));

		expect(head(root)?.querySelector('.ds-shell-mark')?.textContent).toBe('Greenfield Food Bank');
		expect(head(root)?.querySelector('img')).toBeNull();
		expect(head(root)?.lastElementChild).toBe(toggle(root));
	});

	it('controls the sidebar and says it would collapse it while it is open', () => {
		localStorage.clear();
		const root = render(Shell, props());

		expect(toggle(root).getAttribute('aria-label')).toBe('Collapse sidebar');
		expect(toggle(root).getAttribute('aria-expanded')).toBe('true');
		expect(toggle(root).getAttribute('aria-controls')).toBe(sidebar(root).id);
		expect(root.querySelector('.ds-shell')?.hasAttribute('data-collapsed')).toBe(false);
	});

	describe('and its cookie', () => {
		beforeEach(() => localStorage.clear());
		const setCookie = (value: string) => {
			// biome-ignore lint/suspicious/noDocumentCookie: the shell writes it this way, so the spec does.
			document.cookie = value;
		};
		afterEach(() => {
			setCookie(`${RAIL_COOKIE}=; Path=/; Max-Age=0`);
			localStorage.clear();
		});
		const kept = () => parseRail(document.cookie);
		const cookieSet = () => document.cookie.includes(`${RAIL_COOKIE}=`);

		it('makes the rail, flips its words and keeps the choice in the cookie and under bg-operator-rail', () => {
			const root = render(Shell, props());

			act(() => toggle(root).click());

			expect(root.querySelector('.ds-shell')?.hasAttribute('data-collapsed')).toBe(true);
			expect(toggle(root).getAttribute('aria-label')).toBe('Expand sidebar');
			expect(toggle(root).getAttribute('aria-expanded')).toBe('false');
			expect(kept()).toBe(true);
			expect(localStorage.getItem('bg-operator-rail')).toBe('collapsed');

			act(() => toggle(root).click());

			expect(root.querySelector('.ds-shell')?.hasAttribute('data-collapsed')).toBe(false);
			expect(cookieSet()).toBe(true);
			expect(kept()).toBe(false);
			expect(localStorage.getItem('bg-operator-rail')).toBe('expanded');
		});

		it('mounts the way it was told and is not flipped by a choice kept only in storage', () => {
			localStorage.setItem('bg-operator-rail', 'collapsed');
			const root = render(Shell, props());

			expect(root.querySelector('.ds-shell')?.hasAttribute('data-collapsed')).toBe(false);
			expect(toggle(root).getAttribute('aria-label')).toBe('Collapse sidebar');
			// the stored choice becomes the cookie, so the next page's server draws it
			expect(kept()).toBe(true);
		});

		it('leaves a cookie already there alone on mount', () => {
			setCookie(railCookie(false));
			localStorage.setItem('bg-operator-rail', 'collapsed');
			const root = render(Shell, props());

			expect(root.querySelector('.ds-shell')?.hasAttribute('data-collapsed')).toBe(false);
			expect(cookieSet()).toBe(true);
			expect(kept()).toBe(false);
		});
	});

	it('is the rail on the server’s first paint when the cookie said so', () => {
		const drawn = document.createElement('div');
		drawn.innerHTML = renderToString(<Shell {...props({ initialCollapsed: true })} />);

		expect(drawn.querySelector('.ds-shell')?.hasAttribute('data-collapsed')).toBe(true);
		expect(toggle(drawn).getAttribute('aria-label')).toBe('Expand sidebar');
		expect(toggle(drawn).getAttribute('aria-expanded')).toBe('false');
	});
});

describe('the rail’s tooltip', () => {
	const toggle = (root: HTMLElement) => button(root, '.ds-shell-toggle');
	/** the shell's one tip, and what a sighted reader sees in it: its text, or nothing. */
	const tip = (root: HTMLElement) => {
		const tips = [...root.querySelectorAll<HTMLElement>('.ds-shell-tip')];
		const only = tips[0];
		if (only === undefined || tips.length > 1)
			throw new Error(`the shell drew ${tips.length} tips`);
		return only.hidden ? null : only.textContent;
	};
	const hover = (target: Element) =>
		act(() => {
			target.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
		});
	const leave = (target: Element) =>
		act(() => {
			target.dispatchEvent(
				new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body })
			);
		});
	const pressEscape = () =>
		act(() => {
			document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		});
	const rail = () => render(Shell, props({ initialCollapsed: true }));

	it('names a row hovered on the rail', () => {
		const root = rail();
		const donations = row(sidebar(root), 'Donations');
		if (donations === undefined) throw new Error('the sidebar drew no Donations row');

		hover(donations);

		expect(tip(root)).toBe('Donations');
	});

	it('names a row with a count by its label alone, and dots that row only', () => {
		const badge = { count: 2, label: '2 waiting for approval' };
		const root = render(
			Shell,
			props({
				initialCollapsed: true,
				groups: [
					{
						destinations: [
							{ href: '/admin/campaigns', label: 'Campaigns', mark: 'megaphone', badge },
							{ href: '/admin/donations', label: 'Donations', mark: 'circle-dollar-sign' }
						]
					}
				]
			})
		);
		const dotted = [...sidebar(root).querySelectorAll('.ds-nav-link:has(.ds-nav-dot)')];
		expect(dotted.map((link) => link.getAttribute('href'))).toEqual(['/admin/campaigns']);
		if (dotted[0]) hover(dotted[0]);
		expect(tip(root)).toBe('Campaigns');
	});

	it('names the toggle hovered on the rail, in the same tip, and clears as the pointer leaves', () => {
		const root = rail();

		hover(toggle(root));
		expect(tip(root)).toBe('Expand sidebar');

		leave(toggle(root));
		expect(tip(root)).toBeNull();
	});

	it('names the toggle focused on the rail, and clears as focus leaves', () => {
		const root = rail();

		act(() => toggle(root).focus());
		expect(tip(root)).toBe('Expand sidebar');

		act(() => toggle(root).blur());
		expect(tip(root)).toBeNull();
	});

	it('moves from the toggle to a row as focus does', () => {
		const root = rail();
		const donations = row(sidebar(root), 'Donations');
		if (donations === undefined) throw new Error('the sidebar drew no Donations row');

		act(() => toggle(root).focus());
		act(() => donations.focus());

		expect(tip(root)).toBe('Donations');
	});

	it('clears on a press of the toggle, and stays clear when a second press makes the rail again', () => {
		const root = rail();
		hover(toggle(root));

		act(() => toggle(root).click());
		expect(tip(root)).toBeNull();

		act(() => toggle(root).click());
		expect(root.querySelector('.ds-shell')?.hasAttribute('data-collapsed')).toBe(true);
		expect(tip(root)).toBeNull();
	});

	it('clears the toggle’s tip on Escape, focus left where it was', () => {
		const root = rail();
		act(() => toggle(root).focus());

		pressEscape();

		expect(tip(root)).toBeNull();
		expect(document.activeElement).toBe(toggle(root));
	});

	it('shows nothing for the toggle while the sidebar is open', () => {
		const root = render(Shell, props());

		hover(toggle(root));
		expect(tip(root)).toBeNull();

		act(() => toggle(root).focus());
		expect(tip(root)).toBeNull();
	});
});

describe('the phone’s drawer', () => {
	const menu = (root: HTMLElement) => button(root, '.ds-shell-bar button');

	function opened(over: Partial<ShellProps> = {}) {
		const root = render(Shell, props({ current: { label: 'Donations' }, ...over }));
		act(() => menu(root).click());
		return root;
	}

	it('is a closed dialog named Menu, controlled by the menu button', () => {
		const root = render(Shell, props());

		expect(drawer(root).getAttribute('aria-label')).toBe('Menu');
		expect(drawer(root).open).toBe(false);
		expect(menu(root).getAttribute('aria-controls')).toBe(drawer(root).id);
		expect(menu(root).getAttribute('aria-expanded')).toBe('false');
	});

	it('opens modal from the menu button, focus on its close button', () => {
		const shown = vi.spyOn(HTMLDialogElement.prototype, 'showModal');
		const root = opened();

		expect(shown).toHaveBeenCalledOnce();
		expect(drawer(root).open).toBe(true);
		expect(menu(root).getAttribute('aria-expanded')).toBe('true');
		expect(document.activeElement?.getAttribute('aria-label')).toBe('Close menu');
	});

	it('closes on Escape, as the browser closes it, focus back on the menu button', () => {
		const root = opened();

		// Escape on a modal dialog is the browser's: a `cancel`, then the dialog closes.
		act(() => {
			drawer(root).dispatchEvent(new Event('cancel'));
			drawer(root).close();
		});

		expect(drawer(root).open).toBe(false);
		expect(menu(root).getAttribute('aria-expanded')).toBe('false');
		expect(document.activeElement).toBe(menu(root));
	});

	it('closes when a link in it is chosen, focus back on the menu button', () => {
		const root = opened();

		act(() => row(drawer(root), 'Campaigns')?.click());

		expect(drawer(root).open).toBe(false);
		expect(document.activeElement).toBe(menu(root));
	});

	describe('with its account menu open', () => {
		async function press(key: string): Promise<void> {
			await act(async () => {
				document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
			});
		}
		async function accountOpened(over: Partial<ShellProps> = {}) {
			const root = opened(over);
			act(() => button(drawer(root), '.ds-shell-account-btn').focus());
			await press('ArrowDown');
			return root;
		}

		it('offers only Log out without a password link', async () => {
			const root = await accountOpened();
			const labels = [...drawer(root).querySelectorAll('[role="menuitem"]')].map(
				(item) => item.textContent
			);
			expect(labels).toEqual(['Log out']);
		});

		it('follows the password link from the keyboard and closes the drawer', async () => {
			const visits: string[] = [];
			const root = await accountOpened({
				passwordHref: '/admin/members/password',
				link: ({ href, onClick, ...rest }) => (
					<a
						{...rest}
						href={href}
						onClick={(event) => {
							onClick?.(event);
							if (event.defaultPrevented) return;
							event.preventDefault();
							visits.push(href);
						}}
					/>
				)
			});

			expect(drawer(root).querySelector('[data-highlighted]')?.textContent).toBe(
				'Change your password'
			);
			await press('Enter');

			expect(visits).toEqual(['/admin/members/password']);
			expect(drawer(root).open).toBe(false);
			expect(button(drawer(root), '.ds-shell-account-btn').getAttribute('aria-expanded')).toBe(
				'false'
			);
		});
	});

	it('stays open for a link opened in a new tab', () => {
		const root = opened();

		act(() => {
			row(drawer(root), 'Campaigns')?.dispatchEvent(
				new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })
			);
		});

		expect(drawer(root).open).toBe(true);
	});

	it('closes from its close button and from a press on the scrim', () => {
		const root = opened();
		act(() => button(drawer(root), '[aria-label="Close menu"]').click());
		expect(drawer(root).open).toBe(false);

		act(() => menu(root).click());
		act(() => drawer(root).click());
		expect(drawer(root).open).toBe(false);
	});

	it('holds the same rows and the account as the sidebar', () => {
		const root = render(Shell, props());

		const labels = (scope: HTMLElement) =>
			[...scope.querySelectorAll('.ds-nav-link')].map((link) => link.textContent);
		expect(labels(drawer(root))).toEqual(labels(sidebar(root)));
		expect(drawer(root).querySelector('.ds-shell-account-btn')?.textContent).toContain(
			'Amara Lindqvist'
		);
	});
});

describe('the account menu', () => {
	/** a key pressed wherever focus stands. async, because the machine settles on a microtask. */
	async function press(key: string): Promise<void> {
		await act(async () => {
			document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
		});
	}
	const account = (root: HTMLElement) => button(sidebar(root), '.ds-shell-account-btn');
	const panel = (root: HTMLElement) => sidebar(root).querySelector<HTMLElement>('[role="menu"]');

	it('is a menu button carrying the staff name, the organization and their initials', () => {
		const root = render(Shell, props());

		expect(account(root).getAttribute('aria-haspopup')).toBe('menu');
		expect(account(root).getAttribute('aria-expanded')).toBe('false');
		expect(account(root).querySelector('.ds-shell-account-name')?.textContent).toBe(
			'Amara Lindqvist'
		);
		expect(account(root).querySelector('.ds-shell-account-org')?.textContent).toBe(
			'Greenfield Food Bank'
		);
		expect(account(root).querySelector('.ds-avatar')?.textContent).toBe('AL');
		expect(panel(root)?.hidden).toBe(true);
	});

	it('opens on ArrowDown under a header, with the rows in order', async () => {
		const root = render(Shell, props());
		act(() => account(root).focus());

		await press('ArrowDown');

		expect(account(root).getAttribute('aria-expanded')).toBe('true');
		expect(panel(root)?.querySelector('.ds-menu-header-title')?.textContent).toBe(
			'Amara Lindqvist'
		);
		expect(panel(root)?.querySelector('.ds-menu-header-meta')?.textContent).toBe(
			'amara@greenfieldfoodbank.org'
		);
		const rows = [...(panel(root)?.querySelectorAll('[role="menuitem"]') ?? [])];
		expect(rows.map((item) => [item.textContent, item.getAttribute('href')])).toEqual([
			['Log out', null]
		]);
		expect(panel(root)?.querySelector('[data-highlighted]')?.textContent).toBe('Log out');
	});

	it('signs out from the collapsed rail with the keyboard and returns focus', async () => {
		const onSignOut = vi.fn();
		const root = render(
			Shell,
			props({ onSignOut, initialCollapsed: true, passwordHref: '/admin/members/password' })
		);
		act(() => account(root).focus());

		await press('ArrowDown');
		expect(panel(root)?.querySelector('[data-highlighted]')?.textContent).toBe(
			'Change your password'
		);
		await press('End');
		await press('Enter');
		await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

		expect(onSignOut).toHaveBeenCalledOnce();
		expect(account(root).getAttribute('aria-expanded')).toBe('false');
		expect(document.activeElement).toBe(account(root));
	});

	it('closes on Escape with nothing run, focus back on the button', async () => {
		const onSignOut = vi.fn();
		const root = render(Shell, props({ onSignOut }));
		act(() => account(root).focus());
		await press('ArrowDown');

		await press('Escape');

		expect(account(root).getAttribute('aria-expanded')).toBe('false');
		expect(onSignOut).not.toHaveBeenCalled();
		expect(document.activeElement).toBe(account(root));
	});
});

describe('the shell around the page', () => {
	it('starts with a skip link to main, which takes focus', () => {
		const root = render(Shell, props());

		const skip = root.querySelector<HTMLAnchorElement>('.ds-shell > a.ds-site-nav-skip');
		const main = root.querySelector<HTMLElement>('main.ds-shell-main');
		expect(root.querySelector('.ds-shell')?.firstElementChild).toBe(skip);
		expect(skip?.textContent).toBe('Skip to content');
		expect(skip?.getAttribute('href')).toBe(`#${main?.id}`);
		expect(main?.getAttribute('tabindex')).toBe('-1');

		act(() => skip?.click());
		expect(document.activeElement).toBe(main);
	});

	it('gives the phone bar the menu button and the section’s name, and nothing else', () => {
		const root = render(Shell, props({ current: { label: 'Donations' } }));

		const bar = root.querySelector('.ds-shell-bar');
		expect([...(bar?.children ?? [])].map((one) => one.className)).toEqual([
			'ds-btn ds-btn-ghost ds-btn-icon',
			'ds-shell-bar-title'
		]);
		expect(bar?.querySelector('button')?.getAttribute('aria-label')).toBe('Menu');
		expect(bar?.textContent).toBe('Donations');
	});

	it('names the organization in the phone bar where the reader is in no section', () => {
		const root = render(Shell, props());

		expect(root.querySelector('.ds-shell-bar')?.textContent).toBe('Greenfield Food Bank');
	});

	it('draws the route-progress line only while it is told about a navigation', () => {
		const shell = mount(Shell, props());
		expect(shell.root.querySelector('.ds-route-progress')).toBeNull();

		shell.again(props({ navigating: true }));

		const line = shell.root.querySelector('.ds-shell-main > .ds-route-progress');
		expect(line?.getAttribute('role')).toBe('progressbar');
		expect(line?.getAttribute('aria-valuenow')).toBe('5');
	});

	// ../../styles/adm.css sizes the logo by its class (../../styles/org-logo.spec.ts).
	it.each([
		['the sidebar', sidebar],
		['the drawer', drawer]
	])('heads %s with the logo and the organization’s name beside it, no link', (_, within) => {
		const mark = within(render(Shell, props())).querySelector('.ds-shell-mark');

		const logo = mark?.querySelector('img');
		expect(logo?.getAttribute('class')).toBe('adm-logo');
		expect(logo?.getAttribute('alt')).toBe('');
		expect(mark?.textContent).toBe('Greenfield Food Bank');
		expect(mark?.querySelector('a')).toBeNull();
	});

	it('heads both with the name alone where there is no logo', () => {
		const root = render(Shell, props({ orgLogo: undefined }));

		for (const within of [sidebar(root), drawer(root)]) {
			const mark = within.querySelector('.ds-shell-mark');
			expect(mark?.querySelector('img')).toBeNull();
			expect(mark?.textContent).toBe('Greenfield Food Bank');
		}
	});

	it('draws the footer it is handed after the page, each item a child of the line', () => {
		const root = render(
			Shell,
			props({
				footer: (
					<>
						<span>© 2026 Greenfield Food Bank</span>
						<a href="mailto:help@example.org">Contact support</a>
					</>
				)
			})
		);

		const footer = root.querySelector('.ds-shell > .ds-shell-footer');
		expect(footer?.previousElementSibling?.className).toBe('ds-shell-main');
		expect([...(footer?.children ?? [])].map((item) => item.textContent)).toEqual([
			'© 2026 Greenfield Food Bank',
			'Contact support'
		]);
	});

	it('draws no footer where it is handed none', () => {
		expect(render(Shell, props()).querySelector('.ds-shell-footer')).toBeNull();
	});

	// app-shell-css takes the footer's height off the page's own (`--ds-view-h`), and a footer that
	// wraps is taller than the one line it assumes.
	it('tells the sheet the footer’s height as it changes', () => {
		let measured = () => {};
		class Observer {
			constructor(resized: () => void) {
				measured = resized;
			}
			observe() {}
			disconnect() {}
		}
		vi.stubGlobal('ResizeObserver', Observer);
		onTestFinished(() => {
			vi.unstubAllGlobals();
		});
		const root = render(Shell, props({ footer: <span>© 2026 Greenfield Food Bank</span> }));
		const footer = root.querySelector('.ds-shell-footer');
		Object.defineProperty(footer, 'offsetHeight', { value: 96 });

		measured();

		expect(
			root.querySelector<HTMLElement>('.ds-shell')?.style.getPropertyValue('--ds-footer-h')
		).toBe('96px');
	});

	describe.each([
		['open', false],
		['collapsed', true]
	])('with the sidebar %s', (_, initialCollapsed) => {
		it.each([
			['a logo', '/logo.png', 1],
			['no logo', undefined, 0]
		])('draws one mark in the sidebar’s head, with %s', (__, orgLogo, logos) => {
			const root = render(Shell, props({ initialCollapsed, orgLogo }));
			const head = sidebar(root).querySelector('.ds-shell-head');

			expect(head?.querySelectorAll('.ds-shell-mark')).toHaveLength(1);
			expect(head?.querySelectorAll('img.adm-logo')).toHaveLength(logos);
		});

		it('holds the mark and the close button in the drawer’s head, and no toggle', () => {
			const root = render(Shell, props({ initialCollapsed }));
			const head = drawer(root).querySelector('.ds-shell-head');

			expect(head?.querySelectorAll('.ds-shell-mark')).toHaveLength(1);
			expect(head?.querySelectorAll('img.adm-logo')).toHaveLength(1);
			expect(head?.querySelector('.ds-shell-toggle')).toBeNull();
			expect(
				[...(head?.children ?? [])].map(
					(child) => child.getAttribute('aria-label') ?? child.className
				)
			).toEqual(['ds-shell-mark', 'Close menu']);
		});
	});
});

describe('the head’s logo and name', () => {
	it('are text, or a link where the surface names a home', () => {
		const text = render(Shell, props());
		expect(sidebar(text).querySelector('.ds-shell-mark a')).toBeNull();

		const linked = render(Shell, props({ homeHref: '/fundraise/pages' }));
		const home = sidebar(linked).querySelector('.ds-shell-mark a');
		expect([home?.textContent, home?.getAttribute('href')]).toEqual([
			'Greenfield Food Bank',
			'/fundraise/pages'
		]);
	});
});

describe('a visitor’s account', () => {
	const visitor = {
		photo: '/image/maya',
		runs: [[{ label: 'View public site', mark: 'globe', href: '/' }]]
	} as const;
	const header = (root: HTMLElement) =>
		[...sidebar(root).querySelectorAll('.ds-menu-header span')].map((line) => line.textContent);

	it('draws their photo and name with no organization, over their own rows', () => {
		const root = render(Shell, props({ visitor }));

		const account = button(sidebar(root), '.ds-shell-account-btn');
		expect(account.querySelector('img')?.getAttribute('src')).toBe('/image/maya');
		expect(account.querySelector('.ds-shell-account-text')?.textContent).toBe('Amara Lindqvist');
		const rows = [...sidebar(root).querySelectorAll('[role="menuitem"]')];
		expect(rows.map((item) => item.textContent)).toEqual(['View public site']);
	});

	it('names them in the menu only where the rail hides the name beside it', () => {
		expect(header(render(Shell, props({ visitor })))).toEqual(['amara@greenfieldfoodbank.org']);
		expect(header(render(Shell, props({ visitor, initialCollapsed: true })))).toEqual([
			'Amara Lindqvist',
			'amara@greenfieldfoodbank.org'
		]);
	});
});

describe('initials', () => {
	it('are the first letters of the first two words', () => {
		expect(initials('Amara Lindqvist')).toBe('AL');
		expect(initials('  Priya  Nair Rao ')).toBe('PN');
		expect(initials('Madonna')).toBe('M');
	});
});
