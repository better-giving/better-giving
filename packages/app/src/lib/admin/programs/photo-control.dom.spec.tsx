import { act, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { replaceRefusal } from '../page-edit/replace-photo';
import { ProgramPhotoControl, type ProgramPhotoControlProps } from './photo-control';

// a program's photo on its own screen in each state it can stand in: none, a pick uploading, a pick
// refused, a photo set, and one removed and not yet saved. Save changes writes the id the hidden box
// holds; the press and the refusal are ../page-edit/replace-photo.dom.spec.tsx's.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(node: ReactElement) {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	act(() => root.render(node));
	onTestFinished(() => {
		act(() => root.unmount());
		host.remove();
	});
	return host;
}

const PHOTO = '0192a4c1-0000-7000-8000-00000000000b';

const props = (over: Partial<ProgramPhotoControlProps> = {}): ProgramPhotoControlProps => ({
	imageId: PHOTO,
	name: 'photo_id',
	onCropped: () => {},
	onRemove: () => {},
	...over
});

const buttons = (host: HTMLElement) =>
	[...host.querySelectorAll('button')].map((button) => button.textContent);
const posted = (host: HTMLElement) =>
	host.querySelector<HTMLInputElement>('input[type="hidden"][name="photo_id"]')?.value;

it('is named as the program’s banner, optional, and described by what the picker takes', () => {
	const host = mount(<ProgramPhotoControl {...props()} />);
	const group = host.querySelector('fieldset');
	expect(group?.querySelector('legend')?.textContent).toBe('Banner image of program (optional)');
	expect(document.getElementById(group?.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
		'Valid types are: JPEG, PNG and WebP. Image should be at least 1200 x 300 pixels.4:1, 1600 x 400 pixels (recommended)'
	);
});

describe('each state', () => {
	it('none: offers Add banner alone, and posts no id', () => {
		const host = mount(<ProgramPhotoControl {...props({ imageId: null })} />);
		expect(buttons(host)).toEqual(['Add banner']);
		expect(host.querySelector('img')).toBeNull();
		expect(posted(host)).toBe('');
	});

	it('uploading: says so at the press, held', () => {
		const host = mount(<ProgramPhotoControl {...props({ imageId: null, state: 'uploading' })} />);
		expect(buttons(host)).toEqual(['Uploading']);
		expect(host.querySelector('button')?.getAttribute('aria-disabled')).toBe('true');
	});

	it('refused: says why under the press', () => {
		const words = replaceRefusal('too-large-after-resize');
		const host = mount(<ProgramPhotoControl {...props({ state: { refused: words } })} />);
		const press = host.querySelector('button');
		expect(
			document.getElementById(press?.getAttribute('aria-describedby') ?? '')?.textContent
		).toBe(words);
	});

	it('set: draws the photo as a 4:1 band by its id, posts the id, and offers Replace banner and Remove', () => {
		const host = mount(<ProgramPhotoControl {...props()} />);
		const art = host.querySelector('img');
		expect(art?.getAttribute('src')).toBe(`/image/${PHOTO}`);
		expect(art?.getAttribute('alt')).toBe('');
		expect(art?.className).toBe('adm-placed__art adm-placed__art--banner');
		expect(buttons(host)).toEqual(['Replace banner', 'Remove']);
		expect(posted(host)).toBe(PHOTO);
		expect(host.querySelector('input:not([type="file"]):not([type="hidden"])')).toBeNull();
	});

	it('removed: Remove reports the press, and the group then posts no id', () => {
		const onRemove = vi.fn();
		const host = mount(<ProgramPhotoControl {...props({ onRemove })} />);
		const remove = host.querySelector<HTMLButtonElement>('button[aria-label="Remove the banner"]');
		act(() => remove?.click());
		expect(onRemove).toHaveBeenCalledOnce();

		const after = mount(<ProgramPhotoControl {...props({ imageId: null })} />);
		expect(posted(after)).toBe('');
		expect(buttons(after)).toEqual(['Add banner']);
	});
});
