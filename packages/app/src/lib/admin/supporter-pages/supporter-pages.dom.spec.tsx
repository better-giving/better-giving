import { CONFIRMATION_MS } from '@better-giving/operator/save-state';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Batch } from '$lib/next-batch';
import { tableFiltering } from '$lib/admin/table-filters';
import type { FilterDef } from '$lib/table-filters';
import { WHICH_FORM } from '$lib/forms/definition';
import { type SupporterPageRow, SupporterPages, type SupporterPagesProps } from './supporter-pages';

// the Supporter campaigns tab, mounted over the Campaigns route's read and its answers: a row per status, Hide through its confirm and its note's limit,
// Show again straight off, the moment a landed press says what happened, the empty card by whether
// supporters may start one, and Load more, a batch at a time, across the re-read a press brings.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const page = (
	over: Partial<SupporterPageRow> & Pick<SupporterPageRow, 'id'>
): SupporterPageRow => ({
	supporterName: 'Maya Reyes',
	supporterEmail: 'maya@example.org',
	title: 'Keep the pantry trucks running this winter',
	photo: '/media/photo-truck',
	publicHref: '/f/keep-the-pantry-trucks-7k2p',
	goalMinor: 500_000,
	raisedMinor: 324_000,
	currency: 'USD',
	status: 'live',
	hidden: false,
	endedAt: null,
	...over
});

const ENDED = {
	landed: 'ended',
	endedAt: '2026-11-04T01:00:00.000Z',
	endedOn: '2026-11-03'
} as const;
const MAYA = page({ id: 'page-maya' });
const JO = page({
	id: 'page-jo',
	supporterName: 'Jo Okafor',
	supporterEmail: 'jo@example.org',
	title: 'Birthday pantry drive',
	photo: null,
	publicHref: '/f/birthday-pantry-drive-3m9c',
	goalMinor: 100_000,
	raisedMinor: 31_000,
	hidden: true
});
const DANA = page({
	id: 'page-dana',
	supporterName: 'Dana Whitfield',
	title: 'Holiday meals for 40 families',
	publicHref: '/f/holiday-meals-for-40-families-9k2p',
	status: 'ended',
	endedAt: '2026-11-03T12:00:00.000Z'
});
const SAM = page({
	id: 'page-sam',
	supporterName: 'Sam Lee',
	title: 'Coat drive',
	publicHref: null,
	status: 'pending'
});
const PRIYA = page({
	id: 'page-priya',
	supporterName: 'Priya Shah',
	title: 'Run for rent relief',
	publicHref: '/f/run-for-rent-relief-1a2b'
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
		enabled: true,
		setting: null,
		pages: [MAYA, JO, DANA, SAM],
		total: 4,
		next: null,
		onHide: () => {},
		onShow: () => {},
		onEnd: () => {},
		onLoadMore: async () => null,
		filtering: filteredBy(),
		filtered: false,
		listedUnder: '',
		...over
	};
	const draw = () =>
		act(() =>
			root.render(
				<MemoryRouter>
					<SupporterPages {...props} />
				</MemoryRouter>
			)
		);
	draw();
	onTestFinished(() => {
		act(() => root.unmount());
		host.remove();
	});
	return {
		host,
		rerender: (next: Partial<SupporterPagesProps>) => {
			Object.assign(props, next);
			draw();
		}
	};
}

const supporter = (li: HTMLElement) =>
	[...li.querySelectorAll('span')]
		.find((span) => span.textContent?.startsWith('by '))
		?.textContent?.slice(3);
const row = (host: HTMLElement, name: string) =>
	[...host.querySelectorAll('li')].find((li) => supporter(li) === name) ?? null;
