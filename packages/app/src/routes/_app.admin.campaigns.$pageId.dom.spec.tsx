import type { Resized } from '@better-giving/operator/images/resize';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, redirect, useActionData, useLoaderData } from 'react-router';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { qrPng, qrShape } from '$lib/admin/assets/qr-png';
import { pickColour } from '$lib/admin/colour-picker.testing';
import { BENEFIT_LIMITS } from '$lib/admin/forms/benefit-fields';
import { toasts, withToasts } from '$lib/admin/toasts.testing';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import type { PageState } from '$lib/page/keys';
import CampaignEditPage, { clientAction, handle } from './_app.admin.campaigns.$pageId';

// happy-dom decodes no image, so the resize is the boundary stood in for: every pick resizes at once,
// unless a case holds it, when the pick waits in `heldResize` until the case lets it go.
const RESIZED: Resized = {
	ok: true,
	blob: new Blob(['webp'], { type: 'image/webp' }),
	width: 1600,
	height: 400
};
let holdResize = false;
let heldResize: ((result: Resized) => void) | null = null;
vi.mock('@better-giving/operator/images/resize', async (actual) => ({
	...(await actual<typeof import('@better-giving/operator/images/resize')>()),
	resizeImage: (): Promise<Resized> =>
		holdResize
			? new Promise<Resized>((resolve) => {
					heldResize = resolve;
				})
			: Promise.resolve(RESIZED)
}));

// happy-dom draws no canvas, which the PNG is made on.
vi.mock('$lib/admin/assets/qr-png', async (actual) => ({
	...(await actual<typeof import('$lib/admin/assets/qr-png')>()),
	qrPng: vi.fn(async () => 'data:image/png;base64,made')
}));

// a campaign's edit page as the route mounts it: a plain form of section cards under the Published
// switch and the campaign's link or preview; each card's Save offered on a change, Story's held until its upload
// lands; the five-amount cap and the label counter; and what the switch posts, shows and says when
// refused. the loader and the server's action are stand-ins, one drawing the fixture below and the
// other recording each body and answering what the case scripts; what the real ones do is
// ./_app.admin.campaigns.$pageId.db.spec.ts's. every press goes through the route's own
// `clientAction`, as it does in a browser.
//
// it is not the browser spec AGENTS.md bans over a dashboard screen: nothing here reads a computed
// style.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PAGE = '/admin/campaigns/p1';

type Drawn = Parameters<typeof CampaignEditPage>[0]['loaderData'];
type Loaded = Extract<Drawn, { unreadable: false }>;

const BLANK_STORY = { type: 'doc' as const, content: [{ type: 'paragraph' as const }] };

function fixture(state: PageState = 'never_published'): Loaded {
	return {
		name: 'Winter coat drive',
		host: 'give.example.org/',
		version: 1,
		status: {
			state,
			ended: state === 'ended',
			published: state === 'live' || state === 'ended',
			address: '/winter-coat-drive',
			preview: '/preview/p1',
			endable: state === 'live' || state === 'unpublished',
			deletable: state === 'never_published'
		},
		deployer: true,
		unreadable: false,
		link:
			state === 'live' || state === 'ended'
				? {
						address: 'https://give.example.org/winter-coat-drive',
						fileId: 'winter-coat-drive',
						logo: null
					}
				: null,
		seeds: {
			general: { boxes: { name: 'Winter coat drive', slug: 'winter-coat-drive' } },
			media: { boxes: { hero_image_id: '', share_message: '' }, hero: null, story: BLANK_STORY },
			videos: { videos: [], count: 0, cap: 6 },
			goal: { boxes: { goal_mode: 'none', goal_amount: '' }, currency: 'USD' },
			giving: {
				boxes: { min_minor: '1', max_minor: '10,000', amount: ['25'], amount_label: [''] },
				currency: 'USD'
			},
			settings: {
				boxes: {
					program_mode: 'none',
					program_id: ''
				},
				programs: [],
				retired: null,
				giving: {
					offered: [
						{ method: 'card', frequencies: ['one_time', 'monthly'] },
						{ method: 'crypto', frequencies: ['one_time'] }
					],
					wallets: [],
					own: null
				},
				hasBenefit: false
			},
			benefit: { boxes: { benefit_description: '', benefit_value_minor: '' }, currency: 'USD' },
			end: { boxes: { end_date: '' } }
		}
	};
}

let drawn: Drawn;
let posted: Record<string, string>[];
/**
 * what the action answers each post, in turn, and the page it leaves for the loader to draw: a body,
 * a redirect to the list, or nothing ever.
 */
let answers: ({ body: unknown; status?: number; drawn?: Loaded } | 'to the list' | 'hang')[];
/** whether every load is left unsettled, as while the page an answer leads to is still loading. */
let holdLoads: boolean;
/** the upload the images route holds open until a case answers it. */
let upload: { resolve: (answer: Response) => void } | null;

