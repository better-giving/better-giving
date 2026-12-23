import { createActor } from 'xstate';
import { describe, expect, it } from 'vitest';
import { checkoutMachine, ESTIMATE_DEBOUNCE_MS } from './checkout.machine';
import { COIN_PRICE_FAILED } from './unit';
import type { CheckoutEvent } from './checkout.machine';
import { connect, paymentReading, TOP_LEVEL_STATES, type PropTypes } from './connect';
import type { CheckoutPorts } from './ports';
import { sponsorShortName } from './terms';
import { PAYMENT_METHODS, type FormConfig, type PaymentMethod, type QuoteRequest } from './v1';

// node pool, and that is the point of the seam: prop getters are plain objects until a
// framework's `normalize` turns them into props, so the projection is testable with no DOM at
// all. a `connect` that reached for an element would have to be a `*.dom.spec.ts`, which is
// the signal that the seam had been put in the wrong place.

const CONFIG: FormConfig = {
	formId: 'frm_a8x2k9',
	providers: [{ name: 'stripe', publishableKey: 'pk_test_x' }],
	currencies: [
		{
			code: 'USD',
			suggestedAmountsMinor: [2500],
			feeRules: {
				card: { percent: 0.029, fixedMinor: 30 },
				ach: { percent: 0.008, fixedMinor: 0 },
				apple_pay: { percent: 0.029, fixedMinor: 30 },
				google_pay: { percent: 0.029, fixedMinor: 30 },
				paypal: { percent: 0.0349, fixedMinor: 49 },
				venmo: { percent: 0.0349, fixedMinor: 49 },
				daf: { percent: 0.029, fixedMinor: 0, roundUpMinor: 100 },
				crypto: { percent: 0.01, fixedMinor: 0 },
				stock: { percent: 0, fixedMinor: 0 },
				ira_qcd: { percent: 0, fixedMinor: 0 }
			}
		}
	],
	minAmountMinor: 500,
	maxAmountMinor: 5_000_000,
	frequencies: ['one_time', 'monthly'],
	paymentMethods: ['card', 'apple_pay'],
	feeCoverage: 'optional',
	locale: 'en-US',
	orgLegalName: 'Acme Relief Fund',
	ein: '12-3456789',
	deductibilityStatement: 'No goods or services were provided in exchange for this gift.'
};

const PORTS: CheckoutPorts = {
	quote: async () => ({ paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 }),
	confirm: async () => ({ kind: 'succeeded' }),
	resume: async () => ({ kind: 'succeeded' }),
	status: async () => ({ state: 'waiting' }),
	now: () => 1_700_000_000_000
};

/**
 * the identity normalizer — what a framework adapter replaces.
 *
 * a React adapter hands back the props unchanged, a Svelte one renames `onClick`, a headless
 * consumer may ignore them entirely. the seam exists so that choice never reaches this file.
 */
const identity: PropTypes<{
	button: Record<string, unknown>;
	group: Record<string, unknown>;
	field: Record<string, unknown>;
	select: Record<string, unknown>;
}> = {
	button: (props) => props,
	group: (props) => props,
	field: (props) => props,
	select: (props) => props
};

/** a started machine plus its api, which is what a host holds, on the embedded element's flow. */
function api(
	drive: (send: (event: never) => void) => void = () => {},
	overrides: { readonly config?: FormConfig; readonly ports?: Partial<CheckoutPorts> } = {},
	resume?: { readonly paymentToken: string }
) {
	const actor = createActor(checkoutMachine, {
		input: {
			config: overrides.config ?? CONFIG,
			ports: { ...PORTS, ...overrides.ports },
			railFromPick: true,
			...(resume === undefined ? {} : { resume })
		}
	});
	actor.start();
	drive(actor.send as (event: never) => void);
	return { actor, get: () => connect(actor.getSnapshot(), actor.send, identity) };
}

