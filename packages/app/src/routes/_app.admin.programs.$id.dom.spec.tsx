import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
	createRoutesStub,
	redirect,
	useActionData,
	useLoaderData,
	useNavigate
} from 'react-router';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { toasts, withToasts } from '$lib/admin/toasts.testing';
import { WHICH_FORM } from '$lib/forms/definition';
import type { Cropped } from '$lib/admin/settings/crop-image';
import Program, { clientAction, handle } from './_app.admin.programs.$id';
import { clientAction as imagesClientAction } from './_app.admin.images';

// happy-dom decodes no image, so the crop is the boundary stood in for: the card offers one
// press, and each crop waits in `crops` until the case hands it a result.
const crops: ((result: Cropped) => void)[] = [];
vi.mock('$lib/admin/settings/banner-crop-dialog', () => ({
	BannerCropDialog: ({ onSave }: { onSave: (band: object) => void }) =>
		createElement('button', { type: 'button', onClick: () => onSave({}) }, 'Save crop')
}));
vi.mock('$lib/admin/settings/banner-image', () => ({
	cropBanner: () => new Promise<Cropped>((resolve) => crops.push(resolve))
}));

/** the phone has lost its signal: every request rejects before it leaves, as `fetch` does. */
let offline: boolean;

beforeEach(() => {
	crops.length = 0;
	offline = false;
});

function unreachable(): void {
	if (offline) throw new TypeError('Failed to fetch');
}

/** what the screen says of a press that never reached the server. */
const NOT_SENT =
	'That may not have saved: the server couldn’t be reached. Check your connection and press again.';

// a program's record, pressed through the redirect every write on it answers with.
//
// what it covers: the photo an upload lands or Remove clears is what Save changes posts, and the
// save and the archive stay held for the whole navigation a press started, and not only its
// `submitting` half. both redirect back onto this record, and the router spends the redirect's
// `loading` phase reading it again with the pressed control still on the screen. a save that
// re-armed there sends a second body carrying the version the first one moved past, refused as
// stale; an archive that re-armed archives a program already archived. neither is visible to the
// db spec beside this file, which drives the action and renders nothing.
//
// and a press whose request never reaches the server — a save, an upload — leaves the screen up
// with what was typed and says so where that press reports; every press goes through the route's
// own `clientAction`, as it does in a browser.
//
// mounted rather than rendered to a string, because the phase is the router's and exists only
// between a press and a landing. it is not the browser spec CLAUDE.md bans over a dashboard
// screen: nothing here reads a computed style.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * mounts `tree` into a document that lives as long as the case, and hands back its root element.
 *
 * `appendChild` rather than `append`: worker-configuration.d.ts declares HTMLRewriter's `Element`,
 * which merges into the DOM's and brings an `append(content, options)` that wins here.
 */
function mount(tree: ReactNode): HTMLElement {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(withToasts(tree)));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

const PROGRAM_ID = '019fb700-0000-7000-8000-000000000301';
const RECORD = `/admin/programs/${PROGRAM_ID}`;
const PLACED = '0192a4c1-0000-7000-8000-000000000001';
const STORED = '0192a4c1-0000-7000-8000-000000000002';

type Loaded = Parameters<typeof Program>[0]['loaderData'];

/** the program's public address, as the loader hands it on. */
const PUBLIC_URL = `https://give.example/programs/${PROGRAM_ID}`;

/** a program: active, or archived where `archived` is set. */
function record(
	confirmArchive: boolean,
	imageId: string | null,
	archived = false,
	landed: Loaded['landed'] = null
): Loaded {
	return {
		id: PROGRAM_ID,
		name: 'Winter Shelter',
		description: 'Beds and a hot meal through the cold months.',
		status: archived ? 'archived' : 'active',
		archived,
		publicUrl: PUBLIC_URL,
		editor: archived
			? null
			: {
					name: 'Winter Shelter',
					description: 'Beds and a hot meal through the cold months.',
					goal_mode: 'none',
					goal_minor: ''
				},
		landed,
		imageId,
		confirmArchive,
		version: 1_790_000_000_000
	} as unknown as Loaded;
}

/**
 * the record under a router whose action answers every press with a redirect back onto it, and
 * whose loader for it never settles — the `loading` phase a real write spends reading the record
 * again, held open. hydrated, so the first render reaches no loader.
 *
 * `posted` is the form each body named, in the order the action received them, and `photos` the
 * photo's box in each. the reading after a press lands instead where `archives` is set, on the
 * record archived, and where `reading` is, on the record it settles with. the images route answers
 * every upload with `STORED`, or never where `uploadHeld` is set.
 */
