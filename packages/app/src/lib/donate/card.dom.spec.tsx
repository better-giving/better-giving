import type {
	EligibilityLike,
	PaypalNamespaceLike,
	PaypalSdkLike,
	PaypalSessionLike,
	SessionOptionsLike
} from '@better-giving/form/embed/paypal';
import type {
	PaymentChangeLike,
	PaymentElementLike,
	StripeLike
} from '@better-giving/form/embed/stripe';
import { CHARIOT_TAG } from '@better-giving/form/embed/chariot';
import type { ChallengeSeams } from '@better-giving/form/embed/challenge';
import type { TurnstileLike } from '@better-giving/form/embed/turnstile';
import {
	CARD_THEME,
	PART_NAMES,
	REGISTRY_CLASS,
	ROLE_TOKENS,
	STATE_TOKENS
} from '@better-giving/form/parts';
import {
	DEPOSIT_POLL_MS,
	ESTIMATE_DEBOUNCE_MS,
	MICRODEPOSIT_WINDOW_MS
} from '@better-giving/form/machine';
import { formatOffer } from '@better-giving/form/money';
import { TICKER_DEBOUNCE_MS } from '@better-giving/form/ticker-search';
import {
	APPLE_SRC,
	CHANGE_WHAT_YOU_GIVE,
	COIN_PRICE_FAILED,
	coinRefusalSentence,
	coinReview,
	CONTINUE_TO_PAYMENT,
	FLAG_SRC,
	NEXT_PAYMENT,
	ONE_TIME_ONLY,
	SHARES,
	UNIT_PANEL_NAME,
	unitPill
} from '@better-giving/form/unit';
import type { FeeRules, FormConfig, Pledge, Quote } from '@better-giving/form/v1';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createRef, type ReactElement, StrictMode, Suspense } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { DonateAnnouncerProps } from './announce';
import { DonateCard, type DonateCardProps } from './card';
import { Choice, type ChoiceProps } from './choice';
import * as copy from './copy';
import { createReactPropTypes } from './normalize';
import { blocks } from './page-colour.testing';
import { PaymentBox } from './payment';

// the card a donor uses, driven the way a donor drives it.
//
// money-shaped, so the coverage is the decisions rather than the markup: which amounts a press is
// refused for, which fields, what the fee decision does to the figure on the control that spends it,
// and what the card says out loud about each. every provider is reached through its own seam — one
// entry per processor plus the challenge's — so nothing here touches a network or a payment SDK.
//
// in the dom pool because what is asserted is the tree: which element carries a sentence, which
// control an `aria-describedby` names, where the caret landed. it is not the browser spec CLAUDE.md
// keeps for the form package — nothing here reads a computed style, and this page's dress is free to
// change.

// every collection each mounted choice was drawn with, by the choice's id, in render order — read
// by the card-level case below, which is the only one that asks what a choice was handed rather than
// what it drew. the choice itself is drawn as it is.
const drawnWith = vi.hoisted(() => new Map<string, unknown[]>());
vi.mock('./choice', async (importOriginal) => {
	const actual = await importOriginal<typeof import('./choice')>();
	function Recorded(props: ChoiceProps) {
		const seen = drawnWith.get(props.id) ?? [];
		seen.push(props.choice.root.collection);
		drawnWith.set(props.id, seen);
		return <actual.Choice {...props} />;
	}
	return { ...actual, Choice: Recorded };
});

// a promise the card's region suspends on while it is set, which is how a spec has react throw a
// render of the card away: the region is drawn by every render of the card, after the card's own body
// has run, and a render that suspends is discarded without a commit.
const regionHeld = vi.hoisted(() => ({ on: null as Promise<void> | null }));
vi.mock('./announce', async (importOriginal) => {
	const actual = await importOriginal<typeof import('./announce')>();
	function Held(props: DonateAnnouncerProps) {
		if (regionHeld.on !== null) throw regionHeld.on;
		return <actual.DonateAnnouncer {...props} />;
	}
	return { ...actual, DonateAnnouncer: Held };
});

// react refuses to flush work inside `act` without this, and says so rather than hanging.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// happy-dom has no top layer and no popover methods, and the open lists — the closed choices'
// (./choice.tsx) and the unit panel's — are shown as popovers; here the methods only have to exist.
if (!('showPopover' in HTMLElement.prototype)) {
	Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
}

const FEE_RULES: FeeRules = {
	card: { percent: 0.029, fixedMinor: 30 },
	apple_pay: { percent: 0.029, fixedMinor: 30 },
	google_pay: { percent: 0.029, fixedMinor: 30 },
	ach: { percent: 0.008, fixedMinor: 0, capMinor: 500 },
	paypal: { percent: 0.0349, fixedMinor: 49 },
	venmo: { percent: 0.0349, fixedMinor: 49 },
	daf: { percent: 0.029, fixedMinor: 0, roundUpMinor: 100 },
	crypto: { percent: 0.01, fixedMinor: 0 },
	stock: { percent: 0, fixedMinor: 0 },
	ira_qcd: { percent: 0, fixedMinor: 0 }
};

const CONFIG: FormConfig = {
	formId: 'ff000000-0000-4000-8000-000000000001',
	providers: [{ name: 'stripe', publishableKey: 'pk_test_spec' }],
	currency: 'usd',
	suggestedAmountsMinor: [1000, 2500, 5000],
	minAmountMinor: 500,
	maxAmountMinor: 500000,
	frequencies: ['one_time', 'monthly', 'yearly'],
	paymentMethods: ['card'],
	feeCoverage: 'optional',
	feeRules: FEE_RULES,
	locale: 'en-US',
	orgLegalName: 'Helping Hands',
	ein: '12-3456789',
	deductibilityStatement: 'Helping Hands is a 501(c)(3).',
	turnstileSiteKey: '1x00000000000000000000AA',
	program: {
		mode: 'choice',
		options: [
			{ id: 'p1', name: 'Clean water' },
			{ id: 'p2', name: 'Schools' }
		]
	}
};

/** what the provider answers a confirmation and a resume's read with, where a spec says. */
type Answers = {
	readonly confirm?: () => Promise<unknown>;
	readonly retrieve?: () => Promise<unknown>;
	/** `false` is Stripe.js failing to load: the seam's loader resolves no namespace. */
	readonly loads?: boolean;
};

/** the payment provider, as a plain object, with the one report the flow needs off it. */
function paymentProvider(answers: Answers = {}) {
	const change: ((payload: PaymentChangeLike) => void)[] = [];
	const held: Record<string, unknown[]> = { change, ready: [], loaderror: [] };
	const element = {
		mount: () => {},
		focus: () => {},
		collapse: () => {},
		on: (event: string, handler: unknown) => {
			held[event]?.push(handler);
		},
		off: (event: string, handler: unknown) => {
			const list = held[event];
			const at = list?.indexOf(handler) ?? -1;
			if (list !== undefined && at !== -1) list.splice(at, 1);
		},
		destroy: () => {}
	} as unknown as PaymentElementLike;
	const stripe = {
		elements: () => ({ create: () => element, update: async () => {}, submit: async () => ({}) }),
		// never settles, so a gift that reaches the charge stays on the beat that is announced as one.
		confirmPayment: answers.confirm ?? (() => new Promise(() => {})),
		retrievePaymentIntent: answers.retrieve ?? (async () => ({}))
	} as unknown as StripeLike;
	return {
		load: async () => (answers.loads === false ? null : stripe),
		pick: (type: string) => {
			act(() => {
				for (const handler of [...change]) {
					handler({ collapsed: false, empty: false, value: { type } });
				}
			});
		},
		/** the element group reporting with no rail chosen, which a picker still collapsed does. */
		idle: () => {
			act(() => {
				for (const handler of [...change]) handler({ collapsed: true, empty: true });
			});
		},
		/** the element group saying its fields will not come up. */
		fail: () => {
			act(() => {
				for (const handler of [...(held.loaderror ?? [])]) {
					(handler as (payload: unknown) => void)({ error: { message: 'spec' } });
				}
			});
		}
	};
}

/** PayPal's hosted window, as a plain object: the buttons are the whole of what this spec presses. */
function paypalProvider() {
	const session = (_options: SessionOptionsLike): PaypalSessionLike => ({
		start: () => new Promise<unknown>(() => {}),
		destroy: () => {},
		cancel: () => {},
		hasReturned: () => false,
		resume: () => Promise.resolve()
	});
	const sdk: PaypalSdkLike = {
		findEligibleMethods: () =>
			Promise.resolve({ isEligible: () => true } satisfies EligibilityLike),
		createPayPalOneTimePaymentSession: session,
		createVenmoOneTimePaymentSession: session
	};
	const namespace: PaypalNamespaceLike = { createInstance: () => Promise.resolve(sdk) };
	return { load: async () => namespace };
}

/** Chariot's element, standing in: it keeps the one callback it is handed and nothing else. */
class StubConnect extends HTMLElement {
	donationRequest: (() => unknown) | null = null;
	onDonationRequest(callback: () => unknown): void {
		this.donationRequest = callback;
	}
}
if (customElements.get(CHARIOT_TAG) === undefined) customElements.define(CHARIOT_TAG, StubConnect);

/** the same deployment, holding Chariot's key beside the card processor's. */
const WITH_FUND: FormConfig = {
	...CONFIG,
	providers: [...CONFIG.providers, { name: 'chariot', publishableKey: 'cid_spec' }],
	paymentMethods: ['card', 'daf']
};

/**
 * a fiscal sponsor offering three rates of the gift: $2.50, $3.75 and $5.00 on the $25 gift
 * `walkToGive` decides. `startsAt` is set so a spec can show it picks nothing.
 */
const SPONSOR = { legalName: 'Better Giving, Inc.', ein: '12-3456789' };
const SPONSORED: FormConfig = {
	...CONFIG,
	sponsor: SPONSOR,
	contribution: { options: [0.1, 0.15, 0.2], startsAt: 0.1 }
};

/** the fund's own button on the review step, pressed the way its script asks for the gift. */
function openFund(root: HTMLElement): StubConnect {
	const button = root.querySelector(CHARIOT_TAG);
	if (!(button instanceof StubConnect)) throw new Error('no fund button on the review step');
	act(() => {
		button.donationRequest?.();
	});
	return button;
}

/**
 * the callbacks the card last handed the challenge widget, which is what a token arrives through and
 * what says the widget is asking the donor to solve something, or has stopped asking; every node it
 * was drawn into; and how many times it was reset.
 */
const widget = {
	answer: (_token: string): void => {},
	asks: (): void => {},
	stopsAsking: (): void => {},
	drawn: [] as HTMLElement[],
	resets: 0
};

/**
 * the challenge provider, minting a token as soon as it is drawn and again on every reset, which is
 * what the real widget does in the mode that asks a donor nothing.
 *
 * `mints: false` is a widget that never answers on its own, for the spec that hands its token over
 * late through `token` below.
 */
function challengeSeams({ mints }: { readonly mints: boolean }): ChallengeSeams {
	widget.drawn = [];
	widget.resets = 0;
	let minted = 0;
	const mint = (): void => {
		minted += 1;
		if (mints) widget.answer(`tok_minted_${minted}`);
	};
	return {
		turnstile: {
			load: async () => {
				const api: TurnstileLike = {
					render: (node, options) => {
						widget.answer = options.callback ?? (() => {});
						widget.asks = options['before-interactive-callback'] ?? (() => {});
						widget.stopsAsking = options['after-interactive-callback'] ?? (() => {});
						widget.drawn.push(node);
						mint();
						return 'widget-1';
					},
					reset: () => {
						widget.resets += 1;
						mint();
					},
					remove: () => {}
				};
				return api;
			},
			delay: () => () => {}
		}
	};
}

/** every provider's seam, the payment one answered by `payment`. */
function seamsOver(
	payment: ReturnType<typeof paymentProvider>,
	challenge: ChallengeSeams = challengeSeams({ mints: true })
): DonateCardProps['seams'] {
	const paypal = paypalProvider();
	return {
		payment: {
			stripe: { load: payment.load, delay: () => () => {} },
			paypal: { load: paypal.load, delay: () => () => {} },
			chariot: { load: async () => true, delay: () => () => {} }
		},
		challenge
	};
}

/** the challenge widget minting a token, which it does on its own schedule rather than a donor's. */
function token(value: string): void {
	act(() => {
		widget.answer(value);
	});
}

/**
 * a card on a page, with both providers answered from plain objects.
 *
 * awaited, because both providers answer through a promise chain of their own: the element group is
 * built and subscribed a few microtasks after the effect that asked for it, and a spec that reported
 * a rail before then would be reporting into nothing.
 */
async function card(
	config: FormConfig = CONFIG,
	answers: Answers = {},
	page: {
		readonly pageProgram?: string | null;
		readonly onProgramChange?: (programId: string | null, locked: boolean) => void;
		readonly opening?: DonateCardProps['opening'];
		/**
		 * react-router's default client entry hydrates under `<StrictMode>`, which runs every effect
		 * twice on a development mount.
		 */
		readonly strict?: boolean;
		/** a boundary to suspend into, for the spec that has react discard a render (`regionHeld`). */
		readonly boundary?: boolean;
		/** whether the challenge widget mints a token on its own; see `challengeSeams`. */
		readonly mints?: boolean;
	} = {}
) {
	const payment = paymentProvider(answers);
	const host = document.createElement('div');
	document.body.appendChild(host);
	const mounted = createRoot(host);
	// built once: a new seams object is a new checkout, and a re-render here is the page's pick moving.
	const seams = seamsOver(payment, challengeSeams({ mints: page.mints ?? true }));
	const draw = (pageProgram: string | null | undefined): void => {
		const drawn = (
			<DonateCard
				config={config}
				seams={seams}
				{...(pageProgram === undefined ? {} : { pageProgram })}
				{...(page.onProgramChange === undefined ? {} : { onProgramChange: page.onProgramChange })}
				{...(page.opening === undefined ? {} : { opening: page.opening })}
			/>
		);
		const bounded = page.boundary === true ? <Suspense fallback={null}>{drawn}</Suspense> : drawn;
		mounted.render(page.strict === true ? <StrictMode>{bounded}</StrictMode> : bounded);
	};
	act(() => {
		draw(page.pageProgram);
	});
	onTestFinished(() => {
		act(() => {
			mounted.unmount();
		});
		host.remove();
	});
	await act(async () => {
		for (let at = 0; at < 4; at += 1) await Promise.resolve();
	});
	return {
		root: host,
		payment,
		/** the page's program chooser moving to another pick, with the card still mounted. */
		pagePicks: (pageProgram: string | null): void => {
			act(() => {
				draw(pageProgram);
			});
		}
	};
}

function one(root: HTMLElement, selector: string): HTMLElement {
	const node = root.querySelector(selector);
	if (!(node instanceof HTMLElement)) throw new Error(`nothing matched ${selector}`);
	return node;
}

function every(root: HTMLElement, selector: string): HTMLElement[] {
	return [...root.querySelectorAll(selector)].filter((node) => node instanceof HTMLElement);
}

function input(root: HTMLElement, selector: string): HTMLInputElement {
	const node = one(root, selector);
	if (!(node instanceof HTMLInputElement)) throw new Error(`${selector} is not an input`);
	return node;
}

/** the visible section, which is the one screen the card is showing. */
function screen(root: HTMLElement): HTMLElement {
	const open = every(root, 'section.step').filter((section) => !section.hidden);
	const only = open[0];
	if (only === undefined || open.length !== 1) throw new Error(`${open.length} screens are shown`);
	return only;
}

function press(node: HTMLElement): void {
	act(() => {
		node.click();
	});
}

/**
 * types into a box the way a keystroke does.
 *
 * through the prototype setter, which is what react's own change tracking reads — assigning
 * `box.value` leaves it believing the box still holds what it rendered.
 */
