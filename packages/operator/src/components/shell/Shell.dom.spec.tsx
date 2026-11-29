import { act } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RAIL_COOKIE, parseRail, railCookie } from '../../rail-preference';
import { mount, render } from '../render.testing';
import { Shell, type ShellProps, initials } from './Shell.jsx';

// the operator shell on app-shell-css: which row says it is the page, the Settings parent opening
// from the route, the rail toggle and its stored choice, the phone's drawer, and the account menu
// from the keyboard. the classes and attributes asserted are the registry's contract, read as what
// a reader meets.

const groups: ShellProps['groups'] = [
	{ destinations: [{ href: '/admin', label: 'Dashboard', mark: 'layout-dashboard' }] },
	{
		destinations: [
			{ href: '/admin/campaigns', label: 'Campaigns', mark: 'megaphone' },
			{ href: '/admin/donations', label: 'Gifts', mark: 'hand-heart' }
		]
	},
	{
		destinations: [
			{ href: '/admin/members', label: 'Members', mark: 'shield-check' },
			{
				href: '/admin/settings',
				label: 'Settings',
				mark: 'settings',
				children: [
					{
						href: '/admin/settings/organisation',
						label: 'Organisation details',
						mark: 'building-2'
					},
					{ href: '/admin/settings/notifications', label: 'Notifications', mark: 'bell' },
					{ href: '/admin/settings/mail', label: 'Mail', mark: 'mail' }
				]
			}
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
	home: { href: '/admin', label: 'Dashboard' },
	groups,
	staff: { name: 'Amara Lindqvist', email: 'amara@greenfieldfoodbank.org' },
	onSignOut: () => {},
	children: <h1>Gifts</h1>,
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
	it('mark the page’s own row with aria-current="page" and no other', () => {
		const root = render(Shell, props({ current: { label: 'Gifts', kind: 'page' } }));

		const marked = [...sidebar(root).querySelectorAll('[aria-current]')];
		expect(marked.map((link) => [link.textContent, link.getAttribute('aria-current')])).toEqual([
			['Gifts', 'page']
		]);
	});

	it('mark a screen under a row with aria-current="true", never as the page', () => {
		const root = render(Shell, props({ current: { label: 'Gifts', kind: 'section' } }));

		expect(row(sidebar(root), 'Gifts')?.getAttribute('aria-current')).toBe('true');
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

describe('the Settings parent', () => {
	const parent = (root: HTMLElement) => {
		const found = sidebar(root).querySelector<HTMLAnchorElement>('.ds-nav-parent');
		if (found === null) throw new Error('the shell drew no parent row');
		return found;
	};

	it('is collapsed on a route outside Settings, and links to its first section', () => {
		const root = render(Shell, props({ current: { label: 'Gifts', kind: 'page' } }));

		expect(parent(root).getAttribute('aria-expanded')).toBe('false');
		expect(parent(root).getAttribute('href')).toBe('/admin/settings/organisation');
		expect(parent(root).hasAttribute('aria-current')).toBe(false);
	});

	it('is expanded on a Settings route, controls its named list, and marks the section', () => {
		const root = render(
			Shell,
			props({
				current: { label: 'Settings', kind: 'section', child: '/admin/settings/notifications' }
			})
		);

		expect(parent(root).getAttribute('aria-expanded')).toBe('true');
		const list = root.querySelector(
			`#${CSS.escape(parent(root).getAttribute('aria-controls') ?? '')}`
		);
		expect(list?.className).toBe('ds-nav-sub');
		expect(list?.getAttribute('aria-label')).toBe('Settings sections');
		const marked = [...(list?.querySelectorAll('[aria-current]') ?? [])];
		expect(marked.map((link) => [link.textContent, link.getAttribute('aria-current')])).toEqual([
			['Notifications', 'page']
		]);
		expect(parent(root).hasAttribute('aria-current')).toBe(false);
	});

	it('follows the route as it changes, with no press of its own', () => {
		const shell = mount(Shell, props({ current: { label: 'Gifts', kind: 'page' } }));
		expect(parent(shell.root).getAttribute('aria-expanded')).toBe('false');

		shell.again(
			props({
				current: { label: 'Settings', kind: 'section', child: '/admin/settings/organisation' }
			})
		);

		expect(parent(shell.root).getAttribute('aria-expanded')).toBe('true');
	});

	it('draws the rail’s link and its flyout in the sidebar, the link current while a section is', () => {
		const root = render(
			Shell,
			props({ current: { label: 'Settings', kind: 'section', child: '/admin/settings/mail' } })
		);

		const railLink = sidebar(root).querySelector('.ds-shell-rail-parent');
		expect(railLink?.getAttribute('aria-current')).toBe('true');
		expect(railLink?.getAttribute('aria-expanded')).toBe('false');
		expect(railLink?.hasAttribute('aria-haspopup')).toBe(false);
		const flyout = root.querySelector(
			`#${CSS.escape(railLink?.getAttribute('aria-controls') ?? '')}`
		);
		expect(flyout?.tagName).toBe('NAV');
		expect(flyout?.getAttribute('aria-label')).toBe('Settings sections');
		expect(row(flyout as HTMLElement, 'Mail')?.getAttribute('aria-current')).toBe('page');
	});

	it('leaves the rail’s parts out of the drawer, which never becomes a rail', () => {
		const root = render(Shell, props());

		expect(drawer(root).querySelector('.ds-shell-rail-parent, .ds-shell-flyout')).toBeNull();
	});
});

describe('the rail toggle', () => {
	// scoped to the sidebar, so a second toggle drawn in the drawer can't stand in for it.
	const toggle = (root: HTMLElement) => button(sidebar(root), '.ds-shell-toggle');
	const head = (root: HTMLElement) => sidebar(root).querySelector('.ds-shell-head');

	it('stands at the end of the sidebar’s head, after the mark, and not in the bar', () => {
		const root = render(Shell, props());

		expect(head(root)?.querySelector('.ds-shell-toggle')).toBe(toggle(root));
		expect(head(root)?.lastElementChild).toBe(toggle(root));
		expect(toggle(root).previousElementSibling?.className).toBe('ds-shell-mark');
		expect(root.querySelector('.ds-topbar .ds-shell-toggle')).toBeNull();
		expect(root.querySelector('.ds-topbar .ds-shell-menu')).not.toBeNull();
	});

	// the registry's CSS hides the head's mark on the rail and draws no second copy of it; happy-dom
	// applies no stylesheet, so this holds the order the CSS relies on: the mark first, the toggle last.
	it('keeps the mark first and the toggle last in the sidebar’s head as the rail', () => {
		const root = render(Shell, props({ initialCollapsed: true }));

		expect(root.querySelector('.ds-shell')?.hasAttribute('data-collapsed')).toBe(true);
		expect(head(root)?.firstElementChild?.className).toBe('ds-shell-mark');
		expect(head(root)?.lastElementChild).toBe(toggle(root));
		expect(root.querySelector('.ds-topbar .ds-shell-toggle')).toBeNull();
		expect(toggle(root).getAttribute('aria-label')).toBe('Expand sidebar');
		expect(toggle(root).getAttribute('aria-expanded')).toBe('false');
	});

	it('keeps the organisation’s name as the head’s mark on the rail when there is no logo, the toggle still last', () => {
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
		const gifts = row(sidebar(root), 'Gifts');
		if (gifts === undefined) throw new Error('the sidebar drew no Gifts row');

		hover(gifts);

		expect(tip(root)).toBe('Gifts');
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
		const gifts = row(sidebar(root), 'Gifts');
		if (gifts === undefined) throw new Error('the sidebar drew no Gifts row');

		act(() => toggle(root).focus());
		act(() => gifts.focus());

		expect(tip(root)).toBe('Gifts');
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
	const menu = (root: HTMLElement) => button(root, '.ds-shell-menu');

	function opened() {
		const root = render(Shell, props({ current: { label: 'Gifts', kind: 'page' } }));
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
		async function accountOpened() {
			const root = opened();
			act(() => button(drawer(root), '.ds-shell-account-btn').focus());
			await press('ArrowDown');
			return root;
		}

		it('offers no donation page row, only Sign out', async () => {
			const root = await accountOpened();
			expect(drawer(root).querySelector('[data-highlighted]')?.textContent).toBe('Sign out');
			const labels = [...drawer(root).querySelectorAll('[role="menuitem"]')].map(
				(item) => item.textContent
			);
			expect(labels).toEqual(['Sign out']);
			expect(drawer(root).querySelector('a[role="menuitem"], [role="menuitem"] a')).toBeNull();
			expect(labels.join(' ')).not.toMatch(/donation page/i);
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
			[...scope.querySelectorAll('.ds-nav-link:not(.ds-shell-rail-parent)')]
				.filter((link) => link.closest('.ds-shell-flyout') === null)
				.map((link) => link.textContent);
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

	it('is a menu button carrying the staff name, the organisation and their initials', () => {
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
			['Sign out', null]
		]);
		expect(panel(root)?.querySelector('[data-highlighted]')?.textContent).toBe('Sign out');
	});

	it('signs out from the keyboard and hands focus back to the button', async () => {
		const onSignOut = vi.fn();
		const root = render(Shell, props({ onSignOut }));
		act(() => account(root).focus());

		await press('ArrowDown');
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

	it('names the organisation in the top bar, which offers no donation page link', () => {
		const root = render(Shell, props());

		expect(root.querySelector('.ds-topbar-title')?.textContent).toBe('Greenfield Food Bank');
		// the title and the menu button are all it holds: no link, no menu row, no other control.
		expect(
			root.querySelector(
				'.ds-topbar a, .ds-topbar [role="menuitem"], .ds-topbar button:not(.ds-shell-menu)'
			)
		).toBeNull();
		expect(root.querySelector('.ds-topbar')?.textContent).not.toMatch(/donation page/i);
	});

	it('draws no trail of its own in the top bar, which the page header owns', () => {
		// page-header-css's usage note: when the page header shows the trail, the top bar shows only
		// its title, or a nested page has two Breadcrumb navs and two back controls on a phone.
		const root = render(Shell, props());

		expect(root.querySelector('.ds-topbar .ds-crumbs, .ds-topbar .ds-topbar-narrow')).toBeNull();
	});

	it('draws the route-progress line only while it is told about a navigation', () => {
		const shell = mount(Shell, props());
		expect(shell.root.querySelector('.ds-route-progress')).toBeNull();

		shell.again(props({ navigating: true }));

		const line = shell.root.querySelector('.ds-topbar > .ds-route-progress');
		expect(line?.getAttribute('role')).toBe('progressbar');
		expect(line?.getAttribute('aria-valuenow')).toBe('5');
	});

	it('names the mark by where it goes, or the organisation in words where there is no logo', () => {
		const withLogo = render(Shell, props());
		expect(sidebar(withLogo).querySelector('.ds-shell-mark a')?.getAttribute('aria-label')).toBe(
			'Dashboard'
		);

		const without = render(Shell, props({ orgLogo: undefined }));
		const anchor = sidebar(without).querySelector('.ds-shell-mark a');
		expect(anchor?.textContent).toBe('Greenfield Food Bank');
		expect(anchor?.hasAttribute('aria-label')).toBe(false);
	});

	// base.css's `img { height: auto }` would draw the logo at its file's own height; the hook is
	// what ../../styles/adm.css sizes it by (../../styles/org-logo.spec.ts). the registry's CSS hides
	// the head's mark on the rail and draws no second copy of it.
	it('draws the logo alone in the heads, the organisation in words where there is none', () => {
		const withLogo = render(Shell, props());
		expect(sidebar(withLogo).querySelector('.ds-shell-mark a')?.textContent).toBe('');
		expect(drawer(withLogo).querySelector('.ds-shell-mark a')?.textContent).toBe('');
		expect(sidebar(withLogo).querySelector('.ds-shell-mark-rail')).toBeNull();

		const without = render(Shell, props({ orgLogo: undefined }));
		const head = sidebar(without).querySelector('.ds-shell-mark a');
		expect(head?.textContent).toBe('Greenfield Food Bank');
		expect(drawer(without).querySelector('.ds-shell-mark a')?.textContent).toBe(
			'Greenfield Food Bank'
		);
	});

	it.each([
		['the home page', { href: '/', label: 'Open home page' }],
		['the dashboard', { href: '/admin', label: 'Dashboard' }]
	])(
		'opens %s from the sidebar and drawer heads as a document load, for a logo and for a name',
		(_, home) => {
			for (const orgLogo of ['/logo.png', undefined]) {
				const root = render(Shell, props({ orgLogo, home }));
				for (const selector of ['.ds-shell-mark > a', '.ds-shell-drawer .ds-shell-mark > a']) {
					const link = root.querySelector(selector);
					expect(link?.getAttribute('href')).toBe(home.href);
					// a logo draws no words, so the anchor is named by where it goes; a name needs no label.
					expect(link?.getAttribute('aria-label')).toBe(orgLogo ? home.label : null);
				}
				expect(sidebar(root).querySelector('.ds-shell-mark-rail')).toBeNull();
			}
		}
	);

	it('opens the head as a document load, not through the router link it is given', () => {
		const root = render(Shell, props({ link: (own) => <a data-router-link {...own} /> }));
		for (const link of [
			sidebar(root).querySelector('.ds-shell-mark > a'),
			drawer(root).querySelector('.ds-shell-mark > a')
		]) {
			expect(link).not.toBeNull();
			expect(link?.hasAttribute('data-router-link')).toBe(false);
		}
	});

	it.each([
		[
			'the sidebar head',
			(root: HTMLElement) => sidebar(root).querySelector('.ds-shell-mark img'),
			'adm-logo'
		],
		[
			'the drawer head',
			(root: HTMLElement) => drawer(root).querySelector('.ds-shell-mark img'),
			'adm-logo'
		]
	])('draws the logo in %s on its size hook', (_, logo, hook) => {
		expect(logo(render(Shell, props()))?.getAttribute('class')).toBe(hook);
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

describe('initials', () => {
	it('are the first letters of the first two words', () => {
		expect(initials('Amara Lindqvist')).toBe('AL');
		expect(initials('  Priya  Nair Rao ')).toBe('PN');
		expect(initials('Madonna')).toBe('M');
	});
});
