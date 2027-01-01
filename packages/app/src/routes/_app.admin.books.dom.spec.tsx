import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, data, useActionData, useLoaderData } from 'react-router';
import { expect, it, onTestFinished, vi } from 'vitest';
import { toasts, withToasts } from '$lib/admin/toasts.testing';
import { UNREACHED } from '$lib/admin/unreached';
import { SAME_ACCOUNT, ZERO_AMOUNT } from '$lib/ledger/input-schema';
import Books, { shouldRevalidate } from './_app.admin.books';

// the Books screen, drawn.
//
// what it covers is everything the db spec beside it cannot reach. that file drives the
// `loader` and the `action` through a real chain against a real database, and never renders anything —
// so the markup this screen composes has no reader at all: what stands before a press, which boxes
// the window holds, where a refusal is drawn, when the window closes and which id the next press
// carries. a press that carries the wrong one puts a correction in the books twice.
//
// mounted rather than rendered to a string, and that is why this file is in the dom pool:
// `useNavigation()` is idle in a server render, so the in-flight arm of the submit is unrenderable
// there.
//
// it is not the browser spec CLAUDE.md bans over a dashboard screen. nothing here reads a computed
// style or a class: what is asserted is which controls exist, what each is named, what each holds
// and which state the screen is in.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** the address the screen is served on in every stub below. */
const SCREEN = '/admin/books';

/** the id every stub below mounts its route under, which is what its hydration data is keyed by. */
const STUB_ROUTE = 'books';

/**
 * mounts `tree` into a document that lives as long as the case, and hands back its root element.
 */
