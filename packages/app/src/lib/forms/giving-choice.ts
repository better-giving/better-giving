import { FREQUENCIES, type Frequency, type PaymentMethod } from '@better-giving/form/v1';
import { takesBenefit } from './benefit';

// which payment methods donors get, in what order, and how often a gift may repeat, as staff choose
// them: for the whole site on /admin/payments, and on one donation form that has its own choice.
//
// a choice only narrows and orders. what is available is read off the processor accounts and the
// pledge rails (`$lib/server/forms/published-config.ts`), so a chosen method the deployment cannot
// take is left out of the served config and is back in its place once it can.
//
// pure and not under `$lib/server/**`: the screens refuse a choice by the rule the actions run.

/**
 * the methods staff choose between, in the order a site that has saved none offers them. `card`
 * stands for both wallets too (`railsOf`), which ride the card rail and are drawn by the device.
 */
export const CHOOSABLE_METHODS = [
	'card',
	'ach',
	'paypal',
	'venmo',
	'daf',
	'crypto',
	'stock',
	'ira_qcd'
] as const satisfies readonly PaymentMethod[];
export type ChoosableMethod = (typeof CHOOSABLE_METHODS)[number];

/** the wallets that ride the card rail, in the order a screen names them. */
export const WALLETS = ['apple_pay', 'google_pay'] as const satisfies readonly PaymentMethod[];
export type Wallet = (typeof WALLETS)[number];

/** what staff chose: the methods first shown first, and the cadences in `FREQUENCIES`' order. */
export type GivingChoice = {
	readonly paymentMethods: readonly ChoosableMethod[];
	readonly frequencies: readonly Frequency[];
};

/** the choosable method `rail` is offered under. total, so a rail added to `v1` stops compiling here. */
const CHOSEN_AS: Readonly<Record<PaymentMethod, ChoosableMethod>> = {
	card: 'card',
	apple_pay: 'card',
	google_pay: 'card',
	ach: 'ach',
	paypal: 'paypal',
	venmo: 'venmo',
	daf: 'daf',
	crypto: 'crypto',
	stock: 'stock',
	ira_qcd: 'ira_qcd'
};

/**
 * whether a donor may give on `rail` at a cadence that repeats, as the donation form draws it: it
 * lists venmo, DAF and the IRA (QCD) row only on a one-time gift (`venmoIsOffered`, `fundIsOffered`
 * and `pledgeIsOffered` in packages/form/src/checkout.machine.ts), and a coin or a stock picked on
 * the first step makes the gift one-time (`unitsOffered` in the same file).
 */
const REPEATS_A_GIFT: Readonly<Record<PaymentMethod, boolean>> = {
	card: true,
	ach: true,
	apple_pay: true,
	google_pay: true,
	paypal: true,
	venmo: false,
	daf: false,
	crypto: false,
	stock: false,
	ira_qcd: false
};

export function repeatsAGift(rail: PaymentMethod): boolean {
	return REPEATS_A_GIFT[rail];
}

/** the choosable methods among `rails`, in `CHOOSABLE_METHODS`' order. */
export function choosableAmong(rails: readonly PaymentMethod[]): ChoosableMethod[] {
	return CHOOSABLE_METHODS.filter((method) => rails.some((rail) => CHOSEN_AS[rail] === method));
}

/** `offered`, narrowed to what `choice` keeps and in its order; whole and as it stands with none. */
export function inChosenOrder(
	offered: readonly PaymentMethod[],
	choice: GivingChoice | null
): readonly PaymentMethod[] {
	if (choice === null) return offered;
	return choice.paymentMethods.flatMap((method) =>
		offered.filter((rail) => CHOSEN_AS[rail] === method)
	);
}

/**
 * what a form offers: its own choice cut to what the site still offers, or the site's where it has
 * none. null is neither having chosen, which narrows nothing. either list may come out empty.
 */
export function choiceOnForm(
	site: GivingChoice | null,
	own: GivingChoice | null
): GivingChoice | null {
	if (own === null) return site;
	if (site === null) return own;
	return {
		paymentMethods: own.paymentMethods.filter((method) => site.paymentMethods.includes(method)),
		frequencies: own.frequencies.filter((frequency) => site.frequencies.includes(frequency))
	};
}

/** what a form with its own choice picks from: what the site can take, as the site's choice leaves it. */
export function siteOffers(offer: {
	readonly methods: readonly ChoosableMethod[];
	readonly frequencies: readonly Frequency[];
	readonly choice: GivingChoice | null;
}): GivingChoice {
	const { methods, frequencies, choice } = offer;
	if (choice === null) return { paymentMethods: methods, frequencies };
	return {
		paymentMethods: choice.paymentMethods.filter((method) => methods.includes(method)),
		frequencies: frequencies.filter((frequency) => choice.frequencies.includes(frequency))
	};
}

