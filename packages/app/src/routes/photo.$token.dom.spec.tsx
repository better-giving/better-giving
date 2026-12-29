import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { expect, it, onTestFinished, vi } from 'vitest';
import PhotoLink from './photo.$token';

// what the photo upload link draws and handles in the browser: dropzone selection and preview,
// refusal when submitting empty, and the added / expired states.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type ActionData = { placed: true } | { placed: false; error: string } | undefined;

function screen(live: boolean, actionData?: ActionData, onPost?: () => void) {
	const Stub = createRoutesStub([
		{
			path: '/photo/:token',
			action: () => {
				onPost?.();
				return null;
			},
			Component: () =>
				createElement(PhotoLink as never, {
					loaderData: { live },
					actionData,
					params: { token: 'tok' },
					matches: []
				})
		}
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(createElement(Stub, { initialEntries: ['/photo/tok'] })));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

it('shows the photo dropzone with accepted types and size limit when the link is live', () => {
	const root = screen(true);
	const zone = root.querySelector('[role="button"][aria-label="Choose a photo"]');

	expect(zone).not.toBeNull();
	expect(zone?.textContent).toContain('PNG, JPEG or WebP');
	expect(zone?.textContent).toContain('Up to 1.9 MB');
});

it('refuses an empty submit inline and does not post', () => {
	const posted = vi.fn();
	const root = screen(true, undefined, posted);
	const form = root.querySelector('form');

	act(() => {
		form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
	});

	expect(posted).not.toHaveBeenCalled();
	expect(root.querySelector('[role="alert"]')?.textContent).toBe('Choose a photo first.');
});

it('shows a preview with replace and remove controls once a photo is chosen, and clears it on remove', () => {
	const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:photo-1');
	const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
	onTestFinished(() => {
		createUrl.mockRestore();
		revokeUrl.mockRestore();
	});

	const root = screen(true);
	const input = root.querySelector<HTMLInputElement>('input[type="file"][name="file"]');
	const file = new File(['png'], 'coat-drive.png', { type: 'image/png' });
	Object.defineProperty(input, 'files', { value: [file], configurable: true });

	act(() => {
		input?.dispatchEvent(new Event('change', { bubbles: true }));
	});

	const preview = root.querySelector('img[alt="coat-drive.png"]');
	expect(preview?.getAttribute('src')).toBe('blob:photo-1');

	const remove = [...root.querySelectorAll('button')].find((b) =>
		b.textContent?.includes('Remove')
	);
	act(() => {
		remove?.click();
	});

	expect(root.querySelector('img[alt="coat-drive.png"]')).toBeNull();
	expect(root.querySelector('[role="button"][aria-label="Choose a photo"]')).not.toBeNull();
	expect(revokeUrl).toHaveBeenCalledWith('blob:photo-1');
});

it('shows the dead-link state when the link is expired and the done state after upload', () => {
	const dead = screen(false);
	expect(dead.querySelector('h1')?.textContent).toBe('Link no longer works');
	expect(dead.querySelector('form')).toBeNull();

	const added = screen(true, { placed: true });
	expect(added.querySelector('h1')?.textContent).toBe('Photo added');
	expect(added.textContent).toContain('Go back to the chat to carry on.');
});
