import { brandScaleCss, generateBrandScale } from '@better-giving/form/styles/radix-scale';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Page } from '../page/catalog';
import { defaultCampaign, defaultDonationPage } from '../page/defaults';
import type { PageType } from '../page/keys';
import type { RichTextDocument } from '../rich-text/document';
import { elementAttributes, RESERVE_HEIGHTS, servedConfig } from './hydrate-form.testing';
import { brandScopeSelector, PageRoot } from './page-root';
import { initials, PageView, type PageViewProps, TITLE_LONG } from './page-view';
import { PageWithCard } from './page-with-card';
import { EndedCampaignCard } from './sections/ended-card';

// the page's renderer, mounted: which whole layout a campaign is drawn in, which sections each
// layout draws and in what order, that a section with nothing in it is left out, and that the
// donation box is there once and early. how any of it looks is left to a person looking at it, and
// where ./page.css moves each section on a wide page is the stylesheet's.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const words = (...texts: string[]): RichTextDocument => ({
	type: 'doc',
	content: texts.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] }))
});

const PHOTO = '0192a4c1-0000-7000-8000-000000000001';
const LOGO = '0192a4c1-0000-7000-8000-00000000000a';
const tier = (amountMinor: number) => ({ amountMinor, buys: 'One new winter coat' });
const question = {
	question: 'Can I give monthly?',
	answer: words('Yes. Choose Monthly in the box.')
};

const video = (videoId: string, title: string) => ({
	videoId,
	title,
	durationSeconds: null,
	posterImageId: PHOTO
});

/** a campaign holding `content` beside the defaults. */
const campaign = (content: Partial<Page> = {}): Page => ({ ...defaultCampaign(), ...content });

const CARD = campaign({
	heading: 'Winter coat drive',
	lede: 'Every kid starts winter warm.',
	hero: { imageId: PHOTO, alt: 'Coats on a rack' },
	story: words('Last winter, 300 kids came without a coat.'),
	goalMinor: 1_500_000
});
const LETTER = campaign({
	...CARD,
	story: words('x'.repeat(400)),
	tiers: [tier(2500), tier(5000)],
	photos: [{ imageId: PHOTO, alt: null }]
});
const FEATURE = campaign({
	...CARD,
	tiers: [tier(2500), tier(5000)],
	photos: [{ imageId: PHOTO, alt: null }],
	faq: [question]
});

function props(type: PageType, page: Page, over: Partial<PageViewProps> = {}): PageViewProps {
	return {
		type,
		page,
		pageName: type === 'campaign' ? 'Winter coat drive' : null,
		org: {
			name: 'Northside Neighbors',
			mission: 'No family on the north side goes without food or warmth.',
			vision: 'A north side where every neighbor has what they need.',
			info: {
				legalName: 'Northside Neighbors',
				ein: '84-2913377',
				addressLines: ['40 Elm Street', 'Easton, PA 18042', 'United States'],
				website: null,
				email: 'hello@northsideneighbors.org',
				socialLinks: [{ platform: 'instagram', href: 'https://instagram.com/northside' }]
			}
		},
		look: { brandColour: '#1d6b4f' },
		sharing: { message: 'Help us get every kid a coat.', url: 'https://give.example.org/coats' },
		goal:
			type === 'campaign' && page.goalMinor !== undefined
				? { raisedMinor: 984000, goalMinor: page.goalMinor, endsAt: 'December 31' }
				: null,
		money: { locale: 'en-US', currency: 'usd' },
		donationBox: <div data-testid="box">the donation box</div>,
		...over
	};
}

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

/** the areas the page draws, in source order, the rail's wrapper and the words' left out. */
const areas = (root: HTMLElement) =>
	[...root.querySelectorAll<HTMLElement>('[data-area]')]
		.map((node) => node.dataset.area)
		.filter((name) => name !== 'rail' && name !== 'words');

const shareButton = (root: HTMLElement) =>
	root.querySelector<HTMLButtonElement>('header button[aria-label="Share"]');

const layoutOf = (root: HTMLElement) =>
	root.querySelector<HTMLElement>('[data-donate-root]')?.dataset.layout;

