import { readFileSync } from 'node:fs';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, useLoaderData } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { BalanceView, DashboardData } from '$lib/admin/dashboard';
import Dashboard, { meta } from './_app.admin._index';

// what the dashboard draws from what the loader hands it, state by state: a hosted site with a next
// payout, a self-hosted one, a balance below the payout minimum, a site with no gifts, a failed
// balance read, a flagged problem and the page while it loads. what the loader hands over is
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

const GOOD_BALANCE: Extract<BalanceView, { failed: false }> = {
	failed: false,
	currency: 'USD',
	asOf: '2026-12-05T16:03:00.000Z',
	availableMinor: 124038,
	pendingMinor: 31240,
	savingsMinor: 1840277,
	investmentsMinor: 4291530,
	nextPayout: { date: '2026-12-09', amountMinor: 124038 },
	payoutMinimumMinor: 5000,
	manageUrl: 'https://better.giving/payouts',
	stale: false,
	noNextPayout: false
};

const GIFTS = [
	['Priya Raman', 'Winter coat drive', '2026-12-05T10:00:00.000Z', 7500, false],
	['Tomás Aguilar', 'Pantry fund', '2026-12-04T10:00:00.000Z', 2500, true],
	['Grace Okonkwo', 'Pantry fund', '2026-12-04T09:00:00.000Z', 12000, false]
] as const;

/** a hosted site mid-month with a comparison that is neither small nor a problem. */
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
		hasForms: true,
		balance: Promise.resolve(GOOD_BALANCE),
		...over
	};
}

/** the dashboard over `loaderData`, drawn inside a router, with the balance given the turns it needs to land. */
async function dashboard(loaderData: DashboardData): Promise<HTMLElement> {
	const Stub = createRoutesStub([
		{
			path: '/admin',
			Component: () => createElement(Dashboard as never, { loaderData, params: {}, matches: [] })
		}
	]);
	return mount(createElement(Stub, { initialEntries: ['/admin'] }));
}

/** a self-hosted site: no balance, and what it raised by form over 30 days. */
function selfHosted(over: Partial<DashboardData> = {}): DashboardData {
	const { balance: _balance, ...rest } = data(over);
	return {
		byForm: [
			{ formId: 'b', name: 'Pantry fund', raisedMinor: 118500 },
			{ formId: 'a', name: 'Winter coat drive', raisedMinor: 214000 },
			{ formId: null, name: null, raisedMinor: 49500 }
		],
		...rest
	};
}

/** the texts of a card's heading, in page order. */
const headings = (root: HTMLElement) =>
	[...root.querySelectorAll('h2')].map((h2) => h2.textContent);

const text = (root: HTMLElement) => root.textContent ?? '';
const button = (root: HTMLElement, name: string) =>
	[...root.querySelectorAll('button, a')].find((el) => el.textContent === name);

