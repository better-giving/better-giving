import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '../render.testing';
import { PageHeading, type PageHeadingProps } from './PageHeading.jsx';

// a page's header in page-header-css's two shapes: a page with a sidebar entry has a hidden h1 and
// at most a row of actions; a nested page's h1 is the last item of its trail, with the status on
// its first line. More is drawn only where it has rows: a page's own at every width, and its
// secondary actions under 40rem.

/** a window `width < 40rem` answers for, or not. */
function windowNarrow(narrow: boolean) {
	vi.stubGlobal(
		'matchMedia',
		(query: string) =>
			({
				matches: query === '(width < 40rem)' ? narrow : false,
				media: query,
				addEventListener: () => {},
				removeEventListener: () => {}
			}) as unknown as MediaQueryList
	);
}

const secondary: PageHeadingProps['secondary'] = [
	{ label: 'Export', href: '/admin/donations/export', internal: true },
	{ label: 'Public messages', href: '/admin/donations/messages', internal: true }
];
const primary = (
	<a className="ds-btn ds-btn-primary" href="/admin/donations/new">
		Add donation
	</a>
);
const more = (root: HTMLElement) =>
	root.querySelector<HTMLButtonElement>('button[aria-label="More actions"]');
const giftCrumbs = [
	{ href: '/admin/donations', label: 'Gifts' },
	{ href: '/admin/donations/1', label: 'Maya Reyes' }
];

describe('a page with a sidebar entry', () => {
	it('names the page without including the status or description when there are no actions', () => {
		windowNarrow(false);
		const root = render(PageHeading, {
			title: 'Dashboard',
			status: <span className="ds-badge ds-badge-success">Live</span>,
			description: 'Giving this month, and the year behind it.'
		});

		expect(root.querySelector('h1')?.textContent).toBe('Dashboard');
		expect(root.textContent).toBe('Dashboard');
	});

	it('names the page and offers its actions without a breadcrumb', () => {
		windowNarrow(false);
		const root = render(PageHeading, { title: 'Gifts', primary, secondary });

		expect(root.querySelector('h1')?.textContent).toBe('Gifts');
		expect(root.querySelector('nav, [aria-current]')).toBeNull();
		expect([...root.querySelectorAll('a')].map((link) => link.textContent)).toEqual([
			'Export',
			'Public messages',
			'Add donation'
		]);
	});

	it('is what a single crumb draws, which names no page above', () => {
		windowNarrow(false);
		const root = render(PageHeading, {
			title: 'Mail',
			crumbs: [{ href: '/admin/settings/mail', label: 'Mail' }]
		});

		expect(root.querySelector('nav')).toBeNull();
		expect(root.querySelector('h1')?.textContent).toBe('Mail');
	});

	it('takes focus from script and is no Tab stop', () => {
		windowNarrow(false);
		const root = render(PageHeading, { title: 'Campaigns' });

		const title = root.querySelector('h1');
		expect(title?.getAttribute('tabindex')).toBe('-1');
		act(() => title?.focus());
		expect(document.activeElement).toBe(title);
	});
});

