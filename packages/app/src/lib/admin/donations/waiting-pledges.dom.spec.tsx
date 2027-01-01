import { DataTable } from '@better-giving/operator/components/data/DataTable';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, data, Link, useLoaderData, useLocation } from 'react-router';
import { useTableFilters } from '$lib/admin/table-filters';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { MARK_RECEIVED_FORM_ID } from '$lib/donations/pledge-forms';
import { WHICH_FORM } from '$lib/forms/definition';
import { clientAction } from '../../../routes/_app.admin.donations._index';
import { UNREACHED } from '../unreached';
import { browserIn } from '../viewer-time.testing';
import { GIFTS_FRAME_ID, type GiftRow, GiftsTable } from './gifts-table';
import {
	MarkedReceived,
	useLastReceived,
	WaitingCard,
	type WaitingCardProps,
	type WaitingPledge
} from './waiting-pledges';

// the "Waiting to arrive" card and its Mark received dialog, mounted under the Donations screen's index
// route with its outcome line above and the real gifts table beside it.
// each press goes through the route's `clientAction`, whose server action answers as the test says,
// and the loader reads the waiting list back, so a press that lands redraws the card from what is
// still waiting. happy-dom implements `showModal()` as a flag with no top layer,
// so focus is asserted only where this card and the Modal move it themselves.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Waiting = WaitingCardProps['waiting'];

const MAYA: WaitingPledge = {
	id: 'pledge-maya',
	method: 'stock',
	donorName: 'Maya Okafor',
	donorEmail: 'maya.okafor@example.org',
	pledged: '50 shares of AAPL',
	reference: 'CFCP-AAPL-7Q2D',
	pledgedAt: '2026-11-13T03:00:00.000Z',
	told: true
};

const JAMES: WaitingPledge = {
	id: 'pledge-james',
	method: 'ira_qcd',
	donorName: 'James Whitfield',
	donorEmail: 'j.whitfield@example.com',
	pledged: '$5,000.00 from Fidelity Investments',
	reference: 'CFCP-IRA-4K9M',
	pledgedAt: '2026-11-09T12:00:00.000Z',
	told: false
};

const GIFT = {
	id: '019fb300-0000-7000-8000-000000000001',
	donorName: 'Ada Lovelace',
	donorEmail: null,
	amount: { currency: 'USD', figure: '20.00', quoted: null, frequency: 'One-time' },
	receivedAt: '2026-11-12T16:12:00.000Z',
	origin: null,
	note: null,
	noteStanding: 'private',
	status: 'completed',
	method: 'Card',
	tribute: null,
	program: null,
	trackingId: null,
	match: null
} as unknown as GiftRow;

const BOTH: Waiting = { total: 2, receipts: true, pledges: [MAYA, JAMES] };

function mount(tree: ReactNode): HTMLElement {
	const root = document.createElement('div');
	document.body.appendChild(root);
	const mounted = createRoot(root);
	act(() => mounted.render(tree));
	onTestFinished(() => {
		act(() => mounted.unmount());
		root.remove();
	});
	return root;
}

/** what the action does with a press: the waiting list it leaves, and what it answers or awaits. */
type Answer = (body: FormData, waiting: Waiting) => [Waiting, unknown];

/** the action as the route answers a press that records the gift. */
const recording: Answer = (body, waiting) => {
	const id = String(body.get('pledge_id'));
	const pledges = waiting.pledges.filter((one) => one.id !== id);
	const donor = waiting.pledges.find((one) => one.id === id)?.donorName ?? null;
	return [
		{ total: pledges.length, receipts: waiting.receipts, pledges },
		{
			received: {
				pledgeId: id,
				amount: `$${String(body.get('value'))}`,
				donorName: donor,
				receivedOn: String(body.get('received_on'))
			}
		}
	];
};