describe('the dashboard of a hosted site with a next payout', () => {
	it('leads with the balance, the available and pending split and the next payout', async () => {
		const root = await dashboard(data());

		expect(headings(root)).toEqual(['Balance', 'Raised in December', 'Recent gifts']);
		expect(text(root)).toContain('$1,240.38');
		const legend = [...root.querySelectorAll('.ds-split-bar-item')].map((item) => item.textContent);
		expect(legend).toEqual(['Available$1,240.38', 'Pending$312.40']);
		expect(root.querySelector('.ds-split-bar')?.getAttribute('aria-label')).toBe(
			'Available and pending'
		);
		expect(text(root)).toContain('Dec 9');
		expect(text(root)).toContain('Savings$18,402.77');
		expect(text(root)).toContain('Investments$42,915.30');
	});

	it('names the balance Balance and draws no tick bar once a payout is due', async () => {
		const root = await dashboard(data());

		expect(text(root)).not.toContain('Better Giving balance');
		expect(root.querySelector('.ds-tick-bar')).toBe(null);
	});

	it('links the payouts page out in a new tab, and shows the time it was read as a tip', async () => {
		const root = await dashboard(data());

		const manage = root.querySelector<HTMLAnchorElement>('a[href="https://better.giving/payouts"]');
		expect(manage?.textContent).toBe('Manage payouts on better.giving (opens in a new tab)');
		expect(manage?.querySelector('.ds-sr-only')?.textContent).toBe(' (opens in a new tab)');
		expect(manage?.target).toBe('_blank');
		expect(manage?.rel).toContain('noopener');
		expect(text(root)).toContain('As of Dec 5, 2026');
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
		expect(text(root)).toContain('Dec 1–5: $1,286.40. Nov 1–5: $1,148.20.');
		expect(text(root)).toContain('Dec 1–5, 2026');
		expect(root.querySelector('.ds-month-bars-plot')?.children).toHaveLength(12);
		expect(root.querySelector('.ds-month-bars-bar[data-unfinished]')).not.toBe(null);
		expect(text(root)).toContain('Dec 1–5: $1,286.40 so far');
	});

	it('draws an empty month as the axis line and a missing figure', async () => {
		const root = await dashboard(data());

		const feb = root.querySelectorAll('.ds-month-bars-period')[1];
		expect(feb?.hasAttribute('data-empty')).toBe(true);
		expect(feb?.querySelector('button')?.getAttribute('aria-label')).toBe('Feb: —');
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
		expect(text(root)).toContain('Dec 1–5: 17 gifts. Nov 1–5: 15 gifts.');
		expect(text(root)).toContain('11 new this month');
	});

	it('puts New campaign and the copy control in the header and draws no title', async () => {
		const root = await dashboard(data());

		expect(root.querySelector('h1')?.className).toContain('ds-sr-only');
		expect(root.querySelectorAll('a[href="/admin/campaigns?new"]')).toHaveLength(1);
		expect(root.querySelector('.ds-page-actions button')?.getAttribute('aria-label')).toBe(
			'Copy donation page link'
		);
	});

	it('names the All link by where it goes', async () => {
		const root = await dashboard(data());

		expect(root.querySelector('a[href="/admin/donations"]')?.getAttribute('aria-label')).toBe(
			'All donations'
		);
	});

	it('reads Balance once: the heading is heard and the drawn word is not', async () => {
		const root = await dashboard(data());

		const card = root.querySelector('section[aria-labelledby="dashboard-balance"]');
		const words = document.createTreeWalker(card as Node, NodeFilter.SHOW_TEXT);
		const heard: string[] = [];
		for (let node = words.nextNode(); node !== null; node = words.nextNode()) {
			if (node.textContent?.trim() !== 'Balance') continue;
			if (node.parentElement?.closest('[aria-hidden="true"]') === null) {
				heard.push(node.parentElement.tagName);
			}
		}
		expect(heard).toEqual(['H2']);
		expect(card?.querySelector('.adm-dash__head .adm-dash__label')?.textContent).toBe('Balance');
	});
});

describe('the dashboard in a viewer zone other than UTC', () => {
	it('writes the gift dates and the balance instant on the viewer’s own day', async () => {
		// the zone is the browser's (`useViewerZone`), which this runtime reads off TZ. Kiritimati is
		// UTC+14, so 10:00Z on Dec 5 is midnight on Dec 6 there and 16:03Z is 6:03 AM on Dec 6.
		vi.stubEnv('TZ', 'Pacific/Kiritimati');
		const root = await dashboard(data());

		const rows = [...root.querySelectorAll('.ds-list-row')];
		expect(rows[0]?.querySelector('.ds-list-row-date')?.textContent).toBe('Dec 6');
		expect(rows[1]?.querySelector('.ds-list-row-date')?.textContent).toBe('Dec 5');
		expect(text(root)).toContain('As of Dec 6, 2026');
		expect(text(root)).not.toContain('As of Dec 5, 2026');
	});
});

