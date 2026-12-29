import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { GIFT_FORM_ID, GiftFormLanding } from './donate-form';
import { MAIN_ID, SiteNav, type SiteNavProps } from './site-nav';

// the site nav, mounted: the skip link first, the organisation as the home link, the one Donate
// link on every page but /, the share button where there is something to share, and the folded menu's
// disclosure. whether the bar's links or the menu button show at a width is the registry's sheet's,
// which happy-dom does not lay out.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

const nav = (over: Partial<SiteNavProps> = {}) =>
	mount(
		<>
			<SiteNav name="Greenfield Food Bank" logo={null} current={false} {...over} />
			<main id={MAIN_ID} tabIndex={-1}>
				<a href="/elsewhere">a link in the page</a>
			</main>
		</>
	);

const TAB_STOPS = 'a[href], button:not([disabled])';

describe('the skip link', () => {
	it('is the first tab stop, and lands on the page’s main', () => {
		const root = nav();
		const first = root.querySelector<HTMLAnchorElement>(TAB_STOPS);
		expect(first?.className).toBe('ds-site-nav-skip');
		expect(first?.textContent).toBe('Skip to content');
		const target = root.querySelector(first?.getAttribute('href') ?? '');
		expect(target?.tagName).toBe('MAIN');
		expect(target?.getAttribute('tabindex')).toBe('-1');
	});
});

describe('the links', () => {
	const donateLinks = (root: HTMLElement) =>
		[...root.querySelectorAll<HTMLAnchorElement>('nav a')].filter(
			(a) => a.textContent === 'Donate'
		);

	it('draws no Donate link, no menu button and no nav on /, which is the page itself', () => {
		const root = nav({ current: true });
		expect(donateLinks(root)).toHaveLength(0);
		expect(root.querySelector('nav')).toBeNull();
		expect(root.querySelector('.ds-site-nav-toggle')).toBeNull();
		expect(root.querySelector('.ds-site-nav-menu')).toBeNull();
		expect(root.querySelector('.ds-site-nav-skip')).not.toBeNull();
		expect(root.querySelector('.ds-site-nav-brand')?.getAttribute('href')).toBe('/');
	});

	it('still folds the actions into a menu on / when there are actions', () => {
		const root = nav({ current: true, actions: <button type="button">Sign out</button> });
		expect(donateLinks(root)).toHaveLength(0);
		expect(root.querySelector('.ds-site-nav-toggle')).not.toBeNull();
		expect(root.querySelector('.ds-site-nav-menu :is(a, button)')?.textContent).toBe('Sign out');
	});

	it('keeps Donate in the bar at every width, with no menu, where there are no actions', () => {
		const root = nav();
		expect(donateLinks(root)).toHaveLength(1);
		expect(root.querySelector('header')?.classList.contains('ds-site-nav-solo')).toBe(true);
		expect(root.querySelector('.ds-site-nav-toggle')).toBeNull();
	});

	it('folds Donate into the menu beside the actions where there are any', () => {
		const root = nav({ actions: <button type="button">Sign out</button> });
		expect(donateLinks(root)).toHaveLength(2);
		expect(root.querySelector('header')?.classList.contains('ds-site-nav-solo')).toBe(false);
		const lists = [...root.querySelectorAll('nav')];
		expect(lists.map((list) => list.getAttribute('aria-label'))).toEqual(['Main', 'Main']);
	});

	it('leads both Donate links to / on a page with no form of its own', () => {
		const root = nav({ actions: <button type="button">Sign out</button> });
		expect(donateLinks(root).map((a) => a.getAttribute('href'))).toEqual(['/', '/']);
	});

	it('moves to the form’s landing on a press, and leaves the address alone', () => {
		const root = nav({ ownForm: true });
		mount(<GiftFormLanding />);
		const landing = document.getElementById(GIFT_FORM_ID);
		const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView');
		const press = new MouseEvent('click', { bubbles: true, cancelable: true });
		act(() => void donateLinks(root)[0]?.dispatchEvent(press));
		expect(document.activeElement).toBe(landing);
		expect(scrolled.mock.contexts).toEqual([landing]);
		expect(press.defaultPrevented).toBe(true);
	});

	it('leaves a press that opens a new tab to the browser', () => {
		const root = nav({ ownForm: true });
		mount(<GiftFormLanding />);
		const press = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
		let followed = false;
		root.addEventListener('click', (event) => {
			followed = !event.defaultPrevented;
			event.preventDefault();
		});
		act(() => void donateLinks(root)[0]?.dispatchEvent(press));
		expect(followed).toBe(true);
	});

	it('draws the organisation as the home link, its logo beside the name saying nothing', () => {
		const root = nav({ logo: { imageId: 'logo-1', width: 400, height: 400 } });
		const brand = root.querySelector<HTMLAnchorElement>('.ds-site-nav-brand');
		expect(brand?.getAttribute('href')).toBe('/');
		expect(brand?.textContent).toBe('Greenfield Food Bank');
		expect(brand?.querySelector('img')?.getAttribute('alt')).toBe('');
	});

	it('draws the name in its own box, carrying it whole in its title, so ./page.css can cut a long one', () => {
		const long = 'Greater Philadelphia Community Food Bank';
		const root = nav({ name: long, logo: { imageId: 'logo-1', width: 400, height: 400 } });
		const name = root.querySelector('.ds-site-nav-brand > .page-site-name');
		expect(name?.textContent).toBe(long);
		expect(name?.getAttribute('title')).toBe(long);
	});

	it('lets a wordmark stand in for the name, carrying it as its alt', () => {
		const root = nav({ logo: { imageId: 'logo-1', width: 800, height: 200 } });
		const brand = root.querySelector('.ds-site-nav-brand');
		expect(brand?.textContent).toBe('');
		expect(brand?.querySelector('img')?.getAttribute('alt')).toBe('Greenfield Food Bank');
	});

	it('draws no home link where the organisation has no name', () => {
		expect(nav({ name: null }).querySelector('.ds-site-nav-brand')).toBeNull();
	});
});

