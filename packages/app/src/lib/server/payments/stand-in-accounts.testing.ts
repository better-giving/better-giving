import { secretFingerprint } from '@better-giving/operator/stripe/secret-fingerprint';
import { SUBSCRIBED_EVENT_TYPES as STRIPE_EVENTS } from '@better-giving/operator/stripe/webhook-endpoint';
import { createNowpaymentsProvider } from './nowpayments';
import { refusing } from './provider';
import type {
	AccountChargeability,
	PaymentProvider,
	PaymentResult,
	RailSwitchboard,
	RecurringGiftStanding,
	WalletDomain,
	WebhookEndpointRegistry
} from './provider';

// the processor accounts the specs of Payments and its pages stand in at the port, each answering
// from the script a case hands it.

/** the address the accounts below hold their endpoint and their wallet registration at. */
export const ACCOUNTS_ORIGIN = 'https://give.example';

/** the deployment's own Stripe signing secret, which the endpoint below is stamped with. */
export const STRIPE_WEBHOOK_SECRET = 'whsec_SomethingSecretAndLong';

/** every drawn wallet active, with nothing said about any of them. */
export const DRAWING: WalletDomain['wallets'] = {
	apple_pay: { state: 'active', detail: null },
	google_pay: { state: 'active', detail: null }
};

/** what one case scripts a Stripe account to hold; every arm left out answers as a working one. */
export type StripeAccount = {
	rails?: PaymentResult<AccountChargeability>;
	domains?: PaymentResult<readonly WalletDomain[]>;
	endpoint?: { enabled?: boolean; eventTypes?: readonly string[]; stamp?: string | null } | null;
	endpoints?: PaymentResult<WebhookEndpointRegistry>;
	recurring?: PaymentResult<RecurringGiftStanding>;
};

/**
 * a Stripe account answering the reads Payments makes, from the script a case hands it: card
 * approved, bank payments never asked for, the deployment's own address registered and drawing,
 * the endpoint at this address on and subscribed and stamped with the secret above, and the item
 * repeating gifts are collected against in place.
 */
export async function stripeAccount(account: StripeAccount = {}): Promise<PaymentProvider> {
	const stamp =
		account.endpoint?.stamp === undefined
			? await secretFingerprint(STRIPE_WEBHOOK_SECRET)
			: account.endpoint.stamp;
	const endpoints: PaymentResult<WebhookEndpointRegistry> = account.endpoints ?? {
		ok: true,
		value: {
			endpoints:
				account.endpoint === null
					? []
					: [
							{
								id: 'we_1',
								url: `${ACCOUNTS_ORIGIN}/api/stripe/webhook`,
								enabled: account.endpoint?.enabled ?? true,
								eventTypes: account.endpoint?.eventTypes ?? [...STRIPE_EVENTS],
								apiVersion: null,
								verificationStamp: stamp
							}
						],
			requiredEventTypes: STRIPE_EVENTS
		}
	};
	const rails: PaymentResult<AccountChargeability> = account.rails ?? {
		ok: true,
		value: {
			chargesEnabled: true,
			rails: { card: 'active', ach: 'unrequested', apple_pay: 'active', google_pay: 'active' }
		}
	};
	const switchboard: RailSwitchboard = {
		card: { offered: true, switchedOn: true },
		ach: { offered: false, switchedOn: false },
		apple_pay: { offered: true, switchedOn: true },
		google_pay: { offered: true, switchedOn: true }
	};
	return {
		...refusing('stripe', 'not_configured', 'no case here asks this arm'),
		readAccountChargeability: async () => rails,
		readRailSwitchboard: async () => (rails.ok ? { ok: true, value: switchboard } : rails),
		listWalletDomains: async () =>
			account.domains ?? {
				ok: true,
				value: [{ host: 'give.example', enabled: true, wallets: DRAWING }]
			},
		listWebhookEndpoints: async () => endpoints,
		readRecurringGiftProvision: async () => account.recurring ?? { ok: true, value: 'ready' }
	};
}

/** NOWPayments' two charge values. */
export const NOWPAYMENTS_VALUES = {
	NOWPAYMENTS_API_KEY: 'notarealnowpaymentskey',
	NOWPAYMENTS_OUTCOME_CURRENCY: 'usdttrc20'
};

/**
 * a NOWPayments account with a coin to be paid out in. the real adapter answers everything else,
 * which keeps no endpoint and draws no wallet.
 */
export function nowpaymentsAccount(
	read: PaymentResult<AccountChargeability> = {
		ok: true,
		value: { chargesEnabled: true, rails: { crypto: 'active' } }
	}
): PaymentProvider {
	return {
		...createNowpaymentsProvider({
			apiKey: NOWPAYMENTS_VALUES.NOWPAYMENTS_API_KEY,
			outcomeCurrency: NOWPAYMENTS_VALUES.NOWPAYMENTS_OUTCOME_CURRENCY,
			ipnSecret: null
		}),
		readAccountChargeability: async () => read,
		readRailSwitchboard: async () =>
			read.ok ? { ok: true, value: { crypto: { offered: true, switchedOn: true } } } : read
	};
}