function type(box: HTMLInputElement, value: string): void {
	act(() => {
		const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
		setter?.call(box, value);
		box.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

/** what the card is saying out loud. */
function said(root: HTMLElement): string {
	return one(root, '[role="status"]').textContent ?? '';
}

/** a task's turn, which is how long the region takes to write a sentence it said again. */
async function settled(): Promise<void> {
	await act(() => new Promise<void>((settle) => setTimeout(settle, 0)));
}

/**
 * `during` run with every render of the card thrown away, and then the render that commits.
 *
 * the card's boundary shows its empty fallback meanwhile, so nothing the card renders inside is
 * committed — what the region says after is what the commits before and after decided.
 */
async function held(during: () => Promise<void>): Promise<void> {
	let release: () => void = () => {};
	regionHeld.on = new Promise<void>((settle) => {
		release = settle;
	});
	onTestFinished(() => {
		regionHeld.on = null;
	});
	await during();
	await act(async () => {
		regionHeld.on = null;
		release();
		for (let at = 0; at < 20; at += 1) await Promise.resolve();
	});
}

// the first step's Continue stands in `.next` under its eyebrow, the other steps' on the step.
const CONTINUE =
	'section.step:not([hidden]) > button[part~="action"], section.step:not([hidden]) > .next > button[part~="action"]';

/** a gift decided and a payer given, which is what the review step is reached with. */
async function walkToGive(root: HTMLElement): Promise<void> {
	press(one(root, '.tiles > label:nth-of-type(2)'));
	press(one(root, CONTINUE));
	// the challenge is drawn on arrival at the details step, through a promise chain of its own.
	await act(async () => {
		for (let at = 0; at < 4; at += 1) await Promise.resolve();
	});
	type(input(root, '#email'), 'donor@example.org');
	type(input(root, '#first-name'), 'Ada');
	type(input(root, '#last-name'), 'Lovelace');
	press(one(root, CONTINUE));
}

it('draws the amounts, the cadences and the causes the configuration offers', async () => {
	const { root } = await card();

	expect(every(root, '.segment > label')).toHaveLength(3);
	// three suggestions and the way past them, which is drawn as one of them.
	expect(every(root, '.tiles > label')).toHaveLength(4);
	expect(every(root, '#program-list [role="option"]').map((row) => row.textContent)).toEqual([
		'Where it’s needed most',
		'Clean water',
		'Schools'
	]);
	// the entry is closed behind the way past the presets until a donor takes it.
	expect(one(root, '.tile.entry').hidden).toBe(true);
});

/** a closed choice opened from its box and a row pressed, the way a pointer does it. */
async function choose(root: HTMLElement, id: string, words: string): Promise<void> {
	press(one(root, `#${id}`));
	await act(async () => {});
	const row = every(root, `#${id}-list [role="option"]`).find((node) => node.textContent === words);
	if (row === undefined) throw new Error(`no ${words} in #${id}`);
	press(row);
	await act(async () => {});
}

// the box is a `role="combobox"` button rather than a native select, so what names it is the label
// ark points `aria-labelledby` at: the program's is on screen, the dedication's is for the name alone
// because the resting option already says what the box is for.
it('names each closed choice by its own label', async () => {
	const { root } = await card();
	press(input(root, '.disclosure.tribute input[type="checkbox"]'));

	for (const [id, words, hidden] of [
		['program', copy.PROGRAM, false],
		['tribute-kind', copy.TRIBUTE_KIND_LABEL, true]
	] as const) {
		const box = one(root, `#${id}`);
		expect(box.getAttribute('role'), id).toBe('combobox');
		const label = one(root, `#${box.getAttribute('aria-labelledby')}`);
		expect(label.tagName, id).toBe('LABEL');
		expect(label.textContent, id).toBe(words);
		expect(label.classList.contains('vh'), id).toBe(hidden);
	}
});

it('carries the cause a donor chose onto the review step', async () => {
	const { root } = await card();

	await choose(root, 'program', 'Schools');
	expect(one(root, '#program').getAttribute('aria-expanded')).toBe('false');
	expect(one(root, '#program [data-chosen]').textContent).toBe('Schools');

	await walkToGive(root);
	expect(one(root, '.row.program .program-name').textContent).toBe('Schools');
});

describe('a program the page picks', () => {
	/** the quote requests the card posts, each read back as the body it sent; none is answered. */
	function sent(): Record<string, unknown>[] {
		const bodies: Record<string, unknown>[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn((_url: string, init?: RequestInit) => {
				bodies.push(JSON.parse(String(init?.body)));
				return new Promise<Response>(() => {});
			})
		);
		return bodies;
	}

	function donate(root: HTMLElement, payment: { pick(type: string): void }): void {
		payment.pick('card');
		press(one(root, 'button[part~="submit"]'));
	}

	const programRow = (root: HTMLElement) =>
		one(root, '.row.program .program-name').textContent ?? '';

	it('draws no program select of its own where the page picks, and its own one elsewhere', async () => {
		const picked = await card(CONFIG, {}, { pageProgram: null });
		expect(picked.root.querySelector('#program')).toBeNull();

		const own = await card();
		expect(own.root.querySelector('#program')).not.toBeNull();
	});

	it('sends the program the page picked with the gift', async () => {
		const bodies = sent();
		const { root, payment } = await card(CONFIG, {}, { pageProgram: 'p2' });
		await walkToGive(root);
		expect(programRow(root)).toBe('Schools');

		donate(root, payment);
		expect(bodies).toHaveLength(1);
		expect(bodies[0]).toMatchObject({ programId: 'p2' });
	});

	it('follows the page to another pick on the review step, keeping what the donor gave', async () => {
		const bodies = sent();
		const { root, payment, pagePicks } = await card(CONFIG, {}, { pageProgram: 'p1' });
		await walkToGive(root);
		expect(programRow(root)).toBe('Clean water');

		pagePicks('p2');
		// the same card, on the same step: a remount would have put the donor back on step one.
		expect(screen(root).className).toContain('step-give');
		expect(programRow(root)).toBe('Schools');

		donate(root, payment);
		expect(bodies[0]).toMatchObject({ programId: 'p2', email: 'donor@example.org' });
	});

	it('sends no program once the page is back on where it is needed most', async () => {
		const bodies = sent();
		const { root, payment, pagePicks } = await card(CONFIG, {}, { pageProgram: 'p1' });
		pagePicks(null);
		await walkToGive(root);
		expect(programRow(root)).toBe('Where it’s needed most');

		donate(root, payment);
		expect(bodies[0]).not.toHaveProperty('programId');
	});

	it('keeps its own select where the page names a program the served form does not offer', async () => {
		// the page is showing a cause the gift cannot be credited to, so the card asks for itself
		// rather than recording the gift somewhere the page does not say.
		const bodies = sent();
		const { root, payment } = await card(CONFIG, {}, { pageProgram: 'p-retired' });
		expect(root.querySelector('#program')).not.toBeNull();

		await choose(root, 'program', 'Schools');
		await walkToGive(root);
		expect(programRow(root)).toBe('Schools');
		donate(root, payment);
		expect(bodies[0]).toMatchObject({ programId: 'p2' });
	});

	it('reports the program the flow holds, and that it takes no pick once Donate is pressed', async () => {
		sent();
		const reports: [string | null, boolean][] = [];
		const { root, payment, pagePicks } = await card(
			CONFIG,
			{},
			{ pageProgram: null, onProgramChange: (id, locked) => reports.push([id, locked]) }
		);
		expect(reports.at(-1)).toEqual([null, false]);

		pagePicks('p2');
		expect(reports.at(-1)).toEqual(['p2', false]);

		await walkToGive(root);
		donate(root, payment);
		expect(reports.at(-1)).toEqual(['p2', true]);
	});

	it('sends a pick the page made while a press was in flight with the gift a retry sends', async () => {
		const bodies: Record<string, unknown>[] = [];
		const answers: ((response: Promise<Response>) => void)[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn((_url: string, init?: RequestInit) => {
				bodies.push(JSON.parse(String(init?.body)));
				return new Promise<Response>((resolve) => {
					answers.push((response) => resolve(response));
				});
			})
		);
		const { root, payment, pagePicks } = await card(CONFIG, {}, { pageProgram: 'p1' });
		await walkToGive(root);
		donate(root, payment);
		expect(bodies[0]).toMatchObject({ programId: 'p1' });

		pagePicks('p2');
		await act(async () => {
			answers[0]?.(Promise.reject(new Error('the connection dropped')));
			for (let at = 0; at < 20; at += 1) await Promise.resolve();
		});
		expect(screen(root).className).toContain('takeover');

		press(one(screen(root), ':scope > button[part~="action"]'));
		expect(screen(root).className).toContain('step-give');
		expect(programRow(root)).toBe('Schools');

		press(one(root, 'button[part~="submit"]'));
		expect(bodies).toHaveLength(2);
		expect(bodies[1]).toMatchObject({ programId: 'p2' });
	});
});

it('holds the dedication a donor chose, on the box and on its row', async () => {
	const { root } = await card();
	press(input(root, '.disclosure.tribute input[type="checkbox"]'));

	expect(one(root, '#tribute-kind [data-chosen]').textContent).toBe('In honor of');
	await choose(root, 'tribute-kind', 'In memory of');

	expect(one(root, '#tribute-kind [data-chosen]').textContent).toBe('In memory of');
	const chosen = every(root, '#tribute-kind-list [role="option"]').filter((row) =>
		(row.getAttribute('part') ?? '').split(/\s+/).includes('selected')
	);
	expect(chosen.map((row) => row.textContent)).toEqual(['In memory of']);
});

const TRIBUTE_KINDS = (label: string) => ({
	name: 'tributeKind',
	value: 'honor',
	options: [
		{ value: 'honor', label: 'In honor of' },
		{ value: 'memory', label }
	],
	onChange: () => {}
});

// `connect` builds its options afresh on every projection; ark is handed a new collection only when
// what they say changed.
it('hands ark one collection for as long as the options say the same thing', () => {
	const held = createReactPropTypes();
	const project = (label: string) => held.select(TRIBUTE_KINDS(label)).root.collection;

	const first = project('In memory of');
	expect(project('In memory of')).toBe(first);
	expect(project('In remembrance of')).not.toBe(first);
});

// the page is server-rendered in a worker isolate that outlives a request, so a collection held at
// module scope would be handed from one donor's card to the next.
it('shares no collection between two cards', () => {
	const mounted = () =>
		createReactPropTypes().select(TRIBUTE_KINDS('In memory of')).root.collection;
	expect(mounted()).not.toBe(mounted());
});

// the same at the card: a press that re-renders it projects the program choice's options afresh,
// and the card's own table is what hands ark the collection it already holds.
it('hands a mounted choice the same collection across a re-render that left its options alone', async () => {
	drawnWith.clear();
	const { root } = await card();
	const drawn = drawnWith.get('program') ?? [];
	const renders = drawn.length;
	const held = drawn.at(-1);
	expect(held).toBeDefined();

	press(one(root, '.tiles > label:nth-of-type(2)'));

	expect(drawn.length).toBeGreaterThan(renders);
	expect(drawn.at(-1)).toBe(held);
});

// the flow is told once per pick, and not at all for a pick of what it already holds.
it('reports a pick to the flow once, with the value picked', async () => {
	const onChange = vi.fn();
	const choice = createReactPropTypes().select({
		name: 'programId',
		value: '',
		options: [
			{ value: '', label: 'Where it’s needed most' },
			{ value: 'p1', label: 'Clean water' }
		],
		onChange
	});
	const host = document.createElement('div');
	document.body.appendChild(host);
	const mounted = createRoot(host);
	act(() => {
		mounted.render(
			<Choice id="program" label={copy.PROGRAM} choice={choice} className="field-row" />
		);
	});
	onTestFinished(() => {
		act(() => {
			mounted.unmount();
		});
		host.remove();
	});

	await choose(host, 'program', 'Where it’s needed most');
	expect(onChange).not.toHaveBeenCalled();
	await choose(host, 'program', 'Clean water');
	expect(onChange.mock.calls).toEqual([['p1']]);
});

it('writes a pressed preset into the entry and lights that tile alone', async () => {
	const { root } = await card();

	press(one(root, '.tiles > label:nth-of-type(2)'));

	const lit = every(root, '.tiles > label').map((tile) =>
		(tile.getAttribute('part') ?? '').includes('selected')
	);
	expect(lit).toEqual([false, true, false, false]);
	expect(input(root, '#amount-entry').value).toBe('25');
});

/**
 * a pointer press on a tile, the way a mouse or a finger makes one: `pointerdown` on the tile, then
 * the click the browser sends. a bare `click()` is what Space on a focused radio sends, so it stands
 * for the keyboard.
 */
function point(node: HTMLElement): void {
	act(() => {
		node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		node.click();
	});
}

/**
 * an arrow key moving the selection in a group of radios, as a browser moves it: the keydown on the
 * radio holding the caret, then the caret and the check on the next radio, which reports the click.
 * happy-dom moves neither, so the spec moves both.
 */
function arrow(from: HTMLInputElement, key: string, onto: HTMLInputElement): void {
	act(() => {
		from.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
		onto.focus();
		onto.click();
		onto.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
	});
}

/** the tray's radios in order, Other last. */
function amountRadios(root: HTMLElement): HTMLInputElement[] {
	return every(root, '.tiles > label > input[type="radio"]').filter(
		(node) => node instanceof HTMLInputElement
	);
}

describe('the way past the presets', () => {
	it('opens the entry empty and takes the caret on a pointer press', async () => {
		const { root } = await card();

		point(one(root, '.tiles > label:nth-of-type(2)'));
		point(one(root, '.tiles > label.other'));

		const entry = input(root, '#amount-entry');
		expect(one(root, '.tile.entry').hidden).toBe(false);
		expect(entry.value).toBe('');
		expect(document.activeElement).toBe(entry);
	});

	it.each(['ArrowRight', 'ArrowDown'])(
		'leaves the caret on Other when %s reaches it from the last preset',
		async (key) => {
			const { root } = await card();
			const radios = amountRadios(root);
			const last = radios.at(-2);
			const other = radios.at(-1);
			if (last === undefined || other === undefined) throw new Error('no tray');

			act(() => last.focus());
			press(last);
			arrow(last, key, other);

			expect(document.activeElement).toBe(other);
			expect(other.checked).toBe(true);
			expect(one(root, '.tile.entry').hidden).toBe(false);
			expect(input(root, '#amount-entry').value).toBe('');
		}
	);

	it.each(['ArrowLeft', 'ArrowUp'])(
		'leaves the caret on Other when %s wraps onto it from the first preset',
		async (key) => {
			const { root } = await card();
			const radios = amountRadios(root);
			const first = radios[0];
			const other = radios.at(-1);
			if (first === undefined || other === undefined) throw new Error('no tray');

			act(() => first.focus());
			press(first);
			arrow(first, key, other);

			expect(document.activeElement).toBe(other);
			expect(other.checked).toBe(true);
			expect(one(root, '.tile.entry').hidden).toBe(false);
			expect(input(root, '#amount-entry').value).toBe('');
		}
	);

	it('leaves the caret on Other when Space selects it', async () => {
		const { root } = await card();
		const other = amountRadios(root).at(-1);
		if (other === undefined) throw new Error('no tray');

		act(() => other.focus());
		act(() => {
			other.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
			other.click();
		});

		expect(document.activeElement).toBe(other);
		expect(one(root, '.tile.entry').hidden).toBe(false);
	});

	it('does not carry a pointer press that selected nothing onto a later arrow', async () => {
		const { root } = await card();
		const radios = amountRadios(root);
		const last = radios.at(-2);
		const other = radios.at(-1);
		if (last === undefined || other === undefined) throw new Error('no tray');

		// the press lands on the tile and is dragged off it, so no click and no selection follow.
		act(() => {
			one(root, '.tiles > label.other').dispatchEvent(
				new PointerEvent('pointerdown', { bubbles: true })
			);
		});
		act(() => last.focus());
		press(last);
		arrow(last, 'ArrowRight', other);

		expect(document.activeElement).toBe(other);
	});

	it.each([
		['a pointer press', (root: HTMLElement) => point(one(root, '.tiles > label.other'))],
		[
			'an arrow key',
			(root: HTMLElement) => {
				const radios = amountRadios(root);
				const last = radios.at(-2);
				const other = radios.at(-1);
				if (last === undefined || other === undefined) throw new Error('no tray');
				arrow(last, 'ArrowRight', other);
			}
		]
	])('withdraws the preset amount on %s, so Continue is refused for it', async (_way, reach) => {
		const { root } = await card();

		press(one(root, '.tiles > label:nth-of-type(2)'));
		reach(root);
		press(one(root, CONTINUE));

		expect(input(root, '#amount-entry').getAttribute('aria-invalid')).toBe('true');
		expect(document.activeElement).toBe(input(root, '#amount-entry'));
	});
});

/**
 * the amount step's refusal as the region says it, with the subject the visible sentence takes from
 * where it stands.
 */
const AMOUNT_REFUSED = 'Enter an amount between $5 and $5,000';

// the caret lands on the entry, which is described by the sentence while it stands, so arriving there
// reads it: the region saying it too is the refusal twice.
it('refuses a figure outside the bounds and states them on the entry the caret lands on', async () => {
	const { root } = await card();

	press(one(root, '.tiles > label.other'));
	type(input(root, '#amount-entry'), '1.00');
	press(one(root, CONTINUE));

	expect(one(root, '#amount-problem').hidden).toBe(false);
	expect(one(root, '#amount-problem').textContent).toBe('Enter an amount between $5 and $5,000');
	expect(input(root, '#amount-entry').getAttribute('aria-invalid')).toBe('true');
	expect(input(root, '#amount-entry').getAttribute('aria-describedby')).toBe('amount-problem');
	expect(document.activeElement).toBe(input(root, '#amount-entry'));
	expect(said(root)).toBe('');
});

// Enter in the entry presses Continue with the caret already where the press would send it, and
// focusing the node that holds focus says nothing, so the region is the one channel left.
it('says the bounds on the region where the caret was already on the entry', async () => {
	const { root } = await card();
	press(one(root, '.tiles > label.other'));
	type(input(root, '#amount-entry'), '1.00');
	act(() => {
		input(root, '#amount-entry').focus();
	});

	press(one(root, CONTINUE));

	expect(document.activeElement).toBe(input(root, '#amount-entry'));
	expect(said(root)).toBe(AMOUNT_REFUSED);
});

/**
 * the positive every "said no second time" check is paired with: a Continue refused twice with the
 * caret on the entry is said again within the one `settled()` the negative waited, so a re-say that
 * took longer than that wait fails here rather than leaving the negative passing on silence.
 */
async function saidAgainAfterSettling(root: HTMLElement): Promise<void> {
	if (one(screen(root), 'h2').textContent !== copy.STEP_HEADINGS[0]) {
		press(every(screen(root), '.step-dot')[0] as HTMLElement);
	}
	press(one(root, '.tiles > label.other'));
	act(() => {
		input(root, '#amount-entry').focus();
	});
	press(one(root, CONTINUE));
	await settled();
	expect(said(root)).toBe(AMOUNT_REFUSED);

	press(one(root, CONTINUE));
	expect(said(root)).toBe('');
	await settled();

	expect(said(root)).toBe(AMOUNT_REFUSED);
}

it('describes the entry by the bounds while a missing amount is marked', async () => {
	const { root } = await card();
	const entry = input(root, '#amount-entry');

	// before any press the sentence is not on screen, so nothing describes the box by it.
	expect(entry.hasAttribute('aria-describedby')).toBe(false);

	press(one(root, '.tiles > label.other'));
	press(one(root, CONTINUE));

	expect(entry.getAttribute('aria-invalid')).toBe('true');
	expect(entry.getAttribute('aria-describedby')).toBe('amount-problem');
	expect(one(root, '#amount-problem').hidden).toBe(false);
});

it('names every decision a press was refused for, not the first', async () => {
	const { root } = await card();

	press(one(root, '.tiles > label.other'));
	press(input(root, '.disclosure.note input[type="checkbox"]'));
	act(() => {
		input(root, '#amount-entry').focus();
	});
	press(one(root, CONTINUE));

	expect(one(root, '#amount-problem').hidden).toBe(false);
	expect(one(root, '#note-problem').hidden).toBe(false);
	// the note's sentence is on the control itself, so it is not repeated on the region.
	expect(said(root)).toBe(AMOUNT_REFUSED);
});

it('marks a dedication the press was refused for and clears it when the block is taken back', async () => {
	const { root } = await card();

	press(one(root, '.tiles > label:nth-of-type(2)'));
	const tick = input(root, '.disclosure.tribute input[type="checkbox"]');
	press(tick);
	expect(document.activeElement).toBe(input(root, '#tribute-honoree'));

	press(one(root, CONTINUE));
	expect(one(root, '#tribute-honoree-problem').hidden).toBe(false);
	expect(input(root, '#tribute-honoree').getAttribute('aria-invalid')).toBe('true');

	// untaking the dedication takes the decision out of the set altogether.
	press(tick);
	expect(one(root, '#tribute-honoree-problem').hidden).toBe(true);
	expect(screen(root)).toBe(one(root, 'section.step'));
});

it('opens the notify pair on the press and empties both boxes when it is shut', async () => {
	const { root } = await card();

	press(one(root, '.tiles > label:nth-of-type(2)'));
	press(input(root, '.disclosure.tribute input[type="checkbox"]'));
	const notify = one(root, 'button[aria-controls="tribute-notify"]');

	press(notify);
	expect(one(root, '#tribute-notify').hidden).toBe(false);
	expect(notify.getAttribute('aria-expanded')).toBe('true');
	expect(document.activeElement).toBe(input(root, '#tribute-notify-name'));

	type(input(root, '#tribute-notify-name'), 'Grace');
	press(notify);

	expect(one(root, '#tribute-notify').hidden).toBe(true);
	expect(input(root, '#tribute-notify-name').value).toBe('');
	expect(notify.textContent).toBe(copy.NOTIFY_SHUT);
});

it('carries the cadence a donor picked onto the receipt', async () => {
	const { root } = await card();

	press(one(root, '.segment > label:nth-of-type(2)'));
	await walkToGive(root);

	expect(one(root, '[part~="summary"] .row-label').textContent).toBe('Monthly gift');
	// the repeat sentence states the total rather than the gift: it is what will be charged again.
	expect(one(root, '.receipt-note').textContent).toBe(
		`Then ${one(root, 'output.figure').textContent} monthly until you cancel.`
	);
});

describe('a page’s opening', () => {
	const MONTHLY_TOO: FormConfig = { ...CONFIG, frequencies: ['one_time', 'monthly'] };
	const ONE_TIME_ONLY: FormConfig = { ...CONFIG, frequencies: ['one_time'] };
	const TICK = '.disclosure.tribute input[type="checkbox"]';

	/** what the card starts on: the screen, the cadence, and whether the dedication is open. */
	function start(root: HTMLElement) {
		return {
			screen: every(root, 'section.step').findIndex((section) => !section.hidden),
			cadence: [...root.querySelectorAll('.segment input[type="radio"]')]
				.filter((box) => box instanceof HTMLInputElement && box.checked)
				.map((box) => box.getAttribute('value')),
			dedication: input(root, TICK).checked,
			dedicationShown: !one(root, '.disclosure.tribute .disclosure-body').hidden
		};
	}

	/**
	 * the card served as html and then hydrated, the way a route delivers it.
	 *
	 * `served` is read off the html before any script, `live` once the actor the effect starts has
	 * answered: a page's opening that reached the server render and not the live flow, or the reverse,
	 * is the two disagreeing.
	 */
	async function hydrated(config: FormConfig, opening?: DonateCardProps['opening']) {
		const element: ReactElement = (
			<DonateCard
				config={config}
				seams={seamsOver(paymentProvider())}
				{...(opening === undefined ? {} : { opening })}
			/>
		);
		const host = document.createElement('div');
		host.innerHTML = renderToString(element);
		document.body.appendChild(host);
		const served = start(host);
		const recovered: unknown[] = [];
		const complained = vi.spyOn(console, 'error');
		const mounted = await act(async () =>
			hydrateRoot(host, element, { onRecoverableError: (error) => recovered.push(error) })
		);
		onTestFinished(() => {
			act(() => {
				mounted.unmount();
			});
			host.remove();
		});
		await act(async () => {
			for (let at = 0; at < 4; at += 1) await Promise.resolve();
		});
		return { served, live: start(host), recovered, complained };
	}

	it('opens on Monthly where the page asks and the form offers it', async () => {
		const { root } = await card(MONTHLY_TOO, {}, { opening: { monthly: true } });

		expect(start(root).cadence).toEqual(['monthly']);
		await walkToGive(root);
		expect(one(root, '[part~="summary"] .row-label').textContent).toBe('Monthly gift');
	});

	it('opens with the dedication boxes shown and empty where the page asks', async () => {
		const { root } = await card(CONFIG, {}, { opening: { dedication: true } });

		expect(start(root)).toMatchObject({ dedication: true, dedicationShown: true });
		expect(one(root, '#tribute-kind [data-chosen]').textContent).toBe('In honor of');
		expect(input(root, '#tribute-honoree').value).toBe('');
		// the flow's first paint takes no caret, a preset one included.
		expect(document.activeElement).not.toBe(input(root, '#tribute-honoree'));
		// and it is the donor's to take back, the way one they opened themselves is.
		press(input(root, TICK));
		expect(start(root)).toMatchObject({ dedication: false, dedicationShown: false });
	});

	it('serves the opening in its html and starts the live flow on the same one', async () => {
		const cases = [
			[{ monthly: true }, { cadence: ['monthly'], dedication: false }],
			[{ dedication: true }, { cadence: ['one_time'], dedication: true }],
			[
				{ monthly: true, dedication: true },
				{ cadence: ['monthly'], dedication: true }
			]
		] as const;

		for (const [opening, expected] of cases) {
			const { served, live, recovered, complained } = await hydrated(MONTHLY_TOO, opening);
			const label = JSON.stringify(opening);

			expect(served, label).toMatchObject({ screen: 0, ...expected });
			expect(live, label).toEqual(served);
			expect(recovered, label).toEqual([]);
			expect(complained, label).not.toHaveBeenCalled();
		}
	});

	it('draws a one-time-only form asked for Monthly exactly as it draws it asked for nothing', async () => {
		const seams = seamsOver(paymentProvider());
		const asked = renderToString(
			<DonateCard config={ONE_TIME_ONLY} seams={seams} opening={{ monthly: true }} />
		);

		expect(asked).toBe(renderToString(<DonateCard config={ONE_TIME_ONLY} seams={seams} />));
		const { served, live } = await hydrated(ONE_TIME_ONLY, { monthly: true });
		expect(live).toEqual(served);
		expect(live.cadence).toEqual([]);
	});
});

// the label on each of the three boxes is a real `<label for>`, and the words in it are what the box
// is named by: a placeholder or an `aria-label` standing in for a label would be neither announced
// on every reading nor left on screen once the donor starts typing.
//
// a floating label holds the name alone — the refusal the box is carrying stands beside the box
// rather than inside the label — so every box on the step is named by its own label's words, and
// none of them carries a naming attribute of any kind.
it('binds a real label to every box a donor types their details into', async () => {
	const { root } = await card();

	press(one(root, '.tiles > label:nth-of-type(2)'));
	press(one(root, CONTINUE));

	for (const [id, words] of [
		['email', copy.EMAIL],
		['first-name', copy.FIRST_NAME],
		['last-name', copy.LAST_NAME]
	] as const) {
		const label = one(root, `label[for="${id}"]`);
		expect(label.textContent).toBe(words);
		expect(input(root, `#${id}`).hasAttribute('aria-label'), id).toBe(false);
		expect(input(root, `#${id}`).hasAttribute('aria-labelledby'), id).toBe(false);
	}
});

// the pair is one question and says so structurally, so the two boxes are announced under the name
// the group asks for rather than as two unrelated asks between the address and the consent.
it('groups the two name boxes under one legend', async () => {
	const { root } = await card();

	press(one(root, '.tiles > label:nth-of-type(2)'));
	press(one(root, CONTINUE));

	const group = one(root, 'fieldset:has(#first-name)');
	expect(one(group, 'legend').textContent).toBe(copy.YOUR_NAME);
	expect(group.contains(input(root, '#last-name'))).toBe(true);
	// the address is its own ask and stays outside the pair.
	expect(group.contains(input(root, '#email'))).toBe(false);
});

// which of the two constructions a box is drawn with is the row's to say, and this authorship has
// to say the same thing the element's own does: a box inside a named group of boxes carries the
// hook the stylesheet keys on and the blank placeholder those rules tell its two states apart by,
// and a box standing on its own carries neither and keeps its label over it.
it('asks for a label inside the box on the pair and never on the address', async () => {
	const { root } = await card();

	press(one(root, '.tiles > label:nth-of-type(2)'));
	press(one(root, CONTINUE));

	for (const id of ['first-name', 'last-name']) {
		const box = input(root, `#${id}`);
		expect(box.closest('.field-row')?.className, id).toBe('field-row floating');
		expect(box.getAttribute('placeholder'), id).toBe(' ');
	}

	const email = input(root, '#email');
	expect(email.closest('.field-row')?.className).toBe('field-row');
	expect(email.hasAttribute('placeholder')).toBe(false);
});

it('marks only the payer fields the press was refused for and puts the caret on the first', async () => {
	const { root } = await card();

	press(one(root, '.tiles > label:nth-of-type(2)'));
	press(one(root, CONTINUE));
	type(input(root, '#email'), 'donor@example.org');
	press(one(root, CONTINUE));

	expect(one(root, '#email-problem').hidden).toBe(true);
	expect(one(root, '#first-name-problem').hidden).toBe(false);
	expect(one(root, '#first-name-problem').textContent).toBe(copy.FIRST_NAME_PROBLEM);
	expect(input(root, '#first-name').getAttribute('aria-describedby')).toBe('first-name-problem');
	expect(document.activeElement).toBe(input(root, '#first-name'));
	// and it is said under the box, in the row's own column, on this row as on every other: one
	// construction, so nothing about the sentence follows where the box's label stands.
	expect(one(root, '#first-name-problem').parentElement).toBe(
		input(root, '#first-name').parentElement
	);
	expect(one(root, '#first-name-problem').tagName).toBe('P');
	expect(one(root, '#email-problem').tagName).toBe('P');
	expect(one(root, '#email-problem').parentElement?.className).toBe('field-row');
});

// the press that moved no caret: it is on the first refused box already, so the region is the only
// channel, and a list of bare problems would say which rules broke without saying which boxes.
it('names each refused field when a press leaves the caret where it was', async () => {
	const { root } = await card();

	press(one(root, '.tiles > label:nth-of-type(2)'));
	press(one(root, CONTINUE));
	type(input(root, '#last-name'), 'Lovelace');
	act(() => {
		input(root, '#email').focus();
	});
	press(one(root, CONTINUE));

	expect(document.activeElement).toBe(input(root, '#email'));
	expect(said(root)).toBe('Enter your email address; Enter your first name');
	// the sentences under the boxes are unchanged: their label is the one standing over them.
	expect(one(root, '#email-problem').textContent).toBe(copy.EMAIL_MISSING);
	expect(one(root, '#first-name-problem').textContent).toBe(copy.FIRST_NAME_PROBLEM);
});

describe('the refused fields, said where the press left the caret', () => {
	const REFUSAL = 'Enter your email address; Enter your first name';

	/** the details step refused with the caret on the email box, which the press leaves it on. */
	async function refused() {
		const reached = await card();
		press(one(reached.root, '.tiles > label:nth-of-type(2)'));
		press(one(reached.root, CONTINUE));
		type(input(reached.root, '#last-name'), 'Lovelace');
		act(() => {
			input(reached.root, '#email').focus();
		});
		press(one(reached.root, CONTINUE));
		expect(said(reached.root)).toBe(REFUSAL);
		return reached;
	}

	// the challenge widget and the provider's fields both report on their own schedule, so a reading
	// that changes no field can land in the instant the refusal is said.
	it('keeps naming them through a reading that changes none of them', async () => {
		const { root, payment } = await refused();

		token('tok_from_the_widget');
		payment.pick('card');

		expect(said(root)).toBe(REFUSAL);
	});

	// a region reading out the fields still to fill in while the donor is typing one is talking over
	// them, and the sentence under the box says the rest.
	it('stops naming them once the donor edits one it named', async () => {
		const { root } = await refused();

		type(input(root, '#first-name'), 'Ada');

		expect(said(root)).toBe('');
	});

	it('stops naming them once the donor goes back a step', async () => {
		const { root } = await refused();

		press(every(root, '.step-details .step-dot')[0] as HTMLElement);

		expect(one(screen(root), 'h2').textContent).toBe(copy.STEP_HEADINGS[0]);
		expect(said(root)).toBe('');
	});
});

it('says which of the two rules an address broke', async () => {
	const { root } = await card();

	press(one(root, '.tiles > label:nth-of-type(2)'));
	press(one(root, CONTINUE));
	type(input(root, '#email'), 'not-an-address');
	type(input(root, '#first-name'), 'Ada');
	type(input(root, '#last-name'), 'Lovelace');
	press(one(root, CONTINUE));

	expect(one(root, '#email-problem').textContent).toBe(copy.EMAIL_MALFORMED);
});

it('moves the total and the control that spends it when the fee decision changes', async () => {
	const { root } = await card();
	await walkToGive(root);

	const total = one(root, 'output.figure');
	const submit = one(root, 'button[part~="submit"] .action-label');
	const covered = total.textContent;
	expect(submit.textContent).toBe(`Donate ${covered}`);

	press(input(root, '.fee-decision input[type="checkbox"]'));

	expect(total.textContent).not.toBe(covered);
	expect(submit.textContent).toBe(`Donate ${total.textContent}`);
	// the box reports its own new setting; the figure that moved is the half nobody is told.
	expect(said(root)).toBe(`Total today is ${total.textContent}.`);
});

// the figure is an `<output>`, a polite region by its tag alone, so a selector reading `role` off the
// attribute never finds it: what is asserted is the attribute that overrides the tag. it is off on
// every commit, and the card's one region is where a total that moved is said.
it('says a fee decision once, on the card’s region and never on the figure’s own', async () => {
	const { root } = await card();
	await walkToGive(root);
	const total = one(root, 'output.figure');
	expect(total.getAttribute('aria-live')).toBe('off');

	press(input(root, '.fee-decision input[type="checkbox"]'));

	expect(said(root)).toBe(`Total today is ${total.textContent}.`);
	expect(total.getAttribute('aria-live')).toBe('off');
});

/** the same deployment offering a bank debit beside the card, which the fee rules price apart. */
const WITH_BANK: FormConfig = { ...CONFIG, paymentMethods: ['card', 'ach'] };

it('says a total a rail pick moved once, on the card’s region', async () => {
	const { root, payment } = await card(WITH_BANK);
	await walkToGive(root);
	payment.pick('card');
	const total = one(root, 'output.figure');
	const onCard = total.textContent;

	payment.pick('us_bank_account');

	expect(total.textContent).not.toBe(onCard);
	expect(said(root)).toBe(`Total today is ${total.textContent}.`);
	expect(total.getAttribute('aria-live')).toBe('off');
});

it('says nothing about the total when a rail pick leaves it where it was', async () => {
	const { root, payment } = await card(WITH_BANK);
	await walkToGive(root);
	payment.pick('card');
	const total = one(root, 'output.figure').textContent;

	payment.pick('card');

	expect(one(root, 'output.figure').textContent).toBe(total);
	expect(said(root)).toBe('');
});

// the provider reports its rail on its own schedule and the widget its token on its own, so a reading
// with nothing to say can land in the instant the total is said. the sentence stays until the step
// changes, another replaces it, or the total it names does.
it('keeps saying the total through a reading that changes nothing it states', async () => {
	const { root, payment } = await card();
	await walkToGive(root);
	press(input(root, '.fee-decision input[type="checkbox"]'));
	const total = one(root, 'output.figure').textContent;
	expect(said(root)).toBe(`Total today is ${total}.`);

	token('tok_from_the_widget');
	payment.pick('card');

	expect(one(root, 'output.figure').textContent).toBe(total);
	expect(said(root)).toBe(`Total today is ${total}.`);
});

it('says a total a rail repriced in place of the one it said before', async () => {
	const { root, payment } = await card(WITH_BANK);
	await walkToGive(root);
	payment.pick('card');
	// off and back on, so the total said is one with a fee in it for the bank's rules to reprice.
	press(input(root, '.fee-decision input[type="checkbox"]'));
	press(input(root, '.fee-decision input[type="checkbox"]'));
	const before = one(root, 'output.figure').textContent;
	expect(said(root)).toBe(`Total today is ${before}.`);

	payment.pick('us_bank_account');

	const after = one(root, 'output.figure').textContent;
	expect(after).not.toBe(before);
	expect(said(root)).toBe(`Total today is ${after}.`);
});

it('stops saying the total once the donor goes back a step', async () => {
	const { root } = await card();
	await walkToGive(root);
	press(input(root, '.fee-decision input[type="checkbox"]'));
	expect(said(root)).not.toBe('');

	press(every(root, '.step-give .step-dot')[1] as HTMLElement);

	expect(screen(root).className).toContain('step-details');
	expect(said(root)).toBe('');
});

// a render react throws away is one nobody heard: here the fee decision's render is discarded and a
// reading overtakes it, so the render that commits is the first to set the figure against the one the
// donor was last shown.
it('decides a moved total on the render that commits, not on one react discards', async () => {
	const { root, payment } = await card(CONFIG, {}, { boundary: true });
	await walkToGive(root);
	const before = one(root, 'output.figure').textContent;

	await held(async () => {
		press(input(root, '.fee-decision input[type="checkbox"]'));
		payment.pick('card');
	});

	const after = one(root, 'output.figure').textContent;
	expect(after).not.toBe(before);
	expect(said(root)).toBe(`Total today is ${after}.`);
});

// the refusal is a thing the donor was asked for and has not done, so it holds the region ahead of a
// total that moved under it, as the element's does: a total written over it is the ask disappearing,
// and the next render writing it back says it again with nobody having pressed anything.
it('keeps a standing refusal on the region through a total that moved under it, said once', async () => {
	const { root, payment } = await card();
	await walkToGive(root);
	press(one(root, 'button[part~="submit"]'));
	expect(said(root)).toBe(copy.PAYMENT_PROBLEM);
	const region = one(root, '[role="status"]');
	const written: string[] = [];
	const watch = new MutationObserver(() => written.push(region.textContent ?? ''));
	watch.observe(region, { childList: true, characterData: true, subtree: true });
	onTestFinished(() => watch.disconnect());

	press(input(root, '.fee-decision input[type="checkbox"]'));
	payment.idle();
	await settled();

	expect(written).toEqual([]);
	expect(said(root)).toBe(copy.PAYMENT_PROBLEM);
	expect(one(root, '#payment-problem').hidden).toBe(false);

	// the same wait shows a repeated press saying it again, so the silence above is not the wait
	// ending before a re-say could land.
	press(one(root, 'button[part~="submit"]'));
	expect(said(root)).toBe('');
	await settled();
	expect(said(root)).toBe(copy.PAYMENT_PROBLEM);
});

// outranked is deferred rather than dropped: the figure the donor will be charged is said once the
// refusal standing over it clears, however many commits it waited.
it('says a total that moved under a standing refusal once the refusal clears', async () => {
	const { root, payment } = await card();
	await walkToGive(root);
	press(one(root, 'button[part~="submit"]'));
	press(input(root, '.fee-decision input[type="checkbox"]'));
	expect(said(root)).toBe(copy.PAYMENT_PROBLEM);

	payment.pick('card');

	expect(one(root, '#payment-problem').hidden).toBe(true);
	expect(said(root)).toBe(`Total today is ${one(root, 'output.figure').textContent}.`);
});

it('refuses a press with no rail, and says so on the box and on the region', async () => {
	const { root } = await card();
	await walkToGive(root);

	press(one(root, 'button[part~="submit"]'));

	const box = one(root, '[part~="payment"]');
	expect(one(root, '#payment-problem').hidden).toBe(false);
	expect(one(root, '#payment-problem').textContent).toBe(copy.PAYMENT_PROBLEM);
	expect(box.getAttribute('aria-describedby')).toBe('payment-problem');
	expect(said(root)).toBe(copy.PAYMENT_PROBLEM);
	expect(document.activeElement).toBe(box);
});

it('takes the press once a rail is reported, and stays on the review screen while it works', async () => {
	const { root, payment } = await card();
	// a quote nothing settles, which is what a press in flight is.
	vi.stubGlobal(
		'fetch',
		vi.fn(() => new Promise<Response>(() => {}))
	);
	await walkToGive(root);
	payment.pick('card');

	press(one(root, 'button[part~="submit"]'));

	// a busy flow stays where it happened rather than dropping the donor onto a blank frame.
	expect(screen(root).className).toContain('step-give');
	expect(one(root, 'form.card-body').getAttribute('aria-busy')).toBe('true');
	expect(said(root)).toBe(copy.WORKING);
	expect(one(root, '#payment-problem').hidden).toBe(true);
});

// the widget is drawn on the details step, which is hidden by the time a held press waits on it, so
// a widget asking the donor to solve something is drawn again beside the press — outside the busy
// flag, which would have assistive technology hold back everything inside it.
it('draws a widget asking the donor beside a held press, and nowhere while no press is held', async () => {
	const { root, payment } = await card(CONFIG, {}, { mints: false });
	await walkToGive(root);
	payment.pick('card');
	const [details] = widget.drawn;

	act(() => {
		widget.asks();
	});
	expect(widget.drawn).toEqual([details]);

	press(one(root, 'button[part~="submit"]'));

	const beside = one(root, 'button[part~="submit"] + .challenge');
	expect(widget.drawn).toEqual([details, beside]);
	expect(beside.closest('[aria-busy="true"]')).toBeNull();
	expect(one(root, 'button[part~="submit"]').getAttribute('aria-busy')).toBe('true');
});

// press is held, busy, and sent with the token once it lands rather than sent without one.
it('holds a press made before the challenge answers, and sends it with the token that lands', async () => {
	const bodies: Record<string, unknown>[] = [];
	vi.stubGlobal(
		'fetch',
		vi.fn((_url: string, init?: RequestInit) => {
			bodies.push(JSON.parse(String(init?.body)));
			return new Promise<Response>(() => {});
		})
	);
	const { root, payment } = await card(CONFIG, {}, { mints: false });
	await walkToGive(root);
	payment.pick('card');

	press(one(root, 'button[part~="submit"]'));

	expect(bodies).toHaveLength(0);
	expect(screen(root).className).toContain('step-give');
	expect(one(root, 'form.card-body').getAttribute('aria-busy')).toBe('true');

	token('tok_late');

	expect(bodies).toHaveLength(1);
	expect(bodies[0]).toMatchObject({ turnstileToken: 'tok_late' });
});

it('emits only part names the element publishes, and no control anywhere is disabled', async () => {
	const { root, payment } = await card();
	const known = new Set<string>([...PART_NAMES, ...STATE_TOKENS, ...ROLE_TOKENS]);
	const names = new Set<string>();
	const collect = (): void => {
		for (const node of every(root, '[part]')) {
			const tokens = (node.getAttribute('part') ?? '').split(/\s+/).filter((one) => one !== '');
			const [name, ...rest] = tokens;
			if (name !== undefined) names.add(name);
			for (const token of tokens) expect(known.has(token)).toBe(true);
			// a state never spawns a name: the tokens past the first are the published state and role
			// vocabulary, never a thirteenth part.
			for (const token of rest) {
				expect([...STATE_TOKENS, ...ROLE_TOKENS] as readonly string[]).toContain(token);
			}
		}
		expect(every(root, '[disabled]')).toEqual([]);
	};

	collect();
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => {
			throw new Error('no network in this pool');
		})
	);
	await walkToGive(root);
	collect();
	payment.pick('card');
	await act(async () => {
		one(root, 'button[part~="submit"]').click();
	});
	// the failure takeover, which is the fourth screen and the one no numbered step draws.
	expect(one(root, 'section.takeover').hidden).toBe(false);
	collect();

	expect([...names].sort()).toEqual(
		[...names].filter((name) => (PART_NAMES as readonly string[]).includes(name)).sort()
	);
	expect(names.size).toBeGreaterThan(6);
});

// the controls the registry draws carry its classes: every action, every text box and the closed
// choices' boxes — the floating name pair included, so it stands at the address's height — and
// every box a donor ticks. the fee switch is the form's own and carries none. the card's outer root
// carries the registry theme, so the roles those classes read re-resolve against the brand scale
// declared on the same node.
//
// and ./page.css draws no rule that could move a registry box off the registry's height, while the
// tray's boxes, which the registry cannot draw, all take the page's copy of that height.
const PAGE_RULES = blocks(readFileSync(join(import.meta.dirname, 'page.css'), 'utf8'));

// every declaration that can move a box's drawn height: its own size, its block padding, its line
// and its type, and the width of its block edge.
const SIZES_A_BOX =
	/^(?:(?:min-|max-)?(?:height|block-size)|padding(?:-block(?:-start|-end)?|-top|-bottom)?|line-height|font(?:-size)?|border(?:-block(?:-start|-end)?|-top|-bottom)?(?:-width)?)$/;

/**
 * the last compound of each selector in a rule's list. a node matching the whole selector matches
 * its last compound, so asking the compound alone is the wider question: it holds without mounting
 * the page root and the layout ./page.css reads its ancestors off.
 */
function lastCompounds(list: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let start = 0;
	let piece = '';
	const close = () => {
		out.push(piece.slice(start).trim());
		piece = '';
		start = 0;
	};
	for (const char of list) {
		if (char === '(' || char === '[') depth += 1;
		if (char === ')' || char === ']') depth -= 1;
		if (depth === 0 && char === ',') {
			close();
			continue;
		}
		piece += char;
		if (depth === 0 && /[\s>+~]/.test(char)) start = piece.length;
	}
	close();
	return out.filter((one) => one !== '');
}

/** each ./page.css rule that reaches this node and sets something that sizes a box, as `selector { property }`. */
function pageRulesSizing(node: Element): string[] {
	return PAGE_RULES.flatMap(({ at, decls }) => {
		const rule = at.at(-1) ?? '';
		if (rule.startsWith('@')) return [];
		const sizing = Object.keys(decls).filter((property) => SIZES_A_BOX.test(property));
		if (sizing.length === 0) return [];
		return lastCompounds(rule).some((compound) => node.matches(compound))
			? [`${rule} { ${sizing.join(', ')} }`]
			: [];
	});
}

/** whether a ./page.css rule reaching this node gives it the page's copy of the registry field's height. */
function pageFieldHeight(node: Element): boolean {
	return PAGE_RULES.some(
		({ at, decls }) =>
			decls['min-block-size'] === 'var(--page-field-block)' &&
			lastCompounds(at.at(-1) ?? '').some((compound) => node.matches(compound))
	);
}

it('draws its controls with the registry’s classes, on the elements the element gives them', async () => {
	const { root, payment } = await card();
	const outer = root.firstElementChild;
	expect(outer?.hasAttribute('data-donate-root')).toBe(true);
	expect(outer?.getAttribute('data-theme')).toBe(CARD_THEME);

	const seen = { action: 0, field: 0, floating: 0, checkbox: 0, fee: 0, tray: 0 };
	const registryClasses = (node: HTMLElement): string[] =>
		[...node.classList].filter((name) => name.startsWith('ds-'));
	const collect = (): void => {
		for (const node of every(root, '[part~="action"]')) {
			// the employer ask's Send is the md press beside its Skip (`EmployerAskBlock` in ./takeover.tsx).
			expect(node.className, node.outerHTML).toBe(
				node.closest('.employer-actions') === null ? REGISTRY_CLASS.action : 'ds-btn ds-btn-primary'
			);
			seen.action += 1;
		}
		// the employer ask's Skip stands beside its Send at the registry's md press, and a pledge's
		// emailed instructions are the registry's secondary at the action's size, both of which the
		// registry draws (`[part~='action-quiet']` in packages/form/src/styles/parts.css).
		for (const node of every(root, '[part~="action-quiet"]')) {
			expect(registryClasses(node), node.outerHTML).toEqual(
				node.closest('.employer-actions') !== null
					? ['ds-btn', 'ds-btn-secondary']
					: node.matches('.foot > a')
						? ['ds-btn', 'ds-btn-secondary', 'ds-btn-lg']
						: []
			);
		}
		for (const node of every(root, '[part~="field"]')) {
			expect(node.className, node.outerHTML).toBe(REGISTRY_CLASS.field);
			expect(pageRulesSizing(node), node.outerHTML).toEqual([]);
			if (node.closest('.field-row.floating') !== null) seen.floating += 1;
			else seen.field += 1;
		}
		for (const node of every(root, '[part~="amount-option"], [part~="amount-input"]')) {
			expect(pageFieldHeight(node), node.outerHTML).toBe(true);
			seen.tray += 1;
		}
		for (const node of every(root, '[part~="checkbox"]')) {
			const fee = node.closest('.switch') !== null;
			if (fee) {
				expect(registryClasses(node), node.outerHTML).toEqual([]);
				seen.fee += 1;
			} else {
				expect(node.className, node.outerHTML).toBe(REGISTRY_CLASS.checkbox);
				seen.checkbox += 1;
			}
		}
	};

	collect();
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => {
			throw new Error('no network in this pool');
		})
	);
	await walkToGive(root);
	collect();
	payment.pick('card');
	await act(async () => {
		one(root, 'button[part~="submit"]').click();
	});
	expect(one(root, 'section.takeover').hidden).toBe(false);
	collect();

	// each kind was met, so no loop above passed over nothing.
	for (const [kind, count] of Object.entries(seen)) expect(count, kind).toBeGreaterThan(0);
});