describe('a nested page', () => {
	it('names the current page in the last breadcrumb and gives its status separately', () => {
		windowNarrow(false);
		const root = render(PageHeading, {
			title: 'Maya Reyes, $250.00',
			status: <span className="ds-badge ds-badge-success">Completed</span>,
			description: 'Card payment',
			crumbs: giftCrumbs
		});

		const trail = root.querySelector('nav');
		expect(trail?.getAttribute('aria-label')).toBe('Breadcrumb');
		const items = [...(trail?.querySelectorAll('ol > li') ?? [])];
		expect(items.length).toBe(2);

		const title = items[1]?.querySelector('h1');
		expect(title?.getAttribute('aria-current')).toBe('page');
		expect(title?.textContent).toBe('Maya Reyes, $250.00');
		expect(items[1]?.textContent).toContain('Completed');
		expect(root.querySelector('p')?.textContent).toBe('Card payment');
		expect(root.querySelectorAll('h1, [aria-current]').length).toBe(1);
	});

	it('links each parent in order and leaves the current page unlinked', () => {
		windowNarrow(false);
		const root = render(PageHeading, {
			title: 'Maya Reyes, $250.00',
			crumbs: [
				{ href: '/admin', label: 'Dashboard' },
				{ href: '/admin/donations', label: 'Gifts' },
				{ href: '/admin/donations/1', label: 'Maya Reyes' }
			]
		});

		const parents = [...root.querySelectorAll('nav a')];
		expect(parents.map((link) => link.getAttribute('href'))).toEqual([
			'/admin',
			'/admin/donations'
		]);
		expect(root.querySelector('a[href="/admin/donations/1"]')).toBeNull();
	});

	it('takes focus from script and is no Tab stop', () => {
		windowNarrow(false);
		const root = render(PageHeading, { title: 'Maya Reyes, $250.00', crumbs: giftCrumbs });

		const title = root.querySelector('h1');
		expect(title?.getAttribute('tabindex')).toBe('-1');
		act(() => title?.focus());
		expect(document.activeElement).toBe(title);
	});

	it('keeps the parent link with or without page actions', () => {
		windowNarrow(false);
		const page = { title: 'Maya Reyes, $250.00', crumbs: giftCrumbs };
		const links = (root: HTMLElement) =>
			[...root.querySelectorAll('a')].map((link) => link.getAttribute('href'));

		expect(links(render(PageHeading, { ...page, primary, secondary }))).toEqual([
			'/admin/donations',
			'/admin/donations/export',
			'/admin/donations/messages',
			'/admin/donations/new'
		]);
		expect(links(render(PageHeading, page))).toEqual(['/admin/donations']);
	});

	it('keeps the full title in the heading and the status separate on a narrow screen', () => {
		const longTitle =
			'Margaret Okonkwo-Fitzgerald, $1,250.00 monthly toward the Riverside Shelter winter appeal';

		windowNarrow(true);
		const root = render(PageHeading, {
			title: longTitle,
			status: <span className="ds-badge ds-badge-warning">Pending</span>,
			crumbs: [
				{ href: '/admin/donations', label: 'Gifts' },
				{ href: '/admin/donations/2', label: 'Margaret Okonkwo-Fitzgerald' }
			]
		});

		const current = root.querySelector('nav li:last-child');
		expect(current?.querySelector('h1')?.textContent).toBe(longTitle);
		expect(current?.textContent).toContain('Pending');
	});
});

/** More's rows once it is opened from the keyboard. */
async function openedRows(root: HTMLElement) {
	const button = more(root);
	if (!button) throw new Error('missing More actions');
	act(() => button.focus());
	expect(button.getAttribute('aria-expanded')).toBe('false');
	await act(async () => {
		button.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
	});
	expect(button.getAttribute('aria-expanded')).toBe('true');
	const menu = root.querySelector('[role="menu"]');
	expect(menu?.id).toBe(button.getAttribute('aria-controls'));
	return [...(menu?.querySelectorAll('[role="menuitem"]') ?? [])].map((row) => [
		row.textContent,
		row.getAttribute('href')
	]);
}

describe('More', () => {
	it.each([false, true])('keeps the export in More with narrow=%s', async (narrow) => {
		windowNarrow(narrow);
		const root = render(PageHeading, {
			title: 'Gifts',
			primary,
			more: [{ label: 'Export CSV', href: '/gifts.csv' }]
		});

		expect(await openedRows(root)).toEqual([['Export CSV', '/gifts.csv']]);
	});

	it('puts the secondary actions over the page’s own rows under 40rem', async () => {
		windowNarrow(true);
		const root = render(PageHeading, {
			title: 'Gifts',
			secondary,
			more: [{ label: 'Export CSV', href: '/gifts.csv' }]
		});

		expect(await openedRows(root)).toEqual([
			['Export', '/admin/donations/export'],
			['Public messages', '/admin/donations/messages'],
			['Export CSV', '/gifts.csv']
		]);
	});

	it('is not drawn on a wide window, where the secondary actions are buttons', () => {
		windowNarrow(false);
		const root = render(PageHeading, { title: 'Gifts', primary, secondary });

		expect(more(root)).toBeNull();
		expect([...root.querySelectorAll('a')].map((link) => link.getAttribute('href'))).toEqual([
			'/admin/donations/export',
			'/admin/donations/messages',
			'/admin/donations/new'
		]);
	});

	it('is drawn under 40rem for a page with secondary actions, holding them', async () => {
		windowNarrow(true);
		const root = render(PageHeading, { title: 'Gifts', primary, secondary });

		const button = more(root);
		expect(button?.getAttribute('aria-haspopup')).toBe('menu');
		const tip = root.querySelector('[role="tooltip"]');
		expect(tip?.id).toBe(button?.getAttribute('data-ds-tip'));
		expect(tip?.textContent).toBe('More actions');
		expect(tip?.getAttribute('aria-hidden')).toBe('true');
		expect(await openedRows(root)).toEqual([
			['Export', '/admin/donations/export'],
			['Public messages', '/admin/donations/messages']
		]);
	});

	it('is not drawn under 40rem for a page with no secondary actions', () => {
		windowNarrow(true);
		const root = render(PageHeading, { title: 'Gifts', primary });

		expect(more(root)).toBeNull();
	});
});
