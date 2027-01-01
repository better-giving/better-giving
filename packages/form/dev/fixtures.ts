import type { CheckoutEvent } from '../src/checkout.machine';
import type { FormRuntime } from '../src/element';
import { EmbedFailure } from '../src/embed/api';
import { createPaymentSurface } from '../src/embed/surface';
import { estimateFee, feeRuleIn } from '../src/fee';
import type { CheckoutPorts } from '../src/ports';
import {
	FREQUENCIES,
	PAYMENT_METHODS,
	type Deposit,
	type DepositLine,
	type FeeCoverage,
	type FeeRule,
	type FormConfig,
	type FormCurrency,
	type PayableCoin,
	type PaymentMethod,
	type Program,
	type Provider,
	type Quote,
	type QuoteRequest,
	type StockPledgeRequest
} from '../src/v1';

// the configurations ./main.ts can put the element on, and the runtime that serves them.
//
// nothing here reaches the network, and that is the whole premise of the page rather than a
// convenience: `loadConfig` answers from this file, `checkout` never lets Stripe.js be asked for —
// a stub on every fixture but `crypto` and `pledges`, and on those the real surface with the Stripe
// half's loader answering nothing — and `devRuntime.challenge` below hands back a stubbed
// `tk_dev_*` value without calling `../src/embed/challenge.ts`. a contributor needs no deployment, no database
// and no vendor account.
//
// each fixture is a served body rather than a `FormConfig`: ../src/config.ts is what turns one into
// the other, and going through it is what makes a fixture a state the element can actually be in.
// so a missing key here is a missing key on the wire — `minimal` omits `suggestedAmountsMinor` and
// `feeRules` outright rather than passing empty ones.
//
// the ids are distinct per fixture, which is what makes the picker work at all: `#bootIfNeeded` in
// ../src/element.ts drops a boot for the form already live, so switching fixtures is a boot only
// because the id moved with it.

/**
 * a served body, before ../src/config.ts makes it true.
 *
 * loose exactly where the wire is loose. the two optional keys are the ones `minimal` leaves out,
 * and `feeRules` is partial because a response is not obliged to price every rail it offers.
 */
type ServedConfig = {
	readonly formId: string;
	readonly providers: readonly Provider[];
	readonly currency: string;
	readonly suggestedAmountsMinor?: readonly number[];
	readonly minAmountMinor: number;
	readonly maxAmountMinor: number;
	readonly frequencies: readonly string[];
	readonly paymentMethods: readonly string[];
	readonly feeCoverage: FeeCoverage;
	readonly feeRules?: Partial<Record<PaymentMethod, FeeRule>>;
	readonly locale: string;
	readonly orgLegalName: string;
	readonly ein: string;
	readonly deductibilityStatement: string;
	readonly program?: Program;
	readonly coins?: readonly PayableCoin[];
	readonly amountLabels?: Readonly<Record<number, string>>;
	readonly goal?: { readonly goalMinor: number; readonly raisedMinor: number };
	readonly landingUrl?: string;
	readonly brandColour?: string;
	/** currencies served after `currency`, each at `feeRules` where it states no price of its own. */
	readonly also?: readonly (Omit<FormCurrency, 'feeRules'> & {
		readonly feeRules?: Partial<Record<PaymentMethod, FeeRule>>;
	})[];
	readonly openingCurrency?: string;
	readonly askDonorAddress?: boolean;
};

/**
 * a fixture as the deployment serves it: `currency`, its presets and `feeRules` as the first entry of
 * `currencies` (`currencies` in ../src/config.ts), then `also`. an answer that is no fixture, as the
 * `unavailable` one is, passes through.
 */
function served(value: unknown): unknown {
	if (typeof value !== 'object' || value === null || !('currency' in value)) return value;
	const { currency, suggestedAmountsMinor, feeRules, also, ...rest } = value as ServedConfig;
	const rules = feeRules ?? {};
	return {
		...rest,
		currencies: [
			{ code: currency, suggestedAmountsMinor: suggestedAmountsMinor ?? [], feeRules: rules },
			...(also ?? []).map((entry) => ({ feeRules: rules, ...entry }))
		]
	};
}

/**
 * the provider set every fixture carries.
 *
 * the key is a shape and not a credential: `checkout` below builds a payment surface for `crypto`
 * and `pledges` alone, and hands its Stripe half a loader that answers nothing, so no SDK reads
 * this and nothing is initialised with it. one processor, which is what a deployment holding one
 * serves.
 */
const PROVIDERS: readonly Provider[] = [{ name: 'stripe', publishableKey: 'pk_live_x' }];

/** the processors' published list prices, which is what a deployment's own rules look like. */
const RULES: Record<PaymentMethod, FeeRule> = {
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
};

