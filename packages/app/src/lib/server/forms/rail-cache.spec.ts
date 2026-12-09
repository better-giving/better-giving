import { describe, expect, it, vi } from 'vitest';
import { STRIPE_RAILS } from '@better-giving/form/embed/rails';
import type {
	AccountChargeability,
	RailCapabilityState,
	PaymentProvider,
	PaymentResult,
	RailSwitchboard
} from '../payments/provider';
import { edgeCache } from '../edge-cache.testing';
import { soleProcessor } from '../payments/processors.testing';
import { createPaymentProviders } from '../payments/factory';
import { cachedRails, readCachedRails } from './rail-cache';

// the edge cache in front of the rail-chargeability read, against the in-process response cache.
//
// the cache is the process's own (../edge-cache.testing.ts), so nothing here stands in for it and
// no database is touched.
//
// every case reads and writes under an origin of its own, because the entries live in one store for
// the whole run: a shared address would make each case depend on which ran first.

/**
 * a port that answers the two chargeability arms from a script and counts how often it was asked.
 *
 * the count is the whole assertion in most of these cases — a cache that serves is a port that was
 * not called. both arms are counted as one read because `readRailChargeability` in
 * ../payments/rail-chargeability.ts issues them together and one answer needs both.
 */
function countingPort(
	account: PaymentResult<AccountChargeability>,
	switchboard: PaymentResult<RailSwitchboard>
): { provider: PaymentProvider; reads: () => number } {
	let reads = 0;
	const unused = (name: string) => () => {
		throw new Error(`${name} is not part of reading which rails may be charged`);
	};
	return {
		reads: () => reads,
		provider: {
			processor: 'stripe',
			async readAccountChargeability() {
				reads += 1;
				return account;
			},
			async readRailSwitchboard() {
				return switchboard;
			},
			readRecurringGiftProvision: unused('readRecurringGiftProvision'),
			prepareRecurringGifts: unused('prepareRecurringGifts'),
			createRecurringGift: unused('createRecurringGift'),
			cancelRecurringGift: unused('cancelRecurringGift'),
			createIntent: unused('createIntent'),
			verifyEvent: unused('verifyEvent'),
			readSettlement: unused('readSettlement'),
			readRecurringGift: unused('readRecurringGift'),
			readReversal: unused('readReversal'),
			listWebhookEndpoints: unused('listWebhookEndpoints'),
			registerWebhookEndpoint: unused('registerWebhookEndpoint'),
			resubscribeWebhookEndpoint: unused('resubscribeWebhookEndpoint'),
			replaceWebhookEndpoint: unused('replaceWebhookEndpoint'),
			listWalletDomains: unused('listWalletDomains'),
			registerWalletDomain: unused('registerWalletDomain'),
			listPayableCoins: unused('listPayableCoins'),
			estimateCoinValue: unused('estimateCoinValue')
		}
	};
}

/** an account approved for the capabilities named, and able to charge. */
const account = (
	cardPayments: RailCapabilityState,
	achPayments: RailCapabilityState
): PaymentResult<AccountChargeability> => ({
	ok: true,
	value: {
		chargesEnabled: true,
		// the wallets take the card capability, which is the mapping the adapter makes
		// (`RAIL_CAPABILITIES` in $lib/server/payments/stripe.ts).
		rails: {
			card: cardPayments,
			ach: achPayments,
			apple_pay: cardPayments,
			google_pay: cardPayments
		}
	}
});

/** every rail switched on and offered, or only the ones named. */
const switches = (offered: readonly string[]): PaymentResult<RailSwitchboard> => ({
	ok: true,
	value: {
		card: { offered: offered.includes('card'), switchedOn: true },
		ach: { offered: offered.includes('ach'), switchedOn: true },
		apple_pay: { offered: false, switchedOn: false },
		google_pay: { offered: false, switchedOn: false }
	}
});

// the zone's own store, which is where ./rail-cache.ts puts its entry.
const edge = edgeCache();

const REFUSAL = {
	ok: false,
	reason: 'not_configured',
	detail: 'This deployment cannot take a payment: `STRIPE_SECRET_KEY` is not set.'
} as const;

