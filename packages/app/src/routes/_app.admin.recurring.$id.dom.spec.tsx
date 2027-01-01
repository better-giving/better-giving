import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createRoutesStub, redirect } from 'react-router';
import { expect, it, onTestFinished } from 'vitest';
import { browserIn } from '$lib/admin/viewer-time.testing';
import RecurringGift, { handle } from './_app.admin.recurring.$id';

// every sentence on this screen that names a processor, drawn, and the card they are read in.
//
// what it covers: the copy the page composes rather than the loader, which is invisible to
// ./_app.admin.recurring.$id.db.spec.ts — that file reads the json a loader publishes, and the
// term over the subscription id, the landing banner and the confirmation's consequence are built
// in the component out of it. a screen that named Stripe over a gift PayPal collected would ship
// with every workers case green.
//
// the claim under all of them is one: a sentence names the processor this commitment's own row
// carries, or it names none. so each case asserts both processors rather than one — a hard-coded
// name passes half of a pair and fails the other.
//
// the card is asserted for what it is and what stands in it rather than for how it looks: a
// `dialog` named by the question, the stop as a submit inside the form that posts, the way out as a
// link back to the record, and a refused stop still readable there. happy-dom implements
// `showModal()` as a flag with no top layer and no focus move, so nothing here claims to have
// watched a page go inert — that half is the platform's and
// packages/operator/src/behaviour/Dialog.dom.spec.tsx says why it is nobody's to assert.
//
// and the one press: the stop stays held through the `loading` phase its redirect starts, which is
// `redirectingScreen`'s and no other case's.
//
// it is not the browser spec CLAUDE.md bans over a dashboard screen: nothing here reads a computed
// style. what is asserted is which words are on the page, and which tone rung the status word on the
// heading stands on, off its badge variant class.

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * mounts `tree` into a document that lives as long as the case, and hands back its root element.
 *
 * `appendChild` rather than `append`: worker-configuration.d.ts declares HTMLRewriter's `Element`,
 * which merges into the DOM's and brings an `append(content, options)` that wins here.
 */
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

type Loaded = Parameters<typeof RecurringGift>[0]['loaderData'];

const PLAN_ID = '019fb700-0000-7000-8000-000000000002';

/** the commitment as the loader hands it over: collecting, on Stripe, with nothing just landed. */
function commitment(over: Partial<Loaded> = {}): Loaded {
	return {
		id: PLAN_ID,
		donorName: 'Ada Okafor',
		donorEmail: 'ada@example.org',
		amount: '$123.45',
		interval: 'monthly',
		status: 'active',
		startedAt: '2026-06-01T08:00:00.000Z',
		nextChargeAt: '2026-09-04T14:00:00.000Z',
		endedAt: null,
		formId: 'frm_recurringdetail1',
		formName: 'Spring appeal',
		processor: 'Stripe',
		subscriptionId: 'sub_detailtest1',
		stopLanded: null,
		confirmStop: false,
		keysUnset: false,
		...over
	};
}

type Refused = Parameters<typeof RecurringGift>[0]['actionData'];

/**
 * the screen, drawn over one commitment.
 *
 * inside a `createRoutesStub` because the page holds a `Form` and two `Link`s and reads
 * `useNavigation`, none of which exist outside a router. the action never settles, so a press that
 * reached it would leave the screen mid-flight rather than re-rendering over the evidence — no case
 * on it presses.
 *
 * a refusal is handed in as the action's result rather than pressed for, for that same reason: what
 * this file reads is the screen a rejected stop renders, which is the render the router performs
 * when the action answers with `data` instead of a redirect.
 */
function screen(loaded: Loaded = commitment(), refused: Refused = undefined): HTMLElement {
	const Stub = createRoutesStub([
		{
			path: '/admin/recurring/:id',
			// the route's own trail, which makes the heading the nested shape the status is drawn in.
			handle,
			Component: () =>
				createElement(RecurringGift as never, {
					loaderData: loaded,
					actionData: refused,
					params: { id: PLAN_ID },
					matches: []
				}),
			action: () => new Promise<never>(() => {})
		}
	]);
	return mount(createElement(Stub, { initialEntries: [`/admin/recurring/${PLAN_ID}`] }));
}