const IDENTITY = {
	locale: 'en-US',
	orgLegalName: 'Acme Relief Fund',
	ein: '12-3456789',
	deductibilityStatement: 'No goods or services were provided in exchange for this gift.'
} as const;

/** the fixture ../src/element.browser.spec.ts drives the element from, reproduced. */
const DEFAULT: ServedConfig = {
	formId: 'frm_a8x2k9',
	providers: PROVIDERS,
	currency: 'usd',
	suggestedAmountsMinor: [2500, 10_000],
	minAmountMinor: 500,
	maxAmountMinor: 5_000_000,
	frequencies: ['one_time', 'monthly'],
	paymentMethods: ['card'],
	feeCoverage: 'optional',
	feeRules: RULES,
	...IDENTITY
};

/** the shortest card this element draws: one frequency, one rail, no tiles and no fee row. */
const MINIMAL: ServedConfig = {
	formId: 'frm_minimal',
	providers: PROVIDERS,
	currency: 'usd',
	minAmountMinor: 500,
	maxAmountMinor: 5_000_000,
	frequencies: ['one_time'],
	paymentMethods: ['card'],
	feeCoverage: 'optional',
	...IDENTITY
};

/**
 * the widest card, off the two vocabularies rather than off a list written out here.
 *
 * `FREQUENCIES` and `PAYMENT_METHODS` in ../src/v1.ts are the closed sets ../src/config.ts filters a
 * response against, so a member added to either is a member this fixture offers the same day.
 */
const MANY: ServedConfig = {
	formId: 'frm_many',
	providers: PROVIDERS,
	currency: 'usd',
	suggestedAmountsMinor: [2500, 10_000, 25_000, 100_000],
	minAmountMinor: 500,
	maxAmountMinor: 5_000_000,
	frequencies: FREQUENCIES,
	paymentMethods: PAYMENT_METHODS,
	feeCoverage: 'optional',
	feeRules: RULES,
	...IDENTITY
};

/** what a charity sets for one appeal, over every rail so each one's way to `landingUrl` can be walked. */
const APPEAL: ServedConfig = {
	...MANY,
	formId: 'frm_appeal',
	amountLabels: {
		2500: 'A week of lunches',
		10000: 'Fresh groceries for a family of four now',
		25000: 'Stocks a shelf'
	},
	goal: { goalMinor: 500_000, raisedMinor: 125_000 },
	landingUrl: 'https://example.org/thank-you',
	brandColour: '#0f766e'
};

/**
 * one cadence beside a full row of presets, which is the card that draws no frequency control.
 *
 * `minimal` is one cadence too and does not exercise this: with no presets and no fee rules it is
 * short everywhere, so what a missing control does to the step above a real amount grid is not
 * visible on it.
 */
const SETTLED: ServedConfig = {
	...DEFAULT,
	formId: 'frm_settled',
	frequencies: ['monthly'],
	suggestedAmountsMinor: [2500, 10_000, 25_000, 100_000]
};

/**
 * the ladder the counting fixtures below take their presets from the head of.
 *
 * every entry sits inside `DEFAULT`'s own bounds, so `parseConfig` in ../src/config.ts drops none of
 * them and the count a fixture is named for is the count the card draws.
 */
const LADDER = [
	1000, 2500, 5000, 7500, 10_000, 15_000, 25_000, 50_000, 75_000, 100_000, 250_000, 500_000
] as const;

/**
 * a card offering exactly `count` presets, which is the one thing this page cannot otherwise be put
 * into: how the tiles wrap is settled by the count alone, and the fixtures above serve 0, 2 and 4.
 *
 * the counts worth looking at are the ones whose last row holds the Other tile alone — 3, 6, 9 and 12, three
 * across on a card of any width.
 */
function counting(count: number): ServedConfig {
	return {
		...DEFAULT,
		formId: `frm_presets_${count}`,
		suggestedAmountsMinor: LADDER.slice(0, count)
	};
}

/** one suggestion: no tiles, and the box opens holding it. */
const PRESETS_1 = counting(1);
const PRESETS_5 = counting(5);
const PRESETS_7 = counting(7);
/** twelve is the most an operator can save (`MAX_SUGGESTED_AMOUNTS` in packages/app/src/lib/forms/amounts.ts). */
const PRESETS_12 = counting(12);

/**
 * a form pinned to one cause, which is the half of the program shape that draws no control.
 *
 * `choice` below cannot stand in for it: the picker is what that one is for, and this one is about
 * a card that carries a cause with nothing on the amount step to say so — the receipt's line is the
 * whole of where it appears, and a card that drew a select here would be offering a decision the
 * form has already made.
 */
const PINNED: ServedConfig = {
	...DEFAULT,
	formId: 'frm_pinned',
	program: { mode: 'pinned', name: 'Clean water' }
};

