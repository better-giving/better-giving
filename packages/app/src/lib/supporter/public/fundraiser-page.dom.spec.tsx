import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished } from 'vitest';
import {
	FundraiserEndedPage,
	FundraiserNotFoundPage,
	FundraiserPage,
	FundraiserPageWithCard,
	type FundraiserPageViewProps,
	firstName
} from './fundraiser-page';
import {
	hydrateUpgraded,
	RESERVE,
	RESERVE_HEIGHTS,
	STEP_MARKUP,
	servedConfig
} from '../../donate/hydrate-form.testing';
import type { EndedFundraiserView, LiveFundraiserView } from './types';

// a supporter's fundraiser at /f/<slug>, mounted in each answer the public read gives and each
// state a live one is in: part way, just started, past its goal, ended, and hidden as a visitor
// meets it. how any of it looks is the stylesheet's and a person's looking at it.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = '2026-11-11T15:00:00.000Z';
const FORM_ID = 'ff000000-0000-4000-8000-000000000007';

const PART_WAY: LiveFundraiserView = {
	title: 'Keep the pantry trucks running this winter',
	story:
		'I drive the Thursday route for Harbor Light’s pantry.\n\nMy goal is $5,000, enough to cover the winter.',
	name: 'Maya Reyes',
	namePhotoId: null,
	startedAt: '2026-11-02T09:30:00.000Z',
	photoId: '0192a4c1-0000-7000-8000-000000000001',
	raisedMinor: 324_000,
	goalMinor: 500_000,
	gifts: 41,
	goalReached: false,
	messages: {
		messages: [
			{
				name: 'Priya S.',
				note: 'Matching my coworkers’ gifts.',
				receivedAt: '2026-11-11T08:00:00Z'
			}
		],
		total: 1,
		next: null
	}
};

const JUST_STARTED: LiveFundraiserView = {
	...PART_WAY,
	title: 'Birthday pantry drive',
	name: 'Jo Okafor',
	startedAt: '2026-11-11T07:00:00.000Z',
	photoId: null,
	raisedMinor: 0,
	goalMinor: 100_000,
	gifts: 0,
	messages: null
};

const MET: LiveFundraiserView = {
	...PART_WAY,
	raisedMinor: 542_000,
	gifts: 63,
	goalReached: true
};

const WIRING = { now: NOW, status: 'idle', arrived: null, onShowMore: () => {} } as const;

function props(
	fundraiser: LiveFundraiserView,
	over: Partial<FundraiserPageViewProps> = {}
): FundraiserPageViewProps {
	return {
		fundraiser,
		org: {
			name: 'Harbor Light',
			taxId: '84-1234567',
			logo: { imageId: 'logo-1', width: 400, height: 400 }
		},
		look: { brandColour: '#1d6b4f' },
		money: { locale: 'en-US', currency: 'USD' },
		now: NOW,
		sharing: { message: '', url: 'https://give.example.org/f/keep-the-pantry-trucks-7k2p' },
		contact: {
			addressLines: ['2200 Lake Avenue', 'Cleveland, Ohio'],
			website: null,
			email: 'hello@harborlight.example',
			socialLinks: []
		},
		fundraiserEntry: true,
		donationBox: <div data-testid="box">the donation box</div>,
		donorMessages: WIRING,
		...over
	};
}

function mount(tree: ReactNode): HTMLElement {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	act(() => root.render(tree));
	onTestFinished(() => {
		act(() => root.unmount());
		host.remove();
	});
	return host;
}

const bar = (root: HTMLElement) => root.querySelector<HTMLElement>('[role="progressbar"]');
const text = (root: HTMLElement) => root.textContent ?? '';
/** where Donate in the site nav leads. */
const donateLink = (root: HTMLElement) =>
	root.querySelector('.ds-site-nav-link')?.getAttribute('href') ?? null;

