import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, useActionData, useLoaderData } from 'react-router';
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { toasts, withToasts } from '$lib/admin/toasts.testing';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import type { BannerState } from '$lib/page/edit-forms';
import { PUBLISH_FORM_ID, RESET_FORM_ID, UNDO_FORM_ID } from '$lib/page/publish-form';
import { VIDEO_FORMS } from '$lib/page/videos';
import DonationPageEditPage, { clientAction, meta } from './_app.admin.donation-page';

// the Home page's edit page as the route mounts it: its section cards under the presses that open
// and copy the live page, each Save held until its card changes, no Unpublish, and Reset to default
// while there is something to reset. the loader and the server's action are stand-ins; what the
// real ones do is ./_app.admin.donation-page.db.spec.ts's.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Drawn = Parameters<typeof DonationPageEditPage>[0]['loaderData'];
type Loaded = Extract<Drawn, { unreadable: false }>;

function fixture(state: BannerState = 'public', hasEdits = false): Loaded {
	return {
		copyUrl: 'https://give.example.org/',
		version: 1,
		takingGifts: true,
		banner: {
			state,
			address: '/',
			preview: '/preview/d1',
			unpublishable: false,
			endable: false,
			deletable: false,
			undoable: false
		},
		unreadable: false,
		hasEdits,
		seeds: {
			general: { boxes: { heading: '' } },
			about: { boxes: { mission: '', vision: '', banner_image_id: '' }, banner: null },
			giving: {
				boxes: {
					program_mode: 'none',
					program_id: '',
					min_minor: '1',
					max_minor: '10,000',
					suggested_amounts: ['25']
				},
				currency: 'USD',
				programs: [],
				retired: null
			},
			settings: {
				boxes: { open_on_monthly: false, dedication_on: false, share_message: '' },
				monthlyOffered: true
			},
			videos: { videos: [], count: 0, cap: 6 }
		}
	};
}

let drawn: Loaded;
/** set, a load after the first draw never answers. */
let holdLoads: boolean;
let posted: Record<string, string>[];

beforeEach(() => {
	drawn = fixture();
	holdLoads = false;
	posted = [];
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
						if (body.get(WHICH_FORM) === PUBLISH_FORM_ID) {
							drawn = fixture('public');
							return Response.json({ published: true });
						}
						if (body.get(WHICH_FORM) === UNDO_FORM_ID) {
							drawn = fixture('changed');
							return Response.json({ undone: true });
						}
						if (body.get(WHICH_FORM) === RESET_FORM_ID) {
							drawn = fixture('public');
							return Response.json({ reset: true });
						}
						if (body.get(WHICH_FORM) === VIDEO_FORMS.move) {
							return Response.json({ saved: VIDEO_FORMS.move, position: 2, count: 2 });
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
	[...document.querySelectorAll('section.adm-card h2')].map((one) => one.textContent);

async function type(box: HTMLInputElement, text: string) {
	await act(async () => {
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(box, text);
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

describe('the Home page edit page', () => {
	it('is a form of its cards, About us after General, with no preview and no Unpublish', async () => {
		await screen();

		expect(document.querySelector('iframe')).toBeNull();
		expect(headings()).toEqual(['General', 'About us', 'Videos', 'Donation settings', 'Settings']);
		// always public, so with nothing waiting the presses stand alone and no banner says it is.
		expect(document.querySelector('.adm-banner')).toBeNull();
		const presses = [...document.querySelectorAll('button')].map((one) => one.textContent?.trim());
		expect(presses).toContain('Copy link');
		expect(presses).not.toContain('Unpublish');
	});

	// this screen is the one place on the staff surface that opens the live home page: the shell
	// carries no way to it.
	//
	// the page is made live and has no Unpublish or End (`editBanner` in
	// $lib/server/pages/section-seeds.ts reads those off campaigns only), so public and changed are
	// the only states this loader reaches; no other state is drawn here.
	it.each([
		['public', 'public', false],
		['waiting on saved changes', 'changed', true]
	])('offers one link to the live page while it is %s', async (_, state, hasEdits) => {
		drawn = fixture(state as BannerState, hasEdits);
		await screen();

		const links = [...document.querySelectorAll('a[target="_blank"]')].map((one) => [
			one.textContent?.trim(),
			one.getAttribute('href'),
			one.getAttribute('target')
		]);
		expect(links).toEqual([['Open Home page', '/', '_blank']]);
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
		drawn = fixture('changed', true);
		await screen();

		expect(headings()).toContain('Reset to default');
		expect(button('Publish changes')).toBeDefined();
	});

	it('tells a publish in a toast and moves focus to the heading, its press being gone', async () => {
		drawn = fixture('changed', true);
		await screen();

		button('Publish changes').focus();
		await act(async () => {
			button('Publish changes').click();
		});
		await settle();

		expect(document.querySelector('.adm-banner')).toBeNull();
		expect(document.activeElement).toBe(document.querySelector('h1'));
		expect(await toasts()).toEqual(['Home page is live']);
	});

	it('tells a restored version in a toast', async () => {
		drawn = fixture('public');
		drawn.banner = { ...drawn.banner, undoable: true };
		await screen();

		await act(async () => button('Restore previous version').click());
		await settle();

		expect(posted.map((body) => body[WHICH_FORM])).toEqual([UNDO_FORM_ID]);
		expect(await toasts()).toEqual(['Previous version is live']);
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

	it('tells a reset in a toast and moves focus to the heading, its card being gone', async () => {
		drawn = fixture('public', true);
		await screen();

		await pressReset(document.body);
		await pressReset(document.querySelector('dialog'));

		expect(headings()).not.toContain('Reset to default');
		expect(document.activeElement).toBe(document.querySelector('h1'));
		expect(await toasts()).toEqual(['Home page reset']);
	});

	it('says a reset only once its question is down', async () => {
		drawn = fixture('public', true);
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

	it('holds each Save until its card changes, posts the card that changed, and says so in a toast', async () => {
		await screen();
		for (const name of ['general', 'about us', 'donation settings', 'settings']) {
			expect(held(button(`Save ${name}`))).toBe(true);
		}

		const title = document.querySelector<HTMLInputElement>('input[name="heading"]');
		await type(title as HTMLInputElement, 'Give to Elm Street');
		expect(held(button('Save general'))).toBe(false);
		expect(held(button('Save donation settings'))).toBe(true);

		await act(async () => {
			button('Save general').click();
		});
		await settle();

		expect(posted).toEqual([
			{
				[WHICH_FORM]: 'donation-page-general',
				[RECORD_VERSION]: '1',
				heading: 'Give to Elm Street'
			}
		]);
		expect(await toasts()).toEqual(['Home page saved']);
	});
});