/** the card the question is asked in, which is the whole of the confirmation. */
function card(root: HTMLElement): HTMLDialogElement {
	const found = root.querySelector('dialog');
	if (found === null) throw new Error('the screen drew no dialog');
	return found;
}

/** every word on the page, which is what a sentence is asserted against. */
function words(root: HTMLElement): string {
	return root.textContent ?? '';
}

/** the terms of the record's definition list, which is where the subscription row is named. */
function terms(root: HTMLElement): string[] {
	return [...root.querySelectorAll('dt')].map((dt) => dt.textContent ?? '');
}

it('names the processor holding the subscription in the term over its id', () => {
	// both call the object a subscription, so the word stays and the account it lives in is what
	// changes — which is the whole of what this row is for.
	expect(terms(screen())).toContain('Stripe subscription');
	expect(terms(screen(commitment({ processor: 'PayPal' })))).toContain('PayPal subscription');
});

it('draws no subscription row for a commitment no processor answers for', () => {
	// an id in no account an operator can open sends them nowhere, so the row is not written rather
	// than headed by a word pointing at nothing.
	const root = screen(commitment({ processor: null }));
	expect(terms(root).some((term) => term.includes('subscription'))).toBe(false);
	expect(words(root)).not.toContain('sub_detailtest1');
});

it('says which processor held no subscription, on the landing that cancelled nothing', () => {
	// the landing an operator reaches by cancelling in the processor's own dashboard first. naming
	// the other processor tells them a story about an account they hold nothing on.
	const landed = { stopLanded: 'nothing-to-stop' as const, status: 'cancelled' as const };
	expect(words(screen(commitment(landed)))).toContain(
		'Stripe had no subscription with this id, so nothing was collecting'
	);
	const paypal = words(screen(commitment({ ...landed, processor: 'PayPal' })));
	expect(paypal).toContain('PayPal had no subscription with this id');
	expect(paypal).not.toContain('Stripe');
});

it('ends both landings on the donor not having been told', () => {
	// the one fact nothing else on the landing states, and it belongs to this product rather than
	// to any processor — so it is the same sentence whichever one collected.
	for (const stopLanded of ['stopped', 'nothing-to-stop'] as const) {
		const root = screen(commitment({ stopLanded, status: 'cancelled' }));
		expect(words(root)).toContain('Nothing here has told Ada Okafor');
	}
});

it('states what stopping costs in the words the commitment’s processor is named in', () => {
	// the consequence sentence inside the confirmation, which is where an operator is about to
	// press. a lapsed commitment is told apart because nothing is collecting it now and `revives`
	// can start it again — the reason to press at all.
	const asking = { confirmStop: true };
	expect(words(screen(commitment(asking)))).toContain('Stripe stops collecting it straight away.');

	const lapsed = words(
		screen(commitment({ ...asking, status: 'lapsed', processor: 'PayPal', nextChargeAt: null }))
	);
	expect(lapsed).toContain('PayPal is not collecting this now');
	expect(lapsed).not.toContain('Stripe');
});

it('states the cost with no processor in it where none stands behind the commitment', () => {
	// the clause is never dropped — a destructive confirmation that states no cost is one an
	// operator answers blind — so what goes is the processor and not the sentence.
	const root = screen(commitment({ confirmStop: true, processor: null }));
	expect(words(root)).toContain('Nothing further is collected.');
	expect(words(root)).toContain('nothing here tells Ada Okafor');
	expect(words(root)).not.toContain('Stripe');
	expect(words(root)).not.toContain('PayPal');
});

