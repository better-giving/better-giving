import { parseOpeningAmountMinor, parseOpeningFrequency } from '@better-giving/form/opening';
import { FREQUENCIES, type FormConfig, type Frequency } from '@better-giving/form/v1';

// parses `amount` and `frequency` query params on donor pages against the served form config,
// silently dropping invalid or unoffered values so the element keeps its own defaults.

export type FormPrefill = {
	readonly amount?: string;
	readonly amountMinor?: number;
	readonly frequency?: Frequency;
};

/**
 * reads `amount` and `frequency` from `url` and validates them against `config`, matching the
 * opening draft checks in `packages/form/src/checkout.machine.ts`. returns `undefined` when
 * neither parameter yields a valid value.
 */
export function readFormPrefill(url: URL, config: FormConfig): FormPrefill | undefined {
	const frequency = parseOpeningFrequency(url.searchParams.get('frequency'), config.frequencies);
	const effectiveFrequency =
		frequency ?? FREQUENCIES.find((offered) => config.frequencies.includes(offered));
	const rawAmount = url.searchParams.get('amount')?.trim();
	const inKind = {
		coin:
			config.frequencies.includes('one_time') &&
			config.paymentMethods.includes('crypto') &&
			(config.coins?.length ?? 0) > 0,
		stock: config.frequencies.includes('one_time') && config.paymentMethods.includes('stock')
	};
	const amountMinor = parseOpeningAmountMinor(rawAmount, config, effectiveFrequency, inKind);
	if (frequency === undefined && amountMinor === undefined) return undefined;
	return {
		...(amountMinor === undefined || rawAmount === undefined
			? {}
			: { amount: rawAmount, amountMinor }),
		...(frequency === undefined ? {} : { frequency })
	};
}
