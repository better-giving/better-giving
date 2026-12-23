import { giftFaq } from '@better-giving/form/terms';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { defaultCampaign, defaultDonationPage } from '../page/defaults';
import { PageView, type PageViewProps } from './page-view';
import type { DonateProfile } from './profile';

// the Donation page under its profile head, mounted: the layout its content picks — the card, the
// letter or the feature ($lib/page/profile-shape.ts) — and each part on its own condition in each:
// the banner, the logo or its initials, the name and the EIN, About us, the videos, the messages
// from donors, the page's heading over the box, and the site footer. how any of it looks, and where
// ./page.css stands it at 60rem, is the stylesheet's and a person's looking at it.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** a profile with nothing filled in beyond the name: the card's. */
const BARE: DonateProfile = {
	name: 'Maple Street Library Friends',
	taxId: '13-2468101',
	banner: null,
	logo: null,
	mission: null,
	vision: null,
	messages: { messages: [], total: 0, next: null },
	videos: []
};

/** the card with everything it can hold: a banner, a logo and a short About us. */
const FULL: DonateProfile = {
	...BARE,
	name: 'Harbor Light',
	banner: { src: '/image/banner-1' },
	logo: { src: '/image/logo-1', width: 400, height: 400 },
	mission: 'We keep families housed and fed through the winter.',
	vision: 'A county where nobody loses their home over a single bad month.'
};

const video = (n: number): DonateProfile['videos'][number] => ({
	videoId: `dQw4w9WgXc${n}`,
	title: `A winter night with the pantry crew, part ${n}`,
	durationSeconds: 192,
	posterUrl: `/images/poster-${n}`
});
const videos = (count: number) => Array.from({ length: count }, (_, n) => video(n + 1));

const message = (n: number) => ({
	name: `Donor ${n}.`,
	note: `Paying it forward, ${n}.`,
	receivedAt: '2026-11-07T10:00:00.000Z'
});
const messages = (shown: number, total: number): DonateProfile['messages'] => ({
	messages: Array.from({ length: shown }, (_, n) => message(n + 1)),
	total,
	next: shown < total ? 'cursor' : null
});

/** the letter: one video and an About us the card would hold. */
const LETTER: DonateProfile = { ...FULL, videos: videos(1) };
/** the feature: four videos, six of 48 messages, a banner and About us. */
const FEATURE: DonateProfile = { ...FULL, videos: videos(4), messages: messages(6, 48) };

const WIRING = {
	now: '2026-11-09T12:00:00.000Z',
	status: 'idle',
	arrived: null,
	onShowMore: () => {}
} as const;

function props(profile: DonateProfile | null, over: Partial<PageViewProps> = {}): PageViewProps {
	return {
		type: 'donation_page',
		page: defaultDonationPage(),
		pageName: null,
		org: {
			name: profile?.name ?? 'Harbor Light',
			mission: profile?.mission ?? null,
			vision: profile?.vision ?? null,
			info: {
				legalName: profile?.name ?? 'Harbor Light',
				ein: profile?.taxId ?? null,
				addressLines: ['2200 Lake Avenue', 'Cleveland, Ohio', 'United States'],
				email: null,
				socialLinks: [{ platform: 'instagram', href: 'https://instagram.com/harborlight' }]
			}
		},
		look: { brandColour: '#1d6b4f' },
		sharing: { message: '', url: 'https://give.example.org/donate' },
		goal: null,
		money: { locale: 'en-US', currency: 'USD' },
		programs: [],
		programMode: 'none',
		donationBox: () => <div data-testid="box">the donation box</div>,
		donorMessages: WIRING,
		profile,
		...over
	};
}

function mount(tree: ReactNode) {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const mounted = createRoot(host);
	act(() => mounted.render(tree));
	onTestFinished(() => {
		act(() => mounted.unmount());
		host.remove();
	});
	return { host, render: (next: ReactNode) => act(() => mounted.render(next)) };
}

const draw = (profile: DonateProfile | null, over: Partial<PageViewProps> = {}) =>
	mount(<PageView {...props(profile, over)} />).host;

