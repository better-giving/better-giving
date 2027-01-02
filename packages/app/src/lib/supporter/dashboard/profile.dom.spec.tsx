import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	boxLabelled,
	button,
	choosePhoto,
	keptCanvas,
	mountScreen,
	one,
	photoRefusal,
	stubPictures,
	submit
} from '../area/area.testing';
import { PHOTO_FILE_FIELD, PROFILE_FORM } from '../area/forms';
import { EditProfile, type EditProfileProps } from './profile';

// /fundraise/profile: seeded from the profile, the photo stored as it is chosen and named by the
// save, and each photo turned down before or after its crop.

// happy-dom lays nothing out, so the crop's frame is never measured: Use this photo here hands back
// a cut as the cropper would, larger than a profile keeps, and what is sent of it is a few bytes.
vi.mock(import('../area/photo-crop-dialog'), () => ({
	PhotoCropDialog: ({ onCrop }) => (
		<button type="button" onClick={() => onCrop(keptCanvas(900, 900))}>
			Use this photo
		</button>
	)
}));
vi.mock(import('@better-giving/operator/images/resize'), async (original) => ({
	...(await original()),
	resizeImage: async (file) => ({ ok: true, blob: file, width: 384, height: 384 })
}));

beforeEach(() => stubPictures(1200, 1600));

const BASE: EditProfileProps = {
	profile: { name: 'Maya Reyes', email: 'maya@example.org', photoId: null },
	campaigns: 1,
	uploadUrl: '/fundraise/photo?for=profile',
	savedAt: null,
	saving: false,
	saveRefused: false
};

const profile = (props: Partial<EditProfileProps> = {}) =>
	mountScreen(() => <EditProfile {...BASE} {...props} />);

const formOf = (root: HTMLElement) => one<HTMLFormElement>(root, `form#${PROFILE_FORM.id}`);

describe('Edit profile', () => {
	it.each([
		[0, 'If you start a campaign, your photo and name show on its page.'],
		[1, 'Your photo and name show on your campaign’s public page.'],
		[3, 'Your photo and name show on your campaigns’ public pages.']
	])('says where the photo and the name show, with %i campaigns', (campaigns, said) => {
		expect(one(profile({ campaigns }).root, 'h1 + p').textContent).toBe(said);
	});

	it('shows the email as a fact and no box, and posts the name and the photo', async () => {
		const { root, posted } = profile({
			profile: { ...BASE.profile, photoId: 'img-1' }
		});
		expect(one(root, 'dd').textContent).toBe('maya@example.org');
		boxLabelled(root, 'Name').value = 'Maya R.';
		await submit(formOf(root));
		expect(Object.fromEntries(posted[0] ?? [])).toEqual({
			intent: 'save',
			name: 'Maya R.',
			photo_id: 'img-1'
		});
	});

	it('refuses an empty name under its box, and lands on it', async () => {
		const { root, posted } = profile();
		const name = boxLabelled(root, 'Name');
		name.value = '';
		await submit(formOf(root));
		expect(posted).toHaveLength(0);
		expect(one(root, `#${name.id}-err`).textContent).toBe('required');
		expect(document.activeElement).toBe(name);
	});

	it('stores the cut as a small square, draws it, and posts its id', async () => {
		const drawn: number[][] = [];
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
			drawImage: (_from: unknown, ...at: number[]) => drawn.push(at)
		} as never);
		const upload = vi.fn(async (_url: string, _init: RequestInit) =>
			Response.json({ id: 'img-2' })
		);
		vi.stubGlobal('fetch', upload);
		const { root, posted } = profile();
		await choosePhoto(root);
		await act(async () => button(root, 'Use this photo').click());
		expect(drawn).toEqual([[0, 0, 384, 384]]);
		expect(upload.mock.calls[0]?.[0]).toBe('/fundraise/photo?for=profile');
		expect(one(root, '.ds-dropzone-img > img').getAttribute('src')).toBe('/image/img-2');
		expect(document.activeElement).toBe(button(root, 'Replace photo'));
		await submit(formOf(root));
		expect(posted[0]?.get('photo_id')).toBe('img-2');
		expect(posted[0]?.has(PHOTO_FILE_FIELD)).toBe(false);
	});

	it('offers Crop only for a photo chosen on this visit, whose file is still here', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => Response.json({ id: 'img-2' }))
		);
		const { root } = profile({ profile: { ...BASE.profile, photoId: 'img-1' } });
		expect(root.querySelector('[aria-label="Crop photo"]')).toBeNull();
		await choosePhoto(root);
		await act(async () => button(root, 'Use this photo').click());
		act(() => button(root, 'Crop photo').click());
		expect(button(root, 'Use this photo')).toBeTruthy();
	});

	it('turns down an image smaller than the circle, with no crop', async () => {
		stubPictures(120, 400);
		const { root } = profile();
		await choosePhoto(root);
		expect(photoRefusal(root)).toEqual([
			'That image is only 120 pixels wide. A photo needs at least 192.',
			'Choose a larger one.'
		]);
		expect(root.textContent).not.toContain('Use this photo');
	});

	it('posts no photo once it is removed', async () => {
		const { root, posted } = profile({ profile: { ...BASE.profile, photoId: 'img-1' } });
		act(() => button(root, 'Remove photo').click());
		await submit(formOf(root));
		expect(posted[0]?.get('photo_id')).toBe('');
	});

	it('shows Reset changes beside Save changes only while dirty, including photo changes', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => Response.json({ id: 'img-2' }))
		);
		const { root } = profile({ profile: { ...BASE.profile, photoId: 'img-1' } });
		const actions = () =>
			[...root.querySelectorAll('.ds-form-section-actions .ds-btn')].map((el) => el.textContent);
		expect(actions()).toEqual(['Save changes']);

		const name = boxLabelled(root, 'Name');
		act(() => {
			name.value = 'Maya R.';
			name.dispatchEvent(new Event('input', { bubbles: true }));
		});
		expect(actions()).toEqual(['Save changes', 'Reset changes']);

		await act(async () => {
			button(root, 'Reset changes').click();
			await new Promise((done) => setTimeout(done));
		});
		expect(name.value).toBe('Maya Reyes');
		expect(actions()).toEqual(['Save changes']);

		await choosePhoto(root);
		await act(async () => button(root, 'Use this photo').click());
		expect(actions()).toEqual(['Save changes', 'Reset changes']);

		await act(async () => {
			button(root, 'Reset changes').click();
			await new Promise((done) => setTimeout(done));
		});
		expect(actions()).toEqual(['Save changes']);

		act(() => button(root, 'Remove photo').click());
		expect(actions()).toEqual(['Save changes', 'Reset changes']);
	});
});