beforeEach(() => {
	drawn = fixture();
	posted = [];
	answers = [];
	holdLoads = false;
	upload = null;
	holdResize = false;
	heldResize = null;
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
	return createElement(CampaignEditPage as never, {
		loaderData: useLoaderData<Drawn>(),
		actionData: useActionData(),
		params: { pageId: 'p1' },
		matches: []
	});
}

async function screen() {
	const Stub = createRoutesStub([
		{
			path: '/admin/campaigns/:pageId',
			handle,
			loader: () => (holdLoads ? never() : drawn),
			action: (args) =>
				clientAction({
					...args,
					serverAction: async () => {
						const body = await args.request.formData();
						posted.push(Object.fromEntries([...body].map(([k, v]) => [k, String(v)])));
						const answer = answers.shift();
						if (answer === undefined) throw new Error('posted to with no answer ready');
						if (answer === 'hang') return never();
						// thrown, as the router hands `clientAction` a redirect the server answered with.
						if (answer === 'to the list') throw redirect('/admin/campaigns');
						if (answer.drawn !== undefined) drawn = answer.drawn;
						return Response.json(answer.body, { status: answer.status ?? 200 });
					}
				} as never),
			HydrateFallback: () => null,
			Component: Page
		},
		{
			path: '/admin/campaigns',
			loader: () => (holdLoads ? never() : null),
			Component: () => createElement('h1', null, 'the list')
		},
		{
			path: '/admin/images',
			action: () =>
				new Promise<Response>((resolve) => {
					upload = { resolve };
				})
		}
	]);
	mount(createElement(Stub, { initialEntries: [PAGE] }));
	await settle();
}

const never = () => new Promise<never>(() => {});

/** a round of the event loop, so the router's promises settle. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

function button(name: string, within: Element | Document = document): HTMLButtonElement {
	const found = [...within.querySelectorAll('button')].find(
		(b) => b.textContent?.trim() === name || b.getAttribute('aria-label') === name
	);
	if (found === undefined) throw new Error(`no ${name} button`);
	return found;
}

/** the card headed `title`. */
function card(title: string): HTMLElement {
	const found = [
		...document.querySelectorAll<HTMLElement>('section.adm-edit-card, section.adm-card')
	].find((one) => one.querySelector('h2')?.textContent === title);
	if (found === undefined) throw new Error(`no card is headed ${title}`);
	return found;
}

const held = (press: HTMLElement) => press.getAttribute('aria-disabled') === 'true';

async function press(target: HTMLElement) {
	await act(async () => {
		target.focus();
		target.click();
	});
	await settle();
}

/** picks `value` in a native select, as a person does. */
async function pick(select: HTMLSelectElement | null, value: string) {
	if (select === null) throw new Error('no such select');
	await act(async () => {
		select.value = value;
		select.dispatchEvent(new Event('change', { bubbles: true }));
	});
}

/** text put in a box the way a keystroke puts it there. */
async function type(box: HTMLInputElement | HTMLTextAreaElement, text: string) {
	const proto = box instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
	await act(async () => {
		Object.getOwnPropertyDescriptor(proto.prototype, 'value')?.set?.call(box, text);
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

function box(within: Element, label: string): HTMLInputElement {
	const found = [...within.querySelectorAll<HTMLInputElement>('input, textarea')].find(
		(one) =>
			one.getAttribute('aria-label') === label ||
			(one.id !== '' &&
				within.querySelector(`label[for="${one.id}"]`)?.textContent?.startsWith(label))
	);
	if (found === undefined) throw new Error(`no box named ${label}`);
	return found;
}

/** the Published switch. */
function published(): HTMLInputElement {
	const found = [...document.querySelectorAll<HTMLInputElement>('input[role="switch"]')].find(
		(one) =>
			document.getElementById(one.getAttribute('aria-labelledby') ?? '')?.textContent ===
			'Published'
	);
	if (found === undefined) throw new Error('no Published switch');
	return found;
}

const tabs = () => [...document.querySelectorAll<HTMLElement>('[role="tab"]')];
const chosen = () =>
	tabs().find((tab) => tab.getAttribute('aria-selected') === 'true')?.textContent;
const panelOf = (tab: HTMLElement) =>
	document.getElementById(tab.getAttribute('aria-controls') ?? '') as HTMLElement;

describe('the edit page as it opens', () => {
	it('is a form of section cards in order', async () => {
		await screen();

		expect(
			[...document.querySelectorAll('section.adm-edit-card h2, section.adm-card h2')].map(
				(one) => one.textContent
			)
		).toEqual([
			'General',
			'Story',
			'Videos',
			'Goal',
			'Gift amounts',
			'Donation box',
			'What the donor gets back',
			'End date'
		]);
	});

	it('groups the cards by task, the Published switch above them all', async () => {
		await screen();

		const tablist = document.querySelector('[role="tablist"]') as HTMLElement;
		expect(tabs().map((tab) => tab.textContent)).toEqual([
			'General',
			'Goal and amounts',
			'Settings'
		]);
		expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual([
			'true',
			'false',
			'false'
		]);
		expect(tabs().map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
		expect(
			published().compareDocumentPosition(tablist) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
		const general = panelOf(tabs()[0] as HTMLElement);
		expect(general.hidden).toBe(false);
		expect(general.contains(card('General'))).toBe(true);
		expect(panelOf(tabs()[2] as HTMLElement).contains(button('Delete campaign'))).toBe(true);
		expect(panelOf(tabs()[2] as HTMLElement).hidden).toBe(true);
	});

	it('moves between tabs with the arrow keys, Home and End', async () => {
		await screen();
		const tablist = document.querySelector('[role="tablist"]') as HTMLElement;
		const key = (name: string) =>
			act(() => {
				tablist.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
			});

		await key('ArrowRight');
		expect(chosen()).toBe('Goal and amounts');
		expect(document.activeElement).toBe(tabs()[1]);
		expect(panelOf(tabs()[1] as HTMLElement).hidden).toBe(false);
		expect(panelOf(tabs()[0] as HTMLElement).hidden).toBe(true);
		await key('ArrowLeft');
		await key('ArrowLeft');
		expect(chosen()).toBe('Settings');
		await key('Home');
		expect(chosen()).toBe('General');
		await key('End');
		expect(chosen()).toBe('Settings');
	});

	it('marks a tab whose card holds unsaved edits, and only that one', async () => {
		await screen();

		await type(box(card('Story'), 'Share message'), 'Join me');

		expect(tabs().map((tab) => tab.querySelector('.adm-tabs__dot') !== null)).toEqual([
			true,
			false,
			false
		]);
		expect(chosen()).toBe('General, unsaved changes');
	});

	it('has no save footer before a change', async () => {
		await screen();
		for (const title of [
			'General',
			'Story',
			'Goal',
			'Gift amounts',
			'Donation box',
			'What the donor gets back',
			'End date'
		]) {
			expect(card(title).querySelector('footer')).toBeNull();
		}
	});

	it('keeps a tab marked until the last edited card in it is discarded', async () => {
		await screen();
		await type(box(card('General'), 'Name'), 'Elm Street');
		await type(box(card('Story'), 'Share message'), 'Warm meals');
		await press(button('Discard', card('General')));
		expect(chosen()).toBe('General, unsaved changes');
		await press(button('Discard', card('Story')));
		expect(chosen()).toBe('General');
	});
});

describe('Campaign link', () => {
	const ADDRESS = 'https://give.example.org/winter-coat-drive';
	const dialog = () => {
		const found = document.querySelector('dialog');
		if (found === null) throw new Error('no dialog is open');
		return found;
	};

	it('opens the campaign’s address, to copy and to open, and that address’s QR code', async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		const prior = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
		onTestFinished(() => {
			if (prior === undefined) Reflect.deleteProperty(navigator, 'clipboard');
			else Object.defineProperty(navigator, 'clipboard', prior);
		});
		drawn = fixture('live');
		await screen();

		await press(button('Campaign link'));

		expect(dialog().querySelector('pre')?.textContent).toBe(ADDRESS);
		expect(dialog().querySelector('a[target="_blank"]')?.getAttribute('href')).toBe(ADDRESS);
		expect(dialog().querySelector('.adm-qr__plate path')?.getAttribute('d')).toBe(
			qrShape(ADDRESS).path
		);
		await press(button('Copy link', dialog()));
		expect(writeText).toHaveBeenCalledWith(ADDRESS);
		expect(button('Link copied', dialog())).toBeDefined();

		await press(button('Close', dialog()));
		expect(document.querySelector('dialog')).toBeNull();
	});

	it('saves the QR code as it was designed, under the campaign’s name', async () => {
		const saved: string[] = [];
		// happy-dom loads no image and calls every one complete, which reads as a logo that failed.
		vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false);
		vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
			this: HTMLAnchorElement
		) {
			saved.push(this.download);
		});
		drawn = {
			...fixture('live'),
			link: { address: ADDRESS, fileId: 'winter-coat-drive-2026', logo: '/image/logo' }
		};
		await screen();
		await press(button('Campaign link'));
		await pickColour(dialog(), '#aa3300');

		vi.mocked(qrPng).mockClear();
		await press(button('Download QR code', dialog()));

		expect(vi.mocked(qrPng).mock.lastCall).toEqual([qrShape(ADDRESS), '#aa3300', '/image/logo']);
		expect(saved).toEqual(['qr-code-winter-coat-drive-2026.png']);
	});

	it('closes when the campaign does, and stays closed when it is published again', async () => {
		drawn = fixture('live');
		await screen();
		await press(button('Campaign link'));
		const close = button('Close', dialog());
		close.focus();
		expect(document.activeElement).toBe(close);

		answers.push({ body: { published: false }, drawn: { ...fixture('unpublished'), version: 2 } });
		// click without moving focus off the dialog, so only `fallbackFocus` lands focus on the switch.
		await act(async () => {
			published().click();
		});
		await settle();
		expect(document.querySelector('dialog')).toBeNull();
		expect(document.activeElement).toBe(published());

		answers.push({ body: { published: true }, drawn: { ...fixture('live'), version: 3 } });
		await press(published());
		expect(document.querySelector('dialog')).toBeNull();
	});

	it('folds Published and Campaign link into one dialog behind a single narrow-screen trigger', async () => {
		vi.stubGlobal('matchMedia', (query: string) => ({
			matches: query === '(width < 40rem)',
			media: query,
			addEventListener: () => {},
			removeEventListener: () => {}
		}));

		drawn = fixture('live');
		await screen();

		expect(document.querySelector('[role="switch"]')).toBeNull();
		const trigger = button('Publish and link');
		expect(trigger.textContent).toBe('');
		expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
		const tip = document.getElementById(trigger.getAttribute('data-ds-tip') ?? '');
		expect(tip?.textContent).toBe('Publish and link');

		await press(trigger);
		const firstDialog = dialog();
		expect(firstDialog.querySelector('h2')?.textContent).toBe('Publish and link');
		expect(published().checked).toBe(true);
		expect(firstDialog.contains(published())).toBe(true);
		expect(firstDialog.querySelector('pre')?.textContent).toBe(ADDRESS);
		expect(button('Download QR code', firstDialog)).toBeDefined();

		answers.push({ body: { published: false }, drawn: { ...fixture('unpublished'), version: 2 } });
		await press(published());
		expect(dialog()).toBe(firstDialog);
		expect(document.activeElement).toBe(published());
		expect(published().checked).toBe(false);
		expect(firstDialog.querySelector('pre')).toBeNull();
		expect(firstDialog.textContent).toContain('Publish to get a link and QR code.');
		expect(
			[...firstDialog.querySelectorAll('button')].find((b) => b.textContent === 'Download QR code')
		).toBeUndefined();
		const previewLink = firstDialog.querySelector<HTMLAnchorElement>('a[target="_blank"]');
		expect(previewLink?.getAttribute('href')).toBe('/preview/p1');
		expect(previewLink?.getAttribute('aria-label')).toBe('Preview page, opens in a new tab');

		const refusalText = 'Page changed. Reload and try again.';
		answers.push({
			status: 409,
			body: {
				form: { id: 'page-published', result: { status: 'error', error: { '': [refusalText] } } }
			}
		});
		await press(published());
		const described = (published().getAttribute('aria-describedby') ?? '')
			.split(' ')
			.map((refId) => document.getElementById(refId))
			.filter((el): el is HTMLElement => el !== null);
		expect(described.some((el) => firstDialog.contains(el) && el.textContent === refusalText)).toBe(
			true
		);

		answers.push({ body: { published: true }, drawn: { ...fixture('live'), version: 3 } });
		await press(published());
		expect(dialog()).toBe(firstDialog);
		expect(published().checked).toBe(true);
		expect(firstDialog.querySelector('pre')?.textContent).toBe(ADDRESS);
		expect(button('Download QR code', firstDialog)).toBeDefined();

		await press(button('Close', firstDialog));
		expect(document.querySelector('dialog')).toBeNull();
		expect(document.activeElement).toBe(trigger);
	});

	it('opens the narrow dialog directly for an unpublished campaign and closes cleanly when widened past 40rem', async () => {
		let matchesNarrow = true;
		const listeners = new Set<() => void>();
		vi.stubGlobal('matchMedia', (query: string) => ({
			get matches() {
				return query === '(width < 40rem)' && matchesNarrow;
			},
			media: query,
			addEventListener: (_event: string, listener: () => void) => {
				if (query === '(width < 40rem)') listeners.add(listener);
			},
			removeEventListener: (_event: string, listener: () => void) => {
				listeners.delete(listener);
			}
		}));

		drawn = fixture('never_published');
		await screen();
		await press(button('Publish and link'));
		expect(published().checked).toBe(false);
		expect(dialog().textContent).toContain('Publish to get a link and QR code.');
		expect(
			[...dialog().querySelectorAll('button')].find((b) => b.textContent === 'Download QR code')
		).toBeUndefined();

		await act(async () => {
			matchesNarrow = false;
			for (const listener of listeners) listener();
		});
		await settle();
		expect(document.querySelector('dialog')).toBeNull();
		expect(document.activeElement).toBe(published());
	});

	it('omits the publish hint in the narrow dialog when an ended published campaign has no public link', async () => {
		vi.stubGlobal('matchMedia', (query: string) => ({
			matches: query === '(width < 40rem)',
			media: query,
			addEventListener: () => {},
			removeEventListener: () => {}
		}));

		drawn = { ...fixture('ended'), link: null };
		await screen();
		await press(button('Publish and link'));
		expect(published().checked).toBe(true);
		expect(dialog().textContent).not.toContain('Publish to get a link and QR code.');
		expect(
			dialog().querySelector<HTMLAnchorElement>('a[target="_blank"]')?.getAttribute('href')
		).toBe('/preview/p1');
	});
});

describe('End campaign and Delete campaign', () => {
	const dialog = () => {
		const found = document.querySelector('dialog');
		if (found === null) throw new Error('nothing was asked');
		return found;
	};

	it('asks before ending, posts End against the version drawn, and leaves focus on the heading', async () => {
		drawn = fixture('live');
		await screen();
		expect(document.body.textContent).not.toContain('Delete campaign');

		await press(button('End campaign'));
		expect(dialog().querySelector('h2')?.textContent).toBe('End Winter coat drive?');
		expect(dialog().textContent).toContain('/winter-coat-drive will say the campaign has ended');
		expect(posted).toEqual([]);

		answers.push({ body: { finished: 'page-end' }, drawn: { ...fixture('ended'), version: 2 } });
		await press(button('End campaign', dialog()));

		expect(posted).toEqual([
			{
				[WHICH_FORM]: 'page-end',
				[RECORD_VERSION]: '1',
				time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone
			}
		]);
		expect(document.querySelector('dialog')).toBeNull();
		expect(document.body.textContent).not.toContain('End campaign');
		expect(document.activeElement).toBe(document.querySelector('h1'));
		expect(document.querySelector('header')?.textContent).toContain('Ended');
	});

	it('keeps the page closed when ending an unpublished campaign', async () => {
		drawn = fixture('unpublished');
		await screen();
		expect(document.body.textContent).not.toContain('Its page shows it has ended');

		await press(button('End campaign'));

		expect(dialog().querySelector('.adm-prose')?.textContent).toBe(
			'Its page stays closed. Recurring gifts started on it keep charging until they’re stopped.'
		);
	});

	it('asks before deleting a campaign never published, then posts Delete', async () => {
		await screen();
		expect(document.body.textContent).not.toContain('End campaign');

		await press(button('Delete campaign'));
		expect(dialog().querySelector('h2')?.textContent).toBe('Delete Winter coat drive?');
		expect(posted).toEqual([]);

		answers.push('to the list');
		await press(button('Delete campaign', dialog()));

		expect(posted).toEqual([{ [WHICH_FORM]: 'page-delete', [RECORD_VERSION]: '1' }]);
		expect(document.querySelector('h1')?.textContent).toBe('the list');
	});

	it.each([
		['End campaign', 'while its post is unanswered', 'live', 'hang'],
		['End campaign', 'while its answer loads', 'live', { body: { finished: 'page-end' } }],
		['Delete campaign', 'while its post is unanswered', 'never_published', 'hang'],
		['Delete campaign', 'while the list it leads to loads', 'never_published', 'to the list']
	] as const)('holds %s %s, so a second press posts nothing', async (name, _, state, answer) => {
		drawn = fixture(state);
		await screen();
		await press(button(name));
		answers.push(answer);
		holdLoads = true;

		await press(button(name, dialog()));
		await press(button(name, dialog()));

		expect(posted).toHaveLength(1);
		expect(held(button(name, dialog()))).toBe(true);
		expect(await toasts()).toEqual([]);
	});

	it('offers Delete beside the notice where the page can’t be read', async () => {
		const { seeds: _, ...named } = fixture();
		drawn = { ...named, unreadable: true };
		await screen();

		expect(document.querySelector('[role="tablist"]')).toBeNull();
		expect(document.body.textContent).toContain('can’t be read');
		await press(button('Delete campaign'));

		expect(dialog().querySelector('h2')?.textContent).toBe('Delete Winter coat drive?');
	});

	it('posts nothing on Cancel, and says a refusal in the question', async () => {
		await screen();
		await press(button('Delete campaign'));
		await press(button('Cancel', dialog()));
		expect(document.querySelector('dialog')).toBeNull();
		expect(posted).toEqual([]);

		await press(button('Delete campaign'));
		const text = 'Nothing was deleted: this campaign has been published.';
		answers.push({
			body: { form: { id: 'page-delete', result: { status: 'error', error: { '': [text] } } } },
			status: 409
		});
		await press(button('Delete campaign', dialog()));

		expect(dialog().textContent).toContain(text);
	});

	it('says no refusal from an earlier press when the question is asked again', async () => {
		drawn = fixture('live');
		await screen();
		const text = 'Ending this campaign failed and nothing was changed.';
		const refused = {
			body: { form: { id: 'page-end', result: { status: 'error', error: { '': [text] } } } },
			status: 500
		};
		answers.push(refused, refused);
		await press(button('End campaign'));
		await press(button('End campaign', dialog()));
		await press(button('Cancel', dialog()));

		await press(button('End campaign'));
		expect(dialog().textContent).not.toContain(text);

		await press(button('End campaign', dialog()));
		expect(dialog().textContent).toContain(text);
	});
});

describe('a section’s Save', () => {
	it('offers a footer on the changed card only and restores its fields and focus on Discard', async () => {
		await screen();
		await type(box(card('General'), 'Name'), 'Warm hands winter');
		expect(held(button('Save changes', card('General')))).toBe(false);
		expect(card('Donation box').querySelector('footer')).toBeNull();
		await press(button('Discard', card('General')));
		const name = box(card('General'), 'Name');
		expect(name.value).toBe('Winter coat drive');
		expect(document.activeElement).toBe(name);
		expect(posted).toEqual([]);
		expect(card('General').querySelector('footer')).toBeNull();
	});

	it('keeps both buttons closed during a save without losing focus', async () => {
		await screen();
		await type(box(card('General'), 'Name'), 'Winter mittens');
		answers.push('hang');
		await press(button('Save changes'));
		expect(held(button('Discard'))).toBe(true);
		const saving = button('Saving…');
		expect(document.activeElement).toBe(saving);
		expect(held(saving)).toBe(true);
		expect(saving.getAttribute('aria-busy')).toBe('true');
		await press(saving);
		expect(posted).toHaveLength(1);
	});

	it('keeps the edit for a retry and shows a conflict in that footer', async () => {
		await screen();
		const name = box(card('General'), 'Name');
		await type(name, 'New coats');
		const refuse = (text: string, status: number) =>
			answers.push({
				status,
				body: {
					form: { id: 'campaign-general', result: { status: 'error', error: { '': [text] } } }
				}
			});
		refuse('Saving failed and nothing was changed. Try again.', 500);
		await press(button('Save changes'));
		expect(name.value).toBe('New coats');
		expect(
			document.getElementById(button('Try again').getAttribute('aria-describedby') ?? '')
				?.textContent
		).toContain('Not saved. Try again.');
		const conflict = 'Page changed. Copy your edits before reloading.';
		refuse(conflict, 409);
		await press(button('Try again'));
		expect(posted[1]?.name).toBe('New coats');
		expect(card('General').querySelector('footer')?.textContent).toContain(conflict);
	});

	it('disappears again once the card is put back as it was', async () => {
		await screen();
		const name = box(card('General'), 'Name');

		await type(name, 'Warm hands winter');
		await type(name, 'Winter coat drive');

		expect(card('General').querySelector('footer')).toBeNull();
	});

	it('posts its own card, against the version drawn, without clearing another card’s edits', async () => {
		await screen();
		await type(box(card('General'), 'Name'), 'Winter mittens');
		await type(box(card('Story'), 'Share message'), 'I gave to keep a child warm.');
		const saved = fixture();
		answers.push({
			body: { saved: 'campaign-media' },
			drawn: {
				...saved,
				version: 2,
				seeds: {
					...saved.seeds,
					media: {
						...saved.seeds.media,
						boxes: { ...saved.seeds.media.boxes, share_message: 'I gave to keep a child warm.' }
					}
				}
			}
		});

		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		onTestFinished(() => {
			vi.useRealTimers();
		});
		const save = button('Save changes', card('Story'));
		await act(async () => {
			save.focus();
			save.click();
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(0);
		});

		expect(posted).toHaveLength(1);
		expect(posted[0]).toMatchObject({
			[WHICH_FORM]: 'campaign-media',
			[RECORD_VERSION]: '1',
			share_message: 'I gave to keep a child warm.'
		});
		expect(box(card('General'), 'Name').value).toBe('Winter mittens');
		expect(held(button('Save changes', card('General')))).toBe(false);
		expect(document.activeElement).toBe(button('Saved', card('Story')));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(2000);
		});
		expect(document.querySelector('.ds-toast:not([hidden])')).toBeNull();
		expect(document.activeElement).toBe(button('Saved', card('Story')));
		await act(async () => box(card('General'), 'Name').focus());
		expect(card('Story').querySelector('footer')).toBeNull();
	});

	it.each(['none', 'choice'] as const)(
		'keeps the %s setting when saving a campaign with no available programs',
		async (mode) => {
			const page = fixture();
			drawn = {
				...page,
				seeds: {
					...page.seeds,
					settings: {
						...page.seeds.settings,
						boxes: { program_mode: mode, program_id: '' },
						hasBenefit: true,
						giving: {
							...page.seeds.settings.giving,
							offered: [
								...page.seeds.settings.giving.offered,
								{ method: 'ach', frequencies: ['one_time'] }
							]
						}
					},
					benefit: {
						...page.seeds.benefit,
						boxes: { benefit_description: 'A ticket', benefit_value_minor: '40' }
					}
				}
			};
			await screen();
			const boxCard = card('Donation box');
			// one-time by card and bank account is all this benefit leaves of what the site offers.
			const ways = [...boxCard.querySelectorAll<HTMLInputElement>('li input')];
			expect(ways.map(({ checked }) => checked)).toEqual([true, false, false, true]);
			const programs = boxCard.querySelector<HTMLSelectElement>('select[name="program_mode"]');
			if (mode === 'none') expect(programs).toBeNull();
			else
				expect(Array.from(programs?.options ?? [], (option) => option.value)).toEqual([
					'none',
					'choice'
				]);
			await press(ways[3] as HTMLInputElement);
			answers.push({ body: { saved: 'campaign-settings' } });
			await press(button('Save changes', boxCard));
			expect(posted[0]).toMatchObject({
				[WHICH_FORM]: 'campaign-settings',
				program_mode: mode,
				program_id: ''
			});
		}
	);
	it('saves the campaign’s own ways to give, and Discard brings back the org’s', async () => {
		await screen();
		const donationBox = () => card('Donation box');
		const cardMonthly = () => {
			const found = [...donationBox().querySelectorAll<HTMLInputElement>('li input')].find(
				(one) =>
					(one.getAttribute('aria-labelledby') ?? '')
						.split(' ')
						.map((id) => document.getElementById(id)?.textContent)
						.join(' ') === 'Card Monthly'
			);
			if (found === undefined) throw new Error('no box for Card Monthly');
			return found;
		};
		const onDefault = () =>
			button('Org default', donationBox()).getAttribute('aria-pressed') === 'true';

		await press(cardMonthly());
		await press(button('Discard', donationBox()));
		expect(onDefault()).toBe(true);

		await press(cardMonthly());
		expect(onDefault()).toBe(false);
		answers.push({ body: { saved: 'campaign-settings' } });
		await press(button('Save changes', donationBox()));
		expect(posted[0]).toMatchObject({
			[WHICH_FORM]: 'campaign-settings',
			giving_choice: 'own'
		});
	});
	it('says under the list why its save was refused', async () => {
		const page = fixture();
		const why = 'A campaign with a benefit needs one-time gifts by Card';
		drawn = {
			...page,
			seeds: {
				...page.seeds,
				settings: {
					...page.seeds.settings,
					hasBenefit: true,
					programs: [{ value: 'prg_coats', label: 'Winter coats' }]
				}
			}
		};
		await screen();
		await pick(card('Donation box').querySelector('select[name="program_mode"]'), 'choice');
		answers.push({
			body: {
				form: {
					id: 'campaign-settings',
					result: { status: 'error', error: { ways_to_give: [why] } }
				}
			},
			status: 400
		});
		await press(button('Save changes', card('Donation box')));
		expect(card('Donation box').querySelector('ul')?.getAttribute('aria-describedby')).toBe(
			[...card('Donation box').querySelectorAll('[id]')].find((one) => one.textContent === why)?.id
		);
	});
	it('clears the fair market value with the benefit and posts both fields blank', async () => {
		const page = fixture();
		drawn = {
			...page,
			seeds: {
				...page.seeds,
				benefit: {
					...page.seeds.benefit,
					boxes: { benefit_description: 'A ticket', benefit_value_minor: '40' }
				}
			}
		};
		await screen();
		const benefit = card('What the donor gets back');
		const description = box(benefit, 'Benefit');
		await type(description, '');
		await type(description, 'A new ticket');
		expect(box(benefit, 'Fair market value').value).toBe('');
		await type(description, '');
		answers.push({ body: { saved: 'campaign-benefit' }, drawn: fixture() });
		await press(button('Save changes', benefit));
		expect(posted[0]).toMatchObject({
			[WHICH_FORM]: 'campaign-benefit',
			benefit_description: '',
			benefit_value_minor: ''
		});
	});
	describe('an empty benefit, while the campaign takes no one-time gift that can carry one', () => {
		/** the page over `offered` and the campaign's own choice of it. */
		const over = (giving: Partial<Loaded['seeds']['settings']['giving']>, deployer = true) => {
			const page = fixture();
			const { settings } = page.seeds;
			return {
				...page,
				deployer,
				seeds: {
					...page.seeds,
					settings: { ...settings, giving: { ...settings.giving, ...giving } }
				}
			};
		};
		const cardMonthlyOnly = {
			own: [
				{ method: 'card', frequencies: ['monthly'] },
				{ method: 'crypto', frequencies: ['one_time'] }
			]
		} as const;
		const benefit = () => card('What the donor gets back');
		const outOfReach = () => box(benefit(), 'Benefit').closest('[inert]') !== null;

		it('is out of reach, and its press leads to the box that opens it', async () => {
			drawn = over(cardMonthlyOnly);
			await screen();
			expect(outOfReach()).toBe(true);
			expect(benefit().textContent).toContain('A benefit needs one-time gifts by Card');

			await press(button('Go to Ways to give', benefit()));
			const names = document.activeElement?.getAttribute('aria-labelledby')?.split(' ') ?? [];
			expect(names.map((id) => document.getElementById(id)?.textContent)).toEqual([
				'Card',
				'One-time'
			]);
		});

		it('stays in reach once one is written', async () => {
			const page = over(cardMonthlyOnly);
			drawn = {
				...page,
				seeds: {
					...page.seeds,
					benefit: {
						...page.seeds.benefit,
						boxes: { benefit_description: 'A ticket', benefit_value_minor: '40' }
					}
				}
			};
			await screen();
			expect(outOfReach()).toBe(false);
		});

		/** saves another card with the focus left where it is, which brings the page back as `next`. */
		const saveAnotherCard = async (next: Loaded) => {
			await act(async () =>
				[...card('Donation box').querySelectorAll<HTMLInputElement>('li input')].at(-1)?.click()
			);
			answers.push({ body: { saved: 'campaign-settings' }, drawn: next });
			await act(async () => button('Save changes', card('Donation box')).click());
			await settle();
		};

		it('leaves the benefit open under the focus when a save takes its last such gift', async () => {
			drawn = over({});
			await screen();
			const field = box(benefit(), 'Benefit');
			await act(async () => field.focus());

			await saveAnotherCard(over(cardMonthlyOnly));

			expect(document.activeElement).toBe(field);
			expect(outOfReach()).toBe(false);
		});

		it('keeps a typed benefit in reach through that save, and its Discard leads to the way back', async () => {
			drawn = over({});
			await screen();
			await type(box(benefit(), 'Benefit'), 'two gala tickets');

			await saveAnotherCard(over(cardMonthlyOnly));
			expect(outOfReach()).toBe(false);
			expect(box(benefit(), 'Benefit').value).toBe('two gala tickets');

			await press(button('Discard', benefit()));
			expect(outOfReach()).toBe(true);
			expect(document.activeElement).toBe(button('Go to Ways to give', benefit()));
		});

		it('hands the focus to the benefit when a save unlocks it while the focus is on the pane’s button', async () => {
			drawn = over(cardMonthlyOnly);
			await screen();
			await act(async () => button('Go to Ways to give', benefit()).focus());

			await saveAnotherCard(over({}));

			expect(document.activeElement).toBe(box(benefit(), 'Benefit'));
		});

		it.each([
			['the deployer to Payments', true],
			['a member to whoever set up the site', false]
		])('sends %s where the site offers no such method', async (_, deployer) => {
			drawn = over({ offered: [{ method: 'crypto', frequencies: ['one_time'] }] }, deployer);
			await screen();
			expect(outOfReach()).toBe(true);
			expect([...benefit().querySelectorAll('li')].map((one) => one.textContent)).toEqual([
				'Card',
				'Bank account',
				'PayPal',
				'Venmo'
			]);
			expect(benefit().querySelector('a')?.getAttribute('href')).toBe(
				deployer ? '/admin/payments' : undefined
			);
			expect(benefit().textContent?.includes('Ask whoever set up this site')).toBe(!deployer);
		});
	});
	it('posts what the donor gets back, whose value names its currency', async () => {
		await screen();
		const settings = card('What the donor gets back');
		const benefit = box(settings, 'Benefit');
		expect(settings.querySelector('[name=benefit_value_minor]')?.getAttribute('type')).toBe(
			'hidden'
		);
		await type(benefit, 'two gala tickets');
		const value = box(settings, 'Fair market value');
		expect(value.closest('.adm-affixed')?.textContent).toBe('$');
		expect(
			document.getElementById(benefit.getAttribute('aria-describedby') ?? '')?.textContent
		).toBe(BENEFIT_LIMITS);

		await type(value, '40');

		expect(held(button('Save changes', card('What the donor gets back')))).toBe(false);
		answers.push({ body: { saved: 'campaign-benefit' }, drawn: fixture() });
		await press(button('Save changes', card('What the donor gets back')));

		expect(posted[0]).toMatchObject({
			[WHICH_FORM]: 'campaign-benefit',
			benefit_description: 'two gala tickets',
			benefit_value_minor: '40'
		});
	});
});