describe('a live fundraiser, part way', () => {
	it('draws the title and the supporter’s byline', () => {
		const root = mount(<FundraiserPage {...props(PART_WAY)} />);
		expect(root.querySelector('h1')?.textContent).toBe(PART_WAY.title);
		expect(root.querySelectorAll('h1')).toHaveLength(1);
		const avatar = root.querySelector('.fundraiser-byline > .ds-avatar');
		expect(avatar?.getAttribute('aria-hidden')).toBe('true');
		expect(avatar?.textContent).toBe('MR');
		expect(root.querySelector('.fundraiser-by')?.textContent).toBe(
			'Maya ReyesStarted this campaign on Nov 2, 2026'
		);
	});

	it('draws the supporter’s own photo over their initials in the byline, and the initials alone without one', () => {
		const avatar = (over: Partial<LiveFundraiserView>) =>
			mount(<FundraiserPage {...props({ ...PART_WAY, ...over })} />).querySelector(
				'.fundraiser-byline .ds-avatar'
			);
		expect(avatar({})?.querySelector('img')).toBeNull();
		const pictured = avatar({ namePhotoId: 'img-1' });
		expect(pictured?.textContent).toBe('MR');
		expect(pictured?.querySelector('img')?.getAttribute('src')).toBe('/image/img-1');
	});

	it('states the figure, the goal and the gift count, and lists no gift’s amount', () => {
		const root = mount(<FundraiserPage {...props(PART_WAY)} />);
		expect(root.querySelector('.fundraiser-figures')?.textContent).toBe(
			'$3,240 raised of $5,000 goal'
		);
		expect(root.querySelector('.fundraiser-raised-note')?.textContent).toBe('41 gifts');
		expect(text(root)).not.toContain('Goal reached');
		expect(text(root)).not.toContain('No gifts yet');
		expect(text(root)).not.toContain('Gifts are still open');
	});

	it('shows only the raised figure and gift count when the campaign has no goal', () => {
		const root = mount(
			<FundraiserPage {...props({ ...PART_WAY, goalMinor: null, goalReached: false })} />
		);
		expect(root.querySelector('.fundraiser-figures')?.textContent).toBe('$3,240 raised');
		expect(bar(root)).toBeNull();
		expect(text(root)).not.toContain('Goal reached');
		expect(root.querySelector('.fundraiser-raised-note')?.textContent).toBe('41 gifts');
		expect(text(root)).not.toContain('Gifts are still open');
	});

	it('counts a single gift as one', () => {
		const root = mount(<FundraiserPage {...props({ ...PART_WAY, gifts: 1 })} />);
		expect(root.querySelector('.fundraiser-raised-note')?.textContent).toBe('1 gift');
	});

	it.each([
		['12 days left', '2026-11-24T00:00:00.000Z'],
		['3 hours left', '2026-11-11T18:30:00.000Z'],
		['Less than an hour left', '2026-11-11T15:45:00.000Z']
	])('shows the countdown %s on its own line when a planned end date is set', (words, endsAt) => {
		const root = mount(<FundraiserPage {...props({ ...PART_WAY, endsAt })} />);
		expect(
			[...root.querySelectorAll('.fundraiser-raised-note')].map((note) => note.textContent)
		).toEqual(['41 gifts', words]);
	});

	it('draws the registry’s bar at the floored percent, named, its label out of the reading', () => {
		const root = mount(<FundraiserPage {...props(PART_WAY)} />);
		const track = bar(root);
		expect(track?.getAttribute('aria-label')).toBe('Amount raised');
		expect(track?.getAttribute('aria-valuemin')).toBe('0');
		expect(track?.getAttribute('aria-valuemax')).toBe('100');
		expect(track?.getAttribute('aria-valuenow')).toBe('64');
		expect(track?.getAttribute('aria-valuetext')).toBe('64% of goal');
		const label = root.querySelector('.ds-progress-label');
		expect(label?.textContent).toBe('64%');
		expect(label?.getAttribute('aria-hidden')).toBe('true');
	});

	it('stands the box ahead of the story, then who the gift supports, named for the supporter', () => {
		const root = mount(<FundraiserPage {...props(PART_WAY)} />);
		const areas = [...root.querySelectorAll<HTMLElement>('.fundraiser-layout > [data-area]')].map(
			(node) => node.dataset.area
		);
		expect(areas).toEqual(['who', 'side', 'more']);
		const box = root.querySelector('section.page-box');
		expect(box?.getAttribute('aria-label')).toBe("Give to Maya's campaign");
		expect(box?.querySelectorAll('[data-testid="box"]')).toHaveLength(1);
		const name = root.querySelector('.fundraiser-recipient a');
		expect(name?.textContent).toBe('Harbor Light');
		expect(name?.getAttribute('href')).toBe('/');
	});

	it('tells the story under the supporter’s first name, a paragraph per blank line', () => {
		const root = mount(<FundraiserPage {...props(PART_WAY)} />);
		const story = root.querySelector('[data-area="story"]');
		expect(story?.querySelector('h2')?.textContent).toBe('Story by Maya');
		expect(story?.querySelectorAll('.fundraiser-story > p')).toHaveLength(2);
	});

	it('opens a link in the story at the address it names', () => {
		const story = JSON.stringify({
			type: 'doc',
			content: [
				{
					type: 'paragraph',
					content: [
						{
							type: 'text',
							text: 'Race map',
							marks: [{ type: 'link', attrs: { href: 'https://example.org/map' } }]
						}
					]
				}
			]
		});
		const root = mount(<FundraiserPage {...props({ ...PART_WAY, story })} />);
		const link = root.querySelector('.fundraiser-story a');
		expect(link?.textContent).toBe('Race map');
		expect(link?.getAttribute('href')).toBe('https://example.org/map');
	});

	it('opens a share dialog titled for the fundraiser from the site nav', () => {
		const root = mount(<FundraiserPage {...props(PART_WAY)} />);
		act(() => root.querySelector<HTMLButtonElement>('header button[aria-label="Share"]')?.click());
		expect(root.querySelector('dialog h2')?.textContent).toBe('Share this campaign');
	});

	it('closes on the way to start one, past the story, while the feature is on', () => {
		const root = mount(<FundraiserPage {...props(PART_WAY)} />);
		const start = root.querySelector<HTMLAnchorElement>('main ~ .page-end a[href="/fundraise"]');
		expect(start).not.toBeNull();
	});

	it('heads the page with the site nav', () => {
		const root = mount(<FundraiserPage {...props(PART_WAY)} />);
		const nav = root.querySelector('.ds-site-nav');
		const brand = nav?.querySelector('.ds-site-nav-brand');
		expect(brand?.textContent).toBe('Harbor Light');
		expect(brand?.querySelector('img')?.getAttribute('src')).toBe('/image/logo-1');
		expect(root.querySelector('main')?.id).toBe('main');
	});

	it('ends on the site footer: the legal block once, then the ways to reach the organisation', () => {
		const root = mount(<FundraiserPage {...props(PART_WAY)} />);
		const feet = root.querySelectorAll('footer');
		expect(feet).toHaveLength(1);
		expect([...(feet[0]?.querySelectorAll('p') ?? [])].map((p) => p.textContent)).toEqual([
			'Harbor Light',
			'EIN 84-1234567',
			'2200 Lake Avenue, Cleveland, Ohio'
		]);
		expect(feet[0]?.textContent).not.toContain('·');
		expect(feet[0]?.querySelector('a[href="mailto:hello@harborlight.example"]')).not.toBeNull();
		expect(feet[0]?.querySelector('a[href="/fundraise"]')).toBeNull();
	});

	it('calls a supporter by the whole name where its first word is a title or an initial', () => {
		expect(firstName('  Maya Reyes ')).toBe('Maya');
		expect(firstName('Dr. Maya Reyes')).toBe('Dr. Maya Reyes');
		expect(firstName('Mrs Okafor')).toBe('Mrs Okafor');
		expect(firstName('J. Robert Reyes')).toBe('J. Robert Reyes');
		expect(firstName('Drew Okafor')).toBe('Drew');
		const root = mount(<FundraiserPage {...props({ ...PART_WAY, name: 'Dr. Maya Reyes' })} />);
		expect(root.querySelector('[data-area="story"] h2')?.textContent).toBe(
			'Story by Dr. Maya Reyes'
		);
		expect(text(root)).not.toContain("Dr.'s");
	});

	it('names no one as who the gift supports where the organisation has no name set', () => {
		const base = props(PART_WAY);
		const root = mount(<FundraiserPage {...base} org={{ ...base.org, name: null }} />);
		expect(root.querySelector('.fundraiser-recipient')).toBeNull();
		expect(root.querySelector('section.page-box')).not.toBeNull();
	});

	it('draws no way to start one while supporter campaigns are off', () => {
		const root = mount(<FundraiserPage {...props(PART_WAY, { fundraiserEntry: false })} />);
		expect(root.querySelector('a[href="/fundraise"]')).toBeNull();
		expect(root.querySelector('.page-end')).toBeNull();
	});
});

