import { giftCurrency } from './currency';
import { formatOffer } from './money';
import type { FormConfig } from './v1';

/** a form's goal as the first step draws it: a line of words over a bar. */
export type GoalReading = {
	/** what has been raised, the first word on the line. */
	readonly raised: string;
	/** the rest of the line. */
	readonly rest: string;
	/** the whole percent raised, rounded down, which past the goal is over 100. */
	readonly percent: number;
};

/**
 * `config`'s goal in the currency it is set in, the first the form offers: a donor giving in another
 * one moves the figure they give and never what the appeal is raising.
 */
export function goalReading(config: FormConfig): GoalReading | null {
	if (config.goal === undefined) return null;
	const { goalMinor, raisedMinor } = config.goal;
	const offer = (minor: number) => formatOffer(minor, config.locale, giftCurrency(config).code);
	return {
		raised: offer(raisedMinor),
		rest: `raised of ${offer(goalMinor)} goal`,
		percent: Math.floor((raisedMinor * 100) / goalMinor)
	};
}
