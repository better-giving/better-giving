import { storyBox, writeStory } from './story.testing';
import { parseWithZod } from '@conform-to/zod/v4';
import { act } from 'react';
import { useActionData } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { END_DATE_PAST } from '$lib/supporters/end-date';
import { SUPPORTER_START_INPUT } from '$lib/supporters/input';
import {
	boxLabelled,
	button,
	choosePhoto,
	keptCanvas,
	mountScreen,
	ORG,
	one,
	photoRefusal,
	stubPictures,
	submit,
	submitTwice
} from './area.testing';
import type { StartRefusal } from './copy';
import { PHOTO_FILE_FIELD, START_FORM } from './forms';
import { StartFundraiser, type StartFundraiserProps } from './start-form';
import type { FormResult } from './supporter-form';

// /fundraise in each state it is drawn in: empty, refused box by box, refused as a whole, sending,
// a photo turned down, a photo carried with the start, and switched off.

/** the photo as it is sent, once it is under the byte cap, and how wide the resize left it. */
const RESIZED = vi.hoisted(() => ({ width: 1600 }));
const CROPPED = new File([new Uint8Array([137, 80, 78, 71])], 'photo.png', { type: 'image/png' });

// happy-dom lays nothing out, so the crop's frame is never measured: Use this photo here hands back
// a cut as the cropper would, and what is sent of it is the bytes above.
vi.mock(import('./photo-crop-dialog'), () => ({
	PhotoCropDialog: ({ onCrop }) => (
		<button type="button" onClick={() => onCrop(keptCanvas())}>
			Use this photo
		</button>
	)
}));
vi.mock(import('@better-giving/operator/images/resize'), async (original) => ({
	...(await original()),
	resizeImage: async () => ({ ok: true, blob: CROPPED, width: RESIZED.width, height: 900 })
}));

beforeEach(() => {
	RESIZED.width = 1600;
	stubPictures();
});

const BASE: StartFundraiserProps = {
	org: ORG,
	open: true,
	donateHref: '/',
	signInHref: '/fundraise/sign-in',
	sending: false
};

/** the photo's empty dropzone, the control a press or a drop adds a photo through. */
const photoArea = (root: HTMLElement) => one(root, '.ds-dropzone');

const start = (props: Partial<StartFundraiserProps> = {}) =>
	mountScreen(() => <StartFundraiser {...BASE} {...props} />);

/** what the server answers a body with, through the statement the action parses with. */
function serverResult(values: Record<string, string>) {
	const body = new FormData();
	for (const [key, value] of Object.entries(values)) body.set(key, value);
	return parseWithZod(body, { schema: SUPPORTER_START_INPUT }).reply();
}

const FILLED = {
	name: 'Maya Reyes',
	email: 'maya@example.org',
	title: 'Keep the pantry trucks running this winter',
	goal_mode: 'fixed',
	goal: '5,000',
	story: 'I drive the Thursday route.'
};

function fillStarter(root: HTMLElement) {
	boxLabelled(root, 'Your name').value = FILLED.name;
	boxLabelled(root, 'Email').value = FILLED.email;
	boxLabelled(root, 'Campaign name').value = FILLED.title;
	writeStory(root, FILLED.story);
}

const chooseGoalMode = (root: HTMLElement, mode: 'none' | 'fixed' | 'smart') =>
	act(() => {
		one<HTMLInputElement>(root, `input[name="goal_mode"][value="${mode}"]`).click();
	});

