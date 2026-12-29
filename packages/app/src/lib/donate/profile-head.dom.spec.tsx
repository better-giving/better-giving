import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { defaultCampaign, defaultDonationPage } from '../page/defaults';
import { PageView, type PageViewProps } from './page-view';
import type { DonateProfile } from './profile';

// the Donation page under its profile head, mounted: the layout its content picks — the letter or
// the feature ($lib/page/profile-shape.ts) — and each part on its own condition in each: the banner,
// the logo or its initials, the name and the EIN, the words, the videos, the messages from donors,
// the page's heading over the box, the attributes ./page.css places the parts by, and the site
// footer. how any of it looks is the stylesheet's and a person's looking at it.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** a profile with nothing filled in beyond the name. */
const BARE: DonateProfile = {
	name: 'Maple Street Library Friends',
	taxId: '13-2468101',
	banner: null,
	logo: null,
	mission: null,
	vision: null,
	messages: { messages: [], total: 0, next: null },
	videos: [],
	ways: []
};

/** a banner, a logo and short words. */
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

/** the letter: short words and one video. */
const LETTER: DonateProfile = { ...FULL, videos: videos(1) };
/** the feature: short words, four videos and six of 48 messages, on a banner. */
const FEATURE: DonateProfile = { ...FULL, videos: videos(4), messages: messages(6, 48) };
/** words past the short ones, one paragraph of each. */
const STORY = { mission: 'm'.repeat(400), vision: 'v'.repeat(100) };
/** a story longer than stands beside the box: two paragraphs of its four run on. */
const LONG_STORY = {
	mission: ['a', 'b', 'c'].map((letter) => letter.repeat(400)).join('\n\n'),
	vision: 'd'.repeat(400)
};

const ways = (count: number): DonateProfile['ways'] =>
	Array.from({ length: count }, (_, n) => ({
		href: `/campaign-${n + 1}`,
		name: `Campaign ${n + 1}`,
		photoSrc: `/image/photo-${n + 1}`
	}));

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
				website: null,
				email: null,
				socialLinks: [{ platform: 'instagram', href: 'https://instagram.com/harborlight' }]
			}
		},
		look: { brandColour: '#1d6b4f' },
		sharing: { message: '', url: 'https://give.example.org/donate' },
		goal: null,
		money: { locale: 'en-US', currency: 'USD' },
		donationBox: <div data-testid="box">the donation box</div>,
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
/** the areas the body draws, in source order. */
const order = (root: HTMLElement) =>
	[...root.querySelectorAll<HTMLElement>('main [data-area]')].map((node) => node.dataset.area);
const paragraphs = (node: HTMLElement | null) =>
	[...(node?.querySelectorAll('p') ?? [])].map((p) => p.textContent);

describe('the layout the Donation page’s content picks', () => {
	it.each([
		['letter', LETTER],
		['feature', FEATURE]
	] as const)('draws the %s', (layout, profile) => {
		expect(layoutOf(draw(profile))).toBe(layout);
	});

	it('marks the root as the profile head’s, under the site nav', () => {
		const root = draw(FULL);
		expect(root.querySelector('.ds-site-nav')).not.toBeNull();
		expect(root.querySelector('[data-donate-root]')?.hasAttribute('data-profile')).toBe(true);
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
	] as const)(
		'stands the %s’s box after the short words, ahead of everything else',
		(_, profile) => {
			const areas = order(
				draw({ ...profile, messages: messages(6, 48), ways: ways(2) }, { fundraiserEntry: true })
			);
			expect(areas).toEqual([
				'banner',
				'who',
				'title',
				'words',
				'box',
				'ways',
				'videos',
				'messages',
				'fundraise'
			]);
		}
	);

	it.each([
		['letter', LETTER],
		['feature', FEATURE]
	] as const)('stands the %s’s box ahead of a story', (_, profile) => {
		expect(order(draw({ ...profile, ...STORY, messages: messages(6, 48), ways: ways(1) }))).toEqual(
			['banner', 'who', 'title', 'box', 'about', 'ways', 'videos', 'messages']
		);
	});
});

// ./page.css picks the name's ink by `data-head` and places a lone video by `data-video`: `beside`
// is the cell a story stands in, and either value moves the entry card into the box's column, which
// two videos or more run across.
describe('what the head tells the stylesheet to place its parts by', () => {
	it.each([
		['short words and one video, on a banner', LETTER, 'banner', 'beside'],
		['a story and one video, with no banner', { ...LETTER, ...STORY, banner: null }, 'open', 'row'],
		['short words and two videos', { ...FULL, videos: videos(2) }, 'banner', undefined],
		['four videos, on a banner', { ...FULL, videos: videos(4) }, 'photo', undefined],
		['four videos, with no banner', { ...FULL, videos: videos(4), banner: null }, 'band', undefined]
	] as const)('reads %s', (_, profile, head, video) => {
		const grid = draw(profile).querySelector<HTMLElement>('.page-profile');
		expect({ head: grid?.dataset.head, video: grid?.dataset.video }).toEqual({ head, video });
	});

	it('keeps a lone video out of the cell a lone way to help stands in', () => {
		const root = draw({ ...LETTER, ways: ways(1) });
		expect(root.querySelector<HTMLElement>('.page-profile')?.dataset.video).toBe('row');
	});
});

