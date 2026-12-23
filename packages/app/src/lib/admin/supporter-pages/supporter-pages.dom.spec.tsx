import { CONFIRMATION_MS } from '@better-giving/operator/save-state';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Batch } from '$lib/next-batch';
import { tableFiltering } from '$lib/admin/table-filters';
import type { FilterDef } from '$lib/table-filters';
import { WHICH_FORM } from '$lib/forms/definition';
import { type SupporterPageRow, SupporterPages, type SupporterPagesProps } from './supporter-pages';

// the Supporter campaigns tab, mounted over the Campaigns route's read and its answers: the setting for
// the deployer and for a member, a row per status, Hide through its confirm and its note's limit,
// Show again straight off, the moment a landed press says what happened, the empty card by what the
// setting is, and Load more, a batch at a time, across the re-read a press brings.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const page = (
	over: Partial<SupporterPageRow> & Pick<SupporterPageRow, 'id'>
): SupporterPageRow => ({
	supporterName: 'Maya Reyes',
	supporterEmail: 'maya@example.org',
	title: 'Keep the pantry trucks running this winter',
	photo: '/media/photo-truck',
	viewHref: '/f/keep-the-pantry-trucks-7k2p',
	goalMinor: 500_000,
	raisedMinor: 324_000,
	currency: 'USD',
	status: 'live',
	hidden: false,
	endedAt: null,
	...over
});

const MAYA = page({ id: 'page-maya' });
const JO = page({
	id: 'page-jo',
	supporterName: 'Jo Okafor',
	supporterEmail: 'jo@example.org',
	title: 'Birthday pantry drive',
	photo: null,
	viewHref: '/admin/supporter-pages/page-jo/preview',
	goalMinor: 100_000,
	raisedMinor: 31_000,
	hidden: true
});
const DANA = page({
	id: 'page-dana',
	supporterName: 'Dana Whitfield',
	title: 'Holiday meals for 40 families',
	status: 'ended',
	endedAt: '2026-11-03T12:00:00.000Z'
});
const SAM = page({
	id: 'page-sam',
	supporterName: 'Sam Lee',
	title: 'Coat drive',
	status: 'pending'
});

/** the list's one filter, as the Campaigns loader hands it over. */
const STATUS: FilterDef = {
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
};

/** the filter over `search`, each change handed to `go` as the next search. */
const filteredBy = (search = '', go: (next: URLSearchParams) => void = () => {}) =>
	tableFiltering([STATUS], new URLSearchParams(search), go);

function mount(over: Partial<SupporterPagesProps> = {}) {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	const props: SupporterPagesProps = {
		setting: { enabled: true, mayChange: true, pending: false, saved: false, refused: null },
		pages: [MAYA, JO, DANA, SAM],
		total: 4,
		next: null,
		onSaveSetting: () => {},
		onHide: () => {},
		onShow: () => {},
		onLoadMore: async () => null,
		filtering: filteredBy(),
		filtered: false,
		listedUnder: '',
		...over
	};
	act(() => root.render(<SupporterPages {...props} />));
	onTestFinished(() => {
		act(() => root.unmount());
		host.remove();
	});
	return {
		host,
		rerender: (next: Partial<SupporterPagesProps>) => {
			Object.assign(props, next);
			act(() => root.render(<SupporterPages {...props} />));
		}
	};
}

const row = (host: HTMLElement, name: string) =>
	[...host.querySelectorAll('li')].find((li) => li.textContent?.includes(`by ${name} `)) ?? null;