/** lets a quote settle before the projection is read. */
function settle(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

/** the donor at the review step with everything a typed rail needs already filled in. */
const readyToSubmit = (send: (event: never) => void, method?: PaymentMethod) => {
	reviewed(send, method);
	send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_ready' } as never);
};

/** the same donor before the challenge has minted a token, on the rail the first step picked. */
const reviewed = (send: (event: never) => void, method?: PaymentMethod) => {
	send({ type: 'SET_AMOUNT', amountMinor: 2500 } as never);
	send({ type: 'SET_FREQUENCY', frequency: 'one_time' } as never);
	if (method !== undefined) send({ type: 'PICK_METHOD', method } as never);
	send({ type: 'CONTINUE' } as never);
	send({
		type: 'SET_CONTACT',
		email: 'donor@example.org',
		firstName: 'Ada',
		lastName: 'Lovelace'
	} as never);
	send({ type: 'CONTINUE' } as never);
};

/** a deployment offering every rail, so a case can commit the one it is about. */
const EVERY_RAIL: FormConfig = { ...CONFIG, paymentMethods: [...PAYMENT_METHODS] };

/**
 * the donor pressing Donate on a given rail, which is the only way a payer is committed.
 *
 * the fee is declined on the way past, so the figure the donor was shown is the bare amount on
 * every rail and `MATCHED_QUOTE` below settles against all six. covered, each rail grosses up to a
 * total of its own and a fixed quote would route four of them onto the correction screen — which is
 * a detour these cases are not about.
 */
const submittedOn = (method: PaymentMethod) => (send: (event: never) => void) => {
	readyToSubmit(send, method);
	send({ type: 'TOGGLE_FEE_COVERAGE' } as never);
	send({ type: 'SUBMIT' } as never);
};

/** the server charging the figure the donor was shown, which is the ordinary answer. */
const MATCHED_QUOTE = async () => ({
	paymentToken: 'pi_1_secret_x',
	feeMinor: 0,
	totalMinor: 2500
});

describe('the state projection', () => {
	it('reports the amount step with no decided value, exactly as the type allows', () => {
		// the union's whole purpose: on this step `fv` is optional, and a consumer that wants to
		// render a total has to narrow before it can reach one.
		const { get } = api();
		const state = get().state;
		expect(state.step).toBe('amount');
		if (state.step !== 'amount') throw new Error('expected the amount step');
		expect(state.fv).toBeUndefined();
	});

	it('makes the value non-optional from the details step onward', () => {
		// a step carries its value by construction. Once narrowed to `details`, `fv` is a
		// `FormValue` and not a `FormValue | undefined` — so there is no branch in a consumer
		// where a payment screen renders an absent amount, and no `?? 0` to write.
		const { get } = api((send) => {
			send({ type: 'SET_AMOUNT', amountMinor: 2500 } as never);
			send({ type: 'SET_FREQUENCY', frequency: 'one_time' } as never);
			send({ type: 'CONTINUE' } as never);
		});
		const state = get().state;
		if (state.step !== 'details') throw new Error(`expected the details step, got ${state.step}`);
		expect(state.fv.amountMinor).toBe(2500);
	});

	// a press made before the challenge has answered stays on the review step, held, and the press
	// itself is what reports it: the caret is on it and nothing else on the card has changed.
	it('reports a press held for the challenge as busy on the review step', () => {
		const { actor, get } = api(reviewed);
		actor.send({ type: 'SUBMIT' });

		expect(get().state.step).toBe('give');
		expect(get().submitButton['aria-busy']).toBe(true);
	});

	it('names which beat of the press a busy flow is on, and says nothing else about it', async () => {
		// one press spans the mint and the charge, and the collapse into one `working` step would
		// otherwise leave a donor who cannot see the spinner hearing the same four words for the
		// whole of it.
		const { actor, get } = api(readyToSubmit, { ports: { quote: () => new Promise(() => {}) } });
		actor.send({ type: 'SUBMIT' });
		const minting = get().state;
		if (minting.step !== 'working') throw new Error(`expected working, got ${minting.step}`);
		expect(minting.phase).toBe('quoting');

		const charging = api(readyToSubmit, { ports: { confirm: () => new Promise(() => {}) } });
		charging.actor.send({ type: 'SUBMIT' });
		await settle();
		const state = charging.get().state;
		if (state.step !== 'working') throw new Error(`expected working, got ${state.step}`);
		expect(state.phase).toBe('confirming');
	});

	it('names the resume as its own beat, because it is neither a mint nor a charge', async () => {
		const { get } = api(
			() => {},
			{ ports: { resume: () => new Promise(() => {}) } },
			{
				paymentToken: 'pi_1_secret_x'
			}
		);
		const state = get().state;
		if (state.step !== 'working') throw new Error(`expected working, got ${state.step}`);
		expect(state.phase).toBe('resuming');
	});

	it('carries an adjusted reconciliation on the correction step and can carry no other', async () => {
		// the correction screen exists only where the figure moved, so the projection narrows to the
		// one member that has a screen. handing a consumer the whole union would let it render the
		// correction copy over a total that never changed, which is the silent overwrite this screen
		// exists to prevent wearing the other face.
		const { get } = api(readyToSubmit, {
			ports: {
				quote: async () => ({ paymentToken: 'pi_1_secret_x', feeMinor: 150, totalMinor: 2650 })
			}
		});
		(get().submitButton as { onClick: () => void }).onClick();
		await settle();
		const state = get().state;
		if (state.step !== 'confirm') throw new Error(`expected the confirm step, got ${state.step}`);
		expect(state.reconciliation.kind).toBe('adjusted');
		expect(state.reconciliation.shownTotalMinor).toBe(2606);
		expect(state.quote.totalMinor).toBe(2650);
		expect(state.fv.amountMinor).toBe(2500);
	});

	it('carries the rail on the correction step, taken off the payer the quote was minted for', async () => {
		// the correction screen gives by its own button or by the wallet's off this rail, so it is
		// the committed payer's: the rail the intent was actually minted on.
		const { get } = api(
			(send) => {
				send({ type: 'SET_AMOUNT', amountMinor: 2500 } as never);
				send({ type: 'SET_FREQUENCY', frequency: 'one_time' } as never);
				send({ type: 'PICK_METHOD', method: 'ach' } as never);
				send({ type: 'CONTINUE' } as never);
				send({
					type: 'SET_CONTACT',
					email: 'donor@example.org',
					firstName: 'Ada',
					lastName: 'Lovelace'
				} as never);
				send({ type: 'CONTINUE' } as never);
				send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_ready' } as never);
				send({ type: 'SUBMIT' } as never);
			},
			{
				config: { ...CONFIG, paymentMethods: ['card', 'ach'] },
				ports: {
					quote: async () => ({ paymentToken: 'pi_1_secret_x', feeMinor: 50, totalMinor: 2550 })
				}
			}
		);
		await settle();
		const state = get().state;
		if (state.step !== 'confirm') throw new Error(`expected the confirm step, got ${state.step}`);
		expect(state.method).toBe('ach');
	});

	it('carries the committed rail onto every screen a donor waits under', async () => {
		// the words on these three screens depend on the rail, and none of the three can reach the
		// payer the quote was minted for. a consumer threading a reading of its own alongside the
		// state it already holds is the same answer derived twice, on pages we cannot reach — so the
		// projection carries it once.
		for (const step of ['redirecting', 'processing', 'indeterminate'] as const) {
			const { get } = api(submittedOn('paypal'), {
				config: EVERY_RAIL,
				ports: {
					quote: MATCHED_QUOTE,
					confirm: async () => ({ kind: step }),
					// the read an unanswered confirmation drives, answered the same way: without it the
					// default port reports a gift that landed and this case never reaches the screen.
					resume: async () => ({ kind: 'indeterminate' as const })
				}
			});
			await settle();
			const state = get().state;
			if (state.step !== step) throw new Error(`expected ${step}, got ${state.step}`);
			expect(state.method).toBe('paypal');
		}
	});

	it('carries the rail through the charge, which is the beat that says who is deciding', async () => {
		const { get } = api(submittedOn('venmo'), {
			config: EVERY_RAIL,
			ports: { quote: MATCHED_QUOTE, confirm: () => new Promise(() => {}) }
		});
		await settle();
		const state = get().state;
		if (state.step !== 'working') throw new Error(`expected working, got ${state.step}`);
		expect(state.phase).toBe('confirming');
		expect(state.method).toBe('venmo');
	});

	// the fund's window is open over the review step: a busy flow on that step, naming who is
	// deciding, and nothing sent yet.
	it('projects the fund’s open window as a busy beat of its own', () => {
		const { get } = api(
			(send) => {
				readyToSubmit(send, 'daf');
				send({ type: 'OPEN_FUND' } as never);
			},
			{ config: EVERY_RAIL }
		);
		const state = get().state;
		if (state.step !== 'working') throw new Error(`expected working, got ${state.step}`);
		expect(state.phase).toBe('authorizing');
		expect(state.method).toBe('daf');
	});

	// the donor may change the figure inside the fund's window, and the grant is what the fund
	// approved — so the ending states the server's figures for it rather than the form's.
	it('carries the granted figures onto the ending of a fund’s gift', async () => {
		const { get } = api(
			(send) => {
				readyToSubmit(send, 'daf');
				send({ type: 'OPEN_FUND' } as never);
				send({ type: 'FUND_APPROVED', authorizationId: 'wfs_1', authorizedMinor: 5200 } as never);
			},
			{
				config: EVERY_RAIL,
				ports: { quote: async () => ({ paymentToken: 'grant_1', feeMinor: 200, totalMinor: 5200 }) }
			}
		);
		await settle();
		const state = get().state;
		if (state.step !== 'processing') throw new Error(`expected processing, got ${state.step}`);
		expect(state.granted).toEqual({ giftMinor: 5000, feeMinor: 200, totalMinor: 5200 });
	});

	it('names no rail on a cold resume, because the page was handed none', async () => {
		// this page remembers nothing: it booted on a payment token in the URL and no payer was ever
		// committed here. a rail guessed for it would be the wrong one on most of them.
		const { get } = api(
			() => {},
			{ ports: { resume: async () => ({ kind: 'processing' }) } },
			{ paymentToken: 'pi_1_secret_x' }
		);
		await settle();
		const state = get().state;
		if (state.step !== 'processing') throw new Error(`expected processing, got ${state.step}`);
		expect(state.method).toBeUndefined();
	});

	// the promise the correction screen rests on, at the seam where it could quietly stop being
	// true: the figure the label states and the figure the server's answer is measured against are
	// one expression in one place (`shownTotalMinor` in ./checkout.machine.ts). two derivations
	// would agree today and part on the next edit, and what parts with them is the guarantee.
	it('states the same figure on the Donate label that the reconciliation is measured against', async () => {
		const { get } = api(readyToSubmit, {
			ports: {
				quote: async () => ({ paymentToken: 'pi_1_secret_x', feeMinor: 150, totalMinor: 2650 })
			}
		});
		const shown = (get().submitButton as { totalMinor: number | null }).totalMinor;
		(get().submitButton as { onClick: () => void }).onClick();
		await settle();
		const state = get().state;
		if (state.step !== 'confirm') throw new Error(`expected the confirm step, got ${state.step}`);
		expect(state.reconciliation.shownTotalMinor).toBe(shown);
	});

	it('lists exactly the machine’s own top-level states, read off the machine itself', () => {
		// the expectation comes from the machine, not from a second copy of the list. a test that
		// re-typed the same list would pass forever; this one fails the moment a state is added to
		// the machine and left unprojected, which is the only way the switch in `toState` can be
		// trusted to be total.
		expect([...TOP_LEVEL_STATES].sort()).toEqual(Object.keys(checkoutMachine.states).sort());
	});

	it('carries the API’s fix out to whatever renders the failure', async () => {
		// CLAUDE.md: a 4xx body names the offending value and where to change it, because the
		// integrator is an agent with no console. This is the last hop where that sentence can
		// die — a failure channel that carried only a message would drop it here.
		const { get } = api(readyToSubmit, {
			ports: {
				quote: async () => {
					throw Object.assign(new Error('This origin is not on form frm_a8x2k9’s allowlist.'), {
						fix: 'Add https://example.org to the form’s allowed origins in /admin.'
					});
				}
			}
		});
		(get().submitButton as { onClick: () => void }).onClick();
		await settle();
		const state = get().state;
		if (state.step !== 'failed') throw new Error(`expected the failed step, got ${state.step}`);
		expect(state.message).toContain('allowlist');
		expect(state.fix).toBe('Add https://example.org to the form’s allowed origins in /admin.');
	});

	it('omits fix entirely when the failure carried none', async () => {
		// an absent key rather than an empty string, so a layout renders no second line at all
		// instead of an empty one under the message.
		const { get } = api(readyToSubmit, {
			ports: {
				quote: async () => {
					throw new Error('Your bank declined the payment.');
				}
			}
		});
		(get().submitButton as { onClick: () => void }).onClick();
		await settle();
		const state = get().state;
		if (state.step !== 'failed') throw new Error(`expected the failed step, got ${state.step}`);
		expect(state).not.toHaveProperty('fix');
	});
});

describe('the prop getters', () => {
	it('routes a press through the machine rather than through the consumer', () => {
		// the getters carry the intent, so a host that renders its own button still cannot
		// invent a transition — it can only send an event the machine may ignore.
		const { get, actor } = api();
		actor.send({ type: 'SET_AMOUNT', amountMinor: 2500 });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'one_time' });
		const props = get().continueButton as { onClick: () => void };
		props.onClick();
		expect(actor.getSnapshot().value).toBe('details');
	});

	it('sends a withdrawal as its own event and a figure as the other', () => {
		// the free entry says two things and they are not one event with a nullable payload: `null`
		// is the box emptied, a number is the box holding a figure, and the machine is told which
		// by which event arrives. a renderer that could only send a number has no way to say the
		// donor took the amount back.
		const sent: CheckoutEvent[] = [];
		const actor = createActor(checkoutMachine, { input: { config: CONFIG, ports: PORTS } });
		actor.start();
		const group = connect(
			actor.getSnapshot(),
			(event) => {
				sent.push(event);
			},
			identity
		).amountGroup as { readonly onTyped: (amountMinor: number | null) => void };

		group.onTyped(3000);
		group.onTyped(null);

		expect(sent).toEqual([{ type: 'SET_AMOUNT', amountMinor: 3000 }, { type: 'CLEAR_AMOUNT' }]);
	});

	it('never emits a disabled prop, on any control, in any state', () => {
		// the one prop this seam must not have. Double-submit is prevented by the machine's
		// shape; a `disabled` here would invite a consumer to believe that attribute is the
		// guarantee, and any second entry point walks straight past an attribute. Asserted
		// across every getter rather than argued in a comment.
		const { get } = api();
		const surface = get();
		for (const [name, value] of Object.entries(surface)) {
			if (name === 'state' || typeof value !== 'object' || value === null) continue;
			// `stepButtons` is a list, and checking the list object would pass while every
			// button inside it went unexamined.
			for (const props of Array.isArray(value) ? value : [value]) {
				expect(props).not.toHaveProperty('disabled');
			}
		}
	});

	it('marks a control busy while the flow is working, which is a report and not a gate', () => {
		// `aria-busy` tells a screen reader what is happening; it stops nothing, which is
		// exactly right — the stopping is the machine's job and the announcing is the prop's.
		const { get, actor } = api(readyToSubmit);
		expect((get().submitButton as { 'aria-busy': boolean })['aria-busy']).toBe(false);
		actor.send({ type: 'SUBMIT' });
		expect((get().submitButton as { 'aria-busy': boolean })['aria-busy']).toBe(true);
	});

	it('hands the frequency group native radio semantics rather than re-implementing them', () => {
		// native `<fieldset>` + radios give roving focus, arrow-key traversal and form semantics
		// for free; a `role="radiogroup"` rebuilt in JS gives none of it for free. the getter
		// supplies the name and the checked state and stops there.
		const { get } = api();
		const group = get().frequencyGroup as { name: string; options: { value: string }[] };
		expect(group.options.map((option) => option.value)).toEqual(['one_time', 'monthly']);
	});

	it('reads the payment surface what the review step states, on the rail picked', () => {
		const { actor } = api((send) => reviewed(send, 'ach'), {
			config: { ...CONFIG, paymentMethods: ['card', 'ach'] }
		});

		expect(paymentReading(actor.getSnapshot())).toEqual({
			method: 'ach',
			currency: 'USD',
			lines: [
				{ name: 'Donation', amountMinor: 2500 },
				{ name: 'Processing fee', amountMinor: 21 }
			],
			totalMinor: 2521,
			quote: null
		});
	});

	it('reads the correction screen’s figures and the quote its press confirms', async () => {
		const corrected = { paymentToken: 'pi_1_secret_x', feeMinor: 150, totalMinor: 2650 };
		const { actor } = api((send) => readyToSubmit(send), {
			ports: { quote: async () => corrected }
		});
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(actor.getSnapshot().value).toBe('confirm');
		expect(paymentReading(actor.getSnapshot())).toEqual({
			method: 'card',
			currency: 'USD',
			lines: [
				{ name: 'Donation', amountMinor: 2500 },
				{ name: 'Processing fee', amountMinor: 150 }
			],
			totalMinor: 2650,
			quote: corrected
		});
	});

	it('reads nothing before the review step', () => {
		const { actor } = api((send) => send({ type: 'SET_AMOUNT', amountMinor: 2500 } as never));

		expect(paymentReading(actor.getSnapshot())).toBeNull();
	});

	it('offers no rail control of its own, and no wallet control, on any deployment', () => {
		// the first step's drawer is the picker (`pickMethod`), and a wallet's button is the
		// processor's own, drawn by the payment surface: neither is a control on this projection.
		// asserted on a config that lists both wallets, which is the only config on which the
		// absence means anything.
		const { get } = api(() => {}, {
			config: { ...CONFIG, paymentMethods: ['card', 'ach', 'apple_pay', 'google_pay'] }
		});
		expect(get()).not.toHaveProperty('methodGroup');
		expect(get()).not.toHaveProperty('walletButtons');
	});

	it('carries the donor’s contact details on the fields that collect them', () => {
		// each field carries its own value, so a layout never reaches into `payerDraft` — which
		// is the same re-derivation the step-mark getter exists to prevent, one field lower down.
		const { get } = api((send) => {
			send({ type: 'SET_AMOUNT', amountMinor: 2500 } as never);
			send({ type: 'SET_FREQUENCY', frequency: 'one_time' } as never);
			send({ type: 'CONTINUE' } as never);
			send({
				type: 'SET_CONTACT',
				email: 'donor@example.org',
				firstName: 'Ada',
				lastName: 'Lovelace'
			} as never);
		});
		const surface = get();
		expect((surface.emailField as { value: string }).value).toBe('donor@example.org');
		expect((surface.firstNameField as { value: string }).value).toBe('Ada');
		expect((surface.lastNameField as { value: string }).value).toBe('Lovelace');
	});

	it('carries the note the donor wrote on the field that collects it', () => {
		const { get } = api((send) => send({ type: 'SET_NOTE', note: 'for the gala' } as never));
		expect((get().noteField as { value: string }).value).toBe('for the gala');
	});

	it('carries whether the donor asked to write a note at all', () => {
		// the disclosure is a decision the flow holds rather than a DOM node's `checked`, which is
		// what lets `state.missing` name the note on a refused press the way it names every other
		// control on the step.
		const { get } = api();
		expect((get().noteToggle as { pressed: boolean }).pressed).toBe(false);

		const opened = api((send) => send({ type: 'TOGGLE_NOTE' } as never));
		expect((opened.get().noteToggle as { pressed: boolean }).pressed).toBe(true);
		expect(opened.get().state).toMatchObject({
			step: 'amount',
			missing: expect.arrayContaining(['note'])
		});
	});

	it('carries the two ticks that show the note, each pressing what it says', () => {
		const { get } = api((send) => send({ type: 'TOGGLE_NOTE' } as never));
		const pressed = (key: 'notePublicToggle' | 'noteAnonymousToggle') =>
			(get()[key] as { pressed: boolean }).pressed;
		const click = (key: 'notePublicToggle' | 'noteAnonymousToggle') =>
			(get()[key] as { onClick: () => void }).onClick();

		expect([pressed('notePublicToggle'), pressed('noteAnonymousToggle')]).toEqual([false, false]);
		click('notePublicToggle');
		expect([pressed('notePublicToggle'), pressed('noteAnonymousToggle')]).toEqual([true, false]);
		click('noteAnonymousToggle');
		expect([pressed('notePublicToggle'), pressed('noteAnonymousToggle')]).toEqual([true, true]);
	});

	// one getter per numbered step, in the order a donor is asked. what each carries is where the
	// donor is and whether the flow would take a press — the two things a mark on the step head is
	// drawn from, off `stepIsReachable` (./checkout.machine.ts) rather than re-derived here.
	it('offers one step control per numbered step, marking the one the donor is on', () => {
		const { get } = api((send) => {
			send({ type: 'SET_AMOUNT', amountMinor: 2500 } as never);
			send({ type: 'SET_FREQUENCY', frequency: 'one_time' } as never);
			send({ type: 'CONTINUE' } as never);
		});

		expect(get().stepButtons.map((button) => button as { step: number; current: boolean })).toEqual(
			[
				expect.objectContaining({ step: 1, current: false }),
				expect.objectContaining({ step: 2, current: true }),
				expect.objectContaining({ step: 3, current: false })
			]
		);
	});

	it('offers no step a donor has not earned and every step behind them', () => {
		const available = (surface: ReturnType<typeof connect>): boolean[] =>
			surface.stepButtons.map((button) => (button as { available: boolean }).available);

		// nothing decided past the seeded suggestion, which the donor takes back: the first mark is
		// where the donor stands and the other two are shut.
		const opened = api();
		opened.actor.send({ type: 'CLEAR_AMOUNT' });
		expect(available(opened.get())).toEqual([false, false, false]);

		// on the last step every mark behind is open, whatever the flow would say about going on.
		expect(available(api(readyToSubmit).get())).toEqual([true, true, false]);
	});

	it('routes a mark press through the machine, and a shut one moves nothing', () => {
		const { get, actor } = api();
		actor.send({ type: 'CLEAR_AMOUNT' });
		(get().stepButtons[1] as { onClick: () => void }).onClick();
		expect(actor.getSnapshot().value).toBe('amount');

		actor.send({ type: 'SET_AMOUNT', amountMinor: 2500 });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'one_time' });
		(get().stepButtons[1] as { onClick: () => void }).onClick();

		expect(actor.getSnapshot().value).toBe('details');
	});

	it('shuts every mark while the total is being asked for', () => {
		// the wait after Donate is no step to stand on or go to.
		const { get, actor } = api(readyToSubmit);
		actor.send({ type: 'SUBMIT' });

		const shut = expect.objectContaining({ current: false, available: false });
		expect(get().stepButtons).toEqual([shut, shut, shut]);
	});

	it('stands the correction screen on the last mark, with both steps behind it open', async () => {
		const { get, actor } = api((send) => readyToSubmit(send), {
			ports: {
				quote: async () => ({ paymentToken: 'pi_1_secret_x', feeMinor: 150, totalMinor: 2650 })
			}
		});
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(actor.getSnapshot().value).toBe('confirm');
		expect(get().stepButtons).toEqual([
			expect.objectContaining({ step: 1, current: false, available: true }),
			expect.objectContaining({ step: 2, current: false, available: true }),
			expect.objectContaining({ step: 3, current: true })
		]);
	});

	it('passes every prop through normalize, so no framework leaks into the core', () => {
		// the seam itself. `connect` never constructs a framework's prop object; it builds a
		// plain record and hands it to `normalize`. This is what will let one machine drive two
		// layouts and, later, an adapter per framework — and it is asserted by giving normalize
		// a marker and finding it on the way out.
		const marked: PropTypes<{
			button: { marked: true };
			group: { marked: true };
			field: { marked: true };
			select: { marked: true };
		}> = {
			button: () => ({ marked: true }),
			group: () => ({ marked: true }),
			field: () => ({ marked: true }),
			select: () => ({ marked: true })
		};
		const actor = createActor(checkoutMachine, { input: { config: CONFIG, ports: PORTS } });
		actor.start();
		const surface = connect(actor.getSnapshot(), actor.send, marked);
		expect(surface.continueButton).toEqual({ marked: true });
		expect(surface.frequencyGroup).toEqual({ marked: true });
	});
});

