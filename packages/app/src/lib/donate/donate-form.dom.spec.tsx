import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { GiftFormReserve } from '../server/pages/reserve';
import * as copy from './copy';
import {
	DonateForm,
	type DonateFormProps,
	GIFT_FORM_COLUMN,
	GIFT_FORM_CONTAINER
} from './donate-form';
import {
	elementAttributes,
	hydrateUpgraded,
	RESERVE,
	RESERVE_HEIGHTS,
	servedConfig
} from './hydrate-form.testing';
import { blocks } from './page-colour.testing';

// the one place a donor page mounts the gift form (./donate-form.tsx): the reserved box the server
// writes in the element's place, at the steps the loader hands it, the element and its attributes
// as react mounts them once hydrated, the loader script, and the preview's own definition of the
// element over the draft's config. what those steps are is the loader's, held by
// $lib/server/pages/reserve.spec.ts.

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

const CONFIG = servedConfig('ff000000-0000-4000-8000-000000000001');
const BOX = { config: CONFIG, reserve: RESERVE_HEIGHTS } as const;

const BOXES = ':is([data-gift-form-reserve], bg-donate-form)';

/**
 * the `--donate-reserve` the column's sheet hands its box at each card width it names, the first
 * under no condition.
 */
function heldBy(holder: ParentNode): [string, string | undefined][] {
	const column = holder.querySelector(GIFT_FORM_COLUMN);
	const sheet = column?.querySelector(':scope > style');
	if (!column || !sheet) throw new Error('no column holding a sheet');
	const box = `[data-gift-form="${column.getAttribute('data-gift-form')}"] > ${BOXES}`;
	return blocks(sheet.textContent ?? '').flatMap(({ at: [outer, inner], decls }) => {
		if (outer === box && inner === undefined) return [['', decls['--donate-reserve']]];
		const from = new RegExp(`^@container ${GIFT_FORM_CONTAINER} \\(min-width: (.+)\\)$`).exec(
			outer ?? ''
		)?.[1];
		return from !== undefined && inner === box ? [[from, decls['--donate-reserve']]] : [];
	});
}

/** what `heldBy` reads where the column holds `reserve`. */
function holding(reserve: GiftFormReserve): ReturnType<typeof heldBy> {
	return reserve.steps.map((step, at) => [at === 0 ? '' : `${step.from}px`, `${step.height}px`]);
}

function served(props: DonateFormProps): HTMLElement {
	const holder = document.createElement('div');
	holder.innerHTML = renderToString(<DonateForm {...props} />);
	return holder;
}

function mount(props: DonateFormProps) {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	act(() => {
		root.render(<DonateForm {...props} />);
	});
	onTestFinished(() => {
		act(() => {
			root.unmount();
		});
		host.remove();
	});
	return {
		host,
		rerender: (next: DonateFormProps) => act(() => root.render(<DonateForm {...next} />))
	};
}

describe('the server’s first html', () => {
	it('writes the reserved box and no element in the form’s column, with the loader', () => {
		const html = renderToString(<DonateForm {...BOX} programId="prog-food" />);
		expect(html).not.toContain('<bg-donate-form');
		expect(html).toContain('<script src="/embed.js" async="">');
		const holder = document.createElement('div');
		holder.innerHTML = html;
		expect(holder.querySelectorAll(RESERVE)).toHaveLength(1);
		expect(holder.querySelectorAll(`${GIFT_FORM_COLUMN} > ${RESERVE}`)).toHaveLength(1);
		// the snippet's own rule (`PRE_UPGRADE_RESERVATION_CSS`) is the pasted page's, not this one's
		expect(html).not.toContain(':not(:defined)');
	});

	it.each<GiftFormReserve>([
		{
			steps: [
				{ from: 240, height: 557.84375 },
				{ from: 258.984375, height: 535.34375 },
				{ from: 416, height: 551.34375 }
			]
		},
		{ steps: [{ from: 240, height: 499.5 }] }
	])('draws the box at the loader’s steps, by the card’s width', (reserve) => {
		expect(heldBy(served({ config: CONFIG, reserve }))).toEqual(holding(reserve));
	});

	it('holds words a screen reader reads at the box, that the gift form is loading, hidden from sight', () => {
		const reserved = served(BOX).querySelector(RESERVE);
		expect(reserved?.getAttribute('role')).toBe('status');
		expect(reserved?.hasAttribute('aria-busy')).toBe(false);
		expect(
			[...(reserved?.children ?? [])].map((child) => [child.className, child.textContent])
		).toEqual([['vh', copy.GIFT_FORM_LOADING]]);
	});
});

