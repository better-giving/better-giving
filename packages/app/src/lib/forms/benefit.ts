import type { PaymentMethod } from '@better-giving/form/v1';
import { FORM_CURRENCY, readAmount } from './amounts';
import { formatMinorBrief } from '../donations/money';

// what a donor gets back for a gift, such as two gala tickets, and what it is worth.
//
// one rule for the three places staff states it: a donation form, a campaign's settings, and a
// gift entered by hand. it is a pair of boxes that are one answer, both filled or both blank,
// because a receipt has to name what was handed over and take its worth off the deductible part.
//
// plain typescript that both a browser schema and a server parser read, for the reason
// ./amounts.ts gives about `readSuggestedAmounts`: each side wants a different half of the answer.

/** the longest description a receipt line has room for. */
export const MAX_BENEFIT_DESCRIPTION = 200;

/** what the donor gets back, once both halves are known good. */
export type Benefit = {
	/** as the receipt prints it after `You received in exchange:`, such as "two gala tickets". */
	readonly description: string;
	/** its fair market value in minor units, above zero. */
	readonly valueMinor: number;
};

/**
 * the rails that take no gift giving something back.
 *
 * a grant from a donor-advised fund and a distribution from an IRA may not buy the donor anything,
 * and a coin or a stock is worth its price on the day it arrives, so a gift by either can land
 * below what was handed over.
 */
const NO_BENEFIT_RAILS: readonly PaymentMethod[] = ['daf', 'crypto', 'stock', 'ira_qcd'];

/** whether a form that gives something back takes a gift by `rail`. */
export function takesBenefit(rail: PaymentMethod): boolean {
	return !NO_BENEFIT_RAILS.includes(rail);
}

/** the benefit two stored columns hold, or null where either is unset. */
export function benefitOf(row: {
	readonly benefitDescription: string | null;
	readonly benefitValueMinor: number | null;
}): Benefit | null {
	return row.benefitDescription === null || row.benefitValueMinor === null
		? null
		: { description: row.benefitDescription, valueMinor: row.benefitValueMinor };
}

export type BenefitRead = {
	/** null when nothing is given back, and also when either half was refused. */
	readonly benefit: Benefit | null;
	/** one message per box, each the predicate of that box's label. */
	readonly problems: { readonly description?: string; readonly value?: string };
};

/** the two boxes as one answer. both blank is a gift that gives nothing back, not a refusal. */
export function readBenefit(descriptionText: string, valueText: string): BenefitRead {
	const description = descriptionText.trim();
	const value = valueText.trim();
	if (description === '' && value === '') return { benefit: null, problems: {} };

	const read = value === '' ? null : readAmount(value, FORM_CURRENCY);
	const problems = {
		...problemOf('description', descriptionProblem(description)),
		...problemOf('value', read === null ? BENEFIT_REQUIRED : valueProblem(read))
	};
	if (Object.keys(problems).length > 0 || read === null || read.minor === null) {
		return { benefit: null, problems };
	}
	return { benefit: { description, valueMinor: read.minor }, problems: {} };
}

/** what a half left blank is told while the other one is filled. */
const BENEFIT_REQUIRED = 'required';

function problemOf(box: 'description' | 'value', problem: string | null) {
	return problem === null ? {} : { [box]: problem };
}

function descriptionProblem(description: string): string | null {
	if (description === '') return BENEFIT_REQUIRED;
	if (description.length > MAX_BENEFIT_DESCRIPTION) {
		return `must be at most ${MAX_BENEFIT_DESCRIPTION} characters`;
	}
	return null;
}

function valueProblem(read: ReturnType<typeof readAmount>): string | null {
	if (read.problem !== null) return read.problem;
	return read.minor === 0 ? 'must not be zero' : null;
}

/**
 * what a gift's benefit value is refused with while it is above the gift, or null.
 *
 * for a gift entered by hand or by `/connector/v1`, whose amount is what the donor gave: the value is
 * the figure staff worked out, so the message goes under it.
 */
export function overGiftProblem(
	amountMinor: number | null,
	benefit: Benefit | null
): string | null {
	if (amountMinor === null || benefit === null || benefit.valueMinor <= amountMinor) return null;
	return `must be at most amount of ${formatMinorBrief(amountMinor, FORM_CURRENCY)}`;
}

/**
 * what the smallest gift is refused with while it is worth less than the benefit, or null.
 *
 * the message goes under the smallest gift and not under the value: what tickets are worth is a
 * fact, and the floor is the setting staff can move.
 */
export function floorProblem(minMinor: number | null, benefit: Benefit | null): string | null {
	if (minMinor === null || benefit === null || minMinor >= benefit.valueMinor) return null;
	return `must be at least fair market value of ${formatMinorBrief(benefit.valueMinor, FORM_CURRENCY)}`;
}