// the hole this page had while its payment seam composed one processor: a deployment holding
// PayPal's keys and no card processor's served its own donation page with no way to pay on it.
it('draws a way to pay on a config that offers only PayPal’s rails', async () => {
	const { root } = await card({
		...CONFIG,
		providers: [{ name: 'paypal', publishableKey: 'live_client_id' }],
		paymentMethods: ['paypal']
	});
	await walkToGive(root);

	const box = one(root, '[part~="payment"]');
	expect(box.hidden).toBe(false);
	expect(box.querySelector('paypal-button')).not.toBeNull();
});

it('draws both processors’ boxes where a deployment holds both', async () => {
	const { root } = await card({
		...CONFIG,
		providers: [
			{ name: 'stripe', publishableKey: 'pk_test_spec' },
			{ name: 'paypal', publishableKey: 'live_client_id' }
		],
		paymentMethods: ['card', 'paypal']
	});
	await walkToGive(root);

	// one box on the card and a node inside it per processor, placed and ordered by the composer.
	const box = one(root, '[part~="payment"]');
	expect(box.children).toHaveLength(2);
	expect(box.querySelector('paypal-button')).not.toBeNull();
});

it('draws no header over a box listing one option, and names the box itself', async () => {
	const { root } = await card();
	await walkToGive(root);

	const box = one(root, '[part~="payment"]');
	expect(one(root, '#payment-heading').hidden).toBe(true);
	expect(box.getAttribute('aria-label')).toBe(copy.PAYMENT_DETAILS);
	expect(box.hasAttribute('aria-labelledby')).toBe(false);
});

// the sheet both surfaces share closes the gap on this pair by adjacency
// (`.aside:has(+ [part~='submit'])` in packages/form/src/styles/layout.css), so anything standing
// between the two leaves the line at the step's own rhythm between two blocks, reading as a third.
// the line names a receipt only when the served config promised one (`receipts` on FormConfig in
// @better-giving/form/v1). absent, it says no email will be sent.
it('stands the line saying where the receipt goes directly over the press', async () => {
	const { root } = await card({ ...CONFIG, receipts: true });
	await walkToGive(root);

	const line = one(root, 'section.step-give > p.aside');
	expect(line.hidden).toBe(false);
	expect(line.textContent).toBe('Receipt to donor@example.org');
	expect(line.nextElementSibling).toBe(one(root, 'button[part~="submit"]'));
});

it('says no email will be sent when the config promised no receipt', async () => {
	const { root } = await card();
	await walkToGive(root);

	const line = one(root, 'section.step-give > p.aside');
	expect(line.hidden).toBe(false);
	expect(line.textContent).toBe('No email will be sent.');
	expect(line.textContent).not.toContain('Receipt to');
	expect(line.nextElementSibling).toBe(one(root, 'button[part~="submit"]'));
});

it('heads a box listing a choice, and names the box by the header', async () => {
	const { root } = await card({ ...CONFIG, paymentMethods: ['card', 'ach'] });
	await walkToGive(root);

	const heading = one(root, '#payment-heading');
	const box = one(root, '[part~="payment"]');
	expect(heading.hidden).toBe(false);
	expect(heading.tagName).toBe('H3');
	expect(heading.getAttribute('part')).toBe('label');
	expect(heading.textContent).toBe(copy.PAYMENT_HEADING);
	expect(box.getAttribute('aria-labelledby')).toBe('payment-heading');
	expect(box.hasAttribute('aria-label')).toBe(false);
});

// the card starts its checkout in an effect, so an unprepared box is the server-rendered one: drawn
// here through the box alone rather than through a card that prepares itself on mount.
it('draws no header over a box that is not prepared, however many options it lists', () => {
	const host = document.createElement('div');
	document.body.appendChild(host);
	const mounted = createRoot(host);
	act(() => {
		mounted.render(
			<PaymentBox mount={createRef()} prepared={false} rows={2} words="" aside={false} />
		);
	});
	onTestFinished(() => {
		act(() => {
			mounted.unmount();
		});
		host.remove();
	});

	const box = one(host, '[part~="payment"]');
	expect(box.hidden).toBe(true);
	expect(one(host, '#payment-heading').hidden).toBe(true);
	expect(box.getAttribute('aria-label')).toBe(copy.PAYMENT_DETAILS);
	expect(box.hasAttribute('aria-labelledby')).toBe(false);
});

// the charge is different news from the mint for a donor who cannot see the spinner, and on which
// rail is different news again: the sentence is the one place this page says who is holding it.
it('names the rail in what it says out loud while the charge is in flight', async () => {
	const { root, payment } = await card();
	vi.stubGlobal(
		'fetch',
		vi.fn(
			async () =>
				new Response(
					// the figure the card is showing, answered back: a quote that moved lands on the
					// correction screen instead, which is a different sentence and a different test.
					JSON.stringify({ paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 }),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				)
		)
	);
	await walkToGive(root);
	payment.pick('card');

	await act(async () => {
		one(root, 'button[part~="submit"]').click();
		for (let at = 0; at < 6; at += 1) await Promise.resolve();
	});

	expect(said(root)).toBe('Confirming your gift with your card issuer.');
	expect(said(root)).toBe(copy.confirming('card'));
	// and not the bank's, which a card donor is never waiting on.
	expect(said(root)).not.toBe(copy.confirming('ach'));
});

// the donor is in their fund's window, which is the fund's own page rather than a request this card
// is waiting on: the card stays on the review step, is not busy, and keeps the fund's button standing
// — its window's endings are heard on that element, and a button taken down drops the approval.
it('stays on the review step, unbusied, with the fund’s button standing while its window is open', async () => {
	const { root } = await card(WITH_FUND);
	await walkToGive(root);

	const button = openFund(root);

	expect(screen(root).className).toContain('step-give');
	expect(one(root, 'form.card-body').hasAttribute('aria-busy')).toBe(false);
	expect(said(root)).toBe('');
	expect(root.querySelector(CHARIOT_TAG)).toBe(button);
});

// with the card's fields down and only a fund up, a repeating gift has no rail left but can still be
// made one-time: the review step offers that in place of a box with nothing in it, in the element's
// words (`oneTimeOfferWords` in packages/form/src/views.ts).
describe('a repeating gift no processor still up can take', () => {
	const OFFER =
		'This gift cannot be made monthly right now. You can make it a one-time gift instead.';

	/** the review step of a gift on `cadence`, on a form whose card fields then fail. */
	async function atReview(cadence: 1 | 2 | 3 = 2) {
		const reached = await card(WITH_FUND);
		press(one(reached.root, `.segment > label:nth-of-type(${cadence})`));
		await walkToGive(reached.root);
		reached.payment.fail();
		return reached;
	}

	const offer = (root: HTMLElement) => one(root, '.step-give .attention');
	const makeOneTime = (root: HTMLElement) => one(root, '.step-give .attention + [part~="action"]');
	const paymentGroup = (root: HTMLElement) =>
		one(root, '[part~="payment"]').closest('.group') as HTMLElement;

	it('offers the gift as one-time in place of the payment box, and draws no Donate', async () => {
		const { root } = await atReview();

		expect(screen(root).className).toContain('step-give');
		expect(offer(root).closest('[hidden]')).toBeNull();
		expect(offer(root).textContent).toBe(OFFER);
		expect(makeOneTime(root).textContent).toBe('Make it one-time');
		expect(makeOneTime(root).getAttribute('type')).toBe('button');
		expect(paymentGroup(root).hidden).toBe(true);
		expect(one(root, 'button[part~="submit"]').hidden).toBe(true);
		expect(said(root)).toBe(OFFER);
	});

	// the box the refusal was about is hidden by the offer, so the refusal has nothing left to name
	// and the offer is what the step is asking.
	it('says the offer where a press had been refused for the rail before it', async () => {
		const { root, payment } = await card(WITH_FUND);
		press(one(root, '.segment > label:nth-of-type(2)'));
		await walkToGive(root);
		press(one(root, 'button[part~="submit"]'));
		expect(said(root)).toBe(copy.PAYMENT_PROBLEM);

		payment.fail();

		expect(paymentGroup(root).hidden).toBe(true);
		expect(one(root, '#payment-problem').hidden).toBe(true);
		expect(said(root)).toBe(OFFER);
	});

	it('names a yearly gift’s cadence in the offer', async () => {
		const { root } = await atReview(3);

		expect(offer(root).textContent).toBe(
			'This gift cannot be made yearly right now. You can make it a one-time gift instead.'
		);
	});

	it('makes the gift one-time on the press, says so, and puts the caret on the payment box', async () => {
		const { root } = await atReview();
		expect(root.querySelector(CHARIOT_TAG)).toBeNull();

		press(makeOneTime(root));

		expect(screen(root).className).toContain('step-give');
		expect(one(root, '[part~="summary"] .row-label').textContent).toBe('One-time gift');
		expect(offer(root).closest('[hidden]')).not.toBeNull();
		expect(paymentGroup(root).hidden).toBe(false);
		expect(one(root, 'button[part~="submit"]').hidden).toBe(false);
		expect(said(root)).toBe('This is now a one-time gift.');
		expect(document.activeElement).toBe(one(root, '[part~="payment"]'));
		// the fund's rail, which takes a one-time gift only, is offered from this reading on.
		expect(root.querySelector(CHARIOT_TAG)).not.toBeNull();
	});

	it('offers nothing on a one-time gift', async () => {
		const { root } = await atReview(1);

		expect(offer(root).closest('[hidden]')).not.toBeNull();
		expect(paymentGroup(root).hidden).toBe(false);
		expect(one(root, 'button[part~="submit"]').hidden).toBe(false);
		expect(said(root)).not.toBe(OFFER);
	});

	// the offer arrives whenever the processors fail and nothing moves the caret to it, so the region
	// is its one channel — and a reading landing a moment later says nothing to replace it.
	it('keeps saying the offer through a reading that has nothing to say', async () => {
		const { root } = await atReview();
		expect(said(root)).toBe(OFFER);

		token('tok_from_the_widget');

		expect(said(root)).toBe(OFFER);
	});

	it('stops saying the offer once the donor goes back a step', async () => {
		const { root } = await atReview();
		expect(said(root)).toBe(OFFER);

		press(every(root, '.step-give .step-dot')[1] as HTMLElement);

		expect(screen(root).className).toContain('step-details');
		expect(said(root)).toBe('');
	});

	// the press hands the provider's fields a new cadence, and the widget and the provider report on
	// their own schedule — a reading that can land as the sentence is said, with nothing of its own.
	it('keeps saying the gift is one-time through a reading that has nothing to say', async () => {
		const { root } = await atReview();
		press(makeOneTime(root));
		expect(said(root)).toBe('This is now a one-time gift.');

		token('tok_from_the_widget');

		expect(said(root)).toBe('This is now a one-time gift.');
	});

	it('stops saying the gift is one-time once the donor goes back a step', async () => {
		const { root } = await atReview();
		press(makeOneTime(root));
		expect(said(root)).toBe('This is now a one-time gift.');

		press(every(root, '.step-give .step-dot')[1] as HTMLElement);

		expect(screen(root).className).toContain('step-details');
		expect(said(root)).toBe('');
	});
});

// the donor may change the amount inside the fund's window, and the grant is recorded from what the
// fund approved — so the ending states the server's figures, not the ones the review step showed.
it('states the granted figures on the ending, not the ones the form showed', async () => {
	const { root } = await card(WITH_FUND);
	vi.stubGlobal(
		'fetch',
		vi.fn(
			async () =>
				new Response(JSON.stringify({ paymentToken: 'grant_1', feeMinor: 200, totalMinor: 5200 }), {
					status: 200,
					headers: { 'content-type': 'application/json' }
				})
		)
	);
	await walkToGive(root);
	expect(one(root, '.row.total .figure').textContent).not.toBe('$52.00');

	const button = openFund(root);
	await act(async () => {
		button.dispatchEvent(
			new CustomEvent('CHARIOT_SUCCESS', {
				detail: { workflowSessionId: 'wfs_1', grantIntent: { amount: 5200 } }
			})
		);
		for (let at = 0; at < 20; at += 1) await Promise.resolve();
	});

	const ending = screen(root);
	expect(ending.className).toContain('takeover');
	expect(one(ending, 'h2').textContent).toBe(copy.PROCESSING_HEADING);
	expect(one(ending, '.row:not(.fee):not(.total) .figure').textContent).toBe('$50.00');
	expect(one(ending, '.row.fee .figure').textContent).toBe('+ $2.00');
	expect(one(ending, '.row.total .figure').textContent).toBe('$52.00');
	expect(one(ending, '.row.total .row-label').textContent).toBe('Grant requested');
	expect(one(ending, '.prose').textContent).toContain('Your fund has your grant request');
	expect(one(ending, '.prose').textContent).not.toContain('charge');
});

// one takeover giving way to another is no screen change, and it can take the control holding the
// caret with it: Give and Authorize go to a wait that paints no primary.
describe('where the caret goes when one takeover replaces another', () => {
	// through the screen the card shows rather than the takeover's class, so a renamed class leaves
	// these specs reading the same elements and only the card's section ref decides the outcome.
	function takeoverHeading(root: HTMLElement): HTMLElement {
		return one(screen(root), ':scope > h2');
	}

	function takeoverPrimary(root: HTMLElement): HTMLElement {
		return one(screen(root), ':scope > button[part~="action"]');
	}

	/** the deployment's quote endpoint, answering every request with `body`. */
	function quoting(body: unknown): void {
		vi.stubGlobal(
			'fetch',
			vi.fn(
				async () =>
					new Response(JSON.stringify(body), {
						status: 200,
						headers: { 'content-type': 'application/json' }
					})
			)
		);
	}

	/** a control pressed from the keyboard, so the caret starts on it. */
	async function pressHeld(node: HTMLElement): Promise<void> {
		await act(async () => {
			node.focus();
			node.click();
			for (let at = 0; at < 20; at += 1) await Promise.resolve();
		});
	}

	/** the review step of a card gift, with Donate pressed from the keyboard. */
	async function donated(quote: unknown, answers: Answers = {}) {
		quoting(quote);
		const { root, payment } = await card(CONFIG, answers);
		await walkToGive(root);
		payment.pick('card');
		await pressHeld(one(root, 'button[part~="submit"]'));
		return root;
	}

	// a figure other than the one the review step shows, which is what lands on the correction.
	const MOVED = { paymentToken: 'pi_1_secret_x', feeMinor: 200, totalMinor: 2700 };
	const MANDATE = {
		paymentToken: 'pi_1_secret_x',
		feeMinor: 106,
		totalMinor: 2606,
		mandate: { text: 'By clicking, you authorize the debit of your account.' }
	};

	it('lands on the heading when Give on the correction screen hands the card to the wait', async () => {
		const root = await donated(MOVED);
		expect(takeoverHeading(root).textContent).toBe(copy.CORRECTION_HEADING);

		await pressHeld(takeoverPrimary(root));

		expect(takeoverHeading(root).textContent).toBe(copy.CONFIRMING_HEADING);
		expect(one(screen(root), '.prose').textContent).toBe(copy.CONFIRMING_BODY);
		expect(takeoverPrimary(root).hidden).toBe(true);
		expect(document.activeElement).toBe(takeoverHeading(root));
	});

	it('lands on the heading when Authorize on the mandate hands the card to the wait', async () => {
		const root = await donated(MANDATE);
		expect(takeoverHeading(root).textContent).toBe(copy.MANDATE_HEADING);

		await pressHeld(takeoverPrimary(root));

		expect(takeoverHeading(root).textContent).toBe(copy.CONFIRMING_HEADING);
		expect(one(screen(root), '.prose').textContent).toBe(copy.CONFIRMING_BODY);
		expect(takeoverPrimary(root).hidden).toBe(true);
		expect(document.activeElement).toBe(takeoverHeading(root));
	});

	// after Give the wait has put the caret on the heading, and a heading's words replaced under a
	// caret already on it are read by nobody unless the region reads them.
	it('says a heading replaced under the caret once, in its own words', async () => {
		let settle: (result: unknown) => void = () => {};
		const root = await donated(MOVED, {
			confirm: () =>
				new Promise((resolve) => {
					settle = resolve;
				})
		});
		await pressHeld(takeoverPrimary(root));
		const heading = takeoverHeading(root);
		expect(document.activeElement).toBe(heading);
		expect(said(root)).toBe(copy.confirming('card'));

		await act(async () => {
			settle({ paymentIntent: { status: 'processing' } });
			for (let at = 0; at < 20; at += 1) await Promise.resolve();
		});

		expect(heading.textContent).toBe(copy.PROCESSING_HEADING);
		expect(document.activeElement).toBe(heading);
		expect(said(root)).toBe(`${copy.PROCESSING_HEADING}.`);
	});

	// straight from the review step the caret arrives on the heading, and arriving reads it: the
	// region saying the same words again is the heading twice.
	it('leaves the heading to the caret that arrives on it', async () => {
		const root = await donated(
			{ paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 },
			{ confirm: async () => ({ paymentIntent: { status: 'processing' } }) }
		);

		expect(takeoverHeading(root).textContent).toBe(copy.PROCESSING_HEADING);
		expect(document.activeElement).toBe(takeoverHeading(root));
		expect(said(root)).toBe('');
	});

	// the flow closes the verification window on its own clock, under the caret the arrival put on
	// the heading: focusing the node that holds focus says nothing, so the region says the new words.
	it('says the window closing to a donor whose caret is on the heading', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		onTestFinished(() => {
			vi.useRealTimers();
		});
		const root = await donated(
			{ paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 },
			{
				confirm: async () => ({
					paymentIntent: {
						status: 'requires_action',
						next_action: { type: 'verify_with_microdeposits' }
					}
				})
			}
		);
		const heading = takeoverHeading(root);
		expect(heading.textContent).toBe(copy.VERIFY_HEADING);
		expect(document.activeElement).toBe(heading);
		expect(said(root)).toBe('');

		await act(async () => {
			await vi.advanceTimersByTimeAsync(MICRODEPOSIT_WINDOW_MS);
		});

		expect(heading.textContent).toBe(copy.EXPIRED_HEADING);
		expect(document.activeElement).toBe(heading);
		expect(said(root)).toBe(`${copy.EXPIRED_HEADING}.`);
	});

	// back to start remounts the card, which takes the pressed control with it; the new card's first
	// step is where the caret was, so it lands on that step's heading rather than on the page body.
	it('lands on the first step’s heading when Back to start rebuilds the card under the caret', async () => {
		const root = await donated(
			{ paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 },
			{ confirm: async () => ({ paymentIntent: { status: 'succeeded' } }) }
		);
		expect(takeoverHeading(root).textContent).toBe(copy.SUCCESS_HEADING);
		const back = every(screen(root), 'button').find(
			(button) => button.textContent === copy.BACK_TO_START
		);
		if (back === undefined) throw new Error('the ending drew no way back to the start');

		await pressHeld(back);

		const heading = one(screen(root), 'h2');
		expect(heading.textContent).toBe(copy.STEP_HEADINGS[0]);
		expect(document.activeElement).toBe(heading);
	});

	// a click that leaves the caret on the host page — Safari on macOS focuses no button on a click —
	// is a restart the caret was never in, so the rebuilt card leaves it where it is.
	it('leaves the caret on the host page when Back to start is pressed from outside the card', async () => {
		const root = await donated(
			{ paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 },
			{ confirm: async () => ({ paymentIntent: { status: 'succeeded' } }) }
		);
		const back = every(screen(root), 'button').find(
			(button) => button.textContent === copy.BACK_TO_START
		);
		if (back === undefined) throw new Error('the ending drew no way back to the start');
		const elsewhere = document.createElement('button');
		document.body.appendChild(elsewhere);
		onTestFinished(() => {
			elsewhere.remove();
		});
		elsewhere.focus();

		press(back);

		expect(one(screen(root), 'h2').textContent).toBe(copy.STEP_HEADINGS[0]);
		expect(document.activeElement).toBe(elsewhere);
	});

	// the card's own first paint is no screen change: a donor tabbing through the host page keeps
	// their place while the card loads.
	it('takes no focus on a first load with the caret elsewhere on the page', async () => {
		const elsewhere = document.createElement('button');
		document.body.appendChild(elsewhere);
		onTestFinished(() => {
			elsewhere.remove();
		});
		elsewhere.focus();

		await card();

		expect(document.activeElement).toBe(elsewhere);
	});

	// a resume boots onto a takeover and is replaced by its outcome a moment later, with the caret
	// wherever the page left it.
	it('takes no focus when a resume’s outcome replaces the takeover it booted onto', async () => {
		const elsewhere = document.createElement('button');
		document.body.appendChild(elsewhere);
		onTestFinished(() => {
			elsewhere.remove();
		});
		elsewhere.focus();
		window.history.replaceState(
			null,
			'',
			`?bg_donate_form=${CONFIG.formId}&payment_intent_client_secret=pi_1_secret_x`
		);
		let answer: () => void = () => {};
		const { root } = await card(CONFIG, {
			retrieve: () =>
				new Promise((resolve) => {
					answer = () => resolve({ paymentIntent: { status: 'succeeded' } });
				})
		});
		expect(takeoverHeading(root).textContent).toBe(copy.RESUMING_HEADING);
		expect(document.activeElement).toBe(elsewhere);

		await act(async () => {
			answer();
			for (let at = 0; at < 20; at += 1) await Promise.resolve();
		});

		expect(takeoverHeading(root).textContent).toBe(copy.SUCCESS_HEADING);
		expect(document.activeElement).toBe(elsewhere);
	});

	// nothing moves the caret onto a heading it is not near, so the region is what tells a donor
	// elsewhere on the page that the screen changed.
	it('says the heading a resume’s outcome replaces the takeover with, to a caret outside it', async () => {
		const elsewhere = document.createElement('button');
		document.body.appendChild(elsewhere);
		onTestFinished(() => {
			elsewhere.remove();
		});
		elsewhere.focus();
		window.history.replaceState(
			null,
			'',
			`?bg_donate_form=${CONFIG.formId}&payment_intent_client_secret=pi_1_secret_x`
		);
		let answer: () => void = () => {};
		const { root } = await card(CONFIG, {
			retrieve: () =>
				new Promise((resolve) => {
					answer = () => resolve({ paymentIntent: { status: 'processing' } });
				})
		});
		expect(takeoverHeading(root).textContent).toBe(copy.RESUMING_HEADING);

		await act(async () => {
			answer();
			for (let at = 0; at < 20; at += 1) await Promise.resolve();
		});

		expect(takeoverHeading(root).textContent).toBe(copy.PROCESSING_HEADING);
		expect(document.activeElement).toBe(elsewhere);
		expect(said(root)).toBe(`${copy.PROCESSING_HEADING}.`);
	});

	// the claim scrubs the url, so a second run of the effect that claimed it again would find nothing
	// and boot the donor back from their bank onto an empty amount step.
	it('resumes the gift a donor came back to under strict mode', async () => {
		window.history.replaceState(
			null,
			'',
			`?bg_donate_form=${CONFIG.formId}&payment_intent_client_secret=pi_1_secret_x`
		);
		const { root } = await card(
			CONFIG,
			{ retrieve: () => new Promise(() => {}) },
			{ strict: true }
		);
		expect(takeoverHeading(root).textContent).toBe(copy.RESUMING_HEADING);
	});
});

