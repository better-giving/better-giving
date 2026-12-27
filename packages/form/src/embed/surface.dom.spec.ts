import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Failure } from '../checkout.machine';
import { methodMark } from '../method-marks';
import type { FundReports } from '../ports';
import type { FormConfig, PaymentMethod, Quote, QuoteRequest } from '../v1';
import { CHARIOT_TAG, MOUNT_DEADLINE_MS as CHARIOT_DEADLINE_MS } from './chariot';
import type {
	EligibilityLike,
	PaypalNamespaceLike,
	PaypalSdkLike,
	SessionOptionsLike
} from './paypal';
import { MOUNT_DEADLINE_MS as PAYPAL_DEADLINE_MS } from './paypal';
import {
	type ElementsLike,
	type PaymentElementLike,
	type PaymentSurface,
	type StripeLike,
	MOUNT_DEADLINE_MS as STRIPE_DEADLINE_MS
} from './stripe';
import { type ComposedPaymentSurface, createPaymentSurface, quoteThrough } from './surface';

// the composer, driven through both real adapters with a plain object standing in for each
// processor's SDK. what is worth asserting here is the composition itself — which adapter a reading
// belongs to, and what one processor's failure does to the other — and none of it needs a network,
// an account or a real approval window.

const CONFIG: FormConfig = {
	formId: 'frm_a8x2k9',
	providers: [
		{ name: 'stripe', publishableKey: 'pk_live_x' },
		{ name: 'paypal', publishableKey: 'live_client_id' }
	],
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
	frequencies: ['one_time'],
	paymentMethods: ['card', 'paypal'],
	feeCoverage: 'optional',
	locale: 'en-US',
	orgLegalName: 'Acme Relief Fund',
	ein: '12-3456789',
	deductibilityStatement: 'No goods or services were provided in exchange for this gift.'
};

const REQUEST: QuoteRequest = {
	formId: 'frm_a8x2k9',
	amountMinor: 2500,
	currency: 'USD',
	frequency: 'one_time',
	method: 'card',
	coversFee: true,
	email: 'ada@example.org',
	firstName: 'Ada',
	lastName: 'Lovelace',
	consentedToContact: false
};

const QUOTE: Quote = { paymentToken: 'pi_1_secret_x', feeMinor: 103, totalMinor: 2603 };

type Kit = {
	readonly mount: HTMLElement;
	readonly rails: (PaymentMethod | null)[];
	readonly unavailable: Failure[];
	/** the provider reporting what the donor picked in the inline fields. */
	pickCard(type: string | undefined): void;
	readonly confirmations: Record<string, unknown>[];
	readonly retrieved: string[];
	readonly elementUpdates: Record<string, unknown>[];
	/** the element types the provider's group was asked for, and the options each was asked with. */
	readonly created: string[];
	readonly createOptions: Record<string, unknown>[];
	/** how many times the provider's own rails were closed. */
	readonly collapses: number[];
	readonly paypalSessions: SessionOptionsLike[];
	readonly paypalStarts: Promise<{ orderId: string }>[];
	readonly seams: Parameters<typeof createPaymentSurface>[5];
};

type Answers = {
	readonly stripe?: (() => Promise<StripeLike | null>) | undefined;
	readonly paypal?: (() => Promise<PaypalNamespaceLike | null>) | undefined;
	readonly eligible?: readonly string[];
	/** what PayPal's read for a repeating gift answers, where it differs from the one-time read. */
	readonly eligibleToRepeat?: readonly string[];
	readonly hasReturned?: boolean;
};

function kit(answers: Answers = {}): Kit {
	const rails: (PaymentMethod | null)[] = [];
	const unavailable: Failure[] = [];
	const confirmations: Record<string, unknown>[] = [];
	const retrieved: string[] = [];
	const elementUpdates: Record<string, unknown>[] = [];
	const created: string[] = [];
	const createOptions: Record<string, unknown>[] = [];
	const collapses: number[] = [];
	const paypalSessions: SessionOptionsLike[] = [];
	const paypalStarts: Promise<{ orderId: string }>[] = [];
	const changed: ((payload: { value?: { type?: string } }) => void)[] = [];

	function on(event: string, handler: (payload: never) => void): void {
		if (event === 'change')
			changed.push(handler as (payload: { value?: { type?: string } }) => void);
	}
	const element = {
		mount: () => {},
		focus: () => {},
		collapse: () => void collapses.push(collapses.length + 1),
		on,
		off: () => {},
		destroy: () => {}
	} as unknown as PaymentElementLike;
	const elements: ElementsLike = {
		// the payment element is the only one a surface whose fields are the picker creates.
		create: ((type: string, options: Record<string, unknown>) => {
			created.push(type);
			createOptions.push(options);
			return element;
		}) as unknown as ElementsLike['create'],
		update: (options) => {
			elementUpdates.push(options);
			return Promise.resolve();
		},
		submit: () => Promise.resolve({})
	};
	const stripe: StripeLike = {
		elements: () => elements,
		confirmPayment: (options) => {
			confirmations.push(options);
			return Promise.resolve({ paymentIntent: { status: 'succeeded' } });
		},
		retrievePaymentIntent: (secret) => {
			retrieved.push(secret);
			return Promise.resolve({ paymentIntent: { status: 'succeeded' } });
		},
		confirmSetup: () => Promise.reject(new Error('no case here confirms a setup intent')),
		retrieveSetupIntent: () => Promise.reject(new Error('no case here reads a setup intent'))
	};

	const eligible = answers.eligible ?? ['paypal', 'venmo'];
	const eligibleToRepeat = answers.eligibleToRepeat ?? eligible;
	const session = (options: SessionOptionsLike) => {
		paypalSessions.push(options);
		return {
			start: (_presentation: unknown, order: Promise<{ orderId: string }>) => {
				paypalStarts.push(order);
				return new Promise<unknown>(() => {});
			},
			destroy: () => {},
			cancel: () => {},
			hasReturned: () => answers.hasReturned ?? false,
			resume: () => Promise.resolve()
		};
	};
	const sdk: PaypalSdkLike = {
		findEligibleMethods: (options) => {
			const answer = options.paymentFlow === 'RECURRING_PAYMENT' ? eligibleToRepeat : eligible;
			return Promise.resolve({
				isEligible: (method: string) => answer.includes(method)
			} satisfies EligibilityLike);
		},
		createPayPalOneTimePaymentSession: session,
		createVenmoOneTimePaymentSession: session,
		createPayPalSubscriptionPaymentSession: session
	};
	const namespace: PaypalNamespaceLike = { createInstance: () => Promise.resolve(sdk) };

	const mount = document.createElement('div');
	document.body.appendChild(mount);

	return {
		mount,
		rails,
		unavailable,
		confirmations,
		retrieved,
		elementUpdates,
		created,
		createOptions,
		collapses,
		paypalSessions,
		paypalStarts,
		pickCard: (type) => {
			for (const handler of changed) handler({ value: type === undefined ? {} : { type } });
		},
		seams: {
			stripe: { load: answers.stripe ?? (() => Promise.resolve(stripe)), delay: () => () => {} },
			paypal: { load: answers.paypal ?? (() => Promise.resolve(namespace)), delay: () => () => {} },
			chariot: { load: () => Promise.resolve(true) }
		}
	};
}

// a macrotask, so every chain of microtasks has drained: a fixed count of microtask turns lets an
// absence pass whenever the chain grows past it.
const turns = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const NO_FUND: FundReports = { opened: () => null, approved: () => {}, closed: () => {} };

