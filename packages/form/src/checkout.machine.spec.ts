import { createActor } from 'xstate';
import { describe, expect, it } from 'vitest';
import {
	amountLimit,
	challengeAwaitsDonor,
	checkoutMachine,
	coinEstimate,
	fundIsOffered,
	oneTimeIsOfferedInstead,
	openFund,
	pledgeIsOffered,
	contributionMinor,
	contributionRates,
	pickedCurrency,
	pickedMethod,
	shownTotalMinor,
	stepIsReachable,
	totalLimit,
	unitsOffered,
	venmoIsOffered,
	DEPOSIT_POLL_MS,
	ESTIMATE_DEBOUNCE_MS,
	MICRODEPOSIT_WINDOW_MS,
	PORT_TIMEOUT_MS
} from './checkout.machine';
import type { CheckoutEvent, CheckoutInput } from './checkout.machine';
import type { CheckoutPorts, ConfirmInput } from './ports';
import { toState } from './connect';
import { methodInCurrency } from './currency';
import type {
	ApprovalStatus,
	DonationStatus,
	FeeRules,
	FormConfig,
	Frequency,
	PaymentMethod,
	Quote,
	QuoteRequest,
	StockPledgeRequest
} from './v1';

// node pool: no browser, no DOM, no Stripe. that is the claim the machine exists to earn —
// the client's money path gets the same treatment as `src/lib/server/ledger/posting.ts` gets on
// the server — and this file is where it is either true or a slogan. everything the flow
// touches arrives through ./ports.ts, so the whole checkout runs on four ordinary functions.

const CONFIG: FormConfig = {
	formId: 'frm_a8x2k9',
	providers: [{ name: 'stripe', publishableKey: 'pk_test_x' }],
	currencies: [
		{
			code: 'USD',
			suggestedAmountsMinor: [2500, 10_000],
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
	paymentMethods: ['card', 'ach', 'apple_pay'],
	feeCoverage: 'optional',
	locale: 'en-US',
	orgLegalName: 'Acme Relief Fund',
	ein: '12-3456789',
	deductibilityStatement: 'No goods or services were provided in exchange for this gift.'
};

/** a form that leaves the cause to the donor, which is the only shape that draws a control. */
const CHOICE_CONFIG: FormConfig = {
	...CONFIG,
	program: {
		mode: 'choice',
		options: [
			{ id: 'prg_water', name: 'Clean water' },
			{ id: 'prg_school', name: 'Schools' }
		]
	}
};

/** and one pinned to a single cause, which the server writes onto the gift from the form record. */
const PINNED_CONFIG: FormConfig = { ...CONFIG, program: { mode: 'pinned', name: 'Clean water' } };

/** a fixed start of time, so a deadline in a case reads as arithmetic rather than as `now`. */
const EPOCH = 1_700_000_000_000;

/**
 * a clock the test moves by hand, standing in for both the timer and `now()`.
 *
 * the microdeposit window is ten days. a test that waited for it would not be a test, and a
 * machine that reached for the ambient `setTimeout` would leave a ten-day timer pending in
 * every run that touched the state. Both problems are the same problem — the clock is an
 * input — and XState takes one on `createActor`, which is why this is eight lines rather than
 * a fake-timer library.
 */
function manualClock() {
	const timers = new Map<number, { readonly fn: () => void; readonly at: number }>();
	let seq = 0;
	let time = EPOCH;
	return {
		now: () => time,
		setTimeout(fn: () => void, ms: number): number {
			const id = ++seq;
			timers.set(id, { fn, at: time + ms });
			return id;
		},
		clearTimeout(id: number): void {
			timers.delete(id);
		},
		/** moves time forward and fires everything now due, including zero-delay transitions. */
		advance(ms: number): void {
			time += ms;
			for (const [id, timer] of [...timers]) {
				if (timer.at <= time) {
					timers.delete(id);
					timer.fn();
				}
			}
		}
	};
}

/** what each port was asked to do, so a spec can assert it was asked exactly once. */
type Calls = {
	quote: QuoteRequest[];
	pledge: (QuoteRequest | StockPledgeRequest)[];
	told: { formId: string; pledgeId: string }[];
	confirm: ConfirmInput[];
	resume: string[];
	status: string[];
	approval: string[];
	employer: { formId: string; giftToken: string; employer: string }[];
	estimate: { formId: string; coin: string; amount: string }[];
};

const QUOTE: Quote = { paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 };

type HarnessOptions = {
	readonly config?: FormConfig;
	/** the rail the first step's drawer picks on the way to the details step; card where unsaid. */
	readonly method?: PaymentMethod;
	/**
	 * `CheckoutInput.railFromPick`: the embedded element's flow where unsaid, `false` for a flow whose
	 * payment box reports the rail.
	 */
	readonly railFromPick?: boolean;
	readonly resume?: { readonly paymentToken: string };
	readonly opening?: CheckoutInput['opening'];
	readonly pageProgramId?: string;
	readonly quote?: (request: QuoteRequest) => Promise<Quote>;
	readonly confirm?: (input: ConfirmInput) => Promise<import('./ports').ConfirmOutcome>;
	readonly resumeWith?: () => Promise<import('./ports').ConfirmOutcome>;
	readonly status?: () => Promise<DonationStatus>;
	/** what an approval read answers; unsaid, the ports are built without one. */
	readonly approval?: () => Promise<ApprovalStatus>;
	/** what the employer write answers, handed its signal; `null` builds the ports without one. */
	readonly employer?: ((signal: AbortSignal) => Promise<void>) | null;
	/** what a pledge's save answers; the pledge ports are on every harness. */
	readonly pledge?: (request: QuoteRequest | StockPledgeRequest) => Promise<Quote>;
	/** what the told press answers. */
	readonly told?: () => Promise<void>;
	/** what a coin amount is priced at, handed the request; `null` builds the ports without one. */
	readonly estimate?:
		| ((input: { coin: string; amount: string }, signal: AbortSignal) => Promise<number | null>)
		| null;
};

/**
 * a started machine, the ports' call log, and the clock — the three things every case needs.
 *
 * The ports are plain functions rather than mocks: recording an argument and resolving a value
 * is all any of them does, and a mocking library here would only add a way to assert on the
 * stand-in instead of on the machine.
 */
function harness(options: HarnessOptions = {}) {
	const calls: Calls = {
		quote: [],
		pledge: [],
		told: [],
		confirm: [],
		resume: [],
		status: [],
		approval: [],
		employer: [],
		estimate: []
	};
	let pledgeIds = 0;
	const clock = manualClock();

	const ports: CheckoutPorts = {
		quote: (request) => {
			calls.quote.push(request);
			return options.quote?.(request) ?? Promise.resolve(QUOTE);
		},
		confirm: (input) => {
			calls.confirm.push(input);
			return options.confirm?.(input) ?? Promise.resolve({ kind: 'succeeded' as const });
		},
		resume: ({ paymentToken }) => {
			calls.resume.push(paymentToken);
			return options.resumeWith?.() ?? Promise.resolve({ kind: 'succeeded' as const });
		},
		status: ({ paymentToken }) => {
			calls.status.push(paymentToken);
			return options.status?.() ?? Promise.resolve({ state: 'waiting' as const });
		},
		...(options.approval === undefined
			? {}
			: {
					approval: ({ paymentToken }: { paymentToken: string }) => {
						calls.approval.push(paymentToken);
						return options.approval?.() ?? Promise.resolve({ state: 'approved' as const });
					}
				}),
		now: clock.now,
		pledges: {
			id: () => `pledge-${++pledgeIds}`,
			save: (request) => {
				calls.pledge.push(request);
				return options.pledge?.(request) ?? Promise.reject(new Error('no pledge answer'));
			},
			told: (input) => {
				calls.told.push(input);
				return options.told?.() ?? Promise.resolve();
			}
		},
		...(options.employer === null
			? {}
			: {
					employer: (input, signal) => {
						calls.employer.push(input);
						return options.employer?.(signal) ?? Promise.resolve();
					}
				}),
		...(options.estimate === null
			? {}
			: {
					estimate: (input, signal) => {
						calls.estimate.push(input);
						return options.estimate?.(input, signal) ?? Promise.resolve(null);
					}
				})
	};

	const actor = createActor(checkoutMachine, {
		clock,
		input: {
			config: options.config ?? CONFIG,
			ports,
			railFromPick: options.railFromPick ?? true,
			...(options.resume ? { resume: options.resume } : {}),
			...(options.opening ? { opening: options.opening } : {}),
			...(options.pageProgramId ? { pageProgramId: options.pageProgramId } : {})
		}
	});
	actor.start();
	return { actor, calls, clock };
}

/** lets every settled promise in the flow deliver before the next assertion. */
function settle(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

/** a port that accepts the call and never comes back, which is what a dropped response is. */
function neverAnswers(): Promise<never> {
	return new Promise(() => {});
}

/** drives a fresh machine to the details step with a $25 one-time gift already decided. */
function atDetails(options: HarnessOptions = {}) {
	const h = harness(options);
	h.actor.send({ type: 'SET_AMOUNT', amountMinor: 2500 });
	h.actor.send({ type: 'SET_FREQUENCY', frequency: 'one_time' });
	if (options.method !== undefined) h.actor.send({ type: 'PICK_METHOD', method: options.method });
	h.actor.send({ type: 'CONTINUE' });
	return h;
}

/**
 * the donor on the review step with a rail chosen and a challenge token already minted, which is
 * the ordinary press: the widget or the solve answers while the details step is being filled in.
 */
function readyToSubmit(options: HarnessOptions = {}) {
	const h = reviewed(options);
	h.actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_ready' });
	return h;
}

/** the same donor before the challenge has answered. */
function reviewed(options: HarnessOptions = {}) {
	const h = atDetails(options);
	h.actor.send({
		type: 'SET_CONTACT',
		email: 'donor@example.org',
		firstName: 'Ada',
		lastName: 'Lovelace'
	});
	h.actor.send({ type: 'CONTINUE' });
	return h;
}

describe('the amount step', () => {
	it('opens on the amount step holding no decided value at all', () => {
		// `fv` is optional on this step and required after it, so a machine that opened with a
		// fabricated default — $25, one-time — would make that distinction unobservable and
		// would pre-decide a gift on the donor's behalf.
		const { actor } = harness();
		expect(actor.getSnapshot().value).toBe('amount');
		expect(actor.getSnapshot().context.fv).toBeNull();
	});

	it('opens with a cadence already chosen', () => {
		// a card that opened on an empty track asked the donor to answer a question that has an
		// obvious answer, and refused every press until they did. one-time is the answer wherever a
		// form offers it, and the first cadence it does offer where it does not — which is one
		// expression, because `FREQUENCIES` (./v1.ts) puts one-time first and the card draws the
		// cadences in that same order.
		expect(harness().actor.getSnapshot().context.draft.frequency).toBe('one_time');

		const monthlyOnward = harness({
			config: { ...CONFIG, frequencies: ['monthly', 'yearly'] }
		});
		expect(monthlyOnward.actor.getSnapshot().context.draft.frequency).toBe('monthly');
	});

	it('opens with the lowest suggestion as the amount, and none where nothing is suggested', () => {
		const { actor } = harness();
		expect(actor.getSnapshot().context.draft.amountMinor).toBe(
			Math.min(...CONFIG.currencies[0].suggestedAmountsMinor)
		);

		const bare = harness({
			config: { ...CONFIG, currencies: [{ ...CONFIG.currencies[0], suggestedAmountsMinor: [] }] }
		});
		expect(bare.actor.getSnapshot().context.draft.amountMinor).toBeUndefined();
	});

	it('ignores Continue until the donor has actually decided an amount', () => {
		// the guard is the transition, not a message. The screen already shows which choice is
		// empty; a sentence under a radio group the donor is looking at teaches nobody anything.
		// the seed is cleared first: the card opens holding the lowest suggestion, and this is the
		// donor who took it back.
		const { actor } = harness();
		actor.send({ type: 'CLEAR_AMOUNT' });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('amount');

		actor.send({ type: 'SET_AMOUNT', amountMinor: 2500 });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('details');
	});

	it('refuses to continue on an amount outside the bounds the org published', () => {
		// a client-side hint that saves a round trip, never a control: `/api/v1` re-checks both
		// bounds against the form record regardless, because a posted amount is never trusted.
		const { actor } = harness();
		actor.send({ type: 'SET_AMOUNT', amountMinor: 100 });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'one_time' });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('amount');
	});

	it('refuses cents on a gift from a fund, which grants whole dollars, and not on a card', () => {
		const { actor } = harness({ config: { ...CONFIG, paymentMethods: ['card', 'daf'] } });
		actor.send({ type: 'PICK_METHOD', method: 'daf' });
		actor.send({ type: 'SET_AMOUNT', amountMinor: 2550 });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('amount');

		actor.send({ type: 'PICK_METHOD', method: 'card' });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('details');

		// back on the step with the amount kept, the fund's rail is held to it again.
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		actor.send({ type: 'PICK_METHOD', method: 'daf' });
		actor.send({ type: 'GO_TO_STEP', step: 'details' });
		expect(actor.getSnapshot().value).toBe('amount');

		actor.send({ type: 'SET_AMOUNT', amountMinor: 2500 });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('details');
	});

	it('refuses cents where a fund is the form’s first method and the donor picked none', () => {
		const { actor } = harness({ config: { ...CONFIG, paymentMethods: ['daf', 'card'] } });
		actor.send({ type: 'SET_AMOUNT', amountMinor: 2550 });
		actor.send({ type: 'CONTINUE' });

		expect(actor.getSnapshot().value).toBe('amount');
	});

	it('takes the amount back out of the draft when the donor withdraws it', () => {
		// a donor who deletes what they typed has un-decided the amount, and the draft is where
		// that has to land: an amount left in it is a gift the next press would carry into the
		// step that mints an intent.
		const { actor } = harness();
		actor.send({ type: 'SET_AMOUNT', amountMinor: 2500 });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'one_time' });
		actor.send({ type: 'CLEAR_AMOUNT' });
		expect(actor.getSnapshot().context.draft.amountMinor).toBeUndefined();

		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('amount');
	});

	it('answers a withdrawal on this step and on no other', () => {
		// past Continue the gift is committed and a quote may already be minted against it, so a
		// draft edited from behind that step would state an amount no figure on the card is for.
		// the event is dropped there the way any event a state does not handle is.
		const { actor } = atDetails();
		actor.send({ type: 'CLEAR_AMOUNT' });
		expect(actor.getSnapshot().context.draft.amountMinor).toBe(2500);
		expect(actor.getSnapshot().context.fv).toEqual({
			amountMinor: 2500,
			frequency: 'one_time',
			programId: null
		});
	});

	it('carries the decided value into the details step rather than leaving it behind', () => {
		// the design's one structural claim: a step is a variant that carries the value with it,
		// so an unreachable step cannot hold stale data. `fv` is non-null from here on.
		const { actor } = atDetails();
		expect(actor.getSnapshot().context.fv).toEqual({
			amountMinor: 2500,
			frequency: 'one_time',
			programId: null
		});
	});

	it('keeps the note the donor wrote on the step before it', () => {
		// the note belongs on the amount step, which every donor passes through, rather than on a
		// later one they may reach with the gift already decided.
		const { actor } = harness();
		actor.send({ type: 'SET_AMOUNT', amountMinor: 2500 });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'one_time' });
		actor.send({ type: 'SET_NOTE', note: 'for the gala' });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().context.fv?.note).toBe('for the gala');
	});

	it('holds a donor who opened the note to writing one', () => {
		// asking for the note is a decision the machine holds, so Continue is refused for a blank
		// one exactly as it is for a missing amount — and closing it again is the other way out.
		const { actor } = harness();
		actor.send({ type: 'SET_AMOUNT', amountMinor: 2500 });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'one_time' });
		actor.send({ type: 'TOGGLE_NOTE' });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('amount');

		actor.send({ type: 'TOGGLE_NOTE' });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('details');
	});

	it('drops what was typed when the note is closed again', () => {
		// closing the note is the donor saying there is none, and a draft that kept the text would
		// carry it to the endpoint on a gift whose card no longer shows it.
		const { actor } = harness();
		actor.send({ type: 'TOGGLE_NOTE' });
		actor.send({ type: 'SET_NOTE', note: 'for the gala' });
		actor.send({ type: 'TOGGLE_NOTE' });
		expect(actor.getSnapshot().context.draft.note).toBeUndefined();
	});

	it('takes both ticks back when the note is closed, and reopens it private', () => {
		const { actor } = harness();
		actor.send({ type: 'TOGGLE_NOTE' });
		actor.send({ type: 'TOGGLE_NOTE_PUBLIC' });
		actor.send({ type: 'TOGGLE_NOTE_ANONYMOUS' });
		expect(actor.getSnapshot().context.draft.noteShown).toBe('anonymous');
		actor.send({ type: 'TOGGLE_NOTE' });
		expect(actor.getSnapshot().context.draft.noteShown).toBeUndefined();

		actor.send({ type: 'TOGGLE_NOTE' });
		expect(actor.getSnapshot().context.draft.noteShown).toBeUndefined();
	});

	it('takes Anonymous back with the consent to show the note', () => {
		const { actor } = harness();
		actor.send({ type: 'TOGGLE_NOTE' });
		actor.send({ type: 'TOGGLE_NOTE_PUBLIC' });
		actor.send({ type: 'TOGGLE_NOTE_ANONYMOUS' });
		actor.send({ type: 'TOGGLE_NOTE_PUBLIC' });
		expect(actor.getSnapshot().context.draft.noteShown).toBeUndefined();

		actor.send({ type: 'TOGGLE_NOTE_PUBLIC' });
		expect(actor.getSnapshot().context.draft.noteShown).toBe('named');
	});

	it('shows nothing for a note nobody opened, and signs nothing private', () => {
		const { actor } = harness();
		actor.send({ type: 'TOGGLE_NOTE_PUBLIC' });
		actor.send({ type: 'TOGGLE_NOTE_ANONYMOUS' });
		expect(actor.getSnapshot().context.draft.noteShown).toBeUndefined();

		actor.send({ type: 'TOGGLE_NOTE' });
		actor.send({ type: 'TOGGLE_NOTE_ANONYMOUS' });
		expect(actor.getSnapshot().context.draft.noteShown).toBeUndefined();
	});

	it('carries the cause the donor chose onto the decided gift', () => {
		const { actor } = harness({ config: CHOICE_CONFIG });
		actor.send({ type: 'SET_AMOUNT', amountMinor: 2500 });
		actor.send({ type: 'SET_PROGRAM', programId: 'prg_water' });

		expect(actor.getSnapshot().context.draft.programId).toBe('prg_water');

		actor.send({ type: 'CONTINUE' });

		expect(actor.getSnapshot().context.fv?.programId).toBe('prg_water');
	});

	it('reads a donor taking their choice back as a gift where it is needed most', () => {
		// the first option is an answer rather than a blank, so putting the select back on it is a
		// decision the flow holds — and one no press is ever refused for.
		const { actor } = harness({ config: CHOICE_CONFIG });
		actor.send({ type: 'SET_AMOUNT', amountMinor: 2500 });
		actor.send({ type: 'SET_PROGRAM', programId: 'prg_water' });
		actor.send({ type: 'SET_PROGRAM', programId: null });

		expect(actor.getSnapshot().context.draft.programId).toBeUndefined();

		actor.send({ type: 'CONTINUE' });

		expect(actor.getSnapshot().context.fv?.programId).toBeNull();
	});

	it('opens the tribute on a kind the control is already showing', () => {
		// the select is a two-member choice with no unset reading, so the draft is seeded with what
		// the control draws. a draft holding nothing under a select reading `In honor of` is the
		// screen and the flow saying different things about one gift.
		const { actor } = harness();
		actor.send({ type: 'TOGGLE_TRIBUTE' });
		expect(actor.getSnapshot().context.draft.tribute).toEqual({
			kind: 'honor',
			honoree: '',
			notifyName: '',
			notifyEmail: '',
			notifyMessage: ''
		});
	});

	it('holds a donor who opened the tribute to naming somebody', () => {
		// the same shape the note's refusal has: opening it is a decision the machine holds, and
		// closing it again is the other way out.
		const { actor } = harness();
		actor.send({ type: 'SET_AMOUNT', amountMinor: 2500 });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'one_time' });
		actor.send({ type: 'TOGGLE_TRIBUTE' });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('amount');

		actor.send({ type: 'SET_TRIBUTE', honoree: 'Margaret Chen' });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('details');
		expect(actor.getSnapshot().context.fv?.tribute).toEqual({
			kind: 'honor',
			honoree: 'Margaret Chen',
			notify: null
		});
	});

	it('merges a notify message while open, refuses over 250 characters, and drops it on close', () => {
		const { actor } = harness();
		actor.send({ type: 'SET_AMOUNT', amountMinor: 2500 });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'one_time' });
		actor.send({ type: 'SET_TRIBUTE', notifyMessage: 'Ignored while closed' });
		expect(actor.getSnapshot().context.draft.tribute).toBeUndefined();

		actor.send({ type: 'TOGGLE_TRIBUTE' });
		actor.send({
			type: 'SET_TRIBUTE',
			honoree: 'Margaret Chen',
			notifyName: 'James Okonkwo',
			notifyEmail: 'james@example.org',
			notifyMessage: 'a'.repeat(251)
		});
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('amount');

		actor.send({ type: 'SET_TRIBUTE', notifyMessage: '  Line 1\r\nLine 2  ' });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('details');
		expect(actor.getSnapshot().context.fv?.tribute).toEqual({
			kind: 'honor',
			honoree: 'Margaret Chen',
			notify: {
				name: 'James Okonkwo',
				email: 'james@example.org',
				message: 'Line 1\nLine 2'
			}
		});

		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		actor.send({ type: 'TOGGLE_TRIBUTE' });
		expect(actor.getSnapshot().context.draft.tribute).toBeUndefined();
	});

	it('drops what was typed when the tribute is closed again', () => {
		// closing it is the donor saying this gift carries none, and a draft that kept the name
		// would put a `tributeKind` on a gift whose card no longer shows one.
		const { actor } = harness();
		actor.send({ type: 'TOGGLE_TRIBUTE' });
		actor.send({ type: 'SET_TRIBUTE', kind: 'memory', honoree: 'Margaret Chen' });
		actor.send({ type: 'TOGGLE_TRIBUTE' });
		expect(actor.getSnapshot().context.draft.tribute).toBeUndefined();
	});

	it('ignores a tribute box typed into while the disclosure is closed', () => {
		// there is nothing to merge a box into, and fabricating a tribute out of one is a gift
		// dedicated by a stray event rather than by the donor.
		const { actor } = harness();
		actor.send({ type: 'SET_TRIBUTE', honoree: 'Margaret Chen' });
		expect(actor.getSnapshot().context.draft.tribute).toBeUndefined();
	});
});

describe('the rail the step opens on', () => {
	const COIN = { coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'btc', memoRequired: false };
	const opened = (
		paymentMethods: FormConfig['paymentMethods'],
		opening?: { readonly monthly: boolean }
	) =>
		harness({
			config: {
				...CONFIG,
				frequencies: ['one_time', 'monthly'],
				paymentMethods,
				coins: [COIN]
			},
			...(opening === undefined ? {} : { opening })
		}).actor;

	it('is the first the form lists, card or not', () => {
		expect(pickedMethod(opened(['paypal', 'card']).getSnapshot().context)).toBe('paypal');
	});

	it('passes a wallet over, since only some devices can pay with one', () => {
		expect(pickedMethod(opened(['apple_pay', 'ach', 'card']).getSnapshot().context)).toBe('ach');
	});

	it('moves to the first that repeats when the donor asks for a cadence it does not take', () => {
		const actor = opened(['venmo', 'daf', 'paypal', 'card']);
		expect(pickedMethod(actor.getSnapshot().context)).toBe('venmo');

		actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
		expect(actor.getSnapshot().context.draft.frequency).toBe('monthly');
		expect(pickedMethod(actor.getSnapshot().context)).toBe('paypal');

		actor.send({ type: 'SET_FREQUENCY', frequency: 'one_time' });
		expect(pickedMethod(actor.getSnapshot().context)).toBe('venmo');
	});

	it('counts in the coin where crypto is listed first', () => {
		const actor = opened(['crypto', 'card']);
		expect(pickedMethod(actor.getSnapshot().context)).toBe('crypto');
		expect(actor.getSnapshot().context.draft).toMatchObject({
			unit: { kind: 'coin', coin: 'btc' },
			frequency: 'one_time'
		});
	});

	it('asks for shares where stock is listed first', () => {
		const { context } = opened(['stock', 'card']).getSnapshot();
		expect(pickedMethod(context)).toBe('stock');
		expect(context.draft.unit).toEqual({ kind: 'stock', ticker: '' });
	});

	it.each(['crypto', 'stock'] as const)(
		'drops %s for a monthly gift where the step only opened on it, and keeps it where the donor picked it',
		(rail) => {
			const resting = opened([rail, 'card']);
			resting.send({ type: 'SET_QUANTITY', quantity: '2' });
			resting.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
			const { context } = resting.getSnapshot();
			expect(context.draft).toMatchObject({ frequency: 'monthly', amountMinor: 2500 });
			expect(context.draft.unit).toBeUndefined();
			expect(context.draft.quantity).toBeUndefined();
			expect(pickedMethod(context)).toBe('card');

			const picked = opened([rail, 'card']);
			picked.send({ type: 'PICK_METHOD', method: rail });
			picked.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
			expect(picked.getSnapshot().context.draft.frequency).toBe('one_time');
			expect(pickedMethod(picked.getSnapshot().context)).toBe(rail);
		}
	);

	it('is one that repeats where the page opens on monthly over a coin listed first', () => {
		const { context } = opened(['crypto', 'card'], { monthly: true }).getSnapshot();
		expect(context.draft.frequency).toBe('monthly');
		expect(context.draft.unit).toBeUndefined();
		expect(pickedMethod(context)).toBe('card');
	});
});

describe('a method taken less often than the form', () => {
	const COIN = { coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'btc', memoRequired: false };
	const opened = (
		paymentMethods: FormConfig['paymentMethods'],
		methodFrequencies: NonNullable<FormConfig['methodFrequencies']>
	) =>
		harness({
			config: {
				...CONFIG,
				frequencies: ['one_time', 'monthly'],
				paymentMethods,
				methodFrequencies,
				coins: [COIN]
			}
		}).actor;
	const stands = (actor: ReturnType<typeof opened>) => {
		const { context } = actor.getSnapshot();
		return [pickedMethod(context), context.draft.frequency];
	};

	it('is passed over at a cadence it is not taken at, while the donor has picked none', () => {
		const actor = opened(['card', 'paypal'], { card: ['one_time'] });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'one_time' });
		expect(stands(actor)).toEqual(['card', 'one_time']);

		actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
		expect(stands(actor)).toEqual(['paypal', 'monthly']);
	});

	it('moves the gift to a cadence it takes once picked, holds it there, and gives the cadence back', () => {
		const actor = opened(['paypal', 'card'], { card: ['one_time'] });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });

		actor.send({ type: 'PICK_METHOD', method: 'card' });
		expect(stands(actor)).toEqual(['card', 'one_time']);
		actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
		expect(stands(actor)).toEqual(['card', 'one_time']);

		actor.send({ type: 'PICK_METHOD', method: 'paypal' });
		expect(stands(actor)).toEqual(['paypal', 'monthly']);
	});

	it('moves a one-time gift to monthly where that is all it is taken at', () => {
		const actor = opened(['card', 'paypal'], { paypal: ['monthly'] });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'one_time' });
		actor.send({ type: 'PICK_METHOD', method: 'paypal' });
		expect(stands(actor)).toEqual(['paypal', 'monthly']);
	});

	it('stands on crypto for a one-time gift where no other method takes one, and on card for a monthly one', () => {
		const actor = opened(['card', 'crypto'], { card: ['monthly'] });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
		expect(stands(actor)).toEqual(['card', 'monthly']);

		actor.send({ type: 'SET_FREQUENCY', frequency: 'one_time' });
		expect(stands(actor)).toEqual(['crypto', 'one_time']);
		expect(actor.getSnapshot().context.draft.unit).toEqual({ kind: 'coin', coin: 'btc' });
	});
});

describe('a flow the page opens preset', () => {
	it('opens on monthly when told to and the form offers monthly', () => {
		const { actor } = harness({ opening: { monthly: true } });
		expect(actor.getSnapshot().value).toBe('amount');
		expect(actor.getSnapshot().context.draft.frequency).toBe('monthly');
	});

	it('opens on one-time when told monthly and the form offers only one-time', () => {
		// a cadence the deployment cannot charge is never offered, so the flag is dropped rather
		// than seeding a frequency the card draws no chip for.
		const { actor } = harness({
			config: { ...CONFIG, frequencies: ['one_time'] },
			opening: { monthly: true }
		});
		expect(actor.getSnapshot().context.draft.frequency).toBe('one_time');
	});

	it('lets the donor switch back to one-time', () => {
		// a preset is where the card starts, never a decision the donor is held to.
		const { actor } = harness({ opening: { monthly: true } });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'one_time' });
		actor.send({ type: 'CONTINUE' });

		expect(actor.getSnapshot().value).toBe('details');
		expect(actor.getSnapshot().context.fv).toEqual({
			amountMinor: 2500,
			frequency: 'one_time',
			programId: null
		});
	});

	it('lands a declined return on the cadence the page opens on', async () => {
		// a resumed page load remembers neither the donor's choice nor the page's, so the page's
		// opening is where the card starts again. the resume still reads the token it carried.
		const { actor, calls } = harness({
			resume: { paymentToken: 'pi_3ds_secret_x' },
			resumeWith: async () => ({ kind: 'declined', message: 'Your bank declined the payment.' }),
			opening: { monthly: true }
		});
		await settle();
		actor.send({ type: 'RETRY' });

		expect(calls.resume).toEqual(['pi_3ds_secret_x']);
		const { draft } = actor.getSnapshot().context;
		expect(draft.frequency).toBe('monthly');
	});

	it('asks for a monthly quote when the donor takes the monthly it opened on', async () => {
		const { actor, calls } = harness({ opening: { monthly: true } });
		actor.send({ type: 'CONTINUE' });
		actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_ready' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote).toHaveLength(1);
		expect(calls.quote[0]).toMatchObject({ amountMinor: 2500, frequency: 'monthly' });
	});

	it('opens on a valid amount and frequency alias when the page provides them', () => {
		const { actor } = harness({
			config: { ...CONFIG, frequencies: ['one_time', 'monthly', 'yearly'] },
			opening: { amount: '37.50', frequency: 'annual' }
		});
		expect(actor.getSnapshot().value).toBe('amount');
		expect(actor.getSnapshot().context.draft.amountMinor).toBe(3750);
		expect(actor.getSnapshot().context.draft.frequency).toBe('yearly');
	});

	it('prefers explicit opening frequency over open-monthly and falls back when invalid or unoffered', () => {
		const explicit = harness({ opening: { monthly: true, frequency: 'once' } });
		expect(explicit.actor.getSnapshot().context.draft.frequency).toBe('one_time');

		const invalid = harness({ opening: { monthly: true, frequency: 'weekly' } });
		expect(invalid.actor.getSnapshot().context.draft.frequency).toBe('monthly');

		const unoffered = harness({
			config: { ...CONFIG, frequencies: ['one_time', 'monthly'] },
			opening: { monthly: true, frequency: 'annual' }
		});
		expect(unoffered.actor.getSnapshot().context.draft.frequency).toBe('monthly');
	});

	it('silently ignores invalid opening amounts and frequencies and opens on defaults', () => {
		for (const bad of ['12.345', 'bogus']) {
			const { actor } = harness({ opening: { amount: bad, frequency: 'quarterly' } });
			expect(actor.getSnapshot().value).toBe('amount');
			expect(actor.getSnapshot().context.failure).toBeNull();
			expect(actor.getSnapshot().context.draft.amountMinor).toBe(2500);
			expect(actor.getSnapshot().context.draft.frequency).toBe('one_time');
		}
	});

	it('lets the donor change a prefilled amount and frequency before continuing', async () => {
		const { actor, calls } = harness({
			config: { ...CONFIG, frequencies: ['one_time', 'monthly', 'yearly'] },
			opening: { amount: '37.50', frequency: 'annual' }
		});
		actor.send({ type: 'SET_AMOUNT', amountMinor: 10_000 });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
		actor.send({ type: 'CONTINUE' });
		actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_ready' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote).toHaveLength(1);
		expect(calls.quote[0]).toMatchObject({ amountMinor: 10_000, frequency: 'monthly' });
	});
});