describe('staff’s preview', () => {
	const notice = (root: HTMLElement) => root.querySelector<HTMLElement>('.ds-notice-card');
	const preview = (staffNotice: FundraiserPageViewProps['staffNotice']) =>
		mount(<FundraiserPage {...props(PART_WAY, { donationBox: null, staffNotice })} />);

	it('says over the title of a hidden page what a visitor sees instead', () => {
		const root = preview({ hidden: true, note: null });
		const card = notice(root);
		const title = card?.querySelector('.ds-notice-card-title');
		expect(title?.textContent).toBe('Hidden from visitors');
		expect(card?.getAttribute('aria-labelledby')).toBe(title?.id);
		expect(card?.hasAttribute('role')).toBe(false);
		expect(
			[...(card?.querySelectorAll('.ds-notice-card-body > p') ?? [])].map((p) => p.textContent)
		).toEqual(['Visitors see “This page is not taking gifts right now.” instead of this page.']);
		const order = [...root.querySelectorAll('.ds-notice-card, h1')].map((node) => node.tagName);
		expect(order).toEqual(['SECTION', 'H1']);
	});

	it('gives staff’s note word for word on its own line', () => {
		const root = preview({ hidden: true, note: 'Please take out the phone number.' });
		const lines = [...(notice(root)?.querySelectorAll('.ds-notice-card-body > p') ?? [])];
		expect(lines.map((p) => p.textContent)).toEqual([
			'Visitors see “This page is not taking gifts right now.” instead of this page.',
			'Note for the supporter: Please take out the phone number.'
		]);
	});

	it('writes the note as text, never as markup', () => {
		const note = '<b>Call</b> <img src=x onerror="alert(1)"> us';
		const root = preview({ hidden: true, note });
		const line = notice(root)?.querySelectorAll('.ds-notice-card-body > p')[1];
		expect(line?.textContent).toBe(`Note for the supporter: ${note}`);
		expect(line?.children).toHaveLength(0);
	});

	it('says over the title of a page not yet published that it is not public, and dates nothing', () => {
		const root = mount(
			<FundraiserPage
				{...props(
					{ ...PART_WAY, startedAt: null },
					{ donationBox: null, staffNotice: { hidden: false, pending: true, note: null } }
				)}
			/>
		);
		const card = notice(root);
		expect(card?.querySelector('.ds-notice-card-title')?.textContent).toBe('Not published yet');
		expect(card?.textContent).toContain(
			'visitors see “This page is not taking gifts right now.” instead of this page.'
		);
		expect(root.querySelector('.fundraiser-by')?.textContent).toBe('Maya Reyes');
		expect(text(root)).not.toContain('Started this campaign');
	});

	it('draws the share button and opens nothing on a press', () => {
		const root = preview({ hidden: true, note: null });
		const share = root.querySelector<HTMLButtonElement>('button[aria-label="Share"]');
		expect(share).not.toBeNull();
		act(() => share?.click());
		expect(root.querySelector('dialog')).toBeNull();
	});

	it('draws no donation landmark where the preview hands no box', () => {
		const root = preview({ hidden: true, note: null });
		expect(root.querySelector('section.page-box')).toBeNull();
		expect(root.querySelector('[aria-label^="Give to"]')).toBeNull();
	});

	it('draws nothing over a page visitors can see, nor where no notice is passed', () => {
		for (const root of [preview({ hidden: false, note: 'left from before' }), preview(undefined)]) {
			expect(notice(root)).toBeNull();
			expect(text(root)).not.toContain('Hidden from visitors');
			expect(text(root)).not.toContain('left from before');
		}
	});
});

