import type { FeeRules, FormConfig } from '@better-giving/form/v1';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
	ProgramClosedPage,
	ProgramPage,
	type ProgramPageProgram,
	type ProgramPageProps
} from './program-page';
import {
	elementAttributes,
	hydrateUpgraded,
	RESERVE,
	RESERVE_HEIGHTS
} from './hydrate-form.testing';
import { StaffMarkerContext } from './staff-marker-context';

// a program's public page and the screen an archived or unknown program gets, through
// `ProgramPage` and `ProgramClosedPage` in ./program-page.tsx: what each draws, the landmarks a
// reader moves by, and the program the gift form is handed, which is the page's whole point.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const element = vi.hoisted(() => ({
	createFormRuntime: vi.fn(
		(_origin: string, _doc: Document, loadConfig: () => Promise<unknown>) => ({ loadConfig })
	),
	defineDonateForm: vi.fn()
}));
vi.mock('@better-giving/form/element', () => element);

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

/** the config the route builds for a program page: no `program`, so the form offers none. */
const CONFIG: FormConfig = {
	formId: 'ff000000-0000-4000-8000-000000000002',
	providers: [{ name: 'stripe', publishableKey: 'pk_test_spec' }],
	currencies: [
		{
			code: 'USD',
			suggestedAmountsMinor: [2500, 5000, 10000],
			feeRules: FEE_RULES
		}
	],
	minAmountMinor: 500,
	maxAmountMinor: 500000,
	frequencies: ['one_time', 'monthly'],
	paymentMethods: ['card'],
	feeCoverage: 'optional',
	locale: 'en-US',
	orgLegalName: 'Cedar Fork Community Pantry Inc.',
	ein: '47-3829105',
	deductibilityStatement: 'Cedar Fork Community Pantry Inc. is a 501(c)(3).',
	turnstileSiteKey: '1x00000000000000000000AA'
};

const COATS: ProgramPageProgram = {
	id: 'prog-coats',
	name: 'Winter coats',
	description:
		'Every October we collect, clean and hand out warm coats to neighbors who can’t afford one.\n\n$50 outfits one child from hood to hem.',
	photoImageId: 'img-coats'
};

const ORG: ProgramPageProps['org'] = {
	name: 'Cedar Fork Community Pantry Inc.',
	info: {
		legalName: 'Cedar Fork Community Pantry Inc.',
		ein: '47-3829105',
		addressLines: ['412 Alder Lane, Suite 3', 'Cedar Fork, OR 97330'],
		email: null,
		socialLinks: []
	}
};

async function mount(node: ReactNode): Promise<HTMLElement> {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const mounted = createRoot(host);
	act(() => {
		mounted.render(node);
	});
	onTestFinished(() => {
		act(() => {
			mounted.unmount();
		});
		host.remove();
	});
	await act(async () => {
		for (let at = 0; at < 4; at += 1) await Promise.resolve();
	});
	return host;
}

function programPageTree(overrides: Partial<ProgramPageProps> = {}) {
	return (
		<ProgramPage
			program={COATS}
			org={ORG}
			logo={null}
			look={{ brandColour: null }}
			sharing={{ message: 'Winter coats', url: 'https://cedarfork.example/programs/prog-coats' }}
			config={CONFIG}
			reserve={RESERVE_HEIGHTS}
			{...overrides}
		/>
	);
}

function programPage(overrides: Partial<ProgramPageProps> = {}) {
	return mount(programPageTree(overrides));
}

/** the page's one gift form. */
function giftForm(root: HTMLElement): HTMLElement {
	const all = root.querySelectorAll<HTMLElement>('bg-donate-form');
	expect(all).toHaveLength(1);
	return all[0] as HTMLElement;
}

function one(root: HTMLElement, selector: string): HTMLElement {
	const node = root.querySelector(selector);
	if (!(node instanceof HTMLElement)) throw new Error(`nothing matched ${selector}`);
	return node;
}

/** the text of the element `labelled`'s `aria-labelledby` names. */
function labelOf(root: HTMLElement, labelled: Element): string | null {
	const id = labelled.getAttribute('aria-labelledby');
	return id === null ? null : (root.ownerDocument.getElementById(id)?.textContent ?? null);
}