describe('the dashboard of a self-hosted site', () => {
	it('leads with what was raised this month and shows no balance anywhere', async () => {
		const root = await dashboard(selfHosted());

		expect(headings(root)[0]).toBe('Raised in December');
		expect(text(root)).not.toContain('Balance');
		expect(text(root)).not.toContain('Available');
		expect(text(root)).not.toContain('Next payout');
		expect(root.querySelector('.ds-split-bar')).toBe(null);
	});

	it('ranks the forms by what each raised over 30 days with its share', async () => {
		const root = await dashboard(selfHosted());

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

	it('keeps By form where no gift is inside 30 days, as the registry empty card with its action', async () => {
		const root = await dashboard(selfHosted({ byForm: [] }));

		expect(headings(root)).toContain('By form');
		const card = root.querySelector('section[aria-labelledby="dashboard-by-form"]');
		// the head keeps its words and its way through.
		expect(card?.querySelector('.adm-dash__head')?.textContent).toBe('By form30 daysAll');
		expect(card?.querySelector('a[href="/admin/forms"]')?.getAttribute('aria-label')).toBe(
			'All forms'
		);
		const empty = card?.querySelector('.ds-state-card');
		expect(empty?.textContent).toBe(
			'Forms with a gift in the last 30 days appear hereCopy donation page link'
		);
		expect(empty?.className).toBe('ds-state-card');
		expect(card?.querySelector('.adm-dash__ranked')).toBe(null);
	});

	it('draws no By form card on a hosted site', async () => {
		const root = await dashboard(data());

		expect(headings(root)).not.toContain('By form');
		expect(root.querySelector('.adm-dash__ranked')).toBe(null);
	});
});

describe('the dashboard of a balance below the payout minimum', () => {
	const below = {
		...GOOD_BALANCE,
		availableMinor: 1880,
		pendingMinor: 2600,
		savingsMinor: 0,
		investmentsMinor: 215000,
		nextPayout: null,
		payoutMinimumMinor: 5000
	};
	const small = {
		monthToDate: {
			raisedMinor: 6400,
			gifts: 3,
			previous: { raisedMinor: 5200, gifts: 2 },
			tinyBase: true,
			problem: false
		}
	};

	it('shows the progress toward the payout as 19 of 50 ticks and 38%', async () => {
		const root = await dashboard(data({ ...small, balance: Promise.resolve(below) }));

		const bar = root.querySelector('[role="progressbar"]');
		expect(bar?.getAttribute('aria-valuetext')).toBe('$18.80 of $50.00');
		expect(bar?.getAttribute('aria-valuemax')).toBe('5000');
		expect(bar?.querySelectorAll('[data-on]')).toHaveLength(19);
		expect(bar?.querySelectorAll('.ds-tick-bar-tick')).toHaveLength(50);
		expect(root.querySelector('.ds-tick-bar-percent')?.textContent).toBe('38%');
		expect(text(root)).toContain('$31.20 more until the next payout');
	});

	it('hides Savings at zero and keeps Investments', async () => {
		const root = await dashboard(data({ ...small, balance: Promise.resolve(below) }));

		expect(text(root)).not.toContain('Savings');
		expect(text(root)).toContain('Investments$2,150.00');
	});

	it('reads a base too small for a percentage as what it was, not as a change', async () => {
		const root = await dashboard(data({ ...small, balance: Promise.resolve(below) }));

		const was = [...root.querySelectorAll('.ds-delta[data-tone="was"]')].map(
			(delta) => delta.textContent
		);
		expect(was).toEqual(['was$52.00', 'was2']);
		expect(text(root)).toContain('Nov 1–5: $52.00');
		expect(text(root)).toContain('Nov 1–5: 2 gifts');
	});

	it('does not flag it: a goal is not a problem', async () => {
		const root = await dashboard(data({ ...small, balance: Promise.resolve(below) }));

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
		raisedMonth: '$0.00',
		raisedAll: '$0.00',
		giftsMonth: 0,
		recurringActive: 0,
		series: { ...data().series, points: Array.from({ length: 12 }, () => 0) },
		donors: { total: 0, thisMonth: 0 },
		balance: Promise.resolve({
			...GOOD_BALANCE,
			availableMinor: 0,
			pendingMinor: 0,
			savingsMinor: 0,
			investmentsMinor: 0,
			nextPayout: null,
			noNextPayout: false
		})
	});

	it('draws a zero balance, no next payout and no tick bar', async () => {
		const root = await dashboard(fresh);

		expect(text(root)).toContain('$0.00');
		expect(root.querySelector('.ds-tick-bar')).toBe(null);
		expect(text(root)).toContain('Next payout—');
		expect(text(root)).toContain('No payout scheduled');
		expect(text(root)).not.toContain('Savings');
		expect(root.querySelector('[data-tone="attention"]')).toBe(null);
	});

	it('says what will appear in the raised card and the gifts card, each with its action', async () => {
		const root = await dashboard(fresh);

		const cards = [...root.querySelectorAll('.ds-state-card')].map((card) => card.textContent);
		expect(cards[0]).toBe('Raised per month appears hereNew campaign');
		expect(cards[1]).toBe('Gifts appear here after the first oneCopy donation page link');
		expect(root.querySelector('.ds-month-bars')).toBe(null);
		expect(root.querySelector('.ds-list-rows')).toBe(null);
	});

	/** a clipboard that refuses, which happy-dom has none of, and a clock the announcement's zero timer runs on. */
	function refusingClipboard() {
		Object.defineProperty(navigator, 'clipboard', {
			value: { writeText: () => Promise.reject(new Error('permission refused')) },
			configurable: true
		});
		vi.useFakeTimers();
		onTestFinished(() => {
			vi.useRealTimers();
			Reflect.deleteProperty(navigator, 'clipboard');
		});
	}

	/** presses a copy control and lets the refusal and the control's announcement land. */
	async function press(copy: Element | null | undefined) {
		await act(async () => {
			(copy as HTMLButtonElement | null | undefined)?.click();
			await vi.advanceTimersByTimeAsync(10);
		});
	}

	it('shows the link beside the empty card’s copy control when the clipboard refuses, and says so', async () => {
		refusingClipboard();
		const root = await dashboard(fresh);
		expect(root.querySelector('input[aria-label="Donation page link"]')).toBe(null);

		const copy = root.querySelector('.ds-state-card-action button');
		await press(copy);

		const shown = root.querySelector<HTMLInputElement>('input[aria-label="Donation page link"]');
		expect(shown?.value).toBe('https://give.example/');
		expect(shown?.readOnly).toBe(true);
		// beside the press that was refused, in the same card, and nowhere at the foot of the page.
		expect(shown?.closest('.ds-state-card')).toBe(copy?.closest('.ds-state-card'));
		expect(root.querySelector('code')).toBe(null);
		expect(root.querySelector('.ds-state-card [aria-live]')?.textContent).toContain(
			'The link is shown below this button, to copy by hand.'
		);
	});

	/** the refused press of an empty card's worded copy, and the box the refusal shows. */
	function afterRefusal(root: HTMLElement, card: string) {
		const action = root.querySelector(`${card} .ds-state-card-action`);
		const copy = action?.querySelector('button');
		const shown = action?.querySelector('input[aria-label="Donation page link"]');
		return { action, copy, shown };
	}

	it.each([
		['the Recent gifts card', 'section[aria-labelledby="dashboard-recent"]', () => fresh],
		[
			'the By form card',
			'section[aria-labelledby="dashboard-by-form"]',
			() => selfHosted({ byForm: [] })
		]
	])(
		'keeps the press where it was and the box under it, after a refused press in %s',
		async (_name, card, load) => {
			refusingClipboard();
			const root = await dashboard(load());
			const before = afterRefusal(root, card);
			expect(before.action?.children).toHaveLength(2);
			const words = before.copy?.textContent;

			await press(before.copy);

			const { action, copy, shown } = afterRefusal(root, card);
			// the same button, with only its words changed: it is still a direct child of the action,
			// and the box is the action's last child, a sibling of the button and not inside any row.
			expect(copy).toBe(before.copy);
			// both faces stay in the one cell, the resting words held invisible so the width is kept.
			expect(copy?.getAttribute('aria-label')).toBe('Copy blocked');
			expect(copy?.textContent).toContain('Copy blocked');
			expect(words).toBe('Copy donation page link');
			expect(copy?.parentElement).toBe(action);
			expect(shown?.parentElement).toBe(action);
			expect(action?.lastElementChild).toBe(shown);
			expect(copy?.contains(shown ?? null)).toBe(false);
		}
	);

	it('stacks the refused press and its box as a centred column a state-card gap apart', () => {
		// the sheet is not loaded in this runtime, so the rule that keeps the press in place is read as
		// text: a full-width action that is a centred column, with the card's own 8px gap.
		const css = readFileSync('../operator/src/styles/adm.css', 'utf8');
		const rule = /\.adm-dash__action:has\(> \.adm-dash__link\) \{([^}]*)\}/.exec(css)?.[1] ?? '';

		expect(rule).toMatch(/inline-size: 100%/);
		expect(rule).toMatch(/flex-direction: column/);
		expect(rule).toMatch(/align-items: center/);
		expect(rule).toMatch(/gap: var\(--admin-space-4\)/);
		// and the refused words centre in the press, where the resting words were, not at its leading edge.
		const words =
			/\.adm-dash__action \.adm-copyface__outcome:not\(:has\(> svg\)\) \{([^}]*)\}/.exec(
				css
			)?.[1] ?? '';
		expect(words).toMatch(/justify-self: center/);
	});

	it('shows the link beside the header’s copy control when the clipboard refuses', async () => {
		refusingClipboard();
		const root = await dashboard(fresh);

		const copy = root.querySelector('.adm-dash__actions button');
		await press(copy);

		const shown = root.querySelector<HTMLInputElement>('input[aria-label="Donation page link"]');
		expect(shown?.value).toBe('https://give.example/');
		// not in the row of the press that was refused: it stands under the page header, whole width.
		expect(shown?.closest('.adm-dash__actions')).toBe(null);
		expect(shown?.parentElement?.contains(copy ?? null)).toBe(true);
		// pressing the box selects the address for the reader to copy.
		shown?.focus();
		expect(shown?.selectionEnd).toBe(shown?.value.length);
	});

	it('shows the link under a card’s head, outside its aside row, when its copy press is refused', async () => {
		refusingClipboard();
		const root = await dashboard(data({ noGiftInSevenDays: true }));

		const card = root.querySelector('section[aria-labelledby="dashboard-recent"]');
		const copy = card?.querySelector(
			'.adm-dash__aside button[aria-label="Copy donation page link"]'
		);
		expect(copy).not.toBe(null);
		await press(copy);

		const shown = card?.querySelector<HTMLInputElement>('input[aria-label="Donation page link"]');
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

describe('the dashboard when the balance read failed', () => {
	it('keeps the hero in its place as a dash with Retry, and draws the rest', async () => {
		const root = await dashboard(data({ balance: Promise.resolve({ failed: true }) }));

		const dash = root.querySelector('[aria-label="Balance unavailable"]');
		expect(dash?.textContent).toBe('—');
		expect(dash?.parentElement?.getAttribute('data-tone')).toBe('attention');
		expect(button(root, 'Retry')).not.toBe(undefined);
		expect(text(root)).not.toContain('$1,240.38');
		expect(root.querySelector('.ds-split-bar')).toBe(null);
		expect(root.querySelector('.adm-dash__manage')).toBe(null);
		expect(headings(root)).toContain('Raised in December');
		expect(root.querySelectorAll('.ds-list-row')).toHaveLength(3);
	});

	it('says Balance unavailable only as the tip and the name of the dash', async () => {
		const root = await dashboard(data({ balance: Promise.resolve({ failed: true }) }));

		expect([...root.querySelectorAll('.ds-tip')].map((tip) => tip.textContent)).toContain(
			'Balance unavailable'
		);
		expect(
			[...root.querySelectorAll('p, h2, h3, div')].filter(
				(el) => el.children.length === 0 && el.textContent === 'Balance unavailable'
			)
		).toHaveLength(0);
	});

	it('draws the failed state when the streamed read rejects, rather than the error boundary', async () => {
		const rejected = Promise.reject(new Error('stream aborted'));
		rejected.catch(() => {});
		const root = await dashboard(data({ balance: rejected }));

		expect(root.querySelector('[aria-label="Balance unavailable"]')).not.toBe(null);
		expect(headings(root)).toContain('Raised in December');
	});

	it('draws the skeleton again on Retry until the new read lands', async () => {
		let land: (balance: BalanceView) => void = () => {};
		const retried = new Promise<BalanceView>((resolve) => {
			land = resolve;
		});
		const loads = [
			data({ balance: Promise.resolve({ failed: true }), balanceAt: '2026-12-05T16:03:00.000Z' }),
			data({ balance: retried, balanceAt: '2026-12-05T16:04:00.000Z' })
		];
		let load = 0;
		const Stub = createRoutesStub([
			{
				path: '/admin',
				// the route's own loader is the db spec's; this one hands over each load in turn.
				loader: () => loads[Math.min(load++, loads.length - 1)],
				HydrateFallback: () => null,
				Component: () => createElement(Dashboard as never, { loaderData: useLoaderData() })
			}
		]);
		const root = await mount(createElement(Stub, { initialEntries: ['/admin'] }));
		expect(button(root, 'Retry')).not.toBe(undefined);

		await act(async () => (button(root, 'Retry') as HTMLButtonElement).click());

		expect(
			root.querySelector('[aria-label="Loading the balance"]')?.getAttribute('aria-busy')
		).toBe('true');
		expect(button(root, 'Retry')).toBe(undefined);
		// the press left the page, and focus stays on the balance card rather than falling to the body.
		const card = root.querySelector('section[aria-labelledby="dashboard-balance"]');
		expect(document.activeElement).toBe(card);

		await act(async () => land(GOOD_BALANCE));

		expect(root.querySelector('[aria-label="Loading the balance"]')).toBe(null);
		expect(text(root)).toContain('$1,240.38');
		expect(document.activeElement).toBe(card);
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

	it('puts New campaign beside the delta and not in the header too', async () => {
		const root = await dashboard(data(problem));

		const links = root.querySelectorAll('a[href="/admin/campaigns?new"]');
		expect(links).toHaveLength(1);
		expect(links[0]?.closest('.adm-dash__aside')).not.toBe(null);
		expect(links[0]?.closest('.ds-page-actions')).toBe(null);
	});

	it('keeps the gifts change neutral: volume is not a problem', async () => {
		const root = await dashboard(data(problem));

		const deltas = [...root.querySelectorAll('.ds-delta')];
		const gifts = deltas.find((delta) => delta.textContent?.includes('7'));
		expect(gifts?.getAttribute('data-tone')).toBe('neutral');
		expect(gifts?.textContent).toBe('Down7vs Nov');
	});

	it('lets a tiny base win: no flag and no New campaign beside it, only was', async () => {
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
		const links = root.querySelectorAll('a[href="/admin/campaigns?new"]');
		expect(links).toHaveLength(1);
		expect(links[0]?.closest('.ds-page-actions')).not.toBe(null);
	});

	it('flags a month with no gift in 7 days on Recent gifts', async () => {
		const root = await dashboard(data({ noGiftInSevenDays: true }));

		const flag = root.querySelector('.adm-dash__flag');
		expect(flag?.getAttribute('data-tone')).toBe('attention');
		expect(flag?.querySelector('svg')?.getAttribute('aria-label')).toBe('No gift in 7 days');
	});
});

describe('the dashboard while it loads', () => {
	it('draws the page at once and only the balance card as a skeleton until the read lands', async () => {
		let land: (balance: BalanceView) => void = () => {};
		const pending = new Promise<BalanceView>((resolve) => {
			land = resolve;
		});
		const root = await dashboard(data({ balance: pending }));

		expect(
			root.querySelector('[aria-label="Loading the balance"]')?.getAttribute('aria-busy')
		).toBe('true');
		expect(text(root)).not.toContain('$1,240.38');
		expect(headings(root)).toContain('Raised in December');
		expect(root.querySelectorAll('.ds-list-row')).toHaveLength(3);

		await act(async () => land(GOOD_BALANCE));

		expect(root.querySelector('[aria-label="Loading the balance"]')).toBe(null);
		expect(text(root)).toContain('$1,240.38');
	});

	it('never draws a balance skeleton on a self-hosted site', async () => {
		const root = await dashboard(selfHosted());

		expect(root.querySelector('.ds-skeleton')).toBe(null);
		expect(root.querySelector('[role="status"][aria-busy]')).toBe(null);
	});
});

describe('the dashboard’s tips', () => {
	it('opens each figure’s tip from the keyboard: the figure is a button its tip belongs to', async () => {
		const root = await dashboard(data());

		const tipped = [...root.querySelectorAll('[aria-describedby], [data-ds-tip]')];
		expect(tipped.length).toBeGreaterThan(8);
		for (const el of tipped) {
			// a control the script opens a tip for on focus: a button, or the tick bar's own progressbar.
			expect(
				el.tagName === 'BUTTON' || el.getAttribute('tabindex') === '0',
				`${el.outerHTML.slice(0, 80)} is not focusable`
			).toBe(true);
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

	it('makes the tick bar’s progressbar focusable for its tip', async () => {
		const root = await dashboard(
			data({
				balance: Promise.resolve({
					...GOOD_BALANCE,
					availableMinor: 1880,
					nextPayout: null,
					payoutMinimumMinor: 5000
				})
			})
		);

		expect(root.querySelector('[role="progressbar"]')?.getAttribute('tabindex')).toBe('0');
	});
});

describe('the dashboard in every state', () => {
	const states: [string, DashboardData][] = [
		['a hosted site', data()],
		['a self-hosted site', selfHosted()],
		['a failed balance', data({ balance: Promise.resolve({ failed: true }) })],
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

	it('writes the document title as the screen’s name alone, with no joiner', () => {
		const title = meta({
			matches: [{ id: 'routes/_app', loaderData: { orgName: 'Lantern Street Pantry' } }]
		} as never);

		expect(title).toEqual([{ title: 'Dashboard' }]);
	});
});