describe('the start form, empty', () => {
	it('draws the boxes in order, defaulting Goal to None with the amount disabled', () => {
		const { root } = start();
		const labels = [...root.querySelectorAll('form .ds-label, form .adm-field__label')].map(
			(label) => label.textContent?.trim()
		);
		expect(labels).toEqual([
			'Your name',
			'Email',
			'Campaign name',
			'Story',
			'Photo',
			'Goal',
			'End date'
		]);
		expect(
			[...root.querySelectorAll<HTMLInputElement>('input[name="goal_mode"]')].map((radio) => [
				radio.value,
				radio.labels?.[0]?.textContent?.trim()
			])
		).toEqual([
			['none', 'None'],
			['smart', 'Smart'],
			['fixed', 'Fixed']
		]);
		expect(one<HTMLInputElement>(root, 'input[name="goal_mode"][value="none"]').checked).toBe(true);
		expect(boxLabelled(root, 'Goal amount (US dollars)').disabled).toBe(true);
		// the optional boxes say so (field-css).
		expect(
			[...root.querySelectorAll('[data-required="false"]')].map((label) => label.textContent)
		).toEqual(['Photo', 'End date']);
	});

	it('offers Smart help without changing the selected goal or losing a typed amount', () => {
		const { root } = start();
		const help = button(root, 'How Smart works');
		expect(help.getAttribute('data-ds-tip-press')).toBe('open');
		const tipId = help.getAttribute('aria-describedby') ?? '';
		const tip = one(root, `#${CSS.escape(tipId)}`);
		expect(tip.getAttribute('role')).toBe('tooltip');
		expect(tip.textContent).toBe('Starts at $100 and doubles each time donations reach it.');

		act(() => help.click());
		expect(one<HTMLInputElement>(root, 'input[name="goal_mode"][value="none"]').checked).toBe(true);

		chooseGoalMode(root, 'fixed');
		const amount = boxLabelled(root, 'Goal amount (US dollars)');
		expect(amount.disabled).toBe(false);
		act(() => {
			amount.value = '7500';
			amount.dispatchEvent(new Event('input', { bubbles: true }));
		});
		act(() => help.click());
		expect(one<HTMLInputElement>(root, 'input[name="goal_mode"][value="fixed"]').checked).toBe(
			true
		);
		expect(amount.value).toBe('7,500');

		chooseGoalMode(root, 'smart');
		expect(amount.disabled).toBe(true);
	});

	it('sets End date min to tomorrow in the browser time zone and records the hidden time_zone', () => {
		const FROZEN = Date.parse('2026-12-30T02:00:00.000Z');
		vi.useFakeTimers({ toFake: ['Date'], now: FROZEN });
		const resolved = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
			locale: 'en-US',
			calendar: 'gregory',
			numberingSystem: 'latn',
			timeZone: 'America/Los_Angeles'
		});
		try {
			// 2026-12-30T02:00Z is still Dec 29 in Los Angeles, so tomorrow is Dec 30.
			const { root } = start();
			const endDate = boxLabelled(root, 'End date');
			expect(endDate.type).toBe('date');
			expect(endDate.min).toBe('2026-12-30');
			expect(one<HTMLInputElement>(root, 'input[name="time_zone"]').value).toBe(
				'America/Los_Angeles'
			);
		} finally {
			resolved.mockRestore();
			vi.useRealTimers();
		}
	});

	it('takes the goal after a $ and as a decimal when Fixed is picked, and counts the story', () => {
		const { root } = start();
		chooseGoalMode(root, 'fixed');
		const goal = boxLabelled(root, 'Goal amount (US dollars)');
		expect(goal.inputMode).toBe('decimal');
		act(() => {
			goal.value = '50000';
			goal.dispatchEvent(new Event('input', { bubbles: true }));
		});
		expect(goal.value).toBe('50,000');
		const sign = one(root, '.ds-choice-amount-editor > .ds-choice-amount-prefix');
		expect(sign.textContent).toBe('$');
		expect(sign.getAttribute('aria-hidden')).toBe('true');
		expect(sign.nextElementSibling).toBe(goal);
		const story = storyBox(root);
		expect(story.getAttribute('aria-describedby')).toContain(`${story.id}-count`);
		const count = one(root, `.ds-field-meta > .ds-field-counter#${story.id}-count`);
		expect(count.textContent).toBe('0 of 1,500');
		expect(count.getAttribute('aria-hidden')).toBe('true');
		writeStory(root, 'Fuel and repairs');
		expect(one(root, `#${story.id}-count`).textContent).toBe('16 of 1,500');
	});

	it('links to sign in, and holds the start’s intent and no photo', () => {
		const { root } = start();
		expect(one<HTMLAnchorElement>(root, 'main a[href="/fundraise/sign-in"]').textContent).toBe(
			'Get a sign-in link'
		);
		expect(one(root, 'input[name="intent"]').getAttribute('value')).toBe('start');
		expect(root.querySelector('input[name="photo_id"]')).toBeNull();
		expect(one<HTMLInputElement>(root, `input[name="${PHOTO_FILE_FIELD}"]`).files).toHaveLength(0);
	});
});

