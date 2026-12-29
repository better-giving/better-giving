import { SOCIAL_PLATFORMS } from '@better-giving/operator/console/org';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished } from 'vitest';
import { SiteFooter, type SiteFooterInfo } from './site-footer';
import { StaffMarkerContext } from './staff-marker-context';

// the site footer, mounted: the legal line once, each way to reach the organisation only where it
// has set one, and the console link at the end of the list only for a browser carrying the
// returning-staff marker.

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

const INFO: SiteFooterInfo = {
	legalName: 'Greenfield Food Bank',
	ein: '84-2917453',
	addressLines: ['410 Alder Street, Suite 2', 'Portland, OR 97214'],
	website: 'https://www.greenfieldfoodbank.org/portland',
	email: 'hello@greenfieldfoodbank.org',
	socialLinks: [
		{ platform: 'instagram', href: 'https://instagram.com/greenfieldfoodbank' },
		{ platform: 'facebook', href: 'https://facebook.com/greenfieldfoodbank' }
	]
};

const footer = (over: Partial<SiteFooterInfo> = {}) =>
	mount(<SiteFooter info={{ ...INFO, ...over }} />).querySelector('footer');

describe('the legal line', () => {
	it('states the legal name, the EIN and the address once, in that order', () => {
		const root = footer();
		const lines = [...(root?.querySelectorAll('p') ?? [])];
		expect(lines.map((p) => p.textContent)).toEqual([
			'Greenfield Food Bank',
			'EIN 84-2917453',
			'410 Alder Street, Suite 2, Portland, OR 97214'
		]);
		expect(lines[0]?.parentElement?.parentElement?.className).toBe('ds-site-footer-compact-row');
		expect(root?.textContent).not.toContain('·');
	});

	it('leaves out what the organisation has not set', () => {
		const text = (over: Partial<SiteFooterInfo>) =>
			[...(footer(over)?.querySelectorAll('p') ?? [])].map((p) => p.textContent);
		expect(text({ ein: null, addressLines: [] })).toEqual(['Greenfield Food Bank']);
		expect(text({ legalName: null })).toEqual([
			'EIN 84-2917453',
			'410 Alder Street, Suite 2, Portland, OR 97214'
		]);
	});
});

it('draws no legal block where the organisation states no legal details', () => {
	const none = footer({ legalName: null, ein: null, addressLines: [] });
	expect(none?.querySelector('.ds-site-footer-compact-row > div')).toBeNull();
	expect(none?.querySelector('nav')).not.toBeNull();
});

describe('the ways to reach the organisation', () => {
	it('links the website by its host, the email, then each social link by its platform’s name', () => {
		const links = [...(footer()?.querySelectorAll('nav[aria-label="Footer"] a') ?? [])];
		expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
			['greenfieldfoodbank.org', 'https://www.greenfieldfoodbank.org/portland'],
			['hello@greenfieldfoodbank.org', 'mailto:hello@greenfieldfoodbank.org'],
			['Instagram', 'https://instagram.com/greenfieldfoodbank'],
			['Facebook', 'https://facebook.com/greenfieldfoodbank']
		]);
	});

	it('opens the website and each social link in a new tab, and says so', () => {
		const away = [...(footer()?.querySelectorAll('a[href^="https:"]') ?? [])];
		expect(
			away.map((a) => [
				a.getAttribute('aria-label'),
				a.getAttribute('target'),
				a.getAttribute('rel')
			])
		).toEqual(
			['greenfieldfoodbank.org', 'Instagram', 'Facebook'].map((name) => [
				`${name}, opens in a new tab`,
				'_blank',
				'noopener noreferrer'
			])
		);
	});

	it('draws a link only where the organisation has one', () => {
		const names = (over: Partial<SiteFooterInfo>) =>
			[...(footer(over)?.querySelectorAll('a') ?? [])].map((a) => a.textContent);
		expect(
			names({
				website: null,
				email: null,
				socialLinks: [{ platform: 'x', href: 'https://x.com/g' }]
			})
		).toEqual(['X']);
		expect(names({ email: null, socialLinks: [] })).toEqual(['greenfieldfoodbank.org']);
	});

	it('draws no list where there are none', () => {
		expect(
			footer({ website: null, email: null, socialLinks: [] })?.querySelector('nav')
		).toBeNull();
	});
});

describe('the console link', () => {
	const NOTHING = {
		legalName: null,
		ein: null,
		addressLines: [],
		website: null,
		email: null,
		socialLinks: []
	};
	const asStaff = (over: Partial<SiteFooterInfo> = {}) =>
		mount(
			<StaffMarkerContext value={true}>
				<SiteFooter info={{ ...INFO, ...over }} />
			</StaffMarkerContext>
		).querySelector('footer');

	it('is not drawn for a donor, who carries no marker', () => {
		const text = footer()?.textContent ?? '';
		expect(text).not.toContain('Console');
		expect(text).not.toContain('Staff');
		expect(footer()?.querySelector('a[href="/admin"]')).toBeNull();
	});

	it('ends the list, a plain link to the dashboard, where the marker is present', () => {
		const links = [...(asStaff()?.querySelectorAll('nav[aria-label="Footer"] li a') ?? [])];
		const last = links.at(-1);
		expect(last?.textContent).toBe('Console');
		expect(last?.getAttribute('href')).toBe('/admin');
		expect(last?.hasAttribute('target')).toBe(false);
		expect(last?.closest('li')?.nextElementSibling).toBeNull();
	});

	it('draws nothing at all with no organisation details and no marker', () => {
		expect(footer(NOTHING)).toBeNull();
	});

	it('is drawn alone where the marker is present and the organisation has set nothing', () => {
		const root = asStaff(NOTHING);
		expect(root?.className).toBe('ds-site-footer-compact');
		expect(root?.querySelector('p')).toBeNull();
		expect([...(root?.querySelectorAll('a') ?? [])].map((a) => a.getAttribute('href'))).toEqual([
			'/admin'
		]);
	});
});

describe('every social platform', () => {
	// literal names, not SOCIAL_PLATFORM_NAMES: a blank or wrong entry there must fail here
	const NAMES = {
		facebook: 'Facebook',
		instagram: 'Instagram',
		youtube: 'YouTube',
		linkedin: 'LinkedIn',
		tiktok: 'TikTok',
		x: 'X',
		discord: 'Discord'
	} as const;

	it('is held to a name here, so a new platform fails until it is added', () => {
		expect([...SOCIAL_PLATFORMS].sort()).toEqual(Object.keys(NAMES).sort());
	});

	it.each(SOCIAL_PLATFORMS)('draws %s by its name', (platform) => {
		const href = `https://example.org/${platform}`;
		const link = footer({
			website: null,
			email: null,
			socialLinks: [{ platform, href }]
		})?.querySelector('a');
		expect(link?.textContent).toBe(NAMES[platform]);
		expect(link?.getAttribute('href')).toBe(href);
	});
});