if (customElements.get(CHARIOT_TAG) === undefined) {
	customElements.define(
		CHARIOT_TAG,
		class extends HTMLElement {
			onDonationRequest(): void {}
		}
	);
}

/** every surface a case built, stopped after it: Chariot's one-per-page claim lives on the document, so a surface left running by a failed assertion would starve every later fund case. */
const built: { stop(): void }[] = [];

const stopBuilt = () => {
	for (const surface of built.splice(0)) surface.stop();
};

async function composed(k: Kit, config: FormConfig = CONFIG) {
	const surface = createPaymentSurface(
		config,
		k.mount,
		(rail) => k.rails.push(rail),
		(failure) => k.unavailable.push(failure),
		NO_FUND,
		k.seams
	);
	built.push(surface);
	await new Promise<void>((resolve) => setTimeout(resolve, 0));
	return surface;
}

describe('holding every processor’s script back until a donor touches the form', () => {
	afterEach(() => {
		stopBuilt();
		document.body.replaceChildren();
	});

	type Processor = 'stripe' | 'paypal' | 'chariot';

	/**
	 * the kit's seams, with every load and every deadline counted, and the deadlines kept so a case
	 * can fire one. `held` names the processors whose script never answers.
	 */
	function counted(k: Kit, held: readonly Processor[] | Processor = []) {
		const holds = (processor: Processor) => [held].flat().includes(processor);
		const calls = { stripe: 0, paypal: 0, chariot: 0, deadlines: 0 };
		const standing: Record<Processor, { run: () => void; ms: number; cleared: boolean }[]> = {
			stripe: [],
			paypal: [],
			chariot: []
		};
		const seams = k.seams;
		const never = <T>(): Promise<T> => new Promise<T>(() => {});
		const delayFor = (processor: Processor) => (run: () => void, ms: number) => {
			calls.deadlines += 1;
			const deadline = { run, ms, cleared: false };
			standing[processor].push(deadline);
			return () => {
				deadline.cleared = true;
			};
		};
		return {
			calls,
			standing,
			/** runs every deadline of one processor that was armed and not cancelled. */
			expire: (processor: Processor) => {
				for (const deadline of standing[processor]) if (!deadline.cleared) deadline.run();
			},
			seams: {
				stripe: {
					load: (key: string) => (
						calls.stripe++,
						holds('stripe')
							? never<StripeLike | null>()
							: (seams?.stripe?.load?.(key) ?? Promise.resolve(null))
					),
					delay: delayFor('stripe')
				},
				paypal: {
					load: (url: string) => (
						calls.paypal++,
						holds('paypal')
							? never<PaypalNamespaceLike | null>()
							: (seams?.paypal?.load?.(url) ?? Promise.resolve(null))
					),
					delay: delayFor('paypal')
				},
				chariot: {
					load: (doc: Document) => (
						calls.chariot++,
						holds('chariot')
							? never<boolean>()
							: (seams?.chariot?.load?.(doc) ?? Promise.resolve(false))
					),
					delay: delayFor('chariot')
				}
			} satisfies Parameters<typeof createPaymentSurface>[5]
		};
	}

	const FUNDED: FormConfig = {
		...CONFIG,
		providers: [...CONFIG.providers, { name: 'chariot', publishableKey: 'cid_x' }],
		paymentMethods: ['card', 'paypal', 'daf']
	};

	// each processor stands alone in its config: the surface withholds one processor's report while
	// another is still up to give on.
	const ALONE = (provider: Processor, method: PaymentMethod): FormConfig => ({
		...FUNDED,
		providers: FUNDED.providers.filter((entry) => entry.name === provider),
		paymentMethods: [method]
	});

	const build = (
		k: Kit,
		seams: Parameters<typeof createPaymentSurface>[5],
		config: FormConfig = FUNDED
	) => {
		const surface = createPaymentSurface(
			config,
			k.mount,
			(rail) => k.rails.push(rail),
			(failure) => k.unavailable.push(failure),
			NO_FUND,
			seams,
			undefined,
			true
		);
		built.push(surface);
		return surface;
	};

	it('starts no script and arms no deadline until the first touch', async () => {
		const k = kit();
		// held, so each deadline armed at the touch is still standing when it is read.
		const { calls, seams, standing } = counted(k, ['stripe', 'paypal', 'chariot']);
		const surface = build(k, seams);
		await turns();
		expect(calls).toEqual({ stripe: 0, paypal: 0, chariot: 0, deadlines: 0 });
		expect(k.unavailable).toHaveLength(0);

		surface.touch();
		surface.touch();
		await turns();
		expect(calls.stripe).toBe(1);
		expect(calls.paypal).toBe(1);
		expect(calls.chariot).toBe(1);
		// each processor arms a deadline of its own from the touch (stripe may arm more than one); a total
		// would pass with one processor arming several and another none, and a cleared one would pass
		// an arm-and-cancel at the touch.
		expect(standing.stripe.some((deadline) => !deadline.cleared)).toBe(true);
		expect(standing.paypal.some((deadline) => !deadline.cleared)).toBe(true);
		expect(standing.chariot.some((deadline) => !deadline.cleared)).toBe(true);
		surface.stop();
	});

	it('arms each processor’s deadline at the mount figure and clears it once its script answers', async () => {
		const k = kit();
		const { standing, seams } = counted(k);
		const surface = build(k, seams);
		surface.touch();
		await turns();
		// the figure is each adapter's own: a deadline armed at 0 or 1 ms would expire a script that is
		// merely slow, and one never cleared would fire at 30 s and mark a loader that answered as dead
		// for every other form on the page.
		expect(standing.chariot.map((deadline) => deadline.ms)).toEqual([CHARIOT_DEADLINE_MS]);
		expect(standing.paypal.map((deadline) => deadline.ms)).toEqual([PAYPAL_DEADLINE_MS]);
		// stripe arms a second, for the fields' own mount, which only the element's `ready` or the stop
		// clears; the one at issue is the first, armed for the script.
		expect(standing.stripe.map((deadline) => deadline.ms)).toEqual([
			STRIPE_DEADLINE_MS,
			STRIPE_DEADLINE_MS
		]);
		expect(standing.chariot.every((deadline) => deadline.cleared)).toBe(true);
		expect(standing.paypal.every((deadline) => deadline.cleared)).toBe(true);
		expect(standing.stripe[0]?.cleared).toBe(true);
		// the field-mount deadline outlives the script's answer and goes only with the stop.
		expect(standing.stripe[1]?.cleared).toBe(false);
		surface.stop();
		expect(standing.stripe[1]?.cleared).toBe(true);
	});

	// the aggregate rule (`says nothing to the donor while any processor is still up`) run on the path
	// the embed always takes, where nothing is built until the touch.
	it('says nothing when one processor dies after a touch while the other is up', async () => {
		const k = kit();
		const { seams, expire, standing } = counted(k, 'stripe');
		const surface = build(k, seams, CONFIG);
		surface.touch();
		await turns();
		expect(standing.stripe.some((deadline) => !deadline.cleared)).toBe(true);
		expire('stripe');
		await turns();
		expect(k.unavailable).toEqual([]);
		surface.stop();
	});

	it('says that nothing was charged once when every processor dies after a touch', async () => {
		const k = kit();
		const { seams, expire } = counted(k, ['stripe', 'paypal']);
		const surface = build(k, seams, CONFIG);
		surface.touch();
		await turns();
		expire('stripe');
		await turns();
		expect(k.unavailable).toEqual([]);
		expire('paypal');
		await turns();
		expect(k.unavailable).toHaveLength(1);
		expect(k.unavailable[0]?.message).toContain('nothing was charged');

		surface.touch();
		await turns();
		expect(k.unavailable).toHaveLength(1);
		surface.stop();
	});

	it('starts every script at once when not asked to hold them', async () => {
		const k = kit();
		const { calls, seams } = counted(k);
		const surface = createPaymentSurface(
			FUNDED,
			k.mount,
			(rail) => k.rails.push(rail),
			(failure) => k.unavailable.push(failure),
			NO_FUND,
			seams
		);
		await turns();
		expect(calls.stripe).toBe(1);
		expect(calls.paypal).toBe(1);
		expect(calls.chariot).toBe(1);
		surface.stop();
	});

	it('counts the rails off the config while a script that never answers stands unloaded', async () => {
		const k = kit();
		const counts: number[] = [];
		const { calls, seams } = counted(k, ['stripe', 'paypal', 'chariot']);
		const surface = build(k, seams);
		surface.rows((count) => counts.push(count));
		await turns();
		expect(counts).toEqual([1]);
		expect(calls).toEqual({ stripe: 0, paypal: 0, chariot: 0, deadlines: 0 });
		surface.stop();
	});

	// the pair for the touches below: an action no donor has reached a processor through starts
	// nothing, and the same surface starts every script on the touch that follows.
	it.each([
		['quoted', (s: PaymentSurface) => s.quoted(REQUEST, QUOTE)],
		['offerFund', (s: ComposedPaymentSurface) => s.offerFund(true)],
		['offerVenmo', (s: ComposedPaymentSurface) => s.offerVenmo(true)],
		['offerIra', (s: ComposedPaymentSurface) => s.offerIra(true)],
		['cadence', (s: ComposedPaymentSurface) => s.cadence('monthly')],
		['rows', (s: ComposedPaymentSurface) => s.rows(() => {})],
		['repeatingUnavailable', (s: ComposedPaymentSurface) => s.repeatingUnavailable(() => {})]
	])('takes %s as no touch', async (_name, act) => {
		const k = kit();
		const { calls, seams } = counted(k);
		const surface = build(k, seams);
		act(surface);
		await turns();
		expect(calls).toEqual({ stripe: 0, paypal: 0, chariot: 0, deadlines: 0 });
		surface.touch();
		await turns();
		expect(calls.stripe).toBe(1);
		expect(calls.paypal).toBe(1);
		expect(calls.chariot).toBe(1);
		surface.stop();
	});

	// `confirm` touches before it looks for an adapter, so a gift on a rail with
	// none (a coin, shares) starts the scripts too. what it answers is a re-read, never a refusal.
	it('takes a confirmation on a rail with no adapter as a touch and answers indeterminate', async () => {
		const k = kit();
		const { calls, seams } = counted(k);
		const surface = build(k, seams);
		await turns();
		expect(calls).toEqual({ stripe: 0, paypal: 0, chariot: 0, deadlines: 0 });
		const outcome = await surface.confirm({
			paymentToken: 'addr_x',
			method: 'crypto',
			mandateAccepted: false
		});
		expect(outcome).toEqual({ kind: 'indeterminate' });
		await turns();
		expect({ stripe: calls.stripe, paypal: calls.paypal, chariot: calls.chariot }).toEqual({
			stripe: 1,
			paypal: 1,
			chariot: 1
		});
		surface.stop();
	});

	it('treats a press that reaches a processor as a touch', async () => {
		const k = kit();
		const { calls, seams } = counted(k);
		const surface = build(k, seams);
		surface.quoting(REQUEST, Promise.resolve(QUOTE));
		await turns();
		expect({ stripe: calls.stripe, paypal: calls.paypal, chariot: calls.chariot }).toEqual({
			stripe: 1,
			paypal: 1,
			chariot: 1
		});
		surface.stop();
	});

	it('treats a confirmation as a touch, waits for the script it starts and completes', async () => {
		const k = kit();
		const { calls, seams } = counted(k);
		const surface = build(k, seams);
		await turns();
		expect(calls.stripe).toBe(0);
		const confirmed = surface.confirm({
			paymentToken: 'pi_1_secret_x',
			method: 'card',
			mandateAccepted: false
		});
		await turns();
		expect(await confirmed).toEqual({ kind: 'succeeded' });
		expect(k.confirmations).toHaveLength(1);
		expect(calls.stripe).toBe(1);
		surface.stop();
	});

	it('treats a return from a bank as a touch', async () => {
		const k = kit();
		const { calls, seams } = counted(k);
		const surface = build(k, seams);
		await turns();
		expect(calls.stripe).toBe(0);
		const resumed = surface.resume({ paymentToken: 'pi_1_secret_x' });
		await turns();
		expect({ stripe: calls.stripe, paypal: calls.paypal, chariot: calls.chariot }).toEqual({
			stripe: 1,
			paypal: 1,
			chariot: 1
		});
		// the gate opening is not enough: the script it starts answers the read of the intent.
		expect(await resumed).toEqual({ kind: 'succeeded' });
		expect(k.retrieved).toEqual(['pi_1_secret_x']);
		surface.stop();
	});

	// the element stops a surface it never touched whenever a donor never reaches the form. the touch
	// after the stop is what runs each adapter's `stopped` guard: without it the gate never opens and
	// no guard is read.
	it('starts nothing for a surface stopped before any touch, and leaves no deadline to fire', async () => {
		const k = kit();
		const { calls, seams, standing } = counted(k);
		const surface = build(k, seams);
		surface.stop();
		surface.touch();
		await turns();
		expect({ stripe: calls.stripe, paypal: calls.paypal, chariot: calls.chariot }).toEqual({
			stripe: 0,
			paypal: 0,
			chariot: 0
		});
		// PayPal's adapter arms its deadline on a stopped surface and cancels it in the same turn, so
		// what is asserted is that none is left standing, not that none was ever set.
		expect(
			Object.values(standing)
				.flat()
				.filter((d) => !d.cleared)
		).toEqual([]);
		expect(k.unavailable).toHaveLength(0);
		expect(k.rails).toEqual([]);
	});

	// the pair of the two after-stop cases below: the same held load answering false, with the surface
	// still running, is the one report the donor is owed.
	it('reports a fund script that answers it registered nothing, while the surface is running', async () => {
		const k = kit();
		const { seams } = counted(k);
		let answer: (registered: boolean) => void = () => {};
		const surface = build(
			k,
			{
				...seams,
				chariot: {
					...seams.chariot,
					load: () =>
						new Promise<boolean>((resolve) => {
							answer = resolve;
						})
				}
			},
			ALONE('chariot', 'daf')
		);
		surface.touch();
		await turns();
		expect(k.unavailable).toEqual([]);
		answer(false);
		await turns();
		expect(k.unavailable).toHaveLength(1);
		expect(k.unavailable[0]?.fix).toMatch(
			/did not register <chariot-connect> on this page\. Check/
		);
	});

	// the card stops (Try again, Give again, a `form` change, the element leaving) while the fund's
	// script is still on its way, and the script then fails: the flow that would hear it has gone.
	it('reports nothing from a fund script that fails after the surface stopped', async () => {
		const k = kit();
		const { seams } = counted(k);
		let answer: (registered: boolean) => void = () => {};
		const surface = build(
			k,
			{
				...seams,
				chariot: {
					...seams.chariot,
					load: () =>
						new Promise<boolean>((resolve) => {
							answer = resolve;
						})
				}
			},
			ALONE('chariot', 'daf')
		);
		surface.touch();
		await turns();
		surface.stop();
		answer(false);
		await turns();
		expect(k.unavailable).toEqual([]);
	});

	// the live pair of the case below: the same held load registering with the surface still running
	// draws the button, so the absence after a stop is the stop's doing and not a button that never draws.
	it('draws a fund button from a fund script that registers while the surface is running', async () => {
		const k = kit();
		const { seams } = counted(k);
		let answer: (registered: boolean) => void = () => {};
		const surface = build(
			k,
			{
				...seams,
				chariot: {
					...seams.chariot,
					load: () =>
						new Promise<boolean>((resolve) => {
							answer = resolve;
						})
				}
			},
			ALONE('chariot', 'daf')
		);
		surface.touch();
		await turns();
		surface.offerFund(true);
		answer(true);
		await turns();
		expect(k.unavailable).toEqual([]);
		expect(k.mount.querySelector(CHARIOT_TAG)).not.toBeNull();
	});

	it('draws no fund button from a fund script that registers after the surface stopped', async () => {
		const k = kit();
		const { seams } = counted(k);
		let answer: (registered: boolean) => void = () => {};
		const surface = build(
			k,
			{
				...seams,
				chariot: {
					...seams.chariot,
					load: () =>
						new Promise<boolean>((resolve) => {
							answer = resolve;
						})
				}
			},
			ALONE('chariot', 'daf')
		);
		surface.touch();
		await turns();
		surface.offerFund(true);
		surface.stop();
		answer(true);
		await turns();
		expect(k.unavailable).toEqual([]);
		expect(k.rails).toEqual([]);
		expect(k.mount.querySelector(CHARIOT_TAG)).toBeNull();
	});

	// a fault the config shows on its face waits for no touch, as the card and the fund report theirs
	// at boot; and no deadline is armed later for a build that has already ended.
	it('reports a PayPal config naming no client id before any touch, and once', async () => {
		const k = kit();
		const { calls, seams, standing } = counted(k);
		const surface = build(k, seams, {
			...FUNDED,
			providers: FUNDED.providers.filter((entry) => entry.name !== 'paypal'),
			paymentMethods: ['paypal']
		});
		await turns();
		expect(k.unavailable).toHaveLength(1);
		expect(k.unavailable[0]?.fix).toContain('names no paypal processor');

		surface.touch();
		await turns();
		expect(calls.paypal).toBe(0);
		// a deadline left standing would, when it fired, mark the page's PayPal loader dead for every
		// other form on it, over a config that simply named no processor.
		expect(standing.paypal.filter((deadline) => !deadline.cleared)).toEqual([]);
		expect(k.unavailable).toHaveLength(1);
		surface.stop();
	});

	// the same boot-time report for the other two processors: a config naming no key reports at once
	// and a form nobody touches still says so, and no touch arms a deadline for a build that ended.
	it.each([
		['stripe', 'card', /names no stripe processor to start it with/],
		['chariot', 'daf', /names no chariot processor to open it on/]
	] as const)(
		'reports a %s config naming no processor before any touch, and once',
		async (processor, method, sentence) => {
			const k = kit();
			const { calls, seams, standing } = counted(k);
			const surface = build(k, seams, {
				...FUNDED,
				providers: FUNDED.providers.filter((entry) => entry.name !== processor),
				paymentMethods: [method]
			});
			await turns();
			expect(k.unavailable).toHaveLength(1);
			expect(k.unavailable[0]?.fix).toMatch(sentence);

			surface.touch();
			await turns();
			expect(calls[processor]).toBe(0);
			expect(standing[processor].filter((deadline) => !deadline.cleared)).toEqual([]);
			expect(k.unavailable).toHaveLength(1);
			surface.stop();
		}
	);

	// the page already shows this fault, so it is reported at boot and waits for no touch that a
	// never-touched form never gets.
	it('reports a PayPal loader an earlier attempt found dead before any touch', async () => {
		const first = kit();
		const { seams, expire } = counted(first, 'paypal');
		const earlier = build(first, seams, ALONE('paypal', 'paypal'));
		earlier.touch();
		await turns();
		expire('paypal');
		await turns();
		earlier.stop();

		const k = kit();
		const surface = build(k, seams, ALONE('paypal', 'paypal'));
		await turns();
		expect(k.unavailable).toHaveLength(1);
		expect(k.unavailable[0]?.fix).toContain('already been found dead');

		// the touch finds the loader dead again and says nothing a second time.
		surface.touch();
		await turns();
		expect(k.unavailable).toHaveLength(1);
		surface.stop();
	});

	// two forms on one page are both built at page view, and each one's deadline starts at its own
	// touch: the second form touched learns of the death at that touch rather than waiting out a
	// deadline of its own on the same hung script.
	it.each([
		['stripe', 'card'],
		['paypal', 'paypal']
	] as const)(
		'reports a %s loader found dead after this form was built at its touch, with no second deadline',
		async (processor, method) => {
			const hero = kit();
			const { calls, seams, standing, expire } = counted(hero, processor);
			const first = build(hero, seams, ALONE(processor, method));
			const footer = kit();
			const second = build(footer, seams, ALONE(processor, method));
			await turns();

			first.touch();
			await turns();
			expire(processor);
			await turns();
			expect(hero.unavailable).toHaveLength(1);
			expect(footer.unavailable).toHaveLength(0);

			const armed = standing[processor].length;
			second.touch();
			await turns();
			expect(footer.unavailable).toHaveLength(1);
			expect(footer.unavailable[0]?.fix).toContain('already been found dead');
			expect(calls[processor]).toBe(1);
			// PayPal's adapter arms its deadline at the touch and the build's end cancels it in the same
			// turn, so what is asserted is that none of the second form's is left standing.
			expect(standing[processor].slice(armed).filter((deadline) => !deadline.cleared)).toEqual([]);
			first.stop();
			second.stop();
		}
	);

	// the deadline of a script that never answers is armed at the touch, and what it says is the
	// processor's own sentence: the donor is not left in front of a box that never comes up.
	it.each([
		['stripe', 'card', /did not finish putting its fields on screen/],
		['paypal', 'paypal', /PayPal button did not finish loading/],
		['chariot', 'daf', /did not register <chariot-connect> on this page, either way/]
	] as const)(
		'reports %s unavailable when its held script has not answered by its deadline',
		async (processor, method, sentence) => {
			const k = kit();
			const { calls, seams, expire } = counted(k, processor);
			const surface = build(k, seams, ALONE(processor, method));
			await turns();
			expect(calls[processor]).toBe(0);
			surface.touch();
			await turns();
			expect(calls[processor]).toBe(1);
			expect(k.unavailable).toHaveLength(0);

			expire(processor);
			await turns();

			expect(k.unavailable).toHaveLength(1);
			expect(k.unavailable[0]?.fix).toMatch(sentence);
			surface.stop();
		}
	);
});