describe('a start', () => {
	it('keeps the fixed amount while comparing goals and posts only the active choice', async () => {
		const { root, posted } = start();
		const form = one<HTMLFormElement>(root, `form#${START_FORM.id}`);
		fillStarter(root);
		chooseGoalMode(root, 'fixed');
		const amount = boxLabelled(root, 'Goal amount (US dollars)');
		act(() => {
			amount.value = '7500';
			amount.dispatchEvent(new Event('input', { bubbles: true }));
		});
		chooseGoalMode(root, 'smart');
		expect(new FormData(form).getAll('goal')).toEqual(['']);
		chooseGoalMode(root, 'fixed');
		expect(boxLabelled(root, 'Goal amount (US dollars)').value).toBe('7,500');
		await submit(form);
		expect(posted[0]?.getAll('goal')).toEqual(['7,500']);
	});

	it('posts every box with the intent', async () => {
		const { root, posted } = start();
		const form = one<HTMLFormElement>(root, `form#${START_FORM.id}`);
		chooseGoalMode(root, 'fixed');
		fillStarter(root);
		boxLabelled(root, 'Goal amount (US dollars)').value = FILLED.goal;
		await submit(form);
		expect(posted).toHaveLength(1);
		expect(posted[0]?.get('intent')).toBe('start');
		expect(posted[0]?.get('goal_mode')).toBe('fixed');
		expect(posted[0]?.get('goal')).toBe('5,000');
		expect(posted[0]?.get('email')).toBe('maya@example.org');
	});

	it('posts None once on a double press without touching the goal choices', async () => {
		const { root, posted } = start();
		const form = one<HTMLFormElement>(root, `form#${START_FORM.id}`);
		fillStarter(root);
		await submitTwice(form);
		expect(posted).toHaveLength(1);
		expect(posted[0]?.getAll('goal_mode')).toEqual(['none']);
		expect(posted[0]?.getAll('goal').filter(Boolean)).toEqual([]);
	});

	it('posts after a press the form itself refused', async () => {
		const { root, posted } = start();
		const form = one<HTMLFormElement>(root, `form#${START_FORM.id}`);
		await submit(form);
		expect(posted).toHaveLength(0);
		chooseGoalMode(root, 'fixed');
		fillStarter(root);
		boxLabelled(root, 'Goal amount (US dollars)').value = FILLED.goal;
		await submit(form);
		expect(posted).toHaveLength(1);
	});
});

