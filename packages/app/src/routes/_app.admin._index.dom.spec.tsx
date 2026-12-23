import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { DashboardData } from '$lib/admin/dashboard';
import Dashboard, { meta } from './_app.admin._index';

// what the dashboard draws from what the loader hands it, state by state: a site mid-month, a site
// with no gifts, a flagged problem, and the dashboard’s tips. what the loader hands over is
// ./_app.admin._index.db.spec.ts's.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// the viewer's zone is the runtime's (`useViewerZone`), so every case that does not name a zone
// reads UTC rather than the machine's: 'Dec 5' is Dec 5 wherever the suite runs.
beforeEach(() => {
	vi.stubEnv('TZ', 'UTC');
});
afterEach(() => {
	vi.unstubAllEnvs();
});

/**
 * mounts `tree` into a document that lives as long as the case, and hands back its root element.
 */
async function mount(tree: ReactNode): Promise<HTMLElement> {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	await act(async () => mounted.render(tree));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

const GIFTS = [
	['Priya Raman', 'Winter coat drive', '2026-12-05T10:00:00.000Z', 7500, false],
	['Tomás Aguilar', 'Pantry fund', '2026-12-04T10:00:00.000Z', 2500, true],
	['Grace Okonkwo', 'Pantry fund', '2026-12-04T09:00:00.000Z', 12000, false]
] as const;

/** a site mid-month with a comparison that is neither small nor a problem. */
function data(over: Partial<DashboardData> = {}): DashboardData {
	return {
		currency: 'USD',
		monthToDate: {
			raisedMinor: 128640,
			gifts: 17,
			previous: { raisedMinor: 114820, gifts: 15 },
			tinyBase: false,
			problem: false
		},
		recentGifts: GIFTS.map(([donorName, formName, receivedAt, amountMinor, repeating], i) => ({
			id: `gift-${i}`,
			donorName,
			formName,
			receivedAt,
			amountMinor,
			currency: 'USD',
			repeating
		})),
		noGiftInSevenDays: false,
		byForm: [
			{ formId: 'b', name: 'Pantry fund', raisedMinor: 118500 },
			{ formId: 'a', name: 'Winter coat drive', raisedMinor: 214000 },
			{ formId: null, name: null, raisedMinor: 49500 }
		],
		month: 'December',
		raisedMonth: '$1,286.40',
		raisedAll: '$46,830.12',
		giftsMonth: 17,
		recurringActive: 9,
		series: {
			points: [0, 0, 0, 0, 0, 60000, 90000, 70000, 80000, 75000, 50000, 128640],
			labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
		},
		span: { year: 2026, month: 'Dec', through: 5, previousMonth: 'Nov', previousThrough: 5 },
		donateUrl: 'https://give.example/',
		donors: { total: 412, thisMonth: 11 },
		...over
	};
}

/** the dashboard over `loaderData`, drawn inside a router. */
async function dashboard(loaderData: DashboardData): Promise<HTMLElement> {
	const Stub = createRoutesStub([
		{
			path: '/admin',
			Component: () => createElement(Dashboard as never, { loaderData, params: {}, matches: [] })
		}
	]);
	return mount(createElement(Stub, { initialEntries: ['/admin'] }));
}

/** the texts of a card's heading, in page order. */
const headings = (root: HTMLElement) =>
	[...root.querySelectorAll('h2')].map((h2) => h2.textContent);

const text = (root: HTMLElement) => root.textContent ?? '';

/** the tip a control points at. */
const tipOf = (root: HTMLElement, control: Element | null | undefined) => {
	const id = control?.getAttribute('aria-describedby') ?? control?.getAttribute('data-ds-tip');
	return root.querySelector(`.ds-tip[id="${id}"]`);
};

/** what a tip's columns draw, less the marks only a screen reader hears. */
const drawnRows = (tip: Element | null | undefined) =>
	[...(tip?.querySelectorAll('.adm-tipfigures > *') ?? [])].map((cell) =>
		[...cell.childNodes]
			.filter((node) => !(node instanceof Element && node.matches('.adm-vh')))
			.map((node) => node.textContent)
			.join('')
	);

describe('the dashboard mid-month', () => {
	it('leads with what was raised this month and the recent and per-form cards', async () => {
		const root = await dashboard(data());

		expect(headings(root)).toEqual(['Raised in December', 'By form', 'Recent gifts']);
	});

	// the sheet places a card by its position in the grid, so a wrapper or a swap changes the rows.
	it('stands the four cards straight in the grid, in the order a phone stacks them', async () => {
		const root = await dashboard(data());

		const cards = [...(root.querySelector('.adm-dash')?.children ?? [])].map(
			(card) => card.getAttribute('aria-labelledby') ?? card.getAttribute('aria-label')
		);
		expect(cards).toEqual(['dashboard-raised', 'dashboard-by-form', 'dashboard-recent', 'Totals']);
	});

	it('draws the raised card with its change against the same days of last month', async () => {
		const root = await dashboard(data());

		const delta = [...root.querySelectorAll('.ds-delta')][0];
		expect(delta?.getAttribute('data-tone')).toBe('neutral');
		expect([...(delta?.children ?? [])].map((child) => child.textContent)).toEqual([
			'',
			'Up',
			'12%',
			'vs Nov'
		]);
		const compared = tipOf(root, delta?.closest('button'));
		expect(compared?.textContent).toBe('Dec 1–5: $1,286.40. Nov 1–5: $1,148.20');
		expect(drawnRows(compared)).toEqual(['Dec 1–5', '$1,286.40', 'Nov 1–5', '$1,148.20']);
		expect(tipOf(root, root.querySelector('.adm-dash__figure'))?.textContent).toBe('Dec 1–5, 2026');
		expect(root.querySelector('.ds-month-bars-plot')?.children).toHaveLength(12);
		expect(root.querySelector('.ds-month-bars-bar[data-unfinished]')).not.toBe(null);
		const running = [...root.querySelectorAll('.ds-month-bars-hit')].at(-1);
		expect(running?.getAttribute('aria-label')).toBe('Dec 1–5: $1,286.40');
		expect(tipOf(root, running)?.textContent).toBe('Dec 1–5: $1,286.40');
	});

	it('draws an empty month as the axis line and a missing figure', async () => {
		const root = await dashboard(data());

		const feb = root.querySelectorAll('.ds-month-bars-period')[1];
		expect(feb?.hasAttribute('data-empty')).toBe(true);
		expect(feb?.querySelector('button')?.getAttribute('aria-label')).toBe('Feb: —');
	});

	it('counts the running month from zero, where a past month with nothing has no figure', async () => {
		const { monthToDate, series } = data();
		const root = await dashboard(
			data({
				monthToDate: { ...monthToDate, raisedMinor: 0, gifts: 0 },
				series: { ...series, points: [...series.points.slice(0, -1), 0] }
			})
		);

		const bars = [...root.querySelectorAll('.ds-month-bars-hit')].slice(-2);
		expect(bars.map((bar) => bar.getAttribute('aria-label'))).toEqual([
			'Nov: $500.00',
			'Dec 1–5: $0.00'
		]);
	});

	it('lists the recent gifts with the repeat glyph on a monthly one and a date column', async () => {
		const root = await dashboard(data());

		const rows = [...root.querySelectorAll('.ds-list-row')];
		expect(rows).toHaveLength(3);
		expect(rows[0]?.querySelector('.ds-list-row-text')?.textContent).toBe('Priya Raman');
		expect(rows[0]?.querySelector('.ds-list-row-date')?.textContent).toBe('Dec 5');
		expect(rows[0]?.querySelector('.ds-list-row-amount')?.textContent).toBe('$75.00');
		expect(rows[0]?.querySelector('.ds-list-row-glyph')).toBe(null);
		expect(rows[1]?.querySelector('.ds-list-row-glyph')?.getAttribute('aria-label')).toBe(
			'Recurring'
		);
		// the title and the second line each stand in a text span, so a long name wraps in its column.
		expect(rows[2]?.querySelectorAll('.ds-list-row-text')).toHaveLength(2);
		expect(rows[0]?.querySelector('.ds-avatar')?.textContent).toBe('PR');
	});

	it('states the stat rows with the gifts change, the recurring count and the new donors', async () => {
		const root = await dashboard(data());

		const rows = [...root.querySelectorAll('.adm-dash__stat')].map((row) => row.textContent);
		expect(rows[0]).toContain('Gifts in December');
		expect(rows[0]).toContain('2vs Nov');
		expect(rows[0]).toContain('17');
		expect(rows[1]).toContain('Active recurring gifts');
		expect(rows[2]).toContain('11new');
		expect(rows[2]).toContain('412');
		expect(rows[3]).toContain('Raised all time');
		expect(rows[3]).toContain('$46,830.12');
		const [gifts, , donors] = [...root.querySelectorAll('.adm-dash__stat')].map((row) =>
			tipOf(root, row.querySelector('button'))
		);
		expect(drawnRows(gifts)).toEqual(['Dec 1–5', '17', 'Nov 1–5', '15']);
		expect(donors?.textContent).toBe('Dec 1–5, 2026');
	});

	it('keeps its title for screen readers alone', async () => {
		const root = await dashboard(data());

		expect(root.querySelector('h1')?.className).toContain('ds-sr-only');
	});

	it('names the All link by where it goes', async () => {
		const root = await dashboard(data());

		expect(root.querySelector('a[href="/admin/donations"]')?.getAttribute('aria-label')).toBe(
			'All donations'
		);
	});
});

describe('the dashboard in a viewer zone other than UTC', () => {
	it('writes the gift dates on the viewer’s own day', async () => {
		// the zone is the browser's (`useViewerZone`), which this runtime reads off TZ. Kiritimati is
		// UTC+14, so 10:00Z on Dec 5 is midnight on Dec 6 there.
		vi.stubEnv('TZ', 'Pacific/Kiritimati');
		const root = await dashboard(data());

		const rows = [...root.querySelectorAll('.ds-list-row')];
		expect(rows[0]?.querySelector('.ds-list-row-date')?.textContent).toBe('Dec 6');
		expect(rows[1]?.querySelector('.ds-list-row-date')?.textContent).toBe('Dec 5');
	});
});

describe('the dashboard by form', () => {
	it('ranks the forms by what each raised over 30 days with its share', async () => {
		const root = await dashboard(data());

		expect(headings(root)).toContain('By form');
		const ranked = [...root.querySelectorAll('.adm-dash__rank')].map((row) => row.textContent);
		expect(ranked).toEqual([
			'Winter coat drive$2,140.0056%',
			'Pantry fund$1,185.0031%',
			'No form$495.0013%'
		]);
		expect(text(root)).toContain('30 days');
		const all = root.querySelector('a[href="/admin/forms"]');
		expect(all?.textContent).toBe('All');
		expect(all?.getAttribute('aria-label')).toBe('All forms');
	});

	it('keeps By form where no gift is inside 30 days, and says so in a line', async () => {
		const root = await dashboard(data({ byForm: [] }));

		expect(headings(root)).toContain('By form');
		const card = root.querySelector('section[aria-labelledby="dashboard-by-form"]');
		// the head keeps its words and its way through.
		expect(card?.querySelector('.adm-dash__head')?.textContent).toBe('By form30 daysAll');
		expect(card?.querySelector('a[href="/admin/forms"]')?.getAttribute('aria-label')).toBe(
			'All forms'
		);
		expect(card?.querySelector('p')?.textContent).toBe('No gifts');
		expect(card?.querySelector('.adm-dash__ranked')).toBe(null);
	});
});

describe('the dashboard with a small base', () => {
	const small = {
		monthToDate: {
			raisedMinor: 6400,
			gifts: 3,
			previous: { raisedMinor: 5200, gifts: 2 },
			tinyBase: true,
			problem: false
		}
	};

	it('reads a base too small for a percentage as what it was, not as a change', async () => {
		const root = await dashboard(data(small));

		const was = [...root.querySelectorAll('.ds-delta[data-tone="was"]')].map(
			(delta) => delta.textContent
		);
		expect(was).toEqual(['was$52.00', 'was2']);
		const tips = [...root.querySelectorAll('.ds-delta[data-tone="was"]')].map((delta) =>
			drawnRows(tipOf(root, delta.closest('button')))
		);
		expect(tips).toEqual([
			['Dec 1–5', '$64.00', 'Nov 1–5', '$52.00'],
			['Dec 1–5', '3', 'Nov 1–5', '2']
		]);
	});

	it('names the first of a month as a day, not as a span', async () => {
		const span = { ...data().span, through: 1, previousThrough: 1 };
		const root = await dashboard(data({ ...small, span }));

		const was = root.querySelector('.ds-delta[data-tone="was"]')?.closest('button');
		expect(drawnRows(tipOf(root, was))).toEqual(['Dec 1', '$64.00', 'Nov 1', '$52.00']);
		expect(tipOf(root, root.querySelector('.adm-dash__figure'))?.textContent).toBe('Dec 1, 2026');
	});

	it('does not flag it: a goal is not a problem', async () => {
		const root = await dashboard(data(small));

		expect(root.querySelector('[data-tone="attention"]')).toBe(null);
		expect(root.querySelector('.ds-delta[data-tone="flagged"]')).toBe(null);
	});
});

describe('the dashboard of a new site', () => {
	const fresh = data({
		monthToDate: {
			raisedMinor: 0,
			gifts: 0,
			previous: { raisedMinor: 0, gifts: 0 },
			tinyBase: true,
			problem: false
		},
		recentGifts: [],
		byForm: [],
		raisedMonth: '$0.00',
		raisedAll: '$0.00',
		giftsMonth: 0,
		recurringActive: 0,
		series: { ...data().series, points: Array.from({ length: 12 }, () => 0) },
		donors: { total: 0, thisMonth: 0 }
	});

	it('draws the figure with no chart, and one copy press on the page', async () => {
		const root = await dashboard(fresh);

		expect(root.querySelector('.ds-month-bars')).toBe(null);
		expect(root.querySelector('.ds-list-rows')).toBe(null);
		const recent = root.querySelector('section[aria-labelledby="dashboard-recent"]');
		expect(recent?.querySelector('p')?.textContent).toBe('No gifts yet');
		const presses = [...root.querySelectorAll('button')].filter((one) =>
			one.textContent?.includes('Copy')
		);
		expect(presses.map((one) => one.textContent)).toEqual(['Copy Home page link']);
		expect(presses[0]?.closest('section')).toBe(recent);
	});

	/** a clipboard that refuses, which happy-dom has none of, and a clock the announcement's zero timer runs on. */
	function refusingClipboard() {
		const writeText = vi.fn().mockRejectedValue(new Error('permission refused'));
		Object.defineProperty(navigator, 'clipboard', {
			value: { writeText },
			configurable: true
		});
		vi.useFakeTimers();
		onTestFinished(() => {
			vi.useRealTimers();
			Reflect.deleteProperty(navigator, 'clipboard');
		});
		return writeText;
	}

	/** presses a copy control and lets the refusal and the control's announcement land. */
	async function press(copy: Element | null | undefined) {
		await act(async () => {
			(copy as HTMLButtonElement | null | undefined)?.click();
			await vi.advanceTimersByTimeAsync(10);
		});
	}

	it('keeps the empty card’s press where it was and shows the link under it, when the clipboard refuses', async () => {
		const writeText = refusingClipboard();
		const root = await dashboard(fresh);
		const card = root.querySelector('section[aria-labelledby="dashboard-recent"]');
		const row = card?.querySelector('.adm-actions');
		const copy = row?.querySelector('button');
		expect(card?.querySelector('input')).toBe(null);

		await press(copy);

		expect(writeText).toHaveBeenCalledWith('https://give.example/');
		const shown = card?.querySelector<HTMLInputElement>('input[aria-label="Home page link"]');
		expect(shown?.value).toBe('https://give.example/');
		expect(shown?.readOnly).toBe(true);
		// the same button in the same row, and the box on the line after it.
		expect(row?.querySelector('button')).toBe(copy);
		expect(copy?.getAttribute('aria-label')).toBe('Copy blocked');
		expect(shown?.previousElementSibling).toBe(row);
		expect(card?.querySelector('[aria-live]')?.textContent).toContain(
			'The link is shown below this button, to copy by hand.'
		);
	});

	it('shows the link under a card’s head, outside its aside row, when its copy press is refused', async () => {
		refusingClipboard();
		const root = await dashboard(data({ noGiftInSevenDays: true }));

		const card = root.querySelector('section[aria-labelledby="dashboard-recent"]');
		const copy = card?.querySelector('.adm-dash__aside button[aria-label="Copy Home page link"]');
		expect(copy).not.toBe(null);
		await press(copy);

		const shown = card?.querySelector<HTMLInputElement>('input[aria-label="Home page link"]');
		expect(shown?.value).toBe('https://give.example/');
		// the aside row holds the flag, the press and All and nothing else: nothing in it moves or is covered.
		expect(card?.querySelector('.adm-dash__aside input')).toBe(null);
		expect(shown?.closest('.adm-dash__head')).toBe(null);
		// directly under the head, as the card's own next element.
		expect(shown?.previousElementSibling?.classList.contains('adm-dash__head')).toBe(true);
		shown?.focus();
		expect(shown?.selectionEnd).toBe(shown?.value.length);
	});

	it('shows no change on a month with nothing in it on either side', async () => {
		const root = await dashboard(fresh);

		expect(root.querySelector('.ds-delta')).toBe(null);
		const rows = [...root.querySelectorAll('.adm-dash__stat')].map((row) => row.textContent);
		expect(rows).toEqual([
			'Gifts in December0',
			'Active recurring gifts0',
			'Total donors0',
			'Raised all time$0.00'
		]);
	});
});

describe('the dashboard with a problem flagged', () => {
	const problem = {
		monthToDate: {
			raisedMinor: 62000,
			gifts: 8,
			previous: { raisedMinor: 114820, gifts: 15 },
			tinyBase: false,
			problem: true
		},
		raisedMonth: '$620.00',
		giftsMonth: 8
	};

	it('draws the warm delta with the arrow down, and says Down to a screen reader', async () => {
		const root = await dashboard(data(problem));

		const delta = root.querySelector('.ds-delta[data-tone="flagged"]');
		expect([...(delta?.children ?? [])].map((child) => child.textContent)).toEqual([
			'',
			'Down',
			'46%',
			'vs Nov'
		]);
	});

	it('draws each delta as the registry’s own element inside its tip’s button, never as the button', async () => {
		const root = await dashboard(data(problem));

		const deltas = [...root.querySelectorAll('.ds-delta')];
		expect(deltas.length).toBeGreaterThan(1);
		for (const delta of deltas) {
			// the button's reset is in the layout layer, after the registry's: on one element it would
			// draw a flagged drop in the neutral ink and weight.
			expect(delta.tagName).toBe('SPAN');
			expect(delta.classList.contains('adm-dash__tipped')).toBe(false);
			expect(delta.parentElement?.matches('button.adm-dash__tipped[aria-describedby]')).toBe(true);
		}
	});

	it('keeps the gifts change neutral: volume is not a problem', async () => {
		const root = await dashboard(data(problem));

		const deltas = [...root.querySelectorAll('.ds-delta')];
		const gifts = deltas.find((delta) => delta.textContent?.includes('7'));
		expect(gifts?.getAttribute('data-tone')).toBe('neutral');
		expect(gifts?.textContent).toBe('Down7vs Nov');
	});

	it('lets a tiny base win: no flag, only was', async () => {
		const root = await dashboard(
			data({
				monthToDate: {
					raisedMinor: 1000,
					gifts: 1,
					previous: { raisedMinor: 8000, gifts: 4 },
					tinyBase: true,
					problem: true
				}
			})
		);

		expect(root.querySelector('.ds-delta[data-tone="flagged"]')).toBe(null);
		expect(root.querySelector('.ds-delta[data-tone="was"]')?.textContent).toBe('was$80.00');
	});

	it('flags a month with no gift in 7 days on Recent gifts', async () => {
		const root = await dashboard(data({ noGiftInSevenDays: true }));

		const flag = root.querySelector('.adm-dash__flag');
		expect(flag?.getAttribute('data-tone')).toBe('attention');
		expect(flag?.querySelector('svg')?.getAttribute('aria-label')).toBe('No gift in 7 days');
	});
});

describe('the dashboard’s tips', () => {
	it('opens each figure’s tip from the keyboard and by a press: the figure is a button its tip belongs to', async () => {
		// a small base reads the change as `was`, a form of its own; the donor count keeps the plain one.
		const root = await dashboard(data({ monthToDate: { ...data().monthToDate, tinyBase: true } }));

		const tipped = [...root.querySelectorAll('[aria-describedby], [data-ds-tip]')];
		expect(tipped.length).toBeGreaterThan(8);
		for (const el of tipped) {
			expect(el.tagName, `${el.outerHTML.slice(0, 80)} is not a button`).toBe('BUTTON');
			expect(el.getAttribute('data-ds-tip-press')).toBe('open');
			const id = el.getAttribute('aria-describedby') ?? el.getAttribute('data-ds-tip');
			expect(root.querySelector(`.ds-tip[id="${id}"]`), `no tip for ${id}`).not.toBe(null);
		}
	});

	/**
	 * the platform's popover, which happy-dom has none of: `showPopover` and `hidePopover` mark the
	 * tip the way the browser's top layer would, and `:popover-open` answers from that mark.
	 */
	function popoverLayer() {
		const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
		const matches = Element.prototype.matches;
		proto.showPopover = function (this: HTMLElement) {
			this.setAttribute('data-popover-open', '');
		};
		proto.hidePopover = function (this: HTMLElement) {
			this.removeAttribute('data-popover-open');
		};
		Element.prototype.matches = function (this: Element, selector: string) {
			return selector === ':popover-open'
				? this.hasAttribute('data-popover-open')
				: matches.call(this, selector);
		} as typeof Element.prototype.matches;
		onTestFinished(() => {
			Reflect.deleteProperty(proto, 'showPopover');
			Reflect.deleteProperty(proto, 'hidePopover');
			Element.prototype.matches = matches;
		});
	}

	it('opens a figure’s tip when keyboard focus reaches it, and Escape closes it', async () => {
		popoverLayer();
		const root = await dashboard(data());
		const figure = root.querySelector<HTMLButtonElement>('button[aria-describedby]');
		const id = figure?.getAttribute('aria-describedby') ?? '';
		const tip = root.querySelector(`.ds-tip[id="${id}"]`);
		expect(tip, `no tip for ${id}`).not.toBe(null);
		// layout is zero in happy-dom, and the script closes a tip whose control draws no box.
		if (figure === null) throw new Error('no figure with a tip');
		figure.getClientRects = () => [{}] as unknown as DOMRectList;

		// the script is a dynamic import the page makes after it mounts, so the first focus can land
		// before it listens: each try is a fresh focus, and none passes unless the script loaded and wired.
		await vi.waitFor(() => {
			figure?.blur();
			figure?.focus();
			expect(tip?.hasAttribute('data-popover-open')).toBe(true);
		});

		document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

		expect(tip?.hasAttribute('data-popover-open')).toBe(false);
	});

	it('opens a figure’s tip on a press, which is all a touch screen has, and the next press closes it', async () => {
		popoverLayer();
		const root = await dashboard(data());
		const figure = root.querySelector<HTMLButtonElement>('button[aria-describedby]');
		if (figure === null) throw new Error('no figure with a tip');
		figure.getClientRects = () => [{}] as unknown as DOMRectList;
		const tip = root.querySelector(`.ds-tip[id="${figure.getAttribute('aria-describedby')}"]`);

		// as above: the first press can land before the script listens.
		await vi.waitFor(() => {
			figure.click();
			expect(tip?.hasAttribute('data-popover-open')).toBe(true);
		});
		figure.click();

		expect(tip?.hasAttribute('data-popover-open')).toBe(false);
	});
});

describe('the dashboard in every state', () => {
	const states: [string, DashboardData][] = [
		['a site mid-month', data()],
		[
			'a problem',
			data({
				monthToDate: {
					raisedMinor: 62000,
					gifts: 8,
					previous: { raisedMinor: 114820, gifts: 15 },
					tinyBase: false,
					problem: true
				},
				noGiftInSevenDays: true
			})
		],
		[
			'a small base',
			data({
				monthToDate: {
					raisedMinor: 6400,
					gifts: 3,
					previous: { raisedMinor: 5200, gifts: 2 },
					tinyBase: true,
					problem: false
				}
			})
		]
	];

	it.each(states)(
		'writes no dot, bullet or pipe between facts, in %s',
		async (_name, loaderData) => {
			const root = await dashboard(loaderData);

			// every word on the page and every word a tip, a label or a title carries.
			const words = [
				text(root),
				...[...root.querySelectorAll('*')].flatMap((el) =>
					['aria-label', 'title', 'aria-valuetext', 'alt'].map(
						(name) => el.getAttribute(name) ?? ''
					)
				)
			].join('\n');
			expect(words).not.toMatch(/·|•| \| /);
			expect(words.length).toBeGreaterThan(100);
		}
	);

	it('titles the tab Dashboard, then the organization', () => {
		const title = meta({
			matches: [{ id: 'routes/_app', loaderData: { orgName: 'Lantern Street Pantry' } }]
		} as never);

		expect(title).toEqual([{ title: 'Dashboard - Lantern Street Pantry' }]);
	});
});
