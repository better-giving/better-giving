import { expect, it } from 'vitest';
import { goalReading } from './goal';
import type { FormConfig } from './v1';

it('counts a goal in the decimals its currency states', () => {
	const config = {
		locale: 'en-US',
		currencies: [{ code: 'ISK', decimals: 2, suggestedAmountsMinor: [], feeRules: {} }],
		goal: { goalMinor: 5_000_000_000, raisedMinor: 1_250_000_000 }
	} as unknown as FormConfig;

	const reading = goalReading(config);
	expect(reading?.raised).toContain('12,500,000');
	expect(reading?.rest).toContain('50,000,000 goal');
});