function mount(tree: ReactNode): HTMLElement {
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

type LoaderData = Parameters<typeof Books>[0]['loaderData'];
type Entry = NonNullable<LoaderData['entries']>[number];

/** the id the `loader` minted for the next correction, which the hidden box carries. */
const SOURCE_ID = '019fb0d2-7d57-7c5e-a7df-baed1f27b405';

/** the id the load after a posting minted, which the next correction goes under. */
const LATER_ID = '019fb0d2-7d57-7c5e-a7df-000000000999';

/** the id handed back by the refusal that says the held one stands for a different correction. */
const FRESH_ID = '019fb0d2-7d57-7c5e-a7df-000000000777';

/** what a write whose outcome could not be read is told, as the action words it. */
const WRITE_FAILED =
	'This correction may not have been posted. Retry with the same details to avoid a duplicate.';

/** what an edited try is told once the books turn out to hold the one before it. */
const ID_HELD =
	'The previous correction was posted with different details. Try again only if you want to post another correction.';

/** the chart, as the pickers are handed it. */
const ACCOUNTS = [
	{ value: 'acc_1020', label: '1020 — Undeposited Funds' },
	{ value: 'acc_4110', label: '4110 — Tax-Deductible Donations' },
	{ value: 'acc_5200', label: '5200 — Processor Fees' }
];

/** the two lines of the entry most cases list. */
const MOVEMENT = ['5200 — Processor Fees +$4.75', '1020 — Undeposited Funds −$4.75'];

/** one entry as the loader hands it over. */
function entry(over: Partial<Entry> = {}): Entry {
	return {
		id: '019fb400-0000-7000-8000-000000000001',
		datedOn: '2026-03-31',
		source: 'adjustment',
		movement: MOVEMENT,
		memo: 'Stripe fee for payment pi_123 that never posted.',
		...over
	} as Entry;
}

/** what a screen a case did not spoil is handed. */
function loaderData(over: Partial<LoaderData> = {}): LoaderData {
	return {
		accounts: ACCOUNTS,
		sourceId: SOURCE_ID,
		entries: [],
		next: null,
		...over
	} as LoaderData;
}

/** the answer the action gives a press that reached the books, on either arm. */
function answered(kind: 'posted' | 'already_posted', sourceId = SOURCE_ID) {
	return { outcome: { kind, sourceId } };
}

/**
 * the screen, and what its form posted.
 *
 * inside a `createRoutesStub`, because the submit is a navigation and `useNavigation()` has nothing
 * to report without a router above it. the action never settles, which holds the screen in the
 * state an operator is looking at while a correction is in flight.
 */
function screen(over: Partial<LoaderData> = {}): { root: HTMLElement; posted: FormData[] } {
	const posted: FormData[] = [];
	const Stub = createRoutesStub([
		{
			id: STUB_ROUTE,
			path: SCREEN,
			Component: () =>
				createElement(Books as never, {
					loaderData: loaderData(over),
					params: {},
					matches: []
				}),
			action: async ({ request }) => {
				posted.push(await request.formData());
				return new Promise<never>(() => {});
			}
		}
	]);
	return {
		// the route carries no `loader`, so the landing renders in one synchronous pass and every
		// case below reads the screen as soon as it is mounted.
		root: mount(createElement(Stub, { initialEntries: [SCREEN] })),
		posted
	};
}

/**
 * the control named by `name`, whichever kind of box it is.
 *
 * unconstrained: the caller names the box's type, and the double assertion is what that costs.
 */
function box<T = HTMLElement>(root: HTMLElement, name: string): T {
	const found = root.querySelector(`form [name="${name}"]`);
	if (found === null) throw new Error(`the screen drew no box named "${name}"`);
	return found as unknown as T;
}

/**
 * the element an operator reaches for the box named `name`. a select's named element is its
 * machine's hidden copy, and what is labelled, described and pressed is the box beside it.
 */
function face(root: HTMLElement, name: string): HTMLElement {
	const control = box(root, name);
	if (control.getAttribute('aria-hidden') !== 'true') return control;
	const pressed = control
		.closest('.adm-selectwrap')
		?.querySelector<HTMLElement>('[role="combobox"]');
	if (pressed == null) throw new Error(`the box named "${name}" has nothing to press`);
	return pressed;
}

/** the rows of the list belonging to the picker named `name`, by the words each draws. */
function listRows(root: HTMLElement, name: string): HTMLElement[] {
	const wrap = box(root, name).closest('.adm-selectwrap');
	return [...(wrap?.querySelectorAll<HTMLElement>('.adm-selectrow') ?? [])];
}

/** a key pressed wherever focus stands; async because the machine settles on a microtask. */
async function pressKey(key: string): Promise<void> {
	await act(async () => {
		document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
	});
}

/** what the form would post under `name`. */
function held(root: HTMLElement, name: string): FormDataEntryValue | null {
	const form = root.querySelector('form');
	if (form === null) throw new Error('no form');
	return new FormData(form).get(name);
}

/** the visible words labelling the box named `name`, which is what an operator reads. */
function labelOf(root: HTMLElement, name: string): string {
	const control = face(root, name);
	const label = root.querySelector(`label[for="${control.id}"]`);
	if (label === null) throw new Error(`the box named "${name}" carries no label`);
	return label.textContent ?? '';
}

/** the message drawn under the box named `name`, or nothing where the box carries none. */
function messageUnder(root: HTMLElement, name: string): string | null {
	const control = face(root, name);
	const described = control.getAttribute('aria-describedby');
	if (described === null) return null;
	const message = described
		.split(' ')
		.map((id) => root.querySelector(`#${id}`))
		.find((el) => el !== null);
	return message?.textContent ?? null;
}

/**
 * every message on the screen that no box points at, as the words it says.
 *
 * read that way rather than by the element a banner is drawn as, because "no box points at it" is
 * the property that matters: a sentence keyed to a field is drawn under that field and is covered
 * by `messageUnder`, and one keyed to nothing has to be somewhere an operator will still meet it.
 * an empty region says nothing and is left out.
 */
function unboxed(root: HTMLElement): string[] {
	const pointedAt = new Set(
		[...root.querySelectorAll('[aria-describedby]')].flatMap((el) =>
			(el.getAttribute('aria-describedby') ?? '').split(' ')
		)
	);
	return [...root.querySelectorAll('[role="alert"], [role="status"]')]
		.filter((el) => el.id === '' || !pointedAt.has(el.id))
		.map((el) => el.textContent ?? '')
		.filter((text) => text !== '');
}

/**
 * the correction's own form, found by the hidden box it carries.
 *
 * the box rather than the element, because what makes the form the right one is the id it posts
 * under, and a `<form>` found by position would be whichever one the screen drew first.
 */
function correctionForm(root: HTMLElement): HTMLFormElement {
	const found = [...root.querySelectorAll('form')].find(
		(form) => form.querySelector('[name="source_id"]') !== null
	);
	if (found === undefined) throw new Error('the screen drew no correction form');
	return found;
}

/** the button in the page's heading that opens the window. */
function opener(root: HTMLElement): HTMLButtonElement {
	const found = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
		(b) => b.textContent === 'Post correction' && b.closest('dialog') === null
	);
	if (found === undefined) throw new Error('the heading drew no Post correction');
	return found;
}

/** opens the window the way a pointer does, which leaves focus on the button pressed. */
async function open(root: HTMLElement): Promise<void> {
	await act(async () => {
		opener(root).focus();
		opener(root).click();
	});
}

/** the window's own submit. */
function press(root: HTMLElement): HTMLButtonElement {
	return dialogButton(root, 'Post correction');
}

/** closes the window by its Cancel. */
async function cancel(root: HTMLElement): Promise<void> {
	await act(async () => dialogButton(root, 'Cancel').click());
}

