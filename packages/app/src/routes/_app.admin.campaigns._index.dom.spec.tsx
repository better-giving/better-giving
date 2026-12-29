import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, Outlet, redirect, useActionData, useLoaderData } from 'react-router';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { UNREACHED } from '$lib/admin/unreached';
import { SUPPORTER_SETTING_FORM_ID } from '$lib/supporters/input';
import { toasts, withToasts } from '$lib/admin/toasts.testing';
import { isFiltered } from '$lib/table-filters';
import { WHICH_FORM } from '$lib/forms/definition';
import Campaigns, { clientAction } from './_app.admin.campaigns._index';

// the Campaigns list as the route mounts it: the row each state draws, both tabs, New campaign, held
// from its post through the redirect's load, and what the editor's Delete says on landing here. the
// loader and the action are stand-ins, one drawing the rows below and the dialog its address asks
// for, the other recording each body and answering what the case scripts; what the real ones do is
// ./_app.admin.campaigns._index.db.spec.ts's.
//
// it is not the browser spec CLAUDE.md bans over a dashboard screen: nothing here reads a computed
// style, and the classes named below are read as structure.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SCREEN = '/admin/campaigns';

type Loaded = Parameters<typeof Campaigns>[0]['loaderData'];
type Row = NonNullable<Loaded['campaigns']>[number];

const LIVE: Row = {
	id: 'pg_live',
	name: 'Winter coat drive',
	state: 'live',
	banner: '/media/banner-coats',
	viewHref: '/winter-coat-drive',
	raisedMinor: 320_000,
	goalMinor: 1_500_000,
	ends: 'Ends Dec 31, 2026'
};

const DRAFT: Row = {
	id: 'pg_draft',
	name: 'Spring gala',
	state: 'never_published',
	banner: null,
	viewHref: null,
	raisedMinor: 0,
	goalMinor: null,
	ends: 'No end date'
};

const ENDED: Row = {
	id: 'pg_ended',
	name: 'Giving Tuesday',
	state: 'ended',
	banner: null,
	viewHref: '/giving-tuesday',
	raisedMinor: 610_000,
	goalMinor: 500_000,
	ends: 'Ended Dec 3, 2025'
};

const CLOSED: Row = {
	id: 'pg_closed',
	name: 'Flood relief',
	state: 'unpublished',
	banner: null,
	viewHref: null,
	raisedMinor: 4_000,
	goalMinor: null,
	ends: null
};

/** what the loader reads for the Supporter campaigns tab, with none started. */
const SUPPORTERS: NonNullable<Loaded['supporters']> = {
	enabled: true,
	mayManage: true,
	pages: [],
	total: 0,
	next: null,
	filters: [
		{
			param: 'status',
			column: 'status',
			label: 'Status',
			allLabel: 'All statuses',
			options: [
				{ value: 'pending', label: 'Pending' },
				{ value: 'live', label: 'Live' },
				{ value: 'ended', label: 'Ended' }
			],
			defaultSel: []
		}
	],
	filtered: false
};

/** what the action does with the next post: save, refuse, redirect, or never settle. */
type Answer =
	| { readonly refuse: unknown; readonly status: number }
	| { readonly answer: unknown; readonly status?: number }
	| {
			readonly redirect: string;
			readonly thenHoldLoads?: boolean;
	  }
	| 'saved'
	| 'offline'
	| 'hang';

let rows: Row[];
let posted: Record<string, string>[];
let answers: Answer[];
/** set once a redirect is to leave its load unsettled. */
let holdLoads: boolean;
/** the flash the next load takes, one-shot as the real one is. */
let flash: Loaded['landed'];
/** what the Supporter campaigns tab reads, filtered as its address says. */
let supporters: NonNullable<Loaded['supporters']>;

beforeEach(() => {
	rows = [LIVE, DRAFT, ENDED, CLOSED];
	posted = [];
	answers = [];
	holdLoads = false;
	flash = null;
	supporters = SUPPORTERS;
});

const never = () => new Promise<never>(() => {});