function screen({
	confirmArchive = false,
	confirmDelete = false,
	kept = false,
	imageId = null as string | null,
	uploadHeld = false,
	archived = false,
	landed = null as Loaded['landed'],
	archives = false,
	reading = new Promise<Loaded>(() => {})
} = {}): {
	root: HTMLElement;
	posted: string[];
	photos: (string | null)[];
} {
	const posted: string[] = [];
	const photos: (string | null)[] = [];
	const drawn = { ...record(confirmArchive, imageId, archived, landed), confirmDelete, kept };
	const Stub = createRoutesStub([
		{
			id: 'record',
			path: '/admin/programs/:id',
			handle,
			loader: async () => ({
				record: archives ? record(false, imageId, true, 'archived') : await reading
			}),
			Component: () =>
				createElement(Program as never, {
					loaderData: (useLoaderData() as { record: Loaded | null }).record ?? drawn,
					actionData: useActionData(),
					params: { id: PROGRAM_ID },
					matches: []
				}),
			action: (args) =>
				clientAction({
					...args,
					serverAction: async () => {
						unreachable();
						const body = await args.request.formData();
						posted.push(String(body.get(WHICH_FORM)));
						photos.push(body.get('image_id') as string | null);
						return redirect(RECORD);
					}
				} as never)
		},
		{
			path: '/admin/images',
			action: (args) =>
				imagesClientAction({
					...args,
					serverAction: async () => {
						unreachable();
						return uploadHeld
							? new Promise<never>(() => {})
							: { id: STORED, width: 800, height: 800 };
					}
				} as never)
		}
	]);
	const root = mount(
		createElement(Stub, {
			initialEntries: [
				confirmArchive
					? `${RECORD}?confirm=archive`
					: confirmDelete
						? `${RECORD}?confirm=delete`
						: RECORD
			],
			hydrationData: { loaderData: { record: { record: null } } }
		})
	);
	return { root, posted, photos };
}

/** the button reading `label`, found the way an operator finds it. */
function buttonReading(root: HTMLElement, label: string): HTMLButtonElement {
	const found = [...root.querySelectorAll('button')].find((b) => b.textContent === label);
	if (found === undefined) throw new Error(`the screen drew no button reading "${label}"`);
	return found;
}

/**
 * types into a box the way a keystroke does, which is what makes the save pressable: a group
 * holding nothing to save draws its button closed.
 */