/** the window a correction is posted from, or null while it is closed. */
function dialog(root: HTMLElement): HTMLDialogElement | null {
	return root.querySelector('dialog');
}

/** the dialog's button reading `label`. */
function dialogButton(root: HTMLElement, label: string): HTMLButtonElement {
	const found = [...(dialog(root)?.querySelectorAll('button') ?? [])].find(
		(b) => b.textContent === label
	);
	if (found === undefined) throw new Error(`the dialog drew no button reading "${label}"`);
	return found as HTMLButtonElement;
}

/**
 * fills one box the way a keystroke does.
 *
 * through the prototype setter, which is what react's own change tracking reads — assigning
 * `.value` leaves it believing the box still holds what it rendered.
 */
function fill(control: HTMLElement, value: string): void {
	const setter = Object.getOwnPropertyDescriptor(
		Object.getPrototypeOf(control) as object,
		'value'
	)?.set;
	if (setter === undefined) throw new Error('that control holds no value');
	setter.call(control, value);
	control.dispatchEvent(new Event('input', { bubbles: true }));
	control.dispatchEvent(new Event('change', { bubbles: true }));
}

/** fills every box a correction needs, including a date the operator chose. */
async function fillCorrection(root: HTMLElement): Promise<void> {
	await act(async () => {
		fill(box(root, 'occurred_on'), '2026-03-31');
		fill(box(root, 'amount'), '4.75');
		fill(box(root, 'note'), 'Stripe fee that never posted.');
		fill(box(root, 'out_of'), 'acc_1020');
		fill(box(root, 'into'), 'acc_5200');
	});
}

/** presses the window's submit, and stops while the post it makes is still out. */
async function pressPost(root: HTMLElement): Promise<void> {
	await act(async () => press(root).click());
}

it('shows the entries with no form open, and one press that opens the window', () => {
	const { root } = screen({ entries: [entry()] });

	expect(root.querySelector('table')).not.toBeNull();
	expect(root.querySelector('form')).toBeNull();
	expect(dialog(root)).toBeNull();
	expect(opener(root).getAttribute('aria-haspopup')).toBe('dialog');
});

it('opens the window on its first box, and closes it back to the press, posting nothing', async () => {
	const { root, posted } = screen();
	await open(root);

	expect(dialog(root)?.open).toBe(true);
	expect(document.activeElement).toBe(box(root, 'occurred_on'));

	await fillCorrection(root);
	await cancel(root);

	expect(dialog(root)).toBeNull();
	expect(document.activeElement).toBe(opener(root));
	expect(posted).toHaveLength(0);

	// a correction that was never sent leaves nothing behind.
	await open(root);
	expect(box<HTMLInputElement>(root, 'amount').value).toBe('');
	expect(box<HTMLInputElement>(root, 'note').value).toBe('');
});

it('says once in the window that a correction stands and what fixes a mistake', async () => {
	const { root } = screen();
	expect(root.textContent).not.toContain('undone');
	await open(root);

	expect(dialog(root)?.textContent).toContain(
		'A correction can’t be undone. To fix a mistake in one, post another.'
	);
});

it('draws every box a correction needs, each one labelled', async () => {
	const { root } = screen();
	await open(root);

	expect(labelOf(root, 'occurred_on')).toBe('Dated');
	expect(labelOf(root, 'amount')).toBe('Amount');
	expect(labelOf(root, 'out_of')).toBe('Out of');
	expect(labelOf(root, 'into')).toBe('Into');
	expect(labelOf(root, 'note')).toBe('Note');
});

it('opens the date box on the operator’s own calendar day', async () => {
	vi.stubEnv('TZ', 'America/Los_Angeles');
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-11-19T02:30:00Z'));
	onTestFinished(() => {
		vi.useRealTimers();
		vi.unstubAllEnvs();
	});

	const { root } = screen();
	await open(root);
	expect(box<HTMLInputElement>(root, 'occurred_on').value).toBe('2026-11-18');
	expect(box<HTMLInputElement>(root, 'occurred_on').type).toBe('date');
});

it('offers the chart it was handed on both sides, and opens on neither', async () => {
	const { root } = screen();
	await open(root);

	for (const name of ['out_of', 'into']) {
		const picker = box<HTMLSelectElement>(root, name);
		// the blank leads, and it is what stops the browser falling to the first account: a picker
		// that opened on an account would post a correction against one nobody chose.
		expect(picker.value).toBe('');
		expect([...picker.options].map((o) => o.value)).toEqual([
			'',
			'acc_1020',
			'acc_4110',
			'acc_5200'
		]);
	}
});

