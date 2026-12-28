import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished } from 'vitest';
import { PageView, type PageViewProps } from '../../donate/page-view';
import type { DonateProfile } from '../../donate/profile';
import { defaultCampaign, defaultDonationPage } from '../../page/defaults';
import { FundraiserPage } from './fundraiser-page';

// the entry card that starts a supporter's fundraiser, mounted on the pages that draw it: its words
// and its press, after a campaign's layout and after the Donation page's own, and nowhere — with
// nothing in its place — while the feature is off. where it stands under the profile head is
// ../../donate/profile-head.dom.spec.tsx.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROFILE: DonateProfile = {
	name: 'Harbor Light',
	taxId: '84-1234567',
	banner: null,
	logo: null,
	mission: 'We keep families housed and fed through the winter.',
	vision: null,
	messages: {
		messages: [
			{ name: 'Maya R.', note: 'Paying it forward.', receivedAt: '2026-11-07T10:00:00.000Z' }
		],
		total: 1,
		next: null
	},
	videos: []
};

const WIRING = {
	now: '2026-11-09T12:00:00.000Z',
	status: 'idle',
	arrived: null,
	onShowMore: () => {}
} as const;

function props(over: Partial<PageViewProps> = {}): PageViewProps {
	return {
		type: 'donation_page',
		page: defaultDonationPage(),
		pageName: null,
		org: {
			name: 'Harbor Light',
			mission: PROFILE.mission,
			vision: null,
			info: {
				legalName: 'Harbor Light',
				ein: '84-1234567',
				addressLines: [],
				email: null,
				socialLinks: []
			}
		},
		look: { brandColour: null },
		sharing: { message: '', url: 'https://give.example.org/donate' },
		goal: null,
		money: { locale: 'en-US', currency: 'USD' },
		donationBox: <div data-testid="box">the donation box</div>,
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

const card = (root: HTMLElement) => root.querySelector<HTMLElement>('.page-fundraise');

/** the sections' areas in source order. */
const areas = (root: HTMLElement) =>
	[...root.querySelectorAll<HTMLElement>('[data-area]')].map((node) => node.dataset.area);

describe('the entry card', () => {
	it('says what a supporter does, and links to /fundraise with one secondary press', () => {
		const root = mount(<PageView {...props({ profile: PROFILE, fundraiserEntry: true })} />);
		const entry = card(root);
		expect(entry?.querySelector('h2')?.textContent).toBe('Raise money for Harbor Light');
		expect(entry?.getAttribute('aria-labelledby')).toBe(entry?.querySelector('h2')?.id);
		expect(entry?.textContent).toContain(
			'Every gift goes straight to Harbor Light, which sends the receipt.'
		);
		expect(entry?.textContent).toContain('Takes about two minutes. No password.');
		const presses = entry?.querySelectorAll('a, button') ?? [];
		expect(presses).toHaveLength(1);
		const start = presses[0];
		expect(start?.textContent).toBe('Start your own campaign');
		expect(start?.getAttribute('href')).toBe('/fundraise');
		expect(start?.className).toContain('ds-btn-secondary');
		expect(root.querySelector('.ds-btn-primary')).toBeNull();
	});

	it('stands after a campaign’s layout, and after the Donation page’s own', () => {
		const campaign = mount(
			<PageView
				{...props({
					type: 'campaign',
					page: { ...defaultCampaign(), heading: 'Winter coat drive' },
					pageName: 'Winter coat drive',
					fundraiserEntry: true
				})}
			/>
		);
		expect(areas(campaign).at(-1)).toBe('fundraise');
		const donation = mount(<PageView {...props({ profile: null, fundraiserEntry: true })} />);
		expect(areas(donation).at(-1)).toBe('fundraise');
	});

	it('draws nothing in its place while supporter campaigns are off', () => {
		const on = mount(<PageView {...props({ profile: PROFILE, fundraiserEntry: true })} />);
		const off = mount(<PageView {...props({ profile: PROFILE, fundraiserEntry: false })} />);
		const absent = mount(<PageView {...props({ profile: PROFILE })} />);
		expect(card(on)).not.toBeNull();
		for (const root of [off, absent]) {
			expect(card(root)).toBeNull();
			expect(root.querySelector('[data-area="fundraise"]')).toBeNull();
			expect(root.innerHTML).not.toContain('/fundraise');
		}
		const campaign = mount(
			<PageView {...props({ type: 'campaign', page: defaultCampaign(), pageName: 'Coats' })} />
		);
		expect(campaign.querySelector('[data-area="fundraise"]')).toBeNull();
	});
});

describe('a supporter’s fundraiser page', () => {
	it('draws on the plain root, its messages as a list', () => {
		const root = mount(
			<FundraiserPage
				fundraiser={{
					title: 'Keep the pantry trucks running',
					story: 'I drive the Thursday route.',
					name: 'Maya Reyes',
					startedAt: '2026-11-02T09:30:00.000Z',
					photoId: null,
					raisedMinor: 324_000,
					goalMinor: 500_000,
					gifts: 41,
					goalReached: false,
					messages: PROFILE.messages
				}}
				org={{ name: 'Harbor Light', taxId: '84-1234567', logo: null }}
				look={{ brandColour: null }}
				money={{ locale: 'en-US', currency: 'USD' }}
				now={WIRING.now}
				sharing={{ message: '', url: 'https://give.example.org/f/keep-the-pantry-trucks' }}
				contact={{ addressLines: [], email: null, socialLinks: [] }}
				fundraiserEntry
				donationBox={<div data-testid="box" />}
				donorMessages={WIRING}
			/>
		);
		expect(root.querySelector<HTMLElement>('[data-donate-root]')?.dataset.layout).toBe('plain');
		const messages = root.querySelector<HTMLElement>('[data-area="messages"]');
		expect(messages).not.toBeNull();
		expect(messages?.dataset.shape).toBe('list');
	});
});