describe('the details step', () => {
	it('refuses to continue until every field the receipt needs is filled in', () => {
		// the receipt is the thing the donor keeps, and it needs somewhere to go. a press that
		// could not produce one is a transition that does not happen rather than a donor carried
		// on to the screen that spends the money with nowhere to send what it buys.
		const { actor } = atDetails();
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('details');

		actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('give');
	});

	it('asks nothing about the rail here, which the first step already picked', () => {
		const { actor } = atDetails();
		actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		actor.send({ type: 'CONTINUE' });

		expect(actor.getSnapshot().value).toBe('give');
		expect(actor.getSnapshot().context.payerDraft.method).toBe('card');
	});

	it('keeps what was typed when the donor goes back for the amount and returns', () => {
		// walking the pair of steps is not an edit to anything the donor entered. `beginAttempt`
		// runs on entry to both and is idempotent for exactly this.
		const { actor } = atDetails();
		actor.send({ type: 'SET_CONTACT', email: 'donor@example.org' });
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		expect(actor.getSnapshot().value).toBe('amount');

		actor.send({ type: 'CONTINUE' });

		expect(actor.getSnapshot().value).toBe('details');
		expect(actor.getSnapshot().context.payerDraft.email).toBe('donor@example.org');
	});

	it('requires a valid postal address on details when askDonorAddress is true, and clears state when country changes', () => {
		const { actor } = atDetails({ config: { ...CONFIG, askDonorAddress: true } });
		actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('details');

		actor.send({
			type: 'SET_CONTACT',
			country: 'United States',
			street: '123 Main St',
			city: 'Austin',
			state: 'TX',
			postalCode: '78701'
		});
		actor.send({ type: 'SET_CONTACT', country: 'Canada' });
		expect(actor.getSnapshot().context.payerDraft.state).toBe('');

		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('give');
	});

	it('preserves state on canonical country normalization and clears it on country change or unmatched text', () => {
		const { actor } = atDetails({ config: { ...CONFIG, askDonorAddress: true } });
		actor.send({
			type: 'SET_CONTACT',
			country: 'united states',
			state: 'TX'
		});
		actor.send({ type: 'SET_CONTACT', country: 'United States' });
		expect(actor.getSnapshot().context.payerDraft.state).toBe('TX');

		actor.send({ type: 'SET_CONTACT', country: 'United States ' });
		expect(actor.getSnapshot().context.payerDraft.state).toBe('TX');

		actor.send({ type: 'SET_CONTACT', country: 'Canada' });
		expect(actor.getSnapshot().context.payerDraft.state).toBe('');

		actor.send({ type: 'SET_CONTACT', country: 'United States', state: 'TX' });
		actor.send({ type: 'SET_CONTACT', country: 'Narnia' });
		expect(actor.getSnapshot().context.payerDraft.state).toBe('');
	});

	it('attaches trimmed donorAddress on card quote and stock pledge when askDonorAddress is true, and omits it when off', async () => {
		const off = atDetails();
		off.actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		off.actor.send({ type: 'CONTINUE' });
		off.actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_off' });
		off.actor.send({ type: 'SUBMIT' });
		await settle();
		expect(off.calls.quote[0]).not.toHaveProperty('donorAddress');

		const us = atDetails({ config: { ...CONFIG, askDonorAddress: true } });
		us.actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace',
			country: 'united states',
			street: ' 123 Main St ',
			city: ' Austin ',
			state: 'TX',
			postalCode: ' 78701 '
		});
		us.actor.send({ type: 'CONTINUE' });
		us.actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_us' });
		us.actor.send({ type: 'SUBMIT' });
		await settle();
		expect(us.calls.quote[0]?.donorAddress).toEqual({
			street: '123 Main St',
			city: 'Austin',
			state: 'TX',
			postalCode: '78701',
			country: 'United States'
		});

		const stock = atDetails({
			config: { ...CONFIG, paymentMethods: ['card', 'stock'], askDonorAddress: true },
			railFromPick: false,
			pledge: async () => ({
				paymentToken: 'pledge-1',
				feeMinor: 0,
				totalMinor: 0,
				pledge: {
					id: 'pledge-1',
					method: 'stock',
					reference: 'ACME-AAPL-1',
					receiptTo: 'donor@example.org',
					ticker: 'AAPL',
					shares: '10',
					deliverTo: 'Broker',
					dtcNumber: '0000',
					accountNumber: '1234',
					accountName: 'Acme'
				}
			})
		});
		stock.actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace',
			country: 'Canada',
			street: '100 Queen St W',
			city: 'Toronto',
			state: ' ',
			postalCode: 'M5H 2N2'
		});
		stock.actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_stock' });
		stock.actor.send({ type: 'PLEDGE_STOCK', ticker: 'AAPL', shares: '10' });
		await settle();
		expect(stock.calls.pledge[0]?.donorAddress).toEqual({
			street: '100 Queen St W',
			city: 'Toronto',
			postalCode: 'M5H 2N2',
			country: 'Canada'
		});
	});
});

describe('the review step', () => {
	it('states an estimated fee on card where the first step picked nothing', () => {
		// the fee line is a stated amount rather than an abstract toggle, so a number has to exist
		// before the intent does. $25.00 at card's 2.9% + 30c grosses up to $26.06, and card,
		// listed first here, is what the first step rests on (`pickedMethod`).
		const { actor } = atDetails();
		expect(actor.getSnapshot().context.estimate).toEqual({ feeMinor: 106, totalMinor: 2606 });
	});

	it('prices the default against the rails the form offers, never card by assumption', () => {
		// ach is priced apart from card, so a form that starts on it shows which rail the default was
		// read off, and quoting it at card's price would state the wrong figure.
		const { actor } = atDetails({ config: { ...CONFIG, paymentMethods: ['ach'] } });

		expect(actor.getSnapshot().context.estimate).toEqual({ feeMinor: 21, totalMinor: 2521 });
	});

	it('estimates on the rail the first step picked, because Stripe’s price is per rail', () => {
		// the whole reason `feeRules` is keyed by method. A bank debit at 0.8% and no flat
		// charge is a different number, and a fee line that did not move on a rail change would
		// be stating the wrong one.
		const { actor } = atDetails({ method: 'ach' });
		expect(actor.getSnapshot().context.estimate).toEqual({ feeMinor: 21, totalMinor: 2521 });
	});

	describe('where the payment box is the picker', () => {
		const boxed = { railFromPick: false };

		it('stands the review step on no rail until the box reports one', () => {
			const { actor, calls } = readyToSubmit(boxed);
			expect(actor.getSnapshot().context.payerDraft.method).toBeUndefined();

			actor.send({ type: 'SUBMIT' });

			expect(actor.getSnapshot().value).toBe('give');
			expect(calls.quote).toHaveLength(0);
		});

		it('re-estimates when the box reports another rail', () => {
			const { actor } = readyToSubmit(boxed);
			actor.send({ type: 'SET_METHOD', method: 'ach' });
			expect(actor.getSnapshot().context.estimate).toEqual({ feeMinor: 21, totalMinor: 2521 });
		});

		it('drops the rail when the box reports no selection, and prices the row as it found it', () => {
			const { actor } = readyToSubmit(boxed);
			actor.send({ type: 'SET_METHOD', method: 'ach' });

			actor.send({ type: 'SET_METHOD', method: null });

			expect(actor.getSnapshot().context.estimate).toEqual({ feeMinor: 106, totalMinor: 2606 });
			expect(actor.getSnapshot().context.payerDraft.method).toBeUndefined();
		});
	});

	it('lets the donor decline the fee, and change their mind again', () => {
		// the decision is the donor's both ways round: the estimate goes when they decline and
		// comes back when they do not, off the same event, so the total the receipt states
		// follows the control rather than the last press that happened to be handled.
		const { actor } = readyToSubmit();

		actor.send({ type: 'TOGGLE_FEE_COVERAGE' });
		expect(actor.getSnapshot().context.estimate).toBeNull();

		actor.send({ type: 'TOGGLE_FEE_COVERAGE' });
		expect(actor.getSnapshot().context.estimate).toEqual({ feeMinor: 106, totalMinor: 2606 });
	});

	it('answers no fee decision from the step before it', () => {
		// the control is inside the receipt and the receipt is here, so an event sent from the
		// details step is one the flow drops rather than a fee changed on a screen not showing one.
		const { actor } = atDetails();
		actor.send({ type: 'TOGGLE_FEE_COVERAGE' });

		expect(actor.getSnapshot().context.estimate).toEqual({ feeMinor: 106, totalMinor: 2606 });
	});
});

describe('the press that spends the money', () => {
	it('mints exactly one intent however many times the donor presses Donate', async () => {
		// the claim the whole machine exists for, and the reason it is asserted on the port
		// rather than on a `disabled` attribute: a disabled button is a rendering detail that a
		// keyboard Enter, a host page's own script or a re-render that dropped the prop walks
		// straight past. Here the second press reaches a state that does not handle `SUBMIT`,
		// so there is no second intent to mint, and the surface a card-testing bot could farm
		// stays as small as one attempt.
		const { actor, calls } = readyToSubmit();
		actor.send({ type: 'SUBMIT' });
		actor.send({ type: 'SUBMIT' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote).toHaveLength(1);
	});

	it('sends the decided gift and donor to the API in one request', async () => {
		const { actor, calls } = readyToSubmit();
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote[0]).toEqual({
			formId: 'frm_a8x2k9',
			amountMinor: 2500,
			currency: 'USD',
			frequency: 'one_time',
			method: 'card',
			coversFee: true,
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace',
			consentedToContact: false,
			turnstileToken: 'tk_ready'
		});
	});

	it('flattens a dedicated gift onto the four fields the endpoint parses', async () => {
		// the wire is flat where `FormValue` is nested, and this is the one seam between them. the
		// notify pair is omitted rather than emptied where the donor named nobody to tell, which is
		// the answer `parseTribute` reads as "tell nobody" — a blank string there is a value.
		const { actor, calls } = readyToSubmit();
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		actor.send({ type: 'TOGGLE_TRIBUTE' });
		actor.send({ type: 'SET_TRIBUTE', kind: 'memory', honoree: 'Margaret Chen' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote[0]).toMatchObject({
			tributeKind: 'memory',
			tributeHonoree: 'Margaret Chen'
		});
		expect(calls.quote[0]).not.toHaveProperty('tributeNotifyName');
		expect(calls.quote[0]).not.toHaveProperty('tributeNotifyEmail');
		expect(calls.quote[0]).not.toHaveProperty('tributeNotifyMessage');
	});

	it('emits tributeNotifyMessage only when the notify message is non-blank', async () => {
		const { actor, calls } = readyToSubmit();
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		actor.send({ type: 'TOGGLE_TRIBUTE' });
		actor.send({
			type: 'SET_TRIBUTE',
			kind: 'honor',
			honoree: 'Margaret Chen',
			notifyName: 'James Okonkwo',
			notifyEmail: 'james@example.org',
			notifyMessage: '   '
		});
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote[0]).toMatchObject({
			tributeKind: 'honor',
			tributeHonoree: 'Margaret Chen',
			tributeNotifyName: 'James Okonkwo',
			tributeNotifyEmail: 'james@example.org'
		});
		expect(calls.quote[0]).not.toHaveProperty('tributeNotifyMessage');

		const second = readyToSubmit();
		second.actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		second.actor.send({ type: 'TOGGLE_TRIBUTE' });
		second.actor.send({
			type: 'SET_TRIBUTE',
			kind: 'memory',
			honoree: 'Margaret Chen',
			notifyName: 'James Okonkwo',
			notifyEmail: 'james@example.org',
			notifyMessage: '  Thinking of you.\r\nWith love.  '
		});
		second.actor.send({ type: 'CONTINUE' });
		second.actor.send({ type: 'CONTINUE' });
		second.actor.send({ type: 'SUBMIT' });
		await settle();
		expect(second.calls.quote[0]).toMatchObject({
			tributeKind: 'memory',
			tributeHonoree: 'Margaret Chen',
			tributeNotifyName: 'James Okonkwo',
			tributeNotifyEmail: 'james@example.org',
			tributeNotifyMessage: 'Thinking of you.\nWith love.'
		});
	});

	it('sends a note the donor asked to show, under their name', async () => {
		const { actor, calls } = readyToSubmit();
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		actor.send({ type: 'TOGGLE_NOTE' });
		actor.send({ type: 'SET_NOTE', note: 'for the gala' });
		actor.send({ type: 'TOGGLE_NOTE_PUBLIC' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote[0]).toMatchObject({ note: 'for the gala', note_public: true });
		expect(calls.quote[0]).not.toHaveProperty('note_anonymous');
	});

	it('sends anonymous only beside public', async () => {
		const { actor, calls } = readyToSubmit();
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		actor.send({ type: 'TOGGLE_NOTE' });
		actor.send({ type: 'SET_NOTE', note: 'for the gala' });
		actor.send({ type: 'TOGGLE_NOTE_PUBLIC' });
		actor.send({ type: 'TOGGLE_NOTE_ANONYMOUS' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote[0]).toMatchObject({ note_public: true, note_anonymous: true });
	});

	it('sends neither flag on a note the donor kept private', async () => {
		// an unticked box submits no key: absence is the value (AGENTS.md → Forms).
		const { actor, calls } = readyToSubmit();
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		actor.send({ type: 'TOGGLE_NOTE' });
		actor.send({ type: 'SET_NOTE', note: 'for the gala' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote[0]).toMatchObject({ note: 'for the gala' });
		expect(calls.quote[0]).not.toHaveProperty('note_public');
		expect(calls.quote[0]).not.toHaveProperty('note_anonymous');
	});

	it.each([
		['Show my note', false],
		['Show my note and Anonymous', true]
	])(
		'sends no tick for a note left empty, where the donor ticked %s: the press is refused',
		async (_, anonymous) => {
			// a tick with no words to show is a consent to nothing. a note once opened is required, so
			// the gift is held at the amount step instead of reaching the endpoint with the consent alone.
			const { actor, calls } = readyToSubmit();
			actor.send({ type: 'GO_TO_STEP', step: 'amount' });
			actor.send({ type: 'TOGGLE_NOTE' });
			actor.send({ type: 'SET_NOTE', note: 'for the gala' });
			actor.send({ type: 'TOGGLE_NOTE_PUBLIC' });
			if (anonymous) actor.send({ type: 'TOGGLE_NOTE_ANONYMOUS' });
			actor.send({ type: 'SET_NOTE', note: '' });
			actor.send({ type: 'CONTINUE' });
			await settle();

			expect(actor.getSnapshot().value).toBe('amount');
			expect(calls.quote).toEqual([]);

			// the same press once the note is written is live, and carries the ticks.
			actor.send({ type: 'SET_NOTE', note: 'for the gala' });
			actor.send({ type: 'CONTINUE' });
			actor.send({ type: 'CONTINUE' });
			actor.send({ type: 'SUBMIT' });
			await settle();

			expect(calls.quote[0]).toMatchObject({
				note: 'for the gala',
				note_public: true,
				...(anonymous ? { note_anonymous: true } : {})
			});
		}
	);

	it('sends the cause the donor chose', async () => {
		const { actor, calls } = readyToSubmit({ config: CHOICE_CONFIG });
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		actor.send({ type: 'SET_PROGRAM', programId: 'prg_school' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote[0]).toMatchObject({ programId: 'prg_school' });
	});

	it('takes a cause picked on the two steps after the amount onto the gift it sends', async () => {
		// a host can draw the choice outside the card, where it stands beside every step (the
		// element's `program` attribute). a pick the flow dropped there is a gift sent to a cause the
		// page no longer shows.
		const { actor, calls } = atDetails({ config: CHOICE_CONFIG });
		actor.send({ type: 'SET_PROGRAM', programId: 'prg_water' });
		expect(actor.getSnapshot().context.fv?.programId).toBe('prg_water');

		actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SET_PROGRAM', programId: 'prg_school' });
		expect(actor.getSnapshot().context.draft.programId).toBe('prg_school');

		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_ready' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote[0]).toMatchObject({ programId: 'prg_school' });
	});

	it('leaves the cause alone once the press is in flight', () => {
		// the request carrying it has already left, so a pick taken now would be a receipt stating
		// a cause the gift was not sent to.
		const { actor } = readyToSubmit({ config: CHOICE_CONFIG, quote: neverAnswers });
		actor.send({ type: 'SUBMIT' });
		actor.send({ type: 'SET_PROGRAM', programId: 'prg_water' });
		expect(actor.getSnapshot().context.fv?.programId).toBeNull();
	});

	it('sends no program on a gift the donor chose no cause for', async () => {
		// an absent field is how the endpoint is told the gift goes where it is needed most, so an
		// empty string here would be an id nothing in the form's list carries.
		const { actor, calls } = readyToSubmit({ config: CHOICE_CONFIG });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote[0]).not.toHaveProperty('programId');
	});

	it('sends the program the page was drawn for', async () => {
		const { actor, calls } = readyToSubmit({ pageProgramId: 'prg_water' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote[0]).toMatchObject({ pageProgramId: 'prg_water' });
	});

	it('sends the page program again on the press after a refused quote', async () => {
		// a second attempt credited to no program would leave the gift off the page it was given on.
		let refused = false;
		const { actor, calls } = readyToSubmit({
			pageProgramId: 'prg_water',
			quote: async () => {
				if (refused) return QUOTE;
				refused = true;
				throw new Error('');
			}
		});
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().value).toBe('failed');

		actor.send({ type: 'RETRY' });
		// the first send spent the challenge token, so the press needs the next one the widget mints.
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_next' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote).toHaveLength(2);
		expect(calls.quote[1]).toMatchObject({ pageProgramId: 'prg_water' });
	});

	it('sends no page program from a page drawn for none', async () => {
		const { actor, calls } = readyToSubmit();
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote[0]).not.toHaveProperty('pageProgramId');
	});

	it('sends the page program beside the cause the donor chose, each unchanged', async () => {
		// which one credits the gift is the endpoint's to rule, so the client sends both as given.
		const { actor, calls } = readyToSubmit({ config: CHOICE_CONFIG, pageProgramId: 'prg_water' });
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		actor.send({ type: 'SET_PROGRAM', programId: 'prg_school' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote[0]).toMatchObject({ programId: 'prg_school', pageProgramId: 'prg_water' });
	});

	it('sends no program on a form pinned to one cause', async () => {
		// the pin is the server's to write from the form record. a client sending it back would be
		// offering to overwrite a decision it was only told about.
		const { actor, calls } = readyToSubmit({ config: PINNED_CONFIG });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote[0]).not.toHaveProperty('programId');
	});

	it('sends no tribute field at all on a gift that carries none', async () => {
		// absent is what says a gift has no tribute, so four empty strings would put a kind on
		// every gift ever given through this form.
		const { calls, actor } = readyToSubmit();
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote[0]).not.toHaveProperty('tributeKind');
		expect(calls.quote[0]).not.toHaveProperty('tributeHonoree');
	});

	it('charges straight through when authority charges the figure that was shown', async () => {
		// one press, one charge. the correction screen is not a step in the flow — a donor whose
		// estimate was right never sees it, and putting them in front of it would be asking them
		// to agree with a number they have just agreed with.
		const { actor, calls } = readyToSubmit();
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().matches('success')).toBe(true);
		expect(calls.confirm).toHaveLength(1);
	});

	it('stops on the correction screen instead of charging, when the total moved', async () => {
		// the seam. The estimate came from a published rate; the server knows the real one. When
		// they differ the flow stops, because a donor who pressed Donate under a total of $26.06 and
		// was charged $26.50 was not told.
		const { actor, calls } = readyToSubmit({
			quote: async () => ({ paymentToken: 'pi_1_secret_x', feeMinor: 150, totalMinor: 2650 })
		});
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().value).toBe('confirm');
		expect(calls.confirm).toHaveLength(0);
		expect(actor.getSnapshot().context.reconciliation).toMatchObject({
			kind: 'adjusted',
			shownTotalMinor: 2606,
			totalMinor: 2650,
			deltaMinor: 44
		});
	});

	it('confirms only once, however many times the donor presses the correction’s control', async () => {
		// the same structural guarantee as the submit above, at the screen that actually moves
		// money — and the one where a double press is most likely, because the donor has already
		// pressed once and the figure moved under them.
		const { actor, calls } = readyToSubmit({
			quote: async () => ({ paymentToken: 'pi_1_secret_x', feeMinor: 150, totalMinor: 2650 })
		});
		actor.send({ type: 'SUBMIT' });
		await settle();
		actor.send({ type: 'CONFIRM' });
		actor.send({ type: 'CONFIRM' });
		await settle();
		expect(calls.confirm).toHaveLength(1);
		expect(actor.getSnapshot().matches('success')).toBe(true);
	});

	it('lets the donor back out to a step behind with the gift and their details intact', async () => {
		// backing out of the correction is a change of mind, not a reset. Losing the typed email
		// here would be the form punishing hesitation on the screen that asks for money.
		const { actor } = readyToSubmit({
			quote: async () => ({ paymentToken: 'pi_1_secret_x', feeMinor: 150, totalMinor: 2650 })
		});
		actor.send({ type: 'SUBMIT' });
		await settle();
		actor.send({ type: 'GO_TO_STEP', step: 'details' });
		expect(actor.getSnapshot().value).toBe('details');
		expect(actor.getSnapshot().context.payerDraft.email).toBe('donor@example.org');
		expect(actor.getSnapshot().context.fv).toEqual({
			amountMinor: 2500,
			frequency: 'one_time',
			programId: null
		});
	});

	it('turns a refused quote into a failure the donor can retry from', async () => {
		// CLAUDE.md requires every 4xx to name the offending value and where to fix it, because
		// the integrator is usually an agent with no console. carrying that sentence through
		// instead of flattening it to "something went wrong" is what makes the requirement worth
		// anything on the client.
		const { actor } = readyToSubmit({
			quote: async () => {
				throw new Error('This origin is not on form frm_a8x2k9’s allowlist.');
			}
		});
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure?.message).toContain('allowlist');

		actor.send({ type: 'RETRY' });
		expect(actor.getSnapshot().value).toBe('give');
	});

	it('says outright that nothing was charged when a press did not become a quote', async () => {
		// the press that reaches this failure is the last one on the review step and looks like an
		// authorizing press. a donor not told their card was untouched reasonably assumes it was
		// and goes and gives somewhere else.
		const { actor } = readyToSubmit({
			quote: async () => {
				throw new Error('');
			}
		});
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().context.failure?.message).toBe(
			'This gift was not started, and nothing was charged. Try again.'
		);
	});
});

/**
 * the press made over provider fields the donor has not filled in, which is not an attempt at all.
 *
 * the adapter's own validation stops it before anything leaves the page — no rail touched, nothing
 * refused — so there is nothing to tell the donor that the fields are not already telling them, and
 * nowhere to go but the step they are standing on.
 */
describe('a press over fields the donor has not finished', () => {
	it('stays on the review step rather than ending the gift', async () => {
		// the defect: read as a decline this lands on "this gift was not completed" with a Try again
		// that goes straight back to the same unfinished fields — a donor thrown out of a form and
		// returned to it for having not filled it in yet.
		const seen: unknown[] = [];
		const { actor } = readyToSubmit({ confirm: async () => ({ kind: 'unfinished' }) });
		actor.subscribe((snapshot) => seen.push(snapshot.value));
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(actor.getSnapshot().value).toBe('give');
		expect(seen).not.toContain('failed');
		expect(actor.getSnapshot().context.failure).toBeNull();
	});

	it('takes the next press once the donor has finished them', async () => {
		// the whole of what "the control is pressable again" means where no control is ever rendered
		// disabled: the state the flow came back to handles `SUBMIT`, and the press is a fresh attempt
		// against a fresh intent rather than a re-confirmation of the one this press abandoned.
		let confirmed = 0;
		const { actor, calls } = readyToSubmit({
			confirm: async () => {
				confirmed += 1;
				return confirmed === 1 ? { kind: 'unfinished' } : { kind: 'succeeded' };
			}
		});
		actor.send({ type: 'SUBMIT' });
		await settle();
		// the challenge resets on the way out of the attempt, and mints the token the next spends.
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_next' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(actor.getSnapshot().matches('success')).toBe(true);
		expect(calls.confirm).toHaveLength(2);
		expect(calls.quote).toHaveLength(2);
	});

	// the half of the mapping this change does not touch. an issuer that says no *is* an outcome of
	// the gift, and it keeps the ending it has: a sentence in the rail's own words and a Try again.
	it('leaves an issuer’s refusal ending the gift, as it does today', async () => {
		const { actor } = readyToSubmit({
			confirm: async () => ({ kind: 'declined', message: 'Your card was declined.' })
		});
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure?.message).toBe('Your card was declined.');
	});
});

/**
 * the mark that says the rail itself refused, which is not every way the flow stops.
 *
 * eleven transitions reach `failed` and one of them is an issuer saying no. what separates them is
 * what the donor can do next — different card details get a refused charge through, and nothing
 * they can type gets them past a quote the server would not mint — and the words alone cannot
 * carry that: `toFailure` gives a bare `{ message }` to either of them.
 */
describe('the mark on a failure the rail refused', () => {
	it('marks an issuer\u2019s refusal as the rail\u2019s own', async () => {
		const { actor } = readyToSubmit({
			confirm: async () => ({ kind: 'declined', message: 'Your card was declined.' })
		});
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(actor.getSnapshot().context.failure?.refusedByRail).toBe(true);
	});

	it('leaves a rejected quote unmarked, though it carries no fix either', async () => {
		// the discriminator an absent `fix` would be, refuted: this failure has none and no rail
		// was ever reached.
		const { actor } = readyToSubmit({
			quote: async () => {
				throw new Error('This form is not accepting donations right now.');
			}
		});
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure?.fix).toBeUndefined();
		expect(actor.getSnapshot().context.failure?.refusedByRail).toBeUndefined();
	});
});

// the rule the correction screen is gated on, asserted on its own. routing on whether an estimate
// exists is the naive version of it and fails two ordinary cases outright: a donor who declines to
// cover the fee, and a rail this config publishes no rule for, both leave `currentEstimate`
// answering `null` while the charge can still match the button exactly. what decides is whether
// authority is charging the figure the donor was last shown, and nothing else.
describe('where the correction screen is and is not shown', () => {
	/** submits one gift under one configuration and reports where the flow came to rest. */
	async function route(
		options: HarnessOptions,
		drive: (send: (event: never) => void) => void = () => {}
	) {
		const h = readyToSubmit(options);
		drive(h.actor.send as (event: never) => void);
		h.actor.send({ type: 'SUBMIT' });
		await settle();
		return h;
	}

	it('charges through when the estimate matched', async () => {
		// $25.00 at 2.9% + 30c is $26.06, and the server says the same.
		const { actor, calls } = await route({});
		expect(actor.getSnapshot().matches('success')).toBe(true);
		expect(calls.confirm[0]?.paymentToken).toBe('pi_1_secret_x');
	});

	it('charges through where no rule could be estimated and the gift is what is charged', async () => {
		// the config publishes no card rule, so the donor is shown $25.00 and charged $25.00 with
		// nothing ever estimated. a flow keyed off the estimate would put every donor on this
		// deployment through a fourth screen, permanently.
		const { actor } = await route({
			config: {
				...CONFIG,
				currencies: [
					{
						...CONFIG.currencies[0],
						feeRules: {
							ach: { percent: 0.008, fixedMinor: 0 },
							apple_pay: { percent: 0.029, fixedMinor: 30 },
							google_pay: { percent: 0.029, fixedMinor: 30 },
							paypal: { percent: 0.0349, fixedMinor: 49 },
							venmo: { percent: 0.0349, fixedMinor: 49 },
							daf: { percent: 0.029, fixedMinor: 0, roundUpMinor: 100 },
							crypto: { percent: 0.01, fixedMinor: 0 },
							stock: { percent: 0, fixedMinor: 0 },
							ira_qcd: { percent: 0, fixedMinor: 0 }
						} as FeeRules
					}
				]
			},
			quote: async () => ({ paymentToken: 'pi_1_secret_x', feeMinor: 0, totalMinor: 2500 })
		});
		expect(actor.getSnapshot().matches('success')).toBe(true);
		expect(actor.getSnapshot().context.reconciliation?.kind).toBe('unestimated');
	});

	it('charges through for a donor who declined to cover the fee', async () => {
		// the other half of the same trap, and it is per donor rather than per deployment: the
		// estimate is `null` the moment coverage is declined, on a config that offers the choice.
		const { actor } = await route(
			{ quote: async () => ({ paymentToken: 'pi_1_secret_x', feeMinor: 0, totalMinor: 2500 }) },
			(send) => send({ type: 'TOGGLE_FEE_COVERAGE' } as never)
		);
		expect(actor.getSnapshot().matches('success')).toBe(true);
		expect(actor.getSnapshot().context.reconciliation?.kind).toBe('unestimated');
	});

	it('stops on the correction screen when the estimate was off by a cent', async () => {
		const { actor, calls } = await route({
			quote: async () => ({ paymentToken: 'pi_1_secret_x', feeMinor: 107, totalMinor: 2607 })
		});
		expect(actor.getSnapshot().value).toBe('confirm');
		expect(calls.confirm).toHaveLength(0);
		expect(actor.getSnapshot().context.reconciliation).toMatchObject({ deltaMinor: 1 });
	});

	it('stops on the correction screen where no rule could be estimated but a fee is charged', async () => {
		// the case a rule keyed off the estimate gets exactly backwards. the config publishes no
		// card rule, so the donor was shown the gift itself — and the server charges a fee on top
		// of it, which is a figure the donor has never seen.
		const { actor, calls } = await route({
			config: {
				...CONFIG,
				currencies: [
					{
						...CONFIG.currencies[0],
						feeRules: {
							ach: { percent: 0.008, fixedMinor: 0 },
							apple_pay: { percent: 0.029, fixedMinor: 30 },
							google_pay: { percent: 0.029, fixedMinor: 30 },
							paypal: { percent: 0.0349, fixedMinor: 49 },
							venmo: { percent: 0.0349, fixedMinor: 49 },
							daf: { percent: 0.029, fixedMinor: 0, roundUpMinor: 100 },
							crypto: { percent: 0.01, fixedMinor: 0 },
							stock: { percent: 0, fixedMinor: 0 },
							ira_qcd: { percent: 0, fixedMinor: 0 }
						} as FeeRules
					}
				]
			},
			quote: async () => ({ paymentToken: 'pi_1_secret_x', feeMinor: 175, totalMinor: 2675 })
		});
		expect(actor.getSnapshot().value).toBe('confirm');
		expect(calls.confirm).toHaveLength(0);
		expect(actor.getSnapshot().context.reconciliation).toMatchObject({
			kind: 'adjusted',
			shownTotalMinor: 2500,
			totalMinor: 2675
		});
	});
});

