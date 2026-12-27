import type { Frequency } from '@better-giving/form/v1';
import {
	CHOOSABLE_METHODS,
	type ChoosableMethod,
	frequenciesTaken,
	type GivingChoice
} from './giving-choice';

/** a choice of `methods` in that order, each at the `frequencies` it takes, and every other one off. */
export function chosen(
	methods: readonly ChoosableMethod[],
	frequencies: readonly Frequency[] = ['one_time']
): GivingChoice {
	return [...new Set([...methods, ...CHOOSABLE_METHODS])].map((method) => ({
		method,
		frequencies: methods.includes(method)
			? frequenciesTaken(method).filter((frequency) => frequencies.includes(frequency))
			: []
	}));
}