describe('the photo', () => {
	it('stands in its 16:9 block where there is one', () => {
		const root = mount(<FundraiserPage {...props(PART_WAY)} />);
		const photo = root.querySelector('.fundraiser-photo img');
		expect(photo?.getAttribute('src')).toBe(`/image/${PART_WAY.photoId}`);
	});

	it('leaves no block where there is none', () => {
		const root = mount(<FundraiserPage {...props({ ...PART_WAY, photoId: null })} />);
		expect(root.querySelector('.fundraiser-photo')).toBeNull();
		expect(root.querySelector('[data-area="photo"]')).toBeNull();
	});
});

describe('messages from donors', () => {
	it('draws the section with one message or more', () => {
		const root = mount(<FundraiserPage {...props(PART_WAY)} />);
		expect(text(root)).toContain('Messages from donors');
		expect(text(root)).toContain('Matching my coworkers’ gifts.');
	});

	it('draws nothing where there is none', () => {
		const none = mount(<FundraiserPage {...props({ ...PART_WAY, messages: null })} />);
		const empty = mount(
			<FundraiserPage
				{...props({ ...PART_WAY, messages: { messages: [], total: 0, next: null } })}
			/>
		);
		for (const root of [none, empty]) expect(text(root)).not.toContain('Messages from donors');
	});
});

