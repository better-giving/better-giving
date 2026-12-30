import { parseWithZod } from '@conform-to/zod/v4';
import { act } from 'react';
import { useActionData } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTLE_MS } from '$lib/donate/sections/share';
import { END_DATE_PAST } from '$lib/supporters/end-date';
import { SUPPORTER_EDIT_INPUT } from '$lib/supporters/input';
import {
	boxLabelled,
	button,
	choosePhoto,
	keptCanvas,
	mountScreen,
	one,
	photoRefusal,
	stubPictures,
	submit,
	submitTwice
} from '../area/area.testing';
import { PHOTO_NOT_STORED } from '../area/copy';
import { EDIT_FORM, PHOTO_FILE_FIELD } from '../area/forms';
import { EditCampaign, type EditCampaignProps, type EditedCampaign } from './edit-campaign';

// /fundraise/pages/:id: seeded from the page, posted as a save, Saved said by the press; a page
// not published yet, just published, live but closed to visitors, and hidden by staff; and the end
// confirmation.

/** how wide the resize left the photo it sends. */
const RESIZED = vi.hoisted(() => ({ width: 1600 }));

// happy-dom lays nothing out, so the crop's frame is never measured: Use this photo here hands back
// a cut as the cropper would, and what is sent of it is a few bytes.
vi.mock(import('../area/photo-crop-dialog'), () => ({
	PhotoCropDialog: ({ onCrop }) => (
		<button type="button" onClick={() => onCrop(keptCanvas())}>
			Use this photo
		</button>
	)
}));
vi.mock(import('@better-giving/operator/images/resize'), async (original) => ({
	...(await original()),
	resizeImage: async () => ({
		ok: true,
		blob: new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }),
		width: RESIZED.width,
		height: 900
	})
}));

beforeEach(() => {
	RESIZED.width = 1600;
	stubPictures();
});

const STORY =
	'I drive the Thursday route for Harbor Light’s pantry, and I’ve seen what a full truck does for a street.';

const BASE: EditCampaignProps = {
	orgName: 'Harbor Light',
	page: {
		title: 'Keep the pantry trucks running this winter',
		goalMinor: 500_000,
		goalSmart: false,
		story: STORY,
		photoId: 'img-1',
		status: 'live',
		hidden: false,
		hiddenNote: null,
		raisedMinor: 324_000,
		gifts: 41,
		currency: 'USD',
		deletedAt: null,
		endDate: '',
		endedOn: null,
		opens: true,
		address: '/f/keep-the-pantry-trucks-7k2p',
		url: 'https://give.example.org/f/keep-the-pantry-trucks-7k2p'
	},
	orgContactEmail: 'hello@harborlight.example',
	justPublished: false,
	publishOpen: true,
	listHref: '/fundraise/pages',
	here: '/fundraise/pages/p1',
	uploadUrl: '/fundraise/photos',
	savedAt: null,
	refused: null,
	sending: null
};

const edit = (props: Partial<EditCampaignProps> = {}, page: Partial<EditedCampaign> = {}) =>
	mountScreen(() => <EditCampaign {...BASE} {...props} page={{ ...BASE.page, ...page }} />);

/** the presses of the form's last row, in order. */
const presses = (root: HTMLElement) =>
	[...root.querySelectorAll('.ds-form-section-actions .ds-btn')].map((press) => press.textContent);

/** chooses `pantry.jpg` and takes its crop, which starts the upload. */
async function addPhoto(root: HTMLElement): Promise<void> {
	await choosePhoto(root);
	await act(async () => button(root, 'Use this photo').click());
}