it('opens a picker by its visible box and takes the row pressed, as the hidden select does', async () => {
	const { root } = screen();
	await open(root);
	expect(held(root, 'into')).toBe('');

	await act(async () => face(root, 'into').click());
	const row = listRows(root, 'into').find((r) => r.textContent === '5200 — Processor Fees');
	if (row === undefined) throw new Error('the list drew no Processor Fees row');
	await act(async () => {
		row.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
		row.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'mouse' }));
		row.click();
	});

	expect(face(root, 'into').textContent).toBe('5200 — Processor Fees');
	expect(held(root, 'into')).toBe('acc_5200');
	// the picker beside it is its own box and held nothing.
	expect(held(root, 'out_of')).toBe('');
});

it('opens a picker from the keyboard and takes the row it lands on', async () => {
	const { root } = screen();
	await open(root);
	act(() => face(root, 'out_of').focus());

	// the list opens on its blank line, so one more arrow lands on the first account.
	await pressKey('ArrowDown');
	await pressKey('ArrowDown');
	await pressKey('Enter');

	expect(face(root, 'out_of').textContent).toBe('1020 — Undeposited Funds');
	expect(held(root, 'out_of')).toBe('acc_1020');
	expect(held(root, 'into')).toBe('');
});

it('carries the id the loader minted, in a box nobody can edit', async () => {
	const { root } = screen();
	await open(root);
	const held = box<HTMLInputElement>(root, 'source_id');
	expect(held.type).toBe('hidden');
	expect(held.value).toBe(SOURCE_ID);
});

it('names the list by how many entries it holds, and by its noun when it holds none', () => {
	const named = (root: HTMLElement) => {
		const table = root.querySelector('table');
		const by = table?.getAttribute('aria-labelledby');
		return by == null
			? table?.getAttribute('aria-label')
			: root.querySelector(`[id="${by}"]`)?.textContent;
	};

	expect(named(screen({ entries: [entry()] }).root)).toBe('1 entry');
	expect(named(screen({ entries: [entry(), entry({ id: 'b' })] }).root)).toBe('2 entries');
	expect(named(screen().root)).toBe('Entries');

	const capped = screen({ entries: [entry(), entry({ id: 'b' })], next: 'past-these' });
	expect(named(capped.root)).toBe('Showing 2 entries');
	expect(capped.root.querySelector('tfoot button')?.textContent).toBe('Load more');
});

it('says what a deployment with empty books is waiting for', () => {
	const { root } = screen();

	expect(root.textContent).toContain('Nothing has been posted to the books yet.');
	expect(root.querySelector('tbody th')).toBeNull();
});

it('says the entries could not be read rather than drawing a list with nothing in it', async () => {
	const { root } = screen({ entries: null });

	expect(unboxed(root).join(' ')).toContain('Entries could not be read');
	expect(root.textContent).not.toContain('Nothing has been posted to the books yet.');
	expect(root.querySelector('table')).toBeNull();
	// and a correction still posts: the pickers are the chart's, which needed no read.
	await open(root);
	expect(box<HTMLSelectElement>(root, 'out_of').options).toHaveLength(4);
});

it('lists an entry as its date, its cause and each account it moves on a line of its own', () => {
	const { root } = screen({
		entries: [entry(), entry({ id: 'older', datedOn: '2026-03-01', source: 'fee', memo: null })]
	});

	const rows = [...root.querySelectorAll('tbody tr')].map((row) =>
		[...row.children].map((c) => c.textContent)
	);
	expect(rows[0]).toEqual([
		'2026-03-31',
		// the word a fundraiser says, never the column value.
		'Correction',
		MOVEMENT.join(''),
		'Stripe fee for payment pi_123 that never posted.'
	]);
	expect([...root.querySelectorAll('tbody tr:first-child li')].map((li) => li.textContent)).toEqual(
		MOVEMENT
	);
	expect(rows[1]?.[0]).toBe('2026-03-01');
	expect(rows[1]?.[1]).toBe('Processor fee');
});

it('lists both lines of a gift that credits one account the same amount twice', () => {
	const complained = vi.spyOn(console, 'error');
	onTestFinished(() => complained.mockRestore());
	const credit = '4110 — Tax-Deductible Donations −$25.00';
	const { root } = screen({
		entries: [entry({ movement: ['1200 — Accounts Receivable +$50.00', credit, credit] })]
	});

	expect([...root.querySelectorAll('tbody li')].map((li) => li.textContent)).toEqual([
		'1200 — Accounts Receivable +$50.00',
		credit,
		credit
	]);
	expect(complained).not.toHaveBeenCalled();
});