describe('a refused start', () => {
	it('says why under each wrong box, ties it on, and lands on the first', async () => {
		const { root, posted } = start();
		const form = one<HTMLFormElement>(root, `form#${START_FORM.id}`);
		await submit(form);
		expect(posted).toHaveLength(0);
		const expected: [string, string][] = [
			['Your name', 'required'],
			['Email', 'use an address like maya@example.org']
		];
		for (const [label, sentence] of expected) {
			const box = boxLabelled(root, label);
			expect(box.getAttribute('aria-invalid')).toBe('true');
			expect(box.getAttribute('aria-describedby')?.split(' ')).toContain(`${box.id}-err`);
			expect(one(root, `#${box.id}-err`).textContent).toBe(sentence);
		}
		expect(storyBox(root).getAttribute('aria-invalid')).toBe('true');
		expect(document.activeElement).toBe(boxLabelled(root, 'Your name'));
	});

	it('focuses the missing story and clears its error as the supporter types', async () => {
		const { root, posted } = start();
		fillStarter(root);
		writeStory(root, '');
		await submit(one<HTMLFormElement>(root, 'form'));
		expect(posted).toHaveLength(0);
		const story = storyBox(root);
		expect(document.activeElement).toBe(story);
		expect(
			story
				.getAttribute('aria-describedby')
				?.split(' ')
				.map((id) => document.getElementById(id)?.textContent)
		).toContain('required');
		// typing in another box has conform check the form again, which is no press to move the focus for.
		const title = boxLabelled(root, 'Campaign name');
		title.focus();
		await act(async () => {
			title.value = `${FILLED.title}s`;
			title.dispatchEvent(new Event('input', { bubbles: true }));
		});
		expect(document.activeElement).toBe(title);
		writeStory(root, 'Bring food to families.');
		expect(story.getAttribute('aria-invalid')).not.toBe('true');
	});

	it('moves the focus to the story once the server is what refuses it', async () => {
		const { root, posted } = mountScreen(
			function Answered() {
				return <StartFundraiser {...BASE} lastResult={useActionData<FormResult>()} />;
			},
			(body) =>
				parseWithZod(body, { schema: SUPPORTER_START_INPUT }).reply({
					fieldErrors: { story: ['required'] }
				})
		);
		fillStarter(root);
		await submit(one<HTMLFormElement>(root, 'form'));
		expect(posted).toHaveLength(1);
		expect(document.activeElement).toBe(storyBox(root));
	});

	it('refuses a blank goal amount when Fixed is picked and other fields are filled', async () => {
		const { root, posted } = start();
		chooseGoalMode(root, 'fixed');
		const form = one<HTMLFormElement>(root, `form#${START_FORM.id}`);
		fillStarter(root);
		await submit(form);
		expect(posted).toHaveLength(0);
		const goal = boxLabelled(root, 'Goal amount (US dollars)');
		expect(goal.getAttribute('aria-invalid')).toBe('true');
		expect(goal.getAttribute('aria-describedby')?.split(' ')).toContain(`${goal.id}-err`);
		expect(one(root, `#${goal.id}-err`).textContent).toBe('at least $50');
		expect(document.activeElement).toBe(goal);
	});

	it('reports sibling field errors and goal error together when Fixed is blank on an empty submit', async () => {
		const { root, posted } = start();
		chooseGoalMode(root, 'fixed');
		await submit(one<HTMLFormElement>(root, `form#${START_FORM.id}`));
		expect(posted).toHaveLength(0);
		for (const [label, sentence] of [
			['Your name', 'required'],
			['Email', 'use an address like maya@example.org'],
			['Campaign name', 'required'],

			['Goal amount (US dollars)', 'at least $50']
		] as const) {
			const box = boxLabelled(root, label);
			expect(box.getAttribute('aria-invalid')).toBe('true');
			expect(one(root, `#${box.id}-err`).textContent).toBe(sentence);
		}
	});

	it('shows a goal_mode server refusal on the Goal fieldset', () => {
		const body = new FormData();
		for (const [key, value] of Object.entries(FILLED)) body.set(key, value);
		const refused = parseWithZod(body, { schema: SUPPORTER_START_INPUT }).reply({
			fieldErrors: { goal_mode: ['required'] }
		});
		const { root } = start({ lastResult: refused });
		const group = one(root, 'input[name="goal_mode"]').closest('fieldset');
		if (!group) throw new Error('the goal choices have no fieldset');
		const errorId = group.getAttribute('aria-describedby') ?? '';
		expect(one(group, `#${CSS.escape(errorId)}`).textContent).toBe('required');
		for (const mode of ['none', 'fixed', 'smart']) {
			const radio = one(group, `input[type="radio"][name="goal_mode"][value="${mode}"]`);
			expect(radio.getAttribute('aria-invalid')).toBe('true');
		}
	});

	it('refuses a campaign name over its cap whole, and says the cap', async () => {
		const { root, posted } = start();
		const title = boxLabelled(root, 'Campaign name');
		title.value = 'a'.repeat(81);
		await submit(one<HTMLFormElement>(root, `form#${START_FORM.id}`));
		expect(posted).toHaveLength(0);
		expect(title.value).toHaveLength(81);
		expect(one(root, `#${title.id}-err`).textContent).toBe('at most 80 characters');
	});

	it('draws the server’s refusal of one box, keeping what was typed', () => {
		const { root } = start({ lastResult: serverResult({ ...FILLED, goal: '20' }) });
		const goal = boxLabelled(root, 'Goal amount (US dollars)');
		expect(goal.value).toBe('20');
		expect(goal.getAttribute('aria-invalid')).toBe('true');
		expect(one(root, `#${goal.id}-err`).textContent).toBe('at least $50');
		expect(boxLabelled(root, 'Your name').value).toBe('Maya Reyes');
		expect(boxLabelled(root, 'Your name').hasAttribute('aria-invalid')).toBe(false);
	});

	it('keeps the fixed goal when correcting a refused end date on create', async () => {
		vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-30T12:00:00Z') });
		try {
			const { root, posted } = mountScreen(
				function Answered() {
					return <StartFundraiser {...BASE} lastResult={useActionData<FormResult>()} />;
				},
				(body) =>
					body.get('end_date') === '2026-12-29'
						? parseWithZod(body, { schema: SUPPORTER_START_INPUT }).reply({
								fieldErrors: { end_date: [END_DATE_PAST] }
							})
						: null
			);
			const form = one<HTMLFormElement>(root, `form#${START_FORM.id}`);
			chooseGoalMode(root, 'fixed');
			fillStarter(root);
			boxLabelled(root, 'Goal amount (US dollars)').value = '500';
			boxLabelled(root, 'End date').value = '2026-12-29';
			await submit(form);

			const endDate = boxLabelled(root, 'End date');
			expect(endDate.getAttribute('aria-invalid')).toBe('true');
			expect(one(root, `#${endDate.id}-err`).textContent).toBe(END_DATE_PAST);
			expect(one<HTMLInputElement>(root, 'input[name="goal_mode"][value="fixed"]').checked).toBe(
				true
			);
			expect(boxLabelled(root, 'Goal amount (US dollars)').value).toBe('500');
			endDate.value = '2027-01-02';
			await submit(form);
			expect(posted[1]?.get('end_date')).toBe('2027-01-02');
			expect(posted[1]?.get('goal_mode')).toBe('fixed');
			expect(posted[1]?.get('goal')).toBe('500');
		} finally {
			vi.useRealTimers();
		}
	});

	it('says a rate limit once, above the press, with the boxes kept', () => {
		const { root } = start({ lastResult: serverResult(FILLED), refused: 'too_many' });
		const refusal = one(root, '.sa-refused');
		expect(refusal.textContent).toBe('Too many tries. Wait a few minutes, then try again.');
		expect(refusal.getAttribute('role')).toBe('alert');
		const press = button(root, 'Create campaign');
		expect(press.getAttribute('aria-describedby')).toBe(refusal.id);
		expect(refusal.nextElementSibling?.contains(press)).toBe(true);
		expect(boxLabelled(root, 'Email').value).toBe('maya@example.org');
		expect(root.querySelector('[aria-invalid]')).toBeNull();
	});

	it('says a photo that was not stored under the photo’s area', () => {
		const { root } = start({ refused: 'photo_missing' });
		const press = photoArea(root);
		expect(photoRefusal(root)).toEqual(['That photo didn’t upload.', 'Add it again.']);
		expect(press.getAttribute('aria-describedby')?.split(' ')).toEqual(
			expect.arrayContaining([`${press.id}-err`, `${press.id}-fix`])
		);
		expect(root.querySelector('.sa-refused')).toBeNull();
	});
});