describe('one payment surface over however many processors a config names', () => {
	afterEach(() => {
		stopBuilt();
		document.body.replaceChildren();
	});

	// the node each adapter is handed is created here and in this order, synchronously, because both
	// adapters reach their own node long after this call returns — left to mount into one shared
	// node they would land in whichever order the network answered in.
	it('gives each processor a node of its own, in reading order', async () => {
		const k = kit();
		await composed(k);
		expect(k.mount.children).toHaveLength(2);
		expect(k.mount.children[1]?.querySelector('paypal-button')).not.toBeNull();
	});

	it('builds nothing for a processor whose rails this form does not offer', async () => {
		const k = kit();
		await composed(k, { ...CONFIG, paymentMethods: ['paypal', 'venmo'] });
		expect(k.mount.children).toHaveLength(1);
		expect(k.mount.children[0]?.querySelector('paypal-button')).not.toBeNull();
	});

	it('sends a confirmation to the processor that settles the rail it was quoted on', async () => {
		const k = kit();
		const surface = await composed(k);
		const minted = Promise.resolve({ ...QUOTE, paymentToken: 'o1' });
		surface.quoting({ ...REQUEST, method: 'paypal' }, minted);
		expect(k.paypalStarts).toHaveLength(1);
		void surface.confirm({ paymentToken: 'o1', method: 'paypal', mandateAccepted: false });
		await turns();
		expect(k.paypalStarts).toHaveLength(1);
		expect(k.confirmations).toHaveLength(0);

		void surface.confirm({ paymentToken: 'pi_1_secret_x', method: 'card', mandateAccepted: false });
		await turns();
		expect(k.confirmations).toHaveLength(1);
	});

	it('tells every processor what the server quoted and what the donor committed to', async () => {
		const k = kit();
		const surface = await composed(k);
		surface.quoted(REQUEST, QUOTE);
		surface.cadence('monthly');
		await turns();
		expect(k.elementUpdates.some((update) => update.amount === 2603)).toBe(true);
		expect(k.elementUpdates.some((update) => update.mode === 'subscription')).toBe(true);
	});

	// one processor failing is not a form with no way to pay: the other one is still up, and a
	// donor told the payment details did not load would be looking at a card box that works.
	it('says nothing to the donor while any processor is still up', async () => {
		const k = kit({ paypal: () => Promise.resolve(null) });
		await composed(k);
		expect(k.unavailable).toHaveLength(0);
	});

	it('tells the donor once no processor at all can be paid through', async () => {
		const k = kit({ stripe: () => Promise.resolve(null), paypal: () => Promise.resolve(null) });
		await composed(k);
		expect(k.unavailable).toHaveLength(1);
		expect(k.unavailable[0]?.message).toContain('nothing was charged');
	});

	// a coin is given from the first step (`unitsOffered` in ../checkout.machine.ts) and is no part of
	// this box, so with the card down the box has nothing left and says so. the flow, which knows a
	// coin is still offered, decides what that leaves (`with the card processor’s script failing to
	// load` in ../element.dom.spec.ts).
	it('says the card is down on a form offering card and crypto', async () => {
		const k = kit({ stripe: () => Promise.resolve(null) });
		await composed(k, {
			...CONFIG,
			providers: [{ name: 'stripe', publishableKey: 'pk_live_x' }],
			paymentMethods: ['card', 'crypto'],
			coins: [{ coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'btc', memoRequired: false }]
		});
		expect(k.unavailable).toHaveLength(1);
		expect(k.unavailable[0]?.message).toContain('nothing was charged');
		expect(k.mount.children).toHaveLength(1);
	});

	// the fund's adapter answers a microtask after it is built where the config names no Connect id,
	// which is before the card's own adapter has had any chance to answer.
	it('says nothing when a fund fails at once beside a card box still loading', async () => {
		const k = kit({ stripe: () => new Promise<StripeLike | null>(() => {}) });
		await composed(k, { ...CONFIG, paymentMethods: ['card', 'daf'] });
		expect(k.unavailable).toHaveLength(0);
	});

	// PayPal's adapter answers inside its own constructor where the config names no client id, which
	// is before the IRA (QCD) option listed after it has been built.
	it('says nothing when PayPal fails at once ahead of an option still to be built', async () => {
		const k = kit();
		const surface = createPaymentSurface(
			{ ...CONFIG, providers: [], paymentMethods: ['paypal', 'ira_qcd'] },
			k.mount,
			(rail) => k.rails.push(rail),
			(failure) => k.unavailable.push(failure),
			NO_FUND,
			k.seams,
			document.createElement('div')
		);
		await turns();
		expect(k.unavailable).toHaveLength(0);
		surface.stop();
	});

	// a fund is a one-time rail (`fundIsOffered` in ../checkout.machine.ts), so with the card down it
	// is a way to pay a one-time gift and no way to pay a repeating one — which is a gift the donor
	// can still make, once, rather than a form with no way to pay.
	describe('the processors left up taking only one-time gifts', () => {
		const STRIPE = { name: 'stripe', publishableKey: 'pk_live_x' } as const;
		const CARD_AND_FUND: FormConfig = {
			...CONFIG,
			providers: [STRIPE, { name: 'chariot', publishableKey: 'cid_x' }],
			frequencies: ['one_time', 'monthly'],
			paymentMethods: ['card', 'daf']
		};
		it('says a repeating gift cannot be paid, once, and not that nothing can', async () => {
			const k = kit({ stripe: () => Promise.resolve(null) });
			const surface = await composed(k, CARD_AND_FUND);
			const said: (readonly PaymentMethod[])[] = [];
			surface.repeatingUnavailable((up) => said.push(up));
			surface.cadence('monthly');
			surface.cadence('one_time');
			expect(said).toEqual([['daf']]);
			expect(k.unavailable).toHaveLength(0);
			surface.stop();
		});

		it('leaves out a rail still up that is taken only for a repeating gift', async () => {
			const k = kit({ stripe: () => Promise.resolve(null), eligibleToRepeat: [] });
			const surface = await composed(k, {
				...CONFIG,
				providers: [
					STRIPE,
					{ name: 'paypal', publishableKey: 'live_client_id' },
					{ name: 'chariot', publishableKey: 'cid_x' }
				],
				frequencies: ['one_time', 'monthly'],
				paymentMethods: ['card', 'paypal', 'daf'],
				methodFrequencies: { paypal: ['monthly'] }
			});
			await new Promise((resolve) => setTimeout(resolve, 0));
			const said: (readonly PaymentMethod[])[] = [];
			surface.repeatingUnavailable((up) => said.push(up));
			expect(said).toEqual([['daf']]);
			expect(k.unavailable).toHaveLength(0);
		});

		it('says nothing of a repeating gift while the card box is still loading', async () => {
			let answer: (stripe: null) => void = () => {};
			const k = kit({ stripe: () => new Promise((resolve) => (answer = resolve)) });
			const surface = await composed(k, CARD_AND_FUND);
			const said: number[] = [];
			surface.repeatingUnavailable(() => said.push(1));
			expect(said).toHaveLength(0);

			answer(null);
			await turns();
			expect(said).toHaveLength(1);
			expect(k.unavailable).toHaveLength(0);
		});

		it('says nothing can be paid once the one-time rails are down as well', async () => {
			const k = kit({ stripe: () => Promise.resolve(null) });
			const surface = await composed(k, { ...CARD_AND_FUND, providers: [STRIPE] });
			const said: number[] = [];
			surface.repeatingUnavailable(() => said.push(1));
			expect(k.unavailable).toHaveLength(1);
			expect(said).toHaveLength(0);
		});

		// PayPal is up and still takes the one-time gift, but its row is kept off a repeat it cannot
		// start, so the box a donor on Monthly sees holds nothing to press.
		it('says a repeating gift cannot be paid where PayPal, the only rail taking one, cannot start it', async () => {
			const k = kit({ eligibleToRepeat: [] });
			const surface = await composed(k, {
				...CONFIG,
				providers: [{ name: 'paypal', publishableKey: 'live_client_id' }],
				frequencies: ['one_time', 'monthly'],
				paymentMethods: ['paypal', 'venmo']
			});
			await new Promise((resolve) => setTimeout(resolve, 0));
			const said: (readonly PaymentMethod[])[] = [];
			surface.repeatingUnavailable((up) => said.push(up));
			expect(said).toEqual([['paypal', 'venmo']]);
			expect(k.unavailable).toHaveLength(0);
		});

		// Venmo is not left to give on either, though it is listed for a one-time gift.
		it('says nothing can be paid where PayPal cannot repeat and Venmo is ruled out', async () => {
			const k = kit({ eligible: ['paypal'], eligibleToRepeat: [] });
			const surface = await composed(k, {
				...CONFIG,
				providers: [{ name: 'paypal', publishableKey: 'live_client_id' }],
				frequencies: ['one_time', 'monthly'],
				paymentMethods: ['venmo', 'paypal'],
				methodFrequencies: { paypal: ['monthly'] }
			});
			await turns();
			const said: unknown[] = [];
			surface.repeatingUnavailable((up) => said.push(up));
			expect(k.unavailable).toHaveLength(1);
			expect(said).toHaveLength(0);
		});

		// a form offering no one-time gift has no gift these rails can take at all.
		it('says nothing can be paid where the form offers no one-time gift', async () => {
			const k = kit({ stripe: () => Promise.resolve(null) });
			await composed(k, { ...CARD_AND_FUND, frequencies: ['monthly'] });
			expect(k.unavailable).toHaveLength(1);
		});

		it('says so too where PayPal is up and cannot start the only gift the form offers', async () => {
			const k = kit({ eligibleToRepeat: [] });
			const surface = await composed(k, {
				...CONFIG,
				providers: [{ name: 'paypal', publishableKey: 'live_client_id' }],
				frequencies: ['monthly'],
				paymentMethods: ['paypal']
			});
			await new Promise((resolve) => setTimeout(resolve, 0));
			const said: unknown[] = [];
			surface.repeatingUnavailable((up) => said.push(up));
			expect(k.unavailable).toHaveLength(1);
			expect(said).toHaveLength(0);
		});
	});

	// a picker collapsing in one processor's box must not un-pick the rail a donor chose in the
	// other's — the press that chose it happened somewhere this reading knows nothing about.
	it('keeps a rail chosen in one processor’s box when the other reports nothing', async () => {
		const k = kit();
		await composed(k);
		k.mount.querySelector('paypal-button')?.dispatchEvent(new Event('click'));
		k.pickCard(undefined);
		expect(k.rails).toEqual(['paypal']);
	});

	it('still clears the rail when the processor that holds it says so', async () => {
		const k = kit();
		await composed(k);
		k.pickCard('card');
		k.pickCard(undefined);
		expect(k.rails).toEqual(['card', null]);
	});

	// a cold page load carrying a payment token has no rail behind it, and the two processors'
	// tokens are not told apart by reading them: PayPal's own session is the authority on whether
	// this page came back from PayPal's window, and a card gift's 3DS return must not be handed to
	// the adapter that cannot read it.
	it('hands a return with no rail behind it to the processor that claims it', async () => {
		const k = kit({ hasReturned: true });
		const surface = await composed(k);
		await surface.resume({ paymentToken: 'o1' });
		expect(k.retrieved).toHaveLength(0);
	});

	it('hands a return nobody claims to the processor that can read one', async () => {
		const k = kit();
		const surface = await composed(k);
		await surface.resume({ paymentToken: 'pi_1_secret_x' });
		expect(k.retrieved).toEqual(['pi_1_secret_x']);
	});

	it('re-reads through the processor that took the confirmation', async () => {
		const k = kit({ hasReturned: true });
		const surface = await composed(k);
		void surface.confirm({ paymentToken: 'pi_1_secret_x', method: 'card', mandateAccepted: false });
		await turns();
		await surface.resume({ paymentToken: 'pi_1_secret_x' });
		expect(k.retrieved).toEqual(['pi_1_secret_x']);
	});

	it('lets go of every processor at once, and raises nothing on a second stop', async () => {
		const k = kit();
		const surface = await composed(k);
		expect(() => {
			surface.stop();
			surface.stop();
		}).not.toThrow();
		await turns();
		expect(k.mount.querySelector('paypal-button')).toBeNull();
	});

	// the fund's own button stands only while the flow offers a fund, and the composer is where that
	// reading reaches the one adapter that draws it.
	it('stands the fund’s own button in its node while the flow offers a fund', async () => {
		const k = kit();
		const surface = await composed(k, {
			...CONFIG,
			providers: [...CONFIG.providers, { name: 'chariot', publishableKey: 'cid_x' }],
			paymentMethods: ['card', 'paypal', 'daf']
		});
		expect(k.mount.children).toHaveLength(3);
		expect(k.mount.querySelector(CHARIOT_TAG)).toBeNull();

		surface.offerFund(true);
		expect(k.mount.children[2]?.querySelector(CHARIOT_TAG)).not.toBeNull();

		surface.offerFund(false);
		expect(k.mount.querySelector(CHARIOT_TAG)).toBeNull();
		surface.stop();
	});

	describe('the rows the box lists outside the provider’s frame', () => {
		const FUNDED: FormConfig = {
			...CONFIG,
			providers: [...CONFIG.providers, { name: 'chariot', publishableKey: 'cid_x' }],
			paymentMethods: ['card', 'paypal', 'venmo', 'daf']
		};

		/** every row host in the box, in the order a donor reads them. */
		function rowsIn(k: Kit): HTMLElement[] {
			return [...k.mount.querySelectorAll<HTMLElement>('*')].filter(
				(node) => node.shadowRoot?.querySelector('[aria-expanded]') != null
			);
		}
		const head = (row: HTMLElement | undefined) => row?.shadowRoot?.querySelector('button') ?? null;
		const expanded = (k: Kit) =>
			rowsIn(k).map((row) => head(row)?.getAttribute('aria-expanded') === 'true');

		it('draws a closed row per offered rail, and the fund’s only while a fund is offered', async () => {
			const k = kit();
			const surface = await composed(k, FUNDED);
			expect(rowsIn(k).map((row) => head(row)?.textContent)).toEqual(['PayPal', 'Venmo']);

			surface.offerFund(true);
			expect(rowsIn(k).map((row) => head(row)?.textContent)).toEqual([
				'PayPal',
				'Venmo',
				'Donor-advised fund'
			]);
			expect(expanded(k)).toEqual([false, false, false]);

			surface.offerFund(false);
			expect(rowsIn(k)).toHaveLength(2);
			surface.stop();
		});

		// every rail is a box of its own, stood the item gap under whatever the box lists above it.
		// inside one processor's node the rows space themselves (../styles/rows.css); between two
		// nodes the gap is this module's, and a node listing nothing yet takes none, or an empty
		// node would stand a gap of the card's ground in the list.
		it('stands each processor’s rows the item gap under whatever is listed above them', async () => {
			const gaps = (k: Kit) =>
				[...k.mount.children].map((node) =>
					(node as HTMLElement).style.getPropertyValue('margin-block-start')
				);

			const withCard = kit();
			const surface = await composed(withCard, FUNDED);
			expect(gaps(withCard)).toEqual(['0px', 'var(--_sp5)', '0px']);
			surface.offerFund(true);
			expect(gaps(withCard)).toEqual(['0px', 'var(--_sp5)', 'var(--_sp5)']);
			surface.stop();

			const withoutCard = kit();
			const hosted = await composed(withoutCard, {
				...FUNDED,
				paymentMethods: ['daf', 'paypal']
			});
			hosted.offerFund(true);
			expect(gaps(withoutCard)).toEqual(['0px', 'var(--_sp5)']);
			hosted.offerFund(false);
			expect(gaps(withoutCard)).toEqual(['0px', '0px']);
			hosted.stop();
		});

		// a card box whose provider never came up draws no rails, so it lists nothing: the PayPal
		// rows under it stand at the seam rather than a gap below an empty node.
		it('takes no gap under a card box whose provider is down', async () => {
			const gaps = (k: Kit) =>
				[...k.mount.children].map((node) =>
					(node as HTMLElement).style.getPropertyValue('margin-block-start')
				);
			const k = kit({ stripe: () => Promise.resolve(null) });
			const surface = await composed(k, FUNDED);

			expect(rowsIn(k).map((row) => head(row)?.textContent)).toEqual(['PayPal', 'Venmo']);
			expect(gaps(k)).toEqual(['0px', '0px', '0px']);
			surface.offerFund(true);
			expect(gaps(k)).toEqual(['0px', '0px', 'var(--_sp5)']);
			surface.stop();
		});

		it('keeps one row open across the processors’ rows', async () => {
			const k = kit();
			const surface = await composed(k, FUNDED);
			surface.offerFund(true);

			head(rowsIn(k)[0])?.click();
			expect(expanded(k)).toEqual([true, false, false]);
			head(rowsIn(k)[2])?.click();
			expect(expanded(k)).toEqual([false, false, true]);
			head(rowsIn(k)[1])?.click();
			expect(expanded(k)).toEqual([false, true, false]);
			surface.stop();
		});

		// the provider's rails are rows of the same list, so a row opened here closes them — and the
		// rail a donor had chosen in them is no longer the one on screen.
		it('closes the provider’s own rails when a row is opened, and un-picks a rail chosen there', async () => {
			const k = kit();
			await composed(k);
			k.pickCard('card');

			head(rowsIn(k)[0])?.click();
			await turns();

			expect(k.collapses).toEqual([1]);
			expect(k.rails).toEqual(['card', null]);
		});

		it('leaves a rail pressed in another row chosen when a row is opened', async () => {
			const k = kit();
			await composed(k, { ...CONFIG, paymentMethods: ['card', 'paypal', 'venmo'] });
			head(rowsIn(k)[0])?.click();
			k.mount.querySelector('paypal-button')?.dispatchEvent(new Event('click'));

			head(rowsIn(k)[1])?.click();

			expect(k.rails).toEqual(['paypal']);
		});

		it('closes every row when the donor opens a rail in the provider’s own fields', async () => {
			const k = kit();
			await composed(k);
			head(rowsIn(k)[0])?.click();

			k.pickCard('card');

			expect(expanded(k)).toEqual([false]);
		});

		// the provider's rows lead with the rail's icon and put the name after it, and these stand in
		// the same list: every row here is that pair and nothing else, the fund's included.
		it('leads each row with its mark and puts the name after it', async () => {
			const k = kit();
			const surface = await composed(k, FUNDED);
			surface.offerFund(true);

			expect(
				rowsIn(k).map((row) =>
					[...(head(row)?.children ?? [])].map((c) => `${c.localName}.${c.getAttribute('class')}`)
				)
			).toEqual([
				['img.method-mark mark', 'span.name'],
				['img.method-mark mark', 'span.name'],
				['img.method-mark mark', 'span.name']
			]);
			expect(rowsIn(k).map((row) => head(row)?.textContent)).toEqual([
				'PayPal',
				'Venmo',
				'Donor-advised fund'
			]);
			surface.stop();
		});

		// each row draws its rail's own mark (../method-marks.ts), decorative, since the name beside it
		// is what is read.
		it('draws each row’s mark as its rail’s own, decorative', async () => {
			const k = kit();
			const surface = await composed(k, FUNDED);
			surface.offerFund(true);

			const marks = rowsIn(k).map((row) => head(row)?.querySelector('.mark') as HTMLImageElement);
			expect(marks.map((mark) => mark.getAttribute('src'))).toEqual(
				(['paypal', 'venmo', 'daf'] as const).map((method) =>
					methodMark(document, method).getAttribute('src')
				)
			);
			for (const mark of marks) expect(mark.alt).toBe('');
			surface.stop();
		});

		// told off `venmoIsOffered` in ../checkout.machine.ts, as the fund is off `fundIsOffered` and the
		// IRA (QCD) option off `pledgeIsOffered`.
		it('lists Venmo only while it is offered, and counts the box without it', async () => {
			const k = kit();
			const surface = await composed(k, { ...CONFIG, paymentMethods: ['card', 'paypal', 'venmo'] });
			const counts: number[] = [];
			surface.rows((count) => counts.push(count));

			surface.offerVenmo(false);
			expect(rowsIn(k).map((row) => head(row)?.textContent)).toEqual(['PayPal']);

			surface.offerVenmo(true);
			expect(rowsIn(k).map((row) => head(row)?.textContent)).toEqual(['PayPal', 'Venmo']);
			expect(counts).toEqual([3, 2, 3]);
			surface.stop();
		});

		describe('the IRA (QCD) option', () => {
			const PLEDGES: FormConfig = {
				...CONFIG,
				paymentMethods: ['card', 'paypal', 'ira_qcd', 'stock', 'crypto'],
				coins: [
					{ coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'btc', memoRequired: false }
				]
			};
			/** the custodian box and benefits panel the card hands over, which nothing here reads. */
			let IRA_PANEL: HTMLElement;
			beforeEach(() => {
				IRA_PANEL = document.createElement('div');
			});
			const pledging = async (k: Kit) => {
				const surface = createPaymentSurface(
					PLEDGES,
					k.mount,
					(rail) => k.rails.push(rail),
					(failure) => k.unavailable.push(failure),
					NO_FUND,
					k.seams,
					IRA_PANEL
				);
				await turns();
				return surface;
			};

			// a coin and stock are picked on the first step, so neither ever has a row
			// (`FormConfig.paymentMethods`).
			it('stands after the hosted window’s rows while it is offered, and a coin and stock have no row', async () => {
				const k = kit();
				const surface = await pledging(k);
				expect(rowsIn(k).map((row) => head(row)?.textContent)).toEqual(['PayPal']);

				surface.offerIra(true);
				expect(rowsIn(k).map((row) => head(row)?.textContent)).toEqual(['PayPal', 'IRA (QCD)']);
				expect(rowsIn(k)[1]?.contains(IRA_PANEL)).toBe(true);

				surface.offerIra(false);
				expect(rowsIn(k).map((row) => head(row)?.textContent)).toEqual(['PayPal']);
				surface.stop();
			});

			// opening the row is choosing the rail: the custodian box inside it is the rest of the choice.
			it('chooses the rail when its row is opened and lets it go when the row closes', async () => {
				const k = kit();
				const surface = await pledging(k);
				surface.offerIra(true);
				const ira = () => rowsIn(k).find((row) => head(row)?.textContent === 'IRA (QCD)');

				head(ira())?.click();
				expect(k.rails).toEqual(['ira_qcd']);
				head(ira())?.click();
				expect(k.rails).toEqual(['ira_qcd', null]);
				surface.stop();
			});

			it('counts its row in the box', async () => {
				const k = kit();
				const surface = await pledging(k);
				const counts: number[] = [];
				surface.rows((count) => counts.push(count));
				surface.offerIra(true);
				// the card's rail and PayPal's, then the IRA (QCD) row with them.
				expect(counts).toEqual([2, 3]);
				surface.stop();
			});

			it('draws no row on a surface handed no panel', async () => {
				const k = kit();
				const surface = await composed(k, PLEDGES);
				surface.offerIra(true);
				expect(rowsIn(k).map((row) => head(row)?.textContent)).not.toContain('IRA (QCD)');
				surface.stop();
			});
		});

		// the header over the box says there is a choice to make, which one row is not.
		it('counts the rows the box lists: the provider’s offered rails and every row drawn here', async () => {
			const k = kit();
			const surface = await composed(k, FUNDED);
			const counts: number[] = [];
			surface.rows((count) => counts.push(count));
			expect(counts).toEqual([3]);

			surface.offerFund(true);
			surface.offerFund(true);
			surface.offerFund(false);

			expect(counts).toEqual([3, 4, 3]);
			surface.stop();
		});
	});
});

