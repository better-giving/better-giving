import { act } from 'react';
import { useActionData } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import {
	ACCOUNT,
	boxLabelled,
	button,
	mountScreen,
	ORG,
	one,
	submit,
	submitTwice
} from './area.testing';
import { SETTLE_MS } from '$lib/donate/sections/share';
import { type EditedPage, EditFundraiser, type EditFundraiserProps } from './edit-form';
import { EDIT_FORM, PHOTO_FILE_FIELD } from './forms';

// /fundraise/pages/:id: seeded from the page, posted as a save, Saved said by the press; a page
// not published yet, just published, live but closed to visitors, and hidden by staff; and the end
// confirmation.

// happy-dom lays nothing out, so the crop card's frame is never measured: Use this photo here hands
// back a frame as the card would, and the crop is a few bytes.
vi.mock(import('./photo-crop-dialog'), () => ({
	PhotoCropDialog: ({ onSave }) => (
		<button type="button" onClick={() => onSave({ x: 0, y: 0, width: 1600, height: 900 })}>
			Use this photo
		</button>
	)
}));
vi.mock(import('$lib/admin/settings/crop-image'), async (original) => ({
	...(await original()),
	cropImage: async () => ({
		ok: true,
		blob: new File([new Uint8Array([137, 80, 78, 71])], 'photo.png', { type: 'image/png' })
	})
}));

const STORY =
	'I drive the Thursday route for Harbor Light’s pantry, and I’ve seen what a full truck does for a street.';

const BASE: EditFundraiserProps = {
	org: ORG,
	account: ACCOUNT,
	page: {
		name: 'Maya Reyes',
		title: 'Keep the pantry trucks running this winter',
		goalMinor: 500_000,
		story: STORY,
		photoId: 'img-1',
		status: 'live',
		hidden: false,
		hiddenNote: null,
		raisedMinor: 324_000,
		gifts: 41,
		currency: 'USD',
		deletedAt: null,
		opens: true,
		address: '/f/keep-the-pantry-trucks-7k2p',
		url: 'https://give.example.org/f/keep-the-pantry-trucks-7k2p'
	},
	orgContactEmail: 'hello@harborlight.example',
	justPublished: false,
	publishOpen: true,
	listHref: '/fundraise/pages',
	uploadUrl: '/fundraise/photos',
	photoMissing: false,
	savedAt: null,
	saving: false,
	publishRefused: false,
	publishing: false,
	endRefused: false,
	ending: false
};

const edit = (props: Partial<EditFundraiserProps> = {}, page: Partial<EditedPage> = {}) =>
	mountScreen(() => <EditFundraiser {...BASE} {...props} page={{ ...BASE.page, ...page }} />);

/** the presses of the form's last row, in order. */
const presses = (root: HTMLElement) =>
	[...root.querySelectorAll('.sa-press .ds-btn')].map((press) => press.textContent);

/** chooses `pantry.jpg` and takes its crop, which starts the upload. */
async function choosePhoto(root: HTMLElement): Promise<void> {
	vi.stubGlobal(
		'createImageBitmap',
		vi.fn(async () => ({ width: 1600, height: 900, close() {} }))
	);
	const chooser = one<HTMLInputElement>(root, 'input[type="file"]');
	const file = new File(['x'], 'pantry.jpg', { type: 'image/jpeg' });
	Object.defineProperty(chooser, 'files', { value: [file], configurable: true });
	await act(async () => {
		chooser.dispatchEvent(new Event('change', { bubbles: true }));
	});
	await act(async () => button(root, 'Use this photo').click());
}