describe('the share button', () => {
	const share: SiteNavProps['share'] = {
		sharing: { message: 'Winter coats', url: 'https://give.example.org/coats' },
		subject: 'campaign'
	};
	const button = (root: HTMLElement) =>
		root.querySelector<HTMLButtonElement>('button[aria-label="Share"]');

	it('is the bar’s last stop, after Donate', () => {
		const stops = [...nav({ share }).querySelectorAll('.ds-site-nav-bar :is(a[href], button)')];
		expect(stops.map((stop) => stop.getAttribute('aria-label') ?? stop.textContent)).toEqual([
			'Greenfield Food Bank',
			'Donate',
			'Share'
		]);
	});

	it('is drawn only where there is something to share', () => {
		expect(button(nav())).toBeNull();
		expect(nav({ share }).querySelector('.page-site-sep')).toBeNull();
	});
});

describe('the account slot', () => {
	const share: SiteNavProps['share'] = {
		sharing: { message: 'Winter coats', url: 'https://give.example.org/coats' },
		subject: 'campaign'
	};

	it('draws Sign in linked to /fundraise/sign-in when signed out', () => {
		const root = nav({ account: null });
		const link = root.querySelector<HTMLAnchorElement>('a.page-site-signin');
		expect(link?.textContent).toBe('Sign in');
		expect(link?.getAttribute('href')).toBe('/fundraise/sign-in');
		expect(root.querySelector('.ds-site-nav-toggle')).toBeNull();
		expect(root.querySelector('.page-site-sep')).toBeNull();
	});

	it('separates Share from Sign in with a decorative hairline while keeping tab order', () => {
		const root = nav({ share, account: null });
		const shareBtn = root.querySelector('button[aria-label="Share"]');
		const sep = root.querySelector('.page-site-sep');
		const signIn = root.querySelector('a.page-site-signin');
		expect(sep?.getAttribute('aria-hidden')).toBe('true');
		expect(
			Boolean(
				shareBtn && sep && shareBtn.compareDocumentPosition(sep) & Node.DOCUMENT_POSITION_FOLLOWING
			)
		).toBe(true);
		expect(
			Boolean(
				sep && signIn && sep.compareDocumentPosition(signIn) & Node.DOCUMENT_POSITION_FOLLOWING
			)
		).toBe(true);
		const stops = [...root.querySelectorAll('.ds-site-nav-bar :is(a[href], button)')];
		expect(stops.map((stop) => stop.getAttribute('aria-label') ?? stop.textContent)).toEqual([
			'Greenfield Food Bank',
			'Donate',
			'Share',
			'Sign in'
		]);
	});

	it('draws the signed-in avatar linked to the dashboard after Share and separator, with no name', () => {
		const root = nav({
			share,
			account: { initials: 'MR', photoId: 'img-1', href: '/fundraise/gifts' }
		});
		const sep = root.querySelector('.page-site-sep');
		const link = root.querySelector<HTMLAnchorElement>('a.ds-avatar');
		expect(sep?.getAttribute('aria-hidden')).toBe('true');
		expect(
			Boolean(sep && link && sep.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING)
		).toBe(true);
		const stops = [...root.querySelectorAll('.ds-site-nav-bar :is(a[href], button)')];
		expect(stops.map((stop) => stop.getAttribute('aria-label') ?? stop.textContent)).toEqual([
			'Greenfield Food Bank',
			'Donate',
			'Share',
			'Your dashboard'
		]);
		expect(link?.getAttribute('href')).toBe('/fundraise/gifts');
		expect(link?.querySelector('img')?.getAttribute('alt')).toBe('');
		expect(link?.querySelector('img')?.getAttribute('src')).toBe('/image/img-1');
	});
});