const layoutOf = (root: HTMLElement) =>
	root.querySelector<HTMLElement>('[data-donate-root]')?.dataset.layout;
const part = (root: HTMLElement, name: string) =>
	root.querySelector<HTMLElement>(`[data-area="${name}"]`);
/** the areas the body draws, in source order, the letter's and the feature's rail left out. */
const order = (root: HTMLElement) =>
	[...root.querySelectorAll<HTMLElement>('main [data-area]')]
		.map((node) => node.dataset.area)
		.filter((name) => name !== 'rail');

describe('the layout the Donation page’s content picks', () => {
	it.each([
		['card', BARE],
		['card', FULL],
		['letter', LETTER],
		['letter', { ...BARE, messages: messages(3, 3) }],
		['feature', FEATURE]
	] as const)('draws the %s', (layout, profile) => {
		expect(layoutOf(draw(profile))).toBe(layout);
	});

	it('marks the root as the profile head’s, under the site nav', () => {
		const root = draw(FULL);
		expect(root.querySelector('.ds-site-nav')).not.toBeNull();
		expect(root.querySelector('[data-donate-root]')?.hasAttribute('data-profile')).toBe(true);
	});

	it('keeps its layout when the messages’ total moves from 6 to 48', () => {
		const at = (total: number) => ({ ...BARE, videos: videos(2), messages: messages(6, total) });
		const { host, render } = mount(<PageView {...props(at(6))} />);
		expect(layoutOf(host)).toBe('letter');
		render(<PageView {...props(at(48))} />);
		expect(layoutOf(host)).toBe('letter');
	});

	it('draws the Donation page’s own layout where no profile is handed', () => {
		const root = draw(null);
		expect(layoutOf(root)).toBe('donation');
		expect(root.querySelector('[data-donate-root]')?.hasAttribute('data-profile')).toBe(false);
	});

	it('leaves a campaign in its own layout, whatever it is handed', () => {
		const root = draw(FULL, { type: 'campaign', page: defaultCampaign(), pageName: 'Coats' });
		expect(root.querySelector('[data-donate-root]')?.hasAttribute('data-profile')).toBe(false);
		expect(root.querySelector('.page-profile-name')).toBeNull();
	});

	it.each([
		['card', FULL],
		['letter', LETTER],
		['feature', FEATURE]
	] as const)('draws no raised figure in the %s', (_, profile) => {
		expect(draw(profile).textContent).not.toMatch(/raised|Be the first/);
	});

	it.each([
		['card', FULL],
		['letter', LETTER],
		['feature', FEATURE]
	] as const)('draws the box exactly once in the %s, in a part of its own', (_, profile) => {
		const boxes = draw(profile).querySelectorAll('[data-testid="box"]');
		expect(boxes).toHaveLength(1);
		expect(boxes[0]?.closest<HTMLElement>('[data-area]')?.dataset.area).toBe('box');
	});

	it.each([
		['letter', LETTER],
		['feature', FEATURE]
	] as const)('stands the %s’s box ahead of everything after it', (_, profile) => {
		const areas = order(draw(profile));
		expect(areas).toContain('box');
		for (const after of ['about', 'videos', 'messages'].filter((one) => areas.includes(one)))
			expect(areas.indexOf('box')).toBeLessThan(areas.indexOf(after));
	});
});