describe('editing a page', () => {
	it('seeds every box from the page, the goal grouped as a box draws it', () => {
		const { root } = edit();
		expect(boxLabelled(root, 'Your name').value).toBe('Maya Reyes');
		expect(boxLabelled(root, 'Campaign name').value).toBe(BASE.page.title);
		expect(boxLabelled(root, 'Amount to raise').value).toBe('5,000');
		expect(boxLabelled(root, 'Story').value).toBe(STORY);
		expect(one(root, `#${boxLabelled(root, 'Story').id}-count`).textContent).toBe(
			`${STORY.length} of 1,500`
		);
		expect(one(root, 'input[name="photo_id"]').getAttribute('value')).toBe('img-1');
		expect(button(root, 'Replace photo')).toBeTruthy();
		expect(button(root, 'Remove')).toBeTruthy();
	});

	it('has no box for the address or the email', () => {
		const { root } = edit();
		const names = [...one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`).elements]
			.map((element) => (element as HTMLInputElement).name)
			.filter(Boolean);
		expect(names.sort()).toEqual(['goal', 'intent', 'name', 'photo_id', 'story', 'title']);
	});

	it('posts a save, and Cancel goes to My campaigns without one', async () => {
		const { root, posted } = edit();
		const cancel = [...root.querySelectorAll('a')].find((a) => a.textContent === 'Cancel');
		expect(cancel?.getAttribute('href')).toBe('/fundraise/pages');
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
		await choosePhoto(root);
		expect(uploaded).toHaveLength(1);
		expect(uploaded[0]?.get('file')).toBeInstanceOf(File);
		expect(one<HTMLImageElement>(root, '.ds-dropzone-img > img').getAttribute('src')).toBe(
			'/image/img-2'
		);
		await submit(one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`));
		expect(posted[0]?.get('photo_id')).toBe('img-2');
		expect(posted[0]?.has(PHOTO_FILE_FIELD)).toBe(false);
	});

	it('names a photo still being added, and holds the save until it is in', async () => {
		let answer: (response: Response) => void = () => {};
		vi.stubGlobal(
			'fetch',
			vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)))
		);
		const { root, posted } = edit();
		await choosePhoto(root);

		const busy = one(root, '[aria-busy="true"]');
		expect(busy.textContent).toContain('pantry.jpg');
		expect(busy.textContent).toContain('Adding your photo…');
		await submit(one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`));
		expect(posted).toHaveLength(0);

		await act(async () => answer(Response.json({ id: 'img-2' })));
		await submit(one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`));
		expect(posted).toHaveLength(1);
		expect(posted[0]?.get('photo_id')).toBe('img-2');
	});

	it('says Saved on the press and to a screen reader for a moment, focus staying on the press', () => {
		vi.useFakeTimers();
		try {
			const { root } = edit({ savedAt: 1 });
			const save = button(root, 'Saved');
			save.focus();
			const status = one(root, '.sa-press [role="status"]');
			expect(status.textContent).toBe('Saved');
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
		const remove = button(root, 'Remove');
		act(() => {
			remove.focus();
			remove.click();
		});
		expect(root.contains(remove)).toBe(false);
		expect(document.activeElement).toBe(one(root, '.ds-dropzone[role="button"]'));
	});

	it('turns down a crop the resize took under the width a page takes, and sends nothing', async () => {
		// the chosen photo, then the crop after a transparent photo's resize stepped it down.
		const widths = [2400, 1024];
		vi.stubGlobal(
			'createImageBitmap',
			vi.fn(async () => ({ width: widths.shift(), height: 1350, close() {} }))
		);
		const upload = vi.fn();
		vi.stubGlobal('fetch', upload);
		const { root } = edit();
		const chooser = one<HTMLInputElement>(root, 'input[type="file"]');
		const file = new File(['x'], 'pantry.png', { type: 'image/png' });
		Object.defineProperty(chooser, 'files', { value: [file], configurable: true });
		await act(async () => {
			chooser.dispatchEvent(new Event('change', { bubbles: true }));
		});
		await act(async () => button(root, 'Use this photo').click());
		expect(upload).not.toHaveBeenCalled();
		const press = button(root, 'Replace photo');
		expect(one(root, `#${press.id}-err`).textContent).toBe(
			'That image is too large even after resizing. Choose a smaller one.'
		);
	});

	it('says a photo that was not stored under the photo’s press', () => {
		const { root } = edit({ photoMissing: true });
		const press = button(root, 'Replace photo');
		expect(one(root, `#${press.id}-err`).textContent).toBe(
			'That photo didn’t upload. Add it again.'
		);
	});

	it('posts once on a double press of Save changes', async () => {
		const { root, posted } = edit();
		await submitTwice(one<HTMLFormElement>(root, `form#${EDIT_FORM.id}`));
		expect(posted).toHaveLength(1);
	});

	it.each([
		[401, 'Sign in to add a photo.', 'Sign in to add a photo.'],
		[
			429,
			'You’ve added as many photos as we can take today.',
			'You’ve added as many photos as we can take today.'
		],
		[500, 'the photo was not stored; post it again', 'That photo didn’t upload. Add it again.']
	])('says a %i upload answer under the photo’s press', async (status, error, said) => {
		vi.stubGlobal(
			'createImageBitmap',
			vi.fn(async () => ({ width: 1600, height: 900, close() {} }))
		);
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => Response.json({ error }, { status }))
		);
		const { root } = edit();
		const chooser = one<HTMLInputElement>(root, 'input[type="file"]');
		const file = new File(['x'], 'pantry.jpg', { type: 'image/jpeg' });
		Object.defineProperty(chooser, 'files', { value: [file], configurable: true });
		await act(async () => {
			chooser.dispatchEvent(new Event('change', { bubbles: true }));
		});
		await act(async () => button(root, 'Use this photo').click());
		const press = button(root, 'Replace photo');
		expect(one(root, `#${press.id}-err`).textContent).toBe(said);
		expect(one<HTMLInputElement>(root, 'input[name="photo_id"]').value).toBe('img-1');
	});

	it('marks Save changes busy while the save is in flight', () => {
		const { root } = edit({ saving: true });
		expect(button(root, 'Save changes').getAttribute('aria-busy')).toBe('true');
	});
});