describe('a fundraiser just started', () => {
	it('reads $0, starts the bar empty, invites the first gift, and draws no messages', () => {
		const root = mount(<FundraiserPage {...props(JUST_STARTED)} />);
		expect(root.querySelector('.fundraiser-figures')?.textContent).toBe('$0 raised of $1,000 goal');
		expect(bar(root)?.getAttribute('aria-valuenow')).toBe('0');
		expect(bar(root)?.getAttribute('aria-valuetext')).toBe('0% of goal');
		expect(text(root)).toContain('No gifts yet. Yours could be the first.');
		const recipient = root.querySelector('.fundraiser-recipient');
		expect(recipient?.textContent).toBe('Your gift supports Harbor Light');
		expect(recipient?.querySelector('a')?.getAttribute('href')).toBe('/');
		expect(text(root)).not.toContain('Messages from donors');
		expect(root.querySelector('.fundraiser-by-when')?.textContent).toBe(
			'Started this campaign today'
		);
		expect(root.querySelector('[data-testid="box"]')).not.toBeNull();
	});
});

describe('a fundraiser past its goal', () => {
	it('says the goal is reached and lets the label pass 100% while the value stops', () => {
		const root = mount(<FundraiserPage {...props(MET)} />);
		expect(text(root)).toContain('Goal reached');
		expect(bar(root)?.getAttribute('aria-valuenow')).toBe('100');
		expect(bar(root)?.getAttribute('aria-valuetext')).toBe('108% of goal');
		expect(root.querySelector('.ds-progress-label')?.textContent).toBe('108%');
		expect(
			[...root.querySelectorAll('.fundraiser-raised-note')].map((note) => note.textContent)
		).toEqual(['63 gifts', 'Thank you. Gifts are still open.']);
		expect(root.querySelector('[data-testid="box"]')).not.toBeNull();
	});
});