/** the rows, and the dialog the address asks for. */
async function load({ request }: { request: Request }): Promise<Loaded> {
	if (holdLoads) return never();
	const url = new URL(request.url);
	const landed = flash;
	flash = null;
	const tab = url.searchParams.get('tab') === 'supporters' ? 'supporters' : 'campaigns';
	return {
		tab,
		supporters:
			tab === 'supporters'
				? { ...supporters, filtered: isFiltered(url.searchParams, supporters.filters) }
				: null,
		campaigns: tab === 'campaigns' ? rows : null,
		asking: url.searchParams.has('new'),
		landed
	};
}

async function answer({ request }: { request: Request }) {
	posted.push(Object.fromEntries([...(await request.formData())].map(([k, v]) => [k, String(v)])));
	const next = answers.shift();
	if (next === undefined) throw new Error('the action was posted to with no answer ready');
	if (next === 'saved') {
		supporters = { ...supporters, enabled: posted.at(-1)?.enabled === 'on' };
		return null;
	}
	if (next === 'offline') throw new TypeError('Failed to fetch');
	if (next === 'hang') return never();
	if ('redirect' in next) {
		holdLoads = next.thenHoldLoads ?? false;
		return redirect(next.redirect);
	}
	if ('answer' in next) {
		const payload = next.answer as { readonly landed?: string; readonly pageId?: string };
		if (payload.landed === 'ended' && typeof payload.pageId === 'string') {
			supporters = {
				...supporters,
				pages: supporters.pages.map((p) =>
					p.id === payload.pageId ? { ...p, status: 'ended' as const } : p
				)
			};
		}
		return Response.json(next.answer, { status: next.status ?? 200 });
	}
	return Response.json(next.refuse, { status: next.status });
}

function List() {
	return createElement(Campaigns as never, {
		loaderData: useLoaderData<Loaded>(),
		actionData: useActionData(),
		params: {},
		matches: []
	});
}

