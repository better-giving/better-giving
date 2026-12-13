import { firstStepHeight } from '@better-giving/form/embed/reservation';
import type { FormConfig } from '@better-giving/form/v1';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import * as copy from './copy';
import {
	DonateForm,
	type DonateFormProps,
	PHONE_CARD_PX,
	RESERVE_PROPERTIES,
	WIDE_CARD_PX
} from './donate-form';
import { elementAttributes, hydrateUpgraded, RESERVE, servedConfig } from './hydrate-form.testing';

// the one place a donor page mounts the gift form (./donate-form.tsx): the reserved box the server
// writes in the element's place, at the first step its config draws, the element and its
// attributes as react mounts and keeps them once hydrated, the loader script, the program the
// element reports, and the preview's own definition of the element over the draft's config.
//
// the box's heights are `firstStepHeight` read off the form's sheets as `?raw`, which this pool
// reads because vitest.config.ts includes the form's sheets in `css`.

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

const PROGRAMS: FormConfig['program'] = {
	mode: 'choice',
	options: [
		{ id: 'prog-food', name: 'Food pantry' },
		{ id: 'prog-coats', name: 'Warm coats' }
	]
};

/** configs whose first steps stand at different heights, each by what it holds. */
const SHAPES: readonly (readonly [string, FormConfig])[] = [
	['card alone, one cadence, three suggestions', CONFIG],
	[
		'both cadences and a way to give besides card',
		{ ...CONFIG, frequencies: ['one_time', 'monthly'], paymentMethods: ['card', 'ach', 'paypal'] }
	],
	[
		'six suggestions',
		{
			...CONFIG,
			currencies: [
				{
					...CONFIG.currencies[0],
					suggestedAmountsMinor: [1000, 2500, 5000, 10_000, 25_000, 50_000]
				}
			]
		}
	],
	['a cause to pick', { ...CONFIG, program: PROGRAMS }]
];

/** the two heights a node carries, as ./page.css reads them. */
function heights(node: Element | null | undefined) {
	const style = (node as HTMLElement | null | undefined)?.style;
	return {
		phone: style?.getPropertyValue(RESERVE_PROPERTIES.phone),
		wide: style?.getPropertyValue(RESERVE_PROPERTIES.wide)
	};
}

function reckoned(config: FormConfig, programOnPage: boolean) {
	return {
		phone: `${firstStepHeight(config, { programOnPage }, PHONE_CARD_PX)}px`,
		wide: `${firstStepHeight(config, { programOnPage }, WIDE_CARD_PX)}px`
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
			<DonateForm config={CONFIG} program="" programId="prog-food" openMonthly openTribute />
		);
		expect(html).not.toContain('<bg-donate-form');
		expect(html).toContain('<script src="/embed.js" async="">');
		expect(html).not.toContain('<style');
		const holder = document.createElement('div');
		holder.innerHTML = html;
		expect(holder.querySelectorAll(RESERVE)).toHaveLength(1);
	});

	it.each(SHAPES)(
		'draws the box at the first step %s stands at, on a phone and wide',
		(_, config) => {
			const drawn = heights(served({ config }).querySelector(RESERVE));
			expect(drawn).toEqual(reckoned(config, false));
			expect(drawn.wide).not.toBe(drawn.phone);
		}
	);

	it('draws different heights for configs whose first steps differ', () => {
		const drawn = SHAPES.map(
			([, config]) => heights(served({ config }).querySelector(RESERVE)).wide
		);
		expect(new Set(drawn).size).toBe(SHAPES.length);
	});

	it('leaves the program select out where the page holds the program, by its chooser or its own', () => {
		const config = { ...CONFIG, program: PROGRAMS };
		const formDraws = heights(served({ config }).querySelector(RESERVE));
		const chooser = heights(served({ config, program: '' }).querySelector(RESERVE));
		const programPage = heights(served({ config, programId: 'prog-food' }).querySelector(RESERVE));

		expect(chooser).toEqual(reckoned(config, true));
		expect(programPage).toEqual(reckoned(config, true));
		expect(chooser).toEqual(heights(served({ config: CONFIG }).querySelector(RESERVE)));
		expect(Number.parseFloat(formDraws.wide ?? '')).toBeGreaterThan(
			Number.parseFloat(chooser.wide ?? '')
		);
	});

	it('holds words a screen reader reads at the box, that the gift form is loading, hidden from sight', () => {
		const reserved = served({ config: CONFIG }).querySelector(RESERVE);
		expect(reserved?.getAttribute('role')).toBe('status');
		expect(reserved?.hasAttribute('aria-busy')).toBe(false);
		expect(
			[...(reserved?.children ?? [])].map((child) => [child.className, child.textContent])
		).toEqual([['vh', copy.GIFT_FORM_LOADING]]);
	});

	it('writes no amount of its own', () => {
		expect(renderToString(<DonateForm config={CONFIG} />)).not.toMatch(/\$\d/);
	});
});

describe('hydrating the server’s html', () => {
	it('meets no mismatch where the element upgraded first, and mounts the element after', async () => {
		const { host, recovered, complained } = await hydrateUpgraded(
			<DonateForm config={CONFIG} program="" programId="prog-food" openMonthly openTribute />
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
		const config = { ...CONFIG, program: PROGRAMS };
		const { host, served: html } = await hydrateUpgraded(<DonateForm config={config} />);
		expect(heights(host.querySelector('bg-donate-form'))).toEqual(
			heights(html.querySelector(RESERVE))
		);
		expect(heights(host.querySelector('bg-donate-form'))).toEqual(reckoned(config, false));
	});

	it('hands on the program the element reports once it mounts', async () => {
		const onProgram = vi.fn();
		const { host } = await hydrateUpgraded(<DonateForm config={CONFIG} onProgram={onProgram} />);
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
		const { node, rerender } = mount({ config: CONFIG, program: '', openMonthly: true });
		expect(node.getAttribute('form')).toBe(CONFIG.formId);
		expect(node.getAttribute('program')).toBe('');
		expect(node.getAttribute('open-monthly')).toBe('');
		expect(node.hasAttribute('open-tribute')).toBe(false);
		expect(node.hasAttribute('program-id')).toBe(false);
		rerender({ config: CONFIG, program: 'prog-coats', openTribute: true });
		expect(node.getAttribute('program')).toBe('prog-coats');
		expect(node.hasAttribute('open-monthly')).toBe(false);
		expect(node.getAttribute('open-tribute')).toBe('');
	});

	it('hands on the program the element reports', () => {
		const onProgram = vi.fn();
		const { node } = mount({ config: CONFIG, onProgram });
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
		act(() => root.render(<DonateForm config={CONFIG} />));
		expect(own.head.querySelector('script[src="/embed.js"]')).not.toBeNull();
		expect(element.defineDonateForm).not.toHaveBeenCalled();
	});
});

describe('the preview of a draft', () => {
	it('defines the element over the draft’s config on this origin, and loads no loader', async () => {
		expect(renderToString(<DonateForm config={CONFIG} preview />)).not.toContain('<script');
		mount({ config: CONFIG, preview: true });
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