function type(root: HTMLElement, name: string, value: string): void {
	const box = root.querySelector<HTMLInputElement>(`input[name="${name}"]`);
	if (box === null) throw new Error(`the screen drew no box named "${name}"`);
	act(() => {
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(box, value);
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

/** the id the photo's hidden box holds, which is what Save changes posts. */
function photoBox(root: HTMLElement): string | undefined {
	return root.querySelector<HTMLInputElement>('input[type="hidden"][name="image_id"]')?.value;
}

/** a photo picked and its crop saved, the crop itself still being cut. */
async function crop(root: HTMLElement): Promise<void> {
	const input = root.querySelector<HTMLInputElement>('input[type="file"]');
	if (input === null) throw new Error('the screen drew no photo picker');
	Object.defineProperty(input, 'files', {
		configurable: true,
		value: [new File(['camera bytes'], 'well.heic', { type: 'image/heic' })]
	});
	await act(async () => {
		input.dispatchEvent(new Event('change', { bubbles: true }));
	});
	await act(async () => buttonReading(root, 'Save crop').click());
}

/** a photo picked and cropped, then posted to the images route and answered. */
async function pick(root: HTMLElement): Promise<void> {
	await crop(root);
	const blob = new Blob([new Uint8Array(1_000)], { type: 'image/webp' });
	await act(async () => crops.shift()?.({ ok: true, blob }));
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
}

/** presses a control, then lets the router carry the press through its action and on. */
async function press(button: HTMLElement): Promise<void> {
	await act(async () => button.click());
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
}

/** the section a level-two heading reading `heading` heads, or null where none is drawn. */
function sectionNamed(root: HTMLElement, heading: string): HTMLElement | null {
	const h2 = [...root.querySelectorAll('h2')].find((h) => h.textContent === heading);
	return h2?.closest('section') ?? null;
}

/** the text of the element a section's `aria-labelledby` names, or null where it names none. */
function labelOf(section: HTMLElement | null): string | null {
	const id = section?.getAttribute('aria-labelledby');
	return id ? (document.getElementById(id)?.textContent ?? null) : null;
}

describe('the two cards', () => {
	it('are sections each named by its own heading', () => {
		const { root } = screen();

		expect(labelOf(sectionNamed(root, 'Program information'))).toBe('Program information');
		expect(labelOf(sectionNamed(root, 'Public page'))).toBe('Public page');
	});

	it('names the archived record by its heading in Program information’s place', () => {
		const { root } = screen({ archived: true });

		const record = sectionNamed(root, 'How this program was described');
		expect(labelOf(record)).toBe('How this program was described');
		expect(labelOf(sectionNamed(root, 'Public page'))).toBe('Public page');
	});
});

describe('the Public page card', () => {
	it('shows an active program’s public address and Open page, in a card after Program information', () => {
		const { root } = screen();

		const details = sectionNamed(root, 'Program information');
		expect(details).not.toBeNull();
		expect(details?.querySelector('input[name="name"]')).not.toBeNull();
		const card = sectionNamed(root, 'Public page');
		expect(card).not.toBeNull();
		expect(card?.textContent).toContain(PUBLIC_URL);
		expect(card?.querySelector('a[target="_blank"]')?.getAttribute('href')).toBe(PUBLIC_URL);
		// each card is alone on the column's own line, so both are its children, in this order.
		expect(card?.parentElement).toBe(details?.parentElement);
		expect(details?.nextElementSibling).toBe(card);
	});

	it('keeps only the sentence and Open page for an archived program, with the record for Program information', () => {
		const { root } = screen({ archived: true });

		expect(sectionNamed(root, 'Program information')).toBeNull();
		expect(sectionNamed(root, 'How this program was described')).not.toBeNull();
		const card = sectionNamed(root, 'Public page');
		expect(card).not.toBeNull();
		expect(card?.textContent).toContain('This program is archived');
		expect(card?.querySelector('a[target="_blank"]')?.getAttribute('href')).toBe(PUBLIC_URL);
		expect(card?.querySelector('.adm-slab')).toBeNull();
	});
});

describe('the status beside the name', () => {
	const heading = (root: HTMLElement) => root.querySelector('.ds-page-title-row')?.textContent;

	it('is not drawn for an active program', () => {
		expect(heading(screen().root)).toBe('Winter Shelter');
	});

	it('says Archived for an archived one', () => {
		expect(heading(screen({ archived: true }).root)).toContain('Archived');
	});
});

it('holds the save through the redirect’s loading, and a second press posts nothing', async () => {
	const { root, posted } = screen();
	type(root, 'name', 'Winter Shelter 2026');
	const save = buttonReading(root, 'Save changes');

	await press(save);
	expect(posted).toEqual(['program-edit']);
	// the action has answered and the record is being read again: the press is still this one's.
	expect(save.getAttribute('aria-disabled')).toBe('true');

	// the body carries the version the first save has just moved past, so it is refused as stale.
	await press(save);
	expect(posted).toEqual(['program-edit']);
});

it('offers no save over an amount left behind when the goal goes back to what it was', async () => {
	const { root } = screen();
	const save = buttonReading(root, 'Save changes');
	const choose = (mode: string) =>
		act(async () =>
			root.querySelector<HTMLInputElement>(`[name="goal_mode"][value="${mode}"]`)?.click()
		);

	await choose('fixed');
	type(root, 'goal_minor', '5000');
	expect(save.getAttribute('aria-disabled')).toBeNull();

	await choose('none');
	expect(save.getAttribute('aria-disabled')).toBe('true');
});

it('restores None after saving the name and lets Enter on Fixed focus the amount again', async () => {
	const { promise: reading, resolve: land } = Promise.withResolvers<Loaded>();
	const { root } = screen({ reading });
	const choice = (mode: string) =>
		root.querySelector<HTMLInputElement>(`[name="goal_mode"][value="${mode}"]`);
	const amount = () =>
		root.querySelector<HTMLInputElement>('input[type="text"][name="goal_minor"]');

	type(root, 'name', 'Night Shelter');
	await press(buttonReading(root, 'Save changes'));
	await act(async () => choice('fixed')?.click());
	expect(amount()?.disabled).toBe(false);

	const saved = record(false, null);
	await act(async () =>
		land({ ...saved, editor: { ...saved.editor, name: 'Night Shelter' } } as Loaded)
	);
	expect(choice('none')?.checked).toBe(true);
	expect(amount()?.disabled).toBe(true);
	const fixed = choice('fixed');
	if (!fixed?.form) throw new Error('no Fixed goal choice in the program form');
	expect(new FormData(fixed.form).getAll('goal_minor')).toEqual(['']);

	await act(async () => fixed.click());
	expect(fixed.checked).toBe(true);
	act(() => {
		fixed.focus();
		fixed.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
		);
	});
	expect(document.activeElement).toBe(amount());
});

it('holds the archive through the redirect’s loading, and a second press posts nothing', async () => {
	const { root, posted } = screen({ confirmArchive: true });
	expect(root.querySelector('dialog')?.textContent).toContain('Archive Winter Shelter?');
	const archive = buttonReading(root, 'Archive program');

	await press(archive);
	expect(posted).toEqual(['program-archive']);
	expect(archive.getAttribute('aria-disabled')).toBe('true');

	// a second archive is refused as already archived, over a program still drawn as editable.
	await press(archive);
	expect(posted).toEqual(['program-archive']);
});

it.each([
	['archive', 'Archive this program', 'Archive program'],
	['delete', 'Delete this program', 'Delete program']
] as const)(
	'holds Cancel and Escape while %s is in flight, leaving the dialog open',
	async (intent, openLabel, label) => {
		const Stub = createRoutesStub([
			{
				id: 'record',
				path: '/admin/programs/:id',
				handle,
				loader: ({ request }) => {
					const confirm = new URL(request.url).searchParams.get('confirm');
					return {
						...record(confirm === 'archive', null),
						confirmDelete: confirm === 'delete',
						kept: false
					};
				},
				action: () => new Promise<never>(() => {}),
				Component: () =>
					createElement(Program as never, {
						loaderData: useLoaderData(),
						actionData: undefined,
						params: { id: PROGRAM_ID },
						matches: []
					})
			}
		]);
		const root = mount(
			createElement(Stub, {
				initialEntries: [`${RECORD}?confirm=${intent}`],
				hydrationData: {
					loaderData: {
						record: {
							...record(intent === 'archive', null),
							confirmDelete: intent === 'delete',
							kept: false
						}
					}
				}
			})
		);

		// idle: Escape dismisses the dialog.
		await act(async () => {
			root.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }));
		});
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
		expect(root.querySelector('dialog')).toBeNull();

		const reopen = [...root.querySelectorAll('a')].find((a) => a.textContent === openLabel);
		if (reopen === undefined) throw new Error(`the screen drew no ${openLabel} link`);
		await press(reopen);

		await press(buttonReading(root, label));
		const dialog = root.querySelector('dialog');
		expect(dialog?.hasAttribute('data-busy')).toBe(true);

		const cancel = [...root.querySelectorAll('a')].find((a) => a.textContent === 'Cancel');
		if (cancel === undefined) throw new Error('the question drew no Cancel link');
		expect(cancel.getAttribute('aria-disabled')).toBe('true');

		await press(cancel);
		expect(root.querySelector('dialog')).toBe(dialog);

		await act(async () => {
			dialog?.dispatchEvent(new Event('cancel', { cancelable: true }));
		});
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
		expect(root.querySelector('dialog')).toBe(dialog);
	}
);

