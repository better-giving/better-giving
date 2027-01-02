import { parseWithZod } from '@conform-to/zod/v4';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, data, Form, useActionData } from 'react-router';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { storyBox, writeStory } from '../area/story.testing';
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
import { EDIT_FORM, INTENTS, PHOTO_FILE_FIELD } from '../area/forms';
import { shouldRevalidate } from '../../../routes/_supporter.fundraise.pages.$id._index';
import { EditCampaign, type EditCampaignProps, type EditedCampaign } from './edit-campaign';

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

const WAITING = {
	id: 'request-2',
	version: 2,
	status: 'waiting',
	message: null,
	submittedAt: '2026-12-29T10:30:00Z',
	expired: false
} as const;
const BASE: EditCampaignProps = {
	orgName: 'Harbor Light',
	page: {
		status: 'live',
		title: 'Keep the pantry trucks running this winter',
		goalMinor: 500_000,
		goalSmart: false,
		story: STORY,
		photoId: 'img-1',

		raisedMinor: 324_000,
		gifts: 41,
		currency: 'USD',

		endDate: '',

		opens: true,
		hidden: false,
		address: '/f/keep-the-pantry-trucks-7k2p',
		url: 'https://give.example.org/f/keep-the-pantry-trucks-7k2p'
	},
	review: null,
	accepting: true,
	held: null,
	deletedAt: null,
	listHref: '/fundraise/pages',
	here: '/fundraise/pages/p1',
	uploadUrl: '/fundraise/photos',
	savedAt: null,
	refused: null,
	sending: null
};