/** each row drawn, by its supporter. */
const names = (host: HTMLElement) => [...host.querySelectorAll('li')].map(supporter);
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
const endPress = (host: HTMLElement, name: string) =>
	[...(row(host, name)?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
		(b) => b.textContent === 'End'
	) ?? null;
const nameOf = (el: Element | null) =>
	(el?.getAttribute('aria-labelledby') ?? '')
		.split(' ')
		.filter(Boolean)
		.map((id) => document.getElementById(id)?.textContent ?? '')
		.join(' ')
		.replace(/\s+/g, ' ')
		.trim();
const dialog = () => document.querySelector('dialog');
const dialogButton = (label: string) =>
	[...(dialog()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === label) ?? null;
const statusLine = (host: HTMLElement) =>
	host.querySelector('p.adm-vh[role="status"]')?.textContent;
const bodyOf = (body: FormData | undefined) => Object.fromEntries(body?.entries() ?? []);

function expectPendingDialogToStayOpen() {
	const cancel = dialogButton('Cancel');
	expect(cancel?.getAttribute('aria-disabled')).toBe('true');
	act(() => cancel?.click());
	expect(dialog()).not.toBeNull();

	const key = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
	act(() => {
		dialog()?.dispatchEvent(key);
	});
	expect(key.defaultPrevented).toBe(true);
	expect(dialog()).not.toBeNull();

	const dismiss = new Event('cancel', { cancelable: true });
	act(() => {
		dialog()?.dispatchEvent(dismiss);
	});
	expect(dismiss.defaultPrevented).toBe(true);
	expect(dialog()).not.toBeNull();
}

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

describe('the list', () => {
	it('draws a live row: its photo, its name, who started it, the money, View and Hide', () => {
		const { host } = mount();
		const live = row(host, 'Maya Reyes');

		expect(live?.querySelector('img')?.getAttribute('src')).toBe('/media/photo-truck');
		expect(live?.querySelector('h2')?.textContent).toBe(
			'Keep the pantry trucks running this winter'
		);
		expect(live?.textContent).toContain('by Maya Reyes');
		expect(live?.textContent).toContain('maya@example.org');
		expect(live?.querySelector('.adm-campaign__raised')?.textContent).toBe(
			'$3,240 Raised$5,000 Goal'
		);
		expect(live?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('64');
		expect(live?.querySelector('.ds-badge')?.textContent).toBe('Live');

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

		const end = endPress(host, 'Maya Reyes');
		expect(end?.textContent).toBe('End');
		expect(nameOf(end)).toBe('End Keep the pantry trucks running this winter');
		expect(end?.getAttribute('aria-haspopup')).toBe('dialog');
		expect([...(live?.querySelectorAll('a, button') ?? [])].map((el) => el.textContent)).toEqual([
			'View',
			'Hide',
			'End'
		]);
	});

	it('omits Goal and the progress bar for a campaign with no goal', () => {
		const openEnded = page({
			id: 'page-open',
			supporterName: 'Tessa Brooks',
			title: 'Ongoing pantry fund',
			goalMinor: null,
			raisedMinor: 12_500
		});
		const { host } = mount({ pages: [openEnded], total: 1 });
		const item = row(host, 'Tessa Brooks');
		expect(item?.querySelector('[role="progressbar"]')).toBeNull();
		expect(item?.textContent).toContain('$125 Raised');
		expect(item?.textContent).not.toContain('Goal');
	});

	it('shows End only on live rows, never on pending or ended rows', () => {
		const { host } = mount();
		expect(endPress(host, 'Maya Reyes')).not.toBeNull();
		expect(endPress(host, 'Jo Okafor')).not.toBeNull();
		expect(endPress(host, 'Dana Whitfield')).toBeNull();
		expect(endPress(host, 'Sam Lee')).toBeNull();
	});

	it('draws a mark in the picture’s place on a campaign with no photo', () => {
		const jo = row(mount().host, 'Jo Okafor');

		expect(jo?.querySelector('img')).toBeNull();
		expect(jo?.querySelector('.ds-avatar svg')).not.toBeNull();
	});

	it('draws a hidden row as Hidden, View to the preview, and Show again', () => {
		const { host } = mount();
		const hidden = row(host, 'Jo Okafor');

		expect(hidden?.querySelector('.ds-badge')?.textContent).toBe('Hidden');
		expect(hidden?.querySelector('a')?.getAttribute('href')).toBe(
			'/admin/supporter-pages/page-jo/preview'
		);
		const show = press(host, 'Jo Okafor');
		expect(show?.textContent).toBe('Show again');
		expect(nameOf(show)).toBe('Show again Birthday pantry drive');
		expect(show?.hasAttribute('aria-haspopup')).toBe(false);
	});

	it('keeps View on the staff preview when a campaign ended before publication', () => {
		const { host } = mount({ pages: [{ ...DANA, publicHref: null }], total: 1 });
		expect(row(host, 'Dana Whitfield')?.querySelector('a')?.getAttribute('href')).toBe(
			'/admin/supporter-pages/page-dana/preview'
		);
	});

	it('draws an ended row as Ended and a pending one as Pending', () => {
		const { host } = mount();
		expect(row(host, 'Dana Whitfield')?.querySelector('.ds-badge')?.textContent).toBe('Ended');
		expect(row(host, 'Sam Lee')?.querySelector('.ds-badge')?.textContent).toBe('Pending');
	});

	it('says the day an ended one ended, and shows Ends on a live row with a planned end date', () => {
		const planned = page({
			id: 'page-planned',
			supporterName: 'Priya Nair',
			title: 'Spring shelter run',
			endsOn: '2027-03-01'
		});
		const expired = page({
			id: 'page-expired',
			supporterName: 'Nadia Chen',
			title: 'Winter drive',
			status: 'ended',
			endedAt: null,
			endedOn: '2027-01-15'
		});
		const { host } = mount({ pages: [MAYA, JO, DANA, SAM, planned, expired], total: 6 });
		expect(row(host, 'Dana Whitfield')?.textContent).toContain('Ended Nov 3, 2026');
		expect(row(host, 'Priya Nair')?.textContent).toContain('Ends Mar 1, 2027');
		expect(row(host, 'Nadia Chen')?.textContent).toContain('Ended Jan 15, 2027');
		for (const name of ['Maya Reyes', 'Jo Okafor', 'Sam Lee']) {
			expect(row(host, name)?.querySelector('time')).toBeNull();
		}
	});

	it('names the list for screen readers', () => {
		const { host } = mount();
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

	it('offers no note on an ended campaign, whose supporter has no screen to read it on', () => {
		const onHide = vi.fn();
		const { host } = mount({ onHide });
		act(() => press(host, 'Dana Whitfield')?.click());
		expect(dialog()?.querySelector('textarea')).toBeNull();
		act(() => dialogButton('Hide campaign')?.click());
		expect(bodyOf(onHide.mock.calls[0]?.[1])).toEqual({
			[WHICH_FORM]: 'supporter-page-hide',
			page_id: 'page-dana',
			note: ''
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

	it('locks the note and holds Hide open while pending, then allows edits on refusal', () => {
		const onHide = vi.fn();
		const { host, rerender } = mount({ onHide });
		act(() => press(host, 'Maya Reyes')?.click());
		const note = dialog()?.querySelector('textarea');
		if (!note) throw new Error('the confirm drew no note box');
		type(note, 'Please replace the photo.');
		act(() => dialogButton('Hide campaign')?.click());
		rerender({ presses: { 'page-maya': { pending: true, outcome: null } } });
		expect(note.readOnly).toBe(true);
		expect(dialogButton('Hide campaign')?.getAttribute('aria-busy')).toBe('true');
		expectPendingDialogToStayOpen();

		rerender({
			presses: {
				'page-maya': {
					pending: false,
					outcome: { kind: 'hide', refused: 'Couldn’t hide this page. Try again.' }
				}
			}
		});
		expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe(
			'Couldn’t hide this page. Try again.'
		);
		expect(note.readOnly).toBe(false);
		expect(note.value).toBe('Please replace the photo.');
		type(note, 'Please replace the cover photo.');
		act(() => dialogButton('Hide campaign')?.click());
		expect(bodyOf(onHide.mock.calls[1]?.[1]).note).toBe('Please replace the cover photo.');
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
					outcome: { kind: 'show', refused: 'Couldn’t show this page again. Try again.' }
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

describe('End', () => {
	it('opens a confirm on Cancel with optional message, posts on End campaign, and closes on Cancel', () => {
		const onEnd = vi.fn();
		const { host } = mount({ onEnd });
		act(() => endPress(host, 'Maya Reyes')?.click());

		expect(dialog()?.getAttribute('role')).toBe('alertdialog');
		expect(dialog()?.querySelector('h2')?.textContent).toBe('End this campaign?');
		expect(dialog()?.textContent).toContain('Keep the pantry trucks running this winter');
		expect(dialog()?.textContent).toContain(
			'This campaign won’t accept any more gifts and can’t be reopened.'
		);
		expect(dialog()?.textContent).toContain('We’ll email Maya Reyes.');
		expect(dialog()?.querySelector('label')?.textContent).toContain('Message');
		expect(document.activeElement).toBe(dialogButton('Cancel'));

		act(() => dialogButton('Cancel')?.click());
		expect(dialog()).toBeNull();
		expect(onEnd).not.toHaveBeenCalled();

		act(() => endPress(host, 'Maya Reyes')?.click());
		const message = dialog()?.querySelector('textarea');
		if (!message) throw new Error('the confirm drew no message box');
		type(message, 'Thank you for running this drive.');
		act(() => dialogButton('End campaign')?.click());

		expect(onEnd).toHaveBeenCalledTimes(1);
		expect(onEnd.mock.calls[0]?.[0]).toBe('page-maya');
		expect(bodyOf(onEnd.mock.calls[0]?.[1])).toEqual({
			[WHICH_FORM]: 'supporter-page-end',
			page_id: 'page-maya',
			message: 'Thank you for running this drive.'
		});
	});

	it('refuses a message over 500 characters at the box and sends nothing', () => {
		const onEnd = vi.fn();
		const { host } = mount({ onEnd });
		act(() => endPress(host, 'Maya Reyes')?.click());
		const message = dialog()?.querySelector('textarea');
		if (!message) throw new Error('the confirm drew no message box');
		type(message, 'x'.repeat(501));
		expect(message.getAttribute('aria-invalid')).toBeNull();

		act(() => dialogButton('End campaign')?.click());
		expect(onEnd).not.toHaveBeenCalled();
		expect(message.getAttribute('aria-invalid')).toBe('true');
		expect(dialog()?.textContent).toContain('must be at most 500 characters');
		expect(document.activeElement).toBe(message);

		type(message, 'x'.repeat(500));
		expect(message.getAttribute('aria-invalid')).toBeNull();
		act(() => dialogButton('End campaign')?.click());
		expect(onEnd).toHaveBeenCalledTimes(1);
	});

	it('keeps the confirm open on refusal, and closes it once ended while restoring focus to Hide', () => {
		const { host, rerender } = mount();
		act(() => endPress(host, 'Maya Reyes')?.click());
		act(() => dialogButton('End campaign')?.click());
		rerender({
			presses: {
				'page-maya': {
					pending: false,
					outcome: { kind: 'end', refused: 'Couldn’t end this campaign.' }
				}
			}
		});
		expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe(
			'Couldn’t end this campaign.'
		);

		rerender({
			pages: [{ ...MAYA, status: 'ended' }, JO, DANA, SAM],
			presses: { 'page-maya': { pending: false, outcome: ENDED } }
		});
		expect(dialog()).toBeNull();
		expect(endPress(host, 'Maya Reyes')).toBeNull();
		expect(press(host, 'Maya Reyes')?.textContent).toBe('Hide');
		expect(statusLine(host)).toBe('Campaign ended');
		expect(document.activeElement).toBe(press(host, 'Maya Reyes'));
	});

	it('announces the end of the only Live match and returns focus to the status filter', () => {
		const { host, rerender } = mount({
			pages: [MAYA],
			total: 1,
			filtered: true,
			filtering: filteredBy('status=live'),
			listedUnder: 'status=live'
		});
		const opener = endPress(host, 'Maya Reyes');
		opener?.focus();
		act(() => opener?.click());
		act(() => dialogButton('End campaign')?.click());
		rerender({
			pages: [],
			total: 0,
			presses: { [MAYA.id]: { pending: false, outcome: ENDED } }
		});
		expect(dialog()).toBeNull();
		expect(row(host, 'Maya Reyes')).toBeNull();
		expect(statusLine(host)).toBe('Campaign ended');
		expect(said(host, 'status')).toBe('0 supporter campaigns match these filters');
		expect(document.activeElement).toBe(host.querySelector('[data-filter-trigger="status"]'));
	});

	it('removes an ended Live match after Load more, retaining other loaded campaigns and the revised count', async () => {
		const priya = page({ id: 'page-priya', supporterName: 'Priya Shah' });
		const { host, rerender } = mount({
			pages: [MAYA],
			total: 3,
			filtered: true,
			filtering: filteredBy('status=live'),
			listedUnder: 'status=live',
			next: 'after-maya',
			onLoadMore: async () => ({ rows: [JO, priya], total: 3, next: null })
		});
		await loadMore(host);
		const opener = endPress(host, 'Priya Shah');
		opener?.focus();
		act(() => opener?.click());
		act(() => dialogButton('End campaign')?.click());
		rerender({
			total: 2,
			presses: { [priya.id]: { pending: false, outcome: ENDED } }
		});
		expect(dialog()).toBeNull();
		expect(names(host)).toEqual(['Maya Reyes', 'Jo Okafor']);
		expect(statusLine(host)).toBe('Campaign ended');
		expect(said(host, 'status')).toBe('2 supporter campaigns match these filters');
		expect(document.activeElement).toBe(host.querySelector('[data-filter-trigger="status"]'));
	});

	it('shows the calendar day the campaign ended on a row brought by Load more', async () => {
		const onEnd = vi.fn();
		const { host, rerender } = mount({
			pages: [MAYA, JO],
			total: 3,
			next: 'after-jo',
			onEnd,
			onLoadMore: async () => ({ rows: [PRIYA], total: 3, next: null })
		});
		await loadMore(host);
		act(() => endPress(host, 'Priya Shah')?.click());
		act(() => dialogButton('End campaign')?.click());
		expect(onEnd).toHaveBeenCalledTimes(1);
		rerender({
			pages: [MAYA, JO],
			presses: { 'page-priya': { pending: false, outcome: ENDED } }
		});
		expect(dialog()).toBeNull();
		expect(endPress(host, 'Priya Shah')).toBeNull();
		expect(row(host, 'Priya Shah')?.querySelector('.ds-badge')?.textContent).toBe('Ended');
		expect(row(host, 'Priya Shah')?.textContent).toContain('Ended Nov 3, 2026');
		expect(row(host, 'Priya Shah')?.querySelector('a')?.getAttribute('href')).toBe(
			'/f/run-for-rent-relief-1a2b'
		);
		expect(statusLine(host)).toBe('Campaign ended');
	});

	it('keeps a Load-more row hidden with its preview link after hiding and then ending it', async () => {
		const onHide = vi.fn();
		const onEnd = vi.fn();
		const { host, rerender } = mount({
			pages: [MAYA, JO],
			total: 3,
			next: 'after-jo',
			onHide,
			onEnd,
			onLoadMore: async () => ({ rows: [PRIYA], total: 3, next: null })
		});
		vi.useFakeTimers();
		await loadMore(host);
		act(() => press(host, 'Priya Shah')?.click());
		act(() => dialogButton('Hide campaign')?.click());
		expect(onHide).toHaveBeenCalledTimes(1);
		rerender({
			pages: [MAYA, JO],
			presses: { 'page-priya': { pending: false, outcome: { landed: 'hidden' } } }
		});
		act(() => vi.advanceTimersByTime(CONFIRMATION_MS));
		expect(press(host, 'Priya Shah')?.textContent).toBe('Show again');
		expect(row(host, 'Priya Shah')?.querySelector('a')?.getAttribute('href')).toBe(
			'/admin/supporter-pages/page-priya/preview'
		);

		act(() => endPress(host, 'Priya Shah')?.click());
		act(() => dialogButton('End campaign')?.click());
		expect(onEnd).toHaveBeenCalledTimes(1);
		rerender({
			pages: [MAYA, JO],
			presses: { 'page-priya': { pending: false, outcome: ENDED } }
		});
		expect(dialog()).toBeNull();
		expect(press(host, 'Priya Shah')?.textContent).toBe('Show again');
		expect(row(host, 'Priya Shah')?.querySelector('a')?.getAttribute('href')).toBe(
			'/admin/supporter-pages/page-priya/preview'
		);
		expect(endPress(host, 'Priya Shah')).toBeNull();
		expect(statusLine(host)).toBe('Campaign ended');
		rerender({ pages: [MAYA, JO], presses: {} });
		expect(row(host, 'Priya Shah')?.querySelector('a')?.getAttribute('href')).toBe(
			'/admin/supporter-pages/page-priya/preview'
		);
		expect(endPress(host, 'Priya Shah')).toBeNull();
		expect(press(host, 'Priya Shah')?.textContent).toBe('Show again');
	});

	it('locks the message and holds End open while pending, then allows edits on refusal', () => {
		const onEnd = vi.fn();
		const { host, rerender } = mount({ onEnd });
		act(() => endPress(host, 'Maya Reyes')?.click());
		const message = dialog()?.querySelector('textarea');
		if (!message) throw new Error('the confirm drew no message box');
		type(message, 'Thank you for running this drive.');
		act(() => dialogButton('End campaign')?.click());
		expect(onEnd).toHaveBeenCalledTimes(1);

		rerender({ presses: { 'page-maya': { pending: true, outcome: null } } });
		expect(message.readOnly).toBe(true);
		const commit = dialogButton('End campaign');
		expect(commit?.getAttribute('aria-busy')).toBe('true');
		expect(commit?.getAttribute('aria-disabled')).toBe('true');
		expect(endPress(host, 'Maya Reyes')?.getAttribute('aria-disabled')).toBe('true');

		act(() => commit?.click());
		expect(onEnd).toHaveBeenCalledTimes(1);
		expectPendingDialogToStayOpen();

		rerender({
			presses: {
				'page-maya': {
					pending: false,
					outcome: { kind: 'end', refused: 'Couldn’t end this campaign.' }
				}
			}
		});
		expect(message.readOnly).toBe(false);
		expect(message.value).toBe('Thank you for running this drive.');
		type(message, 'Thank you for running the winter drive.');
		act(() => dialogButton('End campaign')?.click());
		expect(bodyOf(onEnd.mock.calls[1]?.[1]).message).toBe(
			'Thank you for running the winter drive.'
		);
	});

	it.each([MAYA, JO])(
		'keeps a refused End off the row and clears it on reopen for $supporterName',
		({ id, supporterName }) => {
			const { host, rerender } = mount();
			act(() => endPress(host, supporterName)?.click());
			act(() => dialogButton('End campaign')?.click());
			rerender({
				presses: {
					[id]: { pending: false, outcome: { kind: 'end', refused: 'Couldn’t end this campaign.' } }
				}
			});
			expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe(
				'Couldn’t end this campaign.'
			);

			act(() => dialogButton('Cancel')?.click());
			expect(dialog()).toBeNull();
			expect(row(host, supporterName)?.textContent).not.toContain('Couldn’t end this campaign.');
			expect(press(host, supporterName)?.getAttribute('aria-describedby')).toBeNull();

			act(() => endPress(host, supporterName)?.click());
			expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe('');
		}
	);
});

describe('nothing listed', () => {
	it('says none yet while supporters may start one, and draws no list', () => {
		const { host } = mount({ pages: [] });

		expect(host.querySelector('ul')).toBeNull();
		expect(host.textContent).toContain('No supporter campaigns yet.');
	});

	it('still lists the campaigns people started once they are off', () => {
		const { host } = mount({ enabled: false });

		expect(host.querySelectorAll('ul > li')).toHaveLength(4);
	});
});

describe('the Status filter', () => {
	const chips = (host: HTMLElement) =>
		[...host.querySelectorAll('.ds-filter-chip')].map((chip) => chip.textContent);

	it('names the filter and announces the selected status', () => {
		const { host } = mount({ filtering: filteredBy('status=live'), filtered: true });
		const button = host.querySelector('button[data-filter-trigger]');
		expect(button?.getAttribute('aria-label')).toBe('Filter by status');
		expect(button?.getAttribute('aria-description')).toBe('Status filter: Live');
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
		const shownJo = { ...JO, hidden: false };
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
		// a press re-reads the list, and a page started since pushes Jo out.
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

	it('restores the public View link after hiding and showing a live campaign it loaded', async () => {
		const onHide = vi.fn();
		const onShow = vi.fn();
		const { host, rerender } = paged({
			onHide,
			onShow,
			onLoadMore: async () => ({ rows: [PRIYA], total: 3, next: null })
		});
		const view = () => row(host, 'Priya Shah')?.querySelector('a')?.getAttribute('href');
		vi.useFakeTimers();
		await loadMore(host);
		expect(view()).toBe('/f/run-for-rent-relief-1a2b');
		act(() => press(host, 'Priya Shah')?.click());
		act(() => dialogButton('Hide campaign')?.click());
		expect(onHide.mock.calls[0]?.[0]).toBe('page-priya');
		rerender({
			presses: { 'page-priya': { pending: false, outcome: { landed: 'hidden' } } }
		});
		expect(view()).toBe('/admin/supporter-pages/page-priya/preview');
		act(() => vi.advanceTimersByTime(CONFIRMATION_MS));
		act(() => press(host, 'Priya Shah')?.click());
		expect(onShow.mock.calls[0]?.[0]).toBe('page-priya');
		rerender({
			presses: { 'page-priya': { pending: false, outcome: { landed: 'shown' } } }
		});
		expect(view()).toBe('/f/run-for-rent-relief-1a2b');
	});

	it('restores the public link on Show again for a published campaign loaded hidden', async () => {
		const onShow = vi.fn();
		const hiddenDana = { ...DANA, hidden: true };
		const { host, rerender } = paged({
			onShow,
			onLoadMore: async () => ({ rows: [hiddenDana], total: 3, next: null })
		});
		await loadMore(host);
		expect(row(host, 'Dana Whitfield')?.querySelector('a')?.getAttribute('href')).toBe(
			'/admin/supporter-pages/page-dana/preview'
		);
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
		expect(row(host, 'Dana Whitfield')?.querySelector('a')?.getAttribute('href')).toBe(
			'/f/holiday-meals-for-40-families-9k2p'
		);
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