describe('cachedRails', () => {
	it('reads the account the first time and serves the second from the cache', async () => {
		const { provider, reads } = countingPort(
			account('active', 'active'),
			switches(['card', 'ach'])
		);
		const origin = 'https://rails-first-then-cached.example';

		expect(await cachedRails(soleProcessor(provider), origin)).toEqual(['card', 'ach']);
		expect(await cachedRails(soleProcessor(provider), origin)).toEqual(['card', 'ach']);
		expect(reads()).toBe(1);
	});

	it('keeps a narrowed answer, so a rail switched off stays off for the whole window', async () => {
		const { provider, reads } = countingPort(account('active', 'active'), switches(['card']));
		const origin = 'https://rails-narrowed-is-cached.example';

		expect(await cachedRails(soleProcessor(provider), origin)).toEqual(['card']);
		expect(await cachedRails(soleProcessor(provider), origin)).toEqual(['card']);
		expect(reads()).toBe(1);
	});

	/**
	 * a read that could not be made is answered and never stored.
	 *
	 * the answer on that arm is that processor's own rails whole (`offeredRails` in
	 * ./offered-rails.ts), which is the wide direction — so storing it would turn a processor blip
	 * into minutes of a form offering a rail the account may not be approved for, with nothing on
	 * either side able to clear it early.
	 *
	 * that processor's rails and not `OFFERED_PAYMENT_METHODS` whole: the widening is per processor,
	 * so a blip on the one account this deployment holds cannot put another processor's rails on the
	 * form.
	 */
	it('does not store a chargeability it could not read', async () => {
		const { provider, reads } = countingPort(REFUSAL, switches(['card', 'ach']));
		const origin = 'https://rails-unreadable-not-stored.example';

		const widened = [...STRIPE_RAILS];
		expect(await cachedRails(soleProcessor(provider), origin)).toEqual(widened);
		expect(await cachedRails(soleProcessor(provider), origin)).toEqual(widened);
		expect(reads()).toBe(2);
	});

	/**
	 * an entry nothing here wrote is read past rather than served.
	 *
	 * the response cache (../runtime/response-cache.ts) is the process's one store, every reader's,
	 * so what comes back under this address is whatever is there — and a body that is not a list of rails must not reach a donation form's config.
	 */
	it('ignores a stored body that is not a list of rails', async () => {
		const origin = 'https://rails-garbled-entry.example';
		await edge.put(
			new Request(new URL('/__offered-rails', origin)),
			new Response('not json at all', { headers: { 'cache-control': 'max-age=300' } })
		);

		const { provider, reads } = countingPort(account('active', 'active'), switches(['card']));
		expect(await cachedRails(soleProcessor(provider), origin)).toEqual(['card']);
		expect(reads()).toBe(1);
	});

	/**
	 * an empty stored list is served, unlike the cadence cache's.
	 *
	 * the difference is that an account approved for no rail is a real answer here — `offeredRails`
	 * in ./offered-rails.ts has no floor to fall back to — so reading past it would ask the processor
	 * again on every form boot for as long as the account stayed that way. what stops it reaching a
	 * donation form is `publishedConfig`'s refusal in ./published-config.ts, which names the fix.
	 */
	it('serves a stored empty list rather than asking the processor again', async () => {
		const origin = 'https://rails-empty-entry.example';
		await edge.put(
			new Request(new URL('/__offered-rails', origin)),
			new Response('[]', { headers: { 'cache-control': 'max-age=300' } })
		);

		const { provider, reads } = countingPort(account('active', 'active'), switches(['card']));
		expect(await cachedRails(soleProcessor(provider), origin)).toEqual([]);
		expect(reads()).toBe(0);
	});

	/**
	 * a sponsored site offers every rail the sponsor takes, from the real factory's set.
	 *
	 * the sponsor has no account read (`readAccountChargeability` in ../payments/sponsor.ts), and its
	 * stored readiness (../sponsor/readiness.ts) carries no per-rail standing, so nothing narrows the
	 * routed rails: `offeredRails` in ./offered-rails.ts offers them whole, and the answer is kept on
	 * the same terms as any readable one.
	 */
	describe('on a sponsored site', () => {
		const SPONSOR_ENV = {
			SPONSOR_API_KEY: 'spk_test',
			SPONSOR_EVENTS_SECRET: 'whsec_dGVzdA=='
		};
		const SPONSORED = ['card', 'ach', 'apple_pay', 'google_pay', 'paypal', 'venmo', 'daf'];

		it('offers card, bank, wallets, PayPal, Venmo and DAF, and keeps the answer', async () => {
			const processors = createPaymentProviders(SPONSOR_ENV);
			const origin = 'https://rails-sponsored-only.example';

			expect(await readCachedRails(processors, origin)).toEqual({
				rails: SPONSORED,
				readable: true
			});
			// served from the cache the second time: a stored entry reads back without a processor.
			expect(await cachedRails(createPaymentProviders({}), origin)).toEqual(SPONSORED);
		});

		it('adds crypto only where NOWPayments is itself configured and reads its coins', async () => {
			const nowpayments = {
				NOWPAYMENTS_API_KEY: 'np_test',
				NOWPAYMENTS_OUTCOME_CURRENCY: 'usdttrc20'
			};
			const processors = createPaymentProviders({ ...SPONSOR_ENV, ...nowpayments });
			const reads: string[] = [];
			vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
				reads.push(String(input));
				return new Response('{}', { status: 500 });
			});
			const origin = 'https://rails-sponsored-crypto.example';

			// the NOWPayments read failed, so crypto is offered whole and the answer is not kept.
			expect(await readCachedRails(processors, origin)).toEqual({
				rails: [...SPONSORED, 'crypto'],
				readable: false
			});
			const asked = reads.length;
			expect(asked).toBeGreaterThan(0);
			// a new request's set, since an adapter keeps its own answer for the request it was built on.
			await readCachedRails(createPaymentProviders({ ...SPONSOR_ENV, ...nowpayments }), origin);
			expect(reads.length).toBeGreaterThan(asked);
			expect(reads.every((url) => url.includes('nowpayments'))).toBe(true);
		});
	});

	it('serves a Stripe-only deployment exactly what it served before', async () => {
		const { provider } = countingPort(account('active', 'active'), switches(['card', 'ach']));
		expect(await cachedRails(soleProcessor(provider), 'https://rails-stripe-only.example')).toEqual(
			['card', 'ach']
		);
	});

	/**
	 * two deployments never read each other's answer.
	 *
	 * the key is built from the origin the request arrived on, so the entry sits inside the zone
	 * asking for it.
	 */
	it('keys the entry by the origin it was read for', async () => {
		const both = countingPort(account('active', 'active'), switches(['card', 'ach']));
		const cards = countingPort(account('active', 'inactive'), switches(['card']));

		expect(await cachedRails(soleProcessor(both.provider), 'https://rails-one.example')).toEqual([
			'card',
			'ach'
		]);
		expect(await cachedRails(soleProcessor(cards.provider), 'https://rails-two.example')).toEqual([
			'card'
		]);
		expect(cards.reads()).toBe(1);
	});
});
