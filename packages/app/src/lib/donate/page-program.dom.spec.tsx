import type { FeeRules, FormConfig } from '@better-giving/form/v1';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { defaultCampaign, defaultDonationPage } from '../page/defaults';
import {
	elementAttributes,
	hydrateUpgraded,
	RESERVE,
	RESERVE_HEIGHTS,
	STEP_MARKUP
} from './hydrate-form.testing';
import { PageWithCard, type PageWithCardProps } from './page-with-card';
import type { DonateProfile } from './profile';

// the Donation page's gift form, through `PageWithCard` in ./page-with-card.tsx: the one form the
// page mounts, the preview's own definition of it over the draft, and the program left to the
// form's own Program select.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const element = vi.hoisted(() => ({
	createFormRuntime: vi.fn(
		(_origin: string, _doc: Document, loadConfig: (id: string) => Promise<unknown>) => ({
			loadConfig
		})
	),
	defineDonateForm: vi.fn()
}));
vi.mock('@better-giving/form/element', () => element);
// `restoreMocks` in vitest.config.ts restores spies and leaves these `vi.fn` counts standing
beforeEach(() => vi.clearAllMocks());

const FEE_RULES: FeeRules = {
	card: { percent: 0.029, fixedMinor: 30 },
	apple_pay: { percent: 0.029, fixedMinor: 30 },
	google_pay: { percent: 0.029, fixedMinor: 30 },
	ach: { percent: 0.008, fixedMinor: 0, capMinor: 500 },
	paypal: { percent: 0.0349, fixedMinor: 49 },
	venmo: { percent: 0.0349, fixedMinor: 49 },
	daf: { percent: 0.029, fixedMinor: 0, roundUpMinor: 100 },
	crypto: { percent: 0.01, fixedMinor: 0 },
	stock: { percent: 0, fixedMinor: 0 },
	ira_qcd: { percent: 0, fixedMinor: 0 }
};

const PROGRAMS = [
	{ id: 'prog-food', name: 'Food pantry' },
	{ id: 'prog-coats', name: 'Winter coats' }
];

/** a form carrying no program at all. */
const NO_PROGRAM: FormConfig = {
	formId: 'ff000000-0000-4000-8000-000000000001',
	providers: [{ name: 'stripe', publishableKey: 'pk_test_spec' }],
	currencies: [
		{
			code: 'USD',
			suggestedAmountsMinor: [1000, 2500, 5000],
			feeRules: FEE_RULES
		}
	],
	minAmountMinor: 500,
	maxAmountMinor: 500000,
	frequencies: ['one_time', 'monthly'],
	paymentMethods: ['card'],
	feeCoverage: 'optional',
	locale: 'en-US',
	orgLegalName: 'Northside Neighbors',
	ein: '84-2913377',
	deductibilityStatement: 'Northside Neighbors is a 501(c)(3).',
	altchaChallengeUrl: '/api/v1/forms/frm_1/challenge'
};

const CONFIG: FormConfig = { ...NO_PROGRAM, program: { mode: 'choice', options: PROGRAMS } };

/** the profile head every Donation page is handed, with one video, so it draws the letter. */
const PROFILE: DonateProfile = {
	name: 'Northside Neighbors',
	taxId: '84-2913377',
	banner: { src: '/image/banner-1' },
	logo: null,
	mission: 'We keep families housed and fed through the winter.',
	vision: null,
	messages: { messages: [], total: 0, next: null },
	videos: [
		{
			videoId: 'dQw4w9WgXc1',
			title: 'A winter night with the pantry crew',
			durationSeconds: 192,
			posterUrl: '/images/poster-1'
		}
	],
	ways: []
};

/** the Donation page with its gift form, on the served config `config`. */
function donationPageTree(config: FormConfig, over: Partial<PageWithCardProps> = {}) {
	return (
		<PageWithCard
			config={config}
			reserve={RESERVE_HEIGHTS}
			type="donation_page"
			page={defaultDonationPage()}
			profile={PROFILE}
			pageName={null}
			org={{
				name: 'Northside Neighbors',
				mission: null,
				vision: null,
				info: {
					legalName: 'Northside Neighbors',
					ein: '84-2913377',
					addressLines: ['40 Elm Street', 'Easton, PA 18042'],
					website: null,
					email: null,
					socialLinks: []
				}
			}}
			look={{ brandColour: null }}
			sharing={{ message: '', url: 'https://give.example.org/donate' }}
			goal={null}
			money={{ locale: config.locale, currency: config.currencies[0].code }}
			{...over}
		/>
	);
}