it('marks every refusal at its box from the first press, and posts nothing', async () => {
	const { root, posted } = screen();
	await open(root);
	await act(async () => {
		fill(box(root, 'amount'), '0');
		fill(box(root, 'out_of'), 'acc_1020');
		fill(box(root, 'into'), 'acc_1020');
	});
	await pressPost(root);

	expect(messageUnder(root, 'amount')).toBe(ZERO_AMOUNT);
	expect(messageUnder(root, 'into')).toBe(SAME_ACCOUNT);
	expect(messageUnder(root, 'note')).toBe('required');
	// the box the refusal is not about carries nothing, so an operator fixes one thing.
	expect(messageUnder(root, 'out_of')).toBeNull();
	expect(document.activeElement).toBe(box(root, 'amount'));
	expect(dialog(root)).not.toBeNull();
	expect(posted).toHaveLength(0);
});

it('clears a refusal the moment its box is fixed, and posts at the next press', async () => {
	const { root, posted } = screen();
	await open(root);
	await act(async () => {
		fill(box(root, 'amount'), '0');
		fill(box(root, 'out_of'), 'acc_1020');
		fill(box(root, 'into'), 'acc_1020');
	});
	await pressPost(root);

	await act(async () => {
		fill(box(root, 'amount'), '4.75');
		fill(box(root, 'into'), 'acc_5200');
	});

	expect(messageUnder(root, 'amount')).toBeNull();
	expect(messageUnder(root, 'into')).toBeNull();
	// and the one still wrong stays marked.
	expect(messageUnder(root, 'note')).toBe('required');

	await act(async () => fill(box(root, 'note'), 'Stripe fee that never posted.'));
	await pressPost(root);
	expect(posted).toHaveLength(1);
});

it('posts every box the form states, under the id the page is holding, at the one press', async () => {
	const { root, posted } = screen();
	await open(root);
	await fillCorrection(root);
	await pressPost(root);

	expect(posted).toHaveLength(1);
	const [body] = posted;
	expect(body?.get('source_id')).toBe(SOURCE_ID);
	expect(body?.get('occurred_on')).toBe('2026-03-31');
	expect(body?.get('amount')).toBe('4.75');
	expect(body?.get('out_of')).toBe('acc_1020');
	expect(body?.get('into')).toBe('acc_5200');
	expect(body?.get('note')).toBe('Stripe fee that never posted.');
	expect(document.querySelectorAll('dialog')).toHaveLength(1);
});

it('posts once for a press made twice before the first is drawn', async () => {
	const { root, posted } = screen();
	await open(root);
	await fillCorrection(root);
	const form = correctionForm(root);
	await act(async () => {
		form.requestSubmit(press(root));
		form.requestSubmit(press(root));
	});

	expect(posted).toHaveLength(1);
});

it('holds the press while the correction is in flight', async () => {
	const { root, posted } = screen();
	await open(root);
	expect(press(root).getAttribute('aria-disabled')).toBeNull();

	await fillCorrection(root);
	await pressPost(root);

	expect(press(root).getAttribute('aria-disabled')).toBe('true');
	expect(press(root).getAttribute('aria-busy')).toBe('true');

	// neither a second press nor Cancel gets past it: a window closed here would lose the answer.
	await pressPost(root);
	await cancel(root);
	expect(posted).toHaveLength(1);
	expect(dialog(root)).not.toBeNull();
});

it('keeps the window up and its press held through the load that follows the answer', async () => {
	// the stretch `navigation.state === 'submitting'` misses: the action answers, the loaders
	// revalidate, and a press held only through the first state is live again for the whole of the
	// second — with the boxes still holding the correction, over a list that does not.
	const Stub = createRoutesStub([
		{
			id: STUB_ROUTE,
			path: SCREEN,
			loader: () => new Promise<never>(() => {}),
			Component: () =>
				createElement(Books as never, {
					loaderData: loaderData(),
					actionData: useActionData(),
					params: {},
					matches: []
				}),
			action: () => answered('posted')
		}
	]);
	const root = mount(
		createElement(Stub, {
			initialEntries: [SCREEN],
			hydrationData: { loaderData: { [STUB_ROUTE]: null } }
		})
	);
	await open(root);
	await fillCorrection(root);
	await pressPost(root);

	await settled();

	expect(dialog(root)).not.toBeNull();
	expect(press(root).getAttribute('aria-disabled')).toBe('true');
});

it('says nothing about a posting on a plain visit', async () => {
	expect(unboxed(screen().root)).toEqual([]);
	expect(await toasts()).toEqual([]);
});

/**
 * the screen under a router that answers its presses, revalidates after them, and hands the answer
 * back as the route's own action data — the whole loop a press goes round, which is what the id and
 * when the window closes are decided over.
 *
 * `answer` is handed each body and returns what the action would; a load after an answer that
 * revalidates takes the next id off `ids`, the way the real loader mints one per request. `over` is
 * what every load hands over besides, and no load after a press answers before `hold` does.
 */