describe('the ACH mandate', () => {
	const withMandate = {
		quote: async (): Promise<Quote> => ({
			paymentToken: 'pi_ach_secret_x',
			feeMinor: 21,
			totalMinor: 2521,
			mandate: { text: 'By continuing you authorize Acme Relief Fund to debit your account.' }
		})
	};

	it('stands between the quote and the debit when the rail demands one', async () => {
		// the donor has to accept wording authorizing a debit from their bank account, and it is
		// Stripe's wording rather than ours — writing one would be authoring a legal instrument
		// on the org's behalf. it hangs off the same junction the correction screen does, so a
		// gift whose total never moved still cannot reach the charge without passing through it.
		const { actor, calls } = readyToSubmit({ ...withMandate, method: 'ach' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().value).toBe('mandate');
		expect(calls.confirm).toHaveLength(0);
	});

	it('shows the correction before the authorization when the total moved as well', async () => {
		// ordering, and it is the rule rather than an accident: an authorization collected over a
		// figure the donor was never shown is a debit authorized for the wrong number.
		const { actor } = readyToSubmit({
			method: 'ach',
			quote: async (): Promise<Quote> => ({
				paymentToken: 'pi_ach_secret_x',
				feeMinor: 50,
				totalMinor: 2550,
				mandate: { text: 'By continuing you authorize Acme Relief Fund to debit your account.' }
			})
		});
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().value).toBe('confirm');

		actor.send({ type: 'CONFIRM' });
		expect(actor.getSnapshot().value).toBe('mandate');
	});

	it('tells the rail the authorization was actually given', async () => {
		// passed rather than assumed, so an adapter cannot confirm a debit that no mandate state
		// was entered for — the ordering in the machine and the flag on the wire say the same
		// thing.
		const { actor, calls } = readyToSubmit({ ...withMandate, method: 'ach' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		actor.send({ type: 'ACCEPT_MANDATE' });
		await settle();
		expect(calls.confirm[0]).toMatchObject({ method: 'ach', mandateAccepted: true });
	});

	it.each(['amount', 'details'] as const)(
		'treats leaving the authorization for the %s step as a change of gift, not a failure',
		async (step) => {
			// refusing to let someone debit your bank account is not an error and must not be shown
			// as one; the intent it was about goes with it.
			const { actor } = readyToSubmit({ ...withMandate, method: 'ach' });
			actor.send({ type: 'SUBMIT' });
			await settle();
			expect(actor.getSnapshot().value).toBe('mandate');
			actor.send({ type: 'GO_TO_STEP', step });
			expect(actor.getSnapshot().value).toBe(step);
			expect(actor.getSnapshot().context.quote).toBeNull();
		}
	);
});

describe('bank verification and its ten-day window', () => {
	const awaiting = {
		confirm: async () =>
			({ kind: 'awaiting_microdeposits', expiresAt: EPOCH + MICRODEPOSIT_WINDOW_MS }) as const
	};

	it('waits for the donor to find the microdeposits rather than calling the gift done', async () => {
		// not `success`. The money has not moved and the webhook has made no claim yet — the ledger
		// row is written when a verified delivery settles (`src/lib/server/donations/settle.ts`), and
		// this state is the client agreeing not to get ahead of it.
		const { actor } = readyToSubmit(awaiting);
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().value).toBe('awaitingVerification');
		expect(actor.getSnapshot().context.verificationDeadline).toBe(EPOCH + MICRODEPOSIT_WINDOW_MS);
	});

	it('expires the verification when the window closes, rather than waiting forever', async () => {
		// a timeout with a transition, not a wait. Stripe reverts the intent to requiring payment
		// details after ten days, so the machine has to have somewhere to be when that happens —
		// a state that just sat there would leave the donor's screen claiming a gift is pending
		// that Stripe has already abandoned.
		const { actor, clock } = readyToSubmit(awaiting);
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().value).toBe('awaitingVerification');

		clock.advance(MICRODEPOSIT_WINDOW_MS - 1);
		expect(actor.getSnapshot().value).toBe('awaitingVerification');
		clock.advance(1);
		expect(actor.getSnapshot().value).toBe('verificationExpired');
	});

	it('expires immediately for a donor who comes back after the deadline has passed', async () => {
		// the case that actually happens. Nobody sits on a donation form for ten days; they close
		// the tab and return on day twelve. The delay is computed from the deadline and floored
		// at zero, so a resume past it fires on the next tick — which is why this is one delayed
		// transition rather than a timer plus a separate staleness check somebody forgets.
		const { actor, clock } = harness({
			resume: { paymentToken: 'pi_ach_secret_x' },
			resumeWith: async () => ({
				kind: 'awaiting_microdeposits',
				expiresAt: EPOCH - 1
			})
		});
		await settle();
		clock.advance(0);
		expect(actor.getSnapshot().value).toBe('verificationExpired');

		actor.send({ type: 'RETRY' });
		expect(actor.getSnapshot().value).toBe('amount');
	});

	it('derives a deadline when the rail did not state one, so the branch can still fire', async () => {
		// a state with no deadline is a state the expiry branch can never leave. Erring generous
		// keeps the donor's gift alive and the next resume corrects it.
		const { actor } = readyToSubmit({
			confirm: async () => ({ kind: 'awaiting_microdeposits' })
		});
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().context.verificationDeadline).toBe(EPOCH + MICRODEPOSIT_WINDOW_MS);
	});

	it('sends an expired donor back for new payment details with no spent quote in hand', async () => {
		// the intent has reverted, so carrying its client secret forward would mean confirming
		// something that cannot be confirmed on a screen that just said "try again".
		const { actor, clock } = readyToSubmit(awaiting);
		actor.send({ type: 'SUBMIT' });
		await settle();
		clock.advance(MICRODEPOSIT_WINDOW_MS);
		actor.send({ type: 'RETRY' });
		expect(actor.getSnapshot().value).toBe('give');
		expect(actor.getSnapshot().context.quote).toBeNull();
	});
});

describe('3DS and the cold return', () => {
	it('parks in a state of its own when the browser leaves for the donor’s bank', async () => {
		// the redirect is a state, not an accident. There is nothing to observe afterwards — the
		// page is about to stop existing — but naming it is what gives the thing that comes back
		// somewhere to have come from, and keeps a "still processing" spinner off a page that is
		// navigating away.
		const { actor } = readyToSubmit({ confirm: async () => ({ kind: 'redirecting' }) });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().value).toBe('redirecting');
	});

	it('resumes from a bare client secret on a page load that remembers nothing', async () => {
		// cross-origin, on the org's site, in a brand-new javascript context. Everything the
		// donor decided is gone; all that survives is a secret in the URL. Booting into `amount`
		// would show an empty donation form to somebody who has already paid — which is how a
		// donor gives twice.
		const { actor, calls } = harness({ resume: { paymentToken: 'pi_3ds_secret_x' } });
		await settle();
		expect(calls.resume).toEqual(['pi_3ds_secret_x']);
		expect(actor.getSnapshot().matches('success')).toBe(true);
	});

	it('never shows the amount step to a returning donor, not even for one frame', () => {
		// an eager fork rather than a redirect-after-render: the first snapshot anything can
		// observe is already past the decision, so there is no flash of an empty form.
		const seen: unknown[] = [];
		const { actor } = harness({ resume: { paymentToken: 'pi_3ds_secret_x' } });
		actor.subscribe((snapshot) => seen.push(snapshot.value));
		expect(actor.getSnapshot().value).toBe('resuming');
		expect(seen).not.toContain('amount');
	});

	it('reports a gift that failed while nobody was watching in the rail’s own words', async () => {
		const { actor } = harness({
			resume: { paymentToken: 'pi_3ds_secret_x' },
			resumeWith: async () => ({ kind: 'declined', message: 'Your bank declined the payment.' })
		});
		await settle();
		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure?.message).toBe('Your bank declined the payment.');
	});

	it('reports settlement still in flight rather than claiming the gift is complete', async () => {
		// ACH settles in 4–5 business days and the donor is gone. "Processing" is the honest
		// answer on re-entry; `success` would be the client asserting something only the webhook
		// can know.
		const { actor } = harness({
			resume: { paymentToken: 'pi_ach_secret_x' },
			resumeWith: async () => ({ kind: 'processing' })
		});
		await settle();
		expect(actor.getSnapshot().matches('processing')).toBe(true);
	});

	it('sends a returning donor back to their bank rather than telling them the gift failed', async () => {
		// the most common cold load there is: the donor is mid-3DS on a page that is about to be
		// replaced again. Reading that as a failure would put a Retry button in front of somebody
		// whose bank is still deciding, and that press mints a second intent against a live one.
		const { actor, calls } = harness({
			resume: { paymentToken: 'pi_3ds_secret_x' },
			resumeWith: async () => ({ kind: 'redirecting' })
		});
		await settle();
		expect(actor.getSnapshot().value).toBe('redirecting');
		expect(calls.quote).toHaveLength(0);
	});
});

// the marks on the step head are the only way back through the form, so what they are allowed to
// do is the whole of where a donor may stand. two rules, and they are not symmetrical: a step
// already behind the donor is always theirs to return to, and a step ahead is theirs only once the
// ones before it would have let a press through.
describe('moving between the numbered steps', () => {
	it('takes a donor on the review step back to the amount step in one event', () => {
		// the mark on the first step stands two screens away from the third. the event names the step
		// it goes to.
		const { actor } = readyToSubmit();

		actor.send({ type: 'GO_TO_STEP', step: 'amount' });

		expect(actor.getSnapshot().value).toBe('amount');
	});

	it('takes a donor back one step as readily as two', () => {
		const { actor } = readyToSubmit();

		actor.send({ type: 'GO_TO_STEP', step: 'details' });
		expect(actor.getSnapshot().value).toBe('details');

		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		expect(actor.getSnapshot().value).toBe('amount');
	});

	it('refuses a step ahead that the donor has not earned yet', () => {
		// the same gate the step's own Continue is held to, reached from a different control. a mark
		// that walked past it would put a donor on the screen that spends the money over a gift the
		// flow never decided and with no address for the receipt.
		const { actor } = harness();
		actor.send({ type: 'CLEAR_AMOUNT' });

		actor.send({ type: 'GO_TO_STEP', step: 'details' });
		expect(actor.getSnapshot().value).toBe('amount');

		actor.send({ type: 'GO_TO_STEP', step: 'give' });
		expect(actor.getSnapshot().value).toBe('amount');
	});

	it('opens each step ahead as the one before it is completed, and no sooner', () => {
		const { actor } = harness();
		actor.send({ type: 'SET_AMOUNT', amountMinor: 2500 });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'one_time' });

		// the gift is decided, so the details step is reachable and the review step is not.
		actor.send({ type: 'GO_TO_STEP', step: 'give' });
		expect(actor.getSnapshot().value).toBe('amount');

		actor.send({ type: 'GO_TO_STEP', step: 'details' });
		expect(actor.getSnapshot().value).toBe('details');

		actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		actor.send({ type: 'GO_TO_STEP', step: 'give' });
		expect(actor.getSnapshot().value).toBe('give');
	});

	it('decides the gift on the way past the step that decides it', () => {
		// the jump from the first step to the third skips the second, and `fv` is what every state
		// past the first is allowed to assume — so the amount is committed on the transition rather
		// than by the screen the donor walked through.
		const { actor } = harness();
		actor.send({ type: 'SET_AMOUNT', amountMinor: 2500 });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'one_time' });
		actor.send({ type: 'GO_TO_STEP', step: 'details' });
		actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		actor.send({ type: 'GO_TO_STEP', step: 'give' });

		expect(actor.getSnapshot().value).toBe('give');
		expect(actor.getSnapshot().context.fv).toEqual({
			amountMinor: 2500,
			frequency: 'one_time',
			programId: null
		});
	});

	it('drops the last attempt on the way back into the review step', () => {
		// `beginAttempt` runs on entry to the two editable steps and a mark is a way in like any
		// other. a quote surviving one would leave a spent payment token behind the Donate button.
		const { actor } = readyToSubmit();
		actor.send({ type: 'SUBMIT' });

		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		actor.send({ type: 'GO_TO_STEP', step: 'give' });

		expect(actor.getSnapshot().context.quote).toBeNull();
		expect(actor.getSnapshot().context.mandateAccepted).toBe(false);
	});

	it('is not a way to press the step the donor is already standing on', () => {
		// the mark for the current step is a position rather than a control, and the flow says so
		// too: the review step's `GO_TO_STEP` names two destinations and neither is itself.
		//
		// asserted on the guard rather than on what a step entry leaves behind: a transition whose
		// target is its own state re-runs no entry unless it says `reenter: true`, which is off by
		// default (https://stately.ai/docs/transitions#re-entering), so a self-loop leaves nothing
		// for an assertion to see. what the guard refusing buys is that no branch lands here.
		const { actor } = readyToSubmit();

		expect(stepIsReachable(actor.getSnapshot().context, 'give', 'give')).toBe(false);

		actor.send({ type: 'GO_TO_STEP', step: 'give' });

		expect(actor.getSnapshot().value).toBe('give');
	});
});

describe('backing out of the correction screen', () => {
	it.each(['amount', 'details'] as const)(
		'mints a new intent after going back to the %s step, and confirms only that one',
		async (step) => {
			// backing out abandons the intent that screen was about, so the next press is an attempt of
			// its own rather than a confirmation of the first one under a gift the donor may have changed
			// in between — which is how a stale payment token gets charged for a gift nobody
			// re-authorized.
			let minted = 0;
			const { actor, calls } = readyToSubmit({
				quote: async () => {
					minted += 1;
					return { paymentToken: `pi_${minted}_secret_x`, feeMinor: 150, totalMinor: 2650 };
				}
			});
			actor.send({ type: 'SUBMIT' });
			await settle();
			expect(actor.getSnapshot().value).toBe('confirm');
			actor.send({ type: 'GO_TO_STEP', step });
			expect(actor.getSnapshot().value).toBe(step);
			expect(actor.getSnapshot().context.quote).toBeNull();

			actor.send({ type: 'GO_TO_STEP', step: 'give' });
			actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_next' });
			actor.send({ type: 'SUBMIT' });
			await settle();
			actor.send({ type: 'CONFIRM' });
			await settle();
			expect(calls.quote).toHaveLength(2);
			expect(calls.confirm).toEqual([
				{ paymentToken: 'pi_2_secret_x', method: 'card', mandateAccepted: false }
			]);
		}
	);
});

describe('a wallet rail', () => {
	it('mints an intent for a wallet through the same press a card uses', async () => {
		// the wallet button's press is a `SUBMIT` like Donate's (`walletPressed` in ./element.ts), so
		// the quote is minted first, and a total the server moved reaches the correction screen
		// while the sheet is refused (`createWalletButton` in ./embed/stripe.ts).
		const { actor, calls } = readyToSubmit({ method: 'apple_pay' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote).toHaveLength(1);
		expect(calls.quote[0]?.method).toBe('apple_pay');
	});

	it('refuses a wallet the config does not offer', () => {
		// `methodIsPickable` gates on the config's own list, so the review step stands on card.
		const { actor } = readyToSubmit({ method: 'google_pay' });
		expect(actor.getSnapshot().context.payerDraft.method).toBe('card');
	});
});

describe('a retried gift', () => {
	it('asks for the debit authorization again rather than reusing the last one', async () => {
		// an authorization belongs to the attempt that collected it. a `mandateAccepted` that
		// survived a retry would debit a bank account on wording the donor accepted for a
		// different intent, which is a charge nobody authorized.
		let minted = 0;
		const { actor, calls } = readyToSubmit({
			method: 'ach',
			quote: async () => {
				minted += 1;
				return minted === 1
					? {
							paymentToken: 'pi_ach_1_secret_x',
							feeMinor: 21,
							totalMinor: 2521,
							mandate: {
								text: 'By continuing you authorize Acme Relief Fund to debit your account.'
							}
						}
					: { paymentToken: 'pi_ach_2_secret_x', feeMinor: 21, totalMinor: 2521 };
			},
			confirm: async () => ({ kind: 'declined', message: 'Your bank declined the payment.' })
		});
		actor.send({ type: 'SUBMIT' });
		await settle();
		actor.send({ type: 'ACCEPT_MANDATE' });
		await settle();
		expect(calls.confirm[0]).toMatchObject({ mandateAccepted: true });
		expect(actor.getSnapshot().value).toBe('failed');

		// the retry lands on the review step, because that is the earliest step still short of
		// anything: the gift and the details were both decided before the refusal.
		actor.send({ type: 'RETRY' });
		expect(actor.getSnapshot().value).toBe('give');
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_next' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.confirm).toHaveLength(2);
		expect(calls.confirm[1]).toEqual({
			paymentToken: 'pi_ach_2_secret_x',
			method: 'ach',
			mandateAccepted: false
		});
	});
});

/**
 * one of every event the flow declares, for asserting that a state takes none of them.
 *
 * keyed by event type and checked against the whole of `CheckoutEvent`, so an event added to that
 * union is a `pnpm check` failure here until it is listed. a plain array would let a new event go
 * unsent, and "no event leaves this state" would quietly become a claim about the day it was
 * written.
 */
const EVERY_EVENT: readonly CheckoutEvent[] = Object.values({
	SET_AMOUNT: { type: 'SET_AMOUNT', amountMinor: 2500 },
	CLEAR_AMOUNT: { type: 'CLEAR_AMOUNT' },
	SET_FREQUENCY: { type: 'SET_FREQUENCY', frequency: 'monthly' },
	SET_UNIT: { type: 'SET_UNIT', unit: { kind: 'stock', ticker: 'AAPL' } },
	SET_QUANTITY: { type: 'SET_QUANTITY', quantity: '50' },
	PRICE_COIN: { type: 'PRICE_COIN' },
	COIN_PRICED: { type: 'COIN_PRICED', coin: 'btc', quantity: '0.005', estimateMinor: 48_210 },
	SET_NOTE: { type: 'SET_NOTE', note: 'for the roof' },
	TOGGLE_NOTE: { type: 'TOGGLE_NOTE' },
	TOGGLE_NOTE_PUBLIC: { type: 'TOGGLE_NOTE_PUBLIC' },
	TOGGLE_NOTE_ANONYMOUS: { type: 'TOGGLE_NOTE_ANONYMOUS' },
	SET_PROGRAM: { type: 'SET_PROGRAM', programId: 'prg_water' },
	SET_TRIBUTE: { type: 'SET_TRIBUTE', honoree: 'Margaret Chen' },
	TOGGLE_TRIBUTE: { type: 'TOGGLE_TRIBUTE' },
	CONTINUE: { type: 'CONTINUE' },
	CANCEL_HELD_CONTINUE: { type: 'CANCEL_HELD_CONTINUE' },
	GO_TO_STEP: { type: 'GO_TO_STEP', step: 'amount' },
	SET_METHOD: { type: 'SET_METHOD', method: 'card' },
	SET_CUSTODIAN: { type: 'SET_CUSTODIAN', custodian: 'Fidelity Investments' },
	PLEDGE_STOCK: { type: 'PLEDGE_STOCK', ticker: 'AAPL', shares: '50' },
	TELL_ORGANIZATION: { type: 'TELL_ORGANIZATION' },
	PAYMENT_UNAVAILABLE: {
		type: 'PAYMENT_UNAVAILABLE',
		failure: { message: 'The payment fields could not be shown.' }
	},
	CHALLENGE_UNAVAILABLE: {
		type: 'CHALLENGE_UNAVAILABLE',
		failure: { message: 'The security check could not be shown.' }
	},
	REPEATING_UNAVAILABLE: { type: 'REPEATING_UNAVAILABLE', up: ['daf'] },
	MAKE_ONE_TIME: { type: 'MAKE_ONE_TIME' },
	SET_CONTACT: { type: 'SET_CONTACT', email: 'donor@example.org' },
	TOGGLE_FEE_COVERAGE: { type: 'TOGGLE_FEE_COVERAGE' },
	PICK_CONTRIBUTION: { type: 'PICK_CONTRIBUTION', option: 'custom' },
	CLEAR_CONTRIBUTION: { type: 'CLEAR_CONTRIBUTION' },
	SET_CONTRIBUTION: { type: 'SET_CONTRIBUTION', amountMinor: 1000 },
	COMMIT_CONTRIBUTION: { type: 'COMMIT_CONTRIBUTION' },
	SET_CONSENT: { type: 'SET_CONSENT', consented: true },
	SET_TURNSTILE_TOKEN: { type: 'SET_TURNSTILE_TOKEN', token: 'tk_x' },
	SET_CHALLENGE_INTERACTIVE: { type: 'SET_CHALLENGE_INTERACTIVE', interactive: true },
	SUBMIT: { type: 'SUBMIT' },
	OPEN_FUND: { type: 'OPEN_FUND' },
	FUND_APPROVED: { type: 'FUND_APPROVED', authorizationId: 'wfs_x', authorizedMinor: 2500 },
	FUND_CLOSED: { type: 'FUND_CLOSED' },
	CONFIRM: { type: 'CONFIRM' },
	ACCEPT_MANDATE: { type: 'ACCEPT_MANDATE' },
	RETRY: { type: 'RETRY' },
	SET_EMPLOYER: { type: 'SET_EMPLOYER', employer: 'Northwind Logistics' },
	SEND_EMPLOYER: { type: 'SEND_EMPLOYER' },
	SKIP_EMPLOYER: { type: 'SKIP_EMPLOYER' },
	PICK_METHOD: { type: 'PICK_METHOD', method: 'ach' },
	SET_CURRENCY: { type: 'SET_CURRENCY', currency: 'USD' },
	SET_WALLETS: { type: 'SET_WALLETS', wallets: ['apple_pay'] },
	RULE_OUT: { type: 'RULE_OUT', ruledOut: { venmo: ['one_time'] } }
} satisfies { [K in CheckoutEvent['type']]: Extract<CheckoutEvent, { type: K }> });

describe('an outcome nobody can classify', () => {
	it('re-reads the intent when the confirmation itself never answered', async () => {
		// a dropped response is indistinguishable from a refusal, and only one of the two is safe
		// to act on. `failed` is one Retry away from the form and that press mints a second intent
		// against one that may already have succeeded — so the answer is to ask what became of the
		// intent, on the token this attempt already minted.
		const seen: unknown[] = [];
		const { actor, calls } = readyToSubmit({
			confirm: async () => {
				throw new Error('The connection was lost.');
			},
			resumeWith: async () => ({ kind: 'indeterminate' })
		});
		actor.subscribe((snapshot) => seen.push(snapshot.value));
		actor.send({ type: 'SUBMIT' });
		await settle();
		await settle();
		expect(actor.getSnapshot().matches({ indeterminate: 'unresolved' })).toBe(true);
		expect(seen).not.toContain('failed');
		expect(calls.resume).toEqual(['pi_1_secret_x']);
		expect(calls.quote).toHaveLength(1);
	});

	it('leaves a resume that could not be read unknown, and stops there', async () => {
		// this state exists for a donor who has already paid, so telling them the gift failed is
		// the one answer that is certainly wrong — and so is handing them a control. the outcome is
		// settled by the webhook (src/routes/api.stripe.webhook.ts, through
		// src/lib/server/donations/settle.ts), so the flow ends after the one automatic read.
		const { actor, calls } = harness({
			resume: { paymentToken: 'pi_3ds_secret_x' },
			resumeWith: async () => {
				throw new Error('The connection was lost.');
			}
		});
		await settle();
		expect(actor.getSnapshot().matches({ indeterminate: 'unresolved' })).toBe(true);
		expect(actor.getSnapshot().context.failure?.message).toBe('The connection was lost.');

		// no event moves this state, asserted over every event the machine declares rather than over
		// the ones a screen sends today, so a control wired here later fails this. the reports handled on
		// the root are accepted here too, and none of them takes a transition.
		for (const event of EVERY_EVENT) {
			actor.send(event);
			expect(actor.getSnapshot().matches({ indeterminate: 'unresolved' })).toBe(true);
		}
		expect(actor.getSnapshot().can({ type: 'RETRY' })).toBe(false);
		await settle();
		expect(actor.getSnapshot().matches({ indeterminate: 'unresolved' })).toBe(true);
		expect(calls.resume).toEqual(['pi_3ds_secret_x']);
		expect(calls.quote).toHaveLength(0);
	});
});

describe('the edges of the microdeposit window', () => {
	it('holds a deadline further out than the window to the window itself', async () => {
		// a deadline forty days out is a delay the ambient `setTimeout` coerces to a 32-bit
		// integer, which fires at 1ms and expires the gift of a donor whose microdeposits are
		// still in the post. Capping the delay at the window is what keeps the expiry a real
		// deadline rather than an immediate one.
		const fortyDays = 40 * 24 * 60 * 60 * 1000;
		const { actor, clock } = readyToSubmit({
			confirm: async () => ({ kind: 'awaiting_microdeposits', expiresAt: EPOCH + fortyDays })
		});
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().value).toBe('awaitingVerification');

		clock.advance(MICRODEPOSIT_WINDOW_MS - 1);
		expect(actor.getSnapshot().value).toBe('awaitingVerification');
		clock.advance(1);
		expect(actor.getSnapshot().value).toBe('verificationExpired');
	});

	it('refuses a deadline that cannot be Unix milliseconds and derives one instead', async () => {
		// a provider that reports seconds is the ordinary case, and a seconds value read as
		// milliseconds is a deadline in 1970 — the delay computes to zero and the donor is told to
		// start over while their microdeposits are on their way.
		const { actor, clock } = readyToSubmit({
			confirm: async () => ({
				kind: 'awaiting_microdeposits',
				expiresAt: Math.floor((EPOCH + MICRODEPOSIT_WINDOW_MS) / 1000)
			})
		});
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().context.verificationDeadline).toBe(EPOCH + MICRODEPOSIT_WINDOW_MS);

		clock.advance(0);
		expect(actor.getSnapshot().value).toBe('awaitingVerification');
	});
});

describe('a quote that cannot be stated', () => {
	it('refuses to put a garbled total on the screen that asks the donor to authorize it', async () => {
		// the confirm screen is a claim about the money and nothing downstream measures it against
		// the intent again. A negative fee, a fractional minor unit, a total below the gift itself
		// or a token nothing can be confirmed with are all failures the donor is told about rather
		// than numbers that are rendered.
		const garbled: readonly Quote[] = [
			{ paymentToken: 'pi_1_secret_x', feeMinor: -1, totalMinor: 2606 },
			{ paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: -2606 },
			{ paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606.5 },
			{ paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2499 },
			{ paymentToken: '', feeMinor: 106, totalMinor: 2606 }
		];
		for (const quote of garbled) {
			const { actor, calls } = readyToSubmit({ quote: async () => quote });
			actor.send({ type: 'SUBMIT' });
			await settle();
			expect(actor.getSnapshot().value).toBe('failed');
			expect(calls.confirm).toHaveLength(0);
		}
	});

	it('names the offending value and where to fix it, because the integrator has no console', async () => {
		// CLAUDE.md: a 4xx body is read by an AI agent rather than by a human at a console, so the
		// sentence has to name what was wrong. A form that fails silently here is
		// indistinguishable from a nonprofit having a bad month.
		const { actor } = readyToSubmit({
			quote: async () => ({ paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2499 })
		});
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().context.failure?.fix).toContain('totalMinor');
	});
});

describe('a port that never answers', () => {
	it('gives up on a quote, because nothing was authorized to abandon', async () => {
		// a promise that never settles otherwise leaves a donation form spinning on a stranger's
		// page with no way out of it. The mint can be abandoned safely — nothing was authorized —
		// so this is one of the two ports the machine owns a timeout for.
		const { actor, clock } = readyToSubmit({ quote: neverAnswers });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().value).toBe('quoting');

		clock.advance(PORT_TIMEOUT_MS);
		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure?.fix).toContain('can be made again');
	});

	it('gives up on a resume read and calls the result unknown rather than failed', async () => {
		// the read can be abandoned, but its subject cannot: the intent named by the token in the
		// URL was never read, so its state is still unknown and must not be assumed either way.
		const { actor, clock } = harness({
			resume: { paymentToken: 'pi_3ds_secret_x' },
			resumeWith: neverAnswers
		});
		await settle();
		expect(actor.getSnapshot().value).toBe('resuming');

		clock.advance(PORT_TIMEOUT_MS);
		expect(actor.getSnapshot().matches({ indeterminate: 'unresolved' })).toBe(true);
	});

	it('waits on a confirmation for as long as it takes, having no timeout at all', async () => {
		// the absence is the point and it is asserted so nobody adds one. Giving up on a
		// confirmation tells nobody whether the charge landed, and a timeout that routed anywhere
		// would be that unknown wearing a decision. The answer to an unanswered confirmation is
		// `indeterminate`, which the port reaches by rejecting or by saying so.
		const { actor, clock } = readyToSubmit({ confirm: neverAnswers });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().value).toBe('confirming');

		clock.advance(PORT_TIMEOUT_MS * 10);
		expect(actor.getSnapshot().value).toBe('confirming');
	});
});

describe('a config the wire mangled', () => {
	it('keeps the form alive when no rule was published for the rail the donor picked', () => {
		// `feeRules` is untrusted JSON keyed by rail and the type saying every rail has a rule does
		// not make the response carry one. A throw inside an assign stops the actor, and a stopped
		// actor is a donation form frozen on the payment step with a live-looking button on it.
		const { actor } = readyToSubmit({
			config: {
				...CONFIG,
				currencies: [
					{
						...CONFIG.currencies[0],
						feeRules: {
							ach: { percent: 0.008, fixedMinor: 0 },
							apple_pay: { percent: 0.029, fixedMinor: 30 },
							google_pay: { percent: 0.029, fixedMinor: 30 },
							paypal: { percent: 0.0349, fixedMinor: 49 },
							venmo: { percent: 0.0349, fixedMinor: 49 },
							daf: { percent: 0.029, fixedMinor: 0, roundUpMinor: 100 },
							crypto: { percent: 0.01, fixedMinor: 0 },
							stock: { percent: 0, fixedMinor: 0 },
							ira_qcd: { percent: 0, fixedMinor: 0 }
						} as FeeRules
					}
				]
			}
		});
		expect(actor.getSnapshot().status).toBe('active');
		expect(actor.getSnapshot().value).toBe('give');
		expect(actor.getSnapshot().context.estimate).toBeNull();
	});
});

describe('a payment surface that never came up', () => {
	// the defect this exists for: the provider's fields cannot complete their mount, so the
	// donor sits in front of a form with no card fields on it and nothing anywhere says so. it
	// reaches the same `failed` state a refusal reaches — there is no second error path — and it
	// carries the sentence and the fix the adapter wrote, because a form that cannot take a payment
	// is an integrator's problem as much as a donor's.
	it('stops the amount step on the failure the payment surface reported', () => {
		const { actor } = harness();
		actor.send({
			type: 'PAYMENT_UNAVAILABLE',
			failure: { message: 'The payment fields could not be shown.', fix: 'Check the key.' }
		});

		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure).toEqual({
			message: 'The payment fields could not be shown.',
			fix: 'Check the key.'
		});
	});

	it('stops the review step on it too, where the missing fields are what the donor is looking at', () => {
		const { actor } = readyToSubmit();
		actor.send({
			type: 'PAYMENT_UNAVAILABLE',
			failure: { message: 'The payment fields could not be shown.' }
		});

		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure).toEqual({
			message: 'The payment fields could not be shown.'
		});
	});

	// the report arrives whenever the provider's script gets around to it, and nothing about it is
	// synchronised with the flow. Past the press there is an intent at the processor and possibly a
	// charge against it, and "the fields never loaded" is not an answer to what happened to that
	// money — the states that own a confirmation are the only ones allowed to end it.
	it('is ignored once a gift has been submitted, because it says nothing about the money', async () => {
		const { actor } = readyToSubmit({ quote: neverAnswers });
		actor.send({ type: 'SUBMIT' });
		await settle();
		actor.send({
			type: 'PAYMENT_UNAVAILABLE',
			failure: { message: 'The payment fields could not be shown.' }
		});

		expect(actor.getSnapshot().value).toBe('quoting');
		expect(actor.getSnapshot().context.failure).toBeNull();
	});
});

describe('a repeating gift no processor still up can take', () => {
	const FUND_CONFIG: FormConfig = {
		...CONFIG,
		providers: [...CONFIG.providers, { name: 'chariot', publishableKey: 'cid_x' }],
		paymentMethods: ['card', 'daf']
	};

	/** the review step of a monthly gift, $25 unless given, with the details behind it filled in. */
	function monthlyAtGive(config: FormConfig = FUND_CONFIG, amountMinor = 2500) {
		const h = harness({ config });
		h.actor.send({ type: 'SET_AMOUNT', amountMinor });
		h.actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
		h.actor.send({ type: 'CONTINUE' });
		h.actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		h.actor.send({ type: 'CONTINUE' });
		return h;
	}

	// the card down and a fund up is a gift the donor can still make, once: the dead end is for a
	// form with no way to pay at all, which `PAYMENT_UNAVAILABLE` reports.
	it('keeps the donor on the review step and offers the gift as one-time instead', () => {
		const { actor } = monthlyAtGive();
		actor.send({ type: 'REPEATING_UNAVAILABLE', up: ['daf'] });

		expect(actor.getSnapshot().value).toBe('give');
		expect(oneTimeIsOfferedInstead(actor.getSnapshot())).toBe(true);
		expect(fundIsOffered(actor.getSnapshot())).toBe(false);
	});

	it('makes the gift one-time on the donor’s press and offers the one-time rails', () => {
		const { actor } = monthlyAtGive({
			...FUND_CONFIG,
			paymentMethods: ['card', 'daf', 'venmo']
		});
		actor.send({ type: 'REPEATING_UNAVAILABLE', up: ['daf'] });
		actor.send({ type: 'MAKE_ONE_TIME' });

		const snapshot = actor.getSnapshot();
		expect(snapshot.value).toBe('give');
		expect(snapshot.context.fv?.frequency).toBe('one_time');
		expect(snapshot.context.draft.frequency).toBe('one_time');
		expect(oneTimeIsOfferedInstead(snapshot)).toBe(false);
		expect(fundIsOffered(snapshot)).toBe(true);
		expect(venmoIsOffered(snapshot)).toBe(true);
	});

	it.each([
		['keeps the donor on a method that is still up', ['daf', 'venmo', 'paypal'], 'paypal'],
		[
			'moves the donor off a method that is down, to the first that is up',
			['venmo', 'daf'],
			'venmo'
		]
	] as const)('%s', (_, up, method) => {
		const { actor } = monthlyAtGive({
			...FUND_CONFIG,
			paymentMethods: ['venmo', 'daf', 'paypal', 'card']
		});
		expect(pickedMethod(actor.getSnapshot().context)).toBe('paypal');
		actor.send({ type: 'REPEATING_UNAVAILABLE', up });
		actor.send({ type: 'MAKE_ONE_TIME' });

		expect(pickedMethod(actor.getSnapshot().context)).toBe(method);
		expect(actor.getSnapshot().context.payerDraft.method).toBe(method);
	});

	// a fund grants whole dollars, so its window would open on less than the review step states.
	it('moves a gift with cents past a fund, to a method that takes it', () => {
		const { actor } = monthlyAtGive(
			{ ...FUND_CONFIG, paymentMethods: ['card', 'daf', 'venmo'] },
			2550
		);
		actor.send({ type: 'REPEATING_UNAVAILABLE', up: ['daf', 'venmo'] });
		actor.send({ type: 'MAKE_ONE_TIME' });

		const { value, context } = actor.getSnapshot();
		expect(value).toBe('give');
		expect(context.payerDraft.method).toBe('venmo');
		expect(context.fv).toMatchObject({ amountMinor: 2550, frequency: 'one_time' });
	});

	it('sends a gift with cents back to the first step where only a fund is up', () => {
		const { actor } = monthlyAtGive(FUND_CONFIG, 2550);
		actor.send({ type: 'REPEATING_UNAVAILABLE', up: ['daf'] });
		actor.send({ type: 'MAKE_ONE_TIME' });

		const { value, context } = actor.getSnapshot();
		expect(value).toBe('amount');
		expect(pickedMethod(context)).toBe('daf');
		expect(context.draft).toMatchObject({ amountMinor: 2550, frequency: 'one_time' });
	});

	it('takes no such press while a repeating gift can still be paid', () => {
		const { actor } = monthlyAtGive();
		actor.send({ type: 'MAKE_ONE_TIME' });

		expect(actor.getSnapshot().context.fv?.frequency).toBe('monthly');
		expect(oneTimeIsOfferedInstead(actor.getSnapshot())).toBe(false);
	});

	// heard wherever it arrives, because the processors fail on their own schedule and the donor may
	// commit to a repeating gift after the report rather than before it.
	it('offers it on a repeating gift committed after the report arrived', () => {
		const h = harness({ config: FUND_CONFIG });
		h.actor.send({ type: 'REPEATING_UNAVAILABLE', up: ['daf'] });
		expect(oneTimeIsOfferedInstead(h.actor.getSnapshot())).toBe(false);

		h.actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
		h.actor.send({ type: 'GO_TO_STEP', step: 'details' });
		h.actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		h.actor.send({ type: 'CONTINUE' });
		expect(oneTimeIsOfferedInstead(h.actor.getSnapshot())).toBe(true);
	});
});