function donationPage(config: FormConfig, over: Partial<PageWithCardProps> = {}) {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const mounted = createRoot(host);
	act(() => {
		mounted.render(donationPageTree(config, over));
	});
	onTestFinished(() => {
		act(() => {
			mounted.unmount();
		});
		host.remove();
	});
	return host;
}

function form(root: HTMLElement): HTMLElement {
	const all = root.querySelectorAll<HTMLElement>('bg-donate-form');
	expect(all).toHaveLength(1);
	return all[0] as HTMLElement;
}

describe('the Donation page’s gift form', () => {
	it('mounts the one form for the page’s row in the box, and draws none of the form’s steps', () => {
		const root = donationPage(NO_PROGRAM);
		const box = root.querySelector('[data-area="box"]');
		expect(box?.contains(form(root))).toBe(true);
		expect(elementAttributes(form(root))).toEqual([['form', NO_PROGRAM.formId]]);
		expect(form(root).childNodes).toHaveLength(0);
		expect(root.querySelector(STEP_MARKUP)).toBeNull();
		expect(element.defineDonateForm).not.toHaveBeenCalled();
	});

	it('defines the form over the draft’s config in the preview, inert', async () => {
		const root = donationPage(CONFIG, { preview: true });
		expect(form(root).closest('[inert]')).not.toBeNull();
		await act(async () => {
			await vi.waitFor(() => expect(element.defineDonateForm).toHaveBeenCalledOnce());
		});
		expect(element.createFormRuntime.mock.calls[0]?.[0]).toBe(window.location.origin);
		await expect(element.createFormRuntime.mock.calls[0]?.[2]?.(CONFIG.formId)).resolves.toBe(
			CONFIG
		);
	});

	it('hydrates over the server’s html with no mismatch, and leaves the program to the form', async () => {
		const { served, host, recovered, complained } = await hydrateUpgraded(donationPageTree(CONFIG));
		expect(served.querySelector('bg-donate-form')).toBeNull();
		expect(served.querySelector(`[data-area="box"] ${RESERVE}`)?.getAttribute('role')).toBe(
			'status'
		);
		expect(recovered).toEqual([]);
		expect(complained).not.toHaveBeenCalled();
		expect(host.querySelector(RESERVE)).toBeNull();
		expect(elementAttributes(form(host))).toEqual([['form', CONFIG.formId]]);
	});
});

describe('the share card after a gift', () => {
	const emitSuccess = (root: HTMLElement) =>
		act(() => {
			form(root).dispatchEvent(
				new CustomEvent('bg-donate:success', { bubbles: true, composed: true })
			);
		});

	const shareSection = (root: HTMLElement, title: string) =>
		[...root.querySelectorAll('section')].find((section) => {
			const heading = document.getElementById(section.getAttribute('aria-labelledby') ?? '');
			return heading?.textContent === title;
		}) ?? null;

	it('names the card for a campaign and links its public address', () => {
		const root = donationPage(NO_PROGRAM, {
			type: 'campaign',
			page: defaultCampaign(),
			profile: undefined,
			pageName: 'Winter coat drive',
			sharing: { message: 'Winter coat drive', url: 'https://give.example.org/coats' }
		});
		emitSuccess(root);
		const card = shareSection(root, 'Share this campaign');
		expect(card).not.toBeNull();
		if (!card) throw new Error('expected share card');
		const link = card.querySelector('a[href^="https://x.com/"]');
		expect(link).not.toBeNull();
		if (!link) throw new Error('expected X share link');
		expect(link.getAttribute('href')).toBe(
			'https://x.com/intent/tweet?text=Winter%20coat%20drive&url=https%3A%2F%2Fgive.example.org%2Fcoats'
		);
	});

	it('names the card for the Donation page and links its public address', () => {
		const root = donationPage(NO_PROGRAM, {
			sharing: {
				message: 'Donate to Northside Neighbors',
				url: 'https://give.example.org/donate'
			}
		});
		emitSuccess(root);
		const card = shareSection(root, 'Share this page');
		expect(card).not.toBeNull();
		if (!card) throw new Error('expected share card');
		const link = card.querySelector('a[href^="https://x.com/"]');
		expect(link).not.toBeNull();
		if (!link) throw new Error('expected X share link');
		expect(link.getAttribute('href')).toBe(
			'https://x.com/intent/tweet?text=Donate%20to%20Northside%20Neighbors&url=https%3A%2F%2Fgive.example.org%2Fdonate'
		);
	});
});