/**
 * a form offering causes, which is the one fixture that draws the picker at all.
 *
 * three rather than two, so what opens is a list rather than a pair — and the card adds its own
 * resting entry above them, so what a donor sees is four. `pinned` above cannot stand in for it for
 * the reason written there.
 */
const CHOICE: ServedConfig = {
	...DEFAULT,
	formId: 'frm_choice',
	program: {
		mode: 'choice',
		options: [
			{ id: 'prg_water', name: 'Clean water' },
			{ id: 'prg_school', name: 'Schools' },
			{ id: 'prg_relief', name: 'Emergency relief' }
		]
	}
};

/**
 * the coins `crypto` serves, one per screen worth looking at.
 *
 * xrp carries a memo and usdt on tron does not, which are the two address screens. ada's address is
 * the long one. `fail` is no coin at all: its quote refuses as `below_minimum`, which is the step the
 * refusal lands back on. every address is plainly not one, and nothing here would pay anybody.
 */
const COINS: readonly PayableCoin[] = [
	{ coin: 'xrp', ticker: 'xrp', name: 'Ripple', network: 'xrp', memoRequired: true },
	{
		coin: 'usdttrc20',
		ticker: 'usdt',
		name: 'Tether USD (Tron)',
		network: 'trx',
		memoRequired: false
	},
	{ coin: 'btc', ticker: 'btc', name: 'Bitcoin', network: 'btc', memoRequired: false },
	{ coin: 'ada', ticker: 'ada', name: 'Cardano', network: 'ada', memoRequired: false },
	{ coin: 'fail', ticker: 'fail', name: 'Refused on purpose', network: 'dev', memoRequired: false }
];

/**
 * a coin's made-up address, the name its network goes by on a quote, and its made-up price in minor
 * units per whole coin, keyed by `coin`.
 */
const WALLETS: Readonly<
	Record<
		string,
		{ readonly address: string; readonly network: string; readonly priceMinor: number }
	>
> = {
	xrp: { address: 'rDEVxFAKExADDRESSxNOTxREALxXRP0000', network: 'Ripple', priceMinor: 52 },
	usdttrc20: { address: 'TDEVxFAKExADDRESSxNOTxREALxTRON000', network: 'Tron', priceMinor: 100 },
	btc: {
		address: 'bc1qdevxfakexaddressxnotxrealxbitcoin0000000',
		network: 'Bitcoin',
		priceMinor: 6_100_000
	},
	ada: {
		address:
			'addr1_dev_fake_address_not_real_cardano_0000000000000000000000000000000000000000000000000000000000000000',
		network: 'Cardano',
		priceMinor: 35
	}
};

/** the floor `fail`'s refusal names, as `ApiError.minAmountMinor` in ../src/v1.ts. */
const FAIL_MINIMUM_MINOR = 5000;

/** the memo a memo coin's quote carries. */
const MEMO = '104729';

/**
 * the address as the module matrix a quote carries, written out rather than encoded.
 *
 * a square with a finder in three corners and noise between, so the screen draws what a QR code
 * looks like. it does not scan and is not meant to.
 */
const QR_ROWS = [
	'1111111010110111101111111',
	'1000001000011101101000001',
	'1011101011001111001011101',
	'1011101000110110101011101',
	'1011101010000011101011101',
	'1000001011110010101000001',
	'1111111010101010101111111',
	'0000000000011011100000000',
	'0111011111111011111000011',
	'0011000111100000010000000',
	'0101001001010101001110111',
	'1000100010011111100000000',
	'0111001100001110010111001',
	'1100110010010000000000011',
	'0000101001001011100100011',
	'1101110000010111011110001',
	'0111011000111111011101110',
	'0000000010000010110011100',
	'1111111001111000001001110',
	'1000001011011010000100000',
	'1011101001011000001110110',
	'1011101011110011110001011',
	'1011101011110001101100011',
	'1000001000001011111001000',
	'1111111001111111111111101'
] as const;

/**
 * card, with coins on the first step, on both cadences, so picking a coin shows Monthly refused
 * under the one-time note.
 */
const CRYPTO: ServedConfig = {
	...DEFAULT,
	formId: 'frm_crypto',
	paymentMethods: ['card', 'crypto'],
	coins: COINS
};

/**
 * card beside both pledge rails. IRA (QCD) is a row on the review step; a stock is picked in the
 * first step's What you give panel and saved by the review step's Continue.
 * the dev page's Pledge stock (./main.ts) saves 50 AAPL from the details step whatever the first
 * step picked, as the one sender of `PLEDGE_STOCK` (`steer` in ../src/element.ts).
 */