async function screen(stored: Waiting, answer: Answer, next: string | null = null) {
	let waiting = stored;
	const posted: FormData[] = [];
	/** the search of every load, the press's own revalidations included. */
	const searches: string[] = [];
	const Page = () => {
		const now = useLoaderData() as Waiting;
		const { search } = useLocation();
		return createElement(
			'div',
			{ 'data-search': search },
			createElement(MarkedReceived),
			now.total > 0 ? createElement(WaitingCard, { waiting: now }) : null,
			// another scrolling frame ahead of the gifts table, which a page-wide lookup would find first.
			createElement(DataTable, {
				caption: 'Another table.',
				columns: [{ key: 'name', label: 'Name' }],
				rows: [{ id: 'other-row', cells: { name: 'Elsewhere' } }]
			}),
			// the real table, whose own `frameId` is the landing's address.
			createElement(GiftsTable, {
				donations: [GIFT],
				next,
				filters: [],
				filtering: useTableFilters([]),
				filtered: false,
				waiting: now.total > 0,
				received: useLastReceived()
			}),
			// stand-ins for the gifts table's filter and pager, which navigate the route's search.
			createElement(Link, { to: '/admin/donations?status=refunded' }, 'Refunded'),
			createElement(Link, { to: '/admin/donations' }, 'All gifts')
		);
	};
	const Stub = createRoutesStub([
		{
			path: '/admin/donations',
			children: [
				{
					index: true,
					loader: ({ request }) => {
						searches.push(new URL(request.url).search);
						return waiting;
					},
					action: (args) =>
						clientAction({
							...args,
							serverAction: async () => {
								const body = await args.request.formData();
								posted.push(body);
								const [next, said] = answer(body, waiting);
								waiting = next;
								return said;
							}
						} as never),
					Component: Page,
					HydrateFallback: () => null
				}
			]
		}
	]);
	const root = mount(createElement(Stub, { initialEntries: ['/admin/donations'] }));
	await vi.waitFor(() => expect(root.querySelector(`#${GIFTS_FRAME_ID}`)).not.toBeNull());
	return { root, posted, searches };
}

/** the search the screen last drew for. */
const drawnFor = (root: HTMLElement) =>
	root.querySelector('[data-search]')?.getAttribute('data-search');

function rowOf(root: HTMLElement, donor: string): HTMLElement {
	const found = [...root.querySelectorAll<HTMLElement>('li')].find((one) =>
		one.textContent?.includes(donor)
	);
	if (found === undefined) throw new Error(`no row for ${donor}`);
	return found;
}

function button(within: Element, name: string): HTMLButtonElement {
	const found = [...within.querySelectorAll('button')].find((one) => one.textContent === name);
	if (found === undefined) throw new Error(`no ${name} button`);
	return found;
}

function box(within: Element, label: string): HTMLInputElement {
	const named = [...within.querySelectorAll('label')].find((one) => one.textContent === label);
	const found = named === undefined ? null : document.getElementById(named.htmlFor);
	if (!(found instanceof HTMLInputElement)) throw new Error(`no box labelled ${label}`);
	return found;
}

