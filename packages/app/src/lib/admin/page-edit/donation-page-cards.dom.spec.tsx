import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { settled } from '../settings/settled.testing';
import { BANNER_REFUSED } from '../settings/banner-crop';
import type { CropRect, Cropped } from '../settings/crop-image';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import type { DonationPageGeneralSeed } from '$lib/page/edit-forms';
import { DonationPageGeneralCard } from './donation-page-cards';

// the title card: what its Save posts, how a banner picked, cropped, uploaded and taken off
// reaches that post, and what the card says of a save turned away. the crop step itself is
// ../settings/banner-crop-dialog.dom.spec.tsx's; the crop is stood in for, since happy-dom decodes
// no image.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cropBanner = vi.hoisted(() =>
	vi.fn(
		async (_file: File, _band: CropRect): Promise<Cropped> => ({
			ok: true,
			blob: new Blob(['band'], { type: 'image/png' })
		})
	)
);

vi.mock('$lib/admin/settings/banner-image', () => ({ cropBanner }));

afterEach(() => {
	cropBanner.mockClear();
	vi.restoreAllMocks();
});

const SEED: DonationPageGeneralSeed = {
	boxes: { heading: 'Clean water.', share_message: '', banner_image_id: '' },
	banner: null
};
const STORED: DonationPageGeneralSeed = {
	boxes: { ...SEED.boxes, banner_image_id: 'img_1' },
	banner: { imageId: 'img_1', src: '/image/img_1' }
};
const PICKED = new File(['png'], 'harbor-banner.png', { type: 'image/png' });

const LANDED = async () => ({ id: 'img_2', width: 2400, height: 600 });

/** a save turned away over one box, as the screen's action answers it. */
const refusal = (box: string, sentence: string) => ({
	form: { id: 'donation-page-general', result: { status: 'error', error: { [box]: [sentence] } } }
});

/** the card over `seed`, the images route answering as `upload` says and the save as `answer`. */
function card(
	seed: DonationPageGeneralSeed,
	upload: () => Promise<unknown> = LANDED,
	answer: () => unknown = () => null
) {
	const saves: Record<string, string>[] = [];
	const uploads: FormDataEntryValue[] = [];
	const Stub = createRoutesStub([
		{
			path: '/admin/donation-page',
			action: async ({ request }) => {
				const body = await request.formData();
				saves.push(Object.fromEntries([...body].map(([name, value]) => [name, String(value)])));
				return answer();
			},
			Component: () => createElement(DonationPageGeneralCard, { seed, version: 3 })
		},
		{
			path: '/admin/images',
			action: async ({ request }) => {
				const file = (await request.formData()).get('file');
				if (file !== null) uploads.push(file);
				return upload();
			}
		}
	]);
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(createElement(Stub, { initialEntries: ['/admin/donation-page'] })));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return { root, saves, uploads };
}

function button(within: ParentNode, name: string): HTMLButtonElement {
	const found = [...within.querySelectorAll('button')].find(
		(one) => one.textContent === name || one.getAttribute('aria-label') === name
	);
	if (found === undefined) throw new Error(`no ${name} button`);
	return found;
}

const save = (root: HTMLElement) => button(root, 'Save changes');
const held = (root: HTMLElement) => save(root).getAttribute('aria-disabled') === 'true';
const art = (root: HTMLElement) => root.querySelector('img.adm-placed__art--banner');

const typed = { heading: 'Clean water for every town.', share_message: 'No one walks for water.' };