describe('the whole layout a campaign is drawn in', () => {
	it.each([
		['card', CARD],
		['letter', LETTER],
		['feature', FEATURE]
	] as const)('draws the %s its content picks', (layout, page) => {
		expect(layoutOf(mount(<PageView {...props('campaign', page)} />))).toBe(layout);
	});

	it('draws the Donation page in its own layout', () => {
		expect(layoutOf(mount(<PageView {...props('donation_page', defaultDonationPage())} />))).toBe(
			'donation'
		);
	});

	it('draws a fresh campaign as the card, its title, box and footer alone', () => {
		const root = mount(<PageView {...props('campaign', defaultCampaign())} />);
		expect(layoutOf(root)).toBe('card');
		expect(areas(root)).toEqual(['title', 'box']);
		expect(root.querySelector('footer.ds-site-footer-compact')).not.toBeNull();
	});
});

describe('the site chrome', () => {
	const skipLinkTargetsMain = (root: HTMLElement) => {
		const first = root.querySelector('a[href], button');
		expect(first?.className).toBe('ds-site-nav-skip');
		expect(root.querySelector(first?.getAttribute('href') ?? '')).toBe(root.querySelector('main'));
		expect(root.querySelector('.ds-site-nav-brand')?.textContent).toBe('Northside Neighbors');
	};

	it('heads the campaign with the site nav, drawing Donate and its share button', () => {
		const root = mount(<PageView {...props('campaign', defaultCampaign())} />);
		skipLinkTargetsMain(root);
		const lands = root.querySelector('.ds-site-nav-link')?.getAttribute('href') ?? '';
		expect(root.querySelector('[data-area="box"] > :first-child')).toBe(root.querySelector(lands));
		expect(shareButton(root)).not.toBeNull();
	});

	// `/` is the Donation page itself, so no Donate link points back at it.
	it('heads the Donation page with its share button and no Donate link', () => {
		const root = mount(<PageView {...props('donation_page', defaultDonationPage())} />);
		skipLinkTargetsMain(root);
		expect(root.querySelector('.ds-site-nav-link')).toBeNull();
		expect(shareButton(root)).not.toBeNull();
	});

	it('states the legal block once, in the site footer, outside the page’s body', () => {
		const root = mount(<PageView {...props('campaign', CARD)} />);
		const legal = [
			'Northside Neighbors',
			'EIN 84-2913377',
			'40 Elm Street, Easton, PA 18042, United States'
		];
		for (const fact of legal) {
			expect([...root.querySelectorAll('p')].filter((p) => p.textContent === fact)).toHaveLength(1);
		}
		const footer = [...root.querySelectorAll('p')]
			.find((p) => p.textContent === legal[0])
			?.closest('footer');
		expect(footer?.className).toBe('ds-site-footer-compact');
		expect(footer?.textContent).not.toContain('·');
		expect(root.querySelector('main')?.contains(footer ?? null)).toBe(false);
	});
});