/** the value written as a keystroke would, so react's own tracker sees it change. */
async function type(target: HTMLInputElement, text: string): Promise<void> {
	await act(async () => {
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(target, text);
		target.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

/** a press, committed; what it sets off is waited for by what it should come to. */
async function press(target: HTMLElement): Promise<void> {
	target.focus();
	await act(async () => target.click());
}

/** the dialog's Mark received pressed, and its press waited for until the action has it. */
async function markReceived(dialog: HTMLDialogElement, posted: readonly FormData[]): Promise<void> {
	const before = posted.length;
	await press(button(dialog, 'Mark received'));
	await vi.waitFor(() => expect(posted).toHaveLength(before + 1));
}

async function open(root: HTMLElement, donor: string): Promise<HTMLDialogElement> {
	await press(
		button(
			rowOf(root, donor),
			`Mark received, ${donor}, ${donor === 'Maya Okafor' ? MAYA.pledged : JAMES.pledged}`
		)
	);
	const dialog = root.querySelector('dialog');
	if (dialog === null) throw new Error('no dialog opened');
	return dialog;
}

async function fill(dialog: HTMLDialogElement): Promise<void> {
	await type(box(dialog, 'Value received'), '9512.40');
	await type(box(dialog, 'Date received'), '2026-11-18');
}

describe('the waiting card', () => {
	it('lists each pledge with who, what, the day, what the donor did and the reference', async () => {
		// the evening of the 12th for the staff member, and the 13th in UTC.
		browserIn('America/Los_Angeles');
		const { root } = await screen(BOTH, recording);
		const badge = root.querySelector('.ds-badge');

		expect(root.querySelector('h2')?.textContent).toBe('Waiting to arrive');
		expect(badge?.textContent).toBe('2 pledges');
		expect(rowOf(root, 'Maya Okafor').textContent).toBe(
			'Maya Okaformaya.okafor@example.org50 shares of AAPLPledged Nov 12, 2026Donor contacted brokerReference CFCP-AAPL-7Q2DMark received, Maya Okafor, 50 shares of AAPL'
		);
		expect(rowOf(root, 'James Whitfield').textContent).toContain('IRA (QCD)');
		expect(rowOf(root, 'James Whitfield').textContent).toContain('Instructions shown');
		expect(rowOf(root, 'Maya Okafor').textContent).not.toContain('IRA (QCD)');
	});

	it('says a donor giving from an IRA asked their custodian', async () => {
		const { root } = await screen(
			{ total: 1, receipts: true, pledges: [{ ...JAMES, told: true }] },
			recording
		);

		expect(rowOf(root, 'James Whitfield').textContent).toContain('Donor asked custodian');
	});

	it('names each Mark received by its row, the row’s words seen by a reader alone', async () => {
		const { root } = await screen(BOTH, recording);
		const mark = button(
			rowOf(root, 'Maya Okafor'),
			'Mark received, Maya Okafor, 50 shares of AAPL'
		);

		expect(mark.type).toBe('button');
		expect(mark.querySelector('.adm-vh')?.textContent).toBe(', Maya Okafor, 50 shares of AAPL');
		expect(root.querySelector('[disabled]')).toBeNull();
	});
});

const ALREADY_RECEIVED =
	'This gift was already marked received. Reload the page to see it in the list.';
/** the action as the route answers a press on a pledge already received. */
const alreadyReceived = (waiting: Waiting): [Waiting, unknown] => [
	waiting,
	data(
		{
			form: {
				id: MARK_RECEIVED_FORM_ID,
				result: { status: 'error', error: { '': [ALREADY_RECEIVED] } }
			}
		},
		{ status: 409 }
	)
];
const alertIn = (dialog: Element | null) => dialog?.querySelector('[role="alert"]') ?? null;

describe('the Mark received dialog', () => {
	it('is the registry dialog, opened modal and named by its heading, with both boxes', async () => {
		const { root } = await screen(BOTH, recording);
		const dialog = await open(root, 'Maya Okafor');

		expect(dialog.classList.contains('ds-dialog')).toBe(true);
		expect(dialog.open).toBe(true);
		expect(document.getElementById(dialog.getAttribute('aria-labelledby') ?? '')?.textContent).toBe(
			'Mark received'
		);
		expect(dialog.textContent).toContain(
			'50 shares of AAPL from Maya Okafor, reference CFCP-AAPL-7Q2D.'
		);
		const value = box(dialog, 'Value received');
		expect(document.getElementById(`${value.id}-affix`)?.textContent).toBe('$');
		expect(value.getAttribute('aria-describedby')?.split(' ')).toContain(`${value.id}-affix`);
		expect(box(dialog, 'Date received').type).toBe('date');
		expect(button(dialog, 'Mark received').type).toBe('submit');
		expect(button(dialog, 'Cancel').type).toBe('button');
		expect(dialog.querySelector('[disabled]')).toBeNull();
	});

	it('says in its description that confirming emails the donor a receipt', async () => {
		const { root } = await screen(BOTH, recording);
		const dialog = await open(root, 'Maya Okafor');
		const description = document.getElementById(dialog.getAttribute('aria-describedby') ?? '');

		expect(description?.querySelector('p')?.textContent).toBe(
			'50 shares of AAPL from Maya Okafor, reference CFCP-AAPL-7Q2D. Marking this received emails the donor a receipt.'
		);
		expect(dialog.querySelector('h2')?.textContent).toBe('Mark received');
	});

	it('promises no receipt for a pledge whose donor gave no email', async () => {
		const { root } = await screen(
			{ total: 1, receipts: true, pledges: [{ ...MAYA, donorEmail: null }] },
			recording
		);
		const dialog = await open(root, 'Maya Okafor');
		const description = document.getElementById(dialog.getAttribute('aria-describedby') ?? '');

		expect(description?.querySelector('p')?.textContent).toBe(
			'50 shares of AAPL from Maya Okafor, reference CFCP-AAPL-7Q2D.'
		);
		expect(dialog.textContent).not.toContain('receipt');
	});

	it('promises no receipt where this deployment sends no mail', async () => {
		const { root } = await screen({ ...BOTH, receipts: false }, recording);
		const dialog = await open(root, 'Maya Okafor');
		const description = document.getElementById(dialog.getAttribute('aria-describedby') ?? '');

		expect(description?.querySelector('p')?.textContent).toBe(
			'50 shares of AAPL from Maya Okafor, reference CFCP-AAPL-7Q2D.'
		);
		expect(dialog.textContent).not.toContain('receipt');
	});

	it('gives focus back to the row’s press when it is cancelled', async () => {
		const { root, posted } = await screen(BOTH, recording);
		const dialog = await open(root, 'James Whitfield');
		await press(button(dialog, 'Cancel'));

		expect(root.querySelector('dialog')).toBeNull();
		expect(document.activeElement?.textContent).toBe(
			'Mark received, James Whitfield, $5,000.00 from Fidelity Investments'
		);
		expect(posted).toHaveLength(0);
	});

	it('posts the pledge, the value and the day, then closes onto the card', async () => {
		const { root, posted } = await screen(BOTH, recording);
		const dialog = await open(root, 'Maya Okafor');
		await fill(dialog);
		await markReceived(dialog, posted);

		expect(posted.map((body) => body.get(WHICH_FORM))).toEqual([MARK_RECEIVED_FORM_ID]);
		expect(posted[0]?.get('pledge_id')).toBe(MAYA.id);
		expect(posted[0]?.get('value')).toBe('9,512.40');
		expect(posted[0]?.get('received_on')).toBe('2026-11-18');
		await vi.waitFor(() => expect(root.querySelectorAll('li')).toHaveLength(1));
		expect(root.querySelector('dialog')).toBeNull();
		expect(document.activeElement?.textContent).toBe('Waiting to arrive');
	});

	// happy-dom lays nothing out, so the frame's view and the table's width are stated here: the
	// table drops the frame's tab stop (`-1`, still focusable) when the two fit and keeps it (`0`)
	// when it is wider. the table ahead of the gifts table is laid out the same way, and must not
	// take the focus: the landing is the element with GIFTS_FRAME_ID.
	it.each([
		{ fits: 'fits its frame', view: 600, tabindex: '-1' },
		{ fits: 'is wider than its frame', view: 200, tabindex: '0' }
	])(
		'closes onto the gifts table when the last pledge is marked and the table $fits',
		async ({ view, tabindex }) => {
			vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
				this: Element
			) {
				return this.matches('.ds-table-scroll') ? view : 0;
			});
			vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (
				this: Element
			) {
				return this.matches('.ds-table-scroll') ? Math.max(view, 400) : 0;
			});
			const { root, posted } = await screen({ ...BOTH, total: 1, pledges: [MAYA] }, recording);
			const dialog = await open(root, 'Maya Okafor');
			await fill(dialog);
			await markReceived(dialog, posted);

			const frame = document.getElementById(GIFTS_FRAME_ID);
			await vi.waitFor(() => {
				expect(root.querySelector('h2')).toBeNull();
				expect(document.activeElement).toBe(frame);
			});
			expect(root.querySelectorAll('div.ds-table-scroll')).toHaveLength(2);
			expect(frame?.getAttribute('tabindex')).toBe(tabindex);
		}
	);

	it('flags the box a 400 refuses', async () => {
		const { root, posted } = await screen(BOTH, (_, waiting) => [
			waiting,
			data(
				{
					form: {
						id: MARK_RECEIVED_FORM_ID,
						result: { status: 'error', error: { value: ['must be more than zero'] } }
					}
				},
				{ status: 400 }
			)
		]);
		const dialog = await open(root, 'Maya Okafor');
		await fill(dialog);
		await markReceived(dialog, posted);

		const value = box(dialog, 'Value received');
		await vi.waitFor(() => expect(value.getAttribute('aria-invalid')).toBe('true'));
		expect(root.querySelector('dialog')).toBe(dialog);
		expect(document.getElementById(`${value.id}-err`)?.textContent).toBe('must be more than zero');
	});

	it('stays open over its sentence when the pledge was already received', async () => {
		const { root, posted } = await screen(BOTH, (_, waiting) => alreadyReceived(waiting));
		const dialog = await open(root, 'Maya Okafor');
		await fill(dialog);
		await markReceived(dialog, posted);

		await vi.waitFor(() => expect(alertIn(dialog)?.textContent).toBe(ALREADY_RECEIVED));
		expect(root.querySelector('dialog')).toBe(dialog);
	});

	it('shows another pledge’s dialog none of the refusal the last one was answered with', async () => {
		let release: () => void = () => {};
		const { root, posted } = await screen(BOTH, (body, waiting) => {
			if (body.get('pledge_id') === MAYA.id) return alreadyReceived(waiting);
			const [next, said] = recording(body, waiting);
			return [next, new Promise((done) => (release = () => done(said)))];
		});
		const maya = await open(root, 'Maya Okafor');
		await fill(maya);
		await markReceived(maya, posted);
		await vi.waitFor(() => expect(alertIn(maya)?.textContent).toBe(ALREADY_RECEIVED));
		await press(button(maya, 'Cancel'));

		const james = await open(root, 'James Whitfield');
		expect(alertIn(james)).toBeNull();
		await fill(james);
		await markReceived(james, posted);

		// James's press is still out, and the only answer in hand is Maya's.
		expect(button(james, 'Mark received').getAttribute('aria-busy')).toBe('true');
		expect(alertIn(james)).toBeNull();

		await act(async () => release());
		await vi.waitFor(() => expect(root.querySelector('dialog')).toBeNull());
		expect(posted.map((body) => body.get('pledge_id'))).toEqual([MAYA.id, JAMES.id]);
	});

	it('stays open over what it typed when the press never reaches the server', async () => {
		const { root, posted } = await screen(BOTH, () => {
			throw new TypeError('Failed to fetch');
		});
		const dialog = await open(root, 'Maya Okafor');
		await fill(dialog);
		await markReceived(dialog, posted);

		await vi.waitFor(() => expect(alertIn(dialog)?.textContent).toBe(UNREACHED));
		const still = root.querySelector('dialog');
		expect(still).toBe(dialog);
		expect(box(still ?? dialog, 'Value received').value).toBe('9,512.40');
		const row = rowOf(root, 'Maya Okafor');
		const again = button(row, `Mark received, Maya Okafor, ${MAYA.pledged}`);
		expect(again.getAttribute('aria-busy')).not.toBe('true');
		expect(again.getAttribute('aria-disabled')).not.toBe('true');
	});

	it('fills in today as the day received', async () => {
		// local noon, so the literal day holds in any zone the suite runs in. only `Date` is faked:
		// the screen's own awaits and `vi.waitFor` keep real timers.
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date(2026, 10, 18, 12, 0, 0));
		onTestFinished(() => {
			vi.useRealTimers();
		});

		const { root } = await screen(BOTH, recording);
		const dialog = await open(root, 'Maya Okafor');

		expect(box(dialog, 'Date received').value).toBe('2026-11-18');
	});

	it('keeps Cancel from closing it while the press is out, so the refusal lands in it', async () => {
		let release: () => void = () => {};
		const { root, posted } = await screen(BOTH, (_, waiting) => {
			const [next, said] = alreadyReceived(waiting);
			return [next, new Promise((done) => (release = () => done(said)))];
		});
		const dialog = await open(root, 'Maya Okafor');
		await fill(dialog);
		await markReceived(dialog, posted);
		const cancel = button(dialog, 'Cancel');
		await press(cancel);

		expect(root.querySelector('dialog')).toBe(dialog);
		expect(cancel.getAttribute('aria-disabled')).toBe('true');
		expect(cancel.hasAttribute('disabled')).toBe(false);

		await act(async () => release());
		await vi.waitFor(() => expect(alertIn(dialog)?.textContent).toBe(ALREADY_RECEIVED));
		expect(cancel.getAttribute('aria-disabled')).toBeNull();
		await press(cancel);
		expect(root.querySelector('dialog')).toBeNull();
	});

	it('opens again empty, without the refusal it was closed on', async () => {
		const { root, posted } = await screen(BOTH, (_, waiting) => alreadyReceived(waiting));
		const first = await open(root, 'Maya Okafor');
		await fill(first);
		await markReceived(first, posted);
		await vi.waitFor(() => expect(alertIn(first)?.textContent).toBe(ALREADY_RECEIVED));
		await press(button(first, 'Cancel'));

		const again = await open(root, 'Maya Okafor');
		expect(alertIn(again)).toBeNull();
		expect(box(again, 'Value received').value).toBe('');
	});
});