describe('a live page', () => {
	it('offers View page in a new tab, leads with no notice, and leaves End campaign for last', () => {
		const { root } = edit();
		const view = one(root, '.sa-head a');
		expect(view.textContent).toBe('View page');
		expect(view.getAttribute('href')).toBe(BASE.page.address);
		expect(view.getAttribute('target')).toBe('_blank');
		expect(root.querySelector('.ds-notice-card')).toBeNull();
		expect(one(root, '.sa-head .ds-badge').textContent).toBe('Live');
		expect(presses(root)).toEqual(['Cancel', 'Save changes']);
		const all = [...root.querySelectorAll('main :is(a, button, input, textarea)')];
		expect(all.at(-1)?.textContent).toBe('End campaign');
	});

	it('says visitors can’t open it while the organisation can take no gift, and offers no View page', () => {
		const { root } = edit({ justPublished: true }, { opens: false });
		expect([...root.querySelectorAll('.ds-notice-card')].map((n) => n.textContent)).toEqual([
			'Visitors can’t open your page right nowIt opens once Harbor Light can take gifts online.'
		]);
		expect(root.querySelector('.sa-head .ds-badge')).toBeNull();
		expect(root.querySelector('.sa-head a')).toBeNull();
	});
});

describe('not published yet', () => {
	const PENDING: Partial<EditedPage> = {
		status: 'pending',
		deletedAt: '2026-11-18T12:00:00.000Z',
		opens: false,
		raisedMinor: 0,
		gifts: 0
	};
	const DELETED =
		'Your page stays hidden until you publish it. We’ll delete it on Nov 18, 2026 if you don’t.';
	const pending = (props: Partial<EditFundraiserProps> = {}) => edit(props, PENDING);

	it('ends its presses with Publish and says when it is deleted unpublished', () => {
		const { root } = pending();
		expect(one(root, '.sa-head .ds-badge').textContent).toBe('Draft');
		expect(presses(root)).toEqual(['Cancel', 'Save', 'Publish']);
		expect(one(root, '.sa-foot').textContent).toContain(DELETED);
		expect(root.querySelector('.sa-head a')).toBeNull();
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
			'Harbor Light isn’t taking supporter campaigns right now.'
		],
		['staff have it hidden', {}, { hidden: true }, 'Harbor Light has hidden this page.']
	] satisfies [string, Partial<EditFundraiserProps>, Partial<EditedPage>, string][])(
		'holds Publish while %s, described by the reason beside it',
		async (_when, props, page, why) => {
			const { root, posted } = edit(props, { ...PENDING, ...page });
			const press = button(root, 'Publish');
			expect(press.getAttribute('aria-disabled')).toBe('true');
			expect(press.disabled).toBe(false);
			expect(
				document.getElementById(press.getAttribute('aria-describedby') ?? '')?.textContent
			).toBe(why);
			expect(one(root, '.sa-foot').textContent).toContain('Nov 18, 2026');
			expect(one(root, '.sa-head .ds-badge').textContent).toBe('Draft');
			await act(async () => press.click());
			expect(posted).toHaveLength(0);
		}
	);

	it('says over the press that a publish did not land', () => {
		const { root } = pending({ publishRefused: true });
		const said = one(root, '.sa-foot [role="alert"]');
		expect(said.textContent).toBe('Couldn’t publish it. Try again.');
		expect(button(root, 'Publish').getAttribute('aria-describedby')).toBe(said.id);
	});

	it('marks the press busy while a publish is out, the last failure taken down', () => {
		const { root } = pending({ publishing: true, publishRefused: true });
		expect(button(root, 'Publish').getAttribute('aria-busy')).toBe('true');
		expect(root.querySelector('.sa-foot [role="alert"]')).toBeNull();
	});

	it.each([
		['the page is live', true, 'Your page is live'],
		['visitors can’t open it yet', false, 'Visitors can’t open your page right now']
	])('moves focus to the notice once a publish lands: %s', async (_said, opens, title) => {
		const { root } = mountScreen(
			function Answered() {
				const landed = useActionData<boolean>() === true;
				const page: EditedPage = landed ? { ...BASE.page, opens } : { ...BASE.page, ...PENDING };
				return <EditFundraiser {...BASE} justPublished={landed} page={page} />;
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
				return <EditFundraiser {...BASE} justPublished={useActionData<boolean>() !== true} />;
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
		expect(root.querySelector('.sa-head .ds-badge')).toBeNull();
		expect(one(notice, '.sa-address').textContent).toBe(BASE.page.url);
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
		expect(one(notice, 'h2').textContent).toBe('Harbor Light has hidden this page');
		expect(notice.textContent).toContain(
			'Note from staff: “Please replace the photo. It shows a child.”'
		);
		expect(one(notice, 'a').getAttribute('href')).toBe('mailto:hello@harborlight.example');
		expect(root.querySelector('.sa-head :is(a, .ds-badge)')).toBeNull();
		expect(button(root, 'End campaign')).toBeDefined();
	});

	it('says nothing of a note staff did not write', () => {
		expect(one(hidden(null).root, '.ds-notice-card').textContent).not.toContain('Note from');
	});
});

describe('ending a page', () => {
	const open = (props: Partial<EditFundraiserProps> = {}) => {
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
	] satisfies [string, Partial<EditedPage>, boolean][])(
		'says what visitors will be shown only of a page they saw: one %s',
		(_which, page, shown) => {
			const { root } = edit({}, page);
			act(() => button(root, 'End campaign').click());
			const said = one(root, 'dialog').textContent;
			expect(said).toContain('You can’t reopen it.');
			expect(said?.includes('shows that it has ended')).toBe(shown);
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
		expect(one(dialog, '.sa-quote').textContent).toBe(`${BASE.page.title}$3,240 from 41 gifts`);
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
		const { dialog } = open({ endRefused: true });
		const said = one(dialog, '[role="alert"]');
		expect(said.textContent).toBe('Couldn’t end it. Try again.');
		expect(button(dialog, 'End campaign').getAttribute('aria-describedby')).toBe(said.id);
		expect(dialog.open).toBe(true);
	});

	it('marks the press busy while the end is in flight', () => {
		const { dialog } = open({ ending: true });
		expect(button(dialog, 'End campaign').getAttribute('aria-busy')).toBe('true');
	});
});