const PLEDGES: ServedConfig = {
	...DEFAULT,
	formId: 'frm_pledges',
	suggestedAmountsMinor: [10_000],
	paymentMethods: ['card', 'ira_qcd', 'stock'],
	orgLegalName: 'Cedar Fork Community Pantry Inc.',
	ein: '47-3829105'
};

/**
 * the first step with every way to give: US dollars and euros, every rail, coins and stock, and a
 * cause to pick.
 */
const DIRECTION: ServedConfig = {
	...DEFAULT,
	formId: 'frm_direction',
	suggestedAmountsMinor: [2500, 5000, 10_000, 25_000, 50_000],
	also: [{ code: 'EUR', suggestedAmountsMinor: [2500, 5000, 10_000, 25_000, 50_000] }],
	paymentMethods: PAYMENT_METHODS,
	coins: COINS,
	program: {
		mode: 'choice',
		options: [
			{ id: 'prg_pantry', name: 'Weekend food boxes' },
			{ id: 'prg_garden', name: 'Community garden' }
		]
	},
	orgLegalName: 'Cedar Fork Community Pantry Inc.',
	ein: '47-3829105'
};

/** one currency at `rate` to the dollar, as a deployment holding rates serves it. */
function atRate(
	code: string,
	rate: number,
	decimals: number,
	paypal: boolean
): NonNullable<ServedConfig['also']>[number] {
	const unit = 10 ** decimals;
	const step = (dollars: number) => 10 ** (Math.floor(Math.log10(dollars * rate)) - 1);
	/** `dollars` in minor units at two figures, a suggestion rounded up and the largest gift down. */
	const at = (dollars: number, round: (value: number) => number) =>
		Math.round(round((dollars * rate) / step(dollars)) * step(dollars) * unit);
	const priced = (rule: FeeRule): FeeRule => ({
		...rule,
		fixedMinor: (rule.fixedMinor / 100) * rate * unit
	});
	return {
		code,
		decimals,
		suggestedAmountsMinor: [25, 50, 100, 250, 500].map((dollars) => at(dollars, Math.ceil)),
		feeRules: {
			card: priced(RULES.card),
			apple_pay: priced(RULES.apple_pay),
			google_pay: priced(RULES.google_pay),
			paypal: priced(RULES.paypal)
		},
		minAmountMinor: at(5, Math.ceil),
		maxAmountMinor: at(50_000, Math.floor),
		maxContributionMinor: at(5000, Math.floor),
		methods: {
			card: {},
			apple_pay: {},
			google_pay: {},
			...(paypal
				? {
						paypal: { maxTotalMinor: at(10_000, Math.floor), maxRecurringTotalMinor: 99_999 * unit }
					}
				: {})
		}
	};
}

/** a form taking many currencies and opening on the yen, each rate a round one near its own. */
const CURRENCIES: ServedConfig = {
	...DEFAULT,
	formId: 'frm_currencies',
	suggestedAmountsMinor: [2500, 5000, 10_000, 25_000, 50_000],
	frequencies: FREQUENCIES,
	paymentMethods: ['card', 'apple_pay', 'google_pay', 'paypal', 'ach', 'venmo'],
	feeRules: RULES,
	openingCurrency: 'JPY',
	also: [
		atRate('AUD', 1.5, 2, true),
		atRate('BRL', 5.4, 2, true),
		atRate('CAD', 1.4, 2, true),
		atRate('CHF', 0.8, 2, true),
		atRate('EUR', 0.94, 2, true),
		atRate('GBP', 0.79, 2, true),
		atRate('IDR', 16_600, 2, false),
		atRate('INR', 90, 2, false),
		atRate('JPY', 162, 0, true),
		atRate('KRW', 1450, 0, false),
		atRate('KWD', 0.31, 2, false),
		atRate('MXN', 18, 2, true),
		atRate('PHP', 58, 2, true),
		atRate('VND', 26_000, 0, false)
	]
};

/** a form that asks for the donor's postal address on the details step. */
const DONOR_ADDRESS: ServedConfig = {
	...MANY,
	formId: 'frm_donor_address',
	askDonorAddress: true
};

/** the body the `slow` fixture answers with once it has finished being slow. */
const SLOW: ServedConfig = { ...DEFAULT, formId: 'frm_slow' };

/** how long `slow` waits. well inside `CONFIG_DEADLINE_MS` in ../src/element.ts, which is 30s. */
const SLOW_MS = 2000;

/** an error shaped the way `describe` in ../src/element.ts reads one: a sentence, and a fix under it. */
function unloadable(message: string, fix: string): Error {
	return Object.assign(new Error(message), { fix });
}

function after<T>(ms: number, value: T): Promise<T> {
	return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}