it('names the processor that gave up, in the note under a payment-failed heading', () => {
	// the note that stops a staff member reading "payment failed" as "already over" and leaving a
	// donor collected from after they asked to stop.
	const lapsed = { status: 'lapsed' as const, nextChargeAt: null };
	expect(words(screen(commitment(lapsed)))).toContain('Stripe stopped collecting');
	const paypal = words(screen(commitment({ ...lapsed, processor: 'PayPal' })));
	expect(paypal).toContain('PayPal stopped collecting');
	expect(paypal).not.toContain('Stripe');
});

it('asks the question in a dialog named by it', () => {
	// the confirmation is the card and not a block under the section's prose: a question that
	// interrupts is one a reader cannot press past, and the name a voice user says is the heading
	// they can see rather than a second string beside it.
	const dialog = card(screen(commitment({ confirmStop: true })));
	const heading = dialog.querySelector('h2');

	expect(heading?.textContent).toBe('Stop this gift from Ada Okafor?');
	expect(dialog.getAttribute('aria-labelledby')).toBe(heading?.id);
});

it('draws no card until the address asks for one', () => {
	// `?confirm=stop` is the whole of what opens it, which is what makes it shareable, reloadable
	// and closable with the browser's own Back.
	expect(screen().querySelector('dialog')).toBeNull();
});

it('stops the gift with a submit inside the form that posts, and leaves by a link to the record', () => {
	const dialog = card(screen(commitment({ confirmStop: true })));
	const [confirm, cancel] = [...dialog.querySelectorAll('.adm-dialog__actions > *')];

	expect(confirm?.textContent).toBe('Stop recurring gift');
	// the form encloses the whole card, so the submit inside it belongs to that form — a `form` put
	// around the control instead would break the row it sits in.
	expect(confirm?.closest('form')?.getAttribute('method')).toBe('post');
	expect(cancel?.textContent).toBe('Cancel');
	expect(cancel?.getAttribute('href')).toBe(`/admin/recurring/${PLAN_ID}`);
});

