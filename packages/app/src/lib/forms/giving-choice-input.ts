import { FREQUENCIES, type Frequency, PAYMENT_METHOD_LABELS } from '@better-giving/form/v1';
import { z } from 'zod';
import { takesBenefit } from './benefit';
import {
	CHOOSABLE_METHODS,
	type ChoosableMethod,
	choiceOnForm,
	choiceProblem,
	type GivingChoice,
	leavesNoGift,
	repeatsAGift,
	type SubmittedChoice
} from './giving-choice';

// the boxes a choice of payment methods and cadences is submitted in, one set for the site's on
// /admin/payments and a form's own on /admin/forms/:id, and the rule both are refused by.
//
// each list is two repeated inputs: every member the screen drew, and the ones ticked. an unticked
// box submits nothing, so the ticks alone cannot tell a method staff turned off from one the
// deployment cannot take today, which the save has to leave as it was (`withUndrawn` in
// ./giving-choice.ts).
//
// pure and not under `$lib/server/**`, so the browser runs the same rule before a save.

const methods = () => z.array(z.enum(CHOOSABLE_METHODS)).prefault([]);
const cadences = () => z.array(z.enum(FREQUENCIES)).prefault([]);

export const GIVING_CHOICE_FIELDS = {
	/** in the order the rows stand, which is the order donors get. */
	payment_methods: methods(),
	payment_methods_shown: methods(),
	frequencies: cadences(),
	/** empty where the screen drew no cadences, as where nothing here can repeat a gift. */
	frequencies_shown: cadences()
} as const;

export type GivingChoiceBoxes = {
	readonly payment_methods: readonly ChoosableMethod[];
	readonly payment_methods_shown: readonly ChoosableMethod[];
	readonly frequencies: readonly Frequency[];
	readonly frequencies_shown: readonly Frequency[];
};

/** the boxes as the choice they state. a tick for a member the screen did not draw is dropped. */
export function submittedChoice(boxes: GivingChoiceBoxes): SubmittedChoice {
	const shown = {
		paymentMethods: [...new Set(boxes.payment_methods_shown)],
		frequencies: [...new Set(boxes.frequencies_shown)]
	};
	return {
		shown,
		ticked: {
			paymentMethods: [...new Set(boxes.payment_methods)].filter((method) =>
				shown.paymentMethods.includes(method)
			),
			frequencies: FREQUENCIES.filter(
				(frequency) =>
					boxes.frequencies.includes(frequency) && shown.frequencies.includes(frequency)
			)
		}
	};
}

/** how a cadence is named on every screen that chooses one. */
export const FREQUENCY_LABELS: Readonly<Record<Frequency, string>> = {
	one_time: 'One-time',
	monthly: 'Monthly',
	yearly: 'Yearly'
};

// british english, for a list that ends "PayPal or Venmo" with no comma before the last.
const oneOf = new Intl.ListFormat('en-GB', { type: 'disjunction' });
const allOf = new Intl.ListFormat('en-GB', { type: 'conjunction' });

const methodNames = (methods: readonly ChoosableMethod[]) =>
	oneOf.format(methods.map((method) => PAYMENT_METHOD_LABELS[method]));

/**
 * what a choice is refused with, and the box it goes under: what is wrong, and how to put it right
 * where that is not the same sentence. both name only what the screen drew.
 */
export type ChoiceRefusal = {
	readonly box: 'payment_methods' | 'frequencies';
	readonly message: string;
	readonly fix?: string;
};

/** a refusal as the box's own errors: what is wrong first, then how to put it right. */
export function refusalErrors({ box, message, fix }: ChoiceRefusal): Record<string, string[]> {
	return { [box]: fix === undefined ? [message] : [message, fix] };
}

/** what a repeating cadence is refused with while every method ticked gives once. */
function nothingRepeats({ shown, ticked }: SubmittedChoice): ChoiceRefusal {
	const repeating = ticked.frequencies.filter((frequency) => frequency !== 'one_time');
	const named = allOf.format(repeating.map((frequency) => FREQUENCY_LABELS[frequency]));
	const methods = shown.paymentMethods.filter(repeatsAGift);
	return {
		box: 'frequencies',
		message: `${named} ${repeating.length === 1 ? 'needs' : 'need'} a method that repeats`,
		fix:
			methods.length === 0
				? `Untick ${named}.`
				: `Tick ${methodNames(methods)}, or untick ${named}.`
	};
}

/** what a submitted choice is refused with on its own, or null. */
export function submittedProblem({ shown, ticked }: SubmittedChoice): ChoiceRefusal | null {
	const judged =
		shown.frequencies.length === 0 ? { ...ticked, frequencies: ['one_time' as const] } : ticked;
	switch (choiceProblem(judged)) {
		case null:
			return null;
		case 'no_method':
			return { box: 'payment_methods', message: 'Tick at least one payment method' };
		case 'no_frequency':
			return {
				box: 'frequencies',
				message: `Tick ${oneOf.format(shown.frequencies.map((frequency) => FREQUENCY_LABELS[frequency]))}`
			};
		case 'nothing_repeats':
			return nothingRepeats({ shown, ticked });
	}
}