function liveScreen(
	answer: (body: FormData) => unknown,
	ids: string[] = [LATER_ID],
	over: Partial<LoaderData> = {},
	hold?: Promise<void>
): { root: HTMLElement; posted: FormData[] } {
	const posted: FormData[] = [];
	const Stub = createRoutesStub([
		{
			id: STUB_ROUTE,
			path: SCREEN,
			shouldRevalidate,
			loader: async () => {
				await hold;
				return loaderData({ ...over, sourceId: ids.shift() ?? LATER_ID });
			},
			action: async ({ request }) => {
				const body = await request.formData();
				posted.push(body);
				return answer(body);
			},
			Component: () =>
				createElement(Books as never, {
					loaderData: useLoaderData(),
					actionData: useActionData(),
					params: {},
					matches: []
				})
		}
	]);
	const root = mount(
		createElement(Stub, {
			initialEntries: [SCREEN],
			hydrationData: { loaderData: { [STUB_ROUTE]: loaderData(over) } }
		})
	);
	return { root, posted };
}

/** the answer the action gives a body that reached the books under its own id. */
function answeredFor(kind: 'posted' | 'already_posted') {
	return (body: FormData) => answered(kind, String(body.get('source_id')));
}

/** lets the router answer and load. */
async function settled(): Promise<void> {
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
}

/** presses the window's submit and lets the router settle. */
async function postThrough(root: HTMLElement): Promise<void> {
	await pressPost(root);
	await settled();
}

it('brings the next entries, and starts them over once a correction lands', async () => {
	const fetch = vi.fn(async () =>
		Response.json({
			kind: 'rows',
			rows: [entry({ id: 'older', datedOn: '2026-03-01' })],
			next: null
		})
	);
	vi.stubGlobal('fetch', fetch);
	const { root } = liveScreen(answeredFor('posted'), undefined, {
		entries: [entry()],
		next: 'past-these'
	});
	const dated = () => [...root.querySelectorAll('tbody time')].map((time) => time.textContent);
	const loadMore = () => root.querySelector<HTMLButtonElement>('tfoot button');

	await act(async () => loadMore()?.click());

	expect(fetch).toHaveBeenCalledExactlyOnceWith('/admin/books/more?after=past-these', {
		headers: { accept: 'application/json' }
	});
	expect(dated()).toEqual(['2026-03-31', '2026-03-01']);
	expect(root.textContent).toContain('2 entries');
	expect(loadMore()).toBeNull();

	// the correction may be dated among the entries already read, so they are read again from the top.
	await open(root);
	await fillCorrection(root);
	await postThrough(root);

	expect(dated()).toEqual(['2026-03-31']);
	expect(loadMore()).not.toBeNull();
});

it('closes once the correction is posted, over the entry it made, and says so from the page', async () => {
	const listed: Entry[] = [];
	const { root } = liveScreen(
		(body) => {
			listed.push(entry());
			return answeredFor('posted')(body);
		},
		[LATER_ID],
		{ entries: listed }
	);
	await open(root);
	await fillCorrection(root);
	await postThrough(root);

	expect(dialog(root)).toBeNull();
	expect(document.activeElement).toBe(opener(root));
	expect(root.querySelectorAll('tbody time')).toHaveLength(1);
	expect(await toasts()).toEqual(['Correction posted']);
});

it('opens empty under a new id for the correction after one that posted', async () => {
	const { root, posted } = liveScreen(answeredFor('posted'));
	await open(root);
	await fillCorrection(root);
	await postThrough(root);

	await open(root);
	expect(box<HTMLInputElement>(root, 'amount').value).toBe('');
	expect(box<HTMLInputElement>(root, 'note').value).toBe('');
	await fillCorrection(root);
	await postThrough(root);

	expect(posted.map((b) => b.get('source_id'))).toEqual([SOURCE_ID, LATER_ID]);
	expect(dialog(root)).toBeNull();
});

/** a rejection for the boxes named, on the wire with the status the action puts on it. */
function refusedWith(status: number, errors: Record<string, string[]>, extra: object = {}) {
	return (body: FormData) =>
		data(
			{
				form: {
					id: 'correction',
					result: {
						status: 'error' as const,
						initialValue: Object.fromEntries(body),
						error: errors
					}
				},
				...extra
			},
			{ status }
		);
}

/** a press that never reached the server, as `formPress` answers it in the browser. */
function unreached() {
	return data(
		{ form: { id: 'correction', result: { status: 'error', error: { '': [UNREACHED] } } } },
		{ status: 503 }
	);
}

const writeFailed = refusedWith(500, { '': [WRITE_FAILED] });

/** the refusal that says the books hold an earlier try under the id the page was loaded with. */
const idHeld = refusedWith(409, { '': [ID_HELD] }, { freshId: FRESH_ID, releasedId: SOURCE_ID });