describe('a method the processor says this donor cannot use', () => {
	const COIN = { coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'btc', memoRequired: false };
	const NO_VENMO: CheckoutEvent = { type: 'RULE_OUT', ruledOut: { venmo: ['one_time'] } };
	const NO_REPEAT: CheckoutEvent = { type: 'RULE_OUT', ruledOut: { paypal: ['monthly'] } };
	const NO_PAYPAL: CheckoutEvent = {
		type: 'RULE_OUT',
		ruledOut: { paypal: ['one_time', 'monthly'], venmo: ['one_time'] }
	};
	const listing = (...paymentMethods: PaymentMethod[]): HarnessOptions => ({
		config: { ...CONFIG, paymentMethods }
	});
	const picked = ({ actor }: ReturnType<typeof harness>) =>
		pickedMethod(actor.getSnapshot().context);
	const reviewing = ({ actor }: ReturnType<typeof harness>) => {
		const { value, context } = actor.getSnapshot();
		return [value, context.payerDraft.method];
	};
	/** the review step of a gift made monthly on the way through the first step. */
	const reviewedMonthly = (options: HarnessOptions) => {
		const h = readyToSubmit(options);
		h.actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		h.actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
		h.actor.send({ type: 'GO_TO_STEP', step: 'give' });
		return h;
	};

	it('gives the first step to the next one in the form’s order, and is not picked again', () => {
		const h = harness(listing('venmo', 'apple_pay', 'daf', 'card'));
		expect(picked(h)).toBe('venmo');

		h.actor.send(NO_VENMO);
		expect(picked(h)).toBe('daf');

		h.actor.send({ type: 'PICK_METHOD', method: 'venmo' });
		expect(picked(h)).toBe('daf');
	});

	it.each([
		['the donor picked none', undefined],
		['the donor picked it', 'venmo']
	] as const)('moves the review step and its fee where %s', (_, method) => {
		const h = readyToSubmit({
			...listing('venmo', 'ach', 'card'),
			...(method === undefined ? {} : { method })
		});
		expect(reviewing(h)).toEqual(['give', 'venmo']);

		h.actor.send(NO_VENMO);

		expect(reviewing(h)).toEqual(['give', 'ach']);
		expect(h.actor.getSnapshot().context.estimate).toEqual({ feeMinor: 21, totalMinor: 2521 });
	});

	it('passes over a method whose limit the amount is past', () => {
		const [usd] = CONFIG.currencies;
		const limited = { ...usd, methods: { venmo: {}, paypal: { maxTotalMinor: 2000 }, card: {} } };
		const h = readyToSubmit({
			config: { ...CONFIG, currencies: [limited], paymentMethods: ['venmo', 'paypal', 'card'] }
		});
		h.actor.send(NO_VENMO);
		expect(reviewing(h)).toEqual(['give', 'card']);
	});

	it('leaves a donor on the method they picked where another is ruled out', () => {
		const h = readyToSubmit({ ...listing('venmo', 'ach', 'card'), method: 'card' });
		h.actor.send(NO_VENMO);
		expect(reviewing(h)).toEqual(['give', 'card']);
	});

	it('hands back a press still held for the security check, and mints on the next one', async () => {
		const h = reviewed(listing('venmo', 'card'));
		h.actor.send({ type: 'SUBMIT' });
		expect(h.actor.getSnapshot().value).toBe('holding');

		h.actor.send(NO_VENMO);
		h.actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_ready' });
		await settle();
		expect(reviewing(h)).toEqual(['give', 'card']);
		expect(h.calls.quote).toHaveLength(0);

		h.actor.send({ type: 'SUBMIT' });
		await settle();
		expect(h.calls.quote.map((request) => request.method)).toEqual(['card']);
	});

	it('changes nothing about an order in flight, and moves the donor once it is over', async () => {
		let refuse: (error: Error) => void = () => {};
		const h = readyToSubmit({
			...listing('venmo', 'card'),
			quote: () => new Promise((_, reject) => (refuse = reject))
		});
		h.actor.send({ type: 'SUBMIT' });

		h.actor.send(NO_VENMO);
		expect(reviewing(h)).toEqual(['quoting', 'venmo']);
		expect(h.actor.getSnapshot().context.payer?.method).toBe('venmo');

		refuse(new Error('This gift was refused.'));
		await settle();
		h.actor.send({ type: 'RETRY' });
		expect(reviewing(h)).toEqual(['give', 'card']);
	});

	it('passes over a method that does not take the currency the donor gives in', () => {
		const [usd] = CONFIG.currencies;
		const h = harness({
			config: {
				...CONFIG,
				currencies: [usd, { ...usd, code: 'EUR' }],
				paymentMethods: ['paypal', 'ach', 'card']
			}
		});
		h.actor.send({ type: 'SET_CURRENCY', currency: 'EUR' });
		h.actor.send(NO_PAYPAL);
		expect(picked(h)).toBe('card');
	});

	describe('with cents in the amount, which a fund does not take', () => {
		/** a $25.50 gift with the details filled in, `answer` landing on the details or review step. */
		const answeredOn = (
			step: 'details' | 'give',
			answer: CheckoutEvent,
			frequency: Frequency,
			...paymentMethods: PaymentMethod[]
		) => {
			const h = harness(listing(...paymentMethods));
			h.actor.send({ type: 'SET_AMOUNT', amountMinor: 2550 });
			h.actor.send({ type: 'SET_FREQUENCY', frequency });
			h.actor.send({ type: 'CONTINUE' });
			h.actor.send({
				type: 'SET_CONTACT',
				email: 'donor@example.org',
				firstName: 'Ada',
				lastName: 'Lovelace'
			});
			if (step === 'details') h.actor.send(answer);
			h.actor.send({ type: 'CONTINUE' });
			if (step === 'give') h.actor.send(answer);
			return h;
		};

		it('moves past the fund to a method that takes them', () => {
			const h = answeredOn('give', NO_VENMO, 'one_time', 'venmo', 'daf', 'card');
			expect(reviewing(h)).toEqual(['give', 'card']);
		});

		it.each(['give', 'details'] as const)(
			'goes back to the first step where a fund is all that is left, answered on %s',
			(step) => {
				const h = answeredOn(step, NO_VENMO, 'one_time', 'venmo', 'daf');
				expect(h.actor.getSnapshot().value).toBe('amount');
				expect(picked(h)).toBe('daf');
			}
		);

		// a fund repeats nothing, so the review step's offer comes before any word about cents.
		it('stays for the one-time offer where no method left repeats', () => {
			const h = answeredOn('give', NO_REPEAT, 'monthly', 'daf', 'paypal');
			expect(h.actor.getSnapshot().value).toBe('give');
		});
	});

	it('tries again on the one-time offer where no method left repeats', async () => {
		const h = reviewedMonthly(listing('paypal'));
		h.actor.send(NO_REPEAT);
		h.actor.send({ type: 'REPEATING_UNAVAILABLE', up: ['paypal'] });
		h.actor.send({ type: 'CHALLENGE_UNAVAILABLE', failure: { message: 'It did not load.' } });
		h.actor.send({ type: 'RETRY' });

		expect(h.actor.getSnapshot().value).toBe('give');
	});

	it('counts in the coin where crypto is all that is left', () => {
		const h = harness({
			config: { ...CONFIG, paymentMethods: ['venmo', 'crypto'], coins: [COIN] }
		});
		h.actor.send(NO_VENMO);
		expect(picked(h)).toBe('crypto');
		expect(h.actor.getSnapshot().context.draft.unit).toEqual({ kind: 'coin', coin: 'btc' });
	});

	it('is passed over for a repeating gift alone where that is all it cannot take', () => {
		const h = reviewedMonthly({ ...listing('paypal', 'card'), method: 'paypal' });
		expect(reviewing(h)).toEqual(['give', 'paypal']);

		h.actor.send(NO_REPEAT);
		expect(reviewing(h)).toEqual(['give', 'card']);

		h.actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		h.actor.send({ type: 'SET_FREQUENCY', frequency: 'one_time' });
		expect(picked(h)).toBe('paypal');
	});

	it('keeps the donor on the method they picked, offered once, where nothing else repeats', () => {
		const h = reviewedMonthly({ ...listing('daf', 'paypal'), method: 'paypal' });
		h.actor.send(NO_REPEAT);
		h.actor.send({ type: 'REPEATING_UNAVAILABLE', up: ['daf', 'paypal'] });
		expect(oneTimeIsOfferedInstead(h.actor.getSnapshot())).toBe(true);

		h.actor.send({ type: 'MAKE_ONE_TIME' });
		expect(reviewing(h)).toEqual(['give', 'paypal']);
	});

	// the card can fail before PayPal answers, so the methods reported left can still name Venmo.
	it('makes a repeating gift one-time on a method that was not ruled out since', () => {
		const h = reviewedMonthly(listing('card', 'venmo', 'daf'));
		h.actor.send({ type: 'REPEATING_UNAVAILABLE', up: ['venmo', 'daf'] });
		h.actor.send(NO_VENMO);

		h.actor.send({ type: 'MAKE_ONE_TIME' });
		expect(reviewing(h)).toEqual(['give', 'daf']);
	});

	it('mints nothing where every method is ruled out, and tries again from the first step', async () => {
		const h = readyToSubmit(listing('paypal', 'venmo'));
		h.actor.send(NO_PAYPAL);
		h.actor.send({ type: 'SUBMIT' });
		await settle();

		expect(h.actor.getSnapshot().value).toBe('failed');
		expect(h.actor.getSnapshot().context.failure?.message).toContain('nothing was charged');
		expect(h.calls.quote).toHaveLength(0);

		h.actor.send({ type: 'RETRY' });
		expect(h.actor.getSnapshot().value).toBe('amount');
	});
});

describe('where a Try again lands', () => {
	// `failed` is reachable from every step there is, because a payment surface or a challenge that
	// reports it will never come up reports whenever its own script gets around to it. one target
	// for all of them puts a donor who never chose an amount in front of a Donate button, so the
	// retry goes to the earliest step whose decisions are still incomplete. an amount chosen and not
	// yet committed is one of those.
	it('sends a donor who never left the first step back to it', () => {
		const { actor } = harness();
		actor.send({
			type: 'CHALLENGE_UNAVAILABLE',
			failure: { message: 'The security check could not be shown.' }
		});
		actor.send({ type: 'RETRY' });

		expect(actor.getSnapshot().value).toBe('amount');
	});

	it('sends a donor who went back and emptied the amount to the first step', () => {
		const { actor } = readyToSubmit();
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		actor.send({ type: 'CLEAR_AMOUNT' });
		actor.send({
			type: 'CHALLENGE_UNAVAILABLE',
			failure: { message: 'The security check could not be shown.' }
		});
		actor.send({ type: 'RETRY' });

		expect(actor.getSnapshot().value).toBe('amount');
	});

	it('sends a donor who went back and changed the currency to the first step', () => {
		const [usd] = CONFIG.currencies;
		const { actor } = readyToSubmit({
			config: { ...CONFIG, currencies: [usd, { ...usd, code: 'EUR' }] }
		});
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		actor.send({ type: 'SET_CURRENCY', currency: 'EUR' });
		actor.send({
			type: 'CHALLENGE_UNAVAILABLE',
			failure: { message: 'The security check could not be shown.' }
		});
		actor.send({ type: 'RETRY' });

		expect(actor.getSnapshot().value).toBe('amount');
	});

	it('sends a donor who has a gift but no details back to the details step', () => {
		const { actor } = atDetails();
		actor.send({
			type: 'PAYMENT_UNAVAILABLE',
			failure: { message: 'The payment fields could not be shown.' }
		});
		actor.send({ type: 'RETRY' });

		expect(actor.getSnapshot().value).toBe('details');
		expect(actor.getSnapshot().context.fv).toEqual({
			amountMinor: 2500,
			frequency: 'one_time',
			programId: null
		});
	});

	it('sends a donor who answered both back to the review step, which is the ordinary case', async () => {
		const { actor } = readyToSubmit({
			quote: async () => {
				throw new Error('This gift was refused.');
			}
		});
		actor.send({ type: 'SUBMIT' });
		await settle();
		actor.send({ type: 'RETRY' });

		expect(actor.getSnapshot().value).toBe('give');
		expect(actor.getSnapshot().context.payerDraft.email).toBe('donor@example.org');
	});
});

describe('a press made before the challenge has minted a token', () => {
	// the solve and the widget both answer in the background, and a donor quicker than either would
	// otherwise send no token and be refused `challenge_failed` for nothing they did.
	it('holds the press on the review step and sends it once a token lands', async () => {
		const { actor, calls } = reviewed();
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(actor.getSnapshot().matches('holding')).toBe(true);
		expect(calls.quote).toHaveLength(0);

		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_late' });
		await settle();

		expect(calls.quote).toHaveLength(1);
		expect(calls.quote[0]?.turnstileToken).toBe('tk_late');
	});

	it('sends at once where a token is already held', async () => {
		const { actor, calls } = reviewed();
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_x' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote).toHaveLength(1);
	});

	// a token is valid once, so the one a refused send carried is no token for the next press.
	it('holds a press whose only token was spent by the send before it', async () => {
		const { actor, calls } = reviewed({
			quote: () => Promise.reject(Object.assign(new Error('x'), { code: 'challenge_failed' }))
		});
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_spent' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		actor.send({ type: 'RETRY' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote).toHaveLength(1);
		expect(actor.getSnapshot().matches('holding')).toBe(true);
	});

	it('ends on the failure the challenge reports while the press is held', () => {
		const { actor, calls } = reviewed();
		actor.send({ type: 'SUBMIT' });
		actor.send({
			type: 'CHALLENGE_UNAVAILABLE',
			failure: { message: 'The security check could not be shown.', fix: 'Check the sitekey.' }
		});

		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure?.message).toBe(
			'The security check could not be shown.'
		);
		expect(calls.quote).toHaveLength(0);
	});

	// a visitor solving a puzzle takes as long as it takes, so the wait does not run out under them;
	// it runs again from when the puzzle is put away without a token.
	it('waits as long as the donor is solving an interactive challenge, then sends', async () => {
		const { actor, calls, clock } = reviewed();
		actor.send({ type: 'SUBMIT' });
		actor.send({ type: 'SET_CHALLENGE_INTERACTIVE', interactive: true });
		clock.advance(PORT_TIMEOUT_MS * 3);

		expect(actor.getSnapshot().value).toBe('holding');
		expect(actor.getSnapshot().context.challengeInteractive).toBe(true);

		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_solved' });
		await settle();

		expect(calls.quote[0]?.turnstileToken).toBe('tk_solved');
		expect(actor.getSnapshot().context.challengeInteractive).toBe(false);
	});

	it('runs the wait again from when the challenge leaves interactive mode without a token', () => {
		const { actor, clock } = reviewed();
		actor.send({ type: 'SUBMIT' });
		actor.send({ type: 'SET_CHALLENGE_INTERACTIVE', interactive: true });
		clock.advance(PORT_TIMEOUT_MS * 2);
		actor.send({ type: 'SET_CHALLENGE_INTERACTIVE', interactive: false });
		clock.advance(PORT_TIMEOUT_MS - 1);
		expect(actor.getSnapshot().value).toBe('holding');

		clock.advance(1);
		expect(actor.getSnapshot().value).toBe('failed');
	});

	it('ends on a failure, with nothing sent, where no token arrives in time', () => {
		const { actor, calls, clock } = reviewed();
		actor.send({ type: 'SUBMIT' });
		clock.advance(PORT_TIMEOUT_MS);

		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure?.message).toMatch(/nothing was charged/i);
		expect(calls.quote).toHaveLength(0);
	});
});

describe('the field a challenge token travels in', () => {
	it('sends it as `turnstileToken` where the config serves a sitekey', async () => {
		const { actor, calls } = readyToSubmit({ config: { ...CONFIG, turnstileSiteKey: '0x4AAA' } });
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_x' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote[0]?.turnstileToken).toBe('tk_x');
		expect(calls.quote[0]).not.toHaveProperty('altchaPayload');
	});

	// the endpoint verifies the field its own check reads and refuses the submission without it, so
	// a solved payload sent under the other name is a gift refused `challenge_failed`.
	it('sends it as `altchaPayload` where the config serves an ALTCHA challenge address', async () => {
		const config = { ...CONFIG, altchaChallengeUrl: '/api/v1/forms/form_123/challenge' };
		const { actor, calls } = readyToSubmit({ config });
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'eyJjaGFsbGVuZ2UiOnt9fQ==' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote[0]?.altchaPayload).toBe('eyJjaGFsbGVuZ2UiOnt9fQ==');
		expect(calls.quote[0]).not.toHaveProperty('turnstileToken');
	});
});

describe('an anti-abuse challenge that will never mint a token', () => {
	// the endpoint requires a token on every quote (`QuoteRequest.turnstileToken` in ./v1.ts), so a
	// challenge that cannot produce one is a form on which every press is refused after the donor
	// has filled the whole thing in. it ends where the payment surface's own report ends, and for
	// the same reason: nothing is authorized yet, so "this cannot be completed" is the whole truth.
	it('stops the details step on the failure the challenge reported', () => {
		const { actor } = atDetails();
		actor.send({
			type: 'CHALLENGE_UNAVAILABLE',
			failure: { message: 'The security check could not be shown.', fix: 'Check the sitekey.' }
		});

		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure).toEqual({
			message: 'The security check could not be shown.',
			fix: 'Check the sitekey.'
		});
	});

	// the widget is drawn on the details step and outlives a Back press, so the report can land here.
	it('stops the amount step too, where a donor who pressed Back is standing', () => {
		const { actor } = harness();
		actor.send({
			type: 'CHALLENGE_UNAVAILABLE',
			failure: { message: 'The security check could not be shown.' }
		});

		expect(actor.getSnapshot().value).toBe('failed');
	});

	// same as the payment surface's: past the press there is an intent at the processor, and the
	// challenge reporting on itself says nothing whatever about what happened to that money.
	it('is ignored once a gift has been submitted', async () => {
		const { actor } = readyToSubmit({ quote: neverAnswers });
		actor.send({ type: 'SUBMIT' });
		await settle();
		actor.send({
			type: 'CHALLENGE_UNAVAILABLE',
			failure: { message: 'The security check could not be shown.' }
		});

		expect(actor.getSnapshot().value).toBe('quoting');
		expect(actor.getSnapshot().context.failure).toBeNull();
	});

	// ignored where it lands is not the same as gone. the widget reports whenever its own script
	// gets around to it, so a report can arrive in the one window nothing may act on — and dropped
	// there it is never raised again, which leaves the donor pressing into the endpoint's own
	// `challenge_failed` with nothing on the card to explain it.
	it('holds a report that arrived mid-charge until the flow can answer it', async () => {
		const { actor, calls, clock } = readyToSubmit({ quote: neverAnswers });
		actor.send({ type: 'SUBMIT' });
		await settle();
		actor.send({
			type: 'CHALLENGE_UNAVAILABLE',
			failure: { message: 'The security check could not be shown.', fix: 'Check the sitekey.' }
		});

		// the charge is untouched: nothing about the challenge says what became of the intent.
		expect(actor.getSnapshot().value).toBe('quoting');
		expect(actor.getSnapshot().context.failure).toBeNull();
		expect(calls.quote).toHaveLength(1);

		// the quote's own deadline is what ends the wait here, and it reports its own failure.
		clock.advance(PORT_TIMEOUT_MS);
		await settle();
		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure?.message).not.toBe(
			'The security check could not be shown.'
		);

		// and the held report is delivered on the step the Try again lands on, before the donor can
		// press into a gift the endpoint would refuse for want of a token.
		actor.send({ type: 'RETRY' });

		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure).toEqual({
			message: 'The security check could not be shown.',
			fix: 'Check the sitekey.'
		});
		expect(calls.quote).toHaveLength(1);
	});

	// delivered once, and not again on the next step a donor reaches: the report is a thing that
	// happened rather than a state of the form, and a card that could not be got off would be a form
	// nobody can use after one report.
	it('delivers a held report once', async () => {
		const { actor, clock } = readyToSubmit({ quote: neverAnswers });
		actor.send({ type: 'SUBMIT' });
		await settle();
		actor.send({
			type: 'CHALLENGE_UNAVAILABLE',
			failure: { message: 'The security check could not be shown.' }
		});
		clock.advance(PORT_TIMEOUT_MS);
		await settle();
		actor.send({ type: 'RETRY' });

		expect(actor.getSnapshot().value).toBe('failed');

		actor.send({ type: 'RETRY' });

		expect(actor.getSnapshot().value).toBe('give');
	});
});

describe('a gift from a donor-advised fund', () => {
	const DAF_CONFIG: FormConfig = {
		...CONFIG,
		providers: [...CONFIG.providers, { name: 'chariot', publishableKey: 'cid_x' }],
		paymentMethods: ['card', 'daf']
	};

	/**
	 * the review step with a card picked and the fund's own button beside it, about to be pressed.
	 *
	 * the press is the fund's rail chosen and its window opened in one go, so nothing reports the
	 * rail ahead of it.
	 */
	function onFundRail(options: HarnessOptions = {}) {
		return readyToSubmit({ config: DAF_CONFIG, ...options });
	}

	const GRANT: Quote = { paymentToken: 'grant_1', feeMinor: 100, totalMinor: 2600 };

	// the fund's window is the authorization and the quote is the gift: the server creates the grant
	// in the same POST that mints the quote, so nothing is confirmed after it.
	it('sends the fund’s approval with the gift and confirms nothing after it', async () => {
		const { actor, calls } = onFundRail({ quote: () => Promise.resolve(GRANT) });
		actor.send({ type: 'OPEN_FUND' });
		expect(actor.getSnapshot().value).toBe('authorizing');
		expect(calls.quote).toHaveLength(0);

		actor.send({ type: 'FUND_APPROVED', authorizationId: 'wfs_1', authorizedMinor: 2600 });
		await settle();

		expect(calls.quote).toHaveLength(1);
		expect(calls.quote[0]).toMatchObject({
			method: 'daf',
			authorizationId: 'wfs_1',
			authorizedMinor: 2600
		});
		expect(calls.confirm).toHaveLength(0);
		expect(actor.getSnapshot().matches('processing')).toBe(true);
	});

	it('leaves the cause alone while the fund’s window is open, and sends the one it opened on', async () => {
		// the window is the authorization for the gift the review step stated, cause included.
		const { actor, calls } = onFundRail({
			config: {
				...CHOICE_CONFIG,
				providers: DAF_CONFIG.providers,
				paymentMethods: DAF_CONFIG.paymentMethods
			},
			quote: () => Promise.resolve(GRANT)
		});
		actor.send({ type: 'OPEN_FUND' });
		actor.send({ type: 'SET_PROGRAM', programId: 'prg_water' });
		expect(actor.getSnapshot().context.fv?.programId).toBeNull();

		actor.send({ type: 'FUND_APPROVED', authorizationId: 'wfs_1', authorizedMinor: 2600 });
		await settle();
		expect(calls.quote[0]).not.toHaveProperty('programId');
	});

	it('goes back to the review step with nothing sent when the window closes unapproved', async () => {
		const { actor, calls } = onFundRail();
		actor.send({ type: 'OPEN_FUND' });
		actor.send({ type: 'FUND_CLOSED' });
		await settle();

		expect(actor.getSnapshot().value).toBe('give');
		expect(calls.quote).toHaveLength(0);
	});

	// the fund's own button is pressed from wherever the donor's rail stood, and a window closed
	// unapproved leaves them standing there: a card picked in the inline fields is still the card the
	// Donate control spends, with nothing to pick again.
	it('puts the donor back on the rail they were on when the window closes unapproved', async () => {
		const { actor, calls } = onFundRail();
		actor.send({ type: 'OPEN_FUND' });
		expect(actor.getSnapshot().context.payerDraft.method).toBe('daf');
		actor.send({ type: 'FUND_CLOSED' });

		expect(actor.getSnapshot().context.payerDraft.method).toBe('card');
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote[0]?.method).toBe('card');
	});

	// the server answers a repeated session with the grant it already holds, so an answer that never
	// arrived is sent again on the same approval rather than asked of the donor a second time — and
	// sent on a token minted after the one the first send spent.
	it('resends the same approval on a fresh token after a send that did not land', async () => {
		let answer: () => Promise<Quote> = () =>
			Promise.reject({
				message: 'This gift was not started.',
				fix: 'POST unreachable.',
				unanswered: true
			});
		const { actor, calls } = onFundRail({ quote: () => answer() });
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'first' });
		actor.send({ type: 'OPEN_FUND' });
		actor.send({ type: 'FUND_APPROVED', authorizationId: 'wfs_1', authorizedMinor: 2600 });
		await settle();
		expect(actor.getSnapshot().value).toBe('failed');

		answer = () => Promise.resolve(GRANT);
		actor.send({ type: 'RETRY' });
		await settle();
		expect(calls.quote).toHaveLength(1);

		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'second' });
		await settle();
		expect(calls.quote).toHaveLength(2);
		expect(calls.quote[1]).toMatchObject({
			authorizationId: 'wfs_1',
			authorizedMinor: 2600,
			turnstileToken: 'second'
		});
		expect(actor.getSnapshot().matches('processing')).toBe(true);
	});

	it('keeps the approval through a send that timed out', async () => {
		let answer: () => Promise<Quote> = neverAnswers;
		const { actor, calls, clock } = onFundRail({ quote: () => answer() });
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'first' });
		actor.send({ type: 'OPEN_FUND' });
		actor.send({ type: 'FUND_APPROVED', authorizationId: 'wfs_1', authorizedMinor: 2600 });
		clock.advance(PORT_TIMEOUT_MS);
		await settle();
		expect(actor.getSnapshot().value).toBe('failed');

		answer = () => Promise.resolve(GRANT);
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'second' });
		actor.send({ type: 'RETRY' });
		await settle();
		expect(calls.quote[1]?.authorizationId).toBe('wfs_1');
		expect(actor.getSnapshot().matches('processing')).toBe(true);
	});

	// the answers worth sending the same approval to again: the processor faulted, the token was
	// refused, or nothing answered. every other refusal answers the same approval the same way, so a
	// Try again that resent it would be a donor pressing into the same refusal forever.
	it.each([
		['the processor faulted', { code: 'payments_unavailable', message: 'The processor faulted.' }],
		[
			'the challenge was refused',
			{ code: 'challenge_failed', message: 'The check did not clear.' }
		],
		['nothing answered', { message: 'This gift was not started.', unanswered: true }]
	])('keeps the approval for a Try again when %s', async (_label, refusal) => {
		const { actor } = onFundRail({ quote: () => Promise.reject(refusal) });
		actor.send({ type: 'OPEN_FUND' });
		actor.send({ type: 'FUND_APPROVED', authorizationId: 'wfs_1', authorizedMinor: 2600 });
		await settle();
		expect(actor.getSnapshot().value).toBe('failed');

		actor.send({ type: 'RETRY' });

		expect(actor.getSnapshot().value).toBe('resending');
		expect(actor.getSnapshot().context.authorization?.authorizationId).toBe('wfs_1');
	});

	it.each([
		['the approval expired', { code: 'daf_authorization_expired', message: 'Expired.' }],
		['the fund declined', { code: 'daf_grant_declined', message: 'Declined.' }],
		[
			'the approved amount is outside the form’s range',
			{ message: 'The amount is above this form’s maximum.' }
		],
		[
			'the approval could not be found',
			{ message: 'That approval could not be found.', fix: 'POST answered 404.' }
		],
		['payments are not configured', { code: 'payments_not_configured', message: 'Not set up.' }],
		['the form is retired', { code: 'form_retired', message: 'Retired.' }],
		['the form is unpublished', { code: 'form_not_published', message: 'Unpublished.' }],
		['the server faulted', { message: 'Something went wrong.', fix: 'POST answered 500.' }]
	])('spends the approval and returns to the fund’s button when %s', async (_label, refusal) => {
		const { actor, calls } = onFundRail({ quote: () => Promise.reject(refusal) });
		actor.send({ type: 'OPEN_FUND' });
		actor.send({ type: 'FUND_APPROVED', authorizationId: 'wfs_1', authorizedMinor: 2600 });
		await settle();
		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.authorization).toBeNull();

		actor.send({ type: 'RETRY' });

		expect(actor.getSnapshot().value).toBe('give');
		expect(fundIsOffered(actor.getSnapshot())).toBe(true);
		expect(calls.quote).toHaveLength(1);
	});

	it('spends the approval on an answer that is not a grant', async () => {
		const { actor } = onFundRail({
			quote: () => Promise.resolve({ paymentToken: 'grant_1', feeMinor: -1, totalMinor: 2600 })
		});
		actor.send({ type: 'OPEN_FUND' });
		actor.send({ type: 'FUND_APPROVED', authorizationId: 'wfs_1', authorizedMinor: 2600 });
		await settle();
		expect(actor.getSnapshot().value).toBe('failed');

		actor.send({ type: 'RETRY' });

		expect(actor.getSnapshot().value).toBe('give');
	});

	// the grant may have been created before the answer was lost, so the donor is not told nothing
	// happened — and the resend is safe to press, because the server answers it with the grant it holds.
	it.each([
		['the processor faulted', { code: 'payments_unavailable', message: 'The processor faulted.' }],
		['nothing answered', { message: 'This gift was not started.', unanswered: true }]
	])('tells the donor their fund may already have the request when %s', async (_label, refusal) => {
		const { actor } = onFundRail({ quote: () => Promise.reject(refusal) });
		actor.send({ type: 'OPEN_FUND' });
		actor.send({ type: 'FUND_APPROVED', authorizationId: 'wfs_1', authorizedMinor: 2600 });
		await settle();

		expect(actor.getSnapshot().context.failure?.message).toMatch(/fund may already have/i);
	});

	it('tells the donor their fund may already have the request when the send timed out', async () => {
		const { actor, clock } = onFundRail({ quote: neverAnswers });
		actor.send({ type: 'OPEN_FUND' });
		actor.send({ type: 'FUND_APPROVED', authorizationId: 'wfs_1', authorizedMinor: 2600 });
		clock.advance(PORT_TIMEOUT_MS);
		await settle();

		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure?.message).toMatch(/fund may already have/i);
	});

	it('keeps saying so when no fresh token arrives to send the approval again', async () => {
		const { actor, clock } = onFundRail({
			quote: () => Promise.reject({ message: 'This gift was not started.', unanswered: true })
		});
		actor.send({ type: 'OPEN_FUND' });
		actor.send({ type: 'FUND_APPROVED', authorizationId: 'wfs_1', authorizedMinor: 2600 });
		await settle();
		actor.send({ type: 'RETRY' });
		clock.advance(PORT_TIMEOUT_MS);
		await settle();

		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure?.message).toMatch(/fund may already have/i);
		expect(actor.getSnapshot().context.authorization?.authorizationId).toBe('wfs_1');
	});

	// off the fund's rail a processor fault is still the ordinary sentence: nothing was charged.
	it('keeps the ordinary sentence for a processor fault on a card', async () => {
		const { actor } = readyToSubmit({
			config: DAF_CONFIG,
			quote: () =>
				Promise.reject({ code: 'payments_unavailable', message: 'The processor faulted.' })
		});
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(actor.getSnapshot().context.failure?.message).toBe('The processor faulted.');
	});

	// an approval the fund gave too long before the grant was created cannot be sent again: the
	// donor approves again in the fund's window, which the review step's fund button reopens.
	it('tells the donor their fund’s approval expired and lets them approve again', async () => {
		let answer: () => Promise<Quote> = () =>
			Promise.reject({
				code: 'daf_authorization_expired',
				message: 'Grant session wfs_1 is past its window.',
				fix: 'Open the fund window again.'
			});
		const { actor, calls } = onFundRail({ quote: () => answer() });
		actor.send({ type: 'OPEN_FUND' });
		actor.send({ type: 'FUND_APPROVED', authorizationId: 'wfs_1', authorizedMinor: 2600 });
		await settle();

		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure?.message).toMatch(/approval .*expired/i);

		actor.send({ type: 'RETRY' });
		expect(actor.getSnapshot().value).toBe('give');
		expect(actor.getSnapshot().context.authorization).toBeNull();

		answer = () => Promise.resolve(GRANT);
		actor.send({ type: 'OPEN_FUND' });
		actor.send({ type: 'FUND_APPROVED', authorizationId: 'wfs_2', authorizedMinor: 2600 });
		await settle();
		expect(calls.quote[1]?.authorizationId).toBe('wfs_2');
		expect(actor.getSnapshot().matches('processing')).toBe(true);
	});

	// the fund's own reason, as the server carried it, and marked as the rail's: the donor settles it
	// with the fund or a different amount, beside the fund's button on the step a retry lands on.
	it('carries the fund’s reason for refusing the grant as the rail’s refusal', async () => {
		const { actor } = onFundRail({
			quote: () =>
				Promise.reject({
					code: 'daf_grant_declined',
					message: 'Your fund requires grants of at least $50.'
				})
		});
		actor.send({ type: 'OPEN_FUND' });
		actor.send({ type: 'FUND_APPROVED', authorizationId: 'wfs_1', authorizedMinor: 2600 });
		await settle();

		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure).toEqual({
			message: 'Your fund requires grants of at least $50.',
			refusedByRail: true
		});
	});

	// a fund's grant repeats nowhere this deployment can match, so a press on the fund's button is
	// never taken on a repeating gift — the button is not drawn there (`fundIsOffered`), and a stale
	// one pressed anyway opens nothing.
	it('takes no press of the fund’s button on a repeating gift', () => {
		const { actor, calls } = onFundRail();
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
		actor.send({ type: 'GO_TO_STEP', step: 'give' });

		actor.send({ type: 'OPEN_FUND' });

		expect(actor.getSnapshot().value).toBe('give');
		expect(actor.getSnapshot().context.payerDraft.method).toBe('card');
		expect(calls.quote).toHaveLength(0);
	});

	// a token minted before the window may expire while the donor is in it, and the widget replaces
	// it on its own — so the one the request carries is the last to arrive before the window closed.
	it('sends the challenge token that arrived while the fund’s window was open', async () => {
		const { actor, calls } = onFundRail({ quote: () => Promise.resolve(GRANT) });
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'before' });
		actor.send({ type: 'OPEN_FUND' });
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'after' });
		actor.send({ type: 'FUND_APPROVED', authorizationId: 'wfs_1', authorizedMinor: 2600 });
		await settle();

		expect(calls.quote[0]?.turnstileToken).toBe('after');
	});

	// what the fund's window is opened with: the total the donor was shown and the receipt's fields,
	// read in the same task as the press, and nothing at all where the press was refused.
	it('names the gift the fund’s window opens on, and only for a press the flow took', () => {
		// a form offering no fund, where a press on a fund's button is not one the flow takes.
		const refused = readyToSubmit();
		expect(openFund(refused.actor)).toBeNull();

		const { actor } = onFundRail();
		expect(openFund(actor)).toEqual({
			amountMinor: 2600,
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		expect(actor.getSnapshot().value).toBe('authorizing');
		expect(openFund(actor)).toBeNull();
	});

	// Chariot's button is the fund's option on the card, so it stands exactly where a press on it
	// can be taken — and through the open window, whose endings are heard on that element.
	it('offers the fund on the review step of a one-time gift, and through its open window', () => {
		const details = atDetails({ config: DAF_CONFIG });
		expect(fundIsOffered(details.actor.getSnapshot())).toBe(false);

		const { actor } = readyToSubmit({ config: DAF_CONFIG });
		expect(fundIsOffered(actor.getSnapshot())).toBe(true);
		actor.send({ type: 'OPEN_FUND' });
		expect(fundIsOffered(actor.getSnapshot())).toBe(true);

		const monthly = readyToSubmit({ config: DAF_CONFIG });
		monthly.actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		monthly.actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
		monthly.actor.send({ type: 'GO_TO_STEP', step: 'give' });
		expect(fundIsOffered(monthly.actor.getSnapshot())).toBe(false);

		expect(fundIsOffered(readyToSubmit().actor.getSnapshot())).toBe(false);
	});
});