describe('the sections each layout draws, in order', () => {
	it('the card: cover, title, goal, box, lede, story', () => {
		const root = mount(<PageView {...props('campaign', CARD)} />);
		expect(areas(root)).toEqual(['cover', 'title', 'goal', 'box', 'lede', 'story']);
	});

	it('the letter: cover, title, goal, box and tiers, then lede, story, photos and questions', () => {
		const root = mount(
			<PageView {...props('campaign', { ...LETTER, tiers: [tier(2500)], faq: [question] })} />
		);
		expect(areas(root)).toEqual([
			'cover',
			'title',
			'goal',
			'box',
			'tiers',
			'lede',
			'story',
			'photos',
			'faq'
		]);
		expect(root.querySelector('[data-area="faq"] details')).toBeNull();
	});

	it('the feature: cover, title, lede, goal, box, story, tiers, photos, questions and About us', () => {
		const root = mount(<PageView {...props('campaign', FEATURE)} />);
		expect(areas(root)).toEqual([
			'cover',
			'title',
			'lede',
			'goal',
			'box',
			'story',
			'tiers',
			'photos',
			'faq',
			'about'
		]);
		expect(root.querySelector('[data-area="tiers"] [data-shape="cards"]')).not.toBeNull();
		expect(root.querySelector('[data-area="photos"] [data-shape="strip"]')).not.toBeNull();
		expect(root.querySelector('[data-area="faq"] details')).not.toBeNull();
	});

	it.each([
		['letter', campaign({ ...LETTER, tiers: [] })],
		['feature', FEATURE]
	] as const)(
		'the %s’s videos: straight after the story, in the order they are held',
		(layout, page) => {
			const videos = [video('9bZkp7q19f0', 'Second filmed'), video('dQw4w9WgXcQ', 'First filmed')];
			const root = mount(<PageView {...props('campaign', { ...page, videos })} />);
			const drawn = areas(root);
			expect(layoutOf(root)).toBe(layout);
			expect(drawn[drawn.indexOf('story') + 1]).toBe('videos');
			expect(
				[...root.querySelectorAll('[data-area="videos"] figcaption')].map((one) => one.textContent)
			).toEqual(['Second filmed', 'First filmed']);
		}
	);

	it('the Donation page: title, box and About us', () => {
		const root = mount(<PageView {...props('donation_page', defaultDonationPage())} />);
		expect(areas(root)).toEqual(['title', 'box', 'about']);
	});

	it.each([
		['card', CARD],
		['letter', LETTER],
		['feature', FEATURE]
	] as const)('stands the %s’s box ahead of the story and everything after it', (_, page) => {
		const order = areas(mount(<PageView {...props('campaign', page)} />));
		for (const after of ['story', 'photos', 'faq', 'about'].filter((a) => order.includes(a)))
			expect(order.indexOf('box')).toBeLessThan(order.indexOf(after));
	});

	it('draws the box once, outside every other section', () => {
		for (const [type, page] of [
			['campaign', CARD],
			['campaign', LETTER],
			['campaign', FEATURE],
			['donation_page', defaultDonationPage()]
		] as const) {
			const root = mount(<PageView {...props(type, page)} />);
			const boxes = root.querySelectorAll('[data-testid="box"]');
			expect(boxes).toHaveLength(1);
			const own = boxes[0]?.closest<HTMLElement>('[data-area]');
			expect(own?.dataset.area).toBe('box');
		}
	});
});

describe('a section with nothing in it is left out', () => {
	it('leaves out the goal bar where no goal is set', () => {
		const { goalMinor: _, ...page } = CARD;
		expect(areas(mount(<PageView {...props('campaign', page)} />))).not.toContain('goal');
	});

	it('leaves out a blank story and an empty lede', () => {
		const root = mount(
			<PageView
				{...props(
					'campaign',
					campaign({ story: { type: 'doc', content: [{ type: 'paragraph' }] } })
				)}
			/>
		);
		expect(areas(root)).not.toContain('story');
		expect(areas(root)).not.toContain('lede');
	});

	it('falls back to the organisation’s logo for the cover, and to none without one', () => {
		const page = campaign({ heading: 'Coats' });
		const withLogo = mount(
			<PageView
				{...props('campaign', page, { logo: { imageId: LOGO, width: 200, height: 200 } })}
			/>
		);
		expect(
			withLogo.querySelector('[data-area="cover"] [data-source="logo"] img')?.getAttribute('src')
		).toBe(`/image/${LOGO}`);
		const without = mount(<PageView {...props('campaign', page, { logo: null })} />);
		expect(areas(without)).not.toContain('cover');
	});

	it('leaves About us off the feature when the organisation has written neither', () => {
		const base = props('campaign', FEATURE);
		const root = mount(<PageView {...base} org={{ ...base.org, mission: null, vision: null }} />);
		expect(areas(root)).not.toContain('about');
	});

	it('draws no About us on the card or the letter', () => {
		expect(areas(mount(<PageView {...props('campaign', CARD)} />))).not.toContain('about');
		expect(areas(mount(<PageView {...props('campaign', LETTER)} />))).not.toContain('about');
	});
});

