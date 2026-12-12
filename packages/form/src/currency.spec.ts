import { describe, expect, it } from 'vitest';
import { methodInCurrency } from './currency';
import { PAYMENT_METHODS, type PaymentMethod } from './v1';

// node pool: which rail takes which currency is a table, decidable with no network.

describe('which rail takes a gift in which currency', () => {
	it('takes every rail in USD', () => {
		expect(PAYMENT_METHODS.map((method) => methodInCurrency(method, 'USD'))).toEqual(
			PAYMENT_METHODS.map(() => ({ ok: true }))
		);
	});

	it.each<PaymentMethod>(['ach', 'venmo', 'daf', 'ira_qcd'])(
		'refuses %s in EUR as a USD-only rail',
		(method) => {
			expect(methodInCurrency(method, 'EUR')).toEqual({ ok: false, reason: 'usd_only' });
		}
	);

	it.each<PaymentMethod>(['card', 'apple_pay', 'google_pay', 'paypal', 'crypto', 'stock'])(
		'takes %s in EUR',
		(method) => {
			expect(methodInCurrency(method, 'EUR')).toEqual({ ok: true });
		}
	);

	it('reads a currency code in either case', () => {
		expect(methodInCurrency('ach', 'usd')).toEqual({ ok: true });
		expect(methodInCurrency('ach', 'eur')).toEqual({ ok: false, reason: 'usd_only' });
	});
});