const DRAFT_PAGE: Partial<EditedCampaign> = {
	status: 'pending',
	opens: false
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
		expect(storyBox(root).textContent).toBe(STORY);
		expect(one(root, `#${storyBox(root).id}-count`).textContent).toBe(`${STORY.length} of 1,500`);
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

	it('seeds End date from the campaign and saves it directly on a live page', async () => {
		vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-30T12:00:00Z') });
		try {
			const { root, posted } = edit({}, { endDate: '2027-03-01' });
			const endDate = boxLabelled(root, 'End date');
			expect(endDate.value).toBe('2027-03-01');
			await submit(one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`));
			expect(posted[0]?.get('end_date')).toBe('2027-03-01');
			expect(posted[0]?.get('intent')).toBe('save');
		} finally {
			vi.useRealTimers();
		}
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
		const story = storyBox(root);
		writeStory(root, 'Short.');
		await act(async () => {
			boxLabelled(root, 'Campaign name').value = 'Something else';

			button(root, 'Remove photo').click();
		});
		expect(one<HTMLInputElement>(root, 'input[name="photo_id"]').value).toBe('');
		await act(async () => {
			button(root, 'Reset changes').click();
			await new Promise((done) => setTimeout(done));
		});
		expect(boxLabelled(root, 'Campaign name').value).toBe(BASE.page.title);
		expect(storyBox(root).textContent).toBe(STORY);
		expect(one(root, `#${story.id}-count`).textContent).toBe(`${STORY.length} of 1,500`);
		expect(one<HTMLInputElement>(root, 'input[name="photo_id"]').value).toBe('img-1');
		expect(posted).toHaveLength(0);
	});

	it('saves edits directly on a live campaign', async () => {
		const { root, posted } = edit();
		await submit(one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`));
		expect(posted).toHaveLength(1);
		expect(posted[0]?.get('intent')).toBe('save');
		expect(posted[0]?.get('goal')).toBe('5,000');
		expect(posted[0]?.get('photo_id')).toBe('img-1');
		expect(posted[0]?.has(PHOTO_FILE_FIELD)).toBe(false);
	});

	it('keeps a newly saved live story after revalidation and resets back to that saved story', async () => {
		let updateStory: (next: string) => void = () => {};
		const { root } = mountScreen(() => {
			const [story, setStory] = useState(STORY);
			const [savedAt, setSavedAt] = useState<number | null>(null);
			updateStory = (next) => {
				setStory(next);
				setSavedAt(1_000);
			};
			return <EditCampaign {...BASE} savedAt={savedAt} page={{ ...BASE.page, story }} />;
		});
		const nextStory = 'Updated Thursday route story.';
		await act(async () => {
			updateStory(nextStory);
			await new Promise((done) => setTimeout(done));
		});
		expect(storyBox(root).textContent).toBe(nextStory);
		expect(one<HTMLInputElement>(root, 'input[name="story"]').value).toContain(nextStory);
		expect(root.querySelector('button[type="reset"]')).toBeNull();
		await writeStory(root, 'Temporary unsaved draft.');
		expect(storyBox(root).textContent).toBe('Temporary unsaved draft.');
		await act(async () => {
			one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`).reset();
			await new Promise((done) => setTimeout(done));
		});
		expect(storyBox(root).textContent).toBe(nextStory);
	});

	it('keeps a newly saved goal mode after revalidation without marking the form dirty', async () => {
		let saveFixed: () => void = () => {};
		const { root } = mountScreen(() => {
			const [goalMinor, setGoalMinor] = useState<number | null>(null);
			saveFixed = () => setGoalMinor(200_000);
			return <EditCampaign {...BASE} page={{ ...BASE.page, goalMinor, goalSmart: false }} />;
		});
		expect(presses(root)).toEqual(['Save changes']);
		act(() => {
			one<HTMLInputElement>(root, 'input[name="goal_mode"][value="fixed"]').click();
		});
		act(() => {
			const amount = boxLabelled(root, 'Goal amount (US dollars)');
			amount.value = '2,000';
			amount.dispatchEvent(new Event('input', { bubbles: true }));
		});
		expect(presses(root)).toEqual(['Save changes', 'Reset changes']);
		await act(async () => {
			saveFixed();
			await new Promise((done) => setTimeout(done));
		});
		expect(one<HTMLInputElement>(root, 'input[name="goal_mode"][value="fixed"]').checked).toBe(
			true
		);
		expect(boxLabelled(root, 'Goal amount (US dollars)').value).toBe('2,000');
		expect(presses(root)).toEqual(['Save changes']);
	});

	it('explains when a draft submit landed after the campaign was already approved', () => {
		const { root } = edit({ refused: INTENTS.submitReview });
		expect(one(root, '[role="alert"]').textContent).toContain(
			'This campaign is already approved, so that request wasn’t sent.'
		);
	});

	it('holds Save changes and blocks submit on a hidden live campaign', async () => {
		const held = 'You can’t save changes while this page is off public view.';
		const { root, posted } = edit({ held }, { hidden: true, opens: false });
		const save = button(root, 'Save changes');
		expect(save.getAttribute('aria-disabled')).toBe('true');
		expect(root.textContent).toContain(held);
		act(() => save.click());
		act(() => {
			one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`).dispatchEvent(
				new Event('submit', { bubbles: true, cancelable: true })
			);
		});
		expect(posted).toHaveLength(0);
	});

	it('submits a pending draft for review with its version', async () => {
		const { root, posted } = edit(
			{ review: { ...WAITING, status: 'declined', version: 1 } },
			DRAFT_PAGE
		);
		await submit(one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`));
		expect(posted).toHaveLength(1);
		expect(posted[0]?.get('intent')).toBe('submit-review');
		expect(posted[0]?.get('version')).toBe('1');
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

	it('keeps a save queued while a photo is being added, and sends it once the photo is in', async () => {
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
		expect(button(root, 'Saving…').getAttribute('aria-busy')).toBe('true');

		await act(async () => answer(Response.json({ id: 'img-2' })));
		expect(posted.map((body) => [body.get('intent'), body.get('photo_id')])).toEqual([
			['save', 'img-2']
		]);
	});

	it('drops that save where the photo is turned down', async () => {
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

	it('says over the presses that a draft submission failed, keeping what was typed', async () => {
		const { root } = mountScreen(
			function Answered() {
				return (
					<EditCampaign
						{...BASE}
						page={{ ...BASE.page, ...DRAFT_PAGE }}
						refused={useActionData<'submit-review'>() ?? null}
					/>
				);
			},
			() => 'submit-review'
		);
		boxLabelled(root, 'Campaign name').value = 'Keep both trucks running';
		await submit(one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`));
		const said = one(root, '.adm-ownsave [role="alert"]');
		expect(said.textContent).toContain('Couldn’t send');
		expect(button(root, 'Send for approval').getAttribute('aria-describedby')?.split(' ')).toEqual([
			one(root, '.adm-ownsave__note').id,
			said.id
		]);
		expect(boxLabelled(root, 'Campaign name').value).toBe('Keep both trucks running');
	});

	it('says a draft send was refused once the campaign is held, beside why', () => {
		const held = 'Harbor Light is reviewing other supporter campaigns right now.';
		const { root } = edit({ held, refused: 'submit-review' }, DRAFT_PAGE);
		expect(one(root, '.adm-ownsave [role="alert"]').textContent).toBe('This version wasn’t sent.');
		expect(one(root, '.adm-ownsave').textContent).toContain(held);
	});

	it('reads the campaign again after a send refused because it moved on', async () => {
		const reads = vi.fn(() => null);
		const Stub = createRoutesStub([
			{
				id: 'edit',
				path: '/',
				shouldRevalidate,
				loader: reads,
				action: () => data({ refused: 'submit-review' }, { status: 409 }),
				Component: () => <Form method="post" />
			}
		]);
		const root = document.createElement('div');
		document.body.append(root);
		const mounted = createRoot(root);
		onTestFinished(() => {
			act(() => mounted.unmount());
			root.remove();
		});
		act(() => mounted.render(<Stub hydrationData={{ loaderData: { edit: null } }} />));
		await act(async () => one<HTMLFormElement>(root, 'form').requestSubmit());
		await vi.waitFor(() => expect(reads).toHaveBeenCalledOnce());
	});

	it('marks Save changes busy while a live save is in flight and Send for approval busy for a draft', () => {
		const saving = edit({ sending: 'save' }).root;
		expect(button(saving, 'Saving…').getAttribute('aria-busy')).toBe('true');
		expect(one(saving, '.adm-ownsave [role="status"]').textContent).toBe('Saving…');
		expect(
			button(edit({ sending: 'submit-review' }, DRAFT_PAGE).root, 'Send for approval').getAttribute(
				'aria-busy'
			)
		).toBe('true');
	});
});

describe('a live page', () => {
	it('groups Copy link and View page in the header, uses Save changes, and leaves End campaign for last', () => {
		const { root } = edit();
		const actions = one(root, '.ds-page-actions');
		expect(button(actions, 'Copy link')).toBeTruthy();
		const view = one(actions, 'a');
		expect(view.textContent).toBe('View page');
		expect(view.getAttribute('aria-label')).toBe('View page, opens in a new tab');
		expect(view.getAttribute('href')).toBe(BASE.page.address);
		expect(view.getAttribute('target')).toBe('_blank');
		expect(one(root, '.adm-ownaddress').textContent).toBe(BASE.page.url);
		expect(root.querySelector('.ds-notice-card')).toBeNull();
		expect(one(root, '.ds-page-header .ds-badge').textContent).toBe('Live');
		expect(presses(root)).toEqual(['Save changes']);
		expect(root.textContent).not.toContain('submissions used');
		const all = [...root.querySelectorAll(':is(a, button, input, textarea)')];
		expect(all.at(-1)?.textContent).toBe('End campaign');
	});

	it('shows Reset changes beside Save changes only while dirty, and moves focus to Save changes on reset', async () => {
		const { root } = edit();
		expect(presses(root)).toEqual(['Save changes']);

		const title = boxLabelled(root, 'Campaign name');
		act(() => {
			title.value = 'Updated pantry title';
			title.dispatchEvent(new Event('input', { bubbles: true }));
		});
		expect(presses(root)).toEqual(['Save changes', 'Reset changes']);

		act(() => {
			title.value = BASE.page.title;
			title.dispatchEvent(new Event('input', { bubbles: true }));
		});
		expect(presses(root)).toEqual(['Save changes']);

		// switching a stored fixed goal away and back without editing the amount clears dirty again.
		act(() => {
			one<HTMLInputElement>(root, 'input[name="goal_mode"][value="none"]').click();
		});
		expect(presses(root)).toEqual(['Save changes', 'Reset changes']);
		act(() => {
			one<HTMLInputElement>(root, 'input[name="goal_mode"][value="fixed"]').click();
		});
		expect(presses(root)).toEqual(['Save changes']);

		// moving focus off Reset changes onto a field keeps focus there if edits revert.
		act(() => {
			title.value = 'Updated pantry title';
			title.dispatchEvent(new Event('input', { bubbles: true }));
		});
		const resetBeforeMove = button(root, 'Reset changes');
		act(() => {
			resetBeforeMove.focus();
			title.focus();
			title.value = BASE.page.title;
			title.dispatchEvent(new Event('input', { bubbles: true }));
		});
		expect(presses(root)).toEqual(['Save changes']);
		expect(document.activeElement).toBe(title);

		act(() => {
			title.value = 'Updated pantry title';
			title.dispatchEvent(new Event('input', { bubbles: true }));
		});
		const reset = button(root, 'Reset changes');
		await act(async () => {
			reset.focus();
			reset.click();
			await new Promise((done) => setTimeout(done));
		});
		expect(presses(root)).toEqual(['Save changes']);
		expect(document.activeElement).toBe(button(root, 'Save changes'));
	});

	it('says visitors can’t open it while the organisation can take no gift, and offers no View page', () => {
		const { root } = edit({}, { opens: false });
		expect([...root.querySelectorAll('.ds-notice-card')].map((n) => n.textContent)).toEqual([
			'Visitors can’t open your page right nowIt opens once Harbor Light can take gifts online.'
		]);

		expect(root.querySelector('.ds-page-actions a')).toBeNull();
	});

	it('says who took it off public view while it is hidden', () => {
		const { root } = edit({}, { opens: false, hidden: true });
		const notice = one(root, '.ds-notice-card').textContent;
		expect(notice).toContain('Harbor Light took it off public view.');
		expect(notice).not.toContain('take gifts online');
		expect(one(root, '.ds-page-header .ds-badge').textContent).toBe('Hidden');
		act(() => button(root, 'End campaign').click());
		expect(one(root, 'dialog').textContent).not.toContain('Anyone with the link');
	});
});

describe('approval requests', () => {
	it('tells the supporter when a waiting draft’s end date has passed, and omits the resend step when resending is blocked', () => {
		const resendable = edit(
			{ review: { ...WAITING, expired: true } },
			{ ...DRAFT_PAGE, endDate: '2026-12-28' }
		);
		expect(resendable.root.querySelector('.ds-page-header .ds-badge')).toBeNull();
		expect(one(resendable.root, '.ds-notice-card h2').textContent).toBe('Request expired');
		expect(resendable.root.textContent).not.toContain('is reviewing');
		expect(resendable.root.textContent).toContain(
			'The end date has passed, so this can’t be approved. Withdraw it to pick a new date.'
		);
		expect(button(resendable.root, 'Withdraw to edit')).toBeTruthy();

		const finalSend = edit(
			{ review: { ...WAITING, version: 3, expired: true } },
			{ ...DRAFT_PAGE, endDate: '2026-12-28' }
		);
		expect(one(finalSend.root, '.ds-notice-card h2').textContent).toBe('Request expired');
		expect(finalSend.root.textContent).not.toContain('is reviewing');
		expect(finalSend.root.textContent).toContain(
			'The end date has passed, so this can’t be approved.'
		);
		expect(finalSend.root.textContent).not.toContain('Withdraw it to pick a new date.');
		expect(button(finalSend.root, 'Withdraw request')).toBeTruthy();

		const paused = edit(
			{ accepting: false, review: { ...WAITING, expired: true } },
			{ ...DRAFT_PAGE, endDate: '2026-12-28' }
		);
		expect(paused.root.textContent).toContain(
			'The end date has passed, so this can’t be approved.'
		);
		expect(paused.root.textContent).not.toContain('Withdraw it to pick a new date.');
	});
	it('previews a private submission with the exact request id for withdrawal', async () => {
		const { root, posted } = edit({ review: WAITING }, { ...DRAFT_PAGE, endDate: '2027-01-31' });
		expect(one(root, 'h1').textContent).toBe(BASE.page.title);
		expect(root.textContent).toContain('Waiting for approval');
		expect(root.textContent).toContain('Jan 31, 2027');
		expect(root.textContent).toContain(STORY);
		expect(one(root, 'img').getAttribute('src')).toBe('/image/img-1');
		expect(one(root, 'img').getAttribute('alt')).toBe(BASE.page.title);
		expect(root.querySelector('input[name="title"]')).toBeNull();
		await submitTwice(button(root, 'Withdraw to edit').form as HTMLFormElement);
		expect(posted.map((body) => [body.get('intent'), body.get('review_id')])).toEqual([
			['withdraw', 'request-2']
		]);
	});
	it('shows a submitted story as donors see it, with real links', () => {
		const story = JSON.stringify({
			type: 'doc',
			content: [
				{
					type: 'paragraph',
					content: [
						{ type: 'text', text: 'See the ' },
						{
							type: 'text',
							text: 'volunteer page',
							marks: [{ type: 'link', attrs: { href: 'https://pantry.example/volunteer' } }]
						},
						{ type: 'text', text: '.' }
					]
				}
			]
		});
		const { root } = edit({ review: WAITING }, { ...DRAFT_PAGE, story });
		const link = one(root, 'a[href="https://pantry.example/volunteer"]');
		expect(link.textContent).toBe('volunteer page');
		expect(root.textContent).not.toContain('(https://pantry.example/volunteer)');
	});
	it('warns that withdrawing the last send prevents a new request, before it posts', async () => {
		const { root, posted } = edit({ review: { ...WAITING, version: 3 } }, DRAFT_PAGE);
		act(() => button(root, 'Withdraw request').click());
		const dialog = one(root, 'dialog');
		expect(dialog.textContent).toContain('You won’t be able to submit this campaign again.');
		expect(document.activeElement).toBe(button(dialog, 'Cancel'));
		expect(posted).toHaveLength(0);
		await submit(one<HTMLFormElement>(dialog, 'form'));
		expect(posted[0]?.get('review_id')).toBe('request-2');
	});
	it('returns declined content and the message to the editor for the last send', async () => {
		const { root, posted } = edit(
			{
				review: { ...WAITING, status: 'declined', message: 'Please describe the route.' }
			},
			DRAFT_PAGE
		);
		expect(root.textContent).toContain('Please describe the route.');
		expect(root.textContent).toContain('2 of 3 submissions used');
		writeStory(root, 'The Thursday route.');
		await submit(one<HTMLFormElement>(root, 'form'));
		expect(posted[0]?.get('version')).toBe('2');
		expect(posted[0]?.get('story')).toContain('The Thursday route.');
	});
	it('keeps the withdrawal error inside the confirmation on the last send', () => {
		const { root } = edit({ review: { ...WAITING, version: 3 }, refused: 'withdraw' }, DRAFT_PAGE);
		act(() => button(root, 'Withdraw request').click());
		expect(root.querySelectorAll('[role="alert"]')).toHaveLength(1);
		expect(one(root, 'dialog [role="alert"]').textContent).toContain('Couldn’t withdraw');
	});
	it('asks before withdrawing what can’t be sent again while campaigns are off', () => {
		const { root, posted } = edit({ review: WAITING, accepting: false }, DRAFT_PAGE);
		act(() => button(root, 'Withdraw to edit').click());
		expect(one(root, 'dialog').textContent).toContain(
			'Harbor Light isn’t accepting new campaigns right now, so you can’t send this again until they do.'
		);
		expect(posted).toHaveLength(0);
	});
	it('says a hidden draft can’t be approved, or sent again after a withdrawal', () => {
		const { root, posted } = edit({ review: WAITING }, { ...DRAFT_PAGE, hidden: true });
		expect(root.textContent).toContain(
			'This campaign can’t be approved while it’s off public view.'
		);
		act(() => button(root, 'Withdraw to edit').click());
		expect(one(root, 'dialog').textContent).toContain(
			'you can’t send it again until it’s back. Your page will stay hidden.'
		);
		expect(posted).toHaveLength(0);
	});
	it('names the day a draft never sent is deleted', () => {
		const { root } = edit({ review: null, deletedAt: '2026-11-18T12:00:00.000Z' }, DRAFT_PAGE);
		expect(one(root, '.adm-ownsave').textContent).toContain(
			'We’ll delete this draft after Nov 18, 2026 if you don’t send it.'
		);
	});
	it('shows Reset changes beside Send for approval only while a draft has unsaved edits', async () => {
		const { root } = edit({ review: null }, DRAFT_PAGE);
		expect(presses(root)).toEqual(['Send for approval']);

		const title = boxLabelled(root, 'Campaign name');
		act(() => {
			title.value = 'Draft update';
			title.dispatchEvent(new Event('input', { bubbles: true }));
		});
		expect(presses(root)).toEqual(['Send for approval', 'Reset changes']);

		const reset = button(root, 'Reset changes');
		await act(async () => {
			reset.focus();
			reset.click();
			await new Promise((done) => setTimeout(done));
		});
		expect(presses(root)).toEqual(['Send for approval']);
		expect(document.activeElement).toBe(button(root, 'Send for approval'));
	});
	it('holds an ineligible submission even on Enter', async () => {
		const held = 'You’ve used all 3 submissions for this campaign.';
		const { root, posted } = edit(
			{ review: { ...WAITING, status: 'withdrawn', version: 3 }, held },
			DRAFT_PAGE
		);
		const send = button(root, 'Send for approval');
		expect(send.getAttribute('aria-disabled')).toBe('true');
		expect(document.getElementById(send.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
			held
		);
		await act(async () => {
			one<HTMLFormElement>(root, 'form').requestSubmit();
		});
		expect(posted).toHaveLength(0);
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

	it('asks first, in an alertdialog with Cancel under the keyboard', () => {
		const { dialog } = open();
		expect(dialog.open).toBe(true);
		expect(dialog.textContent).toContain('Anyone with the link can still see it.');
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