export const FIXTURE_NAMES = [
	'default',
	'minimal',
	'settled',
	'many',
	'donor-address',
	'appeal',
	'pinned',
	'choice',
	'crypto',
	'pledges',
	'direction',
	'currencies',
	'one',
	'five',
	'seven',
	'twelve',
	'unavailable',
	'slow'
] as const;
export type FixtureName = (typeof FIXTURE_NAMES)[number];

export type Fixture = {
	/** what the picker puts on the `form` attribute. */
	readonly formId: string;
	/** the line under the picker, saying which state of the element this is. */
	readonly note: string;
	/** what `loadConfig` does for this id. */
	readonly load: () => Promise<unknown>;
};

export const FIXTURES: Readonly<Record<FixtureName, Fixture>> = {
	default: {
		formId: DEFAULT.formId,
		note: 'Two frequencies, card only, two suggested amounts.',
		load: async () => DEFAULT
	},
	minimal: {
		formId: MINIMAL.formId,
		note: 'One frequency, one rail, no suggested amounts and no fee rules.',
		load: async () => MINIMAL
	},
	settled: {
		formId: SETTLED.formId,
		note: 'One frequency beside four suggested amounts, so the card draws no frequency control.',
		load: async () => SETTLED
	},
	many: {
		formId: MANY.formId,
		note: 'Every frequency and rail the config parser accepts, and four suggested amounts.',
		load: async () => MANY
	},
	'donor-address': {
		formId: DONOR_ADDRESS.formId,
		note: 'Every frequency and rail, with the donor postal address fields shown on the details step.',
		load: async () => DONOR_ADDRESS
	},
	appeal: {
		formId: APPEAL.formId,
		note: 'Every rail, a label on each suggested amount but one, a goal, a colour, and a page of the site’s own after the gift.',
		load: async () => APPEAL
	},
	pinned: {
		formId: PINNED.formId,
		note: 'One cause the form is pinned to: no picker on the card, and the receipt names it.',
		load: async () => PINNED
	},
	choice: {
		formId: CHOICE.formId,
		note: 'Three causes the donor picks between, a select under the amount, and the receipt names the pick.',
		load: async () => CHOICE
	},
	crypto: {
		formId: CRYPTO.formId,
		note: 'Card and crypto, five coins. ?deposit= picks the ending: received (default), expired or late. The coin named fail is refused as under its minimum.',
		load: async () => CRYPTO
	},
	pledges: {
		formId: PLEDGES.formId,
		note: 'Card, IRA (QCD) and stock. Open IRA (QCD) on the review step; on the details step, Pledge stock below saves 50 shares of AAPL. ?told=refused fails the first “I’ve …” press, for the error notice, and ?told=lost has it saved again.',
		load: async () => PLEDGES
	},
	direction: {
		formId: DIRECTION.formId,
		note: 'USD and EUR, every way to give with Apple Pay and Google Pay reported, coins and stock.',
		load: async () => DIRECTION
	},
	currencies: {
		formId: CURRENCIES.formId,
		note: 'Fifteen currencies, opening on the yen, each with bounds and limits of its own. PayPal takes ¥99,999 a month and neither rupiah nor dong.',
		load: async () => CURRENCIES
	},
	one: {
		formId: PRESETS_1.formId,
		note: 'One suggested amount: no tiles, the box opens holding it.',
		load: async () => PRESETS_1
	},
	five: {
		formId: PRESETS_5.formId,
		note: 'Five suggested amounts, so the Other tile ends the second row of three.',
		load: async () => PRESETS_5
	},
	seven: {
		formId: PRESETS_7.formId,
		note: 'Seven suggested amounts, so the last row holds one amount and the Other tile.',
		load: async () => PRESETS_7
	},
	twelve: {
		formId: PRESETS_12.formId,
		note: 'Twelve suggested amounts, the most an operator can save, and the Other tile alone on the last row.',
		load: async () => PRESETS_12
	},
	unavailable: {
		formId: 'frm_unavailable',
		note: 'The read fails, so the card that says a form could not be loaded draws instead.',
		load: async () => {
			throw unloadable(
				'This donation form could not be loaded.',
				'Nothing is wrong with this deployment: the unavailable fixture in packages/form/dev/fixtures.ts rejects on purpose, so that this card can be looked at.'
			);
		}
	},
	slow: {
		formId: SLOW.formId,
		note: `The read answers after ${SLOW_MS / 1000} seconds, so the loading skeleton stays on screen. Re-boot runs it again.`,
		load: () => after(SLOW_MS, SLOW)
	}
};

/**
 * how a `crypto` gift's address ends, which `?deposit=` on the page picks (./main.ts).
 *
 * `received` and `expired` are the server's two readings, each after `READINGS_BEFORE_ENDING` of
 * `waiting`. `late` is a send-by already past on this device, so the address closes at once and the
 * reading goes on with nothing ever arriving — the screen that says so stays up.
 */