it('offers the stop as a link to the question, with what it costs', () => {
	const stop = [...screen().querySelectorAll('a')].find(
		(link) => link.textContent === 'Stop this gift'
	);

	expect(stop?.getAttribute('href')).toBe(`/admin/recurring/${PLAN_ID}?confirm=stop`);
	expect(document.getElementById(stop?.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
		'Stopping is permanent and this deployment cannot start it again.'
	);
});

it('holds the stop, and says where to stop it, while the processor isn’t set up here', () => {
	const root = screen(commitment({ keysUnset: true, confirmStop: true, processor: 'PayPal' }));
	const stop = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Stop this gift');

	expect(root.querySelector('dialog')).toBeNull();
	expect(stop?.getAttribute('aria-disabled')).toBe('true');
	expect(document.getElementById(stop?.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
		'PayPal isn’t set up on this site. Stop this gift in your PayPal dashboard.'
	);
});

it('leaves the card standing with the refusal in it when a stop is rejected', () => {
	// a rejected write performs no navigation, so the parameter that opened the card is still on the
	// address and the card is still up. the sentence has to be read inside it: the page behind a
	// modal is inert, so a banner at the top of the screen is one nobody can reach.
	const refused = { stopWord: 'Not stopped', stopError: 'Stripe refused the cancellation.' };
	const dialog = card(screen(commitment({ confirmStop: true }), refused));

	expect(dialog.textContent).toContain('Not stopped');
	expect(dialog.textContent).toContain('Stripe refused the cancellation.');
});

/**
 * the confirmation, under a router whose action answers the stop with a redirect back onto the
 * record and whose loader for it never settles — the `loading` phase a real stop spends reading
 * the record again, held open. hydrated, so the first render reaches no loader.
 */
function redirectingScreen(): { root: HTMLElement; posted: string[] } {
	const posted: string[] = [];
	const record = `/admin/recurring/${PLAN_ID}`;
	const Stub = createRoutesStub([
		{
			id: 'record',
			path: '/admin/recurring/:id',
			loader: () => new Promise<never>(() => {}),
			Component: () =>
				createElement(RecurringGift as never, {
					loaderData: commitment({ confirmStop: true }),
					actionData: undefined,
					params: { id: PLAN_ID },
					matches: []
				}),
			action: () => {
				posted.push('stop');
				return redirect(record);
			}
		}
	]);
	const root = mount(
		createElement(Stub, {
			initialEntries: [`${record}?confirm=stop`],
			hydrationData: { loaderData: { record: null } }
		})
	);
	return { root, posted };
}

/** lets the router carry a press through its action and into whatever comes after. */
async function settle(): Promise<void> {
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
}

it('holds the stop through the redirect’s loading, and a second press posts nothing', async () => {
	const { root, posted } = redirectingScreen();
	const stop = [...card(root).querySelectorAll('button')].find(
		(b) => b.textContent === 'Stop recurring gift'
	);
	if (stop === undefined) throw new Error('the card drew no stop');

	await act(async () => stop.click());
	await settle();
	expect(posted).toEqual(['stop']);
	// the action has answered and the record is being read again: the press is still this one's.
	expect(stop.getAttribute('aria-disabled')).toBe('true');

	await act(async () => stop.click());
	await settle();
	// a second stop is refused as already stopped, and that refusal stands over a gift still
	// reading Active once the landing renders.
	expect(posted).toEqual(['stop']);
});

it('reads a refusal on the page where there is no card left to read it in', () => {
	// a gift stopped from a second tab: the question is gone and the sentence about the press still
	// has to land somewhere.
	const refused = { stopWord: 'Not stopped', stopError: 'This gift is already stopped.' };
	const root = screen(commitment({ status: 'cancelled' }), refused);

	expect(root.querySelector('dialog')).toBeNull();
	expect(words(root)).toContain('This gift is already stopped.');
});

/** the status word on the heading's row, which is the one the lifecycle tone is drawn on. */
function statusWord(root: HTMLElement): Element | null {
	return root.querySelector('.ds-page-title-row .ds-badge');
}

it.each([
	['active', 'Active', 'ds-badge ds-badge-neutral'],
	['cancelled', 'Stopped', 'ds-badge ds-badge-outline'],
	['lapsed', 'Payment failed', 'ds-badge ds-badge-destructive']
] as const)('draws a %s commitment’s status word on its own rung', (status, label, drawn) => {
	const word = statusWord(screen(commitment({ status, nextChargeAt: null })));
	expect(word?.textContent).toBe(label);
	expect(word?.className).toBe(drawn);
});

/** the value beside the term `label` in the record's definition list. */
function detailValue(root: HTMLElement, label: string): string | undefined {
	const term = [...root.querySelectorAll('dt')].find((dt) => dt.textContent === label);
	return term?.parentElement?.querySelector('dd')?.textContent ?? undefined;
}

it.each([
	// each instant is late enough in UTC to fall on the next day in Manila and early enough to fall
	// on the previous one in New York, so a date wired to the wrong field or written in UTC differs.
	['Asia/Manila', ['2026-06-02', '2026-09-05', '2026-10-22']],
	['America/New_York', ['2026-06-01', '2026-09-04', '2026-10-21']]
] as const)(
	'draws started, next charge and stopped as their own days for a browser in %s',
	(zone, [started, next, stopped]) => {
		browserIn(zone);
		const root = screen(
			commitment({
				status: 'cancelled',
				startedAt: '2026-06-01T16:30:00.000Z',
				nextChargeAt: '2026-09-04T17:00:00.000Z',
				endedAt: '2026-10-21T16:23:00.000Z'
			})
		);

		expect(detailValue(root, 'Started')).toBe(started);
		expect(detailValue(root, 'Next charge')).toBe(next);
		expect(detailValue(root, 'Stopped')).toBe(stopped);
	}
);

it.each([
	['active', 'Not scheduled yet'],
	['lapsed', 'None'],
	['cancelled', 'None']
] as const)('draws no next charge on a commitment that is %s as “%s”', (status, says) => {
	const root = screen(commitment({ status, nextChargeAt: null }));

	expect(detailValue(root, 'Next charge')).toBe(says);
});
