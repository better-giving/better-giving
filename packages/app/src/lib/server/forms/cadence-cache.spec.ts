import { describe, expect, it } from 'vitest';
import type {
	PaymentProvider,
	PaymentResult,
	ProcessorName,
	RecurringGiftStanding
} from '../payments/provider';
import { edgeCache } from '../edge-cache.testing';
import { processorsOf, soleProcessor } from '../payments/processors.testing';
import { cachedCadences } from './cadence-cache';

// the edge cache in front of the repeating-gifts read, against the in-process response cache.
//
// the cache is the process's own (../edge-cache.testing.ts), so nothing here stands in for it and
// no database is touched.
//
// every case reads and writes under an origin of its own, because the entries live in one store for
// the whole run: a shared address would make each case depend on which ran first.

/**
 * a port that answers the read arm from a script and counts how often it was asked.
 *
 * the count is the whole assertion in most of these cases — a cache that serves is a port that was
 * not called — and `prepareRecurringGifts` throws, which pins that no path through here provisions
 * an operator's account.
 */
function countingPort(
	read: PaymentResult<RecurringGiftStanding>,
	processor: ProcessorName = 'stripe'
): {
	provider: PaymentProvider;
	reads: () => number;
} {
	let reads = 0;
	const unused = (name: string) => () => {
		throw new Error(`${name} is not part of reading how often a gift may repeat`);
	};
	return {
		reads: () => reads,
		provider: {
			processor,
			async readRecurringGiftProvision() {
				reads += 1;
				return read;
			},
			prepareRecurringGifts: unused('prepareRecurringGifts'),
			createRecurringGift: unused('createRecurringGift'),
			cancelRecurringGift: unused('cancelRecurringGift'),
			createIntent: unused('createIntent'),
			verifyEvent: unused('verifyEvent'),
			readSettlement: unused('readSettlement'),
			readApproval: unused('readApproval'),
			readRecurringGift: unused('readRecurringGift'),
			readReversal: unused('readReversal'),
			readAccountChargeability: unused('readAccountChargeability'),
			readRailSwitchboard: unused('readRailSwitchboard'),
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

// the zone's own store, which is where ./cadence-cache.ts puts its entry.
const edge = edgeCache();

const REFUSAL = {
	ok: false,
	reason: 'not_configured',
	detail: 'This deployment cannot take a payment: `STRIPE_SECRET_KEY` is not set.'
} as const;

describe('cachedCadences', () => {
	it('reads the account the first time and serves the second from the cache', async () => {
		const { provider, reads } = countingPort({ ok: true, value: 'ready' });
		const origin = 'https://first-then-cached.example';

		expect(await cachedCadences(soleProcessor(provider), origin)).toEqual([
			'one_time',
			'monthly',
			'yearly'
		]);
		expect(await cachedCadences(soleProcessor(provider), origin)).toEqual([
			'one_time',
			'monthly',
			'yearly'
		]);
		expect(reads()).toBe(1);
	});

	it('serves one-time alone from the cache where the account holds nothing', async () => {
		const { provider, reads } = countingPort({ ok: true, value: 'absent' });
		const origin = 'https://absent-is-cached.example';

		expect(await cachedCadences(soleProcessor(provider), origin)).toEqual(['one_time']);
		expect(await cachedCadences(soleProcessor(provider), origin)).toEqual(['one_time']);
		expect(reads()).toBe(1);
	});

	/**
	 * a read that could not be made is answered and never stored.
	 *
	 * storing it would turn a processor blip into minutes of a form that has stopped offering
	 * Monthly, with nothing on either side able to clear it early. the answer is still the narrow
	 * one every time it is asked.
	 */
	it('does not store a standing it could not read', async () => {
		const { provider, reads } = countingPort(REFUSAL);
		const origin = 'https://unreadable-not-stored.example';

		expect(await cachedCadences(soleProcessor(provider), origin)).toEqual(['one_time']);
		expect(await cachedCadences(soleProcessor(provider), origin)).toEqual(['one_time']);
		expect(reads()).toBe(2);
	});

	/**
	 * an entry nothing here wrote is read past rather than served.
	 *
	 * the response cache (../runtime/response-cache.ts) is the process's one store, every reader's,
	 * so what comes back under this address is whatever is there — and a body that is not a list of cadences must not reach a donation form's config.
	 */
	it('ignores a stored body that is not a list of cadences', async () => {
		const origin = 'https://garbled-entry.example';
		const key = new Request(new URL('/__recurring-cadences', origin));
		await edge.put(
			key,
			new Response('not json at all', { headers: { 'cache-control': 'max-age=300' } })
		);

		const { provider, reads } = countingPort({ ok: true, value: 'ready' });
		expect(await cachedCadences(soleProcessor(provider), origin)).toEqual([
			'one_time',
			'monthly',
			'yearly'
		]);
		expect(reads()).toBe(1);
	});

	it('ignores a stored empty list, which is a config no donation form would render', async () => {
		const origin = 'https://empty-entry.example';
		const key = new Request(new URL('/__recurring-cadences', origin));
		await edge.put(key, new Response('[]', { headers: { 'cache-control': 'max-age=300' } }));

		const { provider, reads } = countingPort({ ok: true, value: 'ready' });
		expect(await cachedCadences(soleProcessor(provider), origin)).toEqual([
			'one_time',
			'monthly',
			'yearly'
		]);
		expect(reads()).toBe(1);
	});

	/**
	 * the same cache on a deployment holding PayPal and no Stripe.
	 *
	 * the standing is read off whichever accounts the deployment configured, so a PayPal-only fork
	 * has to reach the same entry on its second boot that a Stripe one does — a key that carried the
	 * processor would give every form boot on it a miss.
	 */
	it('serves a PayPal deployment’s cadences from the cache on the second boot', async () => {
		const { provider, reads } = countingPort({ ok: true, value: 'ready' }, 'paypal');
		const origin = 'https://paypal-only-ready.example';
		const paypal = soleProcessor(provider);

		expect(await cachedCadences(paypal, origin)).toEqual(['one_time', 'monthly', 'yearly']);
		expect(await cachedCadences(paypal, origin)).toEqual(['one_time', 'monthly', 'yearly']);
		expect(reads()).toBe(1);
	});

	it('serves one-time alone where the PayPal account holds nothing', async () => {
		const { provider } = countingPort({ ok: true, value: 'absent' }, 'paypal');
		const origin = 'https://paypal-only-absent.example';

		expect(await cachedCadences(soleProcessor(provider), origin)).toEqual(['one_time']);
	});

	/**
	 * a deployment holding both, where one account can collect and the other cannot.
	 *
	 * what is kept is the narrowed answer rather than the ready processor's own: every processor
	 * a form is paid on has to be able to collect a cadence before a donor is shown it, and this is the entry
	 * every form boot reads that decision out of.
	 */
	it('keeps the narrower answer where one of two accounts cannot collect', async () => {
		const stripe = countingPort({ ok: true, value: 'ready' });
		const paypal = countingPort({ ok: true, value: 'absent' }, 'paypal');
		const origin = 'https://one-of-two-absent.example';
		const both = processorsOf(stripe.provider, paypal.provider);

		expect(await cachedCadences(both, origin)).toEqual(['one_time']);
		expect(await cachedCadences(both, origin)).toEqual(['one_time']);
		expect(stripe.reads()).toBe(1);
		expect(paypal.reads()).toBe(1);
	});

	/**
	 * one processor nobody could reach is enough to keep the whole answer out of the store.
	 *
	 * the readable check is over every processor asked rather than over the answer: an entry
	 * kept because Stripe replied would be minutes of a form that has stopped offering Monthly
	 * because PayPal did not, with nothing on either side able to clear it early.
	 */
	it('stores nothing when one of two accounts could not be read', async () => {
		const stripe = countingPort({ ok: true, value: 'ready' });
		const paypal = countingPort(REFUSAL, 'paypal');
		const origin = 'https://one-of-two-unreadable.example';
		const both = processorsOf(stripe.provider, paypal.provider);

		expect(await cachedCadences(both, origin)).toEqual(['one_time']);
		expect(await cachedCadences(both, origin)).toEqual(['one_time']);
		expect(stripe.reads()).toBe(2);
		expect(paypal.reads()).toBe(2);
	});

	/**
	 * PayPal's keys are saved and its notice variable is not, so no form offers PayPal and what its
	 * account answers is no reason to take Monthly off a form Stripe collects.
	 */
	it.each([
		['holds nothing', { ok: true, value: 'absent' }],
		['cannot be read', REFUSAL]
	] as const)(
		'keeps every cadence where a processor still being set up %s',
		async (label, standing) => {
			const stripe = countingPort({ ok: true, value: 'ready' });
			const paypal = countingPort(standing, 'paypal');
			const origin = `https://${label.replaceAll(' ', '-')}-while-set-up.example`;
			const held = {
				...processorsOf(stripe.provider, paypal.provider),
				ready: ['stripe'] as const
			};

			expect(await cachedCadences(held, origin)).toEqual(['one_time', 'monthly', 'yearly']);
			expect(await cachedCadences(held, origin)).toEqual(['one_time', 'monthly', 'yearly']);
			expect(stripe.reads()).toBe(1);
			expect(paypal.reads()).toBe(0);
		}
	);

	it('offers one-time alone, asking no account, where no processor can settle a gift', async () => {
		const { provider, reads } = countingPort({ ok: true, value: 'ready' });
		const held = { ...soleProcessor(provider), ready: [] };

		expect(await cachedCadences(held, 'https://none-ready.example')).toEqual(['one_time']);
		expect(reads()).toBe(0);
	});

	/**
	 * two deployments never read each other's answer.
	 *
	 * the key is built from the origin the request arrived on, so the entry sits inside the zone
	 * asking for it.
	 */
	it('keys the entry by the origin it was read for', async () => {
		const ready = countingPort({ ok: true, value: 'ready' });
		const absent = countingPort({ ok: true, value: 'absent' });

		expect(await cachedCadences(soleProcessor(ready.provider), 'https://one.example')).toEqual([
			'one_time',
			'monthly',
			'yearly'
		]);
		expect(await cachedCadences(soleProcessor(absent.provider), 'https://two.example')).toEqual([
			'one_time'
		]);
		expect(absent.reads()).toBe(1);
	});
});