describe('editing a page', () => {
	it('seeds every box from the page, the goal grouped as a box draws it', () => {
		const { root } = edit();
		expect(boxLabelled(root, 'Campaign name').value).toBe(BASE.page.title);
		expect(boxLabelled(root, 'Goal amount (US dollars)').value).toBe('5,000');
		expect(boxLabelled(root, 'Story').value).toBe(STORY);
		expect(one(root, `#${boxLabelled(root, 'Story').id}-count`).textContent).toBe(
			`${STORY.length} of 1,500`
		);
		expect(one(root, 'input[name="photo_id"]').getAttribute('value')).toBe('img-1');
		expect(button(root, 'Replace photo')).toBeTruthy();
		expect(button(root, 'Remove photo')).toBeTruthy();
	});

	it('has no box for the address, the email or the supporter’s name', () => {
		const { root } = edit();
		const form = one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`);
		for (const name of ['slug', 'address', 'email', 'name']) {
			expect(form.elements.namedItem(name)).toBeNull();
		}
	});

	it('seeds goal mode from None and Smart, and resets mode on Reset changes', async () => {
		const none = edit({}, { goalMinor: null, goalSmart: false });
		expect(one<HTMLInputElement>(none.root, 'input[name="goal_mode"][value="none"]').checked).toBe(
			true
		);
		expect(boxLabelled(none.root, 'Goal amount (US dollars)').disabled).toBe(true);
		act(() => {
			one<HTMLInputElement>(none.root, 'input[name="goal_mode"][value="fixed"]').click();
		});
		expect(boxLabelled(none.root, 'Goal amount (US dollars)').disabled).toBe(false);
		await act(async () => {
			button(none.root, 'Reset changes').click();
			await new Promise((done) => setTimeout(done));
		});
		expect(one<HTMLInputElement>(none.root, 'input[name="goal_mode"][value="none"]').checked).toBe(
			true
		);
		expect(boxLabelled(none.root, 'Goal amount (US dollars)').disabled).toBe(true);

		const smart = edit({}, { goalMinor: null, goalSmart: true });
		expect(
			one<HTMLInputElement>(smart.root, 'input[name="goal_mode"][value="smart"]').checked
		).toBe(true);
	});

	it('retains edits and a cleared amount across goal choices and Smart help until Reset changes', async () => {
		const { root } = edit();
		const choose = (mode: 'none' | 'fixed' | 'smart') =>
			act(() => one<HTMLInputElement>(root, `input[name="goal_mode"][value="${mode}"]`).click());
		const amount = () => boxLabelled(root, 'Goal amount (US dollars)');
		amount().value = '7,500';
		act(() => button(root, 'How Smart works').click());
		expect(one<HTMLInputElement>(root, 'input[name="goal_mode"][value="fixed"]').checked).toBe(
			true
		);
		expect(amount().value).toBe('7,500');
		choose('smart');
		choose('fixed');
		expect(amount().value).toBe('7,500');
		amount().value = '';
		choose('none');
		choose('fixed');
		expect(amount().value).toBe('');
		await act(async () => button(root, 'Reset changes').click());
		expect(amount().value).toBe('5,000');
	});

	it.each(['none', 'smart'] as const)(
		'posts goal_mode %s with an empty goal when switching from a fixed goal',
		async (mode) => {
			const { root, posted } = edit();
			act(() => {
				one<HTMLInputElement>(root, `input[name="goal_mode"][value="${mode}"]`).click();
			});
			await submit(one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`));
			expect(posted).toHaveLength(1);
			expect(posted[0]?.get('goal_mode')).toBe(mode);
			expect(posted[0]?.getAll('goal')).toEqual(['']);
		}
	);

	it('keeps a switch from smart to fixed when correcting a refused end date on edit', async () => {
		vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-30T12:00:00Z') });
		try {
			const page = { ...BASE.page, goalMinor: null, goalSmart: true };
			const { root, posted } = mountScreen(
				function Answered() {
					const lastResult = useActionData<EditCampaignProps['lastResult']>();
					return <EditCampaign {...BASE} page={page} lastResult={lastResult} />;
				},
				(body) =>
					body.get('end_date') === '2026-12-29'
						? parseWithZod(body, { schema: SUPPORTER_EDIT_INPUT }).reply({
								fieldErrors: { end_date: [END_DATE_PAST] }
							})
						: null
			);
			const form = one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`);
			act(() => one<HTMLInputElement>(root, 'input[name="goal_mode"][value="fixed"]').click());
			boxLabelled(root, 'Goal amount (US dollars)').value = '500';
			boxLabelled(root, 'End date').value = '2026-12-29';
			await submit(form);

			expect(root.textContent).toContain(END_DATE_PAST);
			expect(one<HTMLInputElement>(root, 'input[name="goal_mode"][value="fixed"]').checked).toBe(
				true
			);
			expect(boxLabelled(root, 'Goal amount (US dollars)').value).toBe('500');
			boxLabelled(root, 'End date').value = '2027-01-02';
			await submit(form);
			expect(posted[1]?.get('end_date')).toBe('2027-01-02');
			expect(posted[1]?.get('goal_mode')).toBe('fixed');
			expect(posted[1]?.get('goal')).toBe('500');
		} finally {
			vi.useRealTimers();
		}
	});

	it('seeds End date from the campaign and posts it on save', async () => {
		const { root, posted } = edit({}, { endDate: '2027-03-01' });
		const endDate = boxLabelled(root, 'End date');
		expect(endDate.value).toBe('2027-03-01');
		await submit(one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`));
		expect(posted[0]?.get('end_date')).toBe('2027-03-01');
	});

	it('stands under My campaigns, which its trail leads to', () => {
		const { root } = edit();
		const trail = one(root, 'nav[aria-label="Breadcrumb"]');
		expect([...trail.querySelectorAll('a')].map((a) => [a.textContent, a.pathname])).toEqual([
			['My campaigns', '/fundraise/pages']
		]);
		expect(one(trail, 'h1').textContent).toBe('Edit campaign');
	});

	it('puts every box, the photo and the count back on Reset changes, and posts nothing', async () => {
		const { root, posted } = edit();
		const story = boxLabelled(root, 'Story');
		await act(async () => {
			boxLabelled(root, 'Campaign name').value = 'Something else';
			story.value = 'Short.';
			story.dispatchEvent(new Event('input', { bubbles: true }));
			button(root, 'Remove photo').click();
		});
		expect(one<HTMLInputElement>(root, 'input[name="photo_id"]').value).toBe('');
		await act(async () => {
			button(root, 'Reset changes').click();
			await new Promise((done) => setTimeout(done));
		});
		expect(boxLabelled(root, 'Campaign name').value).toBe(BASE.page.title);
		expect(story.value).toBe(STORY);
		expect(one(root, `#${story.id}-count`).textContent).toBe(`${STORY.length} of 1,500`);
		expect(one<HTMLInputElement>(root, 'input[name="photo_id"]').value).toBe('img-1');
		expect(posted).toHaveLength(0);
	});

	it('posts a save', async () => {
		const { root, posted } = edit();
		await submit(one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`));
		expect(posted).toHaveLength(1);
		expect(posted[0]?.get('intent')).toBe('save');
		expect(posted[0]?.get('goal')).toBe('5,000');
		expect(posted[0]?.get('photo_id')).toBe('img-1');
		expect(posted[0]?.has(PHOTO_FILE_FIELD)).toBe(false);
	});

	it('uploads a new crop to the upload address and posts the id it answers', async () => {
		const uploaded: FormData[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string, init: RequestInit) => {
				expect(url).toBe('/fundraise/photos');
				uploaded.push(init.body as FormData);
				return Response.json({ id: 'img-2' });
			})
		);
		const { root, posted } = edit();
		await addPhoto(root);
		expect(uploaded).toHaveLength(1);
		expect(uploaded[0]?.get('file')).toBeInstanceOf(File);
		expect(one<HTMLImageElement>(root, '.ds-dropzone-img > img').getAttribute('src')).toBe(
			'/image/img-2'
		);
		await submit(one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`));
		expect(posted[0]?.get('photo_id')).toBe('img-2');
		expect(posted[0]?.has(PHOTO_FILE_FIELD)).toBe(false);
	});

	it('keeps a save pressed while a photo is being added, and sends it once the photo is in', async () => {
		let answer: (response: Response) => void = () => {};
		vi.stubGlobal(
			'fetch',
			vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)))
		);
		const { root, posted } = edit();
		await addPhoto(root);

		expect(one(root, '.ds-dropzone[aria-busy="true"]').textContent).toBe('Adding your photo…');
		await submit(one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`));
		expect(posted).toHaveLength(0);
		expect(button(root, 'Save changes').getAttribute('aria-busy')).toBe('true');

		await act(async () => answer(Response.json({ id: 'img-2' })));
		expect(posted.map((body) => [body.get('intent'), body.get('photo_id')])).toEqual([
			['save', 'img-2']
		]);
	});

	it('lets that save go where the photo is turned down', async () => {
		let answer: (response: Response) => void = () => {};
		vi.stubGlobal(
			'fetch',
			vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)))
		);
		const { root, posted } = edit();
		await addPhoto(root);
		await submit(one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`));
		await act(async () => answer(Response.json({ error: 'no' }, { status: 500 })));
		expect(posted).toHaveLength(0);
		expect(photoRefusal(root)[0]).toBe('That photo didn’t upload.');
		expect(button(root, 'Save changes').hasAttribute('aria-busy')).toBe(false);
	});

	it('says Saved on the press and to a screen reader for a moment, focus staying on the press', () => {
		vi.useFakeTimers();
		try {
			const { root } = edit({ savedAt: 1 });
			const save = button(root, 'Saved');
			save.focus();
			const status = one(root, '.adm-ownsave > [role="status"]');
			expect(status.textContent).toBe('Saved.');
			expect(presses(root)).toEqual(['Saved']);
			act(() => vi.advanceTimersByTime(SETTLE_MS));
			expect(save.textContent).toBe('Save changes');
			expect(status.textContent).toBe('');
			expect(document.activeElement).toBe(save);
		} finally {
			vi.useRealTimers();
		}
	});

	it('puts the keyboard on the photo’s area when Remove takes itself away', () => {
		const { root } = edit();
		const remove = button(root, 'Remove photo');
		act(() => {
			remove.focus();
			remove.click();
		});
		expect(root.contains(remove)).toBe(false);
		expect(document.activeElement).toBe(one(root, '.ds-dropzone[role="button"]'));
	});

	it('turns down a crop the resize took under the width a page takes, and sends nothing', async () => {
		RESIZED.width = 1024;
		const upload = vi.fn();
		vi.stubGlobal('fetch', upload);
		const { root } = edit();
		await addPhoto(root);
		expect(upload).not.toHaveBeenCalled();
		expect(photoRefusal(root)).toEqual([
			'That image is too large even after resizing.',
			'Choose a smaller one.'
		]);
	});

	it('says a photo that was not stored under the photo’s press', () => {
		const { root } = edit({ photoRefused: PHOTO_NOT_STORED });
		expect(photoRefusal(root)).toEqual(['That photo didn’t upload.', 'Add it again.']);
	});

	it('posts once on a double press of Save changes', async () => {
		const { root, posted } = edit();
		await submitTwice(one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`));
		expect(posted).toHaveLength(1);
	});

	it.each([
		[401, { error: 'Sign in to add a photo.' }, ['Sign in to add a photo.', null]],
		[
			429,
			{ error: 'You’ve added as many photos as we can take today.', fix: 'Try again tomorrow.' },
			['You’ve added as many photos as we can take today.', 'Try again tomorrow.']
		],
		[
			500,
			{ error: 'the photo was not stored; post it again' },
			['That photo didn’t upload.', 'Add it again.']
		]
	])('says a %i upload answer under the photo, which stays', async (status, answer, said) => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => Response.json(answer, { status }))
		);
		const { root } = edit();
		await addPhoto(root);
		expect(photoRefusal(root)).toEqual(said);
		expect(one<HTMLInputElement>(root, 'input[name="photo_id"]').value).toBe('img-1');
	});

	it('says over the presses that a save did not land, keeping what was typed', async () => {
		const { root } = mountScreen(
			function Answered() {
				return <EditCampaign {...BASE} refused={useActionData<'save'>() ?? null} />;
			},
			() => 'save'
		);
		boxLabelled(root, 'Campaign name').value = 'Keep both trucks running';
		await submit(one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`));
		const said = one(root, '.adm-ownsave [role="alert"]');
		expect([...said.children].map((line) => line.textContent)).toEqual([
			'Couldn’t save your changes.',
			'Try again.'
		]);
		expect(button(root, 'Save changes').getAttribute('aria-describedby')).toBe(said.id);
		expect(boxLabelled(root, 'Campaign name').value).toBe('Keep both trucks running');
	});

	it('marks Save changes busy while the save is in flight', () => {
		const { root } = edit({ sending: 'save' });
		expect(button(root, 'Save changes').getAttribute('aria-busy')).toBe('true');
	});
});