function mount(tree: ReactNode) {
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

async function screen(at = SCREEN): Promise<HTMLElement> {
	const Stub = createRoutesStub([
		{
			Component: () => createElement('main', null, createElement(Outlet)),
			children: [
				{
					path: SCREEN,
					loader: load,
					action: (args) => clientAction({ ...args, serverAction: () => answer(args) } as never),
					HydrateFallback: () => null,
					Component: List
				}
			]
		},
		{
			path: `${SCREEN}/:pageId`,
			loader: () => (holdLoads ? never() : null),
			HydrateFallback: () => null,
			Component: () => createElement('p', null, 'the editor')
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: [at] }));
	await settle();
	return root;
}

/** a round of the event loop, so the router's promises settle. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

function control<E extends HTMLElement = HTMLElement>(
	name: string,
	within: Element | Document = document
): E {
	const found = [...within.querySelectorAll<E>('button, a')].find(
		(one) => one.getAttribute('aria-label') === name || one.textContent?.trim() === name
	);
	if (found === undefined) throw new Error(`no control named ${name}`);
	return found;
}

/** the card whose heading reads `title`, or null where none is up. */
function card(title: string): HTMLDialogElement | null {
	return (
		[...document.querySelectorAll('dialog')].find(
			(one) => one.querySelector('h2')?.textContent === title
		) ?? null
	);
}

function shown(title: string): HTMLDialogElement {
	const found = card(title);
	if (found === null) throw new Error(`no card is headed ${title}`);
	return found;
}

/** the row the list draws for `name`. */
function record(root: HTMLElement, name: string): HTMLElement {
	const found = [...root.querySelectorAll<HTMLElement>('li')].find(
		(one) => one.querySelector('h2')?.textContent === name
	);
	if (found === undefined) throw new Error(`no row for ${name}`);
	return found;
}

async function press(target: HTMLElement) {
	await act(async () => {
		target.focus();
		target.click();
	});
	await settle();
}

/** writes `text` into a box the way typing would, so react hears it. */
function typeInto(box: HTMLInputElement | HTMLTextAreaElement, text: string): void {
	const proto = box instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
	act(() => {
		Object.getOwnPropertyDescriptor(proto.prototype, 'value')?.set?.call(box, text);
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

/** the text of every element an `aria-describedby` names. */
function describedBy(control: Element): string {
	return (control.getAttribute('aria-describedby') ?? '')
		.split(' ')
		.filter(Boolean)
		.map((id) => document.getElementById(id)?.textContent ?? '')
		.join(' ');
}

function box(within: Element, name: string): HTMLInputElement | HTMLTextAreaElement {
	const found = within.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`);
	if (found === null) throw new Error(`no box named ${name}`);
	return found;
}

describe('who can start supporter campaigns', () => {
	const address = `${SCREEN}?tab=supporters`;
	function toggle(root: HTMLElement) {
		const input = root.querySelector<HTMLInputElement>('input[role="switch"]');
		if (!input) throw new Error('no supporter campaign switch');
		return input;
	}

	it('lets the site owner change the setting before the first campaign', async () => {
		const root = await screen(address);
		const input = toggle(root);
		expect(document.getElementById(input.getAttribute('aria-labelledby') ?? '')?.textContent).toBe(
			'Let supporters create campaigns on your behalf'
		);
	});

	it('shows a member why there are no campaigns without offering a change', async () => {
		supporters = { ...SUPPORTERS, enabled: false, mayManage: false };
		const root = await screen(address);
		expect(root.textContent).toContain('Supporter campaigns are off.');
		expect(root.querySelector('[role="switch"]')).toBeNull();
	});

	it.each([true, false])('saves from %s without losing the filter or focus', async (enabled) => {
		supporters = { ...SUPPORTERS, enabled };
		answers = ['saved'];
		const root = await screen(`${address}&status=ended`);
		const input = toggle(root);
		expect(input.checked).toBe(enabled);

		await press(input);

		expect(posted).toEqual([
			{ [WHICH_FORM]: SUPPORTER_SETTING_FORM_ID, ...(enabled ? {} : { enabled: 'on' }) }
		]);
		expect(toggle(root).checked).toBe(!enabled);
		expect(document.activeElement).toBe(input);
		expect(root.textContent).toContain('Status: Ended');
		expect(await toasts()).toEqual([]);
	});

	it('announces a pending change and ignores a second press', async () => {
		answers = ['hang'];
		const input = toggle(await screen(address));
		const status = input.parentElement?.querySelector('[role="status"]');
		expect(status?.textContent).toBe('');

		await press(input);
		expect(input.checked).toBe(false);
		expect(input.getAttribute('aria-disabled')).toBe('true');
		expect(status?.textContent).toBe('Saving…');

		await press(input);
		expect(posted).toHaveLength(1);
		expect(input.checked).toBe(false);
		expect(document.activeElement).toBe(input);
	});

	it.each([
		{
			enabled: false,
			said: 'Couldn’t save the supporter campaign setting. Try again.',
			status: 500
		},
		{ enabled: true, said: UNREACHED, status: 503 }
	])(
		'restores the setting and says why beside it after a $status refusal',
		async ({ enabled, said, status }) => {
			supporters = { ...SUPPORTERS, enabled };
			answers = [
				status === 503
					? 'offline'
					: {
							status,
							refuse: {
								form: {
									id: SUPPORTER_SETTING_FORM_ID,
									result: { status: 'error', error: { '': [said] } }
								}
							}
						}
			];
			const root = await screen(address);
			await press(toggle(root));

			expect(toggle(root).checked).toBe(enabled);
			const describes = toggle(root).getAttribute('aria-describedby') ?? '';
			expect(document.getElementById(describes)?.textContent).toBe(said);
		}
	);
});

describe('the tabs', () => {
	const tabs = (root: HTMLElement) => [...root.querySelectorAll('[role="tab"]')];
	const chosen = (root: HTMLElement) =>
		tabs(root).find((tab) => tab.getAttribute('aria-selected') === 'true')?.textContent;

	it('draws Your campaigns and Supporter campaigns under one heading, the first chosen where the address names none', async () => {
		const root = await screen();

		expect(tabs(root).map((tab) => tab.textContent)).toEqual([
			'Your campaigns',
			'Supporter campaigns'
		]);
		expect(chosen(root)).toBe('Your campaigns');
		expect(root.querySelectorAll('h1')).toHaveLength(1);
		expect(root.querySelector('h1')?.textContent).toBe('Campaigns');
		expect(root.textContent).not.toContain('No supporter campaigns yet.');
	});

	it('opens the Supporter campaigns tab on `?tab=supporters`, still under the Campaigns heading', async () => {
		const root = await screen(`${SCREEN}?tab=supporters`);

		expect(chosen(root)).toBe('Supporter campaigns');
		expect(root.textContent).toContain('No supporter campaigns yet.');
		expect(root.querySelectorAll('h1')).toHaveLength(1);
		expect(root.querySelector('h1')?.textContent).toBe('Campaigns');
	});

	it('keeps the Supporter campaigns filter and its chip where the address’s filter matched nothing', async () => {
		const root = await screen(`${SCREEN}?tab=supporters&status=ended`);

		expect([...root.querySelectorAll('.ds-filter-chip')].map((c) => c.textContent)).toEqual([
			'Status: Ended'
		]);
		expect(root.querySelector('.adm-table__note')?.textContent).toBe(
			'No supporter campaigns match these filters.'
		);
	});

	it('asks Load more under the filter the first batch was read under', async () => {
		const fetch = vi.fn(async () => Response.json({ kind: 'refused' }, { status: 400 }));
		vi.stubGlobal('fetch', fetch);
		onTestFinished(() => {
			vi.unstubAllGlobals();
		});
		supporters = {
			...SUPPORTERS,
			pages: [
				{
					id: 'page-maya',
					supporterName: 'Maya Reyes',
					supporterEmail: 'maya@example.org',
					title: 'Keep the pantry trucks running',
					photo: null,
					viewHref: '/f/keep-the-pantry-trucks-7k2p',
					goalMinor: 500_000,
					raisedMinor: 324_000,
					currency: 'USD',
					status: 'live',
					hidden: false,
					endedAt: null,
					endsOn: null,
					endedOn: null
				}
			],
			total: 2,
			next: 'after-maya'
		};
		const root = await screen(`${SCREEN}?tab=supporters&status=LIVE,bogus`);

		await press(control('Load more', root));

		expect(fetch).toHaveBeenCalledExactlyOnceWith(
			`/admin/campaigns/supporter-pages/more?${new URLSearchParams({ status: 'live', after: 'after-maya' })}`,
			{ headers: { accept: 'application/json' } }
		);
	});

	it('moves focus between the tabs with the arrow keys and chooses with Enter, each tab drawing its own content', async () => {
		const root = await screen();
		const [first] = tabs(root);
		const key = async (name: string) => {
			await act(async () => {
				(document.activeElement as HTMLElement).dispatchEvent(
					new KeyboardEvent('keydown', { key: name, bubbles: true })
				);
			});
			await settle();
		};
		(first as HTMLElement).focus();

		await key('ArrowRight');
		expect(document.activeElement?.textContent).toBe('Supporter campaigns');
		expect(chosen(root)).toBe('Your campaigns');
		// a button's own Enter is a click, which a synthetic keydown does not make.
		await press(document.activeElement as HTMLElement);
		expect(chosen(root)).toBe('Supporter campaigns');
		expect(root.textContent).toContain('No supporter campaigns yet.');

		await key('ArrowLeft');
		expect(document.activeElement?.textContent).toBe('Your campaigns');
		// a button's own Enter is a click, which a synthetic keydown does not make.
		await press(document.activeElement as HTMLElement);
		expect(chosen(root)).toBe('Your campaigns');
		expect(root.textContent).not.toContain('No supporter campaigns yet.');
	});

	it('chooses a tab by a press on it', async () => {
		const root = await screen();

		await press(control('Supporter campaigns', root));
		expect(chosen(root)).toBe('Supporter campaigns');
	});

	it('posts supporter-page-end with page_id and message through SupporterTab and marks the row ended', async () => {
		supporters = {
			...SUPPORTERS,
			pages: [
				{
					id: 'page-maya',
					supporterName: 'Maya Reyes',
					supporterEmail: 'maya@example.org',
					title: 'Keep the pantry trucks running',
					photo: null,
					viewHref: '/f/keep-the-pantry-trucks-7k2p',
					goalMinor: 500_000,
					raisedMinor: 324_000,
					currency: 'USD',
					status: 'live',
					hidden: false,
					endedAt: null,
					endsOn: null,
					endedOn: null
				}
			],
			total: 1
		};
		answers = [{ answer: { landed: 'ended', pageId: 'page-maya' } }];
		const root = await screen(`${SCREEN}?tab=supporters`);
		const maya = record(root, 'Keep the pantry trucks running');

		await press(control('End', maya));
		const confirm = shown('End this campaign?');
		typeInto(box(confirm, 'message'), 'Thanks for running this drive.');
		await press(control('End campaign', confirm));

		expect(posted).toEqual([
			{
				[WHICH_FORM]: 'supporter-page-end',
				page_id: 'page-maya',
				message: 'Thanks for running this drive.'
			}
		]);
		expect(card('End this campaign?')).toBeNull();
		expect(
			record(root, 'Keep the pantry trucks running').querySelector('.ds-badge')?.textContent
		).toBe('Ended');
	});

	it('displays a 400 field refusal returned by supporter-page-end inside EndConfirm', async () => {
		supporters = {
			...SUPPORTERS,
			pages: [
				{
					id: 'page-maya',
					supporterName: 'Maya Reyes',
					supporterEmail: 'maya@example.org',
					title: 'Keep the pantry trucks running',
					photo: null,
					viewHref: '/f/keep-the-pantry-trucks-7k2p',
					goalMinor: 500_000,
					raisedMinor: 324_000,
					currency: 'USD',
					status: 'live',
					hidden: false,
					endedAt: null,
					endsOn: null,
					endedOn: null
				}
			],
			total: 1
		};
		answers = [
			{
				status: 400,
				refuse: {
					pageId: 'page-maya',
					form: {
						id: 'supporter-page-end',
						result: {
							status: 'error',
							error: { message: ['must be at most 500 characters'] }
						}
					}
				}
			}
		];
		const root = await screen(`${SCREEN}?tab=supporters`);
		const maya = record(root, 'Keep the pantry trucks running');

		await press(control('End', maya));
		const confirm = shown('End this campaign?');
		await press(control('End campaign', confirm));

		expect(confirm.querySelector('[role="alert"]')?.textContent).toBe(
			'must be at most 500 characters'
		);
	});
});

describe('the list', () => {
	const shownIn = (root: HTMLElement, name: string) => {
		const row = record(root, name);
		return {
			badge: row.querySelector('.ds-badge')?.textContent,
			money: [...row.querySelectorAll('.adm-campaign__money')].map((one) => one.textContent),
			bar: row.querySelector('[role="progressbar"]')?.getAttribute('aria-valuetext') ?? null,
			presses: [...row.querySelectorAll('a, button')].map((one) => one.textContent)
		};
	};

	it('draws every state in one list, in the order it was read, with no End, Delete or Publish', async () => {
		const root = await screen();

		expect([...root.querySelectorAll('li h2')].map((h) => h.textContent)).toEqual([
			'Winter coat drive',
			'Spring gala',
			'Giving Tuesday',
			'Flood relief'
		]);
		expect(root.querySelector('details')).toBeNull();
		expect(shownIn(root, 'Winter coat drive')).toEqual({
			badge: 'Published',
			money: ['$3,200 Raised', '$15,000 Goal'],
			bar: '21% of goal',
			presses: ['View', 'Edit']
		});
		expect(shownIn(root, 'Spring gala')).toEqual({
			badge: 'Not published',
			money: ['$0 Raised'],
			bar: null,
			presses: ['Edit']
		});
		expect(shownIn(root, 'Giving Tuesday')).toEqual({
			badge: 'Ended',
			money: ['$6,100 Raised', '$5,000 Goal'],
			bar: '122% of goal',
			presses: ['View', 'Edit']
		});
		expect(shownIn(root, 'Flood relief')).toEqual({
			badge: 'Not published',
			money: ['$40 Raised'],
			bar: null,
			presses: ['Edit']
		});
	});

	it('draws the banner, or a mark in its place, and when it ends', async () => {
		const root = await screen();
		const live = record(root, 'Winter coat drive');
		const draft = record(root, 'Spring gala');

		expect(live.querySelector('img')?.getAttribute('src')).toBe('/media/banner-coats');
		expect(live.textContent).toContain('Ends Dec 31, 2026');
		expect(draft.querySelector('img')).toBeNull();
		expect(draft.querySelector('.ds-avatar svg')).not.toBeNull();
		expect(draft.textContent).toContain('No end date');
	});

	it('opens the public page in a new tab from View, and the editor from Edit', async () => {
		const live = record(await screen(), 'Winter coat drive');

		const view = control('View Winter coat drive in a new tab', live);
		expect(view.getAttribute('href')).toBe('/winter-coat-drive');
		expect(view.getAttribute('target')).toBe('_blank');
		expect(control('Edit Winter coat drive', live).getAttribute('href')).toBe(
			'/admin/campaigns/pg_live'
		);
	});

	it('says there are none yet, with Create campaign in place of New campaign', async () => {
		rows = [];
		const root = await screen();

		expect(root.querySelector('.ds-state-card h2')?.textContent).toBe('No campaigns yet');
		expect(root.textContent).not.toContain('New campaign');

		await press(control('Create campaign', root));
		expect(card('New campaign')).not.toBeNull();
	});
});

describe('New campaign', () => {
	async function opened(): Promise<HTMLDialogElement> {
		const root = await screen();
		await press(control('New campaign', root));
		return shown('New campaign');
	}

	it('keeps its own width on a phone, where the header stretches what it holds', async () => {
		expect(control('New campaign', await screen()).matches('.ds-ph-primary > *')).toBe(false);
	});

	it('posts the name, and nothing else', async () => {
		answers = [{ redirect: `${SCREEN}/pg_new` }];
		const dialog = await opened();

		typeInto(box(dialog, 'name'), 'In memory of Ruth');
		await press(control('Create', dialog));

		expect(posted).toEqual([{ [WHICH_FORM]: 'campaign-create', name: 'In memory of Ruth' }]);
		expect(document.body.textContent).toContain('the editor');
	});

	it('asks for the name alone, with what donors see it as and an empty box', async () => {
		const dialog = await opened();
		const name = box(dialog, 'name');

		expect(dialog.querySelector(`label[for="${name.id}"]`)?.textContent).toBe('Name');
		expect(name.value).toBe('');
		expect(describedBy(name)).toBe('Donors see this as the page’s title. You can change it later.');
		expect(dialog.querySelectorAll('input:not([type="hidden"])')).toHaveLength(1);
	});

	it('refuses a blank name at its box, posting nothing', async () => {
		const dialog = await opened();

		await press(control('Create', dialog));

		expect(posted).toEqual([]);
		const at = box(dialog, 'name');
		expect(document.activeElement).toBe(at);
		expect(at.getAttribute('aria-invalid')).toBe('true');
		expect(describedBy(at)).toContain('required');
	});
});

describe('a press in flight', () => {
	/** the post, pressed a second time while it is still in flight. */
	async function pressedTwice(target: () => HTMLElement): Promise<HTMLElement> {
		await press(target());
		const held = target();
		await press(held);
		return held;
	}

	it.each([
		['while its post is unanswered', 'hang' as const],
		[
			'while the redirect it was answered with loads',
			{ redirect: `${SCREEN}/pg_new`, thenHoldLoads: true }
		]
	])('holds Create %s', async (_, first) => {
		answers = [first];
		await screen(`${SCREEN}?new`);
		typeInto(box(shown('New campaign'), 'name'), 'Winter coat drive');

		const held = await pressedTwice(() => control('Create', shown('New campaign')));

		expect(posted).toHaveLength(1);
		expect(held.getAttribute('aria-disabled')).toBe('true');
	});
});

describe('what the editor’s Delete says on the list it lands on', () => {
	it('says so in a toast and puts focus on the heading', async () => {
		flash = { deleted: true };
		const root = await screen();

		expect(await toasts()).toEqual(['Campaign deleted']);
		expect(document.activeElement).toBe(root.querySelector('h1'));
	});

	it('says nothing and moves nobody when the list is opened with no press behind it', async () => {
		await screen();

		expect(await toasts()).toEqual([]);
		expect(document.activeElement).toBe(document.body);
	});
});