// the route reads the stamp off the request and the card draws a resume from its first paint: the
// token is claimed only once the live flow starts, and a donor back from their bank must not be
// shown the empty donation form in between, nor lose a caret they put on the page before then.
describe('a resume drawn before the flow starts', () => {
	const SEAMS = {
		payment: {
			stripe: {
				load: paymentProvider({ retrieve: () => new Promise(() => {}) }).load,
				delay: () => () => {}
			},
			paypal: { load: paypalProvider().load, delay: () => () => {} },
			chariot: { load: async () => true, delay: () => () => {} }
		},
		challenge: challengeSeams({ mints: true })
	};

	/** the card's server markup, standing in a host on the page the way a document request leaves it. */
	function served(
		resuming: boolean | undefined,
		opening?: DonateCardProps['opening']
	): HTMLElement {
		const host = document.createElement('div');
		host.innerHTML = renderToString(
			resuming === undefined ? (
				<DonateCard config={CONFIG} seams={SEAMS} />
			) : (
				<DonateCard
					config={CONFIG}
					seams={SEAMS}
					resuming={resuming}
					{...(opening === undefined ? {} : { opening })}
				/>
			)
		);
		document.body.appendChild(host);
		onTestFinished(() => {
			host.remove();
		});
		return host;
	}

	/**
	 * that markup hydrated, with every screen the card showed on the way recorded, and every sentence
	 * the region held on the way, however briefly.
	 *
	 * a sentence is read off what replaced it — the old value a text edit carries, or the text node a
	 * write took out — because several commits land between two deliveries of the observer, and the
	 * region's text by then is only the last of them.
	 */
	async function hydrated(
		host: HTMLElement,
		resuming: boolean,
		opening?: DonateCardProps['opening']
	) {
		const shownOnTheWay: string[] = [];
		const watch = new MutationObserver(() => {
			const open = every(host, 'section.step').filter((section) => !section.hidden);
			shownOnTheWay.push(open.map((section) => section.className).join(' + '));
		});
		watch.observe(host, { attributes: true, attributeFilter: ['hidden'], subtree: true });
		const region = one(host, '[role="status"]');
		const replaced: string[] = [];
		const take = (records: MutationRecord[]) => {
			for (const record of records) {
				if (record.type === 'characterData') replaced.push(record.oldValue ?? '');
				for (const node of record.removedNodes) replaced.push(node.textContent ?? '');
			}
		};
		const hear = new MutationObserver(take);
		hear.observe(region, {
			childList: true,
			characterData: true,
			characterDataOldValue: true,
			subtree: true
		});
		onTestFinished(() => hear.disconnect());
		/** every sentence the region has held since before hydration, in order. */
		const spoken = () => {
			take(hear.takeRecords());
			return [...replaced, region.textContent ?? ''].filter((words) => words !== '');
		};
		const recovered: unknown[] = [];
		let mounted: ReturnType<typeof hydrateRoot> | null = null;
		act(() => {
			mounted = hydrateRoot(
				host,
				<StrictMode>
					<DonateCard
						config={CONFIG}
						seams={SEAMS}
						resuming={resuming}
						{...(opening === undefined ? {} : { opening })}
					/>
				</StrictMode>,
				{ onRecoverableError: (error) => recovered.push(error) }
			);
		});
		onTestFinished(() => {
			act(() => {
				mounted?.unmount();
			});
		});
		await act(async () => {
			for (let at = 0; at < 4; at += 1) await Promise.resolve();
		});
		watch.disconnect();
		return { shownOnTheWay, recovered, spoken };
	}

	it('draws the resume’s takeover in the server render rather than the amount step', () => {
		const host = served(true);

		expect(screen(host).classList.contains('takeover')).toBe(true);
		expect(one(screen(host), ':scope > h2').textContent).toBe(copy.RESUMING_HEADING);
	});

	it('draws the amount step in the server render when the page is no resume', () => {
		for (const resuming of [undefined, false]) {
			const host = served(resuming);

			expect(one(screen(host), 'h2').textContent).toBe(copy.STEP_HEADINGS[0]);
		}
	});

	it('keeps the takeover and a caret placed in it through hydration and the claim', async () => {
		window.history.replaceState(
			null,
			'',
			`?bg_donate_form=${CONFIG.formId}&payment_intent_client_secret=pi_1_secret_x`
		);
		const host = served(true);
		const heading = one(screen(host), ':scope > h2');
		heading.focus();
		expect(document.activeElement).toBe(heading);

		const { shownOnTheWay, recovered } = await hydrated(host, true);

		expect(recovered).toEqual([]);
		expect(shownOnTheWay.filter((open) => open !== 'step takeover')).toEqual([]);
		expect(screen(host)).toBe(heading.parentElement);
		expect(heading.textContent).toBe(copy.RESUMING_HEADING);
		expect(document.activeElement).toBe(heading);
		// the claim was made: the token is off the url, so the takeover is the live flow's own.
		expect(window.location.search).toBe('');
	});

	// a host router or a parameter-stripping script can take the token and leave the stamp, and the
	// live flow then has nothing to resume: the donor is given the form rather than a wait that never
	// ends.
	it('hands the donor the amount step where the stamped return arrived with no token', async () => {
		window.history.replaceState(null, '', `?bg_donate_form=${CONFIG.formId}`);
		const host = served(true);

		const { spoken } = await hydrated(host, true);

		expect(one(screen(host), 'h2').textContent).toBe(copy.STEP_HEADINGS[0]);
		// the resume's wait the first paint drew is no news: the flow behind it never started.
		expect(spoken()).toEqual([]);
	});

	// the takeover the donor was told about is gone, so the caret is put on the heading of the step
	// that replaced it, and arriving there reads it: the region saying it too is the heading twice.
	it('puts the caret on the amount step’s heading where the stamped return had no token', async () => {
		window.history.replaceState(null, '', `?bg_donate_form=${CONFIG.formId}`);
		const host = served(true);
		const held = one(screen(host), ':scope > h2');
		held.focus();

		const { spoken } = await hydrated(host, true);

		const heading = one(screen(host), 'h2');
		expect(heading.textContent).toBe(copy.STEP_HEADINGS[0]);
		expect(document.activeElement).toBe(heading);
		// on the way as well as at the end: focus or region, never both.
		expect(spoken()).toEqual([]);
	});

	it('puts the caret on the amount step’s heading from the page body', async () => {
		window.history.replaceState(null, '', `?bg_donate_form=${CONFIG.formId}`);
		const host = served(true);
		expect(document.activeElement).toBe(document.body);

		const { spoken } = await hydrated(host, true);

		expect(document.activeElement).toBe(one(screen(host), 'h2'));
		expect(spoken()).toEqual([]);
	});

	// a caret the donor put on the host page is theirs, so the region is what tells them the screen
	// changed.
	it('says the amount step to a caret on the host page, and leaves the caret there', async () => {
		window.history.replaceState(null, '', `?bg_donate_form=${CONFIG.formId}`);
		const host = served(true);
		const elsewhere = document.createElement('button');
		document.body.appendChild(elsewhere);
		onTestFinished(() => {
			elsewhere.remove();
		});
		elsewhere.focus();

		const { spoken } = await hydrated(host, true);

		expect(one(screen(host), 'h2').textContent).toBe(copy.STEP_HEADINGS[0]);
		expect(document.activeElement).toBe(elsewhere);
		expect(said(host)).toBe(`${copy.STEP_HEADINGS[0]}.`);
		expect(spoken()).toEqual([`${copy.STEP_HEADINGS[0]}.`]);
	});

	// the press chose no sentence for the region — the note's refusal is on the box the caret is sent
	// to — so the step it was handed is not said a second time beside it.
	it('says the amount step no second time on a Continue refused for the note alone', async () => {
		window.history.replaceState(null, '', `?bg_donate_form=${CONFIG.formId}`);
		const host = served(true);
		const elsewhere = document.createElement('button');
		document.body.appendChild(elsewhere);
		onTestFinished(() => {
			elsewhere.remove();
		});
		elsewhere.focus();
		await hydrated(host, true);
		expect(said(host)).toBe(`${copy.STEP_HEADINGS[0]}.`);
		press(one(host, '.tiles > label:nth-of-type(2)'));
		press(input(host, '.disclosure.note input[type="checkbox"]'));

		press(one(host, CONTINUE));
		await settled();

		expect(one(screen(host), 'h2').textContent).toBe(copy.STEP_HEADINGS[0]);
		expect(one(host, '#note-problem').hidden).toBe(false);
		expect(said(host)).toBe('');
		await saidAgainAfterSettling(host);
	});

	// a page's opening is where a fresh card starts, and a return from the donor's bank is no fresh
	// card: the checking screen is drawn whatever the page asked for.
	it('draws the resume’s takeover over a page’s opening, server and hydration alike', async () => {
		window.history.replaceState(
			null,
			'',
			`?bg_donate_form=${CONFIG.formId}&payment_intent_client_secret=pi_1_secret_x`
		);
		const opening = { monthly: true, dedication: true };
		const host = served(true, opening);

		expect(screen(host).classList.contains('takeover')).toBe(true);
		expect(one(screen(host), ':scope > h2').textContent).toBe(copy.RESUMING_HEADING);

		const { shownOnTheWay, recovered } = await hydrated(host, true, opening);

		expect(recovered).toEqual([]);
		expect(shownOnTheWay.filter((open) => open !== 'step takeover')).toEqual([]);
		expect(one(screen(host), ':scope > h2').textContent).toBe(copy.RESUMING_HEADING);
	});

	it('hands back the page’s opening where the stamped return arrived with no token', async () => {
		window.history.replaceState(null, '', `?bg_donate_form=${CONFIG.formId}`);
		const host = served(true, { monthly: true });

		await hydrated(host, true, { monthly: true });

		expect(one(screen(host), 'h2').textContent).toBe(copy.STEP_HEADINGS[0]);
		expect(
			[...host.querySelectorAll('.segment input[type="radio"]')]
				.filter((box) => box instanceof HTMLInputElement && box.checked)
				.map((box) => box.getAttribute('value'))
		).toEqual(['monthly']);
	});
});

/** the unit pill on the How much line. */
const pill = (root: HTMLElement) => one(root, '.amount-head > button');

/** the What you give panel the pill opens, in its own root beside the pill. */
function unitPanel(root: HTMLElement): ShadowRoot {
	const host = every(root, '.amount-head > *').find((node) =>
		node.shadowRoot?.querySelector('[role="dialog"]')
	);
	if (host?.shadowRoot == null) throw new Error('the card mounted no unit panel');
	return host.shadowRoot;
}

/** whether the card is showing its first step. */
const onFirstStep = (root: HTMLElement) => screen(root).querySelector('.amount-head') !== null;

/** a frame, which is when the panel's machine hands the caret back after a pick. */
async function frame(): Promise<void> {
	await act(() => new Promise<void>((settle) => requestAnimationFrame(() => settle())));
}

/** the donor opening the panel and picking the row keyed `value` (`unitKey` in @better-giving/form/unit). */
async function give(root: HTMLElement, value: string): Promise<void> {
	press(pill(root));
	await act(async () => {});
	const option = unitPanel(root).querySelector<HTMLElement>(
		`[role="option"][data-value="${value}"]`
	);
	if (option === null) throw new Error(`no ${value} in the unit panel`);
	press(option);
	await frame();
}

/** the one box a coin amount or a share count is typed in. */
const quantity = (root: HTMLElement) => input(root, '#quantity-entry');

/** past the estimate's debounce (`ESTIMATE_DEBOUNCE_MS` in @better-giving/form/machine) and its answer. */
async function priced(): Promise<void> {
	await act(() => new Promise<void>((settle) => setTimeout(settle, ESTIMATE_DEBOUNCE_MS + 20)));
}

/** the details step given and pressed on, from a first step already decided. */
async function throughDetails(root: HTMLElement): Promise<void> {
	press(one(root, CONTINUE));
	await act(async () => {
		for (let at = 0; at < 4; at += 1) await Promise.resolve();
	});
	type(input(root, '#email'), 'donor@example.org');
	type(input(root, '#first-name'), 'Ada');
	type(input(root, '#last-name'), 'Lovelace');
	await act(async () => {
		one(root, CONTINUE).click();
		for (let at = 0; at < 20; at += 1) await Promise.resolve();
	});
}

/** the review step's one press, which a coin gift's address is minted from. */
async function throughReview(root: HTMLElement): Promise<void> {
	await act(async () => {
		one(root, CONTINUE).click();
		for (let at = 0; at < 20; at += 1) await Promise.resolve();
	});
}

/** every section the card shows from here on, in the order it shows them. */
function watchScreens(root: HTMLElement): string[] {
	const shown: string[] = [];
	const watch = new MutationObserver(() => {
		const name = every(root, 'section.step')
			.filter((section) => !section.hidden)
			.map((section) => section.className)
			.join(' ');
		if (shown.at(-1) !== name) shown.push(name);
	});
	watch.observe(root, { attributes: true, subtree: true, attributeFilter: ['hidden'] });
	onTestFinished(() => watch.disconnect());
	return shown;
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
		paymentMethods: ['card', 'ach', 'crypto', 'stock']
	};

	/** a saved stock pledge as the endpoint answers it, less the id the save was sent under. */
	type StockPledge = Omit<Extract<Pledge, { method: 'stock' }>, 'id'>;

	/**
	 * the deployment's reads the first step makes: the estimate prices a coin amount at $482.10, the
	 * ticker search finds Apple, and a stock pledge's save answers `pledge` under the id it was sent.
	 */
	function deployment(pledge: StockPledge | null = null) {
		const asked = { tickers: [] as string[], saves: [] as unknown[] };
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string, init?: RequestInit) => {
				if (init?.method === 'POST') {
					const body = JSON.parse(String(init.body)) as { pledgeId: string };
					asked.saves.push(body);
					return Response.json({
						paymentToken: body.pledgeId,
						feeMinor: 0,
						totalMinor: 0,
						pledge: { ...pledge, id: body.pledgeId }
					});
				}
				if (url.includes('/estimate?')) return Response.json({ estimateMinor: 48_210 });
				if (url.includes('/tickers?')) {
					asked.tickers.push(url);
					return Response.json([{ symbol: 'AAPL', name: 'Apple Inc.' }]);
				}
				return Response.json({ state: 'waiting' });
			})
		);
		return asked;
	}

	/** the image each disc in the pill draws, in the order they stack. */
	const discs = (root: HTMLElement) =>
		every(pill(root), '.ds-avatar-group > .ds-avatar').map(
			(disc) => disc.querySelector('img')?.getAttribute('src') ?? ''
		);

	/**
	 * a card on the everything deployment, or `config`, with AAPL picked, as a donor searches for it;
	 * `mints` as `card` takes it.
	 */
	async function giveStock(
		pledge: StockPledge | null = null,
		config: FormConfig = WITH_EVERYTHING,
		answers: Answers = {},
		mints = true
	) {
		const asked = deployment(pledge);
		const { root } = await card(config, answers, { mints });
		await pickApple(root);
		return { root, asked };
	}

	/** AAPL picked from the pill's panel, as a donor searches for it. */
	async function pickApple(root: HTMLElement): Promise<void> {
		press(pill(root));
		await act(async () => {});
		const box = unitPanel(root).querySelector('[role="combobox"]') as HTMLInputElement;
		type(box, 'aa');
		await act(() => new Promise<void>((settle) => setTimeout(settle, TICKER_DEBOUNCE_MS + 20)));
		const row = unitPanel(root).querySelector<HTMLElement>(
			'[role="option"][data-value="stock:AAPL"]'
		);
		if (row === null) throw new Error('no AAPL in the unit panel');
		press(row);
		await frame();
	}

	it('draws the unit as plain text where the deployment offers its currency alone', async () => {
		const { root } = await card();
		const head = one(root, '.amount-head');

		expect(head.querySelector('button')).toBeNull();
		expect(head.querySelector('[role="button"]')).toBeNull();
		expect(head.querySelector('.unit-text')?.textContent).toBe('USD');
		expect(head.querySelector('#amount-label')?.textContent).toBe(copy.HOW_MUCH);
		expect(every(root, '.amount-head > *')).toHaveLength(2);
	});

	it('draws a pill naming the currency and only the other kinds the deployment takes', async () => {
		deployment();
		const crypto = await card(WITH_CRYPTO);
		const button = pill(crypto.root);

		expect(button.getAttribute('type')).toBe('button');
		expect(button.className).toBe('unit-pill');
		expect(button.getAttribute('aria-haspopup')).toBe('dialog');
		expect(button.getAttribute('aria-expanded')).toBe('false');
		expect(button.getAttribute('aria-label')).toBe(
			unitPill(WITH_CRYPTO, { coin: true, stock: false }, undefined).name
		);
		expect(button.querySelector('.unit-code')?.textContent).toBe('USD');
		expect(button.querySelector('.ds-avatar-group')?.getAttribute('aria-hidden')).toBe('true');
		expect(
			every(button, '.ds-avatar').every((disc) => disc.classList.contains('ds-avatar-xs'))
		).toBe(true);
		expect(button.querySelector('svg')).toBeNull();
		expect(discs(crypto.root)).toEqual([FLAG_SRC.us, 'https://processor.example/btc.svg']);

		const everything = await card(WITH_EVERYTHING);
		expect(pill(everything.root).getAttribute('aria-label')).toBe(
			unitPill(WITH_EVERYTHING, { coin: true, stock: true }, undefined).name
		);
		expect(discs(everything.root)).toEqual([
			FLAG_SRC.us,
			'https://processor.example/btc.svg',
			APPLE_SRC
		]);
	});

	// the panel's host stands beside the pill in the How much line, and the line lays its words at the
	// start and the pill at the end (`.amount-head` in packages/form/src/styles/layout.css). the host
	// is a box of its own only if something in it is in the line's flow: its shadow sheet takes the host
	// itself out (`:host { display: contents }` in packages/form/src/styles/units.css), and all it holds
	// is the panel, which stands in the top layer. what the line then lays out is not computed here.
	it('mounts the panel beside the pill with nothing of its own in the line’s flow', async () => {
		deployment();
		const { root } = await card(WITH_CRYPTO);
		const line = [...one(root, '.amount-head').children];

		expect(line).toHaveLength(3);
		expect(line[1]).toBe(pill(root));
		const host = line[2] as HTMLElement;
		expect(host.childNodes).toHaveLength(0);
		const held = [...(host.shadowRoot?.children ?? [])];
		expect(held).toHaveLength(1);
		expect(held[0]?.getAttribute('popover')).toBe('manual');
		expect(held[0]?.getAttribute('role')).toBe('dialog');
		expect(held[0]?.getAttribute('aria-label')).toBe(UNIT_PANEL_NAME);
	});

	it('opens the panel from the pill, and puts the caret back on the pill after a pick', async () => {
		deployment();
		const { root } = await card(WITH_CRYPTO);

		press(pill(root));
		await act(async () => {});
		expect(pill(root).getAttribute('aria-expanded')).toBe('true');
		expect(unitPanel(root).activeElement).toBe(unitPanel(root).querySelector('[role="combobox"]'));
		let focused = 0;
		pill(root).addEventListener('focus', () => {
			focused += 1;
		});

		press(unitPanel(root).querySelector('[role="option"][data-value="coin:btc"]') as HTMLElement);
		await act(async () => {});

		expect(pill(root).getAttribute('aria-expanded')).toBe('false');
		expect(pill(root).getAttribute('aria-label')).toBe('Crypto: BTC');
		expect(pill(root).querySelector('.unit-code')?.textContent).toBe('BTC');
		expect(discs(root)).toEqual(['https://processor.example/btc.svg']);
		expect(focused).toBe(1);
	});

	it('closes the panel on a second press of the pill', async () => {
		deployment();
		const { root } = await card(WITH_CRYPTO);
		press(pill(root));
		await act(async () => {});

		press(pill(root));

		expect(pill(root).getAttribute('aria-expanded')).toBe('false');
		expect(pill(root).getAttribute('aria-label')).toBe('Currency: USD. Also crypto');
	});

	it('keeps the tiles and Other for the currency, and no box for a quantity', async () => {
		deployment();
		const { root } = await card(WITH_CRYPTO);

		expect(every(root, '.tiles > label').at(-1)?.textContent).toBe(copy.OTHER);
		expect(root.querySelector('#quantity-entry')).toBeNull();
	});

	// the pill is in the server render, so its logo can fail before React hears an `error` event.
	it('drops a coin logo that failed before the card hydrated', async () => {
		deployment();
		const element = <DonateCard config={WITH_CRYPTO} seams={seamsOver(paymentProvider())} />;
		const host = document.createElement('div');
		host.innerHTML = renderToString(element);
		document.body.appendChild(host);
		// the image broke before the script ran: no `error` event reaches React, and `decode()` rejects.
		vi.spyOn(HTMLImageElement.prototype, 'decode').mockImplementation(function (
			this: HTMLImageElement
		) {
			return this.getAttribute('src')?.endsWith('btc.svg') === true
				? Promise.reject(new DOMException('broken', 'EncodingError'))
				: Promise.resolve();
		});
		const mounted = await act(async () => hydrateRoot(host, element));
		onTestFinished(() => {
			act(() => mounted.unmount());
			host.remove();
		});
		await act(async () => {});

		expect(discs(host)).toEqual([FLAG_SRC.us]);
	});

	it('takes a coin amount in one box named Amount, its dollar value in the box before the unit', async () => {
		deployment();
		const { root } = await card(WITH_CRYPTO);
		await give(root, 'coin:btc');
		const trail = () =>
			quantity(root)
				.closest('[part~="amount-input"]')
				?.querySelector('.adorn-trail') as HTMLElement;

		expect(root.querySelector('[part~="amount-option"]')).toBeNull();
		expect(one(root, 'label[for="quantity-entry"]').textContent).toBe('Amount');
		expect(trail().getAttribute('aria-hidden')).toBe('true');
		expect(one(trail(), '.adorn-figure').hidden).toBe(true);
		expect(trail().querySelector('.adorn-unit')?.textContent).toBe('BTC');
		expect(quantity(root).hasAttribute('aria-describedby')).toBe(false);

		type(quantity(root), '0.005');
		await priced();

		expect(trail().querySelector('.adorn-figure + .adorn-unit')).not.toBeNull();
		expect(one(root, '.adorn-figure').hidden).toBe(false);
		expect(one(root, '.adorn-figure').textContent).toBe('≈ $482.10');
		expect(one(root, '.adorn-unit').textContent).toBe('BTC');
		expect(root.querySelector('.unit-estimate')).toBeNull();
		expect(root.textContent).not.toContain('valued in US dollars');

		// the marks the box hides from a screen reader are read back to it as a description.
		expect(quantity(root).getAttribute('aria-describedby')).toBe('amount-estimate');
		expect(one(root, '#amount-estimate').textContent).toBe('About $482.10 in US dollars');

		type(quantity(root), '');
		await priced();
		expect(one(trail(), '.adorn-figure').hidden).toBe(true);
		expect(quantity(root).hasAttribute('aria-describedby')).toBe(false);
	});

	// happy-dom draws every box at width 0, so a drawn line is given: 12 per character of its text.
	const lineWidth = (text: string | null): number => (text ?? '').length * 12;
	const drawsTwelveEach = (): void => {
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
			this: Element
		) {
			const width = lineWidth(this.textContent);
			return {
				x: 0,
				y: 0,
				top: 0,
				left: 0,
				bottom: 0,
				right: width,
				width,
				height: 0,
				toJSON: () => ({})
			};
		});
	};

	it('moves the dollar value under the box where the typed amount and it cannot share it', async () => {
		// the box is 100 wide with no padding, which leaves a ten-character amount (120) no room
		// and a five-character one (60) room.
		const proto = HTMLElement.prototype;
		const row = Object.getOwnPropertyDescriptors(proto);
		Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => 100 });
		const computed = window.getComputedStyle.bind(window);
		const track = vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
			const face = computed(element, pseudo);
			if (!(element instanceof HTMLInputElement)) return face;
			return new Proxy(face, {
				get(target, key) {
					if (key === 'getPropertyValue') {
						return (name: string) =>
							name === 'inline-size' ? '100px' : target.getPropertyValue(name);
					}
					const value: unknown = Reflect.get(target, key);
					return typeof value === 'function' ? value.bind(target) : value;
				}
			});
		});
		drawsTwelveEach();
		try {
			deployment();
			const { root } = await card(WITH_CRYPTO);
			await give(root, 'coin:btc');
			const tray = quantity(root).closest('.tiles') as HTMLElement;
			expect(tray.hasAttribute('data-figure')).toBe(false);

			type(quantity(root), '0.005');
			await priced();
			expect(tray.getAttribute('data-figure')).toBe('inside');

			type(quantity(root), '1234.56789');
			await priced();
			expect(tray.getAttribute('data-figure')).toBe('below');
			const under = one(root, '.unit-figure');
			expect(under.textContent).toBe('≈ $482.10');
			expect(under.getAttribute('aria-hidden')).toBe('true');

			type(quantity(root), '0.005');
			await priced();
			expect(tray.getAttribute('data-figure')).toBe('inside');
		} finally {
			track.mockRestore();
			if (row.clientWidth === undefined) Reflect.deleteProperty(proto, 'clientWidth');
			else Object.defineProperty(proto, 'clientWidth', row.clientWidth);
		}
	});

	// a laid-out row, given since happy-dom lays nothing out: every line is 12 per character, so the
	// figure `≈ $482.10` is 108 and `BTC` 36; the tile is 300, and the box beside its marks is 136
	// (`clientWidth`, and the `inline-size` `contentRoom` in ./steps/amount.tsx reads) with no border
	// and 12 and 8 of inline padding, so the value has 116 of room.
	const laidOut = async (amount: string): Promise<HTMLElement> => {
		const proto = HTMLElement.prototype;
		const canvas = HTMLCanvasElement.prototype;
		const row = Object.getOwnPropertyDescriptor(proto, 'clientWidth');
		const context = Object.getOwnPropertyDescriptor(canvas, 'getContext');
		onTestFinished(() => {
			if (context === undefined) Reflect.deleteProperty(canvas, 'getContext');
			else Object.defineProperty(canvas, 'getContext', context);
			if (row === undefined) Reflect.deleteProperty(proto, 'clientWidth');
			else Object.defineProperty(proto, 'clientWidth', row);
		});
		Object.defineProperty(proto, 'clientWidth', {
			configurable: true,
			get(this: HTMLElement) {
				return this instanceof HTMLInputElement ? 136 : 300;
			}
		});
		// a canvas measures the same, so a placement that went back to one would not read 0 and pass.
		Object.defineProperty(canvas, 'getContext', {
			configurable: true,
			writable: true,
			value: () => ({ measureText: (text: string) => ({ width: lineWidth(text) }) })
		});
		drawsTwelveEach();
		const computed = window.getComputedStyle.bind(window);
		const padding: Readonly<Record<string, string>> = {
			'inline-size': '136px',
			'border-inline-start-width': '0px',
			'border-inline-end-width': '0px',
			'padding-inline-start': '12px',
			'padding-inline-end': '8px'
		};
		vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
			const face = computed(element, pseudo);
			if (!(element instanceof HTMLInputElement)) return face;
			return new Proxy(face, {
				get(target, key) {
					if (key === 'getPropertyValue') {
						return (name: string) => padding[name] ?? target.getPropertyValue(name);
					}
					const value: unknown = Reflect.get(target, key);
					return typeof value === 'function' ? value.bind(target) : value;
				}
			});
		});
		deployment();
		const { root } = await card(WITH_CRYPTO);
		await give(root, 'coin:btc');
		type(quantity(root), amount);
		await priced();
		return quantity(root).closest('.tiles') as HTMLElement;
	};

	it('keeps the dollar value in the box while the typed amount fits the box’s own content', async () => {
		// nine characters, 108, inside 116; the marks hold their own room beside the box.
		const tray = await laidOut('0.0051234');
		expect(tray.getAttribute('data-figure')).toBe('inside');
	});

	it('moves the dollar value under the box once the typed amount outgrows the box’s content', async () => {
		// ten characters, 120, past 116 though within the box's 136 before its padding.
		const tray = await laidOut('0.00512345');
		expect(tray.getAttribute('data-figure')).toBe('below');
	});

	it('takes a share count in the same box, with nothing under it', async () => {
		const { root, asked } = await giveStock();
		type(quantity(root), '50');

		expect(asked.tickers).toHaveLength(1);
		expect(root.querySelector('[part~="amount-option"]')).toBeNull();
		expect(one(root, 'label[for="quantity-entry"]').textContent).toBe('Number of shares');
		expect(
			quantity(root).closest('[part~="amount-input"]')?.querySelector('.adorn-trail')?.textContent
		).toBe(SHARES);
		expect(root.querySelector('.unit-estimate')).toBeNull();
		expect(pill(root).getAttribute('aria-label')).toBe('Stock: AAPL');
		expect(discs(root)).toEqual([APPLE_SRC]);
	});

	// a share count is never priced, so a coin's failed check does not follow the box into shares.
	it('says nothing of a price under a share count typed after a coin’s check failed', async () => {
		deployment();
		const served = globalThis.fetch;
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string, init?: RequestInit) => {
				if (url.includes('/estimate?')) throw new TypeError('offline');
				return served(url, init);
			})
		);
		const { root } = await card(WITH_EVERYTHING);
		await give(root, 'coin:btc');
		type(quantity(root), '0.005');
		await priced();
		expect(one(root, '#amount-problem').textContent).toBe(COIN_PRICE_FAILED);

		await pickApple(root);
		type(quantity(root), '50');
		await priced();

		expect(one(root, '#amount-problem').hidden).toBe(true);
		expect(quantity(root).hasAttribute('aria-describedby')).toBe(false);
		expect(said(root)).not.toContain(COIN_PRICE_FAILED);
	});

	const cadences = (root: HTMLElement) =>
		every(root, '.segment input[type="radio"]') as HTMLInputElement[];

	it('holds a coin gift to one-time, saying so under the track, with every cadence a real control', async () => {
		deployment();
		const { root } = await card(WITH_CRYPTO);
		expect(cadences(root).map((box) => box.getAttribute('aria-disabled'))).toEqual([
			null,
			null,
			null
		]);
		expect(root.querySelector('#cadence-note')).toBeNull();

		await give(root, 'coin:btc');
		const [oneTime, monthly, yearly] = cadences(root);

		expect(one(root, '#cadence-note').textContent).toBe(ONE_TIME_ONLY.coin);
		for (const repeating of [monthly, yearly]) {
			expect(repeating?.getAttribute('aria-disabled')).toBe('true');
			expect(repeating?.getAttribute('aria-describedby')).toBe('cadence-note');
			expect(repeating?.disabled).toBe(false);
		}
		expect(oneTime?.hasAttribute('aria-disabled')).toBe(false);

		press(monthly as HTMLElement);

		expect(oneTime?.checked).toBe(true);
		expect(monthly?.checked).toBe(false);
	});

	it('says a stock gift is one-time only', async () => {
		const { root } = await giveStock();

		expect(one(root, '#cadence-note').textContent).toBe(ONE_TIME_ONLY.stock);
		expect(cadences(root)[1]?.getAttribute('aria-disabled')).toBe('true');
	});

	/** the first step's Continue, and the eyebrow standing over it. */
	const continueOf = (root: HTMLElement) => one(screen(root), ':scope > .next > button');
	const eyebrow = (root: HTMLElement) =>
		screen(root).querySelector(':scope > .next > .eyebrow')?.textContent ?? '';
	const described = (root: HTMLElement) =>
		document.getElementById(continueOf(root).getAttribute('aria-describedby') ?? '')?.textContent;

	it('heads Continue with the next step and names the methods there, where several are offered', async () => {
		deployment();
		const { root } = await card(WITH_CRYPTO);
		const button = continueOf(root);

		expect(eyebrow(root)).toBe(NEXT_PAYMENT);
		expect(button.previousElementSibling?.classList.contains('eyebrow')).toBe(true);
		expect(button.getAttribute('aria-label')).toBe(CONTINUE_TO_PAYMENT);
		expect(button.getAttribute('data-next')).toBe('payment');
		expect(button.className).toBe(REGISTRY_CLASS.action);
		expect(button.querySelector('.action-label')?.textContent).toBe(copy.CONTINUE);
		expect(described(root)).toBe('Payment methods on the next step: Card, Bank account');
		expect(every(screen(root), '[part~="action"]')).toHaveLength(1);
	});

	it('keeps the eyebrow over a deployment with one method, and names that one', async () => {
		const { root } = await card();

		expect(eyebrow(root)).toBe(NEXT_PAYMENT);
		expect(continueOf(root).getAttribute('aria-label')).toBe(CONTINUE_TO_PAYMENT);
		expect(described(root)).toBe('Payment methods on the next step: Card');
	});

	it('is a plain Continue once a coin is picked, which chooses no payment method', async () => {
		deployment();
		const { root } = await card(WITH_CRYPTO);
		await give(root, 'coin:btc');

		expect(eyebrow(root)).toBe('');
		expect(continueOf(root).hasAttribute('aria-label')).toBe(false);
		expect(continueOf(root).hasAttribute('aria-describedby')).toBe(false);
		expect(continueOf(root).hasAttribute('data-next')).toBe(false);
		expect(continueOf(root).querySelector('.action-label')?.textContent).toBe(copy.CONTINUE);
	});

	// the slot the payment methods' circles mount in stands empty and draws nothing.
	it('holds an empty, hidden slot for the method circles inside Continue', async () => {
		deployment();
		const { root } = await card(WITH_EVERYTHING);
		const slot = one(continueOf(root), '.method-marks');

		expect(slot.hidden).toBe(true);
		expect(slot.getAttribute('aria-hidden')).toBe('true');
		expect(slot.childNodes).toHaveLength(0);
	});

	it('goes from a stock picked on step 1 through the details to the stock pending screen', async () => {
		const { root, asked } = await giveStock({
			method: 'stock',
			reference: 'ACME-AAPL-7Q2D',
			receiptTo: 'donor@example.org',
			ticker: 'AAPL',
			shares: '50',
			deliverTo: 'Harbor Street Securities',
			dtcNumber: '0164',
			accountNumber: 'Z12-345678',
			accountName: 'Helping Hands'
		});
		type(quantity(root), '50');

		await throughDetails(root);

		expect(one(screen(root), 'h2').textContent).toBe('Your stock gift is pending');
		expect(asked.saves).toHaveLength(1);
	});

	// a coin gift's review step is the fee choice; a stock pledge has no fee and nothing to review.
	it('skips the review step for a stock gift', async () => {
		const { root, asked } = await giveStock({
			method: 'stock',
			reference: 'ACME-AAPL-7Q2D',
			receiptTo: 'donor@example.org',
			ticker: 'AAPL',
			shares: '50',
			deliverTo: 'Harbor Street Securities',
			dtcNumber: '0164',
			accountNumber: 'Z12-345678',
			accountName: 'Helping Hands'
		});
		type(quantity(root), '50');
		const shown = watchScreens(root);

		await throughDetails(root);

		expect(shown.some((name) => name.includes('step-give'))).toBe(false);
		expect(asked.saves).toHaveLength(1);
	});

	// a stock pledge reaches no processor, so the card's being down leaves it standing
	// (`givesInKindWithoutBox` in @better-giving/form/machine).
	it('goes from a stock to the pending screen with the card processor’s script failing to load', async () => {
		const { root, asked } = await giveStock(
			{
				method: 'stock',
				reference: 'ACME-AAPL-7Q2D',
				receiptTo: 'donor@example.org',
				ticker: 'AAPL',
				shares: '50',
				deliverTo: 'Harbor Street Securities',
				dtcNumber: '0164',
				accountNumber: 'Z12-345678',
				accountName: 'Helping Hands'
			},
			{ ...CONFIG, paymentMethods: ['card', 'stock'] },
			{ loads: false }
		);
		type(quantity(root), '50');

		await throughDetails(root);

		expect(one(screen(root), 'h2').textContent).toBe('Your stock gift is pending');
		expect(asked.saves).toHaveLength(1);
	});

	describe('a stock press held on a widget asking the donor', () => {
		const AAPL: StockPledge = {
			method: 'stock',
			reference: 'ACME-AAPL-7Q2D',
			receiptTo: 'donor@example.org',
			ticker: 'AAPL',
			shares: '50',
			deliverTo: 'Harbor Street Securities',
			dtcNumber: '0164',
			accountNumber: 'Z12-345678',
			accountName: 'Helping Hands'
		};

		/** past the save a token sends and its answer. */
		async function answered(): Promise<void> {
			await act(async () => {
				for (let at = 0; at < 20; at += 1) await Promise.resolve();
			});
		}

		// the press is held on the details step, and the review step's box is hidden on a stock gift.
		it('draws the puzzle in the details step’s own box, and saves on the token it mints', async () => {
			const { root, asked } = await giveStock(AAPL, WITH_EVERYTHING, {}, false);
			type(quantity(root), '50');
			await throughDetails(root);

			act(() => {
				widget.asks();
			});

			const shown = screen(root);
			expect(shown.className).toContain('step-details');
			expect(widget.drawn).toEqual([one(shown, '.challenge')]);
			expect(asked.saves).toHaveLength(0);

			token('tok_solved');
			await answered();

			expect(asked.saves).toEqual([expect.objectContaining({ turnstileToken: 'tok_solved' })]);
			expect(one(screen(root), 'h2').textContent).toBe('Your stock gift is pending');
		});

		// the press is held, not refused: the caret stays put, nothing says the card is working while
		// the puzzle waits on the donor, and a box typed in meanwhile is what the save sends.
		it('keeps the caret, the boxes and the silence while the donor solves the puzzle', async () => {
			const { root, asked } = await giveStock(AAPL, WITH_EVERYTHING, {}, false);
			type(quantity(root), '50');
			await throughDetails(root);
			act(() => {
				widget.asks();
			});

			expect(document.activeElement).not.toBe(input(root, '#email'));
			expect(said(root)).not.toBe(copy.WORKING);

			type(input(root, '#email'), 'ada@example.org');
			expect(input(root, '#email').value).toBe('ada@example.org');
			token('tok_solved');
			await answered();
			expect(asked.saves).toEqual([expect.objectContaining({ email: 'ada@example.org' })]);
		});

		it('presses a refused save again on Try again, with its puzzle in the details step', async () => {
			const { root } = await giveStock(AAPL, WITH_EVERYTHING, {}, false);
			const saves: Record<string, unknown>[] = [];
			vi.stubGlobal(
				'fetch',
				vi.fn(async (_url: string, init?: RequestInit) => {
					if (init?.method !== 'POST') return Response.json({ state: 'waiting' });
					const body = JSON.parse(String(init.body)) as { pledgeId: string };
					saves.push(body);
					if (saves.length === 1) {
						return Response.json(
							{ error: 'above_maximum', message: 'Give less.', fix: 'Give less.' },
							{ status: 422 }
						);
					}
					return Response.json({
						paymentToken: body.pledgeId,
						feeMinor: 0,
						totalMinor: 0,
						pledge: { ...AAPL, id: body.pledgeId }
					});
				})
			);
			type(quantity(root), '50');
			await throughDetails(root);
			token('tok_first');
			await answered();
			expect(one(screen(root), 'h2').textContent).toBe(copy.FAILED_HEADING);
			const resets = widget.resets;

			press(one(screen(root), ':scope > button[part~="action"]'));
			act(() => {
				widget.asks();
			});

			const shown = screen(root);
			expect(shown.className).toContain('step-details');
			expect(
				every(shown, 'button').some((button) => button.textContent?.startsWith('Donate'))
			).toBe(false);
			expect(widget.resets).toBeGreaterThan(0);
			expect(widget.resets).toBe(resets);
			expect(widget.drawn).toEqual([one(shown, '.challenge')]);

			token('tok_solved');
			await answered();

			expect(saves.map((save) => save.turnstileToken)).toEqual(['tok_first', 'tok_solved']);
			expect(one(screen(root), 'h2').textContent).toBe('Your stock gift is pending');
		});
	});

	// the route renders the card on the server from `initialSnapshot` (./machine.ts) and the client's
	// first render reads the same snapshot, so what each draws of the first step is one tree.
	it('serves the pill in the html, hydrates it unchanged, and mounts the panel on the client alone', async () => {
		deployment();
		const element = <DonateCard config={WITH_EVERYTHING} seams={seamsOver(paymentProvider())} />;
		const host = document.createElement('div');
		host.innerHTML = renderToString(element);
		document.body.appendChild(host);
		const served = one(host, '.amount-head').innerHTML;
		const recovered: unknown[] = [];
		const complained = vi.spyOn(console, 'error');

		expect(served).toContain('class="unit-pill"');
		expect(host.querySelector('[role="dialog"]')).toBeNull();
		expect(every(host, '.amount-head > *')).toHaveLength(2);

		const mounted = await act(async () =>
			hydrateRoot(host, element, { onRecoverableError: (error) => recovered.push(error) })
		);
		onTestFinished(() => {
			act(() => {
				mounted.unmount();
			});
			host.remove();
		});
		await act(async () => {
			for (let at = 0; at < 4; at += 1) await Promise.resolve();
		});

		expect(recovered).toEqual([]);
		expect(complained).not.toHaveBeenCalled();
		expect(pill(host).outerHTML).toBe(
			new DOMParser().parseFromString(served, 'text/html').querySelector('button')?.outerHTML
		);
		expect(unitPanel(host).querySelector('[role="dialog"]')).not.toBeNull();
	});
});

