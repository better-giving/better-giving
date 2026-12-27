import { describe, expect, it } from 'vitest';
import { OFFERED_PAYMENT_METHODS } from './offered-rails';

describe('OFFERED_PAYMENT_METHODS', () => {
	// the order a form is served in while staff have saved none.
	it('offers the card, the bank rail, both wallets, both hosted rails, a DAF grant and crypto', () => {
		expect(OFFERED_PAYMENT_METHODS).toEqual([
			'card',
			'ach',
			'apple_pay',
			'google_pay',
			'paypal',
			'venmo',
			'daf',
			'crypto'
		]);
	});
});