/** gives each press the next answer, and every press past them a posting under its own id. */
function inTurn(...answers: ((body: FormData) => unknown)[]) {
	return (body: FormData) => (answers.shift() ?? answeredFor('posted'))(body);
}

it('keeps the window and what was typed, and puts the refusal under its box', async () => {
	const { root } = liveScreen(
		refusedWith(400, { out_of: ['That account is not one this deployment can post to.'] })
	);
	await open(root);
	await fillCorrection(root);
	await postThrough(root);

	expect(dialog(root)?.open).toBe(true);
	expect(box<HTMLInputElement>(root, 'occurred_on').value).toBe('2026-03-31');
	expect(box<HTMLInputElement>(root, 'amount').value).toBe('4.75');
	expect(box<HTMLSelectElement>(root, 'out_of').value).toBe('acc_1020');
	expect(box<HTMLSelectElement>(root, 'into').value).toBe('acc_5200');
	expect(box<HTMLInputElement>(root, 'note').value).toBe('Stripe fee that never posted.');
	expect(messageUnder(root, 'out_of')).toBe('That account is not one this deployment can post to.');
	expect(await toasts()).toEqual([]);

	// and a window closed over a known refusal opens clean.
	await cancel(root);
	await open(root);
	expect(box<HTMLInputElement>(root, 'amount').value).toBe('');
	expect(messageUnder(root, 'out_of')).toBeNull();
});

it.each([
	['a write that failed', writeFailed, WRITE_FAILED],
	['a server that was never reached', unreached, UNREACHED]
])('says of %s that it is not confirmed, never that it was not posted', async (_, answer, says) => {
	const { root } = liveScreen(answer);
	await open(root);
	await fillCorrection(root);
	await postThrough(root);

	const said = unboxed(root).join(' ');
	expect(said).toContain('Not confirmed');
	expect(said).toContain(says);
	// the write may have landed and lost its answer, so nothing on the screen may say it did not.
	expect(said).not.toMatch(/not posted|nothing (was|has been) (recorded|posted)/i);
	expect(box<HTMLInputElement>(root, 'amount').value).toBe('4.75');
});

it.each([
	['a write that failed', writeFailed],
	['a server that was never reached', unreached]
])('retries %s under its own id, with the boxes changed or not', async (_, answer) => {
	const { root, posted } = liveScreen(inTurn(answer, answer));
	await open(root);
	await fillCorrection(root);
	await postThrough(root);
	await postThrough(root);
	// the first try may be in the books, and only the same id makes them say so.
	await act(async () => fill(box(root, 'amount'), '5.00'));
	await postThrough(root);

	expect(posted.map((b) => b.get('source_id'))).toEqual([SOURCE_ID, SOURCE_ID, SOURCE_ID]);
	expect(posted.map((b) => b.get('amount'))).toEqual(['4.75', '4.75', '5.00']);
});

it.each([
	['a write that failed', writeFailed, WRITE_FAILED],
	['a server that was never reached', unreached, UNREACHED]
])('goes on with %s when the window is closed and opened again', async (_, answer, says) => {
	const { root, posted } = liveScreen(inTurn(answer));
	await open(root);
	await fillCorrection(root);
	await postThrough(root);
	// typed after the try, so it is in no answer: what is kept is what the boxes hold.
	await act(async () => fill(box(root, 'note'), 'Stripe fee, corrected.'));
	await cancel(root);
	expect(dialog(root)).toBeNull();

	await open(root);
	expect(box<HTMLInputElement>(root, 'occurred_on').value).toBe('2026-03-31');
	expect(box<HTMLInputElement>(root, 'amount').value).toBe('4.75');
	expect(held(root, 'out_of')).toBe('acc_1020');
	expect(held(root, 'into')).toBe('acc_5200');
	expect(box<HTMLInputElement>(root, 'note').value).toBe('Stripe fee, corrected.');
	expect(unboxed(root).join(' ')).toContain(says);
	await postThrough(root);

	expect(posted.map((b) => b.get('source_id'))).toEqual([SOURCE_ID, SOURCE_ID]);

	// that one was answered, so the next correction is a new one.
	await open(root);
	expect(box<HTMLInputElement>(root, 'amount').value).toBe('');
	expect(held(root, 'source_id')).toBe(LATER_ID);
	expect(unboxed(root)).toEqual([]);
});