export const DEPOSIT_ENDINGS = ['received', 'expired', 'late'] as const;
export type DepositEnding = (typeof DEPOSIT_ENDINGS)[number];

/**
 * how the thank-you's employer ask answers, which `?employer=` on the page picks (./main.ts).
 *
 * `saved` and `refused` are the write's two answers, each after `EMPLOYER_WRITE_MS` so the busy send
 * can be seen; `absent` is a deployment without the gift page and its mail, so the quote names no
 * gift page and the thank-you asks nothing.
 */
export const EMPLOYER_ANSWERS = ['saved', 'refused', 'absent'] as const;
export type EmployerAnswer = (typeof EMPLOYER_ANSWERS)[number];

const EMPLOYER_WRITE_MS = 600;

/**
 * how a pledge's told press answers, which `?told=` on the page picks (./main.ts): `told` answers it,
 * `refused` fails the first press and answers the next, so the error notice and the thank-you after
 * it are both on the page, and `lost` finds no pledge on the first press, so the next saves it again
 * under a new reference. each after `EMPLOYER_WRITE_MS`, so the busy press can be seen.
 */
export const TOLD_ANSWERS = ['told', 'refused', 'lost'] as const;
export type ToldAnswer = (typeof TOLD_ANSWERS)[number];

/** the flow's `send`, held from the last checkout that handed it over (`steer` below). */
let steering: ((event: CheckoutEvent) => void) | null = null;

/** the dev page's Pledge stock: 50 shares of AAPL, saved from the details step the flow is on. */
export function pledgeStock(): void {
	steering?.({ type: 'PLEDGE_STOCK', ticker: 'AAPL', shares: '50' });
}

/** the pledge a save answers with, under the id the save sent and a reference ending in `suffix`. */
function savedPledge(request: QuoteRequest | StockPledgeRequest, suffix: string): Quote {
	const id = request.pledgeId ?? 'dev-pledge';
	if (request.method === 'stock' && 'ticker' in request) {
		return {
			paymentToken: id,
			feeMinor: 0,
			totalMinor: 0,
			pledge: {
				id,
				method: 'stock',
				reference: `CFCP-${request.ticker}-${suffix}`,
				receiptTo: request.email,
				ticker: request.ticker,
				shares: request.shares,
				deliverTo: 'Harbor Street Securities',
				dtcNumber: '0164',
				accountNumber: 'Z12-345678',
				accountName: 'Cedar Fork Community Pantry Inc.'
			}
		};
	}
	const amountMinor = 'amountMinor' in request ? request.amountMinor : 0;
	return {
		paymentToken: id,
		feeMinor: 0,
		totalMinor: amountMinor,
		pledge: {
			id,
			method: 'ira_qcd',
			reference: `CFCP-IRA-${suffix}`,
			receiptTo: request.email,
			amountMinor,
			custodian: request.custodian ?? '',
			payeeName: 'Cedar Fork Community Pantry Inc.',
			ein: '47-3829105',
			mailingAddress: '412 Alder Lane, Suite 3\nCedar Fork, OR 97330'
		}
	};
}

/** the gift page a dev quote names. it is on no server: the link is there to be looked at. */
const DEV_GIFT_URL = 'https://giving.example.org/gift/dev-7Qk3-mVx9Lr2NpA4';

/** readings of `waiting` before the ending, each `DEPOSIT_POLL_MS` in ../src/checkout.machine.ts apart. */
const READINGS_BEFORE_ENDING = 3;

/** how long an address stays open on the `received` and `expired` endings. */
const ADDRESS_OPEN_MS = 30 * 60 * 1000;

/**
 * a whole-coin figure as `Deposit.coinAmount`'s decimal text, cut where the server cuts it.
 *
 * the deployment asks for the figure carrying only the decimals worth about a cent (`askedAmount` in
 * packages/app/src/lib/server/payments/nowpayments.ts), so the dev page is drawn from figures of that
 * length rather than from eight decimals nobody is ever shown. what has to arrive is rounded up and
 * the gift inside it down, which is what leaves the fee the difference between the two.
 */
function coinAmount(totalMinor: number, priceMinor: number, round: 'up' | 'down'): string {
	const places = Math.max(0, Math.floor(Math.log10(priceMinor)));
	const scale = 10 ** places;
	const exact = (totalMinor / priceMinor) * scale;
	const text = ((round === 'up' ? Math.ceil(exact) : Math.floor(exact)) / scale).toFixed(places);
	// no zero ends the decimals, or the form refuses the quote (`depositIsUsable` in ../src/fee.ts).
	return places === 0 ? text : text.replace(/\.?0+$/, '');
}