describe('the crypto projection', () => {
	const CRYPTO: FormConfig = {
		...CONFIG,
		frequencies: ['one_time'],
		paymentMethods: ['card', 'crypto'],
		coins: [
			{
				coin: 'xrp',
				ticker: 'xrp',
				name: 'Ripple',
				network: 'XRP Ledger',
				memoRequired: true,
				popular: true
			},
			{
				coin: 'usdttrc20',
				ticker: 'usdt',
				name: 'Tether USD (Tron)',
				network: 'Tron',
				memoRequired: false,
				logo: 'https://example.test/coins/usdt.svg',
				stablecoin: true
			},
			{ coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'Bitcoin', memoRequired: false }
		]
	};
	const DEPOSIT = {
		address: 'rLJsrwVTayaqCnQZnxLLLvcz6kS3LwqhkX',
		memo: '3198472051',
		coin: 'xrp',
		network: 'xrp',
		coinAmount: '19.36121163',
		validUntil: '2026-09-24T15:42:00.000Z',
		qr: { rows: ['1'] }
	};
	/** a gift of 19 XRP priced at $19.00, at its review step with the details given. */
	async function atReview(ports: Partial<CheckoutPorts> = {}, token = true) {
		const h = api(undefined, { config: CRYPTO, ports: { estimate: async () => 1900, ...ports } });
		h.actor.send({ type: 'SET_UNIT', unit: { kind: 'coin', coin: 'xrp' } });
		h.actor.send({ type: 'SET_QUANTITY', quantity: '19' });
		await new Promise((resolve) => setTimeout(resolve, ESTIMATE_DEBOUNCE_MS + 20));
		h.actor.send({ type: 'CONTINUE' });
		h.actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		if (token) h.actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_ready' });
		h.actor.send({ type: 'CONTINUE' });
		return h;
	}
	const press = (get: () => { submitButton: unknown }) =>
		(get().submitButton as { onClick: () => void }).onClick();

	it('projects a coin gift’s review step as the receipt and fee switch, on the coin’s rail', async () => {
		const { get } = await atReview();

		expect(get().state).toMatchObject({
			step: 'give',
			method: 'crypto',
			payerComplete: true,
			coinReview: {
				heading: 'Review',
				giftLabel: '19 XRP gift',
				gift: 'About $19.00',
				fee: '+ about $0.20',
				total: 'About $19.20',
				action: 'Continue'
			}
		});
		expect(get().feeToggle).toMatchObject({ pressed: true });
		expect(get().submitButton).toMatchObject({ totalMinor: 1920 });
	});

	it('restates the receipt and the quote off the switch', async () => {
		const quotes: QuoteRequest[] = [];
		const { get } = await atReview({
			quote: async (request) => {
				quotes.push(request as QuoteRequest);
				return { paymentToken: 'don_1', feeMinor: 0, totalMinor: 1900, deposit: DEPOSIT };
			}
		});
		(get().feeToggle as { onClick: () => void }).onClick();

		expect(get().state).toMatchObject({
			coinReview: {
				fee: null,
				total: 'About $19.00'
			}
		});
		press(get);
		await settle();
		expect(quotes).toMatchObject([{ method: 'crypto', coin: 'xrp', coversFee: false }]);
	});

	it('keeps the review step on screen, its press busy, while the press waits on a token', async () => {
		const { get } = await atReview({}, false);
		press(get);

		expect(get().state).toMatchObject({ step: 'give', coinReview: { action: 'Continue' } });
		expect(get().submitButton).toMatchObject({ 'aria-busy': true });
	});

	it('projects no coin review on a money gift’s review step', () => {
		const { get } = api(readyToSubmit);
		expect(get().state.step).toBe('give');
		expect(get().state).not.toHaveProperty('coinReview');
	});

	it('marks a coin the account refused, and refuses the press for it on the first step', async () => {
		const { get } = await atReview({
			quote: () => Promise.reject({ code: 'coin_not_accepted', message: 'no longer accepted' })
		});
		press(get);
		await settle();

		const units = get().unitSelect as { options: { value: string; refused?: boolean }[] };
		expect(units.options.find((option) => option.value === 'coin:xrp')?.refused).toBe(true);
		expect(get().state).toMatchObject({
			step: 'amount',
			missing: ['quantity'],
			coinRefusal: { code: 'coin_not_accepted', coin: 'xrp' }
		});
	});

	it('carries a refusal of the amount onto the amount step', async () => {
		const { get } = await atReview({
			quote: () =>
				Promise.reject({ code: 'below_minimum', message: 'too small', minAmountMinor: 1200 })
		});
		press(get);
		await settle();

		const state = get().state;
		if (state.step !== 'amount') throw new Error(`expected the amount step, got ${state.step}`);
		expect(state.refusal).toEqual({ code: 'below_minimum', coin: 'xrp', minAmountMinor: 1200 });
	});

	it('hands the address screen the deposit, the total, the receipt address, how long is left and whether it closed', async () => {
		const { get } = await atReview({
			quote: async () => ({
				paymentToken: 'don_1',
				feeMinor: 20,
				totalMinor: 1920,
				deposit: DEPOSIT
			})
		});
		const shown = (get().submitButton as { totalMinor: number }).totalMinor;
		press(get);
		await settle();

		// the review step's total today is the figure the address screen states the coin is worth.
		expect(shown).toBe(1920);
		expect(get().state).toEqual({
			step: 'awaitingDeposit',
			deposit: DEPOSIT,
			totalMinor: 1920,
			// the fee the donor covered, which the screen states as an entry of its own.
			feeMinor: 20,
			email: 'donor@example.org',
			// the send-by less this device's clock, which is `PORTS.now` above and years behind it.
			expiresIn: Date.parse(DEPOSIT.validUntil) - 1_700_000_000_000,
			closed: false
		});
	});
});

