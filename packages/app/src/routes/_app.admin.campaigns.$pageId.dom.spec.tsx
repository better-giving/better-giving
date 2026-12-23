import type { Resized } from '@better-giving/operator/images/resize';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, redirect, useActionData, useLoaderData } from 'react-router';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { BENEFIT_LIMITS } from '$lib/admin/forms/benefit-fields';
import { dismissToasts, toasts, withToasts } from '$lib/admin/toasts.testing';
import { RECORD_VERSION, WHICH_FORM } from '$lib/forms/definition';
import type { PageState } from '$lib/page/keys';
import CampaignEditPage, { clientAction } from './_app.admin.campaigns.$pageId';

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

// a campaign's edit page as the route mounts it: a plain form of section cards under the Published
// switch, with no preview; each card's Save held until that card changes, Media's until its upload
// lands; the four-amount cap and the label counter; and what the switch posts, shows and says when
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
			published: state === 'live' || state === 'ended',
			address: '/winter-coat-drive',
			preview: '/preview/p1',
			endable: state === 'live' || state === 'unpublished',
			deletable: state === 'never_published'
		},
		unreadable: false,
		seeds: {
			general: {
				boxes: { name: 'Winter coat drive', slug: 'winter-coat-drive' },
				story: BLANK_STORY
			},
			media: { boxes: { hero_image_id: '' }, hero: null },
			goal: {
				boxes: { goal_mode: 'none', goal_amount: '', amount: ['25'], amount_label: [''] },
				currency: 'USD'
			},
			settings: {
				boxes: {
					program_mode: 'none',
					program_id: '',
					min_minor: '1',
					max_minor: '10,000',
					benefit_description: '',
					benefit_value_minor: '',
					open_on_monthly: false,
					dedication_on: true,
					share_message: '',
					end_date: ''
				},
				currency: 'USD',
				programs: [],
				retired: null,
				monthlyOffered: true
			}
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
	const found = [...document.querySelectorAll<HTMLElement>('section.adm-card')].find(
		(one) => one.querySelector('h2')?.textContent === title
	);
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
	it('is a form of section cards in order, with no preview', async () => {
		await screen();

		expect(document.querySelector('iframe')).toBeNull();
		expect(
			[...document.querySelectorAll('section.adm-card h2')].map((one) => one.textContent)
		).toEqual(['General', 'Media', 'Goal and amounts', 'Settings', 'Delete campaign']);
	});

	it('puts each card in a tab of its own, the Published switch above them all', async () => {
		await screen();

		const tablist = document.querySelector('[role="tablist"]') as HTMLElement;
		expect(tabs().map((tab) => tab.textContent)).toEqual([
			'General',
			'Media',
			'Goal and amounts',
			'Settings'
		]);
		expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual([
			'true',
			'false',
			'false',
			'false'
		]);
		expect(tabs().map((tab) => tab.tabIndex)).toEqual([0, -1, -1, -1]);
		expect(
			published().compareDocumentPosition(tablist) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
		const general = panelOf(tabs()[0] as HTMLElement);
		expect(general.hidden).toBe(false);
		expect(general.contains(card('General'))).toBe(true);
		expect(panelOf(tabs()[3] as HTMLElement).contains(card('Delete campaign'))).toBe(true);
		expect(panelOf(tabs()[3] as HTMLElement).hidden).toBe(true);
	});

	it('moves between tabs with the arrow keys, Home and End', async () => {
		await screen();
		const tablist = document.querySelector('[role="tablist"]') as HTMLElement;
		const key = (name: string) =>
			act(() => {
				tablist.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
			});

		await key('ArrowRight');
		expect(chosen()).toBe('Media');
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

		await type(box(card('Settings'), 'Share message'), 'Join me');

		expect(tabs().map((tab) => tab.querySelector('.adm-tabs__dot') !== null)).toEqual([
			false,
			false,
			false,
			true
		]);
		expect(tabs()[3]?.textContent).toBe('Settings, unsaved changes');
	});

	it('offers every Save held, until its card changes', async () => {
		await screen();

		for (const name of ['general', 'media', 'goal and amounts', 'settings']) {
			expect(held(button(`Save ${name}`))).toBe(true);
		}
		expect(document.body.textContent).not.toContain('Unsaved changes');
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
		expect(await toasts()).toEqual(['Campaign ended']);
	});

	it('says a campaign ended only once its question is down', async () => {
		drawn = fixture('live');
		await screen();
		await press(button('End campaign'));
		answers.push({ body: { finished: 'page-end' } });
		holdLoads = true;

		await press(button('End campaign', dialog()));

		expect(dialog()).not.toBeNull();
		expect(await toasts()).toEqual([]);
	});

	it('says an unpublished campaign gives its address up, not that its page will say it ended', async () => {
		drawn = fixture('unpublished');
		await screen();
		expect(document.body.textContent).not.toContain('Its page shows it has ended');

		await press(button('End campaign'));

		expect(dialog().querySelector('.adm-prose')?.textContent).toBe(
			'It stays off your site. Another campaign can then take /winter-coat-drive. Monthly gifts started on it keep charging until they’re stopped.'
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
	it('is offered on the card that changed alone, saying it holds unsaved changes', async () => {
		await screen();

		await type(box(card('General'), 'Name'), 'Warm hands winter');

		expect(held(button('Save general'))).toBe(false);
		expect(card('General').textContent).toContain('Unsaved changes');
		expect(held(button('Save settings'))).toBe(true);
		expect(card('Settings').textContent).not.toContain('Unsaved changes');
	});

	it('is held again once the card is put back as it was', async () => {
		await screen();
		const name = box(card('General'), 'Name');

		await type(name, 'Warm hands winter');
		await type(name, 'Winter coat drive');

		expect(held(button('Save general'))).toBe(true);
	});

	it('posts its own card, against the version drawn, and says it saved in a toast', async () => {
		await screen();
		await type(box(card('Settings'), 'Share message'), 'I gave to keep a child warm.');
		const saved = fixture();
		answers.push({
			body: { saved: 'campaign-settings' },
			drawn: {
				...saved,
				version: 2,
				seeds: {
					...saved.seeds,
					settings: {
						...saved.seeds.settings,
						boxes: { ...saved.seeds.settings.boxes, share_message: 'I gave to keep a child warm.' }
					}
				}
			}
		});

		await press(button('Save settings'));

		expect(posted).toHaveLength(1);
		expect(posted[0]).toMatchObject({
			[WHICH_FORM]: 'campaign-settings',
			[RECORD_VERSION]: '1',
			share_message: 'I gave to keep a child warm.'
		});
		expect(held(button('Save settings'))).toBe(true);
		expect(await toasts()).toEqual(['Campaign saved']);
	});

	it('posts what the donor gets back, whose value names its currency', async () => {
		await screen();
		const settings = card('Settings');
		const benefit = box(settings, 'Benefit');
		const value = box(settings, 'Fair market value');
		expect(value.closest('.adm-affixed')?.textContent).toBe('USD');
		expect(
			document.getElementById(benefit.getAttribute('aria-describedby') ?? '')?.textContent
		).toBe(BENEFIT_LIMITS);

		await type(benefit, 'two gala tickets');
		await type(value, '40');
		await type(box(settings, 'Smallest gift'), '40');
		expect(held(button('Save settings'))).toBe(false);
		answers.push({ body: { saved: 'campaign-settings' }, drawn: fixture() });
		await press(button('Save settings'));

		expect(posted[0]).toMatchObject({
			[WHICH_FORM]: 'campaign-settings',
			benefit_description: 'two gala tickets',
			benefit_value_minor: '40'
		});
	});
});

describe('Goal and amounts', () => {
	it('asks how much to raise only for a fixed goal', async () => {
		await screen();
		const goal = card('Goal and amounts');
		expect(goal.textContent).not.toContain('How much money do you want to raise?');

		const fixed = [...goal.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find(
			(one) => one.value === 'fixed'
		);
		await press(fixed as HTMLInputElement);

		expect(goal.textContent).toContain('How much money do you want to raise?');
		expect(held(button('Save goal and amounts'))).toBe(false);
	});

	it('counts the amounts beside Add, and holds Add at four', async () => {
		await screen();
		const add = button('Add an amount');
		const count = () => document.getElementById(add.getAttribute('aria-describedby') ?? '');
		expect(count()?.textContent).toBe('1 of 4 amounts');

		for (let n = 0; n < 3; n += 1) await press(add);

		expect(card('Goal and amounts').querySelectorAll('input[aria-label^="Amount "]')).toHaveLength(
			4
		);
		expect(held(add)).toBe(true);
		expect(count()?.textContent).toBe('4 of 4 amounts');
		await press(add);
		expect(card('Goal and amounts').querySelectorAll('input[aria-label^="Amount "]')).toHaveLength(
			4
		);
	});

	it('counts a label’s characters against its forty', async () => {
		await screen();
		const label = box(card('Goal and amounts'), 'Label for amount 1');
		const counter = document.getElementById(`${label.id}-count`);
		expect(counter?.textContent).toBe('0/40');

		await type(label, 'A scarf');

		expect(counter?.textContent).toBe('7/40');
		expect(held(button('Save goal and amounts'))).toBe(false);
	});

	it('counts a label without the spaces it ends in', async () => {
		await screen();
		const label = box(card('Goal and amounts'), 'Label for amount 1');

		await type(label, 'A scarf   ');

		expect(document.getElementById(`${label.id}-count`)?.textContent).toBe('7/40');
	});

	it('says how many amounts to remove before saving, when the saved list holds more than four', async () => {
		const base = fixture();
		drawn = {
			...base,
			seeds: {
				...base.seeds,
				goal: {
					...base.seeds.goal,
					boxes: {
						...base.seeds.goal.boxes,
						amount: ['10', '20', '30', '40', '50', '60'],
						amount_label: ['', '', '', '', '', '']
					}
				}
			}
		};
		await screen();

		expect(card('Goal and amounts').textContent).toContain('Remove 2 amounts to save');
		const add = button('Add an amount');
		expect(held(add)).toBe(true);
		expect(document.getElementById(add.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
			'6 amounts, 2 over the limit of 4'
		);

		await press(button('Remove amount 1'));
		await press(button('Remove amount 1'));
		expect(card('Goal and amounts').textContent).not.toContain('to save');
		expect(document.getElementById(add.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
			'4 of 4 amounts'
		);
	});

	it('says how many amounts it takes, and how they sit with the gift limits', async () => {
		await screen();

		expect(card('Goal and amounts').textContent).toContain(
			'You can suggest up to 4 amounts. Donors see these in this order and can still give any amount between the smallest and largest gift.'
		);
	});

	it('posts every box it states, an empty goal among them where there is none', async () => {
		await screen();
		await type(box(card('Goal and amounts'), 'Label for amount 1'), 'A scarf');
		answers.push({ body: { saved: 'campaign-goal' } });

		await press(button('Save goal and amounts'));

		expect(posted[0]).toEqual({
			[WHICH_FORM]: 'campaign-goal',
			[RECORD_VERSION]: '1',
			goal_mode: 'none',
			goal_amount: '',
			'amount[0]': '25',
			'amount_label[0]': 'A scarf'
		});
	});
});

describe('Settings', () => {
	it('sets the smallest and largest gift in two boxes, with no currency line and no slider', async () => {
		await screen();
		const settings = card('Settings');

		expect(box(settings, 'Smallest gift').value).toBe('1');
		expect(box(settings, 'Largest gift').value).toBe('10,000');
		expect(settings.querySelector('[role="slider"]')).toBeNull();
		expect(settings.textContent).not.toContain('Currency');
		expect(settings.querySelectorAll('h3')).toHaveLength(0);
	});
});

describe('the suggested amount cards', () => {
	it('heads each card with its amount, typed in place, and its remove press', async () => {
		await screen();
		const goal = card('Goal and amounts');
		const amount = goal.querySelector<HTMLInputElement>('.adm-amount input[aria-label="Amount 1"]');
		expect(amount?.value).toBe('25');

		await type(amount as HTMLInputElement, '1500');
		expect(amount?.value).toBe('1,500');
		expect(held(button('Save goal and amounts'))).toBe(false);

		await press(button('Remove amount 1'));
		expect(goal.querySelectorAll('.adm-amount')).toHaveLength(0);
	});
});

describe('Media', () => {
	/** a photo picked through the banner's Replace, as the device's picker hands it back. */
	async function pickBanner() {
		vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
		const input = card('Media').querySelector('input[type="file"]') as HTMLInputElement;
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
		card('Media').querySelector<HTMLInputElement>('input[name="hero_image_id"]')?.value;

	it('holds the banner alone, with Reset banner held while nothing is changed', async () => {
		await screen();

		expect(card('Media').querySelectorAll('input[type="file"]')).toHaveLength(1);
		expect(card('Media').textContent).not.toMatch(/logo/i);
		expect(held(button('Reset banner'))).toBe(true);
	});

	it('holds Save media while a picked photo resizes', async () => {
		holdResize = true;
		await screen();

		await pickBanner();

		expect(heldResize).not.toBeNull();
		expect(upload).toBeNull();
		expect(held(button('Save media'))).toBe(true);
		expect(held(button('Reset banner'))).toBe(true);
	});

	it('holds Save media while a photo uploads, then posts the photo it landed', async () => {
		await screen();
		await pickBanner();

		expect(upload).not.toBeNull();
		expect(held(button('Save media'))).toBe(true);

		await answerUpload({ id: 'img1', width: 1600, height: 400 });

		expect(held(button('Save media'))).toBe(false);
		expect(heroBox()).toBe('img1');
		expect(held(button('Reset banner'))).toBe(false);

		answers.push({ body: { saved: 'campaign-media' } });
		await press(button('Save media'));
		expect(posted[0]).toEqual({
			[WHICH_FORM]: 'campaign-media',
			[RECORD_VERSION]: '1',
			hero_image_id: 'img1'
		});
	});

	it('puts the saved banner back at Reset banner, and holds Save media again', async () => {
		const saved = fixture();
		drawn = {
			...saved,
			seeds: {
				...saved.seeds,
				media: {
					boxes: { hero_image_id: 'saved1' },
					hero: { imageId: 'saved1', src: '/image/saved1' }
				}
			}
		};
		await screen();
		await pickBanner();
		await answerUpload({ id: 'img1', width: 1600, height: 400 });
		expect(heroBox()).toBe('img1');

		await press(button('Reset banner'));

		expect(heroBox()).toBe('saved1');
		expect(card('Media').querySelector('img')?.getAttribute('src')).toBe('/image/saved1');
		expect(held(button('Save media'))).toBe(true);
	});

	it('says an upload that failed, keeping the photo it had and Save media held', async () => {
		await screen();
		await pickBanner();

		await answerUpload({ error: 'the upload failed', reason: 'failed' }, 500);

		expect(card('Media').textContent).toContain('The photo didn’t upload. Choose it again.');
		expect(heroBox()).toBe('');
		expect(held(button('Save media'))).toBe(true);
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

		await press(button('Save media'));

		expect(card('Media').textContent).toContain(text);
	});
});

describe('the Published switch', () => {
	/** each link under the switch that opens the campaign, by what it says. */
	const links = () =>
		[...document.querySelectorAll('a[target="_blank"]')].map((one) => [
			one.textContent?.trim(),
			one.getAttribute('href')
		]);
	const PREVIEW = ['Preview page', '/preview/p1'];
	const LIVE = ['View live page', '/winter-coat-drive'];

	it.each([
		['never_published', false, [PREVIEW]],
		['unpublished', false, [PREVIEW]],
		['live', true, [LIVE]],
		['ended', true, [PREVIEW, LIVE]]
	] as const)('stands as a campaign that is %s does, with its links', async (state, on, opens) => {
		drawn = fixture(state);
		await screen();

		expect(published().checked).toBe(on);
		expect(links()).toEqual(opens);
	});

	it('posts the value wanted at once, against the version drawn, and keeps the focus', async () => {
		await screen();
		answers.push({ body: { published: true }, drawn: { ...fixture('live'), version: 2 } });

		await press(published());

		expect(published().checked).toBe(true);
		expect(document.activeElement).toBe(published());
		expect(await toasts()).toEqual(['Campaign published']);
		await dismissToasts();

		answers.push({ body: { published: false }, drawn: { ...fixture('unpublished'), version: 3 } });
		await press(published());

		expect(published().checked).toBe(false);
		expect(await toasts()).toEqual(['Campaign unpublished']);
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

	it('goes back to where the campaign stands and says why where a press was refused', async () => {
		await screen();
		const text = 'Nothing was changed: this page has been saved since the editor was opened.';
		answers.push({
			status: 409,
			body: {
				form: { id: 'page-published', result: { status: 'error', error: { '': [text] } } }
			}
		});

		await press(published());

		expect(published().checked).toBe(false);
		const said = (published().getAttribute('aria-describedby') ?? '')
			.split(' ')
			.map((id) => document.getElementById(id)?.textContent);
		expect(said).toContain(text);
		expect(await toasts()).toEqual([]);
	});
});