describe('the folded menu', () => {
	const folded = () => nav({ actions: <button type="button">Sign out</button> });
	const parts = (root: HTMLElement) => {
		const button = root.querySelector<HTMLButtonElement>('.ds-site-nav-toggle');
		const panel = root.ownerDocument.getElementById(button?.getAttribute('aria-controls') ?? '');
		return { button, panel };
	};

	it('opens and closes on the button, which says so', () => {
		const { button, panel } = parts(folded());
		expect(button?.getAttribute('aria-label')).toBe('Menu');
		expect(button?.getAttribute('aria-expanded')).toBe('false');
		expect(panel?.hidden).toBe(true);
		act(() => button?.click());
		expect(button?.getAttribute('aria-expanded')).toBe('true');
		expect(panel?.hidden).toBe(false);
		act(() => button?.click());
		expect(panel?.hidden).toBe(true);
	});

	it('closes on Escape in the panel and hands focus back to the button', () => {
		const { button, panel } = parts(folded());
		act(() => button?.click());
		const row = panel?.querySelector('a');
		act(() => row?.focus());
		act(() => {
			row?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		});
		expect(panel?.hidden).toBe(true);
		expect(document.activeElement).toBe(button);
	});

	it('closes on a pointer down outside it and the button', () => {
		const root = folded();
		const { button, panel } = parts(root);
		act(() => button?.click());
		act(() => {
			root.querySelector('main')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		});
		expect(panel?.hidden).toBe(true);
	});

	it('closes when focus leaves it for the page', () => {
		const root = folded();
		const { button, panel } = parts(root);
		act(() => button?.click());
		act(() => panel?.querySelector('a')?.focus());
		act(() => root.querySelector<HTMLAnchorElement>('main a')?.focus());
		expect(panel?.hidden).toBe(true);
	});

	it('repeats the bar’s actions under its row, and closes on a press on one', () => {
		const root = nav({ actions: <button type="button">Sign out</button> });
		const { button, panel } = parts(root);
		expect(root.querySelector('.ds-site-nav-end > .ds-site-nav-actions')?.textContent).toBe(
			'Sign out'
		);
		act(() => button?.click());
		const action = panel?.querySelector<HTMLButtonElement>('.ds-site-nav-menu-actions button');
		act(() => action?.click());
		expect(panel?.hidden).toBe(true);
	});

	it('closes on a press on its row', () => {
		const { button, panel } = parts(folded());
		act(() => button?.click());
		const row = panel?.querySelector('a');
		row?.addEventListener('click', (event) => event.preventDefault());
		act(() => row?.click());
		expect(panel?.hidden).toBe(true);
	});
});