describe('what the donor gives, projected', () => {
	const UNITS: FormConfig = {
		...CONFIG,
		paymentMethods: ['card', 'ach', 'crypto', 'stock'],
		coins: [
			{ coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'Bitcoin', memoRequired: false }
		]
	};
	const PRICED: Partial<CheckoutPorts> = {
		estimate: async () => 48_210,
		pledges: {
			id: () => 'p1',
			save: async () => ({ paymentToken: 'p1', feeMinor: 0, totalMinor: 0 }),
			told: async () => {}
		}
	};
	/** waits out the estimate's debounce and lets its answer land. */
	const priced = () => new Promise((resolve) => setTimeout(resolve, ESTIMATE_DEBOUNCE_MS + 20));

	it('draws the currency, then the picked coin, on the pill off the flow', () => {
		const { actor, get } = api(undefined, { config: UNITS, ports: PRICED });
		expect(get().gift.pill).toMatchObject({ code: 'USD' });

		actor.send({ type: 'SET_UNIT', unit: { kind: 'coin', coin: 'btc' } });
		expect(get().gift.pill).toMatchObject({ state: 'picked', code: 'BTC', name: 'Crypto: BTC' });
	});

	it('states a coin’s estimate once it prices, and none for an unpriced share count', async () => {
		const { actor, get } = api(undefined, { config: UNITS, ports: PRICED });
		actor.send({ type: 'SET_UNIT', unit: { kind: 'coin', coin: 'btc' } });
		(get().quantityField as { onChange: (text: string) => void }).onChange('0.005');
		expect(get().gift.entry).toMatchObject({ name: 'Amount', figure: null, unpriced: null });

		await priced();
		expect(get().gift.entry).toMatchObject({
			name: 'Amount',
			figure: '~$482.10',
			description: 'About $482.10 in US dollars',
			unpriced: null
		});

		actor.send({ type: 'SET_UNIT', unit: { kind: 'stock', ticker: 'AAPL' } });
		expect(get().gift.entry).toEqual({
			label: 'How many shares',
			name: 'How many shares',
			figure: null,
			description: null,
			unpriced: null
		});
		expect(get().quantityField).toMatchObject({ value: '', inputMode: 'decimal' });
	});

	it('says the price could not be checked once a read fails or prices nothing, and only then', async () => {
		let answer: () => Promise<number | null> = () =>
			Promise.reject(new TypeError('Failed to fetch'));
		const { actor, get } = api(undefined, {
			config: UNITS,
			ports: { ...PRICED, estimate: () => answer() }
		});
		const typeIn = (text: string) =>
			(get().quantityField as { onChange: (text: string) => void }).onChange(text);
		actor.send({ type: 'SET_UNIT', unit: { kind: 'coin', coin: 'btc' } });
		typeIn('0.005');
		expect(get().gift.entry?.unpriced).toBeNull();

		await priced();
		expect(get().gift.entry?.unpriced).toBe(COIN_PRICE_FAILED);

		answer = async () => null;
		typeIn('0.006');
		expect(get().gift.entry?.unpriced).toBeNull();
		await priced();
		expect(get().gift.entry?.unpriced).toBe(COIN_PRICE_FAILED);

		answer = async () => 48_210;
		typeIn('0.005');
		await priced();
		expect(get().gift.entry).toMatchObject({ figure: '~$482.10', unpriced: null });

		answer = async () => null;
		actor.send({ type: 'SET_UNIT', unit: { kind: 'stock', ticker: 'AAPL' } });
		typeIn('50');
		await priced();
		expect(get().gift.entry?.unpriced).toBeNull();
	});

	it('flags Monthly unavailable while a coin or stock is picked', () => {
		const { actor, get } = api(undefined, { config: UNITS, ports: PRICED });
		const options = () =>
			(get().frequencyGroup as { options: { value: string; unavailable: boolean }[] }).options;
		expect(options().every((option) => !option.unavailable)).toBe(true);

		actor.send({ type: 'SET_UNIT', unit: { kind: 'stock', ticker: 'AAPL' } });
		expect(options()).toMatchObject([
			{ value: 'one_time', unavailable: false },
			{ value: 'monthly', unavailable: true }
		]);
	});

	it('flags Monthly unavailable, named for the rail, while a rail that takes no repeating gift is picked', () => {
		const { actor, get } = api(undefined, {
			config: { ...UNITS, paymentMethods: ['card', 'venmo', 'daf', 'ira_qcd'] },
			ports: PRICED
		});
		const options = () =>
			(get().frequencyGroup as { options: { value: string; unavailable: boolean }[] }).options;

		for (const [method, name] of [
			['venmo', 'Monthly, not available for Venmo gifts'],
			['daf', 'Monthly, not available for donor-advised fund gifts'],
			['ira_qcd', 'Monthly, not available for IRA (QCD) gifts']
		] as const) {
			actor.send({ type: 'PICK_METHOD', method });
			expect(options()).toMatchObject([
				{ value: 'one_time', unavailable: false },
				{ value: 'monthly', unavailable: true }
			]);
			expect(get().gift.cadenceNames.monthly).toBe(name);
		}
		actor.send({ type: 'PICK_METHOD', method: 'card' });
		expect(options().every((option) => !option.unavailable)).toBe(true);
		expect(get().gift.cadenceNames).toEqual({});
	});

	it('lists no rail that takes no repeating gift on a form taking no one-time gift', () => {
		const { get } = api(undefined, {
			config: { ...UNITS, frequencies: ['monthly'], paymentMethods: ['card', 'ach', 'venmo'] },
			ports: PRICED
		});

		expect(get().gift.rows.map((row) => row.method)).toEqual(['card', 'ach']);
	});

	it('lists the currency and the coins under one choice, and sends a pick off its key', () => {
		const { actor, get } = api(undefined, { config: UNITS, ports: PRICED });
		const list = get().unitSelect as {
			value: string;
			search: string;
			options: unknown[];
			stocks: boolean;
			onChange: (value: string) => void;
		};

		expect(list).toEqual({
			name: 'unit',
			value: '',
			search: 'Search currency, crypto or stock',
			options: [
				{ group: 'currency', value: 'currency', label: 'USD', name: 'US dollar', country: 'us' },
				{
					group: 'coin',
					value: 'coin:btc',
					label: 'BTC',
					name: 'Bitcoin',
					network: 'Bitcoin',
					refused: false
				}
			],
			stocks: true,
			onChange: expect.any(Function)
		});

		list.onChange('stock:AAPL');
		expect(actor.getSnapshot().context.draft.unit).toEqual({ kind: 'stock', ticker: 'AAPL' });
		expect((get().unitSelect as { value: string }).value).toBe('stock:AAPL');
	});

	it('stands an open deposit address on the last mark, with the two behind it to go back to', async () => {
		const { actor, get } = api(undefined, {
			config: UNITS,
			ports: {
				...PRICED,
				quote: async () => ({
					paymentToken: 'don_1',
					feeMinor: 0,
					totalMinor: 48_210,
					deposit: {
						address: 'bc1q',
						memo: null,
						coin: 'btc',
						network: 'btc',
						coinAmount: '0.005',
						validUntil: '2999-01-01T00:00:00.000Z',
						qr: { rows: ['1'] }
					}
				})
			}
		});
		actor.send({ type: 'SET_UNIT', unit: { kind: 'coin', coin: 'btc' } });
		actor.send({ type: 'SET_QUANTITY', quantity: '0.005' });
		await priced();
		actor.send({ type: 'CONTINUE' });
		actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(get().state.step).toBe('awaitingDeposit');
		expect(get().stepButtons).toMatchObject([
			{ step: 1, current: false, available: true },
			{ step: 2, current: false, available: true },
			{ step: 3, current: true, available: false }
		]);

		(get().stepButtons[0] as { onClick: () => void }).onClick();
		expect(get().state.step).toBe('amount');
	});
});

