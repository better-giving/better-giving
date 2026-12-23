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

// the Donation page's gift form and its program chooser, through `PageWithCard` in
// ./page-with-card.tsx: the one form the page mounts and where it opens, the preview's own
// definition of it over the draft, which programs the chooser lists, whether it is drawn at all,
// the pick it hands the form as its `program` attribute, and the program the form reports back
// (`bg-donate:program`), which is what the chooser draws.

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
	turnstileSiteKey: '1x00000000000000000000AA'
};

const CONFIG: FormConfig = { ...NO_PROGRAM, program: { mode: 'choice', options: PROGRAMS } };

/** the Donation page with its gift form, on the served config `config`. */
function donationPageTree(config: FormConfig, over: Partial<PageWithCardProps> = {}) {
	return (
		<PageWithCard
			config={config}
			reserve={RESERVE_HEIGHTS}
			type="donation_page"
			page={defaultDonationPage()}
			pageName={null}
			org={{
				name: 'Northside Neighbors',
				mission: null,
				vision: null,
				info: {
					legalName: 'Northside Neighbors',
					ein: '84-2913377',
					addressLines: ['40 Elm Street', 'Easton, PA 18042'],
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

const CHOOSER = '[data-area="chooser"]';

/** a chooser card's radio, found by the words it shows. */
function chooserCard(root: HTMLElement, name: string): HTMLInputElement {
	const card = [...root.querySelectorAll<HTMLLabelElement>(`${CHOOSER} label`)].find(
		(label) => label.querySelector('.page-choose-name')?.textContent === name
	);
	const radio = card?.querySelector<HTMLInputElement>('input[type="radio"]');
	if (radio == null) throw new Error(`no ${name} on the chooser`);
	return radio;
}

function pickCard(root: HTMLElement, name: string): void {
	act(() => {
		chooserCard(root, name).click();
	});
}

/** what the element tells the page, as `bg-donate:program` in packages/form/src/element.ts sends it. */
function tell(root: HTMLElement, detail: { programId: string | null; locked: boolean }): void {
	act(() => {
		form(root).dispatchEvent(new CustomEvent('bg-donate:program', { detail }));
	});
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

	it.each([
		[{ monthly: true }, ['open-monthly']],
		[{ dedication: true }, ['open-tribute']],
		[{ monthly: true, dedication: true }, ['open-monthly', 'open-tribute']]
	] as const)('opens where the page’s switches say: %o', (opening, on) => {
		const root = donationPage(NO_PROGRAM, { opening });
		for (const name of ['open-monthly', 'open-tribute'])
			expect(form(root).getAttribute(name)).toBe(on.includes(name as never) ? '' : null);
	});

	it('defines the form over the draft’s config in the preview, inert', async () => {
		const root = donationPage(CONFIG, { preview: true });
		expect(form(root).closest('[inert]')).not.toBeNull();
		await act(async () => {
			await vi.waitFor(() => expect(element.defineDonateForm).toHaveBeenCalledOnce());
		});
		expect(element.createFormRuntime.mock.calls[0]?.[0]).toBe(window.location.origin);
		await expect(element.createFormRuntime.mock.calls[0]?.[2]?.()).resolves.toBe(CONFIG);
	});
});

describe('the Donation page where donors choose the program', () => {
	it('lists the form’s own programs on the chooser and hands the form where it’s needed most', () => {
		const root = donationPage(CONFIG);
		const names = [...root.querySelectorAll(`${CHOOSER} .page-choose-name`)].map(
			(node) => node.textContent
		);
		expect(names).toEqual(['Where it’s needed most', 'Food pantry', 'Winter coats']);
		expect(form(root).getAttribute('form')).toBe(CONFIG.formId);
		expect(form(root).getAttribute('program')).toBe('');
	});

	it('hands the form the program a chooser card picked, and the later pick after it', () => {
		const root = donationPage(CONFIG);
		pickCard(root, 'Winter coats');
		expect(form(root).getAttribute('program')).toBe('prog-coats');
		pickCard(root, 'Food pantry');
		expect(form(root).getAttribute('program')).toBe('prog-food');
	});

	it('draws the program the form says the gift holds, not the pick it was handed', () => {
		const root = donationPage(CONFIG);
		pickCard(root, 'Winter coats');
		tell(root, { programId: 'prog-food', locked: false });
		expect(chooserCard(root, 'Food pantry').checked).toBe(true);
		expect(chooserCard(root, 'Winter coats').checked).toBe(false);
	});

	it('hydrates over the server’s html with no mismatch, then hears the form it mounts', async () => {
		const { served, host, recovered, complained } = await hydrateUpgraded(
			donationPageTree(CONFIG, { opening: { monthly: true } })
		);
		expect(served.querySelector('bg-donate-form')).toBeNull();
		expect(served.querySelector(`[data-area="box"] ${RESERVE}`)?.getAttribute('role')).toBe(
			'status'
		);
		expect(recovered).toEqual([]);
		expect(complained).not.toHaveBeenCalled();
		expect(host.querySelector(RESERVE)).toBeNull();
		expect(elementAttributes(form(host))).toEqual([
			['form', CONFIG.formId],
			['program', ''],
			['open-monthly', '']
		]);
		tell(host, { programId: 'prog-coats', locked: false });
		expect(chooserCard(host, 'Winter coats').checked).toBe(true);
	});

	it('locks the chooser on the gift’s own program once the form says so', () => {
		const root = donationPage(CONFIG);
		pickCard(root, 'Winter coats');
		tell(root, { programId: 'prog-coats', locked: true });

		const coats = chooserCard(root, 'Winter coats');
		expect(coats.getAttribute('aria-disabled')).toBe('true');
		pickCard(root, 'Food pantry');
		expect(coats.checked).toBe(true);
		expect(chooserCard(root, 'Food pantry').checked).toBe(false);
	});
});

describe('the Donation page drawing no chooser', () => {
	it.each([
		['no program', NO_PROGRAM],
		['one program', { ...NO_PROGRAM, program: { mode: 'pinned', name: 'Food pantry' } }],
		[
			'one program to choose',
			{ ...NO_PROGRAM, program: { mode: 'choice', options: PROGRAMS.slice(0, 1) } }
		]
	] satisfies [string, FormConfig][])(
		'draws none under %s and leaves the program to the form',
		(_, config) => {
			const root = donationPage(config);
			expect(root.querySelector(CHOOSER)).toBeNull();
			expect(form(root).hasAttribute('program')).toBe(false);
		}
	);
});

describe('How your gift works on a page with its card', () => {
	// the questions a page answers where its form has a fiscal sponsor, read off the served config the
	// card takes the gift against (`giftFaq` in ./gift-terms.ts).
	const SPONSORED: FormConfig = {
		...NO_PROGRAM,
		sponsor: {
			legalName: 'Better Giving, Inc.',
			ein: '87-3758939',
			termsUrl: 'https://sponsor.example/terms-of-use/',
			privacyUrl: 'https://sponsor.example/privacy-policy/'
		}
	};
	const PAGES = [
		['the Donation page', {}],
		[
			'a campaign with no questions of its own',
			{ type: 'campaign', page: defaultCampaign(), pageName: 'Winter coats' }
		]
	] satisfies [string, Partial<PageWithCardProps>][];
	const questions = (root: HTMLElement) =>
		[...root.querySelectorAll('[data-area="gift-faq"] .page-faq-question')].map(
			(question) => question.textContent
		);

	it.each(PAGES)('draws its heading and four questions on %s', (_, over) => {
		const root = donationPage(SPONSORED, over);
		expect(root.querySelectorAll('.page-gift-agreement')).toHaveLength(1);
		expect(root.querySelectorAll('[data-area="gift-faq"]')).toHaveLength(1);
		expect(root.querySelector('[data-area="gift-faq"] h2')?.textContent).toBe(
			'How your gift works'
		);
		expect(questions(root)).toEqual([
			'Who receives my donation?',
			'Who decides where it goes?',
			'What if I pick a program or add a note?',
			'Is my donation tax-deductible?'
		]);
	});

	it.each(PAGES)('draws none of it on %s where the form has no sponsor', (_, over) => {
		const root = donationPage(NO_PROGRAM, over);
		expect(root.querySelector('[data-area="gift-faq"]')).toBeNull();
		expect(root.querySelector('.page-gift-agreement')).toBeNull();
		expect(root.textContent).not.toContain('How your gift works');
	});
});
