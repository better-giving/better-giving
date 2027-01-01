import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, useActionData, useLoaderData } from 'react-router';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { toasts, withToasts } from '$lib/admin/toasts.testing';
import { SUGGESTED_AMOUNTS_HELD } from '$lib/forms/amounts';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import { RESET_FORM_ID } from '$lib/page/publish-form';
import { VIDEO_FORMS } from '$lib/page/videos';
import DonationPageEditPage, { clientAction, meta } from './_app.admin.donation-page';

// the Home page's edit page as the route mounts it: its section cards under the presses that open
// and copy the live page, each Save held until its card changes, and Reset to default
// while there is something to reset. the loader and the server's action are stand-ins; what the
// real ones do is ./_app.admin.donation-page.db.spec.ts's.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Drawn = Parameters<typeof DonationPageEditPage>[0]['loaderData'];
type Loaded = Extract<Drawn, { unreadable: false }>;

function fixture(hasEdits = false, suggested = ['25']): Loaded {
	return {
		copyUrl: 'https://give.example.org/',
		version: 1,
		takingGifts: true,
		unreadable: false,
		hasEdits,
		seeds: {
			general: { banner: null, boxes: { banner_image_id: '', share_message: '', heading: '' } },
			about: { boxes: { mission: '', vision: '' } },
			giving: {
				boxes: {
					min_minor: '1',
					max_minor: '10,000',
					suggested_amounts: suggested
				},
				currency: 'USD'
			},
			settings: {
				programs: [],
				retired: null,
				boxes: {
					program_mode: 'none',
					program_id: ''
				}
			},
			videos: { videos: [], count: 0, cap: 6 }
		}
	};
}

let drawn: Loaded;
/** set, a load after the first draw never answers. */
let holdLoads: boolean;
let posted: Record<string, string>[];
let settingsAnswer: unknown;

beforeEach(() => {
	drawn = fixture();
	holdLoads = false;
	posted = [];
	settingsAnswer = undefined;
});

function mount(tree: ReactNode) {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(withToasts(tree)));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
}

function Page() {
	return createElement(DonationPageEditPage as never, {
		loaderData: useLoaderData<Drawn>(),
		actionData: useActionData(),
		params: {},
		matches: []
	});
}