describe('a crypto gift', () => {
	const COINS = [
		{
			coin: 'usdttrc20',
			ticker: 'usdt',
			name: 'Tether USD (Tron)',
			network: 'trx',
			memoRequired: false
		},
		{ coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'btc', memoRequired: false }
	];
	const CRYPTO_CONFIG: FormConfig = {
		...CONFIG,
		paymentMethods: ['card', 'crypto'],
		coins: COINS
	};
	const VALID_UNTIL = EPOCH + 7 * 24 * 60 * 60 * 1000;
	const DEPOSIT_QUOTE: Quote = {
		paymentToken: 'don_crypto_1',
		feeMinor: 25,
		totalMinor: 2525,
		deposit: {
			address: 'TbdBAaeHZo9WeEtpitUFqfEuUXDRfLpjeV',
			memo: null,
			coin: 'usdttrc20',
			network: 'trx',
			coinAmount: '25.004187',
			validUntil: new Date(VALID_UNTIL).toISOString(),
			qr: { rows: ['101', '010', '101'] }
		}
	};

	/** the details step of a $25 gift in Tether on Tron, priced and filled in, with a token minted. */
	async function coinDetails(options: HarnessOptions = {}) {
		const h = harness({
			config: CRYPTO_CONFIG,
			quote: async () => DEPOSIT_QUOTE,
			estimate: async () => 2500,
			...options
		});
		h.actor.send({ type: 'SET_UNIT', unit: { kind: 'coin', coin: 'usdttrc20' } });
		h.actor.send({ type: 'SET_QUANTITY', quantity: '25' });
		h.clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();
		h.actor.send({ type: 'CONTINUE' });
		h.actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		h.actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_ready' });
		return h;
	}

	it('sends the coin the donor picked and waits on the address the quote minted', async () => {
		const { actor, calls } = await coinDetails();
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote[0]?.coin).toBe('usdttrc20');
		expect(calls.confirm).toHaveLength(0);
		expect(actor.getSnapshot().matches('awaitingDeposit')).toBe(true);
	});

	/** the address screen, reached through the review step's press with the quote's deposit in hand. */
	async function awaitingDeposit(options: HarnessOptions = {}) {
		const h = await coinDetails(options);
		h.actor.send({ type: 'CONTINUE' });
		h.actor.send({ type: 'SUBMIT' });
		await settle();
		return h;
	}

	it('turns to the thank-you once the gift is read as received', async () => {
		let state: DonationStatus['state'] = 'waiting';
		const { actor, calls, clock } = await awaitingDeposit({
			status: async () => ({ state })
		});

		clock.advance(DEPOSIT_POLL_MS);
		await settle();
		expect(calls.status).toEqual(['don_crypto_1']);
		expect(actor.getSnapshot().matches('awaitingDeposit')).toBe(true);

		state = 'received';
		clock.advance(DEPOSIT_POLL_MS);
		await settle();
		expect(actor.getSnapshot().matches('success')).toBe(true);
	});

	it('asks for the employer once the gift arrives, where the quote named its gift page', async () => {
		// a crypto gift is not settled until it arrives, so the ask waits for the arrived screen.
		const { actor, clock } = await awaitingDeposit({
			quote: async () => ({ ...DEPOSIT_QUOTE, giftUrl: 'https://giving.example.org/gift/c1' }),
			status: async () => ({ state: 'received' })
		});
		expect(actor.getSnapshot().matches('awaitingDeposit')).toBe(true);
		clock.advance(DEPOSIT_POLL_MS);
		await settle();
		expect(actor.getSnapshot().matches({ success: 'asking' })).toBe(true);
	});

	// only the server's own `expired` withdraws the address: a rejection is how a rate-limited read
	// reaches a browser, and a body that is not ours is a reading nobody has.
	it('keeps waiting through an unreadable answer, and stops only on the server’s expired', async () => {
		let answer: () => Promise<DonationStatus> = () =>
			Promise.reject(new TypeError('Failed to fetch'));
		const { actor, clock } = await awaitingDeposit({ status: () => answer() });

		clock.advance(DEPOSIT_POLL_MS);
		await settle();
		expect(actor.getSnapshot().matches('awaitingDeposit')).toBe(true);

		answer = () => Promise.resolve({ state: 'closed' } as unknown as DonationStatus);
		clock.advance(DEPOSIT_POLL_MS);
		await settle();
		expect(actor.getSnapshot().matches('awaitingDeposit')).toBe(true);

		answer = () => Promise.resolve({ state: 'expired' });
		clock.advance(DEPOSIT_POLL_MS);
		await settle();
		expect(actor.getSnapshot().value).toBe('depositExpired');
	});

	it('lands a Try again on the review step, whose press mints a fresh address for the same coin', async () => {
		const { actor, calls, clock } = await awaitingDeposit({
			status: async () => ({ state: 'expired' })
		});
		clock.advance(DEPOSIT_POLL_MS);
		await settle();

		actor.send({ type: 'RETRY' });
		expect(actor.getSnapshot().value).toBe('give');
		expect(actor.getSnapshot().context.payerDraft).toMatchObject({
			method: 'crypto',
			coin: 'usdttrc20'
		});
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_again' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote.map((request) => request.coin)).toEqual(['usdttrc20', 'usdttrc20']);
		expect(actor.getSnapshot().matches('awaitingDeposit')).toBe(true);
	});

	it.each(['amount', 'details'] as const)(
		'goes back to the %s step with what the donor gives kept, and reads nothing more',
		async (step) => {
			const { actor, calls, clock } = await awaitingDeposit();

			actor.send({ type: 'GO_TO_STEP', step });
			clock.advance(DEPOSIT_POLL_MS * 3);
			await settle();

			expect(actor.getSnapshot().value).toBe(step);
			expect(actor.getSnapshot().context.draft).toMatchObject({
				unit: { kind: 'coin', coin: 'usdttrc20' },
				quantity: '25'
			});
			expect(actor.getSnapshot().context.quote).toBeNull();
			expect(calls.status).toHaveLength(0);
		}
	);

	// past the address's own send-by on this device, and the server still waiting: the address is
	// withdrawn so nobody sends to it, and the reading goes on — a coin sent in time may still land.
	it('closes the address at its send-by and keeps reading until the gift is settled', async () => {
		let state: DonationStatus['state'] = 'waiting';
		const { actor, clock } = await awaitingDeposit({ status: async () => ({ state }) });

		clock.advance(VALID_UNTIL - clock.now() - 1);
		await settle();
		expect(actor.getSnapshot().matches({ awaitingDeposit: { address: 'open' } })).toBe(true);

		clock.advance(1);
		await settle();
		expect(actor.getSnapshot().matches({ awaitingDeposit: { address: 'closed' } })).toBe(true);

		// no way back from a closed address: that screen draws no marks.
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		expect(actor.getSnapshot().matches({ awaitingDeposit: { address: 'closed' } })).toBe(true);

		state = 'received';
		clock.advance(DEPOSIT_POLL_MS);
		await settle();
		expect(actor.getSnapshot().matches('success')).toBe(true);
	});

	it('closes the address at once for a quote whose send-by has already passed here', async () => {
		const { actor, clock } = await awaitingDeposit({
			quote: async () => ({
				...DEPOSIT_QUOTE,
				deposit: { ...DEPOSIT_QUOTE.deposit!, validUntil: new Date(EPOCH - 1000).toISOString() }
			})
		});
		clock.advance(0);

		expect(actor.getSnapshot().matches({ awaitingDeposit: { address: 'closed' } })).toBe(true);
	});

	describe('a refusal of the coin or the amount', () => {
		const refused =
			(code: string, extra: Record<string, unknown> = {}) =>
			() =>
				Promise.reject({ code, message: `refused: ${code}`, fix: 'pick another', ...extra });

		async function refusedWith(code: string, extra: Record<string, unknown> = {}) {
			return awaitingDeposit({ quote: refused(code, extra) });
		}

		it('lands a gift below the coin’s minimum on the amount step, carrying the minimum', async () => {
			const { actor } = await refusedWith('below_minimum', { minAmountMinor: 1200 });

			expect(actor.getSnapshot().value).toBe('amount');
			expect(actor.getSnapshot().context.coinRefusal).toEqual({
				code: 'below_minimum',
				coin: 'usdttrc20',
				minAmountMinor: 1200
			});
			expect(actor.getSnapshot().context.failure).toBeNull();
		});

		it('lands a gift over the coin’s cap on the amount step, with no figure to carry', async () => {
			const { actor } = await refusedWith('above_maximum');

			expect(actor.getSnapshot().value).toBe('amount');
			expect(actor.getSnapshot().context.coinRefusal).toEqual({
				code: 'above_maximum',
				coin: 'usdttrc20'
			});
		});

		it('clears the amount refusal once the donor changes the amount', async () => {
			const { actor } = await refusedWith('below_minimum', { minAmountMinor: 1200 });

			actor.send({ type: 'SET_AMOUNT', amountMinor: 5000 });

			expect(actor.getSnapshot().context.coinRefusal).toBeNull();
		});

		/** a new quantity typed on the first step, and priced. */
		async function retyped(h: Awaited<ReturnType<typeof awaitingDeposit>>, quantity: string) {
			h.actor.send({ type: 'SET_QUANTITY', quantity });
			h.clock.advance(ESTIMATE_DEBOUNCE_MS);
			await settle();
		}

		it('keeps the coin and the rail for the press after the amount is raised', async () => {
			const h = await refusedWith('below_minimum', { minAmountMinor: 1200 });
			await retyped(h, '50');
			h.actor.send({ type: 'CONTINUE' });
			h.actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_next' });
			h.actor.send({ type: 'CONTINUE' });
			h.actor.send({ type: 'SUBMIT' });

			expect(h.actor.getSnapshot().value).toBe('quoting');
			expect(h.actor.getSnapshot().context.payerDraft).toMatchObject({
				method: 'crypto',
				coin: 'usdttrc20'
			});
		});

		it('lands a coin the account no longer takes back on the first step, that coin refused', async () => {
			const { actor, calls } = await refusedWith('coin_not_accepted');

			expect(actor.getSnapshot().value).toBe('amount');
			expect(actor.getSnapshot().context.refusedCoins).toEqual(['usdttrc20']);
			expect(toState(actor.getSnapshot())).toMatchObject({
				step: 'amount',
				coinRefusal: { code: 'coin_not_accepted', coin: 'usdttrc20' }
			});

			// a retry of the same coin answers the same, so the press is refused here instead.
			actor.send({ type: 'CONTINUE' });
			expect(actor.getSnapshot().value).toBe('amount');
			expect(calls.quote).toHaveLength(1);
		});

		it('takes the press again once the donor picks a coin the account has not refused', async () => {
			const h = await refusedWith('coin_not_accepted');

			h.actor.send({ type: 'SET_UNIT', unit: { kind: 'coin', coin: 'btc' } });
			expect(h.actor.getSnapshot().context.coinRefusal).toBeNull();
			await retyped(h, '0.001');
			h.actor.send({ type: 'CONTINUE' });
			h.actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_next' });
			h.actor.send({ type: 'CONTINUE' });
			h.actor.send({ type: 'SUBMIT' });

			expect(h.actor.getSnapshot().value).toBe('quoting');
			expect(h.actor.getSnapshot().context.payerDraft.coin).toBe('btc');
		});

		it('leaves every other refusal on the failure screen, as it does today', async () => {
			const { actor } = await refusedWith('challenge_failed');

			expect(actor.getSnapshot().value).toBe('failed');
			expect(actor.getSnapshot().context.coinRefusal).toBeNull();
		});
	});
});

describe('a gift through PayPal or Venmo', () => {
	const WALLET_CONFIG: FormConfig = {
		...CONFIG,
		providers: [{ name: 'paypal', publishableKey: 'live_client_id' }],
		frequencies: ['one_time', 'monthly', 'yearly'],
		paymentMethods: ['paypal', 'venmo']
	};

	// no Venmo session can approve a subscription, so the option leaves the box the moment a
	// repeating cadence is picked and comes back with one-time, as crypto's does.
	it('offers Venmo on a one-time gift only, following the cadence as the donor picks it', () => {
		const { actor } = readyToSubmit({ config: WALLET_CONFIG });
		expect(venmoIsOffered(actor.getSnapshot())).toBe(true);

		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
		expect(venmoIsOffered(actor.getSnapshot())).toBe(false);

		actor.send({ type: 'SET_FREQUENCY', frequency: 'yearly' });
		expect(venmoIsOffered(actor.getSnapshot())).toBe(false);

		actor.send({ type: 'SET_FREQUENCY', frequency: 'one_time' });
		expect(venmoIsOffered(actor.getSnapshot())).toBe(true);
	});

	it('offers no Venmo on a form that does not offer the rail', () => {
		const { actor } = readyToSubmit({ config: { ...WALLET_CONFIG, paymentMethods: ['paypal'] } });
		expect(venmoIsOffered(actor.getSnapshot())).toBe(false);
	});

	/**
	 * a capture refused after the donor approved ends the settling screen on the failure one.
	 *
	 * capture is the server's and lands after the window closes, so the approval is the only
	 * outcome the press can answer with. the settling screen reads it back, and only the
	 * deployment's own word that the capture was declined takes the donor there: an approval
	 * still in flight or not yet readable, here the first two reads, changes nothing. Try again
	 * is the review step with the gift as filled in, which is what a fresh order is minted from.
	 */
	it('tells the donor on the form when the capture of an approved gift is declined', async () => {
		const answers: ApprovalStatus[] = [
			{ state: 'approved' },
			{ state: 'unapproved' },
			{ state: 'declined' }
		];
		const { actor, calls, clock } = readyToSubmit({
			config: WALLET_CONFIG,
			method: 'paypal',
			confirm: async () => ({ kind: 'processing' as const }),
			approval: async () => answers.shift() ?? { state: 'declined' as const }
		});

		actor.send({ type: 'SUBMIT' });
		await settle();
		// the quote this harness answers was priced for a card, so a PayPal gift stops on the
		// correction screen first; the donor's press there is the one that spends it.
		if (actor.getSnapshot().value === 'confirm') actor.send({ type: 'CONFIRM' });
		await settle();
		expect(actor.getSnapshot().matches('processing')).toBe(true);

		for (const _ of ['approved', 'unapproved']) {
			clock.advance(DEPOSIT_POLL_MS);
			await settle();
			expect(actor.getSnapshot().matches('processing')).toBe(true);
		}

		clock.advance(DEPOSIT_POLL_MS);
		await settle();
		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure).toEqual({
			message:
				'PayPal declined the payment. Try again or choose another method if one is available.',
			refusedByRail: true
		});
		expect(calls.approval).toEqual(Array(3).fill(QUOTE.paymentToken));

		actor.send({ type: 'RETRY' });
		expect(actor.getSnapshot().value).toBe('give');
		// the gift as filled in is the one the fresh attempt is minted from.
		expect(actor.getSnapshot().context.draft.amountMinor).toBe(2500);
		expect(actor.getSnapshot().context.payerDraft.email).toBe('donor@example.org');
	});

	// the money is taken, so there is nothing left to ask, and each further read would spend the
	// donor's own rate limit. the screen stays: a window rail's thank-you is the receipt's.
	it.each(['paypal', 'venmo'] as const)(
		'stops asking once a %s gift is paid, and stays on the settling screen',
		async (method) => {
			const { actor, calls, clock } = readyToSubmit({
				config: WALLET_CONFIG,
				method,
				confirm: async () => ({ kind: 'processing' as const }),
				approval: async () => ({ state: 'collected' as const })
			});

			actor.send({ type: 'SUBMIT' });
			await settle();
			if (actor.getSnapshot().value === 'confirm') actor.send({ type: 'CONFIRM' });
			await settle();

			for (let round = 0; round < 3; round += 1) {
				clock.advance(DEPOSIT_POLL_MS);
				await settle();
			}
			expect(calls.approval).toHaveLength(1);
			expect(actor.getSnapshot().matches('processing')).toBe(true);
		}
	);

	// the same refusal on the other window rail names that rail, and no other.
	it('names Venmo when a Venmo capture is the one declined', async () => {
		const { actor, clock } = readyToSubmit({
			config: WALLET_CONFIG,
			method: 'venmo',
			confirm: async () => ({ kind: 'processing' as const }),
			approval: async () => ({ state: 'declined' as const })
		});

		actor.send({ type: 'SUBMIT' });
		await settle();
		if (actor.getSnapshot().value === 'confirm') actor.send({ type: 'CONFIRM' });
		await settle();
		clock.advance(DEPOSIT_POLL_MS);
		await settle();

		expect(actor.getSnapshot().context.failure).toEqual({
			message:
				'Venmo declined the payment. Try again or choose another method if one is available.',
			refusedByRail: true
		});
	});

	// an answer nobody has — the read refused or lost — never offers the second payment a decline
	// does, and the next read is still made: a decline after it is still told.
	it('keeps the settling screen through a failed approval read, and reads again', async () => {
		let reads = 0;
		const { actor, clock } = readyToSubmit({
			config: WALLET_CONFIG,
			method: 'paypal',
			confirm: async () => ({ kind: 'processing' as const }),
			approval: async () => {
				reads += 1;
				if (reads === 1) throw new Error('unreachable');
				return { state: 'declined' as const };
			}
		});

		actor.send({ type: 'SUBMIT' });
		await settle();
		if (actor.getSnapshot().value === 'confirm') actor.send({ type: 'CONFIRM' });
		await settle();
		clock.advance(DEPOSIT_POLL_MS);
		await settle();
		expect(reads).toBe(1);
		expect(actor.getSnapshot().matches('processing')).toBe(true);

		clock.advance(DEPOSIT_POLL_MS);
		await settle();
		expect(actor.getSnapshot().value).toBe('failed');
	});

	// a donor back from their bank holds a Stripe secret, which must never be sent as a PayPal id,
	// even on a form whose first payment method is PayPal.
	it('reads no approval back while a gift resumed from a Stripe return settles', async () => {
		const { actor, calls, clock } = harness({
			config: WALLET_CONFIG,
			resume: { paymentToken: 'pi_ach_secret_x' },
			resumeWith: async () => ({ kind: 'processing' as const }),
			approval: async () => ({ state: 'declined' as const })
		});

		await settle();
		clock.advance(DEPOSIT_POLL_MS * 2);
		await settle();

		expect(actor.getSnapshot().matches('processing')).toBe(true);
		expect(calls.approval).toEqual([]);
	});

	// a bank debit's token is a Stripe secret and a repeating gift's is a subscription: neither is
	// an order whose capture can be read back as declined.
	it.each([
		{ gift: 'a bank debit', method: 'ach', frequency: 'one_time' },
		{ gift: 'a repeating PayPal gift', method: 'paypal', frequency: 'monthly' }
	] as const)('reads no approval back while $gift settles', async ({ method, frequency }) => {
		const { actor, calls, clock } = readyToSubmit({
			config: { ...WALLET_CONFIG, paymentMethods: ['ach', 'paypal'] },
			method,
			confirm: async () => ({ kind: 'processing' as const }),
			approval: async () => ({ state: 'declined' as const })
		});
		if (frequency === 'monthly') {
			actor.send({ type: 'GO_TO_STEP', step: 'amount' });
			actor.send({ type: 'SET_FREQUENCY', frequency });
			actor.send({ type: 'CONTINUE' });
			actor.send({ type: 'CONTINUE' });
		}

		actor.send({ type: 'SUBMIT' });
		await settle();
		if (actor.getSnapshot().value === 'confirm') actor.send({ type: 'CONFIRM' });
		await settle();
		expect(calls.quote[0]).toMatchObject({ method, frequency });
		expect(calls.confirm).toHaveLength(1);

		clock.advance(DEPOSIT_POLL_MS);
		await settle();
		expect(actor.getSnapshot().matches('processing')).toBe(true);
		expect(calls.approval).toEqual([]);
	});
});

describe('the employer ask on the thank-you', () => {
	const GIFT_URL = 'https://giving.example.org/gift/7Qk3-mVx9Lr2NpA4';
	const GIFT_QUOTE: Quote = { ...QUOTE, giftUrl: GIFT_URL };

	/** a card gift that went through on a quote naming its gift page. */
	async function thanked(options: HarnessOptions = {}) {
		const h = readyToSubmit({ quote: async () => GIFT_QUOTE, ...options });
		h.actor.send({ type: 'SUBMIT' });
		await settle();
		return h;
	}

	it('asks on a gift whose quote named its gift page', async () => {
		const { actor } = await thanked();
		expect(actor.getSnapshot().matches({ success: 'asking' })).toBe(true);
	});

	it('asks nothing where the quote named no gift page, or no write was given to send it', async () => {
		// both are deployments without the gift page and mail behind it, or a surface not wired to
		// the write, and an ask there is a promise of an email nothing sends.
		const bare = readyToSubmit();
		bare.actor.send({ type: 'SUBMIT' });
		await settle();
		expect(bare.actor.getSnapshot().matches({ success: 'unasked' })).toBe(true);

		const unwired = await thanked({ employer: null });
		expect(unwired.actor.getSnapshot().matches({ success: 'unasked' })).toBe(true);
	});

	it('asks nothing where the gift page is not an address on the web', async () => {
		// the address is drawn as a link on a page this card does not own.
		const { actor } = await thanked({
			quote: async () => ({ ...QUOTE, giftUrl: 'javascript:alert(1)//gift/x' })
		});
		expect(actor.getSnapshot().matches({ success: 'unasked' })).toBe(true);
	});

	it('says nothing of a blank box before Send is pressed over one', async () => {
		const { actor } = await thanked();
		actor.send({ type: 'SET_EMPLOYER', employer: 'N' });
		actor.send({ type: 'SET_EMPLOYER', employer: '' });
		expect(actor.getSnapshot().context.employerRefusal).toBeNull();
	});

	it('refuses a send over a blank box, and checks each change to the box from then on', async () => {
		const { actor, calls } = await thanked();
		actor.send({ type: 'SEND_EMPLOYER' });
		expect(actor.getSnapshot().context.employerRefusal).toBe('blank');
		actor.send({ type: 'SET_EMPLOYER', employer: '   ' });
		actor.send({ type: 'SEND_EMPLOYER' });
		await settle();
		expect(actor.getSnapshot().matches({ success: 'asking' })).toBe(true);
		expect(actor.getSnapshot().context.employerRefusal).toBe('blank');
		expect(calls.employer).toEqual([]);

		actor.send({ type: 'SET_EMPLOYER', employer: 'N' });
		expect(actor.getSnapshot().context.employerRefusal).toBeNull();
		actor.send({ type: 'SET_EMPLOYER', employer: '' });
		expect(actor.getSnapshot().context.employerRefusal).toBe('blank');
	});

	it('keeps a refused write’s refusal while the donor edits the box', async () => {
		// it is what happened to the last write, which typing does not change; only a blank box is
		// answered by typing, and no press here was over a blank one.
		const { actor } = await thanked({ employer: () => Promise.reject(new Error('refused')) });
		actor.send({ type: 'SET_EMPLOYER', employer: 'Northwind' });
		actor.send({ type: 'SEND_EMPLOYER' });
		await settle();
		actor.send({ type: 'SET_EMPLOYER', employer: '' });
		expect(actor.getSnapshot().context.employerRefusal).toBe('refused');
		actor.send({ type: 'SET_EMPLOYER', employer: 'Northwind Logistics' });
		expect(actor.getSnapshot().context.employerRefusal).toBe('refused');
	});

	it('keeps a failed write’s refusal under a blank press, and hands it back once the box is answered', async () => {
		// a blank press is no write, so it lands nothing that answers the one before it.
		let answer: () => Promise<void> = () => Promise.reject(new Error('refused'));
		const { actor, clock } = await thanked({ employer: () => answer() });
		actor.send({ type: 'SET_EMPLOYER', employer: 'Northwind' });
		actor.send({ type: 'SEND_EMPLOYER' });
		await settle();
		actor.send({ type: 'SET_EMPLOYER', employer: '' });
		actor.send({ type: 'SEND_EMPLOYER' });
		expect(actor.getSnapshot().context.employerRefusal).toBe('blank');
		actor.send({ type: 'SET_EMPLOYER', employer: 'Northwind Logistics' });
		expect(actor.getSnapshot().context.employerRefusal).toBe('refused');

		answer = neverAnswers;
		actor.send({ type: 'SEND_EMPLOYER' });
		clock.advance(PORT_TIMEOUT_MS);
		// checked still, though a write has gone out since the blank press.
		actor.send({ type: 'SET_EMPLOYER', employer: ' ' });
		expect(actor.getSnapshot().context.employerRefusal).toBe('blank');
		actor.send({ type: 'SET_EMPLOYER', employer: 'Northwind Logistics' });
		expect(actor.getSnapshot().context.employerRefusal).toBe('unconfirmed');
	});

	it('sends the trimmed employer once, to the gift the quote named, and lets the text go', async () => {
		const { actor, calls } = await thanked();
		actor.send({ type: 'SET_EMPLOYER', employer: '  Northwind Logistics ' });
		actor.send({ type: 'SEND_EMPLOYER' });
		actor.send({ type: 'SEND_EMPLOYER' });
		await settle();
		expect(calls.employer).toEqual([
			{ formId: CONFIG.formId, giftToken: '7Qk3-mVx9Lr2NpA4', employer: 'Northwind Logistics' }
		]);
		expect(actor.getSnapshot().matches({ success: 'sent' })).toBe(true);
		expect(actor.getSnapshot().context.employer).toBe('');
	});

	it('skips without writing anything', async () => {
		const { actor, calls } = await thanked();
		actor.send({ type: 'SET_EMPLOYER', employer: 'Northwind Logistics' });
		actor.send({ type: 'SKIP_EMPLOYER' });
		await settle();
		expect(actor.getSnapshot().matches({ success: 'skipped' })).toBe(true);
		expect(calls.employer).toEqual([]);
	});

	it('reopens the ask over a refused write with the donor’s text kept, and sends it again', async () => {
		let answer: () => Promise<void> = () => Promise.reject(new Error('refused'));
		const { actor, calls } = await thanked({ employer: () => answer() });
		actor.send({ type: 'SET_EMPLOYER', employer: 'Northwind Logistics' });
		actor.send({ type: 'SEND_EMPLOYER' });
		await settle();
		expect(actor.getSnapshot().matches({ success: 'asking' })).toBe(true);
		expect(actor.getSnapshot().context).toMatchObject({
			employer: 'Northwind Logistics',
			employerRefusal: 'refused'
		});

		// the refusal stands while the write is sent again, and is answered by the send that lands.
		answer = () => Promise.resolve();
		actor.send({ type: 'SEND_EMPLOYER' });
		expect(actor.getSnapshot().context.employerRefusal).toBe('refused');
		await settle();
		expect(calls.employer).toHaveLength(2);
		expect(actor.getSnapshot().matches({ success: 'sent' })).toBe(true);
	});

	it('reopens the ask when the write goes unanswered', async () => {
		const { actor, clock } = await thanked({ employer: neverAnswers });
		actor.send({ type: 'SET_EMPLOYER', employer: 'Northwind Logistics' });
		actor.send({ type: 'SEND_EMPLOYER' });
		expect(actor.getSnapshot().matches({ success: 'sending' })).toBe(true);
		clock.advance(PORT_TIMEOUT_MS);
		expect(actor.getSnapshot().matches({ success: 'asking' })).toBe(true);
		// unconfirmed rather than refused: the request may have landed before it was called off.
		expect(actor.getSnapshot().context.employerRefusal).toBe('unconfirmed');
	});

	it('takes a Skip while the write is in flight, and lets its answer land on nothing', async () => {
		let land: (() => void) | undefined;
		const { actor } = await thanked({
			employer: () =>
				new Promise<void>((resolve) => {
					land = resolve;
				})
		});
		actor.send({ type: 'SET_EMPLOYER', employer: 'Northwind Logistics' });
		actor.send({ type: 'SEND_EMPLOYER' });
		actor.send({ type: 'SKIP_EMPLOYER' });
		expect(actor.getSnapshot().matches({ success: 'skipped' })).toBe(true);

		land?.();
		await settle();
		expect(actor.getSnapshot().matches({ success: 'skipped' })).toBe(true);
	});

	it('aborts the write in flight when the donor skips, or when it goes unanswered', async () => {
		// the endpoint records the employer and mails the details, so a write left running after the
		// ask closed or reopened would do both behind a card saying otherwise.
		const signals: AbortSignal[] = [];
		const { actor, clock } = await thanked({
			employer: (signal) => {
				signals.push(signal);
				return neverAnswers();
			}
		});
		actor.send({ type: 'SET_EMPLOYER', employer: 'Northwind Logistics' });
		actor.send({ type: 'SEND_EMPLOYER' });
		expect(signals[0]?.aborted).toBe(false);
		clock.advance(PORT_TIMEOUT_MS);
		expect(signals[0]?.aborted).toBe(true);

		actor.send({ type: 'SEND_EMPLOYER' });
		expect(signals[1]?.aborted).toBe(false);
		actor.send({ type: 'SKIP_EMPLOYER' });
		expect(signals[1]?.aborted).toBe(true);
	});

	it('keeps what the donor types while the write is in flight', async () => {
		const { actor, clock } = await thanked({ employer: neverAnswers });
		actor.send({ type: 'SET_EMPLOYER', employer: 'Northwind' });
		actor.send({ type: 'SEND_EMPLOYER' });
		actor.send({ type: 'SET_EMPLOYER', employer: 'Northwind Logistics' });
		clock.advance(PORT_TIMEOUT_MS);
		expect(actor.getSnapshot().matches({ success: 'asking' })).toBe(true);
		expect(actor.getSnapshot().context.employer).toBe('Northwind Logistics');
	});
});