describe('a crypto gift', () => {
	const CRYPTO: FormConfig = {
		...CONFIG,
		paymentMethods: ['card', 'crypto'],
		coins: [
			{ coin: 'xrp', ticker: 'xrp', name: 'Ripple', network: 'Ripple', memoRequired: true },
			{
				coin: 'usdttrc20',
				ticker: 'usdt',
				name: 'Tether USD (Tron)',
				network: 'Tron',
				memoRequired: false,
				logo: 'https://nowpayments.io/images/coins/usdttrc20.svg'
			},
			{ coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'Bitcoin', memoRequired: false }
		]
	};
	/** far enough out that no spec's clock reaches it, unless the spec puts its clock there. */
	const VALID_UNTIL = '2099-11-21T12:00:00.000Z';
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
			validUntil: VALID_UNTIL,
			qr: { rows: ['110', '011', '101'] }
		}
	};

	afterEach(() => {
		vi.useRealTimers();
	});

	const json = (body: unknown, status = 200) =>
		new Response(JSON.stringify(body), {
			status,
			headers: { 'content-type': 'application/json' }
		});

	/**
	 * the deployment's endpoints a crypto gift reaches: the quote answers `quote`, the estimate prices
	 * every coin amount at the gift's $25.00, and the read answers whatever `state` holds when it is
	 * asked.
	 */
	function deployment(quote: () => Response) {
		const server = { state: 'waiting' as string, reads: 0, quotes: [] as unknown[] };
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string, init?: RequestInit) => {
				if (init?.method === 'POST') {
					server.quotes.push(JSON.parse(String(init.body)));
					return quote();
				}
				if (url.includes('/estimate?')) return json({ estimateMinor: 2500 });
				server.reads += 1;
				return json({ state: server.state });
			})
		);
		return server;
	}

	/** the first step with USDT picked from the pill's panel and an amount typed and priced. */
	async function onCoin(
		quote: () => Response = () => json(USDT),
		drawn: Parameters<typeof card>[2] = {},
		config: FormConfig = CRYPTO
	) {
		const server = deployment(quote);
		const { root } = await card(config, {}, drawn);
		await give(root, 'coin:usdttrc20');
		type(quantity(root), '25');
		await priced();
		return { root, server };
	}

	/** the review step, for a USDT gift: the coin picked on the first step and the details given. */
	async function atReview(drawn: Parameters<typeof card>[2] = {}, config: FormConfig = CRYPTO) {
		const reached = await onCoin(undefined, drawn, config);
		await throughDetails(reached.root);
		return reached;
	}

	/** the address screen, for the same gift, its review step pressed on as it stands. */
	async function atAddress(drawn: Parameters<typeof card>[2] = {}, config: FormConfig = CRYPTO) {
		const reached = await atReview(drawn, config);
		await throughReview(reached.root);
		return reached;
	}

	/** the review step's words for the USDT gift at $25.00, by whether the fee is covered. */
	const reviewOf = (covers: boolean) =>
		coinReview(CRYPTO, {
			giftMinor: 2500,
			covers,
			// the crypto rule's 1% (`FEE_RULES` above), grossed up so the gift arrives whole.
			feeMinor: covers ? 26 : null,
			totalMinor: covers ? 2526 : 2500
		});

	/** the receipt's rows as a donor reads them, the hidden ones left out. */
	const receiptText = (root: HTMLElement) => ({
		gift: shownText(root, '.step-give [part~="summary"] > .row:first-child > *'),
		fee: shownText(root, '.step-give .row.fee > .fee-decision > .row-label'),
		feeFigure: shownText(root, '.step-give .row.fee > .figure'),
		feeLine: shownText(root, '.step-give .row.fee > .fee-note'),
		total: shownText(root, '.step-give .row.total > *')
	});

	async function tick(ms: number): Promise<void> {
		await act(async () => {
			await vi.advanceTimersByTimeAsync(ms);
		});
	}

	it('draws no contribution row on a coin gift’s review step', async () => {
		const { root } = await atReview({}, { ...SPONSORED, ...CRYPTO });

		expect(screen(root).className).toContain('step-give');
		expect(every(root, '.row.contribution')).toHaveLength(0);
	});

	// the panel draws more of a coin than a gift is built from, and the card hands the served option
	// over whole (`UnitOption` in @better-giving/form/unit-panel).
	it('lists the network and the logo the served list carries in the pill’s panel', async () => {
		deployment(() => json(USDT));
		const { root } = await card(CRYPTO);

		const listed = unitPanel(root).querySelector('[role="option"][data-value="coin:usdttrc20"]');

		expect(listed?.querySelector('.ds-combobox-badge')?.textContent).toBe('Tron');
		expect(listed?.querySelector('img')?.getAttribute('src')).toBe(
			'https://nowpayments.io/images/coins/usdttrc20.svg'
		);
	});

	// the bounds are the currency's, so an empty coin box is marked and caret-led with no sentence:
	// no copy names a quantity that is missing (`AmountDecision` in @better-giving/form/value).
	it('marks an empty coin box on a Continue, with the caret in it and no sentence', async () => {
		const server = deployment(() => json(USDT));
		const { root } = await card(CRYPTO);
		await give(root, 'coin:usdttrc20');

		press(one(root, CONTINUE));

		expect(onFirstStep(root)).toBe(true);
		expect(document.activeElement).toBe(quantity(root));
		expect(quantity(root).getAttribute('aria-invalid')).toBe('true');
		expect(quantity(root).closest('[part~="amount-input"]')?.getAttribute('part')).toContain(
			'invalid'
		);
		expect(one(root, '#amount-problem').hidden).toBe(true);
		expect(quantity(root).hasAttribute('aria-describedby')).toBe(false);
		expect(said(root)).toBe('');
		expect(server.quotes).toEqual([]);

		// a coin amount is a gift once it is priced, which is when the box stops being missing.
		type(quantity(root), '25');
		await priced();
		expect(quantity(root).hasAttribute('aria-invalid')).toBe(false);
	});

	/**
	 * the deployment with its estimate answering each read from `answers` in turn, the last of them
	 * every read after; `asked` counts the reads. every other request answers that the gift is waiting.
	 */
	function pricing(...answers: ReadonlyArray<() => Response>) {
		const server = { asked: 0 };
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				if (!url.includes('/estimate?')) return json({ state: 'waiting' });
				const answer = answers[Math.min(server.asked, answers.length - 1)];
				server.asked += 1;
				if (answer === undefined) throw new Error('no estimate answer given');
				return answer();
			})
		);
		return server;
	}

	/** the first step's Continue, given the turns the step after it takes to show. */
	async function onward(root: HTMLElement): Promise<void> {
		await act(async () => {
			one(root, CONTINUE).click();
			for (let at = 0; at < 4; at += 1) await Promise.resolve();
		});
	}

	const PRICE_FAILURES = [
		[
			'is refused',
			() => {
				throw new TypeError('offline');
			}
		],
		['answers no price', () => json({ estimateMinor: null })]
	] as const;

	// a failed check is no answer (`isPricedAt` in @better-giving/form/machine), so the donor asking for
	// the same amount again is a new check rather than the old failure read back.
	describe('a coin amount whose price check failed', () => {
		it.each(PRICE_FAILURES)(
			'is priced again when retyped, where the check %s',
			async (_, fails) => {
				const server = pricing(fails, () => json({ estimateMinor: 2500 }));
				const { root } = await card(CRYPTO);
				await give(root, 'coin:usdttrc20');
				type(quantity(root), '25');
				await priced();
				await onward(root);
				expect(onFirstStep(root)).toBe(true);

				type(quantity(root), '');
				type(quantity(root), '25');
				await priced();

				expect(server.asked).toBe(2);
				await onward(root);
				expect(onFirstStep(root)).toBe(false);
			}
		);

		// the panel hands on a pick of the row already picked (`onSelect` in @better-giving/form/unit-panel).
		it.each(PRICE_FAILURES)(
			'is priced again when the coin is picked again, where the check %s',
			async (_, fails) => {
				const server = pricing(fails, () => json({ estimateMinor: 2500 }));
				const { root } = await card(CRYPTO);
				await give(root, 'coin:usdttrc20');
				type(quantity(root), '25');
				await priced();
				await onward(root);
				expect(onFirstStep(root)).toBe(true);

				await give(root, 'coin:usdttrc20');
				await priced();

				expect(server.asked).toBe(2);
				await onward(root);
				expect(onFirstStep(root)).toBe(false);
			}
		);

		/** the sentence under the box, or `null` while that slot is hidden. */
		const underBox = (root: HTMLElement) => {
			const slot = one(root, '#amount-problem');
			return slot.hidden ? null : slot.textContent;
		};

		// nothing presses for it and no caret moves to it, so the region is how it is heard.
		it.each(PRICE_FAILURES)(
			'says beside the box that the price could not be checked, where the check %s',
			async (_, fails) => {
				pricing(fails);
				const { root } = await card(CRYPTO);
				await give(root, 'coin:usdttrc20');
				type(quantity(root), '25');
				await priced();

				expect(underBox(root)).toBe(COIN_PRICE_FAILED);
				expect(quantity(root).getAttribute('aria-describedby')).toBe('amount-problem');
				expect(said(root)).toBe(COIN_PRICE_FAILED);
				expect(one(root, '.adorn-figure').hidden).toBe(true);

				await onward(root);

				expect(onFirstStep(root)).toBe(true);
				expect(quantity(root).getAttribute('aria-invalid')).toBe('true');
				expect(underBox(root)).toBe(COIN_PRICE_FAILED);
				expect(said(root)).toBe(COIN_PRICE_FAILED);
			}
		);

		it.each([
			['retyped', (root: HTMLElement) => type(quantity(root), '30')],
			['picked again', (root: HTMLElement) => give(root, 'coin:usdttrc20')]
		])(
			'drops the sentence while the amount %s is checked, and prices the estimate after it',
			async (_, retry) => {
				pricing(
					() => json({ estimateMinor: null }),
					() => json({ estimateMinor: 2500 })
				);
				const { root } = await card(CRYPTO);
				await give(root, 'coin:usdttrc20');
				type(quantity(root), '25');
				await priced();
				expect(underBox(root)).toBe(COIN_PRICE_FAILED);

				await retry(root);

				expect(underBox(root)).toBeNull();
				expect(quantity(root).hasAttribute('aria-describedby')).toBe(false);
				expect(said(root)).not.toContain(COIN_PRICE_FAILED);

				await priced();

				expect(underBox(root)).toBeNull();
				expect(one(root, '.adorn-figure').textContent).toBe('≈ $25.00');
				expect(quantity(root).getAttribute('aria-describedby')).toBe('amount-estimate');
				expect(one(root, '#amount-estimate').textContent).toBe('About $25.00 in US dollars');
				expect(said(root)).not.toContain(COIN_PRICE_FAILED);
			}
		);

		it('gives way to the range sentence once the amount prices outside the range', async () => {
			pricing(
				() => json({ estimateMinor: null }),
				() => json({ estimateMinor: 95 })
			);
			const { root } = await card(CRYPTO);
			await give(root, 'coin:usdttrc20');
			type(quantity(root), '25');
			await priced();
			expect(underBox(root)).toBe(COIN_PRICE_FAILED);

			type(quantity(root), '0.00001');
			await priced();
			expect(underBox(root)).toBeNull();
			await onward(root);

			expect(underBox(root)).toBe(
				copy.amountProblem((figure) => formatOffer(figure, 'en-US', 'usd'), 500, 500000)
			);
			expect(said(root)).not.toContain(COIN_PRICE_FAILED);
		});

		// the empty box is marked with no sentence (`AmountDecision` in @better-giving/form/value).
		it('says nothing under a box emptied after the check failed, on a Continue too', async () => {
			pricing(() => json({ estimateMinor: null }));
			const { root } = await card(CRYPTO);
			await give(root, 'coin:usdttrc20');
			type(quantity(root), '25');
			await priced();
			expect(underBox(root)).toBe(COIN_PRICE_FAILED);

			type(quantity(root), '');
			await onward(root);

			expect(quantity(root).getAttribute('aria-invalid')).toBe('true');
			expect(underBox(root)).toBeNull();
			expect(quantity(root).hasAttribute('aria-describedby')).toBe(false);
			expect(said(root)).toBe('');
		});
	});

	// a coin amount priced outside the bounds is refused as the currency's amount is (`AmountDecision`
	// in @better-giving/form/value), so it takes the same sentence, on the one box it was typed in.
	it.each([
		['0.00001', 95],
		['0.0000001', 0]
	])('refuses %s priced at %i cents with the range sentence on its box', async (amount, minor) => {
		pricing(
			() => json({ estimateMinor: minor }),
			() => json({ estimateMinor: 2500 })
		);
		const { root } = await card(CRYPTO);
		await give(root, 'coin:usdttrc20');
		type(quantity(root), amount);
		await priced();

		await onward(root);

		expect(onFirstStep(root)).toBe(true);
		expect(document.activeElement).toBe(quantity(root));
		expect(one(root, '#amount-problem').hidden).toBe(false);
		expect(one(root, '#amount-problem').textContent).toBe(
			copy.amountProblem((figure) => formatOffer(figure, 'en-US', 'usd'), 500, 500000)
		);
		// the box keeps its estimate's words beside the refusal: the two stand together under it.
		expect(quantity(root).getAttribute('aria-describedby')).toBe('amount-estimate amount-problem');
		expect(quantity(root).getAttribute('aria-invalid')).toBe('true');
		expect(quantity(root).closest('[part~="amount-input"]')?.getAttribute('part')).toContain(
			'invalid'
		);

		await onward(root);
		expect(onFirstStep(root)).toBe(true);

		type(quantity(root), '25');
		await priced();
		expect(one(root, '#amount-problem').hidden).toBe(true);
		expect(quantity(root).hasAttribute('aria-invalid')).toBe(false);
		expect(quantity(root).closest('[part~="amount-input"]')?.getAttribute('part')).not.toContain(
			'invalid'
		);
	});

	it('drops the range sentence from a box emptied after a refusal, and keeps it marked', async () => {
		pricing(() => json({ estimateMinor: 95 }));
		const { root } = await card(CRYPTO);
		await give(root, 'coin:usdttrc20');
		type(quantity(root), '0.00001');
		await priced();
		await onward(root);

		type(quantity(root), '');

		expect(one(root, '#amount-problem').hidden).toBe(true);
		expect(quantity(root).hasAttribute('aria-describedby')).toBe(false);
		expect(quantity(root).getAttribute('aria-invalid')).toBe('true');
	});

	it('keeps the amount sentence for a gift in the currency', async () => {
		deployment(() => json(USDT));
		const { root } = await card(CRYPTO);
		press(one(root, '.tiles > label.other'));

		press(one(root, CONTINUE));

		expect(one(root, '#amount-problem').textContent).toBe(
			copy.amountProblem((minor) => formatOffer(minor, 'en-US', 'usd'), 500, 500000)
		);
		expect(input(root, '#amount-entry').getAttribute('aria-invalid')).toBe('true');
	});

	it('goes from a coin picked on step 1 through the details to the review step', async () => {
		const { root, server } = await onCoin();

		await throughDetails(root);

		expect(screen(root).className).toContain('step-give');
		expect(document.activeElement).toBe(one(screen(root), 'h2'));
		expect(server.quotes).toEqual([]);
	});

	it('reviews a coin gift as the receipt and the fee switch, with one Continue and no method', async () => {
		const { root } = await atReview();
		const words = reviewOf(true);
		const step = screen(root);

		expect(one(step, 'h2').textContent).toBe(words.heading);
		expect(receiptText(root)).toEqual({
			gift: `${words.giftLabel}|${words.gift}`,
			fee: words.feeSwitch,
			feeFigure: words.fee,
			feeLine: words.feeLine,
			total: `${words.totalLabel}|${words.total}`
		});
		expect(input(step, '.fee-decision input[type="checkbox"]').checked).toBe(true);
		// the payment box, its heading, its refusal and the one-time offer all stand aside.
		expect(one(step, '[part~="payment"]').closest('[hidden]')).not.toBeNull();
		expect(one(step, '#payment-heading').closest('[hidden]')).not.toBeNull();
		expect(step.querySelector(CHARIOT_TAG)).toBeNull();
		// a coin gift's receipt is sent once the coin arrives, so nothing here promises one now.
		expect(shownText(step, ':scope > .aside')).toBe('');
		expect(
			every(step, 'button').filter(
				(node) => node.closest('[hidden]') === null && !node.matches('.step-dot')
			)
		).toEqual([one(step, 'button[part~="submit"]')]);
		expect(one(step, 'button[part~="submit"] .action-label').textContent).toBe(words.action);
	});

	// the projection still words a declined coin fee (`coinReview` in @better-giving/form/unit); the
	// card states no note at all while the fee is not covered, on this rail as on every other.
	it('states no fee and no fee note for the switch turned off', async () => {
		const { root } = await atReview();

		press(input(root, '.step-give .fee-decision input[type="checkbox"]'));

		const words = reviewOf(false);
		expect(receiptText(root)).toEqual({
			gift: `${words.giftLabel}|${words.gift}`,
			fee: words.feeSwitch,
			feeFigure: '',
			feeLine: '',
			total: `${words.totalLabel}|${words.total}`
		});
		expect(one(root, '.step-give #fee-note').hidden).toBe(true);
		expect(one(root, '.step-give #fee-note').textContent).toBe('');
	});

	it.each([true, false])('sends the switch on the quote, covering the fee: %s', async (covers) => {
		const { root, server } = await atReview();
		if (!covers) press(input(root, '.step-give .fee-decision input[type="checkbox"]'));

		await throughReview(root);

		expect(one(screen(root), 'h2').textContent).toBe(copy.SEND_HEADING);
		expect(server.quotes).toMatchObject([
			{ method: 'crypto', coin: 'usdttrc20', coversFee: covers }
		]);
	});

	it('goes from a coin picked on step 1 through the details and the review to its address', async () => {
		const { root, server } = await onCoin();
		const shown = watchScreens(root);

		await throughDetails(root);
		await throughReview(root);

		expect(shown.some((name) => name.includes('step-give'))).toBe(true);
		expect(one(screen(root), 'h2').textContent).toBe(copy.SEND_HEADING);
		expect(server.quotes).toMatchObject([{ method: 'crypto', coin: 'usdttrc20' }]);
	});

	it('shows where and how much to send, with the caret on the heading', async () => {
		const { root } = await atAddress();

		const ending = screen(root);
		expect(ending.className).toContain('takeover');
		const heading = one(ending, 'h2');
		expect(heading.textContent).toBe('Send your gift');
		expect(document.activeElement).toBe(heading);
		// a child of the takeover itself, where the element stands it.
		const block = one(ending, ':scope > .deposit');
		expect(block.hidden).toBe(false);
		expect(one(block, '.entry.total .value.amount').textContent).toBe('25.004187 USDT');
		expect(one(block, '.attention').textContent).toContain('Send on this network only,');
		expect(one(ending, '.receipt-slot').hidden).toBe(true);
		// the way out and the line that makes taking it safe, as the one group at the foot.
		expect(one(ending, ':scope > .foot > .aside').textContent).toBe(
			'Also sent to donor@example.org.'
		);
		expect(
			every(ending, ':scope > button, :scope > .foot > button')
				.filter((node) => !node.hidden)
				.map((node) => node.textContent)
		).toEqual([CHANGE_WHAT_YOU_GIVE]);
	});

	it('says a Copy on the card’s region', async () => {
		vi.stubGlobal('navigator', {
			...navigator,
			clipboard: { writeText: async () => {} }
		});
		const { root } = await atAddress();

		await act(async () => {
			one(root, '.deposit [aria-label="Copy address"]').click();
			for (let at = 0; at < 4; at += 1) await Promise.resolve();
		});

		expect(one(root, '.deposit [aria-label="Copy address"]').dataset.outcome).toBe('copied');
		expect(said(root)).toBe('Address copied.');
	});

	it('goes back to step 1 on Change what you give, with the caret on the pill', async () => {
		const { root } = await atAddress();

		press(one(root, '.takeover > .foot > button[part~="action-quiet"]'));

		expect(onFirstStep(root)).toBe(true);
		expect(document.activeElement).toBe(pill(root));
		expect(pill(root).getAttribute('aria-label')).toBe('Crypto: USDT');
		expect(quantity(root).value).toBe('25');
	});

	it('turns to the thank-you once the gift arrives, with no receipt figures', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const withReceipt = { ...CRYPTO, receipts: true };
		const { root, server } = await atAddress({}, withReceipt);

		await tick(DEPOSIT_POLL_MS);
		expect(server.reads).toBe(1);
		expect(one(screen(root), 'h2').textContent).toBe('Send your gift');
		// the caret on a Copy control, which leaves the card with the address block.
		one(root, '.deposit [aria-label="Copy address"]').focus();

		server.state = 'received';
		await tick(DEPOSIT_POLL_MS);

		const ending = screen(root);
		expect(one(ending, 'h2').textContent).toBe(copy.SUCCESS_HEADING);
		expect(one(ending, '.prose').textContent).toBe(copy.arrivedBody('Helping Hands', true));
		expect(one(ending, '.receipt-slot').hidden).toBe(true);
		expect(one(ending, '.deposit').hidden).toBe(true);
		expect(document.activeElement).toBe(one(ending, 'h2'));
		expect(said(root)).toBe(copy.ARRIVED_ANNOUNCE);
	});

	// a Try again lands on the review step, whose Continue mints a fresh address for the same coin.
	it('offers a new address once the server says this one expired, and keeps the coin', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const { root, server } = await atAddress();
		server.state = 'expired';

		await tick(DEPOSIT_POLL_MS);

		expect(one(screen(root), 'h2').textContent).toBe(copy.EXPIRED_HEADING);
		expect(one(screen(root), '.prose').textContent).toBe(copy.DEPOSIT_EXPIRED_BODY);
		server.state = 'waiting';
		await act(async () => {
			one(root, '.takeover > button[part~="action"]').click();
			for (let at = 0; at < 20; at += 1) await Promise.resolve();
		});

		expect(screen(root).className).toContain('step-give');
		expect(document.activeElement).toBe(one(screen(root), 'h2'));
		expect(server.quotes).toHaveLength(1);

		await throughReview(root);

		expect(one(screen(root), 'h2').textContent).toBe(copy.SEND_HEADING);
		expect(server.quotes).toMatchObject([{ coin: 'usdttrc20' }, { coin: 'usdttrc20' }]);
	});

	it('withdraws the address and every Copy once its send-by passes, and keeps reading', async () => {
		vi.useFakeTimers({
			shouldAdvanceTime: true,
			now: new Date(VALID_UNTIL).getTime() - DEPOSIT_POLL_MS * 2
		});
		const { root, server } = await atAddress();
		expect(one(screen(root), 'h2').textContent).toBe('Send your gift');

		await tick(DEPOSIT_POLL_MS * 2);

		const checking = screen(root);
		expect(one(checking, 'h2').textContent).toBe(copy.CHECKING_HEADING);
		expect(one(checking, '.deposit').hidden).toBe(true);
		expect(every(checking, 'button').filter((node) => node.closest('[hidden]') === null)).toEqual(
			[]
		);

		const before = server.reads;
		await tick(DEPOSIT_POLL_MS);
		expect(server.reads).toBeGreaterThan(before);
	});

	// the flow replaces the heading on its own clock, under a caret the address screen put on it:
	// focusing the node that holds focus says nothing, so the region says the new words.
	it('says the address closing, and then expiring, to a caret on the heading', async () => {
		// a second short of the send-by, so the address closes between two readings. a reading
		// landing in the same instant is its own spec below.
		vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(VALID_UNTIL).getTime() - 1000 });
		const { root, server } = await atAddress();
		const heading = one(screen(root), 'h2');
		expect(document.activeElement).toBe(heading);

		await tick(1000);

		expect(heading.textContent).toBe(copy.CHECKING_HEADING);
		expect(document.activeElement).toBe(heading);
		expect(said(root)).toBe(`${copy.CHECKING_HEADING}.`);

		server.state = 'expired';
		await tick(DEPOSIT_POLL_MS);

		expect(heading.textContent).toBe(copy.EXPIRED_HEADING);
		expect(document.activeElement).toBe(heading);
		expect(said(root)).toBe(`${copy.EXPIRED_HEADING}.`);
	});

	// a donor who stepped off the card while waiting on the chain is told each change, and the caret
	// stays where they put it.
	it('says the address closing, and then expiring, to a caret outside the card', async () => {
		// a second short of the send-by, so the address closes between two readings. a reading
		// landing in the same instant is its own spec below.
		vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(VALID_UNTIL).getTime() - 1000 });
		const { root, server } = await atAddress();
		const elsewhere = document.createElement('button');
		document.body.appendChild(elsewhere);
		onTestFinished(() => {
			elsewhere.remove();
		});
		act(() => {
			elsewhere.focus();
		});

		await tick(1000);

		expect(one(screen(root), 'h2').textContent).toBe(copy.CHECKING_HEADING);
		expect(document.activeElement).toBe(elsewhere);
		expect(said(root)).toBe(`${copy.CHECKING_HEADING}.`);

		server.state = 'expired';
		await tick(DEPOSIT_POLL_MS);

		expect(one(screen(root), 'h2').textContent).toBe(copy.EXPIRED_HEADING);
		expect(document.activeElement).toBe(elsewhere);
		expect(said(root)).toBe(`${copy.EXPIRED_HEADING}.`);
	});

	// the reading loop's next snapshot carries nothing to say, and a sentence stays on the region
	// until the heading it announces changes or another sentence replaces it.
	it('says the address closing when a reading lands at the send-by, and keeps saying it', async () => {
		vi.useFakeTimers({
			shouldAdvanceTime: true,
			now: new Date(VALID_UNTIL).getTime() - DEPOSIT_POLL_MS
		});
		const { root, server } = await atAddress();
		const heading = one(screen(root), 'h2');
		expect(document.activeElement).toBe(heading);

		await tick(DEPOSIT_POLL_MS);

		expect(server.reads).toBe(1);
		expect(heading.textContent).toBe(copy.CHECKING_HEADING);
		expect(said(root)).toBe(`${copy.CHECKING_HEADING}.`);

		await tick(DEPOSIT_POLL_MS);

		expect(server.reads).toBe(2);
		expect(said(root)).toBe(`${copy.CHECKING_HEADING}.`);
	});

	it('keeps a Copy’s sentence through a reading, until a different one replaces it', async () => {
		const clipboard = { writeText: vi.fn(async () => {}) };
		vi.stubGlobal('navigator', { ...navigator, clipboard });
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const { root, server } = await atAddress();
		const copyAddress = async () => {
			await act(async () => {
				one(root, '.deposit [aria-label="Copy address"]').click();
				for (let at = 0; at < 4; at += 1) await Promise.resolve();
			});
		};

		await copyAddress();
		await tick(DEPOSIT_POLL_MS);

		expect(server.reads).toBe(1);
		expect(said(root)).toBe('Address copied.');

		clipboard.writeText.mockRejectedValueOnce(new Error('denied'));
		await copyAddress();

		expect(said(root)).toBe('Address not copied. It is selected so you can copy it.');
	});

	it('replaces a Copy’s sentence with the heading the address closes to', async () => {
		vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: async () => {} } });
		vi.useFakeTimers({
			shouldAdvanceTime: true,
			now: new Date(VALID_UNTIL).getTime() - DEPOSIT_POLL_MS * 2
		});
		const { root } = await atAddress();
		const elsewhere = document.createElement('button');
		document.body.appendChild(elsewhere);
		onTestFinished(() => {
			elsewhere.remove();
		});

		await act(async () => {
			one(root, '.deposit [aria-label="Copy address"]').click();
			for (let at = 0; at < 4; at += 1) await Promise.resolve();
		});
		act(() => {
			elsewhere.focus();
		});
		expect(said(root)).toBe('Address copied.');

		await tick(DEPOSIT_POLL_MS * 2);

		expect(one(screen(root), 'h2').textContent).toBe(copy.CHECKING_HEADING);
		expect(said(root)).toBe(`${copy.CHECKING_HEADING}.`);
	});

	// the heading a Copy was pressed under went away and came back, which is a new address screen and
	// not the one the press was made on. the wait between the two is a render react throws away here,
	// so its sentence is never on the region and spends nothing: the heading leaving is what does.
	it('says a Copy once, and not again on the address screen a changed gift returns to', async () => {
		vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: async () => {} } });
		const { root } = await atAddress({ boundary: true });
		await act(async () => {
			one(root, '.deposit [aria-label="Copy address"]').click();
			for (let at = 0; at < 4; at += 1) await Promise.resolve();
		});
		expect(said(root)).toBe('Address copied.');
		press(one(root, '.takeover > .foot > button[part~="action-quiet"]'));
		expect(onFirstStep(root)).toBe(true);
		expect(said(root)).toBe('');

		press(one(root, CONTINUE));
		await throughReview(root);
		expect(screen(root).className).toContain('step-give');

		await held(async () => {
			await throughReview(root);
		});

		expect(one(screen(root), 'h2').textContent).toBe(copy.SEND_HEADING);
		expect(said(root)).toBe('');
	});

	// a render react throws away is one nobody heard, so what the region says is decided by the
	// render that commits: here the first render of the closed address is suspended with the caret
	// still on a Copy, and the one that commits finds it on the host page.
	it('decides a retitled heading on the render that commits, not on one react discards', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(VALID_UNTIL).getTime() - 1000 });
		const { root } = await atAddress({ boundary: true });
		const elsewhere = document.createElement('button');
		document.body.appendChild(elsewhere);
		onTestFinished(() => {
			elsewhere.remove();
		});
		act(() => {
			one(root, '.deposit [aria-label="Copy address"]').focus();
		});

		await held(async () => {
			await tick(1000);
			act(() => {
				elsewhere.focus();
			});
		});

		expect(one(screen(root), 'h2').textContent).toBe(copy.CHECKING_HEADING);
		expect(document.activeElement).toBe(elsewhere);
		expect(said(root)).toBe(`${copy.CHECKING_HEADING}.`);
	});

	it('lands a gift below the coin’s minimum on the first step, naming the minimum', async () => {
		const { root } = await onCoin(() =>
			json({ error: 'below_minimum', message: 'too small', minAmountMinor: 1200 }, 422)
		);

		await throughDetails(root);
		await throughReview(root);

		expect(onFirstStep(root)).toBe(true);
		expect(one(root, '#amount-problem').hidden).toBe(false);
		expect(one(root, '#amount-problem').textContent).toBe(
			coinRefusalSentence(
				{ code: 'below_minimum', coin: 'usdttrc20', minAmountMinor: 1200 },
				CRYPTO
			)
		);
		expect(document.activeElement).toBe(quantity(root));
		expect(quantity(root).getAttribute('aria-describedby')).toBe('amount-estimate amount-problem');
		expect(quantity(root).getAttribute('aria-invalid')).toBe('true');

		type(quantity(root), '50');
		expect(one(root, '#amount-problem').hidden).toBe(true);
		expect(quantity(root).hasAttribute('aria-invalid')).toBe(false);
	});

	it.each(['above_maximum', 'below_minimum'] as const)(
		'words a %s refusal with no figure',
		async (code) => {
			const { root } = await onCoin(() => json({ error: code, message: 'refused' }, 422));

			await throughDetails(root);
			await throughReview(root);

			expect(one(root, '#amount-problem').textContent).toBe(
				coinRefusalSentence({ code, coin: 'usdttrc20' }, CRYPTO)
			);
		}
	);

	it('lands a coin the account no longer takes back on the pill, the coin marked in the list', async () => {
		const { root } = await onCoin(() =>
			json({ error: 'coin_not_accepted', message: 'refused' }, 422)
		);

		await throughDetails(root);
		await throughReview(root);

		expect(onFirstStep(root)).toBe(true);
		expect(one(root, '#amount-problem').textContent).toBe(
			coinRefusalSentence({ code: 'coin_not_accepted', coin: 'usdttrc20' }, CRYPTO)
		);
		expect(document.activeElement).toBe(pill(root));
		// the caret lands on the pill, so the pill is what says why.
		expect(pill(root).getAttribute('aria-describedby')).toBe('amount-problem');
		expect(
			unitPanel(root)
				.querySelector('[role="option"][data-value="coin:usdttrc20"]')
				?.getAttribute('aria-disabled')
		).toBe('true');
	});

	// the payment box carries money alone, so on a form whose first step offers a coin its failure is
	// held (`paymentUnavailable` in @better-giving/form/machine) rather than ending the card.
	describe('with a payment box that never comes up', () => {
		it('keeps the first step, and still takes a coin gift to its address', async () => {
			const server = deployment(() => json(USDT));
			const { root, payment } = await card(CRYPTO);

			payment.fail();

			expect(onFirstStep(root)).toBe(true);
			await give(root, 'coin:usdttrc20');
			type(quantity(root), '25');
			await priced();
			await throughDetails(root);
			await throughReview(root);

			expect(one(screen(root), 'h2').textContent).toBe(copy.SEND_HEADING);
			expect(server.quotes).toHaveLength(1);
		});

		it('refuses a gift of money on reaching the review step, and goes back to step 1 on Try again', async () => {
			const server = deployment(() => json(USDT));
			const { root, payment } = await card(CRYPTO);
			payment.fail();

			await walkToGive(root);

			const failed = screen(root);
			expect(failed.className).toContain('takeover');
			expect(one(failed, 'h2').textContent).toBe(copy.FAILED_HEADING);
			expect(document.activeElement).toBe(one(failed, 'h2'));
			const primary = one(failed, ':scope > button[part~="action"]');
			expect(primary.textContent).toBe(copy.TRY_AGAIN);

			press(primary);

			expect(onFirstStep(root)).toBe(true);
			expect(document.activeElement).toBe(one(screen(root), 'h2'));
			expect(server.quotes).toEqual([]);
		});
	});

	// the payment surface reads Stripe.js resolving nothing as the card processor down and says so once
	// (`sayWhatIsLeft` in @better-giving/form/embed/surface), and the flow decides what that leaves.
	describe('with the card processor’s script failing to load', () => {
		/** the sentence @better-giving/form/embed/stripe says when its fields never came up. */
		const NO_FIELDS =
			'The payment details on this form did not load, and nothing was charged. Reload the page ' +
			'to try again.';

		it('keeps the first step, and takes a coin through the review to its address', async () => {
			const server = deployment(() => json(USDT));
			const { root } = await card(CRYPTO, { loads: false });
			expect(onFirstStep(root)).toBe(true);
			await give(root, 'coin:usdttrc20');
			type(quantity(root), '25');
			await priced();

			await throughDetails(root);

			expect(screen(root).className).toContain('step-give');
			expect(input(root, '.step-give .fee-decision input[type="checkbox"]').checked).toBe(true);

			await throughReview(root);

			expect(one(screen(root), 'h2').textContent).toBe(copy.SEND_HEADING);
			expect(server.quotes).toMatchObject([{ method: 'crypto', coin: 'usdttrc20' }]);
		});

		it('refuses a gift of money on reaching the review step, and goes back to step 1 on Try again', async () => {
			const server = deployment(() => json(USDT));
			const { root } = await card(CRYPTO, { loads: false });

			await walkToGive(root);

			const failed = screen(root);
			expect(failed.className).toContain('takeover');
			expect(one(failed, 'h2').textContent).toBe(copy.FAILED_HEADING);
			expect(one(failed, ':scope > .message').textContent).toBe(NO_FIELDS);
			const primary = one(failed, ':scope > button[part~="action"]');
			expect(primary.textContent).toBe(copy.TRY_AGAIN);

			press(primary);

			expect(onFirstStep(root)).toBe(true);
			expect(server.quotes).toEqual([]);
		});

		it('ends the card with the same sentence on a form that offers the card alone', async () => {
			deployment(() => json(USDT));
			const { root } = await card(CONFIG, { loads: false });

			const failed = screen(root);
			expect(failed.className).toContain('takeover');
			expect(one(failed, 'h2').textContent).toBe(copy.FAILED_HEADING);
			expect(one(failed, ':scope > .message').textContent).toBe(NO_FIELDS);
		});
	});
});