describe('the card', () => {
	it('stands the banner, the name and EIN, About us, then the box', () => {
		expect(order(draw(FULL))).toEqual(['banner', 'who', 'title', 'about', 'box']);
	});

	it('stands the box straight under the name where nothing is written', () => {
		expect(order(draw(BARE))).toEqual(['who', 'title', 'box']);
	});

	it('draws the saved banner as decoration, out of the reading', () => {
		const banner = part(draw(FULL), 'banner');
		expect(banner?.getAttribute('aria-hidden')).toBe('true');
		const art = banner?.querySelector('img');
		expect(art?.getAttribute('src')).toBe('/image/banner-1');
		expect(art?.getAttribute('alt')).toBe('');
	});

	it('draws no banner where none is saved', () => {
		expect(part(draw({ ...FULL, banner: null }), 'banner')).toBeNull();
	});

	it('draws About us under its own heading with the mission and the vision', () => {
		const about = part(draw(FULL), 'about');
		expect(about?.querySelector('h2')?.textContent).toBe('About us');
		expect(about?.textContent).toContain('We keep families housed');
		expect(about?.textContent).toContain('A county where nobody');
	});

	it('draws About us with either one alone, and leaves it out with neither', () => {
		expect(part(draw({ ...FULL, mission: null }), 'about')).not.toBeNull();
		expect(part(draw({ ...FULL, vision: null }), 'about')).not.toBeNull();
		expect(part(draw({ ...FULL, mission: null, vision: null }), 'about')).toBeNull();
	});

	it('draws a wordmark logo whole, named for the organisation', () => {
		const logo = draw({
			...FULL,
			logo: { src: '/image/logo-1', width: 1200, height: 300 }
		}).querySelector('.page-profile-logo');
		expect(logo?.hasAttribute('data-wide')).toBe(true);
		expect(logo?.getAttribute('alt')).toBe('Harbor Light logo');
	});
});

describe('the letter', () => {
	it('draws the banner, the name, About us and the box where there are no videos', () => {
		const root = draw({ ...FULL, mission: 'm'.repeat(400) });
		expect(layoutOf(root)).toBe('letter');
		expect(order(root)).toEqual(['banner', 'who', 'title', 'box', 'about']);
		expect(part(root, 'banner')?.querySelector('img')?.getAttribute('src')).toBe('/image/banner-1');
		expect(part(root, 'videos')).toBeNull();
	});

	it('stands the name, the box, About us, the videos and the messages, in that order', () => {
		const root = draw({ ...LETTER, messages: messages(1, 1) });
		expect(layoutOf(root)).toBe('letter');
		expect(order(root)).toEqual(['banner', 'who', 'title', 'box', 'about', 'videos', 'messages']);
	});

	it('holds the box alone in its rail', () => {
		const rail = part(draw(LETTER), 'rail');
		expect([...(rail?.children ?? [])].map((child) => child.getAttribute('data-area'))).toEqual([
			'box'
		]);
	});

	it('draws videos and no messages with no part for the messages', () => {
		const root = draw({ ...BARE, videos: videos(2) });
		expect(order(root)).toEqual(['who', 'title', 'box', 'videos']);
		expect(root.textContent).not.toContain('Messages from donors');
	});

	it('draws messages and no videos with no part for the videos', () => {
		const root = draw({ ...BARE, messages: messages(3, 3) });
		expect(order(root)).toEqual(['who', 'title', 'box', 'messages']);
		expect(root.textContent).not.toContain('Videos');
	});

	it('draws the messages as the list plane', () => {
		const root = draw({ ...BARE, messages: messages(3, 3) });
		expect(part(root, 'messages')?.dataset.shape).toBe('list');
	});

	it('leaves the messages out where the route wires no Show more', () => {
		const root = draw({ ...LETTER, messages: messages(1, 1) }, { donorMessages: undefined });
		expect(part(root, 'messages')).toBeNull();
	});

	it('leaves About us out where nothing is written', () => {
		expect(part(draw({ ...LETTER, mission: null, vision: null }), 'about')).toBeNull();
	});
});