describe('an active program’s page', () => {
	it('draws the photo, the name, the description, who runs it and the gift form', async () => {
		const root = await programPage();
		const main = one(root, 'main');
		const photo = one(main, '[data-area="photo"] img');
		expect(photo.getAttribute('src')).toBe('/image/img-coats');
		expect(photo.getAttribute('alt')).toBe('Winter coats');
		expect(one(main, '.ds-eyebrow').textContent).toBe('Program');
		expect(one(main, 'h1').textContent).toBe('Winter coats');
		expect(
			[...main.querySelectorAll('[data-area="description"] p')].map((p) => p.textContent)
		).toEqual([
			'Every October we collect, clean and hand out warm coats to neighbors who can’t afford one.',
			'$50 outfits one child from hood to hem.'
		]);
		const identity = one(main, '[data-area="identity"]');
		expect(identity.textContent).toContain('A program of');
		expect(identity.textContent).toContain('Cedar Fork Community Pantry Inc.');
		expect(identity.textContent).toContain('EIN 47-3829105');
		expect(main.contains(giftForm(root))).toBe(true);
	});

	it('draws no image element for a program with no photo', async () => {
		const root = await programPage({ program: { ...COATS, photoImageId: null } });
		expect(root.querySelector('[data-area="photo"]')).toBeNull();
		expect(one(root, 'main').querySelector('img')).toBeNull();
	});

	it('draws no description block for a program with none', async () => {
		const root = await programPage({ program: { ...COATS, description: null } });
		expect(root.querySelector('[data-area="description"]')).toBeNull();
	});

	it('draws a description as plain text, never as markup', async () => {
		const root = await programPage({ program: { ...COATS, description: '<b>Coats</b> for all' } });
		const description = one(root, '[data-area="description"]');
		expect(description.querySelector('b')).toBeNull();
		expect(description.textContent).toBe('<b>Coats</b> for all');
	});

	it('draws the organisation’s initials in the tile where it has no logo, and its logo where it has one', async () => {
		const initialsOnly = await programPage();
		expect(one(initialsOnly, '[data-area="identity"] .ds-avatar').textContent).toBe('CF');

		const withLogo = await programPage({
			logo: { imageId: 'img-logo', width: 200, height: 200 }
		});
		const tile = one(withLogo, '[data-area="identity"] .ds-avatar');
		expect(tile.querySelector('img')?.getAttribute('src')).toBe('/image/img-logo');
		expect(tile.textContent).toBe('');
	});

	it('draws no EIN where the organisation states none', async () => {
		const root = await programPage({ org: { ...ORG, info: { ...ORG.info, ein: null } } });
		expect(one(root, '[data-area="identity"]').textContent).not.toContain('EIN');
	});

	it('has one h1, the gift form in a section its h2 labels, and Share in a section its heading labels', async () => {
		const root = await programPage();
		expect(root.querySelectorAll('h1')).toHaveLength(1);
		const box = one(root, '[data-area="box"]');
		expect(box.tagName).toBe('SECTION');
		expect(labelOf(root, box)).toBe('Give to Winter coats');
		expect(one(box, 'h2').textContent).toBe('Give to Winter coats');
		expect(box.contains(giftForm(root))).toBe(true);
		const share = one(root, '[data-area="share"]');
		expect(share.tagName).toBe('SECTION');
		expect(labelOf(root, share)).toBe('Share this program');
	});

	it('draws no chooser and hands the form the Donation page’s row and the program’s id', async () => {
		const root = await programPage();
		expect(root.querySelector('[data-area="chooser"]')).toBeNull();
		const form = giftForm(root);
		expect(form.getAttribute('form')).toBe(CONFIG.formId);
		expect(form.getAttribute('program-id')).toBe('prog-coats');
		expect(form.hasAttribute('program')).toBe(false);
	});

	it('hydrates over the server’s html with no mismatch, then mounts the form for the program', async () => {
		const { served, host, recovered, complained } = await hydrateUpgraded(programPageTree());
		expect(served.querySelector('bg-donate-form')).toBeNull();
		expect(served.querySelector(RESERVE)?.getAttribute('role')).toBe('status');
		expect(recovered).toEqual([]);
		expect(complained).not.toHaveBeenCalled();
		expect(host.querySelector(RESERVE)).toBeNull();
		expect(elementAttributes(giftForm(host))).toEqual([
			['form', CONFIG.formId],
			['program-id', 'prog-coats']
		]);
	});

	it('draws none of the gift form’s steps itself', async () => {
		const root = await programPage();
		expect(root.querySelector('[part]')).toBeNull();
		expect(root.querySelector('section.step')).toBeNull();
	});

	it('loads the element through the same-origin loader on the page itself', async () => {
		await programPage();
		expect(document.head.querySelector('script[src="/embed.js"]')).not.toBeNull();
		expect(element.defineDonateForm).not.toHaveBeenCalled();
	});

	it('draws the form inert in the preview, defined over the route’s config', async () => {
		const root = await programPage({ preview: true });
		expect(giftForm(root).closest('[inert]')).not.toBeNull();
		await act(async () => {
			await vi.waitFor(() => expect(element.defineDonateForm).toHaveBeenCalledOnce());
		});
		const loadConfig = element.createFormRuntime.mock.calls[0]?.[2];
		await expect(loadConfig?.()).resolves.toBe(CONFIG);
	});
});

