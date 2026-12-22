// which of the provider's two intents a token names, and the call that takes it.
//
// a gift collected now is confirmed on a payment intent. a repeat whose server saves the card and
// collects after hands back a setup intent's secret instead, and the SDK throws on
// `confirmPayment` for one before anything leaves the page. both secrets open with their intent's
// own id, `pi_` or `seti_`, which is what this reads.

import type { ConfirmResult } from './outcome';

/** the two confirmations, taking the same options and answering in the same shape. */
export type IntentConfirmer = {
	confirmPayment(options: Record<string, unknown>): Promise<ConfirmResult>;
	confirmSetup(options: Record<string, unknown>): Promise<ConfirmResult>;
};

/** the two reads, for a donor coming back from their bank. */
export type IntentReader = {
	retrievePaymentIntent(clientSecret: string): Promise<ConfirmResult>;
	retrieveSetupIntent(clientSecret: string): Promise<ConfirmResult>;
};

function namesSetup(clientSecret: string): boolean {
	return clientSecret.startsWith('seti_');
}

export function confirmIntent(
	stripe: IntentConfirmer,
	clientSecret: string,
	options: Record<string, unknown>
): Promise<ConfirmResult> {
	const asked = { ...options, clientSecret };
	return namesSetup(clientSecret) ? stripe.confirmSetup(asked) : stripe.confirmPayment(asked);
}

export function readIntent(stripe: IntentReader, clientSecret: string): Promise<ConfirmResult> {
	return namesSetup(clientSecret)
		? stripe.retrieveSetupIntent(clientSecret)
		: stripe.retrievePaymentIntent(clientSecret);
}