/**
 * the ticks a refusal under `box` names, for the edge each one is drawn with: the cadences that need
 * a method that repeats, or what a form with a benefit is short of. none where nothing is ticked,
 * since any one of the boxes would do.
 */
export function ticksRefused(
	box: ChoiceRefusal['box'],
	{ shown, ticked }: SubmittedChoice
): readonly string[] {
	if (box === 'payment_methods') {
		return ticked.paymentMethods.length === 0 ? [] : shown.paymentMethods.filter(takesBenefit);
	}
	if (ticked.frequencies.length === 0) return [];
	return choiceProblem(ticked) === 'nothing_repeats'
		? ticked.frequencies.filter((frequency) => frequency !== 'one_time')
		: shown.frequencies.filter((frequency) => frequency === 'one_time');
}

/** `submittedProblem` as a schema's check. */
export function givingChoiceRule(ctx: z.core.ParsePayload<GivingChoiceBoxes>): void {
	const problem = submittedProblem(submittedChoice(ctx.value));
	if (problem === null) return;
	for (const message of refusalErrors(problem)[problem.box] ?? []) {
		ctx.issues.push({
			code: 'custom',
			input: ctx.value[problem.box],
			path: [problem.box],
			message,
			continue: true
		});
	}
}

/** the id the site's choice is submitted under, on /admin/payments. */
export const SITE_CHOICE_FORM_ID = 'payments-choice';

/** the site's own choice, saved from /admin/payments. */
export const SITE_CHOICE_INPUT = z.object(GIVING_CHOICE_FIELDS).check(givingChoiceRule);

/** whether a form follows the site's choice or has its own. */
export const CHOICE_SOURCES = ['site', 'own'] as const;
export type ChoiceSource = (typeof CHOICE_SOURCES)[number];

/**
 * `givingChoiceRule` on a form, whose lists are read only while it has its own. no method drawn is a
 * day nothing here can take a gift, and the form's own choice is then left as it stands.
 */
export function formChoiceRule(
	ctx: z.core.ParsePayload<GivingChoiceBoxes & { readonly giving_choice: ChoiceSource }>
): void {
	const { giving_choice, payment_methods_shown } = ctx.value;
	if (giving_choice === 'own' && payment_methods_shown.length > 0) givingChoiceRule(ctx);
}

/** a form, or a campaign's own, as a change to the site's choice is checked against it. */
type FormOnSite = {
	readonly name: string;
	readonly givingChoice: GivingChoice | null;
	readonly givesBack: boolean;
};

/**
 * what a change to the site's choice from `saved` to `next` is refused with, and the form it is
 * refused for, or null: one that takes gifts today and would have no way left to take one.
 */
export function siteChoiceProblem<F extends FormOnSite>(
	saved: GivingChoice | null,
	next: GivingChoice,
	forms: readonly F[]
): { readonly refusal: ChoiceRefusal; readonly stopped: F } | null {
	const stops = (site: GivingChoice | null, { givingChoice, givesBack }: FormOnSite) => {
		const choice = choiceOnForm(site, givingChoice);
		return choice !== null && leavesNoGift(choice, givesBack);
	};
	const stopped = forms.find((form) => stops(next, form) && !stops(saved, form));
	if (stopped === undefined) return null;
	const left = choiceOnForm(next, stopped.givingChoice);
	return {
		refusal: {
			box: left?.frequencies.length === 0 ? 'frequencies' : 'payment_methods',
			message: `This leaves no way to give on ${stopped.name}`
		},
		stopped
	};
}

/**
 * what a form's own choice is refused with, or null, read against the site's and against what the
 * form gives back. `shown` is the methods its screen drew. `'stale'` is a choice the site no longer
 * has room for, which only a page drawn before the site's was changed can submit.
 */
export function ownChoiceProblem(
	site: GivingChoice | null,
	own: GivingChoice,
	{ givesBack, shown }: { readonly givesBack: boolean; readonly shown: readonly ChoosableMethod[] }
): ChoiceRefusal | 'stale' | null {
	const choice = choiceOnForm(site, own) ?? own;
	if (leavesNoGift(choice, false)) return 'stale';
	if (!givesBack || !leavesNoGift(choice, true)) return null;
	if (!choice.paymentMethods.some(takesBenefit)) {
		const taking = shown.filter(takesBenefit);
		return taking.length === 0
			? {
					box: 'payment_methods',
					message: 'None of these methods can be used on a form with a benefit',
					fix: 'Take the benefit off.'
				}
			: {
					box: 'payment_methods',
					message: `A form with a benefit needs ${methodNames(taking)}`,
					...(taking.length === 1 ? {} : { fix: 'Tick at least one.' })
				};
	}
	return {
		box: 'frequencies',
		message: 'A form with a benefit takes one-time gifts only',
		fix: 'Tick One-time.'
	};
}