it('leaves the focus in the End date calendar, which stands outside its card', async () => {
	await screen();
	await press(card('End date').querySelector('[data-part="trigger"]') as HTMLElement);
	const next = document.querySelector<HTMLElement>(
		'[data-part="view"]:not([hidden]) [data-part="next-trigger"]'
	) as HTMLElement;
	// apart, as a browser has them: the blur is drawn before the focus lands.
	await act(async () => (document.activeElement as HTMLElement).blur());
	await act(async () => next.focus());
	expect(document.activeElement).toBe(next);
});

describe('Goal and amounts', () => {
	const chip = (mode: string) =>
		card('Goal').querySelector<HTMLInputElement>(`input[value="${mode}"]`) as HTMLInputElement;
	const choose = (mode: string) => press(chip(mode));
	/** the screen over a campaign whose stored goal is a smart one. */
	const smart = (): Loaded => {
		const base = fixture();
		return {
			...base,
			seeds: {
				...base.seeds,
				goal: { ...base.seeds.goal, boxes: { goal_mode: 'smart', goal_amount: '' } }
			}
		};
	};

	it('enables the inline goal amount only for Fixed and exposes Smart help via its tooltip', async () => {
		await screen();
		const goal = card('Goal');
		const amount = goal.querySelector<HTMLInputElement>('input[name="goal_amount"]');
		expect(amount?.getAttribute('aria-label')).toBe('Goal amount (US dollars)');
		expect(amount?.disabled).toBe(true);
		const help = button('How Smart works', goal);
		const tipId = help.getAttribute('aria-describedby') ?? '';
		expect(document.getElementById(tipId)?.textContent).toBe(
			'Starts at $100 and doubles each time donations reach it.'
		);
		await press(help);
		expect(chip('none').checked).toBe(true);

		await choose('fixed');
		expect(amount?.disabled).toBe(false);
		expect(held(button('Save changes', goal))).toBe(false);

		await choose('smart');
		expect(amount?.disabled).toBe(true);
		expect(held(button('Save changes', goal))).toBe(false);
	});

	it('saves a smart goal, and refuses a fixed one with no amount only at the next Save', async () => {
		await screen();
		await choose('smart');
		answers.push({ body: { saved: 'campaign-goal' }, drawn: smart() });
		await press(button('Save changes', card('Goal')));
		expect(posted[0]).toMatchObject({
			[WHICH_FORM]: 'campaign-goal',
			goal_mode: 'smart',
			goal_amount: ''
		});
		expect(chip('smart').checked).toBe(true);

		await choose('fixed');

		expect(
			card('Goal').querySelector<HTMLInputElement>('input[name="goal_amount"]')?.disabled
		).toBe(false);
		expect(card('Goal').querySelector('[role="alert"]')?.textContent ?? '').toBe('');

		await press(button('Save changes', card('Goal')));
		expect(card('Goal').querySelector('[role="alert"]')?.textContent).toBe('required');
		expect(posted).toHaveLength(1);
	});

	it('puts the focus back on the stored goal at Discard', async () => {
		drawn = smart();
		await screen();
		await choose('none');

		await press(button('Discard', card('Goal')));

		expect(chip('smart').checked).toBe(true);
		expect(document.activeElement).toBe(chip('smart'));
	});

	it('hides Add at five suggestions and offers it again after removing one', async () => {
		await screen();
		const add = button('Add an amount');
		for (let n = 0; n < 4; n += 1) await press(add);
		expect(card('Gift amounts').querySelectorAll('input[aria-label^="Amount "]')).toHaveLength(5);
		expect(add.isConnected).toBe(false);
		await press(button('Remove amount 1'));
		expect(button('Add an amount').isConnected).toBe(true);
	});
	it('counts a label’s characters only once it passes forty', async () => {
		await screen();
		const label = box(card('Gift amounts'), 'Label for amount 1');
		expect(document.getElementById(`${label.id}-count`)).toBeNull();
		expect(label.getAttribute('aria-describedby')).toBeNull();

		await type(label, 'A scarf');

		expect(document.getElementById(`${label.id}-count`)).toBeNull();
		expect(held(button('Save changes', card('Gift amounts')))).toBe(false);

		await type(label, 'a'.repeat(41));

		expect(document.getElementById(`${label.id}-count`)?.textContent).toBe('41/40');
		expect(label.getAttribute('aria-describedby')).toBe(`${label.id}-count`);
	});

	it('counts a label without the spaces it ends in', async () => {
		await screen();
		const label = box(card('Gift amounts'), 'Label for amount 1');

		await type(label, `${'a'.repeat(40)}   `);
		expect(document.getElementById(`${label.id}-count`)).toBeNull();

		await type(label, `${'a'.repeat(41)}   `);
		expect(document.getElementById(`${label.id}-count`)?.textContent).toBe('41/40');
	});

	it('says how many amounts to remove before saving, when the saved list holds more than five', async () => {
		const base = fixture();
		drawn = {
			...base,
			seeds: {
				...base.seeds,
				giving: {
					...base.seeds.giving,
					boxes: {
						...base.seeds.giving.boxes,
						amount: ['10', '20', '30', '40', '50', '60', '70'],
						amount_label: ['', '', '', '', '', '', '']
					}
				}
			}
		};
		await screen();

		expect(card('Gift amounts').textContent).toContain('Remove 2 amounts to save');
		await press(button('Remove amount 1'));
		await press(button('Remove amount 1'));
		expect(card('Gift amounts').textContent).not.toContain('to save');
	});
	it('posts the amounts and their limits without changing the goal', async () => {
		await screen();
		await type(box(card('Gift amounts'), 'Label for amount 1'), 'A scarf');
		await type(box(card('Gift amounts'), 'Smallest gift'), '5');
		answers.push({ body: { saved: 'campaign-giving' } });

		await press(button('Save changes', card('Gift amounts')));

		expect(posted[0]).toEqual({
			[WHICH_FORM]: 'campaign-giving',
			[RECORD_VERSION]: '1',
			min_minor: '5',
			max_minor: '10,000',
			'amount[0]': '25',
			'amount_label[0]': 'A scarf'
		});
	});
});