describe('a live page', () => {
	it('offers View page in a new tab, leads with no notice, and leaves End campaign for last', () => {
		const { root } = edit();
		const view = one(root, '.ds-page-actions a');
		expect(view.textContent).toBe('View page');
		expect(view.getAttribute('aria-label')).toBe('View page, opens in a new tab');
		expect(view.getAttribute('href')).toBe(BASE.page.address);
		expect(view.getAttribute('target')).toBe('_blank');
		expect(root.querySelector('.ds-notice-card')).toBeNull();
		expect(one(root, '.ds-page-header .ds-badge').textContent).toBe('Live');
		expect(presses(root)).toEqual(['Reset changes', 'Save changes']);
		const all = [...root.querySelectorAll(':is(a, button, input, textarea)')];
		expect(all.at(-1)?.textContent).toBe('End campaign');
	});

	it('says visitors can’t open it while the organisation can take no gift, and offers no View page', () => {
		const { root } = edit({ justPublished: true }, { opens: false });
		expect([...root.querySelectorAll('.ds-notice-card')].map((n) => n.textContent)).toEqual([
			'Visitors can’t open your page right nowIt opens once Harbor Light can take gifts online.'
		]);
		expect(root.querySelector('.ds-page-header .ds-badge')).toBeNull();
		expect(root.querySelector('.ds-page-actions a')).toBeNull();
	});
});