describe('an ended fundraiser', () => {
	const ENDED: EndedFundraiserView = {
		title: 'Keep the pantry trucks running this winter',
		story: PART_WAY.story,
		name: 'Maya Reyes',
		namePhotoId: null,
		startedAt: PART_WAY.startedAt ?? NOW,
		photoId: PART_WAY.photoId,
		raisedMinor: 542_000,
		goalMinor: 500_000,
		gifts: 63,
		goalReached: true,
		messages: PART_WAY.messages,
		endedOn: '2027-03-01'
	};

	function ended(fundraiser = ENDED) {
		return mount(
			<FundraiserEndedPage
				fundraiser={fundraiser}
				org={{ name: 'Harbor Light', taxId: '84-1234567', logo: null }}
				look={{ brandColour: '#1d6b4f' }}
				money={{ locale: 'en-US', currency: 'USD' }}
				now={NOW}
				sharing={{ message: ENDED.title, url: 'https://give.example.org/f/keep-the-pantry-trucks' }}
				contact={{
					addressLines: ['2 Pier Road', 'Halifax, NS'],
					website: null,
					email: null,
					socialLinks: []
				}}
				donorMessages={WIRING}
			/>
		);
	}

	it('keeps the organisation link without claiming anyone gave when the campaign ended with no gifts', () => {
		const root = ended({ ...ENDED, gifts: 0, raisedMinor: 0, goalReached: false, messages: null });
		const preview = mount(
			<FundraiserPage
				{...props(JUST_STARTED)}
				donationBox={null}
				staffNotice={{ hidden: false, note: null, endedOn: ENDED.endedOn }}
			/>
		);
		for (const page of [root, preview]) {
			expect(text(page)).toContain('This campaign ended on Mar 1, 2027');
			expect(text(page)).toContain('0 gifts');
			expect(text(page)).not.toContain('Gifts went to');
			expect(text(page)).not.toContain('Thank you to everyone who gave.');
		}
		const link = root.querySelector('.fundraiser-ended-box a');
		expect(link?.textContent).toBe('Donate to Harbor Light');
		expect(link?.getAttribute('href')).toBe('/');
	});

	it('keeps story, photo, raised total, Share and messages while stating the ended date', () => {
		const root = ended();
		expect(root.querySelector('.ds-site-nav-brand')?.textContent).toBe('Harbor Light');
		expect(root.querySelector('header button[aria-label="Share"]')).not.toBeNull();
		expect(root.querySelector('h1')?.textContent).toBe(ENDED.title);
		expect(root.querySelector('.fundraiser-ended-title')?.textContent).toBe(
			'This campaign ended on Mar 1, 2027'
		);
		expect(root.querySelector('time.fundraiser-ended-date')?.getAttribute('datetime')).toBe(
			'2027-03-01'
		);
		expect(text(root)).toContain('Thank you to everyone who gave.');
		expect(root.querySelector('.fundraiser-figures')?.textContent).toBe(
			'$5,420 raised of $5,000 goal'
		);
		expect(bar(root)?.getAttribute('aria-valuenow')).toBe('100');
		expect(text(root)).not.toContain('Gifts are still open');
		expect(text(root)).toContain('Story by Maya');
		expect(text(root)).toContain('Matching my coworkers’ gifts.');
		expect(root.querySelector('.fundraiser-recipient')?.textContent).toBe(
			'Gifts went to Harbor Light'
		);
	});

	it('shows both hidden and ended notices on a hidden ended staff preview and uses past-tense recipient copy', () => {
		const root = mount(
			<FundraiserPage
				{...props({ ...PART_WAY, endsAt: '2027-03-02T07:59:59.999Z' })}
				donationBox={null}
				staffNotice={{
					hidden: true,
					note: 'Duplicate page',
					pending: false,
					endedOn: '2027-03-01'
				}}
			/>
		);
		expect(text(root)).toContain('Hidden from visitors');
		expect(text(root)).toContain('This campaign ended on Mar 1, 2027');
		expect(text(root)).not.toContain('days left');
		expect(root.querySelector('.fundraiser-recipient')?.textContent).toBe(
			'Gifts went to Harbor Light'
		);
	});

	it('takes no gift: the way on is Donate to the organisation, and there is no box', () => {
		const root = ended();
		const on = root.querySelector('.fundraiser-ended-box a');
		expect(on?.textContent).toBe('Donate to Harbor Light');
		expect(on?.getAttribute('href')).toBe('/');
		expect(root.querySelector('.page-box, [data-donate-root] [data-donate-root], form')).toBeNull();
	});

	it('closes on the site footer stating the organisation’s legal details, as the live page does', () => {
		const footer = ended().querySelector('footer.ds-site-footer-compact');
		expect([...(footer?.querySelectorAll('p') ?? [])].map((p) => p.textContent)).toEqual([
			'Harbor Light',
			'EIN 84-1234567',
			'2 Pier Road, Halifax, NS'
		]);
		expect(footer?.textContent).not.toContain('·');
	});
});