describe('the employer ask projection', () => {
	const GIFT_URL = 'https://giving.example.org/gift/7Qk3-mVx9Lr2NpA4';
	const asked = {
		ports: {
			quote: async () => ({ ...(await MATCHED_QUOTE()), giftUrl: GIFT_URL }),
			employer: async () => {}
		}
	};

	it('carries the ask on the thank-you, with the gift page and the address the details go to', async () => {
		const { get } = api(submittedOn('card'), asked);
		await settle();
		expect(get().state).toEqual({
			step: 'success',
			method: 'card',
			employer: {
				phase: 'asking',
				giftUrl: GIFT_URL,
				refused: false,
				refusal: null,
				email: 'donor@example.org'
			}
		});
	});

	it('carries why the ask stands refused, and a blank press is not a refused write', async () => {
		const { get } = api(submittedOn('card'), asked);
		await settle();
		(get().sendEmployerButton as { onClick: () => void }).onClick();
		expect(get().state).toMatchObject({ employer: { refused: false, refusal: 'blank' } });
	});

	it('carries no ask on a thank-you that has none', async () => {
		const { get } = api(submittedOn('card'), { ports: { quote: MATCHED_QUOTE } });
		await settle();
		expect(get().state).toEqual({ step: 'success', method: 'card' });
	});

	it('wires the box and the two presses to the flow', async () => {
		const { get, actor } = api(submittedOn('card'), asked);
		await settle();
		expect(get().employerField).toMatchObject({ name: 'employer', value: '', maxLength: 200 });
		expect(get().sendEmployerButton).toMatchObject({ given: false, 'aria-busy': false });

		(get().employerField as { onChange: (value: string) => void }).onChange('Northwind Logistics');
		expect(get().employerField).toMatchObject({ value: 'Northwind Logistics' });
		expect(get().sendEmployerButton).toMatchObject({ given: true });

		(get().sendEmployerButton as { onClick: () => void }).onClick();
		expect(get().state).toMatchObject({ employer: { phase: 'sending' } });
		expect(get().sendEmployerButton).toMatchObject({ 'aria-busy': true });
		await settle();
		expect(get().state).toMatchObject({ employer: { phase: 'sent' } });
		expect(actor.getSnapshot().context.employer).toBe('');
	});

	it('skips on the quiet press', async () => {
		const { get } = api(submittedOn('card'), asked);
		await settle();
		(get().skipEmployerButton as { onClick: () => void }).onClick();
		expect(get().state).toMatchObject({ employer: { phase: 'skipped' } });
	});
});