describe('the thank-you’s employer ask', () => {
	const GIFT_URL = 'https://giving.example.org/gift/tok_1';
	const QUOTE = {
		paymentToken: 'pi_1_secret_x',
		feeMinor: 106,
		totalMinor: 2606,
		giftUrl: GIFT_URL
	};

	/**
	 * the deployment's two endpoints: the quote, naming the gift page, and the employer write, which
	 * answers `employer` in turn and records each body it was sent.
	 */
	function deployment(employer: (() => Response)[] = []) {
		const named: unknown[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string, init?: RequestInit) => {
				if (url.endsWith('/gifts/tok_1/employer')) {
					named.push(JSON.parse(String(init?.body)));
					return employer.shift()?.() ?? Response.json({ ok: true });
				}
				return Response.json(QUOTE);
			})
		);
		return named;
	}

	async function thanked() {
		const { root, payment } = await card(CONFIG, {
			confirm: async () => ({ paymentIntent: { status: 'succeeded' } })
		});
		await walkToGive(root);
		payment.pick('card');
		await act(async () => {
			one(root, 'button[part~="submit"]').click();
			for (let at = 0; at < 20; at += 1) await Promise.resolve();
		});
		expect(one(screen(root), ':scope > h2').textContent).toBe(copy.SUCCESS_HEADING);
		return root;
	}

	async function pressed(node: HTMLElement): Promise<void> {
		await act(async () => {
			node.focus();
			node.click();
			for (let at = 0; at < 20; at += 1) await Promise.resolve();
		});
	}

	const ask = (root: HTMLElement) => one(root, '.employer-ask');
	const box = (root: HTMLElement) => input(root, '#employer');
	const send = (root: HTMLElement) => one(ask(root), '.employer-actions > button[type="submit"]');
	const skip = (root: HTMLElement) => one(ask(root), 'button[part~="action-quiet"]');
	const back = (root: HTMLElement) => one(screen(root), ':scope > .foot > button');
	/** the card's own region, beside the row that states the ask closing. */
	const region = (root: HTMLElement) =>
		one(root, '[data-donate-root] > [role="status"]').textContent;
	const done = (root: HTMLElement) => one(root, '.employer-done');
	const link = (root: HTMLElement) => one(root, 'a[part~="link"]');

	it('asks with Send muted over a blank box, and no way back to the start', async () => {
		deployment();
		const root = await thanked();

		expect(ask(root).hidden).toBe(false);
		expect(one(ask(root), 'h3').textContent).toBe(copy.EMPLOYER_ASK_HEADING);
		expect(one(root, 'label[for="employer"]').textContent).toBe(copy.EMPLOYER_LABEL);
		expect(box(root).value).toBe('');
		expect(box(root).maxLength).toBe(200);
		// the registry's `button.ds-btn[aria-disabled="true"]` look: gray-3 fill, gray-11 ink.
		expect(send(root).getAttribute('aria-disabled')).toBe('true');
		expect(send(root).hasAttribute('disabled')).toBe(false);
		expect(send(root).className).toBe('ds-btn ds-btn-primary');
		expect(send(root).hidden).toBe(false);
		expect(back(root).hidden).toBe(true);
		expect(done(root).hidden).toBe(true);
		expect(link(root).hidden).toBe(true);
	});

	it('draws Send the enabled primary once the box holds a name, and muted again when emptied', async () => {
		deployment();
		const root = await thanked();

		type(box(root), 'Northwind Logistics');
		await settled();
		expect(send(root).hasAttribute('aria-disabled')).toBe(false);

		type(box(root), '   ');
		await settled();
		expect(send(root).getAttribute('aria-disabled')).toBe('true');
	});

	/** every sentence the card's region is handed from here on. */
	function heard(root: HTMLElement): string[] {
		const node = one(root, '[data-donate-root] > [role="status"]');
		const written: string[] = [];
		const watch = new MutationObserver(() => written.push(node.textContent ?? ''));
		watch.observe(node, { childList: true, characterData: true, subtree: true });
		onTestFinished(() => watch.disconnect());
		return written;
	}

	/** Send pressed with the caret left in the box, as Enter in it presses the form's submit. */
	async function sentFromBox(root: HTMLElement): Promise<void> {
		await act(async () => {
			box(root).focus();
			send(root).click();
			for (let at = 0; at < 20; at += 1) await Promise.resolve();
		});
	}

	it('refuses a blank Send under the box with the caret in it, and sends nothing', async () => {
		const named = deployment();
		const root = await thanked();
		const written = heard(root);

		type(box(root), '   ');
		await pressed(send(root));
		await settled();

		expect(named).toEqual([]);
		expect(ask(root).hidden).toBe(false);
		expect(one(root, '#employer-problem').textContent).toBe(copy.EMPLOYER_BLANK);
		expect(box(root).getAttribute('aria-invalid')).toBe('true');
		expect(document.activeElement).toBe(box(root));
		// the box the caret lands in says the refusal, so the region saying it as well is heard twice.
		expect(written).toEqual([]);
	});

	it('says a blank Send made from the box through the region, again on every one', async () => {
		deployment();
		const root = await thanked();

		type(box(root), '   ');
		await sentFromBox(root);
		await settled();

		expect(document.activeElement).toBe(box(root));
		expect(region(root)).toBe(copy.EMPLOYER_BLANK);
		const written = heard(root);

		await sentFromBox(root);
		await settled();

		// the region holds the same words as before, so the repeat is a clear and a write a task apart.
		expect(written).toEqual(['', copy.EMPLOYER_BLANK]);
		expect(region(root)).toBe(copy.EMPLOYER_BLANK);
	});

	it('says the thank-you once, never again as the box takes an answer after a blank Send', async () => {
		deployment();
		const root = await thanked();
		expect(region(root)).toBe(copy.SUCCESS_ANNOUNCE);

		type(box(root), '   ');
		await sentFromBox(root);
		await settled();
		const written = heard(root);
		type(box(root), 'Northwind Logistics');
		await settled();

		expect(one(root, '#employer-problem').hidden).toBe(true);
		expect(written).not.toContain(copy.SUCCESS_ANNOUNCE);
	});

	it('takes a named employer, and sends it under the gift page’s token', async () => {
		const named = deployment();
		const root = await thanked();

		type(box(root), '  Northwind Logistics ');
		await pressed(send(root));

		expect(named).toEqual([{ employer: 'Northwind Logistics' }]);
	});

	it('says the details went, links the gift page, puts the caret on the row and offers the start', async () => {
		deployment();
		const root = await thanked();

		type(box(root), 'Northwind Logistics');
		await pressed(send(root));

		expect(ask(root).hidden).toBe(true);
		expect(done(root).hidden).toBe(false);
		expect(done(root).getAttribute('role')).toBe('status');
		expect(one(done(root), 'h3').textContent).toBe(copy.EMPLOYER_SENT_HEADING);
		expect(one(done(root), 'p').textContent).toBe(copy.employerSentBody('donor@example.org'));
		expect(done(root).querySelector('svg.employer-done-mark')).not.toBeNull();
		expect(document.activeElement).toBe(done(root));
		expect(link(root).hidden).toBe(false);
		expect(link(root).getAttribute('href')).toBe(GIFT_URL);
		expect(link(root).textContent).toBe(copy.OPEN_GIFT_PAGE);
		expect(back(root).textContent).toBe(copy.BACK_TO_START);
		expect(back(root).hidden).toBe(false);
		expect(root.textContent).not.toContain('Northwind Logistics');
	});

	it('sends nothing on Skip and points the donor at the gift page', async () => {
		const named = deployment();
		const root = await thanked();

		await pressed(skip(root));

		expect(named).toEqual([]);
		expect(ask(root).hidden).toBe(true);
		expect(one(done(root), 'h3').textContent).toBe(copy.EMPLOYER_SKIPPED_HEADING);
		expect(one(done(root), 'p').textContent).toBe(copy.EMPLOYER_SKIPPED_BODY);
		expect(done(root).querySelector('svg')).toBeNull();
		expect(document.activeElement).toBe(done(root));
		expect(link(root).getAttribute('href')).toBe(GIFT_URL);
		expect(back(root).textContent).toBe(copy.BACK_TO_START);
		expect(back(root).hidden).toBe(false);
	});

	it('keeps the ask open over a refused write, says it, and says it again on a second refusal', async () => {
		deployment([
			() => new Response('{}', { status: 500 }),
			() => new Response('{}', { status: 500 })
		]);
		const root = await thanked();

		type(box(root), 'Northwind Logistics');
		await pressed(send(root));
		await settled();

		expect(ask(root).hidden).toBe(false);
		expect(one(root, '#employer-problem').textContent).toBe(copy.EMPLOYER_REFUSAL);
		expect(box(root).getAttribute('aria-describedby')).toBe('employer-hint employer-problem');
		expect(region(root)).toBe(copy.EMPLOYER_REFUSAL);
		const written = heard(root);

		await pressed(send(root));
		await settled();

		// a region left holding the refusal is announced by nobody, so the resend must take it out
		// of the region before writing it back.
		expect(written.at(-1)).toBe(copy.EMPLOYER_REFUSAL);
		expect(written.slice(0, -1).some((text) => text !== copy.EMPLOYER_REFUSAL)).toBe(true);
		expect(region(root)).toBe(copy.EMPLOYER_REFUSAL);
		expect(one(root, '#employer-problem').hidden).toBe(false);
	});

	it('draws no ask on a thank-you whose quote named no gift page', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => Response.json({ ...QUOTE, giftUrl: undefined }))
		);
		const root = await thanked();

		expect(one(root, '.employer').hidden).toBe(true);
		expect(back(root).textContent).toBe(copy.BACK_TO_START);
		expect(back(root).hidden).toBe(false);
	});
});