describe('the title', () => {
	it('draws a campaign’s name for an empty heading, and the organisation on the Donation page', () => {
		const root = mount(<PageView {...props('campaign', campaign())} />);
		expect(root.querySelector('h1')?.textContent).toBe('Winter coat drive');
		const donation = mount(<PageView {...props('donation_page', defaultDonationPage())} />);
		expect(donation.querySelector('h1')?.textContent).toBe('Donate to Northside Neighbors');
	});

	it('draws a heading of its own over the name', () => {
		const root = mount(<PageView {...props('campaign', campaign({ heading: 'Coats for all' }))} />);
		expect(root.querySelector('h1')?.textContent).toBe('Coats for all');
	});

	const longOn = (root: HTMLElement) => root.querySelector('h1')?.hasAttribute('data-long');

	it.each([
		[28, false],
		[29, true]
	])('draws a %i-character title a step smaller: %s', (length, long) => {
		expect(TITLE_LONG).toBe(28);
		const root = mount(
			<PageView {...props('campaign', campaign({ heading: 'x'.repeat(length) }))} />
		);
		expect(longOn(root)).toBe(long);
	});

	it.each([
		['card', CARD],
		['letter', LETTER],
		['feature', FEATURE]
	] as const)('steps a long title down in the %s', (_, page) => {
		const root = mount(<PageView {...props('campaign', { ...page, heading: 'x'.repeat(29) })} />);
		expect(longOn(root)).toBe(true);
	});

	it('counts characters as a reader sees them, so 28 flags are not long', () => {
		const flags = '🇨🇦'.repeat(28);
		expect(longOn(mount(<PageView {...props('campaign', campaign({ heading: flags }))} />))).toBe(
			false
		);
	});

	it('counts the title without the spaces at its edges', () => {
		const padded = `  ${'x'.repeat(28)}  `;
		expect(longOn(mount(<PageView {...props('campaign', campaign({ heading: padded }))} />))).toBe(
			false
		);
	});

	it('counts the title it draws, so a long name standing in for an empty heading steps down', () => {
		const named = mount(
			<PageView {...props('campaign', campaign())} pageName={'Winter coat drive '.repeat(2)} />
		);
		expect(longOn(named)).toBe(true);
		const donation = mount(
			<PageView
				{...props('donation_page', defaultDonationPage())}
				org={{ ...props('donation_page', defaultDonationPage()).org, name: 'x'.repeat(19) }}
			/>
		);
		expect(longOn(donation)).toBe(true);
	});
});

describe('the one colour', () => {
	it('seeds the brand colour on the root and nothing else', () => {
		const root = mount(<PageView {...props('campaign', CARD)} />);
		const seeded = root.querySelector<HTMLElement>('[data-donate-root]');
		expect(seeded?.getAttribute('style')).toBe('--donate-primary: #1d6b4f;');
		expect(seeded?.hasAttribute('data-shade')).toBe(false);
		expect(seeded?.hasAttribute('data-palette')).toBe(false);
	});

	// happy-dom resolves no custom property, so the scale is held to the sheet the root renders and
	// the nodes its selector matches.
	it('renders the generated scale for a seeded page, scoped to its own root', () => {
		const host = mount(<PageView {...props('campaign', CARD)} look={{ brandColour: '#1d6b4f' }} />);
		const root = host.querySelector<HTMLElement>('[data-donate-root]');
		const scope = root?.getAttribute('data-brand-scope') ?? '';
		expect(scope).not.toBe('');
		const scale = generateBrandScale('#1d6b4f');
		if (scale === null) throw new Error('no scale');
		expect(root?.querySelector('style')?.textContent).toBe(
			brandScaleCss(brandScopeSelector(scope), scale)
		);
		expect([...document.querySelectorAll(brandScopeSelector(scope))]).toEqual([root]);
	});

	it('renders no scale for a page with no brand colour, so the registry default accent draws', () => {
		const host = mount(<PageView {...props('campaign', CARD)} look={{ brandColour: null }} />);
		expect(host.querySelector('[data-donate-root] style')).toBeNull();
	});

	it('gives two roots on one document their own scales, neither matching the other', () => {
		const host = mount(
			<>
				<PageRoot brandColour="#1d6b4f" layout="plain">
					{null}
				</PageRoot>
				<PageRoot brandColour="#1f6feb" layout="plain">
					{null}
				</PageRoot>
			</>
		);
		const roots = [...host.querySelectorAll<HTMLElement>('[data-donate-root]')];
		const scopes = roots.map((r) => r.getAttribute('data-brand-scope') ?? '');
		expect(new Set(scopes).size).toBe(2);
		for (const [i, root] of roots.entries()) {
			expect([...document.querySelectorAll(brandScopeSelector(scopes[i] ?? ''))]).toEqual([root]);
			expect(root.querySelector('style')?.textContent).toContain(
				generateBrandScale(i === 0 ? '#1d6b4f' : '#1f6feb')?.steps[1]
			);
		}
	});
});

