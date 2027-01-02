import { act, type ComponentProps, type ReactNode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { expect, it, onTestFinished } from 'vitest';
import { tableFiltering } from '$lib/admin/table-filters';
import { WHICH_FORM } from '$lib/forms/definition';
import { StaffCampaign } from './staff-campaign';
import type { ReviewAction } from './supporter-pages';
import { SupporterTab } from './supporter-tab';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fields = {
	title: 'Pantry trucks',
	story: 'Help supply our pantry.',
	goalMinor: 50_000,
	goalSmart: false,
	photoId: null,
	endDate: ''
};
type Campaign = ComponentProps<typeof StaffCampaign>['campaign'];
const campaign: Campaign = {
	id: 'winter',
	accepting: true,
	state: 'waiting',
	orgName: 'Food Center',
	logo: null,
	content: fields,
	live: null,
	proposed: fields,
	supporterName: 'Maya Reyes',
	supporterEmail: 'maya@example.org',
	supporterPhotoId: null,
	reviewId: 'review-3',
	version: 3,
	submittedAt: '2026-04-03T12:00:00Z',
	message: null,
	approvedAt: null,
	approvedBy: null,
	approvedVersion: null,
	endedOn: null,
	hidden: false,
	takesGifts: true,
	readiness: null,
	publicHref: null,
	currency: 'USD',
	raisedMinor: 0,
	targetMinor: 50_000
};

function mount(render: (action: ReviewAction) => ReactNode, answer: ReviewAction['answer'] = null) {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const root = createRoot(host);
	const sent: FormData[] = [];
	let show = (_: Pick<ReviewAction, 'pending' | 'answer'>) => {};
	const last = () => sent.at(-1)?.get(WHICH_FORM) ?? null;
	const Stub = createRoutesStub([
		{
			path: '/',
			// a heading draws its status only beside a trail.
			handle: {
				crumbs: () => [
					{ href: '/campaigns', label: 'Supporter campaigns' },
					{ href: '/', label: 'Campaign' }
				]
			},
			Component: () => {
				const [now, setNow] = useState<Pick<ReviewAction, 'pending' | 'answer'>>({
					pending: false,
					answer
				});
				show = setNow;
				const sending = now.pending ? last() : null;
				return render({ ...now, sending, submit: (body) => sent.push(body) });
			}
		}
	]);
	act(() => root.render(<Stub />));
	/** the press going out, or its answer landing. */
	const answered = (now: Pick<ReviewAction, 'pending' | 'answer'>) => act(() => show(now));
	onTestFinished(() => {
		act(() => root.unmount());
		host.remove();
	});
	function click(name: string, where: Element = host) {
		const element = [...where.querySelectorAll<HTMLElement>('button,input')].find(
			(node) => node.getAttribute('aria-label') === name || node.textContent === name
		);
		if (!element) throw new Error(`Missing ${name}`);
		act(() => {
			element.focus();
			element.click();
		});
	}
	function message(value: string) {
		const box = host.querySelector('textarea');
		if (!box) throw new Error('Missing message');
		act(() => {
			Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(
				box,
				value
			);
			box.dispatchEvent(new Event('input', { bubbles: true }));
		});
		return box;
	}
	function dialog() {
		const node = host.querySelector('dialog');
		if (!node) throw new Error('No dialog');
		return node;
	}
	return { host, sent, click, message, dialog, answered };
}

const LIVE = { live: fields, state: 'live', proposed: null, reviewId: null } as const;

function detail(
	over: Partial<Campaign> = {},
	answer: ReviewAction['answer'] = null,
	deployer = true
) {
	return mount(
		(reviewAction) => (
			<StaffCampaign
				campaign={{ ...campaign, ...over }}
				deployer={deployer}
				reviewAction={reviewAction}
			/>
		),
		answer
	);
}

it('approves only the displayed request and holds an expired one for decline', () => {
	const waiting = detail();
	waiting.click('Approve');
	expect(waiting.sent[0]?.get('review_id')).toBe('review-3');
	const expired = detail({ state: 'expired', content: { ...fields, endDate: '2026-04-02' } });
	expired.click('Approve');
	expect(expired.sent).toHaveLength(0);
	expect(expired.host.textContent).toContain('The end date passed on Apr 2, 2026');
	expect(expired.host.textContent).not.toContain('Ends Apr 2, 2026');
	const declined = detail({ state: 'declined', content: { ...fields, endDate: '2026-04-02' } });
	expect(declined.host.textContent).not.toContain('Ends Apr 2, 2026');
	expired.click('Decline');
	expect(expired.dialog().textContent).toContain('used all 3 submissions');

	const liveExpired = detail({
		state: 'expired',
		live: { ...fields, endDate: '2026-04-02' },
		proposed: { ...fields, title: 'Updated title', endDate: '2026-04-02' },
		content: { ...fields, title: 'Updated title', endDate: '2026-04-02' }
	});
	expect(liveExpired.host.textContent).toContain('End date');
	expect(liveExpired.host.textContent).toContain('Apr 2, 2026');
});

it('says when the page opens only while the organisation can take no gift', () => {
	const later = 'once you can take gifts online';
	expect(detail().host.textContent).not.toContain(later);
	expect(detail({ takesGifts: false }).host.textContent).toContain(later);
	const closed = 'Visitors can’t open this page until you can take gifts online.';
	expect(detail(LIVE).host.textContent).not.toContain(closed);
	expect(detail({ ...LIVE, takesGifts: false }).host.textContent).toContain(closed);
	expect(detail({ ...LIVE, takesGifts: false, hidden: true }).host.textContent).not.toContain(
		closed
	);
});

it('gives members who to ask and the site owner the link matching why gifts are off', () => {
	const linksOf = (host: HTMLElement) =>
		[...host.querySelectorAll('aside a')].map((a) => [a.textContent, a.getAttribute('href')]);

	const member = detail(
		{
			...LIVE,
			takesGifts: false,
			readiness: [
				{ job: 'organisation', severity: 'blocker' },
				{ job: 'processor', severity: 'blocker' }
			]
		},
		null,
		false
	);
	expect(member.host.textContent).toContain('Ask whoever set up this site.');
	expect(linksOf(member.host)).toEqual([]);

	const missingPayments = detail({
		...LIVE,
		takesGifts: false,
		readiness: [
			{ job: 'organisation', severity: 'resolved' },
			{ job: 'processor', severity: 'blocker' }
		]
	});
	expect(missingPayments.host.textContent).not.toContain('Ask whoever set up this site.');
	expect(missingPayments.host.textContent).toContain('Set up payments in Payments.');
	expect(linksOf(missingPayments.host)).toEqual([['Payments', '/admin/payments']]);

	const missingNotices = detail({
		...LIVE,
		takesGifts: false,
		readiness: [
			{ job: 'organisation', severity: 'resolved' },
			{ job: 'processor', severity: 'blocker' },
			{ job: 'notices', severity: 'blocker' }
		]
	});
	expect(missingNotices.host.textContent).toContain('Set up payment notices in Payments.');
	expect(linksOf(missingNotices.host)).toEqual([['Payments', '/admin/payments']]);

	const missingOrg = detail({
		...LIVE,
		takesGifts: false,
		readiness: [
			{ job: 'organisation', severity: 'blocker' },
			{ job: 'processor', severity: 'resolved' }
		]
	});
	expect(linksOf(missingOrg.host)).toEqual([['Organization', '/admin/settings/organisation']]);

	const missingBoth = detail({
		...LIVE,
		takesGifts: false,
		readiness: [
			{ job: 'organisation', severity: 'blocker' },
			{ job: 'processor', severity: 'blocker' }
		]
	});
	expect(linksOf(missingBoth.host)).toEqual([
		['Organization', '/admin/settings/organisation'],
		['Payments', '/admin/payments']
	]);

	const otherPaymentBlocker = detail({
		...LIVE,
		takesGifts: false,
		readiness: null
	});
	expect(otherPaymentBlocker.host.textContent).toContain('Check Payments.');
	expect(linksOf(otherPaymentBlocker.host)).toEqual([['Payments', '/admin/payments']]);
});

it('calls an approved page live only while visitors can open it', () => {
	const changes = { live: fields, state: 'changes' } as const;
	const open = detail(changes).host;
	expect(open.querySelector('header .ds-badge')?.textContent).toBe('Live');
	expect(open.textContent).toContain('The live version stays the same unless you approve.');
	expect(open.textContent).toContain('No changes to the live campaign.');
	const shut = detail({ ...changes, takesGifts: false }).host.textContent;
	expect(shut).toContain('The approved version stays the same unless you approve.');
	expect(shut).toContain('No changes to the approved campaign.');
	for (const text of [shut, detail({ ...LIVE, takesGifts: false }).host.textContent])
		expect(text).not.toMatch(/live/i);
});

it('holds approval of changes to a page off public view, says why, and still takes a decline', () => {
	const { click, sent, host, dialog } = detail({
		live: fields,
		state: 'changes',
		version: 1,
		hidden: true
	});
	click('Approve changes');
	expect(sent).toHaveLength(0);
	expect(host.textContent).toContain('You can’t approve changes while this page is hidden.');
	expect(host.textContent).toContain('No changes to the approved campaign.');
	click('Decline');
	expect(dialog().textContent).toContain('They can’t submit changes while the page is hidden.');
	expect(dialog().textContent).not.toContain('submit it twice more');
	click('Decline', dialog());
	expect(sent[0]?.get('review_id')).toBe('review-3');
});

it('says why an approval was refused, beside the decision', () => {
	const stale = 'This request has changed. Refresh the page to see the current version.';
	const { host } = detail(
		{},
		{ form: { id: 'supporter-page-approve', result: { initialValue: {}, error: { '': [stale] } } } }
	);
	expect(host.querySelector('aside [role="alert"]')?.textContent).toContain(stale);
});

it('shows a link-only edit as both full addresses without opening the submitted link', () => {
	const story = (href: string) =>
		JSON.stringify({
			type: 'doc',
			content: [
				{
					type: 'paragraph',
					content: [{ type: 'text', text: 'Volunteer', marks: [{ type: 'link', attrs: { href } }] }]
				}
			]
		});
	const live = { ...fields, story: story('https://pantry.example/volunteer') };
	const proposed = { ...fields, story: story('https://new.example/another') };
	const { host, click, sent } = detail({
		state: 'changes',
		live,
		proposed,
		content: proposed,
		publicHref: '/f/pantry'
	});
	expect(host.textContent).toContain('https://pantry.example/volunteer');
	expect(host.textContent).toContain('https://new.example/another');
	expect(host.querySelector('a[href^="https:"]')).toBeNull();
	click('Approve changes');
	expect(sent[0]?.get(WHICH_FORM)).toBe('supporter-page-approve');
});

it('lets staff correct a decline message before sending it with the optional block', () => {
	const { sent, click, dialog, message } = detail();
	click('Decline');
	const box = message('a'.repeat(501));
	click('Decline', dialog());
	expect(sent).toHaveLength(0);
	expect(document.activeElement).toBe(box);
	message('Please use your own photos.');
	const block = dialog().querySelector<HTMLInputElement>('[name="block"]');
	act(() => block?.click());
	click('Decline', dialog());
	expect(Object.fromEntries(sent[0] ?? [])).toEqual({
		[WHICH_FORM]: 'supporter-page-decline',
		review_id: 'review-3',
		message: 'Please use your own photos.',
		block: 'on'
	});
});

it('confirms a permanent end and posts the campaign id with the message', () => {
	const { click, message, sent, dialog } = detail(LIVE);
	click('End campaign');
	expect(sent).toHaveLength(0);
	message('Thanks for running this drive.');
	click('End campaign', dialog());
	expect(Object.fromEntries(sent[0] ?? [])).toEqual({
		[WHICH_FORM]: 'supporter-page-end',
		page_id: 'winter',
		message: 'Thanks for running this drive.'
	});
});

const outcome = (host: Element) => host.querySelector('aside [role="status"]')?.textContent?.trim();

it('sends an end once, keeps its text through a refusal, and closes when it lands', () => {
	const { click, message, sent, dialog, host, answered } = detail(LIVE);
	click('End campaign');
	const box = message('Thanks for running this drive.');
	click('End campaign', dialog());
	answered({ pending: true, answer: null });
	click('End campaign', dialog());
	expect(sent).toHaveLength(1);

	const ended = 'This campaign had already ended, so no email was sent this time.';
	const result = { initialValue: {}, error: { '': [ended] } };
	answered({ pending: false, answer: { form: { id: 'supporter-page-end', result } } });
	expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(ended);
	expect(box.value).toBe('Thanks for running this drive.');

	answered({ pending: false, answer: { landed: 'ended' } });
	expect(host.querySelector('dialog')).toBeNull();
	expect(outcome(host)).toBe('Campaign ended.');
});

it('keeps the end dialog and its text up over a campaign that turns out to have ended, its press held', () => {
	let end = () => {};
	const { click, message, host, sent, dialog, answered } = mount((reviewAction) => {
		const [ended, setEnded] = useState(false);
		end = () => setEnded(true);
		const over = ended ? ({ ...LIVE, state: 'ended', endedOn: '2026-04-04' } as const) : LIVE;
		return (
			<StaffCampaign
				campaign={{ ...campaign, ...over }}
				deployer={true}
				reviewAction={reviewAction}
			/>
		);
	});
	click('End campaign');
	const box = message('Thanks for running this drive.');
	act(() => end());
	const result = { initialValue: {}, error: { '': ['This campaign had already ended.'] } };
	answered({ pending: false, answer: { form: { id: 'supporter-page-end', result } } });
	click('End campaign', dialog());
	expect(sent).toHaveLength(0);
	expect(dialog().textContent).not.toContain('We’ll email');
	expect(host.textContent).toContain('This campaign no longer takes new gifts');
	expect(host.querySelector('dialog textarea')).toBe(box);
	expect(box.value).toBe('Thanks for running this drive.');
	click('Cancel');
	expect(host.querySelector('dialog')).toBeNull();
	expect(document.activeElement).toBe(host.querySelector('h1'));
});

it('shows a goal as met only once it is', () => {
	const percent = (raisedMinor: number) =>
		detail({ raisedMinor })
			.host.querySelector('[role="progressbar"]')
			?.getAttribute('aria-valuetext');
	expect(percent(49_800)).toBe('99% of goal');
	expect(percent(50_000)).toBe('100% of goal');
});

it.each([
	[{}, 'Approve', 'Campaign approved.'],
	[{ live: fields }, 'Approve changes', 'Changes approved.']
])('says which was approved, a campaign or changes to one', (over, name, said) => {
	// once approved, the campaign is read again, and it reads as live either way.
	let reread = () => {};
	const { click, host, answered } = mount((reviewAction) => {
		const [approved, setApproved] = useState(false);
		reread = () => setApproved(true);
		const now = { ...campaign, ...over, ...(approved ? LIVE : {}) };
		return <StaffCampaign campaign={now} deployer={true} reviewAction={reviewAction} />;
	});
	click(name);
	act(() => reread());
	answered({ pending: false, answer: { landed: 'approved' } });
	expect(outcome(host)).toBe(said);
});

it.each([
	[false, 'Request declined.'],
	[true, 'Request declined. maya@example.org is blocked.']
])('says the address is blocked only where the decline blocked it: %s', (block, said) => {
	const { click, host, dialog, answered } = detail();
	click('Decline');
	if (block) act(() => dialog().querySelector<HTMLInputElement>('[name="block"]')?.click());
	click('Decline', dialog());
	answered({ pending: false, answer: { landed: 'declined' } });
	expect(outcome(host)).toBe(said);
});

it('says an end withdraws changes only where some are waiting', () => {
	const withdrawn = 'The changes waiting for approval will be withdrawn.';
	const none = detail(LIVE);
	none.click('End campaign');
	expect(none.dialog().textContent).not.toContain(withdrawn);
	const waiting = detail({ ...LIVE, state: 'changes', proposed: fields, reviewId: 'review-3' });
	waiting.click('End campaign');
	expect(waiting.dialog().textContent).toContain(withdrawn);
});

it('moves focus to the heading once an approval takes its own press away', () => {
	const { click, host, answered } = detail();
	click('Approve');
	answered({ pending: false, answer: { landed: 'approved' } });
	expect(document.activeElement).toBe(host.querySelector('h1'));
});

const blockedList = (reviewAction: ReviewAction) => (
	<>
		<h1 tabIndex={-1}>Campaigns</h1>
		<SupporterTab
			reviewAction={reviewAction}
			filtering={tableFiltering([], new URLSearchParams(), () => {})}
			onLoadMore={async () => null}
			listedUnder=""
			tab={{
				enabled: true,
				mayManage: true,
				pages: [],
				total: 0,
				next: null,
				filters: [],
				filtered: false,
				queueLimit: 25,
				waitingIds: [],
				blocked: [
					{ email: 'sam@example.org', blockedAt: '2026-04-03T12:00:00Z' },
					{ email: 'jo@example.org', blockedAt: '2026-04-02T12:00:00Z' }
				]
			}}
		/>
	</>
);

it('leaves the focus alone when the tab is opened again after an unblock', () => {
	const { host } = mount(blockedList, { landed: 'unblocked' });
	expect(document.activeElement).not.toBe(host.querySelector('h1'));
});

it('unblocks the address on the pressed row, then moves focus to the heading', () => {
	const { click, sent, host, answered } = mount(blockedList);
	click('Unblock jo@example.org');
	expect(sent.map((body) => Object.fromEntries(body))).toEqual([
		{ [WHICH_FORM]: 'supporter-page-unblock', email: 'jo@example.org' }
	]);
	answered({ pending: true, answer: null });
	answered({ pending: false, answer: { landed: 'unblocked' } });
	expect(document.activeElement).toBe(host.querySelector('h1'));
});

it('waits for the second unblock’s own answer before announcing it or showing an old refusal', () => {
	const { click, host, answered } = mount(blockedList);
	const status = () => host.querySelector('.ds-sr-only[role="status"]')?.textContent?.trim();

	click('Unblock sam@example.org');
	answered({ pending: false, answer: { landed: 'unblocked' } });
	expect(status()).toBe('sam@example.org unblocked.');

	click('Unblock jo@example.org');
	expect(status()).toBe('');
	answered({ pending: true, answer: { landed: 'unblocked' } });
	expect(status()).toBe('');
	answered({ pending: false, answer: { landed: 'unblocked' } });
	expect(status()).toBe('jo@example.org unblocked.');

	const refused = 'Couldn’t unblock this address.';
	const refusal = {
		form: { id: 'supporter-page-unblock', result: { initialValue: {}, error: { '': [refused] } } }
	};
	click('Unblock sam@example.org');
	answered({ pending: false, answer: refusal });
	expect(host.textContent).toContain(refused);

	click('Unblock jo@example.org');
	expect(host.textContent).not.toContain(refused);
});

it('marks an Unblock button busy only while an unblock is sending, not while another action sends', () => {
	const { click, host, answered } = mount((reviewAction) => (
		<SupporterTab
			reviewAction={reviewAction}
			filtering={tableFiltering([], new URLSearchParams(), () => {})}
			onLoadMore={async () => null}
			listedUnder=""
			tab={{
				...queue,
				blocked: [{ email: 'sam@example.org', blockedAt: '2026-04-03T12:00:00Z' }]
			}}
		/>
	));
	const unblockButton = () =>
		host.querySelector<HTMLButtonElement>('[aria-label="Unblock sam@example.org"]');

	click('Unblock sam@example.org');
	answered({ pending: true, answer: null });
	expect(unblockButton()?.getAttribute('aria-busy')).toBe('true');
	answered({
		pending: false,
		answer: {
			form: {
				id: 'supporter-page-unblock',
				result: { initialValue: {}, error: { '': ['Try again.'] } }
			}
		}
	});
	expect(unblockButton()?.getAttribute('aria-busy')).toBeNull();

	click('Select Fall by Sam');
	click('Decline selected');
	click('Decline selected', host.querySelector('dialog') as Element);
	answered({ pending: true, answer: null });
	expect(unblockButton()?.getAttribute('aria-busy')).toBeNull();
});

it('waits for a second decision’s own answer on StaffCampaign before announcing it', () => {
	let reread = () => {};
	const { click, host, dialog, answered } = mount((reviewAction) => {
		const [approved, setApproved] = useState(false);
		reread = () => setApproved(true);
		const now = { ...campaign, ...(approved ? LIVE : {}) };
		return <StaffCampaign campaign={now} deployer={true} reviewAction={reviewAction} />;
	});

	click('Approve');
	act(() => reread());
	answered({ pending: false, answer: { landed: 'approved' } });
	expect(outcome(host)).toBe('Campaign approved.');

	click('End campaign');
	click('End campaign', dialog());
	expect(outcome(host)).toBe('');
	answered({ pending: true, answer: { landed: 'approved' } });
	expect(outcome(host)).toBe('');
	answered({ pending: false, answer: { landed: 'ended' } });
	expect(outcome(host)).toBe('Campaign ended.');
});

const queue: ComponentProps<typeof SupporterTab>['tab'] = {
	enabled: true,
	mayManage: true,
	pages: [
		{
			id: 'winter',
			reviewId: 'first',
			supporterName: 'Maya',
			title: 'Winter',
			status: 'waiting'
		},
		{ id: 'spring', reviewId: null, supporterName: 'Jay', title: 'Spring', status: 'live' },
		{ id: 'fall', reviewId: 'second', supporterName: 'Sam', title: 'Fall', status: 'changes' }
	],
	total: 3,
	next: null,
	filters: [],
	filtered: false,
	queueLimit: 2,
	waitingIds: ['first', 'second'],
	blocked: []
};

it('selects only requests awaiting decisions and sends the confirmed set', () => {
	const { click, sent, host, dialog } = mount((reviewAction) => (
		<SupporterTab
			reviewAction={reviewAction}
			filtering={tableFiltering([], new URLSearchParams(), () => {})}
			onLoadMore={async () => null}
			listedUnder=""
			tab={queue}
		/>
	));
	expect(host.querySelector('a[href="/admin/supporter-pages/winter/review"]')).not.toBeNull();
	expect(host.textContent).toContain('paused until you approve or decline');
	click('Select all waiting requests shown');
	expect(host.textContent).toContain('2 selected');
	click('Clear');
	expect(host.textContent).not.toContain('Decline selected');
	expect(document.activeElement).toBe(
		host.querySelector('[aria-label="Select all waiting requests shown"]')
	);
	click('Select Fall by Sam');
	click('Decline selected');
	expect(dialog().textContent).toContain('Decline 1 request?');
	expect(sent).toHaveLength(0);
	click('Decline selected', dialog());
	expect(Object.fromEntries(sent[0] ?? [])).toEqual({
		[WHICH_FORM]: 'supporter-page-bulk',
		ids: 'second',
		message: ''
	});
});

it.each([
	['a filter', { listedUnder: 'status=waiting' }],
	['a decision', { tab: { ...queue, waitingIds: ['second'] } }],
	['its row leaving a filtered list', { tab: { ...queue, pages: queue.pages.slice(0, 1) } }]
])('drops the selection and its dialog after %s', (_change, over) => {
	let reread = () => {};
	const { click, host } = mount((reviewAction) => {
		const [again, setAgain] = useState(false);
		reread = () => setAgain(true);
		return (
			<SupporterTab
				reviewAction={reviewAction}
				filtering={tableFiltering([], new URLSearchParams(), () => {})}
				onLoadMore={async () => null}
				listedUnder=""
				tab={queue}
				{...(again && over)}
			/>
		);
	});
	click('Select Fall by Sam');
	click('Decline selected');
	act(() => reread());
	expect(host.querySelector('dialog')).toBeNull();
	expect(host.textContent).not.toContain('1 selected');
	click('Select Winter by Maya');
	expect(host.querySelector('dialog')).toBeNull();
});

it.each([
	[0, '0 supporter campaigns match these filters'],
	[1, '1 supporter campaign matches these filters'],
	[3, '3 supporter campaigns match these filters']
])('announces the filtered match count of %s', (total, words) => {
	const tab = (filtered: boolean) => (reviewAction: ReviewAction) => (
		<SupporterTab
			reviewAction={reviewAction}
			filtering={tableFiltering([], new URLSearchParams(), () => {})}
			onLoadMore={async () => null}
			listedUnder=""
			tab={{ ...queue, ...(total === 0 && { pages: [], waitingIds: [] }), total, filtered }}
		/>
	);
	const filtered = mount(tab(true));
	expect(
		filtered.host.querySelector('.adm-review-table > [role="status"]')?.textContent?.trim()
	).toBe(words);
	const unfiltered = mount(tab(false));
	expect(
		unfiltered.host.querySelector('.adm-review-table > [role="status"]')?.textContent?.trim()
	).toBe('');
});

it('drops the rows loaded past the first batch once a request is decided', async () => {
	let reread = () => {};
	const summer = {
		id: 'summer',
		reviewId: 'third',
		supporterName: 'Lee',
		title: 'Summer',
		status: 'waiting'
	} as const;
	const { click, host } = mount((reviewAction) => {
		const [again, setAgain] = useState(false);
		reread = () => setAgain(true);
		return (
			<SupporterTab
				reviewAction={reviewAction}
				filtering={tableFiltering([], new URLSearchParams(), () => {})}
				onLoadMore={async () => ({ rows: [summer], next: null, total: 4 })}
				listedUnder=""
				tab={{ ...queue, total: 4, next: 'after-fall', ...(again && { waitingIds: ['second'] }) }}
			/>
		);
	});
	const summerBox = () => host.querySelector('[aria-label="Select Summer by Lee"]');
	click('Load more');
	await act(async () => {});
	expect(summerBox()).not.toBeNull();
	act(() => reread());
	expect(summerBox()).toBeNull();
});