describe('the pledge projection', () => {
	const PLEDGE_CONFIG: FormConfig = { ...CONFIG, paymentMethods: ['card', 'ira_qcd'] };
	const pledges = (told: () => Promise<void>): Partial<CheckoutPorts> => ({
		pledges: {
			id: () => 'pledge-1',
			save: async () => ({
				paymentToken: 'pledge-1',
				feeMinor: 0,
				totalMinor: 2500,
				pledge: {
					id: 'pledge-1',
					method: 'ira_qcd',
					reference: 'CFCP-IRA-4K9M',
					receiptTo: 'donor@example.org',
					amountMinor: 2500,
					custodian: 'Fidelity Investments',
					payeeName: 'Acme Relief Fund',
					ein: '12-3456789',
					mailingAddress: '412 Alder Lane'
				}
			}),
			told
		}
	});

	it('wires the custodian box to the flow, with the endpoint’s cap on it', () => {
		const { get } = api(submittedOn('ira_qcd'), {
			config: PLEDGE_CONFIG,
			ports: pledges(async () => {})
		});
		expect(get().custodianField).toMatchObject({
			name: 'custodian',
			required: true,
			maxLength: 200,
			value: ''
		});
		expect(get().state).toMatchObject({ step: 'give', custodianMissing: true });

		(get().custodianField as { onChange: (value: string) => void }).onChange('Fidelity');
		expect(get().custodianField).toMatchObject({ value: 'Fidelity' });
		expect(get().state).toMatchObject({ step: 'give', custodianMissing: false });
	});

	it('reports the told press busy while it is in flight, and never disabled', async () => {
		let answer: () => void = () => {};
		const { get } = api(
			(send) => {
				submittedOn('ira_qcd')(send);
				send({ type: 'SET_CUSTODIAN', custodian: 'Fidelity Investments' } as never);
				send({ type: 'SUBMIT' } as never);
			},
			{
				config: PLEDGE_CONFIG,
				ports: pledges(() => new Promise((resolve) => (answer = resolve)))
			}
		);
		await settle();
		expect(get().toldButton).toMatchObject({ 'aria-busy': false });
		expect(get().toldButton).not.toHaveProperty('disabled');

		(get().toldButton as { onClick: () => void }).onClick();
		expect(get().toldButton).toMatchObject({ 'aria-busy': true });
		answer();
		await settle();
		expect(get().state).toMatchObject({ step: 'pledged', phase: 'told' });
	});
});