describe('the feature', () => {
	it('draws the brand ground and no About us with no banner and nothing written', () => {
		const root = draw({ ...BARE, videos: videos(4) });
		expect(layoutOf(root)).toBe('feature');
		expect(part(root, 'banner')?.dataset.cover).toBe('none');
		expect(part(root, 'about')).toBeNull();
		expect(order(root)).toEqual(['banner', 'who', 'title', 'box', 'videos']);
	});

	it('stands the cover, the name, the box, the videos, the messages and About us', () => {
		expect(order(draw(FEATURE))).toEqual([
			'banner',
			'who',
			'title',
			'box',
			'videos',
			'messages',
			'about'
		]);
	});

	it('draws the saved banner as its cover photo, the scrim’s ground, out of the reading', () => {
		const cover = part(draw(FEATURE), 'banner');
		expect(cover?.dataset.cover).toBe('photo');
		expect(cover?.getAttribute('aria-hidden')).toBe('true');
		expect(cover?.querySelector('img')?.getAttribute('src')).toBe('/image/banner-1');
	});

	it('draws the brand’s own ground with no photo and no scrim where no banner is saved', () => {
		const cover = part(draw({ ...FEATURE, banner: null }), 'banner');
		expect(cover?.dataset.cover).toBe('none');
		expect(cover?.querySelector('img')).toBeNull();
	});

	it('draws the messages as cards', () => {
		expect(part(draw(FEATURE), 'messages')?.dataset.shape).toBe('cards');
	});

	it('draws three videos and one message as a one-card Messages grid', () => {
		const root = draw({ ...BARE, videos: videos(3), messages: messages(1, 1) });
		expect(layoutOf(root)).toBe('feature');
		const shown = part(root, 'messages');
		expect(shown?.dataset.shape).toBe('cards');
		expect(shown?.querySelectorAll('li')).toHaveLength(1);
	});

	it('draws About us as the closing band, and none where nothing is written', () => {
		const about = part(draw(FEATURE), 'about');
		expect(about?.className).toBe('page-about-area');
		expect(about?.closest('main')).not.toBeNull();
		expect(part(draw({ ...FEATURE, mission: null, vision: null }), 'about')).toBeNull();
	});

	it('leaves the videos out where there are none', () => {
		const root = draw({ ...BARE, messages: messages(6, 48), videos: videos(0) });
		expect(part(root, 'videos')).toBeNull();
	});
});

describe('the logo', () => {
	it('names the organisation’s logo', () => {
		const logo = draw(FULL).querySelector('.page-profile-logo');
		expect(logo?.tagName).toBe('IMG');
		expect(logo?.getAttribute('alt')).toBe('Harbor Light logo');
		expect(logo?.getAttribute('src')).toBe('/image/logo-1');
		expect(logo?.hasAttribute('data-wide')).toBe(false);
	});

	it.each([
		['twice as wide as it is tall', 800, 400, true],
		['a wordmark', 1200, 300, true],
		['a little under twice as wide', 799, 400, false]
	])(
		'draws a logo %s whole at its own shape where the site nav counts it wide',
		(_, width, height, wide) => {
			const logo = draw({ ...FULL, logo: { src: '/image/logo-1', width, height } }).querySelector(
				'.page-profile-logo'
			);
			expect(logo?.hasAttribute('data-wide')).toBe(wide);
			expect(logo?.getAttribute('alt')).toBe('Harbor Light logo');
		}
	);

	it.each([
		['The Hope Fund', 'HF'],
		['Eastside Animal Rescue', 'EA'],
		['Kiva', 'K']
	])('draws %s’s initials as %s where there is no logo, out of the reading', (name, letters) => {
		const badge = draw({ ...BARE, name }).querySelector('.page-profile-badge');
		expect(badge?.textContent).toBe(letters);
		expect(badge?.getAttribute('aria-hidden')).toBe('true');
	});

	it('draws no badge for a name with no letter, and still draws the name', () => {
		const root = draw({ ...BARE, name: '1 2 3' });
		expect(root.querySelector('.page-profile-badge')).toBeNull();
		expect(root.querySelector('h1')?.textContent).toBe('1 2 3');
	});
});

describe('the name and the EIN', () => {
	it.each([
		['card', FULL],
		['letter', LETTER],
		['feature', FEATURE]
	] as const)('is the page’s one h1 in the %s', (_, profile) => {
		const root = draw(profile);
		expect([...root.querySelectorAll('h1')].map((h) => h.textContent)).toEqual(['Harbor Light']);
	});

	it('steps a name past 28 characters down and draws all of it', () => {
		const long =
			'The Cuyahoga County Council for Housing, Hunger Relief and Family Stability Services, Inc.';
		const name = draw({ ...FULL, name: long }).querySelector('h1');
		expect(name?.hasAttribute('data-long')).toBe(true);
		expect(name?.textContent).toBe(long);
	});

	it('draws a name of 28 characters at its full step', () => {
		const name = draw({ ...FULL, name: 'x'.repeat(28) }).querySelector('h1');
		expect(name?.hasAttribute('data-long')).toBe(false);
	});

	it('labels the EIN where one is stated, and draws none without', () => {
		expect(draw(FULL).querySelector('.page-profile-ein')?.textContent).toBe('EIN 13-2468101');
		expect(draw({ ...FULL, taxId: null }).querySelector('.page-profile-ein')).toBeNull();
	});
});