it('shows a refused archive’s reason inside the dialog and clears it while retrying', async () => {
	const why = 'Archiving this program failed and nothing was changed. Try again.';
	let attempt = 0;
	const Stub = createRoutesStub([
		{
			id: 'record',
			path: '/admin/programs/:id',
			handle,
			loader: () => ({ ...record(true, null), confirmDelete: false, kept: false }),
			action: (args) =>
				clientAction({
					...args,
					serverAction: async () => {
						attempt += 1;
						if (attempt === 1) {
							return {
								form: { id: 'program-archive', result: { status: 'error', error: { '': [why] } } }
							};
						}
						if (attempt === 2) throw new TypeError('Failed to fetch');
						return new Promise<never>(() => {});
					}
				} as never),
			Component: () =>
				createElement(Program as never, {
					loaderData: useLoaderData(),
					actionData: useActionData(),
					params: { id: PROGRAM_ID },
					matches: []
				})
		}
	]);
	const root = mount(
		createElement(Stub, {
			initialEntries: [`${RECORD}?confirm=archive`],
			hydrationData: {
				loaderData: { record: { ...record(true, null), confirmDelete: false, kept: false } }
			}
		})
	);

	const submit = buttonReading(root, 'Archive program');
	await press(submit);
	const said = [...root.querySelectorAll('*')].filter(
		(it) => it.children.length === 0 && it.textContent === why
	);
	expect(said).toHaveLength(1);
	expect(said[0]?.closest('dialog')).not.toBeNull();
	expect(said[0]?.closest('dialog')?.textContent).toContain('Not archived');

	await press(submit);
	const dialog = root.querySelector('dialog');
	expect(dialog?.textContent).toContain('Not confirmed');
	expect(dialog?.textContent).toContain(NOT_SENT);

	await press(submit);
	expect(dialog?.querySelector('[role="alert"]')).toBeNull();
});

