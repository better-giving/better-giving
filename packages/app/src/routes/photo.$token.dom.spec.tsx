import { IMAGE_UPLOAD_MAX } from '@better-giving/operator/images/resize';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { expect, it, onTestFinished, vi } from 'vitest';
import PhotoLink from './photo.$token';

// what the photo upload link draws and handles in the browser: dropzone pick/drop/replace/remove,
// client-side validation and submit handoff, pending lock, server refusals, and done/expired views.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type ActionData = { placed: true } | { placed: false; error: string } | undefined;

function screen(live: boolean, actionData?: ActionData, onPost?: (form: FormData) => unknown) {
	const Stub = createRoutesStub([
		{
			path: '/photo/:token',
			action: async ({ request }) => {
				const body = await request.formData();
				return (await onPost?.(body)) ?? null;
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

function chooseFile(root: HTMLElement, file: File) {
	const chooser = root.querySelector<HTMLInputElement>('input[type="file"]:not([name])');
	expect(chooser).not.toBeNull();
	Object.defineProperty(chooser, 'files', { value: [file], configurable: true });
	act(() => {
		chooser?.dispatchEvent(new Event('change', { bubbles: true }));
	});
}

function dropFiles(target: Element, files: File[]) {
	const event = new Event('drop', { bubbles: true, cancelable: true });
	Object.defineProperty(event, 'dataTransfer', { value: { files } });
	act(() => {
		target.dispatchEvent(event);
	});
}

it('shows the photo dropzone with accepted types and size limit, and opens the picker on click, Enter, and Space', () => {
	const root = screen(true);
	const zone = root.querySelector<HTMLElement>('[role="button"][aria-label="Choose a photo"]');
	const chooser = root.querySelector<HTMLInputElement>('input[type="file"]:not([name])');
	expect(zone).not.toBeNull();
	expect(chooser).not.toBeNull();
	expect(zone?.textContent).toContain('PNG, JPEG or WebP');
	expect(zone?.textContent).toContain('Up to 1.9 MB');

	const clicked = vi.spyOn(chooser as HTMLInputElement, 'click').mockImplementation(() => {});
	act(() => {
		zone?.click();
		zone?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		zone?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
	});
	expect(clicked).toHaveBeenCalledTimes(3);
});

it('refuses an empty submit inline and posts once a photo is chosen, locking controls while pending', async () => {
	vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:photo-submit');
	vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

	let release: (() => void) | undefined;
	const posted = vi.fn(
		(_body: FormData) =>
			new Promise<null>((resolve) => {
				release = () => resolve(null);
			})
	);
	const root = screen(true, undefined, posted);
	const submitButton = () =>
		[...root.querySelectorAll<HTMLButtonElement>('button')].find(
			(b) => b.textContent?.trim() === 'Add photo'
		);

	// empty submit is refused inline before posting
	act(() => {
		submitButton()?.click();
	});
	expect(posted).not.toHaveBeenCalled();
	expect(root.querySelector('[role="alert"]')?.textContent).toBe('Choose a photo first.');

	// choosing a valid photo clears the error and submits the form, locking controls while in flight
	const file = new File(['png'], 'pantry.png', { type: 'image/png' });
	chooseFile(root, file);
	expect(root.querySelector('[role="alert"]')?.textContent).toBe('');

	act(() => {
		submitButton()?.click();
	});
	await vi.waitFor(() => expect(posted).toHaveBeenCalledTimes(1));
	const uploaded = posted.mock.calls[0]?.[0]?.get('file');
	expect(uploaded).toBeInstanceOf(File);
	expect((uploaded as File).name).toBe('pantry.png');
	expect(submitButton()?.getAttribute('aria-busy')).toBe('true');
	expect(submitButton()?.getAttribute('aria-disabled')).toBe('true');
	const replace = [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
		b.textContent?.includes('Replace photo')
	);
	const remove = [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
		b.textContent?.includes('Remove')
	);
	expect(replace?.disabled).toBe(true);
	expect(remove?.disabled).toBe(true);

	await act(async () => {
		release?.();
	});
});

it('previews, replaces (revoking the prior blob URL), and removes a chosen photo', () => {
	const createUrl = vi
		.spyOn(URL, 'createObjectURL')
		.mockReturnValueOnce('blob:photo-1')
		.mockReturnValueOnce('blob:photo-2');
	const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

	const root = screen(true);
	const chooser = root.querySelector<HTMLInputElement>('input[type="file"]:not([name])');
	const clickSpy = vi.spyOn(chooser as HTMLInputElement, 'click').mockImplementation(() => {});

	chooseFile(root, new File(['first'], 'coat-drive.png', { type: 'image/png' }));
	expect(root.querySelector('img[alt="coat-drive.png"]')?.getAttribute('src')).toBe('blob:photo-1');
	expect(root.querySelector('[role="group"][aria-label="Selected photo"]')).not.toBeNull();

	const replace = [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
		b.textContent?.includes('Replace photo')
	);
	act(() => {
		replace?.click();
	});
	expect(clickSpy).toHaveBeenCalledTimes(1);

	chooseFile(root, new File(['second'], 'spring-drive.webp', { type: 'image/webp' }));
	expect(createUrl).toHaveBeenCalledTimes(2);
	expect(revokeUrl).toHaveBeenCalledWith('blob:photo-1');
	expect(root.querySelector('img[alt="spring-drive.webp"]')?.getAttribute('src')).toBe(
		'blob:photo-2'
	);

	const remove = [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
		b.textContent?.includes('Remove')
	);
	act(() => {
		remove?.click();
	});
	expect(root.querySelector('img')).toBeNull();
	expect(root.querySelector('[role="button"][aria-label="Choose a photo"]')).not.toBeNull();
	expect(revokeUrl).toHaveBeenCalledWith('blob:photo-2');
});

it('handles drag-and-drop selection, preview replacement, and refuses multiple, wrong-type, or oversized files', () => {
	vi.spyOn(URL, 'createObjectURL')
		.mockReturnValueOnce('blob:drop-1')
		.mockReturnValueOnce('blob:drop-2');
	vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

	const root = screen(true);
	const zone = root.querySelector('[role="button"][aria-label="Choose a photo"]') as HTMLElement;

	// multiple files refused
	dropFiles(zone, [
		new File(['a'], 'a.png', { type: 'image/png' }),
		new File(['b'], 'b.png', { type: 'image/png' })
	]);
	expect(root.querySelector('[role="alert"]')?.textContent).toBe('Drop one file at a time.');
	expect(root.querySelector('img')).toBeNull();

	// non-image refused
	dropFiles(zone, [new File(['pdf'], 'flyer.pdf', { type: 'application/pdf' })]);
	expect(root.querySelector('[role="alert"]')?.textContent).toContain('PNG, JPEG or WebP');
	expect(root.querySelector('img')).toBeNull();

	// oversized image refused
	const huge = new File([new Uint8Array(IMAGE_UPLOAD_MAX + 1)], 'huge.jpg', { type: 'image/jpeg' });
	dropFiles(zone, [huge]);
	expect(root.querySelector('[role="alert"]')?.textContent).toContain('1.9 MB');
	expect(root.querySelector('img')).toBeNull();

	// valid single drop selects the photo
	dropFiles(zone, [new File(['ok'], 'hall.jpg', { type: 'image/jpeg' })]);
	expect(root.querySelector('img[alt="hall.jpg"]')?.getAttribute('src')).toBe('blob:drop-1');

	// dropping a valid replacement onto the preview swaps it
	const group = root.querySelector('[role="group"][aria-label="Selected photo"]') as HTMLElement;
	dropFiles(group, [new File(['ok2'], 'garden.png', { type: 'image/png' })]);
	expect(root.querySelector('img[alt="garden.png"]')?.getAttribute('src')).toBe('blob:drop-2');
});

it('shows a server refusal banner while live, keeps it on an invalid pick, and clears it once a valid photo is picked', () => {
	vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:retry');
	vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

	const root = screen(true, { placed: false, error: 'That file could not be read.' });
	expect(root.textContent).toContain('Not added');
	expect(root.textContent).toContain('That file could not be read.');

	chooseFile(root, new File(['pdf'], 'flyer.pdf', { type: 'application/pdf' }));
	expect(root.textContent).toContain('That file could not be read.');

	chooseFile(root, new File(['retry'], 'retry.png', { type: 'image/png' }));
	expect(root.textContent).not.toContain('That file could not be read.');
});

it('keeps the refusal reason visible when a failed post spent the link', () => {
	const root = screen(false, { placed: false, error: 'This link has already been used.' });
	expect(root.querySelector('h1')?.textContent).toBe('Add a photo');
	expect(root.textContent).toContain('Not added');
	expect(root.textContent).toContain('This link has already been used.');
	expect(root.querySelector('form')).toBeNull();
});

it('shows the dead-link state when the link is expired', () => {
	const root = screen(false);
	expect(root.querySelector('h1')?.textContent).toBe('Link no longer works');
	expect(root.querySelector('form')).toBeNull();
});

it('shows the done state once the photo is added', () => {
	const root = screen(true, { placed: true });
	expect(root.querySelector('h1')?.textContent).toBe('Photo added');
	expect(root.textContent).toContain('Go back to the chat to carry on.');
});