/** the gift and the covered fee as `Deposit.lines`, the fee being the total less the gift. */
function coinLines(
	totalMinor: number,
	feeMinor: number,
	priceMinor: number
): readonly DepositLine[] {
	const total = coinAmount(totalMinor, priceMinor, 'up');
	const gift = coinAmount(totalMinor - feeMinor, priceMinor, 'down');
	const places = Math.max(...[total, gift].map((figure) => figure.split('.')[1]?.length ?? 0));
	return [
		{
			label: 'Amount',
			coinAmount: Number(gift).toFixed(places),
			amountMinor: totalMinor - feeMinor
		},
		{
			label: 'Processing fee',
			coinAmount: (Number(total) - Number(gift)).toFixed(places),
			amountMinor: feeMinor
		}
	];
}

/**
 * the address a `crypto` quote hands over, or the refusal `fail` answers with.
 *
 * the refusal is an `EmbedFailure` carrying the code and floor, which is exactly what the real quote
 * port (`createQuote` in ../src/embed/api.ts) rejects with, so the machine routes it the same way.
 */
function deposit(
	coin: string,
	totalMinor: number,
	feeMinor: number,
	ending: DepositEnding
): Deposit {
	const wallet = WALLETS[coin];
	const served = COINS.find((one) => one.coin === coin);
	if (wallet === undefined || served === undefined) {
		throw new EmbedFailure(
			`A gift of this size is under what NOWPayments accepts in ${coin.toUpperCase()}. No address was created.`,
			'Nothing is wrong with this deployment: the coin named fail in packages/form/dev/fixtures.ts is refused on purpose.',
			'below_minimum',
			undefined,
			FAIL_MINIMUM_MINOR
		);
	}
	const until = Date.now() + (ending === 'late' ? -60 * 60 * 1000 : ADDRESS_OPEN_MS);
	return {
		address: wallet.address,
		memo: served.memoRequired ? MEMO : null,
		coin,
		network: wallet.network,
		coinAmount: coinAmount(totalMinor, wallet.priceMinor, 'up'),
		...(feeMinor === 0 ? {} : { lines: coinLines(totalMinor, feeMinor, wallet.priceMinor) }),
		validUntil: new Date(until).toISOString(),
		qr: { rows: QR_ROWS }
	};
}

/**
 * the money path, answered from the configuration the flow is already holding.
 *
 * derived rather than fixed, because `quoteIsUsable` in ../src/fee.ts refuses a total below the
 * amount — a constant quote would be usable for one gift and rejected for every larger one, and the
 * review step would read as broken rather than as unwired. this is the same arithmetic the card
 * already shows in its fee row, so the two agree and no correction screen is reached.
 */
function ports(
	config: FormConfig,
	ending: DepositEnding,
	employer: EmployerAnswer,
	told: ToldAnswer
): CheckoutPorts {
	let minted = 0;
	let pledged = 0;
	let refusing = told !== 'told';
	const gift = employer === 'absent' ? {} : { giftUrl: DEV_GIFT_URL };
	/** readings made per donation id, so each address counts to its ending from zero. */
	const readings = new Map<string, number>();
	return {
		quote: async (request) => {
			const covered = request.coversFee
				? estimateFee(
						request.amountMinor,
						feeRuleIn(config.currencies, request.currency, request.method)
					)
				: null;
			const feeMinor = covered?.feeMinor ?? 0;
			const totalMinor = covered?.totalMinor ?? request.amountMinor;
			if (request.method !== 'crypto' || request.coin === undefined) {
				return { paymentToken: `pi_dev_${request.formId}`, feeMinor, totalMinor, ...gift };
			}
			minted += 1;
			return {
				paymentToken: `don_dev_${minted}`,
				feeMinor,
				totalMinor,
				deposit: deposit(request.coin, totalMinor, feeMinor, ending),
				...gift
			};
		},
		confirm: async () => ({ kind: 'succeeded' }),
		resume: async () => ({ kind: 'succeeded' }),
		status: async ({ paymentToken }) => {
			const read = (readings.get(paymentToken) ?? 0) + 1;
			readings.set(paymentToken, read);
			if (ending === 'late' || read <= READINGS_BEFORE_ENDING) return { state: 'waiting' };
			return { state: ending };
		},
		// without this port the flow offers no coin on the first step (`unitsOffered` in
		// ../src/checkout.machine.ts) and so refuses a card that never came up instead of holding the
		// report. `fail` is priced at a dollar a coin, so its quote's refusal is still the step it lands on.
		estimate: async ({ coin, amount }) =>
			Math.round(Number(amount) * (WALLETS[coin]?.priceMinor ?? 100)),
		now: () => Date.now(),
		employer: async () => {
			await after(EMPLOYER_WRITE_MS, undefined);
			if (employer === 'refused')
				throw new Error('the refused answer in packages/form/dev/fixtures.ts');
		},
		pledges: {
			id: () => `dev-pledge-${(pledged += 1)}`,
			save: async (request) => savedPledge(request, pledged > 1 ? '9H4X' : '7Q2D'),
			told: async () => {
				await after(EMPLOYER_WRITE_MS, undefined);
				if (!refusing) return;
				refusing = false;
				throw Object.assign(
					new Error('the refused told answer in packages/form/dev/fixtures.ts'),
					told === 'lost' ? { code: 'pledge_not_found' } : {}
				);
			}
		}
	};
}