describe('an IRA (QCD) gift', () => {
	const WITH_IRA: FormConfig = {
		...CONFIG,
		orgLegalName: 'Cedar Fork Community Pantry Inc.',
		paymentMethods: ['card', 'ira_qcd']
	};

	/** what the endpoint says of a save it refused with a code of its own. */
	const CODED_REFUSAL = 'This gift is above the most this form takes. Give $5,000.00 or less.';
	/** what the card says of a save that may have landed (`PLEDGE_UNSAVED` in @better-giving/form/machine). */
	const MAY_BE_SAVED = 'We couldn’t confirm your gift was saved. Try again.';

	/** the pledge the endpoint saves for a request, under the id the request sent. */
	function saved(request: Record<string, unknown>) {
		return {
			paymentToken: request.pledgeId,
			feeMinor: 0,
			totalMinor: request.amountMinor,
			pledge: {
				id: request.pledgeId,
				method: 'ira_qcd',
				reference: 'CFCP-IRA-4K9M',
				receiptTo: request.email,
				amountMinor: request.amountMinor,
				custodian: request.custodian,
				payeeName: 'Cedar Fork Community Pantry Inc.',
				ein: '47-3829105',
				mailingAddress: '412 Alder Lane, Suite 3\nCedar Fork, OR 97330'
			}
		};
	}

	/**
	 * the deployment: each save answered by `answers` in turn (the last for every save after), and
	 * each told press by `told` in turn the same way. every save's body and every told url are kept.
	 */
	function deployment(
		answers: readonly (
			| 'save'
			| 'blank'
			| 'unsaved'
			| 'refused'
			| 'lost'
			| 'coded'
			| 'taken'
			| 'hang'
		)[] = ['save'],
		told: readonly ('ok' | 'down' | 'missing')[] = ['ok']
	) {
		const saves: Record<string, unknown>[] = [];
		const tolds: string[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string, init?: RequestInit) => {
				if (url.endsWith('/told')) {
					tolds.push(url);
					const answer = told[Math.min(tolds.length, told.length) - 1];
					if (answer === 'missing') {
						return Response.json({ error: 'pledge_not_found' }, { status: 404 });
					}
					return answer === 'ok'
						? Response.json({ ok: true })
						: Response.json({ error: 'down' }, { status: 503 });
				}
				const request = JSON.parse(String(init?.body)) as Record<string, unknown>;
				saves.push(request);
				const answer = answers[Math.min(saves.length, answers.length) - 1];
				if (answer === 'refused') {
					return Response.json(
						{ error: 'pledge_detail_invalid', field: 'custodian', message: 'no' },
						{ status: 422 }
					);
				}
				// a save whose id already names another gift or pledge.
				if (answer === 'taken') {
					return Response.json(
						{ error: 'pledge_id_taken', message: 'This gift reference is already in use.' },
						{ status: 409 }
					);
				}
				if (answer === 'coded') {
					return Response.json(
						{ error: 'above_maximum', message: CODED_REFUSAL, fix: 'Give less.' },
						{ status: 422 }
					);
				}
				// a save whose answer never came back, which may still have landed.
				if (answer === 'lost') throw new TypeError('Failed to fetch');
				// a save still in flight.
				if (answer === 'hang') return new Promise<Response>(() => {});
				// a save answered without the pledge it saved, which may still have landed.
				if (answer === 'unsaved') return Response.json({ ...saved(request), pledge: undefined });
				// a pledge saved with no address on file, which the endpoint answers as a blank `receiptTo`.
				if (answer === 'blank') {
					const answered = saved(request);
					return Response.json({ ...answered, pledge: { ...answered.pledge, receiptTo: '' } });
				}
				return Response.json(saved(request));
			})
		);
		return { saves, tolds };
	}

	/** the head of the payment row named `name`, or null where the box lists none. */
	function row(root: HTMLElement, name: string): HTMLElement | null {
		for (const node of every(root, '[part~="payment"] *')) {
			const head = node.shadowRoot?.querySelector<HTMLElement>('.head');
			if (head?.querySelector('.name')?.textContent === name) return head;
		}
		return null;
	}

	const submit = (root: HTMLElement) => one(root, 'button[part~="submit"]');
	const custodian = (root: HTMLElement) => input(root, '#custodian');

	/** the promise chains behind a press let run. */
	async function drain(): Promise<void> {
		await act(async () => {
			for (let at = 0; at < 30; at += 1) await Promise.resolve();
		});
	}

	/** a control pressed from the keyboard, with the promise chains behind it let run. */
	async function pressHeld(node: HTMLElement): Promise<void> {
		await act(async () => {
			node.focus();
			node.click();
			for (let at = 0; at < 30; at += 1) await Promise.resolve();
		});
	}

	/**
	 * the review step of a one-time gift with the IRA (QCD) option open. `mints` is whether the
	 * challenge widget mints a token on its own (`challengeSeams`).
	 */
	async function onIra(config: FormConfig = WITH_IRA, mints = true) {
		const { root } = await card(config, {}, { mints });
		await walkToGive(root);
		const head = row(root, 'IRA (QCD)');
		if (head === null) throw new Error('no IRA (QCD) option on the review step');
		press(head);
		return root;
	}

	/** the IRA (QCD) pending screen, the custodian named and Continue pressed. */
	async function pending(server = deployment()) {
		const root = await onIra();
		type(custodian(root), 'Fidelity Investments');
		await pressHeld(submit(root));
		return { root, server };
	}

	const takeoverHeading = (root: HTMLElement) => one(screen(root), ':scope > h2');
	const takeoverPrimary = (root: HTMLElement) =>
		one(screen(root), ':scope > button[part~="action"]');

	it('lists the option after the card’s rail where the form offers it, on a one-time gift alone', async () => {
		deployment();
		const offered = await card(WITH_IRA);
		await walkToGive(offered.root);
		expect(row(offered.root, 'IRA (QCD)')).not.toBeNull();

		const notOffered = await card(CONFIG);
		await walkToGive(notOffered.root);
		expect(row(notOffered.root, 'IRA (QCD)')).toBeNull();

		const monthly = await card(WITH_IRA);
		press(one(monthly.root, '.segment > label:nth-of-type(2)'));
		await walkToGive(monthly.root);
		expect(row(monthly.root, 'IRA (QCD)')).toBeNull();
	});

	it('draws no contribution row beside the pledge', async () => {
		deployment();
		const offered = await card({ ...SPONSORED, ...WITH_IRA });
		await walkToGive(offered.root);
		expect(every(offered.root, '.row.contribution')).toHaveLength(1);

		const root = await onIra({ ...SPONSORED, ...WITH_IRA });

		expect(every(root, '.row.contribution')).toHaveLength(0);
	});

	it('states the gift alone, with no fee switch and no total, and presses Continue', async () => {
		deployment();
		const root = await onIra();

		expect(one(root, '.row.fee').hidden).toBe(true);
		expect(one(root, '.row.total').hidden).toBe(true);
		expect(one(root, '[part~="summary"] .row .figure').textContent).toBe('$25.00');
		expect(submit(root).textContent).toBe('Continue');
		expect(custodian(root).labels?.[0]?.textContent).toBe('Custodian');
		expect(shownText(root, '.benefits-title')).toBe('Benefits of giving from an IRA');
		expect(shownText(root, '.benefits-body')).toBe(
			'If you are 70½ or older, you can give up to the IRS yearly limit from your traditional IRA. Your IRA custodian must pay us directly, not you and not a donor-advised fund. It can count toward any required minimum distribution and isn’t added to your taxable income (you can’t also deduct it).'
		);
		expect(shownText(root, '.benefits-fine')).toBe(
			'This is general information, not tax advice. Talk to your tax adviser or IRA custodian about your own situation.'
		);
		expect(root.querySelector('[disabled]')).toBeNull();
	});

	it('keeps Continue, with no total and no receipt line, while the IRA (QCD) save is in flight', async () => {
		deployment(['hang']);
		const root = await onIra({ ...WITH_IRA, receipts: true });
		type(custodian(root), 'Fidelity Investments');
		await pressHeld(submit(root));

		expect(submit(root).getAttribute('aria-busy')).toBe('true');
		expect(one(submit(root), '.action-label').textContent).toBe('Continue');
		expect(one(root, '.row.fee').hidden).toBe(true);
		expect(one(root, '.row.total').hidden).toBe(true);
		expect(shownText(root, '.step-give > .aside')).toBe('');
	});

	it('saves nothing on a Continue with no custodian, and flags the box with the caret in it', async () => {
		const server = deployment();
		const root = await onIra();

		await pressHeld(submit(root));

		expect(server.saves).toEqual([]);
		expect(custodian(root).getAttribute('aria-invalid')).toBe('true');
		const problem = one(root, `#${custodian(root).getAttribute('aria-describedby')}`);
		expect(problem.textContent).toBe('Enter your IRA custodian’s name');
		expect(problem.hidden).toBe(false);
		expect(document.activeElement).toBe(custodian(root));
		// the payment box says nothing about it: the rail is chosen.
		expect(one(root, '#payment-problem').hidden).toBe(true);

		type(custodian(root), 'Fidelity Investments');
		expect(custodian(root).hasAttribute('aria-invalid')).toBe(false);
	});

	it('saves once under the id it minted, and sends the same id on the retry', async () => {
		const server = deployment(['unsaved', 'save']);
		const { root } = await pending(server);

		expect(server.saves).toHaveLength(1);
		const [first] = server.saves;
		expect(first).toMatchObject({
			method: 'ira_qcd',
			custodian: 'Fidelity Investments',
			coversFee: false,
			amountMinor: 2500
		});
		expect(first?.pledgeId).toMatch(/^[0-9a-f-]{36}$/);
		expect(takeoverHeading(root).textContent).toBe(copy.FAILED_HEADING);
		expect(one(screen(root), ':scope > .message').textContent).toBe(MAY_BE_SAVED);

		await pressHeld(takeoverPrimary(root));
		await pressHeld(submit(root));

		expect(server.saves).toHaveLength(2);
		expect(server.saves[1]?.pledgeId).toBe(first?.pledgeId);
		expect(takeoverHeading(root).textContent).toBe('Your IRA (QCD) gift is pending');
	});

	it('sends a changed request under an id of its own, and the earlier request under its own again', async () => {
		const server = deployment(['unsaved', 'unsaved', 'save']);
		const { root } = await pending(server);
		await pressHeld(takeoverPrimary(root));
		type(custodian(root), 'Vanguard');
		await pressHeld(submit(root));
		await pressHeld(takeoverPrimary(root));
		type(custodian(root), 'Fidelity Investments');
		await pressHeld(submit(root));

		const ids = server.saves.map((save) => save.pledgeId);
		expect(server.saves.map((save) => save.custodian)).toEqual([
			'Fidelity Investments',
			'Vanguard',
			'Fidelity Investments'
		]);
		expect(ids[1]).not.toBe(ids[0]);
		expect(ids[2]).toBe(ids[0]);
		expect(takeoverHeading(root).textContent).toBe('Your IRA (QCD) gift is pending');
	});

	it('says the gift may be saved where the save’s answer was lost', async () => {
		const { root } = await pending(deployment(['lost']));

		expect(takeoverHeading(root).textContent).toBe(copy.FAILED_HEADING);
		expect(one(screen(root), ':scope > .message').textContent).toBe(MAY_BE_SAVED);
		expect(said(root)).toBe(MAY_BE_SAVED);
	});

	it('states the endpoint’s own words where it refused the save with a code', async () => {
		const { root } = await pending(deployment(['coded']));

		expect(takeoverHeading(root).textContent).toBe(copy.FAILED_HEADING);
		expect(one(screen(root), ':scope > .message').textContent).toBe(CODED_REFUSAL);
	});

	it('sends a save refused pledge_id_taken once more under a fresh id, and shows the pledge', async () => {
		const server = deployment(['taken', 'save']);
		const { root } = await pending(server);

		const [first, second] = server.saves;
		expect(server.saves).toHaveLength(2);
		expect(second?.pledgeId).toMatch(/^[0-9a-f-]{36}$/);
		expect(second?.pledgeId).not.toBe(first?.pledgeId);
		// on the token the widget's reset minted, since the refused send spent the first.
		expect(second?.turnstileToken).not.toBe(first?.turnstileToken);
		expect(takeoverHeading(root).textContent).toBe('Your IRA (QCD) gift is pending');
	});

	it('shows the generic failure where the fresh id is refused pledge_id_taken too', async () => {
		const server = deployment(['taken', 'taken']);
		const { root } = await pending(server);

		expect(server.saves).toHaveLength(2);
		expect(takeoverHeading(root).textContent).toBe(copy.FAILED_HEADING);
		expect(one(screen(root), ':scope > .message').textContent).toBe(
			'This gift was not started, and nothing was charged. Try again.'
		);
	});

	it('puts the caret back in the box where the endpoint refused the custodian', async () => {
		const server = deployment(['refused']);
		const { root } = await pending(server);

		expect(server.saves).toHaveLength(1);
		expect(screen(root).classList.contains('step-give')).toBe(true);
		expect(document.activeElement).toBe(custodian(root));
		expect(custodian(root).getAttribute('aria-invalid')).toBe('true');
	});

	it('shows the pledge on arrival with the caret on its heading', async () => {
		const { root } = await pending();

		expect(takeoverHeading(root).textContent).toBe('Your IRA (QCD) gift is pending');
		expect(document.activeElement).toBe(takeoverHeading(root));
		expect(takeoverPrimary(root).textContent).toBe('I’ve asked my custodian');
		expect(one(screen(root), '.foot > a').textContent).toBe('Email these instructions');
		expect(root.querySelector('[disabled]')).toBeNull();
	});

	it('thanks the donor once the told press lands, the caret on the thank-you’s heading', async () => {
		const { root, server } = await pending();

		await pressHeld(takeoverPrimary(root));

		expect(server.tolds).toHaveLength(1);
		expect(server.tolds[0]).toMatch(/\/api\/v1\/forms\/[^/]+\/donations\/[0-9a-f-]{36}\/told$/);
		expect(server.tolds[0]).toContain(String(server.saves[0]?.pledgeId));
		expect(takeoverHeading(root).textContent).toBe('Thank you');
		expect(document.activeElement).toBe(takeoverHeading(root));
		const notice = one(screen(root), '.ds-notice-card-info');
		// no region of its own: one created and filled in one commit is dropped, so the card's says it.
		expect(notice.hasAttribute('role')).toBe(false);
		expect(notice.textContent).toContain(
			'Your gift counts when it arrives. We’ll email a receipt to donor@example.org then.'
		);
		expect(said(root)).toBe(
			'We’ve told the organization. Your gift counts when it arrives. We’ll email a receipt to donor@example.org then.'
		);
		expect(root.querySelector('[disabled]')).toBeNull();
	});

	it('shows the transfer instructions for a pledge saved with no address, and thanks without a receipt', async () => {
		const { root, server } = await pending(deployment(['blank']));

		expect(server.saves).toHaveLength(1);
		expect(takeoverHeading(root).textContent).toBe('Your IRA (QCD) gift is pending');
		expect(takeoverPrimary(root).textContent).toBe('I’ve asked my custodian');
		expect(one(screen(root), '.pledge-details').textContent).toContain('CFCP-IRA-4K9M');

		await pressHeld(takeoverPrimary(root));

		expect(takeoverHeading(root).textContent).toBe('Thank you');
		expect(one(screen(root), '.ds-notice-card-info .ds-notice-card-body').textContent).toBe(
			'Your gift counts when it arrives.'
		);
		expect(said(root)).toBe('We’ve told the organization. Your gift counts when it arrives.');
	});

	it('shows the error notice and Try again where the told press failed, and thanks on the retry', async () => {
		const { root, server } = await pending(deployment(['save'], ['down', 'down', 'ok']));
		const refused =
			'We couldn’t tell the organization. Your gift is saved. Check your connection and try again.';

		await pressHeld(takeoverPrimary(root));

		expect(server.tolds).toHaveLength(1);
		expect(takeoverHeading(root).textContent).toBe('Your IRA (QCD) gift is pending');
		const notice = one(screen(root), '.ds-notice-card-destructive');
		expect(notice.hidden).toBe(false);
		expect(notice.hasAttribute('role')).toBe(false);
		expect(said(root)).toBe(refused);
		expect(takeoverPrimary(root).textContent).toBe('Try again');
		expect(root.querySelector('[disabled]')).toBeNull();

		// a second press refused the same way is said again: the region is cleared while it is in flight.
		press(takeoverPrimary(root));
		expect(said(root)).toBe('');
		await drain();
		expect(server.tolds).toHaveLength(2);
		expect(said(root)).toBe(refused);

		await pressHeld(takeoverPrimary(root));

		expect(server.tolds).toHaveLength(3);
		expect(takeoverHeading(root).textContent).toBe('Thank you');
	});

	it('saves a pledge the told press could not find again under a new reference, and tells on the press after', async () => {
		const { root, server } = await pending(deployment(['save'], ['missing', 'ok']));
		const lost =
			'We couldn’t tell the organization. We couldn’t find your gift. Press Try again to save it again under a new reference.';

		await pressHeld(takeoverPrimary(root));

		expect(one(screen(root), '.ds-notice-card-destructive').textContent).toBe(
			'We couldn’t tell the organizationWe couldn’t find your gift. Press Try again to save it again under a new reference.'
		);
		expect(said(root)).toBe(lost);
		expect(takeoverPrimary(root).textContent).toBe('Try again');

		press(takeoverPrimary(root));
		expect(said(root)).toBe('');
		await drain();

		const [first, second] = server.saves;
		expect(server.saves).toHaveLength(2);
		expect(second?.pledgeId).not.toBe(first?.pledgeId);
		expect(server.tolds).toHaveLength(1);
		expect(takeoverHeading(root).textContent).toBe('Your IRA (QCD) gift is pending');
		const resaved =
			'We saved your gift again. Your new reference is CFCP-IRA-4K9M. Use it for your transfer.';
		expect(one(screen(root), '.ds-notice-card-info').textContent).toBe(
			'We saved your gift againYour new reference is CFCP-IRA-4K9M. Use it for your transfer.'
		);
		expect(said(root)).toBe(resaved);
		expect(takeoverPrimary(root).textContent).toBe('I’ve asked my custodian');
		expect(document.activeElement).toBe(takeoverPrimary(root));

		await pressHeld(takeoverPrimary(root));

		expect(server.tolds).toHaveLength(2);
		expect(server.tolds[1]).toContain(String(second?.pledgeId));
		expect(takeoverHeading(root).textContent).toBe('Thank you');
	});

	// the widget sits in a step this screen hides, so one asking the donor to solve something for the
	// save made again is drawn beside the Try again they pressed, where they can.
	it('draws a widget asking for the donor beside Try again, and saves on the token it mints', async () => {
		const server = deployment(['save'], ['missing', 'ok']);
		const root = await onIra(WITH_IRA, false);
		type(custodian(root), 'Fidelity Investments');
		token('tok_first');
		await pressHeld(submit(root));
		await pressHeld(takeoverPrimary(root));
		expect(widget.drawn).toHaveLength(1);

		await pressHeld(takeoverPrimary(root));
		act(() => {
			widget.asks();
		});
		await drain();

		expect(widget.drawn).toHaveLength(2);
		const beside = widget.drawn[1];
		expect(screen(root).contains(beside ?? null)).toBe(true);
		expect(beside?.closest('[hidden]')).toBeNull();
		expect(beside?.previousElementSibling).toBe(takeoverPrimary(root));

		token('tok_solved');
		await drain();
		const [first, second] = server.saves;
		expect(server.saves.map((save) => save.turnstileToken)).toEqual(['tok_first', 'tok_solved']);
		expect(second?.pledgeId).not.toBe(first?.pledgeId);
		expect(takeoverHeading(root).textContent).toBe('Your IRA (QCD) gift is pending');
	});

	// the puzzle drawn under it is what the donor must act on, and no press is out while it asks.
	it('leaves Try again unbusy while the widget for the save made again asks the donor', async () => {
		deployment(['save'], ['missing', 'ok']);
		const root = await onIra(WITH_IRA, false);
		type(custodian(root), 'Fidelity Investments');
		token('tok_first');
		await pressHeld(submit(root));
		await pressHeld(takeoverPrimary(root));

		await pressHeld(takeoverPrimary(root));
		expect(takeoverPrimary(root).getAttribute('aria-busy')).toBe('true');
		act(() => {
			widget.asks();
		});
		await drain();

		expect(takeoverPrimary(root).getAttribute('aria-busy')).toBe('false');
	});

	describe('a Copy over a notice', () => {
		const stubClipboard = () => {
			const clipboard = { writeText: vi.fn(async () => {}) };
			vi.stubGlobal('navigator', { ...navigator, clipboard });
			return clipboard;
		};
		async function copyOf(root: HTMLElement, noun: string): Promise<void> {
			await act(async () => {
				one(screen(root), `[aria-label="Copy ${noun}"]`).click();
				for (let at = 0; at < 4; at += 1) await Promise.resolve();
			});
		}

		it('says each Copy pressed under the notice of a save made again, and not the notice again', async () => {
			const clipboard = stubClipboard();
			const { root } = await pending(deployment(['save'], ['missing', 'ok']));
			await pressHeld(takeoverPrimary(root));
			await pressHeld(takeoverPrimary(root));
			expect(said(root)).toBe(
				'We saved your gift again. Your new reference is CFCP-IRA-4K9M. Use it for your transfer.'
			);

			await copyOf(root, 'reference');
			expect(said(root)).toBe('Reference copied.');

			clipboard.writeText.mockRejectedValueOnce(new Error('denied'));
			await copyOf(root, 'EIN');
			expect(said(root)).toBe('EIN not copied. It is selected so you can copy it.');
			await drain();
			expect(said(root)).toBe('EIN not copied. It is selected so you can copy it.');
		});

		it('says a Copy under a refused told press’s notice, and the next refusal over it', async () => {
			stubClipboard();
			const { root } = await pending(deployment(['save'], ['down', 'down', 'ok']));
			const refused =
				'We couldn’t tell the organization. Your gift is saved. Check your connection and try again.';
			await pressHeld(takeoverPrimary(root));
			expect(said(root)).toBe(refused);

			await copyOf(root, 'reference');
			expect(said(root)).toBe('Reference copied.');

			await pressHeld(takeoverPrimary(root));
			expect(said(root)).toBe(refused);
		});
	});

	// the press relabelled to Try again is the same control on the same screen, so every refusal is
	// the region's to say and the caret stays on the press; the thank-you's new heading still takes it.
	it('leaves the caret on the press through every refused told press', async () => {
		const { root } = await pending(deployment(['save'], ['down', 'down', 'ok']));
		const carets: string[] = [];

		for (const _ of [1, 2]) {
			await pressHeld(takeoverPrimary(root));
			carets.push(document.activeElement === takeoverPrimary(root) ? 'press' : 'moved');
		}
		await pressHeld(takeoverPrimary(root));

		expect(carets).toEqual(['press', 'press']);
		expect(takeoverHeading(root).textContent).toBe('Thank you');
		expect(document.activeElement).toBe(takeoverHeading(root));
	});

	it('starts a fresh card from Done', async () => {
		const { root } = await pending();
		await pressHeld(takeoverPrimary(root));

		await pressHeld(one(screen(root), '.foot > button'));

		expect(screen(root).querySelector('h2')?.textContent).toBe(copy.STEP_HEADINGS[0]);
	});
});

/** the words of the nodes `selector` matches that are not hidden themselves, joined. */
function shownText(root: HTMLElement, selector: string): string {
	return every(root, selector)
		.filter((node) => !node.hidden)
		.map((node) => node.textContent ?? '')
		.join('|');
}

// the served config's deductibility statement, drawn once on the review step in the registry's block
// note and by no wording of the app's own (the embed's twin is in packages/form/src/element.dom.spec.ts).
describe('the deductibility statement', () => {
	it('draws the sentence the config carries, above the receipt line and the press', async () => {
		const { root } = await card();
		await walkToGive(root);

		const notes = every(root, '.ds-block-note');
		expect(notes.map((note) => note.textContent)).toEqual(['Helping Hands is a 501(c)(3).']);
		expect(notes[0]?.closest('.step-give')).not.toBeNull();
		expect(notes[0]?.nextElementSibling?.classList.contains('aside')).toBe(true);
	});

	it('draws no node at all where the config carries an empty statement', async () => {
		const { root } = await card({ ...CONFIG, deductibilityStatement: '' });
		await walkToGive(root);

		expect(every(root, '.ds-block-note')).toHaveLength(0);
		expect(root.textContent).not.toContain('501(c)(3)');
	});

	it('stands in the review section, which is hidden until the donor walks to it', async () => {
		const { root } = await card();

		const before = one(root, '.ds-block-note').closest<HTMLElement>('.step-give');
		expect(before?.hidden).toBe(true);

		await walkToGive(root);

		expect(one(root, '.ds-block-note').closest<HTMLElement>('.step-give')?.hidden).toBe(false);
	});

	it('draws the statement as served: padding kept, an entity and a tag as literal text', async () => {
		const served = '  Gifts & grants <b>are</b> &amp; deductible.  ';
		const { root } = await card({ ...CONFIG, deductibilityStatement: served });
		await walkToGive(root);

		const note = one(root, '.ds-block-note');
		expect(note.textContent).toBe(served);
		expect(note.querySelector('b')).toBeNull();
	});

	it('is followed by the receipt line itself, not by another aside', async () => {
		const { root } = await card({ ...CONFIG, receipts: true });
		await walkToGive(root);

		const next = one(root, '.ds-block-note').nextElementSibling;
		expect(next?.classList.contains('aside')).toBe(true);
		expect(next?.textContent).toBe('Receipt to donor@example.org');
	});
});