it('holds the id of an unconfirmed try through a refusal of the boxes after it', async () => {
	// the refusal wrote nothing and says nothing about the try before it.
	const { root, posted } = liveScreen(
		inTurn(writeFailed, refusedWith(400, { note: ['must be at most 500 characters'] }))
	);
	await open(root);
	await fillCorrection(root);
	await postThrough(root);
	await postThrough(root);
	expect(messageUnder(root, 'note')).toBe('must be at most 500 characters');
	expect(unboxed(root).join(' ')).toContain(WRITE_FAILED);

	await cancel(root);
	await open(root);
	await postThrough(root);

	expect(posted.map((b) => b.get('source_id'))).toEqual([SOURCE_ID, SOURCE_ID, SOURCE_ID]);
});

it('takes a failed try’s words down while the next one is out, so the same words are news again', async () => {
	const { root } = liveScreen(inTurn(writeFailed, () => new Promise<never>(() => {})));
	await open(root);
	await fillCorrection(root);
	await postThrough(root);
	expect(unboxed(root).join(' ')).toContain(WRITE_FAILED);

	await pressPost(root);
	expect(unboxed(root)).toEqual([]);
});

it('says a retry was already in the books, and closes', async () => {
	const { root, posted } = liveScreen(inTurn(writeFailed, answeredFor('already_posted')));
	await open(root);
	await fillCorrection(root);
	await postThrough(root);
	await postThrough(root);

	expect(posted.map((b) => b.get('source_id'))).toEqual([SOURCE_ID, SOURCE_ID]);
	expect(dialog(root)).toBeNull();
	expect(await toasts()).toEqual(['Correction already in the books']);
});

it('takes the fresh id once the books say the held one is a different correction', async () => {
	const { root, posted } = liveScreen(inTurn(writeFailed, idHeld));
	await open(root);
	await fillCorrection(root);
	await postThrough(root);
	await act(async () => fill(box(root, 'amount'), '5.00'));
	await postThrough(root);

	const said = unboxed(root).join(' ');
	expect(said).toContain('Not posted');
	expect(said).toContain(ID_HELD);
	expect(box<HTMLInputElement>(root, 'amount').value).toBe('5.00');

	await postThrough(root);
	expect(posted.map((b) => b.get('source_id'))).toEqual([SOURCE_ID, SOURCE_ID, FRESH_ID]);
});

it('starts the entries over once the books say they hold an earlier try', async () => {
	// that try may be dated among the entries already read, and the refusal sends the operator to it.
	vi.stubGlobal('fetch', async () =>
		Response.json({ kind: 'rows', rows: [entry({ id: 'older' })], next: null })
	);
	const { root } = liveScreen(idHeld, undefined, { entries: [entry()], next: 'past-these' });
	const rows = () => root.querySelectorAll('tbody tr').length;
	await act(async () => root.querySelector<HTMLButtonElement>('tfoot button')?.click());
	expect(rows()).toBe(2);

	await open(root);
	await fillCorrection(root);
	await postThrough(root);

	expect(rows()).toBe(1);
});

it('keeps a refusal up over an edit made while the entries are read again', async () => {
	const { root } = liveScreen(idHeld, undefined, {}, new Promise(() => {}));
	await open(root);
	await fillCorrection(root);
	await postThrough(root);
	await act(async () => fill(box(root, 'amount'), '5.00'));

	expect(unboxed(root).join(' ')).toContain(ID_HELD);
	expect(press(root).getAttribute('aria-disabled')).toBeNull();
});

it('opens the next window on the fresh id before the entries are read again', async () => {
	// the id the page was loaded with is one the books have just said they hold.
	const { root } = liveScreen(idHeld, undefined, {}, new Promise(() => {}));
	await open(root);
	await fillCorrection(root);
	await postThrough(root);
	await cancel(root);
	await open(root);

	expect(held(root, 'source_id')).toBe(FRESH_ID);
	await cancel(root);
	expect(dialog(root)).toBeNull();
});

it('neither closes over an answer about an earlier id nor lets go of its own for one', async () => {
	const { root, posted } = liveScreen(
		inTurn(
			() => answered('posted', 'an-earlier-id'),
			refusedWith(409, { '': [ID_HELD] }, { freshId: FRESH_ID, releasedId: 'an-earlier-id' })
		)
	);
	await open(root);
	await fillCorrection(root);
	await postThrough(root);

	expect(dialog(root)).not.toBeNull();
	expect(await toasts()).toEqual([]);
	await postThrough(root);
	await postThrough(root);

	expect(posted.map((b) => b.get('source_id'))).toEqual([SOURCE_ID, SOURCE_ID, SOURCE_ID]);
});

it('draws the hidden box’s refusal as the form’s own, since it has no control to sit under', async () => {
	const { root } = liveScreen(refusedWith(400, { source_id: ['This page did not submit an id.'] }));
	await open(root);
	await fillCorrection(root);
	await postThrough(root);

	expect(unboxed(root).join(' ')).toContain('This page did not submit an id.');
});
