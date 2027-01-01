import type { FeeRules, FormConfig } from '@better-giving/form/v1';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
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
	altchaChallengeUrl: '/api/v1/forms/frm_1/challenge'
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
		website: null,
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
			goal={null}
			campaigns={[]}
			money={{ locale: 'en-US', currency: 'USD' }}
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

describe('an active program’s page', () => {
	it('draws the photo, the name, the description and the gift form', async () => {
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
		expect(main.contains(giftForm(root))).toBe(true);
	});

	it('draws what is raised toward the goal of a program with one, and no bar without', async () => {
		const root = await programPage({
			goal: { raisedMinor: 1_824_000, goalMinor: 2_500_000, endsAt: null }
		});
		const goal = one(root, '[data-area="goal"]');
		expect(goal.textContent).toContain('$18,240');
		expect(goal.textContent).toContain('$25,000');
		expect(one(goal, '[role="progressbar"]').getAttribute('aria-valuenow')).toBe('72');

		expect((await programPage()).querySelector('[role="progressbar"]')).toBeNull();
	});

	it('lists the campaigns that give to it, after the form', async () => {
		const drive = (n: number) => ({ href: `/drive-${n}`, name: `Drive ${n}`, photoSrc: null });
		const two = await programPage({ campaigns: [drive(1), drive(2)] });
		const list = one(two, '[data-area="ways"]');
		expect([...list.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
			'/drive-1',
			'/drive-2'
		]);
		expect(
			one(two, '[data-area="box"]').compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
	});

	it('draws the organisation’s logo for a campaign with no photo', async () => {
		const root = await programPage({
			logo: { imageId: 'logo-1', width: 400, height: 400 },
			campaigns: [
				{ href: '/drive-1', name: 'Drive 1', photoSrc: '/image/photo-1' },
				{ href: '/drive-2', name: 'Drive 2', photoSrc: null }
			]
		});
		const [, second] = root.querySelectorAll('[data-area="ways"] li');
		expect(second?.querySelector('img')?.getAttribute('src')).toBe('/image/logo-1');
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

	it('has one h1, and the gift form in a section named for the program', async () => {
		const root = await programPage();
		expect(root.querySelectorAll('h1')).toHaveLength(1);
		const box = one(root, '[data-area="box"]');
		expect(box.tagName).toBe('SECTION');
		expect(box.getAttribute('aria-label')).toBe('Give to Winter coats');
		expect(box.contains(giftForm(root))).toBe(true);
	});

	it('leads Donate in the site nav to its own gift form, before the form arrives', async () => {
		const sent = document.createElement('div');
		sent.innerHTML = renderToString(programPageTree());
		const landing = one(sent, one(sent, '.ds-site-nav-link').getAttribute('href') ?? '');
		// the attribute, since happy-dom focuses an element without it, as no browser does
		expect(landing.getAttribute('tabindex')).toBe('-1');
		// ahead of the form, so the donor's next tab goes into it
		expect(
			landing.compareDocumentPosition(one(sent, RESERVE)) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
	});

	it('opens a share dialog titled for the program from the site nav', async () => {
		const root = await programPage();
		act(() => one(root, 'header button[aria-label="Share"]').click());
		expect(one(root, 'dialog h2').textContent).toBe('Share this program');
	});

	it('shows the inline share card for the program after a gift', async () => {
		const root = await programPage();
		act(() => {
			giftForm(root).dispatchEvent(
				new CustomEvent('bg-donate:success', { bubbles: true, composed: true })
			);
		});
		const card = [...root.querySelectorAll('section')].find((section) => {
			const heading = document.getElementById(section.getAttribute('aria-labelledby') ?? '');
			return heading?.textContent === 'Share this program';
		});
		expect(card).toBeDefined();
		if (!card) throw new Error('expected share card');
		const link = card.querySelector('a[href^="https://x.com/"]');
		expect(link).not.toBeNull();
		if (!link) throw new Error('expected X share link');
		expect(link.getAttribute('href')).toBe(
			'https://x.com/intent/tweet?text=Winter%20coats&url=https%3A%2F%2Fcedarfork.example%2Fprograms%2Fprog-coats'
		);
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
});

it('draws the console link in the footer for an operator who carries the marker', async () => {
	const root = await mount(
		<StaffMarkerContext value={true}>{programPageTree()}</StaffMarkerContext>
	);
	expect(one(root, 'footer').querySelector('a[href="/admin"]')).not.toBeNull();
});

describe('a program not taking gifts', () => {
	async function closed() {
		return mount(
			<StaffMarkerContext value={true}>
				<ProgramClosedPage org={ORG} logo={null} look={{ brandColour: null }} />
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

	it('keeps the way on, and the console link, in the tab order', async () => {
		const root = await closed();
		expect(way(root).tabIndex).toBe(0);
		expect(one(root, 'footer').querySelector('a[href="/admin"]')).not.toBeNull();
	});

	it('keeps the site nav, its Donate leading to the donate page, and the footer', async () => {
		const root = await closed();
		expect(one(root, '.ds-site-nav-link').getAttribute('href')).toBe('/');
		expect(root.querySelector('footer')).not.toBeNull();
	});
});