describe('a name’s initials', () => {
	it.each([
		['Hope Foundation', 'HF'],
		['The Hope Fund', 'HF'],
		['Kiva', 'K'],
		['the north side food & coat bank', 'NS'],
		['The', 'T'],
		['  Elm   Street Neighbors ', 'ES'],
		['1% for the Planet', 'FT'],
		['e\u0301lan Vital', 'E\u0301V'],
		['\u00dftra\u00dfe Hilfe', 'SH'],
		['\ufb01rst Aid', 'FA'],
		['\u0627\u0644\u0647\u0644\u0627\u0644', '\u0647'],
		['\u0627\u0644', '\u0627'],
		['\u062c\u0645\u0639\u064a\u0629 \u0627\u0644\u0628\u0631', '\u062c\u200c\u0628'],
		['Hope \u062c\u0645\u0639\u064a\u0629', 'H\u062c'],
		['The 1%', 'T']
	])('%s: reads %s', (name, letters) => {
		expect(initials(name)).toBe(letters);
	});

	it('upper-cases the same in a Turkish-locale browser as on the server', () => {
		const turkish = vi.spyOn(String.prototype, 'toLocaleUpperCase').mockImplementation(function (
			this: string
		) {
			return this.replaceAll('i', '\u0130').toUpperCase();
		});
		onTestFinished(() => turkish.mockRestore());
		expect(initials('iCare Fund')).toBe('IF');
	});

	it('is empty for a name holding no letter', () => {
		expect(initials('1234')).toBe('');
	});
});

describe('the brand colour', () => {
	const seeded = (brandColour: string | null) =>
		mount(<PageView {...props('donation_page', defaultDonationPage())} look={{ brandColour }} />)
			.querySelector<HTMLElement>('[data-donate-root]')
			?.style.getPropertyValue('--donate-primary');

	it('is seeded on the page root', () => {
		expect(seeded('#1d6b4f')).toBe('#1d6b4f');
	});

	it('is seeded nowhere where the organisation has none', () => {
		expect(seeded(null)).toBe('');
	});
});

describe('share', () => {
	it.each([
		['campaign', defaultCampaign(), 'Share this campaign'],
		['donation_page', defaultDonationPage(), 'Share this page']
	] as const)('opens a dialog titled for the page, on the %s', (type, page, title) => {
		const root = mount(<PageView {...props(type, page)} />);
		act(() => shareButton(root)?.click());
		expect(root.querySelector('dialog h2')?.textContent).toBe(title);
	});

	it('copies the page’s address', async () => {
		const writeText = vi.fn(async () => {});
		vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
		onTestFinished(() => {
			vi.unstubAllGlobals();
		});
		const root = mount(<PageView {...props('campaign', defaultCampaign())} />);
		act(() => shareButton(root)?.click());
		const copy = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Copy link');
		await act(async () => copy?.click());
		expect(writeText).toHaveBeenCalledWith('https://give.example.org/coats');
	});
});

describe('the preview', () => {
	it('follows nothing a click lands on', () => {
		const root = mount(<PageView {...props('campaign', FEATURE)} preview />);
		const home = root.querySelector<HTMLAnchorElement>('.ds-site-nav-brand');
		const event = new MouseEvent('click', { bubbles: true, cancelable: true });
		act(() => home?.dispatchEvent(event));
		expect(event.defaultPrevented).toBe(true);
	});

	/** a box standing in for the card, holding a control of its own. */
	const box = (
		<div data-testid="box">
			<button type="button">Donate</button>
		</div>
	);

	it.each([
		['campaign', FEATURE],
		['donation_page', defaultDonationPage()]
	] as const)('gives nothing on the %s outside the donation box a tab stop', (type, page) => {
		const root = mount(<PageView {...props(type, page, { donationBox: box })} preview />);
		const controls = [
			...root.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, summary')
		].filter((control) => control.closest('[inert]') === null);
		expect(controls.length).toBeGreaterThan(0);
		expect(controls.filter((control) => control.getAttribute('tabindex') !== '-1')).toEqual([]);
	});

	it('draws the donation box inert', () => {
		const root = mount(
			<PageView {...props('donation_page', defaultDonationPage(), { donationBox: box })} preview />
		);
		expect(root.querySelector('[data-testid="box"]')?.closest('[inert]')).not.toBeNull();
	});

	it('draws the donation box live outside the preview', () => {
		const root = mount(
			<PageView {...props('donation_page', defaultDonationPage(), { donationBox: box })} />
		);
		expect(root.querySelector('[data-testid="box"]')?.closest('[inert]')).toBeNull();
	});

	it('opens no share dialog', () => {
		const root = mount(<PageView {...props('campaign', defaultCampaign())} preview />);
		const share = shareButton(root);
		expect(share).not.toBeNull();
		act(() => share?.click());
		expect(root.querySelector('dialog')).toBeNull();
	});
});