describe('hydrating the server’s html', () => {
	it('meets no mismatch where the element upgraded first, and mounts the element after', async () => {
		const { host, recovered, complained } = await hydrateUpgraded(
			<DonateForm {...BOX} programId="prog-food" />
		);
		expect(recovered).toEqual([]);
		expect(complained).not.toHaveBeenCalled();
		const forms = host.querySelectorAll('bg-donate-form');
		expect(forms).toHaveLength(1);
		expect(elementAttributes(forms[0])).toEqual([
			['form', CONFIG.formId],
			['program-id', 'prog-food']
		]);
		expect(host.querySelector(RESERVE)).toBeNull();
		expect(host.querySelector('[role="status"]')).toBeNull();
		expect(host.textContent).not.toContain(copy.GIFT_FORM_LOADING);
	});

	it('swaps the element into the box’s column, under the same steps', async () => {
		const { host, served: html } = await hydrateUpgraded(<DonateForm {...BOX} />);
		expect(host.querySelectorAll(`${GIFT_FORM_COLUMN} > bg-donate-form`)).toHaveLength(1);
		expect(heldBy(host)).toEqual(heldBy(html));
		expect(heldBy(host)).toEqual(holding(RESERVE_HEIGHTS));
	});

	it('passes open-amount and open-frequency when prefill is given, and omits them when absent', async () => {
		const { host: withBoth } = await hydrateUpgraded(
			<DonateForm {...BOX} prefill={{ amount: '37.50', amountMinor: 3750, frequency: 'monthly' }} />
		);
		expect(elementAttributes(withBoth.querySelector('bg-donate-form'))).toEqual([
			['form', CONFIG.formId],
			['open-amount', '37.50'],
			['open-frequency', 'monthly']
		]);

		const { host: withAmount } = await hydrateUpgraded(
			<DonateForm {...BOX} prefill={{ amount: '50', amountMinor: 5000 }} />
		);
		expect(elementAttributes(withAmount.querySelector('bg-donate-form'))).toEqual([
			['form', CONFIG.formId],
			['open-amount', '50']
		]);

		const { host: without } = await hydrateUpgraded(<DonateForm {...BOX} />);
		expect(elementAttributes(without.querySelector('bg-donate-form'))).toEqual([
			['form', CONFIG.formId]
		]);
	});
});

describe('the column’s height', () => {
	// webkit lays the column out before it styles what is new inside it: the element, and then the
	// form's wait once the element is defined. a height let go before that shortens the page under a
	// donor scrolled to its end.
	it('stays at the box’s through the swap, until the element is defined', async () => {
		/** what the column is held at, each time the page is laid out. */
		const layouts: (string | undefined)[] = [];
		vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => {
			layouts.push(document.querySelector<HTMLElement>(GIFT_FORM_COLUMN)?.style.minHeight);
			return 411;
		});
		let define = () => {};
		vi.spyOn(customElements, 'whenDefined').mockReturnValue(
			new Promise((resolve) => {
				define = () => resolve(HTMLElement);
			})
		);
		const { host } = await hydrateUpgraded(<DonateForm {...BOX} />);
		const column = host.querySelector<HTMLElement>(GIFT_FORM_COLUMN);
		expect(column?.querySelector('bg-donate-form')).not.toBeNull();
		expect(column?.style.minHeight).toBe('411px');
		layouts.length = 0;
		define();
		await vi.waitFor(() => expect(column?.style.minHeight).toBe(''));
		expect(layouts).toEqual(['411px']);
	});
});

describe('the mounted element', () => {
	it('loads the element through the same-origin loader and defines nothing itself', () => {
		// a document of its own: react keeps one hoisted script per document for the run, so the
		// shared head answers for whichever test mounted first.
		const own = document.implementation.createHTMLDocument();
		const host = own.createElement('div');
		own.body.appendChild(host);
		const root = createRoot(host);
		onTestFinished(() => act(() => root.unmount()));
		expect(own.head.querySelector('script')).toBeNull();
		act(() => root.render(<DonateForm {...BOX} />));
		expect(own.head.querySelector('script[src="/embed.js"]')).not.toBeNull();
		expect(element.defineDonateForm).not.toHaveBeenCalled();
	});
});