describe('the line a landed Mark received leaves', () => {
	const statusOf = (root: HTMLElement) => root.querySelector('[role="status"]');

	it('is there empty before any press', async () => {
		const { root } = await screen(BOTH, recording);

		expect(statusOf(root)?.textContent).toBe('');
		expect(statusOf(root)?.classList.contains('adm-vh')).toBe(true);
	});

	it('names the gift recorded, and stays after the last pledge takes the card with it', async () => {
		const { root, posted } = await screen({ ...BOTH, total: 1, pledges: [MAYA] }, recording);
		const dialog = await open(root, 'Maya Okafor');
		await fill(dialog);
		await markReceived(dialog, posted);
		await vi.waitFor(() => expect(root.querySelector('h2')).toBeNull());

		expect(statusOf(root)?.textContent).toBe(
			'Marked received. $9,512.40 from Maya Okafor on 2026-11-18.'
		);
		expect(statusOf(root)?.classList.contains('adm-vh')).toBe(false);
		expect(statusOf(root)?.querySelector('time')?.getAttribute('dateTime')).toBe('2026-11-18');
	});

	it('goes when the gifts are filtered or paged, and stays gone on the way back', async () => {
		const { root, posted, searches } = await screen(BOTH, recording);
		const link = (name: string) => {
			const found = [...root.querySelectorAll('a')].find((one) => one.textContent === name);
			if (found === undefined) throw new Error(`no ${name} link`);
			return found;
		};
		const dialog = await open(root, 'Maya Okafor');
		await fill(dialog);
		await markReceived(dialog, posted);
		await vi.waitFor(() => expect(root.querySelectorAll('li')).toHaveLength(1));
		// the press's own revalidation reloaded the same search, and the line stands over it.
		expect(searches).toEqual(['', '']);
		expect(statusOf(root)?.textContent).toBe(
			'Marked received. $9,512.40 from Maya Okafor on 2026-11-18.'
		);

		await press(link('Refunded'));
		await vi.waitFor(() => expect(drawnFor(root)).toBe('?status=refunded'));
		expect(statusOf(root)?.textContent).toBe('');
		expect(statusOf(root)?.classList.contains('adm-vh')).toBe(true);

		await press(link('All gifts'));
		await vi.waitFor(() => expect(drawnFor(root)).toBe(''));
		expect(searches).toEqual(['', '', '?status=refunded', '']);
		expect(statusOf(root)?.textContent).toBe('');
	});

	it('says nothing over a refusal', async () => {
		const { root, posted } = await screen(BOTH, (_, waiting) => alreadyReceived(waiting));
		const dialog = await open(root, 'Maya Okafor');
		await fill(dialog);
		await markReceived(dialog, posted);
		await vi.waitFor(() => expect(alertIn(dialog)?.textContent).toBe(ALREADY_RECEIVED));

		expect(statusOf(root)?.textContent).toBe('');
	});

	it('starts the gifts over at their first batch, which the one recorded may be past', async () => {
		const older = { ...GIFT, id: '019fb300-0000-7000-8000-000000000002', donorName: 'Ben Cruz' };
		vi.stubGlobal('fetch', async () => Response.json({ kind: 'rows', rows: [older], next: null }));
		const { root, posted } = await screen(BOTH, recording, 'past-ada');
		const donorColumn = [...root.querySelectorAll(`#${GIFTS_FRAME_ID} thead th`)].findIndex(
			(th) => th.textContent === 'Donor'
		);
		const donors = () =>
			[...root.querySelectorAll(`#${GIFTS_FRAME_ID} tbody tr`)].map(
				(row) => row.children[donorColumn]?.textContent
			);
		await press(button(root, 'Load more'));
		await vi.waitFor(() => expect(donors()).toEqual(['Ada Lovelace', 'Ben Cruz']));

		const dialog = await open(root, 'Maya Okafor');
		await fill(dialog);
		await markReceived(dialog, posted);

		await vi.waitFor(() => expect(donors()).toEqual(['Ada Lovelace']));
		expect(button(root, 'Load more').disabled).toBe(false);
	});
});