describe('the quote port the surface is told through', () => {
	// opening a window is the surface's business and never the quote's: a surface that throws while
	// being told cannot turn a minted quote into a failed one.
	it('answers with the quote even when a surface throws on being told of it', async () => {
		const told: Quote[] = [];
		const surface = {
			quoting() {
				throw new Error('no window today');
			},
			quoted(_request: QuoteRequest, quote: Quote) {
				told.push(quote);
			}
		} as unknown as PaymentSurface;
		const quote = quoteThrough(surface, () => Promise.resolve(QUOTE));
		await expect(quote(REQUEST)).resolves.toEqual(QUOTE);
		expect(told).toEqual([QUOTE]);
	});
});

describe('a surface whose rail is the first step’s pick', () => {
	afterEach(() => {
		stopBuilt();
		document.body.replaceChildren();
	});

	const reading = (method: PaymentMethod) => ({
		method,
		currency: 'USD',
		lines: [{ name: 'Donation', amountMinor: 2500 }],
		totalMinor: 2500,
		quote: null
	});

	async function picked(k: Kit, config: FormConfig = CONFIG) {
		const surface = createPaymentSurface(
			config,
			k.mount,
			(rail) => k.rails.push(rail),
			(failure) => k.unavailable.push(failure),
			NO_FUND,
			k.seams,
			undefined,
			false,
			true
		);
		built.push(surface);
		await turns();
		return surface;
	}

	// on the IRA (QCD) rail the box holds one row, and a chooser of one option is a choice that does
	// not exist: the row stands as what it holds, with no head to open and no frame, and its rail is
	// reported for as long as it stands, so the custodian box is never on screen under no rail.
	describe('with one row left in the box', () => {
		const PLEDGES: FormConfig = { ...CONFIG, paymentMethods: ['card', 'paypal', 'ira_qcd'] };
		let panel: HTMLElement;
		beforeEach(() => {
			panel = document.createElement('div');
		});
		async function pledging(k: Kit) {
			const surface = createPaymentSurface(
				PLEDGES,
				k.mount,
				(rail) => k.rails.push(rail),
				(failure) => k.unavailable.push(failure),
				NO_FUND,
				k.seams,
				panel,
				false,
				true
			);
			built.push(surface);
			await turns();
			surface.offerIra(true);
			// which row stands is decided a microtask after a row is drawn (`relayout` in ./surface.ts).
			await turns();
			return surface;
		}
		/** the IRA (QCD) row's own band and panel, inside the row the panel was handed to. */
		const row = () => {
			const root = (panel.parentElement as HTMLElement).shadowRoot as ShadowRoot;
			return {
				band: root.querySelector('.band') as HTMLElement,
				inner: root.querySelector('#panel') as HTMLElement
			};
		};

		it('draws the row as what it holds and reports its rail', async () => {
			const k = kit();
			const surface = await pledging(k);
			// the box is the review step's, and nothing stands in it, or is reported from it, until the
			// review step reads a rail into it.
			expect(row().band.classList.contains('alone')).toBe(false);
			expect(k.rails).toEqual([]);

			surface.show(reading('ira_qcd'));

			expect(row().band.classList.contains('alone')).toBe(true);
			expect(row().inner.hidden).toBe(false);
			expect(k.rails).toEqual(['ira_qcd']);
		});

		it('keeps the rail while the row stands and takes it back when the row is erased', async () => {
			const k = kit();
			const surface = await pledging(k);
			surface.show(reading('ira_qcd'));

			// the review step reads again on every patch, and a reading of the same rail moves nothing.
			surface.show(reading('ira_qcd'));
			expect(row().inner.hidden).toBe(false);
			expect(k.rails).toEqual(['ira_qcd']);

			surface.offerIra(false);
			expect(k.rails).toEqual(['ira_qcd', null]);
		});

		it('frames the row again once the box lists more than it', async () => {
			const k = kit();
			const surface = await pledging(k);
			surface.show(reading('ira_qcd'));
			const standing = row().band;

			surface.show(reading('card'));

			expect(standing.classList.contains('alone')).toBe(false);
			// stood down rather than closed, so the rail it reported is not taken back behind the flow.
			expect(k.rails).toEqual(['ira_qcd']);
		});
	});

	it('stands the processor of the rail picked alone in the box', async () => {
		const k = kit();
		const surface = await picked(k);
		expect(k.mount.children).toHaveLength(3);
		// the second is the wallet button's own, which stands only while a wallet is picked.
		const [stripe, , paypal] = [...k.mount.children] as HTMLElement[];

		surface.show(reading('paypal'));
		expect([stripe?.style.display, paypal?.style.display]).toEqual(['none', 'block']);

		surface.show(reading('card'));
		expect([stripe?.style.display, paypal?.style.display]).toEqual(['block', 'none']);

		// past the review step a reading names nothing, and the box stays as the last one left it.
		surface.show(null);
		expect([stripe?.style.display, paypal?.style.display]).toEqual(['block', 'none']);
	});

	it('draws the picked rail’s fields alone on a form that takes no wallet', async () => {
		const k = kit();
		const surface = await picked(k, { ...CONFIG, paymentMethods: ['card', 'ach', 'paypal'] });

		expect(k.created).toEqual(['payment']);
		expect(k.createOptions[0]?.layout).toEqual({ type: 'tabs' });
		expect(k.createOptions[0]?.wallets).toEqual({
			applePay: 'never',
			googlePay: 'never',
			link: 'never'
		});

		surface.show(reading('ach'));
		await turns();

		expect(k.elementUpdates).toEqual([{ paymentMethodTypes: ['us_bank_account'] }]);

		// a row opened outside the fields is a donor looking, and the fields stay up under it.
		const row = [...k.mount.querySelectorAll<HTMLElement>('*')].find(
			(node) => node.shadowRoot?.querySelector('[aria-expanded]') != null
		);
		const head = row?.shadowRoot?.querySelector('button');
		head?.click();
		await turns();

		expect(head?.getAttribute('aria-expanded')).toBe('true');
		expect(k.collapses).toEqual([]);
	});

	it('leaves every processor standing on a surface whose box is the picker', async () => {
		const k = kit();
		const surface = await composed(k);
		const [stripe, paypal] = [...k.mount.children] as HTMLElement[];

		surface.show(reading('paypal'));

		expect([stripe?.style.display, paypal?.style.display]).toEqual(['block', 'block']);
	});
});