describe('not published yet', () => {
	const PENDING: Partial<EditedCampaign> = {
		status: 'pending',
		deletedAt: '2026-11-18T12:00:00.000Z',
		opens: false,
		raisedMinor: 0,
		gifts: 0
	};
	const DELETED =
		'Your page stays hidden until you publish it. We’ll delete it on Nov 18, 2026 if you don’t.';
	const pending = (props: Partial<EditCampaignProps> = {}) => edit(props, PENDING);

	it('ends its presses with Publish and says when it is deleted unpublished', () => {
		const { root } = pending();
		expect(one(root, '.ds-page-header .ds-badge').textContent).toBe('Draft');
		expect(presses(root)).toEqual(['Reset changes', 'Save', 'Publish']);
		expect(one(root, '.adm-ownsave').textContent).toContain(DELETED);
		expect(root.querySelector('.ds-page-actions a')).toBeNull();
	});

	it('posts what the form holds with the publish, once on a double press', async () => {
		const { root, posted } = pending();
		const publish = button(root, 'Publish');
		boxLabelled(root, 'Campaign name').value = 'Keep both trucks running';
		await act(async () => {
			publish.click();
			publish.click();
		});
		expect(posted.map((body) => [body.get('intent'), body.get('title')])).toEqual([
			['publish', 'Keep both trucks running']
		]);
	});

	it('publishes on the press after one the form itself refused', async () => {
		const { root, posted } = pending();
		const title = boxLabelled(root, 'Campaign name');
		title.value = '';
		await act(async () => button(root, 'Publish').click());
		expect(posted).toHaveLength(0);
		expect(document.activeElement).toBe(title);
		title.value = 'Keep both trucks running';
		await act(async () => button(root, 'Publish').click());
		expect(posted).toHaveLength(1);
	});

	it('saves, never publishes, on Enter in a box', async () => {
		const { root, posted } = pending();
		// `submit` presses the form's first submit, the one a browser presses for Enter.
		await submit(one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`));
		expect(posted.map((body) => body.get('intent'))).toEqual(['save']);
	});

	it.each([
		[
			'supporter campaigns are off',
			{ publishOpen: false },
			{},
			'New supporter campaigns are turned off by Harbor Light right now.'
		],
		['staff have it hidden', {}, { hidden: true }, 'This page is hidden by Harbor Light.']
	] satisfies [string, Partial<EditCampaignProps>, Partial<EditedCampaign>, string][])(
		'holds Publish while %s, described by the reason beside it',
		async (_when, props, page, why) => {
			const { root, posted } = edit(props, { ...PENDING, ...page });
			const press = button(root, 'Publish');
			expect(press.getAttribute('aria-disabled')).toBe('true');
			expect(press.disabled).toBe(false);
			expect(
				document.getElementById(press.getAttribute('aria-describedby') ?? '')?.textContent
			).toBe(why);
			expect(one(root, '.adm-ownsave').textContent).toContain('Nov 18, 2026');
			expect(one(root, '.ds-page-header .ds-badge').textContent).toBe('Draft');
			await act(async () => press.click());
			expect(posted).toHaveLength(0);
		}
	);

	it('says over the press that a publish did not land', () => {
		const { root } = pending({ refused: 'publish' });
		const said = one(root, '.adm-ownsave [role="alert"]');
		expect([...said.children].map((line) => line.textContent)).toEqual([
			'Couldn’t publish it.',
			'Try again.'
		]);
		expect(button(root, 'Publish').getAttribute('aria-describedby')).toBe(said.id);
	});

	it('marks the press busy while a publish is out, the last failure taken down', () => {
		const { root } = pending({ sending: 'publish', refused: 'publish' });
		expect(button(root, 'Publish').getAttribute('aria-busy')).toBe('true');
		expect(root.querySelector('.adm-ownsave [role="alert"]')).toBeNull();
	});

	it.each([
		['the page is live', true, 'Your page is live'],
		['visitors can’t open it yet', false, 'Visitors can’t open your page right now']
	])('moves focus to the notice once a publish lands: %s', async (_said, opens, title) => {
		const { root } = mountScreen(
			function Answered() {
				const landed = useActionData<boolean>() === true;
				const page: EditedCampaign = landed
					? { ...BASE.page, opens }
					: { ...BASE.page, ...PENDING };
				return <EditCampaign {...BASE} justPublished={landed} page={page} />;
			},
			() => true
		);
		await act(async () => button(root, 'Publish').click());
		const notice = one(root, '.ds-notice-card');
		expect(one(notice, 'h2').textContent).toBe(title);
		expect(document.activeElement).toBe(notice);
	});
});

describe('just published', () => {
	it('keeps the link to share once a save has read the page again', async () => {
		const { root } = mountScreen(
			function Answered() {
				return <EditCampaign {...BASE} justPublished={useActionData<boolean>() !== true} />;
			},
			() => true
		);
		await submit(one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`));
		expect(one(root, '.ds-notice-card h2').textContent).toBe('Your page is live');
	});

	it('leads with the notice that it is live, its address as text beside Copy link', async () => {
		const writeText = vi.fn(async () => {});
		vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
		const { root } = edit({ justPublished: true });
		const notice = one(root, '.ds-notice-card');
		expect(one(notice, 'h2').textContent).toBe('Your page is live');
		expect(root.querySelector('.ds-page-header .ds-badge')).toBeNull();
		expect(one(notice, '.adm-ownaddress').textContent).toBe(BASE.page.url);
		const press = button(notice, 'Copy link');
		await act(async () => press.click());
		expect(writeText).toHaveBeenCalledWith(BASE.page.url);
		expect(press.textContent).toBe('Copied');
		expect(one(notice, '[role="status"]').textContent).toBe('Copied');
	});

	it('says on Copy link itself when the copy fails', async () => {
		vi.stubGlobal('navigator', {
			clipboard: { writeText: () => Promise.reject(new Error('denied')) }
		});
		const { root } = edit({ justPublished: true });
		const press = one<HTMLButtonElement>(root, '.ds-notice-card-actions button');
		await act(async () => press.click());
		expect(press.textContent).toBe('Couldn’t copy');
		expect(one(one(root, '.ds-notice-card'), '[role="status"]').textContent).toBe(
			'Couldn’t copy the link. Select the address and copy it.'
		);
	});
});

