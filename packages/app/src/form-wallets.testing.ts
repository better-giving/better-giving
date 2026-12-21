import { beforeEach, vi } from 'vitest';
import * as factory from '$lib/server/payments/factory';
import {
	type PaymentProvider,
	type PaymentResult,
	type ProcessorName,
	refusing,
	type WalletDomain
} from '$lib/server/payments/provider';

// The route builds its provider from the request's env. Keep the real configured processors
// and replace only the Stripe port so a save cannot reach the network.
export const wallets = {
	stripe: walletPort(),
	/** every hostname a case's Stripe port was asked to register, in order. */
	registered: [] as string[]
};

const create = factory.createPaymentProviders;
beforeEach(() => {
	wallets.stripe = walletPort();
	wallets.registered = [];
	vi.spyOn(factory, 'createPaymentProviders').mockImplementation((env) => {
		const processors = create(env);
		return {
			...processors,
			for: (name: ProcessorName) => (name === 'stripe' ? wallets.stripe : processors.for(name))
		};
	});
});

/** a Stripe account holding no hostname, which registers whatever it is asked to. */
function walletPort(): PaymentProvider {
	return {
		...refusing('stripe', 'not_configured', 'no case here asks this arm'),
		async listWalletDomains(): Promise<PaymentResult<readonly WalletDomain[]>> {
			return { ok: true, value: [] };
		},
		async registerWalletDomain(host: string): Promise<PaymentResult<WalletDomain>> {
			wallets.registered.push(host);
			const active = { state: 'active', detail: null } as const;
			return {
				ok: true,
				value: { host, enabled: true, wallets: { apple_pay: active, google_pay: active } }
			};
		}
	};
}