/**
 * the three functions the element is registered with.
 *
 * `checkout` and `challenge` are stubs in the shape ../src/element.browser.spec.ts registers, and
 * they are why this page loads no third-party script: the payment surface and the anti-abuse widget
 * are the two things that would, and neither is built. nothing is painted into either mount, so the
 * payment box stays closed; the challenge mints a dev token of its own, which a press waits on.
 *
 * the one thing added to those stubs is the rail report. a payment surface tells the card which
 * rail the donor's own fields are showing, and with no fields there is nobody to say — so the
 * review step refuses every press with "Choose how you would like to pay." over a box that is not
 * on the screen, which reads as a broken card rather than as an absent vendor. the first rail the
 * deployment offers is reported once instead, through the same callback a real surface reports it
 * through.
 *
 * `crypto` and `pledges` are the exceptions, composed the way ../src/embed/runtime.ts composes them
 * so the payment box beside a first step offering a coin or stock is the shipped code, and on
 * `pledges` so are the IRA (QCD) row, what it holds and the monthly cadence taking it away.
 * the Stripe half is handed a loader that answers nothing, which that adapter reads as fields that
 * never came up, and the flow holds that report on a form whose first step offers a coin or stock
 * (`paymentUnavailable` in ../src/checkout.machine.ts) — so a gift in kind goes on. `pledges`
 * also hands the dev page its hold on the flow (`steer`), which is how Pledge stock reaches it.
 */
export function devRuntime(
	ending: DepositEnding,
	employer: EmployerAnswer,
	told: ToldAnswer
): FormRuntime {
	return {
		loadConfig: async (formId) => {
			const fixture = Object.values(FIXTURES).find((one) => one.formId === formId);
			if (fixture === undefined) {
				throw unloadable(
					'This donation form could not be loaded.',
					`No fixture in packages/form/dev/fixtures.ts serves the id ${formId}. The picker sets one that does.`
				);
			}
			return served(await fixture.load());
		},
		checkout: (config, mount, onRail, onUnavailable, _boot, fund, ira) => {
			if (
				config.formId === CRYPTO.formId ||
				config.formId === PLEDGES.formId ||
				config.formId === DIRECTION.formId
			) {
				const surface = createPaymentSurface(
					config,
					mount,
					onRail,
					onUnavailable,
					fund,
					{ stripe: { load: async () => null } },
					ira,
					false,
					true
				);
				const fake = ports(config, ending, employer, told);
				const quote: CheckoutPorts['quote'] = async (request) => {
					const answered = await fake.quote(request);
					surface.quoted(request, answered);
					return answered;
				};
				return {
					input: {
						config,
						ports: { ...fake, quote, confirm: surface.confirm, resume: surface.resume }
					},
					cadence: surface.cadence,
					offerFund: surface.offerFund,
					offerVenmo: surface.offerVenmo,
					offerIra: surface.offerIra,
					steer: (send) => {
						steering = send;
					},
					repeatingUnavailable: surface.repeatingUnavailable,
					ruledOut: surface.ruledOut,
					show: surface.show,
					wallets: (listener) =>
						listener(config.formId === DIRECTION.formId ? ['apple_pay', 'google_pay'] : []),
					searchTickers: async (query) =>
						[{ symbol: 'AAPL', name: 'Apple Inc.', priceMinor: 23_280 }].filter((match) =>
							match.symbol.startsWith(query.trim().toUpperCase())
						),
					stop: surface.stop
				};
			}
			return {
				input: { config, ports: ports(config, ending, employer, told) },
				cadence: () => {},
				offerFund: () => {},
				offerVenmo: () => {},
				repeatingUnavailable: () => {},
				stop: () => {}
			};
		},
		// a token as the widget is drawn and again on every reset, the way the ordinary widget mints
		// one: a press waits on a fresh token (`holding` in ../src/checkout.machine.ts), and with none
		// it would wait out `PORT_TIMEOUT_MS` and land on the failure screen.
		challenge: (_config, _mount, onToken) => {
			let tokens = 0;
			const mint = () => queueMicrotask(() => onToken(`tk_dev_${(tokens += 1)}`));
			mint();
			return { reset: mint, stop: () => {} };
		}
	};
}
