import type { FormConfig } from '@better-giving/form/v1';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
	elementAttributes,
	hydrateUpgraded,
	RESERVE,
	RESERVE_HEIGHTS,
	STEP_MARKUP
} from './hydrate-form.testing';
import { EndedCampaignPage, PlainDonationPage } from './plain-page';
import { NAMELESS_FOOTER, SiteFooter, type SiteFooterInfo } from './site-footer';
import { StaffMarkerContext } from './staff-marker-context';

// an ended campaign's screen, mounted: the site nav over it and the compact site footer under it,
// as every other donor page draws them. and the plain donation page, which draws the footer it is
// given under its gift form.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const element = vi.hoisted(() => ({
	createFormRuntime: vi.fn(
		(_origin: string, _doc: Document, loadConfig: () => Promise<unknown>) => ({ loadConfig })
	),
	defineDonateForm: vi.fn()
}));
vi.mock('@better-giving/form/element', () => element);
// `restoreMocks` in vitest.config.ts restores spies and leaves these `vi.fn` counts standing
beforeEach(() => vi.clearAllMocks());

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

const FOOTER: SiteFooterInfo = {
	legalName: 'Northside Neighbors Inc.',
	ein: '84-2917453',
	addressLines: ['410 Alder Street', 'Portland, OR 97214'],
	email: 'hello@northsideneighbors.org',
	socialLinks: []
};

const ended = (footer: SiteFooterInfo) =>
	mount(
		<EndedCampaignPage
			name="Winter coat drive"
			orgName="Northside Neighbors"
			look={{ brandColour: null }}
			footer={footer}
		/>
	);

