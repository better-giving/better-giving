import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
	CONFIG_DEADLINE_MS,
	defineDonateForm,
	documentCss,
	DONATE_FORM_TAG,
	OBSERVED_ATTRIBUTES,
	WALLET_WAITS_ON_CHALLENGE,
	type FormBoot,
	type FormCheckout,
	type FormRuntime
} from './element';
import manifestText from '../custom-elements.json?raw';
import { CARD_THEME, PART_NAMES, REGISTRY_CLASS, ROLE_TOKENS, STATE_TOKENS } from './parts';
import type { CheckoutPorts, FundReports, PaymentReading } from './ports';
import {
	type CheckoutEvent,
	DEPOSIT_POLL_MS,
	ESTIMATE_DEBOUNCE_MS,
	type Failure,
	PORT_TIMEOUT_MS
} from './checkout.machine';
import {
	PAYMENT_METHODS,
	type FormConfig,
	type FormCurrency,
	type Frequency,
	type PaymentMethod,
	type Program,
	type Quote,
	type QuoteRequest,
	type StockPledgeRequest,
	type WalletMethod
} from './v1';
import { EMPLOYER_CLASS } from './employer-ask';
import { GLYPHS } from './glyph';
import { TICKER_DEBOUNCE_MS } from './ticker-search';
import { COIN_PRICE_FAILED, COIN_REFUSED } from './unit';
import { createFormRuntime } from './embed/runtime';
import { createPaymentSurface, type PaymentSeams, quoteThrough } from './embed/surface';
import { APPEARANCE_INPUTS } from './styles/appearance';
import partStyles from './styles/parts.css?inline';
import seamStyles from './styles/seams.css?inline';
import layoutStyles from './styles/layout.css?inline';
import motionStyles from './styles/motion.css?inline';
import tokenStyles from './styles/tokens.css?inline';
import tokenSource from './styles/tokens.css?raw';
import buttonStyles from './registry/styles/button-css.css?inline';
import checkboxStyles from './registry/styles/checkbox-css.css?inline';
import fieldStyles from './registry/styles/field-css.css?inline';
import rowStyles from './styles/rows.css?inline';
import unitStyles from './styles/units.css?inline';

// the dom pool. what a lightweight DOM can prove about a custom element is structure, attributes,
// events, slots and the upgrade lifecycle, and that is the whole of what is asserted here. layout,
// the `@container` breakpoints are in ./styles/layout.browser.spec.ts and anything the colour ramp
// derives is in ./styles/tokens.browser.spec.ts and ./styles/resolve.browser.spec.ts instead,
// because a lightweight DOM computes `oklch(from …)` as the string it was handed and lays nothing
// out.
//
// each test registers its own tag. a custom element registry is per document and a name can be
// defined once, so a test that needed a different configuration would otherwise be stuck with the
// first one. `defineDonateForm` takes the tag for that reason and for no other; every page gets
// the default.

const CONFIG: FormConfig = {
	formId: 'frm_a8x2k9',
	providers: [{ name: 'stripe', publishableKey: 'pk_live_x' }],
	currencies: [
		{
			code: 'USD',
			suggestedAmountsMinor: [2500, 10_000, 25_000, 100_000],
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
	frequencies: ['one_time', 'monthly', 'yearly'],
	paymentMethods: ['card', 'ach', 'apple_pay'],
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

let tags = 0;

type Mounted = {
	readonly host: HTMLElement;
	readonly shadow: ShadowRoot;
	find(selector: string): HTMLElement;
	all(selector: string): HTMLElement[];
	text(selector: string): string;
	/** the payment provider reporting that its own fields never came up. */
	unavailable(failure: Failure): void;
	/** the challenge widget handing over a token it has just minted. */
	token(value: string): void;
	/** the challenge widget reporting that it will never mint one. */
	challengeUnavailable(failure: Failure): void;
	/** the challenge widget entering interactive mode, or leaving it. */
	interactive(needed: boolean): void;
	/** what a donor-advised fund's window reports, as the runtime was handed it. */
	fund(): FundReports;
	/** a press of the wallet's own button, answering whether the card took it. */
	pressWallet(): boolean;
	/** the payment surface saying no processor still up takes a repeating gift. */
	repeatingUnavailable(up: readonly PaymentMethod[]): void;
	/** an event sent through the runtime's hold on the flow (`FormCheckout.steer` in ./element.ts). */
	steer(event: CheckoutEvent): void;
};

function view(
	host: HTMLElement
): Omit<
	Mounted,
	| 'unavailable'
	| 'token'
	| 'challengeUnavailable'
	| 'interactive'
	| 'fund'
	| 'pressWallet'
	| 'repeatingUnavailable'
	| 'steer'
> {
	const shadow = host.shadowRoot;
	if (shadow === null) throw new Error('the element has not upgraded');
	const find = (selector: string): HTMLElement => {
		const node = shadow.querySelector(selector);
		if (node === null) throw new Error(`no ${selector} in the shadow root`);
		return node as HTMLElement;
	};
	return {
		host,
		shadow,
		find,
		all: (selector) => Array.from(shadow.querySelectorAll(selector)) as HTMLElement[],
		text: (selector) => find(selector).textContent ?? ''
	};
}

/** lets a configuration read settle before the card is inspected. */
// happy-dom has no top layer and no popover methods, and the closed choices' list is shown as a
// popover (./select.ts). where the list stands is ./element.browser.spec.ts's question; here the
// methods only have to exist.
if (!('showPopover' in HTMLElement.prototype)) {
	Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
}

function settle(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

type Options = {
	readonly config?: FormConfig;
	readonly loadConfig?: FormRuntime['loadConfig'];
	readonly ports?: Partial<CheckoutPorts>;
	/** the payment token a redirect came back with, which boots the flow into a resume. */
	readonly resume?: { readonly paymentToken: string };
	/** where the runtime was told a payment provider may paint, recorded rather than used. */
	readonly mounted?: (node: HTMLElement) => void;
	/** one entry per payment surface the element let go of. */
	readonly torn?: () => void;
	/** which boot the element said it was asking for, once per checkout it asked for. */
	readonly boots?: (boot: FormBoot) => void;
	/** where the runtime was told the challenge widget may draw, recorded rather than used. */
	readonly challenged?: (node: HTMLElement) => void;
	/** one entry per reset the element asked the challenge widget for. */
	readonly resets?: () => void;
	/** one entry per widget the element took off the page. */
	readonly stopped?: () => void;
	/**
	 * whether the challenge widget mints a token of its own as it is drawn and again on every reset,
	 * which is the ordinary widget; a case about a token arriving late says `false` and hands each
	 * one over with `token` itself.
	 */
	readonly mints?: boolean;
	/** one entry per box the element asked the challenge widget to draw itself afresh in. */
	readonly redraws?: (node: HTMLElement) => void;
	/** every cadence the card reported to the payment surface, in the order it reported them. */
	readonly cadences?: (frequency: Frequency | undefined) => void;
	/** every reading of whether a fund is offered, in the order the card told the payment surface. */
	readonly offers?: (offered: boolean) => void;
	/** every reading of whether Venmo is offered, in the order the card told the payment surface. */
	readonly venmoOffers?: (offered: boolean) => void;
	/** every reading of whether IRA (QCD) is offered, in the order the card told the payment surface. */
	readonly iraOffers?: (offered: boolean) => void;
	/** the unit panel's Stocks search, as the runtime answers it; none where unsaid. */
	readonly searchTickers?: FormCheckout['searchTickers'];
	/** every reading the card told the payment surface (`FormCheckout.show`), in order. */
	readonly shown?: (reading: PaymentReading | null) => void;
	/**
	 * the processors' scripts, as ./embed/runtime.ts's payment surface would load them. where given,
	 * the checkout is that surface (`createPaymentSurface` in ./embed/surface.ts) rather than a stand-in,
	 * and `unavailable` and `repeatingUnavailable` above are what it reports.
	 */
	readonly seams?: PaymentSeams;
	readonly attributes?: Readonly<Record<string, string>>;
	readonly children?: string;
	/** where the element is put; the document's body where unsaid. */
	readonly parent?: ParentNode;
	/** the wallets the payment surface says this device can pay with; none where unsaid. */
	readonly wallets?: readonly WalletMethod[];
	/** takes the wallets listener in place of `wallets`, to report them when the spec says. */
	readonly walletsReported?: (listener: (wallets: readonly WalletMethod[]) => void) => void;
	/** the rail the first step's drawer picks on the way to the details step; card where unsaid. */
	readonly method?: PaymentMethod;
};

/**
 * takes the caret off whatever holds it.
 *
 * happy-dom's `ShadowRoot.activeElement` throws while the caret is in another shadow tree, and the
 * card reads its own when one takeover replaces another — so a card mounted beside one holding the
 * caret, or after a spec that left it on one, would throw there. two cards sharing a page's caret
 * are ./element.browser.spec.ts's question for that reason.
 */
function dropCaret(): void {
	const parking = document.createElement('button');
	document.body.append(parking);
	parking.focus();
	parking.blur();
	parking.remove();
}

/** registers a tag, mounts one element on it and waits for its configuration. */
async function mount(options: Options = {}): Promise<Mounted> {
	dropCaret();
	const tag = `${DONATE_FORM_TAG}-${(tags += 1)}`;
	let stop: (failure: Failure) => void = () => {};
	let minted: (token: string) => void = () => {};
	let unchallengeable: (failure: Failure) => void = () => {};
	let interacting: (needed: boolean) => void = () => {};
	let reports: FundReports | null = null;
	let pressing: () => boolean = () => false;
	let repeating: (up: readonly PaymentMethod[]) => void = () => {};
	let steering: (event: CheckoutEvent) => void = () => {};
	defineDonateForm(
		{
			loadConfig: options.loadConfig ?? (async () => options.config ?? CONFIG),
			challenge: (_config, node, onToken, onUnavailable, onInteractive) => {
				options.challenged?.(node);
				minted = onToken;
				unchallengeable = onUnavailable;
				interacting = onInteractive;
				let minting = 0;
				const mint = () => {
					if (options.mints === false) return;
					minting += 1;
					const token = `tk_widget_${minting}`;
					queueMicrotask(() => onToken(token));
				};
				mint();
				return {
					reset: () => {
						options.resets?.();
						mint();
					},
					stop: () => options.stopped?.(),
					redraw: (node) => options.redraws?.(node)
				};
			},
			checkout: (config, mount, onRail, onUnavailable, boot, fund, ira) => {
				reports = fund;
				if (options.seams !== undefined) {
					options.boots?.(boot);
					const ports = { ...PORTS, ...options.ports };
					const surface = createPaymentSurface(
						config,
						mount,
						onRail,
						onUnavailable,
						fund,
						options.seams,
						ira,
						false,
						true
					);
					return {
						...surface,
						input: {
							config,
							ports: {
								...ports,
								quote: quoteThrough(surface, ports.quote),
								confirm: surface.confirm,
								resume: surface.resume
							}
						},
						...(options.searchTickers === undefined ? {} : { searchTickers: options.searchTickers })
					};
				}
				// stood in the payment node the way the IRA (QCD) option stands it, so it is in the
				// document and can hold the caret.
				if (ira !== undefined) mount.appendChild(ira);
				options.mounted?.(mount);
				options.boots?.(boot);
				stop = onUnavailable;
				return {
					input: {
						config,
						ports: { ...PORTS, ...options.ports },
						...(options.resume === undefined ? {} : { resume: options.resume })
					},
					cadence: (frequency) => options.cadences?.(frequency),
					offerFund: (offered) => options.offers?.(offered),
					offerVenmo: (offered) => options.venmoOffers?.(offered),
					offerIra: (offered) => options.iraOffers?.(offered),
					steer: (send) => {
						steering = send;
					},
					repeatingUnavailable: (listener) => {
						repeating = listener;
					},
					wallets: (listener) =>
						options.walletsReported === undefined
							? listener(options.wallets ?? [])
							: options.walletsReported(listener),
					show: (reading) => options.shown?.(reading),
					walletPressed: (listener) => {
						pressing = listener;
					},
					...(options.searchTickers === undefined ? {} : { searchTickers: options.searchTickers }),
					stop: () => options.torn?.()
				};
			}
		},
		tag
	);
	// the custom element registry holds every tag's class, and each class holds its runtime, for the
	// rest of the file. so the listeners the card handed this runtime are dropped as the case ends, or
	// every card the file mounts stays reachable through them and the file runs out of heap.
	onTestFinished(() => {
		stop = () => {};
		minted = () => {};
		unchallengeable = () => {};
		interacting = () => {};
		reports = null;
		pressing = () => false;
		repeating = () => {};
		steering = () => {};
	});
	const host = document.createElement(tag);
	for (const [name, value] of Object.entries(options.attributes ?? { form: 'frm_a8x2k9' })) {
		host.setAttribute(name, value);
	}
	if (options.children !== undefined) host.innerHTML = options.children;
	(options.parent ?? document.body).appendChild(host);
	await settle();
	return {
		...view(host),
		unavailable: (failure) => stop(failure),
		token: (value) => minted(value),
		challengeUnavailable: (failure) => unchallengeable(failure),
		interactive: (needed) => interacting(needed),
		fund: () => {
			if (reports === null) throw new Error('the runtime was never asked for a checkout');
			return reports;
		},
		pressWallet: () => pressing(),
		repeatingUnavailable: (up) => repeating(up),
		steer: (event) => steering(event)
	};
}

/**
 * what an upgrade delivers, and the two halves of it a spec has to hand.
 *
 * the snippet's own path is markup the parser placed and connected, with the defining script
 * arriving after it — the reverse of `mount` above, which defines a tag and then constructs an
 * element on it. an upgrade is where this element is handed both a connect reaction and an
 * attribute reaction for markup nobody touched, and `boots exactly once` below is what that pair
 * is held to.
 */
type Upgrade = {
	/**
	 * the element on the page, read back off the document rather than held.
	 *
	 * happy-dom upgrades by replacing the node with an instance of the new class, where an engine
	 * swaps the prototype of the node already there. a reference taken before the script arrives is
	 * therefore a different object from the one that upgraded, and holding one is how a spec ends up
	 * asserting against markup nothing is driving.
	 */
	host(): HTMLElement;
	/** every form id the runtime was asked to read a configuration for, in order. */
	readonly reads: string[];
	/** one entry per element group the runtime was asked to build, holding the node it was given. */
	readonly groups: HTMLElement[];
	/** the defining script arriving, which is what upgrades markup already on the page. */
	define(): void;
	/**
	 * the attribute reaction an upgrade carries beside its connect one, delivered by hand.
	 *
	 * happy-dom runs an upgrade's connect reaction and enqueues none of the attribute reactions the
	 * html spec puts beside it, so `customElements.define` alone does not produce the pair here.
	 * the arguments are the ones a real engine carries on that reaction: the attribute's current
	 * value against no previous one, on an element that is already connected.
	 */
	reaction(name: string): void;
};

/** markup on the page, with the script that defines it still to arrive. */
function placed(attributes: Readonly<Record<string, string>> = { form: 'frm_a8x2k9' }): Upgrade {
	const tag = `${DONATE_FORM_TAG}-upgrade-${(tags += 1)}`;
	const written = Object.entries(attributes)
		.map(([name, value]) => ` ${name}="${value}"`)
		.join('');
	document.body.insertAdjacentHTML('beforeend', `<${tag}${written}></${tag}>`);
	const host = (): HTMLElement => document.querySelector(tag) as HTMLElement;
	const reads: string[] = [];
	const groups: HTMLElement[] = [];
	return {
		host,
		reads,
		groups,
		define: () =>
			defineDonateForm(
				{
					loadConfig: async (formId) => {
						reads.push(formId);
						return CONFIG;
					},
					checkout: (config, mount) => {
						groups.push(mount);
						return {
							input: { config, ports: PORTS },
							cadence: () => {},
							offerFund: () => {},
							offerVenmo: () => {},
							repeatingUnavailable: () => {},
							stop: () => {}
						};
					},
					challenge: () => ({ reset: () => {}, stop: () => {} })
				},
				tag
			),
		reaction: (name) => {
			const node = host() as HTMLElement & {
				attributeChangedCallback(name: string, previous: string | null, next: string | null): void;
			};
			node.attributeChangedCallback(name, null, node.getAttribute(name));
		}
	};
}

/** a native radio or checkbox, pressed the way a donor presses it. */
function press(node: HTMLElement): void {
	(node as HTMLInputElement).click();
}

/** types into a field and fires the event its listener is bound to. */
function type(node: HTMLElement, value: string): void {
	(node as HTMLInputElement).value = value;
	node.dispatchEvent(new Event('input', { bubbles: true }));
}

/** the words a closed choice's box is showing (./select.ts): the one option of its stack drawn. */
function showing(card: Mounted, id: string): string {
	return card.text(`#${id} [data-chosen]`);
}

/** what a closed choice lists, each row as its value and its words. */
function listed(card: Mounted, id: string): (string | null)[][] {
	return card
		.all(`#${id}-list [role="option"]`)
		.map((row) => [row.id.slice(`${id}-option-`.length), row.textContent]);
}

/** a closed choice, operated the way a donor operates one: the box pressed, then the row. */
async function choose(card: Mounted, id: string, words: string): Promise<void> {
	card.find(`#${id}`).click();
	await settle();
	const row = card.all(`#${id}-list [role="option"]`).find((node) => node.textContent === words);
	if (row === undefined) throw new Error(`#${id} lists no row reading ${words}`);
	row.click();
	await settle();
}

/**
 * takes the seeded amount back: the card opens with the lowest suggestion chosen (`settledDraft` in
 * ./checkout.machine.ts), and a test about a donor who has decided nothing starts by pressing the
 * other tile, which clears the figure and opens the box.
 */
function withdraw(card: Mounted): void {
	const options = card.all('[part~="amount-option"] input');
	press(options[options.length - 1] as HTMLElement);
}

/** the Continue on whichever numbered step is on screen, pressed the way a donor presses it. */
function proceed(card: Mounted): void {
	card.find('.step:not([hidden]) [part~="action"]:not([part~="submit"])').click();
}

/**
 * the mark standing for step `step` on whichever screen is up.
 *
 * a head that shows marks shows all three, so the mark for a step behind the donor is the way back
 * to it and the one for a step ahead is a shortcut past the screens between.
 */
function dot(card: Mounted, step: number): HTMLElement {
	return card.all('.step:not([hidden]) .step-dot')[step - 1] as HTMLElement;
}

/** the first step's drawer opened and `method`'s row pressed, the way a donor picks a rail. */
async function pickRail(card: Mounted, method: PaymentMethod): Promise<void> {
	card.find('.ds-avatar-trigger').click();
	await settle();
	card.find(`.ds-option-row[data-method="${method}"]`).click();
	await settle();
}

/**
 * the donor at the details step, with an amount and a frequency decided, on the rail `method` names
 * where the options name one and on the one the first step rests on where they do not. `card` is
 * never pressed for, so on a config that lists another rail first, `method: 'card'` stays on that one.
 */
async function atDetailsStep(options: Options = {}): Promise<Mounted> {
	const card = await mount(options);
	press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
	press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
	if (options.method !== undefined && options.method !== 'card') {
		await pickRail(card, options.method);
	}
	proceed(card);
	return card;
}

/** the donor at the review step, with the details behind it given. */
async function atReview(options: Options = {}): Promise<Mounted> {
	const card = await atDetailsStep(options);
	type(card.find('#email'), 'donor@example.org');
	type(card.find('#first-name'), 'Ada');
	type(card.find('#last-name'), 'Lovelace');
	proceed(card);
	return card;
}

/**
 * a config that publishes no rule for the rail the row would price against.
 *
 * `feeRules` is untrusted JSON keyed by rail and the type saying every rail carries a rule does not
 * make the response carry one — which is the input `estimateFee` in ./fee.ts takes `undefined` for.
 * the cast is that gap, written down rather than worked around.
 */
const NO_RULE_FOR_CARD: FormConfig = {
	...CONFIG,
	currencies: [
		{
			...CONFIG.currencies[0],
			feeRules: {
				ach: CONFIG.currencies[0].feeRules.ach
			} as FormConfig['currencies'][0]['feeRules']
		}
	]
};

/** the donor at the review step where nothing on the card can price the fee. */
async function atUnpricedReview(options: Options = {}): Promise<Mounted> {
	return atReview({ config: NO_RULE_FOR_CARD, ...options });
}

/**
 * the press that spends the money, and wherever it landed.
 *
 * the fixture the mandate, the verification screens and every ending run through. under three
 * steps a matching quote is charged without stopping, so this is one press rather than two —
 * a case that wants the correction screen is `atCorrection` below.
 */
async function atSubmitted(options: Options = {}): Promise<Mounted> {
	const card = await atReview(options);
	card.find('[part~="submit"]').click();
	await settle();
	return card;
}

/** a deployment offering every rail, so a case can commit the one it is about. */
const EVERY_RAIL: FormConfig = { ...CONFIG, paymentMethods: [...PAYMENT_METHODS] };

/**
 * the press that spends the money, on a named rail.
 *
 * the fee is declined on the way past so the figure the donor was shown is the bare amount on every
 * rail, which is what lets one quote settle against all six: covered, each rail grosses up to a
 * total of its own and a fixed quote would route four of them onto the correction screen.
 */
async function atSubmittedOn(method: PaymentMethod, options: Options = {}): Promise<Mounted> {
	const card = await atReview({
		config: EVERY_RAIL,
		wallets: ['apple_pay', 'google_pay'],
		...options,
		method,
		ports: {
			quote: async () => ({ paymentToken: 'pi_1_secret_x', feeMinor: 0, totalMinor: 2500 }),
			...options.ports
		}
	});
	press(card.find('.row.fee [part~="checkbox"]'));
	card.find('[part~="submit"]').click();
	await settle();
	return card;
}

/**
 * the correction screen: authority charging a figure the donor was not shown.
 *
 * $25.00 on a card estimates to $26.06 and the server here says $26.50, which is the one thing
 * that routes a donor to this screen at all.
 */
async function atCorrection(options: Options = {}): Promise<Mounted> {
	return atSubmitted({
		...options,
		ports: {
			quote: async () => ({ paymentToken: 'pi_1', feeMinor: 150, totalMinor: 2650 }),
			...options.ports
		}
	});
}

/** the takeover's own primary control, whichever screen is on the card. */
function primary(card: Mounted): HTMLElement {
	return card.find('.takeover > [part~="action"]');
}

/** the takeover's secondary control, which stands in the foot. */
function secondary(card: Mounted): HTMLElement {
	return card.find('.takeover > .foot > button');
}

/** what one element on the card says, or nothing at all when it is not on screen. */
function shows(card: Mounted, selector: string): string {
	const node = card.find(selector);
	return node.hidden ? '' : (node.textContent ?? '');
}

afterEach(() => {
	dropCaret();
	document.body.replaceChildren();
});

describe('the upgrade lifecycle', () => {
	it('renders the host’s own placeholder before it upgrades', async () => {
		// ssr hosts render nothing of ours until the script runs, so what is on screen in that
		// window is whatever the host put in the slot — as ordinary light DOM, with no shadow root
		// in the picture at all.
		const tag = `${DONATE_FORM_TAG}-pre-${(tags += 1)}`;
		const host = document.createElement(tag);
		host.setAttribute('form', 'frm_a8x2k9');
		host.innerHTML = '<p slot="loading">Loading the donation form</p>';
		document.body.appendChild(host);

		expect(host.shadowRoot).toBeNull();
		expect(host.textContent).toBe('Loading the donation form');
	});

	// through `view`, whose `find` throws where there is no shadow root at all: read off a stale
	// reference, `host.shadowRoot?.querySelector(…)` is `undefined` and every absence assertion
	// about it passes without an element having upgraded at all.
	it('upgrades an element the parser had already placed', async () => {
		const page = placed();
		page.define();
		await settle();

		expect(view(page.host()).all('[part~="amount-option"]')).toHaveLength(5);
	});

	// the defect this pins: two configuration reads a millisecond apart, two payment surfaces
	// mounted into one slot, and the second frame sitting at zero height in front of the donor. an
	// upgrade is the snippet's normal path — the markup is parsed and connected, the script arrives
	// later — and it delivers an attribute reaction as well as a connect one, both on an element
	// that is already connected, so both reach the boot.
	//
	// counts rather than existence: "a configuration was read" and "a mount node exists" both pass
	// on the defect. which of the two reactions arrives first is deliberately not what this asserts
	// against — the element boots for the form its attributes name and does not boot again for the
	// same one, whichever reaction says it first.
	it('boots exactly once through an upgrade, however many reactions it carries', async () => {
		const page = placed();
		page.define();
		page.reaction('form');
		await settle();

		expect(page.reads).toEqual(['frm_a8x2k9']);
		expect(page.groups).toHaveLength(1);
		expect(page.host().querySelectorAll('[slot="payment"]')).toHaveLength(1);
	});

	// the other half of booting once, and the reason the fix is not "stop reacting to the
	// attribute": a form id that changes names a different form, and an element that ignored it
	// would go on rendering the one nobody asked for. what the upgrade must not cost is this.
	it('still replaces the form when the id changes after an upgrade', async () => {
		const page = placed();
		page.define();
		page.reaction('form');
		await settle();
		page.host().setAttribute('form', 'frm_second');
		await settle();

		expect(page.reads).toEqual(['frm_a8x2k9', 'frm_second']);
		expect(page.groups).toHaveLength(2);
		expect(page.host().querySelectorAll('[slot="payment"]')).toHaveLength(1);
	});

	// booting once is per connection, not once ever. an element taken off the page and put back is
	// one whose flow, payment mount and challenge were all stopped on the way out — so the failure
	// this catches is the opposite one to the upgrade's: a donation form that comes back blank,
	// with nothing on it and nothing said.
	//
	// the wait between the two is what makes this a departure rather than a move: the teardown is
	// deferred by a task so that the disconnect/connect pair a move arrives as can be told apart
	// (`#leaving` in ./element.ts), and a removal and an insertion in one task is that pair exactly.
	it('boots again for the same form when it is put back into the document', async () => {
		const page = placed();
		page.define();
		page.reaction('form');
		await settle();
		const host = page.host();
		host.remove();
		await settle();
		document.body.appendChild(host);
		await settle();

		expect(page.reads).toEqual(['frm_a8x2k9', 'frm_a8x2k9']);
		expect(page.groups).toHaveLength(2);
		expect(host.querySelectorAll('[slot="payment"]')).toHaveLength(1);
	});

	// a move is a disconnect and a connect in one task, and the html spec says so at
	// https://html.spec.whatwg.org/multipage/custom-elements.html#preserving-custom-element-state-when-moved:
	// an element reparented by `Node.insertBefore` is disconnected from and reconnected to the DOM,
	// so both reactions fire. host pages reparent for reasons of their own — a framework reordering a
	// list, a tab panel moved, a modal promoted to a portal — and none of them is a donor walking
	// away.
	it('reads no configuration again when it is only moved within the page', async () => {
		const page = placed();
		page.define();
		page.reaction('form');
		await settle();
		const host = page.host();
		const elsewhere = document.createElement('section');
		document.body.appendChild(elsewhere);
		elsewhere.appendChild(host);
		await settle();

		expect(page.reads).toEqual(['frm_a8x2k9']);
		expect(page.groups).toHaveLength(1);
		expect(host.querySelectorAll('[slot="payment"]')).toHaveLength(1);
	});

	// the same move from the donor's end, which is the whole reason it matters: the contact fields
	// are theirs and the card number is inside the provider's frame, and a re-boot takes both without
	// a word. the field is read back rather than the card counted, because a card rebuilt from the
	// skeleton has an `#email` too — an empty one.
	it('keeps the donation a donor is part-way through when it is moved', async () => {
		const card = await atDetailsStep();
		type(card.find('#email'), 'donor@example.org');
		const elsewhere = document.createElement('section');
		document.body.appendChild(elsewhere);
		elsewhere.appendChild(card.host);
		await settle();

		expect((card.find('#email') as HTMLInputElement).value).toBe('donor@example.org');
	});

	// `Element.moveBefore()` moves without disconnecting at all, and an element that declares this
	// callback is handed it in place of the disconnect/connect pair. it is not the whole answer — the
	// feature is Baseline limited (Chrome/Edge 133, Firefox 144, no Safari;
	// https://api.webstatus.dev/v1/features/move-before), and every other move still fires the pair —
	// so this is declared beside the deferral rather than instead of it.
	it('answers a browser that can move it without disconnecting it at all', async () => {
		const card = await mount();
		const host = card.host as HTMLElement & { connectedMoveCallback?: unknown };

		expect(typeof host.connectedMoveCallback).toBe('function');
	});

	it('keeps honouring the host’s placeholder while the configuration is in flight', async () => {
		// the host's placeholder matches the host's page better than anything written here does, so
		// it is kept rather than replaced the instant the script runs.
		const card = await mount({
			children: '<p slot="loading">Loading the donation form</p>',
			loadConfig: () => new Promise(() => {})
		});

		expect(card.shadow.querySelector('slot[name="loading"]')).not.toBeNull();
		expect(card.shadow.querySelector('.skeleton')).toBeNull();
	});

	it('draws its own skeleton only where the host supplied none', async () => {
		const card = await mount({ loadConfig: () => new Promise(() => {}) });

		expect(card.shadow.querySelector('.skeleton')).not.toBeNull();
	});

	it('stands the skeleton inside the card’s padding', async () => {
		// `.card-body` is the only box on this card that pads (`--_inset` in ./styles/layout.css), and
		// every other state the element draws goes through it — the unavailable card builds its own
		// in ./views.ts. a skeleton appended to `[part~='card']` instead sits one pixel of border off
		// the host's own edge and shifts the full inset inward the moment the configuration lands,
		// which is a card that moves under a donor who is already looking at it.
		const card = await mount({ loadConfig: () => new Promise(() => {}) });

		expect(card.shadow.querySelector('.card-body .skeleton')).not.toBeNull();
	});

	// `body` is the padded interior's public name, on every state the card draws, so a host page that
	// sets the inset through it sets it once for the wait, the form and the unavailable card alike.
	it('names the padded interior `body` on the wait, the form and the unavailable card', async () => {
		const waiting = await mount({ loadConfig: () => new Promise(() => {}) });
		const drawn = await mount();
		const refused = await mount({ loadConfig: () => Promise.reject(new Error('down')) });

		for (const card of [waiting, drawn, refused]) {
			const bodies = card.all('.card-body');
			expect(bodies.length).toBeGreaterThan(0);
			expect(bodies.map((node) => node.getAttribute('part'))).toEqual(bodies.map(() => 'body'));
		}
	});

	it('draws what the first step draws, in its order', async () => {
		// the head, the cadences, the amount tiles, the two optional asks and the button — what
		// `build` in ./views.ts puts on the first step of a form with more than one frequency and more
		// than one suggested amount. a shape drawn without any of them is short by a whole control, and
		// the card grows under a donor at the moment the configuration lands, which is what the shape
		// is there to stop.
		// ./styles/parts.browser.spec.ts measures the height; this holds the list.
		const card = await mount({ loadConfig: () => new Promise(() => {}) });
		const drawn = Array.from(card.find('.skeleton').children).map((child) => child.className);

		expect(drawn).toEqual([
			'step-head',
			'group',
			'group',
			'skeleton-block skeleton-row',
			'skeleton-block skeleton-row',
			'skeleton-block skeleton-action'
		]);
		expect(card.all('.step-head .skeleton-mark')).toHaveLength(3);
	});

	it('reports the wait on the card rather than only in the skeleton’s shape', async () => {
		const card = await mount({ loadConfig: () => new Promise(() => {}) });

		expect(card.find('[part~="card"]').getAttribute('aria-busy')).toBe('true');
	});

	// either read can lay the host page out, and an element still empty then shortens the page
	// under a reader scrolled to its end.
	it('has the wait up by the time it reads a style or a height on the page it is placed on', () => {
		const page = placed();
		const read = window.getComputedStyle.bind(window);
		const waiting: boolean[] = [];
		vi.spyOn(window, 'getComputedStyle').mockImplementation((node, pseudo) => {
			waiting.push(page.host().shadowRoot?.querySelector('.skeleton') != null);
			return read(node, pseudo);
		});
		vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => {
			waiting.push(page.host().shadowRoot?.querySelector('.skeleton') != null);
			return 0;
		});
		page.define();

		expect(waiting.length).toBeGreaterThan(0);
		expect(waiting).not.toContain(false);
	});

	it('drops the skeleton and the slot in the same breath as the first real paint', async () => {
		const card = await mount();

		expect(card.shadow.querySelector('.skeleton')).toBeNull();
		expect(card.shadow.querySelector('slot[name="loading"]')).toBeNull();
		expect(card.all('[part~="amount-option"]')).toHaveLength(5);
	});

	// webkit lays the element out once before it styles what was just put in it, and that pass
	// shortens the page under a reader scrolled to its end unless the element is held at its height.
	it('is held at the height it stood at when a new card or step is first laid out', async () => {
		let answer = (_config: FormConfig) => {};
		const card = await mount({
			attributes: { form: 'frm_a8x2k9', style: 'min-height: 300px' },
			loadConfig: () =>
				new Promise((resolve) => {
					answer = resolve;
				})
		});
		/** what the step on screen says, which is different after its first patch and on every new step. */
		const screen = () => card.all('.step').find((step) => !step.hidden)?.textContent;
		const layouts: { readonly on: string | null | undefined; readonly heldAt: string }[] = [];
		vi.spyOn(card.host, 'offsetHeight', 'get').mockImplementation(() => {
			layouts.push({ on: screen(), heldAt: card.host.style.minHeight });
			return 411;
		});

		const ready = new Promise((resolve) => card.host.addEventListener('bg-donate:ready', resolve));
		answer(CONFIG);
		await ready;
		const first = screen();
		expect(layouts.find(({ on }) => on === first)?.heldAt).toBe('411px');
		expect(card.host.style.minHeight).toBe('300px');

		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		proceed(card);
		expect(screen()).not.toBe(first);
		expect(layouts.find(({ on }) => on === screen())?.heldAt).toBe('411px');
		expect(card.host.style.minHeight).toBe('300px');
	});

	// focusing scrolls to what it lands on, but webkit drops that scroll if the page moves for any
	// other reason first, and a step of another height moves it.
	it('brings the new step’s heading into view once the held height is let go', async () => {
		const card = await mount({ attributes: { form: 'frm_a8x2k9', style: 'min-height: 300px' } });
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		const scrolled: { readonly to: Element; readonly heldAt: string; readonly how: unknown }[] = [];
		vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element, how) {
			scrolled.push({ to: this, heldAt: card.host.style.minHeight, how });
		});
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
			new DOMRect(0, -140, 300, 24)
		);

		proceed(card);
		const heading = card.shadow.activeElement;
		expect(heading?.textContent).toBe('Your details');
		expect(scrolled).toEqual([{ to: heading, heldAt: '300px', how: { block: 'center' } }]);
	});

	it('is held at the height it stood at when the card saying it cannot load is first laid out', async () => {
		let fail = (_error: Error) => {};
		const card = await mount({
			loadConfig: () =>
				new Promise((_resolve, reject) => {
					fail = reject;
				})
		});
		const layouts: { readonly waiting: boolean; readonly heldAt: string }[] = [];
		vi.spyOn(card.host, 'offsetHeight', 'get').mockImplementation(() => {
			layouts.push({
				waiting: card.shadow.querySelector('.skeleton') !== null,
				heldAt: card.host.style.minHeight
			});
			return 411;
		});

		fail(new Error('down'));
		await settle();
		expect(layouts.find(({ waiting }) => !waiting)?.heldAt).toBe('411px');
		expect(card.host.style.minHeight).toBe('');
	});

	it('abandons a read for a form that has left the document', async () => {
		// the response would otherwise land on an element nobody is looking at, and on the way past
		// would replace the shadow content of one that has been detached.
		let aborted = false;
		const card = await mount({
			loadConfig: (_formId, signal) =>
				new Promise(() => {
					signal.addEventListener('abort', () => {
						aborted = true;
					});
				})
		});
		card.host.remove();
		// the teardown is a task behind the departure, so that a move is not one (`#leaving` in
		// ./element.ts). the read is still abandoned before anything could have landed on it.
		await settle();

		expect(aborted).toBe(true);
	});

	it('boots again on a new form and abandons the read for the old one', async () => {
		const asked: string[] = [];
		const card = await mount({
			loadConfig: async (formId) => {
				asked.push(formId);
				return CONFIG;
			}
		});
		card.host.setAttribute('form', 'frm_other');
		await settle();

		expect(asked).toEqual(['frm_a8x2k9', 'frm_other']);
	});
});

describe('the attribute surface', () => {
	it('observes the attributes it publishes and no other', () => {
		expect([...OBSERVED_ATTRIBUTES]).toEqual([
			'form',
			'variant',
			'program',
			'program-id',
			'open-monthly',
			'open-tribute',
			'open-amount',
			'open-frequency'
		]);
	});

	/** the cadence the card's track holds, by its words. */
	function cadence(card: Mounted): string {
		return card.find('[part~="frequency-option"][part~="selected"]').textContent ?? '';
	}

	it('opens on monthly where the page asks for it with `open-monthly`', async () => {
		const card = await mount({ attributes: { form: 'frm_a8x2k9', 'open-monthly': '' } });

		expect(cadence(card)).toBe('Monthly');
	});

	it('opens on the form’s own cadence where monthly is not offered, whatever the page asks', async () => {
		const card = await mount({
			config: { ...CONFIG, frequencies: ['one_time', 'yearly'] },
			attributes: { form: 'frm_a8x2k9', 'open-monthly': '' }
		});

		expect(cadence(card)).toBe('One-time');
	});

	it('opens the dedication, empty, where the page asks for it with `open-tribute`', async () => {
		const card = await mount({ attributes: { form: 'frm_a8x2k9', 'open-tribute': '' } });

		expect(card.find('.tribute .disclosure-body').hidden).toBe(false);
		expect((card.find('#tribute-honoree') as HTMLInputElement).value).toBe('');
		expect(cadence(card)).toBe('One-time');
	});

	it('starts the card over on the opening the page asks for when a flag changes', async () => {
		const reads: string[] = [];
		const card = await mount({
			loadConfig: async (formId) => {
				reads.push(formId);
				return CONFIG;
			}
		});
		expect(cadence(card)).toBe('One-time');

		card.host.setAttribute('open-monthly', '');
		await settle();

		expect(reads).toEqual(['frm_a8x2k9', 'frm_a8x2k9']);
		expect(view(card.host).find('[part~="frequency-option"][part~="selected"]').textContent).toBe(
			'Monthly'
		);
	});

	it('selects the matching preset tile for `open-amount` and keeps Other closed', async () => {
		const card = await mount({ attributes: { form: 'frm_a8x2k9', 'open-amount': '100' } });

		expect(card.find('[part~="amount-option"][part~="selected"]').textContent).toBe('$100');
		expect(card.find('[part~="amount-input"]').hidden).toBe(true);
	});

	it('opens Other with the formatted figure for a valid non-preset `open-amount`', async () => {
		const card = await mount({ attributes: { form: 'frm_a8x2k9', 'open-amount': '37.5' } });
		const entry = card.find('[part~="amount-input"]');
		const input = entry.querySelector('input') as HTMLInputElement;

		expect(card.find('[part~="amount-option"][part~="selected"]').textContent).toBe('Other');
		expect(entry.hidden).toBe(false);
		expect(entry.getAttribute('part')).toBe('amount-input selected');
		expect(input.value).toBe('37.50');
	});

	it('seeds the standalone entry input from `open-amount` when the form has zero or one suggestion', async () => {
		const empty = await mount({
			config: {
				...CONFIG,
				currencies: [{ ...CONFIG.currencies[0], suggestedAmountsMinor: [] }]
			},
			attributes: { form: 'frm_a8x2k9', 'open-amount': '42.25' }
		});
		expect((empty.find('[part~="amount-input"] input') as HTMLInputElement).value).toBe('42.25');

		const single = await mount({
			config: {
				...CONFIG,
				currencies: [{ ...CONFIG.currencies[0], suggestedAmountsMinor: [2500] }]
			},
			attributes: { form: 'frm_a8x2k9', 'open-amount': '42.25' }
		});
		expect((single.find('[part~="amount-input"] input') as HTMLInputElement).value).toBe('42.25');
	});

	it('maps `open-frequency` aliases and ignores unoffered values', async () => {
		for (const [attr, label] of [
			['one-time', 'One-time'],
			['once', 'One-time'],
			['monthly', 'Monthly'],
			['yearly', 'Yearly'],
			['annual', 'Yearly']
		] as const) {
			const card = await mount({ attributes: { form: 'frm_a8x2k9', 'open-frequency': attr } });
			expect(cadence(card), attr).toBe(label);
		}

		const unoffered = await mount({
			config: { ...CONFIG, frequencies: ['one_time', 'monthly'] },
			attributes: { form: 'frm_a8x2k9', 'open-frequency': 'annual' }
		});
		expect(cadence(unoffered)).toBe('One-time');
	});

	it('prefers `open-frequency` over `open-monthly` and falls back when invalid or unoffered', async () => {
		const explicit = await mount({
			attributes: { form: 'frm_a8x2k9', 'open-monthly': '', 'open-frequency': 'once' }
		});
		expect(cadence(explicit)).toBe('One-time');

		const invalid = await mount({
			attributes: { form: 'frm_a8x2k9', 'open-monthly': '', 'open-frequency': 'weekly' }
		});
		expect(cadence(invalid)).toBe('Monthly');

		const unoffered = await mount({
			config: { ...CONFIG, frequencies: ['one_time', 'monthly'] },
			attributes: { form: 'frm_a8x2k9', 'open-monthly': '', 'open-frequency': 'annual' }
		});
		expect(cadence(unoffered)).toBe('Monthly');
	});

	it('silently ignores invalid `open-amount` values without showing an error', async () => {
		for (const bad of ['12.345', '0', '-5', 'abc', '999999']) {
			const card = await mount({ attributes: { form: 'frm_a8x2k9', 'open-amount': bad } });
			expect(card.find('[part~="amount-option"][part~="selected"]').textContent, bad).toBe('$25');
			expect(card.find('[part~="amount-input"]').hidden, bad).toBe(true);
			expect(card.find('#amount-problem').hidden, bad).toBe(true);
		}
	});

	it('lets the donor change a prefilled amount and frequency, and reboots when either attribute changes', async () => {
		const reads: string[] = [];
		const card = await mount({
			loadConfig: async (formId) => {
				reads.push(formId);
				return CONFIG;
			},
			attributes: { form: 'frm_a8x2k9', 'open-amount': '37.50', 'open-frequency': 'annual' }
		});

		expect(card.find('[part~="amount-option"][part~="selected"]').textContent).toBe('Other');
		expect((card.find('[part~="amount-input"] input') as HTMLInputElement).value).toBe('37.50');
		expect(cadence(card)).toBe('Yearly');

		const hundred = card.all('[part~="amount-option"] input')[1] as HTMLInputElement;
		hundred.checked = true;
		hundred.dispatchEvent(new Event('change', { bubbles: true }));
		const monthly = card.all('[part~="frequency-option"] input')[1] as HTMLInputElement;
		monthly.checked = true;
		monthly.dispatchEvent(new Event('change', { bubbles: true }));

		expect(card.find('[part~="amount-option"][part~="selected"]').textContent).toBe('$100');
		expect(card.find('[part~="amount-input"]').hidden).toBe(true);
		expect(cadence(card)).toBe('Monthly');

		card.host.setAttribute('open-amount', '250');
		await settle();
		expect(reads).toEqual(['frm_a8x2k9', 'frm_a8x2k9']);
		expect(view(card.host).find('[part~="amount-option"][part~="selected"]').textContent).toBe(
			'$250'
		);

		card.host.setAttribute('open-frequency', 'once');
		await settle();
		expect(reads).toEqual(['frm_a8x2k9', 'frm_a8x2k9', 'frm_a8x2k9']);
		expect(view(card.host).find('[part~="frequency-option"][part~="selected"]').textContent).toBe(
			'One-time'
		);
	});

	it('reboots back to the default preset when `open-amount` is removed', async () => {
		const reads: string[] = [];
		const card = await mount({
			loadConfig: async (formId) => {
				reads.push(formId);
				return CONFIG;
			},
			attributes: { form: 'frm_a8x2k9', 'open-amount': '37.50' }
		});
		expect(card.find('[part~="amount-option"][part~="selected"]').textContent).toBe('Other');
		expect(card.find('[part~="amount-input"]').hidden).toBe(false);

		card.host.removeAttribute('open-amount');
		await settle();

		expect(reads).toEqual(['frm_a8x2k9', 'frm_a8x2k9']);
		expect(view(card.host).find('[part~="amount-option"][part~="selected"]').textContent).toBe(
			'$25'
		);
		expect(view(card.host).find('[part~="amount-input"]').hidden).toBe(true);
	});

	it('renders an unrecognised variant as the one it has, rather than refusing', async () => {
		// the attribute arrives from a snippet somebody pasted. a form that renders nothing over a
		// typo in a presentation hint is a worse answer than one that renders plainly.
		const card = await mount({ attributes: { form: 'frm_a8x2k9', variant: 'modal' } });

		expect(card.find('[part~="card"]').getAttribute('data-variant')).toBe('inline');
		expect(card.all('[part~="amount-option"]').length).toBeGreaterThan(0);
	});

	it('renders the same way when no variant is given at all', async () => {
		const card = await mount();

		expect(card.find('[part~="card"]').getAttribute('data-variant')).toBe('inline');
	});

	it('names the missing attribute when it was not told which form to render', async () => {
		// CLAUDE.md keeps a 4xx body readable by an agent with no console, and the same reader is
		// the one looking at this card.
		const card = await mount({ attributes: {} });

		expect(card.text('.unavailable')).toContain('not told which form');
		expect(card.text('.unavailable-fix')).toContain('form attribute');
	});

	it('names what a configuration must carry when the response could not be read', async () => {
		const card = await mount({ loadConfig: async () => ({ formId: 'frm_a8x2k9' }) });

		expect(card.text('.unavailable')).toContain('frm_a8x2k9');
		expect(card.text('.unavailable-fix')).toContain('deductibilityStatement');
	});

	it('names the sponsor and its ein as a cause when the response carried a sponsor it refused', async () => {
		const card = await mount({
			loadConfig: async () => ({
				...CONFIG,
				sponsor: { legalName: 'Better Giving Fiscal Sponsorship Inc.', ein: '00-0000000' }
			})
		});

		expect(card.text('.unavailable')).toContain('could not be read');
		expect(card.text('.unavailable-fix')).toContain('sponsor');
		expect(card.text('.unavailable-fix')).toContain('same ein');
	});

	it('keeps the sentence a failed read carried, including its fix', async () => {
		const card = await mount({
			loadConfig: async () => {
				throw Object.assign(new Error('This origin is not on the form’s allowlist.'), {
					fix: 'Add https://example.org to the form’s allowed origins in /admin.'
				});
			}
		});

		expect(card.text('.unavailable')).toContain('allowlist');
		expect(card.text('.unavailable-fix')).toContain('/admin');
	});
});

describe('a configuration read that did not land', () => {
	/** a read that fails as many times as it is told to and then answers. */
	function failsFirst(times: number, attempts: string[]): FormRuntime['loadConfig'] {
		return async (formId) => {
			attempts.push(formId);
			if (attempts.length <= times) throw new Error('the network went away');
			return CONFIG;
		};
	}

	// the defect this pins: a read that fails leaves a donor on that card for the life of the page.
	// a phone that lost signal for the two seconds the read takes comes back and nothing retries,
	// and the host cannot retry either — a boot left live for the form the attribute names makes
	// setting it to the same id a no-op.
	it('offers a way back onto a form whose configuration read failed', async () => {
		const attempts: string[] = [];
		const card = await mount({ loadConfig: failsFirst(1, attempts) });
		card.find('[part~="action"]').click();
		await settle();

		expect(attempts).toEqual(['frm_a8x2k9', 'frm_a8x2k9']);
		expect(card.all('[part~="amount-option"]')).toHaveLength(5);
	});

	// the host's own lever, and the reason it is the same id rather than a different one: the form
	// on the page did not change, the read for it failed. a boot left live for a form it never
	// rendered leaves `removeAttribute` and `setAttribute` — which flashes the card for a form
	// nobody named in between — as the only way back.
	it('boots again when the host sets the same form id after a failed read', async () => {
		const attempts: string[] = [];
		const card = await mount({ loadConfig: failsFirst(1, attempts) });
		card.host.setAttribute('form', 'frm_a8x2k9');
		await settle();

		expect(attempts).toEqual(['frm_a8x2k9', 'frm_a8x2k9']);
		expect(card.all('[part~="amount-option"]')).toHaveLength(5);
	});

	// and the other half of that: a form that rendered is not re-read because something set the
	// attribute it already booted on. an upgrade delivers exactly that pair — a connect reaction and
	// an attribute reaction for markup nobody touched — and two reads there are two payment surfaces
	// in one slot.
	it('does not boot again when the id is set to the one already on screen', async () => {
		const attempts: string[] = [];
		const card = await mount({ loadConfig: failsFirst(0, attempts) });
		card.host.setAttribute('form', 'frm_a8x2k9');
		await settle();

		expect(attempts).toEqual(['frm_a8x2k9']);
	});
});

// every outward call this form makes is bounded at thirty seconds — the payment provider's mount
// (./embed/stripe.ts), the challenge script (./embed/turnstile.ts), every port the flow reaches
// through (`PORT_TIMEOUT_MS` in ./checkout.machine.ts) — and the one that runs first is no
// exception. unbounded, it leaves a donor behind a captive portal or in front of a stalled origin
// on the skeleton for the life of the page, which is indistinguishable from a read still in flight.
describe('a configuration read that never answers', () => {
	it('gives up on it and says so, rather than shimmering forever', async () => {
		vi.useFakeTimers();
		try {
			const signals: AbortSignal[] = [];
			const mounting = mount({
				loadConfig: (_formId, signal) => {
					signals.push(signal);
					return new Promise(() => {});
				}
			});
			await vi.advanceTimersByTimeAsync(0);
			const card = await mounting;
			await vi.advanceTimersByTimeAsync(CONFIG_DEADLINE_MS);

			expect(card.shadow.querySelector('.skeleton')).toBeNull();
			expect(card.text('.unavailable-fix')).toContain('frm_a8x2k9');
			expect(card.text('.unavailable-fix')).toContain('30 seconds');
			// the read is dropped as well as reported: a body that lands after this card would
			// otherwise paint a form over a screen the donor has already been asked to act on.
			expect(signals[0]?.aborted).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});

	// the deadline is over the read, not over the element: a read that answered leaves nothing armed
	// to paint over the form thirty seconds later.
	it('leaves nothing armed over a read that answered', async () => {
		vi.useFakeTimers();
		try {
			const mounting = mount();
			await vi.advanceTimersByTimeAsync(0);
			const card = await mounting;
			await vi.advanceTimersByTimeAsync(CONFIG_DEADLINE_MS);

			expect(card.all('[part~="amount-option"]')).toHaveLength(5);
		} finally {
			vi.useRealTimers();
		}
	});
});

// a live region announces what arrives in it while it is already on the page. built as part of the
// card that carries its first sentence, the region and the sentence are one mutation — which is
// what assistive technology that diffs the tree per task drops — and there is no region at all
// between the element mounting and its configuration landing. so it is the element's rather than
// the card's, and it outlives every card shown in it.
describe('the live region', () => {
	it('is on the page before there is anything to say', async () => {
		const card = await mount({ loadConfig: () => new Promise(() => {}) });

		expect(card.find('[role="status"]').getAttribute('aria-live')).toBe('polite');
		expect(card.text('[role="status"]')).toBe('Loading the donation form.');
	});

	// the resume is the case this exists for: a donor back from their bank boots straight onto the
	// screen whose whole job is to say "Working on your gift" out loud, which makes it the one
	// announcement guaranteed to be first — and it landed in a region that did not exist a moment
	// earlier.
	it('speaks a first screen through the region that was already there', async () => {
		let land: (config: FormConfig) => void = () => {};
		const card = await mount({
			loadConfig: () =>
				new Promise<FormConfig>((resolve) => {
					land = resolve;
				}),
			resume: { paymentToken: 'pi_1_secret_x' },
			ports: { resume: () => new Promise(() => {}) }
		});
		const region = card.find('[role="status"]');
		land(CONFIG);
		await settle();

		expect(card.find('[role="status"]')).toBe(region);
		expect(region.textContent).toBe('Working on your gift.');
	});

	// the card that says a form cannot be rendered has the same defect from the other end: a
	// `role="alert"` inserted already holding its sentence is announced to nobody at all. it goes
	// through the region that was already there, and carries no role of its own — two channels is
	// the same refusal read out twice.
	//
	// the sentence and not the fix beside it. `role="status"` is atomic, so the region re-reads
	// whatever it holds whole, and the fix names a publishable key, an env var or a screen in
	// /admin — forty words of field names addressed to whoever administers the deployment. it stays
	// visible on the card, which is where the person or the agent wiring the embed reads it.
	it('speaks a card that cannot render through that region, once', async () => {
		const card = await mount({ loadConfig: async () => ({ formId: 'frm_a8x2k9' }) });
		const said = card.text('[role="status"]');

		expect(said).toContain('could not be read');
		expect(said).not.toContain('deductibilityStatement');
		expect(card.text('.unavailable-fix')).toContain('deductibilityStatement');
		expect(card.shadow.querySelectorAll('[role="alert"]')).toHaveLength(0);
	});

	it('is the same region after a boot for another form', async () => {
		const card = await mount();
		const region = card.find('[role="status"]');
		card.host.setAttribute('form', 'frm_other');
		await settle();

		expect(card.find('[role="status"]')).toBe(region);
	});

	// the same node is not the same thing as a node that stayed. a card swap that replaces the whole
	// tree takes the region out and puts it back in the task it is then written in — which is
	// exactly the mutation this region exists to avoid, on the element's own sentences: the one
	// telling a donor the form could not be loaded is the likeliest announcement here to be dropped.
	it('is never taken out of the tree to put a card in', async () => {
		const card = await mount();
		const region = card.find('[role="status"]');
		const removed: Node[] = [];
		const watch = new MutationObserver((records) => {
			for (const record of records) removed.push(...Array.from(record.removedNodes));
		});
		watch.observe(card.shadow, { childList: true });
		card.host.setAttribute('form', 'frm_other');
		await settle();
		watch.disconnect();

		expect(removed).not.toContain(region);
		expect(card.find('[role="status"]')).toBe(region);
	});

	// and the first sentence of all, which is the one case where the region cannot have been in the
	// tree already: it is inserted and written in the same connect. a task between the two is what
	// makes the insertion and the sentence two mutations rather than one.
	it('writes its first sentence a task after the region reaches the tree', async () => {
		const tag = `${DONATE_FORM_TAG}-deferred-${(tags += 1)}`;
		defineDonateForm(
			{
				loadConfig: () => new Promise<FormConfig>(() => {}),
				checkout: (config) => ({
					input: { config, ports: PORTS },
					cadence: () => {},
					offerFund: () => {},
					offerVenmo: () => {},
					repeatingUnavailable: () => {},
					stop: () => {}
				}),
				challenge: () => ({ reset: () => {}, stop: () => {} })
			},
			tag
		);
		const host = document.createElement(tag);
		host.setAttribute('form', 'frm_a8x2k9');
		document.body.appendChild(host);
		const region = host.shadowRoot?.querySelector('[role="status"]') as HTMLElement;

		expect(region.textContent).toBe('');

		await settle();

		expect(region.textContent).toBe('Loading the donation form.');
	});
});

// every word this element says is English, whatever the page around it is written in: `locale`
// reaches `Intl` and nothing else, so it moves the digits and the date and never a sentence. dropped
// into a host that declares another language, an undeclared shadow tree is a card — refusal
// included — spoken with that language's phonetics.
describe('the language the card is spoken in', () => {
	it('declares it on the card', async () => {
		const card = await mount();

		expect(card.find('[part~="card"]').getAttribute('lang')).toBe('en');
	});

	it('declares it on the card the wait is spent on', async () => {
		const card = await mount({ loadConfig: () => new Promise(() => {}) });

		expect(card.find('[part~="card"]').getAttribute('lang')).toBe('en');
	});

	it('declares it on the card that cannot render', async () => {
		const card = await mount({ loadConfig: async () => ({ formId: 'frm_a8x2k9' }) });

		expect(card.find('[part~="card"]').getAttribute('lang')).toBe('en');
	});

	// the region is a sibling of the card rather than a child of it, so a declaration on the card
	// covers none of what the element actually says out loud.
	it('declares it on the region every announcement goes through', async () => {
		const card = await mount();

		expect(card.find('[role="status"]').getAttribute('lang')).toBe('en');
	});

	// the host element is in the page's own DOM and its attributes are the integrator's. a `lang`
	// written there is this element editing markup it does not own.
	it('declares nothing on the host element', async () => {
		const card = await mount();

		expect(card.host.hasAttribute('lang')).toBe(false);
	});
});

// the registry theme the card is drawn in. the registry declares its scales and roles on `:root` and
// on every `[data-theme]` element, and a shadow tree has no `:root`, so a card root without the
// attribute is a card on which every registry variable reads nothing.
describe('the registry theme', () => {
	it('is declared on the card', async () => {
		const card = await mount();

		expect(card.find('[part~="card"]').getAttribute('data-theme')).toBe(CARD_THEME);
	});

	it('is declared on the card the wait is spent on', async () => {
		const card = await mount({ loadConfig: () => new Promise(() => {}) });

		expect(card.find('[part~="card"]').getAttribute('data-theme')).toBe(CARD_THEME);
	});

	it('is declared on the card that cannot render', async () => {
		const card = await mount({ loadConfig: async () => ({ formId: 'frm_a8x2k9' }) });

		expect(card.find('[part~="card"]').getAttribute('data-theme')).toBe(CARD_THEME);
	});

	// the host element is the integrator's, and a `data-theme` on it would theme the host page's own
	// registry, if it runs one, from markup this element does not own.
	it('declares nothing on the host element', async () => {
		const card = await mount();

		expect(card.host.hasAttribute('data-theme')).toBe(false);
	});
});

describe('the style adoption', () => {
	/** the sheet the element puts into the document: the one it adopted that no shadow root holds. */
	const documentSheets = (card: { shadow: ShadowRoot }) =>
		document.adoptedStyleSheets.filter((sheet) => !card.shadow.adoptedStyleSheets.includes(sheet));

	it('puts a sheet of its own in the document beside the ones in the shadow root', async () => {
		// `@property` registrations are collected from the document tree only. without the sheet the
		// seed has no initial value.
		const card = await mount();

		expect(documentSheets(card)).toHaveLength(1);
		// the shared six, and the element's own brand scale after them (./styles/brand.ts)
		expect(card.shadow.adoptedStyleSheets).toHaveLength(7);
	});

	it('hands the document the seed registrations, and no face and no rule a host page could match', () => {
		const css = documentCss(tokenStyles);

		expect(css).toContain('@property --donate-primary');
		expect(css).toContain('@property --donate-corner');
		// the card loads no web font: neither the token sheet nor the document's carries a face
		expect(tokenStyles).not.toMatch(/@font-face/);
		// the token sheet's own selectors include the registry's `:root`, which would declare every
		// registry variable on a host page's root
		expect(tokenStyles).toMatch(/:root\b/);
		expect(css.replace(/@property\b[^{]*\{[^}]*\}/g, '').trim()).toBe('');
	});

	it('adopts one set of sheets however many elements a page holds', async () => {
		// the first element adopts the document's sheets, so the count is read once one has: alone, this
		// would measure that first adoption instead of whether a second set is added.
		await mount();
		const before = document.adoptedStyleSheets.length;
		await mount();
		await mount();

		expect(document.adoptedStyleSheets.length).toBe(before);
	});

	// the document adoption is done once per document and then never looked at again, and the array
	// belongs to the host page: a design system that assigns rather than appends takes the document
	// sheet off with it, and with it the seed registrations. that is a card that cannot tell a seed
	// from none, on a page nothing here can see.
	it('puts the document sheet back when the host page assigns the array out from under it', async () => {
		const card = await mount();
		const [sheet] = documentSheets(card);
		document.adoptedStyleSheets = [];
		card.host.setAttribute('form', 'frm_other');
		await settle();

		expect(sheet).toBeDefined();
		expect(document.adoptedStyleSheets).toContain(sheet);
	});

	// an element moved into another document keeps a shadow root holding six sheets constructed in
	// the document it came from, and a constructed sheet may only be adopted by the document it was
	// constructed in — so what it is holding is not adoptable and the card is styled by nothing.
	// there is no rebuild without this callback: `#mount` returns early on a shadow root that exists.
	it('rebuilds its sheets from the document it was adopted into', async () => {
		const card = await mount();
		const [before] = documentSheets(card);
		const frame = document.createElement('iframe');
		document.body.appendChild(frame);
		const other = frame.contentDocument as Document;
		other.body.appendChild(card.host);
		// happy-dom moves the node without running the reaction the html spec puts beside it, the way
		// it delivers no attribute reaction on an upgrade — so it is delivered by hand, on an element
		// whose `ownerDocument` is already the new one, which is what an engine does.
		(card.host as HTMLElement & { adoptedCallback(): void }).adoptedCallback();

		expect(card.shadow.adoptedStyleSheets).toHaveLength(7);
		expect(other.adoptedStyleSheets).toHaveLength(1);
		expect(other.adoptedStyleSheets[0]).not.toBe(before);
		expect(document.adoptedStyleSheets).not.toContain(card.shadow.adoptedStyleSheets[0]);
	});
});

describe('the part vocabulary as rendered', () => {
	it('emits no token that is not in the published vocabulary', async () => {
		// the assertion that keeps a permanent contract permanent: a seventeenth name shipped by
		// accident fails here rather than being discovered by a host whose rule stops working.
		const known = new Set<string>([...PART_NAMES, ...STATE_TOKENS, ...ROLE_TOKENS]);
		// a takeover rather than a numbered step: the takeovers are where a seventeenth name
		// is most tempting, because each of them has a heading, a message and two controls that
		// look like they want naming of their own.
		const card = await atSubmitted();
		const emitted = card
			.all('[part]')
			.flatMap((node) => (node.getAttribute('part') ?? '').split(' '));

		expect(emitted).toContain('heading');
		expect(emitted.filter((token) => token.length > 0 && !known.has(token))).toEqual([]);
	});

	it('carries exactly one name in every part list', async () => {
		// a part list is one name plus tokens. two names in one list would make `::part(a)` and
		// `::part(b)` reach the same surface, and the vocabulary stops being a map of surfaces.
		const names = new Set<string>(PART_NAMES);
		const card = await atSubmitted();
		const wrong = card.all('[part]').filter((node) => {
			const tokens = (node.getAttribute('part') ?? '').split(' ').filter((t) => t.length > 0);
			return tokens.filter((token) => names.has(token)).length !== 1;
		});

		expect(wrong).toEqual([]);
	});

	it('names no layout container and no message', async () => {
		const card = await mount();

		expect(card.find('.tiles').hasAttribute('part')).toBe(false);
		expect(card.find('#amount-problem').hasAttribute('part')).toBe(false);
		expect(card.find('#note-problem').hasAttribute('part')).toBe(false);
		expect(card.find('#email-problem').hasAttribute('part')).toBe(false);
		expect(card.find('#payment-problem').hasAttribute('part')).toBe(false);
		// and how far through the donor is, for the same reason: painted out, the form has no stated
		// end and no way back. counted before they are asked about: `some` and `every` over nothing both answer the way
		// this test wants, so a renamed class would leave it green over an empty selection.
		expect(card.all('.step-count')).toHaveLength(3);
		expect(card.all('.step-dots')).toHaveLength(4);
		expect(card.all('.step-dot')).toHaveLength(12);
		expect(card.all('.step-mark')).toHaveLength(12);
		expect(card.all('.step-count').some((node) => node.hasAttribute('part'))).toBe(false);
		expect(card.all('.step-dots').some((node) => node.hasAttribute('part'))).toBe(false);
		expect(card.all('.step-dot').some((node) => node.hasAttribute('part'))).toBe(false);
		expect(card.all('.step-mark').some((node) => node.hasAttribute('part'))).toBe(false);
		// the words are on the card for a screen reader, out of the tree rather than out of the
		// document: they are what the heading is described by, and what the marks are named for is
		// where each of them goes.
		expect(card.all('.step-count').every((node) => node.hasAttribute('hidden'))).toBe(true);
		expect(card.all('.step-count').map((node) => node.textContent)).toEqual([
			'Step 1 of 3',
			'Step 2 of 3',
			'Step 3 of 3'
		]);
		// the takeover's own surfaces: a host who could restyle the block naming a deadline could
		// restyle it into something a donor does not read.
		expect(card.find('.takeover').hasAttribute('part')).toBe(false);
		expect(card.find('.attention').hasAttribute('part')).toBe(false);
		expect(card.find('.mandate').hasAttribute('part')).toBe(false);
		expect(card.find('.receipt-slot').hasAttribute('part')).toBe(false);
	});

	it('sets no disabled attribute on any control, in any state', async () => {
		// double-submit is prevented by the flow's shape, never by an attribute — any second entry
		// point walks straight past one. ./connect.spec.ts asserts no getter emits the prop; this is
		// the other half, that nothing here invents it.
		//
		// the payer is completed first because `SUBMIT` is guarded by `payerIsComplete`: pressed on
		// an incomplete one the machine correctly stays put, and a busy state that was never entered
		// would prove nothing about what a busy state renders.
		const card = await atReview({ ports: { quote: () => new Promise(() => {}) } });
		card.find('[part~="submit"]').click();

		expect(card.all('[disabled]')).toEqual([]);
		expect(card.find('.step-give [part~="submit"]').getAttribute('part')).toContain('busy');
	});
});

describe('the amount step', () => {
	it('offers one tile per amount the deployment suggests, then the other tile, then the free entry', async () => {
		const card = await mount();

		expect(card.all('[part~="amount-option"]')).toHaveLength(5);
		expect(card.all('[part~="amount-option"]')[4]?.textContent).toBe('Other');
		expect(card.all('.tiles:not([hidden]) > [part~="amount-input"]')).toHaveLength(1);
		// the entry is the other tile's to show: closed until that tile is chosen.
		expect(card.find('[part~="amount-input"]').hidden).toBe(true);
	});

	it('draws the page’s words under the figure of the tile they name, and none on the rest', async () => {
		const card = await mount({
			config: { ...CONFIG, amountLabels: { '2500': 'Feeds a family', '25000': 'Digs a well' } }
		});
		const tiles = card.all('[part~="amount-option"]');

		expect(tiles.map((tile) => tile.querySelector('.amount-label')?.textContent ?? null)).toEqual([
			'Feeds a family',
			null,
			'Digs a well',
			null,
			null
		]);
		// the figure keeps its own node, so the caption is read after it inside the one label.
		expect(tiles[0]?.textContent).toBe('$25Feeds a family');
	});

	// the other tile is a radio in the presets' own group, so it is one press or one arrow away
	// from them, and what it chooses is the box under it: the box opens and the preset that was lit
	// goes out — the figure it wrote is cleared with it, because a figure left standing in a box the
	// donor was told to type into is a gift the next press would charge. whether the caret follows
	// turns on a pointer having pressed the tile, which is ./element.browser.spec.ts's question.
	it('opens the free entry on the other tile, emptied, with the preset put out', async () => {
		const card = await mount();
		press(card.all('[part~="amount-option"] input')[1] as HTMLElement);
		expect((card.find('#amount-entry') as HTMLInputElement).value).toBe('100');

		press(card.all('[part~="amount-option"] input')[4] as HTMLElement);

		expect(card.find('[part~="amount-input"]').hidden).toBe(false);
		expect((card.find('#amount-entry') as HTMLInputElement).value).toBe('');
		// the tile stays on the tray while the box is open, chosen, so no preset reads as chosen over
		// the box and a preset press is what closes it.
		expect(card.all('[part~="amount-option"]')[4]?.hidden).toBe(false);
		expect(card.all('[part~="amount-option"]')[4]?.getAttribute('part')).toBe(
			'amount-option selected'
		);
		expect(card.all('[part~="amount-option"]')[1]?.getAttribute('part')).toBe('amount-option');
	});

	// the card opens one press from a gift: the lowest suggestion is chosen for the donor
	// (`settledDraft` in ./checkout.machine.ts), and the box under it stays shut.
	it('opens with the lowest preset chosen and the free entry shut', async () => {
		const card = await mount();

		expect(card.all('[part~="amount-option"]')[0]?.getAttribute('part')).toBe(
			'amount-option selected'
		);
		expect(card.find('[part~="amount-input"]').hidden).toBe(true);
	});

	// one suggestion is no choice, so no tile is drawn for it: the box stands alone, on no tray,
	// already holding the figure the flow was seeded with.
	it('draws no tile for a single suggestion and writes it into the free entry', async () => {
		const card = await mount({
			loadConfig: async () => ({
				...CONFIG,
				currencies: [{ ...CONFIG.currencies[0], suggestedAmountsMinor: [2500] }]
			})
		});

		expect(card.all('[part~="amount-option"]')).toHaveLength(0);
		expect(card.find('.tiles').classList.contains('bare')).toBe(true);
		expect(card.find('[part~="amount-input"]').hidden).toBe(false);
		expect((card.find('#amount-entry') as HTMLInputElement).value).toBe('25');
		expect(card.find('[part~="amount-input"]').getAttribute('part')).toBe('amount-input selected');
	});

	it('closes the free entry again on a preset', async () => {
		const card = await mount();
		press(card.all('[part~="amount-option"] input')[4] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[1] as HTMLElement);

		expect(card.find('[part~="amount-input"]').hidden).toBe(true);
		expect(card.all('[part~="amount-option"]')[4]?.getAttribute('part')).toBe('amount-option');
		expect(card.all('[part~="amount-option"]')[1]?.getAttribute('part')).toBe(
			'amount-option selected'
		);
	});

	// a form suggesting no amounts has nothing to be other than: the box is the whole block, open
	// from the first paint, and no tile stands over it.
	it('shows the free entry alone, and no other tile, where no amount is suggested', async () => {
		const card = await mount({
			loadConfig: async () => ({
				...CONFIG,
				currencies: [{ ...CONFIG.currencies[0], suggestedAmountsMinor: [] }]
			})
		});

		expect(card.all('[part~="amount-option"]')).toHaveLength(0);
		expect(card.find('[part~="amount-input"]').hidden).toBe(false);
	});

	it('offers the frequencies the form lists, in the contract’s own order', async () => {
		const card = await mount();

		expect(card.all('[part~="frequency-option"]').map((node) => node.textContent)).toEqual([
			'One-time',
			'Monthly',
			'Yearly'
		]);
	});

	// a tile is an offer and a receipt row is a statement (`formatOffer` in ./money.ts). the pair is
	// asserted from one screen rather than from two, because what makes the split visible is the same
	// amount reading two ways: `$25` where it is offered and `$25.00` where it is charged.
	it('offers a whole amount without its zero fraction and charges it with one', async () => {
		const card = await mount();

		expect(card.all('[part~="amount-option"]').map((node) => node.textContent)).toEqual([
			'$25',
			'$100',
			'$250',
			'$1,000',
			'Other'
		]);

		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		card.find('[part~="action"]:not([part~="submit"])').click();

		expect(card.text('.row .figure')).toBe('$25.00');
	});

	// the two currency marks, and which end each stands at. the code was in front of the figure and
	// competing with the placeholder for the same corner of an empty box; the symbol leads now and
	// the code trails, so what a donor reads before typing is one mark and one label.
	it('sets the currency symbol before the figure and the code after it', async () => {
		const card = await mount();
		const tile = card.find('[part~="amount-input"]');
		const marks = Array.from(tile.children).map((node) => node.textContent);

		expect(card.text('.adorn-lead')).toBe('$');
		expect(card.text('.adorn-trail')).toBe('USD');
		// and in that order in the tree, which is what puts each on the side it names.
		expect(marks).toEqual(['$', '', 'USD']);
	});

	it('draws no leading mark for a currency the locale writes no symbol for', async () => {
		// `CHF` is its own symbol in `en-US`, so a card drawing both marks would say the currency
		// twice — once at each end of the same box.
		const card = await mount({
			config: { ...CONFIG, currencies: [{ ...CONFIG.currencies[0], code: 'CHF' }] }
		});

		expect(card.all('.adorn-lead')).toEqual([]);
		expect(card.text('.adorn-trail')).toBe('CHF');
	});

	it('reports a chosen tile with the selected token rather than with a name of its own', async () => {
		const card = await mount();
		press(card.all('[part~="amount-option"] input')[1] as HTMLElement);

		expect(card.all('[part~="amount-option"]')[1]?.getAttribute('part')).toBe(
			'amount-option selected'
		);
		expect(card.all('[part~="amount-option"]')[0]?.getAttribute('part')).toBe('amount-option');
	});

	it('sends what a donor typed into the free entry through the flow', async () => {
		const card = await mount();
		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		type(card.find('#amount-entry'), '30');
		card.find('[part~="action"]:not([part~="submit"])').click();

		expect(card.text('.row .figure')).toBe('$30.00');
	});

	it('reads the free entry as chosen only while no preset is', async () => {
		const card = await mount();
		type(card.find('#amount-entry'), '30');

		expect(card.find('[part~="amount-input"]').getAttribute('part')).toBe('amount-input selected');

		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);

		expect(card.find('[part~="amount-input"]').getAttribute('part')).toBe('amount-input');
	});

	// the tiles and the box are two views of one number, which is what the model has always said:
	// `AmountDraft` carries one `amountMinor` and no record of which control set it. so a preset
	// press writes its figure into the box, and the box is the amount rather than an alternative to
	// it.
	it('puts the pressed preset’s own figure in the box', async () => {
		const card = await mount();
		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		type(card.find('#amount-entry'), '60');
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);

		// the figure alone: the currency is drawn by the marks at either end of the box, and a
		// second one inside it would state the currency twice.
		expect((card.find('#amount-entry') as HTMLInputElement).value).toBe('25');

		proceed(card);

		expect(card.text('.row .figure')).toBe('$25.00');
	});

	// and what the box then holds reads back as the same amount, which is what makes the two views
	// one: a figure written by a press is indistinguishable from one a donor typed.
	it('writes a figure the box itself would read back', async () => {
		const card = await mount();
		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[3] as HTMLElement);
		const written = (card.find('#amount-entry') as HTMLInputElement).value;
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		type(card.find('#amount-entry'), written);
		proceed(card);

		expect(card.text('.row .figure')).toBe('$1,000.00');
	});

	// the other direction, which the projection drives and the view overrules: the flow marks the
	// preset a typed figure equals, and drawing that would close the box under a donor mid-word
	// (`otherChosen` in ./views.ts). so the other tile holds, the preset stays out, and the box
	// keeps what was typed exactly as it was typed — the amount is the flow's one number either way.
	it('keeps the box open and the preset out when what was typed equals a preset', async () => {
		const card = await mount();
		press(card.all('[part~="amount-option"] input')[4] as HTMLElement);
		type(card.find('#amount-entry'), '25');

		expect(card.all('[part~="amount-option"]')[0]?.getAttribute('part')).toBe('amount-option');
		expect(card.all('[part~="amount-option"]')[4]?.getAttribute('part')).toBe(
			'amount-option selected'
		);
		expect(card.find('[part~="amount-input"]').hidden).toBe(false);
		expect((card.find('#amount-entry') as HTMLInputElement).value).toBe('25');

		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		card.find('[part~="action"]:not([part~="submit"])').click();

		expect(card.text('.row .figure')).toBe('$25.00');
	});

	// the box is the amount and the tiles are shortcuts into it, so it is no longer the alternative
	// its old placeholder called it.
	it('names the box for the amount rather than for what it is not', async () => {
		const card = await mount();

		expect((card.find('#amount-entry') as HTMLInputElement).placeholder).toBe('Amount');
		expect(card.text("label[for='amount-entry']")).toBe('Amount');
	});

	it('takes the amount back when the donor empties the free entry', async () => {
		// a box the donor has emptied is a gift they have withdrawn. leaving the last figure live
		// behind it is a donor looking at an empty box while the flow still holds the amount the
		// next press would charge.
		const card = await mount();
		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		type(card.find('#amount-entry'), '60');
		type(card.find('#amount-entry'), '');
		proceed(card);

		expect(card.all('.step').map((step) => step.hidden)).toEqual([false, true, true, true]);
		expect(card.find('#amount-problem').hidden).toBe(false);
	});

	it('answers a withdrawal on the step the amount is decided on and on no other', async () => {
		// past Continue there is a gift the flow has committed and a quote may be minted against,
		// so an event reaching the free entry from behind that step changes nothing: the machine
		// drops what the state it is in does not handle.
		const card = await atDetailsStep();
		type(card.find('#amount-entry'), '');
		dot(card, 1).click();

		expect(card.all('[part~="amount-option"]')[0]?.getAttribute('part')).toBe(
			'amount-option selected'
		);

		proceed(card);

		expect(card.all('.step').map((step) => step.hidden)).toEqual([true, false, true, true]);
	});

	// and an empty box is not the same event as a box holding letters. one is a decision being
	// taken back, the other is a value nothing can read — including the halves of a figure a donor
	// is part way through typing — and the figure they last gave stands until they give another.
	it('keeps the last figure while the box holds something it cannot read', async () => {
		const card = await mount();
		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		type(card.find('#amount-entry'), '60');
		type(card.find('#amount-entry'), 'abc');
		proceed(card);

		expect(card.text('.row .figure')).toBe('$60.00');
	});

	// a control offering one option is not a choice, so a form that offers one cadence draws none at
	// all — not a disabled track, not a one-option track. the difference is what a donor is asked:
	// with one cadence there is nothing to decide and nothing to say about it.
	describe('a form that offers one cadence', () => {
		const oneCadence = { ...CONFIG, frequencies: ['monthly'] as const };

		it('draws no frequency control at all', async () => {
			const card = await mount({ config: oneCadence });

			expect(card.all('[part~="frequency-option"]')).toEqual([]);
			expect(card.all('.segment')).toEqual([]);
		});

		// settled rather than asked for. the value the flow carries forward is the same shape it is on
		// every other form, so nothing past this step can tell that no control was drawn.
		it('carries the one cadence into the gift without asking for it', async () => {
			const card = await mount({ config: oneCadence });
			press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
			proceed(card);

			expect(card.all('.step').map((step) => step.hidden)).toEqual([true, false, true, true]);
			expect(card.text('.row .row-label')).toBe('Monthly gift');
		});

		// and the press is refused for the amount alone, which is the only decision left on the step.
		it('refuses a press for the amount alone', async () => {
			const card = await mount({ config: oneCadence });
			withdraw(card);
			card.find('[part~="action"]:not([part~="submit"])').click();

			expect(card.all('#frequency-problem')).toEqual([]);
			expect(card.find('#amount-problem').hidden).toBe(false);
		});
	});

	// the chip on the frequency track is placed from the options' own used boxes, so anything that
	// rewraps them has to put it back. the window changing size is the one such thing this element
	// can hear, and the listener it hears it on holds a closure over the track — so it has to go
	// when the element does. a leaked one is a rewrap computed against a card that has left the
	// page, on a page this component does not own.
	// asserted off the pair of calls rather than off anything the card draws, because a leak is a
	// fact about the listener and not about a rendered box: what the handler would compute on a
	// detached card is the same as what it computes on a live one, so no reading of the tree can
	// tell whether it ran. where the chip actually lands on a rewrap is
	// "puts the chip back where the options went when the window changes size" in
	// ./styles/parts.browser.spec.ts, which needs an engine that lays out.
	it('stops listening for a rewrap when the element leaves the page', async () => {
		const added = vi.spyOn(window, 'addEventListener');
		const removed = vi.spyOn(window, 'removeEventListener');
		const resize = (spy: typeof added): unknown[] =>
			spy.mock.calls.filter(([type]) => type === 'resize').map(([, handler]) => handler);

		const card = await mount();
		// this card's own handler, held by reference: a teardown deferred from an earlier case in
		// this file lands inside the wait above, so the removals are not empty to begin with.
		const [mine] = resize(added);
		expect(resize(added)).toHaveLength(1);
		expect(resize(removed)).not.toContain(mine);

		card.host.remove();
		await settle();

		expect(resize(removed)).toContain(mine);
	});

	it('opens with a cadence chosen, so no press is ever refused for one', async () => {
		// the card used to open on an empty track and refuse every press until a donor answered a
		// question with an obvious answer. one-time is that answer, and the whole refusal goes with
		// it: there is no message under the group, no role carrying a state it can no longer be in,
		// and no `invalid` token on an option.
		const card = await mount();
		const chosen = card.all('[part~="frequency-option"] input') as HTMLInputElement[];

		expect(chosen.map((option) => option.checked)).toEqual([true, false, false]);

		card.find('[part~="action"]:not([part~="submit"])').click();

		expect(card.all('#frequency-problem')).toEqual([]);
		expect(card.all('[part~="frequency-option"]')[0]?.getAttribute('part')).not.toContain(
			'invalid'
		);
		expect(card.find('.segment').closest('fieldset')?.hasAttribute('aria-invalid')).toBe(false);
	});

	it('names the amount it is missing rather than doing nothing when pressed', async () => {
		// the flow drops a press it has no decision for, and a button that silently does nothing is
		// how a donor concludes the form is broken.
		const card = await mount();
		withdraw(card);
		card.find('[part~="action"]:not([part~="submit"])').click();

		expect(card.find('#amount-problem').hidden).toBe(false);
	});

	it('marks the free entry invalid to a screen reader, not only to a stylesheet', async () => {
		// `aria-invalid` is not a global attribute: the `group` a `<fieldset>` maps to does not
		// support it, so it is written only where a role takes it. the amount fieldset holds a text
		// box beside its radios, is therefore no radiogroup, and carries the sentence instead — the
		// box beside them carries the state.
		const card = await mount();
		withdraw(card);
		card.find('[part~="action"]:not([part~="submit"])').click();
		const amounts = card.find('#amount-problem').parentElement;

		expect(card.find('#amount-entry').getAttribute('aria-invalid')).toBe('true');
		expect(amounts?.hasAttribute('role')).toBe(false);
		expect(amounts?.hasAttribute('aria-invalid')).toBe(false);
		expect(amounts?.getAttribute('aria-describedby')).toBe('amount-problem');
	});

	it('names the bounds the org published on the amount it asks for', async () => {
		const card = await mount();
		withdraw(card);
		card.find('[part~="action"]:not([part~="submit"])').click();

		expect(card.find('#amount-problem').hidden).toBe(false);
		expect(card.find('#amount-problem').textContent).toBe('Enter an amount between $5 and $50,000');
	});

	it('ties the message to the control with aria-describedby, never to a tooltip', async () => {
		const card = await mount();
		withdraw(card);
		card.find('[part~="action"]:not([part~="submit"])').click();
		const group = card.find('#amount-problem').parentElement;

		expect(group?.getAttribute('aria-describedby')).toBe('amount-problem');
		expect(card.all('[part~="amount-option"]')[0]?.getAttribute('part')).toContain('invalid');
		expect(card.all('[title]')).toEqual([]);
	});

	// and the caret lands in the box the tiles gave way to, which is the only place a missing amount
	// ever sends it: the other tile is what `withdraw` above presses, and the entry is open in the
	// tiles' place from that press onward.
	it('lands the caret on the free entry when the other tile is holding', async () => {
		const card = await mount();
		withdraw(card);
		card.find('[part~="action"]:not([part~="submit"])').click();

		expect(card.shadow.activeElement).toBe(card.find('#amount-entry'));
	});

	// `hidden` is no protection here. a description is read off the id it points at whether the node
	// is on screen or not, so a box wired to the refusal from the first paint announces the amount a
	// donor has not typed yet as already wrong.
	it('describes the free entry by nothing until a press has been refused', async () => {
		const card = await mount();

		expect(card.find('#amount-entry').hasAttribute('aria-describedby')).toBe(false);
	});

	// and once a press is refused for the amount, the box carrying `aria-invalid` is described by the
	// sentence saying why — an invalid state with no description is a box a reader is told is wrong
	// and never told how (WCAG 3.3.1).
	it('describes the free entry by the amount sentence while a missing amount is marked', async () => {
		const card = await mount();
		withdraw(card);
		card.find('[part~="action"]:not([part~="submit"])').click();
		const entry = card.find('#amount-entry');
		const described = entry.getAttribute('aria-describedby') ?? '';

		expect(entry.getAttribute('aria-invalid')).toBe('true');
		expect(described).toBe('amount-problem');
		expect(card.find(`#${described}`).hidden).toBe(false);
		expect(card.text(`#${described}`)).toBe('Enter an amount between $5 and $50,000');

		type(entry, '40');

		expect(entry.hasAttribute('aria-describedby')).toBe(false);
	});

	// and it is marked by nothing either. the state is written on the press that was refused for the
	// amount and on no other patch, so a donor heading for a preset tile never meets a box reporting
	// itself invalid while it sits empty and untouched.
	it('marks the free entry invalid only once a press has been refused for it', async () => {
		const card = await mount();

		expect(card.find('#amount-entry').hasAttribute('aria-invalid')).toBe(false);

		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);

		expect(card.find('#amount-entry').hasAttribute('aria-invalid')).toBe(false);
	});

	// and once a press is refused for the amount, the fieldset and the box carrying `aria-invalid`
	// point at the sentence and nothing else does: a preset tile holds no invalid state of its own,
	// and the sentence is said out loud besides (the region test below).
	it('points the group and the free entry at the amount sentence when a press is refused', async () => {
		const card = await mount();
		withdraw(card);
		card.find('[part~="action"]:not([part~="submit"])').click();
		const described = card.all('[aria-describedby~="amount-problem"]');

		expect(described.map((node) => node.tagName)).toEqual(['FIELDSET', 'INPUT']);
		expect(described[1]?.id).toBe('amount-entry');
	});

	it('clears the message once the decision it asked for is made', async () => {
		const card = await mount();
		card.find('[part~="action"]:not([part~="submit"])').click();
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);

		expect(card.find('#amount-problem').hidden).toBe(true);
	});

	// the same rule the details step and the review step keep about a press they were refused on:
	// asking is a thing a press does, and returning to a step is not a press. without it a donor who
	// was refused once carries the mark for the life of the card — they correct it, walk forward,
	// come back and empty the box, and the step reports a refusal for a press nobody made.
	it('forgets a refused press the donor walked away from', async () => {
		const card = await mount();
		withdraw(card);
		card.find('[part~="action"]:not([part~="submit"])').click();

		expect(card.find('#amount-problem').hidden).toBe(false);

		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		proceed(card);
		dot(card, 1).click();
		type(card.find('#amount-entry'), '40');
		type(card.find('#amount-entry'), '');

		expect(card.find('.step:not([hidden])')).toBe(card.all('.step')[0]);
		expect(card.find('#amount-problem').hidden).toBe(true);
		expect(card.find('#amount-entry').hasAttribute('aria-invalid')).toBe(false);
		expect(card.text('[role="status"]')).toBe('');
	});

	// the sentence hangs off a `<fieldset>`, and the caret the refused press moves goes to a radio
	// inside one — a group's description is not reliably announced from a descendant, and a refusal
	// nobody hears is the same button silently doing nothing. so the region carries it, for the
	// same reason the failure screen's does: one channel that does not depend on how a given screen
	// reader treats a group.
	it('says the decisions a refused press was missing out loud', async () => {
		const card = await mount();
		withdraw(card);
		card.find('[part~="action"]:not([part~="submit"])').click();
		// the wait a press-driven sentence takes: it is said again on every press, and saying
		// something twice is a clear and a write a task apart (`#announce` in ./element.ts).
		await settle();

		expect(card.text('[role="status"]')).toBe('Enter an amount between $5 and $50,000');
	});

	// the bounds on the card stand under the box they are about; the region's sentence has no box to
	// stand under, so it carries the label the entry draws as its subject.
	it('says an amount outside the bounds under the name of the box it is in', async () => {
		const card = await mount();
		withdraw(card);
		type(card.find('#amount-entry'), '60000');
		card.find('[part~="action"]:not([part~="submit"])').click();
		await settle();

		expect(card.text('[role="status"]')).toBe('Enter an amount between $5 and $50,000');
		expect(card.text('#amount-problem')).toBe('Enter an amount between $5 and $50,000');
	});

	// a fund grants whole dollars, so its window would open on less than the donor typed.
	it('asks a donor giving from a fund for whole dollars, on the box and out loud', async () => {
		const card = await mount({ config: EVERY_RAIL });
		await pickRail(card, 'daf');
		withdraw(card);
		type(card.find('#amount-entry'), '25.50');
		proceed(card);
		await settle();
		const entry = card.find('#amount-entry');

		expect(card.find('.step:not([hidden])')).toBe(card.all('.step')[0]);
		expect(shows(card, '#amount-problem')).toBe('Enter whole dollars for a donor-advised fund');
		expect(card.text('[role="status"]')).toBe('Enter whole dollars for a donor-advised fund');
		expect(entry.getAttribute('aria-invalid')).toBe('true');
		expect(entry.getAttribute('aria-describedby')).toBe('amount-problem');
		expect(card.shadow.activeElement).toBe(entry);

		type(entry, '26');

		expect(card.find('#amount-problem').hidden).toBe(true);
		expect(entry.hasAttribute('aria-invalid')).toBe(false);
	});

	it('puts the caret on the suggested amount a fund refuses for its cents', async () => {
		const card = await mount({
			config: {
				...EVERY_RAIL,
				currencies: [{ ...CONFIG.currencies[0], suggestedAmountsMinor: [2550, 5000] }]
			}
		});
		await pickRail(card, 'daf');
		proceed(card);
		const chosen = card.all('[part~="amount-option"] input')[0];

		expect(card.shadow.activeElement).toBe(chosen);
		expect(chosen?.getAttribute('aria-describedby')).toBe('amount-problem');
	});

	// the second press is the whole of this one, and it is the same defect the review step's refusal
	// was given `repeated` for: a `role="status"` node handed the sentence it is already holding is
	// not a change, and nothing announces it. so the region is emptied and written again a task
	// later, which is the shortest gap assistive technology reads as two sentences rather than one.
	it('says the refusal again on a second press that moved nothing', async () => {
		const card = await mount();
		withdraw(card);
		card.find('[part~="action"]:not([part~="submit"])').click();
		await settle();
		const said = card.text('[role="status"]');

		expect(said).not.toBe('');

		card.find('[part~="action"]:not([part~="submit"])').click();

		expect(card.text('[role="status"]')).toBe('');

		await settle();

		expect(card.text('[role="status"]')).toBe(said);
	});

	// the caret is already on the first missing decision, which is where the refused press put it.
	// a second press that moved it — off and back, or anywhere else — would take a donor mid-read
	// off what they were reading, so the press says its words again rather than moving anything.
	it('leaves the caret where the first refusal put it', async () => {
		const card = await mount();
		card.find('[part~="action"]:not([part~="submit"])').click();
		const landed = card.shadow.activeElement as HTMLElement;
		let refocused = 0;
		landed.addEventListener('focus', () => (refocused += 1));

		card.find('[part~="action"]:not([part~="submit"])').click();

		expect(card.shadow.activeElement).toBe(landed);
		expect(refocused).toBe(0);
	});

	it('drops a sentence from what it says as soon as that decision is made', async () => {
		const card = await mount();
		card.find('[part~="action"]:not([part~="submit"])').click();
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);

		expect(card.text('[role="status"]')).toBe('');
	});

	it('says nothing at all once every decision the press asked for is made', async () => {
		const card = await mount();
		card.find('[part~="action"]:not([part~="submit"])').click();
		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);

		expect(card.text('[role="status"]')).toBe('');
	});

	// the note is the one decision on this step whose sentence is on the control itself rather than
	// on a group, and the refused press puts the caret on that control — so it is announced by
	// arriving there, and a copy on the region would be the same refusal twice.
	it('leaves the note’s own sentence to the field the caret lands on', async () => {
		const card = await mount();
		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		press(card.all('.check-row [part~="checkbox"]')[0] as HTMLElement);
		card.find('[part~="action"]:not([part~="submit"])').click();

		expect(card.find('#note-problem').hidden).toBe(false);
		expect(card.shadow.activeElement).toBe(card.find('#note'));
		expect(card.text('[role="status"]')).toBe('');
	});

	it('reveals the note only when the donor asks for it', async () => {
		const card = await mount();
		const disclosure = card.all('.check-row [part~="checkbox"]')[0] as HTMLElement;

		expect(card.find('.note .disclosure-body').hidden).toBe(true);

		press(disclosure);

		expect(card.find('.note .disclosure-body').hidden).toBe(false);
	});

	// the tick and the field it reveals are one item on the step rather than two, so the step's own
	// rhythm falls above the pair instead of between them — a revealed field a whole step away from
	// the tick that revealed it reads as a second thing rather than as the disclosure opening.
	// "opens the field closer to its tick than the step keeps its own groups" in
	// ./styles/layout.browser.spec.ts is the gap itself, which a lightweight DOM cannot see.
	it('keeps the note under the tick that opens it', async () => {
		const card = await mount();
		const note = card.find('.step:not([hidden]) .note');

		expect(note.parentElement?.className).toBe('step');
		expect(Array.from(note.children).map((child) => child.className)).toEqual([
			'check-row',
			'disclosure-body'
		]);
	});

	it('carries the note through to the flow', async () => {
		const card = await mount();
		press(card.all('.check-row [part~="checkbox"]')[0] as HTMLElement);
		type(card.find('#note'), 'for the gala');
		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		card.find('[part~="action"]:not([part~="submit"])').click();

		expect((card.find('#note') as HTMLTextAreaElement).value).toBe('for the gala');
	});
});

describe('the goal on the first step', () => {
	const raising = (goalMinor: number, raisedMinor: number) =>
		mount({ config: { ...CONFIG, goal: { goalMinor, raisedMinor } } });

	it('says what has been raised toward it, and how far that is', async () => {
		const card = await raising(1_000_000, 425_000);
		expect(card.text('.goal-figures')).toBe('$4,250 raised of $10,000 goal');
		const bar = card.find('.goal [role="progressbar"]');
		expect(bar.getAttribute('aria-valuenow')).toBe('42');
		expect(bar.getAttribute('aria-valuetext')).toBe('42% of the goal');
		expect(card.find('.goal .ds-progress-fill').style.inlineSize).toBe('42%');
	});

	it('says the whole figure once the goal is passed, on a full bar', async () => {
		const card = await raising(1_000_000, 1_550_000);
		expect(card.text('.goal-figures')).toBe('$15,500 raised of $10,000 goal');
		const bar = card.find('.goal [role="progressbar"]');
		expect(bar.getAttribute('aria-valuenow')).toBe('100');
		expect(bar.getAttribute('aria-valuetext')).toBe('155% of the goal');
		expect(card.find('.goal .ds-progress-fill').style.inlineSize).toBe('100%');
	});

	it('is absent from a form with none', async () => {
		expect((await mount()).all('.goal')).toEqual([]);
	});
});

// the note is optional until the donor says otherwise, and ticking the box is them saying it. the
// tick is a value the flow holds — `note: ''` against an absent one — so which control is marked
// here is `state.missing`'s answer like every other refusal on this step, and never the checkbox's
// own `checked`.
describe('the note the donor asked to write', () => {
	/** the disclosure, which is the first of the card's two checkboxes. */
	function disclosure(card: Mounted): HTMLElement {
		return card.all('.check-row [part~="checkbox"]')[0] as HTMLElement;
	}

	/** the donor with a gift decided and the note opened, which is the whole of the refusal. */
	async function withNoteOpened(): Promise<Mounted> {
		const card = await mount();
		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		press(disclosure(card));
		return card;
	}

	/** presses Continue, whichever step the card is on. */
	function proceed(card: Mounted): void {
		card.find('.step:not([hidden]) [part~="action"]:not([part~="submit"])').click();
	}

	it('says nothing about an empty note until a press has asked', async () => {
		const card = await withNoteOpened();

		expect(card.find('#note-problem').hidden).toBe(true);
		expect(card.find('#note').hasAttribute('aria-invalid')).toBe(false);
		expect(card.find('#note').getAttribute('part')).toBe('field');
	});

	it('refuses the press and marks the note the donor left blank', async () => {
		// the defect this pins: the press proceeds silently, carrying a note the donor asked to
		// write and never wrote.
		const card = await withNoteOpened();
		proceed(card);

		expect(card.all('.step')[0]?.hidden).toBe(false);
		expect(card.find('#note-problem').hidden).toBe(false);
		expect(card.text('#note-problem')).toBe('Enter a note');
		expect(card.find('#note').getAttribute('part')).toBe('field invalid');
		expect(card.find('#note').getAttribute('aria-invalid')).toBe('true');
		expect(card.find('#note').getAttribute('aria-describedby')).toBe('note-problem');
		expect(card.shadow.activeElement).toBe(card.find('#note'));
	});

	it('counts a note of only whitespace as one nobody wrote', async () => {
		// the note is trimmed on the way to the endpoint, so a space is a press refused with the
		// field reading full — which is the silence this message exists to end.
		const card = await withNoteOpened();
		type(card.find('#note'), '   ');
		proceed(card);

		expect(card.all('.step')[0]?.hidden).toBe(false);
		expect(card.find('#note-problem').hidden).toBe(false);
	});

	it('carries a written note forward, exactly as the press always did', async () => {
		const card = await withNoteOpened();
		type(card.find('#note'), 'for the gala');
		proceed(card);

		expect(card.all('.step')[1]?.hidden).toBe(false);
	});

	it('leaves the note optional for a donor who never asked for one', async () => {
		// the word on the label is still true: an untouched note is a gift that proceeds, and the
		// tick is the only thing that makes it required.
		const card = await mount();
		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		proceed(card);

		expect(card.all('.step')[1]?.hidden).toBe(false);
	});

	it('names the note beside every other decision the press was refused for', async () => {
		// the amount step reports every decision it is missing at once, and the note is one of
		// them rather than a second press's worth of refusal.
		const card = await mount();
		withdraw(card);
		press(disclosure(card));
		proceed(card);

		expect(card.find('#amount-problem').hidden).toBe(false);
		expect(card.find('#note-problem').hidden).toBe(false);
		// and the caret lands on the first of them rather than on the last one marked. the box and
		// not a tile, because `withdraw` above leaves the other tile holding.
		expect(card.shadow.activeElement).toBe(card.find('#amount-entry'));
	});

	it('takes the mark off as the donor types, without waiting for a blur', async () => {
		// live from the refused press onward. a mark that waited for the field to be left is a
		// donor typing under a red edge that has nothing left to say.
		const card = await withNoteOpened();
		proceed(card);
		type(card.find('#note'), 'f');

		expect(card.find('#note-problem').hidden).toBe(true);
		expect(card.find('#note').getAttribute('part')).toBe('field');
		expect(card.find('#note').hasAttribute('aria-invalid')).toBe(false);
		expect(card.find('#note').hasAttribute('aria-describedby')).toBe(false);
	});

	it('clears the refusal when the donor unticks the box instead', async () => {
		// the other way out of it, and the one the message names: a donor who changes their mind
		// about writing anything is a donor with nothing left to fix.
		const card = await withNoteOpened();
		proceed(card);
		press(disclosure(card));

		expect(card.find('.note .disclosure-body').hidden).toBe(true);
		expect(card.find('#note-problem').hidden).toBe(true);
		expect(card.find('#note').getAttribute('part')).toBe('field');

		proceed(card);

		expect(card.all('.step')[1]?.hidden).toBe(false);
	});

	it('discards what was typed when the note is closed again', async () => {
		const card = await withNoteOpened();
		type(card.find('#note'), 'for the gala');
		press(disclosure(card));
		press(disclosure(card));

		expect((card.find('#note') as HTMLTextAreaElement).value).toBe('');
	});
});

// the note shown on the organisation's page, which is a second consent under the first: ticking
// "Add a note" writes to the nonprofit, and only these ticks put the words in front of other donors.
describe('the note the donor asks to show', () => {
	function noteTick(card: Mounted): HTMLElement {
		return card.all('.check-row [part~="checkbox"]')[0] as HTMLElement;
	}

	function opened(card: Mounted): Mounted {
		press(noteTick(card));
		return card;
	}

	it('draws neither row while the note is shut', async () => {
		const card = await mount();

		expect(card.all('#note-public')).toHaveLength(0);
		expect(card.all('#note-anonymous')).toHaveLength(0);
	});

	it('opens the note with one unticked row naming the organisation', async () => {
		const card = opened(await mount());
		const row = card.find('#note-public').closest('.check-row') as HTMLElement;

		expect((card.find('#note-public') as HTMLInputElement).checked).toBe(false);
		expect(card.find('#note-public').getAttribute('part')).toBe('checkbox');
		expect(row.parentElement?.closest('.disclosure-inner')).not.toBeNull();
		expect(card.text('#note-public-hint')).toBe(
			'It shows with your first name and last initial, like “Maya R.”'
		);
		expect(row.textContent).toBe(
			'Show my note on Acme Relief Fund’s pageIt shows with your first name and last initial, like “Maya R.”'
		);
		expect(card.all('#note-anonymous')).toHaveLength(0);
	});

	it('names the hint as the first box’s description', async () => {
		const card = opened(await mount());

		expect(card.find('#note-public').getAttribute('aria-describedby')).toBe('note-public-hint');
	});

	it('draws the anonymous row, unticked, once the note is to be shown', async () => {
		const card = opened(await mount());
		press(card.find('#note-public'));

		const anonymous = card.find('#note-anonymous') as HTMLInputElement;
		expect(anonymous.checked).toBe(false);
		expect(anonymous.closest('.check-row')?.textContent).toBe('Show it as Anonymous');
		expect(anonymous.hasAttribute('aria-describedby')).toBe(false);
	});

	it('swaps the hint in place to say Anonymous while it is ticked, and back after untick', async () => {
		const card = opened(await mount());
		press(card.find('#note-public'));
		const hint = card.find('#note-public-hint');
		press(card.find('#note-anonymous'));

		expect(card.find('#note-public-hint')).toBe(hint);
		expect(card.text('#note-public-hint')).toBe(
			'Your note shows on Acme Relief Fund’s page as Anonymous.'
		);
		expect(card.find('#note-public').getAttribute('aria-describedby')).toBe('note-public-hint');

		press(card.find('#note-anonymous'));
		expect(card.find('#note-public-hint')).toBe(hint);
		expect(card.text('#note-public-hint')).toBe(
			'It shows with your first name and last initial, like “Maya R.”'
		);
		expect(card.find('#note-public').getAttribute('aria-describedby')).toBe('note-public-hint');
	});

	it('groups the two boxes under the first box’s words', async () => {
		const card = opened(await mount());
		press(card.find('#note-public'));
		const group = card.find('#note-anonymous').closest('[role="group"]');

		expect(group).not.toBeNull();
		expect(group?.getAttribute('aria-labelledby')).toBe('note-public-words');
		expect(group?.contains(card.find('#note-public'))).toBe(true);
		expect(group?.getRootNode()).toBe(card.find('#note-public-words').getRootNode());
	});

	it('removes and resets the anonymous row when the first box is unticked', async () => {
		const card = opened(await mount());
		press(card.find('#note-public'));
		press(card.find('#note-anonymous'));
		press(card.find('#note-public'));

		expect(card.all('#note-anonymous')).toHaveLength(0);

		press(card.find('#note-public'));
		expect((card.find('#note-anonymous') as HTMLInputElement).checked).toBe(false);
	});

	it('resets both when Add a note is unticked', async () => {
		const card = opened(await mount());
		press(card.find('#note-public'));
		press(card.find('#note-anonymous'));
		press(noteTick(card));

		expect(card.all('#note-public')).toHaveLength(0);
		expect(card.all('#note-anonymous')).toHaveLength(0);

		press(noteTick(card));
		expect((card.find('#note-public') as HTMLInputElement).checked).toBe(false);
		expect(card.all('#note-anonymous')).toHaveLength(0);
	});

	it('keeps focus on the box just pressed as the second row appears', async () => {
		const card = opened(await mount());
		const shown = card.find('#note-public');
		shown.focus();
		press(shown);

		expect(card.shadow.activeElement).toBe(shown);
	});

	it('keeps focus on the Anonymous box as it is ticked', async () => {
		const card = opened(await mount());
		press(card.find('#note-public'));
		const anonymous = card.find('#note-anonymous');
		anonymous.focus();
		press(anonymous);

		expect(card.shadow.activeElement).toBe(anonymous);
	});

	it('takes the two boxes in order between the note and Dedicate', async () => {
		// document order is the tab order: nothing on the card sets a `tabindex` on these.
		const card = opened(await mount());
		press(card.find('#note-public'));
		const stops = card
			.all('textarea, input[type="checkbox"]')
			.map((node) => node.id || node.closest('.check-row')?.textContent?.trim());

		expect(stops.slice(0, 5)).toEqual([
			'Add a note',
			'note',
			'note-public',
			'note-anonymous',
			'Dedicate this gift'
		]);
	});
});

// a gift given for somebody else. the second disclosure on this step and the same construction as
// the first, so what is asserted here is what is different: four boxes, and two pairings between
// them that the flow holds rather than the controls.
describe('the gift the donor dedicates', () => {
	/** the tribute's tick, which is the second of the amount step's two disclosures. */
	function tick(card: Mounted): HTMLElement {
		return card.all('.check-row [part~="checkbox"]')[1] as HTMLElement;
	}

	/** the press that opens and shuts the notify pair, which is the only way those two boxes are drawn. */
	function openNotify(card: Mounted): void {
		card.find('.tribute [part~="action-quiet"]').click();
	}

	/** the paths of the icon a control draws. */
	function drawn(control: Element): (string | null)[] {
		return [...control.querySelectorAll('svg path')].map((path) => path.getAttribute('d'));
	}

	/** the donor with a gift decided and the tribute opened. */
	async function withTributeOpened(): Promise<Mounted> {
		const card = await mount();
		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		press(tick(card));
		return card;
	}

	it('reveals the block only when the donor asks for it, and sits like the note', async () => {
		// the pair of classes is the whole guarantee that the two disclosures cannot come to open
		// differently: one rule in ./styles/layout.css draws both, and this is what would fail if
		// the tribute grew a construction of its own.
		const card = await mount();
		const tribute = card.find('.step:not([hidden]) .tribute');

		expect(tribute.parentElement?.className).toBe('step');
		expect(Array.from(tribute.children).map((child) => child.className)).toEqual([
			'check-row',
			'disclosure-body'
		]);
		expect(card.find('.tribute .disclosure-body').hidden).toBe(true);

		press(tick(card));

		expect(card.find('.tribute .disclosure-body').hidden).toBe(false);
	});

	it('opens on a kind the select is already showing', async () => {
		// a two-member choice with no unset reading, so the control's resting state is an answer.
		// the flow is seeded with the same value, which is what stops the screen and the model
		// saying different things about one gift.
		const card = await withTributeOpened();

		expect(listed(card, 'tribute-kind')).toEqual([
			['honor', 'In honor of'],
			['memory', 'In memory of']
		]);
		expect(showing(card, 'tribute-kind')).toBe('In honor of');
		expect(card.find('#tribute-kind-option-honor').getAttribute('aria-selected')).toBe('true');
	});

	it('says nothing about an unnamed honoree until a press has asked', async () => {
		// a donor who has just opened the block is not scolded for not having typed yet. the same
		// gate the note is under, and it is the step's own `asked` rather than a second one.
		const card = await withTributeOpened();

		expect(card.find('#tribute-honoree-problem').hidden).toBe(true);
		expect(card.find('#tribute-honoree').getAttribute('part')).toBe('field');
		expect(card.find('#tribute-honoree').hasAttribute('aria-invalid')).toBe(false);
		expect(card.find('#tribute-honoree').hasAttribute('aria-errormessage')).toBe(false);
	});

	it('refuses the press and marks the honoree the donor never named', async () => {
		const card = await withTributeOpened();
		proceed(card);

		expect(card.all('.step')[0]?.hidden).toBe(false);
		expect(card.find('#tribute-honoree-problem').hidden).toBe(false);
		expect(card.text('#tribute-honoree-problem')).toBe('Enter their name');
		expect(card.find('#tribute-honoree').getAttribute('part')).toBe('field invalid');
		expect(card.find('#tribute-honoree').getAttribute('aria-invalid')).toBe('true');
		expect(card.find('#tribute-honoree').getAttribute('aria-describedby')).toBe(
			'tribute-honoree-problem'
		);
		expect(card.find('#tribute-honoree').getAttribute('aria-errormessage')).toBe(
			'tribute-honoree-problem'
		);
		expect(card.shadow.activeElement).toBe(card.find('#tribute-honoree'));
	});

	it('lets a donor who named nobody to tell straight through', async () => {
		// the case the pairing rule exists for and the easy one to get wrong: both boxes blank is a
		// donor who asked for nobody to be told, and it stops nothing.
		const card = await withTributeOpened();
		type(card.find('#tribute-honoree'), 'Margaret Chen');
		proceed(card);

		expect(card.all('.step')[1]?.hidden).toBe(false);
	});

	// telling someone is a second decision inside the block, so it is offered as a press rather than
	// as two boxes a donor has to read past. nobody is told by default and blank boxes are how that
	// is said, so the boxes stay off the card until the press is made.
	it('offers the person to tell as a press, and draws no boxes until it is made', async () => {
		const card = await withTributeOpened();
		const opener = card.find('.tribute [part~="action-quiet"]');

		expect(opener.hidden).toBe(false);
		expect(opener.textContent).toBe('Notify recipient');
		expect(drawn(opener)).toEqual([...GLYPHS.plus]);
		expect(opener.getAttribute('aria-expanded')).toBe('false');
		expect(opener.getAttribute('aria-controls')).toBe('tribute-notify');
		expect(card.find('#tribute-notify').hidden).toBe(true);
		// the pair keeps the `.names` grid that ./styles/layout.browser.spec.ts lays out.
		expect(card.find('#tribute-notify').classList.contains('names')).toBe(true);
	});

	it('opens the pair on that press and lands the caret in the first of the two', async () => {
		const card = await withTributeOpened();
		openNotify(card);
		const opener = card.find('.tribute [part~="action-quiet"]');

		expect(card.find('#tribute-notify').hidden).toBe(false);
		expect(opener.textContent).toBe('Notify recipient');
		expect(drawn(opener)).toEqual([...GLYPHS.minus]);
		expect(opener.getAttribute('aria-expanded')).toBe('true');
		expect(card.shadow.activeElement).toBe(card.find('#tribute-notify-name'));
	});

	// and the way back out is the same control. blank on both boxes is what tells nobody, so the
	// press writes that rather than leaving a name in the draft behind a box nobody can see — a
	// recipient the endpoint would still be handed.
	it('takes the pair back on a second press, and the draft with it', async () => {
		const card = await withTributeOpened();
		type(card.find('#tribute-honoree'), 'Margaret Chen');
		openNotify(card);
		type(card.find('#tribute-notify-name'), 'James Okonkwo');
		type(card.find('#tribute-notify-email'), 'james@example.org');
		type(card.find('#tribute-notify-message'), 'Happy birthday!');
		openNotify(card);
		const opener = card.find('.tribute [part~="action-quiet"]');

		expect(card.find('#tribute-notify').hidden).toBe(true);
		expect(opener.textContent).toBe('Notify recipient');
		expect(drawn(opener)).toEqual([...GLYPHS.plus]);
		expect(opener.getAttribute('aria-expanded')).toBe('false');
		expect((card.find('#tribute-notify-name') as HTMLInputElement).value).toBe('');
		expect((card.find('#tribute-notify-email') as HTMLInputElement).value).toBe('');
		expect((card.find('#tribute-notify-message') as HTMLTextAreaElement).value).toBe('');
	});

	// untaking the whole block takes the pair with it, which is the same shutting the second press
	// makes: the press is the only way the pair is ever asked for, and a donor who took the
	// dedication back asked for none of what was inside it. what would otherwise survive is a press
	// nothing on the card records — the block comes back on a re-tick with the pair still open, and
	// the boxes behind it still holding a recipient.
	it('shuts the pair when the donor unticks the block it stands in', async () => {
		const card = await withTributeOpened();
		type(card.find('#tribute-honoree'), 'Margaret Chen');
		openNotify(card);
		type(card.find('#tribute-notify-name'), 'James Okonkwo');
		type(card.find('#tribute-notify-email'), 'james@example.org');
		type(card.find('#tribute-notify-message'), 'Happy birthday!');
		press(tick(card));
		const opener = card.find('.tribute [part~="action-quiet"]');

		expect(card.find('#tribute-notify').hidden).toBe(true);
		expect(opener.textContent).toBe('Notify recipient');
		expect(opener.getAttribute('aria-expanded')).toBe('false');
		expect((card.find('#tribute-notify-name') as HTMLInputElement).value).toBe('');
		expect((card.find('#tribute-notify-email') as HTMLInputElement).value).toBe('');
		expect((card.find('#tribute-notify-message') as HTMLTextAreaElement).value).toBe('');
		// and the block itself comes back shut on a re-tick rather than opening on the pair the
		// donor took back.
		press(tick(card));

		expect(card.find('#tribute-notify').hidden).toBe(true);
	});

	// and what leaves for the endpoint carries the dedication and no recipient. blank on both is
	// what `settle` (./value.ts) reads as `notify: null`, and `flatTribute` in ./checkout.machine.ts
	// sends the two fields only where that is not null — so a name still in the draft would arrive
	// on the request whatever the screen was showing.
	it('sends the dedication and no recipient once the pair is taken back', async () => {
		const posted: QuoteRequest[] = [];
		const card = await mount({
			ports: {
				quote: async (request) => {
					posted.push(request);
					return { paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 };
				}
			}
		});
		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		press(tick(card));
		type(card.find('#tribute-honoree'), 'Margaret Chen');
		openNotify(card);
		type(card.find('#tribute-notify-name'), 'James Okonkwo');
		type(card.find('#tribute-notify-email'), 'james@example.org');
		type(card.find('#tribute-notify-message'), 'Happy birthday!');
		openNotify(card);
		proceed(card);
		type(card.find('#email'), 'donor@example.org');
		type(card.find('#first-name'), 'Ada');
		type(card.find('#last-name'), 'Lovelace');
		proceed(card);
		card.find('[part~="submit"]').click();
		await settle();

		expect(posted).toHaveLength(1);
		expect(posted[0]?.tributeHonoree).toBe('Margaret Chen');
		expect(posted[0]?.tributeNotifyName).toBeUndefined();
		expect(posted[0]?.tributeNotifyEmail).toBeUndefined();
		expect(posted[0]?.tributeNotifyMessage).toBeUndefined();
	});

	it('sends an optional notify message trimmed with newlines preserved', async () => {
		const posted: QuoteRequest[] = [];
		const card = await mount({
			ports: {
				quote: async (request) => {
					posted.push(request);
					return { paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 };
				}
			}
		});
		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		press(tick(card));
		type(card.find('#tribute-honoree'), 'Margaret Chen');
		openNotify(card);
		type(card.find('#tribute-notify-name'), 'James Okonkwo');
		type(card.find('#tribute-notify-email'), 'james@example.org');
		type(card.find('#tribute-notify-message'), '  Thinking of you.\r\nWith love.  ');
		proceed(card);
		type(card.find('#email'), 'donor@example.org');
		type(card.find('#first-name'), 'Ada');
		type(card.find('#last-name'), 'Lovelace');
		proceed(card);
		card.find('[part~="submit"]').click();
		await settle();

		expect(posted[0]?.tributeNotifyMessage).toBe('Thinking of you.\nWith love.');
	});

	it('requires recipient name and email when only a notify message is typed', async () => {
		const card = await withTributeOpened();
		type(card.find('#tribute-honoree'), 'Margaret Chen');
		openNotify(card);
		type(card.find('#tribute-notify-message'), 'Thinking of you');
		proceed(card);

		expect(card.all('.step')[0]?.hidden).toBe(false);
		expect(card.find('#tribute-notify-name-problem').hidden).toBe(false);
		expect(card.find('#tribute-notify-email-problem').hidden).toBe(false);
		expect(card.shadow.activeElement).toBe(card.find('#tribute-notify-name'));
	});

	it('tracks the notify message limit live, blocks submit and focuses over 250, and clears once back under', async () => {
		const card = await withTributeOpened();
		type(card.find('#tribute-honoree'), 'Margaret Chen');
		openNotify(card);
		type(card.find('#tribute-notify-name'), 'James Okonkwo');
		type(card.find('#tribute-notify-email'), 'james@example.org');

		const field = card.find('#tribute-notify-message');
		const count = card.find('#tribute-notify-message-count');
		const problem = card.find('#tribute-notify-message-problem');

		expect(field.hasAttribute('maxlength')).toBe(false);
		expect(card.find('label[for="tribute-notify-message"]').textContent).toBe(
			'Personal message for the person to tell'
		);
		expect(count.textContent).toBe('0 of 250');
		expect(count.hasAttribute('data-state')).toBe(false);
		expect(problem.textContent).toBe('');

		type(field, 'a'.repeat(225));
		expect(count.textContent).toBe('225 of 250');
		expect(count.getAttribute('data-state')).toBe('near');
		expect(problem.textContent).toBe('');
		expect(field.hasAttribute('aria-invalid')).toBe(false);

		type(field, 'a'.repeat(251));
		expect(count.textContent).toBe('251 of 250');
		expect(count.getAttribute('data-state')).toBe('over');
		expect(problem.textContent).toBe('1 character over the limit');
		expect(field.getAttribute('aria-invalid')).toBe('true');
		expect(field.getAttribute('part')).toBe('field invalid');
		expect(field.getAttribute('aria-describedby')).toBe('tribute-notify-message-problem');
		expect(field.getAttribute('aria-errormessage')).toBe('tribute-notify-message-problem');

		type(field, 'a'.repeat(262));
		expect(problem.textContent).toBe('12 characters over the limit');

		type(field, 'a'.repeat(1000));
		expect(count.textContent).toBe('1,000 of 250');

		proceed(card);
		expect(card.all('.step')[0]?.hidden).toBe(false);
		expect(card.shadow.activeElement).toBe(field);

		type(field, 'a\r\n'.repeat(125));
		expect(count.textContent).toBe('250 of 250');
		expect(count.getAttribute('data-state')).toBe('near');
		expect(problem.textContent).toBe('');
		expect(field.hasAttribute('aria-invalid')).toBe(false);
		expect(field.hasAttribute('aria-describedby')).toBe(false);
		expect(field.hasAttribute('aria-errormessage')).toBe(false);
		expect(field.getAttribute('part')).toBe('field');

		type(field, 'a'.repeat(224));
		expect(count.textContent).toBe('224 of 250');
		expect(count.hasAttribute('data-state')).toBe(false);

		proceed(card);
		expect(card.all('.step')[1]?.hidden).toBe(false);
	});

	it('announces notify message threshold crossings after a settle delay and cancels on shut or disconnect', async () => {
		const card = await withTributeOpened();
		openNotify(card);
		vi.useFakeTimers();
		try {
			const field = card.find('#tribute-notify-message');
			const status = card.find('.notify-message [role="status"]');

			expect(status.getAttribute('aria-live')).toBe('polite');
			expect(status.getAttribute('aria-atomic')).toBe('true');
			expect(status.textContent).toBe('');
			type(field, 'a'.repeat(225));
			expect(status.textContent).toBe('');
			vi.advanceTimersByTime(999);
			expect(status.textContent).toBe('');
			vi.advanceTimersByTime(1);
			expect(status.textContent).toBe('25 characters left');

			// staying inside the same band does not re-announce
			type(field, 'a'.repeat(230));
			vi.advanceTimersByTime(1000);
			expect(status.textContent).toBe('25 characters left');

			type(field, 'a'.repeat(262));
			vi.advanceTimersByTime(1000);
			expect(status.textContent).toBe('12 characters over the limit');

			type(field, 'a'.repeat(250));
			vi.advanceTimersByTime(1000);
			expect(status.textContent).toBe('Character limit reached');

			type(field, 'hello');
			vi.advanceTimersByTime(1000);
			expect(status.textContent).toBe('Within the limit');

			type(field, 'a'.repeat(262));
			openNotify(card);
			vi.advanceTimersByTime(1000);
			expect(status.textContent).toBe('');

			openNotify(card);
			type(field, 'a'.repeat(262));
			card.host.remove();
			vi.advanceTimersByTime(1000);
			expect(status.textContent).toBe('');
		} finally {
			vi.useRealTimers();
		}
	});

	// the marks go with the values. a pair refused for half an answer and then taken back is not a
	// pair the donor still owes an answer for, so the step stops asking for it.
	it('clears a refusal on the pair when the donor takes it back', async () => {
		const card = await withTributeOpened();
		type(card.find('#tribute-honoree'), 'Margaret Chen');
		openNotify(card);
		type(card.find('#tribute-notify-name'), 'James Okonkwo');
		proceed(card);

		expect(card.find('#tribute-notify-email-problem').hidden).toBe(false);
		expect(card.find('#tribute-notify-email').getAttribute('aria-errormessage')).toBe(
			'tribute-notify-email-problem'
		);

		openNotify(card);

		expect(card.find('#tribute-notify').hidden).toBe(true);
		expect(card.find('#tribute-notify-email-problem').hidden).toBe(true);
		expect(card.find('#tribute-notify-email').getAttribute('part')).toBe('field');
		expect(card.find('#tribute-notify-email').hasAttribute('aria-errormessage')).toBe(false);

		proceed(card);

		expect(card.all('.step')[1]?.hidden).toBe(false);
	});

	it('refuses a person to tell who has a name and no address, and the other way round', async () => {
		const card = await withTributeOpened();
		type(card.find('#tribute-honoree'), 'Margaret Chen');
		openNotify(card);
		type(card.find('#tribute-notify-name'), 'James Okonkwo');
		proceed(card);

		expect(card.all('.step')[0]?.hidden).toBe(false);
		expect(card.find('#tribute-notify-email-problem').hidden).toBe(false);
		expect(card.find('#tribute-notify-email').getAttribute('aria-errormessage')).toBe(
			'tribute-notify-email-problem'
		);
		expect(card.find('#tribute-notify-name-problem').hidden).toBe(true);
		expect(card.find('#tribute-notify-name').hasAttribute('aria-errormessage')).toBe(false);
		expect(card.shadow.activeElement).toBe(card.find('#tribute-notify-email'));

		type(card.find('#tribute-notify-name'), '');
		type(card.find('#tribute-notify-email'), 'james@example.org');
		proceed(card);

		expect(card.all('.step')[0]?.hidden).toBe(false);
		expect(card.find('#tribute-notify-name-problem').hidden).toBe(false);
		expect(card.find('#tribute-notify-name').getAttribute('aria-errormessage')).toBe(
			'tribute-notify-name-problem'
		);
		expect(card.find('#tribute-notify-email').hasAttribute('aria-errormessage')).toBe(false);
		expect(card.shadow.activeElement).toBe(card.find('#tribute-notify-name'));
	});

	// the two sentences the app's note card must match (`copy` in packages/app/src/lib/donate).
	const NOTIFY_PROBLEM = {
		name: 'Enter a name',
		email: 'Enter their email address',
		malformedEmail: 'Enter an email address like name@example.org'
	};

	it('says what to do under each box of the pair a half answer leaves empty', async () => {
		const card = await withTributeOpened();
		type(card.find('#tribute-honoree'), 'Margaret Chen');
		openNotify(card);
		type(card.find('#tribute-notify-name'), 'James Okonkwo');
		proceed(card);

		expect(card.text('#tribute-notify-email-problem')).toBe(NOTIFY_PROBLEM.email);

		type(card.find('#tribute-notify-name'), '');
		type(card.find('#tribute-notify-email'), 'james@example.org');
		proceed(card);

		expect(card.text('#tribute-notify-name-problem')).toBe(NOTIFY_PROBLEM.name);
	});

	it('refuses an address for the person to tell that is not one', async () => {
		// the mail goes to somebody who never gave us their address, on the domain every receipt
		// also leaves from — so a value that is plainly not an address is caught here rather than
		// becoming a bounce scored against that domain.
		const card = await withTributeOpened();
		type(card.find('#tribute-honoree'), 'Margaret Chen');
		openNotify(card);
		type(card.find('#tribute-notify-name'), 'James Okonkwo');
		type(card.find('#tribute-notify-email'), 'james');
		proceed(card);

		expect(card.all('.step')[0]?.hidden).toBe(false);
		expect(card.find('#tribute-notify-email-problem').hidden).toBe(false);
		expect(card.text('#tribute-notify-email-problem')).toBe(NOTIFY_PROBLEM.malformedEmail);
	});

	it('clears the refusal when the donor unticks the box instead', async () => {
		// the other way out, and the one the message names. closing takes every one of the block's
		// decisions out of the set at once rather than clearing three marks by hand.
		const card = await withTributeOpened();
		proceed(card);
		press(tick(card));

		expect(card.find('.tribute .disclosure-body').hidden).toBe(true);
		expect(card.find('#tribute-honoree-problem').hidden).toBe(true);
		expect(card.find('#tribute-honoree').getAttribute('part')).toBe('field');
		expect(card.find('#tribute-honoree').hasAttribute('aria-errormessage')).toBe(false);

		proceed(card);

		expect(card.all('.step')[1]?.hidden).toBe(false);
	});

	it('discards every box when the tribute is closed again', async () => {
		const card = await withTributeOpened();
		type(card.find('#tribute-honoree'), 'Margaret Chen');
		openNotify(card);
		type(card.find('#tribute-notify-name'), 'James Okonkwo');
		press(tick(card));
		press(tick(card));

		expect((card.find('#tribute-honoree') as HTMLInputElement).value).toBe('');
		expect((card.find('#tribute-notify-name') as HTMLInputElement).value).toBe('');
	});

	it('holds each box to the cap the endpoint holds it to', async () => {
		// the caps are the app's own `MAX_NAME` and `MAX_EMAIL`, restated in ./value.ts because
		// this package imports nothing from that app. set as the attribute, so a paste is truncated
		// where it happens rather than refused after the donor has moved on.
		const card = await withTributeOpened();

		openNotify(card);

		expect(card.find('#tribute-honoree').getAttribute('maxlength')).toBe('200');
		expect(card.find('#tribute-notify-name').getAttribute('maxlength')).toBe('200');
		expect(card.find('#tribute-notify-email').getAttribute('maxlength')).toBe('320');
		// never `required`: the pair is optional, and a browser refusing a blank one would refuse
		// exactly the donor the pairing rule exists to let through.
		expect((card.find('#tribute-notify-email') as HTMLInputElement).required).toBe(false);
		expect((card.find('#tribute-notify-email') as HTMLInputElement).type).toBe('email');
	});

	it('carries the whole block through to the flow and back', async () => {
		// what the donor opened survives a trip to the next step and back, holding what they typed
		// — the disclosure is the flow's answer rather than the checkbox's own `checked`.
		const card = await withTributeOpened();
		type(card.find('#tribute-honoree'), 'Margaret Chen');
		await choose(card, 'tribute-kind', 'In memory of');
		proceed(card);
		expect(card.all('.step')[0]?.hidden).toBe(true);
		card.find('.step:not([hidden]) .step-dot')?.click();
		await settle();

		expect(card.find('.tribute .disclosure-body').hidden).toBe(false);
		expect((card.find('#tribute-honoree') as HTMLInputElement).value).toBe('Margaret Chen');
		expect(showing(card, 'tribute-kind')).toBe('In memory of');
	});
});

// where the gift goes, which a form either pins, offers a choice of, or does not carry at all. the
// three shapes are one config field (`Program` in ./v1.ts) and they draw three different cards.
describe('the cause a gift is credited to', () => {
	const CHOICE: Program = {
		mode: 'choice',
		options: [
			{ id: 'prg_water', name: 'Clean water' },
			{ id: 'prg_school', name: 'Schools' }
		]
	};
	const PINNED: Program = { mode: 'pinned', name: 'Clean water' };

	/** the picker's box, or `null` on a card that draws none. */
	function picker(card: Mounted): HTMLElement | null {
		return card.shadow.querySelector('#program');
	}

	/** the receipt's own line, hidden while no cause is chosen, or `null` on a card built without one. */
	function line(card: Mounted): HTMLElement | null {
		return card.shadow.querySelector('.row.program');
	}

	/** a donor at the review step of a form that offered them a choice, having made it or not. */
	async function reviewing(program: Program, words?: string): Promise<Mounted> {
		const card = await mount({ config: { ...CONFIG, program } });
		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		if (words !== undefined) await choose(card, 'program', words);
		proceed(card);
		type(card.find('#email'), 'donor@example.org');
		type(card.find('#first-name'), 'Ada');
		type(card.find('#last-name'), 'Lovelace');
		proceed(card);
		return card;
	}

	it('draws neither a picker nor a line on a form that carries no program', async () => {
		// the ordinary form, and the reason the whole block is drawn off the config rather than
		// hidden: a card with nothing to say about a cause has no line to leave blank.
		const card = await atReview();

		expect(picker(card)).toBeNull();
		expect(line(card)).toBeNull();
	});

	it('offers the org’s causes under the gift going where it is needed most', async () => {
		const card = await mount({ config: { ...CONFIG, program: CHOICE } });

		expect(listed(card, 'program')).toEqual([
			['', 'Where it’s needed most'],
			['prg_water', 'Clean water'],
			['prg_school', 'Schools']
		]);
		// the resting option is an answer rather than a blank, so the card asks nothing of a donor
		// who leaves it alone.
		expect(showing(card, 'program')).toBe('Where it’s needed most');
	});

	it('stands under the amount and over the note, on the step the gift is decided on', async () => {
		// a fact about the gift, like the two disclosures under it, and asked for before the donor is
		// asked for anything about themselves.
		const card = await mount({ config: { ...CONFIG, program: CHOICE } });
		const step = card.all('.step')[0] as HTMLElement;

		expect(Array.from(step.children).map((child) => child.className)).toEqual([
			'step-head',
			'group',
			'group',
			'field-row program',
			'disclosure note',
			'disclosure tribute',
			'next'
		]);
	});

	it('draws no picker where the form is pinned to one cause', async () => {
		// there is nothing to ask: the pin is the form's, and the server writes it onto the gift.
		const card = await mount({ config: { ...CONFIG, program: PINNED } });

		expect(picker(card)).toBeNull();
	});

	it('names the pinned cause on the review step', async () => {
		const card = await reviewing(PINNED);

		expect(shows(card, '.row.program')).toBe('ProgramClean water');
	});

	it('names the cause the donor chose on the review step', async () => {
		const card = await reviewing(CHOICE, 'Schools');

		expect(shows(card, '.row.program')).toBe('ProgramSchools');
	});

	it('draws no program line on the review step where the donor chose none', async () => {
		const card = await reviewing(CHOICE);

		expect(card.find('.row.program').hidden).toBe(true);
	});

	it('keeps the choice through a trip to the next step and back', async () => {
		const card = await mount({ config: { ...CONFIG, program: CHOICE } });
		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		await choose(card, 'program', 'Clean water');
		proceed(card);
		expect(card.all('.step')[0]?.hidden).toBe(true);
		card.find('.step:not([hidden]) .step-dot')?.click();
		await settle();

		expect(showing(card, 'program')).toBe('Clean water');
	});

	describe('on a program page (`program-id`)', () => {
		const PROGRAM_PAGE = { form: 'frm_a8x2k9', 'program-id': 'prg_school' };
		const NOT_FOUND = Object.assign(new Error('This donation form is not available.'), {
			fix: 'Check the form id.',
			code: 'form_not_found'
		});

		it('draws no cause of its own, even on a form offering a choice', async () => {
			const card = await reviewing(CHOICE);
			expect(line(card)).not.toBeNull();

			const paged = await mount({
				config: { ...CONFIG, program: CHOICE },
				attributes: PROGRAM_PAGE
			});
			expect(picker(paged)).toBeNull();
		});

		it('credits the page’s program on the quote, and no cause the form offers', async () => {
			const requests: QuoteRequest[] = [];
			const card = await atSubmitted({
				config: { ...CONFIG, program: CHOICE },
				attributes: PROGRAM_PAGE,
				ports: {
					quote: async (request) => {
						requests.push(request);
						return { paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 };
					}
				}
			});

			expect(line(card)).toBeNull();
			expect(requests).toHaveLength(1);
			expect(requests[0]?.pageProgramId).toBe('prg_school');
			expect(requests[0]).not.toHaveProperty('programId');
		});

		it('says the program stopped taking gifts where the quote is refused and the form still reads', async () => {
			const reads: string[] = [];
			const card = await atSubmitted({
				attributes: PROGRAM_PAGE,
				loadConfig: async (formId) => {
					reads.push(formId);
					return CONFIG;
				},
				ports: {
					quote: async () => {
						throw NOT_FOUND;
					}
				}
			});
			await settle();

			// the boot's read, then the one that tells a stopped program from a form that is gone.
			expect(reads).toEqual(['frm_a8x2k9', 'frm_a8x2k9']);
			expect(card.text('.takeover [part~="heading"]')).toBe('This gift was not completed');
			expect(shows(card, '.takeover .stopped')).toBe(
				'This program stopped taking gifts. You can still give on the donate page.'
			);
			expect(card.find('.takeover .stopped a').getAttribute('href')).toBe('/');
			expect(card.find('.takeover > [part~="action"]').hidden).toBe(true);
		});

		it('says the ordinary refusal where the form itself no longer reads', async () => {
			let reads = 0;
			const card = await atSubmitted({
				attributes: PROGRAM_PAGE,
				loadConfig: async () => {
					reads += 1;
					if (reads > 1) throw new Error('gone');
					return CONFIG;
				},
				ports: {
					quote: async () => {
						throw NOT_FOUND;
					}
				}
			});
			await settle();

			expect(shows(card, '.takeover .stopped')).toBe('');
			expect(card.text('.takeover')).toContain('This donation form is not available.');
		});

		it('reads nothing again for the same refusal on a page with no program of its own', async () => {
			const reads: string[] = [];
			const card = await atSubmitted({
				loadConfig: async (formId) => {
					reads.push(formId);
					return CONFIG;
				},
				ports: {
					quote: async () => {
						throw NOT_FOUND;
					}
				}
			});
			await settle();

			expect(reads).toEqual(['frm_a8x2k9']);
			expect(shows(card, '.takeover .stopped')).toBe('');
		});
	});

	describe('chosen by the page (`program`)', () => {
		/** the row the picker stands in, which the card hides while the page holds the choice. */
		function pickerRow(card: Mounted): HTMLElement {
			return card.find('.field-row.program');
		}

		/** every `bg-donate:program` the host heard, in order. */
		function heard(card: Mounted): { programId: string | null; locked: boolean }[] {
			const details: { programId: string | null; locked: boolean }[] = [];
			card.host.addEventListener('bg-donate:program', (event) => {
				details.push((event as CustomEvent).detail);
			});
			return details;
		}

		/** the review step reached from wherever the card stands, the gift and the donor decided. */
		function toReview(card: Mounted): void {
			press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
			press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
			proceed(card);
			type(card.find('#email'), 'donor@example.org');
			type(card.find('#first-name'), 'Ada');
			type(card.find('#last-name'), 'Lovelace');
			proceed(card);
		}

		it('hides its own picker and credits the cause the page names', async () => {
			const requests: QuoteRequest[] = [];
			const card = await mount({
				config: { ...CONFIG, program: CHOICE },
				attributes: { form: 'frm_a8x2k9', program: 'prg_school' },
				ports: {
					quote: async (request) => {
						requests.push(request);
						return { paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 };
					}
				}
			});
			expect(pickerRow(card).hidden).toBe(true);

			toReview(card);
			expect(shows(card, '.row.program')).toBe('ProgramSchools');
			card.find('[part~="submit"]').click();
			await settle();

			expect(requests[0]?.programId).toBe('prg_school');
		});

		it('reads an empty `program` as the page choosing where it is needed most', async () => {
			const card = await mount({
				config: { ...CONFIG, program: CHOICE },
				attributes: { form: 'frm_a8x2k9', program: '' }
			});
			expect(pickerRow(card).hidden).toBe(true);

			toReview(card);
			expect(card.find('.row.program').hidden).toBe(true);
		});

		it('ignores a cause the form does not offer, and draws its own picker', async () => {
			const card = await mount({
				config: { ...CONFIG, program: CHOICE },
				attributes: { form: 'frm_a8x2k9', program: 'prg_closed' }
			});

			expect(pickerRow(card).hidden).toBe(false);
			expect(showing(card, 'program')).toBe('Where it’s needed most');
		});

		it('follows the page’s pick while mounted, without starting the card over', async () => {
			const reads: string[] = [];
			const card = await mount({
				config: { ...CONFIG, program: CHOICE },
				loadConfig: async (formId) => {
					reads.push(formId);
					return { ...CONFIG, program: CHOICE };
				}
			});
			expect(pickerRow(card).hidden).toBe(false);

			card.host.setAttribute('program', 'prg_water');
			await settle();
			expect(pickerRow(card).hidden).toBe(true);
			expect(showing(card, 'program')).toBe('Clean water');

			card.host.removeAttribute('program');
			expect(pickerRow(card).hidden).toBe(false);
			// the pick stands until the donor makes another: the page stopped choosing, nobody unchose.
			expect(showing(card, 'program')).toBe('Clean water');
			expect(reads).toEqual(['frm_a8x2k9']);
		});

		it('tells the host the cause the gift holds, after ready, and every change of it', async () => {
			const order: string[] = [];
			document.addEventListener('bg-donate:ready', () => order.push('ready'), { once: true });
			const listener = (event: Event) => order.push(JSON.stringify((event as CustomEvent).detail));
			document.addEventListener('bg-donate:program', listener);
			onTestFinished(() => document.removeEventListener('bg-donate:program', listener));
			const card = await mount({ config: { ...CONFIG, program: CHOICE } });

			expect(order).toEqual(['ready', '{"programId":null,"locked":false}']);

			await choose(card, 'program', 'Schools');
			expect(order.at(-1)).toBe('{"programId":"prg_school","locked":false}');

			card.host.setAttribute('program', 'prg_water');
			expect(order.at(-1)).toBe('{"programId":"prg_water","locked":false}');
			expect(order).toHaveLength(4);
		});

		it('says the cause is locked from the press on Donate until the donor is back on a step', async () => {
			let refuse: () => void = () => {};
			const card = await mount({
				config: { ...CONFIG, program: CHOICE },
				attributes: { form: 'frm_a8x2k9', program: 'prg_water' },
				ports: {
					quote: () =>
						new Promise((_resolve, reject) => {
							refuse = () => reject(new Error('The processor is unavailable.'));
						})
				}
			});
			const details = heard(card);
			toReview(card);
			card.find('[part~="submit"]').click();
			await settle();
			expect(details.at(-1)).toEqual({ programId: 'prg_water', locked: true });

			// a pick the page makes while the press is in flight waits for a step that takes one.
			card.host.setAttribute('program', 'prg_school');
			expect(details.at(-1)).toEqual({ programId: 'prg_water', locked: true });

			refuse();
			await settle();
			primary(card).click();
			await settle();

			expect(details.at(-1)).toEqual({ programId: 'prg_school', locked: false });
		});

		it('tells the host nothing about a cause on a form offering no choice', async () => {
			const details: unknown[] = [];
			const listener = (event: Event) => details.push((event as CustomEvent).detail);
			document.addEventListener('bg-donate:program', listener);
			onTestFinished(() => document.removeEventListener('bg-donate:program', listener));
			await mount({ config: { ...CONFIG, program: PINNED } });

			expect(details).toEqual([]);
		});
	});
});

describe('the details step', () => {
	it('replaces the amount step rather than sitting under it', async () => {
		const card = await atDetailsStep();
		const steps = card.all('.step');

		expect(steps.map((step) => step.hidden)).toEqual([true, false, true, true]);
	});

	it('names itself and says how far through the donor is', async () => {
		// the words saying how many screens are left are what a donor who cannot see the marks is
		// told, and the heading is what focus lands on when the step arrives — so the two are one
		// block and the heading is described by the words rather than followed by them.
		const card = await atDetailsStep();
		const step = card.find('.step-details');

		expect(step.querySelector('.step-count')?.textContent).toBe('Step 2 of 3');
		expect(step.querySelector('[part~="heading"]')?.textContent).toBe('Your details');
		expect(step.querySelector('[part~="heading"]')?.getAttribute('aria-describedby')).toBe(
			step.querySelector('.step-count')?.id
		);
	});

	// fields only. the receipt, the total and the provider's own fields are all on the step after
	// this one, and a figure stated twice a screen apart is a figure a donor has to reconcile for
	// themselves.
	it('states no gift figure, no fee and no total', async () => {
		const card = await atDetailsStep();

		expect(card.find('.step-details').contains(card.find('[part~="summary"]'))).toBe(false);
		expect(card.find('.step-details').contains(card.find('[part~="payment"]'))).toBe(false);
	});

	it('draws no wallet control, on a deployment that lists both wallets', async () => {
		// nothing in this package opens a wallet sheet, so a button for one would take a donor's
		// authorization and have nowhere to spend it. asserted on the config that lists them,
		// which is the only one on which the absence means anything.
		const card = await atDetailsStep({
			config: { ...CONFIG, paymentMethods: ['card', 'ach', 'apple_pay', 'google_pay'] }
		});

		expect(card.text('.step-details')).not.toContain('Apple Pay');
		expect(card.text('.step-details')).not.toContain('Google Pay');
	});

	it('leaves the contact consent unticked', async () => {
		// pre-ticked consent is not consent, and the liability lands on the deploying org.
		const card = await atDetailsStep();
		const consent = card.all('.check-row [part~="checkbox"]').at(-1) as HTMLInputElement;

		expect(consent.checked).toBe(false);
	});

	it('carries the donor’s details through to the flow', async () => {
		const card = await atDetailsStep();
		type(card.find('#email'), 'donor@example.org');
		type(card.find('#first-name'), 'Ada');
		type(card.find('#last-name'), 'Lovelace');

		expect((card.find('#email') as HTMLInputElement).value).toBe('donor@example.org');
		expect((card.find('#first-name') as HTMLInputElement).value).toBe('Ada');
	});

	it('goes back to the amount step without losing the decision', async () => {
		const card = await atDetailsStep();
		dot(card, 1).click();
		const steps = card.all('.step');

		expect(steps[0]?.hidden).toBe(false);
		expect(card.all('[part~="amount-option"]')[0]?.getAttribute('part')).toContain('selected');
	});
});

describe('the review step', () => {
	it('names itself and says how far through the donor is', async () => {
		const card = await atReview();
		const step = card.find('.step-give');

		expect(step.querySelector('.step-count')?.textContent).toBe('Step 3 of 3');
		expect(step.querySelector('[part~="heading"]')?.textContent).toBe('Review');
	});

	it('states the gift, the fee and the total', async () => {
		const card = await atReview();
		const figures = card.all('[part~="summary"] .figure').map((node) => node.textContent);

		expect(card.text('[part~="summary"] .row .row-label')).toBe('One-time gift');
		expect(figures).toEqual(['$25.00', '+ $1.06', '$26.06']);
	});

	// the total is the one figure on this card that moves without the screen changing and without
	// the caret moving: the fee decision rewrites it under a donor who is watching the switch they
	// just pressed. an `<output>` carries `role="status"`, so the new figure is announced off the
	// element itself rather than through an `aria-live` and an id this file would have to keep
	// pointing at it.
	it('states the total in an element that announces a figure that moves', async () => {
		const card = await atReview();

		expect(card.find('.row.total .figure').tagName).toBe('OUTPUT');
	});

	// and the two lines above it are not. a donor who moved the total would otherwise hear all three
	// numbers on a press that changed one, which is the row read out rather than the news in it.
	it('leaves the gift and the fee as figures that say nothing on their own', async () => {
		const card = await atReview();
		const quiet = card
			.all('[part~="summary"] .row:not(.total) .figure')
			.map((node) => node.tagName);

		expect(quiet).toEqual(['SPAN', 'SPAN']);
	});

	// the same node, rewritten. a region rebuilt on the patch is a region an assistive technology
	// meets as new rather than as changed, and the press that moved the money is the one press this
	// card has nothing else to tell a donor about.
	it('rewrites the total in place when the fee decision moves it', async () => {
		const card = await atReview();
		const total = card.find('.row.total .figure');
		expect(total.textContent).toBe('$26.06');

		press(card.find('.row.fee [part~="checkbox"]'));

		expect(total.textContent).toBe('$25.00');
	});

	// the one screen where the region is turned off. the correction screen states both figures
	// through the announcer — "It is now $26.50, not $26.06" — and the figure moving under that
	// sentence would be the new total read out twice, to the donor who has just been told it moved.
	it('goes quiet on the screen whose whole news is that the total moved', async () => {
		const corrected = await atCorrection();
		expect(corrected.find('.row.total .figure').getAttribute('aria-live')).toBe('off');

		const card = await atReview();

		expect(card.find('.row.total .figure').hasAttribute('aria-live')).toBe(false);
	});

	// Donate states no figure, so a donor who tabs straight to it hears the total as its description.
	it('describes Donate by the total over it, and follows the total when it moves', async () => {
		const card = await atReview();
		const heard = () =>
			card
				.find('[part~="submit"]')
				.getAttribute('aria-describedby')
				?.split(' ')
				.map((id) => shows(card, `#${id}`))
				.join(' ');
		expect(heard()).toBe('Total $26.06');

		press(card.find('.row.fee [part~="checkbox"]'));

		expect(heard()).toBe('Total $25.00');
	});

	// the donor typed the address one step earlier, and the thank-you says a receipt is on its way
	// where the deployment emails one, so the step repeats neither.
	it.each([true, undefined])('names no receipt address when `receipts` is %s', async (receipts) => {
		const card = await atReview({
			config: receipts === undefined ? CONFIG : { ...CONFIG, receipts }
		});

		expect(card.text('.step-give')).not.toContain('donor@example.org');
		expect(card.text('.step-give')).not.toContain('Receipt to');
	});

	// the sentence renders on every screen that states a total, and this is the one where a
	// monthly donor would otherwise be charged having never been told the gift repeats.
	it('states the ongoing obligation beside the first charge, through the press that makes it', async () => {
		const card = await mount({ ports: { quote: () => new Promise(() => {}) } });
		press(card.all('[part~="frequency-option"] input')[1] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		proceed(card);
		type(card.find('#email'), 'donor@example.org');
		type(card.find('#first-name'), 'Ada');
		type(card.find('#last-name'), 'Lovelace');
		proceed(card);

		expect(shows(card, '.receipt-note')).toBe('Then $26.06 monthly until you cancel.');
		card.find('[part~="submit"]').click();
		await settle();
		expect(card.find('[part~="submit"]').getAttribute('aria-busy')).toBe('true');
		expect(shows(card, '.receipt-note')).toBe('Then $26.06 monthly until you cancel.');
	});

	it('says nothing about repeating on a gift that is given once', async () => {
		const card = await atReview();

		expect(shows(card, '.receipt-note')).toBe('');
	});

	// the fee is priced per rail, so the total follows the rail the first step picked.
	it('prices the gift on the rail the first step picked', async () => {
		const card = await atReview();
		expect(card.find('.row.fee .figure').textContent).toBe('+ $1.06');
		expect(card.text('.row.total .figure')).toBe('$26.06');

		const bank = await atReview({ method: 'ach' });

		expect(bank.text('.row.total .figure')).toBe('$25.21');
	});

	// the display default is the first rail the config lists, and a form that does not offer card
	// must not be quoted at card's price. ach is priced apart from card, so this form shows which
	// rail the default was read off.
	it('prices the default against the rails the form actually offers', async () => {
		const card = await atReview({
			config: { ...CONFIG, paymentMethods: ['ach'] }
		});

		expect(card.find('.row.fee .figure').textContent).toBe('+ $0.21');
		expect(card.text('.row.total .figure')).toBe('$25.21');
	});

	it('offers the fee decision only where the org made it optional', async () => {
		const card = await atReview();

		expect(card.find('.fee-decision').hidden).toBe(false);
	});

	// a control offering a decision states which way that decision is currently set, on itself. read
	// off the figure beside it instead, the setting is an inference from money — and the column is
	// empty on the reading where the donor has declined, which is exactly the setting a donor would
	// be inferring.
	it('states which way the fee decision is set, on the control itself', async () => {
		const card = await atReview();
		const box = card.find('.row.fee [part~="checkbox"]') as HTMLInputElement;

		expect(card.text('.fee-decision')).toBe('Cover the processing fee');
		expect(box.checked).toBe(true);
	});

	// what covering adds is the row's figure, priced on the rail picked: ach at 0.8% and no flat charge
	// is a different number from a card's. the line under the switch says what the nonprofit receives.
	it.each([
		['card', '+ $1.06'],
		['ach', '+ $0.21']
	] as const)(
		'states what covering adds and what the nonprofit then receives, on %s',
		async (method, figure) => {
			const card = await atReview({ method });

			const drawn = Array.from(card.find('.row.fee').children).filter(
				(node) => !(node as HTMLElement).hidden && !node.classList.contains('vh')
			);
			expect(drawn.map((node) => node.textContent)).toEqual([
				'Cover the processing fee',
				figure,
				'Acme Relief Fund receives the full $25.00.'
			]);
			expect(card.find('.row.fee [part~="checkbox"]').getAttribute('aria-describedby')).toBe(
				card.find('.fee-note').id
			);
		}
	);

	it('promises the full gift only while covering adds a fee', async () => {
		const declined = await atReview();
		press(declined.find('.row.fee [part~="checkbox"]'));
		expect(shows(declined, '.fee-note')).toBe('');

		const unpriced = await atUnpricedReview();
		expect(shows(unpriced, '.fee-note')).toBe('');
	});

	// the figure column is named once however the row is being read. while the row is a decision the
	// label beside it names the control rather than the money, so without this the figure is the one
	// number in the receipt standing next to nothing that says what it is.
	it('names the fee figure while the label beside it names the control', async () => {
		const card = await atReview();

		expect(shows(card, '.row.fee .vh')).toBe('Processing fee');
		expect(card.find('.row.fee > .row-label').hidden).toBe(true);
	});

	// and it goes off again with the figure it names. the name exists so the figure is not a bare
	// number in a list of named ones; where the column is empty there is no number for it to stand
	// beside, and a name read out over nothing is a figure the row never stated.
	it('takes the figure’s name off wherever the column is empty', async () => {
		const card = await atReview();

		press(card.find('.row.fee [part~="checkbox"]'));

		expect(card.find('.row.fee .figure').textContent).toBe('');
		expect(card.find('.row.fee .vh').hidden).toBe(true);
	});

	// the figure moves under a donor who is looking at the control they just pressed, so the new
	// total is the one thing on this card that has to be said as well as shown.
	it('says the new total out loud when the donor changes the decision', async () => {
		const card = await atReview();

		press(card.find('.row.fee [part~="checkbox"]'));
		await settle();

		expect(card.text('[role="status"]')).toBe('Total is $25.00.');
	});

	// and says nothing where nothing moved. a config carrying no rule for the rail the row prices
	// against leaves both readings of the decision totalling the same figure — the box reports its
	// own new setting, and a live region repeating a total that did not change teaches a donor to
	// stop listening to it.
	it('says nothing out loud when the decision moves no money', async () => {
		const card = await atUnpricedReview();

		press(card.find('.row.fee [part~="checkbox"]'));
		await settle();

		expect(card.text('[role="status"]')).toBe('');
	});

	it('stops saying the total once the donor goes back a step', async () => {
		const card = await atReview();
		press(card.find('.row.fee [part~="checkbox"]'));
		await settle();

		dot(card, 2).click();
		await settle();

		expect(card.find('.step-details').hidden).toBe(false);
		expect(card.text('[role="status"]')).toBe('');
	});

	// the box is a form control inside the card's form, so Enter on it implicitly submits — and the
	// default button on this step is the one that spends the money. a checkbox is operated with
	// Space, so the keystroke has nothing to do here and everything to do on the control it reaches.
	it('does not let Enter on the fee control reach the button that spends the money', async () => {
		const card = await atReview();
		const pressed = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });

		card.find('.row.fee [part~="checkbox"]').dispatchEvent(pressed);

		expect(pressed.defaultPrevented).toBe(true);
	});

	// the column holds what the donor pays, which is what every other figure in this receipt is: the
	// gift above it and the total under it are both money leaving the donor's account. a declined fee
	// adds nothing to that, so the column has nothing to add — and the row still says so, in the
	// switch that names the decision.
	it('leaves the column empty for a fee the donor is not paying', async () => {
		const card = await atReview();

		press(card.find('.row.fee [part~="checkbox"]'));

		expect(card.find('.row.fee').hidden).toBe(false);
		expect(card.find('.row.fee .figure').textContent).toBe('');
		expect(card.text('.fee-decision')).toBe('Cover the processing fee');
	});

	// and back again, on the same control: a decision a donor can only make once is a decision they
	// cannot correct after reading what it did to the total.
	it('puts the fee back when the donor presses the same control again', async () => {
		const card = await atReview();
		const box = card.find('.row.fee [part~="checkbox"]') as HTMLInputElement;
		press(box);

		press(box);

		expect(box.checked).toBe(true);
		expect(card.find('.row.fee .figure').textContent).toBe('+ $1.06');
		expect(card.text('.row.total .figure')).toBe('$26.06');
	});

	// a config the form cannot price the rail from is a misconfiguration, and the decision is still
	// the donor's to make: the row keeps its control and states the setting, because a switch that
	// vanished with the figure would take a choice off the card over a rate nobody typed.
	it('still draws the decision where nothing on the card can price it', async () => {
		const card = await atUnpricedReview();

		expect(card.find('.row.fee').hidden).toBe(false);
		expect(card.find('.row.fee .figure').textContent).toBe('');
		expect(card.find('.row.fee .vh').hidden).toBe(true);
		expect((card.find('.row.fee [part~="checkbox"]') as HTMLInputElement).checked).toBe(true);
		expect(card.text('.row.total .figure')).toBe('$25.00');
	});

	// 2.5.3. a donor driving this form by voice says the words they can see, so the name has to be
	// those words — which it is structurally here, the box sitting inside the label that carries
	// them. the assertion is that nothing has since been written over the top of it.
	it('names the fee control with the words printed on it, in both states', async () => {
		const card = await atReview();
		const box = card.find('.row.fee [part~="checkbox"]');

		expect(box.closest('label')?.textContent).toBe('Cover the processing fee');
		expect(box.hasAttribute('aria-label')).toBe(false);
		press(box);
		expect(box.closest('label')?.textContent).toBe('Cover the processing fee');
		expect(box.hasAttribute('aria-label')).toBe(false);
	});

	it('drops the fee line once the press is past and there is no fee to state', async () => {
		// the row is a control while the donor is on this step and a statement of the money
		// afterwards. a donor who declined leaves nothing to state, so a row carried onto the next
		// screen would be a label with an empty column beside it and a control that does nothing.
		const card = await atReview({
			ports: {
				quote: async () => ({
					paymentToken: 'pi_1',
					feeMinor: 0,
					totalMinor: 2500,
					mandate: { text: 'By clicking, you authorize the debit of your account.' }
				})
			}
		});
		press(card.find('.row.fee [part~="checkbox"]'));
		card.find('[part~="submit"]').click();
		await settle();

		expect(card.find('.row.fee').hidden).toBe(true);
	});

	it('reports a working flow through aria-busy and a live region', async () => {
		const card = await atReview();

		// and carries the flag on no control that is not working. `aria-busy="false"` is the
		// default state written out, which is what `toggleAttribute` in ./views.ts exists to keep
		// off the tree — a card at rest with the attribute on every button reads as a card that
		// decided to say so.
		expect(card.all('[part~="action"]').some((node) => node.hasAttribute('aria-busy'))).toBe(false);

		card.find('[part~="submit"]').click();

		expect(card.find('[part~="submit"]').getAttribute('aria-busy')).toBe('true');
		expect(card.find('[role="status"]').getAttribute('aria-live')).toBe('polite');
		expect(card.text('[role="status"]')).toBe('Working on your gift.');
	});

	// the two are written in the same patch, so where the flag sits decides whether the words are
	// ever heard: `aria-busy` over a live region is an instruction to hold its changes back until it
	// clears, and a region marked busy at the moment it is given the words for the wait says nothing
	// at all. the mark belongs on the interior holding the steps, which is what is actually working.
	it('keeps the live region out of the subtree it marks busy', async () => {
		const card = await atReview();
		card.find('[part~="submit"]').click();

		expect(card.text('[role="status"]')).toBe('Working on your gift.');
		expect(card.find('[role="status"]').closest('[aria-busy="true"]')).toBeNull();
		expect(card.find('.card-body').getAttribute('aria-busy')).toBe('true');
	});

	// the press spans a mint and a charge with no screen between them, and the two are different
	// news to a donor who cannot see the spinner: one is a form being submitted, the other is money
	// moving.
	it('says the charge is happening once the mint is done, not the same four words twice', async () => {
		const card = await atReview({ ports: { confirm: () => new Promise(() => {}) } });
		card.find('[part~="submit"]').click();
		await settle();

		expect(card.text('[role="status"]')).toBe('Confirming your gift with your card issuer.');
	});

	it('goes back to the details step without losing what was typed', async () => {
		const card = await atReview();
		dot(card, 2).click();

		expect(card.all('.step').map((step) => step.hidden)).toEqual([true, false, true, true]);
		expect((card.find('#email') as HTMLInputElement).value).toBe('donor@example.org');
	});
});

// three marks on the head of every numbered step: where the donor is, and the way to every other
// step they may stand on. they are the only way back through the form, so they are controls in the
// accessibility tree rather than the ornament they were — each named for the screen it stands for,
// and each drawn as available or not from the flow's own answer.
describe('the step marks', () => {
	/** the marks on whichever screen is up. */
	function dots(card: Mounted): HTMLElement[] {
		return card.all('.step:not([hidden]) .step-dot');
	}

	/** which of those marks is the filled one, in the order they are drawn. */
	function filled(card: Mounted): boolean[] {
		return dots(card).map((node) => node.classList.contains('current'));
	}

	/**
	 * what each mark is called, which is the whole of what a donor who cannot see them is told.
	 *
	 * two sources because the marks are two kinds of object: the ones a donor may press are named by
	 * the words inside them, and the one they are standing on is a `role="img"` whose children are
	 * presentational, so its name can only come from the attribute.
	 */
	function names(card: Mounted): string[] {
		return dots(card).map(
			(node) =>
				node.getAttribute('aria-label') ??
				Array.from(node.querySelectorAll('.vh'))
					.map((words) => words.textContent)
					.join('')
		);
	}

	/**
	 * which marks the card is offering as somewhere to go, in the order they are drawn.
	 *
	 * a mark is offered when it is a control the flow would take: the one for the step the donor is
	 * standing on is neither, and reads here the way an unavailable one does.
	 */
	function offered(card: Mounted): boolean[] {
		return dots(card).map(
			(node) => node.tagName === 'BUTTON' && node.getAttribute('aria-disabled') !== 'true'
		);
	}

	it('draws one mark per step and fills the one the donor is on', async () => {
		const card = await mount();

		expect(dots(card)).toHaveLength(3);
		expect(filled(card)).toEqual([true, false, false]);
	});

	it('takes the donor to the step a mark stands for', async () => {
		const card = await atReview();

		dot(card, 1).click();

		expect(card.all('.step').map((step) => step.hidden)).toEqual([false, true, true, true]);
		expect(filled(card)).toEqual([true, false, false]);
	});

	it('takes a donor forward through a step they have already completed', async () => {
		// the marks are a way through the form in both directions, which is what makes them worth
		// more than the one-step control they replaced: a donor who went back to change a figure
		// returns to the receipt without walking the screen between.
		const card = await atReview();
		dot(card, 1).click();
		dot(card, 3).click();

		expect(card.find('.step-give').hidden).toBe(false);
	});

	it('moves nothing when the mark stands for a step the donor has not earned', async () => {
		const card = await mount();

		dot(card, 3).click();

		expect(card.all('.step').map((step) => step.hidden)).toEqual([false, true, true, true]);
	});

	// the flow decides and the mark says so; the two are one expression (`stepIsReachable` in
	// ./checkout.machine.ts), so a mark a donor is offered is a mark that moves them.
	it('draws a step it will not take the donor to as unavailable', async () => {
		const card = await mount();
		withdraw(card);
		expect(offered(card)).toEqual([false, false, false]);

		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		expect(offered(card)).toEqual([false, true, false]);
	});

	it('never draws a step behind the donor as unavailable', async () => {
		const card = await atReview();

		expect(offered(card)).toEqual([true, true, false]);
	});

	/**
	 * `aria-disabled` and never the attribute, and the reason is both halves of this component.
	 *
	 * `disabled` takes a control out of the tab order and out of most announcement, which on a step
	 * indicator loses the fact that the step exists at all — a donor would be told the form has two
	 * screens on the first one and three on the last. and the machine's own header bans it outright
	 * (./checkout.machine.ts): a rendering detail bounds nothing, and the guard on the
	 * transition is what actually refuses the press.
	 */
	it('leaves an unavailable mark in the tree and in the tab order', async () => {
		const card = await mount();
		withdraw(card);

		expect(dot(card, 2).hasAttribute('disabled')).toBe(false);
		expect(dot(card, 2).getAttribute('aria-disabled')).toBe('true');
		expect(dot(card, 2).hasAttribute('tabindex')).toBe(false);
	});

	// a name that is a bare number tells a donor arriving on the control out of context nothing
	// about where it goes, and these are reached by tab from anywhere on the step.
	//
	// the one the donor is standing on is named for the screen and nothing else. it is the third
	// place one head would otherwise say the same ordinal — after the count and the heading the
	// count describes — and it is the one that carries none of its weight: `aria-current` below
	// already says this is where the donor is, and a mark saying so is reached in context or not
	// at all.
	it('names every mark for the screen it stands for and where that falls', async () => {
		const card = await atDetailsStep();

		expect(names(card)).toEqual(['Your gift, step 1 of 3', 'Your details', 'Review, step 3 of 3']);
	});

	// the one the donor is standing on is a position rather than a control: pressing it would ask
	// the flow for the screen already in front of them.
	it('draws the current step as a mark rather than as a control', async () => {
		const card = await atDetailsStep();

		expect(dot(card, 2).tagName).toBe('SPAN');
		expect(dot(card, 2).getAttribute('aria-current')).toBe('step');
		expect(dot(card, 1).tagName).toBe('BUTTON');
		expect(dot(card, 1).hasAttribute('aria-current')).toBe(false);
	});

	// a role, so that all three marks are one kind of thing to move between. the two a donor may
	// press are buttons and the third is a bare `<span>` without this: a screen reader walking the
	// card by control finds two marks on a head that draws three, and the missing one is always
	// the step the donor is on.
	it('gives the mark the donor is standing on a role of its own', async () => {
		const card = await atDetailsStep();

		expect(dot(card, 2).getAttribute('role')).toBe('img');
		expect(dot(card, 2).getAttribute('aria-label')).toBe('Your details');
		// `img` takes its name from the author and makes its children presentational, so the only
		// words inside it are the drawn number.
		expect(dot(card, 2).textContent).toBe('2');
	});

	// the design's numbered circles: the number is drawn for the eye and kept out of every name, which
	// already says the ordinal where a donor needs it.
	it('draws each step’s number in its mark and keeps it out of the mark’s name', async () => {
		const card = await atDetailsStep();
		const numbers = dots(card).map((node) => node.querySelector('.step-mark'));

		expect(numbers.map((node) => node?.textContent)).toEqual(['1', '2', '3']);
		expect(numbers.every((node) => node?.getAttribute('aria-hidden') === 'true')).toBe(true);
	});

	// the heading is where focus lands on every step change, and the words under it are the whole
	// of what says how far through that arrival is.
	//
	// `hidden` rather than visually hidden, and it is the difference between saying it once and
	// saying it twice: read as loose text as well as through the reference, browse mode announces
	// the ordinal, then the heading, then the ordinal again. a description resolves out of a hidden
	// node — the reference is what includes it
	// (https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Attributes/aria-describedby)
	// — so the words are still there for the arrival that needs them.
	it('keeps the words describing the heading, out of the tree and reachable through it', async () => {
		const card = await atDetailsStep();
		const step = card.find('.step-details');

		expect(step.querySelector('.step-count')?.hasAttribute('hidden')).toBe(true);
		expect(step.querySelector('.step-count')?.classList.contains('vh')).toBe(false);
		expect(step.querySelector('.step-count')?.textContent).toBe('Step 2 of 3');
		expect(step.querySelector('[part~="heading"]')?.getAttribute('aria-describedby')).toBe(
			step.querySelector('.step-count')?.id
		);
	});

	it('shows no marks on a takeover there is no walking back from', async () => {
		const card = await atSubmitted();

		expect(card.find('.takeover').hidden).toBe(false);
		expect(card.find('.takeover .step-dots').hidden).toBe(true);
	});
});

// Enter is how a donor who never touches a mouse finishes a text field, and the platform's own
// implicit submission is what carries it: it clicks the form's default button, which is the first
// submit button in the form in tree order
// (https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#implicit-submission).
// so what is asserted here is the shape that makes that land on the right control — one form, one
// submit button at a time, and a submission that never becomes a navigation.
describe('the Enter key', () => {
	/** the card's own form, and there is one. */
	function form(card: Mounted): HTMLFormElement {
		return card.find('form') as HTMLFormElement;
	}

	/** every control Enter could reach from a text field on the screen the card is showing. */
	function reachable(card: Mounted): HTMLElement[] {
		return card.all('button[type="submit"]');
	}

	it('cancels the submission rather than letting the card navigate', async () => {
		// the card is embedded in a page it does not own. an uncancelled submission navigates that
		// page away from itself, mid-gift, to nowhere.
		const card = await mount();
		const submission = new Event('submit', { bubbles: true, cancelable: true });
		form(card).dispatchEvent(submission);

		expect(submission.defaultPrevented).toBe(true);
	});

	it('never lets the engine report validity in words of its own', async () => {
		// the fields carry `required` and `pattern` for the sentence they choose, and a validated
		// submission answers them with a browser bubble in the browser's language, drawn over a card
		// that says what is wrong in the org's.
		const card = await mount();

		expect(form(card).hasAttribute('novalidate')).toBe(true);
	});

	it('reaches the primary of the screen on the card and nothing behind it', async () => {
		const card = await mount();
		const onAmount = reachable(card);

		expect(onAmount).toHaveLength(1);
		expect(onAmount[0]).toBe(card.find('.step:not([hidden]) [part~="action"]'));

		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		proceed(card);
		const onDetails = reachable(card);

		expect(onDetails).toHaveLength(1);
		expect(onDetails[0]).toBe(card.find('.step:not([hidden]) [part~="action"]'));
	});

	it('reaches the control that spends the money on the step that spends it', async () => {
		const card = await atReview();
		const onGive = reachable(card);

		expect(onGive).toHaveLength(1);
		expect(onGive[0]).toBe(card.find('[part~="submit"]'));
	});

	// Donate is hidden for a rail pressed in the payment box, and a hidden submit button still
	// answers Enter: the gift would be sent with nothing approved.
	it.each(['daf', 'apple_pay', 'google_pay'] as const)(
		'reaches nothing where %s is pressed in the box',
		async (method) => {
			const card = await atReview({
				config: EVERY_RAIL,
				wallets: ['apple_pay', 'google_pay'],
				method
			});

			expect(card.find('[part~="submit"]').hidden).toBe(true);
			expect(reachable(card)).toEqual([]);
		}
	);

	it('reaches the takeover control that submits the gift', async () => {
		const card = await atCorrection();

		expect(reachable(card)).toEqual([primary(card)]);
	});

	/**
	 * a `<button>` in a form is a submit button unless it says otherwise, and the marks are three of
	 * them on every step.
	 *
	 * on the review step the form's default button is Donate, so a mark left at its default type
	 * would take Enter or Space — the two keys that press a focused button — and spend the money
	 * from a control that says it navigates.
	 */
	it('never lets a mark on the step head become the button Enter reaches', async () => {
		const card = await atReview();

		expect(card.all('.step:not([hidden]) .step-dot[type="button"]')).toHaveLength(2);
		expect(reachable(card)).toEqual([card.find('[part~="submit"]')]);
	});

	it('reaches nothing on a screen whose primary is not a submission', async () => {
		// "Try again" restarts a refused gift and spends nothing, so no keystroke on the card
		// presses it.
		const card = await atSubmitted({
			ports: {
				confirm: async () => ({ kind: 'declined' as const, message: 'Your card was declined.' })
			}
		});

		expect(shows(card, '.takeover > [part~="action"]')).toBe('Try again');
		expect(reachable(card)).toEqual([]);
	});
});

// what a lightweight DOM can and cannot see about this is measured rather than assumed: it
// implements `willValidate`, `checkValidity()` and the `validity` flags on a bare input inside a
// shadow root with no form owner, which is the whole of what the message selection reads. what it
// does not do is paint, so every assertion here is about the attribute a field carries and never
// about the colour it is drawn in — the `invalid` part token is the whole of what this pool can
// hold ./views.ts to. the paint that token produces is measured in ./styles/validity.browser.spec.ts.
// hiding a step hides the control that held focus, and focus falls to the document body with
// nothing announced. over three steps that would happen twice per gift, and again on every
// takeover — so the heading of the screen that arrives takes it, which is what `tabindex="-1"` on
// each of them is for.
describe('where focus goes when the screen changes', () => {
	it('takes no focus at all on the first paint, on a page it does not own', async () => {
		const card = await mount();

		expect(card.shadow.activeElement).toBeNull();
	});

	it('lands on the heading of the step the donor advanced to', async () => {
		const card = await atDetailsStep();

		expect(card.shadow.activeElement).toBe(card.find('.step-details [part~="heading"]'));
	});

	it('lands on the heading of the step the donor went back to', async () => {
		const card = await atDetailsStep();
		dot(card, 1).click();

		expect(card.shadow.activeElement).toBe(card.find('.step:not([hidden]) [part~="heading"]'));
	});

	it('lands on the heading of a takeover the flow arrived at', async () => {
		const card = await atSubmitted();

		expect(card.shadow.activeElement).toBe(card.find('.takeover [part~="heading"]'));
	});

	// one takeover giving way to another is no screen change, and the wait after Give paints no
	// primary — the press hides the control holding the caret.
	it('lands on the heading when Give on the correction screen hands the card to the wait', async () => {
		const card = await atCorrection({ ports: { confirm: () => new Promise<never>(() => {}) } });
		primary(card).focus();
		primary(card).click();
		await settle();

		expect(card.text('.takeover [part~="heading"]')).toBe('Confirming your gift…');
		expect(card.text('.takeover .prose')).toBe('Please do not close this page.');
		expect(primary(card).hidden).toBe(true);
		expect(card.shadow.activeElement).toBe(card.find('.takeover [part~="heading"]'));
	});

	// an integrator's own component can hold the element inside a closed shadow root, where the
	// document's `activeElement` stops at that component.
	it('lands on the heading after Give with the element inside a closed shadow root', async () => {
		const outer = document.createElement('div');
		document.body.append(outer);
		const card = await atCorrection({
			parent: outer.attachShadow({ mode: 'closed' }),
			ports: { confirm: () => new Promise<never>(() => {}) }
		});
		primary(card).focus();
		primary(card).click();
		await settle();

		expect(card.text('.takeover [part~="heading"]')).toBe('Confirming your gift…');
		expect(card.shadow.activeElement).toBe(card.find('.takeover [part~="heading"]'));
	});

	// the resume boots onto a takeover and is replaced by its outcome a moment later, with the
	// caret wherever the host page left it.
	it('takes no focus when a resume’s outcome replaces the takeover it booted onto', async () => {
		let answer: () => void = () => {};
		const card = await mount({
			resume: { paymentToken: 'pi_1_secret_x' },
			ports: {
				resume: () =>
					new Promise((resolve) => {
						answer = () => resolve({ kind: 'succeeded' });
					})
			}
		});
		expect(card.text('.takeover [part~="heading"]')).toBe('Finishing your gift');
		answer();
		await settle();

		expect(card.text('.takeover [part~="heading"]')).toBe('Thank you');
		expect(card.shadow.activeElement).toBeNull();
	});

	// a resume's outcome replaces the takeover it booted onto with the caret still on the host page,
	// so nothing moves it there and the region is what says the screen changed.
	it('says the heading a resume settles on, and leaves the caret on the host page', async () => {
		const settled = {
			processing: 'Your gift is on its way.',
			awaiting_microdeposits: 'Check your bank account.',
			verification_expired: 'This gift needs to be started again.'
		} as const;
		for (const kind of ['processing', 'awaiting_microdeposits', 'verification_expired'] as const) {
			let answer: () => void = () => {};
			const card = await mount({
				resume: { paymentToken: 'pi_1_secret_x' },
				ports: {
					resume: () =>
						new Promise((resolve) => {
							answer = () => resolve({ kind });
						})
				}
			});
			const outside = document.createElement('button');
			document.body.append(outside);
			outside.focus();
			answer();
			await settle();

			expect(card.text('[role="status"]')).toBe(settled[kind]);
			expect(document.activeElement).toBe(outside);
		}
	});

	// a departure tears down a task after the disconnect (`#leaving` in ./element.ts), and an outcome
	// can land in that task: the host is off the document, and its root is the host itself.
	it('draws a resume’s outcome that lands between leaving the page and the teardown', async () => {
		let answer: () => void = () => {};
		const card = await mount({
			resume: { paymentToken: 'pi_1_secret_x' },
			ports: {
				resume: () =>
					new Promise((resolve) => {
						answer = () => resolve({ kind: 'processing' });
					})
			}
		});
		answer();
		card.host.remove();
		await settle();

		expect(card.text('.takeover [part~="heading"]')).toBe('Your gift is on its way');
	});

	// the heading is the least a screen can say. one with a sentence of its own, and the wait with
	// its, say that instead of the heading they replaced — never both.
	it('says a resume’s own ending over the heading it settles on', async () => {
		const card = await mount({
			resume: { paymentToken: 'pi_1_secret_x' },
			ports: { resume: async () => ({ kind: 'succeeded' }) }
		});
		await settle();

		expect(card.text('.takeover [part~="heading"]')).toBe('Thank you');
		expect(card.text('[role="status"]')).toBe('Your gift went through.');
	});

	it('says the refusal over the heading when the wait after Give ends in one', async () => {
		let refuse: () => void = () => {};
		const card = await atCorrection({
			ports: {
				confirm: () =>
					new Promise((resolve) => {
						refuse = () =>
							resolve({ kind: 'declined' as const, message: 'Your card was declined.' });
					})
			}
		});
		primary(card).focus();
		primary(card).click();
		await settle();
		expect(card.shadow.activeElement).toBe(card.find('.takeover [part~="heading"]'));
		refuse();
		await settle();

		expect(card.text('.takeover [part~="heading"]')).toBe('This gift was not completed');
		expect(card.text('[role="status"]')).toBe('Your card was declined.');
	});

	// a mouse press on Give focuses nothing in some engines, so the caret is still on the heading the
	// correction put it on when the wait replaces it.
	it('says the wait over its heading when Give is pressed with the caret on the heading', async () => {
		const card = await atCorrection({ ports: { confirm: () => new Promise<never>(() => {}) } });
		expect(card.shadow.activeElement).toBe(card.find('.takeover [part~="heading"]'));
		primary(card).click();
		await settle();

		expect(card.text('.takeover [part~="heading"]')).toBe('Confirming your gift…');
		expect(card.text('[role="status"]')).toBe('Confirming your gift with your card issuer.');
	});

	// the one screen change that is a whole new card. the press that asked for it took the control
	// holding focus off the page, so the caret would otherwise land on the host's own document.
	it('lands on the first step’s heading when the donor starts a second gift', async () => {
		const card = await atSubmitted();
		secondary(card).click();
		await settle();

		expect(card.shadow.activeElement).toBe(card.find('.step:not([hidden]) [part~="heading"]'));
		expect(card.shadow.activeElement?.textContent).toBe('Your gift');
	});

	// the two must not collide: a refused press changes no screen, so nothing moves focus off the
	// field the refusal put it on.
	it('leaves a refused press its own caret', async () => {
		const card = await atDetailsStep();
		proceed(card);

		expect(card.shadow.activeElement).toBe(card.find('#email'));
	});

	it('carries every step heading a tabindex, or the caret would have nowhere to land', async () => {
		const card = await mount();
		const headings = card.all('[part~="heading"]');

		expect(headings.length).toBeGreaterThan(0);
		expect(headings.every((node) => node.getAttribute('tabindex') === '-1')).toBe(true);
	});
});

// a card replaced is not a screen changed: the whole tree goes, and with it whatever node was
// holding the caret. the element takes the caret back if it already had it, and a donor's own press
// also takes one that is on nothing, or on a box around the card. a boot that a changed attribute or
// a first connection asked for moved nobody's and must not move one on a page this element does not
// own.
describe('the caret across a reboot', () => {
	/** a boot that answers once and then never again, which is what leaves a loading card up. */
	function answersOnce(): FormRuntime['loadConfig'] {
		let reads = 0;
		return async () => {
			reads += 1;
			return reads === 1 ? CONFIG : new Promise<never>(() => {});
		};
	}

	// the skeleton is hidden from the accessibility tree and a host's own placeholder is theirs to
	// word, so the wait needs a node of this element's own for the caret to land on and announce.
	it('carries the wait on a heading the caret can land on', async () => {
		const card = await mount({ loadConfig: () => new Promise(() => {}) });
		const heading = card.find('[part~="card"] h2');

		expect(heading.textContent).toBe('Loading the donation form.');
		expect(heading.getAttribute('tabindex')).toBe('-1');
		expect(heading.classList.contains('vh')).toBe(true);
		// and no `::part()` name on it. a host's own `::part(heading) { position: static }` would
		// bring a node that is meant to be heard and not seen onto the screen.
		expect(heading.hasAttribute('part')).toBe(false);
	});

	it('says the wait through the region on a boot that took no caret', async () => {
		const card = await mount({ loadConfig: () => new Promise(() => {}) });

		expect(card.shadow.activeElement).toBeNull();
		expect(card.text('[role="status"]')).toBe('Loading the donation form.');
	});

	// and never both. the caret landing on the heading announces the heading, so a copy on the
	// region is the same sentence read out twice.
	it('takes the caret onto the wait, and stays out of the region, when it held one', async () => {
		const card = await atSubmitted({ loadConfig: answersOnce() });
		secondary(card).click();

		expect(card.shadow.activeElement).toBe(card.find('[part~="card"] h2'));
		expect(card.text('[role="status"]')).toBe('Your gift went through.');
	});

	// without one, the card that cannot render is the one screen this element shows with no heading
	// on it at all, and a reader navigating by heading finds nothing where the form was. the
	// sentence is the heading rather than a heading being added above it: one node, and it reads
	// from its own content, so it needs no name of its own.
	it('heads the card that cannot render with the sentence itself', async () => {
		const card = await mount({ loadConfig: async () => ({ formId: 'frm_a8x2k9' }) });
		const heading = card.find('.unavailable');

		expect(heading.tagName).toBe('H2');
		expect(heading.getAttribute('tabindex')).toBe('-1');
		expect(card.all('.unavailable')).toHaveLength(1);
		// the fix stays behind it in reading order, and the way back behind that.
		expect(heading.nextElementSibling?.className).toBe('unavailable-fix');
		expect(card.find('.card-body > [part~="action"]').textContent).toBe('Try again');
	});

	it('takes the caret onto the card that cannot render, where the last card held it', async () => {
		let reads = 0;
		const card = await mount({
			loadConfig: async () => {
				reads += 1;
				throw new Error(reads === 1 ? 'The first read failed.' : 'The second read failed.');
			}
		});
		const retry = card.find('.card-body > [part~="action"]');
		// the press takes the node holding the caret off the page. happy-dom focuses no button that is
		// clicked, so the caret is put on it first.
		retry.focus();
		retry.click();
		await settle();

		expect(card.text('.unavailable')).toBe('The second read failed.');
		expect(card.shadow.activeElement).toBe(card.find('.unavailable'));
		// and the region stayed out of it: the caret carries the sentence on this card, so a copy
		// there would be the same refusal twice.
		expect(card.text('[role="status"]')).toBe('The first read failed.');
	});

	it('leaves a caret it never had wherever the host page put it', async () => {
		const card = await mount({ loadConfig: answersOnce() });
		card.host.setAttribute('form', 'frm_other');

		expect(card.shadow.activeElement).toBeNull();
	});
});

describe('the details step’s refusals', () => {
	it('says nothing at all until a press has asked', async () => {
		// the timing is the product decision. a donor who has not yet pressed Continue is a donor
		// mid-form, and marking the email they have not reached is the form arguing with them.
		const card = await atDetailsStep();

		expect(card.find('#email-problem').hidden).toBe(true);
		expect(card.find('#email').hasAttribute('aria-invalid')).toBe(false);
		expect(card.find('#email').getAttribute('part')).toBe('field');
	});

	// a donor tabbing past an empty box on the way to the next one is not a donor who has finished
	// with it, so leaving a box untyped marks nothing.
	it('marks nothing on a box the donor tabbed past empty', async () => {
		const card = await atDetailsStep();
		const email = card.find('#email');
		email.focus();
		email.blur();

		expect(card.find('#email-problem').hidden).toBe(true);
		expect(email.hasAttribute('aria-invalid')).toBe(false);
		expect(email.getAttribute('part')).toBe('field');
	});

	// a donor who typed into a box and left it wrong has finished with it, so the box says what is
	// wrong as the caret leaves, before any press.
	it('marks a box the donor typed into and left wrong, as the caret leaves it', async () => {
		const card = await atDetailsStep();
		const email = card.find('#email');
		email.focus();
		type(email, 'donor@');

		expect(card.find('#email-problem').hidden).toBe(true);

		email.blur();

		expect(card.find('#email-problem').hidden).toBe(false);
		expect(card.text('#email-problem')).toBe('Enter an email address like name@example.org');
		expect(email.getAttribute('part')).toBe('field invalid');
		expect(email.getAttribute('aria-invalid')).toBe('true');
		expect(email.getAttribute('aria-describedby')).toBe('email-problem');
		// and only that box: the names nobody typed into stay unmarked
		expect(card.find('#first-name-problem').hidden).toBe(true);
	});

	it('marks a box the donor typed into and emptied again, as required', async () => {
		const card = await atDetailsStep();
		const first = card.find('#first-name');
		first.focus();
		type(first, 'A');
		type(first, '');
		first.blur();

		expect(card.text('#first-name-problem')).toBe('Enter your first name');
		expect(first.getAttribute('aria-invalid')).toBe('true');
	});

	it('leaves a box the donor typed into and left right unmarked', async () => {
		const card = await atDetailsStep();
		const email = card.find('#email');
		email.focus();
		type(email, 'donor@example.org');
		email.blur();

		expect(card.find('#email-problem').hidden).toBe(true);
		expect(email.hasAttribute('aria-invalid')).toBe(false);
	});

	it('names the field it is missing rather than doing nothing when pressed', async () => {
		// the defect this pins: the press changes no snapshot, so nothing re-renders and the
		// donor sees no response to it at all.
		const card = await atDetailsStep();
		proceed(card);

		expect(card.find('#email-problem').hidden).toBe(false);
		expect(card.text('#email-problem')).toBe('Enter your email address');
		expect(card.text('#first-name-problem')).toBe('Enter your first name');
		expect(card.find('#email').getAttribute('part')).toBe('field invalid');
		expect(card.find('#email').getAttribute('aria-invalid')).toBe('true');
	});

	// the refusal is the row's own child under the box, on a row whose label stands inside the box
	// as on every other, and never a child of the label: the label holds the name alone, so the box
	// is named by its own `<label for>` and described by the refusal while that is shown. both ids
	// are in the same root as the control — an ARIA reference crosses no shadow boundary.
	it('names a refused pair box by its label and describes it with the refusal', async () => {
		const card = await atDetailsStep();
		proceed(card);

		const box = card.find('#first-name');
		const floatBox = box.closest('.ds-float-box');
		const refusal = card.find('#first-name-problem');

		expect(floatBox).not.toBeNull();
		expect(box.hasAttribute('aria-labelledby')).toBe(false);
		expect(card.text('label[for="first-name"]')).toBe('First name');
		expect(box.getAttribute('aria-describedby')).toBe('first-name-problem');
		expect(box.getAttribute('aria-errormessage')).toBe('first-name-problem');
		expect(refusal.parentElement).toBe(floatBox?.parentElement);
		expect(refusal.previousElementSibling).toBe(floatBox);
		expect(refusal.tagName).toBe('P');
		// and the box standing on its own is drawn the same way, down to the element the sentence is
		// written as: one construction, so nothing about it follows where the label went.
		expect(card.find('#email').hasAttribute('aria-labelledby')).toBe(false);
		expect(card.find('#email-problem').tagName).toBe('P');
	});

	it('stays on the step it refused rather than carrying the donor forward', async () => {
		const card = await atDetailsStep();
		proceed(card);

		expect(card.find('.step-details').hidden).toBe(false);
		expect(card.find('.step-give').hidden).toBe(true);
	});

	it('chooses the sentence from the rule the value broke', async () => {
		// `required` and `type="email"` are set from the projection and the engine says which of
		// them a value failed; the words stay ours, which is why `reportValidity()` is never
		// called — its bubble is drawn in the browser's language, not the page's.
		const card = await atDetailsStep();
		type(card.find('#email'), 'donor at example.org');
		proceed(card);

		expect(card.text('#email-problem')).toBe('Enter an email address like name@example.org');
	});

	// an id is a name inside one root, so one repeated is a description that resolves to whichever
	// node the engine finds first — the next field's refusal read out under this one.
	it('gives every field on the details and review steps an error id of its own', async () => {
		const sponsored: FormConfig = {
			...CONFIG,
			sponsor: { legalName: 'Better Giving, Inc.', ein: '12-3456789' },
			contribution: { options: [0.1, 0.15, 0.2], startsAt: 0.1 }
		};
		const card = await atDetailsStep({ config: sponsored });
		proceed(card);
		const repeated = (): string[] => {
			const ids = card.all('[id]').map((node) => node.id);
			return ids.filter((id, at) => ids.indexOf(id) !== at);
		};
		const described = (scope: string): string[][] =>
			card
				.all(`${scope} [aria-describedby]`)
				.map((node) => (node.getAttribute('aria-describedby') ?? '').split(' '));

		expect(repeated()).toEqual([]);
		const onDetails = card.all('.step-details input:not([type="checkbox"])');
		expect(onDetails.map((field) => field.getAttribute('aria-describedby'))).toEqual([
			'email-problem',
			'first-name-problem',
			'last-name-problem'
		]);
		for (const ids of described('.step-details')) {
			for (const id of ids) expect(card.all(`#${id}`)).toHaveLength(1);
		}

		type(card.find('#email'), 'donor@example.org');
		type(card.find('#first-name'), 'Ada');
		type(card.find('#last-name'), 'Lovelace');
		proceed(card);

		expect(card.find('.step-give').hidden).toBe(false);
		expect(repeated()).toEqual([]);
		for (const ids of described('.step-give')) {
			for (const id of ids) expect(card.all(`#${id}`)).toHaveLength(1);
		}
	});

	it('ties each sentence to its own field with aria-describedby', async () => {
		const card = await atDetailsStep();
		proceed(card);
		const described = card.find('#email').getAttribute('aria-describedby') ?? '';

		expect(described).toBe('email-problem');
		expect(card.find('#email').getAttribute('aria-errormessage')).toBe('email-problem');
		expect(card.find('#last-name').getAttribute('aria-describedby')).toBe('last-name-problem');
		expect(card.find('#last-name').getAttribute('aria-errormessage')).toBe('last-name-problem');
		// what it points at, rather than only that it points somewhere: an id naming a node that is
		// hidden or empty is a field a reader is told has a description and hears nothing of.
		expect(card.find(`#${described}`).hidden).toBe(false);
		expect(card.text(`#${described}`)).toBe('Enter your email address');

		type(card.find('#email'), 'donor@example.org');

		// and it is taken off with the mark, so nothing points at a sentence that has gone quiet.
		expect(card.find('#email').hasAttribute('aria-describedby')).toBe(false);
		expect(card.find('#email').hasAttribute('aria-errormessage')).toBe(false);
	});

	it('moves the caret to the first field the press was refused for', async () => {
		// a refused press that leaves the caret where it was is a donor scrolling a card looking for
		// what happened — and it must not collide with the focus a screen change moves, which is why
		// a refusal changes no screen.
		const card = await atDetailsStep();
		type(card.find('#email'), 'donor@example.org');
		proceed(card);

		expect(card.shadow.activeElement).toBe(card.find('#first-name'));
	});

	it('takes the mark off a field the moment the donor fixes it', async () => {
		const card = await atDetailsStep();
		proceed(card);
		expect(card.find('#email').getAttribute('aria-errormessage')).toBe('email-problem');
		expect(card.find('#first-name').getAttribute('aria-errormessage')).toBe('first-name-problem');

		type(card.find('#email'), 'donor@example.org');

		expect(card.find('#email-problem').hidden).toBe(true);
		expect(card.find('#email').getAttribute('part')).toBe('field');
		expect(card.find('#email').hasAttribute('aria-invalid')).toBe(false);
		expect(card.find('#email').hasAttribute('aria-errormessage')).toBe(false);
		// and leaves the ones still missing where they are.
		expect(card.find('#first-name-problem').hidden).toBe(false);
		expect(card.find('#first-name').getAttribute('aria-errormessage')).toBe('first-name-problem');

		type(card.find('#first-name'), 'Ada');

		expect(card.find('#first-name-problem').hidden).toBe(true);
		expect(card.find('#first-name').hasAttribute('aria-invalid')).toBe(false);
		expect(card.find('#first-name').hasAttribute('aria-errormessage')).toBe(false);
		expect(card.find('#last-name').getAttribute('aria-errormessage')).toBe('last-name-problem');
	});

	it('refuses a name that is only spaces, and says so on the field', async () => {
		// `required` passes on a space and the flow trims before it counts one, so without the
		// pattern this is a press refused with every field reading clean — the caret dumped
		// somewhere and nothing on the card saying why.
		const card = await atDetailsStep();
		type(card.find('#email'), 'donor@example.org');
		type(card.find('#first-name'), '   ');
		type(card.find('#last-name'), 'Lovelace');
		proceed(card);

		expect(card.find('#first-name-problem').hidden).toBe(false);
		expect(card.text('#first-name-problem')).toBe('Enter your first name');
		expect(card.find('#first-name').getAttribute('part')).toBe('field invalid');
		expect(card.shadow.activeElement).toBe(card.find('#first-name'));
		// and the control carries the same rule, so the engine refuses it too rather than leaving
		// this file as the only place the space is caught. the two are held to agreeing against a
		// real engine in ./styles/validity.browser.spec.ts.
		expect((card.find('#first-name') as HTMLInputElement).pattern).not.toBe('');
		expect((card.find('#last-name') as HTMLInputElement).pattern).not.toBe('');
	});

	it('marks what the flow refused rather than what the browser would have', async () => {
		// the two rules are not one rule, and this is the behaviour that follows from it: marking
		// from the control would put a red edge on an address the flow accepted and refuse a press
		// the flow allowed.
		//
		// the address is chosen for the engine this pool ships rather than for any browser. every
		// implementation of `type="email"` draws the line somewhere different — a lightweight DOM
		// refuses an accented domain outright, where a browser punycodes it into something it then
		// accepts, and each takes values the other does not. what is asserted below is only that
		// the two rules here disagree and that the flow's is the one that decides. a divergence a
		// real engine has, on a value a donor can type, is ./styles/validity.browser.spec.ts's to
		// measure, and it is a different value for exactly this reason.
		const card = await atDetailsStep();
		type(card.find('#email'), 'donor@exämple.de');
		type(card.find('#first-name'), 'Ada');
		type(card.find('#last-name'), 'Lovelace');
		proceed(card);

		// the premise, asserted rather than assumed: the engine and the flow disagree about it.
		expect((card.find('#email') as HTMLInputElement).checkValidity()).toBe(false);
		expect(card.find('#email-problem').hidden).toBe(true);
		expect(card.find('#email').getAttribute('part')).toBe('field');
		expect(card.find('#email').hasAttribute('aria-invalid')).toBe(false);
		// and the press was allowed: the flow's rule is the one that decided.
		expect(card.find('.step-give').hidden).toBe(false);
	});

	// one refusal, one channel. each sentence is tied to its own field and the refused press moves
	// the caret to the first of them, so arriving there is the announcement — a region saying the
	// same words in the same breath is the refusal read out twice (WCAG 4.1.3).
	it('leaves a refusal that moved the caret to the field the caret landed on', async () => {
		const card = await atDetailsStep();
		proceed(card);
		await settle();

		expect(card.shadow.activeElement).toBe(card.find('#email'));
		expect(card.find('#email').getAttribute('aria-describedby')).toBe('email-problem');
		expect(card.text('[role="status"]')).toBe('');
	});

	// the other half, and the press that has no other channel: the caret is already on the field the
	// refusal would send it to, so `focus()` announces nothing. that is every press after the first,
	// and in Safari on macOS — where a click focuses no button — a mouse donor's second press. every
	// sentence at once, the way the amount step says its own.
	it('says the refusal out loud on a press that moved no caret', async () => {
		const card = await atDetailsStep();
		proceed(card);
		await settle();

		expect(card.text('[role="status"]')).toBe('');

		proceed(card);
		await settle();

		// each sentence spoken under the label the field draws, in the order the fields are laid out:
		// a run of bare problems is "required, required" with nothing saying which box is which.
		expect(card.text('[role="status"]')).toBe(
			'Enter your email address; Enter your first name; Enter your last name'
		);
		// and the words on the card stay the field's own, with no label repeated beside its box.
		expect(card.text('#first-name-problem')).toBe('Enter your first name');
	});

	// the challenge widget hands its token over whenever it finishes, which is as likely to be the
	// instant the refusal is said as any other — and a reading that changes no field is no reason to
	// stop saying it.
	it('keeps saying the refusal through a reading that changes no field it named', async () => {
		const card = await atDetailsStep();
		proceed(card);
		proceed(card);
		await settle();

		card.token('tok_from_the_widget');
		await settle();

		expect(card.text('[role="status"]')).toBe(
			'Enter your email address; Enter your first name; Enter your last name'
		);
	});

	// and it stops saying it the moment the donor does anything but press again. a region reading
	// out the fields still to fill in while they are typing one is talking over them.
	it('goes quiet again as soon as the donor starts fixing what it named', async () => {
		const card = await atDetailsStep();
		proceed(card);
		proceed(card);
		await settle();

		expect(card.text('[role="status"]')).not.toBe('');

		type(card.find('#email'), 'donor@example.org');

		expect(card.find('#email-problem').hidden).toBe(true);
		expect(card.text('[role="status"]')).toBe('');
	});

	it('leaves the caret where the first refusal put it', async () => {
		const card = await atDetailsStep();
		proceed(card);
		const landed = card.shadow.activeElement as HTMLElement;
		let refocused = 0;
		landed.addEventListener('focus', () => (refocused += 1));

		proceed(card);

		expect(card.shadow.activeElement).toBe(landed);
		expect(refocused).toBe(0);
	});

	it('forgets a refusal the donor walked away from', async () => {
		// the marks belong to a press, and coming back to the step is not one. a donor met by an
		// email in red before they have pressed anything on this visit is a form arguing with them
		// about a field they were already going to fill in.
		const card = await atDetailsStep();
		proceed(card);

		expect(card.find('#email').getAttribute('part')).toBe('field invalid');

		dot(card, 1).click();
		proceed(card);

		expect(card.find('.step-details').hidden).toBe(false);
		expect(card.find('#email').getAttribute('part')).toBe('field');
		expect(card.find('#email-problem').hidden).toBe(true);
		expect(card.find('#email').hasAttribute('aria-invalid')).toBe(false);
	});

	it('carries the platform’s own rules on the fields it asks for', async () => {
		// the rules the projection sets do three jobs and none of them is the paint: the keyboard a
		// phone offers, the `validity` read that chooses which sentence a marked field shows, and a
		// second gate under `completePayer` (./value.ts). the attribute reaching the control is
		// what every one of them rests on.
		const card = await atDetailsStep();
		proceed(card);

		expect((card.find('#email') as HTMLInputElement).required).toBe(true);
		expect((card.find('#email') as HTMLInputElement).type).toBe('email');
		expect((card.find('#first-name') as HTMLInputElement).required).toBe(true);
		expect((card.find('#last-name') as HTMLInputElement).required).toBe(true);
	});

	// the two disclosures are ticks a donor leaves empty unless they want what each opens, so the
	// ask is its own qualification and carries no mark beside it.
	it('asks for a note and a dedication in the words alone', async () => {
		const card = await mount();

		expect(card.all('.disclosure > .check-row').map((row) => row.textContent)).toEqual([
			'Add a note',
			'Dedicate this gift'
		]);
	});
});

describe('the payment box and the press on the review step', () => {
	// the box names itself, since the provider's fields inside it are in a frame nothing here reaches.
	it('names the payment box', async () => {
		const card = await atReview();
		const box = card.find('[part~="payment"]');

		expect(box.getAttribute('role')).toBe('group');
		expect(box.getAttribute('aria-label')).toBe('Payment details');
	});

	it('does not read a second press during a charge as a refusal', async () => {
		// `quoting` projects as `working` on both sides of the press, so a guard comparing only
		// "did the step change" reads a dropped second press as a refused first one — and takes the
		// caret off whatever the donor was looking at on a card the flow is already charging.
		const card = await atReview({ ports: { quote: () => new Promise<never>(() => {}) } });
		card.find('[part~="submit"]').click();
		await settle();
		const holder = card.shadow.activeElement;
		card.find('[part~="submit"]').click();

		expect(card.find('[part~="submit"]').getAttribute('aria-busy')).toBe('true');
		expect(card.shadow.activeElement).toBe(holder);
	});
});

describe('the refusal a retried gift carries back to the payment box', () => {
	it('leaves the reason the rail gave on the box the retry lands at', async () => {
		// the defect this pins: the decline is on the takeover, `RETRY` routes back to the review
		// step, and the entry there clears the failure (`beginAttempt` in ./checkout.machine.ts) —
		// so the donor arrives at the payment box with nothing on the card saying the card was
		// refused. from where they are sitting the press did nothing.
		const card = await atSubmitted({
			ports: {
				confirm: async () => ({ kind: 'declined' as const, message: 'Your card was declined.' })
			}
		});
		primary(card).click();
		await settle();

		expect(card.find('.step-give').hidden).toBe(false);
		expect(card.find('#payment-problem').hidden).toBe(false);
		expect(card.text('#payment-problem')).toBe('Your card was declined.');
		expect(card.find('[part~="payment"]').getAttribute('aria-describedby')).toBe('payment-problem');
		// straight after the box's group: the rule in ./styles/layout.css that seats a refusal under
		// its box reaches the next sibling only.
		expect(card.find('#payment-problem').previousElementSibling).toBe(
			card.find('[part~="payment"]').closest('.group')
		);
	});

	// the node is written only on the step it belongs to, rather than written everywhere and kept
	// off the screen by the step around it being hidden. a sentence drawn on a screen nobody is
	// looking at is one `hidden` attribute away from being read out on it.
	it('writes nothing on the payment box while a takeover holds the card', async () => {
		const card = await atSubmitted({
			ports: {
				confirm: async () => ({ kind: 'declined' as const, message: 'Your card was declined.' })
			}
		});

		expect(card.text('#payment-problem')).toBe('');
		expect(card.find('#payment-problem').hidden).toBe(true);
		expect(card.find('[part~="payment"]').hasAttribute('aria-describedby')).toBe(false);
	});

	it('does not carry the reason onto the screen the second attempt succeeds on', async () => {
		// the takeover is patched from its descriptor with no node conditional on which screen is
		// painted (`paintTakeover` in ./views.ts), and the sentence carried onto the review step is
		// held to the same rule: a refusal that outlived the gift it belonged to would be a decline
		// printed under "Thank you".
		let attempts = 0;
		const card = await atSubmitted({
			ports: {
				confirm: async () => {
					attempts += 1;
					return attempts === 1
						? ({ kind: 'declined', message: 'Your card was declined.' } as const)
						: ({ kind: 'succeeded' } as const);
				}
			}
		});
		primary(card).click();
		await settle();
		card.find('[part~="submit"]').click();
		await settle();

		expect(shows(card, '.takeover [part~="heading"]')).toBe('Thank you');
		expect(shows(card, '.takeover .message')).toBe('');
		expect(card.find('#payment-problem').hidden).toBe(true);
	});

	// the ten transitions into `failed` that are not an issuer saying no. the port that mints the
	// intent rejected, so nothing here is a report about the donor's card — and a sentence in the
	// payment box would read as one, over fields they can retype all day without changing the
	// answer. it carries no `fix` either, which is why an absent one cannot be what tells the two
	// apart (`toFailure` in ./checkout.machine.ts).
	it('leaves the box silent when the gift failed for something the rail never saw', async () => {
		const card = await atReview({
			ports: {
				quote: async () => {
					throw new Error('This form is not accepting donations right now.');
				}
			}
		});
		card.find('[part~="submit"]').click();
		await settle();

		expect(shows(card, '.takeover .message')).toBe(
			'This form is not accepting donations right now.'
		);

		primary(card).click();
		await settle();

		expect(card.find('.step-give').hidden).toBe(false);
		expect(card.text('#payment-problem')).toBe('');
		expect(card.find('#payment-problem').hidden).toBe(true);
		expect(card.find('[part~="payment"]').hasAttribute('aria-describedby')).toBe(false);
	});
});

describe('the correction screen', () => {
	it('takes the whole card and leaves no step under it', async () => {
		const card = await atCorrection();
		const steps = card.all('.step');

		expect(steps.map((step) => step.hidden)).toEqual([true, true, true, false]);
	});

	// not "Confirm your gift". the donor pressed to give on the step behind this screen and believes
	// they have already confirmed; a heading that asked again reads as the form having lost the
	// press rather than as the figure having moved.
	it('names the thing that happened rather than asking for a confirmation again', async () => {
		const card = await atCorrection();

		expect(card.text('.takeover [part~="heading"]')).toBe('The total changed');
	});

	it('is the receipt, at the size the money is consented to', async () => {
		const card = await atCorrection();

		expect(card.find('[part~="summary"]').parentElement?.className).toBe('receipt-slot');
		expect(card.text('.row.total .row-label')).toBe('Charged today');
		expect(card.text('.row.total .figure')).toBe('$26.50');
	});

	it('carries the same receipt node it had on the review step', async () => {
		// the donor reads the new total in the receipt they just had, which a second block rendered
		// from the same numbers would not be.
		const card = await atReview({
			ports: { quote: async () => ({ paymentToken: 'pi_1', feeMinor: 150, totalMinor: 2650 }) }
		});
		const before = card.find('[part~="summary"]');
		card.find('[part~="submit"]').click();
		await settle();

		expect(card.find('[part~="summary"]')).toBe(before);
	});

	it('restates the authoritative total on the control that authorizes it', async () => {
		// a different verb from Donate, the press that reached here on this card gift, so this press
		// reads as consent to the new figure and not as the first press asked for again.
		const card = await atCorrection();

		expect(card.text('.takeover > [part~="submit"]')).toContain('Give $26.50');
	});

	it('draws the new total alone', async () => {
		const card = await atCorrection();

		expect(shows(card, '.row.total')).toBe('Charged today$26.50');
		expect(shows(card, '.takeover')).not.toContain('$26.06');
	});

	// always. this screen is reached only where the figure moved, so its existence is the news and
	// there is no match left for an announcement to stay quiet on.
	it('announces the change rather than leaving it to be noticed', async () => {
		const card = await atCorrection();

		expect(card.text('[role="status"]')).toBe(
			'The total changed from the one you were shown. It is now $26.50, not $26.06.'
		);
	});

	// the receipt is one node that travels, so anything inside it that only works on one screen
	// has to be taken off on the others. the flow answers no fee decision past the review step, so
	// what is left is the ledger reading of the same row: the fee as an entry in the account.
	it('carries no fee control onto a screen that could not act on one', async () => {
		const card = await atCorrection();

		expect(card.find('.fee-decision').hidden).toBe(true);
		expect(card.find('.fee-note').hidden).toBe(true);
		expect(shows(card, '.row.fee > .row-label')).toBe('Processing fee');
		expect(card.find('.row.fee .figure').textContent).toBe('+ $1.50');
	});

	it.each([
		[1, 'amount', [false, true, true, true]],
		[2, 'details', [true, false, true, true]]
	] as const)('goes back by mark %i to the %s step', async (step, _name, hidden) => {
		const card = await atCorrection();

		expect(card.find('.takeover .step-dots').hidden).toBe(false);
		expect(dot(card, step).hasAttribute('aria-disabled')).toBe(false);

		dot(card, step).click();

		expect(card.all('.step').map((node) => node.hidden)).toEqual(hidden);
	});

	it('stands on the last mark', async () => {
		const card = await atCorrection();

		expect(dot(card, 3).getAttribute('aria-current')).toBe('step');
	});

	it('puts focus on the heading of the step a mark goes back to', async () => {
		const card = await atCorrection();

		dot(card, 2).click();

		expect(card.shadow.activeElement).toBe(card.find('.step-details [part~="heading"]'));
	});

	it('takes the marks away once the corrected total is being charged', async () => {
		const card = await atCorrection({ ports: { confirm: () => new Promise(() => {}) } });
		primary(card).click();

		expect(card.find('.takeover .step-dots').hidden).toBe(true);
	});

	it('states the ongoing obligation in the same block as the first charge', async () => {
		const card = await mount({
			ports: { quote: async () => ({ paymentToken: 'pi_1', feeMinor: 150, totalMinor: 2650 }) }
		});
		press(card.all('[part~="frequency-option"] input')[1] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		proceed(card);
		type(card.find('#email'), 'donor@example.org');
		type(card.find('#first-name'), 'Ada');
		type(card.find('#last-name'), 'Lovelace');
		proceed(card);
		card.find('[part~="submit"]').click();
		await settle();

		expect(shows(card, '.receipt-note')).toBe('Then $26.50 monthly until you cancel.');
	});

	it('stays on the correction screen while the confirmation is in flight', async () => {
		// the flow collapses confirming into the same `working` a quote is, so a projection that
		// read it literally would drop the donor back onto the payment form mid-press.
		const card = await atCorrection({ ports: { confirm: () => new Promise(() => {}) } });
		primary(card).click();
		const steps = card.all('.step');

		expect(steps.map((step) => step.hidden)).toEqual([true, true, true, false]);
		expect(primary(card).getAttribute('part')).toContain('busy');
	});

	it('sets no disabled attribute on the control that authorizes the money', async () => {
		const card = await atCorrection({ ports: { confirm: () => new Promise(() => {}) } });
		primary(card).click();

		expect(card.all('[disabled]')).toEqual([]);
	});

	// the gifts a rule keyed off the estimate would have stopped on this screen forever: a donor
	// charged the total in the receipt is a donor with nothing to correct, however that figure was
	// arrived at — and declining the fee is the ordinary way to arrive at one with no estimate
	// behind it.
	it('is never reached where the charge is the figure the donor pressed', async () => {
		const matched = await atSubmitted();
		const declined = await atReview({
			ports: { quote: async () => ({ paymentToken: 'pi_1', feeMinor: 0, totalMinor: 2500 }) }
		});
		press(declined.find('.row.fee [part~="checkbox"]'));
		declined.find('[part~="submit"]').click();
		await settle();

		expect(matched.text('.takeover [part~="heading"]')).toBe('Thank you');
		expect(declined.text('.takeover [part~="heading"]')).toBe('Thank you');
	});
});

describe('the mandate', () => {
	const MANDATE = {
		paymentToken: 'pi_1',
		feeMinor: 106,
		totalMinor: 2606,
		mandate: { text: 'By clicking, you authorize the debit of your account.' }
	};

	it('renders the provider’s own wording, verbatim', async () => {
		const card = await atSubmitted({ ports: { quote: async () => MANDATE } });

		expect(card.text('.mandate')).toBe('By clicking, you authorize the debit of your account.');
	});

	it('names the act as an authorization rather than as a gift', async () => {
		const card = await atSubmitted({ ports: { quote: async () => MANDATE } });

		expect(card.text('.takeover > [part~="submit"]')).toContain('Authorize $26.06');
		// the provider's wording above it says what the press permits, so nothing under it does again.
		const under = [...card.shadow.querySelectorAll('.takeover > [part~="submit"] ~ *')]
			.flatMap((node) => [node, ...node.querySelectorAll('*')])
			.filter((node) => node.childElementCount === 0 && node.closest('[hidden]') === null);
		expect(under.map((node) => node.textContent).join('')).toBe('');
	});

	it('never gates the control on having scrolled the wording', async () => {
		// the provider requires the wording be displayed beside an affirmative act, and pressing
		// the button is that act. requiring a scroll first is a keyboard trap.
		const card = await atSubmitted({ ports: { quote: async () => MANDATE } });

		expect(card.all('[disabled]')).toEqual([]);
		expect(card.find('.mandate').getAttribute('tabindex')).toBe('0');
	});

	// the tab stop above is what makes this necessary. a focusable `<div>` is a generic with no name,
	// so a keyboard donor lands in the one block on the card they are being asked to agree to and
	// hears nothing at all. `group` rather than `region`: a region is a landmark, and this component
	// is inside somebody else's page
	// (https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Reference/Roles/group_role).
	it('names the wording well that the caret can land in', async () => {
		const card = await atSubmitted({ ports: { quote: async () => MANDATE } });
		const well = card.find('.mandate');

		expect(well.getAttribute('role')).toBe('group');
		expect(well.getAttribute('aria-label')).toBe('Payment authorization');
	});

	// the wait after Authorize is the same takeover with no primary, so the press hides the control
	// holding the caret.
	it('puts the caret on the heading when Authorize hands the card to the wait', async () => {
		const card = await atSubmitted({
			ports: { quote: async () => MANDATE, confirm: () => new Promise<never>(() => {}) }
		});
		primary(card).focus();
		primary(card).click();
		await settle();

		expect(card.text('.takeover [part~="heading"]')).toBe('Confirming your gift…');
		expect(card.text('.takeover .prose')).toBe('Please do not close this page.');
		expect(primary(card).hidden).toBe(true);
		expect(card.shadow.activeElement).toBe(card.find('.takeover [part~="heading"]'));
	});

	it.each([
		[1, [false, true, true, true]],
		[2, [true, false, true, true]]
	] as const)(
		'goes back by mark %i, the only way off besides authorizing',
		async (step, hidden) => {
			const card = await atSubmitted({ ports: { quote: async () => MANDATE } });
			expect(dot(card, 3).getAttribute('aria-current')).toBe('step');
			expect(secondary(card).hidden).toBe(true);

			dot(card, step).click();

			expect(card.all('.step').map((node) => node.hidden)).toEqual(hidden);
		}
	);
});

describe('the verification screens', () => {
	const deadline = 1_700_000_000_000 + 10 * 24 * 60 * 60 * 1000;
	const awaiting = {
		confirm: async () => ({ kind: 'awaiting_microdeposits' as const, expiresAt: deadline })
	};

	afterEach(() => {
		vi.useRealTimers();
	});

	it('states the deadline as a date rather than as a window', async () => {
		// the donor may read this page days after it was painted, by which point "within 10 days"
		// names nothing they can check.
		const card = await atSubmitted({ ports: awaiting });

		expect(shows(card, '.takeover .attention')).toMatch(/\b20\d{2}\b/);
		expect(shows(card, '.takeover .attention')).not.toMatch(/\bdays\b/);
	});

	it('keeps the receipt in future tense and says nothing has been taken', async () => {
		const card = await atSubmitted({ ports: awaiting });

		expect(card.text('.row.total .row-label')).toBe('To be charged');
		expect(shows(card, '.receipt-note')).toBe('Nothing has been charged yet.');
		expect(card.text('.row.total .figure')).toBe('$26.06');
	});

	it('reads as a task rather than as a failure', async () => {
		const card = await atSubmitted({ ports: awaiting });

		expect(card.text('.takeover [part~="heading"]')).toBe('Check your bank account');
		expect(card.find('.message').hidden).toBe(true);
	});

	it('says the window closing to a donor whose caret is on the heading', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true, now: deadline - 1000 });
		const card = await atSubmitted({ ports: { ...awaiting, now: () => Date.now() } });
		expect(card.shadow.activeElement).toBe(card.find('.takeover [part~="heading"]'));
		await vi.advanceTimersByTimeAsync(1000);

		expect(card.text('.takeover [part~="heading"]')).toBe('This gift needs to be started again');
		expect(card.text('[role="status"]')).toBe('This gift needs to be started again.');
	});

	it('offers a fresh start once the window has closed', async () => {
		const card = await atSubmitted({
			ports: { confirm: async () => ({ kind: 'verification_expired' as const }) }
		});

		expect(shows(card, '.takeover > [part~="action"]')).toBe('Start again');

		primary(card).click();
		const steps = card.all('.step');

		expect(steps.map((step) => step.hidden)).toEqual([true, true, false, true]);
	});
});

describe('the endings', () => {
	it('thanks the donor and keeps the record of what happened', async () => {
		const card = await atSubmitted();

		expect(card.text('.takeover [part~="heading"]')).toBe('Thank you');
		expect(card.text('.takeover .prose')).toBe('Acme Relief Fund has your gift.');
		expect(card.text('.takeover .prose')).not.toContain('A receipt is on its way');
		expect(card.find('.receipt-slot').hidden).toBe(false);
		expect(card.text('.row.total .row-label')).toBe('Charged today');
		// the only ending with a way back to the first step. it is the quiet control, because this
		// donor is owed no act — the loud one on the two recovery screens is a repair.
		expect(shows(card, '.takeover > .foot > button')).toBe('Back to start');
		expect(primary(card).hidden).toBe(true);
	});

	it('promises no receipt when the config says false', async () => {
		const card = await atSubmitted({ config: { ...CONFIG, receipts: false } });

		expect(card.text('.takeover [part~="heading"]')).toBe('Thank you');
		expect(card.text('.takeover .prose')).toBe('Acme Relief Fund has your gift.');
		expect(card.text('.takeover .prose')).not.toContain('A receipt is on its way');
	});

	it('says a receipt is on its way when the config promises one', async () => {
		const card = await atSubmitted({ config: { ...CONFIG, receipts: true } });

		expect(card.text('.takeover [part~="heading"]')).toBe('Thank you');
		expect(card.text('.takeover .prose')).toBe(
			'A receipt is on its way to your email. Acme Relief Fund has your gift.'
		);
		expect(card.text('[role="status"]')).toBe('Your gift went through.');
	});

	it('starts a second gift on an empty form rather than on the last one', async () => {
		// the way back is a fresh boot rather than a state on the flow: a payment provider's own
		// fields still hold the card the donor entered and the challenge token is spent, and only a
		// boot rebuilds either. it is also why nothing is carried over — this form is embedded on
		// pages nobody here can see, including shared ones, and a name and email left on the screen
		// belong to the donor who has already gone.
		const card = await mount();
		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		type(card.find('#amount-entry'), '25');
		proceed(card);
		type(card.find('#email'), 'donor@example.org');
		type(card.find('#first-name'), 'Ada');
		type(card.find('#last-name'), 'Lovelace');
		proceed(card);
		card.find('[part~="submit"]').click();
		await settle();
		// the gift landed, rather than any other ending: this control is on one screen only.
		expect(card.text('.takeover [part~="heading"]')).toBe('Thank you');

		secondary(card).click();
		await settle();

		expect(card.all('.step').map((step) => step.hidden)).toEqual([false, true, true, true]);
		// the free entry is never written from the projection, so a figure that survived a rebuilt
		// card would be the last donor's amount on this one's form.
		expect((card.find('#amount-entry') as HTMLInputElement).value).toBe('');
		expect((card.find('#email') as HTMLInputElement).value).toBe('');
		expect(card.find('.receipt-slot').hidden).toBe(true);
	});

	it('keeps the sentence a refusal carried', async () => {
		const card = await atSubmitted({
			ports: {
				confirm: async () => ({ kind: 'declined' as const, message: 'Your card was declined.' })
			}
		});

		expect(shows(card, '.takeover .message')).toBe('Your card was declined.');
		expect(shows(card, '.takeover > [part~="action"]')).toBe('Try again');
	});

	// one sentence, delivered once, and the region is the channel it goes down. the node on the card
	// carries no `role="alert"` of its own: a refusal announced from both is the same decline read
	// out twice to the donor least able to skip past it.
	it('says a refusal through the region rather than a live region of its own', async () => {
		const card = await atSubmitted({
			ports: {
				confirm: async () => ({ kind: 'declined' as const, message: 'Your card was declined.' })
			}
		});

		expect(card.text('[role="status"]')).toBe('Your card was declined.');
		expect(card.shadow.querySelectorAll('[role="alert"]')).toHaveLength(0);
	});

	// the two screens below are why the region rather than the card carries it: both are reached
	// from a takeover rather than from a numbered step, so the screen does not change, the caret does
	// not move, and the heading whose text is replaced under an already-focused node is announced to
	// nobody.
	it('says a decline that answered the correction screen', async () => {
		const card = await atCorrection({
			ports: {
				confirm: async () => ({ kind: 'declined' as const, message: 'Your card was declined.' })
			}
		});
		primary(card).click();
		await settle();

		expect(shows(card, '.takeover .message')).toBe('Your card was declined.');
		expect(card.text('[role="status"]')).toBe('Your card was declined.');
	});

	it('says a decline that answered the mandate', async () => {
		const card = await atSubmitted({
			ports: {
				quote: async () => ({
					paymentToken: 'pi_1',
					feeMinor: 106,
					totalMinor: 2606,
					mandate: { text: 'By clicking, you authorize the debit of your account.' }
				}),
				confirm: async () => ({
					kind: 'declined' as const,
					message: 'Your bank refused the debit.'
				})
			}
		});
		primary(card).click();
		await settle();

		expect(shows(card, '.takeover .message')).toBe('Your bank refused the debit.');
		expect(card.text('[role="status"]')).toBe('Your bank refused the debit.');
	});

	it('empties the refusal on the way out, so no later screen carries the last one’s', async () => {
		// the takeover is one section patched per screen, so a sentence left on it is a decline
		// rendered under the words of whatever the donor reached next.
		const card = await atSubmitted({
			ports: {
				confirm: async () => ({ kind: 'declined' as const, message: 'Your card was declined.' })
			}
		});
		const message = card.find('.takeover .message');
		primary(card).click();

		expect(message.textContent).toBe('');
		expect(message.hidden).toBe(true);
	});

	it('offers nothing to press where nobody can say whether the money moved', async () => {
		// a confirmation with no answer leaves an intent that may have succeeded, and what became of
		// it is settled by the webhook rather than by this page. an ending with a control on it is a
		// donor asked to chase an answer that is already on its way to them.
		const card = await atSubmitted({
			ports: {
				confirm: async () => ({ kind: 'indeterminate' as const }),
				resume: async () => ({ kind: 'indeterminate' as const })
			}
		});

		expect(card.text('.takeover [part~="heading"]')).toBe('Still confirming your gift');
		expect(primary(card).hidden).toBe(true);
		expect(secondary(card).hidden).toBe(true);
	});

	// the two endings are not the same news, and the heading is the whole of what most donors read.
	// headed like the gift that landed, an outcome nobody here can vouch for is a completion the
	// donor believes in — and the only correction they ever get is an email that may not come.
	it('heads an outcome nobody can vouch for differently from one that landed', async () => {
		const landed = await atSubmitted();
		const unknown = await atSubmitted({
			ports: {
				confirm: async () => ({ kind: 'indeterminate' as const }),
				resume: async () => ({ kind: 'indeterminate' as const })
			}
		});

		expect(landed.text('.takeover [part~="heading"]')).toBe('Thank you');
		expect(unknown.text('.takeover [part~="heading"]')).toBe('Still confirming your gift');
	});

	it('claims no receipt on a gift nothing here knows landed', async () => {
		// deliberately weaker than a gift that landed. nothing on this path read an outcome, so the
		// copy names what was sent and who will write, and makes no claim that the money moved.
		const card = await atSubmitted({
			ports: {
				confirm: async () => ({ kind: 'indeterminate' as const }),
				resume: async () => ({ kind: 'indeterminate' as const })
			}
		});
		const body = shows(card, '.takeover .prose');

		expect(body).toContain('sent to your card issuer for confirmation');
		expect(body).toContain('will email you when it goes through');
		expect(body).toContain('charge you a second time');
		expect(body).not.toContain('receipt');
	});

	it('says who is deciding and offers nothing to press', async () => {
		const card = await atSubmitted({
			ports: { confirm: async () => ({ kind: 'redirecting' as const }) }
		});

		expect(card.text('.takeover [part~="heading"]')).toBe('Continue with your card issuer');
		expect(card.find('.takeover > [part~="action"]').hidden).toBe(true);
		// a gift is in flight here, and a start-over beside it is a donor who thinks it failed
		// paying twice.
		expect(secondary(card).hidden).toBe(true);
	});

	it('separates money in flight from money received', async () => {
		// an ACH debit can still fail after it is accepted, so "thank you, it is done" is a claim
		// the webhook has not made yet.
		const card = await atSubmitted({
			ports: { confirm: async () => ({ kind: 'processing' as const }) }
		});

		expect(card.text('.takeover [part~="heading"]')).toBe('Your gift is on its way');
		expect(card.text('.row.total .row-label')).toBe('To be charged');
		expect(secondary(card).hidden).toBe(true);
	});
});

// every screen a donor waits under, on each rail a gift can be committed to and on the page that
// was handed none. asserted rail by rail rather than once, because a sentence hard-coded to one of
// them passes any single reading of it — and a donor who pressed PayPal being told to continue at
// their bank is the defect these cases exist for.
describe('the waiting screens, per rail', () => {
	/** the cold return: a page handed a payment token and nothing else, with no payer of its own. */
	async function atColdResume(outcome: 'redirecting' | 'processing' | 'indeterminate') {
		const card = await mount({
			resume: { paymentToken: 'pi_1_secret_x' },
			ports: {
				resume: async () => ({ kind: outcome }),
				confirm: async () => ({ kind: outcome })
			}
		});
		await settle();
		return card;
	}

	it('names where the donor was sent, and asks them to stay put wherever that is', async () => {
		const bank = await atSubmittedOn('ach', {
			ports: { confirm: async () => ({ kind: 'redirecting' as const }) }
		});
		expect(bank.text('.takeover [part~="heading"]')).toBe('Continue at your bank');
		expect(shows(bank, '.takeover .prose')).toContain('Your bank is checking this payment.');

		const card = await atSubmittedOn('card', {
			ports: { confirm: async () => ({ kind: 'redirecting' as const }) }
		});
		expect(card.text('.takeover [part~="heading"]')).toBe('Continue with your card issuer');
		expect(shows(card, '.takeover .prose')).toContain('Your card issuer is checking this payment.');

		const paypal = await atSubmittedOn('paypal', {
			ports: { confirm: async () => ({ kind: 'redirecting' as const }) }
		});
		expect(paypal.text('.takeover [part~="heading"]')).toBe('Continue in PayPal');
		expect(shows(paypal, '.takeover .prose')).toContain('PayPal is checking this payment.');

		const venmo = await atSubmittedOn('venmo', {
			ports: { confirm: async () => ({ kind: 'redirecting' as const }) }
		});
		expect(venmo.text('.takeover [part~="heading"]')).toBe('Continue in Venmo');

		const cold = await atColdResume('redirecting');
		expect(cold.text('.takeover [part~="heading"]')).toBe('Continue with this payment');
		expect(shows(cold, '.takeover .prose')).toContain('This payment is being checked.');

		// the one sentence that is the same on all of them, and the reason it is: wherever the donor
		// was sent, this page is what they come back to.
		for (const screen of [bank, card, paypal, venmo, cold]) {
			expect(shows(screen, '.takeover .prose')).toContain(
				'Keep this window open until you are sent back.'
			);
		}
	});

	it('promises business days on the bank rail and on no other', async () => {
		const bank = await atSubmittedOn('ach', {
			ports: { confirm: async () => ({ kind: 'processing' as const }) }
		});
		expect(shows(bank, '.takeover .prose')).toContain(
			'Bank transfers usually take 4 to 5 business days to settle.'
		);
		expect(bank.text('.row.total .row-label')).toBe('To be charged');

		// a PayPal approval is not a transfer and carries no schedule this deployment could keep —
		// and it is that rail's ordinary ending rather than its rare one, because the browser never
		// captures on it (`outcomeOfTermination` in ./embed/paypal.ts).
		const paypal = await atSubmittedOn('paypal', {
			ports: { confirm: async () => ({ kind: 'processing' as const }) }
		});
		expect(shows(paypal, '.takeover .prose')).toContain(
			'PayPal has your approval and the payment has not finished clearing.'
		);

		const venmo = await atSubmittedOn('venmo', {
			ports: { confirm: async () => ({ kind: 'processing' as const }) }
		});
		expect(shows(venmo, '.takeover .prose')).toContain('Venmo has your approval');

		const card = await atSubmittedOn('card', {
			ports: { confirm: async () => ({ kind: 'processing' as const }) }
		});
		expect(shows(card, '.takeover .prose')).toContain('This payment has not finished clearing.');

		const cold = await atColdResume('processing');

		for (const screen of [paypal, venmo, card, cold]) {
			expect(shows(screen, '.takeover .prose')).not.toContain('business days');
		}
		// every rail still says the money has not landed, which is why this screen is not the
		// thank-you.
		for (const screen of [bank, paypal, venmo, card, cold]) {
			expect(shows(screen, '.takeover .prose')).toContain('has been told your gift is coming');
		}
	});

	it('names who is still holding a gift nobody read the outcome of', async () => {
		const unanswered = { confirm: async () => ({ kind: 'indeterminate' as const }) };
		const bank = await atSubmittedOn('ach', {
			ports: { ...unanswered, resume: async () => ({ kind: 'indeterminate' as const }) }
		});
		const venmo = await atSubmittedOn('venmo', {
			ports: { ...unanswered, resume: async () => ({ kind: 'indeterminate' as const }) }
		});
		const card = await atSubmittedOn('card', {
			ports: { ...unanswered, resume: async () => ({ kind: 'indeterminate' as const }) }
		});
		const cold = await atColdResume('indeterminate');

		expect(shows(bank, '.takeover .prose')).toContain('sent to your bank for confirmation');
		expect(shows(venmo, '.takeover .prose')).toContain('sent to Venmo for confirmation');
		expect(shows(card, '.takeover .prose')).toContain('sent to your card issuer for confirmation');
		// a cold return has no rail to name, so it names none rather than the wrong one.
		expect(shows(cold, '.takeover .prose')).toContain('Your gift has been sent for confirmation.');

		for (const screen of [bank, venmo, card, cold]) {
			expect(screen.text('.takeover [part~="heading"]')).toBe('Still confirming your gift');
			expect(shows(screen, '.takeover .prose')).toContain(
				'Nothing here will charge you a second time.'
			);
		}
	});

	// straight from the review step the caret arrives on the heading, and arriving reads it. the
	// region saying the same words again is the heading twice.
	it('leaves the heading to the caret that arrives on it', async () => {
		const kinds = ['processing', 'awaiting_microdeposits', 'redirecting'] as const;
		for (const kind of kinds) {
			// read before the next card mounts, which drops the caret (`dropCaret`).
			const card = await atSubmittedOn('ach', { ports: { confirm: async () => ({ kind }) } });

			expect(card.shadow.activeElement).toBe(card.find('.takeover [part~="heading"]'));
			expect(card.text('[role="status"]')).toBe('');
		}
	});

	// after the correction the wait has put the caret on the heading, and a heading's words replaced
	// under a caret already on it are not read again.
	it('says a heading replaced under the caret, in the heading’s own words', async () => {
		const settled = {
			processing: 'Your gift is on its way.',
			awaiting_microdeposits: 'Check your bank account.',
			redirecting: 'Continue with your card issuer.'
		} as const;
		for (const kind of ['processing', 'awaiting_microdeposits', 'redirecting'] as const) {
			const card = await atCorrection({ ports: { confirm: async () => ({ kind }) } });
			primary(card).focus();
			primary(card).click();
			await settle();

			expect(card.shadow.activeElement).toBe(card.find('.takeover [part~="heading"]'));
			expect(card.text('[role="status"]')).toBe(settled[kind]);
		}
	});

	it('says who is being asked, in the one sentence a donor hears rather than reads', async () => {
		const held = { confirm: () => new Promise<never>(() => {}) };
		const bank = await atSubmittedOn('ach', { ports: held });
		const paypal = await atSubmittedOn('paypal', { ports: held });
		const card = await atSubmittedOn('card', { ports: held });

		expect(bank.text('[role="status"]')).toBe('Confirming your gift with your bank.');
		expect(paypal.text('[role="status"]')).toBe('Confirming your gift with PayPal.');
		expect(card.text('[role="status"]')).toBe('Confirming your gift with your card issuer.');
	});

	// the two outcomes only the bank rail reaches: `outcomeOfTermination` in ./embed/paypal.ts
	// returns neither. so neither screen is worded off the rail, and asserting that is what stops a
	// later pass making them rail-generic and losing the bank's words.
	it('leaves the microdeposit and expired screens the same words on every rail', async () => {
		const said: string[] = [];
		for (const rail of ['ach', 'paypal'] as const) {
			const verifying = await atSubmittedOn(rail, {
				ports: { confirm: async () => ({ kind: 'awaiting_microdeposits' as const }) }
			});
			const expired = await atSubmittedOn(rail, {
				ports: { confirm: async () => ({ kind: 'verification_expired' as const }) }
			});
			said.push(shows(verifying, '.takeover .prose'), shows(expired, '.takeover .prose'));
		}

		expect(said[0]).toBe(
			'Two small deposits are on their way to your account. They usually arrive in 1 to 2 business days. Enter the amounts using the link in the email from Acme Relief Fund to finish your gift.'
		);
		expect(said[1]).toContain('The window for verifying your bank account has closed');
		expect(said.slice(2)).toEqual(said.slice(0, 2));
	});
});

describe('the resume', () => {
	it('shows a donor back from their bank what is happening, never an empty form', async () => {
		// the worst frame this component could paint: a blank donation form in front of somebody
		// who has already paid, on the org's own page.
		const card = await mount({
			resume: { paymentToken: 'pi_1_secret_x' },
			ports: { resume: () => new Promise(() => {}) }
		});

		expect(card.all('.step').map((step) => step.hidden)).toEqual([true, true, true, false]);
		expect(card.text('.takeover [part~="heading"]')).toBe('Finishing your gift');
		expect(card.text('.takeover .prose')).toBe(
			'We are checking what happened with your payment. This takes a moment.'
		);
	});
});

describe('the card carries no identity of its own', () => {
	// the form is rendered inside the organisation's own site, in that site's own context and
	// credibility, so restating who is asking is a block a donor has already read on the page
	// around the card. the org's registered name and tax number are still required to serve a form
	// and are still printed on the receipt (packages/app/src/lib/server/org/receipt-fields.ts) —
	// what went is the card's copy of them.
	it('names no organisation, tax number or tax status on the screen taking the money', async () => {
		const card = await atDetailsStep();
		const drawn = card.text('[part~="card"]');

		expect(drawn).not.toContain('12-3456789');
		expect(drawn).not.toContain('EIN');
		// the config carries the statement and the card draws it nowhere.
		expect(drawn).not.toContain(CONFIG.deductibilityStatement);
		expect(drawn).not.toContain('501(c)');
	});

	// the tag the footer was a `<div>` for is still the trap the `<form>` below it answers: a
	// `<footer>` with no sectioning ancestor is a `contentinfo` landmark wherever it is written,
	// shadow root included, and this card is dropped into pages that have a footer of their own.
	it('adds no landmark to the page it is embedded in', async () => {
		const card = await atDetailsStep();

		expect(card.all('footer')).toEqual([]);
	});
});

describe('the stylesheets', () => {
	// comments stripped before any of this is scanned. these two files explain their own rules at
	// length — including the words `transition`, `animation` and `!important`, each written to say
	// there isn't one — so a scan of the raw text asserts against the prose rather than against
	// what the browser is handed.
	//
	// what a comment is, is stated once. the length sweep below blanks these same spans rather than
	// removing them, and two answers to that question is how one case comes to sweep text no other
	// case in this block is reading.
	const COMMENT = /\/\*[\s\S]*?\*\//g;
	const declarations = (sheet: string) => sheet.replace(COMMENT, '');
	const still = `${declarations(partStyles)}\n${declarations(seamStyles)}\n${declarations(layoutStyles)}`;
	const moving = declarations(motionStyles);
	const css = `${still}\n${moving}`;
	// the two sheets the card's own three do not cover: the unit panel's (./unit-panel.ts) and the
	// payment rows' (./embed/rows.ts). they are adopted into shadow roots of their own rather than
	// into the card's, which is why they are not in `css` above — and why a token spent only in one
	// of them is still a token this element spends.
	const adopted = `${css}\n${declarations(unitStyles)}\n${declarations(rowStyles)}`;
	// kept out of `css` above rather than folded into it: the token file is where every colour
	// literal in this component is authored, so a sheet holding the ramp cannot be swept by the
	// case below that refuses one.
	const tokenSheet = declarations(tokenStyles);

	// the length half of the colour sweep below, and it cannot read `declarations` above: a
	// deliberate literal says so in a `raw-length-ok:` note, and a note is a comment — a sweep over
	// stripped text is one that cannot see its own exceptions. so the comment is blanked to spaces
	// instead, which leaves every line its number and its columns.
	//
	// a `url()` value is blanked the same way. what is inside the one this component writes is a
	// drawing in its own viewBox — coordinates along a path, and a percent-encoded `<` that reads
	// as a number followed by a letter — and none of it is a length the sheet spends.
	const blankOut = (span: string) => span.replace(/[^\n]/g, ' ');
	const blanked = (sheet: string) =>
		sheet.replace(COMMENT, blankOut).replace(/url\((?:[^()]|\([^()]*\))*\)/g, blankOut);

	// a number carrying a unit, whatever that unit is, less the few that are not a length. the
	// match is written this way round on purpose: a list of units to catch is a list a unit nobody
	// thought of walks straight past — `svh` beside the `dvh` these sheets already write, `vmin`,
	// `cqw`, `pt` — and no such list ever closes. a list of what to let past does close, and
	// anything outside it fails until somebody says why it should not.
	const NUMBERED = /(?<![\w.#-])-?\d*\.?\d+(%|[a-zA-Z]+)(?![\w-])/g;
	// `%`, `fr`, `cqi` and `lh` are each a share of something the rule already has — the box's own
	// width, the grid's free space, the line's own height — rather than a size taken off a scale,
	// which ./styles/parts.css's header states from the other side. `deg` is an angle and `s` and
	// `ms` are time, and none of the three is a kind of length.
	//
	// letting a duration past here is not letting it past: it is refused by name below, in the
	// sheets that have no duration case of their own. a gate reporting one as a raw length names
	// the wrong thing at the rule it stopped, and a reader sent looking for a scale that was never
	// the problem is a reader the gate has cost rather than saved.
	const NOT_A_LENGTH = new Set(['%', 'fr', 'cqi', 'lh', 'deg', 's', 'ms']);

	// a number carrying a time unit, swept the same way and reported under its own noun. no note
	// excuses one and there is no marker that could: a duration is where reduced motion collapses
	// (./styles/tokens.css re-points `--_dur-*` under `reduce`), so a literal one is a rule that
	// goes on moving for a reader who asked for none — which is a decision nobody gets to take at
	// a single rule.
	const DURATION = /(?<![\w.#-])-?\d*\.?\d+m?s(?![\w-])/g;

	const rawDurations = (name: string, sheet: string) =>
		blanked(sheet)
			.split('\n')
			.flatMap((line, i) =>
				[...line.matchAll(DURATION)].map(([value]) => `${name}:${i + 1} ${value} — ${line.trim()}`)
			);

	// a note has to open the comment line it is written on — after the `/*` that starts the comment,
	// or after the `*` that continues one. both sheet headers name the marker inside a sentence,
	// and a mention of it is not a grant of it.
	const LENGTH_OK = /(?:^|\/\*+)[\s*]*raw-length-ok:/;

	// every raw length a sheet writes, as `file:line value — rule`, less the ones a note excuses.
	// a note excuses the declaration it stands in rather than one line of it: a value wrapped over
	// several lines is one decision, and a note per wrapped line would be three notes for one
	// length.
	const rawLengths = (name: string, sheet: string) => {
		const raw = sheet.split('\n');
		const stripped = blanked(sheet).split('\n');
		const excused = (at: number) => {
			// back to the first line of the declaration the length is written in.
			let start = at;
			while (
				start > 0 &&
				!/[;{}]\s*$/.test(stripped[start - 1] ?? '') &&
				(stripped[start - 1] ?? '').trim() !== ''
			)
				start -= 1;
			for (let i = start; i <= at; i++) if (LENGTH_OK.test(raw[i] ?? '')) return true;
			// then up through the comment standing directly above it. a comment line is blank once
			// blanked and its raw line is not, which is what stops the walk at an empty line rather
			// than carrying a note down from wherever one was last written.
			for (let i = start - 1; i >= 0; i--) {
				if ((stripped[i] ?? '').trim() !== '' || (raw[i] ?? '').trim() === '') return false;
				if (LENGTH_OK.test(raw[i] ?? '')) return true;
			}
			return false;
		};

		return stripped.flatMap((line, i) => {
			const found = [...line.matchAll(NUMBERED)].filter(
				([, unit]) => !NOT_A_LENGTH.has(unit ?? '')
			);
			if (found.length === 0 || excused(i)) return [];
			return found.map(([value]) => `${name}:${i + 1} ${value} — ${line.trim()}`);
		});
	};

	it('reads no length or duration inside a hyphenated name, and still reads a negative one', () => {
		const sheet = '.a { gap: var(--gap-1px); transition: var(--fade-2s); margin: -4px; }';
		expect(rawLengths('sheet', sheet)).toEqual([`sheet:1 -4px — ${sheet}`]);
		expect(rawDurations('sheet', sheet)).toEqual([]);
	});

	// every absence below is checked against a non-empty string first. vitest replaces a CSS
	// import with `''` unless `css: true` is set on the pool, and an assertion that a stylesheet
	// contains no colour literal passes perfectly against nothing at all.
	it('is scanning the stylesheets rather than four empty strings', async () => {
		expect(still.length).toBeGreaterThan(1000);
		expect(moving.length).toBeGreaterThan(500);
		expect(tokenSheet.length).toBeGreaterThan(1000);
	});

	it('declares no transition and no animation outside the motion sheet', async () => {
		// a reflow here is a host resizing their own layout, and animating two columns into one
		// produces a scramble that reads as a defect rather than as feedback. everything that does
		// move is in one file, so what may move is one file's worth of reading.
		expect(still.length).toBeGreaterThan(1000);
		expect(still).not.toMatch(/\btransition\b/);
		expect(still).not.toMatch(/\banimation\b/);
	});

	it('animates nothing a container query changes and nothing that resizes the card', async () => {
		// the two rules the motion sheet exists under: a reflow the host caused must not be
		// animated, and the card must never change its own height inside a page it cannot see. the
		// receipt's growth and the press feedback both use `scale`, which paints without reflowing.
		const animated = moving.match(/(?:transition|animation)(?:-property)?:[^;]*/g) ?? [];

		expect(animated.length).toBeGreaterThan(0);
		expect(
			animated
				.filter((rule) =>
					/\b(grid-template-columns|display|order|width|height|block-size|inline-size|font-size|padding|margin)\b/.test(
						rule
					)
				)
				.map((rule) => rule.replace(/\s+/g, ' '))
		).toEqual([
			// the disclosure is the one exception, and only for the discrete `display` jump: without
			// it the closing half of the row collapse is not shown at all, because the attribute
			// that hides the note computes `display: none`.
			'transition: grid-template-rows var(--_move-state), opacity var(--_move-state), display var(--_move-state) allow-discrete'
		]);
	});

	it('reads every duration from a token, which is where reduced motion collapses', async () => {
		// the collapse is total rather than a list of exceptions. tokens.css re-points
		// `--_dur-fast` and `--_dur-screen` to zero under `reduce`, so a literal here is the one
		// way a rule added later can go on moving for a reader who asked for none — a guard block
		// would be a hand-maintained list of selectors that quietly stops being complete instead.
		expect(moving).toMatch(/var\(--_dur-/);
		expect(moving).not.toMatch(/\b\d+(?:\.\d+)?m?s\b/);
		expect(moving).not.toContain('prefers-reduced-motion');
	});

	it('protects no surface from the host that names it', async () => {
		// the list is empty and the assertion is that it is empty rather than that it is short. an
		// inner important declaration is the only thing that survives a host's own, so an entry here
		// is a decision that a host who was handed a `::part()` name may not actually use it — and
		// this element now makes none. the one it made was the identity footer's font-size, and the
		// footer has left the card. the count is of rules rather than of declarations.
		const protectedRules = css
			.split('}')
			.filter((rule) => rule.includes('!important'))
			.map((rule) => rule.split('{')[0]?.trim());

		expect(protectedRules).toEqual([]);
	});

	it('states the container breakpoints in em, so the root clamp still governs them', async () => {
		// inside an `@container` condition an `em` resolves against the query container's own
		// font-size, which tokens.css clamps into [15px, 16px]. a `rem` would resolve against the
		// host document's root — the exact value the clamp exists to defend against — and a host
		// running `html { font-size: 62.5% }` would put two names side by side in a 200px sidebar.
		//
		// the amount grid's columns turn at the wide one, beside the card's inset, and
		// ./styles/layout.browser.spec.ts is where that is measured rather than read.
		const conditions =
			declarations(layoutStyles).match(/@container donate \((?:[^()]|\([^)]*\))*\)/g) ?? [];

		expect(conditions).toEqual([
			'@container donate (min-width: 20em)',
			'@container donate (min-width: 24em)',
			'@container donate (min-width: calc(26em - 2px))'
		]);
	});

	it('turns the How often lines at the widths its track wraps at, from its minimum and its gap', () => {
		// a container condition cannot read `var()`, so ./styles/parts.css writes the two widths the
		// track wraps at as literals: three and two of `.segment`'s track minimum in
		// ./styles/layout.css and the `--_sp2` gaps between them. both are recomputed here from the
		// sheets, so a moved step or minimum goes red rather than drawing a line before a wrapped
		// option. ./styles/parts.browser.spec.ts measures the same two edges on a mounted track.
		const track = declarations(layoutStyles).match(/\.segment \{[^}]*\}/)?.[0] ?? '';
		const minimum = Number(track.match(/minmax\(([\d.]+)em, 1fr\)/)?.[1]);
		const step = Number(declarations(tokenSource).match(/--_sp2: ([\d.]+)em;/)?.[1]);

		expect(track).toContain('gap: var(--_sp2);');
		expect(declarations(partStyles).match(/@container \(width < [^)]*\)/g)).toEqual(
			[3, 2].map((across) => `@container (width < ${across * minimum + (across - 1) * step}em)`)
		);
	});

	it('derives every colour from a token and names none of its own', async () => {
		// a literal here would be a second copy of the ramp that drifts from ./styles/tokens.css
		// silently, and a host's seed would stop reaching that surface.
		expect(css.length).toBeGreaterThan(1000);
		expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
		expect(css).not.toMatch(/\b(rgb|rgba|hsl|oklch)\(/);
	});

	// the token file as written, before its `@import` brings the registry in: every colour on the card
	// is the registry's, so the file's own declarations alias registry variables and name none. the
	// seed's registered default is the one literal, and it is the registry's own accent step 9
	// ("the seed's default is the registry's accent 9" in ./styles/brand.spec.ts holds the two equal).
	// the lift's two alphas are relative colours of the registry's shadow ink rather than colours.
	it('names no colour of its own in the token file', async () => {
		const own = declarations(tokenSource).replace(
			/initial-value: oklch\(0\.5198 0\.1225 247\.31\);/,
			''
		);

		expect(own.length).toBeGreaterThan(1000);
		expect(own).toMatch(/var\(--gray-1\)/);
		expect(own).not.toMatch(/#[0-9a-f]{3,8}\b/i);
		expect(own.match(/\b(rgb|rgba|hsl|oklch)\(/g)).toEqual(['oklch(', 'oklch(']);
		expect(own.match(/oklch\(from var\(--shadow-ink\) l c h \/ 0\.\d+\)/g)).toHaveLength(2);
	});

	// every sheet in the styles directory, read off the directory rather than listed: a new one
	// written there is swept by existing, where a list held here would leave it swept by nobody
	// while every case in this block stayed green.
	const styleSheets = import.meta.glob<string>('./styles/*.css', {
		query: '?inline',
		import: 'default',
		eager: true
	});
	const drawnFrom = Object.entries(styleSheets)
		.map(([path, sheet]) => [path.slice('./styles/'.length), sheet] as const)
		.sort(([left], [right]) => left.localeCompare(right));

	it('takes every length from a token, and says so at the ones it takes from nowhere', async () => {
		// the directory is named here as well as swept, because the other cases in this block reach
		// their sheets by a named import: a new file is swept for lengths the moment it lands and
		// has to be carried into the colour cases by hand, and this is what says so.
		expect(drawnFrom.map(([name]) => name)).toEqual([
			'layout.css',
			'motion.css',
			'parts.css',
			'rows.css',
			'seams.css',
			'tokens.css',
			'units.css'
		]);

		// the token file is left out of the sweep for the reason it is left out of the colour sweep
		// above: it is where every length this component draws is authored, so the sheet holding
		// the ladder cannot be swept by the case that refuses a literal.
		const sheets = drawnFrom.filter(([name]) => name !== 'tokens.css');

		expect(sheets.filter(([, sheet]) => sheet.length < 300).map(([name]) => name)).toEqual([]);
		expect(sheets.flatMap(([name, sheet]) => rawLengths(name, sheet))).toEqual([]);
	});

	it('spells a duration as a token in every sheet the motion case does not read', async () => {
		// `reads every duration from a token` above reads ./styles/motion.css, the one sheet that
		// moves. the rest are swept here. `declares no transition and no animation outside the
		// motion sheet` holds ./styles/parts.css and ./styles/layout.css, and the unit panel's own
		// colour case holds ./styles/units.css to the same — but ./styles/rows.css is held by
		// neither, and it is adopted into a shadow root of its own, so the collapse under `reduce`
		// reaches it only through the tokens a rule there spells.
		//
		// the token file is left out for the reason it is left out of both sweeps above: it is
		// where `--_dur-fast` and `--_dur-screen` are authored.
		const sheets = drawnFrom.filter(([name]) => name !== 'tokens.css' && name !== 'motion.css');

		expect(sheets.length).toBeGreaterThan(0);
		expect(sheets.filter(([, sheet]) => sheet.length < 300).map(([name]) => name)).toEqual([]);
		expect(sheets.flatMap(([name, sheet]) => rawDurations(name, sheet))).toEqual([]);
	});

	// one declaration in a rule of its own, which is the shape every sample below is written in,
	// read once for its lengths and once for its durations.
	const sample = (declaration: string) => `a {\n\t${declaration};\n}`;
	const one = (declaration: string) => rawLengths('sample.css', sample(declaration));
	const timed = (declaration: string) => rawDurations('sample.css', sample(declaration));

	it('sees a length at every unit, and lets past only the ones it is told to', async () => {
		// every literal left in those sheets carries a note, so the two sweeps above pass just as
		// well on a sweep that finds nothing at all. each is therefore run over text held here too,
		// where what it has to find and what it has to let past are both known — and what it has to
		// find is one sample per shape a length is written in, because a sweep that knows `px` and
		// nothing else reports those same sheets clean while a new `em` or `ch` walks past it.
		for (const value of [
			// absolute
			'3px',
			'3pt',
			'3Q',
			// font-relative, which is what these sheets are mostly written in
			'11em',
			'3rem',
			'46ch',
			'2ex',
			// viewport, in each of the shapes it is written in
			'50vh',
			'80svh',
			'70lvh',
			'40vmin',
			// container
			'90cqw',
			'20cqb'
		])
			expect(one(`gap: ${value}`)).toEqual([`sample.css:2 ${value} — gap: ${value};`]);

		// a duration is not a length, so it is let past here and caught by the case below under its
		// own name. a gate that reported one as a raw length would be naming the wrong thing at the
		// rule it stopped, which is the whole defect this block is written against.
		for (const [declaration, value] of [
			['transition-duration: 200ms', '200ms'],
			['transition: opacity 0.2s', '0.2s']
		] as const) {
			expect(one(declaration)).toEqual([]);
			expect(timed(declaration)).toEqual([`sample.css:2 ${value} — ${declaration};`]);
		}

		// and the whole of what is let past, each written the way a sheet writes it. a share of
		// something the rule already has, the line's own height, and an angle, which is not a
		// length at all.
		for (const declaration of [
			'inline-size: 33%',
			'grid-template-columns: 1fr',
			'max-block-size: 1lh',
			'inline-size: 100cqi',
			'rotate: 360deg'
		])
			expect(one(declaration)).toEqual([]);
	});

	it('excuses a length by a note written at it, and excuses nothing by proximity', async () => {
		expect(one('gap: 3px')).toEqual(['sample.css:2 3px — gap: 3px;']);
		expect(one('gap: 3px; /* raw-length-ok: a note. */')).toEqual([]);
		expect(rawLengths('sample.css', 'a {\n\t/* raw-length-ok: a note. */\n\tgap: 3px;\n}')).toEqual(
			[]
		);
		// an empty line between the note and the value is where the note stops reaching.
		expect(
			rawLengths('sample.css', 'a {\n\t/* raw-length-ok: a note. */\n\n\tgap: 3px;\n}')
		).toEqual(['sample.css:4 3px — gap: 3px;']);
		// and the note excuses the declaration it stands above, never the one after it.
		expect(
			rawLengths(
				'sample.css',
				'a {\n\t/* raw-length-ok: a note. */\n\tgap: 3px;\n\tmargin: 4px;\n}'
			)
		).toEqual(['sample.css:4 4px — margin: 4px;']);
		// a marker quoted inside a sentence is a mention and not a grant, which is what lets both
		// sheet headers say the word. it has to open the comment line it is written on.
		expect(
			rawLengths(
				'sample.css',
				'a {\n\t/* each one carries a `raw-length-ok:` note of its own. */\n\tgap: 3px;\n}'
			)
		).toEqual(['sample.css:3 3px — gap: 3px;']);
	});

	// the styles the element writes from a script rather than from a sheet: every string a source
	// file hands `style.cssText`, by `=` or by `+=`, and the constant that assignment names when it
	// names one rather than spelling the string. a name the file does not bind with a `const` of its
	// own is not read: the assignment comes back in `unread`, at its line, for the caller to fail on.
	// each string comes back as sheet text the two sweeps above can read — the file's own length,
	// every line where it stands, the literal's characters kept and everything else in the file
	// blanked to spaces, so a finding is reported at the line it is written on.
	//
	// what is kept besides the characters is what a sheet's note is written in: a `/* */` comment
	// inside the expression, and the doc comment standing directly above the statement, which the
	// head of the statement is turned into an empty comment to reach. a `//` line is blanked like
	// the code, because the note the sweeps honour opens a `/*` comment and nothing else.
	// an interpolation is blanked too, which leaves a constant it reads unswept.
	const inlineStyles = (name: string, source: string): { styles: string; unread: string[] } => {
		const kept = source.replace(/[^\n]/g, ' ').split('');
		const keep = (from: number, to: number) => {
			for (let i = from; i < to; i++) kept[i] = source[i] ?? ' ';
		};
		const lineStart = (at: number) => source.lastIndexOf('\n', at - 1) + 1;

		// one statement: its head, the doc comment above it, and from just past its `=` to the `;`
		// that ends it, string contents and comments kept.
		const sweep = (head: number, from: number) => {
			const start = lineStart(head);
			// the head of the statement as an empty comment of its own width, so the walk in
			// `rawLengths` reads it as a comment line and carries on up to the doc comment above it.
			const end = source.lastIndexOf('=', from) + 1;
			if (end - start >= 4) {
				kept[start] = '/';
				kept[start + 1] = '*';
				kept[end - 2] = '*';
				kept[end - 1] = '/';
			}
			let line = start - 1;
			while (line > 0) {
				const above = lineStart(line);
				if (!/^\s*(?:\/\*|\*)/.test(source.slice(above, line))) break;
				keep(above, line);
				line = above - 1;
			}

			let depth = 0;
			for (let i = from; i < source.length; i++) {
				const char = source[i];
				if (char === "'" || char === '"') {
					const close = source.indexOf(char, i + 1);
					keep(i + 1, close);
					i = close;
				} else if (char === '`') {
					for (i += 1; i < source.length && source[i] !== '`'; i++) {
						if (source[i] === '$' && source[i + 1] === '{') i = source.indexOf('}', i);
						else keep(i, i + 1);
					}
				} else if (source.startsWith('/*', i)) {
					const close = source.indexOf('*/', i) + 2;
					keep(i, close);
					i = close - 1;
				} else if (source.startsWith('//', i)) {
					i = source.indexOf('\n', i) - 1;
				} else if (char === '(' || char === '[' || char === '{') depth += 1;
				else if (char === ')' || char === ']' || char === '}') depth -= 1;
				else if (char === ';' && depth === 0) return;
			}
		};

		const unread: string[] = [];
		for (const assigned of source.matchAll(/\.style\.cssText\s*\+?=(?!=)\s*/g)) {
			const from = assigned.index + assigned[0].length;
			const named = /^([A-Za-z_$][\w$]*)\s*;/.exec(source.slice(from))?.[1];
			const bound =
				named === undefined ? undefined : new RegExp(`\\bconst ${named}\\s*=\\s*`).exec(source);
			if (bound === undefined) sweep(assigned.index, from);
			else if (bound !== null) sweep(bound.index, bound.index + bound[0].length);
			else {
				const start = lineStart(assigned.index);
				const end = source.indexOf('\n', assigned.index);
				const line = source.slice(0, start).split('\n').length;
				unread.push(`${name}:${line} ${source.slice(start, end === -1 ? undefined : end).trim()}`);
			}
		}
		return { styles: kept.join(''), unread };
	};

	it('reads a length planted in a style the element builds as a string', async () => {
		const source = [
			'const PINNED =',
			"\t'display:block;margin:0;' +",
			"\t'inline-size:100%;gap:3px';",
			'node.style.cssText = PINNED;',
			// biome-ignore lint/suspicious/noTemplateCurlyInString: source text, and the placeholder is the interpolation it holds
			"other.style.cssText = 'padding:0;' + `margin:${GAP};inset:2rem`;"
		].join('\n');

		expect(rawLengths('fixture.ts', inlineStyles('fixture.ts', source).styles)).toEqual([
			'fixture.ts:3 3px — inline-size:100%;gap:3px',
			'fixture.ts:5 2rem — padding:0;     margin:      ;inset:2rem'
		]);
	});

	it('excuses a length in such a string by the note a sheet would carry, and by no other', async () => {
		const source = [
			'/**',
			' * raw-length-ok: a note.',
			' */',
			'const PINNED =',
			"\t'gap:3px;' +",
			"\t'margin:4px;';",
			'node.style.cssText = PINNED;',
			"other.style.cssText = 'inset:1px;' /* raw-length-ok: a note. */;",
			'// raw-length-ok: a note.',
			"third.style.cssText = 'gap:5px';"
		].join('\n');

		expect(rawLengths('fixture.ts', inlineStyles('fixture.ts', source).styles)).toEqual([
			'fixture.ts:6 4px — margin:4px;',
			'fixture.ts:10 5px — gap:5px'
		]);
	});

	// a name the sweep cannot find bound in the same file would leave a style unread under a passing
	// sweep, so it comes back as a finding at its line; a `+=` spelling its string is read like an `=`.
	it('reports an assignment it cannot read rather than passing over it', async () => {
		const source = [
			"import { IMPORTED } from './elsewhere';",
			'node.style.cssText = IMPORTED;',
			"other.style.cssText += 'gap:3px';",
			'third.style.cssText += IMPORTED;'
		].join('\n');
		const { styles, unread } = inlineStyles('fixture.ts', source);

		expect(unread).toEqual([
			'fixture.ts:2 node.style.cssText = IMPORTED;',
			'fixture.ts:4 third.style.cssText += IMPORTED;'
		]);
		expect(rawLengths('fixture.ts', styles)).toEqual(['fixture.ts:3 3px — gap:3px']);
	});

	// every source file in the package, read as text rather than imported: what is swept is the
	// string as written, and importing the element's modules would run them.
	const scripts = Object.entries(
		import.meta.glob<string>(['./**/*.ts', '!./**/*.spec.ts'], {
			query: '?raw',
			import: 'default',
			eager: true
		})
	)
		.map(([path, source]) => {
			const name = path.slice('./'.length);
			return [name, inlineStyles(name, source)] as const;
		})
		.filter(([, { styles, unread }]) => styles.trim() !== '' || unread.length > 0)
		.sort(([left], [right]) => left.localeCompare(right));

	it('writes no raw value into any style it builds as a string', async () => {
		// named as well as swept, for the reason the sheet directory is named above: a sweep that
		// stopped finding a file would otherwise go on passing over nothing.
		expect(scripts.map(([name]) => name)).toEqual([
			'element.ts',
			'embed/rows.ts',
			'embed/surface.ts',
			'styles/brand.ts',
			'styles/resolve.ts'
		]);
		expect(
			declarations(scripts.map(([, { styles }]) => styles).join('\n')).replace(/\s+/g, '').length
		).toBeGreaterThan(500);

		expect(scripts.flatMap(([, { unread }]) => unread)).toEqual([]);
		expect(scripts.flatMap(([name, { styles }]) => rawLengths(name, styles))).toEqual([]);
		expect(scripts.flatMap(([name, { styles }]) => rawDurations(name, styles))).toEqual([]);
		for (const [, { styles }] of scripts) {
			expect(declarations(styles)).not.toMatch(/#[0-9a-f]{3,8}\b/i);
			expect(declarations(styles)).not.toMatch(/\b(rgb|rgba|hsl|oklch)\(/);
		}
	});

	// the unit panel carries a sheet of its own (./unit-panel.ts), held to it too.
	it('derives every colour in the unit panel from a token too', async () => {
		const panel = declarations(unitStyles);
		expect(panel.length).toBeGreaterThan(300);
		expect(panel).not.toMatch(/#[0-9a-f]{3,8}\b/i);
		expect(panel).not.toMatch(/\b(rgb|rgba|hsl|oklch)\(/);
		expect(panel).not.toMatch(/\btransition\b|\banimation\b|!important/);
	});

	// the payment rows drawn outside the provider's frame carry a sheet of their own
	// (./embed/rows.ts), and it is held to the same rule.
	it('derives every colour on the payment rows from a token too', async () => {
		const rows = declarations(rowStyles);
		expect(rows.length).toBeGreaterThan(300);
		expect(rows).not.toMatch(/#[0-9a-f]{3,8}\b/i);
		expect(rows).not.toMatch(/\b(rgb|rgba|hsl|oklch)\(/);
	});

	// every compound selector in the still sheets, split on top-level commas (outside `:where()` /
	// `:not()` argument lists), so a part can be asked whether a rule of its own answers a state.
	const splitSelectors = (head: string): string[] => {
		const list: string[] = [];
		let depth = 0;
		let start = 0;
		for (let i = 0; i < head.length; i++) {
			const char = head[i];
			if (char === '(') depth += 1;
			else if (char === ')') depth -= 1;
			else if (char === ',' && depth === 0) {
				list.push(head.slice(start, i).trim());
				start = i + 1;
			}
		}
		list.push(head.slice(start).trim());
		return list;
	};
	const compounds = still.split('}').flatMap((rule) => splitSelectors(rule.split('{')[0] ?? ''));

	// the parts of `parts` no rule of their own paints in `state`. anchored at the start of the
	// compound the selector begins with, so a rule painting an ancestor's state onto something else
	// does not answer for the part. `.fee-decision [part~='checkbox']:hover` holds the same text and
	// answers only for the switch it draws. a part the registry draws on the element keeps its rule
	// here for the instances it does not — `:where(:not(.ds-…))` — and the registry's class answers
	// for the rest, below.
	const unanswered = (parts: readonly string[], state: string) =>
		parts.filter(
			(name) =>
				!compounds.some((compound) =>
					new RegExp(
						`^\\[part~='${name}'\\](?:\\[[^\\]]*\\]|:not\\([^)]*\\)|:where\\(:not\\([^)]*\\)\\))*:${state}`
					).test(compound)
				)
		);

	// the registry's own sheets, which draw the controls the element hands them (`REGISTRY_CLASS` in
	// ./parts.ts), each class of which has to answer the pointer too.
	const registryControls = declarations(`${buttonStyles}\n${fieldStyles}\n${checkboxStyles}`);

	it('hands the registry only classes its sheets define', () => {
		const classes = Object.values(REGISTRY_CLASS).flatMap((list) => list.split(' '));

		expect(classes.length).toBeGreaterThan(2);
		expect(
			classes.filter((name) => !new RegExp(`\\.${name}(?![\\w-])`).test(registryControls))
		).toEqual([]);
	});

	it('answers the pointer on every registry control the element draws', async () => {
		const classes = Object.values(REGISTRY_CLASS).map((list) => list.split(' ')[1] ?? list);

		expect(classes).toEqual(['ds-btn-primary', 'ds-field-input', 'ds-checkbox']);
		expect(
			classes.filter(
				(name) => !new RegExp(`\\.${name}(?::not\\([^{]*\\))?:hover`).test(registryControls)
			)
		).toEqual([]);
	});

	// the rule stated at `--_p-hover` in ./styles/tokens.css: every control a pointer can act on
	// carries a hover step. the list is the operable half of `PART_NAMES` (./parts.ts) — the five
	// names left out are a container, a heading, a label, a ledger and the box a provider paints
	// in, and a pointer does nothing to any of them. this is the one case that can see an absence:
	// a control answering a pointer with nothing renders perfectly and reads as finished.
	it('answers the pointer on every part a pointer can act on', async () => {
		const operable = [
			'field',
			'checkbox',
			'frequency-option',
			'amount-option',
			'amount-input',
			'action',
			'action-quiet'
		];

		expect(unanswered(operable, 'hover')).toEqual([]);
	});

	// the press half of the same rule, and the half a phone is answered by: a touch never hovers,
	// so the press step is the whole of what a finger is told. the list is the operable half above
	// less the three a press repaints nothing on — the two boxes a donor types into, where the
	// caret is the answer, and the quiet action, whose press is the `scale` in ./styles/motion.css
	// and so is not in the sheets this scans.
	it('answers the press on every part a press repaints', async () => {
		const repainted = ['checkbox', 'frequency-option', 'amount-option', 'action'];

		expect(unanswered(repainted, 'active')).toEqual([]);
	});

	it('names every transition it makes rather than composing one at the rule', async () => {
		// a duration and a curve put together at the rule is a pairing nothing holds, and this is
		// the one sheet a new movement is added to — the next one is written by copying the line
		// above it. so a rule reads a name: `--_move-state`, `--_move-enter` and `--_move-press` in
		// ./styles/tokens.css, where the pairing is decided once. the spinner is the exception —
		// a loop rather than a movement between two states — and ./styles/motion.css's own header
		// is where that carve-out is stated, because the header is what a reader adding a movement
		// opens.
		const timed = (moving.match(/(?:transition|animation):[^;]*/g) ?? []).filter((rule) =>
			/var\(--_/.test(rule)
		);

		expect(timed.length).toBeGreaterThan(0);
		expect(timed.filter((rule) => !/var\(--_move-|var\(--_dur-spin\)/.test(rule))).toEqual([]);
		expect(moving).not.toMatch(/var\(--_ease-/);
	});

	// a registry control that brings its own transition moves at the registry's `--duration-fast`
	// (restated on the card's colour layer in ./styles/tokens.css) rather than on the card's own
	// `--_move-*` tokens, and its class outweighs the zero-weight list in ./styles/motion.css, so the
	// part loses the movements that sheet gives it. each such part is
	// restated there at its registry class, so what it moves is the motion sheet's.
	it('restates the motion of every registry control that brings its own', () => {
		// innermost blocks only, so a rule inside `@media (hover: hover)` is read under its own
		// selector rather than the at-rule's; the list splits on the commas no `:not(...)` holds.
		const rules = (sheet: string) =>
			[...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, head = '', body = '']) => ({
				selectors: head.split(/,(?![^(]*\))/).map((selector) => selector.trim()),
				body
			}));
		/** what a block transitions: its `transition-property` list, or each `transition` layer's first word. */
		const transitionedBy = (body: string) => {
			const listed = /\btransition-property\s*:\s*([^;]+)/.exec(body)?.[1];
			const layers = /\btransition\s*:\s*([^;]+)/.exec(body)?.[1];
			if (listed) return listed.split(',').map((property) => property.trim());
			return (layers ?? '').split(',').flatMap((layer) => layer.trim().split(/\s+/)[0] || []);
		};
		const propertiesAt = (sheet: string, matches: (selector: string) => boolean) =>
			new Set(
				rules(sheet)
					.filter(({ selectors }) => selectors.some(matches))
					.flatMap(({ body }) => transitionedBy(body))
			);
		// keyed by the part each class rides on: the card's own controls and the thank-you's employer
		// ask (./employer-ask.ts), whose two presses take the md tier.
		const handed = [REGISTRY_CLASS, EMPLOYER_CLASS].flatMap((classes) =>
			Object.entries(classes).flatMap(([part, list]) =>
				list.split(' ').map((name) => ({ part, name }))
			)
		);
		// the class names the selector's subject: `.ds-btn:hover:not(...)` brings motion to the
		// action, `.ds-btn > svg` would not. a pseudo-class's arguments are dropped first, since the
		// registry breaks a `:not(...)` list across lines.
		const brought = handed
			.map(({ part, name }) => ({
				part,
				restated: `[part~='${part}'].${name}`,
				registry: propertiesAt(registryControls, (selector) =>
					new RegExp(`\\.${name}(?![\\w-])[^\\s>+~]*$`).test(selector.replace(/\([^()]*\)/g, '()'))
				)
			}))
			.filter(({ registry }) => registry.size > 0);

		expect(brought.length).toBeGreaterThan(0);
		expect(
			brought.flatMap(({ restated, registry }) => {
				const ours = propertiesAt(moving, (selector) => selector === restated);
				return [...registry]
					.filter((property) => !ours.has(property))
					.map((property) => `${restated}: ${property}`);
			})
		).toEqual([]);
		// the restatement outranks the part's own rule, so it wins the whole `transition` and has to
		// carry what that rule fades as well: the part bare, or in a `:where()` list with nothing after it.
		expect(
			brought.flatMap(({ part, restated }) => {
				const ours = propertiesAt(moving, (selector) => selector === restated);
				const bare = `[part~='${part}']`;
				const plain = propertiesAt(
					moving,
					(selector) =>
						selector === bare || (/^:where\([^()]*\)$/.test(selector) && selector.includes(bare))
				);
				return [...plain]
					.filter((property) => !ours.has(property))
					.map((property) => `${restated}: ${property}`);
			})
		).toEqual([]);
	});

	it('carries no step nothing spends', async () => {
		// derived from the token file rather than listed, so it fails for a name that stops being
		// read tomorrow and not only for the ones dropped when it was written. a name is spent by a
		// sheet, by another token, or by the set the payment provider is handed. every name is a value
		// a reader has to decide about, so one nothing spends is a decision with no consumer to check
		// it against — the rungs of the neutral ramp included, every one of which is read.
		const handedOver = APPEARANCE_INPUTS as readonly string[];
		const declared = [...tokenSheet.matchAll(/^\s*(--_[\w-]+)\s*:/gm)].flatMap(
			(match) => match[1] ?? []
		);
		const swept = `${tokenSheet}\n${adopted}`;
		const unspent = declared.filter(
			(token) => !handedOver.includes(token) && !new RegExp(`var\\(${token}(?![\\w-])`).test(swept)
		);

		expect(declared.length).toBeGreaterThan(50);
		expect(unspent).toEqual([]);
	});

	// flat (the head of ./styles/tokens.css), with one named exception: a `box-shadow` this card
	// writes is a ring, no offset and no blur, but for `--_lift`, which raises the chosen option off
	// the protected amount tray — the chosen tile, at rest and under the caret, and the chip the
	// chosen cadence stands on — and nothing else. swept over every sheet the card and its two inner
	// roots adopt, so a cast shadow anywhere else, or the lift on any other box, fails here.
	describe('the one cast shadow', () => {
		const RING = /^(inset )?0 0 0 \S/;
		const LIFT = 'var(--_lift)';
		const LIFTED = [
			"[part~='amount-option'][part~='selected']",
			".tiles > [part~='amount-option'][part~='selected']:has(:focus-visible)",
			'.segment[data-thumb]::before'
		];
		const squash = (value: string) => value.trim().replace(/\s+/g, ' ');
		/** a shadow's layers, split on the commas no parenthesis holds: a ring outside a band is two. */
		const layersOf = (value: string) => value.split(/,(?![^(]*\))/).map(squash);
		/** every innermost block stating a `box-shadow`, one entry per selector in its list. */
		const shadows = [...adopted.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(
			([, selectors = '', body = '']) => {
				const value = /(?:^|;)\s*box-shadow:\s*([^;]+)/.exec(body)?.[1];
				return value === undefined
					? []
					: selectors
							.split(',')
							.map((selector) => ({ selector: squash(selector), layers: layersOf(value) }));
			}
		);

		it('casts the lift on the chosen amount tile and the chosen cadence’s chip, and nothing else', () => {
			expect(
				shadows
					.filter(({ layers }) => layers.includes(LIFT))
					.map(({ selector }) => selector)
					.sort()
			).toEqual([...LIFTED].sort());
		});

		it('draws every other box-shadow as a ring', () => {
			const cast = shadows.flatMap(({ selector, layers }) =>
				layers
					.filter((layer) => layer !== 'none' && layer !== LIFT && !RING.test(layer))
					.map((layer) => `${selector}: ${layer}`)
			);

			// the focus rings alone are more than this; a floor rather than the count today.
			expect(shadows.length).toBeGreaterThan(10);
			expect(cast).toEqual([]);
		});

		it('declares one cast shadow among the tokens, the lift', () => {
			// two or three lengths and then a colour is a shadow layer; one with no offset is a ring.
			const CAST = /^(inset )?(-?[\d.]+(px|em)? ){2,3}(oklch|rgb|hsl|color|var|#)/;
			const cast = [...tokenSheet.matchAll(/(--_[\w-]+)\s*:\s*([^;]+);/g)]
				.filter(([, , value = '']) =>
					layersOf(value).some((layer) => CAST.test(layer) && !RING.test(layer))
				)
				.map(([, name]) => name);

			expect(cast).toEqual(['--_lift']);
		});
	});
});

describe('where a payment provider paints', () => {
	// the defect this pins: Stripe's Payment Element cannot complete its mount inside a shadow
	// root. it builds its container there, fires `loaderstart`, and never reaches `ready` — the
	// frame stays two pixels high and no donation can be completed on any site. mounted into an
	// ordinary light-DOM node it reaches `ready` in the same page, which is why the node handed
	// over is a child of the host rather than of the shadow tree.
	//
	// asserted structurally because the handshake itself is not assertable offline. "a mount node
	// exists" passes on the defect; "the mount node is not in the shadow root" is the invariant
	// that does not.
	it('hands the runtime a node that is not inside the shadow root', async () => {
		const mounts: HTMLElement[] = [];
		const card = await mount({ mounted: (node) => void mounts.push(node) });
		const node = mounts[0] as HTMLElement;

		expect(mounts).toHaveLength(1);
		expect(card.shadow.contains(node)).toBe(false);
		expect(node.parentNode).toBe(card.host);
	});

	// by `::part()` name would be the obvious way and is the wrong one: the part vocabulary is a
	// permanent contract for a host page to style with, and mounting is not what it was drawn for.
	// the box keeps its name and keeps resolving, and the provider's fields reach it through a slot
	// rather than by being appended into it.
	it('projects that node back through the payment part, which still resolves', async () => {
		const mounts: HTMLElement[] = [];
		const card = await mount({ mounted: (node) => void mounts.push(node) });
		const node = mounts[0] as HTMLElement;
		const box = card.find('[part~="payment"]');
		const slot = box.querySelector('slot[name="payment"]') as HTMLSlotElement | null;

		expect(slot).not.toBeNull();
		expect(node.getAttribute('slot')).toBe('payment');
		expect(slot?.assignedNodes()).toContain(node);
	});

	// nothing is put in the box before there is a surface to paint in it, and what keeps the box
	// itself off the screen until a provider paints is the `hidden` attribute `#openPaymentBox` in
	// ./element.ts sets — a question about the flattened tree and about used height, which is why
	// "the box a payment provider paints in" lives in ./styles/parts.browser.spec.ts.
	it('puts nothing in that box until there is a payment surface for it', async () => {
		const card = await mount({ loadConfig: () => new Promise(() => {}) });

		expect(card.shadow.querySelector('slot[name="payment"]')).toBeNull();
		expect(card.host.querySelector('[slot="payment"]')).toBeNull();
	});

	// the box's visibility is state this element sets rather than a selector, and it has to be: the
	// slot above is a child of that box from the first paint of the card, so `:empty` — which reads
	// the box's own children — is false from then on however little a provider ever paints.
	//
	// what the state is set to at this moment is the whole of it. the node handed over is projected
	// into this box, so a box out of the layout is a mount into a subtree with no box: a provider
	// that defers drawing until it has one would never draw, and nothing here would ever hear
	// otherwise. so the box is in the layout before the node is handed over, on every boot.
	it('hands the provider a box that is in the layout, on every boot', async () => {
		// `string | boolean`, because `hidden` also takes `until-found`: the reading is kept as the
		// idl gives it so that a box hidden that way is not read here as a box on the screen.
		const hiddenAtMount: (string | boolean)[] = [];
		const card = await mount({
			mounted: (node) => {
				const box = (node.parentElement as HTMLElement).shadowRoot?.querySelector(
					'[part~="payment"]'
				);
				hiddenAtMount.push((box as HTMLElement).hidden);
			}
		});
		card.host.setAttribute('form', 'frm_second');
		await settle();

		expect(hiddenAtMount).toEqual([false, false]);
	});

	// the node is outside the shadow encapsulation, so nothing collects it for us: an element that
	// left the document and came back, or was pointed at another form, would otherwise leave one
	// dead mount node in the host's page per boot.
	it('leaves exactly one mount node behind across a teardown and a re-boot', async () => {
		const mounts: HTMLElement[] = [];
		const card = await mount({ mounted: (node) => void mounts.push(node) });
		card.host.remove();
		document.body.appendChild(card.host);
		await settle();
		card.host.setAttribute('form', 'frm_second');
		await settle();

		expect(mounts.length).toBeGreaterThan(1);
		expect(card.host.querySelectorAll('[slot="payment"]')).toHaveLength(1);
		expect(card.shadow.querySelectorAll('slot[name="payment"]')).toHaveLength(1);
	});

	// a disconnected element paints nothing, and what it left in the host's page is the host's
	// problem rather than ours. removing it is the other half of creating it.
	it('takes its mount node with it when it leaves the document', async () => {
		const card = await mount();
		card.host.remove();
		await settle();

		expect(card.host.querySelector('[slot="payment"]')).toBeNull();
	});

	// removing that node is the DOM half and it is not the only half. what the provider built
	// is registered inside its own script — subscriptions and an armed mount deadline — and none of
	// it is collected by taking the node it painted in off the page.
	it('tells the payment surface to let go when the element leaves the document', async () => {
		let torn = 0;
		const card = await mount({ torn: () => (torn += 1) });
		card.host.remove();
		await settle();

		expect(torn).toBe(1);
	});

	// a runtime cannot tell a second element on the page from an element booting a second time: both
	// are a second checkout for one form id, and the two want opposite answers about the return a
	// payment provider sent the donor back with. so this element says which it is asking for, and
	// everything after its first is a second one — a press of Back to start, a Try again, an
	// attribute that changed, a re-insertion into the page.
	it('asks for a first boot once and for another kind on every boot after it', async () => {
		const boots: FormBoot[] = [];
		const card = await atSubmitted({ boots: (boot) => void boots.push(boot) });

		expect(boots).toEqual(['first']);

		secondary(card).click();
		await settle();

		expect(boots).toEqual(['first', 'again']);
	});

	// the same door a second gift goes through, and where one live surface per gift is at stake: a
	// replacement that goes up first leaves the one it replaced reporting into a stopped flow.
	it('stops the surface it is replacing before it builds another', async () => {
		let torn = 0;
		const mounts: HTMLElement[] = [];
		const card = await mount({
			torn: () => (torn += 1),
			mounted: (node) => void mounts.push(node)
		});
		card.host.setAttribute('form', 'frm_second');
		await settle();

		expect(torn).toBe(1);
		expect(mounts).toHaveLength(2);
	});

	// a move is not a departure, so the surface a donor is typing into is not one to let go of.
	it('lets go of nothing when it is only moved within the page', async () => {
		let torn = 0;
		const card = await mount({ torn: () => (torn += 1) });
		const elsewhere = document.createElement('section');
		document.body.appendChild(elsewhere);
		elsewhere.appendChild(card.host);
		await settle();

		expect(torn).toBe(0);
	});

	// a document with no browsing context — `document.implementation.createHTMLDocument()`, and
	// `adoptNode` is how an element reaches one. nothing there renders and nothing there can be
	// deferred against: there is no view to take a timer from, so a teardown put behind a task is one
	// that never runs, and the payment surface, the challenge widget and the mount node all outlive
	// the element that built them. the deferral is only there to tell a move apart, and nothing moves
	// an element in a document nobody is looking at.
	it('lets go at once when it leaves a document with no browsing context', async () => {
		let torn = 0;
		const card = await mount({ torn: () => (torn += 1) });
		const other = document.implementation.createHTMLDocument();
		other.body.appendChild(other.adoptNode(card.host));
		// happy-dom runs no connect reaction in a document with no browsing context, where an engine
		// enqueues one from the insertion itself — so the half of the adoption it drops is delivered
		// by hand, the way this file delivers an upgrade's attribute reaction and `adoptedCallback`.
		// it is what leaves the element live in the new document: the departure from the old one is
		// deferred, and arriving cancels that.
		const node = card.host as HTMLElement & {
			connectedCallback(): void;
			disconnectedCallback(): void;
		};
		node.connectedCallback();
		await settle();

		expect(other.defaultView).toBeNull();
		expect(torn).toBe(0);

		node.disconnectedCallback();

		expect(torn).toBe(1);
	});

	// a surface is let go of before it is asked to stop, so a provider that refuses is refusing once.
	// held past the ask, a surface that threw is still on the element, and the next stop — the
	// element leaving the page, or the boot after it — asks the provider to destroy a group it has
	// already destroyed.
	it('asks a surface that refused to let go for nothing a second time', async () => {
		let torn = 0;
		const card = await mount({
			torn: () => {
				torn += 1;
				throw new Error('the provider refused to let go');
			}
		});

		expect(() => card.host.setAttribute('form', 'frm_second')).toThrow();
		expect(torn).toBe(1);

		card.host.remove();
		await settle();

		expect(torn).toBe(1);
	});

	// the other half of the defect: the card fields never appear and nothing says so — no console
	// line, no state change, and a donor sitting in front of a form with nowhere to type a card
	// number. It ends on the failure screen the flow already has, carrying the adapter's own words.
	it('turns a payment surface that never came up into a screen the donor can read', async () => {
		const card = await mount();
		card.unavailable({
			message: 'This form cannot take a payment right now.',
			fix: 'Check the publishable key.'
		});

		expect(shows(card, '.takeover .message')).toBe('This form cannot take a payment right now.');
		expect(primary(card).hidden).toBe(false);
		expect(primary(card).textContent).toBe('Try again');
	});

	// the `fix` beside that message names a key, a variable or a screen in /admin, and it is
	// addressed to whoever administers the deployment — who is not the person looking at this card.
	// it stays on the wire, because `/api/v1` is a permanent contract and an agent wiring the embed
	// reads it; what it does not do is reach a donor, who can act on none of it.
	it('keeps the operator’s instructions off the donor’s screen', async () => {
		const card = await mount();
		card.unavailable({
			message: 'This form cannot take a payment right now.',
			fix: 'Check the publishable key.'
		});

		expect(card.text('.takeover')).not.toContain('publishable key');
	});

	// a fund's own button is not drawn for a gift it does not take, which would leave no press at all.
	it('draws Donate over a fund that does not take the currency, and says so on the press', async () => {
		const [usd] = CONFIG.currencies;
		const card = await atReview({
			config: {
				...CONFIG,
				currencies: [usd, { ...usd, code: 'JPY' }],
				openingCurrency: 'JPY',
				paymentMethods: ['daf', 'ach']
			}
		});
		const donate = card.find('[part~="submit"]');
		expect(donate.hidden).toBe(false);

		donate.click();
		await settle();
		expect(card.text('.takeover')).toContain('No payment method on this form can take this gift');
	});

	// the card down and a fund or crypto up is a gift the donor can still make, once. the failure
	// screen is for a form with no way to pay at all; this donor is offered the gift they can make,
	// and one press makes it.
	describe('a repeating gift no processor still up can take', () => {
		const OFFER =
			'This gift cannot be made monthly right now. You can make it a one-time gift instead.';

		/** the donor at the review step of a monthly gift, on a form offering `rails`. */
		async function atMonthlyReview(
			rails: Pick<FormConfig, 'paymentMethods' | 'coins'>,
			options: Options = {},
			amount?: string
		): Promise<Mounted> {
			const card = await mount({ config: { ...CONFIG, ...rails }, ...options });
			press(card.all('[part~="frequency-option"] input')[1] as HTMLElement);
			press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
			if (amount !== undefined) {
				withdraw(card);
				type(card.find('#amount-entry'), amount);
			}
			proceed(card);
			type(card.find('#email'), 'donor@example.org');
			type(card.find('#first-name'), 'Ada');
			type(card.find('#last-name'), 'Lovelace');
			proceed(card);
			return card;
		}

		/** the press that takes the offer, which stands under its sentence. */
		function makeOneTime(card: Mounted): HTMLElement {
			return card.find('.step-give .attention + [part~="action"]');
		}

		it('offers the gift as one-time in place of an empty payment box, and makes it so', async () => {
			const cadences: (Frequency | undefined)[] = [];
			const offers: boolean[] = [];
			const card = await atMonthlyReview(
				{ paymentMethods: ['card', 'daf'] },
				{
					cadences: (frequency) => void cadences.push(frequency),
					offers: (offered) => void offers.push(offered)
				}
			);
			card.repeatingUnavailable(['daf']);

			expect(card.find('.step-give').hidden).toBe(false);
			expect(card.find('.takeover').hidden).toBe(true);
			expect(shows(card, '.step-give .attention')).toBe(OFFER);
			expect(makeOneTime(card).textContent).toBe('Make it one-time');
			expect(card.find('[part~="payment"]').closest('.group')?.hasAttribute('hidden')).toBe(true);
			expect(card.find('[part~="submit"]').hidden).toBe(true);
			expect(offers.at(-1)).toBe(false);

			makeOneTime(card).click();

			expect(cadences.at(-1)).toBe('one_time');
			expect(offers.at(-1)).toBe(true);
			expect(shows(card, '.step-give .attention')).toBe('');
			expect(card.find('[part~="payment"]').closest('.group')?.hasAttribute('hidden')).toBe(false);
			// the fund's own button, in the box, is the press.
			expect(card.find('[part~="submit"]').hidden).toBe(true);
		});

		it('asks for whole dollars where only a fund is up and the gift holds cents', async () => {
			const card = await atMonthlyReview({ paymentMethods: ['card', 'daf'] }, {}, '25.50');
			card.repeatingUnavailable(['daf']);
			makeOneTime(card).click();

			const entry = card.find('#amount-entry');
			expect(card.find('.step-give').hidden).toBe(true);
			expect(shows(card, '#amount-problem')).toBe('Enter whole dollars for a donor-advised fund');
			expect(card.shadow.activeElement).toBe(entry);
		});

		it('states the limit where the amount is past the most the method left takes', async () => {
			const [usd] = CONFIG.currencies;
			const limited = { ...usd, methods: { card: {}, paypal: { maxTotalMinor: 2000 } } };
			const card = await atMonthlyReview(
				{ paymentMethods: ['card', 'paypal'] },
				{ config: { ...CONFIG, currencies: [limited], paymentMethods: ['card', 'paypal'] } }
			);
			card.repeatingUnavailable(['paypal']);
			makeOneTime(card).click();

			expect(card.find('.step-give').hidden).toBe(true);
			expect(shows(card, '#amount-problem')).toContain('PayPal takes up to $20');
		});

		// the press hides its own button, and PayPal draws nothing in the box, so Donate is next.
		it('leaves a keyboard on Donate where the one-time gift is by PayPal', async () => {
			const card = await atMonthlyReview({ paymentMethods: ['card', 'paypal'] });
			card.repeatingUnavailable(['paypal']);
			makeOneTime(card).focus();
			makeOneTime(card).click();

			const donate = card.find('[part~="submit"]');
			expect(donate.hidden).toBe(false);
			expect((donate.getRootNode() as ShadowRoot).activeElement).toBe(donate);
		});

		// the offer arrives whenever the processors fail and nothing moves the caret to it, so the
		// region is its one channel — and a reading landing a moment later says nothing to replace it.
		it('keeps saying the offer through a reading that has nothing to say', async () => {
			const card = await atMonthlyReview({ paymentMethods: ['card', 'daf'] });
			card.repeatingUnavailable(['daf']);
			await settle();
			expect(card.text('[role="status"]')).toBe(OFFER);

			card.token('tok_from_the_widget');
			await settle();

			expect(card.text('[role="status"]')).toBe(OFFER);
		});

		// the press hands the provider's fields a new cadence, and the provider reports its rail on its
		// own schedule — a reading that can land as the sentence is said, with nothing of its own.
		it('keeps saying the gift is one-time through a reading that has nothing to say', async () => {
			const card = await atMonthlyReview({ paymentMethods: ['card', 'daf'] });
			card.repeatingUnavailable(['daf']);
			makeOneTime(card).click();
			await settle();
			expect(card.text('[role="status"]')).toBe('This is now a one-time gift.');

			await settle();

			expect(card.text('[role="status"]')).toBe('This is now a one-time gift.');
		});

		it('names the cadence the donor chose', async () => {
			const card = await mount({ config: { ...CONFIG, paymentMethods: ['card', 'daf'] } });
			press(card.all('[part~="frequency-option"] input')[2] as HTMLElement);
			press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
			proceed(card);
			type(card.find('#email'), 'donor@example.org');
			type(card.find('#first-name'), 'Ada');
			type(card.find('#last-name'), 'Lovelace');
			proceed(card);
			card.repeatingUnavailable(['daf']);

			expect(shows(card, '.step-give .attention')).toBe(
				'This gift cannot be made yearly right now. You can make it a one-time gift instead.'
			);
		});

		it('says nothing over a one-time gift, which the processors still up can take', async () => {
			const card = await atReview({ config: { ...CONFIG, paymentMethods: ['card', 'daf'] } });
			card.repeatingUnavailable(['daf']);

			expect(shows(card, '.step-give .attention')).toBe('');
			expect(card.find('[part~="submit"]').hidden).toBe(false);
		});
	});

	// past a press there is an intent at the processor and possibly a charge against it, and the
	// provider reporting on its own fields says nothing about what happened to that money.
	it('does not let that report end a gift that has already been submitted', async () => {
		const card = await atSubmitted();
		card.unavailable({ message: 'This form cannot take a payment right now.' });

		expect(card.text('.takeover [part~="heading"]')).toBe('Thank you');
	});

	// the rail is chosen inside that box, so this card draws no picker of its own and writes nothing
	// back onto it — the provider reports its own selection instead (`onRail` in ./element.ts).
	it('draws no rail control of its own and writes nothing onto that box', async () => {
		const card = await atDetailsStep();

		expect(card.all('.method')).toHaveLength(0);
		expect(card.find('[part~="payment"]').hasAttribute('data-method')).toBe(false);
	});

	// the provider's fields are drawn for a gift collected once or for the first collection of one
	// collected again, and only the flow knows which the donor committed to. told the wrong one, a
	// donor authorizes a schedule having been shown none of the terms it repeats under.
	it('tells the payment surface the cadence the donor committed to', async () => {
		const reported: (Frequency | undefined)[] = [];
		const card = await mount({ cadences: (frequency) => void reported.push(frequency) });
		press(card.all('[part~="frequency-option"] input')[1] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		proceed(card);

		expect(reported.at(0)).toBeUndefined();
		expect(reported.at(-1)).toBe('monthly');
	});

	// the radio is pressed several times before anything is committed, and each press is a gift the
	// donor has not decided on yet. what reaches the surface is what `commitAmount` settled.
	it('says nothing while the donor is still deciding between cadences', async () => {
		const reported: (Frequency | undefined)[] = [];
		const card = await mount({ cadences: (frequency) => void reported.push(frequency) });
		press(card.all('[part~="frequency-option"] input')[1] as HTMLElement);
		press(card.all('[part~="frequency-option"] input')[2] as HTMLElement);

		expect(reported.every((frequency) => frequency === undefined)).toBe(true);
	});
});

describe('a press made before the challenge has answered', () => {
	// the press is taken and held on the review step until a token lands, and the control the donor
	// pressed is where that is said: no banner, no screen change, the caret left where it was.
	it('keeps the review step up with the press busy, the caret on it and the wait announced', async () => {
		const quotes: QuoteRequest[] = [];
		const card = await atReview({
			mints: false,
			ports: { quote: (request) => (quotes.push(request), new Promise(() => {})) }
		});
		const press = card.find('[part~="submit"]');
		press.focus();

		press.click();
		await settle();

		expect(quotes).toEqual([]);
		expect(card.find('.step-give').hidden).toBe(false);
		expect(press.hidden).toBe(false);
		expect(press.getAttribute('aria-busy')).toBe('true');
		expect(press.getAttribute('part')).toContain('busy');
		expect(card.shadow.activeElement).toBe(press);
		expect(card.text('[role="status"]')).toBe('Working on your gift.');
	});

	it('sends the gift the moment the token lands, carrying it', async () => {
		const quotes: QuoteRequest[] = [];
		const card = await atReview({
			mints: false,
			ports: { quote: (request) => (quotes.push(request), new Promise(() => {})) }
		});
		card.find('[part~="submit"]').click();
		await settle();

		card.token('tk_late');
		await settle();

		expect(quotes).toHaveLength(1);
		expect(quotes[0]?.turnstileToken).toBe('tk_late');
	});

	// the widget sits on the details step, which is hidden here, so one asking the donor to solve
	// something is drawn afresh beside the press they made, where they can.
	it('draws a widget asking for the donor beside the held press, on the review step', async () => {
		const drawn: HTMLElement[] = [];
		const card = await atReview({ mints: false, redraws: (node) => void drawn.push(node) });
		card.interactive(true);
		await settle();
		expect(drawn).toEqual([]);

		card.find('[part~="submit"]').click();
		await settle();

		expect(drawn).toHaveLength(1);
		expect(card.find('.step-give').contains(drawn[0] ?? null)).toBe(true);
		expect(drawn[0]?.closest('[hidden]')).toBeNull();
		expect(drawn[0]?.previousElementSibling).toBe(card.find('[part~="submit"]'));
	});

	// `aria-busy` over a subtree tells assistive technology to hold its changes back, and the puzzle
	// drawn beside the press is the one thing in it the donor has to act on now. the press keeps the
	// flag, because the press is what is waiting.
	it('takes the busy flag off the card interior while the donor is solving, leaving it on the press', async () => {
		const card = await atReview({ mints: false });
		card.find('[part~="submit"]').click();
		await settle();
		expect(card.find('.card-body').getAttribute('aria-busy')).toBe('true');

		card.interactive(true);
		await settle();

		expect(card.find('.card-body').hasAttribute('aria-busy')).toBe(false);
		expect(card.find('[part~="submit"]').getAttribute('aria-busy')).toBe('true');

		card.interactive(false);
		await settle();

		expect(card.find('.card-body').getAttribute('aria-busy')).toBe('true');
	});

	it('redraws nothing for a held press whose challenge is not asking for the donor', async () => {
		const drawn: HTMLElement[] = [];
		const card = await atReview({ mints: false, redraws: (node) => void drawn.push(node) });

		card.find('[part~="submit"]').click();
		await settle();

		expect(drawn).toEqual([]);
	});

	it('redraws nothing for a press that already holds a token, whatever the widget says', async () => {
		const drawn: HTMLElement[] = [];
		const card = await atReview({ redraws: (node) => void drawn.push(node) });
		await settle();
		card.interactive(true);

		card.find('[part~="submit"]').click();
		await settle();

		expect(drawn).toEqual([]);
	});

	it('shows the challenge’s own unavailable message where it reports while the press is held', async () => {
		const card = await atReview({ mints: false });
		card.find('[part~="submit"]').click();
		await settle();

		card.challengeUnavailable({ message: 'This form could not run its security check.' });
		await settle();

		expect(card.text('.takeover [part~="heading"]')).not.toBe('');
		expect(card.shadow.textContent).toContain('This form could not run its security check.');
	});
});

describe('the anti-abuse challenge', () => {
	/** the quote port, recording the request it was handed rather than the answer it gave. */
	function recordingQuote(posted: QuoteRequest[]): Partial<CheckoutPorts> {
		return {
			quote: async (request) => {
				posted.push(request);
				return { paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 };
			}
		};
	}

	// the defect this pins, and the one assertion in this file that catches it. every other part of
	// the token's path is there — the machine accepts `SET_TURNSTILE_TOKEN` in any state, `connect`
	// publishes `setTurnstileToken`, the config carries the sitekey — and with nothing calling any
	// of it every donation on every site is refused for arriving with no token. a test that the
	// machine *accepts* a token passes against exactly that.
	it('carries the token the widget minted into the request that spends it', async () => {
		const posted: QuoteRequest[] = [];
		const card = await atDetailsStep({ ports: recordingQuote(posted) });
		card.token('tok_from_the_widget');
		type(card.find('#email'), 'donor@example.org');
		type(card.find('#first-name'), 'Ada');
		type(card.find('#last-name'), 'Lovelace');
		proceed(card);
		card.find('[part~="submit"]').click();
		await settle();

		expect(posted).toHaveLength(1);
		expect(posted[0]?.turnstileToken).toBe('tok_from_the_widget');
	});

	// after the control, because the challenge is what stands behind pressing Continue rather than a
	// field on the way to it — and last, because nothing is drawn there in the ordinary case and a
	// box in the middle of the column would hold a gap open for a widget most donors never see.
	it('draws the widget last on the step it lives in', async () => {
		const drawn: HTMLElement[] = [];
		const card = await atDetailsStep({ challenged: (node) => void drawn.push(node) });
		const step = card.find('.step-details');

		expect(drawn).toHaveLength(1);
		expect(card.shadow.contains(drawn[0] as HTMLElement)).toBe(true);
		expect(step.lastElementChild).toBe(drawn[0]);
		expect(step.contains(drawn[0] as HTMLElement)).toBe(true);
	});

	// every step but the one on screen is `hidden`, and a challenge rendered into a subtree with no
	// box is one nobody can be asked to solve. it is drawn on arrival at the details step, which is
	// the last moment it can be drawn without the donor waiting on it — and from there it has that
	// step's typing and the whole review step to finish in.
	it('draws the widget two screens before the press that spends its token', async () => {
		const drawn: HTMLElement[] = [];
		const card = await mount({ challenged: (node) => void drawn.push(node) });

		expect(drawn).toHaveLength(0);
		expect(card.find('.step-details').hasAttribute('hidden')).toBe(true);

		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		proceed(card);

		expect(drawn).toHaveLength(1);
		expect(card.find('.step-details').hasAttribute('hidden')).toBe(false);
		// and the step whose press spends it is still ahead of the donor.
		expect(card.find('.step-give').hasAttribute('hidden')).toBe(true);
	});

	// a token is valid once and for five minutes, so the one the request carried is spent whether
	// the server honoured it or refused it. without this the donor's second press fails for a
	// different reason than their first — `challenge_failed` on a token already redeemed — and no
	// amount of trying again moves it.
	it('resets the widget once the token it minted has been spent', async () => {
		let resets = 0;
		const card = await atSubmitted({ resets: () => (resets += 1) });

		expect(card.text('.takeover [part~="heading"]')).toBe('Thank you');
		expect(resets).toBe(1);
	});

	// the retry path, end to end: a refused submission, the donor's Try again, and a second press
	// that carries the token the reset produced rather than the one the server already spent.
	it('carries a fresh token into the attempt after a refused one', async () => {
		const posted: QuoteRequest[] = [];
		let resets = 0;
		const card = await atDetailsStep({
			resets: () => (resets += 1),
			ports: {
				quote: async (request) => {
					posted.push(request);
					throw { message: 'This gift was refused.', fix: 'Try again.' };
				}
			}
		});
		card.token('tok_first');
		type(card.find('#email'), 'donor@example.org');
		type(card.find('#first-name'), 'Ada');
		type(card.find('#last-name'), 'Lovelace');
		proceed(card);
		card.find('[part~="submit"]').click();
		await settle();

		expect(resets).toBe(1);
		// what the reset produced, arriving the way every token does.
		card.token('tok_second');
		// the retry lands on the review step, which is the earliest one still short of anything.
		primary(card).click();
		card.find('[part~="submit"]').click();
		await settle();

		expect(posted.map((request) => request.turnstileToken)).toEqual(['tok_first', 'tok_second']);
	});

	// the same hole the payment surface has. a challenge that will never mint a token leaves every
	// press to be refused by the endpoint with a sentence written for a developer, so the widget's
	// own error and timeout callbacks end here instead — on the screen the flow already has.
	it('turns a challenge that will never mint a token into a screen the donor can read', async () => {
		const card = await atDetailsStep();
		card.challengeUnavailable({
			message: 'This form could not run its security check.',
			fix: 'Check TURNSTILE_SITE_KEY.'
		});

		expect(shows(card, '.takeover .message')).toBe('This form could not run its security check.');
		// and the env-var name it came with is not on the donor's screen; see the payment surface's
		// own case above.
		expect(card.text('.takeover')).not.toContain('TURNSTILE_SITE_KEY');
	});

	// past a press there is an intent at the processor and possibly a charge against it, and the
	// challenge reporting on itself says nothing about what happened to that money.
	it('does not let that report end a gift that has already been submitted', async () => {
		const card = await atSubmitted();
		card.challengeUnavailable({ message: 'This form could not run its security check.' });

		expect(card.text('.takeover [part~="heading"]')).toBe('Thank you');
	});

	// the widget holds a registration inside the provider's own script, which no amount of
	// replacing the shadow tree collects. removing it is the other half of drawing it.
	it('takes the widget off the page when the element leaves the document', async () => {
		let stopped = 0;
		const card = await atDetailsStep({ stopped: () => (stopped += 1) });
		card.host.remove();
		await settle();

		expect(stopped).toBe(1);
	});
});

describe('a donor-advised fund’s window', () => {
	const DAF_CONFIG: FormConfig = {
		...CONFIG,
		providers: [...CONFIG.providers, { name: 'chariot', publishableKey: 'cid_x' }],
		paymentMethods: [...CONFIG.paymentMethods, 'daf']
	};

	// the fund's script asks for the gift on the donor's press and opens its window straight after,
	// so the element tells the flow of the press and answers in the same call — and the approval the
	// window closes on is what the gift is quoted with.
	it('answers the press in the same call and quotes the gift on the fund’s approval', async () => {
		const quoted: QuoteRequest[] = [];
		const card = await atReview({
			config: DAF_CONFIG,
			ports: {
				quote: async (request) => {
					quoted.push(request);
					return { paymentToken: 'grant_1', feeMinor: 100, totalMinor: 2600 };
				}
			}
		});
		const request = card.fund().opened();

		expect(request).toMatchObject({ email: expect.any(String), amountMinor: expect.any(Number) });
		expect(card.fund().opened()).toBeNull();

		card.fund().approved({ authorizationId: 'wfs_1', authorizedMinor: 2600 });
		await settle();

		expect(quoted).toHaveLength(1);
		expect(quoted[0]).toMatchObject({ method: 'daf', authorizationId: 'wfs_1' });
	});

	// the donor may change the amount inside the fund's window, and the grant is what the fund
	// approved — so the ending states the server's figures for it, not the form's, and names the fund
	// rather than a charge.
	it('states the granted figures on the ending, not the ones the form showed', async () => {
		const card = await atReview({
			config: DAF_CONFIG,
			ports: { quote: async () => ({ paymentToken: 'grant_1', feeMinor: 200, totalMinor: 5200 }) }
		});
		card.fund().opened();
		card.fund().approved({ authorizationId: 'wfs_1', authorizedMinor: 5200 });
		await settle();

		expect(card.text('.takeover [part~="heading"]')).toBe('Your gift is on its way');
		expect(card.text('.row.total .figure')).toBe('$52.00');
		expect(card.text('.row.total .row-label')).toBe('Grant requested');
		expect(shows(card, '.takeover .prose')).toBe(
			'Your fund has your grant request and pays it directly. Acme Relief Fund has been told your gift is coming.'
		);
	});

	it('tells the host page nothing of a grant the fund pays later', async () => {
		const success: unknown[] = [];
		const listener = (event: Event): void => {
			success.push((event as CustomEvent).detail);
		};
		document.addEventListener('bg-donate:success', listener);
		onTestFinished(() => document.removeEventListener('bg-donate:success', listener));
		const card = await atReview({
			config: DAF_CONFIG,
			ports: { quote: async () => ({ paymentToken: 'grant_1', feeMinor: 200, totalMinor: 5200 }) }
		});
		card.fund().opened();
		card.fund().approved({ authorizationId: 'wfs_1', authorizedMinor: 5200 });
		await settle();

		expect(card.text('.takeover [part~="heading"]')).toBe('Your gift is on its way');
		expect(success).toEqual([]);
	});

	it('sends the donor to the form’s landing page once the grant is requested', async () => {
		const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
		onTestFinished(() => assign.mockRestore());
		const landingUrl = 'https://www.example.org/thank-you';
		const card = await atReview({
			config: { ...DAF_CONFIG, landingUrl },
			ports: { quote: async () => ({ paymentToken: 'grant_1', feeMinor: 200, totalMinor: 5200 }) }
		});
		card.fund().opened();
		expect(assign).not.toHaveBeenCalled();
		card.fund().approved({ authorizationId: 'wfs_1', authorizedMinor: 5200 });
		await settle();

		expect(assign.mock.calls).toEqual([[landingUrl]]);
	});

	// the fund's own button is drawn off the flow's own reading, told on every patch: on the review
	// step of a one-time gift, and not once the donor has left it.
	it('tells the payment surface whether a fund is offered on every reading', async () => {
		const offers: boolean[] = [];
		const card = await atReview({
			config: DAF_CONFIG,
			offers: (offered) => offers.push(offered)
		});
		expect(offers.at(-1)).toBe(true);
		expect(offers).toContain(false);

		press(dot(card, 1));
		expect(offers.at(-1)).toBe(false);
	});

	it('keeps the window shut on a form offering no fund', async () => {
		const card = await atReview();
		expect(card.fund().opened()).toBeNull();
	});
});

/**
 * hooks for a block whose cases open the unit panel the pill mounts.
 *
 * the panel's machine moves the caret a frame after it opens, and a frame landing on a root already
 * taken down throws inside happy-dom (./unit-panel.dom.spec.ts), so each case waits a frame out.
 *
 * and happy-dom 20.11 throws reading a shadow root's `activeElement` while the caret stands in a root
 * around it: its walk up past the hosts reaches the document and reads `host` off it. an engine
 * answers `null` there (https://dom.spec.whatwg.org/#dom-documentorshadowroot-activeelement), and the
 * panel's machine reads its own root's on a frame after a pick has put the caret on the pill. the
 * getter answers so for the cases of the block that calls this alone, put back after each one.
 */
function opensTheUnitPanel(): void {
	const activeElementOf = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, 'activeElement');
	beforeEach(() => {
		Object.defineProperty(ShadowRoot.prototype, 'activeElement', {
			configurable: true,
			get(this: ShadowRoot) {
				try {
					return activeElementOf?.get?.call(this) ?? null;
				} catch (error) {
					if (error instanceof TypeError) return null;
					throw error;
				}
			}
		});
	});
	afterEach(async () => {
		await settle();
		if (activeElementOf !== undefined) {
			Object.defineProperty(ShadowRoot.prototype, 'activeElement', activeElementOf);
		}
	});
}

/** the unit pill on the How much line. */
const pill = (card: Mounted) => card.find('.amount-head > button');

/** the What you give panel the pill opens, in its own root inside the card. */
const unitPanel = (card: Mounted): ShadowRoot => {
	const host = [...card.shadow.querySelectorAll('*')].find((node) =>
		node.shadowRoot?.querySelector('[role="dialog"]')
	);
	if (host?.shadowRoot == null) throw new Error('the card mounted no unit panel');
	return host.shadowRoot;
};

/**
 * the ticker search's row for `symbol` once the debounced search has answered (`TICKER_DEBOUNCE_MS`
 * in ./ticker-search.ts), waited for by its arrival rather than by a fixed sleep a loaded runner
 * can outlast.
 */
const tickerRow = (card: Mounted, symbol: string): Promise<HTMLElement> =>
	vi.waitFor(
		() => {
			const row = unitPanel(card).querySelector<HTMLElement>(
				`[role="option"][data-value="stock:${symbol}"]`
			);
			if (row === null) throw new Error(`the search has not listed ${symbol} yet`);
			return row;
		},
		{ timeout: TICKER_DEBOUNCE_MS * 20 }
	);

/**
 * the donor picking the row keyed `value` (`unitKey` in ./unit.ts, `currency:<code>` for a currency):
 * a coin or a stock is the drawer's Crypto or Stocks row first, which is what puts the coins or the
 * ticker search in the pill's list, then the pill's row.
 */
async function give(card: Mounted, value: string): Promise<void> {
	const rail = value.startsWith('coin:') ? 'crypto' : value.startsWith('stock:') ? 'stock' : null;
	const row = rail === null ? null : card.find(`.ds-option-row[data-method="${rail}"]`);
	if (row !== null && row.getAttribute('aria-current') !== 'true') {
		row.click();
		await settle();
	}
	pill(card).click();
	await settle();
	(unitPanel(card).querySelector(`[role="option"][data-value="${value}"]`) as HTMLElement).click();
	await settle();
}

/** the one box a coin amount or a share count is typed in. */
const quantity = (card: Mounted) => card.find('#quantity-entry') as HTMLInputElement;

/** past the estimate's debounce (`ESTIMATE_DEBOUNCE_MS` in ./checkout.machine.ts) and its answer. */
const priced = () => new Promise((resolve) => setTimeout(resolve, ESTIMATE_DEBOUNCE_MS + 20));

/** the details step given and pressed on, from whichever first step the card is on. */
async function throughDetails(card: Mounted): Promise<void> {
	proceed(card);
	type(card.find('#email'), 'donor@example.org');
	type(card.find('#first-name'), 'Ada');
	type(card.find('#last-name'), 'Lovelace');
	proceed(card);
	await settle();
}

describe('what the donor gives, on the first step', () => {
	const COINS: NonNullable<FormConfig['coins']> = [
		{
			coin: 'btc',
			ticker: 'btc',
			name: 'Bitcoin',
			network: 'Bitcoin',
			memoRequired: false,
			logo: 'https://processor.example/btc.svg'
		},
		{ coin: 'eth', ticker: 'eth', name: 'Ethereum', network: 'Ethereum', memoRequired: false }
	];
	const WITH_CRYPTO: FormConfig = {
		...CONFIG,
		paymentMethods: ['card', 'ach', 'crypto'],
		coins: COINS
	};
	const WITH_EVERYTHING: FormConfig = {
		...WITH_CRYPTO,
		paymentMethods: [...PAYMENT_METHODS]
	};
	/** a surface that can price a coin and save a pledge, which is what offers each on this step. */
	const UNIT_PORTS: Partial<CheckoutPorts> = {
		estimate: async () => 48_210,
		pledges: {
			id: () => 'pledge_1',
			save: async () => ({ paymentToken: 'pledge_1', feeMinor: 0, totalMinor: 0 }),
			told: async () => {}
		}
	};
	const amountHead = (card: Mounted) => card.find('.amount-head');

	opensTheUnitPanel();

	/** the amount group's accessible name, its `aria-labelledby` ids' words joined as the name is. */
	const groupName = (card: Mounted) => {
		const group = card.find('.amount-head').closest('fieldset') as HTMLElement;
		return (group.getAttribute('aria-labelledby') ?? '')
			.split(' ')
			.map((id) => card.find(`#${id}`).textContent?.trim() ?? '')
			.filter((words) => words !== '')
			.join(' ');
	};

	// a tile is named by its symbol alone, so the code reaches a screen reader through the group's
	// name where nothing on the line says it.
	it('draws nothing after How much where the form takes its currency alone', async () => {
		const card = await mount();
		const head = amountHead(card);

		expect((head.querySelector('button') as HTMLElement).hidden).toBe(true);
		expect(head.querySelector('[role="button"]')).toBeNull();
		// what the line shows: every child not hidden and not the visually hidden name, by its words.
		const shown = [...head.children]
			.filter((child) => !(child as HTMLElement).hidden && !child.classList.contains('vh'))
			.map((child) => child.textContent?.trim() ?? '')
			.filter((words) => words !== '');
		expect(shown).toEqual(['How much']);
		expect(groupName(card)).toBe('How much USD');
	});

	/** the image each disc in the pill draws, in the order they stack. */
	const discs = (card: Mounted) =>
		[...pill(card).querySelectorAll('.ds-avatar-group > .ds-avatar')].map(
			(disc) => disc.querySelector('img')?.getAttribute('src') ?? ''
		);
	/** the drawer's row for `method`, pressed. */
	const pickRail = async (card: Mounted, method: PaymentMethod) => {
		card.find(`.ds-option-row[data-method="${method}"]`).click();
		await settle();
	};

	it('draws a pill holding the coin once crypto is picked', async () => {
		const card = await mount({ config: WITH_CRYPTO, ports: UNIT_PORTS });
		await pickRail(card, 'crypto');
		const button = pill(card);

		expect(button.hidden).toBe(false);
		// the pill's own name says the unit now, so the group's does not say it again.
		expect(groupName(card)).toBe('How much');
		expect(button.getAttribute('aria-haspopup')).toBe('dialog');
		expect(button.getAttribute('aria-expanded')).toBe('false');
		expect(button.getAttribute('aria-label')).toBe('Crypto: BTC');
		expect(button.querySelector('.unit-code')?.textContent).toBe('BTC');
		expect(button.querySelector('.ds-avatar-group')?.getAttribute('aria-hidden')).toBe('true');
		expect(
			[...button.querySelectorAll('.ds-avatar')].every((disc) =>
				disc.classList.contains('ds-avatar-xs')
			)
		).toBe(true);
		expect(discs(card)).toEqual(['https://processor.example/btc.svg']);
	});

	// where the caret ends is ./element.browser.spec.ts's: the panel's machine puts it back in its
	// box a frame after a pick, which an engine refuses on a panel no longer shown and happy-dom,
	// which shows no popover, does not. what is asserted here is that the card puts it on the pill.
	it('opens the panel from the pill, and puts the caret back on the pill after a pick', async () => {
		const card = await mount({ config: WITH_CRYPTO, ports: UNIT_PORTS });
		await pickRail(card, 'crypto');
		const dialog = unitPanel(card).querySelector('[role="dialog"]') as HTMLElement;
		expect(dialog.getAttribute('aria-label')).toBe('What you give');

		pill(card).click();
		await settle();
		expect(pill(card).getAttribute('aria-expanded')).toBe('true');
		expect(unitPanel(card).activeElement).toBe(unitPanel(card).querySelector('[role="combobox"]'));
		expect(
			[...unitPanel(card).querySelectorAll('[role="option"]')].map((row) =>
				row.getAttribute('data-value')
			)
		).toEqual(['coin:btc', 'coin:eth']);
		let focused = 0;
		pill(card).addEventListener('focus', () => {
			focused += 1;
		});

		(
			unitPanel(card).querySelector('[role="option"][data-value="coin:eth"]') as HTMLElement
		).click();
		await settle();

		expect(pill(card).getAttribute('aria-expanded')).toBe('false');
		expect(pill(card).getAttribute('aria-label')).toBe('Crypto: ETH');
		expect(pill(card).querySelector('.unit-code')?.textContent).toBe('ETH');
		expect(focused).toBe(1);
	});

	it('closes the panel on a second press of the pill', async () => {
		const card = await mount({ config: WITH_CRYPTO, ports: UNIT_PORTS });
		await pickRail(card, 'crypto');
		pill(card).click();
		await settle();

		pill(card).click();
		await settle();

		expect(pill(card).getAttribute('aria-expanded')).toBe('false');
		expect(pill(card).getAttribute('aria-label')).toBe('Crypto: BTC');
	});

	/** a card on the everything deployment with AAPL picked, as a donor searches for it. */
	const giveStock = async (options: Options = {}) => {
		const card = await mount({
			config: WITH_EVERYTHING,
			ports: UNIT_PORTS,
			searchTickers: async () => [{ symbol: 'AAPL', name: 'Apple Inc.', priceMinor: null }],
			...options
		});
		await pickRail(card, 'stock');
		pill(card).click();
		await settle();
		const box = unitPanel(card).querySelector('[role="combobox"]') as HTMLInputElement;
		type(box, 'aa');
		(await tickerRow(card, 'AAPL')).click();
		await settle();
		return card;
	};

	/** whether the currency's tiles are on the step. */
	const tilesShown = (card: Mounted) =>
		card.all('[part~="amount-option"]').every((tile) => tile.closest('[hidden]') === null);
	/** the box's trailing slot, the field's suffix, as it shows: unshown it reads as nothing. */
	const trailGroup = (card: Mounted) =>
		quantity(card)
			.closest('[part~="amount-input"]')
			?.querySelector(':scope > .ds-field-affix.ds-field-suffix') as HTMLElement;
	const trail = (card: Mounted) => {
		const suffix = trailGroup(card);
		return [suffix.hidden ? '' : (suffix.textContent ?? '')];
	};

	it('takes a coin amount in one box named Amount, its dollar estimate in the trailing slot', async () => {
		const card = await mount({ config: WITH_CRYPTO, ports: UNIT_PORTS });
		await give(card, 'coin:btc');

		expect(tilesShown(card)).toBe(false);
		expect(card.find(`label[for="quantity-entry"]`).textContent).toBe('Amount');
		expect(trail(card)).toEqual(['']);

		type(quantity(card), '0.005');
		await priced();

		expect(trailGroup(card).getAttribute('aria-hidden')).toBe('true');
		expect(trail(card)).toEqual(['~$482.10']);
		expect(card.shadow.textContent).not.toContain('valued in US dollars');
	});

	it('puts the caret in the box on a press of its trailing estimate', async () => {
		const card = await mount({ config: WITH_CRYPTO, ports: UNIT_PORTS });
		await give(card, 'coin:btc');
		type(quantity(card), '0.005');
		await priced();
		quantity(card).blur();

		const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true });
		trailGroup(card).dispatchEvent(press);

		expect(press.defaultPrevented).toBe(true);
		expect(card.shadow.activeElement).toBe(quantity(card));
	});

	it('describes the coin amount’s box by its estimate in words while one is drawn', async () => {
		const card = await mount({ config: WITH_CRYPTO, ports: UNIT_PORTS });
		await give(card, 'coin:btc');
		expect(quantity(card).hasAttribute('aria-describedby')).toBe(false);

		type(quantity(card), '0.005');
		await priced();

		expect(quantity(card).getAttribute('aria-describedby')).toBe('quantity-estimate');
		expect(card.find('#quantity-estimate').textContent).toBe('About $482.10 in US dollars');
		// the registry's hidden text, since the estimate drawn in the box's suffix is hidden from it.
		expect(card.find('#quantity-estimate').className).toBe('ds-sr-only');
		expect(card.find('.ds-field-suffix').getAttribute('aria-hidden')).toBe('true');

		type(quantity(card), '');
		await priced();
		expect(quantity(card).hasAttribute('aria-describedby')).toBe(false);
	});

	it('moves the estimate under the box where the typed amount and it cannot share the box', async () => {
		// happy-dom lays nothing out: the box is 200 wide here, as the `inline-size` `contentRoom` in
		// ./views.ts reads, with whatever inline padding happy-dom computes for it, and a character
		// set in the span the value is read in is 10, so a 24-character amount is wider than the box
		// and a five-character one leaves room beside the estimate.
		const proto = HTMLElement.prototype;
		const own = {
			clientWidth: Object.getOwnPropertyDescriptor(proto, 'clientWidth'),
			getBoundingClientRect: Object.getOwnPropertyDescriptor(proto, 'getBoundingClientRect')
		};
		const laid = proto.getBoundingClientRect;
		const drawn = window.getComputedStyle;
		const padding = vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
			const face = drawn(element, pseudo);
			if (!(element instanceof HTMLInputElement)) return face;
			return new Proxy(face, {
				get(target, key) {
					if (key === 'getPropertyValue') {
						return (name: string) =>
							name === 'inline-size' ? '200px' : target.getPropertyValue(name);
					}
					const value: unknown = Reflect.get(target, key);
					return typeof value === 'function' ? value.bind(target) : value;
				}
			});
		});
		Object.defineProperty(proto, 'getBoundingClientRect', {
			configurable: true,
			writable: true,
			value(this: HTMLElement): DOMRect {
				if (!this.classList.contains('adorn-measure')) return laid.call(this);
				return new DOMRect(0, 0, (this.textContent ?? '').length * 10, 0);
			}
		});
		try {
			const card = await mount({ config: WITH_CRYPTO, ports: UNIT_PORTS });
			await give(card, 'coin:btc');
			const tray = quantity(card).closest('.tiles') as HTMLElement;
			expect(tray.hasAttribute('data-figure')).toBe(false);

			type(quantity(card), '0.005');
			await priced();
			expect(tray.getAttribute('data-figure')).toBe('inside');

			type(quantity(card), '1234.5678901234567890123');
			await priced();
			expect(tray.getAttribute('data-figure')).toBe('below');
			expect(shows(card, '.unit-figure')).toBe('~$482.10');
			expect(trail(card)).toEqual(['~$482.10']);

			type(quantity(card), '0.005');
			await priced();
			expect(tray.getAttribute('data-figure')).toBe('inside');
		} finally {
			padding.mockRestore();
			for (const [name, descriptor] of Object.entries(own)) {
				if (descriptor === undefined) Reflect.deleteProperty(proto, name);
				else Object.defineProperty(proto, name, descriptor);
			}
		}
	});

	it('takes a share count in the same box labelled How many shares, with no estimate without a price', async () => {
		const card = await giveStock();
		type(quantity(card), '50');
		await priced();

		expect(tilesShown(card)).toBe(false);
		expect(card.find(`label[for="quantity-entry"]`).textContent).toBe('How many shares');
		expect(trail(card)).toEqual(['']);
		expect(quantity(card).closest('.tiles')?.hasAttribute('data-figure')).toBe(false);
		expect(shows(card, '.unit-figure')).toBe('');
		expect(quantity(card).hasAttribute('aria-describedby')).toBe(false);
		expect(pill(card).getAttribute('aria-label')).toBe('Stock: AAPL');
	});

	it('estimates the shares in the trailing slot where the search answers a price', async () => {
		const card = await mount({
			config: WITH_EVERYTHING,
			ports: UNIT_PORTS,
			searchTickers: async () => [{ symbol: 'AAPL', name: 'Apple Inc.', priceMinor: 23_280 }]
		});
		await pickRail(card, 'stock');
		pill(card).click();
		await settle();
		type(unitPanel(card).querySelector('[role="combobox"]') as HTMLInputElement, 'aa');
		(await tickerRow(card, 'AAPL')).click();
		await settle();

		type(quantity(card), '50');
		await settle();

		expect(trail(card)).toEqual(['~$11,640.00']);
		expect(card.find('#quantity-estimate').textContent).toBe('About $11,640.00 in US dollars');
	});

	const cadences = (card: Mounted) =>
		card.all('[part~="frequency-option"] input') as HTMLInputElement[];

	it('holds a coin gift to one-time, naming each repeating cadence unavailable, every cadence a real control', async () => {
		const card = await mount({ config: WITH_CRYPTO, ports: UNIT_PORTS });
		expect(cadences(card).map((input) => input.getAttribute('aria-disabled'))).toEqual([
			null,
			null,
			null
		]);

		await give(card, 'coin:btc');
		const [oneTime, monthly, yearly] = cadences(card);

		expect(monthly?.getAttribute('aria-label')).toBe('Monthly, not available for crypto gifts');
		expect(yearly?.getAttribute('aria-label')).toBe('Yearly, not available for crypto gifts');
		for (const repeating of [monthly, yearly]) {
			expect(repeating?.getAttribute('aria-disabled')).toBe('true');
			expect(repeating?.hasAttribute('aria-describedby')).toBe(false);
			expect(repeating?.disabled).toBe(false);
		}
		expect(oneTime?.hasAttribute('aria-disabled')).toBe(false);
		expect(oneTime?.hasAttribute('aria-label')).toBe(false);

		press(monthly as HTMLElement);

		expect(oneTime?.checked).toBe(true);
		expect(monthly?.checked).toBe(false);
	});

	it('names Monthly unavailable for a stock gift', async () => {
		const card = await giveStock();

		expect(cadences(card)[1]?.getAttribute('aria-label')).toBe(
			'Monthly, not available for stock gifts'
		);
		expect(cadences(card)[1]?.getAttribute('aria-disabled')).toBe('true');
	});

	it('draws the brands’ rows with the registry’s marks, Apple’s in the name’s ink', async () => {
		const card = await mount({
			config: WITH_EVERYTHING,
			ports: UNIT_PORTS,
			wallets: ['apple_pay', 'google_pay']
		});
		const logo = (method: string) =>
			card.find(`.ds-option-row[data-method="${method}"] .ds-option-row-logo`);

		expect(logo('apple_pay').classList.contains('ds-option-row-logo-brand')).toBe(true);
		expect(logo('apple_pay').querySelector('svg')?.getAttribute('fill')).toBe('currentColor');
		for (const method of ['google_pay', 'paypal', 'venmo', 'daf', 'crypto']) {
			expect(logo(method).classList.contains('ds-option-row-logo-brand')).toBe(false);
			expect(logo(method).querySelector('img')?.getAttribute('alt')).toBe('');
		}
		expect(logo('card').querySelector('svg')?.getAttribute('stroke')).toBe('currentColor');
	});

	const BTC_QUOTE: Quote = {
		paymentToken: 'don_btc',
		feeMinor: 0,
		totalMinor: 48_210,
		deposit: {
			address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
			memo: null,
			coin: 'btc',
			network: 'Bitcoin',
			coinAmount: '0.005',
			validUntil: '2023-11-21T12:00:00.000Z',
			qr: { rows: ['110', '011', '101'] }
		}
	};

	it('goes from a coin picked on step 1 through the details and the review to its address', async () => {
		const quotes: QuoteRequest[] = [];
		const steps: string[] = [];
		const card = await mount({
			config: WITH_CRYPTO,
			ports: {
				...UNIT_PORTS,
				quote: async (request) => {
					quotes.push(request);
					return BTC_QUOTE;
				}
			}
		});
		await give(card, 'coin:btc');
		type(quantity(card), '0.005');
		await priced();
		// every screen the card shows on the way, read as each patch lands.
		const watch = new MutationObserver(() => {
			const shown = card.all('.step, .takeover').find((node) => !node.hidden);
			const name = shown?.classList.contains('step-give') ? 'give' : (shown?.className ?? '');
			if (steps.at(-1) !== name) steps.push(name);
		});
		watch.observe(card.shadow, { attributes: true, subtree: true, attributeFilter: ['hidden'] });
		onTestFinished(() => watch.disconnect());

		await throughDetails(card);
		card.find('.step-give [part~="submit"]').click();
		await settle();

		expect(steps.slice(-2)).toEqual(['give', 'step takeover']);
		expect(card.text('.takeover [part~="heading"]')).toBe('Send your gift');
		expect(quotes.map((request) => [request.method, request.coin])).toEqual([['crypto', 'btc']]);
		expect(card.text('[part~="card"]')).not.toContain(CONFIG.deductibilityStatement);
	});

	it('goes back to step 1 from the address by its mark, with what the donor gives kept', async () => {
		const card = await mount({
			config: WITH_CRYPTO,
			ports: { ...UNIT_PORTS, quote: async () => BTC_QUOTE }
		});
		await give(card, 'coin:btc');
		type(quantity(card), '0.005');
		await priced();
		await throughDetails(card);
		card.find('.step-give [part~="submit"]').click();
		await settle();

		dot(card, 1).click();
		await settle();

		expect(card.find('.step').hidden).toBe(false);
		expect(card.shadow.activeElement).toBe(card.find('.step [part~="heading"]'));
		expect(pill(card).getAttribute('aria-label')).toBe('Crypto: BTC');
		expect(quantity(card).value).toBe('0.005');
	});

	it('goes from a stock picked on step 1 through the details and its review to the stock pending screen', async () => {
		const saved: unknown[] = [];
		const card = await giveStock({
			config: {
				...WITH_EVERYTHING,
				program: {
					mode: 'choice',
					options: [{ id: 'prg_water', name: 'Clean water' }]
				}
			},
			ports: {
				...UNIT_PORTS,
				pledges: {
					id: () => 'pledge_1',
					save: async (request) => {
						saved.push(request);
						return {
							paymentToken: 'pledge_1',
							feeMinor: 0,
							totalMinor: 0,
							pledge: {
								id: 'pledge_1',
								method: 'stock',
								reference: 'ACME-AAPL-7Q2D',
								receiptTo: 'donor@example.org',
								ticker: 'AAPL',
								shares: '50',
								deliverTo: 'Harbor Street Securities',
								dtcNumber: '0164',
								accountNumber: 'Z12-345678',
								accountName: 'Acme Relief Fund'
							}
						};
					},
					told: async () => {}
				}
			}
		});
		type(quantity(card), '50');

		await throughDetails(card);

		// the review step, as drawn: the gift as a list, no program having been picked, and Continue in
		// place of a receipt and a payment box. nothing is saved until Continue is pressed.
		expect(card.find('.step-give').hidden).toBe(false);
		expect(card.text('.step-give h2')).toBe('Review your stock gift');
		expect(saved).toEqual([]);
		expect(
			card
				.all('.step-give .pledge-summary .pledge-row')
				.map((row) => [row.querySelector('dt')?.textContent, row.querySelector('dd')?.textContent])
		).toEqual([['Gift', '50 shares of AAPL']]);
		expect(card.find('.step-give [part~="summary"]').hidden).toBe(true);
		expect(card.all('.step-give .ds-list-row-static')).toEqual([]);
		expect(card.find('.step-give .group:has(> [part~="payment"])').hidden).toBe(true);
		expect(card.find('[part~="submit"]').textContent).toBe('Continue');

		card.find('[part~="submit"]').click();
		await settle();

		expect(card.find('.step-give').hidden).toBe(true);
		expect(card.text('.takeover [part~="heading"]')).toBe('Your stock gift is pending');
		expect(saved).toEqual([expect.objectContaining({ ticker: 'AAPL', shares: '50' })]);
		expect(card.text('[part~="card"]')).not.toContain(CONFIG.deductibilityStatement);

		// telling the organisation commits the gift.
		primary(card).click();
		await settle();

		expect(card.text('.takeover [part~="heading"]')).toBe('Thank you');
	});

	it('heads the review step Review again once the donor switches from stock to card', async () => {
		const card = await giveStock();
		type(quantity(card), '50');
		await throughDetails(card);
		expect(card.text('.step-give h2')).toBe('Review your stock gift');

		dot(card, 1).click();
		await settle();
		// the mark that leads to the step names the step, whatever is being given.
		expect(dot(card, 3).textContent).toBe('3Review, step 3 of 3');
		await pickRail(card, 'card');
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		await throughDetails(card);

		expect(card.text('.step-give h2')).toBe('Review');
	});

	it.each<[string, Program]>([
		['picked', { mode: 'choice', options: [{ id: 'prg_water', name: 'Clean water' }] }],
		['fixed by the form', { mode: 'pinned', name: 'Clean water' }]
	])('names the program %s for a stock gift on its review step', async (_, program) => {
		const card = await giveStock({ config: { ...WITH_EVERYTHING, program } });
		type(quantity(card), '50');
		if (program.mode === 'choice') await choose(card, 'program', 'Clean water');

		await throughDetails(card);

		expect(
			card
				.all('.step-give .pledge-summary .pledge-row')
				.map((row) => [row.querySelector('dt')?.textContent, row.querySelector('dd')?.textContent])
		).toEqual([
			['Gift', '50 shares of AAPL'],
			['Program', 'Clean water']
		]);
	});

	describe('a stock press held on a widget asking the donor', () => {
		const AAPL_PLEDGE = (id: string): Quote => ({
			paymentToken: id,
			feeMinor: 0,
			totalMinor: 0,
			pledge: {
				id,
				method: 'stock',
				reference: 'ACME-AAPL-7Q2D',
				receiptTo: 'donor@example.org',
				ticker: 'AAPL',
				shares: '50',
				deliverTo: 'Harbor Street Securities',
				dtcNumber: '0164',
				accountNumber: 'Z12-345678',
				accountName: 'Acme Relief Fund'
			}
		});
		/** the review step's challenge box, beside the Continue that saves the pledge. */
		const reviewBox = (card: Mounted) => card.find('.step-give .challenge');
		/** the details given and the review step's Continue pressed. */
		const pressed = async (card: Mounted) => {
			await throughDetails(card);
			card.find('[part~="submit"]').click();
			await settle();
		};

		it('draws the puzzle in the review step’s box, and saves once on the token it mints', async () => {
			const drawn: HTMLElement[] = [];
			const saves: (QuoteRequest | StockPledgeRequest)[] = [];
			const card = await giveStock({
				mints: false,
				redraws: (node) => void drawn.push(node),
				ports: {
					...UNIT_PORTS,
					pledges: {
						id: () => 'pledge_1',
						save: async (request) => {
							saves.push(request);
							return AAPL_PLEDGE('pledge_1');
						},
						told: async () => {}
					}
				}
			});
			type(quantity(card), '50');
			await pressed(card);

			card.interactive(true);
			await settle();

			expect(card.find('.step-give').hidden).toBe(false);
			expect(drawn.length).toBeGreaterThan(0);
			expect(drawn.every((node) => node === reviewBox(card))).toBe(true);
			expect(reviewBox(card).closest('[hidden]')).toBeNull();
			expect(saves).toEqual([]);

			card.token('tk_solved');
			await settle();

			expect(saves.map((save) => save.turnstileToken)).toEqual(['tk_solved']);
			expect(card.text('.takeover [part~="heading"]')).toBe('Your stock gift is pending');
		});

		// the puzzle is in the card interior and is what the donor acts on, so the interior drops the
		// busy flag while it asks, as the review step's does, and the press keeps it.
		it('takes the busy flag off the card interior while the donor is solving, leaving it on Continue', async () => {
			const card = await giveStock({ mints: false });
			type(quantity(card), '50');
			await pressed(card);
			expect(card.find('.card-body').getAttribute('aria-busy')).toBe('true');

			card.interactive(true);
			await settle();

			expect(card.find('.card-body').hasAttribute('aria-busy')).toBe(false);
			expect(card.find('.step-give [part~="submit"]').getAttribute('aria-busy')).toBe('true');

			card.interactive(false);
			await settle();

			expect(card.find('.card-body').getAttribute('aria-busy')).toBe('true');
		});

		it('presses a failed save again on Try again, with its puzzle on the review step', async () => {
			const drawn: HTMLElement[] = [];
			const saves: (QuoteRequest | StockPledgeRequest)[] = [];
			let resets = 0;
			const card = await giveStock({
				mints: false,
				redraws: (node) => void drawn.push(node),
				resets: () => void (resets += 1),
				ports: {
					...UNIT_PORTS,
					pledges: {
						id: () => 'pledge_1',
						save: async (request) => {
							saves.push(request);
							if (saves.length === 1) throw new TypeError('Failed to fetch');
							return AAPL_PLEDGE('pledge_1');
						},
						told: async () => {}
					}
				}
			});
			type(quantity(card), '50');
			await pressed(card);
			card.token('tk_first');
			await settle();
			expect(primary(card).textContent).toBe('Try again');
			const resetBeforeRetry = resets;

			primary(card).click();
			await settle();
			card.find('[part~="submit"]').click();
			await settle();
			card.interactive(true);
			await settle();

			expect(card.find('.takeover').hidden).toBe(true);
			expect(card.find('.step-give').hidden).toBe(false);
			const shown = card
				.all('button')
				.filter((button) => button.closest('[hidden]') === null)
				.map((button) => button.textContent ?? '');
			expect(shown.some((words) => words.startsWith('Donate'))).toBe(false);
			expect(resetBeforeRetry).toBeGreaterThan(0);
			expect(resets).toBe(resetBeforeRetry);
			expect(drawn.length).toBeGreaterThan(0);
			expect(drawn.every((node) => node === reviewBox(card))).toBe(true);
			expect(reviewBox(card).closest('[hidden]')).toBeNull();

			card.token('tk_solved');
			await settle();

			expect(saves.map((save) => save.turnstileToken)).toEqual(['tk_first', 'tk_solved']);
			expect(card.text('.takeover [part~="heading"]')).toBe('Your stock gift is pending');
		});
	});

	it('keeps the tiles and Other for the currency, and no box for a quantity', async () => {
		const card = await mount({ config: WITH_CRYPTO, ports: UNIT_PORTS });

		expect(tilesShown(card)).toBe(true);
		expect(card.all('[part~="amount-option"]').at(-1)?.textContent).toBe('Other');
		expect(quantity(card).closest('[part~="amount-input"]')?.closest('[hidden]')).not.toBeNull();
	});

	// the card box carries money alone, so on a form whose first step offers a coin its failure to
	// come up is held rather than said (`paymentUnavailable` in ./checkout.machine.ts).
	const BOX_DOWN = { message: 'This form cannot take a payment right now.', fix: 'Check the key.' };

	it('keeps the first step when the card box never came up, and still gives a coin', async () => {
		const card = await mount({
			config: WITH_CRYPTO,
			ports: { ...UNIT_PORTS, quote: async () => BTC_QUOTE }
		});
		card.unavailable(BOX_DOWN);
		await settle();
		expect(card.find('.step').hidden).toBe(false);
		expect(card.find('.takeover').hidden).toBe(true);

		await give(card, 'coin:btc');
		type(quantity(card), '0.005');
		await priced();
		await throughDetails(card);
		card.find('.step-give [part~="submit"]').click();
		await settle();

		expect(card.text('.takeover [part~="heading"]')).toBe('Send your gift');
	});

	it('refuses a gift of money with the box’s words at Review, and Try again goes to step 1', async () => {
		const card = await mount({ config: WITH_CRYPTO, ports: UNIT_PORTS });
		card.unavailable(BOX_DOWN);
		await settle();
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);

		await throughDetails(card);

		expect(shows(card, '.takeover .message')).toBe(BOX_DOWN.message);
		expect(card.text('.takeover')).not.toContain('Check the key');
		expect(primary(card).textContent).toBe('Try again');

		primary(card).click();
		await settle();

		expect(card.find('.step').hidden).toBe(false);
		expect(card.find('.takeover').hidden).toBe(true);
	});

	// the same, from the card processor's script failing to load behind the real payment surface
	// rather than from a report handed in: the surface says the card is down (`sayWhatIsLeft` in
	// ./embed/surface.ts), and the flow decides what that leaves.
	describe('with the card processor’s script failing to load', () => {
		const STRIPE_DOWN: PaymentSeams = {
			stripe: { load: () => Promise.resolve(null), delay: () => () => {} }
		};
		/** the sentence ./embed/stripe.ts says when its fields never came up. */
		const NO_FIELDS =
			'The payment details on this form did not load, and nothing was charged. Reload the page ' +
			'to try again.';
		const CARD_AND_CRYPTO: FormConfig = { ...WITH_CRYPTO, paymentMethods: ['card', 'crypto'] };

		it('keeps the first step and gives a coin through to its address', async () => {
			const card = await mount({
				config: CARD_AND_CRYPTO,
				ports: { ...UNIT_PORTS, quote: async () => BTC_QUOTE },
				seams: STRIPE_DOWN
			});
			expect(card.find('.step').hidden).toBe(false);
			expect(card.find('.takeover').hidden).toBe(true);

			await give(card, 'coin:btc');
			type(quantity(card), '0.005');
			await priced();
			await throughDetails(card);
			card.find('.step-give [part~="submit"]').click();
			await settle();

			expect(card.text('.takeover [part~="heading"]')).toBe('Send your gift');
		});

		it('refuses a gift of money with the card’s sentence once it reaches the payment step', async () => {
			const card = await mount({ config: CARD_AND_CRYPTO, ports: UNIT_PORTS, seams: STRIPE_DOWN });
			press(card.all('[part~="amount-option"] input')[0] as HTMLElement);

			await throughDetails(card);

			expect(shows(card, '.takeover .message')).toBe(NO_FIELDS);
		});

		it('gives a stock through to the pending screen', async () => {
			const card = await giveStock({
				config: { ...CONFIG, paymentMethods: ['card', 'stock'] },
				ports: {
					...UNIT_PORTS,
					pledges: {
						id: () => 'pledge_1',
						save: async () => ({
							paymentToken: 'pledge_1',
							feeMinor: 0,
							totalMinor: 0,
							pledge: {
								id: 'pledge_1',
								method: 'stock',
								reference: 'ACME-AAPL-7Q2D',
								receiptTo: 'donor@example.org',
								ticker: 'AAPL',
								shares: '50',
								deliverTo: 'Harbor Street Securities',
								dtcNumber: '0164',
								accountNumber: 'Z12-345678',
								accountName: 'Acme Relief Fund'
							}
						}),
						told: async () => {}
					}
				},
				seams: STRIPE_DOWN
			});
			type(quantity(card), '50');

			await throughDetails(card);
			card.find('[part~="submit"]').click();
			await settle();

			expect(card.text('.takeover [part~="heading"]')).toBe('Your stock gift is pending');
		});

		it('goes unavailable with the card’s sentence where the form offers its processor’s rails alone', async () => {
			const card = await mount({ config: CONFIG, ports: UNIT_PORTS, seams: STRIPE_DOWN });

			expect(card.find('.step').hidden).toBe(true);
			expect(shows(card, '.takeover .message')).toBe(NO_FIELDS);
		});
	});
});

describe('a method PayPal says this donor cannot use', () => {
	const VENMO_FIRST: FormConfig = {
		...CONFIG,
		providers: [
			...CONFIG.providers,
			{ name: 'paypal', publishableKey: 'live_client_id' },
			{ name: 'chariot', publishableKey: 'cid_x' }
		],
		paymentMethods: ['venmo', 'card', 'ach', 'paypal']
	};
	const label = (card: Mounted) => card.text('.step:not([hidden]) [part~="action"]');

	/** PayPal's SDK behind the real payment surface, its answers held until `answer` is called. */
	function heldPaypal(eligible: readonly string[], eligibleToRepeat = eligible) {
		let answer: () => void = () => {};
		const asked = new Promise<void>((resolve) => (answer = resolve));
		const session = () => ({
			start: () => new Promise<unknown>(() => {}),
			destroy: () => {},
			cancel: () => {}
		});
		const seams: PaymentSeams = {
			stripe: { load: () => new Promise(() => {}), delay: () => () => {} },
			chariot: { load: () => new Promise(() => {}), delay: () => () => {} },
			paypal: {
				delay: () => () => {},
				load: async () => ({
					createInstance: async () => ({
						findEligibleMethods: async ({ paymentFlow }) => {
							await asked;
							const able = paymentFlow === 'RECURRING_PAYMENT' ? eligibleToRepeat : eligible;
							return { isEligible: (method: string) => able.includes(method) };
						},
						createPayPalOneTimePaymentSession: session,
						createVenmoOneTimePaymentSession: session,
						createPayPalSubscriptionPaymentSession: session
					})
				})
			}
		};
		return {
			seams,
			answer: async () => {
				answer();
				await settle();
			}
		};
	}

	it('leaves the first step’s button and its drawer, and stays where PayPal takes it', async () => {
		const ruledOut = heldPaypal(['paypal']);
		const card = await mount({ config: VENMO_FIRST, seams: ruledOut.seams });
		expect(label(card)).toBe('Continue with Venmo');
		await ruledOut.answer();
		expect(label(card)).toBe('Continue with card');
		expect(card.all('.ds-option-row').map((row) => row.dataset.method)).toEqual([
			'card',
			'ach',
			'paypal'
		]);

		const taken = heldPaypal(['paypal', 'venmo']);
		const other = await mount({ config: VENMO_FIRST, seams: taken.seams });
		await taken.answer();
		expect(label(other)).toBe('Continue with Venmo');
	});

	it('gives the review step to the card, its fields and its total, and sends the gift on it', async () => {
		const paypal = heldPaypal(['paypal']);
		const quoted: QuoteRequest[] = [];
		const card = await mount({
			config: VENMO_FIRST,
			seams: paypal.seams,
			ports: {
				quote: async (request) => {
					quoted.push(request);
					return { paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 };
				}
			}
		});
		await throughDetails(card);
		const donate = card.find('[part~="submit"]');
		const box = card.find('.step-give .group:has(> [part~="payment"])');
		expect(donate.textContent).toBe('Donate');
		expect(box.hidden).toBe(true);

		await paypal.answer();
		expect(donate.textContent).toBe('Donate');
		expect(card.text('.row.total .figure')).toBe('$26.06');
		expect(box.hidden).toBe(false);

		donate.click();
		await settle();
		expect(quoted.map((request) => request.method)).toEqual(['card']);
	});

	// the fund's own button in the box is its press, so Donate goes with the caret on it.
	it('says so on the review step, and keeps a keyboard there where Donate goes', async () => {
		const paypal = heldPaypal(['paypal']);
		const card = await mount({
			config: { ...VENMO_FIRST, paymentMethods: ['venmo', 'daf', 'card'] },
			seams: paypal.seams
		});
		await throughDetails(card);
		card.find('[part~="submit"]').focus();

		await paypal.answer();
		expect(card.text('[role="status"]')).toBe(
			'Venmo isn’t available for this gift. You can pay with donor-advised fund.'
		);
		expect(card.shadow.activeElement).toBe(card.find('[part~="payment"]'));
	});

	it('names no other method where none takes the gift', async () => {
		const paypal = heldPaypal(['paypal']);
		const card = await mount({
			config: {
				...VENMO_FIRST,
				paymentMethods: ['venmo', 'paypal'],
				methodFrequencies: { venmo: ['one_time'], paypal: ['monthly'] }
			},
			seams: paypal.seams
		});
		await throughDetails(card);
		dropCaret();
		await paypal.answer();
		expect(card.text('[role="status"]')).not.toContain('PayPal');
	});

	it('leaves Venmo’s failure behind on the way to another method', async () => {
		const paypal = heldPaypal([]);
		const card = await mount({
			config: { ...VENMO_FIRST, paymentMethods: ['venmo', 'card'] },
			seams: paypal.seams,
			ports: { quote: async () => ({ paymentToken: 'ord_1', feeMinor: 142, totalMinor: 2642 }) }
		});
		await throughDetails(card);
		card.find('[part~="submit"]').click();
		await settle();
		expect(shows(card, '.takeover .message')).toContain('could not be sent for payment');

		await paypal.answer();
		primary(card).click();
		await settle();
		expect(card.find('.step-give').hidden).toBe(false);
		expect(card.text('#payment-problem')).toBe('');
		expect(card.text('[role="status"]')).toBe(
			'Venmo isn’t available for this gift. You can pay with card.'
		);
	});

	it('moves a monthly gift alone where PayPal cannot start a subscription', async () => {
		const paypal = heldPaypal(['paypal'], []);
		const card = await mount({
			config: { ...VENMO_FIRST, paymentMethods: ['paypal', 'card'] },
			seams: paypal.seams
		});
		await paypal.answer();
		expect(label(card)).toBe('Continue with PayPal');

		press(card.all('[part~="frequency-option"] input')[1] as HTMLElement);
		expect(label(card)).toBe('Continue with card');
	});
});

describe('the first step’s ways to pay', () => {
	const RULES = CONFIG.currencies[0].feeRules;
	const DIRECTION: FormConfig = {
		...CONFIG,
		currencies: [
			{ code: 'USD', suggestedAmountsMinor: [2500, 10_000], feeRules: RULES },
			{ code: 'EUR', suggestedAmountsMinor: [2000, 9000], feeRules: RULES }
		],
		paymentMethods: [...PAYMENT_METHODS],
		coins: [
			{
				coin: 'btc',
				ticker: 'btc',
				name: 'Bitcoin',
				network: 'Bitcoin',
				memoRequired: false,
				logo: 'https://processor.example/btc.svg'
			}
		]
	};
	const PORTS_IN_KIND: Partial<CheckoutPorts> = {
		estimate: async () => 48_210,
		pledges: {
			id: () => 'pledge_1',
			save: async () => ({ paymentToken: 'pledge_1', feeMinor: 0, totalMinor: 0 }),
			told: async () => {}
		}
	};
	const direction = (options: Options = {}) =>
		mount({ config: DIRECTION, ports: PORTS_IN_KIND, wallets: ['apple_pay'], ...options });
	const trigger = (card: Mounted) => card.find('.ds-avatar-trigger');
	const sheet = (card: Mounted) => card.find('.ds-bottom-sheet-layer');
	const rows = (card: Mounted) => card.all('.ds-bottom-sheet .ds-option-row');
	const row = (card: Mounted, label: string) => {
		const found = rows(card).find(
			(node) => node.querySelector('.ds-option-row-name')?.textContent === label
		);
		if (found === undefined) throw new Error(`the drawer lists no ${label}`);
		return found;
	};
	const action = (card: Mounted) => card.find('.step:not([hidden]) [part~="action"]');
	const focused = (card: Mounted) => card.shadow.activeElement;
	const key = (node: Element, name: string, shiftKey = false) =>
		node.dispatchEvent(
			new KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true, composed: true })
		);

	opensTheUnitPanel();

	it('draws no trigger where card is the one way to pay', async () => {
		const card = await mount({ config: { ...DIRECTION, paymentMethods: ['card'] } });

		expect(trigger(card).hidden).toBe(true);
		expect(action(card).textContent).toBe('Continue with card');
	});

	// a stack with nothing in it is no stack: the trigger is its words alone, with no empty group
	// standing after them.
	it('draws the trigger with no stack beside one other way to pay', async () => {
		for (const other of ['paypal', 'ach'] as const) {
			const card = await mount({ config: { ...DIRECTION, paymentMethods: ['card', other] } });

			expect(trigger(card).hidden, other).toBe(false);
			expect(trigger(card).querySelector('.ds-avatar-group'), other).toBeNull();
		}
	});

	it('names every other way to pay on the trigger and keeps its stack decorative', async () => {
		const card = await direction();
		const button = trigger(card);

		expect(button.getAttribute('aria-haspopup')).toBe('dialog');
		expect(button.getAttribute('aria-expanded')).toBe('false');
		expect(button.getAttribute('aria-label')).toBe(
			'Choose another payment method: Bank account, Apple Pay, PayPal, Venmo, Donor-advised fund, Crypto, Stocks, IRA (QCD)'
		);
		expect(button.querySelector('.ds-avatar-trigger-text')?.textContent).toBe(
			'Choose another payment method'
		);
		expect(button.querySelector('.ds-avatar-group')?.getAttribute('aria-hidden')).toBe('true');
		expect(sheet(card).hidden).toBe(true);
		// the registry's avatar trigger on its primary small text button, up to four marks then a count.
		expect([...button.classList]).toEqual([
			'ds-text-btn',
			'ds-text-btn-primary',
			'ds-text-btn-sm',
			'ds-avatar-trigger'
		]);
		const discs = [...button.querySelectorAll('.ds-avatar-group > .ds-avatar.ds-avatar-xs')];
		// this fixture offers Apple Pay but no Google Pay, so PayPal takes the third spot.
		expect(discs.map((disc) => disc.firstElementChild?.tagName.toLowerCase() ?? 'text')).toEqual([
			'svg',
			'svg',
			'img',
			'text'
		]);
		expect(discs.at(-1)?.classList.contains('ds-avatar-more')).toBe(true);
		expect(discs.at(-1)?.textContent).toBe('+5');
		expect(discs[2]?.querySelector('img')?.classList.contains('ds-avatar-img')).toBe(true);
	});

	it('opens the drawer as a modal sheet on the card, the rest of the card out of reach', async () => {
		const card = await direction();
		trigger(card).click();
		await settle();

		const dialog = card.find('.ds-bottom-sheet[role="dialog"]');
		expect(sheet(card).hidden).toBe(false);
		expect(dialog.getAttribute('aria-modal')).toBe('true');
		expect(card.find(`#${dialog.getAttribute('aria-labelledby')}`).textContent).toBe(
			'Choose payment method'
		);
		expect(trigger(card).getAttribute('aria-expanded')).toBe('true');
		expect(trigger(card).getAttribute('aria-controls')).toBe(dialog.id);
		expect(sheet(card).parentElement?.classList.contains('ds-bottom-sheet-host')).toBe(true);
		expect(card.find('.card-body').inert).toBe(true);
		expect(focused(card)).toBe(card.find('.ds-bottom-sheet-head [data-ds-bottom-sheet-close]'));
	});

	it('closes on its X, on the scrim and on Escape, the caret back on the trigger each time', async () => {
		const card = await direction();
		for (const close of [
			() => card.find('.ds-bottom-sheet-head [data-ds-bottom-sheet-close]').click(),
			() => card.find('.ds-bottom-sheet-scrim').click(),
			() => key(card.find('.ds-bottom-sheet-head [data-ds-bottom-sheet-close]'), 'Escape')
		]) {
			trigger(card).click();
			await settle();
			close();
			await settle();

			expect(sheet(card).hidden).toBe(true);
			expect(trigger(card).getAttribute('aria-expanded')).toBe('false');
			expect(card.find('.card-body').inert).toBe(false);
			expect(focused(card)).toBe(trigger(card));
		}
	});

	it('keeps the caret inside the sheet while it is open', async () => {
		const card = await direction();
		trigger(card).click();
		await settle();
		const close = card.find('.ds-bottom-sheet-head [data-ds-bottom-sheet-close]');
		const last = rows(card).at(-1) as HTMLElement;

		last.focus();
		key(last, 'Tab');
		expect(focused(card)).toBe(close);
		key(close, 'Tab', true);
		expect(focused(card)).toBe(last);
	});

	it('keeps the caret on its row when a wallet is reported while the drawer is open', async () => {
		let report: (wallets: readonly WalletMethod[]) => void = () => {};
		const card = await direction({
			walletsReported: (listener) => {
				report = listener;
			}
		});
		trigger(card).click();
		await settle();
		row(card, 'Stocks').focus();

		report(['apple_pay']);
		await settle();

		expect(rows(card).some((node) => node.dataset.method === 'apple_pay')).toBe(true);
		expect(focused(card)).toBe(row(card, 'Stocks'));
		key(row(card, 'Stocks'), 'Escape');
		await settle();
		expect(sheet(card).hidden).toBe(true);
		expect(focused(card)).toBe(trigger(card));
	});

	it('puts the caret on the close when the row holding it goes in a rebuild', async () => {
		let report: (wallets: readonly WalletMethod[]) => void = () => {};
		const card = await direction({
			walletsReported: (listener) => {
				report = listener;
				listener(['apple_pay']);
			}
		});
		trigger(card).click();
		await settle();
		row(card, 'Apple Pay').focus();

		report([]);
		await settle();

		expect(rows(card).some((node) => node.dataset.method === 'apple_pay')).toBe(false);
		expect(focused(card)).toBe(card.find('.ds-bottom-sheet-head [data-ds-bottom-sheet-close]'));
	});

	it('leaves the caret where it is when it is outside the rows at a rebuild', async () => {
		let report: (wallets: readonly WalletMethod[]) => void = () => {};
		const card = await direction({
			walletsReported: (listener) => {
				report = listener;
			}
		});
		trigger(card).click();
		await settle();
		const close = card.find('.ds-bottom-sheet-head [data-ds-bottom-sheet-close]');
		expect(focused(card)).toBe(close);

		report(['apple_pay']);
		await settle();

		expect(focused(card)).toBe(close);
	});

	it('lists the offered ways in the form’s order, the check on the first, a wallet only where the device has one', async () => {
		// a $100 gift, so the bank's saving beside card clears the one-dollar floor a row states a
		// difference from (`costBesideCard` in ./methods.ts); at $25 it is cents and the row says nothing.
		const [usd, ...others] = DIRECTION.currencies;
		const card = await direction({
			config: {
				...DIRECTION,
				paymentMethods: [
					'paypal',
					'stock',
					'card',
					'apple_pay',
					'google_pay',
					'ach',
					'ira_qcd',
					'crypto',
					'daf',
					'venmo'
				],
				currencies: [{ ...usd, suggestedAmountsMinor: [10_000] }, ...others]
			}
		});

		expect(
			rows(card).map((node) => node.querySelector('.ds-option-row-name')?.textContent)
		).toEqual([
			'PayPal',
			'Stocks',
			'Card',
			'Apple Pay',
			'Bank account',
			'IRA (QCD)',
			'Crypto',
			'Donor-advised fund',
			'Venmo'
		]);
		expect(rows(card).filter((node) => node.getAttribute('aria-current') === 'true')).toEqual([
			row(card, 'PayPal')
		]);
		expect(action(card).textContent).toContain('PayPal');
		expect(row(card, 'Bank account').querySelector('.ds-option-row-meta')?.textContent).toMatch(
			/^Saves \$/
		);
		expect(row(card, 'Stocks').querySelector('.ds-option-row-meta')?.textContent).toBe('No fee');
		expect(
			row(card, 'Bank account')
				.querySelector('.ds-option-row-meta')
				?.classList.contains('ds-option-row-saving')
		).toBe(true);
		expect(
			row(card, 'Stocks')
				.querySelector('.ds-option-row-meta')
				?.classList.contains('ds-option-row-saving')
		).toBe(false);
		const trailing = (label: string) =>
			[...row(card, label).children].filter((node) => !node.hasAttribute('hidden')).at(-1);
		expect(trailing('PayPal')?.classList.contains('ds-option-row-check')).toBe(true);
		expect(trailing('Bank account')?.classList.contains('ds-option-row-check')).toBe(false);
	});

	it('continues with the way picked, keeping the amount, and puts the caret back on the trigger', async () => {
		const card = await direction();
		trigger(card).click();
		await settle();

		row(card, 'Bank account').click();
		await settle();

		expect(sheet(card).hidden).toBe(true);
		expect(action(card).textContent).toBe('Continue with bank account');
		expect(focused(card)).toBe(trigger(card));
		expect(trigger(card).getAttribute('aria-label')).toContain('Card, Apple Pay');
		trigger(card).click();
		await settle();
		expect(row(card, 'Bank account').getAttribute('aria-current')).toBe('true');
	});

	it('shows the tray in the currency picked and keeps the US-dollar ways listed but refused', async () => {
		const card = await direction();
		const tiles = () =>
			card.all('[part~="amount-option"]:not(.other)').map((tile) => tile.textContent);
		expect(tiles()).toEqual(['$25', '$100']);

		await give(card, 'currency:EUR');

		expect(pill(card).getAttribute('aria-label')).toBe('Currency: EUR');
		expect(tiles()).toEqual(['€20', '€90']);
		const refused = rows(card).filter((node) => node.getAttribute('aria-disabled') === 'true');
		expect(refused.map((node) => node.getAttribute('aria-label'))).toEqual([
			'Bank account, US dollars only',
			'Venmo, US dollars only',
			'Donor-advised fund, US dollars only',
			'IRA (QCD), US dollars only'
		]);
		expect(refused.map((node) => node.querySelector('.ds-badge')?.textContent)).toEqual([
			'USD only',
			'USD only',
			'USD only',
			'USD only'
		]);
		expect(row(card, 'Stocks').hasAttribute('aria-disabled')).toBe(false);
		expect(row(card, 'Crypto').hasAttribute('aria-disabled')).toBe(false);

		trigger(card).click();
		await settle();
		row(card, 'Bank account').click();
		await settle();
		expect(action(card).textContent).toBe('Continue with card');
		expect(sheet(card).hidden).toBe(false);
	});

	// a rupiah is counted in hundredths here and in whole ones by `Intl`, so a host page reading the
	// amount by `Intl` would count the gift a hundred times over.
	it('names the currency picked, and its decimals, on the success a host page hears', async () => {
		const heard: unknown[] = [];
		const listener = (event: Event) => heard.push((event as CustomEvent).detail);
		document.addEventListener('bg-donate:success', listener);
		onTestFinished(() => document.removeEventListener('bg-donate:success', listener));
		const [dollars] = DIRECTION.currencies;
		const rupiah = {
			...dollars,
			code: 'IDR',
			decimals: 2,
			suggestedAmountsMinor: [40_000_000, 80_000_000],
			maxAmountMinor: 80_000_000_000
		};
		const card = await direction({
			config: { ...DIRECTION, currencies: [dollars, rupiah] },
			ports: {
				...PORTS_IN_KIND,
				quote: async () => ({
					paymentToken: 'pi_idr_secret_x',
					feeMinor: 0,
					totalMinor: 40_000_000
				})
			}
		});
		await give(card, 'currency:IDR');
		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		await throughDetails(card);
		press(card.find('.row.fee [part~="checkbox"]'));
		card.find('[part~="submit"]').click();
		await settle();

		expect(heard).toEqual([
			{
				formId: 'frm_a8x2k9',
				amountMinor: 40_000_000,
				currency: 'IDR',
				decimals: 2,
				frequency: 'one_time'
			}
		]);
	});

	/** the tray's state: the preset tiles lit, whether Other is lit, and the box's text where it shows. */
	const tray = (card: Mounted) => ({
		lit: (card.all('[part~="amount-option"]:not(.other) input') as HTMLInputElement[])
			.filter((input) => input.checked)
			.map((input) => input.closest('label')?.textContent),
		other: (card.find('[part~="amount-option"].other input') as HTMLInputElement).checked,
		box:
			card.find('[part~="amount-input"]').closest('[hidden]') === null
				? (card.find('#amount-entry') as HTMLInputElement).value
				: null
	});

	it('lights the opening amount’s place in the new currency before a tile is pressed', async () => {
		const asked: QuoteRequest[] = [];
		const card = await direction({
			ports: {
				...PORTS_IN_KIND,
				quote: async (request) => {
					asked.push(request);
					return { paymentToken: 'pi_eur_secret_y', feeMinor: 0, totalMinor: 2000 };
				}
			}
		});

		await give(card, 'currency:EUR');

		expect(tray(card)).toEqual({ lit: ['€20'], other: false, box: null });

		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		await throughDetails(card);
		card.find('[part~="submit"]').click();
		await settle();
		expect(asked[0]).toMatchObject({ amountMinor: 2000, currency: 'EUR' });
	});

	it('moves a pressed tile to the one in its place in the new currency, and back', async () => {
		const card = await direction();
		press(card.all('[part~="amount-option"]:not(.other) input')[1] as HTMLElement);
		await settle();
		expect(tray(card)).toEqual({ lit: ['$100'], other: false, box: null });

		await give(card, 'currency:EUR');

		expect(tray(card)).toEqual({ lit: ['€90'], other: false, box: null });

		await give(card, 'currency:USD');

		expect(tray(card)).toEqual({ lit: ['$100'], other: false, box: null });
	});

	it('keeps a typed amount’s number in the box when the currency changes', async () => {
		const card = await direction();
		press(card.find('[part~="amount-option"].other input'));
		await settle();
		type(card.find('#amount-entry'), '1234.50');
		await give(card, 'currency:EUR');

		expect(tray(card)).toEqual({ lit: [], other: true, box: '1,234.50' });
	});

	it('writes nothing into an emptied box when the currency changes', async () => {
		const card = await direction();
		press(card.find('[part~="amount-option"].other input'));
		await settle();
		expect(tray(card)).toEqual({ lit: [], other: true, box: '' });

		await give(card, 'currency:EUR');

		expect(tray(card)).toEqual({ lit: [], other: true, box: '' });
	});

	it('takes a typed contribution in the currency picked', async () => {
		const card = await direction({
			config: {
				...DIRECTION,
				sponsor: { legalName: 'Better Giving, Inc.', ein: '12-3456789' },
				contribution: { options: [0.1], startsAt: 0.1 }
			}
		});
		await give(card, 'currency:EUR');
		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		await throughDetails(card);
		press(card.all('.row.contribution [role="radiogroup"] input').at(-1) as HTMLElement);
		await settle();
		const entry = card.find('#contribution-entry') as HTMLInputElement;
		type(entry, '5');
		entry.dispatchEvent(new Event('blur'));
		await settle();

		expect(card.text('.contribution-entry .adorn-lead')).toBe('€');
		expect(entry.value).toBe('5.00');
		expect(card.text('.row.sponsor .figure')).toBe('€5.00');
	});

	it('draws no currency where the form offers one', async () => {
		const card = await mount({ config: { ...DIRECTION, currencies: [DIRECTION.currencies[0]] } });

		expect(card.find('.amount-head > button').hidden).toBe(true);
		expect(card.find('#amount-unit').classList.contains('vh')).toBe(true);
		expect(card.find('#amount-unit').textContent).toBe('USD');
	});

	it('holds a coin in the pill and its dollar estimate in the box, Monthly named unavailable', async () => {
		const card = await direction();
		trigger(card).click();
		await settle();
		row(card, 'Crypto').click();
		await settle();

		expect(pill(card).getAttribute('aria-label')).toBe('Crypto: BTC');
		type(quantity(card), '0.005');
		await priced();
		expect(card.find('#quantity-entry ~ .ds-field-suffix').textContent).toBe('~$482.10');
		const monthly = card.find('[part~="frequency-option"] input[value="monthly"]');
		expect(monthly.getAttribute('aria-disabled')).toBe('true');
		expect(monthly.getAttribute('aria-label')).toBe('Monthly, not available for crypto gifts');
		expect(card.text('[part~="card"]')).not.toContain('one-time only');
		expect(action(card).textContent).toBe('Continue with crypto');
	});

	it('offers Monthly on a form that opens in a coin, and names the first method that repeats', async () => {
		const card = await direction({
			config: { ...DIRECTION, paymentMethods: ['crypto', 'card'] }
		});
		expect(action(card).textContent).toBe('Continue with crypto');
		const monthly = card.find('[part~="frequency-option"] input[value="monthly"]');
		expect(monthly.hasAttribute('aria-disabled')).toBe(false);
		expect(monthly.hasAttribute('aria-label')).toBe(false);

		press(monthly);
		await settle();
		expect(action(card).textContent).toBe('Continue with card');
	});

	it('labels the stock box How many shares', async () => {
		const card = await direction();
		trigger(card).click();
		await settle();
		row(card, 'Stocks').click();
		await settle();

		const box = quantity(card);
		const label = card.find(`#${box.getAttribute('aria-labelledby')}`);
		expect(label.textContent).toBe('How many shares');
		expect(
			card.find('[part~="frequency-option"] input[value="monthly"]').getAttribute('aria-label')
		).toBe('Monthly, not available for stock gifts');
		expect(card.find('#quantity-entry ~ .ds-field-suffix').textContent).toBe('');
	});
});

describe('a crypto gift', () => {
	const CRYPTO: FormConfig = {
		...CONFIG,
		paymentMethods: ['card', 'crypto'],
		coins: [
			{ coin: 'xrp', ticker: 'xrp', name: 'Ripple', network: 'XRP Ledger', memoRequired: true },
			{
				coin: 'usdttrc20',
				ticker: 'usdt',
				name: 'Tether USD (Tron)',
				network: 'Tron',
				memoRequired: false
			},
			{ coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'Bitcoin', memoRequired: false }
		]
	};
	/** a week past the clock `PORTS.now` stands at, at noon so the date reads the same in any zone. */
	const VALID_UNTIL = '2023-11-21T12:00:00.000Z';
	const USDT: Quote = {
		paymentToken: 'don_1',
		feeMinor: 25,
		totalMinor: 2525,
		deposit: {
			address: 'TbdBAaeHZo9WeEtpitUFqfEuUXDRfLpjeV',
			memo: null,
			coin: 'usdttrc20',
			network: 'Tron',
			coinAmount: '25.004187',
			lines: [
				{ label: 'Amount', coinAmount: '24.756622', amountMinor: 2500 },
				{ label: 'Processing fee', coinAmount: '0.247565', amountMinor: 25 }
			],
			validUntil: VALID_UNTIL,
			qr: { rows: ['110', '011', '101'] }
		}
	};
	const XRP: Quote = {
		...USDT,
		deposit: {
			...(USDT.deposit as NonNullable<Quote['deposit']>),
			address: 'rLJsrwVTayaqCnQZnxLLLvcz6kS3LwqhkX',
			memo: '3198472051',
			coin: 'xrp',
			network: 'Ripple',
			coinAmount: '19.36121163',
			lines: [
				{ label: 'Amount', coinAmount: '19.16951646', amountMinor: 2500 },
				{ label: 'Processing fee', coinAmount: '0.19169517', amountMinor: 25 }
			]
		}
	};

	/** each coin's key in the unit list, by the ticker a donor reads (`unitKey` in ./unit.ts). */
	const KEYS: Readonly<Record<string, string>> = {
		BTC: 'coin:btc',
		USDT: 'coin:usdttrc20',
		XRP: 'coin:xrp'
	};
	/** the coin's amount priced at the gift's $25.00, the figure every quote below states. */
	const PRICED: Partial<CheckoutPorts> = { estimate: async () => 2500 };
	/** the first step with a coin picked from the pill's panel, by its ticker, and an amount typed. */
	const onCoin = async (ticker = 'USDT', options: Options = {}) => {
		const card = await mount({
			config: CRYPTO,
			...options,
			ports: { ...PRICED, ...options.ports }
		});
		await give(card, KEYS[ticker] ?? '');
		type(quantity(card), '25');
		await priced();
		return card;
	};
	/** the details given and the review step's Continue pressed, which sends the quote. */
	const throughReview = async (card: Mounted) => {
		await throughDetails(card);
		action(card).click();
		await settle();
	};
	/** the address screen, for `quote`: the coin picked on the first step and both later steps passed. */
	const atAddress = async (quote: Quote = USDT, ticker = 'USDT', options: Options = {}) => {
		const quotes: QuoteRequest[] = [];
		const card = await onCoin(ticker, {
			...options,
			ports: {
				quote: async (request) => {
					quotes.push(request);
					return quote;
				},
				...options.ports
			}
		});
		await throughReview(card);
		return { card, quotes };
	};
	const heading = (card: Mounted) => card.text('.takeover [part~="heading"]');
	const region = (card: Mounted) => card.text('[role="status"]');
	/** the review step's one press, which on a coin gift mints the address. */
	const action = (card: Mounted) => card.find('.step-give [part~="submit"]');
	/** whether a node is on screen: neither it nor anything over it is `hidden`. */
	const drawn = (node: Element) => node.closest('[hidden]') === null;

	opensTheUnitPanel();

	it('reaches step 3 with the coin named in the receipt, the fee switch, and no payment box or method row', async () => {
		const card = await onCoin();
		await throughDetails(card);
		const step = card.find('.step-give');

		expect(step.hidden).toBe(false);
		expect(card.text('.step-give h2')).toBe('Review');
		expect(
			[...step.querySelectorAll('.step-dot')].findIndex(
				(dot) => dot.getAttribute('aria-current') === 'step'
			)
		).toBe(2);
		expect(card.text('.step-give [part~="summary"] .row:first-child')).toBe('25 USDT$25.00');
		expect(drawn(card.find('.fee-decision'))).toBe(true);
		expect(card.find('.fee-decision').textContent).toBe('Cover the processing fee');
		expect(drawn(card.find('[part~="payment"]'))).toBe(false);
		expect(card.all('.step-give .ds-list-row-static')).toEqual([]);
		expect(action(card).textContent).toBe('Continue');
	});

	it('adds the fee to the coin gift’s receipt while the switch is on', async () => {
		const card = await onCoin();
		await throughDetails(card);

		expect(card.text('.step-give .row.fee .figure')).toBe('+ $0.26');
		expect(card.text('.step-give .row.total .figure')).toBe('$25.26');
		expect(shows(card, '.fee-note')).toBe('Acme Relief Fund receives your full gift.');

		press(card.find('.fee-decision input'));

		expect(card.text('.step-give .row.fee .figure')).toBe('');
		expect(card.text('.step-give .row.total .figure')).toBe('$25.00');
	});

	it('keeps the coin label and Continue steady while minting', async () => {
		const card = await onCoin('USDT', {
			ports: { quote: () => new Promise<never>(() => {}) }
		});
		await throughDetails(card);

		action(card).click();
		await settle();

		expect(action(card).getAttribute('aria-busy')).toBe('true');
		expect(action(card).textContent).toBe('Continue');
		expect(card.text('.step-give [part~="summary"] .row:first-child')).toBe('25 USDT$25.00');
		expect(drawn(card.find('[part~="payment"]'))).toBe(false);
	});

	it('mints the address on the review step’s Continue, and not before', async () => {
		const quotes: QuoteRequest[] = [];
		const card = await onCoin('USDT', {
			ports: {
				quote: async (request) => {
					quotes.push(request);
					return USDT;
				}
			}
		});
		await throughDetails(card);
		expect(quotes).toEqual([]);

		action(card).click();
		await settle();

		expect(heading(card)).toBe('Send your gift');
		expect(quotes.map((request) => [request.method, request.coin])).toEqual([
			['crypto', 'usdttrc20']
		]);
	});

	it.each([
		[0, true],
		[1, false],
		[2, true]
	])('sends the switch as it stands after %i presses', async (presses, covers) => {
		const quotes: QuoteRequest[] = [];
		const card = await onCoin('USDT', {
			ports: {
				quote: async (request) => {
					quotes.push(request);
					return USDT;
				}
			}
		});
		await throughDetails(card);
		const box = card.find('.fee-decision input') as HTMLInputElement;
		for (let at = 0; at < presses; at += 1) box.click();
		expect(box.checked).toBe(covers);

		action(card).click();
		await settle();

		expect(quotes.map((request) => request.coversFee)).toEqual([covers]);
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('lists the account’s coins by ticker and sends the one the donor picks', async () => {
		const card = await mount({ config: CRYPTO, ports: PRICED });
		card.find('.ds-option-row[data-method="crypto"]').click();
		await settle();
		expect(
			[...unitPanel(card).querySelectorAll('[role="option"] .ds-option-label')].map(
				(node) => node.textContent
			)
		).toEqual(['BTC', 'USDT', 'XRP']);
		card.host.remove();

		const { quotes } = await atAddress();

		expect(quotes[0]?.coin).toBe('usdttrc20');
	});

	// a coin gift is one-time only, so a coin picked over a repeating cadence takes the gift to
	// one-time, which is the cadence the address is quoted for.
	it('makes the gift one-time as a coin is picked over a repeating cadence', async () => {
		const card = await mount({ config: CRYPTO, ports: PRICED });
		press(card.all('[part~="frequency-option"] input')[1] as HTMLElement);

		await give(card, KEYS.USDT ?? '');

		expect(
			(card.all('[part~="frequency-option"] input') as HTMLInputElement[]).map(
				(input) => input.checked
			)
		).toEqual([true, false, false]);
	});

	// the bounds sentence is the currency's, and no sentence names a missing coin amount, so the box
	// is marked alone (`AmountDecision` in ./value.ts).
	it('marks an empty box on a Continue, with the caret in it and no sentence', async () => {
		const card = await mount({ config: CRYPTO, ports: PRICED });
		await give(card, KEYS.USDT ?? '');

		proceed(card);

		const box = quantity(card).closest('[part~="amount-input"]') as HTMLElement;
		expect(card.find('.step').hidden).toBe(false);
		expect(shows(card, '#amount-problem')).toBe('');
		expect(card.shadow.activeElement).toBe(quantity(card));
		expect(quantity(card).getAttribute('aria-invalid')).toBe('true');
		expect(box.getAttribute('part')).toContain('invalid');
		expect(quantity(card).hasAttribute('aria-describedby')).toBe(false);

		type(quantity(card), '25');
		await priced();

		expect(quantity(card).hasAttribute('aria-invalid')).toBe(false);
		expect(box.getAttribute('part')).not.toContain('invalid');
	});

	// a coin amount priced outside the form's bounds is refused as the currency's is, so it says why
	// with the currency's sentence rather than marking the box alone.
	it('names the bounds beside the box for an amount priced outside them, until one prices inside', async () => {
		const prices: Record<string, number> = { '0.00001': 95, '0.005': 2500 };
		const card = await mount({
			config: CRYPTO,
			ports: { estimate: async ({ amount }) => prices[amount] ?? null }
		});
		await give(card, KEYS.USDT ?? '');
		type(quantity(card), '0.00001');
		await priced();

		proceed(card);

		expect(card.find('.step').hidden).toBe(false);
		expect(shows(card, '#amount-problem')).toBe('Enter an amount between $5 and $50,000');
		expect(card.shadow.activeElement).toBe(quantity(card));
		expect(quantity(card).getAttribute('aria-invalid')).toBe('true');
		expect(quantity(card).getAttribute('aria-describedby')).toBe(
			'quantity-estimate amount-problem'
		);

		type(quantity(card), '0.005');
		expect(shows(card, '#amount-problem')).toBe('Enter an amount between $5 and $50,000');
		await priced();

		expect(shows(card, '#amount-problem')).toBe('');
		expect(quantity(card).getAttribute('aria-describedby')).toBe('quantity-estimate');
		expect(quantity(card).hasAttribute('aria-invalid')).toBe(false);
	});

	it('says beside the box that the price could not be checked, until a retry is out or it prices', async () => {
		let answer: () => Promise<number | null> = () =>
			Promise.reject(new TypeError('Failed to fetch'));
		const card = await mount({ config: CRYPTO, ports: { estimate: () => answer() } });
		await give(card, KEYS.USDT ?? '');
		type(quantity(card), '0.005');
		expect(shows(card, '#amount-problem')).toBe('');
		await priced();

		expect(shows(card, '#amount-problem')).toBe(COIN_PRICE_FAILED);
		expect(quantity(card).getAttribute('aria-describedby')).toBe('amount-problem');
		expect(card.text('[role="status"]')).toBe(COIN_PRICE_FAILED);

		answer = () => new Promise(() => {});
		type(quantity(card), '0.006');
		expect(shows(card, '#amount-problem')).toBe('');
		expect(quantity(card).hasAttribute('aria-describedby')).toBe(false);
		expect(card.text('[role="status"]')).toBe('');

		answer = async () => 2500;
		type(quantity(card), '0.005');
		await priced();
		expect(shows(card, '#amount-problem')).toBe('');
		expect(shows(card, '.ds-field-suffix')).toBe('~$25.00');
	});

	// the two never stand together: the bounds are said of an amount that priced, this of one that did not.
	it('says the bounds or the failed check beside the box, never both, and nothing for an empty box', async () => {
		let answer: () => Promise<number | null> = async () => 95;
		const card = await mount({ config: CRYPTO, ports: { estimate: () => answer() } });
		await give(card, KEYS.USDT ?? '');
		type(quantity(card), '0.00001');
		await priced();
		proceed(card);
		expect(shows(card, '#amount-problem')).toBe('Enter an amount between $5 and $50,000');
		expect(shows(card, '.ds-field-suffix')).toBe('~$0.95');
		expect(quantity(card).getAttribute('aria-describedby')).toBe(
			'quantity-estimate amount-problem'
		);
		expect(card.find('#quantity-estimate').textContent).toBe('About $0.95 in US dollars');

		answer = async () => null;
		type(quantity(card), '0.00002');
		await priced();
		expect(shows(card, '#amount-problem')).toBe(COIN_PRICE_FAILED);
		expect(card.all('.message').filter((node) => node.closest('[hidden]') === null)).toHaveLength(
			1
		);

		type(quantity(card), '');
		await priced();
		proceed(card);
		expect(shows(card, '#amount-problem')).toBe('');
		expect(quantity(card).getAttribute('aria-invalid')).toBe('true');
		expect(quantity(card).hasAttribute('aria-describedby')).toBe(false);
	});

	it.each([
		['could not be checked', null, COIN_PRICE_FAILED],
		['is outside the bounds', 95, 'Enter an amount between $5 and $50,000']
	])(
		'waits on a Continue pressed before the price, then says so where the price %s',
		async (_answer, minor, sentence) => {
			const card = await mount({ config: CRYPTO, ports: { estimate: async () => minor } });
			await give(card, KEYS.USDT ?? '');
			type(quantity(card), '0.005');
			proceed(card);

			const button = card.find('.step [part~="action"]');
			expect(button.getAttribute('aria-busy')).toBe('true');
			expect(quantity(card).hasAttribute('aria-invalid')).toBe(false);
			expect(shows(card, '#amount-problem')).toBe('');

			await priced();

			expect(button.hasAttribute('aria-busy')).toBe(false);
			expect(shows(card, '#amount-problem')).toBe(sentence);
			expect(quantity(card).getAttribute('aria-invalid')).toBe('true');

			// the same early press on a second try is held again, not marked for the refusal before it.
			type(quantity(card), '0.006');
			proceed(card);
			expect(button.getAttribute('aria-busy')).toBe('true');
			expect(quantity(card).hasAttribute('aria-invalid')).toBe(false);
			expect(shows(card, '#amount-problem')).toBe('');
		}
	);

	it('drops a held Continue when another coin is picked, and marks nothing in its empty box', async () => {
		const card = await mount({
			config: CRYPTO,
			ports: { estimate: () => new Promise(() => {}) }
		});
		await give(card, KEYS.USDT ?? '');
		type(quantity(card), '0.005');
		proceed(card);
		const button = card.find('.step [part~="action"]');
		expect(button.getAttribute('aria-busy')).toBe('true');

		await give(card, KEYS.BTC ?? '');

		expect(button.hasAttribute('aria-busy')).toBe(false);
		expect(quantity(card).hasAttribute('aria-invalid')).toBe(false);
	});

	// a failed price check is never kept as the answer, so picking the same coin again from the panel
	// asks again; once it priced, the same pick asks nothing and moves nothing.
	it('asks for the price again when the same coin is picked after a failed check, and not once it priced', async () => {
		let answer: () => Promise<number | null> = () =>
			Promise.reject(new TypeError('Failed to fetch'));
		const asked: string[] = [];
		const card = await mount({
			config: CRYPTO,
			ports: {
				estimate: ({ amount }) => {
					asked.push(amount);
					return answer();
				}
			}
		});
		await give(card, KEYS.USDT ?? '');
		type(quantity(card), '0.005');
		await priced();
		expect(asked).toEqual(['0.005']);
		expect(shows(card, '.ds-field-suffix')).toBe('');

		answer = async () => 2500;
		await give(card, KEYS.USDT ?? '');
		expect(card.find('.step').hidden).toBe(false);
		expect(quantity(card).value).toBe('0.005');
		expect(card.shadow.activeElement?.closest('h1, h2, h3, [part~="heading"]')).toBeNull();
		await priced();

		expect(asked).toEqual(['0.005', '0.005']);
		expect(shows(card, '.ds-field-suffix')).toBe('~$25.00');

		const estimate = shows(card, '.ds-field-suffix');
		const named = pill(card).getAttribute('aria-label');
		await give(card, KEYS.USDT ?? '');
		await priced();

		expect(asked).toEqual(['0.005', '0.005']);
		expect(quantity(card).value).toBe('0.005');
		expect(shows(card, '.ds-field-suffix')).toBe(estimate);
		expect(pill(card).getAttribute('aria-label')).toBe(named);

		proceed(card);
		expect(card.find('.step').hidden).toBe(true);
	});

	it('changes nothing when the currency already picked is picked again from the panel', async () => {
		const asked: string[] = [];
		const card = await mount({
			config: CRYPTO,
			ports: {
				estimate: async ({ amount }) => {
					asked.push(amount);
					return 2500;
				}
			}
		});
		const cadences = () =>
			(card.all('[part~="frequency-option"] input') as HTMLInputElement[]).map(
				(input) => input.checked
			);
		const tiles = () =>
			(card.all('[part~="amount-option"] input') as HTMLInputElement[]).map(
				(input) => input.checked
			);
		card.find('.ds-option-row[data-method="card"]').click();
		await settle();
		press(card.all('[part~="frequency-option"] input')[1] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		await throughDetails(card);
		const fee = card.find('.fee-decision input') as HTMLInputElement;
		fee.click();
		const covers = fee.checked;
		(card.find('.step-give').querySelector('button.step-dot') as HTMLElement).click();
		await settle();
		const before = {
			cadences: cadences(),
			tiles: tiles(),
			pill: pill(card).getAttribute('aria-label')
		};
		expect(card.find('.step').hidden).toBe(false);

		card.find('.ds-option-row[data-method="card"]').click();
		await settle();
		await priced();

		expect(card.find('.step').hidden).toBe(false);
		expect({
			cadences: cadences(),
			tiles: tiles(),
			pill: pill(card).getAttribute('aria-label')
		}).toEqual(before);
		expect(shows(card, '#amount-problem')).toBe('');
		proceed(card);
		proceed(card);
		await settle();
		expect((card.find('.fee-decision input') as HTMLInputElement).checked).toBe(covers);
		expect(asked).toEqual([]);
	});

	it('changes nothing when the stock already picked is picked again from the panel', async () => {
		const asked: string[] = [];
		const card = await mount({
			config: { ...CRYPTO, paymentMethods: ['card', 'crypto', 'stock'] },
			ports: {
				estimate: async ({ amount }) => {
					asked.push(amount);
					return 2500;
				},
				pledges: {
					id: () => 'pledge_1',
					save: async () => ({ paymentToken: 'pledge_1', feeMinor: 0, totalMinor: 0 }),
					told: async () => {}
				}
			},
			searchTickers: async () => [{ symbol: 'AAPL', name: 'Apple Inc.', priceMinor: null }]
		});
		card.find('.ds-option-row[data-method="stock"]').click();
		await settle();
		const pickAapl = async () => {
			pill(card).click();
			await settle();
			type(unitPanel(card).querySelector('[role="combobox"]') as HTMLInputElement, 'aa');
			(await tickerRow(card, 'AAPL')).click();
			await settle();
		};
		const cadences = () =>
			(card.all('[part~="frequency-option"] input') as HTMLInputElement[]).map(
				(input) => input.checked
			);
		await pickAapl();
		type(quantity(card), '50');
		const before = { cadences: cadences(), pill: pill(card).getAttribute('aria-label') };
		expect(before.pill).toBe('Stock: AAPL');

		await pickAapl();
		await priced();

		expect(card.find('.step').hidden).toBe(false);
		expect(quantity(card).value).toBe('50');
		expect({ cadences: cadences(), pill: pill(card).getAttribute('aria-label') }).toEqual(before);
		expect(asked).toEqual([]);
	});

	it('shows what is being sent and where, in the order a donor reads it', async () => {
		const { card } = await atAddress();

		expect(heading(card)).toBe('Send your gift');
		const block = card.find('.deposit');
		expect(block.hidden).toBe(false);
		const read = [
			...block.querySelectorAll<HTMLElement>(
				'[part~="label"], .value, .worth, .attention, .expiry, .status'
			)
		]
			.filter((node) => node.closest('[hidden]') === null)
			.map((node) => node.textContent);
		expect(read).toEqual([
			'Network',
			'Tron',
			// the account: the gift, the fee the donor covered, and what has to arrive — each in coin
			// and in the money they decided in.
			'Amount',
			'24.756622 USDT',
			'$25.00',
			'Processing fee',
			'0.247565 USDT',
			'$0.25',
			'Total',
			'25.004187 USDT',
			'$25.25',
			// the one thing to do, with the figure and the address set into the sentence.
			'25.004187 USDT',
			'TbdBAaeHZo9WeEtpitUFqfEuUXDRfLpjeV',
			// the send-by as what is left of it, off `PORTS.now` and a week out, on the code it closes.
			'Expires in 6 days',
			'Waiting for your gift'
		]);
		expect(card.text('.deposit .instruction')).toBe(
			'Send 25.004187 USDT to this address TbdBAaeHZo9WeEtpitUFqfEuUXDRfLpjeV'
		);
		// nothing stands open at rest: the caution is behind the mark on the network's own row.
		const mark = block.querySelector('.caution') as HTMLButtonElement;
		expect(mark.getAttribute('aria-label')).toBe('About sending on the Tron network');
		expect(mark.getAttribute('aria-expanded')).toBe('false');
		mark.click();
		expect(card.text('.deposit .attention')).toBe(
			'Send on this network only, or your gift may not reach Acme Relief Fund.'
		);
		expect(block.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(
			'QR code for the address'
		);
		expect(block.querySelector('.qr path')?.getAttribute('d')).toBe(
			'M0 0h2v1h-2zM1 1h2v1h-2zM0 2h1v1h-1zM2 2h1v1h-1z'
		);
		// the marks are the only way back: no control of the screen's own leads off it.
		expect(card.find('.takeover .step-dots').hidden).toBe(false);
		expect(dot(card, 3).getAttribute('aria-current')).toBe('step');
		expect(secondary(card).hidden).toBe(true);
		expect(card.text('.takeover > .foot > .aside')).toBe('Also sent to donor@example.org.');
		expect(card.find('.receipt-slot').hidden).toBe(true);
	});

	it('counts the send-by down in whole units, with the moment itself on the line', async () => {
		const closing = async (left: number): Promise<HTMLElement> => {
			const soon: Quote = {
				...USDT,
				deposit: {
					...(USDT.deposit as NonNullable<Quote['deposit']>),
					validUntil: new Date(PORTS.now() + left).toISOString()
				}
			};
			const { card } = await atAddress(soon);
			return card.find('.deposit .expiry');
		};

		// the line floors to a whole unit (`expiryLine` in ./deposit.ts) and is drawn from a
		// second clock reading (`countDown` in ./deposit.ts, after `expiresIn` in ./connect.ts).
		// a value on the boundary of its unit can already read as the unit below, so each sample
		// sits inside the unit it names. the day is an hour inside; the hour and the minute are
		// a second inside.
		const day = await closing(25 * 60 * 60 * 1000);
		expect(day.textContent).toBe('Expires in 1 day');
		expect(day.title).toMatch(/^November \d{1,2}, 2023 at \d{1,2}:\d\d [AP]M$/);
		// the short units the line is set in, which the spelled-out ones would be the longest thing on
		// it at the card's small step.
		expect((await closing(2 * 60 * 60 * 1000 + 1000)).textContent).toBe('Expires in 2 hr');
		expect((await closing(29 * 60 * 1000 + 1000)).textContent).toBe('Expires in 29 min');
	});

	it('sets the memo into the sentence, and puts both dangers behind the network’s mark', async () => {
		const { card } = await atAddress(XRP, 'XRP');
		const block = card.find('.deposit');

		expect(card.text('.deposit .instruction')).toBe(
			'Send 19.36121163 XRP to this address rLJsrwVTayaqCnQZnxLLLvcz6kS3LwqhkX and include memo 3198472051'
		);
		// one caution on the screen and it stands behind the mark: on a payment carrying a memo it
		// carries both dangers rather than leaving the second as a clause in running prose.
		const standing = [...block.querySelectorAll<HTMLElement>('.attention')].filter(
			(node) => !node.hidden
		);
		expect(standing).toEqual([]);
		(block.querySelector('.caution') as HTMLButtonElement).click();
		expect(card.text('.deposit .attention')).toBe(
			'Send on this network only, or your gift may not reach Acme Relief Fund. Include the memo, or it cannot be matched to you.'
		);
		expect([...block.querySelectorAll('.value')].map((node) => node.textContent)).toContain(
			'3198472051'
		);
	});

	it('states the total alone where the donor did not cover the fee', async () => {
		const { lines: _, ...deposit } = USDT.deposit as NonNullable<Quote['deposit']>;
		const { card } = await atAddress({ ...USDT, feeMinor: 0, totalMinor: 2500, deposit });
		const labels = [...card.find('.deposit').querySelectorAll<HTMLElement>('.entry')].map(
			(row) => row.querySelector('[part~="label"]')?.textContent
		);

		expect(labels).toEqual(['Network', 'Total']);
	});

	it('leaves the QR out where the quote’s matrix cannot be drawn, and the rest as it was', async () => {
		const unusable: Quote = {
			...USDT,
			deposit: { ...(USDT.deposit as NonNullable<Quote['deposit']>), qr: { rows: ['10', '1'] } }
		};
		const { card } = await atAddress(unusable);

		expect(card.find('.qr').hidden).toBe(true);
		expect(heading(card)).toBe('Send your gift');
	});

	it('copies the address and says so on the control and on the region', async () => {
		const written: string[] = [];
		vi.stubGlobal('navigator', {
			...navigator,
			clipboard: { writeText: async (text: string) => void written.push(text) }
		});
		const { card } = await atAddress();
		const addressCopy = card.find('.deposit [aria-label="Copy address"]');
		expect(addressCopy.dataset.outcome).toBe('ready');

		addressCopy.click();
		await settle();
		await settle();

		expect(written).toEqual(['TbdBAaeHZo9WeEtpitUFqfEuUXDRfLpjeV']);
		expect(addressCopy.dataset.outcome).toBe('copied');
		expect(addressCopy.getAttribute('aria-label')).toBe('Copy address');
		expect(region(card)).toBe('Address copied.');
	});

	it('marks a refused Copy failed and says so on the region', async () => {
		vi.stubGlobal('navigator', {
			...navigator,
			clipboard: { writeText: () => Promise.reject(new Error('denied')) }
		});
		const { card } = await atAddress();
		const addressCopy = card.find('.deposit [aria-label="Copy address"]');

		addressCopy.click();
		await settle();
		await settle();

		expect(addressCopy.dataset.outcome).toBe('failed');
		expect(region(card)).toBe('Address not copied. It is selected so you can copy it.');
	});

	it('turns to the thank-you once the gift arrives, with no receipt figures', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		let state: 'waiting' | 'received' = 'waiting';
		const { card } = await atAddress(USDT, 'USDT', { ports: { status: async () => ({ state }) } });

		await vi.advanceTimersByTimeAsync(DEPOSIT_POLL_MS);
		expect(heading(card)).toBe('Send your gift');
		// the caret on a Copy control, which leaves the card with the address block.
		card.find('.deposit [aria-label="Copy address"]').focus();
		state = 'received';
		await vi.advanceTimersByTimeAsync(DEPOSIT_POLL_MS);

		expect(heading(card)).toBe('Thank you');
		expect(card.text('.takeover .prose')).toBe(
			'Your gift arrived. Acme Relief Fund has your gift.'
		);
		expect(card.text('.takeover .prose')).not.toContain('A receipt is on its way');
		expect(card.find('.receipt-slot').hidden).toBe(true);
		expect(card.find('.deposit').hidden).toBe(true);
		expect(card.shadow.activeElement).toBe(card.find('.takeover [part~="heading"]'));
	});

	it('keeps the address on screen until the coin arrives, then sends the donor on', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
		onTestFinished(() => assign.mockRestore());
		let state: 'waiting' | 'received' = 'waiting';
		const landingUrl = 'https://www.example.org/thank-you';
		const { card } = await atAddress(USDT, 'USDT', {
			config: { ...CRYPTO, landingUrl },
			ports: { status: async () => ({ state }) }
		});
		await vi.advanceTimersByTimeAsync(DEPOSIT_POLL_MS);
		expect(heading(card)).toBe('Send your gift');
		expect(assign).not.toHaveBeenCalled();

		state = 'received';
		await vi.advanceTimersByTimeAsync(DEPOSIT_POLL_MS);
		expect(assign.mock.calls).toEqual([[landingUrl]]);
	});

	it('says a receipt is on its way when the config promises one', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		let state: 'waiting' | 'received' = 'waiting';
		const { card } = await atAddress(USDT, 'USDT', {
			config: { ...CRYPTO, receipts: true },
			ports: { status: async () => ({ state }) }
		});
		state = 'received';
		await vi.advanceTimersByTimeAsync(DEPOSIT_POLL_MS);

		expect(heading(card)).toBe('Thank you');
		expect(card.text('.takeover .prose')).toBe(
			'Your gift arrived. A receipt is on its way to your email. Acme Relief Fund has your gift.'
		);
		expect(region(card)).toBe('Your gift arrived.');
	});

	// valued at what arrived, which may be short of the quote: the host page is told no figure, as
	// the card draws none.
	it('tells the host page the gift arrived without a figure', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const success: unknown[] = [];
		const listener = (event: Event): void => {
			success.push((event as CustomEvent).detail);
		};
		document.addEventListener('bg-donate:success', listener);
		onTestFinished(() => document.removeEventListener('bg-donate:success', listener));
		let state: 'waiting' | 'received' = 'waiting';
		await atAddress(USDT, 'USDT', { ports: { status: async () => ({ state }) } });
		state = 'received';
		await vi.advanceTimersByTimeAsync(DEPOSIT_POLL_MS);

		expect(success).toEqual([
			{
				formId: 'frm_a8x2k9',
				amountMinor: null,
				currency: 'USD',
				decimals: 2,
				frequency: 'one_time'
			}
		]);
	});

	// the pair of the test above: the same deposit, still unpaid across several checks, says nothing.
	it('tells the host page nothing while the deposit has not arrived', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const success: unknown[] = [];
		const listener = (event: Event): void => {
			success.push((event as CustomEvent).detail);
		};
		document.addEventListener('bg-donate:success', listener);
		onTestFinished(() => document.removeEventListener('bg-donate:success', listener));
		const { card } = await atAddress();
		await vi.advanceTimersByTimeAsync(DEPOSIT_POLL_MS * 3);

		expect(heading(card)).toBe('Send your gift');
		expect(success).toEqual([]);
	});

	it('withdraws the address once its send-by passes here, and keeps checking', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(VALID_UNTIL).getTime() - 1000 });
		const { card } = await atAddress(USDT, 'USDT', {
			ports: { now: () => Date.now() }
		});
		expect(heading(card)).toBe('Send your gift');

		await vi.advanceTimersByTimeAsync(1000);

		expect(heading(card)).toBe('Checking for your gift');
		expect(card.text('.takeover .prose')).toMatch(
			/^The address for this gift closed on November 21, 2023 at .+\. If you sent your gift before then, this page changes when it arrives\.$/
		);
		expect(card.find('.deposit').hidden).toBe(true);
		// nothing on this screen goes back: the gift may already be on its way.
		expect(card.find('.takeover .step-dots').hidden).toBe(true);
	});

	it('says the address closing, and the address expiring, to a caret on the heading', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(VALID_UNTIL).getTime() - 1000 });
		const closing = await atAddress(USDT, 'USDT', { ports: { now: () => Date.now() } });
		expect(closing.card.shadow.activeElement).toBe(
			closing.card.find('.takeover [part~="heading"]')
		);
		await vi.advanceTimersByTimeAsync(1000);

		expect(heading(closing.card)).toBe('Checking for your gift');
		expect(region(closing.card)).toBe('Checking for your gift.');

		closing.card.host.remove();
		const expiring = await atAddress(USDT, 'USDT', {
			ports: { status: async () => ({ state: 'expired' }) }
		});
		expect(expiring.card.shadow.activeElement).toBe(
			expiring.card.find('.takeover [part~="heading"]')
		);
		await vi.advanceTimersByTimeAsync(DEPOSIT_POLL_MS);

		expect(heading(expiring.card)).toBe('This gift needs to be started again');
		expect(region(expiring.card)).toBe('This gift needs to be started again.');
	});

	// the address block leaves with whatever control on it held the caret, and the screen after it
	// draws neither Copy nor the way back to the coins.
	it('puts the caret on the heading when the address closes under Copy', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(VALID_UNTIL).getTime() - 1000 });
		const { card } = await atAddress(USDT, 'USDT', { ports: { now: () => Date.now() } });
		const copy = card.find('.deposit [aria-label="Copy address"]');
		copy.focus();
		expect(card.shadow.activeElement).toBe(copy);

		await vi.advanceTimersByTimeAsync(1000);

		expect(heading(card)).toBe('Checking for your gift');
		expect(card.shadow.activeElement).toBe(card.find('.takeover [part~="heading"]'));
		expect(region(card)).toBe('');
	});

	it('puts the caret on the heading when the address expires under a mark', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const { card } = await atAddress(USDT, 'USDT', {
			ports: { status: async () => ({ state: 'expired' }) }
		});
		dot(card, 1).focus();
		expect(card.shadow.activeElement).toBe(dot(card, 1));

		await vi.advanceTimersByTimeAsync(DEPOSIT_POLL_MS);

		expect(heading(card)).toBe('This gift needs to be started again');
		expect(card.shadow.activeElement).toBe(card.find('.takeover [part~="heading"]'));
		expect(region(card)).toBe('');
	});

	// the donor gone to their wallet, with the caret on the host page: nothing takes it back, and the
	// region is what says the address closed and then expired.
	it('says the address closing and then expiring to a caret on the host page', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(VALID_UNTIL).getTime() - 1000 });
		let state: 'waiting' | 'expired' = 'waiting';
		const { card } = await atAddress(USDT, 'USDT', {
			ports: { now: () => Date.now(), status: async () => ({ state }) }
		});
		const outside = document.createElement('button');
		document.body.append(outside);
		outside.focus();

		await vi.advanceTimersByTimeAsync(1000);
		expect(heading(card)).toBe('Checking for your gift');
		expect(region(card)).toBe('Checking for your gift.');

		state = 'expired';
		await vi.advanceTimersByTimeAsync(DEPOSIT_POLL_MS);
		expect(heading(card)).toBe('This gift needs to be started again');
		expect(region(card)).toBe('This gift needs to be started again.');
		expect(document.activeElement).toBe(outside);
	});

	// the reading loop's next snapshot carries nothing to say, and a sentence stays on the region
	// until the heading it announces changes or another sentence replaces it.
	it('says the address closing when a reading lands at the send-by, and keeps saying it', async () => {
		vi.useFakeTimers({
			shouldAdvanceTime: true,
			now: new Date(VALID_UNTIL).getTime() - DEPOSIT_POLL_MS
		});
		let reads = 0;
		const { card } = await atAddress(USDT, 'USDT', {
			ports: {
				now: () => Date.now(),
				status: async () => {
					reads += 1;
					return { state: 'waiting' };
				}
			}
		});
		expect(card.shadow.activeElement).toBe(card.find('.takeover [part~="heading"]'));

		await vi.advanceTimersByTimeAsync(DEPOSIT_POLL_MS);

		expect(reads).toBe(1);
		expect(heading(card)).toBe('Checking for your gift');
		expect(region(card)).toBe('Checking for your gift.');

		await vi.advanceTimersByTimeAsync(DEPOSIT_POLL_MS);

		expect(reads).toBe(2);
		expect(region(card)).toBe('Checking for your gift.');
	});

	it('keeps a Copy’s sentence through a reading, until a different one replaces it', async () => {
		const writeText = vi.fn(async (_text: string) => {});
		vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
		vi.useFakeTimers({ shouldAdvanceTime: true });
		let reads = 0;
		const { card } = await atAddress(USDT, 'USDT', {
			ports: {
				status: async () => {
					reads += 1;
					return { state: 'waiting' };
				}
			}
		});
		const copyAddress = async () => {
			card.find('.deposit [aria-label="Copy address"]').click();
			await settle();
			await settle();
		};

		await copyAddress();
		await vi.advanceTimersByTimeAsync(DEPOSIT_POLL_MS);

		expect(reads).toBe(1);
		expect(region(card)).toBe('Address copied.');

		writeText.mockRejectedValueOnce(new Error('denied'));
		await copyAddress();

		expect(region(card)).toBe('Address not copied. It is selected so you can copy it.');
	});

	it('replaces a Copy’s sentence with the heading the address closes to', async () => {
		vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: async () => {} } });
		vi.useFakeTimers({
			shouldAdvanceTime: true,
			now: new Date(VALID_UNTIL).getTime() - DEPOSIT_POLL_MS * 2
		});
		const { card } = await atAddress(USDT, 'USDT', { ports: { now: () => Date.now() } });
		card.find('.deposit [aria-label="Copy address"]').click();
		await settle();
		await settle();
		const outside = document.createElement('button');
		document.body.append(outside);
		onTestFinished(() => outside.remove());
		outside.focus();
		expect(region(card)).toBe('Address copied.');

		await vi.advanceTimersByTimeAsync(DEPOSIT_POLL_MS * 2);

		expect(heading(card)).toBe('Checking for your gift');
		expect(region(card)).toBe('Checking for your gift.');
	});

	// the coin stays picked, so Start again lands on the review step and its Continue mints a fresh
	// address for the same coin (`depositExpired` in ./checkout.machine.ts).
	it('offers a new address once the server says this one expired, and starts again on the coin', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		let state: 'waiting' | 'expired' = 'expired';
		const { card, quotes } = await atAddress(USDT, 'USDT', {
			ports: { status: async () => ({ state }) }
		});
		await vi.advanceTimersByTimeAsync(DEPOSIT_POLL_MS);

		expect(heading(card)).toBe('This gift needs to be started again');
		expect(card.text('.takeover .prose')).toBe(
			'The address for this gift closed before anything arrived. Do not send to it now.'
		);
		state = 'waiting';
		primary(card).click();
		await settle();

		expect(card.find('.step-give').hidden).toBe(false);
		expect(action(card).textContent).toBe('Continue');
		action(card).click();
		await settle();

		expect(heading(card)).toBe('Send your gift');
		expect(quotes.map((request) => request.coin)).toEqual(['usdttrc20', 'usdttrc20']);
	});

	it.each([
		[1, [false, true, true, true]],
		[2, [true, false, true, true]]
	] as const)('goes back from the address by mark %i', async (step, hidden) => {
		const { card } = await atAddress();

		dot(card, step).click();

		expect(card.all('.step').map((node) => node.hidden)).toEqual(hidden);
	});

	it('lands a gift below the coin’s minimum on the first step, naming the minimum', async () => {
		const card = await onCoin('USDT', {
			ports: {
				quote: () =>
					Promise.reject({ code: 'below_minimum', message: 'too small', minAmountMinor: 1200 })
			}
		});
		await throughReview(card);

		expect(card.find('.step').hidden).toBe(false);
		expect(card.text('#amount-problem')).toBe(
			'Enter at least $12 in Tether USD (Tron), or choose another coin'
		);
		expect(card.shadow.activeElement).toBe(quantity(card));
		expect(quantity(card).getAttribute('aria-describedby')).toBe(
			'quantity-estimate amount-problem'
		);
		expect(card.shadow.querySelector('[role="alert"]')).toBeNull();

		type(quantity(card), '50');
		expect(card.find('#amount-problem').hidden).toBe(true);
	});

	it.each([
		[
			{ code: 'below_minimum' },
			'Enter a larger amount for Tether USD (Tron), or choose another coin'
		],
		[
			{ code: 'above_maximum' },
			'Enter a smaller amount for Tether USD (Tron), or choose another coin'
		]
	])('words a refusal with no figure: %o', async (refusal, words) => {
		const card = await onCoin('USDT', {
			ports: { quote: () => Promise.reject({ ...refusal, message: 'refused' }) }
		});
		await throughReview(card);

		expect(card.text('#amount-problem')).toBe(words);
	});

	// a coin's refusal is a refused amount like the bounds are, so it is marked the way theirs is: the
	// `invalid` token on the box the amount was typed in, which on a bare tray is the box's own edge
	// (`.bare > [part~='amount-input'][part~='invalid']` in ./styles/parts.css), and `aria-invalid` on
	// its text box alone.
	it('marks the amount it refused the way a refused press marks it, and clears with it', async () => {
		const card = await onCoin('USDT', {
			ports: { quote: () => Promise.reject({ code: 'above_maximum', message: 'refused' }) }
		});
		await throughReview(card);
		const box = quantity(card).closest('[part~="amount-input"]') as HTMLElement;

		expect(box.getAttribute('part')).toContain('invalid');
		expect(quantity(card).getAttribute('aria-invalid')).toBe('true');
		expect(card.all('[aria-invalid="true"]').map((node) => node.id)).toEqual(['quantity-entry']);
		expect(card.all('[part~="amount-option"][part~="invalid"]')).toEqual([]);

		type(quantity(card), '50');

		expect(box.getAttribute('part')).not.toContain('invalid');
		expect(quantity(card).hasAttribute('aria-invalid')).toBe(false);
	});

	// the coin's row was drawn, allowed, when the donor picked it, so the refusal reaches a row that
	// already stands, and the row has to say why it is passed over as well as be passed over. the
	// machine keeps a refused coin refused for the visit (`refusedCoins` in ./checkout.machine.ts), so
	// nothing here lifts it.
	it('lands a coin the account no longer takes back on the pill, the coin marked in the list', async () => {
		const card = await onCoin('USDT', {
			ports: { quote: () => Promise.reject({ code: 'coin_not_accepted', message: 'refused' }) }
		});
		await throughReview(card);

		expect(card.find('.step').hidden).toBe(false);
		expect(card.text('#amount-problem')).toBe('Tether USD (Tron) is no longer accepted');
		expect(card.shadow.activeElement).toBe(pill(card));
		// the caret lands on the pill, so the pill is what says why.
		expect(pill(card).getAttribute('aria-describedby')).toBe('amount-problem');

		// and the sentence stands once the amount is retyped, since no amount of the coin is taken.
		type(quantity(card), '60');
		await settle();
		expect(card.text('#amount-problem')).toBe('Tether USD (Tron) is no longer accepted');

		pill(card).click();
		await settle();
		const row = unitPanel(card).querySelector(
			'[role="option"][data-value="coin:usdttrc20"]'
		) as HTMLElement;

		expect(row.getAttribute('aria-disabled')).toBe('true');
		expect([...row.querySelectorAll('.ds-option-meta')].map((line) => line.textContent)).toEqual([
			'Tether USD (Tron)',
			COIN_REFUSED
		]);
	});
});

describe('the Venmo option', () => {
	const WALLETS: FormConfig = {
		...CONFIG,
		providers: [
			{ name: 'stripe', publishableKey: 'pk_live_x' },
			{ name: 'paypal', publishableKey: 'live_client_id' }
		],
		paymentMethods: ['card', 'paypal', 'venmo']
	};

	it('tells the card which way Venmo is offered as the cadence moves', async () => {
		const offers: boolean[] = [];
		const card = await atReview({
			config: WALLETS,
			venmoOffers: (offered) => offers.push(offered)
		});
		expect(offers.at(-1)).toBe(true);

		dot(card, 1).click();
		press(card.all('[part~="frequency-option"] input')[1] as HTMLElement);
		expect(offers.at(-1)).toBe(false);

		press(card.all('[part~="frequency-option"] input')[0] as HTMLElement);
		expect(offers.at(-1)).toBe(true);
	});
});

// the events are the one surface a host page reads back out of this element, so each case
// listens on the document rather than on the element: a listener there is only reached by an event
// that bubbles and is composed, which is the whole of what makes it the host's to hear.
describe('the events a host page hears', () => {
	/** every detail the document heard under `name`, from the moment this is called. */
	function heard(name: string): unknown[] {
		const details: unknown[] = [];
		const listener = (event: Event): void => {
			details.push((event as CustomEvent).detail);
		};
		document.addEventListener(name, listener);
		onTestFinished(() => document.removeEventListener(name, listener));
		return details;
	}

	/** an element on a tag of its own, built the way a host's script builds it: named nothing yet. */
	function unnamed(): HTMLElement {
		const tag = `${DONATE_FORM_TAG}-unnamed-${(tags += 1)}`;
		defineDonateForm(
			{
				loadConfig: async () => CONFIG,
				checkout: (config) => ({
					input: { config, ports: PORTS },
					cadence: () => {},
					offerFund: () => {},
					offerVenmo: () => {},
					repeatingUnavailable: () => {},
					stop: () => {}
				}),
				challenge: () => ({ reset: () => {}, stop: () => {} })
			},
			tag
		);
		return document.createElement(tag);
	}

	it('says the form is ready, once, with the form it is for', async () => {
		const ready = heard('bg-donate:ready');
		const card = await mount();
		press(card.all('[part~="amount-option"] input')[1] as HTMLElement);
		await settle();

		expect(ready).toEqual([{ formId: 'frm_a8x2k9' }]);
	});

	it('says it is ready again for a form the host switched to', async () => {
		const ready = heard('bg-donate:ready');
		const card = await mount({ loadConfig: async (formId) => ({ ...CONFIG, formId }) });
		card.host.setAttribute('form', 'frm_b7y1j8');
		await settle();

		expect(ready).toEqual([{ formId: 'frm_a8x2k9' }, { formId: 'frm_b7y1j8' }]);
	});

	it('says what it painted when no form was named', async () => {
		const unavailable = heard('bg-donate:unavailable');
		const ready = heard('bg-donate:ready');
		await mount({ attributes: {} });

		expect(unavailable).toEqual([
			{
				message: 'This donation form was not told which form to render.',
				fix: `Set the form attribute on <${DONATE_FORM_TAG}> to the id of the form to render.`
			}
		]);
		expect(ready).toEqual([]);
	});

	// a host that builds the element from script may put it on the page before it names the form,
	// and both in one task paints nothing in between — so there was no card for the host to hear of.
	it('says nothing unavailable for a form named in the task it was put on the page', async () => {
		const unavailable = heard('bg-donate:unavailable');
		const ready = heard('bg-donate:ready');
		const host = unnamed();
		document.body.appendChild(host);
		host.setAttribute('form', 'frm_a8x2k9');
		await settle();

		expect(unavailable).toEqual([]);
		expect(ready).toEqual([{ formId: 'frm_a8x2k9' }]);
	});

	it('says it once for an element the host put on the page and never named', async () => {
		const unavailable = heard('bg-donate:unavailable');
		document.body.appendChild(unnamed());
		await settle();
		await settle();

		expect(unavailable).toEqual([
			{
				message: 'This donation form was not told which form to render.',
				fix: `Set the form attribute on <${DONATE_FORM_TAG}> to the id of the form to render.`
			}
		]);
	});

	// listened for on the element, because one off the page is no longer under the document.
	it('says nothing for an element taken off the page in the task it arrived in', async () => {
		const host = unnamed();
		const unavailable: unknown[] = [];
		host.addEventListener('bg-donate:unavailable', (event) => {
			unavailable.push((event as CustomEvent).detail);
		});
		document.body.appendChild(host);
		host.remove();
		await settle();

		expect(unavailable).toEqual([]);

		document.body.appendChild(host);
		await settle();

		expect(unavailable).toHaveLength(1);
	});

	// the held-back card finds the element off the page, and the element is put back before its
	// teardown runs: the connect has to boot it again, or it is blank for good and says nothing.
	it('says it for an element put back on the page while its card was held back', async () => {
		const host = unnamed();
		const unavailable: unknown[] = [];
		host.addEventListener('bg-donate:unavailable', (event) => {
			unavailable.push((event as CustomEvent).detail);
		});
		document.body.appendChild(host);
		const back = new Promise<void>((resolve) =>
			setTimeout(() => {
				document.body.appendChild(host);
				resolve();
			}, 0)
		);
		host.remove();
		await back;
		await settle();

		expect(unavailable).toHaveLength(1);
		expect(host.shadowRoot?.querySelector('.unavailable')?.textContent).toContain(
			'not told which form'
		);
	});

	it('says what it painted when the configuration read was refused', async () => {
		const unavailable = heard('bg-donate:unavailable');
		await mount({
			loadConfig: async () => {
				throw {
					message: 'This donation form is not published.',
					fix: 'Publish form frm_a8x2k9 in /admin.'
				};
			}
		});

		expect(unavailable).toEqual([
			{ message: 'This donation form is not published.', fix: 'Publish form frm_a8x2k9 in /admin.' }
		]);
	});

	// a thrown value with no fix of its own paints none, and the detail keeps the key rather than
	// dropping it, so a host reading `detail.fix` reads a null rather than an absent field.
	it('says a refusal that carried no fix with a null one', async () => {
		const unavailable = heard('bg-donate:unavailable');
		await mount({
			loadConfig: async () => {
				throw new Error('the network went away');
			}
		});

		expect(unavailable).toEqual([{ message: 'the network went away', fix: null }]);
	});

	it('says what it painted when the configuration could not be read', async () => {
		const unavailable = heard('bg-donate:unavailable');
		const ready = heard('bg-donate:ready');
		await mount({ loadConfig: async () => ({ formId: 'frm_a8x2k9' }) });

		expect(unavailable).toEqual([
			{
				message: 'The configuration for form frm_a8x2k9 could not be read.',
				fix: expect.stringContaining('publishableKey')
			}
		]);
		expect(ready).toEqual([]);
	});

	it('says what it painted when the configuration never arrived, and only that once', async () => {
		vi.useFakeTimers();
		try {
			const unavailable = heard('bg-donate:unavailable');
			const ready = heard('bg-donate:ready');
			let answer: (config: FormConfig) => void = () => {};
			const mounting = mount({
				loadConfig: () =>
					new Promise((resolve) => {
						answer = resolve;
					})
			});
			await vi.advanceTimersByTimeAsync(0);
			await mounting;
			await vi.advanceTimersByTimeAsync(CONFIG_DEADLINE_MS);
			// the read landing after the card went up is abandoned, and says nothing a second time.
			answer(CONFIG);
			await vi.advanceTimersByTimeAsync(0);

			expect(unavailable).toEqual([
				{
					message: 'This donation form could not be loaded.',
					fix: expect.stringContaining('30 seconds')
				}
			]);
			expect(ready).toEqual([]);
		} finally {
			vi.useRealTimers();
		}
	});

	// the figure is the one the donor was charged — the server's quoted total, the covered fee in it
	// — rather than the bare gift: `PORTS.quote` answers 2606 on a 2500 gift.
	it('says a gift went through, once, with what was charged', async () => {
		const success = heard('bg-donate:success');
		const card = await atSubmitted();
		// a reading after the ending, which is a re-render and not a second gift.
		await settle();

		expect(card.text('.takeover [part~="heading"]')).toBe('Thank you');
		expect(success).toEqual([
			{
				formId: 'frm_a8x2k9',
				amountMinor: 2606,
				currency: 'USD',
				decimals: 2,
				frequency: 'one_time'
			}
		]);
	});

	// `atSubmitted` types this donor's name and email into the card, so a detail that carried either
	// would hold them; `toEqual` above fails on an extra key, and this fails on one hidden in a value.
	it('carries nothing the donor typed', async () => {
		const success = heard('bg-donate:success');
		const ready = heard('bg-donate:ready');
		const card = await atSubmitted();
		expect((card.find('#email') as HTMLInputElement).value).toBe('donor@example.org');

		const said = JSON.stringify([...ready, ...success]);
		expect(success).toHaveLength(1);
		for (const typed of ['Ada', 'Lovelace', 'donor@example.org']) {
			expect(said).not.toContain(typed);
		}
	});

	// one detail reaches every listener on the path, so one host script writing into it would change
	// what the next listener reads.
	it('hands every listener a detail none of them can change', async () => {
		const ready = heard('bg-donate:ready');
		const success = heard('bg-donate:success');
		const unavailable = heard('bg-donate:unavailable');
		await atSubmitted();
		await mount({ attributes: {} });

		const details = [...ready, ...success, ...unavailable];
		expect(details.map((detail) => Object.isFrozen(detail))).toEqual([true, true, true]);
	});

	it('says nothing of a gift that was declined', async () => {
		const success = heard('bg-donate:success');
		const card = await atSubmitted({
			ports: {
				confirm: async () => ({ kind: 'declined' as const, message: 'Your card was declined.' })
			}
		});

		expect(shows(card, '.takeover .message')).toBe('Your card was declined.');
		expect(success).toEqual([]);
	});

	it('says nothing of a gift still in flight', async () => {
		const success = heard('bg-donate:success');
		await atSubmitted({ ports: { confirm: async () => ({ kind: 'processing' as const }) } });

		expect(success).toEqual([]);
	});

	// the page a donor returns to from their bank remembers the payment token and nothing else, so
	// the gift is said with what is known and the rest is null rather than invented.
	it('says a gift a redirect return found went through, without figures it cannot know', async () => {
		const success = heard('bg-donate:success');
		await mount({
			resume: { paymentToken: 'pi_1_secret_x' },
			ports: { resume: async () => ({ kind: 'succeeded' as const }) }
		});
		await settle();

		expect(success).toEqual([
			{ formId: 'frm_a8x2k9', amountMinor: null, currency: 'USD', decimals: 2, frequency: null }
		]);
	});

	// the shipped runtime serves one return to every element showing its form — a hero and a footer
	// both draw the thank-you — and it is still one gift, so the host page hears it once. the claim
	// is the runtime's own; only the ports and the payment surface around it are stood in.
	it('says a gift a redirect return found went through once, however many elements show it', async () => {
		window.history.replaceState(
			null,
			'',
			'/give?bg_donate_form=frm_a8x2k9&payment_intent_client_secret=pi_1_secret_x&payment_intent=pi_1'
		);
		onTestFinished(() => window.history.replaceState(null, '', '/'));
		const shipped = createFormRuntime('https://donate.example', document);
		const tag = `${DONATE_FORM_TAG}-${(tags += 1)}`;
		defineDonateForm(
			{
				loadConfig: async () => CONFIG,
				challenge: () => ({ reset: () => {}, stop: () => {} }),
				checkout: (config, mount, onRail, onUnavailable, boot, fund) => {
					const real = shipped.checkout(config, mount, onRail, onUnavailable, boot, fund);
					return {
						...real,
						input: {
							...real.input,
							ports: { ...PORTS, resume: async () => ({ kind: 'succeeded' as const }) }
						},
						cadence: () => {},
						offerFund: () => {},
						offerVenmo: () => {},
						repeatingUnavailable: () => {}
					};
				}
			},
			tag
		);
		const success = heard('bg-donate:success');
		const hero = document.createElement(tag);
		const footer = document.createElement(tag);
		for (const host of [hero, footer]) {
			host.setAttribute('form', 'frm_a8x2k9');
			document.body.appendChild(host);
		}
		await settle();
		await settle();

		const thanked = [hero, footer].map(
			(host) => view(host).text('.takeover [part~="heading"]') === 'Thank you'
		);
		expect(thanked).toEqual([true, true]);
		expect(success).toHaveLength(1);
	});

	// a listener on the document is reached from inside a wrapper's shadow root only by an event that
	// is composed; the same host nested in one is what a design-system wrapper around the snippet is.
	it('is heard on the page from an element inside a wrapper’s shadow root', async () => {
		const wrapper = document.createElement('div');
		document.body.append(wrapper);
		const inside = wrapper.attachShadow({ mode: 'open' });
		const ready = heard('bg-donate:ready');
		const success = heard('bg-donate:success');
		const unavailable = heard('bg-donate:unavailable');

		await atSubmitted({ parent: inside });
		await mount({ attributes: {}, parent: inside });

		expect([ready.length, success.length, unavailable.length]).toEqual([1, 1, 1]);
	});

	it('is heard by a listener on the element itself', async () => {
		const card = await mount({ loadConfig: async (formId) => ({ ...CONFIG, formId }) });
		const own: unknown[] = [];
		card.host.addEventListener('bg-donate:ready', (event) => {
			own.push((event as CustomEvent).detail);
		});
		card.host.setAttribute('form', 'frm_b7y1j8');
		await settle();

		expect(own).toEqual([{ formId: 'frm_b7y1j8' }]);
	});

	it('says it is ready again when the element is put back on the page, and not when it moves', async () => {
		const ready = heard('bg-donate:ready');
		const card = await mount();
		const elsewhere = document.createElement('div');
		document.body.append(elsewhere);

		elsewhere.append(card.host);
		await settle();
		expect(ready).toHaveLength(1);

		card.host.remove();
		await settle();
		document.body.append(card.host);
		await settle();
		expect(ready).toHaveLength(2);
	});

	it('says it is ready after a Try again that loaded the form', async () => {
		const ready = heard('bg-donate:ready');
		const unavailable = heard('bg-donate:unavailable');
		let reads = 0;
		const card = await mount({
			loadConfig: async () => {
				reads += 1;
				if (reads === 1) throw new Error('The first read failed.');
				return CONFIG;
			}
		});
		expect(ready).toEqual([]);

		card.find('.card-body > [part~="action"]').click();
		await settle();

		expect(unavailable).toHaveLength(1);
		expect(ready).toEqual([{ formId: 'frm_a8x2k9' }]);
	});

	it('says it is unavailable again after a Try again that failed again', async () => {
		const unavailable = heard('bg-donate:unavailable');
		const ready = heard('bg-donate:ready');
		let reads = 0;
		const card = await mount({
			loadConfig: async () => {
				reads += 1;
				throw new Error(`Read ${reads} failed.`);
			}
		});

		card.find('.card-body > [part~="action"]').click();
		await settle();

		expect(unavailable).toEqual([
			{ message: 'Read 1 failed.', fix: null },
			{ message: 'Read 2 failed.', fix: null }
		]);
		expect(ready).toEqual([]);
	});

	it('says it is unavailable when the form attribute moves to a form that will not load', async () => {
		const unavailable = heard('bg-donate:unavailable');
		const ready = heard('bg-donate:ready');
		const card = await mount({
			loadConfig: async (formId) => {
				if (formId === 'frm_gone') throw new Error('This form is not published.');
				return { ...CONFIG, formId };
			}
		});
		expect(ready).toEqual([{ formId: 'frm_a8x2k9' }]);
		expect(unavailable).toEqual([]);

		card.host.setAttribute('form', 'frm_gone');
		await settle();

		expect(unavailable).toEqual([{ message: 'This form is not published.', fix: null }]);
		expect(ready).toHaveLength(1);
	});

	it('says it is ready again after Back to start begins a second gift', async () => {
		const ready = heard('bg-donate:ready');
		const success = heard('bg-donate:success');
		const card = await atSubmitted();
		expect(ready).toHaveLength(1);

		secondary(card).click();
		await settle();

		expect(card.all('.step').map((step) => step.hidden)).toEqual([false, true, true, true]);
		expect(ready).toEqual([{ formId: 'frm_a8x2k9' }, { formId: 'frm_a8x2k9' }]);
		expect(success).toHaveLength(1);
	});

	it.each([
		['monthly', 1],
		['yearly', 2]
	] as const)('says a %s gift’s frequency', async (frequency, option) => {
		const success = heard('bg-donate:success');
		const card = await mount();
		press(card.all('[part~="frequency-option"] input')[option] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		proceed(card);
		type(card.find('#email'), 'donor@example.org');
		type(card.find('#first-name'), 'Ada');
		type(card.find('#last-name'), 'Lovelace');
		proceed(card);
		card.find('[part~="submit"]').click();
		await settle();

		expect(card.text('.takeover [part~="heading"]')).toBe('Thank you');
		expect(success).toEqual([
			{ formId: 'frm_a8x2k9', amountMinor: 2606, currency: 'USD', decimals: 2, frequency }
		]);
	});

	// a bank debit waiting on the donor's confirmation and an expired verification are endings that
	// are not a thank-you; the same press with a settled charge is `succeeded` above.
	it.each(['awaiting_microdeposits', 'verification_expired'] as const)(
		'says nothing of a gift whose ending is %s',
		async (kind) => {
			const success = heard('bg-donate:success');
			const card = await atSubmitted({ ports: { confirm: async () => ({ kind }) } });

			expect(card.text('.takeover [part~="heading"]')).not.toBe('Thank you');
			expect(success).toEqual([]);
		}
	);

	// the names the element dispatches and the names the manifest an integrator reads lists are one
	// set: one dispatched and unlisted, or listed and never dispatched, fails here. the names are
	// read off what the element dispatches while it is driven through each of its endings.
	it('dispatches exactly the events the manifest lists', async () => {
		const names = new Set<string>();
		// whichever prototype in an element's chain owns `dispatchEvent`: under happy-dom that is not
		// node's global `EventTarget`.
		let target = Object.getPrototypeOf(document.body) as EventTarget;
		while (!Object.hasOwn(target, 'dispatchEvent')) {
			target = Object.getPrototypeOf(target) as EventTarget;
		}
		const dispatch = target.dispatchEvent;
		const spy = vi.spyOn(target, 'dispatchEvent').mockImplementation(function (
			this: EventTarget,
			event: Event
		) {
			if (event.type.startsWith('bg-donate:')) names.add(event.type);
			return dispatch.call(this, event);
		});
		onTestFinished(() => spy.mockRestore());
		await atSubmitted();
		await mount({ attributes: {} });
		await mount({
			config: {
				...CONFIG,
				program: { mode: 'choice', options: [{ id: 'prg_water', name: 'Clean water' }] }
			}
		});

		const manifest = JSON.parse(manifestText) as {
			modules: { declarations: { tagName?: string; events?: { name: string }[] }[] }[];
		};
		const listed = manifest.modules
			.flatMap((module) => module.declarations)
			.find((declaration) => declaration.tagName === DONATE_FORM_TAG)
			?.events?.map((event) => event.name);

		expect([...names].sort()).toEqual([...(listed ?? [])].sort());
		expect(names.size).toBe(4);
	});
});

describe('a form with a page of its own to land on', () => {
	const THANKS = 'https://www.example.org/thank-you?from=form';
	const lands = <C extends FormConfig>(config: C) => ({ ...config, landingUrl: THANKS });

	/** every address the page was sent to, and the gifts the host had heard of by then. */
	function sent(): { to: string; heard: number }[] {
		const calls: { to: string; heard: number }[] = [];
		let heard = 0;
		const listener = () => {
			heard += 1;
		};
		document.addEventListener('bg-donate:success', listener);
		const spy = vi.spyOn(window.location, 'assign').mockImplementation((to) => {
			calls.push({ to: String(to), heard });
		});
		onTestFinished(() => {
			document.removeEventListener('bg-donate:success', listener);
			spy.mockRestore();
		});
		return calls;
	}

	it('sends the donor there once, after the host heard of the gift, with nothing added', async () => {
		const calls = sent();
		const card = await atSubmitted({ config: lands(CONFIG) });
		await settle();

		expect(calls).toEqual([{ to: THANKS, heard: 1 }]);
		expect(card.text('.takeover [part~="heading"]')).toBe('Thank you');
	});

	it('sends a donor back from their bank there', async () => {
		const calls = sent();
		await mount({
			config: lands(CONFIG),
			resume: { paymentToken: 'pi_1_secret_x' },
			ports: { resume: async () => ({ kind: 'succeeded' as const }) }
		});
		await settle();

		expect(calls).toEqual([{ to: THANKS, heard: 1 }]);
	});

	it.each(['ach', 'paypal', 'venmo'] as const)(
		'sends a donor there while their %s gift is still settling',
		async (method) => {
			const calls = sent();
			await atSubmittedOn(method, {
				config: lands(EVERY_RAIL),
				ports: { confirm: async () => ({ kind: 'processing' as const }) }
			});

			expect(calls.map(({ to }) => to)).toEqual([THANKS]);
		}
	);

	it('keeps a donor whose card was declined on the form', async () => {
		const calls = sent();
		await atSubmitted({
			config: lands(CONFIG),
			ports: { confirm: async () => ({ kind: 'declined' as const, message: 'Declined.' }) }
		});

		expect(calls).toEqual([]);
	});

	it('keeps a donor on the thank-you of a form that names no page', async () => {
		const calls = sent();
		await atSubmitted();

		expect(calls).toEqual([]);
	});
});

describe('the employer ask on the thank-you', () => {
	const GIFT_URL = 'https://giving.example.org/gift/7Qk3-mVx9Lr2NpA4';

	/** a card gift on a quote naming its gift page, with every employer write recorded. */
	async function thanked(employer: (text: string) => Promise<void> = async () => {}) {
		const written: string[] = [];
		const card = await atSubmitted({
			ports: {
				quote: async () => ({
					paymentToken: 'pi_1_secret_x',
					feeMinor: 106,
					totalMinor: 2606,
					giftUrl: GIFT_URL
				}),
				employer: async (input) => {
					written.push(input.employer);
					return employer(input.employer);
				}
			}
		});
		return { card, written };
	}

	it('asks under the receipt, with Send the card’s one default button and no way back yet', async () => {
		const { card } = await thanked();
		expect(shows(card, '.employer h3')).toBe('Does your employer match gifts?');
		expect(card.find('#employer').getAttribute('part')).toBe('field');
		expect(card.all('button[type="submit"]')).toEqual([card.find('.employer [part~="action"]')]);
		// Skip is the way out while the ask is open, so the start-over waits for it to close.
		expect(secondary(card).hidden).toBe(true);
	});

	// one refusal, one channel, the details step's rule: the box the caret is sent to carries the
	// sentence by `aria-describedby`, so arriving there is the announcement.
	it('refuses a press over a blank box on the box it puts the caret in, and writes nothing', async () => {
		const { card, written } = await thanked();
		await settle();
		const thanks = card.text('.vh[role="status"]');
		expect(thanks).toBe('Your gift went through.');
		const send = card.find('.employer [part~="action"]') as HTMLButtonElement;
		// available over a blank box, since the press is what the refusal answers.
		expect(send.hasAttribute('aria-disabled')).toBe(false);
		expect(send.disabled).toBe(false);
		expect(card.find('#employer-problem').hidden).toBe(true);
		press(send);
		await settle();
		expect(written).toEqual([]);
		expect(card.find('.employer [role="group"]').hidden).toBe(false);

		const refusal = 'Enter your employer’s name.';
		const box = card.find('#employer');
		expect(shows(card, '#employer-problem')).toBe(refusal);
		expect(box.getAttribute('aria-describedby')).toBe('employer-hint employer-problem');
		expect(box.getAttribute('aria-invalid')).toBe('true');
		expect(card.shadow.activeElement).toBe(box);
		expect(card.text('.vh[role="status"]')).toBe(thanks);

		type(box, 'Northwind Logistics');
		expect(card.find('#employer-problem').hidden).toBe(true);
		expect(box.hasAttribute('aria-invalid')).toBe(false);
		await settle();
		expect(card.text('.vh[role="status"]')).toBe(thanks);

		type(box, '');
		expect(shows(card, '#employer-problem')).toBe(refusal);
		expect(box.getAttribute('aria-invalid')).toBe('true');
	});

	// Enter in the box, or a second press: `focus()` on the box the caret is already in announces
	// nothing, so the region is the refusal's one channel, and says it again on every such press.
	it('says a blank press out loud where the caret was already in the box, every time', async () => {
		const { card } = await thanked();
		const box = card.find('#employer');
		const send = card.find('.employer [part~="action"]');
		const refusal = 'Enter your employer’s name.';
		box.focus();
		press(send);
		await settle();
		expect(card.text('.vh[role="status"]')).toBe(refusal);

		press(send);
		// cleared and written a task apart, which is what makes the same words news.
		expect(card.text('.vh[role="status"]')).toBe('');
		await settle();
		expect(card.text('.vh[role="status"]')).toBe(refusal);
	});

	it('does not say the thank-you again once a blank press is answered by typing', async () => {
		const { card } = await thanked();
		const box = card.find('#employer');
		box.focus();
		press(card.find('.employer [part~="action"]'));
		await settle();

		type(box, 'N');
		await settle();
		expect(card.text('.vh[role="status"]')).not.toBe('Your gift went through.');
	});

	it('keeps a failed write’s sentence under the box through a blank press, without saying it again', async () => {
		const { card } = await thanked(() => Promise.reject(new Error('refused')));
		const box = card.find('#employer');
		type(box, 'Northwind');
		press(card.find('.employer [part~="action"]'));
		await settle();
		await settle();
		const unsaved = 'Your employer was not saved. Try again, or skip this.';
		expect(card.text('.vh[role="status"]')).toBe(unsaved);

		type(box, '');
		box.focus();
		press(card.find('.employer [part~="action"]'));
		await settle();
		expect(shows(card, '#employer-problem')).toBe('Enter your employer’s name.');

		type(box, 'Northwind Logistics');
		await settle();
		expect(shows(card, '#employer-problem')).toBe(unsaved);
		expect(box.hasAttribute('aria-invalid')).toBe(false);
		expect(card.text('.vh[role="status"]')).not.toBe(unsaved);
	});

	it('sends the trimmed employer and says the details are on their way', async () => {
		const { card, written } = await thanked();
		type(card.find('#employer'), '  Northwind Logistics ');
		press(card.find('.employer [part~="action"]'));
		await settle();

		expect(written).toEqual(['Northwind Logistics']);
		const status = card.find('.employer [role="status"]');
		expect(status.textContent).toBe(
			'Details sentWe’ve emailed what you need to ask your employer to match your gift to donor@example.org. They are also on your gift page.'
		);
		expect(card.shadow.activeElement).toBe(status);
		expect(card.find('[part="link"]').getAttribute('href')).toBe(GIFT_URL);
		expect(shows(card, '[part="link"]')).toBe('Open your gift page');
		expect(shows(card, '.takeover > .foot > button')).toBe('Back to start');
	});

	it('keeps the employer off the host page: no attribute, no event, no light-DOM node', async () => {
		const heard: string[] = [];
		const listen = (event: Event) => heard.push(JSON.stringify((event as CustomEvent).detail));
		for (const name of ['bg-donate:ready', 'bg-donate:unavailable', 'bg-donate:success']) {
			document.addEventListener(name, listen);
		}
		const { card } = await thanked();
		type(card.find('#employer'), 'Northwind Logistics');
		press(card.find('.employer [part~="action"]'));
		await settle();
		for (const name of ['bg-donate:ready', 'bg-donate:unavailable', 'bg-donate:success']) {
			document.removeEventListener(name, listen);
		}
		expect(heard.join('')).not.toContain('Northwind');
		expect(card.host.outerHTML).not.toContain('Northwind');
	});

	it('skips without writing, and points to the gift page', async () => {
		const { card, written } = await thanked();
		type(card.find('#employer'), 'Northwind Logistics');
		press(card.find('.employer [part~="action-quiet"]'));
		await settle();

		expect(written).toEqual([]);
		expect(card.find('.employer [role="status"]').textContent).toBe(
			'Employer matchingIf your employer matches gifts, what you need to ask for it is on your gift page. The link is in your receipt.'
		);
		expect(shows(card, '[part="link"]')).toBe('Open your gift page');
		expect(secondary(card).hidden).toBe(false);
	});

	it('keeps the ask open with the donor’s text over a refused write', async () => {
		const { card } = await thanked(() => Promise.reject(new Error('refused')));
		type(card.find('#employer'), 'Northwind Logistics');
		press(card.find('.employer [part~="action"]'));
		await settle();

		const refusal = 'Your employer was not saved. Try again, or skip this.';
		expect((card.find('#employer') as HTMLInputElement).value).toBe('Northwind Logistics');
		expect(shows(card, '#employer-problem')).toBe(refusal);
		// through the card's one region, which the thank-you was speaking in: said again, so it is
		// written a task after the clear.
		await settle();
		expect(card.text('.vh[role="status"]')).toBe(refusal);
		expect(secondary(card).hidden).toBe(true);
	});

	it('says an unanswered write could not be confirmed saved, since it may have landed', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		onTestFinished(() => {
			vi.useRealTimers();
		});
		const { card } = await thanked(() => new Promise<void>(() => {}));
		type(card.find('#employer'), 'Northwind Logistics');
		press(card.find('.employer [part~="action"]'));
		await vi.advanceTimersByTimeAsync(PORT_TIMEOUT_MS);

		const refusal = 'We couldn’t confirm your employer was saved. Try again, or skip this.';
		expect(shows(card, '#employer-problem')).toBe(refusal);
		expect(card.find('#employer').hasAttribute('aria-invalid')).toBe(false);
		// said again over the thank-you, so it is written a task after the clear.
		await vi.advanceTimersByTimeAsync(1);
		expect(card.text('.vh[role="status"]')).toBe(refusal);
	});

	it('closes the ask on a Skip pressed while the write is in flight', async () => {
		let land: (() => void) | undefined;
		const { card } = await thanked(
			() =>
				new Promise<void>((resolve) => {
					land = resolve;
				})
		);
		type(card.find('#employer'), 'Northwind Logistics');
		press(card.find('.employer [part~="action"]'));
		press(card.find('.employer [part~="action-quiet"]'));
		await settle();

		const skipped =
			'Employer matchingIf your employer matches gifts, what you need to ask for it is on your gift page. The link is in your receipt.';
		expect(card.find('.employer [role="status"]').textContent).toBe(skipped);
		expect(secondary(card).hidden).toBe(false);

		land?.();
		await settle();
		expect(card.find('.employer [role="status"]').textContent).toBe(skipped);
	});

	// a host page that routes away mid-send takes the card with it, and the request has no card left
	// to answer (`signal` on `CheckoutPorts.employer` in ./ports.ts).
	it('abandons the write in flight when the element leaves the document', async () => {
		let sent: AbortSignal | undefined;
		const card = await atSubmitted({
			ports: {
				quote: async () => ({
					paymentToken: 'pi_1_secret_x',
					feeMinor: 106,
					totalMinor: 2606,
					giftUrl: GIFT_URL
				}),
				employer: (_input, signal) => {
					sent = signal;
					return new Promise<void>(() => {});
				}
			}
		});
		type(card.find('#employer'), 'Northwind Logistics');
		press(card.find('.employer [part~="action"]'));
		await settle();
		expect(sent?.aborted).toBe(false);

		card.host.remove();
		// the teardown is a task behind the departure (`#leaving` in ./element.ts).
		await settle();

		expect(sent?.aborted).toBe(true);
	});

	it('keeps what the donor types while the write is in flight', async () => {
		let refuse: (() => void) | undefined;
		const { card } = await thanked(
			() =>
				new Promise<void>((_, reject) => {
					refuse = () => reject(new Error('refused'));
				})
		);
		type(card.find('#employer'), 'Northwind');
		press(card.find('.employer [part~="action"]'));
		await settle();
		type(card.find('#employer'), 'Northwind Logistics');
		refuse?.();
		await settle();

		expect((card.find('#employer') as HTMLInputElement).value).toBe('Northwind Logistics');
	});

	it('stops saying a refusal once the donor skips', async () => {
		const { card } = await thanked(() => Promise.reject(new Error('refused')));
		type(card.find('#employer'), 'Northwind Logistics');
		press(card.find('.employer [part~="action"]'));
		await settle();
		await settle();
		press(card.find('.employer [part~="action-quiet"]'));
		await settle();
		await settle();

		expect(card.text('.vh[role="status"]')).toBe('');
	});

	it('asks nothing where the quote named no gift page', async () => {
		const card = await atSubmitted({ ports: { employer: async () => {} } });
		expect(card.find('.employer').hidden).toBe(true);
		expect(shows(card, '.takeover > .foot > button')).toBe('Back to start');
	});
});

describe('a stock or IRA (QCD) pledge', () => {
	const PLEDGES: FormConfig = {
		...CONFIG,
		orgLegalName: 'Cedar Fork Community Pantry Inc.',
		paymentMethods: ['card', 'ira_qcd', 'stock']
	};
	const IRA_PLEDGE: Quote = {
		paymentToken: 'pledge-1',
		feeMinor: 0,
		totalMinor: 2500,
		pledge: {
			id: 'pledge-1',
			method: 'ira_qcd',
			reference: 'CFCP-IRA-4K9M',
			receiptTo: 'maya.okafor@example.org',
			amountMinor: 2500,
			custodian: 'Fidelity Investments',
			payeeName: 'Cedar Fork Community Pantry Inc.',
			ein: '47-3829105',
			mailingAddress: '412 Alder Lane, Suite 3\nCedar Fork, OR 97330'
		}
	};
	const STOCK_PLEDGE: Quote = {
		paymentToken: 'pledge-1',
		feeMinor: 0,
		totalMinor: 0,
		pledge: {
			id: 'pledge-1',
			method: 'stock',
			reference: 'CFCP-AAPL-7Q2D',
			receiptTo: 'maya.okafor@example.org',
			ticker: 'AAPL',
			shares: '50',
			deliverTo: 'Harbor Street Securities',
			dtcNumber: '0164',
			accountNumber: 'Z12-345678',
			accountName: 'Cedar Fork Community Pantry Inc.'
		}
	};
	const NOT_ADVICE =
		'This is general information, not tax advice. Talk to your tax adviser about your own situation.';
	const IRA_BENEFITS = [
		'Benefits of giving from an IRA',
		'If you are 70½ or older, you can give up to the IRS yearly limit from your traditional IRA. Your IRA custodian must pay us directly, not you and not a donor-advised fund. It can count toward any required minimum distribution and isn’t added to your taxable income (you can’t also deduct it).',
		'This is general information, not tax advice. Talk to your tax adviser or IRA custodian about your own situation.'
	];

	type PledgeOptions = Options & {
		readonly saved?: Quote;
		readonly told?: () => Promise<void>;
		readonly saves?: (QuoteRequest | StockPledgeRequest)[];
	};
	const pledging = (options: PledgeOptions = {}): Options => ({
		config: PLEDGES,
		...options,
		ports: {
			pledges: {
				id: () => 'pledge-1',
				save: async (request) => {
					options.saves?.push(request);
					return options.saved ?? IRA_PLEDGE;
				},
				told: options.told ?? (async () => {})
			},
			...options.ports
		}
	});

	/** the IRA (QCD) pledge saved under the id a request sent, and under `reference` where given. */
	const savedUnder = (id: string | undefined, reference?: string): Quote => {
		const pledge = IRA_PLEDGE.pledge as NonNullable<Quote['pledge']>;
		return {
			...IRA_PLEDGE,
			paymentToken: id ?? '',
			pledge: { ...pledge, id: id ?? '', reference: reference ?? pledge.reference }
		};
	};

	/** the IRA (QCD) option's own root, standing in the payment node. */
	const panel = (card: Mounted): ShadowRoot => {
		const host = [...card.host.querySelectorAll('*')].find((node) =>
			node.shadowRoot?.querySelector('#custodian')
		);
		if (host?.shadowRoot == null) throw new Error('no IRA (QCD) panel was handed to the runtime');
		return host.shadowRoot;
	};
	const custodian = (card: Mounted) => panel(card).querySelector('#custodian') as HTMLInputElement;

	/** the review step with the IRA (QCD) option open. */
	const onIra = async (options: PledgeOptions = {}) =>
		atReview({ ...pledging(options), method: 'ira_qcd' });
	/** the IRA (QCD) pending screen, its pledge saved. */
	const iraPending = async (options: PledgeOptions = {}) => {
		const card = await onIra(options);
		type(custodian(card), 'Fidelity Investments');
		card.find('[part~="submit"]').click();
		await settle();
		return card;
	};
	/** the stock pending screen, saved from the details step through `steer`, as no screen sends it. */
	const stockPending = async (options: PledgeOptions = {}) => {
		const card = await atDetailsStep(pledging({ saved: STOCK_PLEDGE, ...options }));
		type(card.find('#email'), 'maya.okafor@example.org');
		type(card.find('#first-name'), 'Maya');
		type(card.find('#last-name'), 'Okafor');
		card.steer({ type: 'PLEDGE_STOCK', ticker: 'AAPL', shares: '50' });
		await settle();
		return card;
	};
	const heading = (card: Mounted) => card.text('.takeover [part~="heading"]');
	/** each list on the pledge block as its rows' words, label then value. */
	const rows = (card: Mounted, list: string) =>
		card
			.all(`.pledge ${list} .pledge-row`)
			.filter((row) => row.closest('[hidden]') === null)
			.map((row) => [row.querySelector('dt')?.textContent, row.querySelector('dd')?.textContent]);
	const copies = (card: Mounted) =>
		card
			.all('.pledge .copy')
			.filter((button) => button.closest('[hidden]') === null)
			.map((button) => button.getAttribute('aria-label'));
	/** the one notice standing on the block, as its role and its words. */
	const notice = (card: Mounted) => {
		const shown = card.all('.pledge .ds-notice-card').filter((node) => !node.hidden);
		return shown.map((node) => ({
			role: node.getAttribute('role'),
			title: node.querySelector('.ds-notice-card-title')?.textContent,
			lines: [...node.querySelectorAll('.ds-notice-card-body > p')].map((line) => line.textContent)
		}));
	};
	/** the lead's two paragraphs, where the screen has one. */
	const lead = (card: Mounted) =>
		card
			.all('.pledge .pledge-lead > p')
			.filter((node) => node.closest('[hidden]') === null)
			.map((node) => node.textContent);
	/** the controls at the screen's end, in the order a donor reaches them. */
	const foot = (card: Mounted) =>
		card
			.all('.takeover > .foot > *')
			.filter((node) => !node.hidden)
			.map((node) => node.textContent);
	/** where each of `words` stands in what the takeover shows, read from the top. */
	const readAt = (card: Mounted, words: readonly string[]) => {
		const shown = card
			.all('.takeover *')
			.filter((node) => node.childElementCount === 0 && node.closest('[hidden]') === null)
			.map((node) => node.textContent);
		return words.map((one) => shown.indexOf(one));
	};
	/** what the card's own live region last said. */
	const said = (card: Mounted) => card.text('.vh[role="status"]');
	const benefits = (card: Mounted) =>
		card
			.all('.pledge .benefits > *')
			.filter((node) => node.closest('[hidden]') === null)
			.map((node) => node.textContent);
	const emailLink = (card: Mounted) => card.find('.takeover > .foot > a');
	/** no control on the card or in the IRA panel is rendered `disabled`. */
	const disabled = (card: Mounted) => [
		...card.all('[disabled]'),
		...panel(card).querySelectorAll('[disabled]')
	];

	// the rail takes no repeating gift, so while it is picked the first step holds the gift one-time
	// and names a repeating cadence unavailable for it.
	it('offers the IRA (QCD) option on a one-time gift only', async () => {
		const offers: boolean[] = [];
		const card = await onIra({ iraOffers: (offered) => offers.push(offered) });
		expect(offers.at(-1)).toBe(true);

		dot(card, 1).click();
		const monthly = card.all('[part~="frequency-option"] input')[1] as HTMLElement;
		press(monthly);

		expect(offers.at(-1)).toBe(true);
		expect(monthly.getAttribute('aria-disabled')).toBe('true');
		expect(monthly.getAttribute('aria-label')).toBe('Monthly, not available for IRA (QCD) gifts');
	});

	it('shows the gift alone in the receipt, the custodian box and the benefits, and Continue', async () => {
		const card = await onIra();

		expect(card.text('.step-give h2')).toBe('Review your IRA gift');
		expect(shows(card, '.step-give .row:first-child')).toBe('One-time gift$25.00');
		expect(card.find('.step-give .row.fee').hidden).toBe(true);
		expect(card.find('.step-give .row.total').hidden).toBe(true);
		expect(shows(card, '[part~="submit"] .action-label')).toBe('Continue');
		expect(panel(card).querySelector('label[for="custodian"]')?.textContent).toBe('Custodian');
		expect(custodian(card).getAttribute('placeholder')).toBe(' ');
		expect(custodian(card).hasAttribute('data-manual-invalid')).toBe(true);
		expect(
			[...panel(card).querySelectorAll('.benefits > *')].map((node) => node.textContent)
		).toEqual(IRA_BENEFITS);
		expect(custodian(card).maxLength).toBe(200);
		expect(disabled(card)).toEqual([]);
	});

	it('keeps the fee switch for a card gift on the same form', async () => {
		const card = await atReview(pledging());
		expect(card.find('.step-give .row.fee').hidden).toBe(false);
		expect(shows(card, '[part~="submit"] .action-label')).toBe('Donate');
		expect(shows(card, '.step-give .row.total')).toBe('Total$26.06');
	});

	it('keeps Continue, with no total, while the save is in flight', async () => {
		const card = await onIra({
			ports: {
				pledges: { id: () => 'pledge-1', save: () => new Promise(() => {}), told: async () => {} }
			}
		});
		type(custodian(card), 'Fidelity Investments');
		card.find('[part~="submit"]').click();
		await settle();

		expect(card.find('[part~="submit"]').getAttribute('aria-busy')).toBe('true');
		expect(shows(card, '[part~="submit"] .action-label')).toBe('Continue');
		expect(card.find('.step-give .row.fee').hidden).toBe(true);
		expect(card.find('.step-give .row.total').hidden).toBe(true);
	});

	// the box stands in a root of its own with no form around it, so Enter there reaches no button;
	// the gift page's box is in the page's form, where Enter presses Continue.
	it('presses Continue on Enter in the custodian box, and not while a word is being composed', async () => {
		const saves: (QuoteRequest | StockPledgeRequest)[] = [];
		const card = await onIra({ saves });
		type(custodian(card), 'Fidelity Investments');
		const enter = (init: KeyboardEventInit & { keyCode?: number }) => {
			const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...init });
			// set after construction: an engine may drop the legacy `keyCode` from an event's init.
			if (init.keyCode !== undefined)
				Object.defineProperty(event, 'keyCode', { value: init.keyCode });
			custodian(card).dispatchEvent(event);
		};

		enter({ isComposing: true });
		enter({ keyCode: 229 });
		await settle();
		expect(saves).toEqual([]);

		enter({});
		await settle();
		expect(saves).toHaveLength(1);
		expect(heading(card)).toBe('Your IRA (QCD) gift is pending');
	});

	it('saves nothing on a Continue with no custodian, says so under the box and puts the caret in it', async () => {
		const saves: (QuoteRequest | StockPledgeRequest)[] = [];
		const card = await onIra({ saves });
		const problem = panel(card).querySelector('#custodian-problem') as HTMLElement;
		expect(problem.hidden).toBe(true);

		card.find('[part~="submit"]').click();
		await settle();

		expect(saves).toEqual([]);
		expect(problem.hidden).toBe(false);
		expect(problem.textContent).toBe('Enter your IRA custodian’s name');
		expect(custodian(card).getAttribute('aria-invalid')).toBe('true');
		expect(custodian(card).getAttribute('aria-describedby')).toBe('custodian-problem');
		expect(custodian(card).getAttribute('aria-errormessage')).toBe('custodian-problem');
		expect(panel(card).activeElement).toBe(custodian(card));
		expect(card.find('#payment-problem').hidden).toBe(true);

		type(custodian(card), 'Fidelity Investments');
		expect(problem.hidden).toBe(true);
		expect(custodian(card).hasAttribute('aria-invalid')).toBe(false);
		expect(custodian(card).hasAttribute('aria-errormessage')).toBe(false);
	});

	it('says a missing custodian out loud where Enter was pressed in its box, every time', async () => {
		const card = await onIra();
		const refusal = 'Enter your IRA custodian’s name';
		const enter = () =>
			custodian(card).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		custodian(card).focus();

		enter();
		await settle();
		expect(said(card)).toBe(refusal);

		enter();
		// cleared and written a task apart, which is what makes the same words news.
		expect(said(card)).toBe('');
		await settle();
		expect(said(card)).toBe(refusal);

		type(custodian(card), 'Fidelity Investments');
		await settle();
		expect(said(card)).toBe('');
	});

	// the caret arriving in the box reads its error, so the region saying it too would be twice.
	it('leaves a missing custodian to its box where the press moved the caret there', async () => {
		const card = await onIra();
		custodian(card).focus();
		card.find('[part~="submit"]').focus();

		card.find('[part~="submit"]').click();
		await settle();

		expect(panel(card).activeElement).toBe(custodian(card));
		expect(said(card)).toBe('');
	});

	it('marks the custodian and puts the caret in its box when the endpoint refuses it', async () => {
		const refusal = Object.assign(new Error('Enter the custodian holding your IRA.'), {
			code: 'pledge_detail_invalid',
			field: 'custodian'
		});
		const card = await onIra({
			ports: {
				pledges: {
					id: () => 'pledge-1',
					save: () => Promise.reject(refusal),
					told: async () => {}
				}
			}
		});
		const scrolled: Element[] = [];
		vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
			scrolled.push(this);
		});
		type(custodian(card), 'Fidelity');
		card.find('[part~="submit"]').click();
		await settle();

		const problem = panel(card).querySelector('#custodian-problem') as HTMLElement;
		expect(card.find('.step-give').hidden).toBe(false);
		expect(problem.hidden).toBe(false);
		expect(problem.textContent).toBe('Enter your IRA custodian’s name');
		expect(panel(card).activeElement).toBe(custodian(card));
		// the box is in a panel with a root of its own, and is brought into view all the same.
		expect(scrolled.at(-1)).toBe(custodian(card));
	});

	it('shows the IRA (QCD) instructions word for word, with the caret on the heading', async () => {
		const card = await iraPending();

		expect(heading(card)).toBe('Your IRA (QCD) gift is pending');
		expect(card.shadow.activeElement).toBe(card.find('.takeover [part~="heading"]'));
		expect(lead(card)).toEqual([
			'Ask your custodian to send this gift using the details below.',
			'Your gift counts when it arrives.'
		]);
		expect(rows(card, '.pledge-summary')).toEqual([
			['Amount', '$25.00'],
			['Custodian', 'Fidelity Investments']
		]);
		expect(rows(card, '.pledge-details')).toEqual([
			['Payee name', 'Cedar Fork Community Pantry Inc.'],
			['EIN', '47-3829105'],
			['Mailing address', '412 Alder Lane, Suite 3, Cedar Fork, OR 97330'],
			['Reference', 'CFCP-IRA-4K9M']
		]);
		expect(copies(card)).toEqual(['Copy EIN', 'Copy mailing address', 'Copy reference']);
		expect(benefits(card)).toEqual(IRA_BENEFITS);
		expect(notice(card)).toEqual([]);
		expect(shows(card, '.takeover > [part~="action"] .action-label')).toBe(
			'I’ve asked my custodian'
		);
		expect(emailLink(card).textContent).toBe('Email these instructions');
		expect(emailLink(card).getAttribute('href')).toMatch(
			/^mailto:\?subject=IRA%20\(QCD\)%20gift%20to%20Cedar%20Fork%20Community%20Pantry%20Inc\.%2C%20reference%20CFCP-IRA-4K9M&body=/
		);
		expect(card.find('.receipt-slot').hidden).toBe(true);
		expect(disabled(card)).toEqual([]);
	});

	it('copies a value and says so on its control and on the region', async () => {
		const written: string[] = [];
		vi.stubGlobal('navigator', {
			...navigator,
			clipboard: { writeText: async (text: string) => void written.push(text) }
		});
		const card = await iraPending();
		const copy = card.find('.pledge [aria-label="Copy reference"]');

		copy.click();
		await settle();
		await settle();

		expect(written).toEqual(['CFCP-IRA-4K9M']);
		expect(copy.dataset.outcome).toBe('copied');
		const described = card.shadow.getElementById(copy.getAttribute('aria-describedby') ?? '');
		expect(described?.textContent).toBe('CFCP-IRA-4K9M');
		expect(card.text('[role="status"]')).toBe('Reference copied.');
	});

	// a `<dl>`'s row `<div>` holds `<dt>` and `<dd>` and nothing else
	// (https://html.spec.whatwg.org/multipage/grouping-content.html#the-dl-element), so a Copy stands in
	// the `<dd>` of the value it copies.
	it('keeps each list to rows of a term and its description, with every Copy in its value', async () => {
		const card = await iraPending();
		const lists = card.all('.pledge dl');
		expect(lists.length).toBeGreaterThan(0);
		for (const list of lists) {
			for (const row of list.children) {
				expect(row.tagName).toBe('DIV');
				expect([...row.children].map((node) => node.tagName)).toEqual(['DT', 'DD']);
			}
		}
		expect(card.all('.pledge .copy').map((copy) => copy.parentElement?.tagName)).toEqual([
			'DD',
			'DD',
			'DD'
		]);
	});

	it('says a refused copy on the region and selects the value instead', async () => {
		vi.stubGlobal('navigator', {
			...navigator,
			clipboard: { writeText: () => Promise.reject(new Error('denied')) }
		});
		const card = await iraPending();
		const copy = card.find('.pledge [aria-label="Copy EIN"]');

		copy.click();
		await settle();
		await settle();

		expect(copy.dataset.outcome).toBe('failed');
		expect(card.text('[role="status"]')).toBe('EIN not copied. It is selected so you can copy it.');
	});

	it('shows the error notice and Try again when the organisation could not be told', async () => {
		let answer: () => Promise<void> = () => Promise.reject(new TypeError('Failed to fetch'));
		const card = await iraPending({ told: () => answer() });

		primary(card).click();
		await settle();

		expect(heading(card)).toBe('Your IRA (QCD) gift is pending');
		expect(notice(card)).toEqual([
			{
				role: null,
				title: 'We couldn’t tell the organization',
				lines: ['Your gift is saved. Check your connection and try again.']
			}
		]);
		expect(said(card)).toBe(
			'We couldn’t tell the organization. Your gift is saved. Check your connection and try again.'
		);
		expect(shows(card, '.takeover > [part~="action"] .action-label')).toBe('Try again');
		expect(emailLink(card).textContent).toBe('Email these instructions');
		expect(disabled(card)).toEqual([]);

		// a second press refused the same way is said again: the region is cleared while it is in flight.
		primary(card).click();
		expect(said(card)).toBe('');
		await settle();
		expect(said(card)).toBe(
			'We couldn’t tell the organization. Your gift is saved. Check your connection and try again.'
		);

		answer = async () => {};
		primary(card).click();
		await settle();
		expect(heading(card)).toBe('Thank you');
	});

	// the press relabelled to Try again is the same control on the same screen, so every refusal is
	// the region's to say and the caret stays on the press, as the failed takeover's Try again does.
	it('leaves the caret on the press through every refused told press', async () => {
		const card = await iraPending({
			told: () => Promise.reject(new TypeError('Failed to fetch'))
		});
		const carets: string[] = [];

		for (const _ of [1, 2]) {
			primary(card).focus();
			primary(card).click();
			await settle();
			carets.push(card.shadow.activeElement === primary(card) ? 'press' : 'moved');
		}

		expect(carets).toEqual(['press', 'press']);
	});

	// safari focuses no button that is clicked or tapped: the caret goes to the nearest focusable box
	// around the card, or to nothing. the press is a card's height under what it changes, so a phone
	// has to be brought back up to it.
	it.each([
		['the caret to nothing', false],
		['the caret to the page around the card', true]
	])(
		'brings a pledge saved again, the thank-you and a new gift into view after a press that took %s',
		async (_, around) => {
			const notFound = Object.assign(new Error('This gift isn’t saved here.'), {
				code: 'pledge_not_found'
			});
			let answer = (): Promise<void> => Promise.reject(notFound);
			const page = document.createElement('main');
			page.tabIndex = -1;
			document.body.append(page);
			const card = await iraPending({ told: () => answer(), parent: page });
			const scrolled: Element[] = [];
			vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
				scrolled.push(this);
			});
			const tap = async (on = primary(card)) => {
				(card.shadow.activeElement as HTMLElement | null)?.blur();
				if (around) page.focus();
				on.click();
				await settle();
			};
			const title = card.find('.takeover [part~="heading"]');

			// a refusal is drawn over the press itself, so nothing moves.
			await tap();
			expect(notice(card)[0]?.title).toBe('We couldn’t tell the organization');
			expect(card.shadow.activeElement).toBeNull();
			expect(scrolled).toEqual([]);

			answer = async () => {};
			await tap();
			expect(notice(card)[0]?.title).toBe('We saved your gift again');
			expect(card.shadow.activeElement).toBe(title);
			expect(scrolled).toEqual([title]);

			await tap();
			expect(heading(card)).toBe('Thank you');
			expect(card.shadow.activeElement).toBe(title);
			expect(scrolled).toEqual([title, title]);

			// Done stands under the details too, and the new gift starts at the top.
			await tap(secondary(card));
			const first = card.find('.step:not([hidden]) [part~="heading"]');
			expect(first.textContent).toBe('Your gift');
			expect(card.shadow.activeElement).toBe(first);
			expect(scrolled.at(-1)).toBe(first);
		}
	);

	it('saves again under a new reference on a fresh token after the endpoint found no pledge, and tells on the press after', async () => {
		let resets = 0;
		let minted = 0;
		const saves: (QuoteRequest | StockPledgeRequest)[] = [];
		const told: string[] = [];
		const notFound = Object.assign(new Error('This gift isn’t saved here.'), {
			code: 'pledge_not_found'
		});
		let answer: () => Promise<void> = () => Promise.reject(notFound);
		const lost = {
			notice: [
				{
					role: null,
					title: 'We couldn’t tell the organization',
					lines: [
						'We couldn’t find your gift. Press Try again to save it again under a new reference.'
					]
				}
			],
			said: 'We couldn’t tell the organization. We couldn’t find your gift. Press Try again to save it again under a new reference.'
		};
		const card = await onIra({
			resets: () => (resets += 1),
			ports: {
				pledges: {
					id: () => `pledge-${++minted}`,
					save: async (request) => {
						saves.push(request);
						return request.pledgeId === 'pledge-1'
							? IRA_PLEDGE
							: savedUnder(request.pledgeId, 'CFCP-IRA-8Z3P');
					},
					told: ({ pledgeId }) => {
						told.push(pledgeId);
						return answer();
					}
				}
			}
		});
		type(custodian(card), 'Fidelity Investments');
		card.find('[part~="submit"]').click();
		await settle();
		expect(resets).toBe(1);

		primary(card).click();
		await settle();
		expect(notice(card)).toEqual(lost.notice);
		expect(said(card)).toBe(lost.said);
		expect(shows(card, '.takeover > [part~="action"] .action-label')).toBe('Try again');

		answer = async () => {};
		primary(card).focus();
		primary(card).click();
		await settle();

		// the second save carries the token the first save's reset minted, and spends it.
		expect(saves.map((save) => [save.pledgeId, save.turnstileToken])).toEqual([
			['pledge-1', 'tk_widget_1'],
			['pledge-2', 'tk_widget_2']
		]);
		expect(resets).toBe(2);
		expect(told).toEqual(['pledge-1']);
		expect(heading(card)).toBe('Your IRA (QCD) gift is pending');
		expect(rows(card, '.pledge-details').at(-1)).toEqual(['Reference', 'CFCP-IRA-8Z3P']);
		expect(notice(card)).toEqual([
			{
				role: null,
				title: 'We saved your gift again',
				lines: [
					'Not asked your custodian yet? Use the new reference below.',
					'Already asked? Don’t ask for a second transfer. Give your custodian the new reference, then press “I’ve asked my custodian”.'
				]
			}
		]);
		expect(said(card)).toBe(
			'We saved your gift again. Not asked your custodian yet? Use the new reference below. Already asked? Don’t ask for a second transfer. Give your custodian the new reference, then press “I’ve asked my custodian”.'
		);
		// the notice is at the top and the press at the foot, so a phone is brought back up to it.
		expect(card.shadow.activeElement).toBe(card.find('.takeover [part~="heading"]'));
		// a donor who has already asked reads the notice before the lead that says to ask.
		const order = readAt(card, [
			'Your IRA (QCD) gift is pending',
			'We saved your gift again',
			'Ask your custodian to send this gift using the details below.',
			'CFCP-IRA-8Z3P'
		]);
		expect(order).not.toContain(-1);
		expect(order).toEqual([...order].sort((a, b) => a - b));
		expect(shows(card, '.takeover > [part~="action"] .action-label')).toBe(
			'I’ve asked my custodian'
		);

		primary(card).click();
		await settle();
		expect(told).toEqual(['pledge-1', 'pledge-2']);
		expect(heading(card)).toBe('Thank you');
	});

	it('resets the widget for the one more save under a fresh id when the id is taken', async () => {
		let resets = 0;
		let minted = 0;
		const saves: (QuoteRequest | StockPledgeRequest)[] = [];
		const taken = Object.assign(new Error('This gift reference is already in use.'), {
			code: 'pledge_id_taken'
		});
		const card = await onIra({
			resets: () => (resets += 1),
			ports: {
				pledges: {
					id: () => `pledge-${++minted}`,
					save: async (request) => {
						saves.push(request);
						if (request.pledgeId === 'pledge-1') throw taken;
						return savedUnder(request.pledgeId);
					},
					told: async () => {}
				}
			}
		});
		type(custodian(card), 'Fidelity Investments');
		card.find('[part~="submit"]').click();
		await settle();
		await settle();

		expect(saves.map((save) => [save.pledgeId, save.turnstileToken])).toEqual([
			['pledge-1', 'tk_widget_1'],
			['pledge-2', 'tk_widget_2']
		]);
		expect(heading(card)).toBe('Your IRA (QCD) gift is pending');
		expect(resets).toBe(2);
	});

	// the widget sits in a step this screen hides, so one asking the donor to solve something for the
	// save made again is drawn beside the Try again they pressed, where they can.
	it('draws a widget asking for the donor beside Try again, and saves on the token it mints', async () => {
		const drawn: HTMLElement[] = [];
		const saves: (QuoteRequest | StockPledgeRequest)[] = [];
		const notFound = Object.assign(new Error('This gift isn’t saved here.'), {
			code: 'pledge_not_found'
		});
		let minted = 0;
		const card = await onIra({
			mints: false,
			redraws: (node) => void drawn.push(node),
			ports: {
				pledges: {
					id: () => `pledge-${++minted}`,
					save: async (request) => {
						saves.push(request);
						return savedUnder(request.pledgeId);
					},
					told: () => Promise.reject(notFound)
				}
			}
		});
		type(custodian(card), 'Fidelity Investments');
		card.token('tk_first');
		card.find('[part~="submit"]').click();
		await settle();
		primary(card).click();
		await settle();
		expect(drawn).toEqual([]);

		primary(card).click();
		card.interactive(true);
		await settle();

		expect(drawn).toHaveLength(1);
		expect(card.find('.takeover').contains(drawn[0] ?? null)).toBe(true);
		expect(drawn[0]?.closest('[hidden]')).toBeNull();
		expect(drawn[0]?.previousElementSibling).toBe(primary(card));

		card.token('tk_solved');
		await settle();
		expect(saves.map((save) => [save.pledgeId, save.turnstileToken])).toEqual([
			['pledge-1', 'tk_first'],
			['pledge-2', 'tk_solved']
		]);
	});

	// the review step's rule for the same wait: a puzzle asking the donor is theirs to act on, and no
	// write is out while it asks, so a spinner on Try again would say the form is working when it is
	// waiting on them.
	it('keeps Try again busy until the widget asks for the donor, and again once the save is out', async () => {
		const notFound = Object.assign(new Error('This gift isn’t saved here.'), {
			code: 'pledge_not_found'
		});
		let minted = 0;
		let release: () => void = () => {};
		const card = await onIra({
			mints: false,
			ports: {
				pledges: {
					id: () => `pledge-${++minted}`,
					save: (request) =>
						request.pledgeId === 'pledge-1'
							? Promise.resolve(IRA_PLEDGE)
							: new Promise<Quote>((resolve) => {
									release = () => resolve(savedUnder(request.pledgeId));
								}),
					told: () => Promise.reject(notFound)
				}
			}
		});
		type(custodian(card), 'Fidelity Investments');
		card.token('tk_first');
		card.find('[part~="submit"]').click();
		await settle();
		primary(card).click();
		await settle();

		primary(card).click();
		await settle();
		expect(primary(card).getAttribute('aria-busy')).toBe('true');

		card.interactive(true);
		await settle();
		expect(primary(card).hasAttribute('aria-busy')).toBe(false);

		card.token('tk_solved');
		await settle();
		expect(primary(card).getAttribute('aria-busy')).toBe('true');

		release();
		await settle();
		expect(primary(card).hasAttribute('aria-busy')).toBe(false);
	});

	it('shows the lost-pledge notice again when the save made in its place fails', async () => {
		const notFound = Object.assign(new Error('This gift isn’t saved here.'), {
			code: 'pledge_not_found'
		});
		let save: () => Promise<Quote> = async () => IRA_PLEDGE;
		const card = await onIra({
			ports: {
				pledges: {
					id: () => 'pledge-1',
					save: () => save(),
					told: () => Promise.reject(notFound)
				}
			}
		});
		type(custodian(card), 'Fidelity Investments');
		card.find('[part~="submit"]').click();
		await settle();
		primary(card).click();
		await settle();

		save = () => Promise.reject(new TypeError('Failed to fetch'));
		primary(card).click();
		await settle();

		expect(notice(card)).toEqual([
			{
				role: null,
				title: 'We couldn’t tell the organization',
				lines: [
					'We couldn’t find your gift. Press Try again to save it again under a new reference.'
				]
			}
		]);
		expect(shows(card, '.takeover > [part~="action"] .action-label')).toBe('Try again');
	});

	it('sends the donor on to the form’s own page once told, and not before', async () => {
		const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
		onTestFinished(() => assign.mockRestore());
		const landingUrl = 'https://www.example.org/thank-you';
		const card = await iraPending({ config: { ...PLEDGES, landingUrl } });
		expect(assign).not.toHaveBeenCalled();

		primary(card).click();
		await settle();

		expect(assign.mock.calls).toEqual([[landingUrl]]);
	});

	it('thanks the donor once the organisation is told, and Done starts a new gift', async () => {
		const boots: FormBoot[] = [];
		const card = await iraPending({ boots: (boot) => boots.push(boot) });
		const instructions = emailLink(card).getAttribute('href');

		primary(card).click();
		await settle();

		expect(heading(card)).toBe('Thank you');
		expect(card.shadow.activeElement).toBe(card.find('.takeover [part~="heading"]'));
		expect(notice(card)).toEqual([
			{
				role: null,
				title: 'We’ve told the organization',
				lines: [
					'Your gift counts when it arrives.',
					'We’ll email a receipt to maya.okafor@example.org then.'
				]
			}
		]);
		// said by the card's own region, which is on the page before the words arrive in it.
		expect(said(card)).toBe(
			'We’ve told the organization. Your gift counts when it arrives. We’ll email a receipt to maya.okafor@example.org then.'
		);
		expect(rows(card, '.pledge-summary')).toEqual([
			['Amount', '$25.00'],
			['Custodian', 'Fidelity Investments']
		]);
		// what the custodian needs stays on the screen, and in the email, after the donor has said it
		// is asked for.
		expect(rows(card, '.pledge-details').at(-1)).toEqual(['Reference', 'CFCP-IRA-4K9M']);
		expect(copies(card)).toEqual(['Copy EIN', 'Copy mailing address', 'Copy reference']);
		expect(emailLink(card).getAttribute('href')).toBe(instructions);
		expect(lead(card)).toEqual([]);
		expect(card.find('.pledge-benefits').hidden).toBe(true);
		expect(card.find('.takeover > [part~="action"]').hidden).toBe(true);
		expect(foot(card)).toEqual(['Email these instructions', 'Done']);
		expect(disabled(card)).toEqual([]);

		card.find('.takeover > .foot > button').click();
		await settle();
		expect(boots).toEqual(['first', 'again']);
		expect(card.find('.takeover').hidden).toBe(true);
		expect(card.text('[part~="card"]')).not.toContain('CFCP-IRA-4K9M');
	});

	it('shows the stock instructions word for word', async () => {
		const card = await stockPending();

		expect(heading(card)).toBe('Your stock gift is pending');
		expect(lead(card)).toEqual([
			'Ask your broker to transfer these shares using the details below.',
			'Your gift counts when they arrive.'
		]);
		expect(rows(card, '.pledge-summary')).toEqual([
			['Shares', '50'],
			['Ticker', 'AAPL']
		]);
		expect(rows(card, '.pledge-details')).toEqual([
			['Deliver to', 'Harbor Street Securities'],
			['DTC number', '0164'],
			['Account number', 'Z12-345678'],
			['Account name', 'Cedar Fork Community Pantry Inc.'],
			['Reference', 'CFCP-AAPL-7Q2D']
		]);
		expect(copies(card)).toEqual(['Copy DTC number', 'Copy account number', 'Copy reference']);
		expect(benefits(card)).toEqual([
			'Benefits of donating appreciated stock',
			'If you itemize and give shares you have held for more than a year, you may be able to deduct their market value on the day of the gift, and you generally avoid the capital gains tax you would owe if you sold them. Deduction limits apply.',
			NOT_ADVICE
		]);
		expect(shows(card, '.takeover > [part~="action"] .action-label')).toBe(
			'I’ve contacted my broker'
		);
		expect(emailLink(card).textContent).toBe('Email these instructions');
	});

	it('shows the stock error notice, and the stock thank-you', async () => {
		let answer: () => Promise<void> = () => Promise.reject(new TypeError('Failed to fetch'));
		const card = await stockPending({ told: () => answer() });

		primary(card).click();
		await settle();
		expect(notice(card)).toEqual([
			{
				role: null,
				title: 'We couldn’t tell the organization',
				lines: ['Your gift is saved. Check your connection and try again.']
			}
		]);
		expect(said(card)).toBe(
			'We couldn’t tell the organization. Your gift is saved. Check your connection and try again.'
		);
		expect(shows(card, '.takeover > [part~="action"] .action-label')).toBe('Try again');

		answer = async () => {};
		primary(card).click();
		await settle();
		expect(heading(card)).toBe('Thank you');
		expect(notice(card)).toEqual([
			{
				role: null,
				title: 'We’ve told the organization',
				lines: [
					'Your gift counts when the shares arrive.',
					'We’ll email a receipt to maya.okafor@example.org then.'
				]
			}
		]);
		expect(said(card)).toBe(
			'We’ve told the organization. Your gift counts when the shares arrive. We’ll email a receipt to maya.okafor@example.org then.'
		);
		expect(rows(card, '.pledge-summary')).toEqual([
			['Shares', '50'],
			['Ticker', 'AAPL']
		]);
		expect(rows(card, '.pledge-details').at(-1)).toEqual(['Reference', 'CFCP-AAPL-7Q2D']);
		expect(copies(card)).toEqual(['Copy DTC number', 'Copy account number', 'Copy reference']);
		expect(foot(card)).toEqual(['Email these instructions', 'Done']);
	});

	it('names the broker and the stock press once a stock pledge is saved again', async () => {
		let answer: () => Promise<void> = () =>
			Promise.reject(
				Object.assign(new Error('This gift isn’t saved here.'), { code: 'pledge_not_found' })
			);
		const card = await stockPending({ told: () => answer() });
		primary(card).click();
		await settle();
		answer = async () => {};
		primary(card).click();
		await settle();

		expect(notice(card).map(({ lines }) => lines)).toEqual([
			[
				'Not asked your broker yet? Use the new reference below.',
				'Already asked? Don’t ask for a second transfer. Give your broker the new reference, then press “I’ve contacted my broker”.'
			]
		]);
		expect(shows(card, '.takeover > [part~="action"] .action-label')).toBe(
			'I’ve contacted my broker'
		);
	});

	/**
	 * `quote`'s pledge with no address to send its receipt to: `''`, as the endpoint answers one with
	 * none on file or on a deployment that cannot send mail (`Pledge.receiptTo` in ./v1.ts), or blank.
	 */
	const unaddressed = (quote: Quote, receiptTo: string): Quote => ({
		...quote,
		pledge: { ...(quote.pledge as NonNullable<Quote['pledge']>), receiptTo }
	});

	it.each([
		['empty', ''],
		['blank', ' ']
	])(
		'names no receipt address on the IRA (QCD) thank-you when the pledge’s is %s',
		async (_, to) => {
			const card = await iraPending({ saved: unaddressed(IRA_PLEDGE, to) });

			primary(card).click();
			await settle();

			expect(heading(card)).toBe('Thank you');
			expect(notice(card)).toEqual([
				{
					role: null,
					title: 'We’ve told the organization',
					lines: ['Your gift counts when it arrives.']
				}
			]);
			expect(said(card)).toBe('We’ve told the organization. Your gift counts when it arrives.');
		}
	);

	it.each([
		['empty', ''],
		['blank', ' ']
	])('names no receipt address on the stock thank-you when the pledge’s is %s', async (_, to) => {
		const card = await stockPending({ saved: unaddressed(STOCK_PLEDGE, to) });

		primary(card).click();
		await settle();

		expect(heading(card)).toBe('Thank you');
		expect(notice(card)).toEqual([
			{
				role: null,
				title: 'We’ve told the organization',
				lines: ['Your gift counts when the shares arrive.']
			}
		]);
		expect(said(card)).toBe(
			'We’ve told the organization. Your gift counts when the shares arrive.'
		);
	});
});

describe('the contribution row', () => {
	/** a form given through a fiscal sponsor offering a tenth and a fifth: $2.50 and $5.00 on the $25 gift. */
	const SPONSOR = { legalName: 'Better Giving, Inc.', ein: '12-3456789' };
	const SPONSORED: FormConfig = {
		...CONFIG,
		sponsor: SPONSOR,
		contribution: { options: [0.1, 0.2], startsAt: 0.1 }
	};

	const box = (card: Mounted) => card.find('#contribution-entry') as HTMLInputElement;
	const tiles = (card: Mounted) =>
		card.all('.row.contribution [role="radiogroup"] input') as HTMLInputElement[];
	const tile = (card: Mounted, index: number) => tiles(card)[index] as HTMLInputElement;
	const said = (card: Mounted) => card.text('[role="status"]');
	/** ./styles/parts.css with its comments taken out, as the stylesheet sweeps read it. */
	const contributionSheet = partStyles.replace(/\/\*[\s\S]*?\*\//g, '');

	/** the caret leaving the box, which is where it is settled. */
	function leave(node: HTMLElement): void {
		node.dispatchEvent(new Event('blur'));
	}

	it('opens with every rate drawn and nothing picked, whatever the form starts at', async () => {
		const card = await atReview({ config: SPONSORED });

		const rows = card.all('[part~="summary"] > .row:not([hidden])').map((row) => row.className);
		expect(rows).toEqual(['row', 'row contribution', 'row fee', 'row total']);
		expect(shows(card, '.contribution-line > .row-label')).toBe('Support free fundraising tools');

		// the group is named by the label on its line, which is the only name it carries.
		const group = card.find('.row.contribution [role="radiogroup"]');
		expect(group.getAttribute('aria-label')).toBeNull();
		const namedBy = group.getAttribute('aria-labelledby') ?? '';
		expect(card.text(`#${namedBy}`)).toBe('Support free fundraising tools');
		// a chip states its percent alone; the amount is the summary's, once picked.
		expect(
			card
				.all('.row.contribution [part~="amount-option"]')
				.map((option) => [option.textContent, option.getAttribute('part')])
		).toEqual([
			['10%', 'amount-option'],
			['20%', 'amount-option'],
			['', 'amount-option']
		]);
		const pencil = card.find('.row.contribution [part~="amount-option"]:last-child svg');
		expect(pencil.getAttribute('aria-hidden')).toBe('true');
		expect([...pencil.querySelectorAll('path')].map((path) => path.getAttribute('d'))).toEqual([
			...GLYPHS.pencil
		]);
		expect(tiles(card).map((input) => [input.type, input.name, input.checked])).toEqual([
			['radio', 'contribution', false],
			['radio', 'contribution', false],
			['radio', 'contribution', false]
		]);
		expect(tile(card, 2).getAttribute('aria-label')).toBe('Custom amount');
		// the box exists only while Custom is picked.
		expect(card.find('.contribution-entry').hidden).toBe(true);
		expect(shows(card, '#contribution-note')).toBe(
			'Better Giving 501(c)(3) is a nonprofit and charges no platform fees. A small optional contribution, separate from any payment processing fee, helps keep this free for every nonprofit.'
		);
		// no control on the line but the chips: nothing to remove a pick with beside the label.
		expect(card.all('.contribution-line button')).toEqual([]);

		expect(card.text('[part~="summary"] > .row:first-child > .row-label')).toBe('One-time gift');
		expect(card.text('.row.total .figure')).toBe('$26.06');
	});

	it('shows the program the gift goes to, the gift and the sponsor row together once a rate is picked', async () => {
		const card = await atReview({
			config: { ...SPONSORED, program: { mode: 'pinned', name: 'Clean water' } }
		});

		press(tile(card, 0));
		await settle();

		const rows = card.all('[part~="summary"] > .row:not([hidden])').map((row) => row.className);
		expect(rows).toEqual([
			'row',
			'row sponsor',
			'row program',
			'row contribution',
			'row fee',
			'row total'
		]);
		expect(card.text('.row.program .program-name')).toBe('Clean water');
		expect(card.text('[part~="summary"] > .row:first-child > .row-label')).toBe(
			'Donation for Acme Relief Fund'
		);
		expect(card.text('.row.sponsor')).toBe('Donation for Better Giving$2.50');
	});

	it('picks a rate: the chip picked, its amount on a sponsor row under the gift, the gift named, the total said', async () => {
		const card = await atReview({ config: SPONSORED });
		press(card.find('.row.fee [part~="checkbox"]'));
		await settle();

		press(tile(card, 1));
		await settle();

		expect(tile(card, 1).checked).toBe(true);
		expect(
			card.all('.row.contribution [part~="amount-option"]').map((o) => o.getAttribute('part'))
		).toEqual(['amount-option', 'amount-option selected', 'amount-option']);
		const rows = card.all('[part~="summary"] > .row:not([hidden])').map((row) => row.className);
		expect(rows).toEqual(['row', 'row sponsor', 'row contribution', 'row fee', 'row total']);
		expect(card.text('.row.sponsor')).toBe('Donation for Better Giving$5.00');
		expect(card.text('[part~="summary"] > .row:first-child > .row-label')).toBe(
			'Donation for Acme Relief Fund'
		);
		expect(card.text('.row.total .figure')).toBe('$30.00');
		expect(shows(card, '#contribution-note')).toBe(
			'Your contribution to Better Giving 501(c)(3) is separate from payment processing fees and goes directly to keeping this platform free for nonprofits. Thank you.'
		);
		expect(said(card)).toBe('Contribution of $5.00 added. Total is $30.00.');
		expect(card.find('.contribution-entry').hidden).toBe(true);
	});

	it.each([
		['a click', (input: HTMLInputElement) => input.click()],
		[
			'Enter',
			(input: HTMLInputElement) =>
				input.dispatchEvent(
					new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
				)
		],
		// a browser clicks a checked radio for no key, so the element presses it as Space is released.
		[
			'Space',
			(input: HTMLInputElement) => {
				input.dispatchEvent(
					new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
				);
				input.dispatchEvent(
					new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true })
				);
			}
		]
	])(
		'takes the picked tile back to nothing on %s, back to the gift and its covered fee',
		async (_, again) => {
			const card = await atReview({ config: SPONSORED });
			press(tile(card, 0));
			await settle();
			expect(card.text('.row.total .figure')).toBe('$28.64');

			again(tile(card, 0));
			await settle();

			expect(tiles(card).map((input) => input.checked)).toEqual([false, false, false]);
			expect(card.find('.row.sponsor').hidden).toBe(true);
			expect(card.text('[part~="summary"] > .row:first-child > .row-label')).toBe('One-time gift');
			expect(card.text('.row.total .figure')).toBe('$26.06');
			expect(shows(card, '#contribution-note')).toBe(
				'Better Giving 501(c)(3) is a nonprofit and charges no platform fees. A small optional contribution, separate from any payment processing fee, helps keep this free for every nonprofit.'
			);
			expect(said(card)).toBe('Contribution removed. Total is $26.06.');
		}
	);

	// happy-dom runs no implicit form submission, so the step and the quote stay put whether or not
	// the keydown is cancelled: `defaultPrevented` is what proves the browser's Enter on a chip is
	// never left to submit the form and spend the money.
	it('cancels the Enter keydown that takes the pick back, so the browser submits nothing', async () => {
		const card = await atReview({ config: SPONSORED });
		press(tile(card, 0));
		await settle();

		const pressed = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
		tile(card, 0).dispatchEvent(pressed);

		expect(pressed.defaultPrevented).toBe(true);
	});

	it('cancels the Space keyup that takes the pick back, so the browser presses the chip no second time', async () => {
		const card = await atReview({ config: SPONSORED });
		press(tile(card, 0));
		await settle();

		tile(card, 0).dispatchEvent(
			new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
		);
		const released = new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true });
		tile(card, 0).dispatchEvent(released);

		expect(released.defaultPrevented).toBe(true);
	});

	it('leaves the Space keyup on an unpicked chip uncancelled, so the browser picks it', async () => {
		const card = await atReview({ config: SPONSORED });

		tile(card, 0).dispatchEvent(
			new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
		);
		const released = new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true });
		tile(card, 0).dispatchEvent(released);
		await settle();

		// a cancelled keyup is a pick the browser never makes; happy-dom makes none of its own.
		expect(released.defaultPrevented).toBe(false);
		expect(tiles(card).map((input) => input.checked)).toEqual([false, false, false]);
	});

	it('keeps every chip in one radio group, so they are one tab stop the arrows move within', async () => {
		const card = await atReview({ config: SPONSORED });

		const names = tiles(card).map((input) => input.getAttribute('name'));

		expect(names).toHaveLength(3);
		expect(names[0]).toMatch(/\S/);
		expect(names).toEqual(Array(3).fill(names[0]));
	});

	it.each([
		['5000', null],
		['5000.01', 'Contributions can be up to $5,000.00.']
	])('draws a box left at %s as %s', async (typed, refusal) => {
		const card = await atReview({ config: SPONSORED });
		press(tile(card, 2));
		type(box(card), typed);
		leave(box(card));
		await settle();

		if (refusal === null) {
			expect(box(card).getAttribute('aria-invalid')).toBeNull();
			expect(shows(card, '.row.sponsor > .figure')).toBe('$5,000.00');
		} else {
			expect(box(card).getAttribute('aria-invalid')).toBe('true');
			expect(shows(card, '#contribution-problem')).toBe(refusal);
		}
	});

	it('opens the box on a press of Custom with the caret in it, counts what is typed silently, and says the total once the box is left', async () => {
		const card = await atReview({ config: SPONSORED });
		card
			.find('.row.contribution [part~="amount-option"]:last-child')
			.dispatchEvent(new Event('pointerdown', { bubbles: true }));
		press(tile(card, 2));
		await settle();

		expect(card.find('.contribution-entry').hidden).toBe(false);
		expect(card.shadow.activeElement).toBe(box(card));
		expect(box(card).value).toBe('');
		expect(box(card).placeholder).toBe('Enter contribution amount');
		expect(card.text('label[for="contribution-entry"]')).toBe('Contribution amount');
		expect(box(card).getAttribute('aria-describedby')).toBe('contribution-note');
		expect(said(card)).toBe('');

		type(box(card), '10');
		await settle();
		expect(card.text('.row.total .figure')).toBe('$36.36');
		expect(shows(card, '.row.sponsor > .figure')).toBe('$10.00');
		expect(said(card)).toBe('');

		leave(box(card));
		await settle();
		expect(box(card).value).toBe('10.00');
		expect(said(card)).toBe('Total is $36.36.');

		press(tile(card, 0));
		await settle();
		expect(card.find('.contribution-entry').hidden).toBe(true);
		expect(card.text('.row.total .figure')).toBe('$28.64');
	});

	it('opens the box on Custom, and a stale pointerdown on it does not take focus from the tiles', async () => {
		const card = await atReview({ config: SPONSORED });
		// a pointer that went down on Custom and was dragged off it chose nothing.
		card
			.find('.row.contribution [part~="amount-option"]:last-child')
			.dispatchEvent(new Event('pointerdown', { bubbles: true }));
		tile(card, 1).focus();
		// a key pressed on another chip spends that press (`customPressed` in views.ts): the arrow key
		// that moves a radio group's pick lands here first. happy-dom moves no focus and checks no
		// radio on it, so the spec moves the focus itself and presses Custom after.
		tile(card, 1).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
		tile(card, 2).focus();
		press(tile(card, 2));
		await settle();

		expect(card.find('.contribution-entry').hidden).toBe(false);
		expect(card.shadow.activeElement).toBe(tile(card, 2));
	});

	it('takes the pills, then the box, then the fee switch, in that order on the keyboard', async () => {
		const card = await atReview({ config: SPONSORED });
		press(tile(card, 2));
		await settle();

		const reachable = card
			.all('.row.contribution input, .row.fee input')
			.filter((node) => !node.closest('[hidden]'))
			.map((node) => node.id || (node as HTMLInputElement).type);
		expect(reachable).toEqual(['radio', 'radio', 'radio', 'contribution-entry', 'checkbox']);
		expect(card.all('.row.contribution [tabindex], .row.fee [tabindex]')).toEqual([]);
	});

	it('takes a custom amount of one cent, and sends it as one minor unit', async () => {
		const quoted: QuoteRequest[] = [];
		const card = await atReview({
			config: SPONSORED,
			ports: {
				quote: async (request) => {
					quoted.push(request);
					return { paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2607 };
				}
			}
		});
		press(tile(card, 2));
		type(box(card), '0.01');
		leave(box(card));
		await settle();

		expect(box(card).getAttribute('aria-invalid')).toBeNull();
		expect(shows(card, '.row.sponsor > .figure')).toBe('$0.01');

		card.find('[part~="submit"]').click();
		await settle();
		expect(quoted).toMatchObject([{ contributionMinor: 1 }]);
	});

	it.each([
		['nothing', '', '', 'Enter at least $0.01.'],
		['0', '0', '0.00', 'Enter at least $0.01.'],
		['7500', '7500', '7,500.00', 'Contributions can be up to $5,000.00.']
	])(
		'refuses %s on leaving the box and on Donate, with the caret sent to the box',
		async (_, typed, held, words) => {
			const quoted: QuoteRequest[] = [];
			const card = await atReview({
				config: SPONSORED,
				ports: {
					quote: async (request) => {
						quoted.push(request);
						return { paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 };
					}
				}
			});
			press(tile(card, 2));
			type(box(card), typed);
			leave(box(card));
			await settle();

			// the pick stands, refused: the pencil chip is still the one picked and its box stays open.
			expect(tile(card, 2).checked).toBe(true);
			expect(card.find('.contribution-entry').hidden).toBe(false);
			expect(box(card).value).toBe(held);
			expect(box(card).getAttribute('aria-invalid')).toBe('true');
			// the line under the box stays on screen under the refusal, so it still describes the box.
			expect(box(card).getAttribute('aria-describedby')).toBe(
				'contribution-problem contribution-note'
			);
			expect(shows(card, '#contribution-problem')).toBe(words);
			expect(card.find('.contribution-entry > [part~="amount-input"]').getAttribute('part')).toBe(
				'amount-input invalid'
			);
			// a refused amount never reaches the summary: no sponsor row, and the gift under its own name.
			expect(card.find('.row.sponsor').hidden).toBe(true);
			expect(card.text('[part~="summary"] > .row:first-child > .row-label')).toBe('One-time gift');
			expect(card.text('.row.total .figure')).toBe('$26.06');
			expect(said(card)).toBe(`${words} Total is $26.06.`);

			card.find('[part~="submit"]').click();
			await settle();

			expect(quoted).toEqual([]);
			expect(card.shadow.activeElement).toBe(box(card));
			expect(shows(card, '#contribution-problem')).toBe(words);
		}
	);

	// a wallet's own button stands in for Donate, so its refused press answers as Donate's does: the
	// refusal said and the caret sent to the box.
	it('refuses a wallet’s press over a pencil pick whose box was never typed in, as Donate does', async () => {
		const quoted: QuoteRequest[] = [];
		const card = await atReview({
			config: { ...SPONSORED, paymentMethods: ['card', 'apple_pay'] },
			wallets: ['apple_pay'],
			method: 'apple_pay',
			ports: {
				quote: async (request) => {
					quoted.push(request);
					return { paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 };
				}
			}
		});
		press(tile(card, 2));
		await settle();
		expect(card.find('[part~="submit"]').hidden).toBe(true);

		expect(card.pressWallet()).toBe(false);
		await settle();

		expect(quoted).toEqual([]);
		expect(card.shadow.activeElement).toBe(box(card));
		expect(shows(card, '#contribution-problem')).toBe('Enter at least $0.01.');
		expect(said(card)).toContain('Enter at least $0.01.');
	});

	it('refuses Donate over a pencil pick whose box was never typed in', async () => {
		const quoted: QuoteRequest[] = [];
		const card = await atReview({
			config: SPONSORED,
			ports: {
				quote: async (request) => {
					quoted.push(request);
					return { paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 };
				}
			}
		});
		press(tile(card, 2));
		await settle();

		card.find('[part~="submit"]').click();
		await settle();

		expect(quoted).toEqual([]);
		expect(card.shadow.activeElement).toBe(box(card));
		expect(shows(card, '#contribution-problem')).toBe('Enter at least $0.01.');
		expect(said(card)).toBe('Enter at least $0.01. Total is $26.06.');
	});

	it('takes a refused pencil pick back to nothing on a second press of the pencil', async () => {
		const card = await atReview({ config: SPONSORED });
		press(tile(card, 2));
		type(box(card), '0');
		leave(box(card));
		await settle();

		tile(card, 2).click();
		await settle();

		expect(tiles(card).map((input) => input.checked)).toEqual([false, false, false]);
		expect(card.find('.contribution-entry').hidden).toBe(true);
		expect(card.find('#contribution-problem').hidden).toBe(true);
		expect(shows(card, '#contribution-note')).toBe(
			'Better Giving 501(c)(3) is a nonprofit and charges no platform fees. A small optional contribution, separate from any payment processing fee, helps keep this free for every nonprofit.'
		);
		expect(said(card)).toBe('Contribution removed. Total is $26.06.');
	});

	// the refusal already stands on screen and was said once; leaving the box again with nothing
	// typed, or the window losing focus, is no news.
	it('says a standing refusal again on leaving the box only where the donor typed since', async () => {
		const card = await atReview({ config: SPONSORED });
		press(tile(card, 2));
		type(box(card), '0');
		leave(box(card));
		await settle();
		expect(said(card)).toBe('Enter at least $0.01. Total is $26.06.');

		card.find('.row.fee [part~="checkbox"]').click();
		await settle();
		expect(said(card)).toBe('Total is $25.00.');

		leave(box(card));
		await settle();
		expect(said(card)).toBe('Total is $25.00.');
		expect(shows(card, '#contribution-problem')).toBe('Enter at least $0.01.');

		type(box(card), '0');
		leave(box(card));
		await settle();
		expect(said(card)).toBe('Enter at least $0.01. Total is $25.00.');
	});

	// Donate said the refusal, so what was typed before the press has been answered.
	it('says a refusal Donate said once, not again on leaving the box with nothing typed since', async () => {
		const card = await atReview({ config: SPONSORED });
		press(tile(card, 2));
		type(box(card), '0');
		card.find('[part~="submit"]').click();
		await settle();
		expect(said(card)).toBe('Enter at least $0.01. Total is $26.06.');

		card.find('.row.fee [part~="checkbox"]').click();
		await settle();
		expect(said(card)).toBe('Total is $25.00.');

		leave(box(card));
		await settle();
		expect(said(card)).toBe('Total is $25.00.');
		expect(shows(card, '#contribution-problem')).toBe('Enter at least $0.01.');
	});

	/**
	 * a pointer press on `target` in a browser's order: the press goes down, the focused box loses
	 * the caret, and only then the click lands. happy-dom's `.click()` blurs nothing, so the spec
	 * dispatches the blur between them; `settle` runs at the gap a donor's held button opens.
	 */
	async function pointerPress(card: Mounted, target: HTMLElement): Promise<void> {
		target.dispatchEvent(new Event('pointerdown', { bubbles: true }));
		target.dispatchEvent(new Event('mousedown', { bubbles: true }));
		leave(box(card));
		await settle();
	}

	it('says a refusal once on a pointer press of Donate, which takes the caret off the box first', async () => {
		const card = await atReview({ config: SPONSORED });
		press(tile(card, 2));
		box(card).focus();
		type(box(card), '0');
		await settle();

		const submit = card.find('[part~="submit"]');
		await pointerPress(card, submit);
		expect(said(card)).toBe('');
		expect(box(card).getAttribute('aria-invalid')).toBeNull();

		submit.click();
		await settle();
		expect(said(card)).toBe('Enter at least $0.01. Total is $26.06.');
		expect(card.shadow.activeElement).toBe(box(card));
	});

	it.each([
		['a rate', 0, 'Contribution of $2.50 added. Total is $28.64.'],
		['the pencil again', 2, 'Contribution removed. Total is $26.06.']
	])(
		'says no refusal on leaving an empty box for a pointer press of %s, only what the press did',
		async (_, index, words) => {
			const card = await atReview({ config: SPONSORED });
			press(tile(card, 2));
			box(card).focus();
			await settle();

			await pointerPress(card, tile(card, index).closest('label') as HTMLElement);
			expect(said(card)).toBe('');
			expect(box(card).getAttribute('aria-invalid')).toBeNull();
			expect(card.find('#contribution-problem').hidden).toBe(true);

			tile(card, index).click();
			await settle();
			expect(said(card)).toBe(words);
		}
	);

	it('still refuses on leaving the box by keyboard after a press on Donate that never landed', async () => {
		const card = await atReview({ config: SPONSORED });
		press(tile(card, 2));
		// a pointer that went down on Donate and was dragged off it pressed nothing.
		card.find('[part~="submit"]').dispatchEvent(new Event('pointerdown', { bubbles: true }));
		box(card).focus();
		type(box(card), '0');

		leave(box(card));
		await settle();
		expect(said(card)).toBe('Enter at least $0.01. Total is $26.06.');
	});

	// a touch scroll that starts on a chip or on Donate: the finger goes down and the browser takes
	// the gesture as a scroll, so the press is cancelled, no click lands and the box keeps the caret.
	it.each([
		['a chip', (card: Mounted) => tile(card, 0).closest('label') as HTMLElement],
		['Donate', (card: Mounted) => card.find('[part~="submit"]')]
	])(
		'settles the box when it is next left after a press on %s was cancelled',
		async (_, target) => {
			const card = await atReview({ config: SPONSORED });
			press(tile(card, 2));
			box(card).focus();
			type(box(card), '0');
			await settle();

			const saidBefore = said(card);
			const pressed = target(card);
			pressed.dispatchEvent(new Event('pointerdown', { bubbles: true }));
			pressed.dispatchEvent(new Event('pointercancel', { bubbles: true }));
			await settle();
			expect(said(card)).toBe(saidBefore);
			expect(box(card).getAttribute('aria-invalid')).not.toBe('true');

			leave(box(card));
			await settle();
			expect(said(card)).toBe('Enter at least $0.01. Total is $26.06.');
			expect(box(card).getAttribute('aria-invalid')).toBe('true');
		}
	);

	it('presses a chip once for a held Enter, and cancels the repeat so the browser submits nothing', async () => {
		const card = await atReview({ config: SPONSORED });
		const enter = (repeat: boolean) =>
			new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });

		tile(card, 0).dispatchEvent(enter(false));
		// one repeat, not two: a pair of toggles lands back on the pick and would hide them.
		const repeat = enter(true);
		tile(card, 0).dispatchEvent(repeat);
		await settle();

		expect(tiles(card).map((input) => input.checked)).toEqual([true, false, false]);
		expect(said(card)).toBe('Contribution of $2.50 added. Total is $28.64.');
		expect(repeat.defaultPrevented).toBe(true);
	});

	it('covers the fee on the gift and the contribution in the one figure the element states for both', async () => {
		const card = await atReview({ config: SPONSORED });
		press(tile(card, 0));
		await settle();

		// $25.00 and $2.50 grossed up at 2.9% + 30¢.
		expect(card.text('.row.fee .figure')).toBe('+ $1.14');
		expect(shows(card, '.fee-note')).toBe('Acme Relief Fund receives the full $25.00.');
		expect(card.text('.row.total .figure')).toBe('$28.64');
	});

	it('draws no row on a rail the sponsor does not take', async () => {
		const config: FormConfig = { ...SPONSORED, paymentMethods: ['card', 'ira_qcd'] };
		const card = await atReview({ config });
		expect(card.find('.row.contribution').hidden).toBe(false);

		const ira = await atReview({
			config,
			method: 'ira_qcd',
			ports: {
				pledges: {
					id: () => 'pledge-1',
					save: async () => ({ paymentToken: 'pledge-1', feeMinor: 0, totalMinor: 2500 }),
					told: async () => {}
				}
			}
		});

		expect(ira.find('.row.contribution').hidden).toBe(true);
		expect(ira.text('.row.total .figure')).toBe('$25.00');
		expect(ira.text('[part~="submit"]')).toBe('Continue');
	});

	it.each([
		['no sponsor', { ...CONFIG, contribution: { options: [0.1], startsAt: 0.1 } }],
		['no contribution', { ...CONFIG, sponsor: SPONSOR }]
	] as const)('draws no row on a form with %s', async (_, config) => {
		const card = await atReview({ config });
		expect(card.all('.row.contribution')).toHaveLength(0);
		expect(card.text('.row.total .figure')).toBe('$26.06');
	});

	it('draws no row beside a repeating gift', async () => {
		const card = await mount({ config: SPONSORED });
		press(card.all('[part~="frequency-option"] input')[1] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		proceed(card);
		type(card.find('#email'), 'donor@example.org');
		type(card.find('#first-name'), 'Ada');
		type(card.find('#last-name'), 'Lovelace');
		proceed(card);
		await settle();

		expect(card.find('.row.contribution').hidden).toBe(true);
	});

	it('keeps the sponsor row past the press, in the quote’s own figures, with the group gone', async () => {
		// the server's total differs from the $28.64 shown, so the receipt is on the correction screen.
		const card = await atReview({
			config: SPONSORED,
			ports: {
				quote: async () => ({
					paymentToken: 'pi_1_secret_x',
					feeMinor: 150,
					totalMinor: 2900,
					contributionMinor: 250
				})
			}
		});
		press(tile(card, 0));
		card.find('[part~="submit"]').click();
		await settle();

		expect(card.find('.row.contribution').hidden).toBe(true);
		expect(shows(card, '.row.sponsor')).toBe('Donation for Better Giving$2.50');
		expect(card.text('[part~="summary"] > .row:first-child > .row-label')).toBe(
			'Donation for Acme Relief Fund'
		);
		expect(shows(card, '.row.fee .figure')).toBe('+ $1.50');
		expect(card.text('.row.total .figure')).toBe('$29.00');
	});

	// the ending screens draw no `Then … monthly until you cancel`, so the row itself says it repeats.
	it.each([
		[1, 'Monthly donation for Acme Relief Fund'],
		[2, 'Yearly donation for Acme Relief Fund']
	])('says how often a gift with a contribution repeats, on cadence %i', async (cadence, label) => {
		const card = await mount({
			config: SPONSORED,
			ports: {
				quote: async () => ({
					paymentToken: 'pi_1_secret_x',
					feeMinor: 150,
					totalMinor: 2900,
					contributionMinor: 250
				})
			}
		});
		press(card.all('[part~="frequency-option"] input')[cadence] as HTMLElement);
		press(card.all('[part~="amount-option"] input')[0] as HTMLElement);
		proceed(card);
		type(card.find('#email'), 'donor@example.org');
		type(card.find('#first-name'), 'Ada');
		type(card.find('#last-name'), 'Lovelace');
		proceed(card);
		card.find('[part~="submit"]').click();
		await settle();

		expect(card.text('[part~="summary"] > .row:first-child > .row-label')).toBe(label);
	});

	it('draws no sponsor row past the press where nothing was picked', async () => {
		const card = await atReview({
			config: SPONSORED,
			ports: {
				quote: async () => ({ paymentToken: 'pi_1_secret_x', feeMinor: 150, totalMinor: 2650 })
			}
		});
		card.find('[part~="submit"]').click();
		await settle();

		expect(card.find('.row.contribution').hidden).toBe(true);
		expect(card.find('.row.sponsor').hidden).toBe(true);
		expect(card.text('[part~="summary"] > .row:first-child > .row-label')).toBe('One-time gift');
	});

	it('shows the gift alone once a quote leaves the contribution out', async () => {
		const card = await atReview({ config: SPONSORED });
		press(tile(card, 0));
		card.find('[part~="submit"]').click();
		await settle();

		expect(card.find('.row.contribution').hidden).toBe(true);
		expect(card.text('.row.total .figure')).toBe('$26.06');
	});

	// the flow takes no contribution event while a press is held for the challenge, so the row the
	// donor decided on stays drawn as they left it and takes no input until the press is answered.
	it('keeps the pick drawn and inert while the donor solves the challenge', async () => {
		const card = await atReview({ config: SPONSORED, mints: false });
		press(tile(card, 0));
		await settle();
		card.interactive(true);
		card.find('[part~="submit"]').click();
		await settle();

		expect(card.find('.row.contribution').hidden).toBe(false);
		expect(tile(card, 0).checked).toBe(true);
		expect(card.find('.row.contribution').inert).toBe(true);
		const before = said(card);

		press(tile(card, 2));
		await settle();
		press(tile(card, 1));
		await settle();

		// an applied press would end on tile 1, so only an ignored one leaves the starting pick.
		expect(tiles(card).map((input) => input.checked)).toEqual([true, false, false]);
		expect(said(card)).toBe(before);
		expect(card.text('.row.total .figure')).toBe('$28.64');

		// the puzzle put away is not the hold ending: the press still waits on its token, so the row
		// stays inert and still takes nothing, rather than looking live and dropping presses.
		card.interactive(false);
		await settle();
		expect(card.find('.row.contribution').inert).toBe(true);
		press(tile(card, 2));
		await settle();
		expect(tiles(card).map((input) => input.checked)).toEqual([true, false, false]);
		expect(card.text('.row.total .figure')).toBe('$28.64');
	});

	it('keeps an unpicked row on the card while the donor solves the challenge', async () => {
		const card = await atReview({ config: SPONSORED, mints: false });
		card.interactive(true);
		card.find('[part~="submit"]').click();
		await settle();

		expect(card.find('.row.contribution').hidden).toBe(false);
		expect(tiles(card).map((input) => input.checked)).toEqual([false, false, false]);
	});

	it('draws no chip for a rate whose amount rounds to nothing', async () => {
		// 2% of $25.00 is 50¢; a hundredth of a percent is a quarter of a cent, which is no amount.
		const card = await atReview({
			config: { ...SPONSORED, contribution: { options: [0.0001, 0.02, 0.1] } }
		});
		expect(card.all('.row.contribution [part~="amount-option"]').map((o) => o.textContent)).toEqual(
			['2%', '10%', '']
		);
	});

	it('says the sponsor charges no platform fees, then asks, before a pick', async () => {
		const card = await atReview({ config: SPONSORED });
		expect(shows(card, '#contribution-note')).toBe(
			'Better Giving 501(c)(3) is a nonprofit and charges no platform fees. A small optional contribution, separate from any payment processing fee, helps keep this free for every nonprofit.'
		);
		expect(card.all('#contribution-note a')).toEqual([]);
	});

	it('sets the sponsor’s name and 501(c)(3) in bold, as words and not a link, before and after a pick', async () => {
		const card = await atReview({ config: SPONSORED });
		const bold = () =>
			card.all('#contribution-note .contribution-sponsor').map((n) => n.textContent);
		expect(bold()).toEqual(['Better Giving 501(c)(3)']);

		press(tile(card, 2));
		await settle();

		expect(shows(card, '#contribution-note')).toBe(
			'Your contribution to Better Giving 501(c)(3) is separate from payment processing fees and goes directly to keeping this platform free for nonprofits. Thank you.'
		);
		expect(bold()).toEqual(['Better Giving 501(c)(3)']);
		expect(card.all('#contribution-note a')).toEqual([]);
		expect(contributionSheet).toMatch(
			/\.contribution-sponsor\s*\{[^}]*font-weight:\s*var\(--_w-bold\)/
		);
	});

	it('sets the nonprofit’s name alone at medium weight on the gift’s row, and the sponsor’s row in the label’s own', async () => {
		const card = await atReview({ config: SPONSORED });
		press(tile(card, 0));
		await settle();

		const gift = card.find('[part~="summary"] > .row:first-child > .row-label');
		expect(gift.textContent).toBe('Donation for Acme Relief Fund');
		expect([...gift.querySelectorAll('.recipient')].map((n) => n.textContent)).toEqual([
			'Acme Relief Fund'
		]);
		expect(card.all('.row.sponsor .recipient')).toEqual([]);
		expect(contributionSheet).toMatch(
			/\.row-label > \.recipient\s*\{[^}]*font-weight:\s*var\(--_w-medium\)/
		);

		press(tile(card, 0));
		await settle();
		expect(card.all('[part~="summary"] .recipient')).toEqual([]);
	});

	// the chips are drawn short and pressed tall: 24px at the default root with a 44px target that
	// reaches half the 4px gap toward each neighbour, so two targets meet and neither overlaps.
	it('draws the chips short, with a target the floor tall reaching half the gap each side', () => {
		const sheet = contributionSheet;
		const chip = /\.contribution-chips > \[part~='amount-option'\]\s*\{([^}]*)\}/.exec(sheet)?.[1];
		const target = /\.contribution-chips > \[part~='amount-option'\]::before\s*\{([^}]*)\}/.exec(
			sheet
		)?.[1];
		const gap = /\.contribution-chips\s*\{([^}]*)\}/.exec(sheet)?.[1];
		expect(chip).toContain('block-size: calc(var(--_root-size) * 1.5)');
		expect(chip).toContain('padding: 0 calc(var(--_root-size) * 0.375)');
		expect(chip).toContain('font-size: var(--_t-sm)');
		expect(chip).not.toContain('min-inline-size');
		expect(gap).toContain('gap: calc(var(--_root-size) * 0.25)');
		expect(target).toContain('inset-inline: calc(var(--_root-size) * -0.125)');
		expect(target).toContain('block-size: var(--_row-min)');
	});

	// forced colours drop the picked chip's tint and ink and draw its transparent border, so it looks
	// like an unpicked one, and the base rule's transparent outline lies on the chip's own border.
	// read from source: ./styles/parts.browser.spec.ts has no room for a sponsored review step.
	it('draws the picked chip apart in forced colours with system colours alone', () => {
		const forced = [
			...contributionSheet.matchAll(/@media \(forced-colors: active\)\s*\{([\s\S]*?\}\s*)\}/g)
		].map((block) => block[1] ?? '');
		const picked = forced
			.map(
				(block) =>
					/\.contribution-chips > \[part~='amount-option'\]\[part~='selected'\]\s*\{([^}]*)\}/.exec(
						block
					)?.[1]
			)
			.find((rule) => rule !== undefined);
		expect(picked).toBeDefined();
		const declarations = Object.fromEntries(
			(picked ?? '')
				.split(';')
				.map((line) => line.split(':').map((part) => part.trim()))
				.filter((pair): pair is [string, string] => pair[0] !== '' && pair[1] !== undefined)
		);
		expect(declarations).toEqual({
			color: 'Highlight',
			'border-color': 'Highlight',
			'outline-color': 'Highlight',
			'outline-offset': '0'
		});

		// the focus ring's shadow is dropped there too and its outline is the same `Highlight` hairline,
		// so the caret on the picked chip is drawn as the ring is elsewhere: a band, then the outline.
		const focused = forced
			.map(
				(block) =>
					/\.contribution-chips > \[part~='amount-option'\]\[part~='selected'\]:has\(:focus-visible\)\s*\{([^}]*)\}/.exec(
						block
					)?.[1]
			)
			.find((rule) => rule !== undefined);
		expect(focused?.replace(/\s+/g, ' ').trim()).toBe('outline-offset: var(--_border);');
	});
});

// forced colours replace the chosen tile's face with the canvas and drop its lift, which is every way
// it is drawn chosen, so a chosen tile under the caret would ring exactly as an unchosen one does.
// read from source, as the picked contribution chip's forced-colors rule is above. focus touches
// neither the fill nor the ink, so the one rule serves the chosen tile resting and under the caret.
describe('the chosen amount tile in forced colours', () => {
	const sheet = partStyles.replace(/\/\*[\s\S]*?\*\//g, '');
	const forced = [...sheet.matchAll(/@media \(forced-colors: active\)\s*\{([\s\S]*?\}\s*)\}/g)].map(
		(block) => block[1] ?? ''
	);
	/** the declarations of the forced-colors rule whose selector list is exactly `selectors`. */
	function forcedRule(selectors: readonly string[]): Record<string, string> | undefined {
		for (const block of forced) {
			for (const [, head = '', body = ''] of block.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
				const list = head.split(',').map((selector) => selector.replace(/\s+/g, ' ').trim());
				if (list.join('|') !== selectors.join('|')) continue;
				return Object.fromEntries(
					body
						.split(';')
						.map((line) => line.split(':').map((part) => part.trim()))
						.filter((pair): pair is [string, string] => pair[0] !== '' && pair[1] !== undefined)
				);
			}
		}
		return undefined;
	}

	it('fills the chosen tile in the mode’s own picked colours, resting and under the caret', () => {
		expect(forcedRule([".tiles > [part~='amount-option'][part~='selected']"])).toEqual({
			background: 'Highlight',
			color: 'HighlightText'
		});
		expect(
			forcedRule([".tiles > [part~='amount-option'][part~='selected'] .amount-label"])
		).toEqual({ color: 'HighlightText' });
	});
});

describe('the review step, per way to pay', () => {
	const SPONSORED: FormConfig = {
		...EVERY_RAIL,
		sponsor: { legalName: 'Better Giving, Inc.', ein: '12-3456789' },
		contribution: { options: [0.1, 0.15, 0.2], startsAt: 0.1 }
	};
	const PLEDGE_PORTS: Partial<CheckoutPorts> = {
		pledges: {
			id: () => 'pledge-1',
			save: async () => ({ paymentToken: 'pledge-1', feeMinor: 0, totalMinor: 2500 }),
			told: async () => {}
		}
	};
	const methodRows = (card: Mounted) => card.all('.step-give .ds-list-row-static');
	const submit = (card: Mounted) => card.find('[part~="submit"]');
	const box = (card: Mounted) => card.find('.step-give .group:has(> [part~="payment"])');
	const NO_FEES = 'charges no platform fees';

	it('draws card with its fields, the total and Donate, and no method row', async () => {
		const card = await atReview();

		expect(methodRows(card)).toEqual([]);
		expect(box(card).hidden).toBe(false);
		expect(shows(card, '.step-give .row.total')).toBe('Total$26.06');
		expect(submit(card).hidden).toBe(false);
		expect(submit(card).textContent).toBe('Donate');
	});

	// the receipt is carried onto the refusal screen and back (`receiptSlot` in ./views.ts), and it
	// comes back to the same place: directly over the payment box, as the step first drew it.
	it('puts the receipt back over the payment box on retry without a method row', async () => {
		const card = await atReview({
			config: EVERY_RAIL,
			method: 'ach',
			ports: {
				confirm: async () => ({ kind: 'declined' as const, message: 'Your bank declined.' })
			}
		});
		submit(card).click();
		await settle();
		// the bank's authorization screen, then its refusal.
		expect(shows(card, '.takeover > [part~="action"]')).toBe('Give $26.06');
		card.find('.takeover > [part~="action"]').click();
		await settle();
		expect(shows(card, '.takeover > [part~="action"]')).toBe('Try again');

		card.find('.takeover > [part~="action"]').click();
		await settle();

		expect(card.find('.step-give').hidden).toBe(false);
		expect(methodRows(card)).toEqual([]);
		expect(box(card).previousElementSibling).toBe(card.find('.step-give [part~="summary"]'));
		expect(box(card).hidden).toBe(false);
	});

	it('shows the bank fields without a payment method row', async () => {
		const card = await atReview({ config: EVERY_RAIL, method: 'ach' });

		expect(methodRows(card)).toEqual([]);
		expect(box(card).hidden).toBe(false);
		// the bank's flow starts from Donate.
		expect(submit(card).textContent).toBe('Donate');
		expect(shows(card, '.step-give .row.total')).toBe('Total$25.21');
	});

	it('lets a donor switch payment method through step 1', async () => {
		const card = await atReview({ config: EVERY_RAIL, method: 'ach' });

		dot(card, 1).click();
		await settle();

		expect(card.find('.step').hidden).toBe(false);
		expect(card.find('.step-give').hidden).toBe(true);
		expect(card.find('.step:not([hidden]) [part~="action"]').textContent).toBe(
			'Continue with bank account'
		);

		await pickRail(card, 'card');
		expect(card.find('.step:not([hidden]) [part~="action"]').textContent).toBe(
			'Continue with card'
		);
		dot(card, 3).click();
		await settle();
		expect(card.find('.step-give').hidden).toBe(false);
		expect(submit(card).textContent).toBe('Donate');
		expect(card.text('.step-give .row.total .figure')).toBe('$26.06');
		expect(card.text('[role="status"]')).not.toContain('isn’t available');
	});

	it('draws no Donate and no method row beside a donor-advised fund’s own button', async () => {
		const card = await atReview({ config: EVERY_RAIL, method: 'daf' });

		expect(methodRows(card)).toEqual([]);
		expect(submit(card).hidden).toBe(true);
		expect(box(card).hidden).toBe(false);
	});

	it('draws no method row on IRA (QCD) and keeps the custodian panel and Continue', async () => {
		const card = await atReview({ config: EVERY_RAIL, method: 'ira_qcd', ports: PLEDGE_PORTS });

		expect(methodRows(card)).toEqual([]);
		expect(box(card).hidden).toBe(false);
		expect(submit(card).hidden).toBe(false);
		expect(submit(card).textContent).toBe('Continue');
		// its total is hidden, so there is none to describe the press by.
		expect(submit(card).hasAttribute('aria-describedby')).toBe(false);
	});

	it('draws no Donate and no method row beside a wallet’s own button, and makes that button’s press its own', async () => {
		const asked: QuoteRequest[] = [];
		const card = await atReview({
			config: EVERY_RAIL,
			wallets: ['apple_pay'],
			method: 'apple_pay',
			ports: {
				quote: async (request) => {
					asked.push(request);
					return new Promise<never>(() => {});
				}
			}
		});

		expect(methodRows(card)).toEqual([]);
		expect(submit(card).hidden).toBe(true);
		expect(box(card).hidden).toBe(false);

		expect(card.pressWallet()).toBe(true);
		await settle();

		expect(asked.map((request) => request.method)).toEqual(['apple_pay']);
		expect(submit(card).hidden).toBe(true);
	});

	// the server moved the total the wallet's sheet stated, so the sheet was refused
	// (./embed/wallet-button.ts) and the corrected total is redrawn on the correction screen — with
	// the wallet's own button where Give stands, since that button is the one press that opens its
	// sheet. its press there confirms the quote already in hand.
	it('redraws a corrected wallet total with the wallet’s own button in place of Give', async () => {
		const card = await atReview({
			config: EVERY_RAIL,
			wallets: ['apple_pay'],
			method: 'apple_pay',
			ports: {
				quote: async () => ({ paymentToken: 'pi_2_secret_x', feeMinor: 150, totalMinor: 2650 })
			}
		});

		card.pressWallet();
		await settle();

		const takeover = card.find('.takeover');
		expect(takeover.hidden).toBe(false);
		expect(card.text('.receipt-slot .row.total .figure')).toBe('$26.50');
		expect(card.find('[part~="payment"]').parentElement).toBe(takeover);
		expect(primary(card).hidden).toBe(true);

		expect(card.pressWallet()).toBe(true);
	});

	it('puts the wallet’s own button back on the review step when a mark walks back to it', async () => {
		const card = await atReview({
			config: EVERY_RAIL,
			wallets: ['apple_pay'],
			method: 'apple_pay',
			ports: {
				quote: async () => ({ paymentToken: 'pi_2_secret_x', feeMinor: 150, totalMinor: 2650 })
			}
		});
		card.pressWallet();
		await settle();
		expect(card.find('.takeover').contains(card.find('[part~="payment"]'))).toBe(true);

		dot(card, 1).click();
		dot(card, 3).click();
		await settle();

		expect(card.find('.step-give').hidden).toBe(false);
		expect(card.find('.step-give').contains(card.find('[part~="payment"]'))).toBe(true);
	});

	// a wallet's sheet covers the page, so a challenge asking for the donor is drawn beside the
	// wallet's button and solved before the press opens the sheet, never behind it.
	it('opens no wallet sheet while the challenge is asking for the donor', async () => {
		const asked: QuoteRequest[] = [];
		const drawn: HTMLElement[] = [];
		const card = await atReview({
			config: EVERY_RAIL,
			wallets: ['apple_pay'],
			method: 'apple_pay',
			mints: false,
			redraws: (node) => void drawn.push(node),
			ports: {
				quote: async (request) => {
					asked.push(request);
					return new Promise<never>(() => {});
				}
			}
		});
		card.interactive(true);
		await settle();

		expect(card.pressWallet()).toBe(false);
		await settle();
		expect(asked).toEqual([]);
		expect(card.text('[role="status"]')).toBe(WALLET_WAITS_ON_CHALLENGE);
		expect(drawn.at(-1)?.closest('[hidden]')).toBeNull();
		expect(card.find('.step-give').contains(drawn.at(-1) ?? null)).toBe(true);

		card.token('tk_solved');
		card.interactive(false);
		await settle();

		expect(card.pressWallet()).toBe(true);
		await settle();
		expect(asked.map((request) => request.method)).toEqual(['apple_pay']);
	});

	it('takes no wallet press off the review step', async () => {
		const card = await atDetailsStep({
			config: EVERY_RAIL,
			wallets: ['apple_pay'],
			method: 'apple_pay'
		});

		expect(card.pressWallet()).toBe(false);
	});

	it('draws nothing in the box and no method row for PayPal or Venmo, and Donate alone under the total', async () => {
		const paypal = await atReview({ config: EVERY_RAIL, method: 'paypal' });

		expect(methodRows(paypal)).toEqual([]);
		expect(box(paypal).hidden).toBe(true);
		expect(submit(paypal).hidden).toBe(false);
		expect(submit(paypal).textContent).toBe('Donate');
		expect(shows(paypal, '.step-give .row.total')).toBe('Total$26.42');

		const venmo = await atReview({ config: EVERY_RAIL, method: 'venmo' });

		expect(methodRows(venmo)).toEqual([]);
		expect(box(venmo).hidden).toBe(true);
		expect(submit(venmo).hidden).toBe(false);
		expect(submit(venmo).textContent).toBe('Donate');
		expect(shows(venmo, '.step-give .row.total')).toBe('Total$26.42');
	});

	it('keeps Donate and the hidden payment box steady while quoting on PayPal', async () => {
		const card = await atReview({
			config: EVERY_RAIL,
			method: 'paypal',
			ports: { quote: () => new Promise<never>(() => {}) }
		});

		submit(card).click();
		await settle();

		expect(submit(card).getAttribute('aria-busy')).toBe('true');
		expect(submit(card).textContent).toBe('Donate');
		expect(shows(card, '.step-give .row.total')).toBe('Total$26.42');
		expect(box(card).hidden).toBe(true);
	});

	it('tells the payment surface the rail, the currency and the lines the receipt states', async () => {
		const readings: (PaymentReading | null)[] = [];
		await atReview({
			config: EVERY_RAIL,
			method: 'ach',
			shown: (reading) => readings.push(reading)
		});

		expect(readings.at(-1)).toEqual({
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

	// the platform's line saying it charges no fees stands with the contribution ask alone.
	it('says the platform charges no fees only beside the contribution it asks for', async () => {
		const asked = await atReview({ config: SPONSORED });
		expect(asked.text('.step-give')).toContain(NO_FEES);

		const unsponsored = await atReview({ config: EVERY_RAIL });
		expect(unsponsored.text('.card-body')).not.toContain(NO_FEES);
	});
});

describe('a gift in a currency with decimals, bounds and limits of its own', () => {
	opensTheUnitPanel();

	const RULES = CONFIG.currencies[0].feeRules;
	const RULE = { percent: 0.03, fixedMinor: 0 };
	const YEN: FormCurrency = {
		code: 'JPY',
		decimals: 0,
		suggestedAmountsMinor: [4_100, 8_100],
		feeRules: { ...RULES, card: RULE, paypal: RULE },
		minAmountMinor: 810,
		maxAmountMinor: 8_100_000,
		methods: { card: {}, paypal: { maxTotalMinor: 1_000_000, maxRecurringTotalMinor: 99_999 } }
	};
	// counted in hundredths by the payment service, and written with none by every locale.
	const RUPIAH: FormCurrency = {
		code: 'IDR',
		decimals: 2,
		suggestedAmountsMinor: [42_000_000, 830_000_000],
		feeRules: { ...RULES, card: RULE },
		minAmountMinor: 8_300_000,
		maxAmountMinor: 83_000_000_000,
		methods: { card: {} }
	};
	const FORM: FormConfig = {
		...CONFIG,
		currencies: [
			{ code: 'USD', suggestedAmountsMinor: [2500, 10_000], feeRules: RULES },
			RUPIAH,
			YEN
		],
		openingCurrency: 'JPY',
		amountLabels: { '2500': 'A week of meals' },
		paymentMethods: ['card', 'ach', 'paypal']
	};
	const inYen = (config: Partial<FormConfig> = {}, ports: Partial<CheckoutPorts> = {}) =>
		mount({ config: { ...FORM, ...config }, ports });
	const tiles = (card: Mounted) =>
		card.all('[part~="amount-option"]').map((tile) => tile.textContent);
	const amountBox = (card: Mounted) => card.find('#amount-entry') as HTMLInputElement;
	const problem = (card: Mounted, id: string) =>
		card.find(id).hidden
			? null
			: [...card.find(id).children]
					.filter((line) => !(line as HTMLElement).hidden)
					.map((line) => line.textContent);
	const said = (card: Mounted) => card.text('[role="status"]');
	const pickMethod = async (card: Mounted, method: string) => {
		card.find(`.ds-option-row[data-method="${method}"]`).click();
		await settle();
	};
	const typeOther = async (card: Mounted, text: string) => {
		press(card.find('[part~="amount-option"].other input'));
		type(amountBox(card), text);
		await settle();
	};
	const onward = async (card: Mounted) => {
		card.find('.step:not([hidden]) [part~="action"]').click();
		await settle();
	};

	it('opens on the currency named, its amounts on the tiles and its code on the pill', async () => {
		const card = await inYen();

		expect(card.text('.unit-code')).toBe('JPY');
		expect(tiles(card)).toEqual(['¥4,100', '¥8,100', 'Other']);
		expect(card.text('.adorn-lead')).toBe('¥');
		expect(card.text('.adorn-trail')).toBe('JPY');
	});

	it('lists the opening currency, US dollars, then the rest by code', async () => {
		const card = await inYen({
			currencies: [...FORM.currencies, { ...YEN, code: 'AUD' }]
		});
		pill(card).click();
		await settle();

		expect(
			[...unitPanel(card).querySelectorAll('[role="option"]')].map((row) =>
				row.getAttribute('data-value')
			)
		).toEqual(['currency:JPY', 'currency:USD', 'currency:AUD', 'currency:IDR']);
	});

	it('writes a currency with no sign as numbers, and its code once beside the total', async () => {
		const card = await inYen();
		await give(card, 'currency:IDR');
		expect(tiles(card)).toEqual(['420,000', '8,300,000', 'Other']);

		press(card.all('[part~="amount-option"] input')[1] as HTMLElement);
		await throughDetails(card);

		expect(card.text('.row .figure')).toBe('8,300,000');
		expect(card.text('.row.fee .figure')).toBe('+ 256,701.04');
		expect(card.text('.row.total .figure')).toBe('IDR\u00a08,556,701.04');
	});

	it('writes the code on each suggested amount of a form whose one currency has no sign', async () => {
		const card = await inYen({ currencies: [RUPIAH], openingCurrency: 'IDR' });

		expect(tiles(card)).toEqual(['IDR\u00a0420,000', 'IDR\u00a08,300,000', 'Other']);
	});

	it('groups the digits as they are typed', async () => {
		const card = await inYen();
		await typeOther(card, '120000');

		expect(amountBox(card).value).toBe('120,000');
	});

	it('gives the amount a composing keyboard leaves in the box', async () => {
		const card = await inYen();
		await typeOther(card, '1234');
		const box = amountBox(card);
		box.dispatchEvent(new Event('compositionstart'));
		box.value = '1,2345';
		box.setSelectionRange(6, 6);
		box.dispatchEvent(new InputEvent('input', { isComposing: true, bubbles: true }));
		expect(box.value).toBe('1,2345');

		box.dispatchEvent(new Event('compositionend'));
		expect(box.value).toBe('12,345');
		await throughDetails(card);
		expect(card.text('.row .figure')).toBe('¥12,345');
	});

	it.each([
		['deleteContentForward', 2],
		['deleteContentBackward', 1]
	])('puts a separator taken out by %s back, the caret at %i', async (inputType, caret) => {
		const card = await inYen();
		await typeOther(card, '5123');
		const box = amountBox(card);
		box.dispatchEvent(new InputEvent('beforeinput', { inputType }));
		box.value = '5123';
		box.setSelectionRange(1, 1);
		box.dispatchEvent(new InputEvent('input', { inputType, bubbles: true }));

		expect([box.value, box.selectionStart]).toEqual(['5,123', caret]);
	});

	it('states the bounds of the currency given in', async () => {
		const card = await inYen();
		await typeOther(card, '500');
		await onward(card);

		expect(problem(card, '#amount-problem')).toEqual([
			'Enter an amount between ¥810 and ¥8,100,000'
		]);
	});

	it('states a standing refusal in the currency changed to', async () => {
		const card = await inYen();
		await typeOther(card, '99999999');
		await onward(card);
		await give(card, 'currency:USD');

		expect(problem(card, '#amount-problem')).toEqual(['Enter an amount between $5 and $50,000']);
	});

	it('says a method’s limit under the amount, and lets it go once another takes it', async () => {
		const card = await inYen();
		press(card.all('[part~="frequency-option"] input')[1] as HTMLElement);
		await pickMethod(card, 'paypal');
		await typeOther(card, '120000');
		expect(problem(card, '#amount-problem')).toBeNull();
		await onward(card);

		expect(problem(card, '#amount-problem')).toEqual([
			'PayPal takes up to ¥99,999 a month',
			'To give more, choose another payment method'
		]);
		expect(said(card)).toBe(
			'PayPal takes up to ¥99,999 a month. To give more, choose another payment method'
		);
		expect(amountBox(card).getAttribute('aria-invalid')).toBe('true');
		expect(amountBox(card).getAttribute('aria-describedby')).toBe('amount-problem');

		await pickMethod(card, 'card');
		expect(problem(card, '#amount-problem')).toBeNull();
	});

	it('takes no payment while the total is past the method’s limit', async () => {
		const card = await inYen();
		await pickMethod(card, 'paypal');
		await typeOther(card, '990000');
		await throughDetails(card);

		const LIMIT = [
			'PayPal takes up to ¥1,000,000',
			'Turn off the processing fee, or choose another payment method'
		];
		expect(problem(card, '#total-problem')).toEqual(LIMIT);
		expect(said(card)).toBe(LIMIT.join('. '));
		expect(card.find('[part~="submit"]').hidden).toBe(true);
		expect(card.find('[part~="submit"]').getAttribute('type')).toBe('button');
		expect(card.find('[part~="payment"]').closest('[hidden]')).not.toBeNull();

		press(card.find('.row.fee [part~="checkbox"]'));
		await settle();
		expect(problem(card, '#total-problem')).toBeNull();
		expect(card.text('.row.total .figure')).toBe('¥990,000');
		expect(card.find('[part~="submit"]').hidden).toBe(false);
	});

	it('captions a tile from the words written for its own currency', async () => {
		const card = await inYen();
		expect(card.all('.amount-label')).toEqual([]);
		await give(card, 'currency:USD');
		expect(card.all('.amount-label').map((label) => label.textContent)).toEqual([
			'A week of meals'
		]);
	});
});

describe('donor postal address on the details step', () => {
	const ASKING: FormConfig = { ...CONFIG, askDonorAddress: true };

	function pressKey(node: HTMLElement, key: string): void {
		node.dispatchEvent(
			new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true })
		);
	}

	async function fillContact(card: Mounted): Promise<void> {
		type(card.find('#email'), 'donor@example.org');
		type(card.find('#first-name'), 'Ada');
		type(card.find('#last-name'), 'Lovelace');
		await settle();
	}

	it('renders nothing for address when askDonorAddress is off', async () => {
		const card = await atDetailsStep();
		expect(card.all('.step-details legend').map((node) => node.textContent)).toEqual(['Your name']);
		expect(card.all('#country')).toEqual([]);
	});

	it('renders Your address under Your name and above consent with the org hint', async () => {
		const card = await atDetailsStep({ config: ASKING });
		const step = card.find('.step-details');
		const fieldsets = card.all('.step-details fieldset');
		expect(fieldsets.map((node) => node.querySelector('legend')?.textContent)).toEqual([
			'Your name',
			'Your address'
		]);
		const addressSet = fieldsets[1] as HTMLElement;
		const hint = addressSet.querySelector('.address-hint') as HTMLElement;
		expect(hint.id).toBe('address-hint');
		expect(addressSet.getAttribute('aria-describedby')).toBe('address-hint');
		expect(hint.textContent).toBe('So Acme Relief Fund can write to you.');
		expect(addressSet.nextElementSibling?.querySelector('input[type="checkbox"]')).not.toBeNull();
		expect(addressSet.nextElementSibling?.textContent).toBe('Allow Acme Relief Fund to contact me');
		expect(
			Array.from(
				step.querySelectorAll('fieldset:nth-of-type(2) input, fieldset:nth-of-type(2) select')
			).map((el) => el.id)
		).toEqual(['country', 'street', 'city', 'state', 'postal-code']);
	});

	it('switches state between US select and optional text input, clears state on country change, and switches ZIP/Postal label', async () => {
		const card = await atDetailsStep({ config: ASKING });
		const country = card.find('#country') as HTMLInputElement;
		expect(card.find('#state').tagName).toBe('INPUT');
		expect(card.text('label[for="postal-code"]')).toBe('Postal code');
		expect(card.find('label[for="state"]').getAttribute('data-required')).toBe('false');

		type(country, 'United States');
		await settle();
		const stateSelect = card.find('#state') as HTMLSelectElement;
		expect(stateSelect.tagName).toBe('SELECT');
		expect(stateSelect.options.length).toBe(52);
		expect(card.text('label[for="postal-code"]')).toBe('ZIP code');
		expect(card.find('label[for="state"]').hasAttribute('data-required')).toBe(false);

		stateSelect.value = 'TX';
		stateSelect.dispatchEvent(new Event('change', { bubbles: true }));
		await settle();
		expect((card.find('#state') as HTMLSelectElement).value).toBe('TX');

		type(country, 'Canada');
		await settle();
		const stateInput = card.find('#state') as HTMLInputElement;
		expect(stateInput.tagName).toBe('INPUT');
		expect(stateInput.value).toBe('');
		expect(card.text('label[for="postal-code"]')).toBe('Postal code');
		expect(card.find('label[for="state"]').getAttribute('data-required')).toBe('false');
	});

	it('filters countries live, selects via click and keyboard, closes on Escape and outside press, and keeps caret mid-string', async () => {
		const card = await atDetailsStep({ config: ASKING });
		const country = card.find('#country') as HTMLInputElement;

		country.focus();
		country.click();
		await settle();
		expect(country.getAttribute('aria-expanded')).toBe('true');

		type(country, 'can');
		await settle();
		const options = card.all('#country-list [role="option"]');
		expect(options.some((node) => node.textContent === 'Canada')).toBe(true);
		expect(options.every((node) => (node.textContent ?? '').toLowerCase().includes('can'))).toBe(
			true
		);

		country.setSelectionRange(1, 1);
		type(country, 'caan');
		country.setSelectionRange(2, 2);
		await settle();
		expect(country.selectionStart).toBe(2);
		expect(country.selectionEnd).toBe(2);

		type(country, 'can');
		await settle();
		const canada = card
			.all('#country-list [role="option"]')
			.find((node) => node.textContent === 'Canada');
		expect(canada).toBeDefined();
		canada?.click();
		await settle();
		expect(country.value).toBe('Canada');
		expect(country.getAttribute('aria-expanded')).toBe('false');

		country.click();
		await settle();
		expect(country.getAttribute('aria-expanded')).toBe('true');
		pressKey(country, 'Escape');
		await settle();
		expect(country.getAttribute('aria-expanded')).toBe('false');

		country.click();
		await settle();
		expect(country.getAttribute('aria-expanded')).toBe('true');
		document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
		await settle();
		expect(country.getAttribute('aria-expanded')).toBe('false');

		country.focus();
		type(country, 'united');
		await settle();
		const unitedOptions = card.all('#country-list [role="option"]');
		expect(unitedOptions.map((node) => node.textContent)).toEqual([
			'United Arab Emirates',
			'United Kingdom',
			'United States'
		]);
		expect(unitedOptions[0]?.hasAttribute('data-highlighted')).toBe(true);
		pressKey(country, 'ArrowDown');
		await settle();
		pressKey(country, 'Enter');
		await settle();
		expect(country.value).toBe('United Kingdom');
		expect(card.find('#state').tagName).toBe('INPUT');

		country.focus();
		type(country, 'zzz');
		await settle();
		const emptyList = card.find('#country-list');
		expect(emptyList.children.length).toBe(1);
		const emptyOption = emptyList.children[0] as HTMLElement;
		expect(emptyOption.getAttribute('role')).toBe('option');
		expect(emptyOption.getAttribute('aria-disabled')).toBe('true');
		expect(emptyOption.textContent).toBe('No matching countries');
		const countryStatus = card.find('#country-status');
		expect(countryStatus.getAttribute('role')).toBe('status');
		expect(countryStatus.getAttribute('aria-live')).toBe('polite');
		expect(countryStatus.textContent).toBe('No matching countries');

		type(country, 'can');
		await settle();
		expect(countryStatus.textContent).toBe('');

		type(country, 'zzz');
		await settle();
		expect(countryStatus.textContent).toBe('No matching countries');
		pressKey(country, 'Escape');
		await settle();
		expect(countryStatus.textContent).toBe('');
	});

	it('refuses missing US state, oversized non-US state, and switches ZIP vs postal error text', async () => {
		const card = await atDetailsStep({ config: ASKING });
		await fillContact(card);
		const country = card.find('#country') as HTMLInputElement;
		type(card.find('#street'), '123 Main St');
		type(card.find('#city'), 'Austin');
		await settle();

		type(country, 'United States');
		await settle();
		proceed(card);
		await settle();
		expect(card.shadow.activeElement).toBe(card.find('#state'));
		expect(card.find('#state').tagName).toBe('SELECT');
		expect(card.text('#state-problem')).toBe('Select a state');
		expect(card.find('#state').getAttribute('aria-invalid')).toBe('true');

		const stateSelect = card.find('#state') as HTMLSelectElement;
		stateSelect.value = 'TX';
		stateSelect.dispatchEvent(new Event('change', { bubbles: true }));
		await settle();
		proceed(card);
		await settle();
		expect(card.shadow.activeElement).toBe(card.find('#postal-code'));
		expect(card.text('#postal-code-problem')).toBe('Enter your ZIP code');

		type(country, 'Canada');
		await settle();
		type(card.find('#postal-code'), '');
		await settle();
		proceed(card);
		await settle();
		expect(card.shadow.activeElement).toBe(card.find('#postal-code'));
		expect(card.text('#postal-code-problem')).toBe('Enter your postal code');

		type(card.find('#postal-code'), 'M5H 2N2');
		type(card.find('#state'), 'A'.repeat(101));
		await settle();
		proceed(card);
		await settle();
		expect(card.shadow.activeElement).toBe(card.find('#state'));
		expect(card.text('#state-problem')).toBe('Use at most 100 characters for your state');
		expect(card.find('#state').getAttribute('aria-invalid')).toBe('true');
	});

	it('accepts exact case-insensitive country without clicking, refuses unknown text on blur or Continue, and focuses first invalid address field', async () => {
		const card = await atDetailsStep({ config: ASKING });
		await fillContact(card);
		const country = card.find('#country') as HTMLInputElement;

		type(country, 'Narnia');
		country.dispatchEvent(new Event('blur'));
		await settle();
		expect(card.find('#country-problem').hidden).toBe(false);
		expect(card.text('#country-problem')).toBe('Choose a country from the list');
		expect(country.getAttribute('aria-invalid')).toBe('true');

		proceed(card);
		await settle();
		expect(card.shadow.activeElement).toBe(country);
		expect(card.find('.step-details').hidden).toBe(false);

		type(country, 'united states');
		country.dispatchEvent(new Event('blur'));
		await settle();
		expect(country.value).toBe('United States');
		expect(card.find('#country-problem').hidden).toBe(true);

		proceed(card);
		await settle();
		expect(card.shadow.activeElement).toBe(card.find('#street'));
		expect(card.text('#street-problem')).toBe('Enter your street address');
	});

	it('keeps aria-invalid on country while opening, escaping, or dismissing the list until fixed', async () => {
		const card = await atDetailsStep({ config: ASKING });
		await fillContact(card);
		const country = card.find('#country') as HTMLInputElement;

		proceed(card);
		await settle();
		expect(country.getAttribute('aria-invalid')).toBe('true');

		country.click();
		await settle();
		expect(country.getAttribute('aria-expanded')).toBe('true');
		expect(country.getAttribute('aria-invalid')).toBe('true');

		pressKey(country, 'Escape');
		await settle();
		expect(country.getAttribute('aria-expanded')).toBe('false');
		expect(country.getAttribute('aria-invalid')).toBe('true');

		country.click();
		await settle();
		expect(country.getAttribute('aria-expanded')).toBe('true');
		document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
		await settle();
		expect(country.getAttribute('aria-expanded')).toBe('false');
		expect(country.getAttribute('aria-invalid')).toBe('true');

		type(country, 'Canada');
		country.dispatchEvent(new Event('blur'));
		await settle();
		expect(country.getAttribute('aria-invalid')).toBeNull();
	});

	it('sends donorAddress on card quote when completed on the details step', async () => {
		const quotes: QuoteRequest[] = [];
		const card = await atDetailsStep({
			config: ASKING,
			ports: {
				quote: async (request) => {
					quotes.push(request);
					return { paymentToken: 'pi_addr_1', feeMinor: 106, totalMinor: 2606 };
				}
			}
		});
		await fillContact(card);
		type(card.find('#country'), 'United States');
		await settle();
		type(card.find('#street'), '123 Main St');
		type(card.find('#city'), 'Austin');
		const stateSelect = card.find('#state') as HTMLSelectElement;
		stateSelect.value = 'TX';
		stateSelect.dispatchEvent(new Event('change', { bubbles: true }));
		type(card.find('#postal-code'), '78701');
		await settle();

		proceed(card);
		await settle();
		expect(card.find('.step-give').hidden).toBe(false);

		press(card.find('[part~="submit"]'));
		await settle();
		expect(quotes[0]?.donorAddress).toEqual({
			street: '123 Main St',
			city: 'Austin',
			state: 'TX',
			postalCode: '78701',
			country: 'United States'
		});
	});
});