describe('an IRA (QCD) pledge', () => {
	const IRA_CONFIG: FormConfig = { ...CONFIG, paymentMethods: ['card', 'ira_qcd', 'stock'] };

	/** the review step of a one-time gift picked on the IRA (QCD) rail, a token minted. */
	function onIraRail(options: HarnessOptions = {}) {
		return readyToSubmit({ config: IRA_CONFIG, method: 'ira_qcd', ...options });
	}

	it('offers the rail on a one-time gift only, on a form taking it', () => {
		const { actor } = harness({ config: IRA_CONFIG });
		expect(pledgeIsOffered(actor.getSnapshot(), 'ira_qcd')).toBe(true);
		actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
		expect(pledgeIsOffered(actor.getSnapshot(), 'ira_qcd')).toBe(false);

		const plain = harness();
		expect(pledgeIsOffered(plain.actor.getSnapshot(), 'ira_qcd')).toBe(false);
	});

	it('saves nothing on a Continue with no custodian, and marks the custodian missing', async () => {
		const { actor, calls } = onIraRail();
		actor.send({ type: 'SET_CUSTODIAN', custodian: '   ' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.pledge).toEqual([]);
		expect(calls.quote).toEqual([]);
		expect(actor.getSnapshot().value).toBe('give');
		expect(toState(actor.getSnapshot())).toMatchObject({ step: 'give', custodianMissing: true });
	});

	const IRA_PLEDGE: Quote = {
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
			mailingAddress: '412 Alder Lane, Suite 3\nCedar Fork, OR 97330'
		}
	};
	/** the same pledge, saved under `id`. */
	const savedUnder = (id: string): Quote => ({
		...IRA_PLEDGE,
		pledge: { ...IRA_PLEDGE.pledge, id } as NonNullable<Quote['pledge']>
	});

	it('saves one pledge under the id it minted, and shows its pending screen', async () => {
		const { actor, calls } = onIraRail({
			config: { ...CHOICE_CONFIG, paymentMethods: ['card', 'ira_qcd'] },
			pledge: async () => IRA_PLEDGE
		});
		actor.send({ type: 'SET_PROGRAM', programId: 'prg_water' });
		actor.send({ type: 'SET_CUSTODIAN', custodian: '  Fidelity Investments ' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote).toEqual([]);
		expect(calls.pledge).toEqual([
			{
				formId: 'frm_a8x2k9',
				method: 'ira_qcd',
				pledgeId: 'pledge-1',
				amountMinor: 2500,
				currency: 'USD',
				frequency: 'one_time',
				coversFee: false,
				custodian: 'Fidelity Investments',
				email: 'donor@example.org',
				firstName: 'Ada',
				lastName: 'Lovelace',
				consentedToContact: false,
				programId: 'prg_water',
				turnstileToken: 'tk_ready'
			}
		]);
		expect(toState(actor.getSnapshot())).toMatchObject({
			step: 'pledged',
			phase: 'pending',
			refused: false,
			pledge: IRA_PLEDGE.pledge
		});
	});

	it('sends the same pledge id again on the press after a failed save', async () => {
		let answer: () => Promise<Quote> = () => Promise.reject(new TypeError('Failed to fetch'));
		const { actor, calls } = onIraRail({ pledge: () => answer() });
		actor.send({ type: 'SET_CUSTODIAN', custodian: 'Fidelity Investments' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().value).toBe('failed');

		answer = async () => IRA_PLEDGE;
		actor.send({ type: 'RETRY' });
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_again' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.pledge.map((request) => request.pledgeId)).toEqual(['pledge-1', 'pledge-1']);
		expect(actor.getSnapshot().matches({ pledged: 'pending' })).toBe(true);
	});

	it('mints a new pledge id for a changed request, and gives an earlier request its own again', async () => {
		let answer: () => Promise<Quote> = () => Promise.reject(new TypeError('Failed to fetch'));
		const { actor, calls } = onIraRail({ pledge: () => answer() });
		const press = (custodian: string, token: string) => {
			actor.send({ type: 'RETRY' });
			actor.send({ type: 'SET_CUSTODIAN', custodian });
			actor.send({ type: 'SET_TURNSTILE_TOKEN', token });
			actor.send({ type: 'SUBMIT' });
		};
		actor.send({ type: 'SET_CUSTODIAN', custodian: 'Fidelity Investments' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		press('Charles Schwab', 'tk_2');
		await settle();

		answer = async () => IRA_PLEDGE;
		press('Fidelity Investments', 'tk_3');
		await settle();

		expect(calls.pledge.map((request) => request.pledgeId)).toEqual([
			'pledge-1',
			'pledge-2',
			'pledge-1'
		]);
		expect(actor.getSnapshot().matches({ pledged: 'pending' })).toBe(true);
	});

	it('refuses an answer carrying another pledge, and saves nothing new on the way', async () => {
		const { actor } = onIraRail({
			pledge: async () => ({
				...IRA_PLEDGE,
				pledge: { ...IRA_PLEDGE.pledge, id: 'pledge-other' } as NonNullable<Quote['pledge']>
			})
		});
		actor.send({ type: 'SET_CUSTODIAN', custodian: 'Fidelity Investments' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure?.message).toBe(PLEDGE_UNSAVED);
	});

	// promises nothing about a second save: a Try again after a corrected field is a changed
	// request under a fresh `pledgeId` (`pledgeId` in ./v1.ts), which the endpoint saves as its own.
	const PLEDGE_UNSAVED = 'We couldn’t confirm your gift was saved. Try again.';

	const ID_TAKEN = Object.assign(new Error('This gift reference is already in use.'), {
		code: 'pledge_id_taken'
	});

	it('sends the save once more under a fresh id on a fresh token when the id is taken', async () => {
		const answers: (() => Promise<Quote>)[] = [
			() => Promise.reject(ID_TAKEN),
			async () => savedUnder('pledge-2')
		];
		const { actor, calls } = onIraRail({ pledge: () => answers.shift()?.() ?? neverAnswers() });
		actor.send({ type: 'SET_CUSTODIAN', custodian: 'Fidelity Investments' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.pledge).toHaveLength(1);

		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_again' });
		await settle();

		expect(calls.pledge.map((request) => [request.pledgeId, request.turnstileToken])).toEqual([
			['pledge-1', 'tk_ready'],
			['pledge-2', 'tk_again']
		]);
		expect(toState(actor.getSnapshot())).toMatchObject({
			step: 'pledged',
			phase: 'pending',
			pledge: { id: 'pledge-2' }
		});
		expect(actor.getSnapshot().context.pledgeId).toBe('pledge-2');
	});

	it('shows the generic failure on a second taken id, and sends the fresh id again on the next press', async () => {
		let answer: () => Promise<Quote> = () => Promise.reject(ID_TAKEN);
		const { actor, calls } = onIraRail({ pledge: () => answer() });
		actor.send({ type: 'SET_CUSTODIAN', custodian: 'Fidelity Investments' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_2' });
		await settle();

		expect(calls.pledge).toHaveLength(2);
		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure?.message).toBe(
			'This gift was not started, and nothing was charged. Try again.'
		);

		// the id the refusal minted is the request's now, on every later send of it.
		answer = () => Promise.reject(new TypeError('Failed to fetch'));
		actor.send({ type: 'RETRY' });
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_3' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.pledge.map((request) => request.pledgeId)).toEqual([
			'pledge-1',
			'pledge-2',
			'pledge-2'
		]);
	});

	it('fails with nothing sent again when no fresh token arrives for the save under a fresh id', async () => {
		const { actor, calls, clock } = onIraRail({ pledge: () => Promise.reject(ID_TAKEN) });
		actor.send({ type: 'SET_CUSTODIAN', custodian: 'Fidelity Investments' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		clock.advance(PORT_TIMEOUT_MS);

		expect(calls.pledge).toHaveLength(1);
		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure?.message).toBe(
			'This gift was not started, and nothing was charged. Try again.'
		);
	});

	it('says the gift may be saved when a save goes unanswered past the timeout', async () => {
		const { actor, clock } = onIraRail({ pledge: neverAnswers });
		actor.send({ type: 'SET_CUSTODIAN', custodian: 'Fidelity Investments' });
		actor.send({ type: 'SUBMIT' });
		clock.advance(PORT_TIMEOUT_MS);

		expect(actor.getSnapshot().value).toBe('failed');
		expect(actor.getSnapshot().context.failure?.message).toBe(PLEDGE_UNSAVED);
	});

	it('says the gift may be saved when the save never heard back, and keeps the server’s own refusal', async () => {
		const lost = Object.assign(new Error('This donation could not be started.'), {
			unanswered: true
		});
		const first = onIraRail({ pledge: () => Promise.reject(lost) });
		first.actor.send({ type: 'SET_CUSTODIAN', custodian: 'Fidelity Investments' });
		first.actor.send({ type: 'SUBMIT' });
		await settle();
		expect(first.actor.getSnapshot().context.failure?.message).toBe(PLEDGE_UNSAVED);

		const refused = Object.assign(new Error('We couldn’t save this gift. Try again in a moment.'), {
			code: 'internal_error'
		});
		const second = onIraRail({ pledge: () => Promise.reject(refused) });
		second.actor.send({ type: 'SET_CUSTODIAN', custodian: 'Fidelity Investments' });
		second.actor.send({ type: 'SUBMIT' });
		await settle();
		expect(second.actor.getSnapshot().context.failure?.message).toBe(
			'We couldn’t save this gift. Try again in a moment.'
		);
	});

	/** the IRA (QCD) pending screen, its pledge saved. */
	async function pending(options: HarnessOptions = {}) {
		const h = onIraRail({ pledge: async () => IRA_PLEDGE, ...options });
		h.actor.send({ type: 'SET_CUSTODIAN', custodian: 'Fidelity Investments' });
		h.actor.send({ type: 'SUBMIT' });
		await settle();
		return h;
	}

	it('tells the organisation on the press, and thanks the donor once it is told', async () => {
		const { actor, calls } = await pending();
		actor.send({ type: 'TELL_ORGANIZATION' });
		expect(toState(actor.getSnapshot())).toMatchObject({ step: 'pledged', phase: 'telling' });
		await settle();

		expect(calls.told).toEqual([{ formId: 'frm_a8x2k9', pledgeId: 'pledge-1' }]);
		expect(toState(actor.getSnapshot())).toMatchObject({
			step: 'pledged',
			phase: 'told',
			refused: false
		});
	});

	it('stands on the instructions with the refusal when the press fails, and a second press tells', async () => {
		let answer: () => Promise<void> = () => Promise.reject(new TypeError('Failed to fetch'));
		const { actor, calls } = await pending({ told: () => answer() });
		actor.send({ type: 'TELL_ORGANIZATION' });
		await settle();
		expect(toState(actor.getSnapshot())).toMatchObject({
			step: 'pledged',
			phase: 'pending',
			refused: true
		});

		answer = () => Promise.resolve();
		actor.send({ type: 'TELL_ORGANIZATION' });
		await settle();
		expect(calls.told).toHaveLength(2);
		expect(toState(actor.getSnapshot())).toMatchObject({ phase: 'told', refused: false });
	});

	it('lands back on the review step with the custodian marked when the endpoint refuses it', async () => {
		const refusal = Object.assign(new Error('Enter the custodian holding your IRA.'), {
			code: 'pledge_detail_invalid',
			field: 'custodian'
		});
		const { actor } = onIraRail({ pledge: () => Promise.reject(refusal) });
		actor.send({ type: 'SET_CUSTODIAN', custodian: 'Fidelity Investments' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(toState(actor.getSnapshot())).toMatchObject({ step: 'give', custodianRefused: true });

		actor.send({ type: 'SET_CUSTODIAN', custodian: 'Fidelity Investments Inc.' });
		expect(toState(actor.getSnapshot())).toMatchObject({ step: 'give', custodianRefused: false });
	});

	const NOT_FOUND = Object.assign(new Error('This gift isn’t saved here.'), {
		code: 'pledge_not_found'
	});

	it('saves the pledge again under a new id on the press after one the endpoint did not find, and tells on the next', async () => {
		let told: () => Promise<void> = () => Promise.reject(NOT_FOUND);
		const resaved = {
			...IRA_PLEDGE.pledge,
			id: 'pledge-2',
			reference: 'CFCP-IRA-8Z3P'
		} as NonNullable<Quote['pledge']>;
		let saved = IRA_PLEDGE;
		const { actor, calls } = await pending({ told: () => told(), pledge: async () => saved });
		actor.send({ type: 'TELL_ORGANIZATION' });
		await settle();
		expect(toState(actor.getSnapshot())).toMatchObject({
			phase: 'pending',
			refused: true,
			resave: 'needed'
		});

		told = () => Promise.resolve();
		saved = { ...IRA_PLEDGE, pledge: resaved };
		actor.send({ type: 'TELL_ORGANIZATION' });
		expect(toState(actor.getSnapshot())).toMatchObject({ phase: 'telling' });
		expect(calls.pledge).toHaveLength(1);
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_again' });
		await settle();

		expect(calls.pledge[1]).toEqual({
			...calls.pledge[0],
			pledgeId: 'pledge-2',
			turnstileToken: 'tk_again'
		});
		expect(calls.told).toEqual([{ formId: 'frm_a8x2k9', pledgeId: 'pledge-1' }]);
		expect(toState(actor.getSnapshot())).toMatchObject({
			phase: 'pending',
			refused: false,
			resave: 'done',
			pledge: resaved
		});

		actor.send({ type: 'TELL_ORGANIZATION' });
		await settle();
		expect(calls.pledge).toHaveLength(2);
		expect(calls.told).toEqual([
			{ formId: 'frm_a8x2k9', pledgeId: 'pledge-1' },
			{ formId: 'frm_a8x2k9', pledgeId: 'pledge-2' }
		]);
		expect(toState(actor.getSnapshot())).toMatchObject({ phase: 'told', refused: false });
		expect(toState(actor.getSnapshot())).not.toHaveProperty('resave');
	});

	it('stands on the instructions with the refusal when that second save fails, and tries it again', async () => {
		let save: () => Promise<Quote> = async () => IRA_PLEDGE;
		const { actor, calls, clock } = await pending({
			told: () => Promise.reject(NOT_FOUND),
			pledge: () => save()
		});
		actor.send({ type: 'TELL_ORGANIZATION' });
		await settle();

		save = () => Promise.reject(new TypeError('Failed to fetch'));
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_2' });
		actor.send({ type: 'TELL_ORGANIZATION' });
		await settle();
		expect(toState(actor.getSnapshot())).toMatchObject({ phase: 'pending', refused: true });
		expect(calls.told).toHaveLength(1);

		// no fresh token within the wait: nothing is sent, and the refusal stands.
		actor.send({ type: 'TELL_ORGANIZATION' });
		clock.advance(PORT_TIMEOUT_MS);
		expect(toState(actor.getSnapshot())).toMatchObject({ phase: 'pending', refused: true });
		expect(calls.pledge).toHaveLength(2);

		save = async () => savedUnder('pledge-2');
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_3' });
		actor.send({ type: 'TELL_ORGANIZATION' });
		await settle();
		// every send of the lost pledge names the one id its refusal minted.
		expect(calls.pledge.map((request) => request.pledgeId)).toEqual([
			'pledge-1',
			'pledge-2',
			'pledge-2'
		]);
		expect(toState(actor.getSnapshot())).toMatchObject({
			phase: 'pending',
			refused: false,
			resave: 'done'
		});
		expect(calls.told).toHaveLength(1);
	});

	it('waits as long as the donor is solving an interactive challenge for that second save, then sends', async () => {
		const answers = [IRA_PLEDGE, savedUnder('pledge-2')];
		const { actor, calls, clock } = await pending({
			told: () => Promise.reject(NOT_FOUND),
			pledge: async () => answers.shift() ?? IRA_PLEDGE
		});
		actor.send({ type: 'TELL_ORGANIZATION' });
		await settle();

		actor.send({ type: 'TELL_ORGANIZATION' });
		actor.send({ type: 'SET_CHALLENGE_INTERACTIVE', interactive: true });
		clock.advance(PORT_TIMEOUT_MS * 3);
		expect(toState(actor.getSnapshot())).toMatchObject({ phase: 'telling' });

		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_solved' });
		await settle();
		expect(calls.pledge.map((request) => request.turnstileToken)).toEqual([
			'tk_ready',
			'tk_solved'
		]);
		expect(toState(actor.getSnapshot())).toMatchObject({ phase: 'pending', resave: 'done' });
	});

	it('runs that wait again from when the challenge leaves interactive mode without a token', async () => {
		const { actor, calls, clock } = await pending({ told: () => Promise.reject(NOT_FOUND) });
		actor.send({ type: 'TELL_ORGANIZATION' });
		await settle();

		actor.send({ type: 'TELL_ORGANIZATION' });
		actor.send({ type: 'SET_CHALLENGE_INTERACTIVE', interactive: true });
		clock.advance(PORT_TIMEOUT_MS * 2);
		actor.send({ type: 'SET_CHALLENGE_INTERACTIVE', interactive: false });
		clock.advance(PORT_TIMEOUT_MS - 1);
		expect(toState(actor.getSnapshot())).toMatchObject({ phase: 'telling' });

		clock.advance(1);
		expect(toState(actor.getSnapshot())).toMatchObject({
			phase: 'pending',
			refused: true,
			resave: 'needed'
		});
		expect(calls.pledge).toHaveLength(1);
	});

	it('stands on the refusal at once for that second save where the challenge cannot be shown', async () => {
		const { actor, calls } = await pending({ told: () => Promise.reject(NOT_FOUND) });
		actor.send({ type: 'TELL_ORGANIZATION' });
		await settle();

		actor.send({
			type: 'CHALLENGE_UNAVAILABLE',
			failure: { message: 'The security check could not be shown.', fix: 'Check the sitekey.' }
		});
		actor.send({ type: 'TELL_ORGANIZATION' });
		expect(toState(actor.getSnapshot())).toMatchObject({
			phase: 'pending',
			refused: true,
			resave: 'needed'
		});
		// the report stands, since no token is coming: every press after it is refused as quickly.
		actor.send({ type: 'TELL_ORGANIZATION' });
		expect(toState(actor.getSnapshot())).toMatchObject({ phase: 'pending', refused: true });
		expect(calls.pledge).toHaveLength(1);
	});

	it('sends that second save once more under a fresh id when its id is taken, and stands on the refusal after two', async () => {
		const answers: (() => Promise<Quote>)[] = [
			async () => IRA_PLEDGE,
			() => Promise.reject(ID_TAKEN),
			async () => savedUnder('pledge-3'),
			() => Promise.reject(ID_TAKEN),
			() => Promise.reject(ID_TAKEN)
		];
		const { actor, calls } = await pending({
			told: () => Promise.reject(NOT_FOUND),
			pledge: () => answers.shift()?.() ?? neverAnswers()
		});
		const press = async (token: string) => {
			actor.send({ type: 'TELL_ORGANIZATION' });
			actor.send({ type: 'SET_TURNSTILE_TOKEN', token });
			await settle();
		};
		actor.send({ type: 'TELL_ORGANIZATION' });
		await settle();

		await press('tk_2');
		expect(toState(actor.getSnapshot())).toMatchObject({ phase: 'telling' });
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_3' });
		await settle();
		expect(calls.pledge.map((request) => request.pledgeId)).toEqual([
			'pledge-1',
			'pledge-2',
			'pledge-3'
		]);
		expect(toState(actor.getSnapshot())).toMatchObject({
			resave: 'done',
			pledge: { id: 'pledge-3' }
		});

		// lost again, and this time both sends are refused.
		actor.send({ type: 'TELL_ORGANIZATION' });
		await settle();
		await press('tk_4');
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_5' });
		await settle();
		expect(calls.pledge).toHaveLength(5);
		expect(toState(actor.getSnapshot())).toMatchObject({
			phase: 'pending',
			refused: true,
			resave: 'needed'
		});
	});

	it('tells nobody when that second save answers another pledge or none at all', async () => {
		let save: () => Promise<Quote> = async () => IRA_PLEDGE;
		const { actor, calls, clock } = await pending({
			told: () => Promise.reject(NOT_FOUND),
			pledge: () => save()
		});
		actor.send({ type: 'TELL_ORGANIZATION' });
		await settle();

		save = async () => ({
			...IRA_PLEDGE,
			pledge: { ...IRA_PLEDGE.pledge, id: 'pledge-other' } as NonNullable<Quote['pledge']>
		});
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_2' });
		actor.send({ type: 'TELL_ORGANIZATION' });
		await settle();
		expect(toState(actor.getSnapshot())).toMatchObject({ phase: 'pending', refused: true });
		expect(toState(actor.getSnapshot())).toMatchObject({ pledge: IRA_PLEDGE.pledge });

		save = neverAnswers;
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_3' });
		actor.send({ type: 'TELL_ORGANIZATION' });
		clock.advance(PORT_TIMEOUT_MS);
		expect(toState(actor.getSnapshot())).toMatchObject({ phase: 'pending', refused: true });
		expect(calls.pledge).toHaveLength(3);
		expect(calls.told).toHaveLength(1);
	});

	it('stands on the instructions with the refusal when the press goes unanswered', async () => {
		const { actor, clock } = await pending({ told: neverAnswers });
		actor.send({ type: 'TELL_ORGANIZATION' });
		clock.advance(PORT_TIMEOUT_MS);
		expect(toState(actor.getSnapshot())).toMatchObject({ phase: 'pending', refused: true });
	});
});

describe('a stock pledge', () => {
	const STOCK_CONFIG: FormConfig = { ...CONFIG, paymentMethods: ['card', 'stock'] };
	const STOCK_PLEDGE: Quote = {
		paymentToken: 'pledge-1',
		feeMinor: 0,
		totalMinor: 0,
		pledge: {
			id: 'pledge-1',
			method: 'stock',
			reference: 'CFCP-AAPL-7Q2D',
			receiptTo: 'donor@example.org',
			ticker: 'AAPL',
			shares: '50',
			deliverTo: 'Harbor Street Securities',
			dtcNumber: '0164',
			accountNumber: 'Z12-345678',
			accountName: 'Acme Relief Fund'
		}
	};

	/**
	 * the details step filled in, with a token minted, on a form taking stock, where the payment box is
	 * the picker and a stock gift is saved from this step (`pressesOnDetails`).
	 */
	function detailsGiven(options: HarnessOptions = {}) {
		const h = atDetails({
			config: STOCK_CONFIG,
			railFromPick: false,
			pledge: async () => STOCK_PLEDGE,
			...options
		});
		h.actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		h.actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_ready' });
		return h;
	}

	it('saves the shares of the ticker, with no amount and no fee, and shows its pending screen', async () => {
		const { actor, calls } = detailsGiven();
		actor.send({ type: 'PLEDGE_STOCK', ticker: 'AAPL', shares: '50' });
		await settle();

		expect(calls.quote).toEqual([]);
		expect(calls.pledge).toEqual([
			{
				formId: 'frm_a8x2k9',
				method: 'stock',
				pledgeId: 'pledge-1',
				ticker: 'AAPL',
				shares: '50',
				frequency: 'one_time',
				email: 'donor@example.org',
				firstName: 'Ada',
				lastName: 'Lovelace',
				consentedToContact: false,
				turnstileToken: 'tk_ready'
			}
		]);
		expect(toState(actor.getSnapshot())).toMatchObject({
			step: 'pledged',
			phase: 'pending',
			pledge: STOCK_PLEDGE.pledge
		});
	});

	it('saves nothing on a form that takes no stock', async () => {
		const { actor, calls } = detailsGiven({ config: CONFIG });
		actor.send({ type: 'PLEDGE_STOCK', ticker: 'AAPL', shares: '50' });
		await settle();

		expect(calls.pledge).toEqual([]);
		expect(actor.getSnapshot().value).toBe('details');
	});

	it('saves nothing before the details a receipt needs are given', async () => {
		const { actor, calls } = atDetails({ config: STOCK_CONFIG });
		actor.send({ type: 'PLEDGE_STOCK', ticker: 'AAPL', shares: '50' });
		await settle();

		expect(calls.pledge).toEqual([]);
		expect(actor.getSnapshot().value).toBe('details');
	});

	// the failed screen's Try again is the stock pledge pressed again: no projection after it is the
	// review step, so no Donate press is drawn, and the save it makes is the pledge's.
	it('retries the stock pledge on a Try again, never through the review step’s Donate press', async () => {
		let answer: () => Promise<Quote> = () => Promise.reject(new TypeError('Failed to fetch'));
		const { actor, calls } = detailsGiven({ pledge: () => answer() });
		actor.send({ type: 'PLEDGE_STOCK', ticker: 'AAPL', shares: '50' });
		await settle();
		expect(actor.getSnapshot().value).toBe('failed');

		const steps: string[] = [];
		actor.subscribe((snapshot) => steps.push(toState(snapshot).step));
		answer = async () => STOCK_PLEDGE;
		actor.send({ type: 'RETRY' });
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_again' });
		await settle();

		expect(steps).not.toContain('give');
		expect(calls.quote).toEqual([]);
		expect(calls.pledge).toMatchObject([
			{ method: 'stock', pledgeId: 'pledge-1', ticker: 'AAPL', shares: '50' },
			{ method: 'stock', pledgeId: 'pledge-1', ticker: 'AAPL', shares: '50' }
		]);
		expect(actor.getSnapshot().matches({ pledged: 'pending' })).toBe(true);
	});
});

describe('what the donor gives', () => {
	const COINS = [
		{ coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'btc', memoRequired: false },
		{ coin: 'eth', ticker: 'eth', name: 'Ethereum', network: 'eth', memoRequired: false }
	];
	const EVERYTHING: FormConfig = {
		...CONFIG,
		paymentMethods: ['card', 'ach', 'crypto', 'stock'],
		coins: COINS
	};
	const BTC_QUOTE: Quote = {
		paymentToken: 'don_btc_1',
		feeMinor: 0,
		totalMinor: 48_210,
		deposit: {
			address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
			memo: null,
			coin: 'btc',
			network: 'btc',
			coinAmount: '0.005',
			validUntil: new Date(EPOCH + 6 * 24 * 60 * 60 * 1000).toISOString(),
			qr: { rows: ['101', '010', '101'] }
		}
	};

	it('gives in the deployment’s own currency until the donor picks otherwise', () => {
		const { actor } = harness({ config: EVERYTHING });

		expect(actor.getSnapshot().context.draft.unit).toBeUndefined();
		expect(unitsOffered(actor.getSnapshot().context)).toEqual({ coin: true, stock: true });
	});

	it('offers a coin only where crypto is taken with a coin to send, and stock only where it is taken', () => {
		const offered = (config: FormConfig) =>
			unitsOffered(harness({ config }).actor.getSnapshot().context);

		expect(offered(CONFIG)).toEqual({ coin: false, stock: false });
		expect(offered({ ...EVERYTHING, coins: [] })).toEqual({ coin: false, stock: true });
		expect(offered({ ...EVERYTHING, paymentMethods: ['card', 'crypto'] })).toEqual({
			coin: true,
			stock: false
		});
	});

	it('refuses a pick the deployment does not offer', () => {
		const { actor } = harness({ config: { ...CONFIG, coins: COINS } });

		actor.send({ type: 'SET_UNIT', unit: { kind: 'coin', coin: 'btc' } });
		actor.send({ type: 'SET_UNIT', unit: { kind: 'stock', ticker: 'AAPL' } });
		expect(actor.getSnapshot().context.draft.unit).toBeUndefined();

		const offering = harness({ config: EVERYTHING }).actor;
		offering.send({ type: 'SET_UNIT', unit: { kind: 'coin', coin: 'doge' } });
		expect(offering.getSnapshot().context.draft.unit).toBeUndefined();
	});

	it('makes a coin or stock gift one-time, and refuses Monthly while it is one', () => {
		const { actor } = harness({ config: EVERYTHING, opening: { monthly: true } });
		expect(actor.getSnapshot().context.draft.frequency).toBe('monthly');

		actor.send({ type: 'SET_UNIT', unit: { kind: 'coin', coin: 'btc' } });
		expect(actor.getSnapshot().context.draft).toMatchObject({
			unit: { kind: 'coin', coin: 'btc' },
			frequency: 'one_time'
		});

		actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
		expect(actor.getSnapshot().context.draft.frequency).toBe('one_time');

		actor.send({ type: 'SET_UNIT', unit: { kind: 'stock', ticker: 'AAPL' } });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
		expect(actor.getSnapshot().context.draft.frequency).toBe('one_time');
	});

	it('restores nothing else when the donor picks the currency again', () => {
		const { actor } = harness({ config: EVERYTHING, opening: { monthly: true } });
		actor.send({ type: 'SET_UNIT', unit: { kind: 'coin', coin: 'btc' } });

		actor.send({ type: 'SET_UNIT', unit: { kind: 'currency' } });

		expect(actor.getSnapshot().context.draft).toMatchObject({
			unit: { kind: 'currency' },
			frequency: 'one_time'
		});
		actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
		expect(actor.getSnapshot().context.draft.frequency).toBe('monthly');
	});

	/** a donor on the first step who has picked BTC, on a surface pricing every amount as asked. */
	function onCoin(options: HarnessOptions = {}) {
		const h = harness({ config: EVERYTHING, ...options });
		h.actor.send({ type: 'SET_UNIT', unit: { kind: 'coin', coin: 'btc' } });
		return h;
	}

	it('prices the coin amount once the donor stops typing, as decimal text', async () => {
		const { actor, calls, clock } = onCoin({ estimate: async () => 48_210 });

		actor.send({ type: 'SET_QUANTITY', quantity: '0.00' });
		clock.advance(ESTIMATE_DEBOUNCE_MS - 1);
		actor.send({ type: 'SET_QUANTITY', quantity: '0.005' });
		clock.advance(ESTIMATE_DEBOUNCE_MS - 1);
		expect(calls.estimate).toEqual([]);

		clock.advance(1);
		await settle();
		expect(calls.estimate).toEqual([{ formId: 'frm_a8x2k9', coin: 'btc', amount: '0.005' }]);
		expect(coinEstimate(actor.getSnapshot().context)).toEqual({ status: 'priced', minor: 48_210 });
	});

	it('keeps the newest amount’s answer and drops a stale one that lands after it', async () => {
		const answers: Record<string, (minor: number) => void> = {};
		const signals: Record<string, AbortSignal> = {};
		const { actor, clock } = onCoin({
			estimate: ({ amount }, signal) => {
				signals[amount] = signal;
				return new Promise((resolve) => {
					answers[amount] = resolve;
				});
			}
		});

		actor.send({ type: 'SET_QUANTITY', quantity: '1' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		actor.send({ type: 'SET_QUANTITY', quantity: '2' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		expect(signals['1']?.aborted).toBe(true);
		expect(coinEstimate(actor.getSnapshot().context)).toEqual({ status: 'pricing' });

		answers['2']?.(200_000);
		await settle();
		answers['1']?.(100_000);
		await settle();
		expect(coinEstimate(actor.getSnapshot().context)).toEqual({ status: 'priced', minor: 200_000 });
	});

	it('states no estimate for an amount the surface cannot price or did not answer for', async () => {
		let answer: () => Promise<number | null> = async () => null;
		const { actor, clock } = onCoin({ estimate: () => answer() });

		actor.send({ type: 'SET_QUANTITY', quantity: '0.005' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();
		expect(coinEstimate(actor.getSnapshot().context)).toEqual({ status: 'unpriced' });

		answer = () => Promise.reject(new TypeError('Failed to fetch'));
		actor.send({ type: 'SET_QUANTITY', quantity: '0.006' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();
		expect(coinEstimate(actor.getSnapshot().context)).toEqual({ status: 'unpriced' });
	});

	it('asks again when the donor retypes the same amount a failed read was for', async () => {
		let answer: () => Promise<number | null> = () =>
			Promise.reject(new TypeError('Failed to fetch'));
		const { actor, calls, clock } = onCoin({ estimate: () => answer() });
		actor.send({ type: 'SET_QUANTITY', quantity: '0.005' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();
		expect(coinEstimate(actor.getSnapshot().context)).toEqual({ status: 'unpriced' });

		answer = async () => 48_210;
		actor.send({ type: 'SET_QUANTITY', quantity: '0.005' });
		expect(coinEstimate(actor.getSnapshot().context)).toEqual({ status: 'pricing' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();

		expect(calls.estimate).toHaveLength(2);
		expect(coinEstimate(actor.getSnapshot().context)).toEqual({ status: 'priced', minor: 48_210 });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('details');
	});

	it('asks again when the donor picks the coin again after a failed read, and not once it priced', async () => {
		let answer: () => Promise<number | null> = async () => null;
		const { actor, calls, clock } = onCoin({
			estimate: () => answer(),
			quote: () => Promise.reject({ code: 'above_maximum', message: 'refused' })
		});
		const btc = { kind: 'coin', coin: 'btc' } as const;
		actor.send({ type: 'SET_QUANTITY', quantity: '0.005' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();
		expect(coinEstimate(actor.getSnapshot().context)).toEqual({ status: 'unpriced' });

		answer = async () => 48_210;
		actor.send({ type: 'SET_UNIT', unit: btc });
		expect(actor.getSnapshot().value).toBe('amount');
		expect(actor.getSnapshot().context.draft).toMatchObject({ unit: btc, quantity: '0.005' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();
		expect(calls.estimate).toHaveLength(2);
		expect(coinEstimate(actor.getSnapshot().context)).toEqual({ status: 'priced', minor: 48_210 });

		// priced, pressed through to the processor, and its refusal of the amount standing on step 1.
		actor.send({ type: 'CONTINUE' });
		actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_ready' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		const before = actor.getSnapshot();
		expect(before.context.coinRefusal).toEqual({ code: 'above_maximum', coin: 'btc' });

		actor.send({ type: 'SET_UNIT', unit: btc });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();

		const after = actor.getSnapshot();
		expect(calls.estimate).toHaveLength(2);
		expect(after.value).toEqual(before.value);
		expect(after.context.draft).toEqual(before.context.draft);
		expect(after.context.coinPrice).toEqual(before.context.coinPrice);
		expect(after.context.coinRefusal).toEqual(before.context.coinRefusal);
		expect(toState(after)).toEqual(toState(before));

		actor.send({ type: 'SET_QUANTITY', quantity: '0.005' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();
		expect(calls.estimate).toHaveLength(2);
		expect(coinEstimate(actor.getSnapshot().context)).toEqual({ status: 'priced', minor: 48_210 });
	});

	it('keeps saying a refused coin is refused once its amount is retyped', async () => {
		const { actor, clock } = await coinDetails({
			quote: () => Promise.reject({ code: 'coin_not_accepted', message: 'refused' })
		});
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(toState(actor.getSnapshot())).toMatchObject({
			step: 'amount',
			coinRefusal: { code: 'coin_not_accepted', coin: 'btc' }
		});

		actor.send({ type: 'SET_QUANTITY', quantity: '0.006' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();
		actor.send({ type: 'CONTINUE' });

		expect(toState(actor.getSnapshot())).toMatchObject({
			step: 'amount',
			coinRefusal: { code: 'coin_not_accepted', coin: 'btc' }
		});
	});

	it('states the amount unpriced once a read has not answered in time, and aborts it', async () => {
		let signal: AbortSignal | undefined;
		const { actor, clock } = onCoin({
			estimate: (_input, aborted) => {
				signal = aborted;
				return new Promise(() => {});
			}
		});
		actor.send({ type: 'SET_QUANTITY', quantity: '0.005' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		clock.advance(PORT_TIMEOUT_MS - 1);
		expect(coinEstimate(actor.getSnapshot().context)).toEqual({ status: 'pricing' });

		clock.advance(1);
		await settle();
		expect(coinEstimate(actor.getSnapshot().context)).toEqual({ status: 'unpriced' });
		expect(signal?.aborted).toBe(true);
	});

	it('drops a failed read for an amount or a coin no longer in the box', async () => {
		const fails: Record<string, () => void> = {};
		const { actor, clock } = onCoin({
			estimate: ({ coin, amount }) =>
				new Promise((resolve, reject) => {
					fails[`${coin}:${amount}`] = () => reject(new TypeError('Failed to fetch'));
					if (coin === 'eth') resolve(1_500);
				})
		});
		actor.send({ type: 'SET_QUANTITY', quantity: '1' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		actor.send({ type: 'SET_QUANTITY', quantity: '2' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		fails['btc:1']?.();
		await settle();
		expect(coinEstimate(actor.getSnapshot().context)).toEqual({ status: 'pricing' });

		actor.send({ type: 'SET_UNIT', unit: { kind: 'coin', coin: 'eth' } });
		actor.send({ type: 'SET_QUANTITY', quantity: '2' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		fails['btc:2']?.();
		await settle();
		expect(coinEstimate(actor.getSnapshot().context)).toEqual({ status: 'priced', minor: 1_500 });
	});

	it('changes nothing when the donor picks the currency or the stock already picked', async () => {
		/** what a pick of the same unit must leave as it was, and the screen drawn off it. */
		const kept = (snapshot: ReturnType<typeof actor.getSnapshot>) => ({
			value: snapshot.value,
			draft: snapshot.context.draft,
			payerDraft: snapshot.context.payerDraft,
			coinRefusal: snapshot.context.coinRefusal,
			refusedCoins: snapshot.context.refusedCoins,
			state: toState(snapshot)
		});
		const { actor, calls, clock } = harness({ config: EVERYTHING, estimate: async () => 48_210 });
		const currency = { kind: 'currency' } as const;
		actor.send({ type: 'SET_UNIT', unit: currency });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
		actor.send({ type: 'SET_AMOUNT', amountMinor: 2500 });
		actor.send({ type: 'CONTINUE' });
		actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_ready' });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('give');
		actor.send({ type: 'TOGGLE_FEE_COVERAGE' });
		const covers = actor.getSnapshot().context.payerDraft.coversFee;
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		const before = kept(actor.getSnapshot());
		expect(before.draft).toMatchObject({ unit: currency, amountMinor: 2500, frequency: 'monthly' });

		actor.send({ type: 'SET_UNIT', unit: currency });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();

		expect(kept(actor.getSnapshot())).toEqual(before);
		expect(actor.getSnapshot().context.payerDraft.coversFee).toBe(covers);

		const stock = { kind: 'stock', ticker: 'AAPL' } as const;
		actor.send({ type: 'SET_UNIT', unit: stock });
		actor.send({ type: 'SET_QUANTITY', quantity: '50' });
		const held = kept(actor.getSnapshot());
		expect(held.draft).toMatchObject({ unit: stock, quantity: '50', frequency: 'one_time' });

		actor.send({ type: 'SET_UNIT', unit: stock });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();

		expect(kept(actor.getSnapshot())).toEqual(held);
		expect(calls.estimate).toEqual([]);
	});

	it('refuses Continue on a coin amount with no estimate, as a quantity still missing', async () => {
		const { actor, clock } = onCoin({ estimate: async () => null });
		actor.send({ type: 'SET_QUANTITY', quantity: '0.005' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();

		actor.send({ type: 'CONTINUE' });

		expect(actor.getSnapshot().value).toBe('amount');
		expect(toState(actor.getSnapshot())).toMatchObject({ step: 'amount', missing: ['quantity'] });
	});

	// a coin amount priced outside the form's bounds is refused as the currency's is, with the bounds
	// sentence, from the answer until a newer amount prices inside them.
	it('refuses Continue on a coin amount priced outside the bounds as an amount, until one prices inside', async () => {
		const prices: Record<string, number> = { '0.00001': 95, '0.000012': 114, '0.005': 48_210 };
		const { actor, clock } = onCoin({ estimate: async ({ amount }) => prices[amount] ?? null });
		actor.send({ type: 'SET_QUANTITY', quantity: '0.00001' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();

		actor.send({ type: 'CONTINUE' });
		expect(toState(actor.getSnapshot())).toMatchObject({ step: 'amount', missing: ['amount'] });

		actor.send({ type: 'SET_QUANTITY', quantity: '0.000012' });
		expect(toState(actor.getSnapshot())).toMatchObject({ missing: ['amount'] });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();
		expect(toState(actor.getSnapshot())).toMatchObject({ missing: ['amount'] });

		actor.send({ type: 'SET_QUANTITY', quantity: '0.005' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();
		expect(toState(actor.getSnapshot())).toMatchObject({ missing: [] });

		actor.send({ type: 'SET_QUANTITY', quantity: '' });
		expect(toState(actor.getSnapshot())).toMatchObject({ missing: ['quantity'] });
	});

	// the currency's amount names the form's bounds; a coin's or a share count's box is a quantity,
	// which no sentence names, so a renderer marks the box alone.
	it('refuses Continue on an empty coin or share box as a quantity missing, never an amount', () => {
		const { actor } = onCoin();
		actor.send({ type: 'CONTINUE' });
		expect(toState(actor.getSnapshot())).toMatchObject({ step: 'amount', missing: ['quantity'] });

		actor.send({ type: 'SET_UNIT', unit: { kind: 'stock', ticker: 'AAPL' } });
		actor.send({ type: 'CONTINUE' });
		expect(toState(actor.getSnapshot())).toMatchObject({ step: 'amount', missing: ['quantity'] });

		actor.send({ type: 'SET_UNIT', unit: { kind: 'currency' } });
		actor.send({ type: 'CLEAR_AMOUNT' });
		expect(toState(actor.getSnapshot())).toMatchObject({ step: 'amount', missing: ['amount'] });
	});

	it('decides a coin gift at its estimate when the donor presses Continue', async () => {
		const { actor, clock } = onCoin({ estimate: async () => 48_210 });
		actor.send({ type: 'SET_QUANTITY', quantity: ' .0050 ' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();

		actor.send({ type: 'CONTINUE' });

		expect(actor.getSnapshot().value).toBe('details');
		expect(actor.getSnapshot().context.fv).toMatchObject({
			amountMinor: 48_210,
			frequency: 'one_time',
			inKind: { kind: 'coin', coin: 'btc', quantity: '0.005' }
		});
	});

	it('goes on by itself once the price lands, from a Continue pressed before it did', async () => {
		const { actor, clock } = onCoin({ estimate: async () => 48_210 });
		actor.send({ type: 'SET_QUANTITY', quantity: '0.005' });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('amount');

		clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();

		expect(actor.getSnapshot().value).toBe('details');
		expect(actor.getSnapshot().context.fv).toMatchObject({
			amountMinor: 48_210,
			inKind: { kind: 'coin', coin: 'btc', quantity: '0.005' }
		});
	});

	it('forgets a Continue pressed before the price when the donor types another amount', async () => {
		const { actor, clock } = onCoin({ estimate: async () => 48_210 });
		actor.send({ type: 'SET_QUANTITY', quantity: '0.005' });
		actor.send({ type: 'CONTINUE' });

		actor.send({ type: 'SET_QUANTITY', quantity: '0.05' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();

		expect(coinEstimate(actor.getSnapshot().context)).toEqual({ status: 'priced', minor: 48_210 });
		expect(actor.getSnapshot().value).toBe('amount');
	});

	it('decides a stock gift as a decimal count of shares, with nothing priced', () => {
		const { actor, calls, clock } = harness({ config: EVERYTHING });
		actor.send({ type: 'SET_UNIT', unit: { kind: 'stock', ticker: 'AAPL' } });

		for (const refused of ['', '0', '-5', '1e3', '1.1234567', '10000001', '1,000']) {
			actor.send({ type: 'SET_QUANTITY', quantity: refused });
			actor.send({ type: 'CONTINUE' });
			expect(actor.getSnapshot().value).toBe('amount');
		}

		actor.send({ type: 'SET_QUANTITY', quantity: '012.50' });
		clock.advance(ESTIMATE_DEBOUNCE_MS);
		actor.send({ type: 'CONTINUE' });

		expect(calls.estimate).toEqual([]);
		expect(actor.getSnapshot().context.fv).toMatchObject({
			frequency: 'one_time',
			inKind: { kind: 'stock', ticker: 'AAPL', shares: '12.5' }
		});
	});

	/** the details step of a priced BTC gift, filled in, with a token minted. */
	async function coinDetails(options: HarnessOptions = {}) {
		const h = onCoin({ estimate: async () => 48_210, quote: async () => BTC_QUOTE, ...options });
		h.actor.send({ type: 'SET_QUANTITY', quantity: '0.005' });
		h.clock.advance(ESTIMATE_DEBOUNCE_MS);
		await settle();
		h.actor.send({ type: 'CONTINUE' });
		h.actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		h.actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_ready' });
		return h;
	}

	it('takes a coin gift from the details step to the review step, on the coin’s rail, minting nothing', async () => {
		const { actor, calls } = await coinDetails();

		actor.send({ type: 'CONTINUE' });
		await settle();

		expect(actor.getSnapshot().value).toBe('give');
		expect(actor.getSnapshot().context.payerDraft).toMatchObject({ method: 'crypto', coin: 'btc' });
		expect(calls.quote).toEqual([]);
	});

	it('sends a coin gift from the review step’s press to its address, at the estimate', async () => {
		const { actor, calls } = await coinDetails();
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'TOGGLE_FEE_COVERAGE' });

		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote).toMatchObject([
			{
				method: 'crypto',
				coin: 'btc',
				amountMinor: 48_210,
				coversFee: false,
				frequency: 'one_time'
			}
		]);
		expect(actor.getSnapshot().matches('awaitingDeposit')).toBe(true);
	});

	it('reaches a coin gift’s review step by its mark, as a money gift’s', async () => {
		const { actor } = await coinDetails();
		actor.send({ type: 'GO_TO_STEP', step: 'give' });
		expect(actor.getSnapshot().value).toBe('give');
	});

	// the review step's Continue is the press a Try again stands the donor in front of again.
	it('lands a Try again after a failed coin quote on the review step, whose press mints again', async () => {
		let answer: () => Promise<Quote> = () => Promise.reject(new TypeError('Failed to fetch'));
		const { actor, calls } = await coinDetails({ quote: () => answer() });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().value).toBe('failed');

		answer = async () => BTC_QUOTE;
		actor.send({ type: 'RETRY' });
		expect(actor.getSnapshot().value).toBe('give');
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_again' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote).toMatchObject([
			{ method: 'crypto', coin: 'btc' },
			{ method: 'crypto', coin: 'btc', turnstileToken: 'tk_again' }
		]);
		expect(actor.getSnapshot().matches('awaitingDeposit')).toBe(true);
	});

	// the payment box carries money alone, so its never coming up leaves a gift in kind to give.
	const BOX_DOWN = {
		type: 'PAYMENT_UNAVAILABLE',
		failure: { message: 'The payment fields could not be shown.' }
	} as const;

	it('keeps a coin gift going when the payment box never came up', async () => {
		const { actor, calls } = await coinDetails();
		actor.send(BOX_DOWN);
		expect(actor.getSnapshot().value).toBe('details');

		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote).toMatchObject([{ method: 'crypto', coin: 'btc' }]);
		expect(actor.getSnapshot().matches('awaitingDeposit')).toBe(true);
	});

	it('refuses money once it reaches its review step with no payment box, and goes back to pick again', () => {
		const { actor } = harness({ config: EVERYTHING });
		actor.send(BOX_DOWN);
		expect(actor.getSnapshot().value).toBe('amount');

		actor.send({ type: 'CONTINUE' });
		actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		actor.send({ type: 'CONTINUE' });
		expect(toState(actor.getSnapshot())).toEqual({
			step: 'failed',
			message: 'The payment fields could not be shown.'
		});

		actor.send({ type: 'RETRY' });
		expect(actor.getSnapshot().value).toBe('amount');
	});

	it('offers no fund’s button on a coin gift’s review step', async () => {
		const funded: FormConfig = {
			...EVERYTHING,
			paymentMethods: [...EVERYTHING.paymentMethods, 'daf']
		};
		const { actor } = await coinDetails({ config: funded });
		actor.send({ type: 'CONTINUE' });

		expect(fundIsOffered(actor.getSnapshot())).toBe(false);
		actor.send({ type: 'OPEN_FUND' });
		expect(actor.getSnapshot().value).toBe('give');
	});

	// the switch stands where the deployment sets it (`DEFAULT_COVERS_FEE` in ./value.ts) until the
	// donor moves it, and the quote is minted for the fee on the coin rail's own rule.
	it('covers the fee on a coin gift as the deployment sets it, at the coin rail’s rule', async () => {
		const { actor, calls } = await coinDetails();
		actor.send({ type: 'CONTINUE' });

		expect(actor.getSnapshot().context.estimate).toEqual({ feeMinor: 487, totalMinor: 48_697 });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote).toMatchObject([{ method: 'crypto', amountMinor: 48_210, coversFee: true }]);
	});

	/**
	 * the details step of 50 shares of AAPL, filled in, with a token minted, where the payment box is
	 * the picker and a stock gift has no review step (`pressesOnDetails`).
	 */
	function stockDetails(options: HarnessOptions = {}) {
		const h = harness({ config: EVERYTHING, railFromPick: false, ...options });
		h.actor.send({ type: 'SET_UNIT', unit: { kind: 'stock', ticker: 'AAPL' } });
		h.actor.send({ type: 'SET_QUANTITY', quantity: '50' });
		h.actor.send({ type: 'CONTINUE' });
		h.actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		h.actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_ready' });
		return h;
	}

	it('saves a stock gift from the details step’s Continue, as the shares picked', async () => {
		const { actor, calls } = stockDetails();
		actor.send({ type: 'CONTINUE' });
		await settle();

		expect(calls.quote).toEqual([]);
		expect(calls.pledge).toMatchObject([
			{ method: 'stock', ticker: 'AAPL', shares: '50', frequency: 'one_time' }
		]);
	});

	// a stock pledge states shares and no amount, so it carries no fee decision at all
	// (`StockPledgeRequest` in ./v1.ts), whichever way the switch stands.
	it('sends a stock gift with no fee decision while the switch stands at its default', async () => {
		const { actor, calls } = stockDetails();
		expect(actor.getSnapshot().context.payerDraft.coversFee).toBeUndefined();
		actor.send({ type: 'CONTINUE' });
		await settle();

		expect(calls.pledge).toHaveLength(1);
		expect(calls.pledge[0]).not.toHaveProperty('coversFee');
		expect(calls.pledge[0]).not.toHaveProperty('amountMinor');
	});

	it('reaches no money step by a mark while the gift is in kind', () => {
		const { actor } = stockDetails();
		actor.send({ type: 'GO_TO_STEP', step: 'give' });
		expect(actor.getSnapshot().value).toBe('details');
	});

	// a failed stock save, and a donor who goes back and gives money instead: no stock save is made
	// for that press, and it pays by the rail the money step shows.
	it('pays by the donor’s own method after a failed stock save they went back from', async () => {
		const { actor, calls } = stockDetails({
			pledge: () => Promise.reject(new TypeError('Failed to fetch'))
		});
		actor.send({ type: 'CONTINUE' });
		await settle();
		actor.send({ type: 'RETRY' });
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		expect(actor.getSnapshot().value).toBe('amount');
		actor.send({ type: 'SET_UNIT', unit: { kind: 'currency' } });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SET_METHOD', method: 'card' });
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_again' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.pledge).toHaveLength(1);
		expect(calls.quote).toMatchObject([{ method: 'card', turnstileToken: 'tk_again' }]);
	});

	// the payment box is mounted for the card's life and reports on its own schedule: a report while
	// a stock press waits on its token is the rail the box shows, and never the press's own.
	it('saves the held stock press, not a card gift, when the payment box reports a rail meanwhile', async () => {
		const { actor, calls } = stockDetails();
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_ready' });
		actor.send({ type: 'CONTINUE' });
		await settle();
		actor.send({ type: 'RETRY' });

		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_again' });
		await settle();

		expect(calls.quote).toEqual([]);
		expect(calls.pledge).toHaveLength(2);
	});

	// the same ticker or shares sent again is refused again, so Try again goes where they are picked.
	it.each([
		{ code: 'ticker_not_listed', field: 'ticker' },
		{ code: 'pledge_detail_invalid', field: 'shares' }
	])('takes Try again to the first step after a $code refusal', async (refusal) => {
		const { actor, calls } = stockDetails({
			pledge: () => Promise.reject({ ...refusal, message: 'refused' })
		});
		actor.send({ type: 'CONTINUE' });
		await settle();
		expect(actor.getSnapshot().value).toBe('failed');

		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_again' });
		actor.send({ type: 'RETRY' });
		await settle();

		expect(actor.getSnapshot().value).toBe('amount');
		expect(calls.pledge).toHaveLength(1);
	});

	/** the details step's stock press held on an interactive challenge, its token not yet minted. */
	function heldOnPuzzle() {
		const h = harness({ config: EVERYTHING, railFromPick: false });
		h.actor.send({ type: 'SET_UNIT', unit: { kind: 'stock', ticker: 'AAPL' } });
		h.actor.send({ type: 'SET_QUANTITY', quantity: '50' });
		h.actor.send({ type: 'CONTINUE' });
		h.actor.send({
			type: 'SET_CONTACT',
			email: 'donor@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace'
		});
		h.actor.send({ type: 'CONTINUE' });
		h.actor.send({ type: 'SET_CHALLENGE_INTERACTIVE', interactive: true });
		return h;
	}

	it('saves what the donor typed while the puzzle showed', async () => {
		const { actor, calls } = heldOnPuzzle();
		expect(actor.getSnapshot().value).toBe('holding');

		actor.send({ type: 'SET_CONTACT', email: 'ada@example.org', firstName: 'Augusta' });
		actor.send({ type: 'SET_CONSENT', consented: true });
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_solved' });
		await settle();

		expect(calls.pledge).toMatchObject([
			{ email: 'ada@example.org', firstName: 'Augusta', consentedToContact: true }
		]);
	});

	it('takes the held press back to the details step when the donor empties a field', () => {
		const { actor } = heldOnPuzzle();
		actor.send({ type: 'SET_CONTACT', email: '' });

		expect(actor.getSnapshot().value).toBe('details');
		expect(toState(actor.getSnapshot())).toMatchObject({ step: 'details', missing: ['email'] });
		expect(actor.getSnapshot().context.payerDraft.method).not.toBe('stock');
	});
});

/** what a form carries to ask a contribution of a tenth or a fifth of the gift. */
const ASKING = {
	sponsor: { legalName: 'Better Giving, Inc.', ein: '12-3456789' },
	contribution: { options: [0.1, 0.2], startsAt: 0.1 }
} as const satisfies Partial<FormConfig>;

describe('the contribution row', () => {
	/** a sponsored form offering a tenth and a fifth of the gift, which on the $25 gift `atDetails` decides are $2.50 and $5.00. */
	const SPONSORED: FormConfig = {
		...CONFIG,
		...ASKING,
		frequencies: ['one_time', 'monthly', 'yearly']
	};

	const USD_OFFER = CONFIG.currencies[0];

	function contributing(config: FormConfig = SPONSORED, options: HarnessOptions = {}) {
		return readyToSubmit({ ...options, config });
	}

	it('opens with nothing picked, whatever the form starts at, and quotes the gift alone', async () => {
		const { actor, calls } = contributing();
		expect(actor.getSnapshot().context.contribution).toMatchObject({ pick: null });
		// $25.00 grossed up at 2.9% + 30¢.
		expect(actor.getSnapshot().context.estimate).toEqual({ feeMinor: 106, totalMinor: 2606 });

		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote).toHaveLength(1);
		expect(calls.quote[0]).not.toHaveProperty('contributionMinor');
	});

	it('prices the covered fee on the gift and a picked rate together, and sends the rate’s amount', async () => {
		const { actor, calls } = contributing();
		actor.send({ type: 'PICK_CONTRIBUTION', option: 0.1 });
		// $25.00 and $2.50 grossed up at 2.9% + 30¢ is $28.64, where the gift alone is $26.06.
		expect(actor.getSnapshot().context.estimate).toEqual({ feeMinor: 114, totalMinor: 2864 });

		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote).toMatchObject([{ amountMinor: 2500, contributionMinor: 250 }]);
	});

	it('prices a rate half up, and offers no rate whose amount a quote would refuse', async () => {
		const { actor, calls } = contributing({
			...SPONSORED,
			maxAmountMinor: 10_000_000,
			// 12.5% of $25.00 is 312.5 minor units; 2% is 50¢; a hundredth of a percent is a quarter
			// of a cent, which rounds to nothing.
			contribution: { options: [0.0001, 0.02, 0.125, 1] }
		});
		expect(contributionRates(actor.getSnapshot().context.config, 2500, USD_OFFER)).toEqual([
			{ rate: 0.02, minor: 50 },
			{ rate: 0.125, minor: 313 },
			{ rate: 1, minor: 2500 }
		]);
		// 100% of $6,000.00 is over the $5,000.00 a quote takes.
		expect(contributionRates(actor.getSnapshot().context.config, 600_000, USD_OFFER)).toEqual([
			{ rate: 0.0001, minor: 60 },
			{ rate: 0.02, minor: 12_000 },
			{ rate: 0.125, minor: 75_000 }
		]);

		actor.send({ type: 'PICK_CONTRIBUTION', option: 0.0001 });
		expect(actor.getSnapshot().context.contribution).toMatchObject({ pick: null });

		actor.send({ type: 'PICK_CONTRIBUTION', option: 0.02 });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote).toMatchObject([{ contributionMinor: 50 }]);
	});

	it('keeps a picked rate across a walk back, priced on the gift as it now stands', () => {
		const { actor } = contributing();
		actor.send({ type: 'PICK_CONTRIBUTION', option: 0.1 });
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		actor.send({ type: 'SET_AMOUNT', amountMinor: 10_000 });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().context.contribution).toMatchObject({ pick: 0.1 });
		expect(contributionMinor(actor.getSnapshot().context)).toBe(1000);
	});

	it('undoes a picked rate the gift moved out of the row', () => {
		const { actor } = contributing();
		actor.send({ type: 'PICK_CONTRIBUTION', option: 0.2 });
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		// a fifth of $30,000.00 is $6,000.00, over the $5,000.00 a quote takes.
		actor.send({ type: 'SET_AMOUNT', amountMinor: 3_000_000 });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().context.contribution).toMatchObject({ pick: null });
	});

	it('takes a pick back to nothing, the total back to the gift and its covered fee', async () => {
		const { actor, calls } = contributing();
		actor.send({ type: 'PICK_CONTRIBUTION', option: 0.2 });
		expect(shownTotal(actor)).toBe(3121);

		actor.send({ type: 'CLEAR_CONTRIBUTION' });
		expect(actor.getSnapshot().context.contribution).toMatchObject({ pick: null });
		expect(shownTotal(actor)).toBe(2606);

		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote[0]).not.toHaveProperty('contributionMinor');
	});

	it('takes a typed amount only while Custom is picked, and opens Custom empty', async () => {
		const { actor, calls } = contributing();
		actor.send({ type: 'TOGGLE_FEE_COVERAGE' });
		const before = actor.getSnapshot().context.contribution;
		actor.send({ type: 'SET_CONTRIBUTION', amountMinor: 1000 });
		expect(actor.getSnapshot().context.contribution).toBe(before);
		expect(shownTotal(actor)).toBe(2500);

		actor.send({ type: 'PICK_CONTRIBUTION', option: 'custom' });
		expect(actor.getSnapshot().context.contribution).toEqual({
			pick: 'custom',
			typedMinor: null,
			refusal: null
		});
		actor.send({ type: 'SET_CONTRIBUTION', amountMinor: 1000 });
		expect(shownTotal(actor)).toBe(3500);

		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote).toMatchObject([{ contributionMinor: 1000 }]);
	});

	it('takes a custom amount of one cent, and sends it', async () => {
		const { actor, calls } = contributing();
		actor.send({ type: 'PICK_CONTRIBUTION', option: 'custom' });
		actor.send({ type: 'SET_CONTRIBUTION', amountMinor: 1 });
		actor.send({ type: 'COMMIT_CONTRIBUTION' });
		expect(actor.getSnapshot().context.contribution).toMatchObject({ refusal: null });

		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote).toMatchObject([{ contributionMinor: 1 }]);
	});

	it.each([
		['emptied', null],
		['zero', 0]
	] as const)(
		'counts a box %s as nothing while typed, and refuses it as missing once it is left, keeping Custom',
		(_, amountMinor) => {
			const { actor } = contributing();
			actor.send({ type: 'TOGGLE_FEE_COVERAGE' });
			actor.send({ type: 'PICK_CONTRIBUTION', option: 'custom' });
			actor.send({ type: 'SET_CONTRIBUTION', amountMinor: 1000 });
			actor.send({ type: 'SET_CONTRIBUTION', amountMinor });
			expect(actor.getSnapshot().context.contribution).toMatchObject({
				pick: 'custom',
				refusal: null
			});
			expect(shownTotal(actor)).toBe(2500);

			actor.send({ type: 'COMMIT_CONTRIBUTION' });
			expect(actor.getSnapshot().context.contribution).toEqual({
				pick: 'custom',
				typedMinor: amountMinor,
				refusal: 'missing'
			});
			expect(shownTotal(actor)).toBe(2500);

			// the pencil pressed again takes the pick, and the refusal with it, back to nothing.
			actor.send({ type: 'CLEAR_CONTRIBUTION' });
			expect(actor.getSnapshot().context.contribution).toEqual({
				pick: null,
				typedMinor: null,
				refusal: null
			});
		}
	);

	it.each([
		['missing', 0],
		['too_large', 500_001]
	] as const)(
		'refuses an amount %s on leaving the box and on the press, and sends nothing',
		async (refusal, amountMinor) => {
			const { actor, calls } = contributing();
			actor.send({ type: 'TOGGLE_FEE_COVERAGE' });
			actor.send({ type: 'PICK_CONTRIBUTION', option: 'custom' });
			actor.send({ type: 'SET_CONTRIBUTION', amountMinor });
			// not counted while typed, and not refused until the box is left.
			expect(shownTotal(actor)).toBe(2500);
			expect(actor.getSnapshot().context.contribution).toMatchObject({ refusal: null });

			actor.send({ type: 'COMMIT_CONTRIBUTION' });
			expect(actor.getSnapshot().context.contribution).toEqual({
				pick: 'custom',
				typedMinor: amountMinor,
				refusal
			});

			actor.send({ type: 'SUBMIT' });
			await settle();
			expect(actor.getSnapshot().value).toBe('give');
			expect(calls.quote).toEqual([]);
		}
	);

	it('takes 500_000 minor at the cap and refuses 500_001 one past it, on leaving the box and in the quote', async () => {
		const at = contributing();
		at.actor.send({ type: 'PICK_CONTRIBUTION', option: 'custom' });
		at.actor.send({ type: 'SET_CONTRIBUTION', amountMinor: 500_000 });
		at.actor.send({ type: 'COMMIT_CONTRIBUTION' });
		expect(at.actor.getSnapshot().context.contribution).toMatchObject({ refusal: null });
		at.actor.send({ type: 'SUBMIT' });
		await settle();
		expect(at.calls.quote).toMatchObject([{ contributionMinor: 500_000 }]);

		const past = contributing();
		past.actor.send({ type: 'PICK_CONTRIBUTION', option: 'custom' });
		past.actor.send({ type: 'SET_CONTRIBUTION', amountMinor: 500_001 });
		past.actor.send({ type: 'COMMIT_CONTRIBUTION' });
		expect(past.actor.getSnapshot().context.contribution).toMatchObject({ refusal: 'too_large' });
		past.actor.send({ type: 'SUBMIT' });
		await settle();
		expect(past.calls.quote).toEqual([]);
	});

	it('refuses the press itself for an amount typed and never left', async () => {
		const { actor, calls } = contributing();
		actor.send({ type: 'PICK_CONTRIBUTION', option: 'custom' });
		actor.send({ type: 'SET_CONTRIBUTION', amountMinor: 500_001 });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(actor.getSnapshot().value).toBe('give');
		expect(actor.getSnapshot().context.contribution).toMatchObject({ refusal: 'too_large' });
		expect(calls.quote).toEqual([]);

		// typing again takes the refusal back, and a good amount is sent.
		actor.send({ type: 'SET_CONTRIBUTION', amountMinor: 100 });
		expect(actor.getSnapshot().context.contribution).toMatchObject({ refusal: null });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote).toMatchObject([{ contributionMinor: 100 }]);
	});

	it('refuses the press over a Custom pick whose box was never filled, and sends nothing', async () => {
		const { actor, calls } = contributing();
		actor.send({ type: 'PICK_CONTRIBUTION', option: 'custom' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().value).toBe('give');
		expect(actor.getSnapshot().context.contribution).toMatchObject({
			pick: 'custom',
			refusal: 'missing'
		});
		expect(calls.quote).toEqual([]);
	});

	it.each([
		['no sponsor', { ...CONFIG, contribution: { options: [0.1], startsAt: 0.1 } }],
		[
			'no contribution',
			{ ...CONFIG, sponsor: { legalName: 'Better Giving, Inc.', ein: '12-3456789' } }
		]
	])('asks nothing on a form with %s', async (_, config) => {
		const { actor, calls } = contributing(config);
		expect(actor.getSnapshot().context.contribution).toBeNull();
		actor.send({ type: 'PICK_CONTRIBUTION', option: 0.1 });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote[0]).not.toHaveProperty('contributionMinor');
	});

	it.each(['monthly', 'yearly'] as const)(
		'neither counts nor sends a contribution beside a %s gift',
		async (frequency) => {
			const { actor, calls } = contributing();
			actor.send({ type: 'PICK_CONTRIBUTION', option: 0.1 });
			actor.send({ type: 'GO_TO_STEP', step: 'amount' });
			actor.send({ type: 'SET_FREQUENCY', frequency });
			actor.send({ type: 'CONTINUE' });
			actor.send({ type: 'CONTINUE' });
			expect(actor.getSnapshot().context.estimate).toEqual({ feeMinor: 106, totalMinor: 2606 });

			actor.send({ type: 'SUBMIT' });
			await settle();
			expect(calls.quote).toHaveLength(1);
			expect(calls.quote[0]).not.toHaveProperty('contributionMinor');
		}
	);

	// the other two rails without one are a coin gift, whose review step `coinReview` holds, and a
	// stock gift, whose review step takes a holding rather than an amount.
	it.each(['daf', 'ira_qcd'] as const)(
		'neither counts nor takes a contribution on %s',
		(method) => {
			const { actor } = contributing(
				{ ...SPONSORED, paymentMethods: ['card', method] },
				{ method }
			);
			actor.send({ type: 'TOGGLE_FEE_COVERAGE' });
			actor.send({ type: 'PICK_CONTRIBUTION', option: 0.1 });
			expect(shownTotal(actor)).toBe(2500);
			expect(actor.getSnapshot().context.contribution).toMatchObject({ pick: null });
		}
	);

	it('drops the contribution for good where the quote leaves out the one it was sent', async () => {
		const { actor } = contributing(SPONSORED, {
			// the sponsor withdrew it, or the form's switch went off after the page loaded.
			quote: async () => ({ paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 })
		});
		actor.send({ type: 'PICK_CONTRIBUTION', option: 0.1 });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(actor.getSnapshot().value).toBe('confirm');
		expect(actor.getSnapshot().context.contribution).toBeNull();
		expect(actor.getSnapshot().context.reconciliation).toMatchObject({
			kind: 'adjusted',
			shownTotalMinor: 2864,
			totalMinor: 2606
		});

		actor.send({ type: 'GO_TO_STEP', step: 'details' });
		actor.send({ type: 'GO_TO_STEP', step: 'give' });
		expect(actor.getSnapshot().value).toBe('give');
		expect(actor.getSnapshot().context.contribution).toBeNull();
		expect(shownTotal(actor)).toBe(2606);
	});

	it('charges straight through on a quote that carries the contribution sent', async () => {
		const { actor, calls } = contributing(SPONSORED, {
			quote: async () => ({
				paymentToken: 'pi_1_secret_x',
				feeMinor: 114,
				totalMinor: 2864,
				contributionMinor: 250
			})
		});
		actor.send({ type: 'PICK_CONTRIBUTION', option: 0.1 });
		actor.send({ type: 'SUBMIT' });
		await settle();
		await settle();
		expect(calls.confirm).toHaveLength(1);
		expect(actor.getSnapshot().context.contribution).toMatchObject({ pick: 0.1 });
	});

	it('ignores the row while a challenge is being solved, and sends the amount the press held', async () => {
		const { actor, calls } = reviewed({ config: SPONSORED });
		actor.send({ type: 'PICK_CONTRIBUTION', option: 0.1 });
		actor.send({ type: 'SUBMIT' });
		actor.send({ type: 'SET_CHALLENGE_INTERACTIVE', interactive: true });
		expect(actor.getSnapshot().value).toBe('holding');
		const held = actor.getSnapshot().context;

		actor.send({ type: 'PICK_CONTRIBUTION', option: 0.2 });
		actor.send({ type: 'PICK_CONTRIBUTION', option: 'custom' });
		actor.send({ type: 'SET_CONTRIBUTION', amountMinor: 1000 });
		actor.send({ type: 'COMMIT_CONTRIBUTION' });
		actor.send({ type: 'CLEAR_CONTRIBUTION' });

		expect(actor.getSnapshot().value).toBe('holding');
		expect(actor.getSnapshot().context.contribution).toBe(held.contribution);
		expect(actor.getSnapshot().context.estimate).toBe(held.estimate);

		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk_solved' });
		await settle();
		expect(calls.quote).toMatchObject([{ amountMinor: 2500, contributionMinor: 250 }]);
	});

	it('keeps the draft and measures the total against a quote whose contribution differs from the one sent', async () => {
		const { actor, calls } = contributing(SPONSORED, {
			quote: async () => ({
				paymentToken: 'pi_1_secret_x',
				feeMinor: 110,
				totalMinor: 2760,
				contributionMinor: 100
			})
		});
		actor.send({ type: 'PICK_CONTRIBUTION', option: 0.1 });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.quote).toMatchObject([{ contributionMinor: 250 }]);
		expect(actor.getSnapshot().value).toBe('confirm');
		// the quote names a contribution, so the row is not dropped; the figure it states is the
		// one the correction screen reads against the $28.64 the donor was shown.
		expect(actor.getSnapshot().context.contribution).toMatchObject({ pick: 0.1 });
		expect(actor.getSnapshot().context.reconciliation).toMatchObject({
			kind: 'adjusted',
			shownTotalMinor: 2864,
			totalMinor: 2760
		});
	});

	it('answers the row on the review step alone', () => {
		const { actor } = atDetails({ config: SPONSORED });
		const before = actor.getSnapshot();

		actor.send({ type: 'PICK_CONTRIBUTION', option: 'custom' });
		actor.send({ type: 'SET_CONTRIBUTION', amountMinor: 1000 });
		actor.send({ type: 'CLEAR_CONTRIBUTION' });

		// every event was ignored: the draft is the one the step opened with, not one the events
		// happened to leave looking the same.
		expect(actor.getSnapshot().context.contribution).toBe(before.context.contribution);
		expect(actor.getSnapshot().value).toBe(before.value);

		// the same events move the draft on the review step, so the unchanged draft above is the
		// step's doing and not a dead event.
		const review = contributing();
		review.actor.send({ type: 'PICK_CONTRIBUTION', option: 'custom' });
		review.actor.send({ type: 'SET_CONTRIBUTION', amountMinor: 1000 });
		expect(review.actor.getSnapshot().context.contribution).toMatchObject({ typedMinor: 1000 });
		review.actor.send({ type: 'CLEAR_CONTRIBUTION' });
		expect(review.actor.getSnapshot().context.contribution).toMatchObject({ pick: null });
	});
});

/** the total the receipt states over Donate, off the expression the correction screen measures. */
function shownTotal(actor: ReturnType<typeof harness>['actor']): number | null {
	return shownTotalMinor(actor.getSnapshot().context);
}

describe('the method picked on the first step', () => {
	const COINS = [
		{ coin: 'eth', ticker: 'eth', name: 'Ethereum', network: 'eth', memoRequired: false },
		{ coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'btc', memoRequired: false }
	];
	const RULES = CONFIG.currencies[0].feeRules;
	const DIRECTION: FormConfig = {
		...CHOICE_CONFIG,
		currencies: [
			{ code: 'USD', suggestedAmountsMinor: [2500, 10_000], feeRules: RULES },
			{
				code: 'EUR',
				suggestedAmountsMinor: [2000, 9000],
				feeRules: { ...RULES, card: { percent: 0.015, fixedMinor: 25 } }
			}
		],
		paymentMethods: ['card', 'ach', 'paypal', 'venmo', 'crypto', 'stock'],
		coins: COINS
	};

	it('keeps every other choice on the step when the method changes', () => {
		const { actor } = harness({ config: DIRECTION, opening: { monthly: true } });
		actor.send({ type: 'SET_AMOUNT', amountMinor: 4200 });
		actor.send({ type: 'SET_PROGRAM', programId: 'prg_water' });
		actor.send({ type: 'TOGGLE_TRIBUTE' });
		actor.send({ type: 'SET_TRIBUTE', honoree: 'Grace' });
		actor.send({ type: 'TOGGLE_FEE_COVERAGE' });
		const before = actor.getSnapshot().context;

		actor.send({ type: 'PICK_METHOD', method: 'ach' });

		const after = actor.getSnapshot().context;
		expect(after.draft).toEqual({ ...before.draft, method: 'ach' });
		expect(after.payerDraft).toEqual(before.payerDraft);
	});

	it('refuses a rail the form does not offer', () => {
		const { actor } = harness({ config: DIRECTION });

		actor.send({ type: 'PICK_METHOD', method: 'daf' });

		expect(actor.getSnapshot().context.draft.method).toBeUndefined();
	});

	it('blanks the amount for crypto, gives one-time, and brings both back on the way back', () => {
		const { actor } = harness({ config: DIRECTION, opening: { monthly: true } });
		actor.send({ type: 'SET_AMOUNT', amountMinor: 4200 });

		actor.send({ type: 'PICK_METHOD', method: 'crypto' });
		expect(actor.getSnapshot().context.draft).toMatchObject({
			method: 'crypto',
			unit: { kind: 'coin', coin: 'btc' },
			frequency: 'one_time'
		});
		expect(actor.getSnapshot().context.draft.quantity).toBeUndefined();
		actor.send({ type: 'SET_QUANTITY', quantity: '0.005' });

		actor.send({ type: 'PICK_METHOD', method: 'paypal' });
		expect(actor.getSnapshot().context.draft).toMatchObject({
			method: 'paypal',
			amountMinor: 4200,
			frequency: 'monthly'
		});
		expect(actor.getSnapshot().context.draft.unit).toBeUndefined();
		expect(actor.getSnapshot().context.draft.quantity).toBeUndefined();
	});

	it.each(['btc', 'BTC'])('opens crypto on Bitcoin served as %s, not the first coin', (ticker) => {
		const coins = [
			{ coin: '1inch', ticker: '1inch', name: '1inch', network: 'eth', memoRequired: false },
			{ coin: 'btc', ticker, name: 'Bitcoin', network: 'btc', memoRequired: false }
		];
		const { actor } = harness({ config: { ...DIRECTION, coins } });

		actor.send({ type: 'PICK_METHOD', method: 'crypto' });

		expect(actor.getSnapshot().context.draft.unit).toEqual({ kind: 'coin', coin: 'btc' });
	});

	it('blanks the share count for stocks, with no ticker until the donor names one', () => {
		const { actor } = harness({ config: DIRECTION });
		actor.send({ type: 'PICK_METHOD', method: 'crypto' });
		actor.send({ type: 'SET_QUANTITY', quantity: '0.005' });

		actor.send({ type: 'PICK_METHOD', method: 'stock' });
		expect(actor.getSnapshot().context.draft).toMatchObject({
			method: 'stock',
			unit: { kind: 'stock', ticker: '' },
			frequency: 'one_time'
		});
		expect(actor.getSnapshot().context.draft.quantity).toBeUndefined();

		actor.send({ type: 'SET_QUANTITY', quantity: '50' });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('amount');
		expect(toState(actor.getSnapshot())).toMatchObject({ missing: ['unit'] });

		actor.send({ type: 'SET_UNIT', unit: { kind: 'stock', ticker: 'AAPL' } });
		expect(actor.getSnapshot().context.draft.quantity).toBe('50');
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('details');
	});

	it.each([
		['asking, no token', true, null, null, true],
		['asking, a fresh token', true, 'tk_a', null, false],
		['asking, the token already sent', true, 'tk_a', 'tk_a', true],
		['not asking, no token', false, null, null, false]
	] as const)('says the challenge awaits the donor: %s', (_, interactive, token, sent, awaits) => {
		const { actor } = harness({ config: DIRECTION });
		const context = {
			...actor.getSnapshot().context,
			challengeInteractive: interactive,
			turnstileToken: token,
			sentToken: sent
		};

		expect(challengeAwaitsDonor(context)).toBe(awaits);
	});

	it('keeps the number when the currency changes, and refuses one the form does not offer', () => {
		const { actor } = harness({ config: DIRECTION });
		actor.send({ type: 'SET_AMOUNT', amountMinor: 4200 });

		actor.send({ type: 'SET_CURRENCY', currency: 'GBP' });
		expect(pickedCurrency(actor.getSnapshot().context).code).toBe('USD');

		actor.send({ type: 'SET_CURRENCY', currency: 'EUR' });
		expect(pickedCurrency(actor.getSnapshot().context).code).toBe('EUR');
		expect(actor.getSnapshot().context.draft.amountMinor).toBe(4200);
	});

	it('goes back to card where the new currency does not take the rail picked', () => {
		const { actor } = harness({ config: DIRECTION });
		actor.send({ type: 'PICK_METHOD', method: 'ach' });

		actor.send({ type: 'SET_CURRENCY', currency: 'EUR' });

		expect(actor.getSnapshot().context.draft.method).toBe('card');
		expect(pickedMethod(actor.getSnapshot().context)).toBe('card');
		actor.send({ type: 'PICK_METHOD', method: 'venmo' });
		expect(pickedMethod(actor.getSnapshot().context)).toBe('card');
		actor.send({ type: 'PICK_METHOD', method: 'paypal' });
		actor.send({ type: 'SET_CURRENCY', currency: 'USD' });
		expect(pickedMethod(actor.getSnapshot().context)).toBe('paypal');
	});

	// a deployment holding PayPal's keys alone offers PayPal and Venmo and no card
	// (`offeredRails` in packages/app/src/lib/server/forms/offered-rails.ts).
	it('goes back to the first rail the new currency takes where the form offers no card', () => {
		// the premise: Venmo takes US dollars alone, PayPal any currency (./currency.ts).
		expect(methodInCurrency('venmo', { code: 'EUR' }).ok).toBe(false);
		expect(methodInCurrency('paypal', { code: 'EUR' }).ok).toBe(true);
		const { actor } = harness({ config: { ...DIRECTION, paymentMethods: ['paypal', 'venmo'] } });
		actor.send({ type: 'PICK_METHOD', method: 'venmo' });

		actor.send({ type: 'SET_CURRENCY', currency: 'EUR' });

		expect(actor.getSnapshot().context.draft.method).toBe('paypal');
		expect(pickedMethod(actor.getSnapshot().context)).toBe('paypal');
	});

	it('gives back the cadence a one-time rail displaced when a currency change leaves it', () => {
		const { actor } = harness({ config: { ...DIRECTION, paymentMethods: ['paypal', 'venmo'] } });
		actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
		actor.send({ type: 'PICK_METHOD', method: 'venmo' });
		expect(actor.getSnapshot().context.draft.frequency).toBe('one_time');

		actor.send({ type: 'SET_CURRENCY', currency: 'EUR' });

		expect(actor.getSnapshot().context.draft).toMatchObject({
			method: 'paypal',
			frequency: 'monthly'
		});
	});

	// Chariot and NOWPayments with no card: a money gift is never moved onto a coin.
	it('moves a money gift onto no coin or stock when the currency refuses its rail', () => {
		const { actor } = harness({ config: { ...DIRECTION, paymentMethods: ['daf', 'crypto'] } });
		actor.send({ type: 'PICK_METHOD', method: 'daf' });
		actor.send({ type: 'SET_AMOUNT', amountMinor: 4200 });

		actor.send({ type: 'SET_CURRENCY', currency: 'EUR' });

		const { draft } = actor.getSnapshot().context;
		expect(draft.method).toBe('daf');
		expect(draft.unit).toBeUndefined();
		expect(draft.amountMinor).toBe(4200);
	});

	it('quotes and prices the gift in the currency picked', async () => {
		const { actor, calls } = harness({ config: DIRECTION });
		actor.send({ type: 'SET_CURRENCY', currency: 'EUR' });
		actor.send({ type: 'SET_AMOUNT', amountMinor: 2000 });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SET_CONTACT', email: 'a@example.org', firstName: 'A', lastName: 'B' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk' });

		// 1.5% + 25 grossed up on 20.00: (2000 + 25) / 0.985 rounds up to 2056.
		expect(actor.getSnapshot().context.estimate).toEqual({ feeMinor: 56, totalMinor: 2056 });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote[0]).toMatchObject({ currency: 'EUR', amountMinor: 2000 });
	});

	/** from the first step through a filled details step to the review step. */
	function toReview(actor: ReturnType<typeof harness>['actor']): void {
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SET_CONTACT', email: 'a@example.org', firstName: 'A', lastName: 'B' });
		actor.send({ type: 'CONTINUE' });
	}

	it('stands the review step on the rail picked, which no report from the payment box moves', async () => {
		const { actor, calls } = harness({ config: DIRECTION });
		actor.send({ type: 'PICK_METHOD', method: 'ach' });
		toReview(actor);

		expect(actor.getSnapshot().value).toBe('give');
		expect(actor.getSnapshot().context.payerDraft.method).toBe('ach');
		actor.send({ type: 'SET_METHOD', method: 'card' });
		actor.send({ type: 'SET_METHOD', method: null });
		expect(actor.getSnapshot().context.payerDraft.method).toBe('ach');
		// 0.8% on $25.00 grossed up: (2500) / 0.992 rounds up to 2521.
		expect(actor.getSnapshot().context.estimate).toEqual({ feeMinor: 21, totalMinor: 2521 });

		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote[0]).toMatchObject({ method: 'ach' });
	});

	it('reviews a stock gift and saves its pledge from the review step’s Continue', async () => {
		const { actor, calls } = harness({
			config: DIRECTION,
			pledge: async (request) => ({
				paymentToken: request.pledgeId ?? 'pledge-1',
				feeMinor: 0,
				totalMinor: 0,
				pledge: {
					id: request.pledgeId ?? 'pledge-1',
					method: 'stock',
					reference: 'ACME-AAPL-7Q2D',
					receiptTo: 'a@example.org',
					ticker: 'AAPL',
					shares: '50',
					deliverTo: 'Harbor Street Securities',
					dtcNumber: '0164',
					accountNumber: 'Z12-345678',
					accountName: 'Acme Relief Fund'
				}
			})
		});
		actor.send({ type: 'PICK_METHOD', method: 'stock' });
		actor.send({ type: 'SET_UNIT', unit: { kind: 'stock', ticker: 'AAPL' } });
		actor.send({ type: 'SET_QUANTITY', quantity: '50' });
		toReview(actor);

		expect(actor.getSnapshot().value).toBe('give');
		expect(calls.pledge).toEqual([]);
		expect(toState(actor.getSnapshot())).toMatchObject({
			step: 'give',
			pickedMethod: 'stock'
		});

		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk' });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(calls.pledge).toHaveLength(1);
		expect(calls.pledge[0]).toMatchObject({ method: 'stock', ticker: 'AAPL', shares: '50' });
		expect(actor.getSnapshot().matches('pledged')).toBe(true);
	});

	it('stands the review step on card where nothing was picked', () => {
		const { actor } = harness({ config: DIRECTION });
		toReview(actor);

		expect(actor.getSnapshot().context.payerDraft.method).toBe('card');
	});

	it('gives one-time on a rail that takes no repeating gift, and brings the cadence back', () => {
		const config: FormConfig = {
			...DIRECTION,
			paymentMethods: [...DIRECTION.paymentMethods, 'daf', 'ira_qcd']
		};
		const { actor } = harness({ config, opening: { monthly: true } });
		expect(actor.getSnapshot().context.draft.frequency).toBe('monthly');

		for (const method of ['venmo', 'daf', 'ira_qcd'] as const) {
			actor.send({ type: 'PICK_METHOD', method });
			expect(actor.getSnapshot().context.draft).toMatchObject({ method, frequency: 'one_time' });
			actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
			expect(actor.getSnapshot().context.draft.frequency).toBe('one_time');
			actor.send({ type: 'PICK_METHOD', method: 'card' });
			expect(actor.getSnapshot().context.draft.frequency).toBe('monthly');
		}
		// and one such rail to another keeps the cadence it displaced.
		actor.send({ type: 'PICK_METHOD', method: 'venmo' });
		actor.send({ type: 'PICK_METHOD', method: 'crypto' });
		actor.send({ type: 'PICK_METHOD', method: 'paypal' });
		expect(actor.getSnapshot().context.draft.frequency).toBe('monthly');
	});

	it('refuses a rail that takes no repeating gift on a form taking no one-time gift', () => {
		const { actor } = harness({
			config: { ...DIRECTION, frequencies: ['monthly'], paymentMethods: ['card', 'venmo'] }
		});

		actor.send({ type: 'PICK_METHOD', method: 'venmo' });

		expect(actor.getSnapshot().context.draft.method).toBeUndefined();
	});

	it('carries the pick through the details step unchanged', () => {
		const { actor } = harness({ config: DIRECTION });
		actor.send({ type: 'PICK_METHOD', method: 'paypal' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SET_CONTACT', email: 'a@example.org', firstName: 'A', lastName: 'B' });
		actor.send({ type: 'PICK_METHOD', method: 'ach' });
		actor.send({ type: 'CONTINUE' });

		expect(actor.getSnapshot().value).toBe('give');
		expect(pickedMethod(actor.getSnapshot().context)).toBe('paypal');
	});
});

describe('a gift in a currency with limits of its own', () => {
	const RULE = { percent: 0.03, fixedMinor: 0 };
	const YEN = {
		code: 'JPY',
		decimals: 0,
		suggestedAmountsMinor: [4100, 8100],
		feeRules: { ...CONFIG.currencies[0].feeRules, card: RULE, paypal: RULE },
		minAmountMinor: 810,
		maxAmountMinor: 8_100_000,
		maxContributionMinor: 810_000,
		methods: { card: {}, paypal: { maxTotalMinor: 1_000_000, maxRecurringTotalMinor: 99_999 } }
	};
	const FORM: FormConfig = {
		...CONFIG,
		currencies: [CONFIG.currencies[0], YEN],
		openingCurrency: 'JPY',
		paymentMethods: ['card', 'ach', 'paypal'],
		frequencies: ['one_time', 'monthly', 'yearly'],
		...ASKING
	};
	const COIN = { coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'btc', memoRequired: false };
	type Actor = ReturnType<typeof harness>['actor'];
	const contextOf = (actor: Actor) => actor.getSnapshot().context;

	/** a PayPal gift of `amountMinor` in yen, monthly unless a case says, Continue pressed. */
	function paypalGift(
		amountMinor: number,
		config: FormConfig = FORM,
		frequency: 'monthly' | 'one_time' = 'monthly'
	) {
		const h = harness({ config });
		h.actor.send({ type: 'SET_FREQUENCY', frequency });
		h.actor.send({ type: 'PICK_METHOD', method: 'paypal' });
		h.actor.send({ type: 'SET_AMOUNT', amountMinor });
		h.actor.send({ type: 'CONTINUE' });
		return h;
	}

	function toReview(actor: Actor): void {
		actor.send({ type: 'SET_CONTACT', email: 'a@example.org', firstName: 'A', lastName: 'B' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'SET_TURNSTILE_TOKEN', token: 'tk' });
	}

	it('opens on the currency named, at its smallest suggested amount', () => {
		const { actor } = harness({ config: FORM });

		expect(pickedCurrency(contextOf(actor)).code).toBe('JPY');
		expect(contextOf(actor).draft.amountMinor).toBe(4100);
	});

	it('rests on the first method that takes the opening currency', () => {
		const { actor } = harness({ config: { ...FORM, paymentMethods: ['ach', 'card'] } });

		expect(pickedMethod(contextOf(actor))).toBe('card');
	});

	/** a ¥4,100 gift on the review step of a form taking `paymentMethods`. */
	function yenReview(frequency: 'monthly' | 'one_time', ...paymentMethods: PaymentMethod[]) {
		const h = harness({ config: { ...FORM, paymentMethods } });
		h.actor.send({ type: 'SET_FREQUENCY', frequency });
		h.actor.send({ type: 'CONTINUE' });
		toReview(h.actor);
		return h;
	}

	it('mints nothing where no method left takes the currency', async () => {
		const { actor, calls } = yenReview('monthly', 'ach', 'paypal');
		actor.send({ type: 'RULE_OUT', ruledOut: { paypal: ['one_time', 'monthly', 'yearly'] } });
		actor.send({ type: 'SUBMIT' });
		await settle();

		expect(actor.getSnapshot().value).toBe('failed');
		expect(calls.quote).toHaveLength(0);
	});

	it('counts in the coin where no method of money left takes the currency', () => {
		const { actor } = harness({
			config: { ...FORM, paymentMethods: ['paypal', 'ach', 'crypto'], coins: [COIN] }
		});
		actor.send({ type: 'RULE_OUT', ruledOut: { paypal: ['one_time', 'monthly', 'yearly'] } });

		expect(pickedMethod(contextOf(actor))).toBe('crypto');
	});

	it('opens no fund window, which would ask for US dollars', () => {
		const { actor } = yenReview('one_time', 'daf', 'paypal');
		actor.send({ type: 'RULE_OUT', ruledOut: { paypal: ['one_time'] } });
		expect(fundIsOffered(actor.getSnapshot())).toBe(false);

		actor.send({ type: 'OPEN_FUND' });
		expect(actor.getSnapshot().value).toBe('give');
	});

	it('makes a repeating gift one-time on a method that takes the currency', () => {
		const { actor } = yenReview('monthly', 'card', 'daf', 'paypal');
		actor.send({ type: 'REPEATING_UNAVAILABLE', up: ['daf', 'paypal'] });
		actor.send({ type: 'MAKE_ONE_TIME' });

		expect(contextOf(actor).payerDraft.method).toBe('paypal');
		expect(contextOf(actor).fv?.frequency).toBe('one_time');
	});

	it('offers no one-time gift where none left takes the currency, and mints nothing', async () => {
		const { actor, calls } = yenReview('monthly', 'card', 'daf');
		actor.send({ type: 'REPEATING_UNAVAILABLE', up: ['daf'] });
		expect(oneTimeIsOfferedInstead(actor.getSnapshot())).toBe(false);

		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(actor.getSnapshot().value).toBe('failed');
		expect(calls.quote).toHaveLength(0);
	});

	it('holds the amount to that currency’s bounds', () => {
		const { actor } = harness({ config: FORM });
		actor.send({ type: 'SET_AMOUNT', amountMinor: 809 });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('amount');

		// past the form's own 5,000,000, which is counted in cents.
		actor.send({ type: 'SET_AMOUNT', amountMinor: 8_000_000 });
		actor.send({ type: 'CONTINUE' });
		expect(actor.getSnapshot().value).toBe('details');
	});

	it('refuses an amount past the picked method’s limit, and says what the limit is', () => {
		const { actor } = paypalGift(120_000);

		expect(actor.getSnapshot().value).toBe('amount');
		expect(toState(actor.getSnapshot())).toMatchObject({ step: 'amount', missing: ['limit'] });
		expect(amountLimit(contextOf(actor))).toEqual({
			method: 'paypal',
			frequency: 'monthly',
			mostMinor: 99_999,
			another: true
		});
	});

	it('takes it once the gift is one-time, the method is another or the amount is under', () => {
		const ways: readonly CheckoutEvent[] = [
			{ type: 'SET_FREQUENCY', frequency: 'one_time' },
			{ type: 'PICK_METHOD', method: 'card' },
			{ type: 'SET_AMOUNT', amountMinor: 99_999 }
		];
		for (const way of ways) {
			const { actor } = paypalGift(120_000);
			actor.send(way);
			expect(amountLimit(contextOf(actor)), way.type).toBeNull();
			actor.send({ type: 'CONTINUE' });
			expect(actor.getSnapshot().value, way.type).toBe('details');
		}
	});

	it('holds a monthly gift made one-time to the one-time limit', () => {
		const madeOnce = (amountMinor: number) => {
			const { actor } = harness({ config: { ...FORM, paymentMethods: ['card', 'paypal'] } });
			actor.send({ type: 'SET_FREQUENCY', frequency: 'monthly' });
			actor.send({ type: 'SET_AMOUNT', amountMinor });
			actor.send({ type: 'CONTINUE' });
			toReview(actor);
			actor.send({ type: 'REPEATING_UNAVAILABLE', up: ['paypal'] });
			actor.send({ type: 'MAKE_ONE_TIME' });
			return actor.getSnapshot();
		};

		// past what PayPal takes monthly, and under what it takes once.
		const under = madeOnce(120_000);
		expect(under.value).toBe('give');
		expect(under.context.fv).toMatchObject({ amountMinor: 120_000, frequency: 'one_time' });
		expect(madeOnce(1_000_001).value).toBe('amount');
	});

	it('offers no other method where the form has none that takes the amount', () => {
		const { actor } = paypalGift(120_000, { ...FORM, paymentMethods: ['paypal', 'ach'] });

		expect(amountLimit(contextOf(actor))).toMatchObject({ another: false });
	});

	it('offers a wallet as the other method only once the device has it', () => {
		const { actor } = paypalGift(120_000, {
			...FORM,
			currencies: [CONFIG.currencies[0], { ...YEN, methods: { ...YEN.methods, apple_pay: {} } }],
			paymentMethods: ['paypal', 'apple_pay']
		});
		expect(amountLimit(contextOf(actor))).toMatchObject({ another: false });

		actor.send({ type: 'SET_WALLETS', wallets: ['apple_pay'] });
		expect(amountLimit(contextOf(actor))).toMatchObject({ another: true });
	});

	it('takes no US dollar method while a coin is held over another currency', () => {
		const { actor } = harness({
			config: { ...FORM, paymentMethods: ['card', 'ach', 'crypto'], coins: [COIN] }
		});
		actor.send({ type: 'PICK_METHOD', method: 'crypto' });
		actor.send({ type: 'PICK_METHOD', method: 'ach' });

		expect(pickedMethod(contextOf(actor))).toBe('crypto');
	});

	it('refuses the press while the total is past the limit, and takes it once it is lowered', async () => {
		const { actor, calls } = paypalGift(950_000, FORM, 'one_time');
		toReview(actor);
		// 950,000 / 0.97 rounds up to 979,382, which PayPal takes.
		expect(totalLimit(contextOf(actor))).toBeNull();

		actor.send({ type: 'PICK_CONTRIBUTION', option: 0.1 });
		expect(contextOf(actor).estimate?.totalMinor).toBe(1_077_320);
		expect(totalLimit(contextOf(actor))).toMatchObject({
			mostMinor: 1_000_000,
			lower: 'contribution'
		});
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote).toEqual([]);
		expect(actor.getSnapshot().value).toBe('give');

		actor.send({ type: 'CLEAR_CONTRIBUTION' });
		actor.send({ type: 'SUBMIT' });
		await settle();
		expect(calls.quote).toMatchObject([{ currency: 'JPY', amountMinor: 950_000 }]);
	});

	it('names the fee as what to take off where there is no contribution', () => {
		const { actor } = paypalGift(99_000);
		toReview(actor);

		expect(totalLimit(contextOf(actor))).toMatchObject({ lower: 'fee', another: true });
		actor.send({ type: 'TOGGLE_FEE_COVERAGE' });
		expect(totalLimit(contextOf(actor))).toBeNull();
	});

	it('holds a contribution to the currency’s own cap', () => {
		const { actor } = harness({ config: FORM });
		actor.send({ type: 'SET_AMOUNT', amountMinor: 1_000_000 });
		actor.send({ type: 'CONTINUE' });
		toReview(actor);
		actor.send({ type: 'PICK_CONTRIBUTION', option: 'custom' });
		// past 500,000, the cap in cents.
		actor.send({ type: 'SET_CONTRIBUTION', amountMinor: 700_000 });
		actor.send({ type: 'COMMIT_CONTRIBUTION' });
		expect(contextOf(actor).contribution).toMatchObject({ refusal: null });

		actor.send({ type: 'SET_CONTRIBUTION', amountMinor: 810_001 });
		actor.send({ type: 'COMMIT_CONTRIBUTION' });
		expect(contextOf(actor).contribution).toMatchObject({ refusal: 'too_large' });
	});

	it('takes back a typed contribution when the currency changes, and keeps a picked rate', () => {
		const { actor } = harness({ config: FORM });
		actor.send({ type: 'CONTINUE' });
		toReview(actor);
		actor.send({ type: 'PICK_CONTRIBUTION', option: 'custom' });
		actor.send({ type: 'SET_CONTRIBUTION', amountMinor: 500 });
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		actor.send({ type: 'SET_CURRENCY', currency: 'USD' });
		expect(contextOf(actor).contribution).toMatchObject({ pick: null });

		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'CONTINUE' });
		actor.send({ type: 'PICK_CONTRIBUTION', option: 0.1 });
		actor.send({ type: 'GO_TO_STEP', step: 'amount' });
		actor.send({ type: 'SET_CURRENCY', currency: 'JPY' });
		expect(contextOf(actor).contribution).toMatchObject({ pick: 0.1 });
	});
});