describe('an ended campaign’s screen', () => {
	it('draws the compact site footer after its main, stating the organisation’s details', () => {
		const root = ended(FOOTER);
		const footer = root.querySelector('footer.ds-site-footer-compact');
		const lines = [...(footer?.querySelectorAll('p') ?? [])].map((p) => p.textContent);
		expect(lines.slice(0, 2)).toEqual(['Northside Neighbors Inc.', 'EIN 84-2917453']);
		expect(footer?.textContent).not.toContain('·');
		expect(footer?.querySelector('a')?.getAttribute('href')).toBe(
			'mailto:hello@northsideneighbors.org'
		);
		const main = root.querySelector('main');
		expect(main?.compareDocumentPosition(footer as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
	});

	it('draws no footer where the organisation has set no details and no marker is present', () => {
		const none = { legalName: null, ein: null, addressLines: [], email: null, socialLinks: [] };
		expect(ended(none).querySelector('footer')).toBeNull();
	});
});

const CONFIG: FormConfig = {
	formId: 'ff000000-0000-4000-8000-000000000001',
	providers: [{ name: 'stripe', publishableKey: 'pk_test_spec' }],
	currencies: [
		{
			code: 'USD',
			suggestedAmountsMinor: [1000, 2500, 5000],
			feeRules: {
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
			}
		}
	],
	minAmountMinor: 500,
	maxAmountMinor: 500000,
	frequencies: ['one_time'],
	paymentMethods: ['card'],
	feeCoverage: 'optional',
	locale: 'en-US',
	orgLegalName: 'Northside Neighbors',
	ein: '84-2913377',
	deductibilityStatement: 'Northside Neighbors is a 501(c)(3).',
	turnstileSiteKey: '1x00000000000000000000AA'
};

describe('the plain donation page', () => {
	it('draws a nameless footer after its main only for a browser carrying the marker', () => {
		const page = (
			<PlainDonationPage
				config={CONFIG}
				reserve={RESERVE_HEIGHTS}
				look={{ brandColour: null }}
				footer={<SiteFooter info={NAMELESS_FOOTER} />}
			/>
		);
		expect(mount(page).querySelector('footer')).toBeNull();

		const root = mount(<StaffMarkerContext value={true}>{page}</StaffMarkerContext>);
		const footer = root.querySelector('footer.ds-site-footer-compact');
		expect(footer?.querySelector('p')).toBeNull();
		const links = [...(footer?.querySelectorAll('a') ?? [])];
		expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
			['Console', '/admin']
		]);
		const main = root.querySelector('main');
		expect(main?.compareDocumentPosition(footer as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
	});

	it('draws no footer where it is given none', () => {
		const root = mount(
			<PlainDonationPage config={CONFIG} reserve={RESERVE_HEIGHTS} look={{ brandColour: null }} />
		);
		expect(root.querySelector('footer')).toBeNull();
	});

	it('mounts the one gift form for its row in its main, and draws none of the form’s steps', () => {
		const root = mount(
			<PlainDonationPage config={CONFIG} reserve={RESERVE_HEIGHTS} look={{ brandColour: null }} />
		);
		const forms = root.querySelectorAll('main.stage > [data-gift-form] > bg-donate-form');
		expect(forms).toHaveLength(1);
		expect(elementAttributes(forms[0])).toEqual([['form', CONFIG.formId]]);
		expect(forms[0]?.childNodes).toHaveLength(0);
		expect(root.querySelector(STEP_MARKUP)).toBeNull();
		expect(element.defineDonateForm).not.toHaveBeenCalled();
	});

	it('hydrates over the server’s html with no mismatch, then mounts the form in its main', async () => {
		const { served, host, recovered, complained } = await hydrateUpgraded(
			<PlainDonationPage config={CONFIG} reserve={RESERVE_HEIGHTS} look={{ brandColour: null }} />
		);
		expect(served.querySelector('bg-donate-form')).toBeNull();
		expect(
			served.querySelector(`main.stage > [data-gift-form] > ${RESERVE}`)?.getAttribute('role')
		).toBe('status');
		expect(recovered).toEqual([]);
		expect(complained).not.toHaveBeenCalled();
		expect(host.querySelector(RESERVE)).toBeNull();
		expect(
			host.querySelector('main.stage > [data-gift-form] > bg-donate-form')?.getAttribute('form')
		).toBe(CONFIG.formId);
	});

	it('defines the form over the draft’s config in the preview', async () => {
		mount(
			<PlainDonationPage
				config={CONFIG}
				reserve={RESERVE_HEIGHTS}
				look={{ brandColour: null }}
				preview
			/>
		);
		await act(async () => {
			await vi.waitFor(() => expect(element.defineDonateForm).toHaveBeenCalledOnce());
		});
		await expect(element.createFormRuntime.mock.calls[0]?.[2]?.()).resolves.toBe(CONFIG);
	});
});

describe('How your gift works on the plain donation page', () => {
	// the questions a page answers where its form has a fiscal sponsor, read off the config the form
	// takes the gift against (`giftFaq` in ./gift-terms.ts).
	const SPONSORED: FormConfig = {
		...CONFIG,
		sponsor: {
			legalName: 'Better Giving, Inc.',
			ein: '87-3758939',
			termsUrl: 'https://sponsor.example/terms-of-use/',
			privacyUrl: 'https://sponsor.example/privacy-policy/'
		}
	};

	it('stands its four questions under the form where the form has a sponsor', () => {
		const root = mount(
			<PlainDonationPage
				config={SPONSORED}
				reserve={RESERVE_HEIGHTS}
				look={{ brandColour: null }}
			/>
		);
		expect(root.querySelectorAll('.page-gift-agreement')).toHaveLength(1);
		const section = root.querySelector('main.stage > [data-gift-form] + [data-area="gift-faq"]');
		expect(section?.querySelector('h2')?.textContent).toBe('How your gift works');
		expect(
			[...(section?.querySelectorAll('.page-faq-question') ?? [])].map((q) => q.textContent)
		).toEqual([
			'Who receives my donation?',
			'Who decides where it goes?',
			'What if I pick a program or add a note?',
			'Is my donation tax-deductible?'
		]);
	});

	it('draws none of it where the form has no sponsor', () => {
		const root = mount(
			<PlainDonationPage config={CONFIG} reserve={RESERVE_HEIGHTS} look={{ brandColour: null }} />
		);
		expect(root.querySelector('[data-area="gift-faq"]')).toBeNull();
		expect(root.querySelector('.page-gift-agreement')).toBeNull();
		expect(root.textContent).not.toContain('How your gift works');
	});
});