describe('the preview of a draft', () => {
	it('defines the element over the draft’s config on this origin, and loads no loader', async () => {
		expect(renderToString(<DonateForm {...BOX} preview />)).not.toContain('<script');
		mount({ ...BOX, preview: true });
		await act(async () => {
			await vi.waitFor(() => expect(element.defineDonateForm).toHaveBeenCalledOnce());
		});
		const [origin, doc, loadConfig] = element.createFormRuntime.mock.calls[0] ?? [];
		expect(origin).toBe(window.location.origin);
		expect(doc).toBe(document);
		await expect(loadConfig?.(CONFIG.formId)).resolves.toBe(CONFIG);
		// a check of the preview's own that asks nobody, in place of the runtime's.
		const [{ challenge, ...given } = {}] = element.defineDonateForm.mock.calls[0] ?? [];
		expect(given).toEqual({ loadConfig });
		const asked = vi.fn();
		vi.stubGlobal('fetch', asked);
		onTestFinished(() => {
			vi.unstubAllGlobals();
		});
		expect(challenge?.()).toEqual({
			reset: expect.any(Function),
			stop: expect.any(Function)
		});
		expect(asked).not.toHaveBeenCalled();
	});

	it('answers a form drawn again after a save with its new config', async () => {
		// the document's first definition stands, so the read it was given has to follow the form.
		const { rerender } = mount({ ...BOX, preview: true });
		await act(async () => {
			await vi.waitFor(() => expect(element.defineDonateForm).toHaveBeenCalledOnce());
		});
		const loadConfig = element.createFormRuntime.mock.calls[0]?.[2];
		const saved = { ...CONFIG };
		rerender({ ...BOX, config: saved, preview: true });
		await expect(loadConfig?.(CONFIG.formId)).resolves.toBe(saved);
		expect(element.defineDonateForm).toHaveBeenCalledOnce();
	});
});

describe('the share card after a gift', () => {
	const SHARE = {
		sharing: { message: 'Help us get every kid a coat.', url: 'https://give.example.org/coats' },
		subject: 'campaign'
	} as const;

	const emit = (host: HTMLElement, name: string) =>
		act(() => {
			const element = host.querySelector('bg-donate-form');
			if (element === null) throw new Error('expected bg-donate-form');
			element.dispatchEvent(new CustomEvent(name, { bubbles: true, composed: true }));
		});

	const shareSection = (host: HTMLElement) =>
		[...host.querySelectorAll('section')].find((section) => {
			const heading = document.getElementById(section.getAttribute('aria-labelledby') ?? '');
			return heading?.textContent === 'Share this campaign';
		}) ?? null;

	it('leaves the server render and initial mount unchanged', async () => {
		expect(renderToString(<DonateForm {...BOX} share={SHARE} />)).not.toContain(
			'Share this campaign'
		);
		const { host, recovered, complained } = await hydrateUpgraded(
			<DonateForm {...BOX} share={SHARE} />
		);
		expect(recovered).toEqual([]);
		expect(complained).not.toHaveBeenCalled();
		expect(shareSection(host)).toBeNull();
	});

	it('appears after the form column on bg-donate:success and hides on bg-donate:ready', () => {
		const { host } = mount({ ...BOX, share: SHARE });
		emit(host, 'bg-donate:success');
		const column = host.querySelector(GIFT_FORM_COLUMN);
		const card = shareSection(host);
		expect(card).not.toBeNull();
		if (card === null) throw new Error('expected share card');
		expect(column?.contains(card)).toBe(false);
		expect(
			Boolean(column && column.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING)
		).toBe(true);
		expect(card.querySelector('a[href*="give.example.org%2Fcoats"]')).not.toBeNull();
		emit(host, 'bg-donate:ready');
		expect(shareSection(host)).toBeNull();
	});

	it('hides when the form id or share address changes', () => {
		const { host, rerender } = mount({ ...BOX, share: SHARE });
		emit(host, 'bg-donate:success');
		expect(shareSection(host)).not.toBeNull();
		rerender({
			...BOX,
			share: { ...SHARE, sharing: { ...SHARE.sharing, url: 'https://give.example.org/boots' } }
		});
		expect(shareSection(host)).toBeNull();
		emit(host, 'bg-donate:success');
		expect(shareSection(host)).not.toBeNull();
		rerender({
			...BOX,
			config: servedConfig('ff000000-0000-4000-8000-000000000002'),
			share: SHARE
		});
		expect(shareSection(host)).toBeNull();
	});

	it('stays hidden on a preview and without share props', () => {
		const previewed = mount({ ...BOX, share: SHARE, preview: true });
		emit(previewed.host, 'bg-donate:success');
		expect(shareSection(previewed.host)).toBeNull();

		const bare = mount(BOX);
		emit(bare.host, 'bg-donate:success');
		expect(shareSection(bare.host)).toBeNull();
	});
});
