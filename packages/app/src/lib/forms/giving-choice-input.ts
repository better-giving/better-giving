import { FREQUENCIES, type Frequency, PAYMENT_METHOD_LABELS } from '@better-giving/form/v1';
import { z } from 'zod';
import {
	CHOOSABLE_METHODS,
	type ChoosableMethod,
	choiceOnForm,
	choiceTakes,
	EVERY_WAY_TO_GIVE,
	frequenciesTaken,
	type GivingChoice,
	leavesNoGift,
	narrowed,
	type SubmittedChoice,
	takesWithBenefit,
	type Wallet,
	withUndrawn
} from './giving-choice';

// the boxes a choice of payment methods and frequencies is submitted in, one set for the site's on
// /admin/payments and a form's own on /admin/forms/:id or its campaign's screen, and the rule both
// are refused by.
//
// a box is one method at one frequency. there are two repeated inputs of them: every box the screen
// drew, and the ones ticked. an unticked box submits nothing, so the ticks alone cannot tell a method
// staff turned off from one the deployment cannot take today, which the save has to leave as it was
// (`withUndrawn` in ./giving-choice.ts). a third input is the order the screen holds every method in.
//
// pure and not under `$lib/server/**`, so the browser runs the same rule before a save.

/** one box: a method, and how often. */
export type WayBox = `${ChoosableMethod}:${Frequency}`;

export const wayBox = (method: ChoosableMethod, frequency: Frequency): WayBox =>
	`${method}:${frequency}`;

/** every box in `choice`, as it is submitted. */
export function boxesOf(choice: GivingChoice): WayBox[] {
	return choice.flatMap(({ method, frequencies }) =>
		frequencies.map((frequency) => wayBox(method, frequency))
	);
}

const WAY_BOXES = CHOOSABLE_METHODS.flatMap((method) =>
	frequenciesTaken(method).map((frequency) => wayBox(method, frequency))
);

const boxes = () => z.array(z.enum(WAY_BOXES)).prefault([]);

export const GIVING_CHOICE_FIELDS = {
	ways_to_give: boxes(),
	ways_to_give_shown: boxes(),
	/** the order donors get, with the methods the screen did not draw where they stand in it. */
	ways_to_give_order: z.array(z.enum(CHOOSABLE_METHODS)).prefault([])
} as const;

export type GivingChoiceBoxes = {
	readonly ways_to_give: readonly WayBox[];
	readonly ways_to_give_shown: readonly WayBox[];
	readonly ways_to_give_order: readonly ChoosableMethod[];
};

/** the boxes as the choice they state. a tick for a box the screen did not draw is dropped. */
export function submittedChoice(submitted: GivingChoiceBoxes): SubmittedChoice {
	const order = [...new Set([...submitted.ways_to_give_order, ...CHOOSABLE_METHODS])];
	const among = (named: readonly WayBox[]): GivingChoice =>
		order.map((method) => ({
			method,
			frequencies: FREQUENCIES.filter((frequency) => named.includes(wayBox(method, frequency)))
		}));
	const shown = among(submitted.ways_to_give_shown);
	return {
		shown,
		order,
		ticked: narrowed(among(submitted.ways_to_give), (method, frequency) =>
			choiceTakes(shown, method, frequency)
		)
	};
}

/** how a frequency is named on every screen that chooses one. */
export const FREQUENCY_LABELS: Readonly<Record<Frequency, string>> = {
	one_time: 'One-time',
	monthly: 'Monthly',
	yearly: 'Yearly'
};

// british english, for a list that ends "PayPal or Venmo" with no comma before the last.
const oneOf = new Intl.ListFormat('en-GB', { type: 'disjunction' });
const allOf = new Intl.ListFormat('en-GB', { type: 'conjunction' });

const namesOf = (methods: readonly ChoosableMethod[]) =>
	methods.map((method) => PAYMENT_METHOD_LABELS[method]);

