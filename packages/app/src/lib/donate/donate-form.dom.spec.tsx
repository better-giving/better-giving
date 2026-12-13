import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import * as copy from './copy';
import { DonateForm, type DonateFormProps, RESERVE_PROPERTIES } from './donate-form';
import {
	elementAttributes,
	hydrateUpgraded,
	RESERVE,
	RESERVE_HEIGHTS,
	servedConfig
} from './hydrate-form.testing';

// the one place a donor page mounts the gift form (./donate-form.tsx): the reserved box the server
// writes in the element's place, at the two heights the loader hands it, the element and its
// attributes as react mounts and keeps them once hydrated, the loader script, the program the
// element reports, and the preview's own definition of the element over the draft's config.
// what those heights are is the loader's, held by $lib/server/pages/reserve.spec.ts.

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

const CONFIG = servedConfig('ff000000-0000-4000-8000-000000000001');
const BOX = { config: CONFIG, reserve: RESERVE_HEIGHTS } as const;

/** the two heights a node carries, as ./page.css reads them. */
function heights(node: Element | null | undefined) {
	const style = (node as HTMLElement | null | undefined)?.style;
	return {
		phone: style?.getPropertyValue(RESERVE_PROPERTIES.phone),
		wide: style?.getPropertyValue(RESERVE_PROPERTIES.wide)
	};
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
	const node = host.querySelector('bg-donate-form');
	if (node === null) throw new Error('no bg-donate-form');
	return {
		host,
		node,
		rerender: (next: DonateFormProps) => act(() => root.render(<DonateForm {...next} />))
	};
}

describe('the server’s first html', () => {
	it('writes the reserved box and no element, with the loader and no reservation rule of its own', () => {
		const html = renderToString(
			<DonateForm {...BOX} program="" programId="prog-food" openMonthly openTribute />
		);
		expect(html).not.toContain('<bg-donate-form');
		expect(html).toContain('<script src="/embed.js" async="">');
		expect(html).not.toContain('<style');
		const holder = document.createElement('div');
		holder.innerHTML = html;
		expect(holder.querySelectorAll(RESERVE)).toHaveLength(1);
	});

	it.each([
		{ phone: 447.5, wide: 463.5 },
		{ phone: 539.34, wide: 555.34 },
		{ phone: 499.5, wide: 515.5 }
	])('draws the box at the loader’s heights, $phone on a phone and $wide wide', (reserve) => {
		expect(heights(served({ config: CONFIG, reserve }).querySelector(RESERVE))).toEqual({
			phone: `${reserve.phone}px`,
			wide: `${reserve.wide}px`
		});
	});

	it('holds words a screen reader reads at the box, that the gift form is loading, hidden from sight', () => {
		const reserved = served(BOX).querySelector(RESERVE);
		expect(reserved?.getAttribute('role')).toBe('status');
		expect(reserved?.hasAttribute('aria-busy')).toBe(false);
		expect(
			[...(reserved?.children ?? [])].map((child) => [child.className, child.textContent])
		).toEqual([['vh', copy.GIFT_FORM_LOADING]]);
	});

	it('writes no amount of its own', () => {
		expect(renderToString(<DonateForm {...BOX} />)).not.toMatch(/\$\d/);
	});
});

describe('hydrating the server’s html', () => {
	it('meets no mismatch where the element upgraded first, and mounts the element after', async () => {
		const { host, recovered, complained } = await hydrateUpgraded(
			<DonateForm {...BOX} program="" programId="prog-food" openMonthly openTribute />
		);
		expect(recovered).toEqual([]);
		expect(complained).not.toHaveBeenCalled();
		const forms = host.querySelectorAll('bg-donate-form');
		expect(forms).toHaveLength(1);
		expect(elementAttributes(forms[0])).toEqual([
			['form', CONFIG.formId],
			['program', ''],
			['program-id', 'prog-food'],
			['open-monthly', ''],
			['open-tribute', '']
		]);
		expect(host.querySelector(RESERVE)).toBeNull();
		expect(host.querySelector('[role="status"]')).toBeNull();
		expect(host.textContent).not.toContain(copy.GIFT_FORM_LOADING);
	});

	it('carries the box’s two heights onto the element, which ./page.css holds until it is defined', async () => {
		const { host, served: html } = await hydrateUpgraded(<DonateForm {...BOX} />);
		expect(heights(host.querySelector('bg-donate-form'))).toEqual(
			heights(html.querySelector(RESERVE))
		);
		expect(heights(host.querySelector('bg-donate-form'))).toEqual({
			phone: `${RESERVE_HEIGHTS.phone}px`,
			wide: `${RESERVE_HEIGHTS.wide}px`
		});
	});

	it('hands on the program the element reports once it mounts', async () => {
		const onProgram = vi.fn();
		const { host } = await hydrateUpgraded(<DonateForm {...BOX} onProgram={onProgram} />);
		act(() => {
			host
				.querySelector('bg-donate-form')
				?.dispatchEvent(
					new CustomEvent('bg-donate:program', { detail: { programId: null, locked: false } })
				);
		});
		expect(onProgram).toHaveBeenCalledExactlyOnceWith({ programId: null, locked: false });
	});
});

describe('the mounted element', () => {
	it('carries the attributes it is handed and drops the ones taken away', () => {
		const { node, rerender } = mount({ ...BOX, program: '', openMonthly: true });
		expect(node.getAttribute('form')).toBe(CONFIG.formId);
		expect(node.getAttribute('program')).toBe('');
		expect(node.getAttribute('open-monthly')).toBe('');
		expect(node.hasAttribute('open-tribute')).toBe(false);
		expect(node.hasAttribute('program-id')).toBe(false);
		rerender({ ...BOX, program: 'prog-coats', openTribute: true });
		expect(node.getAttribute('program')).toBe('prog-coats');
		expect(node.hasAttribute('open-monthly')).toBe(false);
		expect(node.getAttribute('open-tribute')).toBe('');
	});

	it('hands on the program the element reports', () => {
		const onProgram = vi.fn();
		const { node } = mount({ ...BOX, onProgram });
		act(() => {
			node.dispatchEvent(
				new CustomEvent('bg-donate:program', { detail: { programId: 'prog-food', locked: true } })
			);
		});
		expect(onProgram).toHaveBeenCalledExactlyOnceWith({ programId: 'prog-food', locked: true });
	});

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
		await expect(loadConfig?.()).resolves.toBe(CONFIG);
		expect(element.defineDonateForm).toHaveBeenCalledWith(
			element.createFormRuntime.mock.results[0]?.value
		);
	});
});