describe('the suggested amount cards', () => {
	it('heads each card with its amount, typed in place, and its remove press', async () => {
		await screen();
		const goal = card('Gift amounts');
		const amount = goal.querySelector<HTMLInputElement>('.adm-amount input[aria-label="Amount 1"]');
		expect(amount?.value).toBe('25');

		await type(amount as HTMLInputElement, '1500');
		expect(amount?.value).toBe('1,500');
		expect(held(button('Save changes', card('Gift amounts')))).toBe(false);

		await press(button('Remove amount 1'));
		expect(goal.querySelectorAll('.adm-amount')).toHaveLength(0);
	});
});

describe('Story', () => {
	/** a photo picked through the banner's Replace, as the device's picker hands it back. */
	async function pickBanner() {
		vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
		const input = card('Story').querySelector('input[type="file"]') as HTMLInputElement;
		Object.defineProperty(input, 'files', {
			configurable: true,
			value: [new File(['jpg'], 'coats.jpg', { type: 'image/jpeg' })]
		});
		await act(async () => {
			input.dispatchEvent(new Event('change', { bubbles: true }));
		});
		await settle();
	}

	async function answerUpload(body: unknown, status = 200) {
		await act(async () => {
			upload?.resolve(Response.json(body, { status }));
		});
		await settle();
	}

	const heroBox = () =>
		card('Story').querySelector<HTMLInputElement>('input[name="hero_image_id"]')?.value;

	it('hides the footer while a picked photo resizes', async () => {
		holdResize = true;
		await screen();

		await pickBanner();

		expect(heldResize).not.toBeNull();
		expect(upload).toBeNull();
		expect(card('Story').querySelector('footer')).toBeNull();
	});

	it('hides the footer while a photo uploads, then posts the photo it landed', async () => {
		await screen();
		await pickBanner();

		expect(upload).not.toBeNull();
		expect(card('Story').querySelector('footer')).toBeNull();

		await answerUpload({ id: 'img1', width: 1600, height: 400 });

		expect(held(button('Save changes', card('Story')))).toBe(false);
		expect(heroBox()).toBe('img1');
		expect(held(button('Discard'))).toBe(false);

		answers.push({ body: { saved: 'campaign-media' } });
		await press(button('Save changes', card('Story')));
		expect(posted[0]).toEqual({
			[WHICH_FORM]: 'campaign-media',
			[RECORD_VERSION]: '1',
			hero_image_id: 'img1',
			share_message: '',
			story: JSON.stringify(BLANK_STORY)
		});
	});

	it('puts the saved banner back at Discard', async () => {
		const saved = fixture();
		drawn = {
			...saved,
			seeds: {
				...saved.seeds,
				media: {
					story: BLANK_STORY,
					boxes: { hero_image_id: 'saved1', share_message: '' },
					hero: { imageId: 'saved1', src: '/image/saved1' }
				}
			}
		};
		await screen();
		await pickBanner();
		await answerUpload({ id: 'img1', width: 1600, height: 400 });
		expect(heroBox()).toBe('img1');

		await press(button('Discard'));

		expect(heroBox()).toBe('saved1');
		expect(card('Story').querySelector('img')?.getAttribute('src')).toBe('/image/saved1');
		expect(card('Story').querySelector('footer')).toBeNull();
	});

	it('says an upload that failed, keeping the photo it had and the footer hidden', async () => {
		await screen();
		await pickBanner();

		await answerUpload({ error: 'the upload failed', reason: 'failed' }, 500);

		expect(card('Story').textContent).toContain('The photo didn’t upload. Choose it again.');
		expect(heroBox()).toBe('');
		expect(card('Story').querySelector('footer')).toBeNull();
	});

	it('says why its save refused the banner', async () => {
		await screen();
		await pickBanner();
		await answerUpload({ id: 'img1', width: 1600, height: 400 });
		const text = 'That banner is no longer stored. Choose it again.';
		answers.push({
			body: {
				form: {
					id: 'campaign-media',
					result: { status: 'error', error: { hero_image_id: [text] } }
				}
			},
			status: 400
		});

		await press(button('Save changes', card('Story')));

		expect(card('Story').textContent).toContain(text);
	});
});