describe('the banner', () => {
	it.each([
		['letter', LETTER],
		['feature', FEATURE]
	] as const)('is decoration in the %s, out of the reading', (_, profile) => {
		const banner = part(draw(profile), 'banner');
		expect(banner?.getAttribute('aria-hidden')).toBe('true');
		const art = banner?.querySelector('img');
		expect(art?.getAttribute('src')).toBe('/image/banner-1');
		expect(art?.getAttribute('alt')).toBe('');
	});

	it('is left out of the letter where none is saved, and is the brand’s band with no photo in the feature', () => {
		expect(part(draw({ ...LETTER, banner: null }), 'banner')).toBeNull();
		const band = part(draw({ ...FEATURE, banner: null }), 'banner');
		expect(band).not.toBeNull();
		expect(band?.querySelector('img')).toBeNull();
	});

	// the feature's box stands over the photo, and its heading is read against it.
	it('is darkened behind a saved heading in the feature, and only there', () => {
		const page = { ...defaultDonationPage(), heading: 'Keep a family housed this winter' };
		const faded = (profile: DonateProfile, over: Partial<PageViewProps> = {}) =>
			part(draw(profile, over), 'banner')?.hasAttribute('data-faded');
		expect(faded(FEATURE, { page })).toBe(true);
		expect(faded(FEATURE)).toBe(false);
		expect(faded({ ...FEATURE, banner: null }, { page })).toBe(false);
	});
});

describe('the words', () => {
	it('stand under the name with no heading where they are short, the mission first', () => {
		const words = part(draw(FULL), 'words');
		expect(words?.querySelector('h2')).toBeNull();
		expect(paragraphs(words)).toEqual([FULL.mission, FULL.vision]);
	});

	it('are drawn with either one alone, and left out with neither', () => {
		expect(paragraphs(part(draw({ ...FULL, mission: null }), 'words'))).toEqual([FULL.vision]);
		expect(paragraphs(part(draw({ ...FULL, vision: null }), 'words'))).toEqual([FULL.mission]);
		const none = draw({ ...FULL, mission: null, vision: null });
		expect(part(none, 'words')).toBeNull();
		expect(part(none, 'about')).toBeNull();
	});

	it('are a section under "About us" where they are a story', () => {
		const root = draw({ ...FULL, ...STORY });
		const about = part(root, 'about');
		const heading = about?.querySelector('h2');
		expect(heading?.textContent).toBe('About us');
		expect(about?.getAttribute('aria-labelledby')).toBe(heading?.id);
		expect(paragraphs(about)).toEqual([STORY.mission, STORY.vision]);
		expect(part(root, 'about-rest')).toBeNull();
		expect(part(root, 'words')).toBeNull();
	});

	it('run on after the box’s row past 900 characters, straight after About us and with no second heading', () => {
		const root = draw({ ...FULL, ...LONG_STORY });
		expect(order(root).slice(-3)).toEqual(['box', 'about', 'about-rest']);
		const rest = part(root, 'about-rest');
		expect(rest?.querySelector('h2')).toBeNull();
		expect(paragraphs(rest)).toEqual(['c'.repeat(400), 'd'.repeat(400)]);
	});
});

describe('the videos and the messages', () => {
	it('are left out where there are none', () => {
		const root = draw(FULL);
		expect(part(root, 'videos')).toBeNull();
		expect(part(root, 'messages')).toBeNull();
	});

	it('leaves the messages out where the route wires no Show more', () => {
		const root = draw({ ...LETTER, messages: messages(1, 1) }, { donorMessages: undefined });
		expect(part(root, 'messages')).toBeNull();
	});
});

describe('the logo', () => {
	it('stands in for the photo of a way to help that has none', () => {
		const bare = { href: '/campaign-2', name: 'Campaign 2', photoSrc: null };
		const [, second] =
			part(draw({ ...FULL, ways: [...ways(1), bare] }), 'ways')?.querySelectorAll('li') ?? [];
		expect(second?.querySelector('img')?.getAttribute('src')).toBe('/image/logo-1');
	});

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
	])('marks a logo wide from twice as wide as it is tall: %s', (_, width, height, wide) => {
		const logo = draw({ ...FULL, logo: { src: '/image/logo-1', width, height } }).querySelector(
			'.page-profile-logo'
		);
		expect(logo?.hasAttribute('data-wide')).toBe(wide);
		expect(logo?.getAttribute('alt')).toBe('Harbor Light logo');
	});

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
	it.each([
		['letter', LETTER],
		['feature', FEATURE]
	] as const)('stands over the %s’s donation box, the words it was saved with', (_, profile) => {
		const page = { ...defaultDonationPage(), heading: 'Keep a family housed this winter' };
		const box = part(draw(profile, { page }), 'box');
		expect(box?.querySelector('h2')?.textContent).toBe('Keep a family housed this winter');
		expect(box?.firstElementChild?.tagName).toBe('H2');
	});

	it('draws no heading over the box where none is saved', () => {
		expect(part(draw(FULL), 'box')?.querySelector('h2')).toBeNull();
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
	const shareButton = (root: HTMLElement) =>
		root.querySelector<HTMLButtonElement>('header button[aria-label="Share"]');

	it('takes a stop outside the messages out of the tab order and leaves Show more its own', () => {
		const root = draw(FEATURE, { preview: true });

		expect(shareButton(root)?.tabIndex).toBe(-1);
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

	it('shows all the ways to help in the preview, and follows none of them', () => {
		const root = draw({ ...FULL, ways: ways(7) }, { preview: true });
		act(() => part(root, 'ways')?.querySelector('button')?.click());

		const links = part(root, 'ways')?.querySelectorAll('a') ?? [];
		expect(links).toHaveLength(7);
		const press = new MouseEvent('click', { bubbles: true, cancelable: true });
		act(() => links[0]?.dispatchEvent(press));
		expect(press.defaultPrevented).toBe(true);
	});

	it('leaves the same stop in the tab order with the preview off', () => {
		const root = draw(FEATURE);

		expect(shareButton(root)?.tabIndex).toBe(0);
	});

	it('lets a click outside the messages run its own handler with the preview off, and stops it in the preview', () => {
		const onPress = vi.fn();
		const donationBox = (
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