it('opens the delete question from the program and identifies it before the final press', () => {
	const { root } = screen();
	expect(root.querySelector('a[href$="?confirm=delete"]')?.getAttribute('href')).toBe(
		`${RECORD}?confirm=delete`
	);
});
it('explains when Delete archives and sends the deletion only once', async () => {
	const { root, posted } = screen({ confirmDelete: true });
	expect(root.querySelector('dialog')?.textContent).toContain('Delete Winter Shelter?');
	expect(root.querySelector('dialog')?.textContent).toContain('archived instead');
	const button = buttonReading(root, 'Delete program');
	await press(button);
	await press(button);
	expect(posted).toEqual(['program-delete']);
});
it('keeps a failed delete in the question', async () => {
	offline = true;
	const { root } = screen({ confirmDelete: true, archived: true });
	expect(root.querySelector('dialog')?.textContent).not.toContain('archived instead');
	await press(buttonReading(root, 'Delete program'));
	expect(root.querySelector('dialog')?.textContent).toContain('Not confirmed');
	expect(root.querySelector('dialog')?.textContent).toContain(NOT_SENT);
});
it('holds Delete on an archived program in use and explains why', async () => {
	const { root, posted } = screen({ archived: true, kept: true });
	const held = buttonReading(root, 'Delete this program');
	await press(held);
	expect(held.getAttribute('aria-disabled')).toBe('true');
	expect(
		document.getElementById(held.getAttribute('aria-describedby') ?? '')?.textContent
	).toContain('uses this program');
	expect(posted).toEqual([]);
});

it('hands focus back to the link that asked when the question is cancelled', async () => {
	const Stub = createRoutesStub([
		{
			id: 'record',
			path: '/admin/programs/:id',
			handle,
			loader: ({ request }) => record(new URL(request.url).searchParams.has('confirm'), null),
			Component: () =>
				createElement(Program as never, {
					loaderData: useLoaderData(),
					actionData: undefined,
					params: { id: PROGRAM_ID },
					matches: []
				})
		}
	]);
	const root = mount(
		createElement(Stub, {
			initialEntries: [`${RECORD}?confirm=archive`],
			hydrationData: { loaderData: { record: record(true, null) } }
		})
	);
	const link = (words: string) =>
		[...root.querySelectorAll('a')].find((a) => a.textContent === words);
	const cancel = link('Cancel');
	if (cancel === undefined) throw new Error('the question drew no Cancel link');

	await act(async () => cancel.click());
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});

	const ask = link('Archive this program');
	expect(ask).toBeDefined();
	expect(document.activeElement).toBe(ask);
});

it.each(['Cancel', 'Delete program'] as const)(
	'does not reopen the program or question on Back after %s',
	async (choice) => {
		let back: () => void;
		const Stub = createRoutesStub([
			{ path: '/previous', Component: () => 'Previous page' },
			{
				path: '/admin/programs',
				Component: () => {
					const navigate = useNavigate();
					back = () => {
						void navigate(-1);
					};
					return 'Programs list';
				}
			},
			{
				id: 'record',
				path: '/admin/programs/:id',
				handle,
				loader: ({ request }) => ({
					...record(false, null),
					confirmDelete: new URL(request.url).searchParams.get('confirm') === 'delete'
				}),
				action: () => redirect('/admin/programs'),
				Component: () => {
					const navigate = useNavigate();
					back = () => {
						void navigate(-1);
					};
					return createElement(Program as never, {
						loaderData: useLoaderData(),
						actionData: undefined,
						params: { id: PROGRAM_ID },
						matches: []
					});
				}
			}
		]);
		const root = mount(
			createElement(Stub, {
				initialEntries: ['/previous', RECORD],
				hydrationData: { loaderData: { record: record(false, null) } }
			})
		);
		const link = (label: string) => {
			const anchor = [...root.querySelectorAll('a')].find((a) => a.textContent === label);
			if (!anchor) throw new Error(`Missing ${label}`);
			return anchor;
		};
		await press(link('Delete this program'));
		if (choice === 'Cancel') {
			await press(link('Cancel'));
			expect(document.activeElement).toBe(link('Delete this program'));
		} else {
			await press(buttonReading(root, 'Delete program'));
			expect(root.textContent).toBe('Programs list');
		}
		await act(async () => back());
		expect(root.textContent).toBe('Previous page');
	}
);