/** the gifts `choice` takes, to open a sentence: "One-time gifts by Card and monthly gifts by PayPal". */
function giftsBy(choice: GivingChoice): string {
	const gifts = FREQUENCIES.flatMap((frequency) => {
		const methods = choice.filter(({ frequencies }) => frequencies.includes(frequency));
		if (methods.length === 0) return [];
		const by = allOf.format(namesOf(methods.map(({ method }) => method)));
		return [`${FREQUENCY_LABELS[frequency].toLowerCase()} gifts by ${by}`];
	});
	const said = allOf.format(gifts);
	return said.charAt(0).toUpperCase() + said.slice(1);
}

/** what a choice with nothing ticked is refused with, and what a press on the last tick is told. */
export const NO_WAY_TO_GIVE = 'Donors need at least one way to give';

/** a check that at least one box is ticked. */
export function givingChoiceRule(ctx: z.core.ParsePayload<GivingChoiceBoxes>): void {
	if (!leavesNoGift(submittedChoice(ctx.value).ticked, false)) return;
	ctx.issues.push({
		code: 'custom',
		input: ctx.value.ways_to_give,
		path: ['ways_to_give'],
		message: NO_WAY_TO_GIVE,
		continue: true
	});
}

/** the id the site's choice is submitted under, on /admin/payments. */
export const SITE_CHOICE_FORM_ID = 'payments-choice';

/** the site's own choice, saved from /admin/payments. */
export const SITE_CHOICE_INPUT = z.object(GIVING_CHOICE_FIELDS).check(givingChoiceRule);

/**
 * whether a form follows the site's choice, has its own as ticked on the screen, or keeps the one it
 * has. `kept` is a save that changed no box: a form whose methods are all unavailable today is drawn
 * with nothing ticked, and saving its name is not a choice of nothing.
 */
export const CHOICE_SOURCES = ['site', 'own', 'kept'] as const;
export type ChoiceSource = (typeof CHOICE_SOURCES)[number];

/** what a form's own choice is drawn from, on its screen or its campaign's. */
export type FormGiving = {
	/** what the site's choice leaves this form to pick from. */
	readonly offered: GivingChoice;
	readonly wallets: readonly Wallet[];
	/** what the form picked, or null while it follows the site. */
	readonly own: GivingChoice | null;
};

/** the boxes a form's own choice is submitted in. */
export const FORM_CHOICE_FIELDS = {
	giving_choice: z.enum(CHOICE_SOURCES, { error: 'required' }),
	...GIVING_CHOICE_FIELDS
} as const;

type FormChoiceBoxes = GivingChoiceBoxes & { readonly giving_choice: ChoiceSource };

/** `givingChoiceRule` on a form, whose boxes are read only where staff changed its own. */
export function formChoiceRule(ctx: z.core.ParsePayload<FormChoiceBoxes>): void {
	if (ctx.value.giving_choice === 'own') givingChoiceRule(ctx);
}

/** the choice a save of `submitted` leaves a form with, null for one that follows the site. */
export function choiceSaved(
	submitted: FormChoiceBoxes,
	{ site, stored }: { readonly site: GivingChoice | null; readonly stored: GivingChoice | null }
): GivingChoice | null {
	if (submitted.giving_choice === 'site') return null;
	if (submitted.giving_choice === 'kept') return stored;
	const choice = submittedChoice(submitted);
	// a form with none stored starts from the site's, with the methods its screen did not draw turned off.
	const prior =
		stored ??
		(site ?? EVERY_WAY_TO_GIVE).map((way) => {
			const drawn = choice.shown.find(({ method }) => method === way.method);
			return drawn === undefined || drawn.frequencies.length === 0
				? { ...way, frequencies: [] }
				: way;
		});
	return withUndrawn(prior, choice);
}

/** a form, or a campaign's own, as a change to the site's choice is checked against it. */
export type FormOnSite = {
	readonly name: string;
	/** the campaign the form belongs to, null for a form with an editor of its own. */
	readonly campaignId: string | null;
	readonly givingChoice: GivingChoice | null;
	readonly givesBack: boolean;
};