describe('the contribution projection', () => {
	const SPONSORED: FormConfig = {
		...CONFIG,
		sponsor: {
			legalName: 'Better Giving, Inc.',
			ein: '12-3456789',
			termsUrl: 'https://example.org/terms-of-use/',
			privacyUrl: 'https://example.org/privacy-policy/'
		},
		contribution: { options: [0.1, 0.125], startsAt: 0.1 }
	};

	it.each([
		['Better Giving, Inc.', 'Better Giving'],
		['Better Giving Inc', 'Better Giving'],
		['Open Hands Incorporated', 'Open Hands'],
		['Cedar Fork Corp.', 'Cedar Fork'],
		['Fiscal Partners LLC', 'Fiscal Partners'],
		['Community Fund', 'Community Fund'],
		['Inc.', 'Inc.']
	])('calls %s %s on the card', (legalName, shortName) => {
		expect(sponsorShortName(legalName)).toBe(shortName);
	});

	it('draws the row on the review step with every rate priced and nothing picked', () => {
		const { get } = api(readyToSubmit, { config: SPONSORED });
		expect(get().contribution).toStrictEqual({
			sponsor: { legalName: 'Better Giving, Inc.', shortName: 'Better Giving' },
			minor: 0,
			refusal: null
		});
		expect(get().contributionGroup).toMatchObject({
			name: 'contribution',
			options: [
				{ value: 0.1, label: '10%', checked: false },
				{ value: 0.125, label: '12.5%', checked: false },
				{ value: 'custom', label: 'Custom amount', checked: false }
			]
		});
	});

	it('picks from the group, and the clear control takes the pick back', () => {
		const { get } = api(readyToSubmit, { config: SPONSORED });
		type Group = { options: { checked: boolean; onChange: () => void }[] };
		const group = () => get().contributionGroup as Group;

		group().options[0]?.onChange();
		expect(group().options.map((option) => option.checked)).toEqual([true, false, false]);
		expect(get().contribution).toMatchObject({ minor: 250 });

		(get().contributionClear as { onClick: () => void }).onClick();
		expect(group().options.map((option) => option.checked)).toEqual([false, false, false]);
		expect(get().contribution).toMatchObject({ minor: 0 });
	});

	it('reads what is typed into the custom box, ignores what is not an amount, and takes an emptied box as empty', () => {
		const { actor, get } = api(readyToSubmit, { config: SPONSORED });
		const field = () => get().contributionField as { onChange: (text: string) => void };
		(get().contributionGroup as { options: { onChange: () => void }[] }).options[2]?.onChange();
		expect(get().contributionField).toMatchObject({ name: 'contribution', value: '' });

		field().onChange('12.5');
		expect(actor.getSnapshot().context.contribution).toMatchObject({ typedMinor: 1250 });
		expect(get().contributionField).toMatchObject({ value: '12.50' });
		field().onChange('abc');
		expect(actor.getSnapshot().context.contribution).toMatchObject({ typedMinor: 1250 });
		field().onChange(' ');
		expect(actor.getSnapshot().context.contribution).toMatchObject({ typedMinor: null });
		expect(get().contributionField).toMatchObject({ value: '' });
	});

	it('states nothing where the card asks none', () => {
		expect(api(readyToSubmit).get().contribution).toBeNull();
		const monthly = api(
			(send) => {
				readyToSubmit(send);
				send({ type: 'GO_TO_STEP', step: 'amount' } as never);
				send({ type: 'SET_FREQUENCY', frequency: 'monthly' } as never);
				send({ type: 'CONTINUE' } as never);
				send({ type: 'CONTINUE' } as never);
			},
			{ config: SPONSORED }
		);
		expect(monthly.get().contribution).toBeNull();
	});

	it('reads the quote’s own contribution past the press, and none where it left one out', async () => {
		const kept = api(
			(send) => {
				readyToSubmit(send);
				send({ type: 'PICK_CONTRIBUTION', option: 0.1 } as never);
				send({ type: 'SUBMIT' } as never);
			},
			{
				config: SPONSORED,
				ports: {
					quote: async () => ({
						paymentToken: 'pi_1_secret_x',
						feeMinor: 114,
						totalMinor: 2864,
						contributionMinor: 250
					}),
					// held, so the projection is read on the screen past the press.
					confirm: () => new Promise(() => {})
				}
			}
		);
		await settle();
		expect(kept.get().state.step).toBe('working');
		expect(kept.get().contribution).toMatchObject({ minor: 250, refusal: null });

		const dropped = api(
			(send) => {
				readyToSubmit(send);
				send({ type: 'PICK_CONTRIBUTION', option: 0.1 } as never);
				send({ type: 'SUBMIT' } as never);
			},
			{ config: SPONSORED }
		);
		await settle();
		expect(dropped.get().state.step).toBe('confirm');
		expect(dropped.get().contribution).toBeNull();
		expect(dropped.get().confirmButton).toMatchObject({ totalMinor: 2606 });
	});

	describe('on a stock gift', () => {
		/** the review step of a gift of `shares` of AAPL, given to one program. */
		const stockReview = (shares: string, config: FormConfig = SPONSORED) =>
			api(
				(send) => {
					send({ type: 'PICK_METHOD', method: 'stock' } as never);
					send({ type: 'SET_UNIT', unit: { kind: 'stock', ticker: 'AAPL' } } as never);
					send({ type: 'SET_QUANTITY', quantity: shares } as never);
					readyToSubmit(send);
				},
				{
					config: {
						...config,
						paymentMethods: ['card', 'stock'],
						program: { mode: 'pinned', name: 'Clean water' }
					},
					ports: {
						// held, so the projection is read on the review step and while the save is out.
						pledges: {
							id: () => 'pledge_1',
							save: () => new Promise(() => {}),
							told: async () => {}
						}
					}
				}
			);
		type Group = { options: { label: string; onChange: () => void }[] };

		it('offers the rates of its shares, and lists the gift alone until one is picked', () => {
			const { get } = stockReview('50');
			expect(get().contribution).toStrictEqual({
				sponsor: { legalName: 'Better Giving, Inc.', shortName: 'Better Giving' },
				minor: 0,
				shares: { added: null, total: '50 shares' },
				refusal: null
			});
			expect(get().contributionGroup).toMatchObject({
				options: [
					{ label: '10%', checked: false },
					{ label: '12.5%', checked: false },
					{ label: 'Custom amount', checked: false }
				]
			});
			expect(get().state).toMatchObject({
				step: 'give',
				stockSummary: [
					{ label: 'Gift', value: '50 shares of AAPL' },
					{ label: 'Program', value: 'Clean water' }
				]
			});
		});

		it('draws no chip for a rate that comes to no share or repeats an earlier one', () => {
			const labels = (shares: string) =>
				(stockReview(shares).get().contributionGroup as Group).options.map(({ label }) => label);
			// 12.5% of 4 is half a share and 10% of it less; both rates of 10 come to one.
			expect(labels('4')).toEqual(['12.5%', 'Custom amount']);
			expect(labels('10')).toEqual(['10%', 'Custom amount']);
		});

		it('lists the sponsor’s shares and the total once one is picked, and while it is saved', () => {
			const { actor, get } = stockReview('10');
			(get().contributionGroup as Group).options[0]?.onChange();

			const stockSummary = [
				{ label: 'Gift', value: '10 shares of AAPL' },
				{ label: 'Donation for Better Giving', value: '1 share' },
				{ label: 'Program', value: 'Clean water' },
				{ label: 'Total', value: '11 shares' }
			];
			expect(get().contribution).toMatchObject({
				minor: 0,
				shares: { added: '1 share', total: '11 shares' }
			});
			expect(get().state).toMatchObject({ step: 'give', stockSummary });

			actor.send({ type: 'SUBMIT' });
			expect(get().state).toMatchObject({ step: 'working', stockSummary });
			expect(get().contribution).toBeNull();
		});

		it('reads the custom box as typed, in shares', () => {
			const { actor, get } = stockReview('50');
			(get().contributionGroup as Group).options[2]?.onChange();
			const field = () => get().contributionField as { onChange: (text: string) => void };
			expect(get().contributionField).toMatchObject({ value: '' });

			field().onChange('2.');
			expect(get().contributionField).toMatchObject({ value: '2.' });
			field().onChange('2.5');
			expect(get().contributionField).toMatchObject({ value: '2.5' });
			expect(actor.getSnapshot().context.contribution).toMatchObject({ typedMinor: null });
			expect(get().contribution).toMatchObject({ shares: { added: '2.5 shares' } });
		});

		it.each([
			['no sponsor and no contribution', CONFIG],
			['no contribution', { ...CONFIG, sponsor: SPONSORED.sponsor } as FormConfig]
		])('asks none on a form with %s', (_, config) => {
			const { get } = stockReview('50', config);
			expect(get().contribution).toBeNull();
			expect(get().state).toMatchObject({
				stockSummary: [
					{ label: 'Gift', value: '50 shares of AAPL' },
					{ label: 'Program', value: 'Clean water' }
				]
			});
		});
	});
});