/** whether `choice` takes a gift on `rail` at `frequency`. no choice takes every one. */
export function choiceTakes(
	choice: GivingChoice | null,
	rail: PaymentMethod,
	frequency: Frequency
): boolean {
	return (
		choice === null ||
		(choice.paymentMethods.includes(CHOSEN_AS[rail]) && choice.frequencies.includes(frequency))
	);
}

/** what is wrong with a choice, and the list the message belongs under. */
export type ChoiceProblem = 'no_method' | 'no_frequency' | 'nothing_repeats';

/**
 * why `choice` may not be saved, or null. a repeating cadence with no method that repeats is one no
 * donor could give at, so it is refused rather than left out.
 */
export function choiceProblem(choice: GivingChoice): ChoiceProblem | null {
	if (choice.paymentMethods.length === 0) return 'no_method';
	if (choice.frequencies.length === 0) return 'no_frequency';
	const repeating = choice.frequencies.some((frequency) => frequency !== 'one_time');
	return repeating && !choice.paymentMethods.some(repeatsAGift) ? 'nothing_repeats' : null;
}

/**
 * whether `choice` leaves a donor no gift to give, on a form that gives something back or not
 * (`takesBenefit` in ./benefit.ts, and one-time alone).
 */
export function leavesNoGift(choice: GivingChoice, givesBack: boolean): boolean {
	const methods = givesBack ? choice.paymentMethods.filter(takesBenefit) : choice.paymentMethods;
	if (methods.length === 0) return true;
	if (choice.frequencies.includes('one_time')) return false;
	return givesBack || choice.frequencies.length === 0 || !methods.some(repeatsAGift);
}

/** what one screen drew and what staff ticked on it, methods in the order they stood. */
export type SubmittedChoice = {
	readonly shown: GivingChoice;
	readonly ticked: GivingChoice;
};

/**
 * the choice to store: what was ticked, and every member of `prior` the screen did not draw, so a
 * method or a cadence the deployment cannot take today is not dropped by a save made without it.
 *
 * a method not drawn stays behind every method it stood behind, and behind one `prior` left out
 * where that one is ahead of it in `CHOOSABLE_METHODS`.
 */
export function withUndrawn(prior: GivingChoice, { shown, ticked }: SubmittedChoice): GivingChoice {
	const paymentMethods = [...ticked.paymentMethods];
	prior.paymentMethods.forEach((method, at) => {
		if (shown.paymentMethods.includes(method)) return;
		const ahead = prior.paymentMethods.slice(0, at);
		const behind = 1 + paymentMethods.findLastIndex((kept) => ahead.includes(kept));
		const next = paymentMethods
			.slice(behind)
			.findIndex((kept) => prior.paymentMethods.includes(kept) || !byDefaultBefore(kept, method));
		paymentMethods.splice(next === -1 ? paymentMethods.length : behind + next, 0, method);
	});
	const kept = prior.frequencies.filter((frequency) => !shown.frequencies.includes(frequency));
	return {
		paymentMethods,
		frequencies: FREQUENCIES.filter(
			(frequency) => ticked.frequencies.includes(frequency) || kept.includes(frequency)
		)
	};
}

function byDefaultBefore(method: ChoosableMethod, other: ChoosableMethod): boolean {
	return CHOOSABLE_METHODS.indexOf(method) < CHOOSABLE_METHODS.indexOf(other);
}

/** the choice a site that has saved none stands on: everything, in the default order. */
export const EVERY_WAY_TO_GIVE: GivingChoice = {
	paymentMethods: CHOOSABLE_METHODS,
	frequencies: FREQUENCIES
};

/** a method's row on a screen that chooses: whether it is ticked, in the order the rows stand. */
export type ChoiceRow = { readonly method: ChoosableMethod; readonly on: boolean };

/**
 * the rows a screen draws for `available`: what `choice` keeps first and in its order, then the rest
 * unticked. every one ticked where nothing is chosen yet.
 */
export function choiceRows(
	available: readonly ChoosableMethod[],
	choice: GivingChoice | null
): ChoiceRow[] {
	if (choice === null) return available.map((method) => ({ method, on: true }));
	const on = choice.paymentMethods.filter((method) => available.includes(method));
	return [
		...on.map((method) => ({ method, on: true })),
		...available.filter((method) => !on.includes(method)).map((method) => ({ method, on: false }))
	];
}

/**
 * whether a screen draws how often a gift may repeat: where one can, or where `choice` leaves
 * one-time out, which the box is there to put back.
 */
export function drawsFrequencies(
	available: readonly Frequency[],
	choice: GivingChoice | null
): boolean {
	if (available.some((frequency) => frequency !== 'one_time')) return true;
	return available.length > 0 && choice !== null && !choice.frequencies.includes('one_time');
}

/** whether there is anything to choose among `available`: one method given once is no choice. */
export function drawsChoice(available: GivingChoice, choice: GivingChoice | null): boolean {
	const { paymentMethods: methods, frequencies } = available;
	if (methods.length === 0) return false;
	return (
		methods.length > 1 ||
		drawsFrequencies(frequencies, choice) ||
		choiceRows(methods, choice).some((row) => !row.on)
	);
}