describe('hidden by staff', () => {
	const hidden = (hiddenNote: string | null = 'Please replace the photo. It shows a child.') =>
		edit({}, { hidden: true, opens: false, hiddenNote });

	it('names who hid it and passes the note on word for word, and offers no View page', () => {
		const { root } = hidden();
		const notice = one(root, '.ds-notice-card');
		expect(one(notice, 'h2').textContent).toBe('Hidden by Harbor Light');
		expect(notice.textContent).toContain(
			'Note from staff: “Please replace the photo. It shows a child.”'
		);
		expect(one(notice, 'a').getAttribute('href')).toBe('mailto:hello@harborlight.example');
		expect(root.querySelector('.ds-page-actions a')).toBeNull();
		expect(root.querySelector('.ds-page-header .ds-badge')).toBeNull();
		expect(button(root, 'End campaign')).toBeDefined();
	});

	it('says nothing of a note staff did not write', () => {
		expect(one(hidden(null).root, '.ds-notice-card').textContent).not.toContain('Note from');
	});
});

describe('ending a page', () => {
	const open = (props: Partial<EditCampaignProps> = {}) => {
		const mounted = edit(props);
		const opener = button(mounted.root, 'End campaign');
		act(() => {
			opener.focus();
			opener.click();
		});
		return { ...mounted, opener, dialog: one<HTMLDialogElement>(mounted.root, 'dialog') };
	};

	it.each([
		['visitors see', {}, true],
		['staff have hidden', { hidden: true, opens: false }, false],
		['never published', { status: 'pending', opens: false }, false]
	] satisfies [string, Partial<EditedCampaign>, boolean][])(
		'says what visitors will be shown only of a page they saw: one %s',
		(_which, page, shown) => {
			const { root } = edit({}, page);
			act(() => button(root, 'End campaign').click());
			const said = one(root, 'dialog').textContent;
			expect(said).toContain('can’t be reopened.');
			expect(said?.includes('Anyone with the link can still see it.')).toBe(shown);
		}
	);

	it('asks first, in an alertdialog with Cancel under the keyboard', () => {
		const { dialog } = open();
		expect(dialog.open).toBe(true);
		expect(dialog.getAttribute('role')).toBe('alertdialog');
		expect(dialog.getAttribute('aria-modal')).toBe('true');
		expect(document.getElementById(dialog.getAttribute('aria-labelledby') ?? '')?.textContent).toBe(
			'End this campaign?'
		);
		expect(one(dialog, '.adm-ownquote').textContent).toBe(`${BASE.page.title}$3,240 from 41 gifts`);
		expect(document.activeElement).toBe(button(dialog, 'Cancel'));
	});

	it('closes on Escape and hands focus back to the press that opened it', () => {
		const { root, opener, dialog } = open();
		act(() => {
			dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
		});
		expect(root.querySelector('dialog')).toBeNull();
		expect(document.activeElement).toBe(opener);
	});

	it('hands focus back to End campaign where the press that opened the card took none', () => {
		// safari, and firefox on macos, leave a pressed button unfocused.
		const { root } = edit();
		const opener = button(root, 'End campaign');
		(document.activeElement as HTMLElement | null)?.blur();
		act(() => opener.click());
		act(() => button(one(root, 'dialog'), 'Cancel').click());
		expect(root.querySelector('dialog')).toBeNull();
		expect(document.activeElement).toBe(opener);
	});

	it('stays up on a press on the dimmed page', () => {
		const { dialog } = open();
		act(() => {
			dialog.dispatchEvent(
				new PointerEvent('pointerdown', { bubbles: true, clientX: 5, clientY: 5 })
			);
			dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 5, clientY: 5 }));
		});
		expect(dialog.isConnected).toBe(true);
	});

	it('closes on Cancel with nothing sent', () => {
		const { root, posted, dialog } = open();
		act(() => button(dialog, 'Cancel').click());
		expect(root.querySelector('dialog')).toBeNull();
		expect(posted).toHaveLength(0);
	});

	it('posts the end, once on a double press', async () => {
		const { posted, dialog } = open();
		await submitTwice(one<HTMLFormElement>(dialog, 'form'));
		expect(posted.map((body) => body.get('intent'))).toEqual(['end']);
	});

	it('keeps a refusal inside the card, which stays up', () => {
		const { dialog } = open({ refused: 'end' });
		const said = one(dialog, '[role="alert"]');
		expect(said.textContent).toBe('Couldn’t end it. Try again.');
		expect(button(dialog, 'End campaign').getAttribute('aria-describedby')).toBe(said.id);
		expect(dialog.open).toBe(true);
	});

	it('marks the press busy while the end is in flight', () => {
		const { dialog } = open({ sending: 'end' });
		expect(button(dialog, 'End campaign').getAttribute('aria-busy')).toBe('true');
	});
});

