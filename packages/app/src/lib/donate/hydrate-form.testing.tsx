import { act, type ReactElement } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { onTestFinished, vi } from 'vitest';

// a donor page as the browser meets it: the server's html in the document, every
// `<bg-donate-form>` in it upgraded by /embed.js before react hydrates, then the hydration.
// upgrading puts a light-dom child in the element (`#openPaymentBox` in
// packages/form/src/element.ts), which react's hydration does not expect.

/** the box ./donate-form.tsx draws in the element's place until hydrated. */
export const RESERVE = '[data-gift-form-reserve]';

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
