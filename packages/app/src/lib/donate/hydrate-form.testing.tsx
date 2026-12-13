import type { FormConfig } from '@better-giving/form/v1';
import { act, type ReactElement } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { onTestFinished, vi } from 'vitest';
import type { GiftFormReserve } from '../server/pages/reserve';

// a donor page as the browser meets it: the server's html in the document, every
// `<bg-donate-form>` in it upgraded by /embed.js before react hydrates, then the hydration.
// upgrading puts a light-dom child in the element (`#openPaymentBox` in
// packages/form/src/element.ts), which react's hydration does not expect.

/** the box ./donate-form.tsx draws in the element's place until hydrated. */
export const RESERVE = '[data-gift-form-reserve]';

/** two heights a loader could hand the box (`giftFormReserve` in $lib/server/pages/reserve.ts). */
export const RESERVE_HEIGHTS: GiftFormReserve = { phone: 447.5, wide: 463.5 };

const RULE = { percent: 0.029, fixedMinor: 30 };

/**
 * a served config for the form `formId`: card alone, one cadence, three suggestions and no cause to
 * pick, which is what the box's height is reckoned from.
 */
export function servedConfig(formId: string): FormConfig {
	return {
		formId,
		providers: [{ name: 'stripe', publishableKey: 'pk_test_spec' }],
		currencies: [
			{
				code: 'USD',
				suggestedAmountsMinor: [2500, 5000, 10_000],
				feeRules: {
					card: RULE,
					ach: RULE,
					apple_pay: RULE,
					google_pay: RULE,
					paypal: RULE,
					venmo: RULE,
					daf: RULE,
					crypto: RULE,
					stock: RULE,
					ira_qcd: RULE
				}
			}
		],
		minAmountMinor: 500,
		maxAmountMinor: 500_000,
		frequencies: ['one_time'],
		paymentMethods: ['card'],
		feeCoverage: 'optional',
		locale: 'en-US',
		orgLegalName: 'Northside Neighbors',
		ein: '84-2913377',
		deductibilityStatement: 'Northside Neighbors is a 501(c)(3).'
	};
}

/**
 * the element's attributes as name and value, less the `style` that carries the box's two heights
 * (`RESERVE_PROPERTIES` in ./donate-form.tsx), which ./donate-form.dom.spec.tsx holds.
 */
export function elementAttributes(node: Element | null | undefined): [string, string][] {
	return [...(node?.attributes ?? [])]
		.filter((attribute) => attribute.name !== 'style')
		.map((attribute) => [attribute.name, attribute.value]);
}

/**
 * what a gift step is drawn with: its controls, and the element's `::part()` names
 * (packages/form/src/parts.ts). the element draws these in its shadow root, so a donor page's own
 * tree holds none of them.
 */
export const STEP_MARKUP = 'input, select, textarea, fieldset, [part]';

export type Hydrated = {
	readonly host: HTMLElement;
	/** the server's html as it reached the document, before anything upgraded. */
	readonly served: HTMLElement;
	readonly recovered: readonly unknown[];
	readonly complained: ReturnType<typeof vi.spyOn>;
};

export async function hydrateUpgraded(tree: ReactElement): Promise<Hydrated> {
	const host = document.createElement('div');
	host.innerHTML = renderToString(tree);
	document.body.appendChild(host);
	const served = host.cloneNode(true) as HTMLElement;
	// a whole document's render sends the loader in the head, where react finds it again
	const scripts = [...host.querySelectorAll('script')];
	for (const script of scripts) document.head.appendChild(script);
	for (const sent of host.querySelectorAll('bg-donate-form')) {
		const box = document.createElement('div');
		box.setAttribute('slot', 'payment');
		box.style.display = 'block';
		sent.appendChild(box);
	}
	const recovered: unknown[] = [];
	const complained = vi.spyOn(console, 'error');
	const mounted = await act(async () =>
		hydrateRoot(host, tree, { onRecoverableError: (error) => recovered.push(error) })
	);
	onTestFinished(() => {
		complained.mockRestore();
		act(() => mounted.unmount());
		host.remove();
		for (const script of scripts) script.remove();
	});
	return { host, served, recovered, complained };
}
