import { describe, expect, it } from 'vitest';
import { WALLET_METHODS } from '@better-giving/form/v1';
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

	/**
	 * a wallet is offered only where the rail it is delivered as is, asserted rather than left to
	 * the comment.
	 *
	 * the provider draws a wallet inside its own box off the `card` the element group already
	 * carries (`RAILS` in packages/form/src/embed/rails.ts), so a list naming a wallet with nothing
	 * that settles as a card would offer a rail no group can draw and no intent can be minted for.
	 */
	it('offers no wallet without the rail it settles as', () => {
		const offersWallet = WALLET_METHODS.some((wallet) => OFFERED_PAYMENT_METHODS.includes(wallet));
		if (!offersWallet) return;
		expect(OFFERED_PAYMENT_METHODS).toContain('card');
	});
});