describe('the photo', () => {
	it('turns down an image too narrow before any crop, under its area', async () => {
		stubPictures(640, 480);
		const { root } = start();
		const chooser = one<HTMLInputElement>(root, 'input[type="file"]:not([name])');
		expect(chooser.accept).toBe('image/png,image/jpeg,image/webp');
		await choosePhoto(root);
		const press = photoArea(root);
		expect(press.getAttribute('aria-invalid')).toBe('true');
		const refusal = one(root, `#${press.id}-err`);
		expect(photoRefusal(root)).toEqual([
			'That image is only 640 pixels wide. A photo needs at least 1200.',
			'Choose a larger one.'
		]);
		expect(refusal.getAttribute('role')).toBe('alert');
		expect(root.querySelector('dialog')).toBeNull();
	});

	it('turns down a file that is no PNG, JPEG or WebP', async () => {
		const { root } = start();
		await choosePhoto(root, new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' }));
		expect(root.querySelector('.ds-field-err')?.textContent).toContain('isn’t a PNG, JPEG or WebP');
	});
});

describe('a photo dropped on its area', () => {
	/** whether the crop card is up: the stand-in above draws Use this photo, and only the crop draws it. */
	const cropOpen = (root: HTMLElement) =>
		[...root.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Use this photo');

	/** a drop of `files` on the area, as a browser sends one. */
	async function drop(area: HTMLElement, files: File[]) {
		const event = new Event('drop', { bubbles: true, cancelable: true });
		Object.defineProperty(event, 'dataTransfer', { value: { files } });
		await act(async () => {
			area.dispatchEvent(event);
		});
	}

	it('refuses a drop of more than one file, every file of it', async () => {
		const { root } = start();
		const area = photoArea(root);
		const pantry = new File(['x'], 'pantry.jpg', { type: 'image/jpeg' });
		await drop(area, [pantry, pantry]);
		expect(one(root, `#${area.id}-err`).textContent).toBe('Drop one file at a time.');
		expect(cropOpen(root)).toBe(false);
	});

	it('refuses a dropped file that is no PNG, JPEG or WebP, with no crop', async () => {
		const { root } = start();
		const area = photoArea(root);
		await drop(area, [new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' })]);
		expect(one(root, `#${area.id}-err`).textContent).toContain('isn’t a PNG, JPEG or WebP');
		expect(cropOpen(root)).toBe(false);
	});

	it('takes an empty drop for nothing: no refusal, no crop', async () => {
		const { root } = start();
		const area = photoArea(root);
		await drop(area, []);
		expect(area.getAttribute('aria-invalid')).not.toBe('true');
		expect(root.querySelector(`#${area.id}-err`)?.textContent ?? '').toBe('');
		expect(cropOpen(root)).toBe(false);
	});

	it('crops a single dropped photo', async () => {
		const { root } = start();
		await drop(photoArea(root), [new File(['x'], 'pantry.jpg', { type: 'image/jpeg' })]);
		expect(button(root, 'Use this photo')).toBeTruthy();
	});
});

describe('a photo posted with the start', () => {
	/** choose a photo wide enough for a page and press Use this photo on its crop. */
	async function addPhoto(root: HTMLElement) {
		await choosePhoto(root);
		await act(async () => button(root, 'Use this photo').click());
	}

	it('posts the cropped photo as the start’s photo file, beside the boxes', async () => {
		const { root, posted } = start();
		const form = one<HTMLFormElement>(root, `form#${START_FORM.id}`);
		expect(form.getAttribute('enctype')).toBe('multipart/form-data');
		await addPhoto(root);
		expect(one<HTMLImageElement>(root, '.ds-dropzone-img > img').getAttribute('src')).toMatch(
			/^blob:/
		);
		expect(button(root, 'Replace photo')).toBeTruthy();
		chooseGoalMode(root, 'fixed');
		fillStarter(root);
		boxLabelled(root, 'Goal amount (US dollars)').value = FILLED.goal;
		await submit(form);
		expect(posted).toHaveLength(1);
		const photo = posted[0]?.get(PHOTO_FILE_FIELD);
		expect(photo).toBeInstanceOf(File);
		expect((photo as File).name).toBe('photo.png');
		expect((photo as File).type).toBe('image/png');
		expect(new Uint8Array(await (photo as File).arrayBuffer())).toEqual(
			new Uint8Array(await CROPPED.arrayBuffer())
		);
		expect(posted[0]?.has('photo_id')).toBe(false);
		expect(posted[0]?.get('title')).toBe(FILLED.title);
	});

	it('empties the box under its refusal when the start refuses the photo, and keeps it otherwise', async () => {
		const { root } = mountScreen(
			function Answered() {
				const answer = useActionData<{ result: FormResult; refused: StartRefusal | null }>();
				return <StartFundraiser {...BASE} lastResult={answer?.result} refused={answer?.refused} />;
			},
			(body) => ({
				result: serverResult(FILLED),
				refused: body.get('goal') === '20' ? null : 'photo_missing'
			})
		);
		const form = one<HTMLFormElement>(root, `form#${START_FORM.id}`);
		await addPhoto(root);
		chooseGoalMode(root, 'fixed');
		fillStarter(root);
		boxLabelled(root, 'Goal amount (US dollars)').value = '20';
		await submit(form);
		expect(button(root, 'Replace photo')).toBeTruthy();
		expect(one<HTMLInputElement>(root, `input[name="${PHOTO_FILE_FIELD}"]`).files).toHaveLength(1);

		boxLabelled(root, 'Goal amount (US dollars)').value = FILLED.goal;
		await submit(form);
		const press = photoArea(root);
		expect(photoRefusal(root)[0]).toBe('That photo didn’t upload.');
		expect(one<HTMLInputElement>(root, `input[name="${PHOTO_FILE_FIELD}"]`).files).toHaveLength(0);

		await addPhoto(root);
		expect(root.querySelector(`#${press.id}-err`)?.textContent ?? '').toBe('');
		await submit(form);
		expect(photoRefusal(root)[0]).toBe('That photo didn’t upload.');
	});

	// file-dropzone-css.usage.md, States: a file picked from the focused area unmounts what held
	// focus, and focus moves to the new preview's Replace.
	it('puts the keyboard on Replace photo once the photo picked from the focused area is in', async () => {
		const { root } = start();
		act(() => photoArea(root).focus());
		await addPhoto(root);
		expect(document.activeElement).toBe(button(root, 'Replace photo'));
	});

	it('keeps the keyboard on the area when the photo picked from it is turned down', async () => {
		const { root } = start();
		act(() => photoArea(root).focus());
		await addPhoto(root);
		// a transparent photo's resize took the cut under the width a page takes.
		RESIZED.width = 1000;
		act(() => button(root, 'Remove photo').click());
		await choosePhoto(root);
		await act(async () => button(root, 'Use this photo').click());
		expect(photoRefusal(root)[0]).toBe('That image is too large even after resizing.');
		expect(photoArea(root).getAttribute('role')).toBe('button');
		expect(document.activeElement).toBe(photoArea(root));
	});

	it('posts no photo once Remove empties the box', async () => {
		const { root, posted } = start();
		const form = one<HTMLFormElement>(root, `form#${START_FORM.id}`);
		await addPhoto(root);
		act(() => button(root, 'Remove photo').click());
		expect(photoArea(root).getAttribute('role')).toBe('button');
		expect(one<HTMLInputElement>(root, `input[name="${PHOTO_FILE_FIELD}"]`).files).toHaveLength(0);
		fillStarter(root);
		await submit(form);
		expect(posted).toHaveLength(1);
		// a browser posts an empty file box as a nameless file of no bytes, and happy-dom posts none:
		// the start reads both as no photo (`isPosted` in $lib/server/supporters/start.ts).
		const photo = posted[0]?.get(PHOTO_FILE_FIELD) ?? null;
		expect(photo === null || (photo instanceof File && photo.size === 0)).toBe(true);
	});
});

describe('sending', () => {
	it('keeps the press in place, busy, and says to wait', () => {
		const { root } = start({ sending: true });
		const press = one<HTMLButtonElement>(root, 'button[type="submit"]');
		expect(press.getAttribute('aria-busy')).toBe('true');
		expect(press.textContent).toBe('Create campaign');
		expect(
			[...root.querySelectorAll('[role="status"]')].map((region) => region.textContent)
		).toContain('Keep this tab open while we create your campaign.');
	});

	it('posts nothing on a second press', async () => {
		const { root, posted } = start({ sending: true });
		const form = one<HTMLFormElement>(root, `form#${START_FORM.id}`);
		for (const [name, value] of Object.entries(FILLED)) {
			const box = form.elements.namedItem(name);
			if (box instanceof HTMLInputElement || box instanceof HTMLTextAreaElement) box.value = value;
		}
		await submit(form);
		expect(posted).toHaveLength(0);
	});

	it('stands the spam check just above the press', () => {
		const { root } = start({ challenge: <div data-testid="challenge" /> });
		const challenge = one(root, '[data-testid="challenge"]');
		expect(challenge.nextElementSibling?.querySelector('button[type="submit"]')).not.toBeNull();
	});
});

describe('no campaign can start now', () => {
	it('says so without a promise to come back where the organisation has them off', () => {
		const { root } = start({ open: false, off: true, held: 'Unused.' });
		expect(root.querySelector('form#supporter-start')).toBeNull();
		const main = one(root, 'main');
		expect(one(main, 'h1').textContent).toBe(
			'Harbor Light isn’t accepting new supporter campaigns'
		);
		expect(main.textContent).not.toMatch(/paused|later|Unused/);
		expect(one<HTMLAnchorElement>(main, 'a').getAttribute('href')).toBe('/');
	});

	it('offers a way to give directly and no form', () => {
		const { root } = start({ open: false, held: 'Harbor Light has enough campaigns.' });
		expect(root.querySelector('form#supporter-start')).toBeNull();
		expect(one(root, 'main').textContent).toContain('Harbor Light has enough campaigns.');
		expect(one(root, 'main h1').textContent).toBe('New supporter campaigns are paused for now');
		const give = one<HTMLAnchorElement>(root, 'main a');
		expect(give.textContent).toBe('Donate to Harbor Light');
		expect(give.getAttribute('href')).toBe('/');
	});
});