describe('the page’s own heading', () => {
	it('stands over the donation box as its heading, the words it was saved with', () => {
		const page = { ...defaultDonationPage(), heading: 'Keep a family housed this winter' };
		const box = part(draw(FULL, { page }), 'box');
		expect(box?.querySelector('h2')?.textContent).toBe('Keep a family housed this winter');
		expect(box?.firstElementChild?.tagName).toBe('H2');
	});

	it('draws no heading over the box where none is saved', () => {
		expect(part(draw(FULL), 'box')?.querySelector('h2')).toBeNull();
	});

	it('stands over the program chooser where donors choose, so the order is heading, chooser, box', () => {
		const page = { ...defaultDonationPage(), heading: 'Keep a family housed this winter' };
		const programs = [
			{ id: 'prog-food', name: 'Food pantry' },
			{ id: 'prog-coats', name: 'Winter coats' }
		];
		for (const profile of [FULL, LETTER, FEATURE]) {
			const root = draw(profile, { page, programs, programMode: 'choice' });
			const heading = root.querySelector('main h2.page-profile-box-heading');
			const question = part(root, 'chooser')?.querySelector('fieldset');
			const box = part(root, 'box');
			expect(root.querySelectorAll('main h2.page-profile-box-heading')).toHaveLength(1);
			expect(heading?.textContent).toBe('Keep a family housed this winter');
			if (heading == null || question == null || box == null) throw new Error('a part is missing');
			expect(heading.compareDocumentPosition(question)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
			expect(order(root).filter((name) => name === 'chooser' || name === 'box')).toEqual([
				'chooser',
				'box'
			]);
			expect(box.querySelector('h2')).toBeNull();
		}
	});

	it('reads in the preview, where the box under it is inert', () => {
		const page = { ...defaultDonationPage(), heading: 'Keep a family housed this winter' };
		const heading = part(draw(FULL, { page, preview: true }), 'box')?.querySelector('h2');
		expect(heading?.closest('[inert]')).toBeNull();
	});
});

describe('the footer', () => {
	it('states the legal block under the head as on every donor page, once', () => {
		const root = draw(FULL);
		const footers = root.querySelectorAll('footer');
		expect(footers).toHaveLength(1);
		expect([...(footers[0]?.querySelectorAll('p') ?? [])].map((p) => p.textContent)).toEqual([
			'Harbor Light',
			'EIN 13-2468101',
			'2200 Lake Avenue, Cleveland, Ohio, United States'
		]);
		expect(footers[0]?.textContent).not.toContain('·');
		expect(
			footers[0]?.querySelector('a[aria-label="Instagram, opens in a new tab"]')
		).not.toBeNull();
		expect(footers[0]?.querySelector('a[href^="mailto:"]')).toBeNull();
	});
});

describe('the preview’s stillness', () => {
	const showMore = (root: HTMLElement) =>
		[...(part(root, 'messages')?.querySelectorAll('button') ?? [])].find(
			(b) => b.textContent === 'Show more messages'
		);
	const shareLink = (root: HTMLElement) =>
		root.querySelector<HTMLAnchorElement>('[data-area="share"] a');

	it('takes a stop outside the messages out of the tab order and leaves Show more its own', () => {
		const root = draw(FEATURE, { preview: true });

		expect(shareLink(root)?.tabIndex).toBe(-1);
		expect(showMore(root)?.tabIndex).toBe(0);
	});

	it('lets a press on Show more reach the messages in the preview', () => {
		const onShowMore = vi.fn();
		const root = draw(FEATURE, { preview: true, donorMessages: { ...WIRING, onShowMore } });
		const press = new MouseEvent('click', { bubbles: true, cancelable: true });
		act(() => showMore(root)?.dispatchEvent(press));

		expect(press.defaultPrevented).toBe(false);
		expect(onShowMore).toHaveBeenCalledTimes(1);
	});

	it('leaves the same stop in the tab order with the preview off', () => {
		const root = draw(FEATURE);

		expect(shareLink(root)?.tabIndex).toBe(0);
	});

	it('lets a click outside the messages run its own handler with the preview off, and stops it in the preview', () => {
		const onPress = vi.fn();
		const donationBox = () => (
			<button type="button" data-testid="outside" onClick={onPress}>
				outside
			</button>
		);
		const click = (root: HTMLElement) => {
			const event = new MouseEvent('click', { bubbles: true, cancelable: true });
			act(() => root.querySelector('[data-testid="outside"]')?.dispatchEvent(event));
			return event;
		};

		const live = click(draw(FEATURE, { donationBox }));
		expect(live.defaultPrevented).toBe(false);
		expect(onPress).toHaveBeenCalledTimes(1);

		const still = click(draw(FEATURE, { donationBox, preview: true }));
		expect(still.defaultPrevented).toBe(true);
		expect(onPress).toHaveBeenCalledTimes(1);
	});

	it('takes a stop a later render adds out of the tab order too, and leaves Show more its own', async () => {
		const base = props(FEATURE, { preview: true });
		const view = mount(<PageView {...base} />);
		const info = {
			...base.org.info,
			socialLinks: [
				...base.org.info.socialLinks,
				{ platform: 'facebook', href: 'https://facebook.com/harborlight' }
			]
		} as const;
		view.render(<PageView {...base} org={{ ...base.org, info }} />);
		// a mutation observer's callback runs as a microtask, after the synchronous render returns.
		await act(async () => {});

		const added = view.host.querySelector<HTMLAnchorElement>(
			'footer a[href="https://facebook.com/harborlight"]'
		);
		expect(added).not.toBeNull();
		expect(added?.tabIndex).toBe(-1);
		expect(showMore(view.host)?.tabIndex).toBe(0);
	});
});

describe('How your gift works under the profile head', () => {
	// the questions a page answers where its form has a fiscal sponsor, as the form's own module
	// words them (`giftFaq` in packages/form/src/terms.ts). ./page-view.dom.spec.tsx holds their
	// answers and the campaign's layouts.
	const SPONSORED = giftFaq({
		orgLegalName: 'Harbor Light',
		deductibilityStatement: 'Better Giving is a 501(c)(3). Your gift is tax-deductible.',
		sponsor: {
			legalName: 'Better Giving, Inc.',
			ein: '87-3758939',
			termsUrl: 'https://sponsor.example/terms-of-use/',
			privacyUrl: 'https://sponsor.example/privacy-policy/'
		}
	});
	const LAYOUTS = [
		['card', FULL],
		['letter', LETTER],
		['feature', FEATURE]
	] as const;

	it.each(LAYOUTS)('draws its heading and four questions after the %s’s box', (_, profile) => {
		const root = draw(profile, { giftFaq: SPONSORED });
		const section = part(root, 'gift-faq');
		expect(section?.querySelector('h2')?.textContent).toBe('How your gift works');
		expect(
			[...(section?.querySelectorAll('.page-faq-question') ?? [])].map((q) => q.textContent)
		).toEqual([
			'Who receives my donation?',
			'Who decides where it goes?',
			'What if I pick a program or add a note?',
			'Is my donation tax-deductible?'
		]);
		const areas = order(root);
		expect(areas.filter((one) => one === 'gift-faq')).toHaveLength(1);
		expect(areas.indexOf('box')).toBeLessThan(areas.indexOf('gift-faq'));
	});

	it('stands it ahead of the feature’s closing About us', () => {
		const areas = order(draw(FEATURE, { giftFaq: SPONSORED }));
		expect(areas.indexOf('gift-faq')).toBe(areas.indexOf('about') - 1);
	});

	it.each(LAYOUTS)('draws none of it in the %s where the form has no sponsor', (_, profile) => {
		const root = draw(profile, { giftFaq: null });
		expect(part(root, 'gift-faq')).toBeNull();
		expect(root.textContent).not.toContain('How your gift works');
	});
});