describe('the Published switch', () => {
	/** what stands beside the switch: the preview's address, or the press that hands out the link. */
	const beside = () => {
		const [preview] = document.querySelectorAll('a[target="_blank"]');
		const link = [...document.querySelectorAll('button')].filter(
			(one) => one.textContent === 'Campaign link'
		);
		return [preview?.getAttribute('href'), ...link.map((one) => one.textContent)].filter(Boolean);
	};
	const PREVIEW = ['/preview/p1'];
	const LIVE = ['Campaign link'];

	it.each([
		['never_published', false, PREVIEW],
		['ended', true, LIVE]
	] as const)(
		'stands as a campaign that is %s does, beside its preview or its link',
		async (state, on, opens) => {
			drawn = fixture(state);
			await screen();

			expect(published().checked).toBe(on);
			expect(beside()).toEqual(opens);
		}
	);

	it('posts the value wanted at once, against the version drawn, and keeps the focus', async () => {
		await screen();
		await type(box(card('General'), 'Name'), 'Warm mittens');
		answers.push({ body: { published: true }, drawn: { ...fixture('live'), version: 2 } });

		await press(published());

		expect(published().checked).toBe(true);
		expect(document.activeElement).toBe(published());
		expect(box(card('General'), 'Name').value).toBe('Warm mittens');
		expect(beside()).toEqual(LIVE);

		answers.push({ body: { published: false }, drawn: { ...fixture('unpublished'), version: 3 } });
		await press(published());

		expect(published().checked).toBe(false);
		expect(beside()).toEqual(PREVIEW);
		expect(posted).toEqual([
			{ [WHICH_FORM]: 'page-published', [RECORD_VERSION]: '1', published: 'on' },
			{ [WHICH_FORM]: 'page-published', [RECORD_VERSION]: '2', published: 'off' }
		]);
	});

	it('shows the value on its way, and a second press posts nothing', async () => {
		await screen();
		answers.push('hang');

		await press(published());
		expect(published().checked).toBe(true);
		expect(held(published())).toBe(true);

		await press(published());
		expect(posted).toHaveLength(1);
		expect(published().checked).toBe(true);
	});

	it('restores the switch and tells staff to reload when the campaign changed elsewhere', async () => {
		await screen();
		const text = 'Page changed. Reload and try again.';
		answers.push({
			status: 409,
			body: {
				form: { id: 'page-published', result: { status: 'error', error: { '': [text] } } }
			}
		});

		await press(published());

		expect(published().checked).toBe(false);
		const said = () =>
			(published().getAttribute('aria-describedby') ?? '')
				.split(' ')
				.map((id) => document.getElementById(id)?.textContent);
		expect(said()).toContain(text);
		expect(await toasts()).toEqual([]);

		// the reason goes while the next press is on its way, so the same one said again is news.
		answers.push('hang');
		await press(published());
		expect(said()).not.toContain(text);
	});
});