function type(root: HTMLElement, box: keyof typeof typed) {
	const area = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${box}"]`);
	if (area === null) throw new Error(`no ${box} box`);
	act(() => {
		Object.getOwnPropertyDescriptor(
			area instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype,
			'value'
		)?.set?.call(area, typed[box]);
		area.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

/** a file picked and its crop saved, the photo drawn 600 × 400 and 2400 × 1600 of its own. */
async function pickAndCrop(root: HTMLElement) {
	const input = root.querySelector<HTMLInputElement>('input[type="file"]');
	if (input === null) throw new Error('no file input');
	Object.defineProperty(input, 'files', { value: [PICKED], configurable: true });
	act(() => {
		input.dispatchEvent(new Event('change', { bubbles: true }));
	});
	await settled(() => document.querySelector('.adm-cropper__image'));
	const image = document.querySelector<HTMLImageElement>('.adm-cropper__image');
	const viewport = document.querySelector<HTMLElement>('.adm-cropper__viewport');
	const dialog = document.querySelector('dialog');
	if (image === null || viewport === null || dialog === null) throw new Error('no crop step');
	vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(
		DOMRect.fromRect({ x: 0, y: 0, width: 600, height: 400 })
	);
	Object.defineProperty(image, 'naturalWidth', { value: 2400 });
	Object.defineProperty(image, 'naturalHeight', { value: 1600 });
	await act(async () => {
		image.dispatchEvent(new Event('load'));
	});
	await act(async () => button(dialog, 'Save banner').click());
}

describe('the title card', () => {
	it('uploads a cropped banner, writes it nowhere, and posts its id with the texts at Save', async () => {
		const { root, saves, uploads } = card(SEED);
		expect(root.querySelector('footer')).toBeNull();

		await pickAndCrop(root);

		await vi.waitFor(() => expect(art(root)?.getAttribute('src')).toBe('/image/img_2'));
		expect(cropBanner).toHaveBeenCalledExactlyOnceWith(PICKED, {
			x: 0,
			y: 500,
			width: 2400,
			height: 600
		});
		expect(uploads).toHaveLength(1);
		expect(saves).toEqual([]);
		expect(held(root)).toBe(false);

		await act(async () => save(root).click());

		await vi.waitFor(() =>
			expect(saves).toEqual([
				{
					[WHICH_FORM]: 'donation-page-general',
					[RECORD_VERSION]: '3',
					heading: 'Clean water.',
					share_message: '',
					banner_image_id: 'img_2'
				}
			])
		);
	});

	it.each(['heading', 'share_message'] as const)(
		'opens Save for a changed %s and posts it',
		async (box) => {
			const { root, saves } = card(STORED);
			expect(root.querySelector('footer')).toBeNull();

			type(root, box);

			expect(held(root)).toBe(false);
			await act(async () => save(root).click());
			await vi.waitFor(() => expect(saves).toHaveLength(1));
			expect(saves[0]).toMatchObject({ ...STORED.boxes, [box]: typed[box] });
		}
	);

	it('discards both a removed banner and a replacement along with unsaved text', async () => {
		const { root, saves } = card(STORED);
		await act(async () => button(root, 'Remove the banner').click());
		await act(async () => button(root, 'Discard').click());
		expect(art(root)?.getAttribute('src')).toBe('/image/img_1');
		type(root, 'heading');
		await pickAndCrop(root);
		await vi.waitFor(() => expect(art(root)?.getAttribute('src')).toBe('/image/img_2'));
		await act(async () => button(root, 'Discard').click());
		expect(art(root)?.getAttribute('src')).toBe('/image/img_1');
		const heading = root.querySelector<HTMLInputElement>('input[name="heading"]');
		expect(heading?.value).toBe('Clean water.');
		expect(document.activeElement).toBe(heading);
		expect(saves).toEqual([]);
	});

	it('takes a banner off at Save, not at Remove', async () => {
		const { root, saves } = card(STORED);
		expect(art(root)?.getAttribute('src')).toBe('/image/img_1');

		await act(async () => button(root, 'Remove the banner').click());

		expect(art(root)).toBeNull();
		expect(saves).toEqual([]);
		await act(async () => save(root).click());
		await vi.waitFor(() => expect(saves).toHaveLength(1));
		expect(saves[0]?.banner_image_id).toBe('');
	});

	it('holds a changed card’s Save while a banner is uploading', async () => {
		const { root, uploads } = card(STORED, () => new Promise(() => {}));
		await act(async () => button(root, 'Remove the banner').click());
		expect(held(root)).toBe(false);

		await pickAndCrop(root);

		await vi.waitFor(() => expect(uploads).toHaveLength(1));
		expect(held(root)).toBe(true);
	});

	it('holds a changed card’s Save while a banner is being cut, before its upload starts', async () => {
		cropBanner.mockImplementationOnce(() => new Promise(() => {}));
		const { root, uploads } = card(STORED);
		await act(async () => button(root, 'Remove the banner').click());
		expect(held(root)).toBe(false);

		await pickAndCrop(root);

		expect(cropBanner).toHaveBeenCalledOnce();
		expect(uploads).toEqual([]);
		expect(held(root)).toBe(true);
	});

	it('shows a refused text’s reason on its box', async () => {
		const sentence = 'Keep this to at most 2,000 characters.';
		const { root } = card(SEED, LANDED, () => refusal('heading', sentence));
		type(root, 'heading');

		await act(async () => save(root).click());

		const area = root.querySelector('input[name="heading"]');
		await vi.waitFor(() => expect(area?.getAttribute('aria-invalid')).toBe('true'));
		const described = area?.getAttribute('aria-describedby')?.split(' ') ?? [];
		expect(described.map((id) => document.getElementById(id)?.textContent)).toContain(sentence);
		expect(document.activeElement).toBe(area);
		await act(async () => button(root, 'Discard').click());
		expect(root.textContent).not.toContain(sentence);
		expect(root.querySelector<HTMLInputElement>('input[name="heading"]')?.value).toBe(
			'Clean water.'
		);
	});

	it('shows a refused banner’s reason once, again when it is refused again, and until the next pick', async () => {
		const sentence = 'That banner is no longer stored. Choose it again.';
		const said = (root: HTMLElement) => root.textContent?.split(sentence).length ?? 0;
		const { root, saves } = card(SEED, LANDED, () => refusal('banner_image_id', sentence));
		await pickAndCrop(root);
		await vi.waitFor(() => expect(held(root)).toBe(false));

		await act(async () => save(root).click());
		await vi.waitFor(() => expect(said(root)).toBe(2));

		await pickAndCrop(root);
		await vi.waitFor(() => expect(held(root)).toBe(false));
		expect(said(root)).toBe(1);

		await act(async () => save(root).click());
		await vi.waitFor(() => expect(saves).toHaveLength(2));
		await vi.waitFor(() => expect(said(root)).toBe(2));
	});

	it.each([
		['its own save lands', { saved: 'donation-page-general' }],
		['the page is reset', { reset: true }]
	])('keeps a refused banner’s reason over another card’s save, until %s', async (_, clears) => {
		const sentence = 'That banner is no longer stored. Choose it again.';
		const answers = [
			refusal('banner_image_id', sentence),
			{ saved: 'donation-page-about' },
			clears
		];
		const { root, saves } = card(SEED, LANDED, () => answers[saves.length - 1]);
		await pickAndCrop(root);
		await vi.waitFor(() => expect(held(root)).toBe(false));

		await act(async () => save(root).click());
		await vi.waitFor(() => expect(root.textContent).toContain(sentence));

		await act(async () => save(root).click());
		await vi.waitFor(() => expect(saves).toHaveLength(2));
		await vi.waitFor(() => expect(held(root)).toBe(false));
		expect(root.textContent).toContain(sentence);

		await act(async () => save(root).click());
		await vi.waitFor(() => expect(root.textContent).not.toContain(sentence));
	});

	it.each([
		['the crop step', { ok: false, refused: BANNER_REFUSED.unreadable }, undefined],
		['the images route', undefined, { error: 'That file is not a photo.' }],
		['a failed upload', undefined, { error: 'the store refused it', reason: 'failed' }]
	] as const)('says why %s refused a banner, and keeps the one placed', async (_, crop, upload) => {
		if (crop !== undefined) cropBanner.mockResolvedValueOnce(crop);
		const { root } = card(STORED, async () => upload);

		await pickAndCrop(root);

		const words =
			crop?.refused ??
			(upload !== undefined && 'reason' in upload
				? 'That didn’t go through. Choose the banner again.'
				: 'That file is not a photo.');
		await vi.waitFor(() => expect(root.textContent).toContain(words));
		expect(art(root)?.getAttribute('src')).toBe('/image/img_1');
	});
});