/** each row drawn, by its supporter. */
const names = (host: HTMLElement) =>
	[...host.querySelectorAll('li')].map((li) => /by (.+?) \(/.exec(li.textContent ?? '')?.[1]);
/** Load more's press, in whichever state it stands; null for none. */
const more = (host: HTMLElement) =>
	[...host.querySelectorAll('button')].find((b) =>
		['Load more', 'Loading', 'Couldn’t load more. Try again.'].includes(b.textContent ?? '')
	) ?? null;
const loadMore = async (host: HTMLElement) => {
	const found = more(host);
	if (found === null) throw new Error('no Load more');
	await act(async () => found.click());
};
const press = (host: HTMLElement, name: string) =>
	row(host, name)?.querySelector<HTMLButtonElement>('button') ?? null;
const nameOf = (el: Element | null) =>
	(el?.getAttribute('aria-labelledby') ?? '')
		.split(' ')
		.filter(Boolean)
		.map((id) => document.getElementById(id)?.textContent ?? '')
		.join(' ')
		.replace(/\s+/g, ' ')
		.trim();
const toggle = (host: HTMLElement) => host.querySelector<HTMLInputElement>('input[role="switch"]');
const saveButton = (host: HTMLElement) =>
	[...host.querySelectorAll('button')].find((b) => b.textContent === 'Save') ?? null;
const dialog = () => document.querySelector('dialog');
const dialogButton = (label: string) =>
	[...(dialog()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === label) ?? null;
const statusLine = (host: HTMLElement) =>
	host.querySelector('p.adm-vh[role="status"]')?.textContent;
const bodyOf = (body: FormData | undefined) => Object.fromEntries(body?.entries() ?? []);

/** what the list says aloud: the rows shown or matched, and a load that failed. */
const said = (host: HTMLElement, role: 'status' | 'alert') =>
	host.querySelector(`span.adm-vh[role="${role}"]`)?.textContent;

/** types into a controlled textarea the way a browser does, so react's change handler sees it. */
function type(box: HTMLTextAreaElement, value: string) {
	const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
	act(() => {
		set?.call(box, value);
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

afterEach(() => {
	vi.useRealTimers();
});

describe('the setting', () => {
	it('draws the switch on, read on Save rather than on the flip', () => {
		const onSaveSetting = vi.fn();
		const { host } = mount({ onSaveSetting });
		const sw = toggle(host);

		expect(sw?.checked).toBe(true);
		expect(sw?.disabled).toBe(false);
		expect(nameOf(sw)).toBe('Let supporters start campaigns');
		expect(nameOf(host.querySelector('form'))).toBe('Let supporters start campaigns');
		// the inline row: the switch is inside the row's label, after the words and before the hint.
		const row = sw?.closest('label');
		expect(row?.classList.contains('ds-switch-field-inline')).toBe(true);
		expect([...(row?.children ?? [])].map((child) => child.className)).toEqual([
			'ds-switch-label',
			'ds-switch',
			'ds-switch-hint'
		]);
		expect(saveButton(host)?.getAttribute('aria-disabled')).toBe('true');

		act(() => sw?.click());
		expect(onSaveSetting).not.toHaveBeenCalled();
		expect(sw?.checked).toBe(false);
		expect(saveButton(host)?.hasAttribute('aria-disabled')).toBe(false);

		act(() => saveButton(host)?.click());
		expect(onSaveSetting).toHaveBeenCalledTimes(1);
		expect(bodyOf(onSaveSetting.mock.calls[0]?.[0])).toEqual({ [WHICH_FORM]: 'supporter-setting' });
	});

	it('posts enabled=on when turned back on from off', () => {
		const onSaveSetting = vi.fn();
		const { host } = mount({
			onSaveSetting,
			setting: { enabled: false, mayChange: true, pending: false, saved: false, refused: null }
		});
		expect(toggle(host)?.checked).toBe(false);

		act(() => toggle(host)?.click());
		act(() => saveButton(host)?.click());
		expect(bodyOf(onSaveSetting.mock.calls[0]?.[0])).toEqual({
			[WHICH_FORM]: 'supporter-setting',
			enabled: 'on'
		});
	});

	it('takes the flip back to the stored value once a save lands', () => {
		const { host, rerender } = mount();
		act(() => toggle(host)?.click());
		rerender({
			setting: { enabled: false, mayChange: true, pending: false, saved: true, refused: null }
		});
		expect(toggle(host)?.checked).toBe(false);
		expect(saveButton(host)).toBeNull();
		expect(host.textContent).toContain('Saved');
	});

	it('says a refused save beside the press', () => {
		const { host } = mount({
			setting: {
				enabled: true,
				mayChange: true,
				pending: false,
				saved: false,
				refused: 'Couldn’t save this setting. Try again.'
			}
		});
		expect(host.querySelector('form [role="alert"]')?.textContent).toBe(
			'Couldn’t save this setting. Try again.'
		);
	});

	it('shows a member the switch disabled, with why, and no Save', () => {
		const { host } = mount({
			setting: { enabled: true, mayChange: false, pending: false, saved: false, refused: null }
		});
		const sw = toggle(host);

		expect(sw?.checked).toBe(true);
		expect(sw?.disabled).toBe(true);
		expect(document.getElementById(sw?.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
			'On. Only whoever runs this server can change this.'
		);
		expect(saveButton(host)).toBeNull();
		expect(host.querySelector(`input[name="${WHICH_FORM}"][value="supporter-setting"]`)).toBeNull();
	});

	it('says Off to a member while it is off', () => {
		const { host } = mount({
			setting: { enabled: false, mayChange: false, pending: false, saved: false, refused: null }
		});
		expect(host.textContent).toContain('Off. Only whoever runs this server can change this.');
	});
});

describe('the list', () => {
	it('draws a live row: its photo, its name, who started it, the money, View and Hide', () => {
		const { host } = mount();
		const live = row(host, 'Maya Reyes');

		expect(live?.querySelector('img')?.getAttribute('src')).toBe('/media/photo-truck');
		expect(live?.querySelector('h2')?.textContent).toBe(
			'Keep the pantry trucks running this winter'
		);
		expect(live?.textContent).toContain('by Maya Reyes (maya@example.org)');
		expect(live?.querySelector('.adm-campaign__raised')?.textContent).toBe(
			'$3,240 Raised$5,000 Goal'
		);
		expect(live?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('64');
		expect(live?.querySelector('.ds-badge')?.textContent).toBe('Live');
		expect(live?.querySelector('.ds-badge')?.className).toBe('ds-badge ds-badge-primary');

		const view = live?.querySelector('a');
		expect(view?.textContent).toBe('View');
		expect(view?.getAttribute('href')).toBe('/f/keep-the-pantry-trucks-7k2p');
		expect(view?.getAttribute('target')).toBe('_blank');
		expect(view?.getAttribute('aria-label')).toBe(
			'View Keep the pantry trucks running this winter in a new tab'
		);

		const hide = press(host, 'Maya Reyes');
		expect(hide?.textContent).toBe('Hide');
		expect(nameOf(hide)).toBe('Hide Keep the pantry trucks running this winter');
		expect(hide?.getAttribute('aria-haspopup')).toBe('dialog');
	});

	it('draws a mark in the picture’s place on a campaign with no photo', () => {
		const jo = row(mount().host, 'Jo Okafor');

		expect(jo?.querySelector('img')).toBeNull();
		expect(jo?.querySelector('.ds-avatar svg')).not.toBeNull();
	});

	it('draws a hidden row as Hidden on the warning chip, View to the preview, and Show again', () => {
		const { host } = mount();
		const hidden = row(host, 'Jo Okafor');

		expect(hidden?.querySelector('.ds-badge')?.textContent).toBe('Hidden');
		expect(hidden?.querySelector('.ds-badge-warning')).not.toBeNull();
		expect(hidden?.querySelector('a')?.getAttribute('href')).toBe(
			'/admin/supporter-pages/page-jo/preview'
		);
		const show = press(host, 'Jo Okafor');
		expect(show?.textContent).toBe('Show again');
		expect(nameOf(show)).toBe('Show again Birthday pantry drive');
		expect(show?.hasAttribute('aria-haspopup')).toBe(false);
	});

	it('draws an ended row as Ended and a pending one as Pending, each on a hueless chip', () => {
		const { host } = mount();
		expect(row(host, 'Dana Whitfield')?.querySelector('.ds-badge')?.className).toBe(
			'ds-badge ds-badge-outline'
		);
		expect(row(host, 'Dana Whitfield')?.querySelector('.ds-badge')?.textContent).toBe('Ended');
		expect(row(host, 'Sam Lee')?.querySelector('.ds-badge')?.className).toBe(
			'ds-badge ds-badge-neutral'
		);
		expect(row(host, 'Sam Lee')?.querySelector('.ds-badge')?.textContent).toBe('Pending');
	});

	it('says the day an ended one ended, and no date on the others', () => {
		const { host } = mount();
		expect(row(host, 'Dana Whitfield')?.textContent).toContain('Ended Nov 3, 2026');
		for (const name of ['Maya Reyes', 'Jo Okafor', 'Sam Lee']) {
			expect(row(host, name)?.querySelector('time')).toBeNull();
		}
	});

	it('says whose campaigns these are and what can be done with them, and counts none', () => {
		const { host } = mount();
		expect(host.querySelector('.adm-tablelead')?.textContent).toContain(
			'These are campaigns people started for your nonprofit. You can hide any that shouldn’t be public.'
		);
		expect(host.textContent).not.toContain('4 supporter campaigns');
		expect(host.querySelector('ul[role="list"]')?.getAttribute('aria-label')).toBe(
			'Supporter campaigns'
		);
	});
});

describe('Hide', () => {
	it('opens a confirm on Cancel, quoting the page, and Cancel takes it down unsent', () => {
		const onHide = vi.fn();
		const { host } = mount({ onHide });
		act(() => press(host, 'Maya Reyes')?.click());

		expect(dialog()?.getAttribute('role')).toBe('alertdialog');
		expect(dialog()?.querySelector('h2')?.textContent).toBe('Hide this campaign?');
		expect(dialog()?.querySelector('.adm-quote')?.textContent).toBe(
			'Keep the pantry trucks running this winterMaya Reyes$3,240.00 raised'
		);
		expect(document.activeElement).toBe(dialogButton('Cancel'));
		expect(dialog()?.querySelector('label')?.textContent).toContain('Note for the supporter');

		act(() => dialogButton('Cancel')?.click());
		expect(dialog()).toBeNull();
		expect(onHide).not.toHaveBeenCalled();
	});

	it('posts the page and its note on Hide campaign', () => {
		const onHide = vi.fn();
		const { host } = mount({ onHide });
		act(() => press(host, 'Maya Reyes')?.click());
		const note = dialog()?.querySelector('textarea');
		if (!note) throw new Error('the confirm drew no note box');
		type(note, 'Please replace the photo.');
		act(() => dialogButton('Hide campaign')?.click());

		expect(onHide).toHaveBeenCalledTimes(1);
		expect(onHide.mock.calls[0]?.[0]).toBe('page-maya');
		expect(bodyOf(onHide.mock.calls[0]?.[1])).toEqual({
			[WHICH_FORM]: 'supporter-page-hide',
			page_id: 'page-maya',
			note: 'Please replace the photo.'
		});
	});

	it('refuses a note over 300 characters at the box, sends nothing, and clears once it fits', () => {
		const onHide = vi.fn();
		const { host } = mount({ onHide });
		act(() => press(host, 'Maya Reyes')?.click());
		const note = dialog()?.querySelector('textarea');
		if (!note) throw new Error('the confirm drew no note box');
		type(note, 'x'.repeat(301));
		expect(note.getAttribute('aria-invalid')).toBeNull();

		act(() => dialogButton('Hide campaign')?.click());
		expect(onHide).not.toHaveBeenCalled();
		expect(note.getAttribute('aria-invalid')).toBe('true');
		expect(dialog()?.textContent).toContain('must be at most 300 characters');
		expect(document.activeElement).toBe(note);

		type(note, 'x'.repeat(300));
		expect(note.getAttribute('aria-invalid')).toBeNull();
		act(() => dialogButton('Hide campaign')?.click());
		expect(onHide).toHaveBeenCalledTimes(1);
	});

	it('holds the confirm open with the refusal in it', () => {
		const { host, rerender } = mount();
		act(() => press(host, 'Maya Reyes')?.click());
		act(() => dialogButton('Hide campaign')?.click());
		rerender({ presses: { 'page-maya': { pending: true, outcome: null } } });
		expect(dialogButton('Hide campaign')?.getAttribute('aria-busy')).toBe('true');

		rerender({
			presses: {
				'page-maya': { pending: false, outcome: { refused: 'Couldn’t hide this page. Try again.' } }
			}
		});
		expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe(
			'Couldn’t hide this page. Try again.'
		);
	});

	it('takes the confirm down once the row reads hidden, and says “Hidden from visitors” at the press for a moment', () => {
		vi.useFakeTimers();
		const { host, rerender } = mount();
		act(() => press(host, 'Maya Reyes')?.click());
		act(() => dialogButton('Hide campaign')?.click());
		rerender({ presses: { 'page-maya': { pending: true, outcome: null } } });
		rerender({
			pages: [{ ...MAYA, hidden: true }, JO, DANA, SAM],
			presses: { 'page-maya': { pending: false, outcome: { landed: 'hidden' } } }
		});

		expect(dialog()).toBeNull();
		expect(press(host, 'Maya Reyes')?.textContent).toBe('Hidden from visitors');
		expect(press(host, 'Maya Reyes')?.getAttribute('aria-disabled')).toBe('true');
		expect(statusLine(host)).toBe('Hidden from visitors');

		act(() => vi.advanceTimersByTime(CONFIRMATION_MS));
		expect(press(host, 'Maya Reyes')?.textContent).toBe('Show again');
		expect(statusLine(host)).toBe('');
	});

	it('leaves focus on the row’s press once a landed Hide takes the confirm down', () => {
		const { host, rerender } = mount();
		act(() => press(host, 'Maya Reyes')?.click());
		act(() => dialogButton('Hide campaign')?.click());
		rerender({ presses: { 'page-maya': { pending: true, outcome: null } } });
		rerender({
			pages: [{ ...MAYA, hidden: true }, JO, DANA, SAM],
			presses: { 'page-maya': { pending: false, outcome: { landed: 'hidden' } } }
		});

		expect(dialog()).toBeNull();
		expect(document.activeElement).toBe(press(host, 'Maya Reyes'));
	});
});

describe('Show again', () => {
	it('posts at once, with no confirm', () => {
		const onShow = vi.fn();
		const { host } = mount({ onShow });
		act(() => press(host, 'Jo Okafor')?.click());

		expect(dialog()).toBeNull();
		expect(onShow).toHaveBeenCalledTimes(1);
		expect(onShow.mock.calls[0]?.[0]).toBe('page-jo');
		expect(bodyOf(onShow.mock.calls[0]?.[1])).toEqual({
			[WHICH_FORM]: 'supporter-page-show',
			page_id: 'page-jo'
		});
	});

	it('sends no second press while the first is out', () => {
		const onShow = vi.fn();
		const { host } = mount({ onShow, presses: { 'page-jo': { pending: true, outcome: null } } });
		act(() => press(host, 'Jo Okafor')?.click());
		expect(onShow).not.toHaveBeenCalled();
	});

	it('says a refusal under its press', () => {
		const { host } = mount({
			presses: {
				'page-jo': {
					pending: false,
					outcome: { refused: 'Couldn’t show this page again. Try again.' }
				}
			}
		});
		expect(row(host, 'Jo Okafor')?.querySelector('[role="alert"]')?.textContent).toBe(
			'Couldn’t show this page again. Try again.'
		);
	});

	it('says “Showing again” at the press once it lands', () => {
		const { host, rerender } = mount();
		rerender({
			pages: [MAYA, { ...JO, hidden: false }, DANA, SAM],
			presses: { 'page-jo': { pending: false, outcome: { landed: 'shown' } } }
		});
		expect(press(host, 'Jo Okafor')?.textContent).toBe('Showing again');
		expect(statusLine(host)).toBe('Showing again');
	});
});

describe('nothing listed', () => {
	it('says none yet while the setting is on, and draws no list', () => {
		const { host } = mount({ pages: [] });
		const card = host.querySelector('.ds-state-card');

		expect(host.querySelector('ul')).toBeNull();
		expect(card?.querySelector('.ds-state-card-title')?.textContent).toBe(
			'No supporter campaigns yet'
		);
		expect(card?.querySelector('.ds-state-card-body')?.textContent).toBe(
			'Campaigns people start for your nonprofit will show up here.'
		);
	});

	it('says supporter campaigns are off, and how to turn them on, while the setting is off', () => {
		const { host } = mount({
			pages: [],
			setting: { enabled: false, mayChange: true, pending: false, saved: false, refused: null }
		});
		const card = host.querySelector('.ds-state-card');

		expect(card?.querySelector('.ds-state-card-title')?.textContent).toBe(
			'Supporter campaigns are off'
		);
		expect(card?.querySelector('.ds-state-card-body')?.textContent).toBe(
			'Turn them on above to let supporters start one.'
		);
	});

	it('tells a member it is off without asking them to turn it on', () => {
		const { host } = mount({
			pages: [],
			setting: { enabled: false, mayChange: false, pending: false, saved: false, refused: null }
		});
		const card = host.querySelector('.ds-state-card');

		expect(card?.querySelector('.ds-state-card-title')?.textContent).toBe(
			'Supporter campaigns are off'
		);
		expect(card?.querySelector('.ds-state-card-body')).toBeNull();
	});
});

describe('the Status filter', () => {
	const chips = (host: HTMLElement) =>
		[...host.querySelectorAll('.ds-filter-chip')].map((chip) => chip.textContent);

	it('puts its press over the list', () => {
		const presses = [...mount().host.querySelectorAll('button[data-filter-trigger]')];

		expect(presses.map((f) => f.getAttribute('aria-label') ?? f.textContent)).toEqual([
			'Status filter: All statuses'
		]);
	});

	it('draws a chip for each status the address names, the group named on its first', () => {
		const { host } = mount({ filtering: filteredBy('status=live,ended'), filtered: true });

		expect(chips(host)).toEqual(['Status: Live', 'Ended']);
	});

	it('hands Clear filters an address with no filter on it', () => {
		const went: string[] = [];
		const { host } = mount({
			filtering: filteredBy('tab=supporters&status=ended', (next) => went.push(next.toString())),
			filtered: true
		});

		act(() => host.querySelector<HTMLButtonElement>('[data-clear]')?.click());

		expect(went).toEqual(['tab=supporters']);
	});

	it('announces how many the filters matched, listed or not', () => {
		const { host, rerender } = mount();
		expect(said(host, 'status')).toBe('');

		const narrowed = { filtering: filteredBy('status=live'), filtered: true };
		rerender({ ...narrowed, pages: [MAYA], total: 60, next: 'after-maya', listedUnder: 'live' });
		expect(said(host, 'status')).toBe('60 supporter campaigns match these filters');

		rerender({ pages: [DANA], total: 1, next: null, listedUnder: 'ended' });
		expect(said(host, 'status')).toBe('1 supporter campaign matches these filters');
	});

	it('keeps the filter and its chip where it matched nothing', () => {
		const { host } = mount({
			pages: [],
			total: 0,
			filtering: filteredBy('status=pending'),
			filtered: true
		});

		expect(host.querySelector('.ds-state-card')).toBeNull();
		expect(host.querySelector('button[data-filter-trigger]')).not.toBeNull();
		expect(chips(host)).toEqual(['Status: Pending']);
		expect(host.querySelector('.adm-table__note')?.textContent).toBe(
			'No supporter campaigns match these filters.'
		);
	});

	it('starts the rows Load more brought over when the filter changes', async () => {
		const onLoadMore = vi.fn(async () => ({ rows: [DANA], total: 3, next: 'after-dana' }));
		const { host, rerender } = mount({ pages: [MAYA, JO], total: 3, next: 'after-jo', onLoadMore });
		await loadMore(host);
		expect(names(host)).toEqual(['Maya Reyes', 'Jo Okafor', 'Dana Whitfield']);

		rerender({
			pages: [SAM],
			total: 2,
			next: 'after-sam',
			filtering: filteredBy('status=pending'),
			filtered: true,
			listedUnder: 'status=pending'
		});
		expect(names(host)).toEqual(['Sam Lee']);

		await loadMore(host);
		expect(onLoadMore).toHaveBeenLastCalledWith('after-sam');
	});
});

describe('Load more', () => {
	const PRIYA = page({
		id: 'page-priya',
		supporterName: 'Priya Shah',
		title: 'Run for rent relief'
	});
	const NEW = page({ id: 'page-new', supporterName: 'Lee Park', title: 'Fresh start' });
	const paged = (over: Partial<SupporterPagesProps> = {}) =>
		mount({ pages: [MAYA, JO], total: 5, next: 'after-jo', ...over });

	it('stands only while there are more to load', () => {
		expect(more(mount().host)).toBeNull();
		expect(more(paged().host)?.textContent).toBe('Load more');
	});

	it('loads the next batch after the cursor and appends it', async () => {
		const onLoadMore = vi.fn(async () => ({ rows: [DANA, SAM], total: 6, next: 'after-sam' }));
		const { host } = paged({ onLoadMore });
		await loadMore(host);
		expect(onLoadMore).toHaveBeenCalledExactlyOnceWith('after-jo');
		expect(names(host)).toEqual(['Maya Reyes', 'Jo Okafor', 'Dana Whitfield', 'Sam Lee']);
		await loadMore(host);
		expect(onLoadMore).toHaveBeenLastCalledWith('after-sam');
	});

	it('says how many are shown once a load lands, and nothing before it', async () => {
		const onLoadMore = async () => ({ rows: [DANA, SAM], total: 5, next: 'after-sam' });
		const { host } = paged({ onLoadMore });
		expect(said(host, 'status')).toBe('');

		await loadMore(host);

		expect(said(host, 'status')).toBe('4 supporter campaigns shown');
		expect(said(host, 'alert')).toBe('');
	});

	it('takes the press away at the last batch and puts focus on the first control of the first row it brought', async () => {
		const onLoadMore = vi.fn(async () => ({ rows: [DANA, SAM, PRIYA], total: 5, next: null }));
		const { host } = paged({ onLoadMore });
		await loadMore(host);
		expect(more(host)).toBeNull();
		expect(document.activeElement).toBe(
			row(host, 'Dana Whitfield')?.querySelector('a[href], button')
		);
	});

	it('keeps the press and the rows when a load fails, says so, and tries again', async () => {
		const onLoadMore = vi
			.fn<(after: string) => Promise<Batch<SupporterPageRow> | null>>()
			.mockResolvedValueOnce(null)
			.mockResolvedValueOnce({ rows: [DANA, SAM, PRIYA], total: 5, next: null });
		const { host } = paged({ onLoadMore });
		await loadMore(host);
		expect(names(host)).toEqual(['Maya Reyes', 'Jo Okafor']);
		expect(more(host)?.textContent).toBe('Couldn’t load more. Try again.');
		expect(said(host, 'alert')).toBe('Couldn’t load more. Try again.');
		expect(said(host, 'status')).toBe('');
		await loadMore(host);
		expect(said(host, 'alert')).toBe('');
		expect(onLoadMore).toHaveBeenLastCalledWith('after-jo');
		expect(names(host)).toHaveLength(5);
	});

	it('closes the press while a load is out, so a second press asks nothing', async () => {
		let answer: (batch: Batch<SupporterPageRow>) => void = () => {};
		const onLoadMore = vi.fn(
			() =>
				new Promise<Batch<SupporterPageRow> | null>((resolve) => {
					answer = resolve;
				})
		);
		const { host } = paged({ onLoadMore });
		await loadMore(host);
		expect(more(host)?.getAttribute('aria-disabled')).toBe('true');
		expect(more(host)?.getAttribute('aria-busy')).toBe('true');
		await loadMore(host);
		expect(onLoadMore).toHaveBeenCalledOnce();
		await act(async () => answer({ rows: [DANA], total: 5, next: 'after-dana' }));
		expect(more(host)?.hasAttribute('aria-disabled')).toBe(false);
	});

	it('keeps the rows and the cursor it brought across the re-read a press brings, each page once', async () => {
		const onLoadMore = vi.fn(async () => ({ rows: [DANA, SAM], total: 5, next: 'after-sam' }));
		const { host, rerender } = paged({ onLoadMore });
		await loadMore(host);
		// the re-read after a press: Maya hidden, and a page started since pushing Jo past the first batch.
		rerender({ pages: [NEW, { ...MAYA, hidden: true }], total: 6, next: 'after-maya' });
		expect(names(host)).toEqual([
			'Lee Park',
			'Maya Reyes',
			'Jo Okafor',
			'Dana Whitfield',
			'Sam Lee'
		]);
		expect(press(host, 'Maya Reyes')?.textContent).toBe('Show again');
		await loadMore(host);
		expect(onLoadMore).toHaveBeenLastCalledWith('after-sam');
	});

	it('keeps a first-batch row hidden once a later re-read pushes it past the first batch', async () => {
		const shownJo = { ...JO, hidden: false, viewHref: '/f/birthday-pantry-drive-3m9c' };
		const { host, rerender } = paged({
			pages: [MAYA, shownJo],
			onLoadMore: async () => ({ rows: [DANA, SAM], total: 5, next: 'after-sam' })
		});
		await loadMore(host);
		act(() => press(host, 'Jo Okafor')?.click());
		act(() => dialogButton('Hide campaign')?.click());
		rerender({ presses: { 'page-jo': { pending: true, outcome: null } } });
		vi.useFakeTimers();
		rerender({
			pages: [MAYA, JO],
			presses: { 'page-jo': { pending: false, outcome: { landed: 'hidden' } } }
		});
		act(() => vi.advanceTimersByTime(CONFIRMATION_MS));
		// saving the setting re-reads the list, and a page started since pushes Jo out.
		rerender({ pages: [NEW, MAYA], total: 6, next: 'after-maya', presses: {} });
		expect(names(host)).toEqual([
			'Lee Park',
			'Maya Reyes',
			'Jo Okafor',
			'Dana Whitfield',
			'Sam Lee'
		]);
		expect(row(host, 'Jo Okafor')?.textContent).toContain('Hidden');
		expect(press(host, 'Jo Okafor')?.textContent).toBe('Show again');
		expect(row(host, 'Jo Okafor')?.querySelector('a')?.getAttribute('href')).toBe(
			'/admin/supporter-pages/page-jo/preview'
		);
	});

	it('takes Show again on a row it brought, and draws the row shown once that lands', async () => {
		const onShow = vi.fn();
		const hiddenDana = {
			...DANA,
			hidden: true,
			viewHref: '/admin/supporter-pages/page-dana/preview'
		};
		const { host, rerender } = paged({
			onShow,
			onLoadMore: async () => ({ rows: [hiddenDana], total: 3, next: null })
		});
		await loadMore(host);
		act(() => press(host, 'Dana Whitfield')?.click());
		expect(onShow.mock.calls[0]?.[0]).toBe('page-dana');
		expect(bodyOf(onShow.mock.calls[0]?.[1])).toMatchObject({ page_id: 'page-dana' });
		rerender({ presses: { 'page-dana': { pending: true, outcome: null } } });
		// the re-read reaches only the first batch, so Dana's row is redrawn by the landing.
		rerender({
			pages: [MAYA, JO],
			presses: { 'page-dana': { pending: false, outcome: { landed: 'shown' } } }
		});
		expect(press(host, 'Dana Whitfield')?.textContent).toBe('Showing again');
		expect(statusLine(host)).toBe('Showing again');
		expect(row(host, 'Dana Whitfield')?.textContent).not.toContain('Hidden');
	});

	it('takes Hide on a row it brought through its confirm, which comes down once that lands', async () => {
		const onHide = vi.fn();
		const { host, rerender } = paged({
			onHide,
			onLoadMore: async () => ({ rows: [DANA], total: 3, next: null })
		});
		await loadMore(host);
		act(() => {
			press(host, 'Dana Whitfield')?.focus();
			press(host, 'Dana Whitfield')?.click();
		});
		act(() => dialogButton('Hide campaign')?.click());
		expect(onHide.mock.calls[0]?.[0]).toBe('page-dana');
		rerender({ presses: { 'page-dana': { pending: true, outcome: null } } });
		rerender({
			pages: [MAYA, JO],
			presses: { 'page-dana': { pending: false, outcome: { landed: 'hidden' } } }
		});
		expect(dialog()).toBeNull();
		expect(press(host, 'Dana Whitfield')?.textContent).toBe('Hidden from visitors');
		expect(row(host, 'Dana Whitfield')?.textContent).toContain('Hidden');
		expect(row(host, 'Dana Whitfield')?.querySelector('a')?.getAttribute('href')).toBe(
			'/admin/supporter-pages/page-dana/preview'
		);
		expect(document.activeElement).toBe(press(host, 'Dana Whitfield'));
	});
});