/** what `form` can be given by today, among the boxes the screen drew (`shown`). */
function givenToday(
	shown: GivingChoice,
	site: GivingChoice | null,
	{ givingChoice, givesBack }: Pick<FormOnSite, 'givingChoice' | 'givesBack'>
): GivingChoice {
	const choice = choiceOnForm(site, givingChoice);
	return narrowed(
		shown,
		(method, frequency) =>
			choiceTakes(choice, method, frequency) && (!givesBack || takesWithBenefit(method, frequency))
	);
}

/**
 * the form a change to the site's choice from `saved` to `next` would stop, or null: one the saved
 * choice leaves a way to give and the next would not, among the boxes the screen drew (`shown`).
 */
export function formStopped<F extends FormOnSite>(
	saved: GivingChoice | null,
	next: GivingChoice,
	{ forms, shown }: { readonly forms: readonly F[]; readonly shown: GivingChoice }
): F | null {
	const stops = (site: GivingChoice | null, form: F) =>
		leavesNoGift(givenToday(shown, site, form), false);
	return forms.find((form) => stops(next, form) && !stops(saved, form)) ?? null;
}

const takes = ({ name, campaignId, givingChoice }: FormOnSite) => {
	const kind = campaignId === null ? 'form' : 'campaign';
	// a name staff ended with the word already says it.
	const named = name.toLowerCase().endsWith(` ${kind}`) ? name : `${name} ${kind}`;
	// one that follows the site has no ways to give of its own to add to, only the site's under
	// Payments.
	return `all the ${named} takes.\nAdd another way to give ${givingChoice === null ? '' : 'there '}first.`;
};

/**
 * what a press on a tick is told where the tick is all `form` takes, naming the gift in full. here
 * and in what `siteChoiceProblem` and `ownChoiceProblem` refuse with, what to do about it stands on
 * a line of its own.
 */
export function allFormTakes(
	form: FormOnSite,
	method: ChoosableMethod,
	frequency: Frequency
): string {
	return `${giftsBy([{ method, frequencies: [frequency] }])} are ${takes(form)}`;
}

/** what a change to the site's choice is refused with, or null. */
export function siteChoiceProblem(
	saved: GivingChoice | null,
	next: GivingChoice,
	drawn: { readonly forms: readonly FormOnSite[]; readonly shown: GivingChoice }
): string | null {
	const stopped = formStopped(saved, next, drawn);
	return stopped === null
		? null
		: `${giftsBy(givenToday(drawn.shown, saved, stopped))} are ${takes(stopped)}`;
}

/** what a refusal calls the form a choice is saved on: `campaign` where a campaign owns it. */
export type ChoiceOwner = 'form' | 'campaign';

/** what a save answers with where the site's choice no longer leaves the form's own a way to give. */
export const siteChoiceMoved = (owner: ChoiceOwner) =>
	`Nothing was saved: together with what the whole site allows, these choices leave no way to give on this ${owner}. Reload the page to see what the site allows.`;

/**
 * what a form's own choice is refused with, or null, read against the site's and against what the
 * form gives back, among the boxes its screen drew (`shown`). `'stale'` is a choice the site no longer
 * has room for, as from a page drawn before the site's was changed. one that nothing here can be given
 * by today is not refused for a benefit: it had no gift to lose.
 */
export function ownChoiceProblem(
	site: GivingChoice | null,
	own: GivingChoice,
	{
		givesBack,
		shown,
		owner = 'form'
	}: {
		readonly givesBack: boolean;
		readonly shown: GivingChoice;
		readonly owner?: ChoiceOwner;
	}
): { readonly refused: string } | 'stale' | null {
	if (leavesNoGift(choiceOnForm(site, own) ?? own, false)) return 'stale';
	const today = givenToday(shown, site, { givingChoice: own, givesBack: false });
	if (!givesBack || leavesNoGift(today, false) || !leavesNoGift(today, true)) return null;
	const taking = shown.filter(({ method, frequencies }) =>
		frequencies.some((frequency) => takesWithBenefit(method, frequency))
	);
	return {
		refused:
			taking.length === 0
				? `None of these can be given on a ${owner} with a benefit.\nTake the benefit off.`
				: `A ${owner} with a benefit needs one-time gifts by ${oneOf.format(namesOf(taking.map(({ method }) => method)))}`
	};
}
