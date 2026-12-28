import { FREQUENCIES, type Frequency, type PaymentMethod } from '@better-giving/form/v1';
import { takesBenefit } from './benefit';

// which payment methods donors get, in what order, and how often a gift may repeat, as staff choose
// them: for the whole site on /admin/payments, and on one donation form or campaign that has its own
// choice.
//
// a choice only narrows and orders. what is available is read off the processor accounts and the
// pledge rails (`$lib/server/forms/published-config.ts`), so a chosen method the deployment cannot
// take is left out of the served config and is back in its place once it can.
//
// pure and not under `$lib/server/**`: the screens refuse a choice by the rule the actions run.

/**
 * the methods staff choose between, in the order a site that has saved none offers them. `card`
 * stands for both wallets too (`CHOSEN_AS`), which ride the card rail and are drawn by the device.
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

/** a method, and how often a donor may give by it: none is a method turned off. */
export type WayToGive = {
	readonly method: ChoosableMethod;
	/** in `FREQUENCIES`' order. */
	readonly frequencies: readonly Frequency[];
};

/**
 * what staff chose: a way for each method, first shown first. one turned off keeps its place, so it
 * comes back where it was.
 */
export type GivingChoice = readonly WayToGive[];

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

/** how often a gift by `rail` may be made at all. */
export function frequenciesTaken(rail: PaymentMethod): readonly Frequency[] {
	return repeatsAGift(rail) ? FREQUENCIES : ['one_time'];
}

/** the choice a site that has saved none stands on: everything, in the default order. */
export const EVERY_WAY_TO_GIVE: GivingChoice = CHOOSABLE_METHODS.map((method) => ({
	method,
	frequencies: frequenciesTaken(method)
}));

/** the choosable methods among `rails`, in `CHOOSABLE_METHODS`' order. */
export function choosableAmong(rails: readonly PaymentMethod[]): ChoosableMethod[] {
	return CHOOSABLE_METHODS.filter((method) => rails.some((rail) => CHOSEN_AS[rail] === method));
}

/** whether `choice` takes a gift on `rail` at `frequency`. no choice takes every one. */
export function choiceTakes(
	choice: GivingChoice | null,
	rail: PaymentMethod,
	frequency: Frequency
): boolean {
	return (
		choice === null ||
		choice.some(
			({ method, frequencies }) => method === CHOSEN_AS[rail] && frequencies.includes(frequency)
		)
	);
}

/** `offered` in the order `choice` puts its methods, and as it stands with none. */
export function inChosenOrder(
	offered: readonly PaymentMethod[],
	choice: GivingChoice | null
): readonly PaymentMethod[] {
	if (choice === null) return offered;
	return choice.flatMap(({ method }) => offered.filter((rail) => CHOSEN_AS[rail] === method));
}

/** `choice` with only the frequencies `keeps` answers for. */
export function narrowed(
	choice: GivingChoice,
	keeps: (method: ChoosableMethod, frequency: Frequency) => boolean
): GivingChoice {
	return choice.map(({ method, frequencies }) => ({
		method,
		frequencies: frequencies.filter((frequency) => keeps(method, frequency))
	}));
}

/**
 * what a form offers: its own choice cut to what the site still offers, or the site's where it has
 * none. null is neither having chosen, which narrows nothing. it may come out with no way to give.
 */
export function choiceOnForm(
	site: GivingChoice | null,
	own: GivingChoice | null
): GivingChoice | null {
	if (own === null) return site;
	return narrowed(own, (method, frequency) => choiceTakes(site, method, frequency));
}

/** what staff choose among for the whole site: `methods`, each as often as it can be given here. */
export function waysHere({
	methods,
	frequencies
}: {
	readonly methods: readonly ChoosableMethod[];
	readonly frequencies: readonly Frequency[];
}): GivingChoice {
	return methods.map((method) => ({
		method,
		frequencies: frequenciesTaken(method).filter(
			(frequency) => frequency === 'one_time' || frequencies.includes(frequency)
		)
	}));
}

/** what a form's own choice picks from: what the site can take, as the site's choice leaves it. */
export function siteOffers(offer: {
	readonly methods: readonly ChoosableMethod[];
	readonly frequencies: readonly Frequency[];
	readonly choice: GivingChoice | null;
}): GivingChoice {
	const here = waysHere(offer);
	const kept =
		offer.choice === null
			? here
			: narrowed(offer.choice, (method, frequency) => choiceTakes(here, method, frequency));
	return kept.filter(({ frequencies }) => frequencies.length > 0);
}

/**
 * whether `choice` leaves a donor no gift to give, on a form that gives something back or not
 * (`takesBenefit` in ./benefit.ts, and one-time alone).
 */
export function leavesNoGift(choice: GivingChoice, givesBack: boolean): boolean {
	return !choice.some(({ method, frequencies }) =>
		frequencies.some((frequency) => !givesBack || takesWithBenefit(method, frequency))
	);
}

/** whether a form that gives something back takes a gift by `method` at `frequency`. */
export function takesWithBenefit(method: ChoosableMethod, frequency: Frequency): boolean {
	return frequency === 'one_time' && takesBenefit(method);
}

/** the methods of `choice` that a form giving something back takes a gift by, in `choice`'s order. */
export function methodsWithBenefit(choice: GivingChoice): ChoosableMethod[] {
	return choice
		.filter(({ method, frequencies }) =>
			frequencies.some((frequency) => takesWithBenefit(method, frequency))
		)
		.map(({ method }) => method);
}

/** what one screen drew, what staff ticked on it, and the order it held every method in. */
export type SubmittedChoice = {
	readonly shown: GivingChoice;
	readonly ticked: GivingChoice;
	/** every method, the ones not drawn where they stand between the others. */
	readonly order: readonly ChoosableMethod[];
};

/**
 * the choice to store: what was ticked, and every box of `prior` the screen did not draw, so a way
 * to give the deployment cannot take today is neither dropped nor moved by a save made without it.
 * a method staff took their last tick off is off whole, so nothing they could not see brings it back.
 */
export function withUndrawn(
	prior: GivingChoice,
	{ shown, ticked, order }: SubmittedChoice
): GivingChoice {
	return order.map((method) => {
		const drawn = (frequency: Frequency) => choiceTakes(shown, method, frequency);
		const held = FREQUENCIES.filter((frequency) => choiceTakes(prior, method, frequency));
		const now = FREQUENCIES.filter(
			(frequency) => drawn(frequency) && choiceTakes(ticked, method, frequency)
		);
		const turnedOff = now.length === 0 && held.some(drawn);
		return {
			method,
			frequencies: FREQUENCIES.filter(
				(frequency) =>
					now.includes(frequency) || (!turnedOff && !drawn(frequency) && held.includes(frequency))
			)
		};
	});
}

/**
 * whether there is anything to choose among `available`: one method given one way is no choice,
 * unless `choice` left it out, which its box is there to put back.
 */
export function drawsChoice(available: GivingChoice, choice: GivingChoice | null): boolean {
	const boxes = available.flatMap(({ method, frequencies }) =>
		frequencies.map((frequency) => choiceTakes(choice, method, frequency))
	);
	return boxes.length > 1 || boxes.includes(false);
}