describe('an ended campaign rendered inside PageView', () => {
	const videos = [video('9bZkp7q19f0', 'Second filmed')];

	it.each([
		['card', CARD],
		['letter', campaign({ ...LETTER, tiers: [], videos })],
		['feature', campaign({ ...FEATURE, videos })]
	] as const)(
		'keeps the %s layout and content while replacing the form landing with the ended notice',
		(layout, page) => {
			const root = mount(
				<PageView
					{...props('campaign', page, {
						ended: true,
						donationBox: <EndedCampaignCard endedOn="December 31" orgName="Northside Neighbors" />
					})}
				/>
			);
			expect(layoutOf(root)).toBe(layout);
			expect(root.querySelector('[data-area="cover"] img')).not.toBeNull();
			expect(root.querySelector('[data-area="story"]')).not.toBeNull();
			expect(root.querySelector('[data-area="goal"]')).not.toBeNull();
			if (layout !== 'card') {
				expect(root.querySelector('[data-area="videos"] figcaption')?.textContent).toBe(
					'Second filmed'
				);
			}
			expect(shareButton(root)).not.toBeNull();
			expect(root.querySelector('.ds-site-nav-link')?.getAttribute('href')).toBe('/');
			expect(root.querySelector('#donate')).toBeNull();
			const card = root.querySelector('.page-ended-card');
			expect(card?.querySelector('h2')?.textContent).toBe('This campaign ended on December 31');
			expect(card?.querySelector('p')?.textContent).toBe('Thank you to everyone who gave.');
			const action = card?.querySelector('a');
			expect(action?.getAttribute('href')).toBe('/');
			expect(action?.textContent).toBe('Donate to Northside Neighbors');
		}
	);

	it('falls back cleanly when endedOn and org.name are null', () => {
		const base = props('campaign', CARD);
		const root = mount(
			<PageView
				{...base}
				ended
				org={{ ...base.org, name: null, info: { ...base.org.info, legalName: null } }}
				donationBox={<EndedCampaignCard endedOn={null} orgName={null} />}
			/>
		);
		expect(root.querySelector('.ds-site-nav-brand')).toBeNull();
		expect(root.querySelector('.ds-site-nav-link')?.getAttribute('href')).toBe('/');
		expect(root.querySelector('#donate')).toBeNull();
		expect(root.querySelector('.page-ended-card h2')?.textContent).toBe('This campaign has ended');
		expect(root.querySelector('.page-ended-card a')?.textContent).toBe('Donate');
		expect(root.querySelector('footer.ds-site-footer-compact')).not.toBeNull();
	});

	it('keeps the ended campaign notice readable in preview while removing tab stops and blocking clicks', () => {
		const root = mount(
			<PageView
				{...props('campaign', CARD, {
					ended: true,
					preview: true,
					donationBox: <EndedCampaignCard endedOn="December 31" orgName="Northside Neighbors" />
				})}
			/>
		);
		const card = root.querySelector('.page-ended-card');
		expect(card).not.toBeNull();
		expect(card?.closest('[inert]')).toBeNull();
		const action = card?.querySelector('a[href="/"]');
		expect(action?.getAttribute('tabindex')).toBe('-1');
		const click = new MouseEvent('click', { bubbles: true, cancelable: true });
		act(() => {
			action?.dispatchEvent(click);
		});
		expect(click.defaultPrevented).toBe(true);
	});
});

describe('PageWithCard prefill forwarding', () => {
	it('forwards prefill to the gift form as open-amount and open-frequency', () => {
		const { donationBox: _box, ...page } = props('donation_page', defaultDonationPage());
		const config = servedConfig('ff000000-0000-4000-8000-000000000001');
		const root = mount(
			<PageWithCard
				{...page}
				config={config}
				reserve={RESERVE_HEIGHTS}
				prefill={{ amount: '50', amountMinor: 5000, frequency: 'monthly' }}
			/>
		);
		expect(elementAttributes(root.querySelector('bg-donate-form'))).toEqual([
			['form', config.formId],
			['open-amount', '50'],
			['open-frequency', 'monthly']
		]);
	});
});