describe('the photo', () => {
	it('puts an upload’s id in the box once it lands', async () => {
		const { root } = screen();
		expect(photoBox(root)).toBe('');
		await pick(root);
		expect(photoBox(root)).toBe(STORED);
	});

	it('empties the box on Remove', async () => {
		const { root } = screen({ imageId: PLACED });
		expect(photoBox(root)).toBe(PLACED);
		await press(buttonReading(root, 'Remove'));
		expect(photoBox(root)).toBe('');
	});

	it('posts the landed photo with Save changes, with nothing else changed', async () => {
		const { root, posted, photos } = screen({ imageId: PLACED });
		const save = buttonReading(root, 'Save changes');
		expect(save.getAttribute('aria-disabled')).toBe('true');
		await pick(root);
		expect(save.getAttribute('aria-disabled')).toBeNull();
		await press(save);
		expect(posted).toEqual(['program-edit']);
		expect(photos).toEqual([STORED]);
	});

	it('holds Save changes while an upload is unanswered, and a press posts nothing', async () => {
		const { root, posted } = screen({ imageId: PLACED, uploadHeld: true });
		type(root, 'name', 'Winter Shelter 2026');
		const save = buttonReading(root, 'Save changes');
		expect(save.getAttribute('aria-disabled')).toBeNull();

		await pick(root);
		expect(save.getAttribute('aria-disabled')).toBe('true');
		expect(save.getAttribute('aria-busy')).toBe('true');

		// the box still holds the photo the upload is replacing.
		await press(save);
		expect(posted).toEqual([]);
	});

	it('holds Save changes while a photo is still being cut, before its upload starts', async () => {
		const { root, posted } = screen({ imageId: PLACED });
		type(root, 'name', 'Winter Shelter 2026');
		const save = buttonReading(root, 'Save changes');

		await crop(root);
		expect(save.getAttribute('aria-disabled')).toBe('true');

		await press(save);
		expect(posted).toEqual([]);
	});
});

describe('a press whose request never reaches the server', () => {
	it('leaves the save’s boxes holding what was typed, says so, and offers the save again', async () => {
		const { root, posted } = screen();
		type(root, 'name', 'Winter Shelter 2026');
		const save = buttonReading(root, 'Save changes');

		offline = true;
		await press(save);

		expect(posted).toEqual([]);
		expect(root.querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe(
			'Winter Shelter 2026'
		);
		expect(root.querySelector('[role="alert"]')?.textContent).toContain('Not confirmed');
		expect(root.querySelector('[role="alert"]')?.textContent).toContain(NOT_SENT);
		expect(save.textContent).toBe('Save changes');
		expect(save.getAttribute('aria-disabled')).toBeNull();
	});

	it('says so at the photo’s press, and keeps the photo the box held', async () => {
		const { root } = screen({ imageId: PLACED });

		offline = true;
		await pick(root);

		expect(photoBox(root)).toBe(PLACED);
		const said = [...root.querySelectorAll('[role="status"]')].map((one) => one.textContent);
		expect(said).toContain(NOT_SENT);
	});
});

describe('what landed here', () => {
	it.each([
		['created', 'Program created'],
		['details', 'Program updated'],
		['archived', 'Program archived']
	] as const)('says so in a toast where the marker is %s', async (landed, words) => {
		screen({ landed, archived: landed === 'archived' });
		expect(await toasts()).toEqual([words]);
	});

	it('puts focus on the title after an archive, which took its press off the page', async () => {
		const { root } = screen({ confirmArchive: true, archives: true });
		const yes = buttonReading(root, 'Archive program');
		yes.focus();

		await press(yes);

		expect(document.querySelector('dialog')).toBeNull();
		expect(document.activeElement).toBe(root.querySelector('h1'));
		expect(await toasts()).toEqual(['Program archived']);
	});

	it('says nothing on a visit no press led to', async () => {
		screen();
		expect(await toasts()).toEqual([]);
	});
});