// the contribution row is the element's (`contributionRow` in packages/form/src/views.ts, specified
// in packages/form/src/element.dom.spec.ts): the same nodes, words and figures, the rules the flow's.
describe('the contribution row', () => {
	async function atReview(config: FormConfig = SPONSORED) {
		const reached = await card(config);
		await walkToGive(reached.root);
		return reached;
	}

	/** the `at`th chip's radio, counted from 1; the fourth is the pencil. */
	const chip = (root: HTMLElement, at: number) =>
		input(root, `.contribution-chips > label:nth-of-type(${at}) input[type="radio"]`);
	const custom = (root: HTMLElement) => chip(root, 4);
	const picked = (root: HTMLElement) =>
		every(root, '.contribution-chips input[type="radio"]')
			.filter((node) => node instanceof HTMLInputElement && node.checked)
			.map((node) => node.getAttribute('value'));
	const feeToggle = (root: HTMLElement) =>
		input(root, '.row.fee .fee-decision input[type="checkbox"]');
	const box = (root: HTMLElement) => input(root, '#contribution-entry');
	const entry = (root: HTMLElement) => one(root, '.contribution-entry');
	const total = (root: HTMLElement) => one(root, '.row.total output.figure').textContent;
	const feeNote = (root: HTMLElement) => one(root, '#fee-note').textContent;
	const submit = (root: HTMLElement) => one(root, 'button[part~="submit"]');
	const giftLabel = (root: HTMLElement) =>
		shownText(root, '[part~="summary"] > .row:first-child > .row-label');
	/** the sponsor row's label and figure while it is drawn, `[]` while it is hidden. */
	const sponsorRow = (root: HTMLElement) =>
		every(root, '[part~="summary"] > .row.sponsor:not([hidden]) > span').map(
			(node) => node.textContent
		);

	/** the caret put in the box, or taken out of it. */
	function enter(node: HTMLElement): void {
		act(() => {
			node.focus();
		});
	}
	function leave(node: HTMLElement): void {
		act(() => {
			node.blur();
		});
	}

	/** a key pressed on a control, returning the event so a spec can ask whether it was cancelled. */
	function key(node: HTMLElement, name: string, repeat = false): KeyboardEvent {
		const event = new KeyboardEvent('keydown', {
			key: name,
			repeat,
			bubbles: true,
			cancelable: true
		});
		act(() => {
			node.dispatchEvent(event);
		});
		return event;
	}

	/** the pencil pressed with a pointer, the way a click on its chip arrives. */
	function pointAt(node: HTMLInputElement): void {
		act(() => {
			node.dispatchEvent(new Event('pointerdown', { bubbles: true }));
			node.click();
		});
	}

	/** every request the card makes from here on, answered with `body` or left in flight. */
	function quoting(body?: unknown): unknown[] {
		const sent: unknown[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_url: string, init?: RequestInit) => {
				sent.push(JSON.parse(String(init?.body ?? 'null')));
				return body === undefined ? new Promise<Response>(() => {}) : Response.json(body);
			})
		);
		return sent;
	}

	/**
	 * a control pressed from the keyboard, with a task's turn let run. a task drains every promise
	 * chain behind the press, so a request sent at any depth is in `quoting`'s record by the time a
	 * spec asserts that none was.
	 */
	async function pressHeld(node: HTMLElement): Promise<void> {
		await act(async () => {
			node.focus();
			node.click();
			await new Promise<void>((settle) => setTimeout(settle, 0));
		});
	}

	it('starts with nothing picked, in the order gift, contribution, fee, total', async () => {
		const { root } = await atReview();

		const rows = every(root, '.step-give [part~="summary"] > .row:not([hidden])').map(
			(row) => row.className
		);
		expect(rows).toEqual(['row', 'row program', 'row contribution', 'row fee', 'row total']);
		expect(shownText(root, '.contribution-line > .row-label')).toBe(
			'Support free fundraising tools'
		);
		expect(sponsorRow(root)).toEqual([]);
		// `startsAt` is set, and still nothing is picked.
		expect(picked(root)).toEqual([]);
		expect(entry(root).hidden).toBe(true);
		expect(every(root, '.row.contribution button')).toEqual([]);
		expect(giftLabel(root)).toBe('One-time gift');
		expect(feeNote(root)).toBe('You add $1.06 so Helping Hands receives the full $25.00.');
		expect(total(root)).toBe('$26.06');
	});

	// the platform's line, word for word, with the sponsor's short name; its first sentence says the
	// sponsor charges no platform fees, which only a config stating `fiscalSponsorship` as `null` lets
	// it say (`ContributionView.noPlatformFee` in @better-giving/form/connect).
	const ASK =
		'A small optional contribution, separate from any payment processing fee, helps keep this free for every nonprofit.';
	const THANKS =
		'Your contribution to Better Giving 501(c)(3) is separate from payment processing fees and goes directly to keeping this platform free for nonprofits. Thank you.';
	const note = (root: HTMLElement) => shownText(root, '#contribution-note');

	it.each([
		[
			'charged no fiscal-sponsorship fee',
			null,
			`Better Giving 501(c)(3) is a nonprofit and charges no platform fees. ${ASK}`
		],
		['charged a fiscal-sponsorship fee', { rate: 0.029 }, ASK],
		['not told either way', undefined, ASK]
	] as const)('asks under the group, on a deployment %s', async (_, fiscalSponsorship, words) => {
		const { root } = await atReview(
			fiscalSponsorship === undefined ? SPONSORED : { ...SPONSORED, fiscalSponsorship }
		);

		expect(note(root)).toBe(words);
	});

	it('sets the sponsor and 501(c)(3) bold as words, never a link', async () => {
		const { root } = await atReview({ ...SPONSORED, fiscalSponsorship: null });

		expect(
			every(root, '#contribution-note > .contribution-sponsor').map((n) => n.textContent)
		).toEqual(['Better Giving 501(c)(3)']);
		expect(every(root, '.row.contribution a')).toEqual([]);

		press(chip(root, 1));

		expect(note(root)).toBe(THANKS);
		expect(
			every(root, '#contribution-note > .contribution-sponsor').map((n) => n.textContent)
		).toEqual(['Better Giving 501(c)(3)']);
		expect(every(root, '.row.contribution a')).toEqual([]);
	});

	it.each([
		['a rate', 1],
		['the pencil', 4]
	] as const)(
		'thanks the donor under the group once %s is picked, and asks again once it is cleared',
		async (_, at) => {
			const { root } = await atReview({ ...SPONSORED, fiscalSponsorship: null });

			press(chip(root, at));
			expect(note(root)).toBe(THANKS);

			press(chip(root, at));
			expect(note(root)).toBe(
				`Better Giving 501(c)(3) is a nonprofit and charges no platform fees. ${ASK}`
			);
		}
	);

	it('names the chips’ radio group by the line’s label, described by the platform’s line', async () => {
		const { root } = await atReview();

		const group = one(root, '.contribution-line > .contribution-chips');
		expect(group.getAttribute('role')).toBe('radiogroup');
		expect(group.getAttribute('aria-label')).toBeNull();
		const named = group.getAttribute('aria-labelledby') ?? '';
		expect(one(root, `#${named}`).textContent).toBe('Support free fundraising tools');
		expect(group.getAttribute('aria-describedby')).toBe('contribution-note');
	});

	it('shows each rate as its percent alone, then the pencil named Custom amount', async () => {
		const { root } = await atReview();

		const chips = every(root, '.contribution-chips > label');
		expect(chips.map((node) => node.textContent)).toEqual(['10%', '15%', '20%', '']);
		expect(chips.map((node) => node.getAttribute('part'))).toEqual(Array(4).fill('amount-option'));
		const pencil = root.querySelector(
			'.contribution-chips > label:nth-of-type(4) > svg.contribution-glyph'
		);
		expect(pencil?.getAttribute('aria-hidden')).toBe('true');
		expect(custom(root).getAttribute('aria-label')).toBe('Custom amount');
		expect(chip(root, 1).getAttribute('aria-label')).toBeNull();
	});

	it('quotes no contribution while nothing is picked', async () => {
		const { root, payment } = await atReview();
		payment.pick('card');
		const sent = quoting({ paymentToken: 'pi_1_secret_x', feeMinor: 106, totalMinor: 2606 });

		await pressHeld(submit(root));

		expect(sent).toHaveLength(1);
		expect(sent[0]).not.toHaveProperty('contributionMinor');
	});

	it('adds a rate picked, edges its chip, names both gifts and says what it added', async () => {
		const { root } = await atReview();
		enter(chip(root, 1));

		press(chip(root, 1));

		expect(picked(root)).toEqual(['0.1']);
		expect(one(root, '.contribution-chips > label:nth-of-type(1)').getAttribute('part')).toBe(
			'amount-option selected'
		);
		// the figure is the sponsor row's, under the gift's, and never on the group's line.
		const rows = every(root, '.step-give [part~="summary"] > .row:not([hidden])').map(
			(row) => row.className
		);
		expect(rows).toEqual([
			'row',
			'row sponsor',
			'row program',
			'row contribution',
			'row fee',
			'row total'
		]);
		expect(giftLabel(root)).toBe('Donation for Helping Hands');
		// the nonprofit's name alone is set a step heavier; the sponsor row stays at the label's weight.
		expect(
			every(root, '[part~="summary"] > .row:first-child > .row-label > .recipient').map(
				(node) => node.textContent
			)
		).toEqual(['Helping Hands']);
		expect(one(root, '[part~="summary"] > .row.sponsor > .row-label').children).toHaveLength(0);
		expect(sponsorRow(root)).toEqual(['Donation for Better Giving', '$2.50']);
		expect(one(root, '.contribution-line').textContent).toBe(
			'Support free fundraising tools10%15%20%'
		);
		// $25.00 and $2.50 grossed up together at 2.9% + 30¢.
		expect(one(root, '.row.fee .figure').textContent).toBe('+ $1.14');
		expect(feeNote(root)).toBe(
			'You add $1.14 so Helping Hands receives the full $25.00 and Better Giving the full $2.50.'
		);
		expect(total(root)).toBe('$28.64');
		expect(one(submit(root), '.action-label').textContent).toBe('Donate $28.64');
		expect(said(root)).toBe('Contribution of $2.50 added. Total today is $28.64.');
		expect(document.activeElement).toBe(chip(root, 1));
		expect(entry(root).hidden).toBe(true);
	});

	it('takes the pick back with a second press on its chip, to the gift and its covered fee', async () => {
		const { root } = await atReview();
		press(chip(root, 2));
		expect(said(root)).toBe('Contribution of $3.75 added. Total today is $29.92.');

		press(chip(root, 2));

		expect(picked(root)).toEqual([]);
		expect(sponsorRow(root)).toEqual([]);
		expect(giftLabel(root)).toBe('One-time gift');
		expect(feeNote(root)).toBe('You add $1.06 so Helping Hands receives the full $25.00.');
		expect(total(root)).toBe('$26.06');
		expect(said(root)).toBe('Contribution removed. Total today is $26.06.');
	});

	it('takes the pick back with Enter on its chip, which never reaches the button that spends the money', async () => {
		const { root, payment } = await atReview();
		payment.pick('card');
		const sent = quoting();
		press(chip(root, 1));

		const pressed = key(chip(root, 1), 'Enter');
		await settled();

		// happy-dom runs no implicit form submission, so `sent` and the step hold whether or not the
		// keydown is cancelled: `defaultPrevented` is what proves Enter reaches no submit.
		expect(pressed.defaultPrevented).toBe(true);
		expect(sent).toEqual([]);
		expect(screen(root).className).toContain('step-give');
		expect(picked(root)).toEqual([]);
		expect(said(root)).toBe('Contribution removed. Total today is $26.06.');
	});

	it('presses a chip once for a held Enter, and cancels the repeat so the browser submits nothing', async () => {
		const { root } = await atReview();

		key(chip(root, 1), 'Enter');
		// one repeat, not two: a pair of toggles lands back on the pick and would hide them.
		const repeat = key(chip(root, 1), 'Enter', true);
		await settled();

		expect(picked(root)).toEqual(['0.1']);
		expect(said(root)).toBe('Contribution of $2.50 added. Total today is $28.64.');
		expect(repeat.defaultPrevented).toBe(true);
	});

	it('takes the pick back with Space on its chip, and cancels the keyup firefox would click it again on', async () => {
		const { root, payment } = await atReview();
		payment.pick('card');
		press(chip(root, 1));

		key(chip(root, 1), ' ');
		const released = new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true });
		act(() => {
			chip(root, 1).dispatchEvent(released);
		});
		await settled();

		// firefox's own Space click runs after the listener, on the now unchecked radio.
		expect(released.defaultPrevented).toBe(true);
		expect(picked(root)).toEqual([]);
		expect(said(root)).toBe('Contribution removed. Total today is $26.06.');
	});

	it('leaves the Space keyup on an unpicked chip uncancelled, so the browser picks it', async () => {
		const { root } = await atReview();

		key(chip(root, 1), ' ');
		const released = new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true });
		act(() => {
			chip(root, 1).dispatchEvent(released);
		});
		await settled();

		// a cancelled keyup is a pick the browser never makes; happy-dom makes none of its own.
		expect(released.defaultPrevented).toBe(false);
		expect(picked(root)).toEqual([]);
	});

	it('keeps the four chips one radio group, so they are one tab stop the arrows move within', async () => {
		const { root } = await atReview();

		const names = [1, 2, 3, 4].map((at) => chip(root, at).getAttribute('name'));

		expect(names[0]).toMatch(/\S/);
		expect(names).toEqual(Array(4).fill(names[0]));
	});

	it.each([
		['5000', null],
		['5000.01', 'Contributions can be up to $5,000.00.']
	])('draws a box left at %s as %s', async (typed, refusal) => {
		const { root } = await atReview();
		press(custom(root));
		type(box(root), typed);
		enter(box(root));
		leave(box(root));

		if (refusal === null) {
			expect(box(root).getAttribute('aria-invalid')).toBeNull();
			expect(sponsorRow(root)).toEqual(['Donation for Better Giving', '$5,000.00']);
		} else {
			expect(box(root).getAttribute('aria-invalid')).toBe('true');
			expect(shownText(root, '#contribution-problem')).toBe(refusal);
			expect(sponsorRow(root)).toEqual([]);
		}
	});

	it('moves the pick to another rate in one press', async () => {
		const { root } = await atReview();
		press(chip(root, 1));

		press(chip(root, 3));

		expect(picked(root)).toEqual(['0.2']);
		expect(sponsorRow(root)).toEqual(['Donation for Better Giving', '$5.00']);
		// $25.00 and $5.00 grossed up together at 2.9% + 30¢: 3,030 / 0.971 rounds up to 3,121.
		expect(total(root)).toBe('$31.21');
		expect(said(root)).toBe('Contribution of $5.00 added. Total today is $31.21.');
	});

	it('shows the program the gift goes to, the gift and the sponsor row together once a rate is picked', async () => {
		const { root } = await card(SPONSORED);
		await choose(root, 'program', 'Schools');
		await walkToGive(root);

		press(chip(root, 1));

		const rows = every(root, '.step-give [part~="summary"] > .row:not([hidden])').map(
			(row) => row.className
		);
		expect(rows).toEqual([
			'row',
			'row sponsor',
			'row program',
			'row contribution',
			'row fee',
			'row total'
		]);
		expect(one(root, '.row.program .program-name').textContent).toBe('Schools');
		expect(giftLabel(root)).toBe('Donation for Helping Hands');
		expect(sponsorRow(root)).toEqual(['Donation for Better Giving', '$2.50']);
	});

	it('opens the box only while the pencil is picked, with the caret in it on a press', async () => {
		const { root } = await atReview();

		pointAt(custom(root));

		expect(picked(root)).toEqual(['custom']);
		expect(entry(root).hidden).toBe(false);
		expect(document.activeElement).toBe(box(root));
		expect(box(root).value).toBe('');
		expect(box(root).placeholder).toBe('Enter contribution amount');
		expect(one(root, 'label[for="contribution-entry"]').textContent).toBe('Contribution amount');
		expect(box(root).getAttribute('aria-describedby')).toBe('contribution-note');
		// an empty box counts nothing, and picking the pencil says nothing until the box is left.
		expect(sponsorRow(root)).toEqual([]);
		expect(total(root)).toBe('$26.06');
		expect(said(root)).toBe('');

		press(chip(root, 1));

		expect(entry(root).hidden).toBe(true);
	});

	it('opens the box with Enter on the pencil and puts the caret in it, without submitting', async () => {
		const { root, payment } = await atReview();
		payment.pick('card');
		const sent = quoting();
		enter(custom(root));

		const pressed = key(custom(root), 'Enter');
		await settled();

		expect(pressed.defaultPrevented).toBe(true);
		expect(sent).toEqual([]);
		expect(picked(root)).toEqual(['custom']);
		expect(document.activeElement).toBe(box(root));
	});

	it('reaches the chips, then the box while the pencil is picked, then the fee switch', async () => {
		const { root } = await atReview();
		const order = () =>
			every(root, '.step-give [part~="summary"] input').filter(
				(node) => node.closest('[hidden]') === null
			);
		const chips = [1, 2, 3, 4].map((at) => chip(root, at));

		expect(order()).toEqual([...chips, feeToggle(root)]);

		press(custom(root));

		expect(order()).toEqual([...chips, box(root), feeToggle(root)]);
	});

	it('follows an amount as it is typed, says nothing per keystroke, and says the total once the box is left', async () => {
		const { root } = await atReview();
		press(feeToggle(root));
		expect(said(root)).toBe('Total today is $25.00.');
		pointAt(custom(root));

		type(box(root), '1');
		type(box(root), '10');

		expect(box(root).value).toBe('10');
		expect(sponsorRow(root)).toEqual(['Donation for Better Giving', '$10.00']);
		expect(total(root)).toBe('$35.00');
		expect(said(root)).toBe('');

		leave(box(root));

		expect(box(root).value).toBe('10.00');
		expect(said(root)).toBe('Total today is $35.00.');
	});

	it('covers the fee on a custom amount in one figure, named for both', async () => {
		const { root } = await atReview();
		pointAt(custom(root));

		type(box(root), '10');

		// $25.00 and $10.00 grossed up at 2.9% + 30¢, as the element's card does for the same case.
		expect(one(root, '.row.fee .figure').textContent).toBe('+ $1.36');
		expect(feeNote(root)).toBe(
			'You add $1.36 so Helping Hands receives the full $25.00 and Better Giving the full $10.00.'
		);
		expect(total(root)).toBe('$36.36');
	});

	it.each([
		['picked', 1],
		['not picked', null]
	] as const)(
		'states no fee note while the fee is not covered, a contribution %s',
		async (_, at) => {
			const { root } = await atReview();
			if (at !== null) press(chip(root, at));

			press(feeToggle(root));

			expect(one(root, '#fee-note').hidden).toBe(true);
			expect(feeNote(root)).toBe('');
			expect(feeToggle(root).getAttribute('aria-describedby')).toBeNull();
		}
	);

	it('takes a contribution of one cent', async () => {
		const { root } = await atReview();
		pointAt(custom(root));

		type(box(root), '0.01');
		leave(box(root));

		expect(box(root).getAttribute('aria-invalid')).toBeNull();
		expect(sponsorRow(root)).toEqual(['Donation for Better Giving', '$0.01']);
		// $25.00 and $0.01 grossed up together at 2.9% + 30¢: 2,531 / 0.971 rounds up to 2,607.
		expect(total(root)).toBe('$26.07');
		expect(said(root)).toBe('Total today is $26.07.');
	});

	it('sends a contribution of one cent as one minor unit', async () => {
		const { root, payment } = await atReview();
		payment.pick('card');
		pointAt(custom(root));
		type(box(root), '0.01');
		leave(box(root));
		const sent = quoting();

		await pressHeld(submit(root));

		expect(sent).toHaveLength(1);
		expect((sent[0] as { contributionMinor?: number }).contributionMinor).toBe(1);
	});

	// the pencil picked is a contribution asked for, so a box holding no amount is refused rather
	// than read as none: pressing the pencil again is how it is taken back.
	it.each([
		['left untouched', null],
		['emptied', ''],
		['at 0', '0']
	] as const)('refuses the pencil’s box %s on leaving it, keeping the pick', async (_, typed) => {
		const { root } = await atReview();
		pointAt(custom(root));
		if (typed !== null) {
			type(box(root), '10');
			type(box(root), typed);
		}

		leave(box(root));

		expect(picked(root)).toEqual(['custom']);
		expect(entry(root).hidden).toBe(false);
		expect(box(root).getAttribute('aria-invalid')).toBe('true');
		expect(shownText(root, '#contribution-problem')).toBe('Enter at least $0.01.');
		expect(sponsorRow(root)).toEqual([]);
		expect(total(root)).toBe('$26.06');
		expect(said(root)).toBe('Enter at least $0.01. Total today is $26.06.');

		press(custom(root));

		expect(picked(root)).toEqual([]);
		expect(entry(root).hidden).toBe(true);
		expect(said(root)).toBe('Contribution removed. Total today is $26.06.');
	});

	it('refuses Donate over the pencil’s empty box, with the caret sent to the box', async () => {
		const { root, payment } = await atReview();
		payment.pick('card');
		press(custom(root));
		const sent = quoting();

		await pressHeld(submit(root));
		await settled();

		expect(sent).toEqual([]);
		expect(screen(root).className).toContain('step-give');
		expect(document.activeElement).toBe(box(root));
		expect(shownText(root, '#contribution-problem')).toBe('Enter at least $0.01.');
		expect(said(root)).toBe('Enter at least $0.01. Total today is $26.06.');
		expect(one(root, '#payment-problem').hidden).toBe(true);
	});

	it.each([
		['0', '0.00', 'Enter at least $0.01.'],
		['7500', '7500.00', 'Contributions can be up to $5,000.00.']
	])(
		'refuses %s on leaving the box and on Donate, with the caret sent to the box',
		async (typed, held, words) => {
			const { root, payment } = await atReview();
			payment.pick('card');
			pointAt(custom(root));

			type(box(root), typed);
			leave(box(root));

			expect(box(root).value).toBe(held);
			expect(box(root).getAttribute('aria-invalid')).toBe('true');
			// the platform's line stays on screen under the refusal, so it still describes the box.
			expect(box(root).getAttribute('aria-describedby')).toBe(
				'contribution-problem contribution-note'
			);
			expect(shownText(root, '#contribution-problem')).toBe(words);
			expect(one(root, '.contribution-entry > [part~="amount-input"]').getAttribute('part')).toBe(
				'amount-input invalid'
			);
			expect(sponsorRow(root)).toEqual([]);
			expect(giftLabel(root)).toBe('One-time gift');
			expect(total(root)).toBe('$26.06');
			expect(said(root)).toBe(`${words} Total today is $26.06.`);

			const sent = quoting();
			await pressHeld(submit(root));
			await settled();

			expect(sent).toEqual([]);
			expect(screen(root).className).toContain('step-give');
			expect(document.activeElement).toBe(box(root));
			expect(said(root)).toBe(`${words} Total today is $26.06.`);
			// refused for the contribution, not the rail: the payment box is asked nothing.
			expect(one(root, '#payment-problem').hidden).toBe(true);
		}
	);

	it('takes the sponsor row away and the gift row back to its label once a custom amount is refused', async () => {
		const { root } = await atReview();
		pointAt(custom(root));
		type(box(root), '10');
		leave(box(root));
		expect(sponsorRow(root)).toEqual(['Donation for Better Giving', '$10.00']);
		expect(giftLabel(root)).toBe('Donation for Helping Hands');
		enter(box(root));

		type(box(root), '7500');

		expect(sponsorRow(root)).toEqual([]);
		expect(giftLabel(root)).toBe('One-time gift');
		expect(total(root)).toBe('$26.06');
	});

	// the refusal already stands on screen and was said once; leaving the box again with nothing
	// typed, or the window losing focus, is no news.
	it('says a standing refusal again on leaving the box only where the donor typed since', async () => {
		const { root } = await atReview();
		const cap = 'Contributions can be up to $5,000.00.';
		pointAt(custom(root));
		type(box(root), '7500');
		leave(box(root));
		expect(said(root)).toBe(`${cap} Total today is $26.06.`);

		press(feeToggle(root));
		expect(said(root)).toBe('Total today is $25.00.');

		enter(box(root));
		leave(box(root));
		expect(said(root)).toBe('Total today is $25.00.');
		expect(shownText(root, '#contribution-problem')).toBe(cap);

		enter(box(root));
		type(box(root), '8000');
		leave(box(root));
		expect(said(root)).toBe(`${cap} Total today is $25.00.`);
	});

	it('refuses an amount typed and never left on Donate', async () => {
		const { root, payment } = await atReview();
		payment.pick('card');
		press(custom(root));
		type(box(root), '7500');
		const sent = quoting();

		await pressHeld(submit(root));

		expect(sent).toEqual([]);
		expect(box(root).getAttribute('aria-invalid')).toBe('true');
		expect(document.activeElement).toBe(box(root));
		expect(said(root)).toBe('Contributions can be up to $5,000.00. Total today is $26.06.');
	});

	// Donate said the refusal, so what was typed before the press has been answered.
	it('says a refusal Donate said once, not again on leaving the box with nothing typed since', async () => {
		const { root, payment } = await atReview();
		payment.pick('card');
		press(custom(root));
		type(box(root), '0');
		const sent = quoting();

		await pressHeld(submit(root));
		expect(sent).toEqual([]);
		expect(said(root)).toBe('Enter at least $0.01. Total today is $26.06.');

		press(feeToggle(root));
		expect(said(root)).toBe('Total today is $25.00.');

		leave(box(root));
		expect(said(root)).toBe('Total today is $25.00.');
		expect(shownText(root, '#contribution-problem')).toBe('Enter at least $0.01.');
	});

	/**
	 * a pointer pressed on `node` with the caret in `from`, in a browser's order: the pointer goes down
	 * and the box loses the caret before the click arrives, a task later. happy-dom's `click()` alone
	 * never blurs.
	 */
	function pointerDownFrom(from: HTMLElement, node: HTMLElement): void {
		act(() => {
			node.dispatchEvent(new Event('pointerdown', { bubbles: true }));
			from.blur();
		});
	}

	// the press on the chip settles the box, so a refusal for a box about to close would be drawn and
	// said for the length of the press, and then contradicted by the pick.
	it.each([
		['empty', 'a rate', null, 1, 'Contribution of $2.50 added. Total today is $28.64.'],
		['at 0', 'a rate', '0', 1, 'Contribution of $2.50 added. Total today is $28.64.'],
		['empty', 'the pencil', null, 4, 'Contribution removed. Total today is $26.06.'],
		['at 0', 'the pencil', '0', 4, 'Contribution removed. Total today is $26.06.']
	] as const)(
		'refuses nothing on leaving the box %s for %s pressed with a pointer',
		async (_, _chip, typed, at, words) => {
			const { root } = await atReview();
			pointAt(custom(root));
			if (typed !== null) type(box(root), typed);

			pointerDownFrom(box(root), chip(root, at));

			expect(box(root).getAttribute('aria-invalid')).toBeNull();
			expect(one(root, '#contribution-problem').hidden).toBe(true);
			expect(said(root)).toBe('');

			press(chip(root, at));

			expect(entry(root).hidden).toBe(true);
			expect(said(root)).toBe(words);
		}
	);

	// a touch on a chip that turns into a scroll is cancelled: no click lands and the box keeps the caret.
	it('refuses the box at 0 on leaving it after a cancelled touch on a chip', async () => {
		const { root } = await atReview();
		pointAt(custom(root));
		type(box(root), '0');

		act(() => {
			chip(root, 1).dispatchEvent(new Event('pointerdown', { bubbles: true }));
			chip(root, 1).dispatchEvent(new Event('pointercancel', { bubbles: true }));
		});
		leave(box(root));

		expect(box(root).getAttribute('aria-invalid')).toBe('true');
		expect(said(root)).toBe('Enter at least $0.01. Total today is $26.06.');
	});

	it('says the refusal once for a pointer press on Donate over the box at 0', async () => {
		const { root, payment } = await atReview();
		payment.pick('card');
		pointAt(custom(root));
		type(box(root), '0');
		const sent = quoting();

		pointerDownFrom(box(root), submit(root));
		expect(said(root)).toBe('Enter at least $0.01. Total today is $26.06.');
		// a repeat is a clear and a write a task apart (`DonateAnnouncer`), so every text the region
		// holds from here is recorded.
		const region = one(root, '[role="status"]');
		const held: string[] = [];
		const watch = new MutationObserver(() => held.push(region.textContent ?? ''));
		watch.observe(region, { childList: true, characterData: true, subtree: true });
		await act(async () => {
			submit(root).click();
			for (let at = 0; at < 20; at += 1) await Promise.resolve();
		});
		await settled();
		watch.disconnect();

		expect(sent).toEqual([]);
		expect(document.activeElement).toBe(box(root));
		expect(held).toEqual([]);
		expect(said(root)).toBe('Enter at least $0.01. Total today is $26.06.');
	});

	it('says no total over the wait for an amount pressed with Enter while the challenge asks', async () => {
		const { root } = await atReviewUnsolved();
		pointAt(custom(root));
		type(box(root), '5');
		act(() => {
			widget.asks();
		});
		const before = said(root);

		// Enter in a box is the form's implicit submission: a click on Donate, the caret still in the box.
		await act(async () => {
			submit(root).click();
			for (let at = 0; at < 20; at += 1) await Promise.resolve();
		});

		expect(document.activeElement).not.toBe(box(root));
		expect(said(root)).not.toContain('Total today');
		expect(said(root)).toBe(before);
	});

	it.each([
		['no sponsor', { ...CONFIG, contribution: { options: [0.1], startsAt: 0.1 } }],
		['no contribution', { ...CONFIG, sponsor: SPONSOR }]
	] as const)('draws no row on a form with %s', async (_, config) => {
		const { root } = await atReview(config);

		expect(every(root, '.row.contribution')).toHaveLength(0);
		expect(total(root)).toBe('$26.06');
	});

	it('draws no row beside a repeating gift', async () => {
		const { root } = await card(SPONSORED);
		press(one(root, '.segment > label:nth-of-type(2)'));
		await walkToGive(root);

		expect(every(root, '.row.contribution')).toHaveLength(0);
		expect(total(root)).toBe('$26.06');
	});

	it('draws no row once the gift goes to a donor-advised fund', async () => {
		const { root } = await atReview({
			...SPONSORED,
			providers: WITH_FUND.providers,
			paymentMethods: WITH_FUND.paymentMethods
		});
		expect(every(root, '.row.contribution')).toHaveLength(1);
		quoting();

		openFund(root);

		expect(every(root, '.row.contribution')).toHaveLength(0);
	});

	it('keeps the sponsor row alone past the press, in the quote’s own figures', async () => {
		const { root, payment } = await atReview();
		payment.pick('card');
		press(chip(root, 1));
		// the server's total differs from the $28.64 shown, so the receipt is on the correction screen.
		const sent = quoting({
			paymentToken: 'pi_1_secret_x',
			feeMinor: 150,
			totalMinor: 2900,
			contributionMinor: 250
		});

		await pressHeld(submit(root));

		expect(sent).toMatchObject([{ contributionMinor: 250 }]);
		expect(one(screen(root), 'h2').textContent).toBe(copy.CORRECTION_HEADING);
		expect(one(root, '.row.contribution').hidden).toBe(true);
		expect(sponsorRow(root)).toEqual(['Donation for Better Giving', '$2.50']);
		expect(giftLabel(root)).toBe('Donation for Helping Hands');
		expect(shownText(root, '.row.fee > .figure')).toBe('+ $1.50');
		expect(total(root)).toBe('$29.00');
	});

	it('states no sponsor row past the press where nothing was picked', async () => {
		const { root, payment } = await atReview();
		payment.pick('card');
		const sent = quoting({ paymentToken: 'pi_1_secret_x', feeMinor: 200, totalMinor: 2700 });

		await pressHeld(submit(root));

		expect(sent).toHaveLength(1);
		expect(one(screen(root), 'h2').textContent).toBe(copy.CORRECTION_HEADING);
		expect(every(root, '.row.contribution')).toHaveLength(0);
		expect(every(root, '.row.sponsor')).toHaveLength(0);
		expect(giftLabel(root)).toBe('One-time gift');
	});

	/** the review step with a rail reported and a challenge that answers only once it is solved. */
	async function atReviewUnsolved() {
		const reached = await card(SPONSORED, {}, { mints: false });
		await walkToGive(reached.root);
		reached.payment.pick('card');
		return reached;
	}

	// the flow takes no contribution event while a press is held for the challenge, so the row the
	// donor chose stays drawn as they left it and takes no input until the press is answered.
	it('keeps the pick drawn and inert while the donor solves the challenge', async () => {
		const { root } = await atReviewUnsolved();
		press(chip(root, 1));
		act(() => {
			widget.asks();
		});
		press(submit(root));

		expect(one(root, '.row.contribution').hidden).toBe(false);
		expect(picked(root)).toEqual(['0.1']);
		expect(one(root, '.row.contribution').inert).toBe(true);

		press(chip(root, 3));
		press(chip(root, 2));

		// an applied press would end on chip 2, so only an ignored one leaves the starting pick.
		expect(picked(root)).toEqual(['0.1']);
		expect(said(root)).not.toContain('Contribution');
		expect(total(root)).toBe('$28.64');

		// the puzzle put away is not the hold ending: the press still waits on its token, so the row
		// stays inert and still takes nothing, rather than looking live and dropping presses.
		act(() => {
			widget.stopsAsking();
		});
		expect(one(root, '.row.contribution').inert).toBe(true);
		press(chip(root, 2));
		expect(picked(root)).toEqual(['0.1']);
		expect(total(root)).toBe('$28.64');
	});

	it('keeps a row with nothing picked on the card while the donor solves the challenge', async () => {
		const { root } = await atReviewUnsolved();
		act(() => {
			widget.asks();
		});
		press(submit(root));

		expect(one(root, '.row.contribution').hidden).toBe(false);
		expect(picked(root)).toEqual([]);
		expect(entry(root).hidden).toBe(true);
	});
});
