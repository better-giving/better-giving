import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { onTestFinished, vi } from 'vitest';
import type { SupporterOrg } from './shell';

// what every supporter screen's dom spec mounts it in: a document that lasts the case, under a
// router whose one route is the screen and whose action keeps what was posted to it.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export const ORG: SupporterOrg = {
	name: 'Harbor Light',
	logo: null,
	brandColour: null,
	footer: {
		legalName: 'Harbor Light',
		ein: null,
		addressLines: [],
		website: null,
		email: null,
		socialLinks: []
	}
};

/**
 * happy-dom draws nothing, so for the case a canvas takes every draw and hands back a few bytes, and a
 * chosen file measures `width` × `height`.
 */
export function stubPictures(width = 1600, height = 900): void {
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
		drawImage() {},
		measureText: (text: string) => ({ width: text.length * 8 })
	} as never);
	vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) =>
		done(new Blob([new Uint8Array([1])], { type: 'image/png' }))
	);
	vi.stubGlobal(
		'createImageBitmap',
		vi.fn(async () => ({ width, height, close() {} }))
	);
}

/** a crop as the cropper hands it over: a canvas at the size of what was kept. */
export function keptCanvas(width = 1600, height = 900): HTMLCanvasElement {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	return canvas;
}

/** chooses `file` in the photo's field, as the browser's own chooser does. */
export async function choosePhoto(
	root: HTMLElement,
	file: File = new File(['x'], 'pantry.jpg', { type: 'image/jpeg' })
): Promise<void> {
	const chooser = one<HTMLInputElement>(root, 'input[type="file"]:not([name])');
	Object.defineProperty(chooser, 'files', { value: [file], configurable: true });
	await act(async () => {
		chooser.dispatchEvent(new Event('change', { bubbles: true }));
	});
}

/** what the photo's field says is wrong and, on a line of its own, what to do. */
export const photoRefusal = (root: HTMLElement): (string | null)[] =>
	[one(root, '.ds-dropzone-err'), one(root, '.ds-dropzone-err + .ds-field-help')].map(
		(line) => line.textContent || null
	);

/** the screen at `/here`, and every body a form on it posted, each answered with `answer`'s. */
export function mountScreen(
	screen: () => ReactNode,
	answer: (posted: FormData) => unknown = () => null
): {
	readonly root: HTMLElement;
	readonly posted: FormData[];
} {
	const posted: FormData[] = [];
	const Stub = createRoutesStub([
		{
			path: '/here',
			Component: screen,
			action: async ({ request }) => {
				const body = await request.formData();
				posted.push(body);
				return answer(body);
			}
		}
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(<Stub initialEntries={['/here']} />));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return { root, posted };
}

/** the one element `selector` finds, or a failure naming it. */
export function one<E extends Element = HTMLElement>(root: ParentNode, selector: string): E {
	const found = root.querySelector<E>(selector);
	if (found === null) throw new Error(`nothing matches ${selector}`);
	return found;
}

/** the box a label names, by its `<label>` text or `aria-label`. */
export function boxLabelled(root: HTMLElement, words: string): HTMLInputElement {
	const label = [...root.querySelectorAll('label')].find(
		(found) => found.textContent?.trim() === words
	);
	if (label !== undefined) return one<HTMLInputElement>(root, `#${CSS.escape(label.htmlFor)}`);
	const named = [...root.querySelectorAll<HTMLInputElement>('input, textarea')].find(
		(found) => found.getAttribute('aria-label') === words
	);
	if (named !== undefined) return named;
	throw new Error(`no label reads ${words}`);
}

/** the button named `words`, by its `aria-label` where it has one. */
export function button(root: ParentNode, words: string): HTMLButtonElement {
	const found = [...root.querySelectorAll('button')].find(
		(candidate) => (candidate.getAttribute('aria-label') ?? candidate.textContent?.trim()) === words
	);
	if (found === undefined) throw new Error(`no button reads ${words}`);
	return found;
}

/** a press on the form's submit, the way a browser sends one, flushed. */
export async function submit(form: HTMLFormElement): Promise<void> {
	await act(async () => {
		form.requestSubmit(one<HTMLButtonElement>(form, 'button[type="submit"]'));
	});
}

/** a double press: two submits in one tick, before the router has drawn the first as out. */
export async function submitTwice(form: HTMLFormElement): Promise<void> {
	const press = one<HTMLButtonElement>(form, 'button[type="submit"]');
	await act(async () => {
		form.requestSubmit(press);
		form.requestSubmit(press);
	});
}