describe('an ended campaign', () => {
	it('shows the ended date notice, View page and final total with no edit form or End button', () => {
		const { root } = edit({}, { status: 'ended', endedOn: '2027-03-01', opens: true });
		expect(one(root, '.ds-notice-card h2').textContent).toBe('This campaign ended on Mar 1, 2027');
		expect(one(root, '.ds-notice-card').textContent).toContain(
			'It no longer takes gifts and can’t be reopened.'
		);
		expect(root.querySelector('form')).toBeNull();
		expect(root.querySelectorAll('button')).toHaveLength(0);
		expect(one(root, '.ds-page-actions a').getAttribute('href')).toBe(BASE.page.address);
		expect(one(root, '.adm-ownended').textContent).toContain('$3,240 raised of $5,000 goal');
		expect(one(root, '.adm-ownended').textContent).not.toContain('Goal reached');
	});

	it('marks a fixed goal reached when the final amount equals the target', () => {
		const { root } = edit({}, { status: 'ended', endedOn: '2027-03-01', raisedMinor: 500_000 });
		expect(one(root, '.adm-ownended').textContent).toContain('Goal reached');
		const bar = one(root, '[role="progressbar"]');
		expect(bar.getAttribute('aria-label')).toBe('Amount raised');
		expect(bar.getAttribute('aria-valuenow')).toBe('100');
		expect(bar.getAttribute('aria-valuetext')).toBe('100% of goal');
	});

	it('shows only the raised figure and gift count when an ended campaign had no goal', () => {
		const { root } = edit(
			{},
			{ status: 'ended', endedOn: '2027-03-01', goalMinor: null, goalSmart: false }
		);
		expect(one(root, '.adm-ownended').textContent).toContain('$3,240 raised');
		expect(one(root, '.adm-ownended').textContent).toContain('41 gifts');
		expect(one(root, '.adm-ownended').textContent).not.toContain('goal');
		expect(root.querySelector('[role="progressbar"]')).toBeNull();
		expect(one(root, '.adm-ownended').textContent).not.toContain('Goal reached');
	});

	it('never shows Goal reached on an ended smart-goal campaign', () => {
		const { root } = edit(
			{},
			{
				status: 'ended',
				endedOn: '2027-03-01',
				goalMinor: 640_000,
				raisedMinor: 450_000,
				goalSmart: true
			}
		);
		expect(one(root, '.adm-ownended').textContent).toContain('$4,500 raised of $6,400 goal');
		expect(one(root, '.adm-ownended').textContent).not.toContain('Goal reached');
		expect(one(root, '[role="progressbar"]').getAttribute('aria-valuenow')).toBe('70');
	});
});