async function screen() {
	const Stub = createRoutesStub([
		{
			path: '/admin/donation-page',
			loader: () => (holdLoads ? new Promise<never>(() => {}) : drawn),
			action: (args) =>
				clientAction({
					...args,
					serverAction: async () => {
						const body = await args.request.formData();
						posted.push(Object.fromEntries([...body].map(([k, v]) => [k, String(v)])));
						if (body.get(WHICH_FORM) === RESET_FORM_ID) {
							drawn = fixture();
							return Response.json({ reset: true });
						}
						if (body.get(WHICH_FORM) === VIDEO_FORMS.move) {
							return Response.json({ saved: VIDEO_FORMS.move, position: 2, count: 2 });
						}
						if (body.get(WHICH_FORM) === 'donation-page-general') {
							drawn = {
								...drawn,
								version: 2,
								seeds: {
									...drawn.seeds,
									general: {
										banner: null,
										boxes: {
											banner_image_id: '',
											share_message: '',
											heading: String(body.get('heading'))
										}
									}
								}
							};
						}
						if (body.get(WHICH_FORM) === 'donation-page-settings' && settingsAnswer !== undefined) {
							return settingsAnswer;
						}
						return Response.json({ saved: body.get(WHICH_FORM) });
					}
				} as never),
			HydrateFallback: () => null,
			Component: Page
		}
	]);
	mount(createElement(Stub, { initialEntries: ['/admin/donation-page'] }));
	await settle();
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

function button(name: string): HTMLButtonElement {
	const found = [...document.querySelectorAll('button')].find(
		(b) => b.textContent?.trim() === name || b.getAttribute('aria-label') === name
	);
	if (found === undefined) throw new Error(`no ${name} button`);
	return found;
}

const held = (press: HTMLElement) => press.getAttribute('aria-disabled') === 'true';
const headings = () =>
	[...document.querySelectorAll('section.adm-edit-card h2, section.adm-card h2')].map(
		(one) => one.textContent
	);

async function type(box: HTMLInputElement, text: string) {
	await act(async () => {
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(box, text);
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

describe('the Home page edit page', () => {
	it('is a form of its cards, About us after Title, with no preview and no Published switch', async () => {
		await screen();

		expect(document.querySelector('iframe')).toBeNull();
		expect(headings()).toEqual(['Title', 'About us', 'Videos', 'Gift amounts']);
		expect(document.querySelector('.adm-banner')).toBeNull();
		const presses = [...document.querySelectorAll('button')].map((one) =>
			one.getAttribute('aria-label')
		);
		expect(presses).toContain('Copy page link');
		const switches = [...document.querySelectorAll('input[role="switch"]')];
		expect(
			switches.map(
				(control) =>
					document.getElementById(control.getAttribute('aria-labelledby') ?? '')?.textContent
			)
		).not.toContain('Published');
	});

	it('stops offering Add at twelve suggested amounts and offers it again after removal, without posting', async () => {
		drawn = fixture(
			false,
			Array.from({ length: 11 }, (_, i) => String(i + 1))
		);
		await screen();
		const amounts = () => document.querySelectorAll('[name^="suggested_amounts["]');
		const offersAdd = () =>
			[...document.querySelectorAll('button')].some(
				(b) => !b.hidden && b.textContent?.trim() === 'Add an amount'
			);
		expect(offersAdd()).toBe(true);
		await act(async () => button('Add an amount').click());
		expect(amounts()).toHaveLength(12);
		expect(offersAdd()).toBe(false);
		await type(amounts()[11] as HTMLInputElement, '12');
		// the amounts are counted in the task after the edit.
		await settle();
		expect(held(button('Add an amount'))).toBe(true);
		expect(document.body.textContent).not.toContain(SUGGESTED_AMOUNTS_HELD);
		await act(async () => button('Remove suggested amount 12').click());
		expect(amounts()).toHaveLength(11);
		expect(offersAdd()).toBe(true);
		expect(posted).toEqual([]);
	});

	// this screen is the one place on the staff surface that opens the live home page: the shell
	// carries no way to it.
	it('offers one link to the live page', async () => {
		await screen();

		const links = [...document.querySelectorAll('a[target="_blank"]')].map((one) => [
			one.textContent?.trim(),
			one.getAttribute('href'),
			one.getAttribute('target')
		]);
		expect(links).toEqual([['View page', '/', '_blank']]);
	});

	it('is titled Home page, heading and tab alike', async () => {
		await screen();

		expect(document.querySelector('h1')?.textContent).toBe('Home page');
		const matches = [
			{ id: 'routes/_app', loaderData: { orgName: 'Riverbank Trust' } }
		] as unknown as Parameters<typeof meta>[0]['matches'];
		expect(meta({ matches } as Parameters<typeof meta>[0])).toEqual([
			{ title: 'Home page - Riverbank Trust' }
		]);
	});

	it('offers Reset to default only while the page holds edits', async () => {
		drawn = fixture(true);
		await screen();

		expect(button('Reset to default')).toBeTruthy();
	});

	/** presses Reset to default inside `within`, the card or its question. */
	const pressReset = async (within: Element | null | undefined) => {
		const reset = [...(within?.querySelectorAll('button') ?? [])].find(
			(one) => one.textContent === 'Reset to default'
		);
		await act(async () => {
			reset?.focus();
			reset?.click();
		});
		await settle();
	};

	it('moves focus to the heading after resetting', async () => {
		drawn = fixture(true);
		await screen();

		await pressReset(document.body);
		await pressReset(document.querySelector('dialog'));

		expect(document.body.textContent).not.toContain('Reset to default');
		expect(document.activeElement).toBe(document.querySelector('h1'));
		expect(await toasts()).toEqual([]);
	});

	it('keeps the reset question open while refreshing the page', async () => {
		drawn = fixture(true);
		await screen();
		await pressReset(document.body);
		holdLoads = true;

		await pressReset(document.querySelector('dialog'));

		expect(posted).toHaveLength(1);
		expect(document.querySelector('dialog')).not.toBeNull();
		expect(await toasts()).toEqual([]);
	});

	it('leaves a video that moved to the Videos card’s own line', async () => {
		const video = (videoId: string, title: string) => ({
			videoId,
			title,
			durationSeconds: 60,
			posterUrl: `/images/${videoId}`
		});
		const videos = [
			video('dQw4w9WgXcQ', 'The pantry crew'),
			video('9bZkp7q19f0', 'How a rent grant works')
		];
		drawn.seeds.videos = { videos, count: 2, cap: 6 } as unknown as Loaded['seeds']['videos'];
		await screen();

		await act(async () => {
			[...document.querySelectorAll('button')]
				.find((one) => one.getAttribute('aria-label')?.endsWith(' down'))
				?.click();
		});
		await settle();

		expect(posted.map((body) => body[WHICH_FORM])).toEqual([VIDEO_FORMS.move]);
		expect(document.body.textContent).toContain('Moved “The pantry crew” down, now 2 of 2.');
		expect(await toasts()).toEqual([]);
	});

	it('keeps Donation box visible when no program exists so a saved donor choice can still be changed', async () => {
		drawn.seeds.settings = {
			...drawn.seeds.settings,
			programs: [],
			retired: null,
			boxes: { program_mode: 'choice', program_id: '' }
		};
		await screen();

		expect(headings()).toContain('Donation box');
	});

	it('forwards a program refusal onto Where a gift goes when a sole program collapses the picker', async () => {
		drawn.seeds.settings = {
			...drawn.seeds.settings,
			programs: [{ value: 'prg_coats', label: 'Winter coats' }],
			boxes: { program_mode: 'none', program_id: '' }
		};
		settingsAnswer = Response.json(
			{
				form: {
					id: 'donation-page-settings',
					result: {
						status: 'error',
						error: { program_id: ['Choose an active program.'] }
					}
				}
			},
			{ status: 400 }
		);
		await screen();

		await act(async () => {
			const select = document.querySelector<HTMLSelectElement>('select[name="program_mode"]');
			if (select === null) throw new Error('no program_mode select');
			select.value = 'pinned';
			select.dispatchEvent(new Event('change', { bubbles: true }));
		});
		await act(async () => button('Save changes').click());
		await settle();

		expect(document.querySelector('select[name="program_id"]')).toBeNull();
		expect(document.body.textContent).toContain('Choose an active program.');
		const modeTrigger = document.querySelector<HTMLElement>('[role="combobox"]');
		expect(modeTrigger?.getAttribute('aria-invalid')).toBe('true');
	});

	it.each([1, 2])('sends gifts to the selected program with %i available', async (count) => {
		drawn.seeds.settings = {
			...drawn.seeds.settings,
			programs: [
				{ value: 'prg_coats', label: 'Winter coats' },
				{ value: 'prg_meals', label: 'Hot meals' }
			].slice(-count)
		};
		await screen();
		const pick = (name: string, value: string) =>
			act(async () => {
				const select = document.querySelector<HTMLSelectElement>(`select[name="${name}"]`);
				if (select === null) throw new Error(`no ${name} select`);
				select.value = value;
				select.dispatchEvent(new Event('change', { bubbles: true }));
			});

		await pick('program_mode', 'pinned');
		if (count === 2) await pick('program_id', 'prg_meals');
		else expect(document.querySelector('select[name=program_id]')).toBeNull();
		await act(async () => button('Save changes').click());
		await settle();

		expect(posted).toEqual([
			{
				[WHICH_FORM]: 'donation-page-settings',
				[RECORD_VERSION]: '1',
				program_mode: 'pinned',
				program_id: 'prg_meals'
			}
		]);
	});

	it('posts only its edited card, then clears the confirmation without moving focus', async () => {
		await screen();
		const title = document.querySelector<HTMLInputElement>(
			'input[name="heading"]'
		) as HTMLInputElement;
		title.focus();
		await type(title, 'Give to Elm Street');
		expect(held(button('Save changes'))).toBe(false);
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		onTestFinished(() => {
			vi.useRealTimers();
		});
		await act(async () => button('Save changes').click());
		await act(async () => {
			await vi.advanceTimersByTimeAsync(0);
		});

		expect(posted).toEqual([
			{
				[WHICH_FORM]: 'donation-page-general',
				[RECORD_VERSION]: '1',
				heading: 'Give to Elm Street',
				banner_image_id: '',
				share_message: ''
			}
		]);
		expect(button('Saved').form).toBe(title.form);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(2000);
		});
		expect(document.querySelector('.ds-toast:not([hidden])')).toBeNull();
		expect(title.form?.querySelector('footer')).toBeNull();
		expect(document.activeElement).toBe(title);
		await type(title, 'Next edit');
		await type(title, 'Give to Elm Street');
		expect(title.form?.querySelector('footer')).toBeNull();
	});
});