describe('a hidden, pending or unknown fundraiser, as a visitor meets it', () => {
	it('is the plain notice an unknown address gets, with no title, name or total anywhere', () => {
		const root = mount(<FundraiserNotFoundPage />);
		expect(text(root)).toBe('This page is not taking gifts right now.');
		const markup = root.innerHTML;
		for (const leak of [PART_WAY.title, 'Maya', '$3,240', '5,000', 'Harbor Light']) {
			expect(markup).not.toContain(leak);
		}
		expect(root.querySelector('a, h1, [role="progressbar"]')).toBeNull();
	});
});

describe('a live fundraiser with its gift form', () => {
	it('mounts the one form for the fundraiser’s own row in its box, and none of the form’s steps', () => {
		const { donationBox: _box, ...page } = props(PART_WAY);
		const root = mount(
			<FundraiserPageWithCard {...page} config={servedConfig(FORM_ID)} reserve={RESERVE_HEIGHTS} />
		);
		const forms = root.querySelectorAll('[data-area="box"] bg-donate-form');
		expect(forms).toHaveLength(1);
		expect(forms[0]?.getAttribute('form')).toBe(FORM_ID);
		expect(root.querySelectorAll('bg-donate-form')).toHaveLength(1);
		expect(forms[0]?.childNodes).toHaveLength(0);
		expect(root.querySelector(STEP_MARKUP)).toBeNull();
	});

	it('leads Donate in the site nav to the top of its box', () => {
		const { donationBox: _box, ...page } = props(PART_WAY);
		const root = mount(
			<FundraiserPageWithCard {...page} config={servedConfig(FORM_ID)} reserve={RESERVE_HEIGHTS} />
		);
		expect(root.querySelector('[data-area="box"] > :first-child')).toBe(
			root.querySelector(donateLink(root) ?? '')
		);
	});

	it('hydrates over the server’s html with no mismatch, then mounts the form in its box', async () => {
		const { donationBox: _box, ...page } = props(PART_WAY);
		const { served, host, recovered, complained } = await hydrateUpgraded(
			<FundraiserPageWithCard {...page} config={servedConfig(FORM_ID)} reserve={RESERVE_HEIGHTS} />
		);
		expect(served.querySelector('bg-donate-form')).toBeNull();
		expect(served.querySelector(`[data-area="box"] ${RESERVE}`)?.getAttribute('role')).toBe(
			'status'
		);
		expect(recovered).toEqual([]);
		expect(complained).not.toHaveBeenCalled();
		expect(host.querySelector(RESERVE)).toBeNull();
		expect(host.querySelector('[data-area="box"] bg-donate-form')?.getAttribute('form')).toBe(
			FORM_ID
		);
	});

	it('shows the inline share card with the fundraiser’s public address after a gift', () => {
		const { donationBox: _box, ...page } = props(PART_WAY, {
			sharing: {
				message: 'Keep the pantry trucks running this winter',
				url: 'https://give.example.org/f/keep-the-pantry-trucks-7k2p'
			}
		});
		const root = mount(
			<FundraiserPageWithCard {...page} config={servedConfig(FORM_ID)} reserve={RESERVE_HEIGHTS} />
		);
		act(() => {
			const element = root.querySelector('bg-donate-form');
			if (element === null) throw new Error('expected bg-donate-form');
			element.dispatchEvent(
				new CustomEvent('bg-donate:success', { bubbles: true, composed: true })
			);
		});
		const card = [...root.querySelectorAll('section')].find((section) => {
			const heading = document.getElementById(section.getAttribute('aria-labelledby') ?? '');
			return heading?.textContent === 'Share this campaign';
		});
		expect(card).toBeDefined();
		if (!card) throw new Error('expected share card');
		const link = card.querySelector('a[href^="https://x.com/"]');
		expect(link).not.toBeNull();
		if (!link) throw new Error('expected X share link');
		expect(link.getAttribute('href')).toBe(
			'https://x.com/intent/tweet?text=Keep%20the%20pantry%20trucks%20running%20this%20winter&url=https%3A%2F%2Fgive.example.org%2Ff%2Fkeep-the-pantry-trucks-7k2p'
		);
	});
});