describe('How your gift works on a program’s page', () => {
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

	it('stands its four questions in main, after the program and its form', async () => {
		const root = await programPage({ config: SPONSORED });
		expect(root.querySelectorAll('.page-gift-agreement')).toHaveLength(1);
		const section = one(root, 'main > [data-area="gift-faq"]');
		expect(section.previousElementSibling?.classList.contains('page-program-layout')).toBe(true);
		expect(section.querySelector('h2')?.textContent).toBe('How your gift works');
		expect([...section.querySelectorAll('.page-faq-question')].map((q) => q.textContent)).toEqual([
			'Who receives my donation?',
			'Who decides where it goes?',
			'What if I pick a program or add a note?',
			'Is my donation tax-deductible?'
		]);
	});

	it('draws none of it where the form has no sponsor', async () => {
		const root = await programPage();
		expect(root.querySelector('[data-area="gift-faq"]')).toBeNull();
		expect(root.querySelector('.page-gift-agreement')).toBeNull();
		expect(root.textContent).not.toContain('How your gift works');
	});
});

describe('the console link in the footer, for an operator who carries the marker', () => {
	async function asStaff(preview: boolean) {
		const root = await mount(
			<StaffMarkerContext value={true}>
				<ProgramPage
					program={COATS}
					org={ORG}
					logo={null}
					look={{ brandColour: null }}
					sharing={{
						message: 'Winter coats',
						url: 'https://cedarfork.example/programs/prog-coats'
					}}
					config={CONFIG}
					reserve={RESERVE_HEIGHTS}
					preview={preview}
				/>
			</StaffMarkerContext>
		);
		return one(root, 'footer');
	}

	it('is drawn on the page itself', async () => {
		expect((await asStaff(false)).querySelector('a[href="/admin"]')).not.toBeNull();
	});

	// the preview is what a donor sees, and a donor carries no marker.
	it('is not drawn in the editor’s preview', async () => {
		expect((await asStaff(true)).querySelector('a[href="/admin"]')).toBeNull();
	});
});

describe('a program not taking gifts', () => {
	async function closed(preview?: boolean) {
		return mount(
			<StaffMarkerContext value={true}>
				<ProgramClosedPage
					org={ORG}
					logo={null}
					look={{ brandColour: null }}
					{...(preview === undefined ? {} : { preview })}
				/>
			</StaffMarkerContext>
		);
	}

	function way(root: HTMLElement): HTMLElement {
		const link = [...root.querySelectorAll<HTMLElement>('main a')].find(
			(found) => found.textContent === 'Go to the donate page'
		);
		if (link === undefined) throw new Error('no way on to the donate page');
		return link;
	}

	it('says it isn’t taking gifts and offers the donate page, with no card', async () => {
		const root = await closed();
		expect(root.querySelectorAll('h1')).toHaveLength(1);
		expect(one(root, 'h1').textContent).toBe('This program isn’t taking gifts');
		expect(one(root, 'main').textContent).toContain(
			'Gifts to it are closed, or the link isn’t right. You can still give to Cedar Fork Community Pantry Inc.'
		);
		expect(one(root, 'main').textContent).not.toContain('..');
		expect(way(root).getAttribute('href')).toBe('/');
		expect(root.querySelector('[part~="card"]')).toBeNull();
	});

	it.each(['Hope Now!', 'Why Not Us?', 'Cedar Fork Pantry'])(
		'ends its sentence with one mark after the name %s',
		async (name) => {
			const root = await mount(
				<ProgramClosedPage org={{ ...ORG, name }} logo={null} look={{ brandColour: null }} />
			);
			const text = one(root, 'main').textContent ?? '';
			const closes = /[.!?]$/.test(name) ? name : `${name}.`;
			expect(text).toContain(`You can still give to ${closes}`);
			expect(text).not.toMatch(/[.!?]{2}/);
		}
	);

	it('keeps the way on, and the console link, in the tab order on the page itself', async () => {
		const root = await closed();
		expect(way(root).tabIndex).toBe(0);
		expect(one(root, 'footer').querySelector('a[href="/admin"]')).not.toBeNull();
	});

	it('takes the way on out of the tab order, and draws no console link, in the preview', async () => {
		const root = await closed(true);
		expect(way(root).tabIndex).toBe(-1);
		expect(root.querySelector('footer a[href="/admin"]')).toBeNull();
	});

	it('keeps the site nav and the footer', async () => {
		const root = await closed();
		expect(root.querySelector('.ds-site-nav')).not.toBeNull();
		expect(root.querySelector('footer')).not.toBeNull();
	});
});
